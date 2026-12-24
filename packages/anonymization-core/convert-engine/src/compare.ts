/**
 * Las diferencias entre dos PDF ya leídos (`Convert_Engine.md` §6.19, ADR-258
 * §4): las palabras, en orden de lectura, y las imágenes una a una. No dibuja
 * páginas.
 */

import { readPlainWords, type PlainWord } from "@anonly/ooxml";
import type { BoundingBox, ComparisonSide, FileDifference, LayoutPage } from "@anonly/shared";

import { diffRange, diffWords, type Hunk } from "./compare-diff.js";
import { thumbnailNative } from "./decode-native.js";
import { withScanPictures } from "./scan-pictures.js";

const DOUBTFUL = 0.8; // confianza del OCR
const SHORT_WORD = 3; // letras
const SHORT_GAP = 2; // palabras
const SHEET = 0.6; // de la hoja: la foto de una hoja escaneada
const SAME_SURFACE = 0.1; // de la huella
const SAME_INK = 0.6; // de la tinta de la que más tiene
const LEAST_INK = 0.01; // de la superficie: el piso de una imagen casi vacía
const PAPER = 150; // de 255: desde acá el tono claro es papel

/** Los espacios y guiones blandos afuera, y las comillas y rayas como las rectas. */
export function normalizeWord(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\s\u00ad]/g, "")
    .replace(/[\u201c\u201d\u201e\u201f\u00ab\u00bb]/g, '"')
    .replace(/[\u2018\u2019\u201a\u201b\u2039\u203a]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, "-");
}

interface Picture {
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  /** 16 × 16 grises; los bytes si la imagen no se puede abrir. */
  readonly print: Uint8Array;
  readonly opened: boolean;
}

interface Side {
  readonly body: ReadonlyArray<PlainWord>;
  readonly furniture: ReadonlyArray<PlainWord>;
  readonly pictures: ReadonlyArray<Picture>;
}

/** Dónde va una diferencia en la lectura del modificado. */
interface Found {
  readonly page: number;
  readonly y: number;
  readonly difference: FileDifference;
}

function greyPrint(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i += 1) {
    const [r = 0, g = 0, b = 0, a = 255] = rgba.subarray(i * 4, i * 4 + 4);
    const grey = 0.299 * r + 0.587 * g + 0.114 * b;
    out[i] = Math.round(grey * (a / 255) + 255 - a);
  }
  // El papel de un escaneo no es blanco: se lleva a blanco para que no cuente como tinta.
  const paper = [...out].sort((x, y) => x - y)[Math.floor(out.length * 0.75)] ?? 255;
  return paper < PAPER ? out : out.map((grey) => Math.min(255, Math.round((grey * 255) / paper)));
}

/** Las fotos, sellos, firmas y dibujos de una página, sin la foto de la hoja misma. */
async function picturesOf(page: LayoutPage, isSheet: boolean): Promise<Picture[]> {
  const { layout, drawingImages } = page;
  const all = [
    ...layout.images,
    ...layout.drawings.flatMap((bbox, i) => {
      const image = drawingImages[i];
      return image === undefined ? [] : [{ bbox, image }];
    }),
  ];
  const sheet = SHEET * layout.width * layout.height;
  const out: Picture[] = [];
  for (const { bbox, image } of all) {
    if (isSheet && bbox.width * bbox.height >= sheet) continue;
    const rgba = await thumbnailNative(new Uint8Array(image.bytes), `image/${image.format}`);
    const print = rgba === null ? new Uint8Array(image.bytes.slice(0)) : greyPrint(rgba);
    out.push({ pageIndex: layout.pageIndex, bbox, print, opened: rgba !== null });
  }
  return out.sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);
}

/** Las huellas primero y el texto después: las fotos no quedan en la página que se lee. */
async function readSide(
  pages: ReadonlyArray<LayoutPage>,
  checkpoint: () => Promise<void>,
): Promise<Side> {
  const texts: LayoutPage[] = [];
  const pictures: Picture[] = [];
  for (const page of pages) {
    const read = await withScanPictures(page, { images: true, keepPoorlyRead: true });
    const isSheet =
      read.unread === true ||
      (read.ocrWords !== undefined && (page.ocrWords?.length ?? 0) >= SHORT_WORD);
    for (const picture of await picturesOf(read, isSheet)) pictures.push(picture);
    texts.push({
      ...read,
      layout: { ...read.layout, images: [], drawings: [] },
      drawingImages: [],
    });
    await checkpoint();
  }
  const { body, furniture } = readPlainWords(texts);
  return { body, furniture, pictures };
}

