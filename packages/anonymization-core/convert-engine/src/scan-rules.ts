/**
 * Las líneas de una hoja escaneada (`core/Convert_Engine.md` §6.10): con ellas
 * se arman sus tablas, como con los trazos de un PDF.
 */

import type { BoundingBox, LayoutRule, Word } from "@anonly/shared";

import type { DecodedPixels } from "./decode-native.js";

const MAX_SCALE = 3; // píxeles por punto: con más no se ve mejor una línea
const TILE = 24; // pt: el papel no tiene el mismo tono en toda la hoja
const INK_CONTRAST = 45; // de 255, contra el papel de esa zona
const PAPER_RANK = 0.8;
const MAX_THICKNESS = 2.8; // pt
const STEP = 2; // pt entre una muestra y la siguiente
const MAX_SLOPE = 0.07;
const WANDER = 0.7; // pt que puede moverse una línea entre dos muestras
const MAX_GAP = 4; // pt sin tinta
const MIN_HORIZONTAL = 20;
const MIN_VERTICAL = 9;
const COVERAGE = 0.88;
const ALONE = 40; // pt: una más corta, si no toca a otra, es una letra o una firma
const EDGE = 4; // pt del borde de la foto: es la sombra del escáner
const TOUCH = 2; // pt que se estira cada punta: en el papel no siempre se tocan
const IN_WORD = 0.5; // del largo de una línea: con más adentro de palabras, son sus letras
const COLOR = "#000000";

/** Dónde hay tinta. `cells[y * width + x]`. */
interface Sheet {
  readonly cells: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly scale: number; // celdas por punto
}

/** El tono del papel en cada zona: el más claro que se repite. */
function paperTones(tones: Uint8Array, width: number, height: number, tile: number) {
  const columns = Math.ceil(width / tile);
  const rows = Math.ceil(height / tile);
  const paper = new Uint8Array(columns * rows);
  const histogram = new Uint32Array(256);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      histogram.fill(0);
      let total = 0;
      for (let y = row * tile; y < Math.min(height, (row + 1) * tile); y += 1) {
        for (let x = column * tile; x < Math.min(width, (column + 1) * tile); x += 1) {
          const tone = tones[y * width + x] ?? 255;
          histogram[tone] = (histogram[tone] ?? 0) + 1;
          total += 1;
        }
      }
      let left = total * PAPER_RANK;
      let tone = 0;
      while (tone < 255 && (left -= histogram[tone] ?? 0) > 0) tone += 1;
      paper[row * columns + column] = tone;
    }
  }
  return (x: number, y: number): number =>
    paper[Math.floor(y / tile) * columns + Math.floor(x / tile)] ?? 255;
}

export function readSheet({ width, height, rgba }: DecodedPixels, bbox: BoundingBox): Sheet {
  const native = Math.min(width / bbox.width, height / bbox.height);
  const scale = Math.min(MAX_SCALE, native);
  const w = Math.max(1, Math.round(bbox.width * scale));
  const h = Math.max(1, Math.round(bbox.height * scale));
  const tones = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y * h) / height)) * w;
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const tone = Math.min(rgba[at] ?? 255, rgba[at + 1] ?? 255, rgba[at + 2] ?? 255);
      const cell = row + Math.min(w - 1, Math.floor((x * w) / width));
      if (tone < (tones[cell] ?? 255)) tones[cell] = tone;
    }
  }
  const paper = paperTones(tones, w, h, Math.max(1, Math.round(TILE * scale)));
  const cells = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const cell = y * w + x;
      cells[cell] = (tones[cell] ?? 255) < paper(x, y) - INK_CONTRAST ? 1 : 0;
    }
  }
  return { cells, width: w, height: h, scale };
}

const turned = ({ cells, width, height, scale }: Sheet): Sheet => {
  const out = new Uint8Array(cells.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) out[x * height + y] = cells[y * width + x] ?? 0;
  }
  return { cells: out, width: height, height: width, scale };
};

interface Trace {
  readonly from: number;
  to: number;
  at: number;
  readonly points: Array<readonly [x: number, y: number]>;
}

interface Line {
  readonly from: number; // en celdas
  readonly to: number;
  readonly middle: number; // la altura en el medio
  readonly thickness: number;
}

/** Las tiras finas de tinta en una columna: su centro. */
function thinRuns(sheet: Sheet, x: number, thickest: number): number[] {
  const out: number[] = [];
  let start = -1;
  for (let y = 0; y <= sheet.height; y += 1) {
    const ink = y < sheet.height && sheet.cells[y * sheet.width + x] === 1;
    if (ink && start < 0) start = y;
    if (!ink && start >= 0) {
      if (y - start <= thickest) out.push((start + y - 1) / 2);
      start = -1;
    }
  }
  return out;
}

