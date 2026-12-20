import { PipelineStage, type ImportDocumentInput } from "@anonly/anonymization-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  closeTab,
  enqueueDocuments,
  pauseQueue,
  selectDocument,
} from "../core-adapter/documentQueue.js";
import { useDocumentStore } from "../store/document.store.js";
import { useDocumentTabs } from "../store/documentTabs.js";
import { usePipelineStore } from "../store/pipeline.store.js";
import { useViewerStore } from "../store/viewer.store.js";

const mocks = vi.hoisted(() => ({
  importDocument: vi.fn<(input: ImportDocumentInput) => Promise<void>>(),
  suspendPreview: vi.fn(async (_id: string): Promise<void> => undefined),
  resumePreview: vi.fn(async (_id: string): Promise<void> => undefined),
  getPageSize: vi.fn(() => ({ width: 600, height: 800 })),
  closeDocument: vi.fn(async (_id: string) => undefined),
  recreate: vi.fn(),
}));

vi.mock("../core-adapter/index.js", () => {
  const core = { orchestrator: mocks };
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

function complete({ documentId, name }: ImportDocumentInput) {
  const tab = currentTurn();
  expect(tab.id).toBe(documentId);
  useDocumentStore.forTab(tab).setState({ id: documentId, name });
  usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Ready });
  return Promise.resolve();
}

afterEach(() => {
  useDocumentTabs.setState(useDocumentTabs.getInitialState());
  vi.resetAllMocks();
});

describe("cola de documentos", () => {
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
    selectDocument(failed);
    expect(useDocumentStore.getState().name).toBe("válido.pdf");
    expect(mocks.importDocument).toHaveBeenCalledTimes(1);
  });
});
