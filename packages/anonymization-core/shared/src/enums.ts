/**
 * @anonly/shared — Enumeradores del Core.
 *
 * Fuente de verdad: docs/core/Contracts.md §1, §2, §5.
 * Toda modificación debe ir con PR de docs aparte que actualice Contracts.md primero.
 */

export enum EngineId {
  Pdf = "pdf",
  Ocr = "ocr",
  Regex = "regex",
  Ner = "ner",
  Grouping = "grouping",
  Render = "render",
  Export = "export",
  Convert = "convert", // ADR-239 §1: todo formato de origen que no es PDF
}

export enum EventChannel {
  Pipeline = "pipeline",
  UI = "ui",
  Pdf = "pdf",
  Ocr = "ocr",
  Regex = "regex",
  Ner = "ner",
  Grouping = "grouping",
  Render = "render",
  Export = "export",
  Workers = "workers",
  Convert = "convert", // ADR-239 §2
}

export enum EngineEvents {
  // Pipeline
  DOCUMENT_IMPORTED = "DOCUMENT_IMPORTED",
  PIPELINE_STAGE_CHANGED = "PIPELINE_STAGE_CHANGED",
  PIPELINE_PROGRESS = "PIPELINE_PROGRESS",
  PIPELINE_READY = "PIPELINE_READY",
  PIPELINE_CANCELLED = "PIPELINE_CANCELLED",
  PIPELINE_FAILED = "PIPELINE_FAILED",
  CANCEL_REQUESTED = "CANCEL_REQUESTED",

  // PDF
  PAGE_PARSED = "PAGE_PARSED",
  DOCUMENT_PARSED = "DOCUMENT_PARSED",
  PDF_PASSWORD_REQUIRED = "PDF_PASSWORD_REQUIRED",
  PDF_INVALID = "PDF_INVALID",

  // Convert (ADR-239 §2): una página convertida; el Orchestrator lo traduce a
  // PIPELINE_PROGRESS en la etapa Importing.
  CONVERSION_PAGE_FINISHED = "CONVERSION_PAGE_FINISHED",
  // ADR-242 §3: un Office cifrado necesita contraseña, o la que llegó no es la
  // correcta. El Orchestrator espera retryWithPassword, como con el PDF.
  OFFICE_PASSWORD_REQUIRED = "OFFICE_PASSWORD_REQUIRED",

  // OCR
  OCR_STARTED = "OCR_STARTED",
  OCR_PAGE_FINISHED = "OCR_PAGE_FINISHED",
  OCR_FINISHED = "OCR_FINISHED",
  OCR_PAGE_FAILED = "OCR_PAGE_FAILED",

  // Detectores
  ENTITY_FOUND = "ENTITY_FOUND",
  REGEX_FINISHED = "REGEX_FINISHED",
  NER_STARTED = "NER_STARTED",
  NER_MODEL_LOADING = "NER_MODEL_LOADING",
  NER_MODEL_READY = "NER_MODEL_READY",
  NER_PAGE_FINISHED = "NER_PAGE_FINISHED",
  NER_FINISHED = "NER_FINISHED",

  // Grouping
  ENTITY_GROUP_CREATED = "ENTITY_GROUP_CREATED",
  ENTITY_GROUP_UPDATED = "ENTITY_GROUP_UPDATED",
  ENTITY_GROUP_REMOVED = "ENTITY_GROUP_REMOVED",
  GROUP_REPLACEMENT_CHANGED = "GROUP_REPLACEMENT_CHANGED",
  GROUP_TOGGLED = "GROUP_TOGGLED",
  CONFLICT_DETECTED = "CONFLICT_DETECTED",
  CONFLICT_RESOLVED = "CONFLICT_RESOLVED",
  GROUPING_FINISHED = "GROUPING_FINISHED",

  // Render
  PREVIEW_UPDATED = "PREVIEW_UPDATED",
  PREVIEW_PAGE_FAILED = "PREVIEW_PAGE_FAILED",
  RENDER_REQUESTED = "RENDER_REQUESTED",
  RENDER_FINISHED = "RENDER_FINISHED",
  RENDER_FAILED = "RENDER_FAILED",

