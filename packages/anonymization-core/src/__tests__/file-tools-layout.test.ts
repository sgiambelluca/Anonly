/**
 * `IFileTools`, de un PDF a otro formato (`Orchestrator.md` §6.1, ADR-258 §9,
 * paso 2). Los motores son las clases reales con sus métodos espiados; el
 * transporte remoto se prueba con workers falsos que responden el sobre sin
 * ejecutar `run()` (ADR-055).
 */

import { OcrModelMissingError, OcrPageFailedError } from "@anonly/ocr-engine";
import {
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  type FileToolProgress,
  type FileToolRequest,
  type PageLayout,
  type WorkerFactory,
  type WorkerInbound,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import { LruCache } from "../cache.js";
import { FileTools } from "../file-tools.js";

import { PNG_BYTES, pdfAtOffset } from "./fixtures/source-format-fixtures.js";
import {
  createEncodedPageImage,
  createEngineConfig,
  createFakeWorker,
  createMockEngines,
  createMockLogger,
  createRealBus,
  type FakeWorker,
} from "./fixtures/test-helpers.js";

const bytes = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer;

const layout = (pageIndex: number, extra: Partial<PageLayout> = {}): PageLayout => ({
  pageIndex,
  width: 600,
  height: 800,
  runs: [],
  rules: [],
  fills: [],
  images: [],
  drawings: [],
  links: [],
  needsOcr: false,
  ...extra,
});

const image = (tag: number) => ({
  bytes: bytes(tag),
  format: "png" as const,
  widthPx: 1,
  heightPx: 1,
});

const word = (text: string, pageIndex: number) => ({
  text,
  bbox: { x: 0, y: 0, width: 10, height: 10 },
  pageIndex,
  confidence: 0.9,
  source: "ocr" as const,
});

interface Factories {
  readonly convert?: WorkerFactory;
  readonly pdf?: WorkerFactory;
}

function setup(factories: Factories = {}) {
  const engines = createMockEngines();
  const bus = createRealBus();
  const logger = createMockLogger();
  vi.spyOn(engines.convert, "inspectPdf").mockResolvedValue({
    pageCount: 3,
    signed: false,
    encrypted: false,
    textlessPages: 0,
    hiddenTextPages: 0,
  });
  const write = vi
    .spyOn(engines.convert, "layoutToFile")
    .mockImplementation(() =>
      Promise.resolve({ bytes: bytes(7), imagePages: [], unreadPages: [] }),
    );
  const read = vi.spyOn(engines.pdf, "readLayout").mockResolvedValue([layout(0)]);
  const session = vi.spyOn(engines.ocr, "processSession").mockResolvedValue([]);
  const releaseOcr = vi.spyOn(engines.ocr, "releaseIdleWorkers");
  vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  const rasterize = vi
    .spyOn(engines.render, "rasterizePage")
    .mockResolvedValue(createEncodedPageImage());
  const files = new FileTools({
    bus,
    logger,
    cache: new LruCache(),
    config: createEngineConfig(),
    engines,
    ...(factories.convert !== undefined ? { workerFactory: factories.convert } : {}),
    ...(factories.pdf !== undefined ? { pdfWorkerFactory: factories.pdf } : {}),
  });
  const openPdf = (fileId: string, password?: string) =>
    files.open({
      fileId,
      name: "a.pdf",
      buffer: pdfAtOffset(0),
      ...(password !== undefined ? { password } : {}),
    });
  return { files, engines, bus, logger, write, read, session, releaseOcr, rasterize, openPdf };
}

/** El OCR falso: pide cada imagen y avisa por el bus del `ctx`, como el motor. */
function fakeOcr(
  session: ReturnType<typeof setup>["session"],
  unreadable: ReadonlySet<number> = new Set(),
): void {
  session.mockImplementation(async (requests, produce, ctx) => {
    const outputs = [];
    for (const { documentId, pageIndex, ...request } of requests) {
      await produce({ documentId, pageIndex, ...request }, ctx.abortSignal);
      if (unreadable.has(pageIndex)) {
        ctx.bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, {
          documentId,
          pageIndex,
          error: new OcrPageFailedError(documentId, pageIndex, "no se lee").serialize(),
        });
        continue;
      }
      ctx.bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId,
        pageIndex,
        wordCount: 1,
        confidence: 0.9,
      });
      const words = [word(`p${pageIndex}`, pageIndex)];
      outputs.push({ documentId, pageIndex, words, confidence: 0.9, durationMs: 1 });
    }
    return outputs;
  });
}

