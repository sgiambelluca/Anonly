/**
 * El escaneo con capa invisible en el PDF Engine (ADR-245 §2-§3,
 * `core/PDF_Engine.md` §12, §13 casos 73 a 82, §14): la regla que reconoce la
 * página en el recorrido del operator list, lo que hace con ella según
 * `readHiddenLayer`, y la función pura `applyHiddenLayerOption`.
 *
 * Las páginas armadas de la medición (`roadmap/formatos/OCR_Al_Importar_2026-12-03.md`)
 * se rearman acá como operator lists sintéticos sobre una página de 600 × 1000
 * pt, así que las coberturas de 60 y 70 % son exactas en coma flotante.
 */

import {
  InvalidInputError,
  SPARSE_SCAN_MAX_CHARS,
  type Document,
  type EngineContext,
} from "@anonly/shared";
import { getDocument, OPS } from "pdfjs-dist";
import type * as PdfjsDist from "pdfjs-dist";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", async (importOriginal) => {
  const actual = await importOriginal<typeof PdfjsDist>();
  return { ...actual, getDocument: vi.fn() };
});

import { PdfEngine, applyHiddenLayerOption, fuseOcrRegion } from "../pdf.engine.js";
import type { PdfEngineOutput } from "../pdf.types.js";

import {
  createEngineContext,
  createMockPage,
  createMockPdfDocument,
  createValidInput,
  mockGetDocumentResult,
} from "./fixtures/test-helpers.js";

const PAGE = { width: 600, height: 1000 };
// El resto de la capa: con menos de SPARSE_SCAN_MAX_CHARS la página sería un
// escaneo con poco texto (ADR-270), que no depende de la opción.
const REST = "x".repeat(SPARSE_SCAN_MAX_CHARS);
const STAMP_ITEMS = [
  { str: "Hola", x: 50, y: 900, width: 40, height: 12 },
  { str: "mundo", x: 100, y: 900, width: 50, height: 12 },
];
// Texto nativo que getTextContent() devuelve si el test no pasa otro.
const TEXT_ITEMS = [...STAMP_ITEMS, { str: REST, x: 50, y: 880, width: 500, height: 12 }];

type Op = readonly [number, unknown];

function glyphsOf(text: string): ReadonlyArray<{ unicode: string; width: number }> {
  return [...text].map((unicode) => ({ unicode, width: 500 }));
}

/** El texto de TEXT_ITEMS escrito como lo escribe un productor: BT, Tf, Tm y Tj. */
function writtenText(text = "Hola mundo"): ReadonlyArray<Op> {
  return [
    [OPS.beginText, []],
    [OPS.setFont, ["f", 12]],
    [OPS.setTextMatrix, [1, 0, 0, 1, 50, 900]],
    [OPS.showText, [glyphsOf(text)]],
    [OPS.endText, []],
  ];
}

/** Una imagen de `width × height` pt con su esquina inferior izquierda en (x, y), en espacio PDF. */
function image(x: number, y: number, width: number, height: number): ReadonlyArray<Op> {
  return [
    [OPS.save, []],
    [OPS.transform, [width, 0, 0, height, x, y]],
    [OPS.paintImageXObject, ["img", 2480, 3508]],
    [OPS.restore, []],
  ];
}

const fullPage = (): ReadonlyArray<Op> => image(0, 0, PAGE.width, PAGE.height);
const withTr = (mode: number): Op => [OPS.setTextRenderingMode, [mode]];
const withAlpha = (key: "ca" | "CA", value: number): Op => [OPS.setGState, [[[key, value]]]];

function pageWith(ops: ReadonlyArray<Op>, items = TEXT_ITEMS): Record<string, unknown> {
  const page = createMockPage(0, items, [], PAGE);
  return {
    ...page,
    getOperatorList: vi.fn(() =>
      Promise.resolve({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1]) }),
    ),
  };
}

