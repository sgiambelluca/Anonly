import {
  buildOccurrenceContext,
  CancelledError,
  DetectionSource,
  EngineDisposedError,
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EventChannel,
  InvalidInputError,
  normalizeEntityValue,
  normalizeForComparison,
  sharesVerticalBand,
  type BoundingBox,
  type EngineContext,
  type EntityTypeId,
  type IEngine,
  type Occurrence,
  type Page,
  type TextMatch,
  type Word,
  type WordSpan,
} from "@anonly/shared";

import { passesContextGuard } from "./context-guard.js";
import { normalizeEmailReadWithQ, scanEmailReadWithQ } from "./email-q-scanner.js";
import { scanEmailDefault, type EmailMatchSpan } from "./email-scanner.js";
import { compileFormat, type CompiledFormat } from "./formats/format-automaton.js";
import { detectFormatSpans } from "./formats/format-detect.js";
import { validateFormat } from "./formats/format-validation.js";
import { userFormatMaskFormat, userFormatNormalizedValue } from "./formats/format-values.js";
import { BASE_CATALOG } from "./patterns/catalog.js";
import { DEFAULT_PATTERNS_AR } from "./patterns/default-ar.js";
import { RegexInvalidPatternError } from "./regex.errors.js";
import type {
  FindLiteralInput,
  RegexEngineInput,
  RegexEngineOutput,
  RegexPattern,
  RegexSearchInput,
} from "./regex.types.js";
import { passesRunGuard } from "./run-guard.js";

const DEFAULT_EMAIL_PATTERN = DEFAULT_PATTERNS_AR.find((pattern) => pattern.id === "email");

interface RawMatch {
  readonly patternId: string;
  readonly entityType: EntityTypeId;
  readonly startIndex: number;
  readonly endIndexExclusive: number;
  readonly rawValue: string;
  readonly normalizedValue: string;
  readonly checksumPassed: boolean;
  /** Ausente bajo un tipo propio (ADR-219 §3). */
  readonly maskFormat?: string;
  /** ADR-222 §2: el id del formato o patrón que matcheó. */
  readonly formatId: string;
  readonly formatOrigin: "base" | "user";
}

interface WordMapping {
  readonly bbox: BoundingBox;
  readonly wordSpan: WordSpan;
  readonly fragments?: ReadonlyArray<BoundingBox>;
}

/*
 * ADR-074 §2: parte `words[firstWordIndex..lastWordIndex]` en corridas de la
 * misma línea (`sharesVerticalBand`, comparando contra la última palabra de
 * la corrida actual — que, al recorrer en orden, es siempre la palabra
 * anterior). Una sola corrida ⇒ caso normal, sin fragments. Devuelve los
 * rectángulos ordenados por (y asc, x asc), como pide la Decisión.
 */
function fragmentWordsByLine(
  words: ReadonlyArray<Word>,
  firstWordIndex: number,
  lastWordIndex: number,
): ReadonlyArray<BoundingBox> | undefined {
  const runs: Word[][] = [];
  let currentRun: Word[] = [];

  for (let i = firstWordIndex; i <= lastWordIndex; i++) {
    const word = words[i];
    if (!word) continue;
    const lastOfRun = currentRun[currentRun.length - 1];
    if (lastOfRun && !sharesVerticalBand(lastOfRun.bbox, word.bbox)) {
      runs.push(currentRun);
      currentRun = [];
    }
    currentRun.push(word);
  }
  if (currentRun.length > 0) runs.push(currentRun);

  if (runs.length <= 1) return undefined;

  const fragments = runs.map((run): BoundingBox => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const word of run) {
      minX = Math.min(minX, word.bbox.x);
      minY = Math.min(minY, word.bbox.y);
      maxX = Math.max(maxX, word.bbox.x + word.bbox.width);
      maxY = Math.max(maxY, word.bbox.y + word.bbox.height);
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  });

  fragments.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
  return fragments;
}

