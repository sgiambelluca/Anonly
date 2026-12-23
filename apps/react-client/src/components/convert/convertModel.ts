/**
 * `convertModel.ts` — qué se puede hacer con los archivos cargados y cómo se
 * dice (ADR-257 §1 a §4, ADR-258 §10). Módulo puro.
 */

import {
  EngineErrorCode,
  type ExcelSheetsMode,
  type FileToolOutput,
  type FileToolRequest,
  type OfficePdfOptions,
  type OpenedFile,
  type SerializedEngineError,
  type SourceFormat,
} from "@anonly/anonymization-core";

import { getLoadErrorCopy } from "../toolbar/pipelineErrorPresentation.js";

export type ConvertActionId = FileToolRequest["kind"];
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
  /** El nombre corto de su botón en «Pasar a». */
  readonly tile?: string;
  /** Cómo se nombra lo que sale. */
  readonly result: { readonly one: string; readonly many: string };
}

const PDF_RESULT = { one: "El PDF está listo", many: "PDF están listos" };

export const ACTION_COPY: Readonly<Record<ConvertActionId, ActionCopy>> = {
  "to-pdf": { title: "Pasar a PDF", button: "Pasar a PDF", result: PDF_RESULT },
  "merge-pdf": { title: "Unir en un solo PDF", button: "Unir", result: PDF_RESULT },
  "pdf-to-word": {
    title: "Pasar a Word",
    button: "Pasar a Word",
    tile: "Word",
    result: { one: "El Word está listo", many: "Word están listos" },
  },
  "pdf-to-excel": {
    title: "Pasar a Excel",
    button: "Pasar a Excel",
    tile: "Excel",
    about:
      "Anonly busca las tablas del PDF y arma una planilla con ellas. El texto que está fuera de las tablas no pasa.",
    result: { one: "El Excel está listo", many: "Excel están listos" },
  },
  "pdf-to-text": {
    title: "Pasar a texto",
    button: "Pasar a texto",
    tile: "Texto",
    about: "Sale el texto solo, en el orden en que se lee. Las fotos y los colores no pasan.",
    result: { one: "El archivo de texto está listo", many: "archivos de texto están listos" },
  },
  "pdf-to-markdown": {
    title: "Pasar a Markdown",
    button: "Pasar a Markdown",
    tile: "Markdown",
    about: "Sale el texto con sus títulos, listas y tablas marcados. Las fotos no pasan.",
    result: { one: "El archivo Markdown está listo", many: "archivos Markdown están listos" },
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

export const DEFAULT_MERGED_NAME = "Documentos unidos";

/** Lo que trae marcado cada opción al abrir (ADR-257 §2). */
export const DEFAULT_OFFICE_OPTIONS: OfficePdfOptions = {
  wordComments: false,
  wordTrackedChanges: true,
  excelSheetPerPage: false,
  powerPointNotes: false,
};

const OFFICE_OPTIONS: ReadonlyArray<{
  readonly kind: FileKind;
  readonly key: keyof OfficePdfOptions;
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
    kind: "excel",
    key: "excelSheetPerPage",
    label: "Cada hoja de Excel en una sola página",
    detail: "Para que no se corten las columnas.",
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
  /** «Pasar a» lleva un botón por formato; lo demás, una fila por acción. */
  readonly tiles: boolean;
  readonly actions: readonly ConvertActionId[];
}

const PDF_TO: readonly ConvertActionId[] = [
  "pdf-to-word",
  "pdf-to-excel",
  "pdf-to-text",
  "pdf-to-markdown",
];

/** El menú para lo que está abierto (ADR-257 §1 y ADR-258 §10). */
export function menuFor(files: readonly OpenedFile[]): readonly ActionGroup[] {
  if (files.length === 0) return [];
  const several = files.length > 1;
  if (files.every((file) => file.sourceFormat === "pdf")) {
    return [
      ...(several ? [{ title: "Juntos", tiles: false, actions: ["merge-pdf"] as const }] : []),
      { title: "Pasar a", tiles: true, actions: PDF_TO },
    ];
  }
  return [{ title: null, tiles: false, actions: several ? ["to-pdf", "merge-pdf"] : ["to-pdf"] }];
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

export function officeOptionsFor(files: readonly OpenedFile[]): typeof OFFICE_OPTIONS {
  const kinds = new Set(files.map((file) => fileKind(file.sourceFormat)));
  return OFFICE_OPTIONS.filter((option) => kinds.has(option.kind));
}

/** Lo que el archivo nuevo pierde (ADR-257 §4). */
export function actionNotes(
  action: ConvertActionId,
  files: readonly OpenedFile[],
): readonly string[] {
  const notes: string[] = [];
  if (action === "merge-pdf" && files.some((file) => file.signed)) {
    notes.push(
      files.filter((file) => file.signed).length === 1
        ? "Uno de los PDF está firmado. El archivo nuevo sale sin la firma digital."
        : "Hay varios PDF firmados. El archivo nuevo sale sin las firmas digitales.",
    );
  }
  const losesPassword = files.some(
    (file) => file.encrypted && (action !== "to-pdf" || file.sourceFormat !== "pdf"),
  );
  if (losesPassword) notes.push("El archivo nuevo sale sin contraseña.");
  return notes;
}

/** «Contrato.docx» sale como «Contrato.pdf». */
export function outputName(sourceName: string, extension: string): string {
  const dot = sourceName.lastIndexOf(".");
  return `${dot > 0 ? sourceName.slice(0, dot) : sourceName}.${extension}`;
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
        : `Los ${outputs} ${ACTION_COPY[action].result.many}`,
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

const MIME: Readonly<Record<FileToolOutput["extension"], string>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  md: "text/markdown",
  txt: "text/plain",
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
