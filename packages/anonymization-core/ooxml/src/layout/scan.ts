/** Las palabras del OCR, puestas en renglones derechos y con su cuerpo (§6.9.1, paso 1). */

import type { BoundingBox, Word } from "@anonly/shared";

import { naturalWidth } from "./fonts.js";
import type { TextStyle } from "./model.js";
import type { Item, ItemSource, Segment } from "./page-input.js";
import { cleanText, median } from "./util.js";

const MAX_SLOPE = 0.06; // unos 3,5 grados
const SLOPE_STEP = 0.001;
const MIN_WORDS_TO_STRAIGHTEN = 20;

// Partes del cuerpo que ocupa la tinta, en Arial.
const TALL = 0.72; // mayúsculas, números y letras con palo
const SHORT = 0.52; // a, c, e, m…
const TAIL = 0.21; // lo que baja de la línea: g, p, q…
const HAS_TALL = /[A-Z0-9bdfhklißÀ-Þ()[\]{}|/\\!?%&$#@]|[^ -\u024f]/u;
const HAS_ACCENT = /[tj\u00df-\u00ff]/u;
const HAS_TAIL = /[gjpqyçQ()[\]{}|,;]/u;

const SPECK_HEIGHT = 0.2; // del alto de una palabra
const UNSURE = 0.6;
const EDGE = 0.01; // del lado de la hoja
const WIDEST = 1.35; // un cuerpo no puede ser tanto más grande que el que da el ancho
const SAME_SIZE = 0.2; // un renglón que difiere menos lleva el cuerpo de la página

const STYLE: TextStyle = {
  fontName: "Arial",
  fontFamily: "sans",
  size: 1,
  bold: false,
  italic: false,
  underline: false,
  color: "000000",
  stretch: 1,
};

/** Una palabra con su caja ya enderezada. */
interface Placed {
  readonly text: string;
  readonly x0: number;
  readonly x1: number;
  readonly top: number;
  readonly bottom: number;
  readonly baseline: number;
  readonly size: number;
  readonly source: ItemSource;
}

/** Cuánto baja la hoja por cada punto hacia la derecha: la que más junta los pies de las palabras. */
function slopeOf(words: ReadonlyArray<Word>): number {
  if (words.length < MIN_WORDS_TO_STRAIGHTEN) return 0;
  let best = 0;
  let bestScore = -1;
  const steps = Math.round(MAX_SLOPE / SLOPE_STEP);
  for (let step = -steps; step <= steps; step += 1) {
    const slope = step * SLOPE_STEP;
    const feet = new Map<number, number>();
    for (const { bbox, text } of words) {
      const foot = bbox.y + bbox.height - slope * (bbox.x + bbox.width / 2);
      const at = Math.floor(foot);
      // Repartido entre dos franjas, para que el borde de una no parta un renglón.
      const share = foot - at;
      feet.set(at, (feet.get(at) ?? 0) + text.length * (1 - share));
      feet.set(at + 1, (feet.get(at + 1) ?? 0) + text.length * share);
    }
    let score = 0;
    for (const value of feet.values()) score += value * value;
    // A igual puntaje, la menos inclinada.
    if (score > bestScore || (score === bestScore && Math.abs(slope) < Math.abs(best))) {
      best = slope;
      bestScore = score;
    }
  }
  return best;
}

/** El cuerpo de una palabra según las letras que tiene, y dónde apoya. */
function place(word: Word, slope: number): Placed {
  const text = cleanText(word.text);
  const { x, y, width, height } = word.bbox;
  const above = HAS_TALL.test(text) ? TALL : HAS_ACCENT.test(text) ? (TALL + SHORT) / 2 : SHORT;
  const below = HAS_TAIL.test(text) ? TAIL : 0;
  const drop = slope * (x + width / 2);
  // En una hoja torcida, la caja de una palabra larga es más alta que sus letras.
  const ink = Math.max(1, height - Math.abs(slope) * width);
  // La caja puede traer un pedazo del renglón vecino; el ancho lo delata.
  const byWidth = text.length < 3 ? undefined : width / (naturalWidth(text, STYLE) ?? 1);
  const byHeight = ink / (above + below);
  const size = byWidth !== undefined && byHeight > byWidth * WIDEST ? byWidth : byHeight;
  const middle = y + height / 2 - drop;
  const bottom = middle + ink / 2;
  const left = x + slope * (y + height / 2);
  return {
    text,
    x0: left,
    x1: left + width,
    top: middle - ink / 2,
    bottom,
    baseline: bottom - below * size,
    size,
    source: sourceOf(word),
  };
}

const sourceOf = ({ bbox, confidence }: Word): ItemSource => ({
  pageIndex: 0,
  bbox,
  angle: bbox.rotation ?? 0,
  confidence,
});

/** Las palabras que apoyan en la misma línea. */
function linesOf(words: ReadonlyArray<Placed>, usual: number): Placed[][] {
  const groups: Array<{ readonly words: Placed[]; baseline: number }> = [];
  for (const word of [...words].sort((a, b) => a.baseline - b.baseline)) {
    const limit = 0.35 * Math.max(usual, Math.min(word.size, usual * 2));
    const last = groups[groups.length - 1];
    if (last && word.baseline - last.baseline <= limit) {
      last.words.push(word);
      last.baseline = median(last.words.map((w) => w.baseline));
    } else groups.push({ words: [word], baseline: word.baseline });
  }
  return groups.map((group) => group.words);
}

/** El cuerpo que más letras tienen: el de una palabra corta es poco seguro. */
const usualSize = (words: ReadonlyArray<Placed>): number =>
  median(words.flatMap((w) => Array.from({ length: Math.min(w.text.length, 20) }, () => w.size)));

/** Lo que le falta a la inclinación: la pendiente que queda dentro de cada renglón. */
function restOfSlope(words: ReadonlyArray<Placed>): number {
  const usual = usualSize(words);
  const typical = words.filter((w) => Math.abs(w.size - usual) <= SAME_SIZE * usual);
  let rise = 0;
  let run = 0;
  for (const line of linesOf(typical, usual)) {
    const center = (w: Placed): number => (w.x0 + w.x1) / 2;
    const x = line.reduce((sum, w) => sum + center(w), 0) / line.length;
    const y = line.reduce((sum, w) => sum + w.baseline, 0) / line.length;
    for (const word of line) {
      rise += (center(word) - x) * (word.baseline - y);
      run += (center(word) - x) ** 2;
    }
  }
  return run > 0 ? rise / run : 0;
}

function item(word: Placed, size: number, baseline: number): Item {
  return {
    text: word.text,
    x0: word.x0,
    x1: word.x1,
    top: word.top,
    bottom: word.bottom,
    baseline,
    angle: 0,
    style: { ...STYLE, size: Math.max(1, Math.round(size * 2) / 2) },
    measured: true,
    source: word.source,
  };
}

function turnedItem(word: Word): Item {
  const { x, y, width, height, rotation = 0 } = word.bbox;
  const thickness = rotation % 180 === 0 ? height : width;
  const placed = {
    text: cleanText(word.text),
    x0: x,
    x1: x + width,
    top: y,
    bottom: y + height,
    baseline: y + height,
    size: thickness,
    source: sourceOf(word),
  };
  return { ...item(placed, thickness, y + height), angle: rotation };
}

export interface Scan {
  readonly items: ReadonlyArray<Item>;
  /** Lleva una imagen de la hoja al lugar que ocupa con la hoja derecha. */
  readonly straighten: (box: BoundingBox) => BoundingBox;
  readonly straightenRule: (rule: Segment) => Segment;
}

export function readScan(
  words: ReadonlyArray<Word>,
  sheet: { readonly width: number; readonly height: number },
): Scan {
  // Una mota o la sombra del borde, que el OCR leyó como letras.
  const atEdge = ({ x, y, width, height }: BoundingBox): boolean =>
    x < EDGE * sheet.width ||
    y < EDGE * sheet.height ||
    x + width > (1 - EDGE) * sheet.width ||
    y + height > (1 - EDGE) * sheet.height;
  const usualHeight = median(words.map((w) => Math.min(w.bbox.width, w.bbox.height)));
  const real = words.filter(
    ({ bbox, confidence }) =>
      confidence >= UNSURE ||
      (!atEdge(bbox) && Math.min(bbox.width, bbox.height) >= SPECK_HEIGHT * usualHeight),
  );
  const flat = real.filter((w) => (w.bbox.rotation ?? 0) === 0);
  const turned = real.filter((w) => (w.bbox.rotation ?? 0) !== 0);
  const near = slopeOf(flat);
  const slope =
    flat.length < MIN_WORDS_TO_STRAIGHTEN
      ? 0
      : near + restOfSlope(flat.map((word) => place(word, near)));
  const placed = flat.map((word) => place(word, slope));
  const usual = usualSize(placed);
  const out = linesOf(placed, usual).flatMap((line) => {
    const own = usualSize(line);
    const size = Math.abs(own - usual) <= SAME_SIZE * usual ? usual : own;
    const baseline = median(line.map((w) => w.baseline));
    // De izquierda a derecha: vienen por el pie de cada una, y una coma lo corre.
    return [...line].sort((a, b) => a.x0 - b.x0).map((word) => item(word, size, baseline));
  });
  return {
    items: [...out, ...turned.map(turnedItem)],
    straighten: (box) => ({
      ...box,
      x: box.x + slope * (box.y + box.height / 2),
      y: box.y - slope * (box.x + box.width / 2),
    }),
    straightenRule: (rule) => {
      const middle = (rule.from + rule.to) / 2;
      const sign = rule.horizontal ? -1 : 1;
      const along = -sign * slope * rule.pos;
      return {
        ...rule,
        pos: rule.pos + sign * slope * middle,
        from: rule.from + along,
        to: rule.to + along,
      };
    },
  };
}
