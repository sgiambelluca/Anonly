/** ADR-252. El turno de análisis y la pestaña que se revisa son independientes. */
import {
  EngineEvents,
  EventChannel,
  PipelineStage,
  type WaitingWord,
} from "@anonly/anonymization-core";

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

function hasFailed(tab: DocumentTab): boolean {
  const { stage } = usePipelineStore.forTab(tab).getState();
  return stage === PipelineStage.Failed || stage === PipelineStage.Cancelled;
}

/** Devuelve si el turno de la pestaña esperaba una contraseña, y lo da por atendido. */
function takeAwaitingPassword(tab: DocumentTab): boolean {
  if (useDocumentTabs.getState().awaitingPassword !== tab) return false;
  useDocumentTabs.setState({ awaitingPassword: null });
  return true;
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
  useDocumentTabs.setState(({ viewed }) => ({
    selected: tab,
    restoring: unloading ? "loading" : null,
    viewed: viewed.includes(tab) ? viewed : [...viewed, tab],
  }));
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
  if (restoring === "loading" || !tabs.includes(tab) || tab === running) return;
  // ADR-256 §5. Una pestaña fallida se abre para leer el motivo.
  if (!isReady(tab) && !hasFailed(tab)) return;
  if (selected === tab) {
    if (restoring === "failed") activate(tab);
    return;
  }
  if (selected && !hasFailed(selected)) {
    if (!isReady(selected) || useHistoryStore.forTab(selected).getState().busy) return;
    const keep = !suspended.has(selected) && fitsRecentBudget(selected) ? selected : null;
    if (recent && recent !== tab) void suspend(recent);
    if (!keep && !suspended.has(selected)) void suspend(selected);
    useDocumentTabs.setState({ recent: keep });
  } else if (recent === tab) {
    useDocumentTabs.setState({ recent: null });
  }
  dismissToast();
  activate(tab);
}

function restorePage(tab: DocumentTab): void {
  const viewer = useViewerStore.forTab(tab).getState();
  if (viewer.currentPageIndex > 0) viewer.requestPageJump(viewer.currentPageIndex);
}

/** El análisis del documento individual, para que la cola pueda esperarlo. */
let singleTurn: Promise<void> = Promise.resolve();

export function trackSingleTurn(turn: Promise<void>): Promise<void> {
  singleTurn = turn;
  return turn;
}

export function enqueueDocuments(files: readonly File[]): void {
  if (files.length === 0) return;
  const state = useDocumentTabs.getState();
  let { selected, viewed, pausedAnalysis } = state;
  let adopted: DocumentTab | null = null;
  const tabs = [...state.tabs];
  // El primero ya tiene stores e historial. Si llegó a revisarse, es la pestaña
  // abierta, también mientras se exporta o si algo falló. En su primer análisis
  // pasa a ser el turno en curso (ADR-256 §7).
  const { id, name, overview } = useDocumentStore.getState();
  let paused = state.paused;
  if (tabs.length === 0 && id !== null) {
    // Un reanálisis no es un turno de la cola: hay que esperar a que termine.
    if (usePipelineStore.getState().reanalyzeInFlight) return;
    const single = { id, name: name ?? "", scope: null };
    tabs.push(single);
    if (overview !== null || isReady(single)) {
      selected = single;
      viewed = [single];
      paused = false;
      restorePage(single);
    } else {
      adopted = single;
      if (paused) pausedAnalysis = single;
    }
  }
  const pending = [...state.pending];
  for (const file of files) {
    const tab = { id: crypto.randomUUID(), name: file.name, scope: {} };
    tabs.push(tab);
    pending.push({ tab, file });
  }
  useDocumentTabs.setState({
    tabs,
    selected,
    pending,
    viewed,
    paused,
    pausedAnalysis,
    ...(adopted ? { running: adopted } : {}),
  });
  if (adopted) void runTurn(adopted, () => singleTurn);
  else startNext();
}

export function pauseQueue(paused: boolean): void {
  useDocumentTabs.setState({ paused });
  if (!paused) startNext();
}

