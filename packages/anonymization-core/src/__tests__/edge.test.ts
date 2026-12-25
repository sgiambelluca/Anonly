import { inspect } from "node:util";

import {
  ConvertTimeoutError,
  ImageDecodeFailedError,
  ImageTooLargeError,
  OfficeConvertFailedError,
  OfficePasswordRequiredError,
} from "@anonly/convert-engine";
import { ExportFailedError, type ExportEngineOutput } from "@anonly/export-engine";
import { NerTimeoutError } from "@anonly/ner-engine";
import { PdfInvalidError, PdfPasswordRequiredError } from "@anonly/pdf-engine";
import { RenderFailedError } from "@anonly/render-engine";
import {
  CancelledError,
  ConflictReason,
  DetectionSource,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EngineId,
  EntityType,
  EventChannel,
  InvalidInputError,
  PipelineStage,
  UnsupportedFormatError,
  type Document,
} from "@anonly/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

const pipelineMock = vi.hoisted(() => vi.fn());

vi.mock("@huggingface/transformers", () => ({
  pipeline: pipelineMock,
  env: { allowRemoteModels: true, localModelPath: "/models/", backends: { onnx: { wasm: {} } } },
}));

import { AbortRegistry } from "../abort-registry.js";
import { exportBlobKey, previewBlobKey } from "../blob-tracker.js";
import { LruCache } from "../cache.js";
import { createCore, validateFormatsFile, type ReanalyzeConfigPatch } from "../index.js";
import { selectLineWords } from "../line-words.js";
import { PipelineOrchestrator } from "../orchestrator.js";
import { detectSourceFormat } from "../source-format.js";
import { WorkerPool } from "../worker-pool.js";

