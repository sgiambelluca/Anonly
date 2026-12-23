/**
 * PDF/A-2B (`Convert_Engine.md` §6.17 y §14), con `@cantoo/pdf-lib` real: cada
 * regla con una página que la rompe, y el archivo que sale abierto de nuevo.
 */

import { addTextLayer, GlyphlessFont } from "@anonly/pdf-text";
import { EngineErrorCode, type EncodedPageImage, type EngineContext } from "@anonly/shared";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFRawStream,
  PDFString,
  StandardFonts,
  type PDFPage,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { beforeEach, describe, expect, it } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { PdfTextLayer } from "../convert.types.js";
import { decodePdfaCheckOutput } from "../decode-output.js";

import { contentOf, latin1, load, textOrigins } from "./fixtures/pdf-inspect.js";
import { PDF_OWNER_PASSWORD, PDF_PASSWORD } from "./fixtures/pdf-tool-fixtures.js";
import { createConvertContext } from "./fixtures/test-helpers.js";

const name = (value: string): PDFName => PDFName.of(value);
const save = async (doc: PDFDocument): Promise<ArrayBuffer> => (await doc.save()).slice().buffer;

const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  ),
);
const pageImage = (): EncodedPageImage => ({
  bytes: PNG.slice().buffer,
  format: "png",
  widthPx: 1,
  heightPx: 1,
});

type Break = (doc: PDFDocument, page: PDFPage) => void | Promise<void>;

function setContent(doc: PDFDocument, page: PDFPage, content: string): void {
  page.node.set(name("Contents"), doc.context.register(doc.context.flateStream(content)));
}

function setResource(page: PDFPage, group: string, key: string, value: PDFRef): void {
  const { context } = page.doc;
  page.node.set(name("Resources"), context.obj({ [group]: { [key]: value } }));
}

const helvetica = (doc: PDFDocument): PDFRef =>
  doc.context.register(doc.context.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" }));

function form(doc: PDFDocument, content: string, font?: PDFRef): PDFRef {
  const resources = font === undefined ? {} : { Font: { F1: font } };
  return doc.context.register(
    doc.context.flateStream(content, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 50, 50],
      Resources: doc.context.obj(resources),
    }),
  );
}

function image(doc: PDFDocument, extra: Readonly<Record<string, string | boolean>>): PDFRef {
  return doc.context.register(
    doc.context.stream(new Uint8Array(3), {
      Type: "XObject",
      Subtype: "Image",
      Width: 1,
      Height: 1,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
      ...extra,
    }),
  );
}

const drawImage =
  (extra: Readonly<Record<string, string | boolean>>): Break =>
  (doc, page) => {
    setResource(page, "XObject", "Im0", image(doc, extra));
    setContent(doc, page, "q 10 0 0 10 0 0 cm /Im0 Do Q");
  };

const content =
  (text: string): Break =>
  (doc, page) =>
    setContent(doc, page, text);

function annotate(page: PDFPage, annot: Readonly<Record<string, unknown>>): void {
  const { context } = page.doc;
  page.node.addAnnot(context.register(context.obj(annot as Parameters<typeof context.obj>[0])));
}

