/**
 * Las herramientas de páginas de «Convertir archivos» (ADR-258 §9, paso 3;
 * `Convert_Engine.md` §6.11), con `@cantoo/pdf-lib`: ordenar, separar, recortar,
 * numerar, marca de agua y contraseña.
 *
 * Cuatro cosas que la librería no hace sola y acá sí:
 *
 * - abre un PDF cifrado y lo guarda **sin cifrar**: toda edición vuelve a cifrar
 *   con la contraseña de la primera fuente;
 * - al cifrar solo cifra los flujos: las cadenas de los objetos que no van en un
 *   flujo de objetos (catálogo, páginas) se mueven antes a objetos propios, o
 *   quien abra el archivo las leería como basura;
 * - al abrir con contraseña pierde la referencia a `Info`;
 * - `copyPages` arrastra cualquier página a la que apunte una anotación.
 */

import { addTextLayer, GlyphlessFont } from "@anonly/pdf-text";
import {
  EngineError,
  InvalidInputError,
  type BoundingBox,
  type PdfCompression,
  type PdfSplit,
} from "@anonly/shared";
import {
  decodePDFRawStream,
  degrees,
  grayscale,
  PDFArray,
  PDFCatalog,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFFlateStream,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFPageLeaf,
  PDFPageTree,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  StandardFonts,
  type PDFFont,
  type PDFObject,
  type PDFPage,
  type SecurityOptions,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError, type PdfTool } from "./convert.errors.js";
import type {
  EditPdfInput,
  EditPdfOutput,
  PdfEdit,
  PdfTextLayer,
  SplitPointsInput,
  SplitPointsOutput,
} from "./convert.types.js";
import { preparePdfa } from "./pdf-a.js";
import { cleanDocument } from "./pdf-clean-tool.js";
import { sweepOrphans } from "./pdf-clean.js";
import { compressDocument, type CompressPreset } from "./pdf-compress.js";
import { hasText } from "./pdf-content.js";
import {
  arrayAt,
  dictAt,
  flattenForm,
  frameOf,
  openPdf,
  permissionsOf,
  seenSize,
  stampAppearance,
  type Frame,
} from "./pdf-tools.js";

export interface EditLimits {
  readonly maxPageCount: number;
  /** El tope de píxeles de una imagen que se decodifica al comprimir. */
  readonly maxImagePixels: number;
  /** Cede el turno y corta si se canceló; se llama entre archivos, páginas y partes. */
  readonly checkpoint: () => Promise<void>;
}

const WATERMARK_MAX_CHARS = 60;
const WATERMARK_MAX_SIZE = 96;
const WATERMARK_DIAGONAL_SHARE = 0.7;
const NUMBER_SIZE = 10;
const NUMBER_BASELINE = 24;
const NUMBER_RIGHT_MARGIN = 36;
/** Lo que pesa el armazón de un PDF sin páginas, para estimar una parte. */
const EMPTY_PDF_BYTES = 1000;

type Encryption = SecurityOptions | undefined;

interface Source {
  readonly doc: PDFDocument;
  /** Con qué se vuelve a cifrar lo que sale de este archivo. */
  readonly encryption: Encryption;
}

const key = (name: string): PDFName => PDFName.of(name);

// ─── Abrir ───

/** Los permisos de `/P` (ISO 32000, tabla 22), para volver a ponerlos igual. */
function permissionsFrom(flags: number): NonNullable<SecurityOptions["permissions"]> {
  const has = (bit: number): boolean => (flags & (1 << (bit - 1))) !== 0;
  return {
    printing: has(3) ? (has(12) ? "highResolution" : "lowResolution") : false,
    modifying: has(4),
    copying: has(5),
    annotating: has(6),
    fillingForms: has(9),
    contentAccessibility: has(10),
    documentAssembly: has(11),
  };
}

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function opensWithoutPassword(bytes: Uint8Array): Promise<boolean> {
  try {
    await PDFDocument.load(bytes, { password: "", updateMetadata: false });
    return true;
  } catch {
    return false;
  }
}

