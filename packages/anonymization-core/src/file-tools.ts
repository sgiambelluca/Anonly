/**
 * `IFileTools`: el puerto de la pantalla «Convertir archivos» (ADR-257,
 * `Contracts.md` §3.6, `Orchestrator.md` §6.1). Va aparte del Orchestrator: no
 * comparten estado, no crea un `Document`, no tiene etapas y no emite eventos de
 * pipeline.
 *
 * Los trabajos corren en un pool propio (`file-tools`, un worker con el código
 * del de `convert`), que se termina al final de cada `run` para devolver la
 * memoria de LibreOffice. Lo que se retiene nunca se transfiere: cada despacho
 * lleva una copia. La contraseña de un Office no se guarda (ADR-242 §3) y la de
 * un PDF vive solo mientras el archivo está abierto; ninguna va a un log ni a un
 * error.
 */

import {
  decodeConvertOutput,
  decodeDecryptOfficeOutput,
  decodeInspectPdfOutput,
  type ConvertEngine,
  type ConvertImageInput,
  type DecryptOfficeInput,
  type InspectPdfInput,
  type MergePdfsInput,
  type OfficeToPdfInput,
} from "@anonly/convert-engine";
import type { RenderEngine } from "@anonly/render-engine";
import {
  CancelledError,
  EngineError,
  EngineErrorCode,
  InvalidInputError,
  isEngineErrorCode,
  UnsupportedFormatError,
  type EncodedPageImage,
  type EngineConfig,
  type EngineContext,
  type FileToolFailure,
  type FileToolOutput,
  type FileToolRequest,
  type FileToolResult,
  type FileToolRunOptions,
  type ICache,
  type IEventBus,
  type IFileTools,
  type ILogger,
  type OfficePdfOptions,
  type OpenedFile,
  type OpenFileInput,
  type SourceFormat,
  type WorkerFactory,
  type WorkerJobType,
} from "@anonly/shared";

import { detectSourceFormat } from "./source-format.js";
import { WorkerPool } from "./worker-pool.js";

/**
 * Cola del pool `file-tools`. No es una clave de `maxQueuePerPool`
 * (`Contracts.md` §6): pasarla solo emite `WORKER_POOL_SATURATED`.
 */
const FILE_TOOLS_QUEUE_LIMIT = 8;

export interface FileToolsOptions {
  readonly bus: IEventBus;
  readonly logger: ILogger;
  readonly cache: ICache;
  readonly config: EngineConfig;
  readonly engines: { readonly convert: ConvertEngine; readonly render: RenderEngine };
  /** La factory del worker `convert`. Ausente => in-process. */
  readonly workerFactory?: WorkerFactory;
}

interface PageSize {
  readonly width: number;
  readonly height: number;
}

type ImageFormat = Exclude<SourceFormat, "pdf" | "docx" | "xlsx" | "pptx">;
type OfficeFormat = Extract<SourceFormat, "docx" | "xlsx" | "pptx">;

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
        readonly password?: string;
        /** El tamaño en puntos de las páginas que ya se miraron. */
        readonly pageSizes: Map<number, PageSize>;
      }
    | { readonly kind: "image"; readonly format: ImageFormat }
    | { readonly kind: "office"; readonly format: OfficeFormat }
  );

interface ActiveRun {
  readonly controller: AbortController;
  readonly fileIds: ReadonlySet<string>;
}

function isOfficeFormat(format: SourceFormat): format is OfficeFormat {
  return format === "docx" || format === "xlsx" || format === "pptx";
}

function formatOf(entry: FileEntry): SourceFormat {
  return entry.kind === "pdf" ? "pdf" : entry.format;
}

function describeFile(entry: FileEntry): OpenedFile {
  return {
    fileId: entry.fileId,
    sourceFormat: formatOf(entry),
    ...(entry.kind === "pdf" ? { pageCount: entry.pageCount } : {}),
    ...(entry.kind === "pdf" && entry.signed ? { signed: true as const } : {}),
    ...(entry.encrypted ? { encrypted: true as const } : {}),
  };
}

function asEngineError(err: unknown): EngineError {
  if (err instanceof EngineError) return err;
  return new InvalidInputError(err instanceof Error ? err.message : String(err));
}

export class FileTools implements IFileTools {
  private readonly files = new Map<string, FileEntry>();
  private readonly opening = new Map<string, AbortController>();
  private active: ActiveRun | undefined;
  private pool: WorkerPool | undefined;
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

