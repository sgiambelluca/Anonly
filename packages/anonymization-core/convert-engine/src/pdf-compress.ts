/**
 * «Comprimir» (`Convert_Engine.md` §6.16): sin objetos sueltos, sin flujos
 * repetidos ni sin comprimir, y las fotos a los ppp que pide el nivel. Una sola
 * imagen decodificada vive a la vez.
 */

import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
} from "@cantoo/pdf-lib";

import { jpegBytesOf, filtersOf, stripJpeg } from "./pdf-clean-tool.js";
import { sweepOrphans } from "./pdf-clean.js";
import {
  decodeStream,
  dictAt,
  pageBytes,
  parseContent,
  subtypeOf,
  xObjectAt,
} from "./pdf-content.js";
import { channelsOf, hasOwnDecode, samplesOf } from "./pdf-extract.js";
import { shrinkToJpeg, type ShrinkSource } from "./recode-native.js";

export interface CompressPreset {
  readonly dpi: number;
  readonly quality: number;
}

export interface CompressLimits {
  readonly maxImagePixels: number;
  readonly checkpoint: () => Promise<void>;
}

/** Una imagen con un lado menor que esto queda como está. */
const MIN_SIDE = 64;
const MAX_FORM_DEPTH = 12;
/** Filtros que el navegador no decodifica acá: fax y JPEG2000. */
const OPAQUE_FILTERS: ReadonlySet<string> = new Set(["CCITTFaxDecode", "JBIG2Decode", "JPXDecode"]);

const key = (name: string): PDFName => PDFName.of(name);

function numberOf(dict: PDFDict, name: string, fallback: number): number {
  const value = dict.lookup(key(name));
  return value instanceof PDFNumber ? value.asNumber() : fallback;
}

// ─── Flujos ───

/** Cambia cada referencia a un repetido por la que queda. */
function redirect(doc: PDFDocument, replaced: ReadonlyMap<PDFRef, PDFRef>): void {
  const walk = (object: PDFObject, depth: number): void => {
    if (depth > 64) return;
    if (object instanceof PDFStream) walk(object.dict, depth + 1);
    else if (object instanceof PDFArray) {
      object.asArray().forEach((value, i) => {
        const to = value instanceof PDFRef ? replaced.get(value) : undefined;
        if (to !== undefined) object.set(i, to);
        else if (!(value instanceof PDFRef)) walk(value, depth + 1);
      });
    } else if (object instanceof PDFDict) {
      for (const [name, value] of object.entries()) {
        const to = value instanceof PDFRef ? replaced.get(value) : undefined;
        if (to !== undefined) object.set(name, to);
        else if (!(value instanceof PDFRef)) walk(value, depth + 1);
      }
    }
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) walk(object, 0);
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Une los flujos idénticos. Vuelve a pasar: unir máscaras iguala a las imágenes que las usan. */
function mergeStreams(doc: PDFDocument): void {
  for (;;) {
    const groups = new Map<string, Array<readonly [PDFRef, PDFRawStream]>>();
    const replaced = new Map<PDFRef, PDFRef>();
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFRawStream)) continue;
      const signature = `${object.contents.length} ${object.dict.toString()}`;
      const group = groups.get(signature) ?? [];
      const same = group.find(([, other]) => sameBytes(other.contents, object.contents));
      if (same !== undefined) replaced.set(ref, same[0]);
      else groups.set(signature, [...group, [ref, object]]);
    }
    if (replaced.size === 0) return;
    redirect(doc, replaced);
    for (const ref of replaced.keys()) doc.context.delete(ref);
  }
}

/** Comprime lo que está sin filtro, salvo el XMP, que se lee sin abrir el PDF. */
function deflateStreams(doc: PDFDocument): void {
  const { context } = doc;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || filtersOf(object.dict).length > 0) continue;
    if (object.dict.lookup(key("Type")) === key("Metadata")) continue;
    const stream = context.flateStream(object.contents);
    for (const [name, value] of object.dict.entries()) {
      if (name !== key("Length")) stream.dict.set(name, value);
    }
    context.assign(ref, stream);
  }
}

