/**
 * Las herramientas de PDF de la pantalla «Convertir archivos» (ADR-257,
 * `Convert_Engine.md` §6.9), con `@cantoo/pdf-lib`: abrir un PDF ajeno (con o sin
 * contraseña), decir si está firmado y juntar las páginas de varios. Los errores
 * no llevan nunca la contraseña ni la causa de la librería.
 */

import {
  concatTransformationMatrix,
  drawObject,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  popGraphicsState,
  pushGraphicsState,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";

import {
  PdfToolFailedError,
  PdfToolPasswordRequiredError,
  type PdfTool,
} from "./convert.errors.js";

/** El bit 4 de `/P` (ISO 32000, tabla 22): «modificar el contenido». */
const PERMISSION_MODIFY = 1 << 3;

/** Lo que `@cantoo/pdf-lib` lanza cuando la contraseña falta o no sirve. */
const PASSWORD_MESSAGES: ReadonlySet<string> = new Set(["NEEDS PASSWORD", "Password incorrect"]);

export interface OpenedPdf {
  readonly doc: PDFDocument;
  readonly encrypted: boolean;
  /** El mismo archivo leído sin descifrar; solo si está cifrado. */
  readonly raw?: PDFDocument;
}

function isPasswordFailure(err: unknown): boolean {
  return err instanceof Error && PASSWORD_MESSAGES.has(err.message);
}

/** Los permisos de un PDF cifrado; `0` (todo restringido) si no se pueden leer. */
export function permissionsOf(raw: PDFDocument): number {
  const encrypt = raw.context.lookup(raw.context.trailerInfo.Encrypt);
  if (!(encrypt instanceof PDFDict)) return 0;
  const flags = encrypt.lookup(PDFName.of("P"));
  return flags instanceof PDFNumber ? flags.asNumber() : 0;
}

/**
 * Abre un PDF para leerlo o copiar sus páginas. Un PDF cifrado que se abre sin
 * contraseña, pero restringe la edición, también la pide (§6.9).
 */
export async function openPdf(
  bytes: Uint8Array,
  password: string | undefined,
  tool: PdfTool,
): Promise<OpenedPdf> {
  let raw: PDFDocument;
  try {
    raw = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw new PdfToolFailedError(tool, "open");
  }
  if (!raw.isEncrypted) return { doc: raw, encrypted: false };

  const given = password !== undefined && password.length > 0;
  let doc: PDFDocument;
  try {
    // `""` descifra los PDF que solo tienen contraseña de permisos.
    doc = await PDFDocument.load(bytes, { password: password ?? "", updateMetadata: false });
  } catch (err: unknown) {
    if (isPasswordFailure(err)) throw new PdfToolPasswordRequiredError(given);
    throw new PdfToolFailedError(tool, "open");
  }
  // Con una contraseña de apertura vacía, una que no sea vacía y sirva es la de permisos.
  if (!given && (permissionsOf(raw) & PERMISSION_MODIFY) === 0) {
    throw new PdfToolPasswordRequiredError(false);
  }
  return { doc, encrypted: true, raw };
}

/** Un campo `Sig` con `V` en el `AcroForm`; `FT` se hereda por `Kids`. */
export function hasSignature(doc: PDFDocument): boolean {
  const acroForm = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (!(acroForm instanceof PDFDict)) return false;
  const fields = acroForm.lookup(PDFName.of("Fields"));
  if (!(fields instanceof PDFArray)) return false;
  const visited = new Set<PDFObject>();
  const pending: { readonly node: PDFObject | PDFRef; readonly type: string | undefined }[] = fields
    .asArray()
    .map((node) => ({ node, type: undefined }));
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) continue;
    const dict = doc.context.lookup(next.node);
    if (!(dict instanceof PDFDict) || visited.has(dict)) continue;
    visited.add(dict);
    const own = dict.lookup(PDFName.of("FT"));
    const type = own instanceof PDFName ? own.asString() : next.type;
    if (type === "/Sig" && dict.lookup(PDFName.of("V")) !== undefined) return true;
    const kids = dict.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) {
      for (const node of kids.asArray()) pending.push({ node, type });
    }
  }
  return false;
}

function hasWidgets(doc: PDFDocument): boolean {
  return doc.getPages().some((page) => {
    const annots = page.node.Annots();
    if (annots === undefined) return false;
    return annots.asArray().some((ref) => {
      const annot = doc.context.lookup(ref);
      return (
        annot instanceof PDFDict && annot.lookup(PDFName.of("Subtype")) === PDFName.of("Widget")
      );
    });
  });
}

/**
 * Deja cada campo de formulario como contenido de la página, con el valor que se
 * ve. Se lleva los widgets de las firmas: queda el sello y no la firma rota.
 */
