import {
  DetectionSource,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EntityType,
  EventChannel,
  InvalidInputError,
  ReplacementMode,
  type BoundingBox,
  type Document,
  type EngineContext,
  type EntityGroup,
  type ExportOptions,
  type ExportSavePayload,
  type Replacement,
  type UserEntityTypeDefinition,
  type UserEntityTypeId,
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

import { buildMarkerLegend, buildMarkerLegendEntries, ExportEngine } from "../export.engine.js";
import {
  ExportFailedError,
  ExportNoEnabledGroupsError,
  ExportTimeoutError,
} from "../export.errors.js";
import type { ExportEngineInput } from "../export.types.js";

import { baselineJpeg } from "./fixtures/baseline-images.js";
import {
  buildCleanWord,
  buildCleanWordWithImage,
  documentText,
  partBytes,
  pngBytes,
} from "./fixtures/docx-export.js";
import {
  catalogHas,
  catalogXmp,
  loadPdf,
  outputIntentIdentifiers,
  trailerId,
} from "./fixtures/pdf-inspect.js";
import {
  personGroup,
  personMember,
  textDocument,
  textWords,
} from "./fixtures/pdf-text-documents.js";
import { createPdfjsReader } from "./fixtures/pdfjs-reader.js";
import {
  asPdfDocument,
  createCapturingExportPool,
  createDocument,
  createPage,
  createDocumentWithPageCount,
  createEngineContext,
  createWord,
  useRealPdfLib,
  createEntityGroup,
  createExportEngineInput,
  createExportOptions,
  createMockPdfLibDocument,
  createMockRenderPageProvider,
  createShapeAwareExportPool,
} from "./fixtures/test-helpers.js";

describe("ExportEngine — unit", () => {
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

  // ─── Validación de input (§9 restricciones) ───

  it("throws InvalidInputError when input is null", async () => {
    await engine.init(ctx);
    // Cast de frontera contra un caller no tipado (JS/deserializado), mismo
    // patrón que grouping-engine/src/__tests__/edge.test.ts ("throws
    // InvalidInputError when request is null"): un test de un contrato de
    // tipos propios que necesita bypassear el sistema de tipos para construir
    // el input inválido en runtime.
    await expect(engine.export(null as unknown as ExportEngineInput, ctx)).rejects.toThrow(
      InvalidInputError,
    );
  });

  it("throws InvalidInputError when renderPageProvider is missing", async () => {
    await engine.init(ctx);
    const input = createExportEngineInput();
    const invalidInput = {
      ...input,
      renderPageProvider: undefined,
    } as unknown as ExportEngineInput;
    await expect(engine.export(invalidInput, ctx)).rejects.toThrow(InvalidInputError);
  });

  it("throws InvalidInputError when dpi is 0", async () => {
    await engine.init(ctx);
    const input = createExportEngineInput({ options: createExportOptions({ dpi: 0 }) });
    await expect(engine.export(input, ctx)).rejects.toThrow(InvalidInputError);
  });

  it("throws InvalidInputError when dpi exceeds 600", async () => {
    await engine.init(ctx);
    const input = createExportEngineInput({ options: createExportOptions({ dpi: 601 }) });
    await expect(engine.export(input, ctx)).rejects.toThrow(InvalidInputError);
  });

  it("throws InvalidInputError when jpegQuality is below 0.5 for jpeg format", async () => {
    await engine.init(ctx);
    const input = createExportEngineInput({
      options: createExportOptions({ imageFormat: "jpeg", jpegQuality: 0.1 }),
    });
    await expect(engine.export(input, ctx)).rejects.toThrow(InvalidInputError);
  });

  it("allows any jpegQuality when imageFormat is png", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const input = createExportEngineInput({
      options: createExportOptions({ imageFormat: "png", jpegQuality: 0.1 }),
      renderPageProvider: createMockRenderPageProvider({ format: "png" }),
    });
    await expect(engine.export(input, ctx)).resolves.toBeDefined();
  });

  // ─── Resolución de Replacement[] por página (grupos enabled, por página) ───

  it("only includes members of enabled groups for the requested page in replacements", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    const enabledGroupPage0 = createEntityGroup({
      id: "group-enabled-p0",
      enabled: true,
      members: [
        {
          occurrenceId: "occ-a",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 1, y: 2, width: 3, height: 4 },
          source: DetectionSource.Regex,
        },
      ],
    });
    const disabledGroupPage0 = createEntityGroup({
      id: "group-disabled-p0",
      enabled: false,
      members: [
        {
          occurrenceId: "occ-b",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 5, y: 6, width: 7, height: 8 },
          source: DetectionSource.NER,
        },
      ],
    });
    const enabledGroupPage1 = createEntityGroup({
      id: "group-enabled-p1",
      enabled: true,
      members: [
        {
          occurrenceId: "occ-c",
          value: "valor",
          pageIndex: 1,
          bbox: { x: 9, y: 10, width: 11, height: 12 },
          source: DetectionSource.Regex,
        },
      ],
    });

    await engine.export(
      createExportEngineInput({
        document: createDocumentWithPageCount(2),
        groups: [enabledGroupPage0, disabledGroupPage0, enabledGroupPage1],
        renderPageProvider: provider,
      }),
      ctx,
    );

    const page0Call = provider.renderFull.mock.calls.find((call) => call[0] === 0);
    const page1Call = provider.renderFull.mock.calls.find((call) => call[0] === 1);
    const page0Replacements = page0Call?.[1] as ReadonlyArray<Replacement>;
    const page1Replacements = page1Call?.[1] as ReadonlyArray<Replacement>;

    expect(page0Replacements).toHaveLength(1);
    expect(page0Replacements[0]?.groupId).toBe("group-enabled-p0");
    expect(page0Replacements[0]?.originalValue).toBe(enabledGroupPage0.canonicalValue);
    expect(page1Replacements).toHaveLength(1);
    expect(page1Replacements[0]?.groupId).toBe("group-enabled-p1");
  });

  // ADR-074 §1/§4: buildPageReplacements es el último salto de la cadena
  // Word → Occurrence → OccurrenceRef → Replacement — se propaga
  // explícitamente, por el precedente de ADR-066 §6 (un campo que "viaja
  // solo" se cayó en silencio una vez con todos los gates en verde).
  it("propagates fragments from the member to the Replacement when present", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const fragments = [
      { x: 0, y: 0, width: 200, height: 12 },
      { x: 0, y: 20, width: 70, height: 12 },
    ];
    const groupWithFragments = createEntityGroup({
      id: "group-fragments",
      enabled: true,
      members: [
        {
          occurrenceId: "occ-fragments",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 200, height: 32 },
          source: DetectionSource.NER,
          fragments,
        },
      ],
    });

    await engine.export(
      createExportEngineInput({ groups: [groupWithFragments], renderPageProvider: provider }),
      ctx,
    );

    const page0Call = provider.renderFull.mock.calls.find((call) => call[0] === 0);
    const replacements = page0Call?.[1] as ReadonlyArray<Replacement>;
    expect(replacements[0]?.fragments).toEqual(fragments);
  });

  it("a member without fragments produces a Replacement without the field", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();
    const groupWithoutFragments = createEntityGroup({
      id: "group-no-fragments",
      enabled: true,
      members: [
        {
          occurrenceId: "occ-no-fragments",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 200, height: 12 },
          source: DetectionSource.Regex,
        },
      ],
    });

    await engine.export(
      createExportEngineInput({ groups: [groupWithoutFragments], renderPageProvider: provider }),
      ctx,
    );

    const page0Call = provider.renderFull.mock.calls.find((call) => call[0] === 0);
    const replacements = page0Call?.[1] as ReadonlyArray<Replacement>;
    expect(replacements[0]?.fragments).toBeUndefined();
  });

  // ─── Selección de embedJpg/embedPng por formato ───

  it("uses embedPng when EncodedPageImage.format is png", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await engine.export(
      createExportEngineInput({
        renderPageProvider: createMockRenderPageProvider({ format: "png" }),
      }),
      ctx,
    );

    expect(mockDoc["embedPng"]).toHaveBeenCalledTimes(1);
    expect(mockDoc["embedJpg"]).not.toHaveBeenCalled();
  });

  it("uses embedJpg when EncodedPageImage.format is jpeg", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await engine.export(
      createExportEngineInput({
        renderPageProvider: createMockRenderPageProvider({ format: "jpeg" }),
      }),
      ctx,
    );

    expect(mockDoc["embedJpg"]).toHaveBeenCalledTimes(1);
    expect(mockDoc["embedPng"]).not.toHaveBeenCalled();
  });

  // ─── Reintentos (§11/§12: "Export reintenta el ensamblado solo si pdf-lib falla") ───

  it("retries embed once on pdf-lib failure, then succeeds without emitting EXPORT_FAILED", async () => {
    const mockDoc = createMockPdfLibDocument({ embedFailTimes: 1 });
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    const result = await engine.export(createExportEngineInput(), ctx);

    expect(result.buffer.byteLength).toBeGreaterThan(0);
    expect(mockDoc["embedJpg"]).toHaveBeenCalledTimes(2);
    expect(emitSpy).not.toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_FAILED,
      expect.anything(),
    );
  });

  it("throws ExportFailedError and emits EXPORT_FAILED after exhausting retries on embed failure", async () => {
    const mockDoc = createMockPdfLibDocument({ embedFailTimes: 5 });
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await expect(engine.export(createExportEngineInput(), ctx)).rejects.toThrow(ExportFailedError);

    expect(mockDoc["embedJpg"]).toHaveBeenCalledTimes(2); // intento inicial + 1 retry (MAX_RETRIES=1)
    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_FAILED,
      expect.objectContaining({
        error: expect.objectContaining({ code: EngineErrorCode.EXPORT_FAILED }),
      }),
    );
  });

  it("removes the stray page added before a drawImage failure, then retries cleanly", async () => {
    const mockDoc = createMockPdfLibDocument({ drawImageFailTimes: 1 });
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    const result = await engine.export(createExportEngineInput(), ctx);

    expect(result.buffer.byteLength).toBeGreaterThan(0);
    expect(mockDoc["removePage"]).toHaveBeenCalledTimes(1);
    expect(mockDoc["addPage"]).toHaveBeenCalledTimes(2); // el primero se revierte, el segundo queda.
    expect((mockDoc["pages"] as unknown[]).length).toBe(1);
  });

  it("retries save() once on pdf-lib failure, then succeeds", async () => {
    const mockDoc = createMockPdfLibDocument({ saveFailTimes: 1 });
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    const result = await engine.export(createExportEngineInput(), ctx);

    expect(result.buffer.byteLength).toBeGreaterThan(0);
    expect(mockDoc["save"]).toHaveBeenCalledTimes(2);
  });

  it("throws ExportFailedError after exhausting retries on save() failure", async () => {
    const mockDoc = createMockPdfLibDocument({ saveFailTimes: 5 });
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await expect(engine.export(createExportEngineInput(), ctx)).rejects.toThrow(ExportFailedError);
    expect(mockDoc["save"]).toHaveBeenCalledTimes(2);
  });

  // ─── ADR-047 §5 — normalización por code en el borde del puerto ───

  it("deserialized EXPORT_TIMEOUT is retried like the local one", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);

    // Un EXPORT_TIMEOUT que "cruzó el worker" llega deserializado: instancia
    // genérica con el code correcto, NO instanceof ExportTimeoutError
    // (Contracts.md §4, EngineError.deserialize).
    const localTimeout = new ExportTimeoutError("doc-deserialized-timeout", 0, 30_000);
    const deserialized = EngineError.deserialize(localTimeout.serialize());
    expect(deserialized).not.toBeInstanceOf(ExportTimeoutError);

    const pool = {
      dispatch: <T>(_params: {
        readonly run: () => Promise<T>;
        readonly signal: AbortSignal;
        readonly payload?: unknown;
        readonly maxRetriesOverride?: number;
      }): Promise<T> => Promise.reject(deserialized),
    };
    const pooledEngine = new ExportEngine(pool);
    await pooledEngine.init(ctx);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    // Ambos intentos (inicial + 1 retry, MAX_RETRIES=1) fallan con el mismo
    // deserializado: sin la normalización por code, `toExportFailure` lo
    // envolvería como ExportFailedError genérico, perdiendo el code
    // EXPORT_TIMEOUT (ADR-047 §5).
    await expect(
      pooledEngine.export(createExportEngineInput({ documentId: "doc-deserialized-timeout" }), ctx),
    ).rejects.toThrow(ExportTimeoutError);

    expect(emitSpy).toHaveBeenCalledWith(
      EventChannel.Export,
      EngineEvents.EXPORT_FAILED,
      expect.objectContaining({
        error: expect.objectContaining({ code: EngineErrorCode.EXPORT_TIMEOUT }),
      }),
    );

    await pooledEngine.dispose();
  });

  it.each([
    { stage: "page", error: new ExportFailedError("doc-remote-error", "remote assembly failed") },
    { stage: "save", error: new ExportFailedError("doc-remote-error", "remote save failed") },
    { stage: "save", error: new ExportTimeoutError("doc-remote-error", 0, 30_000) },
  ])(
    "normalizes deserialized $error.code during $stage and preserves the failure",
    async ({ stage, error }) => {
      const deserialized = EngineError.deserialize(error.serialize());
      const dispatch = vi.fn((params: { readonly payload?: unknown }): Promise<unknown> => {
        const payload = params.payload;
        const isPage = typeof payload === "object" && payload !== null && "pageIndex" in payload;
        if (stage === "save" && isPage) return Promise.resolve(null);
        return Promise.reject(deserialized);
      });
      const pooledEngine = new ExportEngine({ dispatch });
      await pooledEngine.init(ctx);
      const emitSpy = vi.spyOn(ctx.bus, "emit");
      try {
        const rejection: unknown = await pooledEngine
          .export(createExportEngineInput({ documentId: "doc-remote-error" }), ctx)
          .catch((err: unknown) => err);
        expect(rejection).toBeInstanceOf(ExportFailedError);
        if (!(rejection instanceof ExportFailedError))
          throw new Error("Expected a typed export failure");
        expect(rejection.details.reason).toBe(error.details.reason ?? error.message);
        expect(rejection.details.pageIndex).toBe(stage === "page" ? 0 : undefined);
        expect(dispatch).toHaveBeenCalledTimes(stage === "page" ? 2 : 3);
        expect(emitSpy).toHaveBeenCalledWith(
          EventChannel.Export,
          EngineEvents.EXPORT_FAILED,
          expect.objectContaining({
            error: expect.objectContaining({ code: EngineErrorCode.EXPORT_FAILED }),
          }),
        );
        expect(emitSpy.mock.calls.some(([, event]) => event === EngineEvents.EXPORT_FINISHED)).toBe(
          false,
        );
      } finally {
        await pooledEngine.dispose();
      }
    },
  );

  it("throws ExportTimeoutError when renderFull exceeds the export-page timeout", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    const shortTimeoutCtx = createEngineContext({
      config: {
        ...ctx.config,
        workerPool: {
          ...ctx.config.workerPool,
          timeouts: { ...ctx.config.workerPool.timeouts, "export-page": 20 },
        },
      },
    });
    await engine.init(shortTimeoutCtx);

    const input = createExportEngineInput({
      renderPageProvider: createMockRenderPageProvider({ neverResolves: true }),
    });
    await expect(engine.export(input, shortTimeoutCtx)).rejects.toThrow(ExportTimeoutError);
  }, 10_000);

  // ─── No-recuperabilidad a nivel de implementación (§13 casos 8-10) ───
  // El artefacto real se valida en tests/security/security.test.ts con pdf-lib real;
  // acá se valida que la implementación nunca invoca las APIs que introducirían
  // bookmarks/JS/forms/contenido copiado del original.

  it("export has no bookmarks (never copies pages/embeds another PDFDocument)", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await engine.export(createExportEngineInput(), ctx);

    expect(mockDoc["copyPages"]).not.toHaveBeenCalled();
    expect(mockDoc["embedPdf"]).not.toHaveBeenCalled();
  });

  it("export has no JavaScript", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await engine.export(createExportEngineInput(), ctx);

    expect(mockDoc["addJavaScript"]).not.toHaveBeenCalled();
  });

  it("export has no AcroForm", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    await engine.export(createExportEngineInput(), ctx);

    expect(mockDoc["getForm"]).not.toHaveBeenCalled();
  });

  // ─── Tamaño: DPI y formato (§13 casos 5-6, spec §14) ───
  // Export no recodifica imágenes (dominio del RenderPageProvider); estos tests
  // validan que el tamaño final escala con los bytes que el provider entrega,
  // que es exactamente lo que Export controla (ver comentario en test-helpers.ts).

  it("DPI 300 produces larger file than DPI 150", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValueOnce(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const highDpiResult = await engine.export(
      createExportEngineInput({
        options: createExportOptions({ dpi: 300 }),
        renderPageProvider: createMockRenderPageProvider({ bytes: new Uint8Array(8000).buffer }),
      }),
      ctx,
    );

    vi.mocked(PDFDocument.create).mockResolvedValueOnce(asPdfDocument(createMockPdfLibDocument()));
    const lowDpiResult = await engine.export(
      createExportEngineInput({
        options: createExportOptions({ dpi: 150 }),
        renderPageProvider: createMockRenderPageProvider({ bytes: new Uint8Array(800).buffer }),
      }),
      ctx,
    );

    expect(highDpiResult.sizeBytes).toBeGreaterThan(lowDpiResult.sizeBytes);
  });

  it("PNG produces larger file than JPEG q 0.85", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValueOnce(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const pngResult = await engine.export(
      createExportEngineInput({
        options: createExportOptions({ imageFormat: "png" }),
        renderPageProvider: createMockRenderPageProvider({
          format: "png",
          bytes: new Uint8Array(6000).buffer,
        }),
      }),
      ctx,
    );

    vi.mocked(PDFDocument.create).mockResolvedValueOnce(asPdfDocument(createMockPdfLibDocument()));
    const jpegResult = await engine.export(
      createExportEngineInput({
        options: createExportOptions({ imageFormat: "jpeg", jpegQuality: 0.85 }),
        renderPageProvider: createMockRenderPageProvider({
          format: "jpeg",
          bytes: new Uint8Array(1500).buffer,
        }),
      }),
      ctx,
    );

    expect(pngResult.sizeBytes).toBeGreaterThan(jpegResult.sizeBytes);
  });

  // ─── ADR-055 §5 — tests de sobre, obligatorios ───
  //
  // A diferencia de `createTrackingExportPool` (usada arriba en
  // contract.test.ts, que delega en `params.run()` — el camino in-process)
  // `createShapeAwareExportPool` IGNORA `run()` y resuelve directo con el
  // valor dado por operación — es el único fake de este paquete que cruza de
  // verdad el sobre `COMPLETED.result` (ADR-055 Contexto §2). Sin él, ningún
  // test ejercita `decodeSaveResult` de verdad ni demuestra por qué
  // `append-page` no necesita uno (ver la nota "ADR-055" de cabecera de
  // `export.engine.ts`).
  describe("Sobre del dispatch (ADR-055)", () => {
    it("append-page: export() completa igual con result: null (forma que postea worker/entry.ts, ADR-055 §2)", async () => {
      // worker/entry.ts:100 postea `result: null` para append-page ("Sin
      // datos que devolver: el host solo necesita la confirmación de
      // COMPLETED"). El call site de `exportPage` nunca liga ese valor (nota
      // de cabecera de export.engine.ts) — este test demuestra que export()
      // completa exactamente igual con esa forma remota.
      const remoteSaveBuffer = new TextEncoder().encode("%PDF-remote-append").buffer;
      const pool = createShapeAwareExportPool({
        appendResolvedValue: null,
        saveResolvedValue: remoteSaveBuffer,
      });
      const pooledEngine = new ExportEngine(pool);
      await pooledEngine.init(ctx);

      const result = await pooledEngine.export(
        createExportEngineInput({ documentId: "doc-append-envelope" }),
        ctx,
      );

      expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array(remoteSaveBuffer));

      await pooledEngine.dispose();
    });

    it("append-page: export() completa igual con result: undefined (forma in-process, parity — nota la asimetría null/undefined, ADR-055 §2)", async () => {
      // `dispatchAppendPage` (fallback in-process) devuelve `Promise<void>`:
      // el valor resuelto real es `undefined`, una forma DISTINTA de la que
      // postea el worker remoto (`null` — ver test de arriba). A diferencia
      // de las operaciones CON decoder (donde esta clase de asimetría
      // obligaría a que el decoder acepte ambas formas), acá no importa:
      // ninguna de las dos se lee jamás, así que ninguna puede producir un
      // resultado distinto observable.
      const inProcessSaveBuffer = new TextEncoder().encode("%PDF-inprocess-append").buffer;
      const pool = createShapeAwareExportPool({
        appendResolvedValue: undefined,
        saveResolvedValue: inProcessSaveBuffer,
      });
      const pooledEngine = new ExportEngine(pool);
      await pooledEngine.init(ctx);

      const result = await pooledEngine.export(
        createExportEngineInput({ documentId: "doc-append-parity" }),
        ctx,
      );

      expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array(inProcessSaveBuffer));

      await pooledEngine.dispose();
    });

    it("save: decodes the bare COMPLETED.result posted by worker/entry.ts (ArrayBuffer pelado, ADR-055 §2)", async () => {
      // worker/entry.ts:111 postea `result: buffer` sin envolver — el mismo
      // ArrayBuffer que produce savePdf(). decodeSaveResult acepta esa forma
      // y export() devuelve exactamente ese buffer como resultado final.
      const remoteBuffer = new TextEncoder().encode("%PDF-remote-save").buffer;
      const pool = createShapeAwareExportPool({ saveResolvedValue: remoteBuffer });
      const pooledEngine = new ExportEngine(pool);
      await pooledEngine.init(ctx);

      const result = await pooledEngine.export(
        createExportEngineInput({ documentId: "doc-save-envelope" }),
        ctx,
      );

      expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array(remoteBuffer));
      expect(result.sizeBytes).toBe(remoteBuffer.byteLength);

      await pooledEngine.dispose();
    });

    it("save: decodes the identical in-process shape (parity: save has no envelope, ADR-055 §2)", async () => {
      // A diferencia de NER (`{ spans }` remoto vs. array pelado in-process),
      // `dispatchSave` (fallback in-process) resuelve el mismo ArrayBuffer
      // pelado que produce savePdf() — la MISMA forma que worker/entry.ts
      // postea en el camino remoto (ver test de arriba). Este test usa el
      // mismo fake con un buffer distinto para demostrar explícitamente esa
      // paridad: decodeSaveResult no necesita (ni tiene) una rama especial
      // para un segundo caso.
      const inProcessBuffer = new TextEncoder().encode("%PDF-inprocess-save").buffer;
      const pool = createShapeAwareExportPool({ saveResolvedValue: inProcessBuffer });
      const pooledEngine = new ExportEngine(pool);
      await pooledEngine.init(ctx);

      const result = await pooledEngine.export(
        createExportEngineInput({ documentId: "doc-save-parity" }),
        ctx,
      );

      expect(new Uint8Array(result.buffer)).toEqual(new Uint8Array(inProcessBuffer));

      await pooledEngine.dispose();
    });
  });

  // ─── ADR-059 (Hito 10.5, PR 8) — leyenda de marcadores ───

  describe("Leyenda de marcadores (ADR-059)", () => {
    it("legend groups by type and lists the distinct prefixes used, including mixed levels", () => {
      // "[PERSONA 01]" (nivel 0) y "[PRS-02]" (nivel 2, ADR-057 §4): mismo
      // EntityType, dos niveles distintos -- la fila tiene que listar los dos
      // prefijos, no solo el primero.
      const groupLevel0 = createEntityGroup({
        id: "group-person-1",
        type: EntityType.Person,
        replacementValue: "[PERSONA 01]",
        members: [
          {
            occurrenceId: "occ-1",
            value: "valor",
            pageIndex: 0,
            bbox: { x: 0, y: 0, width: 10, height: 10 },
            source: DetectionSource.NER,
          },
          {
            occurrenceId: "occ-2",
            value: "valor",
            pageIndex: 1,
            bbox: { x: 0, y: 0, width: 10, height: 10 },
            source: DetectionSource.NER,
          },
        ],
      });
      const groupLevel2 = createEntityGroup({
        id: "group-person-2",
        type: EntityType.Person,
        replacementValue: "[PRS-02]",
        members: [
          {
            occurrenceId: "occ-3",
            value: "valor",
            pageIndex: 0,
            bbox: { x: 0, y: 0, width: 10, height: 10 },
            source: DetectionSource.NER,
          },
        ],
      });

      const entries = buildMarkerLegendEntries([groupLevel0, groupLevel2], []);
      // markerCount = miembros (3), no grupos (2).
      expect(entries).toEqual([
        { type: EntityType.Person, prefixes: ["PERSONA", "PRS"], markerCount: 3 },
      ]);

      const rows = buildMarkerLegend(entries, []);
      expect(rows).toEqual([
        { prefixes: "PERSONA, PRS", typeName: "Persona", countLabel: "3 marcadores" },
      ]);
    });

    // ─── ADR-219 §6, caso 22: tipos propios en la hoja de referencia ───

    const USER_TYPE_ID_A: UserEntityTypeId = "user:00000000-0000-4000-8000-00000000000a";
    const USER_TYPE_ID_B: UserEntityTypeId = "user:00000000-0000-4000-8000-00000000000b";
    const USER_TYPE_ID_C: UserEntityTypeId = "user:00000000-0000-4000-8000-00000000000c";
    const USER_TYPE_ID_D: UserEntityTypeId = "user:00000000-0000-4000-8000-00000000000d";
    const USER_TYPE_ID_E: UserEntityTypeId = "user:00000000-0000-4000-8000-00000000000e";
    const USER_TYPE_ID_F: UserEntityTypeId = "user:00000000-0000-4000-8000-00000000000f";

    function userTypeGroup(id: string, type: UserEntityTypeId, label: string): EntityGroup {
      return createEntityGroup({
        id,
        type,
        replacementValue: `[${label} 01]`,
        replacementMode: ReplacementMode.Placeholder,
      });
    }

    it("user types appear in the legend by their name, after the base types", () => {
      const userTypes: ReadonlyArray<UserEntityTypeDefinition> = [
        { id: USER_TYPE_ID_A, name: "Historia clínica" },
      ];
      // El tipo propio llega PRIMERO en la entrada: la fila igual va después.
      const groups = [
        userTypeGroup("g-user", USER_TYPE_ID_A, "HISTORIA CLINICA"),
        createEntityGroup({ id: "g-dni", type: EntityType.DNI, replacementValue: "[DNI 01]" }),
        createEntityGroup({
          id: "g-person",
          type: EntityType.Person,
          replacementValue: "[PERSONA 01]",
        }),
      ];

      const entries = buildMarkerLegendEntries(groups, userTypes);

      expect(entries.map((entry) => entry.type)).toEqual([
        EntityType.Person,
        EntityType.DNI,
        USER_TYPE_ID_A,
      ]);
      expect(buildMarkerLegend(entries, userTypes)).toEqual([
        { prefixes: "PERSONA", typeName: "Persona", countLabel: "1 marcador" },
        { prefixes: "DNI", typeName: "DNI", countLabel: "1 marcador" },
        // El nombre como lo escribió el usuario, no su etiqueta.
        { prefixes: "HISTORIA CLINICA", typeName: "Historia clínica", countLabel: "1 marcador" },
      ]);
    });

    it("user type rows sort by name in Spanish order, then by id", () => {
      // Orden español: Álbum, Igual, Nube, Ñoño, Zeta. En inglés Ñoño iría antes
      // de Nube, y por unidad de código Álbum y Ñoño irían después de Zeta. "Igual" está dos veces
      // para el desempate por id.
      const userTypes: ReadonlyArray<UserEntityTypeDefinition> = [
        { id: USER_TYPE_ID_A, name: "Zeta" },
        { id: USER_TYPE_ID_B, name: "Ñoño" },
        { id: USER_TYPE_ID_C, name: "Álbum" },
        { id: USER_TYPE_ID_D, name: "Igual" },
        { id: USER_TYPE_ID_E, name: "Igual" },
        { id: USER_TYPE_ID_F, name: "Nube" },
      ];
      // Llegan en un orden que no es el esperado, con el segundo "Igual" antes.
      const groups = [
        userTypeGroup("g-a", USER_TYPE_ID_A, "ZETA"),
        userTypeGroup("g-e", USER_TYPE_ID_E, "IGUAL"),
        userTypeGroup("g-b", USER_TYPE_ID_B, "ÑOÑO"),
        userTypeGroup("g-c", USER_TYPE_ID_C, "ALBUM"),
        userTypeGroup("g-d", USER_TYPE_ID_D, "IGUAL"),
        userTypeGroup("g-f", USER_TYPE_ID_F, "NUBE"),
      ];

      const entries = buildMarkerLegendEntries(groups, userTypes);

      expect(entries.map((entry) => entry.type)).toEqual([
        USER_TYPE_ID_C, // Álbum
        USER_TYPE_ID_D, // Igual, id ...d
        USER_TYPE_ID_E, // Igual, id ...e
        USER_TYPE_ID_F, // Nube: en español la Ñ va después de la N
        USER_TYPE_ID_B, // Ñoño
        USER_TYPE_ID_A, // Zeta
      ]);
    });

    it("gender prefixes fall under the Person row without touching buildMarkerLegend", () => {
      // No-regresión (ADR-060 §8, Export_Engine.md §14 caso 22): las cuatro
      // filas nuevas de la escalera de labels que ADR-060 §3 agrega para
      // Person femenino/masculino no abren una fila propia en la leyenda --
      // se agrupan por EntityType igual que PERSONA/PERS/PRS, sin que este
      // motor necesite saber que existe un `personGender`.
      const genderedGroups = [
        createEntityGroup({
          id: "g-person-default",
          type: EntityType.Person,
          replacementValue: "[PERSONA 05]",
        }),
        createEntityGroup({
          id: "g-person-mujer",
          type: EntityType.Person,
          replacementValue: "[MUJER 01]",
        }),
        createEntityGroup({
          id: "g-person-hombre",
          type: EntityType.Person,
          replacementValue: "[HOMBRE 02]",
        }),
        createEntityGroup({
          id: "g-person-muj",
          type: EntityType.Person,
          replacementValue: "[MUJ-03]",
        }),
        createEntityGroup({
          id: "g-person-hom",
          type: EntityType.Person,
          replacementValue: "[HOM-04]",
        }),
      ];

      const entries = buildMarkerLegendEntries(genderedGroups, []);
      expect(entries).toEqual([
        {
          type: EntityType.Person,
          prefixes: ["PERSONA", "MUJER", "HOMBRE", "MUJ", "HOM"],
          markerCount: 5,
        },
      ]);

      const rows = buildMarkerLegend(entries, []);
      expect(rows).toEqual([
        {
          prefixes: "PERSONA, MUJER, HOMBRE, MUJ, HOM",
          typeName: "Persona",
          countLabel: "5 marcadores",
        },
      ]);
    });

    it("mask/synthetic/redact groups and disabled groups produce no legend rows", () => {
      const maskGroup = createEntityGroup({ id: "g-mask", replacementMode: ReplacementMode.Mask });
      const syntheticGroup = createEntityGroup({
        id: "g-synth",
        replacementMode: ReplacementMode.Synthetic,
      });
      const redactGroup = createEntityGroup({
        id: "g-redact",
        replacementMode: ReplacementMode.Redact,
      });
      const disabledPlaceholder = createEntityGroup({ id: "g-disabled", enabled: false });

      const entries = buildMarkerLegendEntries(
        [maskGroup, syntheticGroup, redactGroup, disabledPlaceholder],
        [],
      );

      expect(entries).toEqual([]);
    });

    it("initials groups produce no legend rows", () => {
      const initialsGroup = createEntityGroup({
        id: "g-initials",
        type: EntityType.Person,
        replacementMode: ReplacementMode.Initials,
        replacementValue: "M.F.",
      });

      expect(buildMarkerLegendEntries([initialsGroup], [])).toEqual([]);
    });

    it("rows reaching renderLegend are composed strings, never EntityType or EntityGroup", async () => {
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
      await engine.init(ctx);
      const provider = createMockRenderPageProvider();

      await engine.export(
        createExportEngineInput({
          groups: [createEntityGroup()],
          options: createExportOptions({ includeMarkerLegend: true }),
          renderPageProvider: provider,
        }),
        ctx,
      );

      expect(provider.renderLegend).toHaveBeenCalledTimes(1);
      const rows = provider.renderLegend.mock.calls[0]?.[0];
      if (rows === undefined) throw new Error("Expected a legend render call");
      expect(rows).toHaveLength(1);
      for (const row of rows) {
        // Ninguna clave de EntityGroup/EntityType (id, type, canonicalValue,
        // members...) -- solo las tres de MarkerLegendRow, y todas string.
        expect(Object.keys(row).sort()).toEqual(["countLabel", "prefixes", "typeName"]);
        for (const value of Object.values(row)) {
          expect(typeof value).toBe("string");
        }
      }
    });

    it("embeds the legend page with embedJpg when the legend image format is jpeg", async () => {
      const mockDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);
      const provider = createMockRenderPageProvider({
        legendImages: [
          {
            bytes: new Uint8Array([9, 9, 9, 9]).buffer,
            format: "jpeg",
            widthPx: 50,
            heightPx: 50,
          },
        ],
      });

      await engine.export(
        createExportEngineInput({
          groups: [createEntityGroup()],
          options: createExportOptions({ includeMarkerLegend: true }),
          renderPageProvider: provider,
        }),
        ctx,
      );

      // 1 embedJpg de la página del documento (default "jpeg" en
      // createExportOptions) + 1 más de la leyenda = 2.
      expect(mockDoc["embedJpg"]).toHaveBeenCalledTimes(2);
      expect(mockDoc["embedPng"]).not.toHaveBeenCalled();
    });

    it("does not duplicate the legend page when save() is retried after a mid-save failure", async () => {
      const mockDoc = createMockPdfLibDocument({ saveFailTimes: 1 });
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);

      const result = await engine.export(
        createExportEngineInput({
          document: createDocumentWithPageCount(1),
          groups: [createEntityGroup()],
          options: createExportOptions({ includeMarkerLegend: true }),
        }),
        ctx,
      );

      expect(result.buffer.byteLength).toBeGreaterThan(0);
      expect(mockDoc["save"]).toHaveBeenCalledTimes(2);
      // 1 página del documento + 1 leyenda = 2, incluso con un save()
      // reintentado (guard de `state.appendedPages.size` en
      // assembler.ts#savePdf -- sin él, este número sería 3).
      expect(mockDoc["addPage"]).toHaveBeenCalledTimes(2);
    });

    it("renderLegend exceeding the export-page timeout fails the export", async () => {
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
      const shortTimeoutCtx = createEngineContext({
        config: {
          ...ctx.config,
          workerPool: {
            ...ctx.config.workerPool,
            timeouts: { ...ctx.config.workerPool.timeouts, "export-page": 20 },
          },
        },
      });
      await engine.init(shortTimeoutCtx);

      const provider = createMockRenderPageProvider();
      provider.renderLegend.mockImplementation(() => new Promise(() => undefined));

      const input = createExportEngineInput({
        groups: [createEntityGroup()],
        options: createExportOptions({ includeMarkerLegend: true }),
        renderPageProvider: provider,
      });
      await expect(engine.export(input, shortTimeoutCtx)).rejects.toThrow(ExportFailedError);
    }, 10_000);
  });
});

