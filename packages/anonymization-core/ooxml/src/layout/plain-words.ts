/** Las palabras de un archivo, en orden de lectura, para compararlo con otro (§6.9). */

import type { BoundingBox, LayoutPage } from "@anonly/shared";

import type { Line } from "./lines.js";
import type { Block, DocumentModel, PageModel, Paragraph } from "./model.js";
import type { Item, ItemSource } from "./page-input.js";
import { readBlocks } from "./read-blocks.js";

export interface PlainWord {
  readonly text: string;
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  readonly paragraph: number; // crece en cada párrafo o celda
  readonly confidence?: number; // solo con OCR
}

export interface PlainWords {
  readonly body: ReadonlyArray<PlainWord>; // en orden de lectura
  readonly furniture: ReadonlyArray<PlainWord>; // encabezado y pie, una vez y sin el número de página
}

type Word = Omit<PlainWord, "paragraph">;

/** El pedazo de la caja que ocupan las letras de `from` a `to`, en el sentido en que se leen. */
function slice({ bbox, angle }: ItemSource, from: number, to: number): BoundingBox {
  const { x, y, width, height } = bbox;
  const turn = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
  const along = turn === 90 || turn === 270 ? height : width;
  const start = turn === 180 || turn === 270 ? along * (1 - to) : along * from;
  const length = along * (to - from);
  return turn === 90 || turn === 270
    ? { x, y: y + start, width, height: length }
    : { x: x + start, y, width: length, height };
}

function union(a: BoundingBox, b: BoundingBox): BoundingBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

function wordsOfItem(item: Item): Word[] {
  const { source, text } = item;
  if (!source) return [];
  return [...text.matchAll(/\S+/g)].map((match) => ({
    text: match[0],
    pageIndex: source.pageIndex,
    bbox: slice(source, match.index / text.length, (match.index + match[0].length) / text.length),
    ...(source.confidence === undefined ? {} : { confidence: source.confidence }),
  }));
}

/** Dos pedazos de una misma palabra. */
function join(a: Word, text: string, b: Word): Word {
  const sure = [a.confidence, b.confidence].filter((c) => c !== undefined);
  return {
    text,
    pageIndex: a.pageIndex,
    bbox: a.pageIndex === b.pageIndex ? union(a.bbox, b.bbox) : a.bbox,
    ...(sure.length > 0 ? { confidence: Math.min(...sure) } : {}),
  };
}

/** Las palabras de un renglón: un mismo dibujo de texto puede traer media palabra. */
function wordsOfLine(line: Line): Word[] {
  const out: Word[] = [];
  let previous: Item | undefined;
  for (const item of line.items) {
    const words = wordsOfItem(item);
    const [first] = words;
    // La misma regla de espacios que `lineSpans`.
    const glued =
      previous !== undefined &&
      item.x0 - previous.x1 <= 0.1 * item.style.size &&
      !/\s$/.test(previous.text) &&
      !/^\s/.test(item.text);
    const last = out[out.length - 1];
    if (glued && last && first) {
      out[out.length - 1] = join(last, last.text + first.text, first);
      words.shift();
    }
    out.push(...words);
    previous = item;
  }
  return out;
}

const HYPHENATED = /\p{L}[-\u00ad]$/u;

/** Junta los renglones; una palabra partida al final de uno se une si sigue en minúscula. */
class Collector {
  readonly words: PlainWord[] = [];
  private paragraph = 0;
  private broken = false; // la última palabra cerró su renglón con un guión

  addLine(words: ReadonlyArray<Word>): void {
    const rest = [...words];
    const [first] = rest;
    const last = this.words[this.words.length - 1];
    if (this.broken && last && first && /^\p{Ll}/u.test(first.text)) {
      const text = last.text.slice(0, -1) + first.text;
      // La caja queda donde empieza: la otra mitad está en otro renglón.
      this.words[this.words.length - 1] = { ...last, text };
      rest.shift();
    }
    for (const word of rest) this.words.push({ ...word, paragraph: this.paragraph });
    if (words.length > 0) {
      this.broken = HYPHENATED.test(this.words[this.words.length - 1]?.text ?? "");
    }
  }

  addParagraph(lines: ReadonlyArray<Line> | undefined): void {
    this.paragraph += 1;
    for (const line of lines ?? []) this.addLine(wordsOfLine(line));
  }
}

function addBlock(collector: Collector, block: Block): void {
  if (block.kind === "paragraph") collector.addParagraph(block.source);
  else if (block.kind === "columns") {
    for (const column of block.columns) {
      for (const paragraph of column.paragraphs) collector.addParagraph(paragraph.source);
    }
  } else {
    for (const row of block.rows) {
      for (const cell of row.cells) {
        collector.addParagraph(cell.paragraphs.flatMap((p) => p.source ?? []));
      }
    }
  }
}

function addPage(collector: Collector, page: PageModel): void {
  for (const block of page.blocks) addBlock(collector, block);
  for (const text of page.texts) collector.addParagraph(text.source);
  if (page.inImageSource) {
    collector.addParagraph([]);
    collector.addLine(page.inImageSource.flatMap(wordsOfItem));
  }
}

/** Un renglón del encabezado o del pie sin los números que cambian de página en página. */
function addRunning(collector: Collector, { spans, source }: Paragraph): void {
  const numbered = new Set<number>();
  let seen = 0;
  for (const span of spans) {
    const digits = span.text.match(/\d+/g)?.length ?? 0;
    for (let i = 0; i < digits; i += 1, seen += 1) if (span.pageNumber) numbered.add(seen);
  }
  let at = 0;
  const words = (source ?? []).flatMap(wordsOfLine).flatMap((word): Word[] => {
    const text = word.text.replace(/\d+/g, (digits) => (numbered.has(at++) ? "" : digits));
    if (text === word.text) return [word];
    return /[\p{L}\p{N}]/u.test(text) ? [{ ...word, text }] : [];
  });
  collector.addParagraph([]);
  collector.addLine(words);
}

export function readPlainWords(pages: ReadonlyArray<LayoutPage>): PlainWords {
  const model: DocumentModel = readBlocks(pages);
  const body = new Collector();
  for (const page of model.pages) addPage(body, page);
  const furniture = new Collector();
  for (const paragraph of [...model.header, ...model.footer]) addRunning(furniture, paragraph);
  return { body: body.words, furniture: furniture.words };
}
