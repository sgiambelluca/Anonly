/** La tipografía que lleva el Word y cuánto ocupa (§6.9.2). */

import type { Span, TextStyle } from "./model.js";
import type { Item, PageInput } from "./page-input.js";

const SYSTEM_FONTS = [
  "Aptos",
  "Arial",
  "Book Antiqua",
  "Bookman Old Style",
  "Calibri",
  "Cambria",
  "Candara",
  "Century Gothic",
  "Century Schoolbook",
  "Comic Sans MS",
  "Consolas",
  "Constantia",
  "Corbel",
  "Courier New",
  "Franklin Gothic",
  "Garamond",
  "Georgia",
  "Impact",
  "Lucida Console",
  "Lucida Sans Unicode",
  "Palatino Linotype",
  "Segoe UI",
  "Symbol",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
  "Wingdings",
];
const fontKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[\s_-]/g, "")
    .replace(/(psmt|mt|ps)$/, "");
const FONT_BY_KEY = new Map(SYSTEM_FONTS.map((name) => [fontKey(name), name]));
const FALLBACK = { sans: "Arial", serif: "Times New Roman", mono: "Courier New" } as const;

export function fontOf(style: TextStyle): string {
  return FONT_BY_KEY.get(fontKey(style.fontName)) ?? FALLBACK[style.fontFamily];
}

/** El ancho de cada carácter, del espacio a la tilde, en milésimas del cuerpo. */
const WIDTHS: Readonly<Record<string, readonly [normal: string, bold: string]>> = {
  Arial: [
    "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584",
    "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584",
  ],
  "Times New Roman": [
    "250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541",
    "250 333 555 500 500 1000 833 278 333 333 500 570 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 394 220 394 520",
  ],
};
const FIRST_CHAR = 32;
const COURIER_WIDTH = 600;
const OTHER_WIDTH = 550; // un signo que no está en la tabla

const tables = new Map<string, ReadonlyArray<number>>();

function widthTable(font: string, bold: boolean): ReadonlyArray<number> | undefined {
  const key = `${font}|${bold}`;
  const known = tables.get(key);
  if (known) return known;
  const widths = WIDTHS[font]?.[bold ? 1 : 0].split(" ").map(Number);
  if (widths) tables.set(key, widths);
  return widths;
}

/** El ancho de un texto en la tipografía del Word, en cuerpos; `undefined` si no se conoce. */
export function naturalWidth(text: string, style: TextStyle): number | undefined {
  // Una letra con tilde mide lo mismo que sin ella.
  const letters = [...text.normalize("NFD").replace(/\p{M}/gu, "")];
  const font = fontOf(style);
  if (font === "Courier New") return (letters.length * COURIER_WIDTH) / 1000;
  const widths = widthTable(font, style.bold);
  if (!widths) return undefined;
  let total = 0;
  for (const letter of letters) {
    total += widths[(letter.codePointAt(0) ?? 0) - FIRST_CHAR] ?? OTHER_WIDTH;
  }
  return total / 1000;
}

const MIN_LETTERS = 4;
const LOW_SHARE = 0.35; // más bajo que la mitad: mejor que sobre lugar y no un renglón
const MIN_STRETCH = 0.6;
const MAX_STRETCH = 1.6;

const styleKey = ({ fontName, fontFamily, bold }: TextStyle): string =>
  `${fontName}|${fontFamily}|${bold}`;

/**
 * Cuánto hay que angostar o ensanchar cada tipografía para que un renglón ocupe
 * lo mismo que en la página: la original puede ser otra, o ir más apretada.
 */
