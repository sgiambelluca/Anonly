/**
 * PDF/A-2B (`Convert_Engine.md` §6.17). `checkPdfaPages` dice qué páginas no se
 * pueden archivar como están: pasa solo la que cumple todo. `preparePdfa` deja
 * el documento listo, con esas páginas como imagen y texto invisible.
 */

import { addTextLayer, GlyphlessFont } from "@anonly/pdf-text";
import type { EncodedPageImage } from "@anonly/shared";
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";

import { PdfToolFailedError } from "./convert.errors.js";
import type { PdfTextLayer } from "./convert.types.js";
import { cleanDocument, filtersOf, layerTest } from "./pdf-clean-tool.js";
import {
  decodeStream,
  dictAt,
  pageBytes,
  parseContent,
  SHOW_OPERATORS,
  subtypeOf,
  xObjectAt,
  type Operand,
} from "./pdf-content.js";
import { flattenForm } from "./pdf-fill.js";
import { frameOf, stampAppearance } from "./pdf-tools.js";

const key = (name: string): PDFName => PDFName.of(name);

/** Los operadores de la norma: cualquier otro, incluido `PS`, manda la página a imagen. */
const OPERATORS: ReadonlySet<string> = new Set(
  (
    "q Q cm w J j M d ri i gs m l c v y h re S s f F f* B B* b b* n W W* BT ET Tc Tw Tz TL Tf Tr Ts " +
    "Td TD Tm T* Tj TJ ' \" d0 d1 CS cs SC SCN sc scn G g RG rg K k sh BI Do MP DP BMC BDC EMC BX EX"
  ).split(" "),
);
const BANNED_FILTERS: ReadonlySet<string> = new Set(["LZWDecode", "LZW", "JPXDecode"]);
const CMYK: ReadonlySet<string> = new Set(["DeviceCMYK", "CMYK"]);
const FONT_FILES: ReadonlyArray<string> = ["FontFile", "FontFile2", "FontFile3"];
const MAX_FORM_DEPTH = 12;
/** La marca de «imprimir», la única que PDF/A exige en una anotación. */
const PRINT_FLAG = 4;

// ─── Comprobar ───

class Doubtful extends Error {}

const doubt = (): never => {
  throw new Doubtful();
};

/** Todo lo que cuelga de los recursos: filtros, color, PostScript y archivos de afuera. */
function checkGraph(doc: PDFDocument, root: PDFObject | undefined, seen: Set<PDFObject>): void {
  const pending: (PDFObject | undefined)[] = [root];
  while (pending.length > 0) {
    let node = pending.pop();
    if (node instanceof PDFRef) node = doc.context.lookup(node);
    if (node === undefined || seen.has(node)) continue;
    seen.add(node);
    if (node instanceof PDFName) {
      if (node === key("DeviceCMYK")) doubt();
    } else if (node instanceof PDFStream) {
      const { dict } = node;
      if (filtersOf(dict).some((filter) => BANNED_FILTERS.has(filter))) doubt();
      // `F` en un flujo son sus datos en otro archivo.
      if (dict.has(key("F")) || dict.has(key("PS")) || subtypeOf(node) === "PS") doubt();
      pending.push(dict);
    } else if (node instanceof PDFDict) {
      if (node.lookup(key("Interpolate"))?.toString() === "true") doubt();
      for (const [name, value] of node.entries()) if (name !== key("Parent")) pending.push(value);
    } else if (node instanceof PDFArray) pending.push(...node.asArray());
  }
}

function isEmbedded(font: PDFDict): boolean {
  let described = font;
  if (subtypeOf(font) === "Type0") {
    const descendants = font.lookup(key("DescendantFonts"));
    const child = descendants instanceof PDFArray ? descendants.lookup(0) : undefined;
    if (!(child instanceof PDFDict)) return false;
    described = child;
  }
  const descriptor = dictAt(described, "FontDescriptor");
  return descriptor !== undefined && FONT_FILES.some((file) => descriptor.has(key(file)));
}