function withGlobalFlag(pattern: RegExp): RegExp {
  return pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`);
}

/*
 * Recorre `text` con `pattern` y devuelve todos los matches crudos, ya con
 * normalizedValue y el resultado del checksum (si el patrón define uno). El
 * checksum recibe normalizedValue (no el valor crudo): es el formato
 * consistente que esperan los checksums de default-ar.ts (dígitos limpios).
 *
 * El espacio de BORDE del match se recorta acá, antes de que exista el
 * `RawMatch` (v1.6.2). `phone-mobile-ar` tiene un `[\s-]?` opcional ANTES de
 * su `\b` (ADR-022), así que sobre "CUIT 20-12345678-9" el match crudo es
 * `" 20-12345678"`, con el espacio adentro — y ese valor es el de la
 * `Occurrence` y termina siendo el `canonicalValue` del grupo. Un grupo cuyo
 * valor arranca con espacio **no puede encontrarse a sí mismo**: "Ver
 * ocurrencias" (ADR-084 §2) empuja ese valor al buscador y el matcheo por
 * palabra entera no lo halla. Recortar acá y no en cada consumidor deja un
 * solo lugar donde el espacio deja de existir; `passesRunGuard` ya no necesita
 * recortarlo por su cuenta. Un espacio nunca es parte de un identificador ni
 * un separador de corrida válido (ADR-075 §2), así que el recorte no cambia
 * qué se detecta: solo qué dice el valor.
 */
function buildRawMatch(
  pattern: RegexPattern,
  rawValue: string,
  startIndex: number,
  normalizer: (value: string) => string = pattern.normalizer,
): RawMatch {
  const normalizedValue = normalizer(rawValue);
  const checksumPassed = pattern.checksum ? pattern.checksum(normalizedValue) : true;
  return {
    patternId: pattern.id,
    entityType: pattern.entityType,
    startIndex,
    endIndexExclusive: startIndex + rawValue.length,
    rawValue,
    normalizedValue,
    checksumPassed,
    maskFormat: pattern.maskFormat,
    formatId: pattern.id,
    formatOrigin: "base",
  };
}

function runPattern(pattern: RegexPattern, text: string): RawMatch[] {
  const scanRegex = withGlobalFlag(pattern.pattern);
  scanRegex.lastIndex = 0;
  const results: RawMatch[] = [];
  let match: RegExpExecArray | null;

  while ((match = scanRegex.exec(text)) !== null) {
    const matched = match[0];
    if (matched.length === 0) {
      // Evita loop infinito si el patrón puede matchear string vacío.
      scanRegex.lastIndex += 1;
      continue;
    }
    const leadingSpaces = matched.length - matched.trimStart().length;
    const rawValue = matched.trim();
    if (rawValue.length === 0) continue;

    const startIndex = match.index + leadingSpaces;
    results.push(buildRawMatch(pattern, rawValue, startIndex));
  }

  return results;
}

/*
 * Caso 35 (ADR-211): de los spans de la forma con `Q`, se conservan los que
 * cumplen la condición de OCR —todas las `Word` que el span abarca tienen
 * `source: "ocr"`— y se descartan los que se superponen con un email con `@`.
 *
 * "Las Word que el span abarca" son las que tienen algún carácter dentro del
 * span, la misma regla con la que `mapSpanToWords` arma el `wordSpan` de la
 * ocurrencia (el espacio entre dos palabras no es una `Word`). Un span sin
 * ninguna `Word` no se acepta: sin palabras no hay origen que demostrar.
 *
 * Los spans de cada lista vienen en orden y sin superposición, así que los dos
 * recorridos son de una sola pasada (costo lineal en palabras y spans).
 */
function keepOcrOnlySpans(
  words: ReadonlyArray<Word>,
  spans: ReadonlyArray<EmailMatchSpan>,
): EmailMatchSpan[] {
  const offsets = computeWordOffsets(words);
  const kept: EmailMatchSpan[] = [];
  let firstCandidate = 0;

  for (const span of spans) {
    for (;;) {
      const offset = offsets[firstCandidate];
      if (offset === undefined || offset.end > span.startIndex) break;
      firstCandidate++;
    }

    let coveredWords = 0;
    let allOcr = true;
    for (let index = firstCandidate; index < offsets.length; index++) {
      const offset = offsets[index];
      if (offset === undefined || offset.start >= span.endIndexExclusive) break;
      coveredWords++;
      if (words[index]?.source !== "ocr") {
        allOcr = false;
        break;
      }
    }
    if (allOcr && coveredWords > 0) kept.push(span);
  }
  return kept;
}

function dropOverlappingSpans(
  candidates: ReadonlyArray<EmailMatchSpan>,
  winners: ReadonlyArray<EmailMatchSpan>,
): EmailMatchSpan[] {
  const kept: EmailMatchSpan[] = [];
  let firstWinner = 0;

  for (const candidate of candidates) {
    while (
      firstWinner < winners.length &&
      (winners[firstWinner]?.endIndexExclusive ?? Infinity) <= candidate.startIndex
    ) {
      firstWinner++;
    }
    const winner = winners[firstWinner];
    if (winner !== undefined && winner.startIndex < candidate.endIndexExclusive) continue;
    kept.push(candidate);
  }
  return kept;
}

/*
 * El email default: la búsqueda de ADR-181 (con `@`, sin cambios) y, después
 * de ella, la forma con `Q` de ADR-211. Las dos se arman como `RawMatch` del
 * mismo patrón (mismo tipo, mismo `maskFormat`); la segunda cambia solo el
 * normalizador, que restituye la `@`.
 */
function runEmailDefaultPattern(pattern: RegexPattern, page: Page): RawMatch[] {
  const text = page.text;
  const regularSpans = scanEmailDefault(text);
  const regularMatches = regularSpans.map(({ startIndex, endIndexExclusive }) =>
    buildRawMatch(pattern, text.slice(startIndex, endIndexExclusive), startIndex),
  );

  const readWithQSpans = scanEmailReadWithQ(text);
  if (readWithQSpans.length === 0) return regularMatches;

  const acceptedSpans = dropOverlappingSpans(
    keepOcrOnlySpans(page.words, readWithQSpans),
    regularSpans,
  );
  const readWithQMatches = acceptedSpans.map(({ startIndex, endIndexExclusive }) =>
    buildRawMatch(
      pattern,
      text.slice(startIndex, endIndexExclusive),
      startIndex,
      normalizeEmailReadWithQ,
    ),
  );
  return [...regularMatches, ...readWithQMatches];
}

/*
 * Caso 10 e ADR-222: overlap entre dos matches de una página. Algoritmo
 * genérico (no hardcodea DNI/CUIT): ordena por largo descendente, formato
 * propio antes que base, `startIndex` ascendente y orden de la lista que corre
 * (estable). Un match se acepta si no choca con ninguno ya aceptado, o si con
 * cada uno de los que choca cumple `emitBoth` (`emitirAmbos` del spec). Entre
 * dos formatos base el origen empata y `emitBoth` es falso: es la resolución
 * de siempre.
 */
function containsStrictly(outer: RawMatch, inner: RawMatch): boolean {
  return (
    outer.startIndex <= inner.startIndex &&
    inner.endIndexExclusive <= outer.endIndexExclusive &&
    outer.endIndexExclusive - outer.startIndex > inner.endIndexExclusive - inner.startIndex
  );
}

function emitBoth(a: RawMatch, m: RawMatch): boolean {
  return (
    a.entityType !== m.entityType &&
    !containsStrictly(a, m) &&
    !containsStrictly(m, a) &&
    (a.formatOrigin === "user" || m.formatOrigin === "user")
  );
}

function resolveOverlaps(matches: ReadonlyArray<RawMatch>): RawMatch[] {
  const indexed = matches.map((m, i) => ({ m, i }));
  indexed.sort((a, b) => {
    const lenA = a.m.endIndexExclusive - a.m.startIndex;
    const lenB = b.m.endIndexExclusive - b.m.startIndex;
    if (lenA !== lenB) return lenB - lenA;
    if (a.m.formatOrigin !== b.m.formatOrigin) return a.m.formatOrigin === "user" ? -1 : 1;
    if (a.m.startIndex !== b.m.startIndex) return a.m.startIndex - b.m.startIndex;
    return a.i - b.i;
  });

  const accepted: RawMatch[] = [];
  for (const { m } of indexed) {
    const clashes = accepted.filter(
      (a) => m.startIndex < a.endIndexExclusive && a.startIndex < m.endIndexExclusive,
    );
    if (clashes.every((a) => emitBoth(a, m))) accepted.push(m);
  }

  accepted.sort((a, b) => a.startIndex - b.startIndex);
  return accepted;
}

/*
 * Mapea un span de caracteres de Page.text (construido como
 * words.map(w => w.text).join(" "), ver 03_Data_Model.md §4) al rango de
 * Word[] que lo cubre, y calcula el bbox unión de esas palabras.
 */
function mapSpanToWords(
  words: ReadonlyArray<Word>,
  startIndex: number,
  endIndexExclusive: number,
): WordMapping | null {
  let offset = 0;
  let firstWordIndex = -1;
  let lastWordIndex = -1;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!word) continue;
    const wordStart = offset;
    const wordEnd = wordStart + word.text.length;

    if (wordEnd > startIndex && wordStart < endIndexExclusive) {
      if (firstWordIndex === -1) firstWordIndex = i;
      lastWordIndex = i;
    }

    offset = wordEnd + 1; // +1 por el separador " " que usa Page.text.
  }

  if (firstWordIndex === -1 || lastWordIndex === -1) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // ADR-066 §6: `rotation` viaja por la cadena `Word → Occurrence →
  // Replacement` dentro del bbox, pero la unión de arriba construye un bbox
  // NUEVO a partir de escalares — sin esto el campo se cae en silencio y el
  // pintado rotado de §7 nunca se activa. Se propaga solo si TODAS las
  // palabras del match coinciden en el ángulo (en la práctica comparten uno:
  // son tokens del mismo run). Si discrepan, la envolvente de dos direcciones
  // de avance no tiene un ángulo que la describa, así que queda ausente
  // (≡ 0) y el reemplazo se pinta horizontal, como antes de este ADR.
  let rotation: BoundingBox["rotation"];
  let rotationAgrees = true;

  for (let i = firstWordIndex; i <= lastWordIndex; i++) {
    const word = words[i];
    if (!word) continue;
    minX = Math.min(minX, word.bbox.x);
    minY = Math.min(minY, word.bbox.y);
    maxX = Math.max(maxX, word.bbox.x + word.bbox.width);
    maxY = Math.max(maxY, word.bbox.y + word.bbox.height);

    if (i === firstWordIndex) rotation = word.bbox.rotation;
    else if (word.bbox.rotation !== rotation) rotationAgrees = false;
  }

  const bbox: BoundingBox = {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    // exactOptionalPropertyTypes: spread condicional, nunca `rotation: undefined`.
    ...(rotationAgrees && rotation !== undefined ? { rotation } : {}),
  };

  // ADR-074 §3: el texto rotado no se fragmenta. Si alguna Word del match
  // declara `rotation` distinta de ausente/0, la envolvente ya es ajustada
  // (el run vertical está apilado en una columna) y partir por banda vertical
  // haría lo contrario de lo que hace falta.
  const hasRotatedWord = (() => {
    for (let i = firstWordIndex; i <= lastWordIndex; i++) {
      const r = words[i]?.bbox.rotation;
      if (r !== undefined && r !== 0) return true;
    }
    return false;
  })();
  const fragments = hasRotatedWord
    ? undefined
    : fragmentWordsByLine(words, firstWordIndex, lastWordIndex);

  return {
    bbox,
    wordSpan: { startIndex: firstWordIndex, endIndexExclusive: lastWordIndex + 1 },
    // exactOptionalPropertyTypes: spread condicional, nunca `fragments: undefined`.
    ...(fragments ? { fragments } : {}),
  };
}

