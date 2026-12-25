/**
 * `textChange.ts` — qué parte de un renglón cambió (ADR-285). Módulo puro. Se toca
 * lo menos posible: lo que quedó igual conserva sus letras y su lugar exacto.
 */

/** Una parte del renglón tal como viene en el PDF: un objeto de texto. */
export interface Piece {
  readonly text: string;
  /** Lo que la separa de la anterior y no está escrito en el PDF: un espacio o nada. */
  readonly gap: string;
}

export interface PieceChange {
  /** Las partes `from`..`to` (sin incluir `to`) se reemplazan por `text`. */
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

export const lineText = (pieces: readonly Piece[]): string =>
  pieces.map(({ gap, text }, i) => (i === 0 ? text : gap + text)).join("");

/** `null` si no cambió nada. */
export function changedPieces(pieces: readonly Piece[], next: string): PieceChange | null {
  const old = lineText(pieces);
  if (old === next || pieces.length === 0) return null;
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  pieces.forEach(({ gap, text }, i) => {
    if (i > 0) at += gap.length;
    starts.push(at);
    at += text.length;
    ends.push(at);
  });
  const most = Math.min(old.length, next.length);
  let head = 0;
  while (head < most && old[head] === next[head]) head += 1;
  let tail = 0;
  while (tail < most - head && old[old.length - 1 - tail] === next[next.length - 1 - tail])
    tail += 1;
  // Una parte queda como está solo si lo que la rodea también quedó igual: si no,
  // escribir pegado a ella la partiría en dos letras distintas.
  let from = 0;
  while (from < pieces.length && (starts[from + 1] ?? old.length + 1) <= head) from += 1;
  let to = pieces.length;
  while (to > from && (ends[to - 2] ?? -1) >= old.length - tail) to -= 1;
  if (from === to) {
    if (from > 0) from -= 1;
    else to += 1;
  }
  const start = starts[from] ?? 0;
  const end = ends[to - 1] ?? old.length;
  return { from, to, text: next.slice(start, next.length - (old.length - end)) };
}
