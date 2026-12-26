import { getEventListeners } from "node:events";

import { ImageDecodeFailedError, OfficePasswordRequiredError } from "@anonly/convert-engine";
import { GroupingEngine } from "@anonly/grouping-engine";
import { PdfPasswordRequiredError, PdfTimeoutError } from "@anonly/pdf-engine";
import { RenderEngine } from "@anonly/render-engine";
import {
  CancelledError,
  DEFAULT_DETECTION_CONFIG,
  DetectionSource,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EngineId,
  EntityType,
  EventChannel,
  InvalidInputError,
  MAX_EDIT_CHECKPOINTS,
  PipelineStage,
  ReplacementMode,
  WorkerCrashedError,
  type EngineContext,
  type FormatDefinition,
  type UserEntityTypeId,
} from "@anonly/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pipelineMock = vi.hoisted(() => vi.fn());

vi.mock("@huggingface/transformers", () => ({
  pipeline: pipelineMock,
  env: { allowRemoteModels: true, localModelPath: "/models/", backends: { onnx: { wasm: {} } } },
}));

import { LruCache, type PrefixDeletableCache } from "../cache.js";
import { buildDefaultEngineConfig, sanitizeDetectionConfig } from "../config.js";
import { OrchestratorDisposedError } from "../errors.js";
import { createCore, validateFormatsFile } from "../index.js";
import { selectLineWords } from "../line-words.js";
import { PipelineOrchestrator } from "../orchestrator.js";
import { detectSourceFormat } from "../source-format.js";
import { WorkerPool, WorkerPoolManager, type ControlSender } from "../worker-pool.js";

import {
  bmpBytes,
  buildOle,
  buildZip,
  bytesOf,
  DOCX_MAIN_TYPE,
  ftypBytes,
  GIF87_BYTES,
  GIF89_BYTES,
  GOOGLE_SHORTCUT_JSON,
  JPEG_BYTES,
  OFFICE_VARIANT_TYPES,
  officeZip,
  openDocumentZip,
  pdfAtOffset,
  PNG_BYTES,
  PPTX_MAIN_TYPE,
  TIFF_BE_BYTES,
  TIFF_LE_BYTES,
  WEBP_BYTES,
  XLSX_MAIN_TYPE,
} from "./fixtures/source-format-fixtures.js";
import {
  createHiddenLayerHarness,
  createHiddenLayerPage,
  createLayerWord,
  createOcrWordFor,
  createConvertWorkerHarness,
  createOfficeOrchestrator,
  createDeferred,
  createDocument,
  createEngineConfig,
  createEntityGroup,
  createFakeWorker,
  createEmailWord,
  createImportInput,
  createIncompleteHarness,
  incompletePages,
  createIntermediatePdf,
  createMockEngines,
  createMockEnginesWithNerPool,
  createInProcessNerPipelineMock,
  createMockLogger,
  createPage,
  createPdfEngineOutput,
  createOcrWorkerHarness,
  createRealBus,
  createRenderPageOutput,
  createReplacement,
  createUserTypeDefinition,
  createWord,
  makeOrchestratorWithRealDetection,
  recordNerModelEvents,
  runMessagesOf,
  runNerPage,
  runOcrPage,
  wireHappyPathSpies,
  type ConvertWorkerHarness,
} from "./fixtures/test-helpers.js";

