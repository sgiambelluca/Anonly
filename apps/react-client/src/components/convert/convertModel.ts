/**
 * `convertModel.ts` — qué se puede hacer con los archivos cargados y cómo se
 * dice (ADR-257 §1 a §4, ADR-258 §10). Módulo puro.
 */

import {
  EngineErrorCode,
  type ExcelSheetsMode,
  type FileToolOutput,
  type FileToolRequest,
  type ImagePdfOptions,
  type OfficePdfOptions,
  type OpenedFile,
  type SerializedEngineError,
  type SourceFormat,
} from "@anonly/anonymization-core";

import { getLoadErrorCopy } from "../toolbar/pipelineErrorPresentation.js";

/** `extract-images` es una opción de «Pasar a imágenes». */
export type ConvertActionId = Exclude<FileToolRequest["kind"], "extract-images">;
export type FileKind = "pdf" | "word" | "excel" | "powerpoint" | "image";

export const KIND_COLOR: Readonly<Record<FileKind, string>> = {
  pdf: "#dc2626",
  word: "#2563eb",
  excel: "#16a34a",
  powerpoint: "#ea580c",
  image: "#7c3aed",
};

export interface ActionCopy {
  readonly title: string;
  readonly button: string;
  /** Qué hace, si el título no alcanza. */
  readonly about?: string;
  /** El nombre corto de su botón en el menú. */
  readonly short?: string;
  /** Cómo se nombra lo que sale; «#» es cuántos. */
  readonly result: { readonly one: string; readonly many: string };
}

const PDF_RESULT = { one: "El PDF está listo", many: "Los # PDF están listos" };

export const ACTION_COPY: Readonly<Record<ConvertActionId, ActionCopy>> = {
  "to-pdf": { title: "Pasar a PDF", button: "Pasar a PDF", result: PDF_RESULT },
  "merge-pdf": { title: "Unir en un solo PDF", button: "Unir", result: PDF_RESULT },
  "pdf-to-word": {
    title: "Pasar a Word",
    button: "Pasar a Word",
    short: "Word",
    result: { one: "El Word está listo", many: "Los # Word están listos" },
  },
  "pdf-to-excel": {
    title: "Pasar a Excel",
    button: "Pasar a Excel",
    short: "Excel",
    about:
      "Anonly busca las tablas del PDF y arma una planilla con ellas. El texto que está fuera de las tablas no pasa.",
    result: { one: "El Excel está listo", many: "Los # Excel están listos" },
  },
  "pdf-to-text": {
    title: "Pasar a texto",
    button: "Pasar a texto",
    short: "Texto",
    about: "Sale el texto solo, en el orden en que se lee. Las fotos y los colores no pasan.",
    result: {
      one: "El archivo de texto está listo",
      many: "Los # archivos de texto están listos",
    },
  },
  "pdf-to-markdown": {
    title: "Pasar a Markdown",
    button: "Pasar a Markdown",
    short: "Markdown",
    about: "Sale el texto con sus títulos, listas y tablas marcados. Las fotos no pasan.",
    result: {
      one: "El archivo Markdown está listo",
      many: "Los # archivos Markdown están listos",
    },
  },
  "pdf-to-images": {
    title: "Pasar a imágenes",
    button: "Pasar a imágenes",
    short: "Imágenes",
    result: { one: "La imagen está lista", many: "Las # imágenes están listas" },
  },
  "arrange-pages": {
    title: "Ordenar, girar o borrar",
    button: "Aplicar",
    about: "Arrastrá las páginas para cambiar el orden. Debajo de cada una están girar y borrar.",
    result: PDF_RESULT,
  },
  "split-pdf": { title: "Separar en partes", button: "Separar", result: PDF_RESULT },
  "crop-pages": {
    title: "Recortar los márgenes",
    short: "Recortar márgenes",
    button: "Recortar",
    about: "Lo recortado deja de verse, pero sigue dentro del archivo.",
    result: PDF_RESULT,
  },
  "number-pages": { title: "Numerar", button: "Numerar", result: PDF_RESULT },
  "watermark-pdf": {
    title: "Poner una marca de agua",
    short: "Marca de agua",
    button: "Poner la marca",
    result: PDF_RESULT,
  },
  "protect-pdf": {
    title: "Poner contraseña",
    short: "Contraseña",
    button: "Poner contraseña",
    result: PDF_RESULT,
  },
  "unprotect-pdf": {
    title: "Quitar la contraseña",
    button: "Quitar la contraseña",
    about: "El PDF nuevo se abre sin pedirla y se puede imprimir y copiar.",
    result: PDF_RESULT,
  },
  "clean-pdf": {
    title: "Limpiar datos ocultos",
    button: "Limpiar",
    about:
      "Saca lo que el PDF lleva y no se ve. Las páginas quedan igual: para ocultar nombres u otros datos, abrí el documento desde Inicio.",
    result: PDF_RESULT,
  },
  "convert-images": {
    title: "Cambiar el formato",
    button: "Cambiar el formato",
    result: { one: "La imagen está lista", many: "Las # imágenes están listas" },
  },
};

