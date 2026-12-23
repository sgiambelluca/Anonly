/**
 * Lo que no es texto en la foto de una hoja escaneada (`core/Convert_Engine.md`
 * §6.10): el escudo, el sello, la firma. Sin esto se perderían con la foto.
 */

import type { BoundingBox, EncodedPageImage, LayoutPage, Word } from "@anonly/shared";

import { cropNative, decodeNative, type DecodedPixels } from "./decode-native.js";

const SCAN_COVERAGE = 0.6;
const SURE = 0.6;
const SURE_LETTERS = 3;
const WORD_MARGIN = 1.5; // pt alrededor de la caja de una palabra
const INK_CONTRAST = 55; // de 255, contra el papel
const INK_SHARE = 0.25; // de los píxeles de una celda de 1 pt
const JOIN = 3.5; // pt
const MIN_BODIES = 1.5;
const MIN_INK = 20; // celdas
const FRAME_WORDS = 8;
const STRIP = 6; // cuántas veces más larga que ancha es una sombra
const DEFAULT_BODY = 10;

interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

const boxOf = ({ x, y, width, height }: BoundingBox, margin = 0): Box => ({
  x0: x - margin,
  y0: y - margin,
  x1: x + width + margin,
  y1: y + height + margin,
});

const holds = (box: Box, { bbox }: Word): boolean => {
  const x = bbox.x + bbox.width / 2;
  const y = bbox.y + bbox.height / 2;
  return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
};

const lettersOf = (word: Word): number => (word.text.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Las que se leyeron bien, y las cortas que siguen en su renglón. */
function sureWords(words: ReadonlyArray<Word>): Set<Word> {
  const sure = new Set(words.filter((w) => w.confidence >= SURE && lettersOf(w) >= SURE_LETTERS));
  const rest = words.filter((w) => !sure.has(w));
  for (let grew = true; grew;) {
    grew = false;
    for (const word of rest) {
      if (sure.has(word)) continue;
      const a = boxOf(word.bbox);
      const next = [...sure].some((other) => {
        const b = boxOf(other.bbox);
        const height = Math.max(a.y1 - a.y0, b.y1 - b.y0);
        const gap = Math.max(a.x0 - b.x1, b.x0 - a.x1);
        const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        // Una letra enorme al lado de un renglón no es de ese renglón.
        const similar = a.y1 - a.y0 <= (b.y1 - b.y0) * 1.8;
        return similar && gap <= height * 1.5 && shared > 0;
      });
      if (next) {
        sure.add(word);
        grew = true;
      }
    }
  }
  return sure;
}

function bodyOf(sure: ReadonlySet<Word>): number {
  const heights = [...sure].map((w) => w.bbox.height).sort((a, b) => a - b);
  return heights[heights.length >> 1] ?? DEFAULT_BODY;
}

/** Dónde hay tinta, en celdas de 1 pt. Vale el canal más oscuro: un sello es de color. */
function inkCells(pixels: DecodedPixels, columns: number, rows: number): Uint8Array {
  const { width, height, rgba } = pixels;
  const darkest = (at: number): number =>
    Math.min(rgba[at] ?? 255, rgba[at + 1] ?? 255, rgba[at + 2] ?? 255);
  const histogram = new Uint32Array(256);
  for (let at = 0; at < rgba.length; at += 4) {
    const value = darkest(at);
    histogram[value] = (histogram[value] ?? 0) + 1;
  }
  // El papel es el tono más repetido.
  const paper = histogram.reduce((best, count, tone) => {
    return count > (histogram[best] ?? 0) ? tone : best;
  }, 0);
  const limit = paper - INK_CONTRAST;
  const dark = new Uint16Array(columns * rows);
  const total = new Uint16Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / height)) * columns;
    for (let x = 0; x < width; x += 1) {
      const cell = row + Math.min(columns - 1, Math.floor((x * columns) / width));
      total[cell] = (total[cell] ?? 0) + 1;
      if (darkest((y * width + x) * 4) < limit) dark[cell] = (dark[cell] ?? 0) + 1;
    }
  }
  return Uint8Array.from(dark, (count, i) => (count > (total[i] ?? 0) * INK_SHARE ? 1 : 0));
}

function eachCell(box: Box, columns: number, rows: number, visit: (index: number) => void): void {
  const right = Math.min(columns, Math.ceil(box.x1));
  const bottom = Math.min(rows, Math.ceil(box.y1));
  for (let y = Math.max(0, Math.floor(box.y0)); y < bottom; y += 1) {
    for (let x = Math.max(0, Math.floor(box.x0)); x < right; x += 1) visit(y * columns + x);
  }
}

