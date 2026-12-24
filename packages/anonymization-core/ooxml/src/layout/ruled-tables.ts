/** Tablas con líneas (§6.9.1, paso 5) y subrayados (paso 3). */

import { widthOf } from "./fonts.js";
import { buildLines, segmentsOf } from "./lines.js";
import type { Cell, CellBorders, Row, Table } from "./model.js";
import type { Fill, Item, PageInput, Segment } from "./page-input.js";
import { buildParagraphs } from "./paragraphs.js";
import { connectedSegments, mergeCollinear } from "./rule-grid.js";
import { lowerBound, UnionFind } from "./util.js";

/** Dos trazos más cerca que esto son el mismo borde; en un escaneo, menos que el alto de una letra. */
const SAME_EDGE = 4;
const SAME_EDGE_SCANNED = 8;
const MAX_CELLS = 4000; // más celdas es un plano, no una tabla
const MAX_TABLES = 200;
const MAX_FILLS = 2000;

interface Grid {
  readonly xs: ReadonlyArray<number>;
  readonly ys: ReadonlyArray<number>;
  readonly segments: ReadonlyArray<Segment>;
  readonly same: number; // hasta dónde dos trazos son el mismo borde
}

export interface RuledResult {
  readonly tables: ReadonlyArray<Table>;
  readonly rest: ReadonlyArray<Item>; // los textos que no quedaron en una tabla
  readonly loose: ReadonlyArray<Segment>; // horizontales que no tocan ningún vertical
  readonly drawn: ReadonlyArray<Segment>; // los demás trazos que no arman una tabla
}

function edges(values: ReadonlyArray<number>, same: number): number[] {
  const out: number[] = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last === undefined || value - last > same) out.push(value);
  }
  return out;
}

/** El índice de la celda que contiene value, recortado a las que hay. */
function slot(boundaries: ReadonlyArray<number>, value: number): number {
  const at = lowerBound(boundaries, value, (v) => v) - 1;
  return Math.max(0, Math.min(boundaries.length - 2, at));
}

function gridOf(segments: ReadonlyArray<Segment>, same: number): Grid | undefined {
  const at = (horizontal: boolean): number[] =>
    edges(
      segments.filter((s) => s.horizontal === horizontal).map((s) => s.pos),
      same,
    );
  const [xs, ys] = [at(false), at(true)];
  const cells = (xs.length - 1) * (ys.length - 1);
  if (xs.length < 2 || ys.length < 2 || cells < 2 || cells > MAX_CELLS) return undefined;
  return { xs, ys, segments, same };
}

