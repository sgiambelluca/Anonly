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

import type { ConvertImageInput } from "../convert.types.js";
import { decodeConvertOutput } from "../decode-output.js";
import type * as ConvertWorkerEntryModule from "../worker/entry.js";

import { buildGif, buildPng, buildTiff, solidPixels } from "./fixtures/image-fixtures.js";
import { decoded, nativeMock } from "./fixtures/test-helpers.js";

vi.mock("../decode-native.js", () => ({ decodeNative: vi.fn(), probeNative: vi.fn() }));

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
    | Extract<WorkerOutbound, { type: T }>
    | undefined;
}

function run(fakeSelf: FakeWorkerSelf, jobId: string, payload: unknown): void {
  fakeSelf.emitMessage({ type: "RUN", jobId, signalId: jobId, jobType: "convert-image", payload });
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
      convert: { maxImagePixels: 100, maxImageSide: 16_384 },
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
