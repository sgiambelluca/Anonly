/**
 * Tests directos del kernel (`../worker/kernel.js`, ADR-053) — la parte del
 * checklist §14 que "hoy nadie assertea" (ADR-053 §7): que `getDocument()`
 * recibe las CINCO opciones exactas de la regla transversal de
 * `05_Worker_Architecture.md` §7, con las DOS factories propias inyectadas
 * (no las `DOM*` de pdf.js), y que esas factories arman la URL correcta sin
 * tocar `document` — este archivo corre en `environment: "node"`
 * (`vitest.config.ts`), donde `document` no existe: si alguna de las dos
 * clases lo referenciara, el test de fetch explotaría solo con un
 * `ReferenceError`, no con un assert manual.
 *
 * `fetch` se stubea con `vi.stubGlobal` (mismo mecanismo que `self` en
 * `worker-entry.test.ts`) y respuestas construidas con el `Response` nativo
 * de Node (disponible desde Node 18): evita cualquier cast de frontera —
 * `Response` no es una de las librerías externas mockeadas de
 * Code_Standards.md §10 (pdfjs-dist/tesseract.js/@huggingface/transformers),
 * así que no aplica esa excepción, y no hace falta ninguna.
 */
import type { LoadDocumentPayload, RenderPagePayload } from "@anonly/shared";
import {
  CancelledError,
  EngineErrorCode,
  REPLACEMENT_FONT_HEIGHT_RATIO,
  ReplacementMode,
} from "@anonly/shared";
import { getDocument } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn() }));

import { RenderPageFailedError } from "../render.errors.js";
import {
  fitReplacementFont,
  fitReplacementFontSized,
  kernelLoadDocument,
  kernelRenderLegendPage,
  kernelRasterizePage,
  kernelRenderPage,
  RenderKernelCanvasFactory,
  RenderKernelCMapReaderFactory,
  RenderKernelStandardFontDataFactory,
  toPageFailure,
  type KernelRenderLegendOptions,
  type KernelRenderOptions,
} from "../worker/kernel.js";

import {
  capturedGetDocumentOptions,
  createMockPage,
  createMockPdfDocument,
  createValidBuffer,
  getConvertToBlobCalls,
  getCreatedCanvases,
  getGetContextCalls,
  installOffscreenCanvasStub,
  removeOffscreenCanvasStub,
  makeMarkerLegendRow,
  makeReplacement,
  makeLineRepaintScenario,
  measureStubTextWidth,
  mockGetDocumentResult,
  resetConvertToBlobCalls,
  resetCreatedCanvases,
  resetGetContextCalls,
} from "./fixtures/test-helpers.js";

describe("kernelLoadDocument — opciones de pdf.js dentro del Worker (ADR-053)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("pasa las opciones de la regla transversal con el valor exacto", async () => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 2 })),
    );
    const buffer = createValidBuffer();
    const payload: LoadDocumentPayload = { documentId: "doc-1", buffer };

    await kernelLoadDocument(payload);

    expect(getDocument).toHaveBeenCalledTimes(1);
    const options = capturedGetDocumentOptions(vi.mocked(getDocument).mock.calls[0]?.[0]);
    expect(options.data).toBe(buffer);
    expect(options.disableFontFace).toBe(true);
    expect(options.useSystemFonts).toBe(false);
    expect(options.useWorkerFetch).toBe(false);
    expect(options.cMapUrl).toBe("/pdfjs/cmaps/");
    expect(options.cMapPacked).toBe(true);
    expect(options.standardFontDataUrl).toBe("/pdfjs/standard_fonts/");
  });

  it("inyecta las factories propias, no las DOM* de pdf.js", async () => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    const payload: LoadDocumentPayload = { documentId: "doc-2", buffer: createValidBuffer() };

    await kernelLoadDocument(payload);

    const options = capturedGetDocumentOptions(vi.mocked(getDocument).mock.calls[0]?.[0]);
    // Identidad exacta de clase (no una instancia, no un objeto estructural
    // parecido): pdf.js instancia la clase que recibe acá con `new` (ADR-053
    // §2). Si alguna vez alguien reemplaza esto por las DOM* importadas de
    // pdfjs-dist, esta comparación por referencia lo detecta.
    expect(options.CMapReaderFactory).toBe(RenderKernelCMapReaderFactory);
    expect(options.StandardFontDataFactory).toBe(RenderKernelStandardFontDataFactory);
  });

  it("inyecta también la CanvasFactory propia — la tercera de la misma familia", async () => {
    // Regresión con nombre y apellido: durante todo ADR-053 este archivo
    // afirmó "las CINCO opciones exactas" y las cinco estaban bien, mientras
    // faltaba la sexta. pdf.js caía a su `DOMCanvasFactory` para los canvas
    // auxiliares (grupos de transparencia, soft masks, patrones, Type3) y
    // hacía `document.createElement` dentro del Worker — donde `document` no
    // existe. Resultado: TODAS las páginas de cualquier PDF con imágenes
    // fallaban con `RENDER_PAGE_FAILED`, y el visor quedaba gris. Ningún
    // fixture del repo tiene una imagen, así que nada lo agarró.
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );

    await kernelLoadDocument({ documentId: "doc-canvas", buffer: createValidBuffer() });

    const options = capturedGetDocumentOptions(vi.mocked(getDocument).mock.calls[0]?.[0]);
    expect(options.CanvasFactory).toBe(RenderKernelCanvasFactory);
  });
});

