/**
 * Convert Engine (`core/Convert_Engine.md`, ADR-239): convierte un archivo que
 * no es PDF en un PDF intermedio para que el resto del pipeline lo lea como
 * cualquier PDF. Convierte imágenes sueltas (PNG, JPEG, WebP, GIF, BMP, TIFF y
 * AVIF: una página por imagen, o por página de un TIFF), y Word, Excel y
 * PowerPoint con un LibreOffice compilado a WebAssembly (ADR-240), que corre en
 * un Worker clásico anidado. Descifra un Office con contraseña antes de
 * convertir (ADR-242).
 *
 * Patrón de ADR-055: el worker corre el motor completo (`worker/entry.ts`) y el
 * façade decodifica su resultado host-side (`decodeConvertOutput`). Los eventos
 * salen por `ctx.bus`; el motor nunca se suscribe a nada (§8).
 */

import {
  alignDocx as alignCleanPackage,
  buildDocxFromPages,
  buildMarkdownFromPages,
  buildPptxFromPages,
  buildTextFromPages,
  buildUnseenDocx,
  buildXlsxFromPages,
  cleanDocx,
  encodeAlignment,
  listMediaParts,
  matchImages,
} from "@anonly/ooxml";
import {
  CancelledError,
  EngineDisposedError,
  EngineError,
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EventChannel,
  InvalidInputError,
  UnsupportedFormatError,
  type EngineContext,
  type EncodedPageImage,
  type FileDifference,
  type IEngine,
  type ImagePdfOptions,
  type LayoutPage,
  type LegacyOfficeFormat,
  type OfficePdfOptions,
  type PdfForm,
} from "@anonly/shared";
import { PDFDocument } from "@cantoo/pdf-lib";

import { compareDocuments } from "./compare.js";
import {
  ConvertTimeoutError,
  ImageDecodeFailedError,
  ImageTooLargeError,
  OfficeConvertFailedError,
  OfficePasswordRequiredError,
  PdfToolFailedError,
  type PdfToolFailureReason,
} from "./convert.errors.js";
import type {
  AlignDocxInput,
  AlignDocxOutput,
  CompareFilesInput,
  ConvertImageInput,
  ConvertOfficeInput,
  ConvertOfficeOutput,
  ConvertOutput,
  DecryptOfficeInput,
  DecryptOfficeOutput,
  EditPdfInput,
  EditPdfOutput,
  ExtractImagesOutput,
  ImageSourceFormat,
  InspectPdfInput,
  InspectPdfOutput,
  LayoutTarget,
  LayoutToFileInput,
  LayoutToFileOutput,
  MergePdfsInput,
  OfficeSourceFormat,
  OfficeToPdfInput,
  PdfaCheckOutput,
  PdfSourceInput,
  RecodedImage,
  RecodeFileInput,
  RecodeImageInput,
  RepairPdfOutput,
  SplitPointsInput,
  SplitPointsOutput,
  UpdateOfficeInput,
} from "./convert.types.js";
import { decodeNative, probeNative, thumbnailNative } from "./decode-native.js";
import { isArrayBuffer } from "./decode-output.js";
import { readImageHeaders, type ImageHeader } from "./image-headers.js";
import {
  decryptPackage,
  OfficeCryptoError,
  parseEncryptionInfo,
  type EncryptionKind,
} from "./office-crypto.js";
import {
  OFFICE_KIND_BY_FORMAT,
  OfficeHostFailure,
  type OfficeDocumentKind,
  type OfficeInputFormat,
} from "./office-host/protocol.js";
import { createOfficeHost, type OfficeHost } from "./office-host-port.js";
import { isOle, readOle } from "./ole.js";
import {
  computePageSize,
  orientedDpi,
  placeImage,
  type PageSize,
  type Placement,
} from "./page-size.js";
import { checkPdfaPages } from "./pdf-a.js";
import { appendJpegPage, appendRasterPage, createIntermediatePdf, savePdf } from "./pdf-builder.js";
import { cleanIntermediatePdf } from "./pdf-clean.js";
import { countTextPages, type TextPageCounts } from "./pdf-content.js";
import { runPdfEdit, runSplitPoints, type EditLimits } from "./pdf-edit.js";
import { extractDocumentImages } from "./pdf-extract.js";
import { appendDocument, readForm } from "./pdf-fill.js";
import { appendPdfPages, countPdfPages } from "./pdf-merge.js";
import { repairDocument } from "./pdf-repair.js";
import { hasSignature, openPdf } from "./pdf-tools.js";
import { rgbaToRaster, type Raster } from "./pixels.js";
import {
  createNativeRecoder,
  recodeImageBytes,
  recodeRaster,
  recodeToJpeg,
} from "./recode-native.js";
import { withLightDrawings, withScanPictures } from "./scan-pictures.js";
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

const OFFICE_FORMATS: ReadonlySet<string> = new Set<OfficeSourceFormat>(["docx", "xlsx", "pptx"]);

function isOfficeSourceFormat(value: unknown): value is OfficeSourceFormat {
  return typeof value === "string" && OFFICE_FORMATS.has(value);
}

const LEGACY_FORMATS: ReadonlySet<string> = new Set<LegacyOfficeFormat>([
  "doc",
  "xls",
  "ppt",
  "odt",
  "ods",
  "odp",
]);

function isLegacyOfficeFormat(value: unknown): value is LegacyOfficeFormat {
  return typeof value === "string" && LEGACY_FORMATS.has(value);
}

