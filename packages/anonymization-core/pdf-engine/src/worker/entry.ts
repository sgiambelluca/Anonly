/**
 * PdfWorker — entry-point que corre `PdfEngine.process()` dentro de un Web
 * Worker de SO real (ADR-036 §3; `architecture/05_Worker_Architecture.md`
 * §7.1). Envuelve el motor real sin modificar su lógica interna (ADR-013 §6):
 * este archivo es pura mensajería.
 *
 * - Bus puente: cada `ctx.bus.emit(channel, event, payload)` del motor viaja
 *   como mensaje `EVENT` al host; el host-bridge genérico (`WorkerPool`,
 *   PR11, `packages/anonymization-core/src/worker-pool.ts`) lo re-emite en el
 *   bus real (ADR-013 §6: "los eventos observables se emiten siempre en
 *   host"). `PdfEngine` nunca se suscribe al bus (ADR-014, invariante
 *   contractual): `on`/`once`/`off` son no-ops seguros acá.
 * - Logger puente: cada llamada a `ctx.logger.*` viaja como mensaje `LOG`; el
 *   host ya la traduce a `ctx.logger` real (`toLogMeta` en `worker-pool.ts`).
 * - Cache local: `PdfEngine` no lee `ctx.cache`; esta implementación solo
 *   satisface el tipo de `EngineContext`.
 * - `AbortSignal` por job: un `AbortController` por `jobId`/`signalId`
 *   (`WorkerPool.dispatchRemote` usa `signalId === jobId`), abortado al
 *   recibir `CANCEL`.
 *
 * Handshake INIT (ver ADR-036 §2): `WorkerPool` (PR11) despacha `RUN` directo
 * sin enviar `INIT` primero ("RUN ya se encola sin esperar READY" —
 * `worker-pool.ts#handleWorkerMessage`). Este entry-point se auto-inicializa
 * al cargar el módulo con los defaults documentados en `Contracts.md` §6
 * (`maxPageCount = 10000`, `workerPool.timeouts["pdf-parse"] = 30000` — los
 * únicos dos campos que `PdfEngine.init()`/`.process()` leen) para no
 * depender de ese mensaje. Si el host llega a enviar `INIT` en el futuro, el
 * motor se re-inicializa con la config real (`handleInit`). Gap conocido, no
 * bloqueante: overrides de esos dos valores vía `createCore(config)` no
 * llegan a este worker mientras `WorkerPool` no transporte `INIT` con la
 * config real — ningún E2E de este hito los ejercita (ver informe del PR).
 *
 * Con `fuseOcrPage` como función pura sin estado retenido (ADR-041), este
 * worker solo envuelve `process()`: no hay una segunda "puerta" de entrada al
 * motor que rutear (la fusión corre host-side, síncrona, en el Orchestrator).
 *
 * **El ciclo de vida del entry-point lo aporta `startWorkerEntry`**
 * (`@anonly/shared`, ADR-128): el `Map` de `AbortController` por `signalId`, el
 * guard de `jobType`, el mapeo de errores que cruzan la frontera, la limpieza
 * y el `READY`. Este worker es el único que difiere **también** el `READY`
 * eager (`ready`), porque corre el motor real y no puede declararse listo
 * antes que él; y el único que usa `postWorkerMessage` directo, para el puente
 * de `EVENT`/`LOG` que se arma una vez y no pertenece a ningún job.
 */
import {
  DEFAULT_DETECTION_CONFIG,
  postWorkerMessage,
  startWorkerEntry,
  type EngineConfig,
  type EngineContext,
  type ICache,
  type IEventBus,
  type ILogger,
  type LogLevel,
  type PdfParsePayload,
  type ReadExportedTextPayload,
  type Serializable,
  type WorkerCapabilities,
} from "@anonly/shared";
import { GlobalWorkerOptions } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

import { PdfEngine } from "../pdf.engine.js";
import type { PdfEngineInput, ReadLayoutInput } from "../pdf.types.js";

/**
 * `pdfjs-dist` spawnea su propio Worker interno para `getDocument()` salvo
 * que `GlobalWorkerOptions.workerSrc` esté configurado (si no, rechaza con
 * `Error: No "GlobalWorkerOptions.workerSrc" specified.` — reclasificado por
 * `pdf.engine.ts` como `PdfInvalidError`/`PDF_INVALID`, indistinguible en la
 * UI de un PDF corrupto real; mismo hallazgo que `apps/react-client/src/main.tsx`
 * documentó para el hilo principal). Cada Worker tiene su **propio** scope
 * global — el `GlobalWorkerOptions.workerSrc` que `main.tsx` configura en el
 * hilo principal no alcanza acá: este entry-point importa su propia instancia
 * de `pdfjs-dist` y necesita su propia asignación, antes de cualquier
 * `PdfEngine.init()`/`.process()`. El import `?url` solo lo resuelve Vite
 * (este archivo es el único de `pdf-engine` que Vite bundlea, ADR-036 §2) —
 * ver `worker/vite-worker-env.d.ts` para el ambient del tipo.
 */
GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function isReadExportedTextPayload(payload: unknown): payload is ReadExportedTextPayload {
  return typeof payload === "object" && payload !== null && "readExportedText" in payload;
}

const WORKER_CAPABILITIES: WorkerCapabilities = { maxPageBatchSize: 8 };

