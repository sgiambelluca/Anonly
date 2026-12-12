/**
 * Armado del PDF intermedio con `@cantoo/pdf-lib` (`core/Convert_Engine.md` §10,
 * ADR-239 §5, ADR-246).
 *
 * Cada página es **una sola imagen con sus píxeles nativos que cubre la página
 * entera**: un único `XObject` de imagen, dibujado con la matriz
 * `[W 0 0 H 0 0]`, y ninguna otra operación de pintura. Es la condición de
 * ADR-163 para que el PDF Engine la lea como un escaneo y el OCR no suba la
 * resolución por encima de la del archivo.
 */

import {
  PDFDocument,
  PDFName,
  type PDFRef,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from "@cantoo/pdf-lib";

import type { PageSize } from "./page-size.js";
import type { Raster } from "./pixels.js";

export async function createIntermediatePdf(): Promise<PDFDocument> {
  return PDFDocument.create();
}

function addCoveringImagePage(pdf: PDFDocument, size: PageSize, image: PDFRef): void {
  const page = pdf.addPage([size.width, size.height]);
  const name = page.node.newXObject("Image", image);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(size.width, 0, 0, size.height, 0, 0),
    drawObject(name),
    popGraphicsState(),
  );
}

/** Un JPEG sin rotar va **tal cual** (`DCTDecode`): no se recodifica ni se pierde nada. */
export async function appendJpegPage(
  pdf: PDFDocument,
  jpeg: Uint8Array,
  size: PageSize,
): Promise<void> {
  const image = await pdf.embedJpg(jpeg);
  addCoveringImagePage(pdf, size, image.ref);
}

/**
 * Todo lo demás va **sin pérdida**: los píxeles, comprimidos con Flate, en
 * `DeviceGray` si la imagen es gris y en `DeviceRGB` si no.
 */
export function appendRasterPage(pdf: PDFDocument, raster: Raster, size: PageSize): void {
  const stream = pdf.context.flateStream(raster.data, {
    Type: PDFName.of("XObject"),
    Subtype: PDFName.of("Image"),
    Width: raster.width,
    Height: raster.height,
    ColorSpace: PDFName.of(raster.channels === 1 ? "DeviceGray" : "DeviceRGB"),
    BitsPerComponent: 8,
  });
  addCoveringImagePage(pdf, size, pdf.context.register(stream));
}

/** Los bytes del PDF como un `ArrayBuffer` propio, listo para transferir. */
export async function savePdf(pdf: PDFDocument): Promise<ArrayBuffer> {
  const saved = await pdf.save();
  const copy = new ArrayBuffer(saved.byteLength);
  new Uint8Array(copy).set(saved);
  return copy;
}