type SourceBytes = { readonly buffer: ArrayBuffer; readonly password?: string };

async function openSource(source: SourceBytes, tool: PdfTool, limits: EditLimits): Promise<Source> {
  const opened = await openForRewrite(source, tool);
  if (opened.doc.getPageCount() > limits.maxPageCount) {
    throw new PdfToolFailedError(tool, "pages");
  }
  removeSignatures(opened.doc);
  return opened;
}

/** Abre y anota con qué se vuelve a cifrar, sin mirar todavía las páginas. */
export async function openForRewrite(source: SourceBytes, tool: PdfTool): Promise<Source> {
  const bytes = new Uint8Array(source.buffer);
  const { doc, raw } = await openPdf(bytes, source.password, tool);
  if (raw === undefined) return { doc, encryption: undefined };

  const info = raw.context.trailerInfo.Info;
  if (info instanceof PDFRef && doc.context.lookup(info) !== undefined) {
    doc.context.trailerInfo.Info = info;
  }
  const given = source.password ?? "";
  const open = given.length === 0 || (await opensWithoutPassword(bytes));
  return {
    doc,
    encryption: {
      // Sin contraseña para abrir, la que llegó es la de permisos; si no llegó
      // ninguna, los permisos quedan bajo una que nadie conoce.
      userPassword: open ? "" : given,
      ownerPassword: given.length > 0 ? given : randomPassword(),
      permissions: permissionsFrom(permissionsOf(raw)),
    },
  };
}

// ─── Firmas digitales ───

/** `FT` y `V` se heredan por `Parent`. */
function inherited(dict: PDFDict, name: string): PDFObject | undefined {
  const seen = new Set<PDFDict>();
  let node: PDFDict | undefined = dict;
  while (node !== undefined && !seen.has(node)) {
    seen.add(node);
    const value = node.lookup(key(name));
    if (value !== undefined) return value;
    node = dictAt(node, "Parent");
  }
  return undefined;
}

function isSignature(field: PDFDict): boolean {
  return inherited(field, "FT") === key("Sig") && inherited(field, "V") !== undefined;
}

/** Saca de una lista de campos los firmados, en cualquier nivel. */
function dropSignedFields(doc: PDFDocument, fields: PDFArray, seen: Set<PDFDict>): void {
  for (let i = fields.size() - 1; i >= 0; i -= 1) {
    const field = doc.context.lookup(fields.get(i));
    if (!(field instanceof PDFDict) || seen.has(field)) continue;
    seen.add(field);
    if (isSignature(field)) {
      fields.remove(i);
      continue;
    }
    const kids = arrayAt(field, "Kids");
    if (kids !== undefined) dropSignedFields(doc, kids, seen);
  }
}

/**
 * Saca la firma digital (ADR-258 §9, `Contracts.md` §3.6): el sello queda como
 * contenido de la página, y se quitan el campo, `Perms` y `SigFlags`.
 */
export function removeSignatures(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = doc.context.lookup(annots.get(i));
      if (!(annot instanceof PDFDict) || annot.lookup(key("Subtype")) !== key("Widget")) continue;
      if (!isSignature(annot)) continue;
      stampAppearance(page, annot);
      annots.remove(i);
    }
  }
  doc.catalog.delete(key("Perms"));
  const acroForm = dictAt(doc.catalog, "AcroForm");
  if (acroForm === undefined) return;
  acroForm.delete(key("SigFlags"));
  const fields = arrayAt(acroForm, "Fields");
  if (fields !== undefined) dropSignedFields(doc, fields, new Set());
  if (fields === undefined || fields.size() === 0) doc.catalog.delete(key("AcroForm"));
}

// ─── Guardar ───

function isString(value: PDFObject): value is PDFString | PDFHexString {
  return value instanceof PDFString || value instanceof PDFHexString;
}

function hoist(doc: PDFDocument, node: PDFObject): void {
  if (node instanceof PDFDict) {
    for (const [name, value] of node.entries()) {
      if (isString(value)) node.set(name, doc.context.register(value));
      else hoist(doc, value);
    }
  } else if (node instanceof PDFArray) {
    node.asArray().forEach((value, i) => {
      if (isString(value)) node.set(i, doc.context.register(value));
      else hoist(doc, value);
    });
  }
}

