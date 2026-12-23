/** Páginas inventadas, como las que arma el façade para `layoutToFile` (§6.10). */

import type { LayoutPage, LayoutRule, LayoutRun } from "@anonly/shared";

function run(text: string, x: number, baseline: number): LayoutRun {
  return {
    text,
    bbox: { x, y: baseline - 8, width: text.length * 5, height: 10 },
    baseline,
    angle: 0,
    fontSize: 10,
    fontName: "ArialMT",
    fontFamily: "sans",
    bold: false,
    italic: false,
    color: "#000000",
  };
}

function line(x1: number, y1: number, x2: number, y2: number): LayoutRule {
  return { x1, y1, x2, y2, width: 0.5, color: "#000000" };
}

function page(runs: ReadonlyArray<LayoutRun>, rules: ReadonlyArray<LayoutRule>): LayoutPage {
  return {
    layout: {
      pageIndex: 0,
      width: 600,
      height: 800,
      runs,
      rules,
      fills: [],
      images: [],
      drawings: [],
      links: [],
      needsOcr: false,
    },
    drawingImages: [],
  };
}

export const blankLayoutPage = (): LayoutPage => page([], []);

export const textLayoutPage = (): LayoutPage => page([run("Canción número uno", 50, 100)], []);

/** Una grilla de 2 × 2 con un texto en cada celda. */
export const tableLayoutPage = (): LayoutPage =>
  page(
    [run("Nombre", 55, 115), run("Monto", 155, 115), run("Uno", 55, 135), run("10", 155, 135)],
    [
      ...[100, 120, 140].map((y) => line(50, y, 250, y)),
      ...[50, 150, 250].map((x) => line(x, 100, x, 140)),
    ],
  );