/*
 * ADR-245 §4: las fuentes de texto de una página. `Page.text` siempre; y, en un
 * escaneo con capa invisible que pasó por OCR, `Page.hiddenLayer`, como si fuera
 * otra página con el mismo `index`: sus palabras y su texto reemplazan a los de
 * la página, y todo lo demás corre igual. Las dos se recorren por separado: un
 * dato no empieza en una fuente y termina en la otra.
 */
interface TextSource {
  readonly page: Page;
  readonly fromHiddenLayer: boolean;
}

function textSourcesOf(page: Page): ReadonlyArray<TextSource> {
  const { hiddenLayer } = page;
  if (hiddenLayer === undefined) return [{ page, fromHiddenLayer: false }];
  return [
    { page, fromHiddenLayer: false },
    {
      page: { ...page, words: hiddenLayer.words, text: hiddenLayer.text },
      fromHiddenLayer: true,
    },
  ];
}

function buildOccurrence(match: RawMatch, page: Page, fromHiddenLayer = false): Occurrence {
  const wordMapping = mapSpanToWords(page.words, match.startIndex, match.endIndexExclusive);
  const base = {
    id: crypto.randomUUID(),
    value: match.rawValue,
    normalizedValue: match.normalizedValue,
    bbox: wordMapping?.bbox ?? { x: 0, y: 0, width: 0, height: 0 },
    pageIndex: page.index,
    source: DetectionSource.Regex,
    confidence: 1.0,
    entityType: match.entityType,
    // ADR-029: maskFormat se copia del RegexPattern que matcheó (vía RawMatch,
    // ver runPattern). De un formato del generador bajo un tipo propio queda
    // ausente (ADR-219 §3): nunca se asigna explícitamente `undefined`.
    ...(match.maskFormat !== undefined ? { maskFormat: match.maskFormat } : {}),
    // ADR-222 §2: formatId y formatOrigin viajan juntos en toda ocurrencia de process.
    formatId: match.formatId,
    formatOrigin: match.formatOrigin,
  };
  // exactOptionalPropertyTypes: wordSpan, fragments y context solo se incluyen
  // si existen (nunca se asigna explícitamente `undefined`).
  const withWordSpan = wordMapping ? { ...base, wordSpan: wordMapping.wordSpan } : base;
  const withFragments = wordMapping?.fragments
    ? { ...withWordSpan, fragments: wordMapping.fragments }
    : withWordSpan;
  // ADR-105: la frase alrededor, con los offsets que este motor ya tiene sobre
  // `page.text`. La primitiva vive en `shared` porque ner-engine necesita
  // exactamente lo mismo y los motores no pueden importarse entre sí.
  const context = buildOccurrenceContext(page.text, match.startIndex, match.endIndexExclusive);
  const withContext = context ? { ...withFragments, context } : withFragments;
  // ADR-245 §4: lo encontrado en la capa invisible lleva la marca; el resto, nada.
  return fromHiddenLayer ? { ...withContext, fromHiddenLayer: true as const } : withContext;
}

