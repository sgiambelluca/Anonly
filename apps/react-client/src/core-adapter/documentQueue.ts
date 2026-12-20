/** ADR-252. El turno de análisis y la pestaña que se revisa son independientes. */
import { PipelineStage } from "@anonly/anonymization-core";

import { dismissToast } from "../components/common/toast.js";
import { useDegradedStore } from "../store/degraded.store.js";
import { useDetectionStore } from "../store/detection.store.js";
import { useDocumentStore } from "../store/document.store.js";
import { useDocumentTabs, type DocumentTab } from "../store/documentTabs.js";
import { useEntitiesStore } from "../store/entities.store.js";
import { usePipelineStore } from "../store/pipeline.store.js";
import { useRulesStore } from "../store/rules.store.js";
import { useSettingsStore } from "../store/settings.store.js";
import { useUnreadableInkStore } from "../store/unreadableInk.store.js";
import { useViewerStore } from "../store/viewer.store.js";

import { useHistoryStore } from "./history.js";
import { deriveCoreOverrides } from "./settingsToEngineConfig.js";

import { getCore, getCoreWhenReady, recreateCoreIfOverridesChanged } from "./index.js";

function isReady(tab: DocumentTab): boolean {
  const { stage } = usePipelineStore.forTab(tab).getState();
  return stage === PipelineStage.Ready || stage === PipelineStage.Done;
}

// ADR-253. La promesa también es la barrera entre descargar y volver a cargar
// el mismo PDF si el usuario cambia rápido de pestaña.
const suspended = new WeakMap<DocumentTab, Promise<void>>();
const deferred = new WeakSet<DocumentTab>();
const recentBudget = 64 * 1024 * 1024;

function fitsRecentBudget(tab: DocumentTab): boolean {
  const { previewScaleByPage } = useViewerStore.forTab(tab).getState();
  let bytes = 0;
  for (const scales of Object.values(previewScaleByPage)) {
    for (const [page, scale] of scales) {
      const { width, height } = getCore().orchestrator.getPageSize(tab.id, page);
      bytes += Math.ceil(width * scale) * Math.ceil(height * scale) * 4;
      if (bytes > recentBudget) return false;
    }
  }
  return true;
}

function suspend(tab: DocumentTab): Promise<void> {
  const viewer = useViewerStore.forTab(tab);
  const initial = viewer.getInitialState();
  // Si falla la descarga, la restauración vuelve a preparar el visor. El
  // resultado sigue accesible y el turno de análisis puede avanzar.
  const unloading = getCore()
    .orchestrator.suspendPreview(tab.id)
    .catch(() => undefined);
  suspended.set(tab, unloading);
  viewer.setState((state) => ({
    suspended: true,
    previewByPage: initial.previewByPage,
    previewScaleByPage: initial.previewScaleByPage,
    interactionGeometryByPage: initial.interactionGeometryByPage,
    interactionEpoch: state.interactionEpoch + 1,
    failedPages: initial.failedPages,
  }));
  return unloading;
}

function activate(tab: DocumentTab): void {
  const unloading = suspended.get(tab);
  restorePage(tab);
  useDocumentTabs.setState({ selected: tab, restoring: unloading ? "loading" : null });
  if (!unloading) return;
  void unloading.then(async () => {
    if (useDocumentTabs.getState().selected !== tab) return;
    try {
      await getCore().orchestrator.resumePreview(tab.id);
      suspended.delete(tab);
      useViewerStore.forTab(tab).setState({ suspended: false });
      if (useDocumentTabs.getState().selected === tab)
        useDocumentTabs.setState({ restoring: null });
    } catch {
      if (useDocumentTabs.getState().selected === tab)
        useDocumentTabs.setState({ restoring: "failed" });
    }
  });
}

export function selectDocument(tab: DocumentTab): void {
  const { tabs, running, selected, recent, restoring } = useDocumentTabs.getState();
  if (restoring === "loading" || !tabs.includes(tab) || tab === running || !isReady(tab)) return;
  if (selected === tab) {
    if (restoring === "failed") activate(tab);
    return;
  }
  if (selected && (!isReady(selected) || useHistoryStore.forTab(selected).getState().busy)) return;
  dismissToast();
  const keep = selected && !suspended.has(selected) && fitsRecentBudget(selected) ? selected : null;
  if (recent && recent !== tab) void suspend(recent);
  if (selected && !keep && !suspended.has(selected)) void suspend(selected);
  useDocumentTabs.setState({ recent: keep });
  activate(tab);
}

function restorePage(tab: DocumentTab): void {
  const viewer = useViewerStore.forTab(tab).getState();
  if (viewer.currentPageIndex > 0) viewer.requestPageJump(viewer.currentPageIndex);
}

