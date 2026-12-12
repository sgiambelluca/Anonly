/**
 * La frontera con el navegador (`core/Convert_Engine.md` §6.2): `createImageBitmap`
 * y `OffscreenCanvas`. Es el **único** módulo del paquete que las toca, y los
 * tests de Node lo mockean, como `pdf-engine` mockea `pdfjs-dist`.
 *
 * Chromium aplica la orientación EXIF y, de un GIF o un WebP animado, entrega
 * el primer cuadro (`Spike_Imagenes` §1 a §3). No se pasa ninguna opción de
 * orientación: `imageOrientation: "none"` no la desactiva (Chrome 152).
 */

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