// ─── Matcheo de texto literal (ADR-061 §1/§2, errata §8) ───────────────────
// Primitiva compartida por `searchText` y `findLiteral`: no es una corrida de
// detección, no usa `RegexPattern` ni el registro de patrones. La
// normalización (NFC + minúsculas + sin diacríticos) y el criterio de "misma
// línea" son `normalizeForComparison`/`sharesVerticalBand` de `@anonly/shared`
// (Contracts.md §6) — no se reimplementan acá (ADR-061 §2 errata).

/*
 * `Word` sale de partir el texto por whitespace (ADR-020 §1, pdf-engine y
 * ocr-engine por igual), así que un nombre pegado a puntuación sin espacio
 * ("Gorrister,") vive en un solo `Word.text = "Gorrister,"` y
 * `normalizeForComparison` no la saca (solo mayúsculas/diacríticos/espacios).
 * ADR-061 §2 (segunda errata) resolvió eso recortando la puntuación de
 * **borde**; ADR-089 §1 lo generaliza a partir por toda la puntuación, esté
 * en el borde o adentro, en los dos lados de la comparación. Un borde deja de
 * ser un caso especial, y con eso dejan de fallar los dos casos que el recorte
 * de borde no cubría: "Pérez,Juan" pegado sin espacio, y un prefijo de un
 * identificador más largo.
 */

/*
 * ADR-089 §1: parte un texto ya normalizado en **sub-tokens** — corridas
 * maximales de [\p{L}\p{N}]. "pérez,juan" da ["perez", "juan"], "20-12345678-9"
 * da ["20", "12345678", "9"]. Reemplaza al recorte de puntuación de borde: un
 * borde deja de ser un caso especial porque toda la puntuación separa igual,
 * esté donde esté. Es lo que hace que dónde el extractor puso el límite de
 * palabra —cosa que el usuario no ve— deje de decidir si la búsqueda anda.
 */
const SUBTOKEN_RE = /[\p{L}\p{N}]+/gu;

function splitIntoSubTokens(normalized: string): string[] {
  return normalized.match(SUBTOKEN_RE) ?? [];
}

/*
 * Normaliza primero, tokeniza después: el colapso de espacios repetidos de
 * `normalizeForComparison` sale gratis (§13 caso 17), sin código extra acá.
 * Un valor vacío o solo de puntuación normaliza a algo sin ninguna corrida
 * alfanumérica → cero sub-tokens, sin recorrer el documento (ADR-061 §6/§8).
 */
function tokenizeLiteralValue(value: string): string[] {
  return splitIntoSubTokens(normalizeForComparison(value));
}

interface WordOffset {
  readonly start: number;
  readonly end: number;
}

/*
 * Offset de cada Word dentro de Page.text, con la misma acumulación que usa
 * mapSpanToWords puertas adentro (`words.map(w => w.text).join(" ")`, +1 por
 * el separador). Se recalcula acá porque el barrido de más abajo encuentra
 * rangos de ÍNDICE de palabra y mapSpanToWords espera un rango de OFFSET de
 * texto — la dirección inversa de lo que esa función ya resuelve.
 */
