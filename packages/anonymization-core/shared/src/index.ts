/**
 * @anonly/shared — Punto único de export del paquete.
 *
 * Todo consumer del Core importa desde "@anonly/shared".
 * Nada se importa desde rutas internas (Code_Standards.md §3).
 *
 * Fuente de verdad: docs/core/Contracts.md.
 */

// Constantes nombradas (Contracts.md §6)
export {
  IMAGE_MAX_PIXELS,
  IMAGE_MAX_SIDE,
  DOCX_CLOSE_WORKER_CHARS,
  WORD_BATCH_MAX_FILE_BYTES,
  WORD_BATCH_MAX_FILES,
  WORD_BATCH_MAX_HELD_BYTES,
  DOCX_MAX_CHARS,
  HIDDEN_LAYER_MIN_IMAGE_COVERAGE,
  TEXT_VISIBILITY_LUMA_DELTA,
  TEXT_VISIBILITY_MIN_AREA_RATIO,
  TEXT_VISIBILITY_MIN_HEIGHT_PT,
  TEXT_VISIBILITY_MIN_PIXELS,
  TEXT_VISIBILITY_OWN_AREA_MARGIN_PX,
  HIDDEN_LAYER_COVERING_IMAGE_COVERAGE,
  HIDDEN_LAYER_FUSION_MIN_OVERLAP,
  HIDDEN_LAYER_FUSION_MAX_AREA_RATIO,
  SPARSE_SCAN_MAX_CHARS,
  MAX_RENDER_SCALE,
  PREVIEW_CACHE_MAX_BYTES,
  REPLACEMENT_FONT_HEIGHT_RATIO,
  AVG_GLYPH_ADVANCE_RATIO,
  DEGRADED_FONT_RATIO,
  MAX_EDIT_CHECKPOINTS,
  FORMAT_MAX_VARIANTS,
  FORMAT_MAX_PIECES,
  FORMAT_MAX_REPEAT,
  FORMAT_MAX_TEXT,
  FORMAT_MAX_CONTEXT,
  FORMAT_MAX_STATES,
  USER_TYPE_NAME_MAX,
  USER_TYPE_SHORT_LABEL_MAX,
  FORMAT_ADMITTING_BASE_TYPES,
  DEFAULT_DETECTION_CONFIG,
} from "./constants.js";

// ADR-238 §6: la tabla de salidas por formato de origen.
export { exportOutputsFor, defaultExportOutput, exportExtension } from "./source-format.js";

// ADR-219 §1: estrecha un EntityTypeId a un tipo propio.
export { isUserEntityType } from "./user-entity-type.js";

// ADR-219 §3-§4 / ADR-220 §5: clave y máscara de un valor bajo un tipo propio.
export { alphanumericKey } from "./alphanumeric-key.js";
export { maskByCharacters } from "./mask-by-characters.js";

// Estimación de ancho de token de la escalera de abreviaturas (ADR-057 §5)
export { estimateTokenWidth } from "./estimate-token-width.js";

// Hit-test geométrico palabras↔región (ADR-061 §4)
export { wordsInRect } from "./words-in-rect.js";

// Predicado de "misma línea" — ADR-061 §2 errata
export { sharesVerticalBand } from "./shares-vertical-band.js";

// ADR-127: el solapamiento 2D, una sola vez para todo el Core.
export { rectsOverlap } from "./rects-overlap.js";

// ADR-128: el esqueleto del entry-point de un worker de motor, una sola vez.
// Solo tiene sentido invocarlo DENTRO de un Worker; importarlo desde el hilo
// principal no ejecuta nada (el módulo no toca `self` a nivel de módulo).
export { startWorkerEntry, postWorkerMessage } from "./worker-entry.js";
export type { WorkerEntryDefinition, WorkerJobContext } from "./worker-entry.js";

// Normalización de comparación de texto libre — ADR-061 §2 errata
export { normalizeForComparison, normalizeEntityValue } from "./normalize-for-comparison.js";
// ADR-105: la primitiva de contexto vive acá porque regex-engine y ner-engine
// la necesitan igual y no pueden importarse entre sí (P-1/P-2).
export { buildOccurrenceContext, OCCURRENCE_CONTEXT_CHARS } from "./occurrence-context.js";