import {
  bmpBytes,
  buildOle,
  buildZip,
  bytesOf,
  contentTypesXml,
  DOCX_MAIN_TYPE,
  GOOGLE_SHORTCUT_JSON,
  officeZip,
  PNG_BYTES,
  XLSX_MAIN_TYPE,
} from "./fixtures/source-format-fixtures.js";
import {
  createHiddenLayerHarness,
  createHiddenLayerPage,
  createIncompleteHarness,
  createMockEnginesWithNerPool,
  incompletePages,
  createLayerWord,
  createOcrWordFor,
  createConvertWorkerHarness,
  createOfficeOrchestrator,
  createDeferred,
  createDocument,
  createEngineConfig,
  createEntityGroup,
  createFakeWorker,
  createImportInput,
  createMockEngines,
  createInProcessNerPipelineMock,
  createIntermediatePdf,
  createMockLogger,
  createOcrWorkerHarness,
  createPage,
  createPdfEngineOutput,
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

describe("Orchestrator — edge cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // NER §13 caso 33, última frase (ADR-167 §4): la baja no toca un pool con trabajo.
  it("an idle release blocked by an in-flight ner job unloads nothing", async () => {
    let gate: Promise<void> = Promise.resolve();
    let openGate: () => void = () => {};
    pipelineMock.mockReset();
    pipelineMock.mockImplementation(createInProcessNerPipelineMock(() => gate).implementation);
    vi.useFakeTimers();
    try {
      const core = await createCore({ workerPool: { nerIdleDisposeMs: 500 } });
      try {
        const events = recordNerModelEvents(core);
        await runNerPage(core, 0);

        // Vence el temporizador a los 500 ms contados desde la página 0; una
        // inferencia en vuelo lo tiene que encontrar sin nada que soltar.
        await vi.advanceTimersByTimeAsync(400);
        gate = new Promise<void>((resolve) => {
          openGate = resolve;
        });
        const inFlight = runNerPage(core, 1);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(1000);
        expect(core.engines.ner.isModelReady()).toBe(true);

        openGate();
        await inFlight;
        await runNerPage(core, 2);

        expect(pipelineMock).toHaveBeenCalledTimes(1);
        expect(events).toEqual(["loading", "ready"]);
      } finally {
        await core.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  // T-5 / ADR-164 (Orchestrator §14).
  it("two cores do not share OSD workers", async () => {
    const harnessA = createOcrWorkerHarness(new Map([[0, 90]]));
    const harnessB = createOcrWorkerHarness(new Map([[0, 180]]));
    const coreA = await createCore(undefined, {
      workers: { ocr: harnessA.pageFactory, "ocr-orientation": harnessA.orientationFactory },
    });
    const coreB = await createCore(undefined, {
      workers: { ocr: harnessB.pageFactory, "ocr-orientation": harnessB.orientationFactory },
    });
    try {
      await runOcrPage(coreA, 0);
      expect(harnessA.orientationWorkers).toHaveLength(1);
      expect(harnessB.orientationWorkers).toHaveLength(0);

      await runOcrPage(coreB, 0);
      expect(harnessB.orientationWorkers).toHaveLength(1);
      expect(runMessagesOf(harnessA.orientationWorkers[0]!)).toHaveLength(1);
      expect(runMessagesOf(harnessB.orientationWorkers[0]!)).toHaveLength(1);
    } finally {
      await coreA.dispose();
      await coreB.dispose();
    }
  });

  function makeOrchestrator(overrides?: {
    readonly nerEnabled?: boolean;
    readonly pdfOutput?: ReturnType<typeof createPdfEngineOutput>;
  }): {
    readonly bus: ReturnType<typeof createRealBus>;
    readonly engines: ReturnType<typeof createMockEngines>;
    readonly orchestrator: PipelineOrchestrator;
  } {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(
      engines,
      bus,
      overrides !== undefined
        ? {
            ...(overrides.nerEnabled !== undefined ? { nerEnabled: overrides.nerEnabled } : {}),
            ...(overrides.pdfOutput !== undefined ? { pdfOutput: overrides.pdfOutput } : {}),
          }
        : undefined,
    );
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(
        overrides?.nerEnabled === false
          ? {
              ner: {
                modelId: "x",
                quantization: "q8",
                confidenceThreshold: 0.7,
                batchSize: 1,
                enabled: false,
              },
            }
          : undefined,
      ),
      engines,
    });
    return { bus, engines, orchestrator };
  }

  // ─── ADR-134: `Cancelled` es terminal ───

  describe("un documento cancelado no vuelve a una etapa de trabajo (ADR-134)", () => {
    it("los jobs en vuelo no resucitan el stage ni emiten progreso", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator();

      /*
       * El PDF se queda colgado a mitad del import: reproduce el estado real
       * en el que el usuario aprieta Cancelar — con trabajo ya despachado que
       * va a resolver **después** de que la cancelación se procese.
       */
      let liberarPdf: (() => void) | undefined;
      const pdfColgado = new Promise<void>((resolve) => {
        liberarPdf = resolve;
      });
      const procesoOriginal = vi.mocked(engines.pdf.process);
      const resultadoOriginal = procesoOriginal.getMockImplementation();
      if (resultadoOriginal === undefined)
        throw new Error("Missing PDF process mock implementation");
      procesoOriginal.mockImplementationOnce(async (...args) => {
        await pdfColgado;
        return resultadoOriginal(...args);
      });

      const progresoTrasCancelar: unknown[] = [];
      const importPromise = orchestrator.importDocument(createImportInput());
      await Promise.resolve();

      await orchestrator.cancel("doc-1");
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);

      // Recién ahora se libera el trabajo en vuelo, y se escucha lo que emita.
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => {
        progresoTrasCancelar.push(p);
      });
      liberarPdf?.();
      await importPromise;

      // Antes de ADR-134 el stage volvía a `Detecting` y la UI mostraba
      // "Buscando datos sensibles: página N de N…" medio segundo después de
      // decirle al usuario que había cancelado.
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
      expect(progresoTrasCancelar).toEqual([]);
    });
  });

  // ─── Caso 3: password retry ───

  it("password retry re-runs extraction", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new PdfPasswordRequiredError("doc-1"),
    );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Extracting);

    await orchestrator.retryWithPassword("doc-1", "test1234");

    expect(engines.pdf.process).toHaveBeenCalledTimes(2);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("retryWithPassword rejects without registering an abort controller when the source format is lost", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new PdfPasswordRequiredError("doc-1"),
    );
    await orchestrator.importDocument(createImportInput());
    orchestrator["sourceFormatByDocument"].delete("doc-1");
    const create = vi.spyOn(AbortRegistry.prototype, "create");
    const get = vi.spyOn(AbortRegistry.prototype, "get");

    await expect(orchestrator.retryWithPassword("doc-1", "test1234")).rejects.toThrow(
      InvalidInputError,
    );

    expect(create).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
  });

  // ─── Caso 3 (ADR-049 §6): el error debe inyectarse deserializado — un test
  // que arroja la clase concreta (como el de arriba) pasa igual con el bug
  // vivo, porque el `instanceof` acierta contra la subclase real. Estos dos
  // atraviesan el mismo camino que el transporte real por Worker: el motor
  // sirve `err.serialize()` y el pool reconstruye con `EngineError.deserialize()`
  // un `DeserializedEngineError` genérico, sin la subclase concreta.

  it("deserialized PDF_PASSWORD_REQUIRED keeps stage at Extracting", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    const wireError = EngineError.deserialize(new PdfPasswordRequiredError("doc-1").serialize());
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(wireError);
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Extracting);
    expect(failedSpy).not.toHaveBeenCalled();
  });

  it("deserialized PDF_PASSWORD_REQUIRED is not retried by the pool", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    const wireError = EngineError.deserialize(new PdfPasswordRequiredError("doc-1").serialize());
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(wireError);

    await orchestrator.importDocument(createImportInput());

    // Una sola invocación del despacho (el `run` del pool): sin backoff, sin
    // reintento — `wireError.retryable === false` sobrevive al boundary
    // (ADR-049 §4) y el predicado por defecto del pool lo respeta.
    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Extracting);
  });

  // ─── Caso 3 (ADR-050 §4): el password sobrevive a la re-extracción y llega
  // hasta RenderEngine.loadDocument. Dos tests que ejercitan los dos call
  // sites de `ensureRenderDocumentLoaded` (§2 del spec): el de abajo pasa por
  // `runOcrStage` (documento con páginas `textless`); el siguiente pasa por
  // la rama directa de `runPipelineFrom` (documento con texto nativo, sin
  // OCR). Los dos leen `retainedInputs` — si `retryWithPassword` no lo
  // reescribiera (defecto 1 del Contexto de ADR-050), `loadDocument`
  // recibiría `undefined` como tercer argumento pese a que la contraseña
  // correcta ya se ingresó.

  it("retryWithPassword persists the password in retainedInputs", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    (engines.pdf.process as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new PdfPasswordRequiredError("doc-1"))
      .mockResolvedValueOnce(
        createPdfEngineOutput({
          document: createDocument({
            sourceKind: "scanned",
            pages: [createPage({ index: 0, requiresOCR: true })],
          }),
          textlessPages: [0],
          sourceKind: "scanned",
        }),
      );

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Extracting);

    await orchestrator.retryWithPassword("doc-1", "test1234");

    // `ensureRenderDocumentLoaded` corre acá desde `runOcrStage` (ADR-034
    // §1), que lee `retainedInputs` — no el `retryInput` local de
    // `retryWithPassword`.
    expect(engines.render.loadDocument).toHaveBeenCalledWith(
      "doc-1",
      expect.any(ArrayBuffer),
      "test1234",
    );
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("render loadDocument receives the password after a successful retry", async () => {
    const { engines, orchestrator } = makeOrchestrator(); // doc con texto, sin páginas requiresOCR
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new PdfPasswordRequiredError("doc-1"),
    );

    await orchestrator.importDocument(createImportInput());
    // Antes del retry, el pipeline nunca llegó a ensureRenderDocumentLoaded.
    expect(engines.render.loadDocument).not.toHaveBeenCalled();

    await orchestrator.retryWithPassword("doc-1", "test1234");

    // Documento sin páginas requiresOCR: ensureRenderDocumentLoaded se
    // invoca directo desde runPipelineFrom, antes de Detecting (v1.4.1,
    // caso 25) — único call site real a `loadDocument` para este documento.
    expect(engines.render.loadDocument).toHaveBeenCalledTimes(1);
    const [docId, buffer, password] = (engines.render.loadDocument as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, ArrayBuffer, string | undefined];
    expect(docId).toBe("doc-1");
    expect(buffer.byteLength).toBeGreaterThan(0);
    expect(password).toBe("test1234");
  });

  // ─── Caso 4: PDF_INVALID ───

  it("PDF_INVALID emits PIPELINE_FAILED and frees resources", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new PdfInvalidError("doc-1", "header inválido"),
    );
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(failedSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        error: expect.objectContaining({ code: "PDF_INVALID" }),
      }),
    );

    // Recursos liberados: se puede importar un documento *distinto* de inmediato (MVP, un activo).
    await expect(
      orchestrator.importDocument(createImportInput({ documentId: "doc-2" })),
    ).resolves.toBeUndefined();
  });

  // ─── Caso 4bis: formato no admitido (ADR-238 §4) ───

  it("an unsupported format emits PIPELINE_FAILED with FORMAT_UNSUPPORTED and frees resources", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    const order: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.DOCUMENT_IMPORTED, () => order.push("imported"));
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => order.push(p.stage));
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(
      createImportInput({ buffer: bytesOf("Hola, esto no es un PDF") }),
    );

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(order).toEqual(["imported", PipelineStage.Importing]);
    expect(engines.pdf.process).not.toHaveBeenCalled();
    expect(failedSpy).toHaveBeenCalledTimes(1);
    const failed = failedSpy.mock.calls[0]?.[0] as { error: unknown };
    // Se reconoce por code, nunca por la clase (ADR-049).
    expect(failed.error).toMatchObject({
      code: EngineErrorCode.FORMAT_UNSUPPORTED,
      engineId: "core",
      retryable: false,
      details: { reason: "unknown" },
    });

    // Recursos liberados: se puede importar un documento distinto de inmediato.
    await expect(
      orchestrator.importDocument(createImportInput({ documentId: "doc-2" })),
    ).resolves.toBeUndefined();
    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
  });

  it("each unsupported reason reaches PIPELINE_FAILED", async () => {
    const cases: ReadonlyArray<readonly [string, ArrayBuffer]> = [
      ["office-legacy", buildOle(["WordDocument"])],
      ["office-variant", await officeZip("application/vnd.ms-word.document.macroEnabled.main+xml")],
      [
        "opendocument",
        await buildZip([{ name: "mimetype", data: "application/vnd.oasis.opendocument.text" }]),
      ],
      ["google-shortcut", bytesOf(GOOGLE_SHORTCUT_JSON)],
      ["heic", bytesOf([0, 0, 0, 24], "ftyp", "heic", [0, 0, 0, 0], "mif1", "heic")],
    ];
    for (const [reason, buffer] of cases) {
      const { bus, engines, orchestrator } = makeOrchestrator();
      const failedSpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

      await orchestrator.importDocument(createImportInput({ buffer }));

      expect(engines.pdf.process).not.toHaveBeenCalled();
      expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
        error: { code: "FORMAT_UNSUPPORTED", details: { reason } },
      });
    }
  });

  it("the format is recognized by content, not by name", async () => {
    // Un PDF llamado .docx sigue el camino del PDF.
    const pdfCase = makeOrchestrator();
    await pdfCase.orchestrator.importDocument(createImportInput({ name: "informe.docx" }));
    expect(pdfCase.engines.pdf.process).toHaveBeenCalledTimes(1);
    expect(pdfCase.orchestrator.getState("doc-1").stage).not.toBe(PipelineStage.Failed);

    // Bytes de PNG llamados .pdf siguen el camino de la imagen: el PDF Engine
    // no lee la imagen sino el PDF que arma el Convert Engine (ADR-239 §2).
    const pngCase = makeOrchestrator();
    await pngCase.orchestrator.importDocument(
      createImportInput({ name: "informe.pdf", buffer: PNG_BYTES }),
    );
    expect(pngCase.engines.convert.convertImage).toHaveBeenCalledTimes(1);
    expect(pngCase.engines.pdf.process).toHaveBeenCalledTimes(1);
    const pdfInput = vi.mocked(pngCase.engines.pdf.process).mock.calls[0]?.[0];
    expect(pdfInput).toMatchObject({ sourceFormat: "png" });
    // El buffer es el PDF intermedio del Convert Engine, no los bytes del PNG.
    expect(Array.from(new Uint8Array(pdfInput?.buffer ?? new ArrayBuffer(0)))).toEqual(
      Array.from(new Uint8Array(createIntermediatePdf())),
    );
    expect(Array.from(new Uint8Array(pdfInput?.buffer ?? new ArrayBuffer(0)))).not.toEqual(
      Array.from(new Uint8Array(PNG_BYTES)),
    );
    expect(pngCase.orchestrator.getState("doc-1").stage).not.toBe(PipelineStage.Failed);
  });

  // ─── ADR-238 §2: casos límite del reconocimiento ───

  it("a truncated, ZIP64 or oversized zip is unknown", async () => {
    const unknown = { kind: "unsupported", reason: "unknown" };
    const contentTypes = contentTypesXml(DOCX_MAIN_TYPE);
    const entries = [{ name: "[Content_Types].xml", data: contentTypes }];

    // Sin registro final.
    expect(await detectSourceFormat(await buildZip(entries, { truncated: true }))).toEqual(unknown);
    // Con el desplazamiento del directorio saturado (ZIP64).
    expect(await detectSourceFormat(await buildZip(entries, { zip64: true }))).toEqual(unknown);
    // [Content_Types].xml de más de 1 MiB descomprimido, declarado en el directorio.
    const padding = " ".repeat(1024 * 1024 + 1);
    expect(
      await detectSourceFormat(
        await buildZip([
          { name: "[Content_Types].xml", data: contentTypes + padding, deflate: true },
        ]),
      ),
    ).toEqual(unknown);
    // Lo mismo si el directorio miente sobre el tamaño: lo frena el tope del flujo.
    expect(
      await detectSourceFormat(
        await buildZip([
          {
            name: "[Content_Types].xml",
            data: contentTypes + padding,
            deflate: true,
            declaredUncompressedSize: 100,
          },
        ]),
      ),
    ).toEqual(unknown);
    // Un ZIP cualquiera, sin [Content_Types].xml ni mimetype.
    expect(await detectSourceFormat(await buildZip([{ name: "a.txt", data: "hola" }]))).toEqual(
      unknown,
    );
  });

  it("a BM header with an invalid DIB size is unknown", async () => {
    expect(await detectSourceFormat(bmpBytes(41))).toEqual({
      kind: "unsupported",
      reason: "unknown",
    });
  });

  it("an OLE container over 4096 directory entries is unknown", async () => {
    expect(await detectSourceFormat(buildOle(["WordDocument"], 4100))).toEqual({
      kind: "unsupported",
      reason: "unknown",
    });
    // En el límite exacto todavía se lee.
    expect(await detectSourceFormat(buildOle(["WordDocument"], 4000))).toEqual({
      kind: "unsupported",
      reason: "office-legacy",
      legacy: "doc",
    });
  });

  it("random bytes are unknown", async () => {
    const unknown = { kind: "unsupported", reason: "unknown" };
    expect(await detectSourceFormat(new ArrayBuffer(0))).toEqual(unknown);
    expect(await detectSourceFormat(bytesOf("texto plano cualquiera"))).toEqual(unknown);
    expect(await detectSourceFormat(new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1]).buffer)).toEqual(
      unknown,
    );
    // Un JSON sin doc_id, o con doc_id que no es texto.
    expect(await detectSourceFormat(bytesOf('{"url":"https://example.invalid/x"}'))).toEqual(
      unknown,
    );
    expect(await detectSourceFormat(bytesOf('{"doc_id":7}'))).toEqual(unknown);
    expect(await detectSourceFormat(bytesOf('["doc_id"]'))).toEqual(unknown);
  });

  // ─── ADR-055 §3/§10: lo que resuelve el PdfPool se decodifica, no se castea ───
  //
  // Estos dos tests son el punto entero de D3.2. El pool ignora `run()` y
  // resuelve algo que NO es un `PdfEngineOutput`, tal como haría un PdfWorker
  // desalineado con su consumidor. Con el `dispatch<PdfEngineOutput>` anterior
  // eso compilaba y el pipeline avanzaba con `document`/`textlessPages`
  // undefined — el fallo mudo que ADR-055 existe para cerrar. Ahora
  // `decodePdfEngineOutput` lanza dentro del try de `runExtraction`, y
  // `handleExtractionFailure` lo manda a `failPipeline` (no es
  // PDF_PASSWORD_REQUIRED ni cancelación).

  /**
   * Corre un import completo contra un PdfWorker fake que resuelve `result`
   * (lo que sea) y devuelve el payload del `PIPELINE_FAILED`, si hubo.
   */
  async function importWithPdfWorkerResult(result: unknown): Promise<{
    readonly failedSpy: ReturnType<typeof vi.fn>;
    readonly orchestrator: PipelineOrchestrator;
    readonly engines: ReturnType<typeof createMockEngines>;
  }> {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const pdfWorker = createFakeWorker();

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
      runtime: { workers: { pdf: () => pdfWorker } },
    });

    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    const importPromise = orchestrator.importDocument(createImportInput());
    await vi.waitFor(() => expect(pdfWorker.postMessage).toHaveBeenCalled());
    const runMessage = pdfWorker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string };

    pdfWorker.emitMessage({ type: "COMPLETED", jobId: runMessage.jobId, result });
    await importPromise;

    return { failedSpy, orchestrator, engines };
  }

  it("garbage from the pdf pool fails the pipeline loudly", async () => {
    for (const garbage of [{}, null, "unexpected", []] as ReadonlyArray<unknown>) {
      const { failedSpy, orchestrator, engines } = await importWithPdfWorkerResult(garbage);

      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
      expect(failedSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: "doc-1",
          error: expect.objectContaining({ code: EngineErrorCode.INVALID_INPUT }),
        }),
      );
      // El pool despachó remoto de verdad: el fallback in-process nunca corrió,
      // así que el valor decodificado es genuinamente el que cruzó el transporte.
      expect(engines.pdf.process).not.toHaveBeenCalled();
      // Y nunca llegó a etapas posteriores con un documento roto.
      expect(engines.render.loadDocument).not.toHaveBeenCalled();
    }
  });

  it("an enveloped pdf result fails the pipeline instead of advancing silently", async () => {
    // Un `PdfEngineOutput` perfecto, envuelto: la regresión exacta de ADR-055
    // (Contexto §1, donde el NerWorker posteaba `{ spans }`) trasladada a PDF.
    const { failedSpy, orchestrator } = await importWithPdfWorkerResult({
      output: {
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
        sourceKind: "text",
      },
    });

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(failedSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({ code: EngineErrorCode.INVALID_INPUT }),
      }),
    );
  });

  // ─── Caso 5: OCR de una página falla, el pipeline continúa ───

  it("failed OCR page skipped with warning, pipeline continues", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    const pdfOutput = {
      document: {
        id: "doc-1",
        name: "test.pdf",
        pageCount: 1,
        pages: [
          {
            index: 0,
            width: 595,
            height: 842,
            words: [],
            text: "",
            requiresOCR: true,
            ocrCompleted: false,
          },
        ],
        metadata: { pdfVersion: "1.7", encrypted: false, hasForms: false },
        sourceKind: "scanned" as const,
        importedAt: Date.now(),
      },
      pageCount: 1,
      textlessPages: [0],
      // ADR-065 §4: campo requerido de PdfEngineOutput; vacío es el caso
      // normal (la página en cuestión va por textlessPages, no por región).
      ocrRegions: [],
      sourceKind: "scanned" as const,
    };
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockResolvedValueOnce(pdfOutput);
    // ocr.processSession resuelve con 0 outputs (la página falló internamente
    // y OcrEngine ya la descartó con warning, sin lanzar — comportamiento real).
    (engines.ocr.processSession as ReturnType<typeof vi.fn>).mockResolvedValueOnce([]);

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  // ─── ADR-065 §9: fallo de OCR sobre una región (no una página entera) ───

  it("OCR_PAGE_FAILED over a region leaves the page's native text intact and requiresOCR === false (ADR-065 §9)", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    const nativeWord = createWord({
      text: "confidencial",
      bbox: { x: 10, y: 10, width: 60, height: 12 },
    });
    const region = { pageIndex: 0, bbox: { x: 100, y: 50, width: 200, height: 300 } };
    const pdfOutput = createPdfEngineOutput({
      document: createDocument({
        pages: [
          createPage({ index: 0, requiresOCR: false, words: [nativeWord], text: nativeWord.text }),
        ],
      }),
      // La página tiene texto nativo (no está en textlessPages) y trae una
      // región candidata — camino de ADR-065, no el de página entera.
      textlessPages: [],
      ocrRegions: [region],
    });
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockResolvedValueOnce(pdfOutput);

    // La región falla tras reintentos: OcrEngine emite OCR_PAGE_FAILED, SIN
    // ningún OCR_PAGE_FINISHED para esa página — ninguna fusión corre (ni
    // fuseOcrPage ni fuseOcrRegion). A diferencia del caso 5 de página
    // entera, acá la página YA tenía requiresOCR===false y texto nativo
    // desde la extracción; un fallo de región no debe tocar ninguno de los
    // dos.
    vi.mocked(engines.ocr.processSession).mockImplementationOnce(
      async (
        requests: ReadonlyArray<{ readonly documentId: string; readonly pageIndex: number }>,
      ) => {
        for (const request of requests) {
          bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, {
            documentId: request.documentId,
            pageIndex: request.pageIndex,
            error: {
              code: EngineErrorCode.OCR_PAGE_FAILED,
              engineId: EngineId.Ocr,
              message: "ocr region failed",
              retryable: true,
              details: {},
            },
          });
        }
        return [];
      },
    );

    let regexInputDocument: Document | undefined;
    vi.spyOn(engines.regex, "process").mockImplementation((input) => {
      regexInputDocument = input.document;
      bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: input.document.id,
        occurrenceCount: 0,
        durationMs: 1,
      });
      return Promise.resolve({ documentId: input.document.id, occurrenceCount: 0, durationMs: 1 });
    });

    await orchestrator.importDocument(createImportInput());

    // El pipeline continúa con warning, no PIPELINE_FAILED (mismo criterio
    // que el caso 5 de página entera).
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    const page = regexInputDocument?.pages[0];
    expect(page?.words).toEqual([nativeWord]);
    expect(page?.requiresOCR).toBe(false);
    // Ninguna fusión corrió: ocrCompleted nunca pasó a true para esta página.
    expect(page?.ocrCompleted).toBe(false);
  });

  // ─── Caso 6 (ADR-034 §2): NER desactivado ───

  it("NER disabled skips stage 5 and finishes grouping after REGEX_FINISHED", async () => {
    const { engines, orchestrator } = makeOrchestrator({ nerEnabled: false });

    await orchestrator.importDocument(createImportInput());

    expect(engines.ner.processPages).not.toHaveBeenCalled();
    expect(engines.grouping.finishSession).toHaveBeenCalledWith("doc-1");
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  // ─── Caso 6 (ADR-034 §2), progreso granular: PIPELINE_PROGRESS con NER off ───

  it("NER disabled emits PIPELINE_PROGRESS current = total = pageCount after REGEX_FINISHED", async () => {
    const { bus, orchestrator } = makeOrchestrator({ nerEnabled: false });
    const progressSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, progressSpy);

    await orchestrator.importDocument(createImportInput());

    // Documento por defecto de los fixtures: pageCount 1 (createDocument()).
    expect(progressSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        stage: PipelineStage.Detecting,
        current: 1,
        total: 1,
      }),
    );
  });

  // ─── Caso 9: cancelar un export ───

  it("cancelling an export returns the document to its stage and it can export again", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());
    const stages: PipelineStage[] = [];
    const cancelled = vi.fn();
    const failed = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, ({ stage }) => {
      stages.push(stage);
    });
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, cancelled);
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failed);

    vi.mocked(engines.export.export).mockImplementation(
      (_input: unknown, ctx: { abortSignal: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          ctx.abortSignal.addEventListener("abort", () => reject(new CancelledError("doc-1")));
        }),
    );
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
    const request = (): void => {
      bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });
    };
    request();
    request(); // Espera detrás del primero: se descarta con él.
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(1));
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Exporting);

    bus.emit(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, { documentId: "doc-1" });

    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledTimes(1));
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(stages).toEqual([PipelineStage.Exporting, PipelineStage.Ready]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engines.export.export).toHaveBeenCalledTimes(1);

    // La señal es nueva: el segundo export no nace cancelado.
    request();
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(2));
    const [, second] = vi.mocked(engines.export.export).mock.calls[1]!;
    expect((second as { abortSignal: AbortSignal }).abortSignal.aborted).toBe(false);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Exporting);
    expect(failed).not.toHaveBeenCalled();
  });

  it("reanalyze is rejected while an export waits for a cancelled one", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());
    const first = createDeferred<void>();
    vi.mocked(engines.export.export).mockImplementationOnce(async () => {
      await first.promise;
      throw new CancelledError("doc-1");
    });
    const request = (): void => {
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
    };
    request();
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(1));
    bus.emit(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, { documentId: "doc-1" });
    request();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    await expect(
      orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } }),
    ).rejects.toBeInstanceOf(InvalidInputError);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    first.resolve();
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(2));
  });

  it("an export that finishes after being cancelled leaves no result", async () => {
    for (const ending of ["finished", "failed"] as const) {
      const { bus, engines, orchestrator } = makeOrchestrator();
      await orchestrator.importDocument(createImportInput());
      const revoke = vi.spyOn(URL, "revokeObjectURL");
      const failed = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failed);

      const finish = (blobUrl: string): void =>
        bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
          documentId: "doc-1",
          blobUrl,
          sizeBytes: 1,
          durationMs: 1,
          output: "pdf-image",
          pdfA: false,
        });
      const output = {
        documentId: "doc-1",
        buffer: new ArrayBuffer(1),
        sizeBytes: 1,
        durationMs: 1,
      };
      // El motor no mira la señal: termina cuando el test lo deja.
      const first = createDeferred<void>();
      const second = createDeferred<void>();
      vi.mocked(engines.export.export)
        .mockImplementationOnce(async () => {
          await first.promise;
          if (ending === "finished") {
            finish("blob:cancelado");
            return output;
          }
          const error = new ExportFailedError("doc-1", "tarde");
          bus.emit(EventChannel.Export, EngineEvents.EXPORT_FAILED, {
            documentId: "doc-1",
            error: error.serialize(),
          });
          throw error;
        })
        .mockImplementationOnce(async () => {
          await second.promise;
          finish("blob:bueno");
          return output;
        });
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
      const request = (): void => {
        bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });
      };
      request();
      await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(1));
      bus.emit(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, { documentId: "doc-1" });
      request();
      await new Promise((resolve) => setTimeout(resolve, 0));
      // El siguiente espera a que se cierre la llamada cancelada.
      expect(engines.export.export).toHaveBeenCalledTimes(1);

      first.resolve();
      await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(2));
      expect(failed).not.toHaveBeenCalled();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Exporting);
      if (ending === "finished") expect(revoke).toHaveBeenCalledWith("blob:cancelado");

      second.resolve();
      await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Done));
      expect(revoke).not.toHaveBeenCalledWith("blob:bueno");
      revoke.mockRestore();
      await orchestrator.dispose();
    }
  });

  it("pausing holds the import between jobs and cancelling releases it (ADR-255)", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    const process = vi.mocked(engines.pdf.process);
    const extract = process.getMockImplementation()!;
    process.mockImplementationOnce(async (input, ctx) => {
      // Se pausa con el trabajo ya despachado: termina, y no sigue el próximo.
      orchestrator.setAnalysisPaused("doc-1", true);
      return extract(input, ctx);
    });
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

    const importing = orchestrator.importDocument(createImportInput());
    expect(orchestrator.setAnalysisPaused("otro", true)).toBe(false);
    expect(orchestrator.setAnalysisPaused("doc-1", true)).toBe(true);
    await settle();
    expect(process).not.toHaveBeenCalled();

    orchestrator.setAnalysisPaused("doc-1", false);
    await vi.waitFor(() => expect(process).toHaveBeenCalledTimes(1));
    await settle();
    expect(engines.regex.process).not.toHaveBeenCalled();

    await orchestrator.cancel("doc-1");
    await importing;
    expect(engines.regex.process).not.toHaveBeenCalled();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
    expect(orchestrator.setAnalysisPaused("doc-1", false)).toBe(false);
  });

  it("suspending or closing during a restore leaves nothing loaded (ADR-253)", async () => {
    for (const interrupt of ["suspendPreview", "closeDocument"] as const) {
      const { engines, orchestrator } = makeOrchestrator();
      const load = vi.mocked(engines.render.loadDocument);
      const unload = vi.mocked(engines.render.unloadDocument);
      await orchestrator.importDocument({ ...createImportInput(), deferPreview: true });
      load.mockClear();
      unload.mockClear();
      const loading = createDeferred<void>();
      let loaded = false;
      load.mockImplementationOnce(async () => {
        await loading.promise;
        loaded = true;
      });
      unload.mockImplementation(async () => {
        loaded = false;
      });

      const resuming = orchestrator.resumePreview("doc-1");
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      await orchestrator[interrupt]("doc-1");
      loading.resolve();
      await resuming;

      expect(loaded).toBe(false);
      await orchestrator.dispose();
    }
  });

  // ─── Caso 10: doble export se encola ───

  it("double export queues second request", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    const deferred = createDeferred<void>();
    let callCount = 0;
    vi.mocked(engines.export.export).mockImplementation(async (input: { documentId: string }) => {
      callCount += 1;
      if (callCount === 1) {
        await deferred.promise;
      }
      bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
        documentId: input.documentId,
        blobUrl: `blob:export-${callCount}`,
        sizeBytes: 1,
        durationMs: 1,
        output: "pdf-image",
        pdfA: false,
      });
      return {
        documentId: input.documentId,
        buffer: new Uint8Array([1]).buffer,
        sizeBytes: 1,
        durationMs: 1,
      };
    });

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
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });

    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(1));
    expect(engines.export.export).toHaveBeenCalledTimes(1); // el segundo espera en cola

    deferred.resolve();
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(2));
  });

  // ─── Casos 23-25 (v1.2.1 bug #6 del Escenario 1 E2E + v1.4.1 bug del visor
  // en blanco para documentos con texto nativo — sin ADR, restauran
  // invariantes ya especificadas en §2/§12; ver nota de cabecera del spec) ───

  it("engines receive a copy: retained buffer stays intact if engine detaches its input (caso 23)", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    vi.mocked(engines.pdf.process).mockImplementationOnce(
      async (input: { documentId: string; buffer: ArrayBuffer }) => {
        // Simula lo que hace pdfjs-dist de verdad: transfiere el buffer que
        // recibió a su worker interno, dejándolo detached del lado del motor.
        structuredClone(input.buffer, { transfer: [input.buffer] });
        expect(input.buffer.byteLength).toBe(0);
        return createPdfEngineOutput();
      },
    );

    const importInput = createImportInput();
    await orchestrator.importDocument(importInput);

    // El buffer del caller (mismo que retiene el Orchestrator) nunca se tocó:
    // el motor recibió una copia (`slice(0)`), no el original.
    expect(importInput.buffer.byteLength).toBeGreaterThan(0);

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
    await vi.waitFor(() => expect(engines.render.loadDocument).toHaveBeenCalled());

    // El buffer retenido sigue íntegro para la siguiente entrega (Render, en
    // el export): otra copia distinta, también con bytes usables.
    const [, renderBuffer] = (engines.render.loadDocument as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, ArrayBuffer];
    expect(renderBuffer.byteLength).toBeGreaterThan(0);
  });

  it("no-OCR document loads Render right after extraction, before Ready (caso 25)", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator(); // doc con texto, sin páginas requiresOCR
    const readySpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, readySpy);

    await orchestrator.importDocument(createImportInput());

    // v1.4.1: `render.loadDocument` ya se invocó para cuando importDocument()
    // resuelve (y por lo tanto para cuando ya se emitió PIPELINE_READY),
    // *sin* haber emitido ningún EXPORT_REQUESTED — ya no queda diferido al
    // export (fix del visor en blanco, nota de cabecera del spec).
    expect(readySpy).toHaveBeenCalledTimes(1);
    expect(engines.render.loadDocument).toHaveBeenCalledTimes(1);
    const [docId, buffer] = (engines.render.loadDocument as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, ArrayBuffer];
    expect(docId).toBe("doc-1");
    expect(buffer.byteLength).toBeGreaterThan(0);
    expect(engines.export.export).not.toHaveBeenCalled();
  });

  it("export after import reuses the already-loaded Render document (no reload) (caso 23)", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator(); // doc con texto, sin páginas requiresOCR
    await orchestrator.importDocument(createImportInput());

    // v1.4.1 (caso 25): sin OCR, `render.loadDocument` ya se invocó al cerrar
    // la etapa de extracción, antes de Ready — ya no queda diferido al
    // export (antes de v1.4.1 esta aserción era `not.toHaveBeenCalled()`,
    // fijando el bug del visor en blanco como comportamiento esperado).
    expect(engines.render.loadDocument).toHaveBeenCalledTimes(1);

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
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalled());

    // El guard `renderLoadedDocuments` (§2: "una sola vez por documento")
    // evita una segunda carga: el export reusa el documento ya cargado.
    expect(engines.render.loadDocument).toHaveBeenCalledTimes(1);
    const [docId, buffer] = (engines.render.loadDocument as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, ArrayBuffer];
    expect(docId).toBe("doc-1");
    expect(buffer.byteLength).toBeGreaterThan(0);
  });

  it("export preparation failure emits EXPORT_FAILED and keeps the stage", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    // v1.4.1 (caso 25): `render.loadDocument` ya corrió en la importación, así
    // que la preparación se hace fallar con su paso siguiente, `getSnapshot`.
    vi.mocked(engines.grouping.getSnapshot).mockImplementationOnce(() => {
      throw new InvalidInputError("fallo simulado en preparación de export.", {
        documentId: "doc-1",
      });
    });

    const exportFailedSpy = vi.fn();
    bus.on(EventChannel.Export, EngineEvents.EXPORT_FAILED, exportFailedSpy);
    const pipelineFailedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, pipelineFailedSpy);
    const stageSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, stageSpy);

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
    expect(exportFailedSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        error: expect.objectContaining({ code: EngineErrorCode.INVALID_INPUT }),
      }),
    );
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(orchestrator.getState("doc-1").errors).toEqual([]);
    expect(stageSpy).not.toHaveBeenCalled();
    expect(pipelineFailedSpy).not.toHaveBeenCalled();
    expect(engines.export.export).not.toHaveBeenCalled();
  });

  it("a failed export returns to the previous stage whatever the error", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    const exportFailedSpy = vi.fn();
    bus.on(EventChannel.Export, EngineEvents.EXPORT_FAILED, exportFailedSpy);
    const pipelineFailedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, pipelineFailedSpy);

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
    const request = (): void => {
      bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });
    };
    const succeed = async (): Promise<ExportEngineOutput> => {
      bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
        documentId: "doc-1",
        blobUrl: "blob:bueno",
        sizeBytes: 1,
        durationMs: 1,
        output: "pdf-image",
        pdfA: false,
      });
      return { documentId: "doc-1", buffer: new ArrayBuffer(1), sizeBytes: 1, durationMs: 1 };
    };
    // Los tres caminos: el motor emite y lanza, el motor lanza antes de emitir
    // (su validateInput) y falla el dibujo de una página.
    const failures = [
      async (): Promise<ExportEngineOutput> => {
        const error = new ExportFailedError("doc-1", "no salió");
        bus.emit(EventChannel.Export, EngineEvents.EXPORT_FAILED, {
          documentId: "doc-1",
          error: error.serialize(),
        });
        throw error;
      },
      async (): Promise<ExportEngineOutput> => {
        throw new InvalidInputError("options.dpi fuera de rango.");
      },
      async (): Promise<ExportEngineOutput> => {
        throw new RenderFailedError("doc-1", "no se dibujó la página");
      },
    ];

    const expectRecovery = async (previous: PipelineStage): Promise<void> => {
      for (const failure of failures) {
        exportFailedSpy.mockClear();
        vi.mocked(engines.export.export).mockImplementationOnce(failure);
        request();
        await vi.waitFor(() => expect(exportFailedSpy).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(exportFailedSpy).toHaveBeenCalledTimes(1);
        expect(orchestrator.getState("doc-1").stage).toBe(previous);
        expect(orchestrator.getState("doc-1").errors).toEqual([]);
      }
    };

    await expectRecovery(PipelineStage.Ready);

    // Otra exportación después anda.
    vi.mocked(engines.export.export).mockImplementationOnce(succeed);
    request();
    await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Done));

    await expectRecovery(PipelineStage.Done);

    // El que esperaba detrás de uno fallido sigue su curso.
    exportFailedSpy.mockClear();
    const calls = vi.mocked(engines.export.export).mock.calls.length;
    vi.mocked(engines.export.export)
      .mockImplementationOnce(async () => {
        throw new InvalidInputError("options.dpi fuera de rango.");
      })
      .mockImplementationOnce(succeed);
    request();
    request();
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(calls + 2));
    await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Done));
    expect(exportFailedSpy).toHaveBeenCalledTimes(1);
    expect(pipelineFailedSpy).not.toHaveBeenCalled();
  });

  it("addManualEntity rejects a document whose analysis failed", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    vi.mocked(engines.regex.process).mockImplementationOnce(async () => {
      throw new InvalidInputError("el análisis se cortó");
    });
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);

    const stageSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, stageSpy);

    await expect(
      orchestrator.addManualEntity("doc-1", { value: "Jose Perez", entityType: EntityType.Person }),
    ).rejects.toBeInstanceOf(InvalidInputError);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(stageSpy).not.toHaveBeenCalled();
    expect(engines.grouping.liftRemoval).not.toHaveBeenCalled();
    expect(engines.grouping.reopenSession).not.toHaveBeenCalled();
    expect(engines.regex.findLiteral).not.toHaveBeenCalled();

    // Desde ahí se sale volviendo a analizar, y el literal rechazado no quedó retenido.
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    expect(engines.regex.findLiteral).not.toHaveBeenCalled();
  });

  // Caso 46 (§13, ADR-176 §1): un conflicto sin resolver bloquea el export
  // también en el Core -- la red de seguridad para cualquier llamador que no
  // pase por la UI, que ya deja el botón deshabilitado.
  it("export is refused while a conflict is unresolved", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const logger = createMockLogger();
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger,
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    (engines.grouping.getSnapshot as ReturnType<typeof vi.fn>).mockReturnValue({
      documentId: "doc-1",
      groups: [],
      conflicts: [
        {
          id: "conflict-1",
          groupId: "group-1",
          reason: ConflictReason.Overlap,
          candidates: [
            {
              source: DetectionSource.Regex,
              entityType: EntityType.Email,
              confidence: 1,
              value: "x",
            },
            {
              source: DetectionSource.Manual,
              entityType: EntityType.Person,
              confidence: 1,
              value: "y",
            },
          ],
          resolved: false,
        },
      ],
      rules: [],
    });

    const stageChanges: unknown[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => stageChanges.push(p));
    const startedSpy = vi.fn();
    bus.on(EventChannel.Export, EngineEvents.EXPORT_STARTED, startedSpy);
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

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
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(engines.export.export).not.toHaveBeenCalled();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(stageChanges).toEqual([]);
    expect(startedSpy).not.toHaveBeenCalled();
    expect(failedSpy).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        documentId: "doc-1",
        code: EngineErrorCode.EXPORT_UNRESOLVED_CONFLICTS,
        unresolvedConflicts: 1,
      }),
    );

    // Resuelto el conflicto, el mismo pedido exporta.
    (engines.grouping.getSnapshot as ReturnType<typeof vi.fn>).mockReturnValue({
      documentId: "doc-1",
      groups: [],
      conflicts: [],
      rules: [],
    });
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, { documentId: "doc-1", options });
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalled());
  });

  it("EXPORT_REQUESTED handler never produces unhandled rejection (caso 24, seatbelt .catch)", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    // v1.4.1 (caso 25): igual que en el test anterior, `loadDocument` ya no
    // puede fallar en este punto (ya se cargó con éxito durante el import) —
    // se fuerza el primer fallo (el que hace entrar a runExport en su catch)
    // con getSnapshot en lugar de loadDocument.
    vi.mocked(engines.grouping.getSnapshot).mockImplementationOnce(() => {
      throw new InvalidInputError("fallo simulado en preparación de export.", {
        documentId: "doc-1",
      });
    });

    // Fuerza un SEGUNDO fallo, esta vez DENTRO del propio catch de runExport:
    // ese catch emite EXPORT_FAILED como su último paso — si ese emit
    // lanza, la excepción escapa del catch que la originó (no se puede
    // atrapar la excepción del propio catch), sube por
    // runExportChain/enqueueExport, y solo el `.catch` terminal de
    // handleExportRequested puede evitar que se vuelva un unhandled
    // rejection. Es el único seam público (sin castear privados del
    // Orchestrator, Code_Standards.md §10) para ejercitar el seatbelt de
    // verdad: `bus` es la misma instancia real que recibió el Orchestrator
    // en su constructor, así que espiar su método público `emit` no
    // necesita ningún cast sobre un tipo propio.
    const originalEmit = bus.emit.bind(bus);
    vi.spyOn(bus, "emit").mockImplementation(((
      channel: EventChannel,
      event: EngineEvents,
      payload: unknown,
    ) => {
      if (channel === EventChannel.Export && event === EngineEvents.EXPORT_FAILED) {
        throw new Error("fallo inesperado al emitir EXPORT_FAILED");
      }
      return originalEmit(channel, event, payload as never);
    }) as typeof bus.emit);

    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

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

    // Deja correr toda la cadena async (getSnapshot lanza -> catch de
    // runExport -> bus.emit(EXPORT_FAILED) lanza -> escapa hasta el .catch de
    // handleExportRequested) antes de verificar.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  // ─── Caso 11: DOCUMENT_CLOSED durante el pipeline ───

  it("DOCUMENT_CLOSED during pipeline cancels and frees", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    const deferred = createDeferred<never>();
    vi.mocked(engines.pdf.process).mockImplementation(
      (input: { documentId: string }, ctx: { abortSignal: AbortSignal }) => {
        ctx.abortSignal.addEventListener("abort", () => {
          deferred.reject(new CancelledError(input.documentId));
        });
        return deferred.promise;
      },
    );

    const importPromise = orchestrator.importDocument(createImportInput());
    await Promise.resolve();
    await Promise.resolve();

    await orchestrator.closeDocument("doc-1");
    await expect(importPromise).resolves.toBeUndefined();

    expect(() => orchestrator.getState("doc-1")).toThrow(InvalidInputError);
    // ADR-041 §2: PdfEngine ya no retiene documentos; closeDocument() no
    // invoca releaseDocument (eliminado junto con el método).
    expect(engines.render.unloadDocument).toHaveBeenCalledWith("doc-1");
  });

  // ─── Caso 11 (ADR-052 §2, v1.5.4): ningún blob URL tardío sobrevive al cierre ───

  it("late PREVIEW_UPDATED after closeDocument revokes its blob url", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();

    // Grupo con un reemplazo habilitado en la página 0: el seed de
    // GROUPING_FINISHED (ADR-044) dispara un renderPage mediado para esa
    // página al terminar el import.
    const group = createEntityGroup({
      id: "group-late-preview",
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
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));

    // El render mediado del seed queda pendiente "a través" del cierre: la
    // promesa que devuelve renderPage nunca resuelve por sí sola durante el
    // test (renderMediatedPreview es fire-and-forget, no bloquea Ready) --
    // exactamente el render en vuelo del Contexto §1/§2 de ADR-052 que
    // `closeDocument` no espera ni cancela de forma confiable (Contexto §2:
    // ningún render de esta vía es cancelable con `abortRegistry`).
    const deferred = createDeferred<ReturnType<typeof createRenderPageOutput>>();
    vi.spyOn(engines.render, "renderPage").mockReturnValue(deferred.promise);

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(engines.render.renderPage).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-1",
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
      }),
      expect.anything(),
    );

    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    await orchestrator.closeDocument("doc-1");

    // El render en vuelo "resuelve" después del cierre: lo que el motor real
    // haría al completar ese render es emitir PREVIEW_UPDATED con el blob que
    // ya creó (ADR-034 §5) -- el Orchestrator ya dejó de esperar esa promesa
    // (closeDocument no espera renders en vuelo, ADR-052 §5), así que lo
    // único observable de esa terminación tardía es el evento del bus.
    bus.emit(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, {
      documentId: "doc-1",
      pageIndex: 0,
      kind: "anonymized",
      canvasBlobUrl: "blob:late-preview",
    });

    expect(revokeSpy).toHaveBeenCalledWith("blob:late-preview");
    expect(
      orchestrator["blobTracker"].get(previewBlobKey("doc-1", 0, "anonymized")),
    ).toBeUndefined();

    revokeSpy.mockRestore();
    // Limpieza: asienta el mock de renderPage que dejamos pendiente (no deja
    // una promesa sin resolver colgando entre tests; renderMediatedPreview ya
    // tiene su propio `.catch` best-effort, ADR-044 §3).
    deferred.reject(new Error("cleanup"));
    await deferred.promise.catch(() => undefined);
  });

  it("late EXPORT_FINISHED after closeDocument revokes its blob url", async () => {
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    // El export queda en vuelo (deferred nunca resuelto durante el test) --
    // closeDocument no lo espera (ADR-052 §5).
    const deferred = createDeferred<never>();
    (engines.export.export as ReturnType<typeof vi.fn>).mockReturnValue(deferred.promise);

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
    await vi.waitFor(() =>
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Exporting),
    );

    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    await orchestrator.closeDocument("doc-1");

    // EXPORT_FINISHED tardío del export en vuelo, llegado después del cierre.
    bus.emit(EventChannel.Export, EngineEvents.EXPORT_FINISHED, {
      documentId: "doc-1",
      blobUrl: "blob:late-export",
      sizeBytes: 1,
      durationMs: 1,
      output: "pdf-image",
      pdfA: false,
    });

    expect(revokeSpy).toHaveBeenCalledWith("blob:late-export");
    expect(orchestrator["blobTracker"].get(exportBlobKey("doc-1"))).toBeUndefined();

    revokeSpy.mockRestore();
    // Limpieza: asienta el mock de export() que dejamos pendiente.
    deferred.reject(new Error("cleanup"));
    await deferred.promise.catch(() => undefined);
  });

  it("PREVIEW_UPDATED during unloadDocument await is registered and swept", async () => {
    // El guard nuevo (ADR-052 §2) no debe adelantarse: un PREVIEW_UPDATED que
    // llega MIENTRAS closeDocument todavía está en el `await
    // render.unloadDocument(...)` ve `state.has(documentId) === true` (el
    // `state.delete` corre varias líneas después, sin ningún `await` de por
    // medio hasta ahí) -- tiene que registrarse normal en blobTracker y ser
    // barrido por el `revokeByPrefix` posterior, no revocado inline por el
    // guard.
    const logger = createMockLogger();
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);

    vi.spyOn(engines.render, "unloadDocument").mockImplementation(async () => {
      bus.emit(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, {
        documentId: "doc-1",
        pageIndex: 0,
        kind: "original",
        canvasBlobUrl: "blob:mid-unload",
      });
    });

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger,
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    await orchestrator.closeDocument("doc-1");

    // Observable idéntico al del guard (URL revocado, no retenido en
    // blobTracker) -- lo que distingue el camino es que NUNCA pasó por el
    // guard de llegada tardía: si hubiera pasado por ahí, habría logueado el
    // warn de "tardío para un documento ya cerrado".
    expect(revokeSpy).toHaveBeenCalledWith("blob:mid-unload");
    expect(orchestrator["blobTracker"].get(previewBlobKey("doc-1", 0, "original"))).toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("tardío"),
      expect.anything(),
    );

    revokeSpy.mockRestore();
  });

  // ─── Caso 12: segundo importDocument mientras hay uno activo ───

  it("suspends and restores previews without analyzing again", async () => {
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection();
    const prepare = vi.spyOn(engines.render, "preparePreviewInput");
    const load = vi.spyOn(engines.render, "loadDocument");
    const unload = vi.spyOn(engines.render, "unloadDocument");
    const input = createImportInput({ documentId: "doc-1" });
    await orchestrator.importDocument({ ...input, deferPreview: true });
    const snapshot = engines.grouping.getSnapshot(input.documentId);
    expect(prepare).not.toHaveBeenCalled();
    await orchestrator.suspendPreview(input.documentId);
    await orchestrator.resumePreview(input.documentId);
    expect(prepare).toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    await orchestrator.suspendPreview(input.documentId);
    expect(unload).toHaveBeenCalledWith(input.documentId);
    await orchestrator.resumePreview(input.documentId);
    expect(load).toHaveBeenCalledTimes(2);
    expect(engines.pdf.process).toHaveBeenCalledTimes(1);
    expect(engines.grouping.getSnapshot(input.documentId)).toEqual(snapshot);
    await orchestrator.closeDocument(input.documentId);
  });

  it("ready documents stay open across sequential imports", async () => {
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection();
    await orchestrator.importDocument(createImportInput({ documentId: "doc-1" }));
    vi.mocked(engines.pdf.process).mockResolvedValueOnce(
      createPdfEngineOutput({ document: createDocument({ id: "doc-2" }) }),
    );
    await orchestrator.importDocument(createImportInput({ documentId: "doc-2" }));
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(orchestrator.getState("doc-2").stage).toBe(PipelineStage.Ready);
    await orchestrator.closeDocument("doc-1");
    expect(() => orchestrator.getState("doc-1")).toThrow(InvalidInputError);
    expect(orchestrator.getState("doc-2").stage).toBe(PipelineStage.Ready);
    await orchestrator.closeDocument("doc-2");
  });

  it("second importDocument while active rejects", async () => {
    const { engines, orchestrator } = makeOrchestrator();
    const deferred = createDeferred<never>();
    (engines.pdf.process as ReturnType<typeof vi.fn>).mockReturnValue(deferred.promise);

    const firstImport = orchestrator.importDocument(createImportInput({ documentId: "doc-1" }));
    await Promise.resolve();

    await expect(
      orchestrator.importDocument(createImportInput({ documentId: "doc-2" })),
    ).rejects.toThrow(InvalidInputError);

    deferred.reject(new Error("cleanup"));
    await firstImport.catch(() => undefined);
  });

  // ─── §9: restricciones de entrada ───

  it("rejects empty buffer without emitting events", async () => {
    const { bus, orchestrator } = makeOrchestrator();
    const anySpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.DOCUMENT_IMPORTED, anySpy);

    await expect(
      orchestrator.importDocument(createImportInput({ buffer: new ArrayBuffer(0) })),
    ).rejects.toThrow(InvalidInputError);
    expect(anySpy).not.toHaveBeenCalled();
  });

  it("rejects re-importing the same documentId while still open", async () => {
    const { orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    await expect(orchestrator.importDocument(createImportInput())).rejects.toThrow(
      InvalidInputError,
    );
  });

  // ─── reanalyze (ADR-038 §1, casos 18-22 de Orchestrator.md §13) ───

  describe("reanalyze", () => {
    // ─── Caso 18: ner.enabled false -> true ───

    it("case 18: ner false→true reopens session, dispatches NER only, Regex is not re-run", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator({ nerEnabled: false });
      await orchestrator.importDocument(createImportInput());
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      (engines.regex.process as ReturnType<typeof vi.fn>).mockClear();
      vi.spyOn(engines.ner, "processPages").mockImplementation(async (inputs) => {
        bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
          documentId: "doc-1",
          occurrenceCount: 0,
          durationMs: 1,
        });
        await engines.grouping.finishSession("doc-1");
        return inputs.map((i) => ({
          documentId: i.documentId,
          pageIndex: i.pageIndex,
          occurrences: [],
          durationMs: 1,
        }));
      });

      const readySpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, readySpy);

      await orchestrator.reanalyze("doc-1", { ner: { enabled: true } });

      expect(engines.grouping.reopenSession).toHaveBeenCalledWith("doc-1", {
        expectRegex: false,
        expectNer: true,
      });
      expect(engines.regex.process).not.toHaveBeenCalled();
      expect(engines.ner.processPages).toHaveBeenCalled();
      expect(readySpy).toHaveBeenCalledWith(expect.objectContaining({ documentId: "doc-1" }));
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });

    // ─── Caso 19: ner.enabled true -> false ───

    it("case 19: ner true→false drops NER occurrences and finishes synchronously (no dispatch)", async () => {
      const { engines, orchestrator } = makeOrchestrator(); // ner enabled por defecto
      await orchestrator.importDocument(createImportInput());
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      (engines.ner.processPages as ReturnType<typeof vi.fn>).mockClear();
      (engines.regex.process as ReturnType<typeof vi.fn>).mockClear();

      await orchestrator.reanalyze("doc-1", { ner: { enabled: false } });

      expect(engines.grouping.reopenSession).toHaveBeenCalledWith("doc-1", {
        expectRegex: false,
        expectNer: false,
      });
      expect(engines.grouping.dropOccurrences).toHaveBeenCalledWith("doc-1", {
        source: DetectionSource.NER,
      });
      expect(engines.ner.processPages).not.toHaveBeenCalled();
      expect(engines.regex.process).not.toHaveBeenCalled();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });

    // ─── Caso 20: ocr.languages sobre páginas requiresOCR ───

    it("case 20: ocr.languages re-OCRs requiresOCR pages, then Regex full-doc + NER on re-OCR pages only", async () => {
      const bus = createRealBus();
      const engines = createMockEngines();
      const pdfOutput = createPdfEngineOutput({
        document: createDocument({
          pageCount: 2,
          pages: [
            createPage({ index: 0, requiresOCR: true }),
            createPage({ index: 1, requiresOCR: false }),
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
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      (engines.ocr.processSession as ReturnType<typeof vi.fn>).mockClear();
      (engines.regex.process as ReturnType<typeof vi.fn>).mockClear();
      (engines.ner.processPages as ReturnType<typeof vi.fn>).mockClear();

      await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

      expect(engines.grouping.reopenSession).toHaveBeenCalledWith("doc-1", {
        expectRegex: true,
        expectNer: true,
      });
      expect(engines.grouping.dropOccurrences).toHaveBeenCalledWith("doc-1", {
        pageIndices: [0],
      });
      // ADR-143 §1: rasterizePage ya no lo llama el Orchestrator directo —
      // vive dentro del productor que le pasa a processSession, y corre
      // recién cuando OcrEngine lo pide. Lo que el Orchestrator sí construye
      // y se puede afirmar acá es el descriptor de la página re-OCR-eada.
      expect(engines.ocr.processSession).toHaveBeenCalledWith(
        [expect.objectContaining({ documentId: "doc-1", pageIndex: 0 })],
        expect.any(Function),
        expect.anything(),
      );
      expect(engines.regex.process).toHaveBeenCalled();
      expect(engines.ner.processPages).toHaveBeenCalledWith(
        [expect.objectContaining({ documentId: "doc-1", pageIndex: 0 })],
        expect.anything(),
      );
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });

    it("case 20: ocr.languages with no requiresOCR pages is a no-op (config updates, no re-detection)", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator(); // doc default: sin páginas requiresOCR
      await orchestrator.importDocument(createImportInput());

      const stageChangedSpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, stageChangedSpy);
      (engines.ocr.processSession as ReturnType<typeof vi.fn>).mockClear();

      await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

      expect(engines.ocr.processSession).not.toHaveBeenCalled();
      expect(stageChangedSpy).not.toHaveBeenCalled();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });

    // ─── ADR-065 §8: unión requiresOCR ∪ ocrRegions retenidas ───

    it(
      "case 20 (ADR-065 §8): ocr.languages over a document with no requiresOCR pages " +
        "but retained ocrRegions re-scans the region instead of no-op-ing silently",
      async () => {
        const bus = createRealBus();
        const engines = createMockEngines();
        const region = { pageIndex: 0, bbox: { x: 100, y: 50, width: 200, height: 300 } };
        const pdfOutput = createPdfEngineOutput({
          document: createDocument({
            // Ninguna página requiresOCR: si el reanalyze mirara solo ese
            // filtro (pre-ADR-065), esto sería un no-op silencioso — la
            // regresión más peligrosa que el ADR cierra.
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
        expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

        (engines.ocr.processSession as ReturnType<typeof vi.fn>).mockClear();
        (engines.regex.process as ReturnType<typeof vi.fn>).mockClear();
        (engines.grouping.dropOccurrences as ReturnType<typeof vi.fn>).mockClear();

        await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });

        // La región SE re-escanea: el descriptor que llega a processSession
        // lleva `region: region.bbox` (recorte, no página completa) — la
        // rasterización en sí la dispara el productor recién cuando OcrEngine
        // la pide (ADR-143 §1), no el Orchestrator de entrada.
        expect(engines.ocr.processSession).toHaveBeenCalledWith(
          [expect.objectContaining({ documentId: "doc-1", pageIndex: 0, region: region.bbox })],
          expect.any(Function),
          expect.anything(),
        );
        expect(engines.grouping.dropOccurrences).toHaveBeenCalledWith("doc-1", {
          pageIndices: [0],
        });
        expect(engines.regex.process).toHaveBeenCalled();
        expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
      },
    );

    // ─── Caso 21: precondiciones y validación de patch ───

    it("case 21: reanalyze while stage is not Ready/Failed rejects with InvalidInputError", async () => {
      const { engines, orchestrator } = makeOrchestrator();
      const deferred = createDeferred<never>();
      (engines.pdf.process as ReturnType<typeof vi.fn>).mockReturnValue(deferred.promise);

      const importPromise = orchestrator.importDocument(createImportInput());
      await Promise.resolve();

      await expect(orchestrator.reanalyze("doc-1", { ner: { enabled: false } })).rejects.toThrow(
        InvalidInputError,
      );

      deferred.reject(new Error("cleanup"));
      await importPromise.catch(() => undefined);
    });

    it("case 21: empty patch rejects with InvalidInputError", async () => {
      const { orchestrator } = makeOrchestrator();
      await orchestrator.importDocument(createImportInput());

      await expect(orchestrator.reanalyze("doc-1", {})).rejects.toThrow(InvalidInputError);
    });

    it("case 21: patch with an unsupported field rejects with InvalidInputError", async () => {
      const { orchestrator } = makeOrchestrator();
      await orchestrator.importDocument(createImportInput());

      // Objeto construido vía variable (no literal directo en la llamada):
      // TS no aplica excess-property-check sobre variables, así que esto
      // compila sin necesidad de ningún cast — el campo extra es real en
      // runtime y es exactamente lo que valida la precondición del spec.
      const invalidPatch = { ner: { enabled: true }, unsupported: true };
      await expect(orchestrator.reanalyze("doc-1", invalidPatch)).rejects.toThrow(
        InvalidInputError,
      );
    });

    it("case 21: patch identical to the effective config is a no-op without events", async () => {
      const { bus, orchestrator } = makeOrchestrator(); // default: ner enabled, ocr ["spa","eng"]
      await orchestrator.importDocument(createImportInput());

      const anySpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, anySpy);
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, anySpy);

      await orchestrator.reanalyze("doc-1", { ner: { enabled: true } });

      expect(anySpy).not.toHaveBeenCalled();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });

    // ─── Caso 21 (ADR-040): Done es el equivalente operativo de Ready ───

    it("reanalyze accepted from Done stage", async () => {
      const { bus, orchestrator } = makeOrchestrator();
      await orchestrator.importDocument(createImportInput());
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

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
      await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Done));

      await expect(
        orchestrator.reanalyze("doc-1", { ner: { enabled: false } }),
      ).resolves.toBeUndefined();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });

    it("reanalyze still rejected during Exporting", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator();
      await orchestrator.importDocument(createImportInput());

      const deferred = createDeferred<never>();
      (engines.export.export as ReturnType<typeof vi.fn>).mockReturnValue(deferred.promise);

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
      await vi.waitFor(() =>
        expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Exporting),
      );

      await expect(orchestrator.reanalyze("doc-1", { ner: { enabled: false } })).rejects.toThrow(
        InvalidInputError,
      );

      deferred.reject(new Error("cleanup"));
      await vi.waitFor(() =>
        expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready),
      );
    });

    // Caso 40 (§13, ADR-172 §1), item 30 (§15).
    it("reanalyze discards edit checkpoints; checkpoints are refused during a detection pass", async () => {
      // Parte 1: reanalyze descarta todos los checkpoints existentes ANTES
      // de reabrir la sesión.
      const first = makeOrchestrator();
      await first.orchestrator.importDocument(createImportInput());
      first.orchestrator.createEditCheckpoint("doc-1");
      expect(first.engines.grouping.discardCheckpoints).not.toHaveBeenCalled();

      await first.orchestrator.reanalyze("doc-1", { ner: { enabled: false } });
      expect(first.engines.grouping.discardCheckpoints).toHaveBeenCalledWith("doc-1");

      // Parte 2: durante una pasada de detección en curso (acá, `Extracting`
      // a mitad de `importDocument` — una de las cinco etapas bloqueadas) el
      // façade rechaza ANTES de llegar al motor.
      const second = makeOrchestrator();
      const deferred = createDeferred<never>();
      (second.engines.pdf.process as ReturnType<typeof vi.fn>).mockReturnValue(deferred.promise);
      const importPromise = second.orchestrator.importDocument(createImportInput());
      await Promise.resolve();

      expect(() => second.orchestrator.createEditCheckpoint("doc-1")).toThrow(InvalidInputError);
      await expect(second.orchestrator.restoreEditCheckpoint("doc-1", "any-id")).rejects.toThrow(
        InvalidInputError,
      );
      expect(second.engines.grouping.createCheckpoint).not.toHaveBeenCalled();
      expect(second.engines.grouping.restoreCheckpoint).not.toHaveBeenCalled();

      deferred.reject(new Error("cleanup"));
      await importPromise.catch(() => undefined);
    });

    it("reanalyze with both ner and ocr in one patch is rejected without side effects", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator();
      await orchestrator.importDocument(createImportInput());
      await vi.waitFor(() =>
        expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready),
      );

      const emitSpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, emitSpy);
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, emitSpy);
      const reopenSpy = engines.grouping.reopenSession as ReturnType<typeof vi.fn>;
      reopenSpy.mockClear();

      // ADR-081: la regla 4 de ADR-038 §5 prometía "la unión de las reglas
      // anteriores" y nunca se implementó — con ambos campos se entraba solo
      // por `runReanalyzeOcrFlow`, que toca únicamente las páginas re-OCR.
      // Apagar NER dejaba sus ocurrencias vivas en el resto del documento;
      // encenderlo solo lo corría sobre las páginas escaneadas. Los dos
      // fallaban en silencio, con el pipeline llegando a `Ready`.
      await expect(
        orchestrator.reanalyze("doc-1", {
          ner: { enabled: false },
          ocr: { languages: ["eng"] },
        }),
      ).rejects.toThrow(InvalidInputError);

      // El rechazo es previo a cualquier efecto: sin evento, sin cambio de
      // stage, y sin reabrir la sesión de Grouping.
      expect(emitSpy).not.toHaveBeenCalled();
      expect(reopenSpy).not.toHaveBeenCalled();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      // Y cada campo por separado sigue funcionando: lo que se rechaza es la
      // combinación, no los flujos.
      await expect(
        orchestrator.reanalyze("doc-1", { ner: { enabled: false } }),
      ).resolves.toBeUndefined();
    });

    // ─── Caso 22: cancelación durante un reanalyze ───

    it("case 22: CANCEL_REQUESTED during reanalyze preserves merged occurrences and returns to Ready (not Cancelled)", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator({ nerEnabled: false });
      await orchestrator.importDocument(createImportInput());
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      const deferred = createDeferred<never>();
      vi.mocked(engines.ner.processPages).mockImplementation(
        (_inputs, ctx: { abortSignal: AbortSignal }) => {
          ctx.abortSignal.addEventListener("abort", () => {
            deferred.reject(new CancelledError("doc-1"));
          });
          return deferred.promise;
        },
      );

      const readySpy = vi.fn();
      const cancelledSpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, readySpy);
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, cancelledSpy);

      const reanalyzePromise = orchestrator.reanalyze("doc-1", { ner: { enabled: true } });
      await Promise.resolve();
      await Promise.resolve();

      await orchestrator.cancel("doc-1");
      await expect(reanalyzePromise).resolves.toBeUndefined();

      expect(cancelledSpy).toHaveBeenCalledWith(expect.objectContaining({ documentId: "doc-1" }));
      expect(readySpy).not.toHaveBeenCalled(); // PIPELINE_READY derivado, suprimido
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready); // no Cancelled
      expect(engines.grouping.finishSession).toHaveBeenCalled();
    });

    // ─── ADR-044 §3, caso 26: el seed corre también en la vía suprimida ───

    it("seed also runs on suppressed GROUPING_FINISHED after cancelled reanalyze", async () => {
      const { bus, engines, orchestrator } = makeOrchestrator({ nerEnabled: false });
      await orchestrator.importDocument(createImportInput());
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      const group = createEntityGroup({
        id: "group-cancelled-reanalyze",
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
      vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
        documentId: docId,
        groups: [group],
        conflicts: [],
        rules: [],
      }));

      const deferred = createDeferred<never>();
      vi.mocked(engines.ner.processPages).mockImplementation(
        (_inputs, ctx: { abortSignal: AbortSignal }) => {
          ctx.abortSignal.addEventListener("abort", () => {
            deferred.reject(new CancelledError("doc-1"));
          });
          return deferred.promise;
        },
      );

      const readySpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, readySpy);
      // v1.5.1: el mock replica el guard real de renderPage (rechaza con
      // CancelledError si la señal ya está abortada, `render.engine.ts`
      // renderPageInternal) — sin esto, el test pasaría de forma vacía
      // incluso si el seed reusara la señal (ya abortada) del documento en
      // vez de la señal propia que exige el fix (Orchestrator.md v1.5.1).
      vi.spyOn(engines.render, "renderPage").mockImplementation((input, ctx) => {
        if (ctx.abortSignal.aborted) {
          return Promise.reject(new CancelledError(input.documentId));
        }
        return Promise.resolve(
          createRenderPageOutput({
            documentId: input.documentId,
            pageIndex: input.pageIndex,
            kind: input.kind,
          }),
        );
      });

      const reanalyzePromise = orchestrator.reanalyze("doc-1", { ner: { enabled: true } });
      await Promise.resolve();
      await Promise.resolve();

      await orchestrator.cancel("doc-1");
      await expect(reanalyzePromise).resolves.toBeUndefined();

      expect(readySpy).not.toHaveBeenCalled(); // PIPELINE_READY derivado, suprimido (ADR-038 §6)
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
      // El seed del preview (ADR-044) corre igual en la vía suprimida por la
      // cancelación: no depende de que PIPELINE_READY llegue a emitirse.
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: "doc-1",
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
        }),
        expect.anything(),
      );

      // v1.5.1: el invariante real que este caso prueba — el seed usa una
      // señal PROPIA, nunca la del documento (ya abortada acá por
      // cancelReanalyze, ADR-038 §6). `toHaveBeenCalledWith` de arriba no
      // alcanza para probarlo (pasaría igual aunque el mock hubiera
      // rechazado con CancelledError, ya que solo mira los argumentos, no la
      // resolución) — se toma el `ctx` real recibido y se verifica
      // explícitamente que su `abortSignal` NO está abortada.
      const renderPageCalls = (engines.render.renderPage as ReturnType<typeof vi.fn>).mock.calls;
      const seedCall = renderPageCalls.find(
        (call) => call[0]?.documentId === "doc-1" && call[0]?.pageIndex === 0,
      );
      expect(seedCall).toBeDefined();
      expect(seedCall?.[1]?.abortSignal.aborted).toBe(false);
    });

    // ─── ADR-052 §3 (v1.5.4): el controlador del preview mediado pasa a ser
    // por documento, atado a la BAJA (closeDocument/dispose), no a la
    // cancelación (cancelReanalyze). No-regresión de la v1.5.1: si el
    // controlador nuevo se atara al lugar equivocado (p. ej. si
    // cancelReanalyze terminara abortándolo), este test lo muestra —
    // inspecciona el AbortController directamente, sin depender de que el
    // mock de renderPage reaccione a la señal (a diferencia del caso de
    // arriba, que sí lo necesita para no pasar vacío contra el bug de
    // v1.5.1, ya cerrado).

    it("cancelReanalyze still lets the mediated seed run", async () => {
      const { engines, orchestrator } = makeOrchestrator({ nerEnabled: false });
      await orchestrator.importDocument(createImportInput());
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      // Precondición: el seed del GROUPING_FINISHED del import ya creó el
      // controlador por documento (mediatedPreviewCtx llama incondicional al
      // arrancar seedAnonymizedPreview, aun sin páginas con reemplazos) — si
      // esto fuera undefined, el resto del test probaría algo vacío.
      const controllerBefore = orchestrator["mediatedPreviewControllers"].get("doc-1");
      expect(controllerBefore).toBeDefined();
      expect(controllerBefore?.signal.aborted).toBe(false);

      const group = createEntityGroup({
        id: "group-cancel-reanalyze-controller",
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
      vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
        documentId: docId,
        groups: [group],
        conflicts: [],
        rules: [],
      }));
      (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

      const deferred = createDeferred<never>();
      vi.mocked(engines.ner.processPages).mockImplementation(
        (_inputs, ctx: { abortSignal: AbortSignal }) => {
          ctx.abortSignal.addEventListener("abort", () => {
            deferred.reject(new CancelledError("doc-1"));
          });
          return deferred.promise;
        },
      );

      const reanalyzePromise = orchestrator.reanalyze("doc-1", { ner: { enabled: true } });
      await Promise.resolve();
      await Promise.resolve();

      // cancelReanalyze (ADR-038 §6) aborta abortRegistry.abort("doc-1")
      // ANTES de finishSession — el invariante que este test protege: el
      // controlador del preview mediado NO debe abortarse acá, a diferencia
      // de abortRegistry.
      await orchestrator.cancel("doc-1");
      await expect(reanalyzePromise).resolves.toBeUndefined();

      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      const controllerAfter = orchestrator["mediatedPreviewControllers"].get("doc-1");
      expect(controllerAfter).toBe(controllerBefore); // mismo controlador: no se reemplazó ni se limpió.
      expect(controllerAfter?.signal.aborted).toBe(false); // y sigue sin abortar.

      // Y el seed del GROUPING_FINISHED suprimido (ADR-038 §6, ADR-044 §3)
      // sigue corriendo de verdad con esa señal.
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: "doc-1",
          pageIndex: 0,
          kind: "anonymized",
          mode: "preview",
        }),
        expect.objectContaining({ abortSignal: controllerAfter?.signal }),
      );
    });

    it("case 22: reanalyze can run again after a cancelled reanalyze (AbortController reset)", async () => {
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
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      const deferred = createDeferred<never>();
      vi.spyOn(engines.ner, "processPages")
        .mockImplementationOnce((_inputs, ctx) => {
          ctx.abortSignal.addEventListener("abort", () => {
            deferred.reject(new CancelledError("doc-1"));
          });
          return deferred.promise;
        })
        .mockImplementation(async (inputs) => {
          bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
            documentId: "doc-1",
            occurrenceCount: 0,
            durationMs: 1,
          });
          await engines.grouping.finishSession("doc-1");
          return inputs.map((i) => ({
            documentId: i.documentId,
            pageIndex: i.pageIndex,
            occurrences: [],
            durationMs: 1,
          }));
        });

      // Primer reanalyze (ner off->on): se cancela en vuelo.
      const reanalyzePromise = orchestrator.reanalyze("doc-1", { ner: { enabled: true } });
      await Promise.resolve();
      await Promise.resolve();
      await orchestrator.cancel("doc-1");
      await reanalyzePromise;
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

      // Segundo reanalyze (ocr.languages): despacha un job real a un pool
      // con `signal: ctx.abortSignal`. Si el AbortController del documento
      // no se hubiera reseteado tras la cancelación, este dispatch
      // rechazaría de inmediato con CancelledError y el stage quedaría
      // trabado en OCRing en vez de volver a Ready.
      await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    });
  });

  // ─── Mediación grupos→Render del preview (ADR-044, §13 caso 27) ───

  it("toggle off then on restores the replacement in preview", async () => {
    // Bug 2 de ADR-044: el flush recompone del snapshot completo en cada
    // edición (no de un input previamente filtrado), así que un toggle
    // off→on restaura el reemplazo por construcción.
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    const baseGroup = createEntityGroup({
      id: "group-toggle",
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

    // Paso 1: grupo creado habilitado -> el flush pinta el reemplazo.
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [{ ...baseGroup, enabled: true }],
      conflicts: [],
      rules: [],
    }));
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, {
      documentId: "doc-1",
      group: { ...baseGroup, enabled: true },
    });
    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({
          pageIndex: 0,
          replacements: [expect.objectContaining({ groupId: "group-toggle" })],
        }),
        expect.anything(),
      );
    });

    // Paso 2: toggle off -> el flush recomputa con replacements: [].
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [{ ...baseGroup, enabled: false }],
      conflicts: [],
      rules: [],
    }));
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group: { ...baseGroup, enabled: false },
      changes: ["enabled"],
    });
    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({ pageIndex: 0, replacements: [] }),
        expect.anything(),
      );
    });

    // Paso 3 (bug 2): toggle back on -> el reemplazo se restaura porque el
    // flush recompone del snapshot vigente, no de un input filtrado previo.
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [{ ...baseGroup, enabled: true }],
      conflicts: [],
      rules: [],
    }));
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group: { ...baseGroup, enabled: true },
      changes: ["enabled"],
    });
    await vi.waitFor(() => {
      expect(engines.render.renderPage).toHaveBeenCalledWith(
        expect.objectContaining({
          pageIndex: 0,
          replacements: [expect.objectContaining({ groupId: "group-toggle" })],
        }),
        expect.anything(),
      );
    });
  });

  it("group edit during Exporting flushes preview render", async () => {
    // Caso 15/27: la edición fluye a Grouping sin pasar por el pipeline,
    // incluso durante Exporting — el flush del preview corre igual.
    const { bus, engines, orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());

    const deferred = createDeferred<never>();
    (engines.export.export as ReturnType<typeof vi.fn>).mockReturnValue(deferred.promise);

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
    await vi.waitFor(() =>
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Exporting),
    );

    const group = createEntityGroup({
      id: "group-exporting-edit",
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
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));
    (engines.render.renderPage as ReturnType<typeof vi.fn>).mockClear();

    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group,
      changes: ["replacementMode"],
    });

    await vi.waitFor(() => {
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

    deferred.reject(new Error("cleanup"));
    await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready));
  });

  it("seed render failure warns without PIPELINE_FAILED", async () => {
    // El preview mediado es best-effort (ADR-044 §3): un fallo de render del
    // seed nunca escala a PIPELINE_FAILED.
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);

    const group = createEntityGroup({
      id: "group-seed-fail",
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
    vi.spyOn(engines.grouping, "getSnapshot").mockImplementation((docId) => ({
      documentId: docId,
      groups: [group],
      conflicts: [],
      rules: [],
    }));
    vi.spyOn(engines.render, "renderPage").mockRejectedValue(new Error("seed render boom"));

    const logger = createMockLogger();
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    const orchestrator = new PipelineOrchestrator({
      bus,
      logger,
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });

    await orchestrator.importDocument(createImportInput());

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(failedSpy).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("preview"),
        expect.objectContaining({ documentId: "doc-1" }),
      );
    });
  });

  // ─── Handlers "pasivos" registrados solo para cumplir la matriz (§11) ───

  it("passive matrix-only subscriptions do not throw when their events fire", async () => {
    const { bus, orchestrator } = makeOrchestrator();
    void orchestrator;

    expect(() => {
      bus.emit(EventChannel.Pdf, EngineEvents.PAGE_PARSED, {
        documentId: "doc-x",
        pageIndex: 0,
        wordCount: 1,
        requiresOCR: false,
      });
      bus.emit(EventChannel.Pdf, EngineEvents.DOCUMENT_PARSED, {
        documentId: "doc-x",
        pageCount: 1,
        textlessPages: [],
        sourceKind: "text",
        sourceFormat: "pdf" as const,
      });
      bus.emit(EventChannel.Pdf, EngineEvents.PDF_PASSWORD_REQUIRED, { documentId: "doc-x" });
      bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, { documentId: "doc-x", reason: "x" });
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_STARTED, {
        documentId: "doc-x",
        pagesToProcess: [],
      });
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_FINISHED, { documentId: "doc-x", durationMs: 1 });
      bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, {
        documentId: "doc-x",
        pageIndex: 0,
        error: {
          code: EngineErrorCode.OCR_PAGE_FAILED,
          engineId: EngineId.Ocr,
          message: "x",
          retryable: true,
          details: {},
        },
      });
      bus.emit(EventChannel.Ner, EngineEvents.NER_PAGE_FINISHED, {
        documentId: "doc-x",
        pageIndex: 0,
        occurrenceCount: 0,
      });
      bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
        documentId: "doc-x",
        occurrenceCount: 0,
        durationMs: 1,
      });
      bus.emit(EventChannel.Render, EngineEvents.PREVIEW_PAGE_FAILED, {
        documentId: "doc-x",
        pageIndex: 0,
        error: {
          code: EngineErrorCode.RENDER_PAGE_FAILED,
          engineId: EngineId.Render,
          message: "x",
          retryable: true,
          details: {},
        },
      });
      bus.emit(EventChannel.Render, EngineEvents.RENDER_FINISHED, {
        documentId: "doc-x",
        pageIndices: [],
        durationMs: 1,
      });
      bus.emit(EventChannel.Render, EngineEvents.RENDER_FAILED, {
        documentId: "doc-x",
        error: {
          code: EngineErrorCode.RENDER_FAILED,
          engineId: EngineId.Render,
          message: "x",
          retryable: false,
          details: {},
        },
      });
      bus.emit(EventChannel.Workers, EngineEvents.WORKER_JOB_TIMEOUT, {
        jobId: "j1",
        timeoutMs: 1,
      });
      bus.emit(EventChannel.Workers, EngineEvents.WORKER_POOL_SATURATED, {
        type: "pdf-parse",
        queueLength: 1,
      });
    }).not.toThrow();
  });

  // ─── getPageWords/getPageSize (ADR-061 §4) ───

  it("getPageWords/getPageSize on unknown documentId or pageIndex throw InvalidInputError", async () => {
    const { orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    expect(() => orchestrator.getPageWords("doc-unknown", 0)).toThrow(InvalidInputError);
    expect(() => orchestrator.getPageSize("doc-unknown", 0)).toThrow(InvalidInputError);
    expect(() => orchestrator.getPageWords("doc-1", 99)).toThrow(InvalidInputError);
    expect(() => orchestrator.getPageSize("doc-1", 99)).toThrow(InvalidInputError);

    // Camino feliz: el guard no rompe el acceso a una página válida.
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([]);
    expect(orchestrator.getPageSize("doc-1", 0)).toEqual({ width: 595, height: 842 });
  });

  it("getDocumentOverview on an unknown documentId throws InvalidInputError", async () => {
    const { orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());
    expect(() => orchestrator.getDocumentOverview("doc-unknown")).toThrow(InvalidInputError);
    // Camino feliz: el documento abierto sí tiene resumen.
    expect(orchestrator.getDocumentOverview("doc-1").pageCount).toBe(1);
    await orchestrator.closeDocument("doc-1");
    expect(() => orchestrator.getDocumentOverview("doc-1")).toThrow(InvalidInputError);
  });

  it("interaction revision follows group changes and removed pages", async () => {
    const document = createDocument({
      pageCount: 2,
      pages: [createPage({ index: 0 }), createPage({ index: 1 })],
    });
    const { bus, orchestrator } = makeOrchestrator({
      pdfOutput: createPdfEngineOutput({ document }),
    });
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 0)).toBe(0);
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 1)).toBe(0);
    const member = {
      occurrenceId: "occ-a",
      value: "Ana",
      pageIndex: 0,
      bbox: { x: 1, y: 1, width: 10, height: 5 },
      source: DetectionSource.Regex,
    };
    const group = createEntityGroup({ members: [member] });
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, {
      documentId: "doc-1",
      group,
    });
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 0)).toBe(1);
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, {
      documentId: "doc-1",
      group: { ...group, members: [{ ...member, pageIndex: 1 }] },
      changes: ["members"],
    });
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 0)).toBe(2);
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 1)).toBe(1);
    bus.emit(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, {
      documentId: "doc-1",
      groupId: group.id,
    });
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 1)).toBe(2);
  });

  it("interaction revision disappears on close and rejects stale maps", async () => {
    const { orchestrator } = makeOrchestrator();
    await orchestrator.importDocument(createImportInput());
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 0)).toBe(0);
    expect(orchestrator.getPreviewInteractionRevision("missing", 0)).toBeNull();
    expect(orchestrator.getPreviewInteractionRevision("doc-1", -1)).toBeNull();
    await orchestrator.closeDocument("doc-1");
    expect(orchestrator.getPreviewInteractionRevision("doc-1", 0)).toBeNull();
  });
});

