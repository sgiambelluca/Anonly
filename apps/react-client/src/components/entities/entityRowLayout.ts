/**
 * `entityRowLayout.ts` — la grilla de columnas de la lista de entidades
 * (ADR-169 §2, ADR-250 §3, `Components.md` §13d.2).
 *
 * **Columnas de ancho fijo** (UX-10): casilla · N.º · nombre (la única que
 * absorbe el encogido) · apariciones (`×N`) · género (ranura siempre
 * reservada, ADR-169 §4) · modo (164 px: entra «Tapar con negro») · ⋯.
 *
 * Desde ADR-250 §3 los avisos van **dentro de la celda del nombre**, alineados
 * a su borde derecho: sale la columna fija de 52 px y el encabezado de
 * columnas. Que un grupo pase a `placeholder` y gane el botón de género no
 * mueve el selector de modo.
 */

export const ENTITY_ROW_GRID =
  "grid grid-cols-[18px_24px_minmax(0,1fr)_30px_26px_10.25rem_28px] items-center gap-x-1.5";

/** Relleno horizontal de la fila, para que la grilla calce con la banda del tipo. */
export const ENTITY_ROW_PADDING = "pl-4 pr-2";

/** El globo de `×N` (ADR-250 §3). */
export function describeAppearances(count: number): string {
  return count === 1 ? "Aparece 1 vez" : `Aparece ${count} veces`;
}
