/**
 * App — qué se ve en cada momento (ADR-087 §1, ADR-256,
 * `ui/UX_Guidelines.md` §2).
 *
 * - **Sin documentos**: `LoadScreen` a pantalla completa, o `ConvertScreen` si
 *   se entró a «Convertir archivos» (ADR-257).
 * - **Con al menos uno**: `AppHeader` arriba, con una pestaña por documento, y
 *   debajo lo que corresponda al que se ve: `ScanScreen` durante su primer
 *   análisis, `FailedDocument` si no se pudo abrir o el panel de trabajo
 *   (`DocumentBar`, entidades y visor).
 *
 * Un documento suelto y una cola son dos recorridos del adapter (ADR-252): el
 * primero lo resuelve `useAppPhase` y el segundo el estado de las pestañas.
 * Los dos dibujan lo mismo.
 *
 * El panel de Reglas se retiró del layout (ADR-087 §3): su función vive ahora
 * en los tres niveles de modo del propio árbol.
 *
 * **`PasswordDialog` se monta fuera de las fases**: `PDF_PASSWORD_REQUIRED`
 * llega durante `Extracting`, o sea con `ScanScreen` en pantalla, y con varios
 * documentos puede ser de uno en segundo plano. Dentro de una fase, un PDF
 * protegido no podía abrirse (lo encontró el Escenario 3 de E2E).
 */

