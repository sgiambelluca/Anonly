/**
 * `alignDocx` y `buildUnseenDocx` (`core/OOXML.md` §6.3, ADR-243 §3 y §4).
 */

import type { Word } from "@anonly/shared";

import { alignStreams, matchUnits, type Unit } from "./align.js";
import type { AlignedPage, AlignedPiece, AlignmentData, DocxAlignment } from "./alignment.js";
import { OoxmlError } from "./errors.js";
import { FLAG_BODY, FLAG_SKIP, FLAG_WORD, buildPageStream } from "./normalize.js";
import { DocxPackage } from "./package.js";
import { collectSlots, readTextModel, type TextModel, type UnseenLabel } from "./text-model.js";
import { directText, escapeText, type XEl } from "./xml.js";
import { crc32, writeZip } from "./zip.js";

export interface UnseenPiece {
  readonly label: UnseenLabel;
  readonly text: string;
}

export interface DocxAlignResult {
  readonly alignment: DocxAlignment;
  readonly unseenPieces: ReadonlyArray<UnseenPiece>;
}

function hasLetterOrDigit(chars: Uint16Array, from: number, to: number): boolean {
  for (let i = from; i < to; i += 1) {
    const c = chars[i] ?? 0;
    if (
      (c >= 48 && c <= 57) ||
      (c >= 97 && c <= 122) ||
      (c > 127 && /[\p{L}\p{N}]/u.test(String.fromCharCode(c)))
    )
      return true;
  }
  return false;
}

/** El texto crudo (con sus espacios) de un rango de caracteres del modelo. */
export function rawRangeText(
  model: TextModel,
  pkg: { xml(name: string): XEl },
  s0: number,
  s1: number,
  slotCache: Map<string, XEl[]>,
): string {
  const partIndex = model.part[s0] ?? 0;
  const partName = model.parts[partIndex] ?? "";
  let slots = slotCache.get(partName);
  if (slots === undefined) {
    slots = collectSlots(pkg.xml(partName));
    slotCache.set(partName, slots);
  }
  const firstSlot = model.slot[s0] ?? 0;
  const lastSlot = model.slot[s1 - 1] ?? firstSlot;
  const out: string[] = [];
  for (let slot = firstSlot; slot <= lastSlot; slot += 1) {
    const node = slots[slot];
    if (node === undefined) continue;
    if (node.name === "w:t" || node.name === "m:t") {
      let text = directText(node);
      if (slot === lastSlot)
        text = text.slice(0, (model.off[s1 - 1] ?? 0) + (model.rawLen[s1 - 1] ?? 0));
      if (slot === firstSlot) text = text.slice(model.off[s0] ?? 0);
      out.push(text);
    } else if (node.name === "w:noBreakHyphen") out.push("-");
    else if (node.name !== "w:softHyphen") out.push(" ");
  }
  return out.join("").replace(/\s+/g, " ").trim();
}

const AMBIGUOUS_MIN_CHARS = 5;
const AMBIGUOUS_MAX_COPIES = 16;

/** Las palabras ubicadas que el texto del paquete tiene más de una vez: lo que no se puede decidir no se elige (ADR-243 §3). */
function findAmbiguous(
  model: TextModel,
  map: Int32Array,
  pageChars: Uint16Array,
): Map<number, number[]> {
  const copies = new Map<string, number[]>();
  const wordOf = (start: number): string => {
    let end = start + 1;
    while (end < model.length && ((model.flags[end] ?? 0) & FLAG_WORD) === 0) end += 1;
    return end - start >= AMBIGUOUS_MIN_CHARS
      ? String.fromCharCode(...model.chars.subarray(start, end))
      : "";
  };
  for (let s = 0; s < model.length; s += 1) {
    if (((model.flags[s] ?? 0) & FLAG_WORD) === 0) continue;
    const word = wordOf(s);
    if (word === "") continue;
    const list = copies.get(word);
    if (list === undefined) copies.set(word, [s]);
    else if (list.length <= AMBIGUOUS_MAX_COPIES) list.push(s);
  }
  const out = new Map<number, number[]>();
  for (let j = 0; j < map.length; j += 1) {
    const s = map[j] ?? -1;
    if (s < 0 || ((model.flags[s] ?? 0) & FLAG_WORD) === 0) continue;
    const word = wordOf(s);
    const list = word === "" ? undefined : copies.get(word);
    if (list === undefined || list.length < 2 || list.length > AMBIGUOUS_MAX_COPIES) continue;
    // La palabra de la página tiene que ser esa misma palabra, ubicada de corrido.
    let same = true;
    for (let k = 0; k < word.length && same; k += 1)
      same = map[j + k] === s + k && pageChars[j + k] === word.charCodeAt(k);
    if (same)
      out.set(
        j,
        list.filter((other) => other !== s),
      );
  }
  return out;
}