/** `true` si las dos palabras difieren en una sola letra. */
function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let from = 0;
  while (from < a.length && a[from] === b[from]) from += 1;
  const skipA = a.length >= b.length ? 1 : 0;
  const skipB = b.length >= a.length ? 1 : 0;
  return a.slice(from + skipA) === b.slice(from + skipB);
}

interface Stream {
  readonly words: ReadonlyArray<PlainWord>;
  readonly texts: ReadonlyArray<string>; // normalizadas
}

function streamOf(words: ReadonlyArray<PlainWord>): Stream {
  const kept = words.filter((word) => normalizeWord(word.text).length > 0);
  return { words: kept, texts: kept.map((word) => normalizeWord(word.text)) };
}

const digitsOf = (text: string): string => text.replace(/\P{Nd}/gu, "");

/** Un error de lectura probable: una letra, no una cifra, en una palabra de poca confianza. */
function isMisread(a: Stream, b: Stream, { aFrom, aTo, bFrom, bTo }: Hunk): boolean {
  if (aTo - aFrom !== bTo - bFrom) return false;
  for (let i = 0; i < aTo - aFrom; i += 1) {
    const sure = Math.min(a.words[aFrom + i]?.confidence ?? 1, b.words[bFrom + i]?.confidence ?? 1);
    if (sure >= DOUBTFUL) return false;
    const [before, after] = [a.texts[aFrom + i] ?? "", b.texts[bFrom + i] ?? ""];
    if (digitsOf(before) !== digitsOf(after) || !oneLetterApart(before, after)) return false;
  }
  return true;
}

/** Dos tramos separados por una o dos palabras cortas son uno. */
function joinNear(hunks: ReadonlyArray<Hunk>, a: Stream): Hunk[] {
  const out: Hunk[] = [];
  for (const hunk of hunks) {
    const last = out[out.length - 1];
    const gap = last ? a.texts.slice(last.aTo, hunk.aFrom) : undefined;
    if (
      last &&
      gap &&
      gap.length <= SHORT_GAP &&
      gap.every((text) => [...text].length <= SHORT_WORD)
    ) {
      out[out.length - 1] = { ...last, aTo: hunk.aTo, bTo: hunk.bTo };
    } else out.push(hunk);
  }
  return out;
}

/** Una caja por renglón. */
function lineBoxes(words: ReadonlyArray<PlainWord>): ComparisonSide["boxes"] {
  const out: Array<{ pageIndex: number; bbox: BoundingBox }> = [];
  for (const { pageIndex, bbox } of words) {
    const last = out[out.length - 1];
    const middle = bbox.y + bbox.height / 2;
    if (
      last &&
      last.pageIndex === pageIndex &&
      middle > last.bbox.y &&
      middle < last.bbox.y + last.bbox.height &&
      bbox.x >= last.bbox.x
    ) {
      const y = Math.min(last.bbox.y, bbox.y);
      out[out.length - 1] = {
        pageIndex,
        bbox: {
          x: last.bbox.x,
          y,
          width: Math.max(last.bbox.x + last.bbox.width, bbox.x + bbox.width) - last.bbox.x,
          height: Math.max(last.bbox.y + last.bbox.height, bbox.y + bbox.height) - y,
        },
      };
    } else out.push({ pageIndex, bbox });
  }
  return out;
}

const textSide = (words: ReadonlyArray<PlainWord>): ComparisonSide => ({
  text: words.map((word) => word.text).join(" "),
  boxes: lineBoxes(words),
});

function difference(
  what: FileDifference["what"],
  original: ComparisonSide | undefined,
  modified: ComparisonSide | undefined,
): FileDifference {
  return {
    kind: original === undefined ? "added" : modified === undefined ? "removed" : "changed",
    what,
    ...(original === undefined ? {} : { original }),
    ...(modified === undefined ? {} : { modified }),
  };
}

/** Lo agregado va donde está; lo sacado, después de lo que tenía antes. */
function found(
  value: FileDifference,
  modified: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox }>,
  at: number,
): Found {
  const anchor = value.modified?.boxes[0] ??
    modified[at - 1] ??
    modified[at] ??
    value.original?.boxes[0] ?? { pageIndex: 0, bbox: { x: 0, y: 0, width: 0, height: 0 } };
  return { page: anchor.pageIndex, y: anchor.bbox.y, difference: value };
}

