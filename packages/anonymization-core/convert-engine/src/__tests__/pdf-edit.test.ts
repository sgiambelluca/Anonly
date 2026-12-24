/**
 * Las herramientas de páginas de «Convertir archivos» (ADR-258 §9, paso 3;
 * `core/Convert_Engine.md` §6.11 y §14). `@cantoo/pdf-lib` corre de verdad y cada
 * caso abre el PDF que sale.
 */

import { deflateSync } from "node:zlib";

import {
  EngineErrorCode,
  InvalidInputError,
  numberOrigin,
  pageNumbers,
  watermarkPlacements,
  type BoundingBox,
  type EngineContext,
  type PdfNumbering,
  type PdfSplit,
  type PdfWatermark,
} from "@anonly/shared";
import {
  decodePDFRawStream,
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { EditPdfInput, PdfEdit } from "../convert.types.js";
import {
  decodeEditPdfOutput,
  decodeRecodeFileOutput,
  decodeRecodeImageOutput,
  decodeSplitPointsOutput,
} from "../decode-output.js";
import { openPdf } from "../pdf-tools.js";

import { buildPng, buildTiff } from "./fixtures/image-fixtures.js";
import { PDF_OWNER_PASSWORD, PDF_PASSWORD, buildPdf } from "./fixtures/pdf-tool-fixtures.js";
import { createConvertContext } from "./fixtures/test-helpers.js";

const name = (value: string): PDFName => PDFName.of(value);

interface PageOptions {
  readonly size?: readonly [number, number];
  readonly rotation?: number;
}

/** Cada página lleva su marca en el contenido y en un formulario que dibuja. */
function addMarkedPage(doc: PDFDocument, marker: string, options: PageOptions = {}): void {
  const [width, height] = options.size ?? [200, 300];
  const page = doc.addPage([width, height]);
  if (options.rotation !== undefined) page.setRotation(degrees(options.rotation));
  const { context } = doc;
  const form = context.register(
    context.flateStream(`% forma-${marker}`, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 10, 10],
    }),
  );
  const key = page.node.newXObject("Fm", form);
  page.node.addContentStream(
    context.register(context.flateStream(`q ${key.asString()} Do Q % marca-${marker}`)),
  );
}

async function markedPdf(markers: ReadonlyArray<string>, options: PageOptions = {}) {
  const doc = await PDFDocument.create();
  for (const marker of markers) addMarkedPage(doc, marker, options);
  return (await doc.save()).slice().buffer;
}

/** Todo lo que el archivo lleva adentro, ya descomprimido. */
async function everything(pdf: ArrayBuffer, password?: string): Promise<string> {
  const doc = await PDFDocument.load(pdf, {
    updateMetadata: false,
    ...(password !== undefined ? { password } : {}),
  });
  return doc.context
    .enumerateIndirectObjects()
    .map(([, object]) =>
      object instanceof PDFRawStream
        ? `${object.dict.toString()} ${new TextDecoder("latin1").decode(decodePDFRawStream(object).decode())}`
        : object.toString(),
    )
    .join("\n");
}

/** El contenido de cada página. */
async function pageTexts(pdf: ArrayBuffer): Promise<string[]> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((_, i) => contents.lookup(i))
        : [contents];
    return streams
      .map((stream) =>
        stream instanceof PDFRawStream
          ? new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode())
          : "",
      )
      .join("\n");
  });
}

const markersOf = async (pdf: ArrayBuffer): Promise<string[]> =>
  (await pageTexts(pdf)).map((text) => /% marca-(\w+)/.exec(text)?.[1] ?? "");

/** La matriz de cada texto dibujado: `[a, b, c, d, e, f]`. */
function textMatrices(content: string): number[][] {
  return [...content.matchAll(/((?:-?[\d.eE+-]+ ){6})Tm/g)].map((match) =>
    (match[1] ?? "").trim().split(" ").map(Number),
  );
}

const NUMBERING: PdfNumbering = {
  vertical: "bottom",
  horizontal: "right",
  margin: 30,
  template: "{n}",
  first: 2,
  facing: false,
  style: { font: "helvetica", fontSize: 10, color: "#336699" },
};

const numbering = (extra: Partial<PdfNumbering> = {}): PdfEdit => ({
  tool: "number",
  numbering: { ...NUMBERING, ...extra },
});

const MARK: PdfWatermark = {
  content: { kind: "text", text: "BORRADOR", color: "#808080" },
  direction: "diagonal",
  repeat: false,
  size: 0.8,
  opacity: 0.25,
  layer: "above",
};

const watermark = (extra: Partial<PdfWatermark> = {}): PdfEdit => ({
  tool: "watermark",
  watermark: { ...MARK, ...extra },
});

const textMark = (text: string): PdfEdit =>
  watermark({ content: { kind: "text", text, color: "#808080" } });

/** Un PNG RGB de 4 por 2 que se puede decodificar de verdad. El CRC no se comprueba. */
function realPng(): ArrayBuffer {
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    return Buffer.concat([size, Buffer.from(type), body, Buffer.alloc(4)]);
  };
  const header = Uint8Array.of(0, 0, 0, 4, 0, 0, 0, 2, 8, 2, 0, 0, 0);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    // Cada renglón: el filtro y cuatro píxeles.
    chunk("IDAT", deflateSync(new Uint8Array(2 * 13))),
    chunk("IEND", new Uint8Array(0)),
  ]);
  return Uint8Array.from(png).buffer;
}

/** La matriz de cada `cm` seguido de un `Do` de la marca. */
function markMatrices(content: string): number[][] {
  return [...content.matchAll(/((?:-?[\d.eE+-]+ ){6})cm\s+\/Marca[\w-]* Do/g)].map((match) =>
    (match[1] ?? "").trim().split(" ").map(Number),
  );
}

