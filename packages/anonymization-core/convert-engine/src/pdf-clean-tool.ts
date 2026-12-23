/**
 * «Limpiar datos ocultos» (ADR-258 §2, `Convert_Engine.md` §6.13): saca del PDF
 * lo que no se ve en la página. Quitar la referencia no alcanza: quien escribe el
 * archivo barre después los objetos huérfanos.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  type PDFRef,
  PDFStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
  type PDFObject,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError } from "./convert.errors.js";
import {
  SHOW_OPERATORS,
  dictAt,
  walkPage,
  xObjectAt,
  type ContentEdit,
  type OpContext,
} from "./pdf-content.js";

const key = (name: string): PDFName => PDFName.of(name);

const failed = (): PdfToolFailedError => new PdfToolFailedError("clean", "write");

function nameOf(value: PDFObject | undefined): string {
  return value instanceof PDFName ? value.asString().slice(1) : "";
}

function textOf(value: PDFObject | undefined): string | undefined {
  return value instanceof PDFString || value instanceof PDFHexString
    ? value.decodeText()
    : undefined;
}

// ─── Capas apagadas ───

/** ¿Este `OC` (un grupo o una pertenencia) está apagado en la configuración por defecto? */
type HiddenTest = (content: PDFObject | undefined) => boolean;

export function layerTest(doc: PDFDocument): HiddenTest | undefined {
  const properties = dictAt(doc.catalog, "OCProperties");
  if (properties === undefined) return undefined;
  const config = dictAt(properties, "D");
  const listed = (name: string): Set<PDFObject> => {
    const list = config?.lookup(key(name));
    return new Set(list instanceof PDFArray ? list.asArray() : []);
  };
  const allOff = nameOf(config?.get(key("BaseState"))) === "OFF";
  const on = listed("ON");
  const off = listed("OFF");
  const groupOff = (group: PDFObject): boolean => (allOff ? !on.has(group) : off.has(group));

  const expression = (value: PDFObject | undefined, depth: number): boolean => {
    const resolved = doc.context.lookup(value);
    if (!(resolved instanceof PDFArray) || depth > 8) return value ? !groupOff(value) : true;
    const [operator, ...rest] = resolved.asArray();
    const operands = rest.map((item) => expression(item, depth + 1));
    if (nameOf(operator) === "Not") return !(operands[0] ?? false);
    return nameOf(operator) === "And" ? operands.every(Boolean) : operands.some(Boolean);
  };

  return (content) => {
    const dict = content === undefined ? undefined : doc.context.lookup(content);
    if (content === undefined || !(dict instanceof PDFDict)) return false;
    if (nameOf(dict.get(key("Type"))) !== "OCMD") return groupOff(content);
    if (dict.lookup(key("VE")) !== undefined) return !expression(dict.get(key("VE")), 0);
    const listedGroups = dict.lookup(key("OCGs"));
    const groups =
      listedGroups instanceof PDFArray ? listedGroups.asArray() : [dict.get(key("OCGs"))];
    const states = groups.filter((g): g is PDFObject => g !== undefined).map((g) => !groupOff(g));
    if (states.length === 0) return false;
    const policy = nameOf(dict.get(key("P"))) || "AnyOn";
    if (policy === "AllOn") return !states.every(Boolean);
    if (policy === "AnyOff") return states.every(Boolean);
    if (policy === "AllOff") return states.some(Boolean);
    return !states.some(Boolean);
  };
}

// ─── El contenido ───

const PATH_BUILD: ReadonlySet<string> = new Set(["m", "l", "c", "v", "y", "h", "re"]);
const PATH_PAINT: ReadonlySet<string> = new Set([
  "f",
  "F",
  "f*",
  "S",
  "s",
  "B",
  "B*",
  "b",
  "b*",
  "n",
]);
/** Lo que vuelve a ubicar el texto: lo cortado antes no corre a lo que sigue. */
const REPOSITIONS: ReadonlySet<string> = new Set(["Tm", "Td", "TD", "T*", "BT", "ET", "'", '"']);

