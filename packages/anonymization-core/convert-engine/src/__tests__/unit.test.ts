/**
 * Unit del Convert Engine (`core/Convert_Engine.md` §14): lectores de cabecera
 * (§6.1), tamaño de página (§10), cómo se guarda cada imagen (§10) y el TIFF
 * (§6.3).
 *
 * `decode-native.ts` está mockeado (§14); `utif2` envuelto para registrar sus
 * llamadas sin cambiar su comportamiento; `@cantoo/pdf-lib` real.
 */

import { readZip, writeZip } from "@anonly/ooxml";
import {
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  type EngineContext,
  type EngineError,
  type ImagePdfOptions,
} from "@anonly/shared";
import {
  decodePDFRawStream,
  type PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFString,
  type PDFRawStream,
} from "@cantoo/pdf-lib";
import type * as UtifTypes from "utif2";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { OfficeSourceFormat, PdfEdit } from "../convert.types.js";
import type * as decodeNativeModule from "../decode-native.js";
import { decodeLayoutToFileOutput } from "../decode-output.js";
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
import {
  PDF_EXPORT_FILTER,
  PDF_FILTER_DATA,
  convertWithLibreOffice,
  faithfulFilterData,
} from "../office-conversion.js";
import { OfficeCryptoError, parseEncryptionInfo } from "../office-crypto.js";
import { OfficeHostFailure } from "../office-host/protocol.js";
import { attachOfficeThread } from "../office-host/thread-controller.js";
import { startLibreOffice } from "../office-host/uno-bridge.js";
import type { OfficeHostConversion } from "../office-host-port.js";
import { OleFormatError, isOle, readOle } from "../ole.js";
import { A4_LONG_SIDE_PT, computePageSize, orientedDpi, pageSizeFromHeader } from "../page-size.js";
import { cleanIntermediatePdf } from "../pdf-clean.js";
import { applyOrientation, rgbaToRaster, type Raster } from "../pixels.js";

import { blankPdf, buildWord, installRecoder, tinyPng, wordsFor } from "./fixtures/docx-fixture.js";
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
import { createFakeBridge } from "./fixtures/office-bridge-helpers.js";
import {
  OFFICE_PASSWORD,
  PDF_AUTHOR,
  PDF_LINK,
  PDF_PRODUCER,
  PDF_TITLE,
  annotationCounts,
  buildOle,
  catalogKeys,
  encryptedFixture,
  pdfBytesAsText,
  pdfWithExtras,
} from "./fixtures/office-fixtures.js";
import {
  createFakeDocument,
  createFakeLibreOffice,
  FAKE_PATHS,
  createFakeSheet,
  hostMock,
  installFakeHost,
} from "./fixtures/office-test-helpers.js";
import { createFakeThreadZetajs } from "./fixtures/office-uno-fake.js";
import { contentOf, load } from "./fixtures/pdf-inspect.js";
import { PDF_OWNER_PASSWORD, PDF_PASSWORD, buildPdf } from "./fixtures/pdf-tool-fixtures.js";
import {
  containsBytes,
  createConvertConfig,
  createConvertContext,
  decoded,
  inspectPdf,
  nativeMock,
} from "./fixtures/test-helpers.js";
import { resetUtifLog, utifLog } from "./fixtures/utif-spy.js";

