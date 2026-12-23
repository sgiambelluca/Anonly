/**
 * Contrato del Convert Engine (`core/Convert_Engine.md` §14): una página por
 * imagen y por página de TIFF, `CONVERSION_PAGE_FINISHED`, la condición de
 * ADR-163 y el decoder del resultado (ADR-055).
 *
 * `decode-native.ts` está mockeado (§14); `@cantoo/pdf-lib` y `utif2` corren de verdad.
 */

import { readZip } from "@anonly/ooxml";
import {
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  type EngineContext,
  type EngineError,
} from "@anonly/shared";
import { PDFDocument } from "@cantoo/pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { LayoutTarget } from "../convert.types.js";
import {
  decodeConvertOutput,
  decodeInspectPdfOutput,
  decodeLayoutToFileOutput,
} from "../decode-output.js";
import type { OfficeHostConversion } from "../office-host-port.js";
import { createNativeRecoder } from "../recode-native.js";

import { blankPdf, buildWord, installRecoder, wordsFor } from "./fixtures/docx-fixture.js";
import {
  buildAvif,
  buildBmp,
  buildGif,
  buildJpeg,
  buildPng,
  buildTiff,
  buildWebp,
  solidPixels,
} from "./fixtures/image-fixtures.js";
import { tableLayoutPage } from "./fixtures/layout-page.js";
import {
  ENCRYPTED_FIXTURES,
  OFFICE_PASSWORD,
  encryptedFixture,
  pdfWithExtras,
  zipEntryNames,
} from "./fixtures/office-fixtures.js";
import { hostMock, installFakeHost } from "./fixtures/office-test-helpers.js";
import { PDF_OWNER_PASSWORD, buildPdf } from "./fixtures/pdf-tool-fixtures.js";
import { createConvertContext, decoded, inspectPdf, nativeMock } from "./fixtures/test-helpers.js";

vi.mock("../decode-native.js", () => ({
  decodeNative: vi.fn(),
  probeNative: vi.fn(),
  thumbnailNative: vi.fn(),
}));
vi.mock("../recode-native.js", () => ({ createNativeRecoder: vi.fn() }));
vi.mock("../office-host-port.js", () => ({ createOfficeHost: vi.fn() }));

async function createEngine(ctx: EngineContext): Promise<ConvertEngine> {
  const engine = new ConvertEngine();
  await engine.init(ctx);
  return engine;
}

