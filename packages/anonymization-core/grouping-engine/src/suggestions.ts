/**
 * Qué forma tiene que tener una duda para sugerirse (ADR-274 §3). Funciones
 * puras: el tipo de texto libre y el piso de confianza los filtra
 * `grouping.engine.ts`, y ahí también se arma el índice de personas
 * confirmadas. Las listas son cerradas y están escritas como las deja
 * `normalizeForComparison`: en minúscula y sin tildes ni virgulilla.
 */

import {
  EntityType,
  GENDER_LEXICON,
  normalizeForComparison,
  type Occurrence,
} from "@anonly/shared";

/** Tratamientos: anuncian un nombre, delante de él o dentro del valor. */
export const HONORIFICS: ReadonlySet<string> = new Set([
  "dr",
  "dra",
  "doctor",
  "doctora",
  "sr",
  "sra",
  "srta",
  "senor",
  "senora",
  "senorita",
  "don",
  "dona",
  "lic",
  "licenciado",
  "licenciada",
  "ing",
  "ingeniero",
  "ingeniera",
  "cdor",
  "cdora",
  "contador",
  "contadora",
  "esc",
  "escribano",
  "escribana",
  "prof",
  "profesor",
  "profesora",
  "abog",
  "abogado",
  "abogada",
]);

/** Rótulos de nombre: solo cuentan cuando `context.before` termina en uno. */
export const NAME_LABELS: ReadonlyArray<string> = [
  "firmado",
  "firmado por",
  "apellido y nombre",
  "apellido y nombres",
  "apellidos y nombres",
  "nombre y apellido",
  "nombres y apellidos",
  "nombre",
  "actor",
  "actora",
  "demandado",
  "demandada",
  "imputado",
  "imputada",
  "denunciante",
  "denunciado",
  "denunciada",
  "querellante",
  "causante",
  "paciente",
  "titular",
  "testigo",
  "perito",
];

/** Palabras de domicilio. */
export const ADDRESS_WORDS: ReadonlySet<string> = new Set([
  "calle",
  "avenida",
  "av",
  "avda",
  "ruta",
  "barrio",
  "piso",
  "esquina",
  "pasaje",
  "pje",
  "boulevard",
  "bulevar",
  "bv",
  "diagonal",
  "peatonal",
  "camino",
  "autopista",
  "km",
  "kilometro",
  "manzana",
  "mz",
  "lote",
  "edificio",
  "torre",
  "oficina",
  "departamento",
  "depto",
  "dpto",
]);

/** Nombres de organismo público: abren un organismo genérico. */
export const PUBLIC_BODY_WORDS: ReadonlySet<string> = new Set([
  "juzgado",
  "camara",
  "tribunal",
  "corte",
  "fiscalia",
  "defensoria",
  "procuracion",
  "procuraduria",
  "asesoria",
  "poder",
  "gobierno",
  "ministerio",
  "secretaria",
  "subsecretaria",
  "direccion",
  "superintendencia",
  "delegacion",
  "municipalidad",
  "intendencia",
  "concejo",
  "legislatura",
  "senado",
  "registro",
  "comisaria",
  "policia",
  "gendarmeria",
  "prefectura",
]);

/** Lo que puede ir delante del nombre del organismo («Excma. Cámara»). */
export const PUBLIC_BODY_PREFIXES: ReadonlySet<string> = new Set([
  "el",
  "la",
  "excelentisimo",
  "excelentisima",
  "excmo",
  "excma",
  "honorable",
  "h",
  "superior",
  "suprema",
  "supremo",
]);

/**
 * Ordinales: no nombran a nadie aunque estén en el léxico («segunda»), así que
 * «Juzgado de Segunda Instancia» es genérico.
 */
export const ORDINAL_WORDS: ReadonlySet<string> = new Set([
  "primer",
  "primero",
  "primera",
  "segundo",
  "segunda",
  "tercer",
  "tercero",
  "tercera",
  "cuarto",
  "cuarta",
  "quinto",
  "quinta",
  "sexto",
  "sexta",
  "septimo",
  "septima",
  "setimo",
  "setima",
  "octavo",
  "octava",
  "noveno",
  "novena",
  "decimo",
  "decima",
  "undecimo",
  "undecima",
  "duodecimo",
  "duodecima",
  "vigesimo",
  "vigesima",
]);

