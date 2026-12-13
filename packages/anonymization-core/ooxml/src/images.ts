/**
 * Las imágenes del paquete limpio y las que dibujan las páginas
 * (`core/OOXML.md` §6.4, ADR-243 §5, paso 5): se comparan por una miniatura de
 * 16 × 16, probando los 8 giros y espejos, porque LibreOffice hornea el giro y
 * el espejo en los píxeles.
 */

import type { DrawnImage } from "@anonly/shared";

import {
  asAlignmentData,
  type AlignedImage,
  type AlignmentData,
  type DocxAlignment,
} from "./alignment.js";
import { detectMedia, mimeOfKind } from "./media.js";
import { DocxPackage } from "./package.js";

export interface MediaPart {
  readonly partName: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

export async function listMediaParts(cleanPackage: ArrayBuffer): Promise<ReadonlyArray<MediaPart>> {
  const pkg = await DocxPackage.open(cleanPackage);
  const out: MediaPart[] = [];
  for (const name of pkg.names) {
    if (!name.startsWith("word/media/")) continue;
    const bytes = pkg.bytes(name);
    const kind = detectMedia(bytes);
    out.push({
      partName: name,
      mime: kind === undefined ? "application/octet-stream" : mimeOfKind(kind),
      bytes,
    });
  }
  return out;
}

const SIZE = 16;
/** La diferencia media por canal, de 0 a 255, hasta la que dos miniaturas son la misma imagen. */
const MATCH_THRESHOLD = 16;
const TIE_MARGIN = 3;

/** Un píxel de la parte en la variante `v`: el punto `(s, t)` de la parte está en `variantPoint(v, s, t)` de lo dibujado. */
export function variantPoint(variant: number, s: number, t: number): readonly [number, number] {
  switch (variant) {
    case 1:
      return [1 - s, t];
    case 2:
      return [s, 1 - t];
    case 3:
      return [1 - s, 1 - t];
    case 4:
      return [t, s];
    case 5:
      return [1 - t, s];
    case 6:
      return [t, 1 - s];
    case 7:
      return [1 - t, 1 - s];
    default:
      return [s, t];
  }
}

/** El punto de la parte `(s, t)` que está en `(u, v)` de lo dibujado, con la variante `variant`. */
export function inverseVariantPoint(
  variant: number,
  u: number,
  v: number,
): readonly [number, number] {
  switch (variant) {
    case 1:
      return [1 - u, v];
    case 2:
      return [u, 1 - v];
    case 3:
      return [1 - u, 1 - v];
    case 4:
      return [v, u];
    case 5:
      return [v, 1 - u];
    case 6:
      return [1 - v, u];
    case 7:
      return [1 - v, 1 - u];
    default:
      return [u, v];
  }
}

/** La miniatura sobre blanco, solo RGB. */
function flatten(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(SIZE * SIZE * 3);
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    const a = (rgba[i * 4 + 3] ?? 255) / 255;
    for (let c = 0; c < 3; c += 1)
      out[i * 3 + c] = Math.round((rgba[i * 4 + c] ?? 0) * a + 255 * (1 - a));
  }
  return out;
}

function transformed(thumb: Uint8Array, variant: number): Uint8Array {
  const out = new Uint8Array(thumb.length);
  for (let row = 0; row < SIZE; row += 1) {
    for (let col = 0; col < SIZE; col += 1) {
      const [u, v] = variantPoint(variant, (col + 0.5) / SIZE, (row + 0.5) / SIZE);
      const dc = Math.min(SIZE - 1, Math.floor(u * SIZE));
      const dr = Math.min(SIZE - 1, Math.floor(v * SIZE));
      for (let c = 0; c < 3; c += 1)
        out[(dr * SIZE + dc) * 3 + c] = thumb[(row * SIZE + col) * 3 + c] ?? 0;
    }
  }
  return out;
}

function distance(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / a.length;
}

export function matchImages(
  alignment: DocxAlignment,
  drawn: ReadonlyArray<DrawnImage>,
  media: ReadonlyArray<{ readonly partName: string; readonly thumbnail: Uint8Array }>,
): DocxAlignment {
  const data = asAlignmentData(alignment);
  const variants = media.map((part) => {
    const flat = flatten(part.thumbnail);
    return Array.from({ length: 8 }, (_, v) => transformed(flat, v));
  });
  const images: AlignedImage[] = drawn.map((image) => {
    const flat = flatten(image.thumbnail);
    const scored: { partName: string; variant: number; score: number }[] = [];
    media.forEach((part, index) => {
      let best = Infinity;
      let bestVariant = 0;
      for (let v = 0; v < 8; v += 1) {
        const d = distance(flat, variants[index]?.[v] ?? flat);
        if (d < best) {
          best = d;
          bestVariant = v;
        }
      }
      if (best <= MATCH_THRESHOLD)
        scored.push({ partName: part.partName, variant: bestVariant, score: best });
    });
    const top = scored.reduce((min, s) => Math.min(min, s.score), Infinity);
    return {
      pageIndex: image.pageIndex,
      bbox: {
        x: image.bbox.x,
        y: image.bbox.y,
        width: image.bbox.width,
        height: image.bbox.height,
      },
      transform: image.transform,
      parts: scored
        .filter((s) => s.score <= top + TIE_MARGIN)
        .map((s) => ({ partName: s.partName, variant: s.variant })),
    };
  });
  const next: AlignmentData = { ...data, images };
  return next;
}