export function enqueueDocuments(files: readonly File[]): void {
  if (files.length === 0) return;
  const state = useDocumentTabs.getState();
  let selected = state.selected;
  const tabs = [...state.tabs];
  // Al sumar archivos desde el editor, el primero ya tiene stores e historial.
  const { id, name } = useDocumentStore.getState();
  if (tabs.length === 0 && id !== null) {
    selected = { id, name: name ?? "", scope: null };
    restorePage(selected);
    tabs.push(selected);
  }
  const pending = [...state.pending];
  for (const file of files) {
    const tab = { id: crypto.randomUUID(), name: file.name, scope: {} };
    tabs.push(tab);
    pending.push({ tab, file });
  }
  useDocumentTabs.setState({ tabs, selected, pending });
  startNext();
}

export function pauseQueue(paused: boolean): void {
  useDocumentTabs.setState({ paused });
  if (!paused) startNext();
}

function startNext(): void {
  const { running, pending, paused } = useDocumentTabs.getState();
  const next = pending[0];
  if (running || !next || paused) return;
  const { tab, file } = next;
  useDocumentTabs.setState({ running: tab, pending: pending.slice(1) });
  void runTurn(tab, async () => {
    const buffer = await file.arrayBuffer();
    const core = await getCoreWhenReady();
    const deferPreview = useDocumentTabs.getState().selected !== null;
    if (deferPreview) deferred.add(tab);
    await core.orchestrator.importDocument({
      documentId: tab.id,
      name: tab.name,
      buffer,
      deferPreview,
    });
  });
}

async function runTurn(tab: DocumentTab, operation: () => Promise<void>): Promise<void> {
  const pipeline = usePipelineStore.forTab(tab);
  try {
    await operation();
  } catch {
    // Lectura local, archivo vacío o validación anterior a DOCUMENT_IMPORTED.
    pipeline.setState({ stage: PipelineStage.Failed });
  }
  if (useDocumentTabs.getState().running !== tab) return;
  const stage = pipeline.getState().stage;
  // Un archivo protegido devuelve el control antes de terminar. Conserva
  // el turno hasta el reintento o el cierre explícito del diálogo.
  if (stage === PipelineStage.Importing || stage === PipelineStage.Extracting) return;
  if (!isReady(tab) && useDocumentStore.forTab(tab).getState().id !== null) {
    await getCore().orchestrator.closeDocument(tab.id);
  }
  if (useDocumentTabs.getState().running !== tab) return;
  if (isReady(tab) && deferred.delete(tab)) await suspend(tab);
  if (useDocumentTabs.getState().running !== tab) return;
  if (!useDocumentTabs.getState().selected && isReady(tab)) activate(tab);
  useDocumentTabs.setState({ running: null });
  startNext();
}

export function retryQueuedDocument(tab: DocumentTab, password: string): Promise<void> {
  return runTurn(tab, () => getCore().orchestrator.retryWithPassword(tab.id, password));
}

export function closeTab(tab: DocumentTab): void {
  const { tabs, pending, selected, running, recent, restoring } = useDocumentTabs.getState();
  if (!tabs.includes(tab) || (selected === tab && restoring === "loading")) return;
  const remaining = tabs.filter((item) => item !== tab);
  const next =
    selected === tab
      ? (remaining.find((item) => item !== running && isReady(item)) ?? null)
      : selected;
  if (selected === tab) {
    dismissToast();
    if (next) activate(next);
  }
  const waiting = pending.filter((item) => item.tab !== tab);
  const closing =
    useDocumentStore.forTab(tab).getState().id === null
      ? Promise.resolve()
      : getCore().orchestrator.closeDocument(tab.id);
  // La primera pestaña puede haber empezado en el editor individual.
  if (tab.scope === null) {
    useHistoryStore.forTab(null).getState().clear();
    resetSingleDocument();
  }
  useDocumentTabs.setState({
    tabs: remaining,
    pending: waiting,
    selected: next,
    recent: recent === tab || recent === next ? null : recent,
    ...(!next ? { restoring: null } : {}),
    running: running === tab ? null : running,
    paused: waiting.length > 0 && useDocumentTabs.getState().paused,
  });
  if (remaining.length === 0) {
    applyDeferredSettings();
  } else if (running === tab) {
    void closing.then(startNext);
  }
}

/** La sesión individual se reutiliza. Las demás se sueltan al quitar la pestaña. */
export function resetSingleDocument(): void {
  useDocumentStore.forTab(null).getState().reset();
  useEntitiesStore.forTab(null).getState().reset();
  useRulesStore.forTab(null).getState().reset();
  useViewerStore.forTab(null).getState().reset();
  usePipelineStore.forTab(null).getState().reset();
  useDegradedStore.forTab(null).getState().reset();
  useUnreadableInkStore.forTab(null).getState().reset();
}

/** ADR-194 y ADR-225. Recrear el Core antes perdería las otras sesiones. */
export function applyDeferredSettings(): void {
  recreateCoreIfOverridesChanged(
    deriveCoreOverrides(useSettingsStore.getState(), useDetectionStore.getState().saved),
  );
}
