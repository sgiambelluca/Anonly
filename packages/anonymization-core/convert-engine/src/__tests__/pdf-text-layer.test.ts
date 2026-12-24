/** El texto invisible de «Hacer buscable» (`Convert_Engine.md` §6.15 y §14). */

import { EngineErrorCode, type EngineContext, type TextLayerWord } from "@anonly/shared";
import { degrees, PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { beforeEach, describe, expect, it } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { PdfTextLayer } from "../convert.types.js";

import { contentOf, load, textOrigins } from "./fixtures/pdf-inspect.js";
import { PDF_OWNER_PASSWORD, PDF_PASSWORD } from "./fixtures/pdf-tool-fixtures.js";
import { createConvertContext } from "./fixtures/test-helpers.js";

const word = (text: string): TextLayerWord => ({
  text,
  bbox: { x: 10, y: 20, width: 40, height: 10 },
});

describe("ConvertEngine: texto invisible", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    ctx = createConvertContext();
    engine = new ConvertEngine();
    await engine.init(ctx);
  });

  const addLayer = async (
    buffer: ArrayBuffer,
    pages: ReadonlyArray<PdfTextLayer>,
    password?: string,
  ): Promise<ArrayBuffer> => {
    const source = { buffer, ...(password === undefined ? {} : { password }) };
    const output = await engine.editPdf(
      { documentId: "doc", sources: [source], edit: { tool: "text-layer", pages } },
      ctx,
    );
    return (output.parts[0] as { readonly pdf: ArrayBuffer }).pdf;
  };

  it("the text layer lands on the words of a rotated page", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]).setRotation(degrees(90));
    const buffer = (await doc.save()).slice().buffer;

    const pdf = await addLayer(buffer, [{ pageIndex: 0, words: [word("uno")] }]);

    const out = await load(pdf);
    // En la página vista la caja está en (10, 20) y la línea de base 8 pt más abajo.
    expect(textOrigins(contentOf(out.getPage(0)))).toEqual([[28, 10]]);
    expect(out.getPage(0).getRotation().angle).toBe(90);
  });

  it("a page that already has text is skipped", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([200, 300]).drawText("Texto inventado", { x: 10, y: 10, font, size: 12 });
    doc.addPage([200, 300]);
    doc.encrypt({ userPassword: PDF_PASSWORD, ownerPassword: PDF_OWNER_PASSWORD });
    const buffer = (await doc.save()).slice().buffer;

    const pdf = await addLayer(
      buffer,
      [
        { pageIndex: 0, words: [word("uno")] },
        { pageIndex: 1, words: [word("dos")] },
      ],
      PDF_PASSWORD,
    );

    const out = await load(pdf, PDF_PASSWORD);
    expect(textOrigins(contentOf(out.getPage(0)))).toHaveLength(1);
    expect(contentOf(out.getPage(0))).not.toContain("/GL0");
    expect(textOrigins(contentOf(out.getPage(1)))).toEqual([[10, 272]]);
    // Sigue cifrado como entró.
    await expect(load(pdf)).rejects.toThrow();
  });

  it("the text layer rejects a page that is not there", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]);
    const buffer = (await doc.save()).slice().buffer;

    await expect(addLayer(buffer, [{ pageIndex: 1, words: [word("uno")] }])).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
  });
});
