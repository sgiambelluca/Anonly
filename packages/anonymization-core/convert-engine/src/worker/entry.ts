/**
 * ConvertWorker — entry-point que corre `ConvertEngine` (`convertImage`,
 * `decryptOffice`, `convertOffice`, y los de «Convertir archivos») dentro de un Web Worker de SO real
 * (ADR-239 §1, ADR-240 §2, ADR-242 §1, `05_Worker_Architecture.md` §1.1). Un
 * solo worker acepta `convert-image`, `decrypt-office`, `convert-office`,
 * `align-docx`, `office-to-pdf`, `pdf-tool`, `layout-to-file`, `recode-image` y `compare-files` (`extraJobTypes`);
 * `ctx.jobType` dice cuál llegó.
 * Es pura mensajería: envuelve el motor real sin tocar su lógica (patrón de
 * ADR-036 §3 y de `pdf-engine`).
 *
 * - Bus puente: cada `ctx.bus.emit` del motor (`CONVERSION_PAGE_FINISHED`)
 *   viaja como `EVENT` al host, que lo re-emite en el bus real (ADR-013 §6).
 * - Logger puente: cada `ctx.logger.*` viaja como `LOG`.
 * - `AbortSignal` por job: lo aporta `startWorkerEntry` (ADR-128), abortado al
 *   recibir `CANCEL`.
 * - Config: `WorkerPool` no manda `INIT` con la config real todavía (gap
 *   conocido de ADR-036 §2, el mismo de `pdf-engine`): el worker arranca con
 *   los defaults de `Contracts.md` §6, y si el host llega a mandar `INIT`, se
 *   re-inicializa con la config real. Hasta entonces los overrides de
 *   `convert.*`, `pdf.maxPageCount` y los `timeouts` de los tres trabajos valen solo
 *   en el camino in-process.
 *
 * Con `ConvertEngine` corriendo el motor completo, el resultado es un
 * `ConvertOutput` cuyo PDF se transfiere (cero copias) al host.
 */

import {
  DEFAULT_DETECTION_CONFIG,
  IMAGE_MAX_PIXELS,
  IMAGE_MAX_SIDE,
  postWorkerMessage,
  startWorkerEntry,
  type EngineConfig,
  type EngineContext,
  type ICache,
  type IEventBus,
  type ILogger,
  type LogLevel,
  type Serializable,
  type WorkerCapabilities,
} from "@anonly/shared";

import { ConvertEngine } from "../convert.engine.js";
import type {
  AlignDocxInput,
  CompareFilesInput,
  ConvertImageInput,
  ConvertOfficeInput,
  DecryptOfficeInput,
  EditPdfInput,
  InspectPdfInput,
  LayoutToFileInput,
  MergePdfsInput,
  PdfSourceInput,
  OfficeToPdfInput,
  RecodeFileInput,
  RecodeImageInput,
  SplitPointsInput,
  UpdateOfficeInput,
} from "../convert.types.js";

const WORKER_CAPABILITIES: WorkerCapabilities = { maxPageBatchSize: 1 };

/**
 * Defaults de `Contracts.md` §6. El motor lee `pdf.maxPageCount`,
 * `convert.*` y `workerPool.timeouts["convert-image"]`; el resto son
 * placeholders estructuralmente válidos que nunca lee.
 */
