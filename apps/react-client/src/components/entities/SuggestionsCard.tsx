/**
 * `SuggestionsCard` (`ui/Components.md` §13f, ADR-281 §1): cuántas sugerencias
 * «?» faltan decidir y el recorrido que las muestra de a una, con su fila
 * resaltada y el documento en el lugar. Mide lo mismo en los dos estados.
 */

import type { EntityGroup } from "@anonly/anonymization-core";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { useEntitiesStore } from "../../store/entities.store.js";
import { useViewerStore } from "../../store/viewer.store.js";
import { Button } from "../common/Button.js";

import { applySuggestion } from "./applyEdits.js";
import {
  pendingSuggestions,
  settleSuggestionWalk,
  startSuggestionWalk,
  stepSuggestionWalk,
  suggestionCountText,
  type SuggestionWalk,
} from "./suggestionWalk.js";
import { REVIEW_BADGE_CLASS, ReviewSymbol } from "./warningSymbols.js";

/** Lo que se cierra con Escape antes que el recorrido. */
const FLOATING = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';

export function SuggestionsCard({ groups }: { readonly groups: ReadonlyArray<EntityGroup> }) {
  const [requested, setRequested] = useState<SuggestionWalk | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const pending = pendingSuggestions(groups);
  const pendingIds = new Set(pending.map((group) => group.id));
  const walk = requested === null ? null : settleSuggestionWalk(requested, pendingIds);
  const current = walk === null ? undefined : pending.find((g) => g.id === walk.ids[walk.index]);
  const currentId = current?.id ?? null;
  const pageIndex = current?.members[0]?.pageIndex;
  const walking = requested !== null;

  // Al terminar, un «Deshacer» trae la sugerencia de vuelta en reposo.
  useEffect(() => {
    if (walking && currentId === null) setRequested(null);
  }, [walking, currentId]);

  useEffect(() => {
    if (currentId === null) return;
    useEntitiesStore.getState().setFlashGroupId(currentId);
    if (pageIndex !== undefined) useViewerStore.getState().requestPageJump(pageIndex);
  }, [currentId, pageIndex]);

  useEffect(() => {
    if (!walking) return;
    cardRef.current?.focus();
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(FLOATING) !== null) return;
      setRequested(null);
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  }, [walking]);

  if (pending.length === 0) return null;

  if (walk === null || current === undefined) {
    return (
      <Card cardRef={cardRef}>
        <span className="min-w-0 flex-1 truncate font-semibold text-text-primary">
          {suggestionCountText(pending.length)}
        </span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setRequested(startSuggestionWalk(pending))}
        >
          Revisar
        </Button>
      </Card>
    );
  }

  const previous = stepSuggestionWalk(walk, pendingIds, -1);
  const next = stepSuggestionWalk(walk, pendingIds, 1);
  // El segundo clic de un doble clic caería sobre la sugerencia siguiente.
  const decide = (event: MouseEvent, hide: boolean): void => {
    if (event.detail > 1) return;
    applySuggestion({ group: current, hide, last: pending.length === 1 });
  };

  return (
    <Card cardRef={cardRef}>
      <span className="shrink-0 tabular-nums text-text-secondary">
        {walk.index + 1}/{walk.ids.length}
      </span>
      <span
        aria-live="polite"
        title={current.canonicalValue}
        className="min-w-0 flex-1 truncate font-semibold text-text-primary"
      >
        {current.canonicalValue}
      </span>
      <StepButton label="Sugerencia anterior" to={previous} onStep={setRequested}>
        <ChevronLeftIcon className="h-4 w-4" aria-hidden />
      </StepButton>
      <StepButton label="Sugerencia siguiente" to={next} onStep={setRequested}>
        <ChevronRightIcon className="h-4 w-4" aria-hidden />
      </StepButton>
      <Button variant="secondary" size="sm" onClick={(event) => decide(event, false)}>
        No es un dato
      </Button>
      <Button variant="primary" size="sm" onClick={(event) => decide(event, true)}>
        Ocultar
      </Button>
    </Card>
  );
}

function Card({
  cardRef,
  children,
}: {
  readonly cardRef: React.RefObject<HTMLDivElement>;
  readonly children: ReactNode;
}) {
  return (
    <div
      ref={cardRef}
      role="group"
      aria-label="Sugerencias por revisar"
      tabIndex={-1}
      className="flex h-10 items-center gap-2 rounded-[10px] border border-border bg-bg-primary pl-2.5 pr-1.5 text-sm focus:outline-none"
    >
      <span className={REVIEW_BADGE_CLASS} aria-hidden>
        <ReviewSymbol />
      </span>
      {children}
    </div>
  );
}

function StepButton({
  label,
  to,
  onStep,
  children,
}: {
  readonly label: string;
  readonly to: SuggestionWalk | null;
  readonly onStep: (walk: SuggestionWalk) => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={to === null}
      onClick={() => {
        if (to !== null) onStep(to);
      }}
      className="flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
