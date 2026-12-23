/** Tablas con líneas (§6.9.1, paso 5) y subrayados (paso 3). */

import { buildLines, segmentsOf } from "./lines.js";
import type { Cell, CellBorders, Row, Table } from "./model.js";
import type { Fill, Item, PageInput, Segment } from "./page-input.js";
import { buildParagraphs } from "./paragraphs.js";
import { connectedSegments, mergeCollinear } from "./rule-grid.js";
import { lowerBound, UnionFind } from "./util.js";

const SAME_EDGE = 4;
const MAX_CELLS = 4000; // más celdas es un plano, no una tabla
const MAX_TABLES = 200;
const MAX_FILLS = 2000;

interface Grid {
  readonly xs: ReadonlyArray<number>;
  readonly ys: ReadonlyArray<number>;
  readonly segments: ReadonlyArray<Segment>;
}

export interface RuledResult {
  readonly tables: ReadonlyArray<Table>;
  readonly rest: ReadonlyArray<Item>; // los textos que no quedaron en una tabla
  readonly loose: ReadonlyArray<Segment>; // horizontales que no tocan ningún vertical
}

function edges(values: ReadonlyArray<number>): number[] {
  const out: number[] = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last === undefined || value - last > SAME_EDGE) out.push(value);
  }
  return out;
}

/** El índice de la celda que contiene value, recortado a las que hay. */
function slot(boundaries: ReadonlyArray<number>, value: number): number {
  const at = lowerBound(boundaries, value, (v) => v) - 1;
  return Math.max(0, Math.min(boundaries.length - 2, at));
}

function gridOf(segments: ReadonlyArray<Segment>): Grid | undefined {
  const xs = edges(segments.filter((s) => !s.horizontal).map((s) => s.pos));
  const ys = edges(segments.filter((s) => s.horizontal).map((s) => s.pos));
  const cells = (xs.length - 1) * (ys.length - 1);
  if (xs.length < 2 || ys.length < 2 || cells < 2 || cells > MAX_CELLS) return undefined;
  return { xs, ys, segments };
}

/** Para cada borde de la grilla, los tramos cubiertos por un trazo. */
function coverage(segments: ReadonlyArray<Segment>, boundaries: ReadonlyArray<number>) {
  const spans: Segment[][] = boundaries.map(() => []);
  for (const s of segments) {
    const at = lowerBound(boundaries, s.pos - SAME_EDGE, (v) => v);
    spans[at]?.push(s);
  }
  for (const list of spans) list.sort((a, b) => a.from - b.from);
  return (boundary: number, at: number): Segment | undefined => {
    const list = spans[boundary] ?? [];
    for (let i = lowerBound(list, at, (s) => s.from) - 1; i >= 0; i -= 1) {
      const s = list[i];
      if (s && s.to >= at) return s;
      if (i < list.length - 8) break;
    }
    const next = list[lowerBound(list, at, (s) => s.from)];
    return next && next.from <= at ? next : undefined;
  };
}

interface Region {
  readonly column: number;
  readonly row: number;
  columns: number;
  rows: number;
}

/** Celdas unidas donde falta el trazo que las separa. Solo rectángulos. */
function regions(grid: Grid): Region[] {
  const cols = grid.xs.length - 1;
  const rows = grid.ys.length - 1;
  const vertical = coverage(
    grid.segments.filter((s) => !s.horizontal),
    grid.xs,
  );
  const horizontal = coverage(
    grid.segments.filter((s) => s.horizontal),
    grid.ys,
  );
  const sets = new UnionFind(cols * rows);
  const middle = (list: ReadonlyArray<number>, i: number): number =>
    ((list[i] ?? 0) + (list[i + 1] ?? 0)) / 2;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (c + 1 < cols && !vertical(c + 1, middle(grid.ys, r))) {
        sets.union(r * cols + c, r * cols + c + 1);
      }
      if (r + 1 < rows && !horizontal(r + 1, middle(grid.xs, c))) {
        sets.union(r * cols + c, (r + 1) * cols + c);
      }
    }
  }
  const members = new Map<number, number[]>();
  for (let i = 0; i < cols * rows; i += 1) {
    const root = sets.find(i);
    const list = members.get(root);
    if (list) list.push(i);
    else members.set(root, [i]);
  }
  const out: Region[] = [];
  for (const list of members.values()) {
    let [c0, c1, r0, r1] = [cols, 0, rows, 0];
    for (const i of list) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      [c0, c1, r0, r1] = [Math.min(c0, c), Math.max(c1, c), Math.min(r0, r), Math.max(r1, r)];
    }
    if ((c1 - c0 + 1) * (r1 - r0 + 1) === list.length) {
      out.push({ column: c0, row: r0, columns: c1 - c0 + 1, rows: r1 - r0 + 1 });
    } else {
      for (const i of list) {
        out.push({ column: i % cols, row: Math.floor(i / cols), columns: 1, rows: 1 });
      }
    }
  }
  return out;
}

function fillAt(fills: ReadonlyArray<Fill>, x: number, y: number): string | undefined {
  for (let i = fills.length - 1; i >= 0; i -= 1) {
    const f = fills[i];
    if (f && x > f.x0 && x < f.x1 && y > f.y0 && y < f.y1) {
      return f.color === "ffffff" ? undefined : f.color;
    }
  }
  return undefined;
}

