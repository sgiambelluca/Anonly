import {
  AnnotationKind,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  ReplacementMode,
  type Annotation,
  type EngineContext,
  type LoadDocumentPayload,
  type RasterizePagePayload,
  type RenderLegendPayload,
  type RenderPagePayload,
  type Replacement,
  type UnloadDocumentPayload,
  type WorkerInbound,
  type WorkerOutbound,
  type Word,
  REPLACEMENT_FONT_HEIGHT_RATIO,
} from "@anonly/shared";
import { getDocument } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

// `GlobalWorkerOptions` (además de `getDocument`): el describe de ADR-059 §5
// más abajo importa dinámicamente `../worker/entry.js`, que lo toca en su
// side-effect de módulo (`GlobalWorkerOptions.workerSrc = pdfWorkerUrl`,
// mismo mock que `worker-entry.test.ts`). El resto de este archivo solo usa
// `getDocument`, así que agregarlo acá no cambia ningún test existente.
vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: "" } }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "mock-render-worker-url" }));

import { RenderEngine } from "../render.engine.js";

import {
  createEngineContext,
  createEngineContextWithRealBus,
  createMockConfig,
  createMockPage,
  createMockPdfDocument,
  createRenderPageInput,
  createResolvedRenderBroadcastPool,
  createResolvedRenderDispatchPool,
  createValidBuffer,
  getCreatedCanvases,
  installOffscreenCanvasStub,
  makeAnnotation,
  makeLineRepaintScenario,
  makeMarkerLegendRow,
  measureStubTextWidth,
  makeMarkerLegendRows,
  makeReplacement,
  mockGetDocumentResult,
  readProtectedPdfFixtureBuffer,
  makeSampledImageData,
  resetCreatedCanvases,
  setConvertToBlobByteLength,
  setImageDataProvider,
  type DrawCall,
  type ResolvedRenderPool,
} from "./fixtures/test-helpers.js";

function readDispatchedInteractionRevision(payload: unknown): number {
  if (typeof payload !== "object" || payload === null || !("interactionRevision" in payload)) {
    return 0;
  }
  const value = (payload as { readonly interactionRevision?: unknown }).interactionRevision;
  return typeof value === "number" ? value : 0;
}