describe("Orchestrator — unit tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Enmienda de ADR-167 / NER §13 caso 33: la cadena real, sin factory de `ner`.
  it("createCore without a ner factory unloads the in-process model on idle release", async () => {
    pipelineMock.mockReset();
    pipelineMock.mockImplementation(createInProcessNerPipelineMock().implementation);
    vi.useFakeTimers();
    try {
      const core = await createCore({ workerPool: { nerIdleDisposeMs: 500 } });
      try {
        const events = recordNerModelEvents(core);

        await runNerPage(core, 0);
        expect(core.engines.ner.isModelReady()).toBe(true);

        await vi.advanceTimersByTimeAsync(500);
        expect(core.engines.ner.isModelReady()).toBe(false);

        await runNerPage(core, 1);

        expect(core.engines.ner.isModelReady()).toBe(true);
        expect(pipelineMock).toHaveBeenCalledTimes(2);
        expect(events).toEqual(["loading", "ready", "loading", "ready"]);
      } finally {
        await core.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // T-5 / ADR-164 (Orchestrator §14).
  it("two oriented pages reach the ocr-page pool with their own angles", async () => {
    const harness = createOcrWorkerHarness(
      new Map([
        [0, 90],
        [1, 270],
      ]),
    );
    const core = await createCore(undefined, {
      workers: { ocr: harness.pageFactory, "ocr-orientation": harness.orientationFactory },
    });
    try {
      await Promise.all([runOcrPage(core, 0), runOcrPage(core, 1)]);

      // Una página girada se compara también contra 0° (ADR-190): cada página
      // lleva su ángulo y nunca el de la otra.
      const anglesByPage = new Map<number, Set<number | undefined>>();
      for (const run of harness.pageWorkers.flatMap((w) => runMessagesOf(w))) {
        const angles = anglesByPage.get(run.payload.pageIndex) ?? new Set();
        angles.add(run.payload.orientation);
        anglesByPage.set(run.payload.pageIndex, angles);
      }
      expect(anglesByPage.get(0)).toContain(90);
      expect(anglesByPage.get(0)).not.toContain(270);
      expect(anglesByPage.get(1)).toContain(270);
      expect(anglesByPage.get(1)).not.toContain(90);
    } finally {
      await core.dispose();
    }
  });

  it("the worker pool manager does not manage the ocr-orientation key", () => {
    const manager = new WorkerPoolManager({
      bus: createRealBus(),
      logger: createMockLogger(),
      getPoolSize: () => 1,
      getMaxQueue: () => 10,
      getMaxRetries: () => 0,
      baseRetryDelayMs: 1,
      maxRetryDelayMs: 1,
      idleDisposeMs: 60_000,
      // @ts-expect-error ManagedPoolKey excluye "ocr-orientation" (ADR-164)
      workerFactories: { "ocr-orientation": () => createFakeWorker() },
    });
    const probe = (): void => {
      // @ts-expect-error ManagedPoolKey excluye "ocr-orientation" (ADR-164)
      manager.getPool("ocr-orientation");
    };
    void probe;
    for (const key of ["pdf", "ocr", "ner", "render"] as const) manager.getPool(key);
    expect([...(manager["pools"] as Map<string, unknown>).keys()].sort()).toEqual([
      "ner",
      "ocr",
      "pdf",
      "render",
    ]);
    manager.disposeAll();
  });

  // ADR-059 §5. Afirma las dos mitades que le tocan al façade: `export` recibe
  // `options.includeMarkerLegend === false` y el Orchestrator no invoca la
  // leyenda por su cuenta.
  it("renderLegend is not invoked when includeMarkerLegend is false", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const legendSpy = vi.spyOn(engines.render, "renderLegendPages");
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, {
      documentId: "doc-1",
      options: {
        imageFormat: "jpeg",
        jpegQuality: 0.85,
        dpi: 150,
        includeOriginalMetadata: false,
        includeMarkerLegend: false,
        filename: "out.pdf",
        output: "pdf-image" as const,
        pdfA: false,
      },
    });
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalled());

    const exportInput = vi.mocked(engines.export.export).mock.calls[0]?.[0];
    expect(exportInput?.options.includeMarkerLegend).toBe(false);
    expect(legendSpy).not.toHaveBeenCalled();
  });

  // ADR-145 §5, Orchestrator §15.10. Control: falla contra 768e5d3.
  it("closeDocument and dispose drop the document's ocr-words entries", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const cache = new LruCache();
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache,
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    cache.set("ocr-words:doc-1:0", [createWord()]);
    cache.set("ocr-words:doc-1:1", [createWord()]);
    cache.set("ocr-words:doc-10:0", [createWord()]);
    cache.set("ocr-words:doc-2:0", [createWord()]);
    cache.set("unrelated", "keep");

    await orchestrator.closeDocument("doc-1");

    expect(cache.get("ocr-words:doc-1:0")).toBeUndefined();
    expect(cache.get("ocr-words:doc-1:1")).toBeUndefined();
    expect(cache.get("ocr-words:doc-10:0")).toBeDefined();
    expect(cache.get("ocr-words:doc-2:0")).toBeDefined();

    await orchestrator.dispose();

    expect(cache.get("ocr-words:doc-10:0")).toBeUndefined();
    expect(cache.get("ocr-words:doc-2:0")).toBeUndefined();
    expect(cache.get("unrelated")).toBe("keep");
  });

  // ─── ADR-034 §5: blob URLs ───

  it("PREVIEW_UPDATED replaces and revokes previous blob URL for same key", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    // ADR-052 §2 (v1.5.4): el guard de llegada tardía revoca-y-descarta un
    // PREVIEW_UPDATED cuyo documentId no está abierto en `state` — el
    // documento tiene que estar importado para que este test siga probando
    // el replace-and-revoke de ADR-034 §5 (no el guard nuevo, cubierto por
    // los tests de ADR-052 más abajo).
    await orchestrator.importDocument(createImportInput());
    revokeSpy.mockClear();

    bus.emit(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, {
      documentId: "doc-1",
      pageIndex: 0,
      kind: "original",
      canvasBlobUrl: "blob:first",
    });
    expect(revokeSpy).not.toHaveBeenCalled();

    bus.emit(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, {
      documentId: "doc-1",
      pageIndex: 0,
      kind: "original",
      canvasBlobUrl: "blob:second",
    });

    expect(revokeSpy).toHaveBeenCalledWith("blob:first");
    expect(revokeSpy).not.toHaveBeenCalledWith("blob:second");

    revokeSpy.mockRestore();
  });

  it("blobUrls revoked on close", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    bus.emit(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, {
      documentId: "doc-1",
      pageIndex: 0,
      kind: "original",
      canvasBlobUrl: "blob:preview-1",
    });
    bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
      documentId: "doc-1",
      blobUrl: "blob:export-1",
      sizeBytes: 1,
      durationMs: 1,
      output: "pdf-image",
      pdfA: false,
    });

    await orchestrator.closeDocument("doc-1");

    expect(revokeSpy).toHaveBeenCalledWith("blob:preview-1");
    expect(revokeSpy).toHaveBeenCalledWith("blob:export-1");

    revokeSpy.mockRestore();
  });

  it("EXPORT_FINISHED emits PIPELINE_STAGE_CHANGED with Done, not just internal state", async () => {
    // Regresión: `handleExportFinished` hacía `state.update({ stage: Done })`
    // sin emitir. El estado interno quedaba bien y la UI nunca se enteraba, así
    // que para ella el stage seguía en `Exporting` tras un export exitoso — con
    // "Exportar" oculto (gate `{Ready, Done}`) y el blobUrl inalcanzable.
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    const stages: PipelineStage[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (payload) => {
      stages.push(payload.stage);
    });

    bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
      documentId: "doc-1",
      blobUrl: "blob:export-1",
      sizeBytes: 1,
      durationMs: 1,
      output: "pdf-image",
      pdfA: false,
    });

    expect(stages).toContain(PipelineStage.Done);
  });

  // ─── ADR-050 §2 / §4 (`08_Security_Model.md` §6.2): borrado del password ───

  it("closeDocument leaves no password behind", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new PdfPasswordRequiredError("doc-1"),
    );

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    await orchestrator.retryWithPassword("doc-1", "test1234");

    // El password quedó retenido host-side mientras el documento está
    // abierto (ADR-050 §2/§4; `08_Security_Model.md` §6.1.6) — precondición
    // del test: sin esto, la aserción de abajo pasaría vacía.
    expect(orchestrator["retainedInputs"].get("doc-1")?.password).toBe("test1234");

    await orchestrator.closeDocument("doc-1");

    // Tras closeDocument, ni la entrada ni el password sobreviven en el
    // estado del Orchestrator (`retainedInputs.delete`, ya existente).
    expect(orchestrator["retainedInputs"].has("doc-1")).toBe(false);
  });

  // ─── ADR-065 §8: las regiones retenidas se descartan en closeDocument ───

  it("retained ocrRegions state is cleared on closeDocument (ADR-065 §8)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const region = { pageIndex: 0, bbox: { x: 100, y: 50, width: 200, height: 300 } };
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pages: [createPage({ index: 0, requiresOCR: false })],
      }),
      textlessPages: [],
      ocrRegions: [region],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    // Precondición del test: sin esto, la aserción de abajo pasaría vacía.
    expect(orchestrator["ocrRegionsByDocument"].get("doc-1")).toEqual([region]);

    await orchestrator.closeDocument("doc-1");

    expect(orchestrator["ocrRegionsByDocument"].has("doc-1")).toBe(false);
  });

  // ─── Mediación grupos→Render del preview (ADR-044, §13 caso 27) ───

  it("burst of ENTITY_GROUP_UPDATED coalesces into one render per page", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

    const group = createEntityGroup({
      id: "group-burst",
      members: [
        {
          occurrenceId: "occ-1",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 1, height: 1 },
          source: DetectionSource.Regex,
        },
      ],
    });

    // Ráfaga de varios ENTITY_GROUP_UPDATED en el mismo tick (p. ej. una
    // regla de tipo, caso 12 de Grouping_Engine.md) — debe coalescer en un
    // solo render por página afectada.
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group,
      changes: ["replacementMode"],
    });
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group,
      changes: ["replacementMode"],
    });
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group,
      changes: ["replacementMode"],
    });

    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledTimes(1);
    });

    expect(engines.render.renderPage).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
      }),
      expect.anything(),
    );
  });

  it("ENTITY_GROUP_REMOVED re-renders pages the group occupied", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    const group = createEntityGroup({
      id: "group-removed",
      members: [
        {
          occurrenceId: "occ-1",
          value: "valor",
          pageIndex: 2,
          bbox: { x: 0, y: 0, width: 1, height: 1 },
          source: DetectionSource.Regex,
        },
        {
          occurrenceId: "occ-2",
          value: "valor",
          pageIndex: 5,
          bbox: { x: 0, y: 0, width: 1, height: 1 },
          source: DetectionSource.Regex,
        },
      ],
    });
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, {
      documentId: "doc-1",
      group,
    });
    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({ pageIndex: 2 }),
        expect.anything(),
      );
    });
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

    // ENTITY_GROUP_REMOVED no trae `members` (Contracts.md §8): las páginas
    // afectadas salen del mapa retenido por el Orchestrator, no del payload.
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
      documentId: "doc-1",
      groupId: "group-removed",
    });

    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledTimes(2);
    });

    const calledPages = (engines.render.renderPage as ReturnType<typeof vi.fn>).mock.calls
      .map((call) => (call[0] as { pageIndex: number }).pageIndex)
      .sort((a, b) => a - b);
    expect(calledPages).toEqual([2, 5]);
  });

  it("flushDirtyPages attaches lineWords to the mediated render (ADR-058 §5)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const neighborWord = createWord({
      text: "vecino",
      bbox: { x: 30, y: 0, width: 30, height: 12 },
    });
    const document = createDocument({
      pages: [createPage({ index: 0, words: [neighborWord] })],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput: createPdfEngineOutput({ document }) });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    // getSnapshot por defecto (wireHappyPathSpies) devuelve grupos vacíos, así
    // que el seed de GROUPING_FINISHED no renderizó nada para esta página
    // (caso 26): el único render que este test necesita es el del flush.
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

    const group = createEntityGroup({
      id: "group-flush-linewords",
      // bbox angosto + "[DNI 01]" (8 caracteres): desborda (ADR-057 §5) y
      // dispara la selección de lineWords.
      members: [
        {
          occurrenceId: "occ-1",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 20, height: 12 },
          source: DetectionSource.Regex,
        },
      ],
    });
    // flushDirtyPages relee el snapshot vigente al procesar la ráfaga (no el
    // que estaba activo cuando llegó el evento) -- hace falta que getSnapshot
    // ya devuelva este grupo para que buildPageReplacements produzca el
    // reemplazo que desborda.
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));

    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group,
      changes: ["replacementMode"],
    });

    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledTimes(1);
    });

    expect(engines.render.renderPage).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        pageIndex: 0,
        mode: "preview",
        lineWords: [neighborWord],
      }),
      expect.anything(),
    );
  });

  it("group page map cleared on DOCUMENT_CLOSED", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    const group = createEntityGroup({
      id: "group-cleanup",
      members: [
        {
          occurrenceId: "occ-1",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 1, height: 1 },
          source: DetectionSource.Regex,
        },
      ],
    });
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, {
      documentId: "doc-1",
      group,
    });
    await vi.waitFor(() => {
      expect(orchestrator["groupPagesByDocument"].has("doc-1")).toBe(true);
    });

    await orchestrator.closeDocument("doc-1");

    expect(orchestrator["groupPagesByDocument"].has("doc-1")).toBe(false);
    expect(orchestrator["dirtyPagesByDocument"].has("doc-1")).toBe(false);
  });

  // ─── §10: getState inmutable ───

  it("getState returns immutable snapshot", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    const readySnapshot = orchestrator.getState("doc-1");
    expect(readySnapshot.stage).toBe(PipelineStage.Ready);

    await orchestrator.cancel("doc-1");
    const cancelledSnapshot = orchestrator.getState("doc-1");

    // El snapshot tomado antes de cancel() no cambia retroactivamente.
    expect(readySnapshot.stage).toBe(PipelineStage.Ready);
    expect(cancelledSnapshot.stage).toBe(PipelineStage.Cancelled);
    expect(readySnapshot).not.toBe(cancelledSnapshot);

    expect(() => orchestrator.getState("no-such-doc")).toThrow(InvalidInputError);
  });

  // ─── 07_Performance_Strategy.md §5.1 ───

  it("low-memory device serializes OCR and NER", () => {
    const lowMemoryConfig = buildDefaultEngineConfig({ deviceMemory: 2, hardwareConcurrency: 2 });
    expect(lowMemoryConfig.workerPool.ocrPoolSize).toBe(1);
    expect(lowMemoryConfig.workerPool.nerPoolSize).toBe(1);
    expect(lowMemoryConfig.workerPool.pdfPoolSize).toBe(2);
    expect(lowMemoryConfig.workerPool.renderPoolSize).toBe(2);

    const normalConfig = buildDefaultEngineConfig({ deviceMemory: 8, hardwareConcurrency: 8 });
    expect(normalConfig.workerPool.ocrPoolSize).toBe(2);
    expect(normalConfig.workerPool.nerPoolSize).toBe(2);
  });

  // ─── Transporte de workers, plomería del Orchestrator (Hito 10, ADR-036 §2) ───

  it("con runtime.workers.pdf configurado, pdf-parse se despacha por postMessage (PR12, ADR-036 §2/§3)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const pdfWorker = createFakeWorker();
    const pdfFactory = vi.fn(() => pdfWorker);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
      runtime: { workers: { pdf: pdfFactory } },
    });

    const importPromise = orchestrator.importDocument(createImportInput());

    await vi.waitFor(() => expect(pdfWorker.postMessage).toHaveBeenCalled());
    const runMessage = pdfWorker.postMessage.mock.calls[0]?.[0] as {
      readonly type: string;
      readonly jobId: string;
      readonly jobType: string;
      readonly payload: { readonly documentId: string };
    };
    expect(runMessage.type).toBe("RUN");
    expect(runMessage.jobType).toBe("pdf-parse");
    expect(runMessage.payload.documentId).toBe("doc-1");

    // Literal fresco (sin pasar por el tipo PdfEngineOutput/Document, ambos
    // `interface`): simula lo que un PdfWorker real devolvería por
    // postMessage — el transporte real no distingue de dónde salió el dato.
    //
    // ADR-055 §5/§10: este ES el test de sobre de PDF. El pool ignora `run()`
    // (se asevera abajo: `engines.pdf.process` nunca se invoca) y resuelve
    // exactamente lo que postea el entry-point, así que el valor que llega a
    // `decodePdfEngineOutput` en `orchestrator.ts` cruzó el transporte de
    // verdad. Si alguien envolviera el resultado del PdfWorker en un sobre,
    // este literal dejaría de matchear el decoder y el import fallaría acá.
    // Los rechazos (basura, sobre, campos faltantes) están en edge.test.ts.
    pdfWorker.emitMessage({
      type: "COMPLETED",
      jobId: runMessage.jobId,
      result: {
        document: {
          id: "doc-1",
          name: "test.pdf",
          pageCount: 1,
          pages: [],
          metadata: { pdfVersion: "1.7", encrypted: false, hasForms: false },
          sourceKind: "text",
          importedAt: 0,
        },
        pageCount: 1,
        textlessPages: [],
        // ADR-065 §4: campo requerido de PdfEngineOutput desde este ADR — un
        // PdfWorker real siempre lo incluye (vacío es el caso normal, sin
        // imágenes con texto oculto). El literal simula el postMessage real,
        // así que tiene que reflejar el contrato completo.
        ocrRegions: [],
        sourceKind: "text",
      },
    });

    await importPromise;

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(pdfFactory).toHaveBeenCalledTimes(1);
    // El pool despachó por postMessage: el fallback run() in-process
    // (engines.pdf.process) no se invoca (WorkerPool.executeJob, PR11).
    expect(engines.pdf.process).not.toHaveBeenCalled();
  });

  // ─── WorkerPool (05_Worker_Architecture.md) ───

  describe("WorkerPool", () => {
    let bus: ReturnType<typeof createRealBus>;

    beforeEach(() => {
      bus = createRealBus();
    });

    it("saturated pool pauses ingest until 50%", async () => {
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 2,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
      });

      const saturatedSpy = vi.fn();
      bus.on(EventChannel.Workers, EngineEvents.WORKER_POOL_SATURATED, saturatedSpy);

      const deferreds: Array<() => void> = [];
      const makeJob = (): Promise<void> =>
        pool.dispatch({
          run: () =>
            new Promise<void>((resolve) => {
              deferreds.push(resolve);
            }),
          signal: new AbortController().signal,
        });

      // size=1 -> el primero arranca inmediatamente; maxQueue=2 -> el 4to satura.
      const jobs = [makeJob(), makeJob(), makeJob(), makeJob()];
      void jobs;

      await vi.waitFor(() => expect(saturatedSpy).toHaveBeenCalled());
      expect(pool.isSaturated).toBe(true);

      let capacityResolved = false;
      const waitPromise = pool.waitForCapacity().then(() => {
        capacityResolved = true;
      });

      expect(capacityResolved).toBe(false);

      // Libera jobs hasta bajar del 50% (maxQueue/2 = 1). Cada resolución
      // atraviesa varios saltos de microtask (runWithRetry → execute →
      // pump()); se espera la cola en cada paso en vez de contar microtasks.
      deferreds.shift()?.(); // arranca el 2do de la cola
      await vi.waitFor(() => expect(pool.queueLength).toBe(2));
      deferreds.shift()?.();
      await vi.waitFor(() => expect(pool.queueLength).toBe(1));

      await waitPromise;
      expect(capacityResolved).toBe(true);

      deferreds.shift()?.();
      deferreds.shift()?.();
    });

    it("retry with exponential backoff honors maxRetries", async () => {
      vi.useFakeTimers();
      try {
        const pool = new WorkerPool({
          poolKey: "pdf",
          jobType: "pdf-parse",
          size: 1,
          maxQueue: 10,
          maxRetries: 2,
          baseRetryDelayMs: 100,
          maxRetryDelayMs: 1000,
          bus,
          logger: createMockLogger(),
        });

        let attempts = 0;
        const run = vi.fn(async () => {
          attempts += 1;
          const err = Object.assign(new Error("boom"), { retryable: true });
          throw err;
        });

        const dispatchPromise = pool
          .dispatch({
            run,
            signal: new AbortController().signal,
            isRetryable: () => true,
          })
          .catch((err: unknown) => err);

        await vi.advanceTimersByTimeAsync(0);
        expect(attempts).toBe(1);

        await vi.advanceTimersByTimeAsync(100); // backoff intento 1: base * 2^0
        expect(attempts).toBe(2);

        await vi.advanceTimersByTimeAsync(200); // backoff intento 2: base * 2^1
        expect(attempts).toBe(3);

        const result = await dispatchPromise;
        expect(result).toBeInstanceOf(Error);
        expect(attempts).toBe(3); // 1 intento inicial + 2 reintentos = maxRetries
      } finally {
        vi.useRealTimers();
      }
    });

    it("emits WORKER_JOB_TIMEOUT for a timeout-coded error", async () => {
      const pool = new WorkerPool({
        poolKey: "pdf",
        jobType: "pdf-parse",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
      });
      const timeoutSpy = vi.fn();
      bus.on(EventChannel.Workers, EngineEvents.WORKER_JOB_TIMEOUT, timeoutSpy);

      await expect(
        pool.dispatch({
          run: () => Promise.reject(new PdfTimeoutError("doc-1", 0, 30000)),
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow(PdfTimeoutError);

      expect(timeoutSpy).toHaveBeenCalledWith(
        expect.objectContaining({ jobId: expect.any(String) }),
      );
    });

    it("dispatch on a disposed pool rejects with CancelledError", async () => {
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
      });
      pool.dispose();

      await expect(
        pool.dispatch({ run: () => Promise.resolve(1), signal: new AbortController().signal }),
      ).rejects.toThrow(CancelledError);
    });

    it("aborting a queued (not yet running) job removes it and rejects with CancelledError", async () => {
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
      });

      // Ocupa el único slot con un job que nunca resuelve.
      const blocker = pool.dispatch({
        run: () => new Promise(() => undefined),
        signal: new AbortController().signal,
      });
      void blocker;

      const controller = new AbortController();
      const queuedPromise = pool.dispatch({
        run: () => Promise.resolve(1),
        signal: controller.signal,
      });
      expect(pool.queueLength).toBe(1);

      controller.abort();

      await expect(queuedPromise).rejects.toThrow(CancelledError);
      expect(pool.queueLength).toBe(0);
    });
  });

  // ─── Limpieza de listeners de abort (H-09C) ───
  //
  // `dispatch()` registra `onAbort` con `{ once: true }`, que solo lo retira
  // cuando el signal aborta. Sin la limpieza explícita de H-09C, un job que
  // asienta (éxito o fallo) sin que su signal aborte deja el listener
  // colgado del signal para siempre — y si ese signal vive por documento
  // (miles de jobs), el listener se acumula sin límite.
  describe("WorkerPool — limpieza de listeners de abort (H-09C)", () => {
    let bus: ReturnType<typeof createRealBus>;

    beforeEach(() => {
      bus = createRealBus();
    });

    function makePool(
      overrides?: Partial<ConstructorParameters<typeof WorkerPool>[0]>,
    ): WorkerPool {
      return new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 4,
        maxQueue: 500,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        ...overrides,
      });
    }

    it("un job que resuelve sin abortar su señal no deja el listener de abort registrado", async () => {
      const pool = makePool({ size: 1 });
      const controller = new AbortController();

      await pool.dispatch({ run: () => Promise.resolve(1), signal: controller.signal });

      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    });

    it("un job que rechaza sin abortar su señal tampoco deja el listener registrado", async () => {
      const pool = makePool({ size: 1 });
      const controller = new AbortController();

      await expect(
        pool.dispatch({ run: () => Promise.reject(new Error("boom")), signal: controller.signal }),
      ).rejects.toThrow("boom");

      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    });

    it("cientos de jobs sobre la misma señal, sin abortarla, no acumulan listeners", async () => {
      const pool = makePool();
      const controller = new AbortController();

      const jobs = Array.from({ length: 300 }, (_, i) =>
        pool.dispatch({ run: () => Promise.resolve(i), signal: controller.signal }),
      );
      await Promise.all(jobs);

      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    });

    it("dispose() rechaza los jobs que quedaron en cola y retira sus listeners de abort", async () => {
      const pool = makePool({ size: 1 });

      // Ocupa el único slot para que los siguientes queden en cola, sin
      // abortarlo ni esperar su resolución (nunca llega).
      const blocker = pool.dispatch({
        run: () => new Promise(() => undefined),
        signal: new AbortController().signal,
      });
      void blocker.catch(() => undefined);

      const controllers = [new AbortController(), new AbortController(), new AbortController()];
      const queued = controllers.map((c) =>
        pool
          .dispatch({ run: () => Promise.resolve("nunca corre"), signal: c.signal })
          .catch((err: unknown) => err),
      );
      expect(pool.queueLength).toBe(3);

      pool.dispose();

      const results = await Promise.all(queued);
      for (const result of results) {
        expect(result).toBeInstanceOf(CancelledError);
      }
      for (const controller of controllers) {
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      }
    });

    it("abortar un job después de que ya resolvió no lo rechaza retroactivamente", async () => {
      const pool = makePool({ size: 1 });
      const controller = new AbortController();

      await expect(
        pool.dispatch({ run: () => Promise.resolve("listo"), signal: controller.signal }),
      ).resolves.toBe("listo");

      // El listener ya se retiró al resolver: abortar después no debe
      // lanzar ni afectar a nadie (no queda nada escuchando este signal).
      expect(() => controller.abort()).not.toThrow();
      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    });
  });

  // ─── Transporte por postMessage (Hito 10, ADR-036 §2/§3) ───

  describe("WorkerPool — transporte postMessage", () => {
    let bus: ReturnType<typeof createRealBus>;

    beforeEach(() => {
      bus = createRealBus();
    });

    it("con workerFactory + payload, despacha por postMessage en vez de invocar run()", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "pdf",
        jobType: "pdf-parse",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const run = vi.fn().mockResolvedValue("no debería llamarse");
      const dispatchPromise = pool.dispatch({
        run,
        payload: { documentId: "doc-1" },
        signal: new AbortController().signal,
      });

      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const runMessage = worker.postMessage.mock.calls[0]?.[0] as {
        readonly type: string;
        readonly jobId: string;
        readonly jobType: string;
        readonly payload: unknown;
      };
      expect(runMessage.type).toBe("RUN");
      expect(runMessage.jobType).toBe("pdf-parse");
      expect(runMessage.payload).toEqual({ documentId: "doc-1" });

      worker.emitMessage({ type: "COMPLETED", jobId: runMessage.jobId, result: { ok: true } });

      await expect(dispatchPromise).resolves.toEqual({ ok: true });
      expect(run).not.toHaveBeenCalled();
    });

    it("READY y un PROGRESS sin onProgress registrado no requieren acción del pool: el job sigue pendiente hasta COMPLETED", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "pdf",
        jobType: "pdf-parse",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

      worker.emitMessage({ type: "READY", workerId: "w1", capabilities: { maxPageBatchSize: 8 } });
      worker.emitMessage({ type: "PROGRESS", jobId, progress: 0.5 });
      worker.emitMessage({ type: "COMPLETED", jobId, result: "done" });

      await expect(dispatchPromise).resolves.toBe("done");
    });

    // ─── PROGRESS -> onProgress (ADR-046 §4, PR15) ───

    it("un PROGRESS con onProgress registrado se lo entrega, correlacionado por jobId", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const onProgress = vi.fn();
      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
        onProgress,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

      worker.emitMessage({
        type: "PROGRESS",
        jobId,
        progress: 0.5,
        partial: { phase: "model-loading", modelId: "test-model" },
      });

      expect(onProgress).toHaveBeenCalledTimes(1);
      expect(onProgress).toHaveBeenCalledWith(0.5, {
        phase: "model-loading",
        modelId: "test-model",
      });

      worker.emitMessage({ type: "COMPLETED", jobId, result: "done" });
      await expect(dispatchPromise).resolves.toBe("done");
    });

    it("un PROGRESS de un job ya resuelto se descarta sin lanzar", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const onProgress = vi.fn();
      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
        onProgress,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

      worker.emitMessage({ type: "COMPLETED", jobId, result: "done" });
      await expect(dispatchPromise).resolves.toBe("done");

      onProgress.mockClear();
      expect(() => worker.emitMessage({ type: "PROGRESS", jobId, progress: 0.9 })).not.toThrow();
      expect(onProgress).not.toHaveBeenCalled();
    });

    it("un PROGRESS con un jobId ajeno no llega al onProgress del job pendiente", async () => {
      // El caso realmente discriminante de la correlación: con `nerPoolSize: 2`
      // hay dos jobs en vuelo a la vez, y una correlación rota traduciría el
      // progreso de carga de modelo de un worker como progreso del otro. Los
      // otros dos tests de este bloque no lo cubren: uno usa el jobId correcto
      // y el otro un job ya resuelto (ausente del mapa, así que cualquier
      // implementación lo descarta).
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const onProgress = vi.fn();
      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
        onProgress,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

      expect(() =>
        worker.emitMessage({ type: "PROGRESS", jobId: `${jobId}-ajeno`, progress: 0.5 }),
      ).not.toThrow();
      expect(onProgress).not.toHaveBeenCalled();

      // Y el job pendiente sigue vivo: el PROGRESS ajeno no lo tocó.
      worker.emitMessage({ type: "COMPLETED", jobId, result: "done" });
      await expect(dispatchPromise).resolves.toBe("done");
    });

    it("con workerFactory pero sin payload, sigue siendo in-process (fallback, sin romper el Hito 9)", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "pdf",
        jobType: "pdf-parse",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const result = await pool.dispatch({
        run: () => Promise.resolve("in-process"),
        signal: new AbortController().signal,
      });

      expect(result).toBe("in-process");
      expect(worker.postMessage).not.toHaveBeenCalled();
    });

    it("sin workerFactory, un payload no dispara transporte remoto (comportamiento de hoy)", async () => {
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
      });

      const run = vi.fn().mockResolvedValue("in-process");
      const result = await pool.dispatch({
        run,
        payload: { pageIndex: 0 },
        signal: new AbortController().signal,
      });

      expect(result).toBe("in-process");
      expect(run).toHaveBeenCalled();
    });

    it("un mensaje FAILED remoto rechaza con el EngineError deserializado", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const dispatchPromise = pool
        .dispatch({ run: vi.fn(), payload: {}, signal: new AbortController().signal })
        .catch((err: unknown) => err);

      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

      worker.emitMessage({
        type: "FAILED",
        jobId,
        error: {
          code: EngineErrorCode.NER_PAGE_FAILED,
          engineId: EngineId.Ner,
          message: "boom",
          retryable: false,
          details: {},
        },
      });

      const result = await dispatchPromise;
      expect(result).toBeInstanceOf(EngineError);
      expect((result as InstanceType<typeof EngineError>).code).toBe(
        EngineErrorCode.NER_PAGE_FAILED,
      );
    });

    it("abortar un job remoto en curso envía CANCEL por postMessage; CANCELLED rechaza con CancelledError", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const controller = new AbortController();
      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: controller.signal,
      });

      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

      controller.abort();

      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
      const cancelMessage = worker.postMessage.mock.calls[1]?.[0] as { readonly type: string };
      expect(cancelMessage.type).toBe("CANCEL");

      worker.emitMessage({ type: "CANCELLED", jobId, signalId: jobId });
      await expect(dispatchPromise).rejects.toThrow(CancelledError);
    });

    it("la variante EVENT se reenvía al bus real (transporte mecánico, ADR-036 §3)", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const previewSpy = vi.fn();
      bus.on(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, previewSpy);

      // Dispara la creación perezosa del worker (registra los listeners)
      // sin depender de que el job resuelva: el EVENT es independiente del
      // ciclo de vida de cualquier job puntual.
      void pool.dispatch({ run: vi.fn(), payload: {}, signal: new AbortController().signal });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

      worker.emitMessage(
        {
          type: "EVENT",
          channel: EventChannel.Render,
          event: EngineEvents.PREVIEW_UPDATED,
          payload: {
            documentId: "doc-1",
            pageIndex: 0,
            kind: "original",
            canvasBlobUrl: "blob:remote",
          },
        },
        true, // simula la entrega real de un Worker de DOM (MessageEvent.data)
      );

      expect(previewSpy).toHaveBeenCalledWith(
        expect.objectContaining({ documentId: "doc-1", canvasBlobUrl: "blob:remote" }),
      );
    });

    it("un worker que crashea (evento error) rechaza con WORKER_CRASHED retryable y el job se reintenta contra el worker de reemplazo", async () => {
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 2,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
      });

      const dispatched = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalled());

      workerA.emitError();

      // ADR-077: el slot se libera y el reintento construye un worker nuevo.
      // Hasta ese ADR el rechazo era `InvalidInputError` (retryable: false) y
      // el job se perdía acá, en silencio, contra lo que `05` §9 especifica.
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalled());
      expect(factory).toHaveBeenCalledTimes(2);

      const retryJobId = (workerB.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;
      workerB.emitMessage({ type: "COMPLETED", jobId: retryJobId, result: "ok" });
      await expect(dispatched).resolves.toBe("ok");
    });

    it("un crash de worker con maxRetriesOverride 0 no reintenta, pero el error llega clasificado como WORKER_CRASHED", async () => {
      // El caso de ocr/ner/export (ADR-045/046/047): el pool no reintenta, el
      // loop del motor sí — y para poder decidirlo necesita el `code`, que es
      // lo que este test fija. Con `INVALID_INPUT` esos loops abandonaban.
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 2,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const dispatched = pool
        .dispatch({
          run: vi.fn(),
          payload: {},
          signal: new AbortController().signal,
          maxRetriesOverride: 0,
        })
        .catch((err: unknown) => err);
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

      worker.emitError();
      const result = await dispatched;

      expect(result).toBeInstanceOf(EngineError);
      expect((result as InstanceType<typeof EngineError>).code).toBe(
        EngineErrorCode.WORKER_CRASHED,
      );
      expect((result as InstanceType<typeof EngineError>).retryable).toBe(true);
      expect(worker.postMessage).toHaveBeenCalledTimes(1);
    });

    it("un crash de worker no afecta a los jobs pendientes de otro slot", async () => {
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
      });

      const first = pool
        .dispatch({ run: vi.fn(), payload: {}, signal: new AbortController().signal })
        .catch((err: unknown) => err);
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalled());
      const second = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalled());

      workerA.emitError();
      expect((await first) as InstanceType<typeof EngineError>).toBeInstanceOf(EngineError);

      const secondJobId = (workerB.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;
      workerB.emitMessage({ type: "COMPLETED", jobId: secondJobId, result: "ok" });
      await expect(second).resolves.toBe("ok");
    });

    // ─── Transferencia real (ADR-079) ───

    it("dispatch con transferList la pasa a postMessage; sin ella, postMessage va sin transfer", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ocr",
        jobType: "ocr-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const buffer = new ArrayBuffer(8);
      const withTransfer = pool.dispatch({
        run: vi.fn(),
        payload: { buffer },
        signal: new AbortController().signal,
        transferList: [buffer],
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      expect(worker.postMessage.mock.calls[0]?.[1]).toEqual([buffer]);

      const firstJobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;
      worker.emitMessage({ type: "COMPLETED", jobId: firstJobId, result: "ok" });
      await expect(withTransfer).resolves.toBe("ok");

      const withoutTransfer = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
      // Sin transfer list el `postMessage` va con UN solo argumento: pasar
      // `undefined` explícito cambiaría el overload elegido en un worker real.
      expect(worker.postMessage.mock.calls[1]).toHaveLength(1);

      const secondJobId = (worker.postMessage.mock.calls[1]?.[0] as { readonly jobId: string })
        .jobId;
      worker.emitMessage({ type: "COMPLETED", jobId: secondJobId, result: "ok" });
      await expect(withoutTransfer).resolves.toBe("ok");
    });

    // ─── Idle-dispose (ADR-080) ───

    it("libera los workers tras idleDisposeMs sin trabajo, y sigue usable después", async () => {
      vi.useFakeTimers();
      try {
        const workerA = createFakeWorker();
        const workerB = createFakeWorker();
        const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
        const pool = new WorkerPool({
          poolKey: "ner",
          jobType: "ner-page",
          size: 1,
          maxQueue: 10,
          maxRetries: 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          bus,
          logger: createMockLogger(),
          workerFactory: factory,
          idleDisposeMs: 60_000,
        });

        const dispatched = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: new AbortController().signal,
        });
        await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalled());

        // Con el job en vuelo, el temporizador no puede vencer.
        vi.advanceTimersByTime(120_000);
        expect(workerA.terminate).not.toHaveBeenCalled();

        const jobId = (workerA.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
        workerA.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
        await expect(dispatched).resolves.toBe("ok");

        vi.advanceTimersByTime(60_000);
        expect(workerA.terminate).toHaveBeenCalledTimes(1);

        // `releaseIdleWorkers` NO es `dispose()`: el pool sigue vivo y el
        // próximo dispatch reconstruye el worker (ADR-080 §3).
        const afterIdle = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: new AbortController().signal,
        });
        await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalled());
        const nextJobId = (workerB.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
          .jobId;
        workerB.emitMessage({ type: "COMPLETED", jobId: nextJobId, result: "ok" });
        await expect(afterIdle).resolves.toBe("ok");
      } finally {
        vi.useRealTimers();
      }
    });

    it("sin idleDisposeMs no arma ningún temporizador", async () => {
      vi.useFakeTimers();
      try {
        const worker = createFakeWorker();
        const pool = new WorkerPool({
          poolKey: "ner",
          jobType: "ner-page",
          size: 1,
          maxQueue: 10,
          maxRetries: 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          bus,
          logger: createMockLogger(),
          workerFactory: () => worker,
        });

        const dispatched = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: new AbortController().signal,
        });
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
        const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
        worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
        await expect(dispatched).resolves.toBe("ok");

        vi.advanceTimersByTime(600_000);
        expect(worker.terminate).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    // ─── onWorkersReleased (ADR-167 §3) ───

    it("onWorkersReleased se notifica cuando el temporizador de inactividad libera", async () => {
      vi.useFakeTimers();
      try {
        const worker = createFakeWorker();
        const pool = new WorkerPool({
          poolKey: "ner",
          jobType: "ner-page",
          size: 1,
          maxQueue: 10,
          maxRetries: 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          bus,
          logger: createMockLogger(),
          workerFactory: () => worker,
          idleDisposeMs: 1000,
        });
        const listener = vi.fn();
        pool.onWorkersReleased(listener);

        const dispatched = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: new AbortController().signal,
        });
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
        const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
        worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
        await expect(dispatched).resolves.toBe("ok");
        expect(listener).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1000);

        expect(worker.terminate).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("onWorkersReleased se notifica en una llamada explícita a releaseIdleWorkers()", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });
      const listener = vi.fn();
      pool.onWorkersReleased(listener);

      const dispatched = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
      await expect(dispatched).resolves.toBe("ok");

      expect(pool.releaseIdleWorkers()).toBe(true);

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("onWorkersReleased NO se notifica cuando releaseIdleWorkers() devuelve false — el pool no está ocioso (ADR-167 §5.4)", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });
      const listener = vi.fn();
      pool.onWorkersReleased(listener);

      const dispatched = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

      // Job todavía en vuelo: la guarda de releaseIdleWorkers() (ADR-080) lo frena.
      expect(pool.releaseIdleWorkers()).toBe(false);
      expect(listener).not.toHaveBeenCalled();
      expect(worker.terminate).not.toHaveBeenCalled();

      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
      await expect(dispatched).resolves.toBe("ok");
    });

    it("la desuscripción de onWorkersReleased detiene las notificaciones", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });
      const listener = vi.fn();
      const unsubscribe = pool.onWorkersReleased(listener);
      unsubscribe();

      const dispatched = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
      await expect(dispatched).resolves.toBe("ok");

      expect(pool.releaseIdleWorkers()).toBe(true);

      expect(listener).not.toHaveBeenCalled();
    });

    it("dispose() limpia los listeners de onWorkersReleased", () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "ner",
        jobType: "ner-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });
      const listener = vi.fn();
      pool.onWorkersReleased(listener);

      pool.dispose();

      // Tras dispose() el pool queda trivialmente ocioso (sin workers vivos
      // ni jobs pendientes), así que releaseIdleWorkers() sigue devolviendo
      // `true` — lo que prueba que dispose() vació releaseListeners es que
      // ese `true` ya no llega a nadie.
      expect(pool.releaseIdleWorkers()).toBe(true);
      expect(listener).not.toHaveBeenCalled();
    });

    // ─── broadcast() + onWorkerCreated (ADR-043 §4/§5, PR13) ───

    it("broadcast() envía el mismo payload a cada worker vivo y agrega los COMPLETED", async () => {
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
      });

      // Fuerza que existan DOS workers vivos: dos dispatch concurrentes sin
      // resolver ocupan los slots 0 y 1 (assignRemoteSlot los reparte por
      // orden de llegada, síncrono dentro de cada dispatchRemote).
      const p1 = pool.dispatch({
        run: vi.fn(),
        payload: { a: 1 },
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      const p2 = pool.dispatch({
        run: vi.fn(),
        payload: { b: 2 },
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(1));

      const jobIdA = (workerA.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      const jobIdB = (workerB.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      workerA.emitMessage({ type: "COMPLETED", jobId: jobIdA, result: "a-done" });
      workerB.emitMessage({ type: "COMPLETED", jobId: jobIdB, result: "b-done" });
      await Promise.all([p1, p2]);

      workerA.postMessage.mockClear();
      workerB.postMessage.mockClear();

      const broadcastPromise = pool.broadcast({ documentId: "doc-1" }, vi.fn());

      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      expect(workerB.postMessage).toHaveBeenCalledTimes(1);
      const msgA = workerA.postMessage.mock.calls[0]?.[0] as {
        readonly type: string;
        readonly jobId: string;
        readonly payload: unknown;
      };
      const msgB = workerB.postMessage.mock.calls[0]?.[0] as {
        readonly type: string;
        readonly jobId: string;
        readonly payload: unknown;
      };
      expect(msgA.type).toBe("RUN");
      expect(msgA.payload).toEqual({ documentId: "doc-1" });
      expect(msgB.payload).toEqual({ documentId: "doc-1" });
      expect(msgA.jobId).not.toBe(msgB.jobId); // cada worker recibe su propio jobId de correlación

      workerA.emitMessage({ type: "COMPLETED", jobId: msgA.jobId, result: "ra" });
      workerB.emitMessage({ type: "COMPLETED", jobId: msgB.jobId, result: "rb" });

      const results = await broadcastPromise;
      expect(results).toHaveLength(2);
      expect(results).toEqual(expect.arrayContaining(["ra", "rb"]));
    });

    it("broadcast() sin workers vivos asegura al menos uno (bootstrap) antes de despachar", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const broadcastPromise = pool.broadcast({ documentId: "doc-boot" }, vi.fn());
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
      const msg = worker.postMessage.mock.calls[0]?.[0] as {
        readonly jobId: string;
        readonly payload: unknown;
      };
      expect(msg.payload).toEqual({ documentId: "doc-boot" });

      worker.emitMessage({ type: "COMPLETED", jobId: msg.jobId, result: "ok" });
      await expect(broadcastPromise).resolves.toEqual(["ok"]);
    });

    it("onWorkerCreated se espera (await) antes de que un worker nuevo reciba su primer RUN (ADR-043 §5)", async () => {
      const worker = createFakeWorker();
      const order: string[] = [];
      let resolveHook: (() => void) | undefined;
      const onWorkerCreated = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveHook = (): void => {
              order.push("hook-done");
              resolve();
            };
          }),
      );
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
        onWorkerCreated,
      });

      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });

      // Deja correr microtasks: el worker ya se creó (la factory ya corrió)
      // pero el RUN no debería postearse todavía porque onWorkerCreated no resolvió.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(onWorkerCreated).toHaveBeenCalledTimes(1);
      expect(worker.postMessage).not.toHaveBeenCalled();

      resolveHook?.();
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
      order.push("run-posted");
      expect(order).toEqual(["hook-done", "run-posted"]);

      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
      await expect(dispatchPromise).resolves.toBe("ok");
    });

    it("a new worker is primed alone, the others receive nothing (ADR-278 §2)", async () => {
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
        onWorkerCreated: async (send) => {
          await send({ documentId: "doc-1" });
        },
      });
      const jobIdOf = (worker: typeof workerA, call: number): string =>
        (worker.postMessage.mock.calls[call]?.[0] as { readonly jobId: string }).jobId;
      const signal = new AbortController().signal;

      // Primer worker: recibe su re-priming y recién después su job.
      const first = pool.dispatch({ run: vi.fn(), payload: { job: 1 }, signal });
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      workerA.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerA, 0), result: null });
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(2));

      // Segundo worker, con el primero ocupado: solo él recibe el control.
      const second = pool.dispatch({ run: vi.fn(), payload: { job: 2 }, signal });
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(1));
      expect(workerB.postMessage.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({ type: "RUN", payload: { documentId: "doc-1" } }),
      );
      // El control está en vuelo: ni entra el job ni se libera el pool.
      expect(pool.releaseIdleWorkers()).toBe(false);
      expect(workerB.postMessage).toHaveBeenCalledTimes(1);
      expect(workerA.postMessage).toHaveBeenCalledTimes(2);

      workerB.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerB, 0), result: null });
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(2));
      workerA.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerA, 1), result: "a" });
      workerB.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerB, 1), result: "b" });
      await expect(Promise.all([first, second])).resolves.toEqual(["a", "b"]);
      expect(workerA.postMessage).toHaveBeenCalledTimes(2);
    });

    it("a worker born during an unanswered broadcast receives it too (ADR-278 §2)", async () => {
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
        onWorkerCreated: () => Promise.resolve(),
      });
      const jobIdOf = (worker: typeof workerA, call: number): string =>
        (worker.postMessage.mock.calls[call]?.[0] as { readonly jobId: string }).jobId;
      const signal = new AbortController().signal;

      // El primero queda ocupado y se manda un control que nadie contestó todavía.
      const busy = pool.dispatch({ run: vi.fn(), payload: { job: 1 }, signal });
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      const load = pool.broadcast({ documentId: "doc-2" }, vi.fn());
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(2));

      const next = pool.dispatch({ run: vi.fn(), payload: { job: 2 }, signal });
      workerA.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerA, 1), result: null });
      await load;
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(1));
      expect(workerB.postMessage.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({ type: "RUN", payload: { documentId: "doc-2" } }),
      );

      workerB.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerB, 0), result: null });
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(2));
      workerA.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerA, 0), result: "a" });
      workerB.emitMessage({ type: "COMPLETED", jobId: jobIdOf(workerB, 1), result: "b" });
      await expect(Promise.all([busy, next])).resolves.toEqual(["a", "b"]);
    });

    // ─── Regresión: broadcast en vuelo vs. dispatch concurrente ───
    // Los controles de `broadcast()` van "directo a cada worker, sin cola"
    // (`05_Worker_Architecture.md` §7.4): no pasan por el gate `active < size`
    // de `pump()`, así que no pueden contar como slots ocupados ni llegarle a
    // un worker mezclados con un job encolado.

    it("un dispatch concurrente con un broadcast en vuelo no agota los slots (los envíos de broadcast no ocupan slot)", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      // Broadcast en vuelo: ocupa el único worker del pool sin resolver.
      const broadcastPromise = pool.broadcast({ documentId: "doc-1" }, vi.fn());
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
      const broadcastJobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;

      // Antes del fix, este dispatch moría acá con "no hay slot de worker
      // remoto libre" (InvalidInputError, retryable: false → la página se
      // quedaba sin PREVIEW_UPDATED para siempre).
      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: { kind: "original" },
        signal: new AbortController().signal,
      });

      worker.emitMessage({ type: "COMPLETED", jobId: broadcastJobId, result: "loaded" });
      await expect(broadcastPromise).resolves.toEqual(["loaded"]);

      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
      const dispatchJobId = (worker.postMessage.mock.calls[1]?.[0] as { readonly jobId: string })
        .jobId;
      worker.emitMessage({ type: "COMPLETED", jobId: dispatchJobId, result: "rendered" });
      await expect(dispatchPromise).resolves.toBe("rendered");
    });

    it("un dispatch no postea su RUN mientras hay un broadcast de control en vuelo", async () => {
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const broadcastPromise = pool.broadcast({ documentId: "doc-1" }, vi.fn());
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
      const broadcastJobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;

      const dispatchPromise = pool.dispatch({
        run: vi.fn(),
        payload: { kind: "original" },
        signal: new AbortController().signal,
      });

      // El `load-document` sigue sin responder: el `render-page` no puede
      // haber llegado al worker todavía (trabajaría contra un
      // PDFDocumentProxy a medio recrear).
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(worker.postMessage).toHaveBeenCalledTimes(1);

      worker.emitMessage({ type: "COMPLETED", jobId: broadcastJobId, result: "loaded" });
      await expect(broadcastPromise).resolves.toEqual(["loaded"]);

      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
      const dispatchJobId = (worker.postMessage.mock.calls[1]?.[0] as { readonly jobId: string })
        .jobId;
      worker.emitMessage({ type: "COMPLETED", jobId: dispatchJobId, result: "rendered" });
      await expect(dispatchPromise).resolves.toBe("rendered");
    });

    // ─── Limpieza de listeners de abort en el transporte remoto (H-09C) ───
    //
    // `dispatchRemote` registra `sendCancel` con el mismo `{ once: true }`
    // problemático que `dispatch()`: solo se retira si el signal aborta. Los
    // tres caminos por los que un job remoto asienta sin abortar (COMPLETED,
    // crash de worker, dispose()) deben retirarlo igual.
    describe("limpieza de listeners de abort (H-09C)", () => {
      it("un job remoto que completa sin abortar su señal retira el listener sendCancel", async () => {
        const worker = createFakeWorker();
        const pool = new WorkerPool({
          poolKey: "pdf",
          jobType: "pdf-parse",
          size: 1,
          maxQueue: 10,
          maxRetries: 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          bus,
          logger: createMockLogger(),
          workerFactory: () => worker,
        });
        const controller = new AbortController();

        const dispatchPromise = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: controller.signal,
        });
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
        const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

        worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
        await expect(dispatchPromise).resolves.toBe("ok");

        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      });

      it("un worker que crashea retira el listener sendCancel del job en curso", async () => {
        const worker = createFakeWorker();
        const pool = new WorkerPool({
          poolKey: "pdf",
          jobType: "pdf-parse",
          size: 1,
          maxQueue: 10,
          maxRetries: 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          bus,
          logger: createMockLogger(),
          workerFactory: () => worker,
        });
        const controller = new AbortController();

        const dispatchPromise = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: controller.signal,
        });
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

        worker.emitError();

        await expect(dispatchPromise).rejects.toThrow(WorkerCrashedError);
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      });

      it("dispose() con un job remoto en vuelo lo rechaza y retira su listener sendCancel", async () => {
        const worker = createFakeWorker();
        const pool = new WorkerPool({
          poolKey: "pdf",
          jobType: "pdf-parse",
          size: 1,
          maxQueue: 10,
          maxRetries: 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          bus,
          logger: createMockLogger(),
          workerFactory: () => worker,
        });
        const controller = new AbortController();

        const dispatchPromise = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: controller.signal,
        });
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

        pool.dispose();

        await expect(dispatchPromise).rejects.toThrow(CancelledError);
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      });
    });
  });

  // ─── RenderEngine + RenderPool real (ADR-043, PR13): wiring façade↔motor,
  // no solo la pool en aislamiento — cubre los dos puntos de "Validación" del
  // ADR que el resto de la suite (render-engine, tests de WorkerPool de
  // arriba) no ejercita directamente contra `RenderEngine`. ───

  describe("RenderEngine + RenderPool real (ADR-043)", () => {
    function makeRenderCtx(bus: ReturnType<typeof createRealBus>): EngineContext {
      return {
        bus,
        logger: createMockLogger(),
        cache: new LruCache(),
        abortSignal: new AbortController().signal,
        config: createEngineConfig(),
      };
    }

    it("unloadDocument (DOCUMENT_CLOSED) hace broadcast de unload-document a cada RenderWorker vivo", async () => {
      const bus = createRealBus();
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 2,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
      });

      const engine = new RenderEngine(pool);
      const ctx = makeRenderCtx(bus);
      await engine.init(ctx);

      // loadDocument bootstrapea slot 0 (workerA) — responde con pageCount.
      const loadPromise = engine.loadDocument("doc-a", new Uint8Array([1, 2, 3, 4]).buffer);
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      const loadJobId = (workerA.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;
      workerA.emitMessage({ type: "COMPLETED", jobId: loadJobId, result: { pageCount: 3 } });
      await loadPromise;

      // Dos rasterizePage concurrentes ocupan slot 0 (workerA) y slot 1
      // (workerB, recién creado) — así quedan DOS workers vivos para
      // verificar que unloadDocument le llega a cada uno, no solo al primero.
      workerA.postMessage.mockClear();
      const r1 = engine.rasterizePage("doc-a", 0, 1, ctx);
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      const r2 = engine.rasterizePage("doc-a", 1, 1, ctx);
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(1));

      // ADR-158 §1: rasterizePage devuelve EncodedPageImage (PNG), no ImageData crudo.
      const fakeEncodedImage = {
        bytes: new ArrayBuffer(0),
        format: "png",
        widthPx: 1,
        heightPx: 1,
      };
      const rasterJobIdA = (workerA.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;
      const rasterJobIdB = (workerB.postMessage.mock.calls[0]?.[0] as { readonly jobId: string })
        .jobId;
      workerA.emitMessage({ type: "COMPLETED", jobId: rasterJobIdA, result: fakeEncodedImage });
      workerB.emitMessage({ type: "COMPLETED", jobId: rasterJobIdB, result: fakeEncodedImage });
      await Promise.all([r1, r2]);

      // Ahora sí: unloadDocument (lo que closeDocument()/DOCUMENT_CLOSED
      // invoca en el Orchestrator, orchestrator.ts) debe llegarle a AMBOS
      // workers vivos, con el payload de control (sin buffer/kind/pageIndex).
      workerA.postMessage.mockClear();
      workerB.postMessage.mockClear();
      const unloadPromise = engine.unloadDocument("doc-a");

      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      expect(workerB.postMessage).toHaveBeenCalledTimes(1);
      const unloadMsgA = workerA.postMessage.mock.calls[0]?.[0] as {
        readonly type: string;
        readonly jobId: string;
        readonly payload: unknown;
      };
      const unloadMsgB = workerB.postMessage.mock.calls[0]?.[0] as {
        readonly jobId: string;
        readonly payload: unknown;
      };
      expect(unloadMsgA.type).toBe("RUN");
      expect(unloadMsgA.payload).toEqual({ documentId: "doc-a" });
      expect(unloadMsgB.payload).toEqual({ documentId: "doc-a" });

      workerA.emitMessage({ type: "COMPLETED", jobId: unloadMsgA.jobId, result: undefined });
      workerB.emitMessage({ type: "COMPLETED", jobId: unloadMsgB.jobId, result: undefined });
      await unloadPromise;
    });

    it("un RenderWorker nuevo/reemplazado se re-primea con load-document ANTES de aceptar su primer render-page (ADR-043 §5)", async () => {
      const bus = createRealBus();
      const workerA = createFakeWorker();
      const workerB = createFakeWorker();
      const factory = vi.fn().mockReturnValueOnce(workerA).mockReturnValueOnce(workerB);
      // Casillero mutable (mismo patrón que create-core.ts): `onWorkerCreated`
      // necesita `engine`, que a su vez necesita `pool` ya construida —
      // referencia circular de inicializadores, resuelta con un box en vez
      // de una variable directa (evita el ts(7022)/(7023) de tipo implícito).
      const engineRef: {
        current?: { reprimeWorkers(send: ControlSender): Promise<void> };
      } = {};
      const pool = new WorkerPool({
        poolKey: "render",
        jobType: "render-page",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: factory,
        // El wiring real (create-core.ts) cablea esto a
        // `renderEngine.reprimeWorkers()`; se reproduce igual acá para
        // ejercitar la ruta completa façade↔motor, no un mock del hook.
        onWorkerCreated: (send) => engineRef.current?.reprimeWorkers(send) ?? Promise.resolve(),
      });
      const engine = new RenderEngine(pool);
      engineRef.current = engine;
      const ctx = makeRenderCtx(bus);
      await engine.init(ctx);

      // Carga doc-a en workerA (slot 0).
      const loadPromise = engine.loadDocument("doc-a", new Uint8Array([1, 2, 3, 4]).buffer);
      await vi.waitFor(() => expect(workerA.postMessage).toHaveBeenCalledTimes(1));
      const initialLoadJobId = (
        workerA.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }
      ).jobId;
      workerA.emitMessage({ type: "COMPLETED", jobId: initialLoadJobId, result: { pageCount: 2 } });
      await loadPromise;

      // Crash de workerA: el pool descarta la instancia (handleWorkerTransportError).
      workerA.emitError();

      // Reemplazo: el próximo render sobre doc-a crea workerB en el slot 0
      // liberado. ANTES de que workerB reciba el RUN de rasterize-page,
      // debería recibir un RUN de load-document (re-priming, ADR-043 §5).
      const rasterizePromise = engine.rasterizePage("doc-a", 0, 1, ctx);
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(1));

      const firstMsgToB = workerB.postMessage.mock.calls[0]?.[0] as {
        readonly type: string;
        readonly jobId: string;
        readonly payload: unknown;
      };
      expect(firstMsgToB.type).toBe("RUN");
      expect(firstMsgToB.payload).toEqual(
        expect.objectContaining({ documentId: "doc-a", buffer: expect.any(ArrayBuffer) }),
      );

      // Todavía no se posteó el rasterize-page: onWorkerCreated (reprimeWorkers)
      // sigue esperando el COMPLETED del re-priming.
      expect(workerB.postMessage).toHaveBeenCalledTimes(1);

      workerB.emitMessage({
        type: "COMPLETED",
        jobId: firstMsgToB.jobId,
        result: { pageCount: 2 },
      });

      // Recién ahora se postea el rasterize-page que disparó la creación de workerB.
      await vi.waitFor(() => expect(workerB.postMessage).toHaveBeenCalledTimes(2));
      const secondMsgToB = workerB.postMessage.mock.calls[1]?.[0] as {
        readonly jobId: string;
        readonly payload: unknown;
      };
      expect(secondMsgToB.payload).toEqual(
        expect.objectContaining({ documentId: "doc-a", pageIndex: 0 }),
      );

      // ADR-158 §1: rasterizePage devuelve EncodedPageImage (PNG), no ImageData crudo.
      const fakeEncodedImage = {
        bytes: new ArrayBuffer(0),
        format: "png",
        widthPx: 1,
        heightPx: 1,
      };
      workerB.emitMessage({
        type: "COMPLETED",
        jobId: secondMsgToB.jobId,
        result: fakeEncodedImage,
      });
      await expect(rasterizePromise).resolves.toEqual(fakeEncodedImage);
    });
  });

  describe("WorkerPoolManager", () => {
    it("delega el idle-dispose en el pool en vez de tener su propio temporizador", async () => {
      vi.useFakeTimers();
      try {
        const bus = createRealBus();
        const worker = createFakeWorker();
        const manager = new WorkerPoolManager({
          bus,
          logger: createMockLogger(),
          getPoolSize: () => 1,
          getMaxQueue: () => 10,
          getMaxRetries: () => 0,
          baseRetryDelayMs: 1,
          maxRetryDelayMs: 1,
          idleDisposeMs: 1000,
          workerFactories: { pdf: () => worker },
        });

        const pool = manager.getPool("pdf");
        // Misma instancia siempre: el manager ya no destruye ni reemplaza el
        // pool (ADR-080 §3).
        expect(manager.getPool("pdf")).toBe(pool);

        const dispatched = pool.dispatch({
          run: vi.fn(),
          payload: {},
          signal: new AbortController().signal,
        });
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

        // El temporizador del manager rearmaba en cada `getPool` — "tiempo
        // desde el último acceso", la definición que ADR-080 Contexto §4
        // declara equivocada — y liberaba SIN chequear si había trabajo. Con
        // un job en vuelo, eso mataba el worker a mitad del job y la promesa
        // quedaba colgada para siempre (`releaseIdleWorkers` no rechaza los
        // pendientes, a diferencia de `dispose`).
        await vi.advanceTimersByTimeAsync(5000);
        expect(worker.terminate).not.toHaveBeenCalled();

        const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
        worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
        await expect(dispatched).resolves.toBe("ok");

        // Ya ocioso: ahora sí libera, por el temporizador del propio pool.
        await vi.advanceTimersByTimeAsync(1000);
        expect(worker.terminate).toHaveBeenCalledTimes(1);

        manager.disposeAll();
      } finally {
        vi.useRealTimers();
      }
    });

    it("releaseIdleWorkers es no-op si el pool NO está ocioso", async () => {
      const bus = createRealBus();
      const worker = createFakeWorker();
      const pool = new WorkerPool({
        poolKey: "pdf",
        jobType: "pdf-parse",
        size: 1,
        maxQueue: 10,
        maxRetries: 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        bus,
        logger: createMockLogger(),
        workerFactory: () => worker,
      });

      const dispatched = pool.dispatch({
        run: vi.fn(),
        payload: {},
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

      // Llamada directa con un job en vuelo: no debe matar el worker. Si lo
      // matara, la promesa quedaría colgada (terminate() no dispara `error`,
      // así que nadie rechaza los pendientes).
      // ADR-166 §1bis: devuelve `false` — un caller (NerEngine) necesita
      // distinguir "no hice nada" de "liberé de verdad" para no reiniciar
      // estado propio (`modelWarm`) con un worker que sigue vivo.
      expect(pool.releaseIdleWorkers()).toBe(false);
      expect(worker.terminate).not.toHaveBeenCalled();

      const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
      await expect(dispatched).resolves.toBe("ok");

      expect(pool.releaseIdleWorkers()).toBe(true);
      expect(worker.terminate).toHaveBeenCalledTimes(1);
    });

    it("workerFactories (ADR-036 §2) se pasa por pool: solo el pool con factory despacha remoto", async () => {
      const bus = createRealBus();
      const pdfWorker = createFakeWorker();
      const manager = new WorkerPoolManager({
        bus,
        logger: createMockLogger(),
        getPoolSize: () => 1,
        getMaxQueue: () => 10,
        getMaxRetries: () => 0,
        baseRetryDelayMs: 1,
        maxRetryDelayMs: 1,
        idleDisposeMs: 60_000,
        workerFactories: { pdf: () => pdfWorker },
      });

      const pdfPool = manager.getPool("pdf");
      const pdfDispatch = pdfPool.dispatch({
        run: vi.fn(),
        payload: { documentId: "doc-1" },
        signal: new AbortController().signal,
      });
      await vi.waitFor(() => expect(pdfWorker.postMessage).toHaveBeenCalled());
      const jobId = (pdfWorker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
      pdfWorker.emitMessage({ type: "COMPLETED", jobId, result: "remote" });
      await expect(pdfDispatch).resolves.toBe("remote");

      // ocr no tiene factory configurada: mismo comportamiento in-process de siempre.
      const ocrPool = manager.getPool("ocr");
      const ocrRun = vi.fn().mockResolvedValue("in-process");
      const ocrResult = await ocrPool.dispatch({
        run: ocrRun,
        payload: { documentId: "doc-1" },
        signal: new AbortController().signal,
      });
      expect(ocrResult).toBe("in-process");
      expect(ocrRun).toHaveBeenCalled();

      manager.disposeAll();
    });
  });

  // ─── Literales manuales retenidos (ADR-061 §5) ───

  it("manual literals are re-applied after a reanalyze that drops their pages", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    (engines.regex.findLiteral as ReturnType<typeof vi.fn>).mockClear();
    (engines.grouping.dropOccurrences as ReturnType<typeof vi.fn>).mockClear();

    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

    // La página 0 (requiresOCR) se descarta entera -- incluidas las
    // ocurrencias manuales, ADR-065 §8 -- pero el literal retenido se
    // re-busca sobre el documento actualizado: sin esto el dato agregado a
    // mano desaparecería del árbol en silencio (el modo de falla que
    // ADR-061 §5 existe para cerrar).
    expect(engines.grouping.dropOccurrences).toHaveBeenCalledWith("doc-1", { pageIndices: [0] });
    expect(engines.regex.findLiteral).toHaveBeenCalledWith(
      expect.objectContaining({ value: "Jose Perez", entityType: EntityType.Person }),
      expect.anything(),
    );
  });

  // ADR-061 §6 errata, punto 6: la durabilidad de §5 no depende de que la
  // búsqueda encuentre algo HOY. El literal se retiene aunque devuelva 0, y
  // un reanalyze posterior (p. ej. cambio de idioma de OCR) lo re-busca
  // igual -- es el caso que justifica retener antes de buscar.
  it("manual literal is retained even when findLiteral found zero occurrences, and a later reanalyze searches for it again", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    // wireHappyPathSpies deja findLiteral resolviendo occurrenceCount: 0 por
    // defecto -- el valor todavía no está en el documento (p. ej. el OCR con
    // el idioma actual no lo leyó).
    const result = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    expect(result).toEqual({ occurrenceCount: 0, heldConflictIds: [], groupIds: [] });

    (engines.regex.findLiteral as ReturnType<typeof vi.fn>).mockClear();
    // Simula que el idioma de OCR nuevo sí lee el nombre.
    (engines.regex.findLiteral as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      documentId: "doc-1",
      occurrenceCount: 1,
      durationMs: 1,
    });

    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

    // El literal retenido con 0 ocurrencias se re-busca igual tras el
    // reanalyze -- sin esto, un valor que apareció recién en la página
    // re-OCR-eada quedaría sin cobertura para siempre.
    expect(engines.regex.findLiteral).toHaveBeenCalledWith(
      expect.objectContaining({ value: "Jose Perez", entityType: EntityType.Person }),
      expect.anything(),
    );
  });

  it("manual literal list is discarded on closeDocument", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    await orchestrator.closeDocument("doc-1");

    // Reabre el mismo documentId desde cero: si la lista no se hubiera
    // descartado, un reanalyze de OCR volvería a re-buscar el literal viejo
    // sobre un documento que nunca lo tuvo.
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    (engines.regex.findLiteral as ReturnType<typeof vi.fn>).mockClear();

    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

    expect(engines.regex.findLiteral).not.toHaveBeenCalled();
  });

  // Item 28 (§15, ADR-170 §2).
  it("previewEdit delegates to grouping.previewEdit and does not alter the snapshot", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    const expectedPreview = {
      groups: [
        {
          groupId: "g1",
          type: EntityType.DNI,
          indexInType: 1,
          canonicalValue: "34.567.891",
          memberCount: 1,
          replacementMode: ReplacementMode.Placeholder,
          replacementValue: "[DNI 01]",
        },
      ],
    };
    (engines.grouping.previewEdit as ReturnType<typeof vi.fn>).mockReturnValue(expectedPreview);
    (engines.grouping.getSnapshot as ReturnType<typeof vi.fn>).mockClear();

    const request = { kind: "type" as const, groupId: "g1", type: EntityType.CUIT };
    const result = orchestrator.previewEdit("doc-1", request);

    expect(engines.grouping.previewEdit).toHaveBeenCalledWith("doc-1", request);
    expect(result).toBe(expectedPreview);
    // Sin estado propio: la delegación es pura, no toca el snapshot.
    expect(engines.grouping.getSnapshot).not.toHaveBeenCalled();
  });

  // Caso 38 (§13, ADR-171 §4), item 29 (§15).
  it("addManualEntity lifts a previous removal; the reanalyze re-application does not", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    expect(engines.grouping.liftRemoval).toHaveBeenCalledWith("doc-1", "Jose Perez");

    (engines.grouping.liftRemoval as ReturnType<typeof vi.fn>).mockClear();

    // La re-aplicación automática de literales retenidos tras un reanalyze
    // de OCR (ADR-061 §5) NO llama a liftRemoval — si el usuario había
    // eliminado el valor, esta re-aplicación no tiene que revivirlo.
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    expect(engines.grouping.liftRemoval).not.toHaveBeenCalled();
  });

  // Caso 39 (§13, ADR-172 §1), item 30 (§15). Con el `GroupingEngine` real,
  // no simulado (errata de `Grouping_Engine.md` §13 caso 53): el
  // `wireHappyPathSpies` de arriba mockea `reopenSession`/`createCheckpoint`/
  // `restoreCheckpoint` como no-ops, así que un test sobre ese setup nunca
  // ejercita el bug real — pasaba aunque `reopenSession` descartara los
  // puntos, porque nunca llamaba a la implementación real.
  it("restoring a checkpoint also restores the retained manual literals", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Jose Perez y Ana Gomez",
          requiresOCR: true,
          words: [
            createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
            createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
            createWord({ text: "y", bbox: { x: 75, y: 0, width: 10, height: 12 } }),
            createWord({ text: "Ana", bbox: { x: 90, y: 0, width: 25, height: 12 } }),
            createWord({ text: "Gomez", bbox: { x: 120, y: 0, width: 40, height: 12 } }),
          ],
        }),
      ],
    });
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document, textlessPages: [0] }),
    );
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    // Sin grupos todavía: "Jose Perez"/"Ana Gomez" no matchean ningún patrón
    // de Regex, y NER está desactivado (config de la fixture).
    expect(engines.grouping.getSnapshot("doc-1").groups).toHaveLength(0);

    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    const checkpointId = orchestrator.createEditCheckpoint("doc-1");
    await orchestrator.addManualEntity("doc-1", {
      value: "Ana Gomez",
      entityType: EntityType.Person,
    });
    expect(engines.grouping.getSnapshot("doc-1").groups.map((g) => g.canonicalValue)).toEqual(
      expect.arrayContaining(["Jose Perez", "Ana Gomez"]),
    );

    await orchestrator.restoreEditCheckpoint("doc-1", checkpointId);

    // El grupo de "Ana Gomez" ya no está: restaurar el punto también
    // restauró la sesión de Grouping (no solo la copia de literales).
    const afterRestore = engines.grouping.getSnapshot("doc-1").groups;
    expect(afterRestore.map((g) => g.canonicalValue)).toEqual(["Jose Perez"]);

    // reanalyze (flujo OCR, el único que re-aplica literales retenidos,
    // ADR-061 §5) no recrea "Ana Gomez": la lista de literales retenidos
    // también volvió a como estaba en el punto.
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    const afterReanalyze = engines.grouping.getSnapshot("doc-1").groups;
    expect(afterReanalyze.map((g) => g.canonicalValue)).toEqual(["Jose Perez"]);
  });

  // Caso 41 (§13, ADR-174 §2). Con el `GroupingEngine` y el `RegexEngine`
  // reales: un mock canned no puede reproducir el conflicto de superposición
  // sin reimplementarlo.
  it("addManualEntity reports held conflicts when the manual value loses an overlap", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "34567891",
          words: [createWord({ text: "34567891", bbox: { x: 0, y: 0, width: 60, height: 12 } })],
        }),
      ],
    });
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    // Regex ya detectó el DNI real sobre el mismo texto.
    expect(
      engines.grouping.getSnapshot("doc-1").groups.some((g) => g.type === EntityType.DNI),
    ).toBe(true);

    // El mismo literal, forzado a OTRO tipo: se superpone exactamente con el
    // DNI ya detectado (mismo bbox, misma palabra) y pierde el conflicto
    // (empate de confidence 1.0 contra Regex).
    const result = await orchestrator.addManualEntity("doc-1", {
      value: "34567891",
      entityType: EntityType.Phone,
    });

    expect(result.occurrenceCount).toBeGreaterThan(0);
    expect(result.heldConflictIds).toHaveLength(1);

    const snapshot = engines.grouping.getSnapshot("doc-1");
    const conflict = snapshot.conflicts.find((c) => c.id === result.heldConflictIds[0]);
    expect(conflict?.heldManual).toBe(true);
    expect(conflict?.resolved).toBe(false);
    // La ocurrencia manual quedó retenida, no agrupada.
    expect(snapshot.groups.some((g) => g.type === EntityType.Phone)).toBe(false);
  });

  // Caso 41 (§13, ADR-174 §2) — el otro extremo: sin choque, heldConflictIds
  // vacío, como cualquier agregado exitoso de siempre.
  it("addManualEntity without an overlap returns an empty heldConflictIds", async () => {
    const { orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({
        document: createDocument({
          pageCount: 1,
          pages: [
            createPage({
              index: 0,
              text: "Jose Perez",
              words: [
                createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
                createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
              ],
            }),
          ],
        }),
      }),
    );
    await orchestrator.importDocument(createImportInput());

    const result = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    expect(result.occurrenceCount).toBeGreaterThan(0);
    expect(result.heldConflictIds).toEqual([]);
  });

  // Caso 43 (§13, ADR-175 §3). Con el `GroupingEngine` y el `RegexEngine`
  // reales: el documento trae la palabra con un punto pegado al lado
  // ("34567891."), y `addManualEntity` se pide sin él. La comparación exacta
  // de ADR-174 §2 dejaba esto afuera; `normalizeEntityValue` de los dos
  // lados lo encuentra.
  it("addManualEntity finds the held conflict despite attached punctuation", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "34567891.",
          words: [createWord({ text: "34567891.", bbox: { x: 0, y: 0, width: 60, height: 12 } })],
        }),
      ],
    });
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    // Regex ya detectó el DNI real sobre "34567891." (ADR-115: la
    // puntuación pegada no entra al normalizedValue).
    expect(
      engines.grouping.getSnapshot("doc-1").groups.some((g) => g.type === EntityType.DNI),
    ).toBe(true);

    const result = await orchestrator.addManualEntity("doc-1", {
      value: "34567891",
      entityType: EntityType.Phone,
    });

    expect(result.heldConflictIds).toHaveLength(1);
    expect(result.groupIds).toEqual([]);

    const snapshot = engines.grouping.getSnapshot("doc-1");
    const conflict = snapshot.conflicts.find((c) => c.id === result.heldConflictIds[0]);
    expect(conflict?.heldManual).toBe(true);
    expect(conflict?.resolved).toBe(false);
    // Re-agregar el mismo valor con el choque todavía pendiente devuelve el
    // mismo id (dedup por identidad; Orchestrator.md §13 caso 43).
    const again = await orchestrator.addManualEntity("doc-1", {
      value: "34567891",
      entityType: EntityType.Phone,
    });
    expect(again.heldConflictIds).toEqual(result.heldConflictIds);
  });

  // Caso 69 (§13, ADR-277 §2).
  it("addManualEntity after an export returns to Ready", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Jose Perez",
          words: [
            createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
            createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
          ],
        }),
      ],
    });
    const { orchestrator, engines, bus } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );
    await orchestrator.importDocument(createImportInput());
    vi.spyOn(engines.export, "export").mockImplementationOnce(async () => {
      bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
        documentId: "doc-1",
        blobUrl: "blob:exportado",
        sizeBytes: 1,
        durationMs: 1,
        output: "pdf-image",
        pdfA: false,
      });
      return { documentId: "doc-1", buffer: new ArrayBuffer(1), sizeBytes: 1, durationMs: 1 };
    });
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, {
      documentId: "doc-1",
      options: {
        imageFormat: "jpeg",
        jpegQuality: 0.85,
        dpi: 150,
        includeOriginalMetadata: false,
        includeMarkerLegend: false,
        filename: "out.pdf",
        output: "pdf-image",
        pdfA: false,
      },
    });
    await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Done));

    const added = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    expect(added.occurrenceCount).toBeGreaterThan(0);
    expect(added.groupIds.length).toBeGreaterThan(0);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  // Caso 44 (§13, ADR-175 §3): groupIds en los tres desenlaces posibles de
  // addManualEntity.
  it("addManualEntity reports the groupIds its occurrences landed in", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Jose Perez",
          words: [
            createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
            createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
          ],
        }),
      ],
    });
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );
    await orchestrator.importDocument(createImportInput());

    // Sin choque: groupIds con el grupo donde quedó.
    const first = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    expect(first.occurrenceCount).toBeGreaterThan(0);
    expect(first.heldConflictIds).toEqual([]);
    expect(first.groupIds).toHaveLength(1);
    const groupId = engines.grouping
      .getSnapshot("doc-1")
      .groups.find((g) => g.canonicalValue === "Jose Perez")?.id;
    expect(first.groupIds).toEqual([groupId]);

    // Ya estaba en un grupo (dedup): groupIds con ESE mismo grupo.
    const dedup = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    expect(dedup.groupIds).toEqual([groupId]);

    // Valor ausente del documento: occurrenceCount 0 y las dos listas
    // vacías (invariante: occurrenceCount > 0 => heldConflictIds o
    // groupIds no vacío -- acá occurrenceCount es 0, así que las dos
    // pueden estarlo).
    const absent = await orchestrator.addManualEntity("doc-1", {
      value: "Nadie Existe",
      entityType: EntityType.Person,
    });
    expect(absent.occurrenceCount).toBe(0);
    expect(absent.heldConflictIds).toEqual([]);
    expect(absent.groupIds).toEqual([]);
  });

  // Caso 44, rama (a) (ADR-175 §3, errata 2026-09-24): la ocurrencia de este
  // agregado se absorbe en un grupo YA reclasificado a otro tipo
  // (`absorbedTypes`, ADR-085 §1(a)) -- la rama (b) (group.type ===
  // entityType pedido) no lo encontraría, porque el grupo quedó con OTRO
  // tipo. Solo la rama (a) (occurrenceId del member) lo cubre.
  it("addManualEntity reports a group found via absorbedTypes after a type correction (branch a)", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Diego Ramos",
          words: [
            createWord({ text: "Diego", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
            createWord({ text: "Ramos", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
          ],
        }),
      ],
    });
    const { orchestrator, engines, bus } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );
    await orchestrator.importDocument(createImportInput());

    // Detección automática previa de "Diego Ramos" como Person, en una
    // página que la búsqueda literal de más abajo no toca -- para que la
    // ocurrencia MANUAL de este agregado sea una identidad nueva, no un
    // duplicado de ésta.
    bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: {
        id: "ner-occ-diego-ramos",
        value: "Diego Ramos",
        normalizedValue: "diego ramos",
        bbox: { x: 0, y: 0, width: 70, height: 12 },
        pageIndex: 1,
        source: DetectionSource.NER,
        confidence: 0.9,
        entityType: EntityType.Person,
      },
    });
    const detectedGroup = engines.grouping
      .getSnapshot("doc-1")
      .groups.find((g) => g.canonicalValue === "Diego Ramos");
    if (!detectedGroup) throw new Error("expected the auto-detected group");

    // El usuario corrige el tipo del grupo detectado (ADR-082/ADR-085): el
    // grupo queda con OTRO tipo, pero sigue aceptando Person vía
    // absorbedTypes.
    await engines.grouping.applyGroupUpdate({
      documentId: "doc-1",
      groupId: detectedGroup.id,
      patch: { type: EntityType.Organization },
    });
    expect(
      engines.grouping.getSnapshot("doc-1").groups.find((g) => g.id === detectedGroup.id)?.type,
    ).toBe(EntityType.Organization);

    // El agregado manual encuentra la MISMA frase en el documento real
    // (página 0, identidad nueva) y se absorbe en el grupo ya reclasificado.
    const result = await orchestrator.addManualEntity("doc-1", {
      value: "Diego Ramos",
      entityType: EntityType.Person,
    });
    expect(result.occurrenceCount).toBeGreaterThan(0);
    expect(result.heldConflictIds).toEqual([]);
    expect(result.groupIds).toEqual([detectedGroup.id]);

    const finalGroup = engines.grouping
      .getSnapshot("doc-1")
      .groups.find((g) => g.id === detectedGroup.id);
    // La rama (b) sola NO habría encontrado este grupo: sigue siendo
    // Organization, no Person (el tipo pedido).
    expect(finalGroup?.type).toBe(EntityType.Organization);
    expect(finalGroup?.members).toHaveLength(2);
  });

  // Caso 45 (§13, ADR-176 §3). Con el `GroupingEngine` y el `RegexEngine`
  // reales: agregar un valor que queda CONTENIDO (ADR-117) dentro de una
  // detección automática del mismo tipo reporta el grupo contenedor -- antes
  // de manualOutcome, ni el criterio por normalizedValue/tipo (ADR-175 §3)
  // ni el de occurrenceId (ADR-176 §3 rama a, sin manualOutcome) lo
  // encontraban, porque una ocurrencia contenida no se registra (ADR-117) y
  // el Orchestrator no tenía forma de reconstruir esa decisión desde afuera.
  it("addManualEntity reports the container group of a contained occurrence", async () => {
    const words = ["Tel:", "11", "4567-8901"];
    let x = 0;
    const ws = words.map((t) => {
      const w = createWord({ text: t, bbox: { x, y: 0, width: t.length * 6, height: 12 } });
      x += t.length * 6 + 4;
      return w;
    });
    const document = createDocument({
      pageCount: 1,
      pages: [createPage({ index: 0, text: words.join(" "), words: ws })],
    });
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    const containerGroup = engines.grouping
      .getSnapshot("doc-1")
      .groups.find((g) => g.type === EntityType.Phone);
    if (!containerGroup) throw new Error("expected the automatically detected Phone group");

    const result = await orchestrator.addManualEntity("doc-1", {
      value: "4567-8901",
      entityType: EntityType.Phone,
    });

    expect(result.occurrenceCount).toBe(1);
    expect(result.heldConflictIds).toEqual([]);
    expect(result.groupIds).toEqual([containerGroup.id]);
    // No creó un grupo Phone paralelo: la contenida no se registró (ADR-117).
    expect(
      engines.grouping.getSnapshot("doc-1").groups.filter((g) => g.type === EntityType.Phone),
    ).toHaveLength(1);
  });

  // Caso 42 (§13, ADR-172 §1, hallazgo N-4 del revisor).
  it("evicting the oldest checkpoint also drops its retained-literals copy", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    let checkpointSeq = 0;
    vi.mocked(engines.grouping.createCheckpoint).mockImplementation(() => `cp-${++checkpointSeq}`);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    // Un literal retenido real, para que la copia que se pierde no esté vacía.
    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    const ids: string[] = [];
    for (let i = 0; i < MAX_EDIT_CHECKPOINTS; i++) {
      ids.push(orchestrator.createEditCheckpoint("doc-1"));
    }
    const byDocument = orchestrator["checkpointedLiteralsByDocument"].get("doc-1");
    expect(byDocument?.size).toBe(MAX_EDIT_CHECKPOINTS);
    expect(byDocument?.has(ids[0]!)).toBe(true);
    expect(byDocument?.get(ids[0]!)).toEqual([
      { value: "Jose Perez", entityType: EntityType.Person },
    ]);

    // El punto MAX_EDIT_CHECKPOINTS + 1: Grouping desaloja `ids[0]`, y el
    // Orchestrator tiene que desalojar su copia de literales bajo el mismo id.
    const oneMore = orchestrator.createEditCheckpoint("doc-1");
    expect(byDocument?.size).toBe(MAX_EDIT_CHECKPOINTS);
    expect(byDocument?.has(ids[0]!)).toBe(false);
    expect(byDocument?.has(oneMore)).toBe(true);
  });
});