describe("ConvertEngine: herramientas de páginas", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new ConvertEngine();
    ctx = createConvertContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    await engine.dispose();
    vi.unstubAllGlobals();
  });

  function edit(
    pdf: PdfEdit,
    ...sources: ReadonlyArray<ArrayBuffer | EditPdfInput["sources"][number]>
  ) {
    return engine.editPdf(
      {
        documentId: "f1",
        sources: sources.map((s) => (s instanceof ArrayBuffer ? { buffer: s.slice(0) } : s)),
        edit: pdf,
      },
      ctx,
    );
  }

  async function single(
    pdf: PdfEdit,
    ...sources: ReadonlyArray<ArrayBuffer | EditPdfInput["sources"][number]>
  ): Promise<ArrayBuffer> {
    const { parts } = await edit(pdf, ...sources);
    expect(parts).toHaveLength(1);
    return (parts[0] as { pdf: ArrayBuffer }).pdf;
  }

  const keep = (pageIndex: number, source = 0, rotation: 0 | 90 | 180 | 270 = 0) => ({
    source,
    pageIndex,
    rotation,
  });

  it("editPdf decodes its outputs", async () => {
    const pdf = await markedPdf(["a", "b"]);
    const output = await edit({ tool: "split", split: { by: "every", count: 1 } }, pdf);
    expect(decodeEditPdfOutput(output).parts).toHaveLength(2);
    expect(decodeEditPdfOutput({ parts: [{ pdf, overLimit: true }] }).parts[0]?.overLimit).toBe(
      true,
    );
    for (const bad of [null, {}, { parts: [] }, { parts: [{}] }, { output }]) {
      expect(() => decodeEditPdfOutput(bad)).toThrow(InvalidInputError);
    }

    const points = await engine.splitPoints(
      { documentId: "f1", buffer: pdf.slice(0), maxBytes: 10_000_000 },
      ctx,
    );
    expect(decodeSplitPointsOutput(points)).toEqual({ cuts: [] });
    for (const bad of [null, {}, { cuts: [0] }, { cuts: [1.5] }, { cuts: ["1"] }]) {
      expect(() => decodeSplitPointsOutput(bad)).toThrow(InvalidInputError);
    }

    const image = { bytes: new ArrayBuffer(4), format: "jpeg", widthPx: 1, heightPx: 2 };
    expect(decodeRecodeImageOutput(image)).toEqual(image);
    for (const bad of [null, {}, { ...image, format: "gif" }, { ...image, widthPx: 0 }]) {
      expect(() => decodeRecodeImageOutput(bad)).toThrow(InvalidInputError);
    }
  });

  it("arrange reorders and rotates in place", async () => {
    const doc = await PDFDocument.create();
    for (const marker of ["a", "b", "c"]) addMarkedPage(doc, marker);
    doc.getPage(1).setRotation(degrees(90));
    const field = doc.getForm().createTextField("nombre");
    field.setText("dato inventado");
    field.addToPage(doc.getPage(0), { x: 10, y: 10, width: 100, height: 20 });
    const { context } = doc;
    const outlines = context.nextRef();
    const item = context.register(
      context.obj({
        Title: PDFString.of("marcador"),
        Parent: outlines,
        Dest: [doc.getPage(2).ref, "Fit"],
      }),
    );
    context.assign(outlines, context.obj({ Type: "Outlines", First: item, Last: item, Count: 1 }));
    doc.catalog.set(name("Outlines"), outlines);
    const pdf = (await doc.save()).slice().buffer;

    const out = await single(
      { tool: "arrange", pages: [keep(2), keep(0, 0, 270), keep(1, 0, 90)] },
      pdf,
    );

    const result = await PDFDocument.load(out);
    expect(await markersOf(out)).toEqual(["c", "a", "b"]);
    expect(result.getPages().map((page) => page.getRotation().angle)).toEqual([0, 270, 180]);
    expect(result.getForm().getTextField("nombre").getText()).toBe("dato inventado");
    const first = result.catalog.lookup(name("Outlines"), PDFDict).lookup(name("First"), PDFDict);
    const dest = first.lookup(name("Dest"), PDFArray).get(0);
    expect(dest).toBe(result.getPage(0).ref);
  });

  it("a deleted page leaves nothing in the file", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    // Un diccionario de recursos para todas, como hacen algunos productores.
    const xObjects = context.obj({});
    const shared = context.register(context.obj({ XObject: xObjects }));
    ["a", "borrada", "c"].forEach((marker, i) => {
      const page = doc.addPage([200, 300]);
      xObjects.set(
        name(`Fm${i}`),
        context.register(
          context.flateStream(`% forma-${marker}`, {
            Type: "XObject",
            Subtype: "Form",
            BBox: [0, 0, 10, 10],
          }),
        ),
      );
      page.node.set(
        name("Contents"),
        context.register(context.flateStream(`q /Fm${i} Do Q % marca-${marker}`)),
      );
      page.node.set(name("Resources"), shared);
    });
    // Un enlace y una anotación de la primera página apuntan a la que se borra.
    const link = context.register(
      context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [0, 0, 10, 10],
        Dest: [doc.getPage(1).ref, "Fit"],
      }),
    );
    const note = context.register(
      context.obj({ Type: "Annot", Subtype: "Text", Rect: [0, 0, 5, 5], P: doc.getPage(1).ref }),
    );
    doc.getPage(0).node.addAnnot(link);
    doc.getPage(0).node.addAnnot(note);
    const pdf = (await doc.save()).slice().buffer;
    expect(await everything(pdf)).toContain("forma-borrada");

    for (const output of [
      await single({ tool: "arrange", pages: [keep(2), keep(0)] }, pdf),
      ...(await edit({ tool: "split", split: { by: "cuts", cuts: [1, 2] } }, pdf)).parts
        .filter((_, i) => i !== 1)
        .map((part) => part.pdf),
    ]) {
      const inside = await everything(output);
      expect(inside).not.toContain("borrada");
      expect(inside).toContain("forma-");
    }
  });

  it("split keeps an image named in another stream", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const page = doc.addPage([100, 100]);
    doc.addPage([100, 100]);
    const image = context.register(
      context.flateStream(new Uint8Array(3), {
        Type: "XObject",
        Subtype: "Image",
        Width: 1,
        Height: 1,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
      }),
    );
    page.node.set(name("Resources"), context.obj({ XObject: { Im0: image } }));
    const streams = ["q 90 0 0 90 0 0 cm /Im0", "Do Q"].map((part) =>
      context.register(context.flateStream(part)),
    );
    page.node.set(name("Contents"), context.obj(streams));

    const { parts } = await edit(
      { tool: "split", split: { by: "every", count: 1 } },
      (await doc.save()).slice().buffer,
    );

    expect(await everything(parts[0]?.pdf as ArrayBuffer)).toContain("/Subtype /Image");
  });

  it("a form with its own resources does not carry removed pages", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    // Un solo diccionario de recursos para las páginas y para el formulario.
    const xObjects = context.obj({});
    const shared = context.register(context.obj({ XObject: xObjects }));
    const form = (body: string, extra: Record<string, unknown> = {}) =>
      context.register(
        context.flateStream(body, {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 9, 9],
          ...extra,
        } as Parameters<typeof context.flateStream>[1]),
      );
    xObjects.set(name("A"), form("% queda"));
    xObjects.set(name("B"), form("% borrada"));
    xObjects.set(name("Fm"), form("/A Do", { Resources: shared }));
    for (const content of ["/Fm Do", "/B Do"]) {
      const page = doc.addPage([100, 100]);
      page.node.set(name("Resources"), shared);
      page.node.set(name("Contents"), context.register(context.flateStream(content)));
    }

    const out = await single(
      { tool: "arrange", pages: [keep(0)] },
      (await doc.save()).slice().buffer,
    );

    const inside = await everything(out);
    expect(inside).toContain("% queda");
    expect(inside).not.toContain("% borrada");
  });

  it("a layer that is off does not show up after merging or splitting", async () => {
    const build = async (content: string): Promise<ArrayBuffer> => {
      const doc = await PDFDocument.create();
      const { context } = doc;
      const group = context.register(context.obj({ Type: "OCG", Name: PDFString.of("capa") }));
      const form = context.register(
        context.flateStream("% x\n/apagado MP", {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 9, 9],
        }),
      );
      const note = context.register(
        context.obj({ Type: "Annot", Subtype: "Text", Rect: [0, 0, 5, 5], OC: group }),
      );
      const page = doc.addPage([100, 100]);
      page.node.set(
        name("Resources"),
        context.obj({ Properties: { L: group }, XObject: { Fm: form } }),
      );
      page.node.set(name("Contents"), context.register(context.flateStream(content)));
      page.node.set(name("Annots"), context.obj([note]));
      doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [group], D: { OFF: [group] } }));
      return (await doc.save()).slice().buffer;
    };
    const source = await build("0 0 5 5 re f /OC /L BDC 7 7 8 8 re f /Fm Do EMC");

    const merged = await engine.mergePdfs(
      { tool: "merge", documentId: "f", sources: [{ buffer: source.slice(0) }] },
      ctx,
    );
    const split = await edit({ tool: "split", split: { by: "every", count: 1 } }, source.slice(0));
    const arranged = await single({ tool: "arrange", pages: [keep(0), keep(0)] }, source.slice(0));

    for (const out of [merged.pdf, split.parts[0]?.pdf as ArrayBuffer, arranged]) {
      const [content] = await pageTexts(out);
      expect(content).toContain("0 0 5 5 re f");
      expect(content).not.toMatch(/7 7 8 8 re|Fm Do/);
      expect(await everything(out)).not.toContain("apagado");
      const doc = await PDFDocument.load(out);
      expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
    }
    // Lo que no tiene recursos propios se corta según los de cada página.
    const inheriting = await inheritingPdf();
    const together = await engine.mergePdfs(
      { tool: "merge", documentId: "f", sources: [{ buffer: inheriting.slice(0) }] },
      ctx,
    );
    const parts = (await edit({ tool: "split", split: { by: "every", count: 1 } }, inheriting))
      .parts;
    for (const [pdf, index, visible] of [
      [together.pdf, 0, true],
      [together.pdf, 1, false],
      [parts[0]?.pdf, 0, true],
      [parts[1]?.pdf, 0, false],
    ] as ReadonlyArray<readonly [ArrayBuffer, number, boolean]>) {
      const drawn = await painted(pdf, index);
      expect(drawn.includes("1 1 2 2 re f")).toBe(visible);
      expect(drawn.includes("3 3 4 4 re f")).toBe(visible);
    }
    // Con algo apagado, lo que no se puede leer no se copia.
    const broken = await build("/OC /L BDC (sin cerrar");
    await expect(
      engine.mergePdfs(
        { tool: "merge", documentId: "f", sources: [{ buffer: broken.slice(0) }] },
        ctx,
      ),
    ).rejects.toMatchObject({ details: { tool: "merge", reason: "write" } });
    await expect(
      edit({ tool: "split", split: { by: "every", count: 1 } }, broken),
    ).rejects.toMatchObject({
      details: { tool: "split", reason: "write" },
    });
  });

  /**
   * Un formulario que dibuja otro y un mosaico, ninguno con recursos propios: en la
   * primera página la capa `L` está prendida y en la segunda, apagada.
   */
  async function inheritingPdf(): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const [on, off] = ["on", "off"].map((label) =>
      context.register(context.obj({ Type: "OCG", Name: PDFString.of(label) })),
    ) as [PDFRef, PDFRef];
    const form = (content: string) =>
      context.register(
        context.flateStream(content, { Type: "XObject", Subtype: "Form", BBox: [0, 0, 9, 9] }),
      );
    const inner = form("/OC /L BDC 1 1 2 2 re f EMC");
    const outer = form("/Inner Do /Pattern cs /P scn 0 0 9 9 re f");
    const pattern = context.register(
      context.flateStream("/OC /L BDC 3 3 4 4 re f EMC", {
        Type: "Pattern",
        PatternType: 1,
        PaintType: 1,
        TilingType: 1,
        BBox: [0, 0, 9, 9],
        XStep: 9,
        YStep: 9,
      }),
    );
    for (const group of [on, off]) {
      const page = doc.addPage([100, 100]);
      page.node.set(
        name("Resources"),
        context.obj({
          Properties: { L: group },
          XObject: { Outer: outer, Inner: inner },
          Pattern: { P: pattern },
        }),
      );
      page.node.set(name("Contents"), context.register(context.flateStream("/Outer Do")));
    }
    doc.catalog.set(name("OCProperties"), context.obj({ OCGs: [on, off], D: { OFF: [off] } }));
    return (await doc.save()).slice().buffer;
  }

  /** Lo que dibuja una página, siguiendo sus formularios y mosaicos. */
  async function painted(pdf: ArrayBuffer, index: number): Promise<string> {
    const doc = await PDFDocument.load(pdf);
    const resources = doc.getPage(index).node.Resources();
    const seen: string[] = [(await pageTexts(pdf))[index] ?? ""];
    for (let i = 0; i < seen.length; i += 1) {
      for (const [, used, kind] of (seen[i] ?? "").matchAll(/\/(\S+) (Do|scn)/g)) {
        const map = resources?.lookup(name(kind === "Do" ? "XObject" : "Pattern"), PDFDict);
        const stream = map?.lookup(name(used as string)) as PDFRawStream;
        seen.push(new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode()));
      }
    }
    return seen.join("\n");
  }

  it("a shared pattern does not carry removed pages", async () => {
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
    const shared = context.register(
      context.obj({ Pattern: { A: pattern("% queda"), B: pattern("% borrada") } }),
    );
    for (const used of ["A", "B"]) {
      const page = doc.addPage([100, 100]);
      page.node.set(name("Resources"), shared);
      const content = `/Pattern cs /${used} scn 0 0 9 9 re f`;
      page.node.set(name("Contents"), context.register(context.flateStream(content)));
    }

    const out = await single(
      { tool: "arrange", pages: [keep(0)] },
      (await doc.save()).slice().buffer,
    );

    const inside = await everything(out);
    expect(inside).toContain("% queda");
    expect(inside).not.toContain("% borrada");
  });

  it("arrange inserts pages from another PDF", async () => {
    const first = await markedPdf(["a", "b"]);
    const second = await markedPdf(["x", "y"], { size: [400, 500] });

    const out = await single(
      { tool: "arrange", pages: [keep(0), keep(1, 1, 90), keep(1), keep(0, 1)] },
      first,
      second,
    );

    expect(await markersOf(out)).toEqual(["a", "y", "b", "x"]);
    const result = await PDFDocument.load(out);
    expect(result.getPages().map((page) => page.getSize().width)).toEqual([200, 400, 200, 400]);
    expect(result.getPage(1).getRotation().angle).toBe(90);

    await expect(edit({ tool: "arrange", pages: [keep(2)] }, first)).rejects.toThrow(
      InvalidInputError,
    );
    await expect(edit({ tool: "arrange", pages: [] }, first)).rejects.toThrow(InvalidInputError);
  });

  it("crop writes the visible box on rotated pages", async () => {
    const doc = await PDFDocument.create();
    for (const rotation of [0, 90, 180, 270]) {
      addMarkedPage(doc, String(rotation), { rotation });
    }
    const pdf = (await doc.save()).slice().buffer;
    // 10 a la izquierda, 20 arriba, 50 de ancho y 60 de alto, como se ve.
    const box: BoundingBox = { x: 10, y: 20, width: 50, height: 60 };

    const out = await single({ tool: "crop", boxes: [box, box, box, box] }, pdf);

    const result = await PDFDocument.load(out);
    expect(result.getPages().map((page) => page.getCropBox())).toEqual([
      { x: 10, y: 220, width: 50, height: 60 },
      { x: 20, y: 10, width: 60, height: 50 },
      { x: 140, y: 20, width: 50, height: 60 },
      { x: 120, y: 240, width: 60, height: 50 },
    ]);
    expect(result.getPage(0).getMediaBox()).toEqual({ x: 0, y: 0, width: 200, height: 300 });

    // Lo que se pasa del recorte que ya tenía, no lo agranda.
    const wide = { x: -10, y: -10, width: 500, height: 500 };
    const again = await single({ tool: "crop", boxes: [wide, wide, wide, wide] }, out);
    expect((await PDFDocument.load(again)).getPage(0).getCropBox()).toEqual({
      x: 10,
      y: 220,
      width: 50,
      height: 60,
    });
    await expect(edit({ tool: "crop", boxes: [box] }, pdf)).rejects.toThrow(InvalidInputError);
  });

  it("numbers follow numberOrigin on a rotated and cropped page", async () => {
    const doc = await PDFDocument.create();
    for (const rotation of [0, 0, 90, 180, 270]) {
      addMarkedPage(doc, "p", { rotation });
      doc.getPage(doc.getPageCount() - 1).setCropBox(10, 20, 150, 250);
    }
    const pdf = (await doc.save()).slice().buffer;
    const reference = await PDFDocument.create();
    const font = await reference.embedFont(StandardFonts.Helvetica);
    const options = { ...NUMBERING, pages: [1, 2, 3, 4] };

    const out = await single({ tool: "number", numbering: options }, pdf);

    const pages = await pageTexts(out);
    expect(textMatrices(pages[0] ?? "")).toEqual([]);
    for (const { pageIndex, label, horizontal } of pageNumbers(5, options)) {
      const angle = [0, 0, 90, 180, 270][pageIndex] as number;
      const sideways = angle === 90 || angle === 270;
      const size = sideways ? { width: 250, height: 150 } : { width: 150, height: 250 };
      const width = font.widthOfTextAtSize(label, 10);
      const { x, y } = numberOrigin(size, width, horizontal, options);
      // Del marco que se ve al del PDF, con la caja visible en (10, 20).
      const expected =
        angle === 90
          ? [10 + y, 20 + x]
          : angle === 180
            ? [160 - x, 20 + y]
            : angle === 270
              ? [160 - y, 270 - x]
              : [10 + x, 270 - y];
      const [a, b, , , e, f] = textMatrices(pages[pageIndex] ?? "")[0] ?? [];
      const drawn = Math.round((Math.atan2(b ?? 0, a ?? 0) * 180) / Math.PI);
      expect((drawn + 360) % 360).toBe(angle);
      expect(e).toBeCloseTo(expected[0] ?? 0, 2);
      expect(f).toBeCloseTo(expected[1] ?? 0, 2);
    }
    // La primera numerada lleva el número de `first`.
    expect(pages[1]).toContain("<32> Tj");

    const top = await single(numbering({ vertical: "top", horizontal: "center" }), pdf);
    const [, , , , x, y] = textMatrices((await pageTexts(top))[0] ?? "")[0] ?? [];
    expect(x).toBeCloseTo(10 + (150 - font.widthOfTextAtSize("2", 10)) / 2, 2);
    expect(y).toBeCloseTo(270 - 30 - 7.2, 2);
  });

  it("numbers use the chosen font, color and pages", async () => {
    const pdf = await markedPdf(["a", "b", "c", "d"]);

    const out = await single(
      numbering({
        template: "{n} de {total}",
        first: 1,
        facing: true,
        horizontal: "left",
        pages: [1, 3],
        style: { font: "times", fontSize: 18, color: "#ff0000" },
      }),
      pdf,
    );

    const pages = await pageTexts(out);
    expect(pages.map((content) => textMatrices(content).length)).toEqual([0, 1, 0, 1]);
    const hex = (text: string): string => `<${Buffer.from(text).toString("hex").toUpperCase()}> Tj`;
    expect(pages[1]).toContain(hex("1 de 3"));
    expect(pages[3]).toContain(hex("3 de 3"));
    expect(pages[1]).toContain("1 0 0 rg");
    expect(pages[1]).toContain(" 18 Tf");
    // Doble faz: en las pares, el lado se cambia.
    expect(textMatrices(pages[1] ?? "")[0]?.[4]).toBeGreaterThan(100);
    const inside = await everything(out);
    expect(inside).toContain("/Times-Roman");
    expect(inside).not.toContain("/Helvetica");

    const courier = await single(
      numbering({ style: { font: "courier", fontSize: 10, color: "#000000" } }),
      pdf,
    );
    expect(await everything(courier)).toContain("/Courier");
  });

  it("the watermark follows watermarkPlacements and rejects letters without a glyph", async () => {
    const pdf = await markedPdf(["a"], { size: [300, 400] });
    const reference = await PDFDocument.create();
    const font = await reference.embedFont(StandardFonts.HelveticaBold);
    const aspect = font.widthOfTextAtSize("BORRADOR", 1);
    const page = { width: 300, height: 400 };

    for (const [direction, repeat] of [
      ["diagonal", false],
      ["horizontal", true],
      ["vertical", false],
    ] as const) {
      const out = await single(watermark({ direction, repeat }), pdf);
      const [content = ""] = await pageTexts(out);
      const places = watermarkPlacements(page, aspect, { direction, repeat, size: 0.8 });
      const matrices = textMatrices(content);
      expect(matrices).toHaveLength(places.length);
      for (const [i, place] of places.entries()) {
        const [a = 0, b = 0, , , e = 0, f = 0] = matrices[i] ?? [];
        const radians = (place.angle * Math.PI) / 180;
        expect(a).toBeCloseTo(Math.cos(radians), 3);
        expect(b).toBeCloseTo(Math.sin(radians), 3);
        // El centro del texto, a media altura de las mayúsculas, cae en el lugar.
        const half = place.width / 2;
        const middle = place.height * 0.36;
        expect(e + a * half - b * middle).toBeCloseTo(place.x, 2);
        expect(f + b * half + a * middle).toBeCloseTo(400 - place.y, 2);
        expect(Number(/ ([\d.]+) Tf/.exec(content)?.[1])).toBeCloseTo(place.height, 3);
      }
      const inside = await everything(out);
      expect(inside).toContain("/ca 0.25");
      expect(inside).toContain("/Helvetica-Bold");
    }

    // En una página girada, el ángulo se suma al giro.
    const turned = await single(
      watermark({ direction: "horizontal" }),
      await markedPdf(["a"], { size: [300, 400], rotation: 90 }),
    );
    const [a = 0, b = 0] = textMatrices((await pageTexts(turned))[0] ?? "")[0] ?? [];
    expect([Math.round(a), Math.round(b)]).toEqual([0, 1]);

    for (const text of ["черновик", "dos\nrenglones"]) {
      await expect(edit(textMark(text), pdf)).rejects.toMatchObject({
        code: EngineErrorCode.PDF_TOOL_FAILED,
        details: { tool: "watermark", reason: "font" },
      });
    }
    await expect(edit(numbering({ template: "Ж {n}" }), pdf)).rejects.toMatchObject({
      details: { tool: "number", reason: "font" },
    });
  });

  it("an image watermark is embedded once", async () => {
    const pdf = await markedPdf(["a", "b"], { size: [300, 400] });
    const image = {
      bytes: realPng(),
      format: "png" as const,
      widthPx: 4,
      heightPx: 2,
    };

    const out = await single(
      watermark({ content: { kind: "image", image }, direction: "horizontal", repeat: true }),
      pdf,
    );

    const images = (await PDFDocument.load(out)).context
      .enumerateIndirectObjects()
      .filter(
        ([, object]) =>
          object instanceof PDFRawStream && object.dict.lookup(name("Subtype")) === name("Image"),
      );
    expect(images).toHaveLength(1);
    const places = watermarkPlacements({ width: 300, height: 400 }, 2, {
      direction: "horizontal",
      repeat: true,
      size: 0.8,
    });
    for (const content of await pageTexts(out)) {
      const matrices = markMatrices(content);
      expect(matrices).toHaveLength(places.length);
      for (const [i, place] of places.entries()) {
        const [a, b, c, d, e, f] = matrices[i] ?? [];
        expect(a).toBeCloseTo(place.width, 2);
        expect(b).toBeCloseTo(0, 2);
        expect(c).toBeCloseTo(0, 2);
        expect(d).toBeCloseTo(place.height, 2);
        expect(e).toBeCloseTo(place.x - place.width / 2, 2);
        expect(f).toBeCloseTo(400 - place.y - place.height / 2, 2);
      }
    }
    expect(await everything(out)).toContain("/ca 0.25");
    // Quien pide conserva su imagen.
    expect(image.bytes.byteLength).toBeGreaterThan(0);
  });

  it("a watermark below is drawn before the page content", async () => {
    const doc = await PDFDocument.create();
    addMarkedPage(doc, "a");
    addMarkedPage(doc, "b");
    // Un solo arreglo de contenidos para las dos: la marca no puede salir doble.
    const contents = doc.context.register(doc.getPage(0).node.Contents() as PDFArray);
    for (const page of doc.getPages()) page.node.set(name("Contents"), contents);
    const pdf = (await doc.save()).slice().buffer;
    const marked = "BORRADOR";
    const shown = `<${Buffer.from(marked).toString("hex").toUpperCase()}> Tj`;

    const below = await single(watermark({ layer: "below" }), pdf);
    const above = await single(watermark({ layer: "above" }), pdf);

    for (const content of await pageTexts(below)) {
      expect(content.split(shown)).toHaveLength(2);
      expect(content.indexOf(shown)).toBeLessThan(content.indexOf("% marca-a"));
      // Antes de la marca no hay nada del original, y sus `q` cierran antes de empezarlo.
      const before = content.slice(0, content.indexOf("% marca-a"));
      expect(before.trimStart().startsWith("q")).toBe(true);
      const depth = [...before.slice(0, before.lastIndexOf("ET")).matchAll(/^[qQ]$/gm)];
      expect(depth.map((match) => match[0])).toEqual(["q"]);
      const all = [...content.matchAll(/^[qQ]$/gm)].map((match) => match[0]);
      expect(all.filter((op) => op === "q")).toHaveLength(all.filter((op) => op === "Q").length);
    }
    for (const content of await pageTexts(above)) {
      expect(content.indexOf(shown)).toBeGreaterThan(content.indexOf("% marca-a"));
    }

    // Una página sin contenido también la lleva.
    const empty = await PDFDocument.create();
    empty.addPage([100, 100]);
    const blank = await single(watermark({ layer: "below" }), (await empty.save()).slice().buffer);
    expect((await pageTexts(blank))[0]).toContain(shown);
  });

  it("marks on pages the file does not have are ignored", async () => {
    const pdf = await markedPdf(["a", "b"]);

    const numbered = await single(numbering({ first: 1, pages: [-1, 1, 7] }), pdf);
    const marked = await single(watermark({ pages: [0, 9] }), pdf);
    const none = await single(watermark({ pages: [] }), pdf);

    expect((await pageTexts(numbered)).map((text) => textMatrices(text).length)).toEqual([0, 1]);
    expect((await pageTexts(marked)).map((text) => textMatrices(text).length)).toEqual([1, 0]);
    expect((await pageTexts(none)).map((text) => textMatrices(text).length)).toEqual([0, 0]);
    expect(await markersOf(none)).toEqual(["a", "b"]);
  });

  it("numbering and watermark options out of range are rejected", async () => {
    const pdf = await markedPdf(["a"]);
    const style = NUMBERING.style;
    const bad: ReadonlyArray<object> = [
      { vertical: "middle" },
      { horizontal: "inside" },
      { margin: -1 },
      { margin: Number.NaN },
      { template: "" },
      { template: "x".repeat(61) },
      { first: 1.5 },
      { facing: "no" },
      { style: { ...style, font: "arial" } },
      { style: { ...style, fontSize: 0 } },
      { style: { ...style, color: "red" } },
      { pages: [0.5] },
      { pages: "todas" },
    ];
    const badMarks: ReadonlyArray<object> = [
      { content: { kind: "text", text: "", color: "#000000" } },
      { content: { kind: "text", text: "x".repeat(61), color: "#000000" } },
      { content: { kind: "text", text: "a", color: "#000" } },
      { content: { kind: "image", image: { bytes: new ArrayBuffer(0), format: "png" } } },
      { content: { kind: "video" } },
      { direction: "up" },
      { repeat: 1 },
      { size: 0.04 },
      { size: 1.01 },
      { opacity: 0 },
      { opacity: 2 },
      { layer: "middle" },
      { pages: ["1"] },
    ];
    const edits = [
      ...bad.map((extra) => numbering(extra as Partial<PdfNumbering>)),
      ...badMarks.map((extra) => watermark(extra as Partial<PdfWatermark>)),
      { tool: "number" } as object as PdfEdit,
      { tool: "watermark" } as object as PdfEdit,
    ];
    for (const change of edits) {
      await expect(edit(change, pdf)).rejects.toThrow(InvalidInputError);
    }
  });

  /** Todas las ediciones que conservan la contraseña, sobre un PDF de dos páginas. */
  const EDITS: ReadonlyArray<PdfEdit> = [
    { tool: "arrange", pages: [keep(1), keep(0)] },
    { tool: "arrange", pages: [keep(0)] },
    { tool: "split", split: { by: "every", count: 1 } },
    {
      tool: "crop",
      boxes: [
        { x: 0, y: 0, width: 100, height: 100 },
        { x: 0, y: 0, width: 100, height: 100 },
      ],
    },
    numbering({ first: 1 }),
    textMark("COPIA"),
  ];

  async function protectedPdf(userPassword: string): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    for (const marker of ["a", "b"]) addMarkedPage(doc, marker);
    // En un objeto propio: así la fuente la tiene bien cifrada.
    doc.catalog.set(name("Lang"), doc.context.register(PDFString.of("es-AR")));
    doc.encrypt({
      userPassword,
      ownerPassword: PDF_OWNER_PASSWORD,
      permissions: { modifying: false, printing: "lowResolution" },
    });
    return (await doc.save()).slice().buffer;
  }

  it("every edit keeps the password of its source", async () => {
    const opening = await protectedPdf(PDF_PASSWORD);
    const owner = await protectedPdf("");

    for (const pdf of EDITS) {
      const { parts } = await edit(pdf, { buffer: opening.slice(0), password: PDF_PASSWORD });
      for (const part of parts) {
        await expect(PDFDocument.load(part.pdf)).rejects.toThrow();
        await expect(PDFDocument.load(part.pdf, { password: "" })).rejects.toThrow();
        const open = await PDFDocument.load(part.pdf, { password: PDF_PASSWORD });
        expect(open.getPageCount()).toBeGreaterThan(0);
        expect(await everything(part.pdf, PDF_PASSWORD)).toContain("marca-");
      }

      const limited = await edit(pdf, { buffer: owner.slice(0), password: PDF_OWNER_PASSWORD });
      for (const part of limited.parts) {
        // Se abre sin contraseña, pero sigue cifrado y sin permiso de modificar.
        await expect(PDFDocument.load(part.pdf)).rejects.toThrow();
        await expect(PDFDocument.load(part.pdf, { password: "" })).resolves.toBeDefined();
        await expect(openPdf(new Uint8Array(part.pdf), undefined, "arrange")).rejects.toMatchObject(
          {
            code: EngineErrorCode.PDF_PASSWORD_REQUIRED,
          },
        );
        const { raw } = await openPdf(new Uint8Array(part.pdf), PDF_OWNER_PASSWORD, "arrange");
        const flags = raw?.context
          .lookup(raw.context.trailerInfo.Encrypt, PDFDict)
          .lookup(name("P"));
        // Bit 3 (imprimir) sí; bits 4 (modificar) y 12 (alta resolución) no.
        expect(Number(flags?.toString()) & (4 | 8 | 2048)).toBe(4);
      }
    }

    // Las cadenas del catálogo no salen como basura.
    const out = await single(numbering(), { buffer: opening.slice(0), password: PDF_PASSWORD });
    const reopened = await PDFDocument.load(out, { password: PDF_PASSWORD });
    const lang = reopened.catalog.lookup(name("Lang"));
    expect(lang instanceof PDFString || lang instanceof PDFHexString ? lang.decodeText() : "").toBe(
      "es-AR",
    );
  });

  it("protect and unprotect change who can open the file", async () => {
    const pdf = await markedPdf(["a"]);

    const locked = await single({ tool: "protect", password: "nueva", restrict: false }, pdf);
    await expect(PDFDocument.load(locked)).rejects.toThrow();
    await expect(PDFDocument.load(locked, { password: "otra" })).rejects.toThrow();
    expect(await everything(locked, "nueva")).toContain("marca-a");
    const { raw } = await openPdf(new Uint8Array(locked), "nueva", "protect");
    const encrypt = raw?.context.lookup(raw.context.trailerInfo.Encrypt, PDFDict);
    expect(encrypt?.lookup(name("V"))?.toString()).toBe("5");

    const limited = await single({ tool: "protect", password: "nueva", restrict: true }, pdf);
    await expect(PDFDocument.load(limited, { password: "" })).resolves.toBeDefined();
    const restricted = await openPdf(new Uint8Array(limited), "nueva", "protect");
    const dict = restricted.raw?.context.lookup(
      restricted.raw.context.trailerInfo.Encrypt,
      PDFDict,
    );
    // Ni imprimir (3), ni modificar (4), ni copiar (5); sí el lector de pantalla (10).
    expect(Number(dict?.lookup(name("P"))?.toString()) & (4 | 8 | 16 | 512)).toBe(512);

    const open = await single({ tool: "unprotect" }, { buffer: locked, password: "nueva" });
    const result = await PDFDocument.load(open);
    expect(result.isEncrypted).toBe(false);
    expect(await markersOf(open)).toEqual(["a"]);

    await expect(edit({ tool: "protect", password: "", restrict: false }, pdf)).rejects.toThrow(
      InvalidInputError,
    );
    await expect(edit({ tool: "unprotect" }, pdf, pdf)).rejects.toThrow(InvalidInputError);
    await expect(edit({ tool: "unprotect" }, { buffer: locked.slice(0) })).rejects.toMatchObject({
      code: EngineErrorCode.PDF_PASSWORD_REQUIRED,
    });
  });

  it("split by cuts, by page and by size", async () => {
    const pdf = await markedPdf(["a", "b", "c", "d"]);
    const markers = async (split: PdfEdit): Promise<string[][]> => {
      const { parts } = await edit(split, pdf);
      return Promise.all(parts.map((part) => markersOf(part.pdf)));
    };

    expect(await markers({ tool: "split", split: { by: "cuts", cuts: [1, 3] } })).toEqual([
      ["a"],
      ["b", "c"],
      ["d"],
    ]);
    expect(await markers({ tool: "split", split: { by: "every", count: 1 } })).toEqual([
      ["a"],
      ["b"],
      ["c"],
      ["d"],
    ]);

    const two = await single({ tool: "arrange", pages: [keep(0), keep(1)] }, pdf);
    const maxBytes = two.byteLength + 20;
    const { parts } = await edit({ tool: "split", split: { by: "size", maxBytes } }, pdf);
    expect(await Promise.all(parts.map((part) => markersOf(part.pdf)))).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parts.every((part) => part.pdf.byteLength <= maxBytes && !part.overLimit)).toBe(true);

    for (const cuts of [[0], [4], [2, 2], [3, 1], [1.5]]) {
      await expect(edit({ tool: "split", split: { by: "cuts", cuts } }, pdf)).rejects.toThrow(
        InvalidInputError,
      );
    }
    await expect(edit({ tool: "split", split: { by: "size", maxBytes: 0 } }, pdf)).rejects.toThrow(
      InvalidInputError,
    );
  });

  async function parts(split: PdfSplit, pdf: ArrayBuffer): Promise<string[][]> {
    const out = await edit({ tool: "split", split }, pdf);
    return Promise.all(out.parts.map((part) => markersOf(part.pdf)));
  }

  it("split every few pages leaves the rest in the last part", async () => {
    const pdf = await markedPdf(["a", "b", "c", "d", "e"]);

    expect(await parts({ by: "every", count: 2 }, pdf)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    expect(await parts({ by: "every", count: 5 }, pdf)).toEqual([["a", "b", "c", "d", "e"]]);
    expect(await parts({ by: "every", count: 50 }, pdf)).toEqual([["a", "b", "c", "d", "e"]]);
    for (const count of [0, -1, 1.5]) {
      await expect(edit({ tool: "split", split: { by: "every", count } }, pdf)).rejects.toThrow(
        InvalidInputError,
      );
    }
  });

  it("split by ranges keeps the order and can join them", async () => {
    const pdf = await markedPdf(["a", "b", "c", "d"]);
    // Se repiten páginas, y los rangos van en el orden de la lista.
    const ranges = [
      { from: 2, to: 3 },
      { from: 0, to: 1 },
      { from: 2, to: 2 },
      { from: 0, to: 0 },
    ];

    expect(await parts({ by: "ranges", ranges, join: false }, pdf)).toEqual([
      ["c", "d"],
      ["a", "b"],
      ["c"],
      ["a"],
    ]);
    const joined = await single(
      { tool: "split", split: { by: "ranges", ranges, join: true } },
      pdf,
    );
    expect(await markersOf(joined)).toEqual(["c", "d", "a", "b", "c", "a"]);
    const result = await PDFDocument.load(joined);
    // Cada repetición es una página propia, con su contenido.
    expect(new Set(result.getPages().map((page) => page.ref)).size).toBe(6);
    result.getPage(2).setRotation(degrees(90));
    expect(result.getPage(5).getRotation().angle).toBe(0);
  });

  it("split rejects ranges outside the file", async () => {
    const pdf = await markedPdf(["a", "b"]);
    const bad: ReadonlyArray<object> = [
      { ranges: [], join: false },
      { ranges: [{ from: 1, to: 0 }], join: false },
      { ranges: [{ from: -1, to: 0 }], join: false },
      { ranges: [{ from: 0, to: 2 }], join: true },
      { ranges: [{ from: 0.5, to: 1 }], join: false },
      { ranges: [{ from: 0, to: 0 }, { from: 1 }], join: false },
      { ranges: [{ from: 0, to: 0 }] },
      { join: false },
    ];
    for (const by of bad) {
      const split = { by: "ranges", ...by } as object as PdfSplit;
      await expect(edit({ tool: "split", split }, pdf)).rejects.toThrow(InvalidInputError);
    }
    const unknown = { by: "page" } as object as PdfSplit;
    await expect(edit({ tool: "split", split: unknown }, pdf)).rejects.toThrow(InvalidInputError);
  });

  it("splitPoints matches the parts that editPdf writes", async () => {
    const doc = await PDFDocument.create();
    // Páginas de distinto peso: cada una con un flujo que no se comprime bien.
    let seed = 7;
    for (const length of [3000, 200, 2500, 100, 100, 4000]) {
      addMarkedPage(doc, "p");
      let noise = "%";
      for (let i = 0; i < length; i += 1) {
        seed = (seed * 48_271) % 2_147_483_647;
        noise += String.fromCharCode(33 + (seed % 90));
      }
      const page = doc.getPage(doc.getPageCount() - 1);
      page.node.addContentStream(doc.context.register(doc.context.flateStream(noise)));
    }
    doc.encrypt({ userPassword: PDF_PASSWORD, ownerPassword: PDF_OWNER_PASSWORD });
    const pdf = (await doc.save()).slice().buffer;

    for (const maxBytes of [4500, 6500, 9000, 1_000_000]) {
      const { cuts } = await engine.splitPoints(
        { documentId: "f1", buffer: pdf.slice(0), password: PDF_PASSWORD, maxBytes },
        ctx,
      );
      const { parts } = await edit(
        { tool: "split", split: { by: "size", maxBytes } },
        { buffer: pdf.slice(0), password: PDF_PASSWORD },
      );
      const counts = await Promise.all(
        parts.map(async (part) =>
          (await PDFDocument.load(part.pdf, { password: PDF_PASSWORD })).getPageCount(),
        ),
      );
      const starts = counts.map((_, i) => counts.slice(0, i).reduce((sum, n) => sum + n, 0));
      expect(starts.slice(1)).toEqual(cuts);
      for (const [i, part] of parts.entries()) {
        if ((counts[i] ?? 0) > 1) expect(part.pdf.byteLength).toBeLessThanOrEqual(maxBytes);
      }
    }
  });

  it("a single page over the limit is marked", async () => {
    const pdf = await markedPdf(["a", "b"]);

    const { parts } = await edit({ tool: "split", split: { by: "size", maxBytes: 100 } }, pdf);

    expect(parts).toHaveLength(2);
    expect(parts.map((part) => part.overLimit)).toEqual([true, true]);
    expect(await Promise.all(parts.map((part) => markersOf(part.pdf)))).toEqual([["a"], ["b"]]);
  });

  it("every edit removes the digital signature and keeps its stamp", async () => {
    const pdf = await buildPdf({
      pages: [{ size: [200, 300] }, { size: [200, 300] }],
      signature: true,
    });
    const all: ReadonlyArray<PdfEdit> = [
      ...EDITS,
      { tool: "protect", password: "nueva", restrict: true },
      { tool: "unprotect" },
    ];

    for (const change of all) {
      const { parts } = await edit(change, pdf);
      const first = (parts[0] as { pdf: ArrayBuffer }).pdf;
      const password = change.tool === "protect" ? "nueva" : undefined;
      const inside = await everything(first, password);
      expect(inside).not.toContain("/Sig");
      expect(inside).not.toContain("Adobe.PPKLite");
      // El sello (un cuadrado azul) sigue dibujado.
      expect(inside).toContain("0 0 1 rg 0 0 50 20 re f");
    }

    const kept = await single(numbering({ pages: [1] }), pdf);
    const result = await PDFDocument.load(kept);
    expect(
      result
        .getForm()
        .getFields()
        .map((field) => field.getName()),
    ).toEqual(["nombre"]);
    expect((await pageTexts(kept))[0]).toMatch(/1 0 0 1 100 100 cm\s+\/Sello[\w-]* Do/);
    expect(result.catalog.lookup(name("AcroForm"), PDFDict).has(name("SigFlags"))).toBe(false);
  });

  /** El navegador de juguete: anota lo que se le pide al lienzo. */
  function stubCanvas(): unknown[] {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "ImageData",
      class {
        constructor(
          readonly data: Uint8ClampedArray,
          readonly width: number,
          readonly height: number,
        ) {}
      },
    );
    vi.stubGlobal("createImageBitmap", (source: Blob | { width: number; height: number }) => {
      calls.push(source instanceof Blob ? ["bitmap", source.type] : ["bitmap", "raster"]);
      const size = source instanceof Blob ? { width: 5, height: 5 } : source;
      return Promise.resolve({ width: size.width, height: size.height, close: () => undefined });
    });
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return {
            set fillStyle(value: string) {
              calls.push(["fillStyle", value]);
            },
            fillRect: () => calls.push(["fillRect"]),
            drawImage: () => calls.push(["drawImage"]),
          };
        }
        convertToBlob(options: unknown) {
          calls.push(["convertToBlob", options]);
          return Promise.resolve(new Blob([new Uint8Array([1])]));
        }
      },
    );
    return calls;
  }

  it("recodeFile keeps transparency in PNG and flattens it in JPEG", async () => {
    const calls = stubCanvas();
    const recode = (format: "png" | "jpeg" | "webp") =>
      engine.recodeFile(
        {
          documentId: "f1",
          buffer: buildPng({ width: 5, height: 5 }),
          sourceFormat: "png",
          format,
        },
        ctx,
      );

    await expect(recode("png")).resolves.toMatchObject([{ format: "png", widthPx: 5 }]);
    // Sin fondo: el alfa queda.
    expect(calls).toEqual([
      ["bitmap", "image/png"],
      ["drawImage"],
      ["convertToBlob", { type: "image/png" }],
    ]);
    calls.length = 0;
    await expect(recode("jpeg")).resolves.toMatchObject([{ format: "jpeg" }]);
    expect(calls).toEqual([
      ["bitmap", "image/png"],
      ["fillStyle", "#ffffff"],
      ["fillRect"],
      ["drawImage"],
      ["convertToBlob", { type: "image/jpeg", quality: 0.9 }],
    ]);
    calls.length = 0;
    const webp = await recode("webp");
    expect(decodeRecodeFileOutput(webp)).toMatchObject([{ format: "webp" }]);
    expect(() => decodeRecodeImageOutput(webp[0])).toThrow(InvalidInputError);
    expect(calls).toEqual([
      ["bitmap", "image/png"],
      ["drawImage"],
      ["convertToBlob", { type: "image/webp", quality: 0.9 }],
    ]);

    await expect(
      engine.recodeFile(
        { documentId: "f1", buffer: new ArrayBuffer(8), sourceFormat: "png", format: "png" },
        ctx,
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.IMAGE_DECODE_FAILED });
    await expect(recode("gif" as "png")).rejects.toThrow(InvalidInputError);
  });

  it("recodeFile returns one image per TIFF page", async () => {
    const calls = stubCanvas();
    const page = (width: number) => ({
      width,
      height: 2,
      samples: 1 as const,
      pixels: new Uint8Array(width * 2),
    });

    const images = await engine.recodeFile(
      {
        documentId: "f1",
        buffer: buildTiff([page(3), page(4)]),
        sourceFormat: "tiff",
        format: "png",
      },
      ctx,
    );

    expect(images.map((image) => [image.format, image.widthPx, image.heightPx])).toEqual([
      ["png", 3, 2],
      ["png", 4, 2],
    ]);
    expect(calls.filter((call) => (call as unknown[])[0] === "bitmap")).toHaveLength(2);
    expect(decodeRecodeFileOutput(images)).toEqual(images);
    expect(() => decodeRecodeFileOutput([])).toThrow(InvalidInputError);
    expect(() => decodeRecodeFileOutput(images[0])).toThrow(InvalidInputError);
  });

  it("recodeImage returns a JPEG on white", async () => {
    const calls: unknown[] = [];
    const context = {
      set fillStyle(value: string) {
        calls.push(["fillStyle", value]);
      },
      fillRect: (...args: number[]) => calls.push(["fillRect", ...args]),
      drawImage: () => calls.push(["drawImage"]),
    };
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", () => Promise.resolve({ width: 30, height: 40, close }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return context;
        }
        convertToBlob(options: unknown) {
          calls.push(["convertToBlob", options]);
          return Promise.resolve(new Blob([new Uint8Array([0xff, 0xd8])]));
        }
      },
    );
    const png = {
      bytes: new Uint8Array([1, 2, 3]).buffer,
      format: "png" as const,
      widthPx: 30,
      heightPx: 40,
    };

    const jpeg = await engine.recodeImage({ documentId: "f1", image: png }, ctx);

    expect(jpeg).toMatchObject({ format: "jpeg", widthPx: 30, heightPx: 40 });
    expect(new Uint8Array(jpeg.bytes)).toEqual(new Uint8Array([0xff, 0xd8]));
    expect(calls).toEqual([
      ["fillStyle", "#ffffff"],
      ["fillRect", 0, 0, 30, 40],
      ["drawImage"],
      ["convertToBlob", { type: "image/jpeg", quality: 0.9 }],
    ]);
    expect(close).toHaveBeenCalled();

    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("no")));
    await expect(engine.recodeImage({ documentId: "f1", image: png }, ctx)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "images", reason: "write" },
    });
  });
});
