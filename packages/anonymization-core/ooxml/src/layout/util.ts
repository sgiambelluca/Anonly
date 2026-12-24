export function median(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

/** Sin `Math.min(...valores)`: con decenas de miles de argumentos desborda la pila. */
export function minOf(values: Iterable<number>, fallback: number): number {
  let out = Number.POSITIVE_INFINITY;
  for (const value of values) if (value < out) out = value;
  return Number.isFinite(out) ? out : fallback;
}

export function maxOf(values: Iterable<number>, fallback: number): number {
  let out = Number.NEGATIVE_INFINITY;
  for (const value of values) if (value > out) out = value;
  return Number.isFinite(out) ? out : fallback;
}

/** Índice del primer elemento cuya clave es >= value, en una lista ordenada. */
export function lowerBound<T>(
  sorted: ReadonlyArray<T>,
  value: number,
  key: (item: T) => number,
): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const item = sorted[mid];
    if (item !== undefined && key(item) < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

export class UnionFind {
  private readonly parent: number[];

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
  }

  find(i: number): number {
    let root = i;
    while (this.parent[root] !== root) root = this.parent[root] ?? root;
    let at = i;
    while (at !== root) {
      const next = this.parent[at] ?? root;
      this.parent[at] = root;
      at = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    this.parent[this.find(a)] = this.find(b);
  }
}

// Caracteres que XML 1.0 no admite, incluidas las mitades sueltas de un par.
const INVALID_XML =
  // eslint-disable-next-line no-control-regex -- son justamente los que hay que sacar
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export function cleanText(text: string): string {
  return text.replace(INVALID_XML, "").replace(/[\t\r\n]+/g, " ");
}

export function hexColor(color: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(color);
  return match?.[1]?.toLowerCase() ?? "000000";
}

export const BULLET = /^[•▪◦‣✓●■□·*–—-](\s|$)/;
export const NUMBERED = /^(\d{1,3}[.)]|[a-zA-Z]\))(\s|$)/;
