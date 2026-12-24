/**
 * `IFileTools`: el puerto de la pantalla «Convertir archivos» (ADR-257,
 * `Contracts.md` §3.6, `Orchestrator.md` §6.1). Va aparte del Orchestrator: no
 * comparten estado, no crea un `Document`, no tiene etapas y no emite eventos de
 * pipeline.
 *
 * Los trabajos corren en dos pools propios (`file-tools`, un worker con el código
 * del de `convert`, y `file-tools-pdf`, con el del de `pdf`), que se terminan al
 * final de cada `run` para devolver la memoria. Lo que se retiene nunca se
 * transfiere: cada despacho lleva una copia. La contraseña de un Office no se guarda (ADR-242 §3) y la de
 * un PDF vive solo mientras el archivo está abierto; ninguna va a un log ni a un
 * error.
 */

import {
  decodeCompareFilesOutput,
  decodeConvertOutput,
  decodeRecodeFileOutput,
  decodeDecryptOfficeOutput,
  decodeFormFieldsOutput,
  decodeInspectPdfOutput,
  decodeLayoutToFileOutput,
  decodeSplitPointsOutput,
  type CompareFilesInput,
  type ConvertEngine,
  type ConvertImageInput,
  type DecryptOfficeInput,
  type InspectPdfInput,
  type LayoutTarget,
  type LayoutToFileInput,
  type MergePdfsInput,
  type OfficeToPdfInput,
  type RecodeFileInput,
  type SplitPointsInput,
  type UpdateOfficeInput,
} from "@anonly/convert-engine";
import { createEventBus } from "@anonly/event-system";
import type { OcrEngine, OcrImageProducer, OcrPageRequest } from "@anonly/ocr-engine";
import { decodePageLayouts, type PdfEngine, type ReadLayoutInput } from "@anonly/pdf-engine";
import type { RenderEngine } from "@anonly/render-engine";
import {
  CancelledError,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  isEngineErrorCode,
  UnsupportedFormatError,
  type BoundingBox,
  type CompareInput,
  type EncodedPageImage,
  type EngineConfig,
  type EngineContext,
  type FileComparison,
  type FileToolFailure,
  type FileToolOutput,
  type FileToolProgress,
  type FileToolRequest,
  type FileToolResult,
  type FileToolRunOptions,
  type ImagePdfOptions,
  type ICache,
  type IEventBus,
  type IFileTools,
  type ILogger,
  type LayoutPage,
  type LegacyOfficeFormat,
  type OfficePdfOptions,
  type OpenedFile,
  type OpenFileInput,
  type PageLayout,
  type ScanCorrection,
  type ScannedPage,
  type PageCrop,
  type PdfCrop,
  type PdfForm,
  type SourceFormat,
  type Word,
  type WorkerFactory,
  type WorkerJobType,
} from "@anonly/shared";

import { LruCache } from "./cache.js";
import {
  contentBoxes,
  isPageTool,
  marginBoxes,
  runPageTool,
  validatePageRequest,
  type PageToolHost,
} from "./file-tools-edit.js";
import {
  isDamaged,
  makeSearchable,
  repairPdfFile,
  toPdfa,
  type FinalToolHost,
  type PdfBytes,
} from "./file-tools-final.js";
import { detectSourceFormat } from "./source-format.js";
import { WorkerPool } from "./worker-pool.js";

/**
 * Cola de los pools `file-tools` y `file-tools-pdf`. No es una clave de `maxQueuePerPool`
 * (`Contracts.md` §6): pasarla solo emite `WORKER_POOL_SATURATED`.
 */
const FILE_TOOLS_QUEUE_LIMIT = 8;

/** Más ppp tardan más y no se leen mejor (`Orchestrator.md` §6.1). */
const SCAN_DPI = 200;
/** Los dibujos de una página se conservan como imagen a 220 ppp (`Orchestrator.md` §6.1). */
const DRAWING_SCALE = 220 / 72;
/** La foto de una hoja escaneada de la que solo hacen falta las líneas. */
const SHEET_SCALE = 150 / 72;

export interface FileToolsOptions {
  readonly bus: IEventBus;
  readonly logger: ILogger;
  readonly cache: ICache;
  readonly config: EngineConfig;
  readonly engines: {
    readonly convert: ConvertEngine;
    readonly render: RenderEngine;
    readonly pdf: PdfEngine;
    readonly ocr: OcrEngine;
  };
  /** La factory del worker `convert`. Ausente => in-process. */
  readonly workerFactory?: WorkerFactory;
  /** La factory del worker `pdf`. Ausente => in-process. */
  readonly pdfWorkerFactory?: WorkerFactory;
}

interface PageSize {
  readonly width: number;
  readonly height: number;
}

type ImageFormat = Exclude<SourceFormat, "pdf" | "docx" | "xlsx" | "pptx">;
type OfficeFormat = Extract<SourceFormat, "docx" | "xlsx" | "pptx">;

/** A qué formato de hoy pasa cada formato viejo. */
const UPDATED_FORMAT: Readonly<Record<LegacyOfficeFormat, OfficeFormat>> = {
  doc: "docx",
  odt: "docx",
  xls: "xlsx",
  ods: "xlsx",
  ppt: "pptx",
  odp: "pptx",
};

interface RetainedFile {
  readonly fileId: string;
  /** El original; el paquete en claro, si era un Office cifrado. */
  readonly buffer: ArrayBuffer;
  /** Aborta lo que esté usando este archivo cuando se cierra. */
  readonly controller: AbortController;
  readonly encrypted: boolean;
}