describe("RenderKernelCanvasFactory — canvas auxiliares de pdf.js sin DOM", () => {
  /*
   * Este archivo corre en `environment: "node"`, donde `document` no existe:
   * si la factory lo tocara, estos tests explotarían solos con un
   * `ReferenceError` en vez de con un assert manual. Es el mismo mecanismo
   * con el que ADR-053 §7 cubrió las otras dos factories.
   */

  it("crea un canvas del tamaño pedido y devuelve su contexto 2D", () => {
    const factory = new RenderKernelCanvasFactory();

    const { canvas, context } = factory.create(120, 80);

    expect(canvas.width).toBe(120);
    expect(canvas.height).toBe(80);
    expect(context).not.toBeNull();
  });

  it("pide el contexto con willReadFrequently: pdf.js relee estos canvas para componer", () => {
    // Este test afirmaba lo mismo dentro de un `if (calls !== undefined)` sobre
    // una propiedad que el stub nunca escribía: la condición era siempre falsa
    // y el cuerpo no corría NUNCA. Ahora el stub registra los argumentos
    // (`getGetContextCalls`) y la afirmación es incondicional.
    resetGetContextCalls();
    const factory = new RenderKernelCanvasFactory();

    factory.create(10, 10);

    const calls = getGetContextCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ contextId: "2d", options: { willReadFrequently: true } });
  });

  it("rechaza tamaños inválidos en vez de devolver un canvas degenerado", () => {
    const factory = new RenderKernelCanvasFactory();

    expect(() => factory.create(0, 10)).toThrow();
    expect(() => factory.create(10, -1)).toThrow();
  });

  it("reset redimensiona el canvas existente", () => {
    const factory = new RenderKernelCanvasFactory();
    const created = factory.create(10, 10);

    factory.reset(created, 40, 30);

    expect(created.canvas.width).toBe(40);
    expect(created.canvas.height).toBe(30);
  });

  it("destroy libera el canvas y su contexto", () => {
    const factory = new RenderKernelCanvasFactory();
    const created = factory.create(10, 10);

    const holder: { canvas: unknown; context: unknown } = created;
    factory.destroy(created);

    expect(holder.canvas).toBeNull();
    expect(holder.context).toBeNull();
  });

  it("sin OffscreenCanvas falla con un mensaje que lo dice, no con un TypeError críptico", () => {
    removeOffscreenCanvasStub();
    try {
      const factory = new RenderKernelCanvasFactory();
      expect(() => factory.create(10, 10)).toThrow(/OffscreenCanvas/);
    } finally {
      installOffscreenCanvasStub();
    }
  });

  it("pasa data/password intactos junto con las opciones de fuentes (no las reemplaza)", async () => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    const buffer = createValidBuffer();
    const payload: LoadDocumentPayload = { documentId: "doc-3", buffer, password: "s3cr3t" };

    await kernelLoadDocument(payload);

    const options = capturedGetDocumentOptions(vi.mocked(getDocument).mock.calls[0]?.[0]);
    expect(options.data).toBe(buffer);
    expect(options.password).toBe("s3cr3t");
  });
});

describe("RenderKernelCMapReaderFactory (ADR-053 §2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("arma la URL baseUrl + name + .bcmap cuando isCompressed=true", async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const fetchMock = vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const factory = new RenderKernelCMapReaderFactory({
      baseUrl: "/pdfjs/cmaps/",
      isCompressed: true,
    });
    const result = await factory.fetch({ name: "Adobe-Japan1-UCS2" });

    expect(fetchMock).toHaveBeenCalledWith("/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap");
    expect(result.isCompressed).toBe(true);
    expect(result.cMapData).toBeInstanceOf(Uint8Array);
    expect(Array.from(result.cMapData)).toEqual([1, 2, 3]);
  });

  it("arma la URL sin sufijo .bcmap cuando isCompressed=false", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new ArrayBuffer(0), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const factory = new RenderKernelCMapReaderFactory({
      baseUrl: "/pdfjs/cmaps/",
      isCompressed: false,
    });
    await factory.fetch({ name: "Identity-H" });

    expect(fetchMock).toHaveBeenCalledWith("/pdfjs/cmaps/Identity-H");
  });

  it("lanza si la respuesta no es ok", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    const factory = new RenderKernelCMapReaderFactory({
      baseUrl: "/pdfjs/cmaps/",
      isCompressed: true,
    });

    await expect(factory.fetch({ name: "no-existe" })).rejects.toThrow();
  });

  it("no referencia `document` (corre en environment: node, donde no existe)", () => {
    expect(typeof document).toBe("undefined");
  });
});

describe("RenderKernelStandardFontDataFactory (ADR-053 §2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("arma la URL baseUrl + filename y devuelve un Uint8Array", async () => {
    const bytes = new Uint8Array([9, 8, 7, 6]).buffer;
    const fetchMock = vi.fn().mockResolvedValue(new Response(bytes, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const factory = new RenderKernelStandardFontDataFactory({ baseUrl: "/pdfjs/standard_fonts/" });
    const result = await factory.fetch({ filename: "FoxitSans.pfb" });

    expect(fetchMock).toHaveBeenCalledWith("/pdfjs/standard_fonts/FoxitSans.pfb");
    expect(result).toBeInstanceOf(Uint8Array);
    expect(Array.from(result)).toEqual([9, 8, 7, 6]);
  });

  it("lanza si la respuesta no es ok", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const factory = new RenderKernelStandardFontDataFactory({ baseUrl: "/pdfjs/standard_fonts/" });

    await expect(factory.fetch({ filename: "FoxitSans.pfb" })).rejects.toThrow();
  });

  it("no referencia `document` (corre en environment: node, donde no existe)", () => {
    expect(typeof document).toBe("undefined");
  });
});

