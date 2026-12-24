/**
 * «Convertir con Anonly», el clic derecho de Windows (ADR-258 §7 y §12): el
 * contenedor manda nombres y tokens, y acá se pide el contenido de a un archivo.
 *
 * Con un documento abierto no se abre nada: los archivos esperan y entran solos al
 * volver a Inicio. Con una conversión en curso, o un resultado a la vista, esperan
 * a que se vuelva a las opciones: sumarlos antes borraría lo que falta guardar.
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

interface WaitingFile {
  readonly name: string;
  /** El token sirve una sola vez: lo que ya se leyó queda leído. */
  readonly read: () => Promise<File | null>;
}

let waiting: readonly WaitingFile[] = [];
/** Sube al salir de la pantalla: lo que se estaba leyendo no entra en la siguiente. */
let visit = 0;

function hasDocuments(): boolean {
  return (
    useDocumentTabs.getState().tabs.length > 0 ||
    useDocumentStore.forTab(null).getState().id !== null
  );
}

function accepts(): boolean {
  return !hasDocuments() && useConvertStore.getState().phase === "choose";
}

async function open(): Promise<void> {
  if (waiting.length === 0 || !accepts()) return;
  const entries = waiting;
  waiting = [];
  if (!useConvertStore.getState().open) openConvertScreen();
  const current = visit;
  const unread: string[] = [];
  for (const [index, { name, read }] of entries.entries()) {
    const file = await read();
    // Salió de la pantalla: los que faltan no se abren.
    if (current !== visit) return;
    if (file === null) {
      unread.push(name);
      continue;
    }
    if (!accepts()) {
      const rest = entries.slice(index + 1);
      waiting = [{ name, read: () => Promise.resolve(file) }, ...rest, ...waiting];
      announceWaiting();
      break;
    }
    await addFiles([file]);
    if (current !== visit) return;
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

function announceWaiting(): void {
  showToast({
    title:
      waiting.length === 1
        ? `${waiting[0]?.name ?? ""} espera para convertirse`
        : `${waiting.length} archivos esperan para convertirse`,
    description: hasDocuments()
      ? "Se abren cuando vuelvas a Inicio."
      : "Se suman cuando termines con esta conversión.",
    tone: "neutral",
  });
}

async function readFrom(shell: ShellFiles, token: string): Promise<File | null> {
  const file = await shell.readConvertFile(token);
  return file === null ? null : new File([file.bytes as BlobPart], file.name);
}

export function listenConvertRequests(): void {
  const shell = window.anonlyShell;
  if (shell === undefined) return;
  const retry = () => void open();
  useDocumentTabs.subscribe(retry);
  useDocumentStore.forTab(null).subscribe(retry);
  useConvertStore.subscribe((state, previous) => {
    if (previous.open && !state.open) visit += 1;
    retry();
  });
  shell.onConvertFiles((entries) => {
    waiting = [
      ...waiting,
      ...entries.map(({ token, name }) => ({ name, read: () => readFrom(shell, token) })),
    ];
    if (!accepts()) announceWaiting();
    retry();
  });
}
