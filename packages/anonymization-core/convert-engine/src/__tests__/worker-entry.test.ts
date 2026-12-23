/**
 * Tests del entry-point del ConvertWorker (`../worker/entry.js`, ADR-239 §1,
 * ADR-036 §3, ADR-055). No hay `self`/`Worker` real en el entorno de test del
 * Core: se stubea un `self` fake antes de importar el módulo (auto-init y
 * registro del listener "message") y se maneja el protocolo
 * `WorkerInbound`/`WorkerOutbound` de punta a punta contra el `ConvertEngine`
 * real, con `decode-native.ts` mockeado (§14).
 *
 * Es el test que pide `Code_Standards.md` §7 (ADR-055): lo que el worker
 * postea cruza el sobre del transporte y lo decodifica `decodeConvertOutput`,
 * como lo hace el façade.
 */

import {
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  type WorkerInbound,
  type WorkerOutbound,
} from "@anonly/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ConvertImageInput,
  ConvertOfficeInput,
  DecryptOfficeInput,
} from "../convert.types.js";
import {
  decodeConvertOfficeOutput,
  decodeConvertOutput,
  decodeDecryptOfficeOutput,
} from "../decode-output.js";
import type * as ConvertWorkerEntryModule from "../worker/entry.js";

import { buildGif, buildPng, buildTiff, solidPixels } from "./fixtures/image-fixtures.js";
import { textLayoutPage } from "./fixtures/layout-page.js";
import { OFFICE_PASSWORD, encryptedFixture, pdfWithExtras } from "./fixtures/office-fixtures.js";
import { installFakeHost } from "./fixtures/office-test-helpers.js";
import { buildPdf } from "./fixtures/pdf-tool-fixtures.js";
import { decoded, nativeMock } from "./fixtures/test-helpers.js";

vi.mock("../decode-native.js", () => ({
  decodeNative: vi.fn(),
  probeNative: vi.fn(),
  thumbnailNative: vi.fn(),
}));
vi.mock("../recode-native.js", () => ({ createNativeRecoder: vi.fn(), recodeImageBytes: vi.fn() }));
vi.mock("../office-host-port.js", () => ({ createOfficeHost: vi.fn() }));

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

function outbound(fakeSelf: FakeWorkerSelf): ReadonlyArray<WorkerOutbound> {
  return fakeSelf.postMessage.mock.calls.map((call) => call[0] as WorkerOutbound);
}

function outboundOfType<T extends WorkerOutbound["type"]>(
  fakeSelf: FakeWorkerSelf,
  type: T,
): Extract<WorkerOutbound, { type: T }> | undefined {
  return outbound(fakeSelf).find((message) => message.type === type) as
    Extract<WorkerOutbound, { type: T }> | undefined;
}

function run(
  fakeSelf: FakeWorkerSelf,
  jobId: string,
  payload: unknown,
  jobType: "convert-image" | "convert-office" | "decrypt-office" = "convert-image",
): void {
  fakeSelf.emitMessage({ type: "RUN", jobId, signalId: jobId, jobType, payload });
}