type FileEntry = RetainedFile &
  (
    | {
        readonly kind: "pdf";
        readonly pageCount: number;
        readonly signed: boolean;
        readonly textlessPages: number;
        readonly hiddenTextPages: number;
        readonly password?: string;
        readonly repaired?: { readonly pages: number };
        /** El tamaño en puntos de las páginas que ya se miraron. */
        readonly pageSizes: Map<number, PageSize>;
        /** Las cajas de recorte ya calculadas: `run` usa las que se mostraron. */
        readonly cropCache: Map<string, ReadonlyArray<PageCrop>>;
        /** Los casilleros, una vez leídos. */
        readonly formCache: { form?: PdfForm };
        /** Las hojas ya leídas por el OCR (ADR-267), sin corregir. */
        readonly scanCache: Map<number, ScannedPage>;
        /** Lo que el usuario corrigió (ADR-273): por página, el texto de cada palabra. */
        readonly corrections: Map<number, ReadonlyMap<number, string>>;
      }
    | { readonly kind: "image"; readonly format: ImageFormat }
    | { readonly kind: "office"; readonly format: OfficeFormat }
    | { readonly kind: "legacy"; readonly format: LegacyOfficeFormat }
  );

type PdfFileEntry = Extract<FileEntry, { readonly kind: "pdf" }>;

type ReadingProgress = NonNullable<FileToolProgress["reading"]>;

/** Un PDF leído como para el Word. */
interface ReadPdf {
  readonly layouts: ReadonlyArray<PageLayout>;
  readonly pages: ReadonlyArray<LayoutPage>;
}

interface ActiveRun {
  readonly controller: AbortController;
  readonly fileIds: ReadonlySet<string>;
}

function isOfficeFormat(format: SourceFormat): format is OfficeFormat {
  return format === "docx" || format === "xlsx" || format === "pptx";
}

function formatOf(entry: FileEntry): OpenedFile["sourceFormat"] {
  return entry.kind === "pdf" ? "pdf" : entry.format;
}

function describeFile(entry: FileEntry): OpenedFile {
  return {
    fileId: entry.fileId,
    sourceFormat: formatOf(entry),
    ...(entry.kind === "pdf"
      ? {
          pageCount: entry.pageCount,
          textlessPages: entry.textlessPages,
          hiddenTextPages: entry.hiddenTextPages,
        }
      : {}),
    ...(entry.kind === "pdf" && entry.signed ? { signed: true as const } : {}),
    ...(entry.kind === "pdf" && entry.repaired !== undefined ? { repaired: entry.repaired } : {}),
    ...(entry.encrypted ? { encrypted: true as const } : {}),
  };
}

/** Las palabras de una hoja con lo que el usuario corrigió (ADR-273). */
function corrected(
  words: ReadonlyArray<Word>,
  corrections: ReadonlyMap<number, string> | undefined,
): ReadonlyArray<Word> {
  if (corrections === undefined) return words;
  return words.map((word, index) => {
    const text = corrections.get(index);
    return text === undefined ? word : { ...word, text };
  });
}

/** La página con toda la hoja como único dibujo. */
function withSheet(layout: PageLayout): PageLayout {
  const { width, height } = layout;
  return { ...layout, drawings: [{ x: 0, y: 0, width, height }] };
}

function makesPdf(
  request: FileToolRequest,
): request is Extract<FileToolRequest, { readonly kind: "to-pdf" | "merge-pdf" }> {
  return request.kind === "to-pdf" || request.kind === "merge-pdf";
}

function layoutTargetOf(request: FileToolRequest): LayoutTarget {
  switch (request.kind) {
    case "pdf-to-word":
      return { format: "docx" };
    case "pdf-to-powerpoint":
      return { format: "pptx" };
    case "pdf-to-excel":
      return { format: "xlsx", sheets: request.sheets };
    case "pdf-to-markdown":
      return { format: "md" };
    case "pdf-to-text":
      return { format: "txt" };
    default:
      throw new InvalidInputError("Pedido de conversión desconocido.");
  }
}

/** Los formatos que llevan las fotos de la página. */
const withPictures = (format: LayoutTarget["format"]): boolean =>
  format === "docx" || format === "pptx";

/** Las imágenes de las páginas, para transferirlas. Sin repetidos: pueden compartir el buffer. */
function imageBuffers(pages: ReadonlyArray<LayoutPage>): ArrayBuffer[] {
  return [
    ...new Set(
      pages.flatMap((page) => [
        ...page.layout.images.map(({ image }) => image.bytes),
        ...page.drawingImages.map((image) => image.bytes),
      ]),
    ),
  ];
}

function asEngineError(err: unknown): EngineError {
  if (err instanceof EngineError) return err;
  return new InvalidInputError(err instanceof Error ? err.message : String(err));
}

/** Lo que falla por cómo es una hoja, y no por la aplicación. */
const UNREADABLE_PAGE: ReadonlySet<EngineErrorCode> = new Set([
  EngineErrorCode.OCR_TIMEOUT,
  EngineErrorCode.OCR_PAGE_FAILED,
]);

export class FileTools implements IFileTools {
  private readonly files = new Map<string, FileEntry>();
  private readonly opening = new Map<string, AbortController>();
  private active: ActiveRun | undefined;
  private pool: WorkerPool | undefined;
  private pdfPool: WorkerPool | undefined;
  /** El worker hay que terminarlo apenas no quede ningún `open` esperándolo. */
  private workerIsStale = false;
  private disposed = false;

  constructor(private readonly options: FileToolsOptions) {}

  async open(input: OpenFileInput): Promise<OpenedFile> {
    this.assertUsable();
    this.validateOpenInput(input);
    const { fileId } = input;
    if (this.files.has(fileId) || this.opening.has(fileId)) {
      throw new InvalidInputError("Ya hay un archivo abierto con ese fileId.", { fileId });
    }
    const controller = new AbortController();
    this.opening.set(fileId, controller);
    try {
      const entry = await this.read(input, controller);
      if (controller.signal.aborted) {
        if (entry.kind === "pdf") await this.options.engines.render.unloadDocument(fileId);
        throw new CancelledError(fileId);
      }
      this.files.set(fileId, entry);
      return describeFile(entry);
    } catch (err: unknown) {
      if (controller.signal.aborted) throw new CancelledError(fileId);
      throw err;
    } finally {
      this.opening.delete(fileId);
      if (this.workerIsStale) this.releaseWorker();
    }
  }

