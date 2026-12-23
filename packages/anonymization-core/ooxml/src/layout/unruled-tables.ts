/** Tablas sin líneas (§6.9.1, paso 6). */

import { gapsOf, narrow, zoneOf, type Corridor, type Row } from "./corridors.js";
import { lineText, linesBounds, type Line } from "./lines.js";
import type { Cell, CellBorders, Table } from "./model.js";
import type { Segment } from "./page-input.js";
import { makeParagraph } from "./paragraphs.js";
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
): Table {
  const bounds = linesBounds(rows.map((r) => r.line));
  const edges = [bounds.left, ...corridors.map((c) => (c.from + c.to) / 2), bounds.right];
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
        paragraphs:
          x0 === undefined
            ? []
            : [
                makeParagraph(
                  [
                    {
                      items,
                      x0,
                      x1: items[items.length - 1]?.x1 ?? x0,
                      baseline: row.line.baseline,
                      size,
                    },
                  ],
                  zone,
                ),
              ],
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
  const tables: Table[] = [];
  const rest: Row[] = [];
  for (let i = 0; i < rows.length;) {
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
      else tables.push(toTable(block, corridors, rules));
      i = end;
    } else {
      if (first) rest.push(first);
      i += 1;
    }
  }
  return { tables, rest };
}