describe("WorkerPool — transporte postMessage, casos límite (Hito 10, ADR-036 §2/§3)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makeRemotePool(worker: ReturnType<typeof createFakeWorker>): WorkerPool {
    return new WorkerPool({
      poolKey: "render",
      jobType: "render-page",
      size: 1,
      maxQueue: 10,
      maxRetries: 0,
      baseRetryDelayMs: 1,
      maxRetryDelayMs: 1,
      bus: createRealBus(),
      logger: createMockLogger(),
      workerFactory: () => worker,
    });
  }

  it("un mensaje con `type` desconocido se ignora sin romper el job en curso", async () => {
    const worker = createFakeWorker();
    const pool = makeRemotePool(worker);

    const dispatchPromise = pool.dispatch({
      run: vi.fn(),
      payload: {},
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

    // Mensaje sin `type` reconocido y mensaje sin forma de objeto: ambos se descartan.
    worker.emitRawMessage({ foo: "bar" });
    worker.emitRawMessage("not-an-object");

    worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
    await expect(dispatchPromise).resolves.toBe("ok");
  });

  it("un mensaje tardío para un jobId ya resuelto no tiene efecto", async () => {
    const worker = createFakeWorker();
    const pool = makeRemotePool(worker);

    const dispatchPromise = pool.dispatch({
      run: vi.fn(),
      payload: {},
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

    worker.emitMessage({ type: "COMPLETED", jobId, result: "first" });
    await expect(dispatchPromise).resolves.toBe("first");

    // Mensaje tardío (p. ej. una entrega duplicada): no debe lanzar ni afectar nada.
    expect(() => worker.emitMessage({ type: "COMPLETED", jobId, result: "stale" })).not.toThrow();
  });

  it("LOG con meta no-objeto se envuelve antes de pasar a ctx.logger; meta objeto se reenvía tal cual", async () => {
    const worker = createFakeWorker();
    const logger = createMockLogger();
    const pool = new WorkerPool({
      poolKey: "render",
      jobType: "render-page",
      size: 1,
      maxQueue: 10,
      maxRetries: 0,
      baseRetryDelayMs: 1,
      maxRetryDelayMs: 1,
      bus: createRealBus(),
      logger,
      workerFactory: () => worker,
    });

    const dispatchPromise = pool.dispatch({
      run: vi.fn(),
      payload: {},
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    const jobId = (worker.postMessage.mock.calls[0]?.[0] as { readonly jobId: string }).jobId;

    worker.emitMessage({ type: "LOG", level: "warn", message: "primitivo", meta: 42 });
    expect(logger.warn).toHaveBeenCalledWith("primitivo", { value: 42 });

    worker.emitMessage({ type: "LOG", level: "info", message: "objeto", meta: { pageIndex: 1 } });
    expect(logger.info).toHaveBeenCalledWith("objeto", { pageIndex: 1 });

    worker.emitMessage({ type: "LOG", level: "debug", message: "sin meta" });
    expect(logger.debug).toHaveBeenCalledWith("sin meta", undefined);

    worker.emitMessage({ type: "COMPLETED", jobId, result: "ok" });
    await expect(dispatchPromise).resolves.toBe("ok");
  });

  it("dispose() rechaza jobs remotos pendientes con CancelledError y manda DISPOSE + terminate al worker", async () => {
    const worker = createFakeWorker();
    const pool = makeRemotePool(worker);

    const dispatchPromise = pool.dispatch({
      run: vi.fn(),
      payload: {},
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());

    pool.dispose();

    await expect(dispatchPromise).rejects.toThrow(CancelledError);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: "DISPOSE" });
    expect(worker.terminate).toHaveBeenCalled();
  });
});

// ─── selectLineWords — caso borde de origen (ADR-058 §5) ───
describe("selectLineWords — origen de las palabras (ADR-058 §5)", () => {
  it('OCR words (source: "ocr") are selected like PDF words', () => {
    const replacement = createReplacement({
      bbox: { x: 0, y: 0, width: 20, height: 12 },
      replacementValue: "[PRS-01]",
    });
    const pdfWord = createWord({ source: "pdf", bbox: { x: 25, y: 0, width: 20, height: 12 } });
    const ocrWord = createWord({ source: "ocr", bbox: { x: 50, y: 0, width: 20, height: 12 } });

    const result = selectLineWords([pdfWord, ocrWord], [replacement]);

    expect(result).toEqual([pdfWord, ocrWord]);
  });
});

// ─── 1.1, frente F4: tipos propios y archivo de formatos, casos límite ───

const OCR_NAME_DOCUMENT = createDocument({
  pageCount: 1,
  pages: [
    createPage({
      index: 0,
      text: "Jose Perez",
      requiresOCR: true,
      words: [
        createWord({ text: "Jose", bbox: { x: 0, y: 0, width: 30, height: 12 } }),
        createWord({ text: "Perez", bbox: { x: 35, y: 0, width: 35, height: 12 } }),
      ],
    }),
  ],
});

describe("Orchestrator — 1.1 F4 (casos límite)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Caso 53: el motor rechaza un id guardado y los literales no se tocan.
  it("removing a saved type id leaves retained literals untouched", async () => {
    const saved = createUserTypeDefinition("CBU", 1);
    const documentType = createUserTypeDefinition("Afiliado", 2);
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document: OCR_NAME_DOCUMENT, textlessPages: [0] }),
      { userTypes: [saved] },
    );
    await orchestrator.importDocument(createImportInput());
    orchestrator.defineDocumentEntityType("doc-1", documentType);
    await orchestrator.addManualEntity("doc-1", {
      value: "Jose Perez",
      entityType: documentType.id,
    });

    await expect(orchestrator.removeDocumentEntityType("doc-1", saved.id)).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    // Tampoco se borró nada del documento.
    expect(orchestrator.getDocumentEntityTypes("doc-1")).toEqual([documentType]);

    // El literal sigue retenido: un reanalyze lo vuelve a buscar con su tipo.
    const findLiteralSpy = vi.spyOn(engines.regex, "findLiteral");
    await orchestrator.reanalyze("doc-1", { ocr: { languages: ["eng"] } });
    expect(findLiteralSpy).toHaveBeenCalledWith(
      expect.objectContaining({ value: "Jose Perez", entityType: documentType.id }),
      expect.anything(),
    );
  });

  // Caso 49: un tipo propio desconocido se rechaza antes de tocar la sesión.
  it("addManualEntity rejects an unknown user type", async () => {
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

    await expect(
      orchestrator.addManualEntity("doc-1", {
        value: "Jose Perez",
        entityType: createUserTypeDefinition("Desconocido", 9).id,
      }),
    ).rejects.toBeInstanceOf(InvalidInputError);

    expect(engines.grouping.liftRemoval).not.toHaveBeenCalled();
    expect(engines.grouping.reopenSession).not.toHaveBeenCalled();
    expect(engines.regex.findLiteral).not.toHaveBeenCalled();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  // Caso 54: un tipo del documento que una restauración se llevó es desconocido.
  it("addManualEntity rejects a document type that a restore took away", async () => {
    const documentType = createUserTypeDefinition("Afiliado", 1);
    const { orchestrator, engines } = await makeOrchestratorWithRealDetection(
      createPdfEngineOutput({ document: OCR_NAME_DOCUMENT, textlessPages: [0] }),
    );
    await orchestrator.importDocument(createImportInput());
    const checkpointId = orchestrator.createEditCheckpoint("doc-1");
    orchestrator.defineDocumentEntityType("doc-1", documentType);
    await orchestrator.restoreEditCheckpoint("doc-1", checkpointId);

    const reopenSpy = vi.spyOn(engines.grouping, "reopenSession");
    await expect(
      orchestrator.addManualEntity("doc-1", { value: "Jose Perez", entityType: documentType.id }),
    ).rejects.toBeInstanceOf(InvalidInputError);
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  // Caso 52 (ADR-223 §6, precisión del 2026-11-20): un archivo posterior con Chile (ADR-237).
  it("validateFormatsFile rejects a reference to an unknown country as a newer version", () => {
    const text = (catalogRefs: ReadonlyArray<unknown>): string =>
      JSON.stringify({ kind: "anonly-formats", version: 1, types: [], formats: [], catalogRefs });
    const ref = { id: "ref:x", catalogFormatId: "cl:rut", enabled: true };

    expect(validateFormatsFile(text([{ ...ref, country: "CL" }]), "AR")).toEqual({
      ok: false,
      issues: [{ code: "version_newer", path: "catalogRefs[0]" }],
    });
    // Una forma rota sigue siendo schema_invalid.
    expect(validateFormatsFile(text([{ id: "ref:x", country: "CL" }]), "AR")).toEqual({
      ok: false,
      issues: [{ code: "schema_invalid", path: "catalogRefs[0]" }],
    });
    // Un país conocido pasa.
    expect(validateFormatsFile(text([{ ...ref, country: "AR" }]), "AR").ok).toBe(true);
  });

  // Caso 52 (ADR-223 §6): cada código del archivo.
  it("validateFormatsFile reports each file issue code", () => {
    const type = createUserTypeDefinition("Afiliado", 1);
    const format = {
      id: "fmt:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Numero de afiliado",
      entityType: type.id,
      variants: [[{ kind: "chars", charClass: "digit", min: 3, max: 3 }]],
      enabled: true,
    };
    const file = (overrides: Record<string, unknown>): string =>
      JSON.stringify({
        kind: "anonly-formats",
        version: 1,
        types: [type],
        formats: [format],
        catalogRefs: [],
        ...overrides,
      });
    const codesOf = (text: string): string[] => {
      const result = validateFormatsFile(text, "AR");
      return result.ok ? [] : result.issues.map((issue) => issue.code);
    };

    expect(validateFormatsFile(file({}), "AR").ok).toBe(true);
    expect(codesOf("esto no es json")).toEqual(["not_json"]);
    expect(codesOf("")).toEqual(["not_json"]);
    expect(codesOf(file({ kind: "otro" }))).toEqual(["wrong_kind"]);
    expect(codesOf("[]")).toEqual(["wrong_kind"]);
    expect(codesOf(file({ version: "1" }))).toEqual(["version_invalid"]);
    expect(codesOf(file({ version: 0 }))).toEqual(["version_invalid"]);
    expect(codesOf(file({ version: 2 }))).toEqual(["version_newer"]);

    // schema_invalid: una sección que no es un array, o un item sin la forma.
    expect(codesOf(file({ types: "x" }))).toEqual(["schema_invalid"]);
    expect(codesOf(file({ formats: [{ id: "fmt:x" }] }))).toEqual(["schema_invalid"]);
    expect(codesOf(file({ catalogRefs: [{ id: "ref:x" }] }))).toEqual(["schema_invalid"]);
    expect(codesOf(file({ types: [{ id: type.id }] }))).toEqual(["schema_invalid"]);
    expect(
      codesOf(file({ formats: [{ ...format, variants: [[{ kind: "chars", charClass: "x" }]] }] })),
    ).toEqual(["schema_invalid"]);

    // type_invalid: la etiqueta de un tipo base (incluida MUJER) o un nombre vacío.
    expect(codesOf(file({ types: [{ ...type, name: "Mujer" }] }))).toEqual(["type_invalid"]);
    expect(codesOf(file({ types: [{ ...type, name: " " }], formats: [] }))).toEqual([
      "type_invalid",
    ]);
    // Dos tipos con la misma etiqueta: los dos fallan.
    const twin = createUserTypeDefinition("afiliado", 2);
    expect(codesOf(file({ types: [type, twin] }))).toEqual(["type_invalid", "type_invalid"]);

    // format_invalid: un formato que no pasa validateFormat.
    expect(codesOf(file({ formats: [{ ...format, variants: [] }] }))).toEqual(["format_invalid"]);

    // format_type_missing: el tipo propio del formato no viene en el archivo.
    expect(codesOf(file({ types: [] }))).toEqual(["format_type_missing"]);

    // El issue lleva el path del item.
    const broken = {
      ...format,
      id: "fmt:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Otro formato",
      variants: [],
    };
    expect(validateFormatsFile(file({ formats: [format, broken] }), "AR")).toEqual({
      ok: false,
      issues: [{ code: "format_invalid", path: "formats[1]" }],
    });

    // Dos formatos con el mismo nombre dentro del archivo se aceptan: el nombre es para la interfaz.
    const sameName = file({ formats: [format, { ...format, id: broken.id }] });
    expect(validateFormatsFile(sameName, "AR").ok).toBe(true);
  });

  // Caso 52 (ADR-233): los nombres de variante viajan en el archivo.
  it("validateFormatsFile keeps variant names and rejects a malformed list", () => {
    const type = createUserTypeDefinition("Afiliado", 1);
    const format = {
      id: "fmt:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Numero de afiliado",
      entityType: type.id,
      variants: [
        [{ kind: "chars", charClass: "digit", min: 3, max: 3 }],
        [{ kind: "chars", charClass: "digit", min: 4, max: 4 }],
      ],
      enabled: true,
    };
    const file = (variantNames: unknown): string =>
      JSON.stringify({
        kind: "anonly-formats",
        version: 1,
        types: [type],
        formats: [{ ...format, variantNames }],
        catalogRefs: [],
      });
    const codesOf = (text: string): string[] => {
      const result = validateFormatsFile(text, "AR");
      return result.ok ? [] : result.issues.map((issue) => issue.code);
    };

    const kept = validateFormatsFile(file(["Corto", ""]), "AR");
    expect(kept.ok).toBe(true);
    if (kept.ok) expect(kept.content.formats[0]?.variantNames).toEqual(["Corto", ""]);

    expect(codesOf(file("x"))).toEqual(["schema_invalid"]);
    expect(codesOf(file([1, "a"]))).toEqual(["schema_invalid"]);
    expect(codesOf(file(["solo una"]))).toEqual(["format_invalid"]);
  });
});

// ─── Una imagen suelta: errores del Convert Engine (ADR-239 §6, caso 4ter) ───

describe("Orchestrator — errores de la conversión de una imagen (ADR-239)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const convertErrors: ReadonlyArray<readonly [EngineErrorCode, EngineError]> = [
    [
      EngineErrorCode.IMAGE_TOO_LARGE,
      new ImageTooLargeError({ reason: "pixels", width: 8000, height: 8000, pageIndex: 0 }),
    ],
    [EngineErrorCode.IMAGE_DECODE_FAILED, new ImageDecodeFailedError(0, "ilegible")],
    [EngineErrorCode.CONVERT_TIMEOUT, new ConvertTimeoutError(0, 30_000)],
  ];

  function makeConvertOrchestrator(harness: ConvertWorkerHarness): {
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
      runtime: { workers: { convert: harness.factory } },
    });
    return { bus, engines, orchestrator };
  }

  it("a convert engine error emits PIPELINE_FAILED and frees resources", async () => {
    for (const [code, error] of convertErrors) {
      // El error cruza el Worker serializado: llega deserializado y se reconoce por code (ADR-049).
      const harness = createConvertWorkerHarness({ kind: "failed", error: error.serialize() });
      const { bus, engines, orchestrator } = makeConvertOrchestrator(harness);
      const failedSpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

      await orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));

      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
      expect(failedSpy).toHaveBeenCalledTimes(1);
      expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
        documentId: "doc-1",
        error: { code, engineId: "convert", retryable: false },
      });
      // Sin despachar al pool pdf, y con el pool convert terminado.
      expect(engines.pdf.process).not.toHaveBeenCalled();
      expect(harness.workers[0]?.terminate).toHaveBeenCalledTimes(1);

      // Recursos liberados: se puede importar un documento distinto de inmediato.
      await expect(
        orchestrator.importDocument(createImportInput({ documentId: "doc-2", buffer: PNG_BYTES })),
      ).resolves.toBeUndefined();
    }
  });

  it("an in-process convert engine failure also ends in PIPELINE_FAILED", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    vi.mocked(engines.convert.convertImage).mockRejectedValue(
      new ImageDecodeFailedError(0, "ilegible"),
    );
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
      error: { code: EngineErrorCode.IMAGE_DECODE_FAILED },
    });
    expect(engines.pdf.process).not.toHaveBeenCalled();
  });

  it("cancelling during the conversion ends in Cancelled without reaching PdfEngine", async () => {
    const bus = createRealBus();
    const engines = createMockEngines();
    wireHappyPathSpies(engines, bus);
    const started = createDeferred<void>();
    vi.mocked(engines.convert.convertImage).mockImplementation(
      (_input, ctx) =>
        new Promise((_resolve, reject) => {
          started.resolve();
          ctx.abortSignal.addEventListener("abort", () => reject(new CancelledError("doc-1")));
        }),
    );
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    const importing = orchestrator.importDocument(createImportInput({ buffer: PNG_BYTES }));
    await started.promise;
    await orchestrator.cancel("doc-1");
    await importing;

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
    expect(failedSpy).not.toHaveBeenCalled();
    expect(engines.pdf.process).not.toHaveBeenCalled();
  });
});

