/** Tablas sin líneas (§6.9.1, paso 6). */

import { gapsOf, narrow, zoneOf, type Corridor, type Row } from "./corridors.js";
import { lineText, linesBounds, makeLine, WIDE_GAP, type Line } from "./lines.js";
import type { Cell, CellBorders, Table } from "./model.js";
import type { Segment } from "./page-input.js";
import { buildParagraphs, makeParagraph } from "./paragraphs.js";
import { BULLET, lowerBound, NUMBERED } from "./util.js";

const MIN_ROWS = 3;
const MIN_ROWS_WITH_RULES = 2;
const MAX_PITCH = 3.5; // en cuerpos

function extend(rows: ReadonlyArray<Row>, start: number) {
  const first = rows[start];
  let corridors: Corridor[] = first && first.parts.length > 1 ? gapsOf(first) : [];
  let end = start + 1;
  while (corridors.length > 0 && end < rows.length) {
    const row = rows[end];
    const previous = rows[end - 1];
    if (!row || !previous || row.parts.length < 2) break;
    if (row.line.baseline - previous.line.baseline > MAX_PITCH * row.line.size) break;
    const next = narrow(corridors, row);
    if (next.length === 0) break;
    corridors = next;
    end += 1;
  }
  return { corridors, end };
}

/** Los trazos horizontales que caen entre dos alturas, de una lista ordenada. */
function rulesBetween(rules: ReadonlyArray<Segment>, top: number, bottom: number): Segment[] {
  const out: Segment[] = [];
  for (let i = lowerBound(rules, top, (r) => r.pos); i < rules.length; i += 1) {
    const rule = rules[i];
    if (!rule || rule.pos > bottom) break;
    out.push(rule);
    if (out.length > 50) break;
  }
  return out;
}

function toTable(
  rows: ReadonlyArray<Row>,
  corridors: ReadonlyArray<Corridor>,
  rules: ReadonlyArray<Segment>,
  right: number,
): Table {
  const bounds = linesBounds(rows.map((r) => r.line));
  const edges = [bounds.left, ...corridors.map((c) => (c.from + c.to) / 2), right];
  const height = (row: Row): number => row.line.size * 1.17;
  const tableRows = rows.map((row, r) => {
    const next = rows[r + 1];
    const size = row.line.size;
    const above = rulesBetween(
      rules,
      row.line.baseline - size * 1.6,
      row.line.baseline - size * 0.6,
    );
    const below = rulesBetween(rules, row.line.baseline, row.line.baseline + size * 0.9);
    const borders: CellBorders = {
      ...(above[0] ? { top: above[0].color } : {}),
      ...(below[0] ? { bottom: below[0].color } : {}),
    };
    const parts: Line["items"][number][][] = edges.slice(1).map(() => []);
    for (const part of row.parts) parts[zoneOf(corridors, part)]?.push(...part.items);
    const cells: Cell[] = parts.map((items, column) => {
      const zone = { left: edges[column] ?? 0, right: edges[column + 1] ?? 0 };
      const x0 = items[0]?.x0;
      return {
        column,
        colSpan: 1,
        rowSpan: 1,
        merge: "none",
        borders,
        paragraphs: x0 === undefined ? [] : [makeParagraph([{ ...makeLine(items), size }], zone)],
      };
    });
    return {
      height: next ? next.line.baseline - row.line.baseline : height(row),
      cells,
    };
  });
  const first = rows[0];
  const last = rows[rows.length - 1];
  return {
    kind: "table",
    edges,
    rows: tableRows,
    top: (first?.line.baseline ?? 0) - (first?.line.size ?? 0),
    bottom: (last?.line.baseline ?? 0) + (last?.line.size ?? 0) * 0.3,
  };
}

const CLOSE_PITCH = 1.4; // en cuerpos
const OVERLAPPED = 0.8; // más cerca que esto, dos renglones no van uno debajo del otro

interface Extent {
  readonly x0: number;
  readonly x1: number;
}

/** Los huecos que ningún tramo pisa, entre el primero y el último, de tramos ordenados por `x0`. */
function gapsBetween(sorted: ReadonlyArray<Extent>, minimum: number): Corridor[] {
  const out: Corridor[] = [];
  let right = Number.POSITIVE_INFINITY;
  for (const { x0, x1 } of sorted) {
    if (x0 - right >= minimum) out.push({ from: right, to: x0 });
    right = right === Number.POSITIVE_INFINITY || x1 > right ? x1 : right;
  }
  return out;
}