  // Export
  EXPORT_REQUESTED = "EXPORT_REQUESTED",
  EXPORT_STARTED = "EXPORT_STARTED",
  EXPORT_PROGRESS = "EXPORT_PROGRESS",
  EXPORT_FINISHED = "EXPORT_FINISHED",
  EXPORT_FAILED = "EXPORT_FAILED",

  // Workers
  WORKER_JOB_DISPATCHED = "WORKER_JOB_DISPATCHED",
  WORKER_JOB_COMPLETED = "WORKER_JOB_COMPLETED",
  WORKER_JOB_FAILED = "WORKER_JOB_FAILED",
  WORKER_JOB_CANCELLED = "WORKER_JOB_CANCELLED",
  WORKER_JOB_TIMEOUT = "WORKER_JOB_TIMEOUT",
  WORKER_POOL_SATURATED = "WORKER_POOL_SATURATED",

  // UI inputs
  GROUP_UPDATE_REQUESTED = "GROUP_UPDATE_REQUESTED",
  GROUP_MERGE_REQUESTED = "GROUP_MERGE_REQUESTED",
  GROUP_SPLIT_REQUESTED = "GROUP_SPLIT_REQUESTED",
  // ADR-171 §1: el usuario elimina la entidad. Grouping la quita, emite
  // ENTITY_GROUP_REMOVED y suprime sus valores para que un re-análisis no la traiga.
  GROUP_REMOVE_REQUESTED = "GROUP_REMOVE_REQUESTED",
  RULE_CREATED = "RULE_CREATED",
  RULE_UPDATED = "RULE_UPDATED",
  RULE_DELETED = "RULE_DELETED",
  CONFLICT_RESOLVE_REQUESTED = "CONFLICT_RESOLVE_REQUESTED",
  DOCUMENT_CLOSED = "DOCUMENT_CLOSED",
}

export enum EntityType {
  Person = "PERSON",
  Organization = "ORGANIZATION",
  Address = "ADDRESS",
  DNI = "DNI",
  CUIT = "CUIT",
  Phone = "PHONE",
  Email = "EMAIL",
  IBAN = "IBAN",
  CreditCard = "CREDIT_CARD",
  Date = "DATE",
  License = "LICENSE",
  Plate = "PLATE",
  Custom = "CUSTOM",
}

export enum ReplacementMode {
  Mask = "mask",
  Synthetic = "synthetic",
  Placeholder = "placeholder",
  Redact = "redact",
  // ADR-251: solo `Person`. "Martina Ferreyra" → "M.F."; dos iguales → "M.F. 1", "M.F. 2".
  Initials = "initials",
}

export enum DetectionSource {
  Regex = "regex",
  NER = "ner",
  OCR = "ocr",
  Manual = "manual",
}

export enum AnnotationKind {
  Highlight = "highlight",
  Replacement = "replacement",
  Redact = "redact",
  Conflict = "conflict",
  // ADR-058 §7: el reemplazo hubo que encogerlo por debajo del umbral de
  // legibilidad (DEGRADED_FONT_RATIO). Es una señal de RENDER, no de datos: marca
  // que esos píxeles quedaron comprometidos. No confundir con la marca de
  // "género sin determinar" del árbol de entidades, que es una afordancia de UI
  // sobre información faltante y no se pinta en el canvas (ADR-060 §5).
  Degraded = "degraded",
}

// ADR-060 §2: solo aplicable a EntityGroup de type === Person. Ausente = sin
// determinar; no es una tercera categoría (03_Data_Model.md §9).
export type PersonGender = "f" | "m";

