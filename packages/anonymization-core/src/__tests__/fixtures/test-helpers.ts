/**
 * Mocks y builders compartidos por los tests de `@anonly/anonymization-core`
 * (el Orchestrator).
 *
 * Los motores se mockean instanciando la clase **real** de cada uno
 * (`new PdfEngine()`, etc.) y usando `vi.spyOn(instance, "method")` para
 * controlar su comportamiento por test — no un objeto estructural casteado.
 * Code_Standards.md §10 reserva los casts de frontera (`as unknown as X`)
 * para tipos de **librerías externas** mockeadas; para tipos **propios**
 * (las clases de motor, tipadas literalmente en `Contracts.md` §3.5:
 * `IAnonymizationCore.engines.pdf: PdfEngine`, no una interfaz), instanciar
 * la clase real + `vi.spyOn` es la herramienta correcta: type-safe sin
 * casts, y las clases de motor no hacen ningún trabajo pesado ni de red en
 * el constructor ni en métodos no espiados (los tests nunca llaman `init()`
 * real de un motor mockeado; los métodos que el Orchestrator invoca siempre
 * están espiados).
 *
 * La integración con motores reales vive en `tests/integration/` (Hito 9).
 */
import { ConvertEngine } from "@anonly/convert-engine";
import type { ConvertOutput } from "@anonly/convert-engine";
import { createEventBus, type EventBus } from "@anonly/event-system";
import { ExportEngine } from "@anonly/export-engine";
import { GroupingEngine } from "@anonly/grouping-engine";
import { NerEngine } from "@anonly/ner-engine";
import { OcrEngine } from "@anonly/ocr-engine";
import { PdfEngine } from "@anonly/pdf-engine";
import type { PdfEngineOutput } from "@anonly/pdf-engine";
import { RegexEngine } from "@anonly/regex-engine";
import { RenderEngine } from "@anonly/render-engine";
import type { RenderPageOutput } from "@anonly/render-engine";
import {
  DEFAULT_DETECTION_CONFIG,
  EngineErrorCode,
  EngineEvents,
  EngineId,
  EntityType,
  EventChannel,
  ReplacementMode,
  type Document,
  type DocumentMetadata,
  type EncodedPageImage,
  type EngineConfig,
  type EngineContext,
  type EntityGroup,
  type IEventBus,
  type ILogger,
  type Page,
  type Replacement,
  type Rule,
  type SerializedEngineError,
  type UserEntityTypeDefinition,
  type WorkerLike,
  type WorkerOutbound,
  type Word,
} from "@anonly/shared";
import { vi, type Mock } from "vitest";

import { LruCache } from "../../cache.js";
import { mergeEngineConfig } from "../../config.js";
import { PipelineOrchestrator } from "../../orchestrator.js";
import type {
  AnonymizationCoreEngines,
  IAnonymizationCore,
  ImportDocumentInput,
} from "../../types.js";
import type { WorkerPool } from "../../worker-pool.js";

export function createMockLogger(): ILogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

/**
 * Devuelve el tipo concreto `EventBus` (no solo `IEventBus`): los tests de
 * la matriz (contract.test.ts) necesitan `subscriberCount`/`channelCount`,
 * utilidades de solo lectura de la clase `EventBus` que no forman parte del
 * contrato `IEventBus` (04_Event_System.md §13). `EventBus` sigue siendo
 * asignable donde se espera `IEventBus`.
 */
export function createRealBus(logger?: ILogger): EventBus {
  return createEventBus({ logger: logger ?? createMockLogger() });
}

export function createEngineConfig(overrides?: Partial<EngineConfig>): EngineConfig {
  return mergeEngineConfig(overrides, {});
}

/** Instancias reales (no casteadas) de los 8 motores; ver nota de cabecera. */
export function createMockEngines(): AnonymizationCoreEngines {
  return {
    pdf: new PdfEngine(),
    ocr: new OcrEngine(),
    regex: new RegexEngine(),
    ner: new NerEngine(),
    grouping: new GroupingEngine(),
    render: new RenderEngine(),
    export: new ExportEngine(),
    convert: new ConvertEngine(),
  };
}

/**
 * Como `createMockEngines`, pero con `NerEngine` construido sobre `nerPool`
 * en vez del fallback in-process — para tests que necesitan observar el
 * `WorkerPool` real detrás de NER (Orchestrator.md §13 caso 37, ADR-167).
 */
export function createMockEnginesWithNerPool(nerPool: WorkerPool): AnonymizationCoreEngines {
  return {
    pdf: new PdfEngine(),
    ocr: new OcrEngine(),
    regex: new RegexEngine(),
    ner: new NerEngine(nerPool),
    grouping: new GroupingEngine(),
    render: new RenderEngine(),
    export: new ExportEngine(),
    convert: new ConvertEngine(),
  };
}

// ─── Builders de dominio ───

export function createPage(overrides?: Partial<Page>): Page {
  return {
    index: 0,
    width: 595,
    height: 842,
    words: [],
    text: "",
    requiresOCR: false,
    ocrCompleted: false,
    ...overrides,
  };
}

/** `line-words.test` fixtures (ADR-058 §5): una palabra de página, PDF por defecto. */
export function createWord(overrides?: Partial<Word>): Word {
  return {
    text: "word",
    bbox: { x: 0, y: 0, width: 20, height: 12 },
    pageIndex: 0,
    confidence: 1,
    source: "pdf",
    ...overrides,
  };
}