// ─── Un Office: errores del Convert Engine y contraseña (ADR-240 §8, ADR-242, casos 4quater y 4quinquies) ───

describe("Orchestrator — errores y contraseña de un Office (ADR-240, ADR-242)", () => {
  const ENCRYPTED = (): ArrayBuffer => buildOle(["EncryptionInfo", "EncryptedPackage"]);

  const officeErrors: ReadonlyArray<readonly [EngineErrorCode, EngineError]> = [
    [EngineErrorCode.OFFICE_CONVERT_FAILED, new OfficeConvertFailedError("load", "no abrió")],
    [EngineErrorCode.OFFICE_CONVERT_FAILED, new OfficeConvertFailedError("preprocess", "cambios")],
    [EngineErrorCode.CONVERT_TIMEOUT, new ConvertTimeoutError(undefined, 120_000)],
  ];

  it("an Office converter error emits PIPELINE_FAILED and frees resources", async () => {
    const buffer = await officeZip(DOCX_MAIN_TYPE);
    for (const [code, error] of officeErrors) {
      // El error cruza el Worker serializado: llega deserializado y se reconoce por code (ADR-049).
      const harness = createConvertWorkerHarness({ kind: "failed", error: error.serialize() });
      const { bus, engines, orchestrator } = createOfficeOrchestrator({ harness });
      const failedSpy = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

      await orchestrator.importDocument(createImportInput({ buffer: buffer.slice(0) }));

      expect(harness.runs()[0]?.jobType).toBe("convert-office");
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
      expect(failedSpy).toHaveBeenCalledTimes(1);
      expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
        documentId: "doc-1",
        error: { code, engineId: "convert", retryable: false, details: error.details },
      });
      // Sin despachar al pool pdf, y con el pool convert terminado.
      expect(engines.pdf.process).not.toHaveBeenCalled();
      expect(harness.workers[0]?.terminate).toHaveBeenCalledTimes(1);

      // Recursos liberados: se puede importar un documento distinto de inmediato.
      await expect(
        orchestrator.importDocument(
          createImportInput({ documentId: "doc-2", buffer: buffer.slice(0) }),
        ),
      ).resolves.toBeUndefined();
    }
  });

  it("an in-process Office failure and a cancellation are handled like the image ones", async () => {
    const buffer = await officeZip(XLSX_MAIN_TYPE);
    const failing = createOfficeOrchestrator();
    vi.mocked(failing.engines.convert.convertOffice).mockRejectedValue(
      new OfficeConvertFailedError("export", "falló"),
    );
    const failedSpy = vi.fn();
    failing.bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);
    await failing.orchestrator.importDocument(createImportInput({ buffer: buffer.slice(0) }));
    expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
      error: { code: EngineErrorCode.OFFICE_CONVERT_FAILED, details: { phase: "export" } },
    });

    const cancelled = createOfficeOrchestrator();
    vi.mocked(cancelled.engines.convert.convertOffice).mockRejectedValue(
      new CancelledError("doc-1"),
    );
    await cancelled.orchestrator.importDocument(createImportInput({ buffer: buffer.slice(0) }));
    expect(cancelled.engines.pdf.process).not.toHaveBeenCalled();
    expect(cancelled.orchestrator.getState("doc-1").stage).not.toBe(PipelineStage.Failed);
  });

  it("a wrong Office password emits OFFICE_PASSWORD_REQUIRED with incorrect true", async () => {
    const { bus, engines, orchestrator } = createOfficeOrchestrator();
    const wordPackage = await officeZip(DOCX_MAIN_TYPE);
    // Como el motor real: emite el evento y lanza el error (ADR-242 §3).
    vi.mocked(engines.convert.decryptOffice).mockImplementation((input) => {
      if (input.password === "correcta") return Promise.resolve({ package: wordPackage });
      const incorrect = input.password !== undefined;
      bus.emit(EventChannel.Convert, EngineEvents.OFFICE_PASSWORD_REQUIRED, {
        documentId: input.documentId,
        incorrect,
      });
      return Promise.reject(new OfficePasswordRequiredError(incorrect));
    });
    const required: Array<{ documentId: string; incorrect: boolean }> = [];
    bus.on(EventChannel.Convert, EngineEvents.OFFICE_PASSWORD_REQUIRED, (p) => required.push(p));
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput({ buffer: ENCRYPTED() }));
    await orchestrator.retryWithPassword("doc-1", "equivocada");
    await orchestrator.retryWithPassword("doc-1", "otra-equivocada");

    expect(required).toEqual([
      { documentId: "doc-1", incorrect: false },
      { documentId: "doc-1", incorrect: true },
      { documentId: "doc-1", incorrect: true },
    ]);
    // Se puede volver a intentar: sigue en `Importing`, sin fallar.
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Importing);
    expect(failedSpy).not.toHaveBeenCalled();

    await orchestrator.retryWithPassword("doc-1", "correcta");
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("the Office password is never retained", async () => {
    const { engines, orchestrator } = createOfficeOrchestrator();
    const wordPackage = await officeZip(DOCX_MAIN_TYPE);
    const secret = "clave-que-no-se-retiene-ZZ";
    vi.mocked(engines.convert.decryptOffice).mockImplementation((input) =>
      input.password === undefined
        ? Promise.reject(new OfficePasswordRequiredError(false))
        : Promise.resolve({ package: wordPackage }),
    );
    const retained = (): string => {
      // Todo el estado por documento del Orchestrator (los mapas y los sets), salvo los motores
      // espiados, que sí guardan los argumentos con los que los llamaron.
      return Object.values(orchestrator)
        .filter((value) => value instanceof Map || value instanceof Set)
        .map((value) => inspect(value, { depth: 6, maxArrayLength: null, maxStringLength: null }))
        .join("\n");
    };

    // Con la contraseña mandada de entrada, y con una que llega después.
    await orchestrator.importDocument(createImportInput({ buffer: ENCRYPTED(), password: secret }));
    expect(retained()).not.toContain(secret);
    expect(orchestrator["retainedInputs"].get("doc-1")?.password).toBeUndefined();
    await orchestrator.closeDocument("doc-1");

    await orchestrator.importDocument(
      createImportInput({ documentId: "doc-2", buffer: ENCRYPTED() }),
    );
    expect(orchestrator["retainedInputs"].get("doc-2")?.password).toBeUndefined();
    await orchestrator.retryWithPassword("doc-2", secret);

    // El pipeline siguió (los dobles de los motores responden por doc-1, así que no llega a Ready).
    expect(engines.convert.convertOffice).toHaveBeenCalledTimes(2);
    expect(orchestrator.getState("doc-2").stage).not.toBe(PipelineStage.Importing);
    expect(orchestrator.getState("doc-2").stage).not.toBe(PipelineStage.Failed);
    expect(retained()).not.toContain(secret);
    expect(orchestrator["retainedInputs"].get("doc-2")?.password).toBeUndefined();
    // Y a Render no le llega ninguna contraseña (a diferencia del PDF, ADR-050).
    const loaded = vi.mocked(engines.render.loadDocument).mock.calls.at(-1);
    expect(loaded?.[2]).toBeUndefined();
    await orchestrator.closeDocument("doc-2");
    expect(orchestrator["awaitingOfficePassword"].has("doc-2")).toBe(false);
  });

  it("an unsupported encryption ends in PIPELINE_FAILED without asking for the password", async () => {
    const { bus, engines, orchestrator } = createOfficeOrchestrator();
    vi.mocked(engines.convert.decryptOffice).mockRejectedValue(
      new UnsupportedFormatError("office-encryption"),
    );
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput({ buffer: ENCRYPTED() }));

    expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
      error: { code: EngineErrorCode.FORMAT_UNSUPPORTED, details: { reason: "office-encryption" } },
    });
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    expect(orchestrator["awaitingOfficePassword"].has("doc-1")).toBe(false);
    await expect(orchestrator.retryWithPassword("doc-1", "abc")).rejects.toBeInstanceOf(
      InvalidInputError,
    );
  });

  it("a package that is not an Office after decrypting ends in PIPELINE_FAILED", async () => {
    const { bus, engines, orchestrator } = createOfficeOrchestrator();
    vi.mocked(engines.convert.decryptOffice).mockResolvedValue({ package: PNG_BYTES });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    await orchestrator.importDocument(createImportInput({ buffer: ENCRYPTED(), password: "abc" }));

    expect(failedSpy.mock.calls[0]?.[0]).toMatchObject({
      error: { code: EngineErrorCode.FORMAT_UNSUPPORTED, details: { reason: "unknown" } },
    });
    expect(engines.convert.convertOffice).not.toHaveBeenCalled();
  });
});

