/**
 * Convert Engine (`core/Convert_Engine.md`, ADR-239): convierte un archivo que
 * no es PDF en un PDF intermedio para que el resto del pipeline lo lea como
 * cualquier PDF. Esta versión convierte imágenes sueltas (PNG, JPEG, WebP, GIF,
 * BMP, TIFF y AVIF): una página por imagen, o por página de un TIFF.
 *
 * Patrón de ADR-055: el worker corre el motor completo (`worker/entry.ts`) y el
 * façade decodifica su resultado host-side (`decodeConvertOutput`). Los eventos
 * salen por `ctx.bus`; el motor nunca se suscribe a nada (§8).
 */

import {
  CancelledError,
  EngineDisposedError,
  EngineError,
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EventChannel,
  InvalidInputError,
  type EngineContext,
  type IEngine,
} from "@anonly/shared";
import type { PDFDocument } from "@cantoo/pdf-lib";

import {
  ConvertTimeoutError,
  ImageDecodeFailedError,
  ImageTooLargeError,
} from "./convert.errors.js";
import type { ConvertImageInput, ConvertOutput, ImageSourceFormat } from "./convert.types.js";
import { decodeNative, probeNative } from "./decode-native.js";
import { isArrayBuffer } from "./decode-output.js";
import { readImageHeaders, type ImageHeader } from "./image-headers.js";
import { computePageSize, orientedDpi } from "./page-size.js";
import { appendJpegPage, appendRasterPage, createIntermediatePdf, savePdf } from "./pdf-builder.js";
import { rgbaToRaster, type Raster } from "./pixels.js";
import { decodeTiffPage, readTiffIfds, type TiffIfd } from "./tiff.js";

const IMAGE_FORMATS: ReadonlySet<string> = new Set<ImageSourceFormat>([
  "png",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "tiff",
  "avif",
]);

function isImageSourceFormat(value: unknown): value is ImageSourceFormat {
  return typeof value === "string" && IMAGE_FORMATS.has(value);
}

/** El lugar de una página de TIFF en la cadena principal de IFD; `-1` si la cabecera no es de un TIFF. */
function ifdIndexOf(header: ImageHeader): number {
  return "ifdIndex" in header && typeof header.ifdIndex === "number" ? header.ifdIndex : -1;
}

