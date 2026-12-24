/**
 * Rectángulos, colores y el índice de lo pintado que usa `readLayout`
 * (PDF_Engine.md §6.1). Todo en puntos, en el marco de la página que se ve.
 */
import type { BoundingBox } from "@anonly/shared";

export type Rgb = readonly [number, number, number];

export const BLACK: Rgb = [0, 0, 0];
export const WHITE: Rgb = [255, 255, 255];

/** §6.1 punto 1: "un contraste menor a 1,1" es el mismo color que el fondo. */
const MIN_CONTRAST = 1.1;
/** Holgura de coma flotante de "cubre toda su caja" y "cae entero". */
const COVER_TOLERANCE = 0.5;
const CELL = 32;

export function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

function luminance([r, g, b]: Rgb): number {
  const linear = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function sameColor(a: Rgb, b: Rgb): boolean {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) < MIN_CONTRAST;
}

export function rectOfPoints(
  points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
): BoundingBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { x, y } of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return points.length === 0
    ? { x: 0, y: 0, width: 0, height: 0 }
    : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** La parte común; sin parte común, un rectángulo de ancho o alto 0. */
export function intersect(a: BoundingBox, b: BoundingBox): BoundingBox {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

export function union(a: BoundingBox, b: BoundingBox): BoundingBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function contains(outer: BoundingBox, inner: BoundingBox, tolerance = COVER_TOLERANCE) {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.width <= outer.x + outer.width + tolerance &&
    inner.y + inner.height <= outer.y + outer.height + tolerance
  );
}

export function containsPoint(rect: BoundingBox, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** Algo pintado que puede ser el fondo de lo que venga después, o taparlo. */
export interface PaintedArea {
  readonly order: number;
  readonly rect: BoundingBox;
  /** `null`: imagen, degradé o patrón; sobre eso no se decide por color. */
  readonly color: Rgb | null;
  /** `true` si tapa del todo lo que hay debajo. Las imágenes lo resuelven tarde. */
  opaque: boolean;
}

/** Grilla sobre la página: cada consulta mira solo lo pintado cerca del punto. */
export class AreaIndex {
  private readonly cells = new Map<number, PaintedArea[]>();
  private readonly columns: number;
  private readonly rows: number;

  constructor(width: number, height: number) {
    this.columns = Math.max(1, Math.ceil(width / CELL));
    this.rows = Math.max(1, Math.ceil(height / CELL));
  }

  private column(x: number): number {
    return Math.min(this.columns - 1, Math.max(0, Math.floor(x / CELL)));
  }

  private row(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor(y / CELL)));
  }

  add(area: PaintedArea): void {
    const { x, y, width, height } = area.rect;
    if (width <= 0 || height <= 0) return;
    for (let r = this.row(y); r <= this.row(y + height); r += 1) {
      for (let c = this.column(x); c <= this.column(x + width); c += 1) {
        const key = r * this.columns + c;
        const cell = this.cells.get(key);
        if (cell === undefined) this.cells.set(key, [area]);
        else cell.push(area);
      }
    }
  }

  private at(x: number, y: number): ReadonlyArray<PaintedArea> {
    return this.cells.get(this.row(y) * this.columns + this.column(x)) ?? [];
  }

  /** El color de fondo en un punto, antes de `order`: blanco si no hay nada, `null` si no se decide. */
  backgroundAt(x: number, y: number, order: number): Rgb | null {
    let found: PaintedArea | undefined;
    for (const area of this.at(x, y)) {
      if (area.order >= order || !containsPoint(area.rect, x, y)) continue;
      if (found === undefined || area.order > found.order) found = area;
    }
    return found === undefined ? WHITE : found.color;
  }

  /** Algo opaco, pintado después de `order`, tapa el punto. */
  coveredAt(x: number, y: number, order: number): boolean {
    return this.at(x, y).some(
      (area) => area.opaque && area.order > order && containsPoint(area.rect, x, y),
    );
  }

  /** Algo opaco, pintado después de `order`, cubre toda la caja. */
  covered(box: BoundingBox, order: number): boolean {
    return this.at(box.x + box.width / 2, box.y + box.height / 2).some(
      (area) => area.opaque && area.order > order && contains(area.rect, box),
    );
  }
}