/** La recta que pasa por los puntos, si la tinta la sigue casi sin cortes. */
function lineOf(trace: Trace, sheet: Sheet, shortest: number): Line | undefined {
  const { points, from, to } = trace;
  if (to - from < shortest) return undefined;
  const mx = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const my = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  let rise = 0;
  let run = 0;
  for (const [x, y] of points) {
    rise += (x - mx) * (y - my);
    run += (x - mx) ** 2;
  }
  const slope = run > 0 ? rise / run : 0;
  if (Math.abs(slope) > MAX_SLOPE) return undefined;
  const { cells, width, height, scale } = sheet;
  const reach = Math.max(1, Math.round(WANDER * scale));
  let covered = 0;
  let ink = 0;
  for (let x = from; x <= to; x += 1) {
    const y = Math.round(my + slope * (x - mx));
    let found = 0;
    for (let dy = -reach; dy <= reach; dy += 1) {
      if (y + dy >= 0 && y + dy < height && cells[(y + dy) * width + x] === 1) found += 1;
    }
    if (found > 0) covered += 1;
    ink += found;
  }
  if (covered < COVERAGE * (to - from + 1)) return undefined;
  return {
    from,
    to,
    middle: my + slope * ((from + to) / 2 - mx),
    thickness: ink / Math.max(1, covered),
  };
}

/** Las líneas de izquierda a derecha. */
function linesOf(sheet: Sheet, shortest: number): Line[] {
  const { width, scale } = sheet;
  const step = Math.max(1, Math.round(STEP * scale));
  const gap = Math.round(MAX_GAP * scale);
  const thickest = Math.max(2, MAX_THICKNESS * scale);
  const out: Line[] = [];
  let open: Trace[] = [];
  const close = (trace: Trace): void => {
    const line = lineOf(trace, sheet, shortest * scale);
    if (line) out.push(line);
  };
  for (let x = 0; x < width; x += step) {
    const taken = new Set<Trace>();
    for (const y of thinRuns(sheet, x, thickest)) {
      let best: Trace | undefined;
      for (const trace of open) {
        const limit = WANDER * scale + MAX_SLOPE * (x - trace.to);
        if (taken.has(trace) || Math.abs(trace.at - y) > limit) continue;
        if (!best || Math.abs(trace.at - y) < Math.abs(best.at - y)) best = trace;
      }
      if (best) {
        best.to = x;
        best.at = y;
        best.points.push([x, y]);
        taken.add(best);
      } else {
        const trace: Trace = { from: x, to: x, at: y, points: [[x, y]] };
        open.push(trace);
        taken.add(trace);
      }
    }
    open = open.filter((trace) => {
      if (x - trace.to <= gap) return true;
      close(trace);
      return false;
    });
  }
  for (const trace of open) close(trace);
  return out;
}

/** Cuánto de una línea pasa por alguna palabra. El borde de abajo no cuenta: es un subrayado. */
function insideWords(rule: LayoutRule, words: ReadonlyArray<Word>): number {
  const horizontal = rule.y1 === rule.y2;
  let inside = 0;
  for (const { bbox } of words) {
    const [at, from, to] = horizontal
      ? [rule.y1, bbox.y, bbox.y + bbox.height]
      : [rule.x1, bbox.x, bbox.x + bbox.width];
    const edge = (to - from) * 0.12;
    if (at < (horizontal ? from - edge : from + edge) || at > to - edge) continue;
    const [a, b, c, d] = horizontal
      ? [rule.x1, rule.x2, bbox.x, bbox.x + bbox.width]
      : [rule.y1, rule.y2, bbox.y, bbox.y + bbox.height];
    inside += Math.max(0, Math.min(b, d) - Math.max(a, c));
  }
  return inside / Math.max(1, horizontal ? rule.x2 - rule.x1 : rule.y2 - rule.y1);
}

/** Las líneas de la foto, en puntos de la página. Una torcida va por su altura en el medio. */
export function findScanRules(
  pixels: DecodedPixels,
  bbox: BoundingBox,
  words: ReadonlyArray<Word>,
): LayoutRule[] {
  const sheet = readSheet(pixels, bbox);
  const { scale } = sheet;
  const written = words.filter(({ text }) => /[\p{L}\p{N}]{2}/u.test(text));
  const outside = (rule: LayoutRule): boolean => {
    const [at, from, to] =
      rule.y1 === rule.y2
        ? [rule.y1, bbox.y, bbox.y + bbox.height]
        : [rule.x1, bbox.x, bbox.x + bbox.width];
    return at - from > EDGE && to - at > EDGE && insideWords(rule, written) < IN_WORD;
  };
  const across = linesOf(sheet, MIN_HORIZONTAL)
    .map(({ from, to, middle, thickness }) => ({
      x1: bbox.x + from / scale - TOUCH,
      x2: bbox.x + to / scale + TOUCH,
      y1: bbox.y + middle / scale,
      y2: bbox.y + middle / scale,
      width: thickness / scale,
      color: COLOR,
    }))
    .filter(outside);
  const down = linesOf(turned(sheet), MIN_VERTICAL)
    .map(({ from, to, middle, thickness }) => ({
      x1: bbox.x + middle / scale,
      x2: bbox.x + middle / scale,
      y1: bbox.y + from / scale - TOUCH,
      y2: bbox.y + to / scale + TOUCH,
      width: thickness / scale,
      color: COLOR,
    }))
    .filter(outside);
  const crosses = (h: LayoutRule, v: LayoutRule): boolean =>
    v.x1 >= h.x1 - TOUCH && v.x1 <= h.x2 + TOUCH && h.y1 >= v.y1 - TOUCH && h.y1 <= v.y2 + TOUCH;
  return [
    ...across.filter((h) => h.x2 - h.x1 >= ALONE || down.some((v) => crosses(h, v))),
    ...down.filter((v) => v.y2 - v.y1 >= ALONE || across.some((h) => crosses(h, v))),
  ];
}
