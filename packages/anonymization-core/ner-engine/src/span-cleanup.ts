/**
 * Limpieza de los spans del modelo (NER_Engine.md §13 casos 42 y 43, ADR-276
 * §2 y §3). Corre en el host, antes de extender las direcciones y de emitir.
 * Funciones puras: sin modelo, sin pool, sin estado.
 */
import { normalizeEntityValue, normalizeForComparison, type NerKernelSpan } from "@anonly/shared";

/** ADR-276 §2: letras que tiene que tener la palabra previa al punto para partir. */
const MIN_LETTERS_BEFORE_SPLIT = 4;

/*
 * ADR-276 §2: lista cerrada de abreviaturas que no terminan una oración,
 * normalizadas. Solo importan las de cuatro letras o más: las más cortas ya no
 * parten por `MIN_LETTERS_BEFORE_SPLIT`.
 */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  // Vías y lugares.
  "avda",
  "bvar",
  "boul",
  "diag",
  "psje",
  "ctra",
  "barr",
  "mnza",
  "edif",
  "ofic",
  "depto",
  "dpto",
  "pcia",
  "prov",
  "secc",
  // Cargos, grados y tratamientos.
  "gral",
  "cnel",
  "brig",
  "almte",
  "comod",
  "sgto",
  "pdte",
  "prof",
  "profa",
  "arqta",
  "lcda",
  "lcdo",
  "srta",
  "sres",
  "sras",
  "dres",
  "dras",
  "pbro",
  "mons",
  "excma",
  "excmo",
  "ilma",
  "ilmo",
  "ntra",
  "ntro",
  // Razones sociales e instituciones.
  "hnos",
  "coop",
  "hosp",
  "inst",
  "univ",
]);

/*
 * ADR-276: listas cerradas de tratamientos y de rótulos, ya normalizados (sin
 * tildes: «doña» → `dona`). §3 descarta las dos; §1 quita los tratamientos de
 * un nombre antes de buscarlo.
 */
export const TITLES: ReadonlySet<string> = new Set([
  "sr",
  "sra",
  "srta",
  "dr",
  "dra",
  "don",
  "dona",
  "lic",
  "ing",
  "cdor",
  "cdora",
  "abog",
]);

const LABELS: ReadonlySet<string> = new Set([
  "dni",
  "cuit",
  "cuil",
  "domicilio",
  "direccion",
  "telefono",
]);

/** Punto seguido de espacio y mayúscula, con las letras que lo preceden. */
const SENTENCE_END_RE = /(?<word>[\p{L}\p{M}]*)\.\s+(?=\p{Lu})/gu;

const LETTER_RE = /\p{L}/gu;
const NON_ALPHANUMERIC_RE = /[^\p{L}\p{N}]/gu;
const ALPHANUMERIC_RE = /[\p{L}\p{N}]/gu;
const WHITESPACE_RE = /\s+/;

function sliceSpan(
  span: NerKernelSpan,
  pageText: string,
  startIndex: number,
  endIndexExclusive: number,
): NerKernelSpan {
  const value = pageText.slice(startIndex, endIndexExclusive);
  return {
    ...span,
    value,
    normalizedValue: normalizeEntityValue(value),
    startIndex,
    endIndexExclusive,
  };
}

/**
 * ADR-276 §2: parte el span en cada fin de oración que cruza. El punto queda
 * afuera de las dos partes; cada una conserva tipo y confianza. Sin cortes
 * devuelve el mismo objeto.
 */
export function splitAtSentenceEnds(
  span: NerKernelSpan,
  pageText: string,
): ReadonlyArray<NerKernelSpan> {
  const text = pageText.slice(span.startIndex, span.endIndexExclusive);
  const parts: NerKernelSpan[] = [];
  let partStart = span.startIndex;

  for (const match of text.matchAll(SENTENCE_END_RE)) {
    const word = match.groups?.word ?? "";
    if ((word.match(LETTER_RE)?.length ?? 0) < MIN_LETTERS_BEFORE_SPLIT) continue;
    const normalized = normalizeForComparison(word);
    if (ABBREVIATIONS.has(normalized) || TITLES.has(normalized)) continue;
    const periodIndex = span.startIndex + match.index + word.length;
    parts.push(sliceSpan(span, pageText, partStart, periodIndex));
    partStart = span.startIndex + match.index + match[0].length;
  }

  if (parts.length === 0) return [span];
  parts.push(sliceSpan(span, pageText, partStart, span.endIndexExclusive));
  return parts;
}

/**
 * ADR-276 §3: `true` si el valor no es un dato — es una sola letra o
 * dígito, no tiene ninguno, o todas sus palabras son tratamientos o rótulos.
 * Las iniciales de una persona («J. P.») se conservan: suelen nombrar a un menor.
 */
export function isNotAnEntity(value: string): boolean {
  if ((value.match(ALPHANUMERIC_RE)?.length ?? 0) < 2) return true;
  return value
    .split(WHITESPACE_RE)
    .map((word) => normalizeForComparison(word).replace(NON_ALPHANUMERIC_RE, ""))
    .filter((word) => word.length > 0)
    .every((word) => TITLES.has(word) || LABELS.has(word));
}
