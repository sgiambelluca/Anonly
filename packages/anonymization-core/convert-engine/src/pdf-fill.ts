/**
 * Completar y firmar (ADR-258 §8; `Convert_Engine.md` §6.18): lee los casilleros
 * de un PDF, los aplana con los valores del usuario y dibuja lo que agrega
 * encima.
 *
 * El aplanado es propio, el mismo para unir, separar y PDF/A, y no usa
 * `form.flatten()`: la apariencia que ya está se
 * estampa como contenido (así un valor sin tocar se ve igual), y solo lo que
 * cambió, o lo que no trae apariencia, se dibuja acá. Al final se borran los
 * campos y sus widgets por referencia, aunque algo más los apunte, para que un
 * valor viejo no quede adentro del archivo.
 */

import {
  InvalidInputError,
  type BoundingBox,
  type PdfFieldValue,
  type PdfForm,
  type PdfFormField,
  type PdfStamp,
} from "@anonly/shared";
import {
  appendBezierCurve,
  beginText,
  clip,
  closePath,
  cmyk,
  concatTransformationMatrix,
  drawObject,
  endPath,
  endText,
  fill,
  grayscale,
  lineTo,
  moveTo,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  setTextMatrix,
  showText,
  StandardFonts,
  stroke,
  type Color,
  type PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFObject,
  type PDFPage,
  type PDFOperator,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError } from "./convert.errors.js";
import { cutLayersOff } from "./pdf-clean-tool.js";
import {
  BASELINE,
  colorOfHex,
  isFontFamily,
  isHexColor,
  standardFont,
  writableBy,
} from "./pdf-style.js";
import {
  arrayAt,
  dictAt,
  frameOf,
  inherited,
  isNotShown,
  seenSize,
  stampAppearance,
  toPdfPoint,
  type Frame,
} from "./pdf-tools.js";

const key = (name: string): PDFName => PDFName.of(name);

// ─── Leer el formulario ───

/** Bits de `/Ff` (ISO 32000, tablas 221, 226 y 228), desde 1. */
const FLAG = {
  readOnly: 1,
  multiline: 13,
  password: 14,
  radio: 16,
  pushButton: 17,
  combo: 18,
  edit: 19,
  multiSelect: 22,
  comb: 25,
} as const;

type Kind = PdfFormField["kind"];

interface Widget {
  readonly dict: PDFDict;
  readonly ref: PDFRef | undefined;
  readonly pageIndex: number;
  /** El estado «puesto» de una casilla u opción. */
  readonly onState: PDFName | undefined;
}

interface Field {
  readonly name: string;
  readonly kind: Kind;
  readonly dict: PDFDict;
  readonly flags: number;
  readonly widgets: Widget[];
  /** Los textos de las opciones: de la lista, o de cada widget de un grupo. */
  readonly options: ReadonlyArray<string>;
  /** Lo que tiene puesto, con los renglones en `\n`. */
  readonly values: ReadonlyArray<string>;
  readonly maxLength: number | undefined;
}

const has = (flags: number, bit: number): boolean => (flags & (1 << (bit - 1))) !== 0;

function textOf(value: PDFObject | undefined): string | undefined {
  if (value instanceof PDFString || value instanceof PDFHexString) return value.decodeText();
  return value instanceof PDFName ? value.decodeText() : undefined;
}

const newlines = (text: string): string => text.replace(/\r\n?/g, "\n");

/** El nombre del estado que no es `Off` en la apariencia del widget. */
function onStateOf(widget: PDFDict): PDFName | undefined {
  const appearances = dictAt(widget, "AP");
  const normal = appearances === undefined ? undefined : dictAt(appearances, "N");
  return normal?.keys().find((state) => state !== key("Off"));
}

/** Los pares `[exportado, visible]` de `/Opt`. */
function choicesOf(dict: PDFDict): ReadonlyArray<readonly [string, string]> {
  const opt = inherited(dict, "Opt");
  if (!(opt instanceof PDFArray)) return [];
  return opt.asArray().map((_, i) => {
    const item = opt.lookup(i);
    if (item instanceof PDFArray) {
      const exported = textOf(item.lookup(0)) ?? "";
      return [exported, textOf(item.lookup(1)) ?? exported] as const;
    }
    const text = textOf(item) ?? "";
    return [text, text] as const;
  });
}

function kindOf(type: PDFObject | undefined, flags: number): Kind | undefined {
  if (type === key("Tx")) return "text";
  if (type === key("Ch")) return has(flags, FLAG.combo) ? "dropdown" : "list";
  if (type !== key("Btn") || has(flags, FLAG.pushButton)) return undefined;
  return has(flags, FLAG.radio) ? "radio" : "checkbox";
}

const isWidget = (dict: PDFObject | undefined): dict is PDFDict =>
  dict instanceof PDFDict && dict.lookup(key("Subtype")) === key("Widget");

/** Los widgets de cada página, por su diccionario. */
function widgetsByPage(doc: PDFDocument): ReadonlyMap<PDFDict, Omit<Widget, "onState">> {
  const found = new Map<PDFDict, Omit<Widget, "onState">>();
  doc.getPages().forEach((page, pageIndex) => {
    const annots = page.node.Annots();
    if (annots === undefined) return;
    for (let i = 0; i < annots.size(); i += 1) {
      const entry = annots.get(i);
      const dict = doc.context.lookup(entry);
      if (!isWidget(dict)) continue;
      found.set(dict, { dict, ref: entry instanceof PDFRef ? entry : undefined, pageIndex });
    }
  });
  return found;
}

