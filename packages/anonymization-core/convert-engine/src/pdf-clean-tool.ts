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
  PDFNumber,
  PDFPageTree,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
  type PDFObject,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError, type PdfTool } from "./convert.errors.js";
import {
  SHOW_OPERATORS,
  decodeStream,
  dictAt,
  prunePage,
  prunedResources,
  walkPage,
  walkStream,
  xObjectAt,
  type ContentEdit,
  type ContentVisitor,
  type OpContext,
  type Walked,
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

/** `undefined`: la expresión no vale, y la pertenencia se mira por `OCGs`. */
function expressionShows(
  doc: PDFDocument,
  value: PDFArray,
  shows: (group: PDFObject) => boolean | undefined,
  depth: number,
): boolean | undefined {
  const [first, ...rest] = value.asArray();
  const operator = nameOf(doc.context.lookup(first));
  if (depth >= 10 || rest.length === 0 || !["And", "Or", "Not"].includes(operator))
    return undefined;
  for (const raw of rest) {
    const item = doc.context.lookup(raw);
    let state: boolean;
    if (item instanceof PDFArray) state = expressionShows(doc, item, shows, depth + 1) ?? true;
    else if (raw instanceof PDFRef) {
      const group = shows(raw);
      if (group === undefined) return true;
      state = group;
    } else continue;
    if (operator === "Not") return !state;
    if (operator === "And" && !state) return false;
    if (operator === "Or" && state) return true;
  }
  return operator === "And";
}

/**
 * Qué está apagado, como lo evalúa el visor (pdf.js): `BaseState`, `ON` y `OFF`
 * de `OCProperties/D`, el `Usage/View` de cada grupo y las pertenencias (`OCMD`).
 * Ante un grupo que no está en `OCGs`, se ve.
 */
export function layerTest(doc: PDFDocument): HiddenTest | undefined {
  const properties = dictAt(doc.catalog, "OCProperties");
  if (properties === undefined) return undefined;
  const config = dictAt(properties, "D");
  const listed = (dict: PDFDict | undefined, name: string): ReadonlySet<PDFObject> => {
    const list = dict?.lookup(key(name));
    return new Set(list instanceof PDFArray ? list.asArray() : []);
  };
  const groups = config === undefined ? new Set<PDFObject>() : listed(properties, "OCGs");
  if (groups.size === 0) return () => false;
  const allOff = nameOf(config?.get(key("BaseState"))) === "OFF";
  const on = listed(config, "ON");
  const off = listed(config, "OFF");
  /** `undefined`: no es un grupo conocido. */
  const shows = (group: PDFObject): boolean | undefined => {
    if (!(group instanceof PDFRef) || !groups.has(group)) return undefined;
    if (off.has(group) || (allOff && !on.has(group))) return false;
    const dict = doc.context.lookup(group);
    const view = dictAt(dictAt(dict instanceof PDFDict ? dict : undefined, "Usage"), "View");
    return nameOf(view?.lookup(key("ViewState"))) !== "OFF";
  };

  const membershipShows = (dict: PDFDict): boolean => {
    const expression = dict.lookup(key("VE"));
    if (expression instanceof PDFArray) {
      const result = expressionShows(doc, expression, shows, 0);
      if (result !== undefined) return result;
    }
    const raw = dict.get(key("OCGs"));
    const value = dict.lookup(key("OCGs"));
    if (raw === undefined || !(value instanceof PDFArray || value instanceof PDFDict)) return true;
    const members = value instanceof PDFArray ? value.asArray() : [raw];
    const policy = nameOf(dict.get(key("P"))) || "AnyOn";
    if (!["AnyOn", "AllOn", "AnyOff", "AllOff"].includes(policy)) return true;
    const wanted = policy === "AnyOn" || policy === "AllOn";
    const any = policy === "AnyOn" || policy === "AnyOff";
    for (const member of members) {
      const state = shows(member);
      if (state === undefined) return true;
      if ((state === wanted) === any) return any;
    }
    return !any;
  };

  return (content) => {
    const dict = content === undefined ? undefined : doc.context.lookup(content);
    if (content === undefined || !(dict instanceof PDFDict)) return false;
    const type = nameOf(dict.get(key("Type")));
    if (type === "OCG") return shows(content) === false;
    return type === "OCMD" && !membershipShows(dict);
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
  /** ¿Se cortó algo que no se veía? */
  didCut: boolean;
}

const MARK_TEXT: ReadonlyArray<string> = ["ActualText", "Alt", "E", "SE"];

/** Una marca sin su diccionario: la capa ya no existe y el texto alternativo se va. */
function plainMarker({ op }: OpContext, hasLayers: boolean): string | undefined {
  if (op.name !== "BDC" && op.name !== "DP") return undefined;
  const [tag, properties] = op.operands;
  if (tag?.type !== "name") return undefined;
  const carriesText =
    properties?.type === "dict" && MARK_TEXT.some((entry) => properties.entries.has(entry));
  if (!carriesText && !(hasLayers && op.name === "BDC" && tag.value === "OC")) return undefined;
  return `${key(tag.value).toString()} ${op.name === "DP" ? "MP" : "BMC"}`;
}

/** ¿El `Do` está en una capa apagada, por dónde está o por lo que dibuja? */
function offDraw({ op, resources, layers }: OpContext, hidden: HiddenTest | undefined): boolean {
  if (hidden === undefined) return false;
  const operand = op.operands[0];
  const name = operand?.type === "name" ? operand.value : "";
  return (
    layers.some((layer) => hidden(layer)) || hidden(xObjectAt(resources, name)?.dict.get(key("OC")))
  );
}

const FILL_PAINT: ReadonlySet<string> = new Set(["f", "F", "f*", "B", "B*", "b", "b*"]);
const STROKE_PAINT: ReadonlySet<string> = new Set(["S", "s", "B", "B*", "b", "b*"]);
/** Lo que pinta con cualquiera de los dos colores: un texto, una máscara o un formulario. */
const ANY_PAINT: ReadonlySet<string> = new Set([...SHOW_OPERATORS, "Do", "BI"]);
const FILL_COLOR: ReadonlySet<string> = new Set(["cs", "g", "rg", "k", "sc", "scn"]);
const STROKE_COLOR: ReadonlySet<string> = new Set(["CS", "G", "RG", "K", "SC", "SCN"]);

/** Los operadores de color que usan las pintadas que cumplen `counts`. */
function usedColors(
  ops: ReadonlyArray<OpContext>,
  counts: (index: number) => boolean,
): ReadonlySet<number> {
  const used = new Set<number>();
  const stack: Array<readonly [number, number]> = [];
  let fill = -1;
  let stroke = -1;
  ops.forEach(({ op }, i) => {
    if (op.name === "q") stack.push([fill, stroke]);
    else if (op.name === "Q") [fill, stroke] = stack.pop() ?? [fill, stroke];
    else if (FILL_COLOR.has(op.name)) fill = i;
    else if (STROKE_COLOR.has(op.name)) stroke = i;
    else if (counts(i)) {
      if (FILL_PAINT.has(op.name) || ANY_PAINT.has(op.name)) used.add(fill);
      if (STROKE_PAINT.has(op.name) || ANY_PAINT.has(op.name)) used.add(stroke);
    }
  });
  return used;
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

  if (cutText.size > 0 || offAt.includes(true)) plan.didCut = true;

  const replace = ({ op }: OpContext, replacement: string): void => {
    edits.push({ start: op.start, end: op.end, replacement });
  };
  const gone = (i: number): boolean => offAt[i] === true || cutText.has(i);
  const kept = usedColors(ops, (i) => !gone(i));
  const onlyCut = usedColors(ops, gone);
  /** Los operadores del trazo que se está armando. */
  let path: number[] = [];
  let clips = false;
  ops.forEach((context, i) => {
    const { op } = context;
    const off = offAt[i] === true;
    const marker = plainMarker(context, plan.hidden !== undefined);
    if (marker !== undefined) replace(context, marker);
    else if (cutText.has(i)) {
      const advance = movesWhatFollows(ops, i, cutText) ? advanceOf(context, plan.standard) : "";
      replace(context, `${showRemainder(context)} ${advance}`.trim());
    } else if (op.name === "Do") {
      if (offDraw(context, plan.hidden)) {
        plan.didCut = true;
        replace(context, "");
      }
    } else if (
      (op.name === "scn" || op.name === "SCN") &&
      !kept.has(i) &&
      (off || onlyCut.has(i))
    ) {
      // El nombre de un patrón que solo pintaba lo apagado lo dejaría en los recursos.
      if (op.operands.at(-1)?.type === "name") replace(context, "");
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

/** Los flujos de las apariencias: `N`, `R` y `D`, sueltos o por estado. */
function appearancesOf(doc: PDFDocument, annot: PDFDict): ReadonlyArray<PDFRef> {
  const appearances = dictAt(annot, "AP");
  return (appearances?.values() ?? []).flatMap((value) => {
    const entry = doc.context.lookup(value);
    const states = entry instanceof PDFDict ? entry.values() : [value];
    return states.filter((state): state is PDFRef => state instanceof PDFRef);
  });
}

/** Corta las páginas, sus formularios, sus patrones y las apariencias que quedaron. */
async function cutContents(
  doc: PDFDocument,
  hidden: HiddenTest | undefined,
  removeHiddenText: boolean,
): Promise<boolean> {
  // Sin capas apagadas ni texto invisible que sacar, lo ilegible no esconde nada que cortar.
  const mustCut = removeHiddenText || (hidden !== undefined && somethingOff(doc, hidden));
  const plan: CutPlan = {
    hidden,
    removeHiddenText,
    standard: mustCut ? await standardWidths() : new Map(),
    didCut: false,
  };
  const visitor: ContentVisitor = {
    content: (ops) => editsFor(ops, plan),
    unreadable: () => {
      if (mustCut) throw failed();
    },
    skip: (context) => offDraw(context, hidden),
    // Un formulario que se usa en modo 3 y a la vista se corta en una copia.
    variant: ({ state }) => (removeHiddenText && state.render === 3 ? "3" : ""),
    patterns: true,
    comments: true,
  };
  const walked: Walked = new Map();
  for (const page of doc.getPages()) {
    walkPage(doc, page, visitor, walked);
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const annot = annots?.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      for (const ref of appearancesOf(doc, annot)) walkStream(doc, ref, visitor, walked);
    }
  }
  return plan.didCut;
}

/** Saca de los recursos lo que ya no usa nadie: lo que dibujaba una capa apagada, o sobraba. */
function pruneUnused(doc: PDFDocument): boolean {
  const seen = new Set<PDFObject>();
  let complete = true;
  for (const page of doc.getPages()) {
    complete = prunePage(doc, page, seen) && complete;
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const annot = annots?.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      for (const ref of appearancesOf(doc, annot)) {
        const stream = doc.context.lookup(ref);
        if (!(stream instanceof PDFStream) || seen.has(stream.dict)) continue;
        seen.add(stream.dict);
        const own = dictAt(stream.dict, "Resources");
        if (own === undefined) continue;
        const pruned = prunedResources(
          doc,
          own,
          () => [decodeStream(stream)],
          seen,
          () => {
            complete = false;
          },
        );
        if (pruned !== undefined) stream.dict.set(key("Resources"), pruned);
        else complete = false;
      }
    }
  }
  // Cada página tiene ya los suyos: los que heredaban del árbol sobran.
  if (!complete) return false;
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFPageTree) object.delete(key("Resources"));
  }
  return true;
}

/** Corta el contenido y los recursos sin uso. Falla si lo cortado podría seguir en el archivo. */
async function cutAndPrune(
  doc: PDFDocument,
  hidden: HiddenTest | undefined,
  removeHiddenText: boolean,
): Promise<void> {
  const didCut = await cutContents(doc, hidden, removeHiddenText);
  if (!pruneUnused(doc) && didCut) throw failed();
}

/** ¿Hay algún grupo, o alguna pertenencia, apagado? */
function somethingOff(doc: PDFDocument, hidden: HiddenTest): boolean {
  const groups = dictAt(doc.catalog, "OCProperties")?.lookup(key("OCGs"));
  let found = groups instanceof PDFArray && groups.asArray().some((group) => hidden(group));
  if (!found) {
    eachDict(doc, (dict) => {
      found ||= nameOf(dict.get(key("Type"))) === "OCMD" && hidden(dict);
    });
  }
  return found;
}

/**
 * Las páginas copiadas a otro documento no llevan las capas: lo apagado se corta
 * antes (§6.9), y las anotaciones apagadas se sacan. Cambia `doc`. Sin capas
 * apagadas no lee ninguna página.
 */
export async function cutLayersOff(doc: PDFDocument, tool: PdfTool): Promise<void> {
  const hidden = layerTest(doc);
  if (hidden === undefined || !somethingOff(doc, hidden)) return;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = (annots?.size() ?? 0) - 1; i >= 0; i -= 1) {
      const annot = annots?.lookup(i);
      if (annot instanceof PDFDict && hidden(annot.get(key("OC")))) annots?.remove(i);
    }
  }
  try {
    await cutAndPrune(doc, hidden, false);
  } catch (err: unknown) {
    if (err instanceof PdfToolFailedError) throw new PdfToolFailedError(tool, "write");
    throw err;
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

/**
 * Los otros diccionarios con nombres puestos por quien armó el PDF: los estados
 * de una apariencia, los glifos y los destinos.
 */
function nameMaps(doc: PDFDocument): ReadonlySet<PDFDict> {
  const maps = new Set<PDFDict>();
  const add = (map: PDFDict | undefined): void => {
    if (map !== undefined) maps.add(map);
  };
  add(dictAt(doc.catalog, "Dests"));
  eachDict(doc, (dict) => {
    add(dictAt(dict, "CharProcs"));
    const appearances = dictAt(dict, "AP");
    for (const state of ["N", "R", "D"]) add(dictAt(appearances, state));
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

/** Los diccionarios de las marcas del contenido (`Resources/Properties`). */
function markProperties(doc: PDFDocument): ReadonlySet<PDFDict> {
  const found = new Set<PDFDict>();
  eachDict(doc, (dict) => {
    for (const value of dictAt(dictAt(dict, "Resources"), "Properties")?.values() ?? []) {
      const entry = doc.context.lookup(value);
      if (entry instanceof PDFDict) found.add(entry);
    }
  });
  return found;
}

function cleanDicts(doc: PDFDocument, hasLayers: boolean): void {
  const maps = resourceMaps(doc);
  const marks = markProperties(doc);
  const names = nameMaps(doc);
  eachDict(doc, (dict) => {
    if (maps.has(dict) || names.has(dict)) return;
    // `E` y `SE` son nombres comunes (un glifo, un destino): solo donde son texto de más.
    if (marks.has(dict)) dict.delete(key("E"));
    // En un marcador, `SE` arrastra el árbol de estructura.
    if (marks.has(dict) || dict.has(key("Title"))) dict.delete(key("SE"));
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

/** La marca «oculta» de una anotación (bit 2). `NoView` se conserva. */
function isHiddenFlag(annot: PDFDict): boolean {
  const flags = annot.lookup(key("F"));
  return flags instanceof PDFNumber && (flags.asNumber() & 2) !== 0;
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
      } else if (isHiddenFlag(dict)) {
        annots.remove(i);
      } else {
        dict.delete(key("A"));
      }
    }
  }
}

/** Saca del árbol los campos que se quedaron sin casillero en una página, con su valor. */
function pruneFields(doc: PDFDocument): void {
  const fields = dictAt(doc.catalog, "AcroForm")?.lookup(key("Fields"));
  if (!(fields instanceof PDFArray)) return;
  const onPage = new Set<PDFObject>();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const annot = annots?.lookup(i);
      if (annot !== undefined) onPage.add(annot);
    }
  }
  const seen = new Set<PDFObject>();
  const prune = (list: PDFArray): void => {
    for (let i = list.size() - 1; i >= 0; i -= 1) {
      const field = list.lookup(i);
      if (field === undefined || seen.has(field)) continue;
      seen.add(field);
      const kids = field instanceof PDFDict ? field.lookup(key("Kids")) : undefined;
      if (kids instanceof PDFArray) prune(kids);
      const stays = onPage.has(field) || (kids instanceof PDFArray && kids.size() > 0);
      if (!stays) list.remove(i);
    }
  };
  prune(fields);
}

function cleanCatalog(doc: PDFDocument): void {
  const { catalog } = doc;
  for (const name of [
    "StructTreeRoot",
    "MarkInfo",
    "OCProperties",
    "Collection",
    "SpiderInfo",
    // Los certificados de quien firmó, sus declaraciones y los hilos con su autor.
    "DSS",
    "Legal",
    "Threads",
  ]) {
    catalog.delete(key(name));
  }
  // Los tramos de los hilos.
  for (const page of doc.getPages()) page.node.delete(key("B"));
  // Un destino es una lista; una acción, un diccionario.
  if (catalog.lookup(key("OpenAction")) instanceof PDFDict) catalog.delete(key("OpenAction"));
  catalog.delete(key("NeedsRendering"));
  const form = dictAt(catalog, "AcroForm");
  form?.delete(key("XFA"));
  form?.delete(key("CO"));
  const names = dictAt(catalog, "Names");
  for (const name of [
    "EmbeddedFiles",
    "JavaScript",
    "Renditions",
    "AlternatePresentations",
    // Páginas guardadas que no se ven.
    "Templates",
  ]) {
    names?.delete(key(name));
  }
}

// ─── Las fotos ───

const DROPPED_MARKERS: ReadonlySet<number> = new Set([0xe1, 0xeb, 0xec, 0xed, 0xfe]);

/**
 * El JPEG sin `APP1` (EXIF y XMP), `APP11`, `APP12`, `APP13` (IPTC), la
 * miniatura `JFXX` de `APP0` ni comentarios, y sin lo que venga después del
 * final. `APP14` queda: dice cómo leer el color.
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
    const thumbnail =
      marker === 0xe0 && String.fromCharCode(...jpeg.subarray(at + 4, at + 8)) === "JFXX";
    if (!DROPPED_MARKERS.has(marker) && !thumbnail) keep.push([at, end]);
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

/** Los bytes JPEG (o JPEG2000) de una imagen, sacando los filtros que la envuelven. */
export function jpegBytesOf(image: PDFRawStream): Uint8Array {
  const filters = filtersOf(image.dict);
  if (filters.length === 1) return image.contents;
  const dict = image.dict.clone(image.dict.context);
  dict.set(key("Filter"), image.dict.context.obj(filters.slice(0, -1)));
  dict.delete(key("DecodeParms"));
  return decodePDFRawStream(PDFRawStream.of(dict, image.contents)).decode();
}

const DROPPED_BOXES: ReadonlySet<string> = new Set(["xml ", "uuid", "uinf"]);
/** Cajas que tienen otras adentro. */
const SUPER_BOXES: ReadonlySet<string> = new Set(["jp2h", "asoc", "jpch", "jplh"]);

/** Las cajas de un JPEG2000 sin las de datos ajenos a la imagen. */
function stripBoxes(data: Uint8Array, depth: number): Uint8Array {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const parts: Uint8Array[] = [];
  let at = 0;
  while (at < data.length) {
    // Menos de una cabecera después de la última caja es relleno.
    if (at > 0 && at + 8 > data.length) break;
    if (at + 8 > data.length || depth > 8) throw failed();
    let size = view.getUint32(at);
    const type = String.fromCharCode(...data.subarray(at + 4, at + 8));
    let header = 8;
    if (size === 1) {
      if (at + 16 > data.length) throw failed();
      size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) size = data.length - at;
    if (size < header || at + size > data.length) throw failed();
    const box = data.subarray(at, at + size);
    if (SUPER_BOXES.has(type)) {
      const inside = stripBoxes(box.subarray(header), depth + 1);
      if (inside.length === size - header) parts.push(box);
      else {
        const head = new Uint8Array(8);
        new DataView(head.buffer).setUint32(0, inside.length + 8);
        head.set(box.subarray(4, 8), 4);
        parts.push(head, inside);
      }
    } else if (!DROPPED_BOXES.has(type)) parts.push(box);
    at += size;
  }
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Un JPEG2000 sin envoltura (empieza en `SOC`) no tiene cajas. */
const stripJpx = (jpx: Uint8Array): Uint8Array =>
  jpx[0] === 0xff && jpx[1] === 0x4f ? jpx : stripBoxes(jpx, 0);

function cleanPhotos(doc: PDFDocument): void {
  const { context } = doc;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const filter = filtersOf(object.dict).at(-1);
    if (filter !== "DCTDecode" && filter !== "JPXDecode") continue;
    let photo: Uint8Array;
    try {
      photo = jpegBytesOf(object);
    } catch {
      throw failed();
    }
    const clean = filter === "DCTDecode" ? stripJpeg(photo) : stripJpx(photo);
    if (clean.length === photo.length) continue;
    const dict = object.dict.clone(context);
    dict.set(key("Filter"), key(filter));
    dict.delete(key("DecodeParms"));
    dict.set(key("Length"), context.obj(clean.length));
    context.assign(ref, PDFRawStream.of(dict, clean));
  }
}

/** Saca del documento todo lo que §6.13 enumera; los huérfanos los barre quien lo escribe. */
export async function cleanDocument(doc: PDFDocument, removeHiddenText: boolean): Promise<void> {
  const hidden = layerTest(doc);
  cleanAnnotations(doc, hidden);
  pruneFields(doc);
  await cutAndPrune(doc, hidden, removeHiddenText);
  cleanCatalog(doc);
  cleanDicts(doc, hidden !== undefined);
  cleanPhotos(doc);
  delete doc.context.trailerInfo.Info;
  delete doc.context.trailerInfo.ID;
}
