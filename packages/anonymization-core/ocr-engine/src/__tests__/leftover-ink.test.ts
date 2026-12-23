/** Las funciones puras de la segunda lectura (ADR-264, OCR_Engine.md §13 casos 53 a 58). */
import { describe, it, expect } from "vitest";

import { unrotateBbox } from "../worker/kernel.js";
import {
  eraseBoxes,
  faintRows,
  fromJoined,
  joinCrops,
  levelsOf,
  sidewaysCrops,
  turnGray,
  writeGray,
  type GrayImage,
} from "../worker/leftover-ink.js";

const PAPER = 250;
const DPI = 100; // celdas de 8 px

interface Ink {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly shade: number;
}

function page(width: number, height: number, inks: ReadonlyArray<Ink>): GrayImage {
  const data = new Uint8Array(width * height).fill(PAPER);
  for (const { x, y, width: w, height: h, shade } of inks) {
    for (let row = y; row < y + h; row++) {
      data.fill(shade, row * width + x, row * width + x + w);
    }
  }
  return { data, width, height };
}

const BODY: Ink = { x: 40, y: 20, width: 100, height: 10, shade: 10 };
const FAINT: Ink = { x: 40, y: 80, width: 80, height: 8, shade: 215 };

describe("tinta que la pasada principal no leyó (ADR-264)", () => {
  it("reads the paper as the usual light shade and cuts between ink and paper", () => {
    const { paper, cut } = levelsOf(page(200, 200, [BODY, FAINT]));
    expect(paper).toBe(PAPER);
    expect(cut).toBeGreaterThanOrEqual(BODY.shade);
    expect(cut).toBeLessThan(FAINT.shade);
  });

  it("turns pixels into shades, with a transparent one as white", () => {
    const gray = new Uint8Array(5);
    const rgba = [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 200, 200, 200, 255];
    writeGray(new Uint8ClampedArray(rgba), gray, 1);
    expect([...gray]).toEqual([0, 0, 255, 255, 200]);
  });

  it("finds a faint row and not the edges of dark letters nor a faint photo", () => {
    const edge: Ink = { ...BODY, y: 30, height: 2, shade: 200 };
    const photo: Ink = { x: 40, y: 120, width: 120, height: 60, shade: 215 };
    const image = page(200, 200, [BODY, edge, FAINT, photo]);
    const rows = faintRows(image, levelsOf(image), DPI);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ x: 0, width: 200, at: 0 });
    expect(rows[0]?.y).toBeLessThanOrEqual(FAINT.y);
    expect((rows[0]?.y ?? 0) + (rows[0]?.height ?? 0)).toBeGreaterThanOrEqual(88);
  });

  it("finds sideways ink in the margins, small and large apart, and not in the middle", () => {
    const stamp: Ink = { x: 900, y: 100, width: 10, height: 80, shade: 10 };
    const middle: Ink = { x: 400, y: 300, width: 160, height: 500, shade: 10 };
    const margin: Ink = { x: 10, y: 300, width: 160, height: 500, shade: 10 };
    const { small, large } = sidewaysCrops(page(1000, 1000, [stamp, middle, margin]), PAPER, DPI);
    expect(small).toHaveLength(1);
    expect(small[0]?.x).toBeLessThanOrEqual(stamp.x);
    expect(large).toHaveLength(1);
    expect(large[0]?.x).toBeLessThanOrEqual(margin.x);
  });

  it("erased words leave no ink, and a box that is not finite erases nothing", () => {
    const image = page(200, 200, [BODY]);
    eraseBoxes(image, [{ x: Number.NaN, y: 0, width: 200, height: 200 }], PAPER);
    expect(levelsOf(image).cut).toBeLessThan(PAPER);
    expect(image.data[25 * 200 + 50]).toBe(BODY.shade);
    eraseBoxes(image, [BODY], PAPER);
    expect(image.data.every((shade) => shade === PAPER)).toBe(true);
  });

  it("a box in the joined image goes back to its place on the page", () => {
    const image = page(200, 200, [BODY, FAINT]);
    for (const direction of ["down", "across"] as const) {
      const crops = [
        { x: 0, y: 16, width: 200, height: 20, at: 0 },
        { x: 0, y: 76, width: 200, height: 20, at: direction === "down" ? 28 : 208 },
      ];
      const joined = joinCrops(image, crops, PAPER, direction);
      const inJoined =
        direction === "down"
          ? { x: FAINT.x, y: 28 + FAINT.y - 76, width: 80, height: 8 }
          : { x: 208 + FAINT.x, y: FAINT.y - 76, width: 80, height: 8 };
      expect(joined.data[inJoined.y * joined.width + inJoined.x]).toBe(FAINT.shade);
      expect(fromJoined(inJoined, crops, direction)).toEqual({
        x: FAINT.x,
        y: FAINT.y,
        width: 80,
        height: 8,
      });
      // El aire entre dos pedazos no es de ninguno.
      const gap = direction === "down" ? { x: 0, y: 23 } : { x: 203, y: 0 };
      expect(fromJoined({ ...gap, width: 2, height: 2 }, crops, direction)).toBeNull();
    }
  });

  it("turning is the inverse of unrotateBbox", () => {
    const image = page(60, 40, [{ x: 10, y: 4, width: 1, height: 1, shade: 0 }]);
    for (const degrees of [0, 90, 180, 270] as const) {
      const turned = turnGray(image, degrees);
      const at = turned.data.indexOf(0);
      const box = { x: at % turned.width, y: Math.floor(at / turned.width), width: 1, height: 1 };
      expect(unrotateBbox(box, degrees, 60, 40)).toEqual({ x: 10, y: 4, width: 1, height: 1 });
    }
  });
});
