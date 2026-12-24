/**
 * Reparar un PDF (`Convert_Engine.md` §6.14 y §14), con `@cantoo/pdf-lib` real
 * sobre archivos rotos escritos a mano.
 */

import { EngineErrorCode, type EngineContext } from "@anonly/shared";
import { PDFName } from "@cantoo/pdf-lib";
import { beforeEach, describe, expect, it } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import { decodeRepairPdfOutput } from "../decode-output.js";

import { contentOf, load } from "./fixtures/pdf-inspect.js";
import { buildPdf, PDF_PASSWORD } from "./fixtures/pdf-tool-fixtures.js";
import { createConvertConfig, createConvertContext } from "./fixtures/test-helpers.js";

/** Un PDF sin índice ni `trailer`: solo los objetos, uno detrás de otro. */
function loose(objects: ReadonlyArray<readonly [number, string]>): ArrayBuffer {
  const body = objects.map(([n, text]) => `${n} 0 obj\n${text}\nendobj\n`).join("");
  return Uint8Array.from(Buffer.from(`%PDF-1.7\n${body}`, "latin1")).buffer;
}

const stream = (data: string): string => `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;

const page = (extra: string): string => `<< /Type /Page ${extra} >>`;

describe("ConvertEngine: reparar un PDF", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    ctx = createConvertContext();
    engine = new ConvertEngine();
    await engine.init(ctx);
  });

  const repair = (buffer: ArrayBuffer, password?: string, context = ctx) =>
    engine.repairPdf(
      { documentId: "doc", buffer, ...(password === undefined ? {} : { password }) },
      context,
    );

  it("repairPdf rebuilds the page tree", async () => {
    // Sin catálogo ni árbol, y con el segundo objeto antes que el primero en número.
    const buffer = loose([
      [7, page("/MediaBox [0 0 200 300] /Contents 8 0 R")],
      [8, stream("0 0 10 10 re f")],
      [3, page("/Contents 4 0 R")],
      [4, stream("5 5 10 10 re f")],
      [5, page("/MediaBox [0 0 100 100] /Contents 99 0 R")],
      [6, page("/MediaBox [0 0 120 120]")],
    ]);

    const result = decodeRepairPdfOutput(await repair(buffer));

    expect(result.pages).toBe(3);
    const doc = await load(result.pdf);
    const [first, second, third] = doc.getPages();
    expect(doc.getPageCount()).toBe(3);
    expect(first?.getSize()).toEqual({ width: 200, height: 300 });
    // Sin `MediaBox`, A4.
    expect(second?.getSize()).toEqual({ width: 595.28, height: 841.89 });
    expect(third?.getSize()).toEqual({ width: 120, height: 120 });
    expect(contentOf(second as NonNullable<typeof second>)).toContain("5 5 10 10 re f");
    // La página descartada no queda adentro del archivo.
    const leftovers = doc.context
      .enumerateIndirectObjects()
      .filter(([, object]) => object.toString().includes("/MediaBox [ 0 0 100 100 ]"));
    expect(leftovers).toEqual([]);
  });

  it("repairPdf keeps a readable tree and drops the page it cannot read", async () => {
    const buffer = loose([
      [1, "<< /Type /Catalog /Pages 2 0 R >>"],
      [2, "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 150 250] >>"],
      [3, page("/Parent 2 0 R")],
      [4, page("/Parent 2 0 R /Contents 90 0 R")],
    ]);

    const result = await repair(buffer);

    expect(result.pages).toBe(1);
    const doc = await load(result.pdf);
    expect(doc.getPage(0).getSize()).toEqual({ width: 150, height: 250 });
    expect(doc.catalog.lookup(PDFName.of("Pages"))).toBeDefined();
  });

  it("repairPdf keeps the password of the file", async () => {
    const buffer = await buildPdf({ encrypt: { userPassword: PDF_PASSWORD, modifying: true } });

    const result = await repair(buffer, PDF_PASSWORD);

    await expect(load(result.pdf)).rejects.toThrow();
    expect((await load(result.pdf, PDF_PASSWORD)).getPageCount()).toBe(1);
  });

  it("repairPdf without a page to recover fails", async () => {
    const failures = [
      loose([]),
      loose([[1, "<< /Type /Catalog >>"]]),
      loose([[3, page("/Contents 99 0 R")]]),
      Uint8Array.from(Buffer.from("esto no es un PDF", "latin1")).buffer,
    ];
    for (const buffer of failures) {
      await expect(repair(buffer)).rejects.toMatchObject({
        code: EngineErrorCode.PDF_TOOL_FAILED,
        details: { tool: "repair", reason: "open" },
      });
    }
  });

  it("repairPdf rejects more pages than the cap", async () => {
    const capped = createConvertContext({}, createConvertConfig({ maxPageCount: 1 }));
    const buffer = loose([
      [3, page("")],
      [4, page("")],
    ]);
    await expect(repair(buffer, undefined, capped)).rejects.toMatchObject({
      details: { tool: "repair", reason: "pages" },
    });
  });
});
