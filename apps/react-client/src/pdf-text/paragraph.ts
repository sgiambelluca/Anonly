/**
 * `paragraph.ts` — qué renglones forman un párrafo, y cómo se reacomodan sus palabras
 * cuando el texto cambia (ADR-285). Módulo puro: las medidas van a lo largo del renglón
 * (`left`, `right`) y hacia abajo (`base`).
 */

export interface Row {
  readonly left: number;
  readonly right: number;
  /** Dónde se apoya la letra, hacia abajo. */
  readonly base: number;
  readonly fontSize: number;
  readonly text: string;
  /** Cuánto ocupa la primera palabra. */
  readonly firstWord: number;
  /** Todo en negrita. */
  readonly bold: boolean;
  readonly angle: number;
}

const BULLET = /^(?:[•·▪◦‣–—-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s/;
const ENDS = /[.:;!?]\s*$/;
/** Menos ancho que esto, en letras, es una celda o un dato suelto, no un párrafo. */
const NARROW = 10;
const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

/** Cada párrafo, con las posiciones de sus renglones en `rows`. */
export function paragraphs(rows: readonly Row[]): readonly (readonly number[])[] {
  const groups: number[][] = [];
  rows.forEach((row, i) => {
    const group = groups.at(-1);
    const inside = group?.map((at) => rows[at]).filter((one) => one !== undefined) ?? [];
    if (group !== undefined && continues(inside, row, rows)) group.push(i);
    else groups.push([i]);
  });
  return groups;
}

function continues(group: readonly Row[], next: Row, all: readonly Row[]): boolean {
  const last = group.at(-1);
  if (last === undefined) return false;
  const em = last.fontSize;
  const step = next.base - last.base;
  if (last.angle !== next.angle || last.bold !== next.bold) return false;
  if (!near(em, next.fontSize, em * 0.03) || step < em * 0.9 || step > em * 2.1) return false;
  if (last.right - last.left < em * NARROW || BULLET.test(next.text)) return false;
  const [first, second] = group;
  if (first !== undefined && second !== undefined) {
    if (!near(step, second.base - first.base, em * 0.12)) return false;
    if (!near(next.left, second.left, em * 0.2)) return false;
  } else {
    if (!near(next.left, last.left, em * 4)) return false;
    // Dos frases enteras y bien separadas son dos textos, aunque midan parecido.
    if (step > em * 1.6 && ENDS.test(last.text) && /^\p{Lu}/u.test(next.text)) return false;
  }
  // El renglón de arriba está lleno si la palabra que sigue no entraba.
  const peers = all.filter((row) => near(row.left, next.left, em * 0.2) || group.includes(row));
  const edge = Math.max(...peers.map(({ right }) => right));
  return last.right + em * 0.35 + next.firstWord > edge;
}

/** Los renglones de adentro llegan todos al mismo borde. */
export function isJustified(rows: readonly Row[]): boolean {
  const inner = rows.slice(0, -1);
  const edge = Math.max(...rows.map(({ right }) => right));
  return inner.length >= 2 && inner.every((row) => near(row.right, edge, row.fontSize * 0.12));
}

/** Entre un renglón y el siguiente: nada si la palabra viene cortada con un guion. */
export const splitsWord = (text: string, next: string): boolean =>
  /\p{Ll}-$/u.test(text) && /^\p{Ll}/u.test(next);

export interface Word {
  readonly width: number;
  /** Cuántos espacios la separan de la anterior. */
  readonly spaces: number;
  /** Empieza un renglón sí o sí. */
  readonly newRow: boolean;
  /** Renglones en blanco que lleva antes. */
  readonly blank?: number;
}

export interface Flow {
  /** Desde qué palabra y hasta cuál, sin incluirla. */
  readonly rows: readonly (readonly [from: number, to: number])[];
  /** El renglón de antes en el que todo vuelve a caer igual; de ahí en más no se toca. */
  readonly rejoins: number | null;
}

/**
 * Acomoda las palabras desde `from`. `room(n)` es el ancho del renglón n-ésimo de los nuevos;
 * `rejoin` dice qué palabras empezaban un renglón que no cambió.
 */
export function flow(
  words: readonly Word[],
  from: number,
  room: (row: number) => number,
  space: number,
  rejoin: ReadonlyMap<number, number>,
): Flow {
  const rows: [number, number][] = [];
  let at = from;
  while (at < words.length) {
    const blank = rows.length > 0 ? (words[at]?.blank ?? 0) : 0;
    const back = rows.length > 0 && blank === 0 ? rejoin.get(at) : undefined;
    if (back !== undefined) return { rows, rejoins: back };
    for (let i = 0; i < blank; i += 1) rows.push([at, at]);
    const start = at;
    let used = words[at]?.width ?? 0;
    at += 1;
    for (let word = words[at]; word !== undefined && !word.newRow; word = words[at]) {
      used += word.spaces * space + word.width;
      if (used > room(rows.length)) break;
      at += 1;
    }
    rows.push([start, at]);
  }
  return { rows, rejoins: null };
}
