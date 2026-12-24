/** El tanteo de una hoja cargada (ADR-265, OCR_Engine.md §13 casos 59 a 61). */
import {
  CancelledError,
  EngineEvents,
  type EngineContext,
  type OcrPagePayload,
} from "@anonly/shared";
import { createWorker } from "tesseract.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(),
  OEM: { TESSERACT_ONLY: 0 },
  PSM: { SPARSE_TEXT: "11" },
}));

import { OcrEngine } from "../ocr.engine.js";
import { kernelDispose, kernelRecognize } from "../worker/kernel.js";

import {
  createEncodedPageImage,
  createEngineContext,
  createTrackingOcrPool,
  createValidOcrPageInput,
  inkOf,
  mockRecognizeData,
  mockTesseractWorker,
  setStubDecodedPixel,
  setStubDecodedPixelPainterSequence,
  type TrackingOcrPool,
} from "./fixtures/test-helpers.js";

interface Reading {
  readonly count: number;
  /** De 0 a 100, la de la hoja. */
  readonly page: number;
  /** De 0 a 100, la de cada palabra; por defecto, la de la hoja. */
  readonly word?: number;
  readonly text?: string;
}

const NOISE: Reading = { count: 100, page: 40, word: 65, text: "ab" };

describe("tanteo de una hoja cargada (ADR-265)", () => {
  let ctx: EngineContext;
  let pool: TrackingOcrPool;

  beforeEach(() => {
    vi.clearAllMocks();
    ctx = createEngineContext();
    pool = createTrackingOcrPool();
    setStubDecodedPixel([255, 255, 255, 255]);
  });

  /** Lo que da cada lectura, en orden; `null` es que falla. */
  async function read(
    readings: ReadonlyArray<Reading | null>,
    options: { readonly verdict?: boolean; readonly abortAt?: number } = {},
  ) {
    const { verdict = false, abortAt } = options;
    const controller = new AbortController();
    let calls = 0;
    const recognize = vi.fn(() => {
      const reading = readings[calls++];
      if (calls === abortAt) controller.abort();
      if (reading === null) return Promise.reject(new Error("no se pudo leer"));
      const { count, page, word = page, text = "palabra" } = reading ?? { count: 0, page: 0 };
      const words = Array.from({ length: count }, (_, i) => ({
        text,
        confidence: word,
        bbox: { x0: 0, y0: i, x1: 4, y1: i + 1 },
      }));
      return Promise.resolve({ jobId: "j", data: mockRecognizeData(words, page) });
    });
    vi.mocked(createWorker).mockResolvedValue(
      mockTesseractWorker(mockRecognizeData([]), { recognize }),
    );
    const engine = new OcrEngine(pool, {
      dispatch: () => Promise.resolve({ orientation: 0, inkRatio: 0.05, osdHadVerdict: verdict }),
      releaseIdleWorkers: () => false,
    } as ConstructorParameters<typeof OcrEngine>[1]);
    const context = { ...ctx, abortSignal: controller.signal };
    await engine.init(context);
    try {
      const output = await engine.processPage(
        createValidOcrPageInput("doc-265", 0, {
          dpi: 72,
          image: createEncodedPageImage(240, 200),
        }),
        context,
      );
      return { output, steps: steps() };
    } finally {
      await engine.dispose();
    }
  }

  /** «90r» es un recorte a 90° y «90» la hoja entera. */
  const steps = (): string[] =>
    pool.calls.map(({ payload }) => {
      const { orientation, sample } = payload as OcrPagePayload;
      return `${orientation}${sample === true ? "r" : ""}`;
    });

  it("a dense page reads whole only the angle that wins on a sample", async () => {
    const { output, steps: done } = await read([
      NOISE,
      { count: 10, page: 40 },
      { count: 5, page: 70 },
      { count: 9, page: 60 },
      { count: 120, page: 90 },
    ]);
    // 180 y 270 le ganan a la hoja; 270 trae más palabras fiables.
    expect(done).toEqual(["0", "90r", "180r", "270r", "270"]);
    expect(output.words).toHaveLength(120);
    expect(output.words[0]?.bbox.rotation).toBe(270);
  });

  it("keeps the first reading when no sample beats it", async () => {
    const { output, steps: done } = await read([
      NOISE,
      { count: 30, page: 44, word: 90 },
      { count: 4, page: 95 },
      null,
    ]);
    expect(done).toEqual(["0", "90r", "180r", "270r"]);
    expect(output.words).toHaveLength(NOISE.count);
    expect(output.words.every(({ bbox }) => bbox.rotation === undefined)).toBe(true);
  });

  it("a page below the dense threshold still reads every angle whole", async () => {
    const { steps: done } = await read([{ ...NOISE, count: 99 }, NOISE, NOISE, NOISE]);
    expect(done).toEqual(["0", "90", "180", "270"]);
  });

  it("a page with whole lines of real text is sure even with low page confidence", async () => {
    const real = { page: 50, word: 80, text: "tres" };
    expect((await read([{ ...real, count: 10 }])).steps).toEqual(["0"]);
  });

  it("a few real words among noise, or short ones, do not make a reading sure", async () => {
    const real = { page: 50, word: 80 };
    expect((await read([{ ...real, count: 9 }])).steps).toHaveLength(4);
    pool = createTrackingOcrPool();
    expect((await read([{ ...real, count: 40, text: "a1" }])).steps).toHaveLength(4);
  });

  it.each([0, 90, 180, 270] as const)(
    "a sample keeps its words in the place of the page, at %s",
    async (orientation) => {
      const ink = { x: 130, y: 100, width: 28, height: 20 };
      setStubDecodedPixelPainterSequence([
        (x, y) => {
          const inside =
            x >= ink.x && x < ink.x + ink.width && y >= ink.y && y < ink.y + ink.height;
          const shade = inside && x % 4 < 2 ? 0 : inside ? 100 : 255;
          return [shade, shade, shade, 255];
        },
      ]);
      const sizes: { x: number; y: number }[] = [];
      const recognize = vi.fn(async (image: Blob) => {
        const bbox = await inkOf(image);
        sizes.push({ x: bbox.x1 - bbox.x0, y: bbox.y1 - bbox.y0 });
        const words = [{ text: "palabra", confidence: 90, bbox }];
        return { jobId: "j", data: mockRecognizeData(words, 80) };
      });
      vi.mocked(createWorker).mockResolvedValue(
        mockTesseractWorker(mockRecognizeData([]), { recognize }),
      );
      const payload: OcrPagePayload = {
        documentId: "doc-265",
        pageIndex: 0,
        image: createEncodedPageImage(240, 200),
        dpi: 72,
        languages: ["spa"],
        orientation,
        sample: true,
      };
      const signal = new AbortController().signal;
      const result = await kernelRecognize(payload, { timeoutMs: 1000, abortSignal: signal });
      await kernelDispose();
      const turned = orientation === 90 || orientation === 270;
      expect(sizes).toEqual([turned ? { x: 20, y: 28 } : { x: 28, y: 20 }]);
      expect(result.confidence).toBeCloseTo(0.8);
      expect(result.words[0]?.bbox).toEqual(
        orientation === 0 ? ink : { ...ink, rotation: orientation },
      );
    },
  );

  it("cancelling during a sample cancels the page", async () => {
    const emit = vi.spyOn(ctx.bus, "emit");
    await expect(read([NOISE, NOISE], { abortAt: 2 })).rejects.toBeInstanceOf(CancelledError);
    expect(emit.mock.calls.map(([, event]) => event)).not.toContain(EngineEvents.OCR_PAGE_FINISHED);
  });
});