describe("Orchestrator — la opción de la capa invisible, casos límite (ADR-245 §5)", () => {
  const languages = createEngineConfig().ocr.languages;

  it("cancelling a readHiddenLayer reanalyze in OCRing leaves the document as it was (ADR-245)", async () => {
    const harness = await createHiddenLayerHarness({
      readHiddenLayer: false,
      pages: [createHiddenLayerPage(0, "in-words"), createHiddenLayerPage(1, "in-words")],
    });
    const { orchestrator, engines, bus } = harness;
    const gate = createDeferred<void>();
    harness.ocrGate = gate;
    const cancelled: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, (p) => cancelled.push(p.reason));

    const reanalyzing = orchestrator.reanalyze("doc-1", {
      ocr: { languages, readHiddenLayer: true },
    });
    // La página 0 ya pasó (palabras del OCR, capa aparte); la 1 todavía no.
    await vi.waitFor(() => expect(harness.ocrCalls).toEqual([[0, 1]]));
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([createOcrWordFor(0)]);
    const cancelling = orchestrator.cancel("doc-1");
    gate.reject(new CancelledError("doc-1"));
    await cancelling;
    await reanalyzing;

    // Las dos páginas con su capa en words: ninguna sin palabras.
    expect(orchestrator.getPageWords("doc-1", 0)).toEqual([createLayerWord(0)]);
    expect(orchestrator.getPageWords("doc-1", 1)).toEqual([createLayerWord(1)]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(cancelled).toEqual(["user_requested"]);
    // No se descartó ninguna ocurrencia.
    expect(engines.grouping.dropOccurrences).not.toHaveBeenCalled();
    // Ni quedó ninguna página como sin leer (ADR-279).
    expect(incompletePages(orchestrator).unread).toEqual([]);
    // La config efectiva volvió a la opción apagada: pedirla de nuevo corre el OCR otra vez.
    harness.ocrGate = undefined;
    harness.ocrCalls.length = 0;
    await orchestrator.reanalyze("doc-1", { ocr: { languages, readHiddenLayer: true } });
    expect(harness.ocrCalls).toEqual([[0, 1]]);
    expect(orchestrator.getPageWords("doc-1", 1)).toEqual([createOcrWordFor(1)]);
  });

  it("languages and readHiddenLayer in one patch run a single pass (ADR-245)", async () => {
    // Prender la opción y cambiar los idiomas: la 0 va al OCR por la opción, la 1 por el idioma.
    const on = await createHiddenLayerHarness({
      readHiddenLayer: false,
      pages: [createHiddenLayerPage(0, "in-words"), createPage({ index: 1, requiresOCR: true })],
      textlessPages: [1],
    });
    const regexProcess = on.engines.regex.process as ReturnType<typeof vi.fn>;
    on.ocrCalls.length = 0;
    regexProcess.mockClear();
    await on.orchestrator.reanalyze("doc-1", {
      ocr: { languages: ["eng"], readHiddenLayer: true },
    });
    expect(on.ocrCalls).toEqual([[0, 1]]);
    expect(regexProcess).toHaveBeenCalledTimes(1);

    // Apagarla y cambiar los idiomas: la 0 vuelve a la capa sin OCR, la 1 se re-OCR-ea.
    const off = await createHiddenLayerHarness({
      readHiddenLayer: true,
      pages: [createHiddenLayerPage(0, "aside"), createPage({ index: 1, requiresOCR: true })],
      textlessPages: [0, 1],
    });
    off.ocrCalls.length = 0;
    await off.orchestrator.reanalyze("doc-1", {
      ocr: { languages: ["eng"], readHiddenLayer: false },
    });
    expect(off.ocrCalls).toEqual([[1]]);
    expect(off.orchestrator.getPageWords("doc-1", 0)).toEqual([createLayerWord(0)]);

    // Con solo la opción cambiada, los idiomas no cambian y la 1 no se re-OCR-ea.
    const only = await createHiddenLayerHarness({
      readHiddenLayer: false,
      pages: [createHiddenLayerPage(0, "in-words"), createPage({ index: 1, requiresOCR: true })],
      textlessPages: [1],
    });
    only.ocrCalls.length = 0;
    await only.orchestrator.reanalyze("doc-1", { ocr: { languages, readHiddenLayer: true } });
    expect(only.ocrCalls).toEqual([[0]]);
  });

  it("a readHiddenLayer that is not a boolean is rejected (ADR-245)", async () => {
    const harness = await createHiddenLayerHarness({
      readHiddenLayer: false,
      pages: [createPage({ index: 0, text: "x" })],
    });
    await expect(
      harness.orchestrator.reanalyze("doc-1", {
        // @ts-expect-error un cliente sin tipos manda cualquier cosa: la forma se valida en runtime
        ocr: { languages, readHiddenLayer: "yes" },
      }),
    ).rejects.toThrow(InvalidInputError);
  });
});