/**
 * Los campos del `AcroForm` que tienen algún widget en una página, por nombre
 * completo. No informa botones ni firmas. `nodes` junta las referencias de todo
 * el árbol, para borrarlas al aplanar.
 */
function collectFields(doc: PDFDocument, nodes: Set<PDFRef>): ReadonlyMap<string, Field> {
  const fields = new Map<string, Field>();
  const acroForm = dictAt(doc.catalog, "AcroForm");
  const roots = acroForm === undefined ? undefined : arrayAt(acroForm, "Fields");
  if (roots === undefined) return fields;
  const onPage = widgetsByPage(doc);
  const seen = new Set<PDFDict>();

  const visit = (entry: PDFObject, parentName: string | undefined): void => {
    const dict = doc.context.lookup(entry);
    if (!(dict instanceof PDFDict) || seen.has(dict)) return;
    seen.add(dict);
    if (entry instanceof PDFRef) nodes.add(entry);
    const own = textOf(dict.lookup(key("T")));
    const name =
      own === undefined ? parentName : parentName === undefined ? own : `${parentName}.${own}`;
    const kids = arrayAt(dict, "Kids")?.asArray() ?? [];
    const childFields = kids.filter((kid) => {
      const child = doc.context.lookup(kid);
      return child instanceof PDFDict && child.has(key("T"));
    });
    if (childFields.length > 0) {
      for (const kid of childFields) visit(kid, name);
      return;
    }
    // Un campo terminal: sus widgets son sus hijos, o él mismo.
    const widgetDicts: PDFDict[] = [];
    for (const kid of kids) {
      if (kid instanceof PDFRef) nodes.add(kid);
      const child = doc.context.lookup(kid);
      if (child instanceof PDFDict) widgetDicts.push(child);
    }
    if (kids.length === 0) widgetDicts.push(dict);

    const flagsValue = inherited(dict, "Ff");
    const flags = flagsValue instanceof PDFNumber ? flagsValue.asNumber() : 0;
    const kind = kindOf(inherited(dict, "FT"), flags);
    if (kind === undefined || name === undefined) return;
    const widgets: Widget[] = [];
    for (const widgetDict of widgetDicts) {
      const widget = onPage.get(widgetDict);
      if (widget !== undefined) widgets.push({ ...widget, onState: onStateOf(widgetDict) });
    }
    if (widgets.length === 0) return;
    const known = fields.get(name);
    if (known !== undefined) {
      known.widgets.push(...widgets);
      // Dos campos con un nombre: vale lo elegido, aunque esté en el segundo.
      if (isChosen(dict) && !isChosen(known.dict)) {
        fields.set(name, buildField(name, known.kind, dict, known.flags, known.widgets));
      }
      return;
    }
    fields.set(name, buildField(name, kind, dict, flags, widgets));
  };

  for (const root of roots.asArray()) visit(root, undefined);
  // Casillas con un nombre y valores distintos («Sí» y «No») son una sola pregunta.
  for (const [name, field] of fields) {
    if (field.kind !== "checkbox") continue;
    const exported = choicesOf(field.dict);
    const values = new Set(
      field.widgets.map((widget, i) => exported[i]?.[1] ?? widget.onState?.decodeText()),
    );
    values.delete(undefined);
    if (values.size > 1) {
      fields.set(name, buildField(name, "radio", field.dict, field.flags, field.widgets));
    }
  }
  return fields;
}

/**
 * Lo que tiene puesto el campo de este casillero. Dos campos pueden llamarse
 * igual, y lo que no se cambia se dibuja cada uno con lo suyo.
 */
function ownValues({ name, kind, flags }: Field, widget: Widget): ReadonlyArray<string> {
  return buildField(name, kind, widget.dict, flags, []).values;
}

function isChosen(dict: PDFDict): boolean {
  const value = inherited(dict, "V");
  return value !== undefined && value !== key("Off") && textOf(value) !== "";
}

function buildField(
  name: string,
  kind: Kind,
  dict: PDFDict,
  flags: number,
  widgets: Widget[],
): Field {
  const value = inherited(dict, "V");
  const maxLen = inherited(dict, "MaxLen");
  const maxLength = maxLen instanceof PDFNumber ? maxLen.asNumber() : undefined;
  let options: ReadonlyArray<string> = [];
  let values: ReadonlyArray<string> = [];
  if (kind === "text") {
    const text = textOf(value);
    values = text === undefined || text === "" ? [] : [newlines(text)];
  } else if (kind === "checkbox") {
    values = value !== undefined && value !== key("Off") ? ["on"] : [];
  } else if (kind === "radio") {
    const exported = choicesOf(dict);
    options = widgets.map(
      (widget, i) => exported[i]?.[1] ?? widget.onState?.decodeText() ?? String(i),
    );
    // Con apariencia manda el estado del widget; sin ella, el texto de la opción.
    const chosen = value === key("Off") ? undefined : value;
    const on =
      chosen === undefined
        ? -1
        : widgets.findIndex((widget, i) =>
            widget.onState === undefined
              ? // El valor guarda el texto de la opción o, con `Opt`, su posición.
                options[i] === textOf(chosen) || String(i) === textOf(chosen)
              : widget.onState === chosen,
          );
    values = on < 0 ? [] : [options[on] as string];
  } else {
    const choices = choicesOf(dict);
    options = choices.map(([, shown]) => shown);
    const list =
      value instanceof PDFArray ? value.asArray().map((_, i) => value.lookup(i)) : [value];
    values = list.flatMap((item) => {
      const text = textOf(item);
      if (text === undefined || text === "") return [];
      return [choices.find(([exported]) => exported === text)?.[1] ?? text];
    });
  }
  return { name, kind, dict, flags, widgets, options, values, maxLength };
}

