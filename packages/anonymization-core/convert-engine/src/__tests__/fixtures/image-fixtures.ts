/**
 * Imágenes sintéticas, generadas en memoria, para los tests del Convert Engine
 * (`Convert_Engine.md` §14): solo cabeceras y bytes mínimos, con datos
 * inventados. Nada sale de un documento ni de una foto reales.
 *
 * Los lectores de cabecera, `utif2`, `@cantoo/pdf-lib` y el armado del PDF
 * corren sin mock; lo único que se mockea es `decode-native.ts` (§14).
 */

export class ByteWriter {
  private bytes: number[] = [];

  get length(): number {
    return this.bytes.length;
  }

  u8(value: number): this {
    this.bytes.push(value & 0xff);
    return this;
  }

  u16(value: number, little = false): this {
    return little ? this.u8(value).u8(value >> 8) : this.u8(value >> 8).u8(value);
  }

  u32(value: number, little = false): this {
    if (little) return this.u16(value & 0xffff, true).u16(Math.floor(value / 65536), true);
    return this.u16(Math.floor(value / 65536)).u16(value & 0xffff);
  }

  ascii(text: string): this {
    for (const char of text) this.u8(char.charCodeAt(0));
    return this;
  }

  raw(values: ArrayLike<number>): this {
    for (let i = 0; i < values.length; i += 1) this.u8(values[i] ?? 0);
    return this;
  }

  patchU32(at: number, value: number, little = false): void {
    const patch = new ByteWriter().u32(value, little);
    patch.bytes.forEach((byte, i) => {
      this.bytes[at + i] = byte;
    });
  }

  toArrayBuffer(): ArrayBuffer {
    const out = new ArrayBuffer(this.bytes.length);
    new Uint8Array(out).set(this.bytes);
    return out;
  }
}

// ─── PNG ───

