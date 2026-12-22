/** La entrada a «Convertir archivos», debajo de «Qué encuentra» (ADR-257 §1). */

import { ArrowLeftRightIcon, ChevronRightIcon } from "lucide-react";

import { openConvertScreen } from "../../core-adapter/fileTools.js";

export function ConvertEntry() {
  return (
    <button
      type="button"
      onClick={openConvertScreen}
      className="flex shrink-0 items-center gap-3.5 rounded-2xl border border-border bg-bg-primary py-3.5 pl-4 pr-[18px] text-left shadow-sm transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [@media(max-height:760px)]:py-[7px] [@media(max-height:760px)]:pr-4"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent [@media(max-height:760px)]:h-8 [@media(max-height:760px)]:w-8">
        <ArrowLeftRightIcon className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-text-primary">Convertir archivos</span>
        <span className="block text-[13px] text-text-secondary">
          De Word, Excel o imágenes a PDF, y unir varios
        </span>
      </span>
      <ChevronRightIcon className="h-4 w-4 text-text-secondary" aria-hidden />
    </button>
  );
}