interface Entry {
  readonly corridors: ReadonlyArray<Corridor>;
  readonly end: number;
  readonly overlapped: boolean;
}

interface Block {
  readonly x0: number;
  x1: number;
}

/** Suma un tramo a bloques ordenados que no se tocan; dice si cambió lo que ocupan. */
function cover(blocks: Block[], { x0, x1 }: Line): boolean {
  let at = lowerBound(blocks, x0, (b) => b.x0);
  const before = blocks[at - 1];
  let block: Block;
  if (before && before.x1 >= x0) {
    // Adentro de lo ya ocupado: nada cambia.
    if (x1 <= before.x1) return false;
    block = before;
    block.x1 = Math.max(block.x1, x1);
    at -= 1;
  } else {
    block = { x0, x1 };
    blocks.splice(at, 0, block);
  }
  let next = at + 1;
  for (let other = blocks[next]; other && other.x0 <= block.x1; other = blocks[++next]) {
    block.x1 = Math.max(block.x1, other.x1);
  }
  if (next > at + 1) blocks.splice(at + 1, next - at - 1);
  return true;
}

/** Los renglones que siguen pegados a uno: los de una misma fila con celdas de varios renglones. */
function entryAt(rows: ReadonlyArray<Row>, start: number): Entry {
  const parts = rows[start]?.parts ?? [];
  let corridors: ReadonlyArray<Corridor> = gapsBetween(
    [...parts].sort((a, b) => a.x0 - b.x0),
    0,
  );
  // Lo que ocupan los tramos vistos: cada renglón se suma sin recorrer de nuevo los anteriores.
  const blocks: Block[] = [];
  for (const part of parts) cover(blocks, part);
  let end = start + 1;
  let overlapped = false;
  let measured = 0; // el hueco mínimo con el que se calcularon los pasillos
  for (; end < rows.length; end += 1) {
    const [row, previous] = [rows[end], rows[end - 1]];
    if (!row || !previous) break;
    const pitch = row.line.baseline - previous.line.baseline;
    const size = Math.min(row.line.size, previous.line.size);
    if (pitch > CLOSE_PITCH * size) break;
    let changed = false;
    for (const part of row.parts) changed = cover(blocks, part) || changed;
    const minimum = WIDE_GAP * row.line.size;
    if (changed || minimum !== measured) {
      const next = gapsBetween(blocks, minimum);
      if (next.length === 0) break;
      corridors = next;
      measured = minimum;
    }
    overlapped ||= pitch < OVERLAPPED * size;
  }
  return { corridors, end, overlapped };
}

/**
 * Desde qué renglones queda por delante alguno pisado por el anterior, antes de un
 * blanco grande. Sin ninguno no puede salir una tabla y no hace falta recorrerlos.
 */
function overlapsAhead(rows: ReadonlyArray<Row>): ReadonlyArray<boolean> {
  const ahead = rows.map(() => false);
  for (let at = rows.length - 2; at >= 0; at -= 1) {
    const [row, next] = [rows[at], rows[at + 1]];
    if (!row || !next) continue;
    const pitch = next.line.baseline - row.line.baseline;
    if (pitch > MAX_PITCH * next.line.size) continue;
    ahead[at] =
      pitch < OVERLAPPED * Math.min(next.line.size, row.line.size) || (ahead[at + 1] ?? false);
  }
  return ahead;
}

/**
 * Filas con los renglones de una celda intercalados con los de otra, como una
 * fecha en dos renglones al lado de un texto a otra altura. Uno debajo del otro
 * no entrarían.
 */