/** `line-words.test` fixtures (ADR-058 §5): un reemplazo de página, `placeholder` por defecto. */
export function createReplacement(overrides?: Partial<Replacement>): Replacement {
  return {
    groupId: "group-1",
    occurrenceId: "occ-1",
    pageIndex: 0,
    bbox: { x: 0, y: 0, width: 20, height: 12 },
    originalValue: "Ana",
    replacementValue: "[PRS-01]",
    mode: ReplacementMode.Placeholder,
    ...overrides,
  };
}

export function createDocumentMetadata(overrides?: Partial<DocumentMetadata>): DocumentMetadata {
  return { pdfVersion: "1.7", encrypted: false, hasForms: false, ...overrides };
}

export function createDocument(overrides?: Partial<Document>): Document {
  const base: Document = {
    id: "doc-1",
    name: "test.pdf",
    pageCount: 1,
    pages: [createPage({ index: 0 })],
    metadata: createDocumentMetadata(),
    sourceKind: "text",
    sourceFormat: "pdf",
    importedAt: Date.now(),
  };
  return { ...base, ...overrides };
}

export function createPdfEngineOutput(overrides?: Partial<PdfEngineOutput>): PdfEngineOutput {
  const document = overrides?.document ?? createDocument();
  return {
    document,
    pageCount: document.pageCount,
    textlessPages: [],
    // ADR-065 §4: campo requerido de PdfEngineOutput. Vacío es el caso normal
    // (ningún documento de fixture tiene imágenes con texto oculto); los tests
    // que ejercitan el camino de región lo pasan por `overrides`.
    ocrRegions: [],
    sourceKind: document.sourceKind,
    ...overrides,
  };
}

export function createImportInput(overrides?: Partial<ImportDocumentInput>): ImportDocumentInput {
  return {
    documentId: "doc-1",
    name: "test.pdf",
    buffer: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3, 4]).buffer, // "%PDF-" + cuerpo: el reconocimiento de formato (ADR-238 §2) lo da como pdf
    ...overrides,
  };
}

export function createRenderPageOutput(overrides?: Partial<RenderPageOutput>): RenderPageOutput {
  return {
    documentId: "doc-1",
    pageIndex: 0,
    kind: "anonymized",
    imageData: { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: "srgb" },
    durationMs: 1,
    encoded: { bytes: new Uint8Array([1, 2, 3]).buffer, format: "jpeg", widthPx: 1, heightPx: 1 },
    ...overrides,
  };
}

export function createImageData(width = 10, height = 10): ImageData {
  return { data: new Uint8ClampedArray(width * height * 4), width, height, colorSpace: "srgb" };
}

/** ADR-158 §1: lo que `RenderEngine.rasterizePage` devuelve — PNG, no `ImageData` crudo. */
export function createEncodedPageImage(widthPx = 10, heightPx = 10): EncodedPageImage {
  return { bytes: new ArrayBuffer(0), format: "png", widthPx, heightPx };
}

