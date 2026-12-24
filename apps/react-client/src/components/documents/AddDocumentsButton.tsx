import { PlusIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { enqueueDocuments } from "../../core-adapter/documentQueue.js";
import { matchesShortcut } from "../toolbar/shortcuts.js";

import { isModalOpen } from "./modalOpen.js";
import { useCanAddDocuments } from "./useOpenDocuments.js";

/** «+» y `Ctrl/Cmd+O`: suma archivos al final de la cola (ADR-256 §7). */
export function AddDocumentsButton() {
  const input = useRef<HTMLInputElement>(null);
  const disabled = !useCanAddDocuments();

  useEffect(() => {
    if (disabled) return;
    function onKeydown(event: KeyboardEvent): void {
      if (!matchesShortcut("open", event)) return;
      event.preventDefault();
      if (!isModalOpen()) input.current?.click();
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  }, [disabled]);

  return (
    <>
      <input
        type="file"
        hidden
        multiple
        ref={input}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          enqueueDocuments(files);
        }}
      />
      <button
        type="button"
        aria-label="Agregar documentos"
        title="Agregar documentos"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
      >
        <PlusIcon className="h-4 w-4" aria-hidden />
      </button>
    </>
  );
}
