/**
 * El formato de la alineación (`core/OOXML.md` §6.5): bytes versionados que
 * solo escribe `encodeAlignment` y solo lee `decodeAlignment`. Guarda, por cada
 * carácter de las páginas, el carácter del texto del paquete con el que se
 * empareja; los pedazos del texto que no se ve; y las imágenes ubicadas con su
 * transformación. No guarda el texto del cuerpo, que ya está en el paquete y
 * en las páginas.
 */

import { OoxmlError } from "./errors.js";
import type { UnseenLabel } from "./text-model.js";

export interface DocxAlignment {
  readonly __brand: "DocxAlignment";
}

export interface AlignedPage {
  /** Palabras de la página que entraron a la alineación. */
  readonly wordCount: number;
  /** Caracteres normalizados de esas palabras. */
  readonly charCount: number;
  /** Dónde empiezan en `map`. */
  readonly start: number;
}

export interface AlignedPiece {
  readonly label: UnseenLabel;
  readonly text: string;
  /** El rango de caracteres del texto del paquete, `[s0, s1)`. */
  readonly s0: number;
  readonly s1: number;
}

export interface AlignedImage {
  readonly pageIndex: number;
  readonly bbox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly transform: readonly [number, number, number, number, number, number];
  /** Las partes de `word/media` que la imagen dibujada puede ser, con el giro o espejo (0 a 7) de cada una. */
  readonly parts: ReadonlyArray<{ readonly partName: string; readonly variant: number }>;
}

export interface AlignmentData extends DocxAlignment {
  readonly packageCrc: number;
  readonly textLength: number;
  readonly pages: ReadonlyArray<AlignedPage>;
  readonly map: Int32Array;
  readonly pieces: ReadonlyArray<AlignedPiece>;
  readonly images: ReadonlyArray<AlignedImage>;
  /** Por carácter de página donde empieza una palabra ubicada: los otros lugares del texto del paquete con la misma palabra (copias idénticas). */
  readonly ambiguous: ReadonlyMap<number, ReadonlyArray<number>>;
}

const MAGIC = 0x4c414e41;
const VERSION = 2;
const LABELS: ReadonlyArray<UnseenLabel> = [
  "Cuadro de texto",
  "Celda",
  "Encabezado",
  "Pie",
  "Nota al pie",
  "Nota al final",
  "Texto que no se dibujó",
];

export function isAlignmentData(value: DocxAlignment): value is AlignmentData {
  return typeof value === "object" && value !== null && "map" in value && "pages" in value;
}

export function asAlignmentData(value: DocxAlignment): AlignmentData {
  if (!isAlignmentData(value)) throw new OoxmlError("alignment", "la alineación no es válida");
  return value;
}

class Writer {
  private bytes = new Uint8Array(1 << 16);
  private view = new DataView(this.bytes.buffer);
  length = 0;
  private ensure(extra: number): void {
    if (this.length + extra <= this.bytes.length) return;
    let size = this.bytes.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.bytes);
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }
  u8(value: number): void {
    this.ensure(1);
    this.view.setUint8(this.length, value);
    this.length += 1;
  }
  u16(value: number): void {
    this.ensure(2);
    this.view.setUint16(this.length, value, true);
    this.length += 2;
  }
  u32(value: number): void {
    this.ensure(4);
    this.view.setUint32(this.length, value, true);
    this.length += 4;
  }
  f64(value: number): void {
    this.ensure(8);
    this.view.setFloat64(this.length, value, true);
    this.length += 8;
  }
  raw(data: Uint8Array): void {
    this.ensure(data.length);
    this.bytes.set(data, this.length);
    this.length += data.length;
  }
  int32s(data: Int32Array): void {
    this.ensure(data.length * 4);
    for (let i = 0; i < data.length; i += 1) {
      this.view.setInt32(this.length + i * 4, data[i] ?? -1, true);
    }
    this.length += data.length * 4;
  }
  done(): ArrayBuffer {
    return this.bytes.slice(0, this.length).buffer as ArrayBuffer;
  }
}

