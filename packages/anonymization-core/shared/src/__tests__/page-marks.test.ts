import { describe, expect, it } from "vitest";

import type { PdfNumbering } from "../file-tools.js";
import { numberOrigin, pageNumbers, watermarkPlacements } from "../page-marks.js";

const A4 = { width: 595, height: 842 };
const BASE: PdfNumbering = {
  vertical: "bottom",
  horizontal: "right",
  margin: 28,
  template: "{n}",
  first: 1,
  facing: false,
  style: { font: "helvetica", fontSize: 12, color: "#111827" },
};
const labels = (count: number, patch: Partial<PdfNumbering>) =>
  pageNumbers(count, { ...BASE, ...patch }).map(({ pageIndex, label }) => [pageIndex, label]);

describe("page-marks", () => {
  it("numbers start on the first numbered page and keep the gaps", () => {
    expect(labels(3, { template: "{n} de {total}" })).toEqual([
      [0, "1 de 3"],
      [1, "2 de 3"],
      [2, "3 de 3"],
    ]);
    expect(labels(5, { pages: [4, 1, 2, 9], first: 1, template: "{n} de {total}" })).toEqual([
      [1, "1 de 4"],
      [2, "2 de 4"],
      [4, "4 de 4"],
    ]);
    expect(labels(2, { pages: [] })).toEqual([]);
  });

  it("facing pages mirror the even ones", () => {
    const sides = pageNumbers(3, { ...BASE, facing: true }).map((page) => page.horizontal);
    expect(sides).toEqual(["right", "left", "right"]);
    const centered = pageNumbers(2, { ...BASE, facing: true, horizontal: "center" });
    expect(centered.map((page) => page.horizontal)).toEqual(["center", "center"]);
  });

  it("a number keeps its margin on every side", () => {
    expect(numberOrigin(A4, 20, "left", BASE)).toEqual({ x: 28, y: 814 });
    expect(numberOrigin(A4, 20, "right", BASE)).toEqual({ x: 547, y: 814 });
    const top = numberOrigin(A4, 20, "center", { ...BASE, vertical: "top" });
    expect(top.x).toBe(287.5);
    expect(top.y).toBeCloseTo(36.64);
  });

  it("a watermark at full size touches the page and never leaves it", () => {
    for (const direction of ["diagonal", "horizontal", "vertical"] as const) {
      for (const page of [A4, { width: 842, height: 595 }]) {
        for (const aspect of [0.5, 1, 6]) {
          for (const repeat of [false, true]) {
            const marks = watermarkPlacements(page, aspect, { direction, repeat, size: 1 });
            expect(marks).toHaveLength(repeat ? 12 : 1);
            const room = marks.map(({ x, y, width, height, angle }) => {
              const turn = (angle * Math.PI) / 180;
              const halfWidth = (width * Math.cos(turn) + height * Math.sin(turn)) / 2;
              const halfHeight = (width * Math.sin(turn) + height * Math.cos(turn)) / 2;
              return Math.min(
                x - halfWidth,
                y - halfHeight,
                page.width - x - halfWidth,
                page.height - y - halfHeight,
              );
            });
            expect(Math.min(...room)).toBeCloseTo(0);
          }
        }
      }
    }
  });

  it("the size of a watermark is a share of the largest one", () => {
    const at = (size: number) =>
      watermarkPlacements(A4, 4, { direction: "horizontal", repeat: false, size })[0];
    expect(at(1)?.width).toBeCloseTo(595);
    expect(at(0.5)).toMatchObject({ x: 297.5, y: 421, angle: 0 });
    expect(at(0.5)?.width).toBeCloseTo(297.5);
    expect(at(0.5)?.height).toBeCloseTo(74.375);
  });
});
