/** De renglones a párrafos (§6.9.1, paso 8). */

import { LEADER } from "./leaders.js";
import { lineSpans, lineText, pushSpan, segmentsOf, type Line } from "./lines.js";
import type { Align, Paragraph, Span } from "./model.js";
import { BULLET, maxOf, median, minOf, NUMBERED } from "./util.js";

export interface Zone {
  readonly left: number;
  readonly right: number;
}

const MIN_PITCH = 0.8; // en cuerpos
const TIGHT_PITCH = 1.9;
const LOOSE_PITCH = 3; // un texto a doble espacio
const SAME_EDGE = 3;
const MIN_BLOCK = 3; // renglones
const MIN_WIDTH = 0.4; // de la zona: una lista de rótulos cortos no es un párrafo

function isCentered(line: Line, zone: Zone): boolean {
  const width = zone.right - zone.left;
  const before = line.x0 - zone.left;
  return (
    Math.abs(before - (zone.right - line.x1)) < Math.max(6, width * 0.02) && before > width * 0.04
  );
}

function isRightAligned(line: Line, zone: Zone): boolean {
  return zone.right - line.x1 < 4 && line.x0 - zone.left > (zone.right - zone.left) * 0.25;
}

function firstWordWidth(line: Line): number {
  const item = line.items[0];
  if (!item) return 0;
  const word = item.text.trim().split(/\s+/)[0] ?? "";
  return ((item.x1 - item.x0) * word.length) / Math.max(1, item.text.length);
}

const sameBlock = (a: Line, b: Line): boolean => {
  const pitch = b.baseline - a.baseline;
  return Math.abs(a.size - b.size) < 0.6 && pitch > 0 && pitch < LOOSE_PITCH * a.size;
};

/** El borde derecho de un bloque: hasta donde llegan sus renglones cuando siguen en el otro. */
function rightEdge(block: ReadonlyArray<Line>): number | undefined {
  if (block.length < MIN_BLOCK) return undefined;
  const rights = block.map((line) => line.x1);
  const near = (edge: number): number =>
    rights.filter((x1) => Math.abs(edge - x1) <= SAME_EDGE).length;
  const common = rights.reduce((best, x1) => (near(x1) > near(best) ? x1 : best), 0);
  const widest = maxOf(rights, 0);
  // Un renglón que se pasa, como un pie, no ensancha el texto de arriba.
  const candidates = near(common) >= MIN_BLOCK ? [widest, common] : [widest];
  return candidates.find((edge) => {
    const full = block.slice(1).filter((next, i) => {
      const line = block[i];
      if (!line || line.x1 > edge + SAME_EDGE) return false;
      return line.x1 + line.size * 0.25 + firstWordWidth(next) > edge - 1;
    });
    return full.length * 2 >= block.length - 1;
  });
}

/**
 * La caja de cada renglón. Un sello o un pie más anchos que el texto no pueden
 * decidir si un renglón está lleno, centrado o justificado.
 */
function zonesFor(lines: ReadonlyArray<Line>, zone: Zone): Zone[] {
  const blocks: Line[][] = [];
  for (const line of lines) {
    const block = blocks[blocks.length - 1];
    const last = block?.[block.length - 1];
    if (block && last && sameBlock(last, line)) block.push(line);
    else blocks.push([line]);
  }
  const edges = blocks.map((block) => {
    const edge = rightEdge(block);
    const wide = (edge ?? 0) - zone.left >= MIN_WIDTH * (zone.right - zone.left);
    const right = wide ? edge : undefined;
    const left = minOf(
      block.map((line) => line.x0),
      zone.left,
    );
    return right === undefined ? undefined : { left, right };
  });
  // La del bloque con más renglones vale para los sueltos que entran en ella.
  let usual: Zone | undefined;
  let most = 0;
  blocks.forEach((block, i) => {
    const edge = edges[i];
    if (edge && block.length > most) [usual, most] = [edge, block.length];
  });
  const fits = (line: Line, box: Zone | undefined): box is Zone =>
    box !== undefined && line.x0 >= box.left - SAME_EDGE && line.x1 <= box.right + SAME_EDGE;
  return blocks.flatMap((block, i) =>
    block.map((line) => [edges[i], usual].find((box) => fits(line, box)) ?? zone),
  );
}

/** Lleno: la primera palabra del renglón siguiente no entraba en este. */
function isFull(previous: Line, next: Line, zone: Zone): boolean {
  const needed = previous.size * 0.25 + firstWordWidth(next);
  const offCenter = isCentered(previous, zone) || isRightAligned(previous, zone);
  if (offCenter) return previous.x1 - previous.x0 + needed > zone.right - zone.left - 1;
  return previous.x1 + needed > zone.right - 1;
}

