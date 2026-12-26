import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leavingCopy } from "../components/documents/leavingCopy.js";
import { isExported, unsavedDocuments } from "../components/documents/useOpenDocuments.js";
import { saveOutcomeCopy } from "../components/export/saveOutcomeCopy.js";
import {
  answerLeaving,
  listenShell,
  noteSaveClick,
  recordDownload,
  type ShellDownload,
} from "../core-adapter/shellBridge.js";
import { useDocumentStore } from "../store/document.store.js";
import { useDocumentsUi } from "../store/documentsUi.js";
import { useDocumentTabs, type DocumentTab } from "../store/documentTabs.js";
import { usePipelineStore } from "../store/pipeline.store.js";

import { makeOverview } from "./helpers/overviewFixtures.js";

// ADR-280 y ADR-281 §5: qué cuenta como guardado y cuándo se pregunta al cerrar.

const OVERVIEW = makeOverview();

function openTab(id: string, exported: number | null, saved: number | null): DocumentTab {
  const tab: DocumentTab = { id, name: `${id}.pdf`, scope: {} };
  useDocumentStore.forTab(tab).setState({ id, name: tab.name, overview: OVERVIEW });
  usePipelineStore.forTab(tab).setState({
    currentVersion: 1,
    exportedVersion: exported,
    savedVersion: saved,
    exportResult: exported === null ? null : { blobUrl: `blob:${id}`, sizeBytes: 1 },
  });
  useDocumentTabs.setState((state) => ({ tabs: [...state.tabs, tab] }));
  return tab;
}

function fakeShell() {
  let close = (): void => undefined;
  let done = (_: ShellDownload): void => undefined;
  const shell = {
    setUnsavedWork: vi.fn(),
    answerClose: vi.fn(),
    onCloseRequest: (listener: () => void) => {
      close = listener;
    },
    onDownloadDone: (listener: (download: ShellDownload) => void) => {
      done = listener;
    },
  };
  vi.stubGlobal("window", { anonlyShell: shell });
  return { shell, requestClose: () => close(), finish: (d: ShellDownload) => done(d) };
}

beforeEach(() => vi.stubGlobal("window", {}));

afterEach(() => {
  vi.unstubAllGlobals();
  useDocumentTabs.setState(useDocumentTabs.getInitialState(), true);
  useDocumentsUi.setState(useDocumentsUi.getInitialState(), true);
  useDocumentStore.forTab(null).getState().reset();
  usePipelineStore.forTab(null).getState().reset();
});

describe("el guardado", () => {
  it("solo un archivo escrito cuenta como exportado, y va al documento de esa copia", () => {
    const first = openTab("a", 1, null);
    const second = openTab("b", 1, null);

    recordDownload({ url: "blob:b", state: "cancelled", name: "b-anonimizado.pdf" });
    expect(isExported(second)).toBe(false);
    expect(usePipelineStore.forTab(second).getState().saveOutcome?.status).toBe("cancelled");

    recordDownload({ url: "blob:b", state: "interrupted", name: "b-anonimizado.pdf" });
    expect(usePipelineStore.forTab(second).getState().saveOutcome?.status).toBe("failed");

    recordDownload({ url: "blob:b", state: "completed", name: "b-anonimizado.pdf" });
    expect(isExported(second)).toBe(true);
    expect(isExported(first)).toBe(false);
  });

  it("una edición posterior deja de contarlo como exportado", () => {
    const tab = openTab("a", 1, 1);
    expect(isExported(tab)).toBe(true);
    usePipelineStore.forTab(tab).setState({ currentVersion: 2 });
    expect(isExported(tab)).toBe(false);
  });

  it("cancelar otro guardado no borra el que ya se hizo", () => {
    const tab = openTab("a", 1, null);
    recordDownload({ url: "blob:a", state: "completed", name: "a.pdf" });
    recordDownload({ url: "blob:a", state: "cancelled", name: "a.pdf" });
    expect(isExported(tab)).toBe(true);
    expect(usePipelineStore.forTab(tab).getState().saveOutcome?.status).toBe("saved");
  });

  it("la descarga de otra cosa no cambia ningún documento", () => {
    const tab = openTab("a", 1, null);
    recordDownload({ url: "blob:formatos", state: "completed", name: "formatos.json" });
    expect(usePipelineStore.forTab(tab).getState().saveOutcome).toBeNull();
  });

  it("en un navegador el clic cuenta como guardado; con el contenedor se espera su aviso", () => {
    const tab = openTab("a", 1, null);
    noteSaveClick("blob:a", "a.pdf");
    expect(isExported(tab)).toBe(true);

    const other = openTab("b", 1, null);
    fakeShell();
    noteSaveClick("blob:b", "b.pdf");
    expect(isExported(other)).toBe(false);
  });
});