function computeWordOffsets(words: ReadonlyArray<Word>): WordOffset[] {
  const offsets: WordOffset[] = [];
  let offset = 0;
  for (const word of words) {
    const start = offset;
    const end = start + word.text.length;
    offsets.push({ start, end });
    offset = end + 1;
  }
  return offsets;
}

interface WordWindowMatch {
  readonly startWordIndex: number;
  readonly endWordIndexExclusive: number;
}

/**
 * ADR-089 §2: cuánto se afloja la comparación. `Exact` es lo que usa
 * `findLiteral` —y con él "Agregar como…", que barre el documento entero y
 * crea reemplazos reales—; `LastTokenPrefix` es lo que usa la lupa, que solo
 * resalta. La asimetría es el punto: encontrar de más cuesta un resaltado de
 * un lado y texto tapado de más del otro.
 */
const enum MatchMode {
  Exact = "exact",
  LastTokenPrefix = "last-token-prefix",
}

/** Un sub-token del documento, con la palabra de la que salió. */
interface DocumentSubToken {
  readonly text: string;
  readonly wordIndex: number;
}

function documentSubTokens(words: ReadonlyArray<Word>): DocumentSubToken[] {
  const subTokens: DocumentSubToken[] = [];
  words.forEach((word, wordIndex) => {
    for (const text of splitIntoSubTokens(normalizeForComparison(word.text))) {
      subTokens.push({ text, wordIndex });
    }
  });
  return subTokens;
}

/*
 * Barrido por ventana deslizante de `queryTokens.length` sub-tokens
 * consecutivos del documento (ADR-089 §1; antes era por palabra entera).
 * Devuelve el rango de PALABRAS que toca cada coincidencia — puede empezar o
 * terminar a mitad de palabra, y en ese caso la palabra entra entera, porque
 * `Word.bbox` es la geometría más fina que existe (ADR-089 §3).
 *
 * Se sigue exigiendo banda vertical compartida (`sharesVerticalBand`,
 * `@anonly/shared`) entre palabras consecutivas: contiguas en `Page.words` no
 * alcanza, sin eso la última palabra de una línea y la primera de la
 * siguiente se leerían como una sola línea (§13 caso 16). Dos sub-tokens de
 * la MISMA palabra no necesitan el chequeo — comparten bbox por
 * construcción.
 *
 * Avanza hasta el final de la coincidencia (no reporta solapados) y 1
 * posición si no matcheó.
 */
function slideWordWindowMatches(
  words: ReadonlyArray<Word>,
  queryTokens: ReadonlyArray<string>,
  mode: MatchMode,
): WordWindowMatch[] {
  const matches: WordWindowMatch[] = [];
  if (queryTokens.length === 0) return matches;

  const subTokens = documentSubTokens(words);
  if (subTokens.length < queryTokens.length) return matches;

  const lastQueryIndex = queryTokens.length - 1;

  let i = 0;
  while (i <= subTokens.length - queryTokens.length) {
    let matched = true;
    for (let j = 0; j < queryTokens.length; j++) {
      const subToken = subTokens[i + j];
      const token = queryTokens[j];
      if (!subToken || token === undefined) {
        matched = false;
        break;
      }
      const acceptsPrefix = mode === MatchMode.LastTokenPrefix && j === lastQueryIndex;
      if (acceptsPrefix ? !subToken.text.startsWith(token) : subToken.text !== token) {
        matched = false;
        break;
      }
      if (j > 0) {
        const previous = subTokens[i + j - 1];
        if (!previous) {
          matched = false;
          break;
        }
        const previousWord = words[previous.wordIndex];
        const word = words[subToken.wordIndex];
        if (
          previous.wordIndex !== subToken.wordIndex &&
          (!previousWord || !word || !sharesVerticalBand(previousWord.bbox, word.bbox))
        ) {
          matched = false;
          break;
        }
      }
    }

    if (matched) {
      const first = subTokens[i];
      const last = subTokens[i + lastQueryIndex];
      if (first && last) {
        matches.push({
          startWordIndex: first.wordIndex,
          endWordIndexExclusive: last.wordIndex + 1,
        });
      }
      i += queryTokens.length;
    } else {
      i += 1;
    }
  }
  return matches;
}

/*
 * La primitiva por página (checklist §15 item 10c). `searchText` y
 * `findLiteral` arman su propio recorrido de páginas alrededor de esta
 * función: así `findLiteral` conserva su chequeo de `abortSignal` **entre**
 * páginas — un núcleo por documento lo borraría en silencio (ADR-061 §8
 * errata, punto 6).
 */
function collectPageTextMatches(
  page: Page,
  queryTokens: ReadonlyArray<string>,
  mode: MatchMode,
): TextMatch[] {
  const wordMatches = slideWordWindowMatches(page.words, queryTokens, mode);
  if (wordMatches.length === 0) return [];

  const offsets = computeWordOffsets(page.words);
  const matches: TextMatch[] = [];

  for (const { startWordIndex, endWordIndexExclusive } of wordMatches) {
    const startOffset = offsets[startWordIndex];
    const endOffset = offsets[endWordIndexExclusive - 1];
    if (!startOffset || !endOffset) continue;

    const wordMapping = mapSpanToWords(page.words, startOffset.start, endOffset.end);
    if (!wordMapping) continue;

    const text = page.words
      .slice(startWordIndex, endWordIndexExclusive)
      .map((w) => w.text)
      .join(" ");

    matches.push({
      pageIndex: page.index,
      bbox: wordMapping.bbox,
      text,
      wordSpan: wordMapping.wordSpan,
    });
  }

  return matches;
}

