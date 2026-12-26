/**
 * `PipelineOrchestrator` — secuencia las etapas del pipeline (0-11 de
 * `06_Pipeline.md`), despacha jobs a los pools, media la fusión OCR→PDF
 * (ADR-014), gestiona la sesión de Grouping (ADR-034 §2), implementa el
 * `RenderPageProvider` del Export (ADR-034 §3), rastrea/revoca blob URLs
 * (ADR-034 §5) y gestiona la cancelación.
 *
 * Nota de sincronía (importante para leer este archivo): `IEventBus.emit`
 * despacha **síncrono en línea** a los handlers suscritos
 * (`04_Event_System.md` §13). `GroupingEngine.finishSession`/el auto-finish
 * interno (`maybeFinishSession`) no tienen ningún `await` real en su cuerpo:
 * corren íntegramente síncronos hasta emitir `GROUPING_FINISHED`. Por eso,
 * para cuando `await this.engines.regex.process(...)` o
 * `await pool.dispatch(() => this.engines.ner.processPages(...))` resuelven,
 * la cascada completa (Grouping → `GROUPING_FINISHED` → `handleGroupingFinished`
 * de este archivo → `PIPELINE_READY`) ya ocurrió — no hace falta una espera
 * adicional basada en eventos para saber cuándo el pipeline llegó a `Ready`.
 */

import {
  decodeAlignDocxOutput,
  decodeConvertOfficeOutput,
  decodeConvertOutput,
  decodeDecryptOfficeOutput,
} from "@anonly/convert-engine";
import type {
  AlignDocxInput,
  ConvertImageInput,
  ConvertOfficeInput,
  ConvertOfficeOutput,
  DecryptOfficeInput,
} from "@anonly/convert-engine";
import { buildPageReplacements } from "@anonly/export-engine";
import type { ExportEngineInput, RenderPageProvider } from "@anonly/export-engine";
import type { NerPageInput } from "@anonly/ner-engine";
import type { OcrImageProducer, OcrPageRequest } from "@anonly/ocr-engine";
import {
  applyHiddenLayerOption,
  decodeExportedText,
  decodePdfEngineOutput,
  fuseOcrPage,
  fuseOcrRegion,
} from "@anonly/pdf-engine";
import type { PdfEngineOutput } from "@anonly/pdf-engine";
import { RenderFailedError } from "@anonly/render-engine";
import type { RenderPageInput } from "@anonly/render-engine";
import {
  CancelledError,
  DetectionSource,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  isEngineErrorCode,
  isUserEntityType,
  MAX_EDIT_CHECKPOINTS,
  PipelineStage,
  UnsupportedFormatError,
  type CancelRequested,
  type ConversionPageFinished,
  type CoreRuntimeOptions,
  type Document,
  type DocumentClosed,
  type DocumentParsed,
  type EditPreview,
  type EditPreviewRequest,
  type EngineConfig,
  type EngineContext,
  type EntityFound,
  type EntityGroup,
  type EntityGroupCreated,
  type EntityGroupRemoved,
  type EntityGroupUpdated,
  type EntityTypeId,
  type ExportFailed,
  type ExportFinished,
  type EncodedPageImage,
  type ExportedPdfReader,
  type ExportOptions,
  type ExportRequested,
  type GroupingFinished,
  type IEventBus,
  type ILogger,
  type ManualEntityRequest,
  type NerPageFinished,
  type OcrPageFailed,
  type OcrPageFinished,
  type OcrRegion,
  type Page,
  type PageParsed,
  type PdfInvalid,
  type PdfParsePayload,
  type PdfPasswordRequired,
  type PipelineState,
  type PreviewPageFailed,
  type PreviewUpdated,
  type ReadExportedTextPayload,
  type ReanalyzeConfigPatch,
  type RegexFinished,
  type SerializedEngineError,
  type RenderFailed as RenderFailedPayload,
  type RenderedPageWithText,
  type Replacement,
  type SourceFormat,
  type TextMatch,
  type TextVisibility,
  type Unsubscribe,
  type UserEntityTypeDefinition,
  type UserEntityTypeId,
  type WorkerFactory,
  type Word,
  type WorkerJobTimeout,
  type WorkerPoolSaturated,
  WORD_BATCH_MAX_FILE_BYTES,
  WORD_BATCH_MAX_FILES,
} from "@anonly/shared";

import { AbortRegistry } from "./abort-registry.js";
import {
  BlobUrlTracker,
  exportBlobKey,
  exportPrefixFor,
  previewBlobKey,
  previewPrefixFor,
} from "./blob-tracker.js";
import type { PrefixDeletableCache } from "./cache.js";
import { OrchestratorDisposedError } from "./errors.js";
import { selectLineWords } from "./line-words.js";
import { PipelineStateStore } from "./pipeline-state.js";
import { detectSourceFormat } from "./source-format.js";
import type {
  AnonymizationCoreEngines,
  DocumentOverview,
  ImportDocumentInput,
  IPipelineOrchestrator,
  ManualEntityResult,
  PageOverview,
  WaitingWord,
} from "./types.js";
import { WordBatchStore, type PreparedWord } from "./word-batch.js";
import { WorkerPoolManager, type ManagedPoolKey } from "./worker-pool.js";

const OCR_WORDS_PREFIX = "ocr-words:";

function ocrWordsCacheKey(documentId: string, pageIndex: number): string {
  // Formato de clave documentado (ADR-014 §Decisión, ADR-021 §4): el lado
  // host del OcrPool deposita las Word[] acá — hoy, el propio OcrEngine.
  return `${OCR_WORDS_PREFIX}${documentId}:${pageIndex}`;
}

/**
 * ADR-143 §1: `OcrPageRequest.estimatedBytes` — "bytes RGBA estimados por
 * dimensiones × escala, ANTES de producir". `widthPoints`/`heightPoints` son
 * los de la página entera o del recorte (ambos en puntos de página, mismo
 * espacio que `rasterizePage` recibe). `Math.ceil` por eje da una cota
 * superior segura del raster que `getViewport({ scale })` termina
 * produciendo — nunca subestima el buffer real, que es lo único que le
 * importa a una reserva de presupuesto (§3: mejor sobrestimar de más que
 * dejar pasar una imagen que no entra).
 */
function estimateRasterBytes(widthPoints: number, heightPoints: number, scale: number): number {
  const widthPx = Math.max(0, Math.ceil(widthPoints * scale));
  const heightPx = Math.max(0, Math.ceil(heightPoints * scale));
  return widthPx * heightPx * 4; // RGBA
}

/** ADR-163: el cap solo aplica al descriptor de página completa. */
function effectiveOcrDpi(page: Page | undefined, configuredDpi: number): number {
  const cap = page?.ocrDpiCap;
  return typeof cap === "number" && Number.isFinite(cap) && cap > 0
    ? Math.min(configuredDpi, cap)
    : configuredDpi;
}

// ─── reanalyze (ADR-038 §1): helpers de módulo (sin estado de instancia) ───

const REANALYZE_PATCH_KEYS = new Set(["ner", "ocr", "retryIncomplete"]);

/**
 * Precondición de forma de `ReanalyzeConfigPatch` (ADR-038 §1, caso 21 del
 * spec): vacío o con campos no soportados → `InvalidInputError`. No valida
 * "patch idéntico a la config efectiva" (eso lo decide `reanalyze` una vez
 * mergeado, comparando contra la config efectiva vigente).
 */
function validateReanalyzePatch(patch: ReanalyzeConfigPatch): void {
  if (patch == null) {
    throw new InvalidInputError("ReanalyzeConfigPatch es null o undefined.");
  }
  const keys = Object.keys(patch);
  if (keys.length === 0) {
    throw new InvalidInputError(
      "ReanalyzeConfigPatch vacío: debe incluir 'ner', 'ocr' o 'retryIncomplete'.",
    );
  }
  for (const key of keys) {
    if (!REANALYZE_PATCH_KEYS.has(key)) {
      throw new InvalidInputError(`Campo no soportado en ReanalyzeConfigPatch: '${key}'.`, {
        field: key,
      });
    }
  }
  // ADR-279 §2: el reintento va solo, por el mismo motivo que ADR-081.
  if ("retryIncomplete" in patch) {
    if (patch.retryIncomplete !== true) {
      throw new InvalidInputError("patch.retryIncomplete solo admite true (ADR-279 §2).");
    }
    if (patch.ner !== undefined || patch.ocr !== undefined) {
      throw new InvalidInputError(
        "ReanalyzeConfigPatch con 'retryIncomplete' no admite 'ner' ni 'ocr' (ADR-279 §2).",
      );
    }
  }
  // ADR-081: `ner` + `ocr` en el mismo patch se rechaza. La regla 4 de
  // ADR-038 §5 prometía "la unión de las reglas anteriores" y eso nunca se
  // implementó: con ambos campos se entra SOLO por `runReanalyzeOcrFlow`,
  // que por diseño toca únicamente las páginas re-OCR. Apagar NER dejaba sus
  // ocurrencias vivas en el resto del documento; encenderlo solo lo corría
  // sobre las páginas escaneadas. Los dos fallaban en silencio, con el
  // pipeline llegando a `Ready`. La equivalencia se obtiene componiendo dos
  // llamadas —y el orden importa: al revés, el flujo de NER correría sobre
  // un texto que el OCR posterior invalida.
  if (patch.ner !== undefined && patch.ocr !== undefined) {
    throw new InvalidInputError(
      "ReanalyzeConfigPatch con 'ner' y 'ocr' a la vez no está soportado: enviá un patch por campo, OCR primero (ADR-081).",
    );
  }
  if (patch.ner !== undefined && typeof patch.ner.enabled !== "boolean") {
    throw new InvalidInputError("patch.ner.enabled debe ser boolean.");
  }
  if (patch.ocr !== undefined && !Array.isArray(patch.ocr.languages)) {
    throw new InvalidInputError("patch.ocr.languages debe ser un array de strings.");
  }
  if (patch.ocr?.readHiddenLayer !== undefined && typeof patch.ocr.readHiddenLayer !== "boolean") {
    throw new InvalidInputError("patch.ocr.readHiddenLayer debe ser boolean (ADR-245 §5).");
  }
}

/**
 * Merge de un patch sobre la config efectiva vigente (solo ner.enabled,
 * ocr.languages y, desde ADR-245 §5, ocr.readHiddenLayer: ausente ≡ la vigente).
 */
function mergeReanalyzePatch(current: EngineConfig, patch: ReanalyzeConfigPatch): EngineConfig {
  return {
    ...current,
    ner: patch.ner !== undefined ? { ...current.ner, enabled: patch.ner.enabled } : current.ner,
    ocr:
      patch.ocr !== undefined
        ? {
            ...current.ocr,
            languages: patch.ocr.languages,
            ...(patch.ocr.readHiddenLayer !== undefined
              ? { readHiddenLayer: patch.ocr.readHiddenLayer }
              : {}),
          }
        : current.ocr,
  };
}

/**
 * ADR-245 §4: los inputs de NER de una página. El de `Page.text` siempre; y, si
 * la página tiene `hiddenLayer`, un segundo con el texto y las palabras de la
 * capa y la marca, que el motor procesa por separado y no cuenta como página.
 */
function nerInputsForPage(documentId: string, page: Page): ReadonlyArray<NerPageInput> {
  const pageInput: NerPageInput = {
    documentId,
    pageIndex: page.index,
    text: page.text,
    words: page.words,
  };
  if (page.hiddenLayer === undefined) return [pageInput];
  return [
    pageInput,
    {
      documentId,
      pageIndex: page.index,
      text: page.hiddenLayer.text,
      words: page.hiddenLayer.words,
      fromHiddenLayer: true,
    },
  ];
}

/** Lo que cambió un patch de `reanalyze` que pasa por el flujo de OCR (casos 20 y 56 a 59). */
interface ReanalyzeOcrChange {
  /** `ocr.languages` cambió (caso 20). */
  readonly languagesChanged: boolean;
  /** El valor nuevo de `ocr.readHiddenLayer`, solo si el patch lo cambió (ADR-245 §5). */
  readonly readHiddenLayer?: boolean;
  /** El valor que tenía antes del patch, para volver a él si el pase se cancela (caso 58). */
  readonly previousReadHiddenLayer: boolean;
}