describe("PdfEngine — escaneo con capa invisible (ADR-245)", () => {
  let ctx: EngineContext;

  beforeEach(() => {
    vi.clearAllMocks();
    ctx = createEngineContext();
  });

  async function parse(
    ops: ReadonlyArray<Op>,
    readHiddenLayer: boolean,
    extra: Partial<ReturnType<typeof createValidInput>> = {},
    items = TEXT_ITEMS,
  ): Promise<PdfEngineOutput> {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument(1, () => pageWith(ops, items))),
    );
    const engine = new PdfEngine();
    await engine.init(ctx);
    return engine.process({ ...createValidInput("doc-hl"), readHiddenLayer, ...extra }, ctx);
  }

  const recognizedOff = (out: PdfEngineOutput): boolean =>
    out.document.pages[0]?.hiddenLayerInWords === true;

  it("a scan with an invisible layer goes to OCR with the layer aside (ADR-245)", async () => {
    const ops = [...fullPage(), withTr(3), ...writtenText()];

    const on = await parse(ops, true);
    const onPage = on.document.pages[0];
    expect(onPage?.requiresOCR).toBe(true);
    expect(onPage?.ocrCompleted).toBe(false);
    expect(onPage?.words).toEqual([]);
    expect(onPage?.text).toBe("");
    expect(onPage?.hiddenLayerInWords).toBeUndefined();
    expect(onPage?.hiddenLayer?.words.map((w) => w.text)).toEqual(["Hola", "mundo", REST]);
    expect(onPage?.hiddenLayer?.words.every((w) => w.source === "pdf" && w.pageIndex === 0)).toBe(
      true,
    );
    expect(onPage?.hiddenLayer?.text).toBe(`Hola mundo ${REST}`);
    expect(on.textlessPages).toEqual([0]);
    expect(on.sourceKind).toBe("scanned");
    expect(on.ocrRegions).toEqual([]);
    const parsedEvent = vi
      .mocked(ctx.bus.emit)
      .mock.calls.find((call) => String(call[1]) === "PAGE_PARSED");
    expect(parsedEvent?.[2]).toMatchObject({ wordCount: 0, requiresOCR: true });

    vi.clearAllMocks();
    const off = await parse(ops, false);
    const offPage = off.document.pages[0];
    expect(offPage?.requiresOCR).toBe(false);
    expect(offPage?.words.map((w) => w.text)).toEqual(["Hola", "mundo", REST]);
    expect(offPage?.text).toBe(`Hola mundo ${REST}`);
    expect(offPage?.hiddenLayerInWords).toBe(true);
    expect(offPage?.hiddenLayer).toBeUndefined();
    expect(off.textlessPages).toEqual([]);
    expect(off.sourceKind).toBe("text");
  });

  it("every way of writing the hidden layer is recognized (ADR-245)", async () => {
    const cases: ReadonlyArray<readonly [string, ReadonlyArray<Op>]> = [
      ["modo de dibujo 3 (invisible)", [...fullPage(), withTr(3), ...writtenText()]],
      ["modo de dibujo 7 (solo recorte)", [...fullPage(), withTr(7), ...writtenText()]],
      ["opacidad de relleno 0", [...fullPage(), withAlpha("ca", 0), ...writtenText()]],
      [
        "opacidad de trazo 0 con el modo 1",
        [...fullPage(), withTr(1), withAlpha("CA", 0), ...writtenText()],
      ],
      // El texto va antes que la imagen que lo tapa: la imagen (60 %) cubre
      // y=0..600 en la página presentada si se pone en la mitad de arriba.
      [
        "texto dibujado antes de la imagen que tapa su origen",
        [...writtenText(), ...image(0, 400, 600, 600)],
      ],
    ];

    // Caso 74: las cuatro formas de escribirla y el texto tapado por la imagen.
    for (const [name, ops] of cases) {
      const on = await parse(ops, true);
      expect(on.document.pages[0]?.hiddenLayer, name).toBeDefined();
      expect(on.textlessPages, name).toEqual([0]);
      vi.clearAllMocks();
      expect(recognizedOff(await parse(ops, false)), name).toBe(true);
      vi.clearAllMocks();
    }
    // Caso 75: la imagen al 60, 70 y 79 %, y la capa en media página (el texto
    // de TEXT_ITEMS está solo en el borde de arriba).
    for (const coverage of [0.6, 0.7, 0.79]) {
      const ops = [...image(0, 0, PAGE.width, PAGE.height * coverage), withTr(3), ...writtenText()];
      expect(recognizedOff(await parse(ops, false)), String(coverage)).toBe(true);
      vi.clearAllMocks();
    }
    const halfPage = [...fullPage(), withTr(3), ...writtenText("Hola")];
    expect(recognizedOff(await parse(halfPage, false))).toBe(true);
    vi.clearAllMocks();
    // Al 59 % no.
    const tooSmall = [...image(0, 0, PAGE.width, PAGE.height * 0.59), withTr(3), ...writtenText()];
    expect(recognizedOff(await parse(tooSmall, false))).toBe(false);
  });

  it("a graphics state restored by restore does not mark the text that follows (ADR-245)", async () => {
    const ops = [
      ...fullPage(),
      [OPS.save, []] as const,
      withTr(3),
      [OPS.restore, []] as const,
      ...writtenText(),
    ];
    const out = await parse(ops, false);
    expect(out.document.pages[0]?.hiddenLayerInWords).toBeUndefined();
  });

  it("the writing mode of a form XObject does not leave it (ADR-245)", async () => {
    const ops = [
      ...fullPage(),
      [
        OPS.paintFormXObjectBegin,
        [
          [1, 0, 0, 1, 0, 0],
          [0, 0, 600, 1000],
        ],
      ] as const,
      withTr(3),
      [OPS.paintFormXObjectEnd, []] as const,
      ...writtenText(),
    ];
    const out = await parse(ops, false);
    expect(out.document.pages[0]?.hiddenLayerInWords).toBeUndefined();
  });

  it("visible text over a full-page image is not recognized (ADR-245)", async () => {
    const visibleOverBackground = [...fullPage(), ...writtenText()];
    const whiteOverPhoto = [...image(0, 0, 600, 700), withAlpha("ca", 1), ...writtenText()];
    const typedStampOnScan = [...fullPage(), withAlpha("ca", 1), ...writtenText("Sello")];
    const photoWithVisibleText = [...image(0, 0, 600, 850), ...writtenText()];

    for (const ops of [
      visibleOverBackground,
      whiteOverPhoto,
      typedStampOnScan,
      photoWithVisibleText,
    ]) {
      const out = await parse(ops, true);
      const page = out.document.pages[0];
      expect(page?.hiddenLayer).toBeUndefined();
      expect(page?.hiddenLayerInWords).toBeUndefined();
      expect(page?.requiresOCR).toBe(false);
      expect(out.textlessPages).toEqual([]);
      vi.clearAllMocks();
    }
  });

  it("a hidden word over an image in a native page is recognized (ADR-245)", async () => {
    // Una página nativa con una imagen grande y una palabra que no se ve: hay
    // texto escondido sobre una imagen, y está bien que cuente.
    const ops = [
      ...fullPage(),
      ...writtenText("Hola"),
      withTr(3),
      [OPS.beginText, []] as const,
      [OPS.setTextMatrix, [1, 0, 0, 1, 100, 900]] as const,
      [OPS.showText, [glyphsOf("mundo")]] as const,
    ];
    const out = await parse(ops, true);
    expect(out.document.pages[0]?.hiddenLayer).toBeDefined();
    expect(out.textlessPages).toEqual([0]);
  });

  it("a hidden space or text under a small image does not count (ADR-245)", async () => {
    await (async () => {
      const ops = [
        ...image(0, 0, PAGE.width, PAGE.height * 0.8),
        withTr(3),
        [OPS.beginText, []] as const,
        [OPS.setTextMatrix, [1, 0, 0, 1, 50, 900]] as const,
        [OPS.showText, [[{ unicode: " ", width: 250 }]]] as const,
      ];
      const out = await parse(ops, true);
      expect(out.document.pages[0]?.hiddenLayer).toBeUndefined();
      expect(out.document.pages[0]?.hiddenLayerInWords).toBeUndefined();
    })();

    await (async () => {
      // Una imagen grande, antes del texto: no lo tapa. Después del texto, otra
      // al 40 % que sí tapa su origen: es menor que HIDDEN_LAYER_COVERING_IMAGE_COVERAGE.
      const ops = [...image(0, 0, 600, 700), ...writtenText(), ...image(0, 600, 600, 400)];
      const out = await parse(ops, true);
      expect(out.document.pages[0]?.hiddenLayer).toBeUndefined();
      expect(out.document.pages[0]?.hiddenLayerInWords).toBeUndefined();
    })();

    await (async () => {
      const ops = [...writtenText(), ...image(0, 0, 600, 600)];
      const out = await parse(ops, true);
      expect(out.document.pages[0]?.hiddenLayerInWords).toBeUndefined();
    })();

    await (async () => {
      const ops = [...fullPage(), withTr(3), ...writtenText()];
      const out = await parse(ops, true, {
        sourceFormat: "docx",
        pageIndexOffset: 2,
        pageOrigin: "unseen-text",
      });
      const page = out.document.pages[0];
      expect(page?.origin).toBe("unseen-text");
      expect(page?.hiddenLayer).toBeUndefined();
      expect(page?.hiddenLayerInWords).toBeUndefined();
    })();
  });

  it("a recognized page with the option on has no OCR region (ADR-245)", async () => {
    // Poco texto sobre una imagen a página completa: las compuertas de ADR-065
    // darían una región de OCR con la opción apagada.
    const ops = [...fullPage(), withTr(3), ...writtenText("Hola")];

    const off = await parse(ops, false);
    expect(off.ocrRegions).toHaveLength(1);
    expect(off.document.pages[0]?.hiddenLayerInWords).toBe(true);

    vi.clearAllMocks();
    const on = await parse(ops, true);
    expect(on.ocrRegions).toEqual([]);
    expect(on.textlessPages).toEqual([0]);
    for (const region of on.ocrRegions) expect(on.textlessPages).not.toContain(region.pageIndex);
  });

  it("applyHiddenLayerOption moves the layer both ways (ADR-245)", async () => {
    const ops = [...fullPage(), withTr(3), ...writtenText()];

    await (async () => {
      const off = (await parse(ops, false)).document;
      const on = applyHiddenLayerOption(off, 0, true);
      const onPage = on.pages[0];
      expect(onPage?.requiresOCR).toBe(true);
      expect(onPage?.words).toEqual([]);
      expect(onPage?.hiddenLayer?.text).toBe(`Hola mundo ${REST}`);
      expect(onPage?.hiddenLayerInWords).toBeUndefined();
      expect(onPage?.dpi).toBeUndefined();

      const back = applyHiddenLayerOption(on, 0, false);
      expect(back.pages[0]).toEqual(off.pages[0]);
      // y el parseo con la opción prendida da lo mismo que pasar la apagada.
      vi.clearAllMocks();
      expect((await parse(ops, true)).document.pages[0]).toEqual(onPage);
    })();

    await (async () => {
      const off = (await parse(ops, false)).document;
      const on = applyHiddenLayerOption(off, 0, true);
      const ocrPage = {
        ...(on.pages[0] as NonNullable<Document["pages"][number]>),
        words: [
          {
            text: "ocr",
            bbox: { x: 0, y: 0, width: 1, height: 1 },
            pageIndex: 0,
            confidence: 90,
            source: "ocr" as const,
          },
        ],
        text: "ocr",
        ocrCompleted: true,
        dpi: 300,
        ocrDpiCap: 200,
      };
      const fused: Document = { ...on, pages: [ocrPage] };
      const back = applyHiddenLayerOption(fused, 0, false);
      expect(back.pages[0]?.words.map((w) => w.text)).toEqual(["Hola", "mundo", REST]);
      expect(back.pages[0]?.ocrCompleted).toBe(false);
      expect(back.pages[0]?.dpi).toBeUndefined();
      expect(back.pages[0]?.ocrDpiCap).toBeUndefined();
      expect(back.pages[0]?.hiddenLayerInWords).toBe(true);
      expect(back.pages[0]?.hiddenLayer).toBeUndefined();
    })();

    await (async () => {
      const off = (await parse(ops, false)).document;
      expect(applyHiddenLayerOption(off, 0, false)).toBe(off);
      const on = applyHiddenLayerOption(off, 0, true);
      expect(applyHiddenLayerOption(on, 0, true)).toBe(on);
    })();

    await (async () => {
      const plain = (await parse([...fullPage(), ...writtenText()], false)).document;
      expect(() => applyHiddenLayerOption(plain, 0, true)).toThrow(InvalidInputError);
      expect(() => applyHiddenLayerOption(plain, 0, false)).toThrow(InvalidInputError);
      expect(() => applyHiddenLayerOption(plain, 3, true)).toThrow(InvalidInputError);
      expect(() => applyHiddenLayerOption(plain, -1, false)).toThrow(InvalidInputError);
    })();
  });

  it("a scan with only a stamp on top goes to OCR with the stamp aside (ADR-270)", async () => {
    // Casos 88 y 89: el sello a la vista o invisible, con la opción en cualquier posición.
    for (const written of [writtenText(), [withTr(3), ...writtenText()]]) {
      for (const readHiddenLayer of [false, true]) {
        const out = await parse([...fullPage(), ...written], readHiddenLayer, {}, STAMP_ITEMS);
        const page = out.document.pages[0];
        expect(page?.requiresOCR).toBe(true);
        expect(page?.words).toEqual([]);
        expect(page?.text).toBe("");
        expect(page?.hiddenLayer).toMatchObject({ text: "Hola mundo", sparse: true });
        expect(page?.hiddenLayerInWords).toBeUndefined();
        expect(out.textlessPages).toEqual([0]);
        expect(out.ocrRegions).toEqual([]);
        expect(out.sourceKind).toBe("scanned");
        vi.clearAllMocks();
      }
    }
  });

  it("a page with enough text, a small image or a Word source is not a sparse scan (ADR-270)", async () => {
    const chars = (count: number): typeof TEXT_ITEMS => [
      { str: "x".repeat(count), x: 50, y: 900, width: 500, height: 12 },
    ];
    const ops = [...fullPage(), ...writtenText()];
    const sparse = async (
      pageOps: ReadonlyArray<Op>,
      items: typeof TEXT_ITEMS,
      extra: Partial<ReturnType<typeof createValidInput>> = {},
    ): Promise<boolean> => {
      vi.clearAllMocks();
      const out = await parse(pageOps, false, extra, items);
      return out.document.pages[0]?.hiddenLayer?.sparse === true;
    };

    expect(await sparse(ops, chars(SPARSE_SCAN_MAX_CHARS - 1))).toBe(true);
    expect(await sparse(ops, chars(SPARSE_SCAN_MAX_CHARS))).toBe(false);
    expect(await sparse([...image(0, 0, 600, 600), ...writtenText()], STAMP_ITEMS)).toBe(true);
    expect(await sparse([...image(0, 0, 600, 590), ...writtenText()], STAMP_ITEMS)).toBe(false);
    expect(await sparse(writtenText(), STAMP_ITEMS)).toBe(false);
    expect(await sparse(ops, STAMP_ITEMS, { sourceFormat: "docx" })).toBe(false);
  });

  it("the photo of a sparse scan inside a Word is read as a region (ADR-270)", async () => {
    // Caso 92: un sello en el medio de la hoja. La foto va entera igual.
    const mark = [{ str: "COPIA", x: 270, y: 420, width: 60, height: 14 }];
    const out = await parse(
      [...fullPage(), ...writtenText("COPIA")],
      false,
      { sourceFormat: "docx" },
      mark,
    );
    const page = out.document.pages[0]!;
    expect(page.requiresOCR).toBe(false);
    expect(page.words.map(({ text }) => text)).toEqual(["COPIA"]);
    expect(out.ocrRegions).toEqual([
      { pageIndex: 0, bbox: { x: 0, y: 0, width: page.width, height: page.height } },
    ]);

    // El OCR vuelve a leer la marca: no se repite. La misma palabra en otro lado, sí entra.
    const native = page.words[0]!;
    const read = (text: string, y: number) => ({
      ...native,
      text,
      bbox: { x: native.bbox.x, y, width: 40, height: 12 },
      source: "ocr" as const,
    });
    const region = out.ocrRegions[0]!.bbox;
    const fused = fuseOcrRegion(out.document, 0, region, [
      read("COPIA", native.bbox.y + 1),
      read("COPIA", native.bbox.y + native.bbox.height + 5),
      read("Juan", native.bbox.y + 1),
    ]);
    expect(fused.pages[0]?.words.map(({ text }) => text).sort()).toEqual([
      "COPIA",
      "COPIA",
      "Juan",
    ]);
  });

  it("a word under a diagonal mark with the same text is kept (ADR-270)", async () => {
    // La caja de una marca en diagonal es enorme: contiene el «Perez» de la foto.
    const mark = [{ str: "Perez", x: 100, y: 200, width: 400, height: 600 }];
    const out = await parse(
      [...fullPage(), ...writtenText("Perez")],
      false,
      { sourceFormat: "docx" },
      mark,
    );
    const native = out.document.pages[0]!.words[0]!;
    const region = out.ocrRegions[0]!.bbox;
    const fused = fuseOcrRegion(out.document, 0, region, [
      {
        ...native,
        bbox: { x: native.bbox.x + 100, y: native.bbox.y + 100, width: 40, height: 12 },
        source: "ocr" as const,
      },
    ]);
    expect(fused.pages[0]?.words.map(({ text }) => text)).toEqual(["Perez", "Perez"]);
  });

  it("applyHiddenLayerOption leaves a sparse scan as it is (ADR-270)", async () => {
    const { document } = await parse([...fullPage(), ...writtenText()], true, {}, STAMP_ITEMS);
    expect(applyHiddenLayerOption(document, 0, false)).toBe(document);
    expect(applyHiddenLayerOption(document, 0, true)).toBe(document);
  });
});
