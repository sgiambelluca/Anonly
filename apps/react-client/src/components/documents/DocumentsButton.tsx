/**
 * `DocumentsButton` — el resumen de la cola y su lista flotante (ADR-256 §3).
 * Con un solo documento no se monta: no hay cola que resumir.
 */

import { ChevronDownIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { useDocumentsUi } from "../../store/documentsUi.js";
import { useDocumentTabs } from "../../store/documentTabs.js";

import { DocumentsPopover } from "./DocumentsPopover.js";
import { summarizeQueue } from "./queueSummary.js";
import { TabGlyph } from "./TabGlyph.js";
import { useOpenDocuments, useTabKinds } from "./useOpenDocuments.js";

export function DocumentsButton() {
  const tabs = useOpenDocuments();
  const kinds = useTabKinds(tabs);
  const paused = useDocumentTabs((state) => state.paused);
  const open = useDocumentsUi((state) => state.listOpen);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const available = tabs.length > 1;

  useEffect(() => {
    if (!available) useDocumentsUi.setState({ listOpen: false });
  }, [available]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent): void {
      const target = event.target;
      if (target instanceof Element && target.closest("[role='tablist'][aria-label='Documentos']"))
        return;
      if (target instanceof Node && container.current?.contains(target) !== true)
        useDocumentsUi.setState({ listOpen: false });
    }
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      useDocumentsUi.setState({ listOpen: false });
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeydown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeydown);
    };
  }, [open]);

  if (!available) return null;
  const summary = summarizeQueue(kinds, paused);
  return (
    <div ref={container} className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        aria-label={summary.text}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => useDocumentsUi.setState({ listOpen: !open })}
        className={`flex h-9 w-[8.25rem] items-center gap-2 rounded-lg border px-2.5 text-[13.5px] font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-[1160px]:w-[13.375rem] ${
          open ? "border-accent bg-accent/10" : "border-border bg-bg-primary hover:bg-bg-tertiary"
        }`}
      >
        <TabGlyph icon={summary.icon} tone={summary.tone} className="h-4 w-4" />
        <span className="min-w-0 flex-1 truncate text-left tabular-nums">
          <span className="min-[1160px]:hidden">{summary.shortText}</span>
          <span className="hidden min-[1160px]:inline">{summary.text}</span>
        </span>
        <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden />
      </button>
      {/* Afuera del botón: un `status` adentro lo deja sin nombre accesible. */}
      <span role="status" className="sr-only">
        {summary.text}
      </span>
      {open ? <DocumentsPopover tabs={tabs} kinds={kinds} /> : null}
    </div>
  );
}
