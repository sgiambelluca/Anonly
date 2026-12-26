/**
 * El repaso del documento con los nombres ya confirmados (NER_Engine.md §13
 * casos 41, 44 y 45, ADR-276 §1). Funciones puras sobre texto: sin modelo, sin
 * pool, sin estado. El mapeo a palabras lo hace el motor.
 *
 * El costo no depende de la cantidad de nombres: se indexan una vez por sus
 * palabras y cada página se recorre una sola vez, probando como mucho
 * `MAX_NAME_WORDS` palabras seguidas desde cada una.
 */
import { normalizeForComparison } from "@anonly/shared";

import { TITLES } from "./span-cleanup.js";

const MIN_NAME_WORDS = 2;
const MAX_NAME_WORDS = 5;
/** Una palabra es «larga» desde acá: pide mayúscula y cuenta para el mínimo. */
const LONG_WORD_LETTERS = 3;
const MIN_LONG_WORDS = 2;
const MAX_NAME_COMMAS = 1;
/** Partículas de tres letras que pueden ir en minúscula, normalizadas. */
const PARTICLES: ReadonlySet<string> = new Set(["del", "los", "las", "von", "van"]);

/*
 * Una palabra es una inicial con su punto (`R.`, que es parte de ella) o una
 * corrida de letras y dígitos; el apóstrofo y el guion internos no la cortan
 * (`D'Amoroso`, `Ana-María`). Cualquier otro signo queda entre palabra y
 * palabra, donde `NAME_GAP_RE` decide.
 */
const WORD_RE =
  /(?<![\p{L}\p{N}\p{M}'’\-‐‑])\p{L}\p{M}*\.|[\p{L}\p{N}\p{M}]+(?:['’\-‐‑][\p{L}\p{N}\p{M}]+)*/gu;
/** Entre dos palabras de un nombre: espacios y, a lo sumo, una coma. */
const NAME_GAP_RE = /^\s*,?\s*$/;
const LETTER_RE = /\p{L}/gu;
const UPPERCASE_START_RE = /^[\p{Lu}\p{Lt}]/u;

/*
 * ADR-276 §1: tratamientos y roles que, delante de un apellido confirmado,
 * indican que ahí se nombra a una persona. Normalizados.
 */
const SURNAME_CUES: ReadonlySet<string> = new Set([
  ...TITLES,
  "senor",
  "senora",
  "senorita",
  "doctor",
  "doctora",
  "licenciado",
  "licenciada",
  "ingeniero",
  "ingeniera",
  "contador",
  "contadora",
  "abogado",
  "abogada",
  "prof",
  "profesor",
  "profesora",
  "esc",
  "escribano",
  "escribana",
  "actor",
  "actora",
  "demandado",
  "demandada",
  "demandante",
  "denunciante",
  "denunciado",
  "denunciada",
  "imputado",
  "imputada",
  "acusado",
  "acusada",
  "querellante",
  "causante",
  "testigo",
  "perito",
  "perita",
  "juez",
  "jueza",
  "fiscal",
  "defensor",
  "defensora",
  "agente",
  "oficial",
  "paciente",
]);
/** Una pista de hasta estas letras puede llevar punto («Sr.», «Prof.»). */
const MAX_ABBREVIATED_CUE_LETTERS = 5;
/** Entre la pista y el apellido, y entre el apellido y la palabra que sigue. */
const CUE_GAP_RE = /^\s*:?\s*$/;
const ABBREVIATED_CUE_GAP_RE = /^\.?\s*:?\s*$/;
const ONLY_SPACES_RE = /^\s+$/;

interface TextWord {
  readonly key: string;
  readonly long: boolean;
  /** `false` si es una palabra larga en minúscula que no es partícula. */
  readonly fitsName: boolean;
  readonly startIndex: number;
  readonly endIndexExclusive: number;
}

/** Los datos de una persona confirmada que el repaso copia en lo que encuentra. */
export interface ConfirmedName {
  readonly value: string;
  readonly normalizedValue: string;
  readonly confidence: number;
}

interface IndexedName {
  readonly source: ConfirmedName;
  /** `true` si la clave tiene las palabras en el orden del original (sin giro). */
  readonly exactOrder: boolean;
}

export type NameIndex = ReadonlyMap<string, IndexedName>;

export interface NameMatch {
  readonly source: ConfirmedName;
  readonly startIndex: number;
  readonly endIndexExclusive: number;
}