/** ADR-255. Independiente de la pausa entre turnos. */
export function pauseAnalysis(tab: DocumentTab, paused: boolean): boolean {
  const { running, cancelling } = useDocumentTabs.getState();
  if (running !== tab || cancelling || isReady(tab)) return false;
  if (useDocumentTabs.getState().awaitingPassword === tab) return false;
  if (useDocumentStore.forTab(tab).getState().id === null) return false;
  if (!getCore().orchestrator.setAnalysisPaused(tab.id, paused)) return false;
  useDocumentTabs.setState({ pausedAnalysis: paused ? tab : null });
  return true;
}

/**
 * ADR-256 §4. El único «Pausar» de la interfaz: el turno en curso y la cola
 * juntos. Sirve también con un documento individual, que no tiene cola.
 */
export function pauseWork(paused: boolean): void {
  const { tabs, running } = useDocumentTabs.getState();
  if (tabs.length === 0) {
    const { id } = useDocumentStore.getState();
    if (id === null) return;
    const accepted = getCore().orchestrator.setAnalysisPaused(id, paused);
    useDocumentTabs.setState({ paused: paused && accepted });
    return;
  }
  if (running && useDocumentStore.forTab(running).getState().id === null) {
    // Todavía se lee el archivo: el turno espera antes de entrar al Core.
    useDocumentTabs.setState({ pausedAnalysis: paused ? running : null });
  } else if (running) {
    pauseAnalysis(running, paused);
  }
  pauseQueue(paused);
}

/** Se cumple cuando el turno de la pestaña no está en pausa. */
function whenResumed(tab: DocumentTab): Promise<void> {
  if (useDocumentTabs.getState().pausedAnalysis !== tab) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = useDocumentTabs.subscribe((state) => {
      if (state.pausedAnalysis === tab) return;
      stop();
      resolve();
    });
  });
}

/** ADR-252 §5. El destino es su posición anterior al movimiento. */
export function movePendingDocument(tab: DocumentTab, target: DocumentTab): boolean {
  const { pending, tabs } = useDocumentTabs.getState();
  const from = pending.findIndex((item) => item.tab === tab);
  const to = pending.findIndex((item) => item.tab === target);
  if (from < 0 || to < 0 || from === to) return false;
  const reordered = [...pending];
  const [moved] = reordered.splice(from, 1);
  if (!moved) return false;
  reordered.splice(to, 0, moved);
  const replacements = new Map(pending.map((item, i) => [item.tab, reordered[i]?.tab]));
  useDocumentTabs.setState({
    pending: reordered,
    tabs: tabs.map((item) => replacements.get(item) ?? item),
  });
  return true;
}

/**
 * ADR-256 §6. Quita un documento en espera y devuelve cómo reponerlo en su
 * lugar, o `null` si ya no estaba esperando.
 */
export function removePendingDocument(tab: DocumentTab): (() => void) | null {
  const { pending, tabs, paused } = useDocumentTabs.getState();
  const item = pending.find((candidate) => candidate.tab === tab);
  if (!item) return null;
  const nextWaiting = pending[pending.indexOf(item) + 1]?.tab;
  const nextTab = tabs[tabs.indexOf(tab) + 1];
  detachTab(tab);
  return () => {
    const state = useDocumentTabs.getState();
    if (state.tabs.includes(tab)) return;
    // Se cerró todo mientras tanto: vuelve a entrar como un archivo nuevo.
    if (state.tabs.length === 0) return enqueueDocuments([item.file]);
    const restoredPending = [...state.pending];
    const at = restoredPending.findIndex((candidate) => candidate.tab === nextWaiting);
    restoredPending.splice(at < 0 ? restoredPending.length : at, 0, item);
    const restoredTabs = [...state.tabs];
    const tabAt = nextTab ? restoredTabs.indexOf(nextTab) : -1;
    restoredTabs.splice(tabAt < 0 ? restoredTabs.length : tabAt, 0, tab);
    // Quitar el último en espera soltó la pausa de la cola: vuelve con él.
    const emptied = state.pending.length === 0 && state.running === null;
    useDocumentTabs.setState({
      pending: restoredPending,
      tabs: restoredTabs,
      paused: state.paused || (paused && emptied),
    });
    startNext();
  };
}

