import { ReplacementMode, type Page, type Replacement, type Word } from "@anonly/shared";

import { alignDocx } from "../../align-docx.js";
import { decodeAlignment, encodeAlignment, type DocxAlignment } from "../../alignment.js";
import { cleanDocx } from "../../clean.js";
import { readZip } from "../../zip.js";

import { recoderDouble, wordsOf } from "./docx-fixtures.js";

const dec = new TextDecoder();

export async function partText(pkg: ArrayBuffer, name: string): Promise<string | undefined> {
  const entry = (await readZip(pkg)).find((e) => e.name === name);
  return entry === undefined ? undefined : dec.decode(entry.data);
}

export async function partNames(pkg: ArrayBuffer): Promise<string[]> {
  return (await readZip(pkg)).map((e) => e.name);
}

export function pageOf(index: number, words: ReadonlyArray<Word>, origin?: "unseen-text"): Page {
  return {
    index, width: 595, height: 842, words, text: words.map((w) => w.text).join(" "),
    requiresOCR: false, ocrCompleted: false, ...(origin === undefined ? {} : { origin }),
  };
}

/** Un reemplazo sobre las palabras `from..from+count-1` de `words`. */
export function replacementOn(
  words: ReadonlyArray<Word>, from: number, count: number, original: string, replacementValue: string,
  mode: ReplacementMode = ReplacementMode.Placeholder, pageIndex = 0,
): Replacement {
  const picked = words.slice(from, from + count);
  const x0 = Math.min(...picked.map((w) => w.bbox.x));
  const x1 = Math.max(...picked.map((w) => w.bbox.x + w.bbox.width));
  return {
    groupId: "g", occurrenceId: `o-${from}`, pageIndex,
    bbox: { x: x0, y: picked[0]?.bbox.y ?? 0, width: x1 - x0, height: picked[0]?.bbox.height ?? 10 },
    originalValue: original, replacementValue, mode,
  };
}

export async function cleanAndAlign(original: ArrayBuffer, text: string): Promise<{
  clean: ArrayBuffer; alignment: DocxAlignment; words: Word[]; pieces: ReadonlyArray<{ label: string; text: string }>;
}> {
  const { recoder } = recoderDouble();
  const cleaned = await cleanDocx(original, recoder);
  const words = wordsOf(text);
  const aligned = await alignDocx(cleaned.package, [words]);
  return { clean: cleaned.package, alignment: aligned.alignment, words, pieces: aligned.unseenPieces };
}

export function roundTripAlignment(alignment: DocxAlignment): ArrayBuffer {
  return encodeAlignment(decodeAlignment(encodeAlignment(alignment)));
}
