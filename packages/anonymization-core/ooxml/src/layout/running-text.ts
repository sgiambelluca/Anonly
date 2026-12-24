/** Encabezados y pies (§6.9.1, paso 4). */

import { lineSpans, lineText, linesBounds, type Line } from "./lines.js";
import type { Paragraph, Span } from "./model.js";
import type { Item } from "./page-input.js";
import { makeParagraph } from "./paragraphs.js";

const MARGIN = 0.12;
const SAME_HEIGHT = 3;
const SAME_HEIGHT_SCANNED = 8; // cada hoja entra al escáner un poco más arriba o más abajo
const MIN_PAGES = 3;

export interface PageLines {
  readonly width: number;
  readonly height: number;
  readonly lines: ReadonlyArray<Line>;
  readonly hasText: boolean;
  readonly scanned: boolean;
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
  readonly numbers: ReadonlyArray<string>; // como están escritos: «007» no es «7»
}

interface RunningGroup {
  readonly top: boolean;
  readonly group: ReadonlyArray<Candidate>;
  readonly slots: ReadonlySet<number>;
  readonly offset: number | undefined;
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
    const value = first.numbers[slot];
    if (group.every((c) => c.numbers[slot] === value)) continue;
    const shift = Number(value) - (first.page + 1);
    // El número tiene que ser el de la página, escrito igual: un código que sube de a uno
    // por hoja, o «007», no se puede reponer con un campo.
    const follows = group.every((c) => c.numbers[slot] === String(c.page + 1 + shift));
    if (!follows) return undefined;
    // -1 es una portada sin número. Con otro desfase queda en el cuerpo.
    if ((shift !== 0 && shift !== -1) || (offset !== undefined && offset !== shift))
      return undefined;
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
      // El OCR lee distinto un signo de una hoja a otra: «n°», «n*».
      const same = page.scanned ? text.replace(/[^\p{L}\p{N}]+/gu, " ").trim() : text;
      const key = `${zone}|${same.replace(/\d+/g, "#")}`;
      const numbers = text.match(/\d+/g) ?? [];
      const entry = { page: index, line, numbers };
      const list = byKey.get(key);
      if (list) list.push(entry);
      else byKey.set(key, [entry]);
    }
  });
  return byKey;
}

/** Los renglones de un mismo texto a la misma altura, uno por página. */
function byHeight(
  list: ReadonlyArray<Candidate>,
  pageLines: ReadonlyArray<PageLines>,
): Candidate[][] {
  const out: Candidate[][] = [];
  let pages = new Set<number>();
  for (const candidate of [...list].sort((a, b) => a.line.baseline - b.line.baseline)) {
    const group = out[out.length - 1];
    const base = group?.[0]?.line.baseline ?? Number.NEGATIVE_INFINITY;
    const reach = pageLines[candidate.page]?.scanned ? SAME_HEIGHT_SCANNED : SAME_HEIGHT;
    if (group && candidate.line.baseline - base <= reach * 2) {
      if (!pages.has(candidate.page)) group.push(candidate);
      pages.add(candidate.page);
    } else {
      out.push([candidate]);
      pages = new Set([candidate.page]);
    }
  }
  return out;
}

/**
 * Los renglones que se repiten y no tienen texto del cuerpo más afuera. Word pone
 * el encabezado primero: con algo del cuerpo encima, correría la hoja.
 */
function outermost(
  groups: ReadonlyArray<RunningGroup>,
  pages: ReadonlyArray<PageLines>,
): RunningGroup[] {
  let kept = [...groups];
  for (let before = -1; before !== kept.length;) {
    before = kept.length;
    const running = new Set(kept.flatMap(({ group }) => group.map((c) => c.line)));
    kept = kept.filter(({ top, group }) => {
      const inside = group.filter(({ page, line }) =>
        (pages[page]?.lines ?? []).some(
          (other) =>
            !running.has(other) &&
            (top
              ? other.baseline < line.baseline - SAME_HEIGHT
              : other.baseline > line.baseline + SAME_HEIGHT),
        ),
      );
      return inside.length * 2 <= group.length;
    });
  }
  return kept;
}

export function findRunningText(pages: ReadonlyArray<PageLines>): RunningText {
  const withText = pages.filter((p) => p.hasText).length;
  const repeated = [...candidates(pages)].flatMap(([key, list]) =>
    byHeight(list, pages).flatMap((group): RunningGroup[] => {
      if (group.length < MIN_PAGES || group.length * 2 <= withText) return [];
      const numbering = pageNumberSlots(group);
      if (!numbering) return [];
      return [{ ...numbering, top: key.startsWith("header"), group }];
    }),
  );
  const removed = pages.map(() => new Set<Item>());
  const found: Array<{ top: boolean; paragraph: Paragraph }> = [];
  let pageOffset: number | undefined;
  for (const { top, group, slots, offset } of outermost(repeated, pages)) {
    if (offset !== undefined && pageOffset !== undefined && offset !== pageOffset) continue;
    pageOffset ??= offset;
    const first = group.reduce((x, y) => (y.page < x.page ? y : x));
    for (const c of group) for (const item of c.line.items) removed[c.page]?.add(item);
    const content = linesBounds(pages[first.page]?.lines ?? []);
    const paragraph = makeParagraph([first.line], content);
    found.push({
      top,
      paragraph: { ...paragraph, spans: markPageNumbers(lineSpans(first.line).spans, slots) },
    });
  }
  found.sort((a, b) => a.paragraph.top - b.paragraph.top);
  return {
    header: found.filter((f) => f.top).map((f) => f.paragraph),
    footer: found.filter((f) => !f.top).map((f) => f.paragraph),
    removed,
    ...(pageOffset === undefined ? {} : { firstPageNumber: 1 + pageOffset }),
  };
}
