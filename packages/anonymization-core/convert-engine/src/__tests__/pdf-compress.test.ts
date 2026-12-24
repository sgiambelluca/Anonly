/**
 * Comprimir (`Convert_Engine.md` §6.16 y §14). `@cantoo/pdf-lib` corre de verdad;
 * el navegador, que achica las fotos, es un doble cuyo peso depende del tamaño y
 * de la calidad pedidos.
 */

import { EngineErrorCode, type EngineContext, type PdfCompression } from "@anonly/shared";
import {
  concatTransformationMatrix,
  drawObject,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFRawStream,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type * as RecodeNative from "../recode-native.js";
import { shrinkToJpeg, type ShrinkSource } from "../recode-native.js";

import { load } from "./fixtures/pdf-inspect.js";
import { PDF_OWNER_PASSWORD, PDF_PASSWORD } from "./fixtures/pdf-tool-fixtures.js";
import { createConvertContext } from "./fixtures/test-helpers.js";

vi.mock("../recode-native.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  shrinkToJpeg: vi.fn(),
}));

const name = (value: string): PDFName => PDFName.of(value);
const fakeJpeg = (width: number, height: number, quality: number): Uint8Array =>
  new Uint8Array(Math.ceil((width * height * quality) / 4)).fill(7);

/** Ruido que no se comprime, siempre el mismo. */
function noise(length: number, seed = 1): Uint8Array {
  let state = seed;
  return Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state >>> 16;
  });
}

interface ImageSpec {
  readonly side: number;
  readonly data?: Uint8Array;
  readonly extra?: Readonly<Record<string, string | number | boolean | PDFRef | number[]>>;
  readonly bits?: number;
  readonly space?: string;
}

function addImage(doc: PDFDocument, spec: ImageSpec): PDFRef {
  const { side, bits = 8, space = "DeviceRGB" } = spec;
  const channels = space === "DeviceRGB" ? 3 : 1;
  const data = spec.data ?? noise(Math.ceil((side * side * channels * bits) / 8));
  return doc.context.register(
    doc.context.flateStream(data, {
      Type: "XObject",
      Subtype: "Image",
      Width: side,
      Height: side,
      ColorSpace: space,
      BitsPerComponent: bits,
      ...spec.extra,
    }),
  );
}

/** La dibuja con un lado de `points`. */
function draw(page: PDFPage, ref: PDFRef, points: number): void {
  const key = page.node.newXObject("Im", ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(points, 0, 0, points, 0, 0),
    drawObject(key),
    popGraphicsState(),
  );
}

const save = async (doc: PDFDocument): Promise<ArrayBuffer> => (await doc.save()).slice().buffer;

/** Las imágenes de una página, por el orden en que se sumaron. */
function images(doc: PDFDocument, index = 0): ReadonlyArray<PDFRawStream> {
  const xObjects = doc.getPage(index).node.Resources()?.lookup(name("XObject"));
  if (!(xObjects instanceof PDFDict)) return [];
  return xObjects.values().map((ref) => doc.context.lookup(ref) as PDFRawStream);
}

const widthOf = (image: PDFRawStream | undefined): string | undefined =>
  image?.dict.get(name("Width"))?.toString();
const filterOf = (image: PDFRawStream | undefined): string | undefined =>
  image?.dict.get(name("Filter"))?.toString();

async function photoPdf(side = 600, points = 72): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  draw(doc.addPage([200, 300]), addImage(doc, { side }), points);
  return save(doc);
}