// ─── La página como se ve ───

/** Un punto del PDF en la página vista (origen arriba a la izquierda). */
function toSeen(frame: Frame, px: number, py: number): { x: number; y: number } {
  const { x, y, width, height, angle } = frame;
  if (angle === 90) return { x: py - y, y: px - x };
  if (angle === 180) return { x: x + width - px, y: py - y };
  if (angle === 270) return { x: y + height - py, y: x + width - px };
  return { x: px - x, y: y + height - py };
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function rectOf(widget: PDFDict): Rect {
  const array = arrayAt(widget, "Rect");
  const [a = 0, b = 0, c = 0, d = 0] = [0, 1, 2, 3].map((i) => {
    const value = array?.lookup(i);
    return value instanceof PDFNumber ? value.asNumber() : 0;
  });
  return { x: Math.min(a, c), y: Math.min(b, d), width: Math.abs(c - a), height: Math.abs(d - b) };
}

function seenBox(frame: Frame, rect: Rect): BoundingBox {
  const a = toSeen(frame, rect.x, rect.y);
  const b = toSeen(frame, rect.x + rect.width, rect.y + rect.height);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function readForm(doc: PDFDocument): PdfForm {
  const frames = doc.getPages().map(frameOf);
  const fields: PdfFormField[] = [];
  for (const field of collectFields(doc, new Set()).values()) {
    const { kind, flags, options } = field;
    fields.push({
      name: field.name,
      kind,
      widgets: field.widgets.map((widget, i) => ({
        pageIndex: widget.pageIndex,
        bbox: seenBox(frames[widget.pageIndex] as Frame, rectOf(widget.dict)),
        ...(kind === "radio" ? { option: options[i] as string } : {}),
      })),
      values: field.values,
      ...(kind === "radio" ? { options: [...new Set(options)] } : {}),
      ...(kind === "dropdown" || kind === "list" ? { options } : {}),
      ...(kind === "text" && has(flags, FLAG.multiline) ? { multiline: true as const } : {}),
      ...(kind === "list" && has(flags, FLAG.multiSelect) ? { multiple: true as const } : {}),
      ...(kind === "text" && field.maxLength !== undefined ? { maxLength: field.maxLength } : {}),
      ...(has(flags, FLAG.readOnly) ? { readOnly: true as const } : {}),
    });
  }
  return { pages: frames.map(seenSize), fields };
}

// ─── Comprobar lo pedido ───

/** Como `Array.isArray`, sin que el tipo declarado pase a `any`. */
const isList = (value: unknown): boolean => Array.isArray(value);

const isBox = (box: BoundingBox | undefined): boolean =>
  box !== undefined &&
  [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
  box.width > 0 &&
  box.height > 0;

function assertStamp(stamp: PdfStamp, pageCount: number, documentId: string): void {
  const invalid = (): never => {
    throw new InvalidInputError("Un agregado no es válido.", { documentId });
  };
  const { pageIndex, bbox } = stamp;
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pageCount || !isBox(bbox)) {
    invalid();
  }
  if (!isDrawable(stamp)) invalid();
}

const isPositive = (value: number): boolean => value > 0 && value < Infinity;

const isShare = (value: number): boolean => value >= 0 && value <= 1;

/** Lo propio de cada forma, además de su página y su caja. */
function isDrawable(stamp: PdfStamp): boolean {
  switch (stamp.kind) {
    case "text":
      return (
        typeof stamp.text === "string" &&
        isPositive(stamp.fontSize) &&
        isFontFamily(stamp.font) &&
        typeof stamp.bold === "boolean" &&
        isHexColor(stamp.color)
      );
    case "image": {
      const { bytes, format } = stamp.image ?? {};
      return bytes?.byteLength > 0 && (format === "png" || format === "jpeg");
    }
    case "highlight":
      return isHexColor(stamp.color);
    case "rect":
    case "ellipse":
      return isHexColor(stamp.color) && isPositive(stamp.lineWidth);
    case "path":
      return (
        isHexColor(stamp.color) &&
        isPositive(stamp.lineWidth) &&
        isList(stamp.points) &&
        stamp.points.length >= 2 &&
        stamp.points.every((point) => isShare(point?.x) && isShare(point?.y))
      );
    case "check":
    case "cross":
      return true;
    default:
      return false;
  }
}

/** Los valores nuevos de cada campo pedido; los que no cambian nada quedan afuera. */
function changesOf(
  fields: ReadonlyMap<string, Field>,
  wanted: ReadonlyArray<PdfFieldValue>,
  documentId: string,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const changes = new Map<string, ReadonlyArray<string>>();
  for (const { name, values } of wanted) {
    const field = fields.get(name);
    const invalid = (): never => {
      throw new InvalidInputError("Un casillero no admite lo pedido.", { documentId });
    };
    if (field === undefined || has(field.flags, FLAG.readOnly) || !isList(values)) {
      return invalid();
    }
    const next = field.kind === "text" ? values.map(newlines).filter((v) => v !== "") : values;
    const many = field.kind === "list" && has(field.flags, FLAG.multiSelect);
    if (next.length > (many ? field.options.length : 1)) invalid();
    if (field.kind === "text" && (next[0]?.length ?? 0) > (field.maxLength ?? Infinity)) invalid();
    const free =
      field.kind === "text" || (field.kind === "dropdown" && has(field.flags, FLAG.edit));
    const allowed = field.kind === "checkbox" ? ["on"] : field.options;
    if (!free && !next.every((value) => allowed.includes(value))) invalid();
    const same =
      next.length === field.values.length && next.every((value) => field.values.includes(value));
    if (!same) changes.set(name, next);
  }
  return changes;
}

// ─── Dibujar un casillero ───

const MIN_SIZE = 4;
/** El tope del tamaño automático: el que muestra la pantalla de completar. */
const MAX_AUTO_SIZE = 12;
const LINE_HEIGHT = 1.15;
const SELECTED = rgb(0.6, 0.76, 0.85);

/** El texto de `/DA`: tamaño (0 es automático) y color. */
function appearanceTextOf(field: Field, widget: PDFDict, doc: PDFDocument): [number, Color] {
  const acroForm = dictAt(doc.catalog, "AcroForm");
  const da =
    textOf(widget.lookup(key("DA"))) ??
    textOf(inherited(field.dict, "DA")) ??
    textOf(acroForm?.lookup(key("DA"))) ??
    "";
  const size = Number(/([\d.]+)\s+Tf/.exec(da)?.[1] ?? 0);
  const found = /((?:[\d.]+\s+){1,4})(g|rg|k)(?![a-z])/.exec(da);
  const parts = (found?.[1] ?? "").trim().split(/\s+/).map(Number);
  const [a = 0, b = 0, c = 0, d = 0] = parts;
  const color =
    found?.[2] === "rg" ? rgb(a, b, c) : found?.[2] === "k" ? cmyk(a, b, c, d) : grayscale(a);
  return [Number.isFinite(size) ? size : 0, color];
}

function colorOf(components: PDFArray | undefined): Color | undefined {
  if (components === undefined) return undefined;
  const [a = 0, b = 0, c = 0, d = 0] = components.asArray().map((_, i) => {
    const value = components.lookup(i);
    return value instanceof PDFNumber ? value.asNumber() : 0;
  });
  if (components.size() === 1) return grayscale(a);
  if (components.size() === 3) return rgb(a, b, c);
  return components.size() === 4 ? cmyk(a, b, c, d) : undefined;
}

/** Los renglones que entran en `width`; una palabra más ancha que la caja se parte. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (line: string): boolean => font.widthOfTextAtSize(line, size) <= width;
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(" ")) {
      const joined = line === "" ? word : `${line} ${word}`;
      if (fits(joined)) {
        line = joined;
        continue;
      }
      if (line !== "") lines.push(line);
      line = "";
      for (const char of word) {
        if (line !== "" && !fits(line + char)) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    return [...lines, line];
  });
}

interface Area {
  readonly width: number;
  readonly height: number;
  readonly border: number;
}

interface Line {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

interface Layout {
  readonly size: number;
  readonly lines: ReadonlyArray<Line>;
  /** Los renglones elegidos de una lista: se pintan detrás. */
  readonly highlights: ReadonlyArray<number>;
}

function aligned(quadding: number, width: number, inner: number, pad: number): number {
  if (quadding === 1) return pad + (inner - width) / 2;
  return quadding === 2 ? pad + inner - width : pad;
}

/** Dónde va el valor de un casillero de texto o de una lista, con el tamaño que entra. */
function layoutText(
  field: Field,
  values: ReadonlyArray<string>,
  font: PDFFont,
  declared: number,
  area: Area,
  quadding: number,
): Layout {
  const { width, height, border } = area;
  const pad = border + 1;
  const inner = Math.max(1, width - 2 * pad);
  const innerHeight = Math.max(1, height - 2 * pad);
  const ascent = (size: number): number => font.heightAtSize(size, { descender: false });
  const widthOf = (text: string, size: number): number => font.widthOfTextAtSize(text, size);
  const shown = has(field.flags, FLAG.password)
    ? values.map((value) => "*".repeat(value.length))
    : values;

  if (field.kind === "list") {
    const picked = field.options.flatMap((option, i) => (shown.includes(option) ? [i] : []));
    const first = picked[0] ?? 0;
    // Todo lo elegido tiene que quedar a la vista: el papel no se puede desplazar.
    const needed = (picked.at(-1) ?? first) - first + 1;
    const size = Math.max(
      MIN_SIZE,
      Math.min(
        declared || MAX_AUTO_SIZE,
        innerHeight / (needed * LINE_HEIGHT),
        ...field.options.map((option) => inner / widthOf(option || " ", 1)),
      ),
    );
    const step = size * LINE_HEIGHT;
    const rows = Math.max(1, Math.floor(innerHeight / step));
    // Si no entran todas, se ve desde la primera elegida, como un lector que bajó la lista.
    const top = Math.max(0, Math.min(first, field.options.length - rows));
    const visible = field.options.slice(top, top + rows);
    return {
      size,
      lines: visible.map((text, i) => ({
        text,
        x: pad,
        y: height - pad - ascent(size) - i * step,
      })),
      highlights: visible.flatMap((text, i) => (shown.includes(text) ? [i] : [])),
    };
  }

  const value = shown[0] ?? "";
  const comb = has(field.flags, FLAG.comb) && !has(field.flags, FLAG.multiline);
  if (field.kind === "text" && comb && field.maxLength !== undefined && field.maxLength > 0) {
    const chars = Array.from(value.replace(/\n/g, " "));
    const cell = width / field.maxLength;
    const size = Math.max(
      MIN_SIZE,
      Math.min(
        declared || MAX_AUTO_SIZE,
        innerHeight / font.heightAtSize(1),
        ...chars.map((char) => cell / widthOf(char, 1)),
      ),
    );
    const free = field.maxLength - chars.length;
    const skip = quadding === 2 ? free : quadding === 1 ? Math.floor(free / 2) : 0;
    const y = (height - ascent(size)) / 2;
    return {
      size,
      lines: chars.map((text, i) => ({
        text,
        x: cell * (skip + i) + (cell - widthOf(text, size)) / 2,
        y,
      })),
      highlights: [],
    };
  }

  if (field.kind === "text" && has(field.flags, FLAG.multiline)) {
    let size = declared || MAX_AUTO_SIZE;
    let lines = wrap(value, font, size, inner);
    while (
      size > MIN_SIZE &&
      ascent(size) + (lines.length - 1) * size * LINE_HEIGHT > innerHeight
    ) {
      size = Math.max(MIN_SIZE, size - 0.5);
      lines = wrap(value, font, size, inner);
    }
    return {
      size,
      lines: lines.map((text, i) => ({
        text,
        x: aligned(quadding, widthOf(text, size), inner, pad),
        y: height - pad - ascent(size) - i * size * LINE_HEIGHT,
      })),
      highlights: [],
    };
  }

  const text = value.replace(/\n/g, " ");
  const size = Math.max(
    MIN_SIZE,
    Math.min(
      declared || MAX_AUTO_SIZE,
      innerHeight / font.heightAtSize(1),
      inner / widthOf(text || " ", 1),
    ),
  );
  return {
    size,
    lines: [
      {
        text,
        x: aligned(quadding, widthOf(text, size), inner, pad),
        y: (height - ascent(size)) / 2,
      },
    ],
    highlights: [],
  };
}

/** Una tilde o una cruz con trazos, en la caja `width` por `height`. */
function mark(kind: "check" | "cross", width: number, height: number): PDFOperator[] {
  const at = (x: number, y: number): [number, number] => [x * width, y * height];
  const path =
    kind === "check"
      ? [moveTo(...at(0.15, 0.52)), lineTo(...at(0.4, 0.22)), lineTo(...at(0.86, 0.8))]
      : [
          moveTo(...at(0.18, 0.18)),
          lineTo(...at(0.82, 0.82)),
          moveTo(...at(0.18, 0.82)),
          lineTo(...at(0.82, 0.18)),
        ];
  return [
    setStrokingColor(grayscale(0)),
    setLineWidth(Math.min(width, height) * 0.12),
    setLineCap(1),
    ...path,
    stroke(),
  ];
}

/** El punto de una opción elegida: un círculo de cuatro curvas. */
function dot(width: number, height: number): PDFOperator[] {
  const x = width / 2;
  const y = height / 2;
  const r = Math.min(width, height) * 0.25;
  const k = r * 0.5523;
  return [
    setFillingColor(grayscale(0)),
    moveTo(x + r, y),
    appendBezierCurve(x + r, y + k, x + k, y + r, x, y + r),
    appendBezierCurve(x - k, y + r, x - r, y + k, x - r, y),
    appendBezierCurve(x - r, y - k, x - k, y - r, x, y - r),
    appendBezierCurve(x + k, y - r, x + r, y - k, x + r, y),
    closePath(),
    fill(),
  ];
}

const turned = (angle: number, x: number, y: number): PDFOperator => {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.round(Math.cos(radians));
  const sin = Math.round(Math.sin(radians));
  return concatTransformationMatrix(cos, sin, -sin, cos, x, y);
};

function writeLines(
  page: PDFPage,
  font: PDFFont,
  size: number,
  color: Color,
  lines: ReadonlyArray<Line>,
): PDFOperator[] {
  const name = page.node.newFontDictionary("Anonly", font.ref);
  return lines.flatMap(({ text, x, y }) => [
    beginText(),
    setFillingColor(color),
    setFontAndSize(name, size),
    setTextMatrix(1, 0, 0, 1, x, y),
    showText(font.encodeText(text.replace(/\t/g, " "))),
    endText(),
  ]);
}

/** El origen del casillero girado dentro de su `Rect`, y el tamaño que ve quien escribe. */
function placeOf(widget: PDFDict): { origin: PDFOperator; width: number; height: number } {
  const { x, y, width, height } = rectOf(widget);
  const value = dictAt(widget, "MK")?.lookup(key("R"));
  const angle = value instanceof PDFNumber ? ((value.asNumber() % 360) + 360) % 360 : 0;
  if (angle === 90) return { origin: turned(90, x + width, y), width: height, height: width };
  if (angle === 180) return { origin: turned(180, x + width, y + height), width, height };
  if (angle === 270) return { origin: turned(270, x, y + height), width: height, height: width };
  return { origin: turned(0, x, y), width, height };
}

/** El valor de un casillero de texto o lista, dibujado con su fondo y su borde. */
function drawValue(
  doc: PDFDocument,
  page: PDFPage,
  field: Field,
  widget: PDFDict,
  values: ReadonlyArray<string>,
  font: PDFFont,
): void {
  const { origin, width, height } = placeOf(widget);
  if (width <= 0 || height <= 0) return;
  const characteristics = dictAt(widget, "MK");
  const background = colorOf(
    characteristics === undefined ? undefined : arrayAt(characteristics, "BG"),
  );
  const borderColor = colorOf(
    characteristics === undefined ? undefined : arrayAt(characteristics, "BC"),
  );
  const borderStyle = dictAt(widget, "BS")?.lookup(key("W"));
  const border =
    borderColor === undefined ? 0 : borderStyle instanceof PDFNumber ? borderStyle.asNumber() : 1;
  const [declared, color] = appearanceTextOf(field, widget, doc);
  const quadding = widget.lookup(key("Q")) ?? inherited(field.dict, "Q");
  const layout = layoutText(
    field,
    values,
    font,
    declared,
    { width, height, border },
    quadding instanceof PDFNumber ? quadding.asNumber() : 0,
  );

  const operators: PDFOperator[] = [pushGraphicsState(), origin];
  if (background !== undefined) {
    operators.push(setFillingColor(background), rectangle(0, 0, width, height), fill());
  }
  if (borderColor !== undefined && border > 0) {
    operators.push(
      setStrokingColor(borderColor),
      setLineWidth(border),
      rectangle(border / 2, border / 2, width - border, height - border),
      stroke(),
    );
  }
  operators.push(
    rectangle(border, border, width - 2 * border, height - 2 * border),
    clip(),
    endPath(),
  );
  const step = layout.size * LINE_HEIGHT;
  for (const row of layout.highlights) {
    operators.push(
      setFillingColor(SELECTED),
      rectangle(border, height - border - 1 - (row + 1) * step, width - 2 * border, step),
      fill(),
    );
  }
  operators.push(...writeLines(page, font, layout.size, color, layout.lines), popGraphicsState());
  page.pushOperators(...operators);
}

const hasAppearance = (widget: PDFDict): boolean =>
  dictAt(widget, "AP")?.lookup(key("N")) !== undefined;

/**
 * Casilla u opción: elige el estado de su apariencia, o dibuja la marca si no la
 * trae. Lo que no se cambió sale como estaba.
 */
function drawToggle(
  page: PDFPage,
  kind: Kind,
  { dict, onState }: Widget,
  on: boolean,
  changed: boolean,
): void {
  if (changed) dict.set(key("AS"), on && onState !== undefined ? onState : key("Off"));
  if (onState !== undefined || (!changed && hasAppearance(dict))) {
    stampAppearance(page, dict);
    return;
  }
  if (!on || isNotShown(page.doc, dict)) return;
  const { origin, width, height } = placeOf(dict);
  page.pushOperators(
    pushGraphicsState(),
    origin,
    ...(kind === "radio" ? dot(width, height) : mark("check", width, height)),
    popGraphicsState(),
  );
}

// ─── Lo agregado encima ───

/** Lo que se comparte entre agregados: cada imagen, letra y estado entra una vez. */
interface Shared {
  readonly images: Map<ArrayBuffer, PDFImage>;
  readonly fonts: Map<StandardFonts, PDFFont>;
  highlight?: PDFRef;
}

/** La elipse inscripta en la caja, con cuatro curvas. */
function ellipse(width: number, height: number): PDFOperator[] {
  const rx = width / 2;
  const ry = height / 2;
  const kx = rx * 0.5523;
  const ky = ry * 0.5523;
  return [
    moveTo(width, ry),
    appendBezierCurve(width, ry + ky, rx + kx, height, rx, height),
    appendBezierCurve(rx - kx, height, 0, ry + ky, 0, ry),
    appendBezierCurve(0, ry - ky, rx - kx, 0, rx, 0),
    appendBezierCurve(rx + kx, 0, width, ry - ky, width, ry),
    closePath(),
  ];
}

/** Largo y apertura de cada trazo de la punta (§6.18). */
const ARROW_LENGTH = (lineWidth: number): number => 8 + 3 * lineWidth;
const ARROW_ANGLE = 0.5;

/** Los puntos, de 0 a 1 en la caja vista, y la punta sobre el último tramo con largo. */
function pathOf(
  { points, lineWidth, arrow }: Extract<PdfStamp, { readonly kind: "path" }>,
  width: number,
  height: number,
): PDFOperator[] {
  const [first, ...rest] = points.map(({ x, y }) => [x * width, (1 - y) * height] as const);
  if (first === undefined) return [];
  const operators = [moveTo(...first), ...rest.map((point) => lineTo(...point))];
  const tip = rest.at(-1) ?? first;
  const before = [first, ...rest].reverse().find(([x, y]) => x !== tip[0] || y !== tip[1]);
  if (arrow !== true || before === undefined) return operators;
  const heading = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
  const length = ARROW_LENGTH(lineWidth);
  const barb = (turn: number): [number, number] => [
    tip[0] - length * Math.cos(heading + turn),
    tip[1] - length * Math.sin(heading + turn),
  ];
  return [
    ...operators,
    moveTo(...barb(ARROW_ANGLE)),
    lineTo(...tip),
    lineTo(...barb(-ARROW_ANGLE)),
  ];
}

/** Lo que se dibuja de un agregado, con el origen abajo a la izquierda de su caja. */
async function contentOf(
  doc: PDFDocument,
  page: PDFPage,
  stamp: Exclude<PdfStamp, { readonly kind: "image" }>,
  shared: Shared,
): Promise<PDFOperator[]> {
  const { width, height } = stamp.bbox;
  switch (stamp.kind) {
    case "text": {
      const family = standardFont(stamp.font, stamp.bold);
      const font = shared.fonts.get(family) ?? (await doc.embedFont(family));
      shared.fonts.set(family, font);
      return writeLines(
        page,
        font,
        stamp.fontSize,
        colorOfHex(stamp.color),
        newlines(stamp.text)
          .split("\n")
          .map((text, i) => ({
            text,
            x: 0,
            y: height - stamp.fontSize * (BASELINE[stamp.font] + 1.2 * i),
          })),
      );
    }
    case "highlight": {
      shared.highlight ??= doc.context.register(
        doc.context.obj({ Type: "ExtGState", ca: 0.5, BM: "Multiply" }),
      );
      return [
        setGraphicsState(page.node.newExtGState("GS", shared.highlight)),
        setFillingColor(colorOfHex(stamp.color)),
        rectangle(0, 0, width, height),
        fill(),
      ];
    }
    case "rect":
    case "ellipse":
      return [
        setStrokingColor(colorOfHex(stamp.color)),
        setLineWidth(stamp.lineWidth),
        ...(stamp.kind === "rect" ? [rectangle(0, 0, width, height)] : ellipse(width, height)),
        stroke(),
      ];
    case "path":
      return [
        setStrokingColor(colorOfHex(stamp.color)),
        setLineWidth(stamp.lineWidth),
        setLineCap(1),
        setLineJoin(1),
        ...pathOf(stamp, width, height),
        stroke(),
      ];
    default:
      return mark(stamp.kind, width, height);
  }
}

async function drawStamp(
  doc: PDFDocument,
  page: PDFPage,
  stamp: PdfStamp,
  shared: Shared,
): Promise<void> {
  const frame = frameOf(page);
  const { x, y, width, height } = stamp.bbox;
  // El origen es la esquina de abajo a la izquierda de la caja, como se ve: lo dibujado sale derecho.
  const corner = toPdfPoint(frame, x, y + height);
  const origin = turned(frame.angle, corner.x, corner.y);
  if (stamp.kind === "image") {
    // La misma firma en varias hojas entra una sola vez al archivo.
    const { bytes, format } = stamp.image;
    const image =
      shared.images.get(bytes) ??
      (format === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes));
    shared.images.set(bytes, image);
    const scale = Math.min(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    const name = page.node.newXObject("Firma", image.ref);
    page.pushOperators(
      pushGraphicsState(),
      origin,
      concatTransformationMatrix(w, 0, 0, h, (width - w) / 2, (height - h) / 2),
      drawObject(name),
      popGraphicsState(),
    );
    return;
  }
  const content = await contentOf(doc, page, stamp, shared);
  page.pushOperators(pushGraphicsState(), origin, ...content, popGraphicsState());
}

// ─── Aplanar ───

interface FlattenPlan {
  readonly fields: ReadonlyMap<string, Field>;
  /** Las referencias de todo el árbol de campos, para borrarlas. */
  readonly nodes: Set<PDFRef>;
  readonly changes: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Hace falta si hay casilleros de texto o listas. */
  readonly font: PDFFont | undefined;
  /** Al completar, una letra que no se puede escribir falla; al aplanar sale «?». */
  readonly missingGlyph: "fail" | "replace";
  /** Lo agregado encima, que también tiene que poder escribirse. */
  readonly texts: ReadonlyArray<string>;
  readonly checkpoint: () => Promise<void>;
}

/** Lleva cada casillero a la página y borra los campos. */
async function flatten(doc: PDFDocument, plan: FlattenPlan): Promise<void> {
  const { fields, nodes, changes, font, missingGlyph, checkpoint } = plan;
  const stale = dictAt(doc.catalog, "AcroForm")?.lookup(key("NeedAppearances"))?.toString();
  const writable = font === undefined ? () => false : writableBy(font);
  const owners = new Map<PDFDict, { readonly field: Field; readonly index: number }>();
  /** Los casilleros de texto y listas que hay que dibujar, con su valor. */
  const redrawn = new Map<PDFDict, ReadonlyArray<string>>();
  const texts = [...plan.texts];
  for (const field of fields.values()) {
    const changed = changes.get(field.name);
    field.widgets.forEach((widget, index) => {
      owners.set(widget.dict, { field, index });
      if (field.kind === "checkbox" || field.kind === "radio") return;
      const values = changed ?? ownValues(field, widget);
      const shown = field.kind === "list" ? field.options : values;
      const missing = !hasAppearance(widget.dict) && values.length > 0;
      // Con `NeedAppearances` la apariencia guardada puede ser vieja: se rehace si se puede escribir.
      const rebuild = stale === "true" && values.length > 0 && shown.every(writable);
      if (changed === undefined && !missing && !rebuild) return;
      redrawn.set(widget.dict, values);
      texts.push(...shown);
    });
  }
  // Antes de tocar una página: la librería pondría «?» sin avisar.
  if (missingGlyph === "fail" && !texts.every(writable)) {
    throw new PdfToolFailedError("fill", "font");
  }
  const safe = (text: string): string =>
    Array.from(text, (char) => (writable(char) ? char : "?")).join("");

  for (const page of doc.getPages()) {
    await checkpoint();
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    for (let i = 0; i < annots.size(); i += 1) {
      const dict = doc.context.lookup(annots.get(i));
      if (!isWidget(dict)) continue;
      const owner = owners.get(dict);
      const values = redrawn.get(dict);
      if (owner?.field.kind === "checkbox" || owner?.field.kind === "radio") {
        const { field, index } = owner;
        const next = changes.get(field.name);
        const now =
          next ??
          (field.kind === "radio"
            ? field.values
            : ownValues(field, field.widgets[index] as Widget));
        const on =
          field.kind === "radio" ? now.includes(field.options[index] as string) : now.length > 0;
        drawToggle(page, field.kind, field.widgets[index] as Widget, on, next !== undefined);
      } else if (owner !== undefined && values !== undefined && font !== undefined) {
        const field = { ...owner.field, options: owner.field.options.map(safe) };
        if (!isNotShown(doc, dict)) drawValue(doc, page, field, dict, values.map(safe), font);
      } else stampAppearance(page, dict);
    }
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const entry = annots.get(i);
      if (!isWidget(doc.context.lookup(entry))) continue;
      if (entry instanceof PDFRef) nodes.add(entry);
      annots.remove(i);
    }
  }
  // Los campos y los widgets se borran aunque algo más los apunte (etiquetas, `CO`).
  for (const ref of nodes) doc.context.delete(ref);
  doc.catalog.delete(key("AcroForm"));
  doc.catalog.delete(key("NeedsRendering"));
}