describe("cerrar la aplicación", () => {
  it("cierra sin preguntar si todo lo revisado se exportó", () => {
    openTab("a", 1, 1);
    const { shell, requestClose } = fakeShell();
    listenShell();
    requestClose();
    expect(shell.answerClose).toHaveBeenCalledWith(true);
    expect(useDocumentsUi.getState().leaving).toBeNull();
  });

  it("pregunta si falta exportar, y contesta lo que se elija", () => {
    const tab = openTab("a", 1, null);
    const { shell, requestClose } = fakeShell();
    listenShell();
    requestClose();
    expect(shell.answerClose).not.toHaveBeenCalled();
    expect(useDocumentsUi.getState().leaving).toBe("close");
    expect(unsavedDocuments()).toEqual([tab]);

    answerLeaving(false, vi.fn());
    expect(shell.answerClose).toHaveBeenLastCalledWith(false);
    expect(useDocumentsUi.getState().leaving).toBeNull();
  });

  it("también ve el documento abierto sin lista, y no el que no terminó de analizarse", () => {
    useDocumentStore.forTab(null).setState({ id: "solo", name: "solo.pdf" });
    expect(unsavedDocuments()).toEqual([]);
    useDocumentStore.forTab(null).setState({ overview: OVERVIEW });
    expect(unsavedDocuments().map((tab) => tab.name)).toEqual(["solo.pdf"]);
  });

  it("le avisa al contenedor cuando se abre el primero y cuando se cierra el último", () => {
    const { shell } = fakeShell();
    listenShell();
    expect(shell.setUnsavedWork).toHaveBeenLastCalledWith(false);
    openTab("a", null, null);
    openTab("b", null, null);
    expect(shell.setUnsavedWork).toHaveBeenLastCalledWith(true);
    useDocumentTabs.setState({ tabs: [] });
    expect(shell.setUnsavedWork).toHaveBeenLastCalledWith(false);
    expect(shell.setUnsavedWork).toHaveBeenCalledTimes(3);
  });

  it("reiniciar para actualizar sigue solo si se acepta", () => {
    const update = vi.fn();
    useDocumentsUi.setState({ leaving: "update" });
    answerLeaving(false, update);
    expect(update).not.toHaveBeenCalled();
    useDocumentsUi.setState({ leaving: "update" });
    answerLeaving(true, update);
    expect(update).toHaveBeenCalledOnce();
  });
});

describe("los textos", () => {
  it("cerrar cuenta los documentos en singular y en plural", () => {
    expect(leavingCopy("close", 1).message).toBe(
      "Hay 1 documento sin exportar. Si cerrás, se pierden los cambios que hiciste.",
    );
    expect(leavingCopy("close", 2).message).toContain("Hay 2 documentos sin exportar.");
    expect(leavingCopy("update", 2).confirmLabel).toBe("Reiniciar");
  });

  it("dice «Se guardó» solo si se guardó", () => {
    expect(saveOutcomeCopy(null).title).toBe("La copia está lista");
    expect(saveOutcomeCopy({ status: "saved", name: "x.pdf" }).title).toBe("Se guardó x.pdf");
    expect(saveOutcomeCopy({ status: "cancelled", name: "x.pdf" }).detail).toContain(
      "Cerraste la ventana de guardar",
    );
    expect(saveOutcomeCopy({ status: "failed", name: "x.pdf" }).detail).toContain(
      "No se pudo escribir",
    );
  });
});
