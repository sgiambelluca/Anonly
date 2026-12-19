/**
 * El Word limpio en el PDF Engine (ADR-243 §9, `core/PDF_Engine.md` §14):
 * las páginas extra con su índice y su origen, y las imágenes que dibuja cada
 * página de un Word, con la miniatura leída antes del `cleanup()` de ADR-230.
 */

import { InvalidInputError, type EngineContext } from "@anonly/shared";
import { getDocument } from "pdfjs-dist";
import type * as PdfjsDist from "pdfjs-dist";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", async (importOriginal) => {
  const actual = await importOriginal<typeof PdfjsDist>();
  return { ...actual, getDocument: vi.fn() };
});

import { PdfEngine } from "../pdf.engine.js";

import {
  createEngineContext,
  createMockPage,
  createMockPdfDocument,
  createValidInput,
  mockGetDocumentResult,
} from "./fixtures/test-helpers.js";

const IMAGE = { x: 100, y: 500, width: 200, height: 100 };

function rgbaImage(): { width: number; height: number; kind: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(32 * 32 * 4).fill(200);
  return { width: 32, height: 32, kind: 3, data };
}

/** Una página con una imagen cuyo `objs` registra el orden de las llamadas. */
function pageWithImage(order: string[]): Record<string, unknown> {
  const page = createMockPage(0, undefined, [IMAGE]);
  const originalOps = page.getOperatorList as () => Promise<unknown>;
  return {
    ...page,
    getOperatorList: vi.fn(() => {
      order.push("getOperatorList");
      return originalOps();
    }),
    objs: {
      has: vi.fn(() => true),
      get: vi.fn(() => {
        order.push("objs.get");
        return rgbaImage();
      }),
    },
    commonObjs: { get: vi.fn() },
    cleanup: vi.fn(() => order.push("cleanup")),
  };
}

describe("PdfEngine — el Word limpio (ADR-243)", () => {
  let engine: PdfEngine;
  let ctx: EngineContext;

  beforeEach(() => {
    vi.clearAllMocks();
    engine = new PdfEngine();
    ctx = createEngineContext();
  });

  it("pages read with an offset carry the final index and origin (ADR-243)", async () => {
    vi.mocked(getDocument).mockReturnValue(mockGetDocumentResult(createMockPdfDocument(2)));
    await engine.init(ctx);
    const output = await engine.process(
      {
        ...createValidInput("doc-extra"),
        sourceFormat: "docx",
        pageIndexOffset: 3,
        pageOrigin: "unseen-text",
      },
      ctx,
    );
    expect(output.document.pages.map((p) => p.index)).toEqual([3, 4]);
    expect(output.document.pages.every((p) => p.origin === "unseen-text")).toBe(true);
    expect(output.document.pages.flatMap((p) => p.words.map((w) => w.pageIndex))).toEqual([
      3, 3, 4, 4,
    ]);
    const events = vi.mocked(ctx.bus.emit).mock.calls.map((call) => call[1]);
    expect(events.filter((e) => String(e) === "PAGE_PARSED")).toHaveLength(2);
    expect(events.map(String)).not.toContain("DOCUMENT_PARSED");
    expect(output.drawnImages).toBeUndefined();
  });

  it("an offset without an origin is rejected (ADR-243)", async () => {
    await engine.init(ctx);
    await expect(
      engine.process({ ...createValidInput("a"), pageIndexOffset: 1 }, ctx),
    ).rejects.toThrow(InvalidInputError);
    await expect(
      engine.process({ ...createValidInput("b"), pageOrigin: "unseen-text" }, ctx),
    ).rejects.toThrow(InvalidInputError);
  });

  it("a Word reports the images each page draws (ADR-243)", async () => {
    const order: string[] = [];
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument(1, () => pageWithImage(order))),
    );
    await engine.init(ctx);
    const output = await engine.process(
      { ...createValidInput("doc-img"), sourceFormat: "docx" },
      ctx,
    );
    expect(output.drawnImages).toHaveLength(1);
    const image = output.drawnImages?.[0];
    expect(image?.pageIndex).toBe(0);
    expect(image?.thumbnail.byteLength).toBe(1024);
    expect(image?.thumbnail[0]).toBe(200);
    expect(image?.bbox.width).toBeCloseTo(200);
    expect(image?.transform).toHaveLength(6);
  });

  it("drawn images are read before the page cleanup (ADR-243, ADR-230)", async () => {
    const order: string[] = [];
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument(1, () => pageWithImage(order))),
    );
    await engine.init(ctx);
    await engine.process({ ...createValidInput("doc-order"), sourceFormat: "docx" }, ctx);
    expect(order).toEqual(["getOperatorList", "objs.get", "cleanup"]);
  });

  it("a non-Word source has no drawnImages (ADR-243)", async () => {
    for (const sourceFormat of ["pdf", "xlsx"] as const) {
      const order: string[] = [];
      vi.mocked(getDocument).mockReturnValue(
        mockGetDocumentResult(createMockPdfDocument(1, () => pageWithImage(order))),
      );
      const fresh = new PdfEngine();
      await fresh.init(ctx);
      const output = await fresh.process({ ...createValidInput("doc-pdf"), sourceFormat }, ctx);
      expect(output.drawnImages).toBeUndefined();
      expect(order).not.toContain("objs.get");
    }
  });
});