/*
 * Agrega a un TextMatch lo que el matcheo no trae: `id`, `source: Manual`,
 * `confidence: 1.0`, el `entityType` del input y `normalizedValue` derivado
 * de `match.text` (ADR-061 §8 errata, punto 3).
 *
 * ADR-115 §1: `normalizedValue` sale de `normalizeEntityValue`, no de
 * `normalizeForComparison`. `match.text` son las **palabras enteras** que la
 * coincidencia tocó (ADR-089 §3), así que arrastra la puntuación que tuvieran
 * pegada: buscar el apellido de un expediente devuelve `SUAREZ,` en el sello,
 * `“SUAREZ,` en la carátula y `Suarez.` al final de una oración. Sin el
 * recorte de bordes esas tres son tres claves distintas, y el pase difuso de
 * grouping no las junta —0,857 y 0,750 contra un umbral de 0,88—, así que un
 * solo apellido agregado a mano abría cuatro grupos.
 */
function buildManualOccurrence(
  match: TextMatch,
  entityType: EntityTypeId,
  fromHiddenLayer = false,
): Occurrence {
  return {
    id: crypto.randomUUID(),
    value: match.text,
    normalizedValue: normalizeEntityValue(match.text),
    bbox: match.bbox,
    pageIndex: match.pageIndex,
    source: DetectionSource.Manual,
    confidence: 1.0,
    entityType,
    wordSpan: match.wordSpan,
    // ADR-245 §4: un literal hallado en la capa invisible lleva la marca.
    ...(fromHiddenLayer ? { fromHiddenLayer: true as const } : {}),
  };
}

interface CompiledUserFormat {
  readonly id: string;
  readonly entityType: EntityTypeId;
  readonly compiled: CompiledFormat;
}

/** Un formato del generador prendido, en el orden de la configuración. `format: null` = descartado al init. */
interface UserFormatEntry {
  readonly id: string;
  readonly basedOn: string | undefined;
  readonly format: CompiledUserFormat | null;
}

/** La lista que corre, armada por `init` (§6, «Qué corre»). */
interface RunPlan {
  readonly basePatterns: ReadonlyArray<RegexPattern>;
  /** Referencias a otros catálogos descartadas, en el orden de la configuración. */
  readonly skippedRefIds: ReadonlyArray<string>;
  readonly userFormats: ReadonlyArray<UserFormatEntry>;
}

function compileUserFormats(ctx: EngineContext): ReadonlyArray<UserFormatEntry> {
  const { userFormats, userTypes } = ctx.config.detection;
  const entries: UserFormatEntry[] = [];
  for (const definition of userFormats) {
    if (!definition.enabled) continue;
    const { ok, issues } = validateFormat(definition, { userTypes, existingFormats: [] });
    if (!ok) {
      // Sin nombre ni piezas del formato: solo su id y los códigos de sus problemas.
      const reason = issues.map((issue) => issue.code).join(", ");
      const error = new RegexInvalidPatternError(definition.id, reason);
      ctx.logger.warn(error.message, {
        code: error.code,
        formatId: definition.id,
        issues: issues.map((issue) => issue.code),
      });
      entries.push({ id: definition.id, basedOn: definition.basedOn, format: null });
      continue;
    }
    entries.push({
      id: definition.id,
      basedOn: definition.basedOn,
      format: {
        id: definition.id,
        entityType: definition.entityType,
        compiled: compileFormat(definition),
      },
    });
  }
  return entries;
}

/*
 * §6, «Qué corre»: los base del país activo y los universales, sin los
 * apagados por `baseFormats` ni los que tienen una copia prendida y válida;
 * las referencias (todas se descartan en la 1.1, caso 51); y los formatos del
 * generador.
 */
function buildRunPlan(ctx: EngineContext): RunPlan {
  const { country, baseFormats, catalogRefs } = ctx.config.detection;
  const userFormats = compileUserFormats(ctx);

  const replaced = new Set<string>();
  for (const entry of userFormats) {
    if (entry.format !== null && entry.basedOn !== undefined) replaced.add(entry.basedOn);
  }
  const disabled = new Set(
    baseFormats.filter((setting) => !setting.enabled).map((setting) => setting.formatId),
  );
  const basePatterns = BASE_CATALOG.filter(
    ({ info }) => info.country === country || info.country === "universal",
  )
    .map(({ pattern }) => pattern)
    .filter((pattern) => !disabled.has(pattern.id) && !replaced.has(pattern.id));

  const skippedRefIds: string[] = [];
  for (const ref of catalogRefs) {
    if (!ref.enabled) continue;
    // En la 1.1 no hay otro catálogo (ADR-221 §7): toda referencia se descarta.
    ctx.logger.warn("Referencia a otro catálogo descartada: no hay otro catálogo en la 1.1", {
      formatId: ref.id,
    });
    skippedRefIds.push(ref.id);
  }

  return { basePatterns, skippedRefIds, userFormats };
}

/*
 * ADR-220 §2/§5: recorre la página con el autómata del formato y arma sus
 * `RawMatch`: tipo de la definición, valor normalizado como el de su tipo
 * (o `alphanumericKey` bajo un tipo propio), máscara por caracteres bajo un
 * tipo base, `formatId` y `formatOrigin: "user"`. Un formato del generador no
 * tiene checksum.
 */