  async run(request: FileToolRequest, options?: FileToolRunOptions): Promise<FileToolResult> {
    this.assertUsable();
    if (this.active !== undefined) {
      throw new InvalidInputError("Ya hay una conversión en curso.");
    }
    const entries = this.validateRequest(request);
    // El paso 2 de ADR-258 §9 todavía no está implementado.
    if (request.kind !== "to-pdf" && request.kind !== "merge-pdf") {
      throw new InvalidInputError("Pedido de conversión desconocido.");
    }
    if (options?.signal?.aborted === true) throw new CancelledError();

    const controller = new AbortController();
    const { signal } = controller;
    const forwardAbort = (): void => controller.abort();
    options?.signal?.addEventListener("abort", forwardAbort, { once: true });
    // Cancelar mata el worker: LibreOffice no se puede interrumpir a mitad de un archivo.
    signal.addEventListener(
      "abort",
      () => {
        if (this.opening.size === 0) this.releaseWorker();
      },
      { once: true },
    );
    this.active = { controller, fileIds: new Set(request.fileIds) };

    try {
      const converted: FileToolOutput[] = [];
      const failures: FileToolFailure[] = [];
      for (const [index, entry] of entries.entries()) {
        if (signal.aborted) throw new CancelledError();
        const { fileId } = entry;
        let failed = false;
        try {
          const bytes = await this.toPdf(entry, request.office, signal);
          converted.push({ fileIds: [fileId], extension: "pdf", bytes });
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
      if (request.kind === "to-pdf") return { outputs: converted, failures };
      // Nunca un PDF incompleto.
      if (failures.length > 0) return { outputs: [], failures };
      const merged = await this.merge(entries, converted, signal);
      return {
        outputs: [{ fileIds: [...request.fileIds], extension: "pdf", bytes: merged }],
        failures,
      };
    } catch (err: unknown) {
      if (signal.aborted) throw new CancelledError();
      throw err;
    } finally {
      options?.signal?.removeEventListener("abort", forwardAbort);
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
  }

  // ─── Abrir ───

  private async read(input: OpenFileInput, controller: AbortController): Promise<FileEntry> {
    const { fileId, buffer, password } = input;
    const { signal } = controller;
    const detection = await detectSourceFormat(buffer);
    if (signal.aborted) throw new CancelledError(fileId);
    if (detection.kind === "unsupported") throw new UnsupportedFormatError(detection.reason);
    if (detection.kind === "encrypted-office") return this.readEncryptedOffice(input, controller);

    const { format } = detection;
    const base = { fileId, buffer, controller, encrypted: false };
    if (isOfficeFormat(format)) return { ...base, kind: "office", format };
    if (format !== "pdf") return { ...base, kind: "image", format };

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
    const inspected = decodeInspectPdfOutput(raw);
    // Otra copia: pdf.js se queda con el buffer que recibe.
    await this.options.engines.render.loadDocument(fileId, buffer.slice(0), password);
    const opened = inspected.encrypted && password !== undefined && password.length > 0;
    return {
      ...base,
      encrypted: opened,
      kind: "pdf",
      pageCount: inspected.pageCount,
      signed: inspected.signed,
      ...(opened ? { password } : {}),
      pageSizes: new Map(),
    };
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
    office: OfficePdfOptions,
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

  // ─── Pool ───

  private dispatch(
    jobType: WorkerJobType,
    payload: unknown,
    transferList: ReadonlyArray<ArrayBuffer>,
    run: (ctx: EngineContext) => Promise<unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { config } = this.options;
    const ctx = this.contextFor(signal);
    return this.getPool().dispatch<unknown>({
      run: () => run(ctx),
      signal,
      priority: 100,
      payload,
      jobType,
      transferList,
      maxRetriesOverride: config.workerPool.maxRetries[jobType],
    });
  }

  private getPool(): WorkerPool {
    const { bus, logger, config, workerFactory } = this.options;
    return (this.pool ??= new WorkerPool({
      poolKey: "file-tools",
      jobType: "convert-image",
      size: 1,
      maxQueue: FILE_TOOLS_QUEUE_LIMIT,
      maxRetries: 0,
      baseRetryDelayMs: config.workerPool.baseRetryDelayMs,
      maxRetryDelayMs: config.workerPool.maxRetryDelayMs,
      idleDisposeMs: config.workerPool.idleDisposeMs,
      bus,
      logger,
      ...(workerFactory !== undefined ? { workerFactory } : {}),
    }));
  }

  /** Termina el worker, o lo deja marcado si un `open` todavía lo necesita. */
  private releaseWorker(): void {
    this.workerIsStale = this.opening.size > 0;
    if (this.workerIsStale) return;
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

  private validateRequest(request: FileToolRequest): ReadonlyArray<FileEntry> {
    if (request?.fileIds == null || request.fileIds.length === 0) {
      throw new InvalidInputError("Pedido de conversión sin archivos.");
    }
    return request.fileIds.map((fileId) => this.requireFile(fileId));
  }
}
