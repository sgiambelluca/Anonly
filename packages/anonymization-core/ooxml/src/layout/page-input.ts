/**
 * De un `LayoutPage` a lo que leen los pasos siguientes: las palabras del OCR
 * en lugar de la foto (§6.9.1, paso 1) y la página acostada derecha (paso 2).
 */

import type { BoundingBox, EncodedPageImage, LayoutPage, LayoutRun, Word } from "@anonly/shared";

import { fillLeaders } from "./leaders.js";
import type { PlacedImage, Span, TextStyle } from "./model.js";
import { readScan } from "./scan.js";
import { cleanText, hexColor } from "./util.js";

/** Dónde está en la página como se ve: enderezar o girar la hoja no lo cambia. */
export interface ItemSource {
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  readonly angle: number;
  readonly confidence?: number; // solo con OCR
}

export interface Item {
  readonly text: string;
  readonly x0: number;
  readonly x1: number;
  readonly top: number;
  readonly bottom: number;
  readonly baseline: number;
  readonly angle: number; // 0 es horizontal
  readonly style: TextStyle;
  readonly url?: string;
  readonly measured?: true; // leído con OCR: su lugar es aproximado
  readonly source?: ItemSource;
}

export interface Segment {
  readonly pos: number; // y de un trazo horizontal, x de uno vertical
  readonly from: number;
  readonly to: number;
  readonly horizontal: boolean;
  readonly color: string;
  readonly real: boolean; // false: es el borde de un relleno, no un trazo
  readonly width: number;
}

export interface Fill {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly color: string;
}

export interface PageInput {
  readonly width: number;
  readonly height: number;
  readonly items: ReadonlyArray<Item>;
  readonly segments: ReadonlyArray<Segment>;
  readonly fills: ReadonlyArray<Fill>;
  readonly images: ReadonlyArray<PlacedImage>;
  readonly inImage?: Span;
  readonly inImageSource?: ReadonlyArray<Item>;
  readonly scanned: boolean; // el texto es el del OCR
}

const MIN_OCR_WORDS = 3;
const SCAN_COVERAGE = 0.6;
const BASELINE_OF_HEIGHT = 0.8;

/** A4, para una página sin tamaño. */
const DEFAULT_SIZE = { width: 595, height: 842 };

const finite = (...values: ReadonlyArray<number>): boolean => values.every(Number.isFinite);
const finiteBox = ({ x, y, width, height }: BoundingBox): boolean => finite(x, y, width, height);
const or = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);

/** Un texto no se descarta: la medida que no es un número toma una que sirva. */
function measuredRun(run: LayoutRun): LayoutRun {
  const { bbox } = run;
  if (finiteBox(bbox) && finite(run.baseline, run.angle, run.fontSize)) return run;
  const size = or(run.fontSize, 10);
  const height = or(bbox.height, size);
  const y = or(bbox.y, or(run.baseline, height) - height * BASELINE_OF_HEIGHT);
  return {
    ...run,
    bbox: {
      ...bbox,
      x: or(bbox.x, 0),
      y,
      width: or(bbox.width, run.text.length * size * 0.5),
      height,
    },
    baseline: or(run.baseline, y + height * BASELINE_OF_HEIGHT),
    angle: or(run.angle, 0),
    fontSize: size,
  };
}

function measuredWord(word: Word): Word {
  const { bbox } = word;
  if (finiteBox(bbox)) return word;
  const height = or(bbox.height, 10);
  const width = or(bbox.width, word.text.length * height * 0.5);
  return { ...word, bbox: { ...bbox, x: or(bbox.x, 0), y: or(bbox.y, 0), width, height } };
}

/** Sin `NaN` ni infinitos (§6.9.6): lo demás que los traiga se descarta. */
function measured(page: LayoutPage): LayoutPage {
  const { layout } = page;
  const sized = finite(layout.width, layout.height) && layout.width > 0 && layout.height > 0;
  // Cada dibujo va con su imagen: se descartan juntos.
  const drawn = layout.drawings.map(finiteBox);
  return {
    ...page,
    layout: {
      ...layout,
      ...(sized ? {} : DEFAULT_SIZE),
      runs: layout.runs.map(measuredRun),
      rules: layout.rules.filter((r) => finite(r.x1, r.y1, r.x2, r.y2, r.width)),
      fills: layout.fills.filter((f) => finiteBox(f.bbox)),
      images: layout.images.filter((i) => finiteBox(i.bbox)),
      drawings: layout.drawings.filter(finiteBox),
      links: layout.links.filter((l) => finiteBox(l.bbox)),
    },
    drawingImages: page.drawingImages.filter((_, i) => drawn[i] !== false),
    ...(page.ocrWords === undefined ? {} : { ocrWords: page.ocrWords.map(measuredWord) }),
  };
}

