import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EventChannel,
  type EncodedPageImage,
  type EngineContext,
  type Word,
} from "@anonly/shared";
import type * as PdfLibModule from "@cantoo/pdf-lib";
import { PDFDocument } from "@cantoo/pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@cantoo/pdf-lib", async (importOriginal) => {
  // La librería real, salvo `PDFDocument.create`: los tests de PDF con texto y de PDF/A la
  // activan con `useRealPdfLib`; el resto sigue con el doble estructural.
  const actual = await importOriginal<typeof PdfLibModule>();
  return { ...actual, PDFDocument: { create: vi.fn() } };
});

import { ExportEngine } from "../export.engine.js";
import { ExportDocxUnlocatedError } from "../export.errors.js";

import {
  baselineJpeg,
  baselinePng,
  EXPORT_BASELINE_PAGES,
  EXPORT_BASELINE_TITLE,
} from "./fixtures/baseline-images.js";
import { buildCleanWord, documentText, WORD_TEXT } from "./fixtures/docx-export.js";
import {
  catalogHas,
  decodedImageBytes,
  infoKeys,
  loadPdf,
  pageContentStrings,
  pageHasFonts,
  pageHasTextObjects,
  pageImageStreams,
  pageSize,
  rawImageBytes,
  softMaskPixels,
  trailerId,
} from "./fixtures/pdf-inspect.js";
import { personGroup, personMember, textDocument } from "./fixtures/pdf-text-documents.js";
import { createPdfjsReader } from "./fixtures/pdfjs-reader.js";
import {
  createWord,
  useRealPdfLib,
  asPdfDocument,
  createDocumentWithPageCount,
  createEngineContext,
  createEntityGroup,
  createExportEngineInput,
  createDocument,
  createExportOptions,
  createMockPdfLibDocument,
  createPage,
  createMockRenderPageProvider,
  createTrackingExportPool,
  decodePng,
} from "./fixtures/test-helpers.js";

