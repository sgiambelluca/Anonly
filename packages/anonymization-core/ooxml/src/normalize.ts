/**
 * Normalización de caracteres para alinear y comparar (`core/OOXML.md` §6.3 y
 * §6.8): NFKC y minúsculas, con los guiones unificados y sin las marcas
 * invisibles. El espacio en blanco no entra al flujo: solo marca el comienzo de
 * la palabra siguiente.
 */

const cache = new Map<string, string>();
const INVISIBLE = new RegExp(
  "[\\u00ad\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\ufeff]",
  "g",
);
const DASHES = new RegExp("[\\u2010-\\u2015\\u2212\\u2043\\ufe58\\ufe63\\uff0d]", "g");

/** Un carácter normalizado: `" "` si es espacio en blanco, `""` si se descarta. */
export function normalizeChar(ch: string): string {
  if (ch.length === 1) {
    const code = ch.charCodeAt(0);
    if (code <= 32) return " ";
    if (code === 127) return "";
    if (code < 128) return code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : ch;
  }
  const hit = cache.get(ch);
  if (hit !== undefined) return hit;
  let out = ch.normalize("NFKC").replace(INVISIBLE, "").replace(DASHES, "-").toLowerCase();
  if (out.length > 0 && out.trim().length === 0) out = " ";
  else if (/\s/.test(out)) out = out.replace(/\s+/g, "");
  if (cache.size < 50_000) cache.set(ch, out);
  return out;
}

/** El valor de un reemplazo para comparar: NFKC, minúsculas y espacios colapsados. */
export function normalizeValue(value: string): string {
  return value
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(DASHES, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export class Grow16 {
  data = new Uint16Array(1 << 16);
  length = 0;
  push(value: number): void {
    if (this.length === this.data.length) {
      const next = new Uint16Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = value;
    this.length += 1;
  }
  done(): Uint16Array {
    return this.data.slice(0, this.length);
  }
}

export class Grow32 {
  data = new Uint32Array(1 << 16);
  length = 0;
  push(value: number): void {
    if (this.length === this.data.length) {
      const next = new Uint32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = value;
    this.length += 1;
  }
  done(): Uint32Array {
    return this.data.slice(0, this.length);
  }
}

export class Grow8 {
  data = new Uint8Array(1 << 16);
  length = 0;
  push(value: number): void {
    if (this.length === this.data.length) {
      const next = new Uint8Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = value;
    this.length += 1;
  }
  done(): Uint8Array {
    return this.data.slice(0, this.length);
  }
}

export const FLAG_WORD = 1;
export const FLAG_SKIP = 2;
export const FLAG_BODY = 4;

export interface CharStream {
  readonly chars: Uint16Array;
  readonly flags: Uint8Array;
}

/** Las palabras de las páginas como un flujo de caracteres normalizados, sin espacios. */
export function buildPageStream(
  pages: ReadonlyArray<ReadonlyArray<{ readonly text: string }>>,
): CharStream & { readonly pageStarts: ReadonlyArray<number> } {
  const chars = new Grow16();
  const flags = new Grow8();
  const pageStarts: number[] = [];
  for (const words of pages) {
    pageStarts.push(chars.length);
    for (const word of words) {
      let pending = true;
      const text = word.text;
      for (let k = 0; k < text.length; ) {
        const cp = text.codePointAt(k) ?? 0;
        const raw = String.fromCodePoint(cp);
        k += raw.length;
        const norm = normalizeChar(raw);
        if (norm === " ") {
          pending = true;
          continue;
        }
        for (let u = 0; u < norm.length; u += 1) {
          chars.push(norm.charCodeAt(u));
          flags.push(pending ? FLAG_WORD : 0);
          pending = false;
        }
      }
    }
  }
  pageStarts.push(chars.length);
  return { chars: chars.done(), flags: flags.done(), pageStarts };
}