import { PipelineStage, type TextMatch } from "@anonly/anonymization-core";
import { FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { bootstrapAutomaticChecksPreference } from "./appStartup.js";
import { Button } from "./components/common/Button.js";
import { showToast } from "./components/common/toast.js";
import { ToastHost } from "./components/common/ToastHost.js";
import { UpdateNotice } from "./components/common/UpdateNotice.js";
import { ManualOverlapDialogHost } from "./components/conflicts/ManualOverlapDialogHost.js";
import { ConvertScreen } from "./components/convert/ConvertScreen.js";
import { AppHeader } from "./components/documents/AppHeader.js";
import { CloseAppDialog } from "./components/documents/CloseAppDialog.js";
import { DocumentsDialogs } from "./components/documents/DocumentsDialogs.js";
import { DropOverlay } from "./components/documents/DropOverlay.js";
import { FailedDocument } from "./components/documents/FailedDocument.js";
import { useCanAddDocuments, useOpenDocuments } from "./components/documents/useOpenDocuments.js";
import { EmptyEntitiesHeader } from "./components/entities/EmptyEntitiesHeader.js";
import { EntitiesPanel } from "./components/entities/EntitiesPanel.js";
import { hasAnyGroup } from "./components/entities/entityTree.js";
import { BatchExportDialog } from "./components/export/BatchExportDialog.js";
import { CoreStartError } from "./components/screens/CenteredMessage.js";
import { EntitiesDrawer } from "./components/screens/EntitiesDrawer.js";
import { ErrorBoundary } from "./components/screens/ErrorBoundary.js";
import { LoadScreen } from "./components/screens/LoadScreen.js";
import { ScanScreen } from "./components/screens/ScanScreen.js";
import { TooNarrowScreen } from "./components/screens/TooNarrowScreen.js";
import { useAppPhase } from "./components/screens/useAppPhase.js";
import { useHistoryShortcuts } from "./components/screens/useHistoryShortcuts.js";
import { useLayoutMode } from "./components/screens/useLayoutMode.js";
import { DocumentBar } from "./components/toolbar/DocumentBar.js";
import { PasswordDialog } from "./components/toolbar/PasswordDialog.js";
import { PdfViewer } from "./components/viewer/PdfViewer.js";
import { PreviewPlaceholder } from "./components/viewer/PreviewPlaceholder.js";
import { SelectionHintCard } from "./components/viewer/SelectionHintCard.js";
import { listenConvertRequests } from "./core-adapter/convertRequests.js";
import { startCore, useCoreStart } from "./core-adapter/coreStart.js";
import { enqueueDocuments, pauseWork, selectDocument } from "./core-adapter/documentQueue.js";
import { listenShell } from "./core-adapter/shellBridge.js";
import { useConvertStore } from "./store/convert.store.js";
import { useDetectionStore } from "./store/detection.store.js";
import { useDocumentStore } from "./store/document.store.js";
import { useDocumentTabs, type DocumentTab } from "./store/documentTabs.js";
import { useEntitiesStore } from "./store/entities.store.js";
import { usePipelineStore } from "./store/pipeline.store.js";
import {
  installsWithoutAsking,
  searchesAutomatically,
  useSettingsStore,
} from "./store/settings.store.js";
import { applyTheme } from "./theme.js";
import { sendAutomaticChecksPreference, sendInstallOnQuitPreference } from "./updater/index.js";

export function App() {
  useEffect(() => {
    // PR16.5 (ADR-048 §7 punto 2): hidratar los settings persistidos ANTES
    // de crear el core y derivar el EngineConfigOverrides (§3.7) para que
    // nerEnabled/ocrLanguages/performancePreset guardados en una sesión
    // previa tengan efecto real en el próximo createCore, no solo en
    // reanalyze con documento abierto.
    //
    // `bootstrapAutomaticChecksPreference` (ADR-188 §2, `appStartup.ts`) hace
    // ese `load()` y, inmediatamente después, avisa al shell la preferencia
    // de búsqueda automática persistida — el primero de los dos momentos en
    // que el renderer manda ese mensaje (el otro es guardar un cambio en
    // `SettingsDialog.applyToStore`). Sale a una función aparte, con sus
    // dependencias inyectadas, porque este componente no tiene tests de
    // render (sin jsdom/testing-library, R-12) y el ORDEN —cargar antes de
    // leer y enviar la preferencia— es justo lo que hay que probar.
    bootstrapAutomaticChecksPreference({
      load: () => useSettingsStore.getState().load(),
      getCheckUpdates: () => searchesAutomatically(useSettingsStore.getState().updateMode),
      sendAutomaticChecksPreference,
      getInstallOnQuit: () => installsWithoutAsking(useSettingsStore.getState().updateMode),
      sendInstallOnQuitPreference,
    });
    // Después de hidratar y antes del primer render con contenido: si se
    // aplicara más tarde, la app parpadearía en claro antes de pasar a oscuro.
    applyTheme(useSettingsStore.getState().theme);
    // ADR-223 §2: lo guardado en «Formatos de detección» entra al primer Core.
    useDetectionStore.getState().load();
    void startCore();
    listenShell();
    announceRecovery();
    listenConvertRequests();
  }, []);

  const queued = useDocumentTabs((state) => state.tabs.length > 0);
  const hasDocuments = useOpenDocuments().length > 0;
  const canAdd = useCanAddDocuments();

  return (
    <>
      <ErrorBoundary hasDocuments={hasDocuments}>
        <div className="flex h-screen flex-col overflow-hidden">
          {hasDocuments ? <AppHeader /> : null}
          <div className="min-h-0 flex-1">{queued ? <QueuedDocuments /> : <SingleDocument />}</div>
        </div>
        {hasDocuments ? (
          <DropOverlay
            canAdd={canAdd}
            onFiles={enqueueDocuments}
            note="Se analizan después de los que ya están en espera."
          />
        ) : null}
        <DocumentsDialogs />
        <BatchExportDialog />
        {/* Fuera de las fases a propósito — ver la cabecera. */}
        <PasswordDialog />
      </ErrorBoundary>
      <CloseAppDialog />
      {/*
        De la ventana y no de una pantalla: «Deshacer» de quitar un documento o
        «Ir a ese documento» tienen que sobrevivir al cambio de pantalla. Un
        aviso que es de un documento lo cierra quien cambia de documento.
      */}
      <ToastHost />
      {/*
        Mismo criterio que `PasswordDialog`: una actualización puede quedar
        lista en cualquier pantalla, incluida la de análisis. Flota, así que no
        altera el layout de ninguna.
      */}
      <UpdateNotice />
    </>
  );
}

/** El contenedor volvió a cargar la aplicación después de una caída (ADR-280 §4). */
function announceRecovery(): void {
  if (!new URLSearchParams(window.location.search).has("recovered")) return;
  window.history.replaceState(null, "", window.location.pathname);
  showToast({
    title: "Anonly tuvo que volver a empezar",
    description: "Los documentos que tenías abiertos se cerraron.",
    tone: "warning",
    persistent: true,
  });
}

function SingleDocument() {
  const converting = useConvertStore((state) => state.open);
  const { status } = useCoreStart();
  switch (useAppPhase()) {
    case "load":
      if (status === "failed" || status === "retrying") {
        return <CoreStartError retrying={status === "retrying"} onRetry={() => void startCore()} />;
      }
      return converting ? <ConvertScreen /> : <LoadScreen />;
    case "scan":
      return <ScanScreen />;
    case "work":
      return <WorkLayout />;
  }
}

function QueuedDocuments() {
  const selected = useDocumentTabs((state) => state.selected);
  const running = useDocumentTabs((state) => state.running);
  if (selected) return <SelectedDocument key={selected.id} tab={selected} />;
  if (running) return <ScanScreen key={running.id} />;
  return <PausedQueue />;
}

function SelectedDocument({ tab }: { readonly tab: DocumentTab }) {
  const failed = usePipelineStore((state) => state.stage === PipelineStage.Failed);
  // Sin resumen nunca terminó un análisis: no hay nada que revisar. Un
  // reanálisis que falla sí tiene documento, y su error va en la barra.
  const reviewed = useDocumentStore((state) => state.overview !== null);
  return failed && !reviewed ? <FailedDocument tab={tab} /> : <WorkLayout />;
}

/** La cola en pausa antes de que haya algo para revisar (ADR-256 §4). */
function PausedQueue() {
  const waiting = useDocumentTabs((state) => state.pending.length);
  if (waiting === 0) return null;
  return (
    <main className="flex h-full flex-col items-center justify-center gap-3 bg-bg-primary p-6 text-center">
      <h2 className="text-lg font-semibold text-text-primary">En pausa</h2>
      <p role="status" className="text-sm text-text-secondary">
        {waiting === 1 ? "Falta analizar 1 documento." : `Falta analizar ${waiting} documentos.`}
      </p>
      <Button variant="primary" onClick={() => pauseWork(false)}>
        Reanudar
      </Button>
    </main>
  );
}

/**
 * Panel de trabajo, en las tres formas que decide `layoutMode.ts` (§19 de
 * `roadmap/hitos/Post_Hito10.8_Pendientes.md` explica qué se rompió y por qué son
 * tres y no dos).
 *
 * El cajón se cierra solo al pasar a `wide`: si no, quedaría un overlay
 * abierto sobre un layout que ya tiene la barra al lado, con la lista dos
 * veces en pantalla.
 */
function WorkLayout() {
  const layout = useLayoutMode();
  // ADR-172 §3: `Ctrl/Cmd+Z` y `Ctrl/Cmd+Y` recorren la pila de deshacer.
  // Un solo listener, acá: solo existe mientras se ve la pantalla de trabajo.
  useHistoryShortcuts();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const restoring = useDocumentTabs((state) => state.restoring);
  // El resultado activo de la lupa: lo elige la lupa (en la barra) y lo
  // muestra el visor (debajo). `scrollNonce` fuerza el salto aunque dos
  // resultados caigan en la misma página.
  const [activeMatch, setActiveMatch] = useState<TextMatch | null>(null);
  const [scrollNonce, setScrollNonce] = useState(0);

  function handleActiveMatchChange(match: TextMatch | null): void {
    setActiveMatch(match);
    if (match !== null) setScrollNonce((nonce) => nonce + 1);
  }

  useEffect(() => {
    if (layout !== "drawer") setDrawerOpen(false);
  }, [layout]);

  if (layout === "too-narrow") return <TooNarrowScreen />;

  const drawer = layout === "drawer";
  const viewer =
    restoring === null ? (
      <>
        <PdfViewer activeMatch={activeMatch} scrollNonce={scrollNonce} />
        <SelectionHintCard />
      </>
    ) : (
      <PreviewPlaceholder
        failed={restoring === "failed"}
        onRetry={() => {
          const { selected } = useDocumentTabs.getState();
          if (selected) selectDocument(selected);
        }}
      />
    );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Inert when={restoring !== null} className="relative z-30 shrink-0">
        <DocumentBar
          onActiveMatchChange={handleActiveMatchChange}
          {...(drawer ? { drawer: { open: drawerOpen, onOpen: () => setDrawerOpen(true) } } : {})}
        />
      </Inert>
      {/* `relative`: es el marco de referencia del cajón y su fondo. */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {drawer ? (
          <EntitiesDrawer open={drawerOpen && restoring === null} onOpenChange={setDrawerOpen}>
            <SidebarContent />
          </EntitiesDrawer>
        ) : (
          <Inert
            as="aside"
            when={restoring !== null}
            // `min-w` de 440 px (ADR-169 §2): con menos, el nombre —la única
            // columna que encoge— quedaba en unas pocas letras. Es el mismo
            // ancho que la parte izquierda de `DocumentBar`.
            className="flex w-[38%] min-w-[440px] max-w-[520px] flex-col border-r border-border bg-bg-primary"
          >
            <SidebarContent />
          </Inert>
        )}
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {viewer}
        </main>
      </div>
      <ManualOverlapDialogHost />
    </div>
  );
}

/** A la vista pero sin responder, mientras se rearma la vista (ADR-256 §8). */
function Inert({
  when,
  className,
  children,
  as: Tag = "div",
}: {
  readonly when: boolean;
  readonly className: string;
  readonly children: ReactNode;
  readonly as?: "div" | "aside";
}) {
  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        if (node) node.inert = when;
      }}
      className={className}
    >
      {children}
    </Tag>
  );
}