/** La parte que tiene que traer el paquete que sale de cada aplicación (§6.20). */
const MAIN_PART: Readonly<Record<OfficeDocumentKind, string>> = {
  writer: "word/document.xml",
  calc: "xl/workbook.xml",
  impress: "ppt/presentation.xml",
};

/** Un ZIP con esa entrada en su directorio central. No descomprime nada. */
function isPackageWith(bytes: ArrayBuffer, part: string): boolean {
  const view = new DataView(bytes);
  if (bytes.byteLength < 22 || view.getUint32(0, true) !== 0x04034b50) return false;
  const lowest = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let end = bytes.byteLength - 22;
  while (end >= lowest && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < lowest) return false;
  const decoder = new TextDecoder();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i -= 1) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) return false;
    const nameLength = view.getUint16(at + 28, true);
    if (at + 46 + nameLength > end) return false;
    if (decoder.decode(new Uint8Array(bytes, at + 46, nameLength)) === part) return true;
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return false;
}

/** El `details.tool` de `PDF_TOOL_FAILED` de cada formato de `layoutToFile` (§6.10). */
const LAYOUT_TOOLS = {
  docx: "word",
  pptx: "powerpoint",
  xlsx: "excel",
  md: "markdown",
  txt: "text",
} as const;

/** Los formatos que llevan imágenes: una hoja que no se pudo leer sale como foto. */
const carriesImages = (format: LayoutTarget["format"]): boolean =>
  format === "docx" || format === "pptx";

/** Llama al escritor de `@anonly/ooxml` que corresponde (`Convert_Engine.md` §6.10). */
async function writeLayout(
  { pages, target }: LayoutToFileInput,
  onPage: () => Promise<void>,
): Promise<LayoutToFileOutput> {
  const failed = (reason: PdfToolFailureReason): PdfToolFailedError =>
    new PdfToolFailedError(LAYOUT_TOOLS[target.format], reason);
  try {
    const complete = await preparePages(pages, target, onPage);
    const unread = complete.filter((page) => page.unread).map(({ layout }) => layout.pageIndex);
    const drawsImages = carriesImages(target.format);
    return {
      bytes: await writeTarget(complete, target, failed),
      imagePages: drawsImages ? unread : [],
      unreadPages: drawsImages ? [] : unread,
    };
  } catch (err: unknown) {
    if (err instanceof PdfToolFailedError || err instanceof CancelledError) throw err;
    throw failed("write");
  }
}

/** Las páginas con lo que se saca de la foto de una hoja escaneada (§6.10). */
async function preparePages(
  pages: LayoutToFileInput["pages"],
  target: LayoutTarget,
  onPage: () => Promise<void>,
): Promise<ReadonlyArray<LayoutPage>> {
  // De a una: la foto de una hoja abierta ocupa decenas de megas.
  const complete: LayoutPage[] = [];
  const images = carriesImages(target.format);
  for (const page of pages) {
    const read = await withScanPictures(page, { images });
    complete.push(images ? await withLightDrawings(read) : read);
    await onPage();
  }
  return complete;
}

async function writeTarget(
  complete: ReadonlyArray<LayoutPage>,
  target: LayoutTarget,
  failed: (reason: PdfToolFailureReason) => PdfToolFailedError,
): Promise<ArrayBuffer> {
  if (target.format === "docx") return buildDocxFromPages(complete);
  if (target.format === "pptx") return buildPptxFromPages(complete);
  if (target.format === "xlsx") {
    const { bytes, tableCount } = await buildXlsxFromPages(complete, target.sheets);
    if (tableCount === 0) throw failed("no-tables");
    return bytes;
  }
  const text =
    target.format === "md" ? buildMarkdownFromPages(complete) : buildTextFromPages(complete);
  if (text.length === 0) throw failed("no-text");
  // El `.txt` lleva BOM: sin él, el Bloc de notas y Excel pueden leer mal las tildes.
  return toArrayBuffer(new TextEncoder().encode(target.format === "txt" ? `\uFEFF${text}` : text));
}

/** Prefijo de los archivos de LibreOffice cuando el host no inyecta `officeAssetsBase` (Contracts.md §6). */
const DEFAULT_OFFICE_ASSETS_BASE = "/lowa/";

/** El largo máximo del mensaje de una falla del host que viaja en el error. */
function causeOf(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 240);
}

