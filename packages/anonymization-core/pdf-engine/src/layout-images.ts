/**
 * Las imágenes de `readLayout` (PDF_Engine.md §6.1, punto 5): de lo que pdf.js
 * decodificó a una imagen derecha, recortada y con 220 ppp como máximo. El
 * dibujo y la codificación van detrás de `LayoutImageCodec`, para poder
 * probarlos en Node.
 */
import type { BoundingBox, EncodedPageImage } from "@anonly/shared";
import type { PDFPageProxy } from "pdfjs-dist";

import { composeMatrix, isRecord, type Matrix2D } from "./glyph-flow.js";
import { toHex, type Rgb } from "./layout-geometry.js";
import type { ImagePaint } from "./layout-walk.js";

const MAX_PIXELS_PER_POINT = 220 / 72;
const MAX_PNG_COLORS = 256;
const JPEG_QUALITY = 0.9;

export interface PixelImage {
  /** RGBA, 4 bytes por píxel, de arriba hacia abajo. */
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface EncodeRequest {
  readonly source: PixelImage;
  /** Lleva un píxel de `source` (origen arriba a la izquierda) a la imagen de salida. */
  readonly matrix: Matrix2D;
  readonly width: number;
  readonly height: number;
  /** Lo que se dibujó encima, en píxeles de la salida y en orden. */
  readonly covers: ReadonlyArray<{ readonly rect: BoundingBox; readonly color: string }>;
  readonly format: "png" | "jpeg";
  readonly quality: number;
}

export interface LayoutImageCodec {
  encode(request: EncodeRequest): Promise<EncodedPageImage>;
  /** Los píxeles de un `ImageBitmap`, cuando pdf.js no los da sueltos. */
  readPixels(bitmap: unknown, width: number, height: number): PixelImage | undefined;
}

// Los píxeles van y vuelven enteros: en la placa de video serían una copia más.
function context2d(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
  return context;
}

/** Suelta los píxeles ya, sin esperar al recolector (ADR-261 §1). */
function release(canvas: OffscreenCanvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

export const offscreenImageCodec: LayoutImageCodec = {
  async encode({ source, matrix, width, height, covers, format, quality }) {
    const input = new OffscreenCanvas(source.width, source.height);
    const pixels = context2d(input).createImageData(source.width, source.height);
    pixels.data.set(source.data);
    context2d(input).putImageData(pixels, 0, 0);
    const output = new OffscreenCanvas(width, height);
    const context = context2d(output);
    if (format === "jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    context.setTransform(...matrix);
    context.drawImage(input, 0, 0);
    release(input);
    context.setTransform(1, 0, 0, 1, 0, 0);
    for (const { rect, color } of covers) {
      context.fillStyle = color;
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    let blob: Blob;
    try {
      blob = await output.convertToBlob({ type: `image/${format}`, quality });
    } finally {
      release(output);
    }
    return { bytes: await blob.arrayBuffer(), format, widthPx: width, heightPx: height };
  },
  readPixels(bitmap, width, height) {
    const canvas = new OffscreenCanvas(width, height);
    const context = context2d(canvas);
    context.drawImage(bitmap as ImageBitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    release(canvas);
    return { data, width, height };
  },
};

function objectOf(page: PDFPageProxy, id: string): Promise<unknown> {
  const store = id.startsWith("g_") ? page.commonObjs : page.objs;
  if (store.has(id)) return Promise.resolve(store.get(id) as unknown);
  return new Promise((resolve) => {
    store.get(id, resolve);
  });
}

interface RawImage {
  readonly image: Readonly<Record<string, unknown>>;
  readonly width: number;
  readonly height: number;
  readonly mask: boolean;
}

async function rawImageOf(page: PDFPageProxy, paint: ImagePaint): Promise<RawImage | undefined> {
  const { source } = paint;
  const mask = "mask" in source;
  let image: unknown;
  if ("id" in source) image = await objectOf(page, source.id);
  else if ("inline" in source) image = source.inline;
  else if (isRecord(source.mask) && typeof source.mask["data"] === "string") {
    const stored = await objectOf(page, source.mask["data"]);
    image =
      isRecord(stored) && (stored["data"] !== undefined || stored["bitmap"] !== undefined)
        ? { ...source.mask, data: stored["data"], bitmap: stored["bitmap"] }
        : { ...source.mask, data: stored };
  } else image = source.mask;
  if (!isRecord(image)) return undefined;
  const { width, height } = image;
  if (typeof width !== "number" || typeof height !== "number" || width < 1 || height < 1) {
    return undefined;
  }
  return { image, width, height, mask };
}

const bytesOf = (value: unknown): Uint8Array | Uint8ClampedArray | undefined =>
  value instanceof Uint8Array || value instanceof Uint8ClampedArray ? value : undefined;

/** Una máscara de un color: el bit en 0 pinta, el bit en 1 deja ver lo de abajo. */
function maskPixels(raw: RawImage, bits: Uint8Array | Uint8ClampedArray, color: Rgb): PixelImage {
  const { width, height } = raw;
  const stride = (width + 7) >> 3;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const set = ((bits[y * stride + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
      const at = (y * width + x) * 4;
      data[at] = color[0];
      data[at + 1] = color[1];
      data[at + 2] = color[2];
      data[at + 3] = set === 1 ? 0 : 255;
    }
  }
  return { data, width, height };
}

/** RGBA de una imagen decodificada por pdf.js: gris de 1 bit (1), RGB (2) o RGBA (3). */
function rgbaPixels(raw: RawImage, bytes: Uint8Array | Uint8ClampedArray): PixelImage | undefined {
  const { width, height, image } = raw;
  const kind = image["kind"];
  const data = new Uint8ClampedArray(width * height * 4);
  if (kind === 3) data.set(bytes.subarray(0, data.length));
  else if (kind === 2) {
    for (let from = 0, to = 0; to < data.length; from += 3, to += 4) {
      data[to] = bytes[from] ?? 0;
      data[to + 1] = bytes[from + 1] ?? 0;
      data[to + 2] = bytes[from + 2] ?? 0;
      data[to + 3] = 255;
    }
  } else if (kind === 1) {
    const stride = (width + 7) >> 3;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = ((bytes[y * stride + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1 ? 255 : 0;
        data.set([value, value, value, 255], (y * width + x) * 4);
      }
    }
  } else return undefined;
  return { data, width, height };
}

function pixelsOfRaw(raw: RawImage, color: Rgb, codec: LayoutImageCodec): PixelImage | undefined {
  const bytes = bytesOf(raw.image["data"]);
  if (bytes !== undefined) {
    return raw.mask ? maskPixels(raw, bytes, color) : rgbaPixels(raw, bytes);
  }
  if (raw.image["bitmap"] === undefined) return undefined;
  const read = codec.readPixels(raw.image["bitmap"], raw.width, raw.height);
  if (read === undefined || !raw.mask) return read;
  const data = new Uint8ClampedArray(read.data);
  for (let at = 0; at < data.length; at += 4) data.set(color, at);
  return { ...read, data };
}

const hasTransparency = ({ data }: PixelImage): boolean => {
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return true;
  return false;
};

/** `true` si la imagen tapa del todo lo que tiene debajo. Una máscara nunca. */
export async function isOpaqueImage(
  page: PDFPageProxy,
  paint: ImagePaint,
  codec: LayoutImageCodec,
): Promise<boolean> {
  if (!paint.plain || !paint.exactClip) return false;
  const [a, b, c, d] = paint.matrix;
  if (!((Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6) || (Math.abs(a) < 1e-6 && Math.abs(d) < 1e-6))) {
    return false;
  }
  const raw = await rawImageOf(page, paint);
  if (raw === undefined || raw.mask) return false;
  const kind = raw.image["kind"];
  if (kind === 1 || kind === 2) return true;
  const pixels = pixelsOfRaw(raw, paint.color, codec);
  return pixels !== undefined && !hasTransparency(pixels);
}

function croppedPixels(pixels: PixelImage, crop: NonNullable<ImagePaint["crop"]>): PixelImage {
  const data = new Uint8ClampedArray(crop.w * crop.h * 4);
  for (let y = 0; y < crop.h; y += 1) {
    const from = ((crop.y + y) * pixels.width + crop.x) * 4;
    data.set(pixels.data.subarray(from, from + crop.w * 4), y * crop.w * 4);
  }
  return { data, width: crop.w, height: crop.h };
}

function fewColors({ data }: PixelImage): boolean {
  const colors = new Set<number>();
  for (let at = 0; at < data.length; at += 4) {
    colors.add(((data[at] ?? 0) << 16) | ((data[at + 1] ?? 0) << 8) | (data[at + 2] ?? 0));
    if (colors.size > MAX_PNG_COLORS) return false;
  }
  return true;
}

/** Un rectángulo opaco dibujado sobre una imagen, en puntos de la página. */
export interface ImageCover {
  readonly rect: BoundingBox;
  readonly color: Rgb;
}

/** La imagen como se ve en `visible` (la parte que deja el recorte), con lo que la tapa. */
export async function renderImage(
  page: PDFPageProxy,
  paint: ImagePaint,
  visible: BoundingBox,
  codec: LayoutImageCodec,
  covers: ReadonlyArray<ImageCover> = [],
): Promise<EncodedPageImage | undefined> {
  const raw = await rawImageOf(page, paint);
  if (raw === undefined) return undefined;
  let pixels = pixelsOfRaw(raw, paint.color, codec);
  if (pixels === undefined) return undefined;
  if (paint.crop !== undefined) pixels = croppedPixels(pixels, paint.crop);

  const [a, b, c, d] = paint.matrix;
  const density = Math.max(pixels.width / Math.hypot(a, b), pixels.height / Math.hypot(c, d));
  const scale = Math.min(MAX_PIXELS_PER_POINT, density);
  const width = Math.max(1, Math.round(visible.width * scale));
  const height = Math.max(1, Math.round(visible.height * scale));
  const sx = width / visible.width;
  const sy = height / visible.height;
  const toOutput: Matrix2D = [sx, 0, 0, sy, -visible.x * sx, -visible.y * sy];
  // La fila 0 de la imagen es el borde de arriba del cuadrado unidad.
  const toUnit: Matrix2D = [1 / pixels.width, 0, 0, -1 / pixels.height, 0, 1];
  const matrix = composeMatrix(composeMatrix(toOutput, paint.matrix), toUnit);
  const upright =
    (Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6) || (Math.abs(a) < 1e-6 && Math.abs(d) < 1e-6);
  const format = !upright || hasTransparency(pixels) || fewColors(pixels) ? "png" : "jpeg";
  return codec.encode({
    source: pixels,
    matrix,
    width,
    height,
    // Hacia afuera, al píxel entero: un borde suavizado dejaría ver lo tapado.
    covers: covers.map(({ rect, color }) => {
      const x = Math.floor((rect.x - visible.x) * sx);
      const y = Math.floor((rect.y - visible.y) * sy);
      return {
        rect: {
          x,
          y,
          width: Math.ceil((rect.x + rect.width - visible.x) * sx) - x,
          height: Math.ceil((rect.y + rect.height - visible.y) * sy) - y,
        },
        color: toHex(color),
      };
    }),
    format,
    quality: JPEG_QUALITY,
  });
}