vi.mock("../decode-native.js", () => ({
  decodeNative: vi.fn(),
  probeNative: vi.fn(),
  thumbnailNative: vi.fn(),
}));
vi.mock("../recode-native.js", () => ({ createNativeRecoder: vi.fn() }));
vi.mock("../office-host-port.js", () => ({ createOfficeHost: vi.fn() }));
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

  it("an image goes centered on A4 with its margin", async () => {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const sheet = async (width: number, height: number, page: ImagePdfOptions) => {
      nativeMock.probeNative.mockResolvedValue({ width, height });
      const out = await engine.convertImage(
        {
          documentId: "f",
          buffer: buildJpeg({ width, height, jfifDpi: 100 }),
          sourceFormat: "jpeg",
          page,
        },
        ctx,
      );
      const [result] = await inspectPdf(out.pdf);
      const loaded = await PDFDocument.load(out.pdf);
      const contents = loaded.getPage(0).node.Contents() as PDFArray;
      const content = new TextDecoder().decode(
        decodePDFRawStream(contents.lookup(0) as PDFRawStream).decode(),
      );
      const matrix = (/([\d. ]+) cm/.exec(content)?.[1] ?? "").split(" ").map(Number);
      return { size: [result?.width, result?.height], matrix };
    };
    const expectSheet = (
      actual: Awaited<ReturnType<typeof sheet>>,
      size: ReadonlyArray<number>,
      matrix: ReadonlyArray<number>,
    ): void => {
      for (const [i, value] of size.entries()) expect(actual.size[i]).toBeCloseTo(value, 2);
      for (const [i, value] of matrix.entries()) expect(actual.matrix[i]).toBeCloseTo(value, 2);
    };

    // A 100 dpi, 200 × 100 píxeles son 144 × 72 pt: entra sin agrandarse.
    const a4 = { page: "a4", orientation: "auto", margin: 36 } as const;
    expectSheet(await sheet(200, 100, a4), [841.89, 595.28], [144, 0, 0, 72, 348.945, 261.64]);
    expectSheet(
      await sheet(200, 100, { ...a4, orientation: "portrait" }),
      [595.28, 841.89],
      [144, 0, 0, 72, 225.64, 384.945],
    );
    // 2000 × 1000 píxeles se achican a lo que deja el margen, sin deformarse.
    const wide = 841.89 - 36;
    expectSheet(
      await sheet(2000, 1000, { ...a4, margin: 18 }),
      [841.89, 595.28],
      [wide, 0, 0, wide / 2, 18, (595.28 - wide / 2) / 2],
    );
    // La hoja de la imagen crece lo que pide el margen.
    expectSheet(
      await sheet(200, 100, { page: "image", orientation: "auto", margin: 18 }),
      [180, 108],
      [144, 0, 0, 72, 18, 18],
    );
    const margin: number = 5;
    await expect(
      sheet(10, 10, { page: "a4", orientation: "auto", margin } as ImagePdfOptions),
    ).rejects.toThrow("page no es válido");
    await engine.dispose();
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

// ─── Office (ADR-240, ADR-242) ───

const KDF_TIMEOUT_MS = 60_000;

describe("ConvertEngine — descifrado de un Office (ADR-242)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it(
    "a wrong password is rejected by the verifier with incorrect true",
    async () => {
      const ctx = createConvertContext();
      const engine = new ConvertEngine();
      await engine.init(ctx);
      const decrypt = vi.spyOn(globalThis.crypto.subtle, "decrypt");

      for (const name of ["MSO2013", "MSO2007"] as const) {
        decrypt.mockClear();
        const failure = await engine
          .decryptOffice(
            { documentId: "doc-1", buffer: encryptedFixture(name), password: "equivocada" },
            ctx,
          )
          .then(
            () => undefined,
            (err: unknown) => err as EngineError,
          );

        expect(failure?.code).toBe(EngineErrorCode.OFFICE_PASSWORD_REQUIRED);
        expect(failure?.details).toEqual({ incorrect: true });
        expect(ctx.bus.emit).toHaveBeenLastCalledWith(
          EventChannel.Convert,
          EngineEvents.OFFICE_PASSWORD_REQUIRED,
          { documentId: "doc-1", incorrect: true },
        );
        // Solo se descifra el verificador (bloques de 16 a 64 bytes); el paquete no se toca.
        const sizes = decrypt.mock.calls.map((call) => (call[2] as ArrayBuffer).byteLength);
        expect(sizes.length).toBeGreaterThan(0);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(80);
      }
      decrypt.mockRestore();
    },
    KDF_TIMEOUT_MS,
  );

  it(
    "decryptOffice does not load the converter",
    async () => {
      const ctx = createConvertContext();
      const engine = new ConvertEngine();
      await engine.init(ctx);

      await engine
        .decryptOffice(
          {
            documentId: "doc-1",
            buffer: encryptedFixture("LO_Standard"),
            password: OFFICE_PASSWORD,
          },
          ctx,
        )
        .catch(() => undefined);
      await engine
        .decryptOffice({ documentId: "doc-1", buffer: encryptedFixture("LO_Standard") }, ctx)
        .catch(() => undefined);

      expect(hostMock.create).not.toHaveBeenCalled();
    },
    KDF_TIMEOUT_MS,
  );

  it("reads the encryption type from EncryptionInfo", async () => {
    const infoOf = (name: Parameters<typeof encryptedFixture>[0]): Uint8Array =>
      readOle(new Uint8Array(encryptedFixture(name))).readStream("EncryptionInfo");

    expect(parseEncryptionInfo(infoOf("MSO2013")).kind).toBe("agile");
    expect(parseEncryptionInfo(infoOf("MSO2010")).kind).toBe("agile");
    expect(parseEncryptionInfo(infoOf("MSO2007")).kind).toBe("standard");
    expect(parseEncryptionInfo(infoOf("LO_Standard")).kind).toBe("standard");
    expect(() => parseEncryptionInfo(new Uint8Array(4))).toThrow(OfficeCryptoError);
    // Una versión que no conoce es un cifrado que no entra, no un archivo roto.
    const unknown = new Uint8Array(16);
    new DataView(unknown.buffer).setUint16(0, 9, true);
    expect(parseEncryptionInfo(unknown).kind).toBe("unsupported");
  });

  it("reads the root streams of an OLE container and rejects anything else", () => {
    const streams = [
      { name: "Chico", data: new Uint8Array([1, 2, 3]) },
      { name: "Grande", data: new Uint8Array(6000).fill(7) },
    ];
    const container = readOle(buildOle(streams));

    expect(container.names.slice().sort()).toEqual(["Chico", "Grande"]);
    expect(container.has("Chico")).toBe(true);
    expect(container.has("Otro")).toBe(false);
    expect(Array.from(container.readStream("Chico"))).toEqual([1, 2, 3]);
    expect(container.readStream("Grande")).toEqual(new Uint8Array(6000).fill(7));
    expect(() => container.readStream("Otro")).toThrow(OleFormatError);
    expect(isOle(new Uint8Array(10))).toBe(false);
    expect(() => readOle(new Uint8Array(600))).toThrow(OleFormatError);
  });
});