describe("ExportEngine — contract tests", () => {
  let engine: ExportEngine;
  let ctx: EngineContext;

  beforeEach(() => {
    vi.clearAllMocks();
    engine = new ExportEngine();
    ctx = createEngineContext();
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  it("init() stores context and marks engine as initialized", async () => {
    await engine.init(ctx);
    expect(engine.id).toBe(EngineId.Export);
    expect(engine["initialized"]).toBe(true);
    expect(engine["disposed"]).toBe(false);
  });

  it("init() multiple times is safe", async () => {
    await engine.init(ctx);
    await engine.init(ctx);
    expect(engine["initialized"]).toBe(true);
  });

  it("export() before init() throws EngineNotInitializedError", async () => {
    const input = createExportEngineInput();
    await expect(engine.export(input, ctx)).rejects.toThrow(EngineNotInitializedError);
  });

  it("dispose() can be called multiple times safely", async () => {
    await engine.init(ctx);
    await engine.dispose();
    await engine.dispose();
    expect(engine["disposed"]).toBe(true);
    expect(engine["initialized"]).toBe(false);
  });

  it("emits EXPORT_STARTED at beginning", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await engine.export(createExportEngineInput({ documentId: "doc-started" }), ctx);

    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_STARTED,
      expect.objectContaining({ documentId: "doc-started" }),
    );
  });

  it("emits EXPORT_PROGRESS per page", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await engine.export(
      createExportEngineInput({
        documentId: "doc-progress",
        document: createDocumentWithPageCount(3),
      }),
      ctx,
    );

    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_PROGRESS,
      expect.objectContaining({ documentId: "doc-progress", current: 1, total: 3 }),
    );
    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_PROGRESS,
      expect.objectContaining({ documentId: "doc-progress", current: 2, total: 3 }),
    );
    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_PROGRESS,
      expect.objectContaining({ documentId: "doc-progress", current: 3, total: 3 }),
    );
  });

  it("emits EXPORT_FINISHED with non-empty buffer", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    const result = await engine.export(
      createExportEngineInput({ documentId: "doc-finished" }),
      ctx,
    );

    expect(result.buffer.byteLength).toBeGreaterThan(0);
    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_FINISHED,
      expect.objectContaining({
        documentId: "doc-finished",
        blobUrl: expect.any(String),
        sizeBytes: expect.any(Number),
        durationMs: expect.any(Number),
      }),
    );
  });

  it("output buffer is a valid PDF (%PDF- header)", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);

    const result = await engine.export(createExportEngineInput(), ctx);

    const header = new Uint8Array(result.buffer.slice(0, 5));
    const headerText = String.fromCharCode(...header);
    expect(headerText).toBe("%PDF-");
  });

  it("export metadata has producer = Anonly", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await engine.export(createExportEngineInput(), ctx);

    expect(mockDoc["setProducer"]).toHaveBeenCalledWith("Anonly");
    expect(mockDoc["setCreator"]).toHaveBeenCalledWith("Anonly");
    expect(mockDoc["setCreationDate"]).toHaveBeenCalledWith(expect.any(Date));
  });

  // ─── ADR-047 §2/§5/§6 — puerto interno ExportJobPool ───

  it("every dispatch uses maxRetriesOverride: 0", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    const pool = createTrackingExportPool();
    const pooledEngine = new ExportEngine(pool);
    await pooledEngine.init(ctx);

    await pooledEngine.export(
      createExportEngineInput({
        documentId: "doc-max-retries-override",
        document: createDocumentWithPageCount(2),
      }),
      ctx,
    );

    // 2 páginas (append-page) + 1 save = 3 despachos.
    expect(pool.calls.length).toBe(3);
    for (const call of pool.calls) {
      expect(call.maxRetriesOverride).toBe(0);
    }

    await pooledEngine.dispose();
  });

  it("same events, order and output bytes with and without injected pool", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const emitSpyA = vi.spyOn(ctx.bus, "emit");
    const resultA = await engine.export(createExportEngineInput({ documentId: "doc-parity" }), ctx);
    const eventsA = emitSpyA.mock.calls.map((call) => call[1]);

    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    const pool = createTrackingExportPool();
    const pooledEngine = new ExportEngine(pool);
    const ctxB = createEngineContext();
    await pooledEngine.init(ctxB);
    const emitSpyB = vi.spyOn(ctxB.bus, "emit");
    const resultB = await pooledEngine.export(
      createExportEngineInput({ documentId: "doc-parity" }),
      ctxB,
    );
    const eventsB = emitSpyB.mock.calls.map((call) => call[1]);

    expect(eventsB).toEqual(eventsA);
    expect(resultB.sizeBytes).toBe(resultA.sizeBytes);
    expect(new Uint8Array(resultB.buffer)).toEqual(new Uint8Array(resultA.buffer));

    await pooledEngine.dispose();
  });

  it("blob URL is created in host, never in the worker", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    const pool = createTrackingExportPool();
    const pooledEngine = new ExportEngine(pool);
    await pooledEngine.init(ctx);
    const createObjectURLSpy = vi.spyOn(URL, "createObjectURL");

    const result = await pooledEngine.export(
      createExportEngineInput({ documentId: "doc-bloburl" }),
      ctx,
    );

    // Un único createObjectURL, en host: ninguno de los closures despachados
    // al pool (ver ExportPoolDispatchParams.run en el fixture) toca
    // createObjectURL — solo invocan el ensamblador (ADR-047 §6).
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(result.buffer.byteLength).toBeGreaterThan(0);

    await pooledEngine.dispose();
  });

  // ─── ADR-059 (Hito 10.5, PR 8) — leyenda de marcadores ───

  it("includeMarkerLegend: false yields exactly pageCount pages and never calls renderLegend", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await engine.export(
      createExportEngineInput({
        document: createDocumentWithPageCount(3),
        options: createExportOptions({ includeMarkerLegend: false }),
        renderPageProvider: provider,
      }),
      ctx,
    );

    // No-regresión de todos los exports existentes (default apagado, ADR-059 §1).
    expect(mockDoc["addPage"]).toHaveBeenCalledTimes(3);
    expect(provider.renderLegend).not.toHaveBeenCalled();
  });

  it("includeMarkerLegend: true yields pageCount + 1 pages", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await engine.export(
      createExportEngineInput({
        document: createDocumentWithPageCount(3),
        groups: [createEntityGroup()], // DNI, placeholder, enabled -> produce una fila de leyenda.
        options: createExportOptions({ includeMarkerLegend: true }),
        renderPageProvider: provider,
      }),
      ctx,
    );

    expect(mockDoc["addPage"]).toHaveBeenCalledTimes(4);
    expect(provider.renderLegend).toHaveBeenCalledTimes(1);
  });

  // ADR-219 §6, caso 24: la leyenda puede ocupar varias páginas.
  it("a legend that spans several pages adds all of them, in order", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const legendPage = (marker: number): EncodedPageImage => ({
      bytes: new Uint8Array([marker, marker, marker, marker]).buffer,
      format: "png",
      widthPx: 50,
      heightPx: 50,
    });
    const provider = createMockRenderPageProvider({
      legendImages: [legendPage(7), legendPage(8), legendPage(9)],
    });

    await engine.export(
      createExportEngineInput({
        document: createDocumentWithPageCount(2),
        groups: [createEntityGroup()],
        options: createExportOptions({ includeMarkerLegend: true }),
        renderPageProvider: provider,
      }),
      ctx,
    );

    // 2 páginas del documento + 3 de leyenda, con una sola llamada a renderLegend.
    expect(provider.renderLegend).toHaveBeenCalledTimes(1);
    expect(mockDoc["addPage"]).toHaveBeenCalledTimes(5);
    // Las de leyenda son PNG (las del documento son JPEG): se embeben las
    // tres, en el orden recibido.
    const embedPng = mockDoc["embedPng"];
    if (!vi.isMockFunction(embedPng)) throw new Error("embedPng debería ser un mock");
    const embeddedMarkers = embedPng.mock.calls.map((call: ReadonlyArray<unknown>) => {
      const bytes = call[0];
      return bytes instanceof ArrayBuffer ? new Uint8Array(bytes)[0] : undefined;
    });
    expect(embeddedMarkers).toEqual([7, 8, 9]);
  });

  it("the save payload carries every legend image received, in order, with the first page size", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    const pool = createTrackingExportPool();
    const pooledEngine = new ExportEngine(pool);
    await pooledEngine.init(ctx);
    const legendImages: ReadonlyArray<EncodedPageImage> = [1, 2].map((marker) => ({
      bytes: new Uint8Array([marker]).buffer,
      format: "png",
      widthPx: 50,
      heightPx: 50,
    }));

    await pooledEngine.export(
      createExportEngineInput({
        document: createDocumentWithPageCount(1, { width: 300, height: 400 }),
        groups: [createEntityGroup()],
        options: createExportOptions({ includeMarkerLegend: true }),
        renderPageProvider: createMockRenderPageProvider({ legendImages }),
      }),
      ctx,
    );

    // 1 append-page + 1 save; el save lleva las dos imágenes.
    expect(pool.calls).toHaveLength(2);
    expect(pool.calls[1]?.payload).toEqual(
      expect.objectContaining({
        legendImages,
        legendPageWidthPt: 300,
        legendPageHeightPt: 400,
      }),
    );

    await pooledEngine.dispose();
  });

  // ADR-190 §5, Export_Engine.md §13 caso 26.
  it("covered pages are exported fully black with the same size and no page render", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const document = createDocumentWithPageCount(2, { width: 200, height: 300 });

    await engine.export(
      createExportEngineInput({
        document,
        options: createExportOptions({ coveredPages: [0] }),
        renderPageProvider: provider,
      }),
      ctx,
    );

    // Página 0 (tapada): nunca se pide su render.
    expect(provider.renderFull).not.toHaveBeenCalledWith(0, expect.anything(), expect.anything());
    // Página 1, sin tapar, sigue pidiendo su render como siempre.
    expect(provider.renderFull).toHaveBeenCalledWith(1, expect.anything(), expect.anything());

    // Las dos páginas se agregan con las MISMAS dimensiones del documento —
    // la tapada no cambia de tamaño por ser sintética.
    const pages = mockDoc["pages"] as ReadonlyArray<{
      readonly width: number;
      readonly height: number;
      readonly drawImage: ReturnType<typeof vi.fn>;
    }>;
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({ width: 200, height: 300 });
    expect(pages[1]).toMatchObject({ width: 200, height: 300 });
    // `drawImage` estira la imagen embebida al tamaño completo de la
    // página — "rectángulo negro lleno con las mismas dimensiones".
    expect(pages[0]!.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ x: 0, y: 0, width: 200, height: 300 }),
    );

    // La imagen embebida para la página 0 es la sintética (PNG), no la que
    // devolvería el render provider (jpeg, 4 bytes por default). Se decodifica
    // el PNG de verdad: que pese 69 bytes no prueba que sea negro.
    const embedPngCalls = (mockDoc["embedPng"] as ReturnType<typeof vi.fn>).mock.calls;
    expect(embedPngCalls).toHaveLength(1);
    const [coveredBytes] = embedPngCalls[0] as [ArrayBuffer];
    const png = decodePng(coveredBytes);
    // Un píxel RGB opaco (sin canal alfa que lo vuelva translúcido), negro puro.
    expect(png).toMatchObject({ width: 1, height: 1, bitDepth: 8, colorType: 2, channels: 3 });
    expect(Array.from(png.pixels)).toEqual([0, 0, 0]);
    expect(mockDoc["embedJpg"]).toHaveBeenCalledTimes(1); // la página 1, sin tapar
  });

  // ADR-190 §5 / Export_Engine.md §9: "los duplicados se ignoran".
  it("duplicate coveredPages entries are ignored", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await engine.export(
      createExportEngineInput({
        document: createDocumentWithPageCount(2, { width: 200, height: 300 }),
        options: createExportOptions({ coveredPages: [0, 0, 0] }),
        renderPageProvider: provider,
      }),
      ctx,
    );

    // Una sola página tapada, no tres: dos páginas en total, un solo PNG negro.
    expect(mockDoc["addPage"]).toHaveBeenCalledTimes(2);
    expect(provider.renderFull).toHaveBeenCalledTimes(1);
    expect(provider.renderFull).toHaveBeenCalledWith(1, expect.anything(), expect.anything());
    const embedPngCalls = (mockDoc["embedPng"] as ReturnType<typeof vi.fn>).mock.calls;
    expect(embedPngCalls).toHaveLength(1);
    expect(Array.from(decodePng((embedPngCalls[0] as [ArrayBuffer])[0]).pixels)).toEqual([0, 0, 0]);
    expect(mockDoc["embedJpg"]).toHaveBeenCalledTimes(1);
  });

  // ADR-190 §5 / Export_Engine.md §13 caso 26: "con `coveredPages` ausente o
  // vacío, el export es bit a bit el mismo que antes".
  it("empty coveredPages leaves the export identical to an absent one", async () => {
    async function exportWith(coveredPages: ReadonlyArray<number> | undefined): Promise<{
      readonly buffer: ArrayBuffer;
      readonly calls: Record<string, unknown>;
    }> {
      const localEngine = new ExportEngine();
      const localDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(localDoc));
      await localEngine.init(ctx);
      const provider = createMockRenderPageProvider();
      try {
        const output = await localEngine.export(
          createExportEngineInput({
            document: createDocumentWithPageCount(3, { width: 200, height: 300 }),
            options: createExportOptions(coveredPages === undefined ? {} : { coveredPages }),
            renderPageProvider: provider,
          }),
          ctx,
        );
        const pages = localDoc["pages"] as ReadonlyArray<{
          readonly width: number;
          readonly height: number;
          readonly drawImage: ReturnType<typeof vi.fn>;
        }>;
        return {
          buffer: output.buffer,
          calls: {
            renderFull: provider.renderFull.mock.calls.map(([index]) => index),
            addPage: (localDoc["addPage"] as ReturnType<typeof vi.fn>).mock.calls,
            embedJpg: (localDoc["embedJpg"] as ReturnType<typeof vi.fn>).mock.calls,
            embedPng: (localDoc["embedPng"] as ReturnType<typeof vi.fn>).mock.calls,
            drawImage: pages.map((page) => page.drawImage.mock.calls),
          },
        };
      } finally {
        await localEngine.dispose();
      }
    }

    const absent = await exportWith(undefined);
    const empty = await exportWith([]);

    expect(empty.calls).toEqual(absent.calls);
    expect(new Uint8Array(empty.buffer)).toEqual(new Uint8Array(absent.buffer));
    // Sanidad: las tres páginas se renderizaron (ninguna quedó tapada).
    expect(empty.calls["renderFull"]).toEqual([0, 1, 2]);
    expect(empty.calls["embedPng"]).toEqual([]);
  });

  it("absent coveredPages leaves the export unchanged", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const document = createDocumentWithPageCount(2);

    await engine.export(createExportEngineInput({ document, renderPageProvider: provider }), ctx);

    // Sin coveredPages: las dos páginas piden su render, como siempre.
    expect(provider.renderFull).toHaveBeenCalledTimes(2);
    expect(provider.renderFull).toHaveBeenCalledWith(0, expect.anything(), expect.anything());
    expect(provider.renderFull).toHaveBeenCalledWith(1, expect.anything(), expect.anything());
    expect(mockDoc["addPage"]).toHaveBeenCalledTimes(2);
  });

  it("EXPORT_FINISHED carries the output and pdfA of the options", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await engine.export(
      createExportEngineInput({
        documentId: "doc-finished-output",
        options: createExportOptions({ output: "pdf-image", pdfA: false }),
      }),
      ctx,
    );

    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_FINISHED,
      expect.objectContaining({
        documentId: "doc-finished-output",
        output: "pdf-image",
        pdfA: false,
      }),
    );
  });
});

