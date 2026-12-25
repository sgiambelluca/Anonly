/**
 * @anonly/regex-engine — Patrones default de tipos argentinos.
 *
 * Fuente de verdad (contrato público, literal): docs/core/Regex_Engine.md,
 * sección "Patrones default (especificación exacta)". Los regex, checksums y
 * normalizers de esta tabla se implementan tal cual — cualquier cambio
 * requiere un ADR nuevo (ver spec, última línea de esa sección). Los formatos
 * de ADR-275 están en «Patrones de ADR-275».
 *
 * maskFormat por tipo: docs/adr/ADR-012-Replacement-Modes.md, tabla "Formato
 * por tipo para mask". Para Plate, esa fila quedó superada por
 * docs/adr/ADR-029-Occurrence-MaskFormat-Plate-Variantes.md §2: cada variante
 * de patente lleva su propio maskFormat (plate-mercosur-ar: "XX XXX XX",
 * plate-vieja-ar: "XXX XXX").
 */

import {
  EntityType,
  GENDER_LEXICON,
  normalizeEntityValue,
  normalizeForComparison,
} from "@anonly/shared";

import type { RegexPattern } from "../regex.types.js";

// ─── Normalizers ───

export function stripNonDigits(value: string): string {
  return value.replace(/\D+/g, "");
}

export function stripDots(value: string): string {
  return value.replace(/\./g, "");
}

export function stripDashes(value: string): string {
  return value.replace(/-/g, "");
}

function normalizeEmail(value: string): string {
  return value.toLowerCase();
}

export function normalizeUppercaseNoSpaces(value: string): string {
  return value.toUpperCase().replace(/\s+/g, "");
}

export function normalizeUppercaseNoDashes(value: string): string {
  return value.toUpperCase().replace(/-/g, "");
}

/** ADR-275: la matrícula suma quitar los espacios («T° 45 F° 123», «MP N° 12345»). */
function normalizeLicense(value: string): string {
  return normalizeUppercaseNoDashes(value).replace(/\s+/g, "");
}

/**
 * Normaliza a "DD/MM/YYYY". Año de 2 dígitos: pivote 00-49 → 20XX, 50-99 →
 * 19XX (heurística estándar de parseo de fechas de 2 dígitos; Regex_Engine.md
 * no especifica la regla de siglo — ver nota de ambigüedad no bloqueante en
 * el reporte de PR).
 */
function normalizeDate(value: string): string {
  const parts = value.split(/[./-]/);
  const [rawDay, rawMonth, rawYear] = parts;
  if (rawDay === undefined || rawMonth === undefined || rawYear === undefined) {
    return value;
  }
  const day = rawDay.padStart(2, "0");
  const month = rawMonth.padStart(2, "0");
  let year = rawYear;
  if (year.length === 2) {
    const yy = parseInt(year, 10);
    year = yy <= 49 ? `20${year}` : `19${year}`;
  }
  return `${day}/${month}/${year}`;
}

// ─── Checksums (reciben normalizedValue) ───

/** Dígito verificador módulo 11 de AFIP para CUIT/CUIL de 11 dígitos. */
function computeCuitChecksum(normalizedValue: string): boolean {
  const digits = normalizedValue.replace(/\D+/g, "");
  if (digits.length !== 11) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const d = digits.charCodeAt(i) - 48;
    const w = weights[i];
    if (w === undefined) continue;
    sum += d * w;
  }
  const mod = sum % 11;
  let checkDigit = 11 - mod;
  if (checkDigit === 11) checkDigit = 0;
  if (checkDigit === 10) return false; // dv=10 no existe en un CUIT real.
  const lastDigit = digits.charCodeAt(10) - 48;
  return checkDigit === lastDigit;
}