function runUserFormat(format: CompiledUserFormat, text: string): RawMatch[] {
  return detectFormatSpans(format.compiled, text).map(({ start, end }) => {
    const rawValue = text.slice(start, end);
    const maskFormat = userFormatMaskFormat(format.entityType, rawValue);
    return {
      patternId: format.id,
      entityType: format.entityType,
      startIndex: start,
      endIndexExclusive: end,
      rawValue,
      normalizedValue: userFormatNormalizedValue(format.entityType, rawValue),
      checksumPassed: true,
      ...(maskFormat !== undefined ? { maskFormat } : {}),
      formatId: format.id,
      formatOrigin: "user" as const,
    };
  });
}

export class RegexEngine implements IEngine {
  readonly id = EngineId.Regex;

  private ctx: EngineContext | null = null;
  /** La lista que corre (ADR-221, ADR-223 §2): base, referencias descartadas y formatos del generador. */
  private plan: RunPlan = { basePatterns: DEFAULT_PATTERNS_AR, skippedRefIds: [], userFormats: [] };
  private initialized = false;
  private disposed = false;

  /*
   * Compila los formatos del generador de `ctx.config.detection.userFormats`
   * (ADR-220 §2): los prendidos que pasan `validateFormat`. Uno que no pasa se
   * descarta con `REGEX_INVALID_PATTERN` y un `warn` —nunca se lanza hacia el
   * caller— y los demás siguen (§6, «Qué corre», paso 3). `existingFormats` va
   * vacío: el nombre es para la interfaz, así que dos formatos con el mismo
   * nombre corren los dos.
   */
  init(ctx: EngineContext): Promise<void> {
    this.ctx = ctx;
    this.plan = buildRunPlan(ctx);
    this.initialized = true;
    this.disposed = false;
    ctx.logger.info("Regex Engine initialized");
    return Promise.resolve();
  }

  /*
   * No es `async`: no hay ninguna operación asincrónica real en el cuerpo
   * (todo el trabajo es cómputo síncrono sobre `Document` en memoria, §12).
   * Se envuelve en try/catch devolviendo Promise.resolve/reject explícitos
   * para conservar el contrato `Promise<RegexEngineOutput>` de §6 sin
   * disparar @typescript-eslint/require-await — mismo patrón que
   * `PdfEngine.fuseOcrPage` (pdf-engine/src/pdf.engine.ts).
   */
  process(input: RegexEngineInput, ctx: EngineContext): Promise<RegexEngineOutput> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();