describe("ExportNoEnabledGroupsError", () => {
  // export() nunca la lanza (ADR-032 §3): es el tipo de la validación
  // pre-export del Orchestrator (Hito 9/10). Se prueba su forma acá porque
  // es parte del contrato público del motor (checklist §15.3, §11).
  it("has code EXPORT_NO_ENABLED_GROUPS, engineId export and retryable false", () => {
    const error = new ExportNoEnabledGroupsError("doc-1");
    expect(error.code).toBe(EngineErrorCode.EXPORT_NO_ENABLED_GROUPS);
    expect(error.retryable).toBe(false);
    expect(error.serialize()).toEqual(
      expect.objectContaining({
        code: EngineErrorCode.EXPORT_NO_ENABLED_GROUPS,
        retryable: false,
        details: expect.objectContaining({ documentId: "doc-1" }),
      }),
    );
  });
});

describe("ExportEngine — el Word limpio, unit (ADR-243)", () => {
  const docxOptions = (extra: Partial<Parameters<typeof createExportOptions>[0]> = {}) =>
    createExportOptions({ output: "docx", filename: "anonimizado.docx", ...extra });

  it("covered pages in a docx export redact every word and image of the page", async () => {
    const word = await buildCleanWord();
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const out = await engine.export(
      createExportEngineInput({
        document: createDocument({
          sourceFormat: "docx",
          pageCount: 1,
          pages: [createPage({ index: 0, words: word.words })],
        }),
        groups: [],
        options: docxOptions({ coveredPages: [0] }),
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      }),
      ctx,
    );
    const text = await documentText(out.buffer);
    expect(text).not.toContain("Pérez");
    expect(text).not.toContain("12345678");
    expect(text).toContain("█████");
  });

  it("image covers go through coverImagePart once per part", async () => {
    const word = await buildCleanWordWithImage();
    const pages = [
      createPage({ index: 0, words: [...word.bodyWords, word.ocr] }),
      createPage({ index: 1, words: [{ ...word.ocr, pageIndex: 1 }] }),
    ];
    const member = (pageIndex: number) => ({
      occurrenceId: `o${pageIndex}`,
      value: "DNI",
      pageIndex,
      bbox: word.ocr.bbox,
      source: DetectionSource.Regex,
    });
    const group = createEntityGroup({
      canonicalValue: "DNI",
      replacementValue: "[DNI-01]",
      members: [member(0), member(1)],
    });
    const provider = createMockRenderPageProvider();
    const covered = pngBytes(100, 50, 9);
    provider.coverImagePart.mockImplementation(() =>
      Promise.resolve({ bytes: covered.slice().buffer, mime: "image/png" as const }),
    );
    const ctx = createEngineContext();
    const engine = new ExportEngine();
    await engine.init(ctx);
    const out = await engine.export(
      createExportEngineInput({
        document: createDocument({ sourceFormat: "docx", pageCount: 2, pages }),
        groups: [group],
        options: docxOptions(),
        renderPageProvider: provider,
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      }),
      ctx,
    );
    // Dos tapas (una por dibujo) sobre una sola parte: una sola llamada, con las dos.
    expect(provider.coverImagePart).toHaveBeenCalledTimes(1);
    const request = provider.coverImagePart.mock.calls[0]?.[0];
    expect(request?.mime).toBe("image/png");
    expect(request?.covers).toHaveLength(2);
    expect(request?.covers.every((cover) => cover.replacementValue === "[DNI-01]")).toBe(true);
    // La parte nueva reemplaza a la vieja.
    expect(await partBytes(out.buffer, word.partName)).toEqual(covered);
    // El progreso cuenta la imagen: total = imágenes + 2.
    const progress = vi
      .mocked(ctx.bus.emit)
      .mock.calls.filter((call) => call[1] === EngineEvents.EXPORT_PROGRESS)
      .map((call) => call[2] as { current: number; total: number });
    expect(progress.map((p) => p.total)).toEqual([3, 3, 3]);
    expect(provider.renderFull).not.toHaveBeenCalled();
  });

  it("the docx path does not retry and reports progress per step", async () => {
    const word = await buildCleanWord();
    const page = createPage({ index: 0, words: word.words });
    const input = (): ReturnType<typeof createExportEngineInput> =>
      createExportEngineInput({
        document: createDocument({ sourceFormat: "docx", pageCount: 1, pages: [page] }),
        groups: [],
        options: docxOptions(),
        docx: { cleanPackage: word.cleanPackage.slice(0), alignment: word.alignment.slice(0) },
      });
    const ctx = createEngineContext();
    const engine = new ExportEngine();
    await engine.init(ctx);
    await engine.export(input(), ctx);
    const progress = vi
      .mocked(ctx.bus.emit)
      .mock.calls.filter((call) => call[1] === EngineEvents.EXPORT_PROGRESS)
      .map((call) => call[2] as { current: number; total: number });
    // Sin imágenes tapadas, total = 2: una después del plan y una al escribir.
    expect(progress).toEqual([
      expect.objectContaining({ current: 1, total: 2 }),
      expect.objectContaining({ current: 2, total: 2 }),
    ]);

    // Un fallo del ExportWorker no se reintenta: una sola operación despachada.
    const dispatch = vi.fn(() => Promise.reject(new Error("falló el worker")));
    const failing = new ExportEngine({ dispatch });
    const failCtx = createEngineContext();
    await failing.init(failCtx);
    await expect(failing.export(input(), failCtx)).rejects.toMatchObject({
      code: EngineErrorCode.EXPORT_FAILED,
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

// ─── ADR-244 (la capa del PDF con texto) y ADR-246 (PDF/A) ───

describe("ExportEngine — la capa de texto y PDF/A (ADR-244, ADR-246) — unit", () => {
  let ctx: EngineContext;

  beforeEach(() => {
    vi.clearAllMocks();
    ctx = createEngineContext();
  });

  /** Un export con texto sobre un pool que solo registra: lo que se mira es lo que el host decidió. */
  async function exportWithText(options: {
    readonly document?: Document;
    readonly groups?: ReadonlyArray<EntityGroup>;
    readonly provider?: ReturnType<typeof createMockRenderPageProvider>;
    readonly exportOptions?: Partial<ExportOptions>;
  }): Promise<{
    readonly pool: ReturnType<typeof createCapturingExportPool>;
    readonly provider: ReturnType<typeof createMockRenderPageProvider>;
  }> {
    const pool = createCapturingExportPool();
    const engine = new ExportEngine(pool);
    await engine.init(ctx);
    const provider = options.provider ?? createMockRenderPageProvider();
    await engine.export(
      createExportEngineInput({
        document: options.document ?? textDocument(),
        groups: options.groups ?? [],
        renderPageProvider: provider,
        options: createExportOptions({ output: "pdf-text", ...options.exportOptions }),
        exportedPdfReader: pool.echoReader(),
      }),
      ctx,
    );
    await engine.dispose();
    return { pool, provider };
  }

  const layerTexts = (pool: ReturnType<typeof createCapturingExportPool>): string[] =>
    (pool.appendPayloads[0]?.textLayer ?? []).map((word) => word.text);

  it("words that fail the visibility test leave no mark in the layer", async () => {
    // «Perez» no pasa la prueba (por ejemplo, texto debajo de una caja negra): ni está, ni deja un `[####]`.
    const provider = createMockRenderPageProvider({
      textVisibility: () => ({ status: "ok", visibleWordIndices: [0, 1, 3] }),
    });
    const { pool } = await exportWithText({ provider });

    expect(layerTexts(pool)).toEqual(["Hola", "Juan", "mundo"]);
    const serialized = JSON.stringify(pool.appendPayloads[0]?.textLayer);
    expect(serialized).not.toContain("Perez");
    expect(serialized).not.toContain("#");
    expect(provider.renderFullWithText).toHaveBeenCalledWith(
      0,
      expect.anything(),
      textDocument().pages[0]?.words,
      expect.anything(),
    );
  });

  it("ocr words skip the visibility test", async () => {
    const words = [
      createWord("Escaneado", { x: 10, y: 20, width: 60, height: 12 }, "ocr"),
      createWord("texto", { x: 80, y: 20, width: 40, height: 12 }, "ocr"),
    ];
    const { pool, provider } = await exportWithText({ document: textDocument(words) });

    // Una página sin palabras nativas se dibuja con `renderFull`, como en pdf-image.
    expect(provider.renderFull).toHaveBeenCalledTimes(1);
    expect(provider.renderFullWithText).not.toHaveBeenCalled();
    expect(layerTexts(pool)).toEqual(["Escaneado", "texto"]);
  });

  it("a word touching a cover is left out and the replacement goes once in its widest fragment", async () => {
    // Dos fragmentos: la envolvente cubre «Juan» y «Perez»; el más ancho es el segundo, girado 90°.
    const narrow: BoundingBox = { x: 60, y: 20, width: 40, height: 12 };
    const wide: BoundingBox = { x: 105, y: 20, width: 50, height: 12, rotation: 90 };
    const group = personGroup({
      members: [personMember(0, { x: 60, y: 20, width: 95, height: 12 }, [narrow, wide])],
    });
    const { pool } = await exportWithText({ groups: [group] });
    const layer = pool.appendPayloads[0]?.textLayer ?? [];

    // Las palabras que tocan una tapa no entran; el reemplazo va una sola vez, donde estaba la primera.
    expect(layer.map((word) => word.text)).toEqual(["Hola", "[PERSONA 01]", "mundo"]);
    const replacement = layer[1];
    expect(replacement?.bbox).toEqual(wide);
    expect(replacement?.bbox.rotation).toBe(90);

    // Una palabra que la toca apenas (un píxel adentro) tampoco entra.
    const touching = textWords();
    touching[0] = createWord("Hola", { x: 10, y: 20, width: 51, height: 12 });
    const second = await exportWithText({
      document: textDocument(touching),
      groups: [personGroup()],
    });
    expect(layerTexts(second.pool)).toEqual(["[PERSONA 01]", "mundo"]);
  });

  it("a redact cover adds no text, and a replacement over no word goes in by position", async () => {
    const redact = personGroup({ replacementMode: ReplacementMode.Redact, replacementValue: "" });
    const redacted = await exportWithText({ groups: [redact] });
    expect(layerTexts(redacted.pool)).toEqual(["Hola", "mundo"]);

    // Una tapa sobre un hueco (sin palabras debajo, ni siquiera visibles): va entre los renglones, por `x`.
    const gap = personGroup({
      members: [personMember(0, { x: 120, y: 20, width: 30, height: 12 }, undefined, "occ-gap")],
      replacementValue: "[X]",
    });
    const gapWords = [
      createWord("a", { x: 10, y: 20, width: 20, height: 12 }),
      createWord("b", { x: 160, y: 20, width: 20, height: 12 }),
      createWord("c", { x: 10, y: 50, width: 20, height: 12 }),
    ];
    const placed = await exportWithText({ document: textDocument(gapWords), groups: [gap] });
    expect(layerTexts(placed.pool)).toEqual(["a", "[X]", "b", "c"]);
  });

  it("layer boxes are clipped to the page", async () => {
    const words = [
      // Se sale por la derecha: queda la parte de adentro.
      createWord("borde", { x: 180, y: 20, width: 40, height: 12 }),
      // Cae entera afuera: sin área, sale de la capa.
      createWord("afuera", { x: 250, y: 20, width: 40, height: 12 }),
      // Se sale por arriba y por la izquierda.
      createWord("esquina", { x: -10, y: -5, width: 40, height: 12 }),
    ];
    const { pool } = await exportWithText({ document: textDocument(words) });
    const layer = pool.appendPayloads[0]?.textLayer ?? [];

    expect(layer.map((word) => word.text)).toEqual(["borde", "esquina"]);
    expect(layer[0]?.bbox).toEqual({ x: 180, y: 20, width: 20, height: 12 });
    expect(layer[1]?.bbox).toEqual({ x: 0, y: 0, width: 30, height: 7 });
  });

  it("pdfA declares 2B for pdf-image and 2U for pdf-text", async () => {
    const run = async (exportOptions: Partial<ExportOptions>): Promise<ExportSavePayload> => {
      const { pool } = await exportWithText({ exportOptions });
      const payload = pool.savePayloads[0];
      if (payload === undefined) throw new Error("no hubo save");
      return payload;
    };

    expect((await run({ output: "pdf-image", pdfA: true })).pdfA).toBe("2B");
    expect((await run({ output: "pdf-text", pdfA: true })).pdfA).toBe("2U");
    // Sin PDF/A el campo no está: el ensamblador no llama a convertToPDFA.
    expect("pdfA" in (await run({ output: "pdf-image", pdfA: false }))).toBe(false);
    expect("pdfA" in (await run({ output: "pdf-text", pdfA: false }))).toBe(false);
  });

  it("a pdfA export adds the XMP, a random ID and the sRGB output intent", async () => {
    await useRealPdfLib(vi.mocked(PDFDocument.create));
    const exportPdfA = async (
      output: "pdf-image" | "pdf-text",
      title?: string,
    ): Promise<PDFDocument> => {
      const engine = new ExportEngine();
      await engine.init(ctx);
      const result = await engine.export(
        createExportEngineInput({
          document: textDocument(),
          groups: [],
          renderPageProvider: createMockRenderPageProvider({
            bytes: baselineJpeg(),
            format: "jpeg",
          }),
          options: createExportOptions({
            output,
            pdfA: true,
            ...(title !== undefined ? { title } : {}),
          }),
          exportedPdfReader: createPdfjsReader(),
        }),
        ctx,
      );
      await engine.dispose();
      return loadPdf(result.buffer);
    };

    const first = await exportPdfA("pdf-image", "Mi título");
    const second = await exportPdfA("pdf-image");
    const text = await exportPdfA("pdf-text");

    // El XMP de cero, con la parte y el nivel de la salida.
    const xmp = catalogXmp(first) ?? "";
    expect(xmp).toContain("pdfaid:part");
    expect(xmp).toMatch(/pdfaid:part[^>]*>2</);
    expect(xmp).toMatch(/pdfaid:conformance[^>]*>B</);
    expect(xmp).toContain("Mi título");
    expect(xmp).toContain("Anonly");
    expect(catalogXmp(second) ?? "").not.toContain("dc:title");
    expect(catalogXmp(text) ?? "").toMatch(/pdfaid:conformance[^>]*>U</);
    // Un /ID de 16 bytes aleatorios, distinto en cada export.
    const idA = trailerId(first);
    const idB = trailerId(second);
    expect(idA).toBeDefined();
    expect(idB).toBeDefined();
    expect(idA).not.toEqual(idB);
    // El OutputIntent con el perfil sRGB que trae el fork.
    expect(outputIntentIdentifiers(first)).toEqual(["sRGB IEC61966-2.1"]);
    expect(catalogHas(first, "OutputIntents")).toBe(true);
  });
});
