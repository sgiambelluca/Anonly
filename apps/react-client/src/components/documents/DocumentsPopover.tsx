/** La lista flotante «Documentos» (ADR-256 §3). */

import { ArrowUpToLineIcon, GripVerticalIcon, XIcon } from "lucide-react";
import { useRef, useState, type HTMLAttributes, type KeyboardEvent } from "react";

import { movePendingDocument } from "../../core-adapter/documentQueue.js";
import { useDocumentsUi } from "../../store/documentsUi.js";
import { useDocumentTabs, type DocumentTab } from "../../store/documentTabs.js";
import { Button } from "../common/Button.js";

import { requestClose } from "./closeDocument.js";
import { closeLabel } from "./closeRequest.js";
import { openTab } from "./openTab.js";
import { PauseButton } from "./PauseButton.js";
import { queueSections } from "./queueSummary.js";
import { TabGlyph, TONE_TEXT } from "./TabGlyph.js";
import type { TabKind } from "./tabStatus.js";
import { useDragReorder } from "./useDragReorder.js";
import { useTabStatus } from "./useOpenDocuments.js";

const ICON_BUTTON =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export function DocumentsPopover({
  tabs,
  kinds,
}: {
  readonly tabs: readonly DocumentTab[];
  readonly kinds: readonly TabKind[];
}) {
  const paused = useDocumentTabs((state) => state.paused);
  const { dragging, dragProps } = useDragReorder(movePendingDocument);
  const [announcement, setAnnouncement] = useState("");
  const sections = queueSections(
    tabs.map((item, index) => ({ item, kind: kinds[index] ?? "waiting" })),
    paused,
  );
  const canExportSeveral = kinds.filter((kind) => kind === "ready").length > 1;
  const working = kinds.some((kind) => kind === "analysing" || kind === "waiting");

  /** Mueve y cuenta dónde quedó: con el teclado no hay arrastre que mirar. */
  function move(tab: DocumentTab, target: DocumentTab | undefined): void {
    if (!target || !movePendingDocument(tab, target)) return;
    const { pending } = useDocumentTabs.getState();
    const position = pending.findIndex((item) => item.tab === tab) + 1;
    setAnnouncement(`${tab.name}: lugar ${position} de ${pending.length} en espera`);
  }

  return (
    <div
      role="dialog"
      aria-label="Documentos"
      className="absolute right-0 top-[calc(100%+6px)] z-50 flex max-h-[min(700px,calc(100vh-72px))] w-[432px] flex-col rounded-xl border border-border bg-bg-primary shadow-[0_10px_30px_rgba(0,0,0,0.22)]"
    >
      <div className="flex h-[60px] shrink-0 items-center justify-between pl-4 pr-3">
        <h2 className="text-base font-semibold text-text-primary">Documentos</h2>
        <div className="flex items-center gap-2">
          {canExportSeveral ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => useDocumentsUi.setState({ listOpen: false, batchOpen: true })}
            >
              Exportar varios
            </Button>
          ) : null}
          {working ? <PauseButton /> : null}
        </div>
      </div>
      <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-3 pb-3">
        {sections.map((section) => (
          <section key={section.title} aria-label={section.title} className="shrink-0">
            <div className="flex items-baseline justify-between px-1 pb-1.5 text-[13px]">
              <h3 className="font-semibold text-text-primary">{section.title}</h3>
              {section.sortable && section.items.length > 1 ? (
                <span className="text-text-secondary">Arrastrá para cambiar el orden</span>
              ) : null}
            </div>
            <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border">
              {section.items.map((tab, index) => (
                <DocumentRow
                  key={tab.id}
                  tab={tab}
                  sortable={section.sortable}
                  dragged={dragging === tab}
                  drag={dragProps(tab, section.sortable)}
                  onMove={(offset) => move(tab, section.items[index + offset])}
                  {...(section.sortable && index > 0
                    ? { onFirst: () => move(tab, section.items[0]) }
                    : {})}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </div>
  );
}

function DocumentRow({
  tab,
  sortable,
  dragged,
  drag,
  onMove,
  onFirst,
}: {
  readonly tab: DocumentTab;
  readonly sortable: boolean;
  readonly dragged: boolean;
  readonly drag: HTMLAttributes<HTMLLIElement>;
  readonly onMove: (offset: number) => void;
  readonly onFirst?: () => void;
}) {
  const status = useTabStatus(tab);
  const grip = useRef<HTMLButtonElement>(null);
  const opens = status.kind !== "waiting" && status.kind !== "analysing";
  const label = closeLabel(status.kind);

  function onGripKey(event: KeyboardEvent): void {
    const offset = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (offset === 0) return;
    event.preventDefault();
    onMove(offset);
    // Mover el nodo en el DOM le saca el foco: se repone para seguir moviendo.
    window.requestAnimationFrame(() => grip.current?.focus());
  }

  const content = (
    <>
      <TabGlyph icon={status.icon} tone={status.tone} />
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-sm leading-[19px] text-text-primary ${status.fresh ? "font-semibold" : ""}`}
        >
          {tab.name}
        </span>
        <span
          className={`block truncate text-[12.5px] leading-[17px] tabular-nums ${
            status.kind === "analysing" ? "text-text-secondary" : TONE_TEXT[status.tone]
          }`}
        >
          {status.listText}
        </span>
        {status.percent !== null ? (
          <span
            aria-hidden
            className="mr-2 mt-[3px] block h-[3px] overflow-hidden rounded-full bg-bg-tertiary"
          >
            <span
              className={`block h-full rounded-full transition-[width] ${
                status.tone === "accent" ? "bg-accent" : "bg-text-secondary"
              }`}
              style={{ width: `${status.percent}%` }}
            />
          </span>
        ) : null}
      </span>
    </>
  );

  return (
    <li
      {...drag}
      className={`flex h-[52px] items-center gap-0.5 pr-2 hover:bg-accent/5 ${dragged ? "opacity-50" : ""}`}
    >
      {sortable ? (
        <button
          ref={grip}
          type="button"
          aria-label={`Mover ${tab.name}: flecha arriba o abajo`}
          onKeyDown={onGripKey}
          className="flex h-full w-[30px] shrink-0 cursor-grab items-center justify-center text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          <GripVerticalIcon className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
      {opens ? (
        <button
          type="button"
          onClick={() => openTab(tab)}
          className="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          {content}
        </button>
      ) : (
        <span
          className={`flex h-full min-w-0 flex-1 items-center gap-2.5 ${sortable ? "pl-0.5" : "pl-3.5"}`}
        >
          {content}
        </span>
      )}
      {onFirst ? (
        <button
          type="button"
          aria-label={`Analizar primero ${tab.name}`}
          title="Analizar primero"
          onClick={onFirst}
          className={ICON_BUTTON}
        >
          <ArrowUpToLineIcon className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
      {status.kind === "password" ? (
        <Button variant="secondary" size="sm" className="mr-1" onClick={() => openTab(tab)}>
          Escribirla
        </Button>
      ) : null}
      <button
        type="button"
        aria-label={`${label} ${tab.name}`}
        title={status.kind === "analysing" ? "Cancelar el análisis" : label}
        onClick={() => requestClose(tab)}
        className={ICON_BUTTON}
      >
        <XIcon className="h-4 w-4" aria-hidden />
      </button>
    </li>
  );
}
