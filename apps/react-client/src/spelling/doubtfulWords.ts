/**
 * Qué palabras de un escaneo conviene revisar, y qué se sugiere (ADR-273 §2 y
 * §3). Puro: el diccionario entra como función.
 */

export interface ReadWord {
  readonly text: string;
  readonly confidence: number;
}

export interface ReadPage {
  readonly pageIndex: number;
  readonly words: readonly ReadWord[];
}

/** Dónde está la palabra. `before` y `after` son los signos pegados, que no cambian. */
export interface WordPlace {
  readonly pageIndex: number;
  readonly wordIndex: number;
  readonly before: string;
  readonly after: string;
}

export interface DoubtfulWord {
  /** Lo que se leyó, sin los signos pegados. */
  readonly read: string;
  /** Todas las veces que se leyó así, en orden. */
  readonly places: readonly WordPlace[];
  readonly suggestions: readonly string[];
  /** Está en el diccionario: se ofrece dejarla, y no la sugerencia. */
  readonly known: boolean;
}

/** Por debajo, el OCR dudó tanto que se muestra aunque la palabra exista. */
const UNSURE = 0.5;
/** Un nombre propio leído con más que esto se da por bueno. */
const SURE_NAME = 0.8;
const MAX_SUGGESTIONS = 3;
/** Con menos palabras, la proporción no dice en qué idioma está la hoja. */
const ENOUGH_WORDS = 10;

/** Lo que el OCR confunde, en los dos sentidos. */
const CONFUSED: readonly (readonly [string, string])[] = [
  ["l", "i"],
  ["l", "1"],
  ["i", "1"],
  ["l", "t"],
  ["i", "t"],
  ["l", "f"],
  ["f", "t"],
  ["r", "t"],
  ["i", "j"],
  ["g", "q"],
  ["c", "e"],
  ["c", "o"],
  ["o", "e"],
  ["o", "0"],
  ["a", "e"],
  ["a", "o"],
  ["a", "s"],
  ["s", "5"],
  ["u", "n"],
  ["r", "n"],
  ["h", "b"],
  ["y", "v"],
  ["n", "ñ"],
  ["a", "á"],
  ["e", "é"],
  ["i", "í"],
  ["o", "ó"],
  ["u", "ú"],
  ["l", "í"],
  ["rn", "m"],
  ["nn", "m"],
  ["ri", "n"],
  ["ii", "n"],
  ["ii", "u"],
  ["cl", "d"],
];
/** Las letras finas, que el OCR se saltea: «cientes» por «clientes». */
const THIN = "il";
const LETTERS = "abcdefghijklmnopqrstuvwxyzáéíóúüñ";
const DIGIT_FOR: Readonly<Record<string, string>> = {
  O: "0",
  o: "0",
  I: "1",
  l: "1",
  S: "5",
  B: "8",
  Z: "2",
};

type IsWord = (word: string) => boolean;

/** Términos de un expediente que el diccionario no trae. */
const LEGAL = new Set(["actora", "actoras", "codemandado", "codemandada"]);

function splitSigns(text: string): readonly [before: string, core: string, after: string] {
  const match = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(text);
  return [match?.[1] ?? "", match?.[2] ?? "", match?.[3] ?? ""];
}

const withoutAccent = (word: string): string =>
  word
    .normalize("NFD")
    .replace(/([aeiou])\u0301/g, "$1")
    .normalize("NFC");

/** «notifíquese», «entregárselo»: el diccionario trae el verbo sin los pronombres. */
function isWithPronouns(word: string, isWord: IsWord): boolean {
  for (let tail = 2; tail <= 6 && word.length - tail >= 3; tail += 1) {
    if (!/^(me|te|se|nos|os)?(l[aoe]s?)?$/.test(word.slice(-tail))) continue;
    const verb = word.slice(0, -tail);
    // «hagámonos» pierde la s de «hagamos».
    if ([verb, withoutAccent(verb), `${withoutAccent(verb)}s`].some(isWord)) return true;
  }
  return false;
}

function isKnown(word: string, isWord: IsWord): boolean {
  if (word.includes("-")) {
    const parts = word.split("-").filter((part) => part !== "");
    return parts.length > 1 && parts.every((part) => isKnown(part, isWord));
  }
  const lower = word.toLowerCase();
  return isWord(word) || isWord(lower) || LEGAL.has(lower) || isWithPronouns(lower, isWord);
}

/** Con la mayúscula de lo leído. */
function likeRead(word: string, read: string): string {
  if (read.length > 1 && read === read.toUpperCase()) return word.toUpperCase();
  const [first = ""] = read;
  return first !== first.toLowerCase() ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word;
}

/** Las palabras que salen de reponer una letra fina, o de cambiar algo que el OCR confunde. */
function lookAlikes(word: string, isWord: IsWord): readonly string[] {
  const found = new Set<string>();
  for (let at = 1; at <= word.length; at += 1) {
    for (const letter of THIN) {
      const candidate = word.slice(0, at) + letter + word.slice(at);
      if (isWord(candidate)) found.add(candidate);
    }
  }
  for (const pair of CONFUSED) {
    for (const [from, to] of [pair, [pair[1], pair[0]] as const]) {
      for (let at = word.indexOf(from); at >= 0; at = word.indexOf(from, at + 1)) {
        const candidate = word.slice(0, at) + to + word.slice(at + from.length);
        if (isWord(candidate)) found.add(candidate);
      }
    }
  }
  return [...found];
}

