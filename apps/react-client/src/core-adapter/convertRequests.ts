/**
 * «Convertir con Anonly», el clic derecho de Windows (ADR-258 §7 y §12): el
 * contenedor manda nombres y tokens, y acá se pide el contenido de a un archivo.
 *
 * Con un documento abierto o una conversión en curso no se abre nada: quedan los
 * tokens esperando, y entran solos al volver a Inicio.
 */

import { showToast } from "../components/common/toast.js";
import { useConvertStore } from "../store/convert.store.js";
import { useDocumentStore } from "../store/document.store.js";
import { useDocumentTabs } from "../store/documentTabs.js";

import { addFiles, openConvertScreen } from "./fileTools.js";

interface ConvertEntry {
  readonly token: string;
  readonly name: string;
}

interface ShellFiles {
  onConvertFiles(listener: (entries: readonly ConvertEntry[]) => void): void;
  readConvertFile(
    token: string,
  ): Promise<{ readonly name: string; readonly bytes: Uint8Array } | null>;
}

declare global {
  interface Window {
    /** Lo pone el contenedor; en un navegador no está. */
    readonly anonlyShell?: ShellFiles;
  }
}

let waiting: readonly ConvertEntry[] = [];

function hasDocuments(): boolean {
  return (
    useDocumentTabs.getState().tabs.length > 0 ||
    useDocumentStore.forTab(null).getState().id !== null
  );
}

async function open(shell: ShellFiles): Promise<void> {
  if (waiting.length === 0 || hasDocuments()) return;
  if (useConvertStore.getState().phase === "running") return;
  const entries = waiting;
  waiting = [];
  if (!useConvertStore.getState().open) openConvertScreen();
  const unread: string[] = [];
  for (const { token, name } of entries) {
    const file = await shell.readConvertFile(token);
    if (file === null) unread.push(name);
    else await addFiles([new File([file.bytes as BlobPart], file.name)]);
  }
  if (unread.length === 0) return;
  showToast({
    title:
      unread.length === 1
        ? `No se pudo leer ${unread[0]}`
        : `No se pudieron leer ${unread.length} archivos`,
    description: unread.length === 1 ? "Puede que lo hayan movido." : unread.join(", "),
    tone: "error",
  });
}

export function listenConvertRequests(): void {
  const shell = window.anonlyShell;
  if (shell === undefined) return;
  const retry = () => void open(shell);
  useDocumentTabs.subscribe(retry);
  useDocumentStore.forTab(null).subscribe(retry);
  useConvertStore.subscribe(retry);
  shell.onConvertFiles((entries) => {
    waiting = [...waiting, ...entries];
    if (hasDocuments()) {
      showToast({
        title:
          waiting.length === 1
            ? `${waiting[0]?.name ?? ""} espera para convertirse`
            : `${waiting.length} archivos esperan para convertirse`,
        description: "Se abren cuando vuelvas a Inicio.",
        tone: "neutral",
      });
    }
    retry();
  });
}
