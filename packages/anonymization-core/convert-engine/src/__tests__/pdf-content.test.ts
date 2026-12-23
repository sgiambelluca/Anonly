/**
 * Leer y cortar el contenido de una página (`Convert_Engine.md` §6.12).
 */

import type { EngineContext } from "@anonly/shared";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import { cutContent, parseContent, UnreadableContent } from "../pdf-content.js";

import { createConvertContext } from "./fixtures/test-helpers.js";

const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (data: Uint8Array): string => String.fromCharCode(...data);

describe("pdf-content", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new ConvertEngine();
    ctx = createConvertContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    await engine.dispose();
  });

  it("cutting a content stream keeps every other byte", () => {
    const head = "q  1 0 0 1 2 3 cm % nota (sin cerrar\n";
    const image = "BI /W 2 /H 1 /BPC 8 /CS /G ID EIx EI";
    const tail =
      "\nBT /F1 12 Tf [(a\\)b) -20 <4142>] TJ (c\\101\\\n(d)) Tj ET /P <</MCID 0 /K [1 (x) true]>> BDC EMC Q";
    const source = bytes(head + image + tail);

    const ops = parseContent(source);

    expect(ops.map((op) => op.name)).toEqual([
      "q",
      "cm",
      "BI",
      "BT",
      "Tf",
      "TJ",
      "Tj",
      "ET",
      "BDC",
      "EMC",
      "Q",
    ]);
    const tj = ops[6]?.operands[0];
    expect(tj?.type === "string" ? text(tj.bytes) : "").toBe("cA(d)");
    const inline = ops[2];
    expect(text(source.subarray(inline?.start, inline?.end))).toBe(image);
    expect(text(cutContent(source, []))).toBe(text(source));
    const cut = cutContent(source, [
      { start: inline?.start ?? 0, end: inline?.end ?? 0, replacement: "" },
    ]);
    expect(text(cut)).toBe(head + tail);
    const replaced = cutContent(source, [
      { start: inline?.start ?? 0, end: inline?.end ?? 0, replacement: "n" },
    ]);
    expect(text(replaced)).toBe(`${head} n ${tail}`);

    // Con el largo declarado, un «EI» adentro de los datos no la corta.
    const sized = bytes("BI /L 6 ID  EI ab EI Q");
    expect(parseContent(sized).map((op) => op.name)).toEqual(["BI", "Q"]);

    for (const broken of [
      "(sin cerrar Tj",
      "<zz> Tj",
      "<41 Tj",
      "[1 2",
      "<< 1 2 >> BDC",
      "BI /W 1 ID abc",
      "BI /W 1 Tj",
      ") Tj",
      "[".repeat(40),
    ]) {
      expect(() => parseContent(bytes(broken))).toThrow(UnreadableContent);
    }
  });

  it("inspectPdf counts pages without text and with hidden text", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const { context } = doc;
    const photo = context.register(
      context.flateStream(new Uint8Array(3), {
        Type: "XObject",
        Subtype: "Image",
        Width: 1,
        Height: 1,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
      }),
    );
    const add = (content: string, resources: Record<string, unknown> = {}): void => {
      const page = doc.addPage([200, 200]);
      page.node.set(
        context.obj("Resources"),
        context.obj({ Font: { F1: font.ref }, XObject: { Im: photo }, ...resources }),
      );
      page.node.set(context.obj("Contents"), context.register(context.flateStream(content)));
    };
    const form = context.register(
      context.flateStream("/Im Do", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 1, 1],
        Resources: { XObject: { Im: photo } },
      }),
    );
    // Foto sola; foto dentro de un formulario; texto invisible solo; invisible y visible;
    // ilegible; incrustada sin texto.
    add("/Im Do");
    add("/Fm Do", { XObject: { Fm: form } });
    add("BT /F1 12 Tf 3 Tr (a) Tj ET /Im Do");
    add("BT /F1 12 Tf q 7 Tr (a) Tj Q (b) Tj ET");
    add("/Im Do (sin cerrar");
    add("BI /W 1 /H 1 /BPC 8 /CS /G ID a EI");
    const pdf = (await doc.save()).slice().buffer;

    const inspected = await engine.inspectPdf(
      { tool: "inspect", documentId: "f", buffer: pdf },
      ctx,
    );

    expect(inspected).toMatchObject({ pageCount: 6, textlessPages: 3, hiddenTextPages: 1 });
  });
});
