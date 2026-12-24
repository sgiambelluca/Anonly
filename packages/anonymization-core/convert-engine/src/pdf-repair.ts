/**
 * «Reparar» (`Convert_Engine.md` §6.14): la librería ya lee los objetos de
 * corrido, sin el índice. Lo que hace falta acá es rearmar el árbol de páginas
 * cuando no está, y descartar la página cuyo contenido no se puede leer.
 */

import {
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFRef,
  type PDFObject,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError } from "./convert.errors.js";
import type { PdfSourceInput, RepairPdfOutput } from "./convert.types.js";
import { decodeStream } from "./pdf-content.js";
import {
  guarded,
  openForRewrite,
  removeSignatures,
  writeDocument,
  type EditLimits,
} from "./pdf-edit.js";

const A4: ReadonlyArray<number> = [0, 0, 595.28, 841.89];
const INHERITABLE: ReadonlyArray<string> = ["MediaBox", "CropBox", "Resources", "Rotate"];

const key = (name: string): PDFName => PDFName.of(name);
const failed = (): PdfToolFailedError => new PdfToolFailedError("repair", "open");

interface Leaf {
  readonly ref: PDFRef;
  readonly node: PDFDict;
}

/** Las páginas del árbol; `undefined` si no hay catálogo, árbol o ninguna página. */
function treePages(doc: PDFDocument): ReadonlyArray<Leaf> | undefined {
  if (!(doc.catalog instanceof PDFCatalog)) return undefined;
  try {
    const pages = doc.getPages().map(({ ref, node }) => ({ ref, node }));
    return pages.length > 0 ? pages : undefined;
  } catch {
    return undefined;
  }
}

/** Dónde está cada `N G obj` en el archivo, por número de objeto. */
function offsetsOf(bytes: Uint8Array): ReadonlyMap<number, number> {
  const offsets = new Map<number, number>();
  const digit = (at: number): boolean => (bytes[at] ?? 0) >= 48 && (bytes[at] ?? 0) <= 57;
  const space = (at: number): boolean => [9, 10, 13, 32].includes(bytes[at] ?? -1);
  /** El principio de la corrida que termina antes de `at`. */
  const back = (at: number, is: (i: number) => boolean): number => {
    let from = at;
    while (from > 0 && is(from - 1)) from -= 1;
    return from;
  };
  for (let i = bytes.indexOf(0x6f); i >= 0; i = bytes.indexOf(0x6f, i + 1)) {
    if (bytes[i + 1] !== 0x62 || bytes[i + 2] !== 0x6a) continue;
    const generation = back(back(i, space), digit);
    const end = back(generation, space);
    const start = back(end, digit);
    if (start === end || end === generation) continue;
    let number = 0;
    for (let j = start; j < end; j += 1) number = number * 10 + (bytes[j] ?? 0) - 48;
    offsets.set(number, start);
  }
  return offsets;
}

/** Todos los objetos `Type /Page`, en el orden del archivo. */
function loosePages(doc: PDFDocument, bytes: Uint8Array): ReadonlyArray<Leaf> {
  const offsets = offsetsOf(bytes);
  const found: Leaf[] = [];
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.lookup(key("Type")) === key("Page")) {
      found.push({ ref, node: object });
    }
  }
  const at = ({ ref }: Leaf): number => offsets.get(ref.objectNumber) ?? Number.MAX_SAFE_INTEGER;
  return found.sort((a, b) => at(a) - at(b));
}

/** Sin contenido es una hoja en blanco; con uno que no está o no se puede abrir, se descarta. */
function isReadable(doc: PDFDocument, { node }: Leaf): boolean {
  if (!node.has(key("Contents"))) return true;
  const contents = node.lookup(key("Contents"));
  const streams: ReadonlyArray<PDFObject | undefined> =
    contents instanceof PDFArray
      ? contents.asArray().map((item) => doc.context.lookup(item))
      : [contents];
  try {
    for (const stream of streams) decodeStream(stream);
    return true;
  } catch {
    return false;
  }
}

function inherited(node: PDFDict, name: string): PDFObject | undefined {
  const seen = new Set<PDFDict>();
  let current: PDFDict | undefined = node;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const value = current.get(key(name));
    if (value !== undefined) return value;
    const parent: PDFObject | undefined = current.lookup(key("Parent"));
    current = parent instanceof PDFDict ? parent : undefined;
  }
  return undefined;
}

function isBox(doc: PDFDocument, value: PDFObject | undefined): boolean {
  const box = doc.context.lookup(value);
  return (
    box instanceof PDFArray &&
    box.size() === 4 &&
    box.asArray().every((_, i) => box.lookup(i) instanceof PDFNumber)
  );
}

/** Un árbol de una sola rama con esas páginas, y un catálogo nuevo. */
function rebuild(doc: PDFDocument, pages: ReadonlyArray<Leaf>): void {
  const { context } = doc;
  const rootRef = context.nextRef();
  for (const { node } of pages) {
    for (const name of INHERITABLE) {
      const value = inherited(node, name);
      if (value !== undefined) node.set(key(name), value);
    }
    if (!isBox(doc, node.get(key("MediaBox")))) node.set(key("MediaBox"), context.obj([...A4]));
    node.set(key("Parent"), rootRef);
  }
  context.assign(
    rootRef,
    context.obj({ Type: "Pages", Kids: pages.map((page) => page.ref), Count: pages.length }),
  );
  context.trailerInfo.Root = context.register(context.obj({ Type: "Catalog", Pages: rootRef }));
}

export async function repairDocument(
  input: PdfSourceInput,
  limits: EditLimits,
): Promise<RepairPdfOutput> {
  return guarded("repair", async () => {
    const { doc, encryption } = await openForRewrite(input, "repair");
    await limits.checkpoint();
    const tree = treePages(doc);
    const candidates = tree ?? loosePages(doc, new Uint8Array(input.buffer));
    if (candidates.length > limits.maxPageCount) {
      throw new PdfToolFailedError("repair", "pages");
    }
    const pages: Leaf[] = [];
    for (const page of candidates) {
      if (isReadable(doc, page)) pages.push(page);
      await limits.checkpoint();
    }
    if (pages.length === 0) throw failed();
    if (tree === undefined || pages.length !== candidates.length) rebuild(doc, pages);

    // Se guarda y se vuelve a abrir: lo que no abre no sirve.
    let reopened: PDFDocument;
    let count: number;
    try {
      reopened = await PDFDocument.load(await writeDocument(doc, undefined), {
        updateMetadata: false,
      });
      count = reopened.getPageCount();
    } catch {
      throw failed();
    }
    if (count === 0) throw failed();
    await limits.checkpoint();
    removeSignatures(reopened);
    return { pdf: await writeDocument(reopened, encryption), pages: count };
  });
}