// Léxico de nombres de pila — ADR-091 §1. El dato se comparte; la política de
// cómo interpretarlo (`inferPersonGender`) se queda en `grouping-engine`.
export { GENDER_LEXICON } from "./gender-lexicon.generated.js";
export type { GenderLexicon, GenderLexiconLabel } from "./types.js";

// Enums
export {
  EngineId,
  EventChannel,
  EngineEvents,
  EntityType,
  ReplacementMode,
  DetectionSource,
  AnnotationKind,
  ConflictReason,
  PipelineStage,
  EngineErrorCode,
} from "./enums.js";
export type { PersonGender, PersonGenderChoice, RuleScope, WorkerJobType } from "./enums.js";

// Modelos de datos (03_Data_Model.md)
export type {
  BoundingBox,
  PreviewWordPosition,
  PreviewCoveredRegion,
  PreviewInteractionGeometry,
  WordSpan,
  Word,
  Page,
  HiddenLayer,
  OcrRegion,
  DocumentMetadata,
  Document,
  DocumentSourceKind,
  Occurrence,
  OccurrenceContext,
  OccurrenceRef,
  EntityGroup,
  ReplacementPreviews,
  SyntheticRequest,
  Replacement,
  ManualEntityRequest,
  TextMatch,
  EditPreviewRequest,
  EditPreviewGroup,
  EditPreview,
  RuleTarget,
  Rule,
  Annotation,
  ConflictCandidate,
  Conflict,
  PipelineError,
  PipelineState,
  WorkerJob,
  WorkerJobPayload,
  PdfParsePayload,
  OcrPagePayload,
  OcrOrientation,
  OcrOrientationPayload,
  OcrOrientationResult,
  NerPagePayload,
  RenderPagePayload,
  ExportPagePayload,
  ExportSavePayload,
  LoadDocumentPayload,
  UnloadDocumentPayload,
  RasterizePagePayload,
  RenderLegendPayload,
  RenderLegendPageResult,
  MarkerLegendEntry,
  MarkerLegendRow,
  NerKernelSpan,
  NerKernelProgress,
  ExportOptions,
  ExportMetadata,
  // Formato de origen y salida (Contracts.md §5.3, ADR-238)
  SourceFormat,
  UnsupportedFormatReason,
  ExportOutput,
  DocxUnavailableReason,
  DrawnImage,
  CoverImagePartInput,
  CoveredImagePart,
  CoverImagePartPayload,
  TextVisibility,
  RenderedPageWithText,
  TextLayerWord,
  ExportedPdfReader,
  ReadExportedTextPayload,
  WorkerCapabilities,
  EncodedPageImage,
  // Tipos propios, formatos y catálogos por país (Contracts.md §5.2)
  CountryCode,
  UserEntityTypeId,
  EntityTypeId,
  UserEntityTypeDefinition,
  FormatCharClass,
  FormatSeparator,
  FormatPiece,
  FormatDefinition,
  CatalogFormatKind,
  CatalogFormatInfo,
  CatalogFormatRef,
  BaseFormatSetting,
  DetectionConfig,
  UserEntityTypeIssueCode,
  UserEntityTypeValidationContext,
  UserEntityTypeValidation,
  FormatIssueCode,
  FormatIssue,
  FormatValidationContext,
  FormatValidation,
  FormatTestMatch,
  FormatComparisonInput,
  FormatComparison,
  FormatsFileContent,
  FormatsFileIssueCode,
  FormatsFileValidation,
} from "./types.js";

// Interfaces base (Contracts.md §3)
export type {
  IEngine,
  EngineContext,
  EngineConfig,
  EngineConfigOverrides,
  PdfEngineConfig,
  IEventBus,
  EventHandler,
  Unsubscribe,
  ILogger,
  ICache,
  WorkerPoolConfig,
  NerConfig,
  NerWasmPaths,
  OcrConfig,
  ReanalyzeConfigPatch,
  GroupingConfig,
  RenderConfig,
  ExportConfig,
  ConvertConfig,
  WorkerLike,
  WorkerFactory,
  WorkerEntryKind,
  CoreRuntimeOptions,
  Serializable,
  WorkerInbound,
  WorkerOutbound,
  LogLevel,
} from "./interfaces.js";