// ─── ADR-058 §1 (Hito 10.5, PR 1) — shrink-to-fit ───
//
// `paintReplacements` derivaba el tamaño de fuente solo de `bbox.height` y
// llamaba `fillText` sin `maxWidth`, con el texto centrado: un token más
// ancho que su caja se derramaba hacia los dos lados, encima de palabras del
// original dibujadas debajo. Esta es la ÚNICA garantía dura de ADR-058 (el
// resto de sus piezas — repintado de línea, calibración, muestreo de color,
// `AnnotationKind.Degraded` — son PRs futuros del mismo hito, fuera de
// alcance acá).
//
// Los TRES tests con nombre y archivo exactos de Render_Engine.md §14
// ("replacement text never exceeds its available width" en `unit.test.ts`;
// "token much wider than its bbox is drawn at the 8px floor without
// overflow" y "all three text modes respect the fit; redact is unchanged" en
// `edge.test.ts`) viven en esos archivos, vía `RenderEngine.renderPage` —
// mismo camino que sus vecinos (casos 4/5/6, ya en `edge.test.ts:151-236`).
// Lo que sigue acá son tests COMPLEMENTARIOS sobre `fitReplacementFont` en
// aislamiento (el algoritmo puro de encogido, sin canvas): verifican la
// calidad del encogido en sí — que converge al tamaño más grande que entra,
// o al piso si ninguno entra — no la garantía de no-derrame de punta a punta
// (esa la cubre `drawnWidth` en los tests de `unit.test.ts`/`edge.test.ts`,
// que modela el clamp real de `fillText(..., maxWidth)`).

/** Recupera el tamaño en px del prefijo `"NNpx ..."` de un string de fuente. */
function parseFontSizePx(font: string): number {
  const match = /^([\d.]+)px/.exec(font);
  return match ? Number(match[1]) : 0;
}

/**
 * Función de medición determinista para ejercitar `fitReplacementFont` en
 * aislamiento, sin un `OffscreenCanvas` (la función es pura: recibe la
 * medición por parámetro — ver su doc en `../worker/kernel.js`). Mismo
 * criterio de "fórmula arbitraria pero monótona en tamaño y longitud" que
 * `measureStubTextWidth` de `./fixtures/test-helpers.js`, con una constante
 * de proporción propia (0.55) para no acoplar este test a la fórmula exacta
 * del stub de canvas que usan los tests de integración de `unit.test.ts`/
 * `edge.test.ts`.
 */
function pureStubMeasure(font: string, text: string): number {
  return text.length * parseFontSizePx(font) * 0.55;
}

describe("fitReplacementFont — shrink-to-fit puro (ADR-058 §1, Hito 10.5 PR 1, tests complementarios)", () => {
  it("converge al tamaño más grande que entra, o al piso de 8px si ninguno entra (algoritmo puro; el test de propiedad exigido por el spec vive en unit.test.ts)", () => {
    const modes = [ReplacementMode.Mask, ReplacementMode.Synthetic, ReplacementMode.Placeholder];
    const tokenLengths = [1, 2, 4, 8, 16, 32, 64];
    const boxWidths = [1, 4, 10, 25, 60, 150, 400];
    const boxHeights = [3, 6, 10, 16, 24, 40];

    let combinationsChecked = 0;
    for (const mode of modes) {
      for (const length of tokenLengths) {
        for (const width of boxWidths) {
          for (const height of boxHeights) {
            const text = "X".repeat(length);
            const font = fitReplacementFont(pureStubMeasure, text, mode, height, width);
            const finalSize = parseFontSizePx(font);
            const measuredWidth = pureStubMeasure(font, text);

            // Convergencia del algoritmo puro: entra, o se llegó al piso. La
            // garantía de no-derrame de punta a punta (con `maxWidth` como
            // red de seguridad final) la cubre el test de propiedad exigido
            // por el spec, en unit.test.ts.
            expect(measuredWidth <= width || finalSize === 8).toBe(true);
            expect(finalSize).toBeGreaterThanOrEqual(8);
            combinationsChecked += 1;
          }
        }
      }
    }

    // Guard contra un refactor que vacíe los arrays de arriba y deje esta
    // aserción pasando en verde sin haber comprobado ninguna combinación.
    expect(combinationsChecked).toBeGreaterThan(500);
  });

  it("fitReplacementFont: un token muchísimo más largo que su caja se encoge hasta el piso de 8px, sin bajar más (el equivalente end-to-end, con `maxWidth`, vive en edge.test.ts)", () => {
    const text = "X".repeat(500);
    const font = fitReplacementFont(pureStubMeasure, text, ReplacementMode.Placeholder, 14, 20);

    expect(parseFontSizePx(font)).toBe(8);
    // Ni siquiera al piso entra: es exactamente el caso que `maxWidth` en
    // `fillText` cubre como red de seguridad final (spec Render_Engine.md §13
    // caso 25) — `fitReplacementFont` en aislamiento no promete más que "no
    // bajar del piso".
    expect(pureStubMeasure(font, text)).toBeGreaterThan(20);
  });

  it("cuando el token ya entra al tamaño inicial, no encoge — mismo tamaño que antes de ADR-058 (no-regresión)", () => {
    // Fórmula de `fontForMode` previa a este ADR: Math.max(8, round(h*ratio)).
    // El VALOR de la razón lo fija `Contracts.md` §6 y lo pinea el contract
    // test de `shared`; acá se pinea la fórmula, que es lo que ADR-058 no
    // debe mover.
    const boxHeight = 14;
    const expectedInitialSize = Math.max(8, Math.round(boxHeight * REPLACEMENT_FONT_HEIGHT_RATIO));

    for (const mode of [
      ReplacementMode.Mask,
      ReplacementMode.Synthetic,
      ReplacementMode.Placeholder,
    ]) {
      const font = fitReplacementFont(pureStubMeasure, "AB", mode, boxHeight, 1000);
      expect(parseFontSizePx(font)).toBe(expectedInitialSize);
      const expectedFamily =
        mode === ReplacementMode.Placeholder ? "monospace, sans-serif" : "sans-serif";
      expect(font).toBe(`${expectedInitialSize}px ${expectedFamily}`);
    }
  });
});