describe("ExportEngine — el Word limpio (ADR-243)", () => {
  const docxOptions = (extra: Partial<Parameters<typeof createExportOptions>[0]> = {}) =>
    createExportOptions({ output: "docx", filename: "anonimizado.docx", ...extra });

  async function setup(replacementWords = 2) {
    const word = await buildCleanWord();
    const page = createPage({ index: 0, words: word.words });
    const first = word.words[1];
    const group = createEntityGroup({
      canonicalValue: "Juan Pérez",
      replacementValue: "[PERSONA-01]",
      members: [
        {
          occurrenceId: "o1",
          value: "Juan Pérez",
          pageIndex: 0,
          bbox: { x: 50, y: 10, width: 75, height: 10 },
          source: "regex" as never,
        },
      ],
    });
    void first;
    void replacementWords;
    return { word, page, group };
  }

  it("unseen-text pages are left out of every PDF output", async () => {
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    const provider = createMockRenderPageProvider();
    const document = createDocument({
      pageCount: 2,
      pages: [createPage({ index: 0 }), createPage({ index: 1, origin: "unseen-text" })],
    });
    await engine.export(
      createExportEngineInput({ document, renderPageProvider: provider, groups: [] }),
      ctx,
    );
    expect(provider.renderFull).toHaveBeenCalledTimes(1);
  });

  it("a docx export writes and verifies the clean Word", async () => {
    const { word, page, group } = await setup();
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const out = await engine.export(
      createExportEngineInput({
        document: createDocument({ sourceFormat: "docx", pageCount: 1, pages: [page] }),
        groups: [group],
        options: docxOptions(),
        renderPageProvider: provider,
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      }),
      ctx,
    );
    const text = await documentText(out.buffer);
    expect(text).toContain("[PERSONA-01]");
    expect(text).not.toContain("Pérez");
    expect(provider.renderFull).not.toHaveBeenCalled();
    expect(provider.renderLegend).not.toHaveBeenCalled();
  });

  it("a docx export with an unlocated replacement fails with its page and box", async () => {
    const { word, page } = await setup();
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const stray = createEntityGroup({
      canonicalValue: "Inventado",
      members: [
        {
          occurrenceId: "o9",
          value: "Inventado",
          pageIndex: 0,
          bbox: { x: 500, y: 700, width: 40, height: 10 },
          source: "regex" as never,
        },
      ],
    });
    const failure = await engine
      .export(
        createExportEngineInput({
          document: createDocument({ sourceFormat: "docx", pageCount: 1, pages: [page] }),
          groups: [stray],
          options: docxOptions(),
          renderPageProvider: provider,
          docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
        }),
        ctx,
      )
      .then(
        () => undefined,
        (err: unknown) => err,
      );
    expect(failure).toBeInstanceOf(ExportDocxUnlocatedError);
    expect((failure as ExportDocxUnlocatedError).details).toMatchObject({
      replacements: [{ pageIndex: 0, bbox: { x: 500, y: 700, width: 40, height: 10 } }],
    });
    expect(JSON.stringify((failure as ExportDocxUnlocatedError).details)).not.toContain(
      "Inventado",
    );
    expect(provider.coverImagePart).not.toHaveBeenCalled();
    expect(WORD_TEXT.length).toBeGreaterThan(0);
  });

  it("a docx export with includeMarkerLegend passes the legend rows to writeCleanDocx", async () => {
    const { word, page, group } = await setup();
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const withLegend = await documentText(
      (
        await engine.export(
          createExportEngineInput({
            document: createDocument({ sourceFormat: "docx", pageCount: 1, pages: [page] }),
            groups: [group],
            options: docxOptions({ includeMarkerLegend: true }),
            renderPageProvider: provider,
            docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
          }),
          ctx,
        )
      ).buffer,
    );
    expect(withLegend).toContain("Referencia de marcadores");
    expect(withLegend).toContain("<w:tbl>");
    expect(provider.renderLegend).not.toHaveBeenCalled();
  });

  it("a docx export without includeMarkerLegend passes no legend rows", async () => {
    const { word, page, group } = await setup();
    const writes: unknown[] = [];
    const pool = {
      dispatch: (params: { readonly run: () => Promise<unknown>; readonly payload?: unknown }) => {
        if (
          typeof params.payload === "object" &&
          params.payload !== null &&
          "legendRows" in params.payload
        ) {
          writes.push(params.payload);
        }
        return params.run();
      },
    };
    const engine = new ExportEngine(pool);
    const ctx = createEngineContext();
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const out = await engine.export(
      createExportEngineInput({
        document: createDocument({ sourceFormat: "docx", pageCount: 1, pages: [page] }),
        groups: [group],
        options: docxOptions({ includeMarkerLegend: false }),
        renderPageProvider: provider,
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      }),
      ctx,
    );
    // Una sola escritura, sin ninguna fila de leyenda.
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ op: "write-docx", legendRows: [] });
    const text = await documentText(out.buffer);
    expect(text).toContain("[PERSONA-01]");
    expect(text).not.toContain("Referencia de marcadores");
    expect(text).not.toContain("<w:tbl>");
    expect(provider.renderLegend).not.toHaveBeenCalled();
    // El progreso no cambia: plan y escritura, sin imágenes.
    const progress = vi
      .mocked(ctx.bus.emit)
      .mock.calls.filter((call) => call[1] === EngineEvents.EXPORT_PROGRESS)
      .map((call) => call[2] as { current: number; total: number });
    expect(progress).toEqual([
      expect.objectContaining({ current: 1, total: 2 }),
      expect.objectContaining({ current: 2, total: 2 }),
    ]);
  });
});

