/**
 * Píxeles de una página decodificada (`core/Convert_Engine.md` §10, ADR-239 §5):
 * gris o RGB sobre blanco, y la orientación que aplica el motor (la del TIFF).
 */

import type { ImageOrientation } from "./image-headers.js";

/** Una página lista para el PDF: 1 canal (`DeviceGray`) o 3 (`DeviceRGB`), 8 bits, sin alfa. */
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 3;
  readonly data: Uint8Array;
}

/**
 * De RGBA (ya aplanado sobre blanco) al raster: gris si **todos** los píxeles
 * cumplen R = G = B, RGB si no. Ignora el canal alfa.
 */
export function rgbaToRaster(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Raster {
  const pixels = width * height;
  let gray = true;
  for (let i = 0; i < pixels; i += 1) {
    const at = i * 4;
    if (rgba[at] !== rgba[at + 1] || rgba[at + 1] !== rgba[at + 2]) {
      gray = false;
      break;
    }
  }
  if (gray) {
    const data = new Uint8Array(pixels);
    for (let i = 0; i < pixels; i += 1) data[i] = rgba[i * 4] ?? 0;
    return { width, height, channels: 1, data };
  }
  const data = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i += 1) {
    const from = i * 4;
    const to = i * 3;
    data[to] = rgba[from] ?? 0;
    data[to + 1] = rgba[from + 1] ?? 0;
    data[to + 2] = rgba[from + 2] ?? 0;
  }
  return { width, height, channels: 3, data };
}

/**
 * Aplica una orientación EXIF/TIFF (1 a 8) sobre los píxeles. La 1 devuelve el
 * mismo raster; de la 5 a la 8 los ejes se intercambian.
 */
export function applyOrientation(raster: Raster, orientation: ImageOrientation): Raster {
  if (orientation === 1) return raster;
  const { width, height, channels, data } = raster;
  const swapped = orientation >= 5;
  const outWidth = swapped ? height : width;
  const outHeight = swapped ? width : height;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 2:
          dx = width - 1 - x;
          dy = y;
          break;
        case 3:
          dx = width - 1 - x;
          dy = height - 1 - y;
          break;
        case 4:
          dx = x;
          dy = height - 1 - y;
          break;
        case 5:
          dx = y;
          dy = x;
          break;
        case 6:
          dx = height - 1 - y;
          dy = x;
          break;
        case 7:
          dx = height - 1 - y;
          dy = width - 1 - x;
          break;
        default:
          dx = y;
          dy = width - 1 - x;
          break;
      }
      const from = (y * width + x) * channels;
      const to = (dy * outWidth + dx) * channels;
      for (let c = 0; c < channels; c += 1) out[to + c] = data[from + c] ?? 0;
    }
  }
  return { width: outWidth, height: outHeight, channels, data: out };
}
