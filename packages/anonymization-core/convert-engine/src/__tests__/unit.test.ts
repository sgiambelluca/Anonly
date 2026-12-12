/**
 * Unit del Convert Engine (`core/Convert_Engine.md` §14): lectores de cabecera
 * (§6.1), tamaño de página (§10), cómo se guarda cada imagen (§10) y el TIFF
 * (§6.3).
 *
 * `decode-native.ts` está mockeado (§14); `utif2` envuelto para registrar sus
 * llamadas sin cambiar su comportamiento; `@cantoo/pdf-lib` real.
 */

import { type EngineContext } from "@anonly/shared";
import type * as UtifTypes from "utif2";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type * as decodeNativeModule from "../decode-native.js";
import {
  readAvifHeader,
  readBmpHeader,
  readGifHeader,
  readImageHeaders,
  readJpegHeader,
  readPngHeader,
  readTiffHeaders,
  readWebpHeader,
} from "../image-headers.js";
import { A4_LONG_SIDE_PT, computePageSize, orientedDpi, pageSizeFromHeader } from "../page-size.js";
import { applyOrientation, rgbaToRaster, type Raster } from "../pixels.js";

import {
  buildAvif,
  buildBmp,
  buildGif,
  buildJpeg,
  buildPng,
  buildTiff,
  buildWebp,
  solidPixels,
} from "./fixtures/image-fixtures.js";
import {
  containsBytes,
  createConvertContext,
  decoded,
  inspectPdf,
  nativeMock,
} from "./fixtures/test-helpers.js";
import { resetUtifLog, utifLog } from "./fixtures/utif-spy.js";

vi.mock("../decode-native.js", () => ({ decodeNative: vi.fn(), probeNative: vi.fn() }));
vi.mock("utif2", async (importOriginal) => {
  const { wrapUtif } = await import("./fixtures/utif-spy.js");
  return wrapUtif(await importOriginal<typeof UtifTypes>());
});

async function convert(
  ctx: EngineContext,
  buffer: ArrayBuffer,
  sourceFormat: Parameters<ConvertEngine["convertImage"]>[0]["sourceFormat"],
): ReturnType<ConvertEngine["convertImage"]> {
  const engine = new ConvertEngine();
  await engine.init(ctx);
  return engine.convertImage({ documentId: "doc-unit", buffer, sourceFormat }, ctx);
}

function rgbaFrom(pixels: ReadonlyArray<readonly [number, number, number, number]>): Uint8Array {
  const out = new Uint8Array(pixels.length * 4);
  pixels.forEach((pixel, i) => out.set(pixel, i * 4));
  return out;
}