describe("ConvertEngine — conversión de un Office (ADR-240)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("the intermediate PDF has no Info, XMP, Annots or catalog extras", async () => {
    const source = await pdfWithExtras();
    // El PDF de partida sí lleva todo lo que la limpieza tiene que quitar.
    const before = pdfBytesAsText(source);
    for (const marker of [
      PDF_TITLE,
      PDF_AUTHOR,
      PDF_LINK,
      PDF_PRODUCER,
      "xmp-secreto-zz",
      "huerfano-secreto-zz",
    ]) {
      expect(before).toContain(marker);
    }
    expect(await annotationCounts(source)).toEqual([2, 2]);

    const { pdf, pageCount } = await cleanIntermediatePdf(source);

    expect(pageCount).toBe(2);
    const text = pdfBytesAsText(pdf);
    for (const marker of [
      PDF_TITLE,
      PDF_AUTHOR,
      PDF_LINK,
      "LibreOffice",
      "palabra-clave-zz",
      "xmp-secreto-zz",
      "comentario-secreto-zz",
      "estructura-secreta-zz",
      "huerfano-secreto-zz",
    ]) {
      expect(text).not.toContain(marker);
    }
    expect(await annotationCounts(pdf)).toEqual([0, 0]);
    const keys = await catalogKeys(pdf);
    for (const dropped of [
      "Metadata",
      "Outlines",
      "Names",
      "AcroForm",
      "StructTreeRoot",
      "MarkInfo",
      "OpenAction",
    ]) {
      expect(keys).not.toContain("/" + dropped);
    }
    // Las páginas quedan con su caja.
    const reread = await PDFDocument.load(pdf, { updateMetadata: false });
    expect(reread.getPage(0).getSize()).toEqual({ width: 300, height: 200 });
  });

  it("the export filter data disables tags and notes", async () => {
    expect(PDF_FILTER_DATA).toEqual({
      UseTaggedPDF: false,
      ExportNotes: false,
      ExportNotesPages: false,
      ExportNotesInMargin: false,
    });
    const expected: ReadonlyArray<readonly ["writer" | "calc" | "impress", string, string]> = [
      ["writer", "docx", "writer_pdf_Export"],
      ["calc", "xlsx", "calc_pdf_Export"],
      ["impress", "pptx", "impress_pdf_Export"],
    ];
    for (const [kind, _extension, filterName] of expected) {
      const document = createFakeDocument();
      const libreOffice = createFakeLibreOffice(document);
      await convertWithLibreOffice(libreOffice, FAKE_PATHS, { kind });

      expect(libreOffice.loaded).toEqual([FAKE_PATHS.input]);
      expect(PDF_EXPORT_FILTER[kind]).toBe(filterName);
      expect(document.exportCalls).toEqual([
        { path: "/tmp/output.pdf", filterName, filterData: PDF_FILTER_DATA },
      ]);
      expect(document.log.at(-1)).toBe("close");
    }
  });

  it("a protected sheet hides its notes instead of deleting them", async () => {
    const protectedSheet = createFakeSheet({ protectedSheet: true, comments: 3 });
    const stuckSheet = createFakeSheet({ comments: 2, removeDoesNothing: true });
    const plainSheet = createFakeSheet({ comments: 2 });
    const quietSheet = createFakeSheet();

    await convertWithLibreOffice(
      createFakeLibreOffice(
        createFakeDocument({ sheets: [protectedSheet, stuckSheet, plainSheet, quietSheet] }),
      ),
      FAKE_PATHS,
      { kind: "calc" },
    );

    // Protegida: no se intenta borrar; se vacía, se oculta y se saca de la impresión.
    expect(protectedSheet.log).toEqual(["blank:0", "blank:1", "blank:2", "print:false"]);
    expect(protectedSheet.texts).toEqual(["", "", ""]);
    expect(protectedSheet.hiddenCount()).toBe(3);
    // Un borrado que no avanza se corta por el tope de vueltas y cae en la misma vía.
    expect(stuckSheet.log.filter((entry) => entry.startsWith("remove:"))).toHaveLength(3);
    expect(stuckSheet.hiddenCount()).toBe(2);
    expect(stuckSheet.log.at(-1)).toBe("print:false");
    // Una hoja común sí borra, y no toca la impresión.
    expect(plainSheet.texts).toEqual([]);
    expect(plainSheet.log).toEqual(["remove:0", "remove:0"]);
    expect(quietSheet.log).toEqual([]);
  });

  it("the Word preprocess is only a control and the PowerPoint comments are cleared", async () => {
    const word = createFakeDocument({});
    await convertWithLibreOffice(createFakeLibreOffice(word), FAKE_PATHS, {
      kind: "writer",
    });
    // ADR-243 §1: RecordChanges y la clave de protección en su lugar, y nada más: el Word llega limpio.
    expect(word.log).toEqual(["disableChangeTracking", "export", "close"]);

    const slides = createFakeDocument({ slideComments: [2, 0, 1] });
    await convertWithLibreOffice(createFakeLibreOffice(slides), FAKE_PATHS, {
      kind: "impress",
    });
    expect(slides.log.filter((entry) => entry.includes(":remove:"))).toHaveLength(3);
  });

  it("the converter closes after a large Word, an Excel and a PowerPoint", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const rendered = await pdfWithExtras();
    const docx = await buildWord();

    // Con `docxCloseWorkerChars` en 0 (ADR-243 §11) todo Word cierra el conversor, como un Excel y un PowerPoint.
    for (const sourceFormat of ["docx", "xlsx", "pptx"] satisfies OfficeSourceFormat[]) {
      const host = installFakeHost(() => Promise.resolve(rendered.slice().buffer));

      await engine.convertOffice({ documentId: "doc-1", buffer: docx.slice(0), sourceFormat }, ctx);

      expect(hostMock.create).toHaveBeenLastCalledWith("/lowa/");
      expect(host.terminate).toHaveBeenCalledTimes(1);
    }
    expect(hostMock.create).toHaveBeenCalledTimes(3);

    // Un Word por debajo de `docxCloseWorkerChars` lo deja vivo para `align-docx`.
    const small = createConvertContext(
      undefined,
      createConvertConfig({ convert: { docxCloseWorkerChars: 1_000_000 } }),
    );
    const smallEngine = new ConvertEngine();
    await smallEngine.init(small);
    const kept = installFakeHost(() => Promise.resolve(rendered.slice().buffer));
    await smallEngine.convertOffice(
      { documentId: "doc-2", buffer: docx.slice(0), sourceFormat: "docx" },
      small,
    );
    expect(kept.terminate).not.toHaveBeenCalled();
    await smallEngine.dispose();
    expect(kept.terminate).toHaveBeenCalledTimes(1);
  });

  it("a Word with keepOfficeOpen leaves LibreOffice open for the next one (ADR-260)", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const rendered = await pdfWithExtras();
    const docx = await buildWord();
    const host = installFakeHost(() => Promise.resolve(rendered.slice().buffer));
    const word = (documentId: string, keepOfficeOpen: boolean) =>
      engine.convertOffice(
        { documentId, buffer: docx.slice(0), sourceFormat: "docx", keepOfficeOpen },
        ctx,
      );

    // Con `docxCloseWorkerChars` en 0, sin la marca cada Word cerraría el conversor.
    await word("doc-1", true);
    await word("doc-2", true);
    expect(host.terminate).not.toHaveBeenCalled();
    expect(hostMock.create).toHaveBeenCalledTimes(1);

    await word("doc-3", false);
    expect(host.terminate).toHaveBeenCalledTimes(1);

    // Si falla, se cierra igual que siempre.
    const broken = installFakeHost(() => Promise.reject(new Error("no abre")));
    await expect(word("doc-4", true)).rejects.toThrow();
    expect(broken.terminate).toHaveBeenCalledTimes(1);
  });

  it("uses officeAssetsBase from the config and terminates the host on dispose", async () => {
    const ctx = createConvertContext(undefined, {
      ...createConvertContext().config,
      convert: { ...createConvertContext().config.convert, officeAssetsBase: "app://x/office/" },
    });
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const host = installFakeHost(() => new Promise<ArrayBuffer>(() => undefined));
    const pending = engine.convertOffice(
      { documentId: "doc-1", buffer: new Uint8Array([1]).buffer, sourceFormat: "xlsx" },
      ctx,
    );
    pending.catch(() => undefined);
    await Promise.resolve();
    await engine.dispose();

    expect(hostMock.create).toHaveBeenCalledWith("app://x/office/");
    expect(host.terminate).toHaveBeenCalled();
  });
});