export function createEntityGroup(overrides?: Partial<EntityGroup>): EntityGroup {
  return {
    id: "group-1",
    type: EntityType.DNI,
    canonicalValue: "34.567.891",
    members: [],
    replacementMode: ReplacementMode.Placeholder,
    replacementValue: "[DNI 01]",
    indexInType: 1,
    enabled: true,
    aliases: [],
    replacementValueUserSet: false,
    replacementPreviews: {
      placeholder: "[DNI 01]",
      mask: "[DNI 01]",
      synthetic: "[DNI 01]",
      initials: "",
      placeholderLadder: ["[DNI 01]"],
    },
    needsReview: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

/**
 * Tipo propio de fixture (ADR-219 §2): `user:` + un UUID v4 válido derivado de
 * `n` (1 a 9), para que `validateUserEntityType` acepte el id.
 */
export function createUserTypeDefinition(name: string, n = 1): UserEntityTypeDefinition {
  const digit = String(n);
  return { id: `user:${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`, name };
}

export function createRule(overrides?: Partial<Rule>): Rule {
  return {
    id: "rule-1",
    scope: "global",
    target: { kind: "global" },
    mode: ReplacementMode.Redact,
    priority: 1,
    enabled: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

/** Un PDF mínimo (`%PDF-` y un cuerpo) como el que armaría el Convert Engine: el Orchestrator no lo abre. */
export function createIntermediatePdf(): ArrayBuffer {
  return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 9, 8, 7]).buffer;
}

export function createConvertOutput(overrides?: Partial<ConvertOutput>): ConvertOutput {
  return { pdf: createIntermediatePdf(), pageCount: 1, ...overrides };
}

/**
 * Cablea los spies "happy path" de los 8 motores mockeados: cada llamada que
 * el Orchestrator hace resuelve con un resultado válido mínimo y, cuando el
 * motor real emitiría un evento síncronamente (Regex/NER emiten
 * `*_FINISHED`; Grouping emite `GROUPING_FINISHED` desde `finishSession`),
 * el spy lo reproduce sobre `bus` — mismo efecto observable que el motor
 * real, sin su lógica interna (que ya tiene su propia suite de tests por
 * motor). Tests individuales pueden sobreescribir cualquier spy después de
 * llamar a este helper.
 */
export function wireHappyPathSpies(
  engines: AnonymizationCoreEngines,
  bus: IEventBus,
  options?: {
    readonly pdfOutput?: PdfEngineOutput;
    readonly nerEnabled?: boolean;
  },
): void {
  const pdfOutput = options?.pdfOutput ?? createPdfEngineOutput();
  const documentId = pdfOutput.document.id;

  vi.spyOn(engines.pdf, "process").mockResolvedValue(pdfOutput);
  // ADR-041: fuseOcrPage/releaseDocument ya no son métodos de PdfEngine
  // (función pura host-side + motor sin estado por documento) — nada que
  // espiar acá.
  vi.spyOn(engines.pdf, "dispose").mockResolvedValue(undefined);

  // ADR-239 §2: una imagen suelta pasa por el Convert Engine antes del PDF
  // Engine. Por defecto convierte en una página, y emite su
  // CONVERSION_PAGE_FINISHED como el motor real.
  vi.spyOn(engines.convert, "convertImage").mockImplementation((input) => {
    bus.emit(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, {
      documentId: input.documentId,
      pageIndex: 0,
      pageCount: 1,
    });
    return Promise.resolve(createConvertOutput());
  });
  // ADR-240 §2: un Office pasa por `convertOffice`, sin progreso por página.
  vi.spyOn(engines.convert, "convertOffice").mockImplementation(() =>
    Promise.resolve(createConvertOutput()),
  );
  // ADR-242 §1: por defecto devuelve un paquete que no es un Office; los tests
  // que lo necesitan lo reemplazan.
  vi.spyOn(engines.convert, "decryptOffice").mockImplementation(() =>
    Promise.resolve({ package: new ArrayBuffer(8) }),
  );
  vi.spyOn(engines.convert, "dispose").mockResolvedValue(undefined);

  vi.spyOn(engines.ocr, "processSession").mockImplementation((requests) =>
    Promise.resolve(
      requests.map((request) => ({
        documentId: request.documentId,
        pageIndex: request.pageIndex,
        words: [],
        confidence: 0.9,
        durationMs: 1,
      })),
    ),
  );
  vi.spyOn(engines.ocr, "dispose").mockResolvedValue(undefined);

  vi.spyOn(engines.regex, "process").mockImplementation((input) => {
    bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
      documentId: input.document.id,
      occurrenceCount: 0,
      durationMs: 1,
    });
    return Promise.resolve({ documentId: input.document.id, occurrenceCount: 0, durationMs: 1 });
  });
  // ADR-061 §6: no-op por defecto (mismo criterio que reopenSession/
  // dropOccurrences más abajo) — no emite ENTITY_FOUND ni REGEX_FINISHED
  // (findLiteral real tampoco emite REGEX_FINISHED, ver Regex_Engine.md).
  // Los tests de `addManualEntity`/reaplicación de literales sobreescriben o
  // solo verifican los argumentos de la llamada.
  vi.spyOn(engines.regex, "findLiteral").mockImplementation((input) =>
    Promise.resolve({ documentId: input.document.id, occurrenceCount: 0, durationMs: 1 }),
  );
  vi.spyOn(engines.regex, "dispose").mockResolvedValue(undefined);

  vi.spyOn(engines.ner, "processPages").mockImplementation(async (inputs) => {
    bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId,
      occurrenceCount: 0,
      durationMs: 1,
    });
    if (options?.nerEnabled !== false) {
      // Simula el auto-finish real de Grouping (ambos *_FINISHED) sin
      // reimplementar su lógica interna acá (ver nota de cabecera).
      await engines.grouping.finishSession(documentId);
    }
    return inputs.map((input) => ({
      documentId: input.documentId,
      pageIndex: input.pageIndex,
      occurrences: [],
      durationMs: 1,
    }));
  });
  vi.spyOn(engines.ner, "dispose").mockResolvedValue(undefined);

  vi.spyOn(engines.grouping, "startSession").mockImplementation(() => undefined);
  // ADR-038 §2: no-op por defecto (mismo criterio que startSession) — los
  // tests de reanalyze aseran los argumentos con los que se llaman, sin
  // reimplementar la sesión real de GroupingEngine (ver nota de cabecera).
  vi.spyOn(engines.grouping, "reopenSession").mockImplementation(() => undefined);
  vi.spyOn(engines.grouping, "dropOccurrences").mockImplementation(() => undefined);
  vi.spyOn(engines.grouping, "finishSession").mockImplementation((docId) => {
    bus.emit(EventChannel.Grouping, EngineEvents.GROUPING_FINISHED, {
      documentId: docId,
      groupCount: 0,
      conflictCount: 0,
      durationMs: 1,
    });
    return Promise.resolve();
  });
  vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
    documentId: docId,
    groups: [],
    conflicts: [],
    rules: [],
  }));
  // ADR-171 §4: no-op por defecto, mismo criterio que reopenSession/
  // dropOccurrences — los tests de addManualEntity que necesitan verificar
  // la llamada la assertan directo sobre el spy.
  vi.spyOn(engines.grouping, "liftRemoval").mockImplementation(() => undefined);
  // ADR-176 §3: listas vacías por defecto, mismo criterio que getSnapshot —
  // los tests que necesitan un resultado puntual de addManualEntity
  // sobreescriben este mock (los que ejercitan heldConflictIds/groupIds de
  // verdad usan makeOrchestratorWithRealDetection, con GroupingEngine real).
  vi.spyOn(engines.grouping, "manualOutcome").mockImplementation(() => ({
    groupIds: [],
    heldConflictIds: [],
  }));
  // ADR-170 §2: delegación pura por defecto — los tests de previewEdit
  // sobreescriben el resultado según lo que necesiten verificar.
  vi.spyOn(engines.grouping, "previewEdit").mockImplementation(() => ({ groups: [] }));
  // ADR-172 §1: no-op / valores canned por defecto, mismo criterio que el
  // resto de los métodos de sesión de Grouping en este setup.
  vi.spyOn(engines.grouping, "createCheckpoint").mockImplementation(() => "mock-checkpoint-id");
  vi.spyOn(engines.grouping, "restoreCheckpoint").mockResolvedValue(undefined);
  vi.spyOn(engines.grouping, "discardCheckpoints").mockImplementation(() => undefined);
  // ADR-219 §5 / ADR-225: los tipos del documento. `getSessionTypes` lo llama
  // `runExport` (ADR-219 §6) y `addManualEntity` con un tipo propio; sin sesión
  // real, [] por defecto. Los tests de F4 sobreescriben estos spies.
  vi.spyOn(engines.grouping, "getSessionTypes").mockImplementation(() => []);
  vi.spyOn(engines.grouping, "defineSessionType").mockImplementation(() => undefined);
  vi.spyOn(engines.grouping, "updateSessionType").mockResolvedValue(undefined);
  vi.spyOn(engines.grouping, "removeSessionType").mockResolvedValue(undefined);
  vi.spyOn(engines.grouping, "dispose").mockResolvedValue(undefined);

  vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "preparePreviewInput").mockReturnValue(false);
  vi.spyOn(engines.render, "rasterizePage").mockResolvedValue(createEncodedPageImage());
  vi.spyOn(engines.render, "renderPage").mockImplementation((input) =>
    Promise.resolve(
      createRenderPageOutput({ documentId: input.documentId, pageIndex: input.pageIndex, kind: input.kind }),
    ),
  );
  vi.spyOn(engines.render, "dispose").mockResolvedValue(undefined);

  vi.spyOn(engines.export, "export").mockImplementation((input) => {
    bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
      documentId: input.documentId,
      blobUrl: "blob:mock-export",
      sizeBytes: 10,
      durationMs: 1,
      output: "pdf-image",
      pdfA: false,
    });
    return Promise.resolve({
      documentId: input.documentId,
      buffer: new Uint8Array([1]).buffer,
      sizeBytes: 10,
      durationMs: 1,
    });
  });
  vi.spyOn(engines.export, "dispose").mockResolvedValue(undefined);
}