function normalizeAngle(angle: number): number {
  const out = ((angle % 360) + 360) % 360;
  return out > 357 || out < 3 ? 0 : out;
}

function itemFromRun(run: LayoutRun): Item {
  const { x, y, width, height } = run.bbox;
  return {
    text: cleanText(run.text),
    x0: x,
    x1: x + width,
    top: y,
    bottom: y + height,
    baseline: run.baseline,
    angle: normalizeAngle(run.angle),
    source: { pageIndex: 0, bbox: run.bbox, angle: normalizeAngle(run.angle) },
    style: {
      fontName: cleanText(run.fontName),
      fontFamily: run.fontFamily,
      size: run.fontSize > 0 ? run.fontSize : 10,
      bold: run.bold,
      italic: run.italic,
      underline: false,
      color: hexColor(run.color),
      stretch: 1,
    },
  };
}

function placed(bbox: BoundingBox, image: EncodedPageImage): PlacedImage {
  return { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height, rotation: 0, image };
}

function ruleSegments(page: LayoutPage): Segment[] {
  const out: Segment[] = page.layout.rules.map((rule) => {
    const horizontal = Math.abs(rule.y2 - rule.y1) <= Math.abs(rule.x2 - rule.x1);
    const [a, b] = horizontal ? [rule.x1, rule.x2] : [rule.y1, rule.y2];
    return {
      pos: horizontal ? rule.y1 : rule.x1,
      from: Math.min(a, b),
      to: Math.max(a, b),
      horizontal,
      color: hexColor(rule.color),
      real: true,
      width: rule.width,
    };
  });
  const { width, height } = page.layout;
  for (const { bbox, color } of page.layout.fills) {
    // El fondo de toda la hoja no es una celda.
    if (bbox.width * bbox.height > 0.9 * width * height) continue;
    const edge = (pos: number, from: number, to: number, horizontal: boolean): Segment => ({
      pos,
      from,
      to,
      horizontal,
      color: hexColor(color),
      real: false,
      width: 0,
    });
    const right = bbox.x + bbox.width;
    const bottom = bbox.y + bbox.height;
    out.push(edge(bbox.y, bbox.x, right, true), edge(bottom, bbox.x, right, true));
    out.push(edge(bbox.x, bbox.y, bottom, false), edge(right, bbox.y, bottom, false));
  }
  return out;
}

/** Marca con su dirección los textos cuyo centro cae en un vínculo. */
function withLinks(items: ReadonlyArray<Item>, links: LayoutPage["layout"]["links"]): Item[] {
  const BAND = 20;
  const bands = new Map<number, Array<LayoutPage["layout"]["links"][number]>>();
  for (const link of links) {
    const last = Math.floor((link.bbox.y + link.bbox.height) / BAND);
    for (let band = Math.floor(link.bbox.y / BAND); band <= last; band += 1) {
      const list = bands.get(band);
      if (list) list.push(link);
      else bands.set(band, [link]);
    }
  }
  return items.map((item) => {
    const x = (item.x0 + item.x1) / 2;
    const y = (item.top + item.bottom) / 2;
    const link = bands
      .get(Math.floor(y / BAND))
      ?.find(
        ({ bbox }) =>
          x >= bbox.x && x <= bbox.x + bbox.width && y >= bbox.y && y <= bbox.y + bbox.height,
      );
    return link ? { ...item, url: cleanText(link.url) } : item;
  });
}

/** Las pocas palabras del OCR que no reemplazan a la imagen, sin las que ya están en `runs`. */
function wordsInImage(
  words: ReadonlyArray<Word>,
  page: LayoutPage["layout"],
): { readonly span: Span; readonly items: ReadonlyArray<Item> } | null {
  // Entre espacios, para comparar palabras enteras: «20» no está en «2021».
  const spaced = (text: string): string => ` ${text.trim().split(/\s+/).join(" ")} `;
  const known = spaced(page.runs.map((run) => cleanText(run.text)).join(" "));
  const items = onPage(readScan(words, page).items, page.pageIndex).filter(
    (item) => !known.includes(spaced(item.text)),
  );
  const [first] = items;
  if (first === undefined) return null;
  const text = items.map((item) => item.text.trim()).join(" ");
  return { span: { text, style: first.style }, items };
}

function onPage(items: ReadonlyArray<Item>, pageIndex: number): Item[] {
  return items.map((item) =>
    item.source ? { ...item, source: { ...item.source, pageIndex } } : item,
  );
}