/** Una página por regla. */
const RULES: ReadonlyArray<readonly [string, Break]> = [
  [
    "tipografía sin incrustar",
    async (doc, page) => {
      const font = await doc.embedFont(StandardFonts.Helvetica);
      page.drawText("Texto inventado", { font, size: 10 });
    },
  ],
  [
    "tipografía sin incrustar en un formulario",
    (doc, page) => {
      setResource(page, "XObject", "Fm0", form(doc, "BT /F1 9 Tf (a) Tj ET", helvetica(doc)));
      setContent(doc, page, "/Fm0 Do");
    },
  ],
  ["texto sin tipografía", content("BT (a) Tj ET")],
  ["color CMYK por operador", content("0 0 0 1 k 0 0 5 5 re f")],
  ["color CMYK por nombre", content("/DeviceCMYK cs 0 0 0 1 sc 0 0 5 5 re f")],
  ["imagen CMYK", drawImage({ ColorSpace: "DeviceCMYK" })],
  ["imagen JPEG2000", drawImage({ Filter: "JPXDecode" })],
  ["imagen interpolada", drawImage({ Interpolate: true })],
  ["filtro LZW", drawImage({ Filter: "LZWDecode" })],
  ["datos en otro archivo", drawImage({ F: "datos.bin" })],
  [
    "PostScript",
    (doc, page) => {
      const ps = doc.context.register(
        doc.context.stream("showpage", { Type: "XObject", Subtype: "PS" }),
      );
      setResource(page, "XObject", "Ps0", ps);
      setContent(doc, page, "/Ps0 Do");
    },
  ],
  ["operador fuera de la norma", content("1 2 NOEXISTE")],
  ["imagen incrustada CMYK", content("BI /W 1 /H 1 /CS /CMYK /BPC 8 ID abcd EI")],
  ["imagen incrustada LZW", content("BI /W 1 /H 1 /CS /G /BPC 8 /F [/LZW] ID ab EI")],
  ["imagen incrustada interpolada", content("BI /W 1 /H 1 /CS /G /BPC 8 /I true ID a EI")],
  [
    "patrón en CMYK",
    (doc, page) => {
      const pattern = doc.context.register(
        doc.context.flateStream("0 0 0 1 k 0 0 1 1 re f", {
          PatternType: 1,
          Resources: doc.context.obj({}),
        }),
      );
      setResource(page, "Pattern", "P0", pattern);
      setContent(doc, page, "0 0 5 5 re f");
    },
  ],
  [
    "casillero sin apariencia",
    (_doc, page) => annotate(page, { Type: "Annot", Subtype: "Widget", Rect: [0, 0, 10, 10] }),
  ],
  [
    "apariencia con una tipografía sin incrustar",
    (doc, page) => {
      const state = form(doc, "BT /F1 9 Tf (a) Tj ET", helvetica(doc));
      annotate(page, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [0, 0, 50, 50],
        AS: "On",
        AP: { N: { On: state } },
      });
    },
  ],
  [
    "contenido ilegible",
    (doc, page) => {
      page.node.set(
        name("Contents"),
        doc.context.register(doc.context.stream("x", { Filter: "NoExiste" })),
      );
    },
  ],
];

/** Lo que sí se puede archivar como está. */
const ALLOWED: ReadonlyArray<Break> = [
  content("q 0 0 0 RG 1 w 0 0 m 5 5 l S Q BI /W 1 /H 1 /CS /G /BPC 8 ID a EI"),
  (doc, page) => {
    const font = new GlyphlessFont(doc.context);
    addTextLayer(page, [{ text: "uno", bbox: { x: 10, y: 10, width: 40, height: 10 } }], font);
    font.finalize();
  },
  (doc, page) => {
    setResource(page, "XObject", "Fm0", form(doc, "0 g 0 0 5 5 re f"));
    setContent(doc, page, "/Fm0 Do /Fm0 Do /NoHay Do");
  },
  (doc, page) => {
    annotate(page, { Type: "Annot", Subtype: "Link", Rect: [0, 0, 10, 10] });
    annotate(page, { Type: "Annot", Subtype: "Text", Rect: [0, 0, 10, 10] });
  },
];

