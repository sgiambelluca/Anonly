/**
 * Tipos públicos del façade (Contracts.md §3.5, Orchestrator.md §6).
 *
 * `IAnonymizationCore`/`IPipelineOrchestrator`/`ImportDocumentInput` se
 * comparten con la UI (ADR-034 §7): la UI los importa desde
 * `@anonly/anonymization-core` (`ui/React_Client.md` §4).
 */

import type { ConvertEngine } from "@anonly/convert-engine";
import type { ExportEngine } from "@anonly/export-engine";
import type { GroupingEngine } from "@anonly/grouping-engine";
import type { NerEngine } from "@anonly/ner-engine";
import type { OcrEngine } from "@anonly/ocr-engine";
import type { PdfEngine } from "@anonly/pdf-engine";
import type { RegexEngine } from "@anonly/regex-engine";
import type { RenderEngine } from "@anonly/render-engine";
import type {
  DocxUnavailableReason,
  EditPreview,
  EditPreviewRequest,
  IEventBus,
  IFileTools,
  ManualEntityRequest,
  PipelineState,
  ReanalyzeConfigPatch,
  TextMatch,
  UserEntityTypeDefinition,
  UserEntityTypeId,
  Word,
} from "@anonly/shared";

/**
 * ADR-249 §1: lo que la interfaz necesita del `Document`, sin las palabras.
 * Copia del estado de ese momento; los opcionales siguen la regla de sus
 * pares en `Document` y `Page`.
 */
export interface DocumentOverview {
  /** `Document.pageCount`, con las páginas del texto que no se ve. */
  readonly pageCount: number;
  readonly docxUnavailable?: DocxUnavailableReason;
  readonly figureText?: true;
  /** Una por página, en el orden de `Document.pages`. */
  readonly pages: ReadonlyArray<PageOverview>;
}

export interface PageOverview {
  readonly width: number;
  readonly height: number;
  readonly origin?: "unseen-text";
  readonly hiddenLayerInWords?: true;
  /** ADR-279 §1: su lectura con OCR, entera o por regiones, no terminó bien. */
  readonly unread?: true;
  /** ADR-279 §1: la búsqueda de nombres no terminó en ella. Ausente con los nombres apagados. */
  readonly namesNotSearched?: true;
}

export interface AnonymizationCoreEngines {
  readonly pdf: PdfEngine;
  readonly ocr: OcrEngine;
  readonly regex: RegexEngine;
  readonly ner: NerEngine;
  readonly grouping: GroupingEngine;
  readonly render: RenderEngine;
  readonly export: ExportEngine;
  readonly convert: ConvertEngine; // ADR-239 §1; spec: core/Convert_Engine.md
}

export interface IAnonymizationCore {
  readonly bus: IEventBus;
  readonly engines: AnonymizationCoreEngines;
  readonly orchestrator: IPipelineOrchestrator;
  /** ADR-257: «Convertir archivos», aparte del Orchestrator (`Contracts.md` §3.6). */
  readonly files: IFileTools;
  dispose(): Promise<void>;
}

/** ADR-260: un Word que espera su turno. `read` se llama recién cuando le toca convertirse. */
export interface WaitingWord {
  readonly documentId: string;
  readonly sizeBytes: number;
  readonly read: () => Promise<ArrayBuffer>;
}

export interface ImportDocumentInput {
  /** ADR-253. Difiere el visor hasta resumePreview. OCR sigue disponible. */
  readonly deferPreview?: boolean;
  /**
   * ADR-260. Los Word que esperan detrás, en orden. Si este documento es un Word
   * de poco peso, se convierten con la misma apertura de LibreOffice y quedan
   * listos para su `importDocument`. Solo si ya hay un documento para revisar.
   */
  readonly waitingWords?: ReadonlyArray<WaitingWord>;
  readonly documentId: string; // UUID v4 generado por el caller
  readonly name: string;
  readonly buffer: ArrayBuffer; // PDF binario
  readonly password?: string;
}