export function flattenForm(doc: PDFDocument): void {
  if (doc.catalog.lookup(PDFName.of("AcroForm")) === undefined && !hasWidgets(doc)) return;
  // Una apariencia que ya está no se regenera. A la que falta la arma la librería
  // con Helvetica: lo que no entra en WinAnsi sale como «?».
  doc.getForm().flatten();
}

/** Suma las páginas de `source` al final de `target`, con su tamaño y su giro. */
export async function appendDocument(target: PDFDocument, source: PDFDocument): Promise<void> {
  flattenForm(source);
  const pages = await target.copyPages(source, source.getPageIndices());
  for (const page of pages) target.addPage(page);
}

const key = (name: string): PDFName => PDFName.of(name);

export function dictAt(dict: PDFDict, name: string): PDFDict | undefined {
  const value = dict.lookup(key(name));
  return value instanceof PDFDict ? value : undefined;
}

export function arrayAt(dict: PDFDict, name: string): PDFArray | undefined {
  const value = dict.lookup(key(name));
  return value instanceof PDFArray ? value : undefined;
}

function numbersOf(array: PDFArray | undefined, fallback: ReadonlyArray<number>): number[] {
  if (array === undefined) return [...fallback];
  return array.asArray().map((_, i) => {
    const value = array.lookup(i);
    return value instanceof PDFNumber ? value.asNumber() : 0;
  });
}

/** Dibuja la apariencia del widget como contenido de la página: queda el sello que se ve. */
export function stampAppearance(page: PDFPage, widget: PDFDict): void {
  const flags = widget.lookup(key("F"));
  // Oculto (bit 2) o que no se ve en pantalla (bit 6).
  if (flags instanceof PDFNumber && (flags.asNumber() & (2 | 32)) !== 0) return;
  const appearances = dictAt(widget, "AP");
  if (appearances === undefined) return;
  let ref = appearances.get(key("N"));
  const normal = appearances.lookup(key("N"));
  if (normal instanceof PDFDict) {
    const state = widget.lookup(key("AS"));
    ref = state instanceof PDFName ? normal.get(state) : undefined;
  }
  if (!(ref instanceof PDFRef)) return;
  const stream = page.doc.context.lookup(ref);
  if (!(stream instanceof PDFStream)) return;

  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = numbersOf(
    arrayAt(stream.dict, "Matrix"),
    [1, 0, 0, 1, 0, 0],
  );
  const [bx0 = 0, by0 = 0, bx1 = 0, by1 = 0] = numbersOf(arrayAt(stream.dict, "BBox"), []);
  const corners = [
    [bx0, by0],
    [bx1, by0],
    [bx0, by1],
    [bx1, by1],
  ].map(([x = 0, y = 0]) => [a * x + c * y + e, b * x + d * y + f] as const);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const [rx0 = 0, ry0 = 0, rx1 = 0, ry1 = 0] = numbersOf(arrayAt(widget, "Rect"), []);
  if (width <= 0 || height <= 0 || rx0 === rx1 || ry0 === ry1) return;
  const scaleX = Math.abs(rx1 - rx0) / width;
  const scaleY = Math.abs(ry1 - ry0) / height;

  stream.dict.set(key("Type"), key("XObject"));
  stream.dict.set(key("Subtype"), key("Form"));
  const name = page.node.newXObject("Sello", ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(
      scaleX,
      0,
      0,
      scaleY,
      Math.min(rx0, rx1) - Math.min(...xs) * scaleX,
      Math.min(ry0, ry1) - Math.min(...ys) * scaleY,
    ),
    drawObject(name),
    popGraphicsState(),
  );
}

export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

/** La caja que se ve (`CropBox` dentro de `MediaBox`) y el giro. */
export function frameOf(page: PDFPage): Frame {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  return {
    x,
    y,
    width: Math.min(media.x + media.width, crop.x + crop.width) - x,
    height: Math.min(media.y + media.height, crop.y + crop.height) - y,
    angle: ((page.getRotation().angle % 360) + 360) % 360,
  };
}

/** Un punto de la página vista (origen arriba a la izquierda) en el espacio del PDF. */
export function toPdfPoint(frame: Frame, vx: number, vy: number): { x: number; y: number } {
  const { x, y, width, height, angle } = frame;
  if (angle === 90) return { x: x + vy, y: y + vx };
  if (angle === 180) return { x: x + width - vx, y: y + vy };
  if (angle === 270) return { x: x + width - vy, y: y + height - vx };
  return { x: x + vx, y: y + height - vy };
}

/** El tamaño de la página como se ve. */
export function seenSize({ width, height, angle }: Frame): { width: number; height: number } {
  return angle === 90 || angle === 270 ? { width: height, height: width } : { width, height };
}

/** `FT`, `V` y los demás atributos de un campo se heredan por `Parent`. */
export function inherited(dict: PDFDict, name: string): PDFObject | undefined {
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
