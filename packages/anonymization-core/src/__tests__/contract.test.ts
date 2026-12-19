import { ConvertEngine, OfficePasswordRequiredError } from "@anonly/convert-engine";
import { ExportEngine } from "@anonly/export-engine";
import type { RenderPageProvider } from "@anonly/export-engine";
import { GroupingEngine } from "@anonly/grouping-engine";
import { NerEngine } from "@anonly/ner-engine";
import type { NerPageInput } from "@anonly/ner-engine";
import { OcrEngine } from "@anonly/ocr-engine";
import { PdfEngine } from "@anonly/pdf-engine";
import { RegexEngine } from "@anonly/regex-engine";
import { RenderEngine } from "@anonly/render-engine";
import {
  DetectionSource,
  EngineEvents,
  EntityType,
  EventChannel,
  PipelineStage,
  ReplacementMode,
  type Document,
  type EngineContext,
  type FormatDefinition,
  type UserEntityTypeDefinition,
} from "@anonly/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LruCache } from "../cache.js";
import { mergeEngineConfig } from "../config.js";
import {
  compareFormat,
  createCore,
  getCatalog,
  isUserEntityType,
  testFormat,
  userTypeLabel,
  validateFormat,
  validateFormatsFile,
  validateUserEntityType,
} from "../index.js";
import { PipelineOrchestrator } from "../orchestrator.js";

import {
  buildOle,
  DOCX_MAIN_TYPE,
  officeZip,
  PNG_BYTES,
  XLSX_MAIN_TYPE,
} from "./fixtures/source-format-fixtures.js";
import {
  createConvertOutput,
  createDocument,
  createEngineConfig,
  createEntityGroup,
  createFakeWorker,
  createHiddenLayerPage,
  createImportInput,
  createMockEngines,
  createMockLogger,
  createPage,
  createPdfEngineOutput,
  createOcrWorkerHarness,
  createRealBus,
  createRenderPageOutput,
  createWord,
  runMessagesOf,
  runOcrPage,
  makeOrchestratorWithRealDetection,
  wireHappyPathSpies,
  createOfficeOrchestrator,
} from "./fixtures/test-helpers.js";

