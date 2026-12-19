/**
 * El alineador de caracteres (`core/OOXML.md` §6.3, ADR-243 §3). Dos
 * secuencias de caracteres normalizados, sin espacios, y para cada carácter de
 * la segunda, el de la primera con el que se empareja (o `-1`).
 *
 * Pasada 1, el cuerpo: anclas únicas de 16, 8 y 4 caracteres (patience diff:
 * la cadena creciente más larga), y lo que queda entre anclas, por LCS exacta
 * si es chico. Pasada 2, las unidades sueltas: cada una se busca por diagonal
 * en lo que quedó sin par. Lo que no se puede decidir no se elige.
 */

import { FLAG_WORD } from "./normalize.js";

const GRAM_SIZES = [16, 8, 4, 0] as const;
/** El producto de largos hasta el que una brecha se resuelve por LCS exacta. */
const LCS_CELLS = 4_000_000;

function gramHash(chars: Uint16Array, at: number, size: number): number {
  let h = 2166136261;
  for (let i = 0; i < size; i += 1) h = Math.imul(h ^ (chars[at + i] ?? 0), 16777619);
  return h >>> 0;
}

function bitsFor(value: number): number {
  return Math.max(1, Math.ceil(Math.log2(value + 2)));
}

interface Anchor {
  readonly a: number;
  readonly b: number;
}

/** Las anclas: grams de `size` caracteres que aparecen una sola vez en cada lado, en la misma ventana. */
function uniqueAnchors(
  a: Uint16Array,
  a0: number,
  a1: number,
  b: Uint16Array,
  b0: number,
  b1: number,
  size: number,
): Anchor[] {
  const na = a1 - a0 - size + 1;
  const nb = b1 - b0 - size + 1;
  if (na <= 0 || nb <= 0) return [];
  const posBits = bitsFor(Math.max(na, nb));
  const hashBits = Math.min(32, 53 - posBits);
  const shift = 2 ** posBits;
  const keys = (chars: Uint16Array, from: number, n: number): Float64Array => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      const hash = gramHash(chars, from + i, size) >>> (32 - hashBits);
      out[i] = hash * shift + i;
    }
    return out.sort();
  };
  const unique = (sorted: Float64Array): { hash: Float64Array; pos: Int32Array } => {
    const hashes: number[] = [];
    const positions: number[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const key = sorted[i] ?? 0;
      const hash = Math.floor(key / shift);
      const prev = i > 0 ? Math.floor((sorted[i - 1] ?? 0) / shift) : -1;
      const next = i + 1 < sorted.length ? Math.floor((sorted[i + 1] ?? 0) / shift) : -1;
      if (hash !== prev && hash !== next) {
        hashes.push(hash);
        positions.push(key - hash * shift);
      }
    }
    return { hash: Float64Array.from(hashes), pos: Int32Array.from(positions) };
  };
  const ua = unique(keys(a, a0, na));
  const ub = unique(keys(b, b0, nb));
  const pairs: number[] = [];
  let i = 0;
  let j = 0;
  while (i < ua.hash.length && j < ub.hash.length) {
    const ha = ua.hash[i] ?? 0;
    const hb = ub.hash[j] ?? 0;
    if (ha < hb) i += 1;
    else if (ha > hb) j += 1;
    else {
      const pa = ua.pos[i] ?? 0;
      const pb = ub.pos[j] ?? 0;
      let same = true;
      for (let k = 0; k < size && same; k += 1) same = a[a0 + pa + k] === b[b0 + pb + k];
      if (same) pairs.push(pa * shift + pb);
      i += 1;
      j += 1;
    }
  }
  const sorted = Float64Array.from(pairs).sort();
  const anchors: Anchor[] = [];
  for (const pair of sorted) {
    const pa = Math.floor(pair / shift);
    anchors.push({ a: a0 + pa, b: b0 + (pair - pa * shift) });
  }
  return anchors;
}

