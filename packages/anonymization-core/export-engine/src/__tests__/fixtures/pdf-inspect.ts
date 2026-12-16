/**
 * Lecturas estructurales de un PDF exportado con la librería **real**
 * (`@cantoo/pdf-lib`), para los tests que comprueban qué contiene el archivo:
 * las imágenes de cada página, sus operadores de texto, el Info y el catálogo.
 * Ninguna interpreta el contenido: solo recorre el árbol de objetos.
 */
import type * as PdfLibModule from "@cantoo/pdf-lib";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFDocument,
  type PDFObject,
} from "@cantoo/pdf-lib";
import { vi } from "vitest";

/** Carga con la librería **real**: los tests mockean `PDFDocument` (solo `create`) en cada archivo. */
export async function loadPdf(bytes: ArrayBuffer | Uint8Array): Promise<PDFDocument> {
  const actual = await vi.importActual<typeof PdfLibModule>("@cantoo/pdf-lib");
  return actual.PDFDocument.load(bytes, { updateMetadata: false });
}

function resolve(pdf: PDFDocument, object: PDFObject | undefined): PDFObject | undefined {
  return object instanceof PDFRef ? pdf.context.lookup(object) : object;
}

function pageDict(pdf: PDFDocument, pageIndex: number): PDFDict {
  return pdf.getPage(pageIndex).node;
}

/** El diccionario `/Resources` de la página, o `undefined`. */
function resources(pdf: PDFDocument, pageIndex: number): PDFDict | undefined {
  const value = resolve(pdf, pageDict(pdf, pageIndex).get(PDFName.of("Resources")));
  return value instanceof PDFDict ? value : undefined;
}

/** Los flujos de imagen (`/XObject` con `/Subtype /Image`) de una página, en orden de nombre. */
export function pageImageStreams(pdf: PDFDocument, pageIndex: number): PDFRawStream[] {
  const xObjects = resolve(pdf, resources(pdf, pageIndex)?.get(PDFName.of("XObject")));
  if (!(xObjects instanceof PDFDict)) return [];
  const streams: PDFRawStream[] = [];
  for (const [, value] of xObjects.entries()) {
    const stream = resolve(pdf, value);
    if (!(stream instanceof PDFRawStream)) continue;
    if (stream.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")) streams.push(stream);
  }
  return streams;
}

/** Los bytes de una imagen **sin** descomprimir, tal como están en el archivo. */
export function rawImageBytes(stream: PDFRawStream): Uint8Array {
  return stream.contents;
}

/** Las muestras de una imagen ya descomprimidas (Flate), o los bytes del JPEG tal cual. */
export function decodedImageBytes(stream: PDFRawStream): Uint8Array {
  const filter = stream.dict.get(PDFName.of("Filter"));
  if (filter === PDFName.of("DCTDecode")) return stream.contents;
  return decodePDFRawStream(stream).decode();
}

/** Los flujos de contenido de la página, descomprimidos y como texto, en orden. */
export function pageContentStrings(pdf: PDFDocument, pageIndex: number): string[] {
  const contents = resolve(pdf, pageDict(pdf, pageIndex).get(PDFName.of("Contents")));
  const list: PDFObject[] = contents instanceof PDFArray ? contents.asArray() : [contents ?? PDFName.of("None")];
  const out: string[] = [];
  for (const entry of list) {
    const stream = resolve(pdf, entry);
    if (!(stream instanceof PDFStream) || !(stream instanceof PDFRawStream)) continue;
    out.push(new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode()));
  }
  return out;
}

/** ¿La página declara alguna fuente en sus recursos? */
export function pageHasFonts(pdf: PDFDocument, pageIndex: number): boolean {
  const fonts = resolve(pdf, resources(pdf, pageIndex)?.get(PDFName.of("Font")));
  return fonts instanceof PDFDict && fonts.keys().length > 0;
}

/** ¿Algún flujo de contenido de la página tiene un objeto de texto (`BT`)? */
export function pageHasTextObjects(pdf: PDFDocument, pageIndex: number): boolean {
  return pageContentStrings(pdf, pageIndex).some((content) => /\bBT\b/.test(content));
}

/** Los nombres de las claves del diccionario Info. */
export function infoKeys(pdf: PDFDocument): string[] {
  const info = resolve(pdf, pdf.context.trailerInfo.Info);
  return info instanceof PDFDict ? info.keys().map((key) => key.asString()).sort() : [];
}

export function catalogHas(pdf: PDFDocument, key: string): boolean {
  return pdf.catalog.has(PDFName.of(key));
}

/** El texto del XMP del catálogo, o `undefined` si no hay `/Metadata`. */
export function catalogXmp(pdf: PDFDocument): string | undefined {
  const stream = resolve(pdf, pdf.catalog.get(PDFName.of("Metadata")));
  if (!(stream instanceof PDFRawStream)) return undefined;
  return new TextDecoder("utf-8").decode(stream.contents);
}

/** Las medidas de la caja de la página (`/MediaBox`), en puntos: `[ancho, alto]`. */
export function pageSize(pdf: PDFDocument, pageIndex: number): [number, number] {
  const { width, height } = pdf.getPage(pageIndex).getSize();
  return [width, height];
}

/** El `/ID` del trailer como cadenas hexadecimales, o `undefined`. */
export function trailerId(pdf: PDFDocument): string[] | undefined {
  const id = resolve(pdf, pdf.context.trailerInfo.ID);
  if (!(id instanceof PDFArray)) return undefined;
  return id.asArray().map((entry) => entry.toString());
}

/** Las muestras de la máscara alfa (`/SMask`) de una imagen, ya descomprimidas, o `undefined` si no tiene. */
export function softMaskPixels(pdf: PDFDocument, image: PDFRawStream): number[] | undefined {
  const mask = resolve(pdf, image.dict.get(PDFName.of("SMask")));
  if (!(mask instanceof PDFRawStream)) return undefined;
  return Array.from(decodedImageBytes(mask));
}

/** Los `/OutputConditionIdentifier` de los `/OutputIntents` del catálogo. */
export function outputIntentIdentifiers(pdf: PDFDocument): string[] {
  const intents = resolve(pdf, pdf.catalog.get(PDFName.of("OutputIntents")));
  if (!(intents instanceof PDFArray)) return [];
  const out: string[] = [];
  for (const entry of intents.asArray()) {
    const dict = resolve(pdf, entry);
    if (!(dict instanceof PDFDict)) continue;
    const identifier = dict.get(PDFName.of("OutputConditionIdentifier"));
    if (identifier instanceof PDFString) out.push(identifier.decodeText());
  }
  return out;
}