/**
 * Setup para tests que necesitan matcheo real (ADR-061 §6/§8, §10): a
 * diferencia de `wireHappyPathSpies` (mockea los 7 motores con respuestas
 * canned), acá `regex` y `grouping` quedan como instancias **reales**,
 * inicializadas sobre el mismo bus que el Orchestrator — sin eso no hay
 * forma de verificar "produce un grupo nuevo visible en el snapshot", el
 * dedup por identidad de ADR-038 §3, ni que `findText` encuentre lo mismo
 * que `regex.searchText`: un mock canned no puede reproducir ese matcheo sin
 * reimplementarlo. Los otros cinco motores (pdf, ocr, ner, render, export)
 * siguen mockeados: no aportan nada a estos tests y `ner`/`ocr` reales
 * exigen fronteras de librerías pesadas (tesseract, onnxruntime) fuera de
 * alcance acá. NER queda desactivado para simplificar la cascada de
 * auto-finish de la sesión de Grouping (ADR-034 §2).
 */
export async function makeOrchestratorWithRealDetection(
  pdfOutput?: PdfEngineOutput,
  options?: {
    readonly userTypes?: ReadonlyArray<UserEntityTypeDefinition>;
    readonly nerEnabled?: boolean;
  },
): Promise<{
  readonly bus: EventBus;
  readonly cache: LruCache;
  readonly engines: AnonymizationCoreEngines;
  readonly orchestrator: PipelineOrchestrator;
}> {
  const bus = createRealBus();
  const logger = createMockLogger();
  const cache = new LruCache();
  const config = createEngineConfig({
    ner: {
      modelId: "x",
      quantization: "q8",
      confidenceThreshold: 0.7,
      batchSize: 1,
      enabled: options?.nerEnabled === true,
    },
    // ADR-223 §2: tipos propios guardados (F4); el resto de `detection` es el default.
    ...(options?.userTypes !== undefined
      ? { detection: { ...DEFAULT_DETECTION_CONFIG, userTypes: options.userTypes } }
      : {}),
  });
  const engines = createMockEngines();
  const output = pdfOutput ?? createPdfEngineOutput();

  vi.spyOn(engines.pdf, "process").mockResolvedValue(output);
  vi.spyOn(engines.pdf, "dispose").mockResolvedValue(undefined);
  vi.spyOn(engines.ocr, "processSession").mockResolvedValue([]);
  vi.spyOn(engines.ocr, "dispose").mockResolvedValue(undefined);
  vi.spyOn(engines.ner, "processPages").mockResolvedValue([]);
  vi.spyOn(engines.ner, "dispose").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "preparePreviewInput").mockReturnValue(false);
  vi.spyOn(engines.render, "rasterizePage").mockResolvedValue(createEncodedPageImage());
  vi.spyOn(engines.render, "renderPage").mockImplementation((input) =>
    Promise.resolve(
      createRenderPageOutput({
        documentId: input.documentId,
        pageIndex: input.pageIndex,
        kind: input.kind,
      }),
    ),
  );
  vi.spyOn(engines.render, "dispose").mockResolvedValue(undefined);
  vi.spyOn(engines.export, "dispose").mockResolvedValue(undefined);

  const ctx: EngineContext = {
    bus,
    logger,
    cache,
    abortSignal: new AbortController().signal,
    config,
  };
  await engines.regex.init(ctx);
  await engines.grouping.init(ctx);

  const orchestrator = new PipelineOrchestrator({ bus, logger, cache, config, engines });
  return { bus, cache, engines, orchestrator };
}

