import { EngineError, EngineErrorCode, EngineId } from "@anonly/shared";

/**
 * `details` de `IMAGE_TOO_LARGE` (ADR-239 §6, `Convert_Engine.md` §11).
 * Nunca lleva contenido de la imagen: solo medidas.
 */
export interface ImageTooLargeDetails {
  readonly reason: "pixels" | "side" | "pages";
  readonly width?: number;
  readonly height?: number;
  readonly pageIndex?: number;
  readonly pageCount?: number;
}

/** La imagen, o una página de un TIFF, pasa el tope de §9 (se mide en la cabecera, sin decodificar). */
export class ImageTooLargeError extends EngineError {
  readonly code = EngineErrorCode.IMAGE_TOO_LARGE;
  readonly engineId = EngineId.Convert;

  constructor(details: ImageTooLargeDetails) {
    super("La imagen es demasiado grande para abrirla.", false, { ...details });
  }
}

/**
 * La cabecera no es válida o no coincide con `sourceFormat`; `createImageBitmap`
 * o `utif2` fallan; un JPEG aritmético; un TIFF que `utif2` no lee.
 * `details` es solo `{ pageIndex }` (ADR-239 §6): la causa va en el mensaje.
 */
export class ImageDecodeFailedError extends EngineError {
  readonly code = EngineErrorCode.IMAGE_DECODE_FAILED;
  readonly engineId = EngineId.Convert;

  constructor(pageIndex: number, cause: string) {
    super(`No se pudo decodificar la imagen: ${cause}.`, false, { pageIndex });
  }
}

/**
 * Un trabajo pasa su plazo (`Convert_Engine.md` §11).
 *
 * - Una imagen: `workerPool.timeouts["convert-image"]`, **por página**, con
 *   `details: { pageIndex }` (ADR-239 §6).
 * - Un Office: `timeouts["convert-office"]`, `["decrypt-office"]` o
 *   `["office-to-pdf"]`, **por documento**, con `details: {}` (ADR-240 §8).
 * - Un PDF de «Convertir archivos»: `timeouts["pdf-tool"]` o
 *   `["layout-to-file"]`, por archivo, con `details: {}` (ADR-257).
 */
export class ConvertTimeoutError extends EngineError {
  readonly code = EngineErrorCode.CONVERT_TIMEOUT;
  readonly engineId = EngineId.Convert;

  constructor(pageIndex: number | undefined, timeoutMs: number) {
    super(
      pageIndex === undefined
        ? `La conversión pasó el plazo de ${timeoutMs} ms.`
        : `La conversión de la página ${pageIndex} pasó el plazo de ${timeoutMs} ms.`,
      false,
      pageIndex === undefined ? {} : { pageIndex },
    );
  }
}

/**
 * Las fases de `OFFICE_CONVERT_FAILED.details.phase` que esta implementación
 * produce (ADR-240 §8, ADR-242 §4 y ADR-243 §7).
 */
export type OfficeConvertPhase = "decrypt" | "clean" | "load" | "preprocess" | "export" | "align";

/**
 * Un Office no se pudo abrir o convertir (ADR-240 §8, ADR-242 §4). `details` es
 * solo `{ phase }`: la causa va en el mensaje y nunca lleva contenido del
 * documento ni la contraseña.
 */
export class OfficeConvertFailedError extends EngineError {
  readonly code = EngineErrorCode.OFFICE_CONVERT_FAILED;
  readonly engineId = EngineId.Convert;

  constructor(phase: OfficeConvertPhase, cause: string) {
    super(`No se pudo abrir el archivo de Office (${phase}): ${cause}.`, false, { phase });
  }
}

/**
 * Un Office cifrado necesita contraseña, o la que llegó no es la correcta
 * (ADR-242 §3). No la reintenta el pool (ADR-049 §4): `retryable: false`.
 */
export class OfficePasswordRequiredError extends EngineError {
  readonly code = EngineErrorCode.OFFICE_PASSWORD_REQUIRED;
  readonly engineId = EngineId.Convert;

  constructor(incorrect: boolean) {
    super(
      incorrect
        ? "La contraseña del documento de Office no es correcta."
        : "El documento de Office está protegido con contraseña.",
      false,
      { incorrect },
    );
  }
}

/** La herramienta de PDF que falló (`Convert_Engine.md` §6.9). */
export type PdfTool =
  | "inspect"
  | "merge"
  | "word"
  | "excel"
  | "markdown"
  | "text"
  | "arrange"
  | "split"
  | "crop"
  | "number"
  | "watermark"
  | "protect"
  | "unprotect"
  | "images"
  | "powerpoint"
  | "compare"
  | "clean"
  | "extract"
  | "searchable"
  | "compress"
  | "pdfa"
  | "repair"
  | "fields"
  | "fill";
export type PdfToolFailureReason =
  "open" | "pages" | "write" | "no-tables" | "no-text" | "no-images" | "font";

/**
 * Un PDF no se pudo abrir, pasa `pdf.maxPageCount` o no se pudo armar el archivo
 * nuevo (ADR-257), al pasarlo a otro formato no tiene tablas o texto, o la marca
 * de agua lleva una letra que no se puede escribir (`font`). El
 * mensaje no lleva la causa de la librería: no lleva contenido.
 */
export class PdfToolFailedError extends EngineError {
  readonly code = EngineErrorCode.PDF_TOOL_FAILED;
  readonly engineId = EngineId.Convert;

  constructor(tool: PdfTool, reason: PdfToolFailureReason) {
    super(`No se pudo trabajar con el PDF (${tool}: ${reason}).`, false, { tool, reason });
  }
}

/**
 * Falta la contraseña de un PDF, o no sirve. Mismo código que el del PDF Engine,
 * sin su evento (`Convert_Engine.md` §11): se discrimina por `code`.
 */
export class PdfToolPasswordRequiredError extends EngineError {
  readonly code = EngineErrorCode.PDF_PASSWORD_REQUIRED;
  readonly engineId = EngineId.Convert;

  constructor(incorrect: boolean) {
    super(
      incorrect ? "La contraseña del PDF no es correcta." : "El PDF pide una contraseña.",
      false,
      { incorrect },
    );
  }
}