describe("Orchestrator — contract tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ─── createCore() façade ───

  it("createCore returns wired IAnonymizationCore", async () => {
    const core = await createCore();
    try {
      expect(core.bus).toBeDefined();
      expect(core.engines.pdf).toBeInstanceOf(PdfEngine);
      expect(core.engines.ocr).toBeInstanceOf(OcrEngine);
      expect(core.engines.regex).toBeInstanceOf(RegexEngine);
      expect(core.engines.ner).toBeInstanceOf(NerEngine);
      expect(core.engines.grouping).toBeInstanceOf(GroupingEngine);
      expect(core.engines.render).toBeInstanceOf(RenderEngine);
      expect(core.engines.export).toBeInstanceOf(ExportEngine);
      expect(core.engines.convert).toBeInstanceOf(ConvertEngine);
      expect(core.orchestrator).toBeInstanceOf(PipelineOrchestrator);
    } finally {
      await core.dispose();
    }
  });

  // ─── Transporte de workers (Hito 10, ADR-036 §2, Contracts.md §3.5) ───

  it("createCore acepta runtime (CoreRuntimeOptions) sin romper el façade", async () => {
    const pdfFactory = vi.fn(() => ({
      postMessage: vi.fn(),
      addEventListener: vi.fn(),
      terminate: vi.fn(),
    }));
    const core = await createCore(undefined, { workers: { pdf: pdfFactory } });
    try {
      expect(core.bus).toBeDefined();
      expect(core.orchestrator).toBeInstanceOf(PipelineOrchestrator);
      // Los pools son perezosos (05_Worker_Architecture.md §8): sin
      // importDocument, la factory inyectada nunca se invoca todavía.
      expect(pdfFactory).not.toHaveBeenCalled();
    } finally {
      await core.dispose();
    }
  });

  it("createCore() sin runtime sigue siendo 100% in-process (comportamiento del Hito 9)", async () => {
    const core = await createCore();
    try {
      expect(core.orchestrator).toBeInstanceOf(PipelineOrchestrator);
    } finally {
      await core.dispose();
    }
  });

  // Discriminante (ADR-149 §2, ADR-167 §5.2): si create-core.ts wireara el
  // pool de NER con `idleDisposeMs` (default 60 s) en vez de
  // `nerIdleDisposeMs`, el worker falso seguiría vivo a los 500 ms de acá.
  it("createCore wirea el pool de NER con workerPool.nerIdleDisposeMs, no idleDisposeMs (ADR-167 §5.2)", async () => {
    vi.useFakeTimers();
    try {
      const worker = createFakeWorker();
      const core = await createCore(
        { workerPool: { nerIdleDisposeMs: 500 } },
        { workers: { ner: () => worker } },
      );
      try {
        const ctx: EngineContext = {
          bus: core.bus,
          logger: createMockLogger(),
          cache: new LruCache(),
          abortSignal: new AbortController().signal,
          config: mergeEngineConfig({ workerPool: { nerIdleDisposeMs: 500 } }),
        };
        const input: NerPageInput = {
          documentId: "doc-1",
          pageIndex: 0,
          text: "Juan",
          words: [createWord({ text: "Juan" })],
        };
        const pending = core.engines.ner.processPage(input, ctx);
        await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
        const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;
        worker.emitMessage({ type: "COMPLETED", jobId, result: { spans: [] } });
        await pending;

        await vi.advanceTimersByTimeAsync(500);

        expect(worker.terminate).toHaveBeenCalledTimes(1);
      } finally {
        await core.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // T-5 / ADR-164 (Orchestrator §14).
  it("createCore wires the ocr-orientation factory to ocr-orient jobs", async () => {
    const harness = createOcrWorkerHarness(new Map([[0, 90]]));
    const core = await createCore(undefined, {
      workers: { ocr: harness.pageFactory, "ocr-orientation": harness.orientationFactory },
    });
    try {
      await runOcrPage(core, 0);

      expect(harness.orientationWorkers).toHaveLength(1);
      const [orientRun] = runMessagesOf(harness.orientationWorkers[0]!);
      expect(orientRun).toMatchObject({
        type: "RUN",
        jobType: "ocr-orient",
        payload: { documentId: "doc-1", pageIndex: 0, timeoutMs: 60000 },
      });
      // La factory de ocr-page nunca recibe el job de orientación.
      const pageJobTypes = harness.pageWorkers
        .flatMap((w) => runMessagesOf(w))
        .map((m) => m.jobType);
      expect(pageJobTypes.length).toBeGreaterThan(0);
      expect(pageJobTypes.every((type) => type === "ocr-page")).toBe(true);
    } finally {
      await core.dispose();
    }
  });

  it("dispose releases the ocr-page and ocr-orientation pools", async () => {
    const harness = createOcrWorkerHarness(new Map([[0, 0]]));
    const core = await createCore(undefined, {
      workers: { ocr: harness.pageFactory, "ocr-orientation": harness.orientationFactory },
    });
    await runOcrPage(core, 0);
    expect(harness.orientationWorkers.length).toBeGreaterThan(0);
    expect(harness.pageWorkers.length).toBeGreaterThan(0);

    await core.dispose();

    for (const worker of [...harness.orientationWorkers, ...harness.pageWorkers]) {
      expect(worker.terminate).toHaveBeenCalled();
    }
  });

  // ─── Secuencia feliz ───

  it("importDocument emits DOCUMENT_IMPORTED then PIPELINE_STAGE_CHANGED", async () => {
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

    const events: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.DOCUMENT_IMPORTED, () =>
      events.push("DOCUMENT_IMPORTED"),
    );
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, () =>
      events.push("PIPELINE_STAGE_CHANGED"),
    );

    await orchestrator.importDocument(createImportInput());

    expect(events[0]).toBe("DOCUMENT_IMPORTED");
    expect(events[1]).toBe("PIPELINE_STAGE_CHANGED");
  });

  // ADR-238 §2 y §3: lo que recibe el PDF Engine es el formato reconocido.
  it("PdfEngine receives the recognized sourceFormat", async () => {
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

    await orchestrator.importDocument(createImportInput({ name: "informe.docx" }));

    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
    expect(vi.mocked(engines.pdf.process).mock.calls[0]?.[0]).toMatchObject({
      documentId: "doc-1",
      sourceFormat: "pdf",
    });
  });

  it("pipeline reaches Ready on GROUPING_FINISHED", async () => {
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

    const readySpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, readySpy);

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(readySpy).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: "doc-1", groupCount: 0, conflictCount: 0 }),
    );
  });

  // ─── Casos 1/2 (OCR condicional) ───

  it("textless pages trigger OCR stage", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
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

    // ADR-050 §4: `loadDocument` recibe el password retenido como tercer
    // argumento (`undefined` acá — el documento de este test no tiene uno,
    // `createImportInput()` no lo setea).
    expect(engines.render.loadDocument).toHaveBeenCalledWith(
      "doc-1",
      expect.any(ArrayBuffer),
      undefined,
    );
    // ADR-143 §1: rasterizePage ya no lo llama el Orchestrator directo — vive
    // dentro del productor que le pasa a processSession, y corre recién
    // cuando OcrEngine lo pide (§3). Lo que el Orchestrator construye y se
    // puede afirmar acá es el descriptor de la página.
    expect(engines.ocr.processSession).toHaveBeenCalledWith(
      [expect.objectContaining({ documentId: "doc-1", pageIndex: 0 })],
      expect.any(Function),
      expect.anything(),
    );
  });

  it("uses the page cap for dpi, reservation, and raster scale (ADR-163)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pages: [
          createPage({ index: 0, width: 600, height: 800, requiresOCR: true, ocrDpiCap: 200 }),
        ],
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

    const request = (engines.ocr.processSession as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0]?.[0] as { readonly dpi: number; readonly estimatedBytes: number } | undefined;
    expect(request?.dpi).toBe(200);
    expect(request?.estimatedBytes).toBe(
      Math.ceil(600 * (200 / 72)) * Math.ceil(800 * (200 / 72)) * 4,
    );
  });

  it("falls back to configured DPI for absent, high, invalid caps and regions (ADR-163)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const region = { pageIndex: 3, bbox: { x: 1, y: 2, width: 20, height: 30 } };
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pageCount: 4,
        pages: [
          createPage({ index: 0, requiresOCR: true }),
          createPage({ index: 1, requiresOCR: true, ocrDpiCap: 400 }),
          createPage({ index: 2, requiresOCR: true, ocrDpiCap: Number.NaN }),
          createPage({ index: 3, ocrDpiCap: 200 }),
        ],
      }),
      textlessPages: [0, 1, 2],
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
    const requests = (engines.ocr.processSession as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as Array<{ readonly dpi: number; readonly region?: unknown }>;
    expect(requests.map((request) => request.dpi)).toEqual([300, 300, 300, 300]);
    expect(requests[3]?.region).toEqual(region.bbox);
  });

  it("derives producer scales independently from each request DPI (ADR-163)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pages: [
          createPage({ index: 0, requiresOCR: true, ocrDpiCap: 200 }),
          createPage({ index: 1, requiresOCR: true, ocrDpiCap: 100 }),
        ],
      }),
      textlessPages: [0, 1],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const scales: number[] = [];
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests, produce) => {
      for (const request of requests) {
        await produce(request, new AbortController().signal);
        scales.push(request.dpi / 72);
      }
      return [];
    });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());
    expect(scales).toEqual([200 / 72, 100 / 72]);
    expect(engines.render.rasterizePage).toHaveBeenNthCalledWith(
      1,
      "doc-1",
      0,
      200 / 72,
      expect.anything(),
      undefined,
    );
    expect(engines.render.rasterizePage).toHaveBeenNthCalledWith(
      2,
      "doc-1",
      1,
      100 / 72,
      expect.anything(),
      undefined,
    );
  });

  it("no textless pages skip OCR stage", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus); // pdfOutput default: textlessPages: []
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(engines.ocr.processSession).not.toHaveBeenCalled();
    expect(engines.render.rasterizePage).not.toHaveBeenCalled();
  });

  // ─── Caso 1 (ADR-065 §4): ocrRegions por sí solo NO deja que la etapa se salte ───

  it("no textless pages but ocrRegions still runs the OCR stage (ADR-065 §4/§13 case 1)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const region = { pageIndex: 0, bbox: { x: 100, y: 50, width: 200, height: 300 } };
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pages: [createPage({ index: 0, requiresOCR: false })],
      }),
      // El documento que motivó el ADR: texto nativo en todas las páginas
      // (textlessPages vacío) pero una imagen que ningún texto explica.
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

    // ADR-065 §5/ADR-143 §1: el descriptor que llega a processSession lleva
    // `region: region.bbox` — es el recorte, no la página completa, lo que se
    // manda a OCR. La rasterización en sí la dispara el productor recién
    // cuando OcrEngine la pide, no el Orchestrator de entrada.
    expect(engines.ocr.processSession).toHaveBeenCalledWith(
      [expect.objectContaining({ documentId: "doc-1", pageIndex: 0, region: region.bbox })],
      expect.any(Function),
      expect.anything(),
    );
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  // ─── Mediación OCR→PDF (ADR-014) ───

  it("OCR_PAGE_FINISHED triggers fuseOcrPage with cached words", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const cache = new LruCache();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({ pages: [createPage({ index: 0, requiresOCR: true })] }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });

    const words = [
      {
        text: "hola",
        bbox: { x: 0, y: 0, width: 10, height: 10 },
        pageIndex: 0,
        confidence: 0.9,
        source: "ocr" as const,
      },
    ];
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      cache.set(`ocr-words:${requests[0]?.documentId}:${requests[0]?.pageIndex}`, words);
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId: requests[0]?.documentId ?? "",
        pageIndex: requests[0]?.pageIndex ?? 0,
        wordCount: words.length,
        confidence: 0.9,
      });
      return requests.map((r) => ({
        documentId: r.documentId,
        pageIndex: r.pageIndex,
        words,
        confidence: 0.9,
        durationMs: 1,
      }));
    });

    // ADR-041: fuseOcrPage ya no es un método espiable de PdfEngine (función
    // pura host-side); se verifica el efecto observable — Regex recibe el
    // Document ya fusionado (mediación ADR-014 intacta, solo cambia la forma
    // de la invocación).
    let regexInputDocument: Document | undefined;
    vi.spyOn(engines.regex, "process").mockImplementation((input) => {
      regexInputDocument = input.document;
      bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: input.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
      return Promise.resolve({
        documentId: input.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache,
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(regexInputDocument?.pages[0]?.words).toEqual(words);
    expect(regexInputDocument?.pages[0]?.ocrCompleted).toBe(true);
  });

  // ─── Enrutamiento de las dos formas de OCR (ADR-065) ───

  it("OCR_PAGE_FINISHED for a retained region triggers fuseOcrRegion (translated, concatenated with native words)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const cache = new LruCache();
    const nativeWord = createWord({
      text: "visible",
      bbox: { x: 10, y: 10, width: 40, height: 12 },
    });
    const region = { pageIndex: 0, bbox: { x: 100, y: 50, width: 200, height: 300 } };
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pages: [
          createPage({ index: 0, requiresOCR: false, words: [nativeWord], text: nativeWord.text }),
        ],
      }),
      // ADR-065 §4: la página tiene texto nativo (no está en textlessPages) y
      // trae una región candidata — el camino que este ADR agrega.
      textlessPages: [],
      ocrRegions: [region],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });

    // Palabra de OCR en puntos RELATIVOS al recorte (ADR-064 + ADR-065 §6):
    // fuseOcrRegion tiene que sumarle region.x/region.y.
    const ocrWord = createWord({
      text: "oculto",
      bbox: { x: 5, y: 5, width: 30, height: 12 },
      source: "ocr",
      confidence: 0.85,
    });
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      cache.set(`ocr-words:${requests[0]?.documentId}:${requests[0]?.pageIndex}`, [ocrWord]);
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId: requests[0]?.documentId ?? "",
        pageIndex: requests[0]?.pageIndex ?? 0,
        wordCount: 1,
        confidence: 0.85,
      });
      return requests.map((r) => ({
        documentId: r.documentId,
        pageIndex: r.pageIndex,
        words: [ocrWord],
        confidence: 0.85,
        durationMs: 1,
      }));
    });

    // ADR-041/ADR-065: ni fuseOcrPage ni fuseOcrRegion son métodos espiables
    // (funciones puras host-side) — se verifica el efecto observable, mismo
    // patrón que el test de fuseOcrPage de arriba.
    let regexInputDocument: Document | undefined;
    vi.spyOn(engines.regex, "process").mockImplementation((input) => {
      regexInputDocument = input.document;
      bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: input.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
      return Promise.resolve({
        documentId: input.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache,
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    const fusedPage = regexInputDocument?.pages[0];
    // Concatena (§3/§6): la nativa se conserva, la de OCR se suma traducida.
    expect(fusedPage?.words).toContainEqual(nativeWord);
    expect(fusedPage?.words).toContainEqual(
      expect.objectContaining({
        text: "oculto",
        bbox: { x: 105, y: 55, width: 30, height: 12 },
        source: "ocr",
      }),
    );
    expect(fusedPage?.words).toHaveLength(2);
    // Guard invertido (§6): la página sigue con requiresOCR=false — a
    // diferencia de fuseOcrPage, fuseOcrRegion nunca lo toca.
    expect(fusedPage?.requiresOCR).toBe(false);
    expect(fusedPage?.ocrCompleted).toBe(true);
  });

  // ─── Invariantes de la matriz (04_Event_System.md §11, ADR-034 §4) ───

  it("PdfEngine has no bus subscriptions", async () => {
    const bus = createRealBus();
    const pdfEngine = new PdfEngine();
    const ctx: EngineContext = {
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      abortSignal: new AbortController().signal,
      config: createEngineConfig(),
    };

    await pdfEngine.init(ctx);

    expect(bus.channelCount()).toBe(0);
  });

  it("matrix emitter→receiver holds for all subscriptions", async () => {
    const bus = createRealBus();
    const cache = new LruCache();
    const config = createEngineConfig();
    const ctx: EngineContext = {
      bus,
      logger: createMockLogger(),
      cache,
      abortSignal: new AbortController().signal,
      config,
    };

    const pdf = new PdfEngine();
    const ocr = new OcrEngine();
    const regex = new RegexEngine();
    const ner = new NerEngine();
    const grouping = new GroupingEngine();
    const render = new RenderEngine();
    const exportEngine = new ExportEngine();
    const convert = new ConvertEngine();

    // PDF/OCR/Regex/NER/Export/Convert no registran ninguna suscripción (ADR-014, ADR-032, Convert_Engine.md §8).
    await pdf.init(ctx);
    await ocr.init(ctx);
    await regex.init(ctx);
    await ner.init(ctx);
    await exportEngine.init(ctx);
    await convert.init(ctx);
    expect(bus.channelCount()).toBe(0);

    // Grouping: ENTITY_FOUND + REGEX_FINISHED/NER_FINISHED (regex/ner) + canal ui + DOCUMENT_CLOSED.
    await grouping.init(ctx);
    expect(bus.subscriberCount(EventChannel.Regex, EngineEvents.ENTITY_FOUND)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Ner, EngineEvents.ENTITY_FOUND)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Regex, EngineEvents.REGEX_FINISHED)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Ner, EngineEvents.NER_FINISHED)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.UI, EngineEvents.DOCUMENT_CLOSED)).toBeGreaterThan(0);

    // Render: solo RENDER_REQUESTED (ui) desde ADR-044 — GROUP_REPLACEMENT_CHANGED/
    // GROUP_TOGGLED ya no tienen suscriptor en Render (retiro del delta render).
    await render.init(ctx);
    expect(bus.subscriberCount(EventChannel.UI, EngineEvents.RENDER_REQUESTED)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Grouping, EngineEvents.GROUP_REPLACEMENT_CHANGED)).toBe(
      0,
    );
    expect(bus.subscriberCount(EventChannel.Grouping, EngineEvents.GROUP_TOGGLED)).toBe(0);

    // Orchestrator: todas las filas de §8 del spec.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- construir alcanza para wireSubscriptions()
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache,
      config,
      engines: { pdf, ocr, regex, ner, grouping, render, export: exportEngine, convert },
    });

    expect(bus.subscriberCount(EventChannel.Pdf, EngineEvents.PAGE_PARSED)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Pdf, EngineEvents.DOCUMENT_PARSED)).toBeGreaterThan(0);
    expect(
      bus.subscriberCount(EventChannel.Pdf, EngineEvents.PDF_PASSWORD_REQUIRED),
    ).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Pdf, EngineEvents.PDF_INVALID)).toBeGreaterThan(0);
    // ADR-239 §2: el Orchestrator traduce CONVERSION_PAGE_FINISHED a PIPELINE_PROGRESS.
    expect(
      bus.subscriberCount(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED),
    ).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED)).toBeGreaterThan(
      0,
    );
    expect(bus.subscriberCount(EventChannel.Regex, EngineEvents.REGEX_FINISHED)).toBeGreaterThan(1); // grouping + orchestrator
    expect(bus.subscriberCount(EventChannel.Ner, EngineEvents.NER_FINISHED)).toBeGreaterThan(1); // grouping + orchestrator
    expect(
      bus.subscriberCount(EventChannel.Grouping, EngineEvents.GROUPING_FINISHED),
    ).toBeGreaterThan(0);
    // ADR-044: mediación grupos→Render del preview — únicamente el Orchestrator
    // registra suscripción (Render ya no escucha el canal grouping, ver arriba).
    expect(
      bus.subscriberCount(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED),
    ).toBeGreaterThan(0);
    expect(
      bus.subscriberCount(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED),
    ).toBeGreaterThan(0);
    expect(
      bus.subscriberCount(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED),
    ).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.Render, EngineEvents.PREVIEW_UPDATED)).toBeGreaterThan(
      0,
    );
    expect(bus.subscriberCount(EventChannel.Export, EngineEvents.EXPORT_FINISHED)).toBeGreaterThan(
      0,
    );
    expect(bus.subscriberCount(EventChannel.Export, EngineEvents.EXPORT_FAILED)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.UI, EngineEvents.EXPORT_REQUESTED)).toBeGreaterThan(0);
    expect(bus.subscriberCount(EventChannel.UI, EngineEvents.DOCUMENT_CLOSED)).toBeGreaterThan(1); // grouping + orchestrator
    expect(
      bus.subscriberCount(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED),
    ).toBeGreaterThan(0);
    expect(
      bus.subscriberCount(EventChannel.Workers, EngineEvents.WORKER_POOL_SATURATED),
    ).toBeGreaterThan(0);

    // Invariante: ningún motor de detección/extracción/export se suscribe a otro motor.
    expect(bus.subscriberCount(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED)).toBe(1); // solo Orchestrator
  });

  // ─── ADR-034 §2 / §1 ───

  it("startSession invoked before dispatching detection", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const callOrder: string[] = [];
    vi.mocked(engines.grouping.startSession).mockImplementation(() => {
      callOrder.push("startSession");
    });
    vi.mocked(engines.regex.process).mockImplementation(
      async (input: { document: { id: string } }) => {
        callOrder.push("regex.process");
        bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
          documentId: input.document.id,
          occurrenceCount: 0,
          durationMs: 1,
        });
        return { documentId: input.document.id, occurrenceCount: 0, durationMs: 1 };
      },
    );

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig({
        ner: {
          modelId: "x",
          quantization: "q8",
          confidenceThreshold: 0.7,
          batchSize: 1,
          enabled: false,
        },
      }),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(callOrder).toEqual(["startSession", "regex.process"]);
  });

  it("OCR dispatch passes a producer that rasterizes via RenderEngine on demand (ADR-143 §1)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({ pages: [createPage({ index: 0, requiresOCR: true })] }),
      textlessPages: [0],
    });
    wireHappyPathSpies(engines, bus, { pdfOutput });
    const callOrder: string[] = [];
    vi.mocked(engines.render.rasterizePage).mockImplementation(async () => {
      callOrder.push("rasterizePage");
      return { bytes: new Uint8Array(4).buffer, format: "png" as const, widthPx: 1, heightPx: 1 };
    });
    // ADR-143 §1: la rasterización ya no la dispara el Orchestrator por
    // adelantado — vive en el productor que recibe processSession, y este
    // motor (mockeado) es quien decide cuándo invocarlo. Un OcrEngine real
    // lo llama uno por consumidor, bajo demanda (§3); acá alcanza con
    // invocarlo para probar que el productor efectivamente rasteriza.
    vi.mocked(engines.ocr.processSession).mockImplementation(async (requests, produce) => {
      callOrder.push("ocr.processSession");
      const controller = new AbortController();
      for (const request of requests) {
        await produce(request, controller.signal);
      }
      return requests.map((r) => ({
        documentId: r.documentId,
        pageIndex: r.pageIndex,
        words: [],
        confidence: 1,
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

    // processSession arranca antes de que se rasterice nada: es el productor
    // que recibe quien dispara rasterizePage, bajo demanda — al revés del
    // orden que regía antes de ADR-143.
    expect(callOrder).toEqual(["ocr.processSession", "rasterizePage"]);
    expect(engines.render.loadDocument).toHaveBeenCalledBefore(
      engines.render.rasterizePage as ReturnType<typeof vi.fn>,
    );
  });

  // ─── Export (ADR-032 §2) ───

  it("EXPORT_REQUESTED builds provider and calls export directly", async () => {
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

    const call = (engines.export.export as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(call.renderPageProvider).toBeDefined();
    expect(typeof call.renderPageProvider.renderFull).toBe("function");
  });

  // ─── Mediación grupos→Render del preview (ADR-044, §13 casos 26-27) ───

  it("GROUPING_FINISHED seeds anonymized preview with snapshot replacements", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);

    const group = createEntityGroup({
      id: "group-seed",
      members: [
        {
          occurrenceId: "occ-1",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 1, y: 2, width: 3, height: 4 },
          source: DetectionSource.Regex,
        },
      ],
    });
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(engines.render.renderPage).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        replacements: [
          expect.objectContaining({
            groupId: "group-seed",
            occurrenceId: "occ-1",
            pageIndex: 0,
          }),
        ],
        // ADR-058 §5 / Orchestrator.md v1.7.1: `[DNI 01]` no entra en un bbox
        // de 3x4 (estimateTokenWidth desborda), así que `renderMediatedPreview`
        // adjunta `lineWords` -- vacío acá porque el documento de fixture no
        // tiene palabras en esa página, pero el campo está presente (no
        // `undefined`), que es lo que prueba que el seed quedó cableado.
        lineWords: [],
      }),
      expect.anything(),
    );
  });

  it.each([
    "empty preview pages stay lazy through OCR and reanalysis",
    "interaction revision invalidates OCR and empty reanalysis pages",
  ])("%s", async () => {
    const bus = createRealBus();
    const cache = new LruCache();
    const engines = createMockEngines();
    const pages = [
      createPage({ index: 0 }),
      createPage({ index: 1 }),
      createPage({ index: 2, requiresOCR: true }),
    ];
    const document = createDocument({ pageCount: pages.length, pages });
    const pdfOutput = createPdfEngineOutput({ document, textlessPages: [2] });
    wireHappyPathSpies(engines, bus, { pdfOutput });

    const group = createEntityGroup({
      id: "group-lazy-seed",
      members: [
        {
          occurrenceId: "occ-lazy-seed",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 1, y: 2, width: 30, height: 12 },
          source: DetectionSource.Regex,
        },
      ],
    });
    let snapshotGroups = [group];
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((documentId) => ({
      documentId,
      groups: snapshotGroups,
      conflicts: [],
      rules: [],
    }));

    const ocrWords = [createWord({ pageIndex: 2, source: "ocr" })];
    vi.spyOn(engines.ocr, "processSession").mockImplementation(async (requests) => {
      const request = requests.find((candidate) => candidate.pageIndex === 2);
      expect(request).toBeDefined();
      cache.set(`ocr-words:doc-1:2`, ocrWords);
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId: "doc-1",
        pageIndex: 2,
        wordCount: ocrWords.length,
        confidence: 0.9,
      });
      return requests.map((candidate) => ({
        documentId: candidate.documentId,
        pageIndex: candidate.pageIndex,
        words: ocrWords,
        confidence: 0.9,
        durationMs: 1,
      }));
    });

    const requestedPages = new Set([1]);
    vi.spyOn(engines.render, "preparePreviewInput").mockImplementation((input) =>
      requestedPages.has(input.pageIndex),
    );
    const renderPage = vi.mocked(engines.render.renderPage);
    renderPage.mockImplementation((input) => {
      requestedPages.add(input.pageIndex);
      return Promise.resolve(
        createRenderPageOutput({
          documentId: input.documentId,
          pageIndex: input.pageIndex,
          kind: input.kind,
        }),
      );
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache,
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());

    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group,
      changes: ["members"],
    });
    const pageZeroRevision = orchestrator.getPreviewInteractionRevision("doc-1", 0);
    expect(pageZeroRevision).toBe(1);
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 2)).toBe(1);
    const initialPreparedInputs = vi
      .mocked(engines.render.preparePreviewInput)
      .mock.calls.map(([input]) => input);
    expect(initialPreparedInputs.map((input) => input.pageIndex)).toEqual([0, 1, 2]);
    expect(initialPreparedInputs.find((input) => input.pageIndex === 2)).toMatchObject({
      replacements: [],
      interactionRevision: 1,
    });
    expect(
      renderPage.mock.calls
        .map(([input]) => input)
        .filter((input) => input.kind === "anonymized")
        .map((input) => input.pageIndex),
    ).toEqual([0, 1]);

    snapshotGroups = [];
    vi.mocked(engines.grouping.dropOccurrences).mockImplementation(() => {
      bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
        documentId: "doc-1",
        groupId: group.id,
      });
    });
    renderPage.mockClear();
    vi.mocked(engines.render.preparePreviewInput).mockClear();
    await orchestrator.reanalyze("doc-1", { ner: { enabled: false } });

    expect(orchestrator.getPreviewInteractionRevision("doc-1", 0)).toBe(pageZeroRevision! + 1);
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 2)).toBe(1);

    const reanalysisPreparedInputs = vi
      .mocked(engines.render.preparePreviewInput)
      .mock.calls.map(([input]) => input);
    expect(reanalysisPreparedInputs).toHaveLength(3);
    expect(reanalysisPreparedInputs.find((input) => input.pageIndex === 2)).toMatchObject({
      replacements: [],
      interactionRevision: 1,
    });
    expect(
      renderPage.mock.calls
        .map(([input]) => input)
        .filter((input) => input.kind === "anonymized")
        .map((input) => input.pageIndex),
    ).toEqual([0, 1]);
    expect(renderPage.mock.calls[0]?.[0]).toMatchObject({ pageIndex: 0, replacements: [] });
    expect(renderPage.mock.calls.some(([input]) => input.pageIndex === 2)).toBe(false);

    await orchestrator.dispose();
  });

  it("renderFull attaches the same lineWords as the preview for the same page", async () => {
    // v1.7.1 -- el test del falso positivo del gate: sin esto, el repintado
    // de línea (ADR-058 §2-§6) podría quedar solo en el preview mientras el
    // PDF exportado sigue con el shrink-to-fit de §1, en silencio.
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

    const group = createEntityGroup({
      id: "group-line",
      // bbox angosto + "[DNI 01]" (8 caracteres): estimateTokenWidth lo hace
      // desbordar (ADR-057 §5), así que selectLineWords adjunta la vecina.
      members: [
        {
          occurrenceId: "occ-line",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 20, height: 12 },
          source: DetectionSource.Regex,
        },
      ],
    });
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    // El seed de GROUPING_FINISHED (ADR-044) ya disparó el único render
    // "preview" de este test para la página 0.
    const previewCall = (engines.render.renderPage as ReturnType<typeof vi.fn>).mock.calls.find(
      ([input]) => (input as { mode: string }).mode === "preview",
    );
    expect(previewCall).toBeDefined();
    const previewInput = previewCall![0] as {
      readonly replacements: ReadonlyArray<unknown>;
      readonly lineWords: ReadonlyArray<unknown> | undefined;
    };
    // No-vacuo: si esto viniera ausente o vacío, la comparación de abajo
    // pasaría igual sin haber probado nada.
    expect(previewInput.lineWords).toEqual([neighborWord]);

    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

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

    // Mismos reemplazos que recibió el preview: Orchestrator.md v1.7.1 pide
    // comparar "para la misma página/reemplazos", no dos implementaciones
    // que coincidan por casualidad.
    await exportCall.renderPageProvider.renderFull(
      0,
      previewInput.replacements,
      new AbortController().signal,
    );

    const fullCall = (engines.render.renderPage as ReturnType<typeof vi.fn>).mock.calls.find(
      ([input]) => (input as { mode: string }).mode === "full",
    );
    expect(fullCall).toBeDefined();
    const fullInput = fullCall![0] as { readonly lineWords: ReadonlyArray<unknown> | undefined };
    expect(fullInput.lineWords).toEqual(previewInput.lineWords);
    expect(fullInput.lineWords).toEqual([neighborWord]);
  });

  // ─── Mediación de la leyenda de marcadores (ADR-059 §5) ───

  it("renderLegend delegates to RenderEngine.renderLegendPages and returns its images", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const document = createDocument({ pages: [createPage({ index: 0, width: 595, height: 842 })] });
    wireHappyPathSpies(engines, bus, { pdfOutput: createPdfEngineOutput({ document }) });

    const legendImage = {
      bytes: new Uint8Array([1, 2, 3]).buffer,
      format: "png" as const,
      widthPx: 595,
      heightPx: 842,
    };
    vi.spyOn(engines.render, "renderLegendPages").mockResolvedValue([legendImage, legendImage]);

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
      includeMarkerLegend: true,
      filename: "out.pdf",
      output: "pdf-image" as const,
      pdfA: false,
    };
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });

    await vi.waitFor(() => {
      expect(engines.export.export).toHaveBeenCalled();
    });
    const exportCall = (engines.export.export as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      renderPageProvider: RenderPageProvider;
      userTypes: ReadonlyArray<unknown>;
    };
    // Sin tipos propios guardados ni del documento, el export no recibe ninguno.
    expect(exportCall.userTypes).toEqual([]);

    const rows = [{ prefixes: "DNI", typeName: "DNI", countLabel: "1 marcador" }];
    const result = await exportCall.renderPageProvider.renderLegend(
      rows,
      new AbortController().signal,
    );

    expect(engines.render.renderLegendPages).toHaveBeenCalledWith(
      rows,
      595,
      842,
      expect.anything(),
    );
    expect(result).toEqual([legendImage, legendImage]);
  });

  it("group events during detection accumulate without rendering", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);

    const group = createEntityGroup({
      id: "group-mid-detect",
      members: [
        {
          occurrenceId: "occ-1",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 1, y: 2, width: 3, height: 4 },
          source: DetectionSource.Regex,
        },
      ],
    });
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));
    vi.spyOn(engines.regex, "process").mockImplementation((input) => {
      // caso 26: el evento llega durante Detecting (pre-Ready) — se acumula
      // en el mapa retenido, sin disparar ningún render todavía.
      bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, {
        documentId: input.document.id,
        group,
      });
      expect(engines.render.renderPage).not.toHaveBeenCalled();
      bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: input.document.id,
        occurrenceCount: 1,
        durationMs: 1,
      });
      return Promise.resolve({
        documentId: input.document.id,
        occurrenceCount: 1,
        durationMs: 1,
      });
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    // El seed de GROUPING_FINISHED sí recoge el grupo acumulado durante detección.
    expect(engines.render.renderPage).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: "doc-1", pageIndex: 0, kind: "anonymized" }),
      expect.anything(),
    );
  });

  // ─── dispose() global (caso 17) ───

  it("dispose cleans all subscriptions and pools", async () => {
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

    expect(engines.pdf.dispose).toHaveBeenCalled();
    expect(engines.ocr.dispose).toHaveBeenCalled();
    expect(engines.regex.dispose).toHaveBeenCalled();
    expect(engines.ner.dispose).toHaveBeenCalled();
    expect(engines.grouping.dispose).toHaveBeenCalled();
    expect(engines.render.dispose).toHaveBeenCalled();
    expect(engines.export.dispose).toHaveBeenCalled();

    // Unsubscrito: emitir después de dispose() no debería ejecutar handlers del Orchestrator.
    expect(() =>
      bus.emit(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, { documentId: "doc-x" }),
    ).not.toThrow();
  });

  // ─── addManualEntity (ADR-061 §6, §10) ───

  it("addManualEntity produces a new group visible in the grouping snapshot", async () => {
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
    const { engines, orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(engines.grouping.getSnapshot("doc-1").groups).toHaveLength(0);

    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    const snapshot = engines.grouping.getSnapshot("doc-1");
    expect(snapshot.groups).toHaveLength(1);
    expect(snapshot.groups[0]).toMatchObject({ type: EntityType.Person });
    expect(snapshot.groups[0]?.members).toHaveLength(1);
  });

  it("adding an already-detected value merges instead of duplicating", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Contacto test@example.com fin",
          words: [
            createWord({ text: "Contacto", bbox: { x: 0, y: 0, width: 50, height: 12 } }),
            createWord({
              text: "test@example.com",
              bbox: { x: 55, y: 0, width: 100, height: 12 },
            }),
            createWord({ text: "fin", bbox: { x: 160, y: 0, width: 20, height: 12 } }),
          ],
        }),
      ],
    });
    const { engines, orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    // La detección automática (regex real) ya encuentra el email — es "un
    // valor ya detectado" antes de que el usuario lo agregue a mano.
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    const before = engines.grouping.getSnapshot("doc-1");
    expect(before.groups).toHaveLength(1);
    expect(before.groups[0]?.members).toHaveLength(1);

    await orchestrator.addManualEntity("doc-1", {
      value: "test@example.com",
      entityType: EntityType.Email,
    });

    // El dedup por identidad de ADR-038 §3 descarta la ocurrencia manual
    // (misma entityType/pageIndex/bbox/normalizedValue que la ya
    // registrada): ni grupo nuevo ni member nuevo, se fusiona en silencio.
    const after = engines.grouping.getSnapshot("doc-1");
    expect(after.groups).toHaveLength(1);
    expect(after.groups[0]?.id).toBe(before.groups[0]?.id);
    expect(after.groups[0]?.members).toHaveLength(1);
  });

  it("adding the same value twice is idempotent", async () => {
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
    const { engines, orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    await orchestrator.importDocument(createImportInput());

    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    const firstGroupId = engines.grouping.getSnapshot("doc-1").groups[0]?.id;

    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    const snapshot = engines.grouping.getSnapshot("doc-1");
    expect(snapshot.groups).toHaveLength(1);
    expect(snapshot.groups[0]?.id).toBe(firstGroupId);
    expect(snapshot.groups[0]?.members).toHaveLength(1);
  });

  // ─── addManualEntity return value (ADR-061 §6 errata, §10 bloque "PR 4c") ───

  it("addManualEntity with a value absent from the document returns occurrenceCount 0, does not throw, and creates no group", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Sin nada relevante",
          words: [
            createWord({ text: "Sin", bbox: { x: 0, y: 0, width: 20, height: 12 } }),
            createWord({ text: "nada", bbox: { x: 25, y: 0, width: 30, height: 12 } }),
            createWord({ text: "relevante", bbox: { x: 60, y: 0, width: 50, height: 12 } }),
          ],
        }),
      ],
    });
    const { engines, orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    const result = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    expect(result).toEqual({ occurrenceCount: 0, heldConflictIds: [], groupIds: [] });
    expect(engines.grouping.getSnapshot("doc-1").groups).toHaveLength(0);
  });

  it("addManualEntity with a value present N times returns occurrenceCount N, including when every occurrence merges by dedup and the group tree does not change", async () => {
    const document = createDocument({
      pageCount: 3,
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
          text: "Jose Perez",
          words: [
            createWord({
              text: "Jose",
              bbox: { x: 0, y: 0, width: 30, height: 12 },
              pageIndex: 1,
            }),
            createWord({
              text: "Perez",
              bbox: { x: 35, y: 0, width: 35, height: 12 },
              pageIndex: 1,
            }),
          ],
        }),
        createPage({
          index: 2,
          text: "Jose Perez",
          words: [
            createWord({
              text: "Jose",
              bbox: { x: 0, y: 0, width: 30, height: 12 },
              pageIndex: 2,
            }),
            createWord({
              text: "Perez",
              bbox: { x: 35, y: 0, width: 35, height: 12 },
              pageIndex: 2,
            }),
          ],
        }),
      ],
    });
    const { engines, orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    const first = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });

    const before = engines.grouping.getSnapshot("doc-1");
    expect(before.groups).toHaveLength(1);
    expect(before.groups[0]?.members).toHaveLength(3);
    expect(first).toEqual({
      occurrenceCount: 3,
      heldConflictIds: [],
      groupIds: [before.groups[0]!.id],
    });

    // Repetir el mismo agregado: findLiteral vuelve a encontrar las 3
    // apariciones (occurrenceCount 3), pero el dedup por identidad de
    // ADR-038 §3 las descarta todas -- el árbol de grupos no cambia. El
    // número sigue siendo 3, no "grupos nuevos" (ADR-061 §6 errata, punto 3).
    const second = await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: EntityType.Person,
    });
    expect(second).toEqual({
      occurrenceCount: 3,
      heldConflictIds: [],
      groupIds: [before.groups[0]!.id],
    });

    const after = engines.grouping.getSnapshot("doc-1");
    expect(after).toEqual(before);
  });

  // ─── findText (ADR-061 §8 errata, §10 bloque "PR 3d") ───

  it("findText does not alter the grouping snapshot", async () => {
    const document = createDocument({
      pageCount: 1,
      pages: [
        createPage({
          index: 0,
          text: "Jose Perez contacto test@example.com",
          words: [
            createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
            createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
            createWord({ text: "contacto", bbox: { x: 75, y: 0, width: 60, height: 12 } }),
            createWord({
              text: "test@example.com",
              bbox: { x: 140, y: 0, width: 100, height: 12 },
            }),
          ],
        }),
      ],
    });
    const { engines, orchestrator } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document }),
    );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    const before = engines.grouping.getSnapshot("doc-1");

    // Varias queries, todas con coincidencias — buscar no debe crear ni
    // fusionar grupos, a diferencia de addManualEntity con el mismo valor.
    expect(orchestrator.findText("doc-1", "Jose Perez")).not.toHaveLength(0);
    expect(orchestrator.findText("doc-1", "test@example.com")).not.toHaveLength(0);
    expect(orchestrator.findText("doc-1", "Jose Perez")).not.toHaveLength(0);

    expect(engines.grouping.getSnapshot("doc-1")).toEqual(before);
  });

  // ─── Funciones puras de tipos y formatos (1.1, caso 51, ADR-220 §3) ───

  it("format and user type functions are exported and work without a core", () => {
    const exported = {
      isUserEntityType,
      userTypeLabel,
      validateUserEntityType,
      getCatalog,
      validateFormat,
      testFormat,
      compareFormat,
      validateFormatsFile,
    };
    for (const fn of Object.values(exported)) expect(typeof fn).toBe("function");

    const type: UserEntityTypeDefinition = {
      id: "user:11111111-1111-4111-8111-111111111111",
      name: "Historia clínica",
    };
    expect(isUserEntityType(type.id)).toBe(true);
    expect(isUserEntityType(EntityType.DNI)).toBe(false);
    expect(userTypeLabel(type.name)).toBe("HISTORIA CLINICA");
    expect(validateUserEntityType(type, { country: "AR", existing: [] }).ok).toBe(true);
    expect(
      validateUserEntityType({ ...type, name: "Mujer" }, { country: "AR", existing: [] }).issues,
    ).toEqual([{ code: "label_taken" }]);

    expect(getCatalog("AR").length).toBeGreaterThan(0);

    const format: FormatDefinition = {
      id: "fmt:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Numero de historia",
      entityType: type.id,
      variants: [
        [
          { kind: "chars", charClass: "digit", min: 3, max: 3 },
          { kind: "separator", chars: ["-"], optional: false },
          { kind: "chars", charClass: "digit", min: 4, max: 4 },
        ],
      ],
      enabled: true,
    };
    expect(validateFormat(format, { userTypes: [type], existingFormats: [] }).ok).toBe(true);
    expect(testFormat(format, "123-4567")).toEqual([{ start: 0, end: 8 }]);
    expect(
      compareFormat(format, { country: "AR", baseFormats: [], userFormats: [], catalogRefs: [] }),
    ).toEqual({ identicalTo: null, overlaps: [] });
    expect(validateFormatsFile("{}", "AR")).toEqual({
      ok: false,
      issues: [{ code: "wrong_kind" }],
    });
  });
});