describe("Orchestrator — un PDF con texto que no se verifica (ADR-244 §7)", () => {
  it("an unverified pdf-text export returns to the previous stage (ADR-244)", async () => {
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

    const failure = {
      code: EngineErrorCode.EXPORT_PDF_TEXT_VERIFY_FAILED,
      engineId: EngineId.Export,
      message: "El PDF con texto no pasó la verificación.",
      retryable: false,
      details: { check: "covered", pageIndex: 0 },
    };
    vi.mocked(engines.export.export).mockImplementation(async (input: { documentId: string }) => {
      bus.emit(EventChannel.Export, EngineEvents.EXPORT_FAILED, {
        documentId: input.documentId,
        error: failure,
      });
      // El motor lanza el error tipado, con su `code` (el Orchestrator discrimina por code).
      throw Object.assign(new Error("verificación fallida"), { code: failure.code });
    });
    const failedSpy = vi.fn();
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failedSpy);

    const baseOptions = {
      imageFormat: "jpeg" as const,
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false as const,
      includeMarkerLegend: false,
      filename: "out.pdf",
      pdfA: false,
    };
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, {
      documentId: "doc-1",
      options: { ...baseOptions, output: "pdf-text" as const },
    });
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready));
    // Sin PIPELINE_FAILED: el documento sigue ahí.
    expect(failedSpy).not.toHaveBeenCalled();

    // Un export en PDF imagen después anda.
    vi.mocked(engines.export.export).mockReset();
    vi.mocked(engines.export.export).mockResolvedValue({
      documentId: "doc-1",
      buffer: new ArrayBuffer(4),
      sizeBytes: 4,
      durationMs: 1,
    });
    bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, {
      documentId: "doc-1",
      options: { ...baseOptions, output: "pdf-image" as const },
    });
    await vi.waitFor(() => expect(engines.export.export).toHaveBeenCalledTimes(1));
    expect(failedSpy).not.toHaveBeenCalled();
    await orchestrator.dispose();
  });
});

