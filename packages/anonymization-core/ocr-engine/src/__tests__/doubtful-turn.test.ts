/** Un «al revés» dudoso se lee primero derecho (ADR-269, OCR_Engine.md §13 caso 63). */
import type { OcrOrientation, OcrOrientationResult, OcrPagePayload } from "@anonly/shared";
import { createWorker } from "tesseract.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(),
  OEM: { TESSERACT_ONLY: 0 },
  PSM: { SPARSE_TEXT: "11" },
}));

import { OcrEngine } from "../ocr.engine.js";
import type { OcrPageRequest } from "../ocr.types.js";

import {
  createEncodedPageImage,
  createEngineContext,
  createTrackingOcrPool,
  mockRecognizeData,
  mockTesseractWorker,
  setStubDecodedPixel,
} from "./fixtures/test-helpers.js";

const DOUBTFUL: OcrOrientationResult = {
  orientation: 180,
  inkRatio: 0.1,
  osdHadVerdict: true,
  confidence: 2.9,
};

describe("un «al revés» dudoso se lee primero derecho (ADR-269)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setStubDecodedPixel([255, 255, 255, 255]);
  });

  /** Lee una hoja que da `clear` palabras claras en el ángulo `up`, y manchas en los demás. */
  async function read(
    verdict: OcrOrientationResult,
    up: OcrOrientation,
    {
      clear = 12,
      blots = 3,
      haze = 40,
      ...request
    }: Partial<OcrPageRequest> & {
      readonly clear?: number;
      readonly blots?: number;
      readonly haze?: number;
    } = {},
  ) {
    const pool = createTrackingOcrPool();
    const recognize = vi.fn(() => {
      const last = pool.calls.at(-1)?.payload as OcrPagePayload;
      const good = last.orientation === up;
      const words = Array.from({ length: good ? clear : blots }, (_, i) => ({
        text: good ? "palabra" : "ab",
        confidence: good ? 85 : 65,
        bbox: { x0: 0, y0: i, x1: 4, y1: i + 1 },
      }));
      return Promise.resolve({ jobId: "j", data: mockRecognizeData(words, good ? 85 : haze) });
    });
    vi.mocked(createWorker).mockResolvedValue(
      mockTesseractWorker(mockRecognizeData([]), { recognize }),
    );
    const engine = new OcrEngine(pool, {
      dispatch: () => Promise.resolve(verdict),
      releaseIdleWorkers: () => false,
    } as ConstructorParameters<typeof OcrEngine>[1]);
    const ctx = createEngineContext();
    await engine.init(ctx);
    try {
      const base = { documentId: "doc-269", pageIndex: 0, dpi: 72, languages: ["spa", "eng"] };
      const [output] = await engine.processSession(
        [{ ...base, estimatedBytes: 0, ...request }],
        () => Promise.resolve(createEncodedPageImage(240, 200)),
        ctx,
      );
      const angle = (call: { readonly payload: unknown }) =>
        (call.payload as OcrPagePayload).orientation;
      return {
        angles: pool.calls.map(angle),
        second: pool.leftovers.map(angle),
        words: output?.words.length,
      };
    } finally {
      await engine.dispose();
    }
  }

  it("a doubtful upside-down page is read upright first, and a sure reading ends there", async () => {
    expect(await read(DOUBTFUL, 0)).toEqual({ angles: [0], second: [0], words: 12 });
    // Derecha pero sin una lectura segura: se compara, y gana igual.
    expect(await read(DOUBTFUL, 0, { clear: 9 })).toEqual({
      angles: [0, 180],
      second: [0],
      words: 9,
    });
  });

  it("a doubtful upside-down page that is upside down still wins at 180", async () => {
    expect(await read(DOUBTFUL, 180)).toEqual({ angles: [0, 180], second: [180], words: 12 });
  });

  it("anything but a doubtful upside-down page is read first at the angle of the verdict", async () => {
    const { confidence: _unknown, ...unknown } = DOUBTFUL;
    expect((await read({ ...DOUBTFUL, confidence: 3 }, 0)).angles).toEqual([180, 0]);
    expect((await read(unknown, 0)).angles).toEqual([180, 0]);
    expect((await read({ ...DOUBTFUL, orientation: 90 }, 0)).angles).toEqual([90, 0]);
    const region = { x: 0, y: 0, width: 10, height: 10 };
    expect((await read(DOUBTFUL, 0, { region })).angles).toEqual([180, 0]);
    // Con poca tinta hay una sola lectura, y es la del detector.
    expect((await read({ ...DOUBTFUL, inkRatio: 0.001 }, 0)).angles).toEqual([180]);
  });

  it("a crowded page that reads badly at the angle of the verdict samples the others", async () => {
    // Caso 64: el OSD se equivoca de ángulo, y manchas de 65 parecen palabras fiables.
    const sideways: OcrOrientationResult = { orientation: 0, inkRatio: 0.1, osdHadVerdict: true };
    expect(await read(sideways, 180, { clear: 120, blots: 120 })).toEqual({
      angles: [0, 90, 180, 270, 180],
      second: [180],
      words: 120,
    });
    // Los ángulos que ya se leyeron no se tantean.
    const wrong = { ...sideways, orientation: 90 as const };
    expect((await read(wrong, 270, { clear: 120, blots: 120 })).angles).toEqual([
      90, 0, 180, 270, 270,
    ]);
    // Con 99 palabras, o con la hoja a medio leer, nada cambia.
    expect((await read(sideways, 180, { clear: 120, blots: 99 })).angles).toEqual([0]);
    expect((await read(sideways, 180, { blots: 120, haze: 50 })).angles).toEqual([0]);
    const region = { x: 0, y: 0, width: 10, height: 10 };
    expect((await read(sideways, 180, { blots: 120, region })).angles).toEqual([0]);
  });
});
