import { PipelineStage } from "@anonly/anonymization-core";
import {
  CircleAlertIcon,
  ClockIcon,
  FileTextIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useRef } from "react";

import {
  closeTab,
  enqueueDocuments,
  pauseQueue,
  selectDocument,
} from "../../core-adapter/documentQueue.js";
import { useHistoryStore } from "../../core-adapter/history.js";
import { useDocumentStore } from "../../store/document.store.js";
import { useDocumentTabs, type DocumentTab } from "../../store/documentTabs.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";
import { getPipelineStageLabel } from "../toolbar/pipelineStageLabel.js";

import { describeImportFailure } from "./importFailure.js";
import { openingCopyFor, openingKindFor } from "./openingCopy.js";
import { resolveScanProgress } from "./scanProgress.js";

export function AddDocumentsButton() {
  const input = useRef<HTMLInputElement>(null);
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
      <Button
        variant="ghost"
        aria-label="Agregar documentos"
        title="Agregar documentos"
        onClick={() => input.current?.click()}
      >
        <PlusIcon className="h-4 w-4" aria-hidden />
      </Button>
    </>
  );
}

export function DocumentTabs() {
  const { tabs, selected, running, pending, paused, restoring } = useDocumentTabs();
  const busy = useHistoryStore((state) => state.busy);
  const inOperation = usePipelineStore(
    (state) => state.exportingVersion !== null || state.reanalyzeInFlight,
  );
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border bg-bg-secondary px-2">
      <div
        role="tablist"
        aria-label="Documentos"
        className="flex min-w-0 flex-1 gap-1 overflow-x-auto pt-1.5"
      >
        {tabs.map((tab) => (
          <Tab
            key={tab.id}
            tab={tab}
            active={tab === selected}
            running={tab === running}
            blocked={busy || inOperation || restoring === "loading"}
          />
        ))}
      </div>
      <AddDocumentsButton />
      {pending.length > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          title={
            paused ? "Continuar con el siguiente archivo" : "Pausar al terminar el documento actual"
          }
          onClick={() => pauseQueue(!paused)}
        >
          {paused ? (
            <PlayIcon className="h-4 w-4" aria-hidden />
          ) : (
            <PauseIcon className="h-4 w-4" aria-hidden />
          )}
          {paused ? "Reanudar cola" : "Pausar cola"}
        </Button>
      ) : null}
    </div>
  );
}

function Tab({
  tab,
  active,
  running,
  blocked,
}: {
  readonly tab: DocumentTab;
  readonly active: boolean;
  readonly running: boolean;
  readonly blocked: boolean;
}) {
  const useTabPipeline = usePipelineStore.forTab(tab);
  const useTabDocument = useDocumentStore.forTab(tab);
  const pipeline = useTabPipeline((state) => state);
  const pageCount = useTabDocument((state) => state.pageCount);
  const format = useTabDocument((state) => state.sourceFormat);
  const { stage, modelLoading } = pipeline;
  const ready = !running && (stage === PipelineStage.Ready || stage === PipelineStage.Done);
  const failed = stage === PipelineStage.Failed || stage === PipelineStage.Cancelled;
  const progress = resolveScanProgress({
    ...pipeline,
    pageCount,
    modelLoadingProgress: modelLoading?.progress ?? null,
    countsOpeningPages: openingCopyFor(openingKindFor(format, tab.name)).countsPages,
  });
  const counter = progress.kind === "determinate" ? progress.counter : null;
  const status =
    counter && counter.current > 0
      ? `Página ${counter.current} de ${counter.total}`
      : getPipelineStageLabel(pipeline) || (running ? "Abriendo…" : "En espera");
  const error =
    stage === PipelineStage.Failed ? describeImportFailure(tab.name, pipeline.error) : null;
  const Icon = failed ? CircleAlertIcon : ready ? FileTextIcon : ClockIcon;
  return (
    <div
      className={`flex min-w-40 max-w-64 flex-1 items-center rounded-t-lg border-b-2 ${active ? "border-accent bg-bg-primary" : "border-transparent"}`}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        disabled={!ready || blocked}
        title={error ? `${tab.name} — ${error.message}` : `${tab.name} — ${status}`}
        onClick={() => selectDocument(tab)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-t-lg px-3 py-1.5 text-left enabled:hover:bg-bg-tertiary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <Icon
          aria-hidden
          className={`h-4 w-4 shrink-0 ${failed ? "text-error" : active || running ? "text-accent" : "text-text-secondary"}`}
        />
        <span className="min-w-0">
          <span
            className={`block truncate text-sm font-medium ${ready ? "text-text-primary" : "text-text-secondary"}`}
          >
            {tab.name}
          </span>
          <span className="block truncate text-xs tabular-nums text-text-secondary">
            {error?.title ?? status}
          </span>
        </span>
      </button>
      {!running && (failed || stage === PipelineStage.Idle) ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Quitar ${tab.name}`}
          onClick={() => closeTab(tab)}
        >
          <XIcon className="h-4 w-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}
