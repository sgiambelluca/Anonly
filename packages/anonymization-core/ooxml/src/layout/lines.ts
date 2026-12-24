/** Renglones y sus pedazos (§6.9.1, paso 3). */

import type { Span, TextStyle } from "./model.js";
import type { Item } from "./page-input.js";
import { maxOf, minOf } from "./util.js";

export interface Line {
  readonly items: ReadonlyArray<Item>; // de izquierda a derecha
  readonly x0: number;
  readonly x1: number;
  readonly baseline: number;
  readonly size: number; // el cuerpo más grande del renglón
  readonly wideGap: number; // el hueco que separa celdas
}

const SAME_BASELINE = 0.35;
export const WIDE_GAP = 1.2; // en cuerpos: separa celdas y columnas
const SAME_GAP = 0.5;
const SAME_GAP_MEASURED = 0.15; // en cuerpos: el OCR no ubica las palabras con exactitud
const JUSTIFIED_SHARE = 0.6;

/**
 * Desde qué hueco se separan celdas. En un renglón justificado con pocas palabras
 * los espacios pueden ser anchos, pero son todos iguales aunque las palabras no
 * midan lo mismo: ahí hace falta un hueco más grande que ese.
 */
function wideGapOf(items: ReadonlyArray<Item>, size: number): number {
  const wide = WIDE_GAP * size;
  const gaps = items.slice(1).map((item, i) => item.x0 - (items[i]?.x1 ?? item.x0));
  const space = minOf(gaps, 0);
  if (space < size || gaps.length < 2) return wide;
  const slack = items.some((item) => item.measured) ? SAME_GAP_MEASURED * size : SAME_GAP;
  const same = gaps.filter((gap) => gap - space <= slack).length;
  const widths = items.map((item) => item.x1 - item.x0);
  const varied = maxOf(widths, 0) - minOf(widths, 0) > size;
  const justified = varied && same >= 2 && same >= gaps.length * JUSTIFIED_SHARE;
  return justified ? Math.max(wide, space * 1.5) : wide;
}

export function makeLine(items: ReadonlyArray<Item>): Line {
  const sorted = [...items].sort((a, b) => a.x0 - b.x0);
  const size = maxOf(
    sorted.map((i) => i.style.size),
    10,
  );
  return {
    items: sorted,
    x0: sorted[0]?.x0 ?? 0,
    x1: maxOf(
      sorted.map((i) => i.x1),
      0,
    ),
    baseline: sorted[0]?.baseline ?? 0,
    size,
    wideGap: wideGapOf(sorted, size),
  };
}

export function buildLines(items: ReadonlyArray<Item>): Line[] {
  const groups: Array<{ readonly baseline: number; size: number; readonly items: Item[] }> = [];
  for (const item of [...items].sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0)) {
    // Ordenados por línea de base, solo los últimos renglones pueden recibirlo.
    let target: (typeof groups)[number] | undefined;
    for (let i = groups.length - 1; i >= 0 && i >= groups.length - 3; i -= 1) {
      const group = groups[i];
      if (!group) continue;
      const limit = SAME_BASELINE * Math.min(group.size, item.style.size);
      if (Math.abs(group.baseline - item.baseline) <= limit) {
        target = group;
        break;
      }
    }
    if (target) {
      target.items.push(item);
      target.size = Math.min(target.size, item.style.size);
    } else groups.push({ baseline: item.baseline, size: item.style.size, items: [item] });
  }
  return groups.map((group) => makeLine(group.items));
}

/** Los tramos de un renglón separados por un hueco ancho. */
export function segmentsOf(line: Line): Line[] {
  const out: Item[][] = [];
  let right = Number.NEGATIVE_INFINITY;
  for (const item of line.items) {
    if (out.length === 0 || item.x0 - right >= line.wideGap) out.push([item]);
    else out[out.length - 1]?.push(item);
    right = Math.max(right, item.x1);
  }
  return out.map(makeLine);
}

export function sameStyle(a: TextStyle, b: TextStyle): boolean {
  return (
    a.fontName === b.fontName &&
    a.fontFamily === b.fontFamily &&
    Math.abs(a.size - b.size) < 0.6 &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.color === b.color
  );
}

export function pushSpan(spans: Span[], span: Span): void {
  const last = spans[spans.length - 1];
  if (
    last &&
    last.url === span.url &&
    !last.pageNumber &&
    !span.pageNumber &&
    sameStyle(last.style, span.style)
  ) {
    spans[spans.length - 1] = { ...last, text: last.text + span.text };
  } else spans.push(span);
}

/** El texto de un renglón con sus espacios y, en cada hueco ancho, una tabulación. */
export function lineSpans(line: Line): { spans: Span[]; tabs: number[] } {
  const spans: Span[] = [];
  const tabs: number[] = [];
  let previous: Item | undefined;
  for (const item of line.items) {
    let prefix = "";
    if (previous) {
      const gap = item.x0 - previous.x1;
      if (gap >= line.wideGap) {
        prefix = "\t";
        tabs.push(item.x0);
      } else if (gap > 0.1 * item.style.size && !/\s$/.test(previous.text)) {
        prefix = /^\s/.test(item.text) ? "" : " ";
      }
    }
    const text = prefix + (previous ? item.text : item.text.replace(/^\s+/, ""));
    pushSpan(spans, { text, style: item.style, ...(item.url ? { url: item.url } : {}) });
    previous = item;
  }
  return { spans, tabs };
}

export function lineText(line: Line): string {
  return lineSpans(line)
    .spans.map((s) => s.text)
    .join("")
    .trim();
}

export function linesBounds(lines: ReadonlyArray<Line>): { left: number; right: number } {
  return {
    left: minOf(
      lines.map((l) => l.x0),
      0,
    ),
    right: maxOf(
      lines.map((l) => l.x1),
      0,
    ),
  };
}
