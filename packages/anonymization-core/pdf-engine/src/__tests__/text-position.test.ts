/**
 * ADR-259: la posición de cada palabra y de cada imagen, contra lo que dibuja
 * el PDF. Con `pdfjs-dist` real y archivos escritos a mano: los generadores no
 * escriben un renglón en varios `Tj` ni un Form con `/Matrix`.
 */
import type { EngineContext, Word } from "@anonly/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PdfEngine } from "../pdf.engine.js";
import type { PdfEngineOutput } from "../pdf.types.js";

import { buildMinimalPdf, buildPdfFromObjects } from "./fixtures/raw-pdf.js";
import { createEngineContext } from "./fixtures/test-helpers.js";

const PAGE = "/MediaBox [0 0 612 792] /Contents 5 0 R";
const FONT = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

function stream(dictionary: string, content: string): string {
  return `<< ${dictionary} /Length ${content.length} >>\nstream\n${content}\nendstream`;
}

/** Catálogo, páginas y una página (3), fuente (4), contenido (5) y lo que se agregue. */
function pageWith(content: string, page: string, extra: ReadonlyArray<string>): ArrayBuffer {
  return buildPdfFromObjects([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R ${PAGE} ${page} >>`,
    FONT,
    stream("", content),
    ...extra,
  ]);
}

describe("ADR-259: el texto escrito corre la posición", () => {
  let engine: PdfEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new PdfEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    await engine.dispose();
  });

  async function read(buffer: ArrayBuffer): Promise<PdfEngineOutput> {
    return engine.process(
      { documentId: "position", buffer, sourceFormat: "pdf", readHiddenLayer: false },
      ctx,
    );
  }

  async function wordsOf(buffer: ArrayBuffer): Promise<ReadonlyArray<Word>> {
    return (await read(buffer)).document.pages[0]!.words;
  }

  function expectSamePlaces(actual: ReadonlyArray<Word>, expected: ReadonlyArray<Word>): void {
    expect(actual.map((w) => w.text)).toEqual(expected.map((w) => w.text));
    actual.forEach((word, i) => {
      for (const side of ["x", "y", "width", "height"] as const) {
        expect(word.bbox[side], `${word.text}.${side}`).toBeCloseTo(expected[i]!.bbox[side], 1);
      }
    });
  }

  it("a line written in several Tj keeps every word over its ink (ADR-259)", async () => {
    const line = (shown: string): ArrayBuffer =>
      buildMinimalPdf(`BT /F1 12 Tf 14 TL 50 700 Td ${shown} T* (Otro renglon) Tj ET`);
    const whole = await wordsOf(line("(Juan Carlos Perez Gomez) Tj"));
    // "Juan Carlos " en Helvetica: 5.613 milésimas de em, a 12 pt.
    expect(whole.find((w) => w.text === "Perez")!.bbox.x).toBeCloseTo(50 + 67.36, 1);

    expectSamePlaces(await wordsOf(line("(Juan Carlos ) Tj (Perez Gomez) Tj")), whole);
    expectSamePlaces(await wordsOf(line("(Juan Car) Tj (los Perez ) Tj (Gomez) Tj")), whole);
    expectSamePlaces(await wordsOf(line("(Juan Carlos ) Tj 1 0 0 rg (Perez Gomez) Tj")), whole);
    expectSamePlaces(await wordsOf(line("[(Juan Car)] TJ [(los ) (Perez Gomez)] TJ")), whole);

    // Con espaciados y escalado horizontal, la cuenta es la misma.
    const spaced = (shown: string): ArrayBuffer => line(`1 Tc 3 Tw 80 Tz ${shown}`);
    expectSamePlaces(
      await wordsOf(spaced("(Juan Carlos ) Tj (Perez Gomez) Tj")),
      await wordsOf(spaced("(Juan Carlos Perez Gomez) Tj")),
    );

    // Dentro de un sello.
    const stamp = (shown: string): ArrayBuffer =>
      pageWith("", "/Annots [6 0 R]", [
        "<< /Type /Annot /Subtype /Stamp /Rect [300 300 500 330] /F 4 /AP << /N 7 0 R >> >>",
        stream(
          "/Type /XObject /Subtype /Form /BBox [0 0 200 30] /Resources << /Font << /F1 4 0 R >> >>",
          `BT /F1 12 Tf 5 10 Td ${shown} ET`,
        ),
      ]);
    const stamped = await wordsOf(stamp("(Firmado ) Tj (Perez) Tj"));
    expect(stamped.map((w) => w.text)).toEqual(["Firmado", "Perez"]);
    // "Firmado " en Helvetica: 3.945 milésimas de em, a 12 pt.
    expect(stamped[1]!.bbox.x).toBeCloseTo(305 + 47.34, 1);
  });

  it("a Form with a matrix places its words and images (ADR-259)", async () => {
    const inside = "BT /F1 12 Tf 10 20 Td (dentro del form) Tj ET q 300 0 0 285 20 300 cm /Im Do Q";
    const form = (matrix: string, content: string): string =>
      stream(
        `/Type /XObject /Subtype /Form /BBox [0 0 600 700] ${matrix} /Resources << /Font << /F1 4 0 R >> /XObject << /Im 7 0 R >> >>`,
        content,
      );
    const image = stream(
      "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8",
      "0",
    );
    const resources = "/Resources << /Font << /F1 4 0 R >> /XObject << /Fm 6 0 R /Im 7 0 R >> >>";
    const after = "BT /F1 12 Tf 50 50 Td (texto de afuera) Tj ET";
    const withMatrix = await read(
      pageWith(`/Fm Do ${after}`, resources, [form("/Matrix [1 0 0 1 100 30]", inside), image]),
    );
    const plain = await read(
      pageWith(`q 1 0 0 1 100 30 cm ${inside} Q ${after}`, resources, [form("", ""), image]),
    );
    expectSamePlaces(withMatrix.document.pages[0]!.words, plain.document.pages[0]!.words);
    expect(withMatrix.document.pages[0]!.words.map((w) => w.text)).toContain("afuera");
    const [region] = withMatrix.ocrRegions;
    expect(region?.bbox.x).toBeCloseTo(120, 0);
    expect(region?.bbox.y).toBeCloseTo(792 - 30 - 300 - 285, 0);
    expect(withMatrix.ocrRegions).toEqual(plain.ocrRegions);
  });

  it("an annotation with a matrix keeps its words in place (ADR-259)", async () => {
    // La apariencia está al doble y `/Matrix` la achica: entra justo en `/Rect`.
    const words = await wordsOf(
      pageWith("", "/Annots [6 0 R]", [
        "<< /Type /Annot /Subtype /Stamp /Rect [300 300 400 315] /F 4 /AP << /N 7 0 R >> >>",
        stream(
          "/Type /XObject /Subtype /Form /BBox [0 0 200 30] /Matrix [0.5 0 0 0.5 0 0] /Resources << /Font << /F1 4 0 R >> >>",
          "BT /F1 24 Tf 10 8 Td (Perez) Tj ET",
        ),
      ]),
    );
    expect(words.map((w) => w.text)).toEqual(["Perez"]);
    expect(words[0]!.bbox.x).toBeCloseTo(305, 1);
    // "Perez" en Helvetica: 2.612 milésimas de em, a 12 pt efectivos.
    expect(words[0]!.bbox.width).toBeCloseTo(31.34, 1);
  });

  /** Las palabras de un sello escrito en `content`, detrás de una página con `page`. */
  function stamped(page: string, content: string, previous?: string): ArrayBuffer {
    const appearance = (shown: string): string =>
      stream(
        "/Type /XObject /Subtype /Form /BBox [0 0 200 30] /Resources << /Font << /F1 4 0 R >> >>",
        shown,
      );
    const annot = (y: number, form: number): string =>
      `<< /Type /Annot /Subtype /Stamp /Rect [300 ${y} 500 ${y + 30}] /F 4 /AP << /N ${form} 0 R >> >>`;
    const annots = previous === undefined ? "[6 0 R]" : "[8 0 R 6 0 R]";
    return pageWith(page, `/Resources << /Font << /F1 4 0 R >> >> /Annots ${annots}`, [
      annot(300, 7),
      appearance(content),
      ...(previous === undefined ? [] : [annot(500, 9), appearance(previous)]),
    ]);
  }

  const STAMP_TEXT = "BT /F1 12 Tf 5 10 Td (Firmado por: ) Tj (Perez) Tj ET";

  async function stampWords(buffer: ArrayBuffer): Promise<ReadonlyArray<Word>> {
    return (await wordsOf(buffer)).filter((w) => w.bbox.x >= 300 && w.bbox.y > 400);
  }

  it("the spacing left by the page does not reach an annotation (ADR-259)", async () => {
    const clean = await stampWords(stamped("", STAMP_TEXT));
    expect(clean.map((w) => w.text)).toEqual(["Firmado", "por:", "Perez"]);
    for (const spacing of ["20 Tc", "30 Tw"]) {
      const page = `BT ${spacing} /F1 12 Tf 50 700 Td (hola a todos) Tj ET`;
      expectSamePlaces(await stampWords(stamped(page, STAMP_TEXT)), clean);
      // La que dejó la anotación anterior tampoco.
      const previous = `BT ${spacing} /F1 12 Tf 5 10 Td (a b) Tj ET`;
      const after = await stampWords(stamped("", STAMP_TEXT, previous));
      expectSamePlaces(
        after.filter((w) => w.bbox.y > 450),
        clean,
      );
    }
  });

  it("an annotation starts from the base matrix of the page (ADR-259)", async () => {
    const clean = await stampWords(stamped("", STAMP_TEXT));
    const page = "0.5 0 0 -0.5 0 800 cm BT /F1 24 Tf 1 0 0 -1 100 200 Tm (hola) Tj ET";
    const words = await stampWords(stamped(page, STAMP_TEXT));
    expectSamePlaces(words, clean);
  });

  it("a Type3 font with its own scale keeps every word over its ink (ADR-259)", async () => {
    // Cada glifo mide 50 unidades con `FontMatrix` 0,01: medio cuerpo, 6 pt a 12 pt.
    const glyph = stream("", "50 0 d0 0 0 40 70 re f");
    const unicode = stream(
      "",
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def " +
        "1 begincodespacerange <00> <ff> endcodespacerange " +
        "1 beginbfrange <20> <7e> <0020> endbfrange endcmap end end",
    );
    const letters = [..."abcde"].map((c) => `/${c} 7 0 R`).join(" ");
    const font =
      "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 75 75] /FontMatrix [0.01 0 0 0.01 0 0] " +
      `/CharProcs << ${letters} /space 7 0 R >> ` +
      "/Encoding << /Differences [32 /space 97 /a /b /c /d /e] >> " +
      `/FirstChar 32 /LastChar 101 /Widths [${Array(70).fill(50).join(" ")}] /ToUnicode 8 0 R >>`;
    const words = await wordsOf(
      pageWith(
        "BT /T 12 Tf 50 600 Td (aaa bbb ) Tj (ccc ddd) Tj ET",
        "/Resources << /Font << /T 6 0 R >> >>",
        [font, glyph, unicode],
      ),
    );
    expect(words.map((w) => w.text)).toEqual(["aaa", "bbb", "ccc", "ddd"]);
    words.forEach((word, i) => {
      expect(word.bbox.x, word.text).toBeCloseTo(50 + i * 24, 1);
      expect(word.bbox.width, word.text).toBeCloseTo(18, 1);
    });
  });

  it("a page with UserUnit keeps the whole word inside its box (ADR-259)", async () => {
    const page = (unit: string): ArrayBuffer =>
      pageWith(
        "BT /F1 12 Tf 50 700 Td (Juan Perez) Tj ET",
        `/Resources << /Font << /F1 4 0 R >> >> ${unit}`,
        [],
      );
    const plain = await wordsOf(page(""));
    const doubled = await wordsOf(page("/UserUnit 2"));
    expect(doubled.map((w) => w.text)).toEqual(["Juan", "Perez"]);
    doubled.forEach((word, i) => {
      for (const side of ["x", "y", "width", "height"] as const) {
        expect(word.bbox[side], `${word.text}.${side}`).toBeCloseTo(2 * plain[i]!.bbox[side], 1);
      }
    });

    const layout = async (buffer: ArrayBuffer) => {
      const [first] = await engine.readLayout(
        { documentId: "position", buffer, images: false },
        ctx,
      );
      return first!.runs[0]!;
    };
    const run = await layout(page(""));
    const big = await layout(page("/UserUnit 2"));
    expect(big.text).toBe(run.text);
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(big.bbox[side], side).toBeCloseTo(2 * run.bbox[side], 1);
    }
  });

  it("raised text keeps every word over its ink (ADR-259)", async () => {
    const line = (shown: string): ArrayBuffer =>
      buildMinimalPdf(`BT /F1 12 Tf 50 700 Td ${shown} ET`);
    const whole = "(iiiiiiii WWWW Perez) Tj";
    const flat = await wordsOf(line(whole));
    const raised = await wordsOf(line(`5 Ts ${whole}`));
    expectSamePlaces(
      raised,
      flat.map((w) => ({ ...w, bbox: { ...w.bbox, y: w.bbox.y - 5 } })),
    );

    // Lo que sigue en el renglón, ya sin elevar, no se corre.
    const mixed = await wordsOf(line("(iiiiiiii ) Tj 5 Ts (WWWW ) Tj 0 Ts (Perez) Tj"));
    expect(mixed.map((w) => w.text)).toEqual(["iiiiiiii", "WWWW", "Perez"]);
    mixed.forEach((word, i) => {
      expect(word.bbox.x, word.text).toBeCloseTo(flat[i]!.bbox.x, 1);
      // pdf.js deja el espacio final en el ítem que corta al cambiar `Ts`, y un
      // ítem de una palabra usa su ancho entero (caso 44): cubre, no se achica.
      expect(word.bbox.width, word.text).toBeGreaterThanOrEqual(flat[i]!.bbox.width - 0.05);
    });
    expect(mixed[1]!.bbox.y).toBeCloseTo(flat[1]!.bbox.y - 5, 1);
    expect(mixed[2]!.bbox.y).toBeCloseTo(flat[2]!.bbox.y, 1);
  });

  it("an annotation with its own spacing keeps every word over its ink (ADR-259)", async () => {
    const annotation = async (shown: string): Promise<ReadonlyArray<Word>> =>
      stampWords(stamped("", `BT /F1 12 Tf 5 10 Td ${shown} ET`));
    // En Helvetica a 12 pt: "Juan" 26,016, el espacio 3,336 y "Perez" 31,344.
    const cases: ReadonlyArray<readonly [string, number, number, number]> = [
      ["(Juan Perez) Tj", 26.016, 334.352, 31.344],
      ["3 Tc (Juan Perez) Tj", 38.016, 349.352, 46.344],
      ["20 Tw (Juan Perez) Tj", 26.016, 354.352, 31.344],
      ["[(Ju) -1000 (an ) -2000 (Perez)] TJ", 38.016, 370.352, 31.344],
    ];
    for (const [shown, juan, x, perez] of cases) {
      const words = await annotation(shown);
      expect(words.map((w) => w.text)).toEqual(["Juan", "Perez"]);
      expect(words[0]!.bbox.x, shown).toBeCloseTo(305, 2);
      expect(words[0]!.bbox.width, shown).toBeCloseTo(juan, 2);
      expect(words[1]!.bbox.x, shown).toBeCloseTo(x, 2);
      expect(words[1]!.bbox.width, shown).toBeCloseTo(perez, 2);
    }

    // El `TL` de la página no llega: `T*` sin `TL` propio no baja el renglón.
    const page = "BT 20 TL /F1 12 Tf 50 700 Td (hola) Tj ET";
    const lines = await stampWords(
      stamped(page, "BT /F1 12 Tf 5 10 Td (Juan) Tj T* (Perez) Tj ET"),
    );
    expect(lines.map((w) => w.text).sort()).toEqual(["Juan", "Perez"]);
    expect(lines[0]!.bbox.y).toBeCloseTo(lines[1]!.bbox.y, 2);

    // `readLayout` tampoco lo hereda: los dos quedan a la misma altura.
    const [layout] = await engine.readLayout(
      {
        documentId: "position",
        buffer: stamped(page, "BT /F1 12 Tf 5 10 Td (Juan) Tj T* (Perez) Tj ET"),
        images: false,
      },
      ctx,
    );
    const stampRuns = layout!.runs.filter((r) => r.bbox.x >= 300);
    expect(stampRuns.length).toBeGreaterThan(0);
    for (const run of stampRuns) expect(run.bbox.y).toBeCloseTo(stampRuns[0]!.bbox.y, 1);
  });

  it("a word reaches the ink of its last letter (ADR-259)", async () => {
    // Helvetica a 12 pt. "Perez" 31,344; cuatro ajustes de -90 le suman 4,32.
    // "z" 6; "Juan" 26,016. Cada `Tc` entre dos letras corre la siguiente.
    const adjusted = "[(Juan P) -90 (e) -90 (r) -90 (e) -90 (z)] TJ";
    const cases: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
      [adjusted, [26.016, 35.664]],
      ["[(P) -90 (e) -90 (r) -90 (e) -90 (z)] TJ", [35.664]],
      ["-1 Tc (Juan Perez) Tj", [23.016, 27.344]],
      ["-1 Tc (Perez) Tj", [27.344]],
      ["-3 Tc (z) Tj", [6]],
    ];
    for (const [shown, widths] of cases) {
      const onPage = await wordsOf(buildMinimalPdf(`BT /F1 12 Tf 55 710 Td ${shown} ET`));
      const inStamp = await stampWords(stamped("", `BT /F1 12 Tf 5 10 Td ${shown} ET`));
      for (const words of [onPage, inStamp]) {
        expect(words, shown).toHaveLength(widths.length);
        words.forEach((word, i) =>
          expect(word.bbox.width, `${shown} ${word.text}`).toBeCloseTo(widths[i]!, 2),
        );
      }
      expect(inStamp[0]!.bbox.x).toBeCloseTo(305, 2);
    }

    // `readLayout`, en la anotación: el renglón llega hasta la última letra.
    const [layout] = await engine.readLayout(
      {
        documentId: "position",
        buffer: stamped("", "BT /F1 12 Tf 5 10 Td -1 Tc (Juan Perez) Tj ET"),
        images: false,
      },
      ctx,
    );
    // "Juan Perez" 60,696, con 9 `Tc` entre sus letras.
    expect(layout!.runs[0]!.bbox.width).toBeCloseTo(51.696, 2);
  });
});
