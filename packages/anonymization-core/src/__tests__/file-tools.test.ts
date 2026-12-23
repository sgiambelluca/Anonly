/**
 * `IFileTools` (`core/Orchestrator.md` §6.1, `Contracts.md` §3.6): la pantalla
 * «Convertir archivos». Los motores son las clases reales con sus métodos
 * espiados; el transporte remoto se prueba con un worker falso que responde el
 * sobre sin ejecutar `run()` (ADR-055).
 */

import {
  OfficeConvertFailedError,
  OfficePasswordRequiredError,
  PdfToolPasswordRequiredError,
} from "@anonly/convert-engine";
import {
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  type FileToolProgress,
  type ImagePdfOptions,
  type OfficePdfOptions,
  type WorkerFactory,
  type WorkerInbound,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import { LruCache } from "../cache.js";
import { createCore } from "../create-core.js";
import { FileTools } from "../file-tools.js";

import {
  DOCX_MAIN_TYPE,
  PNG_BYTES,
  buildOle,
  officeZip,
  openDocumentZip,
  pdfAtOffset,
} from "./fixtures/source-format-fixtures.js";
import {
  createEncodedPageImage,
  createEngineConfig,
  createFakeWorker,
  createMockEngines,
  createMockLogger,
  createRealBus,
  type FakeWorker,
} from "./fixtures/test-helpers.js";

const IMAGES: ImagePdfOptions = { page: "image", orientation: "auto", margin: 0 };

const OFFICE: OfficePdfOptions = {
  wordComments: true,
  wordTrackedChanges: false,
  excelFit: "sheet",
  powerPointNotes: false,
};

const bytes = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer;
const converted = (tag: number) => ({ pdf: bytes(tag), pageCount: 1 });
const pdfFile = (): ArrayBuffer => pdfAtOffset(0);
const png = (): ArrayBuffer => PNG_BYTES.slice(0);
const docx = (): Promise<ArrayBuffer> => officeZip(DOCX_MAIN_TYPE);
const ole = (): ArrayBuffer => buildOle(["EncryptionInfo", "EncryptedPackage"]);

function setup(workerFactory?: WorkerFactory) {
  const engines = createMockEngines();
  const bus = createRealBus();
  const logger = createMockLogger();
  const inspect = vi.spyOn(engines.convert, "inspectPdf").mockResolvedValue({
    pageCount: 3,
    signed: false,
    encrypted: false,
    textlessPages: 0,
    hiddenTextPages: 0,
  });
  const image = vi.spyOn(engines.convert, "convertImage").mockResolvedValue(converted(1));
  const office = vi.spyOn(engines.convert, "officeToPdf").mockResolvedValue(converted(2));
  const merge = vi.spyOn(engines.convert, "mergePdfs").mockResolvedValue(converted(9));
  const decrypt = vi.spyOn(engines.convert, "decryptOffice");
  const load = vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  const unload = vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  const rasterize = vi.spyOn(engines.render, "rasterizePage");
  const files = new FileTools({
    bus,
    logger,
    cache: new LruCache(),
    config: createEngineConfig(),
    engines,
    ...(workerFactory !== undefined ? { workerFactory } : {}),
  });
  return {
    files,
    engines,
    bus,
    logger,
    inspect,
    image,
    office,
    merge,
    decrypt,
    load,
    unload,
    rasterize,
  };
}

async function openThree(files: FileTools): Promise<void> {
  await files.open({ fileId: "img", name: "a.png", buffer: png() });
  await files.open({ fileId: "doc", name: "b.docx", buffer: await docx() });
  await files.open({ fileId: "pdf", name: "c.pdf", buffer: pdfFile() });
}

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

describe("files (ADR-257, Orchestrator.md §6.1)", () => {
  it("files.open recognizes the format by content and reads a PDF", async () => {
    const { files, inspect, load, decrypt } = setup();
    inspect.mockResolvedValue({
      pageCount: 3,
      signed: true,
      encrypted: false,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    const buffer = pdfFile();

    // El nombre y la extensión no deciden nada.
    expect(await files.open({ fileId: "f1", name: "engaño.docx", buffer })).toEqual({
      fileId: "f1",
      sourceFormat: "pdf",
      pageCount: 3,
      signed: true,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    expect(inspect.mock.calls[0]?.[0]).toMatchObject({ tool: "inspect", documentId: "f1" });
    expect(load.mock.calls[0]?.[0]).toBe("f1");
    // Lo retenido no viaja: inspect y el Render Engine reciben copias.
    expect(inspect.mock.calls[0]?.[0].buffer).not.toBe(buffer);
    expect(load.mock.calls[0]?.[1]).not.toBe(buffer);

    expect(await files.open({ fileId: "f2", name: "x.pdf", buffer: png() })).toEqual({
      fileId: "f2",
      sourceFormat: "png",
    });
    expect(await files.open({ fileId: "f3", name: "y", buffer: await docx() })).toEqual({
      fileId: "f3",
      sourceFormat: "docx",
    });
    expect(load).toHaveBeenCalledTimes(1);

    const plain = await docx();
    decrypt.mockResolvedValue({ package: plain });
    expect(await files.open({ fileId: "f4", name: "z", buffer: ole(), password: "clave" })).toEqual(
      { fileId: "f4", sourceFormat: "docx", encrypted: true },
    );

    const template = "application/vnd.oasis.opendocument.text-template";
    await expect(
      files.open({ fileId: "f5", name: "o.ott", buffer: await openDocumentZip(template) }),
    ).rejects.toMatchObject({ code: EngineErrorCode.FORMAT_UNSUPPORTED });
    // Lo descifrado tiene que ser un Office.
    decrypt.mockResolvedValue({ package: pdfFile() });
    await expect(
      files.open({ fileId: "f6", name: "p", buffer: ole(), password: "clave" }),
    ).rejects.toMatchObject({ code: EngineErrorCode.FORMAT_UNSUPPORTED });
    decrypt.mockResolvedValue({ package: await openDocumentZip() });
    await expect(
      files.open({ fileId: "f7", name: "q", buffer: ole(), password: "clave" }),
    ).rejects.toMatchObject({ details: { reason: "opendocument" } });

    await expect(files.open({ fileId: "f1", name: "a", buffer: png() })).rejects.toThrow(
      InvalidInputError,
    );
    await expect(
      files.open({ fileId: "f8", name: "a", buffer: new ArrayBuffer(0) }),
    ).rejects.toThrow(InvalidInputError);
    await expect(files.open({ fileId: "", name: "a", buffer: png() })).rejects.toThrow(
      InvalidInputError,
    );
    await files.dispose();
  });

  it("files.open rejects a missing or wrong password and retains nothing", async () => {
    const { files, inspect, load, decrypt, logger } = setup();
    for (const incorrect of [false, true]) {
      inspect.mockRejectedValueOnce(new PdfToolPasswordRequiredError(incorrect));
      await expect(
        files.open({
          fileId: "pdf",
          name: "a.pdf",
          buffer: pdfFile(),
          ...(incorrect ? { password: "secreta-mala" } : {}),
        }),
      ).rejects.toMatchObject({
        code: EngineErrorCode.PDF_PASSWORD_REQUIRED,
        details: { incorrect },
      });
      decrypt.mockRejectedValueOnce(new OfficePasswordRequiredError(incorrect));
      await expect(
        files.open({ fileId: "doc", name: "a.docx", buffer: ole() }),
      ).rejects.toMatchObject({
        code: EngineErrorCode.OFFICE_PASSWORD_REQUIRED,
        details: { incorrect },
      });
    }
    expect(load).not.toHaveBeenCalled();
    for (const fileId of ["pdf", "doc"]) {
      await expect(
        files.run({ kind: "to-pdf", fileIds: [fileId], office: OFFICE, images: IMAGES }),
      ).rejects.toThrow(InvalidInputError);
    }

    // El mismo fileId se vuelve a usar con la contraseña correcta.
    inspect.mockResolvedValue({
      pageCount: 1,
      signed: false,
      encrypted: true,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    expect(
      await files.open({ fileId: "pdf", name: "a.pdf", buffer: pdfFile(), password: "buena" }),
    ).toMatchObject({ encrypted: true });
    expect(load).toHaveBeenLastCalledWith("pdf", expect.anything(), "buena");
    const logged = JSON.stringify(
      [logger.debug, logger.info, logger.warn, logger.error].map((fn) => vi.mocked(fn).mock.calls),
    );
    expect(logged).not.toContain("secreta-mala");
    expect(logged).not.toContain("buena");
    await files.dispose();
  });

  it("files.run to-pdf converts each file in order and reports progress", async () => {
    const { files, image, office } = setup();
    await openThree(files);
    const order: string[] = [];
    image.mockImplementation((input) => {
      order.push(input.documentId);
      return Promise.resolve(converted(1));
    });
    office.mockImplementation((input) => {
      order.push(input.documentId);
      return Promise.resolve(converted(2));
    });
    const progress: FileToolProgress[] = [];
    const request = {
      kind: "to-pdf",
      fileIds: ["doc", "img", "pdf"],
      office: OFFICE,
      images: IMAGES,
    } as const;

    const result = await files.run(request, { onProgress: (p) => progress.push(p) });

    expect(order).toEqual(["doc", "img"]);
    expect(office.mock.calls[0]?.[0]).toMatchObject({ sourceFormat: "docx", options: OFFICE });
    expect(image.mock.calls[0]?.[0]).toMatchObject({ sourceFormat: "png" });
    expect(result.failures).toEqual([]);
    expect(result.outputs.map((o) => [o.fileIds, o.extension])).toEqual([
      [["doc"], "pdf"],
      [["img"], "pdf"],
      [["pdf"], "pdf"],
    ]);
    // Un PDF sale igual que entró.
    expect(new Uint8Array(result.outputs[2]?.bytes ?? new ArrayBuffer(0))).toEqual(
      new Uint8Array(pdfFile()),
    );
    expect(progress).toStrictEqual([
      { fileId: "doc", done: 1, total: 3 },
      { fileId: "img", done: 2, total: 3 },
      { fileId: "pdf", done: 3, total: 3 },
    ]);
    // Los archivos siguen abiertos y enteros para otra conversión.
    const again = await files.run(request);
    expect(again.outputs).toHaveLength(3);
    expect(again.outputs[2]?.bytes.byteLength).toBe(pdfFile().byteLength);
    await files.dispose();
  });

  it("files.run keeps going after a file fails", async () => {
    const { files, office } = setup();
    await openThree(files);
    office.mockRejectedValue(new OfficeConvertFailedError("load", "no abre"));
    const progress: FileToolProgress[] = [];

    const result = await files.run(
      { kind: "to-pdf", fileIds: ["img", "doc", "pdf"], office: OFFICE, images: IMAGES },
      { onProgress: (p) => progress.push(p) },
    );

    expect(result.outputs.map((o) => o.fileIds)).toEqual([["img"], ["pdf"]]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({
      fileId: "doc",
      error: { code: EngineErrorCode.OFFICE_CONVERT_FAILED, details: { phase: "load" } },
    });
    expect(progress).toStrictEqual([
      { fileId: "img", done: 1, total: 3 },
      { fileId: "doc", failed: true, done: 2, total: 3 },
      { fileId: "pdf", done: 3, total: 3 },
    ]);
    // Algo que no es un EngineError también llega como falla del archivo.
    office.mockRejectedValue(new Error("se rompió"));
    const other = await files.run({
      kind: "to-pdf",
      fileIds: ["doc"],
      office: OFFICE,
      images: IMAGES,
    });
    expect(other.failures[0]?.error.code).toBe(EngineErrorCode.INVALID_INPUT);
    await files.dispose();
  });

  it("files.run merge-pdf returns no output when a file fails", async () => {
    const { files, inspect, image, office, merge } = setup();
    inspect.mockResolvedValue({
      pageCount: 1,
      signed: false,
      encrypted: true,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    await files.open({ fileId: "img", name: "a", buffer: png() });
    await files.open({ fileId: "doc", name: "b", buffer: await docx() });
    await files.open({ fileId: "pdf", name: "c", buffer: pdfFile(), password: "clave" });
    const request = {
      kind: "merge-pdf",
      fileIds: ["pdf", "img", "doc"],
      office: OFFICE,
      images: IMAGES,
    } as const;

    const done = await files.run(request);
    expect(done.failures).toEqual([]);
    expect(done.outputs).toEqual([
      { fileIds: ["pdf", "img", "doc"], extension: "pdf", bytes: bytes(9) },
    ]);
    const input = merge.mock.calls[0]?.[0];
    expect(input?.documentId).toBe("pdf");
    expect(input?.sources.map((s) => [s.buffer.byteLength, s.password])).toEqual([
      [pdfFile().byteLength, "clave"],
      [1, undefined],
      [1, undefined],
    ]);

    merge.mockClear();
    image.mockRejectedValue(new OfficeConvertFailedError("load", "no abre"));
    office.mockRejectedValue(new OfficeConvertFailedError("export", "falló"));
    const failed = await files.run(request);
    // Se intentan todos, para informar todas las fallas juntas.
    expect(failed.outputs).toEqual([]);
    expect(failed.failures.map((f) => f.fileId)).toEqual(["img", "doc"]);
    expect(merge).not.toHaveBeenCalled();
    await files.dispose();
  });

  it("files.run rejects a second run while one is active", async () => {
    const { files, image } = setup();
    await files.open({ fileId: "img", name: "a", buffer: png() });
    let release: () => void = () => undefined;
    image.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(converted(1)))),
    );
    const request = { kind: "to-pdf", fileIds: ["img"], office: OFFICE, images: IMAGES } as const;
    const first = files.run(request);
    await expect(files.run(request)).rejects.toThrow(InvalidInputError);
    await vi.waitFor(() => expect(image).toHaveBeenCalled());
    release();
    await expect(first).resolves.toMatchObject({ failures: [] });
    image.mockResolvedValue(converted(1));
    await expect(files.run(request)).resolves.toMatchObject({ failures: [] });
    await expect(files.run({ ...request, fileIds: [] })).rejects.toThrow(InvalidInputError);
    await expect(files.run({ ...request, kind: "otro" as "to-pdf" })).rejects.toThrow(
      InvalidInputError,
    );
    await files.dispose();
  });

  it("cancelling files.run leaves the files open and ends the worker", async () => {
    let answer = false;
    const remote = replyingWorker(() => (answer ? converted(1) : undefined));
    const { files } = setup(remote.factory);
    await files.open({ fileId: "img", name: "a", buffer: png() });
    const request = { kind: "to-pdf", fileIds: ["img"], office: OFFICE, images: IMAGES } as const;
    const controller = new AbortController();

    const pending = files.run(request, { signal: controller.signal });
    await vi.waitFor(() => expect(remote.runs).toHaveLength(1));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    expect(remote.workers[0]?.terminate).toHaveBeenCalled();
    await expect(files.run(request, { signal: controller.signal })).rejects.toMatchObject({
      code: EngineErrorCode.CANCELLED,
    });

    // El archivo sigue abierto y un worker nuevo lo convierte; termina al final del run.
    answer = true;
    await expect(files.run(request)).resolves.toMatchObject({ failures: [] });
    expect(remote.workers).toHaveLength(2);
    expect(remote.workers[1]?.terminate).toHaveBeenCalled();
    await files.dispose();
  });

  it("decodes what the worker posts for every job, without running the engines", async () => {
    const plain = await docx();
    let broken = false;
    const remote = replyingWorker((run) => {
      if (run.jobType === "decrypt-office") return { package: plain.slice(0) };
      const payload = run.payload as { readonly tool?: string };
      if (payload.tool === "inspect")
        return {
          pageCount: 2,
          signed: false,
          encrypted: false,
          textlessPages: 0,
          hiddenTextPages: 0,
        };
      return broken ? { output: converted(1) } : converted(run.jobType === "pdf-tool" ? 9 : 2);
    });
    const { files, image, office, inspect } = setup(remote.factory);
    await files.open({ fileId: "doc", name: "a", buffer: ole(), password: "clave" });
    await files.open({ fileId: "pdf", name: "b", buffer: pdfFile() });
    await files.open({ fileId: "img", name: "c", buffer: png() });

    const result = await files.run({
      kind: "merge-pdf",
      fileIds: ["doc", "img", "pdf"],
      office: OFFICE,
      images: IMAGES,
    });

    expect(result.outputs[0]?.bytes).toEqual(bytes(9));
    expect(remote.runs.map((r) => r.jobType)).toEqual([
      "decrypt-office",
      "pdf-tool",
      "office-to-pdf",
      "convert-image",
      "pdf-tool",
    ]);
    for (const spy of [image, office, inspect]) expect(spy).not.toHaveBeenCalled();

    broken = true;
    const bad = await files.run({
      kind: "to-pdf",
      fileIds: ["img"],
      office: OFFICE,
      images: IMAGES,
    });
    expect(bad.failures[0]?.error.code).toBe(EngineErrorCode.INVALID_INPUT);
    await files.dispose();
  });

  it("an open made during a run keeps the worker until it is answered", async () => {
    const pendingJobs: Array<() => void> = [];
    const remote = createFakeWorker();
    remote.postMessage.mockImplementation((raw) => {
      const message = raw as WorkerInbound;
      if (message.type !== "RUN") return;
      pendingJobs.push(() =>
        remote.emitMessage({
          type: "COMPLETED",
          jobId: message.jobId,
          result:
            message.jobType === "pdf-tool"
              ? {
                  pageCount: 1,
                  signed: false,
                  encrypted: false,
                  textlessPages: 0,
                  hiddenTextPages: 0,
                }
              : converted(1),
        }),
      );
    });
    const { files } = setup(() => remote);
    await files.open({ fileId: "img", name: "a", buffer: png() });
    const run = files.run({ kind: "to-pdf", fileIds: ["img"], office: OFFICE, images: IMAGES });
    await vi.waitFor(() => expect(pendingJobs).toHaveLength(1));
    const opening = files.open({ fileId: "pdf", name: "b", buffer: pdfFile() });
    pendingJobs[0]?.();
    await run;
    await vi.waitFor(() => expect(pendingJobs).toHaveLength(2));
    expect(remote.terminate).not.toHaveBeenCalled();
    pendingJobs[1]?.();
    await opening;
    expect(remote.terminate).toHaveBeenCalledTimes(1);
    await files.dispose();
  });

  it("files.pageThumbnail scales the longest side and rejects a non-PDF", async () => {
    const { files, rasterize } = setup();
    rasterize.mockImplementation((_id, _page, scale) =>
      Promise.resolve(createEncodedPageImage(Math.floor(595.3 * scale), Math.floor(841.9 * scale))),
    );
    await files.open({ fileId: "pdf", name: "a", buffer: pdfFile() });
    await files.open({ fileId: "img", name: "b", buffer: png() });

    const thumbnail = await files.pageThumbnail("pdf", 0, 200);
    expect(Math.max(thumbnail.widthPx, thumbnail.heightPx)).toBe(200);
    expect(rasterize.mock.calls.map((c) => c[2])).toEqual([1, 200 / 841]);
    // La segunda vez ya conoce el tamaño de la página.
    rasterize.mockClear();
    await files.pageThumbnail("pdf", 0, 100);
    expect(rasterize).toHaveBeenCalledTimes(1);
    rasterize.mockClear();
    expect((await files.pageThumbnail("pdf", 1, 841)).heightPx).toBe(841);
    expect(rasterize).toHaveBeenCalledTimes(1);

    for (const [fileId, page, side] of [
      ["img", 0, 200],
      ["nada", 0, 200],
      ["pdf", 3, 200],
      ["pdf", -1, 200],
      ["pdf", 0, 0],
    ] as const) {
      await expect(files.pageThumbnail(fileId, page, side)).rejects.toThrow(InvalidInputError);
    }
    rasterize.mockRejectedValue(new InvalidInputError("no"));
    await expect(files.pageThumbnail("pdf", 2, 200)).rejects.toThrow(InvalidInputError);
    await files.dispose();
  });

  it("files.close and dispose release buffers and rendered documents", async () => {
    const { files, image, unload, load, rasterize } = setup();
    await openThree(files);
    await files.close("pdf");
    await files.close("pdf");
    expect(unload).toHaveBeenCalledTimes(1);
    expect(unload).toHaveBeenCalledWith("pdf");
    await files.close("img");
    await expect(
      files.run({ kind: "to-pdf", fileIds: ["img"], office: OFFICE, images: IMAGES }),
    ).rejects.toThrow(InvalidInputError);

    // Cerrar un archivo que un run está usando lo cancela.
    await files.open({ fileId: "img", name: "a", buffer: png() });
    image.mockImplementation(() => new Promise(() => undefined));
    image.mockImplementation(
      (_input, ctx) =>
        new Promise((_resolve, reject) =>
          ctx.abortSignal.addEventListener("abort", () => reject(new Error("abortado"))),
        ),
    );
    const run = files.run({ kind: "to-pdf", fileIds: ["img"], office: OFFICE, images: IMAGES });
    await vi.waitFor(() => expect(image).toHaveBeenCalled());
    await files.close("img");
    await expect(run).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });

    // Cerrar uno que se está abriendo no deja nada.
    let loaded: () => void = () => undefined;
    load.mockImplementation(() => new Promise((resolve) => (loaded = () => resolve())));
    const opening = files.open({ fileId: "tarde", name: "a", buffer: pdfFile() });
    await vi.waitFor(() =>
      expect(load).toHaveBeenCalledWith("tarde", expect.anything(), undefined),
    );
    await files.close("tarde");
    loaded();
    await expect(opening).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    expect(unload).toHaveBeenLastCalledWith("tarde");

    load.mockResolvedValue(undefined);
    await files.open({ fileId: "otro", name: "a", buffer: pdfFile() });
    await files.dispose();
    await files.dispose();
    expect(unload).toHaveBeenLastCalledWith("otro");
    expect(rasterize).not.toHaveBeenCalled();
    await expect(files.open({ fileId: "x", name: "a", buffer: png() })).rejects.toThrow(
      InvalidInputError,
    );
  });

  it("files emits no pipeline events", async () => {
    const core = await createCore();
    const events: string[] = [];
    for (const event of [
      EngineEvents.DOCUMENT_IMPORTED,
      EngineEvents.PIPELINE_STAGE_CHANGED,
      EngineEvents.PIPELINE_PROGRESS,
      EngineEvents.PIPELINE_READY,
      EngineEvents.PIPELINE_CANCELLED,
      EngineEvents.PIPELINE_FAILED,
    ]) {
      core.bus.on(EventChannel.Pipeline, event, () => events.push(event));
    }
    // Como el motor real, emite el progreso de la página con el fileId.
    vi.spyOn(core.engines.convert, "convertImage").mockImplementation((input, ctx) => {
      ctx.bus.emit(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, {
        documentId: input.documentId,
        pageIndex: 0,
        pageCount: 1,
      });
      return Promise.resolve(converted(1));
    });

    await core.files.open({ fileId: "img", name: "a", buffer: png() });
    const result = await core.files.run({
      kind: "to-pdf",
      fileIds: ["img"],
      office: OFFICE,
      images: IMAGES,
    });

    expect(result.outputs).toHaveLength(1);
    expect(events).toEqual([]);
    await core.dispose();
  });

  it("createCore gives files its own worker from the convert factory", async () => {
    const remote = replyingWorker(() => converted(1));
    const core = await createCore(undefined, { workers: { convert: remote.factory } });
    await core.files.open({ fileId: "img", name: "a", buffer: png() });
    await core.files.run({ kind: "to-pdf", fileIds: ["img"], office: OFFICE, images: IMAGES });
    expect(remote.workers).toHaveLength(1);
    expect(remote.workers[0]?.terminate).toHaveBeenCalled();
    await core.dispose();
  });
});