describe("PIPELINE_PROGRESS (Orchestrator.md §8, ADR-034 §4)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  interface CapturedProgress {
    readonly documentId: string;
    readonly stage: PipelineStage;
    readonly current: number;
    readonly total: number;
  }

  // ─── Extracting: único punto de emisión, vía DOCUMENT_PARSED ───

  it("Extracting: emits current = total = pageCount on DOCUMENT_PARSED", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    vi.spyOn(engines.pdf, "process").mockImplementation(async (input: { documentId: string }) => {
      bus.emit(EventChannel.Pdf, EngineEvents.DOCUMENT_PARSED, {
        documentId: input.documentId,
        pageCount: 3,
        textlessPages: [],
        sourceKind: "text",
        sourceFormat: "pdf" as const,
      });
      return createPdfEngineOutput({
        document: createDocument({
          pageCount: 3,
          pages: [createPage({ index: 0 }), createPage({ index: 1 }), createPage({ index: 2 })],
        }),
      });
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    const progressSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, progressSpy);

    await orchestrator.importDocument(createImportInput());

    expect(progressSpy).toHaveBeenCalledTimes(1);
    expect(progressSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        stage: PipelineStage.Extracting,
        current: 3,
        total: 3,
      }),
    );
  });

  // ─── OCR: total = textlessPages.length, current por OCR_PAGE_FINISHED ───

  it("OCR: current increments per OCR_PAGE_FINISHED up to total = textlessPages.length", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 2,
        pages: [
          createPage({ index: 0, requiresOCR: true }),
          createPage({ index: 1, requiresOCR: true }),
        ],
      }),
      textlessPages: [0, 1],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      const outputs = [];
      for (const request of requests) {
        bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
          documentId: request.documentId,
          pageIndex: request.pageIndex,
          wordCount: 0,
          confidence: 0.9,
        });
        outputs.push({
          documentId: request.documentId,
          pageIndex: request.pageIndex,
          words: [],
          confidence: 0.9,
          durationMs: 1,
        });
      }
      return outputs;
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    const progressEvents: CapturedProgress[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => progressEvents.push(p));

    await orchestrator.importDocument(createImportInput());

    const ocrEvents = progressEvents.filter((e) => e.stage === PipelineStage.OCRing);
    expect(ocrEvents.map((e) => e.current)).toEqual([1, 2]);
    expect(ocrEvents.every((e) => e.total === 2)).toBe(true);
    expect(ocrEvents.every((e) => e.current <= e.total)).toBe(true);
    expect(ocrEvents.every((e) => e.documentId === "doc-1")).toBe(true);
  });

  /*
   * ADR-145 §1/§2: con la protección de LruCache, este `warn` es
   * inalcanzable por construcción en el camino real del handoff (depósito y
   * consumo ocurren en el mismo turno síncrono, ADR-041 §3) — pero sigue
   * siendo el guard defensivo que evita la peor fuga posible: la página
   * sigue hasta Ready sin palabras, sin texto y sin ningún error visible. Se
   * fuerza inyectando una caché mínima cuyo `get()` siempre devuelve
   * `undefined`, simulando "el depósito no está" sin depender de ningún
   * detalle interno de `LruCache`.
   */
  it("handleOcrPageFinished loguea warn y no revienta si el depósito de palabras no está (ADR-145 §1/§2)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      const outputs = [];
      for (const request of requests) {
        bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
          documentId: request.documentId,
          pageIndex: request.pageIndex,
          wordCount: 3,
          confidence: 0.9,
        });
        outputs.push({
          documentId: request.documentId,
          pageIndex: request.pageIndex,
          words: [],
          confidence: 0.9,
          durationMs: 1,
        });
      }
      return outputs;
    });

    // Caché mínima (ADR-145 §1): `get()` nunca encuentra nada, `set()` no
    // hace nada — fuerza la rama que la protección de LruCache vuelve
    // inalcanzable en el handoff real, sin tocar su implementación.
    const emptyCache: PrefixDeletableCache = {
      get: () => undefined,
      deleteByPrefix: () => undefined,
      set: () => undefined,
      delete: () => undefined,
      clear: () => undefined,
      size: 0,
      bytes: 0,
    };
    const logger = createMockLogger();

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger,
      cache: emptyCache,
      config: createEngineConfig(),
      engines,
    });

    await expect(orchestrator.importDocument(createImportInput())).resolves.not.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      "OCR_PAGE_FINISHED sin ocr-words en cache; se ignora la fusión.",
      expect.objectContaining({ documentId: "doc-1", pageIndex: 0 }),
    );
  });

  // ─── ADR-231: el pool de NER se da de baja al empezar runOcrStage ───

  it("runOcrStage releases idle NER workers before dispatching OCR (ADR-231)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const nerReleaseSpy = vi.spyOn(engines.ner, "releaseIdleWorkers").mockReturnValue(undefined);
    const processSessionSpy = vi.spyOn(engines.ocr, "processSession");

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(nerReleaseSpy).toHaveBeenCalledTimes(1);
    expect(processSessionSpy).toHaveBeenCalled();
    expect(nerReleaseSpy.mock.invocationCallOrder[0]).toBeLessThan(
      processSessionSpy.mock.invocationCallOrder[0] ?? Number.NEGATIVE_INFINITY,
    );
  });

  it("a document without OCR pages does not release the NER pool (ADR-231)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: false })],
      }),
      textlessPages: [],
      ocrRegions: [],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const nerReleaseSpy = vi.spyOn(engines.ner, "releaseIdleWorkers").mockReturnValue(undefined);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(nerReleaseSpy).not.toHaveBeenCalled();
  });

  it("reanalyze through OCR releases idle NER workers before its OCR stage (ADR-231)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    const nerReleaseSpy = vi.spyOn(engines.ner, "releaseIdleWorkers").mockReturnValue(undefined);
    const processSessionSpy = vi.spyOn(engines.ocr, "processSession");
    processSessionSpy.mockClear();

    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

    expect(processSessionSpy).toHaveBeenCalledTimes(1);
    expect(nerReleaseSpy).toHaveBeenCalledTimes(1);
    expect(nerReleaseSpy.mock.invocationCallOrder[0]).toBeLessThan(
      processSessionSpy.mock.invocationCallOrder[0] ?? Number.NEGATIVE_INFINITY,
    );
  });

  // ─── ADR-157: el pool de OCR se da de baja al terminar runOcrStage ───

  it("ADR-157: releases the OCR pool's idle workers after a successful OCR stage", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) =>
      requests.map((request) => ({
        documentId: request.documentId,
        pageIndex: request.pageIndex,
        words: [],
        confidence: 0.9,
        durationMs: 1,
      })),
    );
    const releaseSpy = vi.spyOn(engines.ocr, "releaseIdleWorkers");

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    // El finally de runOcrStage corre una vez que processSession resolvió —
    // el camino feliz, donde el pool está ocioso para cuando esto se llama.
    expect(releaseSpy).toHaveBeenCalledTimes(1);
  });

  it("ADR-157 §1ter: cancelling mid-OCR still reaches PIPELINE_CANCELLED — the finally doesn't break cancellation (not an assertion that the pool was actually freed)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });

    // Mismo patrón que "case 22" (cancelación durante reanalyze, más abajo
    // en este archivo): `orchestrator.cancel()` es lo único que fija
    // stage=Cancelled y emite PIPELINE_CANCELLED — sin llamarlo, el reject
    // de abajo no reproduciría una cancelación real, solo un fallo. Tras
    // cancelar, se rechaza con CancelledError, tal como lo haría un job en
    // vuelo cuyo signal abortó. No se afirma que releaseIdleWorkers() haya
    // liberado nada — con un job todavía en vuelo, su propia guarda
    // (WorkerPool, ADR-080) lo vuelve un no-op por diseño (ADR-157 §1ter);
    // eso ya lo cubren los tests de WorkerPool y de OcrEngine.releaseIdleWorkers.
    // Lo que este test verifica es que el `finally` de runOcrStage no rompe
    // el camino de cancelación existente.
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async () => {
      await orchestrator.cancel("doc-1");
      throw new CancelledError("doc-1");
    });
    const releaseSpy = vi.spyOn(engines.ocr, "releaseIdleWorkers");

    const cancelledSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, cancelledSpy);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await expect(orchestrator.importDocument(createImportInput())).resolves.not.toThrow();

    // Nada se rompe: el pipeline llega a su estado terminal de siempre para
    // una cancelación en vuelo, sin una excepción sin manejar.
    expect(cancelledSpy).toHaveBeenCalledWith(expect.objectContaining({ documentId: "doc-1" }));
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
    // El finally sigue corriendo (se llama), sin importar si adentro terminó
    // siendo un no-op.
    expect(releaseSpy).toHaveBeenCalledTimes(1);
  });

  // ─── ADR-167: runDetectionStage ya NO da de baja el pool de NER ───
  // Reemplaza los tres tests de ADR-166 (Orchestrator.md §13 caso 37): el
  // pool de NER se libera solo, por su propio temporizador
  // (`nerIdleDisposeMs`, vive en `WorkerPool`) — el Orchestrator no hace
  // nada con él al cerrar la detección, a diferencia de OCR (ADR-157, que no
  // cambia). El discriminante es un `NerEngine` con un `WorkerPool` real
  // detrás (workerFactory de un `FakeWorker`) para poder observar si su
  // worker sigue vivo después de la etapa.

  it("ADR-167 caso 37: runDetectionStage no da de baja el pool de NER — el worker falso sigue vivo", async () => {
    const bus = createRealBus();
    const worker = createFakeWorker();
    const nerPool = new WorkerPool({
      poolKey: "ner",
      jobType: "ner-page",
      size: 1,
      maxQueue: 10,
      maxRetries: 0,
      baseRetryDelayMs: 1,
      maxRetryDelayMs: 1,
      bus,
      logger: createMockLogger(),
      workerFactory: () => worker,
      // Sin idleDisposeMs: nada de temporizador propio en este test — lo
      // único que se afirma es que el Orchestrator no llama a una baja
      // explícita (ver el test de WorkerPool.onWorkersReleased para el
      // camino del temporizador).
    });
    const engines = createMockEnginesWithNerPool(nerPool);
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, text: "Juan", words: [createWord({ text: "Juan" })] })],
      }),
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    // `wireHappyPathSpies` mockea `engines.ner.processPages` (no toca ningún
    // pool): acá hace falta la implementación REAL para que el despacho
    // llegue al `WorkerPool` y cree el worker falso.
    vi.spyOn(engines.ner, "processPages").mockRestore();
    await engines.ner.init({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      abortSignal: new AbortController().signal,
      config: createEngineConfig(),
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    const importPromise = orchestrator.importDocument(createImportInput());
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
    worker.emitMessage({ type: "COMPLETED", jobId, result: { spans: [] } });
    await importPromise;

    // El worker falso llegó a despacharse de verdad (el dispatch cruzó al
    // pool real) y, a diferencia de ADR-166, nadie lo terminó al cerrar la
    // detección.
    expect(worker.postMessage).toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  // ─── ADR-065 §2: total = textlessPages.length + ocrRegions.length ───

  it("OCR: total counts textlessPages.length + ocrRegions.length (ADR-065 §2)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const region = { pageIndex: 1, bbox: { x: 100, y: 50, width: 200, height: 300 } };
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 2,
        pages: [
          createPage({ index: 0, requiresOCR: true }),
          createPage({ index: 1, requiresOCR: false }),
        ],
      }),
      textlessPages: [0],
      ocrRegions: [region],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      const outputs = [];
      for (const request of requests) {
        bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
          documentId: request.documentId,
          pageIndex: request.pageIndex,
          wordCount: 0,
          confidence: 0.9,
        });
        outputs.push({
          documentId: request.documentId,
          pageIndex: request.pageIndex,
          words: [],
          confidence: 0.9,
          durationMs: 1,
        });
      }
      return outputs;
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    const progressEvents: CapturedProgress[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => progressEvents.push(p));

    await orchestrator.importDocument(createImportInput());

    const ocrEvents = progressEvents.filter((e) => e.stage === PipelineStage.OCRing);
    // Una página textless (0) + una región (1) => total 2, sin importar que
    // pertenezcan a conjuntos distintos y disjuntos (ADR-065 §4).
    expect(ocrEvents.map((e) => e.current)).toEqual([1, 2]);
    expect(ocrEvents.every((e) => e.total === 2)).toBe(true);
  });

  // ─── Detección con NER activo: total = pageCount, current por NER_PAGE_FINISHED ───

  it("Detecting (NER enabled): current increments per NER_PAGE_FINISHED up to total = pageCount", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 2,
        pages: [createPage({ index: 0 }), createPage({ index: 1 })],
      }),
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    vi.spyOn(engines.ner, "processPages").mockImplementation(async (inputs) => {
      for (const input of inputs) {
        bus.emit(EventChannel.Ner, EngineEvents.NER_PAGE_FINISHED, {
          documentId: input.documentId,
          pageIndex: input.pageIndex,
          occurrenceCount: 0,
        });
      }
      bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
        documentId: pdfOutput.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
      await engines.grouping.finishSession(pdfOutput.document.id);
      return inputs.map((input) => ({
        documentId: input.documentId,
        pageIndex: input.pageIndex,
        occurrences: [],
        durationMs: 1,
      }));
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    const progressEvents: CapturedProgress[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => progressEvents.push(p));

    await orchestrator.importDocument(createImportInput());

    const detectingEvents = progressEvents.filter((e) => e.stage === PipelineStage.Detecting);
    expect(detectingEvents.map((e) => e.current)).toEqual([1, 2]);
    expect(detectingEvents.every((e) => e.total === 2)).toBe(true);
    expect(detectingEvents.every((e) => e.current <= e.total)).toBe(true);
  });

  // ─── current nunca supera total, incluso si se recibieran más eventos que páginas ───

  it("current never exceeds total even with more finish events than pages tracked", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 1,
        pages: [createPage({ index: 0, requiresOCR: true })],
      }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      // Emite OCR_PAGE_FINISHED dos veces para la misma (única) página
      // tracked, simulando una entrega duplicada del bus.
      for (let i = 0; i < 2; i += 1) {
        bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
          documentId: requests[0]?.documentId ?? "",
          pageIndex: 0,
          wordCount: 0,
          confidence: 0.9,
        });
      }
      return requests.map((request) => ({
        documentId: request.documentId,
        pageIndex: request.pageIndex,
        words: [],
        confidence: 0.9,
        durationMs: 1,
      }));
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    const progressEvents: CapturedProgress[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => progressEvents.push(p));

    await orchestrator.importDocument(createImportInput());

    const ocrEvents = progressEvents.filter((e) => e.stage === PipelineStage.OCRing);
    expect(ocrEvents.map((e) => e.current)).toEqual([1, 1]);
    expect(ocrEvents.every((e) => e.current <= e.total)).toBe(true);
  });
});