// ─── Lo que no se pudo analizar (ADR-279) ───

export interface IncompleteHarness {
  readonly bus: EventBus;
  readonly engines: AnonymizationCoreEngines;
  readonly orchestrator: PipelineOrchestrator;
  /** Las páginas cuyo OCR o NER no termina; el test las cambia entre pasadas. */
  readonly failOcr: Set<number>;
  readonly failNer: Set<number>;
  /** Las páginas cuyo OCR termina sin dejar sus palabras en el cache. */
  readonly loseWords: Set<number>;
  /** Cada `ocr.processSession`: `"3"` página entera, `"3:region"` una región. */
  readonly ocrCalls: string[][];
  /** Las páginas de cada `ner.processPages`, sin repetir. */
  readonly nerCalls: number[][];
  /** Frena antes de leer o de buscar nombres en esa página, para cancelar. */
  ocrGate: { readonly pageIndex: number; readonly gate: Deferred<void> } | undefined;
  nerGate: { readonly pageIndex: number; readonly gate: Deferred<void> } | undefined;
}

/** Una palabra con un email, que la Regex real encuentra. */
export function createEmailWord(name: string, pageIndex: number, y = 10): Word {
  return createWord({
    text: `${name}@ejemplo.com`,
    pageIndex,
    bbox: { x: 10, y, width: 100, height: 12 },
  });
}

/**
 * Regex y Grouping reales, con un OCR y un NER falsos que emiten como los
 * motores: un `*_PAGE_FINISHED` por envío que sale bien, ninguno de la capa
 * invisible (NER §13 caso 33) y `OCR_PAGE_FAILED` o nada cuando falla. El OCR
 * lee `leido<pagina>@ejemplo.com`.
 */
export async function createIncompleteHarness(options: {
  readonly pages: ReadonlyArray<Page>;
  readonly textlessPages?: ReadonlyArray<number>;
  readonly ocrRegions?: PdfEngineOutput["ocrRegions"];
  readonly failOcr?: ReadonlyArray<number>;
  readonly failNer?: ReadonlyArray<number>;
  readonly loseWords?: ReadonlyArray<number>;
}): Promise<IncompleteHarness> {
  const pdfOutput = createPdfEngineOutput({
    document: createDocument({ pageCount: options.pages.length, pages: [...options.pages] }),
    textlessPages: [...(options.textlessPages ?? [])],
    ocrRegions: [...(options.ocrRegions ?? [])],
  });
  const { bus, cache, engines, orchestrator } = await makeOrchestratorWithRealDetection(pdfOutput, {
    nerEnabled: true,
  });
  const harness: IncompleteHarness = {
    bus,
    engines,
    orchestrator,
    failOcr: new Set(options.failOcr),
    failNer: new Set(options.failNer),
    loseWords: new Set(options.loseWords),
    ocrCalls: [],
    nerCalls: [],
    ocrGate: undefined,
    nerGate: undefined,
  };

  vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
    harness.ocrCalls.push(
      requests.map((r) => `${r.pageIndex}${r.region === undefined ? "" : ":region"}`),
    );
    for (const { documentId, pageIndex } of requests) {
      if (harness.ocrGate?.pageIndex === pageIndex) await harness.ocrGate.gate.promise;
      if (harness.failOcr.has(pageIndex)) {
        bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, {
          documentId,
          pageIndex,
          error: {
            code: EngineErrorCode.OCR_PAGE_FAILED,
            engineId: EngineId.Ocr,
            message: "x",
            retryable: true,
            details: {},
          },
        });
        continue;
      }
      const words = [createEmailWord(`leido${pageIndex}`, pageIndex, 40)];
      if (!harness.loseWords.has(pageIndex)) {
        cache.set(`ocr-words:${documentId}:${pageIndex}`, words);
      }
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId,
        pageIndex,
        wordCount: words.length,
        confidence: 0.9,
      });
    }
    return [];
  });
  vi.spyOn(engines.ner, "processPages").mockImplementation(async (inputs) => {
    harness.nerCalls.push([...new Set(inputs.map((input) => input.pageIndex))]);
    const documentId = inputs[0]?.documentId ?? "";
    for (const { pageIndex, fromHiddenLayer } of inputs) {
      if (harness.nerGate?.pageIndex === pageIndex) await harness.nerGate.gate.promise;
      if (fromHiddenLayer === true || harness.failNer.has(pageIndex)) continue;
      bus.emit(EventChannel.Ner, EngineEvents.NER_PAGE_FINISHED, {
        documentId,
        pageIndex,
        occurrenceCount: 0,
      });
    }
    bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId,
      occurrenceCount: 0,
      durationMs: 1,
    });
    return [];
  });

  await orchestrator.importDocument(createImportInput());
  harness.ocrCalls.length = 0;
  harness.nerCalls.length = 0;
  return harness;
}

