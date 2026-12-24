/** Una página con `/Rotate` y texto nativo se lee como cualquier otra (ADR-271, que retira el rechazo de ADR-140). */
import type { EngineContext } from "@anonly/shared";
import { getDocument } from "pdfjs-dist";
import type * as PdfjsDist from "pdfjs-dist";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("pdfjs-dist", async (importOriginal) => {
  const actual = await importOriginal<typeof PdfjsDist>();
  return { ...actual, getDocument: vi.fn() };
});

import { PdfEngine } from "../pdf.engine.js";

import {
  createEngineContext,
  createMockPage,
  createMockPdfDocument,
  createValidInput,
  mockGetDocumentResult,
  type MockAnnotationSpec,
} from "./fixtures/test-helpers.js";

describe("PdfEngine — página rotada con texto nativo (ADR-271)", () => {
  let engine: PdfEngine;
  let ctx: EngineContext;

  beforeEach(() => {
    engine = new PdfEngine();
    ctx = createEngineContext();
  });

  afterEach(async () => {
    if (!engine["disposed"]) await engine.dispose();
  });

  it.each([90, 180, 270])("lee una página con /Rotate %i y texto nativo", async (rotation) => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument(2, (i) =>
          createMockPage(i, undefined, [], undefined, [], [], undefined, i === 1 ? rotation : 0),
        ),
      ),
    );

    await engine.init(ctx);
    const output = await engine.process(createValidInput("doc-rotated"), ctx);

    expect(output.document.pages).toHaveLength(2);
    expect(output.document.pages[1]!.words.length).toBeGreaterThan(0);
    expect(output.textlessPages).toEqual([]);
  });

  it("una página rotada sin texto nativo va entera por OCR", async () => {
    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument(1, () => createMockPage(0, [], [], undefined, [], [], undefined, 90)),
      ),
    );

    await engine.init(ctx);
    const output = await engine.process(createValidInput("doc-scan-rotated"), ctx);
    const page = output.document.pages[0]!;

    expect(page.requiresOCR).toBe(true);
    expect(page.words).toHaveLength(0);
    expect(output.textlessPages).toEqual([0]);
  });

  it("lee una página rotada cuyo único texto nativo viene de una anotación", async () => {
    // Mismos valores medidos que "annotation text runs become words inside
    // the annotation rect" (unit.test.ts) — el rect y las transformaciones
    // que garantizan que el word cae dentro del rect de la anotación.
    const annotationSpec: MockAnnotationSpec = {
      id: "1R",
      rect: [10, 60, 60, 560],
      transform: [1, 0, 0, 1, 10, 60],
      innerOps: [
        { kind: "transform", matrix: [0, 1, -1, 0, 50, 0] },
        {
          kind: "textRun",
          textMatrix: [8, 0, 0, 8, 0, 42.66],
          glyphs: [
            { unicode: "A", width: 500 },
            { unicode: "B", width: 500 },
          ],
        },
      ],
    };

    vi.mocked(getDocument).mockReturnValue(
      mockGetDocumentResult(
        createMockPdfDocument(1, () =>
          createMockPage(0, [], [], undefined, [annotationSpec], [], undefined, 90),
        ),
      ),
    );

    await engine.init(ctx);
    const output = await engine.process(createValidInput("doc-rotated-annotation"), ctx);

    expect(output.document.pages[0]!.text).toBe("AB");
  });
});
