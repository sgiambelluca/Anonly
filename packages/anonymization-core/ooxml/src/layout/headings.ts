/** Títulos (§6.9.1, paso 9). */

import type { Block, DocumentModel, PageModel, Paragraph } from "./model.js";

const BIGGER = 1.15;
const MAX_LINES = 2;

function paragraphsOf(block: Block): ReadonlyArray<Paragraph> {
  if (block.kind === "paragraph") return [block];
  if (block.kind === "columns") return block.columns.flatMap((c) => c.paragraphs);
  return block.rows.flatMap((r) => r.cells.flatMap((c) => c.paragraphs));
}

/** El cuerpo que más caracteres tiene en el documento. */
function bodySize(pages: ReadonlyArray<PageModel>): number {
  const count = new Map<number, number>();
  for (const page of pages) {
    for (const paragraph of page.blocks.flatMap(paragraphsOf)) {
      for (const span of paragraph.spans) {
        const size = Math.round(span.style.size * 2) / 2;
        count.set(size, (count.get(size) ?? 0) + span.text.length);
      }
    }
  }
  let best = 10;
  let most = 0;
  for (const [size, chars] of count) if (chars > most) [best, most] = [size, chars];
  return best;
}

export function markHeadings(model: DocumentModel): DocumentModel {
  const body = bodySize(model.pages);
  const isHeading = (p: Paragraph): boolean =>
    p.lineCount <= MAX_LINES &&
    p.size >= body * BIGGER &&
    p.spans.some((s) => /\p{L}/u.test(s.text));
  const outsideTables = model.pages.flatMap((page) =>
    page.blocks.flatMap((b) => (b.kind === "table" ? [] : paragraphsOf(b))),
  );
  const sizes = [...new Set(outsideTables.filter(isHeading).map((p) => Math.round(p.size)))].sort(
    (a, b) => b - a,
  );
  const level = (p: Paragraph): Paragraph => {
    if (!isHeading(p)) return p;
    const rank = Math.min(3, sizes.indexOf(Math.round(p.size)) + 1);
    return { ...p, heading: rank === 1 ? 1 : rank === 2 ? 2 : 3 };
  };
  const mark = (block: Block): Block => {
    if (block.kind === "paragraph") return level(block);
    if (block.kind === "table") return block;
    return {
      ...block,
      columns: block.columns.map((c) => ({ ...c, paragraphs: c.paragraphs.map(level) })),
    };
  };
  return { ...model, pages: model.pages.map((p) => ({ ...p, blocks: p.blocks.map(mark) })) };
}
