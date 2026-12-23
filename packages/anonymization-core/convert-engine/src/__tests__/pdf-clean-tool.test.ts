/**
 * Limpiar datos ocultos y extraer imágenes (ADR-258 §1 y §2; `Convert_Engine.md`
 * §6.13 y §14). `@cantoo/pdf-lib` corre de verdad y cada caso abre lo que sale.
 */

import { inflateSync } from "node:zlib";

import { EngineErrorCode, type EngineContext } from "@anonly/shared";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import { decodeExtractImagesOutput } from "../decode-output.js";

import { createConvertContext } from "./fixtures/test-helpers.js";

const name = (value: string): PDFName => PDFName.of(value);
const latin1 = (data: Uint8Array): string => Buffer.from(data).toString("latin1");

/** Todo lo que el archivo lleva adentro, ya descomprimido. */
async function everything(pdf: ArrayBuffer): Promise<string> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const inside = doc.context
    .enumerateIndirectObjects()
    .map(([, object]) => {
      if (!(object instanceof PDFRawStream)) return object.toString();
      let data = object.contents;
      try {
        data = decodePDFRawStream(object).decode();
      } catch {
        // Un JPEG va como está.
      }
      return `${object.dict.toString()} ${latin1(data)}`;
    })
    .join("\n");
  // El `trailer` no es un objeto: se mira aparte.
  return `${inside}\n${doc.context.trailerInfo.Info?.toString() ?? ""}\n${latin1(new Uint8Array(pdf))}`;
}

async function pageText(pdf: ArrayBuffer, index = 0): Promise<string> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const page = doc.getPage(index);
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((_, i) => contents.lookup(i))
      : [contents];
  return streams
    .map((s) => (s instanceof PDFRawStream ? latin1(decodePDFRawStream(s).decode()) : ""))
    .join("\n");
}

const segment = (marker: number, payload: string): number[] => [
  0xff,
  marker,
  (payload.length + 2) >> 8,
  (payload.length + 2) & 0xff,
  ...Buffer.from(payload, "latin1"),
];

/** Un JPEG de juguete con los bloques que se sacan y el que queda. */
const jpeg = Uint8Array.from([
  0xff,
  0xd8,
  ...segment(0xe0, "JFIF"),
  ...segment(0xe1, "Exif ubicacion-oculta"),
  ...segment(0xed, "iptc-autor-oculto"),
  ...segment(0xee, "Adobe-color"),
  ...segment(0xfe, "comentario-oculto"),
  ...segment(0xda, "scan"),
  0x12,
  0xff,
  0x00,
  0x34,
  0xff,
  0xd0,
  0x56,
  0xff,
  0xd9,
  ...Buffer.from("cola-oculta"),
]);

interface Built {
  readonly pdf: ArrayBuffer;
}

