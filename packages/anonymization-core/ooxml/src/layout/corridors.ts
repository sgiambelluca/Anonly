/** Los pasillos vacíos que separan columnas de un bloque de renglones. */

import { segmentsOf, WIDE_GAP, type Line } from "./lines.js";

export interface Corridor {
  readonly from: number;
  readonly to: number;
}

export interface Row {
  readonly line: Line;
  readonly parts: ReadonlyArray<Line>;
}

const MAX_CORRIDORS = 40; // una tabla más ancha no se busca

export function toRows(lines: ReadonlyArray<Line>): Row[] {
  return lines.map((line) => ({ line, parts: segmentsOf(line) }));
}

export function gapsOf(row: Row): Corridor[] {
  const gaps = row.parts.slice(1).map((part, i) => ({ from: row.parts[i]?.x1 ?? 0, to: part.x0 }));
  if (gaps.length <= MAX_CORRIDORS) return gaps;
  return gaps
    .sort((a, b) => b.to - b.from - (a.to - a.from))
    .slice(0, MAX_CORRIDORS)
    .sort((a, b) => a.from - b.from);
}

/** Lo que queda de cada pasillo después de restarle los tramos de un renglón. */
export function narrow(corridors: ReadonlyArray<Corridor>, row: Row): Corridor[] {
  const minimum = WIDE_GAP * row.line.size;
  const out: Corridor[] = [];
  let first = 0;
  for (const corridor of corridors) {
    while ((row.parts[first]?.x1 ?? Number.POSITIVE_INFINITY) <= corridor.from) first += 1;
    let from = corridor.from;
    let best: Corridor | undefined;
    const keep = (to: number): void => {
      if (to - from >= minimum && (!best || to - from > best.to - best.from)) best = { from, to };
    };
    for (let i = first; i < row.parts.length; i += 1) {
      const part = row.parts[i];
      if (!part || part.x0 >= corridor.to) break;
      keep(part.x0);
      from = Math.max(from, part.x1);
    }
    keep(corridor.to);
    if (best) out.push(best);
  }
  return out;
}

/** En qué columna cae un tramo, según su centro. */
export function zoneOf(corridors: ReadonlyArray<Corridor>, part: Line): number {
  const middle = (part.x0 + part.x1) / 2;
  let zone = 0;
  for (const c of corridors) if (middle > (c.from + c.to) / 2) zone += 1;
  return zone;
}