/**
 * La librería cifra los flujos, no las cadenas. Las de un objeto que va en un
 * flujo de objetos quedan cifradas con él; las demás se mueven ahí.
 */
function hoistStrings(doc: PDFDocument): void {
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFStream) hoist(doc, object.dict);
    else if (
      object instanceof PDFCatalog ||
      object instanceof PDFPageTree ||
      object instanceof PDFPageLeaf ||
      ref.generationNumber !== 0
    ) {
      hoist(doc, object);
    }
  }
}

export async function writeDocument(
  doc: PDFDocument,
  encryption: Encryption,
): Promise<ArrayBuffer> {
  // Lo que quedó sin referencia (lo borrado, la firma, el `Encrypt` viejo) no se guarda.
  await doc.flush();
  sweepOrphans(doc);
  if (encryption !== undefined) {
    hoistStrings(doc);
    doc.encrypt(encryption);
  }
  const saved = await doc.save({
    useObjectStreams: true,
    rewrite: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  return saved.slice().buffer;
}

// ─── Un documento nuevo ───

/** Lo que haría que `copyPages` trajera otra página: el `P` de las anotaciones y los saltos internos. */
function cutCrossPageRefs(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    page.node.delete(key("B"));
    page.node.delete(key("AA"));
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = doc.context.lookup(annots.get(i));
      if (!(annot instanceof PDFDict)) continue;
      annot.delete(key("P"));
      annot.delete(key("AA"));
      if (annot.lookup(key("Subtype")) !== key("Link")) continue;
      const action = dictAt(annot, "A");
      const jumps = annot.has(key("Dest")) || action?.lookup(key("S")) === key("GoTo");
      if (jumps) annots.remove(i);
    }
  }
}

function prepareForCopy(doc: PDFDocument): void {
  flattenForm(doc);
  cutCrossPageRefs(doc);
}

function contentOf(stream: PDFObject | undefined): string | undefined {
  let bytes: Uint8Array;
  if (stream instanceof PDFRawStream) bytes = decodePDFRawStream(stream).decode();
  else if (stream instanceof PDFContentStream || stream instanceof PDFFlateStream) {
    bytes = stream.getUnencodedContents();
  } else return undefined;
  return new TextDecoder("latin1").decode(bytes);
}

const decodeName = (name: string): string =>
  name.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/**
 * Deja en los recursos de una página solo las imágenes y formularios que dibuja.
 * Hay PDF con un solo diccionario para todas las páginas, y una página borrada
 * quedaría adentro por ahí. Ante un contenido que no se puede leer, no toca nada.
 */
function pruneXObjects(doc: PDFDocument, page: PDFPage): void {
  const resources = page.node.Resources();
  const xObjects = resources === undefined ? undefined : dictAt(resources, "XObject");
  if (resources === undefined || xObjects === undefined) return;
  const byName = new Map(xObjects.entries().map(([name]) => [decodeName(name.asString()), name]));
  const used = new Set<PDFName>();

  const contents = page.node.Contents();
  const pending: (PDFObject | undefined)[] =
    contents instanceof PDFArray
      ? contents.asArray().map((ref) => doc.context.lookup(ref))
      : [contents];
  try {
    while (pending.length > 0) {
      const stream = pending.pop();
      if (stream === undefined) continue;
      const text = contentOf(stream);
      if (text === undefined) return;
      for (const match of text.matchAll(/\/([^\s/[\]<>(){}%]+)\s*Do(?![A-Za-z0-9])/g)) {
        const name = byName.get(`/${decodeName(match[1] ?? "")}`);
        if (name === undefined || used.has(name)) continue;
        used.add(name);
        // Un formulario sin recursos propios usa los de la página.
        const form = xObjects.lookup(name);
        if (form instanceof PDFStream && form.dict.lookup(key("Subtype")) === key("Form")) {
          if (!form.dict.has(key("Resources"))) pending.push(form);
        }
      }
    }
  } catch {
    return;
  }
  const own = resources.clone(doc.context);
  const kept = doc.context.obj({});
  for (const name of used) {
    const value = xObjects.get(name);
    if (value !== undefined) kept.set(name, value);
  }
  own.set(key("XObject"), kept);
  page.node.set(key("Resources"), own);
}

