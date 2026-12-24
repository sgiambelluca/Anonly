/** Lo que no es texto en una hoja escaneada (`core/Convert_Engine.md` §6.10). `decode-native.ts` está mockeado (§14). */

import type { BoundingBox, LayoutPage, Word } from "@anonly/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import { cropNative, decodeNative, lightenNative, type DecodedPixels } from "../decode-native.js";
import { findScanPictures, withLightDrawings, withScanPictures } from "../scan-pictures.js";
import { findScanRules } from "../scan-rules.js";

import { createConvertContext } from "./fixtures/test-helpers.js";

vi.mock("../decode-native.js", async (original) => ({
  ...(await original<object>()),
  decodeNative: vi.fn(),
  cropNative: vi.fn(),
}));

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
    const complete = await withScanPictures(page, { images: true });
    expect(complete.layout.images.map((i) => i.bbox)).toEqual([SHEET, seal]);
    expect(complete.ocrWords).toHaveLength(3);
    const [, area, covered] = vi.mocked(cropNative).mock.calls[0] ?? [];
    expect(area).toEqual(box(80, 60, 60, 68)); // en píxeles
    expect(covered).toHaveLength(3); // las palabras leídas no salen en el recorte

    vi.mocked(decodeNative).mockRejectedValue(new Error("no se pudo"));
    expect(await withScanPictures(page, { images: true })).toBe(page);
    const { ocrWords: _none, ...digital } = page;
    expect(await withScanPictures(digital, { images: true })).toBe(digital);
  });

  it("a format without images keeps every word that was read", async () => {
    // Un número grande y aislado: es una zona, y sin imagen nada lo mostraría.
    const number = word("25", box(140, 30, 22, 15), 0.97);
    const words = [...LINE, number];
    vi.mocked(decodeNative).mockResolvedValue(sheet(words.map((w) => w.bbox)));
    vi.mocked(cropNative).mockResolvedValue(PNG);
    const drawn = await withScanPictures(scanned(words), { images: true });
    expect(drawn.ocrWords).not.toContain(number);
    expect((await withScanPictures(scanned(words), { images: false })).ocrWords).toEqual(words);

    const engine = new ConvertEngine();
    const ctx = createConvertContext();
    await engine.init(ctx);
    const { bytes } = await engine.layoutToFile(
      { documentId: "f", pages: [scanned(words)], target: { format: "txt" } },
      ctx,
    );
    expect(new TextDecoder().decode(bytes)).toContain("25");
    await engine.dispose();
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

  const scanned = (words: ReadonlyArray<Word>): LayoutPage => ({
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
  });

  it("the lines of a scanned table are its rules", async () => {
    // Tres renglones y dos columnas; la segunda columna no llega arriba.
    const table = [
      ...[150, 170, 190, 210].map((y) => box(50, y, 200, 1)),
      ...[50, 249].map((x) => box(x, 150, 1, 61)),
      box(150, 170, 1, 41),
    ];
    const pixels = sheet([...table, ...lineInk]);
    const rules = findScanRules(pixels, SHEET, LINE);
    const across = rules.filter((r) => r.y1 === r.y2);
    const down = rules.filter((r) => r.x1 === r.x2);
    expect(across.map((r) => Math.round(r.y1))).toEqual([150, 170, 190, 210]);
    expect(down.map((r) => Math.round(r.x1)).sort((a, b) => a - b)).toEqual([50, 150, 249]);

    // También van a Excel y a texto, sin recortar imágenes.
    vi.mocked(decodeNative).mockResolvedValue(pixels);
    const complete = await withScanPictures(scanned(LINE), { images: false });
    expect(complete.layout.rules).toHaveLength(7);
    expect(cropNative).not.toHaveBeenCalled();
  });

  it("the strokes of the letters are not rules", () => {
    const text = word("lllll", box(60, 200, 60, 12));
    const strokes = [box(60, 206, 60, 1), box(80, 200, 1, 12)];
    const underline = box(60, 214, 60, 1);
    const rules = findScanRules(sheet([...strokes, underline]), SHEET, [text]);
    expect(rules).toHaveLength(1);
    expect(Math.round(rules[0]?.y1 ?? 0)).toBe(214);
  });

  it("a page that is a photo stays a photo", async () => {
    vi.mocked(decodeNative).mockResolvedValue(sheet([box(20, 20, 260, 300)]));
    const read = [word("im", box(40, 60, 20, 9), 0.4), word("casa", box(90, 60, 20, 9), 0.9)];
    const complete = await withScanPictures(scanned(read), { images: true });
    expect(complete.ocrWords).toBeUndefined();
    expect(complete.layout.images).toHaveLength(1);
  });

  it("layoutToFile reports the pages it could not read", async () => {
    vi.mocked(decodeNative).mockResolvedValue(sheet(lineInk));
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const { ocrWords: _words, ...lost } = scanned(LINE);
    const poor = scanned(LINE.map((w) => ({ ...w, confidence: 0.7 })));
    const at = (page: LayoutPage, pageIndex: number): LayoutPage => ({
      ...page,
      layout: { ...page.layout, pageIndex },
    });
    const pages = [at(scanned(LINE), 0), at({ ...lost, unread: true }, 1), at(poor, 2)];
    const write = (format: "docx" | "txt") =>
      engine.layoutToFile({ documentId: "f", pages, target: { format } }, ctx);
    expect(await write("docx")).toMatchObject({ imagePages: [1, 2], unreadPages: [] });
    // La que se leyó mal va igual al texto: ahí no hay foto que la reemplace.
    expect(await write("txt")).toMatchObject({ imagePages: [], unreadPages: [1] });
    await engine.dispose();
  });

  it("a page the OCR read poorly stays an image in Word", async () => {
    const frame = Array.from({ length: 30 }, (_, i) => box(30, 100 + i * 9, 240, 1));
    const sides = Array.from({ length: 25 }, (_, i) => box(30 + i * 10, 100, 1, 262));
    const read = (confidence: number) => LINE.map((w) => ({ ...w, confidence }));
    vi.mocked(decodeNative).mockResolvedValue(sheet(lineInk));
    const blurry = await withScanPictures(scanned(read(0.7)), { images: true });
    expect(blurry).toMatchObject({ unread: true });
    expect(blurry.ocrWords).toBeUndefined();
    expect(blurry.layout.images).toHaveLength(1);
    // Una carta con la misma lectura que la planilla de abajo sí se rearma.
    const letter = await withScanPictures(scanned(read(0.85)), { images: true });
    expect(letter.ocrWords).toBeDefined();

    vi.mocked(decodeNative).mockResolvedValue(sheet([...lineInk, ...frame, ...sides]));
    const poor = read(0.85);
    const complete = await withScanPictures(scanned(poor), { images: true });
    expect(complete.ocrWords).toBeUndefined();
    expect(complete.layout.images).toHaveLength(1);
    // Al Excel y al texto les sirve lo que se leyó.
    expect((await withScanPictures(scanned(poor), { images: false })).ocrWords).toBeDefined();
    // Con una lectura buena se arma la tabla.
    expect((await withScanPictures(scanned(read(0.95)), { images: true })).ocrWords).toBeDefined();
  });

  it("a drawing with a photo is written as JPEG", async () => {
    const encoded = vi.fn((size: number) => new Blob([new Uint8Array(size)]));
    const drawImage = vi.fn();
    let jpegSize = 40_000;
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: vi.fn() }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => ({ drawImage });
        convertToBlob = async () => encoded(jpegSize);
      },
    );
    try {
      const heavy = { ...PNG, bytes: new ArrayBuffer(400_000) };
      const light = { ...PNG, bytes: new ArrayBuffer(1000) };
      const scan = { ...PNG, bytes: new ArrayBuffer(500_000) };
      const base = scanned(LINE);
      const page: LayoutPage = {
        ...base,
        layout: { ...base.layout, images: [], drawings: [SHEET, box(0, 0, 9, 9), box(9, 0, 9, 9)] },
        drawingImages: [scan, heavy, light],
      };
      const drawn = (await withLightDrawings(page)).drawingImages;
      // La foto de la hoja leída no va al Word: no se toca.
      expect(drawn.map((image) => image.format)).toEqual(["png", "jpeg", "png"]);
      expect(drawn[1]?.bytes.byteLength).toBe(40_000);

      // Un plano pesa casi lo mismo en JPEG, y sale peor: queda en PNG.
      jpegSize = 300_000;
      expect(await lightenNative(heavy)).toBe(heavy);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a shaded cell is a fill and specks are dropped", () => {
    const frame = [150, 170, 190].map((y) => box(50, y, 200, 1));
    const sides = [50, 150, 249].map((x) => box(x, 150, 1, 41));
    const shade = box(52, 152, 97, 17);
    const pixels = sheet([...lineInk, ...frame, ...sides, shade], [150, 150, 150]);
    const speck = word("“>", box(260, 300, 6, 6), 0.3);
    const bar = word("|", box(149, 172, 3, 14), 0.9);
    const rules = findScanRules(pixels, SHEET, LINE);
    const found = findScanPictures(pixels, SHEET, PAGE, [...LINE, speck, bar], rules);
    expect(found.areas).toEqual([]);
    expect(found.fills.map((f) => f.color)).toEqual(["#969696"]);
    expect(found.words).toEqual(LINE);
  });
});
