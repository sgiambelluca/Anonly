/**
 * Reconocimiento del formato de origen por el contenido (ADR-238 §2).
 *
 * Módulo puro y no público del façade: lo llama el Orchestrator en la etapa
 * `Importing`, después de `DOCUMENT_IMPORTED` y antes de `Extracting`. El nombre
 * y la extensión no deciden nada. Sin dependencias: el ZIP y el contenedor OLE se
 * leen con código propio, y el único `deflate` es el de la plataforma
 * (`DecompressionStream("deflate-raw")`).
 *
 * Reconoce el formato verdadero del archivo; qué hace el Orchestrator con él (la
 * regla de transición de ADR-238 §6) no se decide acá.
 */

import type { LegacyOfficeFormat, SourceFormat, UnsupportedFormatReason } from "@anonly/shared";

/** Resultado del reconocimiento. */
export type SourceFormatDetection =
  | { readonly kind: "supported"; readonly format: SourceFormat }
  | {
      readonly kind: "unsupported";
      readonly reason: UnsupportedFormatReason;
      /** Un formato viejo de Office (ADR-258 §7): solo `files.open` lo mira. */
      readonly legacy?: LegacyOfficeFormat;
    }
  // ADR-238 §2.2: contenedor OLE con EncryptionInfo y EncryptedPackage. No se
  // sabe si es Word, Excel o PowerPoint hasta descifrarlo.
  | { readonly kind: "encrypted-office" };

const UNKNOWN: SourceFormatDetection = { kind: "unsupported", reason: "unknown" };

/** Tope del `[Content_Types].xml` descomprimido (ADR-238 §2.1). */
const CONTENT_TYPES_MAX_BYTES = 1024 * 1024;
/** El registro final del ZIP más el mayor comentario posible (ADR-238 §2.1). */
const ZIP_EOCD_SEARCH_BYTES = 65_557;
/** Entradas máximas del directorio de un contenedor OLE (ADR-238 §2.2). */
const OLE_MAX_DIRECTORY_ENTRIES = 4096;
/** Texto JSON máximo de un acceso directo de Google (ADR-238 §2). */
const JSON_MAX_BYTES = 64 * 1024;
/** `%PDF-` tiene que empezar dentro de los primeros 1024 bytes (ADR-238 §2). */
const PDF_SEARCH_BYTES = 1024;

const BMP_DIB_SIZES: ReadonlySet<number> = new Set([12, 40, 52, 56, 108, 124]);
const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);
const HEIC_BRANDS: ReadonlySet<string> = new Set([
  "heic",
  "heix",
  "heim",
  "heis",
  "hevc",
  "hevx",
  "hevm",
  "hevs",
]);

const OOXML = "application/vnd.openxmlformats-officedocument.";
const DOCX_MAIN = `${OOXML}wordprocessingml.document.main+xml`;
const XLSX_MAIN = `${OOXML}spreadsheetml.sheet.main+xml`;
const PPTX_MAIN = `${OOXML}presentationml.presentation.main+xml`;
const OFFICE_VARIANTS: ReadonlySet<string> = new Set([
  `${OOXML}wordprocessingml.template.main+xml`,
  "application/vnd.ms-word.document.macroenabled.main+xml",
  "application/vnd.ms-word.template.macroenabledtemplate.main+xml",
  `${OOXML}spreadsheetml.template.main+xml`,
  "application/vnd.ms-excel.sheet.macroenabled.main+xml",
  "application/vnd.ms-excel.template.macroenabled.main+xml",
  "application/vnd.ms-excel.sheet.binary.macroenabled.main",
  `${OOXML}presentationml.template.main+xml`,
  `${OOXML}presentationml.slideshow.main+xml`,
  "application/vnd.ms-powerpoint.presentation.macroenabled.main+xml",
  "application/vnd.ms-powerpoint.template.macroenabled.main+xml",
  "application/vnd.ms-powerpoint.slideshow.macroenabled.main+xml",
]);
const OPENDOCUMENT_MIME_PREFIX = "application/vnd.oasis.opendocument.";

const OLE_LEGACY_STREAMS: ReadonlyMap<string, LegacyOfficeFormat> = new Map([
  ["WordDocument", "doc"],
  ["Workbook", "xls"],
  ["Book", "xls"],
  ["PowerPoint Document", "ppt"],
]);

/** Sin plantillas ni dibujos: esos OpenDocument no se abren en ningún lado. */
const OPENDOCUMENT_FORMATS: ReadonlyMap<string, LegacyOfficeFormat> = new Map([
  ["text", "odt"],
  ["spreadsheet", "ods"],
  ["presentation", "odp"],
]);

