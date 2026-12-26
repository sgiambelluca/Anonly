/**
 * Lo que el contenedor le cuenta a la interfaz sobre el guardado y el cierre
 * (ADR-280). En un navegador `window.anonlyShell` no está: el clic en
 * «Guardar» cuenta como guardado y no hay pregunta al cerrar.
 */

import { unsavedDocuments } from "../components/documents/useOpenDocuments.js";
import { useDocumentStore } from "../store/document.store.js";
import { useDocumentsUi } from "../store/documentsUi.js";
import { useDocumentTabs } from "../store/documentTabs.js";
import { usePipelineStore, type SaveOutcome } from "../store/pipeline.store.js";

export interface ShellDownload {
  readonly url: string;
  /** El `state` de `DownloadItem`: `completed`, `cancelled` o `interrupted`. */
  readonly state: string;
  readonly name: string;
}

export interface AnonlyShell {
  onConvertFiles(
    listener: (entries: readonly { readonly token: string; readonly name: string }[]) => void,
  ): void;
  readConvertFile(
    token: string,
  ): Promise<{ readonly name: string; readonly bytes: Uint8Array } | null>;
  setUnsavedWork(unsaved: boolean): void;
  onCloseRequest(listener: () => void): void;
  answerClose(accepted: boolean): void;
  onDownloadDone(listener: (download: ShellDownload) => void): void;
  /** El nombre de la carpeta, o `null` si se canceló. */
  chooseSaveFolder(): Promise<string | null>;
  endSaveFolder(): void;
}

declare global {
  interface Window {
    /** Lo pone el contenedor; en un navegador no está. */
    readonly anonlyShell?: AnonlyShell;
  }
}

const STATUS_BY_STATE: Readonly<Record<string, SaveOutcome["status"]>> = {
  completed: "saved",
  cancelled: "cancelled",
};

/** Anota el resultado en el documento de esa copia. Una descarga de otra cosa no cambia nada. */
export function recordDownload({ url, state, name }: ShellDownload): void {
  const { tabs } = useDocumentTabs.getState();
  for (const tab of [...tabs, null]) {
    const store = usePipelineStore.forTab(tab);
    const { exportResult, exportedVersion, saveOutcome } = store.getState();
    if (exportResult?.blobUrl !== url) continue;
    const status = STATUS_BY_STATE[state] ?? "failed";
    // Cancelar «Guardar de nuevo» no cambia que la copia ya se guardó.
    if (status === "cancelled" && saveOutcome?.status === "saved") return;
    store.setState({
      saveOutcome: { status, name },
      ...(status === "saved" ? { savedVersion: exportedVersion } : {}),
    });
    return;
  }
}

/** El clic en «Guardar»: con el contenedor, el resultado llega después. */
export function noteSaveClick(url: string, name: string): void {
  if (window.anonlyShell === undefined) recordDownload({ url, state: "completed", name });
}

/** Contesta la pregunta de cierre, o sigue con la actualización que la abrió. */
export function answerLeaving(accepted: boolean, update: () => void): void {
  const { leaving } = useDocumentsUi.getState();
  useDocumentsUi.setState({ leaving: null });
  if (leaving === "close") window.anonlyShell?.answerClose(accepted);
  else if (leaving === "update" && accepted) update();
}

export function listenShell(): void {
  const shell = window.anonlyShell;
  if (shell === undefined) return;
  shell.onDownloadDone(recordDownload);
  shell.onCloseRequest(() => {
    if (unsavedDocuments().length === 0) shell.answerClose(true);
    else useDocumentsUi.setState({ leaving: "close" });
  });

  const single = useDocumentStore.forTab(null);
  let reported: boolean | null = null;
  function report(): void {
    const open = useDocumentTabs.getState().tabs.length > 0 || single.getState().id !== null;
    if (open === reported) return;
    reported = open;
    shell?.setUnsavedWork(open);
  }
  useDocumentTabs.subscribe(report);
  single.subscribe(report);
  report();
}
