/** La lectura que comparten los cuatro escritores (§6.9.1). */

import type { LayoutPage } from "@anonly/shared";

import { findColumns } from "./columns.js";
import { toRows } from "./corridors.js";
import { fitWidths } from "./fonts.js";
import { markHeadings } from "./headings.js";
import { buildLines, linesBounds, type Line } from "./lines.js";
import type { Block, DocumentModel, PageModel, RotatedText, Table } from "./model.js";
import { readPageInput, type Item, type PageInput, type Segment } from "./page-input.js";
import { buildParagraphs } from "./paragraphs.js";
import { findRuledTables, underline } from "./ruled-tables.js";
import { findRunningText } from "./running-text.js";
import { findUnruledTables } from "./unruled-tables.js";
import { maxOf, minOf } from "./util.js";

interface Prepared {
  readonly input: PageInput;
  readonly tables: ReadonlyArray<Table>;
  readonly loose: ReadonlyArray<Segment>;
  readonly lines: ReadonlyArray<Line>;
  readonly rotated: ReadonlyArray<Item>;
}

function prepare(input: PageInput): Prepared {
  const flat = input.items.filter((i) => i.angle === 0);
  const rotated = input.items.filter((i) => i.angle !== 0);
  const ruled = findRuledTables(input, flat);
  const items = underline(ruled.rest, ruled.loose);
  return { input, tables: ruled.tables, loose: ruled.loose, lines: buildLines(items), rotated };
}

function rotatedText(item: Item): RotatedText {
  const quarter = Math.abs((item.angle % 180) - 90) < 3;
  const length = quarter
    ? item.bottom - item.top
    : Math.max(item.x1 - item.x0, item.text.length * item.style.size * 0.5);
  return {
    centerX: (item.x0 + item.x1) / 2,
    centerY: (item.top + item.bottom) / 2,
    length: length + item.style.size,
    thickness: item.style.size * 1.4,
    angle: item.angle,
    span: { text: item.text, style: item.style, ...(item.url ? { url: item.url } : {}) },
  };
}

/** Los párrafos se arman con los renglones libres entre una tabla y otra. */
function flow(
  lines: ReadonlyArray<Line>,
  others: ReadonlyArray<Block>,
  zone: { left: number; right: number },
): Block[] {
  const sorted = [...others].sort((a, b) => a.top - b.top);
  const out: Block[] = [];
  let at = 0;
  const flush = (until: number): void => {
    const group: Line[] = [];
    for (; at < lines.length; at += 1) {
      const line = lines[at];
      if (!line || line.baseline >= until) break;
      group.push(line);
    }
    for (const paragraph of buildParagraphs(group, zone)) out.push(paragraph);
  };
  for (const block of sorted) {
    flush(block.top);
    out.push(block);
  }
  flush(Number.POSITIVE_INFINITY);
  return out;
}

function assemble(page: Prepared, removed: ReadonlySet<Item>): PageModel {
  const { input } = page;
  const lines = page.lines.filter((l) => !l.items.some((i) => removed.has(i)));
  const columns = findColumns(toRows(lines), input.width);
  const unruled = findUnruledTables(columns.rest, page.loose);
  const tables = [...page.tables, ...unruled.tables];
  const bounds = linesBounds(lines);
  const zone = {
    left: minOf([...tables.map((t) => t.edges[0] ?? 0), ...(lines.length ? [bounds.left] : [])], 0),
    right: maxOf(
      [
        ...tables.map((t) => t.edges[t.edges.length - 1] ?? 0),
        ...(lines.length ? [bounds.right] : []),
      ],
      input.width,
    ),
  };
  return {
    width: input.width,
    height: input.height,
    blocks: flow(
      unruled.rest.map((r) => r.line),
      [...tables, ...columns.blocks],
      zone,
    ),
    images: input.images,
    rotated: page.rotated.map(rotatedText),
    hasRunningText: removed.size > 0,
    ...(input.inImage === undefined ? {} : { inImage: input.inImage }),
  };
}

export function readBlocks(pages: ReadonlyArray<LayoutPage>): DocumentModel {
  const prepared = fitWidths(pages.map(readPageInput)).map(prepare);
  const running = findRunningText(
    prepared.map((p) => ({
      width: p.input.width,
      height: p.input.height,
      lines: p.lines,
      hasText: p.input.items.length > 0,
      scanned: p.input.scanned,
    })),
  );
  return markHeadings({
    pages: prepared.map((p, i) => assemble(p, running.removed[i] ?? new Set())),
    header: running.header,
    footer: running.footer,
    ...(running.firstPageNumber === undefined ? {} : { firstPageNumber: running.firstPageNumber }),
  });
}
