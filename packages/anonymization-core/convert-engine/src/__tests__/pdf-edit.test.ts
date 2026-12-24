/**
 * Las herramientas de páginas de «Convertir archivos» (ADR-258 §9, paso 3;
 * `core/Convert_Engine.md` §6.11 y §14). `@cantoo/pdf-lib` corre de verdad y cada
 * caso abre el PDF que sale.
 */

import {
  EngineErrorCode,
  InvalidInputError,
  type BoundingBox,
  type EngineContext,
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
    const output = await edit({ tool: "split", split: { by: "page" } }, pdf);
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
      { tool: "split", split: { by: "page" } },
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
    const split = await edit({ tool: "split", split: { by: "page" } }, source.slice(0));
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
    const parts = (await edit({ tool: "split", split: { by: "page" } }, inheriting)).parts;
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
    await expect(edit({ tool: "split", split: { by: "page" } }, broken)).rejects.toMatchObject({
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

  it("numbers follow the visible edge and skip the first page", async () => {
    const doc = await PDFDocument.create();
    for (const rotation of [0, 0, 90, 180, 270]) {
      addMarkedPage(doc, "p", { rotation });
    }
    const pdf = (await doc.save()).slice().buffer;

    const out = await single({ tool: "number", position: "right", skipFirst: true }, pdf);

    const pages = await pageTexts(out);
    expect(textMatrices(pages[0] ?? "")).toEqual([]);
    // Helvetica a 10 pt: «2», «3», «4» y «5» miden 5,56.
    const expected = [
      [200 - 36 - 5.56, 24],
      [200 - 24, 300 - 36 - 5.56],
      [36 + 5.56, 300 - 24],
      [24, 36 + 5.56],
    ];
    for (const [i, [x, y]] of expected.entries()) {
      const [a, b, , , e, f] = textMatrices(pages[i + 1] ?? "")[0] ?? [];
      const angle = Math.round((Math.atan2(b ?? 0, a ?? 0) * 180) / Math.PI);
      expect((angle + 360) % 360).toBe([0, 90, 180, 270][i]);
      expect(e).toBeCloseTo(x ?? 0, 2);
      expect(f).toBeCloseTo(y ?? 0, 2);
    }
    expect(pages[1]).toContain("<32> Tj");

    const centered = await single({ tool: "number", position: "center", skipFirst: false }, pdf);
    const [, , , , x] = textMatrices((await pageTexts(centered))[0] ?? "")[0] ?? [];
    expect(x).toBeCloseTo((200 - 5.56) / 2, 2);
  });

  it("the watermark is centered and rejects letters without a glyph", async () => {
    const pdf = await markedPdf(["a"], { size: [300, 400] });

    const out = await single({ tool: "watermark", text: "BORRADOR" }, pdf);

    const [content] = await pageTexts(out);
    const [a = 0, b = 0, , , e = 0, f = 0] = textMatrices(content ?? "")[0] ?? [];
    expect((Math.atan2(b, a) * 180) / Math.PI).toBeCloseTo(
      (Math.atan2(400, 300) * 180) / Math.PI,
      3,
    );
    const doc = await PDFDocument.create();
    const font = await doc.embedFont("Helvetica-Bold");
    const size = Number(/ ([\d.]+) Tf/.exec(content ?? "")?.[1]);
    const textWidth = font.widthOfTextAtSize("BORRADOR", size);
    expect(textWidth).toBeCloseTo(0.7 * 500, 3);
    // El centro del texto cae en el centro de la página.
    const cos = a;
    const sin = b;
    expect(e + (cos * textWidth) / 2 - sin * size * 0.36).toBeCloseTo(150, 2);
    expect(f + (sin * textWidth) / 2 + cos * size * 0.36).toBeCloseTo(200, 2);
    expect(await everything(out)).toContain("/ca 0.25");

    const short = await single({ tool: "watermark", text: "A" }, pdf);
    expect((await pageTexts(short))[0]).toContain(" 96 Tf");

    await expect(edit({ tool: "watermark", text: "черновик" }, pdf)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "watermark", reason: "font" },
    });
    for (const text of ["", "x".repeat(61)]) {
      await expect(edit({ tool: "watermark", text }, pdf)).rejects.toThrow(InvalidInputError);
    }
  });

  /** Todas las ediciones que conservan la contraseña, sobre un PDF de dos páginas. */
  const EDITS: ReadonlyArray<PdfEdit> = [
    { tool: "arrange", pages: [keep(1), keep(0)] },
    { tool: "arrange", pages: [keep(0)] },
    { tool: "split", split: { by: "page" } },
    {
      tool: "crop",
      boxes: [
        { x: 0, y: 0, width: 100, height: 100 },
        { x: 0, y: 0, width: 100, height: 100 },
      ],
    },
    { tool: "number", position: "center", skipFirst: false },
    { tool: "watermark", text: "COPIA" },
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
    const out = await single(
      { tool: "number", position: "center", skipFirst: false },
      { buffer: opening.slice(0), password: PDF_PASSWORD },
    );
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
    expect(await markers({ tool: "split", split: { by: "page" } })).toEqual([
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

    const kept = await single({ tool: "number", position: "center", skipFirst: true }, pdf);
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