export function readPageInput(source: LayoutPage): PageInput {
  const page = measured(source);
  const { layout } = page;
  const words = page.ocrWords?.filter((w) => cleanText(w.text).trim().length > 0);
  const useOcr = words !== undefined && words.length >= MIN_OCR_WORDS;
  const scan = useOcr ? readScan(words, layout) : undefined;
  const raw = onPage(scan?.items ?? layout.runs.map(itemFromRun), layout.pageIndex);
  const inImage = useOcr || !words ? null : wordsInImage(words, layout);
  const area = layout.width * layout.height;
  /** La foto de una hoja que ya se leyó con OCR. */
  const isScan = (bbox: BoundingBox): boolean =>
    useOcr && bbox.width * bbox.height >= SCAN_COVERAGE * area;
  const place = (bbox: BoundingBox, image: EncodedPageImage): PlacedImage =>
    placed(scan?.straighten(bbox) ?? bbox, image);
  const images = layout.images.filter((i) => !isScan(i.bbox)).map((i) => place(i.bbox, i.image));
  layout.drawings.forEach((bbox, i) => {
    const image = page.drawingImages[i];
    if (image && !isScan(bbox)) images.push(place(bbox, image));
  });
  const input: PageInput = {
    width: layout.width,
    height: layout.height,
    items: withLinks(fillLeaders(raw.filter((item) => item.text.trim().length > 0)), layout.links),
    segments: ruleSegments(page).map((s) => scan?.straightenRule(s) ?? s),
    fills: layout.fills.map(({ bbox, color }) => ({
      x0: bbox.x,
      x1: bbox.x + bbox.width,
      y0: bbox.y,
      y1: bbox.y + bbox.height,
      color: hexColor(color),
    })),
    images,
    scanned: useOcr,
    ...(inImage === null ? {} : { inImage: inImage.span, inImageSource: inImage.items }),
  };
  const turn = sidewaysAngle(input);
  return turn === 0 ? input : turnPage(input, turn);
}

const SIDE_MARGIN = 0.15;

/**
 * El ángulo recto que comparte más de la mitad de los caracteres, o 0. No cuenta
 * lo que va de costado en los márgenes: es el sello de una firma digital, que
 * puede tener más letras que una carátula.
 */
function sidewaysAngle({ items, width }: PageInput): 0 | 90 | 180 | 270 {
  const count = { 90: 0, 180: 0, 270: 0 };
  let total = 0;
  for (const item of items) {
    total += item.text.length;
    const center = (item.x0 + item.x1) / 2 / width;
    const inMargin = center < SIDE_MARGIN || center > 1 - SIDE_MARGIN;
    for (const angle of [90, 180, 270] as const) {
      if (Math.abs(item.angle - angle) >= 3 || (inMargin && angle !== 180)) continue;
      count[angle] += item.text.length;
    }
  }
  return ([90, 180, 270] as const).find((angle) => count[angle] * 2 > total) ?? 0;
}

interface Box {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

/** Gira el marco en contra del texto, para que se lea derecho. */
function turnPage(page: PageInput, angle: 90 | 180 | 270): PageInput {
  const { width: w, height: h } = page;
  const point = (x: number, y: number): readonly [number, number] => {
    if (angle === 90) return [y, w - x];
    if (angle === 270) return [h - y, x];
    return [w - x, h - y];
  };
  const box = (b: Box): Box => {
    const [ax, ay] = point(b.x0, b.y0);
    const [bx, by] = point(b.x1, b.y1);
    return {
      x0: Math.min(ax, bx),
      x1: Math.max(ax, bx),
      y0: Math.min(ay, by),
      y1: Math.max(ay, by),
    };
  };
  return {
    ...page,
    width: angle === 180 ? w : h,
    height: angle === 180 ? h : w,
    items: page.items.map((item) => {
      const b = box({ x0: item.x0, x1: item.x1, y0: item.top, y1: item.bottom });
      return {
        ...item,
        x0: b.x0,
        x1: b.x1,
        top: b.y0,
        bottom: b.y1,
        baseline: b.y0 + (b.y1 - b.y0) * BASELINE_OF_HEIGHT,
        angle: normalizeAngle(item.angle - angle),
      };
    }),
    segments: page.segments.map((s) => {
      const b = box(
        s.horizontal
          ? { x0: s.from, x1: s.to, y0: s.pos, y1: s.pos }
          : { x0: s.pos, x1: s.pos, y0: s.from, y1: s.to },
      );
      const horizontal = angle === 180 ? s.horizontal : !s.horizontal;
      return horizontal
        ? { ...s, horizontal, pos: b.y0, from: b.x0, to: b.x1 }
        : { ...s, horizontal, pos: b.x0, from: b.y0, to: b.y1 };
    }),
    fills: page.fills.map((f) => ({ ...box(f), color: f.color })),
    images: page.images.map((image) => {
      const b = box({
        x0: image.x,
        x1: image.x + image.width,
        y0: image.y,
        y1: image.y + image.height,
      });
      return {
        x: b.x0,
        y: b.y0,
        width: b.x1 - b.x0,
        height: b.y1 - b.y0,
        rotation: (360 - angle) % 360,
        image: image.image,
      };
    }),
  };
}