// Errores (Contracts.md §4)
export {
  EngineError,
  EngineNotInitializedError,
  EngineDisposedError,
  InvalidInputError,
  UnsupportedFormatError,
  WorkerCrashedError,
  CancelledError,
  isEngineErrorCode,
} from "./errors.js";
export type { SerializedEngineError } from "./errors.js";

// Eventos y payloads (Contracts.md §8 + 04_Event_System.md)
// Interfaces individuales + type map (sin namespace, compatible con verbatimModuleSyntax)
export type {
  EventPayloadMap,
  // Pipeline
  DocumentImported,
  PipelineStageChanged,
  PipelineProgress,
  PipelineReady,
  PipelineCancelled,
  PipelineFailed,
  CancelRequested,
  // PDF
  PageParsed,
  DocumentParsed,
  PdfPasswordRequired,
  PdfInvalid,
  ConversionPageFinished,
  OfficePasswordRequired,
  // OCR
  OcrStarted,
  OcrPageFinished,
  OcrFinished,
  OcrPageFailed,
  // Detectores
  EntityFound,
  RegexFinished,
  NerStarted,
  NerModelLoading,
  NerModelReady,
  NerPageFinished,
  NerFinished,
  // Grouping
  EntityGroupCreated,
  EntityGroupUpdated,
  EntityGroupRemoved,
  GroupReplacementChanged,
  GroupToggled,
  ConflictDetected,
  ConflictResolved,
  GroupingFinished,
  // Render
  PreviewUpdated,
  PreviewPageFailed,
  RenderRequested,
  RenderFinished,
  RenderFailed,
  // Export
  ExportRequested,
  ExportStarted,
  ExportProgress,
  ExportFinished,
  ExportFailed,
  // Workers
  WorkerJobDispatched,
  WorkerJobCompleted,
  WorkerJobFailed,
  WorkerJobCancelled,
  WorkerJobTimeout,
  WorkerPoolSaturated,
  // UI inputs
  GroupUpdateRequested,
  GroupMergeRequested,
  GroupSplitRequested,
  GroupRemoveRequested,
  RuleCreated,
  RuleUpdated,
  RuleDeleted,
  ConflictResolveRequested,
  DocumentClosed,
} from "./events.js";

// Transferable (Contracts.md §7)
export { makeTransferable, isTransferable } from "./transferable.js";
export type { Transferable } from "./transferable.js";

// Sintetizador (ADR-012-Replacement-Modes.md, Contracts.md §5-§6, ADR-072 §2)
export { synthesize } from "./synthesizer.js";

// Convertir archivos (Contracts.md §3.6, ADR-257)
export type {
  ArrangedPage,
  ImagePdfOptions,
  ExcelSheetsMode,
  CompareInput,
  ComparisonSide,
  FileComparison,
  FileDifference,
  FileToolFailure,
  FileToolOutput,
  FileToolProgress,
  FileToolRequest,
  FileToolResult,
  FileToolRunOptions,
  IFileTools,
  LayoutFill,
  LayoutImage,
  LayoutLink,
  LayoutPage,
  LayoutRule,
  LayoutRun,
  LegacyOfficeFormat,
  OfficePdfOptions,
  OpenedFile,
  OpenFileInput,
  PageLayout,
  PageCrop,
  PdfCompression,
  PdfCrop,
  PdfFieldValue,
  PdfFontFamily,
  PdfForm,
  PdfFormField,
  PdfNumbering,
  PdfPageSize,
  PdfSplit,
  PdfStamp,
  PdfTextStyle,
  PdfWatermark,
  ScanCorrection,
  ScannedPage,
} from "./file-tools.js";
export { numberOrigin, pageNumbers, watermarkPlacements } from "./page-marks.js";
export type { MarkPlacement, PageNumber } from "./page-marks.js";