describe("Convert Engine — lectores de cabecera (§6.1)", () => {
  it("reads width, height, resolution and orientation from each header", () => {
    // PNG: IHDR y pHYs (unidad metro).
    const png = readPngHeader(new Uint8Array(buildPng({ width: 640, height: 480, dpi: 300 })));
    expect(png).toMatchObject({ width: 640, height: 480 });
    expect(png?.dpiX).toBeCloseTo(300, 1);
    expect(png?.dpiY).toBeCloseTo(300, 1);
    expect(readPngHeader(new Uint8Array(buildPng({ width: 3, height: 2 })))?.dpiX).toBeUndefined();

    // JPEG: JFIF, y EXIF con orientación (la resolución EXIF gana sobre JFIF).
    const jfif = readJpegHeader(
      new Uint8Array(buildJpeg({ width: 100, height: 50, jfifDpi: 200 })),
    );
    expect(jfif).toEqual({ width: 100, height: 50, dpiX: 200, dpiY: 200 });
    const exif = readJpegHeader(
      new Uint8Array(
        buildJpeg({ width: 100, height: 50, jfifDpi: 200, exif: { orientation: 6, dpi: 300 } }),
      ),
    );
    expect(exif).toEqual({ width: 100, height: 50, dpiX: 300, dpiY: 300, orientation: 6 });
    // Un JPEG aritmético (SOF9) también da su tamaño: lo descarta la decodificación.
    expect(
      readJpegHeader(new Uint8Array(buildJpeg({ width: 70, height: 40, arithmetic: true }))),
    ).toEqual({ width: 70, height: 40 });

    // GIF: la pantalla lógica.
    expect(readGifHeader(new Uint8Array(buildGif({ width: 321, height: 123 })))).toEqual({
      width: 321,
      height: 123,
    });

    // BMP: encabezado DIB y píxeles por metro; la altura negativa es de arriba hacia abajo.
    const bmp = readBmpHeader(new Uint8Array(buildBmp({ width: 50, height: 40, dpi: 150 })));
    expect(bmp).toMatchObject({ width: 50, height: 40 });
    expect(bmp?.dpiX).toBeCloseTo(150, 0);
    expect(
      readBmpHeader(new Uint8Array(buildBmp({ width: 50, height: 40 })))?.dpiX,
    ).toBeUndefined();

    // WebP: VP8, VP8L y VP8X.
    for (const kind of ["VP8 ", "VP8L", "VP8X"] as const) {
      expect(readWebpHeader(new Uint8Array(buildWebp({ kind, width: 1234, height: 567 })))).toEqual(
        {
          width: 1234,
          height: 567,
        },
      );
    }

    // AVIF: la `ispe` de la imagen primaria, no la de otro ítem.
    expect(
      readAvifHeader(
        new Uint8Array(
          buildAvif({ primary: { width: 4000, height: 3000 }, other: { width: 64, height: 48 } }),
        ),
      ),
    ).toEqual({ width: 4000, height: 3000 });

    // TIFF: tamaño, resolución en pulgadas y en centímetros, y orientación.
    const tiff = readTiffHeaders(
      new Uint8Array(
        buildTiff([
          {
            width: 8,
            height: 6,
            samples: 1,
            pixels: solidPixels(8, 6, [0]),
            dpi: 300,
            orientation: 6,
          },
          {
            width: 4,
            height: 3,
            samples: 1,
            pixels: solidPixels(4, 3, [0]),
            dpi: 100,
            resolutionUnit: 3,
          },
        ]),
      ),
    );
    expect(tiff).toHaveLength(2);
    expect(tiff?.[0]).toMatchObject({
      width: 8,
      height: 6,
      dpiX: 300,
      dpiY: 300,
      orientation: 6,
      ifdIndex: 0,
    });
    expect(tiff?.[1]?.dpiX).toBeCloseTo(254, 5);
    expect(tiff?.[1]?.orientation).toBeUndefined();
  });

  it("returns null for an invalid, truncated or mismatched header", () => {
    const png = new Uint8Array(buildPng({ width: 10, height: 10 }));
    expect(readImageHeaders(png, "png")).not.toBeNull();
    expect(readImageHeaders(png, "jpeg")).toBeNull();
    expect(readImageHeaders(png, "gif")).toBeNull();
    expect(readImageHeaders(png, "bmp")).toBeNull();
    expect(readImageHeaders(png, "webp")).toBeNull();
    expect(readImageHeaders(png, "avif")).toBeNull();
    expect(readImageHeaders(png, "tiff")).toBeNull();
    // Truncadas: el `DataView` sale del buffer y el lector devuelve null.
    expect(readImageHeaders(png.slice(0, 20), "png")).toBeNull();
    expect(
      readImageHeaders(new Uint8Array(buildJpeg({ width: 5, height: 5 })).slice(0, 8), "jpeg"),
    ).toBeNull();
    // Un AVIF con otra marca (HEIC) no es un AVIF.
    expect(
      readImageHeaders(
        new Uint8Array(buildAvif({ primary: { width: 10, height: 10 }, brand: "heic" })),
        "avif",
      ),
    ).toBeNull();
    // Dimensiones en cero.
    expect(readImageHeaders(new Uint8Array(buildGif({ width: 0, height: 5 })), "gif")).toBeNull();
    // Un TIFF que no es TIFF, o de otra versión (BigTIFF).
    expect(readTiffHeaders(new Uint8Array([0x49, 0x49, 0x2b, 0x00, 8, 0, 0, 0]))).toBeNull();
  });
});