// ADR-061 §6 (errata): lo único que el caller no puede deducir por su
// cuenta. Objeto y no `number` pelado para poder crecer sin romper firmas.
// Vive acá y no en `shared` porque ningún motor lo produce ni lo consume: es
// el retorno de un método de `IPipelineOrchestrator` (errata de §6, punto 5).
export interface ManualEntityResult {
  readonly occurrenceCount: number; // apariciones del valor en el documento; 0 = no está
  // ADR-174 §2: conflictos sin resolver con `heldManual` que dejó este
  // agregado (la ocurrencia manual perdió una superposición y quedó
  // retenida). [] = ninguno. occurrenceCount > 0 con heldConflictIds no
  // vacío NO es un agregado exitoso.
  // ADR-176 §3: se identifican con `grouping.manualOutcome` sobre los `id` de
  // las ocurrencias Manual que emitió ESTE agregado; el façade no compara
  // valores (reemplaza el criterio por normalizedValue de ADR-175 §3).
  readonly heldConflictIds: ReadonlyArray<string>;
  // ADR-176 §3: grupos actuales en los que quedaron las ocurrencias de este
  // agregado, incluidos los que ya existían (`grouping.manualOutcome`).
  // [] = ninguno.
  // Invariante: occurrenceCount > 0 => heldConflictIds o groupIds no vacío.
  readonly groupIds: ReadonlyArray<string>;
}

