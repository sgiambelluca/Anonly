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
}

/**
 * Hoy es el mismo `ConvertOutput` de ADR-239. ADR-243 le suma, solo con un
 * Word, `cleanPackage`, `docxTextLength` y `docxFigureText`.
 */
export type ConvertOfficeOutput = ConvertOutput;