interface Widths {
  /** En milésimos del cuerpo. */
  readonly of: (code: number) => number | undefined;
  readonly bytesPerCode: 1 | 2;
}

function numberIn(array: PDFArray, index: number): number | undefined {
  const value: unknown = array.lookup(index);
  return typeof value === "object" && value !== null && "asNumber" in value
    ? (value as { asNumber(): number }).asNumber()
    : undefined;
}

/** Por tipografía estándar, el ancho de cada código de su codificación propia. */
type StandardWidths = ReadonlyMap<string, ReadonlyMap<number, number>>;

/** Las medidas de las 14 estándar: las que la librería usa al incrustarlas. */
async function standardWidths(): Promise<StandardWidths> {
  const scratch = await PDFDocument.create();
  const fonts = new Map<string, ReadonlyMap<number, number>>();
  for (const name of Object.values(StandardFonts)) {
    const font = await scratch.embedFont(name);
    const widths = new Map<number, number>();
    for (const codePoint of font.getCharacterSet()) {
      const char = String.fromCodePoint(codePoint);
      widths.set(
        parseInt(font.encodeText(char).asString(), 16),
        font.widthOfTextAtSize(char, 1000),
      );
    }
    fonts.set(name, widths);
  }
  return fonts;
}

/**
 * Los anchos de una estándar sin `Widths`. Las latinas vienen medidas en WinAnsi;
 * con otra codificación solo se sabe lo que coincide con ella (ASCII).
 */
function standardWidthsOf(font: PDFDict, standard: StandardWidths): Widths | undefined {
  const name = nameOf(font.get(key("BaseFont")));
  const table = standard.get(name);
  if (table === undefined) return undefined;
  const encoding = font.lookup(key("Encoding"));
  const dict = encoding instanceof PDFDict ? encoding : undefined;
  const base = nameOf(dict ? dict.get(key("BaseEncoding")) : (encoding as PDFObject | undefined));
  const changed = new Set<number>();
  const differences = dict?.lookup(key("Differences"));
  if (differences instanceof PDFArray) {
    let code = 0;
    for (let i = 0; i < differences.size(); i += 1) {
      const number = numberIn(differences, i);
      if (number === undefined) changed.add(code++);
      else code = number;
    }
  }
  const symbolic = name === "Symbol" || name === "ZapfDingbats";
  // En `StandardEncoding` esos dos códigos son las comillas curvas.
  const curly = base === "MacRomanEncoding" ? {} : { 0x27: 0x92, 0x60: 0x91 };
  return {
    bytesPerCode: 1,
    of: (code) => {
      if (changed.has(code)) return undefined;
      if (symbolic) return base === "" ? table.get(code) : undefined;
      if (base === "WinAnsiEncoding") return table.get(code);
      if (code < 32 || code > 126) return undefined;
      return table.get((curly as Readonly<Record<number, number>>)[code] ?? code);
    },
  };
}

/** Los anchos de una fuente; `undefined` si no se pueden saber. */
function widthsOf(font: PDFDict, standard: StandardWidths): Widths | undefined {
  const subtype = nameOf(font.get(key("Subtype")));
  if (subtype === "Type0") {
    if (nameOf(font.lookup(key("Encoding"))) !== "Identity-H") return undefined;
    const descendants = font.lookup(key("DescendantFonts"));
    const child = descendants instanceof PDFArray ? descendants.lookup(0) : undefined;
    if (!(child instanceof PDFDict)) return undefined;
    const table = new Map<number, number>();
    const ranges: Array<readonly [number, number, number]> = [];
    const w = child.lookup(key("W"));
    if (w instanceof PDFArray) {
      for (let i = 0; i < w.size();) {
        const first = numberIn(w, i) ?? 0;
        const next = w.lookup(i + 1);
        if (next instanceof PDFArray) {
          for (let j = 0; j < next.size(); j += 1) table.set(first + j, numberIn(next, j) ?? 0);
          i += 2;
        } else {
          ranges.push([first, numberIn(w, i + 1) ?? first, numberIn(w, i + 2) ?? 0]);
          i += 3;
        }
      }
    }
    const fallback = child.lookup(key("DW"));
    const dw = fallback && "asNumber" in fallback ? Number(String(fallback)) : 1000;
    return {
      bytesPerCode: 2,
      of: (code) =>
        table.get(code) ?? ranges.find(([from, to]) => code >= from && code <= to)?.[2] ?? dw,
    };
  }
  const widths = font.lookup(key("Widths"));
  if (subtype === "Type3") return undefined;
  if (!(widths instanceof PDFArray)) return standardWidthsOf(font, standard);
  const first = Number(String(font.lookup(key("FirstChar")) ?? 0));
  const missing = dictAt(font, "FontDescriptor")?.lookup(key("MissingWidth"));
  return {
    bytesPerCode: 1,
    of: (code) =>
      numberIn(widths, code - first) ??
      (missing === undefined ? undefined : Number(String(missing))),
  };
}

