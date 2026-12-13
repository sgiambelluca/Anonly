/**
 * Fixtures de Office de los tests del Convert Engine (§14): los cuatro Word
 * cifrados del árbol de LibreOffice, un escritor mínimo de OLE para armar
 * contenedores sintéticos (cifrado que no entra, estructura rota) y un PDF
 * con todo lo que la limpieza tiene que quitar. Todo con datos inventados.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
} from "@cantoo/pdf-lib";

import { readOle } from "../../ole.js";

export const OFFICE_PASSWORD = "abc";

export type EncryptedFixture = "MSO2007" | "MSO2010" | "MSO2013" | "LO_Standard";

export const ENCRYPTED_FIXTURES: ReadonlyArray<{
  readonly name: EncryptedFixture;
  readonly kind: "agile" | "standard";
}> = [
  { name: "MSO2007", kind: "standard" },
  { name: "MSO2010", kind: "agile" },
  { name: "MSO2013", kind: "agile" },
  { name: "LO_Standard", kind: "standard" },
];

/** Una copia nueva de los bytes del fixture: el motor puede transferirla. */
export function encryptedFixture(name: EncryptedFixture): ArrayBuffer {
  const url = new URL(`./office-encrypted/Encrypted_${name}_abc.docx`, import.meta.url);
  const bytes = readFileSync(fileURLToPath(url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Los nombres de las entradas del directorio central de un ZIP (suficiente para reconocer un paquete OOXML). */
export function zipEntryNames(zip: Uint8Array): ReadonlyArray<string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("no es un ZIP");
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    names.push(new TextDecoder().decode(zip.subarray(offset + 46, offset + 46 + nameLength)));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

// ─── Escritor mínimo de OLE (sectores de 512 B) ───

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;
const OLE_MAGIC: ReadonlyArray<number> = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export interface OleStream {
  readonly name: string;
  readonly data: Uint8Array;
}

/**
 * Un contenedor OLE válido y mínimo: los streams chicos (< 4096 B) van al
 * ministream y los grandes a sectores. Alcanza para que `readOle` los lea.
 */
export function buildOle(streams: ReadonlyArray<OleStream>): Uint8Array {
  const sector = 512;
  const miniSize = 64;
  const cutoff = 4096;
  const small = streams.filter((stream) => stream.data.length < cutoff);
  const big = streams.filter((stream) => stream.data.length >= cutoff);

  const miniFat: number[] = [];
  const placement = new Map<OleStream, number>();
  const miniParts: Uint8Array[] = [];
  for (const stream of small) {
    const count = Math.max(1, Math.ceil(stream.data.length / miniSize));
    placement.set(stream, miniFat.length);
    for (let i = 0; i < count; i += 1) miniFat.push(i === count - 1 ? ENDOFCHAIN : miniFat.length + 1);
    const padded = new Uint8Array(count * miniSize);
    padded.set(stream.data);
    miniParts.push(padded);
  }
  const miniStream = new Uint8Array(miniFat.length * miniSize);
  let miniOffset = 0;
  for (const part of miniParts) {
    miniStream.set(part, miniOffset);
    miniOffset += part.length;
  }

  const sectorsOf = (bytes: number): number => Math.ceil(bytes / sector);
  const directoryEntries = 1 + streams.length;
  const directorySectors = sectorsOf(directoryEntries * 128);
  const miniFatSectors = sectorsOf(miniFat.length * 4);
  const miniStreamSectors = sectorsOf(miniStream.length);
  const bigSectors = big.map((stream) => sectorsOf(stream.data.length));
  const dataSectors =
    directorySectors + miniFatSectors + miniStreamSectors + bigSectors.reduce((a, b) => a + b, 0);
  let fatSectors = 1;
  while (fatSectors * (sector / 4) < dataSectors + fatSectors) fatSectors += 1;

  const total = fatSectors + dataSectors;
  const out = new Uint8Array((total + 1) * sector);
  const view = new DataView(out.buffer);
  const fat = new Uint32Array(fatSectors * (sector / 4)).fill(FREESECT);
  let cursor = 0;
  const allocate = (count: number): number => {
    const start = cursor;
    for (let i = 0; i < count; i += 1) {
      fat[cursor] = i === count - 1 ? ENDOFCHAIN : cursor + 1;
      cursor += 1;
    }
    return start;
  };
  for (let i = 0; i < fatSectors; i += 1) {
    fat[cursor] = FATSECT;
    cursor += 1;
  }
  const directoryStart = allocate(directorySectors);
  const miniFatStart = miniFatSectors > 0 ? allocate(miniFatSectors) : ENDOFCHAIN;
  const miniStreamStart = miniStreamSectors > 0 ? allocate(miniStreamSectors) : ENDOFCHAIN;
  const bigStarts = big.map((_stream, i) => allocate(bigSectors[i] ?? 1));
  const write = (at: number, bytes: Uint8Array): void => out.set(bytes, (at + 1) * sector);

  const directory = new Uint8Array(directorySectors * sector);
  const directoryView = new DataView(directory.buffer);
  for (let i = 0; i < directory.length / 128; i += 1) {
    directoryView.setUint32(i * 128 + 68, FREESECT, true);
    directoryView.setUint32(i * 128 + 72, FREESECT, true);
    directoryView.setUint32(i * 128 + 76, FREESECT, true);
  }
  const entry = (
    index: number,
    name: string,
    type: number,
    right: number,
    child: number,
    start: number,
    size: number,
  ): void => {
    const base = index * 128;
    for (let k = 0; k < name.length; k += 1) directoryView.setUint16(base + k * 2, name.charCodeAt(k), true);
    directoryView.setUint16(base + 64, (name.length + 1) * 2, true);
    directory[base + 66] = type;
    directory[base + 67] = 1;
    directoryView.setUint32(base + 72, right, true);
    directoryView.setUint32(base + 76, child, true);
    directoryView.setUint32(base + 116, start, true);
    directoryView.setBigUint64(base + 120, BigInt(size), true);
  };
  entry(0, "Root Entry", 5, FREESECT, streams.length > 0 ? 1 : FREESECT, miniStreamStart, miniStream.length);
  streams.forEach((stream, k) => {
    const bigIndex = big.indexOf(stream);
    const start = placement.get(stream) ?? bigStarts[bigIndex] ?? ENDOFCHAIN;
    entry(k + 1, stream.name, 2, k + 2 <= streams.length ? k + 2 : FREESECT, FREESECT, start, stream.data.length);
  });
  write(directoryStart, directory);
  if (miniFatSectors > 0) {
    const raw = new Uint8Array(miniFatSectors * sector).fill(0xff);
    const rawView = new DataView(raw.buffer);
    miniFat.forEach((value, i) => rawView.setUint32(i * 4, value, true));
    write(miniFatStart, raw);
  }
  if (miniStreamSectors > 0) write(miniStreamStart, miniStream);
  big.forEach((stream, i) => write(bigStarts[i] ?? 0, stream.data));
  for (let i = 0; i < fatSectors; i += 1) {
    for (let k = 0; k < sector / 4; k += 1) {
      view.setUint32((i + 1) * sector + k * 4, fat[i * (sector / 4) + k] ?? FREESECT, true);
    }
  }
  out.set(OLE_MAGIC, 0);
  view.setUint16(24, 0x3e, true);
  view.setUint16(26, 3, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true);
  view.setUint16(32, 6, true);
  view.setUint32(44, fatSectors, true);
  view.setUint32(48, directoryStart, true);
  view.setUint32(56, cutoff, true);
  view.setUint32(60, miniFatStart, true);
  view.setUint32(64, miniFatSectors, true);
  view.setUint32(68, ENDOFCHAIN, true);
  view.setUint32(72, 0, true);
  for (let i = 0; i < 109; i += 1) view.setUint32(76 + i * 4, i < fatSectors ? i : FREESECT, true);
  return out;
}

/** Los streams de un OLE existente, para reescribirlos con algún cambio. */
export function oleStreams(bytes: Uint8Array): ReadonlyArray<OleStream> {
  const container = readOle(bytes);
  return container.names.map((name) => ({ name, data: container.readStream(name) }));
}


/**
 * Cambia un carácter del base64 de un atributo del `EncryptionInfo` Agile y
 * rearma el contenedor: la estructura sigue siendo válida, pero lo que el
 * atributo cifra ya no coincide.
 */
export function tamperAgileAttribute(original: ArrayBuffer, attribute: string): ArrayBuffer {
  const streams = oleStreams(new Uint8Array(original)).map((stream) => {
    if (stream.name !== "EncryptionInfo") return stream;
    const xml = new TextDecoder().decode(stream.data.subarray(8));
    const marker = `${attribute}="`;
    const at = xml.indexOf(marker);
    if (at < 0) throw new Error(`el fixture no tiene ${attribute}`);
    const position = at + marker.length + 4;
    const current = xml.charAt(position);
    const flipped = current === "A" ? "B" : "A";
    const patched = xml.slice(0, position) + flipped + xml.slice(position + 1);
    return { name: stream.name, data: new Uint8Array([...stream.data.subarray(0, 8), ...new TextEncoder().encode(patched)]) };
  });
  return buildOle(streams).buffer as ArrayBuffer;
}

/**
 * Un `EncryptionInfo` de una versión que no entra, en un contenedor válido con
 * los dos streams que lo hacen un Office cifrado (ADR-238 §2.2).
 */
export function unsupportedEncryptedOffice(kind: "extensible" | "rc4"): ArrayBuffer {
  const info = new Uint8Array(64);
  const view = new DataView(info.buffer);
  if (kind === "extensible") {
    view.setUint16(0, 4, true);
    view.setUint16(2, 3, true);
  } else {
    // Standard 4.2 sin fAES (flags de encabezado 0x04: solo CryptoAPI) y RC4.
    view.setUint16(0, 4, true);
    view.setUint16(2, 2, true);
    view.setUint32(8, 32, true);
    view.setUint32(12, 0x04, true);
    view.setUint32(20, 0x6801, true);
    view.setUint32(24, 0x8004, true);
    view.setUint32(28, 128, true);
  }
  return buildOle([
    { name: "EncryptionInfo", data: info },
    { name: "EncryptedPackage", data: new Uint8Array(40) },
  ]).buffer as ArrayBuffer;
}

// ─── PDF con todo lo que la limpieza quita ───

export const PDF_TITLE = "Titulo-Inventado-ZZ";
export const PDF_AUTHOR = "Autora-Inventada-ZZ";
export const PDF_LINK = "https://ejemplo.invalido/secreto-zz";
export const PDF_PRODUCER = "LibreOffice 26.8";

/** Un PDF de dos páginas con `Info`, XMP, un enlace, un comentario y los extras del catálogo. */
export async function pdfWithExtras(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(PDF_TITLE);
  doc.setAuthor(PDF_AUTHOR);
  doc.setProducer(PDF_PRODUCER);
  doc.setKeywords(["palabra-clave-zz"]);
  // `pdf-lib` guarda estos textos como hex UTF-16: se pisan con cadenas literales
  // para que la prueba pueda buscarlos en los bytes, antes y después de limpiar.
  const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
  info.set(PDFName.of("Title"), PDFString.of(PDF_TITLE));
  info.set(PDFName.of("Author"), PDFString.of(PDF_AUTHOR));
  info.set(PDFName.of("Producer"), PDFString.of(PDF_PRODUCER));
  info.set(PDFName.of("Keywords"), PDFString.of("palabra-clave-zz"));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { context } = doc;
  for (let i = 0; i < 2; i += 1) {
    const page = doc.addPage([300, 200]);
    page.drawText(`Texto de la pagina ${i + 1}`, { x: 20, y: 100, size: 12, font });
    const link = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [10, 10, 100, 30],
        A: { Type: "Action", S: "URI", URI: PDFString.of(PDF_LINK) },
      }),
    );
    const note = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [120, 10, 140, 30],
        Contents: PDFString.of("comentario-secreto-zz"),
      }),
    );
    page.node.set(PDFName.of("Annots"), context.obj([link, note]));
  }
  const xmp = context.stream("<x:xmpmeta>xmp-secreto-zz</x:xmpmeta>", {
    Type: "Metadata",
    Subtype: "XML",
  });
  doc.catalog.set(PDFName.of("Metadata"), context.register(xmp));
  doc.catalog.set(PDFName.of("Outlines"), context.register(context.obj({ Type: "Outlines", Count: 0 })));
  doc.catalog.set(PDFName.of("Names"), context.obj({ Dests: context.obj({ Names: [] }) }));
  doc.catalog.set(PDFName.of("AcroForm"), context.obj({ Fields: [] }));
  doc.catalog.set(
    PDFName.of("StructTreeRoot"),
    context.register(context.obj({ Type: "StructTreeRoot", Title: PDFString.of("estructura-secreta-zz") })),
  );
  doc.catalog.set(PDFName.of("MarkInfo"), context.obj({ Marked: true }));
  doc.catalog.set(PDFName.of("OpenAction"), context.obj({ S: "GoTo" }));
  // Un objeto que nadie referencia: un huérfano que `pdf-lib` guardaría igual.
  context.register(context.obj({ Type: "Huerfano", Texto: PDFString.of("huerfano-secreto-zz") }));
  return doc.save({ useObjectStreams: false });
}

/** Los diccionarios de un PDF, útil para afirmar qué quedó en el catálogo. */
export async function catalogKeys(pdf: Uint8Array): Promise<ReadonlyArray<string>> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  return doc.catalog.keys().map((key) => key.asString());
}

/** Cuántas anotaciones tiene una página (0 si no tiene `Annots`). */
export async function annotationCounts(pdf: Uint8Array): Promise<ReadonlyArray<number>> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  return doc.getPages().map((page) => {
    const annots = page.node.get(PDFName.of("Annots"));
    return annots instanceof PDFArray ? annots.size() : 0;
  });
}

/** El texto de un PDF como un solo string latin-1, para buscar cadenas en sus bytes. */
export function pdfBytesAsText(pdf: Uint8Array): string {
  return new TextDecoder("latin1").decode(pdf);
}
