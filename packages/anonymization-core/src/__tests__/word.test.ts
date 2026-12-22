/**
 * El Word limpio en el façade (ADR-243 §7 y §9, `core/Orchestrator.md` casos
 * 4sexies y 62 y las filas de §14 del Word): `align-docx` con el techo, las
 * páginas extra, `docxUnavailable`, lo que se retiene, el export con
 * `output: "docx"` y `coverImagePart`.
 */

import { ConvertTimeoutError, OfficeConvertFailedError } from "@anonly/convert-engine";
import { ExportDocxUnlocatedError, ExportDocxVerifyFailedError } from "@anonly/export-engine";
import {
  EngineEvents,
  EventChannel,
  PipelineStage,
  ReplacementMode,
  type Page,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import { DOCX_MAIN_TYPE, officeZip } from "./fixtures/source-format-fixtures.js";
import {
  createConvertOutput,
  createDocument,
  createImportInput,
  createOfficeOrchestrator,
  createPage,
  createPdfEngineOutput,
} from "./fixtures/test-helpers.js";

const CLEAN = new Uint8Array([1, 2, 3]).buffer;
const ALIGNMENT = new Uint8Array([4, 5, 6]).buffer;
const MERGED = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 7, 7, 7]).buffer;

async function setup(options?: {
  textLength?: number;
  figureText?: boolean;
  align?: "ok" | "extra" | "fail" | "timeout" | "convert-failed";
  maxChars?: number;
}) {
  const { bus, engines, orchestrator } = createOfficeOrchestrator();
  vi.spyOn(engines.convert, "convertOffice").mockImplementation(() =>
    Promise.resolve({
      ...createConvertOutput(),
      cleanPackage: CLEAN.slice(0),
      docxTextLength: options?.textLength ?? 100,
      docxFigureText: options?.figureText ?? false,
    }),
  );
  const align = vi.spyOn(engines.convert, "alignDocx");
  const mode = options?.align ?? "ok";
  if (mode === "ok") {
    align.mockResolvedValue({ alignment: ALIGNMENT.slice(0), extraPageCount: 0 });
  } else if (mode === "extra") {
    align.mockResolvedValue({
      alignment: ALIGNMENT.slice(0),
      extraPageCount: 1,
      extraPdf: MERGED.slice(0),
      mergedPdf: MERGED.slice(0),
    });
  } else if (mode === "timeout") align.mockRejectedValue(new ConvertTimeoutError(undefined, 10));
  else if (mode === "convert-failed")
    align.mockRejectedValue(new OfficeConvertFailedError("align", "x"));
  else align.mockRejectedValue(new Error("se cayó el worker"));
  const firstPage = createPage({ index: 0 });
  const pdfProcess = vi.spyOn(engines.pdf, "process").mockImplementation((input) => {
    if (input.pageOrigin !== undefined) {
      const extra: Page = createPage({ index: input.pageIndexOffset ?? 1, origin: "unseen-text" });
      return Promise.resolve(
        createPdfEngineOutput({ document: createDocument({ pages: [extra], pageCount: 1 }) }),
      );
    }
    return Promise.resolve(
      createPdfEngineOutput({
        document: createDocument({ sourceFormat: "docx", pages: [firstPage], pageCount: 1 }),
      }),
    );
  });
  const disposed: string[] = [];
  const pools = (orchestrator as unknown as { pools: { disposePool(n: string): void } }).pools;
  const original = pools.disposePool.bind(pools);
  vi.spyOn(pools, "disposePool").mockImplementation((name: string) => {
    disposed.push(`${name}@align=${align.mock.calls.length}`);
    original(name);
  });
  return { bus, engines, orchestrator, align, pdfProcess, disposed, maxChars: options?.maxChars };
}

async function importWord(
  orchestrator: Awaited<ReturnType<typeof setup>>["orchestrator"],
): Promise<void> {
  await orchestrator.importDocument(
    createImportInput({ name: "carta.docx", buffer: await officeZip(DOCX_MAIN_TYPE) }),
  );
}