/** Lo que conviene saber antes de pasar a Word (ADR-257 §5). */
export const WORD_ADVICE = [
  { title: "Se conserva", detail: "El texto, los tamaños, las negritas y las imágenes." },
  {
    title: "Revisalo después",
    detail: "Las tablas, las columnas y los saltos de página pueden quedar distintos.",
  },
] as const;

export const EXCEL_SHEETS: ReadonlyArray<{
  readonly mode: ExcelSheetsMode;
  readonly label: string;
}> = [
  { mode: "per-table", label: "Una hoja por tabla" },
  { mode: "single", label: "Todas las tablas en una hoja" },
];

/** Lo que «Limpiar datos ocultos» saca siempre (ADR-258 §2). */
export const CLEANED = [
  "Autor, título y fechas",
  "Comentarios",
  "Archivos adjuntos",
  "Código y capas apagadas",
  "La ubicación guardada en las fotos",
] as const;

export const DEFAULT_MERGED_NAME = "Documentos unidos";

/** Lo que trae marcado cada opción al abrir (ADR-257 §2). */
export const DEFAULT_OFFICE_OPTIONS: OfficePdfOptions = {
  wordComments: false,
  wordTrackedChanges: true,
  excelFit: "none",
  powerPointNotes: false,
};

/** La hoja para una imagen; el margen vale solo en A4. */
export const DEFAULT_IMAGE_OPTIONS: ImagePdfOptions = {
  page: "image",
  orientation: "auto",
  margin: 18,
};

export const EXCEL_FITS: ReadonlyArray<{
  readonly value: OfficePdfOptions["excelFit"];
  readonly label: string;
  readonly detail?: string;
}> = [
  { value: "none", label: "Como está en Excel" },
  {
    value: "width",
    label: "Ajustar al ancho de la página",
    detail: "Para que no se corten las columnas.",
  },
  { value: "sheet", label: "Cada hoja de Excel en una sola página" },
];

const OFFICE_OPTIONS: ReadonlyArray<{
  readonly kind: FileKind;
  readonly key: Exclude<keyof OfficePdfOptions, "excelFit">;
  readonly label: string;
  readonly detail: string;
}> = [
  {
    kind: "word",
    key: "wordComments",
    label: "Incluir los comentarios de Word",
    detail: "Quedan como notas del PDF, que se abren con un clic.",
  },
  {
    kind: "word",
    key: "wordTrackedChanges",
    label: "Mostrar los cambios sin aceptar",
    detail: "Sin marcar, el texto sale como si estuvieran aceptados.",
  },
  {
    kind: "powerpoint",
    key: "powerPointNotes",
    label: "Incluir las notas del orador",
    detail: "Suma una página por diapositiva.",
  },
];