function overlappedTable(
  rows: ReadonlyArray<Row>,
  start: number,
  rules: ReadonlyArray<Segment>,
  right: number,
  entryFrom: (at: number) => Entry,
): { readonly table: Table; readonly end: number } | undefined {
  const entries: Array<readonly [from: number, to: number]> = [];
  let corridors: ReadonlyArray<Corridor> = [];
  let accepted = 0;
  let acceptedCorridors = corridors;
  for (let at = start; at < rows.length;) {
    const entry = entryFrom(at);
    if (entry.corridors.length === 0) break;
    const size = rows[at]?.line.size ?? 10;
    const gap = (rows[at]?.line.baseline ?? 0) - (rows[at - 1]?.line.baseline ?? 0);
    if (entries.length > 0 && gap > MAX_PITCH * size) break;
    const next =
      entries.length === 0
        ? entry.corridors
        : rows.slice(at, entry.end).reduce<ReadonlyArray<Corridor>>(narrow, corridors);
    if (next.length === 0) break;
    corridors = next;
    entries.push([at, entry.end]);
    if (entry.overlapped) [accepted, acceptedCorridors] = [entries.length, next];
    at = entry.end;
  }
  const end = entries[accepted - 1]?.[1];
  if (end === undefined) return undefined;
  const own = entries.slice(0, accepted);
  const bounds = linesBounds(rows.slice(start, end).map((r) => r.line));
  const middles = acceptedCorridors.map((c) => (c.from + c.to) / 2);
  const columns = [bounds.left, ...middles, right];
  const lineAt = (i: number): Line | undefined => rows[i]?.line;
  const top = (from: number): number =>
    (lineAt(from)?.baseline ?? 0) - (lineAt(from)?.size ?? 0) * 0.95;
  const bottom = (to: number): number =>
    (lineAt(to - 1)?.baseline ?? 0) + (lineAt(to - 1)?.size ?? 0) * 0.25;
  const tableRows = own.map(([from, to], i) => {
    const above = rulesBetween(rules, top(from) - 8, top(from) + 2)[0];
    const below = rulesBetween(rules, bottom(to) - 1, bottom(to) + 10)[0];
    const borders: CellBorders = {
      ...(above ? { top: above.color } : {}),
      ...(below ? { bottom: below.color } : {}),
    };
    const lines: Line[][] = middles.map(() => []);
    lines.push([]);
    for (const row of rows.slice(from, to)) {
      const parts: Line["items"][number][][] = lines.map(() => []);
      for (const part of row.parts) parts[zoneOf(acceptedCorridors, part)]?.push(...part.items);
      parts.forEach((items, c) => {
        if (items.length > 0) lines[c]?.push(makeLine(items));
      });
    }
    const next = own[i + 1];
    return {
      height: (next ? top(next[0]) : bottom(to)) - top(from),
      cells: lines.map((cell, column): Cell => {
        const zone = { left: columns[column] ?? 0, right: columns[column + 1] ?? 0 };
        const paragraphs = buildParagraphs(cell, zone);
        return { column, colSpan: 1, rowSpan: 1, merge: "none", borders, paragraphs };
      }),
    };
  });
  return {
    table: {
      kind: "table",
      edges: columns,
      rows: tableRows,
      top: top(start),
      bottom: bottom(end),
    },
    end,
  };
}

function isList(rows: ReadonlyArray<Row>): boolean {
  return rows.every((row) => {
    const text = row.parts[0] ? lineText(row.parts[0]) : "";
    return BULLET.test(text) || NUMBERED.test(text);
  });
}

export function findUnruledTables(
  rows: ReadonlyArray<Row>,
  loose: ReadonlyArray<Segment>,
): { tables: Table[]; rest: Row[] } {
  const rules = [...loose].sort((a, b) => a.pos - b.pos);
  // La última columna llega hasta el borde del texto de la hoja: así no parte sus renglones.
  const { right } = linesBounds(rows.map((row) => row.line));
  const tables: Table[] = [];
  const rest: Row[] = [];
  const ahead = overlapsAhead(rows);
  // Lo que se pega a cada renglón no depende de desde dónde se llegó: se mira una vez.
  const entries = new Map<number, Entry>();
  const entryFrom = (at: number): Entry => {
    const entry = entries.get(at) ?? entryAt(rows, at);
    entries.set(at, entry);
    return entry;
  };
  for (let i = 0; i < rows.length;) {
    const overlapped = ahead[i] ? overlappedTable(rows, i, rules, right, entryFrom) : undefined;
    if (overlapped) {
      tables.push(overlapped.table);
      i = overlapped.end;
      continue;
    }
    const { corridors, end } = extend(rows, i);
    const block = rows.slice(i, end);
    const first = block[0];
    const last = block[block.length - 1];
    let needed = MIN_ROWS;
    if (first && last) {
      const around = rulesBetween(
        rules,
        first.line.baseline - first.line.size * 2,
        last.line.baseline + last.line.size,
      );
      if (around.length > 0) needed = MIN_ROWS_WITH_RULES;
    }
    if (corridors.length > 0 && block.length >= needed) {
      if (isList(block)) rest.push(...block);
      else tables.push(toTable(block, corridors, rules, right));
      i = end;
    } else {
      if (first) rest.push(first);
      i += 1;
    }
  }
  return { tables, rest };
}
