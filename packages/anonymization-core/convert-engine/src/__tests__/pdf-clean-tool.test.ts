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

  const text = (value: string) => PDFString.of(value);
  const saved = async (doc: PDFDocument): Promise<ArrayBuffer> => (await doc.save()).slice().buffer;

  it("clean cuts a layer turned off by its usage, in patterns and appearances", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([100, 100]);
    const group = context.register(
      context.obj({ Type: "OCG", Name: text("capa"), Usage: { View: { ViewState: "OFF" } } }),
    );
    const marked = (body: string): string => `/OC /L BDC BT (${body}) Tj ET EMC`;
    const resources = { Properties: { L: group } };
    const form = { Type: "XObject", Subtype: "Form", BBox: [0, 0, 9, 9], Resources: resources };
    const pattern = context.register(
      context.flateStream(marked("patron-oculto"), {
        Type: "Pattern",
        PatternType: 1,
        PaintType: 1,
        TilingType: 1,
        BBox: [0, 0, 9, 9],
        XStep: 9,
        YStep: 9,
        Resources: resources,
      }),
    );
    const widget = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Tx",
        T: text("a"),
        Rect: [0, 0, 9, 9],
        AP: { N: context.register(context.flateStream(marked("apariencia-oculto"), form)) },
      }),
    );
    const off = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Tx",
        T: text("b"),
        V: text("casillero-oculto"),
        Rect: [0, 0, 9, 9],
        OC: group,
      }),
    );
    page.node.set(name("Annots"), context.obj([widget, off]));
    doc.catalog.set(name("AcroForm"), context.obj({ Fields: [widget, off] }));
    page.node.set(
      name("Resources"),
      context.obj({ Font: { F1: font.ref }, Properties: { L: group }, Pattern: { P: pattern } }),
    );
    const content = `${marked("pagina-oculto")} /Pattern cs /P scn 0 0 50 50 re f`;
    page.node.set(name("Contents"), context.register(context.flateStream(content)));
    doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [group], D: { ON: [group] } }));

    const out = await clean(await saved(doc));

    expect(await everything(out)).not.toContain("oculto");
    const fields = (await PDFDocument.load(out)).catalog
      .lookup(name("AcroForm"), PDFDict)
      .lookup(name("Fields"), PDFArray);
    expect(fields.size()).toBe(1);
  });

  it("clean keeps a form that is hidden in one place and visible in another", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const group = context.register(context.obj({ Type: "OCG", Name: text("capa") }));
    const form = (body: string) =>
      context.register(
        context.flateStream(`BT /F1 12 Tf 10 10 Td (${body}) Tj ET`, {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 90, 90],
          Resources: { Font: { F1: font.ref } },
        }),
      );
    const xObjects = { Capa: form("membrete"), Modo: form("sello"), Solo: form("solo-oculto") };
    for (const content of [
      "/OC /L BDC /Capa Do /Solo Do EMC q 3 Tr /Modo Do Q",
      "/Capa Do /Modo Do",
    ]) {
      const page = doc.addPage([100, 100]);
      page.node.set(
        name("Resources"),
        context.obj({ XObject: { ...xObjects }, Properties: { L: group } }),
      );
      page.node.set(name("Contents"), context.register(context.flateStream(content)));
    }
    doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [group], D: { OFF: [group] } }));

    const out = await PDFDocument.load(await clean(await saved(doc), true));

    /** El contenido de lo que dibuja cada `Do` de la página. */
    const drawn = async (index: number): Promise<string[]> => {
      const content = await pageText((await out.save()).slice().buffer, index);
      const resources = out.getPage(index).node.Resources()?.lookup(name("XObject"), PDFDict);
      return [...content.matchAll(/\/(\S+) Do/g)].map((match) => {
        const stream = resources?.lookup(name(match[1] as string)) as PDFRawStream;
        return latin1(decodePDFRawStream(stream).decode());
      });
    };
    const [hidden] = await drawn(0);
    // La copia que se usa en modo 3 no tiene el texto; la que se ve queda igual.
    expect(hidden).not.toContain("Tj");
    const visible = await drawn(1);
    expect(visible).toHaveLength(2);
    expect(visible[0]).toContain("(membrete) Tj");
    expect(visible[1]).toContain("(sello) Tj");
    expect(await everything((await out.save()).slice().buffer)).not.toContain("solo-oculto");

    // Sin recursos propios, lo que se corta depende de la página que lo dibuja.
    const borrowing = await PDFDocument.create();
    const shared = borrowing.context;
    const [on, off] = ["on", "off"].map((label) =>
      shared.register(shared.obj({ Type: "OCG", Name: text(label) })),
    ) as [PDFRef, PDFRef];
    const fm = shared.register(
      shared.flateStream("/OC /L BDC 1 1 2 2 re f EMC", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 9, 9],
      }),
    );
    for (const layer of [on, off]) {
      const page = borrowing.addPage([100, 100]);
      page.node.set(
        name("Resources"),
        shared.obj({ XObject: { Fm: fm }, Properties: { L: layer } }),
      );
      page.node.set(name("Contents"), shared.register(shared.flateStream("/Fm Do")));
    }
    borrowing.catalog.set(name("OCProperties"), shared.obj({ OCGs: [on, off], D: { OFF: [off] } }));
    const cleaned = await PDFDocument.load(await clean(await saved(borrowing)));
    const forms = cleaned.getPages().map((page) => {
      const map = page.node.Resources()?.lookup(name("XObject"), PDFDict);
      const [only] = map?.keys() ?? [];
      const stream = map?.lookup(only as PDFName) as PDFRawStream;
      return latin1(decodePDFRawStream(stream).decode());
    });
    expect(forms[0]).toContain("1 1 2 2 re f");
    expect(forms[1]).not.toContain("1 1 2 2 re f");
  });

  it("clean removes hidden fields, certificates and hidden pages", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const page = doc.addPage([100, 100]);
    const widget = (field: string, value: string, flags: number) =>
      context.register(
        context.obj({
          Type: "Annot",
          Subtype: "Widget",
          FT: "Tx",
          T: text(field),
          V: text(value),
          Rect: [0, 0, 9, 9],
          F: flags,
        }),
      );
    const widgets = [widget("a", "escondido-oculto", 2), widget("b", "se ve en papel", 32)];
    page.node.set(name("Annots"), context.obj(widgets));
    doc.catalog.set(name("AcroForm"), context.obj({ Fields: widgets }));
    doc.catalog.set(
      name("DSS"),
      context.obj({ Certs: [context.register(context.flateStream("certificado-oculto"))] }),
    );
    doc.catalog.set(name("Legal"), context.obj({ Attestation: text("legal-oculto") }));
    const bead = context.nextRef();
    const thread = context.register(
      context.obj({ Type: "Thread", F: bead, I: { Author: text("hilo-oculto") } }),
    );
    context.assign(bead, context.obj({ T: thread, N: bead, V: bead, P: page.ref }));
    doc.catalog.set(name("Threads"), context.obj([thread]));
    page.node.set(name("B"), context.obj([bead]));
    const template = context.register(
      context.obj({
        Type: "Template",
        Contents: context.register(context.flateStream("plantilla-oculto")),
      }),
    );
    doc.catalog.set(name("Names"), context.obj({ Templates: { Names: [text("t"), template] } }));
    // Un marcador que apunta al árbol de estructura, y marcas con su texto aparte.
    const element = context.register(
      context.obj({ Type: "StructElem", S: "P", T: text("elemento-oculto") }),
    );
    const outlines = context.nextRef();
    const item = context.register(
      context.obj({ Title: text("m"), Parent: outlines, Dest: [page.ref, "Fit"], SE: element }),
    );
    context.assign(outlines, context.obj({ Type: "Outlines", First: item, Last: item }));
    doc.catalog.set(name("Outlines"), outlines);
    const properties = context.register(context.obj({ E: text("expansion-oculto"), SE: element }));
    page.node.set(name("Resources"), context.obj({ Properties: { M: properties } }));
    const content = "/Span /M BDC 0 0 5 5 re f EMC /X <</ActualText (punto-oculto)>> DP";
    page.node.set(name("Contents"), context.register(context.flateStream(content)));
    // Un JPEG con sus otros bloques, y un JPEG2000 con cajas de datos.
    const box = (type: string, body: string): number[] => [
      0,
      0,
      0,
      body.length + 8,
      ...Buffer.from(type + body, "latin1"),
    ];
    const image = (data: ReadonlyArray<number>, filter: string) =>
      context.register(
        context.stream(Uint8Array.from(data), {
          Type: "XObject",
          Subtype: "Image",
          Width: 1,
          Height: 1,
          Filter: filter,
        }),
      );
    const photos = [
      image(
        [
          0xff,
          0xd8,
          ...segment(0xe0, "JFXX\0miniatura-oculto"),
          ...segment(0xeb, "once-oculto"),
          ...segment(0xec, "doce-oculto"),
          0xff,
          0xd9,
        ],
        "DCTDecode",
      ),
      image(
        [
          ...box("jP  ", "firma"),
          ...box("xml ", "xml-oculto"),
          ...box("jp2h", String.fromCharCode(...box("uuid", "uuid-oculto"))),
          ...box("uinf", "uinf-oculto"),
          ...box("jp2c", "pixeles"),
          // Relleno después de la última caja.
          0,
          0,
          0,
        ],
        "JPXDecode",
      ),
    ];
    doc.catalog.set(name("Probe"), context.obj(photos));

    const inside = await everything(await clean(await saved(doc)));

    expect(inside.match(/[\w-]*oculto/g) ?? []).toEqual([]);
    expect(inside).toContain("pixeles");
    // `NoView` no es oculto: queda con su valor.
    expect(inside).toContain(text("se ve en papel").toString());
  });

  it("clean leaves no unused resources nor comments in the content", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const group = context.register(context.obj({ Type: "OCG", Name: text("capa") }));
    const stream = (body: string, extra: Record<string, unknown>) =>
      context.register(
        context.flateStream(body, extra as Parameters<typeof context.flateStream>[1]),
      );
    const form = (body: string, resources: Record<string, unknown> = {}) =>
      stream(body, {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 9, 9],
        Resources: resources,
      });
    const pattern = (body: string) =>
      stream(body, {
        Type: "Pattern",
        PatternType: 1,
        PaintType: 1,
        TilingType: 1,
        BBox: [0, 0, 9, 9],
        XStep: 9,
        YStep: 9,
        Resources: {},
      });
    const inner = form("0 0 1 1 re f % anidado-oculto\n", {
      XObject: { Sobra: form("/anidado-sobra-oculto MP") },
      Pattern: { Otro: pattern("/patron-anidado-oculto MP") },
    });
    const widget = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Tx",
        T: text("a"),
        Rect: [0, 0, 9, 9],
        AP: { N: form("0 0 1 1 re f % apariencia-oculto") },
      }),
    );
    const page = doc.addPage([100, 100]);
    page.node.set(name("Annots"), context.obj([widget]));
    page.node.set(
      name("Resources"),
      context.obj({
        Font: { F1: font.ref },
        XObject: { Fm: form("/Fm2 Do % forma-oculto", { XObject: { Fm2: inner } }) },
        Pattern: {
          Visto: pattern("0 0 1 1 re f % mosaico-oculto"),
          Apagado: pattern("/patron-apagado-oculto MP"),
          Suelto: pattern("/patron-suelto-oculto MP"),
        },
        Shading: { S: { ShadingType: 2, Nota: text("degradado-oculto") } },
        ExtGState: { G: { Type: "ExtGState", Nota: text("estado-oculto") } },
        Properties: { P: { Nota: text("propiedad-oculto") } },
      }),
    );
    const content = [
      "% comentario-oculto",
      "BT /F1 10 Tf 10 10 Td (100% a la vista) Tj % otro-oculto",
      "[ (50%) % adentro-oculto\n ] TJ ET",
      "BI /W 1 /H 1 /BPC 8 /CS /G ID % EI",
      "/OC /L BDC /Pattern cs /Apagado scn 0 0 9 9 re f EMC",
      "/Pattern cs /Visto scn 0 0 50 50 re f /Fm Do",
    ].join("\n");
    page.node.set(name("Contents"), context.register(context.flateStream(content)));
    page.node
      .Resources()
      ?.set(name("Properties"), context.obj({ L: group, P: { Nota: text("propiedad-oculto") } }));
    doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [group], D: { OFF: [group] } }));

    const out = await clean(await saved(doc));

    expect((await everything(out)).match(/[\w-]*oculto/g) ?? []).toEqual([]);
    const shown = await pageText(out);
    expect(shown).toContain("(100% a la vista) Tj");
    expect(shown).toContain("(50%)");
    expect(shown).toContain("ID % EI");
    const resources = (await PDFDocument.load(out)).getPage(0).node.Resources();
    expect(resources?.lookup(name("Pattern"), PDFDict).keys().map(String)).toEqual(["/Visto"]);
  });

  it("clean keeps a state or a glyph named like a hidden key", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const shape = (body: string) =>
      context.register(
        context.flateStream(body, { Type: "XObject", Subtype: "Form", BBox: [0, 0, 9, 9] }),
      );
    const glyph = (body: string) => context.register(context.flateStream(body));
    const font = context.register(
      context.obj({
        Type: "Font",
        Subtype: "Type3",
        CharProcs: { AA: glyph("0 0 d0"), OC: glyph("0 0 d0"), Thumb: glyph("0 0 d0") },
      }),
    );
    const widget = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Btn",
        T: text("a"),
        Rect: [0, 0, 9, 9],
        AS: "AA",
        AA: { E: { S: "JavaScript", JS: text("codigo-oculto") } },
        AP: { N: { AA: shape("/marcada MP"), AF: shape("/otra MP"), Off: shape("") } },
      }),
    );
    const page = doc.addPage([100, 100]);
    page.node.set(name("Annots"), context.obj([widget]));
    doc.catalog.set(name("AcroForm"), context.obj({ Fields: [widget] }));
    page.node.set(name("Resources"), context.obj({ Font: { F: font } }));
    const layer = context.register(context.obj({ Type: "OCG", Name: text("capa") }));
    doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [layer], D: {} }));

    const out = await PDFDocument.load(await clean(await saved(doc)));

    const kept = out.getPage(0).node.Annots()?.lookup(0, PDFDict);
    const states = kept?.lookup(name("AP"), PDFDict).lookup(name("N"), PDFDict);
    expect(states?.keys().map(String).sort()).toEqual(["/AA", "/AF", "/Off"]);
    expect(kept?.has(name("AA"))).toBe(false);
    const glyphs = out
      .getPage(0)
      .node.Resources()
      ?.lookup(name("Font"), PDFDict)
      .lookup(name("F"), PDFDict)
      .lookup(name("CharProcs"), PDFDict);
    expect(glyphs?.keys().map(String).sort()).toEqual(["/AA", "/OC", "/Thumb"]);
  });

  it("clean fails when the unused resources cannot be removed", async () => {
    const build = async (off: boolean): Promise<ArrayBuffer> => {
      const doc = await PDFDocument.create();
      const { context } = doc;
      const broken = context.register(context.flateStream("10 0 d0 [ f"));
      const font = context.register(
        context.obj({ Type: "Font", Subtype: "Type3", CharProcs: { g: broken } }),
      );
      const form = context.register(
        context.flateStream("/dato MP", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 9, 9] }),
      );
      const group = context.register(context.obj({ Type: "OCG", Name: text("capa") }));
      const page = doc.addPage([100, 100]);
      page.node.set(
        name("Resources"),
        context.obj({ Font: { F: font }, Properties: { L: group }, XObject: { Fm: form } }),
      );
      page.node.set(
        name("Contents"),
        context.register(context.flateStream("/OC /L BDC /Fm Do EMC")),
      );
      doc.catalog.set(
        name("OCProperties"),
        context.obj({ OCGs: [group], D: { OFF: off ? [group] : [] } }),
      );
      return saved(doc);
    };

    await expect(clean(await build(true))).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "clean", reason: "write" },
    });
    // Sin nada que cortar, lo que sobra queda.
    await expect(clean(await build(false))).resolves.toBeDefined();
  });

  it("clean removes a pattern chosen before the layer that used it", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const pattern = (body: string) =>
      context.register(
        context.flateStream(body, {
          Type: "Pattern",
          PatternType: 1,
          PaintType: 1,
          TilingType: 1,
          BBox: [0, 0, 9, 9],
          XStep: 9,
          YStep: 9,
          Resources: {},
        }),
      );
    const group = context.register(context.obj({ Type: "OCG", Name: text("capa") }));
    const page = doc.addPage([100, 100]);
    page.node.set(
      name("Resources"),
      context.obj({
        Properties: { L: group },
        Pattern: { Apagado: pattern("/patron-oculto MP"), Visto: pattern("/visto MP") },
      }),
    );
    const content = [
      "/Pattern cs /Apagado scn /OC /L BDC 0 0 9 9 re f EMC",
      "/Visto scn /OC /L BDC 0 0 9 9 re f EMC 20 20 9 9 re f",
    ].join("\n");
    page.node.set(name("Contents"), context.register(context.flateStream(content)));
    doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [group], D: { OFF: [group] } }));

    const out = await clean(await saved(doc));

    expect(await everything(out)).not.toContain("oculto");
    expect(await pageText(out)).toContain("/Visto scn");
    const resources = (await PDFDocument.load(out)).getPage(0).node.Resources();
    expect(resources?.lookup(name("Pattern"), PDFDict).keys().map(String)).toEqual(["/Visto"]);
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
    // Con capas, pero todas prendidas, no hay nada que cortar.
    const lit = await PDFDocument.load(broken);
    const group = lit.context.register(lit.context.obj({ Type: "OCG", Name: PDFString.of("c") }));
    lit.catalog.set(name("OCProperties"), lit.context.obj({ OCGs: [group], D: {} }));
    await expect(clean((await lit.save()).slice().buffer)).resolves.toBeDefined();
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