const SCANNED = [
  layout(0),
  layout(1, { needsOcr: true }),
  layout(2, { needsOcr: true, width: 100, height: 50 }),
];

/** Un worker falso que responde cada `RUN` con lo que devuelva `reply`; `undefined` = no contesta. */
function replyingWorker(reply: (run: Extract<WorkerInbound, { type: "RUN" }>) => unknown) {
  const workers: FakeWorker[] = [];
  const runs: Array<Extract<WorkerInbound, { type: "RUN" }>> = [];
  const factory = (): FakeWorker => {
    const worker = createFakeWorker();
    workers.push(worker);
    worker.postMessage.mockImplementation((raw) => {
      const message = raw as WorkerInbound;
      if (message.type !== "RUN") return;
      runs.push(message);
      const result = reply(message);
      if (result === undefined) return;
      queueMicrotask(() => worker.emitMessage({ type: "COMPLETED", jobId: message.jobId, result }));
    });
    return worker;
  };
  return { factory, workers, runs };
}

const inspected = {
  pageCount: 1,
  signed: false,
  encrypted: false,
  textlessPages: 0,
  hiddenTextPages: 0,
};

describe("files, de un PDF a otro formato (Orchestrator.md §6.1)", () => {
  it("files.run converts a PDF to each format", async () => {
    const { files, read, write, session, openPdf } = setup();
    await openPdf("a", "clave");
    await openPdf("b");
    const shared = image(5);
    const box = { x: 0, y: 0, width: 10, height: 10 };
    read.mockResolvedValue([
      layout(0, {
        images: [
          { bbox: box, image: shared },
          { bbox: box, image: shared },
        ],
      }),
    ]);

    const cases = [
      { kind: "pdf-to-word", target: { format: "docx" } },
      { kind: "pdf-to-powerpoint", target: { format: "pptx" } },
      { kind: "pdf-to-excel", sheets: "single", target: { format: "xlsx", sheets: "single" } },
      { kind: "pdf-to-markdown", target: { format: "md" } },
      { kind: "pdf-to-text", target: { format: "txt" } },
    ] as const;
    for (const { target, ...request } of cases) {
      read.mockClear();
      write.mockClear();
      const progress: FileToolProgress[] = [];
      const result = await files.run(
        { ...request, fileIds: ["a", "b"] },
        { onProgress: (p) => progress.push(p) },
      );

      expect(result.failures).toEqual([]);
      expect(result.outputs).toEqual([
        { fileIds: ["a"], extension: target.format, bytes: bytes(7) },
        { fileIds: ["b"], extension: target.format, bytes: bytes(7) },
      ]);
      expect(progress).toStrictEqual([
        { fileId: "a", done: 1, total: 2 },
        { fileId: "b", done: 2, total: 2 },
      ]);
      const inputs = read.mock.calls.map((c) => c[0]);
      const pictures = target.format === "docx" || target.format === "pptx";
      expect(inputs.map((i) => [i.documentId, i.images])).toEqual([
        ["a", pictures],
        ["b", pictures],
      ]);
      expect(inputs[1]).not.toHaveProperty("password");
      expect(write.mock.calls[0]?.[0]).toMatchObject({ documentId: "a", target });
      expect(write.mock.calls[0]?.[0].pages).toHaveLength(1);
    }
    expect(session).not.toHaveBeenCalled();
    await files.dispose();

    // Por el transporte: cada resultado se decodifica y los motores no corren.
    let broken = false;
    const convert = replyingWorker((run) => {
      if (run.jobType === "pdf-tool") return inspected;
      return broken ? {} : { bytes: bytes(8), imagePages: [], unreadPages: [] };
    });
    const pdf = replyingWorker(() => [
      layout(0, {
        images: [
          { bbox: box, image: shared },
          { bbox: box, image: shared },
        ],
      }),
    ]);
    const remote = setup({ convert: convert.factory, pdf: pdf.factory });
    await remote.openPdf("a", "clave");
    const done = await remote.files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    expect(done.outputs[0]?.bytes).toEqual(bytes(8));
    expect(pdf.runs.map((r) => r.jobType)).toEqual(["pdf-layout"]);
    expect(convert.runs.map((r) => r.jobType)).toEqual(["pdf-tool", "layout-to-file"]);
    // Dos imágenes con el mismo buffer lo transfieren una vez.
    const transfers = convert.workers
      .flatMap((worker) => worker.postMessage.mock.calls)
      .find(([message]) => (message as { jobType?: string }).jobType === "layout-to-file")?.[1];
    expect(transfers).toHaveLength(1);
    expect(remote.read).not.toHaveBeenCalled();
    expect(remote.write).not.toHaveBeenCalled();
    broken = true;
    const bad = await remote.files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    expect(bad.failures[0]?.error.code).toBe(EngineErrorCode.INVALID_INPUT);
    expect(JSON.stringify(bad.failures[0]?.error.serialize())).not.toContain("clave");
    await remote.files.dispose();
  });

  it("files.run reads scanned pages with OCR and reports reading", async () => {
    const { files, read, write, session, releaseOcr, rasterize, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session);
    const progress: FileToolProgress[] = [];

    const result = await files.run(
      { kind: "pdf-to-text", fileIds: ["a"] },
      { onProgress: (p) => progress.push(p) },
    );

    expect(result.failures).toEqual([]);
    const { languages } = createEngineConfig().ocr;
    const dpi = 200;
    expect(session.mock.calls[0]?.[0]).toEqual(
      SCANNED.slice(1).map((page) => ({
        documentId: "a",
        pageIndex: page.pageIndex,
        dpi,
        languages,
        estimatedBytes:
          Math.ceil((page.width * dpi) / 72) * Math.ceil((page.height * dpi) / 72) * 4,
        skipPhotoTurns: true,
      })),
    );
    expect(rasterize.mock.calls.map((c) => [c[0], c[1], c[2], c[4]])).toEqual([
      ["a", 1, dpi / 72, undefined],
      ["a", 2, dpi / 72, undefined],
    ]);
    expect(progress).toStrictEqual([
      { fileId: "a", reading: { done: 1, total: 2 }, done: 0, total: 1 },
      { fileId: "a", reading: { done: 2, total: 2 }, done: 0, total: 1 },
      { fileId: "a", done: 1, total: 1 },
    ]);
    const pages = write.mock.calls[0]?.[0].pages ?? [];
    expect(pages.map((page) => page.ocrWords?.map((w) => w.text))).toEqual([
      undefined,
      ["p1"],
      ["p2"],
    ]);
    expect(releaseOcr).toHaveBeenCalledTimes(1);
    await files.dispose();
  });

  it("a page too large for the OCR memory is read with fewer dpi", async () => {
    const { files, read, session, openPdf } = setup();
    await openPdf("a");
    // Una hoja A0: a 200 ppp son unos 248 MB.
    read.mockResolvedValue(
      SCANNED.map((page) => (page.needsOcr ? { ...page, width: 2384, height: 3370 } : page)),
    );
    fakeOcr(session);

    const result = await files.run({ kind: "pdf-to-text", fileIds: ["a"] });

    expect(result.failures).toEqual([]);
    const { maxLiveImageBytes } = createEngineConfig().ocr;
    for (const request of session.mock.calls[0]?.[0] ?? []) {
      expect(request.estimatedBytes).toBeLessThanOrEqual(maxLiveImageBytes);
      expect(request.dpi).toBeLessThan(200);
      expect(request.dpi).toBeGreaterThan(100);
    }
    await files.dispose();
  });

  it("files.run keeps OCR events off the application bus", async () => {
    const { files, bus, read, session, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session, new Set([2]));
    const seen: string[] = [];
    for (const event of [EngineEvents.OCR_PAGE_FINISHED, EngineEvents.OCR_PAGE_FAILED]) {
      bus.on(EventChannel.Ocr, event, () => seen.push(event));
    }

    await files.run({ kind: "pdf-to-text", fileIds: ["a"] });

    expect(session).toHaveBeenCalled();
    expect(session.mock.calls[0]?.[2].bus).not.toBe(bus);
    expect(seen).toEqual([]);
    await files.dispose();
  });

  it("files.run keeps going when a scanned page cannot be read", async () => {
    const { files, read, write, session, releaseOcr, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session, new Set([1]));
    write.mockResolvedValue({ bytes: bytes(7), imagePages: [1], unreadPages: [] });
    const progress: FileToolProgress[] = [];

    const result = await files.run(
      { kind: "pdf-to-word", fileIds: ["a"] },
      { onProgress: (p) => progress.push(p) },
    );

    expect(result.failures).toEqual([]);
    expect(result.outputs).toEqual([
      { fileIds: ["a"], extension: "docx", bytes: bytes(7), imagePages: [1] },
    ]);
    const sent = write.mock.calls[0]?.[0].pages ?? [];
    expect(sent[1]).toMatchObject({ unread: true });
    expect(sent[1]?.ocrWords).toBeUndefined();
    expect(sent.filter((page) => page.unread)).toHaveLength(1);
    // La hoja que no se leyó también cuenta en el avance.
    const reading = progress.flatMap((p) => p.reading ?? []);
    expect(reading.at(-1)).toMatchObject({ done: reading.at(-1)?.total });
    expect(releaseOcr).toHaveBeenCalledTimes(1);
    await files.dispose();
  });

  it("files.run fails when no scanned page can be read", async () => {
    const { files, read, write, session, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    const scans = SCANNED.filter((page) => page.needsOcr).map((page) => page.pageIndex);
    fakeOcr(session, new Set(scans));
    const none = await files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    expect(none.failures).toMatchObject([
      { fileId: "a", error: { code: EngineErrorCode.OCR_PAGE_FAILED } },
    ]);

    // Un error que no es de una hoja corta el archivo aunque las demás se hayan leído.
    session.mockImplementation((requests, _produce, ctx) => {
      const [first] = requests;
      if (first === undefined) return Promise.resolve([]);
      const { documentId, pageIndex } = first;
      const error = new OcrModelMissingError(["spa"], "no está").serialize();
      ctx.bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, {
        documentId,
        pageIndex,
        error,
      });
      const words = [word("p", pageIndex)];
      return Promise.resolve([{ documentId, pageIndex, words, confidence: 0.9, durationMs: 1 }]);
    });
    const missing = await files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    expect(missing.failures).toMatchObject([
      { fileId: "a", error: { code: EngineErrorCode.OCR_MODEL_MISSING } },
    ]);

    // El OCR que no devuelve nada y no avisa tampoco da un archivo.
    session.mockResolvedValue([]);
    const silent = await files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    expect(silent.outputs).toEqual([]);
    expect(silent.failures).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    await files.dispose();
  });

  it("files.run does not retry a page that timed out", async () => {
    const { files, read, session, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session);
    await files.run({ kind: "pdf-to-text", fileIds: ["a"] });
    const workerPool = session.mock.calls[0]?.[2].config.workerPool;
    expect(workerPool?.maxRetries["ocr-page"]).toBe(0);
    expect(createEngineConfig().workerPool.maxRetries["ocr-page"]).toBeGreaterThan(0);
    await files.dispose();
  });

  it("files.run reads each scanned page once while the file is open", async () => {
    const { files, read, write, session, releaseOcr, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session);
    await files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    const progress: FileToolProgress[] = [];

    await files.run(
      { kind: "pdf-to-text", fileIds: ["a"] },
      { onProgress: (p) => progress.push(p) },
    );

    expect(session).toHaveBeenCalledTimes(1);
    expect(releaseOcr).toHaveBeenCalledTimes(1);
    expect(progress).toStrictEqual([{ fileId: "a", done: 1, total: 1 }]);
    expect(write.mock.calls[1]?.[0].pages.map((page) => page.ocrWords)).toEqual(
      write.mock.calls[0]?.[0].pages.map((page) => page.ocrWords),
    );

    // Otro archivo, y el mismo id después de cerrarlo, se leen de cero.
    await openPdf("b");
    await files.run({ kind: "pdf-to-text", fileIds: ["b"] });
    await files.close("a");
    await openPdf("a");
    await files.run({ kind: "pdf-to-text", fileIds: ["a"] });
    expect(session.mock.calls.map(([requests]) => requests.length)).toEqual([2, 2, 2]);
    await files.dispose();
  });

  it("files.run tries an unread page again and keeps the ones already read", async () => {
    const { files, read, write, session, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session, new Set([1]));
    const convert = () => files.run({ kind: "pdf-to-text", fileIds: ["a"] });
    const lastPages = () => write.mock.calls.at(-1)?.[0].pages ?? [];
    await convert();

    // Vuelve a fallar, y es la única que se pidió: el archivo sale igual.
    expect((await convert()).failures).toEqual([]);
    expect(session.mock.calls[1]?.[0].map(({ pageIndex }) => pageIndex)).toEqual([1]);
    expect(lastPages().map((page) => page.unread)).toEqual([undefined, true, undefined]);
    expect(lastPages()[2]?.ocrWords).toHaveLength(1);

    fakeOcr(session);
    await convert();
    expect(session.mock.calls[2]?.[0].map(({ pageIndex }) => pageIndex)).toEqual([1]);
    expect(lastPages().map((page) => page.ocrWords?.[0]?.text)).toEqual([undefined, "p1", "p2"]);
    await convert();
    expect(session).toHaveBeenCalledTimes(3);
    await files.dispose();
  });

  it("files.scannedPages returns what the OCR read, without corrections", async () => {
    const { files, read, session, openPdf } = setup();
    await openPdf("a");
    // En cualquier orden: salen por página.
    read.mockResolvedValue([...SCANNED].reverse());
    fakeOcr(session);
    expect(await files.scannedPages("a")).toEqual([]);
    await files.run({ kind: "pdf-to-text", fileIds: ["a"] });

    const expected = [
      { pageIndex: 1, width: 600, height: 800, words: [word("p1", 1)] },
      { pageIndex: 2, width: 100, height: 50, words: [word("p2", 2)] },
    ];
    expect(await files.scannedPages("a")).toEqual(expected);
    await files.correctScan("a", [{ pageIndex: 1, wordIndex: 0, text: "otra" }]);
    await files.run({ kind: "pdf-to-text", fileIds: ["a"] });
    expect(await files.scannedPages("a")).toEqual(expected);
    await files.dispose();
  });

  it("files.correctScan changes the words of the next run without reading again", async () => {
    const { files, read, write, session, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session);
    await files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    await files.correctScan("a", [{ pageIndex: 2, wordIndex: 0, text: " tribunal " }]);

    await files.run({ kind: "pdf-to-word", fileIds: ["a"] });
    expect(write.mock.calls[1]?.[0].pages.map((page) => page.ocrWords)).toEqual([
      undefined,
      [word("p1", 1)],
      // El mismo lugar y la misma confianza.
      [{ ...word("p2", 2), text: "tribunal" }],
    ]);
    expect(session).toHaveBeenCalledTimes(1);
    await files.dispose();
  });

  it("files.correctScan replaces the earlier corrections and rejects a wrong one", async () => {
    const { files, read, write, session, openPdf } = setup();
    await openPdf("a");
    read.mockResolvedValue(SCANNED);
    fakeOcr(session);
    const texts = async () => {
      await files.run({ kind: "pdf-to-text", fileIds: ["a"] });
      return write.mock.calls.at(-1)?.[0].pages.map((page) => page.ocrWords?.[0]?.text);
    };
    await texts();
    const fix = (pageIndex: number, text = "bien", wordIndex = 0) => ({
      pageIndex,
      wordIndex,
      text,
    });
    await files.correctScan("a", [fix(1)]);
    await files.correctScan("a", [fix(2)]);
    expect(await texts()).toEqual([undefined, "p1", "bien"]);

    // La página 0 tiene texto propio: no se leyó.
    for (const wrong of [
      [fix(0)],
      [fix(1, "x", 1)],
      [fix(1, "x", -1)],
      [fix(1, " ")],
      [fix(1), fix(1)],
    ]) {
      await expect(files.correctScan("a", wrong)).rejects.toThrow(InvalidInputError);
    }
    expect(await texts()).toEqual([undefined, "p1", "bien"]);
    await files.correctScan("a", []);
    expect(await texts()).toEqual([undefined, "p1", "p2"]);
    await files.dispose();
  });

  it("files.scannedPages and correctScan reject a non-PDF and a run in progress", async () => {
    const { files, read, openPdf } = setup();
    await openPdf("a");
    await files.open({ fileId: "foto", name: "a.png", buffer: PNG_BYTES.slice(0) });
    await expect(files.scannedPages("foto")).rejects.toThrow(InvalidInputError);
    await expect(files.correctScan("foto", [])).rejects.toThrow(InvalidInputError);
    await expect(files.scannedPages("nadie")).rejects.toThrow(InvalidInputError);

    read.mockReturnValue(new Promise(() => undefined));
    const controller = new AbortController();
    const running = files.run(
      { kind: "pdf-to-text", fileIds: ["a"] },
      { signal: controller.signal },
    );
    running.catch(() => undefined);
    await expect(files.scannedPages("a")).rejects.toThrow(InvalidInputError);
    await expect(files.correctScan("a", [])).rejects.toThrow(InvalidInputError);
    controller.abort();
    await files.dispose();
  });

  it("files.run rasterizes drawings only for Word and for scans", async () => {
    const { files, read, write, rasterize, session, logger, openPdf } = setup();
    await openPdf("a");
    const first = { x: 1, y: 2, width: 30, height: 40 };
    const second = { x: 5, y: 6, width: 70, height: 80 };
    // Como el motor: sin `images` no hay dibujos.
    read.mockImplementation((input) =>
      Promise.resolve([layout(0, { drawings: input.images ? [first, second] : [] })]),
    );
    rasterize.mockRejectedValueOnce(new Error("no se dibuja"));

    const result = await files.run({ kind: "pdf-to-word", fileIds: ["a"] });

    expect(result.failures).toEqual([]);
    expect(rasterize.mock.calls.map((c) => [c[2], c[4]])).toEqual([
      [220 / 72, first],
      [220 / 72, second],
    ]);
    // La zona que falló sale de la página, y cada dibujo sigue con su imagen.
    const page = write.mock.calls[0]?.[0].pages[0];
    expect(page?.layout.drawings).toEqual([second]);
    expect(page?.drawingImages).toEqual([createEncodedPageImage()]);
    expect(logger.warn).toHaveBeenCalledTimes(1);

    rasterize.mockClear();
    for (const kind of ["pdf-to-markdown", "pdf-to-text"] as const) {
      await files.run({ kind, fileIds: ["a"] });
    }
    await files.run({ kind: "pdf-to-excel", fileIds: ["a"], sheets: "per-table" });
    expect(rasterize).not.toHaveBeenCalled();

    // La foto de un escaneo sí hace falta: de ahí salen las líneas de sus tablas.
    read.mockResolvedValue([layout(0, { needsOcr: true })]);
    session.mockResolvedValue([
      { documentId: "a", pageIndex: 0, words: [], confidence: 1, durationMs: 1 },
    ]);
    await files.run({ kind: "pdf-to-excel", fileIds: ["a"], sheets: "per-table" });
    const sheet = { x: 0, y: 0, width: 600, height: 800 };
    expect(rasterize.mock.calls.map((c) => [c[2], c[4]])).toEqual([[150 / 72, sheet]]);
    expect(write.mock.calls.at(-1)?.[0].pages[0]?.layout.drawings).toEqual([sheet]);
    await files.dispose();
  });

  it("files.run rejects a non-PDF in a PDF conversion", async () => {
    const { files, read, write, openPdf } = setup();
    await openPdf("a");
    await files.open({ fileId: "img", name: "b.png", buffer: PNG_BYTES.slice(0) });
    const onProgress = vi.fn();
    const requests: ReadonlyArray<FileToolRequest> = [
      { kind: "pdf-to-word", fileIds: ["a", "img"] },
      { kind: "pdf-to-excel", fileIds: ["a", "img"], sheets: "single" },
      { kind: "pdf-to-markdown", fileIds: ["img"] },
      { kind: "pdf-to-text", fileIds: ["img", "a"] },
    ];
    for (const request of requests) {
      await expect(files.run(request, { onProgress })).rejects.toThrow(InvalidInputError);
    }
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
    await files.dispose();
  });

  it("the PDF workers end before the scanned pages are read", async () => {
    const convert = replyingWorker((run) =>
      run.jobType === "pdf-tool" ? inspected : { bytes: bytes(7), imagePages: [], unreadPages: [] },
    );
    const pdf = replyingWorker(() => SCANNED);
    const { files, session, openPdf } = setup({ convert: convert.factory, pdf: pdf.factory });
    fakeOcr(session);
    const fake = session.getMockImplementation();
    await openPdf("a");
    session.mockImplementation((...args) => {
      expect(pdf.workers[0]?.terminate).toHaveBeenCalled();
      expect(convert.workers[0]?.terminate).toHaveBeenCalled();
      return fake?.(...args) ?? Promise.resolve([]);
    });

    const result = await files.run({ kind: "pdf-to-text", fileIds: ["a"] });

    expect(result.outputs).toHaveLength(1);
    expect(convert.workers).toHaveLength(2);
    await files.dispose();
  });

  it("cancelling a PDF conversion ends both workers and the OCR", async () => {
    const convert = replyingWorker((run) => (run.jobType === "pdf-tool" ? inspected : undefined));
    const pdf = replyingWorker(() => SCANNED);
    const { files, session, releaseOcr, openPdf } = setup({
      convert: convert.factory,
      pdf: pdf.factory,
    });
    await openPdf("a");
    let ocrSignal: AbortSignal | undefined;
    session.mockImplementation(
      (_requests, _produce, ctx) =>
        new Promise((_resolve, reject) => {
          ocrSignal = ctx.abortSignal;
          ctx.abortSignal.addEventListener("abort", () => reject(new Error("abortado")));
        }),
    );
    const controller = new AbortController();

    const pending = files.run(
      { kind: "pdf-to-text", fileIds: ["a"] },
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(session).toHaveBeenCalled());
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    expect(ocrSignal?.aborted).toBe(true);
    expect(releaseOcr).toHaveBeenCalled();
    for (const workers of [convert.workers, pdf.workers]) {
      expect(workers).toHaveLength(1);
      expect(workers[0]?.terminate).toHaveBeenCalled();
    }
    await files.dispose();
  });
});
