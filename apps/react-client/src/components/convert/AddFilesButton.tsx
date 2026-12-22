/** «Agregar archivos»: suma a la lista de «Convertir archivos». */

import { PlusIcon } from "lucide-react";
import { useRef } from "react";

import { addFiles } from "../../core-adapter/fileTools.js";

export function AddFilesButton() {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void addFiles(files);
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-bg-primary px-3.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <PlusIcon className="h-4 w-4" aria-hidden />
        Agregar archivos
      </button>
    </>
  );
}