// Los offsets son del texto original: solo se normaliza cada palabra ya cortada.
function splitWords(text: string): ReadonlyArray<TextWord> {
  return Array.from(text.matchAll(WORD_RE), (match) => {
    const word = match[0];
    const letters = word.endsWith(".") ? word.slice(0, -1) : word;
    const key = normalizeForComparison(letters);
    const long = (letters.match(LETTER_RE)?.length ?? 0) >= LONG_WORD_LETTERS;
    return {
      key,
      long,
      fitsName: !long || PARTICLES.has(key) || UPPERCASE_START_RE.test(letters),
      startIndex: match.index,
      endIndexExclusive: match.index + word.length,
    };
  });
}

function prefers(candidate: IndexedName, current: IndexedName): boolean {
  if (candidate.exactOrder !== current.exactOrder) return candidate.exactOrder;
  return candidate.source.confidence > current.source.confidence;
}

/**
 * Indexa cada nombre por todos los giros de sus palabras («Ana María Gómez» →
 * «Gómez Ana María»). Primero le quita los tratamientos; lo que queda tiene que
 * tener de dos a cinco palabras, al menos dos largas.
 */
export function buildNameIndex(names: ReadonlyArray<ConfirmedName>): NameIndex {
  const index = new Map<string, IndexedName>();
  for (const source of names) {
    const words = splitWords(source.value).filter((word) => !TITLES.has(word.key));
    if (words.length < MIN_NAME_WORDS || words.length > MAX_NAME_WORDS) continue;
    if (words.filter((word) => word.long).length < MIN_LONG_WORDS) continue;

    const keys = words.map((word) => word.key);
    for (let turn = 0; turn < keys.length; turn++) {
      const key = [...keys.slice(turn), ...keys.slice(0, turn)].join(" ");
      const candidate: IndexedName = { source, exactOrder: turn === 0 };
      const current = index.get(key);
      if (current === undefined || prefers(candidate, current)) index.set(key, candidate);
    }
  }
  return index;
}

/** Los apellidos confirmados, como claves de comparación. */
export type SurnameIndex = ReadonlySet<string>;

/**
 * El apellido de cada nombre: lo que va antes de la coma o, sin coma, su última
 * palabra (caso 45). Vale para los mismos nombres que indexa `buildNameIndex`.
 */
export function buildSurnameIndex(names: ReadonlyArray<ConfirmedName>): SurnameIndex {
  const surnames = new Set<string>();
  for (const { value } of names) {
    const words = splitWords(value).filter((word) => !TITLES.has(word.key));
    if (words.length < MIN_NAME_WORDS || words.length > MAX_NAME_WORDS) continue;
    if (words.filter((word) => word.long).length < MIN_LONG_WORDS) continue;

    const comma = value.indexOf(",");
    const surname =
      comma === -1 ? words.slice(-1) : words.filter((word) => word.endIndexExclusive <= comma);
    if (surname.some((word) => word.long)) {
      surnames.add(surname.map((word) => word.key).join(" "));
    }
  }
  return surnames;
}

export interface TextRange {
  readonly startIndex: number;
  readonly endIndexExclusive: number;
}

/**
 * Los apellidos confirmados que aparecen sueltos con una pista: un tratamiento
 * o un rol adelante, o un renglón formado solo por apellidos (caso 45).
 * `lineOf` da el renglón de una posición del texto.
 */