/** Las palabras a una letra de distancia. */
function oneLetterAway(word: string, isWord: IsWord): readonly string[] {
  const found = new Set<string>();
  const add = (candidate: string): void => {
    if (candidate.length > 1 && candidate !== word && isWord(candidate)) found.add(candidate);
  };
  for (let at = 0; at <= word.length; at += 1) {
    const [head, tail] = [word.slice(0, at), word.slice(at)];
    if (tail !== "") add(head + tail.slice(1));
    for (const letter of LETTERS) {
      add(head + letter + tail);
      if (tail !== "") add(head + letter + tail.slice(1));
    }
  }
  return [...found];
}

/** «45O.000» es un número; un código como «AB123» no. */
function asNumber(text: string): string | null {
  const digits = text.replace(/[OoIlSBZ]/g, (letter) => DIGIT_FOR[letter] ?? letter);
  const read = text.match(/\d/g)?.length ?? 0;
  const swapped = [...text].filter((letter, at) => letter !== digits[at]).length;
  return swapped > 0 && read > swapped && /^\d+([.,:/-]\d+)*$/.test(digits) ? digits : null;
}

interface Token {
  readonly place: WordPlace;
  readonly core: string;
  readonly confidence: number;
  readonly known: boolean;
  /** El renglón la corta: es un pedazo, y no se busca en el diccionario. */
  readonly cut: boolean;
}

function tokensOf(page: ReadPage, isWord: IsWord): readonly Token[] {
  const parts = page.words.map(({ text }) => splitSigns(text.normalize("NFC")));
  const isCut = (index: number): boolean =>
    /\p{L}$/u.test(parts[index]?.[1] ?? "") && /^[-‐­]$/u.test(parts[index]?.[2] ?? "");
  return parts.map(([before, core, after], wordIndex) => ({
    place: { pageIndex: page.pageIndex, wordIndex, before, after },
    core,
    confidence: page.words[wordIndex]?.confidence ?? 0,
    known: isKnown(core, isWord),
    cut: isCut(wordIndex) || isCut(wordIndex - 1),
  }));
}

/** Solo letras, o con guiones: una dirección web o «art.5» no se buscan en el diccionario. */
const isPlainWord = (core: string): boolean => /^\p{L}[\p{L}-]*\p{L}$/u.test(core);

export function findDoubtful(pages: readonly ReadPage[], isWord: IsWord): readonly DoubtfulWord[] {
  const found = new Map<string, { known: boolean; readonly places: WordPlace[] }>();
  const inDocument = new Set<string>();
  const numbers = new Map<string, string>();

  for (const page of pages) {
    const tokens = tokensOf(page, isWord);
    const plain = tokens.filter(({ core, cut }) => core.length > 2 && isPlainWord(core) && !cut);
    const unknown = plain.filter(({ known }) => !known).length;
    const foreign = plain.length >= ENOUGH_WORDS && unknown > plain.length / 2;
    for (const token of tokens) {
      const { core, confidence, known, place, cut } = token;
      if (core === "") continue;
      if (known && confidence >= SURE_NAME) inDocument.add(core.toLowerCase());
      const number = asNumber(core);
      if (number !== null) numbers.set(core, number);
      const missing = isPlainWord(core) && core.length > 2 && !known && !cut && !foreign;
      const name = core.charAt(0) !== core.charAt(0).toLowerCase();
      const doubtful =
        (confidence < UNSURE && (core.length > 2 || !known)) ||
        number !== null ||
        (missing &&
          (!name || confidence < SURE_NAME || lookAlikes(core.toLowerCase(), isWord).length > 0));
      if (!doubtful) continue;
      const same = found.get(core);
      if (same === undefined) found.set(core, { known, places: [place] });
      else same.places.push(place);
    }
  }

  return [...found].map(([read, { known, places }]) => ({
    read,
    places,
    known: known || !isPlainWord(read),
    suggestions: suggestionsFor(read, numbers.get(read), inDocument, isWord),
  }));
}

function suggestionsFor(
  read: string,
  number: string | undefined,
  inDocument: ReadonlySet<string>,
  isWord: IsWord,
): readonly string[] {
  if (number !== undefined) return [number];
  if (read.length < 3 || !isPlainWord(read)) return [];
  const lower = read.toLowerCase();
  const alike = lookAlikes(lower, isWord);
  // A un nombre propio, una palabra cualquiera del diccionario no le sirve.
  const near = read.charAt(0) !== lower.charAt(0) ? [] : oneLetterAway(lower, isWord);
  const seen = (word: string): boolean => inDocument.has(word);
  const ordered = [
    ...alike.filter(seen),
    ...near.filter(seen),
    ...alike,
    ...near.filter((word) => word.length >= lower.length),
    ...near,
  ];
  return [...new Set(ordered)].slice(0, MAX_SUGGESTIONS).map((word) => likeRead(word, read));
}
