/**
 * Los Word de la cola en lote (ADR-260, `core/Orchestrator.md` casos 63 a 65 y
 * sus filas de §14).
 */

import { ConvertTimeoutError, OfficeConvertFailedError } from "@anonly/convert-engine";
import type { ConvertOfficeInput, ConvertOfficeOutput } from "@anonly/convert-engine";
import {
  CancelledError,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  PipelineStage,
  WORD_BATCH_MAX_FILE_BYTES,
  WorkerCrashedError,
  type EngineContext,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import type { WaitingWord } from "../types.js";

import { buildOle, DOCX_MAIN_TYPE, officeZip } from "./fixtures/source-format-fixtures.js";
import {
  createConvertOutput,
  createConvertWorkerHarness,
  createDeferred,
  createDocument,
  createImportInput,
  createOfficeOrchestrator,
  createPage,
  createPdfEngineOutput,
} from "./fixtures/test-helpers.js";

const XLSX_MAIN_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";

function wordOutput(pdfBytes?: number): ConvertOfficeOutput {
  return {
    ...createConvertOutput(pdfBytes === undefined ? {} : { pdf: new ArrayBuffer(pdfBytes) }),
    cleanPackage: new Uint8Array([1, 2, 3]).buffer,
    docxTextLength: 10,
    docxFigureText: false,
  };
}

type Convert = (input: ConvertOfficeInput, ctx: EngineContext) => Promise<ConvertOfficeOutput>;

function setup(convertImpl: Convert = () => Promise.resolve(wordOutput())) {
  const { bus, engines, orchestrator } = createOfficeOrchestrator();
  // El mock compartido termina la detección de "doc-1": acá entran varios documentos.
  vi.spyOn(engines.ner, "processPages").mockImplementation(async (inputs) => {
    const documentId = inputs[0]!.documentId;
    bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId,
      occurrenceCount: 0,
      durationMs: 1,
    });
    await engines.grouping.finishSession(documentId);
    return [];
  });
  const convert = vi.spyOn(engines.convert, "convertOffice").mockImplementation(convertImpl);
  const align = vi
    .spyOn(engines.convert, "alignDocx")
    .mockImplementation(() =>
      Promise.resolve({ alignment: new Uint8Array([4]).buffer, extraPageCount: 0 }),
    );
  const pdf = vi.spyOn(engines.pdf, "process").mockImplementation((input) =>
    Promise.resolve(
      createPdfEngineOutput({
        document: createDocument({
          id: input.documentId,
          sourceFormat: "docx",
          pages: [createPage({ index: 0 })],
          pageCount: 1,
        }),
      }),
    ),
  );
  const pools = (orchestrator as unknown as { pools: { disposePool(n: string): void } }).pools;
  const disposed = vi.spyOn(pools, "disposePool");
  const progress: Array<[string, number, number]> = [];
  bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (p) => {
    if (p.stage === PipelineStage.Importing) progress.push([p.documentId, p.current, p.total]);
  });
  const failed = vi.fn();
  bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failed);
  const converted = (): string[] => convert.mock.calls.map(([input]) => input.documentId);
  const prepared = (): string[] => [...orchestrator["wordBatch"]["prepared"].keys()];
  return {
    bus,
    orchestrator,
    convert,
    align,
    pdf,
    disposed,
    progress,
    failed,
    converted,
    prepared,
  };
}

function waiting(
  documentId: string,
  buffer: () => Promise<ArrayBuffer> = () => officeZip(DOCX_MAIN_TYPE),
  sizeBytes = 100,
) {
  return { documentId, sizeBytes, read: vi.fn(buffer) };
}

async function importWord(
  orchestrator: ReturnType<typeof setup>["orchestrator"],
  documentId: string,
  waitingWords?: ReadonlyArray<WaitingWord>,
): Promise<void> {
  await orchestrator.importDocument(
    createImportInput({
      documentId,
      name: "carta.docx",
      buffer: await officeZip(DOCX_MAIN_TYPE),
      ...(waitingWords !== undefined ? { waitingWords } : {}),
    }),
  );
}

