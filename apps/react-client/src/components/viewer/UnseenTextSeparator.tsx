/**
 * `UnseenTextSeparator` — el aviso antes de la primera página del texto que no
 * se ve (ADR-247 §3, `Components.md` §13c.3).
 *
 * Va una sola vez, de ancho completo, entre la última página del documento y
 * la primera con `origin: "unseen-text"`. Tiene alto fijo
 * (`UNSEEN_SEPARATOR_PX`), que el visor suma a la fila de esa página: el
 * scroll virtual tiene que saber cuánto mide (`pageSlots.ts`).
 */

import { EyeOffIcon } from "lucide-react";

/** Alto total del aviso, con su margen. Lo suma `PdfViewer` a la fila. */
export const UNSEEN_SEPARATOR_PX = 148;

export const UNSEEN_SEPARATOR_TITLE = "Texto del Word que no se ve en sus páginas";

export const UNSEEN_SEPARATOR_TEXT =
  "Anonly lo encontró adentro del archivo, en un cuadro, una forma o un campo que no se ve entero en las páginas. Revisalo como el resto. Lo que tapes acá se reemplaza en su lugar del Word limpio. Estas páginas no van en el PDF.";

export function UnseenTextSeparator({ width }: { readonly width: number }) {
  return (
    <div
      className="flex shrink-0 items-center justify-center"
      style={{ height: UNSEEN_SEPARATOR_PX }}
    >
      <section
        aria-labelledby="unseen-text-title"
        className="flex h-[124px] gap-3 overflow-hidden rounded-xl border-[1.5px] border-dashed border-accent/40 bg-bg-primary px-4 py-3.5"
        style={{ width }}
      >
        <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-accent/10 text-accent">
          <EyeOffIcon className="h-4 w-4" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-col gap-1">
          <h3 id="unseen-text-title" className="text-[14.5px] font-semibold text-text-primary">
            {UNSEEN_SEPARATOR_TITLE}
          </h3>
          <span className="line-clamp-4 text-[13px] leading-normal text-text-secondary">
            {UNSEEN_SEPARATOR_TEXT}
          </span>
        </span>
      </section>
    </div>
  );
}