/**
 * Defaults documentados en `Contracts.md` §6 — únicos dos campos que
 * `PdfEngine` lee de `EngineConfig` (`pdf.maxPageCount`,
 * `workerPool.timeouts["pdf-parse"]`). El resto son placeholders
 * estructuralmente válidos, nunca leídos por `PdfEngine` (ver nota de
 * cabecera sobre el handshake INIT).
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
      maxImagePixels: 50_000_000,
      maxImageSide: 16_384,
      docxCloseWorkerChars: 0,
      docxMaxChars: 4_000_000,
    },
  };
}

/**
 * Bus puente (ADR-036 §3): `PdfEngine` nunca se suscribe al bus (ADR-014) —
 * `on`/`once`/`off` son no-ops seguros. `emit`/`emitAsync` serializan el
 * evento como mensaje `EVENT` hacia el host. Exportada (además de usarse acá)
 * para poder testear la implementación de la bridge de forma aislada
 * (`__tests__/worker-entry.test.ts`) — `entry.ts` ya es su propio boundary
 * público (subpath `"./worker"`, ADR-036 §2), no pasa por `index.ts`.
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

/**
 * Logger puente (ADR-036 §3): cada llamada viaja como mensaje `LOG`; el host
 * ya la traduce a `ctx.logger` real (`worker-pool.ts#toLogMeta`).
 */
function createBridgeLogger(): ILogger {
  const send = (
    level: LogLevel,
    message: string,
    meta?: Readonly<Record<string, unknown>>,
  ): void => {
    if (meta !== undefined) {
      // Cast de frontera de transporte (ADR-019/ADR-036 §3): ILogger recibe
      // Record<string, unknown>, WorkerOutbound.LOG.meta es Serializable. Los
      // callers reales de ctx.logger en pdf.engine.ts solo pasan datos planos.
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

/**
 * Cache local (ADR-036 §3): `PdfEngine` no la lee; solo satisface el tipo de
 * `EngineContext`. Exportada por el mismo motivo que `createBridgeBus`.
 */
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
const engine = new PdfEngine();

function buildInitContext(): EngineContext {
  return {
    bus: bridgeBus,
    logger: bridgeLogger,
    cache: localCache,
    abortSignal: new AbortController().signal,
    config: engineConfig,
  };
}

let engineInitialized: Promise<void> = engine.init(buildInitContext());

startWorkerEntry({
  workerId: "pdf",
  jobType: "pdf-parse",
  // ADR-257 §5: la forma de las páginas, en la instancia del pool "file-tools-pdf".
  extraJobTypes: ["pdf-layout"],
  capabilities: WORKER_CAPABILITIES,

  /*
   * El `READY` eager espera a que el motor esté inicializado: este worker
   * corre el motor REAL (ADR-036 §3), no un kernel sin init, así que
   * declararse listo antes sería mentir sobre el handshake.
   */
  ready: engineInitialized,

  applyConfig(config) {
    // Cast de frontera de transporte (ADR-019): `INIT.config` es `unknown` a
    // este nivel; el entry-point de cada motor lo afina a su propio tipo.
    engineConfig = config as EngineConfig;
    engineInitialized = engine.init(buildInitContext());
    // Devolverla es lo que hace que el `READY` de este `INIT` espere al motor
    // (ADR-128): la factory postea recién cuando resuelve.
    return engineInitialized;
  },

  async run(payload, ctx) {
    await engineInitialized;

    // PDF_Engine.md §6.1: el trabajo "pdf-layout" lleva un ReadLayoutInput.
    if (ctx.jobType === "pdf-layout") {
      return engine.readLayout(payload as ReadLayoutInput, {
        bus: bridgeBus,
        logger: bridgeLogger,
        cache: localCache,
        abortSignal: ctx.abortSignal,
        config: engineConfig,
      });
    }

    // ADR-244 §7: la relectura del PDF con texto viaja bajo el mismo jobType
    // "pdf-parse" y se distingue por forma (tiene `readExportedText`).
    if (isReadExportedTextPayload(payload)) {
      return engine.readExportedText(payload.buffer, {
        bus: bridgeBus,
        logger: bridgeLogger,
        cache: localCache,
        abortSignal: ctx.abortSignal,
        config: engineConfig,
      });
    }

    // Cast de frontera de transporte (ADR-019): `RUN.payload` es `unknown` a
    // este nivel; el entry-point de cada motor lo afina a su propio tipo
    // (PdfParsePayload, `03_Data_Model.md` §18).
    const parsePayload = payload as PdfParsePayload;
    const input: PdfEngineInput = {
      documentId: parsePayload.documentId,
      buffer: parsePayload.buffer,
      sourceFormat: parsePayload.sourceFormat,
      readHiddenLayer: parsePayload.readHiddenLayer,
      ...(parsePayload.pageIndexOffset !== undefined
        ? { pageIndexOffset: parsePayload.pageIndexOffset }
        : {}),
      ...(parsePayload.pageOrigin !== undefined ? { pageOrigin: parsePayload.pageOrigin } : {}),
      ...(parsePayload.password !== undefined ? { password: parsePayload.password } : {}),
    };
    const engineCtx: EngineContext = {
      bus: bridgeBus,
      logger: bridgeLogger,
      cache: localCache,
      abortSignal: ctx.abortSignal,
      config: engineConfig,
    };

    // ADR-042: COMPLETED.result es unknown a nivel de transporte — el
    // host-bridge consumidor afina el tipo concreto.
    return engine.process(input, engineCtx);
  },

  dispose() {
    void engine.dispose();
  },
});