/** Un `convert-office` que no termina hasta que se lo suelta, y que ve la cancelación. */
function gatedConvert(gatedId: string) {
  const gate = createDeferred<void>();
  const impl: Convert = async (input, ctx) => {
    if (input.documentId === gatedId) {
      await new Promise<void>((resolve, reject) => {
        ctx.abortSignal.addEventListener("abort", () => reject(new CancelledError(gatedId)), {
          once: true,
        });
        void gate.promise.then(resolve);
      });
    }
    return wordOutput();
  };
  return { impl, release: () => gate.resolve() };
}

describe("Orchestrator — los Word en lote (ADR-260)", () => {
  it("waiting Words are converted with one LibreOffice start and imported without converting (ADR-260)", async () => {
    const s = setup();
    const words = [waiting("w-1"), waiting("w-2")];
    const foreign: string[] = [];
    for (const event of [
      EngineEvents.DOCUMENT_IMPORTED,
      EngineEvents.PIPELINE_STAGE_CHANGED,
      EngineEvents.PIPELINE_PROGRESS,
    ]) {
      s.bus.on(EventChannel.Pipeline, event, (p) => {
        if ((p as { documentId: string }).documentId !== "doc-1") foreign.push(event);
      });
    }

    await importWord(s.orchestrator, "doc-1", words);

    expect(s.converted()).toEqual(["doc-1", "w-1", "w-2"]);
    expect(s.convert.mock.calls.map(([input]) => input.keepOfficeOpen)).toEqual([true, true, true]);
    expect(foreign).toEqual([]);
    expect(s.progress).toEqual([
      ["doc-1", 0, 3],
      ["doc-1", 1, 3],
      ["doc-1", 2, 3],
      ["doc-1", 3, 3],
    ]);
    // El pool se termina antes de `Extracting`, y `align-docx` corre en uno nuevo.
    expect(s.disposed.mock.invocationCallOrder[0]).toBeLessThan(s.pdf.mock.invocationCallOrder[0]!);
    expect(() => s.orchestrator.getState("w-1")).toThrow();
    expect(s.prepared()).toEqual(["w-1", "w-2"]);

    await importWord(s.orchestrator, "w-1", [words[1]!]);

    expect(s.convert).toHaveBeenCalledTimes(3);
    expect(s.align.mock.calls[1]?.[0].documentId).toBe("w-1");
    expect(s.orchestrator.getState("w-1").stage).toBe(PipelineStage.Ready);
    expect(s.orchestrator["documents"].get("w-1")?.docxUnavailable).toBeUndefined();
    expect(s.prepared()).toEqual(["w-2"]);
    // El ya preparado no se vuelve a leer.
    expect(words[1]!.read).toHaveBeenCalledTimes(1);

    // Por el worker: la marca viaja en el payload.
    const harness = createConvertWorkerHarness({ kind: "completed", result: wordOutput() });
    const remote = createOfficeOrchestrator({ harness });
    await importWord(remote.orchestrator, "doc-1", [waiting("w-1")]);
    const runs = harness.runs().filter((run) => run.jobType === "convert-office");
    expect(runs.map((run) => (run.payload as ConvertOfficeInput).keepOfficeOpen)).toEqual([
      true,
      true,
    ]);
  });

  it("a heavy, protected or non-Word file stays out of the batch (ADR-260)", async () => {
    const s = setup();
    const heavy = waiting("heavy", undefined, WORD_BATCH_MAX_FILE_BYTES + 1);
    const grown = waiting("grown", () =>
      Promise.resolve(new ArrayBuffer(WORD_BATCH_MAX_FILE_BYTES + 1)),
    );
    const locked = waiting("locked", () =>
      Promise.resolve(buildOle(["EncryptionInfo", "EncryptedPackage"])),
    );
    const excel = waiting("excel", () => officeZip(XLSX_MAIN_TYPE));
    const pdfFile = waiting("pdf", () =>
      Promise.resolve(new TextEncoder().encode("%PDF-1.7").buffer),
    );
    const limit = waiting("limit", undefined, WORD_BATCH_MAX_FILE_BYTES);

    await importWord(s.orchestrator, "doc-1", [heavy, grown, locked, excel, pdfFile, limit]);

    expect(s.converted()).toEqual(["doc-1", "limit"]);
    expect(heavy.read).not.toHaveBeenCalled();
    expect(s.prepared()).toEqual(["limit"]);
    expect(s.progress.at(-1)).toEqual(["doc-1", 2, 2]);
    expect(s.failed).not.toHaveBeenCalled();

    // Sin ninguno que pueda entrar es el camino de siempre.
    await importWord(s.orchestrator, "solo", [heavy, waiting("limit")]);
    expect(s.convert.mock.calls.at(-1)?.[0].keepOfficeOpen).toBeUndefined();

    // Un turno que no es un Word de poco peso no arma lote.
    const other = waiting("other");
    await s.orchestrator.importDocument(
      createImportInput({
        documentId: "hoja",
        buffer: await officeZip(XLSX_MAIN_TYPE),
        waitingWords: [other],
      }),
    );
    expect(other.read).not.toHaveBeenCalled();
  });

  it("the batch stops at its limits and always ends the pool (ADR-260)", async () => {
    const many = setup();
    const words = Array.from({ length: 25 }, (_, i) => waiting(`w-${i}`));
    await importWord(many.orchestrator, "doc-1", words);
    expect(many.convert).toHaveBeenCalledTimes(20);
    expect(words[19]!.read).not.toHaveBeenCalled();
    expect(many.progress.at(-1)).toEqual(["doc-1", 20, 20]);

    // Los resultados en espera: al pasar los 64 MB el lote se cierra.
    const heavy = setup((input) =>
      Promise.resolve(wordOutput(input.documentId === "doc-1" ? undefined : 40 * 1024 * 1024)),
    );
    const three = [waiting("w-1"), waiting("w-2"), waiting("w-3")];
    await importWord(heavy.orchestrator, "doc-1", three);
    expect(heavy.converted()).toEqual(["doc-1", "w-1", "w-2"]);
    expect(three[2]!.read).not.toHaveBeenCalled();
    expect(heavy.progress.at(-1)).toEqual(["doc-1", 3, 3]);
    expect(heavy.disposed.mock.calls[0]).toEqual(["convert"]);

    // Un Worker o un LibreOffice muertos cortan el lote; los preparados quedan.
    for (const error of [
      new WorkerCrashedError("se cayó", {}),
      new ConvertTimeoutError(undefined, 10),
      EngineError.deserialize(new ConvertTimeoutError(undefined, 10).serialize()),
    ]) {
      const s = setup((input) =>
        input.documentId === "w-2" ? Promise.reject(error) : Promise.resolve(wordOutput()),
      );
      const list = [waiting("w-1"), waiting("w-2"), waiting("w-3")];
      await importWord(s.orchestrator, "doc-1", list);
      expect(list[2]!.read).not.toHaveBeenCalled();
      expect(s.prepared()).toEqual(["w-1"]);
      expect(s.disposed).toHaveBeenCalledWith("convert");
      expect(s.disposed.mock.invocationCallOrder[0]).toBeLessThan(
        s.pdf.mock.invocationCallOrder[0]!,
      );
      expect(s.failed).not.toHaveBeenCalled();
      expect(s.orchestrator.getState("doc-1").stage).toBe(PipelineStage.Ready);
    }
  });

  it("a waiting Word that fails is converted in its turn (ADR-260)", async () => {
    const s = setup((input) =>
      input.documentId === "w-1"
        ? Promise.reject(new OfficeConvertFailedError("load", "no abre"))
        : Promise.resolve(wordOutput()),
    );
    const unreadable = waiting("w-2", () => Promise.reject(new Error("no se pudo leer")));
    await importWord(s.orchestrator, "doc-1", [waiting("w-1"), unreadable, waiting("w-3")]);
    expect(s.failed).not.toHaveBeenCalled();
    expect(s.prepared()).toEqual(["w-3"]);
    expect(s.disposed).toHaveBeenCalledWith("convert");

    await importWord(s.orchestrator, "w-1");
    expect(s.converted()).toEqual(["doc-1", "w-1", "w-3", "w-1"]);
    expect(s.failed).toHaveBeenCalledTimes(1);
    expect(s.orchestrator.getState("w-1").errors[0]?.code).toBe(
      EngineErrorCode.OFFICE_CONVERT_FAILED,
    );

    // Si falla el del turno, no se prepara ninguno.
    const turn = setup(() => Promise.reject(new OfficeConvertFailedError("load", "no abre")));
    const after = waiting("w-1");
    await importWord(turn.orchestrator, "doc-1", [after]);
    expect(turn.failed).toHaveBeenCalledTimes(1);
    expect(after.read).not.toHaveBeenCalled();
    expect(turn.prepared()).toEqual([]);
    expect(turn.disposed).toHaveBeenCalledWith("convert");
  });

  it("cancelling or closing stops the batch and releases what is prepared (ADR-260)", async () => {
    // Cerrar el que se está convirtiendo descarta su resultado; el ya cerrado se saltea.
    const gate = gatedConvert("w-1");
    const s = setup(gate.impl);
    const words = [waiting("w-1"), waiting("w-2"), waiting("w-3")];
    const closing = importWord(s.orchestrator, "doc-1", words);
    await vi.waitFor(() => expect(s.converted()).toContain("w-1"));
    await s.orchestrator.closeDocument("w-1");
    await s.orchestrator.closeDocument("w-2");
    gate.release();
    await closing;
    expect(words[1]!.read).not.toHaveBeenCalled();
    expect(s.prepared()).toEqual(["w-3"]);
    // Cerrar uno que solo está preparado lo suelta, sin error.
    await s.orchestrator.closeDocument("w-3");
    expect(s.prepared()).toEqual([]);

    // Cancelar corta el lote y conserva los preparados.
    const second = gatedConvert("w-2");
    const c = setup(second.impl);
    const list = [waiting("w-1"), waiting("w-2"), waiting("w-3")];
    const cancelled = importWord(c.orchestrator, "doc-1", list);
    await vi.waitFor(() => expect(c.converted()).toContain("w-2"));
    await c.orchestrator.cancel("doc-1");
    await cancelled;
    expect(list[2]!.read).not.toHaveBeenCalled();
    expect(c.prepared()).toEqual(["w-1"]);
    expect(c.disposed).toHaveBeenCalledWith("convert");
    expect(c.pdf).not.toHaveBeenCalled();
    expect(c.orchestrator.getState("doc-1").stage).toBe(PipelineStage.Cancelled);
    await c.orchestrator.dispose();
    expect(c.prepared()).toEqual([]);

    // Tampoco se espera a un `read()` colgado.
    const r = setup();
    const hung = waiting("w-1", () => new Promise<ArrayBuffer>(() => undefined));
    const reading = importWord(r.orchestrator, "doc-1", [hung]);
    await vi.waitFor(() => expect(hung.read).toHaveBeenCalled());
    await r.orchestrator.cancel("doc-1");
    await reading;
    expect(r.converted()).toEqual(["doc-1"]);

    // La pausa no corta el que se está convirtiendo y frena al siguiente.
    const third = gatedConvert("w-1");
    const p = setup(third.impl);
    const paused = [waiting("w-1"), waiting("w-2")];
    const pausing = importWord(p.orchestrator, "doc-1", paused);
    await vi.waitFor(() => expect(p.converted()).toContain("w-1"));
    p.orchestrator.setAnalysisPaused("doc-1", true);
    third.release();
    await vi.waitFor(() => expect(p.prepared()).toEqual(["w-1"]));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(paused[1]!.read).not.toHaveBeenCalled();
    p.orchestrator.setAnalysisPaused("doc-1", false);
    await pausing;
    expect(p.prepared()).toEqual(["w-1", "w-2"]);

    // `dispose` en pleno lote: no lee ni prepara nada más.
    const fourth = gatedConvert("w-1");
    const d = setup(fourth.impl);
    const rest = [waiting("w-1"), waiting("w-2")];
    const disposing = importWord(d.orchestrator, "doc-1", rest);
    await vi.waitFor(() => expect(d.converted()).toContain("w-1"));
    await d.orchestrator.dispose();
    await disposing;
    expect(rest[1]!.read).not.toHaveBeenCalled();
    expect(d.prepared()).toEqual([]);
  });
});