/** Algoritmo de Luhn para tarjetas de crédito (13 a 19 dígitos). */
function computeLuhnChecksum(normalizedValue: string): boolean {
  const digits = normalizedValue.replace(/\D+/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/** Chequeo ISO 13616 (mod 97 == 1) para IBAN. */
function computeIbanChecksum(normalizedValue: string): boolean {
  const cleaned = normalizedValue.replace(/\s+/g, "").toUpperCase();
  if (cleaned.length < 4) return false;
  const rearranged = cleaned.slice(4) + cleaned.slice(0, 4);
  let numeric = "";
  for (const ch of rearranged) {
    if (ch >= "0" && ch <= "9") {
      numeric += ch;
    } else if (ch >= "A" && ch <= "Z") {
      numeric += (ch.charCodeAt(0) - 55).toString();
    } else {
      return false;
    }
  }
  let remainder = 0;
  for (let i = 0; i < numeric.length; i++) {
    remainder = (remainder * 10 + (numeric.charCodeAt(i) - 48)) % 97;
  }
  return remainder === 1;
}

/** Validación de rango: día 1-31, mes 1-12 (sin validar días por mes/bisiestos). */
function validateDateRange(normalizedValue: string): boolean {
  const parts = normalizedValue.split(/[/-]/);
  const [rawDay, rawMonth] = parts;
  if (rawDay === undefined || rawMonth === undefined) return false;
  const day = parseInt(rawDay, 10);
  const month = parseInt(rawMonth, 10);
  if (Number.isNaN(day) || Number.isNaN(month)) return false;
  return day >= 1 && day <= 31 && month >= 1 && month <= 12;
}

/** ADR-075 §1: mapeo mes en texto → número. `setiembre` es tan correcto como `septiembre` en español rioplatense. */
const TEXTUAL_MONTH_NUMBERS: Readonly<Record<string, string>> = {
  enero: "01",
  febrero: "02",
  marzo: "03",
  abril: "04",
  mayo: "05",
  junio: "06",
  julio: "07",
  agosto: "08",
  septiembre: "09",
  setiembre: "09",
  octubre: "10",
  noviembre: "11",
  diciembre: "12",
};

/*
 * ADR-075 §1 y ADR-275 §2: la fecha en texto. Una sola fuente para el patrón y
 * para el normalizador; los grupos de captura son día, mes y año. Admite el
 * ordinal («1º», «1ro», «1er»), «días del mes de» y «del año». Todos los
 * espacios tienen tope.
 */
const TEXTUAL_DATE_SOURCE = String.raw`\b(\d{1,2})\s{0,3}(?:[°º]|[Ee]?[Rr][Oo]|[Ee][Rr])?\s{1,3}(?:d[ií]as?\s{1,3}del\s{1,3}mes\s{1,3})?de\s{1,3}(${Object.keys(TEXTUAL_MONTH_NUMBERS).join("|")})\s{1,3}(?:del?\s{1,3}(?:a[ñn]o\s{1,3})?)(\d{4})\b`;

const TEXTUAL_DATE_PARTS = new RegExp(TEXTUAL_DATE_SOURCE, "i");

/**
 * Re-extrae día/mes/año del valor crudo (el normalizer recibe `rawValue`, sin
 * los grupos de captura del match original) y produce "DD/MM/YYYY" —
 * exactamente el formato de `normalizeDate`, a propósito (ADR-075 §1): así
 * "07 de julio de 2026" y "7/7/2026" comparten `normalizedValue` y agrupan
 * por el pase exacto, sin depender del pase difuso.
 */
function normalizeTextualDate(value: string): string {
  const match = TEXTUAL_DATE_PARTS.exec(value);
  const rawDay = match?.[1];
  const monthName = match?.[2]?.toLowerCase();
  const year = match?.[3];
  if (rawDay === undefined || monthName === undefined || year === undefined) return value;
  const month = TEXTUAL_MONTH_NUMBERS[monthName];
  if (month === undefined) return value;
  return `${rawDay.padStart(2, "0")}/${month}/${year}`;
}

// ─── Patrones default AR (Regex_Engine.md, tabla "Patrones default") ───

// ─── Piezas compartidas ───

/*
 * Una palabra en cualquier escritura, armada letra por letra (`calle` →
 * `[Cc][Aa][Ll][Ll][Ee]`). No se usa el flag `i` a propósito: con `iu`, la
 * clase `\p{Lu}` pasa a aceptar también minúsculas, y la regla de este patrón
 * —cada palabra del nombre empieza con mayúscula— depende de que `\p{Lu}`
 * siga distinguiendo la caja. Las palabras clave valen en las dos cajas; el
 * nombre, no.
 */
function anyCase(word: string): string {
  return Array.from(word, (ch) => {
    const upper = ch.toUpperCase();
    return upper === ch ? ch : `[${ch}${upper}]`;
  }).join("");
}

function anyCaseAlternation(words: ReadonlyArray<string>): string {
  return words.map(anyCase).join("|");
}

/* El carácter anterior no es letra ni dígito: la palabra clave empieza palabra. */
const WORD_START = String.raw`(?<![\p{L}\p{N}])`;

// ─── DNI con rótulo (ADR-275 §3) ───

/*
 * El rótulo y sus conectores («D.N.I. Nro.:»). Lo usan el lookbehind de
 * `dni-label-ar` y la guarda de contexto de `dni-ar`.
 */
export const DNI_LABEL_SOURCE = String.raw`${WORD_START}(?:[Dd]\.?\s?[Nn]\.?\s?[Ii]\.?|${anyCase("documento")}|[Ll]\.?[EeCc]\.?)\s{0,3}(?:[Nn][°ºRr][Oo]?\.?)?\s{0,3}:?\s{0,3}`;

/* Acepta espacios entre los grupos, solo detrás del rótulo. No toma un importe con decimales. */
const DNI_LABEL_PATTERN = new RegExp(
  String.raw`(?<=${DNI_LABEL_SOURCE})\d{1,2}[. ]{1,2}\d{3}[. ]{1,2}\d{3}(?![\d]|[.,]\d)`,
  "gu",
);

// ─── Matrícula (ADR-096 §1, ADR-275 §2) ───

const LICENSE_LABEL = String.raw`(?<=${WORD_START}[Mm]atr[íi]cula(?:\s{1,3}[Pp]rofesional)?\s{0,3}(?:[Nn][°º]|[Nn]ro\.?)?\s{0,3}:?\s{0,3})`;

const LICENSE_PATTERN = new RegExp(
  [
    // Detrás del rótulo, con separador de miles y sin él: el match es solo el número.
    String.raw`${LICENSE_LABEL}\d{1,3}(?:\.\d{3})+\b`,
    String.raw`${LICENSE_LABEL}\d{3,8}\b`,
    String.raw`${WORD_START}Mat\.\s{0,3}(?:[Nn][°º]\s{0,3})?\d{3,8}\b`,
    // MN, MP, M.N., M.P.
    String.raw`\bM\.?[NP]\.?[\s-]{0,5}(?:[Nn][°º]\.?\s{0,3})?(?:\d{1,3}(?:\.\d{3})+|\d{3,8}(?:-\d)?)\b`,
    // Tomo y folio.
    String.raw`${WORD_START}(?:T[°º]|[Tt]omo|TOMO)\s{0,3}\d{1,4}\s{0,3}[,-]?\s{0,3}(?:F[°º]|[Ff]olio|FOLIO)\s{0,3}\d{1,4}\b`,
  ].join("|"),
  "gu",
);

// ─── Carátula judicial (ADR-092) ───

/*
 * ADR-092 §2: `"Pérez, Juan"` normaliza a `"juan perez"` — el MISMO
 * `normalizedValue` que produciría `"Juan Pérez"` del cuerpo, que es lo que
 * hace que Grouping los una. Es el mecanismo de ADR-075 §1 (la fecha textual
 * y la numérica llegando al mismo valor), aplicado al orden invertido.
 *
 * Contra una ocurrencia de NER la unión ocurre por el pase DIFUSO, no por el
 * exacto: `normalizeNerValue` no pliega diacríticos, así que emite
 * `"juan pérez"` contra este `"juan perez"` — 0,9 sobre un umbral de 0,88.
 * Es la deuda anotada en ADR-088 §3.
 */
function flipCaption(value: string): string {
  const commaIndex = value.indexOf(",");
  if (commaIndex === -1) return normalizeForComparison(value);
  const surname = value.slice(0, commaIndex);
  const givenNames = value.slice(commaIndex + 1);
  return normalizeForComparison(`${givenNames} ${surname}`);
}

/*
 * ADR-092 §1: la compuerta. `RegexPattern.checksum` es "validación adicional
 * sobre el normalizedValue", y la de una carátula es que el nombre de pila
 * sea un nombre de pila — igual que la de un CUIT es que cierre el módulo 11.
 * Sin ella el patrón matchea `"Buenos Aires, Argentina"`,
 * `"San Miguel, Tucumán"` y `"Código Civil, Título III"`: medido, 7/10
 * contra 15/16.
 *
 * El valor llega YA invertido por `flipCaption`, así que el nombre de pila es
 * el PRIMER token. Las claves del léxico están pre-normalizadas con el mismo
 * criterio que `normalizeForComparison` (ADR-069 §1), así que se consultan
 * directo.
 */
function firstNameIsInLexicon(normalizedValue: string): boolean {
  const firstToken = normalizedValue.split(" ")[0];
  return firstToken !== undefined && GENDER_LEXICON.has(firstToken);
}

// ─── Carátulas: más formas (ADR-275 §2 y §3) ───

/* El tope por palabra evita que un texto como «'A'A'A…» cueste cuadrático. */
const CAPTION_WORD = String.raw`\p{Lu}[\p{L}'’]{1,30}`;

/* Palabras que introducen o rodean una carátula: nunca son parte del apellido. */
const NOT_A_SURNAME = String.raw`(?!(?:${anyCaseAlternation(["autos", "causa", "expediente", "caratulado", "caratulada", "caratulados", "caratuladas", "firmado", "firmada", "firma", "perito", "suscribe", "suscriben", "que", "contra", "juicio", "demanda", "en", "por", "se", "visto", "vistos", "señor", "señora", "sr", "sra", "dr", "dra", "doctor", "doctora", "juez", "jueza"])})(?!\p{L}))`;

/* «los» y «el» solo se excluyen al principio: «DE LOS SANTOS» es un apellido. */
const NOT_A_SURNAME_LEAD = String.raw`${NOT_A_SURNAME}(?!(?:${anyCaseAlternation(["los", "el"])})(?!\p{L}))`;

/* Cargos y rótulos que siguen a un nombre: no son un nombre de pila. */
const NOT_A_ROLE = String.raw`(?!(?:${anyCaseAlternation(["abogado", "abogada", "juez", "jueza", "fiscal", "perito", "secretario", "secretaria", "defensor", "defensora", "escribano", "escribana", "doctor", "doctora", "dni", "cuit", "cuil", "argentino", "argentina", "contra", "sobre"])})(?!\p{L}))`;

const GIVEN_NAME = `${NOT_A_ROLE}${CAPTION_WORD}`;
const SURNAME = String.raw`${NOT_A_SURNAME_LEAD}${CAPTION_WORD}(?:[ \t]{1,3}${NOT_A_SURNAME}${CAPTION_WORD}){0,2}`;
const AND_OTHERS = String.raw`(?:\s{1,3}[Yy]\s{1,3}[Oo][Tt][Rr][OoAa][Ss]?)?`;
const CAPTION_MARK = String.raw`(?<=(?:[Cc]aratulad[oa]s?|[Aa]utos|[Cc]ausa|[Ee]xpediente|[Ff]irmad[oa]|[Ff]irma|[Pp]erito|[Ss]uscriben?)\s{0,3}[:,]?\s{0,3}(?:a\s{1,3})?)`;

/*
 * La rama con cierre (`c/`, `s/`) va primero (ADR-122 §2). Sin cierre se toma
 * un solo nombre de pila (ADR-275 §4).
 */
const CAPTION_PATTERN = new RegExp(
  String.raw`${WORD_START}${SURNAME},(?:\s{1,3}${GIVEN_NAME}){1,3}(?=${AND_OTHERS}\s{1,3}(?:[cs]\/|[CS8$]\/))` +
    String.raw`|${CAPTION_MARK}${SURNAME},\s{1,3}${GIVEN_NAME}(?!\p{L})`,
  "gu",
);

/* Apellido y nombres sin coma, en mayúsculas, justo antes de `c/` o `s/`. */
const UPPERCASE_CAPTION_PATTERN = new RegExp(
  String.raw`${WORD_START}${NOT_A_SURNAME_LEAD}\p{Lu}{2,}(?:[ \t]{1,3}${NOT_A_SURNAME}\p{Lu}{2,}){1,3}(?=${AND_OTHERS}\s{1,3}(?:[cs]\/|[CS]\/))`,
  "gu",
);

const ORGANIZATION_WORDS: ReadonlySet<string> = new Set([
  "banco",
  "provincia",
  "municipalidad",
  "estado",
  "nacion",
  "empresa",
  "sociedad",
  "asociacion",
  "cooperativa",
  "sindicato",
  "obra",
  "clinica",
  "sanatorio",
  "hospital",
  "consorcio",
  "sa",
  "srl",
  "sas",
]);

/*
 * Sin coma no se sabe dónde termina el apellido: las palabras anteriores a la
 * primera que es un nombre de pila pasan al final, en su orden.
 */
function flipUppercaseCaption(value: string): string {
  const words = normalizeForComparison(value).split(" ");
  const firstGiven = words.findIndex((word) => GENDER_LEXICON.has(word));
  if (firstGiven <= 0) return words.join(" ");
  return [...words.slice(firstGiven), ...words.slice(0, firstGiven)].join(" ");
}

function isPersonCaption(normalizedValue: string): boolean {
  if (normalizedValue.split(" ").some((word) => ORGANIZATION_WORDS.has(word))) return false;
  return firstNameIsInLexicon(normalizedValue);
}

// ─── Dirección con palabra clave (ADR-217, caso 36) ───

/*
 * Palabra de vía: forma parte del match. Las abreviaturas llevan el punto
 * final opcional; la palabra siguiente tiene que venir tras uno o dos
 * espacios (`NAME_PART`), así que `Pasajero` no es `pasaje` + `ro`.
 */
const VIA_KEYWORD = `(?:${anyCaseAlternation(["calle", "avenida", "pasaje", "boulevard", "diagonal"])}|(?:${anyCaseAlternation(["avda", "av", "pje", "bv"])})\\.?)`;

/*
 * Palabra de domicilio: NO forma parte del match, va en un lookbehind. Termina
 * en «en» y en el espacio que la separa del nombre, para que el match empiece
 * en la primera palabra de la calle. Como la vía, empieza palabra.
 */
const DOMICILE_PHRASE = `${WORD_START}(?:${anyCase("domicilio")}(?:\\s{1,2}(?:${anyCaseAlternation(["real", "legal", "procesal", "especial", "constituido"])}))?|${anyCase("domiciliad")}[OoAa]|${anyCase("sit")}[OoAa])\\s{1,2}${anyCase("en")}\\s{1,2}`;

/*
 * Una palabra del nombre: empieza con mayúscula (apóstrofo interno y punto
 * final opcionales), o es un número de 1 a 4 dígitos con `°`/`º` opcional, o es
 * un conector. Los conectores se listan solo con la inicial en minúscula: con
 * la inicial en mayúscula (`De`, `DEL`, `Y`) ya los acepta la primera
 * alternativa, así que el lenguaje es el mismo que «conector en cualquier
 * escritura» y cada palabra se puede leer de una sola manera.
 */
const NAME_WORD = String.raw`(?:\p{Lu}[\p{L}'’]*\.?|\d{1,4}[°º]?|d[Ee][Ll]?|l[Aa][Ss]?|l[Oo][Ss]|y|e)`;

/*
 * La altura (obligatoria): el «número candidato» de NER_Engine.md caso 34
 * (ADR-212). De 1 a 5 dígitos, con conector opcional delante, sin continuar
 * como fecha, importe o rango (dígito, barra, o punto/coma/guion con dígito).
 */
const STREET_NUMBER_CONNECTOR = `(?:${anyCase("n")}[°º]|${anyCase("no")}\\.|${anyCase("nro")}\\.?|${anyCase("n")}[úuÚU]${anyCase("mero")}|${anyCase("al")})`;
const STREET_NUMBER = String.raw`\s{1,2}(?:${STREET_NUMBER_CONNECTOR}\s{0,2})?\d{1,5}(?!\d|\/|[.,\-‐‑–—]\d)`;

/*
 * Costo acotado (ADR-217 §5): el patrón está anclado en la palabra clave y el
 * nombre tiene tope de seis palabras, perezoso (la menor cantidad que llegue a
 * una altura). Cada palabra se puede leer de una sola manera, así que el
 * retroceso por palabra clave es una cota constante.
 */
const ADDRESS_KEYWORD_PATTERN = new RegExp(
  `${WORD_START}${VIA_KEYWORD}(?:\\s{1,2}${NAME_WORD}){1,6}?${STREET_NUMBER}` +
    `|(?<=${DOMICILE_PHRASE})${NAME_WORD}(?:\\s{1,2}${NAME_WORD}){0,5}?${STREET_NUMBER}`,
  "gu",
);

export const DEFAULT_PATTERNS_AR: ReadonlyArray<RegexPattern> = [
  {
    id: "dni-ar",
    entityType: EntityType.DNI,
    pattern: /\b\d{1,2}\.?\d{3}\.?\d{3}\b/g,
    normalizer: stripDots,
    maskFormat: "XX.XXX.XXX",
  },
  {
    // ADR-275 §3. Va detrás de `dni-ar`: sobre «DNI 12.345.678» gana el primero.
    id: "dni-label-ar",
    entityType: EntityType.DNI,
    pattern: DNI_LABEL_PATTERN,
    normalizer: stripNonDigits,
    maskFormat: "XX.XXX.XXX",
  },
  {
    id: "cuit-ar",
    entityType: EntityType.CUIT,
    // ADR-275 §2: también con puntos en el medio y espacios en lugar de guiones.
    pattern: /\b\d{2}[- ]?(?:\d{8}|\d{2}\.\d{3}\.\d{3})[- ]?\d\b/g,
    checksum: computeCuitChecksum,
    normalizer: stripNonDigits,
    maskFormat: "XX-XXXXXXXX-X",
  },
  {
    /*
     * Límites de palabra (`\b`) en ambos extremos del grupo obligatorio de
     * dígitos, consistente con los otros 10 patrones de la tabla. Corrección
     * formalizada en Regex_Engine.md v1.0.1 — ver adr/ADR-022 para el detalle
     * del problema (el patrón original, sin `\b`, rompía el caso límite 3 del
     * spec) y la decisión.
     *
     * ADR-093 §1: la característica telefónica argentina no siempre tiene dos
     * dígitos (CABA sí, pero La Plata/Rosario/Córdoba/Paraná tienen 3 y las
     * localidades chicas 4) — lo invariante es que característica + abonado
     * suman 10 dígitos. De ahí la alternancia de tres ramas, una por longitud
     * de característica, en vez de un rango `\d{2,4}` que sería más corto y
     * más legible. **No simplificar a un rango**: medido contra ocho trampas
     * (ADR-093 §1, tabla), el rango laxo `\d{2,4}[\s-]?\d{2,4}[\s-]?\d{3,4}`
     * detecta los mismos 7 teléfonos pero agrega 3 falsos positivos que la
     * enumeración no tiene — se come tres grupos de una tarjeta
     * (`"4532 1234 5678"`), tres de un IBAN y dos números sueltos adyacentes
     * (`"expediente 1234 5678"`). Exigir el total de 10 dígitos exacto, por
     * rama, es lo que discrimina. El `9` opcional cubre el formato de móvil
     * internacional (`+54 9 11 …`); el separador opcional se ata al prefijo
     * de país (`54[\s-]?`, `9[\s-]?`) en vez de quedar suelto antes del `\b`.
     */
    id: "phone-mobile-ar",
    entityType: EntityType.Phone,
    pattern:
      /(?:\+?54[\s-]?)?(?:9[\s-]?)?\b(?:\d{2}[\s-]?\d{4}[\s-]?\d{4}|\d{3}[\s-]?\d{3}[\s-]?\d{4}|\d{4}[\s-]?\d{2}[\s-]?\d{4})\b/g,
    normalizer: stripNonDigits,
    maskFormat: "+XX XXX XXX-XXXX",
  },
  {
    /*
     * ADR-096 §4: el abonado se escribe partido (`"011 4567-8902"`), y el
     * patrón de antes exigía el abonado en un solo bloque de dígitos
     * (`\d{6,8}`) — un separador más, en el mismo lugar donde
     * `phone-mobile-ar` ya lo admite (ADR-093). Este caso apareció solo, en
     * la corrida del evaluador, no en ninguna lista de formas enumerada a
     * mano.
     */
    id: "phone-landline-ar",
    entityType: EntityType.Phone,
    pattern: /\b0\d{1,4}[\s-]?\d{3,4}[\s-]?\d{4}\b/g,
    normalizer: stripNonDigits,
    maskFormat: "+XX XXX XXX-XXXX",
  },
  {
    // ADR-275 §3: la característica entre paréntesis.
    id: "phone-paren-ar",
    entityType: EntityType.Phone,
    pattern: /\(0?\d{2,4}\)[ -]?(?:15[ -]?)?\d{2,4}[ -]?\d{4}\b/g,
    normalizer: stripNonDigits,
    maskFormat: "+XX XXX XXX-XXXX",
  },
  {
    id: "email",
    entityType: EntityType.Email,
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    normalizer: normalizeEmail,
    maskFormat: "xxxx@xxxx.xx",
  },
  {
    /*
     * ADR-096 §3: ISO 13616 recomienda imprimir el IBAN en grupos de cuatro
     * separados por espacios, y así aparece en cualquier documento — el
     * patrón sin espacios internos detectaba solo la forma que nadie
     * escribe. `[A-Z]{2}\d{2}` sigue siendo contiguo (es lo que evita que el
     * patrón se coma texto en mayúsculas seguido de números) y el checksum
     * mod-97 sigue siendo la red: una secuencia con la forma pero sin el
     * dígito verificador correcto se descarta igual. `checksum` y
     * `normalizer` no se tocan (ADR-096 §5) — `normalizeUppercaseNoSpaces`
     * ya saca los espacios antes de que `computeIbanChecksum` los vea.
     */
    id: "iban",
    entityType: EntityType.IBAN,
    pattern: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){10,30}\b/g,
    checksum: computeIbanChecksum,
    normalizer: normalizeUppercaseNoSpaces,
    maskFormat: "XX00 XXXX XXXX XXXX XXXX",
  },
  {
    id: "credit-card",
    entityType: EntityType.CreditCard,
    pattern: /\b(?:\d[ -]*?){13,19}\b/g,
    checksum: computeLuhnChecksum,
    normalizer: stripNonDigits,
    maskFormat: "XXXX XXXX XXXX XXXX",
  },
  {
    id: "date-ar",
    entityType: EntityType.Date,
    // ADR-275 §2: con puntos, solo con año de cuatro dígitos que empieza en 19 o 20.
    pattern:
      /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?<![\d.])\d{1,2}\.\d{1,2}\.(?:19|20)\d{2}(?!\.?\d))\b/g,
    checksum: validateDateRange,
    normalizer: normalizeDate,
    maskFormat: "XX/XX/XXXX",
  },
  {
    id: "date-textual-ar",
    entityType: EntityType.Date,
    pattern: new RegExp(TEXTUAL_DATE_SOURCE, "gi"),
    checksum: validateDateRange,
    normalizer: normalizeTextualDate,
    maskFormat: "XX/XX/XXXX",
  },
  {
    /*
     * ADR-096 §1: la alternativa vieja (`[A-Z]{1,3}-?\d{4,8}-?\d?`) admitía
     * un guión pero nunca un espacio, que es como en la práctica siempre se
     * escribe una matrícula — medida contra 11 formas reales, acertaba
     * **una** (`MN12345`, la que nadie escribe), y el separador de miles la
     * rompía por el otro lado (`45.318` son 5 dígitos con un punto en el
     * medio, y el patrón pedía de 4 a 8 dígitos seguidos).
     *
     * Tres alternativas, en este orden: (1) el número pelado **anclado en la
     * etiqueta** — sin el `lookbehind` el patrón matchearía cualquier número
     * de 3-8 dígitos del expediente (fojas, artículos, montos); el
     * `lookbehind` es contexto que ancla, el match es solo el valor, nunca
     * la palabra "Matrícula" (mismo criterio de no sobre-captura que
     * `caratula-ar`, ADR-092); (2) el número CON separador de miles
     * (`M.N. 45.318`); (3) el número plano (`MN 12345`, `MP-12345`,
     * `M.P. 34567`...). El prefijo cubre `MN`, `MP`, `M.N.`, `M.P.` y el
     * separador admite espacio, guión o nada.
     *
     * La alternativa vieja SE RETIRA, y es una decisión medida, no un
     * descuido: conservada junto a las nuevas no aporta ninguna forma que
     * éstas no cubran, y sí un falso positivo sobre números de expediente
     * (`"Expediente A-12345"` → `"A-12345"`). Medido (ADR-096 §1): patrón de
     * hoy, 1/11 formas + 1 falso positivo; nuevo conservando la vieja, 11/11
     * + el mismo falso positivo; nuevo sin la vieja, 11/11 + 0 falsos
     * positivos. Flags `gu`: el `lookbehind` de longitud variable requiere
     * un motor Unicode-aware (V8 lo soporta).
     *
     * El `(?:-\d)?` final conserva la cola de un dígito que la alternativa
     * retirada sí tomaba (`MP-12345-6`). No es una de las once formas
     * medidas, pero estaba en la suite y en el `maskFormat` (`XX-XXXX-XX`)
     * desde ADR-012: sin él, ese valor se emitiría como `MP-12345` y el `-6`
     * quedaría a la vista — cobertura parcial, que es una fuga chica. Medido:
     * agregarlo da 12 de 12 formas y sigue en 0 falsos positivos, porque el
     * match ya viene anclado en el prefijo `M[NP]`.
     */
    id: "license-ar",
    entityType: EntityType.License,
    pattern: LICENSE_PATTERN,
    normalizer: normalizeLicense,
    maskFormat: "XX-XXXX-XX",
  },
  {
    /*
     * ADR-096 §2: el separador pasa de `\s?` a `[\s-]?` en las tres
     * variantes de patente (ésta y las dos de abajo) — el guión no está en
     * la chapa, está en cómo se TRANSCRIBE (`"ABC-123"`), y este motor lee
     * transcripciones, no chapas. Medido: 8/8 formas reales, 0 falsos
     * positivos sobre las trampas duras.
     */
    id: "plate-vieja-ar",
    entityType: EntityType.Plate,
    pattern: /\b[A-Z]{3}[\s-]?\d{3}\b/g,
    normalizer: normalizeUppercaseNoSpaces,
    maskFormat: "XXX XXX",
  },
  {
    // ADR-096 §2: mismo cambio de separador que plate-vieja-ar, ver el
    // comentario ahí.
    id: "plate-mercosur-ar",
    entityType: EntityType.Plate,
    pattern: /\b[A-Z]{2}[\s-]?\d{3}[\s-]?[A-Z]{2}\b/g,
    normalizer: normalizeUppercaseNoSpaces,
    maskFormat: "XX XXX XX",
  },
  {
    /*
     * ADR-096 §2: motovehículo Mercosur (1 letra + 3 dígitos + 3 letras) —
     * la tercera estructura de patente, y la que no estaba cubierta en
     * absoluto: los motovehículos entran al alcance del producto por primera
     * vez con este patrón. `maskFormat` propio ("X XXX XXX"), fiel a su
     * forma real — mismo criterio que ADR-029 §2 le dio a las otras dos
     * variantes de patente.
     */
    id: "plate-mercosur-moto-ar",
    entityType: EntityType.Plate,
    pattern: /\b[A-Z][\s-]?\d{3}[\s-]?[A-Z]{3}\b/g,
    normalizer: normalizeUppercaseNoSpaces,
    maskFormat: "X XXX XXX",
  },
  {
    /*
     * ADR-092 §1 — `"Apellido, Nombre"`, la forma canónica de una carátula
     * judicial. El apellido es **una palabra**, porque sin la coma como ancla
     * un apellido compuesto no se distingue de un topónimo (`"Mar del Plata,
     * Buenos Aires"`); el costo es que de `"Ríos de Paz Alberti, Marta"`
     * solo entra la última palabra.
     *
     * Los NOMBRES DE PILA son varios o uno **según si la carátula cierra**, y
     * esa distinción es ADR-122 §2. El límite de uno solo existía porque no
     * había nada que frenara al cuantificador: medido sobre la firma de la
     * pericia (`tests/integration/annotation-signature.test.ts`), con
     * `(?:\s+…)*` el patrón matchea `"Echeverria, Marta Date"` sobre
     * `"Echeverria, Marta Date: 07/07/2026"` — la ocurrencia cruza al run
     * siguiente, su envolvente se estira sobre los dos, y Grouping descarta
     * por solapamiento el grupo de **Fecha**. Es el mismo mecanismo que
     * ADR-088 §1 tuvo que cerrar en NER: una entidad que abarca dos runs no
     * solo tapa de más, hace **desaparecer** a su vecina.
     *
     * Cuando la carátula termina en `s/` o `c/`, en cambio, el freno existe y
     * es explícito, así que ahí el tramo se abre hasta 3 nombres sin reabrir
     * aquel agujero. Sin cierre sigue entrando uno solo, y el resto es
     * territorio del NER.
     *
     * `maskFormat` es el mismo que `MASK_FORMAT_BY_TYPE[Person]` de
     * `grouping-engine`: una carátula no tiene una forma de máscara propia,
     * a diferencia de las dos variantes de patente (ADR-029 §2).
     */
    id: "caratula-ar",
    entityType: EntityType.Person,
    /*
     * El orden de las dos ramas importa (ADR-122 §2): la alternancia de JS es
     * ordenada y las dos arrancan en el mismo índice, así que si la rama de la
     * MARCA fuera primero se quedaría con el match corto y truncaría el
     * nombre. Sobre `"Autos: López, María Fernanda c/ Empresa"` eso da
     * `"López, María"` en vez de `"López, María Fernanda"`. Va primero la que
     * tiene cierre.
     *
     * ADR-122 §1: los dos lados aceptan CAJA ALTA (`\p{Lu}\p{L}+`, no
     * `\p{Lu}\p{Ll}+`) y el separador puede venir en alta. Una carátula de
     * expediente se escribe `APELLIDO, NOMBRE S/ RECURSO DE CASACIÓN`: con la
     * forma anterior el patrón daba **0 matches en 20 páginas** de un fallo
     * escaneado, o sea que estaba apagado justo sobre el formato para el que
     * se escribió. El `8/` y el `$/` son los dos glifos que Tesseract puso de
     * verdad en lugar de la `S` (ADR-122 §3), no una lista defensiva.
     *
     * ADR-103: el match exige una MARCA DE CARÁTULA adyacente. Sin ella,
     * `Palabra, Palabra` es una forma que aparece en prosa normal todo el
     * tiempo, y producía dos clases de falso positivo que el checksum no
     * puede filtrar —mira el segundo término, y ahí sí hay un nombre—:
     *
     *   adverbio inicial   "Finalmente, Alejandro"
     *   ENUMERACIÓN        "Abril, Facundo"   <- dos personas REALES,
     *                                            emitidas como una sola
     *
     * La segunda es la grave: no inventa a nadie, **fusiona** a dos que
     * existen, y anonimizar a una arrastra a la otra sin que se note hasta
     * leer el PDF exportado — que es como se encontró.
     *
     * Dos vías, cualquiera alcanza: la palabra que la introduce ANTES
     * (`Autos: Pérez, Juan`) o las partículas que separan a las partes
     * DESPUÉS (`Pérez, Juan c/ Empresa`). La segunda es la que sostiene todo
     * lo de ADR-122: la caja alta y los nombres de más entran **solo** por
     * ahí, que es la vía con un límite del lado derecho.
     *
     * Las marcas incluyen las de **firma** y **perito**, y no por completitud:
     * la forma invertida aparece igual en la firma de una pericia
     * (`Firmado: Echeverria, Marta`) y al designar un profesional
     * (`perito a López, María`), que son contextos de carátula tanto como el
     * encabezado. La primera versión de este anclaje las perdía — lo
     * detectaron los tests de ADR-092, que las tenían codificadas.
     *
     * Esto revisa el juicio de ADR-092, que descartó el lookbehind con la
     * regla "no cambies un falso positivo por un falso negativo". La regla
     * vale cuando hay uno de cada lado; un FP que se ve y se apaga cuesta un
     * clic, uno que fusiona dos personas cuesta una fuga silenciosa.
     */
    pattern: CAPTION_PATTERN,
    checksum: firstNameIsInLexicon,
    normalizer: flipCaption,
    maskFormat: "XXXXX XXXXX",
  },
  {
    // ADR-275 §3. Va detrás de `caratula-ar`.
    id: "caratula-mayusculas-ar",
    entityType: EntityType.Person,
    pattern: UPPERCASE_CAPTION_PATTERN,
    checksum: isPersonCaption,
    normalizer: flipUppercaseCaption,
    maskFormat: "XXXXX XXXXX",
  },
  {
    /*
     * ADR-217 / caso 36 — una dirección con palabra clave es un patrón. El
     * modelo de nombres no marca todas las calles, y cuando no la marca quedan
     * a la vista la calle y la altura. Empieza en una palabra de vía («calle»,
     * «Av.»), que forma parte del valor, o justo después de una palabra de
     * domicilio («domicilio en»), que no; toma de una a seis palabras de nombre
     * y termina en la altura, que es obligatoria. Las piezas están armadas
     * arriba, en `ADDRESS_KEYWORD_PATTERN`.
     *
     * Una sola regla para las tres escrituras (normal, mayúsculas con tildes y
     * sin tildes): en mayúsculas todas las palabras empiezan con mayúscula, así
     * que el patrón tapa de más cuando una palabra de vía se usa como palabra
     * común con un número cerca (`LA CALLE ESTUVO CORTADA 3 HORAS` →
     * `CALLE ESTUVO CORTADA 3`). Es un costo aceptado por el mantenedor
     * (ADR-217, «Lo que se tapa de más») y está fijado en un test.
     *
     * `normalizeEntityValue` es la misma función que usa `ner-engine` para una
     * dirección: el mismo tramo detectado por los dos motores tiene la misma
     * identidad para el agrupador. Va última en la tabla; el match más largo
     * (caso 10) hace que una patente contenida («MAR 450» en «AVENIDA DEL MAR
     * 450») no se emita.
     */
    id: "address-keyword-ar",
    entityType: EntityType.Address,
    pattern: ADDRESS_KEYWORD_PATTERN,
    normalizer: normalizeEntityValue,
    maskFormat: "XXXXXX XXX",
  },
];