const WORD_SEPARATOR_RE = /[^\p{L}\p{M}\p{N}]+/u;
const TRAILING_NON_WORD_RE = /[^\p{L}\p{N}]+$/u;
const LAST_WORD_BOUNDARY_RE = /[\p{L}\p{N}]$/u;
const CAPITALIZED_RE = /^\p{Lu}/u;
const LETTER_RE = /\p{L}/gu;
const DIGIT_RE = /\p{N}/u;
/** Las palabras más cortas («de», «la») no identifican a una persona ni a una organización. */
const MIN_SIGNIFICANT_LETTERS = 3;

/** Palabras de un valor, normalizadas y sin la puntuación pegada. */
export function comparisonWords(value: string): ReadonlyArray<string> {
  return normalizeForComparison(value)
    .split(WORD_SEPARATOR_RE)
    .filter((word) => word.length > 0);
}

function isSignificant(word: string): boolean {
  return (word.match(LETTER_RE)?.length ?? 0) >= MIN_SIGNIFICANT_LETTERS;
}

/** ¿El texto de antes termina en un tratamiento o un rótulo de nombre? */
function endsWithNameCue(before: string): boolean {
  const text = normalizeForComparison(before).replace(TRAILING_NON_WORD_RE, "");
  return [...HONORIFICS, ...NAME_LABELS].some(
    (cue) => text.endsWith(cue) && !LAST_WORD_BOUNDARY_RE.test(text.slice(0, -cue.length)),
  );
}

function isPersonShaped(
  occurrence: Pick<Occurrence, "value" | "context">,
  confirmedPersonCarries: (words: ReadonlyArray<string>) => boolean,
): boolean {
  // La primera palabra está en el léxico (ADR-094 §2).
  const firstToken = normalizeForComparison(occurrence.value).split(" ")[0];
  if (firstToken !== undefined && GENDER_LEXICON.has(firstToken)) return true;

  const words = comparisonWords(occurrence.value);
  const significant = words.filter(isSignificant);
  if (significant.length > 0 && confirmedPersonCarries(significant)) return true;

  // Apellido adelante.
  if (words.length < 2 || !words.slice(1).some((word) => GENDER_LEXICON.has(word))) return false;
  return occurrence.value.includes(",") || endsWithNameCue(occurrence.context?.before ?? "");
}

function isAddressShaped(value: string): boolean {
  return DIGIT_RE.test(value) || comparisonWords(value).some((word) => ADDRESS_WORDS.has(word));
}

function isGenericPublicBody(value: string): boolean {
  const words = comparisonWords(value);
  const bodyAt = words.findIndex((word) => !PUBLIC_BODY_PREFIXES.has(word));
  const body = words[bodyAt];
  if (body === undefined || !PUBLIC_BODY_WORDS.has(body)) return false;
  const namesAPerson =
    words.some((word) => HONORIFICS.has(word)) ||
    words.slice(bodyAt + 1).some((word) => !ORDINAL_WORDS.has(word) && GENDER_LEXICON.has(word));
  return !namesAPerson;
}

function isOrganizationShaped(value: string): boolean {
  const hasProperWord = value
    .normalize("NFC")
    .split(WORD_SEPARATOR_RE)
    .some((word) => CAPITALIZED_RE.test(word) && isSignificant(word));
  return hasProperWord && !isGenericPublicBody(value);
}

/**
 * ADR-274 §3. `confirmedPersonCarries` contesta si una sola persona confirmada
 * del documento tiene todas esas palabras. Un tipo que no es de texto libre no
 * tiene forma que sugerir.
 */
export function hasSuggestionShape(
  occurrence: Pick<Occurrence, "entityType" | "value" | "context">,
  confirmedPersonCarries: (words: ReadonlyArray<string>) => boolean,
): boolean {
  switch (occurrence.entityType) {
    case EntityType.Person:
      return isPersonShaped(occurrence, confirmedPersonCarries);
    case EntityType.Address:
      return isAddressShaped(occurrence.value);
    case EntityType.Organization:
      return isOrganizationShaped(occurrence.value);
    default:
      return false;
  }
}