describe("ConvertEngine — contrato (ADR-239)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nativeMock.decodeNative.mockImplementation((_buffer, _format) =>
      Promise.resolve(decoded(12, 8)),
    );
    nativeMock.probeNative.mockResolvedValue({ width: 12, height: 8 });
  });

  it("returns one page per image and per TIFF page", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);

    const single = await engine.convertImage(
      { documentId: "doc-1", buffer: buildPng({ width: 12, height: 8 }), sourceFormat: "png" },
      ctx,
    );
    expect(single.pageCount).toBe(1);
    expect((await PDFDocument.load(single.pdf)).getPageCount()).toBe(1);

    const formats = [
      ["jpeg", buildJpeg({ width: 12, height: 8 })],
      ["gif", buildGif({ width: 12, height: 8 })],
      ["webp", buildWebp({ kind: "VP8L", width: 12, height: 8 })],
      ["bmp", buildBmp({ width: 12, height: 8 })],
      ["avif", buildAvif({ primary: { width: 12, height: 8 } })],
    ] as const;
    for (const [sourceFormat, buffer] of formats) {
      const out = await engine.convertImage({ documentId: "doc-f", buffer, sourceFormat }, ctx);
      expect(out.pageCount).toBe(1);
      expect((await PDFDocument.load(out.pdf)).getPageCount()).toBe(1);
    }

    const tiff = buildTiff(
      [1, 2, 3].map((n) => ({
        width: 4,
        height: 3,
        samples: 1 as const,
        pixels: solidPixels(4, 3, [n * 40]),
      })),
    );
    const multi = await engine.convertImage(
      { documentId: "doc-2", buffer: tiff, sourceFormat: "tiff" },
      ctx,
    );
    expect(multi.pageCount).toBe(3);
    expect((await PDFDocument.load(multi.pdf)).getPageCount()).toBe(3);
  });

  it("emits CONVERSION_PAGE_FINISHED once per page in order", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const tiff = buildTiff(
      [0, 1, 2].map(() => ({
        width: 4,
        height: 3,
        samples: 1 as const,
        pixels: solidPixels(4, 3, [90]),
      })),
    );

    await engine.convertImage({ documentId: "doc-3", buffer: tiff, sourceFormat: "tiff" }, ctx);

    const emits = vi.mocked(ctx.bus.emit).mock.calls;
    expect(emits).toEqual([
      [
        EventChannel.Convert,
        EngineEvents.CONVERSION_PAGE_FINISHED,
        { documentId: "doc-3", pageIndex: 0, pageCount: 3 },
      ],
      [
        EventChannel.Convert,
        EngineEvents.CONVERSION_PAGE_FINISHED,
        { documentId: "doc-3", pageIndex: 1, pageCount: 3 },
      ],
      [
        EventChannel.Convert,
        EngineEvents.CONVERSION_PAGE_FINISHED,
        { documentId: "doc-3", pageIndex: 2, pageCount: 3 },
      ],
    ]);
  });

  it("each page is a single native-size image covering the page", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    nativeMock.decodeNative.mockResolvedValue(decoded(30, 20));

    // PNG a 300 dpi: 30 × 20 px = 7,2 × 4,8 pt, fuera de lo que se ve a ojo y exacto para comparar.
    const out = await engine.convertImage(
      {
        documentId: "doc-4",
        buffer: buildPng({ width: 30, height: 20, dpi: 300 }),
        sourceFormat: "png",
      },
      ctx,
    );

    const [page] = await inspectPdf(out.pdf);
    expect(page).toBeDefined();
    if (page === undefined) return;
    // Un único XObject de imagen, con sus píxeles nativos…
    expect(page.xObjectCount).toBe(1);
    expect(page.images).toHaveLength(1);
    expect(page.images[0]).toMatchObject({ width: 30, height: 20 });
    // …dibujado con `[W 0 0 H 0 0]` y ninguna otra operación de pintura (ADR-163).
    expect(page.operators).toHaveLength(4);
    expect(page.operators[0]).toBe("q");
    expect(page.operators[3]).toBe("Q");
    expect(page.operators[2]).toMatch(/^\/\S+ Do$/);
    const matrix = page.operators[1]?.match(/^(\S+) 0 0 (\S+) 0 0 cm$/);
    expect(matrix).not.toBeNull();
    expect(Number(matrix?.[1])).toBeCloseTo(page.width, 3);
    expect(Number(matrix?.[2])).toBeCloseTo(page.height, 3);
    expect(page.width).toBeCloseTo((30 * 72) / 300, 3);
    expect(page.height).toBeCloseTo((20 * 72) / 300, 3);
  });

  it("decodeConvertOutput returns a valid output as is", () => {
    const pdf = new ArrayBuffer(16);
    const output = decodeConvertOutput({ pdf, pageCount: 2 });
    expect(output.pdf).toBe(pdf);
    expect(output.pageCount).toBe(2);
  });
});

/** La derivación de la clave son 50.000 a 100.000 vueltas de `crypto.subtle.digest`: en Node tarda ~2 s por archivo. */
const KDF_TIMEOUT_MS = 60_000;