export function fileKind(format: SourceFormat): FileKind {
  switch (format) {
    case "pdf":
      return "pdf";
    case "docx":
      return "word";
    case "xlsx":
      return "excel";
    case "pptx":
      return "powerpoint";
    default:
      return "image";
  }
}

/** Mientras se abre no hay formato reconocido: el ícono sale de la extensión. */
export function kindFromName(name: string): FileKind {
  const extension = name.toLowerCase().split(".").pop() ?? "";
  if (extension === "pdf") return "pdf";
  if (extension.startsWith("doc")) return "word";
  if (extension.startsWith("xls")) return "excel";
  if (extension.startsWith("ppt")) return "powerpoint";
  return "image";
}

export interface ActionGroup {
  /** `null`: el menú es una sola lista. */
  readonly title: string | null;
  /** Un botón por formato, dos acciones por fila, o una. */
  readonly layout: "tiles" | "pairs" | "rows";
  readonly actions: readonly ConvertActionId[];
}

const PDF_TO: readonly ConvertActionId[] = [
  "pdf-to-word",
  "pdf-to-excel",
  "pdf-to-images",
  "pdf-to-text",
  "pdf-to-markdown",
];
const PAGE_TOOLS: readonly ConvertActionId[] = [
  "arrange-pages",
  "split-pdf",
  "crop-pages",
  "number-pages",
];

/** Un PDF con contraseña la puede perder; los demás, tenerla (ADR-257 §4). */
function passwordAction(files: readonly OpenedFile[]): ConvertActionId {
  return files.every((file) => file.encrypted) ? "unprotect-pdf" : "protect-pdf";
}

/** El menú para lo que está abierto (ADR-257 §1 y ADR-258 §10). */
export function menuFor(files: readonly OpenedFile[]): readonly ActionGroup[] {
  if (files.length === 0) return [];
  const several = files.length > 1;
  if (files.every((file) => file.sourceFormat === "pdf")) {
    const protect: readonly ConvertActionId[] = [
      "watermark-pdf",
      passwordAction(files),
      "clean-pdf",
    ];
    return several
      ? [
          { title: "Juntos", layout: "rows", actions: ["merge-pdf"] },
          { title: "Pasar a", layout: "tiles", actions: PDF_TO },
          { title: "Cada archivo", layout: "pairs", actions: protect },
        ]
      : [
          { title: "Pasar a", layout: "tiles", actions: PDF_TO },
          { title: "Páginas", layout: "pairs", actions: PAGE_TOOLS },
          { title: "Completar y proteger", layout: "pairs", actions: protect },
        ];
  }
  const actions: ConvertActionId[] = several ? ["to-pdf", "merge-pdf"] : ["to-pdf"];
  if (kindsOf(files).every((kind) => kind === "image")) actions.push("convert-images");
  return [{ title: null, layout: "rows", actions }];
}

/** Las mismas acciones, sin los grupos. */
export function actionsFor(files: readonly OpenedFile[]): readonly ConvertActionId[] {
  return menuFor(files).flatMap((group) => group.actions);
}

/** Con una sola acción posible se entra directo a su detalle. */
export function currentAction(
  chosen: ConvertActionId | null,
  available: readonly ConvertActionId[],
): ConvertActionId | null {
  if (chosen !== null && available.includes(chosen)) return chosen;
  return available.length === 1 ? (available[0] ?? null) : null;
}

/** Los tipos que hay, sin repetir. */
export function kindsOf(files: readonly OpenedFile[]): readonly FileKind[] {
  return [...new Set(files.map((file) => fileKind(file.sourceFormat)))];
}

export function officeOptionsFor(files: readonly OpenedFile[]): typeof OFFICE_OPTIONS {
  const kinds = kindsOf(files);
  return OFFICE_OPTIONS.filter((option) => kinds.includes(option.kind));
}

/** Las que cambian el mismo PDF: conservan la contraseña, pero no la firma digital. */
const EDITS: ReadonlySet<ConvertActionId> = new Set([
  ...PAGE_TOOLS,
  "watermark-pdf",
  "protect-pdf",
  "unprotect-pdf",
  "clean-pdf",
]);

