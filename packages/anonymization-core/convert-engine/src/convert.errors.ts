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

/** Una página tarda más que `workerPool.timeouts["convert-image"]` (plazo por página, ADR-239 §6). */
export class ConvertTimeoutError extends EngineError {
  readonly code = EngineErrorCode.CONVERT_TIMEOUT;
  readonly engineId = EngineId.Convert;

  constructor(pageIndex: number, timeoutMs: number) {
    super(`La conversión de la página ${pageIndex} pasó el plazo de ${timeoutMs} ms.`, false, {
      pageIndex,
    });
  }
}
