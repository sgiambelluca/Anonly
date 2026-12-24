import type * as OoxmlModule from "@anonly/ooxml";
import {
  CancelledError,
  DetectionSource,
  EngineDisposedError,
  EngineErrorCode,
  EngineEvents,
  EntityType,
  EventChannel,
  InvalidInputError,
  ReplacementMode,
  type EngineContext,
  type EntityGroup,
  type ExportedPdfReader,
  type UserEntityTypeId,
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

// Caso 30: un plan alterado en el test. Con `dropEdits`, `writeCleanDocx` recibe el plan sin
// cambios ni valores, así que el Word sale con el valor adentro; el resto pasa al paquete real.
const ooxmlOverride = vi.hoisted(() => ({ dropEdits: false }));
vi.mock("@anonly/ooxml", async (importOriginal) => {
  const actual = await importOriginal<typeof OoxmlModule>();
  return {
    ...actual,
    writeCleanDocx: (input: Parameters<typeof OoxmlModule.writeCleanDocx>[0]) =>
      actual.writeCleanDocx(
        ooxmlOverride.dropEdits
          ? { ...input, plan: { ...input.plan, textPlan: { edits: [], values: [] } } }
          : input,
      ),
  };
});

import { ExportEngine } from "../export.engine.js";
import {
  ExportDocxVerifyFailedError,
  ExportFailedError,
  ExportPdfTextVerifyFailedError,
} from "../export.errors.js";

import { buildCleanWord, documentText } from "./fixtures/docx-export.js";
import { personGroup, textDocument } from "./fixtures/pdf-text-documents.js";
import {
  asPdfDocument,
  createCapturingExportPool,
  createWord,
  createDocument,
  createPage,
  createDocumentWithPageCount,
  createEngineContext,
  createEntityGroup,
  createExportEngineInput,
  createExportOptions,
  createMockPdfLibDocument,
  createMockRenderPageProvider,
  createResolvedExportPool,
} from "./fixtures/test-helpers.js";

describe("ExportEngine — edge cases", () => {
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

  it("throws EngineDisposedError after dispose", async () => {
    await engine.init(ctx);
    await engine.dispose();
    await expect(engine.export(createExportEngineInput(), ctx)).rejects.toThrow(
      EngineDisposedError,
    );
  });

  it("throws InvalidInputError on 0 pages", async () => {
    await engine.init(ctx);
    const input = createExportEngineInput({
      document: createDocument({ pageCount: 0, pages: [] }),
    });
    await expect(engine.export(input, ctx)).rejects.toThrow(InvalidInputError);
  });

  it("0 enabled groups logs EXPORT_NO_ENABLED_GROUPS warning and continues", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const warnSpy = vi.spyOn(ctx.logger, "warn");

    const input = createExportEngineInput({
      groups: [
        createEntityGroup({ enabled: false }),
        createEntityGroup({ id: "group-2", enabled: false }),
      ],
    });

    const result = await engine.export(input, ctx);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("grupo habilitado"),
      expect.objectContaining({ code: EngineErrorCode.EXPORT_NO_ENABLED_GROUPS }),
    );
    // caso 2: el export continua y produce un PDF igual que el resto (no aborta).
    expect(result.buffer.byteLength).toBeGreaterThan(0);
  });

  it("0 groups total (array vacio) also logs EXPORT_NO_ENABLED_GROUPS and continues", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const warnSpy = vi.spyOn(ctx.logger, "warn");

    const result = await engine.export(createExportEngineInput({ groups: [] }), ctx);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("grupo habilitado"),
      expect.objectContaining({ code: EngineErrorCode.EXPORT_NO_ENABLED_GROUPS }),
    );
    expect(result.buffer.byteLength).toBeGreaterThan(0);
  });

  it("filename sanitized for PDF injection", async () => {
    // ExportOptions.filename no tiene ningun punto de insercion en el PDF
    // resultante (spec S10, Contracts.md S8 - ni ExportEngineOutput ni
    // ExportFinished exponen un campo de nombre de archivo). Por
    // construccion, ningun valor de filename puede afectar la estructura del
    // PDF: este test prueba exactamente esa propiedad de seguridad (caso 16)
    // con un filename que intenta inyectar sintaxis PDF.
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    const maliciousFilename =
      ") /Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >> (.pdf";
    const result = await engine.export(
      createExportEngineInput({
        options: createExportOptions({ filename: maliciousFilename }),
      }),
      ctx,
    );

    expect(result.buffer.byteLength).toBeGreaterThan(0);
    expect(mockDoc["setTitle"]).not.toHaveBeenCalled();
    expect(mockDoc["addJavaScript"]).not.toHaveBeenCalled();
  });

  it("title with control characters and excessive length is sanitized before setTitle", async () => {
    const mockDoc = createMockPdfLibDocument();
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
    await engine.init(ctx);

    const filler = "y".repeat(600);
    const longTitleWithControlChars = "Documento Confidencial\r\n" + filler;
    await engine.export(
      createExportEngineInput({
        options: createExportOptions({ title: longTitleWithControlChars }),
      }),
      ctx,
    );

    const setTitleMock = mockDoc["setTitle"] as ReturnType<typeof vi.fn>;
    expect(setTitleMock).toHaveBeenCalledTimes(1);
    const sanitizedTitle = setTitleMock.mock.calls[0]?.[0] as string;
    expect(sanitizedTitle).not.toContain("\r");
    expect(sanitizedTitle).not.toContain("\n");
    expect(sanitizedTitle.startsWith("Documento Confidencial")).toBe(true);
    expect(sanitizedTitle.length).toBeLessThanOrEqual(500);
  });

  // Sobre del dispatch, obligatorio (ADR-055 §5): un `ExportJobPool.dispatch()`
  // que resuelve `save` con una forma no reconocida (ni el ArrayBuffer pelado
  // remoto ni el in-process — en este motor son la misma forma, así que
  // cualquier otra cosa es simplemente inválida) tiene que lanzar
  // `ExportFailedError` en vez de dejar que `export()` reviente con un
  // `TypeError` nativo al tratar la basura como `ArrayBuffer` (`new
  // Blob([buffer], ...)`/`buffer.byteLength`, fuera del try/catch de
  // `saveWithRetry` — Code_Standards.md §7: "Prohibido lanzar... Error
  // genérico"; sin el decoder ESE habría sido el modo de falla real). Cada
  // valor de `garbageValues` se usa como resultado de TODOS los dispatch
  // (`createResolvedExportPool`, no `createShapeAwareExportPool`) a
  // propósito: demuestra que `append-page` tolera la misma basura sin
  // problema (no la consume — ver la nota "ADR-055" de cabecera de
  // `export.engine.ts`) mientras `save` no.
  describe("Sobre del dispatch: forma no reconocida (ADR-055 §5)", () => {
    it("save() throws ExportFailedError and emits EXPORT_FAILED for any unrecognized shape (never a silent default)", async () => {
      const garbageValues: ReadonlyArray<unknown> = [
        {},
        null,
        "not-a-recognized-shape",
        [],
        // TypedArray, no ArrayBuffer -- el error real que `savePdf()` evita
        // copiando explícitamente a un ArrayBuffer plano antes de resolver.
        new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      ];

      for (const garbage of garbageValues) {
        const pool = createResolvedExportPool(garbage);
        const pooledEngine = new ExportEngine(pool);
        await pooledEngine.init(ctx);
        const busEmitSpy = vi.spyOn(ctx.bus, "emit");
        busEmitSpy.mockClear();

        const rejection: unknown = await pooledEngine
          .export(createExportEngineInput({ documentId: "doc-save-garbage" }), ctx)
          .catch((err: unknown) => err);

        expect(rejection).toBeInstanceOf(ExportFailedError);
        // Prueba de regresión real (Validación del ADR-055: "revirtiendo el
        // decoder, ese test tiene que fallar"): el mensaje tiene que venir
        // específicamente de `decodeSaveResult`, no de un TypeError
        // accidental al construir el Blob final / leer `.byteLength` de un
        // valor que no es un ArrayBuffer real.
        expect((rejection as ExportFailedError).message).toContain(
          "ExportJobPool.dispatch() resolvió save con una forma no reconocida",
        );

        const failedCall = busEmitSpy.mock.calls.find(
          ([, event]) => event === EngineEvents.EXPORT_FAILED,
        );
        expect(failedCall).toBeDefined();
        // EXPORT_FINISHED nunca se emite para un save que no se pudo
        // decodificar — la falla no se disfraza de export exitoso.
        expect(
          busEmitSpy.mock.calls.some(([, event]) => event === EngineEvents.EXPORT_FINISHED),
        ).toBe(false);

        await pooledEngine.dispose();
      }
    });
  });

  // ─── ADR-059 (Hito 10.5, PR 8) — leyenda de marcadores ───

  describe("Leyenda de marcadores (ADR-059)", () => {
    it("legend active with no placeholder groups adds no page, does not call renderLegend, and warns", async () => {
      const mockDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);
      const provider = createMockRenderPageProvider();
      const warnSpy = vi.spyOn(ctx.logger, "warn");

      await engine.export(
        createExportEngineInput({
          document: createDocumentWithPageCount(2),
          groups: [createEntityGroup({ replacementMode: ReplacementMode.Mask })],
          options: createExportOptions({ includeMarkerLegend: true }),
          renderPageProvider: provider,
        }),
        ctx,
      );

      expect(provider.renderLegend).not.toHaveBeenCalled();
      // Nunca una página en blanco: exactamente pageCount, sin la extra.
      expect(mockDoc["addPage"]).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("leyenda"),
        expect.objectContaining({ documentId: expect.any(String) }),
      );
    });

    // ADR-219 §6, §9, caso 22: sin definición no hay nombre que mostrar.
    const MISSING_USER_TYPE_ID: UserEntityTypeId = "user:00000000-0000-4000-8000-0000000000ff";

    it("a legend user type missing from userTypes rejects the export before rendering any page", async () => {
      const mockDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);
      const provider = createMockRenderPageProvider();
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await expect(
        engine.export(
          createExportEngineInput({
            groups: [
              createEntityGroup({
                id: "g-user",
                type: MISSING_USER_TYPE_ID,
                replacementValue: "[CBU 01]",
              }),
            ],
            options: createExportOptions({ includeMarkerLegend: true }),
            renderPageProvider: provider,
            userTypes: [],
          }),
          ctx,
        ),
      ).rejects.toThrow(InvalidInputError);

      // Antes de rasterizar ninguna página, ni la del documento ni la leyenda.
      expect(provider.renderFull).not.toHaveBeenCalled();
      expect(provider.renderLegend).not.toHaveBeenCalled();
      expect(mockDoc["addPage"]).not.toHaveBeenCalled();
      expect(emitSpy.mock.calls.some(([, event]) => event === EngineEvents.EXPORT_STARTED)).toBe(
        false,
      );
    });

    it("userTypes is not consulted when the legend is off, and a disabled or non-placeholder user group is not validated", async () => {
      const mockDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);

      // Sin leyenda: el tipo propio sin definición no importa.
      await expect(
        engine.export(
          createExportEngineInput({
            groups: [createEntityGroup({ id: "g-user", type: MISSING_USER_TYPE_ID })],
            options: createExportOptions({ includeMarkerLegend: false }),
            userTypes: [],
          }),
          ctx,
        ),
      ).resolves.toBeDefined();

      // Con leyenda, un grupo del tipo propio que no entra a la leyenda
      // (máscara, o apagado) tampoco necesita definición.
      const provider = createMockRenderPageProvider();
      await expect(
        engine.export(
          createExportEngineInput({
            groups: [
              createEntityGroup({
                id: "g-user-mask",
                type: MISSING_USER_TYPE_ID,
                replacementMode: ReplacementMode.Mask,
              }),
              createEntityGroup({ id: "g-user-off", type: MISSING_USER_TYPE_ID, enabled: false }),
            ],
            options: createExportOptions({ includeMarkerLegend: true }),
            renderPageProvider: provider,
            userTypes: [],
          }),
          ctx,
        ),
      ).resolves.toBeDefined();
      expect(provider.renderLegend).not.toHaveBeenCalled();
    });

    it("all 13 entity types still fit in a single legend page", async () => {
      const mockDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);
      const provider = createMockRenderPageProvider();

      const allTypes = Object.values(EntityType);
      const groups = allTypes.map((type, index) =>
        createEntityGroup({
          id: `group-${type}`,
          type,
          replacementValue: `[${type} 01]`,
          members: [
            {
              occurrenceId: `occ-${type}`,
              value: "valor",
              pageIndex: 0,
              bbox: { x: 0, y: index * 10, width: 10, height: 10 },
              source: DetectionSource.Regex,
            },
          ],
        }),
      );

      await engine.export(
        createExportEngineInput({
          groups,
          options: createExportOptions({ includeMarkerLegend: true }),
          renderPageProvider: provider,
        }),
        ctx,
      );

      expect(provider.renderLegend).toHaveBeenCalledTimes(1);
      const [rows] = provider.renderLegend.mock.calls[0] as [ReadonlyArray<unknown>, AbortSignal];
      expect(rows).toHaveLength(13);
      // Caso 24: la leyenda es SIEMPRE una sola página, sin importar cuántos
      // tipos distintos aparezcan -- 1 página del documento + 1 de leyenda.
      expect(mockDoc["addPage"]).toHaveBeenCalledTimes(2);
    });

    it("renderLegend failure retries and then fails the export; never a half-assembled PDF", async () => {
      const mockDoc = createMockPdfLibDocument();
      vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(mockDoc));
      await engine.init(ctx);
      const provider = createMockRenderPageProvider({
        legendError: new Error("renderLegend explotó"),
      });
      const emitSpy = vi.spyOn(ctx.bus, "emit");

      await expect(
        engine.export(
          createExportEngineInput({
            groups: [createEntityGroup()],
            options: createExportOptions({ includeMarkerLegend: true }),
            renderPageProvider: provider,
          }),
          ctx,
        ),
      ).rejects.toThrow(ExportFailedError);

      // Intento inicial + 1 retry (MAX_RETRIES=1) -- mismo patrón que exportPage.
      expect(provider.renderLegend).toHaveBeenCalledTimes(2);
      // Nunca llega a save(): el PDF nunca queda a medio ensamblar ni se
      // emite EXPORT_FINISHED sobre un documento incompleto (caso 25).
      expect(mockDoc["save"]).not.toHaveBeenCalled();
      expect(emitSpy).toHaveBeenCalledWith(
        EventChannel.Export,
        EngineEvents.EXPORT_FAILED,
        expect.anything(),
      );
      expect(emitSpy.mock.calls.some(([, event]) => event === EngineEvents.EXPORT_FINISHED)).toBe(
        false,
      );
    });
  });

  // ADR-190 §5.
  it("coveredPages with an out-of-range index throws InvalidInputError", async () => {
    await engine.init(ctx);
    const document = createDocumentWithPageCount(2);

    await expect(
      engine.export(
        createExportEngineInput({
          document,
          options: createExportOptions({ coveredPages: [2] }), // pageCount=2 -> [0,1]
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
  });

  it("coveredPages with a non-integer index throws InvalidInputError", async () => {
    await engine.init(ctx);
    const document = createDocumentWithPageCount(2);

    await expect(
      engine.export(
        createExportEngineInput({
          document,
          options: createExportOptions({ coveredPages: [0.5] }),
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
  });

  // ADR-238 §5: la salida se valida antes de rasterizar ninguna página.
  it("an output the source format does not admit throws InvalidInputError", async () => {
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await expect(
      engine.export(
        createExportEngineInput({
          document: createDocument({ sourceFormat: "pdf" }),
          options: createExportOptions({ output: "docx", filename: "anonimizado.docx" }),
          renderPageProvider: provider,
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
    expect(provider.renderFull).not.toHaveBeenCalled();
  });

  it("pdfA with a docx output throws InvalidInputError", async () => {
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await expect(
      engine.export(
        createExportEngineInput({
          document: createDocument({ sourceFormat: "docx" }),
          options: createExportOptions({
            output: "docx",
            pdfA: true,
            filename: "anonimizado.docx",
          }),
          renderPageProvider: provider,
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
    expect(provider.renderFull).not.toHaveBeenCalled();
  });

  it("a filename without the output extension throws InvalidInputError", async () => {
    vi.mocked(PDFDocument.create).mockResolvedValue(asPdfDocument(createMockPdfLibDocument()));
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await expect(
      engine.export(
        createExportEngineInput({
          options: createExportOptions({ output: "pdf-image", filename: "anonimizado.docx" }),
          renderPageProvider: provider,
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
    expect(provider.renderFull).not.toHaveBeenCalled();

    // La extensión no distingue mayúsculas.
    const result = await engine.export(
      createExportEngineInput({
        options: createExportOptions({ output: "pdf-image", filename: "ANONIMIZADO.PDF" }),
      }),
      ctx,
    );
    expect(result.buffer.byteLength).toBeGreaterThan(0);
  });
});

describe("ExportEngine — el Word limpio, casos de borde (ADR-243)", () => {
  it("docx output is rejected with docxUnavailable or without the retained package", async () => {
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const word = await buildCleanWord();
    const options = createExportOptions({ output: "docx", filename: "anonimizado.docx" });
    const base = { options, groups: [] };
    const unavailable = createDocument({ sourceFormat: "docx", docxUnavailable: "too-large" });
    await expect(
      engine.export(
        createExportEngineInput({
          ...base,
          document: unavailable,
          docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
    await expect(
      engine.export(
        createExportEngineInput({ ...base, document: createDocument({ sourceFormat: "docx" }) }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
  });

  it("a failed verification throws EXPORT_DOCX_VERIFY_FAILED without the value", async () => {
    const word = await buildCleanWord();
    const group = createEntityGroup({
      canonicalValue: "Juan Pérez",
      replacementValue: "[PERSONA-01]",
      members: [
        {
          occurrenceId: "o1",
          value: "Juan Pérez",
          pageIndex: 0,
          bbox: { x: 50, y: 10, width: 75, height: 10 },
          source: DetectionSource.Regex,
        },
      ],
    });
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const ctx = createEngineContext();
    const engine = new ExportEngine();
    await engine.init(ctx);
    const input = createExportEngineInput({
      document: createDocument({
        sourceFormat: "docx",
        pageCount: 1,
        pages: [createPage({ index: 0, words: word.words })],
      }),
      groups: [group],
      options: createExportOptions({ output: "docx", filename: "a.docx" }),
      docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
    });
    // El plan alterado: el que escribe no recibe ningún cambio, y el valor queda en el Word.
    ooxmlOverride.dropEdits = true;
    let failure: unknown;
    try {
      await engine.export(input, ctx);
    } catch (err: unknown) {
      failure = err;
    } finally {
      ooxmlOverride.dropEdits = false;
    }
    expect(failure).toBeInstanceOf(ExportDocxVerifyFailedError);
    const serialized = JSON.stringify((failure as ExportDocxVerifyFailedError).serialize());
    expect(serialized).toContain(EngineErrorCode.EXPORT_DOCX_VERIFY_FAILED);
    expect((failure as ExportDocxVerifyFailedError).details).toMatchObject({ check: "value" });
    expect(serialized).not.toContain("Pérez");
    expect(serialized).not.toContain("Juan");
    const emitted = vi.mocked(ctx.bus.emit).mock.calls;
    const failed = emitted.filter((call) => call[1] === EngineEvents.EXPORT_FAILED);
    expect(failed).toHaveLength(1);
    expect(JSON.stringify(failed[0]?.[2])).not.toContain("Pérez");
    expect(emitted.some((call) => call[1] === EngineEvents.EXPORT_FINISHED)).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();
    createObjectURL.mockRestore();
  });

  it("a docx legend user type missing from userTypes rejects the export before planning", async () => {
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const word = await buildCleanWord();
    const group = createEntityGroup({ type: "user:inexistente" as never });
    await expect(
      engine.export(
        createExportEngineInput({
          document: createDocument({ sourceFormat: "docx" }),
          groups: [group],
          options: createExportOptions({
            output: "docx",
            filename: "a.docx",
            includeMarkerLegend: true,
          }),
          docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
  });

  it("a docx legend with no placeholder groups adds nothing and warns", async () => {
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const word = await buildCleanWord();
    const out = await engine.export(
      createExportEngineInput({
        document: createDocument({
          sourceFormat: "docx",
          pageCount: 1,
          pages: [createPage({ index: 0, words: word.words })],
        }),
        groups: [],
        options: createExportOptions({
          output: "docx",
          filename: "a.docx",
          includeMarkerLegend: true,
        }),
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      }),
      ctx,
    );
    expect(await documentText(out.buffer)).not.toContain("Referencia de marcadores");
    expect(vi.mocked(ctx.logger.warn)).toHaveBeenCalled();
  });

  it("cancel during a docx export discards the plan", async () => {
    const engine = new ExportEngine();
    const controller = new AbortController();
    const ctx = createEngineContext({ abortSignal: controller.signal });
    await engine.init(ctx);
    const word = await buildCleanWord();
    controller.abort();
    await expect(
      engine.export(
        createExportEngineInput({
          document: createDocument({ sourceFormat: "docx" }),
          groups: [],
          options: createExportOptions({ output: "docx", filename: "a.docx" }),
          docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
        }),
        ctx,
      ),
    ).rejects.toThrow(CancelledError);
  });

  it("cancelling while the file is written leaves no result", async () => {
    const createObjectUrl = vi.spyOn(URL, "createObjectURL");
    const word = await buildCleanWord();
    const inputs = {
      "pdf-image": createExportEngineInput(),
      docx: createExportEngineInput({
        document: createDocument({ sourceFormat: "docx" }),
        groups: [],
        options: createExportOptions({ output: "docx", filename: "a.docx" }),
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      }),
    };
    // La escritura es el `save` del PDF o el `write-docx` del Word; termina bien o falla.
    for (const [output, input] of Object.entries(inputs)) {
      for (const writeFails of [false, true]) {
        const controller = new AbortController();
        const capturing = createCapturingExportPool();
        const cancelled = createEngineContext({ abortSignal: controller.signal });
        const emit = vi.spyOn(cancelled.bus, "emit");
        const engine = new ExportEngine({
          dispatch: async (params) => {
            const payload = params.payload as { readonly op?: string; readonly metadata?: unknown };
            const isWrite = payload.op === "write-docx" || payload.metadata !== undefined;
            const result = await (output === "docx" ? params.run() : capturing.dispatch(params));
            if (isWrite) {
              controller.abort();
              if (writeFails) throw new Error("falla después de cancelar");
            }
            return result;
          },
        });
        await engine.init(cancelled);

        await expect(engine.export(input, cancelled)).rejects.toThrow(CancelledError);

        const events = emit.mock.calls.map(([, event]) => event);
        expect(events).not.toContain(EngineEvents.EXPORT_FINISHED);
        expect(events).not.toContain(EngineEvents.EXPORT_FAILED);
        await engine.dispose();
      }
    }
    expect(createObjectUrl).not.toHaveBeenCalled();
    createObjectUrl.mockRestore();
  });
});

// ─── ADR-244: el PDF con texto falla cerrado ───

describe("ExportEngine — el PDF con texto falla cerrado (ADR-244 §3 y §7) — edge", () => {
  let ctx: EngineContext;
  let createObjectUrl: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ctx = createEngineContext();
    createObjectUrl = vi.spyOn(URL, "createObjectURL");
  });

  async function run(options: {
    readonly provider?: ReturnType<typeof createMockRenderPageProvider>;
    readonly groups?: ReadonlyArray<EntityGroup>;
    readonly alter?: (pageIndex: number, words: ReadonlyArray<Word>) => ReadonlyArray<Word>;
    readonly reader?: ExportedPdfReader;
  }): Promise<{
    readonly outcome: Promise<unknown>;
    readonly pool: ReturnType<typeof createCapturingExportPool>;
    readonly provider: ReturnType<typeof createMockRenderPageProvider>;
    readonly reader: ExportedPdfReader;
  }> {
    const pool = createCapturingExportPool();
    const engine = new ExportEngine(pool);
    await engine.init(ctx);
    const provider = options.provider ?? createMockRenderPageProvider();
    const reader = options.reader ?? pool.echoReader(options.alter);
    const outcome = engine.export(
      createExportEngineInput({
        document: textDocument(),
        groups: options.groups ?? [personGroup()],
        renderPageProvider: provider,
        options: createExportOptions({ output: "pdf-text" }),
        exportedPdfReader: reader,
      }),
      ctx,
    );
    return { outcome, pool, provider, reader };
  }

  function failedEvents(): ReadonlyArray<unknown> {
    return vi
      .mocked(ctx.bus.emit)
      .mock.calls.filter(([, event]) => event === EngineEvents.EXPORT_FAILED)
      .map(([, , payload]) => payload);
  }

  it("an unavailable visibility test fails the export without a file", async () => {
    const provider = createMockRenderPageProvider({
      textVisibility: () => ({ status: "unavailable" }),
    });
    const { outcome, pool } = await run({ provider });

    const error = await outcome.catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ExportPdfTextVerifyFailedError);
    expect((error as ExportPdfTextVerifyFailedError).code).toBe(
      EngineErrorCode.EXPORT_PDF_TEXT_VERIFY_FAILED,
    );
    expect((error as ExportPdfTextVerifyFailedError).details).toMatchObject({
      check: "visibility",
      pageIndex: 0,
    });
    // Sin reintento, sin archivo y sin blob URL.
    expect(provider.renderFullWithText).toHaveBeenCalledTimes(1);
    expect(pool.appendPayloads).toHaveLength(0);
    expect(pool.savePayloads).toHaveLength(0);
    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(failedEvents()).toHaveLength(1);
  });

  it("an original word under a cover in the reread fails the export", async () => {
    // Lo releído trae «Perez» (del original) sobre la tapa: una fuga que el plan no tenía.
    const leak = createWord("Perez", { x: 105, y: 20, width: 50, height: 12 });
    const { outcome, pool } = await run({
      alter: (_pageIndex, words) => [...words, leak],
    });

    const error = (await outcome.catch((err: unknown) => err)) as ExportPdfTextVerifyFailedError;
    expect(error).toBeInstanceOf(ExportPdfTextVerifyFailedError);
    expect(error.details).toMatchObject({ check: "covered", pageIndex: 0 });
    // Sin el texto ni el valor.
    const serialized = JSON.stringify(error.serialize());
    expect(serialized).not.toContain("Perez");
    expect(serialized).not.toContain("Juan");
    // El archivo se escribió pero no se entrega.
    expect(pool.savePayloads).toHaveLength(1);
    expect(createObjectUrl).not.toHaveBeenCalled();
  });

  it("a reread text that is not the planned one fails the export", async () => {
    // Una palabra de más, lejos de cualquier tapa.
    const extra = createWord("extra", { x: 120, y: 70, width: 30, height: 12 });
    const withExtra = await run({ alter: (_pageIndex, words) => [...words, extra] });
    const error = (await withExtra.outcome.catch(
      (err: unknown) => err,
    )) as ExportPdfTextVerifyFailedError;
    expect(error.details).toMatchObject({ check: "text", pageIndex: 0 });
    expect(JSON.stringify(error.serialize())).not.toContain("extra");

    // Una palabra de menos.
    const withoutOne = await run({
      alter: (_pageIndex, words) => words.filter((word) => word.text !== "mundo"),
    });
    const missing = (await withoutOne.outcome.catch(
      (err: unknown) => err,
    )) as ExportPdfTextVerifyFailedError;
    expect(missing.details).toMatchObject({ check: "text" });
  });

  it("glued and reordered rereads with the same characters do not fail", async () => {
    // pdfjs pega palabras (sin espacio de por medio) y reordena el texto bidireccional:
    // los mismos caracteres, en otro orden y pegados, no son una falla.
    const { outcome } = await run({
      groups: [],
      alter: (_pageIndex, words) => {
        const [hola, juan, perez, mundo] = words;
        if (
          hola === undefined ||
          juan === undefined ||
          perez === undefined ||
          mundo === undefined
        ) {
          return words;
        }
        return [
          { ...mundo, text: "odnum" }, // reordenada
          { ...hola, text: "HolaJuan".slice(0, 4) + "Juan" }, // pegada
          perez,
        ];
      },
    });
    await expect(outcome).resolves.toMatchObject({ documentId: "doc-1" });
  });

  it("a failed reread fails the export without retry", async () => {
    const reader: ExportedPdfReader = {
      readText: vi.fn(() => Promise.reject(new Error("pdfjs no pudo leer el archivo"))),
    };
    const { outcome, pool } = await run({ reader });

    const error = await outcome.catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ExportFailedError);
    expect((error as ExportFailedError).code).toBe(EngineErrorCode.EXPORT_FAILED);
    expect(reader.readText).toHaveBeenCalledTimes(1);
    expect(pool.savePayloads).toHaveLength(1);
    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(failedEvents()).toHaveLength(1);
  });

  it("pdf-text without an exported pdf reader is rejected", async () => {
    const engine = new ExportEngine();
    await engine.init(ctx);
    const provider = createMockRenderPageProvider();

    await expect(
      engine.export(
        createExportEngineInput({
          document: textDocument(),
          renderPageProvider: provider,
          options: createExportOptions({ output: "pdf-text" }),
        }),
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);
    // Antes de rasterizar ninguna página.
    expect(provider.renderFull).not.toHaveBeenCalled();
    expect(provider.renderFullWithText).not.toHaveBeenCalled();
    await engine.dispose();
  });
});
