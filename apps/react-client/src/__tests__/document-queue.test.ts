import {
  EngineEvents,
  EventChannel,
  PipelineStage,
  type ImportDocumentInput,
} from "@anonly/anonymization-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cancelQueuedDocument,
  closeTab,
  enqueueDocuments,
  movePendingDocument,
  pauseAnalysis,
  pauseQueue,
  pauseWork,
  removePendingDocument,
  retryQueuedDocument,
  selectDocument,
  trackSingleTurn,
} from "../core-adapter/documentQueue.js";
import { useDocumentStore } from "../store/document.store.js";
import { useDocumentTabs } from "../store/documentTabs.js";
import { usePipelineStore } from "../store/pipeline.store.js";
import { useViewerStore } from "../store/viewer.store.js";

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  setAnalysisPaused: vi.fn(() => true),
  retryWithPassword: vi.fn(async (_id: string, _password: string): Promise<void> => undefined),
  importDocument: vi.fn<(input: ImportDocumentInput) => Promise<void>>(),
  suspendPreview: vi.fn(async (_id: string): Promise<void> => undefined),
  resumePreview: vi.fn(async (_id: string): Promise<void> => undefined),
  getPageSize: vi.fn(() => ({ width: 600, height: 800 })),
  closeDocument: vi.fn(async (_id: string): Promise<void> => undefined),
  recreate: vi.fn(),
}));

vi.mock("../core-adapter/index.js", () => {
  const core = { orchestrator: mocks, bus: { emit: mocks.emit } };
  return {
    getCore: () => core,
    getCoreWhenReady: async () => core,
    recreateCoreIfOverridesChanged: mocks.recreate,
  };
});

function currentTurn() {
  const { running } = useDocumentTabs.getState();
  if (!running) throw new Error("Falta el turno de análisis");
  return running;
}

function gate() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function tabAt(index: number) {
  const tab = useDocumentTabs.getState().tabs[index];
  if (!tab) throw new Error("Falta una pestaña de prueba");
  return tab;
}

function files(count: number) {
  return Array.from({ length: count }, (_, index) => new File([String(index)], "igual.pdf"));
}

function complete({ documentId, name }: ImportDocumentInput) {
  const tab = currentTurn();
  expect(tab.id).toBe(documentId);
  useDocumentStore.forTab(tab).setState({ id: documentId, name });
  usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Ready });
  return Promise.resolve();
}

afterEach(() => {
  useDocumentTabs.setState(useDocumentTabs.getInitialState());
  useDocumentStore.forTab(null).getState().reset();
  usePipelineStore.forTab(null).getState().reset();
  vi.resetAllMocks();
});

