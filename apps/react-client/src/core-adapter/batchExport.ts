/**
 * Exportar varios documentos, de a uno (ADR-281 §3). Cada copia se guarda
 * apenas termina, en la carpeta que pidió el contenedor (ADR-280 §2), y se
 * suelta de la memoria. Uno que falla no frena a los demás.
 */

import { EngineEvents, EventChannel, type ExportOptions } from "@anonly/anonymization-core";

import type { BatchItemResult } from "../components/export/batchExportCopy.js";
import type { DocumentTab } from "../store/documentTabs.js";
import { usePipelineStore, type PipelineSlice } from "../store/pipeline.store.js";
import { useViewerStore } from "../store/viewer.store.js";

import { noteSaveClick } from "./shellBridge.js";
import { startExport } from "./startExport.js";

import { getCore } from "./index.js";

export interface BatchItem {
  readonly tab: DocumentTab;
  readonly options: ExportOptions;
}

function until(tab: DocumentTab, done: (state: PipelineSlice) => boolean): Promise<PipelineSlice> {
  const store = usePipelineStore.forTab(tab);
  return new Promise((resolve) => {
    if (done(store.getState())) return resolve(store.getState());
    const stop = store.subscribe((state) => {
      if (!done(state)) return;
      stop();
      resolve(state);
    });
  });
}

/** El mismo camino que «Guardar»: quien guarda es el contenedor. */
function save(url: string, name: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  noteSaveClick(url, name);
}

async function exportOne({ tab, options }: BatchItem): Promise<BatchItemResult> {
  const store = usePipelineStore.forTab(tab);
  if (!startExport(tab, options)) return { name: tab.name, status: "export-failed" };
  const { exportResult, error } = await until(tab, (state) => state.exportingVersion === null);
  if (exportResult === null) {
    return { name: tab.name, status: error === null ? "skipped" : "export-failed" };
  }
  save(exportResult.blobUrl, options.filename);
  const { saveOutcome } = await until(tab, (state) => state.saveOutcome !== null);
  // Si no se pudo guardar, la copia queda lista para guardarla desde el documento.
  if (saveOutcome?.status !== "saved") return { name: tab.name, status: "save-failed" };
  store.setState({ exportResult: null, saveOutcome: null });
  URL.revokeObjectURL(exportResult.blobUrl);
  return { name: saveOutcome.name, status: "saved" };
}

export interface BatchRun {
  readonly finished: Promise<ReadonlyArray<BatchItemResult>>;
  /** Corta el que está en marcha y no empieza otro. Lo guardado queda. */
  cancel(): void;
}

export function runBatchExport(
  items: ReadonlyArray<BatchItem>,
  onStart: (index: number) => void,
): BatchRun {
  let cancelled = false;
  let current: DocumentTab | null = null;

  async function run(): Promise<ReadonlyArray<BatchItemResult>> {
    const results: BatchItemResult[] = [];
    for (const [index, item] of items.entries()) {
      if (cancelled) {
        results.push({ name: item.tab.name, status: "skipped" });
        continue;
      }
      current = item.tab;
      onStart(index);
      results.push(await exportOne(item));
      // Exportar cargó sus páginas: uno en segundo plano las vuelve a soltar (ADR-253).
      if (
        useViewerStore.forTab(item.tab).getState().suspended &&
        usePipelineStore.forTab(item.tab).getState().exportingVersion === null
      ) {
        await getCore()
          .orchestrator.suspendPreview(item.tab.id)
          .catch(() => undefined);
      }
    }
    return results;
  }

  return {
    finished: run().finally(() => window.anonlyShell?.endSaveFolder()),
    cancel() {
      cancelled = true;
      if (current === null || usePipelineStore.forTab(current).getState().exportingVersion === null)
        return;
      getCore().bus.emit(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, {
        documentId: current.id,
      });
    },
  };
}