function buildLocalDefaultConfig(): EngineConfig {
  return {
    workerPool: {
      pdfPoolSize: 1,
      ocrPoolSize: 1,
      nerPoolSize: 1,
      renderPoolSize: 1,
      maxQueuePerPool: { pdf: 32, ocr: 8, ner: 8, render: 32 },
      timeouts: {
        "pdf-parse": 30_000,
        "ocr-page": 60_000,
        "ocr-orient": 60_000,
        "ner-page": 20_000,
        "render-page": 10_000,
        "export-page": 30_000,
        "convert-image": 30_000,
        "convert-office": 120_000,
        "decrypt-office": 60_000,
        "align-docx": 60_000,
        "office-to-pdf": 120_000,
        "pdf-tool": 120_000,
        "pdf-layout": 30_000,
        "layout-to-file": 120_000,
        "recode-image": 30_000,
        "compare-files": 120_000,
      },
      maxRetries: {
        "pdf-parse": 1,
        "ocr-page": 2,
        "ocr-orient": 0,
        "ner-page": 1,
        "render-page": 1,
        "export-page": 1,
        "convert-image": 0,
        "convert-office": 0,
        "decrypt-office": 0,
        "align-docx": 0,
        "office-to-pdf": 0,
        "pdf-tool": 0,
        "pdf-layout": 0,
        "layout-to-file": 0,
        "recode-image": 0,
        "compare-files": 0,
      },
      baseRetryDelayMs: 250,
      maxRetryDelayMs: 2000,
      cancelSlaMs: 200,
      idleDisposeMs: 60_000,
      nerIdleDisposeMs: 15_000,
    },
    pdf: { maxPageCount: 10_000 },
    ner: {
      modelId: "Xenova/bert-base-multilingual-cased-ner-hrl",
      quantization: "q8",
      confidenceThreshold: 0.7,
      batchSize: 256,
      enabled: true,
    },
    ocr: {
      languages: ["spa", "eng"],
      dpi: 300,
      maxLiveImageBytes: 128 * 1024 * 1024,
      readHiddenLayer: false,
    },
    grouping: { similarityThreshold: 0.88, minAliasFrequency: 1 },
    render: { previewScale: 1, fullScale: 2.08, jpegQuality: 0.85, cachePages: 16 },
    export: { defaultDpi: 150, defaultImageFormat: "jpeg", defaultJpegQuality: 0.85 },
    detection: DEFAULT_DETECTION_CONFIG,
    convert: {
      maxImagePixels: IMAGE_MAX_PIXELS,
      maxImageSide: IMAGE_MAX_SIDE,
      docxCloseWorkerChars: 0,
      docxMaxChars: 4_000_000,
    },
  };
}

/**
 * Bus puente (ADR-036 §3): el motor nunca se suscribe (§8), así que `on`,
 * `once` y `off` son no-ops. `emit` y `emitAsync` serializan el evento como
 * `EVENT` hacia el host. Exportada para testear la bridge aislada.
 */
export function createBridgeBus(): IEventBus {
  return {
    on: () => () => undefined,
    once: () => () => undefined,
    off: () => undefined,
    emit: (channel, event, payload) => {
      postWorkerMessage({ type: "EVENT", channel, event, payload });
    },
    emitAsync: (channel, event, payload) => {
      postWorkerMessage({ type: "EVENT", channel, event, payload });
      return Promise.resolve();
    },
  };
}

/** Logger puente: cada llamada viaja como `LOG`; el host la traduce a su `ctx.logger`. */
function createBridgeLogger(): ILogger {
  const send = (
    level: LogLevel,
    message: string,
    meta?: Readonly<Record<string, unknown>>,
  ): void => {
    if (meta !== undefined) {
      // Cast de frontera de transporte (ADR-019/ADR-036 §3): ILogger recibe
      // Record<string, unknown>, WorkerOutbound.LOG.meta es Serializable. Los
      // callers de ctx.logger en este motor solo pasan datos planos.
      postWorkerMessage({ type: "LOG", level, message, meta: meta as Serializable });
    } else {
      postWorkerMessage({ type: "LOG", level, message });
    }
  };
  return {
    debug: (message, meta) => send("debug", message, meta),
    info: (message, meta) => send("info", message, meta),
    warn: (message, meta) => send("warn", message, meta),
    error: (message, meta) => send("error", message, meta),
  };
}

/** Cache local: el motor no la lee; solo satisface el tipo de `EngineContext`. */
export function createLocalCache(): ICache {
  const store = new Map<string, unknown>();
  return {
    get: <T>(key: string): T | undefined => store.get(key) as T | undefined,
    set: (key, value) => {
      store.set(key, value);
    },
    delete: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    get size() {
      return store.size;
    },
    get bytes() {
      return 0;
    },
  };
}

const bridgeBus = createBridgeBus();
const bridgeLogger = createBridgeLogger();
const localCache = createLocalCache();

let engineConfig: EngineConfig = buildLocalDefaultConfig();
const engine = new ConvertEngine();

function buildInitContext(abortSignal: AbortSignal): EngineContext {
  return {
    bus: bridgeBus,
    logger: bridgeLogger,
    cache: localCache,
    abortSignal,
    config: engineConfig,
  };
}

let engineInitialized: Promise<void> = engine.init(buildInitContext(new AbortController().signal));

