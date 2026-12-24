/**
 * La búsqueda de diferencias de Myers (`Convert_Engine.md` §6.19, pasos 3 y 4),
 * en espacio lineal: se busca el tramo del medio y se repite a cada lado, sin
 * guardar la traza.
 */

export interface Hunk {
  readonly aFrom: number;
  readonly aTo: number;
  readonly bFrom: number;
  readonly bTo: number;
}

type Equals = (i: number, j: number) => boolean;

/** Pasado este número de cambios no se busca: se parte por párrafos. */
export const MAX_EDITS = 20_000;

interface Split {
  readonly x: number;
  readonly y: number;
}

/**
 * Por dónde pasa el camino más corto a la mitad. `null`: no hay nada en común.
 * `undefined`: hacen falta más de `cap` cambios.
 */
function middle(range: Hunk, equals: Equals, cap: number): Split | null | undefined {
  const { aFrom, bFrom } = range;
  const n = range.aTo - aFrom;
  const m = range.bTo - bFrom;
  const whole = Math.ceil((n + m) / 2);
  const limit = Math.min(whole, Math.ceil(cap / 2) + 1);
  const offset = limit;
  const size = 2 * limit + 2;
  const forward = new Int32Array(size).fill(-1);
  const backward = new Int32Array(size).fill(-1);
  forward[offset + 1] = 0;
  backward[offset + 1] = 0;
  const delta = n - m;
  const odd = delta % 2 !== 0;
  // Las diagonales que ya se salieron de la grilla no se vuelven a recorrer.
  let [start1, end1, start2, end2] = [0, 0, 0, 0];
  for (let d = 0; d < limit; d += 1) {
    for (let k = -d + start1; k <= d - end1; k += 2) {
      const at = offset + k;
      const down = k === -d || (k !== d && (forward[at - 1] ?? -1) < (forward[at + 1] ?? -1));
      let x = down ? (forward[at + 1] ?? 0) : (forward[at - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && equals(aFrom + x, bFrom + y)) {
        x += 1;
        y += 1;
      }
      forward[at] = x;
      if (x > n) end1 += 2;
      else if (y > m) start1 += 2;
      else if (odd) {
        const other = offset + delta - k;
        const reach = other >= 0 && other < size ? (backward[other] ?? -1) : -1;
        if (reach !== -1 && x >= n - reach) return { x, y };
      }
    }
    for (let k = -d + start2; k <= d - end2; k += 2) {
      const at = offset + k;
      const down = k === -d || (k !== d && (backward[at - 1] ?? -1) < (backward[at + 1] ?? -1));
      let x = down ? (backward[at + 1] ?? 0) : (backward[at - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && equals(aFrom + n - x - 1, bFrom + m - y - 1)) {
        x += 1;
        y += 1;
      }
      backward[at] = x;
      if (x > n) end2 += 2;
      else if (y > m) start2 += 2;
      else if (!odd) {
        const other = offset + delta - k;
        const reach = other >= 0 && other < size ? (forward[other] ?? -1) : -1;
        if (reach !== -1 && reach >= n - x) return { x: reach, y: offset + reach - other };
      }
    }
  }
  return limit === whole ? null : undefined;
}

/**
 * Agrega a `out` los tramos distintos de `range`, en orden. `false` (sin agregar
 * nada) si hacen falta más de `cap` cambios.
 */
export function diffRange(range: Hunk, equals: Equals, cap: number, out: Hunk[]): boolean {
  let { aFrom, aTo, bFrom, bTo } = range;
  while (aFrom < aTo && bFrom < bTo && equals(aFrom, bFrom)) {
    aFrom += 1;
    bFrom += 1;
  }
  while (aFrom < aTo && bFrom < bTo && equals(aTo - 1, bTo - 1)) {
    aTo -= 1;
    bTo -= 1;
  }
  const trimmed = { aFrom, aTo, bFrom, bTo };
  if (aFrom === aTo || bFrom === bTo) {
    if (aFrom < aTo || bFrom < bTo) out.push(trimmed);
    return true;
  }
  const split = middle(trimmed, equals, cap);
  if (split === undefined) return false;
  if (split === null) {
    out.push(trimmed);
    return true;
  }
  const [x, y] = [aFrom + split.x, bFrom + split.y];
  return (
    diffRange({ aFrom, aTo: x, bFrom, bTo: y }, equals, cap, out) &&
    diffRange({ aFrom: x, aTo, bFrom: y, bTo }, equals, cap, out)
  );
}

interface Paragraph {
  readonly from: number;
  readonly to: number;
  readonly key: string;
}

function paragraphsOf(ids: Int32Array, paragraphs: ReadonlyArray<number>): Paragraph[] {
  const out: Paragraph[] = [];
  for (let from = 0; from < ids.length;) {
    let to = from + 1;
    while (to < ids.length && paragraphs[to] === paragraphs[from]) to += 1;
    out.push({ from, to, key: ids.subarray(from, to).join(",") });
    from = to;
  }
  return out;
}

/** Los párrafos que aparecen una sola vez. */
function unique(list: ReadonlyArray<Paragraph>): Map<string, Paragraph> {
  const count = new Map<string, number>();
  for (const { key } of list) count.set(key, (count.get(key) ?? 0) + 1);
  return new Map(list.filter((p) => count.get(p.key) === 1).map((p) => [p.key, p]));
}

/** La subsucesión creciente más larga de los lugares en el modificado. */
function increasing(
  pairs: ReadonlyArray<readonly [Paragraph, Paragraph]>,
): ReadonlyArray<readonly [Paragraph, Paragraph]> {
  const at = (i: number): number => pairs[i]?.[1].from ?? 0;
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach((_, i) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (at(tails[mid] ?? 0) < at(i)) low = mid + 1;
      else high = mid;
    }
    previous[i] = low > 0 ? (tails[low - 1] ?? -1) : -1;
    tails[low] = i;
  });
  const out: Array<readonly [Paragraph, Paragraph]> = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = previous[i] ?? -1) {
    const pair = pairs[i];
    if (pair) out.push(pair);
  }
  return out.reverse();
}