describe("LruCache", () => {
  it("get/set/delete/clear basic contract", () => {
    const cache = new LruCache({ maxItems: 2, maxBytes: 1000 });

    expect(cache.get("missing")).toBeUndefined();

    cache.set("a", 1, 10);
    cache.set("b", 2, 10);
    expect(cache.size).toBe(2);
    expect(cache.bytes).toBe(20);
    expect(cache.get("a")).toBe(1);

    cache.delete("missing"); // no-op, no lanza
    cache.delete("a");
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(10);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.bytes).toBe(0);
  });

  it("evicts the oldest entry when maxItems is exceeded", () => {
    const cache = new LruCache({ maxItems: 2, maxBytes: 1_000_000 });

    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3); // evicts "a" (LRU)

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  it("evicts entries when maxBytes is exceeded", () => {
    const cache = new LruCache({ maxItems: 100, maxBytes: 15 });

    cache.set("a", "x", 10);
    cache.set("b", "y", 10); // total 20 > 15 -> evicts "a"

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe("y");
  });

  it("get() touches an entry, protecting it from eviction (LRU order)", () => {
    const cache = new LruCache({ maxItems: 2, maxBytes: 1_000_000 });

    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a"); // "a" pasa a ser el más reciente
    cache.set("c", 3); // evicts "b" (ahora el LRU real)

    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
  });

  // ADR-145 §1: nunca expulsa la entrada que acaba de insertarse.
  describe("nunca expulsa la entrada recién insertada (ADR-145 §1)", () => {
    it("una única entrada que excede maxBytes por sí sola se conserva igual", () => {
      const cache = new LruCache({ maxItems: 100, maxBytes: 10 });

      cache.set("huge", "palabras-de-la-pagina", 1000);

      expect(cache.get("huge")).toBe("palabras-de-la-pagina");
      expect(cache.size).toBe(1);
      // La caché queda por encima de su presupuesto por esta única entrada
      // — el exceso acotado que el ADR prefiere sobre perder la entrada.
      expect(cache.bytes).toBe(1000);
    });

    it("expulsa todo lo demás antes de tocar la entrada recién insertada", () => {
      const cache = new LruCache({ maxItems: 100, maxBytes: 100 });

      cache.set("a", "vieja-1", 30);
      cache.set("b", "vieja-2", 30);
      cache.set("huge", "pagina-densa", 500); // sola ya excede maxBytes

      expect(cache.get("a")).toBeUndefined();
      expect(cache.get("b")).toBeUndefined();
      expect(cache.get("huge")).toBe("pagina-densa");
      expect(cache.size).toBe(1);
    });

    it("una entrada que SÍ entra en el presupuesto sigue expulsando la más vieja como siempre", () => {
      // No regresión: la protección solo aplica cuando expulsar la más
      // vieja no alcanzaría — con maxItems=1 y una entrada nueva que entra
      // sola en el presupuesto, la vieja se expulsa igual.
      const cache = new LruCache({ maxItems: 1, maxBytes: 1_000_000 });

      cache.set("a", 1);
      cache.set("b", 2);

      expect(cache.get("a")).toBeUndefined();
      expect(cache.get("b")).toBe(2);
      expect(cache.size).toBe(1);
    });
  });

  // ADR-145 §3: bytes finito y no negativo, o error tipado — nunca
  // normalizado en silencio a 0 (el bug que dejaba el límite sin efecto).
  describe("valida bytes en set() (ADR-145 §3)", () => {
    it.each([-1, NaN, Infinity, -Infinity])("rechaza bytes=%p con InvalidInputError", (bytes) => {
      const cache = new LruCache();
      expect(() => cache.set("k", "v", bytes)).toThrow(InvalidInputError);
      expect(cache.size).toBe(0);
    });

    it("bytes ausente sigue siendo válido y cuenta como 0 (sin cambio de contrato)", () => {
      const cache = new LruCache();
      expect(() => cache.set("k", "v")).not.toThrow();
      expect(cache.bytes).toBe(0);
    });

    it("bytes=0 explícito es válido", () => {
      const cache = new LruCache();
      expect(() => cache.set("k", "v", 0)).not.toThrow();
      expect(cache.bytes).toBe(0);
    });
  });
});

