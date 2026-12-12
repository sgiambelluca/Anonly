/**
 * Tipos públicos del Convert Engine (`core/Convert_Engine.md` §6).
 */

/** Los siete formatos de imagen que entran (ADR-239). */
export type ImageSourceFormat = "png" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "avif";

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