function hasWidgets(doc: PDFDocument): boolean {
  return doc.getPages().some((page) => {
    const annots = page.node.Annots();
    if (annots === undefined) return false;
    return annots.asArray().some((ref) => isWidget(doc.context.lookup(ref)));
  });
}

/**
 * Deja cada campo de formulario como contenido de la página, con el valor que se
 * ve. Se lleva los widgets de las firmas: queda el sello y no la firma rota.
 */
export async function flattenForm(doc: PDFDocument): Promise<void> {
  if (doc.catalog.lookup(key("AcroForm")) === undefined && !hasWidgets(doc)) return;
  const nodes = new Set<PDFRef>();
  const fields = collectFields(doc, nodes);
  const written = [...fields.values()].some(({ kind }) => kind !== "checkbox" && kind !== "radio");
  await flatten(doc, {
    fields,
    nodes,
    changes: new Map(),
    font: written ? await doc.embedFont(StandardFonts.Helvetica) : undefined,
    missingGlyph: "replace",
    texts: [],
    checkpoint: () => Promise.resolve(),
  });
}

/** Suma las páginas de `source` al final de `target`, con su tamaño y su giro. */
export async function appendDocument(target: PDFDocument, source: PDFDocument): Promise<void> {
  await flattenForm(source);
  await cutLayersOff(source, "merge");
  const pages = await target.copyPages(source, source.getPageIndices());
  for (const page of pages) target.addPage(page);
}