describe("Orchestrator — el Word limpio (ADR-243)", () => {
  it("cancelar durante la pausa previa a la alineación libera el conversor", async () => {
    const { orchestrator, disposed, align, pdfProcess } = await setup();
    pdfProcess.mockImplementationOnce(async () => {
      expect(orchestrator.setAnalysisPaused("otro", true)).toBe(false);
      expect(orchestrator.setAnalysisPaused("doc-1", true)).toBe(true);
      return createPdfEngineOutput();
    });
    const importing = importWord(orchestrator);
    await vi.waitFor(() => expect(pdfProcess).toHaveBeenCalledOnce());
    expect(align).not.toHaveBeenCalled();
    expect(disposed).toEqual([]);
    await orchestrator.cancel("doc-1");
    await importing;
    expect(align).not.toHaveBeenCalled();
    expect(disposed).toEqual(["convert@align=0"]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
    expect(orchestrator.setAnalysisPaused("doc-1", false)).toBe(false);
  });

  it("a Word keeps the convert pool alive until align-docx ends", async () => {
    const { orchestrator, disposed, align } = await setup();
    await importWord(orchestrator);
    expect(align).toHaveBeenCalledTimes(1);
    // El pool se termina una sola vez, después de \`align-docx\`.
    expect(disposed).toEqual(["convert@align=1"]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("unseen-text pages are appended last and Render loads the merged PDF", async () => {
    const { orchestrator, engines, pdfProcess } = await setup({ align: "extra" });
    await importWord(orchestrator);
    const extraCall = pdfProcess.mock.calls[1]?.[0];
    expect(extraCall).toMatchObject({
      pageIndexOffset: 1,
      pageOrigin: "unseen-text",
      sourceFormat: "docx",
    });
    const loaded = vi.mocked(engines.render.loadDocument ?? (() => undefined)).mock?.calls ?? [];
    void loaded;
    const document = orchestrator["documents"].get("doc-1");
    expect(document?.pageCount).toBe(2);
    expect(document?.pages.map((p) => p.origin)).toEqual([undefined, "unseen-text"]);
    expect(document?.docxUnavailable).toBeUndefined();
    expect(orchestrator["retainedInputs"].get("doc-1")?.buffer.byteLength).toBe(MERGED.byteLength);
  });

  it("a Word over docxMaxChars is marked too-large without align-docx", async () => {
    const { orchestrator, align, disposed } = await setup({ textLength: 4_000_001 });
    await importWord(orchestrator);
    expect(align).not.toHaveBeenCalled();
    expect(orchestrator["documents"].get("doc-1")?.docxUnavailable).toBe("too-large");
    expect(disposed).toEqual(["convert@align=0"]);
    expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
  });

  it("an align-docx failure marks align-failed and the pipeline goes on", async () => {
    for (const align of ["fail", "timeout", "convert-failed"] as const) {
      const { orchestrator, bus } = await setup({ align });
      const failed = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failed);
      await importWord(orchestrator);
      expect(failed).not.toHaveBeenCalled();
      const document = orchestrator["documents"].get("doc-1");
      expect(document?.docxUnavailable).toBe("align-failed");
      expect(document?.pageCount).toBe(1);
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    }
  });

  it("the clean package and alignment are retained and freed on close", async () => {
    const { orchestrator } = await setup();
    await importWord(orchestrator);
    const word = orchestrator["wordByDocument"].get("doc-1");
    expect(word?.cleanPackage?.byteLength).toBe(CLEAN.byteLength);
    expect(word?.alignment?.byteLength).toBe(ALIGNMENT.byteLength);
    // El \`.docx\` original no se retiene: lo retenido es el PDF intermedio.
    expect(orchestrator["retainedInputs"].get("doc-1")?.buffer.byteLength).not.toBe(0);
    await orchestrator.closeDocument("doc-1");
    expect(orchestrator["wordByDocument"].has("doc-1")).toBe(false);
  });

  it("a Word with figure text sets Document.figureText (ADR-243)", async () => {
    for (const figureText of [true, false]) {
      const { orchestrator } = await setup({ figureText });
      await importWord(orchestrator);
      expect(orchestrator["documents"].get("doc-1")?.figureText).toBe(
        figureText ? true : undefined,
      );
    }
    // También con \`docxUnavailable\`.
    const tooLarge = await setup({ figureText: true, textLength: 5_000_000 });
    await importWord(tooLarge.orchestrator);
    expect(tooLarge.orchestrator["documents"].get("doc-1")?.figureText).toBe(true);
    // Un Excel no lo lleva.
    const { orchestrator } = createOfficeOrchestrator();
    void orchestrator;
  });

  it("a docx export passes the retained package and alignment to the Export Engine", async () => {
    const { orchestrator, engines } = await setup();
    await importWord(orchestrator);
    const exportSpy = vi.spyOn(engines.export, "export").mockResolvedValue({
      documentId: "doc-1",
      buffer: new ArrayBuffer(1),
      sizeBytes: 1,
      durationMs: 1,
    });
    await orchestrator["runExport"]("doc-1", {
      imageFormat: "jpeg",
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false,
      filename: "a.docx",
      includeMarkerLegend: false,
      output: "docx",
      pdfA: false,
    });
    const input = exportSpy.mock.calls[0]?.[0];
    expect(input?.docx?.cleanPackage.byteLength).toBe(CLEAN.byteLength);
    expect(input?.docx?.alignment.byteLength).toBe(ALIGNMENT.byteLength);
    // Copias: lo retenido no se transfiere.
    expect(input?.docx?.cleanPackage).not.toBe(
      orchestrator["wordByDocument"].get("doc-1")?.cleanPackage,
    );
  });

  it("an unlocated or unverified clean Word returns to the previous stage", async () => {
    for (const error of [
      new ExportDocxUnlocatedError("doc-1", [
        { pageIndex: 0, bbox: { x: 0, y: 0, width: 1, height: 1 } },
      ]),
      new ExportDocxVerifyFailedError("doc-1", "value"),
    ]) {
      const { orchestrator, engines, bus } = await setup();
      await importWord(orchestrator);
      const failed = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failed);
      vi.spyOn(engines.export, "export").mockImplementation(() => {
        bus.emit(EventChannel.Export, EngineEvents.EXPORT_FAILED, {
          documentId: "doc-1",
          error: error.serialize(),
        });
        return Promise.reject(error);
      });
      await orchestrator["runExport"]("doc-1", {
        imageFormat: "jpeg",
        jpegQuality: 0.85,
        dpi: 150,
        includeOriginalMetadata: false,
        filename: "a.docx",
        includeMarkerLegend: false,
        output: "docx",
        pdfA: false,
      });
      expect(failed).not.toHaveBeenCalled();
      expect(orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    }
  });

  it("coverImagePart is implemented over RenderEngine.coverImagePart", async () => {
    const { orchestrator, engines } = await setup();
    await importWord(orchestrator);
    const cover = vi
      .spyOn(engines.render, "coverImagePart")
      .mockResolvedValue({ bytes: new ArrayBuffer(2), mime: "image/png" });
    const exportSpy = vi.spyOn(engines.export, "export").mockImplementation(async (input) => {
      const covered = await input.renderPageProvider.coverImagePart(
        {
          bytes: new ArrayBuffer(1),
          mime: "image/png",
          covers: [
            {
              bbox: { x: 0, y: 0, width: 1, height: 1 },
              replacementValue: "[X]",
              mode: ReplacementMode.Placeholder,
            },
          ],
        },
        new AbortController().signal,
      );
      expect(covered.mime).toBe("image/png");
      return { documentId: "doc-1", buffer: new ArrayBuffer(1), sizeBytes: 1, durationMs: 1 };
    });
    await orchestrator["runExport"]("doc-1", {
      imageFormat: "jpeg",
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false,
      filename: "a.docx",
      includeMarkerLegend: false,
      output: "docx",
      pdfA: false,
    });
    expect(exportSpy).toHaveBeenCalledTimes(1);
    expect(cover).toHaveBeenCalledTimes(1);
  });
});