startWorkerEntry({
  workerId: "convert",
  jobType: "convert-image",
  extraJobTypes: [
    "decrypt-office",
    "convert-office",
    "align-docx",
    "office-to-pdf",
    "pdf-tool",
    "layout-to-file",
    "recode-image",
    "compare-files",
  ],
  capabilities: WORKER_CAPABILITIES,
  ready: engineInitialized,

  applyConfig(config) {
    // Cast de frontera de transporte (ADR-019): `INIT.config` es `unknown` a
    // este nivel; el entry-point de cada motor lo afina a su propio tipo.
    engineConfig = config as EngineConfig;
    engineInitialized = engine.init(buildInitContext(new AbortController().signal));
    return engineInitialized;
  },

  async run(payload, ctx) {
    await engineInitialized;
    // Cast de frontera de transporte (ADR-019): `RUN.payload` es `unknown`; el
    // host manda el input del trabajo que corresponde (el spec del motor, §6).
    const engineCtx = buildInitContext(ctx.abortSignal);
    switch (ctx.jobType) {
      case "decrypt-office":
        return engine.decryptOffice(payload as DecryptOfficeInput, engineCtx);
      case "convert-office":
        return engine.convertOffice(payload as ConvertOfficeInput, engineCtx);
      case "align-docx":
        return engine.alignDocx(payload as AlignDocxInput, engineCtx);
      case "office-to-pdf":
        // Pasar a PDF trae `options`; pasar al formato actual, no (§6.20).
        return "options" in (payload as object)
          ? engine.officeToPdf(payload as OfficeToPdfInput, engineCtx)
          : engine.updateOffice(payload as UpdateOfficeInput, engineCtx);
      case "pdf-tool": {
        // Las operaciones del mismo trabajo (ADR-257 y ADR-258 §9): editar y cortar por
        // peso se distinguen por su forma; las demás traen `tool`.
        const toolInput = payload as
          | InspectPdfInput
          | MergePdfsInput
          | EditPdfInput
          | SplitPointsInput
          | (PdfSourceInput & { readonly tool: "extract" })
          | (PdfSourceInput & { readonly tool: "repair" })
          | (PdfSourceInput & { readonly tool: "pdfa-check" })
          | (PdfSourceInput & { readonly tool: "fields" });
        if ("edit" in toolInput) return engine.editPdf(toolInput, engineCtx);
        if ("maxBytes" in toolInput) return engine.splitPoints(toolInput, engineCtx);
        if (toolInput.tool === "extract") return engine.extractImages(toolInput, engineCtx);
        if (toolInput.tool === "repair") return engine.repairPdf(toolInput, engineCtx);
        if (toolInput.tool === "pdfa-check") return engine.checkPdfa(toolInput, engineCtx);
        if (toolInput.tool === "fields") return engine.readFormFields(toolInput, engineCtx);
        return toolInput.tool === "merge"
          ? engine.mergePdfs(toolInput, engineCtx)
          : engine.inspectPdf(toolInput, engineCtx);
      }
      case "recode-image":
        return "sourceFormat" in (payload as object)
          ? engine.recodeFile(payload as RecodeFileInput, engineCtx)
          : engine.recodeImage(payload as RecodeImageInput, engineCtx);
      case "compare-files":
        return engine.compareFiles(payload as CompareFilesInput, engineCtx);
      case "layout-to-file":
        return engine.layoutToFile(payload as LayoutToFileInput, engineCtx);
      default:
        return engine.convertImage(payload as ConvertImageInput, engineCtx);
    }
  },

  // El PDF (o el paquete en claro) se transfiere al host: ya no lo mira nadie más acá.
  transferablesOf(result) {
    const candidate = result as Readonly<Record<string, unknown>> | null;
    const out: ArrayBuffer[] = [];
    // `recodeFile` devuelve las imágenes sueltas; `compareFiles`, diferencias, sin `bytes`.
    const images = Array.isArray(result) ? result : candidate?.["images"];
    if (Array.isArray(images)) {
      for (const { bytes } of images as ReadonlyArray<{ readonly bytes?: ArrayBuffer }>) {
        if (bytes !== undefined) out.push(bytes);
      }
    }
    const parts = candidate?.["parts"];
    if (Array.isArray(parts)) {
      for (const part of parts as ReadonlyArray<{ readonly pdf: ArrayBuffer }>) out.push(part.pdf);
    }
    for (const key of [
      "pdf",
      "package",
      "cleanPackage",
      "alignment",
      "extraPdf",
      "mergedPdf",
      "bytes",
    ]) {
      const value = candidate?.[key];
      if (value instanceof ArrayBuffer) out.push(value);
    }
    return out;
  },

  dispose() {
    void engine.dispose();
  },
});