/** Las páginas con cada marca de `getDocumentOverview` (ADR-279 §1). */
export function incompletePages(
  orchestrator: PipelineOrchestrator,
  documentId = "doc-1",
): { readonly unread: number[]; readonly namesNotSearched: number[] } {
  const { pages } = orchestrator.getDocumentOverview(documentId);
  return {
    unread: pages.flatMap((page, index) => (page.unread === true ? [index] : [])),
    namesNotSearched: pages.flatMap((page, index) =>
      page.namesNotSearched === true ? [index] : [],
    ),
  };
}

// ─── El escaneo con capa invisible (ADR-245) ───

/** La palabra de la capa invisible de una página: nativa, con el texto "capa". */
export function createLayerWord(pageIndex: number): Word {
  return createWord({
    text: "capa",
    pageIndex,
    source: "pdf",
    bbox: { x: 10, y: 10, width: 30, height: 12 },
  });
}

/** La palabra que lee el OCR de una página: "ocr". */
export function createOcrWordFor(pageIndex: number): Word {
  return createWord({
    text: "ocr",
    pageIndex,
    source: "ocr",
    confidence: 0.9,
    bbox: { x: 10, y: 10, width: 30, height: 12 },
  });
}

/**
 * Un escaneo con capa invisible (ADR-245 §3), en uno de los dos estados que
 * deja el PDF Engine: con la opción apagada, la capa en `words`
 * (`hiddenLayerInWords`); prendida, la página lista para el OCR con la capa en
 * `hiddenLayer`.
 */
export function createHiddenLayerPage(index: number, state: "in-words" | "aside"): Page {
  const layer = createLayerWord(index);
  return state === "in-words"
    ? createPage({ index, words: [layer], text: "capa", hiddenLayerInWords: true })
    : createPage({
        index,
        requiresOCR: true,
        hiddenLayer: { words: [layer], text: "capa" },
      });
}

export interface HiddenLayerHarness {
  readonly bus: EventBus;
  readonly engines: AnonymizationCoreEngines;
  readonly orchestrator: PipelineOrchestrator;
  /** Las páginas de cada `ocr.processSession`, en orden de llamada. */
  readonly ocrCalls: number[][];
  /** Frena el OCR de cada llamada (después de la primera página) hasta que se resuelva. */
  ocrGate: Deferred<void> | undefined;
}

/**
 * Orchestrator con los motores mockeados (`wireHappyPathSpies`) y un OCR que,
 * por cada página que le piden, deposita sus palabras en el cache y emite
 * `OCR_PAGE_FINISHED`, como el motor real (ADR-014). Con `ocrGate` se frena
 * después de la primera página, para cancelar con el OCR en vuelo. El documento
 * ya está importado y en Ready.
 */
export async function createHiddenLayerHarness(options: {
  readonly readHiddenLayer: boolean;
  readonly pages: ReadonlyArray<Page>;
  readonly textlessPages?: ReadonlyArray<number>;
}): Promise<HiddenLayerHarness> {
  const bus = createRealBus();
  const engines = createMockEngines();
  const cache = new LruCache();
  const pdfOutput = createPdfEngineOutput({
    document: createDocument({ pageCount: options.pages.length, pages: [...options.pages] }),
    textlessPages: [...(options.textlessPages ?? [])],
  });
  wireHappyPathSpies(engines, bus, { pdfOutput });

  const ocrCalls: number[][] = [];
  const harness: HiddenLayerHarness = {
    bus,
    engines,
    ocrCalls,
    ocrGate: undefined,
    orchestrator: new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache,
      config: createEngineConfig({
        ocr: { ...createEngineConfig().ocr, readHiddenLayer: options.readHiddenLayer },
      }),
      engines,
    }),
  };
  vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
    ocrCalls.push(requests.map((request) => request.pageIndex));
    const outputs = [];
    for (const [position, request] of requests.entries()) {
      const words = [createOcrWordFor(request.pageIndex)];
      cache.set(`ocr-words:${request.documentId}:${request.pageIndex}`, words);
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId: request.documentId,
        pageIndex: request.pageIndex,
        wordCount: words.length,
        confidence: 0.9,
      });
      outputs.push({
        documentId: request.documentId,
        pageIndex: request.pageIndex,
        words,
        confidence: 0.9,
        durationMs: 1,
      });
      if (position === 0 && harness.ocrGate !== undefined) await harness.ocrGate.promise;
    }
    return outputs;
  });

  await harness.orchestrator.importDocument(createImportInput());
  ocrCalls.length = 0;
  return harness;
}

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

export function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ─── Transporte de workers (Hito 10, ADR-036 §2/§3) ───

/**
 * Fake estructural de `WorkerLike` (ADR-036 §2: "es estructural a propósito"
 * — un `Worker` real de DOM lo satisface con la misma forma, y los tests del
 * transporte inyectan este fake sin necesitar un `Worker` de browser).
 * `emitMessage`/`emitError` simulan al worker real emitiendo mensajes hacia
 * los listeners que `WorkerPool` registró vía `addEventListener`.
 */