describe("paintReplacements — no-regresión vía kernelRenderPage (ADR-058 §1)", () => {
  const renderOpts: KernelRenderOptions = {
    jpegQuality: 0.85,
    timeoutMs: 5000,
    abortSignal: new AbortController().signal,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    installOffscreenCanvasStub();
    resetCreatedCanvases();
  });

  it("un token que ya entra al tamaño inicial se dibuja con el mismo tamaño y posición que antes de ADR-058 (no-regresión bit a bit)", async () => {
    const docId = "doc-shrink-fits-already";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument({
          pageCount: 1,
          pageFactory: () => createMockPage({ width: 300, height: 200 }),
        }),
      ),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });

    const payload: RenderPagePayload = {
      documentId: docId,
      pageIndex: 0,
      kind: "anonymized",
      mode: "preview",
      replacements: [
        makeReplacement({
          mode: ReplacementMode.Placeholder,
          replacementValue: "[DNI 01]",
          bbox: { x: 10, y: 20, width: 100, height: 14 },
        }),
      ],
    };

    await kernelRenderPage(payload, renderOpts);

    const [canvas] = getCreatedCanvases();
    const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
    expect(fillTextCalls).toHaveLength(1);
    // Fórmula de `fontForMode` previa a ADR-058: Math.max(8, round(14*ratio)).
    const size = Math.max(8, Math.round(14 * REPLACEMENT_FONT_HEIGHT_RATIO));
    expect(fillTextCalls[0]!.font).toBe(`${String(size)}px monospace, sans-serif`);
    expect(fillTextCalls[0]!.args).toEqual(["[DNI 01]", 10 + 100 / 2, 20 + 14 / 2, 100]);
  });

  it("preview geometry records shifted neighbors and expanded replacement", async () => {
    const docId = "doc-preview-geometry";
    const scenario = makeLineRepaintScenario();
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument({
          pageCount: 1,
          pageFactory: () =>
            createMockPage({ width: scenario.pageWidth, height: scenario.pageHeight }),
        }),
      ),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });
    const result = await kernelRenderPage(
      {
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision: 7,
        replacements: [scenario.replacement],
        lineWords: scenario.lineWords,
      },
      renderOpts,
    );

    expect(result.interactionGeometry?.revision).toBe(7);
    expect(result.interactionGeometry?.scale).toBe(1);
    expect(result.interactionGeometry?.wordPositions.length).toBeGreaterThan(0);
    // ADR-210: el mapa usa el MISMO desplazamiento entero que el pegado de
    // píxeles — `ceil(22 × 8,96 × 0,6 − 18) = 101` a escala 1 — para todas las
    // vecinas, que conservan su caja (tamaño) original.
    expect(result.interactionGeometry?.wordPositions).toHaveLength(scenario.lineWords.length);
    for (const { sourceBbox, bbox } of result.interactionGeometry?.wordPositions ?? []) {
      expect(bbox.x - sourceBbox.x).toBe(101);
      expect(bbox.width).toBe(sourceBbox.width);
      expect(bbox.height).toBe(sourceBbox.height);
    }
    const [canvas] = getCreatedCanvases();
    const paste = canvas!.calls.find((call) => call.op === "putImageData");
    const read = canvas!.calls.filter((call) => call.op === "getImageData")[1];
    expect((paste?.args[1] as number) - (read?.args[0] as number)).toBe(101);
    const covered = result.interactionGeometry?.coveredRegions[0];
    expect(covered?.occurrenceId).toBe(scenario.replacement.occurrenceId);
    expect(covered?.bbox.width).toBeGreaterThan(scenario.replacement.bbox.width);
    // La región del token es la del texto dibujado (118,27 px de ancho a escala 1).
    expect(covered?.bbox.width).toBeCloseTo(
      measureStubTextWidth(
        scenario.replacement.replacementValue,
        `${14 * REPLACEMENT_FONT_HEIGHT_RATIO}px monospace, sans-serif`,
      ),
      6,
    );
  });

  it("preview geometry preserves redact rotated and multiline covered regions", async () => {
    const docId = "doc-preview-fragments";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });
    const fragments = [
      { x: 20, y: 30, width: 55, height: 12, rotation: 90 as const },
      { x: 18, y: 48, width: 74, height: 12, rotation: 270 as const },
      { x: 25, y: 70, width: 80, height: 16 },
    ];

    const result = await kernelRenderPage(
      {
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        scale: 2,
        replacements: [
          makeReplacement({
            occurrenceId: "occ-multiline",
            bbox: { x: 18, y: 30, width: 87, height: 56 },
            fragments,
          }),
          makeReplacement({
            occurrenceId: "occ-redact",
            mode: ReplacementMode.Redact,
            bbox: { x: 120, y: 30, width: 30, height: 14 },
          }),
          ...([0, 90, 270] as const).map((rotation, index) =>
            makeReplacement({
              occurrenceId: `occ-fallback-${rotation}`,
              bbox: {
                x: 170 + index * 60,
                y: 30,
                width: 48,
                height: 30,
                ...(rotation === 0 ? {} : { rotation }),
              },
            }),
          ),
        ],
      },
      renderOpts,
    );

    const regions = result.interactionGeometry?.coveredRegions ?? [];
    expect(regions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          occurrenceId: "occ-multiline",
          sourceBbox: fragments[0],
          bbox: expect.objectContaining({ rotation: 90 }),
        }),
        expect.objectContaining({
          occurrenceId: "occ-multiline",
          sourceBbox: fragments[1],
          bbox: expect.objectContaining({ rotation: 270 }),
        }),
        expect.objectContaining({ occurrenceId: "occ-multiline", sourceBbox: fragments[2] }),
        expect.objectContaining({
          occurrenceId: "occ-redact",
          bbox: { x: 120, y: 30, width: 30, height: 14 },
        }),
      ]),
    );
    const fallbacks = regions.filter(({ occurrenceId }) =>
      occurrenceId.startsWith("occ-fallback-"),
    );
    expect(fallbacks).toHaveLength(3);
    expect(result.interactionGeometry?.scale).toBe(2);
    const canvasCalls = getCreatedCanvases()[0]!.calls;
    const fallbackDraws = canvasCalls.filter((call) => call.op === "fillText").slice(-3);
    const recordedRotations = canvasCalls
      .filter((call) => call.op === "rotate")
      .slice(-2)
      .map((call) => call.args[0]);
    expect(recordedRotations).toEqual([-Math.PI / 2, Math.PI / 2]);
    for (const [index, { occurrenceId, sourceBbox, bbox }] of fallbacks.entries()) {
      const rotation = sourceBbox.rotation;
      const draw = fallbackDraws[index]!;
      if (draw.font === undefined) throw new Error("fillText call must retain its font");
      const fontSize = Number.parseFloat(draw.font);
      const ascent = fontSize * 0.72;
      const descent = fontSize * 0.18;
      const metricsWidth = measureStubTextWidth("[DNI 01]", draw.font);
      const rotated = rotation === 90 || rotation === 270;
      const drawIndex = canvasCalls.indexOf(draw);
      const precedingCalls = canvasCalls.slice(0, drawIndex).reverse();
      const rotateCall = rotated ? precedingCalls.find((call) => call.op === "rotate") : undefined;
      const translateCall = rotated
        ? precedingCalls.find((call) => call.op === "translate")
        : undefined;
      const angle = typeof rotateCall?.args[0] === "number" ? rotateCall.args[0] : 0;
      const centerX = rotated ? Number(translateCall?.args[0]) : Number(draw.args[1]);
      const centerY = rotated ? Number(translateCall?.args[1]) : Number(draw.args[2]);
      const availableLength = (rotated ? sourceBbox.height : sourceBbox.width) * 2;
      const textWidth = Math.min(metricsWidth, availableLength);
      const localCorners = [
        [-textWidth / 2, -ascent],
        [textWidth / 2, -ascent],
        [textWidth / 2, descent],
        [-textWidth / 2, descent],
      ] as const;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const projectedCorners: Array<[number, number]> = localCorners.map(([x, y]) => [
        centerX + cosine * x - sine * y,
        centerY + sine * x + cosine * y,
      ]);
      const xs = projectedCorners.map(([x]) => x);
      const ys = projectedCorners.map(([, y]) => y);
      expect(bbox.x).toBeCloseTo(Math.min(...xs) / 2, 4);
      expect(bbox.y).toBeCloseTo(Math.min(...ys) / 2, 4);
      expect(bbox.width).toBeCloseTo((Math.max(...xs) - Math.min(...xs)) / 2, 4);
      expect(bbox.height).toBeCloseTo((Math.max(...ys) - Math.min(...ys)) / 2, 4);
      expect(occurrenceId).toMatch(/^occ-fallback-/);
    }
  });

  it("anonymized previews carry empty geometry while original and full renders omit it", async () => {
    const docId = "doc-empty-preview-geometry";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });
    const preview = await kernelRenderPage(
      { documentId: docId, pageIndex: 0, kind: "anonymized", mode: "preview" },
      renderOpts,
    );
    const original = await kernelRenderPage(
      { documentId: docId, pageIndex: 0, kind: "original", mode: "preview" },
      renderOpts,
    );
    const full = await kernelRenderPage(
      { documentId: docId, pageIndex: 0, kind: "anonymized", mode: "full" },
      renderOpts,
    );
    expect(preview.interactionGeometry).toEqual({
      revision: 0,
      scale: 1,
      wordPositions: [],
      coveredRegions: [],
    });
    expect(original.interactionGeometry).toBeUndefined();
    expect(full.interactionGeometry).toBeUndefined();
  });

  it("interaction geometry does not change full rendering", async () => {
    const docId = "doc-full-render-pixels-stable";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument({
          pageCount: 1,
          pageFactory: () => createMockPage({ width: 300, height: 200 }),
        }),
      ),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });
    const replacement = makeReplacement({ bbox: { x: 20, y: 30, width: 140, height: 28 } });
    const full = await kernelRenderPage(
      {
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "full",
        replacements: [replacement],
      },
      renderOpts,
    );
    const fullDraws = getCreatedCanvases()
      .at(-1)!
      .calls.filter((call) => call.op !== "getImageData");
    const preview = await kernelRenderPage(
      {
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        replacements: [replacement],
      },
      renderOpts,
    );
    const previewDraws = getCreatedCanvases()
      .at(-1)!
      .calls.filter((call) => call.op !== "getImageData");

    expect(fullDraws).toEqual(previewDraws);
    expect("imageData" in full).toBe(false); // ADR-278 §1
    expect(full.interactionGeometry).toBeUndefined();
    expect(preview.interactionGeometry?.coveredRegions).toHaveLength(1);
    expect(full.encoded.bytes).toEqual(preview.encoded.bytes);
  });

  it("preview interaction revision rejects invalid input", async () => {
    const docId = "doc-invalid-interaction-revision";
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1 })),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });
    for (const interactionRevision of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      1.5,
    ]) {
      await expect(
        kernelRenderPage(
          {
            documentId: docId,
            pageIndex: 0,
            kind: "anonymized",
            mode: "preview",
            interactionRevision,
          },
          renderOpts,
        ),
      ).rejects.toMatchObject({ code: EngineErrorCode.INVALID_INPUT });
    }
    const explicitZero = await kernelRenderPage(
      {
        documentId: docId,
        pageIndex: 0,
        kind: "anonymized",
        mode: "preview",
        interactionRevision: 0,
      },
      renderOpts,
    );
    const defaulted = await kernelRenderPage(
      { documentId: docId, pageIndex: 0, kind: "anonymized", mode: "preview" },
      renderOpts,
    );
    expect(explicitZero.interactionGeometry?.revision).toBe(0);
    expect(defaulted.interactionGeometry?.revision).toBe(0);
  });
});