/** El `TJ` que avanza lo mismo que el texto que se saca, sin dibujar nada. */
function advanceOf({ op, state }: OpContext, standard: StandardWidths): string {
  if (state.size === 0) return "";
  const widths = state.font === undefined ? undefined : widthsOf(state.font, standard);
  if (widths === undefined) throw failed();
  const operand = op.operands[op.operands.length - 1];
  const items = operand?.type === "array" ? operand.items : operand ? [operand] : [];
  let total = 0;
  for (const item of items) {
    if (item.type === "number") total -= item.value;
    if (item.type !== "string") continue;
    const step = widths.bytesPerCode;
    for (let i = 0; i < item.bytes.length; i += step) {
      const code =
        step === 2 ? ((item.bytes[i] ?? 0) << 8) | (item.bytes[i + 1] ?? 0) : (item.bytes[i] ?? 0);
      const width = widths.of(code);
      if (width === undefined) throw failed();
      const spacing = state.charSpacing + (step === 1 && code === 32 ? state.wordSpacing : 0);
      total += width + (spacing * 1000) / state.size;
    }
  }
  return total === 0 ? "" : `[${(-total).toFixed(4)}] TJ`;
}

/** Lo que se sigue haciendo al sacar un texto: bajar de renglón y fijar los espacios. */
function showRemainder(context: OpContext): string {
  const { op, state } = context;
  if (op.name === "'") return "T*";
  if (op.name === '"') return `${state.wordSpacing} Tw ${state.charSpacing} Tc T*`;
  return "";
}

/** ¿Hay, después, un texto que se queda y que arranca donde termina éste? */
function movesWhatFollows(
  ops: ReadonlyArray<OpContext>,
  index: number,
  cut: ReadonlySet<number>,
): boolean {
  for (let i = index + 1; i < ops.length; i += 1) {
    const name = ops[i]?.op.name ?? "";
    if (REPOSITIONS.has(name)) return false;
    if (SHOW_OPERATORS.has(name) && !cut.has(i)) return true;
  }
  return false;
}

interface CutPlan {
  readonly hidden: HiddenTest | undefined;
  readonly removeHiddenText: boolean;
  readonly standard: StandardWidths;
  /** Los XObject que se dejaron de dibujar y los que se siguen dibujando. */
  readonly dropped: Map<PDFDict, Set<string>>;
  readonly drawn: Map<PDFDict, Set<string>>;
}

function note(map: Map<PDFDict, Set<string>>, dict: PDFDict, name: string): void {
  const names = map.get(dict) ?? new Set<string>();
  names.add(name);
  map.set(dict, names);
}

/** Una sección marcada sin su diccionario: la capa ya no existe y el texto alternativo se va. */
function plainMarker({ op }: OpContext, hasLayers: boolean): string | undefined {
  if (op.name !== "BDC") return undefined;
  const [tag, properties] = op.operands;
  if (tag?.type !== "name") return undefined;
  const carriesText =
    properties?.type === "dict" &&
    ["ActualText", "Alt", "E"].some((entry) => properties.entries.has(entry));
  return carriesText || (hasLayers && tag.value === "OC") ? `/${tag.value} BMC` : undefined;
}

