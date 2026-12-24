/** Una foto no se gira al convertir (ADR-268, OCR_Engine.md §13 caso 62). */
import type { OcrOrientationResult, OcrPagePayload } from "@anonly/shared";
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

const PHOTO: OcrOrientationResult = {
  orientation: 0,
  inkRatio: 0.9,
  osdHadVerdict: false,
  darkRatio: 0.26,
};

describe("una foto no se gira al convertir (ADR-268)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setStubDecodedPixel([255, 255, 255, 255]);
  });

  /** Lee una hoja con manchas y `clear` palabras de verdad. Devuelve los ángulos leídos. */
  async function read(
    look: OcrOrientationResult,
    request: Partial<OcrPageRequest>,
    clear = 2,
    noise = 12,
  ) {
    const words = Array.from({ length: clear + noise }, (_, i) => ({
      text: i < clear ? "tres" : "ab",
      confidence: i < clear ? 80 : 65,
      bbox: { x0: 0, y0: i, x1: 4, y1: i + 1 },
    }));
    vi.mocked(createWorker).mockResolvedValue(mockTesseractWorker(mockRecognizeData(words, 40)));
    const pool = createTrackingOcrPool();
    const engine = new OcrEngine(pool, {
      dispatch: () => Promise.resolve(look),
      releaseIdleWorkers: () => false,
    } as ConstructorParameters<typeof OcrEngine>[1]);
    const ctx = createEngineContext();
    await engine.init(ctx);
    try {
      const base = { documentId: "doc-268", pageIndex: 0, dpi: 72, languages: ["spa", "eng"] };
      const [output] = await engine.processSession(
        [{ ...base, estimatedBytes: 0, ...request }],
        () => Promise.resolve(createEncodedPageImage(240, 200)),
        ctx,
      );
      const angles = pool.calls.map(({ payload }) => (payload as OcrPagePayload).orientation);
      return { angles, second: pool.leftovers.length, words: output?.words.length };
    } finally {
      await engine.dispose();
    }
  }

  it("a photo is not tried at other angles when asked", async () => {
    expect(await read(PHOTO, { skipPhotoTurns: true })).toEqual({
      angles: [0],
      second: 1,
      words: 14,
    });
    // Tampoco con recortes, cuando está cargada de manchas.
    expect((await read(PHOTO, { skipPhotoTurns: true }, 0, 120)).angles).toEqual([0]);
  });

  it("a photo is tried at every angle unless asked", async () => {
    expect((await read(PHOTO, {})).angles).toEqual([0, 90, 180, 270]);
    expect((await read(PHOTO, { skipPhotoTurns: false })).angles).toEqual([0, 90, 180, 270]);
  });

  it("anything short of a photo is still tried at other angles", async () => {
    const asked = { skipPhotoTurns: true };
    const all = [0, 90, 180, 270];
    expect((await read(PHOTO, asked, 3)).angles).toEqual(all);
    expect((await read({ ...PHOTO, darkRatio: 0.25 }, asked)).angles).toEqual(all);
    const { darkRatio: _unmeasured, ...unmeasured } = PHOTO;
    expect((await read(unmeasured, asked)).angles).toEqual(all);
    // Con veredicto de 180°, se compara con 0° como siempre.
    const turned = { ...PHOTO, orientation: 180, osdHadVerdict: true } as const;
    expect((await read(turned, asked)).angles).toEqual([180, 0]);
    // Una región sigue su propia cadena, con o sin la opción.
    const region = { region: { x: 0, y: 0, width: 10, height: 10 } };
    expect((await read(PHOTO, { ...asked, ...region }, 0, 0)).angles).toEqual(
      (await read(PHOTO, region, 0, 0)).angles,
    );
  });
});