// ─── ADR-059 §5 (Hito 10.5, PR 7): kernelRenderLegendPage en aislamiento ───
describe("kernelRenderLegendPage — página de leyenda del export (ADR-059 §5)", () => {
  const legendOpts: KernelRenderLegendOptions = { jpegQuality: 0.85 };

  beforeEach(() => {
    vi.clearAllMocks();
    installOffscreenCanvasStub();
    resetCreatedCanvases();
    resetConvertToBlobCalls();
  });

  it("no toca pdfjs-dist en absoluto — no requiere documento cargado", async () => {
    await kernelRenderLegendPage(
      { rows: [makeMarkerLegendRow()], startRow: 0, pageWidthPt: 300, pageHeightPt: 200 },
      legendOpts,
    );

    expect(getDocument).not.toHaveBeenCalled();
  });

  it("defaults to png when imageFormat is absent from the payload", async () => {
    await kernelRenderLegendPage(
      { rows: [makeMarkerLegendRow()], startRow: 0, pageWidthPt: 300, pageHeightPt: 200 },
      legendOpts,
    );

    const [call] = getConvertToBlobCalls();
    expect(call?.type).toBe("image/png");
  });

  it("respects an explicit imageFormat and the effective jpegQuality", async () => {
    const { image: encoded } = await kernelRenderLegendPage(
      {
        rows: [makeMarkerLegendRow()],
        startRow: 0,
        pageWidthPt: 300,
        pageHeightPt: 200,
        imageFormat: "jpeg",
      },
      { jpegQuality: 0.42 },
    );

    expect(encoded.format).toBe("jpeg");
    const [call] = getConvertToBlobCalls();
    expect(call?.type).toBe("image/jpeg");
    expect(call?.quality).toBe(0.42);
  });

  it("draws the table at incremental y with fixed x columns, and the encoded dimensions match the requested page size", async () => {
    const rows = [
      makeMarkerLegendRow({ prefixes: "DNI", typeName: "DNI", countLabel: "3 marcadores" }),
      makeMarkerLegendRow({
        prefixes: "MATR, MAT",
        typeName: "Matrícula",
        countLabel: "1 marcador",
      }),
    ];

    // A4 (595): ancho donde el título entra en una línea. Con 500 pt el
    // título se envuelve en dos, que es correcto pero rompe el conteo fijo
    // que este test usa para verificar la estructura de la tabla.
    const { image: encoded } = await kernelRenderLegendPage(
      { rows, startRow: 0, pageWidthPt: 595, pageHeightPt: 400 },
      legendOpts,
    );

    expect(encoded.widthPx).toBe(595);
    expect(encoded.heightPx).toBe(400);

    const [canvas] = getCreatedCanvases();
    const fillTextCalls = canvas!.calls.filter((c) => c.op === "fillText");
    // 1 título + 3 columnas × 2 filas.
    expect(fillTextCalls).toHaveLength(1 + 2 * 3);

    const [titleCall, ...rowCalls] = fillTextCalls;
    expect(titleCall!.args[0]).toContain("Anonly");

    const [row0Prefixes, row0TypeName, row0Count, row1Prefixes, row1TypeName, row1Count] = rowCalls;
    // Misma y dentro de cada fila; y estrictamente mayor en la fila siguiente.
    expect(row0Prefixes!.args[2]).toBe(row0TypeName!.args[2]);
    expect(row0TypeName!.args[2]).toBe(row0Count!.args[2]);
    expect(row1Prefixes!.args[2]).toBeGreaterThan(row0Prefixes!.args[2] as number);
    // x fijas y crecientes entre columnas, e IGUALES entre las dos filas.
    expect(row0Prefixes!.args[1]).toBe(row1Prefixes!.args[1]);
    expect(row0TypeName!.args[1]).toBe(row1TypeName!.args[1]);
    expect(row0Count!.args[1]).toBe(row1Count!.args[1]);
    expect(row0Prefixes!.args[1] as number).toBeLessThan(row0TypeName!.args[1] as number);
    expect(row0TypeName!.args[1] as number).toBeLessThan(row0Count!.args[1] as number);

    expect(row0Prefixes!.args[0]).toBe("DNI");
    expect(row1Prefixes!.args[0]).toBe("MATR, MAT");
  });

  it("draws one page from startRow and reports how many rows it drew (ADR-219 §6)", async () => {
    const rows = [0, 1, 2, 3, 4].map((i) =>
      makeMarkerLegendRow({ prefixes: `PRE${i}`, typeName: `T${i}`, countLabel: "1 marcador" }),
    );

    // Página de 150 pt: entran dos filas bajo el título.
    const first = await kernelRenderLegendPage(
      { rows, startRow: 0, pageWidthPt: 595, pageHeightPt: 150 },
      legendOpts,
    );
    const second = await kernelRenderLegendPage(
      { rows, startRow: first.rowsDrawn, pageWidthPt: 595, pageHeightPt: 150 },
      legendOpts,
    );

    expect(first.rowsDrawn).toBe(2);
    expect(second.rowsDrawn).toBe(2);
    const [, secondCanvas] = getCreatedCanvases().filter((canvas) =>
      canvas.calls.some((call) => call.op === "fillText"),
    );
    const secondTexts = secondCanvas!.calls
      .filter((c) => c.op === "fillText")
      .map((c) => c.args[0]);
    expect(secondTexts).toContain("PRE2");
    expect(secondTexts).toContain("PRE3");
    expect(secondTexts).not.toContain("PRE1");
    expect(secondTexts).not.toContain("PRE4");
  });

  it("throws RenderPageFailedError (not the page-scoped constructor) when OffscreenCanvas is unavailable", async () => {
    Reflect.deleteProperty(globalThis, "OffscreenCanvas");

    await expect(
      kernelRenderLegendPage(
        { rows: [makeMarkerLegendRow()], startRow: 0, pageWidthPt: 300, pageHeightPt: 200 },
        legendOpts,
      ),
    ).rejects.toThrow("OffscreenCanvas no disponible en este entorno.");

    installOffscreenCanvasStub();
  });
});

