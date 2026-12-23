/**
 * Qué trazos se tocan. Los colineales se funden y después se dibujan en una
 * grilla: el costo depende del tamaño de la página y no de la cantidad de
 * pares, así un plano con decenas de miles de trazos no es cuadrático.
 */

import type { Segment } from "./page-input.js";
import { maxOf, UnionFind } from "./util.js";

const TOUCH = 2.5;
const COLLINEAR = 1.5;
const MAX_CELLS = 4_000_000;

export function mergeCollinear(segments: ReadonlyArray<Segment>): Segment[] {
  const buckets = new Map<string, Segment[]>();
  for (const s of segments) {
    const key = `${s.horizontal}|${s.real}|${Math.round(s.pos / COLLINEAR)}`;
    const list = buckets.get(key);
    if (list) list.push(s);
    else buckets.set(key, [s]);
  }
  const out: Segment[] = [];
  for (const list of buckets.values()) {
    list.sort((a, b) => a.from - b.from);
    let current: Segment | undefined;
    for (const s of list) {
      if (current && s.from <= current.to + TOUCH) {
        current = { ...current, to: Math.max(current.to, s.to) };
      } else {
        if (current) out.push(current);
        current = s;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

/** Los grupos de trazos conectados. Recibe los trazos ya fundidos. */
export function connectedSegments(segments: ReadonlyArray<Segment>): Segment[][] {
  const extentX = maxOf(
    segments.map((s) => (s.horizontal ? s.to : s.pos)),
    0,
  );
  const extentY = maxOf(
    segments.map((s) => (s.horizontal ? s.pos : s.to)),
    0,
  );
  let cell = 3;
  while ((extentX / cell + 3) * (extentY / cell + 3) > MAX_CELLS) cell *= 2;
  const cols = Math.ceil(Math.max(0, extentX) / cell) + 3;
  const rows = Math.ceil(Math.max(0, extentY) / cell) + 3;
  const grid = new Int32Array(cols * rows); // índice del trazo horizontal + 1
  const clamp = (value: number, limit: number): number =>
    Math.max(0, Math.min(limit - 1, Math.floor(value / cell)));
  const sets = new UnionFind(segments.length);

  segments.forEach((s, i) => {
    if (!s.horizontal) return;
    const y = clamp(s.pos, rows);
    for (let x = clamp(s.from, cols), end = clamp(s.to, cols); x <= end; x += 1) {
      const at = y * cols + x;
      const other = grid[at] ?? 0;
      if (other === 0) grid[at] = i + 1;
      else sets.union(i, other - 1);
    }
  });
  segments.forEach((v, i) => {
    if (v.horizontal) return;
    const x = clamp(v.pos, cols);
    const end = clamp(v.to + TOUCH, rows);
    for (let y = clamp(v.from - TOUCH, rows); y <= end; y += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const other = grid[y * cols + Math.max(0, Math.min(cols - 1, x + dx))] ?? 0;
        const h = other === 0 ? undefined : segments[other - 1];
        if (h && touches(h, v)) sets.union(i, other - 1);
      }
    }
  });

  const groups = new Map<number, Segment[]>();
  segments.forEach((s, i) => {
    const root = sets.find(i);
    const list = groups.get(root);
    if (list) list.push(s);
    else groups.set(root, [s]);
  });
  return [...groups.values()];
}

function touches(h: Segment, v: Segment): boolean {
  return (
    v.pos >= h.from - TOUCH &&
    v.pos <= h.to + TOUCH &&
    h.pos >= v.from - TOUCH &&
    h.pos <= v.to + TOUCH
  );
}