/** Para cada borde de la grilla, los tramos cubiertos por un trazo. */
function coverage(
  segments: ReadonlyArray<Segment>,
  boundaries: ReadonlyArray<number>,
  same: number,
) {
  const spans: Segment[][] = boundaries.map(() => []);
  for (const s of segments) {
    const at = lowerBound(boundaries, s.pos - same, (v) => v);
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
    grid.same,
  );
  const horizontal = coverage(
    grid.segments.filter((s) => s.horizontal),
    grid.ys,
    grid.same,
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

const NEXT_TO_EDGE = 8; // pt entre el borde de una columna y su texto

/**
 * Una fila sin líneas verticales debajo de una que sí las tiene: cada dato va en
 * su columna si todos los textos empiezan junto a un borde y ninguno lo cruza, hacia
 * ningún lado.
 */
function splitByColumns(area: Region, items: ReadonlyArray<Item>, xs: ReadonlyArray<number>) {
  const whole = [{ area, items }];
  if (area.columns < 2 || area.rows > 1 || items.length < 2) return whole;
  const last = area.column + area.columns;
  const starts = new Set([area.column]);
  for (const segment of buildLines(items).flatMap(segmentsOf)) {
    let at = area.column;
    while (at + 1 < last && (xs[at + 1] ?? 0) <= segment.x0 + 1) at += 1;
    if (at > area.column && segment.x0 - (xs[at] ?? 0) > NEXT_TO_EDGE) return whole;
    starts.add(at);
  }
  const columns = [...starts].sort((a, b) => a - b);
  const parts = columns.map((column, i) => {
    const end = columns[i + 1] ?? last;
    const [from, to] = [xs[column] ?? 0, xs[end] ?? 0];
    return {
      area: { column, row: area.row, columns: end - column, rows: 1 },
      items: items.filter((item) => item.x0 >= from - 1 && item.x0 < to - 1),
      to,
    };
  });
  const crossed = parts.some((part) => part.items.some((item) => item.x1 > part.to + 1));
  // Un texto que empieza antes de la primera zona no quedaría en ninguna.
  const lost = parts.reduce((sum, part) => sum + part.items.length, 0) < items.length;
  return crossed || lost || parts.length < 2 ? whole : parts;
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

/** El texto que no entra en su celda ocupa también la vacía de al lado, si nada las separa. */
function spread(cells: ReadonlyArray<Cell>, xs: ReadonlyArray<number>): Cell[] {
  const out: Cell[] = [];
  for (const cell of cells) {
    const last = out[out.length - 1];
    const space = last ? (xs[last.column + last.colSpan] ?? 0) - (xs[last.column] ?? 0) - 4 : 0;
    if (
      last &&
      cell.paragraphs.length === 0 &&
      cell.merge === "none" &&
      last.merge === "none" &&
      last.fill === cell.fill &&
      !last.borders.right &&
      !cell.borders.left &&
      last.paragraphs.some((p) => p.lineCount === 1 && widthOf(p.spans) > space - 1)
    ) {
      const { right, ...borders } = last.borders;
      out[out.length - 1] = {
        ...last,
        colSpan: last.colSpan + cell.colSpan,
        borders: {
          ...borders,
          ...(cell.borders.right ? { right: cell.borders.right } : right ? { right } : {}),
        },
      };
    } else out.push(cell);
  }
  return out;
}

export function buildTable(
  grid: Grid,
  items: ReadonlyArray<Item>,
  fills: ReadonlyArray<Fill>,
): Table {
  const { xs, ys } = grid;
  const cols = xs.length - 1;
  const merged = regions(grid);
  const owner = new Int32Array(cols * (ys.length - 1));
  merged.forEach((area, i) => {
    for (let r = area.row; r < area.row + area.rows; r += 1) {
      for (let c = area.column; c < area.column + area.columns; c += 1) owner[r * cols + c] = i;
    }
  });
  const content: Item[][] = merged.map(() => []);
  for (const item of items) {
    const c = slot(xs, (item.x0 + item.x1) / 2);
    const r = slot(ys, item.baseline - item.style.size * 0.3);
    content[owner[r * cols + c] ?? 0]?.push(item);
  }
  const areas = merged.flatMap((area, i) => splitByColumns(area, content[i] ?? [], xs));
  const real = grid.segments.filter((s) => s.real);
  const vertical = coverage(
    real.filter((s) => !s.horizontal),
    xs,
    grid.same,
  );
  const horizontal = coverage(
    real.filter((s) => s.horizontal),
    ys,
    grid.same,
  );
  const colored = fills.slice(0, MAX_FILLS);
  const rows: Row[] = ys.slice(1).map((y, r) => ({ height: y - (ys[r] ?? 0), cells: [] }));
  const cells: Cell[][] = rows.map(() => []);
  areas.forEach(({ area, items: own }) => {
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
    const paragraphs = buildParagraphs(buildLines(own), zone);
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
      cells: spread(
        (cells[r] ?? []).sort((a, b) => a.column - b.column),
        xs,
      ),
    })),
  };
}

const OVERLAPPED = 0.8; // en cuerpos: más cerca, un renglón no va debajo del otro

/**
 * Un marco de una sola columna con los renglones de un dato intercalados con los
 * de otro: sus columnas no tienen líneas, y se buscan como en una tabla sin ellas.
 */
function isInterleaved(items: ReadonlyArray<Item>): boolean {
  const lines = buildLines(items);
  return lines.some((line, i) => {
    const above = lines[i - 1];
    if (!above || line.baseline - above.baseline >= OVERLAPPED * line.size) return false;
    return line.x0 > above.x1 || above.x0 > line.x1 || segmentsOf(above).length > 1;
  });
}

export function findRuledTables(page: PageInput, items: ReadonlyArray<Item>): RuledResult {
  const grids: Grid[] = [];
  const loose: Segment[] = [];
  const drawn: Segment[] = [];
  for (const group of connectedSegments(mergeCollinear(page.segments))) {
    if (group.every((s) => s.horizontal)) loose.push(...group.filter((s) => s.real));
    else {
      const grid = gridOf(group, page.scanned ? SAME_EDGE_SCANNED : SAME_EDGE);
      if (grid) grids.push(grid);
      else drawn.push(...group.filter((s) => s.real));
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
    if (inside.length === 0) {
      drawn.push(...grid.segments.filter((s) => s.real));
      continue;
    }
    if (grid.xs.length === 2 && isInterleaved(inside)) {
      const real = grid.segments.filter((s) => s.real);
      loose.push(...real.filter((s) => s.horizontal));
      drawn.push(...real.filter((s) => !s.horizontal));
      continue;
    }
    for (const item of inside) taken.add(item);
    tables.push(buildTable(grid, inside, page.fills));
  }
  return { tables, rest: items.filter((item) => !taken.has(item)), loose, drawn };
}

/** Marca como subrayados los textos que tienen un trazo suelto pegado debajo. */
export function underline(
  items: ReadonlyArray<Item>,
  loose: ReadonlyArray<Segment>,
): { readonly items: Item[]; readonly rest: Segment[] } {
  const runs = buildLines(items).flatMap(segmentsOf);
  runs.sort((a, b) => a.baseline - b.baseline);
  const marked = new Set<Item>();
  const used = new Set<Segment>();
  for (const rule of loose) {
    for (let i = lowerBound(runs, rule.pos - 12, (l) => l.baseline); i < runs.length; i += 1) {
      const run = runs[i];
      if (!run || run.baseline > rule.pos + 1) break;
      const below = rule.pos - run.baseline;
      if (below > run.size * 0.3 || rule.from < run.x0 - 2 || rule.to > run.x1 + 2) continue;
      for (const item of run.items) {
        const middle = (item.x0 + item.x1) / 2;
        if (middle < rule.from || middle > rule.to) continue;
        marked.add(item);
        used.add(rule);
      }
    }
  }
  return {
    items: items.map((item) =>
      marked.has(item) ? { ...item, style: { ...item.style, underline: true } } : item,
    ),
    rest: loose.filter((rule) => !used.has(rule)),
  };
}
