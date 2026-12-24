import type {
  BoundingBox,
  DrawnImage,
  EncodedPageImage,
  ImagePdfOptions,
  ExcelSheetsMode,
  LayoutPage,
  LegacyOfficeFormat,
  OfficePdfOptions,
  PdfCompression,
  PdfFieldValue,
  PdfNumbering,
  PdfSplit,
  PdfStamp,
  PdfWatermark,
  TextLayerWord,
  Word,
} from "@anonly/shared";

/**
 * Tipos públicos del Convert Engine (`core/Convert_Engine.md` §6).
 */

/** Los siete formatos de imagen que entran (ADR-239). */
export type ImageSourceFormat = "png" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "avif";

/** Los tres formatos de Office que entran (ADR-240). */
export type OfficeSourceFormat = "docx" | "xlsx" | "pptx";

export interface ConvertImageInput {
  readonly documentId: string;
  /** Los bytes de la imagen; se transfiere. */
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: ImageSourceFormat;
  readonly page?: ImagePdfOptions; // §6.11; ausente es el camino de anonimizar
}

export interface ConvertOutput {
  /** El PDF intermedio. */
  readonly pdf: ArrayBuffer;
  /** === páginas del PDF. */
  readonly pageCount: number;
}

/** ADR-242 §1. */
export interface DecryptOfficeInput {
  readonly documentId: string;
  /** El contenedor OLE cifrado; se transfiere. */
  readonly buffer: ArrayBuffer;
  /** Ausente en el primer intento. Nunca se retiene ni se loguea. */
  readonly password?: string;
}

export interface DecryptOfficeOutput {
  /** El paquete OOXML en claro. */
  readonly package: ArrayBuffer;
}

/** ADR-240 §2. */
export interface ConvertOfficeInput {
  readonly documentId: string;
  /** El paquete OOXML (en claro); se transfiere. */
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: OfficeSourceFormat;
  /** ADR-260 §7: quedan más Word por convertir; al terminar bien, el conversor no se cierra. */
  readonly keepOfficeOpen?: boolean;
}

export interface ConvertOfficeOutput extends ConvertOutput {
  /**
   * Solo con `sourceFormat: "docx"` (ADR-243 §1): el paquete limpio, que es lo
   * que convirtió LibreOffice, y el largo de su texto en caracteres, que el
   * Orchestrator compara con `docxMaxChars`.
   */
  readonly cleanPackage?: ArrayBuffer;
  readonly docxTextLength?: number;
  /** ADR-243 §10.2: `CleanDocxResult.figureText`. Solo con `sourceFormat: "docx"`. */
  readonly docxFigureText?: boolean;
}

/** ADR-243 §7 y §9. */
export interface AlignDocxInput {
  readonly documentId: string;
  /** Una copia del paquete limpio retenido; se transfiere. */
  readonly cleanPackage: ArrayBuffer;
  /** Una copia del PDF intermedio retenido; se transfiere. */
  readonly intermediatePdf: ArrayBuffer;
  /** Las palabras de cada página del documento, en orden. */
  readonly pages: ReadonlyArray<ReadonlyArray<Word>>;
  readonly drawnImages: ReadonlyArray<DrawnImage>;
}

export interface AlignDocxOutput {
  /** El formato de `core/OOXML.md` §6.5. */
  readonly alignment: ArrayBuffer;
  /** 0 si no hay texto que LibreOffice no dibuja. */
  readonly extraPageCount: number;
  /** Solo las páginas extra; presente si `extraPageCount > 0`. */
  readonly extraPdf?: ArrayBuffer;
  /** El intermedio con las extra al final; presente si `extraPageCount > 0`. */
  readonly mergedPdf?: ArrayBuffer;
}

/** ADR-257: la pantalla «Convertir archivos» (`Convert_Engine.md` §6.8). */
export interface OfficeToPdfInput {
  /** El `fileId` de `Contracts.md` §3.6. */
  readonly documentId: string;
  /** El paquete OOXML en claro, o el archivo en un formato viejo; se transfiere. */
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: OfficeSourceFormat | LegacyOfficeFormat;
  readonly options: OfficePdfOptions;
}

/** De un formato viejo al actual (`Convert_Engine.md` §6.20). */
export interface UpdateOfficeInput {
  readonly documentId: string;
  /** El archivo; se transfiere. */
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: LegacyOfficeFormat;
}

export interface InspectPdfInput {
  /** Discrimina el payload de `pdf-tool`. */
  readonly tool: "inspect";
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
}

export interface InspectPdfOutput {
  readonly pageCount: number;
  readonly signed: boolean;
  readonly encrypted: boolean;
  readonly textlessPages: number; // §6.12
  readonly hiddenTextPages: number; // §6.12
}