function describeFailure(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Cede el turno al bucle de eventos entre páginas: sin esto, un TIFF de muchas
 * páginas, todo en microtareas, no dejaría correr un `CANCEL` hasta el final.
 */
function yieldToEventLoop(pending: Set<PendingYield>): Promise<void> {
  return new Promise<void>((resolve) => {
    const entry: PendingYield = {
      handle: setTimeout(() => {
        pending.delete(entry);
        resolve();
      }, 0),
      resolve,
    };
    pending.add(entry);
  });
}

/** Un turno cedido todavía no cumplido: `dispose()` limpia su handle y lo libera. */
interface PendingYield {
  readonly handle: ReturnType<typeof setTimeout>;
  readonly resolve: () => void;
}

/**
 * Corre el trabajo de una página contra su plazo (`timeouts["convert-image"]`,
 * por página) y contra la cancelación. El trabajo en vuelo no se puede
 * interrumpir (`createImageBitmap`, `utif2`): su resultado, si llega tarde, se
 * descarta. El trabajo síncrono (decodificar un TIFF, comprimir) no deja correr el
 * timer, así que el plazo se vuelve a medir contra el reloj cuando la página
 * termina: si pasó, la página falla con `CONVERT_TIMEOUT` aunque haya resuelto.
 */
function guardPage<T>(
  run: () => Promise<T>,
  documentId: string,
  pageIndex: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const startedAt = Date.now();
    const overdue = (): boolean => timeoutMs > 0 && Date.now() - startedAt > timeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      cleanup();
      reject(new CancelledError(documentId));
    };
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        cleanup();
        reject(new ConvertTimeoutError(pageIndex, timeoutMs));
      }, timeoutMs);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    let work: Promise<T>;
    try {
      work = run();
    } catch (err: unknown) {
      work = Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    work.then(
      (value) => {
        cleanup();
        if (overdue()) reject(new ConvertTimeoutError(pageIndex, timeoutMs));
        else resolve(value);
      },
      (err: unknown) => {
        cleanup();
        if (overdue()) reject(new ConvertTimeoutError(pageIndex, timeoutMs));
        else reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

interface PageSource {
  readonly buffer: ArrayBuffer;
  readonly format: ImageSourceFormat;
  readonly header: ImageHeader;
  readonly pageIndex: number;
  readonly ifd?: TiffIfd;
}

export class ConvertEngine implements IEngine {
  readonly id = EngineId.Convert;

  private initialized = false;
  private disposed = false;
  private readonly pendingYields = new Set<PendingYield>();

  init(ctx: EngineContext): Promise<void> {
    // §8: sin suscripciones. El Orchestrator invoca el motor directamente.
    this.initialized = true;
    this.disposed = false;
    ctx.logger.info("Convert Engine initialized");
    return Promise.resolve();
  }

  async convertImage(input: ConvertImageInput, ctx: EngineContext): Promise<ConvertOutput> {
    this.assertUsable();
    this.validateInput(input);
    const { documentId, buffer, sourceFormat } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);

    // §9: se lee la cabecera de TODAS las páginas y se aplica el tope antes de
    // decodificar nada, la primera incluida.
    const headers = this.readHeaders(buffer, sourceFormat, ctx);
    this.assertWithinCap(headers, ctx);
    const ifds = sourceFormat === "tiff" ? this.readIfds(buffer, headers) : undefined;

    const pdf = await createIntermediatePdf();
    const timeoutMs = ctx.config.workerPool.timeouts["convert-image"];
    const pageCount = headers.length;
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
      const header = headers[pageIndex];
      if (header === undefined) continue;
      const ifd = ifds?.[pageIndex];
      const source: PageSource = {
        buffer,
        format: sourceFormat,
        header,
        pageIndex,
        ...(ifd !== undefined ? { ifd } : {}),
      };
      // Una sola página decodificada vive a la vez (§12): se decodifica, se
      // comprime, se agrega al PDF y se sueltan sus píxeles antes de la siguiente.
      await guardPage(
        () => this.convertPage(pdf, source),
        documentId,
        pageIndex,
        timeoutMs,
        ctx.abortSignal,
      );
      if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
      ctx.bus.emit(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, {
        documentId,
        pageIndex,
        pageCount,
      });
      await yieldToEventLoop(this.pendingYields);
      if (this.disposed) throw new CancelledError(documentId);
    }
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    return { pdf: await savePdf(pdf), pageCount };
  }

  dispose(): Promise<void> {
    this.disposed = true;
    this.initialized = false;
    for (const entry of this.pendingYields) {
      clearTimeout(entry.handle);
      entry.resolve();
    }
    this.pendingYields.clear();
    return Promise.resolve();
  }

  // ─── Entradas (§9) ───

  private assertUsable(): void {
    if (this.disposed) throw new EngineDisposedError(EngineId.Convert);
    if (!this.initialized) throw new EngineNotInitializedError(EngineId.Convert);
  }

  private validateInput(input: ConvertImageInput): void {
    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Convert });
    }
    if (typeof input.documentId !== "string" || input.documentId.length === 0) {
      throw new InvalidInputError("documentId vacío.", { engineId: EngineId.Convert });
    }
    if (!isArrayBuffer(input.buffer) || input.buffer.byteLength === 0) {
      throw new InvalidInputError("buffer vacío.", { documentId: input.documentId });
    }
    if (!isImageSourceFormat(input.sourceFormat)) {
      throw new InvalidInputError("sourceFormat no es un formato de imagen.", {
        documentId: input.documentId,
      });
    }
  }

  private readHeaders(
    buffer: ArrayBuffer,
    format: ImageSourceFormat,
    ctx: EngineContext,
  ): ReadonlyArray<ImageHeader> {
    // Una cabecera inválida, o que no coincide con el `sourceFormat` (caso 13):
    // `pageIndex: 0`.
    const headers = readImageHeaders(new Uint8Array(buffer), format, ctx.config.pdf.maxPageCount);
    if (headers === null) {
      throw new ImageDecodeFailedError(0, "la cabecera no es válida o no coincide con el formato");
    }
    return headers;
  }

  /** El tope, medido en la cabecera y antes de decodificar (ADR-239 §3). */
  private assertWithinCap(headers: ReadonlyArray<ImageHeader>, ctx: EngineContext): void {
    if (headers.length > ctx.config.pdf.maxPageCount) {
      throw new ImageTooLargeError({ reason: "pages", pageCount: headers.length });
    }
    const { maxImagePixels, maxImageSide } = ctx.config.convert;
    headers.forEach((header, pageIndex) => {
      const { width, height } = header;
      if (width * height > maxImagePixels) {
        throw new ImageTooLargeError({ reason: "pixels", width, height, pageIndex });
      }
      if (width > maxImageSide || height > maxImageSide) {
        throw new ImageTooLargeError({ reason: "side", width, height, pageIndex });
      }
    });
  }

  /** Los IFD que lee `utif2`, uno por página: se ubican por su lugar en la cadena principal. */
  private readIfds(
    buffer: ArrayBuffer,
    headers: ReadonlyArray<ImageHeader>,
  ): ReadonlyArray<TiffIfd> {
    let all: ReadonlyArray<TiffIfd>;
    try {
      all = readTiffIfds(buffer);
    } catch (err: unknown) {
      throw new ImageDecodeFailedError(0, describeFailure(err));
    }
    return headers.map((header, pageIndex) => {
      const ifd = all[ifdIndexOf(header)];
      if (ifd === undefined) {
        throw new ImageDecodeFailedError(pageIndex, "el TIFF no se pudo leer");
      }
      return ifd;
    });
  }

  // ─── Una página (§10) ───

  private async convertPage(pdf: PDFDocument, source: PageSource): Promise<void> {
    const { buffer, format, header, pageIndex, ifd } = source;
    const { dpiX, dpiY } = orientedDpi(header);
    try {
      if (format === "tiff") {
        if (ifd === undefined) throw new Error("falta el IFD de la página");
        // La orientación del TIFF la aplica el motor; sus resoluciones
        // intercambian ejes con una orientación de 90°.
        const raster = decodeTiffPage(buffer, ifd, header.orientation);
        appendRasterPage(pdf, raster, computePageSize(raster.width, raster.height, dpiX, dpiY));
        return;
      }
      if (format === "jpeg" && (header.orientation ?? 1) === 1) {
        // Decodificarlo antes es lo que descarta el JPEG aritmético, que
        // `embedJpg` acepta y después nadie lee (§13 caso 5).
        const probe = await probeNative(buffer, "jpeg");
        const size = computePageSize(probe.width, probe.height, dpiX, dpiY);
        await appendJpegPage(pdf, new Uint8Array(buffer), size);
        return;
      }
      const raster = await this.decodeToRaster(buffer, format);
      appendRasterPage(pdf, raster, computePageSize(raster.width, raster.height, dpiX, dpiY));
    } catch (err: unknown) {
      if (err instanceof EngineError) throw err;
      throw new ImageDecodeFailedError(pageIndex, describeFailure(err));
    }
  }

  /** Decodifica con Chromium y deja solo el raster: los píxeles RGBA se sueltan al volver. */
  private async decodeToRaster(
    buffer: ArrayBuffer,
    format: Exclude<ImageSourceFormat, "tiff">,
  ): Promise<Raster> {
    const decoded = await decodeNative(buffer, format);
    const { width, height, rgba } = decoded;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      rgba.length !== width * height * 4
    ) {
      throw new Error("la decodificación devolvió píxeles inconsistentes");
    }
    return rgbaToRaster(rgba, width, height);
  }
}
