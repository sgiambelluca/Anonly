/**
 * El índice de valores (`core/OOXML.md` §6.7 y §6.8): busca cada `originalValue`
 * en un texto, en tiempo lineal. Cada valor se prueba solo donde empieza un
 * token igual a su primer token (un índice por token), así que el costo no
 * crece con la cantidad de valores por la cantidad de texto.
 *
 * - Un valor con letras es un hallazgo si no tiene letra ni número a los
 *   costados, comparado normalizado (NFKC, minúsculas, espacios colapsados).
 * - Un valor numérico (solo dígitos y separadores, con 5 o más dígitos) se
 *   compara por sus dígitos, sin otro dígito pegado a los costados.
 */

import { normalizeChar, normalizeValue } from "./normalize.js";

export interface ValueSpec {
  readonly original: string;
  readonly replacement: string;
}

export interface ValueMatch {
  /** Índices en el texto crudo, `[start, end)`. */
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

interface TextEntry {
  readonly norm: string;
  readonly lead: number;
  readonly endsAlnum: boolean;
  readonly replacement: string;
}

interface NumericEntry {
  readonly digits: string;
  readonly replacement: string;
}

const ALNUM = /[\p{L}\p{N}]/u;
const TOKEN = /[\p{L}\p{N}]+/gu;
const MARK = /\p{M}/u;

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export class ValueIndex {
  private readonly byToken = new Map<string, TextEntry[]>();
  private readonly byDigits = new Map<string, NumericEntry[]>();

  constructor(values: ReadonlyArray<ValueSpec>) {
    for (const value of values) {
      const norm = normalizeValue(value.original);
      if (norm.length === 0) continue;
      const digits = norm.replace(/\D/g, "");
      if (/^[\d\s.\-()/+,]+$/.test(norm) && digits.length >= 5) {
        const key = digits.slice(0, 5);
        const list = this.byDigits.get(key) ?? [];
        list.push({ digits, replacement: value.replacement });
        this.byDigits.set(key, list);
        continue;
      }
      TOKEN.lastIndex = 0;
      const first = TOKEN.exec(norm);
      if (first === null) continue;
      const entry: TextEntry = {
        norm,
        lead: first.index,
        endsAlnum: ALNUM.test(norm.slice(-1)),
        replacement: value.replacement,
      };
      const list = this.byToken.get(first[0]) ?? [];
      list.push(entry);
      this.byToken.set(first[0], list);
    }
    for (const list of this.byToken.values()) list.sort((a, b) => b.norm.length - a.norm.length);
    for (const list of this.byDigits.values())
      list.sort((a, b) => b.digits.length - a.digits.length);
  }

  get size(): number {
    return this.byToken.size + this.byDigits.size;
  }

  /** Los hallazgos de un texto, sin solaparse, en orden. */
  find(text: string): ValueMatch[] {
    if (text.length === 0 || this.size === 0) return [];
    // El texto normalizado, con el rango crudo de cada carácter normalizado.
    const units: string[] = [];
    const rawStart: number[] = [];
    const rawEnd: number[] = [];
    let cluster = "";
    let clusterStart = 0;
    let pendingSpace = false;
    const flush = (end: number): void => {
      if (cluster.length === 0) return;
      const norm = normalizeChar(cluster);
      if (norm === " ") {
        pendingSpace = units.length > 0;
      } else {
        if (pendingSpace) {
          units.push(" ");
          rawStart.push(clusterStart);
          rawEnd.push(clusterStart);
          pendingSpace = false;
        }
        for (const ch of norm) {
          units.push(ch);
          rawStart.push(clusterStart);
          rawEnd.push(end);
        }
      }
      cluster = "";
    };
    for (let k = 0; k < text.length; ) {
      const cp = String.fromCodePoint(text.codePointAt(k) ?? 0);
      if (cluster.length > 0 && MARK.test(cp)) cluster += cp;
      else {
        flush(k);
        cluster = cp;
        clusterStart = k;
      }
      k += cp.length;
    }
    flush(text.length);
    const norm = units.join("");
    // `units` puede tener un elemento por carácter; si algún carácter ocupa 2 unidades UTF-16 los índices de `norm` y `units` difieren.
    const offsetOf = units.some((u) => u.length > 1) ? units.map((u) => u.length) : null;
    const unitAt = (index: number): number => {
      if (offsetOf === null) return index;
      let acc = 0;
      for (let u = 0; u < units.length; u += 1) {
        if (acc >= index) return u;
        acc += offsetOf[u] ?? 1;
      }
      return units.length;
    };
    const matches: ValueMatch[] = [];
    let skipUntil = -1;
    if (this.byToken.size > 0) {
      TOKEN.lastIndex = 0;
      for (let token = TOKEN.exec(norm); token !== null; token = TOKEN.exec(norm)) {
        if (token.index < skipUntil) continue;
        const entries = this.byToken.get(token[0]);
        if (entries === undefined) continue;
        for (const entry of entries) {
          const start = token.index - entry.lead;
          if (start < 0 || !norm.startsWith(entry.norm, start)) continue;
          const end = start + entry.norm.length;
          if (entry.lead === 0 && start > 0 && ALNUM.test(norm[start - 1] ?? "")) continue;
          if (entry.endsAlnum && end < norm.length && ALNUM.test(norm[end] ?? "")) continue;
          const a = unitAt(start);
          const b = unitAt(end) - 1;
          const raw0 = rawStart[a] ?? 0;
          const raw1 = rawEnd[Math.max(a, b)] ?? raw0;
          if (raw1 > raw0) {
            matches.push({ start: raw0, end: raw1, replacement: entry.replacement });
            skipUntil = end;
          }
          break;
        }
      }
    }
    if (this.byDigits.size > 0) {
      // El flujo de dígitos: una letra o número que no es dígito corta la secuencia.
      let stream = "";
      const position: number[] = [];
      for (let u = 0; u < units.length; u += 1) {
        const ch = units[u] ?? "";
        if (isDigit(ch.charCodeAt(0)) && ch.length === 1) {
          stream += ch;
          position.push(u);
        } else if (ALNUM.test(ch)) {
          stream += "#";
          position.push(u);
        }
      }
      for (let i = 0; i + 5 <= stream.length; i += 1) {
        if (!isDigit(stream.charCodeAt(i))) continue;
        const entries = this.byDigits.get(stream.slice(i, i + 5));
        if (entries === undefined) continue;
        for (const entry of entries) {
          if (!stream.startsWith(entry.digits, i)) continue;
          const last = i + entry.digits.length - 1;
          const before =
            i > 0 &&
            isDigit(stream.charCodeAt(i - 1)) &&
            (position[i - 1] ?? -9) === (position[i] ?? 0) - 1;
          const after =
            last + 1 < stream.length &&
            isDigit(stream.charCodeAt(last + 1)) &&
            (position[last + 1] ?? -9) === (position[last] ?? 0) + 1;
          if (before || after) continue;
          const raw0 = rawStart[position[i] ?? 0] ?? 0;
          const raw1 = rawEnd[position[last] ?? 0] ?? raw0;
          matches.push({ start: raw0, end: raw1, replacement: entry.replacement });
          i = last;
          break;
        }
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    const out: ValueMatch[] = [];
    let until = -1;
    for (const match of matches) {
      if (match.start < until) continue;
      out.push(match);
      until = match.end;
    }
    return out;
  }
}