describe("OfficeHostFailure", () => {
  it("carries the phase and the cause", () => {
    const failure = new OfficeHostFailure("export", "falló");
    expect(failure.phase).toBe("export");
    expect(failure.message).toBe("falló");
  });
});

describe("el puente UNO de office-host", () => {
  it("every zetajs URL comes from officeAssetsBase and never from a CDN", async () => {
    // Una base que no es la de siempre: nada de lo que se arma puede estar escrito a mano.
    const base = "app://local/otra-carpeta/office/";
    const bridge = createFakeBridge();

    await startLibreOffice(base, bridge.scope);

    const module = bridge.module();
    if (module === undefined) throw new Error("el puente no armó el Module");
    const urls = [
      ...bridge.imported,
      ...module.uno_scripts,
      module.modUrlDir,
      module.locateFile("soffice.wasm"),
      module.locateFile("soffice.data"),
      ...bridge.sent.flatMap((message) => {
        const { threadJs } = message as { readonly threadJs?: string };
        return threadJs === undefined ? [] : [threadJs];
      }),
      // El blob de los hilos de LibreOffice solo importa `soffice.js`.
      ...Array.from(
        (await module.mainScriptUrlOrBlob.text()).matchAll(/"([^"]+)"/g),
        (m) => m[1] ?? "",
      ),
    ];

    expect(urls.length).toBeGreaterThanOrEqual(8);
    for (const url of urls) {
      expect(url.startsWith(base)).toBe(true);
      expect(url).not.toMatch(/zetaoffice|cdn|https?:/i);
    }
    // Y los archivos son los que el build copia a esa carpeta (ADR-248 §2).
    expect(module.uno_scripts).toEqual([`${base}zeta.js`, `${base}office-thread-wrap.js`]);
  });
});

