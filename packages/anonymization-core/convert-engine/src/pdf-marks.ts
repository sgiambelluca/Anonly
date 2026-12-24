/**
 * Numerar y marca de agua (ADR-272 §2 y §3; `Convert_Engine.md` §6.11). Qué
 * página lleva qué, y dónde cae, sale de las funciones puras de `@anonly/shared`
 * que también usa la pantalla: acá solo se comprueba lo pedido y se escribe.
 */

import {
  InvalidInputError,
  numberOrigin,
  pageNumbers,
  watermarkPlacements,
  type MarkPlacement,
  type PdfNumbering,
  type PdfWatermark,
} from "@anonly/shared";
import {
  beginText,
  concatTransformationMatrix,
  degrees,
  drawObject,
  endText,
  PDFArray,
  PDFName,
  popGraphicsState,
  pushGraphicsState,
  setFillingColor,
  setFontAndSize,
  setGraphicsState,
  setTextMatrix,
  showText,
  StandardFonts,
  type PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError } from "./convert.errors.js";
import { colorOfHex, isFontFamily, isHexColor, standardFont, writableBy } from "./pdf-style.js";
import { frameOf, seenSize, toPdfPoint, type Frame } from "./pdf-tools.js";

/** El tope de la plantilla del número y del texto de la marca. */
const MAX_CHARS = 60;
/** La mitad del alto de las mayúsculas de Helvetica, como parte del cuerpo. */
const HALF_CAPS = 0.36;

// ─── Comprobar lo pedido ───

function assert(valid: boolean, what: string, documentId: string): void {
  if (!valid) throw new InvalidInputError(`${what} no es válido.`, { documentId });
}

const isText = (value: unknown): boolean =>
  typeof value === "string" && value.length >= 1 && value.length <= MAX_CHARS;

const isShare = (value: number): boolean => Number.isFinite(value) && value >= 0.05 && value <= 1;

/** Las páginas que el archivo no tiene se ignoran; otra cosa que no sea un entero, no. */
const isPages = (pages: ReadonlyArray<number> | undefined): boolean =>
  pages === undefined || (Array.isArray(pages) && pages.every((page) => Number.isInteger(page)));

function assertNumbering(numbering: PdfNumbering, documentId: string): void {
  assert(typeof numbering === "object" && numbering !== null, "numbering", documentId);
  const { vertical, horizontal, margin, template, first, facing, style, pages } = numbering;
  assert(vertical === "top" || vertical === "bottom", "vertical", documentId);
  assert(["left", "center", "right"].includes(horizontal), "horizontal", documentId);
  assert(Number.isFinite(margin) && margin >= 0, "margin", documentId);
  assert(isText(template), "template", documentId);
  assert(Number.isSafeInteger(first), "first", documentId);
  assert(typeof facing === "boolean", "facing", documentId);
  assert(typeof style === "object" && style !== null, "style", documentId);
  assert(isFontFamily(style.font), "font", documentId);
  assert(Number.isFinite(style.fontSize) && style.fontSize > 0, "fontSize", documentId);
  assert(isHexColor(style.color), "color", documentId);
  assert(isPages(pages), "pages", documentId);
}

function assertWatermark(watermark: PdfWatermark, documentId: string): void {
  assert(typeof watermark === "object" && watermark !== null, "watermark", documentId);
  const { content, direction, repeat, size, opacity, layer, pages } = watermark;
  assert(typeof content === "object" && content !== null, "content", documentId);
  if (content.kind === "text") {
    assert(isText(content.text), "El texto, de 1 a 60 caracteres,", documentId);
    assert(isHexColor(content.color), "color", documentId);
  } else {
    assert(content.kind === "image", "content", documentId);
    const { bytes, format } = content.image ?? {};
    assert(bytes?.byteLength > 0 && (format === "png" || format === "jpeg"), "image", documentId);
  }
  assert(["diagonal", "horizontal", "vertical"].includes(direction), "direction", documentId);
  assert(typeof repeat === "boolean", "repeat", documentId);
  assert(isShare(size), "size", documentId);
  assert(isShare(opacity), "opacity", documentId);
  assert(layer === "above" || layer === "below", "layer", documentId);
  assert(isPages(pages), "pages", documentId);
}

// ─── Numerar ───

export async function numberPages(
  doc: PDFDocument,
  numbering: PdfNumbering,
  documentId: string,
  checkpoint: () => Promise<void>,
): Promise<void> {
  assertNumbering(numbering, documentId);
  const { style } = numbering;
  const pages = doc.getPages();
  const numbers = pageNumbers(pages.length, numbering);
  const font = await doc.embedFont(standardFont(style.font, false));
  const writable = writableBy(font);
  if (!numbers.every(({ label }) => !/[\n\r\t]/.test(label) && writable(label))) {
    throw new PdfToolFailedError("number", "font");
  }
  for (const { pageIndex, label, horizontal } of numbers) {
    await checkpoint();
    const page = pages[pageIndex] as PDFPage;
    const frame = frameOf(page);
    const textWidth = font.widthOfTextAtSize(label, style.fontSize);
    const origin = numberOrigin(seenSize(frame), textWidth, horizontal, numbering);
    page.drawText(label, {
      ...toPdfPoint(frame, origin.x, origin.y),
      font,
      size: style.fontSize,
      color: colorOfHex(style.color),
      rotate: degrees(frame.angle),
    });
  }
}