function editsFor(ops: ReadonlyArray<OpContext>, plan: CutPlan): ReadonlyArray<ContentEdit> {
  const edits: ContentEdit[] = [];
  const cutText = new Set<number>();
  const offAt = ops.map(({ layers }) => layers.some((layer) => plan.hidden?.(layer) === true));
  ops.forEach(({ op, state }, i) => {
    // El modo 7 queda: no esconde texto, recorta con forma de letras.
    const invisible = state.render === 3;
    if (
      SHOW_OPERATORS.has(op.name) &&
      (offAt[i] === true || (plan.removeHiddenText && invisible))
    ) {
      cutText.add(i);
    }
  });

  const replace = ({ op }: OpContext, replacement: string): void => {
    edits.push({ start: op.start, end: op.end, replacement });
  };
  /** Los operadores del trazo que se está armando. */
  let path: number[] = [];
  let clips = false;
  ops.forEach((context, i) => {
    const { op, resources } = context;
    const off = offAt[i] === true;
    const marker = plainMarker(context, plan.hidden !== undefined);
    if (marker !== undefined) replace(context, marker);
    else if (cutText.has(i)) {
      const advance = movesWhatFollows(ops, i, cutText) ? advanceOf(context, plan.standard) : "";
      replace(context, `${showRemainder(context)} ${advance}`.trim());
    } else if (op.name === "Do") {
      const operand = op.operands[0];
      const name = operand?.type === "name" ? operand.value : "";
      const xObjects = dictAt(resources, "XObject");
      if (xObjects === undefined) return;
      const own = xObjectAt(resources, name)?.dict.get(key("OC"));
      if (off || plan.hidden?.(own) === true) {
        note(plan.dropped, xObjects, name);
        replace(context, "");
      } else note(plan.drawn, xObjects, name);
    } else if (PATH_BUILD.has(op.name)) {
      path.push(i);
    } else if (op.name === "W" || op.name === "W*") {
      clips = true;
    } else if (PATH_PAINT.has(op.name)) {
      // Un trazo que recorta se conserva sin pintar: lo que sigue depende de él.
      if (off && clips) replace(context, "n");
      else if (off) {
        for (const index of path) replace(ops[index] as OpContext, "");
        replace(context, "");
      }
      path = [];
      clips = false;
    } else if (off && (op.name === "BI" || op.name === "sh")) {
      replace(context, "");
    }
  });
  return edits;
}

async function cutPages(
  doc: PDFDocument,
  hidden: HiddenTest | undefined,
  removeHiddenText: boolean,
): Promise<void> {
  // Sin capas apagadas ni texto invisible que sacar, lo ilegible no esconde nada que cortar.
  const mustCut = removeHiddenText || hidden !== undefined;
  const plan: CutPlan = {
    hidden,
    removeHiddenText,
    standard: mustCut ? await standardWidths() : new Map(),
    dropped: new Map(),
    drawn: new Map(),
  };
  const seen = new Set<PDFRef>();
  for (const page of doc.getPages()) {
    walkPage(
      doc,
      page,
      {
        content: (ops) => editsFor(ops, plan),
        unreadable: () => {
          if (mustCut) throw failed();
        },
      },
      seen,
    );
  }
  for (const [xObjects, names] of plan.dropped) {
    for (const name of names) {
      if (plan.drawn.get(xObjects)?.has(name) !== true) xObjects.delete(key(name));
    }
  }
}

// ─── Los diccionarios ───

/** Los mapas de recursos tienen nombres puestos por quien armó el PDF: ahí no se borra por clave. */
function resourceMaps(doc: PDFDocument): ReadonlySet<PDFDict> {
  const maps = new Set<PDFDict>();
  eachDict(doc, (dict) => {
    for (const name of ["Resources", "DR"]) {
      const resources = dictAt(dict, name);
      for (const [, value] of resources?.entries() ?? []) {
        const map = doc.context.lookup(value);
        if (map instanceof PDFDict) maps.add(map);
      }
    }
  });
  return maps;
}

