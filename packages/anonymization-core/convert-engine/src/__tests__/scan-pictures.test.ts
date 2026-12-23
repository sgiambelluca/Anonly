/** Lo que no es texto en una hoja escaneada (`core/Convert_Engine.md` §6.10). `decode-native.ts` está mockeado (§14). */

import type { BoundingBox, LayoutPage, Word } from "@anonly/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cropNative, decodeNative, type DecodedPixels } from "../decode-native.js";
import { findScanPictures, withScanPictures } from "../scan-pictures.js";

vi.mock("../decode-native.js", () => ({ decodeNative: vi.fn(), cropNative: vi.fn() }));

const PAGE = { width: 300, height: 400 };
const SCALE = 2;
const SHEET: BoundingBox = { x: 0, y: 0, ...PAGE };
const PNG = { bytes: new ArrayBuffer(4), format: "png", widthPx: 1, heightPx: 1 } as const;

const box = (x: number, y: number, width: number, height: number): BoundingBox => ({
  x,
  y,
  width,
  height,
});

/** Una hoja apenas gris con manchas de tinta, dadas en puntos. */
function sheet(
  blots: ReadonlyArray<BoundingBox>,
  ink: readonly [number, number, number] = [20, 20, 20],
): DecodedPixels {
  const width = PAGE.width * SCALE;
  const height = PAGE.height * SCALE;
  const rgba = new Uint8ClampedArray(width * height * 4).fill(240);
  for (const b of blots) {
    for (let y = b.y * SCALE; y < (b.y + b.height) * SCALE; y += 1) {
      for (let x = b.x * SCALE; x < (b.x + b.width) * SCALE; x += 1) {
        rgba.set(ink, (y * width + x) * 4);
      }
    }
  }
  return { width, height, rgba };
}

const word = (text: string, bbox: BoundingBox, confidence = 0.95): Word => ({
  text,
  bbox,
  pageIndex: 0,
  confidence,
  source: "ocr",
});

const LINE = [
  word("Informe", box(40, 100, 40, 9)),
  word("de", box(84, 100, 10, 9), 0.4),
  word("gastos", box(98, 100, 30, 9)),
];
const lineInk = LINE.map((w) => w.bbox);

describe("Convert Engine — scan-pictures (§6.10)", () => {
  beforeEach(() => {
    vi.mocked(decodeNative).mockReset();
    vi.mocked(cropNative).mockReset();
  });

  it("the seal and the signature of a scan go to the Word as images", async () => {
    const seal = box(40, 30, 30, 34);
    // Una firma celeste, en trazos sueltos que quedan cerca.
    const signature = [box(180, 300, 60, 3), box(200, 305, 4, 20), box(207, 305, 4, 24)];
    const words = [
      ...LINE,
      word("AE", box(44, 40, 20, 14), 0.3),
      word("N", box(50, 32, 6, 9), 0.9),
    ];
    const found = findScanPictures(
      sheet([seal, ...lineInk, ...signature], [90, 130, 230]),
      SHEET,
      PAGE,
      words,
    );
    expect(found.areas).toEqual([seal, box(180, 300, 60, 29)]);
    expect(found.words.map((w) => w.text)).toEqual(["Informe", "de", "gastos"]);

    vi.mocked(decodeNative).mockResolvedValue(sheet([seal, ...lineInk]));
    vi.mocked(cropNative).mockResolvedValue(PNG);
    const page: LayoutPage = {
      layout: {
        pageIndex: 0,
        ...PAGE,
        runs: [],
        rules: [],
        fills: [],
        images: [{ bbox: SHEET, image: PNG }],
        drawings: [],
        links: [],
        needsOcr: true,
      },
      drawingImages: [],
      ocrWords: words,
    };
    const complete = await withScanPictures(page);
    expect(complete.layout.images.map((i) => i.bbox)).toEqual([SHEET, seal]);
    expect(complete.ocrWords).toHaveLength(3);
    const [, area, covered] = vi.mocked(cropNative).mock.calls[0] ?? [];
    expect(area).toEqual(box(80, 60, 60, 68)); // en píxeles
    expect(covered).toHaveLength(3); // las palabras leídas no salen en el recorte

    vi.mocked(decodeNative).mockRejectedValue(new Error("no se pudo"));
    expect(await withScanPictures(page)).toBe(page);
    const { ocrWords: _none, ...digital } = page;
    expect(await withScanPictures(digital)).toBe(digital);
  });

  it("frames, scanner shadows and unread lines are not pictures", () => {
    const cells = Array.from({ length: 9 }, (_, i) =>
      word("celda", box(60 + (i % 3) * 60, 160 + Math.floor(i / 3) * 30, 25, 9)),
    );
    const frame = [150, 180, 210, 240].flatMap((y) => [box(50, y, 180, 1)]);
    const sides = [50, 110, 170, 229].map((x) => box(x, 150, 1, 91));
    const shadow = box(0, 0, 18, 400);
    const unread = box(40, 320, 120, 9);
    const dirt = box(250, 300, 2, 2);
    const ink = [...lineInk, ...cells.map((c) => c.bbox), ...frame, ...sides, shadow, unread, dirt];
    const lost = word("ilegible", unread, 0.2);
    const found = findScanPictures(sheet(ink), SHEET, PAGE, [...LINE, ...cells, lost]);
    expect(found.areas).toEqual([]);
    expect(found.words).toContain(lost);
    // Una foto que ocupa casi toda la hoja sigue siendo la foto de la hoja.
    expect(findScanPictures(sheet([box(5, 5, 290, 390)]), SHEET, PAGE, []).areas).toEqual([]);
  });
});