/**
 * Reconoce el formato de los bytes de un archivo, con las reglas de ADR-238 §2
 * en el orden de la tabla: la primera que lo reconoce decide.
 */
export async function detectSourceFormat(buffer: ArrayBuffer): Promise<SourceFormatDetection> {
  const bytes = new Uint8Array(buffer);

  const image = detectImage(bytes);
  if (image !== undefined) return image;

  if (startsWith(bytes, 0, [0x50, 0x4b, 0x03, 0x04])) {
    return detectZip(bytes);
  }
  if (startsWith(bytes, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return detectOle(bytes);
  }
  // Las firmas del byte 0 van antes: `%PDF-` se busca en un rango.
  if (indexOfAscii(bytes, "%PDF-", PDF_SEARCH_BYTES) !== -1) {
    return { kind: "supported", format: "pdf" };
  }
  if (isGoogleShortcut(bytes)) {
    return { kind: "unsupported", reason: "google-shortcut" };
  }
  return UNKNOWN;
}

// ─── Imágenes (firmas del byte 0 y cajas `ftyp`) ───

function detectImage(bytes: Uint8Array): SourceFormatDetection | undefined {
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "supported", format: "png" };
  }
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) {
    return { kind: "supported", format: "jpeg" };
  }
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) {
    return { kind: "supported", format: "gif" };
  }
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) {
    return { kind: "supported", format: "webp" };
  }
  if (asciiAt(bytes, 0, "BM") && bytes.byteLength >= 18) {
    const dibSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      14,
      true,
    );
    if (BMP_DIB_SIZES.has(dibSize)) return { kind: "supported", format: "bmp" };
  }
  if (
    startsWith(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWith(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return { kind: "supported", format: "tiff" };
  }
  if (asciiAt(bytes, 4, "ftyp")) {
    const brands = readFtypBrands(bytes);
    if (brands.some((brand) => AVIF_BRANDS.has(brand))) {
      return { kind: "supported", format: "avif" };
    }
    if (brands.some((brand) => HEIC_BRANDS.has(brand))) {
      return { kind: "unsupported", reason: "heic" };
    }
  }
  return undefined;
}

/** La marca principal y las compatibles de una caja `ftyp` que empieza en el byte 0. */
function readFtypBrands(bytes: Uint8Array): ReadonlyArray<string> {
  if (bytes.byteLength < 12) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxSize = view.getUint32(0, false);
  const brands: string[] = [ascii(bytes, 8, 4)];
  // Las compatibles empiezan en el byte 16, de a 4 bytes, hasta el final de la caja.
  const end = Math.min(boxSize >= 16 ? boxSize : 0, bytes.byteLength);
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    brands.push(ascii(bytes, offset, 4));
  }
  return brands;
}

// ─── Acceso directo de Google ───

function isGoogleShortcut(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0 || bytes.byteLength > JSON_MAX_BYTES) return false;
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(hasBom ? 3 : 0));
  } catch {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
  return typeof (parsed as Record<string, unknown>)["doc_id"] === "string";
}

// ─── ZIP (ADR-238 §2.1) ───

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

/** Un ZIP64, un directorio ilegible o un ZIP truncado: `unknown`. */
async function detectZip(bytes: Uint8Array): Promise<SourceFormatDetection> {
  try {
    const entries = readZipCentralDirectory(bytes);
    if (entries === undefined) return UNKNOWN;

    const contentTypes = entries.find((entry) => entry.name === "[Content_Types].xml");
    if (contentTypes !== undefined) {
      const xml = await readZipEntryText(bytes, contentTypes);
      return xml === undefined ? UNKNOWN : classifyContentTypes(xml);
    }
    return detectOpenDocument(bytes);
  } catch {
    return UNKNOWN;
  }
}

function readZipCentralDirectory(bytes: Uint8Array): ReadonlyArray<ZipEntry> | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const searchStart = Math.max(0, bytes.byteLength - ZIP_EOCD_SEARCH_BYTES);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= searchStart; offset--) {
    if (startsWith(bytes, offset, [0x50, 0x4b, 0x05, 0x06])) {
      eocd = offset;
      break;
    }
  }
  if (eocd === -1) return undefined;

  const entryCount = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  // ZIP64: el localizador (PK\x06\x07) justo antes del registro final, o campos saturados.
  if (
    entryCount === 0xffff ||
    directorySize === 0xffffffff ||
    directoryOffset === 0xffffffff ||
    (eocd >= 20 && startsWith(bytes, eocd - 20, [0x50, 0x4b, 0x06, 0x07]))
  ) {
    return undefined;
  }
  if (directoryOffset + directorySize > eocd) return undefined;

  const entries: ZipEntry[] = [];
  let cursor = directoryOffset;
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > bytes.byteLength || !startsWith(bytes, cursor, [0x50, 0x4b, 0x01, 0x02])) {
      return undefined;
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      return undefined;
    }
    if (cursor + 46 + nameLength > bytes.byteLength) return undefined;
    entries.push({
      name: new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)),
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Los bytes de datos de una entrada, desde su encabezado local. */
function zipEntryData(bytes: Uint8Array, entry: ZipEntry): Uint8Array | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.byteLength || !startsWith(bytes, offset, [0x50, 0x4b, 0x03, 0x04])) {
    return undefined;
  }
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) return undefined;
  return bytes.subarray(start, end);
}