// ─── Una imagen suelta (ADR-239, Orchestrator.md §2 y §13 caso 4ter) ───

describe("Orchestrator — una imagen suelta pasa por el Convert Engine (ADR-239)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makeImageOrchestrator(): {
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
    });
    return { bus, engines, orchestrator };
  }

  it("an image is converted before PdfEngine and the intermediate PDF is retained", async () => {
    const { bus, engines, orchestrator } = makeImageOrchestrator();
    const intermediate = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 5, 6, 7, 8]).buffer;
    const stagesSeenByConvert: string[] = [];
    vi.mocked(engines.convert.convertImage).mockImplementation(() => {
      stagesSeenByConvert.push(orchestrator.getState("doc-1").stage);
      return Promise.resolve(createConvertOutput({ pdf: intermediate }));
    });
    const stages: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => stages.push(p.stage));
    const input = createImportInput({ name: "foto.png", buffer: PNG_BYTES });

    await orchestrator.importDocument(input);

    // Una copia del buffer, con el formato reconocido, todavía en Importing…
    expect(engines.convert.convertImage).toHaveBeenCalledTimes(1);
    const converted = vi.mocked(engines.convert.convertImage).mock.calls[0]?.[0];
    expect(converted).toMatchObject({ documentId: "doc-1", sourceFormat: "png" });
    expect(converted?.buffer).not.toBe(input.buffer);
    expect([...new Uint8Array(converted?.buffer ?? new ArrayBuffer(0))]).toEqual([
      ...new Uint8Array(PNG_BYTES),
    ]);
    expect(stagesSeenByConvert).toEqual([PipelineStage.Importing]);
    expect(stages.slice(0, 2)).toEqual([PipelineStage.Importing, PipelineStage.Extracting]);

    // …y el PDF Engine lee el PDF armado, con el sourceFormat original (ADR-238 §3).
    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
    const parsed = vi.mocked(engines.pdf.process).mock.calls[0]?.[0];
    expect(parsed).toMatchObject({ documentId: "doc-1", sourceFormat: "png" });
    expect([...new Uint8Array(parsed?.buffer ?? new ArrayBuffer(0))]).toEqual([
      ...new Uint8Array(intermediate),
    ]);
    expect(vi.mocked(engines.convert.convertImage).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(engines.pdf.process).mock.invocationCallOrder[0] ?? 0,
    );

    // Lo retenido es el PDF intermedio, no la imagen: es lo que carga Render (ADR-239 §2).
    expect(engines.render.loadDocument).toHaveBeenCalledTimes(1);
    const loaded = vi.mocked(engines.render.loadDocument).mock.calls[0];
    expect(loaded?.[0]).toBe("doc-1");
    expect([...new Uint8Array(loaded?.[1] ?? new ArrayBuffer(0))]).toEqual([
      ...new Uint8Array(intermediate),
    ]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("CONVERSION_PAGE_FINISHED becomes PIPELINE_PROGRESS in Importing", async () => {
    const { bus, engines, orchestrator } = makeImageOrchestrator();
    vi.mocked(engines.convert.convertImage).mockImplementation((input) => {
      for (const pageIndex of [0, 1, 2]) {
        bus.emit(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, {
          documentId: input.documentId,
          pageIndex,
          pageCount: 3,
        });
      }
      return Promise.resolve(createConvertOutput({ pageCount: 3 }));
    });
    const progress: Array<{ stage: string; current: number; total: number }> = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => {
      if (p.stage === PipelineStage.Importing) {
        progress.push({ stage: p.stage, current: p.current, total: p.total });
      }
    });

    await orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));

    expect(progress).toEqual([
      { stage: PipelineStage.Importing, current: 1, total: 3 },
      { stage: PipelineStage.Importing, current: 2, total: 3 },
      { stage: PipelineStage.Importing, current: 3, total: 3 },
    ]);
  });
});

