/**
 * La fuente sin glifos de la capa de texto (ADR-244 §6), con la librería real:
 * el TrueType mínimo, el `ToUnicode` por documento y la geometría de cada palabra.
 */
import type * as PdfLibModule from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";

import { buildGlyphlessTrueType, GlyphlessFont } from "../glyphless-font.js";

async function newFont(): Promise<{
  readonly font: GlyphlessFont;
  readonly actual: typeof PdfLibModule;
  readonly pdfDoc: PdfLibModule.PDFDocument;
}> {
  const actual = await import("@cantoo/pdf-lib");
  const pdfDoc = await actual.PDFDocument.create();
  return { font: new GlyphlessFont(pdfDoc.context), actual, pdfDoc };
}

describe("buildGlyphlessTrueType (ADR-244 §6)", () => {
  it("is a 412-byte sfnt with the nine tables and the head checksum adjustment", () => {
    const bytes = buildGlyphlessTrueType();
    expect(bytes.length).toBe(412);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0)).toBe(0x00010000);
    expect(view.getUint16(4)).toBe(9);
    const tags = Array.from({ length: 9 }, (_, i) =>
      String.fromCharCode(...bytes.subarray(12 + 16 * i, 16 + 16 * i)),
    );
    expect(tags).toEqual(["cmap", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "name", "post"]);
    // La suma de todo el archivo, ya con el ajuste, es la constante del formato.
    let sum = 0;
    for (let i = 0; i + 3 < bytes.length; i += 4) sum = (sum + view.getUint32(i)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });
});

describe("GlyphlessFont", () => {
  it("gives each distinct character one CID and writes a ToUnicode with all of them", async () => {
    const { font, pdfDoc } = await newFont();
    const words = [
      { text: "ab", bbox: { x: 10, y: 20, width: 20, height: 10 } },
      { text: "ba😀", bbox: { x: 40, y: 20, width: 30, height: 10 } },
    ];
    font.buildPageOperators(words, 100, "GL");
    // a, b, el espacio de la separación y el emoji (un code point fuera del plano básico).
    expect(font.characterCount).toBe(4);

    font.finalize();
    const toUnicode = pdfDoc.context.lookup(font.fontRef);
    expect(toUnicode).toBeDefined();
    // finalize es idempotente: un save reintentado reasigna lo mismo.
    expect(() => font.finalize()).not.toThrow();
  });

  it("writes one text object per word, invisible, fitted to its box and rotated by the box", async () => {
    const { font } = await newFont();
    const ops = font.buildPageOperators(
      [
        { text: "Hola", bbox: { x: 10, y: 20, width: 40, height: 12 } },
        { text: "giro", bbox: { x: 10, y: 50, width: 12, height: 40, rotation: 90 } },
        { text: "vuelta", bbox: { x: 60, y: 50, width: 36, height: 12, rotation: 180 } },
        { text: "izq", bbox: { x: 100, y: 50, width: 12, height: 30, rotation: 270 } },
      ],
      100,
      "GL",
    );
    const objects = ops.trim().split("\n");
    expect(objects).toHaveLength(4);
    for (const object of objects) {
      expect(object.startsWith("BT /GL ")).toBe(true);
      expect(object).toContain(" 3 Tr ");
      expect(object.endsWith(" Tj ET")).toBe(true);
    }
    // Rotación 0: avance en +x; la línea de base a un quinto del cuerpo sobre el borde de abajo.
    expect(objects[0]).toContain(" 1 0 0 1 10 70.4 Tm ");
    // 90°: avance en +y. 180°: en -x. 270°: en -y.
    expect(objects[1]).toMatch(/ 0 1 -1 0 /);
    expect(objects[2]).toMatch(/ -1 0 0 -1 /);
    expect(objects[3]).toMatch(/ 0 -1 1 0 /);
  });

  it("separates words with a space except the last one, and never emits an empty word", async () => {
    const { font } = await newFont();
    const ops = font.buildPageOperators(
      [
        { text: "uno", bbox: { x: 0, y: 0, width: 30, height: 10 } },
        { text: "", bbox: { x: 0, y: 20, width: 30, height: 10 } },
        { text: "dos", bbox: { x: 0, y: 40, width: 30, height: 10 } },
      ],
      100,
      "GL",
    );
    const hex = ops
      .trim()
      .split("\n")
      .map((line) => /<([0-9a-f]+)>/.exec(line)?.[1] ?? "");
    // uno + espacio: 4 CID; dos sin espacio: 3.
    expect(hex.map((h) => h.length / 4)).toEqual([4, 3]);
  });

  it("clamps Tz to a sane range for degenerate boxes", async () => {
    const { font } = await newFont();
    const ops = font.buildPageOperators(
      [{ text: "x", bbox: { x: 0, y: 0, width: 0, height: 10 } }],
      100,
      "GL",
    );
    expect(ops).toContain(" 1 Tz ");
  });
});