describe("Convert Engine — tamaño de página (§10)", () => {
  it("page size follows the declared resolution", () => {
    // 300 dpi da una A4 desde 2480×3508.
    const size = computePageSize(2480, 3508, 300, 300);
    expect(size.width).toBeCloseTo(595.2, 5);
    expect(size.height).toBeCloseTo(841.92, 5);
    // Resoluciones distintas por eje; los bordes del rango (100 y 1200) valen.
    const anisotropic = computePageSize(600, 600, 100, 1200);
    expect(anisotropic.width).toBeCloseTo(432, 5);
    expect(anisotropic.height).toBeCloseTo(36, 5);
  });

  it("a missing or out-of-range resolution gives an A4 long side", () => {
    // Sin resolución: lado largo de 841,89 pt, el otro conserva la proporción.
    expect(computePageSize(2000, 1000, undefined, undefined)).toEqual({
      width: A4_LONG_SIDE_PT,
      height: A4_LONG_SIDE_PT / 2,
    });
    const portrait = computePageSize(1000, 4000, undefined, undefined);
    expect(portrait.height).toBe(A4_LONG_SIDE_PT);
    expect(portrait.width).toBeCloseTo(A4_LONG_SIDE_PT / 4, 8);
    // 99 y 1201 dpi caen acá; alcanza con que uno de los dos ejes esté fuera de rango.
    expect(computePageSize(1000, 500, 99, 300).width).toBe(A4_LONG_SIDE_PT);
    expect(computePageSize(1000, 500, 300, 1201).width).toBe(A4_LONG_SIDE_PT);
    expect(computePageSize(1000, 500, 300, undefined).width).toBe(A4_LONG_SIDE_PT);
    // Cuadrada: el lado largo es el ancho.
    expect(computePageSize(500, 500, undefined, undefined)).toEqual({
      width: A4_LONG_SIDE_PT,
      height: A4_LONG_SIDE_PT,
    });
  });

  it("a 90 degree orientation swaps resolutions and dimensions", () => {
    // 2000×1000 px guardados, 200 × 400 dpi, orientación 6: se intercambian
    // dimensiones (1000×2000) y resoluciones (400 × 200) antes de medir.
    const header = { width: 2000, height: 1000, dpiX: 200, dpiY: 400, orientation: 6 } as const;
    expect(orientedDpi(header)).toEqual({ dpiX: 400, dpiY: 200 });
    const size = pageSizeFromHeader(header);
    expect(size.width).toBeCloseTo((1000 * 72) / 400, 8);
    expect(size.height).toBeCloseTo((2000 * 72) / 200, 8);
    // Sin giro de 90° no cambia nada.
    const flipped = pageSizeFromHeader({ ...header, orientation: 3 });
    expect(flipped.width).toBeCloseTo((2000 * 72) / 200, 8);
    expect(flipped.height).toBeCloseTo((1000 * 72) / 400, 8);
  });
});