export function findCuedSurnames(
  text: string,
  surnames: SurnameIndex,
  lineOf: (index: number) => number,
): ReadonlyArray<TextRange> {
  if (surnames.size === 0) return [];
  const words = splitWords(text);
  const lines = words.map((word) => lineOf(word.startIndex));
  const gapAfter = (position: number): string =>
    text.slice(words[position]?.endIndexExclusive, words[position + 1]?.startIndex);

  // Cuántas palabras ocupa el apellido más largo que empieza en `first`; 0 si ninguno.
  const surnameLength = (first: number): number => {
    let key = "";
    let longest = 0;
    for (let count = 1; count <= MAX_NAME_WORDS; count++) {
      const word = words[first + count - 1];
      if (!word?.fitsName) break;
      if (count === 1 && !UPPERCASE_START_RE.test(text.slice(word.startIndex))) break;
      if (count > 1 && !ONLY_SPACES_RE.test(gapAfter(first + count - 2))) break;
      key = count === 1 ? word.key : `${key} ${word.key}`;
      if (surnames.has(key)) longest = count;
    }
    return longest;
  };

  const hasCueBefore = (first: number): boolean => {
    const cue = words[first - 1];
    // `WORD_RE` puede incluir el punto en la palabra; `key` ya no lo tiene.
    if (!cue || !SURNAME_CUES.has(cue.key)) return false;
    const gapRe =
      cue.key.length <= MAX_ABBREVIATED_CUE_LETTERS ? ABBREVIATED_CUE_GAP_RE : CUE_GAP_RE;
    return gapRe.test(gapAfter(first - 1));
  };

  // «Sr. Molina Campos» puede ser otra persona.
  const nameGoesOn = (last: number): boolean => {
    const next = words[last + 1];
    return (
      next !== undefined &&
      lines[last + 1] === lines[last] &&
      ONLY_SPACES_RE.test(gapAfter(last)) &&
      UPPERCASE_START_RE.test(text.slice(next.startIndex))
    );
  };

  const rangeOf = (first: number, count: number): ReadonlyArray<TextRange> => {
    const start = words[first];
    const end = words[first + count - 1];
    if (!start || !end) return [];
    return [{ startIndex: start.startIndex, endIndexExclusive: end.endIndexExclusive }];
  };

  // Por su posición: un renglón de apellidos puede tener también una pista.
  const found = new Map<number, TextRange>();
  const add = (ranges: ReadonlyArray<TextRange>): void => {
    for (const range of ranges) found.set(range.startIndex, range);
  };
  let lineStart = 0;
  while (lineStart < words.length) {
    let lineEnd = lineStart + 1;
    while (lineEnd < words.length && lines[lineEnd] === lines[lineStart]) lineEnd++;

    const inLine: TextRange[] = [];
    let onlySurnames = true;
    for (let first = lineStart; first < lineEnd;) {
      const count = surnameLength(first);
      if (count === 0 || first + count > lineEnd) onlySurnames = false;
      else inLine.push(...rangeOf(first, count));
      if (count > 0 && hasCueBefore(first) && !nameGoesOn(first + count - 1)) {
        add(rangeOf(first, count));
      }
      first += Math.max(count, 1);
    }
    if (onlySurnames) add(inLine);
    lineStart = lineEnd;
  }
  return [...found.values()];
}

interface Candidate {
  readonly name: IndexedName;
  readonly firstWord: number;
  readonly wordCount: number;
}

/**
 * Las apariciones de los nombres en `text`, sin superponerse, en orden de
 * lectura. Ante una superposición gana la más larga y, a igual largo, la que
 * está en el orden original: en «Hugo Molina, Hugo Molina» no sale
 * «Molina, Hugo».
 */
export function findKnownNames(text: string, index: NameIndex): ReadonlyArray<NameMatch> {
  if (index.size === 0) return [];
  const words = splitWords(text);
  const candidates: Candidate[] = [];

  for (let first = 0; first < words.length; first++) {
    let key = "";
    let commas = 0;
    for (let count = 1; count <= MAX_NAME_WORDS; count++) {
      const word = words[first + count - 1];
      if (!word?.fitsName) break;
      const previous = words[first + count - 2];
      if (count > 1 && previous) {
        const gap = text.slice(previous.endIndexExclusive, word.startIndex);
        if (!NAME_GAP_RE.test(gap)) break;
        if (gap.includes(",")) commas += 1;
        if (commas > MAX_NAME_COMMAS) break;
      }
      key = count === 1 ? word.key : `${key} ${word.key}`;
      const name = index.get(key);
      if (name) candidates.push({ name, firstWord: first, wordCount: count });
    }
  }

  candidates.sort(
    (a, b) =>
      b.wordCount - a.wordCount ||
      Number(b.name.exactOrder) - Number(a.name.exactOrder) ||
      a.firstWord - b.firstWord,
  );

  const taken = new Set<number>();
  const matches: NameMatch[] = [];
  for (const { name, firstWord, wordCount } of candidates) {
    const positions = Array.from({ length: wordCount }, (_, i) => firstWord + i);
    if (positions.some((position) => taken.has(position))) continue;
    const start = words[firstWord];
    const end = words[firstWord + wordCount - 1];
    if (!start || !end) continue;
    for (const position of positions) taken.add(position);
    matches.push({
      source: name.source,
      startIndex: start.startIndex,
      endIndexExclusive: end.endIndexExclusive,
    });
  }

  return matches.sort((a, b) => a.startIndex - b.startIndex);
}