/** Lo que el archivo nuevo pierde (ADR-257 §4). */
export function actionNotes(
  action: ConvertActionId,
  files: readonly OpenedFile[],
): readonly string[] {
  const notes: string[] = [];
  if ((action === "merge-pdf" || EDITS.has(action)) && files.some((file) => file.signed)) {
    const signed = files.filter((file) => file.signed).length;
    notes.push(
      files.length === 1
        ? "Este PDF está firmado. El archivo nuevo sale sin la firma digital."
        : signed === 1
          ? "Uno de los PDF está firmado. El archivo nuevo sale sin la firma digital."
          : "Hay varios PDF firmados. El archivo nuevo sale sin las firmas digitales.",
    );
  }
  if (EDITS.has(action)) return notes;
  const losesPassword = files.some(
    (file) => file.encrypted && (action !== "to-pdf" || file.sourceFormat !== "pdf"),
  );
  if (losesPassword) {
    notes.push(
      action === "pdf-to-images"
        ? "Las imágenes salen sin contraseña."
        : "El archivo nuevo sale sin contraseña.",
    );
  }
  return notes;
}

/** «Contrato.docx» sale como «Contrato.pdf». */
export function outputName(sourceName: string, extension: string): string {
  const dot = sourceName.lastIndexOf(".");
  return `${dot > 0 ? sourceName.slice(0, dot) : sourceName}.${extension}`;
}

/**
 * «Contrato - parte 2.pdf», o «Contrato - página 02.png» si cada una es una
 * página. Los ceros hacen que la carpeta las muestre en orden.
 */
export function partName(
  sourceName: string,
  { part, extension }: Pick<FileToolOutput, "part" | "extension">,
  word: "parte" | "página" | "imagen",
): string {
  const name = outputName(sourceName, extension);
  if (part === undefined) return name;
  const dot = name.lastIndexOf(".");
  const number = String(part.number).padStart(String(part.total).length, "0");
  return `${name.slice(0, dot)} - ${word} ${number}${name.slice(dot)}`;
}

/** El nombre que escribió el usuario, sin lo que Windows no admite. */
export function mergedName(typed: string): string {
  const clean = Array.from(typed.replace(/\.pdf$/i, ""))
    .filter((char) => char >= " " && !'<>:"/\\|?*'.includes(char))
    .join("")
    .trim();
  return `${clean === "" ? DEFAULT_MERGED_NAME : clean}.pdf`;
}

