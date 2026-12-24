/** El recorrido de las palabras dudosas y sus textos (ADR-273). Puro. */

import type { ScanCorrection } from "@anonly/anonymization-core";

import type { DoubtfulWord, WordPlace } from "../../spelling/doubtfulWords.js";

import type { ConvertActionId } from "./convertModel.js";

const FROM_SCAN: ReadonlySet<ConvertActionId> = new Set<ConvertActionId>([
  "pdf-to-word",
  "pdf-to-excel",
  "pdf-to-powerpoint",
  "pdf-to-text",
  "pdf-to-markdown",
  "make-searchable",
  "pdf-to-pdfa",
]);

/** El resultado lleva las palabras que leyó el OCR. */
export const usesScannedWords = (action: ConvertActionId): boolean => FROM_SCAN.has(action);

export interface ReviewItem extends DoubtfulWord {
  readonly key: string;
  readonly fileId: string;
  /** Lo que decidió el usuario; `null` si falta. Igual a `read` si está bien así. */
  readonly text: string | null;
}

/** Las hojas que en el resultado quedaron como imagen: `fileId:pageIndex`. */
export type HiddenPages = ReadonlySet<string>;

export const pageKey = (fileId: string, pageIndex: number): string => `${fileId}:${pageIndex}`;

/**
 * Por su primer lugar: un lugar está en una sola palabra, así que no se repite
 * aunque una se parta.
 */
function toItem(
  word: DoubtfulWord,
  fileId: string,
  places: readonly WordPlace[],
  text: string | null,
): ReviewItem {
  const [first] = places;
  const key = `${fileId}:${first?.pageIndex ?? 0}:${first?.wordIndex ?? 0}`;
  return { ...word, places, key, fileId, text };
}

/**
 * Las de un archivo. Lo decidido en `before` sigue, lugar por lugar: si después
 * se leyó una hoja que faltaba, lo que ella trae queda sin decidir.
 */
export function toItems(
  fileId: string,
  words: readonly DoubtfulWord[],
  before: readonly ReviewItem[] = [],
): readonly ReviewItem[] {
  const at = ({ pageIndex, wordIndex }: WordPlace): string => `${pageIndex}:${wordIndex}`;
  const decided = new Map(
    before
      .filter((item) => item.fileId === fileId)
      .flatMap(({ places, text }) => places.map((place) => [at(place), text] as const)),
  );
  return words.flatMap((word) => {
    const byText = new Map<string | null, WordPlace[]>();
    for (const place of word.places) {
      const text = decided.get(at(place)) ?? null;
      byText.set(text, [...(byText.get(text) ?? []), place]);
    }
    return [...byText].map(([text, places]) => toItem(word, fileId, places, text));
  });
}

/** Los lugares que se ven en el resultado. */
export function shownPlaces(item: ReviewItem, hidden: HiddenPages): readonly WordPlace[] {
  return item.places.filter(({ pageIndex }) => !hidden.has(pageKey(item.fileId, pageIndex)));
}

/** Las que se revisan: las de una hoja que quedó como imagen no están en el archivo. */
export function shownItems(
  items: readonly ReviewItem[],
  hidden: HiddenPages,
): readonly ReviewItem[] {
  return items.filter((item) => shownPlaces(item, hidden).length > 0);
}

export const isChanged = ({ text, read }: ReviewItem): boolean => text !== null && text !== read;

/** Lo que queda elegido al llegar a una palabra. */
export function preselected(item: ReviewItem): string {
  if (item.text !== null) return item.text;
  return item.known ? item.read : (item.suggestions[0] ?? item.read);
}

/**
 * Decide una palabra. Con `only`, vale para ese lugar y los demás pasan a ser
 * otra palabra, que sigue como estaba.
 */
export function decide(
  items: readonly ReviewItem[],
  key: string,
  text: string,
  only: WordPlace | null,
): readonly ReviewItem[] {
  return items.flatMap((item) => {
    if (item.key !== key) return [item];
    if (only === null || item.places.length < 2) return [{ ...item, text }];
    const rest = item.places.filter((place) => place !== only);
    return [toItem(item, item.fileId, [only], text), toItem(item, item.fileId, rest, item.text)];
  });
}

/**
 * La que sigue a `key` entre las que se ven, o `null` si terminó. Al volver a
 * mirar lo ya decidido van todas; si no, las que faltan.
 */
export function nextItem(
  items: readonly ReviewItem[],
  key: string,
  again: boolean,
): ReviewItem | null {
  const from = items.findIndex((item) => item.key === key);
  return items.slice(from + 1).find((item) => again || item.text === null) ?? null;
}

/** En el orden de la hoja: así se comparan con lo último que se mandó. */
export function correctionsFor(
  items: readonly ReviewItem[],
  fileId: string,
): readonly ScanCorrection[] {
  return items
    .filter((item) => item.fileId === fileId && isChanged(item))
    .flatMap(({ text, places }) =>
      places.map(({ pageIndex, wordIndex, before, after }) => ({
        pageIndex,
        wordIndex,
        text: `${before}${text ?? ""}${after}`,
      })),
    )
    .sort((a, b) => a.pageIndex - b.pageIndex || a.wordIndex - b.wordIndex);
}

export interface ReviewCopy {
  readonly note: string;
  readonly button: string;
}

/** Lo que dice el resultado; `null` si no hubo nada que revisar. */
export function reviewCopy(items: readonly ReviewItem[]): ReviewCopy | null {
  const total = items.length;
  if (total === 0) return null;
  const pending = items.filter(({ text }) => text === null).length;
  const changed = items.filter(isChanged).length;
  const words = (count: number): string =>
    count === 1 ? "1 palabra dudosa" : `${count} palabras dudosas`;
  if (pending === total) {
    return {
      note:
        total === 1
          ? "1 palabra del escaneo se leyó con dudas."
          : `${total} palabras del escaneo se leyeron con dudas.`,
      button: total === 1 ? "Revisar la palabra dudosa" : `Revisar las ${words(total)}`,
    };
  }
  const done =
    changed === 0
      ? "Sin correcciones."
      : changed === 1
        ? "Con 1 corrección tuya."
        : `Con ${changed} correcciones tuyas.`;
  return pending === 0
    ? { note: done, button: "Volver a las palabras dudosas" }
    : {
        note: `${done} ${pending === 1 ? "Queda" : "Quedan"} ${words(pending)}.`,
        button: "Seguir con las palabras dudosas",
      };
}

export function decisionCopy(read: string, text: string): string {
  return text === read ? `«${read}» queda igual` : `«${read}» pasa a «${text}»`;
}

/** Cómo se muestra una palabra en su recorte: escala y corrimiento, en píxeles por punto. */
export interface CropView {
  readonly scale: number;
  readonly left: number;
  readonly top: number;
}

/** La palabra en el medio de la caja, a un tamaño cómodo de leer y con lo de los costados. */
export function cropView(
  bbox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  box: { readonly width: number; readonly height: number },
): CropView {
  const wide = Math.max(1, bbox.width);
  const tall = Math.max(1, bbox.height);
  const scale = Math.min(
    (box.height * 0.36) / Math.min(wide, tall),
    (box.height * 0.8) / tall,
    (box.width * 0.75) / wide,
  );
  return {
    scale,
    left: box.width / 2 - (bbox.x + bbox.width / 2) * scale,
    top: box.height / 2 - (bbox.y + bbox.height / 2) * scale,
  };
}
