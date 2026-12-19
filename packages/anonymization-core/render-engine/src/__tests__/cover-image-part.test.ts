/**
 * `coverImagePart` (ADR-243 §9, punto 4; `core/Render_Engine.md` §14): tapa una
 * parte de imagen de un Word con el kernel que pinta los reemplazos de una
 * página. Sin documento, sin eventos y sin cache.
 */

import {
  ReplacementMode,
  type CoverImagePartPayload,
  type EngineContext,
  type WorkerInbound,
  type WorkerOutbound,
} from "@anonly/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RenderEngine } from "../render.engine.js";
import { RenderPageFailedError } from "../render.errors.js";

import { createEngineContext } from "./fixtures/test-helpers.js";
import {
  getConvertToBlobCalls,
  getCreatedCanvases,
  resetConvertToBlobCalls,
  resetCreatedCanvases,
} from "./fixtures/test-helpers.js";

const BYTES = new Uint8Array([1, 2, 3, 4]).buffer;
const COVERS = [
  {
    bbox: { x: 10, y: 5, width: 40, height: 12 },
    replacementValue: "[DNI-01]",
    mode: ReplacementMode.Placeholder,
  },
  {
    bbox: { x: 60, y: 20, width: 30, height: 10 },
    replacementValue: "",
    mode: ReplacementMode.Redact,
  },
];

describe("RenderEngine — coverImagePart (ADR-243)", () => {
  let engine: RenderEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    resetCreatedCanvases();
    resetConvertToBlobCalls();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve({ width: 100, height: 50, close: vi.fn() })),
    );
    engine = new RenderEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("coverImagePart paints each cover like a page replacement", async () => {
    await engine.coverImagePart({ bytes: BYTES, mime: "image/png", covers: COVERS }, ctx);
    const [canvas] = getCreatedCanvases();
    expect(canvas).toMatchObject({ width: 100, height: 50 });
    const ops = canvas?.calls.map((c) => c.op) ?? [];
    expect(ops).toContain("drawImage");
    // La caja opaca de cada tapa, y el texto del reemplazo una sola vez (`redact` sin texto).
    expect(ops.filter((op) => op === "fillRect")).toHaveLength(2);
    const texts = canvas?.calls
      .filter((c) => c.op === "fillText")
      .map((c) => (c.args as string[])[0]);
    expect(texts).toEqual(["[DNI-01]"]);
  });

  it("coverImagePart keeps JPEG as JPEG and turns anything else into PNG", async () => {
    const jpeg = await engine.coverImagePart(
      { bytes: BYTES, mime: "image/jpeg", covers: COVERS },
      ctx,
    );
    const png = await engine.coverImagePart(
      { bytes: BYTES, mime: "image/gif", covers: COVERS },
      ctx,
    );
    expect(jpeg.mime).toBe("image/jpeg");
    expect(png.mime).toBe("image/png");
    expect(getConvertToBlobCalls().map((c) => c.type)).toEqual(["image/jpeg", "image/png"]);
    expect(getConvertToBlobCalls()[0]?.quality).toBe(0.92);
  });

  it("coverImagePart needs no loaded document and emits nothing", async () => {
    const emit = vi.mocked(ctx.bus.emit);
    emit.mockClear();
    const out = await engine.coverImagePart(
      { bytes: BYTES, mime: "image/png", covers: COVERS },
      ctx,
    );
    expect(out.bytes.byteLength).toBeGreaterThan(0);
    expect(emit).not.toHaveBeenCalled();
  });

  it("coverImagePart rejects an undecodable image or a cover outside it", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.reject(new Error("no se decodifica"))),
    );
    await expect(
      engine.coverImagePart({ bytes: BYTES, mime: "image/png", covers: COVERS }, ctx),
    ).rejects.toBeInstanceOf(RenderPageFailedError);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve({ width: 100, height: 50, close: vi.fn() })),
    );
    const outside = [{ ...COVERS[0]!, bbox: { x: 90, y: 5, width: 40, height: 12 } }];
    await expect(
      engine.coverImagePart({ bytes: BYTES, mime: "image/png", covers: outside }, ctx),
    ).rejects.toBeInstanceOf(RenderPageFailedError);
  });

  it("worker entry-point discriminates CoverImagePartPayload as the sixth render-page shape", async () => {
    vi.resetModules();
    let listener: ((ev: { readonly data: WorkerInbound }) => void) | undefined;
    const fakeSelf = {
      postMessage: vi.fn(),
      addEventListener: vi.fn((type: string, handler: (ev: unknown) => void) => {
        if (type === "message") listener = handler as typeof listener;
      }),
    };
    vi.stubGlobal("self", fakeSelf);
    await import("../worker/entry.js");
    const payload: CoverImagePartPayload = { bytes: BYTES, mime: "image/png", covers: COVERS };
    listener?.({
      data: { type: "RUN", jobId: "j", signalId: "j", jobType: "render-page", payload },
    });
    await vi.waitFor(() =>
      expect(
        fakeSelf.postMessage.mock.calls.some((c) => (c[0] as WorkerOutbound).type === "COMPLETED"),
      ).toBe(true),
    );
    const done = fakeSelf.postMessage.mock.calls.find(
      (c) => (c[0] as WorkerOutbound).type === "COMPLETED",
    );
    const result = (done?.[0] as { result: { bytes: ArrayBuffer; mime: string } }).result;
    expect(result.mime).toBe("image/png");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
  });
});