// ADR-069 §4: lo que el usuario elige en el selector de tres estados. El
// tercer estado viaja como VALOR ("neutral"), no como ausencia de la clave:
// los otros campos de GroupUpdateRequested.patch siempre vienen con valor y se
// resuelven con `!== undefined`, así que sin este token el usuario no podría
// deshacer su elección. Al aplicarlo, "neutral" BORRA EntityGroup.personGender
// —el almacenamiento sigue siendo "f" | "m" | ausente— y el motor recuerda
// aparte que la elección la hizo el humano (Grouping_Engine.md §13 caso 34).
export type PersonGenderChoice = PersonGender | "neutral";

export enum ConflictReason {
  Overlap = "overlap",
  Disagree = "disagree",
  LowConfidence = "low_confidence",
  AmbiguousCanonical = "ambiguous_canonical",
}

export enum PipelineStage {
  Idle = "idle",
  Importing = "importing",
  Extracting = "extracting",
  OCRing = "ocring",
  Detecting = "detecting",
  Grouping = "grouping",
  Ready = "ready",
  Rendering = "rendering",
  Exporting = "exporting",
  Done = "done",
  Failed = "failed",
  Cancelled = "cancelled",
}

export type RuleScope = "group" | "type" | "global";

export type WorkerJobType =
  | "pdf-parse"
  | "ocr-page"
  | "ocr-orient"
  | "ner-page"
  | "render-page"
  | "export-page"
  | "convert-image" // ADR-239 §1: pool propio de un worker
  | "convert-office" // ADR-240 §2: convierte un Office, en el pool convert
  | "decrypt-office" // ADR-242 §1: descifra sin cargar el conversor, en el pool convert
  | "align-docx" // ADR-243 §7: alinea y convierte las páginas del texto que no se ve
  | "office-to-pdf" // ADR-257 §2: convierte un Office tal cual, sin limpiarlo; pool file-tools
  | "pdf-tool" // ADR-257 §8: lee o cambia un PDF; el payload dice cuál herramienta
  | "pdf-layout" // ADR-257 §5: lee la forma de las páginas; pool file-tools-pdf
  | "layout-to-file" // ADR-257 §5: arma el Word, el Excel, el Markdown o el texto; pool file-tools
  | "recode-image" // ADR-258 §9, paso 3: una página de PNG a JPEG; pool file-tools
  | "compare-files"; // ADR-258 §4: las diferencias entre dos PDF ya leídos; pool file-tools

/**
 * Códigos de error canónicos del Core.
 * Todo motor que lance un error debe usar una subclase de EngineError
 * con uno de estos códigos.
 *
 * Fuente de verdad: docs/core/Contracts.md §4.
 */
