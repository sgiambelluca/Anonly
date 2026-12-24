/**
 * Tamaño de la página del PDF intermedio (`core/Convert_Engine.md` §10, ADR-239 §5).
 */

import type { ImagePdfOptions } from "@anonly/shared";

import type { ImageHeader, ImageOrientation } from "./image-headers.js";

/** El lado largo de una A4, en puntos, cuando la imagen no declara una resolución válida. */
export const A4_LONG_SIDE_PT = 841.89;

/** Rango de resolución declarada que se respeta (ADR-239 §5), en los dos ejes. */
export const MIN_VALID_DPI = 100;
export const MAX_VALID_DPI = 1200;

export interface PageSize {
  /** En puntos. */
  readonly width: number;
  readonly height: number;
}

/** La orientación rota 90° o 270° (EXIF/TIFF 5 a 8): intercambia ejes y resoluciones. */
export function rotatesQuarterTurn(orientation: ImageOrientation | undefined): boolean {
  return orientation !== undefined && orientation >= 5;
}

function validDpi(dpi: number | undefined): dpi is number {
  return dpi !== undefined && Number.isFinite(dpi) && dpi >= MIN_VALID_DPI && dpi <= MAX_VALID_DPI;
}

/**
 * Tamaño de página para una imagen de `widthPx × heightPx` **finales** (ya
 * rotados). Con las dos resoluciones entre 100 y 1200 dpi, `px × 72 / dpi` por
 * eje; si no, el lado largo mide 841,89 pt y el otro conserva la proporción.
 * Las resoluciones son las del archivo: si su orientación rota 90°, el llamador
 * ya las intercambió (`orientedDpi`).
 */
export function computePageSize(
  widthPx: number,
  heightPx: number,
  dpiX: number | undefined,
  dpiY: number | undefined,
): PageSize {
  if (validDpi(dpiX) && validDpi(dpiY)) {
    return { width: (widthPx * 72) / dpiX, height: (heightPx * 72) / dpiY };
  }
  if (widthPx >= heightPx) {
    return { width: A4_LONG_SIDE_PT, height: (A4_LONG_SIDE_PT * heightPx) / widthPx };
  }
  return { width: (A4_LONG_SIDE_PT * widthPx) / heightPx, height: A4_LONG_SIDE_PT };
}

/** Las resoluciones de una cabecera, intercambiadas si su orientación rota 90° o 270°. */
export function orientedDpi(header: ImageHeader): {
  readonly dpiX: number | undefined;
  readonly dpiY: number | undefined;
} {
  return rotatesQuarterTurn(header.orientation)
    ? { dpiX: header.dpiY, dpiY: header.dpiX }
    : { dpiX: header.dpiX, dpiY: header.dpiY };
}

/**
 * Tamaño de página a partir de la cabecera **sin rotar**: con una orientación
 * de 90° o 270° se intercambian primero las dos resoluciones y las dos
 * dimensiones (§10).
 */
export function pageSizeFromHeader(header: ImageHeader): PageSize {
  const { dpiX, dpiY } = orientedDpi(header);
  return rotatesQuarterTurn(header.orientation)
    ? computePageSize(header.height, header.width, dpiX, dpiY)
    : computePageSize(header.width, header.height, dpiX, dpiY);
}

const A4_SHORT_SIDE_PT = 595.28;

/** La hoja de una imagen y dónde va adentro, en puntos desde abajo a la izquierda. */
export interface Placement {
  readonly page: PageSize;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Hoja y margen de una imagen (§6.11). `size` es su tamaño real. Sin opciones, la
 * hoja es la imagen. En A4 va centrada y entera, y no se agranda.
 */
export function placeImage(size: PageSize, options: ImagePdfOptions | undefined): Placement {
  if (options === undefined) return { page: size, x: 0, y: 0, ...size };
  const { margin, orientation } = options;
  if (options.page === "image") {
    const page = { width: size.width + 2 * margin, height: size.height + 2 * margin };
    return { page, x: margin, y: margin, ...size };
  }
  const landscape = orientation === "auto" ? size.width > size.height : orientation === "landscape";
  const page = landscape
    ? { width: A4_LONG_SIDE_PT, height: A4_SHORT_SIDE_PT }
    : { width: A4_SHORT_SIDE_PT, height: A4_LONG_SIDE_PT };
  const scale = Math.min(
    1,
    (page.width - 2 * margin) / size.width,
    (page.height - 2 * margin) / size.height,
  );
  const width = size.width * scale;
  const height = size.height * scale;
  return { page, x: (page.width - width) / 2, y: (page.height - height) / 2, width, height };
}
