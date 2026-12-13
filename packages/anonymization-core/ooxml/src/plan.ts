/**
 * `planDocxReplacements` (`core/OOXML.md` §6.6, ADR-243 §5, pasos 1, 2, 5 y
 * 6): ubica cada reemplazo en el XML por sus palabras y la alineación.
 */

import {
  ReplacementMode,
  type BoundingBox,
  type Page,
  type Replacement,
  type Word,
} from "@anonly/shared";

import { alignStreams } from "./align.js";
import { asAlignmentData, type AlignmentData, type DocxAlignment } from "./alignment.js";
import { OoxmlError } from "./errors.js";
import { inverseVariantPoint } from "./images.js";
import type { ValueSpec } from "./matcher.js";
import { detectMedia, mimeOfKind, rasterSize } from "./media.js";
import { FLAG_WORD, buildPageStream, normalizeChar } from "./normalize.js";
import { DocxPackage } from "./package.js";
import { readTextModel, type TextModel } from "./text-model.js";
import { crc32 } from "./zip.js";

export interface ImageCoverRequest {
  readonly partName: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  readonly covers: ReadonlyArray<{
    readonly bbox: BoundingBox;
    readonly replacementValue: string;
    readonly mode: ReplacementMode;
  }>;
}

/** Un cambio de texto: del `(slotStart, offStart)` al `(slotEnd, offEnd)` de una parte, por `text`. */
export interface TextEdit {
  readonly part: string;
  readonly slotStart: number;
  readonly offStart: number;
  readonly slotEnd: number;
  readonly offEnd: number;
  readonly text: string;
}

/** El plan de texto, opaco para quien llama: lo consume `writeCleanDocx`. */
export interface TextPlan {
  readonly edits: ReadonlyArray<TextEdit>;
  readonly values: ReadonlyArray<ValueSpec>;
}

export interface DocxReplacementPlan {
  readonly unlocated: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox }>;
  readonly imageCovers: ReadonlyArray<ImageCoverRequest>;
  readonly textPlan: TextPlan;
}

export interface PlanInput {
  readonly cleanPackage: ArrayBuffer;
  readonly alignment: DocxAlignment;
  readonly pages: ReadonlyArray<Page>;
  readonly replacements: ReadonlyArray<Replacement>;
  /** Páginas tapadas enteras (ADR-190 §5): cada imagen que dibujan se tapa entera. */
  readonly coveredPages?: ReadonlyArray<number>;
}

function normalizedWord(text: string): string {
  let out = "";
  for (let k = 0; k < text.length; ) {
    const cp = String.fromCodePoint(text.codePointAt(k) ?? 0);
    k += cp.length;
    const norm = normalizeChar(cp);
    if (norm !== " ") out += norm;
  }
  return out;
}

export function redactBlock(value: string): string {
  return "█".repeat(Array.from(value).length);
}

export function replacementText(replacement: Replacement): string {
  return replacement.mode === ReplacementMode.Redact
    ? redactBlock(replacement.originalValue)
    : replacement.replacementValue;
}

interface PageTable {
  readonly words: ReadonlyArray<Word>;
  readonly all: ReadonlyArray<Word>;
  readonly norm: ReadonlyArray<string>;
  readonly start: ReadonlyArray<number>;
  /** El carácter del texto del paquete de cada carácter normalizado de la página (`-1`: ninguno). */
  readonly map: Int32Array | null;
  readonly base: number;
}

function intersects(word: BoundingBox, fragment: BoundingBox): boolean {
  const w = Math.max(
    0,
    Math.min(word.x + word.width, fragment.x + fragment.width) - Math.max(word.x, fragment.x),
  );
  const h = Math.max(
    0,
    Math.min(word.y + word.height, fragment.y + fragment.height) - Math.max(word.y, fragment.y),
  );
  const area = word.width * word.height;
  if (area <= 0) return false;
  const cx = word.x + word.width / 2;
  const cy = word.y + word.height / 2;
  const centerIn =
    cx >= fragment.x &&
    cx <= fragment.x + fragment.width &&
    cy >= fragment.y &&
    cy <= fragment.y + fragment.height;
  return centerIn || (w * h) / area >= 0.5;
}