// ─── Un Office y un Office cifrado (ADR-240, ADR-242, casos 4quater y 4quinquies) ───

describe("Orchestrator — un Office (ADR-240, ADR-242)", () => {
  it("an Office file is converted before PdfEngine with progress from 0 to 1", async () => {
    const { bus, engines, orchestrator } = createOfficeOrchestrator();
    const intermediate = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 5, 6, 7, 8]).buffer;
    const stagesSeenByConvert: string[] = [];
    vi.mocked(engines.convert.convertOffice).mockImplementation(() => {
      stagesSeenByConvert.push(orchestrator.getState("doc-1").stage);
      return Promise.resolve(createConvertOutput({ pdf: intermediate }));
    });
    const progress: Array<{ current: number; total: number }> = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => {
      if (p.stage === PipelineStage.Importing)
        progress.push({ current: p.current, total: p.total });
    });
    const buffer = await officeZip(XLSX_MAIN_TYPE);

    await orchestrator.importDocument(createImportInput({ name: "hoja.xlsx", buffer }));

    // Una copia del paquete, con el formato reconocido, todavía en `Importing`.
    expect(engines.convert.convertImage).not.toHaveBeenCalled();
    expect(engines.convert.convertOffice).toHaveBeenCalledTimes(1);
    const converted = vi.mocked(engines.convert.convertOffice).mock.calls[0]?.[0];
    expect(converted).toMatchObject({ documentId: "doc-1", sourceFormat: "xlsx" });
    expect(converted?.buffer).not.toBe(buffer);
    expect(stagesSeenByConvert).toEqual([PipelineStage.Importing]);
    // LibreOffice convierte el documento entero de una vez: de 0 a 1.
    expect(progress).toEqual([
      { current: 0, total: 1 },
      { current: 1, total: 1 },
    ]);
    // El PDF Engine lee el PDF armado con el `sourceFormat` original (ADR-238 §3).
    const parsed = vi.mocked(engines.pdf.process).mock.calls[0]?.[0];
    expect(parsed).toMatchObject({ documentId: "doc-1", sourceFormat: "xlsx" });
    expect([...new Uint8Array(parsed?.buffer ?? new ArrayBuffer(0))]).toEqual([
      ...new Uint8Array(intermediate),
    ]);
    // Lo retenido es el PDF: es lo que carga Render, y el `.xlsx` se soltó.
    const loaded = vi.mocked(engines.render.loadDocument).mock.calls[0];
    expect([...new Uint8Array(loaded?.[1] ?? new ArrayBuffer(0))]).toEqual([
      ...new Uint8Array(intermediate),
    ]);
    expect(orchestrator["retainedInputs"].get("doc-1")?.buffer).toBe(intermediate);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("an encrypted Office waits for retryWithPassword in Importing", async () => {
    const { bus, engines, orchestrator } = createOfficeOrchestrator();
    const encrypted = buildOle(["EncryptionInfo", "EncryptedPackage"]);
    const wordPackage = await officeZip(DOCX_MAIN_TYPE);
    vi.mocked(engines.convert.decryptOffice).mockImplementation((input) => {
      if (input.password === undefined)
        return Promise.reject(new OfficePasswordRequiredError(false));
      return Promise.resolve({ package: wordPackage });
    });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput({ buffer: encrypted }));

    // Primer intento, sin contraseña: espera en `Importing`, sin fallar ni despachar nada más.
    expect(vi.mocked(engines.convert.decryptOffice).mock.calls[0]?.[0].password).toBeUndefined();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Importing);
    expect(failedSpy).not.toHaveBeenCalled();
    expect(engines.convert.convertOffice).not.toHaveBeenCalled();
    expect(engines.pdf.process).not.toHaveBeenCalled();

    await orchestrator.retryWithPassword("doc-1", "abc");

    // Con la contraseña: el paquete en claro se reconoce y sigue como cualquier Office.
    expect(vi.mocked(engines.convert.decryptOffice).mock.calls[1]?.[0].password).toBe("abc");
    expect(engines.convert.convertOffice).toHaveBeenCalledTimes(1);
    expect(vi.mocked(engines.convert.convertOffice).mock.calls[0]?.[0]).toMatchObject({
      sourceFormat: "docx",
    });
    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
    expect(vi.mocked(engines.pdf.process).mock.calls[0]?.[0]).toMatchObject({
      sourceFormat: "docx",
    });
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(failedSpy).not.toHaveBeenCalled();
  });
});