describe("ConvertEngine — Office (ADR-240 y ADR-242)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it(
    "decryptOffice opens Agile and Standard with the right password",
    async () => {
      const ctx = createConvertContext();
      const engine = await createEngine(ctx);

      for (const fixture of ENCRYPTED_FIXTURES) {
        const output = await engine.decryptOffice(
          {
            documentId: "doc-1",
            buffer: encryptedFixture(fixture.name),
            password: OFFICE_PASSWORD,
          },
          ctx,
        );

        // Un paquete OOXML en claro: un ZIP con su `[Content_Types].xml` y el cuerpo del Word.
        const bytes = new Uint8Array(output.package);
        expect(Array.from(bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
        const names = zipEntryNames(bytes);
        expect(names).toContain("[Content_Types].xml");
        expect(names).toContain("word/document.xml");
      }
      // El descifrado no carga el conversor.
      expect(hostMock.create).not.toHaveBeenCalled();
    },
    KDF_TIMEOUT_MS,
  );

  it("decryptOffice without a password emits OFFICE_PASSWORD_REQUIRED with incorrect false", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);

    const failure = await engine
      .decryptOffice({ documentId: "doc-1", buffer: encryptedFixture("MSO2013") }, ctx)
      .then(
        () => undefined,
        (err: unknown) => err as EngineError,
      );

    expect(failure?.code).toBe(EngineErrorCode.OFFICE_PASSWORD_REQUIRED);
    expect(failure?.engineId).toBe("convert");
    expect(failure?.retryable).toBe(false);
    expect(failure?.details).toEqual({ incorrect: false });
    expect(ctx.bus.emit).toHaveBeenCalledWith(
      EventChannel.Convert,
      EngineEvents.OFFICE_PASSWORD_REQUIRED,
      { documentId: "doc-1", incorrect: false },
    );
  });

  it("convertOffice returns the cleaned intermediate PDF and its page count", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const rendered = await pdfWithExtras();
    const host = installFakeHost((conversion: OfficeHostConversion) => {
      expect(conversion.kind).toBe("calc");
      expect(conversion.extension).toBe("xlsx");
      return Promise.resolve(rendered.slice().buffer);
    });

    const output = await engine.convertOffice(
      { documentId: "doc-1", buffer: new Uint8Array([1, 2, 3]).buffer, sourceFormat: "xlsx" },
      ctx,
    );

    expect(output.pageCount).toBe(2);
    const reread = await PDFDocument.load(output.pdf);
    expect(reread.getPageCount()).toBe(2);
    // El conversor se cierra al terminar (§6.4).
    expect(host.terminate).toHaveBeenCalledTimes(1);
  });
});

