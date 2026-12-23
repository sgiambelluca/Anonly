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
});
