/**
 * Fixtures sintéticos del reconocimiento de formato (ADR-238 §2): bytes
 * armados a mano, sin ningún archivo real. Cada constructor arma solo la
 * estructura que mira el detector.
 */

const encoder = new TextEncoder();

export function bytesOf(...parts: ReadonlyArray<ReadonlyArray<number> | string>): ArrayBuffer {
  const arrays = parts.map((part) =>
    typeof part === "string" ? Array.from(encoder.encode(part)) : Array.from(part),
  );
  const out = new Uint8Array(arrays.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of arrays) {
    out.set(part, offset);
    offset += part.length;
  }
  return out.buffer;
}

function u16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function u32be(value: number): number[] {
  return u32(value).reverse();
}

// ─── Imágenes ───

export const PNG_BYTES = bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 0]);
export const JPEG_BYTES = bytesOf([0xff, 0xd8, 0xff, 0xe0], [0, 0, 0, 0]);
export const GIF87_BYTES = bytesOf("GIF87a", [0, 0, 0, 0]);
export const GIF89_BYTES = bytesOf("GIF89a", [0, 0, 0, 0]);
export const WEBP_BYTES = bytesOf("RIFF", [0, 0, 0, 0], "WEBP", "VP8 ");
export const TIFF_LE_BYTES = bytesOf([0x49, 0x49, 0x2a, 0x00], [8, 0, 0, 0]);
export const TIFF_BE_BYTES = bytesOf([0x4d, 0x4d, 0x00, 0x2a], [0, 0, 0, 8]);

/** Un BMP con el tamaño de encabezado DIB indicado, en el byte 14. */
export function bmpBytes(dibSize: number): ArrayBuffer {
  return bytesOf("BM", u32(60), [0, 0, 0, 0], u32(54), u32(dibSize), new Array<number>(36).fill(0));
}

/** Una caja `ftyp` con una marca principal y marcas compatibles. */
export function ftypBytes(major: string, compatible: ReadonlyArray<string>): ArrayBuffer {
  const size = 16 + compatible.length * 4;
  return bytesOf(u32be(size), "ftyp", major, [0, 0, 0, 0], compatible.join(""), [0, 0, 0, 0]);
}

// ─── PDF ───

/** `%PDF-` empezando en `offset`, precedido de ceros. */
export function pdfAtOffset(offset: number): ArrayBuffer {
  return bytesOf(new Array<number>(offset).fill(0), "%PDF-1.4\n", "cuerpo sintetico");
}

// ─── ZIP ───

