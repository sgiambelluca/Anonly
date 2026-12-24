/**
 * «Agregar más archivos» (ADR-258 §10): una zona como la de carga, debajo de la
 * lista. Soltar funciona en toda la pantalla (`DropOverlay`), así que solo
 * atiende el clic.
 */

import { FilePlusIcon } from "lucide-react";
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
        className="anonly-dots flex max-h-44 w-full shrink-0 grow basis-[5.5rem] items-center justify-center gap-4 rounded-xl border-2 border-dashed border-text-secondary/50 bg-bg-secondary px-6 py-3 text-left transition-colors hover:border-accent hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <FilePlusIcon className="h-[22px] w-[22px]" aria-hidden />
        </span>
        <span>
          <span className="block text-[15px] font-semibold leading-[22px] text-text-primary">
            Agregar más archivos
          </span>
          <span className="block text-sm text-text-secondary">
            Arrastralos acá o hacé clic para elegirlos
          </span>
        </span>
      </button>
    </>
  );
}