function contains(outer: BoundingBox, box: BoundingBox): boolean {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return (
    cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height
  );
}

export async function planDocxReplacements(input: PlanInput): Promise<DocxReplacementPlan> {
  const data: AlignmentData = asAlignmentData(input.alignment);
  if (data.packageCrc !== crc32(new Uint8Array(input.cleanPackage))) {
    throw new OoxmlError("alignment", "la alineación es de otro paquete");
  }
  const pkg = await DocxPackage.open(input.cleanPackage);
  const model = readTextModel(pkg);
  if (model.length !== data.textLength)
    throw new OoxmlError("alignment", "la alineación es de otro paquete");

  // Las páginas del texto que no se ve se alinean contra los pedazos que guarda la alineación.
  const unseenPages = input.pages.filter((page) => page.origin === "unseen-text");
  let unseenMap: Int32Array | null = null;
  const unseenStarts = new Map<number, number>();
  if (unseenPages.length > 0) {
    const stream = buildPageStream(
      unseenPages.map((page) => page.words.filter((w) => w.source === "pdf")),
    );
    unseenPages.forEach((page, k) => unseenStarts.set(page.index, stream.pageStarts[k] ?? 0));
    const sChars: number[] = [];
    const sFlags: number[] = [];
    const sOrigin: number[] = [];
    for (const piece of data.pieces) {
      const label = normalizedWord(`${piece.label}:`);
      for (let u = 0; u < label.length; u += 1) {
        sChars.push(label.charCodeAt(u));
        sFlags.push(u === 0 ? FLAG_WORD : 0);
        sOrigin.push(-1);
      }
      for (let s = piece.s0; s < piece.s1; s += 1) {
        sChars.push(model.chars[s] ?? 0);
        sFlags.push((model.flags[s] ?? 0) & FLAG_WORD);
        sOrigin.push(s);
      }
    }
    const matched = alignStreams(
      Uint16Array.from(sChars),
      Uint8Array.from(sFlags),
      stream.chars,
      stream.flags,
    );
    unseenMap = new Int32Array(matched.length);
    for (let j = 0; j < matched.length; j += 1) {
      const k = matched[j] ?? -1;
      unseenMap[j] = k >= 0 ? (sOrigin[k] ?? -1) : -1;
    }
  }

  const tables = new Map<number, PageTable>();
  const tableOf = (page: Page): PageTable => {
    const known = tables.get(page.index);
    if (known !== undefined) return known;
    const words = page.words.filter((w) => w.source === "pdf");
    const norm = words.map((w) => normalizedWord(w.text));
    const start: number[] = [];
    let total = 0;
    for (const n of norm) {
      start.push(total);
      total += n.length;
    }
    let map: Int32Array | null = null;
    let base = 0;
    if (page.origin === "unseen-text") {
      map = unseenMap;
      base = unseenStarts.get(page.index) ?? 0;
    } else {
      const aligned = data.pages[page.index];
      if (
        aligned !== undefined &&
        aligned.wordCount === words.length &&
        aligned.charCount === total
      ) {
        map = data.map;
        base = aligned.start;
      }
    }
    const table: PageTable = { words, all: page.words, norm, start, map, base };
    tables.set(page.index, table);
    return table;
  };
  const pageByIndex = new Map(input.pages.map((page) => [page.index, page]));

  const edits: TextEdit[] = [];
  const values: ValueSpec[] = [];
  const unlocated: { pageIndex: number; bbox: BoundingBox }[] = [];
  const covers = new Map<
    string,
    { part: string; list: { bbox: BoundingBox; replacementValue: string; mode: ReplacementMode }[] }
  >();

  const addCover = (
    image: AlignmentData["images"][number],
    fragment: BoundingBox | null,
    replacementValue: string,
    mode: ReplacementMode,
  ): boolean => {
    if (image.parts.length === 0) return false;
    const [a, b, c, d, e, f] = image.transform;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) return false;
    for (const part of image.parts) {
      const bytes = pkg.has(part.partName) ? pkg.bytes(part.partName) : undefined;
      const size = bytes === undefined ? undefined : rasterSize(bytes);
      if (bytes === undefined || size === undefined) return false;
      const corners: ReadonlyArray<readonly [number, number]> =
        fragment === null
          ? [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ]
          : [
              [fragment.x, fragment.y],
              [fragment.x + fragment.width, fragment.y],
              [fragment.x, fragment.y + fragment.height],
              [fragment.x + fragment.width, fragment.y + fragment.height],
            ];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [X, Y] of corners) {
        let u = 0;
        let v = 0;
        if (fragment === null) {
          u = X;
          v = Y;
        } else {
          const x = (d * (X - e) - c * (Y - f)) / det;
          const y = (-b * (X - e) + a * (Y - f)) / det;
          u = x;
          v = 1 - y;
        }
        const [s, t] = fragment === null ? [u, v] : inverseVariantPoint(part.variant, u, v);
        const px = Math.min(size.width, Math.max(0, s * size.width));
        const py = Math.min(size.height, Math.max(0, t * size.height));
        minX = Math.min(minX, px);
        minY = Math.min(minY, py);
        maxX = Math.max(maxX, px);
        maxY = Math.max(maxY, py);
      }
      if (!(maxX > minX && maxY > minY)) return false;
      const entry = covers.get(part.partName) ?? { part: part.partName, list: [] };
      entry.list.push({
        bbox: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        replacementValue,
        mode,
      });
      covers.set(part.partName, entry);
    }
    return true;
  };

  // Las páginas tapadas enteras: cada imagen que dibujan, tapada entera.
  for (const index of input.coveredPages ?? []) {
    for (const image of data.images) {
      if (image.pageIndex !== index) continue;
      if (!addCover(image, null, "", ReplacementMode.Redact))
        unlocated.push({ pageIndex: index, bbox: image.bbox as BoundingBox });
    }
  }

  for (const replacement of input.replacements) {
    const page = pageByIndex.get(replacement.pageIndex);
    const text = replacementText(replacement);
    if (page === undefined) {
      unlocated.push({ pageIndex: replacement.pageIndex, bbox: replacement.bbox });
      continue;
    }
    const table = tableOf(page);
    const fragments = replacement.fragments ?? [replacement.bbox];
    let ok = true;
    // Palabras de texto del PDF que toca el reemplazo.
    const touched: number[] = [];
    table.words.forEach((word, w) => {
      if (fragments.some((fragment) => intersects(word.bbox, fragment))) touched.push(w);
    });
    const touchedOcr = table.all.filter(
      (word) =>
        word.source === "ocr" && fragments.some((fragment) => intersects(word.bbox, fragment)),
    );
    if (touched.length === 0 && touchedOcr.length === 0) ok = false;
    const located: number[] = [];
    if (ok && touched.length > 0) {
      if (table.map === null) ok = false;
      else {
        const joined = touched.map((w) => table.norm[w] ?? "").join("");
        const target = normalizedWord(replacement.originalValue);
        const at = target.length > 0 ? joined.indexOf(target) : -1;
        const from = at >= 0 ? at : 0;
        const to = at >= 0 ? at + target.length : joined.length;
        let cursor = 0;
        for (const w of touched) {
          const norm = table.norm[w] ?? "";
          for (let k = 0; k < norm.length; k += 1) {
            const position = cursor + k;
            if (position < from || position >= to) continue;
            const s = table.map[table.base + (table.start[w] ?? 0) + k] ?? -1;
            if (s < 0) ok = false;
            else located.push(s);
          }
          cursor += norm.length;
        }
        if (located.length === 0) ok = false;
      }
    }
    // Lo que está en una imagen: una tapa de imagen.
    if (ok && touchedOcr.length > 0) {
      const wholeBox = fragments.length > 0 ? fragments : [replacement.bbox];
      for (const fragment of wholeBox) {
        const hit = data.images
          .filter(
            (image) =>
              image.pageIndex === page.index && contains(image.bbox as BoundingBox, fragment),
          )
          .sort((x, y) => x.bbox.width * x.bbox.height - y.bbox.width * y.bbox.height)[0];
        if (
          hit === undefined ||
          !addCover(hit, fragment, replacement.replacementValue, replacement.mode)
        )
          ok = false;
      }
    }
    if (!ok) {
      unlocated.push({ pageIndex: replacement.pageIndex, bbox: replacement.bbox });
      continue;
    }
    values.push({ original: replacement.originalValue, replacement: text });
    // Los caracteres seguidos del texto del paquete forman un tramo; cada tramo es un cambio.
    // Copias idénticas: la alineación guarda los otros lugares de la primera palabra; se reemplazan todos.
    const alternatives = alternativeChains(table, data, model, touched, located);
    let first = true;
    let i = 0;
    while (i < located.length) {
      let j = i;
      while (
        j + 1 < located.length &&
        (located[j + 1] ?? -1) === (located[j] ?? 0) + 1 &&
        model.part[located[j + 1] ?? 0] === model.part[located[j] ?? 0]
      ) {
        j += 1;
      }
      const sa = located[i] ?? 0;
      const sb = located[j] ?? 0;
      edits.push(editFor(model, sa, sb, first ? text : ""));
      for (const delta of alternatives) {
        edits.push(editFor(model, sa + delta, sb + delta, text));
      }
      first = false;
      i = j + 1;
    }
  }

  edits.sort(
    (a, b) =>
      (a.part < b.part ? -1 : a.part > b.part ? 1 : 0) ||
      a.slotStart - b.slotStart ||
      a.offStart - b.offStart,
  );
  const kept: TextEdit[] = [];
  for (const edit of edits) {
    const last = kept[kept.length - 1];
    const overlaps =
      last !== undefined &&
      last.part === edit.part &&
      (edit.slotStart < last.slotEnd ||
        (edit.slotStart === last.slotEnd && edit.offStart < last.offEnd));
    if (!overlaps) kept.push(edit);
  }

  const imageCovers: ImageCoverRequest[] = [];
  for (const entry of [...covers.values()].sort((a, b) => (a.part < b.part ? -1 : 1))) {
    const bytes = pkg.bytes(entry.part);
    const kind = detectMedia(bytes);
    imageCovers.push({
      partName: entry.part,
      mime: kind === undefined ? "application/octet-stream" : mimeOfKind(kind),
      bytes: bytes.slice(),
      covers: entry.list,
    });
  }
  return { unlocated, imageCovers, textPlan: { edits: kept, values } };
}