/** Cada diccionario del archivo, también los que van adentro de otro. */
function eachDict(doc: PDFDocument, visit: (dict: PDFDict) => void): void {
  const walk = (object: PDFObject, depth: number): void => {
    if (depth > 64) return;
    if (object instanceof PDFStream) walk(object.dict, depth + 1);
    else if (object instanceof PDFArray) {
      for (const item of object.asArray()) walk(item, depth + 1);
    } else if (object instanceof PDFDict) {
      visit(object);
      for (const value of object.values()) walk(value, depth + 1);
    }
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) walk(object, 0);
}

const HIDDEN_KEYS: ReadonlyArray<string> = [
  "Metadata",
  "PieceInfo",
  "LastModified",
  "Thumb",
  "AF",
  "AA",
];

function cleanDicts(doc: PDFDocument, hasLayers: boolean): void {
  const maps = resourceMaps(doc);
  eachDict(doc, (dict) => {
    if (maps.has(dict)) return;
    for (const name of HIDDEN_KEYS) dict.delete(key(name));
    for (const name of ["ActualText", "Alt"]) {
      if (textOf(dict.lookup(key(name))) !== undefined) dict.delete(key(name));
    }
    if (hasLayers) dict.delete(key("OC"));
    // De a una: en un marcador, "Next" es el marcador que sigue y no una acción.
    for (const name of ["A", "Next"]) {
      if (nameOf(dictAt(dict, name)?.get(key("S"))) === "JavaScript") dict.delete(key(name));
    }
    // La que está en una lista de acciones queda vacía.
    if (nameOf(dict.get(key("S"))) === "JavaScript") dict.delete(key("JS"));
  });
  if (!hasLayers) return;
  for (const map of maps) {
    for (const [name, value] of map.entries()) {
      const entry = doc.context.lookup(value);
      const type = entry instanceof PDFDict ? nameOf(entry.get(key("Type"))) : "";
      if (type === "OCG" || type === "OCMD") map.delete(name);
    }
  }
}

const LINK_KEYS: ReadonlySet<string> = new Set([
  "Type",
  "Subtype",
  "Rect",
  "A",
  "Dest",
  "Border",
  "C",
  "H",
  "QuadPoints",
  "F",
  "BS",
  "AP",
  "AS",
]);

/** Ir a una página o a una dirección; cualquier otra cosa se va. */
function cleanLink(doc: PDFDocument, link: PDFDict): void {
  for (const name of link.keys()) {
    if (!LINK_KEYS.has(name.asString().slice(1))) link.delete(name);
  }
  const action = dictAt(link, "A");
  link.delete(key("A"));
  if (action === undefined) return;
  const type = nameOf(action.get(key("S")));
  const target = action.get(key("D"));
  const url = textOf(action.lookup(key("URI")));
  if (type === "GoTo" && target !== undefined) {
    link.set(key("A"), doc.context.obj({ S: "GoTo", D: target }));
  } else if (type === "URI" && url !== undefined && /^(https?|mailto):/i.test(url)) {
    link.set(key("A"), doc.context.obj({ S: "URI", URI: action.get(key("URI")) as PDFObject }));
  }
}

function cleanAnnotations(doc: PDFDocument, hidden: HiddenTest | undefined): void {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      const dict = annot instanceof PDFDict ? annot : undefined;
      const subtype = nameOf(dict?.get(key("Subtype")));
      const off = hidden?.(dict?.get(key("OC"))) === true;
      if (dict === undefined || off || (subtype !== "Link" && subtype !== "Widget")) {
        annots.remove(i);
      } else if (subtype === "Link") {
        cleanLink(doc, dict);
      } else {
        dict.delete(key("A"));
      }
    }
  }
}