/** Suma a `target` las páginas pedidas, sin arrastrar las otras. */
async function copyInto(
  target: PDFDocument,
  source: PDFDocument,
  indices: ReadonlyArray<number>,
): Promise<ReadonlyArray<PDFPage>> {
  const pages = source.getPages();
  const wanted = new Set(indices);
  const hidden: (readonly [PDFRef, PDFObject])[] = [];
  pages.forEach((page, index) => {
    if (wanted.has(index)) return;
    hidden.push([page.ref, page.node]);
    source.context.assign(page.ref, PDFNull);
  });
  try {
    const copied = await target.copyPages(source, [...indices]);
    for (const page of copied) {
      target.addPage(page);
      pruneXObjects(target, page);
    }
    return copied;
  } finally {
    for (const [ref, node] of hidden) source.context.assign(ref, node);
  }
}

async function buildPart(source: Source, indices: ReadonlyArray<number>): Promise<ArrayBuffer> {
  const target = await PDFDocument.create();
  await copyInto(target, source.doc, indices);
  return writeDocument(target, source.encryption);
}

// ─── Separar ───

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, i) => from + i);

/** Lo que usa una página: sus objetos, sin subir al árbol ni saltar a otra. */
function objectsOf(doc: PDFDocument, page: PDFPage): ReadonlyMap<PDFRef, number> {
  const sizes = new Map<PDFRef, number>([[page.ref, page.node.sizeInBytes()]]);
  const pending: PDFObject[] = [page.node];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node instanceof PDFRef) {
      if (sizes.has(node)) continue;
      const value = doc.context.lookup(node);
      if (value === undefined || value instanceof PDFPageLeaf || value instanceof PDFPageTree) {
        continue;
      }
      sizes.set(node, value.sizeInBytes());
      pending.push(value);
    } else if (node instanceof PDFDict) {
      for (const [name, value] of node.entries()) if (name !== key("Parent")) pending.push(value);
    } else if (node instanceof PDFStream) pending.push(node.dict);
    else if (node instanceof PDFArray) pending.push(...node.asArray());
  }
  return sizes;
}

/**
 * Dónde cortar para que cada parte pese `maxBytes` como mucho (§6.11): se estima
 * por los objetos de cada página y se comprueba guardando la parte.
 */
async function cutsBySize(
  source: Source,
  maxBytes: number,
  limits: EditLimits,
): Promise<ReadonlyArray<number>> {
  const pages = source.doc.getPages();
  const perPage = pages.map((page) => objectsOf(source.doc, page));
  const sizeOf = async (from: number, to: number): Promise<number> => {
    await limits.checkpoint();
    return (await buildPart(source, range(from, to))).byteLength;
  };
  const cuts: number[] = [];
  let from = 0;
  while (from < pages.length) {
    const counted = new Set<PDFRef>();
    let estimate = EMPTY_PDF_BYTES;
    let to = from;
    while (to < pages.length) {
      let added = 0;
      for (const [ref, size] of perPage[to] ?? []) if (!counted.has(ref)) added += size;
      if (to > from && estimate + added > maxBytes) break;
      for (const ref of (perPage[to] ?? new Map<PDFRef, number>()).keys()) counted.add(ref);
      estimate += added;
      to += 1;
    }
    if ((await sizeOf(from, to)) > maxBytes) {
      do to -= 1;
      while (to > from + 1 && (await sizeOf(from, to)) > maxBytes);
      to = Math.max(to, from + 1);
    } else {
      while (to < pages.length && (await sizeOf(from, to + 1)) <= maxBytes) to += 1;
    }
    if (to < pages.length) cuts.push(to);
    from = to;
  }
  return cuts;
}