export interface FakeWorker extends WorkerLike {
  readonly postMessage: Mock<WorkerLike["postMessage"]>;
  readonly addEventListener: Mock<WorkerLike["addEventListener"]>;
  readonly terminate: Mock<WorkerLike["terminate"]>;
  /**
   * `wrapInMessageEvent`: simula la entrega real de un `Worker` de DOM
   * (`MessageEvent.data` envuelve el mensaje posteado) en vez de la entrega
   * directa (mensaje tal cual) que usan la mayoría de los tests de este PR.
   */
  emitMessage(message: WorkerOutbound, wrapInMessageEvent?: boolean): void;
  /**
   * Entrega un valor arbitrario (no necesariamente `WorkerOutbound`) a los
   * listeners de "message" — simula mensajes malformados/desconocidos para
   * probar la robustez del transporte (`isWorkerOutboundShape`, ADR-036 §2)
   * sin recurrir a un cast sobre el tipo propio `WorkerOutbound`
   * (Code_Standards.md §10: un test que necesita bypassear el sistema de
   * tipos de un tipo propio está probando con la herramienta equivocada; acá
   * el valor es legítimamente `unknown` — así llega cualquier `postMessage`
   * real antes de validarse).
   */
  emitRawMessage(raw: unknown): void;
  emitError(errorEvent?: unknown): void;
}

export function createFakeWorker(): FakeWorker {
  const messageListeners: Array<(ev: unknown) => void> = [];
  const errorListeners: Array<(ev: unknown) => void> = [];
  const addEventListener = vi.fn((type: "message" | "error", listener: (ev: unknown) => void) => {
    (type === "message" ? messageListeners : errorListeners).push(listener);
  });

  return {
    postMessage: vi.fn<WorkerLike["postMessage"]>(),
    addEventListener,
    terminate: vi.fn(),
    emitMessage(message: WorkerOutbound, wrapInMessageEvent = false): void {
      const ev: unknown = wrapInMessageEvent ? { data: message } : message;
      for (const listener of [...messageListeners]) listener(ev);
    },
    emitRawMessage(raw: unknown): void {
      for (const listener of [...messageListeners]) listener(raw);
    },
    emitError(errorEvent: unknown = {}): void {
      for (const listener of [...errorListeners]) listener(errorEvent);
    },
  };
}

// ─── T-5 / ADR-164: workers remotos falsos para ocr-page y ocr-orient ───

type OcrAngle = 0 | 90 | 180 | 270;

export interface OcrWorkerHarness {
  readonly orientationWorkers: FakeWorker[];
  readonly pageWorkers: FakeWorker[];
  readonly orientationFactory: () => FakeWorker;
  readonly pageFactory: () => FakeWorker;
}

/**
 * Fakes remotos que responden el sobre real (`{ orientation, inkRatio,
 * osdHadVerdict }` y `{ words, confidence }`) sin ejecutar `run()` (Orchestrator
 * §14, T-5). El ángulo de cada página sale de `anglesByPage`.
 */
export function createOcrWorkerHarness(anglesByPage: ReadonlyMap<number, OcrAngle>): OcrWorkerHarness {
  const orientationWorkers: FakeWorker[] = [];
  const pageWorkers: FakeWorker[] = [];

  const autoReply = (
    worker: FakeWorker,
    result: (payload: { pageIndex: number }) => unknown,
  ): void => {
    worker.postMessage.mockImplementation(
      (message) => {
        // Solo los `RUN`: un `CANCEL` (p. ej. al disponer) no trae payload.
        if (typeof message !== "object" || message === null || !("type" in message)) return;
        if (message.type !== "RUN") return;
        if (
          !("jobId" in message) || typeof message.jobId !== "string" ||
          !("payload" in message) || typeof message.payload !== "object" ||
          message.payload === null || !("pageIndex" in message.payload) ||
          typeof message.payload.pageIndex !== "number"
        ) throw new Error("The OCR harness requires a RUN with jobId and pageIndex");
        const jobId = message.jobId;
        const pageIndex = message.payload.pageIndex;
        setTimeout(() => {
          worker.emitMessage({
            type: "COMPLETED",
            jobId,
            result: result({ pageIndex }),
          });
        }, 0);
      },
    );
  };

  return {
    orientationWorkers,
    pageWorkers,
    orientationFactory: () => {
      const worker = createFakeWorker();
      autoReply(worker, ({ pageIndex }) => ({
        orientation: anglesByPage.get(pageIndex) ?? 0,
        inkRatio: 0.5,
        osdHadVerdict: true,
      }));
      orientationWorkers.push(worker);
      return worker;
    },
    pageFactory: () => {
      const worker = createFakeWorker();
      autoReply(worker, ({ pageIndex }) => ({
        words: [createWord({ text: "Hola", pageIndex, source: "ocr", confidence: 0.9 })],
        confidence: 0.9,
      }));
      pageWorkers.push(worker);
      return worker;
    },
  };
}

/** Mensajes `RUN` que recibió un worker falso, en orden. */
export function runMessagesOf(worker: FakeWorker): ReadonlyArray<{
  readonly type: string;
  readonly jobId: string;
  readonly jobType: string;
  readonly payload: { readonly pageIndex: number; readonly orientation?: number };
}> {
  return worker.postMessage.mock.calls.map(
    ([message]) =>
      message as {
        readonly type: string;
        readonly jobId: string;
        readonly jobType: string;
        readonly payload: { readonly pageIndex: number; readonly orientation?: number };
      },
  );
}

/** Procesa una página por `core.engines.ocr` con una imagen mínima (ADR-164). */
export function runOcrPage(core: IAnonymizationCore, pageIndex: number): Promise<unknown> {
  return core.engines.ocr.processPage(
    {
      documentId: "doc-1",
      pageIndex,
      image: { bytes: new ArrayBuffer(8), format: "png", widthPx: 10, heightPx: 10 },
      dpi: 300,
      languages: ["spa"],
    },
    {
      bus: core.bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      abortSignal: new AbortController().signal,
      config: mergeEngineConfig(),
    },
  );
}