export function buildPng(options: { width: number; height: number; dpi?: number }): ArrayBuffer {
  const w = new ByteWriter();
  w.raw([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  w.u32(13).ascii("IHDR").u32(options.width).u32(options.height).raw([8, 2, 0, 0, 0]).u32(0);
  if (options.dpi !== undefined) {
    const perMeter = Math.round(options.dpi / 0.0254);
    w.u32(9).ascii("pHYs").u32(perMeter).u32(perMeter).u8(1).u32(0);
  }
  w.u32(0).ascii("IDAT").u32(0);
  w.u32(0).ascii("IEND").u32(0);
  return w.toArrayBuffer();
}

// ─── JPEG ───

export interface JpegOptions {
  readonly width: number;
  readonly height: number;
  /** JFIF con densidad en puntos por pulgada. */
  readonly jfifDpi?: number;
  /** EXIF (APP1) con la orientación y/o la resolución en puntos por pulgada. */
  readonly exif?: { readonly orientation?: number; readonly dpi?: number };
  /** `SOF9` (aritmético) en vez de `SOF0`. */
  readonly arithmetic?: boolean;
  readonly components?: 1 | 3 | 4;
}

function exifSegment(exif: { orientation?: number; dpi?: number }): ByteWriter {
  const little = true;
  const body = new ByteWriter();
  body.ascii("II").u16(42, little).u32(8, little);
  const entries: Array<{ tag: number; type: number; value: number }> = [];
  if (exif.dpi !== undefined) {
    entries.push({ tag: 282, type: 5, value: 0 }, { tag: 283, type: 5, value: 0 });
  }
  if (exif.dpi !== undefined) entries.push({ tag: 296, type: 3, value: 2 });
  if (exif.orientation !== undefined) entries.push({ tag: 274, type: 3, value: exif.orientation });
  entries.sort((a, b) => a.tag - b.tag);
  const rationalsAt = 8 + 2 + entries.length * 12 + 4;
  body.u16(entries.length, little);
  let rationalIndex = 0;
  for (const entry of entries) {
    body.u16(entry.tag, little).u16(entry.type, little).u32(1, little);
    if (entry.type === 5) {
      body.u32(rationalsAt + rationalIndex * 8, little);
      rationalIndex += 1;
    } else {
      body.u16(entry.value, little).u16(0, little);
    }
  }
  body.u32(0, little);
  if (exif.dpi !== undefined) {
    body.u32(exif.dpi, little).u32(1, little).u32(exif.dpi, little).u32(1, little);
  }
  const out = new ByteWriter();
  out.ascii("Exif").u8(0).u8(0);
  out.raw(Array.from(new Uint8Array(body.toArrayBuffer())));
  return out;
}

export function buildJpeg(options: JpegOptions): ArrayBuffer {
  const w = new ByteWriter();
  w.u16(0xffd8);
  if (options.jfifDpi !== undefined) {
    w.u16(0xffe0).u16(16).ascii("JFIF").u8(0).u8(1).u8(1).u8(1);
    w.u16(options.jfifDpi).u16(options.jfifDpi).u8(0).u8(0);
  }
  if (options.exif !== undefined) {
    const exif = exifSegment(options.exif);
    w.u16(0xffe1).u16(exif.length + 2);
    w.raw(Array.from(new Uint8Array(exif.toArrayBuffer())));
  }
  const components = options.components ?? 3;
  w.u16(options.arithmetic === true ? 0xffc9 : 0xffc0);
  w.u16(8 + components * 3).u8(8).u16(options.height).u16(options.width).u8(components);
  for (let c = 0; c < components; c += 1) w.u8(c + 1).u8(0x11).u8(0);
  w.u16(0xffda).u16(2 + 1 + components * 2 + 3).u8(components);
  for (let c = 0; c < components; c += 1) w.u8(c + 1).u8(0);
  w.u8(0).u8(63).u8(0);
  w.raw([0x12, 0x34, 0x56]);
  w.u16(0xffd9);
  return w.toArrayBuffer();
}

// ─── GIF, BMP, WebP ───

export function buildGif(options: { width: number; height: number }): ArrayBuffer {
  const w = new ByteWriter();
  w.ascii("GIF89a").u16(options.width, true).u16(options.height, true).u8(0).u8(0).u8(0);
  w.u8(0x3b);
  return w.toArrayBuffer();
}

export function buildBmp(options: { width: number; height: number; dpi?: number }): ArrayBuffer {
  const w = new ByteWriter();
  w.ascii("BM").u32(54, true).u32(0, true).u32(54, true);
  w.u32(40, true).u32(options.width, true).u32(options.height, true).u16(1, true).u16(24, true);
  const perMeter = options.dpi === undefined ? 0 : Math.round(options.dpi / 0.0254);
  w.u32(0, true).u32(0, true).u32(perMeter, true).u32(perMeter, true).u32(0, true).u32(0, true);
  return w.toArrayBuffer();
}

export function buildWebp(options: {
  kind: "VP8 " | "VP8L" | "VP8X";
  width: number;
  height: number;
}): ArrayBuffer {
  const w = new ByteWriter();
  w.ascii("RIFF").u32(0, true).ascii("WEBP").ascii(options.kind).u32(10, true);
  if (options.kind === "VP8 ") {
    w.raw([0, 0, 0, 0x9d, 0x01, 0x2a]).u16(options.width, true).u16(options.height, true);
  } else if (options.kind === "VP8L") {
    const bits = (options.width - 1) | ((options.height - 1) << 14);
    w.u8(0x2f).u32(bits >>> 0, true).raw([0, 0, 0, 0, 0]);
  } else {
    w.u32(0, true);
    const width = options.width - 1;
    const height = options.height - 1;
    w.u8(width).u8(width >> 8).u8(width >> 16).u8(height).u8(height >> 8).u8(height >> 16);
  }
  return w.toArrayBuffer();
}

// ─── AVIF ───

function box(type: string, body: ByteWriter): ByteWriter {
  const out = new ByteWriter();
  out.u32(body.length + 8).ascii(type);
  out.raw(Array.from(new Uint8Array(body.toArrayBuffer())));
  return out;
}

function concat(...parts: ByteWriter[]): ByteWriter {
  const out = new ByteWriter();
  for (const part of parts) out.raw(Array.from(new Uint8Array(part.toArrayBuffer())));
  return out;
}

/** AVIF con dos propiedades `ispe`: la primera para un ítem 2 (miniatura) y la segunda para el ítem primario (1). */
export function buildAvif(options: {
  primary: { width: number; height: number };
  other?: { width: number; height: number };
  brand?: string;
}): ArrayBuffer {
  const ftyp = box(
    "ftyp",
    new ByteWriter().ascii(options.brand ?? "avif").u32(0).ascii(options.brand ?? "avif"),
  );
  const other = options.other ?? { width: 64, height: 64 };
  const ispe = (size: { width: number; height: number }): ByteWriter =>
    box("ispe", new ByteWriter().u32(0).u32(size.width).u32(size.height));
  // Propiedad 1 = la del ítem no primario, propiedad 2 = la del primario.
  const ipco = box("ipco", concat(ispe(other), ispe(options.primary)));
  const ipma = box(
    "ipma",
    new ByteWriter()
      .u32(0)
      .u32(2)
      .u16(2)
      .u8(1)
      .u8(1)
      .u16(1)
      .u8(1)
      .u8(2),
  );
  const iprp = box("iprp", concat(ipco, ipma));
  const pitm = box("pitm", new ByteWriter().u32(0).u16(1));
  const meta = box("meta", concat(new ByteWriter().u32(0), pitm, iprp));
  return concat(ftyp, meta).toArrayBuffer();
}

// ─── TIFF (clásico, little endian, sin compresión) ───

export interface TiffPageSpec {
  readonly width: number;
  readonly height: number;
  /** 1 gris, 3 RGB, 4 CMYK (o RGBA con `extraSamples`). */
  readonly samples: 1 | 3 | 4;
  /** 0, 1, 2 o 5. Por defecto 1 con 1 muestra, 5 con 4 muestras sin `extraSamples`, 2 si no. */
  readonly photometric?: number;
  /** Bytes de píxeles, en orden de filas, `width × height × samples`. */
  readonly pixels: Uint8Array;
  readonly orientation?: number;
  /** Código de compresión (259). Por defecto 1, sin compresión; uno desconocido no se puede leer. */
  readonly compression?: number;
  /** `PlanarConfiguration` (284): 1 intercalado (default), 2 planos separados. */
  readonly planarConfig?: number;
  /** Bits por muestra (258). Por defecto 8. */
  readonly bitsPerSample?: number;
  /** Resolución en puntos por pulgada (unidad 2), o en la unidad dada. */
  readonly dpi?: number;
  readonly resolutionUnit?: number;
  /** `NewSubfileType` (254). 1 = miniatura. */
  readonly newSubfileType?: number;
  /** `ExtraSamples` (338): 1 alfa asociado, 2 no asociado, 0 sin especificar. */
  readonly extraSamples?: number;
  /** Un `SubIFD` (etiqueta 330) con una imagen: cuelga de la página y no es parte de la cadena principal. */
  readonly subImage?: { readonly width: number; readonly height: number };
}

interface TiffEntry {
  readonly tag: number;
  readonly type: 3 | 4 | 5;
  readonly values: ReadonlyArray<number>;
}

const TIFF_TYPE_SIZE = { 3: 2, 4: 4, 5: 8 } as const;

export function buildTiff(pages: ReadonlyArray<TiffPageSpec>): ArrayBuffer {
  const w = new ByteWriter();
  w.ascii("II").u16(42, true).u32(8, true);
  // El primer "siguiente IFD" es el offset de la cabecera (posición 4).
  let previousNextField: number | undefined = 4;
  for (const page of pages) {
    const stripOffset = w.length;
    w.raw(page.pixels);
    if (w.length % 2 === 1) w.u8(0);
    const ifdOffset = w.length;
    if (previousNextField !== undefined) w.patchU32(previousNextField, ifdOffset, true);

    const photometric =
      page.photometric ??
      (page.samples === 1 ? 1 : page.samples === 4 && page.extraSamples === undefined ? 5 : 2);
    const entries: TiffEntry[] = [
      { tag: 256, type: 4, values: [page.width] },
      { tag: 257, type: 4, values: [page.height] },
      {
        tag: 258,
        type: 3,
        values: Array.from({ length: page.samples }, () => page.bitsPerSample ?? 8),
      },
      { tag: 259, type: 3, values: [page.compression ?? 1] },
      { tag: 262, type: 3, values: [photometric] },
      { tag: 273, type: 4, values: [stripOffset] },
      { tag: 277, type: 3, values: [page.samples] },
      { tag: 278, type: 4, values: [page.height] },
      { tag: 279, type: 4, values: [page.pixels.length] },
      { tag: 284, type: 3, values: [page.planarConfig ?? 1] },
    ];
    if (page.newSubfileType !== undefined) {
      entries.push({ tag: 254, type: 4, values: [page.newSubfileType] });
    }
    if (page.orientation !== undefined) {
      entries.push({ tag: 274, type: 3, values: [page.orientation] });
    }
    if (page.dpi !== undefined) {
      entries.push(
        { tag: 282, type: 5, values: [page.dpi, 1] },
        { tag: 283, type: 5, values: [page.dpi, 1] },
        { tag: 296, type: 3, values: [page.resolutionUnit ?? 2] },
      );
    }
    if (page.extraSamples !== undefined) {
      entries.push({ tag: 338, type: 3, values: [page.extraSamples] });
    }
    if (page.subImage !== undefined) entries.push({ tag: 330, type: 4, values: [0] });
    entries.sort((a, b) => a.tag - b.tag);

    const extrasStart = ifdOffset + 2 + entries.length * 12 + 4;
    const extras = new ByteWriter();
    w.u16(entries.length, true);
    for (const entry of entries) {
      const count = entry.type === 5 ? entry.values.length / 2 : entry.values.length;
      const size = TIFF_TYPE_SIZE[entry.type] * count;
      w.u16(entry.tag, true).u16(entry.type, true).u32(count, true);
      if (size <= 4) {
        const inline = new ByteWriter();
        for (const value of entry.values) {
          if (entry.type === 3) inline.u16(value, true);
          else inline.u32(value, true);
        }
        while (inline.length < 4) inline.u8(0);
        w.raw(Array.from(new Uint8Array(inline.toArrayBuffer())));
      } else {
        w.u32(extrasStart + extras.length, true);
        for (const value of entry.values) {
          if (entry.type === 3) extras.u16(value, true);
          else extras.u32(value, true);
        }
      }
    }
    previousNextField = w.length;
    w.u32(0, true);
    w.raw(Array.from(new Uint8Array(extras.toArrayBuffer())));
    if (page.subImage !== undefined) {
      const subIfdOffset = w.length;
      w.u16(2, true);
      w.u16(256, true).u16(4, true).u32(1, true).u32(page.subImage.width, true);
      w.u16(257, true).u16(4, true).u32(1, true).u32(page.subImage.height, true);
      w.u32(0, true);
      const index = entries.findIndex((entry) => entry.tag === 330);
      w.patchU32(ifdOffset + 2 + index * 12 + 8, subIfdOffset, true);
    }
  }
  return w.toArrayBuffer();
}

/** Píxeles RGB de un color liso. */
export function solidPixels(
  width: number,
  height: number,
  color: ReadonlyArray<number>,
): Uint8Array {
  const out = new Uint8Array(width * height * color.length);
  for (let i = 0; i < width * height; i += 1) {
    color.forEach((value, c) => {
      out[i * color.length + c] = value;
    });
  }
  return out;
}