function cleanCatalog(doc: PDFDocument): void {
  const { catalog } = doc;
  for (const name of ["StructTreeRoot", "MarkInfo", "OCProperties", "Collection", "SpiderInfo"]) {
    catalog.delete(key(name));
  }
  // Un destino es una lista; una acción, un diccionario.
  if (catalog.lookup(key("OpenAction")) instanceof PDFDict) catalog.delete(key("OpenAction"));
  catalog.delete(key("NeedsRendering"));
  const form = dictAt(catalog, "AcroForm");
  form?.delete(key("XFA"));
  form?.delete(key("CO"));
  const names = dictAt(catalog, "Names");
  for (const name of ["EmbeddedFiles", "JavaScript", "Renditions", "AlternatePresentations"]) {
    names?.delete(key(name));
  }
}

// ─── Las fotos ───

/**
 * El JPEG sin `APP1` (EXIF y XMP), `APP13` (IPTC) ni comentarios, y sin lo que
 * venga después del final. `APP14` queda: dice cómo leer el color.
 */
export function stripJpeg(jpeg: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw failed();
  const keep: Array<readonly [number, number]> = [[0, 2]];
  let at = 2;
  while (at + 1 < jpeg.length) {
    if (jpeg[at] !== 0xff) throw failed();
    const marker = jpeg[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      keep.push([at, at + 2]);
      break;
    }
    let end = at + 2 + (((jpeg[at + 2] ?? 0) << 8) | (jpeg[at + 3] ?? 0));
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) end = at + 2;
    if (marker === 0xda) {
      // Los datos comprimidos: hasta el próximo marcador que no sea relleno ni reinicio.
      while (end + 1 < jpeg.length) {
        const next = jpeg[end + 1] ?? 0;
        if (jpeg[end] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        end += 1;
      }
      if (end + 1 >= jpeg.length) end = jpeg.length;
    }
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) keep.push([at, end]);
    at = end;
  }
  const out = new Uint8Array(keep.reduce((sum, [from, to]) => sum + (to - from), 0));
  let offset = 0;
  for (const [from, to] of keep) {
    const piece = jpeg.subarray(from, to);
    out.set(piece, offset);
    offset += piece.length;
  }
  return out.subarray(0, offset);
}

/** Los filtros de un flujo, en el orden en que se aplican. */
export function filtersOf(dict: PDFDict): ReadonlyArray<string> {
  const filter = dict.lookup(key("Filter"));
  if (filter instanceof PDFArray) return filter.asArray().map((item) => nameOf(item));
  return filter === undefined ? [] : [nameOf(filter)];
}

/** Los bytes JPEG de una imagen `DCTDecode`, sacando los filtros que la envuelven. */
export function jpegBytesOf(image: PDFRawStream): Uint8Array {
  const filters = filtersOf(image.dict);
  if (filters.length === 1) return image.contents;
  const dict = image.dict.clone(image.dict.context);
  dict.set(key("Filter"), image.dict.context.obj(filters.slice(0, -1)));
  dict.delete(key("DecodeParms"));
  return decodePDFRawStream(PDFRawStream.of(dict, image.contents)).decode();
}

function cleanJpegs(doc: PDFDocument): void {
  const { context } = doc;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || filtersOf(object.dict).at(-1) !== "DCTDecode") {
      continue;
    }
    let jpeg: Uint8Array;
    try {
      jpeg = jpegBytesOf(object);
    } catch {
      throw failed();
    }
    const clean = stripJpeg(jpeg);
    if (clean.length === jpeg.length) continue;
    const dict = object.dict.clone(context);
    dict.set(key("Filter"), key("DCTDecode"));
    dict.delete(key("DecodeParms"));
    dict.set(key("Length"), context.obj(clean.length));
    context.assign(ref, PDFRawStream.of(dict, clean));
  }
}

/** Saca del documento todo lo que §6.13 enumera; los huérfanos los barre quien lo escribe. */
export async function cleanDocument(doc: PDFDocument, removeHiddenText: boolean): Promise<void> {
  const hidden = layerTest(doc);
  await cutPages(doc, hidden, removeHiddenText);
  cleanAnnotations(doc, hidden);
  cleanCatalog(doc);
  cleanDicts(doc, hidden !== undefined);
  cleanJpegs(doc);
  delete doc.context.trailerInfo.Info;
  delete doc.context.trailerInfo.ID;
}