describe("Orchestrator — la opción de la capa invisible al importar (ADR-245 §3)", () => {
  it("the import passes readHiddenLayer from the effective config (ADR-245)", async () => {
    // El default del Core es apagado (enmienda de ADR-245 §1, 2026-12-11).
    expect(createEngineConfig().ocr.readHiddenLayer).toBe(false);

    for (const readHiddenLayer of [false, true]) {
      const bus = createRealBus();
      const engines = createMockEngines();
      // Con la opción prendida el PDF Engine real manda la página al OCR; el doble no.
      const pdfOutput = createPdfEngineOutput({
        document: createDocument({
          pageCount: 1,
          pages: [createHiddenLayerPage(0, readHiddenLayer ? "aside" : "in-words")],
        }),
        textlessPages: readHiddenLayer ? [0] : [],
      });
      wireHappyPathSpies(engines, bus, { pdfOutput });
      const orchestrator = new PipelineOrchestrator({
        bus,
        logger: createMockLogger(),
        cache: new LruCache(),
        config: createEngineConfig({
          ocr: { ...createEngineConfig().ocr, readHiddenLayer },
        }),
        engines,
      });

      await orchestrator.importDocument(createImportInput());

      const pdfProcess = engines.pdf.process as ReturnType<typeof vi.fn>;
      expect(pdfProcess.mock.calls[0]?.[0].readHiddenLayer).toBe(readHiddenLayer);
      // Una página reconocida con la opción prendida va por la etapa de OCR; apagada, no.
      const ocrProcess = engines.ocr.processSession as ReturnType<typeof vi.fn>;
      expect(ocrProcess).toHaveBeenCalledTimes(readHiddenLayer ? 1 : 0);
    }
  });
});