describe("Orchestrator — lo que no se pudo analizar, casos límite (ADR-279)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const textless = (index: number) => createPage({ index, requiresOCR: true });
  const native = (index: number) => createPage({ index, text: "hola" });

  it("a job that succeeds on retry leaves no mark", async () => {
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
    });
    const engines = createMockEnginesWithNerPool(nerPool);
    wireHappyPathSpies(engines, bus, {
      pdfOutput: createPdfEngineOutput({
        document: createDocument({
          pageCount: 1,
          pages: [createPage({ index: 0, text: "Juan", words: [createWord({ text: "Juan" })] })],
        }),
      }),
    });
    // El motor de NER real, con su reintento de timeout.
    vi.spyOn(engines.ner, "processPages").mockRestore();
    await engines.ner.init({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      abortSignal: new AbortController().signal,
      config: createEngineConfig(),
    });
    // Grouping está mockeado: su auto-finish al recibir NER_FINISHED, a mano.
    bus.on(EventChannel.Ner, EngineEvents.NER_FINISHED, (p) => {
      void engines.grouping.finishSession(p.documentId);
    });
    const orchestrator = new PipelineOrchestrator({
      bus,
      logger: createMockLogger(),
      cache: new LruCache(),
      config: createEngineConfig(),
      engines,
    });
    const jobIds = () => runMessagesOf(worker).map((message) => message.jobId);

    const importing = orchestrator.importDocument(createImportInput());
    await vi.waitFor(() => expect(jobIds()).toHaveLength(1));
    worker.emitMessage({
      type: "FAILED",
      jobId: jobIds()[0] ?? "",
      error: new NerTimeoutError("doc-1", 0, 1).serialize(),
    });
    await vi.waitFor(() => expect(jobIds()).toHaveLength(2));
    worker.emitMessage({ type: "COMPLETED", jobId: jobIds()[1] ?? "", result: { spans: [] } });
    await importing;

    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(incompletePages(orchestrator)).toEqual({ unread: [], namesNotSearched: [] });
  });

  it("turning names off clears namesNotSearched", async () => {
    const harness = await createIncompleteHarness({ pages: [native(0)], failNer: [0] });
    const { orchestrator } = harness;
    expect(incompletePages(orchestrator).namesNotSearched).toEqual([0]);

    await orchestrator.reanalyze("doc-1", { ner: { enabled: false } });
    expect(incompletePages(orchestrator).namesNotSearched).toEqual([]);
    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });
    expect(harness.nerCalls).toEqual([]);
  });

  it("retryIncomplete that fails again keeps the mark", async () => {
    const harness = await createIncompleteHarness({
      pages: [textless(0), native(1)],
      textlessPages: [0],
      failOcr: [0],
      failNer: [1],
    });
    const { orchestrator } = harness;

    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });

    expect(harness.ocrCalls).toEqual([["0"]]);
    expect(incompletePages(orchestrator)).toEqual({ unread: [0], namesNotSearched: [1] });
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("retryIncomplete with nothing pending is a no-op", async () => {
    const harness = await createIncompleteHarness({ pages: [textless(0)], textlessPages: [0] });
    const { orchestrator, engines, bus } = harness;
    const events: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => events.push(p.stage));
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, () => events.push("ready"));
    const reopen = vi.spyOn(engines.grouping, "reopenSession");
    const discard = vi.spyOn(engines.grouping, "discardCheckpoints");

    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });

    expect(events).toEqual([]);
    expect(reopen).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
    expect(harness.ocrCalls).toEqual([]);
  });

  it("retryIncomplete rejects combined patches and a failed document", async () => {
    const harness = await createIncompleteHarness({ pages: [native(0)], failNer: [0] });
    const { orchestrator, engines, bus } = harness;
    const events: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (p) => events.push(p.stage));
    const reopen = vi.spyOn(engines.grouping, "reopenSession");

    for (const patch of [
      { retryIncomplete: true as const, ner: { enabled: false } },
      { retryIncomplete: true as const, ocr: { languages: ["eng"] } },
    ]) {
      await expect(orchestrator.reanalyze("doc-1", patch)).rejects.toThrow(InvalidInputError);
    }
    await expect(
      // @ts-expect-error un cliente sin tipos manda cualquier cosa: la forma se valida en runtime
      orchestrator.reanalyze("doc-1", { retryIncomplete: false }),
    ).rejects.toThrow(InvalidInputError);
    expect(events).toEqual([]);
    expect(reopen).not.toHaveBeenCalled();
    expect(incompletePages(orchestrator).namesNotSearched).toEqual([0]);

    // Un análisis que se corta deja el documento en Failed.
    vi.spyOn(engines.ner, "processPages").mockRejectedValue(new Error("sin modelo"));
    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
    reopen.mockClear();
    await expect(orchestrator.reanalyze("doc-1", { retryIncomplete: true })).rejects.toThrow(
      InvalidInputError,
    );
    expect(reopen).not.toHaveBeenCalled();
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Failed);
  });

  it("cancelling retryIncomplete keeps the unfinished pages marked", async () => {
    const harness = await createIncompleteHarness({
      pages: [textless(0), textless(1), native(2), native(3)],
      textlessPages: [0, 1],
      failOcr: [0, 1],
      failNer: [2, 3],
    });
    const { orchestrator, bus } = harness;
    const cancelled: string[] = [];
    bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, (p) => cancelled.push(p.reason));
    harness.failOcr.clear();
    harness.failNer.clear();

    // En OCRing: la 0 ya se leyó, la 1 no.
    const ocrGate = createDeferred<void>();
    harness.ocrGate = { pageIndex: 1, gate: ocrGate };
    const reading = orchestrator.reanalyze("doc-1", { retryIncomplete: true });
    await vi.waitFor(() => expect(incompletePages(orchestrator).unread).toEqual([1]));
    const cancelling = orchestrator.cancel("doc-1");
    ocrGate.reject(new CancelledError("doc-1"));
    await cancelling;
    await reading;
    // La 0 se releyó y la 1 se descartó: a ninguna se le buscaron nombres todavía.
    expect(incompletePages(orchestrator)).toEqual({ unread: [1], namesNotSearched: [0, 1, 2, 3] });
    expect(harness.nerCalls).toEqual([]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);

    // Buscando nombres: la 2 ya terminó, la 3 no.
    harness.ocrGate = undefined;
    const nerGate = createDeferred<void>();
    harness.nerGate = { pageIndex: 3, gate: nerGate };
    const searching = orchestrator.reanalyze("doc-1", { retryIncomplete: true });
    await vi.waitFor(() => expect(incompletePages(orchestrator).namesNotSearched).toEqual([3]));
    const cancellingNames = orchestrator.cancel("doc-1");
    nerGate.reject(new CancelledError("doc-1"));
    await cancellingNames;
    await searching;
    // El reintento siguiente les buscó nombres, también a la 0, que ya estaba leída.
    expect(harness.nerCalls).toEqual([[0, 1, 2, 3]]);
    expect(incompletePages(orchestrator)).toEqual({ unread: [], namesNotSearched: [3] });
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    expect(cancelled).toEqual(["user_requested", "user_requested"]);
  });

  it("a finished re-read is unmarked by the time Ready is announced", async () => {
    for (const { names, manual } of [
      { names: false, manual: false },
      { names: false, manual: true },
      { names: true, manual: false },
      { names: true, manual: true },
    ]) {
      const harness = await createIncompleteHarness({
        pages: [textless(0), textless(1)],
        textlessPages: [0, 1],
        failOcr: [1],
      });
      const { orchestrator, bus } = harness;
      if (!names) await orchestrator.reanalyze("doc-1", { ner: { enabled: false } });
      if (manual) {
        await orchestrator.addManualEntity("doc-1", {
          value: "leido0@ejemplo.com",
          entityType: EntityType.Email,
        });
      }
      harness.failOcr.clear();
      const seen: ReturnType<typeof incompletePages>[] = [];
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, () => {
        seen.push(incompletePages(orchestrator));
      });

      for (const patch of [
        { retryIncomplete: true } as const,
        { ocr: { languages: ["eng"] } } as const,
      ]) {
        seen.length = 0;
        await orchestrator.reanalyze("doc-1", patch);
        // El último `Ready` es con el que se queda la interfaz.
        expect(seen.at(-1)).toEqual({ unread: [], namesNotSearched: [] });
      }
    }
  });

  it("cancelling before Regex with names off keeps the re-read pages marked", async () => {
    const harness = await createIncompleteHarness({
      pages: [textless(0), textless(1)],
      textlessPages: [0, 1],
      failOcr: [1],
    });
    const { orchestrator, engines } = harness;
    await orchestrator.reanalyze("doc-1", { ner: { enabled: false } });
    harness.failOcr.clear();
    const values = () =>
      engines.grouping.getSnapshot("doc-1").groups.map((group) => group.canonicalValue);
    const cancelBeforeRegex = async (patch: ReanalyzeConfigPatch) => {
      const gate = createDeferred<void>();
      const regex = vi.spyOn(engines.regex, "process").mockImplementationOnce(async () => {
        await gate.promise;
        return { documentId: "doc-1", occurrenceCount: 0, durationMs: 0 };
      });
      regex.mockClear();
      const running = orchestrator.reanalyze("doc-1", patch);
      await vi.waitFor(() => expect(regex).toHaveBeenCalled());
      const cancelling = orchestrator.cancel("doc-1");
      gate.reject(new CancelledError("doc-1"));
      await cancelling;
      await running;
      regex.mockRestore();
    };

    // La 1 se leyó, pero nadie buscó datos en ella.
    await cancelBeforeRegex({ retryIncomplete: true });
    expect(values()).not.toContain("leido1@ejemplo.com");
    expect(incompletePages(orchestrator)).toEqual({ unread: [1], namesNotSearched: [] });

    // Cambiar los idiomas descarta las dos.
    await cancelBeforeRegex({ ocr: { languages: ["eng"] } });
    expect(values()).toEqual([]);
    expect(incompletePages(orchestrator)).toEqual({ unread: [0, 1], namesNotSearched: [] });

    await orchestrator.reanalyze("doc-1", { retryIncomplete: true });
    expect(values().sort()).toEqual(["leido0@ejemplo.com", "leido1@ejemplo.com"]);
    expect(incompletePages(orchestrator)).toEqual({ unread: [], namesNotSearched: [] });
  });
});
