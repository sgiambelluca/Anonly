/**
 * «Exportar varios» (ADR-281 §3, `Components.md` §13f): elegir cuáles, una
 * carpeta, y salen de a uno. Mientras exporta solo se sale con «Cancelar».
 */

import type { ExportOutput } from "@anonly/anonymization-core";
import { CheckIcon, FolderIcon, TriangleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";

import { runBatchExport, type BatchItem, type BatchRun } from "../../core-adapter/batchExport.js";
import { useDocumentStore } from "../../store/document.store.js";
import { useDocumentsUi } from "../../store/documentsUi.js";
import type { DocumentTab } from "../../store/documentTabs.js";
import { useEntitiesStore } from "../../store/entities.store.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { useUnreadableInkStore } from "../../store/unreadableInk.store.js";
import { Button } from "../common/Button.js";
import { Checkbox } from "../common/Checkbox.js";
import { Dialog } from "../common/Dialog.js";
import { Select } from "../common/Select.js";
import { openTab } from "../documents/openTab.js";
import {
  isExported,
  kindOf,
  useOpenDocuments,
  useTabKinds,
} from "../documents/useOpenDocuments.js";
import { exportBlockReason } from "../toolbar/exportBlockReason.js";
import { incompletePages } from "../viewer/incompletePages.js";

import {
  BATCH_FAILURE_TEXT,
  BATCH_OUTPUTS,
  batchPercent,
  batchResultCopy,
  batchRow,
  type BatchItemResult,
  type BatchRow,
} from "./batchExportCopy.js";
import { countGroups } from "./exportPreflight.js";
import { ExportProgressCard, ResultCard } from "./ExportProgress.js";
import { buildExportOptions, defaultExportBasename } from "./exportValidation.js";
import {
  buildCoveredPages,
  computePendingPages,
  initialUncheckedPages,
} from "./unreadableExportConfirmation.js";

/** Las páginas que salen tapadas: el mismo criterio con que abre `BeforeExportDialog`. */
function coveredPagesOf(tab: DocumentTab): ReadonlyArray<number> {
  const pending = computePendingPages(
    useUnreadableInkStore.forTab(tab).getState().pages,
    incompletePages(useDocumentStore.forTab(tab).getState().overview).unread,
    useEntitiesStore.forTab(tab).getState().groupsByType,
  );
  return buildCoveredPages(pending, initialUncheckedPages(pending));
}

function rowOf(tab: DocumentTab): BatchRow | null {
  const { groupsByType, conflicts } = useEntitiesStore.forTab(tab).getState();
  const { exportingVersion, skippedFormats } = usePipelineStore.forTab(tab).getState();
  const { unread, namesNotSearched } = incompletePages(
    useDocumentStore.forTab(tab).getState().overview,
  );
  return batchRow({
    kind: kindOf(tab),
    exporting: exportingVersion !== null,
    exported: isExported(tab),
    blockReason: exportBlockReason(conflicts),
    enabledGroups: countGroups(groupsByType).enabled,
    suggestions: [...groupsByType.values()].flat().filter((group) => group.needsReview).length,
    incompletePages: new Set([...unread, ...namesNotSearched]).size,
    coveredPages: coveredPagesOf(tab).length,
    skippedFormats: skippedFormats.length,
  });
}

interface Running {
  readonly items: ReadonlyArray<BatchItem>;
  readonly index: number;
}

interface Finished {
  readonly results: ReadonlyArray<BatchItemResult>;
  readonly folder: string | null;
}

const close = (): void => useDocumentsUi.setState({ batchOpen: false });

export function BatchExportDialog() {
  return useDocumentsUi((state) => state.batchOpen) ? <BatchExport /> : null;
}

function BatchExport() {
  const documents = useOpenDocuments();
  useTabKinds(documents);
  const rows = documents.flatMap((tab) => {
    const row = rowOf(tab);
    return row === null ? [] : [{ tab, row }];
  });
  // Lo elegido al abrir. El que termina de analizarse después se suma a mano.
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(rows.filter(({ row }) => row.preselected).map(({ tab }) => tab.id)),
  );
  const [output, setOutput] = useState<ExportOutput>("pdf-image");
  const [includeMarkerLegend, setIncludeMarkerLegend] = useState(false);
  const [asking, setAsking] = useState(false);
  const [running, setRunning] = useState<Running | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const run = useRef<BatchRun | null>(null);

  const selected = rows.filter(({ tab, row }) => row.selectable && chosen.has(tab.id));

  function toggle(id: string): void {
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function start(): Promise<void> {
    const shell = window.anonlyShell;
    let folder: string | null = null;
    if (shell !== undefined) {
      setAsking(true);
      try {
        folder = await shell.chooseSaveFolder();
      } finally {
        setAsking(false);
      }
      if (folder === null) return;
    }
    const items = selected.map(({ tab }): BatchItem => ({
      tab,
      options: buildExportOptions({
        output,
        filename: defaultExportBasename(tab.name),
        includeMarkerLegend,
        coveredPages: coveredPagesOf(tab),
      }),
    }));
    run.current = runBatchExport(items, (index) => setRunning({ items, index }));
    const results = await run.current.finished;
    setRunning(null);
    setFinished({ results, folder });
  }

  const count = selected.length;
  const dialog = { open: true, title: "Exportar varios documentos", size: "lg" } as const;

  if (finished !== null) {
    return (
      <Dialog
        {...dialog}
        onClose={close}
        footer={
          <div className="flex justify-end">
            <Button variant="primary" className="min-w-[6rem]" onClick={close}>
              Listo
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4 text-sm">
          <ResultCard {...batchResultCopy(finished.results, finished.folder)} />
          <ul className="divide-y divide-border rounded-[10px] border border-border">
            {finished.results.map(({ name, status }, index) => (
              <li key={index} className="flex min-h-11 items-center gap-2.5 px-3.5 py-2">
                {status === "saved" ? (
                  <CheckIcon className="h-4 w-4 shrink-0 text-success-strong" aria-hidden />
                ) : (
                  <TriangleAlertIcon className="h-4 w-4 shrink-0 text-warning-strong" aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-text-primary">{name}</span>
                  {status === "saved" ? null : (
                    <span className="block text-[12.5px] text-warning-strong">
                      {BATCH_FAILURE_TEXT[status]}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    );
  }

  if (running !== null) {
    return (
      <Dialog
        {...dialog}
        onClose={() => undefined}
        hideCloseButton
        footer={
          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => run.current?.cancel()}>
              Cancelar
            </Button>
          </div>
        }
      >
        <BatchProgress running={running} />
      </Dialog>
    );
  }

  return (
    <Dialog
      {...dialog}
      onClose={close}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            disabled={count === 0 || asking}
            onClick={() => {
              void start();
            }}
          >
            <FolderIcon className="h-4 w-4" aria-hidden />
            {count === 0 ? "Elegir carpeta y exportar" : `Elegir carpeta y exportar ${count}`}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <ul className="divide-y divide-border rounded-[10px] border border-border">
          {rows.map(({ tab, row }) => (
            <li key={tab.id} className="flex min-h-[3.25rem] items-center gap-3 px-3.5 py-2">
              <Checkbox
                checked={row.selectable && chosen.has(tab.id)}
                disabled={!row.selectable}
                onCheckedChange={() => toggle(tab.id)}
                aria-label={tab.name}
              />
              <span className="min-w-0 flex-1">
                <span
                  className={`block truncate ${row.selectable ? "text-text-primary" : "text-text-secondary"}`}
                >
                  {tab.name}
                </span>
                <span
                  className={`block text-[12.5px] leading-[17px] ${
                    row.tone === "warning" ? "text-warning-strong" : "text-text-secondary"
                  }`}
                >
                  {row.text}
                </span>
              </span>
              {row.canResolve ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    close();
                    openTab(tab);
                  }}
                >
                  Resolver
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-1.5">
          <span className="font-semibold text-text-primary">Formato</span>
          <Select
            value={output}
            onChange={setOutput}
            options={BATCH_OUTPUTS}
            aria-label="Formato"
          />
        </div>
        <Checkbox
          id="batch-legend"
          checked={includeMarkerLegend}
          onCheckedChange={setIncludeMarkerLegend}
          label="Agregar una página con la referencia de marcadores"
        />
        <p className="text-text-secondary">
          Cada archivo se guarda con el nombre original y «-anonimizado».
        </p>
      </div>
    </Dialog>
  );
}

function BatchProgress({ running: { items, index } }: { readonly running: Running }) {
  const tab = items[index]?.tab ?? null;
  const progress = usePipelineStore.forTab(tab)((state) => state.exportProgress);
  return (
    <ExportProgressCard
      title={`Exportando ${index + 1} de ${items.length}`}
      detail={tab?.name ?? ""}
      percent={batchPercent(index, items.length, progress)}
    />
  );
}
