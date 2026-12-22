/**
 * `convertModel.ts` — qué se puede hacer con los archivos cargados y cómo se
 * dice (ADR-257 §1 a §4). Módulo puro.
 */

import {
  EngineErrorCode,
  type OfficePdfOptions,
  type OpenedFile,
  type SerializedEngineError,
  type SourceFormat,
} from "@anonly/anonymization-core";

import { getLoadErrorCopy } from "../toolbar/pipelineErrorPresentation.js";

export type ConvertActionId = "to-pdf" | "merge-pdf";
export type FileKind = "pdf" | "word" | "excel" | "powerpoint" | "image";

export const KIND_COLOR: Readonly<Record<FileKind, string>> = {
  pdf: "#dc2626",
  word: "#2563eb",
  excel: "#16a34a",
  powerpoint: "#ea580c",
  image: "#7c3aed",
};

export const ACTION_COPY: Readonly<
  Record<ConvertActionId, { readonly title: string; readonly button: string }>
> = {
  "to-pdf": { title: "Pasar a PDF", button: "Pasar a PDF" },
  "merge-pdf": { title: "Unir en un solo PDF", button: "Unir" },
};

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

/** Las acciones que sirven para lo que está abierto, en el orden del menú. */
export function actionsFor(files: readonly OpenedFile[]): readonly ConvertActionId[] {
  if (files.length === 0) return [];
  const several: readonly ConvertActionId[] = files.length > 1 ? ["merge-pdf"] : [];
  return files.every((file) => file.sourceFormat === "pdf") ? several : ["to-pdf", ...several];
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
    (file) => file.encrypted && (action === "merge-pdf" || file.sourceFormat !== "pdf"),
  );
  if (losesPassword) notes.push("El PDF nuevo sale sin contraseña.");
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
    title: outputs === 1 ? "El PDF está listo" : `Los ${outputs} PDF están listos`,
    detail:
      failures === 0
        ? null
        : failures === 1
          ? "1 archivo no se pudo convertir."
          : `${failures} archivos no se pudieron convertir.`,
  };
}

/** El motivo que se lee en la fila del archivo. */
export function failureMessage(error: SerializedEngineError, fileName: string): string {
  switch (error.code) {
    case EngineErrorCode.PDF_TOOL_FAILED:
      if (error.details.reason === "pages") return "Tiene demasiadas páginas.";
      if (error.details.reason === "open") return "No se pudo leer este PDF. Puede estar dañado.";
      return "No se pudo armar el PDF con este archivo.";
    case EngineErrorCode.WORKER_CRASHED:
      return "La conversión se interrumpió. Probá de nuevo.";
    default:
      return getLoadErrorCopy(error, fileName).message;
  }
}
