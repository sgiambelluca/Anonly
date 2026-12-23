/** La segunda lectura de una hoja, de punta a punta (ADR-264, OCR_Engine.md §13 casos 53 a 58). */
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

import {
  createEncodedPageImage,
  createEngineContext,
  createTrackingOcrPool,
  createValidOcrPageInput,
  mockRecognizeData,
  mockTesseractWorker,
  setStubDecodedPixel,
  setStubDecodedPixelPainterSequence,
  type TrackingOcrPool,
} from "./fixtures/test-helpers.js";

type Angle = 0 | 90 | 180 | 270;
interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const WIDTH = 240;
const HEIGHT = 200;
const DPI = 100; // celdas de 8 px
const BODY: Rect = { x: 60, y: 90, width: 120, height: 10 };
const inside = (x: number, y: number, r: Rect): boolean =>
  x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
const inPixels = ({ x, y, width, height }: Rect): Rect => {
  const px = (points: number): number => Math.round((points * DPI) / 72);
  return { x: px(x), y: px(y), width: px(width), height: px(height) };
};

/** Pinta el cuerpo en negro, y lo demás con su gris, en las dos próximas decodificaciones. */
function paint(...inks: ReadonlyArray<Rect & { readonly shade: number }>): void {
  const painter: Parameters<typeof setStubDecodedPixelPainterSequence>[0][number] = (x, y) => {
    const ink = inside(x, y, BODY) ? { shade: 0 } : inks.find((r) => inside(x, y, r));
    const shade = ink?.shade ?? 255;
    return [shade, shade, shade, 255];
  };
  setStubDecodedPixelPainterSequence([painter, painter]);
}

/** Dónde está la tinta de lo que se mandó a leer: hace de Tesseract. */
async function inkOf(image: Blob) {
  const bytes = new Uint8Array(await image.arrayBuffer());
  const header = /^P5\n(\d+) (\d+)\n255\n/.exec(String.fromCharCode(...bytes.subarray(0, 30)));
  const width = Number(header?.[1]);
  const from = header?.[0].length ?? 0;
  const box = { x0: width, y0: Number(header?.[2]), x1: 0, y1: 0 };
  bytes.subarray(from).forEach((shade, i) => {
    if (shade === 255) return;
    const [x, y] = [i % width, Math.floor(i / width)];
    box.x0 = Math.min(box.x0, x);
    box.y0 = Math.min(box.y0, y);
    box.x1 = Math.max(box.x1, x + 1);
    box.y1 = Math.max(box.y1, y + 1);
  });
  return box;
}

const isSecond = (image: unknown): image is Blob => image instanceof Blob && image.type === "";