/** El lugar de una página de TIFF en la cadena principal de IFD; `-1` si la cabecera no es de un TIFF. */
function ifdIndexOf(header: ImageHeader): number {
  return "ifdIndex" in header && typeof header.ifdIndex === "number" ? header.ifdIndex : -1;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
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
 *
 * Con `advance`, el trabajo de un archivo entero renueva su plazo cada vez que
 * termina una parte (ADR-263): se corta el que se quedó quieto, no el largo.
 */
function guardPage<T>(
  run: (advance: () => void, abandoned: () => boolean) => Promise<T>,
  documentId: string,
  pageIndex: number | undefined,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let startedAt = Date.now();
    let settled = false;
    const overdue = (): boolean => timeoutMs > 0 && Date.now() - startedAt > timeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      cleanup();
      reject(new CancelledError(documentId));
    };
    const cleanup = (): void => {
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const arm = (): void => {
      if (timeoutMs <= 0) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        cleanup();
        reject(new ConvertTimeoutError(pageIndex, timeoutMs));
      }, timeoutMs);
    };
    // Una parte que sola pasó el plazo no lo renueva: el timer vence en el próximo turno.
    const advance = (): void => {
      if (settled || overdue()) return;
      startedAt = Date.now();
      arm();
    };
    arm();
    signal.addEventListener("abort", onAbort, { once: true });
    let work: Promise<T>;
    try {
      // `settled`: ya se rechazó (cancelación o plazo) y lo que siga no puede abrir nada.
      work = run(advance, () => settled);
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

function isImagePdfOptions(value: ImagePdfOptions): boolean {
  return (
    (value.page === "image" || value.page === "a4") &&
    ["auto", "portrait", "landscape"].includes(value.orientation) &&
    [0, 18, 36].includes(value.margin)
  );
}

interface PageSource {
  readonly buffer: ArrayBuffer;
  readonly format: ImageSourceFormat;
  readonly header: ImageHeader;
  readonly pageIndex: number;
  readonly ifd?: TiffIfd;
  readonly page?: ImagePdfOptions;
}

export class ConvertEngine implements IEngine {
  readonly id = EngineId.Convert;

  private initialized = false;
  private disposed = false;
  private readonly pendingYields = new Set<PendingYield>();
  /** El conversor anidado: se crea con el primer `convert-office` y se cierra al terminar (§6.4). */
  private officeHost: OfficeHost | undefined;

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
        ...(input.page !== undefined ? { page: input.page } : {}),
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

  /**
   * ADR-242 §1 (`Convert_Engine.md` §6.5): devuelve el paquete OOXML en claro, o
   * pide la contraseña. **No carga el conversor.** La contraseña vive solo en la
   * pila de esta llamada: no se retiene, no se loguea y ningún error la lleva.
   */
  async decryptOffice(input: DecryptOfficeInput, ctx: EngineContext): Promise<DecryptOfficeOutput> {
    this.assertUsable();
    this.validateDecryptInput(input);
    const { documentId } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    return guardPage(
      () => this.runDecrypt(input, ctx),
      documentId,
      undefined,
      ctx.config.workerPool.timeouts["decrypt-office"],
      ctx.abortSignal,
    );
  }

  /**
   * ADR-240 §3 a §5 (`Convert_Engine.md` §6.6): LibreOffice abre el paquete,
   * lo preprocesa y lo exporta, y el motor limpia el PDF intermedio. El
   * conversor se carga con este trabajo y se cierra al terminar, con éxito o con
   * error (§6.4): el Orchestrator termina también el pool. Con `keepOfficeOpen`
   * (ADR-260 §7) queda abierto si termina bien.
   */
  async convertOffice(input: ConvertOfficeInput, ctx: EngineContext): Promise<ConvertOfficeOutput> {
    this.assertUsable();
    this.validateOfficeInput(input);
    const { documentId } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    // Un Word por debajo de `docxCloseWorkerChars` deja el conversor vivo para
    // `align-docx` (ADR-243 §3, §6.4), y con `keepOfficeOpen` queda para el Word
    // siguiente (ADR-260 §7); todo lo demás lo cierra al terminar.
    let keepOpen = false;
    try {
      const output = await guardPage(
        (_, abandoned) => this.runConvertOffice(input, ctx, abandoned),
        documentId,
        undefined,
        ctx.config.workerPool.timeouts["convert-office"],
        ctx.abortSignal,
      );
      keepOpen =
        input.keepOfficeOpen === true ||
        (output.cleanPackage !== undefined &&
          (output.docxTextLength ?? 0) < ctx.config.convert.docxCloseWorkerChars);
      return output;
    } finally {
      if (!keepOpen) this.closeOfficeHost();
    }
  }

  /**
   * ADR-243 §3, §4 y §9 (`Convert_Engine.md` §6.7): alinea el texto del paquete
   * limpio con el de las páginas, ubica las imágenes, y arma y convierte las
   * páginas del texto que LibreOffice no dibuja. Corre después de que el PDF
   * Engine leyó las páginas del intermedio. Al terminar cierra el conversor.
   */
  async alignDocx(input: AlignDocxInput, ctx: EngineContext): Promise<AlignDocxOutput> {
    this.assertUsable();
    this.validateAlignInput(input);
    const { documentId } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    try {
      return await guardPage(
        (_, abandoned) => this.runAlignDocx(input, ctx, abandoned),
        documentId,
        undefined,
        ctx.config.workerPool.timeouts["align-docx"],
        ctx.abortSignal,
      );
    } finally {
      this.closeOfficeHost();
    }
  }

  /**
   * ADR-257 §2 (`Convert_Engine.md` §6.8): el camino fiel. LibreOffice convierte
   * el paquete original, sin `cleanDocx`, sin preproceso y sin limpiar el PDF.
   * El conversor queda abierto para el archivo siguiente; tras una falla o una
   * cancelación se cierra.
   */
  async officeToPdf(input: OfficeToPdfInput, ctx: EngineContext): Promise<ConvertOutput> {
    this.assertUsable();
    this.validateFaithfulInput(input);
    const { documentId } = input;
    if (typeof input.options !== "object" || input.options === null) {
      throw new InvalidInputError("options vacío.", { documentId });
    }
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    try {
      return await guardPage(
        (_, abandoned) => this.runOfficeToPdf(input, ctx, abandoned),
        documentId,
        undefined,
        ctx.config.workerPool.timeouts["office-to-pdf"],
        ctx.abortSignal,
      );
    } catch (err: unknown) {
      this.closeOfficeHost();
      throw err;
    }
  }

  /**
   * `Convert_Engine.md` §6.20: un formato viejo al actual, por el mismo camino
   * que `officeToPdf`, con el conversor abierto entre un archivo y el siguiente.
   */
  async updateOffice(input: UpdateOfficeInput, ctx: EngineContext): Promise<LayoutToFileOutput> {
    this.assertUsable();
    this.validateBase(input);
    const { documentId, sourceFormat } = input;
    if (!isLegacyOfficeFormat(sourceFormat)) {
      throw new InvalidInputError("sourceFormat no es un formato viejo de Office.", {
        documentId,
      });
    }
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    try {
      return await guardPage(
        async (_, abandoned) => {
          let bytes: ArrayBuffer;
          try {
            bytes = await this.convertWithHost(input.buffer, sourceFormat, ctx, abandoned, {
              exportAs: "ooxml",
            });
          } catch (err: unknown) {
            if (err instanceof OfficeHostFailure)
              throw new OfficeConvertFailedError(err.phase, err.message);
            throw err;
          }
          if (!isPackageWith(bytes, MAIN_PART[OFFICE_KIND_BY_FORMAT[sourceFormat]])) {
            throw new OfficeConvertFailedError("export", "el archivo no tiene su parte principal");
          }
          return { bytes, imagePages: [], unreadPages: [] };
        },
        documentId,
        undefined,
        ctx.config.workerPool.timeouts["office-to-pdf"],
        ctx.abortSignal,
      );
    } catch (err: unknown) {
      this.closeOfficeHost();
      throw err;
    }
  }

  /** ADR-257 (`Convert_Engine.md` §6.9): páginas, cifrado y firma. No cambia nada. */
  async inspectPdf(input: InspectPdfInput, ctx: EngineContext): Promise<InspectPdfOutput> {
    this.assertUsable();
    this.validatePdfSource(input, input?.documentId);
    const { documentId, password } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    return guardPage(
      async () => {
        const { doc, encrypted } = await openPdf(new Uint8Array(input.buffer), password, "inspect");
        let pageCount: number;
        let signed: boolean;
        try {
          pageCount = doc.getPageCount();
          signed = hasSignature(doc);
        } catch {
          throw new PdfToolFailedError("inspect", "open");
        }
        if (pageCount > ctx.config.pdf.maxPageCount) {
          throw new PdfToolFailedError("inspect", "pages");
        }
        let counts: TextPageCounts;
        try {
          counts = await countTextPages(doc, async () => {
            await yieldToEventLoop(this.pendingYields);
            if (this.disposed || ctx.abortSignal.aborted) throw new CancelledError(documentId);
          });
        } catch (err: unknown) {
          if (err instanceof CancelledError) throw err;
          throw new PdfToolFailedError("inspect", "open");
        }
        return { pageCount, signed, encrypted, ...counts };
      },
      documentId,
      undefined,
      ctx.config.workerPool.timeouts["pdf-tool"],
      ctx.abortSignal,
    );
  }

  /**
   * ADR-257 (`Convert_Engine.md` §6.9): un PDF nuevo con las páginas de cada
   * fuente, en orden y sin contraseña. El plazo es por archivo.
   */
  async mergePdfs(input: MergePdfsInput, ctx: EngineContext): Promise<ConvertOutput> {
    this.assertUsable();
    if (input == null || input.sources == null || input.sources.length === 0) {
      throw new InvalidInputError("merge sin fuentes.", { engineId: EngineId.Convert });
    }
    const { documentId, sources } = input;
    for (const source of sources) this.validatePdfSource(source, documentId);
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    const timeoutMs = ctx.config.workerPool.timeouts["pdf-tool"];
    const guard = <T>(run: () => Promise<T>): Promise<T> =>
      guardPage(run, documentId, undefined, timeoutMs, ctx.abortSignal);

    const target = await PDFDocument.create();
    for (const source of sources) {
      await guard(async () => {
        const { doc } = await openPdf(new Uint8Array(source.buffer), source.password, "merge");
        if (target.getPageCount() + doc.getPageCount() > ctx.config.pdf.maxPageCount) {
          throw new PdfToolFailedError("merge", "pages");
        }
        try {
          await appendDocument(target, doc);
        } catch {
          throw new PdfToolFailedError("merge", "write");
        }
      });
      await yieldToEventLoop(this.pendingYields);
      if (this.disposed || ctx.abortSignal.aborted) throw new CancelledError(documentId);
    }
    return guard(async () => {
      try {
        return { pdf: await savePdf(target), pageCount: target.getPageCount() };
      } catch {
        throw new PdfToolFailedError("merge", "write");
      }
    });
  }

  /**
   * ADR-257 §5 y §6 (`Convert_Engine.md` §6.10): las páginas que leyó el PDF
   * Engine, pasadas a Word, Excel, Markdown o texto. No abre LibreOffice.
   */
  async layoutToFile(input: LayoutToFileInput, ctx: EngineContext): Promise<LayoutToFileOutput> {
    this.assertUsable();
    this.validateLayoutInput(input);
    const { documentId } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    return guardPage(
      (advance) =>
        writeLayout(input, async () => {
          await this.checkpoint(documentId, ctx.abortSignal);
          advance();
        }),
      documentId,
      undefined,
      ctx.config.workerPool.timeouts["layout-to-file"],
      ctx.abortSignal,
    );
  }

  /** ADR-258 §4 (`Convert_Engine.md` §6.19): las diferencias entre dos PDF ya leídos. */
  async compareFiles(
    input: CompareFilesInput,
    ctx: EngineContext,
  ): Promise<ReadonlyArray<FileDifference>> {
    this.assertUsable();
    if (input == null || typeof input.documentId !== "string" || input.documentId.length === 0) {
      throw new InvalidInputError("documentId vacío.", { engineId: EngineId.Convert });
    }
    const { documentId, original, modified } = input;
    if (!Array.isArray(original) || !Array.isArray(modified)) {
      throw new InvalidInputError("original y modified tienen que ser arreglos.", { documentId });
    }
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    return guardPage(
      async (advance) => {
        try {
          return await compareDocuments(original, modified, async () => {
            await this.checkpoint(documentId, ctx.abortSignal);
            advance();
          });
        } catch (err: unknown) {
          if (err instanceof CancelledError) throw err;
          throw new PdfToolFailedError("compare", "write");
        }
      },
      documentId,
      undefined,
      ctx.config.workerPool.timeouts["compare-files"],
      ctx.abortSignal,
    );
  }

  /** ADR-258 §9, paso 3 (`Convert_Engine.md` §6.11): las herramientas de páginas. */
  async editPdf(input: EditPdfInput, ctx: EngineContext): Promise<EditPdfOutput> {
    this.assertUsable();
    if (input == null || input.sources == null || input.sources.length === 0) {
      throw new InvalidInputError("edit sin fuentes.", { engineId: EngineId.Convert });
    }
    const { documentId } = input;
    for (const source of input.sources) this.validatePdfSource(source, documentId);
    if (typeof input.edit?.tool !== "string") {
      throw new InvalidInputError("edit no es válido.", { documentId });
    }
    return this.guardPdfTool(documentId, ctx, (limits) => runPdfEdit(input, limits));
  }

  /** Dónde corta «Por peso» (§6.11). */
  async splitPoints(input: SplitPointsInput, ctx: EngineContext): Promise<SplitPointsOutput> {
    this.assertUsable();
    this.validatePdfSource(input, input?.documentId);
    return this.guardPdfTool(input.documentId, ctx, (limits) => runSplitPoints(input, limits));
  }

  /** ADR-258 §1 (`Convert_Engine.md` §6.13): cada imagen que dibuja el PDF, una vez. */
  async extractImages(input: PdfSourceInput, ctx: EngineContext): Promise<ExtractImagesOutput> {
    this.assertUsable();
    this.validatePdfSource(input, input?.documentId);
    return this.guardPdfTool(input.documentId, ctx, async (limits) => {
      const bytes = new Uint8Array(input.buffer);
      const { doc } = await openPdf(bytes, input.password, "extract");
      if (doc.getPageCount() > limits.maxPageCount) {
        throw new PdfToolFailedError("extract", "pages");
      }
      let output: ExtractImagesOutput;
      try {
        const max = ctx.config.convert.maxImagePixels;
        output = await extractDocumentImages(doc, max, limits.checkpoint);
      } catch (err: unknown) {
        if (err instanceof EngineError) throw err;
        throw new PdfToolFailedError("extract", "open");
      }
      // Con `complete: false` las saca el façade por otro camino.
      if (output.complete && output.images.length === 0) {
        throw new PdfToolFailedError("extract", "no-images");
      }
      return output;
    });
  }

  /** ADR-258 (`Convert_Engine.md` §6.14): rearma un PDF dañado. */
  async repairPdf(input: PdfSourceInput, ctx: EngineContext): Promise<RepairPdfOutput> {
    this.assertUsable();
    this.validatePdfSource(input, input?.documentId);
    return this.guardPdfTool(input.documentId, ctx, (limits) => repairDocument(input, limits));
  }

  /** Qué páginas no se pueden archivar como están (§6.17). No cambia nada. */
  async checkPdfa(input: PdfSourceInput, ctx: EngineContext): Promise<PdfaCheckOutput> {
    this.assertUsable();
    this.validatePdfSource(input, input?.documentId);
    return this.guardPdfTool(input.documentId, ctx, async (limits) => {
      const { doc } = await openPdf(new Uint8Array(input.buffer), input.password, "pdfa");
      if (doc.getPageCount() > limits.maxPageCount) {
        throw new PdfToolFailedError("pdfa", "pages");
      }
      try {
        return { imagePages: await checkPdfaPages(doc, limits.checkpoint) };
      } catch (err: unknown) {
        if (err instanceof EngineError) throw err;
        throw new PdfToolFailedError("pdfa", "open");
      }
    });
  }

  /** Los casilleros de un PDF y el tamaño de sus páginas (§6.18). No cambia nada. */
  async readFormFields(input: PdfSourceInput, ctx: EngineContext): Promise<PdfForm> {
    this.assertUsable();
    this.validatePdfSource(input, input?.documentId);
    return this.guardPdfTool(input.documentId, ctx, async (limits) => {
      const { doc } = await openPdf(new Uint8Array(input.buffer), input.password, "fields");
      if (doc.getPageCount() > limits.maxPageCount) {
        throw new PdfToolFailedError("fields", "pages");
      }
      try {
        return readForm(doc);
      } catch {
        throw new PdfToolFailedError("fields", "open");
      }
    });
  }

  /** Una imagen de la lista a PNG o JPEG, una por página (§6.11). */
  async recodeFile(
    input: RecodeFileInput,
    ctx: EngineContext,
  ): Promise<ReadonlyArray<RecodedImage>> {
    this.assertUsable();
    this.validateBase({ documentId: input?.documentId, buffer: input?.buffer });
    const { documentId, buffer, sourceFormat, format } = input;
    if (!isImageSourceFormat(sourceFormat) || !["png", "jpeg", "webp"].includes(format)) {
      throw new InvalidInputError("El formato no es válido.", { documentId });
    }
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    // Los mismos topes que `convertImage`, antes de decodificar nada.
    const headers = this.readHeaders(buffer, sourceFormat, ctx);
    this.assertWithinCap(headers, ctx);
    const ifds = sourceFormat === "tiff" ? this.readIfds(buffer, headers) : undefined;
    const images: RecodedImage[] = [];
    for (const [pageIndex, header] of headers.entries()) {
      const work = async (): Promise<RecodedImage> => {
        try {
          if (sourceFormat !== "tiff") {
            return await recodeImageBytes(buffer, `image/${sourceFormat}`, format);
          }
          const ifd = ifds?.[pageIndex];
          if (ifd === undefined) throw new Error("falta el IFD de la página");
          return await recodeRaster(decodeTiffPage(buffer, ifd, header.orientation), format);
        } catch (err: unknown) {
          if (err instanceof EngineError) throw err;
          throw new ImageDecodeFailedError(pageIndex, describeFailure(err));
        }
      };
      images.push(
        await guardPage(
          work,
          documentId,
          pageIndex,
          ctx.config.workerPool.timeouts["recode-image"],
          ctx.abortSignal,
        ),
      );
      await yieldToEventLoop(this.pendingYields);
      if (this.disposed || ctx.abortSignal.aborted) throw new CancelledError(documentId);
    }
    return images;
  }

  /** Una página de PNG a JPEG (§6.11). */
  async recodeImage(input: RecodeImageInput, ctx: EngineContext): Promise<EncodedPageImage> {
    this.assertUsable();
    this.validateBase({ documentId: input?.documentId, buffer: input?.image?.bytes });
    const { documentId } = input;
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    return guardPage(
      async () => {
        try {
          return await recodeToJpeg(input.image.bytes);
        } catch {
          throw new PdfToolFailedError("images", "write");
        }
      },
      documentId,
      undefined,
      ctx.config.workerPool.timeouts["recode-image"],
      ctx.abortSignal,
    );
  }

  /** Entre partes de un trabajo largo: cede el turno y mira si lo cancelaron. */
  private async checkpoint(documentId: string, signal: AbortSignal): Promise<void> {
    await yieldToEventLoop(this.pendingYields);
    if (this.disposed || signal.aborted) throw new CancelledError(documentId);
  }

  private async guardPdfTool<T>(
    documentId: string,
    ctx: EngineContext,
    work: (limits: EditLimits) => Promise<T>,
  ): Promise<T> {
    if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    const limits = {
      maxPageCount: ctx.config.pdf.maxPageCount,
      maxImagePixels: ctx.config.convert.maxImagePixels,
    };
    return guardPage(
      (advance) =>
        work({
          ...limits,
          checkpoint: async () => {
            await this.checkpoint(documentId, ctx.abortSignal);
            advance();
          },
        }),
      documentId,
      undefined,
      ctx.config.workerPool.timeouts["pdf-tool"],
      ctx.abortSignal,
    );
  }

  dispose(): Promise<void> {
    this.closeOfficeHost();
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

  private validateDecryptInput(input: DecryptOfficeInput): void {
    this.validateBase(input);
    if (
      input.password !== undefined &&
      (typeof input.password !== "string" || input.password.length === 0)
    ) {
      throw new InvalidInputError("password vacía.", { documentId: input.documentId });
    }
  }

  private validateOfficeInput(input: ConvertOfficeInput): void {
    this.validateBase(input);
    if (!isOfficeSourceFormat(input.sourceFormat)) {
      throw new InvalidInputError("sourceFormat no es un formato de Office.", {
        documentId: input.documentId,
      });
    }
  }

  private validateFaithfulInput(input: OfficeToPdfInput): void {
    this.validateBase(input);
    const { sourceFormat } = input;
    if (!isOfficeSourceFormat(sourceFormat) && !isLegacyOfficeFormat(sourceFormat)) {
      throw new InvalidInputError("sourceFormat no es un formato de Office.", {
        documentId: input.documentId,
      });
    }
  }

  private validatePdfSource(
    source: { readonly buffer: ArrayBuffer; readonly password?: string },
    documentId: string,
  ): void {
    if (source == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Convert });
    }
    this.validateBase({ documentId, buffer: source.buffer });
    if (source.password !== undefined && typeof source.password !== "string") {
      throw new InvalidInputError("password no es un texto.", { documentId });
    }
  }

  private validateLayoutInput(input: LayoutToFileInput): void {
    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Convert });
    }
    if (typeof input.documentId !== "string" || input.documentId.length === 0) {
      throw new InvalidInputError("documentId vacío.", { engineId: EngineId.Convert });
    }
    if (!Array.isArray(input.pages) || !Object.hasOwn(LAYOUT_TOOLS, input.target?.format ?? "")) {
      throw new InvalidInputError("pages o target no son válidos.", {
        documentId: input.documentId,
      });
    }
  }

  private validateAlignInput(input: AlignDocxInput): void {
    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Convert });
    }
    this.validateBase({ documentId: input.documentId, buffer: input.cleanPackage });
    if (!isArrayBuffer(input.intermediatePdf) || input.intermediatePdf.byteLength === 0) {
      throw new InvalidInputError("intermediatePdf vacío.", { documentId: input.documentId });
    }
    if (!Array.isArray(input.pages) || !Array.isArray(input.drawnImages)) {
      throw new InvalidInputError("pages y drawnImages tienen que ser arreglos.", {
        documentId: input.documentId,
      });
    }
  }

  private validateBase(input: { readonly documentId: string; readonly buffer: ArrayBuffer }): void {
    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Convert });
    }
    if (typeof input.documentId !== "string" || input.documentId.length === 0) {
      throw new InvalidInputError("documentId vacío.", { engineId: EngineId.Convert });
    }
    if (!isArrayBuffer(input.buffer) || input.buffer.byteLength === 0) {
      throw new InvalidInputError("buffer vacío.", { documentId: input.documentId });
    }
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
    if (input.page !== undefined && !isImagePdfOptions(input.page)) {
      throw new InvalidInputError("page no es válido.", { documentId: input.documentId });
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
    const place = (size: PageSize): Placement => placeImage(size, source.page);
    try {
      if (format === "tiff") {
        if (ifd === undefined) throw new Error("falta el IFD de la página");
        // La orientación del TIFF la aplica el motor; sus resoluciones
        // intercambian ejes con una orientación de 90°.
        const raster = decodeTiffPage(buffer, ifd, header.orientation);
        appendRasterPage(
          pdf,
          raster,
          place(computePageSize(raster.width, raster.height, dpiX, dpiY)),
        );
        return;
      }
      if (format === "jpeg" && (header.orientation ?? 1) === 1) {
        // Decodificarlo antes es lo que descarta el JPEG aritmético, que
        // `embedJpg` acepta y después nadie lee (§13 caso 5).
        const probe = await probeNative(buffer, "jpeg");
        const size = computePageSize(probe.width, probe.height, dpiX, dpiY);
        await appendJpegPage(pdf, new Uint8Array(buffer), place(size));
        return;
      }
      const raster = await this.decodeToRaster(buffer, format);
      appendRasterPage(
        pdf,
        raster,
        place(computePageSize(raster.width, raster.height, dpiX, dpiY)),
      );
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

  // ─── Office (§6.5 y §6.6) ───

  private async runDecrypt(
    input: DecryptOfficeInput,
    ctx: EngineContext,
  ): Promise<DecryptOfficeOutput> {
    const { documentId, password } = input;
    const failed = (cause: string): OfficeConvertFailedError =>
      new OfficeConvertFailedError("decrypt", cause);
    let encryptionInfo: Uint8Array;
    let packageStream: Uint8Array;
    try {
      const bytes = new Uint8Array(input.buffer);
      if (!isOle(bytes)) throw new OfficeCryptoError("corrupt", "no es un contenedor OLE");
      const container = readOle(bytes);
      encryptionInfo = container.readStream("EncryptionInfo");
      packageStream = container.readStream("EncryptedPackage");
    } catch (err: unknown) {
      throw failed(causeOf(err));
    }
    let encryption: EncryptionKind;
    try {
      encryption = parseEncryptionInfo(encryptionInfo);
    } catch (err: unknown) {
      throw failed(causeOf(err));
    }
    // Extensible, RC4 de CryptoAPI o IRM: antes de pedir la contraseña (ADR-242 §2).
    if (encryption.kind === "unsupported") throw new UnsupportedFormatError("office-encryption");
    if (password === undefined) {
      this.emitPasswordRequired(documentId, false, ctx);
      throw new OfficePasswordRequiredError(false);
    }
    try {
      return { package: await decryptPackage(encryption, password, packageStream) };
    } catch (err: unknown) {
      if (err instanceof OfficeCryptoError && err.kind === "wrong-password") {
        this.emitPasswordRequired(documentId, true, ctx);
        throw new OfficePasswordRequiredError(true);
      }
      // Ningún mensaje de acá lleva la contraseña: viene de la estructura del archivo o de WebCrypto.
      throw failed(err instanceof OfficeCryptoError ? err.message : "el descifrado falló");
    }
  }

  private emitPasswordRequired(documentId: string, incorrect: boolean, ctx: EngineContext): void {
    ctx.bus.emit(EventChannel.Convert, EngineEvents.OFFICE_PASSWORD_REQUIRED, {
      documentId,
      incorrect,
    });
  }

  private async runConvertOffice(
    input: ConvertOfficeInput,
    ctx: EngineContext,
    abandoned: () => boolean,
  ): Promise<ConvertOfficeOutput> {
    const { sourceFormat } = input;
    // Con un Word, lo que convierte LibreOffice es el paquete limpio, no el original (ADR-243 §1).
    let toConvert = input.buffer;
    let word:
      | {
          readonly cleanPackage: ArrayBuffer;
          readonly textLength: number;
          readonly figureText: boolean;
        }
      | undefined;
    if (sourceFormat === "docx") {
      try {
        const cleaned = await cleanDocx(input.buffer, createNativeRecoder());
        word = {
          cleanPackage: cleaned.package,
          textLength: cleaned.textLength,
          figureText: cleaned.figureText,
        };
        toConvert = cleaned.package.slice(0);
      } catch (err: unknown) {
        throw new OfficeConvertFailedError("clean", causeOf(err));
      }
    }
    let rendered: ArrayBuffer;
    try {
      rendered = await this.convertWithHost(toConvert, sourceFormat, ctx, abandoned);
    } catch (err: unknown) {
      if (err instanceof OfficeHostFailure)
        throw new OfficeConvertFailedError(err.phase, err.message);
      throw err;
    }
    // El PDF intermedio no lleva nada por fuera de la página (ADR-240 §3, paso 4).
    try {
      const cleaned = await cleanIntermediatePdf(new Uint8Array(rendered));
      if (cleaned.pageCount < 1) throw new Error("el PDF no tiene páginas");
      const pdf = cleaned.pdf.buffer.slice(
        cleaned.pdf.byteOffset,
        cleaned.pdf.byteOffset + cleaned.pdf.byteLength,
      ) as ArrayBuffer;
      if (word === undefined) return { pdf, pageCount: cleaned.pageCount };
      return {
        pdf,
        pageCount: cleaned.pageCount,
        cleanPackage: word.cleanPackage,
        docxTextLength: word.textLength,
        docxFigureText: word.figureText,
      };
    } catch (err: unknown) {
      throw new OfficeConvertFailedError("export", causeOf(err));
    }
  }

  /**
   * Le pasa un paquete al conversor anidado (que se crea si no estaba) y devuelve
   * el PDF que dibuja. Rechaza con `OfficeHostFailure`: cada caller le pone su fase.
   */
  private async convertWithHost(
    bytes: ArrayBuffer,
    sourceFormat: OfficeInputFormat,
    ctx: EngineContext,
    abandoned: () => boolean,
    how: { readonly faithful?: OfficePdfOptions; readonly exportAs?: "ooxml" } = {},
  ): Promise<ArrayBuffer> {
    // El trabajo abandonado sigue corriendo: un conversor creado ahora no lo cerraría nadie.
    if (abandoned() || this.disposed) {
      throw new OfficeHostFailure("load", "el trabajo ya no espera al conversor");
    }
    const host = (this.officeHost ??= createOfficeHost(
      ctx.config.convert.officeAssetsBase ?? DEFAULT_OFFICE_ASSETS_BASE,
    ));
    return host.convert({
      kind: OFFICE_KIND_BY_FORMAT[sourceFormat],
      extension: sourceFormat,
      bytes,
      ...how,
    });
  }

  private async runOfficeToPdf(
    input: OfficeToPdfInput,
    ctx: EngineContext,
    abandoned: () => boolean,
  ): Promise<ConvertOutput> {
    let pdf: ArrayBuffer;
    try {
      pdf = await this.convertWithHost(input.buffer, input.sourceFormat, ctx, abandoned, {
        faithful: input.options,
      });
    } catch (err: unknown) {
      if (err instanceof OfficeHostFailure)
        throw new OfficeConvertFailedError(err.phase, err.message);
      throw err;
    }
    try {
      const pageCount = await countPdfPages(new Uint8Array(pdf));
      if (pageCount < 1) throw new Error("el PDF no tiene páginas");
      return { pdf, pageCount };
    } catch (err: unknown) {
      throw new OfficeConvertFailedError("export", causeOf(err));
    }
  }

  private async runAlignDocx(
    input: AlignDocxInput,
    ctx: EngineContext,
    abandoned: () => boolean,
  ): Promise<AlignDocxOutput> {
    // Todo lo que falla acá es `phase: "align"` (§6.7); la cancelación y el plazo pasan tal cual.
    const failed = (err: unknown): never => {
      if (
        err instanceof CancelledError ||
        err instanceof ConvertTimeoutError ||
        err instanceof InvalidInputError
      ) {
        throw err;
      }
      throw new OfficeConvertFailedError("align", causeOf(err));
    };
    let alignedPages: number;
    try {
      alignedPages = await countPdfPages(new Uint8Array(input.intermediatePdf));
    } catch (err: unknown) {
      return failed(err);
    }
    if (alignedPages !== input.pages.length) {
      throw new InvalidInputError("pages no tiene una entrada por página del PDF intermedio.", {
        documentId: input.documentId,
      });
    }
    try {
      const aligned = await alignCleanPackage(input.cleanPackage, input.pages);
      // Las imágenes de `word/media` se ubican por su miniatura (ADR-243 §9, punto 3).
      const media = await listMediaParts(input.cleanPackage);
      const thumbnails: { readonly partName: string; readonly thumbnail: Uint8Array }[] = [];
      for (const part of media) {
        const thumbnail = await thumbnailNative(part.bytes, part.mime);
        if (thumbnail !== null) thumbnails.push({ partName: part.partName, thumbnail });
      }
      const alignment = matchImages(aligned.alignment, input.drawnImages, thumbnails);
      if (aligned.unseenPieces.length === 0) {
        return { alignment: encodeAlignment(alignment), extraPageCount: 0 };
      }
      // Las páginas del texto que no se ve: el mismo conversor, abierto de nuevo si estaba cerrado.
      const small = await buildUnseenDocx(aligned.unseenPieces);
      const rendered = await this.convertWithHost(small, "docx", ctx, abandoned);
      const extra = await cleanIntermediatePdf(new Uint8Array(rendered));
      if (extra.pageCount < 1) throw new Error("el PDF de las páginas extra no tiene páginas");
      const merged = await appendPdfPages(new Uint8Array(input.intermediatePdf), extra.pdf);
      const cleanedMerged = await cleanIntermediatePdf(merged);
      return {
        alignment: encodeAlignment(alignment),
        extraPageCount: extra.pageCount,
        extraPdf: toArrayBuffer(extra.pdf),
        mergedPdf: toArrayBuffer(cleanedMerged.pdf),
      };
    } catch (err: unknown) {
      return failed(err);
    }
  }

  private closeOfficeHost(): void {
    this.officeHost?.terminate();
    this.officeHost = undefined;
  }
}
