/** Texto en dos o tres columnas (§6.9.1, paso 7). */

import { gapsOf, narrow, zoneOf, type Corridor, type Row } from "./corridors.js";
import { lineText, linesBounds, makeLine, type Line } from "./lines.js";
import type { Columns } from "./model.js";
import { buildParagraphs } from "./paragraphs.js";
import { median } from "./util.js";

const MIN_LINES = 8;
const MIN_WIDTH = 0.25;
const MIN_WORDS = 4;

interface Candidate {
  readonly start: number;
  readonly end: number;
  readonly block: Columns | undefined;
}

function zonesOf(rows: ReadonlyArray<Row>, corridors: ReadonlyArray<Corridor>): Line[][] {
  const zones: Line[][] = Array.from({ length: corridors.length + 1 }, () => []);
  for (const row of rows) {
    const own: Line["items"][number][][] = zones.map(() => []);
    for (const part of row.parts) own[zoneOf(corridors, part)]?.push(...part.items);
    own.forEach((items, i) => {
      if (items.length > 0) zones[i]?.push(makeLine(items));
    });
  }
  return zones;
}

function isProse(zone: ReadonlyArray<Line>, pageWidth: number): boolean {
  const { left, right } = linesBounds(zone);
  return (
    zone.length >= MIN_LINES &&
    right - left >= MIN_WIDTH * pageWidth &&
    median(zone.map((l) => lineText(l).split(/\s+/).length)) >= MIN_WORDS
  );
}

/** El bloque más largo de renglones, desde `start`, que respeta los pasillos. */
function tryColumns(
  rows: ReadonlyArray<Row>,
  start: number,
  floor: number,
  pageWidth: number,
): Candidate {
  const first = rows[start];
  let corridors = first ? gapsOf(first) : [];
  if (corridors.length === 0) return { start, end: start + 1, block: undefined };
  let end = start + 1;
  for (; end < rows.length; end += 1) {
    const row = rows[end];
    if (!row) break;
    const next = narrow(corridors, row);
    if (next.length === 0) break;
    corridors = next;
  }
  // Hacia arriba: una columna puede empezar antes que la otra.
  let top = start;
  while (top > floor) {
    const row = rows[top - 1];
    const next = row ? narrow(corridors, row) : [];
    if (next.length === 0) break;
    corridors = next;
    top -= 1;
  }
  const zones = zonesOf(rows.slice(top, end), corridors);
  if (zones.length > 3 || !zones.every((z) => isProse(z, pageWidth))) {
    return { start: top, end, block: undefined };
  }
  const columns = zones.map((lines) => {
    const zone = linesBounds(lines);
    return { ...zone, paragraphs: buildParagraphs(lines, zone) };
  });
  const paragraphs = columns.flatMap((c) => c.paragraphs);
  return {
    start: top,
    end,
    block: {
      kind: "columns",
      columns,
      top: Math.min(...columns.map((c) => c.paragraphs[0]?.top ?? 0)),
      bottom: paragraphs.reduce((max, p) => Math.max(max, p.bottom), 0),
    },
  };
}

export function findColumns(
  rows: ReadonlyArray<Row>,
  pageWidth: number,
): { blocks: Columns[]; rest: Row[] } {
  const blocks: Columns[] = [];
  const rest = [...rows];
  // Lo ya rechazado no se vuelve a recorrer hacia arriba.
  let floor = 0;
  for (let i = 0; i < rest.length;) {
    const { start, end, block } = tryColumns(rest, i, floor, pageWidth);
    if (block) {
      blocks.push(block);
      rest.splice(start, end - start);
      i = start;
      floor = start;
    } else {
      if (end > i + 1) floor = end;
      i = end;
    }
  }
  return { blocks, rest };
}