      if (input == null) {
        throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Regex });
      }

      const { document } = input;
      const startedAt = Date.now();

      // Caso 1 (§13): documento vacío → 0 ocurrencias, sin emitir nada.
      if (document.pages.length === 0) {
        return Promise.resolve({
          documentId: document.id,
          occurrenceCount: 0,
          durationMs: Date.now() - startedAt,
        });
      }

      let occurrenceCount = 0;
      const failedPages = new Map<string, number[]>();

      for (const originalPage of document.pages) {
        // Caso 11 (§13): cancelación entre páginas.
        if (ctx.abortSignal.aborted) {
          throw new CancelledError(document.id);
        }

        // ADR-245 §4: el texto de la página y, si la tiene, el de su capa invisible.
        for (const { page, fromHiddenLayer } of textSourcesOf(originalPage)) {
          // Caso 2 (§13): sin texto → 0 ocurrencias en esa fuente.
          if (page.text.trim().length === 0) {
            continue;
          }

          const rawMatches: RawMatch[] = [];
          for (const pattern of this.plan.basePatterns) {
            const patternMatches =
              pattern === DEFAULT_EMAIL_PATTERN
                ? runEmailDefaultPattern(pattern, page)
                : runPattern(pattern, page.text);
            rawMatches.push(...patternMatches);
          }
          // ADR-220: los formatos del generador corren después de los base, y
          // siguen el camino de cualquier match (checksum, guarda, solapamientos).
          // ADR-220 §6: un fallo del recorrido saltea el formato en esa página;
          // si falla en las dos fuentes de la misma página, la página figura una vez.
          for (const entry of this.plan.userFormats) {
            if (entry.format === null) continue;
            try {
              rawMatches.push(...runUserFormat(entry.format, page.text));
            } catch (err: unknown) {
              const pages = failedPages.get(entry.id) ?? [];
              if (!pages.includes(page.index)) pages.push(page.index);
              failedPages.set(entry.id, pages);
              // Nunca el message ni el stack: pueden arrastrar texto de la página (§11).
              ctx.logger.warn("Un formato del generador falló en una página y se salteó", {
                formatId: entry.id,
                pageIndex: page.index,
                errorName: err instanceof Error ? err.name : "UnknownError",
              });
            }
          }

          // Casos 4-5 (§13): checksum inválido (CUIT, Luhn) descarta el match.
          // ADR-075 §2/§4: un match sin letras dentro de una corrida con letras
          // es un tramo de un identificador más largo, no la entidad de su tipo.
          // ADR-275 §1: un monto no es un DNI, ni la cita de una norma una patente.
          const validMatches = rawMatches.filter(
            (m) =>
              m.checksumPassed &&
              passesRunGuard(
                page.text,
                m.startIndex,
                m.endIndexExclusive,
                m.rawValue,
                m.formatId,
              ) &&
              passesContextGuard(page.text, m.startIndex, m.endIndexExclusive, m.formatId),
          );
          // Caso 10 (§13): overlap → gana el match más largo en el mismo span.
          const resolvedMatches = resolveOverlaps(validMatches);

          for (const match of resolvedMatches) {
            const occurrence = buildOccurrence(match, page, fromHiddenLayer);
            ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
              documentId: document.id,
              occurrence,
            });
            occurrenceCount++;
          }
        }
      }

      const durationMs = Date.now() - startedAt;
      const skippedFormats = this.collectSkippedFormats(document.pages.length, failedPages);
      ctx.bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: document.id,
        occurrenceCount,
        durationMs,
        ...(skippedFormats.length > 0 ? { skippedFormats } : {}),
      });

      ctx.logger.info(`Regex Engine terminó documento ${document.id}`, {
        documentId: document.id,
        occurrenceCount,
        durationMs,
      });

      return Promise.resolve({ documentId: document.id, occurrenceCount, durationMs });
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /*
   * ADR-061 §1/§6: búsqueda de un valor literal, no una corrida de
   * detección. No es `async` por la misma razón que `process` (todo el
   * trabajo es cómputo síncrono; ver el comentario sobre `process` más
   * arriba). Guardas (`assertNotDisposed`/`assertInitialized`) y manejo de
   * `AbortSignal` idénticos a `process`, pero **nunca** emite
   * `REGEX_FINISHED` ni toca los formatos que `init` compiló —
   * esos son solo para las corridas de `process` (§1).
   */
  findLiteral(input: FindLiteralInput, ctx: EngineContext): Promise<RegexEngineOutput> {
    try {
      this.assertNotDisposed();
      this.assertInitialized();

      if (input == null) {
        throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Regex });
      }

      const { document, value, entityType } = input;
      const startedAt = Date.now();
      const queryTokens = tokenizeLiteralValue(value);

      let occurrenceCount = 0;

      if (queryTokens.length > 0) {
        for (const page of document.pages) {
          if (ctx.abortSignal.aborted) {
            throw new CancelledError(document.id);
          }

          // ADR-245 §4: también busca en la capa invisible, con la marca.
          for (const source of textSourcesOf(page)) {
            for (const match of collectPageTextMatches(source.page, queryTokens, MatchMode.Exact)) {
              const occurrence = buildManualOccurrence(match, entityType, source.fromHiddenLayer);
              ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
                documentId: document.id,
                occurrence,
              });
              occurrenceCount++;
            }
          }
        }
      }

      const durationMs = Date.now() - startedAt;

      // Sin log del `value` buscado: puede ser el dato sensible mismo que el
      // usuario está tratando de anonimizar (Contracts.md §3.3: "nunca
      // loguear contenido del documento").
      ctx.logger.info(`Regex Engine (findLiteral) terminó documento ${document.id}`, {
        documentId: document.id,
        entityType,
        occurrenceCount,
        durationMs,
      });

      return Promise.resolve({ documentId: document.id, occurrenceCount, durationMs });
    } catch (err: unknown) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /*
   * ADR-061 §8 errata: la primitiva de solo lectura detrás de la lupa del
   * visor. Sincrónica (Contracts.md §3.5: `IPipelineOrchestrator.findText`
   * está declarado sin `Promise`) y sin `EngineContext` — no emite, no
   * cancela (una llamada sincrónica no tiene nada que cancelar), no loguea
   * la `query` (mismo criterio que el `value` de `findLiteral`, Contracts.md
   * §3.3: es texto que el usuario busca en un documento sensible). Las
   * guardas de ciclo de vida sí se conservan y, al no estar en un
   * try/Promise.reject, lanzan sincrónicamente.
   */
  searchText(input: RegexSearchInput): ReadonlyArray<TextMatch> {
    this.assertNotDisposed();
    this.assertInitialized();

    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Regex });
    }

    const { document, query } = input;
    const queryTokens = tokenizeLiteralValue(query);
    if (queryTokens.length === 0) return [];

    const matches: TextMatch[] = [];
    for (const page of document.pages) {
      matches.push(...collectPageTextMatches(page, queryTokens, MatchMode.LastTokenPrefix));
    }
    return matches;
  }

  dispose(): Promise<void> {
    this.disposed = true;
    this.initialized = false;
    this.plan = { basePatterns: [], skippedRefIds: [], userFormats: [] };
    this.ctx = null;
    return Promise.resolve();
  }

  /*
   * §6: una entrada por formato, en el orden de la lista que corre (primero las
   * referencias, después los formatos del generador). Los descartados al init
   * figuran con todas las páginas; los que fallaron, con esas páginas en orden.
   */
  private collectSkippedFormats(
    pageCount: number,
    failedPages: ReadonlyMap<string, ReadonlyArray<number>>,
  ): ReadonlyArray<{ readonly formatId: string; readonly pageIndices: ReadonlyArray<number> }> {
    const allPages = Array.from({ length: pageCount }, (_, index) => index);
    const skipped: Array<{ formatId: string; pageIndices: ReadonlyArray<number> }> = [];
    for (const formatId of this.plan.skippedRefIds) {
      skipped.push({ formatId, pageIndices: allPages });
    }
    for (const entry of this.plan.userFormats) {
      const pageIndices = entry.format === null ? allPages : (failedPages.get(entry.id) ?? []);
      if (pageIndices.length > 0) skipped.push({ formatId: entry.id, pageIndices });
    }
    return skipped;
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new EngineNotInitializedError(EngineId.Regex);
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new EngineDisposedError(EngineId.Regex);
    }
  }
}