describe("Orchestrator — export con pdf-text (ADR-244)", () => {
  it("a pdf-text export wires renderFullWithText and the exported pdf reader (ADR-244)", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    const neighborWord = createWord({
      text: "vecino",
      bbox: { x: 30, y: 0, width: 30, height: 12 },
    });
    const pageWords = [neighborWord];
    const document = createDocument({ pages: [createPage({ index: 0, words: pageWords })] });
    wireHappyPathSpies(engines, bus, { pdfOutput: createPdfEngineOutput({ document }) });
    const group = createEntityGroup({
      id: "group-line",
      members: [
        {
          occurrenceId: "occ-line",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 20, height: 12 },
          source: DetectionSource.Regex,
        },
      ],
    });
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());
    const encoded = {
      bytes: new Uint8Array([1]).buffer,
      format: "jpeg" as const,
      widthPx: 1,
      heightPx: 1,
    };
    const render = engines.render.renderPage as ReturnType<typeof vi.fn>;
    render.mockReset();
    render.mockResolvedValue({
      documentId: "doc-1",
      pageIndex: 0,
      kind: "anonymized",
      encoded,
      durationMs: 1,
      textVisibility: { status: "ok", visibleWordIndices: [0] },
    });
    const reread = [[createWord({ text: "vecino" })]];
    const readExported = vi.spyOn(engines.pdf, "readExportedText").mockResolvedValue(reread);

    const options = {
      imageFormat: "jpeg" as const,
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false as const,
      includeMarkerLegend: false,
      filename: "out.pdf",
      output: "pdf-text" as const,
      pdfA: false,
    };
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalled());

    const input = (engines.export.export as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      renderPageProvider: RenderPageProvider;
      exportedPdfReader?: {
        readText(buffer: ArrayBuffer, signal: AbortSignal): Promise<unknown>;
      };
    };
    const replacements = [
      {
        groupId: "group-line",
        occurrenceId: "occ-line",
        pageIndex: 0,
        bbox: { x: 0, y: 0, width: 20, height: 12 },
        originalValue: "valor",
        replacementValue: "[DNI 01]",
        mode: ReplacementMode.Placeholder,
      },
    ];
    const rendered = await input.renderPageProvider.renderFullWithText(
      0,
      replacements,
      pageWords,
      new AbortController().signal,
    );

    // Un solo trabajo render-page: la imagen y la prueba, con `visibilityWords` y el mismo `lineWords`.
    expect(render).toHaveBeenCalledTimes(1);
    const sent = render.mock.calls[0]?.[0] as {
      kind: string;
      mode: string;
      visibilityWords: unknown;
      lineWords: unknown;
    };
    expect(sent).toMatchObject({ kind: "anonymized", mode: "full" });
    expect(sent.visibilityWords).toEqual(pageWords);
    expect(sent.lineWords).toEqual([neighborWord]);
    expect(rendered).toEqual({
      image: encoded,
      textVisibility: { status: "ok", visibleWordIndices: [0] },
    });

    // La relectura llama a PdfEngine.readExportedText con una copia del buffer.
    const original = new Uint8Array([9, 8, 7]).buffer;
    const result = await input.exportedPdfReader?.readText(original, new AbortController().signal);
    expect(result).toEqual(reread);
    const received = readExported.mock.calls[0]?.[0] as ArrayBuffer;
    expect(Array.from(new Uint8Array(received))).toEqual([9, 8, 7]);
    expect(original.byteLength).toBe(3); // el original sigue entero
    expect(received).not.toBe(original);
    await orchestrator.dispose();
  });
});

