/**
 * «Extraer las imágenes» (ADR-258 §1, `Convert_Engine.md` §6.13): cada imagen que
 * dibuja alguna página, en orden y una sola vez. Un JPEG sale como está; las
 * demás, en PNG. Lo que no se puede sacar así deja `complete: false`.
 */

import type { EncodedPageImage } from "@anonly/shared";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  type PDFDocument,
  type PDFObject,
} from "@cantoo/pdf-lib";

import { filtersOf, jpegBytesOf } from "./pdf-clean-tool.js";
import { subtypeOf, walkPage, xObjectAt, type Walked } from "./pdf-content.js";

/** Una imagen más chica que esto de lado no cuenta. */
export const MIN_IMAGE_SIDE = 16;

const PLAIN_FILTERS: ReadonlySet<string> = new Set([
  "FlateDecode",
  "LZWDecode",
  "ASCII85Decode",
  "ASCIIHexDecode",
  "RunLengthDecode",
]);

const key = (name: string): PDFName => PDFName.of(name);

function numberOf(dict: PDFDict, name: string, fallback: number): number {
  const value = dict.lookup(key(name));
  return value instanceof PDFNumber ? value.asNumber() : fallback;
}

/** Cuántos canales tiene, si es gris o RGB; `undefined` con cualquier otro espacio. */
export function channelsOf(space: PDFObject | undefined): 1 | 3 | undefined {
  if (space instanceof PDFName) {
    if (space === key("DeviceGray")) return 1;
    return space === key("DeviceRGB") ? 3 : undefined;
  }
  if (!(space instanceof PDFArray)) return undefined;
  const family = space.lookup(0);
  if (family === key("CalGray")) return 1;
  if (family === key("CalRGB")) return 3;
  const profile = space.lookup(1);
  if (family !== key("ICCBased") || !(profile instanceof PDFRawStream)) return undefined;
  const n = numberOf(profile.dict, "N", 0);
  return n === 1 || n === 3 ? n : undefined;
}

/** `Decode` que no es el normal cambiaría los colores. */
export function hasOwnDecode(dict: PDFDict): boolean {
  const decode = dict.lookup(key("Decode"));
  if (!(decode instanceof PDFArray)) return false;
  return decode.asArray().some((_, i) => {
    const value = decode.lookup(i);
    return !(value instanceof PDFNumber) || value.asNumber() !== i % 2;
  });
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Deshace el predictor de `DecodeParms`, que la librería no aplica. */
function unpredict(data: Uint8Array, parms: PDFDict | undefined): Uint8Array | undefined {
  const predictor = parms ? numberOf(parms, "Predictor", 1) : 1;
  if (parms === undefined || predictor === 1) return data;
  const colors = numberOf(parms, "Colors", 1);
  const bits = numberOf(parms, "BitsPerComponent", 8);
  const stride = Math.ceil((numberOf(parms, "Columns", 1) * colors * bits) / 8);
  const step = Math.max(1, Math.ceil((colors * bits) / 8));
  if (predictor === 2) {
    if (bits !== 8) return undefined;
    const out = data.slice();
    for (let row = 0; row + stride <= out.length; row += stride) {
      for (let i = step; i < stride; i += 1) {
        out[row + i] = ((out[row + i] ?? 0) + (out[row + i - step] ?? 0)) & 0xff;
      }
    }
    return out;
  }
  const rows = Math.floor(data.length / (stride + 1));
  const out = new Uint8Array(rows * stride);
  for (let row = 0; row < rows; row += 1) {
    const filter = data[row * (stride + 1)];
    for (let i = 0; i < stride; i += 1) {
      const at = row * stride + i;
      const left = i >= step ? (out[at - step] ?? 0) : 0;
      const up = row > 0 ? (out[at - stride] ?? 0) : 0;
      const corner = row > 0 && i >= step ? (out[at - stride - step] ?? 0) : 0;
      const add =
        filter === 1
          ? left
          : filter === 2
            ? up
            : filter === 3
              ? (left + up) >> 1
              : filter === 4
                ? paeth(left, up, corner)
                : 0;
      out[at] = ((data[row * (stride + 1) + 1 + i] ?? 0) + add) & 0xff;
    }
  }
  return out;
}

/** Las muestras de una imagen sin formato propio, en 8 bits; `undefined` si no se puede. */
export function samplesOf(image: PDFRawStream, channels: number): Uint8Array | undefined {
  const { dict } = image;
  const filters = filtersOf(dict);
  if (!filters.every((filter) => PLAIN_FILTERS.has(filter))) return undefined;
  const width = numberOf(dict, "Width", 0);
  const height = numberOf(dict, "Height", 0);
  const bits = numberOf(dict, "BitsPerComponent", 8);
  if (![1, 2, 4, 8, 16].includes(bits) || hasOwnDecode(dict)) return undefined;
  const parmsValue = dict.lookup(key("DecodeParms"));
  const parms =
    parmsValue instanceof PDFArray ? parmsValue.lookup(parmsValue.size() - 1) : parmsValue;
  let data: Uint8Array | undefined;
  try {
    data = unpredict(
      decodePDFRawStream(image).decode(),
      parms instanceof PDFDict ? parms : undefined,
    );
  } catch {
    return undefined;
  }
  const perRow = width * channels;
  const stride = Math.ceil((perRow * bits) / 8);
  if (data === undefined || data.length < stride * height) return undefined;
  if (bits === 8) return data.subarray(0, stride * height);
  const out = new Uint8Array(perRow * height);
  const max = 2 ** Math.min(bits, 8) - 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < perRow; x += 1) {
      const at = y * stride;
      if (bits === 16) out[y * perRow + x] = data[at + x * 2] ?? 0;
      else {
        const byte = data[at + Math.floor((x * bits) / 8)] ?? 0;
        const value = (byte >> (8 - bits - ((x * bits) % 8))) & max;
        out[y * perRow + x] = Math.round((value * 255) / max);
      }
    }
  }
  return out;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of out.subarray(4, data.length + 8)) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return out;
}