/** Cuántos cambios hacen falta como mínimo: las palabras que sobran de un lado o del otro. */
function fewestEdits(a: Int32Array, b: Int32Array): number {
  const count = new Map<number, number>();
  for (const id of a) count.set(id, (count.get(id) ?? 0) + 1);
  for (const id of b) count.set(id, (count.get(id) ?? 0) - 1);
  let total = 0;
  for (const value of count.values()) total += Math.abs(value);
  return total;
}

/**
 * Los tramos distintos entre dos textos, con cada palabra como un número. Si hay
 * demasiados cambios, se parte por los párrafos iguales y únicos en los dos.
 */
export function diffWords(
  a: Int32Array,
  b: Int32Array,
  paragraphsA: ReadonlyArray<number>,
  paragraphsB: ReadonlyArray<number>,
): ReadonlyArray<Hunk> {
  const equals: Equals = (i, j) => a[i] === b[j];
  const out: Hunk[] = [];
  const compare = (range: Hunk): boolean => {
    const own = [a.subarray(range.aFrom, range.aTo), b.subarray(range.bFrom, range.bTo)] as const;
    return fewestEdits(...own) <= MAX_EDITS && diffRange(range, equals, MAX_EDITS, out);
  };
  if (compare({ aFrom: 0, aTo: a.length, bFrom: 0, bTo: b.length })) return out;

  const inB = unique(paragraphsOf(b, paragraphsB));
  const anchors = increasing(
    [...unique(paragraphsOf(a, paragraphsA)).values()].flatMap((paragraph) => {
      const found = inB.get(paragraph.key);
      return found ? [[paragraph, found] as const] : [];
    }),
  );
  let [aFrom, bFrom] = [0, 0];
  const until = (aTo: number, bTo: number): void => {
    const range = { aFrom, aTo, bFrom, bTo };
    if (!compare(range)) out.push(range);
  };
  for (const [first, second] of anchors) {
    until(first.from, second.from);
    [aFrom, bFrom] = [first.to, second.to];
  }
  until(a.length, b.length);
  return out;
}