/** Cancela exclusivamente el archivo indicado, aunque se esté editando otro. */
export function cancelQueuedDocument(tab: DocumentTab): boolean {
  const { running, pending, cancelling } = useDocumentTabs.getState();
  if (pending.some((item) => item.tab === tab)) {
    detachTab(tab);
    return true;
  }
  if (running !== tab || cancelling || isReady(tab)) return false;
  const stage = usePipelineStore.forTab(tab).getState().stage;
  if (stage === PipelineStage.Failed || stage === PipelineStage.Cancelled) return false;
  if (useDocumentStore.forTab(tab).getState().id === null) {
    // File.arrayBuffer no admite abortar. La lectura tardía pierde su turno.
    detachTab(tab);
    return true;
  }
  useDocumentTabs.setState({ cancelling: tab, pausedAnalysis: null });
  getCore().bus.emit(EventChannel.Pipeline, EngineEvents.CANCEL_REQUESTED, { documentId: tab.id });
  // Si el Core devolvió el control para pedir una clave, ya no hay operación
  // en vuelo. En los demás casos runTurn espera que termine antes de cerrar.
  if (takeAwaitingPassword(tab)) void finishCancellation(tab);
  return true;
}

async function finishCancellation(tab: DocumentTab): Promise<void> {
  try {
    await getCore().orchestrator.closeDocument(tab.id);
  } catch {
    // Dejar la pestaña fallida para poder reintentar el cierre.
    usePipelineStore.forTab(tab).setState({ stage: PipelineStage.Failed });
    useDocumentTabs.setState({ running: null, cancelling: null });
    startNext();
    return;
  }
  detachTab(tab);
}

const isWord = (file: File): boolean => /\.docx$/i.test(file.name);

/** Los Word que esperan, en el orden de la cola. El Core decide cuáles entran al lote. */
function waitingWordsNow(): WaitingWord[] {
  return useDocumentTabs
    .getState()
    .pending.filter(({ file }) => isWord(file))
    .map(({ tab, file }) => ({
      documentId: tab.id,
      sizeBytes: file.size,
      read: () => file.arrayBuffer(),
    }));
}

/** ADR-260 §5. Un Word en espera puede estar ya convertido: el Core lo suelta. */
function releasePrepared(tab: DocumentTab): void {
  void getCoreWhenReady()
    .then((core) => core.orchestrator.closeDocument(tab.id))
    .catch(() => undefined);
}