export function fitWidths(pages: ReadonlyArray<PageInput>): PageInput[] {
  const samples = new Map<string, Array<{ readonly ratio: number; readonly letters: number }>>();
  for (const { text, style, angle, x0, x1 } of pages.flatMap((page) => page.items)) {
    // La medida no incluye los espacios de las puntas.
    const word = text.trim();
    const letters = word.length;
    if (angle !== 0 || letters < MIN_LETTERS) continue;
    const natural = naturalWidth(word, style);
    if (!natural) continue;
    const key = styleKey(style);
    const sample = { ratio: (x1 - x0) / (natural * style.size), letters };
    const list = samples.get(key);
    if (list) list.push(sample);
    else samples.set(key, [sample]);
  }
  const stretch = new Map<string, number>();
  for (const [key, list] of samples) {
    list.sort((a, b) => a.ratio - b.ratio);
    let left = list.reduce((sum, { letters }) => sum + letters, 0) * LOW_SHARE;
    const chosen = list.find(({ letters }) => (left -= letters) <= 0)?.ratio ?? 1;
    if (chosen >= MIN_STRETCH && chosen <= MAX_STRETCH) stretch.set(key, chosen);
  }
  const fit = (item: Item): Item => {
    const value = stretch.get(styleKey(item.style));
    return value === undefined ? item : { ...item, style: { ...item.style, stretch: value } };
  };
  return pages.map((page) => ({ ...page, items: page.items.map(fit) }));
}

/** El cuerpo en medios puntos, que es lo que acepta Word. */
export function halfPoints(style: TextStyle): number {
  return Math.max(2, Math.round(style.size * 2));
}

/** El ancho de letra de un texto, en porcentaje; compensa lo que cambió el cuerpo. */
export function widthPercent(style: TextStyle, tightness = 1): number {
  return Math.floor((style.stretch * tightness * style.size * 200) / halfPoints(style) + 0.3);
}

/** Lo que ocupa cada palabra de un párrafo en el Word, y el espacio que la sigue. */
function measureWords(
  spans: ReadonlyArray<Span>,
  tightness: number,
): Array<{ width: number; space: number }> | undefined {
  const words = [{ width: 0, space: 0 }];
  for (const { text, style } of spans) {
    const scale = ((halfPoints(style) / 2) * widthPercent(style, tightness)) / 100;
    for (const piece of text.match(/ +|[^ ]+/g) ?? []) {
      const natural = naturalWidth(piece, style);
      let word = words[words.length - 1];
      if (natural === undefined || !word) return undefined;
      if (piece.startsWith(" ")) word.space += natural * scale;
      else {
        if (word.space > 0) words.push((word = { width: 0, space: 0 }));
        word.width += natural * scale;
      }
    }
  }
  return words;
}

/** Lo que ocupa un renglón en el Word; 0 si no se puede medir. */
export function widthOf(spans: ReadonlyArray<Span>): number {
  const words = measureWords(spans, 1) ?? [];
  return words.reduce((sum, { width, space }) => sum + width + space, 0);
}

const TIGHTNESS = [1, 0.98, 0.96, 0.94, 0.92, 0.9, 0.88] as const;

/**
 * Cuánto hay que apretar un párrafo para que no lleve más renglones que en la
 * página: hasta un 12 %, o un 40 % si es un renglón solo. 1 si ya entra, si no se
 * puede medir o si apretarlo no alcanza.
 */
export function tightnessFor(
  spans: ReadonlyArray<Span>,
  lineCount: number,
  firstWidth: number,
  width: number,
): number {
  if (spans.some(({ text }) => text.includes("\t"))) return 1;
  const fits = TIGHTNESS.find((tightness) => {
    const words = measureWords(spans, tightness);
    if (!words) return true;
    let lines = 1;
    let left = firstWidth;
    for (const word of words) {
      if (word.width > left && left < (lines === 1 ? firstWidth : width)) {
        lines += 1;
        left = width;
      }
      // Una palabra más ancha que su renglón se partiría en dos.
      if (word.width > left) lines += 1;
      left -= word.width + word.space;
    }
    return lines <= lineCount;
  });
  if (fits !== undefined) return fits;
  // Un renglón solo, como el de una celda angosta, se aprieta lo que haga falta.
  const needed = lineCount === 1 ? firstWidth / Math.max(1, widthOf(spans)) : 0;
  return needed >= MIN_STRETCH ? needed : 1;
}