describe("ConvertWorker entry-point (ADR-239 §1, ADR-036 §3)", () => {
  let fakeSelf: FakeWorkerSelf;
  let entryModule: typeof ConvertWorkerEntryModule;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    nativeMock.decodeNative.mockImplementation(() => Promise.resolve(decoded(12, 8)));
    nativeMock.probeNative.mockResolvedValue({ width: 12, height: 8 });
    fakeSelf = createFakeSelf();
    vi.stubGlobal("self", fakeSelf);
    entryModule = await import("../worker/entry.js");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts READY on module load", async () => {
    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "READY")).toBeDefined());
    expect(outboundOfType(fakeSelf, "READY")?.capabilities).toEqual({ maxPageBatchSize: 1 });
  });

  it("RUN(convert-image) completes with a PDF that decodeConvertOutput accepts, and forwards the page events", async () => {
    const payload: ConvertImageInput = {
      documentId: "doc-w",
      buffer: buildTiff(
        [0, 1].map(() => ({
          width: 4,
          height: 3,
          samples: 1 as const,
          pixels: solidPixels(4, 3, [50]),
        })),
      ),
      sourceFormat: "tiff",
    };

    run(fakeSelf, "job-1", payload);

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
    const completed = outboundOfType(fakeSelf, "COMPLETED");
    expect(completed?.jobId).toBe("job-1");
    // El resultado cruza el sobre del transporte y lo angosta el decoder del façade.
    const output = decodeConvertOutput(completed?.result);
    expect(output.pageCount).toBe(2);

    const events = outbound(fakeSelf).filter(
      (message): message is Extract<WorkerOutbound, { type: "EVENT" }> => message.type === "EVENT",
    );
    expect(events.map((event) => [event.channel, event.event, event.payload])).toEqual([
      [
        EventChannel.Convert,
        EngineEvents.CONVERSION_PAGE_FINISHED,
        { documentId: "doc-w", pageIndex: 0, pageCount: 2 },
      ],
      [
        EventChannel.Convert,
        EngineEvents.CONVERSION_PAGE_FINISHED,
        { documentId: "doc-w", pageIndex: 1, pageCount: 2 },
      ],
    ]);
  });

  it("transfers the PDF back to the host", async () => {
    const payload: ConvertImageInput = {
      documentId: "doc-t",
      buffer: buildGif({ width: 12, height: 8 }),
      sourceFormat: "gif",
    };

    run(fakeSelf, "job-t", payload);

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
    const call = fakeSelf.postMessage.mock.calls.find(
      (c) => (c[0] as WorkerOutbound).type === "COMPLETED",
    );
    const options = call?.[1] as { readonly transfer?: ReadonlyArray<unknown> } | undefined;
    expect(options?.transfer).toHaveLength(1);
    expect(options?.transfer?.[0]).toBeInstanceOf(ArrayBuffer);
  });

  it("RUN(decrypt-office) without a password answers FAILED with OFFICE_PASSWORD_REQUIRED and forwards the event", async () => {
    const payload: DecryptOfficeInput = {
      documentId: "doc-p",
      buffer: encryptedFixture("MSO2013"),
    };

    run(fakeSelf, "job-p", payload, "decrypt-office");

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "FAILED")).toBeDefined());
    expect(outboundOfType(fakeSelf, "FAILED")?.error).toMatchObject({
      code: EngineErrorCode.OFFICE_PASSWORD_REQUIRED,
      engineId: "convert",
      retryable: false,
      details: { incorrect: false },
    });
    const event = outbound(fakeSelf).find((message) => message.type === "EVENT");
    expect(event).toMatchObject({
      channel: EventChannel.Convert,
      event: EngineEvents.OFFICE_PASSWORD_REQUIRED,
      payload: { documentId: "doc-p", incorrect: false },
    });
  });

  it("RUN(decrypt-office) with the password completes with the package, which it transfers", async () => {
    const payload: DecryptOfficeInput = {
      documentId: "doc-d",
      buffer: encryptedFixture("LO_Standard"),
      password: OFFICE_PASSWORD,
    };

    run(fakeSelf, "job-d", payload, "decrypt-office");

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined(), {
      timeout: 30_000,
    });
    const completed = outboundOfType(fakeSelf, "COMPLETED");
    expect(decodeDecryptOfficeOutput(completed?.result).package.byteLength).toBeGreaterThan(0);
    const call = fakeSelf.postMessage.mock.calls.find(
      (c) => (c[0] as WorkerOutbound).type === "COMPLETED",
    );
    expect((call?.[1] as { readonly transfer?: ReadonlyArray<unknown> }).transfer).toHaveLength(1);
  }, 60_000);

  it("RUN(convert-office) completes with a PDF that decodeConvertOfficeOutput accepts", async () => {
    const rendered = await pdfWithExtras();
    installFakeHost(() => Promise.resolve(rendered.slice().buffer));
    const payload: ConvertOfficeInput = {
      documentId: "doc-o",
      buffer: new Uint8Array([1, 2, 3]).buffer,
      sourceFormat: "xlsx",
    };

    run(fakeSelf, "job-o", payload, "convert-office");

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "COMPLETED")).toBeDefined());
    expect(decodeConvertOfficeOutput(outboundOfType(fakeSelf, "COMPLETED")?.result).pageCount).toBe(
      2,
    );
  });

  it("RUN with an unsupported jobType answers FAILED without touching the engine", async () => {
    fakeSelf.emitMessage({
      type: "RUN",
      jobId: "job-x",
      signalId: "job-x",
      jobType: "pdf-parse",
      payload: {},
    });

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "FAILED")).toBeDefined());
    expect(outboundOfType(fakeSelf, "FAILED")?.error.code).toBe(EngineErrorCode.INVALID_INPUT);
    expect(nativeMock.decodeNative).not.toHaveBeenCalled();
  });

  it("RUN with an oversized image answers FAILED with the real EngineError (IMAGE_TOO_LARGE)", async () => {
    const payload: ConvertImageInput = {
      documentId: "doc-big",
      buffer: buildPng({ width: 8000, height: 8000 }),
      sourceFormat: "png",
    };

    run(fakeSelf, "job-big", payload);

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "FAILED")).toBeDefined());
    const failed = outboundOfType(fakeSelf, "FAILED");
    expect(failed?.error).toMatchObject({
      code: EngineErrorCode.IMAGE_TOO_LARGE,
      engineId: "convert",
      retryable: false,
    });
    expect(failed?.error.details).toMatchObject({ reason: "pixels" });
  });

  it("RUN with a malformed payload answers FAILED wrapping the non-EngineError", async () => {
    run(fakeSelf, "job-bad", undefined);

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "FAILED")).toBeDefined());
    expect(outboundOfType(fakeSelf, "FAILED")?.error.code).toBe(EngineErrorCode.INVALID_INPUT);
  });

  it("CANCEL aborts the job in flight and answers CANCELLED", async () => {
    nativeMock.decodeNative.mockReturnValue(new Promise(() => undefined));
    const payload: ConvertImageInput = {
      documentId: "doc-c",
      buffer: buildPng({ width: 12, height: 8 }),
      sourceFormat: "png",
    };

    run(fakeSelf, "job-c", payload);
    await vi.waitFor(() => expect(nativeMock.decodeNative).toHaveBeenCalled());
    fakeSelf.emitMessage({ type: "CANCEL", jobId: "job-c", signalId: "job-c" });

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "CANCELLED")).toBeDefined());
    expect(outboundOfType(fakeSelf, "COMPLETED")).toBeUndefined();
  });

  it("DISPOSE releases the engine; a later RUN fails as disposed", async () => {
    fakeSelf.emitMessage({ type: "DISPOSE" });
    run(fakeSelf, "job-d", {
      documentId: "doc-d",
      buffer: buildPng({ width: 12, height: 8 }),
      sourceFormat: "png",
    });

    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "FAILED")).toBeDefined());
    expect(outboundOfType(fakeSelf, "FAILED")?.error.code).toBe(EngineErrorCode.ENGINE_DISPOSED);
  });

  it("INIT re-initializes the engine with the real config and posts READY again", async () => {
    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "READY")).toBeDefined());
    const config = {
      ...(await import("@anonly/test-utils")).createMockConfig(),
      convert: {
        maxImagePixels: 100,
        maxImageSide: 16_384,
        docxCloseWorkerChars: 0,
        docxMaxChars: 4_000_000,
      },
    };

    fakeSelf.emitMessage({ type: "INIT", config });
    await vi.waitFor(() =>
      expect(outbound(fakeSelf).filter((message) => message.type === "READY")).toHaveLength(2),
    );
    // El tope nuevo vale: una imagen de 12 × 8 = 96 px pasa, de 13 × 8 = 104 px no.
    run(fakeSelf, "job-i1", {
      documentId: "doc-i",
      buffer: buildPng({ width: 13, height: 8 }),
      sourceFormat: "png",
    });
    await vi.waitFor(() => expect(outboundOfType(fakeSelf, "FAILED")).toBeDefined());
    expect(outboundOfType(fakeSelf, "FAILED")?.error.code).toBe(EngineErrorCode.IMAGE_TOO_LARGE);
  });

  describe("el bus y el cache puente (exportados para test directo)", () => {
    it("createBridgeBus posts every emit as an EVENT and ignores subscriptions", async () => {
      const bus = entryModule.createBridgeBus();
      const handler = vi.fn();

      bus.on(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, handler)();
      bus.once(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, handler)();
      bus.off(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, handler);
      bus.emit(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, {
        documentId: "d",
        pageIndex: 0,
        pageCount: 1,
      });
      await bus.emitAsync(EventChannel.Convert, EngineEvents.CONVERSION_PAGE_FINISHED, {
        documentId: "d",
        pageIndex: 0,
        pageCount: 1,
      });

      const events = outbound(fakeSelf).filter((message) => message.type === "EVENT");
      expect(events).toHaveLength(2);
      expect(handler).not.toHaveBeenCalled();
    });

    it("createLocalCache behaves as a plain map", () => {
      const cache = entryModule.createLocalCache();
      cache.set("a", 1);
      expect(cache.get<number>("a")).toBe(1);
      expect(cache.size).toBe(1);
      expect(cache.bytes).toBe(0);
      cache.delete("a");
      expect(cache.get("a")).toBeUndefined();
      cache.set("b", 2);
      cache.clear();
      expect(cache.size).toBe(0);
    });
  });
});