function stringArraysEqual(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

// ─── Lo pendiente de analizar por página (ADR-279 §1): helpers de módulo ───

/** documentId -> pageIndex -> envíos al motor que todavía no terminaron bien. */
type PendingPages = Map<string, Map<number, number>>;

/** Anota lo que se manda: la cuenta de cada página enviada reemplaza a la anterior. */
function markSent(
  pending: PendingPages,
  documentId: string,
  sentPageIndices: ReadonlyArray<number>,
): void {
  const counts = new Map<number, number>();
  for (const pageIndex of sentPageIndices) counts.set(pageIndex, (counts.get(pageIndex) ?? 0) + 1);
  const pages = pending.get(documentId) ?? new Map<number, number>();
  for (const [pageIndex, count] of counts) pages.set(pageIndex, count);
  pending.set(documentId, pages);
}

/** Descuenta un envío terminado; la página sin nada pendiente sale del mapa. */
function markFinished(pending: PendingPages, documentId: string, pageIndex: number): void {
  const pages = pending.get(documentId);
  const count = pages?.get(pageIndex);
  if (pages === undefined || count === undefined) return;
  if (count > 1) pages.set(pageIndex, count - 1);
  else pages.delete(pageIndex);
}

function pendingPageIndices(pending: PendingPages, documentId: string): ReadonlyArray<number> {
  return [...(pending.get(documentId)?.keys() ?? [])].sort((a, b) => a - b);
}

// ─── Mediación grupos→Render del preview (ADR-044): helper de módulo ───

/**
 * Etapas anteriores a `Ready` (Orchestrator.md §13 caso 26): el seed de
 * `GROUPING_FINISHED` cubre todas las páginas con reemplazos del snapshot
 * completo, así que los eventos `ENTITY_GROUP_*` que llegan mientras el
 * documento está en alguna de estas etapas (incluida `Idle`/sin
 * `PipelineState` todavía) solo actualizan el mapa de páginas conocidas — no
 * agendan flush.
 */
const PRE_READY_STAGES: ReadonlySet<PipelineStage> = new Set([
  PipelineStage.Idle,
  PipelineStage.Importing,
  PipelineStage.Extracting,
  PipelineStage.OCRing,
  PipelineStage.Detecting,
  PipelineStage.Grouping,
]);

/**
 * ADR-172 §1: precondición de `createEditCheckpoint`/`restoreEditCheckpoint`
 * — "sesión existente y stage fuera de {Importing, Extracting, OCRing,
 * Detecting, Grouping}". Literal de `Contracts.md` §3.5: NO incluye `Idle`
 * (a diferencia de `PRE_READY_STAGES` de arriba, que sí, y que sirve a otro
 * propósito — la mediación del preview).
 */
const CHECKPOINT_BLOCKED_STAGES: ReadonlySet<PipelineStage> = new Set([
  PipelineStage.Importing,
  PipelineStage.Extracting,
  PipelineStage.OCRing,
  PipelineStage.Detecting,
  PipelineStage.Grouping,
]);

/**
 * Límite de cola del pool `convert` (ADR-239 §1): no es una clave nueva de
 * `WorkerPoolConfig.maxQueuePerPool` (Contracts.md §6) —recibe un job por
 * documento—, así que se pasa como literal, igual que `EXPORT_QUEUE_LIMIT` en
 * `create-core.ts`. Funcionalmente inerte con `size: 1` y un solo documento activo.
 */
const CONVERT_QUEUE_LIMIT = 8;

/** Los formatos que entran por el Convert Engine: los de su contrato (`ConvertImageInput`). */
type ImageSourceFormat = ConvertImageInput["sourceFormat"];

const IMAGE_SOURCE_FORMATS: ReadonlySet<SourceFormat> = new Set<SourceFormat>([
  "png",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "tiff",
  "avif",
]);

/** ADR-238 §1: los siete formatos de imagen suelta, que entran por el Convert Engine (ADR-239). */
function isImageSourceFormat(format: SourceFormat): format is ImageSourceFormat {
  return IMAGE_SOURCE_FORMATS.has(format);
}

/** Los formatos de Office que entran por el Convert Engine: los de su contrato (`ConvertOfficeInput`). */
type OfficeSourceFormat = ConvertOfficeInput["sourceFormat"];

/** ADR-238 §1: Word, Excel y PowerPoint, que entran por el Convert Engine (ADR-240). */
function isOfficeSourceFormat(format: SourceFormat): format is OfficeSourceFormat {
  return format === "docx" || format === "xlsx" || format === "pptx";
}

/** Lo que reconoce `recognizeSourceFormat`: un formato, o un Office cifrado (ADR-242 §3, paso 1). */
type RecognizedFormat = SourceFormat | "encrypted-office";

export interface PipelineOrchestratorOptions {
  readonly bus: IEventBus;
  readonly logger: ILogger;
  readonly cache: PrefixDeletableCache;
  readonly config: EngineConfig;
  readonly engines: AnonymizationCoreEngines;
  /**
   * Factories de `Worker` real inyectadas por `createCore(config, runtime)`
   * (ADR-036 §2, Contracts.md §3.5). Ausente => los cuatro pools quedan
   * in-process (comportamiento del Hito 9/ADR-035, sin cambios). Los
   * factories `pdf`/`ocr`/`ner`/`render` se consumen acá mismo, en el
   * constructor, pasándolos a `WorkerPoolManager`. `workers.export` (el
   * `WorkerPool` de `size: 1` del ExportWorker, ADR-047 §2) NO pasa por
   * acá: `create-core.ts` lo construye e inyecta directo a
   * `new ExportEngine(exportPool)`, espejo de `ocrPool`/`nerPool` — el
   * Orchestrator no retiene ninguna factory de export (retirado en PR16).
   */
  readonly runtime?: CoreRuntimeOptions;
}

export class PipelineOrchestrator implements IPipelineOrchestrator {
  private readonly bus: IEventBus;
  private readonly logger: ILogger;
  private readonly cache: PrefixDeletableCache;
  private readonly config: EngineConfig;
  private readonly engines: AnonymizationCoreEngines;

  private readonly abortRegistry = new AbortRegistry();
  private readonly blobTracker = new BlobUrlTracker();
  private readonly state = new PipelineStateStore();
  private readonly pools: WorkerPoolManager;
  private readonly unsubscribers: Unsubscribe[] = [];

  private readonly documents = new Map<string, Document>();
  private readonly retainedInputs = new Map<string, ImportDocumentInput>();
  // ADR-238 §2: el formato reconocido por el contenido en la etapa Importing.
  // Viaja a PdfEngineInput.sourceFormat; retryWithPassword lo reutiliza.
  private readonly sourceFormatByDocument = new Map<string, SourceFormat>();
  // ADR-243 §9, punto 1: lo que el Orchestrator retiene de un Word, además del
  // PDF: el paquete limpio y la alineación (dos `ArrayBuffer`). El `.docx`
  // original no se retiene. `textLength` y `figureText` salen de `convert-office`
  // y solo se usan hasta `align-docx`.
  private readonly stageBeforeExport = new Map<string, PipelineStage>();
  private readonly wordByDocument = new Map<
    string,
    {
      cleanPackage?: ArrayBuffer;
      alignment?: ArrayBuffer;
      readonly textLength: number;
      readonly figureText: boolean;
    }
  >();
  // ADR-260: los Word convertidos por adelantado, hasta el `importDocument` de cada uno.
  private readonly wordBatch = new WordBatchStore();
  // ADR-242 §3: los Office cifrados que esperan `retryWithPassword`, todavía en
  // `Importing`. Lo retenido de ellos son los bytes cifrados y nunca la contraseña.
  private readonly awaitingOfficePassword = new Set<string>();
  // ADR-065 §8: las regiones de OCR (páginas CON texto nativo, una imagen sin
  // explicar) no viven en el modelo de datos — a diferencia de textlessPages,
  // que se recomputa en cualquier momento desde page.requiresOCR — así que se
  // pierden apenas termina la extracción si este componente no las retiene.
  // Se setean una única vez en runPipelineFrom (pdfOutput.ocrRegions) y nunca
  // se recomputan; reanalyze las lee para la unión de páginas a re-escanear
  // (§13 caso 20).
  private readonly ocrRegionsByDocument = new Map<string, ReadonlyArray<OcrRegion>>();
  private readonly suspendedPreviews = new Set<string>();
  private readonly renderLoadedDocuments = new Set<string>();
  // ADR-279 §1: lo que falta leer con OCR y lo que falta de buscar nombres.
  private readonly pendingOcrByDocument: PendingPages = new Map();
  private readonly pendingNerByDocument: PendingPages = new Map();
  /** Caso 71: páginas cuyas ocurrencias descartó un reanálisis que todavía no las volvió a detectar. */
  private readonly undetectedByDocument = new Map<string, Set<number>>();
  /** Documentos cuyo reanálisis ya pasa Regex por el documento completo. */
  private readonly redetecting = new Set<string>();
  private readonly exportQueues = new Map<string, ExportOptions[]>();
  private readonly exportInProgress = new Set<string>();
  // Caso 9: documentos con un export cancelado cuya llamada todavía no terminó.
  private readonly cancelledExports = new Set<string>();
  /** ADR-277 §1: el export en curso de estos documentos ya tiene su `EXPORT_FAILED`. */
  private readonly reportedExportFailures = new Set<string>();
  // Caso 67: documentos cuya última orden sobre el preview fue restaurarlo.
  private readonly wantedPreviews = new Set<string>();
  // Config efectiva por documento (ADR-038 §1): inicializada al `config` de
  // la instancia en `importDocument`, actualizada por `reanalyze` mergeando
  // el patch. Única excepción a la inmutabilidad de EngineConfig por sesión
  // (Contracts.md §3.1).
  private readonly effectiveConfigByDocument = new Map<string, EngineConfig>();
  // Documentos con un `reanalyze` en curso (ADR-038 §5-§6): distingue, dentro
  // de `cancel()`, la cancelación de un reanalyze (vuelve a Ready, caso 22)
  // de la cancelación de un importDocument (va a Cancelled, caso 8).
  private readonly reanalyzeInFlight = new Set<string>();
  // ADR-245 §5, casos 56 y 58: las páginas que un `reanalyze` con
  // `readHiddenLayer: true` pasó de la capa en `words` al OCR (`applyHiddenLayerOption`
  // junto con `fuseOcrPage`), mientras el pase está en la etapa de OCR. Si se
  // cancela, esas páginas vuelven a la capa. Existe solo durante ese pase.
  private readonly hiddenLayerFlipsByDocument = new Map<string, Set<number>>();
  // ADR-061 §5: literales agregados a mano por documento, durables — se
  // re-aplican tras cualquier re-detección que pueda haber descartado sus
  // ocurrencias (reapplyManualLiterals, invocado desde runReanalyzeOcrFlow).
  // Sin esto, un reanalyze de OCR borra en silencio las entidades que el
  // usuario agregó a mano sobre las páginas re-OCR-eadas (el modo de falla
  // que ADR-061 existe para cerrar). Se descarta en closeDocument/dispose,
  // mismo patrón que el resto del estado por documento.
  private readonly manualLiteralsByDocument = new Map<string, ManualEntityRequest[]>();
  // ADR-172 §1: copia de `manualLiteralsByDocument` en el momento de
  // `createEditCheckpoint`, bajo EL MISMO id que devuelve
  // `grouping.createCheckpoint` — sin esto, deshacer un agregado manual
  // dejaría el literal retenido y el próximo re-análisis lo recrearía. Vive
  // acá (no en GroupingEngine) porque los literales retenidos son estado del
  // Orchestrator, no de la sesión de Grouping. Mismo ciclo de vida que el
  // checkpoint de Grouping: se descarta junto con él en `reanalyze` (antes
  // de reabrir la sesión), `closeDocument` y `dispose`.
  private readonly checkpointedLiteralsByDocument = new Map<
    string,
    Map<string, ReadonlyArray<ManualEntityRequest>>
  >();
  // ─── Mediación grupos→Render del preview (ADR-044) ───
  // Por documento: groupId → páginas conocidas (members actuales de la última
  // vez que se vio el grupo). Necesario para ENTITY_GROUP_REMOVED (el payload
  // solo trae groupId) y para detectar páginas que un grupo abandonó por
  // merge/split/dropOccurrences. Se limpia en DOCUMENT_CLOSED.
  private readonly groupPagesByDocument = new Map<string, Map<string, Set<number>>>();
  // ADR-204: monotonic revisions for per-page preview interaction geometry.
  private readonly interactionRevisionsByDocument = new Map<string, number[]>();
  // Páginas marcadas sucias por documento, pendientes del flush coalescido
  // por microtask (§13 caso 27). Vacío durante las etapas pre-Ready: el seed
  // de GROUPING_FINISHED las cubre sin necesitar el flush incremental.
  private readonly dirtyPagesByDocument = new Map<string, Set<number>>();
  // Evita agendar más de un flush por documento por ráfaga de eventos.
  private readonly flushScheduledDocuments = new Set<string>();
  // ADR-189 §3: documentos que ya recibieron el precalentado de la página 1
  // (ADR-151) — evita repetirlo en cada `Ready` posterior (agregado manual,
  // reanálisis, eliminar, restaurar). Se limpia en `closeDocument`.
  private readonly prewarmedDocuments = new Set<string>();
  // Controlador por documento del seed/flush del preview mediado (ADR-052
  // §3, v1.5.4): inmune a la cancelación del documento (abortRegistry) pero
  // NO a su baja — closeDocument/dispose lo abortan y lo limpian de acá,
  // cancelReanalyze NO lo toca (ver mediatedPreviewCtx).
  private readonly mediatedPreviewControllers = new Map<string, AbortController>();
  // Progreso granular por página (PIPELINE_PROGRESS, spec Orchestrator.md
  // §8): un tracker por documento, reasignado al entrar a cada etapa con
  // progreso granular (OCR, luego Detecting con NER activo). `current` nunca
  // supera `total` (ver bumpProgress).
  private readonly progressByDocument = new Map<
    string,
    { readonly total: number; readonly current: number }
  >();
  private activeDocumentId: string | undefined;
  private analysisPause: { wait: Promise<void>; resume: () => void } | undefined;
  private disposed = false;

  constructor(options: PipelineOrchestratorOptions) {
    this.bus = options.bus;
    this.logger = options.logger;
    this.cache = options.cache;
    this.config = options.config;
    this.engines = options.engines;

    const poolWorkerFactories: Partial<Readonly<Record<ManagedPoolKey, WorkerFactory>>> = {
      ...(options.runtime?.workers?.pdf !== undefined ? { pdf: options.runtime.workers.pdf } : {}),
      ...(options.runtime?.workers?.ocr !== undefined ? { ocr: options.runtime.workers.ocr } : {}),
      ...(options.runtime?.workers?.ner !== undefined ? { ner: options.runtime.workers.ner } : {}),
      ...(options.runtime?.workers?.render !== undefined
        ? { render: options.runtime.workers.render }
        : {}),
      ...(options.runtime?.workers?.convert !== undefined
        ? { convert: options.runtime.workers.convert }
        : {}),
    };

    this.pools = new WorkerPoolManager({
      bus: this.bus,
      logger: this.logger,
      getPoolSize: (key) => this.poolSizeFor(key),
      getMaxQueue: (key) =>
        key === "convert" ? CONVERT_QUEUE_LIMIT : this.config.workerPool.maxQueuePerPool[key],
      getMaxRetries: (jobType) => this.config.workerPool.maxRetries[jobType],
      baseRetryDelayMs: this.config.workerPool.baseRetryDelayMs,
      maxRetryDelayMs: this.config.workerPool.maxRetryDelayMs,
      idleDisposeMs: this.config.workerPool.idleDisposeMs,
      workerFactories: poolWorkerFactories,
    });

    this.wireSubscriptions();
  }

  // ─── IPipelineOrchestrator ───

  setAnalysisPaused(documentId: string, paused: boolean): boolean {
    if (this.disposed || documentId !== this.activeDocumentId) return false;
    if (!paused) {
      this.resumeAnalysis();
    } else if (!this.analysisPause) {
      let resume = (): void => {};
      const wait = new Promise<void>((resolve) => {
        resume = resolve;
      });
      this.analysisPause = { wait, resume };
    }
    return true;
  }

  private resumeAnalysis(): void {
    this.analysisPause?.resume();
    this.analysisPause = undefined;
  }

  async importDocument(request: ImportDocumentInput): Promise<void> {
    this.assertNotDisposed();
    this.validateImportInput(request);

    // ADR-260: los que esperan no entran a `retainedInputs`.
    const { waitingWords, ...own } = request;
    let input: ImportDocumentInput = own;
    const { documentId } = input;
    const prepared = this.wordBatch.take(documentId);
    if (input.deferPreview) this.suspendedPreviews.add(documentId);
    this.activeDocumentId = documentId;
    this.documents.delete(documentId);
    this.retainedInputs.set(documentId, input);
    this.state.create(documentId);
    // ADR-038 §1: seedea la config efectiva del documento con la config de la
    // instancia; reanalyze la actualiza a partir de acá.
    this.effectiveConfigByDocument.set(documentId, this.config);

    const controller = this.abortRegistry.create(documentId);
    const ctx = this.ctxFor(controller.signal, documentId);

    this.bus.emit(EventChannel.Pipeline, EngineEvents.DOCUMENT_IMPORTED, {
      documentId,
      name: input.name,
      sizeBytes: input.buffer.byteLength,
    });
    this.setStage(documentId, PipelineStage.Importing);

    if (prepared !== undefined) {
      await this.importPreparedWord(documentId, input, prepared, ctx);
      return;
    }

    // ADR-238 §2: el formato se reconoce por el contenido, después de
    // DOCUMENT_IMPORTED y antes de Extracting. Un archivo que no entra termina
    // igual que PDF_INVALID (caso 4bis): PIPELINE_FAILED inmediato, sin despachar
    // nada al pool pdf.
    const recognized = await this.recognizeSourceFormat(input.buffer);
    const pause = ctx.waitForResume?.();
    if (pause) await pause;
    if (ctx.abortSignal.aborted || !this.state.has(documentId)) return;
    if (recognized instanceof UnsupportedFormatError) {
      this.failPipeline(documentId, recognized);
      return;
    }
    if (recognized === "encrypted-office") {
      // ADR-242 §3: lo retenido es el contenedor cifrado, sin contraseña. El
      // primer intento es sin ella, salvo que el caller ya la haya mandado.
      const { password, ...withoutPassword } = input;
      this.retainedInputs.set(documentId, withoutPassword);
      await this.importEncryptedOffice(documentId, withoutPassword, password, ctx);
      return;
    }
    this.sourceFormatByDocument.set(documentId, recognized);

    let pipelineInput = input;
    if (isImageSourceFormat(recognized)) {
      // ADR-239 §2: una imagen suelta se convierte todavía en `Importing`, antes
      // del PDF Engine. Lo retenido pasa a ser el PDF intermedio, no la imagen.
      const intermediate = await this.convertImage(documentId, input, recognized, ctx);
      if (intermediate === undefined) return;
      pipelineInput = { documentId, name: input.name, buffer: intermediate };
      this.retainedInputs.set(documentId, pipelineInput);
      // Los bytes de la imagen se sueltan: este marco ya no la referencia
      // (el caller es dueño de su propia copia, ADR-239 §2).
      input = pipelineInput;
      if (ctx.abortSignal.aborted || !this.state.has(documentId)) return;
    } else if (isOfficeSourceFormat(recognized)) {
      const converted = await this.convertOfficeToIntermediate(
        documentId,
        input,
        recognized,
        ctx,
        waitingWords,
      );
      if (converted === undefined) return;
      pipelineInput = converted;
      input = converted;
      if (ctx.abortSignal.aborted || !this.state.has(documentId)) return;
    }

    this.setStage(documentId, PipelineStage.Extracting);

    await this.runPipelineFrom(documentId, pipelineInput, ctx);
  }

  /**
   * ADR-240 §2 y §7 (`Orchestrator.md` §2, caso 4quater): despacha
   * `convert-office` al pool `convert`, con una copia del buffer, y decodifica
   * con `decodeConvertOfficeOutput`. El progreso va de 0 a 1 (con lote, de 0 a
   * su cantidad): LibreOffice convierte el documento entero de una vez. Con
   * éxito, con error o cancelado, **termina el pool**, que se lleva el conversor y su memoria
   * (ADR-240 §2). Lo retenido pasa a ser el PDF intermedio: el `.docx`,
   * `.xlsx` o `.pptx` se suelta. Devuelve `undefined` si el documento falló o
   * se canceló (ya resuelto acá: sin despachar nada al pool `pdf`).
   *
   * Con `waitingWords` y un Word de poco peso, convierte además los que esperan
   * sin cerrar LibreOffice (ADR-260, caso 63), y termina el pool siempre: el
   * `align-docx` del turno corre en uno nuevo.
   */
  private async convertOfficeToIntermediate(
    documentId: string,
    input: ImportDocumentInput,
    sourceFormat: OfficeSourceFormat,
    ctx: EngineContext,
    waitingWords?: ReadonlyArray<WaitingWord>,
  ): Promise<ImportDocumentInput | undefined> {
    const batch =
      waitingWords !== undefined &&
      sourceFormat === "docx" &&
      input.buffer.byteLength <= WORD_BATCH_MAX_FILE_BYTES
        ? this.wordBatch.plan(
            documentId,
            waitingWords,
            (id) => this.state.has(id) || this.documents.has(id),
          )
        : undefined;
    const payload: ConvertOfficeInput = {
      documentId,
      buffer: input.buffer.slice(0),
      sourceFormat,
      ...(batch !== undefined ? { keepOfficeOpen: true } : {}),
    };
    const total = batch === undefined ? 1 : Math.min(WORD_BATCH_MAX_FILES, 1 + batch.words.length);
    this.emitProgress(documentId, 0, total);
    let keepPool = false;
    try {
      const converted = await this.dispatchConvertOffice(payload, ctx);
      const intermediate: ImportDocumentInput = {
        documentId,
        name: input.name,
        buffer: converted.pdf,
      };
      this.retainedInputs.set(documentId, intermediate);
      if (converted.cleanPackage !== undefined) {
        // ADR-243 §7: un Word deja vivo el pool `convert` hasta `align-docx`.
        this.wordByDocument.set(documentId, {
          cleanPackage: converted.cleanPackage,
          textLength: converted.docxTextLength ?? 0,
          figureText: converted.docxFigureText === true,
        });
        keepPool = batch === undefined;
      }
      if (batch === undefined) {
        this.emitProgress(documentId, 1, 1);
      } else {
        await this.wordBatch.run({
          batch,
          ctx,
          convert: (next) => this.dispatchConvertOffice(next, ctx),
          onProgress: (current, size) => this.emitProgress(documentId, current, size),
        });
      }
      return intermediate;
    } catch (err: unknown) {
      if (this.handleCancellationIfAny(documentId, err)) return undefined;
      this.failPipeline(documentId, err);
      return undefined;
    } finally {
      if (!keepPool) this.pools.disposePool("convert");
    }
  }

  /** Despacha `convert-office` al pool `convert` y decodifica el resultado. */
  private async dispatchConvertOffice(
    payload: ConvertOfficeInput,
    ctx: EngineContext,
  ): Promise<ConvertOfficeOutput> {
    const raw = await this.pools.getPool("convert").dispatch<unknown>({
      run: () => this.engines.convert.convertOffice(payload, ctx),
      signal: ctx.abortSignal,
      priority: 100,
      payload,
      jobType: "convert-office",
      transferList: [payload.buffer],
    });
    return decodeConvertOfficeOutput(raw);
  }

  /**
   * ADR-260 (caso 64): un Word que ya se convirtió en un lote entra sin
   * `convert-office`. El resto es como cualquier Word, incluido `align-docx`.
   */
  private async importPreparedWord(
    documentId: string,
    input: ImportDocumentInput,
    prepared: PreparedWord,
    ctx: EngineContext,
  ): Promise<void> {
    const pipelineInput: ImportDocumentInput = {
      documentId,
      name: input.name,
      buffer: prepared.pdf,
    };
    this.sourceFormatByDocument.set(documentId, "docx");
    this.retainedInputs.set(documentId, pipelineInput);
    this.wordByDocument.set(documentId, {
      cleanPackage: prepared.cleanPackage,
      textLength: prepared.textLength,
      figureText: prepared.figureText,
    });
    const pause = ctx.waitForResume?.();
    if (pause) await pause;
    if (ctx.abortSignal.aborted || !this.state.has(documentId)) return;

    this.setStage(documentId, PipelineStage.Extracting);
    await this.runPipelineFrom(documentId, pipelineInput, ctx);
  }

  /**
   * ADR-243 §7 y §9 (`Orchestrator.md` §2, caso 4sexies): con un Word, después de
   * que el PDF Engine leyó las páginas, despacha `align-docx` en el mismo
   * Worker, suma las páginas del texto que no se ve al final con
   * `origin: "unseen-text"` y retiene la alineación. Por encima de
   * `docxMaxChars`, o si `align-docx` falla, el documento entra sin el Word
   * limpio (`docxUnavailable`), sin `PIPELINE_FAILED`. Siempre termina el pool.
   * Devuelve `undefined` si el documento se canceló.
   */
  private async alignWord(
    documentId: string,
    output: PdfEngineOutput,
    ctx: EngineContext,
  ): Promise<PdfEngineOutput | undefined> {
    const word = this.wordByDocument.get(documentId);
    if (word === undefined || word.cleanPackage === undefined) return output;
    const base: Document = {
      ...output.document,
      ...(word.figureText ? { figureText: true as const } : {}),
    };
    const unavailable = (reason: "too-large" | "align-failed"): PdfEngineOutput => {
      this.wordByDocument.delete(documentId);
      return { ...output, document: { ...base, docxUnavailable: reason } };
    };
    if (word.textLength > ctx.config.convert.docxMaxChars) {
      this.pools.disposePool("convert");
      return unavailable("too-large");
    }
    const retained = this.retainedInputs.get(documentId);
    if (retained === undefined) {
      this.pools.disposePool("convert");
      return unavailable("align-failed");
    }
    try {
      const payload: AlignDocxInput = {
        documentId,
        cleanPackage: word.cleanPackage.slice(0),
        intermediatePdf: retained.buffer.slice(0),
        pages: base.pages.map((page) => page.words),
        drawnImages: output.drawnImages ?? [],
      };
      const raw = await this.pools.getPool("convert").dispatch<unknown>({
        run: () => this.engines.convert.alignDocx(payload, ctx),
        signal: ctx.abortSignal,
        priority: 100,
        payload,
        jobType: "align-docx",
        transferList: [payload.cleanPackage, payload.intermediatePdf],
      });
      const aligned = decodeAlignDocxOutput(raw);
      let document = base;
      if (
        aligned.extraPageCount > 0 &&
        aligned.extraPdf !== undefined &&
        aligned.mergedPdf !== undefined
      ) {
        const extraPayload: PdfParsePayload = {
          documentId,
          buffer: aligned.extraPdf,
          sourceFormat: "docx",
          readHiddenLayer: ctx.config.ocr.readHiddenLayer === true,
          pageIndexOffset: base.pageCount,
          pageOrigin: "unseen-text",
        };
        const extra = decodePdfEngineOutput(
          await this.pools.getPool("pdf").dispatch<unknown>({
            run: () => this.engines.pdf.process(extraPayload, ctx),
            signal: ctx.abortSignal,
            priority: 100,
            payload: extraPayload,
            transferList: [extraPayload.buffer],
          }),
        );
        const pages = [...base.pages, ...extra.document.pages];
        document = { ...base, pages, pageCount: pages.length };
        this.retainedInputs.set(documentId, {
          documentId,
          name: retained.name,
          buffer: aligned.mergedPdf,
        });
      }
      word.alignment = aligned.alignment;
      return { ...output, document };
    } catch (err: unknown) {
      if (this.handleCancellationIfAny(documentId, err)) return undefined;
      // ADR-243 §9, punto 5: no se propaga. El documento sigue sin páginas extra.
      this.logger.warn("align-docx falló: el documento entra sin el Word limpio.", {
        documentId,
        code: isEngineErrorCode(err, EngineErrorCode.CONVERT_TIMEOUT)
          ? "CONVERT_TIMEOUT"
          : "OFFICE_CONVERT_FAILED",
      });
      return unavailable("align-failed");
    } finally {
      this.pools.disposePool("convert");
    }
  }

  /**
   * ADR-242 §3 (`Orchestrator.md` §2, caso 4quinquies): despacha `decrypt-office`
   * y, con el paquete en claro, sigue como cualquier Office. Sin contraseña (o
   * con una que no es) el motor lanza `OFFICE_PASSWORD_REQUIRED`: el documento
   * queda en `Importing` esperando `retryWithPassword`. **La contraseña es un
   * argumento de esta llamada y nada más**: no entra a `retainedInputs` ni a
   * ningún otro estado, y los bytes cifrados se sueltan al terminar.
   */
  private async importEncryptedOffice(
    documentId: string,
    encrypted: ImportDocumentInput,
    password: string | undefined,
    ctx: EngineContext,
  ): Promise<void> {
    const decrypted = await this.decryptOffice(documentId, encrypted.buffer, password, ctx);
    if (decrypted === undefined) return;

    // Con el paquete en claro, el reconocimiento corre sobre él (ADR-242 §3,
    // paso 5): un `.docm` cifrado termina en `office-variant`.
    const recognized = await this.recognizeSourceFormat(decrypted);
    if (ctx.abortSignal.aborted || !this.state.has(documentId)) return;
    if (recognized instanceof UnsupportedFormatError) {
      this.failPipeline(documentId, recognized);
      return;
    }
    if (recognized === "encrypted-office" || !isOfficeSourceFormat(recognized)) {
      // Un paquete en claro que no es Word, Excel ni PowerPoint no tiene camino.
      this.failPipeline(documentId, new UnsupportedFormatError("unknown"));
      return;
    }
    this.sourceFormatByDocument.set(documentId, recognized);

    const pipelineInput = await this.convertOfficeToIntermediate(
      documentId,
      { documentId, name: encrypted.name, buffer: decrypted },
      recognized,
      ctx,
    );
    if (pipelineInput === undefined) return;
    if (ctx.abortSignal.aborted || !this.state.has(documentId)) return;

    this.setStage(documentId, PipelineStage.Extracting);
    await this.runPipelineFrom(documentId, pipelineInput, ctx);
  }

  /** Despacha `decrypt-office`. Devuelve el paquete en claro, o `undefined` si espera la contraseña, falló o se canceló. */
  private async decryptOffice(
    documentId: string,
    encrypted: ArrayBuffer,
    password: string | undefined,
    ctx: EngineContext,
  ): Promise<ArrayBuffer | undefined> {
    const payload: DecryptOfficeInput = {
      documentId,
      buffer: encrypted.slice(0),
      ...(password !== undefined ? { password } : {}),
    };
    try {
      const raw = await this.pools.getPool("convert").dispatch<unknown>({
        run: () => this.engines.convert.decryptOffice(payload, ctx),
        signal: ctx.abortSignal,
        priority: 100,
        payload,
        jobType: "decrypt-office",
        transferList: [payload.buffer],
      });
      const { package: decrypted } = decodeDecryptOfficeOutput(raw);
      this.awaitingOfficePassword.delete(documentId);
      return decrypted;
    } catch (err: unknown) {
      // Por `code`, no por `instanceof`: con un worker real el error llega
      // deserializado (ADR-049 §5).
      if (isEngineErrorCode(err, EngineErrorCode.OFFICE_PASSWORD_REQUIRED)) {
        this.awaitingOfficePassword.add(documentId);
        return undefined;
      }
      if (this.handleCancellationIfAny(documentId, err)) return undefined;
      this.awaitingOfficePassword.delete(documentId);
      this.failPipeline(documentId, err);
      return undefined;
    } finally {
      // El descifrado no carga el conversor, pero el worker no se deja vivo
      // esperando la contraseña ni entre un intento y el siguiente.
      this.pools.disposePool("convert");
    }
  }

  /**
   * ADR-239 §2 (`Orchestrator.md` §2, caso 4ter): despacha `convert-image` al
   * pool `convert` con una copia del buffer y decodifica el resultado con
   * `decodeConvertOutput` (ADR-055). El progreso por página llega por
   * `CONVERSION_PAGE_FINISHED` (`handleConversionPageFinished`). Con éxito, con
   * error o cancelado, **termina el pool** sin esperar `idleDisposeMs`, para que
   * su memoria vuelva antes del OCR (ADR-192). Devuelve el PDF intermedio, o
   * `undefined` si el documento falló o se canceló (ya resuelto acá: sin despachar
   * nada al pool `pdf`).
   */
  private async convertImage(
    documentId: string,
    input: ImportDocumentInput,
    sourceFormat: ImageSourceFormat,
    ctx: EngineContext,
  ): Promise<ArrayBuffer | undefined> {
    // Una copia (`slice(0)`): el buffer retenido nunca sale del Orchestrator, y
    // con un worker real la copia es lo que se transfiere (v1.2.1, caso 23).
    const payload: ConvertImageInput = { documentId, buffer: input.buffer.slice(0), sourceFormat };
    try {
      // `<unknown>` a propósito (ADR-055 §10): del otro lado de `run()` puede haber
      // cruzado un `postMessage`, y el compilador obliga a pasar por el decoder.
      const raw = await this.pools.getPool("convert").dispatch<unknown>({
        run: () => this.engines.convert.convertImage(payload, ctx),
        signal: ctx.abortSignal,
        priority: 100,
        payload,
        transferList: [payload.buffer],
      });
      return decodeConvertOutput(raw).pdf;
    } catch (err: unknown) {
      if (this.handleCancellationIfAny(documentId, err)) return undefined;
      this.failPipeline(documentId, err);
      return undefined;
    } finally {
      this.pools.disposePool("convert");
    }
  }

  /**
   * ADR-238 §2 y §6. Devuelve el formato que entra o el error que lo rechaza.
   *
   * La regla de transición de ADR-238 §6 ya no rige: con ADR-240 y ADR-242 todos
   * los formatos admitidos tienen su camino de entrada, Office y Office cifrado
   * incluidos. Lo que no entra en la 1.2 sigue con su `reason`.
   */
  private async recognizeSourceFormat(
    buffer: ArrayBuffer,
  ): Promise<RecognizedFormat | UnsupportedFormatError> {
    const detection = await detectSourceFormat(buffer);
    if (detection.kind === "unsupported") return new UnsupportedFormatError(detection.reason);
    if (detection.kind === "encrypted-office") return "encrypted-office";
    return detection.format;
  }

  async retryWithPassword(documentId: string, password: string): Promise<void> {
    this.assertNotDisposed();
    const retained = this.retainedInputs.get(documentId);
    const awaitingOffice = this.awaitingOfficePassword.has(documentId);
    if (
      retained === undefined ||
      !this.state.has(documentId) ||
      (!awaitingOffice && !this.sourceFormatByDocument.has(documentId))
    ) {
      throw new InvalidInputError(`No hay un import en curso para ${documentId}.`, { documentId });
    }

    const controller = this.abortRegistry.get(documentId) ?? this.abortRegistry.create(documentId);
    const ctx = this.ctxFor(controller.signal, documentId);
    if (awaitingOffice) {
      // ADR-242 §3, paso 4: un Office cifrado vuelve a despachar `decrypt-office`
      // con la contraseña, que no se retiene (a diferencia del PDF, ADR-050).
      await this.importEncryptedOffice(documentId, retained, password, ctx);
      return;
    }
    const retryInput: ImportDocumentInput = { ...retained, password };
    // ADR-050 §4: reescribe `retainedInputs` con el input que incluye el
    // password — `ensureRenderDocumentLoaded` lee este mismo mapa más
    // adelante en el pipeline y sin esto el documento protegido se abría en
    // PdfEngine pero no en Render (`RenderFailedError("No password given")`).
    this.retainedInputs.set(documentId, retryInput);

    this.setStage(documentId, PipelineStage.Extracting);
    await this.runPipelineFrom(documentId, retryInput, ctx);
  }

  async reanalyze(documentId: string, patch: ReanalyzeConfigPatch): Promise<void> {
    this.assertNotDisposed();

    const state = this.state.get(documentId);
    if (
      state === undefined ||
      !(
        state.stage === PipelineStage.Ready ||
        state.stage === PipelineStage.Done ||
        state.stage === PipelineStage.Failed
      )
    ) {
      // Caso 21: precondición de stage (ADR-040: Done es el equivalente
      // operativo de Ready, "Ready con un export ya completado" — habilita
      // SettingsDialog post-export). También hace que un segundo
      // reanalyze/importDocument concurrente sobre el mismo documento se
      // autorrechace (el stage ya no es Ready/Done/Failed mientras uno corre).
      throw new InvalidInputError(
        `reanalyze requiere stage Ready, Done o Failed para ${documentId} (actual: ${state?.stage ?? "inexistente"}).`,
        { documentId, stage: state?.stage },
      );
    }

    if ((this.exportQueues.get(documentId)?.length ?? 0) > 0) {
      // Caso 21: espera a que se cierre uno cancelado y arrancaría a mitad del reanálisis.
      throw new InvalidInputError(`reanalyze con un export en espera para ${documentId}.`, {
        documentId,
      });
    }

    validateReanalyzePatch(patch);

    const retryIncomplete = patch.retryIncomplete === true;
    if (retryIncomplete && state.stage === PipelineStage.Failed) {
      // ADR-279 §2: ese análisis se cortó antes de tener qué reintentar.
      throw new InvalidInputError(
        `reanalyze con retryIncomplete no admite Failed: ${documentId}.`,
        {
          documentId,
          stage: state.stage,
        },
      );
    }

    const currentEffective = this.effectiveConfigFor(documentId);
    const nextEffective = mergeReanalyzePatch(currentEffective, patch);
    const nerChanged = currentEffective.ner.enabled !== nextEffective.ner.enabled;
    const ocrChanged =
      patch.ocr !== undefined &&
      !stringArraysEqual(currentEffective.ocr.languages, nextEffective.ocr.languages);
    // ADR-245 §5: `readHiddenLayer` ausente ≡ la vigente, así que solo cambia si viene.
    const previousReadHiddenLayer = currentEffective.ocr.readHiddenLayer === true;
    const hiddenLayerChanged =
      patch.ocr?.readHiddenLayer !== undefined &&
      patch.ocr.readHiddenLayer !== previousReadHiddenLayer;

    const nothingPending =
      this.unreadPages(documentId).length === 0 &&
      pendingPageIndices(this.pendingNerByDocument, documentId).length === 0;
    if (retryIncomplete) {
      if (nothingPending) return; // Caso 73: sin nada pendiente, sin eventos.
    } else if (!nerChanged && !ocrChanged && !hiddenLayerChanged) {
      // Caso 21: patch idéntico a la config efectiva vigente -> no-op sin eventos.
      return;
    }

    // ADR-279 §2: el reintento no cambia la configuración.
    if (!retryIncomplete) this.effectiveConfigByDocument.set(documentId, nextEffective);
    // ADR-172 §1: descarta todos los puntos de restauración ANTES de reabrir
    // la sesión — restaurar a un estado anterior a esta re-detección tiraría
    // lo re-detectado.
    this.discardEditCheckpoints(documentId);

    const controller = this.abortRegistry.get(documentId) ?? this.abortRegistry.create(documentId);
    const ctx = this.ctxFor(controller.signal, documentId);

    this.reanalyzeInFlight.add(documentId);
    try {
      if (retryIncomplete) {
        await this.runRetryIncompleteFlow(documentId, ctx); // Casos 72 y 74.
      } else if (ocrChanged || hiddenLayerChanged) {
        // Caso 20/patch combinado (caso "4" de ADR-038 §5): OCR primero, la
        // config NER final decide si además re-corre NER en las páginas re-OCR.
        // Casos 56 a 59 (ADR-245 §5): la opción de la capa invisible viaja por
        // el mismo flujo, en un solo pase con los idiomas si cambian los dos.
        await this.runReanalyzeOcrFlow(documentId, ctx, nextEffective, {
          languagesChanged: ocrChanged,
          previousReadHiddenLayer,
          ...(hiddenLayerChanged ? { readHiddenLayer: nextEffective.ocr.readHiddenLayer } : {}),
        });
      } else if (nextEffective.ner.enabled) {
        await this.runReanalyzeNerOnFlow(documentId, ctx); // Caso 18.
      } else {
        await this.runReanalyzeNerOffFlow(documentId); // Caso 19.
      }
    } catch (err: unknown) {
      // Caso 22: cancelReanalyze() ya completó la transición a Ready +
      // PIPELINE_CANCELLED; acá no hay nada más que hacer.
      if (err instanceof CancelledError) return;
      this.failPipeline(documentId, err);
    } finally {
      this.redetecting.delete(documentId);
      this.reanalyzeInFlight.delete(documentId);
    }
  }

  /**
   * ADR-061 §6: agrega a mano una entidad que el detector no encontró.
   * `reopenSession` -> `regex.findLiteral` (emite `ENTITY_FOUND` con
   * `source: Manual`, camino de siempre) -> `finishSession` (ADR-028,
   * renumeración canónica). El dedup por identidad de ADR-038 §3 es lo que
   * hace segura la repetición — no hay nada que escribir acá para eso.
   * Precondición de stage idéntica a la de `getState`/`reanalyze` en su
   * forma (documento inexistente o stage fuera del conjunto permitido ->
   * `InvalidInputError`), pero el conjunto es `{Ready, Done}` (`Contracts.md`
   * §3.5, ADR-277 §2): `Failed` quiere decir que el análisis se cortó, y de ahí
   * se sale con `reanalyze` o cerrando el documento. Desde `Done` el documento
   * termina en `Ready`, porque lo exportado ya no incluye el cambio.
   * Esto además autorrechaza una segunda llamada concurrente (a
   * `addManualEntity` o a `reanalyze`) sobre el mismo documento, porque el
   * `setStage(Grouping)` de abajo saca el stage de `Ready`/`Done` mientras esta
   * corre — transitorio, como el de `runReanalyzeNerOffFlow` (caso 19).
   */
  async addManualEntity(
    documentId: string,
    request: ManualEntityRequest,
  ): Promise<ManualEntityResult> {
    this.assertNotDisposed();

    const state = this.state.get(documentId);
    if (
      state === undefined ||
      !(state.stage === PipelineStage.Ready || state.stage === PipelineStage.Done)
    ) {
      throw new InvalidInputError(
        `addManualEntity requiere stage Ready o Done para ${documentId} (actual: ${state?.stage ?? "inexistente"}).`,
        { documentId, stage: state?.stage },
      );
    }

    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible para addManualEntity.`, {
        documentId,
      });
    }

    // ADR-219 §1: falla antes de retener el literal, de tocar el stage o de
    // reabrir la sesión.
    this.assertKnownEntityType(documentId, request.entityType);

    // Retenido ANTES de buscar: la durabilidad (ADR-061 §5) no depende de
    // que la búsqueda encuentre algo hoy — un reanalyze posterior puede
    // hacer aparecer el valor en una página recién re-OCR-eada.
    const literals = this.manualLiteralsByDocument.get(documentId) ?? [];
    literals.push(request);
    this.manualLiteralsByDocument.set(documentId, literals);

    const controller = this.abortRegistry.get(documentId) ?? this.abortRegistry.create(documentId);
    const ctx = this.ctxFor(controller.signal, documentId);

    this.setStage(documentId, PipelineStage.Grouping);
    // ADR-171 §4: un agregado manual es una decisión NUEVA del usuario y
    // revierte una eliminación previa de ese valor — antes de reopenSession,
    // así que la sesión reabierta ya no lo suprime al re-buscarlo. La
    // re-aplicación automática de literales retenidos (reapplyManualLiterals,
    // ADR-061 §5) deliberadamente NO llama a esto.
    this.engines.grouping.liftRemoval(documentId, request.value);
    this.engines.grouping.reopenSession(documentId, { expectRegex: false, expectNer: false });
    // occurrenceCount es el de findLiteral tal cual -- apariciones ANTES del
    // dedup de Grouping (ADR-061 §6 errata, punto 3). No se recalcula contra
    // el árbol de grupos: un valor ya cubierto que se fusiona entero sigue
    // devolviendo N > 0, nunca "grupos nuevos".
    //
    // ADR-176 §3: mientras dura `findLiteral`, juntamos el `id` de cada
    // ocurrencia `source: Manual` que EMITE este agregado. Ya no comparamos
    // ningún valor ni tipo (eso reemplazaba el criterio de ADR-175 §3, que
    // este ADR retira): Grouping es quien sabe en qué terminó cada una
    // (agrupada, deduplicada, contenida por ADR-117 o retenida) porque es
    // quien la procesó -- `manualOutcome` lee esa anotación.
    const manualOccurrenceIds: string[] = [];
    const unsubscribeEntityFound = this.bus.on(
      EventChannel.Regex,
      EngineEvents.ENTITY_FOUND,
      (payload: EntityFound) => {
        if (payload.documentId !== documentId) return;
        if (payload.occurrence.source !== DetectionSource.Manual) return;
        manualOccurrenceIds.push(payload.occurrence.id);
      },
    );
    let result;
    try {
      result = await this.engines.regex.findLiteral(
        { document, value: request.value, entityType: request.entityType },
        ctx,
      );
    } finally {
      unsubscribeEntityFound();
    }
    await this.engines.grouping.finishSession(documentId);
    // ADR-174 §2, ADR-176 §3: heldConflictIds/groupIds salen tal cual de
    // manualOutcome -- occurrenceCount > 0 con heldConflictIds no vacío NO es
    // un agregado exitoso (Contracts.md §3.5): la UI abre el diálogo de
    // choque en vez del toast de alta. El invariante (occurrenceCount > 0 =>
    // alguna lista no vacía) se cumple por construcción: toda ocurrencia
    // emitida termina agrupada, deduplicada, contenida o retenida.
    const { groupIds, heldConflictIds } = this.engines.grouping.manualOutcome(
      documentId,
      manualOccurrenceIds,
    );
    return { occurrenceCount: result.occurrenceCount, heldConflictIds, groupIds };
  }

  /**
   * ADR-061 §8 (errata): misma búsqueda literal de `addManualEntity`, salida
   * de solo lectura sobre `regex.searchText` (sincrónico). No pasa por
   * `reopenSession`/`finishSession` ni emite nada: buscar no es agregar.
   */
  findText(documentId: string, query: string): ReadonlyArray<TextMatch> {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible para findText.`, {
        documentId,
      });
    }
    return this.engines.regex.searchText({ document, query });
  }

  /**
   * ADR-170 §2: delegación pura. Sin estado propio, sin emitir, sin pasar
   * por `reopenSession` — es exactamente `GroupingEngine.previewEdit`, que
   * ya hace todo eso (simulacro sobre una copia descartable de la sesión).
   * `documentId` sin sesión -> `InvalidInputError`, lanzado por el motor.
   */
  previewEdit(documentId: string, request: EditPreviewRequest): EditPreview {
    this.assertNotDisposed();
    return this.engines.grouping.previewEdit(documentId, request);
  }

  /**
   * ADR-219 §5: delegación pura en `grouping.defineSessionType`, que valida
   * con `validateUserEntityType` contra los tipos base, los guardados y los del
   * documento. Sincrónica, sin eventos. Sin sesión lanza el `InvalidInputError`
   * del motor.
   */
  defineDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): void {
    this.assertNotDisposed();
    this.engines.grouping.defineSessionType(documentId, definition);
  }

  /** ADR-219 §5: delegación pura en `grouping.getSessionTypes`; sin sesión, `[]`. */
  getDocumentEntityTypes(documentId: string): ReadonlyArray<UserEntityTypeDefinition> {
    this.assertNotDisposed();
    return this.engines.grouping.getSessionTypes(documentId);
  }

  /**
   * ADR-225 §3: delega en `grouping.updateSessionType` y nada más. El
   * re-render de las páginas de los grupos que cambiaron sale de
   * `ENTITY_GROUP_UPDATED` por el camino de siempre (ADR-044, caso 27); el
   * `GROUP_REPLACEMENT_CHANGED` que Grouping emite junto con él no lo escucha
   * este componente (§8). La validación de la definición y del `id` la hace el
   * motor.
   */
  async updateDocumentEntityType(
    documentId: string,
    definition: UserEntityTypeDefinition,
  ): Promise<void> {
    this.assertNotDisposed();
    this.assertCheckpointableStage(documentId, "updateDocumentEntityType");
    await this.engines.grouping.updateSessionType(documentId, definition);
  }

  /**
   * ADR-225 §4: delega en `grouping.removeSessionType` (que elimina los grupos
   * del tipo, resuelve como `detected` el choque con un agregado a mano de ese
   * tipo y descarta la definición, las correcciones y las reglas) y, si no
   * lanzó, descarta los literales manuales retenidos con ese tipo (ADR-061
   * §5): sin eso el próximo `reanalyze` volvería a emitir ocurrencias de un
   * tipo que ya no existe. Si el motor lanza, los literales no se tocan. Las
   * copias de literales de los puntos de restauración tampoco: restaurar un
   * punto anterior devuelve el tipo y su literal juntos (ADR-225 §6, caso 54).
   */
  async removeDocumentEntityType(documentId: string, typeId: UserEntityTypeId): Promise<void> {
    this.assertNotDisposed();
    this.assertCheckpointableStage(documentId, "removeDocumentEntityType");
    await this.engines.grouping.removeSessionType(documentId, typeId);
    const literals = this.manualLiteralsByDocument.get(documentId);
    if (literals !== undefined) {
      this.manualLiteralsByDocument.set(
        documentId,
        literals.filter((literal) => literal.entityType !== typeId),
      );
    }
  }

  /**
   * ADR-219 §1: `entityType` tiene que ser un `EntityType` o un tipo propio de
   * `detection.userTypes` (guardado) o de `getDocumentEntityTypes(documentId)`.
   * Un tipo de otro documento, o uno que se borró o que una restauración se
   * llevó, no está ahí. Si no, `InvalidInputError`, sin tocar la sesión.
   */
  private assertKnownEntityType(documentId: string, entityType: EntityTypeId): void {
    if (!isUserEntityType(entityType)) return;
    const saved = this.effectiveConfigFor(documentId).detection.userTypes;
    if (saved.some((definition) => definition.id === entityType)) return;
    if (this.engines.grouping.getSessionTypes(documentId).some((d) => d.id === entityType)) return;
    throw new InvalidInputError("addManualEntity: el tipo propio no existe para este documento.", {
      documentId,
      entityType,
    });
  }

  /**
   * ADR-172 §1: precondición común de `createEditCheckpoint`/
   * `restoreEditCheckpoint` — sesión existente (aproximado acá por
   * `PipelineState` existente: sin documento importado no hay sesión de
   * Grouping tampoco) y `stage` fuera de las etapas de una pasada de
   * detección en curso.
   */
  private assertCheckpointableStage(documentId: string, method: string): void {
    const state = this.state.get(documentId);
    if (state === undefined || CHECKPOINT_BLOCKED_STAGES.has(state.stage)) {
      throw new InvalidInputError(
        `${method} requiere una sesión fuera de una pasada de detección para ${documentId} (actual: ${state?.stage ?? "inexistente"}).`,
        { documentId, stage: state?.stage },
      );
    }
  }

  /**
   * ADR-172 §1: delega en `grouping.createCheckpoint` y guarda, bajo el
   * MISMO id, una copia de los literales manuales retenidos (ADR-061 §5) —
   * sin ellos, deshacer un agregado manual dejaría el literal retenido y el
   * próximo re-análisis lo recrearía.
   */
  createEditCheckpoint(documentId: string): string {
    this.assertNotDisposed();
    this.assertCheckpointableStage(documentId, "createEditCheckpoint");
    const checkpointId = this.engines.grouping.createCheckpoint(documentId);
    const literals = this.manualLiteralsByDocument.get(documentId) ?? [];
    let byDocument = this.checkpointedLiteralsByDocument.get(documentId);
    if (!byDocument) {
      byDocument = new Map();
      this.checkpointedLiteralsByDocument.set(documentId, byDocument);
    }
    byDocument.set(checkpointId, [...literals]);
    /*
     * ADR-172 §1, hallazgo N-4 del revisor: `grouping.createCheckpoint`
     * desaloja el punto más viejo al pasar `MAX_EDIT_CHECKPOINTS` (mismo
     * criterio de "Map preserva orden de inserción, el primero es el más
     * viejo"). Este mapa crece en lockstep con el de Grouping —una entrada
     * por cada `createEditCheckpoint` exitoso, bajo el mismo id, nunca de
     * otra forma—, así que aplicar la MISMA regla acá desaloja exactamente
     * el mismo id, sin que Grouping tenga que exponer cuál desalojó. Nunca
     * se guardan más copias de literales que puntos vivos tiene Grouping.
     */
    if (byDocument.size > MAX_EDIT_CHECKPOINTS) {
      const oldestId = byDocument.keys().next().value;
      if (oldestId !== undefined) byDocument.delete(oldestId);
    }
    return checkpointId;
  }

  /**
   * ADR-172 §1: delega en `grouping.restoreCheckpoint` (que reemplaza la
   * sesión y emite la diferencia con los eventos de Grouping de siempre —
   * el re-render sale solo, por las suscripciones de ADR-044) y restaura los
   * literales manuales retenidos guardados bajo el mismo id.
   * `checkpointId` desconocido o descartado -> `InvalidInputError`, lanzado
   * por el motor.
   */
  async restoreEditCheckpoint(documentId: string, checkpointId: string): Promise<void> {
    this.assertNotDisposed();
    this.assertCheckpointableStage(documentId, "restoreEditCheckpoint");
    await this.engines.grouping.restoreCheckpoint(documentId, checkpointId);
    const literals = this.checkpointedLiteralsByDocument.get(documentId)?.get(checkpointId) ?? [];
    this.manualLiteralsByDocument.set(documentId, [...literals]);
  }

  /**
   * ADR-172 §1: descarta todos los puntos de restauración del documento —
   * los del propio `GroupingEngine` y la copia de literales retenidos de
   * este componente. Además de exponerse para que el caller la invoque
   * (mismo patrón que `cancel`/`closeDocument`), este componente la llama
   * internamente desde `reanalyze` (antes de reabrir la sesión),
   * `closeDocument` y `dispose`.
   */
  discardEditCheckpoints(documentId: string): void {
    this.assertNotDisposed();
    this.engines.grouping.discardCheckpoints(documentId);
    this.checkpointedLiteralsByDocument.delete(documentId);
  }

  /**
   * ADR-061 §4: por página y a demanda — no vuelca el `Document` entero al
   * store del cliente (Contexto §4 del ADR: hoy el cliente no tiene ni
   * palabras ni dimensiones reales de página).
   */
  getPageWords(documentId: string, pageIndex: number): ReadonlyArray<Word> {
    return this.getPageOrThrow(documentId, pageIndex).words;
  }

  getPageSize(
    documentId: string,
    pageIndex: number,
  ): { readonly width: number; readonly height: number } {
    const page = this.getPageOrThrow(documentId, pageIndex);
    return { width: page.width, height: page.height };
  }

  /**
   * ADR-249 §1: el resumen que lee la interfaz al llegar a `Ready`. Copia
   * campo por campo, para no exponer `words`, `text` ni `hiddenLayer`.
   */
  getDocumentOverview(documentId: string): DocumentOverview {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible.`, { documentId });
    }
    const unread = new Set(this.unreadPages(documentId));
    const pages = document.pages.map((page): PageOverview => ({
      width: page.width,
      height: page.height,
      ...(page.origin !== undefined ? { origin: page.origin } : {}),
      ...(page.hiddenLayerInWords === true ? { hiddenLayerInWords: true as const } : {}),
      ...(unread.has(page.index) ? { unread: true as const } : {}),
      ...(this.pendingNerByDocument.get(documentId)?.has(page.index) === true
        ? { namesNotSearched: true as const }
        : {}),
    }));
    return {
      pageCount: document.pageCount,
      ...(document.docxUnavailable !== undefined
        ? { docxUnavailable: document.docxUnavailable }
        : {}),
      ...(document.figureText === true ? { figureText: true as const } : {}),
      pages,
    };
  }

  getPreviewInteractionRevision(documentId: string, pageIndex: number): number | null {
    const document = this.documents.get(documentId);
    const revisions = this.interactionRevisionsByDocument.get(documentId);
    if (
      document === undefined ||
      !Number.isInteger(pageIndex) ||
      pageIndex < 0 ||
      document.pages[pageIndex] === undefined ||
      revisions === undefined
    ) {
      return null;
    }
    return revisions[pageIndex] ?? null;
  }

  private getPageOrThrow(documentId: string, pageIndex: number): Page {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible.`, { documentId });
    }
    const page = document.pages[pageIndex];
    if (page === undefined) {
      throw new InvalidInputError(`Página ${pageIndex} fuera de rango para ${documentId}.`, {
        documentId,
        pageIndex,
      });
    }
    return page;
  }

  cancel(documentId: string, jobId?: string): Promise<void> {
    void jobId; // MVP: cancelación total del documento (07_Performance_Strategy.md §9).
    if (!this.state.has(documentId)) return Promise.resolve(); // idempotente
    const current = this.state.get(documentId);
    if (current?.stage === PipelineStage.Cancelled) return Promise.resolve();

    if (this.reanalyzeInFlight.has(documentId)) {
      return this.cancelReanalyze(documentId);
    }
    if (this.exportInProgress.has(documentId)) {
      this.cancelExport(documentId);
      return Promise.resolve();
    }

    this.abortRegistry.abort(documentId);
    this.state.update(documentId, { stage: PipelineStage.Cancelled, cancelRequested: true });
    this.releaseActiveDocument(documentId);
    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, {
      documentId,
      reason: "user_requested",
    });
    return Promise.resolve();
  }

  /**
   * Cancelación de un `reanalyze` en curso (ADR-038 §6, caso 22 del spec):
   * a diferencia de cancelar un `importDocument` (caso 8, va a `Cancelled`),
   * acá sí hay un estado editable previo al que volver — el documento sigue
   * cargado, editable y exportable. Se abortan los jobs OCR/NER en vuelo (las
   * ocurrencias ya mergeadas se conservan: Grouping no las descarta al
   * abortar), se cierra la sesión con `finishSession` (renumeración
   * determinista) ANTES de emitir `PIPELINE_CANCELLED`, suprimiendo el
   * `PIPELINE_READY` derivado de ese `GROUPING_FINISHED` (guard por
   * `cancelRequested` en `handleGroupingFinished`), y el stage final es
   * `Ready`, no `Cancelled`. Se resetea el `AbortController` del documento
   * para que operaciones futuras (otro `reanalyze`, un export) no vean una
   * señal ya abortada.
   */
  private async cancelReanalyze(documentId: string): Promise<void> {
    this.abortRegistry.abort(documentId);
    this.state.update(documentId, { cancelRequested: true });

    await this.engines.grouping.finishSession(documentId);

    this.state.update(documentId, { stage: PipelineStage.Ready, cancelRequested: false });
    this.reanalyzeInFlight.delete(documentId);
    this.abortRegistry.release(documentId);
    this.abortRegistry.create(documentId);

    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, {
      documentId,
      reason: "user_requested",
    });
  }

  /**
   * Cancelación de un export en curso (caso 9 del spec): la revisión sigue
   * intacta, así que el documento vuelve a la etapa que tenía y se puede volver
   * a exportar. Los exports que esperaban detrás se descartan. La llamada en
   * curso puede terminar igual: hasta que se cierra, sus eventos no cuentan.
   */
  private cancelExport(documentId: string): void {
    this.cancelledExports.add(documentId);
    this.exportQueues.delete(documentId);
    this.abortRegistry.abort(documentId);
    this.abortRegistry.release(documentId);
    this.abortRegistry.create(documentId);
    this.returnFromExport(documentId);
    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, {
      documentId,
      reason: "user_requested",
    });
  }

  // ─── Flujos de reanalyze (ADR-038 §5) ───

  /** Caso 18: `ner.enabled: false -> true`. Regex no se re-corre. */
  private async runReanalyzeNerOnFlow(documentId: string, ctx: EngineContext): Promise<void> {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible para reanalyze.`, {
        documentId,
      });
    }

    this.setStage(documentId, PipelineStage.Detecting);
    this.engines.grouping.reopenSession(documentId, { expectRegex: false, expectNer: true });

    this.progressByDocument.set(documentId, { total: document.pageCount, current: 0 });

    const nerInputs = document.pages.flatMap((page) => nerInputsForPage(documentId, page));

    // ADR-046 §7: el Orchestrator deja de envolver `processPages` en
    // `pools.getPool("ner").dispatch({run})` — invoca el método del motor
    // directo; es el propio `NerEngine` quien despacha internamente, por
    // batch, contra su `NerPool` (inyectada por el façade en
    // `create-core.ts`), mismo criterio que ADR-043/ADR-045 aplicaron a
    // render/OCR.
    markSent(
      this.pendingNerByDocument,
      documentId,
      document.pages.map((page) => page.index),
    );
    await this.engines.ner.processPages(nerInputs, ctx);
    // Auto-finish vía la propia suscripción de GroupingEngine a NER_FINISHED
    // (regexFinished ya es true por reopenSession(expectRegex: false)).
  }

  /** Caso 19: `ner.enabled: true -> false`. Sin despacho asíncrono. */
  private async runReanalyzeNerOffFlow(documentId: string): Promise<void> {
    this.setStage(documentId, PipelineStage.Grouping);
    this.engines.grouping.reopenSession(documentId, { expectRegex: false, expectNer: false });
    this.engines.grouping.dropOccurrences(documentId, { source: DetectionSource.NER });
    // ADR-279 §1: con los nombres apagados no queda nada por buscar.
    this.pendingNerByDocument.delete(documentId);
    await this.engines.grouping.finishSession(documentId);
  }

  /**
   * Caso 20 (+ combinado): `ocr.languages` sobre la **unión** de páginas
   * `requiresOCR` y regiones retenidas (ADR-065 §8). Una página con región
   * tiene `requiresOCR === false`, así que quedaría afuera del filtro por
   * `requiresOCR` solo — y si el OCR del documento fue **solo** por región,
   * la guarda de salida temprana volvería el `reanalyze` entero un no-op
   * silencioso (el test que fija la regresión más peligrosa del ADR).
   *
   * Casos 56 a 59 (ADR-245 §5): el mismo flujo pasa las páginas reconocidas
   * como escaneo con capa invisible de un estado al otro cuando cambia
   * `readHiddenLayer`, en un solo pase con los idiomas si cambian los dos.
   *  - Prendida: las páginas con `hiddenLayerInWords` van al OCR de página entera
   *    con su capa todavía en `words`; `handleOcrPageFinished` las pasa a
   *    `hiddenLayer` junto con su `fuseOcrPage`. No se descarta ninguna ocurrencia
   *    hasta que el OCR terminó, así una cancelación en `OCRing` deja el documento
   *    como estaba (caso 58).
   *  - Apagada: las páginas con `hiddenLayer` vuelven a la capa con
   *    `applyHiddenLayerOption(…, false)`, ya en `Detecting`, y no se OCR-ean.
   * Después, `dropOccurrences` de esas páginas, Regex sobre el documento completo
   * y NER sobre las páginas afectadas, cada uno sobre `text` y sobre `hiddenLayer`.
   */
  private async runReanalyzeOcrFlow(
    documentId: string,
    ctx: EngineContext,
    effectiveConfig: EngineConfig,
    change: ReanalyzeOcrChange,
  ): Promise<void> {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible para reanalyze.`, {
        documentId,
      });
    }

    // ADR-245 §5: las páginas que cambian de estado con la opción.
    const flipOn =
      change.readHiddenLayer === true
        ? document.pages.filter((page) => page.hiddenLayerInWords === true).map((p) => p.index)
        : [];
    const flipOff =
      change.readHiddenLayer === false
        ? document.pages
            // ADR-270 §3: un escaneo con poco texto se lee con OCR también con la opción apagada.
            .filter((page) => page.hiddenLayer !== undefined && page.hiddenLayer.sparse !== true)
            .map((p) => p.index)
        : [];
    const flipped = new Set<number>([...flipOn, ...flipOff]);
    const byIndex = (a: number, b: number): number => a - b;

    // Las que cambian de estado no entran al OCR por idioma: las que vuelven a la
    // capa no se OCR-ean (caso 59) y las que van al OCR ya están en `flipOn`.
    const requiresOcrPages = change.languagesChanged
      ? document.pages
          .filter((page) => page.requiresOCR && !flipped.has(page.index))
          .map((page) => page.index)
      : [];
    const allRegions = this.ocrRegionsByDocument.get(documentId) ?? [];
    const retainedRegions = change.languagesChanged
      ? allRegions.filter((region) => !flipped.has(region.pageIndex))
      : [];
    // ADR-065 §4: los dos conjuntos son disjuntos por contrato — la unión
    // los combina sin necesidad de dedupe.
    const languagePages = new Set<number>([
      ...requiresOcrPages,
      ...retainedRegions.map((region) => region.pageIndex),
    ]);
    const affectedPages = new Set<number>([...languagePages, ...flipped]);

    if (affectedPages.size === 0) {
      // Sin páginas OCR ni regiones: los idiomas de OCR no afectan texto
      // nativo, nada que re-detectar (la config efectiva ya quedó
      // actualizada arriba). Lo mismo con una opción de la capa invisible sin
      // ninguna página reconocida (caso 56).
      return;
    }

    const ocrPages = [...new Set<number>([...requiresOcrPages, ...flipOn])].sort(byIndex);
    const needsOcr = ocrPages.length > 0 || retainedRegions.length > 0;
    // Caso 58: lo que las páginas que cambian tenían pendiente antes del pase.
    const pendingBeforeFlip = new Map(this.pendingOcrByDocument.get(documentId));

    this.setStage(documentId, needsOcr ? PipelineStage.OCRing : PipelineStage.Detecting);
    this.engines.grouping.reopenSession(documentId, {
      expectRegex: true,
      expectNer: effectiveConfig.ner.enabled,
    });
    // ADR-065 §8: sobre una página con región esto también descarta las
    // ocurrencias de su texto nativo — correcto, porque Regex re-corre sobre
    // el documento completo y NER sobre las páginas re-OCR, así que se
    // vuelven a detectar (visible: una edición manual sobre esa página se
    // pierde igual que en cualquier página re-OCR-eada).
    if (languagePages.size > 0) {
      this.engines.grouping.dropOccurrences(documentId, {
        pageIndices: [...languagePages].sort(byIndex),
      });
      this.markUndetected(documentId, languagePages);
      // Caso 71: sus nombres quedan pendientes desde que se descartan, no desde
      // el despacho a NER, así una cancelación en el medio las deja marcadas.
      if (effectiveConfig.ner.enabled) {
        markSent(this.pendingNerByDocument, documentId, [...languagePages]);
      }
    }

    if (needsOcr) {
      // ADR-245 §5: una página que pasa a OCR de página entera deja de tener una
      // región retenida (disjuntos, ADR-065 §4); si el pase se cancela, vuelve.
      if (flipOn.length > 0) {
        this.ocrRegionsByDocument.set(
          documentId,
          allRegions.filter((region) => !flipOn.includes(region.pageIndex)),
        );
        this.hiddenLayerFlipsByDocument.set(documentId, new Set());
      }
      try {
        await this.runOcrStage(documentId, ocrPages, retainedRegions, ctx);
      } catch (err: unknown) {
        // Caso 58: las páginas de este pase que ya pasaron vuelven a la capa y la
        // config efectiva vuelve a la opción de antes; no se descartó ninguna ocurrencia.
        if (flipOn.length > 0) {
          this.revertHiddenLayerFlips(documentId, allRegions, change.previousReadHiddenLayer);
          this.restorePendingOcr(documentId, flipOn, pendingBeforeFlip);
        }
        throw err;
      } finally {
        this.hiddenLayerFlipsByDocument.delete(documentId);
      }
      this.setStage(documentId, PipelineStage.Detecting);
    }

    let updatedDocument = this.documents.get(documentId);
    if (updatedDocument === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible tras re-OCR.`, {
        documentId,
      });
    }

    if (flipped.size > 0) {
      // Una página cuyo OCR falló sigue con la capa en `words`: pasa igual a
      // `hiddenLayer`, como un escaneo cuyo OCR falla (06_Pipeline.md §6).
      for (const index of flipOn) {
        if (updatedDocument.pages[index]?.hiddenLayerInWords === true) {
          updatedDocument = applyHiddenLayerOption(updatedDocument, index, true);
          this.incrementInteractionRevision(documentId, index);
        }
      }
      // Caso 57: la capa vuelve a `words` y se descartan las palabras del OCR.
      for (const index of flipOff) {
        updatedDocument = applyHiddenLayerOption(updatedDocument, index, false);
        this.incrementInteractionRevision(documentId, index);
        // ADR-279 §1: la página vuelve a su capa y ya no hay lectura que hacerle.
        this.pendingOcrByDocument.get(documentId)?.delete(index);
      }
      this.documents.set(documentId, updatedDocument);
      this.engines.grouping.dropOccurrences(documentId, {
        pageIndices: [...flipped].sort(byIndex),
      });
      this.markUndetected(documentId, flipped);
      if (effectiveConfig.ner.enabled) {
        markSent(this.pendingNerByDocument, documentId, [...flipped]); // Caso 71.
      }
    }

    // Regex sobre el documento completo: el dedup de Grouping (ADR-038 §3)
    // descarta los duplicados de las páginas intactas.
    this.redetecting.add(documentId);
    await this.engines.regex.process({ document: updatedDocument }, ctx);
    this.settleDetected(documentId);

    if (!effectiveConfig.ner.enabled) {
      // handleRegexFinished ya invocó finishSession (ner off) de forma
      // síncrona dentro del await de arriba (nota de sincronía de cabecera):
      // la sesión ya volvió a cerrarse acá. ADR-061 §5: reabrir para
      // re-aplicar los literales manuales retenidos sobre las páginas que
      // `dropOccurrences` acaba de descartar — sin esto el dato agregado a
      // mano desaparece del árbol en silencio.
      await this.reapplyManualLiterals(documentId, ctx);
      return;
    }

    const nerInputs = updatedDocument.pages
      .filter((page) => affectedPages.has(page.index))
      .flatMap((page) => nerInputsForPage(documentId, page));

    this.progressByDocument.set(documentId, { total: affectedPages.size, current: 0 });
    markSent(this.pendingNerByDocument, documentId, [...affectedPages]);

    // ADR-046 §7 (mismo tratamiento que el call site de
    // `runReanalyzeNerOnFlow`, aplicado acá por consistencia: el motor ya no
    // acepta ser envuelto en un `pool.dispatch` externo sin duplicar su
    // propio retry interno — problema 2 del Contexto de ADR-046).
    await this.engines.ner.processPages(nerInputs, ctx);
    // Auto-finish vía GroupingEngine (regex + ner, ambos *_FINISHED) ya
    // cerró la sesión para cuando este await resuelve (misma nota de
    // sincronía). ADR-061 §5: mismo motivo que la rama de arriba.
    await this.reapplyManualLiterals(documentId, ctx);
  }

  /**
   * ADR-279 §2: reintenta solo lo pendiente. Lee de nuevo las páginas `unread`
   * (entera si `requiresOCR`, si no sus regiones retenidas), corre Regex sobre
   * el documento completo (el dedup de ADR-038 §3 descarta lo que ya estaba) y
   * busca nombres en las `namesNotSearched` más las releídas.
   */
  private async runRetryIncompleteFlow(documentId: string, ctx: EngineContext): Promise<void> {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible para reanalyze.`, {
        documentId,
      });
    }

    const unread = new Set(this.unreadPages(documentId));
    const ocrPages = [...unread].filter((index) => document.pages[index]?.requiresOCR === true);
    const regions = (this.ocrRegionsByDocument.get(documentId) ?? []).filter(
      (region) => unread.has(region.pageIndex) && !ocrPages.includes(region.pageIndex),
    );
    const reread = [...new Set([...ocrPages, ...regions.map((region) => region.pageIndex)])].sort(
      (a, b) => a - b,
    );
    const nerPages = new Set<number>(
      ctx.config.ner.enabled
        ? [...pendingPageIndices(this.pendingNerByDocument, documentId), ...reread]
        : [],
    );

    this.setStage(documentId, reread.length > 0 ? PipelineStage.OCRing : PipelineStage.Detecting);
    this.engines.grouping.reopenSession(documentId, {
      expectRegex: true,
      expectNer: nerPages.size > 0,
    });
    if (reread.length > 0) {
      this.engines.grouping.dropOccurrences(documentId, { pageIndices: reread });
      this.markUndetected(documentId, reread);
      if (ctx.config.ner.enabled) {
        markSent(this.pendingNerByDocument, documentId, reread); // Caso 71.
      }
      await this.runOcrStage(documentId, ocrPages, regions, ctx);
      this.setStage(documentId, PipelineStage.Detecting);
    }

    const updatedDocument = this.documents.get(documentId);
    if (updatedDocument === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible tras re-OCR.`, {
        documentId,
      });
    }
    this.redetecting.add(documentId);
    await this.engines.regex.process({ document: updatedDocument }, ctx);
    this.settleDetected(documentId);

    if (nerPages.size > 0) {
      const nerInputs = updatedDocument.pages
        .filter((page) => nerPages.has(page.index))
        .flatMap((page) => nerInputsForPage(documentId, page));
      this.progressByDocument.set(documentId, { total: nerPages.size, current: 0 });
      markSent(this.pendingNerByDocument, documentId, [...nerPages]);
      await this.engines.ner.processPages(nerInputs, ctx);
    }

    await this.reapplyManualLiterals(documentId, ctx); // ADR-061 §5.
  }

  private markUndetected(documentId: string, pageIndices: Iterable<number>): void {
    const pages = this.undetectedByDocument.get(documentId) ?? new Set<number>();
    for (const pageIndex of pageIndices) pages.add(pageIndex);
    this.undetectedByDocument.set(documentId, pages);
  }

  /** Con literales manuales, lo descartado se termina de recuperar recién al volver a aplicarlos. */
  private settleDetected(documentId: string): void {
    if ((this.manualLiteralsByDocument.get(documentId)?.length ?? 0) > 0) return;
    this.undetectedByDocument.delete(documentId);
  }

  /**
   * Caso 71: las páginas `unread`. Una que se quedó sin volver a detectar cuenta,
   * salvo que ya esté en la cuenta de nombres: el reintento también la cubre.
   */
  private unreadPages(documentId: string): ReadonlyArray<number> {
    const names = this.pendingNerByDocument.get(documentId);
    const undetected = [...(this.undetectedByDocument.get(documentId) ?? [])].filter(
      (pageIndex) => names?.has(pageIndex) !== true,
    );
    const unread = pendingPageIndices(this.pendingOcrByDocument, documentId);
    return [...new Set([...unread, ...undetected])].sort((a, b) => a - b);
  }

  /** Caso 58: las páginas revertidas quedan con lo pendiente que tenían antes del pase. */
  private restorePendingOcr(
    documentId: string,
    pageIndices: ReadonlyArray<number>,
    before: ReadonlyMap<number, number>,
  ): void {
    const pages = this.pendingOcrByDocument.get(documentId);
    for (const pageIndex of pageIndices) {
      const count = before.get(pageIndex);
      if (count === undefined) pages?.delete(pageIndex);
      else pages?.set(pageIndex, count);
    }
  }

  /**
   * ADR-245 §5, caso 58: deshace el pase de `readHiddenLayer: true` cancelado
   * (o fallado) en `OCRing`. Las páginas que ya habían pasado vuelven a la capa
   * con `applyHiddenLayerOption(…, false)`, que descarta sus palabras de OCR;
   * las regiones retenidas vuelven; y la config efectiva recupera la opción de
   * antes. Nada de esto toca las ocurrencias: en `OCRing` no se descartó ninguna.
   */
  private revertHiddenLayerFlips(
    documentId: string,
    regions: ReadonlyArray<OcrRegion>,
    previousReadHiddenLayer: boolean,
  ): void {
    let document = this.documents.get(documentId);
    const flips = this.hiddenLayerFlipsByDocument.get(documentId);
    if (document !== undefined && flips !== undefined) {
      for (const index of [...flips].sort((a, b) => a - b)) {
        document = applyHiddenLayerOption(document, index, false);
        this.incrementInteractionRevision(documentId, index);
      }
      this.documents.set(documentId, document);
    }
    this.ocrRegionsByDocument.set(documentId, regions);
    const effective = this.effectiveConfigFor(documentId);
    this.effectiveConfigByDocument.set(documentId, {
      ...effective,
      ocr: { ...effective.ocr, readHiddenLayer: previousReadHiddenLayer },
    });
  }

  /**
   * ADR-061 §5: re-aplica los literales manuales retenidos del documento.
   * Único punto de enganche real: `runReanalyzeOcrFlow` es el único flujo de
   * `reanalyze` cuyo `dropOccurrences` filtra por `pageIndices` (borra
   * ocurrencias de CUALQUIER `source`, incluida `Manual`) — el de
   * `runReanalyzeNerOffFlow` filtra por `source: DetectionSource.NER` y
   * nunca puede tocar una ocurrencia manual (`matchesDropFilter`,
   * `grouping-engine`), así que no necesita este re-enganche.
   *
   * Corre DESPUÉS de que la sesión ya volvió a cerrarse por la propia
   * cascada de re-detección (Regex/NER auto-finalizan la sesión de Grouping,
   * nota de sincronía de cabecera): reabre de nuevo, re-busca cada literal
   * retenido sobre el `Document` ya actualizado por el re-OCR/re-fusión, y
   * vuelve a cerrar. El dedup por identidad de ADR-038 §3 descarta en
   * silencio los literales que ya sobrevivieron en páginas no afectadas —
   * re-buscar sobre el documento completo (no solo las páginas afectadas) es
   * inocuo, mismo razonamiento que ya vale para la re-pasada de Regex de
   * arriba. No-op si no hay literales retenidos (evita un ciclo
   * reopen/finish vacío) o si el documento ya no está disponible.
   */
  private async reapplyManualLiterals(documentId: string, ctx: EngineContext): Promise<void> {
    const literals = this.manualLiteralsByDocument.get(documentId);
    if (literals === undefined || literals.length === 0) return;

    const document = this.documents.get(documentId);
    if (document === undefined) return;

    this.engines.grouping.reopenSession(documentId, { expectRegex: false, expectNer: false });
    for (const literal of literals) {
      await this.engines.regex.findLiteral(
        { document, value: literal.value, entityType: literal.entityType },
        ctx,
      );
    }
    // Antes de cerrar: la interfaz lee el resumen con el `Ready` que sale de ahí.
    if (this.redetecting.has(documentId)) this.undetectedByDocument.delete(documentId);
    await this.engines.grouping.finishSession(documentId);
  }

  /** ADR-253. Solo libera recursos gráficos. El análisis conserva su sesión. */
  async suspendPreview(documentId: string): Promise<void> {
    this.assertNotDisposed();
    const stage = this.state.get(documentId)?.stage;
    if (
      (stage !== PipelineStage.Ready && stage !== PipelineStage.Done) ||
      this.exportInProgress.has(documentId)
    )
      return;
    this.suspendedPreviews.add(documentId);
    this.wantedPreviews.delete(documentId);
    this.mediatedPreviewControllers.get(documentId)?.abort();
    this.mediatedPreviewControllers.delete(documentId);
    this.blobTracker.revokeByPrefix(previewPrefixFor(documentId));
    await this.unloadRenderIfLoaded(documentId);
  }

  private async unloadRenderIfLoaded(documentId: string): Promise<void> {
    // La marca se suelta antes de esperar: un `resumePreview` en el medio vuelve a cargar.
    if (this.renderLoadedDocuments.delete(documentId)) {
      await this.engines.render.unloadDocument(documentId);
    }
  }

  async resumePreview(documentId: string): Promise<void> {
    this.assertNotDisposed();
    if (!this.suspendedPreviews.has(documentId)) return;
    this.wantedPreviews.add(documentId);
    await this.ensureRenderDocumentLoaded(documentId);
    // Caso 67: se suspendió o se cerró mientras se cargaba.
    if (!this.wantedPreviews.has(documentId)) {
      await this.unloadRenderIfLoaded(documentId);
      return;
    }
    // El visor recién se monta después de preparar los reemplazos vigentes.
    this.seedAnonymizedPreview(documentId, false);
    this.prewarmedDocuments.add(documentId);
    this.suspendedPreviews.delete(documentId);
  }

  async closeDocument(documentId: string): Promise<void> {
    // ADR-260 §5: antes del corte de abajo, porque uno solo preparado no tiene estado.
    this.wordBatch.release(documentId);
    // Idempotente: closeDocument() se auto-dispara de nuevo vía la suscripción
    // a DOCUMENT_CLOSED que él mismo emite al final (para que Grouping, que
    // limpia su sesión por suscripción propia, también reciba el evento).
    if (!this.state.has(documentId) && !this.documents.has(documentId)) return;

    this.abortRegistry.abort(documentId);
    this.abortRegistry.release(documentId);
    // ADR-041 §2: PdfEngine ya no retiene documentos (sin Map interno); no
    // hay liberación por documento que invocarle (releaseDocument eliminado).
    await this.engines.render.unloadDocument(documentId);

    this.suspendedPreviews.delete(documentId);
    this.wantedPreviews.delete(documentId);
    this.renderLoadedDocuments.delete(documentId);
    this.documents.delete(documentId);
    this.retainedInputs.delete(documentId);
    this.sourceFormatByDocument.delete(documentId);
    this.wordByDocument.delete(documentId);
    this.awaitingOfficePassword.delete(documentId);
    // ADR-065 §8: las regiones retenidas se descartan junto al resto del
    // estado por documento — no viven en el modelo de datos, así que no hay
    // otra copia de la que recuperarlas.
    this.ocrRegionsByDocument.delete(documentId);
    this.pendingOcrByDocument.delete(documentId);
    this.pendingNerByDocument.delete(documentId);
    this.undetectedByDocument.delete(documentId);
    this.redetecting.delete(documentId);
    this.exportQueues.delete(documentId);
    this.exportInProgress.delete(documentId);
    this.cancelledExports.delete(documentId);
    this.reportedExportFailures.delete(documentId);
    this.progressByDocument.delete(documentId);
    this.effectiveConfigByDocument.delete(documentId);
    this.reanalyzeInFlight.delete(documentId);
    this.hiddenLayerFlipsByDocument.delete(documentId);
    // ADR-061 §5: mismo patrón que el resto del estado por documento.
    this.manualLiteralsByDocument.delete(documentId);
    // ADR-172 §1: ídem — los puntos de restauración (los de Grouping y esta
    // copia de literales) no sobreviven al cierre.
    this.checkpointedLiteralsByDocument.delete(documentId);
    this.groupPagesByDocument.delete(documentId);
    this.interactionRevisionsByDocument.delete(documentId);
    this.dirtyPagesByDocument.delete(documentId);
    this.flushScheduledDocuments.delete(documentId);
    // ADR-189 §3: la marca de precalentado muere con el documento — uno
    // nuevo con el mismo id (tras un closeDocument real, nunca reusa la
    // sesión) vuelve a precalentar en su propio primer Ready.
    this.prewarmedDocuments.delete(documentId);
    // ADR-052 §3: la baja del documento aborta el controlador del preview
    // mediado (cancelReanalyze deliberadamente NO llega a esta línea — solo
    // closeDocument/dispose bajan el documento).
    this.mediatedPreviewControllers.get(documentId)?.abort();
    this.mediatedPreviewControllers.delete(documentId);
    this.blobTracker.revokeByPrefix(previewPrefixFor(documentId));
    this.blobTracker.revokeByPrefix(exportPrefixFor(documentId));
    // ADR-145 §5: los depósitos de palabras de OCR mueren con el documento.
    this.cache.deleteByPrefix(`${OCR_WORDS_PREFIX}${documentId}:`);
    this.state.delete(documentId);
    this.releaseActiveDocument(documentId);

    this.bus.emit(EventChannel.UI, EngineEvents.DOCUMENT_CLOSED, { documentId });
  }

  getState(documentId: string): PipelineState {
    return this.state.getOrThrow(documentId);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;

    this.abortRegistry.clear();
    this.resumeAnalysis();
    this.cache.deleteByPrefix(OCR_WORDS_PREFIX);
    this.pools.disposeAll();
    this.blobTracker.revokeAll();
    this.state.clear();
    this.documents.clear();
    this.retainedInputs.clear();
    this.sourceFormatByDocument.clear();
    this.wordByDocument.clear();
    this.wordBatch.clear();
    this.awaitingOfficePassword.clear();
    this.ocrRegionsByDocument.clear();
    this.pendingOcrByDocument.clear();
    this.pendingNerByDocument.clear();
    this.undetectedByDocument.clear();
    this.redetecting.clear();
    this.suspendedPreviews.clear();
    this.wantedPreviews.clear();
    this.renderLoadedDocuments.clear();
    this.exportQueues.clear();
    this.exportInProgress.clear();
    this.cancelledExports.clear();
    this.reportedExportFailures.clear();
    this.progressByDocument.clear();
    this.effectiveConfigByDocument.clear();
    this.reanalyzeInFlight.clear();
    this.hiddenLayerFlipsByDocument.clear();
    this.manualLiteralsByDocument.clear();
    // ADR-172 §1: ídem closeDocument — los checkpoints de Grouping ya se
    // limpian solos vía `this.engines.grouping.dispose()` más abajo; esta
    // copia de literales retenidos es estado propio de este componente.
    this.checkpointedLiteralsByDocument.clear();
    this.groupPagesByDocument.clear();
    this.interactionRevisionsByDocument.clear();
    this.dirtyPagesByDocument.clear();
    this.flushScheduledDocuments.clear();
    this.prewarmedDocuments.clear();
    // ADR-052 §3: dispose() global es una baja para todo documento con un
    // controlador de preview mediado todavía vivo.
    for (const controller of this.mediatedPreviewControllers.values()) controller.abort();
    this.mediatedPreviewControllers.clear();

    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;

    await Promise.all([
      this.engines.pdf.dispose(),
      this.engines.ocr.dispose(),
      this.engines.regex.dispose(),
      this.engines.ner.dispose(),
      this.engines.grouping.dispose(),
      this.engines.render.dispose(),
      this.engines.export.dispose(),
      this.engines.convert.dispose(),
    ]);
  }

  // ─── Etapas 1-7 (importDocument) ───

  private async runPipelineFrom(
    documentId: string,
    input: ImportDocumentInput,
    ctx: EngineContext,
  ): Promise<void> {
    let pdfOutput: PdfEngineOutput;
    const sourceFormat = this.sourceFormatByDocument.get(documentId);
    if (sourceFormat === undefined) {
      throw new InvalidInputError(`No hay un formato reconocido para ${documentId}.`, {
        documentId,
      });
    }
    try {
      const pause = ctx.waitForResume?.();
      if (pause) await pause;
      if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
      // v1.2.1 (bug #6, Orchestrator.md nota de cabecera / §12 / caso 23): el
      // motor puede dejar detached el buffer que recibe (pdfjs-dist lo
      // transfiere a su worker interno) — se entrega siempre una copia, el
      // buffer retenido en `retainedInputs` nunca sale del Orchestrator.
      // El mismo objeto sirve como `PdfEngineInput` (fallback in-process,
      // `run`) y como `PdfParsePayload` (ADR-036 §2/§3, `03_Data_Model.md`
      // §18): con `workerFactory` real para "pdf", `payload` dispara el
      // despacho remoto de `WorkerPool.dispatchRemote` (PR11, ya genérico);
      // sin ella, `executeJob` sigue invocando `run()` in-process (sin cambios).
      const pdfParsePayload: PdfParsePayload = {
        documentId,
        buffer: input.buffer.slice(0),
        ...(input.password !== undefined ? { password: input.password } : {}),
        sourceFormat,
        // ADR-245 §3: de la config efectiva del documento.
        readHiddenLayer: ctx.config.ocr.readHiddenLayer === true,
      };

      // Frontera de transporte (ADR-042): WorkerOutbound.COMPLETED.result es
      // `unknown` a nivel de transporte (mismo criterio que RUN.payload/
      // INIT.config, ADR-019) y WorkerPool.dispatchRemote lo afina
      // genéricamente a `TResult` (transporte, ya genérico desde PR11, no se
      // toca acá — ADR-055 §8: el transporte no conoce el contrato del payload
      // de cada motor).
      //
      // El `<unknown>` de abajo es deliberado (ADR-055 §10). Acá había un
      // `<PdfEngineOutput>` explícito: una afirmación que el compilador NO
      // puede verificar, porque del otro lado de `run()` puede haber cruzado
      // un `postMessage` real. Era el último `dispatch<T>` con tipo concreto
      // que quedaba en producción. Con `unknown`, el compilador obliga a pasar
      // por `decodePdfEngineOutput` antes de tocar el resultado.
      //
      // El decoder lo exporta `pdf-engine`, no vive acá: es el motor el que
      // conoce el contrato de su propio worker (ADR-055 §8). Que el consumidor
      // esté en el façade es la particularidad de PDF —único motor sin puerto
      // interno, porque su entry-point corre el motor real completo (ADR-036
      // §3) en vez de un kernel— y por eso este call site es el que angosta,
      // en lugar de un `PdfJobPool` que no existe. Misma forma que
      // `fuseOcrPage` (ADR-041): función pura del motor, ejecutada host-side
      // por el façade, que como façade sí puede importar de un motor (P-1).
      //
      // Sin `isRetryable` propio (ADR-049 §4/§5): el predicado por defecto del
      // pool (`err instanceof EngineError && err.retryable`) ya decide bien,
      // incluso con el error deserializado tras cruzar un Worker real, porque
      // `PdfPasswordRequiredError.retryable === false` (pdf-engine, PR 17.1)
      // y el flag sí sobrevive al boundary (`Contracts.md` §4).
      pdfOutput = decodePdfEngineOutput(
        await this.pools.getPool("pdf").dispatch<unknown>({
          run: () => this.engines.pdf.process(pdfParsePayload, ctx),
          signal: ctx.abortSignal,
          priority: 100,
          payload: pdfParsePayload,
        }),
      );
      // Si se cancela en esta espera también hay que liberar el conversor
      // que Word conserva hasta la alineación.
      const afterExtraction = ctx.waitForResume?.();
      if (afterExtraction) await afterExtraction;
      if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
    } catch (err: unknown) {
      // El Word que falla acá ya no llega a `align-docx`: el pool `convert` se termina.
      this.pools.disposePool("convert");
      this.wordByDocument.delete(documentId);
      this.handleExtractionFailure(documentId, err);
      return;
    }

    // ADR-243: un Word se alinea acá, todavía en `Extracting` y antes de cargar Render.
    const withExtras = await this.alignWord(documentId, pdfOutput, ctx);
    if (withExtras === undefined) return;
    pdfOutput = withExtras;

    this.documents.set(documentId, pdfOutput.document);
    this.interactionRevisionsByDocument.set(
      documentId,
      Array.from({ length: pdfOutput.document.pageCount }, () => 0),
    );
    // ADR-065 §8: retenido por documento — ver el mapa arriba.
    this.ocrRegionsByDocument.set(documentId, pdfOutput.ocrRegions);

    // ADR-065 §4/§13 caso 1: los dos conjuntos son disjuntos por contrato,
    // así que la etapa OCR corre si CUALQUIERA de los dos tiene contenido —
    // un documento con texto nativo en todas las páginas pero una imagen sin
    // explicar (ocrRegions no vacío, textlessPages vacío) ya no salta la
    // etapa, que es exactamente el documento que motivó el ADR.
    if (pdfOutput.textlessPages.length > 0 || pdfOutput.ocrRegions.length > 0) {
      this.setStage(documentId, PipelineStage.OCRing);
      try {
        const beforeOcr = ctx.waitForResume?.();
        if (beforeOcr) await beforeOcr;
        if (ctx.abortSignal.aborted) return;
        await this.runOcrStage(documentId, pdfOutput.textlessPages, pdfOutput.ocrRegions, ctx);
      } catch (err: unknown) {
        if (this.handleCancellationIfAny(documentId, err)) return;
        this.failPipeline(documentId, err);
        return;
      }
    } else if (!this.suspendedPreviews.has(documentId)) {
      // v1.4.1 (caso 25, nota de cabecera del spec — visor en blanco para
      // documentos con texto nativo): sin páginas OCR, el documento igual se
      // carga en Render acá, simétrico a la rama de arriba, ANTES de
      // Detecting (y por lo tanto antes de la cascada síncrona
      // GROUPING_FINISHED -> handleGroupingFinished -> PIPELINE_READY — ver
      // la nota de sincronía de cabecera del archivo: el fix no puede vivir
      // dentro de handleGroupingFinished). Sin esto, el primer
      // RENDER_REQUESTED que la UI emite en cuanto observa Ready (mucho antes
      // de cualquier export) se descartaba en silencio por "documento no
      // cargado" (Render_Engine.md §8), dejando el preview en blanco.
      try {
        await this.ensureRenderDocumentLoaded(documentId);
      } catch (err: unknown) {
        if (this.handleCancellationIfAny(documentId, err)) return;
        this.failPipeline(documentId, err);
        return;
      }
    }

    // Etapa 3 (normalización, "shared"): sin acción adicional del Orchestrator.
    // La normalización NFC de Word.text ya ocurre en pdf-engine/ocr-engine
    // (`text.normalize("NFC")`) y `normalizedValue` ya lo computan
    // regex-engine/ner-engine por ocurrencia — no hay una función distinta en
    // `@anonly/shared` que invocar (ver reporte final: ambigüedad reportada,
    // no bloqueante).

    this.setStage(documentId, PipelineStage.Detecting);
    const beforeDetection = ctx.waitForResume?.();
    if (beforeDetection) await beforeDetection;
    if (ctx.abortSignal.aborted) return;
    this.engines.grouping.startSession(documentId);

    try {
      await this.runDetectionStage(documentId, ctx);
    } catch (err: unknown) {
      if (this.handleCancellationIfAny(documentId, err)) return;
      this.failPipeline(documentId, err);
    }
  }

  /**
   * Carga el documento en `RenderEngine` si todavía no lo está — invariante
   * de `Orchestrator.md` §2: `loadDocument` se invoca **una sola vez por
   * documento**, en la etapa 2 si hay páginas OCR (`runOcrStage`), si no
   * antes de `Detecting` (v1.4.1, caso 25, rama `else` de `runPipelineFrom`)
   * o, en su defecto (documento ya en Ready), antes del primer export
   * (`runExport`). Entrega siempre una copia (`slice(0)`) del buffer
   * retenido — nunca el original (v1.2.1, caso 23) — y es idempotente vía
   * `renderLoadedDocuments` (no vuelve a invocar `loadDocument` si ya corrió
   * para este `documentId`, sin importar desde cuál de los tres call sites).
   */
  private async ensureRenderDocumentLoaded(documentId: string): Promise<void> {
    if (this.renderLoadedDocuments.has(documentId)) return;
    const retained = this.retainedInputs.get(documentId);
    if (retained === undefined) {
      throw new InvalidInputError(`No hay buffer retenido para cargar Render (${documentId}).`, {
        documentId,
      });
    }
    // ADR-050 §4: propaga el password retenido (si lo hay) como tercer
    // argumento — sin esto `RenderEngine.loadDocument` recibe los bytes
    // todavía encriptados de un PDF protegido y falla con
    // `RenderFailedError("No password given")`.
    await this.engines.render.loadDocument(documentId, retained.buffer.slice(0), retained.password);
    this.renderLoadedDocuments.add(documentId);
  }

  private handleExtractionFailure(documentId: string, err: unknown): void {
    // Discriminación por `code`, no por `instanceof PdfPasswordRequiredError`
    // (ADR-049 §5): con transporte real de workers el error llega
    // deserializado (`DeserializedEngineError`) y la subclase concreta no
    // sobrevive al boundary — el `instanceof` daba `false` y este caso caía
    // a `failPipeline` (bug del Escenario 3 E2E).
    if (isEngineErrorCode(err, EngineErrorCode.PDF_PASSWORD_REQUIRED)) {
      // Stage queda en Extracting (ya seteado); espera retryWithPassword
      // (caso límite 3 del spec del Orchestrator).
      return;
    }
    if (this.handleCancellationIfAny(documentId, err)) return;
    this.failPipeline(documentId, err);
  }

  /**
   * ADR-157: el pool de OCR se da de baja al terminar esta etapa —éxito,
   * cancelación o fallo, ver el `finally` al final— en vez de esperar los
   * 60 s de inactividad de ADR-080. Ese temporizador llega tarde PARA ESTE
   * POOL por una razón de calendario (ADR-157 §2): sus 60 s de inactividad
   * transcurren justo mientras corre la detección (NER), que es donde está
   * el pico de memoria — para cuando el pool se liberaría solo, el pico ya
   * pasó. `idleDisposeMs` no se toca: gobierna los cinco pools y seguiría
   * siendo una carrera contra la duración de la detección, no un orden
   * garantizado. La baja la expone `OcrEngine.releaseIdleWorkers()`
   * (ADR-157 §1bis): el Orchestrator no tiene ninguna referencia al `OcrPool`
   * desde ADR-045 (lo construye `create-core.ts` e inyecta directo en el
   * motor), así que llamar a `this.pools.getPool("ocr")` acá construiría un
   * pool nuevo, vacío y desconectado — no el que `OcrEngine` usa de verdad.
   */
  private async runOcrStage(
    documentId: string,
    textlessPages: ReadonlyArray<number>,
    ocrRegions: ReadonlyArray<OcrRegion>,
    ctx: EngineContext,
  ): Promise<void> {
    // ADR-279 §1: antes de cualquier espera, así una cancelación las deja marcadas.
    markSent(this.pendingOcrByDocument, documentId, [
      ...textlessPages,
      ...ocrRegions.map((region) => region.pageIndex),
    ]);
    try {
      // ADR-231: en caliente, el modelo de NER del documento anterior sigue
      // residente (ADR-167: 15 s de inactividad) y el OCR de este documento
      // correría apilado sobre él. Se pide la baja UNA vez, antes de despachar
      // la primera página de OCR. `NerEngine.releaseIdleWorkers()` es `void` y
      // trae su guarda (no hace nada con un `processPage`/`processPages` en
      // curso); la recarga cae en la detección, con el pool de OCR ya dado de
      // baja (ADR-157). Un documento sin páginas OCR nunca entra acá.
      this.engines.ner.releaseIdleWorkers();

      // Progreso granular OCR (spec Orchestrator.md §8, ADR-065 §2): total fijo
      // para toda la etapa (textlessPages.length + ocrRegions.length, ambos
      // conjuntos disjuntos); current arranca en 0 y lo incrementa
      // handleOcrPageFinished por cada OCR_PAGE_FINISHED, sea de página entera
      // o de región.
      this.progressByDocument.set(documentId, {
        total: textlessPages.length + ocrRegions.length,
        current: 0,
      });

      // ADR-034 §1: adelanta loadDocument a la etapa 2 (bytes retenidos de la
      // 0). v1.2.1 (bug #6, caso 23): copia — el buffer retenido nunca sale del
      // Orchestrator (garantizado por ensureRenderDocumentLoaded).
      await this.ensureRenderDocumentLoaded(documentId);

      // ADR-143 §1: los descriptores solo necesitan las dimensiones de página
      // (en puntos, ya parseadas por el PDF Engine) para estimar bytes — no
      // hace falta rasterizar nada todavía.
      const document = this.documents.get(documentId);
      if (document === undefined) {
        throw new InvalidInputError(`Documento ${documentId} no disponible para OCR.`, {
          documentId,
        });
      }

      const requests: OcrPageRequest[] = [];

      for (const pageIndex of textlessPages) {
        const page: Page | undefined = document.pages[pageIndex];
        const dpi = effectiveOcrDpi(page, ctx.config.ocr.dpi);
        const scale = dpi / 72;
        requests.push({
          documentId,
          pageIndex,
          dpi,
          languages: ctx.config.ocr.languages,
          estimatedBytes: estimateRasterBytes(page?.width ?? 0, page?.height ?? 0, scale),
        });
      }

      // ADR-065 §3/§5: se OCR-ea la región, no la página — el descriptor lleva
      // `region.bbox` (en puntos de página) y el productor de abajo se lo pasa
      // a `rasterizePage`, que devuelve solo el recorte. El `OcrPageRequest` es
      // el de siempre: el OCR Engine no sabe ni necesita saber que su imagen es
      // un recorte en vez de una página completa (§9 de OCR_Engine.md).
      for (const region of ocrRegions) {
        const dpi = ctx.config.ocr.dpi;
        const scale = dpi / 72;
        requests.push({
          documentId,
          pageIndex: region.pageIndex,
          region: region.bbox,
          dpi,
          languages: ctx.config.ocr.languages,
          estimatedBytes: estimateRasterBytes(region.bbox.width, region.bbox.height, scale),
        });
      }

      // ADR-143 §1: el productor rasteriza recién cuando `processSession` tiene
      // lugar en la ventana de trabajo — nunca por adelantado. Nunca cruza un
      // `postMessage` ni entra en `EngineConfig`: vive acá, host-side, porque
      // llama a `RenderEngine` y un motor no importa a otro (P-1). Mismo
      // criterio de ADR-043 §2 que ya regía `rasterizePage` acá: el Orchestrator
      // invoca el método del motor directo, sin envolverlo en `pool.dispatch`.
      const produce: OcrImageProducer = (request, signal) =>
        this.engines.render.rasterizePage(
          request.documentId,
          request.pageIndex,
          request.dpi / 72,
          { ...ctx, abortSignal: signal },
          request.region,
        );

      // ADR-045 §2/ADR-143 §3: el Orchestrator deja de envolver `processSession`
      // en `pool.dispatch({run})` — invoca el método del motor directo; es el
      // propio `OcrEngine` quien despacha internamente, por página, contra su
      // `OcrPool` (inyectada por el façade en `create-core.ts`) y reserva el
      // presupuesto de imágenes vivas (`ocr.maxLiveImageBytes`) antes de pedirle
      // cada imagen a `produce`.
      await this.engines.ocr.processSession(requests, produce, ctx);

      // ADR-041 §3: la fusión (ADR-014) la dispara `handleOcrPageFinished` de
      // forma síncrona por cada `OCR_PAGE_FINISHED` (IEventBus.emit despacha en
      // línea, 04_Event_System.md §13): para cuando el `await` de arriba
      // resuelve, todas las fusiones de este batch ya corrieron y persistieron
      // en `this.documents`. Ya no hace falta esperar promesas de fusión
      // pendientes (waitForPendingFusions se eliminó junto con el bookkeeping
      // asíncrono que ya no existe).
    } finally {
      // ADR-157 §1/§3/§1bis: baja determinística, no por temporizador —
      // corre en los tres caminos terminales (éxito, cancelación, fallo).
      // `OcrEngine.releaseIdleWorkers()` trae su propia guarda (ADR-080,
      // ADR-157 §1ter): no hace nada si el pool no está ocioso, así que en
      // cancelación puede ser un no-op silencioso (un job todavía en vuelo
      // no se interrumpe — `terminate()` no dispara `error` y dejaría esa
      // promesa colgada para siempre) y la memoria la libera el temporizador
      // de ADR-080 como hasta hoy. En el camino feliz el pool sí está
      // ocioso para cuando este `finally` corre. El motor queda usable: el
      // próximo `processSession` (un futuro `reanalyze` de `ocr.languages`,
      // `runReanalyzeOcrFlow`) lo reconstruye perezoso, pagando la recarga
      // del modelo de Tesseract como costo declarado (ADR-157 §2).
      this.engines.ocr.releaseIdleWorkers();
    }
  }

  /**
   * ADR-167 (reemplaza ADR-166 §1): el pool de NER ya no se da de baja acá.
   * Se libera solo, por su propio temporizador (`nerIdleDisposeMs`, vive en
   * `WorkerPool`) — T-8 midió que la baja inmediata le trasladaba al
   * documento siguiente ~1,2 s y ~500-600 MB de pico de recarga. Asimetría
   * deliberada con `runOcrStage` (ADR-157): el minuto de OCR transcurre
   * durante la detección, que sigue y es donde está el pico; el de NER
   * transcurre después de `PIPELINE_READY`. Ver Orchestrator.md §13 caso 37.
   */
  private async runDetectionStage(documentId: string, ctx: EngineContext): Promise<void> {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      throw new InvalidInputError(`Documento ${documentId} no disponible para detección.`, {
        documentId,
      });
    }

    // Regex en main thread (06_Pipeline.md §14, sin pool). `handleRegexFinished`
    // invoca `grouping.finishSession` si NER está desactivado (ADR-034 §2).
    await this.engines.regex.process({ document }, ctx);

    if (!ctx.config.ner.enabled) return;

    // Progreso granular de detección con NER activo (spec Orchestrator.md
    // §8): total = pageCount del documento; current arranca en 0 y lo
    // incrementa handleNerPageFinished por cada NER_PAGE_FINISHED.
    // REGEX_FINISHED no emite progreso granular (es un evento por
    // documento, no por página).
    this.progressByDocument.set(documentId, { total: document.pageCount, current: 0 });

    // ADR-245 §4: una página con `hiddenLayer` suma un segundo input con su capa.
    const nerInputs = document.pages.flatMap((page) => nerInputsForPage(documentId, page));

    // ADR-046 §7: el Orchestrator deja de envolver `processPages` en
    // `pools.getPool("ner").dispatch({run})` — invoca el método del motor
    // directo; es el propio `NerEngine` quien despacha internamente, por
    // batch, contra su `NerPool` (inyectada por el façade en
    // `create-core.ts`), mismo criterio que ADR-045 aplicó a `processPages`
    // de OCR.
    markSent(
      this.pendingNerByDocument,
      documentId,
      document.pages.map((page) => page.index),
    );
    await this.engines.ner.processPages(nerInputs, ctx);
    // Grouping auto-finaliza al recibir REGEX_FINISHED + NER_FINISHED por su
    // propia suscripción (sin cambios respecto de Hito 6); no hace falta
    // invocar finishSession acá.
  }

  private handleCancellationIfAny(documentId: string, err: unknown): boolean {
    if (err instanceof CancelledError) {
      this.releaseActiveDocument(documentId);
      return true;
    }
    return false;
  }

  // ─── Export (checklist §8, ADR-032 §2) ───

  private enqueueExport(documentId: string, options: ExportOptions): Promise<void> {
    if (this.exportInProgress.has(documentId)) {
      const queue = this.exportQueues.get(documentId) ?? [];
      queue.push(options);
      this.exportQueues.set(documentId, queue);
      return Promise.resolve();
    }
    return this.runExportChain(documentId, options);
  }

  private async runExportChain(documentId: string, options: ExportOptions): Promise<void> {
    this.exportInProgress.add(documentId);
    try {
      await this.runExport(documentId, options);
    } finally {
      this.exportInProgress.delete(documentId);
      this.cancelledExports.delete(documentId);
    }
    const queue = this.exportQueues.get(documentId);
    const next = queue?.shift();
    if (next !== undefined) {
      await this.runExportChain(documentId, next);
    }
  }

  private async runExport(documentId: string, options: ExportOptions): Promise<void> {
    const document = this.documents.get(documentId);
    if (document === undefined) {
      this.logger.warn("EXPORT_REQUESTED para un documento no disponible.", { documentId });
      return;
    }

    const controller = this.abortRegistry.get(documentId) ?? this.abortRegistry.create(documentId);
    const ctx = this.ctxFor(controller.signal, documentId);

    // v1.2.1 (bug #6, caso 24): toda la preparación del export (incluido
    // `ensureRenderDocumentLoaded` y, desde ADR-176 §1, el guard de
    // conflictos de abajo) vive dentro del try/catch. El buffer retenido
    // ausente lanza InvalidInputError: un `EXPORT_REQUESTED` no atendido
    // nunca queda sin evento. Toda falla, de la preparación o del motor,
    // termina en un solo `EXPORT_FAILED` y devuelve el documento a su etapa,
    // sin `PIPELINE_FAILED` (ADR-277 §1).
    // Desde v1.4.1 (caso 25) `ensureRenderDocumentLoaded` es normalmente un
    // no-op acá (el documento ya se cargó antes de Ready); se mantiene por
    // los casos en que no fue así (p. ej. si el load de import falló y el
    // documento sigue presente, o flujos que lleguen a export sin haber
    // pasado por `runPipelineFrom`/`runOcrStage`).
    this.reportedExportFailures.delete(documentId);
    try {
      // ADR-176 §1: un conflicto sin resolver bloquea el export también en
      // el Core -- la red de seguridad para cualquier llamador que no pase
      // por la UI (el botón ya queda deshabilitado ahí, ADR-176 §1 UI). Mira
      // los conflictos ANTES de cambiar de etapa: si hay alguno sin
      // resolver, no llama a `export()`, no cambia de etapa (sigue
      // `Ready`), no emite nada y loguea `warn` -- mismo patrón que
      // `EXPORT_NO_ENABLED_GROUPS` (ADR-032 §3): un `code` en la metadata de
      // un warn, sin clase de error ni evento. Solo la CANTIDAD en la
      // metadata, nunca los valores (R-8, `08_Security_Model.md`).
      const snapshot = this.engines.grouping.getSnapshot(documentId);
      const unresolvedConflicts = snapshot.conflicts.filter((c) => !c.resolved).length;
      if (unresolvedConflicts > 0) {
        this.logger.warn("Hay conflictos sin resolver; el export no se ejecuta.", {
          documentId,
          code: EngineErrorCode.EXPORT_UNRESOLVED_CONFLICTS,
          unresolvedConflicts,
        });
        return;
      }

      await this.ensureRenderDocumentLoaded(documentId);

      const provider = this.makeRenderPageProvider(documentId, options, ctx);

      // ADR-243 §5 y §9: con `output: "docx"`, copias del paquete limpio y de la alineación.
      const word = this.wordByDocument.get(documentId);
      const docx =
        options.output === "docx" &&
        word?.cleanPackage !== undefined &&
        word.alignment !== undefined
          ? { cleanPackage: word.cleanPackage.slice(0), alignment: word.alignment.slice(0) }
          : undefined;
      const exportInput: ExportEngineInput = {
        documentId,
        document,
        ...(docx !== undefined ? { docx } : {}),
        groups: snapshot.groups,
        rules: snapshot.rules,
        options,
        renderPageProvider: provider,
        // ADR-244 §7: solo con pdf-text, la relectura del PDF ya armado (PDF Engine).
        ...(options.output === "pdf-text"
          ? { exportedPdfReader: this.makeExportedPdfReader(ctx) }
          : {}),
        // ADR-219 §6: los guardados y los del documento, en ese orden, para
        // nombrar sus filas de la hoja de referencia.
        userTypes: [
          ...this.effectiveConfigFor(documentId).detection.userTypes,
          ...this.engines.grouping.getSessionTypes(documentId),
        ],
      };

      // Cancelado mientras se preparaba: ya volvió a su etapa.
      if (ctx.abortSignal.aborted) return;
      this.stageBeforeExport.set(
        documentId,
        this.state.get(documentId)?.stage ?? PipelineStage.Ready,
      );
      this.setStage(documentId, PipelineStage.Exporting);

      await this.engines.export.export(exportInput, ctx);
    } catch (err: unknown) {
      if (err instanceof CancelledError || ctx.abortSignal.aborted) return; // caso 9: cancelExport ya lo devolvió a su etapa.
      this.returnFromExport(documentId);
      // Sin documento no hay a quién avisarle. Si el motor ya emitió, no se repite; si no
      // llegó (preparación, o `export()` que rechaza antes de emitir), lo emite este.
      if (!this.state.has(documentId) || this.reportedExportFailures.has(documentId)) return;
      this.bus.emit(EventChannel.Export, EngineEvents.EXPORT_FAILED, {
        documentId,
        error: this.serializeError(err),
      });
    }
  }

  /**
   * ADR-244 §7: la relectura del PDF exportado, sobre `PdfEngine.readExportedText` por el
   * PdfPool (el Export Engine no tiene pdfjs, P-1). El buffer se **clona** antes de
   * mandarlo: el Export Engine todavía lo tiene que entregar, y pdfjs lo toma.
   */
  private makeExportedPdfReader(ctx: EngineContext): ExportedPdfReader {
    return {
      readText: async (buffer, abortSignal) => {
        const readCtx: EngineContext = { ...ctx, abortSignal };
        const payload: ReadExportedTextPayload = {
          readExportedText: true,
          buffer: buffer.slice(0),
        };
        // ADR-055: el resultado cruzó (o pudo cruzar) un postMessage; se decodifica con el guard del motor.
        return decodeExportedText(
          await this.pools.getPool("pdf").dispatch<unknown>({
            run: () => this.engines.pdf.readExportedText(payload.buffer, readCtx),
            signal: abortSignal,
            priority: 100,
            payload,
            transferList: [payload.buffer],
          }),
        );
      },
    };
  }

  private makeRenderPageProvider(
    documentId: string,
    options: ExportOptions,
    ctx: EngineContext,
  ): RenderPageProvider {
    // El render del export de una página: lo comparten `renderFull` y, con la prueba de
    // visibilidad del PDF con texto (ADR-244 §3), `renderFullWithText`.
    const renderExportPage = async (
      pageIndex: number,
      replacements: ReadonlyArray<Replacement>,
      visibilityWords: ReadonlyArray<Word> | undefined,
      abortSignal: AbortSignal,
    ): Promise<{
      readonly image: EncodedPageImage;
      readonly textVisibility: TextVisibility | undefined;
    }> => {
      const pageCtx: EngineContext = { ...ctx, abortSignal };
      // ADR-043 §2: el Orchestrator deja de envolver `renderPage` en
      // `pool.dispatch({run})` — invoca el método del motor directo;
      // `RenderEngine` despacha internamente contra su propia `RenderPool`
      // con prioridad 1000 para `mode: "full"` (05_Worker_Architecture.md
      // §6.2, ver `render.engine.ts#renderPageInternal`).
      // ADR-058 §5 / Orchestrator.md v1.7.1 ítem 22b: mismo cálculo que
      // `renderMediatedPreview` (misma función pura, mismo criterio), pero
      // repetido acá en vez de compartido — `RenderPageProvider` no gana un
      // método nuevo para esto (`Export_Engine.md` §6 queda literal: Export
      // no tiene por qué conocer `lineWords`, es un derivado host-side del
      // `Document` retenido) y todo lo necesario ya está en este scope
      // (`documentId` del closure, `pageIndex`/`replacements` propios). Es
      // el punto que hace que el repintado de línea exista también en el
      // PDF exportado, no solo en el preview.
      const pageWords = this.documents.get(documentId)?.pages[pageIndex]?.words ?? [];
      const lineWords = selectLineWords(pageWords, replacements);
      const renderInput: RenderPageInput = {
        documentId,
        pageIndex,
        kind: "anonymized",
        mode: "full",
        replacements,
        imageFormat: options.imageFormat,
        ...(lineWords !== undefined ? { lineWords } : {}),
        ...(visibilityWords !== undefined ? { visibilityWords } : {}),
      };
      const output = await this.engines.render.renderPage(renderInput, pageCtx);
      if (output.encoded === undefined) {
        // No debería pasar: renderPage siempre produce `encoded` en mode "full" (ADR-034 §3).
        throw new RenderFailedError(documentId, "renderPage en mode 'full' no produjo encoded.");
      }
      return { image: output.encoded, textVisibility: output.textVisibility };
    };

    return {
      renderFull: async (pageIndex, replacements, abortSignal) => {
        const { image } = await renderExportPage(pageIndex, replacements, undefined, abortSignal);
        return image;
      },
      // ADR-244 §3: la imagen del export y la prueba de visibilidad, del mismo trabajo
      // render-page: `renderPage` con `visibilityWords`, el mismo `lineWords` que
      // `renderFull` y la misma imagen.
      renderFullWithText: async (pageIndex, replacements, words, abortSignal) => {
        const { image, textVisibility } = await renderExportPage(
          pageIndex,
          replacements,
          words,
          abortSignal,
        );
        if (textVisibility === undefined) {
          throw new RenderFailedError(
            documentId,
            "renderPage en mode 'full' con visibilityWords no produjo textVisibility.",
          );
        }
        return { image, textVisibility } satisfies RenderedPageWithText;
      },
      // ADR-059 §5: mediación de la leyenda -- Export no puede importar
      // render-engine (P-1), así que este componente (que ya importa ambos)
      // delega a RenderEngine.renderLegendPages (ADR-219 §6), que devuelve
      // una o más imágenes. Dimensiones: Render_Engine.md §6 fija que la
      // leyenda usa el ancho de la primera página del documento -- se pasa
      // document.pages[0], el mismo criterio que export.engine.ts usa del otro
      // lado del puerto para armar legendPageWidthPt/legendPageHeightPt de
      // ExportSavePayload.
      // ADR-243 §9, punto 4: tapar una parte de imagen del Word con el Render Engine.
      coverImagePart: (input, abortSignal) =>
        this.engines.render.coverImagePart(input, { ...ctx, abortSignal }),
      renderLegend: async (rows, abortSignal) => {
        const legendCtx: EngineContext = { ...ctx, abortSignal };
        const firstPage = this.documents.get(documentId)?.pages[0];
        if (firstPage === undefined) {
          // No debería pasar: export.engine.ts ya valida document.pages[0]
          // antes de invocar renderLegend (Export_Engine.md §15 ítem 26).
          throw new InvalidInputError(
            `document.pages[0] no disponible para renderLegend (documentId=${documentId}).`,
            { documentId },
          );
        }
        return this.engines.render.renderLegendPages(
          rows,
          firstPage.width,
          firstPage.height,
          legendCtx,
        );
      },
    };
  }

  // ─── Suscripciones del bus ───

  private wireSubscriptions(): void {
    this.unsubscribers.push(
      this.bus.on(EventChannel.Pdf, EngineEvents.PAGE_PARSED, (p) => this.handlePageParsed(p)),
      this.bus.on(EventChannel.Pdf, EngineEvents.DOCUMENT_PARSED, (p) =>
        this.handleDocumentParsed(p),
      ),
      this.bus.on(EventChannel.Pdf, EngineEvents.PDF_PASSWORD_REQUIRED, (p) =>
        this.handlePdfPasswordRequired(p),
      ),
      this.bus.on(EventChannel.Pdf, EngineEvents.PDF_INVALID, (p) => this.handlePdfInvalid(p)),

      // ADR-239 §2: el progreso de la conversión de una imagen.
      this.bus.on(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, (p) =>
        this.handleConversionPageFinished(p),
      ),

      this.bus.on(EventChannel.Ocr, EngineEvents.OCR_STARTED, () => undefined),
      this.bus.on(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, (p) =>
        this.handleOcrPageFinished(p),
      ),
      this.bus.on(EventChannel.Ocr, EngineEvents.OCR_FINISHED, () => undefined),
      this.bus.on(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, (p) =>
        this.handleOcrPageFailed(p),
      ),

      this.bus.on(EventChannel.Regex, EngineEvents.REGEX_FINISHED, (p) =>
        this.handleRegexFinished(p),
      ),

      this.bus.on(EventChannel.Ner, EngineEvents.NER_PAGE_FINISHED, (p) =>
        this.handleNerPageFinished(p),
      ),
      this.bus.on(EventChannel.Ner, EngineEvents.NER_FINISHED, () => undefined),

      this.bus.on(EventChannel.Grouping, EngineEvents.GROUPING_FINISHED, (p) =>
        this.handleGroupingFinished(p),
      ),
      // ADR-044: mediación grupos→Render del preview.
      this.bus.on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, (p) =>
        this.handleEntityGroupCreated(p),
      ),
      this.bus.on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, (p) =>
        this.handleEntityGroupUpdated(p),
      ),
      this.bus.on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, (p) =>
        this.handleEntityGroupRemoved(p),
      ),

      this.bus.on(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, (p) =>
        this.handlePreviewUpdated(p),
      ),
      this.bus.on(EventChannel.Render, EngineEvents.PREVIEW_PAGE_FAILED, (p) =>
        this.handlePreviewPageFailed(p),
      ),
      this.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, () => undefined),
      this.bus.on(EventChannel.Render, EngineEvents.RENDER_FAILED, (p) =>
        this.handleRenderFailed(p),
      ),

      this.bus.on(EventChannel.Export, EngineEvents.EXPORT_FINISHED, (p) =>
        this.handleExportFinished(p),
      ),
      this.bus.on(EventChannel.Export, EngineEvents.EXPORT_FAILED, (p) =>
        this.handleExportFailed(p),
      ),

      this.bus.on(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, (p) =>
        this.handleExportRequested(p),
      ),
      this.bus.on(EventChannel.UI, EngineEvents.DOCUMENT_CLOSED, (p) =>
        this.handleDocumentClosed(p),
      ),

      this.bus.on(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, (p) =>
        this.handleCancelRequested(p),
      ),

      this.bus.on(EventChannel.Workers, EngineEvents.WORKER_JOB_TIMEOUT, (p) =>
        this.handleWorkerJobTimeout(p),
      ),
      this.bus.on(EventChannel.Workers, EngineEvents.WORKER_POOL_SATURATED, (p) =>
        this.handleWorkerPoolSaturated(p),
      ),
    );
  }

  private handlePageParsed(_payload: PageParsed): void {
    // No emite PIPELINE_PROGRESS acá: PageParsed no trae `total` (pageCount
    // recién llega con DOCUMENT_PARSED) y usar un sentinela `total: 0` está
    // prohibido. El progreso de extracción se emite una única vez, en
    // handleDocumentParsed, con current = total = pageCount. La
    // granularidad por página en extracción requeriría un evento temprano
    // con pageCount que hoy no existe; si la UI la necesita, se decide por
    // ADR en el Hito 10. Suscripción registrada para cumplir la matriz
    // emisor→receptor (04_Event_System.md §11, ADR-034 §4).
  }

  private handleDocumentParsed(payload: DocumentParsed): void {
    // Único punto de progreso de la etapa Extracting (ver handlePageParsed
    // para por qué no se emite por página): current = total = pageCount.
    this.emitProgress(payload.documentId, payload.pageCount, payload.pageCount);
  }

  private handlePdfPasswordRequired(_payload: PdfPasswordRequired): void {
    // El stage ya queda en Extracting vía handleExtractionFailure (el
    // Orchestrator captura PdfPasswordRequiredError del await directo a
    // process()). La UI se suscribe directo al canal pdf (ADR-034 §4); esta
    // suscripción existe para la matriz.
  }

  private handlePdfInvalid(_payload: PdfInvalid): void {
    // PDF_INVALID también llega por el rechazo directo de pdfEngine.process()
    // (ver handleExtractionFailure → failPipeline). Suscripción para la matriz.
  }

  /**
   * ADR-239 §2: `CONVERSION_PAGE_FINISHED` → `PIPELINE_PROGRESS` con el stage
   * vigente (`Importing`), `current: pageIndex + 1` y `total: pageCount`.
   */
  private handleConversionPageFinished(payload: ConversionPageFinished): void {
    this.emitProgress(payload.documentId, payload.pageIndex + 1, payload.pageCount);
  }

  private handleOcrPageFinished(payload: OcrPageFinished): void {
    // Progreso granular OCR (spec Orchestrator.md §8): total fijado en
    // runOcrStage; current incrementa una vez por cada OCR_PAGE_FINISHED,
    // independientemente del resultado de la fusión de abajo. El progreso
    // sub-página que Tesseract reporta vía `PROGRESS` (OCR_Engine.md §185:
    // el worker emite `PROGRESS` al pool, que el Orchestrator traduciría a
    // PIPELINE_PROGRESS) queda diferido: en Hito 9 los pools son colas de
    // concurrencia in-process, sin transporte de eventos de worker real
    // hasta que lleguen los Web Workers reales en el Hito 10 (ADR-035 §2).
    this.bumpProgress(payload.documentId);

    const words = this.cache.get<ReadonlyArray<Word>>(
      ocrWordsCacheKey(payload.documentId, payload.pageIndex),
    );
    if (words === undefined) {
      this.logger.warn("OCR_PAGE_FINISHED sin ocr-words en cache; se ignora la fusión.", {
        documentId: payload.documentId,
        pageIndex: payload.pageIndex,
      });
      return;
    }

    const document = this.documents.get(payload.documentId);
    if (document === undefined) {
      this.logger.warn("OCR_PAGE_FINISHED para un documento no disponible; se ignora la fusión.", {
        documentId: payload.documentId,
        pageIndex: payload.pageIndex,
      });
      return;
    }

    // ADR-041 §3: fuseOcrPage/fuseOcrRegion son funciones puras y síncronas,
    // host-side — leen (this.documents), fusionan e inmediatamente guardan la
    // copia canónica, todo dentro del mismo turno de evento (IEventBus.emit
    // es síncrono en línea, 04_Event_System.md §13). Elimina de raíz la
    // carrera lost-update entre dos OCR_PAGE_FINISHED cercanos que existía
    // cuando la fusión cruzaba el worker de forma asíncrona.
    //
    // ADR-065 §2/§8: los dos conjuntos (textlessPages/ocrRegions) son
    // disjuntos por contrato de PdfEngineOutput, así que esta página entró
    // por exactamente uno de los dos caminos — se decide cuál fusión
    // corresponde buscando el pageIndex en las regiones retenidas de este
    // documento. El Orchestrator no compensa un PdfEngineOutput que violara
    // la invariante (Orchestrator.md §13 caso 29): si un bug de pdf-engine
    // solapara los conjuntos, la fusión equivocada falla ruidosamente por los
    // guards espejo de fuseOcrPage/fuseOcrRegion (ADR-020 §6/ADR-065 §6).
    const region = this.ocrRegionsByDocument
      .get(payload.documentId)
      ?.find((candidate) => candidate.pageIndex === payload.pageIndex);

    try {
      // The incoming OCR words replace interaction-source geometry. Invalidate
      // any map built against the previous words before publishing the new page.
      this.incrementInteractionRevision(payload.documentId, payload.pageIndex);
      const flips = this.hiddenLayerFlipsByDocument.get(payload.documentId);
      // ADR-245 §5, caso 56: la página que `reanalyze` manda al OCR con su capa
      // todavía en `words` pasa a `hiddenLayer` junto con su fusión, así nunca
      // queda sin palabras ni con las del OCR a medias.
      const layerAside =
        region === undefined &&
        flips !== undefined &&
        document.pages[payload.pageIndex]?.hiddenLayerInWords === true;
      const updatedDocument =
        region !== undefined
          ? fuseOcrRegion(document, payload.pageIndex, region.bbox, words)
          : fuseOcrPage(
              layerAside ? applyHiddenLayerOption(document, payload.pageIndex, true) : document,
              payload.pageIndex,
              words,
            );
      this.documents.set(payload.documentId, updatedDocument);
      if (layerAside) flips?.add(payload.pageIndex);
      // ADR-279 §1: recién acá. Sin palabras o sin fusión, la página sigue `unread`.
      markFinished(this.pendingOcrByDocument, payload.documentId, payload.pageIndex);
    } catch (err: unknown) {
      this.logger.warn("fuseOcrPage/fuseOcrRegion falló para una página OCR.", {
        documentId: payload.documentId,
        pageIndex: payload.pageIndex,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private handleOcrPageFailed(payload: OcrPageFailed): void {
    // Caso 5 / ADR-065 §9: sin OCR_PAGE_FINISHED no hay fusión — ni
    // fuseOcrPage ni fuseOcrRegion corren, así que el Document retenido
    // queda exactamente como salió de pdf-engine. Para una página textless
    // eso es requiresOCR=true/ocrCompleted=false (semántica de siempre). Para
    // una región, la página YA tenía requiresOCR===false y su texto nativo
    // intacto desde la extracción — un fallo de región no lo toca: solo se
    // pierde el contenido de esa región, con ocrCompleted que nunca pasó a
    // true. No hace falta lógica adicional acá; el comentario documenta por
    // qué no la hay.
    this.logger.warn("Página OCR falló tras reintentos; se continúa sin su texto (caso 5).", {
      documentId: payload.documentId,
      pageIndex: payload.pageIndex,
    });
  }

  private handleRegexFinished(payload: RegexFinished): void {
    // ADR-038 §1: usa la config efectiva del documento (no this.config), ya
    // que un reanalyze puede haber cambiado ner.enabled para este documento
    // sin afectar la config default de la instancia.
    if (!this.effectiveConfigFor(payload.documentId).ner.enabled) {
      // NER desactivado: la etapa de detección termina con Regex solo, no
      // habrá NER_PAGE_FINISHED que incremente el progreso granular. Se
      // emite acá directamente current = total = pageCount (spec
      // Orchestrator.md §8). Tiene que ir *antes* de finishSession: como
      // finishSession corre íntegramente síncrono hasta GROUPING_FINISHED
      // (ver nota de cabecera del archivo), para cuando esa llamada retorna
      // el stage ya pasó a Ready y este PIPELINE_PROGRESS quedaría con el
      // stage equivocado.
      const pageCount = this.documents.get(payload.documentId)?.pageCount;
      if (pageCount !== undefined) {
        this.emitProgress(payload.documentId, pageCount, pageCount);
      }
      // ADR-034 §2: el despacho síncrono del bus garantiza que todos los
      // ENTITY_FOUND de Regex ya fueron procesados por Grouping acá.
      // finishSession es re-ejecutable/idempotente (ADR-038 §2): si
      // reopenSession ya dejó nerFinished=true (reanalyze con ner off,
      // caso 19/20), esta llamada puede coincidir con el auto-finish interno
      // de GroupingEngine; ambas convergen al mismo GROUPING_FINISHED.
      void this.engines.grouping.finishSession(payload.documentId);
    }
  }

  private handleNerPageFinished(payload: NerPageFinished): void {
    // Progreso granular de detección con NER activo: total = pageCount
    // fijado en runDetectionStage; current incrementa una vez por cada
    // NER_PAGE_FINISHED (spec Orchestrator.md §8).
    this.bumpProgress(payload.documentId);
    markFinished(this.pendingNerByDocument, payload.documentId, payload.pageIndex);
  }

  private handleGroupingFinished(payload: GroupingFinished): void {
    const state = this.state.get(payload.documentId);
    if (state === undefined) return;

    // ADR-044 §3, caso 26: el seed del preview anonimizado corre siempre acá,
    // incluida la vía suprimida por cancelación de reanalyze (ver el early
    // return de abajo) — ADR-038 §6.
    if (!this.suspendedPreviews.has(payload.documentId))
      this.seedAnonymizedPreview(payload.documentId);

    if (state.cancelRequested) {
      // ADR-038 §6, caso 22: GROUPING_FINISHED disparado por el
      // finishSession que cancelReanalyze() invoca (o un evento tardío tras
      // cancel() de un import) — el stage/PIPELINE_CANCELLED los gestiona
      // cancel()/cancelReanalyze() directamente; acá se suprime el
      // PIPELINE_READY derivado.
      return;
    }
    // Antes de avisar: la interfaz lee el resumen con este `Ready` (ADR-279 §1).
    if (this.redetecting.has(payload.documentId)) this.settleDetected(payload.documentId);
    this.state.update(payload.documentId, { stage: PipelineStage.Ready, progress: 100 });
    // ADR-252: termina el turno de análisis. La sesión sigue viva hasta su cierre.
    this.releaseActiveDocument(payload.documentId);
    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, {
      documentId: payload.documentId,
      groupCount: payload.groupCount,
      conflictCount: payload.conflictCount,
    });
    // ADR-151 §1: en el mismo turno en que se alcanza Ready, no antes (un
    // documento cancelado/fallido no llega acá — ver el early return de
    // arriba) ni al cargar el documento (se tiraría si el usuario cancela a
    // mitad del escaneo, ver "Alternativas consideradas" del ADR).
    // ADR-189 §3: solo la PRIMERA vez que este documento llega a `Ready` —
    // un `Ready` posterior (agregado manual, reanálisis, eliminar o
    // restaurar) no repite el precalentado; el preview mediado de ADR-044
    // (`seedAnonymizedPreview`, ya invocado arriba) sigue actualizando las
    // páginas afectadas en cada uno de esos casos.
    if (
      !this.suspendedPreviews.has(payload.documentId) &&
      !this.prewarmedDocuments.has(payload.documentId)
    ) {
      this.prewarmedDocuments.add(payload.documentId);
      this.prewarmFirstPagePreview(payload.documentId);
    }
  }

  // ─── Mediación grupos→Render del preview (ADR-044) ───

  private handleEntityGroupCreated(payload: EntityGroupCreated): void {
    this.trackGroupPagesAndMarkDirty(payload.documentId, payload.group);
  }

  private handleEntityGroupUpdated(payload: EntityGroupUpdated): void {
    this.trackGroupPagesAndMarkDirty(payload.documentId, payload.group);
  }

  private handleEntityGroupRemoved(payload: EntityGroupRemoved): void {
    // El payload no trae `members` (Contracts.md §8): las páginas afectadas
    // son las previamente conocidas del mapa retenido (§13 caso 27).
    const groupMap = this.groupPagesByDocument.get(payload.documentId);
    const knownPages = groupMap?.get(payload.groupId);
    groupMap?.delete(payload.groupId);
    if (knownPages !== undefined) this.markPagesDirty(payload.documentId, knownPages);
  }

  private trackGroupPagesAndMarkDirty(documentId: string, group: EntityGroup): void {
    const groupMap = this.groupPagesByDocument.get(documentId) ?? new Map<string, Set<number>>();
    this.groupPagesByDocument.set(documentId, groupMap);
    const previousPages = groupMap.get(group.id) ?? new Set<number>();
    const currentPages = new Set<number>(group.members.map((member) => member.pageIndex));
    groupMap.set(group.id, currentPages);
    // Páginas afectadas = actuales ∪ previamente conocidas (detecta páginas
    // que el grupo abandonó por merge/split/dropOccurrences, §Decisión 3).
    const affectedPages = new Set<number>([...previousPages, ...currentPages]);
    this.markPagesDirty(documentId, affectedPages);
  }

  /**
   * Marca páginas sucias para el flush del preview mediado (§Decisión 3). En
   * las etapas pre-Ready (caso 26) es un no-op deliberado: el seed de
   * GROUPING_FINISHED va a recomputar TODAS las páginas desde el snapshot
   * completo, así que acumular acá sería redundante (y el flush nunca
   * correría de todos modos, sin necesidad de guardarlas para más tarde).
   */
  private markPagesDirty(documentId: string, pages: ReadonlySet<number>): void {
    if (pages.size === 0) return;
    for (const pageIndex of pages) this.incrementInteractionRevision(documentId, pageIndex);
    if (this.isPreReadyStage(documentId)) return;
    const dirty = this.dirtyPagesByDocument.get(documentId) ?? new Set<number>();
    for (const pageIndex of pages) dirty.add(pageIndex);
    this.dirtyPagesByDocument.set(documentId, dirty);
    this.scheduleFlush(documentId);
  }

  private incrementInteractionRevision(documentId: string, pageIndex: number): void {
    const revisions = this.interactionRevisionsByDocument.get(documentId);
    if (revisions === undefined || revisions[pageIndex] === undefined) return;
    revisions[pageIndex] += 1;
  }

  private isPreReadyStage(documentId: string): boolean {
    const stage = this.state.get(documentId)?.stage;
    return stage === undefined || PRE_READY_STAGES.has(stage);
  }

  /** Coalescido por microtask (§13 caso 27): una ráfaga de eventos en el mismo tick agenda un único flush. */
  private scheduleFlush(documentId: string): void {
    if (this.flushScheduledDocuments.has(documentId)) return;
    this.flushScheduledDocuments.add(documentId);
    queueMicrotask(() => {
      this.flushScheduledDocuments.delete(documentId);
      this.flushDirtyPages(documentId);
    });
  }

  private flushDirtyPages(documentId: string): void {
    if (this.suspendedPreviews.has(documentId)) return;
    const dirty = this.dirtyPagesByDocument.get(documentId);
    if (dirty === undefined || dirty.size === 0) return;
    this.dirtyPagesByDocument.delete(documentId);
    // Defensivo: el documento pudo cerrarse mientras se esperaba el microtask.
    if (!this.state.has(documentId)) return;

    const snapshot = this.engines.grouping.getSnapshot(documentId);
    const ctx = this.mediatedPreviewCtx(documentId);

    // A diferencia del seed, el flush SIEMPRE renderiza cada página sucia,
    // incluso si `replacements` quedó vacío (p. ej. único grupo de la página
    // deshabilitado o eliminado): así el preview vuelve al original en vez de
    // quedar con el `lastAnonymizedInputs` stale de antes de la edición (bug
    // 2 de ADR-044 — el toggle off→on recompone del snapshot, no de un
    // estado filtrado previo).
    for (const pageIndex of dirty) {
      const replacements = buildPageReplacements(pageIndex, snapshot.groups);
      this.renderMediatedPreview(documentId, pageIndex, replacements, ctx);
    }
  }

  /**
   * Seed inicial del preview anonimizado (§Decisión 3, caso 26): corre en
   * cada `GROUPING_FINISHED`, incluida la vía suprimida por cancelación de
   * `reanalyze` (ADR-038 §6, ver `handleGroupingFinished`). La cascada
   * síncrona hasta acá + el `rememberInput` síncrono de `RenderEngine.renderPage`
   * garantizan que el primer `RENDER_REQUESTED` que la UI emita al observar
   * `Ready` reconstruya ya con reemplazos reales — cierra el deadlock de
   * arranque del preview (ADR-044 §Contexto, bug 1). Corre también en la vía
   * suprimida por cancelación de `reanalyze` (`handleGroupingFinished`), donde
   * la señal del documento ya está abortada — de ahí que use una señal propia
   * (`mediatedPreviewCtx`, v1.5.1) y no la de `abortRegistry`.
   */
  private seedAnonymizedPreview(documentId: string, rasterize = true): void {
    const document = this.documents.get(documentId);
    if (document === undefined) return;
    // El barrido completo del snapshot cubre cualquier página que haya
    // quedado marcada sucia durante las etapas pre-Ready (acumulada pero
    // nunca flusheada, caso 26): se descarta para no duplicar el render.
    this.dirtyPagesByDocument.delete(documentId);

    const snapshot = this.engines.grouping.getSnapshot(documentId);
    const ctx = this.mediatedPreviewCtx(documentId);

    for (let pageIndex = 0; pageIndex < document.pageCount; pageIndex++) {
      const replacements = buildPageReplacements(pageIndex, snapshot.groups);
      const input = this.createMediatedPreviewInput(documentId, pageIndex, replacements);
      const hadPreviewRequest = this.engines.render.preparePreviewInput(input);
      // Seed metadata for every page, but rasterize only pages that have work
      // or were already requested/materialized. Refreshing an in-flight page
      // bumps its scheduler generation before its older raster can settle.
      if (rasterize && (replacements.length > 0 || hadPreviewRequest)) {
        this.renderMediatedPreviewInput(input, ctx);
      }
    }
  }

  /**
   * `EngineContext` con una señal PROPIA, nunca ligada a `abortRegistry`
   * (v1.5.1, `Orchestrator.md` nota de cabecera): `cancelReanalyze` (ADR-038
   * §6) aborta la señal del documento **antes** de `await finishSession(...)`,
   * y como esa llamada corre síncrona hasta `GROUPING_FINISHED`, el seed que
   * `handleGroupingFinished` dispara en esa vía se ejecutaría con la señal ya
   * abortada si reusara `abortRegistry` — `renderPage` rechazaría con
   * `CancelledError` antes de `rememberInput`, y el seed nunca poblaría
   * `lastAnonymizedInputs`. El seed/flush del preview mediado ya son
   * "best-effort... inmunes al supersede" (ADR-044 §3); acá quedan además
   * inmunes a la cancelación del documento, sin tocar el orden
   * `abort`/`finishSession` de `cancelReanalyze` (ADR-038 intacto).
   *
   * (v1.5.4, ADR-052 §3 — amendment de ADR-044 §3): "nunca abortada" era
   * demasiado ancho — dejaba renders mediados corriendo contra un documento
   * cuyo proxy de Render `closeDocument`/`dispose` ya destruyeron, con su
   * `PREVIEW_UPDATED` tardío dejando un blob URL que nadie iba a revocar. La
   * señal pasa a ser **por documento** (`mediatedPreviewControllers`),
   * reutilizada entre llamadas de `seedAnonymizedPreview`/`flushDirtyPages`
   * para el mismo documento: inmune a la **cancelación** (`cancelReanalyze`
   * no la toca, invariante intacto) pero no a la **baja**
   * (`closeDocument`/`dispose` la abortan y la limpian del mapa).
   */
  private mediatedPreviewCtx(documentId: string): EngineContext {
    let controller = this.mediatedPreviewControllers.get(documentId);
    if (controller === undefined) {
      controller = new AbortController();
      this.mediatedPreviewControllers.set(documentId, controller);
    }
    return this.ctxFor(controller.signal, documentId);
  }

  /**
   * Invocación directa de `renderPage` para el preview mediado (§Decisión 1):
   * mismo patrón que el `RenderPageProvider` del export (ADR-014/ADR-043) —
   * inmune al supersede de `RENDER_REQUESTED` (`Render_Engine.md` §13 caso 21).
   * Best-effort: un fallo se loguea y no interrumpe las demás páginas ni
   * escala a `PIPELINE_FAILED` (el preview nunca es una razón para fallar el
   * pipeline).
   *
   * ADR-058 §5 / Orchestrator.md v1.7.1 ítem 22b: adjunta `lineWords` acá,
   * centralizado, en vez de en cada call site — `flushDirtyPages` y
   * `seedAnonymizedPreview` son los dos únicos caminos que llegan a este
   * método y lo heredan sin tocarlos. `makeRenderPageProvider.renderFull`
   * (el del export) no pasa por acá — ver el comentario en ese método para
   * por qué repite el cálculo en vez de compartirlo.
   */
  private renderMediatedPreview(
    documentId: string,
    pageIndex: number,
    replacements: ReadonlyArray<Replacement>,
    ctx: EngineContext,
  ): void {
    this.renderMediatedPreviewInput(
      this.createMediatedPreviewInput(documentId, pageIndex, replacements),
      ctx,
    );
  }

  private createMediatedPreviewInput(
    documentId: string,
    pageIndex: number,
    replacements: ReadonlyArray<Replacement>,
  ): RenderPageInput {
    // `Page.words` del Document retenido; ausente (documento ya cerrado,
    // página fuera de rango) degrada a [] — `selectLineWords` sobre un
    // array vacío ya se comporta bien (ADR-058 §5: sin vecinas utilizables,
    // el kernel cae a shrink-to-fit).
    const pageWords = this.documents.get(documentId)?.pages[pageIndex]?.words ?? [];
    const lineWords = selectLineWords(pageWords, replacements);
    return {
      documentId,
      pageIndex,
      kind: "anonymized",
      mode: "preview",
      replacements,
      interactionRevision: this.getPreviewInteractionRevision(documentId, pageIndex) ?? 0,
      ...(lineWords !== undefined ? { lineWords } : {}),
    };
  }

  private renderMediatedPreviewInput(input: RenderPageInput, ctx: EngineContext): void {
    const { documentId, pageIndex } = input;
    this.engines.render.renderPage(input, ctx).catch((err: unknown) => {
      this.logger.warn("Render mediado del preview anonimizado falló (best-effort, ADR-044).", {
        documentId,
        pageIndex,
        reason: err instanceof Error ? err.message : String(err),
      });
    });
  }

  /**
   * Precalienta la página 1 del lado original al llegar a `Ready` (ADR-151
   * §1): invocación directa (mismo patrón que `renderMediatedPreview`, no la
   * vía `RENDER_REQUESTED` del visor), así que `RenderEngine` la despacha con
   * prioridad de "preview no visible" (20, `05_Worker_Architecture.md` §6.2 /
   * `render.engine.ts` `PREVIEW_PRIORITY_NOT_VISIBLE`) — no puede competir con
   * un export. Sin `scale`: cae al `previewScale` default, la escala con la
   * que el visor pide al montar con zoom 1. Best-effort: un fallo se loguea y
   * nunca escala a `PIPELINE_FAILED` — el preview no es motivo para fallar el
   * pipeline. No hace falta tocar el visor ni el store: `bus-bridge.ts` ya
   * escribe todo `PREVIEW_UPDATED` en `viewer.store.previewByPage` haya o no
   * un visor montado, así que el precalentado queda ahí para cuando ②b monte.
   */
  private prewarmFirstPagePreview(documentId: string): void {
    const ctx = this.mediatedPreviewCtx(documentId);
    const input: RenderPageInput = {
      documentId,
      pageIndex: 0,
      kind: "original",
      mode: "preview",
    };
    this.engines.render.renderPage(input, ctx).catch((err: unknown) => {
      this.logger.warn(
        "Precalentado de la página 1 (lado original) falló (best-effort, ADR-151).",
        {
          documentId,
          reason: err instanceof Error ? err.message : String(err),
        },
      );
    });
  }

  /**
   * Guard de llegada tardía (ADR-052 §2, v1.5.4): si `documentId` ya no está
   * en `state` (el documento cerró), el `PREVIEW_UPDATED` es tardío — llegó
   * después del `revokeByPrefix` de `closeDocument`, y ese `documentId` no
   * lo vuelve a barrer ningún cierre futuro. El URL ya lo creó el motor
   * (ADR-034 §5); si el Orchestrator no lo revoca acá, nadie lo revoca
   * nunca. Es determinista: entre `revokeByPrefix` y `state.delete` de
   * `closeDocument` no hay ningún `await`, así que un `PREVIEW_UPDATED` que
   * llegue **durante** el `await unloadDocument` todavía ve `state.has ===
   * true` y se registra normal (lo barre el `revokeByPrefix` de después).
   */
  private handlePreviewUpdated(payload: PreviewUpdated): void {
    if (!this.state.has(payload.documentId) || this.suspendedPreviews.has(payload.documentId)) {
      URL.revokeObjectURL(payload.canvasBlobUrl);
      this.logger.warn(
        "PREVIEW_UPDATED tardío para un documento cerrado o suspendido; blob URL revocado.",
        {
          documentId: payload.documentId,
          pageIndex: payload.pageIndex,
        },
      );
      return;
    }
    this.blobTracker.set(
      previewBlobKey(payload.documentId, payload.pageIndex, payload.kind),
      payload.canvasBlobUrl,
    );
  }

  private handlePreviewPageFailed(_payload: PreviewPageFailed): void {
    // Placeholder en la UI (06_Pipeline.md §10); sin acción adicional del Orchestrator.
  }

  private handleRenderFailed(_payload: RenderFailedPayload): void {
    // Fatal de batch de RenderEngine (`renderPages`); este hito no despacha
    // `renderPages` desde el Orchestrator (solo `renderPage`/`rasterizePage`
    // singulares vía pool), así que esta rama es defensiva. Un fallo de dibujo
    // durante un export llega como `EXPORT_FAILED` y el documento vuelve a su
    // etapa (ADR-277 §1).
  }

  private handleExportRequested(payload: ExportRequested): void {
    // v1.2.1 (bug #6, caso 24): `.catch` terminal de última instancia — `runExport`
    // ya resuelve sus fallos, pero `enqueueExport`/`runExportChain` corren
    // disparados (`void`) desde un handler de evento síncrono que no puede
    // propagar rechazos; sin este seatbelt, cualquier fallo no previsto en esa
    // cadena se vuelve un unhandled rejection silencioso. Tampoco acá hay
    // `PIPELINE_FAILED` (ADR-277 §1).
    this.enqueueExport(payload.documentId, payload.options).catch((err: unknown) => {
      this.returnFromExport(payload.documentId);
      this.logger.error("El export terminó con un error no previsto.", {
        documentId: payload.documentId,
        reason: err instanceof Error ? err.message : String(err),
      });
    });
  }

  /** Guard de llegada tardía (ADR-052 §2, v1.5.4) — mismo tratamiento que `handlePreviewUpdated`. */
  private handleExportFinished(payload: ExportFinished): void {
    if (!this.state.has(payload.documentId)) {
      URL.revokeObjectURL(payload.blobUrl);
      this.logger.warn("EXPORT_FINISHED tardío para un documento ya cerrado; blob URL revocado.", {
        documentId: payload.documentId,
      });
      return;
    }
    if (this.cancelledExports.has(payload.documentId)) {
      URL.revokeObjectURL(payload.blobUrl);
      this.logger.warn("EXPORT_FINISHED de un export cancelado; blob URL revocado.", {
        documentId: payload.documentId,
      });
      return;
    }
    this.blobTracker.set(exportBlobKey(payload.documentId), payload.blobUrl);
    // `setStage` y no `state.update`: la transición a `Done` que pide el spec
    // (`Orchestrator.md` §8, fila `EXPORT_FINISHED`) tiene que **emitirse**,
    // no solo guardarse. Con `state.update` el estado interno pasaba a `Done`
    // y `PIPELINE_STAGE_CHANGED` nunca salía, así que para la UI el stage
    // quedaba en `Exporting` **para siempre** tras un export exitoso: el
    // botón "Exportar" desaparecía (su gate es `{Ready, Done}`), "Cancelar"
    // seguía visible, y el `blobUrl` recién generado quedaba inalcanzable —
    // el documento inutilizable justo después de terminar bien. Todas las
    // demás transiciones de este archivo ya usaban `setStage`.
    this.setStage(payload.documentId, PipelineStage.Done);
  }

  private returnFromExport(documentId: string): void {
    if (!this.state.has(documentId)) return;
    const previous = this.stageBeforeExport.get(documentId) ?? PipelineStage.Ready;
    this.stageBeforeExport.delete(documentId);
    if (this.state.get(documentId)?.stage === PipelineStage.Exporting)
      this.setStage(documentId, previous);
  }

  /** ADR-277 §1: el documento vuelve a su etapa; la UI lee el error del payload. */
  private handleExportFailed(payload: ExportFailed): void {
    if (!this.state.has(payload.documentId) || this.cancelledExports.has(payload.documentId))
      return;
    this.reportedExportFailures.add(payload.documentId);
    this.returnFromExport(payload.documentId);
  }

  private handleDocumentClosed(payload: DocumentClosed): void {
    void this.closeDocument(payload.documentId);
  }

  private handleCancelRequested(payload: CancelRequested): void {
    void this.cancel(payload.documentId, payload.jobId);
  }

  private handleWorkerJobTimeout(payload: WorkerJobTimeout): void {
    this.logger.warn("Job de worker excedió el timeout.", {
      jobId: payload.jobId,
      timeoutMs: payload.timeoutMs,
    });
  }

  private handleWorkerPoolSaturated(payload: WorkerPoolSaturated): void {
    this.logger.warn("Pool de workers saturado (backpressure).", {
      type: payload.type,
      queueLength: payload.queueLength,
    });
  }

  // ─── Helpers ───

  private poolSizeFor(key: ManagedPoolKey): number {
    switch (key) {
      case "pdf":
        return this.config.workerPool.pdfPoolSize;
      case "ocr":
        return this.config.workerPool.ocrPoolSize;
      case "ner":
        return this.config.workerPool.nerPoolSize;
      case "render":
        return this.config.workerPool.renderPoolSize;
      case "convert":
        // ADR-239 §1: tamaño fijo 1, un job por documento; no es un campo de config.
        return 1;
    }
  }

  private async waitWhilePaused(documentId: string): Promise<void> {
    while (this.activeDocumentId === documentId && this.analysisPause) {
      await this.analysisPause.wait;
    }
  }

  private ctxFor(signal: AbortSignal, documentId: string): EngineContext {
    return {
      waitForResume: () =>
        this.analysisPause && this.activeDocumentId === documentId
          ? this.waitWhilePaused(documentId)
          : undefined,
      bus: this.bus,
      logger: this.logger,
      cache: this.cache,
      abortSignal: signal,
      config: this.effectiveConfigFor(documentId),
    };
  }

  /** Config efectiva del documento (ADR-038 §1): la de `reanalyze`, o `this.config` si no hay override. */
  private effectiveConfigFor(documentId: string): EngineConfig {
    return this.effectiveConfigByDocument.get(documentId) ?? this.config;
  }

  /**
   * `Cancelled` es **terminal**: ningún evento tardío lo pisa.
   *
   * Sin esto, un documento cancelado volvía a su etapa de trabajo. `cancel()`
   * aborta la señal y deja el stage en `Cancelled`, pero los jobs que ya
   * estaban en vuelo siguen resolviendo, y sus handlers llamaban `setStage` y
   * `emitProgress` sin mirar si todavía tenía sentido. El usuario veía
   * "Cancelado" y medio segundo después "Buscando datos sensibles: página 500
   * de 500…" — la app diciéndole que seguía procesando el documento que acababa
   * de pedir que no procesara (ADR-134).
   *
   * La guarda va acá y no en cada handler a propósito: son muchos caminos y
   * alcanza con que uno se olvide. `cancel()` escribe el stage con
   * `state.update` directo, así que no se bloquea a sí mismo.
   *
   * **No mira `cancelRequested`**, que `cancelReanalyze` también levanta:
   * cancelar un reanalyze vuelve a `Ready` a propósito (caso 22 del spec) y
   * tiene que poder seguir escribiendo su stage.
   */
  private isCancelled(documentId: string): boolean {
    return this.state.get(documentId)?.stage === PipelineStage.Cancelled;
  }

  private setStage(documentId: string, stage: PipelineStage): void {
    if (this.isCancelled(documentId)) return;
    const updated = this.state.update(documentId, { stage });
    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, {
      documentId,
      stage,
      progress: updated.progress,
    });
  }

  /**
   * Emite PIPELINE_PROGRESS con el `stage` vigente del documento en el
   * momento de la emisión (payload canónico, `Contracts.md` §8:
   * `{ documentId, stage, current, total }`). No-op si el documento no
   * tiene `PipelineState` (p. ej. eventos emitidos sin un `importDocument`
   * previo, como en los tests de la matriz emisor→receptor).
   */
  private emitProgress(documentId: string, current: number, total: number): void {
    const state = this.state.get(documentId);
    if (state === undefined) return;
    // Un documento cancelado no reporta progreso: ver `isCancelled` (ADR-134).
    if (state.stage === PipelineStage.Cancelled) return;
    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, {
      documentId,
      stage: state.stage,
      current,
      total,
    });
  }

  /**
   * Incrementa en 1 el `current` del tracker de progreso granular por
   * página del documento (OCR/NER, spec Orchestrator.md §8) y emite
   * PIPELINE_PROGRESS. `current` nunca supera `total`. No-op si no hay un
   * tracker activo para el documento (mismos casos defensivos que
   * `emitProgress`).
   */
  private bumpProgress(documentId: string): void {
    const progress = this.progressByDocument.get(documentId);
    if (progress === undefined) return;
    const current = Math.min(progress.current + 1, progress.total);
    this.progressByDocument.set(documentId, { total: progress.total, current });
    this.emitProgress(documentId, current, progress.total);
  }

  private releaseActiveDocument(documentId: string): void {
    if (this.activeDocumentId !== documentId) return;
    this.resumeAnalysis();
    this.activeDocumentId = undefined;
  }

  /** Idempotente: si ya está en Failed, no vuelve a emitir PIPELINE_FAILED. */
  private failPipeline(documentId: string, err: unknown): void {
    // Idempotente y defensivo: si el documento ya no existe (p. ej. una
    // carrera con closeDocument()/cancel()) o ya está Failed, no hace nada.
    if (!this.state.has(documentId)) return;
    if (this.state.get(documentId)?.stage === PipelineStage.Failed) return;

    const serialized = this.serializeError(err);

    this.state.addError(documentId, {
      stage: this.state.get(documentId)?.stage ?? PipelineStage.Failed,
      code: serialized.code,
      message: serialized.message,
      documentId,
    });
    this.state.update(documentId, { stage: PipelineStage.Failed });
    this.releaseActiveDocument(documentId);
    this.bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, {
      documentId,
      error: serialized,
    });
  }

  private serializeError(err: unknown): SerializedEngineError {
    return err instanceof EngineError ? err.serialize() : this.toGenericSerializedError(err);
  }

  private toGenericSerializedError(err: unknown): {
    readonly code: EngineErrorCode;
    readonly engineId: "core";
    readonly message: string;
    readonly retryable: boolean;
    readonly details: Readonly<Record<string, unknown>>;
  } {
    // Ya serializado (un SerializedEngineError suelto, sin la clase).
    if (
      err !== null &&
      typeof err === "object" &&
      "code" in err &&
      "message" in err &&
      "retryable" in err
    ) {
      const candidate = err as {
        readonly code: EngineErrorCode;
        readonly message: string;
        readonly retryable: boolean;
        readonly details?: Readonly<Record<string, unknown>>;
      };
      return {
        code: candidate.code,
        engineId: "core",
        message: candidate.message,
        retryable: candidate.retryable,
        details: candidate.details ?? {},
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      code: EngineErrorCode.INVALID_INPUT,
      engineId: "core",
      message,
      retryable: false,
      details: {},
    };
  }

  private validateImportInput(input: ImportDocumentInput): void {
    if (input == null) {
      throw new InvalidInputError("input es null o undefined.");
    }
    if (input.buffer.byteLength === 0) {
      throw new InvalidInputError("buffer vacío.", { documentId: input.documentId });
    }
    if (this.state.has(input.documentId)) {
      throw new InvalidInputError(`documentId ${input.documentId} ya existe (documento abierto).`, {
        documentId: input.documentId,
      });
    }
    if (this.activeDocumentId !== undefined && this.activeDocumentId !== input.documentId) {
      throw new InvalidInputError(
        `Todavía se está analizando el documento ${this.activeDocumentId}.`,
        { documentId: input.documentId, activeDocumentId: this.activeDocumentId },
      );
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) throw new OrchestratorDisposedError();
  }
}
