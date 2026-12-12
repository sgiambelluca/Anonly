/**
 * Lectores de cabecera (`core/Convert_Engine.md` §6.1, ADR-239 §3).
 *
 * Funciones puras: leen el tamaño, la resolución declarada y la orientación de
 * cada imagen **sin decodificar píxeles** (5 a 15 ms, incluso con un TIFF de
 * 10 000 páginas, `Spike_Imagenes` §7). Es lo que permite rechazar una imagen
 * enorme antes de gastar un byte decodificándola.
 *
 * Cada lector devuelve `null` si la cabecera no es válida. Una lectura fuera de
 * rango (`RangeError` del `DataView`) es una cabecera truncada: `null`, nunca
 * una excepción.
 */

import type { ImageSourceFormat } from "./convert.types.js";

/** Las ocho orientaciones EXIF/TIFF (etiqueta 274). */
export type ImageOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ImageHeader {
  readonly width: number;
  readonly height: number;
  /** Resolución declarada, en puntos por pulgada. Ausente = no declarada. */
  readonly dpiX?: number;
  readonly dpiY?: number;
  readonly orientation?: ImageOrientation;
}

/** Una página de un TIFF: el índice dentro de la cadena principal de IFD, para ubicarla en lo que lee `utif2`. */
export interface TiffPageHeader extends ImageHeader {
  readonly ifdIndex: number;
}

const INCHES_PER_METER = 0.0254;
const CM_PER_INCH = 2.54;

function isDimension(value: number): boolean {
  return Number.isInteger(value) && value >= 1;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[offset + i];
    if (byte === undefined) return out;
    out += String.fromCharCode(byte);
  }
  return out;
}

function startsWith(bytes: Uint8Array, signature: ReadonlyArray<number>, offset = 0): boolean {
  return signature.every((byte, i) => bytes[offset + i] === byte);
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function withDpi(
  base: { readonly width: number; readonly height: number },
  dpiX: number | undefined,
  dpiY: number | undefined,
  orientation?: ImageOrientation,
): ImageHeader {
  return {
    width: base.width,
    height: base.height,
    ...(dpiX !== undefined && dpiY !== undefined ? { dpiX, dpiY } : {}),
    ...(orientation !== undefined ? { orientation } : {}),
  };
}

// ─── PNG ───

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** `IHDR` y, si está, `pHYs` con unidad metro. */
export function readPngHeader(bytes: Uint8Array): ImageHeader | null {
  if (!startsWith(bytes, PNG_SIGNATURE)) return null;
  const view = viewOf(bytes);
  if (view.getUint32(8) !== 13 || asciiAt(bytes, 12, 4) !== "IHDR") return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!isDimension(width) || !isDimension(height)) return null;

  let dpiX: number | undefined;
  let dpiY: number | undefined;
  // 8 de la firma + 4 de largo + 4 de tipo + 13 de datos + 4 de CRC.
  let offset = 33;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = asciiAt(bytes, offset + 4, 4);
    if (type === "IDAT" || type === "IEND") break;
    if (type === "pHYs" && length >= 9 && offset + 17 <= bytes.length) {
      const perMeterX = view.getUint32(offset + 8);
      const perMeterY = view.getUint32(offset + 12);
      const unit = view.getUint8(offset + 16);
      if (unit === 1 && perMeterX > 0 && perMeterY > 0) {
        dpiX = perMeterX * INCHES_PER_METER;
        dpiY = perMeterY * INCHES_PER_METER;
      }
      break;
    }
    offset += 12 + length;
  }
  return withDpi({ width, height }, dpiX, dpiY);
}

// ─── IFD (TIFF y EXIF) ───

interface IfdEntry {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  /** Posición absoluta del campo de 4 bytes valor/offset de la entrada. */
  readonly valueField: number;
}

interface IfdScan {
  readonly entries: ReadonlyMap<number, IfdEntry>;
  /** Offset (relativo a `base`) del IFD siguiente; 0 = fin de la cadena. */
  readonly next: number;
}

const TYPE_SIZES: Readonly<Record<number, number>> = { 1: 1, 3: 2, 4: 4, 5: 8 };

