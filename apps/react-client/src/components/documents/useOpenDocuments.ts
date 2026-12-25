/**
 * Los documentos abiertos, también cuando hay uno solo fuera de la cola
 * (ADR-252 conserva ese recorrido), y el estado de cada uno (ADR-256 §1).
 */
import { useMemo } from "react";

import { useDocumentStore } from "../../store/document.store.js";
import { useDocumentTabs, visibleTab, type DocumentTab } from "../../store/documentTabs.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { FORMAT_NAME, openingCopyFor, openingKindFor } from "../screens/openingCopy.js";
import { resolveScanProgress } from "../screens/scanProgress.js";

import { describeTab, tabKind, type TabKind, type TabStatus } from "./tabStatus.js";

// La misma referencia para todos los que la leen: las pestañas se comparan por
// identidad, como las de la cola.
let single: DocumentTab | null = null;

function singleDocument(id: string, name: string): DocumentTab {
  if (single?.id !== id || single.name !== name) single = { id, name, scope: null };
  return single;
}

export function useOpenDocuments(): readonly DocumentTab[] {
  const tabs = useDocumentTabs((state) => state.tabs);
  const id = useDocumentStore.forTab(null)((state) => state.id);
  const name = useDocumentStore.forTab(null)((state) => state.name);
  return useMemo(() => {
    if (tabs.length > 0) return tabs;
    return id === null ? [] : [singleDocument(id, name ?? "Documento")];
  }, [tabs, id, name]);
}

/** El documento que está en pantalla. */
export function useVisibleDocument(): DocumentTab | null {
  const documents = useOpenDocuments();
  const visible = useDocumentTabs(visibleTab);
  const queued = useDocumentTabs((state) => state.tabs.length > 0);
  return queued ? visible : (documents[0] ?? null);
}

/**
 * Un reanálisis del documento único no es un turno de la cola, así que no se
 * suma nada hasta que termine (ADR-256 §7).
 */
export function useCanAddDocuments(): boolean {
  const queued = useDocumentTabs((state) => state.tabs.length > 0);
  const reanalysing = usePipelineStore.forTab(null)((state) => state.reanalyzeInFlight);
  return queued || !reanalysing;
}

/**
 * Llegó a revisarse: puede tener ediciones. El resumen del documento existe
 * recién cuando terminó un análisis (ADR-249).
 */
export function wasReviewed(tab: DocumentTab): boolean {
  return useDocumentStore.forTab(tab).getState().overview !== null;
}

export function kindOf(tab: DocumentTab): TabKind {
  const { running, pending, awaitingPassword } = useDocumentTabs.getState();
  return tabKind({
    stage: usePipelineStore.forTab(tab).getState().stage,
    running: running === tab,
    waiting: pending.some((item) => item.tab === tab),
    asksPassword: awaitingPassword === tab,
  });
}

/**
 * El tipo de cada pestaña. Solo cambia con la cola o con la etapa del que se
 * ve: uno en segundo plano pasa a listo o fallido cuando suelta el turno.
 */
export function useTabKinds(tabs: readonly DocumentTab[]): readonly TabKind[] {
  useDocumentTabs();
  usePipelineStore((state) => state.stage);
  return tabs.map(kindOf);
}

/** «Exportado» es que el archivo de esta versión se guardó (ADR-281 §5). */
function isSaved({
  savedVersion,
  currentVersion,
}: {
  readonly savedVersion: number | null;
  readonly currentVersion: number;
}): boolean {
  return savedVersion !== null && savedVersion === currentVersion;
}

/** Los que se perderían al cerrar la aplicación (ADR-280 §1). */
export function unsavedDocuments(): readonly DocumentTab[] {
  const { tabs } = useDocumentTabs.getState();
  const { id, name } = useDocumentStore.forTab(null).getState();
  const open =
    tabs.length > 0 ? tabs : id === null ? [] : [singleDocument(id, name ?? "Documento")];
  return open.filter((tab) => wasReviewed(tab) && !isExported(tab));
}

export function isExported(tab: DocumentTab): boolean {
  return isSaved(usePipelineStore.forTab(tab).getState());
}

export function useTabStatus(tab: DocumentTab): TabStatus {
  const useTabPipeline = usePipelineStore.forTab(tab);
  const useTabDocument = useDocumentStore.forTab(tab);
  const pipeline = useTabPipeline((state) => state);
  const pageCount = useTabDocument((state) => state.pageCount);
  const sourceFormat = useTabDocument((state) => state.sourceFormat);
  const { running, pending, awaitingPassword, paused, viewed, tabs } = useDocumentTabs();
  const kind = openingKindFor(sourceFormat, tab.name);
  const progress = resolveScanProgress({
    ...pipeline,
    pageCount,
    modelLoadingProgress: pipeline.modelLoading?.progress ?? null,
    countsOpeningPages: openingCopyFor(kind).countsPages,
  });
  return describeTab({
    stage: pipeline.stage,
    running: running === tab,
    waiting: pending.some((item) => item.tab === tab),
    asksPassword: awaitingPassword === tab,
    paused,
    // Un documento único siempre es el que se está mirando.
    viewed: tabs.length === 0 || viewed.includes(tab),
    exported: isSaved(pipeline),
    preparingDetector: pipeline.modelLoading !== null,
    counter: progress.kind === "determinate" ? progress.counter : null,
    percent: progress.kind === "determinate" ? progress.percent : null,
    formatName: FORMAT_NAME[kind],
  });
}