// ─── Dónde y a qué tamaño se dibuja cada imagen ───

type Matrix = readonly [number, number, number, number, number, number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

interface DrawnSize {
  width: number;
  height: number;
}

interface Usage {
  /** El mayor tamaño en puntos en que se dibuja cada imagen. */
  readonly sizes: Map<PDFRef, DrawnSize>;
  /** Las de una página que no se puede leer: no se sabe a qué tamaño van. */
  readonly keep: Set<PDFRef>;
}

function matrixOf(values: ReadonlyArray<number>): Matrix {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = values;
  return [a, b, c, d, e, f];
}

function measure(
  doc: PDFDocument,
  bytes: Uint8Array,
  resources: PDFDict | undefined,
  base: Matrix,
  depth: number,
  usage: Usage,
  seen: Set<string>,
): void {
  const stack: Matrix[] = [];
  let ctm = base;
  for (const { name, operands } of parseContent(bytes)) {
    if (name === "q") stack.push(ctm);
    else if (name === "Q") ctm = stack.pop() ?? ctm;
    else if (name === "cm") {
      ctm = multiply(matrixOf(operands.map((o) => (o.type === "number" ? o.value : 0))), ctm);
    } else if (name === "Do" && operands[0]?.type === "name") {
      const resource = operands[0].value;
      const ref = dictAt(resources, "XObject")?.get(key(resource));
      const object = xObjectAt(resources, resource);
      if (!(ref instanceof PDFRef) || object === undefined) continue;
      if (subtypeOf(object) === "Image") {
        const size = usage.sizes.get(ref) ?? { width: 0, height: 0 };
        size.width = Math.max(size.width, Math.hypot(ctm[0], ctm[1]));
        size.height = Math.max(size.height, Math.hypot(ctm[2], ctm[3]));
        usage.sizes.set(ref, size);
      } else if (subtypeOf(object) === "Form" && depth < MAX_FORM_DEPTH) {
        const matrix = object.dict.lookup(key("Matrix"));
        const own =
          matrix instanceof PDFArray
            ? matrixOf(matrix.asArray().map((_, i) => Number(String(matrix.lookup(i)))))
            : matrixOf([]);
        const inner = multiply(own, ctm);
        // El mismo formulario a la misma escala no agrega nada.
        const visit = `${ref.tag} ${inner.slice(0, 4).join(" ")}`;
        if (seen.has(visit)) continue;
        seen.add(visit);
        const inside = dictAt(object.dict, "Resources") ?? resources;
        measure(doc, decodeStream(object), inside, inner, depth + 1, usage, seen);
      }
    }
  }
}

async function usageOf(doc: PDFDocument, checkpoint: () => Promise<void>): Promise<Usage> {
  const usage: Usage = { sizes: new Map(), keep: new Set() };
  const seen = new Set<string>();
  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    try {
      measure(doc, pageBytes(page), resources, matrixOf([]), 0, usage, seen);
    } catch {
      for (const value of dictAt(resources, "XObject")?.values() ?? []) {
        if (value instanceof PDFRef) usage.keep.add(value);
      }
    }
    await checkpoint();
  }
  return usage;
}

// ─── Las fotos ───

/** Las imágenes que son la máscara de otra. */
function masksOf(doc: PDFDocument): ReadonlySet<PDFRef> {
  const masks = new Set<PDFRef>();
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    for (const name of ["SMask", "Mask"]) {
      const value = object.dict.get(key(name));
      if (value instanceof PDFRef) masks.add(value);
    }
  }
  return masks;
}