/**
 * Pipeline falso de Transformers para `createCore` sin factory de `ner`: carga
 * (reportando progreso, como la librería) y clasifica sin entidades.
 * `classifyGate` permite dejar una inferencia en vuelo.
 */
export function createInProcessNerPipelineMock(classifyGate?: () => Promise<void>): {
  readonly implementation: (
    task: string,
    model: string,
    options?: { readonly progress_callback?: (event: unknown) => void },
  ) => Promise<unknown>;
} {
  const classifier = Object.assign(
    async (): Promise<ReadonlyArray<never>> => {
      await classifyGate?.();
      return [];
    },
    { dispose: (): Promise<void> => Promise.resolve() },
  );
  return {
    implementation: (_task, _model, options) => {
      options?.progress_callback?.({ status: "progress", progress: 50, loaded: 50, total: 100 });
      return Promise.resolve(classifier);
    },
  };
}

/** Eventos `NER_MODEL_*` del bus del core, en orden. */
export function recordNerModelEvents(core: IAnonymizationCore): string[] {
  const seen: string[] = [];
  core.bus.on(EventChannel.Ner, EngineEvents.NER_MODEL_LOADING, () => seen.push("loading"));
  core.bus.on(EventChannel.Ner, EngineEvents.NER_MODEL_READY, () => seen.push("ready"));
  return seen;
}

/** Procesa una página de NER por `core.engines.ner` (`createCore` real). */
export function runNerPage(core: IAnonymizationCore, pageIndex: number): Promise<unknown> {
  return core.engines.ner.processPage(
    {
      documentId: "doc-1",
      pageIndex,
      text: "Juan",
      words: [createWord({ text: "Juan", pageIndex })],
    },
    {
      bus: core.bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      abortSignal: new AbortController().signal,
      config: mergeEngineConfig({ workerPool: { nerIdleDisposeMs: 500 } }),
    },
  );
}

// ─── ADR-239: el ConvertWorker falso ───

export type ConvertWorkerReply =
  | { readonly kind: "completed"; readonly result: unknown }
  | { readonly kind: "failed"; readonly error: SerializedEngineError }
  | { readonly kind: "silent" };

export interface ConvertWorkerHarness {
  readonly workers: FakeWorker[];
  readonly factory: () => FakeWorker;
  /** Los `RUN` que recibieron los workers, en orden. */
  runs(): ReadonlyArray<{
    readonly jobType: string;
    readonly payload: unknown;
    readonly transfer: ReadonlyArray<unknown> | undefined;
  }>;
}

/**
 * Un ConvertWorker remoto que responde el sobre real sin ejecutar `run()`
 * (Code_Standards.md §7, ADR-055): ante un `RUN`, postea lo que dice `reply`.
 * `events` se reenvían como `EVENT` antes de la respuesta, como hace el worker real.
 */
export function createConvertWorkerHarness(
  reply: ConvertWorkerReply,
  events: ReadonlyArray<{
    readonly channel: EventChannel;
    readonly event: EngineEvents;
    readonly payload: unknown;
  }> = [],
): ConvertWorkerHarness {
  const workers: FakeWorker[] = [];
  const runs: Array<{
    readonly jobType: string;
    readonly payload: unknown;
    readonly transfer: ReadonlyArray<unknown> | undefined;
  }> = [];
  return {
    workers,
    runs: () => runs,
    factory: () => {
      const worker = createFakeWorker();
      worker.postMessage.mockImplementation((message, transfer) => {
        if (typeof message !== "object" || message === null || !("type" in message)) return;
        if (message.type !== "RUN") return;
        if (
          !("jobId" in message) ||
          typeof message.jobId !== "string" ||
          !("jobType" in message) ||
          typeof message.jobType !== "string"
        ) {
          throw new Error("The convert harness requires a RUN with jobId and jobType");
        }
        const jobId = message.jobId;
        runs.push({
          jobType: message.jobType,
          payload: "payload" in message ? message.payload : undefined,
          transfer,
        });
        setTimeout(() => {
          for (const event of events) {
            worker.emitMessage({
              type: "EVENT",
              channel: event.channel,
              event: event.event,
              payload: event.payload,
            });
          }
          if (reply.kind === "completed") {
            worker.emitMessage({ type: "COMPLETED", jobId, result: reply.result });
          } else if (reply.kind === "failed") {
            worker.emitMessage({ type: "FAILED", jobId, error: reply.error });
          }
        }, 0);
      });
      workers.push(worker);
      return worker;
    },
  };
}

// ─── ADR-240 y ADR-242: un Office, y un Office cifrado ───

/** Un `PipelineOrchestrator` con los motores mockeados, y el bus real. */
export function createOfficeOrchestrator(options?: {
  readonly harness?: ConvertWorkerHarness;
}): {
  readonly bus: ReturnType<typeof createRealBus>;
  readonly engines: ReturnType<typeof createMockEngines>;
  readonly orchestrator: PipelineOrchestrator;
} {
  const bus = createRealBus();
  const engines = createMockEngines();
  wireHappyPathSpies(engines, bus);
  const orchestrator = new PipelineOrchestrator({
    bus,
    logger: createMockLogger(),
    cache: new LruCache(),
    config: createEngineConfig(),
    engines,
    ...(options?.harness !== undefined
      ? { runtime: { workers: { convert: options.harness.factory } } }
      : {}),
  });
  return { bus, engines, orchestrator };
}