describe("Convert Engine — cómo se guarda cada imagen (§10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetUtifLog();
    nativeMock.decodeNative.mockImplementation(() => Promise.resolve(decoded(12, 8)));
    nativeMock.probeNative.mockResolvedValue({ width: 12, height: 8 });
  });

  it("an unrotated JPEG is embedded as is", async () => {
    const jpeg = buildJpeg({ width: 12, height: 8, jfifDpi: 300 });
    const out = await convert(createConvertContext(), jpeg, "jpeg");

    // Se decodificó con Chromium (descarta el aritmético) pero no se leyeron los píxeles.
    expect(nativeMock.probeNative).toHaveBeenCalledTimes(1);
    expect(nativeMock.decodeNative).not.toHaveBeenCalled();
    expect(containsBytes(new Uint8Array(out.pdf), new Uint8Array(jpeg))).toBe(true);
    const [page] = await inspectPdf(out.pdf);
    expect(page?.images[0]).toMatchObject({ width: 12, height: 8, filter: "DCTDecode" });
    expect(page?.width).toBeCloseTo((12 * 72) / 300, 3);
  });

  it("a rotated JPEG is re-encoded without loss", async () => {
    // Orientación 6: Chromium la aplica, así que llegan ya rotados (8 × 12).
    const jpeg = buildJpeg({ width: 12, height: 8, exif: { orientation: 6, dpi: 300 } });
    nativeMock.decodeNative.mockResolvedValue(decoded(8, 12, [10, 120, 240]));

    const out = await convert(createConvertContext(), jpeg, "jpeg");

    expect(nativeMock.decodeNative).toHaveBeenCalledTimes(1);
    expect(nativeMock.probeNative).not.toHaveBeenCalled();
    expect(containsBytes(new Uint8Array(out.pdf), new Uint8Array(jpeg))).toBe(false);
    const [page] = await inspectPdf(out.pdf);
    expect(page?.images[0]).toMatchObject({
      width: 8,
      height: 12,
      filter: "FlateDecode",
      colorSpace: "DeviceRGB",
    });
    expect([...(page?.images[0]?.data.subarray(0, 3) ?? [])]).toEqual([10, 120, 240]);
    // Las resoluciones se intercambiaron junto con los ejes (los dos son 300 dpi).
    expect(page?.width).toBeCloseTo((8 * 72) / 300, 3);
    expect(page?.height).toBeCloseTo((12 * 72) / 300, 3);
  });

  it("a gray image is stored as DeviceGray", async () => {
    nativeMock.decodeNative.mockResolvedValue(decoded(6, 4, [77, 77, 77]));
    const out = await convert(createConvertContext(), buildPng({ width: 6, height: 4 }), "png");

    const [page] = await inspectPdf(out.pdf);
    expect(page?.images[0]).toMatchObject({ colorSpace: "DeviceGray", filter: "FlateDecode" });
    expect(page?.images[0]?.data).toHaveLength(6 * 4);
    expect(new Set(page?.images[0]?.data)).toEqual(new Set([77]));
  });

  it("alpha is flattened on white", async () => {
    // (a) `decode-native` dibuja sobre un lienzo blanco antes de leer los píxeles.
    const order: string[] = [];
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve({ width: 2, height: 1, close })),
    );
    const context = {
      fillStyle: "",
      fillRect: vi.fn(() => order.push("fill")),
      drawImage: vi.fn(() => order.push("draw")),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(8) })),
    };
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext(): typeof context {
          return context;
        }
      },
    );
    try {
      const actual = await vi.importActual<typeof decodeNativeModule>("../decode-native.js");
      const pixels = await actual.decodeNative(new ArrayBuffer(4), "png");
      expect(context.fillStyle).toBe("#ffffff");
      expect(order).toEqual(["fill", "draw"]);
      expect(pixels).toMatchObject({ width: 2, height: 1 });
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }

    // (b) Un TIFF RGBA con alfa no asociado se aplana sobre blanco: alfa 0 → blanco,
    // alfa 128 → mitad entre el color y el blanco.
    const pixels = rgbaFrom([
      [200, 0, 0, 0],
      [200, 0, 0, 128],
      [200, 0, 0, 255],
      [0, 0, 255, 128],
    ]);
    const out = await convert(
      createConvertContext(),
      buildTiff([{ width: 4, height: 1, samples: 4, photometric: 2, pixels, extraSamples: 2 }]),
      "tiff",
    );
    const [page] = await inspectPdf(out.pdf);
    const data = [...(page?.images[0]?.data ?? [])];
    expect(page?.images[0]?.colorSpace).toBe("DeviceRGB");
    expect(data.slice(0, 3)).toEqual([255, 255, 255]);
    expect(data.slice(3, 6)).toEqual([Math.round((200 * 128 + 255 * 127) / 255), 127, 127]);
    expect(data.slice(6, 9)).toEqual([200, 0, 0]);
    expect(data.slice(9, 12)).toEqual([127, 127, 255]);
  });

  it("TIFF CMYK is converted without toRGBA8", async () => {
    // Sin `window`, como en un Worker: `toRGBA8` de CMYK lanzaría ReferenceError.
    expect("window" in globalThis).toBe(false);
    const pixels = new Uint8Array([
      0,
      0,
      0,
      0, // sin tinta: blanco
      255,
      0,
      0,
      0, // cian pleno: R = 0
      0,
      0,
      0,
      255, // negro pleno
      0,
      255,
      255,
      0, // rojo
    ]);
    const out = await convert(
      createConvertContext(),
      buildTiff([{ width: 4, height: 1, samples: 4, pixels }]),
      "tiff",
    );

    expect(utifLog.toRGBA8Count).toBe(0);
    expect("window" in globalThis).toBe(false);
    const [page] = await inspectPdf(out.pdf);
    expect(page?.images[0]?.colorSpace).toBe("DeviceRGB");
    expect([...(page?.images[0]?.data ?? [])]).toEqual([
      255, 255, 255, 0, 255, 255, 0, 0, 0, 255, 0, 0,
    ]);
  });

  it("an animated GIF or WebP gives one page with its first frame", async () => {
    // Chromium entrega el primer cuadro: el motor lo ve como una imagen cualquiera.
    nativeMock.decodeNative.mockResolvedValue(decoded(16, 9, [9, 99, 199]));
    const gif = await convert(createConvertContext(), buildGif({ width: 16, height: 9 }), "gif");
    const webp = await convert(
      createConvertContext(),
      buildWebp({ kind: "VP8X", width: 16, height: 9 }),
      "webp",
    );

    for (const out of [gif, webp]) {
      expect(out.pageCount).toBe(1);
      const pages = await inspectPdf(out.pdf);
      expect(pages).toHaveLength(1);
      expect(pages[0]?.images[0]).toMatchObject({ width: 16, height: 9 });
      expect([...(pages[0]?.images[0]?.data.subarray(0, 3) ?? [])]).toEqual([9, 99, 199]);
    }
    expect(nativeMock.decodeNative).toHaveBeenCalledTimes(2);
  });

  it("TIFF orientation is applied by the engine", async () => {
    // 3 × 2 en gris; orientación 6 (90° horario) da 2 × 3: la fila de abajo pasa a la columna de la izquierda.
    const pixels = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const out = await convert(
      createConvertContext(),
      buildTiff([{ width: 3, height: 2, samples: 1, pixels, orientation: 6, dpi: 300 }]),
      "tiff",
    );

    const [page] = await inspectPdf(out.pdf);
    expect(page?.images[0]).toMatchObject({ width: 2, height: 3, colorSpace: "DeviceGray" });
    expect([...(page?.images[0]?.data ?? [])]).toEqual([40, 10, 50, 20, 60, 30]);
    expect(page?.width).toBeCloseTo((2 * 72) / 300, 3);
    expect(page?.height).toBeCloseTo((3 * 72) / 300, 3);
  });

  it("applies each of the eight orientations", () => {
    const raster: Raster = {
      width: 3,
      height: 2,
      channels: 1,
      data: new Uint8Array([1, 2, 3, 4, 5, 6]),
    };
    const expected: Record<number, { w: number; h: number; data: number[] }> = {
      1: { w: 3, h: 2, data: [1, 2, 3, 4, 5, 6] },
      2: { w: 3, h: 2, data: [3, 2, 1, 6, 5, 4] },
      3: { w: 3, h: 2, data: [6, 5, 4, 3, 2, 1] },
      4: { w: 3, h: 2, data: [4, 5, 6, 1, 2, 3] },
      5: { w: 2, h: 3, data: [1, 4, 2, 5, 3, 6] },
      6: { w: 2, h: 3, data: [4, 1, 5, 2, 6, 3] },
      7: { w: 2, h: 3, data: [6, 3, 5, 2, 4, 1] },
      8: { w: 2, h: 3, data: [3, 6, 2, 5, 1, 4] },
    };
    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      const out = applyOrientation(raster, orientation);
      const want = expected[orientation];
      expect({ w: out.width, h: out.height, data: [...out.data] }).toEqual(want);
    }
    // Con 3 canales el píxel viaja entero.
    const rgb: Raster = {
      width: 2,
      height: 1,
      channels: 3,
      data: new Uint8Array([1, 2, 3, 4, 5, 6]),
    };
    expect([...applyOrientation(rgb, 2).data]).toEqual([4, 5, 6, 1, 2, 3]);
  });

  it("TIFF thumbnails and sub-IFDs are not pages", async () => {
    const tiff = buildTiff([
      {
        width: 8,
        height: 6,
        samples: 1,
        pixels: solidPixels(8, 6, [30]),
        // La miniatura de la página 1 y un SubIFD con su propia imagen.
        subImage: { width: 4, height: 3 },
      },
      { width: 4, height: 3, samples: 1, pixels: solidPixels(4, 3, [30]), newSubfileType: 1 },
      { width: 8, height: 6, samples: 1, pixels: solidPixels(8, 6, [200]) },
    ]);

    const headers = readTiffHeaders(new Uint8Array(tiff));
    expect(headers?.map((header) => [header.ifdIndex, header.width, header.height])).toEqual([
      [0, 8, 6],
      [2, 8, 6],
    ]);
    const out = await convert(createConvertContext(), tiff, "tiff");
    expect(out.pageCount).toBe(2);
    const pages = await inspectPdf(out.pdf);
    expect(pages).toHaveLength(2);
    expect(pages.map((page) => page.images[0]?.width)).toEqual([8, 8]);
    expect(pages.map((page) => page.images[0]?.data[0])).toEqual([30, 200]);
  });
});