function checkInlineImage(operand: Operand | undefined): void {
  if (operand?.type !== "dict") return;
  const names = (value: Operand | undefined): ReadonlyArray<string> => {
    if (value?.type === "name") return [value.value];
    return value?.type === "array" ? value.items.flatMap(names) : [];
  };
  for (const [entry, value] of operand.entries) {
    if ((entry === "CS" || entry === "ColorSpace") && names(value).some((n) => CMYK.has(n)))
      doubt();
    if ((entry === "F" || entry === "Filter") && names(value).some((n) => BANNED_FILTERS.has(n))) {
      doubt();
    }
    if ((entry === "I" || entry === "Interpolate") && value.type === "keyword") {
      if (value.value === "true") doubt();
    }
  }
}

function checkContent(
  doc: PDFDocument,
  bytes: Uint8Array,
  resources: PDFDict | undefined,
  inherited: PDFDict | undefined,
  depth: number,
  seen: Set<PDFObject>,
): void {
  if (depth > MAX_FORM_DEPTH) doubt();
  const stack: (PDFDict | undefined)[] = [];
  let font = inherited;
  for (const { name, operands } of parseContent(bytes)) {
    const [first] = operands;
    const resource = first?.type === "name" ? first.value : "";
    if (!OPERATORS.has(name) || name === "k" || name === "K") doubt();
    if (name === "q") stack.push(font);
    else if (name === "Q") font = stack.pop();
    else if ((name === "cs" || name === "CS") && CMYK.has(resource)) doubt();
    else if (name === "BI") checkInlineImage(first);
    else if (name === "Tf") font = dictAt(dictAt(resources, "Font"), resource);
    else if (SHOW_OPERATORS.has(name)) {
      if (font === undefined || !isEmbedded(font)) doubt();
    } else if (name === "Do") {
      const form = xObjectAt(resources, resource);
      if (form === undefined || subtypeOf(form) !== "Form" || seen.has(form)) continue;
      seen.add(form);
      const inside = dictAt(form.dict, "Resources") ?? resources;
      checkContent(doc, decodeStream(form), inside, font, depth + 1, seen);
    }
  }
  // Un patrón de mosaico tiene su propio contenido.
  for (const value of dictAt(resources, "Pattern")?.values() ?? []) {
    const pattern = doc.context.lookup(value);
    if (!(pattern instanceof PDFStream) || seen.has(pattern)) continue;
    seen.add(pattern);
    const own = dictAt(pattern.dict, "Resources");
    checkContent(doc, decodeStream(pattern), own, undefined, depth + 1, seen);
  }
}

/** La apariencia normal de una anotación: un flujo, o el del estado que muestra. */
function appearanceOf(annot: PDFDict): PDFStream | undefined {
  const normal = dictAt(annot, "AP")?.lookup(key("N"));
  if (normal instanceof PDFStream) return normal;
  const state = annot.lookup(key("AS"));
  if (!(normal instanceof PDFDict) || !(state instanceof PDFName)) return undefined;
  const chosen = normal.lookup(state);
  return chosen instanceof PDFStream ? chosen : undefined;
}

function checkPage(doc: PDFDocument, page: PDFPage): void {
  const { node } = page;
  const graph = new Set<PDFObject>();
  const resources = node.Resources();
  for (const root of [node.get(key("Contents")), resources, node.get(key("Group"))]) {
    checkGraph(doc, root, graph);
  }
  const seen = new Set<PDFObject>();
  checkContent(doc, pageBytes(page), resources, undefined, 0, seen);

  const annots = node.Annots();
  const stale = dictAt(doc.catalog, "AcroForm")?.lookup(key("NeedAppearances"))?.toString();
  for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
    const annot = annots?.lookup(i);
    if (!(annot instanceof PDFDict)) continue;
    const subtype = subtypeOf(annot);
    if (subtype === "Link" || subtype === "Popup") continue;
    // Con `NeedAppearances` el aplanado la rehace, con una tipografía sin incrustar.
    if (subtype === "Widget" && stale === "true") doubt();
    const appearance = appearanceOf(annot);
    if (appearance === undefined) {
      // A un casillero sin apariencia se la arma la librería, con una tipografía sin incrustar.
      if (subtype === "Widget") doubt();
      continue;
    }
    checkGraph(doc, appearance, graph);
    const own = dictAt(appearance.dict, "Resources");
    checkContent(doc, decodeStream(appearance), own, undefined, 0, seen);
  }
}