/**
 * Contenido de la barra lateral, compartido por la columna (`wide`) y el
 * cajón (`drawer`) — el mismo árbol, en dos envases.
 */
function SidebarContent() {
  // Un tipo del documento sin entidades también es contenido del panel (React_Client.md §3.9).
  const hasGroups = useEntitiesStore(
    (state) => hasAnyGroup(state.groupsByType) || state.documentTypes.length > 0,
  );

  // El caso "sin documento" de `UX_Guidelines.md` §11 ya no llega acá: sin
  // documento la app está en `LoadScreen` y esta barra no se monta (ADR-087
  // §1). Lo que queda es el otro caso de esa tabla — hay documento y el
  // análisis no encontró nada — más la ventana en que el escaneo sigue
  // corriendo en segundo plano después del pase temprano (§7.2), donde el
  // árbol vacío es transitorio y el estado real lo dice la barra.
  if (hasGroups) return <EntitiesPanel />;
  return (
    <>
      {/* UX_Guidelines.md §11b.15: «Entidades» y su «Agregar ▾», como en el panel con entidades. */}
      <EmptyEntitiesHeader />
      <EmptyState
        icon={<FileTextIcon className="h-8 w-8" aria-hidden />}
        title="Todavía no hay datos detectados"
        description="Si el análisis ya terminó, podés agregar los que falten a mano."
      />
    </>
  );
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <div className="text-text-secondary opacity-40">{icon}</div>
      <p className="text-sm font-medium text-text-primary">{title}</p>
      <p className="text-sm text-text-secondary">{description}</p>
    </div>
  );
}