/** Texto de una entrada, con el tope de 1 MiB descomprimido. `undefined` si no se puede leer. */
async function readZipEntryText(bytes: Uint8Array, entry: ZipEntry): Promise<string | undefined> {
  if (entry.uncompressedSize > CONTENT_TYPES_MAX_BYTES) return undefined;
  const data = zipEntryData(bytes, entry);
  if (data === undefined) return undefined;
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) return undefined;
  const inflated = await inflateRaw(data, CONTENT_TYPES_MAX_BYTES);
  return inflated === undefined ? undefined : new TextDecoder().decode(inflated);
}

async function inflateRaw(data: Uint8Array, maxBytes: number): Promise<Uint8Array | undefined> {
  const source = new Blob([data as Uint8Array<ArrayBuffer>]).stream();
  const reader = source.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.byteLength;
  }
  return out;
}

function classifyContentTypes(xml: string): SourceFormatDetection {
  const types = new Set<string>();
  for (const match of xml.matchAll(/ContentType\s*=\s*(["'])(.*?)\1/gi)) {
    const value = match[2];
    if (value !== undefined) types.add(value.trim().toLowerCase());
  }
  for (const type of types) {
    if (OFFICE_VARIANTS.has(type)) return { kind: "unsupported", reason: "office-variant" };
  }
  if (types.has(DOCX_MAIN)) return { kind: "supported", format: "docx" };
  if (types.has(XLSX_MAIN)) return { kind: "supported", format: "xlsx" };
  if (types.has(PPTX_MAIN)) return { kind: "supported", format: "pptx" };
  return UNKNOWN;
}

/** Sin `[Content_Types].xml`: la primera entrada es `mimetype`, sin comprimir (ADR-238 §2.1). */
function detectOpenDocument(bytes: Uint8Array): SourceFormatDetection {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 30) return UNKNOWN;
  const method = view.getUint16(8, true);
  const compressedSize = view.getUint32(18, true);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  if (method !== 0 || ascii(bytes, 30, nameLength) !== "mimetype") return UNKNOWN;
  const start = 30 + nameLength + extraLength;
  const end = Math.min(start + compressedSize, bytes.byteLength);
  const mime = ascii(bytes, start, end - start);
  if (!mime.startsWith(OPENDOCUMENT_MIME_PREFIX)) return UNKNOWN;
  const legacy = OPENDOCUMENT_FORMATS.get(mime.slice(OPENDOCUMENT_MIME_PREFIX.length));
  return { kind: "unsupported", reason: "opendocument", ...(legacy && { legacy }) };
}

// ─── Contenedor OLE (ADR-238 §2.2, MS-CFB) ───

const OLE_END_OF_CHAIN = 0xfffffffe;
const OLE_FREE_SECTOR = 0xffffffff;
const OLE_NO_STREAM = 0xffffffff;

function detectOle(bytes: Uint8Array): SourceFormatDetection {
  try {
    const names = readOleRootStreamNames(bytes);
    if (names === undefined) return UNKNOWN;
    if (names.has("EncryptionInfo") && names.has("EncryptedPackage")) {
      return { kind: "encrypted-office" };
    }
    for (const name of names) {
      const legacy = OLE_LEGACY_STREAMS.get(name);
      if (legacy !== undefined) return { kind: "unsupported", reason: "office-legacy", legacy };
    }
    return UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

/** Los nombres de las secuencias que cuelgan de la raíz, siguiendo la FAT (MS-CFB §2.6). */
function readOleRootStreamNames(bytes: Uint8Array): ReadonlySet<string> | undefined {
  if (bytes.byteLength < 512) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  if (sectorShift !== 9 && sectorShift !== 12) return undefined;
  const sectorSize = 1 << sectorShift;
  const sectorCount = Math.floor((bytes.byteLength - sectorSize) / sectorSize);
  const sectorOffset = (sector: number): number => (sector + 1) * sectorSize;
  const sectorInRange = (sector: number): boolean => sector >= 0 && sector < sectorCount;

  const fatSectorCount = view.getUint32(44, true);
  const firstDirectorySector = view.getUint32(48, true);
  let nextDifatSector = view.getUint32(68, true);
  const difatSectorCount = view.getUint32(72, true);
  if (fatSectorCount > sectorCount || difatSectorCount > sectorCount) return undefined;

  // Los sectores de la FAT: 109 en el encabezado y el resto en la cadena DIFAT.
  const fatSectors: number[] = [];
  for (let index = 0; index < 109 && fatSectors.length < fatSectorCount; index++) {
    fatSectors.push(view.getUint32(76 + index * 4, true));
  }
  const entriesPerDifat = sectorSize / 4 - 1;
  for (let hop = 0; hop < difatSectorCount && fatSectors.length < fatSectorCount; hop++) {
    if (!sectorInRange(nextDifatSector)) return undefined;
    const base = sectorOffset(nextDifatSector);
    for (let index = 0; index < entriesPerDifat && fatSectors.length < fatSectorCount; index++) {
      fatSectors.push(view.getUint32(base + index * 4, true));
    }
    nextDifatSector = view.getUint32(base + entriesPerDifat * 4, true);
  }

  const fat: number[] = [];
  for (const fatSector of fatSectors) {
    if (!sectorInRange(fatSector)) return undefined;
    const base = sectorOffset(fatSector);
    for (let index = 0; index < sectorSize / 4; index++) {
      fat.push(view.getUint32(base + index * 4, true));
    }
  }

  // La cadena del directorio.
  const directorySectors: number[] = [];
  let sector = firstDirectorySector;
  while (sector !== OLE_END_OF_CHAIN) {
    if (!sectorInRange(sector) || directorySectors.length >= sectorCount) return undefined;
    directorySectors.push(sector);
    const next = fat[sector];
    if (next === undefined || next === OLE_FREE_SECTOR) return undefined;
    sector = next;
  }

  const entriesPerSector = sectorSize / 128;
  const entryCount = directorySectors.length * entriesPerSector;
  if (entryCount > OLE_MAX_DIRECTORY_ENTRIES) return undefined;

  const entryOffset = (id: number): number => {
    const sectorId = directorySectors[Math.floor(id / entriesPerSector)];
    if (sectorId === undefined) throw new RangeError("entrada fuera del directorio");
    return sectorOffset(sectorId) + (id % entriesPerSector) * 128;
  };
  const entryName = (id: number): string => {
    const offset = entryOffset(id);
    const byteLength = Math.min(view.getUint16(offset + 64, true), 64);
    const units: number[] = [];
    for (let index = 0; index + 2 <= byteLength - 2; index += 2) {
      units.push(view.getUint16(offset + index, true));
    }
    return String.fromCharCode(...units);
  };

  // La raíz es la entrada 0 (objeto tipo 5); sus hijos forman un árbol por hermanos.
  if (view.getUint8(entryOffset(0) + 66) !== 5) return undefined;
  const names = new Set<string>();
  const visited = new Set<number>();
  const pending: number[] = [view.getUint32(entryOffset(0) + 76, true)];
  while (pending.length > 0) {
    const id = pending.pop();
    if (id === undefined || id === OLE_NO_STREAM) continue;
    if (id >= entryCount || visited.has(id)) return undefined;
    visited.add(id);
    const offset = entryOffset(id);
    if (view.getUint8(offset + 66) === 2) names.add(entryName(id));
    pending.push(view.getUint32(offset + 68, true), view.getUint32(offset + 72, true));
  }
  return names;
}

// ─── Utilidades de bytes ───

function startsWith(bytes: Uint8Array, offset: number, signature: ReadonlyArray<number>): boolean {
  if (offset < 0 || offset + signature.length > bytes.byteLength) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(offset + length, bytes.byteLength);
  let out = "";
  for (let index = offset; index < end; index++) {
    out += String.fromCharCode(bytes[index] ?? 0);
  }
  return out;
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.byteLength) return false;
  return ascii(bytes, offset, text.length) === text;
}

/** Posición de `text` si empieza completo dentro de los primeros `window` bytes; si no, -1. */
function indexOfAscii(bytes: Uint8Array, text: string, window: number): number {
  const last = Math.min(window, bytes.byteLength) - text.length;
  for (let offset = 0; offset <= last; offset++) {
    if (asciiAt(bytes, offset, text)) return offset;
  }
  return -1;
}
