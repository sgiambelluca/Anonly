/** La lectura que comparten los cuatro escritores (§6.9.1). */

import type { LayoutPage } from "@anonly/shared";

import { findColumns } from "./columns.js";
import { toRows } from "./corridors.js";
import { fitWidths } from "./fonts.js";
import { markHeadings } from "./headings.js";
import { buildLines, lineSpans, linesBounds, makeLine, segmentsOf, type Line } from "./lines.js";
import type {
  Block,
  DocumentModel,
  PageModel,
  PlacedFill,
  PlacedRule,
  PlacedText,
  Table,
} from "./model.js";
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
  readonly drawn: ReadonlyArray<Segment>;
  readonly lines: ReadonlyArray<Line>;
  readonly rotated: ReadonlyArray<Item>;
}

function prepare(input: PageInput): Prepared {
  const flat = input.items.filter((i) => i.angle === 0);
  const rotated = input.items.filter((i) => i.angle !== 0);
  const ruled = findRuledTables(input, flat);
  const marked = underline(ruled.rest, ruled.loose);
  return {
    input,
    tables: ruled.tables.map((table) => ({ ...table, ruled: true as const })),
    loose: marked.rest,
    drawn: ruled.drawn,
    lines: buildLines(marked.items),
    rotated,
  };
}

/** Los rellenos que no son el fondo de una celda de una tabla con líneas. */
function placedFills(fills: PageInput["fills"], tables: ReadonlyArray<Table>): PlacedFill[] {
  return fills
    .filter(({ x0, x1, y0, y1 }) => {
      const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
      return !tables.some(
        ({ top, bottom, edges }) =>
          y > top && y < bottom && x > (edges[0] ?? 0) && x < (edges[edges.length - 1] ?? 0),
      );
    })
    .map(({ x0, x1, y0, y1, color }) => ({ x: x0, y: y0, width: x1 - x0, height: y1 - y0, color }));
}

const MAX_RULES = 400; // con más trazos sueltos es un plano o un gráfico: ninguno
const NEAR_TABLE = 14;

/** Los trazos que ningún paso usó. Los que están en una tabla sin líneas ya son sus bordes. */
function placedRules(
  loose: ReadonlyArray<Segment>,
  drawn: ReadonlyArray<Segment>,
  tables: ReadonlyArray<Table>,
): PlacedRule[] {
  const inTable = (rule: Segment): boolean =>
    tables.some(
      ({ top, bottom, edges }) =>
        rule.pos > top - NEAR_TABLE &&
        rule.pos < bottom + NEAR_TABLE &&
        rule.from < (edges[edges.length - 1] ?? 0) &&
        rule.to > (edges[0] ?? 0),
    );
  const out = [...loose.filter((rule) => !inTable(rule)), ...drawn];
  return out.length > MAX_RULES ? [] : out.map(placedRule);
}

function placedRule({ pos, from, to, horizontal, width, color }: Segment): PlacedRule {
  return {
    x: horizontal ? from : pos,
    y: horizontal ? pos : from,
    length: to - from,
    horizontal,
    width,
    color,
  };
}

/** Desde qué alto de la hoja, y con cuánto blanco arriba (en cuerpos), un renglón es del borde. */
const BOTTOM_ZONES = [
  { from: 0.93, apart: 1.8 },
  { from: 0.88, apart: 3.5 },
] as const;

/**
 * Los renglones pegados al borde de abajo, separados del texto: el sello de una
 * impresión o un pie. En el cuerpo, el más mínimo corrimiento los manda a otra hoja.
 */
function bottomLines(lines: ReadonlyArray<Line>, height: number): ReadonlySet<Line> {
  const edge = BOTTOM_ZONES[0].from * height;
  // Si nada llega al borde, no hay riesgo: lo último de la hoja es texto común.
  if ((lines[lines.length - 1]?.baseline ?? 0) < edge) return new Set();
  const at = lines.findIndex((line, i) => {
    const above = lines[i - 1];
    if (!above) return line.baseline >= edge;
    const gap = line.baseline - above.baseline;
    return BOTTOM_ZONES.some(
      ({ from, apart }) => line.baseline >= from * height && gap > apart * line.size,
    );
  });
  return new Set(at < 0 ? [] : lines.slice(at));
}

function placedLine(line: Line): PlacedText {
  const length = line.x1 - line.x0 + line.size;
  const thickness = line.size * 1.4;
  return {
    centerX: line.x0 + length / 2,
    centerY: line.baseline - line.size * 0.9 + thickness / 2,
    length,
    thickness,
    angle: 0,
    spans: lineSpans(line).spans,
    source: [line],
  };
}

function rotatedText(item: Item): PlacedText {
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
    spans: [{ text: item.text, style: item.style, ...(item.url ? { url: item.url } : {}) }],
    source: [makeLine([item])],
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
  const own = page.lines.filter((l) => !l.items.some((i) => removed.has(i)));
  const placed = bottomLines(own, input.height);
  const lines = own.filter((line) => !placed.has(line));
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
  const rules = placedRules(page.loose, page.drawn, unruled.tables);
  const all = placedRules(page.loose, page.drawn, []);
  const free = new Set(rules.map((r) => `${r.x}|${r.y}|${r.length}|${r.horizontal}`));
  return {
    width: input.width,
    height: input.height,
    blocks: flow(
      unruled.rest.map((r) => r.line),
      [...tables, ...columns.blocks],
      zone,
    ),
    images: input.images,
    texts: [
      ...page.rotated.map(rotatedText),
      ...[...placed].flatMap((line) => segmentsOf(line).map(placedLine)),
    ],
    rules,
    tableRules: all.filter((r) => !free.has(`${r.x}|${r.y}|${r.length}|${r.horizontal}`)),
    fills: placedFills(input.fills, page.tables),
    hasRunningText: removed.size > 0,
    ...(input.inImage === undefined ? {} : { inImage: input.inImage }),
    ...(input.inImageSource === undefined ? {} : { inImageSource: input.inImageSource }),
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