function compareText(
  original: ReadonlyArray<PlainWord>,
  modified: ReadonlyArray<PlainWord>,
): Found[] {
  const a = streamOf(original);
  const b = streamOf(modified);
  const ids = new Map<string, number>();
  const idsOf = ({ texts }: Stream): Int32Array =>
    Int32Array.from(texts, (text) => {
      let id = ids.get(text);
      if (id === undefined) ids.set(text, (id = ids.size));
      return id;
    });
  const hunks = diffWords(
    idsOf(a),
    idsOf(b),
    a.words.map((word) => word.paragraph),
    b.words.map((word) => word.paragraph),
  );
  return joinNear(
    hunks.filter((hunk) => !isMisread(a, b, hunk)),
    a,
  ).map(({ aFrom, aTo, bFrom, bTo }) => {
    const before = a.words.slice(aFrom, aTo);
    const after = b.words.slice(bFrom, bTo);
    const value = difference(
      "text",
      before.length > 0 ? textSide(before) : undefined,
      after.length > 0 ? textSide(after) : undefined,
    );
    return found(value, b.words, bFrom);
  });
}

/** Poca diferencia sobre la superficie y sobre la tinta: dos firmas son casi todo papel. */
function samePicture(a: Picture, b: Picture): boolean {
  if (!a.opened || !b.opened) {
    return (
      a.opened === b.opened &&
      a.print.length === b.print.length &&
      a.print.every((byte, i) => byte === b.print[i])
    );
  }
  let [difference, inkA, inkB] = [0, 0, 0];
  for (let i = 0; i < a.print.length; i += 1) {
    const [x, y] = [a.print[i] ?? 0, b.print[i] ?? 0];
    difference += Math.abs(x - y);
    inkA += 255 - x;
    inkB += 255 - y;
  }
  const surface = 255 * a.print.length;
  return (
    difference < SAME_SURFACE * surface &&
    difference < SAME_INK * Math.max(inkA, inkB, LEAST_INK * surface)
  );
}

function pictureSide({ pageIndex, bbox }: Picture): ComparisonSide {
  return { text: "", boxes: [{ pageIndex, bbox }] };
}

/** Se emparejan en orden; en un tramo distinto, la primera con la primera. */
function comparePictures(
  original: ReadonlyArray<Picture>,
  modified: ReadonlyArray<Picture>,
): Found[] {
  const hunks: Hunk[] = [];
  const equals = (i: number, j: number): boolean => {
    const [a, b] = [original[i], modified[j]];
    return a !== undefined && b !== undefined && samePicture(a, b);
  };
  const whole = { aFrom: 0, aTo: original.length, bFrom: 0, bTo: modified.length };
  diffRange(whole, equals, original.length + modified.length, hunks);
  return hunks.flatMap(({ aFrom, aTo, bFrom, bTo }) =>
    Array.from({ length: Math.max(aTo - aFrom, bTo - bFrom) }, (_, i) => {
      const before = i < aTo - aFrom ? original[aFrom + i] : undefined;
      const after = i < bTo - bFrom ? modified[bFrom + i] : undefined;
      const value = difference("image", before && pictureSide(before), after && pictureSide(after));
      return found(value, modified, bFrom + i);
    }),
  );
}

/** El texto en su orden de lectura, con lo demás intercalado donde cae. */
function inOrder(text: ReadonlyArray<Found>, others: ReadonlyArray<Found>): FileDifference[] {
  const rest = [...others].sort((a, b) => a.page - b.page || a.y - b.y);
  const out: FileDifference[] = [];
  let at = 0;
  const takeUntil = (page: number, y: number): void => {
    for (let next = rest[at]; next; next = rest[(at += 1)]) {
      if (next.page > page || (next.page === page && next.y >= y)) return;
      out.push(next.difference);
    }
  };
  for (const item of text) {
    takeUntil(item.page, item.y);
    out.push(item.difference);
  }
  takeUntil(Number.POSITIVE_INFINITY, 0);
  return out;
}

export async function compareDocuments(
  original: ReadonlyArray<LayoutPage>,
  modified: ReadonlyArray<LayoutPage>,
  checkpoint: () => Promise<void>,
): Promise<ReadonlyArray<FileDifference>> {
  const a = await readSide(original, checkpoint);
  const b = await readSide(modified, checkpoint);
  const body = compareText(a.body, b.body);
  await checkpoint();
  return inOrder(body, [
    ...compareText(a.furniture, b.furniture),
    ...comparePictures(a.pictures, b.pictures),
  ]);
}