/** Lee un IFD en `base + offset`. Lanza `RangeError` si no entra en el buffer. */
function scanIfd(view: DataView, base: number, offset: number, little: boolean): IfdScan {
  const start = base + offset;
  const count = view.getUint16(start, little);
  const entries = new Map<number, IfdEntry>();
  for (let i = 0; i < count; i += 1) {
    const at = start + 2 + i * 12;
    const tag = view.getUint16(at, little);
    entries.set(tag, {
      tag,
      type: view.getUint16(at + 2, little),
      count: view.getUint32(at + 4, little),
      valueField: at + 8,
    });
  }
  const next = view.getUint32(start + 2 + count * 12, little);
  return { entries, next };
}

/** Posición absoluta del valor `index` de una entrada, o `undefined` si el tipo no se lee. */
function valuePosition(
  view: DataView,
  base: number,
  entry: IfdEntry,
  little: boolean,
  index: number,
): number | undefined {
  const size = TYPE_SIZES[entry.type];
  if (size === undefined || index >= entry.count) return undefined;
  const inline = size * entry.count <= 4;
  const origin = inline ? entry.valueField : base + view.getUint32(entry.valueField, little);
  return origin + index * size;
}

function entryInteger(
  view: DataView,
  base: number,
  entry: IfdEntry | undefined,
  little: boolean,
): number | undefined {
  if (entry === undefined) return undefined;
  const at = valuePosition(view, base, entry, little, 0);
  if (at === undefined) return undefined;
  switch (entry.type) {
    case 1:
      return view.getUint8(at);
    case 3:
      return view.getUint16(at, little);
    case 4:
      return view.getUint32(at, little);
    default:
      return undefined;
  }
}

function entryRational(
  view: DataView,
  base: number,
  entry: IfdEntry | undefined,
  little: boolean,
): number | undefined {
  if (entry === undefined || entry.type !== 5) return undefined;
  const at = valuePosition(view, base, entry, little, 0);
  if (at === undefined) return undefined;
  const numerator = view.getUint32(at, little);
  const denominator = view.getUint32(at + 4, little);
  if (denominator === 0) return undefined;
  const value = numerator / denominator;
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function orientationOf(value: number | undefined): ImageOrientation | undefined {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= 8
    ? (value as ImageOrientation)
    : undefined;
}

/** Resolución de las etiquetas 282, 283 y 296 (unidad 2 = pulgada, el default; 3 = cm; 1 = sin unidad). */
function resolutionOf(
  view: DataView,
  base: number,
  entries: ReadonlyMap<number, IfdEntry>,
  little: boolean,
): { readonly dpiX: number; readonly dpiY: number } | undefined {
  const x = entryRational(view, base, entries.get(282), little);
  const y = entryRational(view, base, entries.get(283), little);
  if (x === undefined || y === undefined) return undefined;
  const unit = entryInteger(view, base, entries.get(296), little) ?? 2;
  if (unit === 2) return { dpiX: x, dpiY: y };
  if (unit === 3) return { dpiX: x * CM_PER_INCH, dpiY: y * CM_PER_INCH };
  return undefined;
}

function byteOrderOf(bytes: Uint8Array, offset: number): boolean | undefined {
  if (bytes[offset] === 0x49 && bytes[offset + 1] === 0x49) return true;
  if (bytes[offset] === 0x4d && bytes[offset + 1] === 0x4d) return false;
  return undefined;
}

// ─── JPEG ───

/** `SOF0` a `SOF15`, sin `DHT` (C4), `JPG` (C8) ni `DAC` (CC): incluye los aritméticos SOF9 a SOF15 (sin C12). */
function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

interface JpegDensity {
  readonly dpiX: number;
  readonly dpiY: number;
}

function jfifDensity(
  view: DataView,
  bytes: Uint8Array,
  start: number,
  end: number,
): JpegDensity | undefined {
  if (end - start < 14 || asciiAt(bytes, start, 5) !== "JFIF\0") return undefined;
  const units = view.getUint8(start + 7);
  const x = view.getUint16(start + 8);
  const y = view.getUint16(start + 10);
  if (x === 0 || y === 0) return undefined;
  if (units === 1) return { dpiX: x, dpiY: y };
  if (units === 2) return { dpiX: x * CM_PER_INCH, dpiY: y * CM_PER_INCH };
  return undefined;
}

interface ExifInfo {
  readonly density?: JpegDensity;
  readonly orientation?: ImageOrientation;
}

function exifInfo(view: DataView, bytes: Uint8Array, start: number, end: number): ExifInfo {
  if (end - start < 14 || asciiAt(bytes, start, 6) !== "Exif\0\0") return {};
  const base = start + 6;
  const little = byteOrderOf(bytes, base);
  if (little === undefined || view.getUint16(base + 2, little) !== 42) return {};
  const { entries } = scanIfd(view, base, view.getUint32(base + 4, little), little);
  const orientation = orientationOf(entryInteger(view, base, entries.get(274), little));
  const resolution = resolutionOf(view, base, entries, little);
  return {
    ...(resolution !== undefined ? { density: resolution } : {}),
    ...(orientation !== undefined ? { orientation } : {}),
  };
}

/** El primer `SOFn` (también el aritmético), JFIF y EXIF para la resolución, y la orientación EXIF (274). */
export function readJpegHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = viewOf(bytes);
  let jfif: JpegDensity | undefined;
  let exif: ExifInfo = {};
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === undefined) return null;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    offset += 2;
    // Marcadores sin largo: TEM, RSTn, SOI.
    if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // EOI o SOS antes de un SOF: no hay cuadro que leer.
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = view.getUint16(offset);
    if (length < 2) return null;
    const segmentStart = offset + 2;
    const segmentEnd = offset + length;
    if (marker === 0xe0) {
      jfif ??= jfifDensity(view, bytes, segmentStart, segmentEnd);
    } else if (marker === 0xe1 && exif.density === undefined && exif.orientation === undefined) {
      exif = exifInfo(view, bytes, segmentStart, segmentEnd);
    } else if (isStartOfFrame(marker)) {
      const height = view.getUint16(segmentStart + 1);
      const width = view.getUint16(segmentStart + 3);
      if (!isDimension(width) || !isDimension(height)) return null;
      const density = exif.density ?? jfif;
      return withDpi({ width, height }, density?.dpiX, density?.dpiY, exif.orientation);
    }
    offset = segmentEnd;
  }
  return null;
}

