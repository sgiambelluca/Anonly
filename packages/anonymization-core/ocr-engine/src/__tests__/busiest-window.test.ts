/** La ventana con más letras de una hoja (ADR-265 §2, OCR_Engine.md §13 caso 61). */
import { describe, expect, it } from "vitest";

import { busiestWindow } from "../worker/busiest-window.js";
import type { GrayImage } from "../worker/leftover-ink.js";

const CUT = 127;

function page(width: number, height: number, isInk: (x: number, y: number) => boolean): GrayImage {
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) if (isInk(x, y)) data[y * width + x] = 0;
  }
  return { data, width, height };
}

describe("busiestWindow", () => {
  it("the window lands on the text and not on a solid blot", () => {
    const isLetter = (x: number, y: number): boolean =>
      x >= 640 && x < 800 && y >= 960 && y < 1120 && y % 20 < 10 && x % 8 < 4;
    const isBlot = (x: number, y: number): boolean => x < 500 && y < 500;
    const area = busiestWindow(
      page(960, 1280, (x, y) => isLetter(x, y) || isBlot(x, y)),
      CUT,
    );
    expect(area.width).toBe(11 * 32); // el 35 % de 30 celdas
    expect(area.height).toBe(14 * 32);
    expect(area.x).toBeLessThanOrEqual(640);
    expect(area.x + area.width).toBeGreaterThanOrEqual(800);
    expect(area.y).toBeLessThanOrEqual(960);
    expect(area.y + area.height).toBeGreaterThanOrEqual(1120);
  });

  it("a dense screen of dots does not outweigh a larger area of text", () => {
    // Una foto con trama en una celda, y letras en veinte.
    const isDot = (x: number, y: number): boolean => x < 32 && y < 32 && (x >> 1) % 2 === 0;
    const isLetter = (x: number, y: number): boolean =>
      x >= 640 && x < 800 && y >= 960 && y < 1088 && y % 16 < 4 && x % 8 < 4;
    const area = busiestWindow(
      page(960, 1280, (x, y) => isDot(x, y) || isLetter(x, y)),
      CUT,
    );
    expect(area.x + area.width).toBeGreaterThan(640);
    expect(area.y + area.height).toBeGreaterThan(960);
  });

  it("stays inside a page that is not a whole number of cells, or smaller than one", () => {
    for (const [width, height] of [
      [97, 61],
      [10, 7],
    ] as const) {
      const area = busiestWindow(
        page(width, height, (x) => x > width - 5 && x % 4 < 2),
        CUT,
      );
      expect(area.x + area.width).toBeLessThanOrEqual(width);
      expect(area.y + area.height).toBeLessThanOrEqual(height);
      expect(Math.min(area.width, area.height)).toBeGreaterThan(0);
    }
  });
});