describe("veredicto de degradación por razón de anchos (ADR-086, tests puros)", () => {
  const TOKEN = "A".repeat(40);

  // ADR-086 §2 promete invariancia **exacta**, no aproximada, y lo respalda con
  // una tabla a seis decimales. Este es el test que la fija.
  //
  // Va acá, puro, y no sobre el evento: `PREVIEW_UPDATED.degraded` solo lleva
  // las anotaciones, así que desde el motor lo único observable es un booleano
  // —y un booleano no distingue "invariante" de "varía pero siempre cruza el
  // umbral". Revertir §2(a) (devolverle piso y redondeo a la referencia) hace
  // variar el cociente un factor 2 entre escala 0,5 y 1 dejando el booleano
  // intacto en las cuatro escalas; contra `toBeCloseTo` no sobrevive.
  it("widthRatio es idéntico a toda escala, también cuando el piso muerde", () => {
    const boxHeight = 12;
    const boxWidth = 40;
    const ratios = [0.5, 1, 2, 4].map(
      (scale) =>
        fitReplacementFontSized(
          pureStubMeasure,
          TOKEN,
          ReplacementMode.Mask,
          boxHeight * scale,
          boxWidth * scale,
          8 * scale,
        ).widthRatio,
    );

    for (const ratio of ratios) {
      expect(ratio).toBeCloseTo(ratios[0]!, 6);
    }
    // Y no es invariante por ser trivial: el cociente es un valor de verdad.
    expect(ratios[0]!).toBeGreaterThan(0);
    expect(ratios[0]!).toBeLessThan(1);
  });

  // ADR-086 §2(b) no tiene efecto sobre el veredicto —`widthRatio` no lee el
  // piso—, así que su único observable es el tamaño DIBUJADO. Sin este test, no
  // escalar el piso pasa desapercibido por completo.
  it("el piso de dibujo escala: a escala 2 el bucle frena en 16px, no en 8", () => {
    const apretado = fitReplacementFontSized(
      pureStubMeasure,
      TOKEN,
      ReplacementMode.Mask,
      12 * 2,
      40 * 2,
      8 * 2,
    );
    expect(apretado.finalSizePx).toBeGreaterThanOrEqual(16);

    // El mismo caso sin escalar el piso frena en 8: es la mitad del tamaño en
    // pantalla para la misma decisión visual.
    const pisoAbsoluto = fitReplacementFontSized(
      pureStubMeasure,
      TOKEN,
      ReplacementMode.Mask,
      12 * 2,
      40 * 2,
      8,
    );
    expect(pisoAbsoluto.finalSizePx).toBe(8);
  });

  // ADR-086 §2(a): la referencia es exactamente proporcional a la caja. Si
  // alguien le devuelve el piso o el `Math.round`, esto cae.
  it("naturalSizePx no tiene piso ni redondeo", () => {
    const chico = fitReplacementFontSized(pureStubMeasure, "A", ReplacementMode.Mask, 5, 1000);
    // Exactamente 5 × la razón: ni el piso de 8 ni el `Math.round`.
    expect(chico.naturalSizePx).toBeCloseTo(5 * REPLACEMENT_FONT_HEIGHT_RATIO, 10);
    expect(chico.naturalSizePx).toBeLessThan(8);
    expect(Number.isInteger(chico.naturalSizePx)).toBe(false);

    const fraccionario = fitReplacementFontSized(
      pureStubMeasure,
      "A",
      ReplacementMode.Mask,
      12,
      1000,
    );
    expect(fraccionario.naturalSizePx).toBeCloseTo(12 * REPLACEMENT_FONT_HEIGHT_RATIO, 10);
  });

  it("un texto que entra holgado no degrada, y el vacío tampoco", () => {
    expect(
      fitReplacementFontSized(pureStubMeasure, "AB", ReplacementMode.Mask, 12, 1000).widthRatio,
    ).toBe(1);
    // Ancho natural 0: no puede degradar lo que no ocupa espacio, y además
    // sería una división por cero.
    expect(
      fitReplacementFontSized(pureStubMeasure, "", ReplacementMode.Mask, 12, 40).widthRatio,
    ).toBe(1);
  });
});