// ─── GIF ───

/** La pantalla lógica. */
export function readGifHeader(bytes: Uint8Array): ImageHeader | null {
  const signature = asciiAt(bytes, 0, 6);
  if (signature !== "GIF87a" && signature !== "GIF89a") return null;
  const view = viewOf(bytes);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  if (!isDimension(width) || !isDimension(height)) return null;
  return { width, height };
}

// ─── BMP ───

/** El encabezado DIB y, en los de 40 bytes o más, los píxeles por metro. */
export function readBmpHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
  const view = viewOf(bytes);
  const dibSize = view.getUint32(14, true);
  if (dibSize === 12) {
    const width = view.getUint16(18, true);
    const height = view.getUint16(20, true);
    if (!isDimension(width) || !isDimension(height)) return null;
    return { width, height };
  }
  if (dibSize < 40) return null;
  const width = view.getInt32(18, true);
  // Una altura negativa es un BMP de arriba hacia abajo.
  const height = Math.abs(view.getInt32(22, true));
  if (!isDimension(width) || !isDimension(height)) return null;
  const perMeterX = view.getInt32(38, true);
  const perMeterY = view.getInt32(42, true);
  const declared = perMeterX > 0 && perMeterY > 0;
  return withDpi(
    { width, height },
    declared ? perMeterX * INCHES_PER_METER : undefined,
    declared ? perMeterY * INCHES_PER_METER : undefined,
  );
}

// ─── WebP ───

