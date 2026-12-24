import { describe, expect, it } from "vitest";

import {
  arrangedDetail,
  cropFor,
  DEFAULT_PDF_OPTIONS,
  insertedPages,
  isUntouched,
  megasToBytes,
  movePage,
  nextScale,
  pagesOf,
  partsOf,
  rotatePage,
  SHEET_SCALES,
  toggleCut,
} from "../components/convert/pageTools.js";

const labels = (pages: ReturnType<typeof pagesOf>) => pages.map((page) => page.label);

describe("las páginas de «Ordenar, girar o borrar» (ADR-258 §10)", () => {
  const pages = pagesOf("a", 3);

  it("mueve y gira sin tocar las demás", () => {
    const moved = movePage(pages, "a:2", "a:0");
    expect(labels(moved)).toEqual(["3", "1", "2"]);
    expect(movePage(pages, "a:2", "a:2")).toBe(pages);
    expect(movePage(pages, "no", "a:0")).toBe(pages);
    let turned = pages;
    for (const rotation of [90, 180, 270, 0]) {
      turned = rotatePage(turned, "a:1");
      expect(turned.map((page) => page.rotation)).toEqual([0, rotation, 0]);
    }
  });

  it("dice cuántas quedan y de dónde salieron las que se sumaron", () => {
    const names = new Map([
      ["b", "Anexo.pdf"],
      ["c", "Otro.pdf"],
    ]);
    expect(arrangedDetail(pages, 3, names)).toBeNull();
    expect(arrangedDetail(pages.slice(1), 3, names)).toBe("Quedan 2 de 3 páginas");
    expect(arrangedDetail(pages.slice(2), 3, names)).toBe("Queda 1 de 3 páginas");
    const annex = insertedPages("b", "Anexo.pdf", 2, 0);
    expect(annex.map((page) => [page.label, page.name])).toEqual([
      ["A1", "Página 1 de Anexo.pdf"],
      ["A2", "Página 2 de Anexo.pdf"],
    ]);
    expect(arrangedDetail([...pages, ...annex], 3, names)).toBe("5 páginas, con 2 de Anexo.pdf");
    const other = insertedPages("c", "Otro.pdf", 1, 1);
    expect(labels(other)).toEqual(["B1"]);
    expect(arrangedDetail([...pages, ...annex, ...other], 3, names)).toBe(
      "6 páginas, con 3 de 2 archivos",
    );
  });

  it("el zoom recorre los tamaños y para en las puntas", () => {
    expect(nextScale(1, -1)).toBeNull();
    expect(SHEET_SCALES.map((scale) => nextScale(scale, 1))).toEqual([1.5, 2, 3, 4, null]);
    expect(nextScale(4, -1)).toBe(3);
  });

  it("sabe si no se cambió nada", () => {
    expect(isUntouched(pages, 3)).toBe(true);
    expect(isUntouched(rotatePage(pages, "a:0"), 3)).toBe(false);
    expect(isUntouched(movePage(pages, "a:0", "a:1"), 3)).toBe(false);
    expect(isUntouched(pages.slice(1), 3)).toBe(false);
  });
});

describe("las opciones de separar y recortar (ADR-258 §5)", () => {
  it("cuenta las partes que dejan los cortes", () => {
    const cuts = toggleCut(toggleCut([], 7), 3);
    expect(cuts).toEqual([3, 7]);
    expect(partsOf(cuts, 8)).toEqual([
      { number: 1, pages: "páginas 1 a 3" },
      { number: 2, pages: "páginas 4 a 7" },
      { number: 3, pages: "página 8" },
    ]);
    expect(toggleCut(cuts, 3)).toEqual([7]);
    expect(partsOf([], 4)).toEqual([{ number: 1, pages: "páginas 1 a 4" }]);
  });

  it("no acepta una medida vacía, negativa o que no es un número", () => {
    expect(megasToBytes("2,5")).toBe(2_500_000);
    for (const typed of ["", "0", "-3", "diez"]) {
      expect(megasToBytes(typed)).toBeNull();
      expect(
        cropFor({ ...DEFAULT_PDF_OPTIONS, cropBy: "margin", cropMillimeters: typed }),
      ).toBeNull();
    }
    expect(cropFor(DEFAULT_PDF_OPTIONS)).toEqual({ mode: "content" });
    const inch = cropFor({ ...DEFAULT_PDF_OPTIONS, cropBy: "margin", cropMillimeters: "25.4" });
    expect(inch).toEqual({ mode: "margin", points: 72 });
  });
});
