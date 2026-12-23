/** Encabezados y pies (§6.9.1, paso 4). */

import { lineSpans, lineText, linesBounds, type Line } from "./lines.js";
import type { Paragraph, Span } from "./model.js";
import type { Item } from "./page-input.js";
import { makeParagraph } from "./paragraphs.js";

const MARGIN = 0.12;
const SAME_HEIGHT = 3;
const MIN_PAGES = 3;

export interface PageLines {
  readonly width: number;
  readonly height: number;
  readonly lines: ReadonlyArray<Line>;
  readonly hasText: boolean;
}

export interface RunningText {
  readonly header: ReadonlyArray<Paragraph>;
  readonly footer: ReadonlyArray<Paragraph>;
  readonly removed: ReadonlyArray<ReadonlySet<Item>>; // por página
  readonly firstPageNumber?: number;
}

interface Candidate {
  readonly page: number;
  readonly line: Line;
  readonly numbers: ReadonlyArray<number>;
}

/**
 * Los números de un grupo que cambian con la página. `undefined`: cambia alguno
 * que no la sigue, así que no es el mismo renglón y queda en el cuerpo.
 */
function pageNumberSlots(
  group: ReadonlyArray<Candidate>,
): { slots: Set<number>; offset: number | undefined } | undefined {
  const first = group[0];
  if (!first) return undefined;
  const slots = new Set<number>();
  let offset: number | undefined;
  for (let slot = 0; slot < first.numbers.length; slot += 1) {
    const value = first.numbers[slot] ?? 0;
    if (group.every((c) => c.numbers[slot] === value)) continue;
    const shift = value - (first.page + 1);
    if (!group.every((c) => (c.numbers[slot] ?? 0) - (c.page + 1) === shift)) return undefined;
    // Word no puede numerar desde un número negativo.
    if (shift < -1 || (offset !== undefined && offset !== shift)) return undefined;
    offset = shift;
    slots.add(slot);
  }
  return { slots, offset };
}

/** Parte los tramos para que cada número de página quede solo. */
function markPageNumbers(spans: ReadonlyArray<Span>, slots: ReadonlySet<number>): Span[] {
  if (slots.size === 0) return [...spans];
  let seen = 0;
  return spans.flatMap((span) =>
    span.text
      .split(/(\d+)/)
      .map((text, i): Span => {
        const isNumber = i % 2 === 1;
        const page = isNumber && slots.has(seen);
        if (isNumber) seen += 1;
        return page ? { ...span, text, pageNumber: true } : { ...span, text };
      })
      .filter((part) => part.text.length > 0),
  );
}

function candidates(pages: ReadonlyArray<PageLines>): Map<string, Candidate[]> {
  const byKey = new Map<string, Candidate[]>();
  pages.forEach((page, index) => {
    for (const line of page.lines) {
      const zone =
        line.baseline <= page.height * MARGIN
          ? "header"
          : line.baseline >= page.height * (1 - MARGIN)
            ? "footer"
            : undefined;
      if (!zone) continue;
      const text = lineText(line);
      const key = `${zone}|${text.replace(/\d+/g, "#")}`;
      const numbers = (text.match(/\d+/g) ?? []).map(Number);
      const entry = { page: index, line, numbers };
      const list = byKey.get(key);
      if (list) list.push(entry);
      else byKey.set(key, [entry]);
    }
  });
  return byKey;
}

/** Los renglones de un mismo texto a la misma altura, uno por página. */
function byHeight(list: ReadonlyArray<Candidate>): Candidate[][] {
  const out: Candidate[][] = [];
  let pages = new Set<number>();
  for (const candidate of [...list].sort((a, b) => a.line.baseline - b.line.baseline)) {
    const group = out[out.length - 1];
    const base = group?.[0]?.line.baseline ?? Number.NEGATIVE_INFINITY;
    if (group && candidate.line.baseline - base <= SAME_HEIGHT * 2) {
      if (!pages.has(candidate.page)) group.push(candidate);
      pages.add(candidate.page);
    } else {
      out.push([candidate]);
      pages = new Set([candidate.page]);
    }
  }
  return out;
}

export function findRunningText(pages: ReadonlyArray<PageLines>): RunningText {
  const withText = pages.filter((p) => p.hasText).length;
  const removed = pages.map(() => new Set<Item>());
  const found: Array<{ top: boolean; paragraph: Paragraph }> = [];
  let pageOffset: number | undefined;
  for (const [key, list] of candidates(pages)) {
    for (const group of byHeight(list)) {
      if (group.length < MIN_PAGES || group.length * 2 <= withText) continue;
      const numbering = pageNumberSlots(group);
      if (!numbering) continue;
      const { offset, slots } = numbering;
      if (offset !== undefined && pageOffset !== undefined && offset !== pageOffset) continue;
      pageOffset ??= offset;
      const first = group.reduce((a, b) => (b.page < a.page ? b : a));
      for (const c of group) for (const item of c.line.items) removed[c.page]?.add(item);
      const page = pages[first.page];
      const content = linesBounds(page?.lines ?? []);
      const paragraph = makeParagraph([first.line], content);
      found.push({
        top: key.startsWith("header"),
        paragraph: { ...paragraph, spans: markPageNumbers(lineSpans(first.line).spans, slots) },
      });
    }
  }
  found.sort((a, b) => a.paragraph.top - b.paragraph.top);
  return {
    header: found.filter((f) => f.top).map((f) => f.paragraph),
    footer: found.filter((f) => !f.top).map((f) => f.paragraph),
    removed,
    ...(pageOffset === undefined ? {} : { firstPageNumber: 1 + pageOffset }),
  };
}