/** `VP8`, `VP8L` o `VP8X` (en un animado, el lienzo). */
export function readWebpHeader(bytes: Uint8Array): ImageHeader | null {
  if (asciiAt(bytes, 0, 4) !== "RIFF" || asciiAt(bytes, 8, 4) !== "WEBP") return null;
  const view = viewOf(bytes);
  const chunk = asciiAt(bytes, 12, 4);
  let width: number;
  let height: number;
  if (chunk === "VP8 ") {
    if (!startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) return null;
    width = view.getUint16(26, true) & 0x3fff;
    height = view.getUint16(28, true) & 0x3fff;
  } else if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
  } else if (chunk === "VP8X") {
    width = (view.getUint16(24, true) | (view.getUint8(26) << 16)) + 1;
    height = (view.getUint16(27, true) | (view.getUint8(29) << 16)) + 1;
  } else {
    return null;
  }
  if (!isDimension(width) || !isDimension(height)) return null;
  return { width, height };
}

// ─── AVIF (ISO BMFF) ───

interface Box {
  readonly type: string;
  readonly bodyStart: number;
  readonly end: number;
}

function boxesIn(view: DataView, bytes: Uint8Array, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = asciiAt(bytes, offset + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      const high = view.getUint32(offset + 8);
      const low = view.getUint32(offset + 12);
      size = high * 2 ** 32 + low;
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) break;
    boxes.push({ type, bodyStart: offset + headerSize, end: offset + size });
    offset += size;
  }
  return boxes;
}

const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);

/** La caja `ispe` de la imagen primaria (`pitm` + `ipma`); si no se resuelve, la primera `ispe`. */
export function readAvifHeader(bytes: Uint8Array): ImageHeader | null {
  const view = viewOf(bytes);
  const top = boxesIn(view, bytes, 0, bytes.length);
  const ftyp = top.find((box) => box.type === "ftyp");
  if (ftyp === undefined) return null;
  const brands = [asciiAt(bytes, ftyp.bodyStart, 4)];
  for (let at = ftyp.bodyStart + 8; at + 4 <= ftyp.end; at += 4) brands.push(asciiAt(bytes, at, 4));
  if (!brands.some((brand) => AVIF_BRANDS.has(brand))) return null;

  const meta = top.find((box) => box.type === "meta");
  if (meta === undefined) return null;
  // `meta` es una FullBox: 4 bytes de versión y banderas antes de sus hijos.
  const children = boxesIn(view, bytes, meta.bodyStart + 4, meta.end);
  const iprp = children.find((box) => box.type === "iprp");
  if (iprp === undefined) return null;
  const iprpChildren = boxesIn(view, bytes, iprp.bodyStart, iprp.end);
  const ipco = iprpChildren.find((box) => box.type === "ipco");
  if (ipco === undefined) return null;
  const properties = boxesIn(view, bytes, ipco.bodyStart, ipco.end);

  const readIspe = (box: Box | undefined): ImageHeader | null => {
    if (box === undefined || box.type !== "ispe" || box.end - box.bodyStart < 12) return null;
    const width = view.getUint32(box.bodyStart + 4);
    const height = view.getUint32(box.bodyStart + 8);
    return isDimension(width) && isDimension(height) ? { width, height } : null;
  };

  const primary = primaryItemProperties(view, children, iprpChildren);
  for (const index of primary) {
    const header = readIspe(properties[index - 1]);
    if (header !== null) return header;
  }
  for (const property of properties) {
    const header = readIspe(property);
    if (header !== null) return header;
  }
  return null;
}

/** Índices (base 1) de las propiedades asociadas al ítem primario, en el orden de `ipma`. */
function primaryItemProperties(
  view: DataView,
  metaChildren: ReadonlyArray<Box>,
  iprpChildren: ReadonlyArray<Box>,
): ReadonlyArray<number> {
  const pitm = metaChildren.find((box) => box.type === "pitm");
  const ipma = iprpChildren.find((box) => box.type === "ipma");
  if (pitm === undefined || ipma === undefined) return [];
  const pitmVersion = view.getUint8(pitm.bodyStart);
  const primaryId =
    pitmVersion === 0 ? view.getUint16(pitm.bodyStart + 4) : view.getUint32(pitm.bodyStart + 4);

  const version = view.getUint8(ipma.bodyStart);
  const wideIndex = (view.getUint8(ipma.bodyStart + 3) & 1) === 1;
  const entryCount = view.getUint32(ipma.bodyStart + 4);
  let offset = ipma.bodyStart + 8;
  for (let i = 0; i < entryCount && offset < ipma.end; i += 1) {
    const itemId = version === 0 ? view.getUint16(offset) : view.getUint32(offset);
    offset += version === 0 ? 2 : 4;
    const associations = view.getUint8(offset);
    offset += 1;
    const indices: number[] = [];
    for (let j = 0; j < associations; j += 1) {
      if (wideIndex) {
        indices.push(view.getUint16(offset) & 0x7fff);
        offset += 2;
      } else {
        indices.push(view.getUint8(offset) & 0x7f);
        offset += 1;
      }
    }
    if (itemId === primaryId) return indices;
  }
  return [];
}

