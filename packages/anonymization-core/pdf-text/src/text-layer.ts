/**
 * Suma texto invisible a una página que ya existe (`core/PDF_Text.md` §3 y §4).
 * Las cajas llegan en la página como se ve; una matriz al principio del contenido
 * nuevo las pasa al marco del PDF, con el giro y el `CropBox`.
 *
 * Nada de la página se reescribe: su contenido queda encerrado entre dos flujos
 * nuevos, y sus recursos se copian antes de tocarlos, porque pueden ser los de
 * otra página.
 */

import type { TextLayerWord } from "@anonly/shared";
import {
  decodePDFRawStream,
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFFlateStream,
  PDFName,
  PDFRawStream,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";

import type { GlyphlessFont } from "./glyphless-font.js";

const FONT_TAG = "GL";

interface Frame {
  /** El tamaño de la página como se ve. */
  readonly width: number;
  readonly height: number;
  /** `a b c d e f` de la página vista (con `y` hacia arriba) al espacio del PDF. */
  readonly matrix: readonly [number, number, number, number, number, number];
}

/** La caja que se ve (`CropBox` dentro de `MediaBox`) con su giro. */
function frameOf(page: PDFPage): Frame {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x;
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y;
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  if (angle === 90) return { width: height, height: width, matrix: [0, 1, -1, 0, x + width, y] };
  if (angle === 180) return { width, height, matrix: [-1, 0, 0, -1, x + width, y + height] };
  if (angle === 270) return { width: height, height: width, matrix: [0, -1, 1, 0, x, y + height] };
  return { width, height, matrix: [1, 0, 0, 1, x, y] };
}

function isInside({ bbox }: TextLayerWord, frame: Frame): boolean {
  return (
    bbox.width > 0 &&
    bbox.height > 0 &&
    bbox.x < frame.width &&
    bbox.y < frame.height &&
    bbox.x + bbox.width > 0 &&
    bbox.y + bbox.height > 0
  );
}

function bytesOf(stream: PDFObject | undefined): Uint8Array | undefined {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  if (stream instanceof PDFContentStream || stream instanceof PDFFlateStream) {
    return stream.getUnencodedContents();
  }
  return undefined;
}

const SPACE: ReadonlySet<number> = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS: ReadonlySet<number> = new Set(Array.from("()<>[]{}/%", (c) => c.charCodeAt(0)));

const isRegular = (byte: number | undefined): boolean =>
  byte !== undefined && !SPACE.has(byte) && !DELIMITERS.has(byte);

interface Balance {
  /** `q` sin `Q` menos `Q` sin `q`, al terminar. */
  depth: number;
  /** Lo más abajo que llegó: cuántos `Q` sobran. */
  lowest: number;
}

/** Cuenta `q` y `Q` sin mirar nombres, cadenas, comentarios ni imágenes incrustadas. */
function countStates(bytes: Uint8Array, balance: Balance): void {
  let i = 0;
  while (i < bytes.length) {
    const byte = bytes[i] as number;
    if (byte === 0x25) {
      while (i < bytes.length && bytes[i] !== 10 && bytes[i] !== 13) i += 1;
    } else if (byte === 0x28) {
      let open = 1;
      for (i += 1; i < bytes.length && open > 0; i += 1) {
        if (bytes[i] === 0x5c) i += 1;
        else if (bytes[i] === 0x28) open += 1;
        else if (bytes[i] === 0x29) open -= 1;
      }
    } else if (byte === 0x2f) {
      // Un nombre, como `/q`, no es un operador.
      for (i += 1; isRegular(bytes[i]);) i += 1;
    } else if (isRegular(byte)) {
      const from = i;
      while (isRegular(bytes[i])) i += 1;
      const word = String.fromCharCode(...bytes.subarray(from, Math.min(i, from + 3)));
      if (word === "q") balance.depth += 1;
      else if (word === "Q") {
        balance.depth -= 1;
        balance.lowest = Math.min(balance.lowest, balance.depth);
      } else if (word === "ID") {
        i = afterInlineImage(bytes, i);
      }
    } else i += 1;
  }
}

/** Los datos de una imagen incrustada llegan hasta su `EI`. */
function afterInlineImage(bytes: Uint8Array, from: number): number {
  for (let i = from + 1; i < bytes.length; i += 1) {
    if (
      bytes[i] === 0x45 &&
      bytes[i + 1] === 0x49 &&
      SPACE.has(bytes[i - 1] ?? 0) &&
      !isRegular(bytes[i + 2])
    ) {
      return i + 2;
    }
  }
  return bytes.length;
}

/** Una clave que la página no usa todavía. */
function freeName(fonts: PDFDict): string {
  let index = 0;
  while (fonts.has(PDFName.of(`${FONT_TAG}${index}`))) index += 1;
  return `${FONT_TAG}${index}`;
}

export function addTextLayer(
  page: PDFPage,
  words: ReadonlyArray<TextLayerWord>,
  font: GlyphlessFont,
): void {
  const frame = frameOf(page);
  const inside = words.filter((word) => isInside(word, frame));
  if (inside.length === 0) return;
  const { context } = page.doc;
  const { node } = page;

  const contents = node.get(PDFName.of("Contents"));
  const resolved = context.lookup(contents);
  const streams: PDFObject[] =
    resolved instanceof PDFArray
      ? resolved.asArray()
      : contents !== undefined && resolved !== undefined
        ? [contents]
        : [];
  const balance: Balance = { depth: 0, lowest: 0 };
  for (const stream of streams) {
    try {
      const bytes = bytesOf(context.lookup(stream));
      if (bytes !== undefined) countStates(bytes, balance);
    } catch {
      // Un filtro que no se puede abrir: se encierra una sola vez.
    }
  }
  const opening = 1 - balance.lowest;
  const closing = opening + balance.depth;

  const resources = node.Resources()?.clone(context) ?? context.obj({});
  const current = resources.lookup(PDFName.of("Font"));
  const fonts = current instanceof PDFDict ? current.clone(context) : context.obj({});
  const name = freeName(fonts);
  fonts.set(PDFName.of(name), font.fontRef);
  resources.set(PDFName.of("Font"), fonts);
  node.set(PDFName.of("Resources"), resources);

  const operators = font.buildPageOperators(inside, frame.height, name);
  const before = context.register(context.flateStream("q\n".repeat(opening)));
  const after = context.register(
    context.flateStream(
      `\n${"Q\n".repeat(closing)}q ${frame.matrix.join(" ")} cm\n${operators}Q\n`,
    ),
  );
  node.set(PDFName.of("Contents"), context.obj([before, ...streams, after]));
}