describe("toPageFailure — una cancelación no es una falla (ADR-133)", () => {
  /**
   * `RenderingCancelledException` de pdfjs, reproducida por su forma pública:
   * `name`. No se importa de `pdfjs-dist` porque la clase no está en su
   * superficie exportada, y depender de un internal para un test la ata a la
   * versión de la librería.
   */
  function cancelacionDePdfjs(): Error {
    const err = new Error("Rendering cancelled, page 1");
    err.name = "RenderingCancelledException";
    return err;
  }

  it("mapea la cancelación de pdfjs a CancelledError, no a RenderPageFailedError", () => {
    const mapped = toPageFailure("doc-1", 0, cancelacionDePdfjs());
    expect(mapped).toBeInstanceOf(CancelledError);
    expect(mapped.code).toBe(EngineErrorCode.CANCELLED);
  });

  it("no se deja engañar por el texto del mensaje", () => {
    // Un fallo real que casualmente mencione "cancelled" sigue siendo un
    // fallo: la decisión se toma por `name`, que es API pública de pdfjs, y no
    // por el mensaje, que puede cambiar entre versiones sin aviso.
    const impostor = new Error("Rendering cancelled, page 1");
    const mapped = toPageFailure("doc-1", 0, impostor);
    expect(mapped).toBeInstanceOf(RenderPageFailedError);
  });

  it("un fallo real sigue siendo RenderPageFailedError con su motivo", () => {
    const mapped = toPageFailure("doc-1", 3, new Error("canvas sin contexto 2D"));
    expect(mapped).toBeInstanceOf(RenderPageFailedError);
    expect(mapped.message).toContain("canvas sin contexto 2D");
    expect(mapped.details["pageIndex"]).toBe(3);
  });
});

