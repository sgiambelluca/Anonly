/**
 * Dónde cae un número de página o una marca de agua (`Contracts.md` §3.6.2,
 * ADR-272 §6). Lo usan el motor, para escribir, y la pantalla, para mostrar
 * antes de aplicar: así lo que se ve es lo que sale. Puro, en puntos y como se
 * ve la página.
 */

import type { PdfNumbering, PdfPageSize, PdfWatermark } from "./file-tools.js";

export interface PageNumber {
  readonly pageIndex: number;
  readonly label: string;
  readonly horizontal: "left" | "center" | "right"; // ya espejado si facing
}

export interface MarkPlacement {
  readonly x: number; // el centro
  readonly y: number;
  readonly width: number; // sin girar
  readonly height: number;
  readonly angle: number; // grados, en sentido contrario al reloj
}

const MIRRORED = { left: "right", center: "center", right: "left" } as const;
/** El alto de un número, como parte de su cuerpo. */
const DIGIT_HEIGHT = 0.72;
/** Una marca repetida: columnas y filas de una hoja vertical; en una apaisada, al revés. */
const REPEATED = { short: 3, long: 4 };

/** Solo las páginas que llevan número, en orden. */
export function pageNumbers(
  pageCount: number,
  { pages, first, template, horizontal, facing }: PdfNumbering,
): ReadonlyArray<PageNumber> {
  const wanted = pages === undefined ? null : new Set(pages);
  const numbered = Array.from({ length: pageCount }, (_, i) => i).filter(
    (i) => wanted === null || wanted.has(i),
  );
  const start = numbered[0] ?? 0;
  const total = first + (numbered.at(-1) ?? 0) - start;
  return numbered.map((pageIndex) => ({
    pageIndex,
    label: template
      .replaceAll("{n}", String(first + pageIndex - start))
      .replaceAll("{total}", String(total)),
    // La segunda página del archivo es par: es el dorso de la primera.
    horizontal: facing && pageIndex % 2 === 1 ? MIRRORED[horizontal] : horizontal,
  }));
}

/** Dónde empieza el texto (x) y su línea de base (y). */
export function numberOrigin(
  page: PdfPageSize,
  textWidth: number,
  at: PageNumber["horizontal"],
  { vertical, margin, style }: PdfNumbering,
): { readonly x: number; readonly y: number } {
  const x =
    at === "left"
      ? margin
      : at === "right"
        ? page.width - margin - textWidth
        : (page.width - textWidth) / 2;
  const y = vertical === "top" ? margin + style.fontSize * DIGIT_HEIGHT : page.height - margin;
  return { x, y };
}

/** `aspect` es el ancho de la marca dividido por su alto, sin girar. */
export function watermarkPlacements(
  page: PdfPageSize,
  aspect: number,
  { direction, repeat, size }: Pick<PdfWatermark, "direction" | "repeat" | "size">,
): ReadonlyArray<MarkPlacement> {
  const upright = page.height >= page.width;
  const columns = repeat ? (upright ? REPEATED.short : REPEATED.long) : 1;
  const rows = repeat ? (upright ? REPEATED.long : REPEATED.short) : 1;
  const cell = { width: page.width / columns, height: page.height / rows };
  const radians =
    direction === "horizontal"
      ? 0
      : direction === "vertical"
        ? Math.PI / 2
        : Math.atan2(page.height, page.width);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // Lo más ancha que puede ser sin que, girada, se salga de su lugar.
  const widest = Math.min(cell.width / (cos + sin / aspect), cell.height / (sin + cos / aspect));
  const width = widest * size;
  return Array.from({ length: rows * columns }, (_, i) => ({
    x: ((i % columns) + 0.5) * cell.width,
    y: (Math.floor(i / columns) + 0.5) * cell.height,
    width,
    height: width / aspect,
    angle: (radians * 180) / Math.PI,
  }));
}
