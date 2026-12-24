/**
 * Busca las palabras dudosas fuera del hilo de la pantalla (ADR-273 §5). El
 * diccionario ocupa unos 56 MB: el worker responde una vez y quien lo creó lo
 * cierra. Los archivos van por su ruta porque el paquete solo exporta un módulo de Node.
 */

import nspell from "nspell";

import affixes from "../../node_modules/dictionary-es-ar/index.aff?raw";
import words from "../../node_modules/dictionary-es-ar/index.dic?raw";

import { findDoubtful, type DoubtfulWord, type ReadPage } from "./doubtfulWords.js";

export interface SpellingRequest {
  readonly files: ReadonlyArray<readonly ReadPage[]>;
}

export interface SpellingAnswer {
  /** En el orden de `files`. */
  readonly found: ReadonlyArray<readonly DoubtfulWord[]>;
}

self.addEventListener("message", ({ data }: MessageEvent<SpellingRequest>) => {
  const dictionary = nspell(affixes, words);
  const isWord = (word: string): boolean => dictionary.correct(word);
  const answer: SpellingAnswer = { found: data.files.map((pages) => findDoubtful(pages, isWord)) };
  self.postMessage(answer);
});