describe("ConvertEngine: PDF/A", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    ctx = createConvertContext();
    engine = new ConvertEngine();
    await engine.init(ctx);
  });

  const toPdfa = async (
    buffer: ArrayBuffer,
    images: ReadonlyArray<PdfTextLayer & { readonly image: EncodedPageImage }>,
    password?: string,
  ): Promise<ArrayBuffer> => {
    const source = { buffer, ...(password === undefined ? {} : { password }) };
    const output = await engine.editPdf(
      { documentId: "doc", sources: [source], edit: { tool: "pdfa", images } },
      ctx,
    );
    return (output.parts[0] as { readonly pdf: ArrayBuffer }).pdf;
  };

  it("checkPdfa sends doubtful pages to image", async () => {
    const doc = await PDFDocument.create();
    for (const allowed of ALLOWED) await allowed(doc, doc.addPage([200, 300]));
    for (const [, rule] of RULES) await rule(doc, doc.addPage([200, 300]));

    const result = decodePdfaCheckOutput(
      await engine.checkPdfa({ documentId: "doc", buffer: await save(doc) }, ctx),
    );

    const flagged = new Set(result.imagePages);
    RULES.forEach(([rule], i) => expect(flagged.has(ALLOWED.length + i), rule).toBe(true));
    expect(result.imagePages).toHaveLength(RULES.length);
  });

  it("pdfa declares 2B and keeps visible annotations", async () => {
    const doc = await PDFDocument.create();
    const first = doc.addPage([200, 300]);
    const field = doc.getForm().createTextField("campo");
    field.setText("valor inventado");
    field.addToPage(first, { x: 10, y: 10, width: 100, height: 20 });
    const stamp = form(doc, "1 0 0 rg 0 0 50 50 re f");
    annotate(first, {
      Type: "Annot",
      Subtype: "Stamp",
      Rect: [20, 100, 70, 150],
      AP: { N: stamp },
    });
    annotate(first, {
      Type: "Annot",
      Subtype: "Link",
      Rect: [0, 0, 10, 10],
      A: { S: "URI", URI: PDFString.of("https://example.invalid") },
    });
    doc.addPage([200, 300]);
    doc.setAuthor("Persona Inventada");
    doc.encrypt({ userPassword: PDF_PASSWORD, ownerPassword: PDF_OWNER_PASSWORD });

    const words = [{ text: "leído", bbox: { x: 10, y: 20, width: 40, height: 10 } }];
    const pdf = await toPdfa(
      await save(doc),
      [{ pageIndex: 1, words, image: pageImage() }],
      PDF_PASSWORD,
    );

    const out = await load(pdf);
    expect(out.isEncrypted).toBe(false);
    const metadata = out.catalog.lookup(name("Metadata")) as PDFRawStream;
    const xmp = latin1(decodePDFRawStream(metadata).decode());
    expect(xmp).toMatch(/pdfaid:part>2</);
    expect(xmp).toMatch(/pdfaid:conformance>B</);
    expect(xmp).not.toContain("Persona Inventada");
    expect(out.catalog.lookup(name("OutputIntents"))).toBeInstanceOf(PDFArray);
    expect(out.context.trailerInfo.ID).toBeDefined();
    expect(out.catalog.has(name("AcroForm"))).toBe(false);

    const [page, imaged] = out.getPages() as [PDFPage, PDFPage];
    const annots = page.node.Annots() as PDFArray;
    expect(annots.size()).toBe(1);
    const link = annots.lookup(0, PDFDict);
    expect(link.get(name("Subtype"))).toBe(name("Link"));
    expect((link.get(name("F")) as PDFNumber).asNumber()).toBe(4);
    // El sello y el casillero quedaron dibujados.
    expect(contentOf(page).match(/ Do/g)).toHaveLength(2);
    expect(contentOf(imaged)).toContain("200 0 0 300 0 0 cm /Im0 Do");
    expect(textOrigins(contentOf(imaged))).toHaveLength(1);
  });

  it("pdfa places the image on the visible box of a rotated page", async () => {
    for (const [angle, matrix] of [
      [90, "0 200 -100 0 110 20"],
      [180, "-100 0 0 -200 110 220"],
      [270, "0 -200 100 0 10 220"],
    ] as const) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([200, 300]);
      page.setCropBox(10, 20, 100, 200);
      page.node.set(name("Rotate"), PDFNumber.of(angle));

      const pdf = await toPdfa(await save(doc), [{ pageIndex: 0, words: [], image: pageImage() }]);

      expect(contentOf((await load(pdf)).getPage(0))).toContain(`${matrix} cm /Im0 Do`);
    }
  });

  it("pdfa rejects a page that is not there", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]);

    await expect(
      toPdfa(await save(doc), [{ pageIndex: 3, words: [], image: pageImage() }]),
    ).rejects.toMatchObject({ code: EngineErrorCode.INVALID_INPUT });
  });
});