describe("segunda lectura (ADR-264)", () => {
  let ctx: EngineContext;
  let pool: TrackingOcrPool;
  let setParameters: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ctx = createEngineContext();
    pool = createTrackingOcrPool();
    setParameters = vi.fn(() => Promise.resolve({ jobId: "p", data: null }));
    setStubDecodedPixel([255, 255, 255, 255]);
  });

  /** `second` da la confianza de cada segunda lectura, en orden; `null` es que falla. */
  async function read(options: {
    readonly orientation?: Angle;
    readonly second?: ReadonlyArray<number | null>;
    readonly body?: ReadonlyArray<{ readonly confidence: number; readonly box: Rect }>;
    readonly inkRatio?: number;
    readonly signal?: AbortController;
  }) {
    const { orientation = 0, second = [], inkRatio = 1, signal } = options;
    const body = options.body ?? [{ confidence: 95, box: BODY }];
    let seconds = 0;
    const recognize = vi.fn(async (image: unknown) => {
      if (!isSecond(image)) {
        const words = body.map(({ confidence, box: { x, y, width, height } }) => ({
          text: "cuerpo",
          confidence,
          bbox: { x0: x, y0: y, x1: x + width, y1: y + height },
        }));
        return { jobId: "j", data: mockRecognizeData(words, 95) };
      }
      signal?.abort();
      const confidence = second[seconds++] ?? 0;
      if (confidence === null) throw new Error("la segunda lectura falló");
      const bbox = await inkOf(image);
      return {
        jobId: "j",
        data: mockRecognizeData([{ text: `nueva${seconds}`, confidence, bbox }], 95),
      };
    });
    vi.mocked(createWorker).mockResolvedValue(
      mockTesseractWorker(mockRecognizeData([]), { recognize, setParameters }),
    );
    const engine = new OcrEngine(pool, {
      dispatch: () => Promise.resolve({ orientation, inkRatio, osdHadVerdict: true }),
      releaseIdleWorkers: () => false,
    } as ConstructorParameters<typeof OcrEngine>[1]);
    const context = signal === undefined ? ctx : { ...ctx, abortSignal: signal.signal };
    await engine.init(context);
    try {
      const output = await engine.processPage(
        createValidOcrPageInput("doc-264", 0, {
          dpi: DPI,
          image: createEncodedPageImage(WIDTH, HEIGHT),
        }),
        context,
      );
      return { output, seconds: () => seconds };
    } finally {
      await engine.dispose();
    }
  }

  const thresholds = (): unknown[] =>
    setParameters.mock.calls.flatMap(([parameters]) => {
      const { thresholding_method: method } = parameters as { thresholding_method?: string };
      return method === undefined ? [] : [method];
    });

  it("a faint line is read by zones and lands in its place", async () => {
    const faint = { x: 60, y: 160, width: 96, height: 8, shade: 215 };
    paint(faint);
    const { output } = await read({ second: [92] });
    expect(output.words.map((word) => word.text)).toEqual(["cuerpo", "nueva1"]);
    const { shade: _shade, ...place } = faint;
    expect(inPixels(output.words[1]?.bbox as Rect)).toEqual(place);
    expect(output.words[1]?.bbox.rotation).toBeUndefined();
    expect(thresholds()).toEqual(["1"]);
    // La confianza de la hoja sigue siendo la de la pasada principal.
    expect(output.confidence).toBeCloseTo(0.95);
  });

  it.each([0, 90, 180, 270] as const)(
    "sideways ink on a page turned %s is read around its ink and lands in its place",
    async (orientation) => {
      // De costado respecto de la hoja ya derecha.
      const turned = orientation === 90 || orientation === 270;
      const stamp = turned
        ? { x: 80, y: 20, width: 60, height: 10, shade: 60 }
        : { x: 20, y: 30, width: 10, height: 60, shade: 60 };
      paint(stamp);
      // El cuerpo cae donde se pintó, en la hoja enderezada.
      const { x, y, width, height } = BODY;
      const upright: Record<Angle, Rect> = {
        0: BODY,
        90: { x: HEIGHT - y - height, y: x, width: height, height: width },
        180: { x: WIDTH - x - width, y: HEIGHT - y - height, width, height },
        270: { x: y, y: WIDTH - x - width, width: height, height: width },
      };
      const body = [{ confidence: 95, box: upright[orientation] }];
      const { output } = await read({ orientation, body, second: [85, 93] });
      // Se lee a 90 y a 270, y de las dos queda la más segura.
      expect(output.words.map((word) => word.text)).toEqual(["cuerpo", "nueva2"]);
      const { shade: _shade, ...place } = stamp;
      expect(inPixels(output.words[1]?.bbox as Rect)).toEqual(place);
      const rotation = (270 + orientation) % 360;
      expect(output.words[1]?.bbox.rotation).toBe(rotation === 0 ? undefined : rotation);
    },
  );

  it("a page whose ink is all read pays no second recognition", async () => {
    paint();
    const { output, seconds } = await read({});
    expect(seconds()).toBe(0);
    expect(output.words).toHaveLength(1);
    expect(thresholds()).toEqual([]);
  });

  it("a page without ink pays no second reading", async () => {
    await read({ inkRatio: 0 });
    expect(pool.leftovers).toHaveLength(0);
  });

  it("a word under the floor is dropped, and a sure one replaces the doubtful word below it", async () => {
    const faint = { x: 60, y: 160, width: 96, height: 8, shade: 215 };
    const doubtful = { confidence: 40, box: { x: 70, y: 158, width: 30, height: 12 } };
    const body = [{ confidence: 95, box: BODY }, doubtful];
    paint(faint);
    const low = await read({ body, second: [79] });
    expect(low.output.words.map((word) => word.confidence)).toEqual([0.95, 0.4]);
    paint(faint);
    const high = await read({ body, second: [80] });
    expect(high.output.words.map((word) => word.confidence)).toEqual([0.95, 0.8]);
  });

  it("sideways words keep the lower floor of ADR-121", async () => {
    const stamp = { x: 20, y: 30, width: 10, height: 60, shade: 60 };
    paint(stamp);
    const { output } = await read({ second: [59, 60] });
    expect(output.words.map((word) => word.text)).toEqual(["cuerpo", "nueva2"]);
    paint(stamp);
    const low = await read({ second: [59, 59] });
    expect(low.output.words).toHaveLength(1);
  });

  it("a second reading that fails keeps what was read", async () => {
    paint({ x: 60, y: 160, width: 96, height: 8, shade: 215 });
    const failed = await read({ second: [null] });
    expect(failed.output.words.map((word) => word.text)).toEqual(["cuerpo"]);

    const original = globalThis.createImageBitmap;
    globalThis.createImageBitmap = (() =>
      Promise.reject(new Error("sin decodificar"))) as typeof createImageBitmap;
    try {
      const { output } = await read({});
      expect(output.words.map((word) => word.text)).toEqual(["cuerpo"]);
    } finally {
      globalThis.createImageBitmap = original;
    }
  });

  it("the second reading runs once, at the angle that won, with the words of that reading", async () => {
    paint();
    // Con el ángulo del OSD en 90 se compara contra 0 (ADR-190 §2).
    const { output } = await read({ orientation: 90 });
    expect(pool.calls).toHaveLength(2);
    expect(pool.leftovers).toHaveLength(1);
    const payload = pool.leftovers[0]?.payload as OcrPagePayload;
    expect(payload.orientation).toBe(90);
    expect(payload.known).toHaveLength(1);
    expect(payload.upscale).toBeUndefined();
    expect(output.words).toHaveLength(1);
  });

  it("the next page goes back to a single cut", async () => {
    paint({ x: 60, y: 160, width: 96, height: 8, shade: 215 });
    const recognize = vi.fn(async (image: unknown) => {
      const bbox = isSecond(image)
        ? await inkOf(image)
        : { x0: BODY.x, y0: BODY.y, x1: BODY.x + BODY.width, y1: BODY.y + BODY.height };
      return { jobId: "j", data: mockRecognizeData([{ text: "x", confidence: 95, bbox }], 95) };
    });
    vi.mocked(createWorker).mockResolvedValue(
      mockTesseractWorker(mockRecognizeData([]), { recognize, setParameters }),
    );
    const engine = new OcrEngine(pool, {
      dispatch: () => Promise.resolve({ orientation: 0, inkRatio: 1, osdHadVerdict: true }),
      releaseIdleWorkers: () => false,
    } as ConstructorParameters<typeof OcrEngine>[1]);
    await engine.init(ctx);
    for (const pageIndex of [0, 1]) {
      const image = createEncodedPageImage(WIDTH, HEIGHT);
      await engine.processPage(
        createValidOcrPageInput("doc-264", pageIndex, { dpi: DPI, image }),
        ctx,
      );
    }
    await engine.dispose();
    expect(thresholds()).toEqual(["1", "0", "1"]);
  });

  it("cancelling during the second reading cancels the page", async () => {
    paint({ x: 60, y: 160, width: 96, height: 8, shade: 215 });
    const emit = vi.spyOn(ctx.bus, "emit");
    await expect(read({ signal: new AbortController() })).rejects.toBeInstanceOf(CancelledError);
    expect(emit.mock.calls.map(([, event]) => event)).not.toContain(EngineEvents.OCR_PAGE_FINISHED);
  });
});
