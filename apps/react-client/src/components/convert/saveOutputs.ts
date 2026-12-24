/**
 * Guardar lo que se convirtió (ADR-257 §4). Uno solo se baja como cualquier
 * export. Varios van a una carpeta que se elige una vez, sin pisar lo que haya.
 */

import { freeName, mimeOf } from "./convertModel.js";

export interface NamedOutput {
  readonly name: string;
  readonly bytes: ArrayBuffer;
}

// `lib.dom` no lo declara: solo existe en Chromium, que es donde corre la app.
declare global {
  interface Window {
    showDirectoryPicker(options: {
      readonly id: string;
      readonly mode: "readwrite";
    }): Promise<FileSystemDirectoryHandle>;
  }
}

export function saveOne(output: NamedOutput): void {
  const url = URL.createObjectURL(new Blob([output.bytes], { type: mimeOf(output.name) }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = output.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Un PDF grande todavía se está copiando cuando el clic vuelve.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function exists(folder: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await folder.getFileHandle(name);
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return false;
    // Una carpeta con ese nombre también lo ocupa.
    if (error instanceof DOMException && error.name === "TypeMismatchError") return true;
    throw error;
  }
}

/** Devuelve el nombre de la carpeta, o `null` si se canceló al elegirla. */
export async function saveInFolder(outputs: readonly NamedOutput[]): Promise<string | null> {
  let folder: FileSystemDirectoryHandle;
  try {
    folder = await window.showDirectoryPicker({ id: "convertir", mode: "readwrite" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
  for (const output of outputs) {
    const name = await freeName(output.name, (candidate) => exists(folder, candidate));
    const handle = await folder.getFileHandle(name, { create: true });
    try {
      const writable = await handle.createWritable();
      try {
        await writable.write(output.bytes);
        await writable.close();
      } catch (error) {
        // Mientras está abierto, el archivo no se puede borrar.
        await writable.abort().catch(() => undefined);
        throw error;
      }
    } catch (error) {
      // Sin esto queda un archivo vacío con el nombre final.
      await folder.removeEntry(name).catch(() => undefined);
      throw error;
    }
  }
  return folder.name;
}