describe("Orchestrator — disposed guard", () => {
  it("methods reject with OrchestratorDisposedError after dispose()", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.dispose();

    await expect(orchestrator.importDocument(createImportInput())).rejects.toThrow(
      OrchestratorDisposedError,
    );
    await expect(orchestrator.retryWithPassword("doc-1", "x")).rejects.toThrow(
      OrchestratorDisposedError,
    );
  });
});

describe("Precalentado de la página 1 al llegar a Ready (ADR-151)", () => {
  it("renderiza la página 1, lado original, en preview, en el mismo turno en que se alcanza Ready", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    // Único render en el happy path (wireHappyPathSpies deja getSnapshot con
    // groups: [] por default, así que el seed anonimizado de ADR-044 no
    // dispara ninguno): es el precalentado, no un side-effect de otra cosa.
    expect(engines.render.renderPage).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        pageIndex: 0,
        kind: "original",
        mode: "preview",
      }),
      expect.anything(),
    );
    // Sin `scale`: cae al previewScale default (ADR-151 §1).
    const call = (engines.render.renderPage as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => (c[0] as { kind: string }).kind === "original",
    );
    expect((call?.[0] as { scale?: number }).scale).toBeUndefined();
  });

  it("no precalienta un documento que terminó Cancelled (ADR-151 §1: solo Ready/Done)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    // Fuerza el camino de reanalyze-cancelado (handleGroupingFinished retorna
    // antes de Ready cuando cancelRequested ya está seteado) simulando la
    // cancelación de un reanalyze en curso.
    vi.spyOn(engines.ner, "processPages").mockImplementation(async (inputs) => {
      bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
        documentId: "doc-1",
        occurrenceCount: 0,
        durationMs: 1,
      });
      await orchestrator.cancel("doc-1");
      await engines.grouping.finishSession("doc-1");
      return inputs.map((input) => ({
        documentId: input.documentId,
        pageIndex: input.pageIndex,
        occurrences: [],
        durationMs: 1,
      }));
    });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
    expect(engines.render.renderPage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "original", mode: "preview" }),
      expect.anything(),
    );
  });

  it("un fallo del precalentado no escala a PIPELINE_FAILED (best-effort, ADR-151 §1)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    vi.spyOn(engines.render, "renderPage").mockImplementation((input) => {
      if (input.kind === "original" && input.mode === "preview") {
        return Promise.reject(new Error("precalentado explotó"));
      }
      return Promise.resolve(
        createRenderPageOutput({
          documentId: input.documentId,
          pageIndex: input.pageIndex,
          kind: input.kind,
        }),
      );
    });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    // El catch de prewarmFirstPagePreview es fire-and-forget: da un tick para
    // que corra antes de afirmar que no escaló a nada.
    await Promise.resolve();

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(failedSpy).not.toHaveBeenCalled();
  });

  it("first page is prewarmed only on the first Ready of a document", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    function prewarmCallCount(): number {
      return (engines.render.renderPage as ReturnType<typeof vi.fn>).mock.calls.filter((c) => {
        const input = c[0] as { readonly kind: string; readonly mode: string };
        return input.kind === "original" && input.mode === "preview";
      }).length;
    }

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(prewarmCallCount()).toBe(1); // el primer Ready SÍ precalienta.

    // Un segundo `Ready` del mismo documento — agregado manual, ADR-085 —
    // no vuelve a llamar a `renderPage` para el precalentado (ADR-189 §3).
    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(prewarmCallCount()).toBe(1); // sigue en 1, no en 2.
  });
});