describe("ConvertWorker — «Convertir archivos» (ADR-257)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function start(): Promise<FakeWorkerSelf> {
    const fakeSelf = createFakeSelf();
    vi.stubGlobal("self", fakeSelf);
    await import("../worker/entry.js");
    return fakeSelf;
  }

  it("answers pdf-tool (inspect and merge), office-to-pdf and layout-to-file", async () => {
    const pdf = await buildPdf();
    const rendered = await buildPdf();
    const fakeSelf = await start();
    // Tras `resetModules`, el worker importa su propia copia del mock del host.
    const port = await import("../office-host-port.js");
    vi.mocked(port.createOfficeHost).mockReturnValue({
      convert: vi.fn(() => Promise.resolve(rendered.slice(0))),
      terminate: vi.fn(),
    });
    const completed = async (jobId: string, jobType: string, payload: unknown) => {
      fakeSelf.emitMessage({
        type: "RUN",
        jobId,
        signalId: jobId,
        jobType: jobType as "pdf-tool",
        payload,
      });
      return vi.waitFor(() => {
        const message = outbound(fakeSelf).find((m) => m.type === "COMPLETED" && m.jobId === jobId);
        if (message?.type !== "COMPLETED") throw new Error("sin COMPLETED");
        return message.result;
      });
    };

    expect(
      await completed("i", "pdf-tool", { tool: "inspect", documentId: "f", buffer: pdf.slice(0) }),
    ).toEqual({
      pageCount: 1,
      signed: false,
      encrypted: false,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    expect(
      await completed("m", "pdf-tool", {
        tool: "merge",
        documentId: "f",
        sources: [{ buffer: pdf.slice(0) }, { buffer: pdf.slice(0) }],
      }),
    ).toMatchObject({ pageCount: 2 });
    expect(
      await completed("rp", "pdf-tool", { tool: "repair", documentId: "f", buffer: pdf.slice(0) }),
    ).toMatchObject({ pages: 1 });
    expect(
      await completed("pc", "pdf-tool", {
        tool: "pdfa-check",
        documentId: "f",
        buffer: pdf.slice(0),
      }),
    ).toEqual({ imagePages: [] });
    expect(
      await completed("o", "office-to-pdf", {
        documentId: "f",
        buffer: new Uint8Array([1]).buffer,
        sourceFormat: "pptx",
        options: {
          wordComments: false,
          wordTrackedChanges: false,
          excelFit: "none" as const,
          powerPointNotes: true,
        },
      }),
    ).toMatchObject({ pageCount: 1 });
    const file = await completed("l", "layout-to-file", {
      documentId: "f",
      pages: [textLayoutPage()],
      target: { format: "txt" },
    });
    expect(file).toMatchObject({ bytes: expect.any(ArrayBuffer) as ArrayBuffer });
    expect(
      await completed("cmp", "compare-files", {
        documentId: "f",
        original: [textLayoutPage()],
        modified: [textLayoutPage()],
      }),
    ).toEqual([]);
    const differences = await completed("cmp2", "compare-files", {
      documentId: "f",
      original: [],
      modified: [textLayoutPage()],
    });
    expect(differences).toMatchObject([{ kind: "added", what: "text" }]);
    // Las diferencias no llevan nada para transferir.
    expect(fakeSelf.postMessage.mock.lastCall).toHaveLength(1);
  });

  it("tells an image of the list apart by sourceFormat and transfers every result", async () => {
    const fakeSelf = await start();
    const recoder = await import("../recode-native.js");
    const image = { bytes: new ArrayBuffer(3), format: "png" as const, widthPx: 2, heightPx: 2 };
    vi.mocked(recoder.recodeImageBytes).mockResolvedValue(image);

    fakeSelf.emitMessage({
      type: "RUN",
      jobId: "r",
      signalId: "r",
      jobType: "recode-image" as "pdf-tool",
      payload: {
        documentId: "f",
        buffer: buildPng({ width: 2, height: 2 }),
        sourceFormat: "png",
        format: "png",
      },
    });

    await vi.waitFor(() => {
      const message = outbound(fakeSelf).find((m) => m.type === "COMPLETED" && m.jobId === "r");
      if (message?.type !== "COMPLETED") throw new Error("sin COMPLETED");
      expect(message.result).toEqual([image]);
    });
    expect(fakeSelf.postMessage.mock.calls.at(-1)?.[1]).toEqual({ transfer: [image.bytes] });
  });
});
