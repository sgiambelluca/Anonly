/**
 * La parte de la hoja con más letras (ADR-265 §2): alcanza para saber si un
 * ángulo se lee, sin pagar la hoja entera. Función pura sobre grises.
 */

import type { BoundingBox } from "@anonly/shared";

import type { GrayImage } from "./leftover-ink.js";

/** Lado de la ventana, como fracción del ancho y del alto de la hoja. */
const WINDOW_RATIO = 0.35;
const CELL = 32;
/** Una letra tiene pocos bordes por celda; una foto con trama, muchísimos. Pasado el tope no suma. */
const MAX_EDGES = 60;

/** Dónde está la ventana con más pasos de tinta a papel. `cut` es el gris que los separa. */
export function busiestWindow({ data, width, height }: GrayImage, cut: number): BoundingBox {
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const edges = new Uint16Array(columns * rows);
  for (let y = 0; y < height; y += 2) {
    const row = Math.floor(y / CELL) * columns;
    for (let x = 2, at = y * width + 2; x < width; x += 2, at += 2) {
      if ((data[at] as number) <= cut === (data[at - 2] as number) <= cut) continue;
      const cell = row + Math.floor(x / CELL);
      edges[cell] = Math.min(MAX_EDGES, (edges[cell] as number) + 1);
    }
  }

  // Sumas acumuladas: la de cualquier ventana sale de cuatro lecturas.
  const stride = columns + 1;
  const sums = new Float64Array(stride * (rows + 1));
  const sumAt = (column: number, row: number): number => sums[row * stride + column] as number;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      sums[(row + 1) * stride + column + 1] =
        (edges[row * columns + column] as number) +
        sumAt(column + 1, row) +
        sumAt(column, row + 1) -
        sumAt(column, row);
    }
  }

  const across = Math.max(1, Math.round(columns * WINDOW_RATIO));
  const down = Math.max(1, Math.round(rows * WINDOW_RATIO));
  let best = { column: 0, row: 0, edges: -1 };
  for (let row = 0; row + down <= rows; row += 1) {
    for (let column = 0; column + across <= columns; column += 1) {
      const inside =
        sumAt(column + across, row + down) -
        sumAt(column + across, row) -
        sumAt(column, row + down) +
        sumAt(column, row);
      if (inside > best.edges) best = { column, row, edges: inside };
    }
  }
  const x = best.column * CELL;
  const y = best.row * CELL;
  return {
    x,
    y,
    width: Math.min(width - x, across * CELL),
    height: Math.min(height - y, down * CELL),
  };
}