function assertMaxBytes(maxBytes: number, documentId: string): void {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new InvalidInputError("maxBytes tiene que ser positivo.", { documentId });
  }
}

async function split(
  source: Source,
  by: PdfSplit,
  documentId: string,
  limits: EditLimits,
): Promise<EditPdfOutput> {
  const count = source.doc.getPageCount();
  let cuts: ReadonlyArray<number>;
  if (by.by === "page") cuts = range(1, count);
  else if (by.by === "cuts") {
    cuts = by.cuts;
    const ordered = cuts.every(
      (cut, i) => Number.isInteger(cut) && cut > (cuts[i - 1] ?? 0) && cut < count,
    );
    if (!ordered) throw new InvalidInputError("cuts no es válido.", { documentId });
  } else {
    assertMaxBytes(by.maxBytes, documentId);
    cuts = await cutsBySize(source, by.maxBytes, limits);
  }
  const parts: { pdf: ArrayBuffer; overLimit?: true }[] = [];
  const starts = [0, ...cuts];
  for (const [i, from] of starts.entries()) {
    await limits.checkpoint();
    const to = starts[i + 1] ?? count;
    const pdf = await buildPart(source, range(from, to));
    const over = by.by === "size" && to - from === 1 && pdf.byteLength > by.maxBytes;
    parts.push({ pdf, ...(over ? { overLimit: true as const } : {}) });
  }
  return { parts };
}

// ─── Ordenar ───

type Arrange = Extract<PdfEdit, { readonly tool: "arrange" }>;

function rotate(page: PDFPage, rotation: number): void {
  if (rotation === 0) return;
  page.setRotation(degrees((((page.getRotation().angle + rotation) % 360) + 360) % 360));
}

/** Cambia el orden sobre el mismo documento: deja el árbol de páginas plano. */
function reorder(doc: PDFDocument, order: ReadonlyArray<PDFPage>): void {
  const rootRef = doc.catalog.get(key("Pages"));
  if (!(rootRef instanceof PDFRef)) throw new Error("el PDF no tiene árbol de páginas");
  for (const { node } of order) {
    // Lo heredado de un nodo intermedio se pierde al sacar la página de ahí.
    for (const name of PDFPageLeaf.InheritableEntries) {
      const value = node.getInheritableAttribute(key(name));
      if (value !== undefined) node.set(key(name), value);
    }
    node.set(key("Parent"), rootRef);
  }
  const root = doc.catalog.Pages();
  root.set(key("Kids"), doc.context.obj(order.map((page) => page.ref)));
  root.set(key("Count"), PDFNumber.of(order.length));
}

async function arrange(
  sources: ReadonlyArray<Source>,
  { pages }: Arrange,
  documentId: string,
  limits: EditLimits,
): Promise<ArrayBuffer> {
  if (pages.length === 0) throw new InvalidInputError("pages está vacío.", { documentId });
  if (pages.length > limits.maxPageCount) throw new PdfToolFailedError("arrange", "pages");
  for (const { source, pageIndex, rotation } of pages) {
    const count = sources[source]?.doc.getPageCount() ?? 0;
    if (
      !Number.isInteger(pageIndex) ||
      pageIndex < 0 ||
      pageIndex >= count ||
      ![0, 90, 180, 270].includes(rotation)
    ) {
      throw new InvalidInputError("Una página pedida no es válida.", { documentId, pageIndex });
    }
  }
  const [first] = sources;
  if (first === undefined) throw new InvalidInputError("Sin fuentes.", { documentId });

  const inPlace =
    pages.length === first.doc.getPageCount() &&
    pages.every((page) => page.source === 0) &&
    new Set(pages.map((page) => page.pageIndex)).size === pages.length;
  if (inPlace) {
    const all = first.doc.getPages();
    const order = pages.map(({ pageIndex, rotation }) => {
      const page = all[pageIndex] as PDFPage;
      rotate(page, rotation);
      return page;
    });
    reorder(first.doc, order);
    return writeDocument(first.doc, first.encryption);
  }

  const target = await PDFDocument.create();
  for (const { doc } of sources) prepareForCopy(doc);
  // De a tandas seguidas del mismo archivo, para copiar una sola vez lo que comparten.
  let from = 0;
  while (from < pages.length) {
    await limits.checkpoint();
    const sourceIndex = pages[from]?.source ?? 0;
    let to = from + 1;
    while (to < pages.length && pages[to]?.source === sourceIndex) to += 1;
    const run = pages.slice(from, to);
    const doc = sources[sourceIndex]?.doc as PDFDocument;
    const copied = await copyInto(
      target,
      doc,
      run.map((page) => page.pageIndex),
    );
    copied.forEach((page, i) => rotate(page, run[i]?.rotation ?? 0));
    from = to;
  }
  return writeDocument(target, first.encryption);
}

