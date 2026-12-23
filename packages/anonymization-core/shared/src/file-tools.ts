/**
 * El puerto de la pantalla «Convertir archivos» (ADR-257, `Contracts.md` §3.6).
 * No crea un `Document` ni emite eventos: cada llamada devuelve su resultado.
 */

import type { EngineError } from "./errors.js";
import type { BoundingBox, EncodedPageImage, SourceFormat, Word } from "./types.js";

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
    }
  // ADR-257 §5 y §6, ADR-258 §1. Solo con PDF; si no, InvalidInputError.
  | {
      readonly kind: "pdf-to-word" | "pdf-to-markdown" | "pdf-to-text";
      readonly fileIds: ReadonlyArray<string>;
    }
  | {
      readonly kind: "pdf-to-excel";
      readonly fileIds: ReadonlyArray<string>;
      readonly sheets: ExcelSheetsMode;
    };

export type ExcelSheetsMode = "per-table" | "single"; // una hoja por tabla, o todas en una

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
  readonly fileId: string; // el que terminó, bien o mal; con reading, el que se está leyendo
  readonly failed?: true; // no se pudo; el motivo va en failures
  // Solo mientras el OCR lee un escaneo: cuántas páginas leyó de las que hacen
  // falta. El archivo no terminó, y done no cambia.
  readonly reading?: { readonly done: number; readonly total: number };
  readonly done: number;
  readonly total: number;
}

export interface FileToolOutput {
  readonly fileIds: ReadonlyArray<string>; // de qué archivos sale; el nombre lo arma la UI
  readonly extension: "pdf" | "docx" | "xlsx" | "md" | "txt";
  /** Desde 0. Páginas que salieron como imagen porque no se pudo leer su texto. */
  readonly imagePages?: ReadonlyArray<number>;
  /** Desde 0. Páginas cuyo texto falta en el archivo. */
  readonly unreadPages?: ReadonlyArray<number>;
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

// ─── La forma de una página (`Contracts.md` §3.6.1) ───
// Medidas en puntos, en el marco de `03_Data_Model.md` §6.

export interface PageLayout {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
  readonly runs: ReadonlyArray<LayoutRun>; // en el orden en que se dibujan
  readonly rules: ReadonlyArray<LayoutRule>; // trazos rectos: bordes de tabla, subrayados
  readonly fills: ReadonlyArray<LayoutFill>; // rectángulos de color
  readonly images: ReadonlyArray<LayoutImage>;
  readonly drawings: ReadonlyArray<BoundingBox>; // zonas que se conservan como imagen
  readonly links: ReadonlyArray<LayoutLink>;
  readonly needsOcr: boolean; // su texto hay que leerlo con OCR
}

export interface LayoutRun {
  readonly text: string; // solo lo que se ve en la página
  readonly bbox: BoundingBox;
  readonly baseline: number; // y de la línea de base; con ángulo, la del centro de la caja
  readonly angle: number; // grados, en el sentido del reloj; 0 es horizontal
  readonly fontSize: number;
  readonly fontName: string; // sin el prefijo de subconjunto ("ABCDEF+") ni el estilo
  readonly fontFamily: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string; // "#rrggbb"
}

export interface LayoutRule {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number; // horizontal (y1 === y2) o vertical (x1 === x2)
  readonly width: number;
  readonly color: string;
}

export interface LayoutFill {
  readonly bbox: BoundingBox;
  readonly color: string;
}

export interface LayoutImage {
  readonly bbox: BoundingBox; // lo que se ve, después del recorte
  readonly image: EncodedPageImage; // ya derecha, con el giro y el espejo aplicados
}

export interface LayoutLink {
  readonly bbox: BoundingBox;
  readonly url: string; // solo http, https o mailto
}

// Una página lista para convertir. Lo que falta de layout lo completa el façade.
export interface LayoutPage {
  readonly layout: PageLayout;
  readonly ocrWords?: ReadonlyArray<Word>; // con needsOcr
  readonly unread?: true; // con needsOcr y sin ocrWords: el OCR no la pudo leer
  readonly drawingImages: ReadonlyArray<EncodedPageImage>; // una por layout.drawings, en orden
}