export interface IPipelineOrchestrator {
  /** ADR-255. Solo para la importación activa. La pausa es cooperativa. */
  setAnalysisPaused(documentId: string, paused: boolean): boolean;
  /** Dispara etapas 0..7 (hasta Ready). Resuelve en Ready, Failed o Cancelled. */
  importDocument(input: ImportDocumentInput): Promise<void>;
  retryWithPassword(documentId: string, password: string): Promise<void>;
  /**
   * Re-análisis parcial preservando ediciones (ADR-038 §1, Orchestrator.md
   * §6/§13.18-§13.22): re-corre Regex/NER y/o re-OCR sobre un documento ya
   * cargado sin perder grupos/reglas/conflictos editados por el usuario.
   * Precondición: `stage ∈ {Ready, Done, Failed}` (si no, `InvalidInputError`; ADR-040).
   * ADR-279 §2: `{ retryIncomplete: true }` reintenta solo las páginas con `unread`
   * o `namesNotSearched`; va solo en el patch, no vale con stage `Failed` y sin
   * nada pendiente no hace nada.
   */
  reanalyze(documentId: string, patch: ReanalyzeConfigPatch): Promise<void>;
  /**
   * ADR-061 §6: agrega a mano una entidad que el detector no encontró.
   * Orquesta reopenSession -> regex.findLiteral -> ENTITY_FOUND (source: Manual)
   * -> finishSession. Idempotente por el dedup de identidad de ADR-038 §3.
   * Valor ausente del documento -> no crea grupo, sin error: devuelve
   * occurrenceCount 0. Es el único modo en que el caller lo distingue de un
   * agregado exitoso (ADR-061 §6 errata) -- 0 NO lanza.
   * Precondición: stage in {Ready, Done} (si no, InvalidInputError; ADR-277 §2).
   * Desde Done el documento vuelve a Ready.
   * ADR-219 §1: `request.entityType` es un `EntityType` o un tipo propio guardado
   * (`EngineConfig.detection.userTypes`) o de este documento
   * (`getDocumentEntityTypes`). Si no -> InvalidInputError, sin tocar la sesión.
   */
  addManualEntity(documentId: string, request: ManualEntityRequest): Promise<ManualEntityResult>;
  /**
   * ADR-061 §8 (errata): misma búsqueda literal de `addManualEntity`, salida
   * de solo lectura para el buscador del visor. Delega en
   * `RegexEngine.searchText` — sincrónico, sin tocar la sesión de Grouping ni
   * emitir nada: buscar no es agregar.
   */
  findText(documentId: string, query: string): ReadonlyArray<TextMatch>;
  /**
   * ADR-219 §5: tipo propio que vive solo en este documento. Sincrónica.
   * Delegación pura en `grouping.defineSessionType`: valida con
   * `validateUserEntityType` contra los tipos base del país activo, los guardados
   * y los del documento; etiqueta repetida, id repetido o documento sin sesión ->
   * InvalidInputError. Sobrevive a `reanalyze` y se descarta con DOCUMENT_CLOSED.
   * No emite eventos.
   */
  defineDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): void;
  /** ADR-219 §5: los tipos del documento definidos hasta ahora, en orden de creación; sin sesión, `[]`. */
  getDocumentEntityTypes(documentId: string): ReadonlyArray<UserEntityTypeDefinition>;
  /**
   * ADR-225 §3: reemplaza la definición de un tipo DEL DOCUMENTO; el id no
   * cambia. Delega en `grouping.updateSessionType` (recalcula el reemplazo y las
   * vistas previas de sus grupos y emite ENTITY_GROUP_UPDATED por cada uno que
   * cambió). Definición inválida, etiqueta repetida, id que no es de un tipo del
   * documento, documento sin sesión o stage en {Importing, Extracting, OCRing,
   * Detecting, Grouping} -> InvalidInputError.
   */
  updateDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): Promise<void>;
  /**
   * ADR-225 §4: borra un tipo DEL DOCUMENTO. Delega en
   * `grouping.removeSessionType` y descarta los literales manuales retenidos con
   * ese tipo (ADR-061 §5). Mismas condiciones de error que
   * `updateDocumentEntityType`.
   */
  removeDocumentEntityType(documentId: string, typeId: UserEntityTypeId): Promise<void>;
  /**
   * ADR-170 §2: delegación pura en `GroupingEngine.previewEdit`, sin estado
   * propio, sin emitir y sin pasar por `reopenSession`. Sincrónico, como
   * `findText`. `documentId` sin sesión de grouping -> `InvalidInputError`
   * (lo lanza el motor).
   */
  previewEdit(documentId: string, request: EditPreviewRequest): EditPreview;
  /**
   * ADR-172 §1: puntos de restauración del ESTADO DE EDICIÓN del documento
   * (sesión de Grouping completa + literales manuales retenidos, ADR-061
   * §5). `createEditCheckpoint` es sincrónico y devuelve un id opaco, hasta
   * `MAX_EDIT_CHECKPOINTS` (se descarta el más viejo). `restoreEditCheckpoint`
   * reemplaza el estado y emite la diferencia con los eventos de Grouping de
   * siempre (vía `GroupingEngine.restoreCheckpoint`); id desconocido o
   * descartado -> `InvalidInputError`. `reanalyze`, `closeDocument` y
   * `dispose` los descartan todos. Precondición de create/restore: sesión
   * existente y `stage` fuera de
   * `{Importing, Extracting, OCRing, Detecting, Grouping}`; si no,
   * `InvalidInputError`.
   */
  createEditCheckpoint(documentId: string): string;
  restoreEditCheckpoint(documentId: string, checkpointId: string): Promise<void>;
  discardEditCheckpoints(documentId: string): void;
  /** ADR-061 §4: habilitan el hit-test de selección sobre el canvas del original. */
  getPageWords(documentId: string, pageIndex: number): ReadonlyArray<Word>;
  /** Current geometry revision for an existing page; null if the page is absent. */
  getPreviewInteractionRevision(documentId: string, pageIndex: number): number | null;
  getPageSize(
    documentId: string,
    pageIndex: number,
  ): { readonly width: number; readonly height: number };
  /** ADR-249: síncrono, no emite; `documentId` desconocido → `InvalidInputError`. */
  getDocumentOverview(documentId: string): DocumentOverview;
  cancel(documentId: string, jobId?: string): Promise<void>;
  /** ADR-253. Conservan el análisis y las exportaciones en RAM. */
  suspendPreview(documentId: string): Promise<void>;
  resumePreview(documentId: string): Promise<void>;
  closeDocument(documentId: string): Promise<void>;
  getState(documentId: string): PipelineState;
  dispose(): Promise<void>;
}