  async pageThumbnail(
    fileId: string,
    pageIndex: number,
    maxSidePx: number,
  ): Promise<EncodedPageImage> {
    this.assertUsable();
    const entry = this.requireFile(fileId);
    if (entry.kind !== "pdf") {
      throw new InvalidInputError("Solo un PDF tiene miniaturas.", { fileId });
    }
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= entry.pageCount) {
      throw new InvalidInputError("pageIndex fuera de rango.", { fileId, pageIndex });
    }
    if (!Number.isInteger(maxSidePx) || maxSidePx < 1) {
      throw new InvalidInputError("maxSidePx tiene que ser un entero positivo.", { fileId });
    }
    const ctx = this.contextFor(entry.controller.signal);
    const render = (scale: number): Promise<EncodedPageImage> =>
      this.options.engines.render.rasterizePage(fileId, pageIndex, scale, ctx);
    try {
      let size = entry.pageSizes.get(pageIndex);
      if (size === undefined) {
        // A escala 1 un píxel es un punto: es como se conoce el tamaño de la página.
        const probe = await render(1);
        size = { width: probe.widthPx, height: probe.heightPx };
        entry.pageSizes.set(pageIndex, size);
        if (Math.max(size.width, size.height) === maxSidePx) return probe;
      }
      return await render(maxSidePx / Math.max(size.width, size.height));
    } catch (err: unknown) {
      if (entry.controller.signal.aborted) throw new CancelledError(fileId);
      throw err;
    }
  }

  async cropBoxes(fileId: string, crop: PdfCrop): Promise<ReadonlyArray<PageCrop>> {
    const entry = this.requireIdlePdf(fileId);
    try {
      return await this.boxesFor(entry, crop, entry.controller.signal);
    } catch (err: unknown) {
      if (entry.controller.signal.aborted) throw new CancelledError(fileId);
      throw err;
    }
  }

  async splitPoints(fileId: string, maxBytes: number): Promise<ReadonlyArray<number>> {
    const entry = this.requireIdlePdf(fileId);
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new InvalidInputError("maxBytes tiene que ser positivo.", { fileId });
    }
    const { signal } = entry.controller;
    const payload: SplitPointsInput = {
      documentId: fileId,
      buffer: entry.buffer.slice(0),
      ...(entry.password !== undefined ? { password: entry.password } : {}),
      maxBytes,
    };
    try {
      const raw = await this.dispatch(
        "pdf-tool",
        payload,
        [payload.buffer],
        (ctx) => this.options.engines.convert.splitPoints(payload, ctx),
        signal,
      );
      return decodeSplitPointsOutput(raw).cuts;
    } catch (err: unknown) {
      if (signal.aborted) throw new CancelledError(fileId);
      throw err;
    }
  }

  async formFields(fileId: string): Promise<PdfForm> {
    const entry = this.requireIdlePdf(fileId);
    const cached = entry.formCache.form;
    if (cached !== undefined) return cached;
    const { signal } = entry.controller;
    const payload = {
      documentId: fileId,
      buffer: entry.buffer.slice(0),
      ...(entry.password !== undefined ? { password: entry.password } : {}),
    };
    try {
      const raw = await this.dispatch(
        "pdf-tool",
        { tool: "fields", ...payload },
        [payload.buffer],
        (ctx) => this.options.engines.convert.readFormFields(payload, ctx),
        signal,
      );
      const form = decodeFormFieldsOutput(raw);
      entry.formCache.form = form;
      return form;
    } catch (err: unknown) {
      if (signal.aborted) throw new CancelledError(fileId);
      throw err;
    }
  }

  // Sin trabajo en un worker: devuelven una promesa para rechazar como los demás.
  // eslint-disable-next-line @typescript-eslint/require-await
  async scannedPages(fileId: string): Promise<ReadonlyArray<ScannedPage>> {
    const { scanCache } = this.requireIdlePdf(fileId);
    return [...scanCache.values()].sort((a, b) => a.pageIndex - b.pageIndex);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async correctScan(fileId: string, corrections: ReadonlyArray<ScanCorrection>): Promise<void> {
    const entry = this.requireIdlePdf(fileId);
    const byPage = new Map<number, Map<number, string>>();
    for (const { pageIndex, wordIndex, text } of corrections) {
      const page = byPage.get(pageIndex) ?? new Map<number, string>();
      const read = entry.scanCache.get(pageIndex)?.words[wordIndex];
      if (read === undefined || page.has(wordIndex) || text.trim() === "") {
        throw new InvalidInputError("Una corrección no corresponde a una palabra leída.", {
          fileId,
          pageIndex,
          wordIndex,
        });
      }
      byPage.set(pageIndex, page.set(wordIndex, text.trim()));
    }
    entry.corrections.clear();
    for (const [pageIndex, page] of byPage) entry.corrections.set(pageIndex, page);
  }

  async run(request: FileToolRequest, options?: FileToolRunOptions): Promise<FileToolResult> {
    this.assertUsable();
    if (this.active !== undefined) {
      throw new InvalidInputError("Ya hay una conversión en curso.");
    }
    const entries = this.validateRequest(request);
    if (isPageTool(request)) {
      validatePageRequest(request, this.requirePdfs(entries));
    } else if (request.kind === "convert-images") {
      if (entries.some((entry) => entry.kind !== "image")) {
        throw new InvalidInputError("Solo una imagen cambia de formato de imagen.");
      }
    } else if (request.kind === "make-searchable") {
      if (this.requirePdfs(entries).some((entry) => entry.textlessPages === 0)) {
        throw new InvalidInputError("Ese PDF ya se puede buscar.");
      }
    } else if (request.kind === "pdf-to-pdfa") {
      this.requirePdfs(entries);
    } else if (request.kind === "repair-pdf") {
      if (this.requirePdfs(entries).some((entry) => entry.repaired === undefined)) {
        throw new InvalidInputError("Ese PDF no hizo falta repararlo.");
      }
    } else if (request.kind === "update-office") {
      if (entries.some((entry) => entry.kind !== "legacy")) {
        throw new InvalidInputError("Solo un formato viejo de Office se puede actualizar.");
      }
    } else if (!makesPdf(request)) {
      layoutTargetOf(request);
      if (entries.some((entry) => entry.kind !== "pdf")) {
        throw new InvalidInputError("Solo un PDF se puede pasar a otro formato.");
      }
    }
    return this.exclusive(request.fileIds, options?.signal, async (signal) => {
      if (isPageTool(request)) {
        return await runPageTool(
          this.pageToolHost(),
          request,
          this.requirePdfs(entries),
          signal,
          options?.onProgress,
        );
      }
      const converted: FileToolOutput[] = [];
      const failures: FileToolFailure[] = [];
      for (const [index, entry] of entries.entries()) {
        if (signal.aborted) throw new CancelledError();
        const { fileId } = entry;
        let failed = false;
        const onReading = (reading: ReadingProgress): void =>
          options?.onProgress?.({ fileId, reading, done: index, total: entries.length });
        try {
          if (request.kind === "convert-images") {
            converted.push(...(await this.recode(entry, request.format, signal)));
          } else if (request.kind === "update-office") {
            converted.push(await this.updateOffice(entry, signal));
          } else if (request.kind === "repair-pdf") {
            const bytes = entry.buffer.slice(0);
            converted.push({ fileIds: [fileId], extension: "pdf", bytes });
          } else if (request.kind === "make-searchable" || request.kind === "pdf-to-pdfa") {
            const run = request.kind === "make-searchable" ? makeSearchable : toPdfa;
            const [file] = this.requirePdfs([entry]);
            converted.push(
              await run(this.finalToolHost(), file as PdfFileEntry, signal, onReading),
            );
          } else {
            const output = makesPdf(request)
              ? { extension: "pdf" as const, bytes: await this.toPdf(entry, request, signal) }
              : await this.fromPdf(entry, layoutTargetOf(request), signal, onReading);
            converted.push({ fileIds: [fileId], ...output });
          }
        } catch (err: unknown) {
          if (signal.aborted || isEngineErrorCode(err, EngineErrorCode.CANCELLED)) {
            throw new CancelledError(fileId);
          }
          failed = true;
          failures.push({ fileId, error: asEngineError(err) });
        }
        options?.onProgress?.({
          fileId,
          ...(failed ? { failed: true as const } : {}),
          done: index + 1,
          total: entries.length,
        });
      }
      if (signal.aborted) throw new CancelledError();
      if (request.kind !== "merge-pdf") return { outputs: converted, failures };
      // Nunca un PDF incompleto.
      if (failures.length > 0) return { outputs: [], failures };
      const merged = await this.merge(entries, converted, signal);
      return {
        outputs: [{ fileIds: [...request.fileIds], extension: "pdf", bytes: merged }],
        failures,
      };
    });
  }

  async compare(input: CompareInput, options?: FileToolRunOptions): Promise<FileComparison> {
    this.assertUsable();
    if (this.active !== undefined) {
      throw new InvalidInputError("Ya hay una conversión en curso.");
    }
    if (input == null || input.originalId === input.modifiedId) {
      throw new InvalidInputError("Comparar pide dos archivos abiertos.");
    }
    const fileIds = [input.originalId, input.modifiedId];
    const [original, modified] = this.requirePdfs(fileIds.map((id) => this.requireFile(id))) as [
      PdfFileEntry,
      PdfFileEntry,
    ];
    return this.exclusive(fileIds, options?.signal, async (signal) => {
      const read = async (entry: PdfFileEntry, index: number): Promise<ReadPdf> => {
        const { fileId } = entry;
        const side = await this.readPages(entry, "docx", signal, (reading) =>
          options?.onProgress?.({ fileId, reading, done: index, total: fileIds.length }),
        );
        options?.onProgress?.({ fileId, done: index + 1, total: fileIds.length });
        return side;
      };
      // De a uno: el OCR es lo que más memoria pide.
      const a = await read(original, 0);
      const b = await read(modified, 1);
      if (signal.aborted) throw new CancelledError();

      const payload: CompareFilesInput = {
        documentId: original.fileId,
        original: a.pages,
        modified: b.pages,
      };
      const raw = await this.dispatch(
        "compare-files",
        payload,
        imageBuffers([...a.pages, ...b.pages]),
        (ctx) => this.options.engines.convert.compareFiles(payload, ctx),
        signal,
      );
      const sizes = ({ layouts }: ReadPdf): FileComparison["pages"]["original"] =>
        layouts.map(({ width, height }) => ({ width, height }));
      const unread = ({ pages }: ReadPdf): ReadonlyArray<number> =>
        pages.filter((page) => page.unread).map((page) => page.layout.pageIndex);
      return {
        differences: decodeCompareFilesOutput(raw),
        pages: { original: sizes(a), modified: sizes(b) },
        scanned: [...a.pages, ...b.pages].some((page) => page.ocrWords !== undefined),
        unreadPages: { original: unread(a), modified: unread(b) },
      };
    });
  }

  /** De a una por vez; cancelar, o cerrar uno de sus archivos, rechaza con `CancelledError`. */
  private async exclusive<T>(
    fileIds: ReadonlyArray<string>,
    external: AbortSignal | undefined,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (external?.aborted === true) throw new CancelledError();

    const controller = new AbortController();
    const { signal } = controller;
    const forwardAbort = (): void => controller.abort();
    external?.addEventListener("abort", forwardAbort, { once: true });
    // Cancelar mata los workers: LibreOffice no se puede interrumpir a mitad de un archivo.
    signal.addEventListener("abort", () => this.releaseWorker(), { once: true });
    this.active = { controller, fileIds: new Set(fileIds) };

    try {
      return await work(signal);
    } catch (err: unknown) {
      if (signal.aborted) throw new CancelledError();
      throw err;
    } finally {
      external?.removeEventListener("abort", forwardAbort);
      this.active = undefined;
      this.releaseWorker();
    }
  }

  async close(fileId: string): Promise<void> {
    this.opening.get(fileId)?.abort();
    const entry = this.files.get(fileId);
    if (entry === undefined) return;
    this.files.delete(fileId);
    entry.controller.abort();
    if (this.active?.fileIds.has(fileId) === true) this.active.controller.abort();
    // Los workers que abrieron las consultas no esperan al próximo `run`.
    if (this.files.size === 0 && this.active === undefined) this.releaseWorker();
    if (entry.kind === "pdf") await this.options.engines.render.unloadDocument(fileId);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const controller of this.opening.values()) controller.abort();
    this.active?.controller.abort();
    const closing = [...this.files.keys()].map((fileId) => this.close(fileId));
    const results = await Promise.allSettled(closing);
    if (results.some((result) => result.status === "rejected")) {
      this.options.logger.warn("No se pudo descargar un PDF al cerrar «Convertir archivos».");
    }
    this.pool?.dispose();
    this.pool = undefined;
    this.pdfPool?.dispose();
    this.pdfPool = undefined;
  }

  // ─── Abrir ───

  private async read(input: OpenFileInput, controller: AbortController): Promise<FileEntry> {
    const { fileId, buffer, password } = input;
    const { signal } = controller;
    const detection = await detectSourceFormat(buffer);
    if (signal.aborted) throw new CancelledError(fileId);
    const base = { fileId, buffer, controller, encrypted: false };
    if (detection.kind === "unsupported") {
      const { legacy, reason } = detection;
      if (legacy === undefined) throw new UnsupportedFormatError(reason);
      return { ...base, kind: "legacy", format: legacy };
    }
    if (detection.kind === "encrypted-office") return this.readEncryptedOffice(input, controller);

    const { format } = detection;
    if (isOfficeFormat(format)) return { ...base, kind: "office", format };
    if (format !== "pdf") return { ...base, kind: "image", format };

    const source: PdfBytes = { fileId, buffer, ...(password !== undefined ? { password } : {}) };
    let pdf = buffer;
    let repaired: { readonly pages: number } | undefined;
    let inspected: ReturnType<typeof decodeInspectPdfOutput>;
    try {
      inspected = await this.inspect(source, signal);
    } catch (err: unknown) {
      if (input.repair !== true || signal.aborted || !isDamaged(err)) throw err;
      const rebuilt = await repairPdfFile(this.finalToolHost(), source, signal);
      pdf = rebuilt.pdf;
      repaired = { pages: rebuilt.pages };
      inspected = await this.inspect({ ...source, buffer: pdf }, signal);
    }
    // Otra copia: pdf.js se queda con el buffer que recibe.
    await this.options.engines.render.loadDocument(fileId, pdf.slice(0), password);
    const opened = inspected.encrypted && password !== undefined && password.length > 0;
    return {
      ...base,
      buffer: pdf,
      ...(repaired !== undefined ? { repaired } : {}),
      encrypted: opened,
      kind: "pdf",
      pageCount: inspected.pageCount,
      signed: inspected.signed,
      textlessPages: inspected.textlessPages,
      hiddenTextPages: inspected.hiddenTextPages,
      ...(opened ? { password } : {}),
      pageSizes: new Map(),
      cropCache: new Map(),
      formCache: {},
      scanCache: new Map(),
      corrections: new Map(),
    };
  }

  private async inspect(
    { fileId, buffer, password }: PdfBytes,
    signal: AbortSignal,
  ): Promise<ReturnType<typeof decodeInspectPdfOutput>> {
    const payload: InspectPdfInput = {
      tool: "inspect",
      documentId: fileId,
      buffer: buffer.slice(0),
      ...(password !== undefined ? { password } : {}),
    };
    const raw = await this.dispatch(
      "pdf-tool",
      payload,
      [payload.buffer],
      (ctx) => this.options.engines.convert.inspectPdf(payload, ctx),
      signal,
    );
    return decodeInspectPdfOutput(raw);
  }

  private async readEncryptedOffice(
    input: OpenFileInput,
    controller: AbortController,
  ): Promise<FileEntry> {
    const { fileId, password } = input;
    const payload: DecryptOfficeInput = {
      documentId: fileId,
      buffer: input.buffer.slice(0),
      ...(password !== undefined ? { password } : {}),
    };
    const raw = await this.dispatch(
      "decrypt-office",
      payload,
      [payload.buffer],
      (ctx) => this.options.engines.convert.decryptOffice(payload, ctx),
      controller.signal,
    );
    const { package: decrypted } = decodeDecryptOfficeOutput(raw);
    const detection = await detectSourceFormat(decrypted);
    if (detection.kind === "unsupported") throw new UnsupportedFormatError(detection.reason);
    if (detection.kind !== "supported" || !isOfficeFormat(detection.format)) {
      throw new UnsupportedFormatError("unknown");
    }
    return {
      fileId,
      buffer: decrypted,
      controller,
      encrypted: true,
      kind: "office",
      format: detection.format,
    };
  }

  // ─── Convertir ───

  private async toPdf(
    entry: FileEntry,
    { office, images }: { readonly office: OfficePdfOptions; readonly images: ImagePdfOptions },
    signal: AbortSignal,
  ): Promise<ArrayBuffer> {
    // Un PDF sale igual que entró.
    if (entry.kind === "pdf") return entry.buffer.slice(0);
    const { fileId } = entry;
    const { convert } = this.options.engines;
    if (entry.kind === "image") {
      const payload: ConvertImageInput = {
        documentId: fileId,
        buffer: entry.buffer.slice(0),
        sourceFormat: entry.format,
        page: images,
      };
      const raw = await this.dispatch(
        "convert-image",
        payload,
        [payload.buffer],
        (ctx) => convert.convertImage(payload, ctx),
        signal,
      );
      return decodeConvertOutput(raw).pdf;
    }
    const payload: OfficeToPdfInput = {
      documentId: fileId,
      buffer: entry.buffer.slice(0),
      sourceFormat: entry.format,
      options: office,
    };
    const raw = await this.dispatch(
      "office-to-pdf",
      payload,
      [payload.buffer],
      (ctx) => convert.officeToPdf(payload, ctx),
      signal,
    );
    return decodeConvertOutput(raw).pdf;
  }

  private async updateOffice(entry: FileEntry, signal: AbortSignal): Promise<FileToolOutput> {
    const { fileId } = entry;
    if (entry.kind !== "legacy") {
      throw new InvalidInputError("No es un formato viejo.", { fileId });
    }
    const payload: UpdateOfficeInput = {
      documentId: fileId,
      buffer: entry.buffer.slice(0),
      sourceFormat: entry.format,
    };
    const raw = await this.dispatch(
      "office-to-pdf",
      payload,
      [payload.buffer],
      (ctx) => this.options.engines.convert.updateOffice(payload, ctx),
      signal,
    );
    const { bytes } = decodeLayoutToFileOutput(raw);
    return { fileIds: [fileId], extension: UPDATED_FORMAT[entry.format], bytes };
  }

  /** Una imagen a otro formato; un TIFF de varias páginas da una por página. */
  private async recode(
    entry: FileEntry,
    format: RecodeFileInput["format"],
    signal: AbortSignal,
  ): Promise<ReadonlyArray<FileToolOutput>> {
    const { fileId } = entry;
    if (entry.kind !== "image") throw new InvalidInputError("No es una imagen.", { fileId });
    const payload: RecodeFileInput = {
      documentId: fileId,
      buffer: entry.buffer.slice(0),
      sourceFormat: entry.format,
      format,
    };
    const raw = await this.dispatch(
      "recode-image",
      payload,
      [payload.buffer],
      (ctx) => this.options.engines.convert.recodeFile(payload, ctx),
      signal,
    );
    const images = decodeRecodeFileOutput(raw);
    return images.map(({ bytes }, i) => ({
      fileIds: [fileId],
      extension: format === "jpeg" ? ("jpg" as const) : format,
      ...(images.length > 1 ? { part: { number: i + 1, total: images.length } } : {}),
      bytes,
    }));
  }

  private async merge(
    entries: ReadonlyArray<FileEntry>,
    converted: ReadonlyArray<FileToolOutput>,
    signal: AbortSignal,
  ): Promise<ArrayBuffer> {
    const sources = converted.map(({ bytes }, index) => {
      const entry = entries[index];
      const password = entry?.kind === "pdf" ? entry.password : undefined;
      return { buffer: bytes, ...(password !== undefined ? { password } : {}) };
    });
    const payload: MergePdfsInput = {
      tool: "merge",
      documentId: entries[0]?.fileId ?? "",
      sources,
    };
    const raw = await this.dispatch(
      "pdf-tool",
      payload,
      sources.map((source) => source.buffer),
      (ctx) => this.options.engines.convert.mergePdfs(payload, ctx),
      signal,
    );
    return decodeConvertOutput(raw).pdf;
  }

  // ─── De un PDF a otro formato ───

  private async fromPdf(
    entry: FileEntry,
    target: LayoutTarget,
    signal: AbortSignal,
    onReading: (reading: ReadingProgress) => void,
  ): Promise<Omit<FileToolOutput, "fileIds">> {
    const { fileId } = entry;
    if (entry.kind !== "pdf") {
      throw new InvalidInputError("Solo un PDF se puede pasar a otro formato.", { fileId });
    }
    const { pages } = await this.readPages(entry, target.format, signal, onReading);
    const payload: LayoutToFileInput = { documentId: fileId, pages, target };
    const raw = await this.dispatch(
      "layout-to-file",
      payload,
      imageBuffers(pages),
      (ctx) => this.options.engines.convert.layoutToFile(payload, ctx),
      signal,
    );
    const { bytes, imagePages, unreadPages } = decodeLayoutToFileOutput(raw);
    return {
      extension: target.format,
      bytes,
      ...(imagePages.length > 0 ? { imagePages } : {}),
      ...(unreadPages.length > 0 ? { unreadPages } : {}),
    };
  }

  /** Las páginas con sus palabras del OCR y sus dibujos, según a qué formato van. */
  private async readPages(
    entry: PdfFileEntry,
    format: LayoutTarget["format"],
    signal: AbortSignal,
    onReading: (reading: ReadingProgress) => void,
  ): Promise<ReadPdf> {
    const { fileId } = entry;
    const layouts = await this.readLayouts(entry, withPictures(format), signal);
    const words = await this.readScans(fileId, layouts, signal, onReading);
    const pages: LayoutPage[] = [];
    for (const layout of layouts) {
      // Las líneas de las tablas de un escaneo salen de la foto de la hoja. Un texto no las lleva.
      const photo = layout.needsOcr && (format === "xlsx" || format === "md");
      const page = photo
        ? await this.drawPage(fileId, withSheet(layout), SHEET_SCALE, signal)
        : await this.drawPage(fileId, layout, DRAWING_SCALE, signal);
      const ocrWords = words.get(layout.pageIndex);
      if (ocrWords !== undefined) pages.push({ ...page, ocrWords });
      else pages.push(layout.needsOcr ? { ...page, unread: true } : page);
    }
    return { layouts, pages };
  }

  private async readLayouts(
    entry: PdfBytes,
    images: boolean,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<PageLayout>> {
    const payload: ReadLayoutInput = {
      documentId: entry.fileId,
      buffer: entry.buffer.slice(0),
      ...(entry.password !== undefined ? { password: entry.password } : {}),
      images,
    };
    const raw = await this.dispatch(
      "pdf-layout",
      payload,
      [payload.buffer],
      (ctx) => this.options.engines.pdf.readLayout(payload, ctx),
      signal,
    );
    return decodePageLayouts(raw);
  }

  /**
   * Las palabras de las páginas con `needsOcr`. El OCR es el de la aplicación,
   * pero sus eventos van a un bus propio y sus palabras a una caché propia. La
   * página que no se puede leer no está en el resultado, y se informa con el archivo.
   * Lo leído se guarda hasta `close` (ADR-267), y sale con las correcciones (ADR-273).
   */
  private async readScans(
    fileId: string,
    layouts: ReadonlyArray<PageLayout>,
    signal: AbortSignal,
    onReading: (reading: ReadingProgress) => void,
  ): Promise<ReadonlyMap<number, ReadonlyArray<Word>>> {
    const { logger, config } = this.options;
    const { ocr, render } = this.options.engines;
    const { dpi: fullDpi, languages, maxLiveImageBytes } = config.ocr;
    // Al reparar, el archivo todavía no está abierto y no hay dónde guardar.
    const entry = this.files.get(fileId);
    const kept = entry?.kind === "pdf" ? entry.scanCache : new Map<number, ScannedPage>();
    const corrections = entry?.kind === "pdf" ? entry.corrections : undefined;
    const words = new Map<number, ReadonlyArray<Word>>();
    for (const { pageIndex, needsOcr } of layouts) {
      const read = kept.get(pageIndex);
      if (needsOcr && read !== undefined) {
        words.set(pageIndex, corrected(read.words, corrections?.get(pageIndex)));
      }
    }
    const sizes = new Map(layouts.map((layout) => [layout.pageIndex, layout]));
    const requests: ReadonlyArray<OcrPageRequest> = layouts
      .filter((layout) => layout.needsOcr && !words.has(layout.pageIndex))
      .map(({ pageIndex, width, height }) => {
        // Una hoja grande (A2 o más) baja los ppp hasta entrar en la memoria del OCR.
        const fits = Math.sqrt(maxLiveImageBytes / (width * height * 4)) * 72;
        const dpi = Math.min(fullDpi, SCAN_DPI, Math.floor(fits * 0.99));
        const scale = dpi / 72;
        const estimatedBytes = Math.ceil(width * scale) * Math.ceil(height * scale) * 4;
        return {
          documentId: fileId,
          pageIndex,
          dpi,
          languages,
          estimatedBytes,
          skipPhotoTurns: true,
        };
      });
    if (requests.length === 0) return words;
    // Leer escaneos es lo que más memoria pide: lo que no se usa mientras tanto se suelta.
    this.pdfPool?.releaseIdleWorkers();
    this.pool?.releaseIdleWorkers();

    const bus = createEventBus({ logger });
    // La hoja que agotó el plazo lo agota de nuevo: no se reintenta.
    const { workerPool } = config;
    const maxRetries = { ...workerPool.maxRetries, "ocr-page": 0 };
    const ctx: EngineContext = {
      ...this.contextFor(signal),
      bus,
      cache: new LruCache(),
      config: { ...config, workerPool: { ...workerPool, maxRetries } },
    };
    let done = 0;
    let failure: EngineError | undefined;
    const advance = (): void => {
      done += 1;
      onReading({ done, total: requests.length });
    };
    bus.on(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, advance);
    bus.on(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, ({ error }) => {
      const cause = EngineError.deserialize(error);
      // Un error que no es de esta hoja, como un modelo que falta, vale más.
      if (failure === undefined || UNREADABLE_PAGE.has(failure.code)) failure = cause;
      advance();
    });
    const produce: OcrImageProducer = (request, abortSignal) =>
      render.rasterizePage(fileId, request.pageIndex, request.dpi / 72, { ...ctx, abortSignal });

    try {
      const outputs = await ocr.processSession(requests, produce, ctx);
      const ofThePage = failure === undefined || UNREADABLE_PAGE.has(failure.code);
      if (!ofThePage || outputs.length + words.size === 0) {
        throw failure ?? new InvalidInputError("El OCR no leyó ninguna página.", { fileId });
      }
      for (const output of outputs) {
        const { pageIndex } = output;
        // Siempre está: el OCR devuelve páginas de `requests`, y cada una anotó su medida.
        const { width, height } = sizes.get(pageIndex) as PageLayout;
        words.set(pageIndex, output.words);
        kept.set(pageIndex, { pageIndex, width, height, words: output.words });
      }
      return words;
    } finally {
      ocr.releaseIdleWorkers();
      bus.dispose();
    }
  }

  /** La página con sus dibujos hechos imagen. La zona que no se puede dibujar se descarta. */
  private async drawPage(
    fileId: string,
    layout: PageLayout,
    scale: number,
    signal: AbortSignal,
  ): Promise<LayoutPage> {
    const { logger, engines } = this.options;
    const ctx = this.contextFor(signal);
    const drawings: BoundingBox[] = [];
    const drawingImages: EncodedPageImage[] = [];
    for (const bbox of layout.drawings) {
      const { pageIndex } = layout;
      try {
        drawingImages.push(await engines.render.rasterizePage(fileId, pageIndex, scale, ctx, bbox));
        drawings.push(bbox);
      } catch {
        if (signal.aborted) throw new CancelledError(fileId);
        logger.warn("No se pudo dibujar una zona de una página; se descarta.", {
          documentId: fileId,
          pageIndex,
        });
      }
    }
    return { layout: { ...layout, drawings }, drawingImages };
  }

  // ─── Las páginas de un PDF ───

  private pageToolHost(): PageToolHost<PdfFileEntry> {
    const { convert, render } = this.options.engines;
    return {
      convert,
      render,
      contextFor: (signal) => this.contextFor(signal),
      dispatch: (jobType, payload, transferList, run, signal) =>
        this.dispatch(jobType, payload, transferList, run, signal),
      cropBoxes: async (entry, crop, signal) =>
        (await this.boxesFor(entry, crop, signal)).map(({ bbox }) => bbox),
      pageImages: async (entry, signal) =>
        (await this.readLayouts(entry, true, signal)).flatMap((layout) =>
          layout.images.map(({ image }) => image),
        ),
    };
  }

  private finalToolHost(): FinalToolHost<PdfFileEntry> {
    return {
      ...this.pageToolHost(),
      readLayouts: (file, signal) => this.readLayouts(file, false, signal),
      readScans: (fileId, layouts, signal, onReading) =>
        this.readScans(fileId, layouts, signal, onReading),
    };
  }

  private async boxesFor(
    entry: PdfFileEntry,
    crop: PdfCrop,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<PageCrop>> {
    const margin = crop.mode === "margin" ? crop.points : undefined;
    if (margin !== undefined && (!Number.isFinite(margin) || margin < 0)) {
      throw new InvalidInputError("El margen no es válido.", { fileId: entry.fileId });
    }
    const key = `${crop.mode}:${margin ?? ""}`;
    let boxes = entry.cropCache.get(key);
    if (boxes === undefined) {
      // Sin `images` no vienen las cajas de las fotos, y el recorte las cortaría.
      const layouts = await this.readLayouts(entry, margin === undefined, signal);
      const kept = margin === undefined ? contentBoxes(layouts) : marginBoxes(layouts, margin);
      boxes = layouts.map(({ width, height }, i) => ({
        bbox: kept[i] ?? { x: 0, y: 0, width, height },
        width,
        height,
      }));
      entry.cropCache.set(key, boxes);
    }
    return boxes;
  }

  // ─── Pools ───

  private dispatch(
    jobType: WorkerJobType,
    payload: unknown,
    transferList: ReadonlyArray<ArrayBuffer>,
    run: (ctx: EngineContext) => Promise<unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { config } = this.options;
    const ctx = this.contextFor(signal);
    const { pdfWorkerFactory, workerFactory } = this.options;
    const pool =
      jobType === "pdf-layout"
        ? (this.pdfPool ??= this.createPool("file-tools-pdf", jobType, pdfWorkerFactory))
        : (this.pool ??= this.createPool("file-tools", "convert-image", workerFactory));
    return pool.dispatch<unknown>({
      run: () => run(ctx),
      signal,
      priority: 100,
      payload,
      jobType,
      transferList,
      maxRetriesOverride: config.workerPool.maxRetries[jobType],
    });
  }

  private createPool(
    poolKey: "file-tools" | "file-tools-pdf",
    jobType: WorkerJobType,
    workerFactory: WorkerFactory | undefined,
  ): WorkerPool {
    const { bus, logger, config } = this.options;
    return new WorkerPool({
      poolKey,
      jobType,
      size: 1,
      maxQueue: FILE_TOOLS_QUEUE_LIMIT,
      maxRetries: 0,
      baseRetryDelayMs: config.workerPool.baseRetryDelayMs,
      maxRetryDelayMs: config.workerPool.maxRetryDelayMs,
      idleDisposeMs: config.workerPool.idleDisposeMs,
      bus,
      logger,
      ...(workerFactory !== undefined ? { workerFactory } : {}),
    });
  }

  /** Termina los workers, o los deja marcados si un `open` todavía los necesita. */
  private releaseWorker(): void {
    this.workerIsStale = this.opening.size > 0;
    if (this.workerIsStale) return;
    this.pdfPool?.dispose();
    this.pdfPool = undefined;
    this.pool?.dispose();
    this.pool = undefined;
  }

  // ─── Entradas ───

  private contextFor(signal: AbortSignal): EngineContext {
    const { bus, logger, cache, config } = this.options;
    return { bus, logger, cache, config, abortSignal: signal };
  }

  private assertUsable(): void {
    if (this.disposed) throw new InvalidInputError("«Convertir archivos» ya está cerrado.");
  }

  private validateOpenInput(input: OpenFileInput): void {
    if (input == null || typeof input.fileId !== "string" || input.fileId.length === 0) {
      throw new InvalidInputError("fileId vacío.");
    }
    if (!(input.buffer instanceof ArrayBuffer) || input.buffer.byteLength === 0) {
      throw new InvalidInputError("buffer vacío.", { fileId: input.fileId });
    }
  }

  private requireFile(fileId: string): FileEntry {
    const entry = this.files.get(fileId);
    if (entry === undefined) {
      throw new InvalidInputError("No hay un archivo abierto con ese fileId.", { fileId });
    }
    return entry;
  }

  private requirePdfs(entries: ReadonlyArray<FileEntry>): ReadonlyArray<PdfFileEntry> {
    return entries.map((entry) => {
      if (entry.kind !== "pdf") {
        throw new InvalidInputError("Solo un PDF sirve para esto.", { fileId: entry.fileId });
      }
      return entry;
    });
  }

  /** El PDF abierto, sin una conversión en curso. */
  private requireIdlePdf(fileId: string): PdfFileEntry {
    this.assertUsable();
    if (this.active !== undefined) {
      throw new InvalidInputError("Ya hay una conversión en curso.");
    }
    const entry = this.requireFile(fileId);
    if (entry.kind !== "pdf") {
      throw new InvalidInputError("Solo un PDF sirve para esto.", { fileId });
    }
    return entry;
  }

  private validateRequest(request: FileToolRequest): ReadonlyArray<FileEntry> {
    if (request?.fileIds == null || request.fileIds.length === 0) {
      throw new InvalidInputError("Pedido de conversión sin archivos.");
    }
    return request.fileIds.map((fileId) => this.requireFile(fileId));
  }
}
