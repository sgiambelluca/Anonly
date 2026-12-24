/**
 * Lo que no es texto en la foto de una hoja escaneada (`core/Convert_Engine.md`
 * §6.10): el escudo, el sello, la firma. Sin esto se perderían con la foto.
 */

import type {
  BoundingBox,
  EncodedPageImage,
  LayoutFill,
  LayoutPage,
  LayoutRule,
  Word,
} from "@anonly/shared";

import { cropNative, decodeNative, lightenNative, type DecodedPixels } from "./decode-native.js";
import { findScanRules } from "./scan-rules.js";

const SCAN_COVERAGE = 0.6;
const SURE = 0.6;
const SURE_LETTERS = 3;
const WORD_MARGIN = 1.5; // pt alrededor de la caja de una palabra
const LIGHT = 150;
const INK_CONTRAST = 55; // de 255, contra el papel
const INK_SHARE = 0.25; // de los píxeles de una celda de 1 pt
const JOIN = 3.5; // pt
const MIN_BODIES = 1.5;
const MIN_INK = 20; // celdas
const FRAME_WORDS = 8;
const STRIP = 6; // cuántas veces más larga que ancha es una sombra
const DEFAULT_BODY = 10;
const PHOTO_WORDS = 10; // con menos palabras seguras que esto
const PHOTO_DARK = 0.25; // y más de esto sin ser papel, la hoja es una foto
const RULE_MARGIN = 1.5; // pt a cada lado de una línea
const SHADED = 0.75; // de su caja: es un fondo y no un dibujo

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

/** El canal más oscuro de un píxel: un sello es de color. */
const darkestAt = ({ rgba }: DecodedPixels, at: number): number =>
  Math.min(rgba[at] ?? 255, rgba[at + 1] ?? 255, rgba[at + 2] ?? 255);

/** Desde qué tono es tinta, y qué parte de la hoja lo es. El papel es el tono claro más repetido. */
function inkTone(pixels: DecodedPixels): { readonly limit: number; readonly dark: number } {
  const histogram = new Uint32Array(256);
  for (let at = 0; at < pixels.rgba.length; at += 4) {
    const value = darkestAt(pixels, at);
    histogram[value] = (histogram[value] ?? 0) + 1;
  }
  let paper = LIGHT;
  for (let tone = LIGHT; tone < 256; tone += 1) {
    if ((histogram[tone] ?? 0) > (histogram[paper] ?? 0)) paper = tone;
  }
  const limit = paper - INK_CONTRAST;
  const dark = histogram.subarray(0, limit).reduce((sum, count) => sum + count, 0);
  return { limit, dark: dark / Math.max(1, pixels.rgba.length / 4) };
}

/** Una foto: casi no tiene papel, y lo que el OCR leyó en ella son manchas. */
export function isPhoto(pixels: DecodedPixels, words: ReadonlyArray<Word>): boolean {
  const read = words.filter((w) => w.confidence >= SURE && lettersOf(w) >= SURE_LETTERS);
  return read.length < PHOTO_WORDS && inkTone(pixels).dark > PHOTO_DARK;
}

/** La confianza media que hace falta para rearmar una hoja; más alta en una planilla. */
const MIN_CONFIDENCE = 0.8;
const FORM_CONFIDENCE = 0.88;
const FORM_RULES = 50;

/**
 * Una hoja que el OCR leyó mal: letra borrosa, muy chica o a mano. Rearmada sería
 * texto equivocado, y una planilla quedaría en pedazos; como imagen se lee entera.
 */
export function isPoorlyRead(
  rules: ReadonlyArray<LayoutRule>,
  words: ReadonlyArray<Word>,
): boolean {
  const needed = rules.length < FORM_RULES ? MIN_CONFIDENCE : FORM_CONFIDENCE;
  let [letters, sum] = [0, 0];
  for (const word of words) {
    letters += lettersOf(word);
    sum += lettersOf(word) * word.confidence;
  }
  return sum < needed * letters;
}

