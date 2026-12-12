/**
 * Casos de borde de los lectores de cabecera (`core/Convert_Engine.md` §6.1) y
 * de las variantes de TIFF que `utif2` no lee (§6.3). Son bytes armados a mano:
 * ninguna imagen real.
 */

import { EngineErrorCode, type EngineError } from "@anonly/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import {
  readAvifHeader,
  readBmpHeader,
  readJpegHeader,
  readPngHeader,
  readTiffHeaders,
  readWebpHeader,
} from "../image-headers.js";

import {
  buildAvif,
  buildBmp,
  buildJpeg,
  buildPng,
  buildTiff,
  buildWebp,
  ByteWriter,
  solidPixels,
} from "./fixtures/image-fixtures.js";
import { createConvertContext, decoded, inspectPdf, nativeMock } from "./fixtures/test-helpers.js";

vi.mock("../decode-native.js", () => ({ decodeNative: vi.fn(), probeNative: vi.fn() }));

function bytes(buffer: ArrayBuffer): Uint8Array {
  return new Uint8Array(buffer);
}

function raw(...values: ReadonlyArray<number | string>): Uint8Array {
  const w = new ByteWriter();
  for (const value of values) {
    if (typeof value === "string") w.ascii(value);
    else w.u8(value);
  }
  return bytes(w.toArrayBuffer());
}