describe("ConvertEngine — alignDocx (ADR-243 §6.7)", () => {
  const thumb = new Uint8Array(1024).map((_, i) => (i * 7) % 251);

  async function wordAligned(text: string, spec: Parameters<typeof buildWord>[0]) {
    installRecoder();
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const docx = await buildWord(spec);
    return { ctx, engine, docx };
  }

  it("alignDocx reopens a closed converter only for extra pages", async () => {
    const { ctx, engine, docx } = await wordAligned("", {
      body: "<w:p><w:r><w:t>Cuerpo visible del documento</w:t></w:r></w:p><w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Cuadro invisible</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>",
    });
    const intermediate = await blankPdf(1);
    const host = installFakeHost(() => blankPdf(1));
    const converted = await engine.convertOffice(
      { documentId: "d", buffer: docx, sourceFormat: "docx" },
      ctx,
    );
    expect(host.terminate).toHaveBeenCalledTimes(1);
    expect(hostMock.create).toHaveBeenCalledTimes(1);

    // Con texto que no se dibuja, vuelve a abrir el conversor.
    const out = await engine.alignDocx(
      {
        documentId: "d",
        cleanPackage: (converted.cleanPackage as ArrayBuffer).slice(0),
        intermediatePdf: intermediate.slice(0),
        pages: [wordsFor("Cuerpo visible del documento")],
        drawnImages: [],
      },
      ctx,
    );
    expect(out.extraPageCount).toBe(1);
    expect(hostMock.create).toHaveBeenCalledTimes(2);
  });

  it("drawn images are matched to word/media parts by thumbnail", async () => {
    const { ctx, engine, docx } = await wordAligned("", { image: true });
    const nativeThumb = await import("../decode-native.js");
    vi.mocked(nativeThumb.thumbnailNative).mockResolvedValue(thumb);
    installFakeHost(() => blankPdf(1));
    const converted = await engine.convertOffice(
      { documentId: "d", buffer: docx, sourceFormat: "docx" },
      ctx,
    );
    const out = await engine.alignDocx(
      {
        documentId: "d",
        cleanPackage: (converted.cleanPackage as ArrayBuffer).slice(0),
        intermediatePdf: await blankPdf(1),
        pages: [wordsFor("Hola mundo desde el documento de prueba")],
        drawnImages: [
          {
            pageIndex: 0,
            bbox: { x: 100, y: 100, width: 100, height: 100 },
            transform: [100, 0, 0, -100, 100, 200],
            thumbnail: thumb,
          },
        ],
      },
      ctx,
    );
    expect(vi.mocked(nativeThumb.thumbnailNative)).toHaveBeenCalledTimes(1);
    const { planDocxReplacements, decodeAlignment } = await import("@anonly/ooxml");
    const ocr = {
      text: "DNI",
      bbox: { x: 120, y: 120, width: 40, height: 20 },
      pageIndex: 0,
      confidence: 0.9,
      source: "ocr" as const,
    };
    const plan = await planDocxReplacements({
      cleanPackage: converted.cleanPackage as ArrayBuffer,
      alignment: decodeAlignment(out.alignment),
      pages: [
        {
          index: 0,
          width: 200,
          height: 200,
          words: [...wordsFor("Hola mundo desde el documento de prueba"), ocr],
          text: "",
          requiresOCR: false,
          ocrCompleted: true,
        },
      ],
      replacements: [
        {
          groupId: "g",
          occurrenceId: "o",
          pageIndex: 0,
          bbox: ocr.bbox,
          originalValue: "DNI",
          replacementValue: "[X]",
          mode: "placeholder" as never,
        },
      ],
    });
    expect(plan.unlocated).toEqual([]);
    expect(plan.imageCovers.map((c) => c.partName)).toEqual(["word/media/image1.png"]);
    void tinyPng;
  });

  it("a word/media image that no page draws is left unlocated without error", async () => {
    const { ctx, engine, docx } = await wordAligned("", { image: true });
    const nativeThumb = await import("../decode-native.js");
    vi.mocked(nativeThumb.thumbnailNative).mockResolvedValue(thumb);
    installFakeHost(() => blankPdf(1));
    const converted = await engine.convertOffice(
      { documentId: "d", buffer: docx, sourceFormat: "docx" },
      ctx,
    );
    const out = await engine.alignDocx(
      {
        documentId: "d",
        cleanPackage: (converted.cleanPackage as ArrayBuffer).slice(0),
        intermediatePdf: await blankPdf(1),
        pages: [wordsFor("Hola mundo desde el documento de prueba")],
        drawnImages: [],
      },
      ctx,
    );
    expect(out.extraPageCount).toBe(0);
    expect(out.alignment.byteLength).toBeGreaterThan(0);
  });
});