// ─── Sobre la página como se ve ───

/** Un punto de la página vista (origen arriba a la izquierda) en el espacio del PDF. */
function toPdfPoint(frame: Frame, vx: number, vy: number): { x: number; y: number } {
  const { x, y, width, height, angle } = frame;
  if (angle === 90) return { x: x + vy, y: y + vx };
  if (angle === 180) return { x: x + width - vx, y: y + vy };
  if (angle === 270) return { x: x + width - vy, y: y + height - vx };
  return { x: x + vx, y: y + height - vy };
}

function cropPage(page: PDFPage, box: BoundingBox): void {
  const frame = frameOf(page);
  const a = toPdfPoint(frame, box.x, box.y);
  const b = toPdfPoint(frame, box.x + box.width, box.y + box.height);
  const left = Math.max(frame.x, Math.min(a.x, b.x));
  const bottom = Math.max(frame.y, Math.min(a.y, b.y));
  const width = Math.min(frame.x + frame.width, Math.max(a.x, b.x)) - left;
  const height = Math.min(frame.y + frame.height, Math.max(a.y, b.y)) - bottom;
  // Una caja fuera de la página no recorta nada.
  if (width > 0 && height > 0) page.setCropBox(left, bottom, width, height);
}

function numberPage(
  page: PDFPage,
  font: PDFFont,
  label: string,
  position: "center" | "right",
): void {
  const frame = frameOf(page);
  const seen = seenSize(frame);
  const textWidth = font.widthOfTextAtSize(label, NUMBER_SIZE);
  const vx =
    position === "right"
      ? seen.width - NUMBER_RIGHT_MARGIN - textWidth
      : (seen.width - textWidth) / 2;
  const at = toPdfPoint(frame, vx, seen.height - NUMBER_BASELINE);
  page.drawText(label, {
    ...at,
    font,
    size: NUMBER_SIZE,
    color: grayscale(0.2),
    rotate: degrees(frame.angle),
  });
}

function watermarkPage(page: PDFPage, font: PDFFont, text: string): void {
  const frame = frameOf(page);
  const seen = seenSize(frame);
  const diagonal = Math.hypot(seen.width, seen.height);
  const size = Math.min(
    WATERMARK_MAX_SIZE,
    (diagonal * WATERMARK_DIAGONAL_SHARE) / font.widthOfTextAtSize(text, 1),
  );
  const half = font.widthOfTextAtSize(text, size) / 2;
  // La mitad de la altura de las mayúsculas de Helvetica.
  const middle = size * 0.36;
  const slope = Math.atan2(seen.height, seen.width);
  const cos = Math.cos(slope);
  const sin = Math.sin(slope);
  const at = toPdfPoint(
    frame,
    seen.width / 2 - cos * half + sin * middle,
    seen.height / 2 + sin * half + cos * middle,
  );
  page.drawText(text, {
    ...at,
    font,
    size,
    color: grayscale(0.5),
    opacity: 0.25,
    rotate: degrees((slope * 180) / Math.PI + frame.angle),
  });
}

// ─── Entrada ───