describe("Convert Engine — decode-native (§6.2)", () => {
  it("probeNative reports the final size and closes the bitmap", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve({ width: 40, height: 30, close })),
    );
    try {
      const actual = await vi.importActual<typeof decodeNativeModule>("../decode-native.js");
      await expect(actual.probeNative(new ArrayBuffer(4), "jpeg")).resolves.toEqual({
        width: 40,
        height: 30,
      });
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("decodeNative fails when the canvas has no 2d context and still closes the bitmap", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => Promise.resolve({ width: 2, height: 2, close })),
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext(): null {
          return null;
        }
      },
    );
    try {
      const actual = await vi.importActual<typeof decodeNativeModule>("../decode-native.js");
      await expect(actual.decodeNative(new ArrayBuffer(4), "png")).rejects.toThrow("contexto 2d");
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Convert Engine — píxeles", () => {
  it("rgbaToRaster keeps gray as one channel and everything else as RGB", () => {
    const gray = rgbaToRaster(new Uint8ClampedArray([5, 5, 5, 255, 9, 9, 9, 255]), 2, 1);
    expect(gray).toMatchObject({ channels: 1, width: 2, height: 1 });
    expect([...gray.data]).toEqual([5, 9]);
    const color = rgbaToRaster(new Uint8ClampedArray([5, 5, 5, 255, 9, 9, 10, 255]), 2, 1);
    expect(color.channels).toBe(3);
    expect([...color.data]).toEqual([5, 5, 5, 9, 9, 10]);
  });
});