/** Las páginas, desde 0, que tienen que pasar a imagen. Ante la duda, van. */
export async function checkPdfaPages(
  doc: PDFDocument,
  checkpoint: () => Promise<void>,
): Promise<ReadonlyArray<number>> {
  const images: number[] = [];
  for (const [index, page] of doc.getPages().entries()) {
    try {
      checkPage(doc, page);
    } catch {
      images.push(index);
    }
    await checkpoint();
  }
  return images;
}

// ─── Preparar ───

type ImagePage = PdfTextLayer & { readonly image: EncodedPageImage };

/** Las anotaciones que se ven pasan a ser contenido de la página. */
function stampAnnotations(doc: PDFDocument, skip: ReadonlySet<number>): void {
  const hidden = layerTest(doc);
  for (const [index, page] of doc.getPages().entries()) {
    const annots = page.node.Annots();
    if (annots === undefined || skip.has(index)) continue;
    for (let i = 0; i < annots.size(); i += 1) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      const subtype = subtypeOf(annot);
      if (subtype === "Link" || subtype === "Widget" || subtype === "Popup") continue;
      if (hidden?.(annot.get(key("OC"))) !== true) stampAppearance(page, annot);
    }
  }
}

/** La página pasa a ser su imagen, sobre la caja que se ve y con su giro. */
async function replaceWithImage(
  doc: PDFDocument,
  page: PDFPage,
  image: EncodedPageImage,
): Promise<void> {
  const { context } = doc;
  const bytes = new Uint8Array(image.bytes);
  const embedded = await (image.format === "jpeg" ? doc.embedJpg(bytes) : doc.embedPng(bytes));
  const { x, y, width, height, angle } = frameOf(page);
  const matrix =
    angle === 90
      ? [0, height, -width, 0, x + width, y]
      : angle === 180
        ? [-width, 0, 0, -height, x + width, y + height]
        : angle === 270
          ? [0, -height, width, 0, x, y + height]
          : [width, 0, 0, height, x, y];
  const content = context.flateStream(`q ${matrix.join(" ")} cm /Im0 Do Q`);
  page.node.set(key("Contents"), context.register(content));
  page.node.set(key("Resources"), context.obj({ XObject: { Im0: embedded.ref } }));
  page.node.delete(key("Group"));
}

/** Solo quedan los vínculos, marcados para imprimir como pide la norma. */
function keepLinks(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      if (annot instanceof PDFDict && subtypeOf(annot) === "Link") {
        annot.set(key("F"), PDFNumber.of(PRINT_FLAG));
      } else annots.remove(i);
    }
  }
  doc.catalog.delete(key("AcroForm"));
}

export async function preparePdfa(
  doc: PDFDocument,
  images: ReadonlyArray<ImagePage>,
  checkpoint: () => Promise<void>,
): Promise<void> {
  const replaced = new Set(images.map((page) => page.pageIndex));
  try {
    await flattenForm(doc);
    stampAnnotations(doc, replaced);
    const pages = doc.getPages();
    for (const { pageIndex, image } of images) {
      await replaceWithImage(doc, pages[pageIndex] as PDFPage, image);
      await checkpoint();
    }
    await cleanDocument(doc, false);
    keepLinks(doc);
    const font = new GlyphlessFont(doc.context);
    for (const { pageIndex, words } of images) {
      addTextLayer(pages[pageIndex] as PDFPage, words, font);
      await checkpoint();
    }
    if (font.characterCount > 0) font.finalize();
    doc.convertToPDFA({ conformance: "2B" });
  } catch (err: unknown) {
    // Lo que falle adentro, también la limpieza, es de PDF/A.
    if (err instanceof PdfToolFailedError) throw new PdfToolFailedError("pdfa", "write");
    throw err;
  }
}