describe("cola de documentos", () => {
  it.each([PipelineStage.Exporting, PipelineStage.Failed, PipelineStage.Grouping])(
    "agregar otro con el único documento ya revisado en %s no lo cierra (ADR-256 §7)",
    async (stage) => {
      mocks.importDocument.mockImplementation(complete);
      const overview = { pages: [], entityCount: 0 } as never;
      useDocumentStore.forTab(null).setState({ id: "revisado", name: "a.pdf", overview });
      usePipelineStore.forTab(null).setState({ stage });
      enqueueDocuments(files(1));
      await vi.waitFor(() => expect(mocks.importDocument).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
      expect(mocks.closeDocument).not.toHaveBeenCalled();
      expect(useDocumentTabs.getState().selected?.id).toBe("revisado");
    },
  );

  it("si falla el cierre de un análisis fallido, la cola sigue con el próximo", async () => {
    mocks.importDocument.mockImplementation(complete).mockImplementationOnce(({ documentId }) => {
      useDocumentStore.forTab(currentTurn()).setState({ id: documentId });
      usePipelineStore.forTab(currentTurn()).setState({ stage: PipelineStage.Failed });
      return Promise.resolve();
    });
    mocks.closeDocument.mockRejectedValueOnce(new Error("sin worker"));
    enqueueDocuments(files(2));
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(tabAt(1)));
  });

  it("deshacer el quitar del único en espera conserva la pausa", async () => {
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments(files(2));
    pauseQueue(true);
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(tabAt(0)));
    const undo = removePendingDocument(tabAt(1));
    expect(useDocumentTabs.getState().paused).toBe(false);
    undo?.();
    expect(useDocumentTabs.getState().paused).toBe(true);
    expect(mocks.importDocument).toHaveBeenCalledOnce();
  });

  it("la pausa del análisis es independiente del próximo turno y se limpia al pedir clave", async () => {
    const wait = gate();
    mocks.importDocument
      .mockImplementation(complete)
      .mockImplementationOnce(async ({ documentId }) => {
        useDocumentStore.forTab(currentTurn()).setState({ id: documentId });
        usePipelineStore.forTab(currentTurn()).setState({ stage: PipelineStage.Extracting });
        await wait.promise;
      });
    enqueueDocuments(files(2));
    const a = currentTurn(),
      b = tabAt(1);
    expect(pauseAnalysis(a, true)).toBe(false);
    await vi.waitFor(() => expect(mocks.importDocument).toHaveBeenCalledOnce());
    pauseQueue(true);
    expect(pauseAnalysis(b, true)).toBe(false);
    expect(pauseAnalysis(a, true)).toBe(true);
    expect(useDocumentTabs.getState().pausedAnalysis).toBe(a);
    wait.release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().pausedAnalysis).toBeNull());
    expect(mocks.setAnalysisPaused.mock.calls).toEqual([
      [a.id, true],
      [a.id, false],
    ]);
    expect(pauseAnalysis(a, true)).toBe(false);
    expect(cancelQueuedDocument(a)).toBe(true);
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(useDocumentTabs.getState().paused).toBe(true);
    pauseQueue(false);
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(b));
  });

  it("mueve en ambos sentidos solo pendientes y conserva el nuevo orden al reanudar", async () => {
    const firstGate = gate();
    mocks.importDocument.mockImplementation(complete).mockImplementationOnce(async (input) => {
      await firstGate.promise;
      await complete(input);
    });
    enqueueDocuments(files(4));
    const a = tabAt(0),
      b = tabAt(1),
      c = tabAt(2),
      d = tabAt(3);
    expect(movePendingDocument(a, d)).toBe(false);
    expect(movePendingDocument(d, a)).toBe(false);
    expect(movePendingDocument(b, b)).toBe(false);
    expect(movePendingDocument(b, d)).toBe(true);
    expect(useDocumentTabs.getState().tabs).toEqual([a, c, d, b]);
    pauseQueue(true);
    firstGate.release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(a));
    expect(movePendingDocument(d, c)).toBe(true);
    expect(useDocumentTabs.getState().pending.map((item) => item.tab)).toEqual([d, c, b]);
    expect(useDocumentTabs.getState().tabs).toEqual([a, d, c, b]);
    expect(movePendingDocument(a, b)).toBe(false);
    expect(cancelQueuedDocument(a)).toBe(false);
    expect(mocks.importDocument).toHaveBeenCalledTimes(1);
    pauseQueue(false);
    expect(movePendingDocument(d, b)).toBe(false);
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(mocks.importDocument.mock.calls.map(([input]) => input.documentId)).toEqual([
      a.id,
      d.id,
      c.id,
      b.id,
    ]);
    expect(useDocumentTabs.getState().selected).toBe(a);
  });

  it("descarta una lectura tardía y no lee el pendiente cancelado", async () => {
    const [first, second, third] = files(3);
    if (!first || !second || !third) throw new Error("Faltan archivos");
    const reading = gate();
    vi.spyOn(first, "arrayBuffer").mockImplementation(async () => {
      await reading.promise;
      return new ArrayBuffer(5);
    });
    const read = vi.spyOn(second, "arrayBuffer");
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments([first, second, third]);
    const a = tabAt(0),
      b = tabAt(1),
      c = tabAt(2);
    expect(cancelQueuedDocument(b)).toBe(true);
    expect(cancelQueuedDocument(b)).toBe(false);
    expect(movePendingDocument(c, b)).toBe(false);
    expect(cancelQueuedDocument(a)).toBe(true);
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(c));
    reading.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(read).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.importDocument.mock.calls.map(([input]) => input.documentId)).toEqual([c.id]);
    expect(useDocumentTabs.getState().tabs).toEqual([c]);
  });

  it("cancela solo el turno en segundo plano y espera la operación y su cierre", async () => {
    const analysis = gate(),
      closing = gate();
    mocks.importDocument
      .mockImplementation(complete)
      .mockImplementationOnce(complete)
      .mockImplementationOnce(async ({ documentId }) => {
        const tab = currentTurn();
        useDocumentStore.forTab(tab).setState({ id: documentId });
        usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Detecting });
        await analysis.promise;
      });
    mocks.closeDocument.mockImplementationOnce(() => closing.promise);
    enqueueDocuments(files(3));
    const a = tabAt(0),
      b = tabAt(1),
      c = tabAt(2);
    await vi.waitFor(() => expect(mocks.importDocument).toHaveBeenCalledTimes(2));
    useViewerStore.getState().setZoom(2);
    expect(cancelQueuedDocument(b)).toBe(true);
    expect(cancelQueuedDocument(b)).toBe(false);
    closeTab(b);
    expect(mocks.emit).toHaveBeenCalledExactlyOnceWith(
      EventChannel.Pipeline,
      EngineEvents.CANCEL_REQUESTED,
      { documentId: b.id },
    );
    expect(mocks.closeDocument).not.toHaveBeenCalled();
    expect(useDocumentTabs.getState().cancelling).toBe(b);
    analysis.release();
    await vi.waitFor(() => expect(mocks.closeDocument).toHaveBeenCalledExactlyOnceWith(b.id));
    expect(currentTurn()).toBe(b);
    expect(mocks.importDocument).toHaveBeenCalledTimes(2);
    pauseQueue(true);
    closing.release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(useDocumentTabs.getState().tabs).toEqual([a, c]);
    expect(useDocumentTabs.getState().selected).toBe(a);
    expect(useDocumentTabs.getState().cancelling).toBeNull();
    expect(useViewerStore.getState().zoom).toBe(2);
    expect(mocks.importDocument).toHaveBeenCalledTimes(2);
    pauseQueue(false);
    await vi.waitFor(() =>
      expect(usePipelineStore.forTab(c).getState().stage).toBe(PipelineStage.Ready),
    );
    expect(mocks.importDocument).toHaveBeenCalledTimes(3);
  });

  it("cierra el turno que espera una contraseña e ignora un reintento tardío", async () => {
    mocks.importDocument
      .mockImplementation(complete)
      .mockImplementationOnce(async ({ documentId }) => {
        useDocumentStore.forTab(currentTurn()).setState({ id: documentId });
        usePipelineStore.forTab(currentTurn()).setState({ stage: PipelineStage.Extracting });
      });
    enqueueDocuments(files(2));
    const a = tabAt(0),
      b = tabAt(1);
    await vi.waitFor(() => expect(useDocumentStore.forTab(a).getState().id).toBe(a.id));
    closeTab(a);
    await retryQueuedDocument(a, "clave");
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(b));
    expect(mocks.retryWithPassword).not.toHaveBeenCalled();
    expect(mocks.closeDocument).toHaveBeenCalledExactlyOnceWith(a.id);
    expect(useDocumentTabs.getState().tabs).toEqual([b]);
  });

  it("no lee el siguiente archivo hasta el fin del turno y la reanudación", async () => {
    const file = new File(["a"], "igual.pdf");
    const next = new File(["b"], "igual.pdf");
    const read = vi.spyOn(next, "arrayBuffer");
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments([file, next]);
    const first = currentTurn();
    const second = useDocumentTabs.getState().tabs[1];
    if (!second) throw new Error("Falta la segunda pestaña");
    pauseQueue(true);
    selectDocument(second);
    expect(useDocumentTabs.getState().selected).toBeNull();
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(first));
    expect(read).not.toHaveBeenCalled();
    useViewerStore.getState().setZoom(2);
    pauseQueue(false);
    pauseQueue(false);
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(read).toHaveBeenCalledTimes(1);
    expect(first.id).not.toBe(second.id);
    expect(useDocumentStore.getState().id).toBe(first.id);
    selectDocument(second);
    expect(useDocumentStore.getState().id).toBe(second.id);
    expect(useViewerStore.getState().zoom).not.toBe(2);
    await vi.waitFor(() => expect(useDocumentTabs.getState().restoring).toBeNull());
    closeTab(second);
    expect(useViewerStore.getState().zoom).toBe(2);
    expect(mocks.recreate).not.toHaveBeenCalled();
    closeTab(first);
    expect(mocks.recreate).toHaveBeenCalledTimes(1);
    expect(useDocumentTabs.getState().tabs).toHaveLength(0);
  });

  it("difiere las vistas, descarta la menos reciente y espera la descarga antes de volver", async () => {
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments(["a", "b", "c"].map((name) => new File([name], name + ".pdf")));
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    const [a, b, c] = useDocumentTabs.getState().tabs;
    if (!a || !b || !c) throw new Error("Faltan documentos");
    expect(mocks.importDocument.mock.calls.map(([input]) => input.deferPreview)).toEqual([
      false,
      true,
      true,
    ]);
    expect(mocks.suspendPreview.mock.calls).toEqual([[b.id], [c.id]]);
    const viewer = useViewerStore.forTab(a);
    viewer.getState().setPage(2);
    viewer.getState().setZoom(2);
    viewer.getState().setPreview(2, "original", "blob:test");
    selectDocument(b);
    await vi.waitFor(() => expect(useDocumentTabs.getState().restoring).toBeNull());
    expect(viewer.getState().previewByPage.original.size).toBe(1);
    let release = () => {};
    mocks.suspendPreview.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    selectDocument(c);
    await vi.waitFor(() => expect(useDocumentTabs.getState().restoring).toBeNull());
    expect(viewer.getState().previewByPage.original.size).toBe(0);
    selectDocument(a);
    await Promise.resolve();
    expect(mocks.resumePreview).not.toHaveBeenCalledWith(a.id);
    release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().restoring).toBeNull());
    expect(mocks.resumePreview).toHaveBeenLastCalledWith(a.id);
    expect(viewer.getState()).toMatchObject({ currentPageIndex: 2, zoom: 2, suspended: false });
    expect(mocks.importDocument).toHaveBeenCalledTimes(3);
  });

  it("libera la vista pesada al salir y permite reintentar una restauración", async () => {
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments([new File(["a"], "a.pdf"), new File(["b"], "b.pdf")]);
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    const [a, b] = useDocumentTabs.getState().tabs;
    if (!a || !b) throw new Error("Faltan documentos");
    mocks.getPageSize.mockReturnValueOnce({ width: 5000, height: 5000 });
    useViewerStore.getState().setPreview(0, "original", "blob:test");
    mocks.resumePreview.mockRejectedValueOnce(new Error("Render"));
    selectDocument(b);
    await vi.waitFor(() => expect(useDocumentTabs.getState().restoring).toBe("failed"));
    expect(mocks.suspendPreview).toHaveBeenCalledWith(a.id);
    selectDocument(b);
    await vi.waitFor(() => expect(useDocumentTabs.getState().restoring).toBeNull());
    expect(mocks.resumePreview).toHaveBeenCalledTimes(2);
    expect(mocks.importDocument).toHaveBeenCalledTimes(2);
  });

  it("un fallo de lectura no corta la cola y quitar un pendiente evita leerlo", async () => {
    const bad = new File([], "vacío.pdf");
    vi.spyOn(bad, "arrayBuffer").mockRejectedValue(new Error("No disponible"));
    const removed = new File(["x"], "omitido.pdf");
    const read = vi.spyOn(removed, "arrayBuffer");
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments([bad, removed, new File(["y"], "válido.pdf")]);
    const failed = currentTurn();
    const waiting = useDocumentTabs.getState().pending[0];
    if (!waiting) throw new Error("Falta el pendiente");
    closeTab(waiting.tab);
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(read).not.toHaveBeenCalled();
    expect(usePipelineStore.forTab(failed).getState().stage).toBe(PipelineStage.Failed);
    // El fallo no cambia lo que se ve; el usuario lo abre para leer el motivo.
    expect(useDocumentStore.getState().name).toBe("válido.pdf");
    selectDocument(failed);
    expect(useDocumentTabs.getState().selected).toBe(failed);
    expect(mocks.importDocument).toHaveBeenCalledTimes(1);
  });

  it("si todo falló queda a la vista el motivo del primero", async () => {
    const bad = files(2);
    for (const file of bad)
      vi.spyOn(file, "arrayBuffer").mockRejectedValue(new Error("No disponible"));
    enqueueDocuments(bad);
    const first = tabAt(0);
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(first));
    closeTab(first);
    expect(useDocumentTabs.getState().selected).toBe(tabAt(0));
  });

  it("«Pausar» detiene el turno y la cola juntos, y «Reanudar» suelta los dos", async () => {
    const wait = gate();
    mocks.importDocument
      .mockImplementation(complete)
      .mockImplementationOnce(async ({ documentId, name }) => {
        const tab = currentTurn();
        useDocumentStore.forTab(tab).setState({ id: documentId, name });
        usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Detecting });
        await wait.promise;
        usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Ready });
      });
    enqueueDocuments(files(2));
    const a = tabAt(0),
      b = tabAt(1);
    await vi.waitFor(() => expect(useDocumentStore.forTab(a).getState().id).toBe(a.id));
    pauseWork(true);
    expect(useDocumentTabs.getState()).toMatchObject({ paused: true, pausedAnalysis: a });
    // El Core ya había pasado su último punto de pausa: termina, y la cola queda quieta.
    wait.release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(useDocumentTabs.getState()).toMatchObject({ paused: true, selected: a });
    expect(mocks.importDocument).toHaveBeenCalledTimes(1);
    pauseWork(false);
    await vi.waitFor(() =>
      expect(usePipelineStore.forTab(b).getState().stage).toBe(PipelineStage.Ready),
    );
    expect(useDocumentTabs.getState().paused).toBe(false);
  });

  it("«Pausar» antes de que el archivo entre al Core espera ahí", async () => {
    mocks.importDocument.mockImplementation(complete);
    enqueueDocuments(files(1));
    const a = tabAt(0);
    pauseWork(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.importDocument).not.toHaveBeenCalled();
    expect(useDocumentTabs.getState().running).toBe(a);
    pauseWork(false);
    await vi.waitFor(() => expect(useDocumentTabs.getState().selected).toBe(a));
  });

  it("«Pausar» sirve con un documento individual y no miente si el Core la rechaza", () => {
    pauseWork(true);
    expect(useDocumentTabs.getState().paused).toBe(false);
    useDocumentStore.forTab(null).setState({ id: "uno", name: "uno.pdf" });
    mocks.setAnalysisPaused.mockReturnValueOnce(false);
    pauseWork(true);
    expect(useDocumentTabs.getState().paused).toBe(false);
    mocks.setAnalysisPaused.mockReturnValue(true);
    pauseWork(true);
    expect(mocks.setAnalysisPaused).toHaveBeenLastCalledWith("uno", true);
    expect(useDocumentTabs.getState().paused).toBe(true);
  });

  it("agregar durante el primer análisis lo vuelve el turno en curso", async () => {
    const wait = gate();
    mocks.importDocument.mockImplementation(complete);
    useDocumentStore.forTab(null).setState({ id: "uno", name: "uno.pdf" });
    usePipelineStore.forTab(null).setState({ stage: PipelineStage.Detecting });
    void trackSingleTurn(wait.promise);
    enqueueDocuments(files(1));
    const first = tabAt(0);
    expect(useDocumentTabs.getState()).toMatchObject({ running: first, selected: null });
    expect(first).toMatchObject({ id: "uno", scope: null });
    expect(mocks.importDocument).not.toHaveBeenCalled();
    usePipelineStore.forTab(null).setState({ stage: PipelineStage.Ready });
    wait.release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(useDocumentTabs.getState().selected).toBe(first);
    expect(mocks.importDocument).toHaveBeenCalledTimes(1);
  });

  it("no agrega nada durante el reanálisis de un documento individual", () => {
    useDocumentStore.forTab(null).setState({ id: "uno", name: "uno.pdf" });
    usePipelineStore.forTab(null).setState({ reanalyzeInFlight: true });
    enqueueDocuments(files(1));
    expect(useDocumentTabs.getState().tabs).toEqual([]);
  });

  it("quitar uno en espera se deshace en su lugar", async () => {
    const wait = gate();
    mocks.importDocument.mockImplementation(async (input) => {
      await wait.promise;
      await complete(input);
    });
    enqueueDocuments(files(4));
    const { tabs, pending } = useDocumentTabs.getState();
    const second = tabAt(1);
    const undo = removePendingDocument(second);
    expect(useDocumentTabs.getState().tabs).not.toContain(second);
    undo?.();
    expect(useDocumentTabs.getState().tabs).toEqual(tabs);
    expect(useDocumentTabs.getState().pending).toEqual(pending);
    undo?.();
    expect(useDocumentTabs.getState().tabs).toHaveLength(4);
    expect(removePendingDocument(currentTurn())).toBeNull();
    // El siguiente también se fue: vuelve al final de los que esperan.
    const undoLast = removePendingDocument(second);
    closeTab(tabAt(1));
    closeTab(tabAt(1));
    undoLast?.();
    expect(useDocumentTabs.getState().pending.map(({ tab }) => tab)).toEqual([second]);
    wait.release();
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
  });

  it("con uno para revisar, un Word lleva la lista de los que esperan (ADR-260)", async () => {
    const second = gate();
    mocks.importDocument
      .mockImplementation(complete)
      .mockImplementationOnce(complete)
      .mockImplementationOnce(async (input) => {
        await second.promise;
        await complete(input);
      });
    const names = ["a.docx", "b.docx", "c.pdf", "D.DOCX", "e.docx"];
    enqueueDocuments(names.map((name) => new File([name], name)));
    const [, , , d, e] = useDocumentTabs.getState().tabs;
    await vi.waitFor(() => expect(mocks.importDocument).toHaveBeenCalledTimes(2));

    const [first, batch] = mocks.importDocument.mock.calls.map(([input]) => input);
    // Sin nada para revisar, el primero va solo.
    expect(first).not.toHaveProperty("waitingWords");
    expect(batch?.waitingWords?.map((word) => word.documentId)).toEqual([d!.id, e!.id]);
    expect(batch?.waitingWords?.[0]?.sizeBytes).toBe(6);
    const bytes = await batch!.waitingWords![0]!.read();
    expect(new TextDecoder().decode(bytes)).toBe("D.DOCX");

    // Quitar uno que espera suelta lo que el Core tenga preparado.
    removePendingDocument(e!);
    await vi.waitFor(() => expect(mocks.closeDocument).toHaveBeenCalledWith(e!.id));

    second.release();
    await vi.waitFor(() => expect(mocks.importDocument).toHaveBeenCalledTimes(4));
    const [, , pdf, last] = mocks.importDocument.mock.calls.map(([input]) => input);
    expect(pdf).not.toHaveProperty("waitingWords");
    expect(last).not.toHaveProperty("waitingWords");
  });

  it("anota qué pestaña espera la contraseña y cuáles ya se abrieron", async () => {
    mocks.importDocument
      .mockImplementation(complete)
      .mockImplementationOnce(complete)
      .mockImplementationOnce(async ({ documentId, name }) => {
        const tab = currentTurn();
        useDocumentStore.forTab(tab).setState({ id: documentId, name });
        usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Extracting });
      });
    enqueueDocuments(files(3));
    const a = tabAt(0),
      b = tabAt(1),
      c = tabAt(2);
    await vi.waitFor(() => expect(useDocumentTabs.getState().awaitingPassword).toBe(b));
    // Uno en segundo plano no cambia lo que se está revisando.
    expect(useDocumentTabs.getState()).toMatchObject({ selected: a, viewed: [a] });
    closeTab(b);
    await vi.waitFor(() =>
      expect(usePipelineStore.forTab(c).getState().stage).toBe(PipelineStage.Ready),
    );
    await vi.waitFor(() => expect(useDocumentTabs.getState().running).toBeNull());
    expect(useDocumentTabs.getState()).toMatchObject({ awaitingPassword: null, viewed: [a] });
    selectDocument(c);
    expect(useDocumentTabs.getState().viewed).toEqual([a, c]);
  });
});