export enum EngineErrorCode {
  // PDF
  PDF_PASSWORD_REQUIRED = "PDF_PASSWORD_REQUIRED",
  PDF_INVALID = "PDF_INVALID",
  PDF_CORRUPTED = "PDF_CORRUPTED",
  // ADR-140: página con `/Rotate` (heredado o propio) distinto de 0 que
  // produce al menos una palabra nativa. No aplica a una página rotada sin
  // texto nativo — ese camino va entero por OCR, cuyo ráster ya está rotado.
  PDF_PAGE_ROTATED = "PDF_PAGE_ROTATED",
  PDF_TIMEOUT = "PDF_TIMEOUT",
  // Formato (ADR-238 §4): el archivo no se reconoce, o se reconoce como un
  // formato que no se admite. Lo lanza el Orchestrator, con engineId "core";
  // details.reason es un UnsupportedFormatReason.
  FORMAT_UNSUPPORTED = "FORMAT_UNSUPPORTED",
  // Convert (ADR-239 §6), engineId "convert", retryable false
  IMAGE_TOO_LARGE = "IMAGE_TOO_LARGE", // details: { reason: "pixels" | "side" | "pages", width?, height?, pageIndex?, pageCount? }
  IMAGE_DECODE_FAILED = "IMAGE_DECODE_FAILED", // details: { pageIndex }
  CONVERT_TIMEOUT = "CONVERT_TIMEOUT", // details: { pageIndex? }; con pageIndex en una imagen (plazo por página), {} en un Office (plazo por documento, ADR-240 §8)
  // Convert, Office (ADR-240 §8, ADR-242 §4), engineId "convert", retryable false
  OFFICE_CONVERT_FAILED = "OFFICE_CONVERT_FAILED", // details: { phase: "decrypt" | "clean" | "load" | "preprocess" | "export" | "align" }
  OFFICE_PASSWORD_REQUIRED = "OFFICE_PASSWORD_REQUIRED", // details: { incorrect: boolean }; no lo reintenta el pool (ADR-049 §4)
  // Convert, herramientas de PDF (ADR-257), engineId "convert", retryable false
  PDF_TOOL_FAILED = "PDF_TOOL_FAILED", // details: { tool, reason }, ver Contracts.md §4
  // OCR
  OCR_PAGE_FAILED = "OCR_PAGE_FAILED",
  OCR_TIMEOUT = "OCR_TIMEOUT",
  OCR_MODEL_MISSING = "OCR_MODEL_MISSING",
  // Regex
  REGEX_INVALID_PATTERN = "REGEX_INVALID_PATTERN",
  // NER
  NER_MODEL_MISSING = "NER_MODEL_MISSING",
  NER_MODEL_LOAD_FAILED = "NER_MODEL_LOAD_FAILED",
  NER_TIMEOUT = "NER_TIMEOUT",
  NER_PAGE_FAILED = "NER_PAGE_FAILED",
  // Grouping
  GROUPING_INVALID_PATCH = "GROUPING_INVALID_PATCH",
  GROUPING_GROUP_NOT_FOUND = "GROUPING_GROUP_NOT_FOUND",
  // Render
  RENDER_PAGE_FAILED = "RENDER_PAGE_FAILED",
  RENDER_TIMEOUT = "RENDER_TIMEOUT",
  RENDER_FAILED = "RENDER_FAILED", // fatal de batch (ADR-031)
  // Export
  EXPORT_FAILED = "EXPORT_FAILED",
  EXPORT_NO_ENABLED_GROUPS = "EXPORT_NO_ENABLED_GROUPS",
  EXPORT_TIMEOUT = "EXPORT_TIMEOUT",
  // ADR-176 §1: runExport con conflictos sin resolver. Solo viaja en la
  // metadata de un warn (mismo patrón que EXPORT_NO_ENABLED_GROUPS, ADR-032
  // §3): sin clase de error ni evento.
  EXPORT_UNRESOLVED_CONFLICTS = "EXPORT_UNRESOLVED_CONFLICTS",
  // ADR-243 §5 y §7, el Word limpio, retryable false. Ninguno de los dos lleva
  // un valor original en details.
  EXPORT_DOCX_UNLOCATED = "EXPORT_DOCX_UNLOCATED", // details: { replacements: ReadonlyArray<{ pageIndex: number; bbox: BoundingBox }> }
  EXPORT_DOCX_VERIFY_FAILED = "EXPORT_DOCX_VERIFY_FAILED", // details: { check: "value" | "part" | "structure" }
  // ADR-244 §3 y §7, el PDF con texto, retryable false. La prueba de
  // visibilidad no se pudo correr ("visibility"), una palabra del original
  // quedó bajo una tapa ("covered") o el texto releído no es el planeado
  // ("text"). Sin el valor ni el texto en details.
  EXPORT_PDF_TEXT_VERIFY_FAILED = "EXPORT_PDF_TEXT_VERIFY_FAILED", // details: { check: "visibility" | "covered" | "text"; pageIndex: number }
  // Generic
  ENGINE_NOT_INITIALIZED = "ENGINE_NOT_INITIALIZED",
  ENGINE_DISPOSED = "ENGINE_DISPOSED",
  INVALID_INPUT = "INVALID_INPUT",
  CANCELLED = "CANCELLED",
  /**
   * ADR-077: crash de transporte de un Worker. Es del transporte, no del
   * dominio, así que su `engineId` es "core" y sirve para los cinco pools.
   * Retryable: el worker de reemplazo arranca limpio y el `RenderPool` lo
   * re-primea antes del primer job (ADR-043 §5).
   */
  WORKER_CRASHED = "WORKER_CRASHED",
}