/** Un documento con un dato oculto de cada clase; todos terminan en «oculto». */
async function dirtyPdf(): Promise<Built> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { context } = doc;
  doc.setTitle("titulo-oculto");
  doc.setAuthor("autor-oculto");
  const page = doc.addPage([300, 300]);
  const second = doc.addPage([300, 300]);

  const xmp = () =>
    context.register(
      context.flateStream("<x>xmp-oculto</x>", { Type: "Metadata", Subtype: "XML" }),
    );
  const text = (value: string) => PDFString.of(value);
  const layerOn = context.register(context.obj({ Type: "OCG", Name: text("Visible") }));
  const layerOff = context.register(context.obj({ Type: "OCG", Name: text("capa-oculto") }));
  const form = context.register(
    context.flateStream("BT /F1 8 Tf (formulario-apagado-oculto) Tj ET", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 9, 9],
      OC: layerOff,
    }),
  );
  const photo = context.register(
    context.stream(jpeg, {
      Type: "XObject",
      Subtype: "Image",
      Width: 20,
      Height: 20,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
      Filter: "DCTDecode",
      Metadata: xmp(),
    }),
  );
  page.node.set(
    name("Resources"),
    context.obj({
      Font: { F1: font.ref },
      XObject: { Fm: form, Im: photo },
      Properties: { On: layerOn, Off: layerOff },
    }),
  );
  const content = [
    "BT /F1 12 Tf 1 0 0 1 20 250 Tm (Texto a la vista) Tj ET",
    "/OC /On BDC BT /F1 12 Tf 1 0 0 1 20 200 Tm (Capa prendida) Tj ET EMC",
    "/OC /Off BDC BT /F1 12 Tf 1 0 0 1 20 150 Tm (renglon-apagado-oculto) Tj ET",
    "10 10 m 20 20 l S 30 30 5 5 re W f BI /W 1 /H 1 /BPC 8 /CS /G ID z EI EMC",
    "/Span <</ActualText (actual-oculto)>> BDC /Im Do EMC /Fm Do",
  ].join("\n");
  page.node.set(name("Contents"), context.register(context.flateStream(content)));
  page.node.set(name("PieceInfo"), context.obj({ App: { Private: text("pieza-oculto") } }));
  page.node.set(name("LastModified"), text("fecha-oculto"));
  page.node.set(name("Thumb"), context.register(context.flateStream("miniatura-oculto")));
  page.node.set(name("Metadata"), xmp());
  page.node.set(name("AA"), context.obj({ O: { S: "JavaScript", JS: text("aa-oculto") } }));

  const link = (action: Record<string, unknown>) =>
    context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [0, 0, 10, 10],
        Contents: text("globo-oculto"),
        A: context.obj(action as Parameters<typeof context.obj>[0]),
      }),
    );
  const annots: PDFRef[] = [
    link({ S: "URI", URI: text("https://example.org/pagina") }),
    link({ S: "GoTo", D: [second.ref, "Fit"] }),
    link({ S: "URI", URI: text("file:///ruta-oculto") }),
    link({ S: "Launch", F: text("programa-oculto") }),
    context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [0, 0, 5, 5],
        Contents: text("nota-oculto"),
      }),
    ),
    context.register(
      context.obj({
        Type: "Annot",
        Subtype: "FileAttachment",
        Rect: [0, 0, 5, 5],
        FS: { Type: "Filespec", F: text("clip-oculto") },
      }),
    ),
  ];
  page.node.set(name("Annots"), context.obj(annots));

  const attached = context.register(context.flateStream("adjunto-oculto"));
  const script = context.register(context.obj({ S: "JavaScript", JS: text("codigo-oculto") }));
  doc.catalog.set(name("Metadata"), xmp());
  doc.catalog.set(
    name("Names"),
    context.obj({
      EmbeddedFiles: { Names: [text("a"), { Type: "Filespec", EF: { F: attached } }] },
      JavaScript: { Names: [text("b"), script] },
    }),
  );
  doc.catalog.set(name("OpenAction"), script);
  doc.catalog.set(
    name("AcroForm"),
    context.obj({ Fields: [], XFA: context.register(context.flateStream("xfa-oculto")) }),
  );
  doc.catalog.set(
    name("StructTreeRoot"),
    context.obj({ Type: "StructTreeRoot", K: { Alt: text("estructura-oculto") } }),
  );
  doc.catalog.set(name("MarkInfo"), context.obj({ Marked: true }));
  doc.catalog.set(
    name("OCProperties"),
    context.obj({ OCGs: [layerOn, layerOff], D: { OFF: [layerOff] } }),
  );
  context.trailerInfo.ID = context.obj([text("id-oculto"), text("id-oculto")]);
  return { pdf: (await doc.save()).slice().buffer };
}