/** Los cambios que van sobre el mismo documento y conservan todo lo demás. */
async function changeInPlace(
  source: Source,
  edit: Exclude<PdfEdit, { readonly tool: "arrange" | "split" | "compress" }>,
  documentId: string,
  limits: EditLimits,
): Promise<ArrayBuffer> {
  const { doc } = source;
  const pages = doc.getPages();
  let { encryption } = source;
  if (edit.tool === "text-layer") {
    await searchable(doc, edit.pages, documentId, limits);
  } else if (edit.tool === "pdfa") {
    assertPages(edit.images, pages.length, documentId);
    await preparePdfa(doc, edit.images, limits.checkpoint);
    // PDF/A no admite contraseña.
    encryption = undefined;
  } else if (edit.tool === "clean") {
    await cleanDocument(doc, edit.removeHiddenText);
  } else if (edit.tool === "crop") {
    if (edit.boxes.length !== pages.length) {
      throw new InvalidInputError("Falta una caja por página.", { documentId });
    }
    edit.boxes.forEach((box, i) => cropPage(pages[i] as PDFPage, box));
  } else if (edit.tool === "number") {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const [i, page] of pages.entries()) {
      if (edit.skipFirst && i === 0) continue;
      await limits.checkpoint();
      numberPage(page, font, String(i + 1), edit.position);
    }
  } else if (edit.tool === "watermark") {
    const { text } = edit;
    if (typeof text !== "string" || text.length < 1 || text.length > WATERMARK_MAX_CHARS) {
      throw new InvalidInputError("El texto va de 1 a 60 caracteres.", { documentId });
    }
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    // La librería pone «?» sin avisar: hay que preguntar antes.
    const glyphs = new Set(font.getCharacterSet());
    if (!Array.from(text).every((char) => glyphs.has(char.codePointAt(0) ?? 0))) {
      throw new PdfToolFailedError("watermark", "font");
    }
    for (const page of pages) {
      await limits.checkpoint();
      watermarkPage(page, font, text);
    }
  } else if (edit.tool === "protect") {
    const { password, restrict } = edit;
    if (typeof password !== "string" || password.length === 0) {
      throw new InvalidInputError("password vacía.", { documentId });
    }
    encryption = {
      userPassword: restrict ? "" : password,
      ownerPassword: password,
      permissions: {
        printing: restrict ? false : "highResolution",
        modifying: !restrict,
        copying: !restrict,
        annotating: !restrict,
        fillingForms: !restrict,
        documentAssembly: !restrict,
        contentAccessibility: true,
      },
    };
  } else {
    encryption = undefined;
  }
  return writeDocument(doc, encryption);
}

// ─── Buscable y comprimir ───

function assertPages(layers: ReadonlyArray<PdfTextLayer>, count: number, documentId: string): void {
  const valid = (index: number): boolean => Number.isInteger(index) && index >= 0 && index < count;
  if (!layers.every((layer) => valid(layer.pageIndex))) {
    throw new InvalidInputError("Una página pedida no es válida.", { documentId });
  }
}

/** §6.15: texto invisible solo donde no hay ningún texto. */
async function searchable(
  doc: PDFDocument,
  layers: ReadonlyArray<PdfTextLayer>,
  documentId: string,
  limits: EditLimits,
): Promise<void> {
  const pages = doc.getPages();
  assertPages(layers, pages.length, documentId);
  const font = new GlyphlessFont(doc.context);
  for (const { pageIndex, words } of layers) {
    await limits.checkpoint();
    const page = pages[pageIndex] as PDFPage;
    if (!hasText(doc, page)) addTextLayer(page, words, font);
  }
  if (font.characterCount > 0) font.finalize();
}

const PRESETS: Readonly<Record<"balanced" | "smallest", CompressPreset>> = {
  balanced: { dpi: 150, quality: 0.75 },
  smallest: { dpi: 96, quality: 0.55 },
};
const TARGET_PRESETS: ReadonlyArray<CompressPreset> = [
  { dpi: 200, quality: 0.85 },
  PRESETS.balanced,
  { dpi: 120, quality: 0.65 },
  PRESETS.smallest,
  { dpi: 72, quality: 0.45 },
];
/** Con menos ganancia que esto, sale el original. */
const MIN_GAIN = 0.02;