// ─── Entrada ───

/**
 * Pone los valores, aplana y dibuja lo agregado. Todo lo que puede estar mal se
 * comprueba antes de tocar una página.
 */
export async function fillDocument(
  doc: PDFDocument,
  wanted: ReadonlyArray<PdfFieldValue>,
  stamps: ReadonlyArray<PdfStamp>,
  documentId: string,
  checkpoint: () => Promise<void>,
): Promise<void> {
  if (!isList(wanted) || !isList(stamps)) {
    throw new InvalidInputError("fields y stamps tienen que ser listas.", { documentId });
  }
  const pages = doc.getPages();
  for (const stamp of stamps) assertStamp(stamp, pages.length, documentId);
  const nodes = new Set<PDFRef>();
  const fields = collectFields(doc, nodes);
  const changes = changesOf(fields, wanted, documentId);

  // Si no se usa, la letra no queda en el archivo: se barre por no tener referencia.
  const font = await doc.embedFont(StandardFonts.Helvetica);
  await flatten(doc, {
    fields,
    nodes,
    changes,
    font,
    missingGlyph: "fail",
    texts: stamps.flatMap((stamp) => (stamp.kind === "text" ? [stamp.text] : [])),
    checkpoint,
  });

  const shared: Shared = {
    images: new Map(),
    fonts: new Map([[StandardFonts.Helvetica, font]]),
  };
  for (const stamp of stamps) {
    await checkpoint();
    await drawStamp(doc, pages[stamp.pageIndex] as PDFPage, stamp, shared);
  }
}