/** Las manchas que quedan cerca unas de otras, con su caja y cuánta tinta tienen. */
function blots(
  ink: Uint8Array,
  columns: number,
  rows: number,
): Array<{ readonly box: Box; readonly ink: number }> {
  const reach = Math.floor(JOIN);
  const seen = new Uint8Array(ink.length);
  const out: Array<{ box: Box; ink: number }> = [];
  for (let start = 0; start < ink.length; start += 1) {
    if (ink[start] !== 1 || seen[start] === 1) continue;
    seen[start] = 1;
    const queue = [start];
    let x0 = columns;
    let y0 = rows;
    let x1 = 0;
    let y1 = 0;
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      const x = at % columns;
      const y = Math.floor(at / columns);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + 1);
      y1 = Math.max(y1, y + 1);
      const around = { x0: x - reach, y0: y - reach, x1: x + reach + 1, y1: y + reach + 1 };
      eachCell(around, columns, rows, (next) => {
        if (ink[next] !== 1 || seen[next] === 1) return;
        seen[next] = 1;
        queue.push(next);
      });
    }
    let count = 0;
    eachCell({ x0, y0, x1, y1 }, columns, rows, (cell) => {
      count += ink[cell] ?? 0;
    });
    out.push({ box: { x0, y0, x1, y1 }, ink: count });
  }
  return out;
}

export interface ScanPictures {
  readonly areas: ReadonlyArray<BoundingBox>;
  /** Las palabras que siguen como texto. */
  readonly words: ReadonlyArray<Word>;
  /** Las que se leyeron bien: no salen en los recortes. */
  readonly sure: ReadonlySet<Word>;
}

/** Las zonas de la foto que no son texto, en puntos de la página. */
export function findScanPictures(
  pixels: DecodedPixels,
  scan: BoundingBox,
  page: { readonly width: number; readonly height: number },
  words: ReadonlyArray<Word>,
): ScanPictures {
  const columns = Math.max(1, Math.round(scan.width));
  const rows = Math.max(1, Math.round(scan.height));
  const sure = sureWords(words);
  const least = bodyOf(sure) * MIN_BODIES;
  const ink = inkCells(pixels, columns, rows);
  for (const { bbox } of sure) {
    const { x0, y0, x1, y1 } = boxOf(bbox, WORD_MARGIN);
    const moved = { x0: x0 - scan.x, y0: y0 - scan.y, x1: x1 - scan.x, y1: y1 - scan.y };
    eachCell(moved, columns, rows, (cell) => {
      ink[cell] = 0;
    });
  }
  const areas = blots(ink, columns, rows).flatMap(({ box, ink: count }): BoundingBox[] => {
    const width = box.x1 - box.x0;
    const height = box.y1 - box.y0;
    if (count < MIN_INK || width < least || height < least) return [];
    if (width * height > SCAN_COVERAGE * page.width * page.height) return [];
    const atEdge = box.x0 <= 1 || box.y0 <= 1 || box.x1 >= columns - 1 || box.y1 >= rows - 1;
    if (atEdge && Math.max(width, height) > STRIP * Math.min(width, height)) return [];
    const area = { x: box.x0 + scan.x, y: box.y0 + scan.y, width, height };
    const inside = [...sure].filter((word) => holds(boxOf(area), word)).length;
    return inside >= FRAME_WORDS ? [] : [area];
  });
  const kept = words.filter(
    (word) => sure.has(word) || !areas.some((area) => holds(boxOf(area, 1), word)),
  );
  return { areas, words: kept, sure };
}

/** La foto de la hoja: la imagen o el dibujo que la cubre casi entera. */
function scanOf({
  layout,
  drawingImages,
}: LayoutPage): { readonly bbox: BoundingBox; readonly image: EncodedPageImage } | undefined {
  const drawings = layout.drawings.flatMap((bbox, i) => {
    const image = drawingImages[i];
    return image === undefined ? [] : [{ bbox, image }];
  });
  const least = SCAN_COVERAGE * layout.width * layout.height;
  return [...layout.images, ...drawings].find(({ bbox }) => bbox.width * bbox.height >= least);
}

/** La página con sus escudos, sellos y firmas como imágenes, y sin las letras que el OCR vio ahí. */
export async function withScanPictures(page: LayoutPage): Promise<LayoutPage> {
  const scan = page.ocrWords === undefined ? undefined : scanOf(page);
  if (scan === undefined || page.ocrWords === undefined) return page;
  const { bbox, image } = scan;
  try {
    const pixels = await decodeNative(image.bytes, image.format);
    const found = findScanPictures(pixels, bbox, page.layout, page.ocrWords);
    if (found.areas.length === 0) return page;
    const scaleX = pixels.width / bbox.width;
    const scaleY = pixels.height / bbox.height;
    const toPixels = (area: BoundingBox, margin: number): BoundingBox => ({
      x: (area.x - margin - bbox.x) * scaleX,
      y: (area.y - margin - bbox.y) * scaleY,
      width: (area.width + 2 * margin) * scaleX,
      height: (area.height + 2 * margin) * scaleY,
    });
    const covered = [...found.sure].map((word) => toPixels(word.bbox, WORD_MARGIN));
    const pictures = await Promise.all(
      found.areas.map(async (area) => ({
        bbox: area,
        image: await cropNative(pixels, toPixels(area, 0), covered),
      })),
    );
    return {
      ...page,
      ocrWords: found.words,
      layout: { ...page.layout, images: [...page.layout.images, ...pictures] },
    };
  } catch {
    // Sin la foto, la página sale con el texto que leyó el OCR.
    return page;
  }
}