// ─── TIFF ───

/**
 * Las páginas de un TIFF: cada IFD de la cadena **principal** con las
 * etiquetas 256, 257, 282, 283, 296 y 274. Una miniatura (`NewSubfileType`,
 * etiqueta 254, con el bit de imagen reducida) y un IFD sin tamaño no son
 * páginas, y los `SubIFDs` (330) ni se recorren. Se detiene después de
 * `maxPages + 1` páginas: alcanza para que el llamador vea que se pasó, y
 * acota una cadena maliciosa.
 */
export function readTiffHeaders(
  bytes: Uint8Array,
  maxPages: number = Number.MAX_SAFE_INTEGER,
): ReadonlyArray<TiffPageHeader> | null {
  const little = byteOrderOf(bytes, 0);
  if (little === undefined) return null;
  const view = viewOf(bytes);
  // 42 = TIFF clásico. BigTIFF (43) no lo lee `utif2`.
  if (view.getUint16(2, little) !== 42) return null;

  const pages: TiffPageHeader[] = [];
  const visited = new Set<number>();
  let offset = view.getUint32(4, little);
  let ifdIndex = 0;
  while (offset !== 0 && !visited.has(offset) && pages.length <= maxPages) {
    visited.add(offset);
    const { entries, next } = scanIfd(view, 0, offset, little);
    const width = entryInteger(view, 0, entries.get(256), little);
    const height = entryInteger(view, 0, entries.get(257), little);
    const subfileType = entryInteger(view, 0, entries.get(254), little) ?? 0;
    const isThumbnail = (subfileType & 1) === 1;
    if (
      !isThumbnail &&
      width !== undefined &&
      height !== undefined &&
      isDimension(width) &&
      isDimension(height)
    ) {
      const resolution = resolutionOf(view, 0, entries, little);
      const orientation = orientationOf(entryInteger(view, 0, entries.get(274), little));
      pages.push({
        ...withDpi({ width, height }, resolution?.dpiX, resolution?.dpiY, orientation),
        ifdIndex,
      });
    }
    ifdIndex += 1;
    offset = next;
  }
  return pages.length > 0 ? pages : null;
}

// ─── Entrada pública ───

/**
 * Las cabeceras del archivo según su `sourceFormat`: una por imagen, o una por
 * página de un TIFF. `null` si la cabecera no es válida o no coincide con el
 * formato (casos 13 y 5 de §13 los resuelve el motor con este `null`).
 */
export function readImageHeaders(
  bytes: Uint8Array,
  format: ImageSourceFormat,
  maxPages?: number,
): ReadonlyArray<ImageHeader> | null {
  try {
    if (format === "tiff") return readTiffHeaders(bytes, maxPages);
    const single = readSingleHeader(bytes, format);
    return single === null ? null : [single];
  } catch (err: unknown) {
    // Cabecera truncada: el `DataView` salió del buffer.
    if (err instanceof RangeError) return null;
    throw err;
  }
}

function readSingleHeader(
  bytes: Uint8Array,
  format: Exclude<ImageSourceFormat, "tiff">,
): ImageHeader | null {
  switch (format) {
    case "png":
      return readPngHeader(bytes);
    case "jpeg":
      return readJpegHeader(bytes);
    case "gif":
      return readGifHeader(bytes);
    case "bmp":
      return readBmpHeader(bytes);
    case "webp":
      return readWebpHeader(bytes);
    case "avif":
      return readAvifHeader(bytes);
  }
}