describe("ConvertEngine — el Word limpio (ADR-243)", () => {
  it("convertOffice converts the clean package, not the original", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const original = await buildWord();
    const sent: OfficeHostConversion[] = [];
    installFakeHost((conversion) => {
      sent.push(conversion);
      return blankPdf(1);
    });

    const out = await engine.convertOffice(
      { documentId: "d", buffer: original.slice(0), sourceFormat: "docx" },
      ctx,
    );

    const names = (await readZip(sent[0]?.bytes ?? new ArrayBuffer(0))).map((e) => e.name);
    expect(names).not.toContain("docProps/core.xml");
    expect(names).toContain("word/document.xml");
    const document = (await readZip(sent[0]?.bytes ?? new ArrayBuffer(0))).find(
      (e) => e.name === "word/document.xml",
    );
    expect(new TextDecoder().decode(document?.data)).not.toContain("borradoSecreto");
    // Lo que sale es el mismo paquete que convirtió LibreOffice, no el original.
    expect((await readZip(out.cleanPackage ?? new ArrayBuffer(0))).map((e) => e.name)).toEqual(
      names,
    );
  });

  it("convertOffice returns cleanPackage and docxTextLength only for a Word", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    installFakeHost(() => blankPdf(1));
    const word = await engine.convertOffice(
      { documentId: "d", buffer: await buildWord(), sourceFormat: "docx" },
      ctx,
    );
    expect(word.cleanPackage?.byteLength).toBeGreaterThan(0);
    expect(word.docxTextLength).toBe("Hola mundo desde el documento de prueba".length);
    for (const sourceFormat of ["xlsx", "pptx"] as const) {
      installFakeHost(() => blankPdf(1));
      const other = await engine.convertOffice(
        { documentId: "d", buffer: new Uint8Array([1]).buffer, sourceFormat },
        ctx,
      );
      expect(other.cleanPackage).toBeUndefined();
      expect(other.docxTextLength).toBeUndefined();
      expect(other.docxFigureText).toBeUndefined();
    }
  });

  it("convertOffice passes figureText from cleanDocx as docxFigureText", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    installFakeHost(() => blankPdf(1));
    const watermark = await buildWord({
      body: '<w:p><w:r><w:pict><v:shape><v:textpath string="CONFIDENCIAL"/></v:shape></w:pict></w:r></w:p>',
    });
    expect(
      (
        await engine.convertOffice(
          { documentId: "d", buffer: watermark, sourceFormat: "docx" },
          ctx,
        )
      ).docxFigureText,
    ).toBe(true);
    installFakeHost(() => blankPdf(1));
    expect(
      (
        await engine.convertOffice(
          { documentId: "d", buffer: await buildWord(), sourceFormat: "docx" },
          ctx,
        )
      ).docxFigureText,
    ).toBe(false);
  });

  async function converted(ctx: EngineContext, engine: ConvertEngine, body?: string) {
    installRecoder();
    installFakeHost(() => blankPdf(1));
    const spec = body === undefined ? {} : { body };
    return engine.convertOffice(
      { documentId: "d", buffer: await buildWord(spec), sourceFormat: "docx" },
      ctx,
    );
  }

  it("alignDocx returns the alignment and no extra PDF when everything is drawn", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const word = await converted(ctx, engine);
    hostMock.create.mockClear();

    const out = await engine.alignDocx(
      {
        documentId: "d",
        cleanPackage: (word.cleanPackage as ArrayBuffer).slice(0),
        intermediatePdf: await blankPdf(1),
        pages: [wordsFor("Hola mundo desde el documento de prueba")],
        drawnImages: [],
      },
      ctx,
    );

    expect(out.extraPageCount).toBe(0);
    expect(out.extraPdf).toBeUndefined();
    expect(out.mergedPdf).toBeUndefined();
    expect(out.alignment.byteLength).toBeGreaterThan(0);
    // Sin páginas extra, el conversor cerrado no se abre.
    expect(hostMock.create).not.toHaveBeenCalled();
  });

  it("alignDocx appends the unseen-text pages after the intermediate ones", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const word = await converted(
      ctx,
      engine,
      "<w:p><w:r><w:t>Cuerpo visible del documento</w:t></w:r></w:p><w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Cuadro invisible</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>",
    );
    const sent: OfficeHostConversion[] = [];
    installFakeHost((conversion) => {
      sent.push(conversion);
      return blankPdf(1);
    });
    const intermediate = await blankPdf(2);

    const out = await engine.alignDocx(
      {
        documentId: "d",
        cleanPackage: (word.cleanPackage as ArrayBuffer).slice(0),
        intermediatePdf: intermediate.slice(0),
        pages: [wordsFor("Cuerpo visible del documento"), []],
        drawnImages: [],
      },
      ctx,
    );

    expect(out.extraPageCount).toBe(1);
    expect((await PDFDocument.load(out.extraPdf ?? new ArrayBuffer(0))).getPageCount()).toBe(1);
    expect((await PDFDocument.load(out.mergedPdf ?? new ArrayBuffer(0))).getPageCount()).toBe(3);
    // El documento chico que se convirtió tiene el texto del cuadro y su etiqueta.
    const small = (await readZip(sent[0]?.bytes ?? new ArrayBuffer(0))).find(
      (e) => e.name === "word/document.xml",
    );
    expect(new TextDecoder().decode(small?.data)).toContain("Cuadro de texto: ");
    expect(new TextDecoder().decode(small?.data)).toContain("Cuadro invisible");
  });
});

