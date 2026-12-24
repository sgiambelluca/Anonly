/** «Agregar páginas de otro PDF» (ADR-272 §5): elige el PDF y lo suma a la grilla. */

import { FilePlusIcon } from "lucide-react";
import { useRef } from "react";

import { addPagesFrom } from "./addPages.js";

export function InsertPagesButton({ className }: { readonly className: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        data-insert-pages
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void addPagesFrom(file);
        }}
      />
      <button type="button" className={className} onClick={() => inputRef.current?.click()}>
        <FilePlusIcon className="h-[18px] w-[18px] shrink-0" aria-hidden />
        Agregar páginas de otro PDF
      </button>
    </>
  );
}