function startNext(): void {
  const { running, pending, paused } = useDocumentTabs.getState();
  const next = pending[0];
  if (running || !next || paused) return;
  const { tab, file } = next;
  useDocumentTabs.setState({ running: tab, pending: pending.slice(1) });
  void runTurn(tab, async () => {
    const buffer = await file.arrayBuffer();
    if (useDocumentTabs.getState().running !== tab) return;
    const core = await getCoreWhenReady();
    // ADR-256 §4. El Core no conoce el archivo todavía: la pausa espera acá.
    await whenResumed(tab);
    if (useDocumentTabs.getState().running !== tab) return;
    const deferPreview = useDocumentTabs.getState().selected !== null;
    if (deferPreview) deferred.add(tab);
    // ADR-260: sin nada para revisar, el primero sale solo y cuanto antes.
    const waitingWords = deferPreview && isWord(file) ? waitingWordsNow() : [];
    await core.orchestrator.importDocument({
      documentId: tab.id,
      name: tab.name,
      buffer,
      deferPreview,
      ...(waitingWords.length > 0 ? { waitingWords } : {}),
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
  if (useDocumentTabs.getState().cancelling === tab) return finishCancellation(tab);
  if (useDocumentTabs.getState().pausedAnalysis === tab) {
    getCore().orchestrator.setAnalysisPaused(tab.id, false);
    useDocumentTabs.setState({ pausedAnalysis: null });
  }
  const stage = pipeline.getState().stage;
  // Un archivo protegido devuelve el control antes de terminar. Conserva
  // el turno hasta el reintento o el cierre explícito del diálogo.
  if (stage === PipelineStage.Importing || stage === PipelineStage.Extracting) {
    useDocumentTabs.setState({ awaitingPassword: tab });
    return;
  }
  if (!isReady(tab) && useDocumentStore.forTab(tab).getState().id !== null) {
    // Si falla el cierre, la pestaña queda fallida igual y la cola sigue.
    await getCore()
      .orchestrator.closeDocument(tab.id)
      .catch(() => undefined);
  }
  if (useDocumentTabs.getState().running !== tab) return;
  if (isReady(tab) && deferred.delete(tab)) await suspend(tab);
  if (useDocumentTabs.getState().running !== tab) return;
  if (!useDocumentTabs.getState().selected && isReady(tab)) activate(tab);
  // Terminó aunque se hubiera pedido la pausa: sin otros en espera no queda
  // nada en pausa, y un archivo que se agregue después empieza solo.
  useDocumentTabs.setState(({ paused, pending }) => ({
    running: null,
    paused: paused && pending.length > 0,
  }));
  startNext();
  showFailureIfNothingElse();
}

/** Sin nada para revisar ni por analizar, queda a la vista el motivo del fallo. */
function showFailureIfNothingElse(): void {
  const { tabs, selected, running, pending } = useDocumentTabs.getState();
  if (selected || running || pending.length > 0) return;
  const failed = tabs.find(hasFailed);
  if (failed) activate(failed);
}

export function retryQueuedDocument(tab: DocumentTab, password: string): Promise<void> {
  const { running, cancelling } = useDocumentTabs.getState();
  if (tab !== running || cancelling || !takeAwaitingPassword(tab)) return Promise.resolve();
  const turn = runTurn(tab, () => getCore().orchestrator.retryWithPassword(tab.id, password));
  // Pedir la contraseña soltó la pausa del documento (ADR-255). Si el usuario
  // no reanudó, el análisis que sigue la respeta.
  if (useDocumentTabs.getState().paused) pauseAnalysis(tab, true);
  return turn;
}

export function closeTab(tab: DocumentTab): void {
  const { tabs, running, selected, restoring } = useDocumentTabs.getState();
  if (!tabs.includes(tab) || (selected === tab && restoring === "loading")) return;
  if (tab === running) {
    cancelQueuedDocument(tab);
    return;
  }
  if (useDocumentStore.forTab(tab).getState().id !== null) {
    void getCore().orchestrator.closeDocument(tab.id);
  }
  detachTab(tab);
}

function detachTab(tab: DocumentTab): void {
  const { tabs, pending, selected, running, recent, cancelling } = useDocumentTabs.getState();
  if (!tabs.includes(tab)) return;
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
  if (pending.some((item) => item.tab === tab && isWord(item.file))) releasePrepared(tab);
  // La primera pestaña puede haber empezado en el editor individual.
  if (tab.scope === null) {
    useHistoryStore.forTab(null).getState().clear();
    resetSingleDocument();
  }
  useDocumentTabs.setState({
    tabs: remaining,
    pending: waiting,
    selected: next,
    viewed: useDocumentTabs.getState().viewed.filter((item) => item !== tab),
    ...(useDocumentTabs.getState().awaitingPassword === tab ? { awaitingPassword: null } : {}),
    recent: recent === tab || recent === next ? null : recent,
    ...(!next ? { restoring: null } : {}),
    running: running === tab ? null : running,
    ...(running === tab ? { pausedAnalysis: null } : {}),
    cancelling: cancelling === tab ? null : cancelling,
    paused:
      (waiting.length > 0 || (running !== null && running !== tab)) &&
      useDocumentTabs.getState().paused,
  });
  if (remaining.length === 0) {
    applyDeferredSettings();
    return;
  }
  if (running === tab) startNext();
  showFailureIfNothingElse();
}

/** La sesión individual se reutiliza. Las demás se sueltan al quitar la pestaña. */
export function resetSingleDocument(): void {
  if (useDocumentTabs.getState().tabs.length === 0) useDocumentTabs.setState({ paused: false });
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

// Las operaciones sin controles visuales también se ejercitan en Electron.
if (import.meta.env.VITE_E2E === "1") {
  Object.assign(globalThis, {
    __anonlyQueue: {
      state: useDocumentTabs.getState,
      pauseAnalysis,
      pauseQueue,
      pauseWork,
      cancelQueuedDocument,
      movePendingDocument,
      closeTab,
    },
  });
}