// ─── Marca de agua ───

/**
 * Dónde empieza algo girado, centrado en `at`, que mide `2 × half` de ancho y
 * queda `down` por debajo del centro, y el coseno y seno con que sale en el PDF.
 */
function anchor(
  frame: Frame,
  at: MarkPlacement,
  half: number,
  down: number,
): { readonly x: number; readonly y: number; readonly cos: number; readonly sin: number } {
  const seen = (at.angle * Math.PI) / 180;
  const drawn = ((at.angle + frame.angle) * Math.PI) / 180;
  const point = toPdfPoint(
    frame,
    at.x - Math.cos(seen) * half + Math.sin(seen) * down,
    at.y + Math.sin(seen) * half + Math.cos(seen) * down,
  );
  return { ...point, cos: Math.cos(drawn), sin: Math.sin(drawn) };
}

/** Lo que se dibuja: su proporción y sus operadores en cada lugar de una página. */
interface Mark {
  readonly aspect: number;
  readonly draw: (page: PDFPage) => (frame: Frame, at: MarkPlacement) => PDFOperator[];
}

function textMark(font: PDFFont, text: string, color: string): Mark {
  const aspect = font.widthOfTextAtSize(text, 1);
  const fill = colorOfHex(color);
  return {
    aspect,
    draw: (page) => {
      const name = page.node.newFontDictionary("Anonly", font.ref);
      return (frame, at) => {
        const size = at.height;
        const { x, y, cos, sin } = anchor(frame, at, at.width / 2, size * HALF_CAPS);
        return [
          beginText(),
          setFillingColor(fill),
          setFontAndSize(name, size),
          setTextMatrix(cos, sin, -sin, cos, x, y),
          showText(font.encodeText(text)),
          endText(),
        ];
      };
    },
  };
}

function imageMark(image: PDFImage): Mark {
  return {
    aspect: image.width / image.height,
    draw: (page) => {
      const name = page.node.newXObject("Marca", image.ref);
      return (frame, at) => {
        const { x, y, cos, sin } = anchor(frame, at, at.width / 2, at.height / 2);
        return [
          pushGraphicsState(),
          concatTransformationMatrix(
            at.width * cos,
            at.width * sin,
            -at.height * sin,
            at.height * cos,
            x,
            y,
          ),
          drawObject(name),
          popGraphicsState(),
        ];
      };
    },
  };
}

async function markOf(doc: PDFDocument, { content }: PdfWatermark): Promise<Mark> {
  if (content.kind === "image") {
    // Una sola vez: todas las páginas dibujan el mismo objeto.
    const { bytes, format } = content.image;
    return imageMark(format === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes));
  }
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  if (/[\n\r\t]/.test(content.text) || !writableBy(font)(content.text)) {
    throw new PdfToolFailedError("watermark", "font");
  }
  return textMark(font, content.text, content.color);
}

/**
 * Antes que lo que ya tiene la página. La librería encierra lo que había entre
 * `q` y `Q` al normalizarla, así que primero se normaliza (al nombrar el
 * recurso) y recién después se antepone, sobre una lista propia de esta página.
 */
function drawBelow(page: PDFPage, operators: PDFOperator[]): void {
  const { context } = page.doc;
  page.node.normalize();
  const ref: PDFRef = context.register(context.contentStream(operators));
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) {
    page.node.set(PDFName.of("Contents"), context.obj([ref, ...contents.asArray()]));
  } else page.node.addContentStream(ref);
}

export async function watermarkPages(
  doc: PDFDocument,
  watermark: PdfWatermark,
  documentId: string,
  checkpoint: () => Promise<void>,
): Promise<void> {
  assertWatermark(watermark, documentId);
  const mark = await markOf(doc, watermark);
  const state = doc.context.register(
    doc.context.obj({ Type: "ExtGState", ca: watermark.opacity, CA: watermark.opacity }),
  );
  const wanted = watermark.pages === undefined ? null : new Set(watermark.pages);
  for (const [pageIndex, page] of doc.getPages().entries()) {
    if (wanted !== null && !wanted.has(pageIndex)) continue;
    await checkpoint();
    const frame = frameOf(page);
    const opacity = page.node.newExtGState("GS", state);
    const draw = mark.draw(page);
    const operators = watermarkPlacements(seenSize(frame), mark.aspect, watermark).flatMap((at) => [
      pushGraphicsState(),
      setGraphicsState(opacity),
      ...draw(frame, at),
      popGraphicsState(),
    ]);
    if (watermark.layer === "below") drawBelow(page, operators);
    else page.pushOperators(...operators);
  }
}
