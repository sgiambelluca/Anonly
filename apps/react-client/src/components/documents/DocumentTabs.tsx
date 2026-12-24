/**
 * `DocumentTabs` — una pestaña por documento (ADR-256 §1).
 *
 * La pestaña activa se funde con la barra del documento que tiene debajo. Las
 * demás comparten el ancho que haya, entre 164 y 232 px; cuando no entran, la
 * fila se desplaza y se desvanece en el borde que tiene más.
 */

import { XIcon } from "lucide-react";
import { useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent } from "react";

import { movePendingDocument } from "../../core-adapter/documentQueue.js";
import { useHistoryStore } from "../../core-adapter/history.js";
import { useDocumentTabs, type DocumentTab } from "../../store/documentTabs.js";
import { usePipelineStore } from "../../store/pipeline.store.js";

import { requestClose } from "./closeDocument.js";
import { closeLabel } from "./closeRequest.js";
import { openTab } from "./openTab.js";
import { TabGlyph, TONE_TEXT } from "./TabGlyph.js";
import { useDragReorder } from "./useDragReorder.js";
import {
  useOpenDocuments,
  useTabKinds,
  useTabStatus,
  useVisibleDocument,
} from "./useOpenDocuments.js";

const FADE_PX = 40;

function fadeMask(start: boolean, end: boolean): string | undefined {
  if (!start && !end) return undefined;
  return `linear-gradient(90deg, ${start ? "transparent" : "#000"}, #000 ${FADE_PX}px, #000 calc(100% - ${FADE_PX}px), ${end ? "transparent" : "#000"})`;
}

/** Las flechas, Inicio y Fin llevan el foco de una pestaña a otra. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (!(event.target instanceof HTMLElement) || event.target.role !== "tab") return;
  const tabs = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]:not(:disabled)'),
  ];
  const at = tabs.indexOf(event.target);
  const targets: Readonly<Record<string, number>> = {
    ArrowLeft: (at - 1 + tabs.length) % tabs.length,
    ArrowRight: (at + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  };
  const target = targets[event.key];
  if (target === undefined) return;
  event.preventDefault();
  tabs[target]?.focus();
}

export function DocumentTabs() {
  const tabs = useOpenDocuments();
  const kinds = useTabKinds(tabs);
  const visible = useVisibleDocument();
  const { dragging, dragProps } = useDragReorder(movePendingDocument);
  const strip = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ start: false, end: false });

  function measure(): void {
    const node = strip.current;
    if (node === null) return;
    const start = node.scrollLeft > 4;
    const end = node.scrollWidth - node.clientWidth - node.scrollLeft > 4;
    setFade((current) =>
      current.start === start && current.end === end ? current : { start, end },
    );
  }

  useEffect(() => {
    const node = strip.current;
    if (node === null) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [tabs.length]);

  // Ir a un documento desde la lista trae su pestaña a la vista.
  useEffect(() => {
    strip.current
      ?.querySelector('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [visible]);

  const mask = fadeMask(fade.start, fade.end);
  return (
    <div
      ref={strip}
      role="tablist"
      aria-label="Documentos"
      onScroll={measure}
      onKeyDown={moveFocus}
      onWheel={(event) => {
        if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
      }}
      className="anonly-tab-strip relative flex min-w-0 flex-[0_1_auto] gap-0.5 overflow-x-auto overflow-y-hidden"
      style={{ width: tabs.length * 234, ...(mask ? { maskImage: mask } : {}) }}
    >
      {tabs.map((tab, index) => (
        <Tab
          key={tab.id}
          tab={tab}
          active={tab === visible}
          dragged={dragging === tab}
          drag={dragProps(tab, kinds[index] === "waiting")}
        />
      ))}
    </div>
  );
}

function Tab({
  tab,
  active,
  dragged,
  drag,
}: {
  readonly tab: DocumentTab;
  readonly active: boolean;
  readonly dragged: boolean;
  readonly drag: HTMLAttributes<HTMLDivElement>;
}) {
  const status = useTabStatus(tab);
  const restoring = useDocumentTabs((state) => state.restoring === "loading");
  // El documento que se ve no se deja mientras se deshace, exporta o reanaliza.
  const busy = useHistoryStore((state) => state.busy);
  const inOperation = usePipelineStore(
    (state) => state.exportingVersion !== null || state.reanalyzeInFlight,
  );
  const leaves = status.kind === "ready" || status.kind === "failed";
  const blocked = !active && leaves && (restoring || busy || inOperation);
  const muted = !active && (status.kind === "waiting" || status.kind === "analysing");
  const label = closeLabel(status.kind);

  return (
    <div
      {...drag}
      data-active={active}
      title={`${tab.name} · ${status.text}`}
      className={`group relative flex h-12 min-w-[164px] max-w-[232px] flex-[1_1_232px] items-stretch rounded-t-lg border border-b-0 ${
        active
          ? "border-border bg-bg-primary"
          : "border-transparent hover:bg-bg-tertiary focus-within:bg-bg-tertiary"
      } ${dragged ? "opacity-50" : ""}`}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        disabled={blocked}
        onClick={() => openTab(tab)}
        className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-t-lg pl-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-default ${
          // El lugar de la × se guarda solo cuando se ve: si no, corta el estado.
          active ? "pr-9" : "pr-3 group-focus-within:pr-9 group-hover:pr-9"
        }`}
      >
        <TabGlyph icon={status.icon} tone={status.tone} />
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-[13.5px] leading-[18px] ${
              active || status.fresh ? "font-semibold" : "font-medium"
            } ${muted ? "text-text-secondary" : "text-text-primary"}`}
          >
            {tab.name}
          </span>
          <span
            className={`block truncate text-xs leading-4 tabular-nums ${
              status.kind === "analysing" ? "text-text-secondary" : TONE_TEXT[status.tone]
            }`}
          >
            {status.text}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`${label} ${tab.name}`}
        title={status.kind === "analysing" ? "Cancelar el análisis" : label}
        disabled={active && restoring}
        onClick={() => requestClose(tab)}
        className={`absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-text-secondary hover:bg-border hover:text-text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent group-hover:opacity-100 ${
          active ? "" : "opacity-0"
        }`}
      >
        <XIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
      {status.percent !== null ? (
        <span
          aria-hidden
          className="absolute inset-x-3 bottom-[3px] h-0.5 overflow-hidden rounded-full bg-border"
        >
          <span
            className={`block h-full rounded-full transition-[width] ${
              status.tone === "accent" ? "bg-accent" : "bg-text-secondary"
            }`}
            style={{ width: `${status.percent}%` }}
          />
        </span>
      ) : null}
    </div>
  );
}