describe("ConvertEngine — «Convertir archivos» (ADR-257)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const OPTIONS = {
    wordComments: false,
    wordTrackedChanges: false,
    excelFit: "none" as const,
    powerPointNotes: false,
  };

  async function engineWith(ctx: EngineContext): Promise<ConvertEngine> {
    const engine = new ConvertEngine();
    await engine.init(ctx);
    return engine;
  }

  const officeInput = (sourceFormat: OfficeSourceFormat = "docx") => ({
    documentId: "f",
    buffer: new Uint8Array([1, 2, 3]).buffer,
    sourceFormat,
    options: OPTIONS,
  });

  it("old Office formats convert and update", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const kinds = {
      doc: ["writer", "word/document.xml", "MS Word 2007 XML"],
      odt: ["writer", "word/document.xml", "MS Word 2007 XML"],
      xls: ["calc", "xl/workbook.xml", "Calc MS Excel 2007 XML"],
      ods: ["calc", "xl/workbook.xml", "Calc MS Excel 2007 XML"],
      ppt: ["impress", "ppt/presentation.xml", "Impress MS PowerPoint 2007 XML"],
      odp: ["impress", "ppt/presentation.xml", "Impress MS PowerPoint 2007 XML"],
    } as const;
    const pdf = await blankPdf(1);
    let part = "";
    const host = installFakeHost(async (conversion) =>
      conversion.exportAs === "ooxml"
        ? writeZip([{ name: part, data: new TextEncoder().encode("<x/>") }])
        : pdf.slice(0),
    );
    for (const sourceFormat of ["doc", "odt", "xls", "ods", "ppt", "odp"] as const) {
      const [kind, mainPart, filterName] = kinds[sourceFormat];
      const input = { documentId: "f", buffer: new Uint8Array([1, 2]).buffer, sourceFormat };

      // A PDF: la extensión propia y las opciones de su par moderno.
      await engine.officeToPdf({ ...input, options: OPTIONS }, ctx);
      expect(host.convert.mock.lastCall?.[0]).toMatchObject({
        kind,
        extension: sourceFormat,
        faithful: OPTIONS,
      });
      expect(host.convert.mock.lastCall?.[0]).not.toHaveProperty("exportAs");

      part = mainPart;
      const out = await engine.updateOffice({ ...input, buffer: input.buffer.slice(0) }, ctx);
      expect(host.convert.mock.lastCall?.[0]).toMatchObject({
        kind,
        extension: sourceFormat,
        exportAs: "ooxml",
      });
      expect(out).toMatchObject({ imagePages: [], unreadPages: [] });
      expect(decodeLayoutToFileOutput(out).bytes).toBe(out.bytes);

      // Adentro del hilo: ni preproceso ni filtro de PDF.
      const doc = createFakeDocument({ trackedChanges: true, slideComments: [2] });
      const api = createFakeLibreOffice(doc);
      await convertWithLibreOffice(api, FAKE_PATHS, { kind, exportAs: "ooxml" });
      expect(doc.saveCalls).toEqual([{ path: FAKE_PATHS.output, filterName }]);
      expect(doc.log).toEqual(["save", "close"]);
      expect(api.loadOptions).toEqual([{ untrusted: true }]);
    }

    // El hilo y el adaptador UNO llevan `exportAs` hasta `storeToURL`.
    const thread = createFakeThreadZetajs();
    attachOfficeThread(thread.zetajs);
    thread.port.send({
      cmd: "convert",
      id: 1,
      kind: "writer",
      inputPath: "/tmp/input.doc",
      outputPath: "/tmp/output.ooxml",
      exportAs: "ooxml",
    });
    await vi.waitFor(() => expect(thread.port.posted.at(-1)).toEqual({ cmd: "done", id: 1 }));
    expect(thread.uno.stores).toEqual([
      {
        url: "file:///tmp/output.ooxml",
        args: [
          expect.objectContaining({ Name: "Overwrite" }),
          expect.objectContaining({ Name: "FilterName", Value: "MS Word 2007 XML" }),
        ],
      },
    ]);

    // Lo que no es un paquete con su parte principal no sale.
    for (const bytes of [
      new Uint8Array([1, 2, 3]).buffer,
      await writeZip([{ name: "otra.xml", data: new Uint8Array(1) }]),
    ]) {
      installFakeHost(() => Promise.resolve(bytes));
      const fresh = await engineWith(ctx);
      await expect(
        fresh.updateOffice(
          { documentId: "f", buffer: new ArrayBuffer(1), sourceFormat: "doc" },
          ctx,
        ),
      ).rejects.toMatchObject({
        code: EngineErrorCode.OFFICE_CONVERT_FAILED,
        details: { phase: "export" },
      });
    }
  });

  it("officeToPdf maps each option to its export filter data", async () => {
    const cases = [
      ["writer", "wordComments", "ExportNotes"],
      ["impress", "powerPointNotes", "ExportNotesPages"],
    ] as const;
    for (const [kind, option, property] of cases) {
      for (const value of [true, false]) {
        const doc = createFakeDocument();
        await convertWithLibreOffice(createFakeLibreOffice(doc), FAKE_PATHS, {
          kind,
          faithful: { ...OPTIONS, [option]: value },
        });
        expect(doc.exportCalls[0]?.filterName).toBe(PDF_EXPORT_FILTER[kind]);
        expect(doc.exportCalls[0]?.filterData).toEqual({
          UseTaggedPDF: false,
          ExportNotes: false,
          [property]: value,
        });
      }
    }
    // Excel: «una página por hoja» es del filtro; «al ancho», de los estilos de página.
    for (const excelFit of ["none", "sheet", "width"] as const) {
      const doc = createFakeDocument();
      await convertWithLibreOffice(createFakeLibreOffice(doc), FAKE_PATHS, {
        kind: "calc",
        faithful: { ...OPTIONS, excelFit },
      });
      expect(doc.exportCalls[0]?.filterData).toEqual({
        UseTaggedPDF: false,
        ExportNotes: false,
        SinglePageSheets: excelFit === "sheet",
      });
      expect(doc.log.includes("fitSheetsToWidth")).toBe(excelFit === "width");
    }
    expect(faithfulFilterData("writer", { ...OPTIONS, wordComments: true })).toEqual({
      UseTaggedPDF: false,
      ExportNotes: true,
    });
  });

  it("officeToPdf shows or hides tracked changes without accepting them", async () => {
    for (const show of [true, false]) {
      const doc = createFakeDocument({ trackedChanges: true });
      const api = createFakeLibreOffice(doc);
      await convertWithLibreOffice(api, FAKE_PATHS, {
        kind: "writer",
        faithful: { ...OPTIONS, wordTrackedChanges: show },
      });
      // Ni control de cambios pendientes, ni ninguna otra llamada que los toque.
      expect(doc.log).toEqual([`showTrackedChanges:${String(show)}`, "export", "close"]);
      expect(api.loadOptions).toEqual([{ untrusted: true }]);
    }
    // Excel y PowerPoint no preprocesan nada: las notas quedan.
    const sheet = createFakeSheet({ comments: 2 });
    const calc = createFakeDocument({ sheets: [sheet] });
    await convertWithLibreOffice(createFakeLibreOffice(calc), FAKE_PATHS, {
      kind: "calc",
      faithful: OPTIONS,
    });
    expect(sheet.log).toEqual([]);
    const impress = createFakeDocument({ slideComments: [3] });
    await convertWithLibreOffice(createFakeLibreOffice(impress), FAKE_PATHS, {
      kind: "impress",
      faithful: OPTIONS,
    });
    expect(impress.log).toEqual(["export", "close"]);
  });

  it("officeToPdf keeps the PDF metadata and annotations", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const rendered = await pdfWithExtras();
    installFakeHost(() => Promise.resolve(rendered.slice().buffer));

    const out = await engine.officeToPdf(officeInput(), ctx);

    // Byte a byte lo que dibujó LibreOffice: no pasa por `pdf-clean.ts`.
    expect(new Uint8Array(out.pdf)).toEqual(new Uint8Array(rendered));
  });

  it("officeToPdf reuses the open converter and reopens it after a failure", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    let fail = false;
    const pdf = await blankPdf(1);
    const host = installFakeHost(() =>
      fail
        ? Promise.reject(new OfficeHostFailure("export", "falló"))
        : Promise.resolve(pdf.slice(0)),
    );

    await engine.officeToPdf(officeInput(), ctx);
    await engine.officeToPdf(officeInput("xlsx"), ctx);
    expect(hostMock.create).toHaveBeenCalledTimes(1);
    expect(host.terminate).not.toHaveBeenCalled();

    fail = true;
    await expect(engine.officeToPdf(officeInput(), ctx)).rejects.toMatchObject({
      code: EngineErrorCode.OFFICE_CONVERT_FAILED,
      details: { phase: "export" },
    });
    expect(host.terminate).toHaveBeenCalledTimes(1);

    fail = false;
    await engine.officeToPdf(officeInput(), ctx);
    expect(hostMock.create).toHaveBeenCalledTimes(2);
  });

  it("officeToPdf closes the converter when it is cancelled or it times out", async () => {
    const controller = new AbortController();
    const ctx = createConvertContext({ abortSignal: controller.signal });
    const engine = await engineWith(ctx);
    const host = installFakeHost(() => new Promise<ArrayBuffer>(() => undefined));
    const pending = engine.officeToPdf(officeInput(), ctx);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    expect(host.terminate).toHaveBeenCalledTimes(1);

    const short = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "office-to-pdf": 5 } }),
    );
    await expect(engine.officeToPdf(officeInput(), short)).rejects.toMatchObject({
      code: EngineErrorCode.CONVERT_TIMEOUT,
      details: {},
    });
  });

  it("convertOffice still cleans a Word with comments and tracked changes", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const docx = await buildWord({
      body: '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Texto comentado</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p><w:p><w:del w:id="1"><w:r><w:delText>borradoSecreto</w:delText></w:r></w:del></w:p>',
    });
    const pdf = await blankPdf(1);
    const sent: OfficeHostConversion[] = [];
    installFakeHost((conversion) => {
      sent.push(conversion);
      return Promise.resolve(pdf.slice(0));
    });

    await engine.convertOffice({ documentId: "d", buffer: docx, sourceFormat: "docx" }, ctx);

    expect(sent[0]).not.toHaveProperty("faithful");
    const parts = await readZip(sent[0]?.bytes ?? new ArrayBuffer(0));
    const xml = new TextDecoder().decode(parts.find((p) => p.name === "word/document.xml")?.data);
    expect(xml).toContain("Texto comentado");
    expect(xml).not.toContain("borradoSecreto");
    expect(xml).not.toContain("comment");
    // Y su preproceso y sus FilterData son los de siempre.
    const doc = createFakeDocument();
    const api = createFakeLibreOffice(doc);
    await convertWithLibreOffice(api, FAKE_PATHS, { kind: "writer" });
    expect(doc.log).toEqual(["disableChangeTracking", "export", "close"]);
    expect(doc.exportCalls[0]?.filterData).toEqual(PDF_FILTER_DATA);
    expect(api.loadOptions).toEqual([undefined]);
  });

  it("mergePdfs flattens form fields and leaves no signature", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const signed = await buildPdf({ signature: true });

    const out = await engine.mergePdfs(
      { tool: "merge", documentId: "f", sources: [{ buffer: signed }] },
      ctx,
    );

    const doc = await PDFDocument.load(out.pdf);
    expect(doc.catalog.lookup(PDFName.of("AcroForm"))).toBeUndefined();
    expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
    const types = doc.context
      .enumerateIndirectObjects()
      .flatMap(([, object]) =>
        object instanceof PDFDict ? [String(object.get(PDFName.of("Type")) ?? "")] : [],
      );
    expect(types).not.toContain("/Sig");
    // El valor del campo y el sello de la firma quedan dibujados en la página.
    const xobjects = doc.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
    expect(xobjects?.keys().length).toBe(2);
  });

  it("flattening keeps hidden fields hidden and scales each appearance", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const doc = await PDFDocument.create();
    const { context } = doc;
    const page = doc.addPage([200, 200]);
    doc.addPage([200, 200]);
    const appearance = context.register(
      context.flateStream("0 0 500 100 re f", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 500, 100],
      }),
    );
    const widgets = [0, 2, 32].map((flags) =>
      context.register(
        context.obj({
          Type: "Annot",
          Subtype: "Widget",
          FT: "Tx",
          T: PDFString.of(`campo-${flags}`),
          V: PDFString.of("x"),
          F: flags,
          Rect: [10, 10, 60, 20],
          AP: { N: appearance },
        }),
      ),
    );
    page.node.set(PDFName.of("Annots"), context.obj(widgets));
    doc.catalog.set(PDFName.of("AcroForm"), context.obj({ Fields: widgets }));
    const buffer = (await doc.save()).slice().buffer;

    const run = async (edit: PdfEdit): Promise<ArrayBuffer> => {
      const sources = [{ buffer: buffer.slice(0) }];
      const { parts } = await engine.editPdf({ documentId: "f", sources, edit }, ctx);
      return parts[0]?.pdf as ArrayBuffer;
    };
    const merged = await engine.mergePdfs(
      { tool: "merge", documentId: "f", sources: [{ buffer: buffer.slice(0) }] },
      ctx,
    );
    const outputs = [
      merged.pdf,
      await run({ tool: "split", split: { by: "every", count: 1 } }),
      await run({ tool: "pdfa", images: [] }),
    ];

    for (const out of outputs) {
      const content = contentOf((await load(out)).getPage(0));
      // Solo el que se veía, y de 500 × 100 a su caja de 50 × 10.
      expect(content.match(/ Do\b/g)).toHaveLength(1);
      expect(content).toContain("0.1 0 0 0.1 10 10 cm");
    }
    await engine.dispose();
  });

  it("inspectPdf finds a signature whose type is inherited from a parent field", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const doc = await PDFDocument.create();
    doc.addPage([100, 100]);
    const { context } = doc;
    const kid = context.register(context.obj({ V: context.obj({ Type: "Sig" }) }));
    const parent = context.register(context.obj({ FT: "Sig", Kids: [kid] }));
    doc.catalog.set(PDFName.of("AcroForm"), context.obj({ Fields: [parent] }));
    const buffer = (await doc.save()).slice().buffer;

    await expect(
      engine.inspectPdf({ tool: "inspect", documentId: "f", buffer }, ctx),
    ).resolves.toMatchObject({ signed: true });
  });

  it("mergePdfs opens an encrypted source with its password and saves without one", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const locked = await buildPdf({ encrypt: { userPassword: PDF_PASSWORD, modifying: true } });
    const restricted = await buildPdf({ encrypt: { userPassword: "", modifying: false } });

    const out = await engine.mergePdfs(
      {
        tool: "merge",
        documentId: "f",
        sources: [
          { buffer: locked, password: PDF_PASSWORD },
          { buffer: restricted, password: PDF_OWNER_PASSWORD },
        ],
      },
      ctx,
    );

    const doc = await PDFDocument.load(out.pdf);
    expect(doc.isEncrypted).toBe(false);
    expect(doc.getPageCount()).toBe(2);
  });
});
