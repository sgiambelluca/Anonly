/**
 * `@anonly/pdf-text` (`core/PDF_Text.md` §5), con `@cantoo/pdf-lib` real: cada
 * caso abre el PDF que sale y sigue las matrices de su contenido.
 */

import type { TextLayerWord } from "@anonly/shared";
import {
  decodePDFRawStream,
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  type PDFPage,
} from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";

import { addTextLayer, buildGlyphlessTrueType, GlyphlessFont } from "../index.js";

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

function contentOf(page: PDFPage): string {
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((_, i) => contents.lookup(i))
      : [contents];
  return streams
    .map((stream) =>
      stream instanceof PDFRawStream
        ? Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1")
        : "",
    )
    .join("\n");
}

/** Dónde empieza cada texto, en el espacio del PDF. */
function textOrigins(content: string): ReadonlyArray<readonly [number, number]> {
  const origins: Array<readonly [number, number]> = [];
  const stack: Matrix[] = [];
  let ctm = IDENTITY;
  let numbers: number[] = [];
  const operands = (): Matrix => {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = numbers.slice(-6);
    return [a, b, c, d, e, f];
  };
  // Lo que no son operadores: comentarios, cadenas y datos de imágenes incrustadas.
  const code = content
    .replace(/%[^\n]*/g, "")
    .replace(/\((?:\\.|[^\\)])*\)/g, "")
    .replace(/ID .*? EI/g, "");
  for (const token of code.split(/\s+/)) {
    if (token !== "" && !Number.isNaN(Number(token))) {
      numbers.push(Number(token));
      continue;
    }
    if (token === "q") stack.push(ctm);
    else if (token === "Q") ctm = stack.pop() ?? ctm;
    else if (token === "cm") ctm = multiply(operands(), ctm);
    else if (token === "Tm") {
      const tm = multiply(operands(), ctm);
      origins.push([Math.round(tm[4] * 10) / 10, Math.round(tm[5] * 10) / 10]);
    }
    numbers = [];
  }
  return origins;
}

const word = (text: string, x = 10, y = 20): TextLayerWord => ({
  text,
  bbox: { x, y, width: 40, height: 10 },
});

/** Guarda con la fuente y vuelve a abrir. */
async function reopen(doc: PDFDocument, font: GlyphlessFont): Promise<PDFDocument> {
  font.finalize();
  return PDFDocument.load(await doc.save(), { updateMetadata: false });
}

function fontKeys(page: PDFPage): ReadonlyArray<string> {
  const fonts = page.node.Resources()?.lookup(PDFName.of("Font"));
  return fonts instanceof PDFDict ? fonts.keys().map((name) => name.asString()) : [];
}

