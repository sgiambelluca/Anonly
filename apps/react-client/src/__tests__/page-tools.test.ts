import { describe, expect, it } from "vitest";

import {
  arrangedDetail,
  cropFor,
  DEFAULT_PDF_OPTIONS,
  insertedPages,
  isUntouched,
  megasToBytes,
  movePage,
  nextRange,
  nextScale,
  numberingFor,
  pagesOf,
  parsePages,
  partsByPage,
  rotatePage,
  SHEET_SCALES,
  splitFor,
  toggleCut,
  watermarkFor,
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
  const split = (patch: Partial<typeof DEFAULT_PDF_OPTIONS>, pageCount = 5) =>
    splitFor({ ...DEFAULT_PDF_OPTIONS, ...patch }, pageCount);

  it("reparte las páginas entre los cortes", () => {
    const cuts = toggleCut(toggleCut([], 4), 2);
    expect(cuts).toEqual([2, 4]);
    expect(toggleCut(cuts, 2)).toEqual([4]);
    expect(split({ cuts: [] })).toBeNull();
    expect(partsByPage(split({ cuts }), null, 5)).toEqual([[0], [0], [1], [1], [2]]);
    const bySize = split({ splitBy: "size" });
    expect(partsByPage(bySize, null, 2)).toEqual([[0], [0]]);
    expect(partsByPage(bySize, [1], 2)).toEqual([[0], [1]]);
  });

  it("separa cada tantas páginas, y la última parte lleva las que quedan", () => {
    const every = split({ splitBy: "every", splitEvery: "2" });
    expect(every).toEqual({ by: "every", count: 2 });
    expect(partsByPage(every, null, 5)).toEqual([[0], [0], [1], [1], [2]]);
    for (const splitEvery of ["", "0", "-1", "1.5"]) {
      expect(split({ splitBy: "every", splitEvery })).toBeNull();
    }
  });

  it("saca los rangos pedidos y deja afuera lo demás", () => {
    const ranges = [
      { from: "4", to: "3" },
      { from: "1", to: "1" },
    ];
    const asked = split({ splitBy: "ranges", ranges, joinRanges: true });
    expect(asked).toEqual({
      by: "ranges",
      ranges: [
        { from: 2, to: 3 },
        { from: 0, to: 0 },
      ],
      join: true,
    });
    expect(partsByPage(asked, null, 5)).toEqual([[1], [], [0], [0], []]);
    expect(nextRange(ranges, 9)).toEqual({ from: "5", to: "9" });
    expect(nextRange([{ from: "1", to: "9" }], 9)).toEqual({ from: "9", to: "9" });
    for (const range of [
      { from: "", to: "2" },
      { from: "0", to: "2" },
      { from: "1", to: "6" },
    ]) {
      expect(split({ splitBy: "ranges", ranges: [...ranges, range] })).toBeNull();
    }
  });

  it("entiende las páginas escritas", () => {
    expect(parsePages("3, 1-2,8 ", 10)).toEqual([0, 1, 2, 7]);
    expect(parsePages("5 - 4, 4,", 10)).toEqual([3, 4]);
    expect(parsePages("2-999999999", 3)).toEqual([1, 2]);
    for (const typed of ["", "a", "1-", "0", "1;2", "11"]) {
      expect(parsePages(typed, 10)).toBeNull();
    }
  });

  it("arma los números, y el doble faz solo si hay un lado de afuera", () => {
    const numbering = (patch: Partial<typeof DEFAULT_PDF_OPTIONS>) =>
      numberingFor({ ...DEFAULT_PDF_OPTIONS, ...patch }, 5);
    expect(numbering({ facing: true })).toEqual({
      vertical: "bottom",
      horizontal: "center",
      margin: 34,
      template: "{n}",
      first: 1,
      facing: false,
      style: { font: "helvetica", fontSize: 12, color: "#111827" },
    });
    const outside = { vertical: "top", horizontal: "right" } as const;
    expect(
      numbering({ numberAt: outside, facing: true, numberPages: "2-3", numberFirst: "7" }),
    ).toMatchObject({ ...outside, facing: true, pages: [1, 2], first: 7 });
    expect(numbering({ numberFirst: "" })).toBeNull();
    expect(numbering({ numberPages: "" })).toBeNull();
  });

  it("arma la marca de agua con un texto o una imagen", () => {
    const mark = (patch: Partial<typeof DEFAULT_PDF_OPTIONS>) =>
      watermarkFor({ ...DEFAULT_PDF_OPTIONS, ...patch }, 5);
    expect(mark({ markText: " COPIA " })).toEqual({
      content: { kind: "text", text: "COPIA", color: "#6b7280" },
      direction: "diagonal",
      repeat: false,
      size: 0.6,
      opacity: 0.25,
      layer: "above",
    });
    expect(mark({ markText: " " })).toBeNull();
    expect(mark({ markWith: "image" })).toBeNull();
    const image = { bytes: new ArrayBuffer(1), format: "png", widthPx: 2, heightPx: 1 } as const;
    const markImage = { url: "blob:logo", image, name: "Logo.png" };
    expect(mark({ markWith: "image", markImage, markText: "", markPages: "1" })).toMatchObject({
      content: { kind: "image", image },
      pages: [0],
    });
    expect(mark({ markPages: "9" })).toBeNull();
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