/** Dónde hay tinta, en celdas de 1 pt. */
function inkCells(pixels: DecodedPixels, columns: number, rows: number): Uint8Array {
  const { width, height } = pixels;
  const { limit } = inkTone(pixels);
  const dark = new Uint16Array(columns * rows);
  const total = new Uint16Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / height)) * columns;
    for (let x = 0; x < width; x += 1) {
      const cell = row + Math.min(columns - 1, Math.floor((x * columns) / width));
      total[cell] = (total[cell] ?? 0) + 1;
      if (darkestAt(pixels, (y * width + x) * 4) < limit) dark[cell] = (dark[cell] ?? 0) + 1;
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

/** Una mota o una línea que el OCR leyó como un signo suelto, fuera de todo renglón. */
function isSpeck(word: Word, rules: ReadonlyArray<LayoutRule>): boolean {
  if (word.confidence < SURE && lettersOf(word) < SURE_LETTERS) return true;
  if (lettersOf(word) > 0) return false;
  const { x0, y0, x1, y1 } = boxOf(word.bbox, RULE_MARGIN);
  return rules.some((r) => r.x1 <= x1 && r.x2 >= x0 && r.y1 <= y1 && r.y2 >= y0);
}

/** El color de una zona pareja: el promedio de sus píxeles. */
function meanColor({ width, height, rgba }: DecodedPixels, scan: BoundingBox, area: BoundingBox) {
  const sum = [0, 0, 0];
  let count = 0;
  const [sx, sy] = [width / scan.width, height / scan.height];
  const [x0, y0] = [Math.floor((area.x - scan.x) * sx), Math.floor((area.y - scan.y) * sy)];
  for (let y = y0; y < Math.min(height, y0 + area.height * sy); y += 2) {
    for (let x = x0; x < Math.min(width, x0 + area.width * sx); x += 2) {
      for (let c = 0; c < 3; c += 1) sum[c] = (sum[c] ?? 0) + (rgba[(y * width + x) * 4 + c] ?? 0);
      count += 1;
    }
  }
  const hex = (v: number): string =>
    Math.round(v / Math.max(1, count))
      .toString(16)
      .padStart(2, "0");
  return `#${sum.map(hex).join("")}`;
}

export interface ScanPictures {
  readonly areas: ReadonlyArray<BoundingBox>;
  /** Las zonas parejas: el fondo de una celda. */
  readonly fills: ReadonlyArray<LayoutFill>;
  /** Las palabras que siguen como texto. */
  readonly words: ReadonlyArray<Word>;
  /** Las que se leyeron bien: no salen en los recortes. */
  readonly sure: ReadonlySet<Word>;
}

const touchesRule = (area: BoundingBox, rules: ReadonlyArray<LayoutRule>): boolean => {
  const { x0, y0, x1, y1 } = boxOf(area, RULE_MARGIN * 2);
  return rules.some((r) => r.x1 <= x1 && r.x2 >= x0 && r.y1 <= y1 && r.y2 >= y0);
};

/** Las zonas de la foto que no son texto, en puntos de la página. */
export function findScanPictures(
  pixels: DecodedPixels,
  scan: BoundingBox,
  page: { readonly width: number; readonly height: number },
  words: ReadonlyArray<Word>,
  rules: ReadonlyArray<LayoutRule> = [],
  // Sin imágenes en la salida no se saca ninguna palabra por zona: nada la mostraría.
  images = true,
): ScanPictures {
  const columns = Math.max(1, Math.round(scan.width));
  const rows = Math.max(1, Math.round(scan.height));
  const sure = sureWords(words);
  const least = bodyOf(sure) * MIN_BODIES;
  const ink = inkCells(pixels, columns, rows);
  const clear = ({ x0, y0, x1, y1 }: Box): void => {
    const moved = { x0: x0 - scan.x, y0: y0 - scan.y, x1: x1 - scan.x, y1: y1 - scan.y };
    eachCell(moved, columns, rows, (cell) => {
      ink[cell] = 0;
    });
  };
  for (const { bbox } of sure) clear(boxOf(bbox, WORD_MARGIN));
  // Las líneas de una tabla unirían en una sola mancha todo lo que tocan.
  for (const { x1, y1, x2, y2 } of rules) {
    clear(boxOf({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 }, RULE_MARGIN));
  }
  const fills: LayoutFill[] = [];
  const areas = blots(ink, columns, rows).flatMap(({ box, ink: count }): BoundingBox[] => {
    const width = box.x1 - box.x0;
    const height = box.y1 - box.y0;
    if (count < MIN_INK || width < least || height < least) return [];
    if (width * height > SCAN_COVERAGE * page.width * page.height) return [];
    const atEdge = box.x0 <= 1 || box.y0 <= 1 || box.x1 >= columns - 1 || box.y1 >= rows - 1;
    if (atEdge && Math.max(width, height) > STRIP * Math.min(width, height)) return [];
    const area = { x: box.x0 + scan.x, y: box.y0 + scan.y, width, height };
    const inside = [...sure].filter((word) => holds(boxOf(area), word)).length;
    // Con palabras adentro o al lado de una línea: un sello lleno no toca ninguna.
    if (count > SHADED * width * height && touchesRule(area, rules)) {
      fills.push({ bbox: area, color: meanColor(pixels, scan, area) });
      return [];
    }
    return inside >= FRAME_WORDS ? [] : [area];
  });
  const kept = words.filter(
    (word) =>
      sure.has(word) ||
      !(isSpeck(word, rules) || (images && areas.some((area) => holds(boxOf(area, 1), word)))),
  );
  return { areas, fills, words: kept, sure };
}

/** La página con sus fotos en JPEG. La foto de una hoja leída no va al Word: queda igual. */
export async function withLightDrawings(page: LayoutPage): Promise<LayoutPage> {
  const scan = page.ocrWords === undefined ? undefined : scanOf(page)?.image;
  const drawingImages: EncodedPageImage[] = [];
  for (const image of page.drawingImages) {
    drawingImages.push(image === scan ? image : await lightenNative(image));
  }
  return { ...page, drawingImages };
}

/** Las líneas que no son parte de un sello o de una firma. */
function outsideOf(
  rules: ReadonlyArray<LayoutRule>,
  areas: ReadonlyArray<BoundingBox>,
): LayoutRule[] {
  return rules.filter(({ x1, y1, x2, y2 }) => {
    const holdsPoint = (x: number, y: number) => (area: BoundingBox) =>
      x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height;
    return !areas.some((area) => holdsPoint(x1, y1)(area) && holdsPoint(x2, y2)(area));
  });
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

/**
 * La página con las líneas de sus tablas, con sus escudos, sellos y firmas como
 * imágenes, y sin las letras que el OCR vio ahí. Una foto queda como está.
 */
export async function withScanPictures(
  page: LayoutPage,
  // keepPoorlyRead: comparar quiere el texto aunque se haya leído mal.
  target: { readonly images: boolean; readonly keepPoorlyRead?: true },
): Promise<LayoutPage> {
  const scan = page.ocrWords === undefined ? undefined : scanOf(page);
  if (scan === undefined || page.ocrWords === undefined) return page;
  const { bbox, image } = scan;
  try {
    const pixels = await decodeNative(image.bytes, image.format);
    const { ocrWords, ...photo } = page;
    if (isPhoto(pixels, ocrWords)) return photo;
    const rules = findScanRules(pixels, bbox, ocrWords);
    // Solo el Word lleva imágenes: a los demás les sirve lo que se haya leído.
    if (target.images && !target.keepPoorlyRead && isPoorlyRead(rules, ocrWords)) {
      return { ...photo, unread: true };
    }
    const found = findScanPictures(pixels, bbox, page.layout, ocrWords, rules, target.images);
    const lined = {
      ...page,
      ocrWords: found.words,
      layout: {
        ...page.layout,
        rules: [...page.layout.rules, ...outsideOf(rules, found.areas)],
        fills: [...page.layout.fills, ...found.fills],
      },
    };
    if (!target.images || found.areas.length === 0) return lined;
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
      ...lined,
      layout: { ...lined.layout, images: [...page.layout.images, ...pictures] },
    };
  } catch {
    // Sin la foto, la página sale con el texto que leyó el OCR.
    return page;
  }
}