async function encodePng(
  samples: Uint8Array,
  alpha: Uint8Array | undefined,
  width: number,
  height: number,
  channels: 1 | 3,
): Promise<ArrayBuffer> {
  const out = channels + (alpha === undefined ? 0 : 1);
  const raw = new Uint8Array((width * out + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * (width * out + 1) + 1 + x * out;
      const from = (y * width + x) * channels;
      for (let c = 0; c < channels; c += 1) raw[at + c] = samples[from + c] ?? 0;
      if (alpha !== undefined) raw[at + channels] = alpha[y * width + x] ?? 255;
    }
  }
  const compressed = new Response(
    new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate")),
  );
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  // Tipo de color del PNG: gris 0, RGB 2, y con alfa 4 y 6.
  header[9] = (channels === 3 ? 2 : 0) + (alpha === undefined ? 0 : 4);
  const chunks = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(await compressed.arrayBuffer())),
    chunk("IEND", new Uint8Array(0)),
  ];
  return new Blob(chunks).arrayBuffer();
}

/** La imagen lista para guardar; `undefined` si no se puede sacar tal cual. */
async function encode(
  image: PDFRawStream,
  maxPixels: number,
): Promise<EncodedPageImage | undefined> {
  const { dict } = image;
  const widthPx = numberOf(dict, "Width", 0);
  const heightPx = numberOf(dict, "Height", 0);
  if (widthPx * heightPx > maxPixels || dict.lookup(key("ImageMask"))?.toString() === "true") {
    return undefined;
  }
  const channels = channelsOf(dict.lookup(key("ColorSpace")));
  if (channels === undefined) return undefined;

  if (filtersOf(dict).at(-1) === "DCTDecode") {
    if (hasOwnDecode(dict)) return undefined;
    try {
      const bytes = jpegBytesOf(image).slice().buffer;
      return { bytes, format: "jpeg", widthPx, heightPx };
    } catch {
      return undefined;
    }
  }
  if (dict.lookup(key("Mask")) !== undefined) return undefined;
  const samples = samplesOf(image, channels);
  if (samples === undefined) return undefined;
  const soft = dict.lookup(key("SMask"));
  let alpha: Uint8Array | undefined;
  if (soft instanceof PDFRawStream) {
    const same =
      numberOf(soft.dict, "Width", 0) === widthPx && numberOf(soft.dict, "Height", 0) === heightPx;
    alpha = same ? samplesOf(soft, 1) : undefined;
    if (alpha === undefined) return undefined;
  }
  const bytes = await encodePng(samples, alpha, widthPx, heightPx, channels);
  return { bytes, format: "png", widthPx, heightPx };
}

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer): boolean => {
  if (a.byteLength !== b.byteLength) return false;
  const other = new Uint8Array(b);
  return new Uint8Array(a).every((byte, i) => byte === other[i]);
};

export async function extractDocumentImages(
  doc: PDFDocument,
  maxPixels: number,
  checkpoint: () => Promise<void>,
): Promise<{ readonly images: ReadonlyArray<EncodedPageImage>; readonly complete: boolean }> {
  const images: EncodedPageImage[] = [];
  let complete = true;
  const taken = new Set<PDFRef>();
  const seenForms: Walked = new Map();
  for (const page of doc.getPages()) {
    const found: PDFRef[] = [];
    walkPage(
      doc,
      page,
      {
        content: (ops) => {
          for (const { op, resources } of ops) {
            // Una imagen incrustada en el contenido no sale por acá.
            if (op.name === "BI") complete = false;
            const operand = op.operands[0];
            if (op.name !== "Do" || operand?.type !== "name") continue;
            const object = xObjectAt(resources, operand.value);
            if (object === undefined || subtypeOf(object) !== "Image") continue;
            const xObjects = resources?.lookup(key("XObject"));
            const ref = xObjects instanceof PDFDict ? xObjects.get(key(operand.value)) : undefined;
            if (ref instanceof PDFRef) found.push(ref);
          }
          return [];
        },
        unreadable: () => {
          complete = false;
        },
      },
      seenForms,
    );
    for (const ref of found) {
      if (taken.has(ref)) continue;
      taken.add(ref);
      const object = doc.context.lookup(ref);
      if (!(object instanceof PDFRawStream)) {
        complete = false;
        continue;
      }
      const width = numberOf(object.dict, "Width", 0);
      const height = numberOf(object.dict, "Height", 0);
      if (width < MIN_IMAGE_SIDE || height < MIN_IMAGE_SIDE) continue;
      const image = await encode(object, maxPixels);
      if (image === undefined) complete = false;
      else if (!images.some((other) => sameBytes(other.bytes, image.bytes))) images.push(image);
      await checkpoint();
    }
    await checkpoint();
  }
  return { images, complete };
}