export interface ZipFixtureEntry {
  readonly name: string;
  readonly data: string;
  /** Con `true`, se comprime con `deflate-raw` de la plataforma; si no, se guarda. */
  readonly deflate?: boolean;
  /** Pisa el tamaño descomprimido que declara el directorio central. */
  readonly declaredUncompressedSize?: number;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export interface ZipOptions {
  /** Sin registro final: un ZIP truncado. */
  readonly truncated?: boolean;
  /** El registro final con el desplazamiento del directorio saturado (ZIP64). */
  readonly zip64?: boolean;
}

export async function buildZip(
  entries: ReadonlyArray<ZipFixtureEntry>,
  options: ZipOptions = {},
): Promise<ArrayBuffer> {
  const local: number[] = [];
  const central: number[] = [];
  for (const entry of entries) {
    const raw = encoder.encode(entry.data);
    const stored = entry.deflate === true ? await deflateRaw(raw) : raw;
    const method = entry.deflate === true ? 8 : 0;
    const name = Array.from(encoder.encode(entry.name));
    const offset = local.length;
    local.push(
      ...[0x50, 0x4b, 0x03, 0x04],
      ...u16(20),
      ...u16(0),
      ...u16(method),
      ...u32(0),
      ...u32(0),
      ...u32(stored.length),
      ...u32(raw.length),
      ...u16(name.length),
      ...u16(0),
      ...name,
      ...Array.from(stored),
    );
    central.push(
      ...[0x50, 0x4b, 0x01, 0x02],
      ...u16(20),
      ...u16(20),
      ...u16(0),
      ...u16(method),
      ...u32(0),
      ...u32(0),
      ...u32(stored.length),
      ...u32(entry.declaredUncompressedSize ?? raw.length),
      ...u16(name.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...name,
    );
  }
  const body = [...local, ...central];
  if (options.truncated === true) return new Uint8Array(body).buffer;
  body.push(
    ...[0x50, 0x4b, 0x05, 0x06],
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(central.length),
    ...u32(options.zip64 === true ? 0xffffffff : local.length),
    ...u16(0),
  );
  return new Uint8Array(body).buffer;
}

const OOXML = "application/vnd.openxmlformats-officedocument.";

export const DOCX_MAIN_TYPE = `${OOXML}wordprocessingml.document.main+xml`;
export const XLSX_MAIN_TYPE = `${OOXML}spreadsheetml.sheet.main+xml`;
export const PPTX_MAIN_TYPE = `${OOXML}presentationml.presentation.main+xml`;

/** Los `ContentType` de ADR-238 §2.1 que no entran (macros, plantillas, binario, diapositivas). */
export const OFFICE_VARIANT_TYPES: ReadonlyArray<string> = [
  `${OOXML}wordprocessingml.template.main+xml`,
  "application/vnd.ms-word.document.macroEnabled.main+xml",
  "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
  `${OOXML}spreadsheetml.template.main+xml`,
  "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
  "application/vnd.ms-excel.template.macroEnabled.main+xml",
  "application/vnd.ms-excel.sheet.binary.macroEnabled.main",
  `${OOXML}presentationml.template.main+xml`,
  `${OOXML}presentationml.slideshow.main+xml`,
  "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
  "application/vnd.ms-powerpoint.template.macroEnabled.main+xml",
  "application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml",
];

export function contentTypesXml(mainType: string, quote: '"' | "'" = '"'): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="xml" ContentType=${quote}application/xml${quote}/>` +
    `<Override PartName=${quote}/main.xml${quote} ContentType=${quote}${mainType}${quote}/>` +
    `</Types>`
  );
}

export function officeZip(
  mainType: string,
  quote: '"' | "'" = '"',
  deflate = false,
): Promise<ArrayBuffer> {
  return buildZip([
    { name: "[Content_Types].xml", data: contentTypesXml(mainType, quote), deflate },
    { name: "main.xml", data: "<x/>" },
  ]);
}

export function openDocumentZip(mime = "application/vnd.oasis.opendocument.text"): Promise<ArrayBuffer> {
  return buildZip([
    { name: "mimetype", data: mime },
    { name: "content.xml", data: "<x/>" },
  ]);
}

// ─── Contenedor OLE (MS-CFB v3, sectores de 512 bytes) ───

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;
const FAT_SECTOR = 0xfffffffd;
const NO_STREAM = 0xffffffff;

function oleEntry(name: string, type: number, right: number, child: number): number[] {
  const units: number[] = [];
  for (const char of name) units.push(...u16(char.charCodeAt(0)));
  const nameField = [...units, 0, 0];
  const entry = new Array<number>(128).fill(0);
  nameField.forEach((byte, index) => {
    entry[index] = byte;
  });
  entry.splice(64, 2, ...u16(nameField.length));
  entry[66] = type;
  entry[67] = 1;
  entry.splice(68, 4, ...u32(NO_STREAM));
  entry.splice(72, 4, ...u32(right));
  entry.splice(76, 4, ...u32(child));
  return entry;
}

/**
 * Un contenedor OLE con las secuencias dadas colgando de la raíz. `extraEntries`
 * suma entradas de directorio sin uso para superar el tope de 4096.
 */
export function buildOle(streamNames: ReadonlyArray<string>, extraEntries = 0): ArrayBuffer {
  const entries: number[][] = [
    oleEntry("Root Entry", 5, NO_STREAM, streamNames.length > 0 ? 1 : NO_STREAM),
  ];
  streamNames.forEach((name, index) => {
    entries.push(oleEntry(name, 2, index + 1 < streamNames.length ? index + 2 : NO_STREAM, NO_STREAM));
  });
  for (let index = 0; index < extraEntries; index++) {
    entries.push(oleEntry("", 0, NO_STREAM, NO_STREAM));
  }
  const directorySectorCount = Math.ceil(entries.length / 4);
  while (entries.length < directorySectorCount * 4) entries.push(oleEntry("", 0, NO_STREAM, NO_STREAM));

  const fatSectorCount = Math.ceil((directorySectorCount + 1) / 128);
  const header = new Array<number>(512).fill(0);
  header.splice(0, 8, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
  header.splice(24, 2, ...u16(0x3e));
  header.splice(26, 2, ...u16(3));
  header.splice(28, 2, ...u16(0xfffe));
  header.splice(30, 2, ...u16(9));
  header.splice(32, 2, ...u16(6));
  header.splice(44, 4, ...u32(fatSectorCount));
  header.splice(48, 4, ...u32(fatSectorCount)); // el primer sector del directorio
  header.splice(56, 4, ...u32(4096));
  header.splice(60, 4, ...u32(END_OF_CHAIN));
  header.splice(68, 4, ...u32(END_OF_CHAIN));
  for (let index = 0; index < 109; index++) {
    header.splice(76 + index * 4, 4, ...u32(index < fatSectorCount ? index : FREE_SECTOR));
  }

  const fat = new Array<number>(fatSectorCount * 128).fill(FREE_SECTOR);
  for (let index = 0; index < fatSectorCount; index++) fat[index] = FAT_SECTOR;
  for (let index = 0; index < directorySectorCount; index++) {
    fat[fatSectorCount + index] =
      index + 1 < directorySectorCount ? fatSectorCount + index + 1 : END_OF_CHAIN;
  }
  const fatBytes = fat.flatMap((value) => u32(value));
  return new Uint8Array([...header, ...fatBytes, ...entries.flat()]).buffer;
}

// ─── Acceso directo de Google ───

/**
 * Estructura de un acceso directo de Google con valores inventados. Falta
 * confirmar la regla de `doc_id` (ADR-238, Consecuencias) con un acceso directo
 * real, sin datos: lo confirma el humano aparte.
 */
export const GOOGLE_SHORTCUT_JSON = JSON.stringify({
  url: "https://example.invalid/document/d/fixture-id-0000",
  doc_id: "fixture-id-0000",
  email: "persona@example.invalid",
  resource_id: "document:fixture-id-0000",
});