describe("Orchestrator — export failure propagation", () => {
  it("EXPORT_FAILED from the engine is not repeated and does not fail the pipeline", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    const failure = {
      code: EngineErrorCode.EXPORT_FAILED,
      engineId: EngineId.Export,
      message: "export explotó",
      retryable: false,
      details: {},
    };
    vi.mocked(engines.export.export).mockImplementation(async (input: { documentId: string }) => {
      bus.emit(EventChannel.Export, EngineEvents.EXPORT_FAILED, {
        documentId: input.documentId,
        error: failure,
      });
      throw new Error("export failed");
    });

    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);
    const exportFailedSpy = vi.fn();
    bus.on(EventChannel.Export, EngineEvents.EXPORT_FAILED, exportFailedSpy);

    const options = {
      imageFormat: "jpeg" as const,
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false as const,
      includeMarkerLegend: false,
      filename: "out.pdf",
      output: "pdf-image" as const,
      pdfA: false,
    };
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });

    await vi.waitFor(() => expect(exportFailedSpy).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(exportFailedSpy).toHaveBeenCalledTimes(1);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(failedSpy).not.toHaveBeenCalled();
  });
});

describe("makeRenderPageProvider.renderFull — lineWords (ADR-058 §5 / Orchestrator.md v1.7.1)", () => {
  it("renderFull omits lineWords when every token of the page fits", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const document = createDocument({ pages: [createPage({ index: 0, words: [] })] });
    wireHappyPathSpies(engines, bus, { pdfOutput: createPdfEngineOutput({ document }) });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    const options = {
      imageFormat: "jpeg" as const,
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false as const,
      includeMarkerLegend: false,
      filename: "out.pdf",
      output: "pdf-image" as const,
      pdfA: false,
    };
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });

    await vi.waitFor(() => {
      expect(engines.export.export).toHaveBeenCalled();
    });
    const exportCall = (engines.export.export as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      renderPageProvider: {
        renderFull(
          pageIndex: number,
          replacements: ReadonlyArray<unknown>,
          abortSignal: AbortSignal,
        ): Promise<unknown>;
      };
    };
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

    // bbox generoso: "[DNI 01]" (8 caracteres) entra sin problema
    // (estimateTokenWidth no desborda, ADR-057 §5) -- mismo caso "fits" que
    // el test de `selectLineWords` de abajo.
    const fittingReplacement = createReplacement({
      bbox: { x: 0, y: 0, width: 200, height: 12 },
      replacementValue: "[DNI 01]",
    });

    await exportCall.renderPageProvider.renderFull(
      0,
      [fittingReplacement],
      new AbortController().signal,
    );

    expect(engines.render.renderPage).toHaveBeenCalledTimes(1);
    const fullInput = (engines.render.renderPage as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as {
      readonly mode: string;
      readonly lineWords: ReadonlyArray<unknown> | undefined;
    };
    expect(fullInput.mode).toBe("full");
    expect(fullInput.lineWords).toBeUndefined();
  });
});

// ─── selectLineWords: selección host-side de las palabras de línea (ADR-058 §5) ───
//
// PR 4 del Hito 10.5 (`docs/roadmap/MVP.md` §4): función pura y aislada.
// Cableada a `renderMediatedPreview`/`makeRenderPageProvider.renderFull` en
// `orchestrator.ts` desde el PR 4b (Hito 10.5) -- ver los tests de arriba y
// los de `contract.test.ts` para la cobertura de ese cableado; los de acá
// prueban la función en aislamiento.
describe("selectLineWords — selección host-side de las palabras de línea (ADR-058 §5)", () => {
  it("line-word selection is pure: same input, same output, no retained state", () => {
    const replacement = createReplacement({
      bbox: { x: 0, y: 100, width: 20, height: 12 },
      replacementValue: "[PRS-01]",
    });
    const pageWords = [
      createWord({ text: "Ana", bbox: { x: 0, y: 100, width: 20, height: 12 } }),
      createWord({ text: "vive", bbox: { x: 30, y: 100, width: 25, height: 12 } }),
      createWord({ text: "aquí", bbox: { x: 60, y: 100, width: 25, height: 12 } }),
    ];
    const replacements = [replacement];

    const first = selectLineWords(pageWords, replacements);
    const second = selectLineWords(pageWords, replacements);
    expect(second).toEqual(first);
    expect(first).toEqual([pageWords[1], pageWords[2]]);

    // Una llamada intermedia con datos completamente distintos no puede
    // contaminar una llamada posterior con los datos originales: sin estado
    // retenido entre invocaciones (mismo criterio que los tests de
    // `fuseOcrPage`, ADR-041).
    const otherPageWords = [
      createWord({ text: "otro", bbox: { x: 0, y: 900, width: 100, height: 12 } }),
    ];
    const otherReplacements = [
      createReplacement({ bbox: { x: 0, y: 900, width: 5, height: 12 }, replacementValue: "X" }),
    ];
    selectLineWords(otherPageWords, otherReplacements);

    const third = selectLineWords(pageWords, replacements);
    expect(third).toEqual(first);
  });

  it("groups by vertical band and returns only words to the right of the replacement", () => {
    const replacement = createReplacement({
      bbox: { x: 50, y: 100, width: 20, height: 12 },
      replacementValue: "[PRS-01]",
    });
    const leftWord = createWord({
      text: "izquierda",
      bbox: { x: 0, y: 100, width: 40, height: 12 },
    });
    const rightWord1 = createWord({
      text: "derecha1",
      bbox: { x: 70, y: 100, width: 30, height: 12 },
    });
    const rightWord2 = createWord({
      text: "derecha2",
      bbox: { x: 105, y: 100, width: 30, height: 12 },
    });
    // Otra línea (banda vertical distinta), aunque esté a la derecha en X.
    const otherLineWord = createWord({
      text: "otralinea",
      bbox: { x: 70, y: 300, width: 30, height: 12 },
    });

    const result = selectLineWords(
      [leftWord, rightWord1, otherLineWord, rightWord2],
      [replacement],
    );

    expect(result).toEqual([rightWord1, rightWord2]);
  });

  it("page where every token fits omits lineWords from the payload", () => {
    const replacement = createReplacement({
      // bbox generoso: el token de 8 caracteres entra sin problema.
      bbox: { x: 0, y: 0, width: 200, height: 12 },
      replacementValue: "[DNI 01]",
    });
    const neighbor = createWord({ bbox: { x: 210, y: 0, width: 20, height: 12 } });

    const result = selectLineWords([neighbor], [replacement]);

    expect(result).toBeUndefined();
  });

  it("redact replacements never trigger lineWords attachment (ADR-058, Contexto §1: redact es inmune)", () => {
    const replacement = createReplacement({
      mode: ReplacementMode.Redact,
      // bbox minúsculo + valor larguísimo: cualquier modo con texto
      // desbordaría, pero redact nunca dibuja texto (kernel.ts, fill opaco).
      bbox: { x: 0, y: 0, width: 5, height: 12 },
      replacementValue: "[UNA-CADENA-MUY-LARGA-QUE-JAMAS-ENTRARIA-EN-5PX]",
    });
    const neighbor = createWord({ bbox: { x: 10, y: 0, width: 20, height: 12 } });

    expect(selectLineWords([neighbor], [replacement])).toBeUndefined();
  });

  // ─── ADR-074 §8 (Hito 10.9, PR 10): por fragmento, no por la envolvente ───

  it("selectLineWords with single-rect replacements returns exactly what it returned before", () => {
    const bbox = { x: 50, y: 100, width: 20, height: 12 };
    const neighbor = createWord({ bbox: { x: 70, y: 100, width: 30, height: 12 } });
    const withoutFragments = createReplacement({ bbox, replacementValue: "[PRS-01]" });
    const withRedundantFragment = createReplacement({
      bbox,
      replacementValue: "[PRS-01]",
      fragments: [bbox],
    });

    expect(selectLineWords([neighbor], [withRedundantFragment])).toEqual(
      selectLineWords([neighbor], [withoutFragments]),
    );
  });

  it("selectLineWords picks the neighbours of the fragment's line, not the envelope's", () => {
    // Entidad partida en dos líneas: fragmento angosto al final del primer
    // renglón, fragmento más ancho al principio del segundo (mismo patrón
    // que el caso real de ADR-074, Contexto §1). La envolvente que las
    // contiene a las dos (514 pt) es tan ancha que el token de 22
    // caracteres jamás la desborda — es exactamente el bug que ADR-074 §8
    // describe: "el ancho de 557 pt hace que nada parezca desbordar".
    const fragmentLine1 = { x: 500, y: 100, width: 24, height: 12 };
    const fragmentLine2 = { x: 10, y: 114, width: 90, height: 12 };
    const envelope = { x: 10, y: 100, width: 514, height: 26 };
    const replacement = createReplacement({
      bbox: envelope,
      replacementValue: "[PERSONA MUY LARGA 01]", // 22 caracteres
      fragments: [fragmentLine1, fragmentLine2],
    });

    const neighborLine1 = createWord({
      text: "vecina1",
      bbox: { x: 530, y: 100, width: 20, height: 12 }, // a la derecha de fragmentLine1
    });
    const neighborLine2 = createWord({
      text: "vecina2",
      bbox: { x: 105, y: 114, width: 20, height: 12 }, // a la derecha de fragmentLine2
    });
    // En el hueco vertical ENTRE las dos líneas (no comparte banda con
    // ningún fragmento) pero SÍ con la envolvente, que cubre las dos bandas
    // de punta a punta. Solo aparecería en el resultado si el criterio
    // siguiera comparando contra `replacement.bbox` en vez de contra cada
    // fragmento — la diferencia observable entre los dos caminos.
    const gapDistractor = createWord({
      text: "hueco",
      bbox: { x: 600, y: 113, width: 20, height: 0.5 },
    });

    const result = selectLineWords([gapDistractor, neighborLine1, neighborLine2], [replacement]);

    expect(result).toEqual([neighborLine1, neighborLine2]);
  });

  // ─── findText (ADR-061 §8 errata, §10 bloque "PR 3d") ───

  it("findText returns the same matches as regex.searchText over the retained document, including OCR pages", async () => {
    const document = createDocument({
      pageCount: 2,
      pages: [
        createPage({
          index: 0,
          text: "Jose Perez",
          words: [
            createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
            createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
          ],
        }),
        createPage({
          index: 1,
          text: "Ana Gomez",
          words: [
            createWord({
              text: "Ana",
              bbox: { x: 0, y: 0, width: 25, height: 12 },
              pageIndex: 1,
              source: "ocr",
            }),
            createWord({
              text: "Gomez",
              bbox: { x: 30, y: 0, width: 40, height: 12 },
              pageIndex: 1,
              source: "ocr",
            }),
          ],
        }),
      ],
    });
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    for (const query of ["Jose Perez", "Ana Gomez"]) {
      expect(orchestrator.findText("doc-1", query)).toEqual(
        engines.regex.searchText({ document, query }),
      );
    }
  });

  it("findText on an unknown documentId throws InvalidInputError, same as getPageWords/getPageSize", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    expect(() => orchestrator.findText("doc-unknown", "cualquier cosa")).toThrow(InvalidInputError);
  });
});

// ─── 1.1, frente F4: detection, tipos del documento y archivo de formatos ───