export function buildTable(
  grid: Grid,
  items: ReadonlyArray<Item>,
  fills: ReadonlyArray<Fill>,
): Table {
  const { xs, ys } = grid;
  const cols = xs.length - 1;
  const areas = regions(grid);
  const owner = new Int32Array(cols * (ys.length - 1));
  areas.forEach((area, i) => {
    for (let r = area.row; r < area.row + area.rows; r += 1) {
      for (let c = area.column; c < area.column + area.columns; c += 1) owner[r * cols + c] = i;
    }
  });
  const content: Item[][] = areas.map(() => []);
  for (const item of items) {
    const c = slot(xs, (item.x0 + item.x1) / 2);
    const r = slot(ys, item.baseline - item.style.size * 0.3);
    content[owner[r * cols + c] ?? 0]?.push(item);
  }
  const real = grid.segments.filter((s) => s.real);
  const vertical = coverage(
    real.filter((s) => !s.horizontal),
    xs,
  );
  const horizontal = coverage(
    real.filter((s) => s.horizontal),
    ys,
  );
  const colored = fills.slice(0, MAX_FILLS);
  const rows: Row[] = ys.slice(1).map((y, r) => ({ height: y - (ys[r] ?? 0), cells: [] }));
  const cells: Cell[][] = rows.map(() => []);
  areas.forEach((area, i) => {
    const x0 = xs[area.column] ?? 0;
    const x1 = xs[area.column + area.columns] ?? 0;
    const y0 = ys[area.row] ?? 0;
    const y1 = ys[area.row + area.rows] ?? 0;
    const midX = (x0 + x1) / 2;
    const midY = (y0 + y1) / 2;
    const borders: CellBorders = Object.fromEntries(
      Object.entries({
        top: horizontal(area.row, midX)?.color,
        bottom: horizontal(area.row + area.rows, midX)?.color,
        left: vertical(area.column, midY)?.color,
        right: vertical(area.column + area.columns, midY)?.color,
      }).filter(([, color]) => color !== undefined),
    );
    const fill = fillAt(colored, midX, midY);
    const zone = { left: x0 + 2, right: x1 - 2 };
    const paragraphs = buildParagraphs(buildLines(content[i] ?? []), zone);
    for (let r = area.row; r < area.row + area.rows; r += 1) {
      const start = r === area.row;
      cells[r]?.push({
        column: area.column,
        colSpan: area.columns,
        rowSpan: start ? area.rows : 1,
        merge: area.rows === 1 ? "none" : start ? "start" : "continue",
        paragraphs: start ? paragraphs : [],
        borders,
        ...(fill ? { fill } : {}),
      });
    }
  });
  return {
    kind: "table",
    edges: xs,
    top: ys[0] ?? 0,
    bottom: ys[ys.length - 1] ?? 0,
    rows: rows.map((row, r) => ({
      height: row.height,
      cells: (cells[r] ?? []).sort((a, b) => a.column - b.column),
    })),
  };
}

export function findRuledTables(page: PageInput, items: ReadonlyArray<Item>): RuledResult {
  const grids: Grid[] = [];
  const loose: Segment[] = [];
  for (const group of connectedSegments(mergeCollinear(page.segments))) {
    if (group.every((s) => s.horizontal)) loose.push(...group.filter((s) => s.real));
    else {
      const grid = gridOf(group);
      if (grid) grids.push(grid);
    }
  }
  const area = (g: Grid): number =>
    ((g.xs[g.xs.length - 1] ?? 0) - (g.xs[0] ?? 0)) *
    ((g.ys[g.ys.length - 1] ?? 0) - (g.ys[0] ?? 0));
  // De la más grande a la más chica: una grilla adentro de otra no es otra tabla.
  grids.sort((a, b) => area(b) - area(a));
  const sorted = [...items].sort((a, b) => a.baseline - b.baseline);
  const taken = new Set<Item>();
  const tables: Table[] = [];
  for (const grid of grids) {
    if (tables.length >= MAX_TABLES) break;
    const [x0, x1] = [grid.xs[0] ?? 0, grid.xs[grid.xs.length - 1] ?? 0];
    const [y0, y1] = [grid.ys[0] ?? 0, grid.ys[grid.ys.length - 1] ?? 0];
    const inside: Item[] = [];
    for (let i = lowerBound(sorted, y0 - 2, (s) => s.baseline); i < sorted.length; i += 1) {
      const item = sorted[i];
      if (!item || item.baseline - item.style.size * 0.3 > y1 + 2) {
        if (!item || item.baseline > y1 + 40) break;
        continue;
      }
      const x = (item.x0 + item.x1) / 2;
      const y = item.baseline - item.style.size * 0.3;
      if (!taken.has(item) && x >= x0 - 2 && x <= x1 + 2 && y >= y0 - 2) inside.push(item);
    }
    if (inside.length === 0) continue;
    for (const item of inside) taken.add(item);
    tables.push(buildTable(grid, inside, page.fills));
  }
  return { tables, rest: items.filter((item) => !taken.has(item)), loose };
}

/** Marca como subrayados los textos que tienen un trazo suelto pegado debajo. */
export function underline(items: ReadonlyArray<Item>, loose: ReadonlyArray<Segment>): Item[] {
  const runs = buildLines(items).flatMap(segmentsOf);
  runs.sort((a, b) => a.baseline - b.baseline);
  const marked = new Set<Item>();
  for (const rule of loose) {
    for (let i = lowerBound(runs, rule.pos - 12, (l) => l.baseline); i < runs.length; i += 1) {
      const run = runs[i];
      if (!run || run.baseline > rule.pos + 1) break;
      const below = rule.pos - run.baseline;
      if (below > run.size * 0.3 || rule.from < run.x0 - 2 || rule.to > run.x1 + 2) continue;
      for (const item of run.items) {
        const middle = (item.x0 + item.x1) / 2;
        if (middle >= rule.from && middle <= rule.to) marked.add(item);
      }
    }
  }
  return items.map((item) =>
    marked.has(item) ? { ...item, style: { ...item.style, underline: true } } : item,
  );
}