export async function alignDocx(
  cleanPackage: ArrayBuffer,
  pages: ReadonlyArray<ReadonlyArray<Word>>,
): Promise<DocxAlignResult> {
  const pkg = await DocxPackage.open(cleanPackage);
  const model = readTextModel(pkg);
  const stream = buildPageStream(pages);

  // Pasada 1: el cuerpo contra todas las páginas.
  const bodyIndex: number[] = [];
  for (let i = 0; i < model.length; i += 1)
    if (((model.flags[i] ?? 0) & FLAG_BODY) !== 0) bodyIndex.push(i);
  const bodyChars = new Uint16Array(bodyIndex.length);
  const bodyFlags = new Uint8Array(bodyIndex.length);
  bodyIndex.forEach((s, k) => {
    bodyChars[k] = model.chars[s] ?? 0;
    bodyFlags[k] = model.flags[s] ?? 0;
  });
  const matched = alignStreams(bodyChars, bodyFlags, stream.chars, stream.flags);
  const map = new Int32Array(stream.chars.length).fill(-1);
  for (let j = 0; j < matched.length; j += 1) {
    const k = matched[j] ?? -1;
    if (k >= 0) map[j] = bodyIndex[k] ?? -1;
  }

  // Pasada 2: lo que no es cuerpo, y los trozos del cuerpo sin par, por unidad.
  const used = new Uint8Array(model.length);
  for (let j = 0; j < map.length; j += 1) {
    const s = map[j] ?? -1;
    if (s >= 0) used[s] = 1;
  }
  const units: Unit[] = [];
  for (const para of model.paras) {
    if (!para.body) {
      units.push({ s0: para.start, s1: para.end });
      continue;
    }
    let run = -1;
    for (let i = para.start; i <= para.end; i += 1) {
      const free = i < para.end && used[i] === 0;
      if (free && run < 0) run = i;
      else if (!free && run >= 0) {
        units.push({ s0: run, s1: i });
        run = -1;
      }
    }
  }
  matchUnits(units, model.chars, stream.chars, map);
  for (let j = 0; j < map.length; j += 1) {
    const s = map[j] ?? -1;
    if (s >= 0) used[s] = 1;
  }

  // Los pedazos: tramos sin par con letras o dígitos, sin los resultados de `PAGE` y compañía.
  const slotCache = new Map<string, XEl[]>();
  const pieces: AlignedPiece[] = [];
  for (const para of model.paras) {
    let run = -1;
    for (let i = para.start; i <= para.end; i += 1) {
      const free = i < para.end && used[i] === 0 && ((model.flags[i] ?? 0) & FLAG_SKIP) === 0;
      if (free && run < 0) run = i;
      else if (!free && run >= 0) {
        if (hasLetterOrDigit(model.chars, run, i)) {
          const text = rawRangeText(model, pkg, run, i, slotCache);
          if (text.length > 0) pieces.push({ label: para.label, text, s0: run, s1: i });
        }
        run = -1;
      }
    }
  }

  const alignedPages: AlignedPage[] = pages.map((words, index) => ({
    wordCount: words.length,
    charCount: (stream.pageStarts[index + 1] ?? 0) - (stream.pageStarts[index] ?? 0),
    start: stream.pageStarts[index] ?? 0,
  }));
  const alignment: AlignmentData = {
    __brand: "DocxAlignment",
    packageCrc: crc32(new Uint8Array(cleanPackage)),
    textLength: model.length,
    pages: alignedPages,
    map,
    pieces,
    images: [],
    ambiguous: findAmbiguous(model, map, stream.chars),
  };
  return {
    alignment,
    unseenPieces: pieces.map((piece) => ({ label: piece.label, text: piece.text })),
  };
}

// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

/** El `.docx` chico de las páginas del texto que no se ve: un párrafo por pedazo (ADR-243 §4). */
export async function buildUnseenDocx(pieces: ReadonlyArray<UnseenPiece>): Promise<ArrayBuffer> {
  if (pieces.length === 0) throw new OoxmlError("structure", "no hay pedazos");
  const font =
    '<w:rFonts w:ascii="Liberation Sans" w:hAnsi="Liberation Sans" w:cs="Liberation Sans"/><w:sz w:val="22"/><w:szCs w:val="22"/>';
  const paragraphs = pieces
    .map((piece) => {
      const label = escapeText(piece.label.replace(INVALID_XML_CHARS, ""));
      const text = escapeText(piece.text.replace(INVALID_XML_CHARS, ""));
      return (
        `<w:p><w:r><w:rPr>${font}<w:b/></w:rPr><w:t xml:space="preserve">${label}: </w:t></w:r>` +
        `<w:r><w:rPr>${font}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
      );
    })
    .join("");
  const encoder = new TextEncoder();
  const document =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    paragraphs +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>';
  return writeZip([
    {
      name: "[Content_Types].xml",
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
    },
    {
      name: "_rels/.rels",
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
    },
    { name: "word/document.xml", data: encoder.encode(document) },
  ]);
}