const JOSE_PEREZ_DOCUMENT = createDocument({
  pageCount: 1,
  pages: [
    createPage({
      index: 0,
      text: "Jose Perez y Ana Gomez",
      requiresOCR: true,
      words: [
        createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
        createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
        createWord({ text: "y", bbox: { x: 75, y: 0, width: 10, height: 12 } }),
        createWord({ text: "Ana", bbox: { x: 90, y: 0, width: 25, height: 12 } }),
        createWord({ text: "Gomez", bbox: { x: 120, y: 0, width: 40, height: 12 } }),
      ],
    }),
  ],
});

const DNI_DOCUMENT = createDocument({
  pageCount: 1,
  pages: [
    createPage({
      index: 0,
      text: "34567891",
      requiresOCR: true,
      words: [createWord({ text: "34567891", bbox: { x: 0, y: 0, width: 60, height: 12 } })],
    }),
  ],
});

function createValidFormat(
  entityType: UserEntityTypeId,
  name = "Numero de afiliado",
): FormatDefinition {
  return {
    id: "fmt:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name,
    entityType,
    variants: [
      [
        { kind: "chars", charClass: "digit", min: 3, max: 3 },
        { kind: "separator", chars: ["-"], optional: false },
        { kind: "chars", charClass: "digit", min: 4, max: 4 },
      ],
    ],
    enabled: true,
  };
}

describe("Orchestrator — 1.1 F4 (tipos propios y archivo de formatos)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Caso 47 (ADR-223 §2).
  it("createCore merges the default detection config and drops invalid user types", async () => {
    const valid = createUserTypeDefinition("Historia clínica", 1);
    const repeated = createUserTypeDefinition("historia clinica", 2);
    const blank = createUserTypeDefinition("   ", 3);

    // El reparto: lo que recibe un motor por ctx.config.
    const seen: Array<EngineContext["config"]["detection"]> = [];
    vi.spyOn(GroupingEngine.prototype, "init").mockImplementation((ctx) => {
      seen.push(ctx.config.detection);
      return Promise.resolve();
    });
    const withoutOverride = await createCore();
    await withoutOverride.dispose();
    const withTypes = await createCore({ detection: { userTypes: [valid, repeated, blank] } });
    await withTypes.dispose();
    expect(seen[0]).toEqual(DEFAULT_DETECTION_CONFIG);
    expect(seen[1]?.country).toBe("AR");
    expect(seen[1]?.userTypes).toEqual([valid]);

    // El `warn`: lleva el id y el código, nunca el nombre.
    const logger = createMockLogger();
    const config = createEngineConfig({
      detection: { ...DEFAULT_DETECTION_CONFIG, userTypes: [valid, repeated, blank] },
    });
    const sanitized = sanitizeDetectionConfig(config, logger);
    expect(sanitized.detection.userTypes).toEqual([valid]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: repeated.id, code: "label_taken" }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: blank.id, code: "name_empty" }),
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls).toLowerCase()).not.toContain(
      "historia",
    );
    // Sin nada que descartar, es la misma config.
    const clean = createEngineConfig();
    expect(sanitizeDetectionConfig(clean, logger)).toBe(clean);

    // Un `reanalyze` no la cambia: la config efectiva la conserva tal cual.
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus, {
      pdfOutput: createPdfEngineOutput({ document: JOSE_PEREZ_DOCUMENT, textlessPages: [0] }),
    });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: sanitized,
      engines,
    });
    await orchestrator.importDocument(createImportInput());
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    const reanalyzeCtx = vi.mocked(engines.regex.process).mock.calls.at(-1)?.[1];
    expect(reanalyzeCtx?.config.detection).toEqual(sanitized.detection);
  });

  // Caso 48 (ADR-219 §5).
  it("document types delegate to grouping", async () => {
    const { orchestrator, engines } =
      await makeOrchestratorWithRealDetection(createPdfEngineOutput());
    await orchestrator.importDocument(createImportInput());
    const defineSpy = vi.spyOn(engines.grouping, "defineSessionType");
    const getSpy = vi.spyOn(engines.grouping, "getSessionTypes");
    const afiliado = createUserTypeDefinition("Afiliado", 1);

    orchestrator.defineDocumentEntityType("doc-1", afiliado);
    expect(defineSpy).toHaveBeenCalledWith("doc-1", afiliado);
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([afiliado]);
    expect(getSpy).toHaveBeenCalledWith("doc-1");

    // Sin sesión: el primero lanza el error del motor, el segundo devuelve [].
    expect(() =>
      orchestrator.defineDocumentEntityType("doc-sin-sesion", createUserTypeDefinition("Otro", 2)),
    ).toThrow(InvalidInputError);
    expect(orchestrator.getDocumentEntityTypes("doc-sin-sesion")).toEqual([]);

    // `closeDocument` los descarta.
    await orchestrator.closeDocument("doc-1");
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([]);
  });

  // Caso 53 (ADR-225 §3 y §4).
  it("updating and removing a document type delegate to grouping and guard the stage", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());
    const afiliado = createUserTypeDefinition("Afiliado", 1);

    // update: delega y el re-render sale de ENTITY_GROUP_UPDATED (caso 27).
    vi.mocked(engines.grouping.updateSessionType).mockImplementation((documentId) => {
      bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
        documentId,
        group: createEntityGroup({
          id: "group-afiliado",
          type: afiliado.id,
          members: [
            {
              occurrenceId: "occ-1",
              value: "123",
              pageIndex: 0,
              bbox: { x: 0, y: 0, width: 1, height: 1 },
              source: DetectionSource.Manual,
            },
          ],
        }),
        changes: ["replacementValue"],
      });
      return Promise.resolve();
    });
    vi.mocked(engines.render.renderPage).mockClear();
    await orchestrator.updateDocumentEntityType("doc-1", afiliado);
    expect(engines.grouping.updateSessionType).toHaveBeenCalledWith("doc-1", afiliado);
    await vi.waitFor(() =>
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({ pageIndex: 0, kind: "anonymized", mode: "preview" }),
        expect.anything(),
      ),
    );

    // remove: delega.
    await orchestrator.removeDocumentEntityType("doc-1", afiliado.id);
    expect(engines.grouping.removeSessionType).toHaveBeenCalledWith("doc-1", afiliado.id);

    // Sin sesión (documento desconocido): InvalidInputError sin llamar al motor.
    vi.mocked(engines.grouping.updateSessionType).mockClear();
    vi.mocked(engines.grouping.removeSessionType).mockClear();
    await expect(orchestrator.updateDocumentEntityType("doc-x", afiliado)).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    await expect(
      orchestrator.removeDocumentEntityType("doc-x", afiliado.id),
    ).rejects.toBeInstanceOf(InvalidInputError);
    expect(engines.grouping.updateSessionType).not.toHaveBeenCalled();
    expect(engines.grouping.removeSessionType).not.toHaveBeenCalled();

    // Con una pasada de detección en curso: lo mismo, sin llamar al motor.
    const gate = createDeferred<void>();
    await orchestrator.closeDocument("doc-1");
    vi.spyOn(engines.regex, "process").mockImplementation(async (input) => {
      await gate.promise;
      bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: input.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
      return { documentId: input.document.id, occurrenceCount: 0, durationMs: 1 };
    });
    const importing = orchestrator.importDocument(createImportInput());
    await vi.waitFor(() =>
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Detecting),
    );
    await expect(orchestrator.updateDocumentEntityType("doc-1", afiliado)).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    await expect(
      orchestrator.removeDocumentEntityType("doc-1", afiliado.id),
    ).rejects.toBeInstanceOf(InvalidInputError);
    expect(engines.grouping.updateSessionType).not.toHaveBeenCalled();
    expect(engines.grouping.removeSessionType).not.toHaveBeenCalled();
    gate.resolve();
    await importing;
  });

  // Caso 53: un reanalyze posterior no vuelve a emitir los valores del tipo borrado.
  it("removing a document type drops its retained manual literals", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus, {
      pdfOutput: createPdfEngineOutput({ document: JOSE_PEREZ_DOCUMENT, textlessPages: [0] }),
    });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());
    const afiliado = createUserTypeDefinition("Afiliado", 1);
    vi.mocked(engines.grouping.getSessionTypes).mockReturnValue([afiliado]);

    await orchestrator.addManualEntity("doc-1", { value: "Ana Gomez", entityType: afiliado.id });
    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    await orchestrator.removeDocumentEntityType("doc-1", afiliado.id);
    vi.mocked(engines.grouping.getSessionTypes).mockReturnValue([]);

    vi.mocked(engines.regex.findLiteral).mockClear();
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

    // Solo el literal del tipo base se vuelve a buscar.
    expect(vi.mocked(engines.regex.findLiteral).mock.calls.map(([input]) => input.value)).toEqual([
      "Jose Perez",
    ]);
  });

  // Caso 53 (ADR-225 §4; Grouping_Engine.md caso 90): con los motores reales.
  it("removing a document type resolves its held manual conflict and drops its literal", async () => {
    const { bus, orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document: DNI_DOCUMENT, textlessPages: [0] }),
    );
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    const afiliado = createUserTypeDefinition("Afiliado", 1);
    orchestrator.defineDocumentEntityType("doc-1", afiliado);

    // El mismo valor que Regex ya detectó como DNI, agregado como «Afiliado»:
    // pierde la superposición y queda retenido en un choque (ADR-174).
    const added = await orchestrator.addManualEntity("doc-1", {
      value: "34567891",
      entityType: afiliado.id,
    });
    expect(added.heldConflictIds).toHaveLength(1);
    const dniGroupBefore = engines.grouping
      .getSnapshot("doc-1")
      .groups.find((group) => group.type === EntityType.DNI);
    expect(dniGroupBefore).toBeDefined();

    const resolved: string[] = [];
    bus.on(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, (payload) => {
      resolved.push(payload.conflictId);
    });
    await orchestrator.removeDocumentEntityType("doc-1", afiliado.id);

    expect(resolved).toEqual(added.heldConflictIds);
    const snapshot = engines.grouping.getSnapshot("doc-1");
    expect(snapshot.conflicts.every((conflict) => conflict.resolved)).toBe(true);
    // Queda lo detectado, como estaba.
    expect(snapshot.groups.find((group) => group.id === dniGroupBefore?.id)).toBeDefined();
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([]);

    // El literal también se descartó: un reanalyze no lo vuelve a buscar.
    const findLiteralSpy = vi.spyOn(engines.regex, "findLiteral");
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    expect(findLiteralSpy).not.toHaveBeenCalled();
  });

  // Caso 54 (ADR-225 §6): con los motores reales.
  it("undo restores document types together with their groups and literals", async () => {
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document: JOSE_PEREZ_DOCUMENT, textlessPages: [0] }),
    );
    await orchestrator.importDocument(createImportInput());
    const afiliado = createUserTypeDefinition("Afiliado", 1);

    // 1. define -> restore: el tipo vuelve a no estar.
    const beforeDefine = orchestrator.createEditCheckpoint("doc-1");
    orchestrator.defineDocumentEntityType("doc-1", afiliado);
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([afiliado]);
    await orchestrator.restoreEditCheckpoint("doc-1", beforeDefine);
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([]);

    // 2. remove -> restore: vuelven el tipo, sus grupos y el literal retenido.
    orchestrator.defineDocumentEntityType("doc-1", afiliado);
    await orchestrator.addManualEntity("doc-1", { value: "Jose Perez", entityType: afiliado.id });
    const groupsBefore = engines.grouping.getSnapshot("doc-1").groups;
    expect(groupsBefore.map((group) => group.type)).toEqual([afiliado.id]);
    const beforeRemove = orchestrator.createEditCheckpoint("doc-1");

    await orchestrator.removeDocumentEntityType("doc-1", afiliado.id);
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([]);
    expect(engines.grouping.getSnapshot("doc-1").groups).toEqual([]);

    await orchestrator.restoreEditCheckpoint("doc-1", beforeRemove);
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([afiliado]);
    const groupsAfter = engines.grouping.getSnapshot("doc-1").groups;
    expect(groupsAfter.map((g) => [g.id, g.type, g.indexInType, g.replacementValue])).toEqual(
      groupsBefore.map((g) => [g.id, g.type, g.indexInType, g.replacementValue]),
    );

    // Un reanalyze posterior conserva la entidad: el literal retenido volvió.
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    const afterReanalyze = engines.grouping.getSnapshot("doc-1").groups;
    expect(afterReanalyze.map((group) => [group.type, group.canonicalValue])).toEqual([
      [afiliado.id, "Jose Perez"],
    ]);
  });

  // Caso 49 (ADR-219 §1).
  it("addManualEntity accepts a saved or a document user type like a base type", async () => {
    const saved = createUserTypeDefinition("CBU", 1);
    const documentType = createUserTypeDefinition("Afiliado", 2);
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document: JOSE_PEREZ_DOCUMENT, textlessPages: [0] }),
      { userTypes: [saved] },
    );
    await orchestrator.importDocument(createImportInput());
    orchestrator.defineDocumentEntityType("doc-1", documentType);

    const withSaved = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: saved.id,
    });
    const withDocument = await orchestrator.addManualEntity("doc-1", {
      value: "Ana Gomez",
      entityType: documentType.id,
    });

    expect(withSaved.occurrenceCount).toBeGreaterThan(0);
    expect(withDocument.occurrenceCount).toBeGreaterThan(0);
    const groups = engines.grouping.getSnapshot("doc-1").groups;
    expect(groups.map((group) => [group.type, group.canonicalValue])).toEqual(
      expect.arrayContaining([
        [saved.id, "Jose Perez"],
        [documentType.id, "Ana Gomez"],
      ]),
    );
  });

  // Caso 50 (ADR-219 §6).
  it("export receives saved and document user types", async () => {
    const saved = createUserTypeDefinition("CBU", 1);
    const documentType = createUserTypeDefinition("Afiliado", 2);
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    vi.mocked(engines.grouping.getSessionTypes).mockReturnValue([documentType]);
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig({
        detection: { ...DEFAULT_DETECTION_CONFIG, userTypes: [saved] },
      }),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, {
      documentId: "doc-1",
      options: {
        imageFormat: "jpeg",
        jpegQuality: 0.85,
        dpi: 150,
        includeOriginalMetadata: false,
        includeMarkerLegend: false,
        filename: "out.pdf",
        output: "pdf-image" as const,
        pdfA: false,
      },
    });
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalled());

    // Los guardados y después los del documento.
    expect(vi.mocked(engines.export.export).mock.calls[0]?.[0].userTypes).toEqual([
      saved,
      documentType,
    ]);
  });

  // Caso 52 (ADR-223 §6).
  it("validateFormatsFile rejects the whole file on any invalid item", () => {
    const type = createUserTypeDefinition("Afiliado", 1);
    const good = createValidFormat(type.id);
    const bad: FormatDefinition = {
      ...createValidFormat(type.id, "Otro formato"),
      id: "fmt:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      variants: [],
    };
    const file = (formats: ReadonlyArray<FormatDefinition>): string =>
      JSON.stringify({
        kind: "anonly-formats",
        version: 1,
        types: [type],
        formats,
        catalogRefs: [],
      });

    // Un archivo válido da ok: true con el contenido.
    expect(validateFormatsFile(file([good]), "AR")).toEqual({
      ok: true,
      content: {
        kind: "anonly-formats",
        version: 1,
        types: [type],
        formats: [good],
        catalogRefs: [],
      },
    });

    // Un formato inválido entre varios válidos: el archivo entero se rechaza.
    expect(validateFormatsFile(file([good, bad]), "AR")).toEqual({
      ok: false,
      issues: [{ code: "format_invalid", path: "formats[1]" }],
    });
  });
});

describe("source-format — reconocimiento por contenido (ADR-238 §2)", () => {
  it("recognizes each image signature", async () => {
    const cases = [
      ["png", PNG_BYTES],
      ["jpeg", JPEG_BYTES],
      ["gif", GIF87_BYTES],
      ["gif", GIF89_BYTES],
      ["webp", WEBP_BYTES],
      ["bmp", bmpBytes(12)],
      ["bmp", bmpBytes(40)],
      ["bmp", bmpBytes(124)],
      ["tiff", TIFF_LE_BYTES],
      ["tiff", TIFF_BE_BYTES],
      ["avif", ftypBytes("avif", ["mif1"])],
      ["avif", ftypBytes("mif1", ["avis"])],
    ] as const;
    for (const [format, buffer] of cases) {
      expect(await detectSourceFormat(buffer)).toEqual({ kind: "supported", format });
    }
  });

  it("recognizes docx, xlsx and pptx by the main content type", async () => {
    for (const quote of ['"', "'"] as const) {
      for (const deflate of [false, true]) {
        expect(await detectSourceFormat(await officeZip(DOCX_MAIN_TYPE, quote, deflate))).toEqual({
          kind: "supported",
          format: "docx",
        });
        expect(await detectSourceFormat(await officeZip(XLSX_MAIN_TYPE, quote, deflate))).toEqual({
          kind: "supported",
          format: "xlsx",
        });
        expect(await detectSourceFormat(await officeZip(PPTX_MAIN_TYPE, quote, deflate))).toEqual({
          kind: "supported",
          format: "pptx",
        });
      }
    }
  });

  it("office variants are office-variant", async () => {
    expect(OFFICE_VARIANT_TYPES).toHaveLength(12);
    for (const type of OFFICE_VARIANT_TYPES) {
      expect(await detectSourceFormat(await officeZip(type))).toEqual({
        kind: "unsupported",
        reason: "office-variant",
      });
    }
  });

  it("an OpenDocument zip is opendocument", async () => {
    for (const [mime, legacy] of [
      ["application/vnd.oasis.opendocument.text", "odt"],
      ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
      ["application/vnd.oasis.opendocument.presentation", "odp"],
    ] as const) {
      expect(await detectSourceFormat(await openDocumentZip(mime))).toEqual({
        kind: "unsupported",
        reason: "opendocument",
        legacy,
      });
    }
    const template = await openDocumentZip("application/vnd.oasis.opendocument.text-template");
    expect(await detectSourceFormat(template)).toEqual({
      kind: "unsupported",
      reason: "opendocument",
    });
  });

  it("an OLE container with EncryptionInfo and EncryptedPackage is an encrypted Office", async () => {
    expect(
      await detectSourceFormat(
        buildOle(["\u0006DataSpaces", "EncryptionInfo", "EncryptedPackage"]),
      ),
    ).toEqual({ kind: "encrypted-office" });
  });

  it("an OLE container with a legacy Office stream is office-legacy", async () => {
    for (const [stream, legacy] of [
      ["WordDocument", "doc"],
      ["Workbook", "xls"],
      ["Book", "xls"],
      ["PowerPoint Document", "ppt"],
    ] as const) {
      expect(await detectSourceFormat(buildOle(["Otro", stream]))).toEqual({
        kind: "unsupported",
        reason: "office-legacy",
        legacy,
      });
    }
  });

  it("a JSON object with a doc_id string is google-shortcut", async () => {
    // El fixture es sintético: solo la estructura, con valores inventados. Falta
    // confirmar la regla de doc_id con un acceso directo real, sin datos
    // (ADR-238, Consecuencias): lo confirma el humano aparte.
    const expected = { kind: "unsupported", reason: "google-shortcut" };
    expect(await detectSourceFormat(bytesOf(GOOGLE_SHORTCUT_JSON))).toEqual(expected);
    expect(await detectSourceFormat(bytesOf([0xef, 0xbb, 0xbf], GOOGLE_SHORTCUT_JSON))).toEqual(
      expected,
    );
  });

  it("an HEVC brand is heic", async () => {
    const brands = ["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"];
    const expected = { kind: "unsupported", reason: "heic" };
    for (const brand of brands) {
      expect(await detectSourceFormat(ftypBytes(brand, ["mif1"]))).toEqual(expected);
      expect(await detectSourceFormat(ftypBytes("mif1", [brand]))).toEqual(expected);
    }
  });

  it("%PDF- within the first 1024 bytes is pdf", async () => {
    const pdf = { kind: "supported", format: "pdf" };
    expect(await detectSourceFormat(pdfAtOffset(0))).toEqual(pdf);
    expect(await detectSourceFormat(pdfAtOffset(1019))).toEqual(pdf);
    expect(await detectSourceFormat(pdfAtOffset(1020))).toEqual({
      kind: "unsupported",
      reason: "unknown",
    });
    expect(await detectSourceFormat(pdfAtOffset(2000))).toEqual({
      kind: "unsupported",
      reason: "unknown",
    });
  });

  it("the byte-0 signatures win over a %PDF- later in the file", async () => {
    expect(
      await detectSourceFormat(
        bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "%PDF-1.4"),
      ),
    ).toEqual({ kind: "supported", format: "png" });
  });

  it("the content types are read from any ContentType attribute order", async () => {
    // ContentType antes de PartName, con las dos comillas, y con el Default en medio.
    const cases = [
      [DOCX_MAIN_TYPE, "docx"],
      [XLSX_MAIN_TYPE, "xlsx"],
      [PPTX_MAIN_TYPE, "pptx"],
    ] as const;
    for (const [mainType, format] of cases) {
      for (const quote of ['"', "'"] as const) {
        const xml =
          `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default ContentType=${quote}application/xml${quote} Extension=${quote}xml${quote}/>` +
          `<Override ContentType=${quote}${mainType}${quote} PartName=${quote}/main.xml${quote}/>` +
          `</Types>`;
        const zip = await buildZip([
          { name: "[Content_Types].xml", data: xml },
          { name: "main.xml", data: "<x/>" },
        ]);
        expect(await detectSourceFormat(zip)).toEqual({ kind: "supported", format });
      }
    }
  });
});