/** §6.16. Cada prueba parte de los bytes originales. */
async function compress(
  input: SourceBytes,
  level: PdfCompression,
  documentId: string,
  limits: EditLimits,
): Promise<EditPdfOutput> {
  let maxBytes = Infinity;
  let presets: ReadonlyArray<CompressPreset>;
  if (level?.mode === "target") {
    assertMaxBytes(level.maxBytes, documentId);
    maxBytes = level.maxBytes;
    presets = TARGET_PRESETS;
  } else if (level?.mode === "balanced" || level?.mode === "smallest") {
    presets = [PRESETS[level.mode]];
  } else throw new InvalidInputError("level no es válido.", { documentId });

  let best: ArrayBuffer | undefined;
  for (const preset of presets) {
    await limits.checkpoint();
    const { doc, encryption } = await openSource(input, "compress", limits);
    await compressDocument(doc, preset, limits);
    const pdf = await writeDocument(doc, encryption);
    if (best === undefined || pdf.byteLength < best.byteLength) best = pdf;
    if (pdf.byteLength <= maxBytes) break;
  }
  const original = input.buffer;
  const unchanged = best === undefined || best.byteLength > original.byteLength * (1 - MIN_GAIN);
  const pdf = unchanged ? original : (best as ArrayBuffer);
  return {
    parts: [
      {
        pdf,
        ...(unchanged ? { unchanged: true as const } : {}),
        ...(pdf.byteLength > maxBytes ? { overLimit: true as const } : {}),
      },
    ],
  };
}

/** El nombre con el que cada edición falla. */
const TOOL_OF: Readonly<Record<PdfEdit["tool"], PdfTool>> = {
  arrange: "arrange",
  split: "split",
  crop: "crop",
  number: "number",
  watermark: "watermark",
  protect: "protect",
  unprotect: "unprotect",
  clean: "clean",
  "text-layer": "searchable",
  compress: "compress",
  pdfa: "pdfa",
};

/** Cualquier falla de la librería sale como `write`, sin su causa. */
export async function guarded<T>(tool: PdfTool, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err: unknown) {
    if (err instanceof EngineError) throw err;
    throw new PdfToolFailedError(tool, "write");
  }
}

export async function runPdfEdit(input: EditPdfInput, limits: EditLimits): Promise<EditPdfOutput> {
  const { documentId, edit } = input;
  const tool = TOOL_OF[edit.tool];
  if (tool === undefined) throw new InvalidInputError("edit no es válido.", { documentId });
  return guarded(tool, async () => {
    if (edit.tool === "compress") {
      const [only, ...rest] = input.sources;
      if (only === undefined || rest.length > 0) {
        throw new InvalidInputError("Esa herramienta va con un solo archivo.", { documentId });
      }
      return compress(only, edit.level, documentId, limits);
    }
    const sources: Source[] = [];
    for (const source of input.sources) {
      await limits.checkpoint();
      sources.push(await openSource(source, tool, limits));
    }
    const [first] = sources;
    if (first === undefined) throw new InvalidInputError("Sin fuentes.", { documentId });
    if (edit.tool !== "arrange" && sources.length > 1) {
      throw new InvalidInputError("Esa herramienta va con un solo archivo.", { documentId });
    }
    if (edit.tool === "arrange") {
      return { parts: [{ pdf: await arrange(sources, edit, documentId, limits) }] };
    }
    if (edit.tool === "split") {
      prepareForCopy(first.doc);
      return split(first, edit.split, documentId, limits);
    }
    return { parts: [{ pdf: await changeInPlace(first, edit, documentId, limits) }] };
  });
}

/** Los cortes que `runPdfEdit` hace con `by: "size"`: la misma función. */
export async function runSplitPoints(
  input: SplitPointsInput,
  limits: EditLimits,
): Promise<SplitPointsOutput> {
  assertMaxBytes(input.maxBytes, input.documentId);
  return guarded("split", async () => {
    const source = await openSource(input, "split", limits);
    prepareForCopy(source.doc);
    return { cuts: await cutsBySize(source, input.maxBytes, limits) };
  });
}