export interface MergePdfsInput {
  readonly tool: "merge";
  /** El primero de la lista. */
  readonly documentId: string;
  readonly sources: ReadonlyArray<{ readonly buffer: ArrayBuffer; readonly password?: string }>;
}

/** ADR-258 §9, paso 2 (`Convert_Engine.md` §6.10). */
export type LayoutTarget =
  | { readonly format: "docx" | "pptx" | "md" | "txt" }
  | { readonly format: "xlsx"; readonly sheets: ExcelSheetsMode };

/** ADR-258 §4 (`Convert_Engine.md` §6.19). */
export interface CompareFilesInput {
  /** El original. */
  readonly documentId: string;
  /** Las dos lecturas que usa el Word; las imágenes se transfieren. */
  readonly original: ReadonlyArray<LayoutPage>;
  readonly modified: ReadonlyArray<LayoutPage>;
}

export interface LayoutToFileInput {
  readonly documentId: string;
  /** `Contracts.md` §3.6.1; las imágenes se transfieren. */
  readonly pages: ReadonlyArray<LayoutPage>;
  readonly target: LayoutTarget;
}

export interface LayoutToFileOutput {
  readonly bytes: ArrayBuffer;
  /** Desde 0. Páginas que quedaron como imagen porque no se pudo leer su texto; vacío si no hay. */
  readonly imagePages: ReadonlyArray<number>;
  /** Desde 0. Páginas cuyo texto falta, en los formatos que no llevan imágenes. */
  readonly unreadPages: ReadonlyArray<number>;
}

// ADR-258 §9, paso 3 (`Convert_Engine.md` §6.11)
export type PdfEdit =
  | {
      readonly tool: "arrange";
      readonly pages: ReadonlyArray<{
        readonly source: number;
        readonly pageIndex: number;
        readonly rotation: 0 | 90 | 180 | 270;
      }>;
    }
  | { readonly tool: "split"; readonly split: PdfSplit }
  | { readonly tool: "crop"; readonly boxes: ReadonlyArray<BoundingBox> } // una por página, como se ve
  | { readonly tool: "number"; readonly numbering: PdfNumbering }
  | { readonly tool: "watermark"; readonly watermark: PdfWatermark }
  | { readonly tool: "protect"; readonly password: string; readonly restrict: boolean }
  | { readonly tool: "unprotect" }
  | { readonly tool: "clean"; readonly removeHiddenText: boolean } // §6.13
  | { readonly tool: "text-layer"; readonly pages: ReadonlyArray<PdfTextLayer> } // §6.15
  | { readonly tool: "compress"; readonly level: PdfCompression } // §6.16
  | {
      readonly tool: "pdfa"; // §6.17
      readonly images: ReadonlyArray<PdfTextLayer & { readonly image: EncodedPageImage }>;
    }
  | {
      readonly tool: "fill"; // §6.18
      readonly fields: ReadonlyArray<PdfFieldValue>;
      readonly stamps: ReadonlyArray<PdfStamp>;
    };

export interface PdfTextLayer {
  readonly pageIndex: number;
  /** En el marco de la página como se ve. */
  readonly words: ReadonlyArray<TextLayerWord>;
}

export interface EditPdfInput {
  readonly documentId: string;
  // Una sola, salvo arrange.
  readonly sources: ReadonlyArray<{ readonly buffer: ArrayBuffer; readonly password?: string }>;
  readonly edit: PdfEdit;
}

export interface EditPdfOutput {
  // Una sola, salvo split; unchanged, solo compress.
  readonly parts: ReadonlyArray<{
    readonly pdf: ArrayBuffer;
    readonly overLimit?: true;
    readonly unchanged?: true;
  }>;
}

export interface SplitPointsInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  readonly maxBytes: number;
}

export interface SplitPointsOutput {
  readonly cuts: ReadonlyArray<number>;
}

/** El pedido de `pdf-tool` que lee un PDF; en el mensaje lleva `tool: "extract"`. */
export interface PdfSourceInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
}

export interface ExtractImagesOutput {
  readonly images: ReadonlyArray<EncodedPageImage>; // en orden de aparición, sin repetir
  readonly complete: boolean; // false: alguna no se puede sacar tal cual (§6.13)
}

export interface RepairPdfOutput {
  readonly pdf: ArrayBuffer;
  readonly pages: number;
}

export interface PdfaCheckOutput {
  readonly imagePages: ReadonlyArray<number>; // las que tienen que pasar a imagen (§6.17)
}

/** Comparte el trabajo `recode-image` y se reconoce por `sourceFormat` (§6.11). */
export interface RecodeFileInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: ImageSourceFormat;
  readonly format: "png" | "jpeg" | "webp";
}

export interface RecodedImage {
  readonly bytes: ArrayBuffer;
  readonly format: RecodeFileInput["format"];
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface RecodeImageInput {
  readonly documentId: string;
  readonly image: EncodedPageImage;
}