// ─── ADR-244 (PDF con texto) y ADR-246 (PDF/A y el fork), con la librería y pdfjs reales ───

describe("ExportEngine — PDF con texto y no regresión del fork (ADR-244, ADR-246) — contract", () => {
  const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../..");
  const BASELINE_PDF = resolve(REPO_ROOT, "tests/fixtures/export-1.1-baseline.pdf");

  let engine: ExportEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    vi.clearAllMocks();
    await useRealPdfLib(vi.mocked(PDFDocument.create));
    engine = new ExportEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    await engine.dispose();
  });

  it("pdf-image without pdfA exports exactly as before", async () => {
    // El export de la 1.1, armado con pdf-lib 1.17.1 (`tests/fixtures/generate-export-baseline.ts`).
    const baseline = await loadPdf(await readFile(BASELINE_PDF));
    const document = createDocument({
      pageCount: 2,
      pages: EXPORT_BASELINE_PAGES.map((page, index) =>
        createPage({ index, width: page.widthPt, height: page.heightPt }),
      ),
    });
    const provider = createMockRenderPageProvider({
      perPageImage: (pageIndex) =>
        pageIndex === 0
          ? { bytes: baselineJpeg(), format: "jpeg", widthPx: 24, heightPx: 16 }
          : { bytes: baselinePng(), format: "png", widthPx: 16, heightPx: 12 },
    });

    const output = await engine.export(
      createExportEngineInput({
        document,
        groups: [],
        renderPageProvider: provider,
        options: createExportOptions({
          output: "pdf-image",
          pdfA: false,
          title: EXPORT_BASELINE_TITLE,
        }),
      }),
      ctx,
    );
    const now = await loadPdf(output.buffer);

    // Las mismas páginas, del mismo tamaño.
    expect(now.getPageCount()).toBe(baseline.getPageCount());
    for (let index = 0; index < baseline.getPageCount(); index++) {
      expect(pageSize(now, index)).toEqual(pageSize(baseline, index));
      // Los mismos píxeles: el JPEG pasa tal cual; el PNG, ya descomprimido, y con su máscara alfa.
      const nowImage = pageImageStreams(now, index);
      const baselineImage = pageImageStreams(baseline, index);
      expect(nowImage).toHaveLength(1);
      expect(baselineImage).toHaveLength(1);
      expect(Array.from(decodedImageBytes(nowImage[0]!))).toEqual(
        Array.from(decodedImageBytes(baselineImage[0]!)),
      );
      expect(softMaskPixels(now, nowImage[0]!)).toEqual(
        softMaskPixels(baseline, baselineImage[0]!),
      );
      // Sin texto ni fuentes.
      expect(pageHasTextObjects(now, index)).toBe(false);
      expect(pageHasFonts(now, index)).toBe(false);
    }
    // Las mismas claves de Info, y nada de PDF/A: sin /Metadata, sin /ID ni OutputIntent.
    expect(infoKeys(now)).toEqual(infoKeys(baseline));
    expect(catalogHas(now, "Metadata")).toBe(false);
    expect(catalogHas(now, "OutputIntents")).toBe(false);
    expect(trailerId(now)).toBeUndefined();
  });

  it("a pdf-text export keeps the pdf-image page image and adds the visible words", async () => {
    const input = (output: "pdf-image" | "pdf-text") =>
      createExportEngineInput({
        document: textDocument(),
        groups: [personGroup()],
        renderPageProvider: createMockRenderPageProvider({ bytes: baselineJpeg(), format: "jpeg" }),
        options: createExportOptions({ output }),
        exportedPdfReader: createPdfjsReader(),
      });

    const imageOnly = await loadPdf((await engine.export(input("pdf-image"), ctx)).buffer);
    const withText = await loadPdf((await engine.export(input("pdf-text"), ctx)).buffer);

    // La imagen es la misma, byte por byte.
    const [imageA] = pageImageStreams(imageOnly, 0);
    const [imageB] = pageImageStreams(withText, 0);
    expect(Array.from(rawImageBytes(imageB!))).toEqual(Array.from(rawImageBytes(imageA!)));
    // El PDF imagen sigue sin una sola capa de texto; el PDF con texto la suma encima.
    expect(pageHasTextObjects(imageOnly, 0)).toBe(false);
    expect(pageHasTextObjects(withText, 0)).toBe(true);
    expect(pageContentStrings(withText, 0).join("\n")).toContain("3 Tr");

    // La capa releída por pdfjs tiene las palabras visibles en su lugar, y el reemplazo en el de las tapadas.
    const reread = (
      await createPdfjsReader().readText(
        (await engine.export(input("pdf-text"), ctx)).buffer,
        ctx.abortSignal,
      )
    )[0]!;
    expect(reread.map((word) => word.text)).toEqual(["Hola", "[PERSONA", "01]", "mundo"]);
    const hola = reread.find((word) => word.text === "Hola")!;
    expect(hola.bbox.x).toBeCloseTo(10, 0);
    expect(hola.bbox.y).toBeCloseTo(20, 0);
    expect(hola.bbox.width).toBeCloseTo(40, 0);
    const replacement = reread.filter((word) => word.text === "[PERSONA" || word.text === "01]");
    for (const word of replacement) {
      expect(word.bbox.x).toBeGreaterThanOrEqual(59);
      expect(word.bbox.x + word.bbox.width).toBeLessThanOrEqual(156);
    }
  });

  it("covered pages, hidden-layer-in-words pages and the legend carry no text", async () => {
    const words = (pageIndex: number): Word[] => [
      createWord("Hola", { x: 10, y: 20, width: 40, height: 12 }, "pdf", pageIndex),
      createWord("mundo", { x: 60, y: 20, width: 40, height: 12 }, "pdf", pageIndex),
    ];
    const document = createDocument({
      pageCount: 3,
      pages: [
        createPage({ index: 0, width: 200, height: 100, words: words(0) }),
        createPage({
          index: 1,
          width: 200,
          height: 100,
          words: words(1),
          hiddenLayerInWords: true,
        }),
        createPage({ index: 2, width: 200, height: 100, words: words(2) }),
      ],
    });
    const provider = createMockRenderPageProvider({ bytes: baselineJpeg(), format: "jpeg" });
    // Con una leyenda: una página que se rasteriza como cualquier otra y no lleva texto.
    provider.renderLegend.mockResolvedValue([
      { bytes: baselinePng(), format: "png", widthPx: 16, heightPx: 12 },
    ]);

    const output = await engine.export(
      createExportEngineInput({
        document,
        groups: [personGroup({ members: [personMember(2)] })],
        renderPageProvider: provider,
        options: createExportOptions({
          output: "pdf-text",
          coveredPages: [0],
          includeMarkerLegend: true,
        }),
        exportedPdfReader: createPdfjsReader(),
      }),
      ctx,
    );
    const pdf = await loadPdf(output.buffer);

    expect(pdf.getPageCount()).toBe(4);
    expect(pageHasTextObjects(pdf, 0)).toBe(false); // tapada: sale negra
    expect(pageHasTextObjects(pdf, 1)).toBe(false); // hiddenLayerInWords
    expect(pageHasTextObjects(pdf, 2)).toBe(true);
    expect(pageHasTextObjects(pdf, 3)).toBe(false); // la hoja de referencia
    expect(provider.renderFullWithText).toHaveBeenCalledTimes(1);
    expect(provider.renderFullWithText.mock.calls[0]?.[0]).toBe(2);
    // La página de `hiddenLayerInWords` se rasteriza como en pdf-image: sin la prueba.
    expect(provider.renderFull.mock.calls.map((call) => call[0])).toContain(1);
  });

  it("non-latin scripts are written and reread", async () => {
    // Árabe y hebreo se reordenan al releer, y pdfjs pega palabras: se compara como bolsa de caracteres.
    const samples = ["مرحبا", "שלום", "你好世界", "Привет", "Ünïcödé"];
    const pageWords = samples.map((text, index) =>
      createWord(text, { x: 10 + index * 35, y: 20, width: 32, height: 12 }),
    );
    const document = createDocument({
      pageCount: 1,
      pages: [createPage({ index: 0, width: 200, height: 100, words: pageWords })],
    });
    const bag = (text: string): string => [...text.replace(/\s+/g, "")].sort().join("");

    const output = await engine.export(
      createExportEngineInput({
        document,
        groups: [],
        renderPageProvider: createMockRenderPageProvider({ bytes: baselineJpeg(), format: "jpeg" }),
        options: createExportOptions({ output: "pdf-text" }),
        exportedPdfReader: createPdfjsReader(),
      }),
      ctx,
    );
    const reread = (await createPdfjsReader().readText(output.buffer, ctx.abortSignal))[0]!;
    expect(bag(reread.map((word) => word.text).join(" "))).toBe(bag(samples.join(" ")));
  });
});