// ─── Una imagen suelta: el pool convert (ADR-239 §1, Orchestrator.md §2) ───

describe("Orchestrator — el pool convert (ADR-239)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makeConvertOrchestrator(
    harness: ConvertWorkerHarness,
    config?: Parameters<typeof createEngineConfig>[0],
  ): {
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
      config: createEngineConfig(config),
      engines,
      runtime: { workers: { convert: harness.factory } },
    });
    return { bus, engines, orchestrator };
  }

  it("the convert pool is terminated after each conversion", async () => {
    // Con éxito: el worker se termina apenas vuelve el PDF, sin esperar idleDisposeMs (60 s).
    const ok = createConvertWorkerHarness({
      kind: "completed",
      result: { pdf: createIntermediatePdf(), pageCount: 1 },
    });
    const success = makeConvertOrchestrator(ok);

    await success.orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));

    expect(ok.workers).toHaveLength(1);
    expect(ok.workers[0]?.terminate).toHaveBeenCalledTimes(1);
    // El job viaja como convert-image, con una copia del buffer que se transfiere.
    const [run] = ok.runs();
    expect(run?.jobType).toBe("convert-image");
    const payload = run?.payload as {
      documentId: string;
      sourceFormat: string;
      buffer: ArrayBuffer;
    };
    expect(payload).toMatchObject({ documentId: "doc-1", sourceFormat: "png" });
    expect(run?.transfer).toEqual([payload.buffer]);
    // El PDF Engine no corre en el pool convert: las imágenes no llegan al motor sin convertir.
    expect(success.engines.convert.convertImage).not.toHaveBeenCalled();
    expect(success.engines.pdf.process).toHaveBeenCalledTimes(1);
    expect(success.orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    // Con error: también se termina, y el siguiente documento recrea el pool.
    const failing = createConvertWorkerHarness({
      kind: "failed",
      error: new ImageDecodeFailedError(0, "ilegible").serialize(),
    });
    const failure = makeConvertOrchestrator(failing);
    await failure.orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));
    expect(failing.workers[0]?.terminate).toHaveBeenCalledTimes(1);
    expect(failure.orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);

    await failure.orchestrator.closeDocument("doc-1");
    await failure.orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));
    expect(failing.workers).toHaveLength(2);
    expect(failing.workers[1]?.terminate).toHaveBeenCalledTimes(1);
  });

  it("a worker EVENT of CONVERSION_PAGE_FINISHED reaches PIPELINE_PROGRESS", async () => {
    const harness = createConvertWorkerHarness(
      { kind: "completed", result: { pdf: createIntermediatePdf(), pageCount: 2 } },
      [0, 1].map((pageIndex) => ({
        channel: EventChannel.Convert,
        event: EngineEvents.CONVERSION_PAGE_FINISHED,
        payload: { documentId: "doc-1", pageIndex, pageCount: 2 },
      })),
    );
    const { bus, orchestrator } = makeConvertOrchestrator(harness);
    const progress: Array<readonly [string, number, number]> = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => {
      if (p.stage === PipelineStage.Importing) progress.push([p.stage, p.current, p.total]);
    });

    await orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));

    expect(progress).toEqual([
      [PipelineStage.Importing, 1, 2],
      [PipelineStage.Importing, 2, 2],
    ]);
  });

  it("an unreadable result of the convert worker fails the pipeline instead of reaching PdfEngine", async () => {
    const harness = createConvertWorkerHarness({
      kind: "completed",
      // Un resultado envuelto en el sobre: no es un ConvertOutput (ADR-055).
      result: { output: { pdf: createIntermediatePdf(), pageCount: 1 } },
    });
    const { engines, orchestrator } = makeConvertOrchestrator(harness);

    await orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(engines.pdf.process).not.toHaveBeenCalled();
    expect(harness.workers[0]?.terminate).toHaveBeenCalledTimes(1);
  });

  it("the pool manager terminates a convert pool on demand and ignores one that was never built", () => {
    const manager = new WorkerPoolManager({
      bus: createRealBus(),
      logger: createMockLogger(),
      getPoolSize: () => 1,
      getMaxQueue: () => 8,
      getMaxRetries: () => 0,
      baseRetryDelayMs: 1,
      maxRetryDelayMs: 1,
      idleDisposeMs: 60_000,
    });
    expect(() => manager.disposePool("convert")).not.toThrow();
    const first = manager.getPool("convert");
    expect(manager.getPool("convert")).toBe(first);
    manager.disposePool("convert");
    expect(manager.getPool("convert")).not.toBe(first);
    manager.disposeAll();
  });
});

// ─── Un Office: el pool convert y el reconocimiento del paquete (ADR-240 §2, ADR-242 §3) ───

describe("Orchestrator — el pool convert con un Office (ADR-240, ADR-242)", () => {
  it("an Excel or PowerPoint conversion terminates the convert pool", async () => {
    for (const [mainType, format] of [
      [XLSX_MAIN_TYPE, "xlsx"],
      [PPTX_MAIN_TYPE, "pptx"],
    ] as const) {
      const harness = createConvertWorkerHarness({
        kind: "completed",
        result: { pdf: createIntermediatePdf(), pageCount: 1 },
      });
      const { orchestrator } = createOfficeOrchestrator({ harness });

      await orchestrator.importDocument(createImportInput({ buffer: await officeZip(mainType) }));

      // El worker se termina apenas vuelve el PDF, sin esperar `idleDisposeMs` (60 s).
      expect(harness.workers).toHaveLength(1);
      expect(harness.workers[0]?.terminate).toHaveBeenCalledTimes(1);
      // El job viaja como `convert-office`, con una copia del paquete que se transfiere.
      const [run] = harness.runs();
      expect(run?.jobType).toBe("convert-office");
      const payload = run?.payload as { sourceFormat: string; buffer: ArrayBuffer };
      expect(payload.sourceFormat).toBe(format);
      expect(run?.transfer).toEqual([payload.buffer]);
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    }
  });

  it("an encrypted Office goes through decrypt-office in the convert pool, which is terminated", async () => {
    const harness = createConvertWorkerHarness({
      kind: "failed",
      error: new OfficePasswordRequiredError(false).serialize(),
    });
    const { orchestrator, engines } = createOfficeOrchestrator({ harness });

    await orchestrator.importDocument(
      createImportInput({ buffer: buildOle(["EncryptionInfo", "EncryptedPackage"]) }),
    );

    // Reconocido por `code` (ADR-049 §5): el documento espera la contraseña en `Importing`.
    expect(harness.runs()[0]?.jobType).toBe("decrypt-office");
    expect(harness.runs()[0]?.payload).not.toHaveProperty("password");
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Importing);
    expect(harness.workers[0]?.terminate).toHaveBeenCalledTimes(1);
    expect(engines.pdf.process).not.toHaveBeenCalled();
  });

  it("the decrypted package goes through source-format before converting", async () => {
    // Un `.docm` cifrado: descifra bien, pero el paquete en claro es una variante que no entra.
    const { bus, engines, orchestrator } = createOfficeOrchestrator();
    vi.mocked(engines.convert.decryptOffice).mockResolvedValue({
      package: await officeZip("application/vnd.ms-word.document.macroEnabled.main+xml"),
    });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(
      createImportInput({
        buffer: buildOle(["EncryptionInfo", "EncryptedPackage"]),
        password: "abc",
      }),
    );

    expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
      error: { code: "FORMAT_UNSUPPORTED", details: { reason: "office-variant" } },
    });
    expect(engines.convert.convertOffice).not.toHaveBeenCalled();
    expect(engines.pdf.process).not.toHaveBeenCalled();
  });
});

describe("Orchestrator — la opción de la capa invisible en reanalyze (ADR-245 §5)", () => {
  const stagesOf = (bus: ReturnType<typeof createRealBus>): PipelineStage[] => {
    const stages: PipelineStage[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => stages.push(p.stage));
    return stages;
  };
  const languages = createEngineConfig().ocr.languages;

  it("turning readHiddenLayer on sends the recognized pages through OCR (ADR-245)", async () => {
    const harness = await createHiddenLayerHarness({
      readHiddenLayer: false,
      pages: [createHiddenLayerPage(0, "in-words"), createPage({ index: 1, text: "otra" })],
    });
    const { orchestrator, engines, bus } = harness;
    const stages = stagesOf(bus);
    const regexProcess = engines.regex.process as ReturnType<typeof vi.fn>;
    const nerProcess = engines.ner.processPages as ReturnType<typeof vi.fn>;
    const drop = engines.grouping.dropOccurrences as ReturnType<typeof vi.fn>;
    regexProcess.mockClear();
    nerProcess.mockClear();

    await orchestrator.reanalyze("doc-1", { ocr: { languages, readHiddenLayer: true } });

    // Solo la página con su capa en words va al OCR de página entera.
    expect(harness.ocrCalls).toEqual([[0]]);
    expect(stages).toEqual([PipelineStage.OCRing, PipelineStage.Detecting]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    // Nada se descarta hasta que el OCR terminó.
    const ocrOrder = (engines.ocr.processSession as ReturnType<typeof vi.fn>).mock
      .invocationCallOrder[0];
    expect(drop).toHaveBeenCalledWith("doc-1", { pageIndices: [0] });
    expect(drop.mock.invocationCallOrder[0]).toBeGreaterThan(ocrOrder ?? Infinity);
    // La página quedó como un escaneo: palabras del OCR, la capa aparte.
    const page = regexProcess.mock.calls[0]?.[0].document.pages[0];
    expect(page.requiresOCR).toBe(true);
    expect(page.ocrCompleted).toBe(true);
    expect(page.words).toEqual([createOcrWordFor(0)]);
    expect(page.hiddenLayerInWords).toBeUndefined();
    expect(page.hiddenLayer).toEqual({ words: [createLayerWord(0)], text: "capa" });
    // NER solo sobre esa página, con el texto del OCR y con el de la capa.
    expect(nerProcess.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ pageIndex: 0, text: "ocr" }),
      expect.objectContaining({ pageIndex: 0, text: "capa", fromHiddenLayer: true }),
    ]);
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([createOcrWordFor(0)]);

    // Sin páginas reconocidas, la opción solo cambia la config efectiva.
    const noPages = await createHiddenLayerHarness({
      readHiddenLayer: false,
      pages: [createPage({ index: 0, text: "x" })],
    });
    await noPages.orchestrator.reanalyze("doc-1", { ocr: { languages, readHiddenLayer: true } });
    expect(noPages.ocrCalls).toEqual([]);
    expect(noPages.engines.grouping.dropOccurrences).not.toHaveBeenCalled();
    expect(noPages.orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("turning readHiddenLayer off puts the layer back without OCR (ADR-245)", async () => {
    const harness = await createHiddenLayerHarness({
      readHiddenLayer: true,
      pages: [createHiddenLayerPage(0, "aside"), createPage({ index: 1, text: "otra" })],
      textlessPages: [0],
    });
    const { orchestrator, engines, bus } = harness;
    // El import ya pasó la página por el OCR y la fusionó, con su capa aparte.
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([createOcrWordFor(0)]);
    const stages = stagesOf(bus);
    const regexProcess = engines.regex.process as ReturnType<typeof vi.fn>;
    const nerProcess = engines.ner.processPages as ReturnType<typeof vi.fn>;
    regexProcess.mockClear();
    nerProcess.mockClear();

    await orchestrator.reanalyze("doc-1", { ocr: { languages, readHiddenLayer: false } });

    expect(harness.ocrCalls).toEqual([]);
    expect(stages).toEqual([PipelineStage.Detecting]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(engines.grouping.dropOccurrences).toHaveBeenCalledWith("doc-1", { pageIndices: [0] });
    const page = regexProcess.mock.calls[0]?.[0].document.pages[0];
    expect(page.requiresOCR).toBe(false);
    expect(page.ocrCompleted).toBe(false);
    expect(page.words).toEqual([createLayerWord(0)]);
    expect(page.text).toBe("capa");
    expect(page.hiddenLayerInWords).toBe(true);
    expect(page.hiddenLayer).toBeUndefined();
    // NER solo sobre esa página, y con un solo input: ya no hay capa aparte.
    expect(nerProcess.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ pageIndex: 0, text: "capa" }),
    ]);
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([createLayerWord(0)]);
  });

  it("turning readHiddenLayer off keeps a sparse scan on its OCR (ADR-270)", async () => {
    const sparse = createPage({
      index: 0,
      requiresOCR: true,
      hiddenLayer: { words: [createLayerWord(0)], text: "capa", sparse: true },
    });
    const { orchestrator, engines, ocrCalls } = await createHiddenLayerHarness({
      readHiddenLayer: true,
      pages: [sparse],
      textlessPages: [0],
    });

    await orchestrator.reanalyze("doc-1", { ocr: { languages, readHiddenLayer: false } });

    expect(ocrCalls).toEqual([]);
    expect(engines.grouping.dropOccurrences).not.toHaveBeenCalled();
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([createOcrWordFor(0)]);
  });
});

describe("Orchestrator — lo que no se pudo analizar (ADR-279)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Página con texto nativo y un email propio. */
  const nativePage = (index: number) =>
    createPage({
      index,
      words: [createEmailWord(`nativo${index}`, index)],
      text: `nativo${index}@ejemplo.com`,
    });
  const region = (pageIndex: number) => ({
    pageIndex,
    bbox: { x: 0, y: 100, width: 200, height: 100 },
  });

  it("overview marks the pages whose OCR or NER did not finish", async () => {
    const harness = await createIncompleteHarness({
      pages: [
        createPage({ index: 0, requiresOCR: true }),
        nativePage(1),
        nativePage(2),
        nativePage(3),
        createHiddenLayerPage(4, "aside"),
        createHiddenLayerPage(5, "aside"),
      ],
      textlessPages: [0, 4, 5],
      ocrRegions: [region(1)],
      failOcr: [0, 1, 4],
      failNer: [2, 5],
    });

    expect(incompletePages(harness.orchestrator)).toEqual({
      unread: [0, 1, 4],
      namesNotSearched: [2, 5],
    });

    // Un OCR que termina pero no se puede fusionar deja la página sin texto: la 0
    // llega sin palabras en el cache, y la 1 no admite fusión de página entera.
    const unfused = await createIncompleteHarness({
      pages: [createPage({ index: 0, requiresOCR: true }), nativePage(1)],
      textlessPages: [0, 1],
      loseWords: [0],
    });
    expect(incompletePages(unfused.orchestrator).unread).toEqual([0, 1]);

    // Un documento sano no lleva ninguno de los dos campos.
    const sane = await createIncompleteHarness({
      pages: [
        createPage({ index: 0, requiresOCR: true }),
        nativePage(1),
        createHiddenLayerPage(2, "aside"),
      ],
      textlessPages: [0, 2],
      ocrRegions: [region(1)],
    });
    for (const page of sane.orchestrator.getDocumentOverview("doc-1").pages) {
      expect(page).not.toHaveProperty("unread");
      expect(page).not.toHaveProperty("namesNotSearched");
    }

    // La página que vuelve a su capa (ADR-245) ya no tiene lectura pendiente.
    await harness.orchestrator.reanalyze("doc-1", {
      ocr: { languages: createEngineConfig().ocr.languages, readHiddenLayer: true },
    });
    await harness.orchestrator.reanalyze("doc-1", {
      ocr: { languages: createEngineConfig().ocr.languages, readHiddenLayer: false },
    });
    expect(incompletePages(harness.orchestrator).unread).toEqual([0, 1]);
  });

  it("retryIncomplete re-reads and re-detects only the pending pages", async () => {
    const harness = await createIncompleteHarness({
      pages: [
        createPage({
          index: 0,
          words: [createEmailWord("apagado", 0), createEmailWord("borrado", 0, 30)],
          text: "apagado@ejemplo.com borrado@ejemplo.com",
        }),
        createPage({ index: 1, requiresOCR: true }),
        nativePage(2),
        nativePage(3),
      ],
      textlessPages: [1],
      ocrRegions: [region(2)],
      failOcr: [1, 2],
      failNer: [3],
    });
    const { orchestrator, engines, bus } = harness;
    const groups = () => engines.grouping.getSnapshot("doc-1").groups;
    const groupOf = (value: string) => groups().find((g) => g.canonicalValue === value);
    bus.emit(EventChannel.UI, EngineEvents.GROUP_UPDATE_REQUESTED, {
      documentId: "doc-1",
      groupId: groupOf("apagado@ejemplo.com")?.id ?? "",
      patch: { enabled: false },
    });
    bus.emit(EventChannel.UI, EngineEvents.GROUP_REMOVE_REQUESTED, {
      documentId: "doc-1",
      groupId: groupOf("borrado@ejemplo.com")?.id ?? "",
    });
    await orchestrator.addManualEntity("doc-1", {
      value: "nativo3@ejemplo.com",
      entityType: EntityType.Email,
    });
    await vi.waitFor(() => expect(groupOf("borrado@ejemplo.com")).toBeUndefined());
    const disabledBefore = groupOf("apagado@ejemplo.com");
    const drop = vi.spyOn(engines.grouping, "dropOccurrences");
    harness.failOcr.clear();
    harness.failNer.clear();

    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });

    expect(harness.ocrCalls).toEqual([["1", "2:region"]]);
    expect(drop.mock.calls).toEqual([["doc-1", { pageIndices: [1, 2] }]]);
    expect(harness.nerCalls).toEqual([[1, 2, 3]]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(incompletePages(orchestrator)).toEqual({ unread: [], namesNotSearched: [] });
    // Lo editado sigue igual; nada se duplica y lo leído aparece.
    expect(groupOf("apagado@ejemplo.com")).toEqual(disabledBefore);
    expect(groupOf("borrado@ejemplo.com")).toBeUndefined();
    expect(
      groups()
        .map((g) => `${g.canonicalValue} x${g.members.length}`)
        .sort(),
    ).toEqual(
      [
        "apagado@ejemplo.com x1",
        "leido1@ejemplo.com x1",
        "leido2@ejemplo.com x1",
        "nativo2@ejemplo.com x1",
        "nativo3@ejemplo.com x1",
      ].sort(),
    );
    expect(engines.grouping.getSnapshot("doc-1").conflicts).toEqual([]);
  });

  it("retryIncomplete without unread pages does not run OCR nor drop occurrences", async () => {
    const harness = await createIncompleteHarness({
      pages: [nativePage(0), nativePage(1)],
      failNer: [1],
    });
    const { orchestrator, engines, bus } = harness;
    const drop = vi.spyOn(engines.grouping, "dropOccurrences");
    const regex = vi.spyOn(engines.regex, "process");
    const stages: PipelineStage[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => stages.push(p.stage));
    harness.failNer.clear();

    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });

    expect(harness.ocrCalls).toEqual([]);
    expect(drop).not.toHaveBeenCalled();
    expect(stages).toEqual([PipelineStage.Detecting]);
    expect(regex.mock.calls[0]?.[0].document.pages).toHaveLength(2);
    expect(harness.nerCalls).toEqual([[1]]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(incompletePages(orchestrator).namesNotSearched).toEqual([]);
  });
});