describe("RenderEngine — unit tests", () => {
  let engine: RenderEngine;
  let ctx: EngineContext;

  beforeEach(() => {
    vi.clearAllMocks();
    installOffscreenCanvasStub();
    resetCreatedCanvases();
    engine = new RenderEngine();
    ctx = createEngineContext();
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  it("original kind renders no replacements", async () => {
    const docId = "doc-original-only";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0, kind: "original", mode: "preview" }),
      ctx,
    );

    const [canvas] = getCreatedCanvases();
    expect(canvas).toBeDefined();
    // Sin annotations: el único call registrado es getImageData (ningún fill/stroke/texto).
    const drawOps = canvas!.calls.filter((c) => c.op !== "getImageData");
    expect(drawOps).toHaveLength(0);
  });

  it("preview geometry travels through worker cache and event", async () => {
    const docId = "doc-interaction-revisions-cache";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await engine.dispose();
    const serializingPool = {
      dispatch: async ({ run }: { run: () => Promise<unknown> }) => structuredClone(await run()),
      broadcast: async (_payload: unknown, run: () => Promise<unknown>) => [
        structuredClone(await run()),
      ],
    };
    engine = new RenderEngine(serializingPool);
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());
    const emit = vi.spyOn(ctx.bus, "emit");
    const input = (interactionRevision: number) =>
      createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision,
        replacements: [makeReplacement({ occurrenceId: "worker-occurrence" })],
      });

    const first = await engine.renderPage(input(4), ctx);
    expect(first.interactionGeometry).toEqual({
      revision: 4,
      scale: 1,
      wordPositions: [],
      coveredRegions: [expect.objectContaining({ occurrenceId: "worker-occurrence" })],
    });
    const firstPreview = [...emit.mock.calls]
      .reverse()
      .find((call) => call[1] === EngineEvents.PREVIEW_UPDATED)?.[2] as {
      interactionGeometry?: { revision: number; coveredRegions: ReadonlyArray<unknown> };
    };
    expect(firstPreview.interactionGeometry?.revision).toBe(4);
    expect(firstPreview.interactionGeometry).toEqual(first.interactionGeometry);
    const canvasCount = getCreatedCanvases().length;
    const cached = await engine.renderPage(input(4), ctx);
    expect(cached.interactionGeometry).toEqual(first.interactionGeometry);
    expect(getCreatedCanvases()).toHaveLength(canvasCount);
    const refreshed = await engine.renderPage(input(5), ctx);
    expect(refreshed.interactionGeometry?.revision).toBe(5);
    expect(getCreatedCanvases().length).toBeGreaterThan(canvasCount);
  });

  it("preview geometry follows revision scale supersede and eviction", async () => {
    const docId = "doc-interaction-revision-scale-eviction";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 2 })),
    );
    await engine.dispose();
    const cacheConfig = createMockConfig({
      render: { ...createMockConfig().render, cachePages: 1 },
    });
    ctx = createEngineContextWithRealBus({ config: cacheConfig });
    engine = new RenderEngine();
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());
    const render = (pageIndex: number, revision: number, scale: number, occurrenceId: string) =>
      engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex,
          kind: "anonymized",
          mode: "preview",
          interactionRevision: revision,
          scale,
          replacements: [makeReplacement({ occurrenceId })],
        }),
        ctx,
      );

    const first = await render(0, 1, 1, "revision-one");
    expect(first.interactionGeometry).toMatchObject({ revision: 1, scale: 1 });
    expect(first.interactionGeometry?.coveredRegions[0]?.occurrenceId).toBe("revision-one");
    const changed = await render(0, 2, 2, "revision-two");
    expect(changed.interactionGeometry).toMatchObject({ revision: 2, scale: 2 });
    expect(changed.interactionGeometry?.coveredRegions[0]?.occurrenceId).toBe("revision-two");

    await render(1, 0, 1, "other-page");
    const canvasCountAfterEviction = getCreatedCanvases().length;
    const afterEviction = await render(0, 2, 2, "revision-two");
    expect(getCreatedCanvases().length).toBeGreaterThan(canvasCountAfterEviction);
    expect(afterEviction.interactionGeometry).toEqual(changed.interactionGeometry);
  });

  it("full rendering cannot overwrite the remembered preview revision or content", async () => {
    const docId = "doc-full-does-not-replace-preview-input";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    ctx = createEngineContextWithRealBus();
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    await engine.renderPage(
      createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision: 9,
        replacements: [makeReplacement({ occurrenceId: "preview-occurrence" })],
      }),
      ctx,
    );
    await engine.renderPage(
      createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "full",
        replacements: [makeReplacement({ occurrenceId: "older-full-occurrence" })],
      }),
      ctx,
    );

    const previewUpdated = new Promise<{
      interactionGeometry?: {
        revision: number;
        coveredRegions: ReadonlyArray<{ occurrenceId: string }>;
      };
    }>((resolve) => {
      let unsubscribe = (): void => undefined;
      unsubscribe = ctx.bus.on(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, (payload) => {
        if (payload.documentId !== docId || payload.kind !== "anonymized") return;
        unsubscribe();
        resolve(payload);
      });
    });
    ctx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
      documentId: docId,
      pageIndices: [0],
      kind: "anonymized",
      mode: "preview",
    });

    const event = await previewUpdated;
    expect(event.interactionGeometry?.revision).toBe(9);
    expect(
      event.interactionGeometry?.coveredRegions.map(({ occurrenceId }) => occurrenceId),
    ).toContain("preview-occurrence");
    expect(
      event.interactionGeometry?.coveredRegions.map(({ occurrenceId }) => occurrenceId),
    ).not.toContain("older-full-occurrence");
  });

  it("preview interaction revision rejects invalid input before dispatch", async () => {
    const docId = "doc-invalid-interaction-revision-host";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());
    const dispatch = vi.spyOn(engine["pool"], "dispatch");
    for (const interactionRevision of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      1.5,
    ]) {
      const input = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision,
      });
      await expect(engine.renderPage(input, ctx)).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(() => engine.preparePreviewInput(input)).toThrow(InvalidInputError);
    }
    expect(dispatch).not.toHaveBeenCalled();
    await engine.renderPage(
      createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision: 0,
      }),
      ctx,
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("highlight border on original kind", async () => {
    const docId = "doc-highlight";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    await engine.renderPage(
      createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "original",
        mode: "preview",
        annotations: [
          makeAnnotation({
            kind: AnnotationKind.Highlight,
            bbox: { x: 5, y: 6, width: 40, height: 12 },
          }),
        ],
      }),
      ctx,
    );

    const [canvas] = getCreatedCanvases();
    const strokeCalls = canvas!.calls.filter((c) => c.op === "strokeRect");
    expect(strokeCalls).toHaveLength(1);
    expect(strokeCalls[0]!.args).toEqual([5, 6, 40, 12]);
    expect(strokeCalls[0]!.strokeStyle).toBe("#2563eb");
  });

  it("LRU cache evicts oldest when full", async () => {
    const docId = "doc-lru";
    const mockDoc = createMockPdfDocument({ pageCount: 3 });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    const smallCacheCtx = createEngineContext({
      config: createMockConfig({
        render: { previewScale: 1, fullScale: 2.08, jpegQuality: 0.85, cachePages: 2 },
      }),
    });
    await engine.init(smallCacheCtx);
    await engine.loadDocument(docId, createValidBuffer());

    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0 }),
      smallCacheCtx,
    );
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 1 }),
      smallCacheCtx,
    );
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 2 }),
      smallCacheCtx,
    );

    expect(engine["cache"].size).toBe(2);

    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;
    const callsBefore = getPageSpy.mock.calls.length;

    // La página 0 fue evictada (LRU, cachePages=2): re-renderizarla dispara un getPage nuevo.
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0 }),
      smallCacheCtx,
    );
    expect(getPageSpy.mock.calls.length).toBe(callsBefore + 1);
  });

  it("cache hit skips render", async () => {
    const docId = "doc-cache-hit";
    const mockDoc = createMockPdfDocument({ pageCount: 1 });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    const input = createRenderPageInput({ documentId: docId, pageIndex: 0 });
    const first = await engine.renderPage(input, ctx);
    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;
    expect(getPageSpy).toHaveBeenCalledTimes(1);

    const second = await engine.renderPage(input, ctx);
    expect(getPageSpy).toHaveBeenCalledTimes(1); // sin nueva llamada: cache hit
    // ADR-043: el cache interno guarda una entrada propia (`InternalCacheEntry`,
    // siempre con `encoded`) distinta de `RenderPageOutput` (público, `encoded`
    // opcional según `mode` — Render_Engine.md §10); un hit proyecta una copia
    // nueva (`toPublicOutput`) en cada llamada, así que ya no es la MISMA
    // referencia (antes de este PR el cache guardaba el propio
    // `RenderPageOutput` devuelto). Se verifica igualdad estructural en su
    // lugar — el invariante real de este test ("cache hit = sin re-render")
    // ya lo cubre la aserción de `getPageSpy` de arriba.
    expect(second).toStrictEqual(first);
  });

  it("cache key is sensitive to bbox: replacements equal in every field but bbox do not share a cache entry", async () => {
    const docId = "doc-cache-bbox";
    const mockDoc = createMockPdfDocument({ pageCount: 1 });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    const baseInput = {
      documentId: docId,
      pageIndex: 0,
      kind: "anonymized" as const,
      mode: "preview" as const,
    };
    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;

    await engine.renderPage(
      createRenderPageInput({
        ...baseInput,
        replacements: [makeReplacement({ bbox: { x: 10, y: 20, width: 100, height: 14 } })],
      }),
      ctx,
    );
    expect(getPageSpy).toHaveBeenCalledTimes(1);

    // Mismo groupId/occurrenceId/mode/replacementValue, solo cambia bbox.width:
    // sin este fix, hashPageContent los ve como el mismo contenido y el
    // segundo render sería un cache hit que devuelve el raster del primero.
    await engine.renderPage(
      createRenderPageInput({
        ...baseInput,
        replacements: [makeReplacement({ bbox: { x: 10, y: 20, width: 200, height: 14 } })],
      }),
      ctx,
    );
    expect(getPageSpy).toHaveBeenCalledTimes(2);
    expect(engine["cache"].size).toBe(2);
  });

  it("renderPages retries a page that fails once and continues after exhausting retries", async () => {
    const docId = "doc-retry";
    const mockDoc = createMockPdfDocument({
      pageCount: 1,
      pageFactory: () => ({
        getViewport: vi.fn(() => ({ width: 100, height: 100 })),
        render: vi.fn(() => ({ promise: Promise.reject(new Error("render boom")) })),
      }),
    });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    const outputs = await engine.renderPages(
      [
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "original",
          mode: "preview",
        }),
      ],
      ctx,
    );

    expect(outputs).toHaveLength(0);
    // MAX_RETRIES=1 → 2 intentos totales.
    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;
    expect(getPageSpy).toHaveBeenCalledTimes(2);
    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Render,
      EngineEvents.PREVIEW_PAGE_FAILED,
      expect.objectContaining({ documentId: docId, pageIndex: 0 }),
    );
    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Render,
      EngineEvents.RENDER_FINISHED,
      expect.objectContaining({ documentId: docId, pageIndices: [] }),
    );
  });

  it("renderPage with kind=anonymized paints redact/mask/placeholder/synthetic replacements", async () => {
    const docId = "doc-modes";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    await engine.renderPage(
      createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        replacements: [
          makeReplacement({
            groupId: "g1",
            occurrenceId: "o1",
            mode: ReplacementMode.Placeholder,
            replacementValue: "[DNI 01]",
          }),
        ],
      }),
      ctx,
    );

    const [canvas] = getCreatedCanvases();
    const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
    expect(fillTextCalls).toHaveLength(1);
    expect(fillTextCalls[0]!.args[0]).toBe("[DNI 01]");
  });

  // ─── ADR-058 §1 (Hito 10.5, PR 1): shrink-to-fit ───
  //
  // Test de propiedad exigido por Render_Engine.md §14 y ADR-058 §10 — "es la
  // aserción que representa la garantía de ADR-058 §1 y no puede quedar en
  // amarillo". Cubre las dos mitades de la cascada de una sola vez: (a) el
  // shrink-to-fit reduce el tamaño de fuente cuando hace falta, y (b)
  // `fillText` recibe siempre `maxWidth = bbox.width`. `DrawCall.drawnWidth`
  // (fixtures/test-helpers.ts) modela el clamp real que el spec de Canvas 2D
  // garantiza para `fillText(..., maxWidth)` — el ancho REALMENTE dibujado
  // nunca puede superar `maxWidth`, así que esta aserción no exime ningún
  // caso (ni siquiera cuando ni el piso de 8px alcanza): si `maxWidth`
  // dejara de viajar, `drawnWidth` volvería a ser el ancho natural
  // (potencialmente mayor a `width`) y el test fallaría de verdad.
  it("replacement text never exceeds its available width", async () => {
    const docId = "doc-shrink-property";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument({
          pageCount: 1,
          pageFactory: () => createMockPage({ width: 2000, height: 2000 }),
        }),
      ),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    const modes = [ReplacementMode.Mask, ReplacementMode.Synthetic, ReplacementMode.Placeholder];
    const tokenLengths = [1, 2, 4, 8, 16, 32, 64];
    const boxWidths = [1, 4, 10, 25, 60, 150, 400];
    const boxHeights = [3, 6, 10, 16, 24, 40];
    // ADR-086 §2(b) hizo que el piso de dibujo dependa de la escala, así que la
    // garantía dura de ADR-058 §1 —"nunca se dibuja fuera del ancho
    // disponible"— pasa a tener una dimensión más. Sin esto, la garantía nunca
    // se ejercitaba a `fullScale`, que es la escala del PDF exportado y donde
    // el piso vale 2,08 veces más.
    const scales = [1, 2.08];

    let combinationsChecked = 0;
    for (const mode of modes) {
      for (const length of tokenLengths) {
        for (const width of boxWidths) {
          for (const height of boxHeights) {
            for (const scale of scales) {
              resetCreatedCanvases();
              const text = "X".repeat(length);
              // `hashPageContent` (render.engine.ts) solo hashea
              // `groupId|occurrenceId|mode|replacementValue` — NO el `bbox`.
              // Sin un id único por combinación, dos combos con el mismo
              // (mode, length) pero distinto width/height colisionarían en el
              // cache LRU y el segundo saltaría el render (canvas vacío).
              const comboId = `${String(mode)}-${length}-${width}-${height}-${String(scale)}`;

              await engine.renderPage(
                createRenderPageInput({
                  documentId: docId,
                  pageIndex: 0,
                  kind: "anonymized",
                  mode: "preview",
                  scale,
                  replacements: [
                    makeReplacement({
                      groupId: `g-${comboId}`,
                      occurrenceId: `o-${comboId}`,
                      mode,
                      replacementValue: text,
                      bbox: { x: 0, y: 0, width, height },
                    }),
                  ],
                }),
                ctx,
              );

              const [canvas] = getCreatedCanvases();
              const fillTextCall = canvas!.calls.find((c) => c.op === "fillText");
              expect(fillTextCall).toBeDefined();
              // La garantía completa: el ancho REALMENTE dibujado nunca excede
              // el disponible, sin excepción para el piso de fuente mínima.
              const availablePx = width * scale;
              expect(fillTextCall!.drawnWidth).toBeLessThanOrEqual(availablePx);
              // Y la red de seguridad viajó con el valor correcto (si esto
              // fallara, `drawnWidth` de arriba dejaría de ser una garantía real).
              expect(fillTextCall!.args[3]).toBe(availablePx);
              combinationsChecked += 1;
            }
          }
        }
      }
    }

    // Guard contra un refactor que vacíe los arrays de arriba y deje esta
    // aserción pasando en verde sin haber comprobado ninguna combinación.
    // Duplicado desde ADR-086: la escala es la quinta dimensión.
    expect(combinationsChecked).toBeGreaterThan(1000);
  }, 30_000);

  // ─── Consumo de eventos del bus (checklist §15 item 14) ───
  // El bus mockeado (createEngineContext) no dispara handlers; se usa el bus
  // real (@anonly/event-system) para ejercitar la ruta de consumo end-to-end.

  it("RENDER_REQUESTED triggers a render for the requested pages", async () => {
    const docId = "doc-render-requested";
    const mockDoc = createMockPdfDocument({ pageCount: 1 });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    const realCtx = createEngineContextWithRealBus();
    await engine.init(realCtx);
    await engine.loadDocument(docId, createValidBuffer());

    realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
      documentId: docId,
      pageIndices: [0],
      mode: "preview",
      kind: "original",
    });

    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;
    await vi.waitFor(() => {
      expect(getPageSpy).toHaveBeenCalled();
    });
  });

  // ─── ADR-034 §3 ───

  it("preview mode output has no encoded field", async () => {
    const docId = "doc-preview-no-encoded";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    const output = await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0, kind: "original", mode: "preview" }),
      ctx,
    );

    expect(output.encoded).toBeUndefined();
  });

  // ─── ADR-037 §3 (Hito 10): cache por escala + límite por bytes ───

  it("cache key includes scale; different scales coexist", async () => {
    const docId = "doc-scale-cache";
    const mockDoc = createMockPdfDocument({ pageCount: 1 });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());
    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;

    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0, scale: 1 }),
      ctx,
    );
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0, scale: 2 }),
      ctx,
    );

    // Misma página/kind/mode, distinta escala: dos entradas separadas del LRU
    // (ADR-037 §3), no un cache hit cruzado.
    expect(engine["cache"].size).toBe(2);
    expect(getPageSpy).toHaveBeenCalledTimes(2);

    // Re-renderizar a escala 1 es cache hit: sin nueva llamada a getPage.
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0, scale: 1 }),
      ctx,
    );
    expect(getPageSpy).toHaveBeenCalledTimes(2);
  });

  it("cache evicts by PREVIEW_CACHE_MAX_BYTES in addition to cachePages", async () => {
    const docId = "doc-cache-bytes";
    // ADR-156: `estimateEntryBytes` cuenta `encoded.bytes.byteLength`, no
    // `imageData` (que la entrada interna ya no retiene) — el PNG de
    // juguete de `StubOffscreenCanvas#convertToBlob` es de 6 bytes fijos
    // sin importar el tamaño del canvas, así que el dominio del tamaño de
    // página no alcanza para ejercitar la eviction por bytes. Se fija el
    // tamaño codificado directo: 100.000.000 bytes (~95.4 MiB) por página,
    // mismos números que antes de ADR-156 (cuando los dominaba el
    // `ImageData` crudo de una página de 5000×5000).
    setConvertToBlobByteLength(100_000_000);
    const mockDoc = createMockPdfDocument({ pageCount: 3 });
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(mockDoc));
    // cachePages generoso: el único límite que debe disparar la eviction acá
    // es PREVIEW_CACHE_MAX_BYTES (200 MiB), no el límite por items.
    const largeCachePagesCtx = createEngineContext({
      config: createMockConfig({
        render: { previewScale: 1, fullScale: 2.08, jpegQuality: 0.85, cachePages: 1000 },
      }),
    });
    await engine.init(largeCachePagesCtx);
    await engine.loadDocument(docId, createValidBuffer());
    const getPageSpy = mockDoc["getPage"] as ReturnType<typeof vi.fn>;

    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0 }),
      largeCachePagesCtx,
    );
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 1 }),
      largeCachePagesCtx,
    );
    // 2 páginas ≈ 190.7 MiB acumulados: todavía por debajo del límite de 200 MiB.
    expect(engine["cache"].size).toBe(2);

    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 2 }),
      largeCachePagesCtx,
    );

    // 3 páginas ≈ 286 MiB > 200 MiB: se evictó la entrada más vieja (página 0),
    // dejando 2 páginas (~190.7 MiB), que ya no excede el límite.
    expect(engine["cache"].size).toBe(2);

    const callsBefore = getPageSpy.mock.calls.length;
    await engine.renderPage(
      createRenderPageInput({ documentId: docId, pageIndex: 0 }),
      largeCachePagesCtx,
    );
    // La página 0 ya no estaba cacheada (evictada por bytes): nueva llamada a getPage.
    expect(getPageSpy.mock.calls.length).toBe(callsBefore + 1);
  });

  // ─── ADR-065 §5 (Hito 10.8, PR6): rasterizePage con región ───

  it("rasterizePage with a region returns only the cropped image, encoded", async () => {
    const docId = "doc-rasterize-region";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument({
          pageCount: 1,
          pageFactory: () => createMockPage({ width: 200, height: 300 }),
        }),
      ),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    const region = { x: 20, y: 30, width: 50, height: 40 };
    // ADR-158 §1: EncodedPageImage — `widthPx`/`heightPx` en vez de `width`/`height`.
    const encoded = await engine.rasterizePage(docId, 0, 2, ctx, region);

    // tamaño = region × scale (Render_Engine.md §13 caso 30).
    expect(encoded.format).toBe("png");
    expect(encoded.widthPx).toBe(100); // 50 * scale(2)
    expect(encoded.heightPx).toBe(80); // 40 * scale(2)

    // El primer canvas creado sigue siendo el de la página completa (el
    // recorte se extrae de ahí con getImageData antes de codificarse aparte
    // en un segundo canvas, ADR-158 §1).
    const [canvas] = getCreatedCanvases();
    const getImageDataCall = canvas?.calls.find((call) => call.op === "getImageData");
    expect(getImageDataCall?.args).toEqual([40, 60, 100, 80]); // region.x/y/width/height * scale
  });

  it("rasterizePage without a region is unchanged", async () => {
    const docId = "doc-rasterize-no-region";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument({
          pageCount: 1,
          pageFactory: () => createMockPage({ width: 200, height: 300 }),
        }),
      ),
    );
    await engine.init(ctx);
    await engine.loadDocument(docId, createValidBuffer());

    // Garantía de no regresión (ADR-065 §5): sin `region`, el flujo OCR de
    // páginas textless que ya usa `rasterizePage` no se toca.
    const encoded = await engine.rasterizePage(docId, 0, 2, ctx);

    expect(encoded.format).toBe("png");
    expect(encoded.widthPx).toBe(400); // 200 * scale(2), página entera
    expect(encoded.heightPx).toBe(600);

    // ADR-158 §1: sin `region`, el kernel codifica el canvas directo
    // (`convertToBlob`) — nunca pasa por `getImageData`/`putImageData`, así
    // que sigue habiendo un único canvas, del tamaño de la página completa.
    const [canvas] = getCreatedCanvases();
    expect(canvas?.width).toBe(400);
    expect(canvas?.height).toBe(600);
    expect(canvas?.calls.some((call) => call.op === "getImageData")).toBe(false);
  });

  // ─── ADR-050 §2 + ADR-043 §5 (Hito 10, PR17.4): re-priming con password ───

  it("re-primed worker reloads a password-protected document", async () => {
    // El host retiene el password junto a `{ buffer, pageCount }`
    // (`RetainedDocument`, ADR-050 §2) únicamente para re-primear workers
    // nuevos/reemplazados (`reprimeWorkers`, ADR-043 §5) — el kernel nunca lo
    // ve dos veces (solo en la carga original). Se inyecta un pool con
    // `broadcast` espiado (estructural — el tipo interno `RenderJobPool` no
    // se exporta desde este paquete, mismo patrón que `IMMEDIATE_POOL` en
    // render.engine.ts) para observar el `LoadDocumentPayload` exacto que
    // `reprimeWorkers` envía a un worker nuevo/reemplazado.
    const docId = "doc-reprime-password";
    const broadcastPayloads: unknown[] = [];
    const spyPool = {
      dispatch: <T>(params: { readonly run: () => Promise<T> }): Promise<T> => params.run(),
      broadcast: async <T>(payload: unknown, run: () => Promise<T>): Promise<ReadonlyArray<T>> => {
        broadcastPayloads.push(payload);
        return [await run()];
      },
    };
    const pooledEngine = new RenderEngine(spyPool);
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 10 })),
    );
    await pooledEngine.init(ctx);

    const buffer = readProtectedPdfFixtureBuffer();
    await pooledEngine.loadDocument(docId, buffer, "test1234");
    const send = vi.fn(async (_payload: unknown): Promise<unknown> => ({ pageCount: 10 }));

    await pooledEngine.reprimeWorkers(send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: docId, buffer, password: "test1234" }),
    );

    await pooledEngine.dispose();
  });

  // ─── ADR-278: sin píxeles de vuelta y re-priming solo al worker nuevo ───

  it("full render does not carry raw pixels from the kernel", async () => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    const kernelResults: unknown[] = [];
    const pooledEngine = new RenderEngine({
      dispatch: async <T>(params: { readonly run: () => Promise<T> }): Promise<T> => {
        const result = await params.run();
        kernelResults.push(result);
        return result;
      },
      broadcast: async <T>(_payload: unknown, run: () => Promise<T>) => [await run()],
    });
    await pooledEngine.init(ctx);
    await pooledEngine.loadDocument("doc-no-pixels", createValidBuffer());

    const output = await pooledEngine.renderPage(
      createRenderPageInput({ documentId: "doc-no-pixels", pageIndex: 0, mode: "full" }),
      ctx,
    );

    expect(kernelResults).toHaveLength(1);
    expect(Object.keys(kernelResults[0] as object).sort()).toEqual(["degraded", "encoded"]);
    expect(output.encoded?.bytes.byteLength).toBeGreaterThan(0);

    await pooledEngine.dispose();
  });

  it("reprimeWorkers sends every open document only through the given sender", async () => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    const broadcast = vi.fn(async <T>(_payload: unknown, run: () => Promise<T>) => [await run()]);
    const pooledEngine = new RenderEngine({
      dispatch: <T>(params: { readonly run: () => Promise<T> }): Promise<T> => params.run(),
      broadcast,
    });
    await pooledEngine.init(ctx);
    const plain = createValidBuffer();
    const locked = createValidBuffer();
    await pooledEngine.loadDocument("doc-plain", plain);
    await pooledEngine.loadDocument("doc-locked", locked, "test1234");
    broadcast.mockClear();
    const sent: unknown[] = [];

    await pooledEngine.reprimeWorkers(async (payload) => {
      sent.push(payload);
      return { pageCount: 1 };
    });

    expect(sent).toStrictEqual([
      { documentId: "doc-plain", buffer: plain },
      { documentId: "doc-locked", buffer: locked, password: "test1234" },
    ]);
    expect(broadcast).not.toHaveBeenCalled();

    await pooledEngine.dispose();
  });

  // ─── ADR-055 §5 — tests de sobre, obligatorios ───
  //
  // A diferencia de `spyPool` (arriba, que delega en `params.run()`/el `run`
  // de `broadcast()` — el camino in-process real), `createResolvedRenderDispatchPool`/
  // `createResolvedRenderBroadcastPool` (fixtures/test-helpers.ts) IGNORAN el
  // método bajo prueba y resuelven directo con el valor dado — son los
  // únicos fakes de este paquete que cruzan de verdad el sobre
  // `COMPLETED.result` (ADR-055 Contexto §2). Sin ellos, ningún test
  // ejercita `decodeKernelRenderResult`/`decodeRasterizeResult`/
  // `decodeLoadDocumentResult`.
  describe("Sobre del dispatch/broadcast (ADR-055)", () => {
    beforeEach(() => {
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 3 })),
      );
    });

    it("renderPage decodes the bare COMPLETED.result posted by worker/entry.ts for render-page (no envelope, ADR-055 §2)", async () => {
      // worker/entry.ts:163 postea `result` pelado (el KernelRenderResult
      // que produce kernelRenderPage tal cual, sin sobre adicional). Este
      // fake reproduce exactamente eso.
      const remoteEncoded = {
        bytes: new Uint8Array([1, 2, 3]).buffer,
        format: "png",
        widthPx: 2,
        heightPx: 2,
      };
      const pool = createResolvedRenderDispatchPool({
        encoded: remoteEncoded,
        // ADR-062 §1: parte de la forma del `KernelRenderResult`. El guard lo
        // exige y NO tolera ausente — un veredicto de legibilidad ausente que
        // se leyera como "no hay nada degradado" es la mentira peligrosa que
        // ADR-055 §3 prohíbe devolver en silencio.
        degraded: [],
      });
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument("doc-envelope-render", createValidBuffer());

      const output = await pooledEngine.renderPage(
        createRenderPageInput({ documentId: "doc-envelope-render", pageIndex: 0, mode: "full" }),
        ctx,
      );

      // ADR-156/ADR-278: el output público no expone `imageData` en ningún
      // `mode`.
      expect(output.imageData).toBeUndefined();
      expect(output.encoded).toBe(remoteEncoded);

      await pooledEngine.dispose();
    });

    it("renderPage decodes the identical in-process shape (parity: render-page has no envelope, ADR-055 §2)", async () => {
      // En NER el sobre remoto (`{ spans }`) y la forma in-process son DOS
      // formas distintas que el decoder tiene que aceptar. En Render (como
      // en OCR) no hay tal distinción: `kernelRenderPage` (invocado directo
      // por IMMEDIATE_POOL cuando no hay pool real) y `worker/entry.ts`
      // (con pool real) producen la MISMA forma `KernelRenderResult`. Este
      // test usa el mismo fake con un valor "in-process" — bit a bit la
      // misma forma que el test de arriba — para demostrar explícitamente
      // esa paridad: el decoder no tiene (ni necesita) una rama especial
      // para un segundo caso.
      const inProcessEncoded = {
        bytes: new Uint8Array([9]).buffer,
        format: "jpeg",
        widthPx: 1,
        heightPx: 1,
      };
      const pool = createResolvedRenderDispatchPool({
        encoded: inProcessEncoded,
        degraded: [],
      });
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument("doc-envelope-parity-render", createValidBuffer());

      const output = await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: "doc-envelope-parity-render",
          pageIndex: 0,
          mode: "full",
        }),
        ctx,
      );

      // ADR-156/ADR-278: mismo criterio que el test de arriba.
      expect(output.imageData).toBeUndefined();
      expect(output.encoded).toBe(inProcessEncoded);

      await pooledEngine.dispose();
    });

    it("rasterizePage decodes the bare COMPLETED.result posted by worker/entry.ts for rasterize (EncodedPageImage pelado, ADR-158 §1/ADR-055 §2)", async () => {
      const remoteEncodedImage = {
        bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
        format: "png",
        widthPx: 2,
        heightPx: 1,
      };
      const pool = createResolvedRenderDispatchPool(remoteEncodedImage);
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument("doc-envelope-rasterize", createValidBuffer());

      const encoded = await pooledEngine.rasterizePage("doc-envelope-rasterize", 0, 1, ctx);

      expect(encoded).toBe(remoteEncodedImage);

      await pooledEngine.dispose();
    });

    it("rasterizePage decodes the identical in-process shape (parity, ADR-055 §2)", async () => {
      // Mismo razonamiento que el par de tests de renderPage arriba:
      // kernelRasterizePage produce la misma forma EncodedPageImage pelada
      // (ADR-158 §1) en ambos caminos.
      const inProcessEncodedImage = {
        bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
        format: "png",
        widthPx: 2,
        heightPx: 1,
      };
      const pool = createResolvedRenderDispatchPool(inProcessEncodedImage);
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument("doc-envelope-parity-rasterize", createValidBuffer());

      const encoded = await pooledEngine.rasterizePage("doc-envelope-parity-rasterize", 0, 1, ctx);

      expect(encoded).toBe(inProcessEncodedImage);

      await pooledEngine.dispose();
    });

    it("loadDocument decodes the bare COMPLETED.result posted by worker/entry.ts for load-document ({ pageCount }, ADR-055 §2)", async () => {
      // worker/entry.ts postea el `{ pageCount }` de kernelLoadDocument
      // pelado. broadcast() resuelve un array con un elemento por worker
      // "vivo" simulado — acá, uno solo.
      const pool = createResolvedRenderBroadcastPool([{ pageCount: 7 }]);
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);

      await pooledEngine.loadDocument("doc-envelope-load", createValidBuffer());

      expect(pooledEngine["documents"].get("doc-envelope-load")?.pageCount).toBe(7);

      await pooledEngine.dispose();
    });

    it("loadDocument decodes the identical in-process shape (parity, ADR-055 §2)", async () => {
      // Mismo razonamiento: kernelLoadDocument produce la misma forma
      // { pageCount } en ambos caminos — un segundo valor, misma forma.
      const pool = createResolvedRenderBroadcastPool([{ pageCount: 12 }]);
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);

      await pooledEngine.loadDocument("doc-envelope-parity-load", createValidBuffer());

      expect(pooledEngine["documents"].get("doc-envelope-parity-load")?.pageCount).toBe(12);

      await pooledEngine.dispose();
    });

    it("unloadDocument completes regardless of what broadcast resolves — the result is never consumed (ADR-055, operación 4/4)", async () => {
      // A diferencia de las tres operaciones de arriba, unloadDocument no
      // tiene decoder (ver el comentario de `unloadDocument` en
      // render.engine.ts): el `.then(() => {...})` que consume el resultado
      // de broadcast() no liga ningún parámetro, así que ninguna forma —
      // incluida basura evidente como un string suelto — puede hacerlo
      // fallar. Este pool discrimina por forma del payload (mismo criterio
      // que `worker/entry.ts#dispatchKernel`: "buffer" in payload → carga)
      // para que loadDocument, arriba en la misma prueba, siga funcionando
      // normalmente y unloadDocument reciba la basura.
      const pool: ResolvedRenderPool = {
        dispatch: (params) => params.run(),
        broadcast: (payload) => {
          const isLoad = typeof payload === "object" && payload !== null && "buffer" in payload;
          return Promise.resolve(isLoad ? [{ pageCount: 3 }] : ["basura-no-reconocida"]);
        },
      };
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument("doc-unload-garbage", createValidBuffer());

      await expect(pooledEngine.unloadDocument("doc-unload-garbage")).resolves.toBeUndefined();
      expect(pooledEngine["documents"].has("doc-unload-garbage")).toBe(false);

      await pooledEngine.dispose();
    });
  });

  // ─── ADR-058 §2-§6 + ADR-210 (1.0.x, Confianza): repintado de línea que mueve píxeles ───
  describe("repintado de línea que mueve píxeles (ADR-058 §2-§6, ADR-210)", () => {
    /**
     * Ancho de página (en puntos) que una palabra ocupa si la línea está
     * compuesta a 12 px — `8 × 2,08 × 0,64` redondeado, el tamaño al que una
     * caja de 8 pt a `fullScale` arranca a dibujar.
     *
     * Desde ADR-210 el kernel ya no calibra ninguna tipografía contra los
     * anchos de las vecinas (mueve sus píxeles), así que esto es solo geometría
     * plausible para los tests a escala 2,08. `makeLineRepaintScenario` no sirve
     * para eso: sus anchos salen de una fuente de 10 px, la de una caja de 14 pt
     * a escala 1.
     */
    const FULL_SCALE = 2.08;
    const anchoAFullScale = (text: string): number =>
      measureStubTextWidth(text, "12px sans-serif") / FULL_SCALE;

    const word = (text: string, x: number, width: number, height = 8, y = 10): Word => ({
      text,
      bbox: { x, y, width, height },
      pageIndex: 0,
      confidence: 1,
      source: "pdf",
    });

    /**
     * Renderiza una página de `width × height` pt con los reemplazos dados y
     * devuelve el output público (con su mapa de interacción) y las llamadas de
     * dibujo del canvas de ESE render. El `engine` ya tiene que estar inicializado.
     */
    async function renderRepaintPage(params: {
      readonly docId: string;
      readonly width: number;
      readonly height: number;
      readonly replacements: ReadonlyArray<Replacement>;
      readonly lineWords?: ReadonlyArray<Word>;
      readonly scale?: number;
    }): Promise<{
      readonly output: Awaited<ReturnType<RenderEngine["renderPage"]>>;
      readonly calls: ReadonlyArray<DrawCall>;
    }> {
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: params.width, height: params.height }),
          }),
        ),
      );
      await engine.loadDocument(params.docId, createValidBuffer());
      const canvasesBefore = getCreatedCanvases().length;
      const output = await engine.renderPage(
        createRenderPageInput({
          documentId: params.docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          ...(params.scale !== undefined ? { scale: params.scale } : {}),
          replacements: params.replacements,
          ...(params.lineWords !== undefined ? { lineWords: params.lineWords } : {}),
        }),
        ctx,
      );
      // El canvas de PÁGINA es el primero que crea el render; el siguiente es el
      // temporal de `encodeImageData`, que solo codifica.
      const canvas = getCreatedCanvases()[canvasesBefore];
      if (canvas === undefined) throw new Error("el render debía crear el canvas de página");
      return { output, calls: canvas.calls };
    }

    /** Tamaño de decisión de ADR-210 para una caja de `boxHeightPt` a `scale`. */
    const decisionSize = (boxHeightPt: number, scale = 1): number =>
      Math.max(8 * scale, boxHeightPt * scale * REPLACEMENT_FONT_HEIGHT_RATIO);

    it("line repaint does not trigger when the token fits (current path preserved)", async () => {
      // Reemplazo con una caja ANCHA (el token entra a tamaño de decisión) pero
      // con `lineWords` que, si el repintado se evaluara, cumplirían las
      // condiciones de activación (mismas vecinas que un escenario exitoso, ver
      // `makeLineRepaintScenario`). El punto del test: aunque las condiciones
      // estarían disponibles, el repintado NUNCA se evalúa porque el token
      // entra — "si el token entra, no se repinta nada" (ADR-058 §2). El camino
      // dibujado debe ser bit a bit el de antes: rectángulo blanco fijo, texto
      // CENTRADO, sin ninguna de las vecinas de `lineWords` tocada.
      const docId = "doc-repaint-fits";
      const scenario = makeLineRepaintScenario({
        replacement: { bbox: { x: 20, y: 10, width: 300, height: 14 } },
      });
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: scenario.pageWidth,
        height: scenario.pageHeight,
        replacements: [scenario.replacement],
        lineWords: scenario.lineWords,
      });

      const fillTextCalls = calls.filter((c) => c.op === "fillText");
      // Un solo fillText (el token, centrado) — ninguna vecina se dibuja.
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.args[0]).toBe(scenario.replacement.replacementValue);
      expect(fillTextCalls[0]!.args).toEqual([
        scenario.replacement.replacementValue,
        scenario.replacement.bbox.x + scenario.replacement.bbox.width / 2,
        scenario.replacement.bbox.y + scenario.replacement.bbox.height / 2,
        scenario.replacement.bbox.width,
      ]);
      // Fondo/texto de los colores FIJOS de siempre — no los muestreados
      // (que solo entran en juego cuando el repintado sí se ejecuta).
      const fillRectCalls = calls.filter((c) => c.op === "fillRect");
      expect(fillRectCalls).toHaveLength(1);
      expect(fillRectCalls[0]!.fillStyle).toBe("#ffffff");
      expect(fillTextCalls[0]!.fillStyle).toBe("#000000");
      // Ninguna llamada a getImageData más allá de la captura final del
      // raster (el muestreo de color de ADR-058 §4 y la lectura del renglón de
      // ADR-210 nunca se ejecutaron), y nada se pegó.
      expect(calls.filter((c) => c.op === "getImageData")).toHaveLength(1);
      expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(0);
    });

    it("token that does not fit with lineWords absent falls back without error", async () => {
      // Mismo espíritu que los tests de "shrink-to-fit" de ADR-058 §1 (PR1),
      // pero nombrado explícitamente por el spec (Render_Engine.md §14) para
      // documentar el contrato de ADR-058 §5: `lineWords` ausente nunca es un
      // error, el kernel cae al camino existente sin lanzar ni loguear nada
      // raro. Se verifica además que ni el muestreo de color de ADR-058 §4 ni
      // la lectura del renglón de ADR-210 se disparan (cero `getImageData`
      // extra: `planLineRepaint` falla la condición (a) antes de tocar el canvas).
      const docId = "doc-repaint-no-linewords";
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: 595,
        height: 842,
        replacements: [
          makeReplacement({
            mode: ReplacementMode.Placeholder,
            replacementValue: "[PERSONA MUY LARGA 01]",
            bbox: { x: 5, y: 5, width: 18, height: 14 },
          }),
        ],
        // `lineWords` deliberadamente ausente.
      });

      const fillTextCalls = calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      // Camino existente de PR1: `maxWidth` = bbox.width, nunca se derrama.
      expect(fillTextCalls[0]!.args[3]).toBe(18);
      expect(fillTextCalls[0]!.drawnWidth).toBeLessThanOrEqual(18);
      // Un único getImageData (la captura final del raster) y ningún pegado.
      expect(calls.filter((c) => c.op === "getImageData")).toHaveLength(1);
      expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(0);
    });

    // ── Los siete tests nuevos de la enmienda normativa de ADR-210 ──

    it("line repaint moves the neighbor pixels instead of redrawing text", async () => {
      // Escenario por defecto, escala 1:
      //   caja del dato {x:20, y:10, w:18, h:14}; "Garcia" x=42 w=36; "vive" x=82 w=24.
      //   tamaño de decisión = 14 × 0,64 = 8,96 px (SIN redondear);
      //   token "[PERSONA MUY LARGA 01]" = 22 × 8,96 × 0,6 = 118,27 px;
      //   delta = 100,27 → desplazamiento entero = 101 px.
      //   origen = x [ceil(42), ceil(106)) = [42, 106), y [10, 24) → 64 × 14.
      const docId = "doc-repaint-moves-pixels";
      const scenario = makeLineRepaintScenario();
      const reads: ImageData[] = [];
      setImageDataProvider((_x, _y, w, h) => {
        const image = makeSampledImageData({
          width: w,
          height: h,
          background: [255, 255, 255],
          ink: [0, 0, 0],
        });
        reads.push(image);
        return image;
      });
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: scenario.pageWidth,
        height: scenario.pageHeight,
        replacements: [scenario.replacement],
        lineWords: scenario.lineWords,
      });

      const gets = calls.filter((c) => c.op === "getImageData");
      // muestreo de la caja del dato + lectura del renglón + captura final.
      expect(gets.map((c) => c.args)).toEqual([
        [20, 10, 18, 14],
        [42, 10, 64, 14],
        [0, 0, scenario.pageWidth, scenario.pageHeight],
      ]);

      // Un único pegado, con LOS MISMOS píxeles que se leyeron (no una copia
      // reconstruida), corrido 101 px a la derecha y sin cambio vertical.
      const puts = calls.filter((c) => c.op === "putImageData");
      expect(puts).toHaveLength(1);
      expect(puts[0]!.args[0]).toBe(reads[1]);
      expect(puts[0]!.args.slice(1)).toEqual([42 + 101, 10]);
      expect(calls.filter((c) => c.op === "drawImage")).toHaveLength(0);

      // Ningún `fillText` dibuja una palabra vecina: solo el token.
      const fillTextCalls = calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.args[0]).toBe(scenario.replacement.replacementValue);
      for (const neighbor of scenario.lineWords) {
        expect(fillTextCalls.some((c) => c.args[0] === neighbor.text)).toBe(false);
      }
    });

    it("line repaint reads the pixels before erasing and pastes them after", async () => {
      // Orden normativo de la enmienda: 1) muestrear, 2) leer el origen,
      // 3) tapar, 4) pegar, 5) dibujar el token. La lectura va ANTES de tapar
      // porque tapar destruye lo que hay que mover.
      const docId = "doc-repaint-order";
      const scenario = makeLineRepaintScenario();
      setImageDataProvider((_x, _y, w, h) =>
        makeSampledImageData({
          width: w,
          height: h,
          background: [230, 230, 230],
          ink: [10, 10, 120],
        }),
      );
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: scenario.pageWidth,
        height: scenario.pageHeight,
        replacements: [scenario.replacement],
        lineWords: scenario.lineWords,
      });

      const ops = calls
        .map((c) => c.op)
        .filter((op) => ["getImageData", "fillRect", "putImageData", "fillText"].includes(op));
      expect(ops).toEqual([
        "getImageData", // 1. muestreo de tinta y fondo sobre la caja del dato
        "getImageData", // 2. lectura del rectángulo de origen
        "fillRect", //     3. tapado
        "putImageData", // 4. pegado
        "fillText", //     5. token
        "getImageData", //    captura final del raster
      ]);

      // Tapado: de `bbox.x` (20) a la derecha del origen más el desplazamiento
      // (106 + 101 = 207), sobre la banda entera, con el fondo muestreado.
      const erase = calls.find((c) => c.op === "fillRect")!;
      expect(erase.args).toEqual([20, 10, 207 - 20, 14]);
      expect(erase.fillStyle).toBe("rgb(230, 230, 230)");
      // El token, con la tinta muestreada.
      expect(calls.find((c) => c.op === "fillText")!.fillStyle).toBe("rgb(10, 10, 120)");
    });

    it("line repaint shifts by a whole number of pixels", async () => {
      // A escala 1,3 el desplazamiento exacto NO es entero:
      //   tamaño de decisión = 14 × 1,3 × 0,64 = 11,648 px;
      //   token = 22 × 11,648 × 0,6 = 153,75 px; caja = 18 × 1,3 = 23,4 px;
      //   delta = 130,35 px → `ceil` = 131. Ese mismo 131 tiene que ser el del
      //   pegado y el del mapa de interacción (en puntos: 131 / 1,3).
      const docId = "doc-repaint-whole-pixels";
      const scale = 1.3;
      const scenario = makeLineRepaintScenario();
      await engine.init(ctx);

      const { calls, output } = await renderRepaintPage({
        docId,
        width: scenario.pageWidth,
        height: scenario.pageHeight,
        replacements: [scenario.replacement],
        lineWords: scenario.lineWords,
        scale,
      });

      const font = `${decisionSize(14, scale)}px monospace, sans-serif`;
      const tokenWidthPx = measureStubTextWidth(scenario.replacement.replacementValue, font);
      const deltaPx = tokenWidthPx - scenario.replacement.bbox.width * scale;
      expect(Number.isInteger(deltaPx)).toBe(false); // el caso discrimina el redondeo
      const expectedShift = Math.ceil(deltaPx);
      expect(expectedShift).toBe(131);

      const sourceRead = calls.filter((c) => c.op === "getImageData")[1]!;
      const paste = calls.find((c) => c.op === "putImageData")!;
      const sourceX = sourceRead.args[0] as number;
      expect(sourceX).toBe(Math.ceil(42 * scale)); // 55: entero, nunca antes de la vecina
      expect(Number.isInteger(paste.args[1])).toBe(true);
      expect((paste.args[1] as number) - sourceX).toBe(expectedShift);

      // El tapado llega hasta la derecha del origen más ese mismo desplazamiento.
      const erase = calls.find((c) => c.op === "fillRect")!;
      const sourceRight = sourceX + (sourceRead.args[2] as number);
      expect((erase.args[0] as number) + (erase.args[2] as number)).toBeCloseTo(
        sourceRight + expectedShift,
        6,
      );

      // El mapa de interacción usa el MISMO desplazamiento entero.
      const positions = output.interactionGeometry?.wordPositions ?? [];
      expect(positions).toHaveLength(scenario.lineWords.length);
      for (const { sourceBbox, bbox } of positions) {
        expect(bbox.x - sourceBbox.x).toBeCloseTo(expectedShift / scale, 6);
        expect(bbox.x - sourceBbox.x).not.toBeCloseTo(deltaPx / scale, 3);
      }
    });

    it("line repaint decision does not depend on the render scale", async () => {
      // Con una medición lineal, el mismo renglón da la misma decisión a escala
      // 1, 1,3 y fullScale. La geometría está elegida para que el REDONDEO de
      // ADR-058 (`round(alto × 0,64)`) cambie la respuesta según la escala: a
      // escala 1 el tamaño de dibujo redondeado es 9 px (el token mide 32,4 y
      // "entra" en 33), a 1,3 es 12 px (43,2 contra 42,9: no entra). Sin
      // redondear, el token mide 33,41 / 43,43 / 69,49 contra 33 / 42,9 / 68,64:
      // no entra a ninguna escala.
      await engine.init(ctx);
      const height = 14.5;
      const token = "XXXXXX";
      const neighbors = [word("Hola", 57, 30, height), word("mundo", 91, 40, height)];
      const run = async (
        boxWidth: number,
        scale: number,
        docId: string,
      ): Promise<ReadonlyArray<DrawCall>> => {
        const { calls } = await renderRepaintPage({
          docId,
          width: 160,
          height: 60,
          scale,
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Mask,
              originalValue: "Juan",
              replacementValue: token,
              bbox: { x: 20, y: 10, width: boxWidth, height },
            }),
          ],
          lineWords: neighbors,
        });
        return calls;
      };

      for (const scale of [1, 1.3, FULL_SCALE]) {
        const repainted = await run(33, scale, `doc-repaint-scale-no-entra-${String(scale)}`);
        expect(repainted.filter((c) => c.op === "putImageData")).toHaveLength(1);
        const tokenCalls = repainted.filter((c) => c.op === "fillText");
        expect(tokenCalls).toHaveLength(1);
        expect(tokenCalls[0]!.args[1]).toBe(20 * scale); // anclado a la izquierda

        // La otra dirección: con 34 pt el token entra a TODAS las escalas
        // (33,41 ≤ 34; 43,43 ≤ 44,2; 69,49 ≤ 70,72) y no se repinta nada.
        const untouched = await run(34, scale, `doc-repaint-scale-entra-${String(scale)}`);
        expect(untouched.filter((c) => c.op === "putImageData")).toHaveLength(0);
        expect(untouched.filter((c) => c.op === "getImageData")).toHaveLength(1);
        const centered = untouched.filter((c) => c.op === "fillText");
        expect(centered).toHaveLength(1);
        expect(centered[0]!.args[1]).toBeCloseTo((20 + 34 / 2) * scale, 6); // centrado: camino de siempre
      }
    });

    it("line repaint draws the token with the font of its mode", async () => {
      // Familia de `placeholder` (`monospace, sans-serif`) y de `mask`/
      // `synthetic` (`sans-serif`), al tamaño de decisión SIN redondear (8,96,
      // no 9) y sin peso ni estilo: ningún candidato calibrado.
      await engine.init(ctx);
      const size = decisionSize(14);
      expect(Number.isInteger(size)).toBe(false);

      const cases = [
        {
          mode: ReplacementMode.Placeholder,
          value: "[PERSONA MUY LARGA 01]",
          family: "monospace, sans-serif",
        },
        { mode: ReplacementMode.Mask, value: "XX.XXX.XXX", family: "sans-serif" },
        { mode: ReplacementMode.Synthetic, value: "39.123.456", family: "sans-serif" },
      ] as const;
      for (const { mode, value, family } of cases) {
        const scenario = makeLineRepaintScenario({
          replacement: { mode, replacementValue: value },
        });
        const { calls } = await renderRepaintPage({
          docId: `doc-repaint-font-${mode}`,
          width: scenario.pageWidth,
          height: scenario.pageHeight,
          replacements: [scenario.replacement],
          lineWords: scenario.lineWords,
        });

        expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(1);
        const tokenCall = calls.filter((c) => c.op === "fillText").at(-1)!;
        expect(tokenCall.args[0]).toBe(value);
        expect(tokenCall.font).toBe(`${size}px ${family}`);
        expect(tokenCall.font).not.toMatch(/bold|italic/);
        // `maxWidth` = el ancho medido con esa fuente.
        expect(tokenCall.args[3]).toBeCloseTo(measureStubTextWidth(value, tokenCall.font!), 9);
      }
    });

    // ── Tests vigentes del repintado, adaptados ──

    // `fitsNaturally` mide contra el tamaño de DIBUJO, no contra la referencia
    // de ADR-086 §2(a). Los dos tests de acá abajo fijan ese sitio en sus dos
    // direcciones, y existen porque cambiarlo NO rompía ningún test: se probó
    // usar la referencia pura, quedó verde, y separaba dos cosas que hasta
    // ADR-086 eran la misma expresión.
    //
    // Por qué importa: si la condición mide con una fuente y el bucle arranca
    // con otra, `fitsNaturally === true` deja de implicar "se dibuja sin
    // aplastar". Con una caja de 8 pt a `fullScale` la referencia da 11,65 px y
    // el dibujo arranca en 16,64, así que un token podía declararse "entra a su
    // tamaño natural", saltear el repintado, dibujarse a 16,64 y ser aplastado
    // por `maxWidth` igual — y encima reportar `widthRatio === 1`.
    //
    // La geometría está elegida para discriminar las TRES variantes sobre el
    // mismo ancho disponible (28,8 px): con el tamaño de dibujo el token mide
    // 29,95 y no entra; con la referencia pura mide 20,97 y con el piso sin
    // escalar 21,60, y las dos entran. Solo la primera repinta.
    it("fitsNaturally mide contra el tamaño de dibujo: a fullScale un token que no entra repinta", async () => {
      const docId = "doc-fitsnaturally-positivo";
      const juanWidth = anchoAFullScale("Juan");
      const garciaWidth = anchoAFullScale("Garcia");
      const viveWidth = anchoAFullScale("vive");
      const garciaX = 20 + juanWidth + 4;
      const viveX = garciaX + garciaWidth + 4;
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: 150,
        height: 200,
        scale: FULL_SCALE,
        replacements: [
          makeReplacement({
            mode: ReplacementMode.Placeholder,
            originalValue: "Juan",
            replacementValue: "[X]",
            bbox: { x: 20, y: 10, width: juanWidth, height: 8 },
          }),
        ],
        lineWords: [word("Garcia", garciaX, garciaWidth), word("vive", viveX, viveWidth)],
      });

      // El repintado se activó: las vecinas se pegaron (no se volvieron a
      // escribir) y el token se dibujó una sola vez.
      expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(1);
      expect(calls.filter((c) => c.op === "fillText")).toHaveLength(1);
    });

    it("fitsNaturally mide contra el tamaño de dibujo: a fullScale un token que entra no repinta", async () => {
      const docId = "doc-fitsnaturally-negativo";
      // Caja holgada: el token entra incluso al tamaño de dibujo (16,64 px), así
      // que ADR-058 §2 manda no tocar nada — un solo `fillText`, centrado, y
      // ni una lectura ni un pegado de píxeles.
      //
      // Desde ADR-210 ya no hay una calibración que pueda rechazar el plan por
      // su cuenta: si `fitsNaturally` dejara de cortar, este test fallaría por
      // la razón correcta (se leería y se pegaría el renglón). Antes el
      // `originalValue` tenía que medir exactamente lo que la caja declaraba,
      // para que la condición (e) no enmascarara el resultado.
      const original = "Juan Carlos Diaz";
      const holgado = anchoAFullScale(original);
      const garciaWidth = anchoAFullScale("Garcia");
      const garciaX = 20 + holgado + 4;
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: 200,
        height: 200,
        scale: FULL_SCALE,
        replacements: [
          makeReplacement({
            mode: ReplacementMode.Placeholder,
            originalValue: original,
            replacementValue: "[X]",
            bbox: { x: 20, y: 10, width: holgado, height: 8 },
          }),
        ],
        lineWords: [word("Garcia", garciaX, garciaWidth)],
      });

      expect(calls.filter((c) => c.op === "fillText")).toHaveLength(1);
      expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(0);
      expect(calls.filter((c) => c.op === "getImageData")).toHaveLength(1);
    });

    // La decisión de repintar no depende de la escala (ADR-210 §7). Este test
    // se escribió contra una regresión de ADR-086 —el piso de fuente escalado se
    // había filtrado a la calibración y apagaba el repintado en el PDF
    // exportado, sin error y sin log—; sin calibración el mecanismo ya no
    // existe, y lo que se conserva es la garantía: en una caja de cuerpo de
    // texto (por debajo de ~11,4 pt) a `fullScale`, donde el piso escalado
    // muerde, el repintado SIGUE activándose. Los demás tests de este describe
    // corren a `previewScale: 1`, donde `8 × 1 = 8` y el piso escalado es
    // idéntico al absoluto.
    it("line repaint still activates at fullScale on a body-text box", async () => {
      const docId = "doc-repaint-fullscale";
      const anaWidth = anchoAFullScale("Ana");
      const garciaWidth = anchoAFullScale("Garcia");
      const viveWidth = anchoAFullScale("vive");
      const garciaX = 20 + anaWidth + 4;
      const viveX = garciaX + garciaWidth + 4;
      await engine.init(ctx);

      const { calls } = await renderRepaintPage({
        docId,
        width: 150,
        height: 200,
        scale: FULL_SCALE,
        replacements: [
          makeReplacement({
            mode: ReplacementMode.Placeholder,
            originalValue: "Ana",
            // 12 caracteres a 16,64 px = 119,8 px: no entra en los 21,6 px de la
            // caja, y su desplazamiento (99 px) cabe antes del margen derecho
            // (la corrida termina en el px 152 de 312).
            replacementValue: "[PERSONA 01]",
            bbox: { x: 20, y: 10, width: anaWidth, height: 8 },
          }),
        ],
        lineWords: [word("Garcia", garciaX, garciaWidth), word("vive", viveX, viveWidth)],
      });

      // Token + el renglón movido de una vez: el repintado se activó.
      expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(1);
      const fillTextCalls = calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.args[0]).toBe("[PERSONA 01]");
    });

    it("shift is uniform: relative distances between repainted words are preserved", async () => {
      // Todo el renglón se mueve como UN bloque de píxeles (un único
      // `putImageData`), así que el desplazamiento es uniforme por
      // construcción; el mapa de interacción (ADR-204) lo tiene que reflejar:
      // cada vecina corre exactamente lo mismo y las distancias entre ellas
      // (reposicionamiento, no re-maquetado — ADR-058 §2, Contexto §6) no cambian.
      const docId = "doc-repaint-uniform-shift";
      const scenario = makeLineRepaintScenario();
      await engine.init(ctx);

      const { calls, output } = await renderRepaintPage({
        docId,
        width: scenario.pageWidth,
        height: scenario.pageHeight,
        replacements: [scenario.replacement],
        lineWords: scenario.lineWords,
      });

      // Token + ninguna vecina reescrita; un solo bloque pegado.
      const fillTextCalls = calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.args[0]).toBe(scenario.replacement.replacementValue);
      expect(calls.filter((c) => c.op === "putImageData")).toHaveLength(1);

      // El token se dibuja en bbox.x exactamente — no lleva delta, es el ancla
      // (ADR-058 §2 paso 2: "dibujar el token en bbox.x").
      expect(fillTextCalls[0]!.args[1]).toBe(scenario.replacement.bbox.x);

      const positions = output.interactionGeometry?.wordPositions ?? [];
      expect(positions).toHaveLength(2);
      const [garcia, vive] = [...positions].sort((a, b) => a.sourceBbox.x - b.sourceBbox.x);
      const garciaShift = garcia!.bbox.x - garcia!.sourceBbox.x;
      const viveShift = vive!.bbox.x - vive!.sourceBbox.x;
      expect(garciaShift).toBe(101);
      expect(viveShift).toBeCloseTo(garciaShift, 6);
      expect(vive!.bbox.x - garcia!.bbox.x).toBeCloseTo(
        vive!.sourceBbox.x - garcia!.sourceBbox.x,
        6,
      );
    });
  });

  // ─── ADR-058 §7 (Hito 10.5, PR 6): aviso de degradación ───
  describe("aviso de degradación (ADR-058 §7)", () => {
    // Dos reemplazos con el mismo bbox.height (misma referencia, 28px:
    // `naturalReferenceSize(40) = 40 × 0.7`), sin `lineWords` (caen directo al
    // shrink-to-fit de PR1, nunca al repintado de línea). La única variable
    // entre los dos es el ancho disponible.
    //
    // **Cocientes re-derivados para el criterio de ADR-086** (razón de anchos,
    // umbral 0.5), porque los viejos describían la magnitud que ya no gobierna
    // la aserción: ancho natural = 5 chars × 28px × 0.6 = 84px, así que el
    // mild da 52/84 ≈ 0.619 (no marca) y el severo 31/84 ≈ 0.369 (marca). Los
    // veredictos coinciden con los del criterio viejo —17/28 ≈ 0.607 y
    // 10/28 ≈ 0.357 contra 0.6— pero por aritmética, no por diseño: el margen
    // del mild pasó de 0.007 a 0.119.
    it("Degraded annotation emitted only below DEGRADED_FONT_RATIO, not on every fallback", async () => {
      const docId = "doc-degraded-threshold";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-mild",
              occurrenceId: "o-mild",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              bbox: { x: 0, y: 0, width: 52, height: 40 },
            }),
            makeReplacement({
              groupId: "g-severe",
              occurrenceId: "o-severe",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              bbox: { x: 100, y: 0, width: 31, height: 40 },
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      // Los dos cayeron al shrink-to-fit (ninguno entraba a tamaño natural);
      // solo el severo cruzó el umbral, así que "cae al fallback" no alcanza
      // por sí solo para emitir el aviso.
      const degradedStrokes = canvas!.calls.filter(
        (c) => c.op === "strokeRect" && c.strokeStyle === "#f59e0b",
      );
      expect(degradedStrokes).toHaveLength(1);
      expect(degradedStrokes[0]!.args).toEqual([100, 0, 31, 40]);
    });

    it("same replacement yields the same degraded verdict across scales", async () => {
      // La invariancia a la escala (ADR-058 §7) es una propiedad del CÓMPUTO
      // de la razón, no del modo — por eso se ejercita con dos renders en
      // `mode: "preview"` a escalas distintas (1 y 2.08, la de `fullScale`),
      // en vez de comparar `preview` contra `full`: desde el fix de
      // preview-only, `full` nunca pinta el recuadro, y eso probaría otra
      // cosa (el gate de modo, cubierto en el test siguiente).
      const docId = "doc-degraded-scale-invariant";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      const degradingReplacement = makeReplacement({
        groupId: "g-scale-degraded",
        occurrenceId: "o-scale-degraded",
        mode: ReplacementMode.Mask,
        replacementValue: "AAAAA",
        bbox: { x: 0, y: 0, width: 31, height: 40 },
      });
      const mildReplacement = makeReplacement({
        groupId: "g-scale-mild",
        occurrenceId: "o-scale-mild",
        mode: ReplacementMode.Mask,
        replacementValue: "AAAAA",
        bbox: { x: 0, y: 0, width: 52, height: 40 },
      });

      const isDegraded = (calls: ReadonlyArray<DrawCall>): boolean =>
        calls.some((c) => c.op === "strokeRect" && c.strokeStyle === "#f59e0b");

      resetCreatedCanvases();
      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          scale: 1,
          replacements: [degradingReplacement],
        }),
        ctx,
      );
      const [scale1DegradingCanvas] = getCreatedCanvases();

      resetCreatedCanvases();
      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          scale: 2.08,
          replacements: [degradingReplacement],
        }),
        ctx,
      );
      const [scale208DegradingCanvas] = getCreatedCanvases();

      resetCreatedCanvases();
      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          scale: 1,
          replacements: [mildReplacement],
        }),
        ctx,
      );
      const [scale1MildCanvas] = getCreatedCanvases();

      resetCreatedCanvases();
      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          scale: 2.08,
          replacements: [mildReplacement],
        }),
        ctx,
      );
      const [scale208MildCanvas] = getCreatedCanvases();

      // El mismo reemplazo (bbox SIN escalar idéntico) da el mismo veredicto a
      // escala 1 y a escala 2.08 (la de `fullScale`, Contracts.md §6) —
      // `kernelRenderPage` mide tamaño natural y efectivo en el mismo espacio
      // ESCALADO (`scaleBbox`), así que la razón no depende de la escala
      // aunque los píxeles absolutos sí.
      expect(isDegraded(scale1DegradingCanvas!.calls)).toBe(true);
      expect(isDegraded(scale208DegradingCanvas!.calls)).toBe(true);
      expect(isDegraded(scale1MildCanvas!.calls)).toBe(false);
      expect(isDegraded(scale208MildCanvas!.calls)).toBe(false);
    });

    it("Degraded annotation is never painted in mode: full, regardless of severity", async () => {
      // ADR-058 §7 amendment (preview-only): el export es el archivo que un
      // tercero recibe, y hoy no hay ninguna afordancia (ADR-062 dejó la
      // marca del árbol fuera del hito) que le dé sentido a un recuadro de
      // aviso ahí. El veredicto se sigue calculando igual (test anterior);
      // lo que cambia es que `full` nunca lo pinta.
      const docId = "doc-degraded-full-suppressed";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "full",
          replacements: [
            makeReplacement({
              groupId: "g-full-severe",
              occurrenceId: "o-full-severe",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              bbox: { x: 100, y: 0, width: 31, height: 40 },
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const degradedStrokes = canvas!.calls.filter(
        (c) => c.op === "strokeRect" && c.strokeStyle === "#f59e0b",
      );
      expect(degradedStrokes).toHaveLength(0);
    });
  });

  // ─── ADR-086: el criterio pasa a medir el ancho, no la altura ───
  describe("criterio de degradación por razón de anchos (ADR-086)", () => {
    // **El test del defecto que motivó ADR-086.** Caja de cuerpo de texto
    // (12px de alto, escala 1) con un token largo: el panel lo dibuja como una
    // mancha ilegible y el criterio VIEJO daba veredicto vacío, porque
    // `naturalSizePx` y `finalSizePx` chocaban los dos contra el piso de 8px y
    // el cociente valía 1,00 por construcción. Si alguien revierte ADR-086,
    // este test es el que cae.
    it("un token largo en una caja de cuerpo de texto SÍ degrada", async () => {
      const docId = "doc-adr086-cuerpo";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-cuerpo",
              occurrenceId: "o-cuerpo",
              mode: ReplacementMode.Mask,
              // 40 caracteres sobre 40px de ancho útil: el texto tiene que
              // quedar al ~19% de su ancho natural para entrar.
              replacementValue: "A".repeat(40),
              bbox: { x: 0, y: 0, width: 40, height: 12 },
            }),
          ],
        }),
        ctx,
      );

      const payload = emitSpy.mock.calls.find(
        (call) => call[1] === EngineEvents.PREVIEW_UPDATED,
      )?.[2] as { degraded?: ReadonlyArray<Annotation> };
      expect(payload.degraded).toHaveLength(1);
      expect(payload.degraded![0]?.groupId).toBe("g-cuerpo");
    });

    // ADR-086 §3: la otra dirección, que es la que protege la señal. Un
    // placeholder normal apretado se lee perfecto y NO debe marcarse — con el
    // umbral viejo de 0,6 aplicado al criterio nuevo, sí se marcaría.
    it("un placeholder normal en una caja apretada NO degrada", async () => {
      const docId = "doc-adr086-falso-positivo";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-persona",
              occurrenceId: "o-persona",
              mode: ReplacementMode.Placeholder,
              // 12 caracteres, referencia 8.4px -> ancho natural 60.5px sobre
              // 35px disponibles = 0.578. Pasa 0.5 y no llega a 0.6: es
              // exactamente el caso que el umbral nuevo protege.
              replacementValue: "[PERSONA 01]",
              bbox: { x: 0, y: 0, width: 35, height: 12 },
            }),
            makeReplacement({
              groupId: "g-organizacion",
              occurrenceId: "o-organizacion",
              mode: ReplacementMode.Placeholder,
              // El segundo caso que ADR-086 "Validación" pide por nombre: 17
              // caracteres sobre 50px da 0.584, otra vez entre 0.5 y 0.6.
              replacementValue: "[ORGANIZACION 01]",
              bbox: { x: 100, y: 0, width: 50, height: 12 },
            }),
          ],
        }),
        ctx,
      );

      const payload = emitSpy.mock.calls.find(
        (call) => call[1] === EngineEvents.PREVIEW_UPDATED,
      )?.[2] as { degraded?: ReadonlyArray<Annotation> };
      expect(payload.degraded).toEqual([]);
    });

    // ADR-086 §2(b) sobre el CALL SITE, no sobre la función. El test puro de
    // `kernel.test.ts` le pasa el piso por parámetro, así que verifica que
    // `fitReplacementFontSized` lo respete — pero no que `paintReplacements` se
    // lo pase escalado, que es lo que §2(b) decide. Sin este test, borrar el
    // `* scale` del call site no rompe nada.
    it("el piso de dibujo llega escalado al fitting: a escala 2 no se dibuja a 8px", async () => {
      const docId = "doc-adr086-piso-call-site";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          scale: 2,
          replacements: [
            makeReplacement({
              groupId: "g-piso",
              occurrenceId: "o-piso",
              mode: ReplacementMode.Mask,
              // Largo suficiente para que el bucle llegue hasta el piso.
              replacementValue: "A".repeat(40),
              bbox: { x: 0, y: 0, width: 40, height: 12 },
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const fillTextCall = canvas!.calls.find((c) => c.op === "fillText");
      expect(fillTextCall).toBeDefined();
      const sizePx = Number(/^([\d.]+)px/.exec(fillTextCall!.font ?? "")?.[1] ?? 0);
      // Piso escalado = 8 × 2. Con el piso absoluto esto daría 8: la mitad del
      // tamaño en pantalla para la misma decisión visual.
      expect(sizePx).toBeGreaterThanOrEqual(16);
    });

    // ADR-086 §2: invariancia EXACTA, incluyendo el fondo del bucle — que es
    // el régimen que el test de invariancia de ADR-058 §7 nunca tocó, porque
    // usa cajas de 40px. Acá la caja es de 12px y el piso muerde en todas las
    // escalas: es donde la propiedad se rompía.
    it("el veredicto es idéntico a toda escala, también cuando el bucle toca el piso", async () => {
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);

      const veredictos: boolean[] = [];
      for (const scale of [0.5, 1, 2, 4]) {
        const docId = `doc-adr086-escala-${String(scale)}`;
        vi.mocked(getDocument).mockReturnValue(
          mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
        );
        await engine.loadDocument(docId, createValidBuffer());
        const emitSpy = vi.spyOn(ctx.bus, "emit");

        await engine.renderPage(
          createRenderPageInput({
            documentId: docId,
            pageIndex: 0,
            kind: "anonymized",
            mode: "preview",
            scale,
            replacements: [
              makeReplacement({
                groupId: "g-escala",
                occurrenceId: "o-escala",
                mode: ReplacementMode.Mask,
                replacementValue: "A".repeat(40),
                bbox: { x: 0, y: 0, width: 40, height: 12 },
              }),
            ],
          }),
          ctx,
        );

        const payload = emitSpy.mock.calls.find(
          (call) => call[1] === EngineEvents.PREVIEW_UPDATED,
        )?.[2] as { degraded?: ReadonlyArray<Annotation> };
        veredictos.push((payload.degraded ?? []).length > 0);
        emitSpy.mockRestore();
      }

      // Las cuatro escalas coinciden. Con el criterio viejo, esta misma caja
      // daba `false` a escala 1 y `true` a escala 2.
      expect(veredictos).toEqual([true, true, true, true]);
    });
  });

  // ─── ADR-062: el veredicto sale del kernel y viaja en PREVIEW_UPDATED ───
  //
  // Los cuatro tests que `Render_Engine.md` §14 exige por nombre. Los de
  // arriba prueban que el veredicto se CALCULA y se pinta; éstos prueban que
  // SALE — que es lo que hasta ADR-062 no pasaba: el kernel lo computaba y lo
  // tiraba.
  describe("PREVIEW_UPDATED.degraded (ADR-062)", () => {
    function previewPayloads(
      emitSpy: MockInstance<EngineContext["bus"]["emit"]>,
    ): ReadonlyArray<{ readonly kind: string; readonly degraded?: ReadonlyArray<Annotation> }> {
      return emitSpy.mock.calls
        .filter((call) => call[1] === EngineEvents.PREVIEW_UPDATED)
        .map((call) => call[2] as { kind: string; degraded?: ReadonlyArray<Annotation> });
    }

    // El mismo par mild/severe del umbral, pero mirando el EVENTO en vez del
    // canvas: solo el severo entra al array, y entra con la identidad puesta
    // (`groupId` + `occurrenceId`), que es lo que la UI necesita para saber
    // QUÉ grupo marcar — sin eso el veredicto sería un booleano de página.
    it("PREVIEW_UPDATED carries the Degraded annotations of that render, with groupId and occurrenceId", async () => {
      const docId = "doc-degraded-event";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-mild",
              occurrenceId: "o-mild",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              bbox: { x: 0, y: 0, width: 52, height: 40 },
            }),
            makeReplacement({
              groupId: "g-severe",
              occurrenceId: "o-severe",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              bbox: { x: 100, y: 0, width: 31, height: 40 },
            }),
          ],
        }),
        ctx,
      );

      const [payload] = previewPayloads(emitSpy);
      expect(payload!.degraded).toHaveLength(1);
      // El `occurrenceId` del nombre del test viaja en `Annotation.id`:
      // `Annotation` (Contracts.md §5) no tiene un campo `occurrenceId`, y el
      // kernel pone ahí el de la ocurrencia (`id: replacement.occurrenceId`).
      // La identidad que la UI necesita está completa igual.
      expect(payload!.degraded![0]).toMatchObject({
        groupId: "g-severe",
        id: "o-severe",
        kind: AnnotationKind.Degraded,
      });
    });

    // ADR-062 §2: ni ausente por accidente ni poblado. La UI lee
    // `degraded ?? []` y no distingue las dos formas, pero el emisor tiene que
    // ser consistente igual — si un render limpio omitiera el campo, la
    // ausencia dejaría de significar "no hay problema" y pasaría a significar
    // "depende de quién emitió".
    it("a render without degradation emits an empty degraded array", async () => {
      const docId = "doc-degraded-none";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-holgado",
              occurrenceId: "o-holgado",
              mode: ReplacementMode.Mask,
              replacementValue: "A",
              bbox: { x: 0, y: 0, width: 300, height: 40 },
            }),
          ],
        }),
        ctx,
      );

      const [payload] = previewPayloads(emitSpy);
      expect(payload!.degraded).toEqual([]);
    });

    // **El test del modo de falla** (ADR-062 §4/§8). `emitPreviewUpdated` corre
    // también en el cache HIT, así que si el veredicto no viviera en la entrada
    // del cache el hit emitiría vacío: la marca de la UI se apagaría sola al
    // volver a una página ya vista y reaparecería al invalidar el cache, sin
    // ninguna causa visible para el usuario. Si algún otro test de ADR-062
    // falla, éste tiene que seguir valiendo.
    it("a cache hit emits the same degraded as the miss that populated it", async () => {
      const docId = "doc-degraded-cache-hit";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      const input = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        replacements: [
          makeReplacement({
            groupId: "g-severe",
            occurrenceId: "o-severe",
            mode: ReplacementMode.Mask,
            replacementValue: "AAAAA",
            bbox: { x: 100, y: 0, width: 31, height: 40 },
          }),
        ],
      });

      await engine.renderPage(input, ctx);
      await engine.renderPage(input, ctx);

      const payloads = previewPayloads(emitSpy);
      expect(payloads).toHaveLength(2);
      // El segundo es el hit: mismo veredicto, no vacío.
      expect(payloads[1]!.degraded).toEqual(payloads[0]!.degraded);
      expect(payloads[1]!.degraded).toHaveLength(1);
    });

    // ADR-062 §3: el panel original se renderiza SIN reemplazos, así que su
    // veredicto es vacío por construcción. Que lo sea de verdad es lo que le
    // permite al puente de la UI descartarlo sin perder información.
    it('a render with kind "original" emits an empty degraded array', async () => {
      const docId = "doc-degraded-original";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "original",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-severe",
              occurrenceId: "o-severe",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              bbox: { x: 100, y: 0, width: 31, height: 40 },
            }),
          ],
        }),
        ctx,
      );

      const [payload] = previewPayloads(emitSpy);
      expect(payload!.kind).toBe("original");
      expect(payload!.degraded).toEqual([]);
    });
  });

  // ─── ADR-066 §7 (Hito 10.8, paso 3): reemplazo sobre bbox rotado ───
  describe("reemplazo sobre bbox rotado (ADR-066 §7)", () => {
    it("replacement over a rotated bbox is drawn rotated", async () => {
      const docId = "doc-rotated-90";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: 600, height: 850 }),
          }),
        ),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      // Mismas medidas que la firma de ADR-066 §7/Contexto §5 (franja 16×173).
      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Mask,
              replacementValue: "XX/XX/XXXX",
              bbox: { x: 30, y: 269, width: 16, height: 173, rotation: 90 },
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const ops = canvas!.calls.map((c) => c.op);
      const saveIdx = ops.indexOf("save");
      const translateIdx = ops.indexOf("translate");
      const rotateIdx = ops.indexOf("rotate");
      const fillTextIdx = ops.indexOf("fillText");
      const restoreIdx = ops.indexOf("restore");
      expect(saveIdx).toBeGreaterThanOrEqual(0);
      expect(saveIdx).toBeLessThan(translateIdx);
      expect(translateIdx).toBeLessThan(rotateIdx);
      expect(rotateIdx).toBeLessThan(fillTextIdx);
      expect(fillTextIdx).toBeLessThan(restoreIdx);

      expect(canvas!.calls[translateIdx]!.args).toEqual([30 + 16 / 2, 269 + 173 / 2]);
      expect(canvas!.calls[rotateIdx]!.args).toEqual([-Math.PI / 2]);
      // Dibuja centrado en (0,0), local al frame ya rotado — no en las
      // coordenadas de página del bbox.
      expect(canvas!.calls[fillTextIdx]!.args).toEqual(["XX/XX/XXXX", 0, 0, 173]);
    });

    it("shrink-to-fit measures against the long axis when rotated", async () => {
      const docId = "doc-rotated-long-axis";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: 600, height: 850 }),
          }),
        ),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      // 20 caracteres: a bbox.width=16 (tamaño natural 11px, `replacementFontSize(16)`)
      // el ancho medido es 20*11*0.6=132 — entra en bbox.height=173 (el eje
      // largo) pero NUNCA entraría en bbox.width=16 (el eje corto), ni al
      // piso de 8px (20*8*0.6=96 > 16). Que el tamaño final quede en el
      // NATURAL de 11px (sin ningún encogido) es la prueba de que el eje
      // usado fue height, no width.
      const text = "X".repeat(20);
      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Mask,
              replacementValue: text,
              bbox: { x: 30, y: 269, width: 16, height: 173, rotation: 90 },
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const fillTextCall = canvas!.calls.find((c) => c.op === "fillText")!;
      expect(fillTextCall.font).toBe(
        `${String(Math.max(8, Math.round(16 * REPLACEMENT_FONT_HEIGHT_RATIO)))}px sans-serif`,
      );
      expect(fillTextCall.args).toEqual([text, 0, 0, 173]);
      expect(fillTextCall.drawnWidth).toBeLessThanOrEqual(173);
    });

    it("replacement without rotation is drawn exactly as before", async () => {
      const docId = "doc-no-rotation-baseline";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: 300, height: 200 }),
          }),
        ),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Placeholder,
              replacementValue: "[DNI 01]",
              bbox: { x: 10, y: 20, width: 100, height: 14 }, // rotation ausente
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      // El branch rotado de ADR-066 §7 nunca se toca sin `rotation`: si
      // alguien lo activara por error para el camino horizontal, este
      // assert (no solo "no explota") lo detecta.
      expect(
        canvas!.calls.some(
          (c) => c.op === "save" || c.op === "translate" || c.op === "rotate" || c.op === "restore",
        ),
      ).toBe(false);

      const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.font).toBe(
        `${String(Math.max(8, Math.round(14 * REPLACEMENT_FONT_HEIGHT_RATIO)))}px monospace, sans-serif`,
      );
      expect(fillTextCalls[0]!.args).toEqual(["[DNI 01]", 10 + 100 / 2, 20 + 14 / 2, 100]);
    });

    it("rotated replacement never draws outside its bbox", async () => {
      const docId = "doc-rotated-property";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: 2000, height: 2000 }),
          }),
        ),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      const rotations = [90, 270] as const;
      const modes = [ReplacementMode.Mask, ReplacementMode.Synthetic, ReplacementMode.Placeholder];
      const tokenLengths = [1, 2, 8, 32, 64];
      const shortAxisPx = [1, 4, 16, 40]; // bbox.width (el eje corto, rotado)
      const longAxisPx = [3, 60, 173, 400]; // bbox.height (el eje largo, disponible)

      let combinationsChecked = 0;
      for (const rotation of rotations) {
        for (const mode of modes) {
          for (const length of tokenLengths) {
            for (const width of shortAxisPx) {
              for (const height of longAxisPx) {
                resetCreatedCanvases();
                const text = "X".repeat(length);
                const comboId = `${rotation}-${String(mode)}-${length}-${width}-${height}`;

                await engine.renderPage(
                  createRenderPageInput({
                    documentId: docId,
                    pageIndex: 0,
                    kind: "anonymized",
                    mode: "preview",
                    replacements: [
                      makeReplacement({
                        groupId: `g-${comboId}`,
                        occurrenceId: `o-${comboId}`,
                        mode,
                        replacementValue: text,
                        bbox: { x: 0, y: 0, width, height, rotation },
                      }),
                    ],
                  }),
                  ctx,
                );

                const [canvas] = getCreatedCanvases();
                const fillTextCall = canvas!.calls.find((c) => c.op === "fillText");
                expect(fillTextCall).toBeDefined();
                // Caso 25 + caso 31: nada se dibuja fuera del rectángulo —
                // acá el eje que importa es el largo (bbox.height), el eje
                // rotado sobre el que mide el shrink-to-fit.
                expect(fillTextCall!.drawnWidth).toBeLessThanOrEqual(height);
                expect(fillTextCall!.args[3]).toBe(height);
                combinationsChecked += 1;
              }
            }
          }
        }
      }

      // Guard contra un refactor que vacíe los arrays de arriba y deje esta
      // aserción pasando en verde sin haber comprobado ninguna combinación.
      expect(combinationsChecked).toBeGreaterThan(200);
    });

    it("rotation 180 is not rotated", async () => {
      const docId = "doc-rotation-180";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: 300, height: 300 }),
          }),
        ),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Placeholder,
              replacementValue: "[DNI 01]",
              bbox: { x: 10, y: 20, width: 100, height: 14, rotation: 180 },
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      expect(
        canvas!.calls.some(
          (c) => c.op === "save" || c.op === "translate" || c.op === "rotate" || c.op === "restore",
        ),
      ).toBe(false);

      // 180 cae al camino sin intercambiar ejes: misma caja que en 0°,
      // medida contra bbox.width — no bbox.height, el eje que se usaría si
      // 180 rotara igual que 90/270.
      const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.font).toBe(
        `${String(Math.max(8, Math.round(14 * REPLACEMENT_FONT_HEIGHT_RATIO)))}px monospace, sans-serif`,
      );
      expect(fillTextCalls[0]!.args).toEqual(["[DNI 01]", 10 + 100 / 2, 20 + 14 / 2, 100]);
    });
  });

  // ─── ADR-074 §4-§6 (Hito 10.9, PR 9): unidades de pintado por fragmento ───
  describe("fragments — unidades de pintado (ADR-074 §4-§6)", () => {
    // Caso 32 — el test que define el ADR de este lado: el texto va en el
    // fragmento MÁS ANCHO, y los dos se tapan.
    it("a replacement with two fragments paints two boxes and one fillText", async () => {
      const docId = "doc-fragments-two-boxes";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Placeholder,
              replacementValue: "[PERSONA 01]",
              bbox: { x: 10, y: 20, width: 100, height: 34 },
              fragments: [
                { x: 10, y: 20, width: 100, height: 14 },
                { x: 10, y: 40, width: 50, height: 14 },
              ],
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const fillRectCalls = canvas!.calls.filter((c) => c.op === "fillRect");
      expect(fillRectCalls).toHaveLength(2);
      expect(fillRectCalls[0]!.args).toEqual([10, 20, 100, 14]);
      expect(fillRectCalls[1]!.args).toEqual([10, 40, 50, 14]);

      // Un solo fillText, con el token — en el fragmento más ancho (el
      // primero, 100 > 50), nunca en la envolvente ni en el angosto.
      const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.args[0]).toBe("[PERSONA 01]");
      expect(fillTextCalls[0]!.args[1]).toBe(10 + 100 / 2);
      expect(fillTextCalls[0]!.args[2]).toBe(20 + 14 / 2);
    });

    // No-regresión bit a bit: el caso normal (sin fragments) no pasa por la
    // expansión — un Replacement, una unidad, mismos calls que antes del ADR.
    it("a replacement without fragments produces the exact same canvas calls as before", async () => {
      const docId = "doc-fragments-no-regression";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Placeholder,
              replacementValue: "[DNI 01]",
              bbox: { x: 10, y: 20, width: 100, height: 14 }, // fragments ausente
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const fillRectCalls = canvas!.calls.filter((c) => c.op === "fillRect");
      expect(fillRectCalls).toHaveLength(1);
      expect(fillRectCalls[0]!.args).toEqual([10, 20, 100, 14]);

      const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls).toHaveLength(1);
      expect(fillTextCalls[0]!.args).toEqual(["[DNI 01]", 10 + 100 / 2, 20 + 14 / 2, 100]);
    });

    it("redact with N fragments paints N black boxes and no text", async () => {
      const docId = "doc-fragments-redact";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              mode: ReplacementMode.Redact,
              replacementValue: "no importa en redact",
              bbox: { x: 10, y: 20, width: 100, height: 60 },
              fragments: [
                { x: 10, y: 20, width: 100, height: 14 },
                { x: 10, y: 40, width: 50, height: 14 },
                { x: 10, y: 60, width: 30, height: 14 },
              ],
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const fillRectCalls = canvas!.calls.filter((c) => c.op === "fillRect");
      expect(fillRectCalls).toHaveLength(3);
      for (const call of fillRectCalls) {
        expect(call.fillStyle).toBe("#000000");
      }
      expect(canvas!.calls.some((c) => c.op === "fillText")).toBe(false);
    });

    // Caso 33 — el veredicto de degradación (ADR-058 §7) se computa contra el
    // fragmento donde se dibuja el token, no contra la envolvente.
    it("the degradation verdict is computed against the chosen fragment, not the envelope", async () => {
      const docId = "doc-degraded-fragment";
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [
            makeReplacement({
              groupId: "g-multiline",
              occurrenceId: "o-multiline",
              mode: ReplacementMode.Mask,
              replacementValue: "AAAAA",
              // Envolvente ancha (como el caso real de 557 pt): a tamaño
              // natural (28px sobre height=40) el token entra sobrado
              // (84 ≤ 300) — si el veredicto midiera contra ESTO, no
              // degradaría nunca.
              bbox: { x: 100, y: 0, width: 300, height: 40 },
              fragments: [
                // El fragmento más ancho de los dos (primario, lleva el
                // token): mismos números que el caso "severo" ya probado en
                // "Degraded annotation emitted only below DEGRADED_FONT_RATIO"
                // arriba (31×40 → finalSizePx=10, naturalSizePx=28, razón
                // ≈ 0.357 < 0.6).
                { x: 100, y: 0, width: 31, height: 40 },
                { x: 150, y: 60, width: 10, height: 40 },
              ],
            }),
          ],
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      const degradedStrokes = canvas!.calls.filter(
        (c) => c.op === "strokeRect" && c.strokeStyle === "#f59e0b",
      );
      expect(degradedStrokes).toHaveLength(1);
    });

    // Caso 33 + caso 26: el filtro de vecinas del repintado de línea ve a los
    // fragmentos (propios de OTRO reemplazo) como reemplazos independientes,
    // no la envolvente de ese otro reemplazo.
    it("line repaint sees sibling fragments as independent replacements", async () => {
      const docId = "doc-repaint-sibling-fragment-boundary";
      const scenario = makeLineRepaintScenario({ pageHeight: 150 });
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () =>
              createMockPage({ width: scenario.pageWidth, height: scenario.pageHeight }),
          }),
        ),
      );
      await engine.init(ctx);
      await engine.loadDocument(docId, createValidBuffer());

      // replacement.bbox = {x:20,y:10,width:18,height:14} (bbox.x+width=38).
      // "Garcia" empieza en x=42, "vive" en x=82 (ver makeLineRepaintScenario).
      //
      // El fragmento EN LÍNEA de `sibling` (x=40, misma banda vertical que
      // `scenario.replacement`) cae justo antes de "Garcia": es un límite
      // duro más estricto que cualquiera de las dos vecinas, así que NINGUNA
      // pasa el filtro de (a) y el repintado de línea falla por completo
      // (cae al shrink-to-fit, centrado, sin leer ni pegar ningún renglón).
      //
      // El otro fragmento de `sibling` está fuera de línea (x=5, y=100) y a
      // propósito tiene un x MENOR que el fragmento en línea: si el código
      // usara la ENVOLVENTE de `sibling` en vez de sus fragmentos como
      // unidades independientes, esa envolvente tendría x=5 — que ni
      // siquiera pasa el filtro de "a la derecha" (5 < 38) — y el
      // repintado NO tendría límite alguno, exactamente el camino feliz que
      // ya prueba "shift is uniform" arriba (un pegado). La diferencia
      // observable entre los dos caminos es exactamente el assert de abajo.
      const sibling = makeReplacement({
        groupId: "g-sibling",
        occurrenceId: "o-sibling",
        mode: ReplacementMode.Mask,
        replacementValue: "X",
        bbox: { x: 5, y: 10, width: 45, height: 104 },
        fragments: [
          { x: 40, y: 10, width: 1, height: 14 },
          { x: 5, y: 100, width: 50, height: 14 },
        ],
      });

      await engine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [scenario.replacement, sibling],
          lineWords: scenario.lineWords,
        }),
        ctx,
      );

      const [canvas] = getCreatedCanvases();
      // Ninguna vecina pasó el filtro de (a): ni se leyó el renglón ni se pegó
      // nada (la captura final es el único `getImageData`) — el repintado
      // falló por completo y cayó al shrink-to-fit.
      expect(canvas!.calls.filter((c) => c.op === "putImageData")).toHaveLength(0);
      expect(canvas!.calls.filter((c) => c.op === "getImageData")).toHaveLength(1);
      const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
      expect(fillTextCalls.some((c) => c.args[0] === "Garcia")).toBe(false);
      expect(fillTextCalls.some((c) => c.args[0] === "vive")).toBe(false);

      const tokenCall = fillTextCalls.find(
        (c) => c.args[0] === scenario.replacement.replacementValue,
      );
      expect(tokenCall).toBeDefined();
      // Centrado (shrink-to-fit), no anclado a bbox.x (repintado de línea):
      // la prueba de que cayó al fallback, no de que repintó con menos vecinas.
      expect(tokenCall!.args[1]).toBe(
        scenario.replacement.bbox.x + scenario.replacement.bbox.width / 2,
      );
    });
  });

  // ─── ADR-059 §5 (Hito 10.5, PR 7): página de leyenda del export ───
  describe("renderLegendPages — layout (ADR-059 §5)", () => {
    const LEGEND_TITLE_FOR_TEST = "Anonimizado con Anonly — Referencia de marcadores";
    function fillTextArgs(calls: ReadonlyArray<DrawCall>): ReadonlyArray<[string, number, number]> {
      return calls
        .filter((c) => c.op === "fillText")
        .map((c) => c.args as [string, number, number]);
    }

    it("13 rows fit in one legend page, drawn at incremental y with fixed columns", async () => {
      const rows = makeMarkerLegendRows(13);
      await engine.init(ctx);

      const pages = await engine.renderLegendPages(rows, 595, 842, ctx);
      const [encoded] = pages;

      expect(pages).toHaveLength(1);
      expect(encoded!.widthPx).toBe(595);
      expect(encoded!.heightPx).toBe(842);

      const [canvas] = getCreatedCanvases();
      const textCalls = fillTextArgs(canvas!.calls);
      // 1 título + 3 columnas por fila (prefixes/typeName/countLabel) × 13 filas.
      expect(textCalls).toHaveLength(1 + 13 * 3);

      // Cada fila: misma y para las tres columnas, y a x FIJAS y crecientes.
      const rowCalls = textCalls.slice(1); // descarta el título
      for (let i = 0; i < 13; i++) {
        const [prefixesCall, typeNameCall, countLabelCall] = rowCalls.slice(i * 3, i * 3 + 3) as [
          [string, number, number],
          [string, number, number],
          [string, number, number],
        ];
        expect(prefixesCall[2]).toBe(typeNameCall[2]); // misma y dentro de la fila
        expect(typeNameCall[2]).toBe(countLabelCall[2]);
        expect(prefixesCall[1]).toBeLessThan(typeNameCall[1]); // x fijas y crecientes
        expect(typeNameCall[1]).toBeLessThan(countLabelCall[1]);
        expect(prefixesCall[0]).toBe(rows[i]!.prefixes);
        expect(typeNameCall[0]).toBe(rows[i]!.typeName);
        expect(countLabelCall[0]).toBe(rows[i]!.countLabel);
      }

      // y estrictamente incremental entre filas consecutivas, y todo el
      // contenido entra en una sola página del tamaño pedido.
      const rowYs = rowCalls.filter((_, idx) => idx % 3 === 0).map((c) => c[2]);
      for (let i = 1; i < rowYs.length; i++) {
        expect(rowYs[i]!).toBeGreaterThan(rowYs[i - 1]!);
      }
      expect(rowYs[rowYs.length - 1]!).toBeLessThan(842);
    });

    // ─── ADR-219 §6, caso 40: la hoja de referencia se pagina ───

    it("renderLegendPages paginates rows that do not fit and draws each row exactly once", async () => {
      const rows = makeMarkerLegendRows(100);
      await engine.init(ctx);

      const pages = await engine.renderLegendPages(rows, 595, 842, ctx);

      // 100 filas no entran en una A4: son varias imágenes, todas del tamaño pedido.
      expect(pages.length).toBeGreaterThan(1);
      for (const page of pages) {
        expect(page.widthPx).toBe(595);
        expect(page.heightPx).toBe(842);
      }

      // Cada fila aparece exactamente una vez, entera y en el orden recibido:
      // la columna de prefijos (x = margen) de todas las páginas, sin los
      // títulos, reconstruye la lista de entrada.
      // Cada página crea un canvas de dibujo y otro de codificación: solo el primero lleva texto.
      const canvases = getCreatedCanvases().filter((canvas) =>
        canvas.calls.some((call) => call.op === "fillText"),
      );
      expect(canvases).toHaveLength(pages.length);
      const drawnPrefixes = canvases.flatMap((canvas) =>
        fillTextArgs(canvas.calls)
          .filter(([text, x]) => x === 40 && text !== LEGEND_TITLE_FOR_TEST)
          .map(([text]) => text),
      );
      expect(drawnPrefixes).toEqual(rows.map((row) => row.prefixes));
    });

    it("every legend page repeats the title and draws at least one row", async () => {
      // Página baja: entran dos filas por página, así que 5 filas son 3 páginas.
      const rows = makeMarkerLegendRows(5);
      await engine.init(ctx);

      const pages = await engine.renderLegendPages(rows, 595, 150, ctx);

      expect(pages).toHaveLength(3);
      const canvases = getCreatedCanvases().filter((canvas) =>
        canvas.calls.some((call) => call.op === "fillText"),
      );
      expect(canvases).toHaveLength(3);
      for (const canvas of canvases) {
        const texts = fillTextArgs(canvas.calls);
        expect(texts.filter(([text]) => text === LEGEND_TITLE_FOR_TEST)).toHaveLength(1);
        // Título + al menos una fila (tres celdas).
        expect(texts.length).toBeGreaterThanOrEqual(1 + 3);
      }
    });

    it("an empty rows array draws no page at all", async () => {
      await engine.init(ctx);

      await expect(engine.renderLegendPages([], 595, 300, ctx)).resolves.toEqual([]);

      expect(getCreatedCanvases()).toHaveLength(0);
    });

    // El bug de la imagen que reportó el humano (2026-08-19): la celda de
    // prefijos crece con la escalera de ADR-057 por las variantes de género de
    // ADR-060, y escrita en una sola línea SE SUPERPONE con la columna del
    // nombre del tipo. La referencia queda ilegible justo donde tiene que
    // explicar qué significa cada marcador.
    it("una celda de prefijos larga se corta en varias líneas y no invade la columna siguiente", async () => {
      await engine.init(ctx);
      const row = makeMarkerLegendRow({
        // Medido en un export real: 6 prefijos de Person (3 niveles de la
        // escalera × las variantes de género).
        prefixes: "HOMB, PRS, MUJ, HOMBRE, HOM, MUJER",
        typeName: "Persona",
        countLabel: "7 marcadores",
      });

      await engine.renderLegendPages([row], 595, 842, ctx);

      const [canvas] = getCreatedCanvases();
      const textCalls = fillTextArgs(canvas!.calls);
      const rowCalls = textCalls.slice(1); // descarta el título

      const prefixLines = rowCalls.filter(([, x]) => x === 40);
      expect(prefixLines.length).toBeGreaterThan(1); // se cortó

      // Ninguna línea de la celda de prefijos supera el ancho disponible
      // hasta la columna siguiente — que es exactamente lo que fallaba.
      const [, typeNameX] = rowCalls.find(([text]) => text === "Persona")!;
      const availableWidth = typeNameX - 40;
      for (const [line] of prefixLines) {
        expect(measureStubTextWidth(line, "12px sans-serif")).toBeLessThan(availableWidth);
      }

      // Y el texto no se pierde: la unión de las líneas reconstruye el original.
      expect(prefixLines.map(([line]) => line).join(" ")).toBe(row.prefixes);
    });

    it("una fila que se parte en varias líneas empuja a la siguiente hacia abajo", async () => {
      await engine.init(ctx);
      const rows = [
        makeMarkerLegendRow({
          prefixes: "HOMB, PRS, MUJ, HOMBRE, HOM, MUJER",
          typeName: "Persona",
          countLabel: "7 marcadores",
        }),
        makeMarkerLegendRow({
          prefixes: "DNI",
          typeName: "DNI",
          countLabel: "3 marcadores",
        }),
      ];

      await engine.renderLegendPages(rows, 595, 842, ctx);

      const [canvas] = getCreatedCanvases();
      const rowCalls = fillTextArgs(canvas!.calls).slice(1);
      const prefixLines = rowCalls.filter(([, x]) => x === 40);
      const personaLines = prefixLines.filter(([text]) => text !== "DNI");
      const [dniLine] = prefixLines.filter(([text]) => text === "DNI");

      // La fila de DNI arranca DEBAJO de la última línea de la fila anterior:
      // el alto de fila sigue al contenido, no es fijo.
      const lastPersonaY = Math.max(...personaLines.map(([, , y]) => y));
      expect(dniLine![2]).toBeGreaterThan(lastPersonaY);
    });

    it("a single row still draws the title plus its three columns", async () => {
      await engine.init(ctx);
      const row = makeMarkerLegendRow({
        prefixes: "DNI",
        typeName: "DNI",
        countLabel: "3 marcadores",
      });

      await engine.renderLegendPages([row], 595, 842, ctx);

      const [canvas] = getCreatedCanvases();
      const textCalls = fillTextArgs(canvas!.calls);
      expect(textCalls).toHaveLength(4); // título + 3 columnas
      expect(textCalls.slice(1).map((c) => c[0])).toEqual(["DNI", "DNI", "3 marcadores"]);
    });

    // Este test usaba una página de 400 pt y afirmaba 4 `fillText`, y pasaba
    // — pero con los offsets de columna ABSOLUTOS (0/220/420 pt, tuneados
    // para A4) la tercera columna se dibujaba en x = 40 + 420 = 460 sobre una
    // página de 400 pt de ancho: **enteramente fuera de la página**. El
    // conteo de llamadas no lo veía. Las columnas pasaron a ser fracciones
    // del ancho útil, y lo que se afirma es lo que importa.
    it("en una página angosta ningún texto se dibuja fuera de la página", async () => {
      await engine.init(ctx);
      const row = makeMarkerLegendRow({
        prefixes: "DNI",
        typeName: "DNI",
        countLabel: "3 marcadores",
      });

      const narrowWidth = 400;
      await engine.renderLegendPages([row], narrowWidth, 300, ctx);

      const [canvas] = getCreatedCanvases();
      for (const [text, x, y] of fillTextArgs(canvas!.calls)) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThan(narrowWidth);
        expect(y).toBeLessThan(300);
        // Y además entra: el borde derecho del texto tampoco se sale.
        const font = text === LEGEND_TITLE_FOR_TEST ? "16px sans-serif" : "12px sans-serif";
        expect(x + measureStubTextWidth(text, font)).toBeLessThanOrEqual(narrowWidth);
      }
    });
  });

  // ─── ADR-059 §5 + ADR-043 §4 (Hito 10.5, PR 7): quinto caso de
  // discriminación por forma en el entry-point del RenderWorker. Nombre y
  // archivo EXACTOS de Render_Engine.md §14: `unit.test.ts` (no
  // `worker-entry.test.ts`, donde viven los otros cuatro casos — ADR-059 §8
  // asigna este puntualmente acá). Reproduce el mínimo de la mensajería
  // WorkerInbound/WorkerOutbound de worker-entry.test.ts (self fake +
  // pdfjs-dist mockeado, ya preparado en el mock de cabecera de este
  // archivo) para poder ejercitar `dispatchKernel` (privado, no exportado)
  // de punta a punta contra un `worker/entry.js` fresco.
  describe("worker entry-point — discriminación de RenderLegendPayload (ADR-059 §5, ADR-043 §4)", () => {
    interface FakeWorkerSelf {
      readonly postMessage: ReturnType<typeof vi.fn>;
      readonly addEventListener: ReturnType<typeof vi.fn>;
      emitMessage(message: WorkerInbound): void;
    }

    function createFakeSelf(): FakeWorkerSelf {
      let listener: ((ev: { readonly data: WorkerInbound }) => void) | undefined;
      const addEventListener = vi.fn((type: string, handler: (ev: unknown) => void) => {
        if (type === "message") {
          listener = handler as (ev: { readonly data: WorkerInbound }) => void;
        }
      });
      return {
        postMessage: vi.fn(),
        addEventListener,
        emitMessage(message: WorkerInbound): void {
          listener?.({ data: message });
        },
      };
    }

    function outboundOfType<T extends WorkerOutbound["type"]>(
      fakeSelf: FakeWorkerSelf,
      type: T,
    ): Extract<WorkerOutbound, { type: T }> | undefined {
      const call = fakeSelf.postMessage.mock.calls.find(
        (c) => (c[0] as WorkerOutbound).type === type,
      );
      return call?.[0] as Extract<WorkerOutbound, { type: T }> | undefined;
    }

    let fakeSelf: FakeWorkerSelf;

    beforeEach(async () => {
      vi.resetModules();
      fakeSelf = createFakeSelf();
      vi.stubGlobal("self", fakeSelf);
      await import("../worker/entry.js");
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("worker entry-point discriminates RenderLegendPayload without colliding with the other four render-page shapes", async () => {
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(
          createMockPdfDocument({
            pageCount: 1,
            pageFactory: () => createMockPage({ width: 50, height: 60 }),
          }),
        ),
      );

      // 1) "buffer" -> load.
      fakeSelf.emitMessage({
        type: "RUN",
        jobId: "job-load",
        signalId: "job-load",
        jobType: "render-page",
        payload: {
          documentId: "doc-legend-order",
          buffer: new Uint8Array([1]).buffer,
        } satisfies LoadDocumentPayload,
      });
      await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
      expect(outboundOfType(fakeSelf, "COMPLETED")?.result).toEqual({ pageCount: 1 });
      fakeSelf.postMessage.mockClear();

      // 2) "rows" -> legend (ADR-059 §5, quinto caso) — SIN documentId, con
      // un documento vigente ya cargado (paso 1): prueba que no se confunde
      // con ninguno de los otros cuatro payloads a pesar de haber estado del
      // kernel de por medio.
      const legendPayload: RenderLegendPayload = {
        rows: [{ prefixes: "DNI", typeName: "DNI", countLabel: "3 marcadores" }],
        startRow: 0,
        pageWidthPt: 200,
        pageHeightPt: 100,
      };
      fakeSelf.emitMessage({
        type: "RUN",
        jobId: "job-legend",
        signalId: "job-legend",
        jobType: "render-page",
        payload: legendPayload,
      });
      await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
      const legendPageResult = outboundOfType(fakeSelf, "COMPLETED")?.result as {
        readonly image: {
          readonly bytes: ArrayBuffer;
          readonly format: string;
          readonly widthPx: number;
          readonly heightPx: number;
        };
        readonly rowsDrawn: number;
      };
      const legendResult = legendPageResult.image;
      expect(legendResult.widthPx).toBe(200);
      expect(legendResult.heightPx).toBe(100);
      expect(legendResult.format).toBe("png");
      // ADR-219 §6: en una página tan baja ninguna fila entra, pero una página
      // dibuja siempre al menos una.
      expect(legendPageResult.rowsDrawn).toBe(1);
      expect("pageCount" in legendResult).toBe(false); // no se confundió con load
      expect("imageData" in legendResult).toBe(false); // no se confundió con render/rasterize
      fakeSelf.postMessage.mockClear();

      // 3) "kind" -> render, sobre el MISMO documento cargado en 1) — prueba
      // que agregar el chequeo de "rows" (posición 2 en el orden) no rompió
      // el caso de render normal.
      const renderPayload: RenderPagePayload = {
        documentId: "doc-legend-order",
        pageIndex: 0,
        kind: "original",
        mode: "preview",
      };
      fakeSelf.emitMessage({
        type: "RUN",
        jobId: "job-render",
        signalId: "job-render",
        jobType: "render-page",
        payload: renderPayload,
      });
      await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
      // ADR-156: `mode: "preview"` ya no trae `imageData` en el resultado —
      // `encoded` es el único campo con dimensiones que sobrevive en los dos
      // modos, y es lo que confirma que esto se ruteó a render (kernelRenderPage)
      // y no a alguno de los otros cuatro payloads.
      const renderResult = outboundOfType(fakeSelf, "COMPLETED")?.result as {
        readonly imageData?: ImageData;
        readonly encoded: { readonly widthPx: number };
      };
      expect(renderResult.imageData).toBeUndefined();
      expect(renderResult.encoded.widthPx).toBe(50);
      fakeSelf.postMessage.mockClear();

      // 4) "pageIndex" (sin "buffer"/"rows"/"kind") -> rasterize.
      const rasterizePayload: RasterizePagePayload = {
        documentId: "doc-legend-order",
        pageIndex: 0,
        scale: 1,
      };
      fakeSelf.emitMessage({
        type: "RUN",
        jobId: "job-rasterize",
        signalId: "job-rasterize",
        jobType: "render-page",
        payload: rasterizePayload,
      });
      await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
      // ADR-158 §1: kernelRasterizePage devuelve EncodedPageImage, no ImageData.
      const rasterizeResult = outboundOfType(fakeSelf, "COMPLETED")?.result as {
        readonly widthPx: number;
        readonly format: string;
      };
      expect(rasterizeResult.widthPx).toBe(50);
      expect(rasterizeResult.format).toBe("png");
      fakeSelf.postMessage.mockClear();

      // 5) sin ninguno de los 4 campos -> unload (fallback, único de los 5
      // sin "rows"/"buffer"/"kind"/"pageIndex").
      fakeSelf.emitMessage({
        type: "RUN",
        jobId: "job-unload",
        signalId: "job-unload",
        jobType: "render-page",
        payload: { documentId: "doc-legend-order" } satisfies UnloadDocumentPayload,
      });
      await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
      expect(outboundOfType(fakeSelf, "COMPLETED")?.result).toBeUndefined();
    });
  });

  // ─── PreviewRenderScheduler — wiring en RenderEngine (ADR-144, H-09B) ───
  //
  // Los tests de la clase en aislamiento (semáforo, coalescencia, generación,
  // limpieza) viven en `preview-scheduler.test.ts`. Acá se verifica el
  // comportamiento observable a través de la API pública de `RenderEngine`:
  // Render_Engine.md §13 casos 35-36, §14. Los pools acá son estructurales
  // (mismo patrón que `spyPool` más arriba en este archivo): el tipo interno
  // `RenderJobPool` no se exporta desde este paquete.
  describe("PreviewRenderScheduler wiring (ADR-144)", () => {
    function fakeImageData(): ImageData {
      return {
        data: new Uint8ClampedArray(4),
        width: 1,
        height: 1,
        colorSpace: "srgb",
      } as ImageData;
    }

    function fakeEncoded(): {
      bytes: ArrayBuffer;
      format: string;
      widthPx: number;
      heightPx: number;
    } {
      return { bytes: new Uint8Array([1]).buffer, format: "png", widthPx: 1, heightPx: 1 };
    }

    function fakeKernelRenderResult(
      scale = 1,
      revision = 0,
      kind: "original" | "anonymized" = "anonymized",
      mode: "preview" | "full" = "preview",
    ): unknown {
      const result: Record<string, unknown> = {
        imageData: fakeImageData(),
        encoded: fakeEncoded(),
        degraded: [],
      };
      if (kind === "anonymized" && mode === "preview") {
        result.interactionGeometry = { revision, scale, wordPositions: [], coveredRegions: [] };
      }
      return result;
    }

    beforeEach(() => {
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 5 })),
      );
    });

    it("coalesces N rapid renderPage calls for the same preview key into a single dispatch to the pool, and every caller resolves with the same output", async () => {
      const dispatchCalls: Array<number | undefined> = [];
      let releaseDispatch: ((value: unknown) => void) | undefined;
      const pool = {
        dispatch: (params: { readonly priority?: number }): Promise<unknown> => {
          dispatchCalls.push(params.priority);
          return new Promise((resolve) => {
            releaseDispatch = resolve;
          });
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const docId = "doc-coalesce";
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      // Tres llamadas rápidas a la MISMA clave (documentId/pageIndex/kind/
      // mode/scale/imageFormat), con `replacements` DISTINTOS — justo lo que
      // ADR-144 §3 excluye de la clave de coalescencia.
      const p1 = pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [makeReplacement({ groupId: "g1" })],
        }),
        ctx,
      );
      const p2 = pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [makeReplacement({ groupId: "g2" })],
        }),
        ctx,
      );
      const p3 = pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [makeReplacement({ groupId: "g3" })],
        }),
        ctx,
      );

      await vi.waitFor(() => expect(dispatchCalls).toHaveLength(1));
      // Confirma que NO hay un segundo dispatch en camino antes de liberar.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(dispatchCalls).toHaveLength(1);

      releaseDispatch?.(fakeKernelRenderResult());

      const [o1, o2, o3] = await Promise.all([p1, p2, p3]);
      expect(o1).toBe(o2);
      expect(o2).toBe(o3);

      await pooledEngine.dispose();
    });

    it("bounds concurrent preview dispatches to renderPoolSize under a flood of distinct pages — the case that motivated ADR-144", async () => {
      const totalPages = 30;
      const renderPoolSize = 3;
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: totalPages })),
      );

      const floodCtx = createEngineContext({
        config: createMockConfig({
          workerPool: { ...createMockConfig().workerPool, renderPoolSize },
        }),
      });

      let liveDispatches = 0;
      let maxLiveDispatches = 0;
      const pendingResolvers: Array<(value: unknown) => void> = [];
      const pool = {
        dispatch: (): Promise<unknown> => {
          liveDispatches += 1;
          maxLiveDispatches = Math.max(maxLiveDispatches, liveDispatches);
          return new Promise((resolve) => {
            pendingResolvers.push((value: unknown) => {
              liveDispatches -= 1;
              resolve(value);
            });
          });
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const docId = "doc-flood";
      await pooledEngine.init(floodCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      // El seed dispara TODAS las páginas sin esperar (ADR-144, Contexto §1:
      // `Orchestrator.seedAnonymizedPreview` en un expediente de 200 páginas).
      const outputPromises = Array.from({ length: totalPages }, (_, pageIndex) =>
        pooledEngine.renderPage(
          createRenderPageInput({
            documentId: docId,
            pageIndex,
            kind: "original",
            mode: "preview",
          }),
          floodCtx,
        ),
      );

      await vi.waitFor(() => expect(pendingResolvers).toHaveLength(renderPoolSize));
      expect(maxLiveDispatches).toBe(renderPoolSize);

      let resolvedCount = 0;
      while (resolvedCount < totalPages) {
        await vi.waitFor(() => expect(pendingResolvers.length).toBeGreaterThan(0));
        const resolve = pendingResolvers.shift();
        resolve?.(fakeKernelRenderResult(1, 0, "original"));
        resolvedCount += 1;
      }

      await Promise.all(outputPromises);
      // La aserción que representa la garantía de ADR-144 §4: el pico de
      // despachos EN VUELO nunca superó renderPoolSize, ni con 30 páginas
      // distintas lanzadas en el mismo turno.
      expect(maxLiveDispatches).toBeLessThanOrEqual(renderPoolSize);
    });

    it("dispatches with priority 70 via RENDER_REQUESTED (visible) and 20 via a direct call (seed/flush mediado) — ADR-144 §7", async () => {
      const docId = "doc-priority";
      const dispatchPriorities: Array<number | undefined> = [];
      const pool = {
        dispatch: (params: { readonly priority?: number }): Promise<unknown> => {
          dispatchPriorities.push(params.priority);
          return Promise.resolve(fakeKernelRenderResult(1, 0, "original"));
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      // Llamada directa (seed/flush mediado del Orchestrator): prioridad 20.
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "original",
          mode: "preview",
        }),
        realCtx,
      );

      // RENDER_REQUESTED (el visor pidiendo lo que mira): prioridad 70.
      let renderFinished = false;
      realCtx.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, () => {
        renderFinished = true;
      });
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [1],
        mode: "preview",
        kind: "original",
        scale: 1,
      });
      await vi.waitFor(() => expect(renderFinished).toBe(true));

      expect(dispatchPriorities).toEqual([20, 70]);
      await pooledEngine.dispose();
    });

    /**
     * Lee `pageIndex` de un `payload` de dispatch sin `any`/cast a ciegas:
     * narrowing runtime (`typeof`/`in`) antes del único `as`, documentado
     * (`ai/Code_Standards.md` §2, "`as` solo para narrowing seguro
     * documentado" — el payload real es `RenderPagePayloadWire`, no exportado
     * desde este paquete, así que el test no puede tipar contra él).
     */
    function readDispatchedPageIndex(payload: unknown): number {
      if (typeof payload !== "object" || payload === null || !("pageIndex" in payload)) return -1;
      const value = (payload as { readonly pageIndex?: unknown }).pageIndex;
      return typeof value === "number" ? value : -1;
    }

    function readDispatchedKind(payload: unknown): "original" | "anonymized" {
      if (typeof payload !== "object" || payload === null || !("kind" in payload)) {
        return "anonymized";
      }
      return (payload as { readonly kind?: unknown }).kind === "original"
        ? "original"
        : "anonymized";
    }

    function readDispatchedMode(payload: unknown): "preview" | "full" {
      if (typeof payload !== "object" || payload === null || !("mode" in payload)) {
        return "preview";
      }
      return (payload as { readonly mode?: unknown }).mode === "full" ? "full" : "preview";
    }

    /** `RENDER_FINISHED.pageIndices` (`04_Event_System.md` §… ): un array, no un escalar. */
    function payloadIncludesPageIndex(payload: unknown, pageIndex: number): boolean {
      if (typeof payload !== "object" || payload === null || !("pageIndices" in payload)) {
        return false;
      }
      const value = (payload as { readonly pageIndices?: unknown }).pageIndices;
      return Array.isArray(value) && value.includes(pageIndex);
    }

    it("visible RENDER_REQUESTED preempts queued mediated previews", async () => {
      const docId = "doc-priority-order";
      const renderPoolSize = 1;

      const dispatchOrder: number[] = [];
      const pendingResolvers: Array<() => void> = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          dispatchOrder.push(readDispatchedPageIndex(params.payload));
          return new Promise((resolve) => {
            const payload = params.payload;
            const kind = readDispatchedKind(payload);
            const mode = readDispatchedMode(payload);
            pendingResolvers.push(() => resolve(fakeKernelRenderResult(1, 0, kind, mode)));
          });
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus({
        config: createMockConfig({
          workerPool: { ...createMockConfig().workerPool, renderPoolSize },
        }),
      });
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      // Tres llamadas directas (seed/flush mediado): prioridad 20. Con
      // renderPoolSize=1, la primera (página 0) toma el único slot; las
      // páginas 1 y 2 quedan esperando turno, SIN haber despachado todavía.
      const p0 = pooledEngine.renderPage(
        createRenderPageInput({ documentId: docId, pageIndex: 0, mode: "preview" }),
        realCtx,
      );
      await vi.waitFor(() => expect(dispatchOrder).toEqual([0]));

      const p1 = pooledEngine.renderPage(
        createRenderPageInput({ documentId: docId, pageIndex: 1, mode: "preview" }),
        realCtx,
      );
      const p2 = pooledEngine.renderPage(
        createRenderPageInput({ documentId: docId, pageIndex: 2, mode: "preview" }),
        realCtx,
      );
      // Confirma que páginas 1 y 2 están genuinamente en cola, no despachadas.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(dispatchOrder).toEqual([0]);

      // El visor abre la página 3 (RENDER_REQUESTED, prioridad 70) DESPUÉS de
      // que 1 y 2 ya estaban esperando turno.
      let renderFinished3 = false;
      realCtx.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, (payload: unknown) => {
        if (payloadIncludesPageIndex(payload, 3)) renderFinished3 = true;
      });
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [3],
        mode: "preview",
        kind: "original",
        scale: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      // Todavía en cola: el único slot sigue ocupado por la página 0.
      expect(dispatchOrder).toEqual([0]);

      // Libera el slot de la página 0: a quien le toca el turno es la página
      // 3 (prioridad 70), NO la página 1 (prioridad 20, aunque encoló antes).
      // Esto solo otorga el slot y dispara SU dispatch — todavía no lo resuelve.
      expect(pendingResolvers).toHaveLength(1);
      pendingResolvers[0]?.();
      await vi.waitFor(() => expect(dispatchOrder).toEqual([0, 3]));
      // Nadie liberó el slot de la página 3 todavía: sigue ocupado por ella.
      expect(renderFinished3).toBe(false);

      // Libera el dispatch de la página 3 — recién ACÁ termina de verdad (se
      // asienta, emite RENDER_FINISHED) y libera su slot. Entre los dos que
      // quedan (1 y 2, misma prioridad), le toca a quien encoló primero — FIFO.
      expect(pendingResolvers).toHaveLength(2);
      pendingResolvers[1]?.();
      await vi.waitFor(() => expect(renderFinished3).toBe(true));
      await vi.waitFor(() => expect(dispatchOrder).toEqual([0, 3, 1]));

      expect(pendingResolvers).toHaveLength(3);
      pendingResolvers[2]?.();
      await vi.waitFor(() => expect(dispatchOrder).toEqual([0, 3, 1, 2]));

      // Libera la última (página 2) para poder cerrar las cuatro promesas.
      expect(pendingResolvers).toHaveLength(4);
      pendingResolvers[3]?.();

      await Promise.all([p0, p1, p2]);
      await pooledEngine.dispose();
    });

    it('mode: "full" bypasses the scheduler entirely — two simultaneous full renders of the same page produce two independent dispatches, not one coalesced', async () => {
      const docId = "doc-full-bypass";
      let dispatchCount = 0;
      const dispatchPriorities: Array<number | undefined> = [];
      const pool = {
        dispatch: (params: { readonly priority?: number }): Promise<unknown> => {
          dispatchCount += 1;
          dispatchPriorities.push(params.priority);
          return Promise.resolve(fakeKernelRenderResult(1, 0, "anonymized", "full"));
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      await pooledEngine.init(ctx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      const input = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "full",
        replacements: [makeReplacement({ groupId: "g1" })],
      });
      const [o1, o2] = await Promise.all([
        pooledEngine.renderPage(input, ctx),
        pooledEngine.renderPage(input, ctx),
      ]);

      expect(dispatchCount).toBe(2); // NUNCA se coalesce "full" — ADR-144 §2, Decisión.
      expect(dispatchPriorities).toEqual([1000, 1000]);
      expect(o1).not.toBe(o2); // dos ejecuciones independientes, no una promesa compartida.

      await pooledEngine.dispose();
    });
  });

  // ─── Escala vigente del preview mediado (ADR-189) ───
  describe("current preview scale (ADR-189)", () => {
    function fakeKernelRenderResult(
      scale = 1,
      revision = 0,
      kind: "original" | "anonymized" = "anonymized",
      mode: "preview" | "full" = "preview",
    ): unknown {
      const result: Record<string, unknown> = {
        imageData: { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: "srgb" },
        encoded: { bytes: new Uint8Array([1]).buffer, format: "png", widthPx: 1, heightPx: 1 },
        degraded: [],
      };
      if (kind === "anonymized" && mode === "preview") {
        result.interactionGeometry = { revision, scale, wordPositions: [], coveredRegions: [] };
      }
      return result;
    }

    function readDispatchedScale(payload: unknown): number | undefined {
      if (typeof payload !== "object" || payload === null || !("scale" in payload)) {
        return undefined;
      }
      const value = (payload as { readonly scale?: unknown }).scale;
      return typeof value === "number" ? value : undefined;
    }

    function readDispatchedKind(payload: unknown): "original" | "anonymized" {
      if (typeof payload !== "object" || payload === null || !("kind" in payload)) {
        return "anonymized";
      }
      return (payload as { readonly kind?: unknown }).kind === "original"
        ? "original"
        : "anonymized";
    }

    function readDispatchedMode(payload: unknown): "preview" | "full" {
      if (typeof payload !== "object" || payload === null || !("mode" in payload)) {
        return "preview";
      }
      return (payload as { readonly mode?: unknown }).mode === "full" ? "full" : "preview";
    }

    beforeEach(() => {
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument({ pageCount: 5 })),
      );
    });

    it("prepared preview input stays lazy and refreshes requested pages", async () => {
      const docId = "doc-prepared-preview";
      const dispatchPayloads: unknown[] = [];
      const pendingResolvers: Array<() => void> = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          const payload = params.payload;
          dispatchPayloads.push(payload);
          return new Promise((resolve) => {
            pendingResolvers.push(() =>
              resolve(
                fakeKernelRenderResult(
                  readDispatchedScale(payload) ?? 1,
                  readDispatchedInteractionRevision(payload),
                  readDispatchedKind(payload),
                  readDispatchedMode(payload),
                ),
              ),
            );
          });
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      const firstInput = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision: 1,
      });
      let updatedRevision: number | undefined;
      realCtx.bus.on(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, (payload: unknown) => {
        if (typeof payload === "object" && payload !== null && "interactionGeometry" in payload) {
          const geometry = (payload as { readonly interactionGeometry?: unknown })
            .interactionGeometry;
          if (typeof geometry === "object" && geometry !== null && "revision" in geometry) {
            const revision = (geometry as { readonly revision?: unknown }).revision;
            if (typeof revision === "number") updatedRevision = revision;
          }
        }
      });

      expect(pooledEngine.preparePreviewInput(firstInput)).toBe(false);
      expect(dispatchPayloads).toHaveLength(0);
      expect(updatedRevision).toBeUndefined();
      expect(() => pooledEngine.preparePreviewInput({ ...firstInput, kind: "original" })).toThrow(
        "preparePreviewInput requiere anonymized preview",
      );
      expect(dispatchPayloads).toHaveLength(0);

      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        kind: "anonymized",
        mode: "preview",
        scale: 1,
      });
      await vi.waitFor(() => expect(dispatchPayloads).toHaveLength(1));
      expect(readDispatchedInteractionRevision(dispatchPayloads[0])).toBe(1);
      const refreshedInput = { ...firstInput, interactionRevision: 2 };
      expect(pooledEngine.preparePreviewInput(refreshedInput)).toBe(true);
      const refreshedRender = pooledEngine.renderPage(refreshedInput, realCtx);
      expect(dispatchPayloads).toHaveLength(1);

      pendingResolvers[0]?.();
      await vi.waitFor(() => expect(dispatchPayloads).toHaveLength(2));
      expect(readDispatchedInteractionRevision(dispatchPayloads[1])).toBe(2);
      pendingResolvers[1]?.();
      const refreshedOutput = await refreshedRender;
      expect(refreshedOutput.interactionGeometry?.revision).toBe(2);
      expect(updatedRevision).toBe(2);

      await pooledEngine.dispose();
    });

    it("prepared preview request markers reset when a document reloads or unloads", async () => {
      const docId = "doc-preview-request-reset";
      const pool = createResolvedRenderDispatchPool({
        imageData: { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: "srgb" },
        encoded: { bytes: new Uint8Array([1]).buffer, format: "png", widthPx: 1, heightPx: 1 },
        degraded: [],
        interactionGeometry: { revision: 0, scale: 1, wordPositions: [], coveredRegions: [] },
      });
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      const input = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
      });
      expect(pooledEngine.preparePreviewInput(input)).toBe(false);
      await pooledEngine.renderPage(input, realCtx);
      expect(pooledEngine.preparePreviewInput(input)).toBe(true);

      await pooledEngine.loadDocument(docId, createValidBuffer());
      expect(pooledEngine.preparePreviewInput(input)).toBe(false);
      await pooledEngine.renderPage(input, realCtx);
      expect(pooledEngine.preparePreviewInput(input)).toBe(true);

      await pooledEngine.unloadDocument(docId);
      await pooledEngine.loadDocument(docId, createValidBuffer());
      expect(pooledEngine.preparePreviewInput(input)).toBe(false);
      await pooledEngine.dispose();
    });

    it("two full renders before the first preview keep the latest fallback input", async () => {
      const docId = "doc-full-fallback-input";
      const payloads: unknown[] = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          payloads.push(params.payload);
          return Promise.resolve(
            fakeKernelRenderResult(
              readDispatchedScale(params.payload) ?? 1,
              readDispatchedInteractionRevision(params.payload),
              readDispatchedKind(params.payload),
              readDispatchedMode(params.payload),
            ),
          );
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());
      const firstFull = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "full",
        replacements: [makeReplacement({ groupId: "full-one" })],
      });
      const secondFull = {
        ...firstFull,
        replacements: [makeReplacement({ groupId: "full-two" })],
      };
      await pooledEngine.renderPage(firstFull, realCtx);
      await pooledEngine.renderPage(secondFull, realCtx);

      payloads.length = 0;
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        kind: "anonymized",
        mode: "preview",
        scale: 1,
      });
      await vi.waitFor(() => expect(payloads).toHaveLength(1));
      expect(readDispatchedInteractionRevision(payloads[0])).toBe(0);
      const payload = payloads[0];
      expect(payload).toMatchObject({
        replacements: [expect.objectContaining({ groupId: "full-two" })],
      });
      expect(
        pooledEngine.preparePreviewInput({
          ...secondFull,
          mode: "preview",
          interactionRevision: 4,
        }),
      ).toBe(true);
      await pooledEngine.dispose();
    });

    it("mediated preview follows the current scale of its kind", async () => {
      const docId = "doc-current-scale-follow";
      const dispatchedScales: Array<number | undefined> = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          const scale = readDispatchedScale(params.payload);
          dispatchedScales.push(scale);
          return Promise.resolve(
            fakeKernelRenderResult(
              scale ?? 1,
              0,
              readDispatchedKind(params.payload),
              readDispatchedMode(params.payload),
            ),
          );
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      let renderFinished = false;
      realCtx.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, () => {
        renderFinished = true;
      });
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        mode: "preview",
        kind: "anonymized",
        scale: 1.5,
      });
      await vi.waitFor(() => expect(renderFinished).toBe(true));
      // `dispatchedScales` ya tiene el dispatch del RENDER_REQUESTED
      // (escala 1.5, explícita) — se limpia para que la aserción de abajo
      // sea sobre el dispatch del render MEDIADO exclusivamente.
      dispatchedScales.length = 0;

      // Render mediado (invocación directa, sin `scale`): sigue la vigente
      // de "anonymized" (1.5), fijada por el RENDER_REQUESTED de arriba.
      // `replacements` distintos de los del RENDER_REQUESTED (vacíos, sin
      // `lastAnonymizedInputs` previo) para que la clave de CACHE no
      // coincida — si coincidiera, el acierto de caché (correcto también,
      // ADR-189 §2) no volvería a llamar a `pool.dispatch`, y este test
      // necesita observar la escala del dispatch, no solo el resultado.
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [makeReplacement({ groupId: "g-mediated" })],
        }),
        realCtx,
      );

      expect(dispatchedScales).toEqual([1.5]);
      await pooledEngine.dispose();
    });

    it("current scale is tracked per kind", async () => {
      const docId = "doc-current-scale-per-kind";
      const dispatchedScales: Array<number | undefined> = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          const scale = readDispatchedScale(params.payload);
          dispatchedScales.push(scale);
          return Promise.resolve(
            fakeKernelRenderResult(
              scale ?? 1,
              0,
              readDispatchedKind(params.payload),
              readDispatchedMode(params.payload),
            ),
          );
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      let renderFinished = false;
      realCtx.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, () => {
        renderFinished = true;
      });
      // Solo el lado "anonymized" recibe un RENDER_REQUESTED con escala 1.5.
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        mode: "preview",
        kind: "anonymized",
        scale: 1.5,
      });
      await vi.waitFor(() => expect(renderFinished).toBe(true));
      dispatchedScales.length = 0; // limpia el dispatch del RENDER_REQUESTED de arriba.

      // El lado "original" nunca recibió un RENDER_REQUESTED propio: sigue
      // en `previewScale` (default de `createMockConfig`, 1), no 1.5.
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "original",
          mode: "preview",
        }),
        realCtx,
      );
      // El lado "anonymized" sigue en 1.5. `replacements` distintos de los
      // que usó el RENDER_REQUESTED (vacíos) para evitar un acierto de
      // caché que no vuelva a llamar a `pool.dispatch` (ver comentario del
      // test anterior).
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          replacements: [makeReplacement({ groupId: "g-mediated" })],
        }),
        realCtx,
      );

      expect(dispatchedScales).toEqual([1, 1.5]);
      await pooledEngine.dispose();
    });

    it("mediated preview never emits an obsolete scale", async () => {
      const docId = "doc-current-scale-obsolete";
      // Cada resultado del kernel lleva un "marcador" propio en
      // `encoded.bytes` — el único dato que sobrevive intacto hasta el Blob
      // que `emitPreviewUpdated` construye (`render.engine.ts`, "reusando
      // entry.encoded"). `PREVIEW_UPDATED` no lleva `scale` (ADR-189: sin
      // cambio de contrato) y `canvasBlobUrl` es un `URL.createObjectURL`
      // NUEVO en cada emisión —incluso en un acierto de cache—, así que ni
      // el evento ni la URL alcanzan por sí solos para distinguir "se
      // emitió el render de la escala 1" de "el de la escala 2"; leer el
      // Blob real que se le pasó a `URL.createObjectURL` sí alcanza.
      function fakeKernelRenderResultWithMarker(marker: number): unknown {
        return {
          imageData: { data: new Uint8ClampedArray(4), width: 1, height: 1, colorSpace: "srgb" },
          encoded: {
            bytes: new Uint8Array([marker]).buffer,
            format: "png",
            widthPx: 1,
            heightPx: 1,
          },
          degraded: [],
          interactionGeometry: {
            revision: 0,
            scale: marker / 10,
            wordPositions: [],
            coveredRegions: [],
          },
        };
      }

      const dispatchedScales: Array<number | undefined> = [];
      const pendingResolvers: Array<() => void> = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          const dispatchedScale = readDispatchedScale(params.payload);
          dispatchedScales.push(dispatchedScale);
          // Marcador = escala × 10 (entero, cabe en un byte para este test).
          const marker = Math.round((dispatchedScale ?? 0) * 10);
          return new Promise((resolve) => {
            pendingResolvers.push(() => resolve(fakeKernelRenderResultWithMarker(marker)));
          });
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      const capturedBlobs: Blob[] = [];
      const emittedInteractionScales: number[] = [];
      const stopInteractionEvents = realCtx.bus.on(
        EventChannel.Render,
        EngineEvents.PREVIEW_UPDATED,
        (payload) => {
          if (payload.documentId === docId && payload.kind === "anonymized") {
            emittedInteractionScales.push(payload.interactionGeometry?.scale ?? -1);
          }
        },
      );
      const realCreateObjectURL = URL.createObjectURL.bind(URL);
      const createObjectURLSpy = vi
        .spyOn(URL, "createObjectURL")
        .mockImplementation((obj: Blob | MediaSource) => {
          // `emitPreviewUpdated` (render.engine.ts) siempre pasa un `Blob`
          // propio — el tipo de la firma real de `URL.createObjectURL`
          // (`Blob | MediaSource`) es más ancho que lo que este motor usa.
          if (obj instanceof Blob) capturedBlobs.push(obj);
          return realCreateObjectURL(obj);
        });

      try {
        // 1) RENDER_REQUESTED a escala 1: fija la vigente y despacha (#1, marcador 10).
        realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
          documentId: docId,
          pageIndices: [0],
          mode: "preview",
          kind: "anonymized",
          scale: 1,
        });
        await vi.waitFor(() => expect(dispatchedScales).toEqual([1]));
        pendingResolvers[0]?.();
        await vi.waitFor(() => expect(capturedBlobs).toHaveLength(1));

        // 2) Render mediado sin `scale`: sigue la vigente (1) — despacha
        // (#2, marcador 10), en vuelo (no se libera todavía). `replacements`
        // propios para que la clave de cache no coincida con la del
        // RENDER_REQUESTED (vacíos) — el objetivo es observar EL DISPATCH,
        // no un acierto de cache (que también sería correcto, ADR-189 §2,
        // pero no probaría nada acá).
        const mediatedPromise = pooledEngine.renderPage(
          createRenderPageInput({
            documentId: docId,
            pageIndex: 0,
            kind: "anonymized",
            mode: "preview",
            replacements: [makeReplacement({ groupId: "g-mediated" })],
          }),
          realCtx,
        );
        await vi.waitFor(() => expect(dispatchedScales).toEqual([1, 1]));

        // 3) Mientras el mediado sigue en vuelo, la vigente cambia a 2 —
        // despacha (#3, marcador 20) y se libera de inmediato: asienta ANTES
        // de tocar el mediado, para no coalescer sobre una entrada todavía
        // en vuelo del scheduler (que bumpearía su generación y confundiría
        // el mecanismo de generación vieja de ADR-144 con el de acá).
        realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
          documentId: docId,
          pageIndices: [0],
          mode: "preview",
          kind: "anonymized",
          scale: 2,
        });
        await vi.waitFor(() => expect(dispatchedScales).toEqual([1, 1, 2]));
        pendingResolvers[2]?.();
        await vi.waitFor(() => expect(capturedBlobs).toHaveLength(2));

        // 4) Libera el mediado (#2, escala 1) — ya obsoleta: la vigente es 2
        // desde el paso 3. No se cachea ni se emite con esa escala vieja; se
        // redespacha a la vigente leyendo el input vigente (mismo criterio
        // que la generación vieja de ADR-144).
        pendingResolvers[1]?.();
        await vi.waitFor(() => expect(capturedBlobs).toHaveLength(3));
        expect(dispatchedScales).toEqual([1, 1, 2]); // nunca un cuarto dispatch.

        const markers = await Promise.all(
          capturedBlobs.map(async (blob) => new Uint8Array(await blob.arrayBuffer())[0]),
        );
        // La tercera emisión lleva el marcador de la escala 2 (20), NUNCA el
        // de la escala 1 (10) que quedó obsoleta — exactamente "no se emite
        // el resultado viejo y sí se emite uno a la escala nueva" (ADR-189 §2).
        expect(markers).toEqual([10, 20, 20]);
        expect(emittedInteractionScales).toEqual([1, 2, 2]);
        await expect(mediatedPromise).resolves.toBeDefined();
      } finally {
        stopInteractionEvents();
        createObjectURLSpy.mockRestore();
      }

      await pooledEngine.dispose();
    });

    // N-5 (ADR-189 §2, revisión ronda B): "la promesa de la invocación
    // resuelve con el render final" tiene que valer para TODO llamador
    // coalescido, no solo para el que creó la entrada del scheduler.
    // `PreviewRenderScheduler` (ADR-144 §3) solo invoca `runJob`/`onSettle`
    // para la solicitud que crea la entrada — una segunda solicitud sobre la
    // MISMA clave devuelve la promesa compartida sin volver a ejecutarlos.
    // Antes de este fix, la revalidación de escala vivía DENTRO de
    // `onSettle`, así que un segundo llamador coalescido nunca la corría y
    // resolvía con el resultado obsoleto directo.
    it("two callers coalesced on the same key both end up with the final render, not the obsolete one", async () => {
      const docId = "doc-current-scale-coalesced-callers";
      interface PendingJob {
        readonly scale: number | undefined;
        readonly resolve: () => void;
        released: boolean;
      }
      const jobs: PendingJob[] = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          const scale = readDispatchedScale(params.payload);
          return new Promise((resolve) => {
            jobs.push({
              scale,
              resolve: () =>
                resolve(
                  fakeKernelRenderResult(
                    scale ?? 1,
                    0,
                    readDispatchedKind(params.payload),
                    readDispatchedMode(params.payload),
                  ),
                ),
              released: false,
            });
          });
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      // Libera TODOS los jobs pendientes de `scale` que no se hayan liberado
      // todavía, en rondas — drena también las regeneraciones que el propio
      // coalescing de ADR-144 dispara por su cuenta: un segundo llamador que
      // se suma a una entrada EN VUELO bumpea su generación, así que el
      // despacho que ya estaba corriendo, al resolver, se ve a sí mismo con
      // una generación vieja y se redespacha una vez más — comportamiento
      // preexistente de ADR-144 (ver `runDispatchLoop`, "generación vieja"),
      // no lo que este test mide. Sin drenar en rondas, esas regeneraciones
      // dejarían jobs sin liberar y los llamadores nunca asentarían.
      async function releaseAllAtScale(scale: number, rounds = 10): Promise<void> {
        for (let round = 0; round < rounds; round += 1) {
          const pending = jobs.filter((j) => !j.released && j.scale === scale);
          for (const job of pending) {
            job.released = true;
            job.resolve();
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      }

      // 1) RENDER_REQUESTED a escala 1: fija la vigente y despacha. Se
      // espera a que asiente DEL TODO (RENDER_FINISHED) antes de seguir —
      // si no, su segundo checkpoint (post-dispatch, `throwIfSuperseded`)
      // puede correr DESPUÉS de que el paso 3 registre la escala 2 como
      // pendiente para esta página, y se cancela a sí mismo por una carrera
      // ajena a lo que este test mide.
      let renderFinished1 = false;
      realCtx.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, () => {
        renderFinished1 = true;
      });
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        mode: "preview",
        kind: "anonymized",
        scale: 1,
      });
      await vi.waitFor(() => expect(jobs.filter((j) => j.scale === 1)).toHaveLength(1));
      await releaseAllAtScale(1);
      await vi.waitFor(() => expect(renderFinished1).toBe(true));

      // 2) Dos llamadores mediados, sin `scale`, SIN esperar entre sí: los
      // dos leen la vigente (1) y coalescen sobre la MISMA entrada del
      // scheduler (misma clave: documentId/pageIndex/kind/mode/1/imageFormat
      // — la clave no incluye `replacements`, ADR-144 §3).
      // `replacements` propios, distintos de los que usó el RENDER_REQUESTED
      // de arriba (vacíos, sin `lastAnonymizedInputs` previo) — si coincidieran,
      // caller1 acertaría la cache que ya pobló el paso 1 y nunca dispararía
      // un dispatch real (un acierto de cache es correcto per ADR-189 §2,
      // pero no ejercitaría el coalescing de dos llamadores que este test
      // necesita).
      const mediatedInput = createRenderPageInput({
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        replacements: [makeReplacement({ groupId: "g-coalesced" })],
      });
      const caller1Promise = pooledEngine.renderPage(mediatedInput, realCtx);
      const caller2Promise = pooledEngine.renderPage(mediatedInput, realCtx);
      await vi.waitFor(() =>
        expect(jobs.filter((j) => j.scale === 1 && !j.released)).toHaveLength(1),
      );

      let caller1Settled = false;
      let caller2Settled = false;
      void caller1Promise.then(() => {
        caller1Settled = true;
      });
      void caller2Promise.then(() => {
        caller2Settled = true;
      });

      // 3) Mientras los dos siguen en vuelo, la vigente cambia a 2 — despacha
      // en vuelo también.
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        mode: "preview",
        kind: "anonymized",
        scale: 2,
      });
      await vi.waitFor(() => expect(jobs.filter((j) => j.scale === 2)).toHaveLength(1));

      // 4) Libera TODO lo pendiente en escala 1 (ya obsoleta: la vigente es
      // 2) — incluidas las regeneraciones por coalescing. Los DOS llamadores
      // reciben el mismo resultado obsoleto de `entry.resolve`; cada uno
      // tiene que revalidar la escala POR SU CUENTA y redespachar, no solo
      // el que creó la entrada (N-5) — ninguno de los dos se asienta con
      // esto solo.
      await releaseAllAtScale(1);
      expect(caller1Settled).toBe(false);
      expect(caller2Settled).toBe(false);

      // 5) Libera TODO lo pendiente en escala 2 (la vigente): asienta a los
      // DOS de una — comparten la misma entrada del scheduler.
      await releaseAllAtScale(2);
      const [caller1Result, caller2Result] = await Promise.all([caller1Promise, caller2Promise]);
      // La prueba central de N-5: los dos resuelven con el MISMO objeto — el
      // render final, a la escala vigente — no uno de los dos con el
      // obsoleto por no haber revalidado su propia escala.
      expect(caller2Result).toBe(caller1Result);

      await pooledEngine.dispose();
    });

    it("explicit scale bypasses the current scale", async () => {
      const docId = "doc-current-scale-explicit-bypass";
      const dispatchedScales: Array<number | undefined> = [];
      const pool = {
        dispatch: (params: { readonly payload?: unknown }): Promise<unknown> => {
          const scale = readDispatchedScale(params.payload);
          dispatchedScales.push(scale);
          return Promise.resolve(
            fakeKernelRenderResult(
              scale ?? 1,
              0,
              readDispatchedKind(params.payload),
              readDispatchedMode(params.payload),
            ),
          );
        },
        broadcast: async <T>(
          _payload: unknown,
          run: () => Promise<T>,
        ): Promise<ReadonlyArray<T>> => [await run()],
      };
      const pooledEngine = new RenderEngine(pool);
      const realCtx = createEngineContextWithRealBus();
      await pooledEngine.init(realCtx);
      await pooledEngine.loadDocument(docId, createValidBuffer());

      // Fija la vigente en 1.5 para el lado "anonymized".
      let renderFinished = false;
      realCtx.bus.on(EventChannel.Render, EngineEvents.RENDER_FINISHED, () => {
        renderFinished = true;
      });
      realCtx.bus.emit(EventChannel.UI, EngineEvents.RENDER_REQUESTED, {
        documentId: docId,
        pageIndices: [0],
        mode: "preview",
        kind: "anonymized",
        scale: 1.5,
      });
      await vi.waitFor(() => expect(renderFinished).toBe(true));
      dispatchedScales.length = 0;

      // Invocación directa CON `scale` explícita: se dibuja a ESA escala
      // (3), no a la vigente (1.5).
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
          scale: 3,
        }),
        realCtx,
      );
      // `mode: "full"` (export): siempre su propia escala, nunca la vigente.
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 1,
          kind: "anonymized",
          mode: "full",
          scale: 2.08,
        }),
        realCtx,
      );

      // N-2: el camino REAL del export (`Orchestrator.makeRenderPageProvider.
      // renderFull`) nunca manda `scale` — cae a `ctx.config.render.fullScale`
      // (2.08 en `createMockConfig`), no a la vigente del preview (1.5),
      // aunque esta invocación también sea `mode: "full"` sin escala
      // explícita como el caso del preview mediado. `pageIndex` propio para
      // no chocar con el cache del dispatch anterior (misma escala/replacements).
      await pooledEngine.renderPage(
        createRenderPageInput({
          documentId: docId,
          pageIndex: 2,
          kind: "anonymized",
          mode: "full",
        }),
        realCtx,
      );

      expect(dispatchedScales).toEqual([3, 2.08, 2.08]);
      await pooledEngine.dispose();
    });
  });
});