export function encodeAlignment(alignment: DocxAlignment): ArrayBuffer {
  const data = asAlignmentData(alignment);
  const w = new Writer();
  const encoder = new TextEncoder();
  w.u32(MAGIC);
  w.u32(VERSION);
  w.u32(data.packageCrc);
  w.u32(data.textLength);
  w.u32(data.pages.length);
  for (const page of data.pages) {
    w.u32(page.wordCount);
    w.u32(page.charCount);
  }
  w.u32(data.map.length);
  w.int32s(data.map);
  w.u32(data.pieces.length);
  for (const piece of data.pieces) {
    w.u8(Math.max(0, LABELS.indexOf(piece.label)));
    w.u32(piece.s0);
    w.u32(piece.s1);
    const text = encoder.encode(piece.text);
    w.u32(text.length);
    w.raw(text);
  }
  w.u32(data.images.length);
  for (const image of data.images) {
    w.u32(image.pageIndex);
    for (const v of [
      image.bbox.x,
      image.bbox.y,
      image.bbox.width,
      image.bbox.height,
      ...image.transform,
    ])
      w.f64(v);
    w.u16(image.parts.length);
    for (const part of image.parts) {
      const name = encoder.encode(part.partName);
      w.u16(name.length);
      w.raw(name);
      w.u8(part.variant);
    }
  }
  w.u32(data.ambiguous.size);
  for (const [at, starts] of data.ambiguous) {
    w.u32(at);
    w.u16(starts.length);
    for (const s of starts) w.u32(s);
  }
  return w.done();
}

export function decodeAlignment(bytes: ArrayBuffer): DocxAlignment {
  const fail = (): never => {
    throw new OoxmlError("alignment", "la alineación no se reconoce");
  };
  if (bytes.byteLength < 20) fail();
  const view = new DataView(bytes);
  const raw = new Uint8Array(bytes);
  const decoder = new TextDecoder();
  let at = 0;
  const need = (n: number): void => {
    if (at + n > bytes.byteLength) fail();
  };
  const u8 = (): number => {
    need(1);
    at += 1;
    return view.getUint8(at - 1);
  };
  const u16 = (): number => {
    need(2);
    at += 2;
    return view.getUint16(at - 2, true);
  };
  const u32 = (): number => {
    need(4);
    at += 4;
    return view.getUint32(at - 4, true);
  };
  const f64 = (): number => {
    need(8);
    at += 8;
    return view.getFloat64(at - 8, true);
  };
  if (u32() !== MAGIC || u32() !== VERSION) fail();
  const packageCrc = u32();
  const textLength = u32();
  const pageCount = u32();
  const pages: AlignedPage[] = [];
  let start = 0;
  for (let i = 0; i < pageCount; i += 1) {
    const wordCount = u32();
    const charCount = u32();
    pages.push({ wordCount, charCount, start });
    start += charCount;
  }
  const mapLength = u32();
  if (mapLength !== start) fail();
  need(mapLength * 4);
  const map = new Int32Array(mapLength);
  for (let i = 0; i < mapLength; i += 1) map[i] = view.getInt32(at + i * 4, true);
  at += mapLength * 4;
  const pieceCount = u32();
  const pieces: AlignedPiece[] = [];
  for (let i = 0; i < pieceCount; i += 1) {
    const label = LABELS[u8()];
    if (label === undefined) fail();
    const s0 = u32();
    const s1 = u32();
    const length = u32();
    need(length);
    const text = decoder.decode(raw.subarray(at, at + length));
    at += length;
    pieces.push({ label: label ?? "Texto que no se dibujó", text, s0, s1 });
  }
  const imageCount = u32();
  const images: AlignedImage[] = [];
  for (let i = 0; i < imageCount; i += 1) {
    const pageIndex = u32();
    const nums = Array.from({ length: 10 }, () => f64());
    const partCount = u16();
    const parts: { partName: string; variant: number }[] = [];
    for (let k = 0; k < partCount; k += 1) {
      const length = u16();
      need(length);
      const partName = decoder.decode(raw.subarray(at, at + length));
      at += length;
      parts.push({ partName, variant: u8() });
    }
    images.push({
      pageIndex,
      bbox: { x: nums[0] ?? 0, y: nums[1] ?? 0, width: nums[2] ?? 0, height: nums[3] ?? 0 },
      transform: [
        nums[4] ?? 0,
        nums[5] ?? 0,
        nums[6] ?? 0,
        nums[7] ?? 0,
        nums[8] ?? 0,
        nums[9] ?? 0,
      ],
      parts,
    });
  }
  const ambiguousCount = u32();
  const ambiguous = new Map<number, number[]>();
  for (let i = 0; i < ambiguousCount; i += 1) {
    const at = u32();
    const n = u16();
    ambiguous.set(
      at,
      Array.from({ length: n }, () => u32()),
    );
  }
  const data: AlignmentData = {
    ambiguous,
    __brand: "DocxAlignment",
    packageCrc,
    textLength,
    pages,
    map,
    pieces,
    images,
  };
  return data;
}