describe("ConvertEngine: comprimir", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    vi.mocked(shrinkToJpeg)
      .mockReset()
      .mockImplementation((_source, width, height, quality) =>
        Promise.resolve(fakeJpeg(width, height, quality)),
      );
    ctx = createConvertContext();
    engine = new ConvertEngine();
    await engine.init(ctx);
  });

  const compress = async (buffer: ArrayBuffer, level: PdfCompression, password?: string) => {
    const source = { buffer, ...(password === undefined ? {} : { password }) };
    const output = await engine.editPdf(
      { documentId: "doc", sources: [source], edit: { tool: "compress", level } },
      ctx,
    );
    return output.parts[0] as (typeof output.parts)[number];
  };
  const requested = (): ReadonlyArray<readonly [number, number]> =>
    vi.mocked(shrinkToJpeg).mock.calls.map(([, width, , quality]) => [width, quality] as const);

  it("compress shrinks photos and keeps what gets heavier", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 300]);
    const mask = addImage(doc, { side: 100, space: "DeviceGray" });
    draw(page, addImage(doc, { side: 600, extra: { SMask: mask } }), 72);
    draw(page, addImage(doc, { side: 300, bits: 1, space: "DeviceGray" }), 72);
    draw(page, addImage(doc, { side: 32 }), 72);
    // Lisa: comprimida pesa menos que su JPEG.
    draw(page, addImage(doc, { side: 200, data: new Uint8Array(200 * 200 * 3) }), 96);
    draw(page, addImage(doc, { side: 400, space: "DeviceGray" }), 72);
    draw(page, addImage(doc, { side: 100, extra: { ImageMask: true } }), 72);
    draw(page, addImage(doc, { side: 100, extra: { Decode: [1, 0, 1, 0, 1, 0] } }), 72);
    // Un flujo suelto y dos iguales.
    doc.context.register(doc.context.stream("objeto-suelto"));
    const repeated = doc.addPage([200, 300]);
    draw(repeated, addImage(doc, { side: 80, data: noise(80 * 80 * 3, 9) }), 40);
    draw(doc.addPage([200, 300]), addImage(doc, { side: 80, data: noise(80 * 80 * 3, 9) }), 40);

    const part = await compress(await save(doc), { mode: "balanced" });

    expect(part.unchanged).toBeUndefined();
    const out = await load(part.pdf);
    const [photo, bits, tiny, flat, gray] = images(out);
    // 72 pt a 150 ppp.
    expect(widthOf(photo)).toBe("150");
    expect(filterOf(photo)).toBe("/DCTDecode");
    expect(photo?.dict.has(name("SMask"))).toBe(true);
    expect(widthOf(bits)).toBe("300");
    expect(widthOf(tiny)).toBe("32");
    expect(widthOf(flat)).toBe("200");
    expect(filterOf(flat)).toBe("/FlateDecode");
    expect(widthOf(gray)).toBe("150");
    expect(gray?.dict.get(name("ColorSpace"))).toBe(name("DeviceRGB"));
    // La máscara y las que no se tocan no llegan al navegador.
    expect(requested().map(([width]) => width)).not.toContain(100);
    expect(images(out, 1)[0]).toBe(images(out, 2)[0]);
    const all = out.context.enumerateIndirectObjects().map(([, object]) => object.toString());
    expect(all.join("\n")).not.toContain("objeto-suelto");
  });

  it("compress measures a photo drawn inside a form and on several pages", async () => {
    const doc = await PDFDocument.create();
    const image = addImage(doc, { side: 600 });
    const form = doc.context.register(
      doc.context.flateStream("q 36 0 0 36 0 0 cm /Im0 Do Q", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 36, 36],
        Matrix: [2, 0, 0, 2, 0, 0],
        Resources: doc.context.obj({ XObject: { Im0: image } }),
      }),
    );
    draw(doc.addPage([200, 300]), form, 1);
    draw(doc.addPage([200, 300]), image, 48);

    const part = await compress(await save(doc), { mode: "smallest" });

    // 36 pt por la matriz del formulario son 72 pt: 96 px a 96 ppp.
    expect(requested()).toEqual([[96, 0.55]]);
    expect(part.unchanged).toBeUndefined();
  });

  it("compress leaves a page it cannot read and a photo the browser rejects", async () => {
    const doc = await PDFDocument.create();
    const unread = doc.addPage([200, 300]);
    draw(unread, addImage(doc, { side: 200 }), 36);
    unread.node.set(
      name("Contents"),
      doc.context.register(doc.context.stream("x", { Filter: "NoExiste" })),
    );
    draw(doc.addPage([200, 300]), addImage(doc, { side: 300 }), 36);
    vi.mocked(shrinkToJpeg).mockRejectedValue(new Error("no"));

    const part = await compress(await save(doc), { mode: "balanced" });

    expect(vi.mocked(shrinkToJpeg)).toHaveBeenCalledTimes(1);
    expect(part.unchanged).toBe(true);
  });

  it("compress re-encodes a JPEG without its metadata", async () => {
    const doc = await PDFDocument.create();
    const exif = [0xff, 0xe1, 0x00, 0x06, 0x41, 0x42, 0x43, 0x44];
    const jpeg = Uint8Array.from([0xff, 0xd8, ...exif, 0xff, 0xda, ...noise(60000), 0xff, 0xd9]);
    const image = doc.context.register(
      doc.context.stream(jpeg, {
        Type: "XObject",
        Subtype: "Image",
        Width: 800,
        Height: 800,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
        Filter: "DCTDecode",
      }),
    );
    draw(doc.addPage([200, 300]), image, 72);
    let seen: ShrinkSource | undefined;
    vi.mocked(shrinkToJpeg).mockImplementation((source, width, height, quality) => {
      seen = source;
      return Promise.resolve(fakeJpeg(width, height, quality));
    });

    await compress(await save(doc), { mode: "balanced" });

    const bytes = seen !== undefined && "jpeg" in seen ? seen.jpeg : new Uint8Array();
    expect(Buffer.from(bytes.subarray(0, 4)).toString("hex")).toBe("ffd8ffda");
  });

  it("compress to a target stops at the first level that fits", async () => {
    const buffer = await photoPdf(600, 72);
    // A 200 ppp no entra; a 150 sí.
    const fits = fakeJpeg(150, 150, 0.75).length + 2000;

    const part = await compress(buffer, { mode: "target", maxBytes: fits });

    expect(requested()).toEqual([
      [200, 0.85],
      [150, 0.75],
    ]);
    expect(part.overLimit).toBeUndefined();
    expect(part.pdf.byteLength).toBeLessThanOrEqual(fits);

    vi.mocked(shrinkToJpeg).mockClear();
    const tiny = await compress(buffer, { mode: "target", maxBytes: 100 });

    expect(requested()).toEqual([
      [200, 0.85],
      [150, 0.75],
      [120, 0.65],
      [96, 0.55],
      [72, 0.45],
    ]);
    expect(tiny.overLimit).toBe(true);
    expect(images(await load(tiny.pdf)).map(widthOf)).toEqual(["72"]);
  });

  it("compress returns the original when nothing is gained", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]);
    const buffer = await save(doc);

    const part = await compress(buffer, { mode: "smallest" });

    expect(part.unchanged).toBe(true);
    expect(new Uint8Array(part.pdf)).toEqual(new Uint8Array(buffer));
  });

  it("compress keeps the password of the file", async () => {
    const doc = await PDFDocument.create();
    draw(doc.addPage([200, 300]), addImage(doc, { side: 600 }), 72);
    doc.encrypt({ userPassword: PDF_PASSWORD, ownerPassword: PDF_OWNER_PASSWORD });

    const part = await compress(await save(doc), { mode: "balanced" }, PDF_PASSWORD);

    await expect(load(part.pdf)).rejects.toThrow();
    expect((await load(part.pdf, PDF_PASSWORD)).getPageCount()).toBe(1);
  });

  it("compress stops between images when it is cancelled", async () => {
    const controller = new AbortController();
    ctx = createConvertContext({ abortSignal: controller.signal });
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 300]);
    draw(page, addImage(doc, { side: 200 }), 36);
    draw(page, addImage(doc, { side: 300 }), 36);
    vi.mocked(shrinkToJpeg).mockImplementation((_source, width, height, quality) => {
      controller.abort();
      return Promise.resolve(fakeJpeg(width, height, quality));
    });

    await expect(compress(await save(doc), { mode: "balanced" })).rejects.toMatchObject({
      code: EngineErrorCode.CANCELLED,
    });
    expect(vi.mocked(shrinkToJpeg)).toHaveBeenCalledTimes(1);
  });

  it("compress rejects an invalid level and more than one source", async () => {
    const buffer = await photoPdf(100);
    const invalid: ReadonlyArray<PdfCompression> = JSON.parse(
      '[{"mode":"target","maxBytes":0},{"mode":"otra"},null]',
    );
    for (const level of invalid) {
      await expect(compress(buffer, level)).rejects.toMatchObject({
        code: EngineErrorCode.INVALID_INPUT,
      });
    }
    await expect(
      engine.editPdf(
        {
          documentId: "doc",
          sources: [{ buffer }, { buffer }],
          edit: { tool: "compress", level: { mode: "balanced" } },
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.INVALID_INPUT });
  });

  it("compress draws each photo on white at the size it asked for", async () => {
    const { shrinkToJpeg: real } =
      await vi.importActual<typeof RecodeNative>("../recode-native.js");
    const calls: string[] = [];
    const close = vi.fn();
    vi.stubGlobal("ImageData", class {});
    vi.stubGlobal("createImageBitmap", () => Promise.resolve({ close }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(width: number, height: number) {
          calls.push(`${width}x${height}`);
        }
        getContext() {
          return {
            fillRect: () => calls.push("fondo"),
            drawImage: () => calls.push("foto"),
          };
        }
        convertToBlob({ type, quality }: { type: string; quality: number }) {
          calls.push(`${type} ${quality}`);
          return Promise.resolve(new Blob([new Uint8Array([1, 2, 3])]));
        }
      },
    );

    const fromJpeg = await real({ jpeg: new Uint8Array([9]) }, 10, 20, 0.5);
    const rgba = new Uint8ClampedArray(4);
    await real({ rgba, width: 1, height: 1 }, 1, 1, 0.75);

    expect([...fromJpeg]).toEqual([1, 2, 3]);
    expect(calls.slice(0, 4)).toEqual(["10x20", "fondo", "foto", "image/jpeg 0.5"]);
    expect(close).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