/** Los píxeles o el JPEG de una imagen que se puede recodificar; `undefined` si no. */
function sourceOf(image: PDFRawStream, maxPixels: number): ShrinkSource | undefined {
  const { dict } = image;
  const width = numberOf(dict, "Width", 0);
  const height = numberOf(dict, "Height", 0);
  if (width < MIN_SIDE || height < MIN_SIDE || width * height > maxPixels) return undefined;
  if (dict.lookup(key("ImageMask"))?.toString() === "true") return undefined;
  if (numberOf(dict, "BitsPerComponent", 8) === 1 || hasOwnDecode(dict)) return undefined;
  // Una máscara por color no sobrevive a una compresión con pérdida.
  if (dict.lookup(key("Mask")) instanceof PDFArray) return undefined;
  const soft = dict.lookup(key("SMask"));
  if (soft instanceof PDFStream && soft.dict.has(key("Matte"))) return undefined;
  const filters = filtersOf(dict);
  const channels = channelsOf(dict.lookup(key("ColorSpace")));
  if (channels === undefined || filters.some((filter) => OPAQUE_FILTERS.has(filter))) {
    return undefined;
  }
  try {
    // Sin EXIF: el PDF no lo mira, y el navegador giraría la foto.
    if (filters.at(-1) === "DCTDecode") return { jpeg: stripJpeg(jpegBytesOf(image)) };
    const samples = samplesOf(image, channels);
    if (samples === undefined) return undefined;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      for (let c = 0; c < 3; c += 1)
        rgba[i * 4 + c] = samples[i * channels + (channels & 2 ? c : 0)] ?? 0;
      rgba[i * 4 + 3] = 255;
    }
    return { rgba, width, height };
  } catch {
    return undefined;
  }
}

async function shrinkImage(
  doc: PDFDocument,
  ref: PDFRef,
  drawn: DrawnSize,
  preset: CompressPreset,
  maxPixels: number,
): Promise<void> {
  const image = doc.context.lookup(ref);
  if (!(image instanceof PDFRawStream)) return;
  const source = sourceOf(image, maxPixels);
  if (source === undefined) return;
  const width = numberOf(image.dict, "Width", 0);
  const height = numberOf(image.dict, "Height", 0);
  const scale = Math.min(
    1,
    Math.max(
      ((drawn.width / 72) * preset.dpi) / width,
      ((drawn.height / 72) * preset.dpi) / height,
    ),
  );
  const target = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
  let jpeg: Uint8Array;
  try {
    jpeg = await shrinkToJpeg(source, target.width, target.height, preset.quality);
  } catch {
    // La que el navegador no decodifica queda como está.
    return;
  }
  if (jpeg.length >= image.contents.length) return;
  const { context } = doc;
  const dict = image.dict.clone(context);
  // El JPEG sale en RGB: un gris deja de serlo, y uno de tres canales conserva su espacio.
  if (channelsOf(dict.lookup(key("ColorSpace"))) !== 3) {
    dict.set(key("ColorSpace"), key("DeviceRGB"));
  }
  dict.delete(key("DecodeParms"));
  dict.set(key("Filter"), key("DCTDecode"));
  dict.set(key("Width"), context.obj(target.width));
  dict.set(key("Height"), context.obj(target.height));
  dict.set(key("BitsPerComponent"), context.obj(8));
  dict.set(key("Length"), context.obj(jpeg.length));
  context.assign(ref, PDFRawStream.of(dict, jpeg));
}

export async function compressDocument(
  doc: PDFDocument,
  preset: CompressPreset,
  { maxImagePixels, checkpoint }: CompressLimits,
): Promise<void> {
  sweepOrphans(doc);
  mergeStreams(doc);
  deflateStreams(doc);
  const { sizes, keep } = await usageOf(doc, checkpoint);
  const masks = masksOf(doc);
  for (const [ref, drawn] of sizes) {
    if (keep.has(ref) || masks.has(ref)) continue;
    await shrinkImage(doc, ref, drawn, preset, maxImagePixels);
    await checkpoint();
  }
}
