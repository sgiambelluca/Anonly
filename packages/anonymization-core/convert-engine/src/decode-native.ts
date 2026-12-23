/**
 * La frontera con el navegador (`core/Convert_Engine.md` §6.2): `createImageBitmap`
 * y `OffscreenCanvas`. Es el **único** módulo del paquete que las toca, y los
 * tests de Node lo mockean, como `pdf-engine` mockea `pdfjs-dist`.
 *
 * Chromium aplica la orientación EXIF y, de un GIF o un WebP animado, entrega
 * el primer cuadro (`Spike_Imagenes` §1 a §3). No se pasa ninguna opción de
 * orientación: `imageOrientation: "none"` no la desactiva (Chrome 152).
 */

import type { BoundingBox, EncodedPageImage } from "@anonly/shared";

import type { ImageSourceFormat } from "./convert.types.js";

type NativeFormat = Exclude<ImageSourceFormat, "tiff">;

const MIME_BY_FORMAT: Readonly<Record<NativeFormat, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
};

export interface NativeProbe {
  readonly width: number;
  readonly height: number;
}

/** Píxeles RGBA de la imagen decodificada, aplanados sobre blanco. */
export interface DecodedPixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

/**
 * Decodifica la imagen **sin leer sus píxeles**: confirma que Chromium la lee
 * y devuelve su tamaño final. Es lo que descarta un JPEG aritmético antes de
 * pasarlo tal cual (ADR-239 §5). Lanza lo que lance `createImageBitmap`.
 */
export async function probeNative(buffer: ArrayBuffer, format: NativeFormat): Promise<NativeProbe> {
  const bitmap = await createImageBitmap(new Blob([buffer], { type: MIME_BY_FORMAT[format] }));
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/**
 * Decodifica la imagen y devuelve sus píxeles RGBA sobre blanco: el alfa se
 * aplana dibujando sobre un lienzo blanco. Lanza lo que lance `createImageBitmap`.
 */
export async function decodeNative(
  buffer: ArrayBuffer,
  format: NativeFormat,
): Promise<DecodedPixels> {
  const bitmap = await createImageBitmap(new Blob([buffer], { type: MIME_BY_FORMAT[format] }));
  try {
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, rgba: data };
  } finally {
    bitmap.close();
  }
}

/** El lado de las miniaturas con las que se ubican las imágenes de un Word (ADR-243 §9, punto 3). */
export const THUMBNAIL_SIDE = 16;

/**
 * La miniatura de 16 × 16 RGBA de una imagen del paquete (`word/media`), para
 * compararla con las que informa el PDF Engine. Devuelve `null` si Chromium no
 * la decodifica (un EMF, por ejemplo): esa imagen queda sin ubicar.
 */
export async function thumbnailNative(bytes: Uint8Array, mime: string): Promise<Uint8Array | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
    try {
      const canvas = new OffscreenCanvas(THUMBNAIL_SIDE, THUMBNAIL_SIDE);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context === null) return null;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, THUMBNAIL_SIDE, THUMBNAIL_SIDE);
      return new Uint8Array(context.getImageData(0, 0, THUMBNAIL_SIDE, THUMBNAIL_SIDE).data);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

const HEAVY_PNG = 300_000;
const PHOTO_QUALITY = 0.85;

/**
 * Un dibujo de la página en JPEG, si como PNG pesa mucho más: tiene una foto. El
 * dibujo ya viene pintado sobre blanco.
 */
export async function lightenNative(image: EncodedPageImage): Promise<EncodedPageImage> {
  if (image.format !== "png" || image.bytes.byteLength < HEAVY_PNG) return image;
  try {
    const bitmap = await createImageBitmap(new Blob([image.bytes], { type: MIME_BY_FORMAT.png }));
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (context === null) return image;
      context.drawImage(bitmap, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: PHOTO_QUALITY });
      if (blob.size * 2 > image.bytes.byteLength) return image;
      return { ...image, bytes: await blob.arrayBuffer(), format: "jpeg" };
    } finally {
      bitmap.close();
    }
  } catch {
    return image;
  }
}

/**
 * Un recorte de la imagen, en PNG. Las zonas de `covered` salen en blanco. Las
 * cajas están en píxeles y pueden pasarse del borde.
 */
export async function cropNative(
  { width, height, rgba }: DecodedPixels,
  area: BoundingBox,
  covered: ReadonlyArray<BoundingBox>,
): Promise<EncodedPageImage> {
  const left = Math.min(width - 1, Math.max(0, Math.floor(area.x)));
  const top = Math.min(height - 1, Math.max(0, Math.floor(area.y)));
  const widthPx = Math.max(1, Math.min(width, Math.ceil(area.x + area.width)) - left);
  const heightPx = Math.max(1, Math.min(height, Math.ceil(area.y + area.height)) - top);
  const pixels = new Uint8ClampedArray(widthPx * heightPx * 4);
  for (let row = 0; row < heightPx; row += 1) {
    const from = ((top + row) * width + left) * 4;
    pixels.set(rgba.subarray(from, from + widthPx * 4), row * widthPx * 4);
  }
  const canvas = new OffscreenCanvas(widthPx, heightPx);
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
  context.putImageData(new ImageData(pixels, widthPx, heightPx), 0, 0);
  context.fillStyle = "#ffffff";
  for (const box of covered) context.fillRect(box.x - left, box.y - top, box.width, box.height);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { bytes: await blob.arrayBuffer(), format: "png", widthPx, heightPx };
}