describe("ConvertEngine: limpiar y extraer", () => {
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

  async function clean(pdf: ArrayBuffer, removeHiddenText = false): Promise<ArrayBuffer> {
    const { parts } = await engine.editPdf(
      {
        documentId: "f",
        sources: [{ buffer: pdf.slice(0) }],
        edit: { tool: "clean", removeHiddenText },
      },
      ctx,
    );
    return (parts[0] as { pdf: ArrayBuffer }).pdf;
  }

  const extract = (pdf: ArrayBuffer) =>
    engine.extractImages({ documentId: "f", buffer: pdf.slice(0) }, ctx);

  it("clean leaves no trace of what it removes", async () => {
    const { pdf } = await dirtyPdf();
    const before = await everything(pdf);
    for (const data of ["xmp-oculto", "nota-oculto", "Exif ubicacion-oculta", "cola-oculta"]) {
      expect(before).toContain(data);
    }

    const inside = await everything(await clean(pdf));

    expect(inside.match(/[\w/.:-]*oculto?a?\b/g) ?? []).toEqual([]);
    expect(inside).not.toMatch(
      /JavaScript|ActualText|OCProperties|\/OCG|XFA|StructTreeRoot|PieceInfo/,
    );
    expect(inside).not.toContain("/ID [");
    // APP14 queda: dice cómo leer el color. Lo comprimido, entero.
    expect(inside).toContain("Adobe-color");
    expect(inside).toContain(
      latin1(Uint8Array.of(0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9)),
    );
  });

  it("clean drops code from a bookmark without losing the ones that follow", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    const { context } = doc;
    const outlines = context.nextRef();
    const [first, second] = [context.nextRef(), context.nextRef()];
    const text = (value: string) => PDFString.of(value);
    const code = (value: string) => ({ S: "JavaScript", JS: text(value) });
    context.assign(
      first,
      context.obj({ Title: text("uno"), Parent: outlines, Next: second, A: code("a-oculto") }),
    );
    context.assign(
      second,
      context.obj({
        Title: text("dos"),
        Parent: outlines,
        Prev: first,
        A: { S: "GoTo", D: [page.ref, "Fit"], Next: [code("b-oculto")] },
      }),
    );
    context.assign(
      outlines,
      context.obj({ Type: "Outlines", First: first, Last: second, Count: 2 }),
    );
    doc.catalog.set(name("Outlines"), outlines);

    const out = await clean((await doc.save()).slice().buffer);

    expect(await everything(out)).not.toContain("oculto");
    const catalog = (await PDFDocument.load(out)).catalog;
    const item = catalog.lookup(name("Outlines"), PDFDict).lookup(name("First"), PDFDict);
    expect(item.has(name("A"))).toBe(false);
    expect(item.lookup(name("Next"), PDFDict).has(name("A"))).toBe(true);
  });

  it("clean keeps the page as it looked", async () => {
    const { pdf } = await dirtyPdf();

    const out = await clean(pdf);

    const content = await pageText(out);
    expect(content).toContain("1 0 0 1 20 250 Tm (Texto a la vista) Tj");
    expect(content).toContain("1 0 0 1 20 200 Tm (Capa prendida) Tj");
    // De la capa apagada queda lo que cambia el estado: el recorte sigue.
    expect(content).toMatch(/30 30 5 5 re W\s+n/);
    expect(content).not.toMatch(/10 10 m|BI |\/Fm Do/);
    expect(content).toContain("/Im Do");
    const doc = await PDFDocument.load(out);
    const annots = doc.getPage(0).node.Annots();
    const links = (annots?.asArray() ?? []).map((_, i) => annots?.lookup(i, PDFDict));
    const actions = links.map((l) => l?.lookup(name("A"))?.toString() ?? "");
    expect(links).toHaveLength(4);
    expect(actions[0]).toContain("https://example.org/pagina");
    expect(links[1]?.lookup(name("A"), PDFDict).lookup(name("D"), PDFArray).get(0)).toBe(
      doc.getPage(1).ref,
    );
    expect(actions.slice(2)).toEqual(["", ""]);
    const resources = doc.getPage(0).node.Resources();
    expect(resources?.lookup(name("XObject"), PDFDict).keys().map(String)).toEqual(["/Im"]);
    expect(resources?.lookup(name("Font"), PDFDict).keys().map(String)).toEqual(["/F1"]);
  });

  it("clean removes the hidden text only when asked", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const widths = context.obj(Array.from({ length: 95 }, () => 500));
    const simple = context.register(
      context.obj({ Type: "Font", Subtype: "TrueType", FirstChar: 32, Widths: widths }),
    );
    const composite = context.register(
      context.obj({
        Type: "Font",
        Subtype: "Type0",
        Encoding: "Identity-H",
        DescendantFonts: [{ DW: 600, W: [1, [700, 800], 10, 12, 900] }],
      }),
    );
    const page = doc.addPage([300, 300]);
    page.node.set(name("Resources"), context.obj({ Font: { S: simple, C: composite } }));
    const content = [
      "BT /S 10 Tf 1 0 0 1 10 200 Tm 3 Tr (secreto uno) Tj 0 Tr (visible) Tj ET",
      "BT /S 10 Tf 1 Tc 2 Tw 3 Tr [(a b) 100] TJ 0 Tc 0 Tw 0 Tr (sigue) Tj ET",
      "BT /C 10 Tf 3 Tr <00010002000A0063> Tj 0 Tr <0001> Tj ET",
      "BT /S 10 Tf 3 Tr (secreto dos) Tj 0 -12 Td 0 Tr (abajo) Tj ET",
      "BT /S 10 Tf 3 Tr (secreto tres) ' 1 2 (secreto cuatro) \" 0 Tr (fin) Tj ET",
      "BT /S 0 Tf 3 Tr (secreto cinco) Tj 0 Tr (z) Tj ET",
    ].join("\n");
    page.node.set(name("Contents"), context.register(context.flateStream(content)));
    const pdf = (await doc.save()).slice().buffer;

    expect(await pageText(await clean(pdf))).toContain("(secreto uno) Tj");
    const out = await pageText(await clean(pdf, true));

    expect(out).not.toMatch(/secreto|a b|00010002000A0063/);
    // Lo que sigue en el mismo renglón arranca donde arrancaba: 11 letras de 500.
    expect(out).toMatch(/\[-5500\.0000\] TJ\s+0 Tr \(visible\) Tj/);
    // 3 letras de 500, 3 «Tc» de 1 pt, 1 «Tw» de 2 pt y el ajuste de 100.
    expect(out).toMatch(/\[-1900\.0000\] TJ/);
    // 700 + 800 + 900 + 600 (el ancho por defecto).
    expect(out).toMatch(/\[-3000\.0000\] TJ\s+0 Tr <0001> Tj/);
    // Si lo que sigue vuelve a ubicarse, no hace falta avanzar.
    expect(out).toMatch(/3 Tr\s+0 -12 Td/);
    expect(out).toMatch(/3 Tr\s+T\*\s+1 2 Tw|3 Tr\s+T\*\s+1 Tw 2 Tc T\*/);
  });

  it("clean fails when it cannot read what it must cut", async () => {
    const build = async (content: string): Promise<ArrayBuffer> => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([100, 100]);
      page.node.set(name("Resources"), doc.context.obj({ Font: { F1: font.ref } }));
      page.node.set(name("Contents"), doc.context.register(doc.context.flateStream(content)));
      return (await doc.save()).slice().buffer;
    };
    const failure = {
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "clean", reason: "write" },
    };

    const broken = await build("BT (sin cerrar");
    await expect(clean(broken, true)).rejects.toMatchObject(failure);
    await expect(clean(broken)).resolves.toBeDefined();
    // Una fuente sin anchos, que no es estándar, no deja saber cuánto correr lo que sigue.
    const unknown = await withFont(
      { Type: "Font", Subtype: "TrueType", BaseFont: "Inventada" },
      "BT /F1 10 Tf 3 Tr (secreto) Tj 0 Tr (visible) Tj ET",
    );
    await expect(clean(unknown, true)).rejects.toMatchObject(failure);
  });

  /** Una página con una sola fuente, escrita a mano. */
  async function withFont(font: Record<string, unknown>, content: string): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const dict = doc.context.obj(font as Parameters<typeof doc.context.obj>[0]);
    page.node.set(name("Resources"), doc.context.obj({ Font: { F1: dict } }));
    page.node.set(name("Contents"), doc.context.register(doc.context.flateStream(content)));
    return (await doc.save()).slice().buffer;
  }

  it("clean advances by the known widths of a standard font without Widths", async () => {
    const cut = async (font: Record<string, unknown>, shown: string): Promise<string> =>
      pageText(
        await clean(
          await withFont(
            { Type: "Font", Subtype: "Type1", ...font },
            `BT /F1 10 Tf 3 Tr ${shown} Tj 0 Tr (z) Tj ET`,
          ),
          true,
        ),
      );
    // Helvetica: A = 667, comilla recta = 191 en WinAnsi; en StandardEncoding es curva, 222.
    const helvetica = { BaseFont: "Helvetica" };
    expect(await cut({ ...helvetica, Encoding: "WinAnsiEncoding" }, "(A')")).toContain(
      "[-858.0000] TJ",
    );
    expect(await cut(helvetica, "(A')")).toContain("[-889.0000] TJ");
    expect(await cut({ ...helvetica, Encoding: "MacRomanEncoding" }, "(A')")).toContain(
      "[-858.0000] TJ",
    );
    expect(await cut({ BaseFont: "Courier" }, "(ab)")).toContain("[-1200.0000] TJ");
    expect(await cut({ BaseFont: "Symbol" }, "(a)")).toContain("[-631.0000] TJ");
    const differences = { Encoding: { BaseEncoding: "WinAnsiEncoding", Differences: [66, "x"] } };
    expect(await cut({ ...helvetica, ...differences }, "(A)")).toContain("[-667.0000] TJ");
    // Lo que no se sabe cuánto mide: un código cambiado o fuera de lo que coincide.
    await expect(cut({ ...helvetica, ...differences }, "(B)")).rejects.toThrow();
    await expect(cut(helvetica, "<C1>")).rejects.toThrow();
  });

  it("clean keeps text that clips a drawing", async () => {
    const content = "q BT /F1 40 Tf 7 Tr (recorte) Tj ET 0 0 100 100 re f Q";
    const pdf = await withFont({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" }, content);

    expect(await pageText(await clean(pdf, true))).toBe(content);
    const inspected = await engine.inspectPdf(
      { tool: "inspect", documentId: "f", buffer: pdf.slice(0) },
      ctx,
    );
    expect(inspected.hiddenTextPages).toBe(0);
  });

  it("extractImages returns each image once and JPEG untouched", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const image = (data: Uint8Array | string, extra: Record<string, unknown> = {}) =>
      context.register(
        context.flateStream(data, {
          Type: "XObject",
          Subtype: "Image",
          Width: 16,
          Height: 16,
          ColorSpace: "DeviceRGB",
          BitsPerComponent: 8,
          ...extra,
        } as Parameters<typeof context.flateStream>[1]),
      );
    const rgb = new Uint8Array(16 * 16 * 3).fill(10);
    const alpha = image(new Uint8Array(256).fill(128), { ColorSpace: "DeviceGray" });
    const photo = context.register(
      context.stream(jpeg, {
        Type: "XObject",
        Subtype: "Image",
        Width: 20,
        Height: 30,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
        Filter: "DCTDecode",
      }),
    );
    // Gris de 1 bit, y RGB con el predictor «Up» de PNG.
    const bilevel = image(new Uint8Array(32).fill(0xf0), {
      ColorSpace: "DeviceGray",
      BitsPerComponent: 1,
    });
    const rows = new Uint8Array(16 * 49);
    rows.set(new Uint8Array(48).fill(7), 1);
    for (let row = 1; row < 16; row += 1) rows[row * 49] = 2;
    const predicted = image(rows, {
      DecodeParms: { Predictor: 12, Colors: 3, Columns: 16 },
    });
    const xObjects = {
      Jpg: photo,
      Alpha: image(rgb, { SMask: alpha }),
      Same: image(rgb, { SMask: alpha }),
      Small: image(new Uint8Array(15 * 16 * 3), { Width: 15 }),
      Bit: bilevel,
      Up: predicted,
    };
    const add = (content: string, extra: Record<string, unknown> = {}): void => {
      const page = doc.addPage([100, 100]);
      page.node.set(
        name("Resources"),
        context.obj({ XObject: { ...xObjects, ...extra } } as Parameters<typeof context.obj>[0]),
      );
      page.node.set(name("Contents"), context.register(context.flateStream(content)));
    };
    add("/Jpg Do /Alpha Do /Small Do /Jpg Do");
    add("/Same Do /Bit Do /Up Do");
    const pdf = (await doc.save()).slice().buffer;

    const output = await extract(pdf);

    expect(decodeExtractImagesOutput(output)).toEqual(output);
    expect(output.complete).toBe(true);
    expect(output.images.map((i) => [i.format, i.widthPx, i.heightPx])).toEqual([
      ["jpeg", 20, 30],
      ["png", 16, 16],
      ["png", 16, 16],
      ["png", 16, 16],
    ]);
    expect(new Uint8Array(output.images[0]?.bytes as ArrayBuffer)).toEqual(jpeg);
    const png = (i: number): { header: number[]; data: Buffer } => {
      const file = Buffer.from(output.images[i]?.bytes as ArrayBuffer);
      const length = file.readUInt32BE(33);
      return {
        header: [...file.subarray(24, 26)],
        data: inflateSync(file.subarray(41, 41 + length)),
      };
    };
    expect(png(1).header).toEqual([8, 6]);
    expect([...png(1).data.subarray(0, 5)]).toEqual([0, 10, 10, 10, 128]);
    expect(png(2).header).toEqual([8, 0]);
    expect([...png(2).data.subarray(0, 9)]).toEqual([0, 255, 255, 255, 255, 0, 0, 0, 0]);
    expect([...png(3).data.subarray(49, 53)]).toEqual([0, 7, 7, 7]);

    // Lo que no sale tal cual queda dicho.
    for (const extra of [
      { ColorSpace: "DeviceCMYK" },
      { Filter: "JPXDecode" },
      { ImageMask: true },
      { Decode: [1, 0, 1, 0, 1, 0] },
      { Mask: [0, 0, 0, 0, 0, 0] },
    ]) {
      const other = await PDFDocument.load(pdf);
      const stream = other.context.lookup(
        other.getPage(0).node.Resources()?.lookup(name("XObject"), PDFDict).get(name("Alpha")),
      ) as PDFRawStream;
      for (const [key, value] of Object.entries(extra)) {
        stream.dict.set(name(key), other.context.obj(value));
      }
      expect((await extract((await other.save()).slice().buffer)).complete).toBe(false);
    }

    const empty = await PDFDocument.create();
    empty.addPage([10, 10]);
    await expect(extract((await empty.save()).slice().buffer)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "extract", reason: "no-images" },
    });
  });

  it("extractImages reads other depths, predictors and color spaces, and says what it leaves", async () => {
    type Extra = Record<string, unknown>;
    const single = async (
      data: Uint8Array | string,
      extra: Extra,
      content = "/Im Do",
    ): Promise<ReturnType<ConvertEngine["extractImages"]> extends Promise<infer T> ? T : never> => {
      const doc = await PDFDocument.create();
      const { context } = doc;
      const profile = context.register(context.flateStream("icc", { N: 3 }));
      const image = context.register(
        context.flateStream(data, {
          Type: "XObject",
          Subtype: "Image",
          Width: 16,
          Height: 16,
          ColorSpace: "DeviceGray",
          BitsPerComponent: 8,
          ...extra,
          ...(extra["ColorSpace"] === "icc" ? { ColorSpace: ["ICCBased", profile] } : {}),
          ...(extra["SMask"] !== undefined
            ? {
                SMask: context.register(
                  context.flateStream(new Uint8Array(64), extra["SMask"] as Record<string, never>),
                ),
              }
            : {}),
        } as Parameters<typeof context.flateStream>[1]),
      );
      const page = doc.addPage([100, 100]);
      page.node.set(name("Resources"), context.obj({ XObject: { Im: image } }));
      page.node.set(name("Contents"), context.register(context.flateStream(content)));
      const pdf = (await doc.save()).slice().buffer;
      return extract(pdf);
    };
    const pixels = async (data: Uint8Array, extra: Extra): Promise<number[]> => {
      const out = await single(data, extra);
      const file = Buffer.from(out.images[0]?.bytes as ArrayBuffer);
      return [...inflateSync(file.subarray(41, 41 + file.readUInt32BE(33)))];
    };

    // Los cuatro filtros de fila del predictor PNG, cada uno sobre filas de 16 grises.
    const rows = new Uint8Array(16 * 17);
    for (let row = 0; row < 16; row += 1) {
      rows[row * 17] = [1, 3, 4, 0][row % 4] as number;
      rows.fill(2, row * 17 + 1, row * 17 + 17);
    }
    const filtered = await pixels(rows, { DecodeParms: { Predictor: 15, Columns: 16 } });
    expect(filtered.slice(0, 4)).toEqual([0, 2, 4, 6]);
    expect(filtered.slice(17, 20)).toEqual([0, 3, 5]);

    // Predictor 2 de TIFF, y profundidades de 2, 4 y 16 bits.
    const tiff = new Uint8Array(256).fill(1);
    expect(
      (await pixels(tiff, { DecodeParms: [{ Predictor: 2, Columns: 16 }] })).slice(0, 3),
    ).toEqual([0, 1, 2]);
    expect((await pixels(new Uint8Array(64).fill(0x55), { BitsPerComponent: 2 }))[1]).toBe(85);
    expect((await pixels(new Uint8Array(128).fill(0xaa), { BitsPerComponent: 4 }))[1]).toBe(170);
    expect((await pixels(new Uint8Array(512).fill(9), { BitsPerComponent: 16 }))[1]).toBe(9);

    const rgb = new Uint8Array(768);
    for (const extra of [
      { ColorSpace: "icc" },
      { ColorSpace: ["CalRGB", {}] },
      { ColorSpace: ["CalGray", {}] },
      { Decode: [0, 1] },
    ]) {
      expect((await single(rgb, extra)).complete).toBe(true);
    }

    const soft = { Type: "XObject", Subtype: "Image", Width: 8, Height: 8 };
    for (const [data, extra, content] of [
      [rgb, { SMask: soft }],
      [rgb.subarray(0, 8), {}],
      [rgb, { BitsPerComponent: 3 }],
      [rgb, { DecodeParms: { Predictor: 2, BitsPerComponent: 4, Columns: 16 } }],
      [rgb, { Width: 100_000, Height: 100_000 }],
      [rgb, { ColorSpace: ["Indexed", "DeviceRGB", 1, "x"] }],
      [rgb, {}, "/Im Do BI /W 1 /H 1 /BPC 8 /CS /G ID a EI"],
    ] as ReadonlyArray<readonly [Uint8Array, Extra, string?]>) {
      expect((await single(data, extra, content)).complete).toBe(false);
    }
    expect((await single(rgb, {}, "/Im Do (sin cerrar")).complete).toBe(false);
  });
});
