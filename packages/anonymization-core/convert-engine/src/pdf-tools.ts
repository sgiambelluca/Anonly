/**
 * Las herramientas de PDF de la pantalla «Convertir archivos» (ADR-257,
 * `Convert_Engine.md` §6.9), con `@cantoo/pdf-lib`: abrir un PDF ajeno (con o sin
 * contraseña), decir si está firmado y juntar las páginas de varios. Los errores
 * no llevan nunca la contraseña ni la causa de la librería.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  type PDFRef,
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