describe("cleanup de página después de dibujar (ADR-232, §13 caso 41)", () => {
  const renderOpts: KernelRenderOptions = {
    jpegQuality: 0.85,
    timeoutMs: 5000,
    abortSignal: new AbortController().signal,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    installOffscreenCanvasStub();
    resetCreatedCanvases();
    resetConvertToBlobCalls();
  });

  /** Página doble que registra el orden entre `render().promise` y `cleanup()`. */
  function createTrackedPage(
    events: string[],
    renderOutcome: "resolve" | "reject" = "resolve",
  ): { readonly page: Record<string, unknown>; readonly cleanup: ReturnType<typeof vi.fn> } {
    const base = createMockPage({ width: 300, height: 200 });
    const cleanup = vi.fn(() => {
      events.push(`cleanup(blobs=${String(getConvertToBlobCalls().length)})`);
    });
    const page: Record<string, unknown> = {
      ...base,
      cleanup,
      render: vi.fn(() => {
        events.push("render");
        const promise =
          renderOutcome === "resolve"
            ? Promise.resolve().then(() => {
                events.push("render-resolved");
              })
            : Promise.reject(new Error("render roto"));
        return { promise };
      }),
    };
    return { page, cleanup };
  }

  async function loadDoc(docId: string, page: Record<string, unknown>): Promise<void> {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(createMockPdfDocument({ pageCount: 1, pageFactory: () => page })),
    );
    await kernelLoadDocument({ documentId: docId, buffer: createValidBuffer() });
  }

  it("rasterizePage releases the page objects after drawing it (ADR-232)", async () => {
    const events: string[] = [];
    const { page, cleanup } = createTrackedPage(events);
    await loadDoc("doc-adr232-raster", page);

    const image = await kernelRasterizePage(
      { documentId: "doc-adr232-raster", pageIndex: 0, scale: 1 },
      { timeoutMs: 5000, abortSignal: new AbortController().signal },
    );

    expect(image.format).toBe("png");
    expect(cleanup).toHaveBeenCalledTimes(1);
    // Después de que el dibujo resolvió y antes de codificar (ningún blob aún).
    expect(events).toEqual(["render", "render-resolved", "cleanup(blobs=0)"]);
  });

  it("a full render releases the page objects and a preview render does not (ADR-232)", async () => {
    const fullEvents: string[] = [];
    const full = createTrackedPage(fullEvents);
    await loadDoc("doc-adr232-full", full.page);
    await kernelRenderPage(
      { documentId: "doc-adr232-full", pageIndex: 0, kind: "original", mode: "full" },
      renderOpts,
    );
    expect(full.cleanup).toHaveBeenCalledTimes(1);
    expect(fullEvents).toEqual(["render", "render-resolved", "cleanup(blobs=0)"]);

    const previewEvents: string[] = [];
    const preview = createTrackedPage(previewEvents);
    await loadDoc("doc-adr232-preview", preview.page);
    await kernelRenderPage(
      {
        documentId: "doc-adr232-preview",
        pageIndex: 0,
        kind: "original",
        mode: "preview",
        scale: 1,
      },
      renderOpts,
    );
    // Redibujar la misma página a otra escala tampoco lo llama.
    await kernelRenderPage(
      {
        documentId: "doc-adr232-preview",
        pageIndex: 0,
        kind: "original",
        mode: "preview",
        scale: 2,
      },
      renderOpts,
    );
    expect(preview.page["render"]).toHaveBeenCalledTimes(2);
    expect(preview.cleanup).not.toHaveBeenCalled();
  });

  it("a failed or cancelled render does not call cleanup (ADR-232)", async () => {
    const failedEvents: string[] = [];
    const failing = createTrackedPage(failedEvents, "reject");
    await loadDoc("doc-adr232-fail", failing.page);

    await expect(
      kernelRasterizePage(
        { documentId: "doc-adr232-fail", pageIndex: 0, scale: 1 },
        { timeoutMs: 5000, abortSignal: new AbortController().signal },
      ),
    ).rejects.toBeInstanceOf(RenderPageFailedError);
    await expect(
      kernelRenderPage(
        { documentId: "doc-adr232-fail", pageIndex: 0, kind: "original", mode: "full" },
        renderOpts,
      ),
    ).rejects.toBeInstanceOf(RenderPageFailedError);
    expect(failing.cleanup).not.toHaveBeenCalled();

    // Cancelación de pdf.js durante el dibujo: se mapea a CancelledError y
    // tampoco se llama.
    const cancelled = createTrackedPage([]);
    const cancelError = new Error("Rendering cancelled, page 1");
    cancelError.name = "RenderingCancelledException";
    cancelled.page["render"] = vi.fn(() => ({ promise: Promise.reject(cancelError) }));
    await loadDoc("doc-adr232-cancel", cancelled.page);
    await expect(
      kernelRasterizePage(
        { documentId: "doc-adr232-cancel", pageIndex: 0, scale: 1 },
        { timeoutMs: 5000, abortSignal: new AbortController().signal },
      ),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(cancelled.cleanup).not.toHaveBeenCalled();
  });

  it("a failed render frees its canvases (ADR-261)", async () => {
    const Original = globalThis.OffscreenCanvas;
    const created: OffscreenCanvas[] = [];
    vi.stubGlobal(
      "OffscreenCanvas",
      class extends Original {
        constructor(width: number, height: number) {
          super(width, height);
          created.push(this);
        }
      },
    );
    try {
      await loadDoc("doc-adr261-fail", createTrackedPage([], "reject").page);
      await expect(
        kernelRasterizePage(
          { documentId: "doc-adr261-fail", pageIndex: 0, scale: 1 },
          { timeoutMs: 5000, abortSignal: new AbortController().signal },
        ),
      ).rejects.toBeInstanceOf(RenderPageFailedError);
      await expect(
        kernelRenderPage(
          { documentId: "doc-adr261-fail", pageIndex: 0, kind: "original", mode: "full" },
          renderOpts,
        ),
      ).rejects.toBeInstanceOf(RenderPageFailedError);
      expect(created).toHaveLength(2);
      expect(created.map((canvas) => [canvas.width, canvas.height])).toEqual([
        [0, 0],
        [0, 0],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