describe("pdf-text", () => {
  it("the glyphless font covers any script", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 300]);
    const font = new GlyphlessFont(doc.context);

    addTextLayer(page, [word("ñandú"), word("Привет", 10, 50), word("漢字😀", 10, 80)], font);
    const out = await reopen(doc, font);

    expect(buildGlyphlessTrueType().length).toBeGreaterThan(0);
    expect(font.characterCount).toBeGreaterThan(10);
    const cmap = out.context
      .enumerateIndirectObjects()
      .map(([, object]) =>
        object instanceof PDFRawStream
          ? Buffer.from(decodePDFRawStream(object).decode()).toString("latin1")
          : "",
      )
      .join("\n");
    for (const unit of ["<00F1>", "<041F>", "<6F22>", "<D83DDE00>"]) expect(cmap).toContain(unit);
  });

  it("text lands on the visible box on every rotation and crop", async () => {
    const doc = await PDFDocument.create();
    const font = new GlyphlessFont(doc.context);
    const angles = [0, 90, 180, 270];
    for (const angle of angles) {
      const page = doc.addPage([200, 300]);
      page.setCropBox(10, 20, 100, 200);
      page.setRotation(degrees(angle));
      addTextLayer(page, [word("uno")], font);
    }
    const out = await reopen(doc, font);

    // La caja empieza en (10, 20) de la página vista y su línea de base va 8 pt más abajo.
    const expected: ReadonlyArray<readonly [number, number]> = [
      [20, 192],
      [38, 30],
      [100, 48],
      [82, 210],
    ];
    out.getPages().forEach((page, i) => {
      expect(textOrigins(contentOf(page)), `giro ${angles[i] ?? 0}`).toEqual([expected[i]]);
    });
  });

  it("an unbalanced page content does not move the text", async () => {
    const doc = await PDFDocument.create();
    const font = new GlyphlessFont(doc.context);
    const contents = [
      "2 0 0 2 50 50 cm",
      "3 0 0 3 0 0 cm q q 1 0 0 1 5 5 cm",
      "Q Q 4 0 0 4 0 0 cm",
      "q % Q\n(Q\\) q) Tj BI /W 1 /H 1 ID Q EI Q 5 0 0 5 0 0 cm",
    ];
    for (const content of contents) {
      const page = doc.addPage([200, 300]);
      page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(content)));
      addTextLayer(page, [word("uno")], font);
    }
    const out = await reopen(doc, font);

    for (const page of out.getPages()) {
      expect(textOrigins(contentOf(page)).at(-1)).toEqual([10, 272]);
    }
  });

  it("a resource named q is not an operator", async () => {
    const doc = await PDFDocument.create();
    const font = new GlyphlessFont(doc.context);
    for (const content of ["/q Do", "/Q Do", "/q gs /ID Do Q q 2 0 0 2 0 0 cm"]) {
      const page = doc.addPage([200, 300]);
      page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(content)));
      addTextLayer(page, [word("uno")], font);
    }
    const out = await reopen(doc, font);

    const contents = out.getPages().map(contentOf);
    // Lo que se agrega antes y después: un `q` y su `Q`, sin contar los nombres.
    for (const content of contents.slice(0, 2)) {
      expect(content.match(/^q$/gm)).toHaveLength(1);
      expect(content.match(/^Q$/gm)).toHaveLength(2);
    }
    for (const content of contents) expect(textOrigins(content).at(-1)).toEqual([10, 272]);
  });

  it("pages that share resources are not changed twice", async () => {
    const doc = await PDFDocument.create();
    const shared = doc.context.register(doc.context.obj({ Font: { GL0: doc.context.nextRef() } }));
    const content = doc.context.register(doc.context.flateStream("q Q"));
    const font = new GlyphlessFont(doc.context);
    const pages = [doc.addPage([200, 300]), doc.addPage([200, 300])] as const;
    for (const page of pages) {
      page.node.set(PDFName.of("Resources"), shared);
      page.node.set(PDFName.of("Contents"), content);
    }

    addTextLayer(pages[0], [word("uno")], font);
    addTextLayer(pages[1], [word("dos"), word("tres", 10, 40)], font);
    const out = await reopen(doc, font);

    const [first, second] = out.getPages() as [PDFPage, PDFPage];
    expect(textOrigins(contentOf(first))).toHaveLength(1);
    expect(textOrigins(contentOf(second))).toHaveLength(2);
    // El nombre que ya estaba no se pisa, y el diccionario compartido queda igual.
    expect(fontKeys(first)).toEqual(["/GL0", "/GL1"]);
    expect(fontKeys(second)).toEqual(["/GL0", "/GL1"]);
    const original = out.context.lookup(shared, PDFDict).lookup(PDFName.of("Font"), PDFDict);
    expect(original.keys()).toHaveLength(1);
  });

  it("drops boxes without area or outside the page and leaves the page alone", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 300]);
    const font = new GlyphlessFont(doc.context);

    addTextLayer(
      page,
      [{ text: "nada", bbox: { x: 10, y: 10, width: 0, height: 10 } }, word("fuera", 500, 10)],
      font,
    );

    expect(page.node.Contents()).toBeUndefined();
    addTextLayer(page, [word("fuera", 500, 10), word("dentro")], font);
    const out = await reopen(doc, font);
    expect(textOrigins(contentOf(out.getPage(0)))).toHaveLength(1);
  });
});
