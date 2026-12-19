/**
 * `pageGeometry.ts` — cada página del visor con su proporción real (ADR-247
 * §3, `Components.md` §13c.3).
 *
 * Hasta la 1.1 toda página medía lo mismo, con proporción A4
 * (`pageLayout.ts`): una hoja apaisada o una diapositiva se estiraba a A4.
 * Desde la 1.2 cada página se dibuja con su tamaño en puntos
 * (`PageOverview.width` y `height`, ADR-249) y **una sola escala** para todo
 * el documento: la que lleva un A4 vertical al alto de referencia
 * (`BASE_PAGE_HEIGHT_PX`). Así una sección apaisada de un Word mide lo mismo
 * que sus páginas verticales, girada, como en el lienzo.
 *
 * **Tope.** Una imagen suelta puede traer miles de puntos de lado (una foto
 * a 72 ppp). Ninguna página pasa de `MAX_SIDE_FACTOR` veces el alto de
 * referencia en ninguno de sus lados: si pasa, se achica entera, sin
 * deformarse.
 *
 * **Sin resumen** (antes del primer `Ready`, o una página que el resumen no
 * trae) la página se dibuja como hasta la 1.1, A4 vertical.
 *
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import type { PageOverview, SourceFormat } from "@anonly/anonymization-core";

import { BASE_PAGE_HEIGHT_PX } from "./pageLayout.js";

/** A4 vertical en puntos: la página de referencia de la escala. */
export const A4_POINTS = { width: 595, height: 842 } as const;

/** Ningún lado de una página pasa de este múltiplo del alto de referencia. */
export const MAX_SIDE_FACTOR = 1.5;

export interface DisplaySize {
  readonly width: number;
  readonly height: number;
}

/** Puntos → px CSS a un `zoom` dado: la escala que lleva un A4 al alto de referencia. */
export function pointsToPixels(zoom: number): number {
  return (BASE_PAGE_HEIGHT_PX * zoom) / A4_POINTS.height;
}

/** El tamaño en px CSS de una página, con su proporción real y el tope de lado. */
export function pageDisplaySize(
  page: Pick<PageOverview, "width" | "height"> | undefined,
  zoom: number,
): DisplaySize {
  const source = page === undefined || page.width <= 0 || page.height <= 0 ? A4_POINTS : page;
  const scale = pointsToPixels(zoom);
  const width = source.width * scale;
  const height = source.height * scale;
  const maxSide = BASE_PAGE_HEIGHT_PX * zoom * MAX_SIDE_FACTOR;
  const shrink = Math.min(1, maxSide / Math.max(width, height));
  return { width: width * shrink, height: height * shrink };
}

/** El ancho de la columna del visor: el de la página más ancha. */
export function columnWidth(sizes: ReadonlyArray<DisplaySize>, fallback: number): number {
  let widest = 0;
  for (const size of sizes) widest = Math.max(widest, size.width);
  return widest > 0 ? widest : fallback;
}

function near(value: number, target: number, tolerance: number): boolean {
  return Math.abs(value - target) <= tolerance;
}

/**
 * Cómo se llama la forma de una página en su etiqueta («Página 3 de 14 ·
 * diapositiva 16:9»). `null` con un A4 vertical o una forma sin nombre: la
 * etiqueta queda como en la 1.1.
 */
export function pageShapeLabel(
  page: Pick<PageOverview, "width" | "height">,
  sourceFormat: SourceFormat | null,
): string | null {
  const { width, height } = page;
  if (width <= 0 || height <= 0) return null;
  const ratio = width / height;
  if (sourceFormat === "pptx") {
    if (near(ratio, 16 / 9, 0.03)) return "diapositiva 16:9";
    if (near(ratio, 4 / 3, 0.03)) return "diapositiva 4:3";
    return "diapositiva";
  }
  if (width > height) {
    if (sourceFormat === "xlsx") return "hoja apaisada";
    if (sourceFormat === "docx") return "sección apaisada del mismo Word";
    return "apaisada";
  }
  // Vertical: se nombra el tamaño si no es A4 (carta, oficio).
  if (near(width, 612, 3) && near(height, 792, 3)) return "carta";
  if (near(width, 612, 3) && near(height, 1008, 3)) return "oficio";
  return null;
}