describe("ConvertEngine — contrato de «Convertir archivos» (ADR-257)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const OPTIONS = {
    wordComments: true,
    wordTrackedChanges: true,
    excelFit: "none" as const,
    powerPointNotes: false,
  };

  it("officeToPdf sends the original package without cleaning it", async () => {
    // Si `cleanDocx` corriera, pediría el recodificador y sacaría `docProps/core.xml`.
    installRecoder();
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const original = await buildWord();
    const sent: OfficeHostConversion[] = [];
    const host = installFakeHost((conversion) => {
      sent.push(conversion);
      return blankPdf(2);
    });

    const out = await engine.officeToPdf(
      { documentId: "f", buffer: original.slice(0), sourceFormat: "docx", options: OPTIONS },
      ctx,
    );

    expect(new Uint8Array(sent[0]?.bytes ?? new ArrayBuffer(0))).toEqual(new Uint8Array(original));
    expect(sent[0]?.faithful).toEqual(OPTIONS);
    expect(createNativeRecoder).not.toHaveBeenCalled();
    expect(out.pageCount).toBe(2);
    expect(out).not.toHaveProperty("cleanPackage");
    expect(host.terminate).not.toHaveBeenCalled();
    await engine.dispose();
    expect(host.terminate).toHaveBeenCalledTimes(1);
  });

  it("inspectPdf returns the page count and detects a signature and encryption", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const inspect = async (buffer: ArrayBuffer, password?: string) =>
      decodeInspectPdfOutput(
        await engine.inspectPdf(
          { tool: "inspect", documentId: "f", buffer, ...(password ? { password } : {}) },
          ctx,
        ),
      );

    const plain = await buildPdf({ pages: [{ size: [200, 300] }, { size: [300, 200] }] });
    expect(await inspect(plain)).toEqual({
      pageCount: 2,
      signed: false,
      encrypted: false,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    expect(await inspect(await buildPdf({ signature: true }))).toEqual({
      pageCount: 1,
      signed: true,
      encrypted: false,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    const restricted = await buildPdf({ encrypt: { userPassword: "", modifying: false } });
    expect(await inspect(restricted, PDF_OWNER_PASSWORD)).toEqual({
      pageCount: 1,
      signed: false,
      encrypted: true,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    // Cifrado que no restringe la edición: se abre sin contraseña.
    const open = await buildPdf({ encrypt: { userPassword: "", modifying: true } });
    expect(await inspect(open)).toEqual({
      pageCount: 1,
      signed: false,
      encrypted: true,
      textlessPages: 0,
      hiddenTextPages: 0,
    });
  });

  it("mergePdfs keeps the order, size and rotation of every page", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const first = await buildPdf({ pages: [{ size: [200, 300], rotation: 90 }] });
    const second = await buildPdf({
      pages: [{ size: [400, 100] }, { size: [120, 130], rotation: 270 }],
    });

    const out = await engine.mergePdfs(
      { tool: "merge", documentId: "a", sources: [{ buffer: first }, { buffer: second }] },
      ctx,
    );

    expect(out.pageCount).toBe(3);
    const pages = (await PDFDocument.load(out.pdf)).getPages();
    expect(
      pages.map((p) => [p.getSize().width, p.getSize().height, p.getRotation().angle]),
    ).toEqual([
      [200, 300, 90],
      [400, 100, 0],
      [120, 130, 270],
    ]);
  });

  it("layoutToFile writes each format without opening LibreOffice", async () => {
    const ctx = createConvertContext();
    const engine = await createEngine(ctx);
    const write = async (target: LayoutTarget) => {
      const out = await engine.layoutToFile(
        { documentId: "f", pages: [tableLayoutPage()], target },
        ctx,
      );
      return new Uint8Array(decodeLayoutToFileOutput(out).bytes);
    };

    for (const target of [{ format: "docx" }, { format: "xlsx", sheets: "single" }] as const) {
      expect([...(await write(target)).subarray(0, 2)]).toEqual([0x50, 0x4b]); // un ZIP
    }
    const md = await write({ format: "md" });
    expect(md[0]).not.toBe(0xef);
    expect(new TextDecoder().decode(md)).toContain("| Nombre | Monto |");
    const txt = await write({ format: "txt" });
    expect([...txt.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(txt)).toContain("Nombre");
    expect(hostMock.create).not.toHaveBeenCalled();
    expect(() => decodeLayoutToFileOutput({ bytes: new ArrayBuffer(0) })).toThrow(
      InvalidInputError,
    );
    await expect(
      engine.layoutToFile({ documentId: "f", pages: [], target: { format: "odt" as "md" } }, ctx),
    ).rejects.toThrow(InvalidInputError);
  });
});