describe("Orchestrator — el resumen del documento para la interfaz (ADR-249)", () => {
  it("getDocumentOverview mirrors the Document without words", async () => {
    const orchestrator = new PipelineOrchestrator({
      bus: createRealBus(),
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines: createMockEngines(),
    });
    const document = createDocument({
      sourceFormat: "docx",
      pageCount: 3,
      docxUnavailable: "align-failed",
      figureText: true,
      pages: [
        createPage({ index: 0, width: 612, height: 792, text: "Ana", hiddenLayerInWords: true }),
        createPage({ index: 1, width: 842, height: 595 }),
        createPage({ index: 2, width: 595, height: 842, origin: "unseen-text" }),
      ],
    });
    orchestrator["documents"].set("doc-1", document);

    const overview = orchestrator.getDocumentOverview("doc-1");

    expect(overview).toEqual({
      pageCount: 3,
      docxUnavailable: "align-failed",
      figureText: true,
      pages: [
        { width: 612, height: 792, hiddenLayerInWords: true },
        { width: 842, height: 595 },
        { width: 595, height: 842, origin: "unseen-text" },
      ],
    });
    // Sin las palabras ni el texto: solo lo que la interfaz necesita.
    for (const page of overview.pages) {
      expect(Object.keys(page)).not.toContain("words");
      expect(Object.keys(page)).not.toContain("text");
      expect(Object.keys(page)).not.toContain("hiddenLayer");
    }
    // Un documento sin los campos opcionales no los inventa.
    orchestrator["documents"].set("doc-2", createDocument({ id: "doc-2" }));
    const plain = orchestrator.getDocumentOverview("doc-2");
    expect(plain).toEqual({ pageCount: 1, pages: [{ width: 595, height: 842 }] });
    expect("docxUnavailable" in plain).toBe(false);
    expect("figureText" in plain).toBe(false);
    await orchestrator.dispose();
  });
});
