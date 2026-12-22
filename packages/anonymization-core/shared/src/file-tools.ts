/**
 * El puerto de la pantalla «Convertir archivos» (ADR-257, `Contracts.md` §3.6).
 * No crea un `Document` ni emite eventos: cada llamada devuelve su resultado.
 */

import type { EngineError } from "./errors.js";
import type { EncodedPageImage, SourceFormat } from "./types.js";

export interface IFileTools {
  // Reconoce el formato por el contenido (ADR-238 §2), descifra un Office con
  // contraseña y lee los datos de un PDF. El buffer queda retenido hasta close.
  open(input: OpenFileInput): Promise<OpenedFile>;
  // PNG de una página, para la grilla. Solo con un PDF; si no, InvalidInputError.
  // El lado más largo mide maxSidePx píxeles.
  pageThumbnail(fileId: string, pageIndex: number, maxSidePx: number): Promise<EncodedPageImage>;
  // De a una por vez: con otra en curso, InvalidInputError. Cancelar rechaza
  // con CancelledError y deja los archivos abiertos.
  run(request: FileToolRequest, options?: FileToolRunOptions): Promise<FileToolResult>;
  // Suelta el buffer y las miniaturas. Idempotente.
  close(fileId: string): Promise<void>;
}

export interface OpenFileInput {
  readonly fileId: string; // UUID v4 del caller, distinto de todo documentId
  readonly name: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
}

export interface OpenedFile {
  readonly fileId: string;
  readonly sourceFormat: SourceFormat;
  readonly pageCount?: number; // solo con un PDF
  readonly signed?: true; // solo con un PDF: tiene al menos una firma digital
  readonly encrypted?: true; // se abrió con contraseña
}

export type FileToolRequest =
  | {
      readonly kind: "to-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly office: OfficePdfOptions;
    }
  // El PDF sale en el orden de fileIds.
  | {
      readonly kind: "merge-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly office: OfficePdfOptions;
    };

// ADR-257 §2. Cada opción vale solo para su tipo de archivo.
export interface OfficePdfOptions {
  readonly wordComments: boolean; // como notas del PDF
  readonly wordTrackedChanges: boolean; // false: el texto sale como si estuvieran aceptados
  readonly excelSheetPerPage: boolean;
  readonly powerPointNotes: boolean;
}

export interface FileToolRunOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: FileToolProgress) => void;
}

export interface FileToolProgress {
  readonly fileId: string; // el que terminó, bien o mal
  readonly failed?: true; // no se pudo; el motivo va en failures
  readonly done: number;
  readonly total: number;
}

export interface FileToolOutput {
  readonly fileIds: ReadonlyArray<string>; // de qué archivos sale; el nombre lo arma la UI
  readonly extension: "pdf";
  readonly bytes: ArrayBuffer;
}

export interface FileToolFailure {
  readonly fileId: string;
  readonly error: EngineError;
}

export interface FileToolResult {
  readonly outputs: ReadonlyArray<FileToolOutput>;
  readonly failures: ReadonlyArray<FileToolFailure>;
}