describe("Convert Engine — lectores de cabecera, casos de borde", () => {
  it("PNG: rejects a wrong signature, a wrong IHDR and zero sizes; skips other chunks and non-metric pHYs", () => {
    expect(readPngHeader(raw(1, 2, 3))).toBeNull();
    const png = bytes(buildPng({ width: 5, height: 5 }));
    // Largo de IHDR distinto de 13.
    const wrongLength = png.slice();
    wrongLength[11] = 12;
    expect(readPngHeader(wrongLength)).toBeNull();
    expect(readPngHeader(bytes(buildPng({ width: 0, height: 5 })))).toBeNull();

    // Un chunk previo (tEXt) se saltea; pHYs con unidad 0 (sin unidad) no es resolución.
    const w = new ByteWriter();
    w.raw([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    w.u32(13).ascii("IHDR").u32(7).u32(9).raw([8, 2, 0, 0, 0]).u32(0);
    w.u32(4).ascii("tEXt").raw([1, 2, 3, 4]).u32(0);
    w.u32(9).ascii("pHYs").u32(1000).u32(1000).u8(0).u32(0);
    expect(readPngHeader(bytes(w.toArrayBuffer()))).toEqual({ width: 7, height: 9 });
  });

  it("JPEG: JFIF in dots per cm, JFIF without units, EXIF in cm, EXIF without unit and big endian EXIF", () => {
    const jfif = (units: number, density: number): Uint8Array => {
      const w = new ByteWriter();
      w.u16(0xffd8).u16(0xffe0).u16(16).ascii("JFIF").u8(0).u8(1).u8(1).u8(units);
      w.u16(density).u16(density).u8(0).u8(0);
      w.u16(0xffc0).u16(11).u8(8).u16(10).u16(20).u8(1).u8(1).u8(0x11).u8(0);
      return bytes(w.toArrayBuffer());
    };
    expect(readJpegHeader(jfif(2, 100))?.dpiX).toBeCloseTo(254, 5);
    expect(readJpegHeader(jfif(0, 1))).toEqual({ width: 20, height: 10 });

    const exif = (options: {
      little: boolean;
      unit?: number;
      orientation?: number;
      magic?: number;
      header?: string;
    }): Uint8Array => {
      const le = options.little;
      const body = new ByteWriter();
      body
        .ascii(le ? "II" : "MM")
        .u16(options.magic ?? 42, le)
        .u32(8, le);
      // Cuatro entradas: 274, 282, 283 y 296; los dos racionales van después del IFD.
      const rationalsAt = 8 + 2 + 4 * 12 + 4;
      body.u16(4, le);
      body
        .u16(274, le)
        .u16(3, le)
        .u32(1, le)
        .u16(options.orientation ?? 1, le)
        .u16(0, le);
      body.u16(282, le).u16(5, le).u32(1, le).u32(rationalsAt, le);
      body
        .u16(283, le)
        .u16(5, le)
        .u32(1, le)
        .u32(rationalsAt + 8, le);
      body
        .u16(296, le)
        .u16(3, le)
        .u32(1, le)
        .u16(options.unit ?? 2, le)
        .u16(0, le);
      body.u32(0, le);
      body.u32(150, le).u32(1, le).u32(150, le).u32(1, le);
      const w = new ByteWriter();
      w.u16(0xffd8);
      w.u8(0xff).u8(0xff); // relleno antes de un marcador
      w.u16(0xffe1)
        .u16(2 + 6 + body.length)
        .ascii(options.header ?? "Exif")
        .u8(0)
        .u8(0);
      w.raw(Array.from(bytes(body.toArrayBuffer())));
      w.u16(0xffc2).u16(11).u8(8).u16(30).u16(40).u8(1).u8(1).u8(0x11).u8(0);
      return bytes(w.toArrayBuffer());
    };
    // Big endian, en pulgadas.
    expect(readJpegHeader(exif({ little: false }))).toMatchObject({
      width: 40,
      height: 30,
      dpiX: 150,
      orientation: 1,
    });
    // En centímetros.
    expect(readJpegHeader(exif({ little: true, unit: 3 }))?.dpiX).toBeCloseTo(381, 5);
    // Sin unidad: no es una resolución.
    expect(readJpegHeader(exif({ little: true, unit: 1 }))?.dpiX).toBeUndefined();
    // Orientación fuera de 1 a 8 y EXIF mal formado: se ignoran.
    expect(readJpegHeader(exif({ little: true, orientation: 9 }))?.orientation).toBeUndefined();
    expect(readJpegHeader(exif({ little: true, magic: 43 }))).toEqual({ width: 40, height: 30 });
    expect(readJpegHeader(exif({ little: true, header: "Exig" }))).toEqual({
      width: 40,
      height: 30,
    });
  });

  it("JPEG: rejects a missing SOI, a lost marker sync, EOI or SOS before the frame, and empty sizes", () => {
    expect(readJpegHeader(raw(0, 0, 0))).toBeNull();
    // Pierde el hilo: un byte que no es 0xFF donde iba un marcador.
    expect(readJpegHeader(raw(0xff, 0xd8, 0x12, 0x34))).toBeNull();
    expect(readJpegHeader(raw(0xff, 0xd8, 0xff, 0xd9))).toBeNull();
    expect(readJpegHeader(raw(0xff, 0xd8, 0xff, 0xda, 0, 2))).toBeNull();
    // Un largo menor que 2.
    expect(readJpegHeader(raw(0xff, 0xd8, 0xff, 0xe0, 0, 1))).toBeNull();
    // Marcadores sin largo (TEM y RST) y después un APP sin interés.
    const withStandalone = new ByteWriter();
    withStandalone.u16(0xffd8).u16(0xff01).u16(0xffd3).u16(0xffe2).u16(4).u16(0);
    withStandalone.u16(0xffc0).u16(11).u8(8).u16(6).u16(9).u8(1).u8(1).u8(0x11).u8(0);
    expect(readJpegHeader(bytes(withStandalone.toArrayBuffer()))).toEqual({
      width: 9,
      height: 6,
    });
    expect(readJpegHeader(bytes(buildJpeg({ width: 0, height: 10 })))).toBeNull();
    // Nunca llega a un cuadro.
    expect(readJpegHeader(raw(0xff, 0xd8, 0xff, 0xe2, 0, 2))).toBeNull();
  });

  it("BMP: reads the core header, a top-down height and rejects unknown header sizes", () => {
    const core = new ByteWriter();
    core.ascii("BM").u32(26, true).u32(0, true).u32(26, true);
    core.u32(12, true).u16(30, true).u16(20, true).u16(1, true).u16(24, true);
    expect(readBmpHeader(bytes(core.toArrayBuffer()))).toEqual({ width: 30, height: 20 });
    const zeroCore = new ByteWriter();
    zeroCore.ascii("BM").u32(26, true).u32(0, true).u32(26, true);
    zeroCore.u32(12, true).u16(0, true).u16(20, true).u16(1, true).u16(24, true);
    expect(readBmpHeader(bytes(zeroCore.toArrayBuffer()))).toBeNull();

    const topDown = new ByteWriter();
    topDown.ascii("BM").u32(54, true).u32(0, true).u32(54, true);
    topDown
      .u32(40, true)
      .u32(50, true)
      .u32(-40 >>> 0, true)
      .u16(1, true)
      .u16(24, true);
    topDown.raw(new Array<number>(24).fill(0));
    expect(readBmpHeader(bytes(topDown.toArrayBuffer()))).toEqual({ width: 50, height: 40 });

    const odd = new ByteWriter();
    odd.ascii("BM").u32(54, true).u32(0, true).u32(54, true).u32(20, true);
    odd.raw(new Array<number>(40).fill(0));
    expect(readBmpHeader(bytes(odd.toArrayBuffer()))).toBeNull();
    expect(readBmpHeader(raw(1, 2))).toBeNull();
    expect(readBmpHeader(bytes(buildBmp({ width: 0, height: 5 })))).toBeNull();
  });

  it("WebP: rejects a wrong container, a bad start code or signature and unknown chunks", () => {
    expect(readWebpHeader(raw(0, 0, 0, 0))).toBeNull();
    const lossy = bytes(buildWebp({ kind: "VP8 ", width: 5, height: 5 }));
    const badStart = lossy.slice();
    badStart[23] = 0;
    expect(readWebpHeader(badStart)).toBeNull();
    const lossless = bytes(buildWebp({ kind: "VP8L", width: 5, height: 5 }));
    const badSignature = lossless.slice();
    badSignature[20] = 0;
    expect(readWebpHeader(badSignature)).toBeNull();
    const unknown = lossy.slice();
    unknown.set([0x58, 0x58, 0x58, 0x58], 12);
    expect(readWebpHeader(unknown)).toBeNull();
    expect(readWebpHeader(bytes(buildWebp({ kind: "VP8 ", width: 0, height: 5 })))).toBeNull();
  });

  it("AVIF: compatible brands, boxes with large or open size, version 1 boxes and fallbacks", () => {
    // Una marca compatible (`avis`) y no la principal.
    const compat = new ByteWriter();
    const ftyp = new ByteWriter().ascii("mif1").u32(0).ascii("avis");
    compat.u32(ftyp.length + 8).ascii("ftyp");
    compat.raw(Array.from(bytes(ftyp.toArrayBuffer())));
    const base = bytes(buildAvif({ primary: { width: 30, height: 20 } }));
    const baseAfterFtyp = base.slice(20); // sin su ftyp (8 de caja y 12 de cuerpo)
    const rebuilt = new Uint8Array(compat.length + baseAfterFtyp.length);
    rebuilt.set(bytes(compat.toArrayBuffer()), 0);
    rebuilt.set(baseAfterFtyp, compat.length);
    expect(readAvifHeader(rebuilt)).toEqual({ width: 30, height: 20 });

    // Sin ftyp, sin meta, sin iprp o sin ipco.
    expect(readAvifHeader(raw(0, 0, 0, 8, "free"))).toBeNull();
    const onlyFtyp = bytes(buildAvif({ primary: { width: 3, height: 3 } })).slice(0, 20);
    expect(readAvifHeader(onlyFtyp)).toBeNull();

    const meta = (children: ByteWriter): Uint8Array => {
      const out = new ByteWriter();
      const ftypBox = new ByteWriter().u32(16).ascii("ftyp").ascii("avif").u32(0);
      out.raw(Array.from(bytes(ftypBox.toArrayBuffer())));
      const body = new ByteWriter().u32(0);
      body.raw(Array.from(bytes(children.toArrayBuffer())));
      out.u32(body.length + 8).ascii("meta");
      out.raw(Array.from(bytes(body.toArrayBuffer())));
      return bytes(out.toArrayBuffer());
    };
    const box = (type: string, body: ByteWriter): ByteWriter =>
      new ByteWriter()
        .u32(body.length + 8)
        .ascii(type)
        .raw(Array.from(bytes(body.toArrayBuffer())));
    expect(readAvifHeader(meta(new ByteWriter()))).toBeNull();
    expect(readAvifHeader(meta(box("iprp", new ByteWriter())))).toBeNull();
    // ispe con tamaño cero.
    const ispe = (width: number, height: number): ByteWriter =>
      box("ispe", new ByteWriter().u32(0).u32(width).u32(height));
    const zero = box("iprp", box("ipco", ispe(0, 0)));
    expect(readAvifHeader(meta(zero))).toBeNull();

    // Sin pitm ni ipma: la primera ispe. Con pitm v1 e ipma v1 de índices anchos: la del primario.
    const withoutMapping = box("iprp", box("ipco", ispe(11, 12)));
    expect(readAvifHeader(meta(withoutMapping))).toEqual({ width: 11, height: 12 });

    const pitmV1 = box("pitm", new ByteWriter().u8(1).u8(0).u8(0).u8(0).u32(7));
    const ipmaV1 = box(
      "ipma",
      new ByteWriter()
        .u8(1)
        .u8(0)
        .u8(0)
        .u8(1) // flags: índices de 15 bits
        .u32(2)
        .u32(3) // ítem 3 (otro): propiedad 1
        .u8(1)
        .u16(1)
        .u32(7) // ítem 7 (primario): propiedad 2
        .u8(1)
        .u16(0x8002),
    );
    const wide = new ByteWriter();
    wide.raw(Array.from(bytes(pitmV1.toArrayBuffer())));
    wide.raw(
      Array.from(
        bytes(
          box(
            "iprp",
            new ByteWriter()
              .raw(
                Array.from(
                  bytes(
                    box(
                      "ipco",
                      new ByteWriter()
                        .raw(Array.from(bytes(ispe(1, 1).toArrayBuffer())))
                        .raw(Array.from(bytes(ispe(70, 80).toArrayBuffer()))),
                    ).toArrayBuffer(),
                  ),
                ),
              )
              .raw(Array.from(bytes(ipmaV1.toArrayBuffer()))),
          ).toArrayBuffer(),
        ),
      ),
    );
    expect(readAvifHeader(meta(wide))).toEqual({ width: 70, height: 80 });

    // Una caja con tamaño 0 (hasta el final) y otra con largesize.
    const open = bytes(buildAvif({ primary: { width: 9, height: 9 } }));
    const metaStart = 20;
    const largeSize = new ByteWriter();
    largeSize.raw(Array.from(open.slice(0, metaStart)));
    const metaBox = open.slice(metaStart);
    largeSize
      .u32(1)
      .ascii("meta")
      .u32(0)
      .u32(metaBox.length + 8);
    largeSize.raw(Array.from(metaBox.slice(8)));
    expect(readAvifHeader(bytes(largeSize.toArrayBuffer()))).toEqual({ width: 9, height: 9 });
    const zeroSize = new ByteWriter();
    zeroSize.raw(Array.from(open.slice(0, metaStart)));
    zeroSize.u32(0).ascii("meta");
    zeroSize.raw(Array.from(metaBox.slice(8)));
    expect(readAvifHeader(bytes(zeroSize.toArrayBuffer()))).toEqual({ width: 9, height: 9 });
  });

  it("TIFF: big endian, a loop in the chain, an out of range IFD, a page limit and odd tag types", () => {
    // Big endian, una página con ancho y alto en SHORT.
    const be = new ByteWriter();
    be.ascii("MM").u16(42).u32(8);
    be.u16(3).u16(256).u16(3).u32(1).u16(6).u16(0);
    be.u16(257).u16(3).u32(1).u16(4).u16(0);
    be.u16(282)
      .u16(5)
      .u32(1)
      .u32(8 + 2 + 3 * 12 + 4);
    be.u32(0);
    be.u32(72).u32(0); // denominador 0: no es resolución
    expect(readTiffHeaders(bytes(be.toArrayBuffer()))).toEqual([
      { width: 6, height: 4, ifdIndex: 0 },
    ]);

    // Una cadena que vuelve sobre sí misma termina.
    const loop = bytes(
      buildTiff([{ width: 4, height: 3, samples: 1, pixels: solidPixels(4, 3, [1]) }]),
    );
    const view = new DataView(loop.buffer);
    const ifdOffset = 8 + 12 + (12 % 2);
    const entries = view.getUint16(ifdOffset, true);
    view.setUint32(ifdOffset + 2 + entries * 12, ifdOffset, true);
    expect(readTiffHeaders(loop)).toHaveLength(1);

    // Un IFD que apunta afuera del archivo.
    const outside = bytes(
      buildTiff([{ width: 4, height: 3, samples: 1, pixels: solidPixels(4, 3, [1]) }]),
    );
    new DataView(outside.buffer).setUint32(4, 100_000, true);
    expect(() => readTiffHeaders(outside)).toThrow(RangeError);

    // El límite de páginas corta la cadena una después del tope.
    const many = bytes(
      buildTiff(
        [1, 2, 3, 4].map(() => ({
          width: 4,
          height: 3,
          samples: 1 as const,
          pixels: solidPixels(4, 3, [1]),
        })),
      ),
    );
    expect(readTiffHeaders(many, 2)).toHaveLength(3);
    expect(readTiffHeaders(raw(1, 2, 3, 4, 5, 6, 7, 8))).toBeNull();
    // Un IFD sin ancho y alto no es una página.
    const noSize = new ByteWriter();
    noSize.ascii("II").u16(42, true).u32(8, true);
    noSize
      .u16(1, true)
      .u16(259, true)
      .u16(3, true)
      .u32(1, true)
      .u16(1, true)
      .u16(0, true)
      .u32(0, true);
    expect(readTiffHeaders(bytes(noSize.toArrayBuffer()))).toBeNull();
    // Una etiqueta de ancho con un tipo que no se lee (ASCII).
    const oddType = new ByteWriter();
    oddType.ascii("II").u16(42, true).u32(8, true);
    oddType.u16(1, true).u16(256, true).u16(2, true).u32(1, true).u32(0, true).u32(0, true);
    expect(readTiffHeaders(bytes(oddType.toArrayBuffer()))).toBeNull();
  });
});

describe("Convert Engine — variantes de TIFF que utif2 no lee", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nativeMock.decodeNative.mockImplementation(() => Promise.resolve(decoded(4, 3)));
  });

  async function failureOf(tiff: ArrayBuffer): Promise<EngineError> {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    try {
      await engine.convertImage({ documentId: "doc-v", buffer: tiff, sourceFormat: "tiff" }, ctx);
    } catch (err: unknown) {
      return err as EngineError;
    }
    throw new Error("se esperaba un rechazo");
  }

  it("rejects an unknown compression, separate planes, an unknown color model and a wrong CMYK", async () => {
    const pixels = solidPixels(4, 3, [9]);
    const rgb = solidPixels(4, 3, [9, 9, 9]);
    const variants: ReadonlyArray<ArrayBuffer> = [
      buildTiff([{ width: 4, height: 3, samples: 1, pixels, compression: 99 }]),
      buildTiff([{ width: 4, height: 3, samples: 3, pixels: rgb, planarConfig: 2 }]),
      // YCbCr sin JPEG: `utif2` no lo convierte.
      buildTiff([{ width: 4, height: 3, samples: 3, pixels: rgb, photometric: 6 }]),
      // CMYK de 16 bits y con tres muestras.
      buildTiff([
        {
          width: 4,
          height: 3,
          samples: 4,
          pixels: solidPixels(4, 3, [1, 2, 3, 4]),
          photometric: 5,
          bitsPerSample: 16,
        },
      ]),
      buildTiff([{ width: 4, height: 3, samples: 3, pixels: rgb, photometric: 5 }]),
    ];
    for (const tiff of variants) {
      const err = await failureOf(tiff);
      expect(err.code).toBe(EngineErrorCode.IMAGE_DECODE_FAILED);
      expect(err.details).toEqual({ pageIndex: 0 });
    }
  });

  it("flattens an associated alpha on white and reads gray with an extra sample", async () => {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const pixels = new Uint8Array([100, 0, 0, 128, 0, 0, 0, 0]);
    const out = await engine.convertImage(
      {
        documentId: "doc-a",
        buffer: buildTiff([
          { width: 2, height: 1, samples: 4, photometric: 2, pixels, extraSamples: 1 },
        ]),
        sourceFormat: "tiff",
      },
      ctx,
    );
    expect(out.pageCount).toBe(1);
    // Premultiplicado: color + (255 − alfa). Alfa 0 es blanco.
    const [page] = await inspectPdf(out.pdf);
    expect([...(page?.images[0]?.data ?? [])]).toEqual([227, 127, 127, 255, 255, 255]);
  });
});
