/**
 * El recodificador de imágenes del Word limpio (`core/OOXML.md` §6.2, ADR-243
 * §1): decodifica con `createImageBitmap` (o `utif2` para un TIFF), aplica el
 * recorte de verdad y vuelve a codificar desde los píxeles con
 * `OffscreenCanvas`, sin EXIF, XMP ni perfil de color. Un JPEG sigue JPEG y lo
 * demás sale PNG; un GIF o un WebP animado entrega su primer cuadro.
 *
 * Es, con `decode-native.ts`, el único módulo del paquete que toca el
 * navegador: los tests de Node lo mockean.
 */

import type { ImageRecoder } from "@anonly/ooxml";
import type { EncodedPageImage } from "@anonly/shared";

import type { RecodedImage } from "./convert.types.js";
import { readTiffIfds, decodeTiffPage } from "./tiff.js";

const JPEG_QUALITY = 0.92;

function rasterToImageData(raster: ReturnType<typeof decodeTiffPage>): ImageData {
  const { width, height, channels, data } = raster;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const gray = channels === 1;
    rgba[i * 4] = data[gray ? i : i * 3] ?? 0;
    rgba[i * 4 + 1] = data[gray ? i : i * 3 + 1] ?? 0;
    rgba[i * 4 + 2] = data[gray ? i : i * 3 + 2] ?? 0;
    rgba[i * 4 + 3] = 255;
  }
  return new ImageData(rgba, width, height);
}

async function decodeBitmap(bytes: Uint8Array, mime: string): Promise<ImageBitmap> {
  if (mime === "image/tiff") {
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const first = readTiffIfds(buffer)[0];
    if (first === undefined) throw new Error("TIFF sin imágenes.");
    return createImageBitmap(rasterToImageData(decodeTiffPage(buffer, first, 1)));
  }
  return createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
}

export function createNativeRecoder(): ImageRecoder {
  return {
    async recode(input) {
      const bitmap = await decodeBitmap(input.bytes, input.mime);
      try {
        const { crop } = input;
        const sx = crop === undefined ? 0 : Math.round(crop.l * bitmap.width);
        const sy = crop === undefined ? 0 : Math.round(crop.t * bitmap.height);
        const sw =
          crop === undefined
            ? bitmap.width
            : Math.max(1, Math.round(bitmap.width * (1 - crop.l - crop.r)));
        const sh =
          crop === undefined
            ? bitmap.height
            : Math.max(1, Math.round(bitmap.height * (1 - crop.t - crop.b)));
        const jpeg = input.mime === "image/jpeg";
        const canvas = new OffscreenCanvas(sw, sh);
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
        if (jpeg) {
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, sw, sh);
        }
        context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
        const type = jpeg ? "image/jpeg" : "image/png";
        const blob = await canvas.convertToBlob(jpeg ? { type, quality: JPEG_QUALITY } : { type });
        return {
          bytes: new Uint8Array(await blob.arrayBuffer()),
          mime: jpeg ? ("image/jpeg" as const) : ("image/png" as const),
        };
      } finally {
        bitmap.close();
      }
    },
  };
}

/** Una imagen de un PDF, como viene: un JPEG o sus píxeles. */
export type ShrinkSource =
  | { readonly jpeg: Uint8Array }
  | {
      readonly rgba: Uint8ClampedArray<ArrayBuffer>;
      readonly width: number;
      readonly height: number;
    };

/** `compress` (§6.16): la imagen en JPEG, al tamaño pedido y sobre blanco. */
export async function shrinkToJpeg(
  source: ShrinkSource,
  width: number,
  height: number,
  quality: number,
): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(
    "jpeg" in source
      ? new Blob([source.jpeg as BlobPart], { type: "image/jpeg" })
      : new ImageData(source.rgba, source.width, source.height),
  );
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/** La calidad de una página pasada a imagen (`Convert_Engine.md` §6.11). */
const PAGE_QUALITY = 0.9;

/** Dibuja el bitmap y lo codifica desde los píxeles; lo cierra. JPEG va sobre blanco. */
async function encodeBitmap<F extends RecodedImage["format"]>(
  bitmap: ImageBitmap,
  format: F,
): Promise<RecodedImage & { readonly format: F }> {
  try {
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
    if (format === "jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob(
      format === "png" ? { type: "image/png" } : { type: `image/${format}`, quality: PAGE_QUALITY },
    );
    return { bytes: await blob.arrayBuffer(), format, widthPx: width, heightPx: height };
  } finally {
    bitmap.close();
  }
}

/** `recodeImage`: el PNG de una página, en JPEG sobre fondo blanco. */
export async function recodeToJpeg(png: ArrayBuffer): Promise<EncodedPageImage> {
  return encodeBitmap(await createImageBitmap(new Blob([png], { type: "image/png" })), "jpeg");
}

/**
 * `recodeFile`: una imagen que Chromium lee, con su orientación EXIF aplicada; de
 * un GIF o un WebP animado, el primer cuadro. `type` es su `image/*`.
 */
export async function recodeImageBytes(
  buffer: ArrayBuffer,
  type: string,
  format: RecodedImage["format"],
): Promise<RecodedImage> {
  return encodeBitmap(await createImageBitmap(new Blob([buffer], { type })), format);
}

/** `recodeFile`: una página de TIFF ya decodificada. */
export async function recodeRaster(
  raster: ReturnType<typeof decodeTiffPage>,
  format: RecodedImage["format"],
): Promise<RecodedImage> {
  return encodeBitmap(await createImageBitmap(rasterToImageData(raster)), format);
}