function continues(group: ReadonlyArray<Line>, next: Line, zone: Zone): boolean {
  const first = group[0];
  const last = group[group.length - 1];
  if (!first || !last) return false;
  const pitch = next.baseline - last.baseline;
  // Más cerca que eso no va debajo: es otra cosa a una altura parecida.
  if (Math.abs(last.size - next.size) >= 0.6 || pitch < MIN_PITCH * last.size) return false;
  // A doble espacio, solo si el renglón llega al borde: si no, son renglones sueltos.
  const reaches = zone.right - last.x1 <= SAME_EDGE;
  if (pitch >= last.size * (reaches ? LOOSE_PITCH : TIGHT_PITCH)) return false;
  const second = group[1];
  if (second && Math.abs(pitch - (second.baseline - first.baseline)) >= last.size * 0.35) {
    return false;
  }
  const text = lineText(next);
  if (BULLET.test(text) || NUMBERED.test(text)) return false;
  // Una línea de puntos para completar es un renglón de formulario.
  if (LEADER.test(lineText(last))) return false;
  // Un título centrado debajo de un renglón lleno no es su continuación.
  const aligned = [last, next].every((l) => isCentered(l, zone) || isRightAligned(l, zone));
  // Una sangría abre párrafo. En una lista, el segundo renglón va más adentro.
  const inList = BULLET.test(lineText(first)) || NUMBERED.test(lineText(first));
  // Un renglón con huecos de columna es una fila: el que sigue no es su continuación.
  if (!inList && [last, next].some((l) => segmentsOf(l).length > 1)) return false;
  if (!aligned && !inList && next.x0 - last.x0 > next.size * 0.7) return false;
  return isFull(last, next, zone);
}

function joinedSpans(lines: ReadonlyArray<Line>): { spans: Span[]; tabs: number[] } {
  const spans: Span[] = [];
  const tabs: number[] = [];
  lines.forEach((line) => {
    const own = lineSpans(line);
    tabs.push(...own.tabs);
    const last = spans[spans.length - 1];
    const nextText = own.spans[0]?.text ?? "";
    if (last) {
      // Una palabra partida con guión se une si sigue en minúscula.
      if (/\p{L}[-\u00ad]$/u.test(last.text) && /^\p{Ll}/u.test(nextText)) {
        spans[spans.length - 1] = { ...last, text: last.text.slice(0, -1) };
      } else if (!/\s$/.test(last.text)) {
        spans[spans.length - 1] = { ...last, text: `${last.text} ` };
      }
    }
    for (const span of own.spans) pushSpan(spans, span);
  });
  return { spans, tabs };
}

function alignmentOf(lines: ReadonlyArray<Line>, zone: Zone): Align {
  if (lines.every((l) => isCentered(l, zone))) return "center";
  if (lines.every((l) => isRightAligned(l, zone))) return "right";
  const full = lines.length > 1 && lines.slice(0, -1).every((l) => zone.right - l.x1 < 5);
  return full ? "both" : "left";
}

export function makeParagraph(lines: ReadonlyArray<Line>, zone: Zone): Paragraph {
  const first = lines[0];
  const last = lines[lines.length - 1];
  const size = first?.size ?? 10;
  const pitch =
    lines.length > 1
      ? median(lines.slice(1).map((l, i) => l.baseline - (lines[i]?.baseline ?? 0)))
      : size * 1.17;
  const align = alignmentOf(lines, zone);
  const { spans, tabs } = joinedSpans(lines);
  const text = first ? lineText(first) : "";
  const list = BULLET.test(text) ? "bullet" : NUMBERED.test(text) ? "number" : undefined;
  const centered = align === "center" || align === "right";
  let left = centered
    ? zone.left
    : minOf(
        lines.slice(1).map((l) => l.x0),
        first?.x0 ?? zone.left,
      );
  let firstLine = centered || lines.length < 2 ? 0 : (first?.x0 ?? left) - left;
  // Sangría francesa: el texto que sigue a la viñeta queda alineado.
  if (list && !centered) {
    const markerEnd = first?.items[1]?.x0;
    if (lines.length === 1 && markerEnd !== undefined && first) {
      left = markerEnd;
      firstLine = first.x0 - markerEnd;
    }
  }
  return {
    kind: "paragraph",
    spans,
    tabs,
    align,
    zoneLeft: zone.left,
    zoneRight: zone.right,
    indent: Math.max(0, left - zone.left),
    firstLine,
    lineHeight: pitch,
    lineCount: lines.length,
    size,
    top: (first?.baseline ?? 0) - pitch * 0.8,
    bottom: (last?.baseline ?? 0) + pitch * 0.2,
    ...(list ? { list } : {}),
    ...(lines.length > 1 ? { lines: lines.map((line) => lineSpans(line).spans) } : {}),
    source: lines,
  };
}

export function buildParagraphs(lines: ReadonlyArray<Line>, zone: Zone): Paragraph[] {
  const zones = zonesFor(lines, zone);
  const groups: Array<{ readonly lines: Line[]; readonly zone: Zone }> = [];
  lines.forEach((line, i) => {
    const own = zones[i] ?? zone;
    const group = groups[groups.length - 1];
    if (group && group.zone.right === own.right && continues(group.lines, line, group.zone)) {
      group.lines.push(line);
    } else groups.push({ lines: [line], zone: own });
  });
  return groups.map((group) => makeParagraph(group.lines, group.zone));
}