/** Los desplazamientos del texto del paquete a los que el reemplazo se repite, verificando que el texto sea el mismo. */
function alternativeChains(
  table: PageTable,
  data: AlignmentData,
  model: TextModel,
  touched: ReadonlyArray<number>,
  located: ReadonlyArray<number>,
): number[] {
  const w0 = touched[0];
  const first = located[0];
  const last = located[located.length - 1];
  if (w0 === undefined || first === undefined || last === undefined || table.map === null)
    return [];
  const wordAt = table.base + (table.start[w0] ?? 0);
  const own = table.map[wordAt] ?? -1;
  const starts = data.ambiguous.get(wordAt);
  if (starts === undefined || own < 0) return [];
  const deltas: number[] = [];
  for (const start of starts) {
    const delta = start - own;
    if (first + delta < 0 || last + delta >= model.length) continue;
    let same = true;
    for (let s = first; s <= last && same; s += 1) same = model.chars[s] === model.chars[s + delta];
    if (same && model.part[first + delta] === model.part[first]) deltas.push(delta);
  }
  return deltas;
}

function editFor(model: TextModel, sa: number, sb: number, text: string): TextEdit {
  return {
    part: model.parts[model.part[sa] ?? 0] ?? "",
    slotStart: model.slot[sa] ?? 0,
    offStart: model.off[sa] ?? 0,
    slotEnd: model.slot[sb] ?? 0,
    offEnd: (model.off[sb] ?? 0) + (model.rawLen[sb] ?? 0),
    text,
  };
}
