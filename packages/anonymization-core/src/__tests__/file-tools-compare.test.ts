/**
 * `IFileTools.compare` (`Orchestrator.md` §6.1, ADR-258 §4). Los motores son las
 * clases reales con sus métodos espiados.
 */

import {
  CancelledError,
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  type FileDifference,
  type FileToolProgress,
  type PageLayout,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import { LruCache } from "../cache.js";
import { FileTools } from "../file-tools.js";

import { pdfAtOffset } from "./fixtures/source-format-fixtures.js";
import {
  createEncodedPageImage,
  createEngineConfig,
  createMockEngines,
  createMockLogger,
  createRealBus,
} from "./fixtures/test-helpers.js";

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

const DIFFERENCE: FileDifference = {
  kind: "added",
  what: "text",
  modified: { text: "nuevo", boxes: [{ pageIndex: 0, bbox: { x: 1, y: 2, width: 3, height: 4 } }] },
};

async function setup() {
  const engines = createMockEngines();
  vi.spyOn(engines.convert, "inspectPdf").mockResolvedValue({
    pageCount: 2,
    signed: false,
    encrypted: false,
    textlessPages: 0,
    hiddenTextPages: 0,
  });
  const compareFiles = vi.spyOn(engines.convert, "compareFiles").mockResolvedValue([DIFFERENCE]);
  const read = vi.spyOn(engines.pdf, "readLayout").mockResolvedValue([layout(0)]);
  const session = vi.spyOn(engines.ocr, "processSession").mockResolvedValue([]);
  vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "rasterizePage").mockResolvedValue(createEncodedPageImage());
  const files = new FileTools({
    bus: createRealBus(),
    logger: createMockLogger(),
    cache: new LruCache(),
    config: createEngineConfig(),
    engines,
  });
  for (const fileId of ["a", "b"]) {
    await files.open({ fileId, name: `${fileId}.pdf`, buffer: pdfAtOffset(0) });
  }
  return { files, compareFiles, read, session };
}

/** Un trabajo que solo termina cancelado, como el del motor. */
function untilAborted(spy: Awaited<ReturnType<typeof setup>>["compareFiles"]): void {
  spy.mockImplementationOnce(
    (input, ctx) =>
      new Promise((_, reject) => {
        ctx.abortSignal.addEventListener("abort", () =>
          reject(new CancelledError(input.documentId)),
        );
      }),
  );
}

describe("files.compare (Orchestrator.md §6.1)", () => {
  it("files.compare reads both files and returns differences", async () => {
    const { files, compareFiles, read, session } = await setup();
    read.mockImplementation((input) =>
      Promise.resolve(
        input.documentId === "a"
          ? [layout(0), layout(1, { width: 300 })]
          : [layout(0, { needsOcr: true }), layout(1, { needsOcr: true })],
      ),
    );
    session.mockImplementation((requests, _produce, ctx) => {
      const [first, second] = requests;
      ctx.bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, {
        documentId: "b",
        pageIndex: first?.pageIndex ?? 0,
        wordCount: 1,
        confidence: 0.9,
      });
      // La segunda hoja no se puede leer.
      void second;
      return Promise.resolve([
        { documentId: "b", pageIndex: 0, words: [], confidence: 0.9, durationMs: 1 },
      ]);
    });
    const progress: FileToolProgress[] = [];

    const result = await files.compare(
      { originalId: "a", modifiedId: "b" },
      { onProgress: (p) => progress.push(p) },
    );

    expect(result).toEqual({
      differences: [DIFFERENCE],
      pages: {
        original: [
          { width: 600, height: 800 },
          { width: 300, height: 800 },
        ],
        modified: [
          { width: 600, height: 800 },
          { width: 600, height: 800 },
        ],
      },
      scanned: true,
      unreadPages: { original: [], modified: [1] },
    });
    expect(read.mock.calls.map((c) => [c[0].documentId, c[0].images])).toEqual([
      ["a", true],
      ["b", true],
    ]);
    const [payload] = compareFiles.mock.calls[0] ?? [];
    expect(payload?.documentId).toBe("a");
    expect(payload?.original).toHaveLength(2);
    expect(payload?.modified.map((p) => [p.unread ?? false, p.ocrWords !== undefined])).toEqual([
      [false, true],
      [true, false],
    ]);
    expect(progress).toEqual([
      { fileId: "a", done: 1, total: 2 },
      { fileId: "b", reading: { done: 1, total: 2 }, done: 1, total: 2 },
      { fileId: "b", done: 2, total: 2 },
    ]);

    // Dos archivos distintos, abiertos y PDF, de a uno por vez.
    await expect(files.compare({ originalId: "a", modifiedId: "a" })).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
    await expect(files.compare({ originalId: "a", modifiedId: "z" })).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
    const running = files.compare({ originalId: "a", modifiedId: "b" });
    await expect(files.compare({ originalId: "a", modifiedId: "b" })).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
    await expect(files.formFields("a")).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
    await running;
    await files.dispose();
    await expect(files.compare({ originalId: "a", modifiedId: "b" })).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
  });

  it("cancelling files.compare leaves both files open", async () => {
    const { files, compareFiles } = await setup();
    untilAborted(compareFiles);
    const controller = new AbortController();
    const running = files.compare(
      { originalId: "a", modifiedId: "b" },
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(compareFiles).toHaveBeenCalled());
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await expect(
      files.compare({ originalId: "a", modifiedId: "b" }, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await expect(files.compare({ originalId: "a", modifiedId: "b" })).resolves.toMatchObject({
      differences: [DIFFERENCE],
      scanned: false,
    });

    // Cerrar uno de los dos también la cancela.
    untilAborted(compareFiles);
    const closing = files.compare({ originalId: "a", modifiedId: "b" });
    await vi.waitFor(() => expect(compareFiles).toHaveBeenCalledTimes(3));
    await files.close("b");
    await expect(closing).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await expect(files.pageThumbnail("a", 0, 100)).resolves.toBeDefined();
    await files.dispose();
  });
});