/** La cadena creciente más larga de `b` (las anclas ya vienen ordenadas por `a`). */
function longestIncreasing(anchors: ReadonlyArray<Anchor>): Anchor[] {
  const tails: number[] = [];
  const previous = new Int32Array(anchors.length).fill(-1);
  for (let i = 0; i < anchors.length; i += 1) {
    const value = anchors[i]?.b ?? 0;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((anchors[tails[mid] ?? 0]?.b ?? 0) < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tails[lo - 1] ?? -1;
    tails[lo] = i;
  }
  const out: Anchor[] = [];
  let at = tails.length > 0 ? (tails[tails.length - 1] ?? -1) : -1;
  while (at >= 0) {
    const anchor = anchors[at];
    if (anchor !== undefined) out.push(anchor);
    at = previous[at] ?? -1;
  }
  return out.reverse();
}

export function alignStreams(
  a: Uint16Array,
  aFlags: Uint8Array,
  b: Uint16Array,
  bFlags: Uint8Array,
): Int32Array {
  const match = new Int32Array(b.length).fill(-1);

  const wholeWord = (ai: number, bi: number, len: number, a1: number, b1: number): boolean => {
    const startsA = (aFlags[ai] ?? 0) & FLAG_WORD;
    const startsB = (bFlags[bi] ?? 0) & FLAG_WORD;
    const endA = ai + len >= a1 || ((aFlags[ai + len] ?? 0) & FLAG_WORD) !== 0;
    const endB = bi + len >= b1 || ((bFlags[bi + len] ?? 0) & FLAG_WORD) !== 0;
    return startsA !== 0 && startsB !== 0 && endA && endB;
  };

  const small = (a0: number, a1: number, b0: number, b1: number): void => {
    const la = a1 - a0;
    const lb = b1 - b0;
    if (la <= 0 || lb <= 0 || la * lb > LCS_CELLS) return;
    const width = lb + 1;
    const dp = new Uint32Array((la + 1) * width);
    for (let i = 1; i <= la; i += 1) {
      const ca = a[a0 + i - 1];
      for (let j = 1; j <= lb; j += 1) {
        dp[i * width + j] =
          ca === b[b0 + j - 1]
            ? (dp[(i - 1) * width + j - 1] ?? 0) + 1
            : Math.max(dp[(i - 1) * width + j] ?? 0, dp[i * width + j - 1] ?? 0);
      }
    }
    const total = dp[la * width + lb] ?? 0;
    if (total < 0.6 * Math.min(la, lb)) return;
    const pairs: number[] = [];
    let i = la;
    let j = lb;
    while (i > 0 && j > 0) {
      if (a[a0 + i - 1] === b[b0 + j - 1]) {
        pairs.push(a0 + i - 1, b0 + j - 1);
        i -= 1;
        j -= 1;
      } else if ((dp[(i - 1) * width + j] ?? 0) >= (dp[i * width + j - 1] ?? 0)) i -= 1;
      else j -= 1;
    }
    // `pairs` viene de atrás hacia adelante; se recorre en runs contiguos.
    for (let p = pairs.length - 2; p >= 0; ) {
      const startA = pairs[p] ?? 0;
      const startB = pairs[p + 1] ?? 0;
      let len = 1;
      while (
        p - 2 >= 0 &&
        (pairs[p - 2] ?? -1) === startA + len &&
        (pairs[p - 1] ?? -1) === startB + len
      ) {
        len += 1;
        p -= 2;
      }
      if (len >= 4 || wholeWord(startA, startB, len, a1, b1)) {
        for (let k = 0; k < len; k += 1) match[startB + k] = startA + k;
      }
      p -= 2;
    }
  };

  const align = (a0: number, a1: number, b0: number, b1: number, level: number): void => {
    if (a0 >= a1 || b0 >= b1) return;
    const size = GRAM_SIZES[level] ?? 0;
    if (size === 0) {
      small(a0, a1, b0, b1);
      return;
    }
    const anchors = longestIncreasing(uniqueAnchors(a, a0, a1, b, b0, b1, size));
    let prevA = a0;
    let prevB = b0;
    for (const anchor of anchors) {
      let sa = anchor.a;
      let sb = anchor.b;
      if (sa < prevA || sb < prevB) continue;
      while (sa > prevA && sb > prevB && a[sa - 1] === b[sb - 1]) {
        sa -= 1;
        sb -= 1;
      }
      let ea = anchor.a + size;
      let eb = anchor.b + size;
      while (ea < a1 && eb < b1 && a[ea] === b[eb]) {
        ea += 1;
        eb += 1;
      }
      align(prevA, sa, prevB, sb, level + 1);
      for (let k = 0; k < ea - sa; k += 1) match[sb + k] = sa + k;
      prevA = ea;
      prevB = eb;
    }
    align(prevA, a1, prevB, b1, level + 1);
  };

  align(0, a.length, 0, b.length, 0);
  return match;
}

export interface Unit {
  readonly s0: number;
  readonly s1: number;
}

/**
 * Pasada 2: cada unidad se busca en los tramos de `b` que quedaron sin par,
 * por diagonal. Una unidad que aparece en muchas páginas (un encabezado)
 * apunta siempre al mismo lugar del XML.
 */
export function matchUnits(
  units: ReadonlyArray<Unit>,
  s: Uint16Array,
  b: Uint16Array,
  match: Int32Array,
): void {
  const G = 4;
  const n = b.length - G + 1;
  if (n <= 0 || units.length === 0) return;
  const posBits = bitsFor(Math.max(n, 1));
  const hashBits = Math.min(32, 53 - posBits);
  const shift = 2 ** posBits;
  const list: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (match[i] !== -1 || match[i + 1] !== -1 || match[i + 2] !== -1 || match[i + 3] !== -1)
      continue;
    list.push((gramHash(b, i, G) >>> (32 - hashBits)) * shift + i);
  }
  const keys = Float64Array.from(list).sort();
  const lowerBound = (hash: number): number => {
    let lo = 0;
    let hi = keys.length;
    const target = hash * shift;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((keys[mid] ?? 0) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  for (const unit of units) {
    const len = unit.s1 - unit.s0;
    if (len < G) continue;
    const grams = len - G + 1;
    const step = Math.max(1, Math.floor(grams / 64));
    const votes = new Map<number, number>();
    let sampled = 0;
    for (let u = 0; u < grams; u += step) {
      sampled += 1;
      const hash = gramHash(s, unit.s0 + u, G) >>> (32 - hashBits);
      for (let at = lowerBound(hash); at < keys.length && at < lowerBound(hash) + 64; at += 1) {
        const key = keys[at] ?? 0;
        if (Math.floor(key / shift) !== hash) break;
        const diag = key - hash * shift - u;
        votes.set(diag, (votes.get(diag) ?? 0) + 1);
      }
    }
    let best = 0;
    for (const count of votes.values()) best = Math.max(best, count);
    if (best === 0) continue;
    const need = Math.max(1, Math.ceil(Math.min(best, sampled) * 0.5));
    const threshold = sampled >= 2 ? Math.max(2, need) : 1;
    for (const [diag, count] of votes) {
      if (count < threshold) continue;
      let equal = 0;
      for (let u = 0; u < len; u += 1) {
        const p = u + diag;
        if (p >= 0 && p < b.length && match[p] === -1 && b[p] === s[unit.s0 + u]) equal += 1;
      }
      if (equal < 0.8 * len) continue;
      for (let u = 0; u < len; u += 1) {
        const p = u + diag;
        if (p >= 0 && p < b.length && match[p] === -1 && b[p] === s[unit.s0 + u])
          match[p] = unit.s0 + u;
      }
    }
  }
}
