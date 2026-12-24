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

import { placeImage, type PageSize, type Placement } from "./page-size.js";
import type { Raster } from "./pixels.js";

export async function createIntermediatePdf(): Promise<PDFDocument> {
  return PDFDocument.create();
}

function addImagePage(pdf: PDFDocument, at: Placement, image: PDFRef): void {
  const page = pdf.addPage([at.page.width, at.page.height]);
  const name = page.node.newXObject("Image", image);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(at.width, 0, 0, at.height, at.x, at.y),
    drawObject(name),
    popGraphicsState(),
  );
}

/** Un tamaño solo es la imagen cubriendo la hoja entera. */
function asPlacement(size: PageSize | Placement): Placement {
  return "page" in size ? size : placeImage(size, undefined);
}

/** Un JPEG sin rotar va **tal cual** (`DCTDecode`): no se recodifica ni se pierde nada. */
export async function appendJpegPage(
  pdf: PDFDocument,
  jpeg: Uint8Array,
  size: PageSize | Placement,
): Promise<void> {
  const image = await pdf.embedJpg(jpeg);
  addImagePage(pdf, asPlacement(size), image.ref);
}

/**
 * Todo lo demás va **sin pérdida**: los píxeles, comprimidos con Flate, en
 * `DeviceGray` si la imagen es gris y en `DeviceRGB` si no.
 */
export function appendRasterPage(
  pdf: PDFDocument,
  raster: Raster,
  size: PageSize | Placement,
): void {
  const stream = pdf.context.flateStream(raster.data, {
    Type: PDFName.of("XObject"),
    Subtype: PDFName.of("Image"),
    Width: raster.width,
    Height: raster.height,
    ColorSpace: PDFName.of(raster.channels === 1 ? "DeviceGray" : "DeviceRGB"),
    BitsPerComponent: 8,
  });
  addImagePage(pdf, asPlacement(size), pdf.context.register(stream));
}

/** Los bytes del PDF como un `ArrayBuffer` propio, listo para transferir. */
export async function savePdf(pdf: PDFDocument): Promise<ArrayBuffer> {
  const saved = await pdf.save();
  const copy = new ArrayBuffer(saved.byteLength);
  new Uint8Array(copy).set(saved);
  return copy;
}