/** «Nota (2).pdf» si «Nota.pdf» ya existe: nunca se pisa un archivo (ADR-257 §4). */
export async function freeName(
  name: string,
  exists: (candidate: string) => Promise<boolean>,
): Promise<string> {
  const dot = name.lastIndexOf(".");
  let candidate = name;
  for (let n = 2; await exists(candidate); n += 1) {
    candidate = `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
  }
  return candidate;
}

export function pageCountLabel(count: number): string {
  return count === 1 ? "1 página" : `${count} páginas`;
}

export interface ResultCopy {
  readonly ok: boolean;
  readonly title: string;
  readonly detail: string | null;
}

export function resultCopy(outputs: number, failures: number, action: ConvertActionId): ResultCopy {
  if (outputs === 0) {
    return action === "merge-pdf"
      ? {
          ok: false,
          title: "No se armó el PDF",
          detail: "Quitá los archivos marcados y probá de nuevo.",
        }
      : {
          ok: false,
          title:
            failures === 1
              ? "No se pudo convertir el archivo"
              : "No se pudo convertir ningún archivo",
          detail: null,
        };
  }
  return {
    ok: true,
    title:
      outputs === 1
        ? ACTION_COPY[action].result.one
        : ACTION_COPY[action].result.many.replace("#", String(outputs)),
    detail:
      failures === 0
        ? null
        : failures === 1
          ? "1 archivo no se pudo convertir."
          : `${failures} archivos no se pudieron convertir.`,
  };
}

/** Cuántas páginas se nombran antes de decir «y N más». */
const MAX_LISTED_PAGES = 8;

/** «12, 64 y 66»: los números que se ven en la grilla, desde 1. */
function listPages(pages: readonly number[]): string {
  const numbers = pages.slice(0, MAX_LISTED_PAGES).map((page) => String(page + 1));
  const rest = pages.length - numbers.length;
  if (rest > 0) return `${numbers.join(", ")} y ${rest} más`;
  const last = numbers.pop() ?? "";
  return numbers.length === 0 ? last : `${numbers.join(", ")} y ${last}`;
}

/** Las páginas cuyo texto no se pudo leer (ADR-258 §11): nunca en silencio. */
export function unreadCopy(outputs: readonly FileToolOutput[]): string | null {
  const affected = outputs.filter(({ imagePages, unreadPages }) => imagePages ?? unreadPages);
  const [only] = affected;
  if (only === undefined) return null;
  const asImages = only.imagePages !== undefined;
  if (outputs.length > 1) {
    const where = affected.length === 1 ? "En 1 archivo" : `En ${affected.length} archivos`;
    return asImages
      ? `${where} hay páginas que quedaron como foto, porque no se pudo leer su texto.`
      : `${where} falta el texto de algunas páginas, porque no se pudo leer.`;
  }
  const pages = only.imagePages ?? only.unreadPages ?? [];
  const one = pages.length === 1;
  if (asImages) {
    return one
      ? `La página ${listPages(pages)} quedó como foto, porque no se pudo leer su texto.`
      : `Estas páginas quedaron como foto, porque no se pudo leer su texto: ${listPages(pages)}.`;
  }
  return one
    ? `Falta el texto de la página ${listPages(pages)}, porque no se pudo leer.`
    : `Falta el texto de estas páginas, porque no se pudo leer: ${listPages(pages)}.`;
}

/** Al separar por peso, la página que sola ya pasa el máximo (ADR-258 §5). */
export function overLimitCopy(outputs: readonly FileToolOutput[]): string | null {
  const over = outputs.filter((output) => output.overLimit).length;
  if (over === 0) return null;
  return over === 1
    ? "Hay una página que sola ya pesa más que el máximo. Salió en su propio archivo."
    : `Hay ${over} páginas que solas ya pesan más que el máximo. Cada una salió en su propio archivo.`;
}

const MIME: Readonly<Record<FileToolOutput["extension"], string>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  md: "text/markdown",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

/** El tipo del archivo que se guarda, por la extensión de su nombre. */
export function mimeOf(name: string): string {
  const extension = name.split(".").pop() ?? "";
  return Object.hasOwn(MIME, extension)
    ? MIME[extension as FileToolOutput["extension"]]
    : "application/octet-stream";
}

/** El motivo que se lee en la fila del archivo. */
export function failureMessage(error: SerializedEngineError, fileName: string): string {
  switch (error.code) {
    case EngineErrorCode.PDF_TOOL_FAILED:
      if (error.details.reason === "pages") return "Tiene demasiadas páginas.";
      if (error.details.reason === "open") return "No se pudo leer este PDF. Puede estar dañado.";
      if (error.details.reason === "no-tables") return "No encontramos tablas en este PDF.";
      if (error.details.reason === "no-text") return "Este PDF no tiene texto para pasar.";
      if (error.details.reason === "no-images") return "Este PDF no tiene fotos para sacar.";
      if (error.details.reason === "font")
        return "La marca tiene letras que no se pueden escribir.";
      return "No se pudo armar el archivo nuevo.";
    case EngineErrorCode.OCR_PAGE_FAILED:
    case EngineErrorCode.OCR_TIMEOUT:
      return "No se pudo leer el texto de una página escaneada.";
    case EngineErrorCode.WORKER_CRASHED:
      return "La conversión se interrumpió. Probá de nuevo.";
    default:
      return getLoadErrorCopy(error, fileName).message;
  }
}
