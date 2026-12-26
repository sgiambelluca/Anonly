/**
 * `bus-bridge.ts` — suscribe el `IEventBus` del Core a los 6 stores de
 * Zustand (U-4: "El estado del cliente se actualiza por eventos del bus vía
 * un adapter"). Ningún componente muta un store directamente; todo pasa por
 * acá o por `actions.ts` (en sentido inverso).
 *
 * Fuente de verdad: docs/ui/React_Client.md §2.2.
 *
 * Nota sobre `document.store` (DocumentSlice, §3.1): su único setter,
 * `setPage(id, name, pageCount, sourceKind)`, requiere las 4 columnas de una
 * sola vez. Pero el Core entrega esos datos en dos eventos separados:
 * `DOCUMENT_IMPORTED` (canal `pipeline`) trae `id`/`name` al iniciar el
 * import; `DOCUMENT_PARSED` (canal `pdf`) trae `pageCount`/`sourceKind` al
 * terminar el parseo. Si se difiriera todo hasta `DOCUMENT_PARSED`,
 * `document.store.id` quedaría `null` durante toda la etapa `Extracting` —
 * exactamente cuando `PDF_PASSWORD_REQUIRED` puede requerir
 * `actions.retryWithPassword`, que depende de `document.store.id` para saber
 * qué documento reintentar (`React_Client.md` §2.3). Este bridge resuelve el
 * caso usando el `setState` propio de Zustand (presente en todo store creado
 * con `create()`, más allá de las acciones que declare `DocumentSlice`) para
 * aplicar parches parciales en dos pasos, sin tocar el contrato público de
 * `DocumentSlice` (sigue exponiendo solo `setPage`/`reset`, tal como documenta
 * `React_Client.md` §3.1).
 */

import {
  EngineEvents,
  EventChannel,
  PipelineStage,
  type DocumentOverview,
  type EntityGroup,
  type IEventBus,
  type EventPayloadMap,
  type Unsubscribe,
  type WorkerJobType,
} from "@anonly/anonymization-core";

import { resolveFailedAtStage } from "../components/screens/importFailure.js";
import { useDegradedStore } from "../store/degraded.store.js";
import type { useDocumentStore } from "../store/document.store.js";
import type { useEntitiesStore } from "../store/entities.store.js";
import type { usePipelineStore } from "../store/pipeline.store.js";
import type { useRulesStore } from "../store/rules.store.js";
import type { useSettingsStore } from "../store/settings.store.js";
import type { useUnreadableInkStore } from "../store/unreadableInk.store.js";
import type { useViewerStore } from "../store/viewer.store.js";

/** Bundle de los 7 stores de Zustand (React_Client.md §3), inyectado para poder testear sin montar la app. */
export interface Stores {
  readonly degraded?: Pick<typeof useDegradedStore, "getState">;
  readonly document: Pick<typeof useDocumentStore, "getState" | "setState">;
  readonly entities: Pick<typeof useEntitiesStore, "getState" | "setState">;
  readonly rules: Pick<typeof useRulesStore, "getState" | "setState">;
  readonly pipeline: Pick<typeof usePipelineStore, "getState" | "setState">;
  readonly viewer: Pick<typeof useViewerStore, "getState" | "setState">;
  readonly settings: Pick<typeof useSettingsStore, "getState" | "setState">;
  readonly unreadableInk: Pick<typeof useUnreadableInkStore, "getState" | "setState">;
  readonly getPreviewInteractionRevision?: (documentId: string, pageIndex: number) => number | null;
  /** ADR-249: el resumen del documento; `null` si el Core no lo tiene. */
  readonly getDocumentOverview?: (documentId: string) => DocumentOverview | null;
}

/**
 * ADR-249 §2: guarda el resumen del documento vigente y pasa `pageCount` al
 * suyo. Un documento que ya no es el abierto, o un Core sin el dato, no
 * cambian nada.
 */
function readDocumentOverview(stores: Stores, documentId: string): void {
  if (documentId !== stores.document.getState().id) return;
  const overview = stores.getDocumentOverview?.(documentId) ?? null;
  if (overview === null) return;
  stores.document.setState({ overview, pageCount: overview.pageCount });
}

/**
 * Suscribe `stores` a los eventos del bus documentados en React_Client.md §2.2.
 * Devuelve un `Unsubscribe` combinado (desuscribe todos los handlers).
 */
export function subscribe(
  bus: IEventBus,
  defaults: Stores,
  resolve?: (documentId: string | undefined, event: EngineEvents) => Stores | undefined,
): Unsubscribe {
  // Resolver en cada entrega. Una pestaña puede haber dejado de estar
  // seleccionada o haberse cerrado mientras trabajaba el motor.
  function on<E extends EngineEvents>(
    channel: EventChannel,
    event: E,
    handler: (payload: EventPayloadMap[E], stores: Stores) => void,
  ): Unsubscribe {
    return bus.on(channel, event, (payload) => {
      const id = "documentId" in payload ? payload.documentId : undefined;
      const target = resolve ? resolve(id, event) : defaults;
      if (target) handler(payload, target);
    });
  }
  const unsubs: Unsubscribe[] = [];

  /*
   * `WORKER_JOB_FAILED` solo trae `jobId` y `error` — no dice de qué motor era
   * el job. El tipo viaja en `WORKER_JOB_DISPATCHED`, así que hay que
   * recordarlo entre los dos eventos. Se limpia al completar o fallar, y de
   * cero por documento, para que el mapa no crezca con la sesión.
   *
   * Deriva del contrato (`Contracts.md` §8) y no del formato del `jobId`:
   * hoy es `"<type>-<n>-<timestamp>"`, pero eso no lo garantiza ningún doc.
   */
  const jobTypeById = new Map<string, WorkerJobType>();

  function contarFallo(stores: Stores, job: WorkerJobType): void {
    const previas = stores.pipeline.getState().failedJobs;
    stores.pipeline.setState({
      failedJobs: { ...previas, [job]: (previas[job] ?? 0) + 1 },
    });
  }

  // ─── Pipeline (canal `pipeline`) ───

  unsubs.push(
    on(EventChannel.Pipeline, EngineEvents.DOCUMENT_IMPORTED, (payload, stores) => {
      stores.document.setState({ id: payload.documentId, name: payload.name });
      stores.pipeline.setState({
        currentVersion: 0,
        exportedVersion: null,
        exportingVersion: null,
        savedVersion: null,
        saveOutcome: null,
        exportResult: null,
        exportOptions: null,
      });
      // Documento nuevo, cuenta nueva: si no, el aviso de un análisis viejo
      // sobrevive al siguiente y acusa a un documento que no tuvo el problema.
      jobTypeById.clear();
      // ADR-168 §4/§5: el mapa de pasos y la etapa del fallo son del
      // documento que se abre, no del anterior.
      stores.pipeline.setState({
        failedJobs: {},
        skippedFormats: [],
        failedAtStage: null,
        visitedStages: new Set(),
      });
    }),
  );

  // ─── Regex (canal `regex`) ───
  //
  // ADR-220 §6 / ADR-229 §7: los formatos del usuario que no se aplicaron en
  // alguna página. "Ausente ≡ ninguno" (`04_Event_System.md` §5), así que `?? []`
  // y no un early-return: un `reanalyze` que ya no falla tiene que poder apagar
  // el aviso.
  unsubs.push(
    on(EventChannel.Regex, EngineEvents.REGEX_FINISHED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      stores.pipeline.setState({ skippedFormats: payload.skippedFormats ?? [] });
    }),
  );

  // ─── Workers (canal `workers`) ───
  //
  // Un job que falla NO es un `PIPELINE_FAILED`: el pool rechaza ese job y el
  // pipeline sigue hasta `Ready`. Hasta este cableado nada de esto llegaba a
  // ningún store, así que la única señal de que un motor entero se murió era
  // un `occurrenceCount: 0` indistinguible de "no había nada que detectar".

  unsubs.push(
    on(EventChannel.Workers, EngineEvents.WORKER_JOB_DISPATCHED, (payload) => {
      jobTypeById.set(payload.jobId, payload.type);
    }),
  );

  unsubs.push(
    on(EventChannel.Workers, EngineEvents.WORKER_JOB_COMPLETED, (payload) => {
      jobTypeById.delete(payload.jobId);
    }),
  );

  unsubs.push(
    on(EventChannel.Workers, EngineEvents.WORKER_JOB_FAILED, (payload, stores) => {
      const job = jobTypeById.get(payload.jobId);
      jobTypeById.delete(payload.jobId);
      // Una vista del editor y la detección en segundo plano pueden coincidir.
      // Este evento no identifica el documento. En la cola contamos el fallo
      // de vista por PREVIEW_PAGE_FAILED, que sí trae su id.
      if (stores !== defaults && job === "render-page") return;
      // Sin el `dispatched` correspondiente no se puede atribuir el fallo a un
      // motor; contarlo bajo una etiqueta inventada sería peor que no contarlo.
      if (job !== undefined) contarFallo(stores, job);
    }),
  );

  // ─── OCR (canal `ocr`) ───
  //
  // Una página que el OCR no puede leer no siempre pasa por un worker caído
  // (`ocr.engine.ts` emite esto por cualquier fallo de página y sigue con la
  // siguiente). Cae en el mismo balde: texto que nadie llegó a revisar.

  unsubs.push(
    on(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, (_payload, stores) => {
      contarFallo(stores, "ocr-page");
    }),
  );

  // ADR-152 §3/§4: la pantalla de escaneo necesita saber por cuál página va
  // el OCR para mostrar "página X de Y" — el dato lo trae el propio evento
  // (`pageIndex`), sin instrumentar nada nuevo en el Core. Se limpia solo:
  // `closeDocument` ya llama `usePipelineStore.getState().reset()`
  // (`actions.ts`), y `lastOcrPageIndex` vuelve a `null` con el resto del
  // estado por documento.
  //
  // ADR-152 §3: "el contador nunca retrocede dentro de una etapa". El OCR
  // despacha en paralelo (`ocrPoolSize` páginas a la vez), así que
  // `OCR_PAGE_FINISHED` no llega en orden de `pageIndex` — quedarse con el
  // último que llegó, sin más, deja ver "página 2 de 20" y después "página 1
  // de 20" bajo la misma etiqueta. `Math.max` conserva el mayor `pageIndex`
  // visto hasta ahora en esta etapa; el reset a `null` de `closeDocument`
  // (arriba) es lo que lo vuelve a poner en cero para el próximo documento,
  // no un mínimo artificial acá.
  //
  // N-3 (revisión, ronda B): `ocr.engine.ts` (~607-613) emite
  // `OCR_PAGE_FINISHED` sin chequear `abortSignal` — un evento tardío del
  // documento A puede llegar después de que el usuario ya abrió B. Sin este
  // filtro, `Math.max` lo dejaría pegado para TODA la etapa de OCR de B (un
  // número alto de A nunca lo supera un B recién empezado). Mismo filtro por
  // `documentId` que ya usa `PREVIEW_UPDATED` más abajo.
  unsubs.push(
    on(EventChannel.Ocr, EngineEvents.OCR_PAGE_FINISHED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      const previous = stores.pipeline.getState().lastOcrPageIndex;
      stores.pipeline.setState({
        lastOcrPageIndex: Math.max(previous ?? -1, payload.pageIndex),
      });

      // ADR-190 §4: el veredicto viaja por página en el mismo evento —
      // "ausente ≡ false" (`unreadableInk?: true`, `Contracts.md`), así que
      // `?? false` y no un early-return: una página que ahora se lee bien
      // (un `reanalyze` de OCR la reprocesó) tiene que poder apagar la marca.
      stores.unreadableInk
        .getState()
        .setPageVerdict(payload.pageIndex, payload.unreadableInk === true);
    }),
  );

  unsubs.push(
    on(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, (payload, stores) => {
      // ADR-168 §5: `ScanSteps` necesita saber por qué etapas se pasó (el paso
      // "Leer" se marca terminado sin OCR si el pipeline saltó a `Detecting`).
      const visited = stores.pipeline.getState().visitedStages;
      stores.pipeline.setState({
        stage: payload.stage,
        progress: payload.progress,
        // El contador de la conversión o la lectura no es el de detección.
        ...(payload.stage === stores.pipeline.getState().stage ? {} : { current: 0, total: 0 }),
        ...(visited.has(payload.stage)
          ? {}
          : { visitedStages: new Set([...visited, payload.stage]) }),
      });
      // ADR-249 §2: al llegar a Ready (la primera vez y tras cada re-análisis)
      // se lee el resumen del documento. Trae las páginas del texto que no se
      // ve, que `DOCUMENT_PARSED.pageCount` no cuenta, y las leídas con el
      // texto del escáner, que un re-análisis puede cambiar.
      if (payload.stage === PipelineStage.Ready) {
        readDocumentOverview(stores, payload.documentId);
      }
    }),
  );

  unsubs.push(
    on(EventChannel.Pipeline, EngineEvents.PIPELINE_PROGRESS, (payload, stores) => {
      stores.pipeline.setState({ current: payload.current, total: payload.total });
    }),
  );

  unsubs.push(
    on(EventChannel.Pipeline, EngineEvents.PIPELINE_READY, (payload, stores) => {
      stores.pipeline.setState({
        stage: PipelineStage.Ready,
        groupCount: payload.groupCount,
        conflictCount: payload.conflictCount,
      });
      // ADR-249 §2: por si el Ready llega solo por acá.
      readDocumentOverview(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Pipeline, EngineEvents.PIPELINE_CANCELLED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      /*
       * `modelLoading` se limpia junto con el stage, y no es cosmético: el
       * label le da prioridad **sobre** el stage, así que cancelar mientras el
       * modelo cargaba dejaba "Preparando el detector de nombres…" en pantalla
       * hasta que la carga terminara sola — y recién ahí aparecía "Cancelado".
       * Al usuario le parecía que cancelar no había hecho nada.
       */
      // React_Client.md §2.2 regla 2: cancelar un reanálisis deja el documento
      // en `Ready` (Orchestrator §13.22), y cancelar un export lo devuelve a la
      // etapa que tenía, que ya llegó por `PIPELINE_STAGE_CHANGED` (caso 9).
      // Solo la importación termina en `Cancelled`.
      const { reanalyzeInFlight, exportingVersion, stage: current } = stores.pipeline.getState();
      const stage = reanalyzeInFlight
        ? PipelineStage.Ready
        : exportingVersion !== null
          ? current
          : PipelineStage.Cancelled;
      stores.pipeline.setState({
        stage,
        modelLoading: null,
        exportingVersion: null,
        exportProgress: null,
      });
      // ADR-279: un reanálisis cortado deja páginas a medias; el aviso sale de acá.
      if (reanalyzeInFlight) readDocumentOverview(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      // ADR-168 §4: el Orchestrator emite `PIPELINE_FAILED` sin un
      // `PIPELINE_STAGE_CHANGED` a `Failed` antes, así que el `stage` del store
      // en este momento es la última etapa observada. Se guarda para decidir
      // si fue un fallo de importación (vuelve a ①) o no (banner en ②b).
      const previous = stores.pipeline.getState();
      stores.pipeline.setState({
        stage: PipelineStage.Failed,
        error: payload.error,
        failedAtStage: resolveFailedAtStage(previous.stage, previous.failedAtStage),
        exportingVersion: null,
        exportProgress: null,
      });
    }),
  );

  // ─── PDF (canal `pdf`) ───
  // Solo DOCUMENT_PARSED: PDF_PASSWORD_REQUIRED lo escucha directo el
  // PasswordDialog (Components.md §2.7, ADR-034 §4), no este bridge.
  // PDF_INVALID no se re-suscribe acá: el Orchestrator lo traduce siempre a
  // PIPELINE_FAILED (Orchestrator.md §13 caso 4), ya cubierto arriba.

  unsubs.push(
    on(EventChannel.Pdf, EngineEvents.DOCUMENT_PARSED, (payload, stores) => {
      stores.document.setState({
        pageCount: payload.pageCount,
        sourceKind: payload.sourceKind,
        sourceFormat: payload.sourceFormat,
      });
    }),
  );

  // ─── NER (canal `ner`) ───

  unsubs.push(
    on(EventChannel.Ner, EngineEvents.NER_MODEL_LOADING, (payload, stores) => {
      // ADR-134: NER puede avisar tarde tras PIPELINE_CANCELLED. El label de
      // modelLoading tiene prioridad visual y no debe tapar "Cancelado".
      if (stores.pipeline.getState().stage === PipelineStage.Cancelled) return;
      stores.pipeline.setState({
        modelLoading: { modelId: payload.modelId, progress: payload.progress },
      });
    }),
  );

  unsubs.push(
    on(EventChannel.Ner, EngineEvents.NER_MODEL_READY, (_payload, stores) => {
      stores.pipeline.setState({ modelLoading: null });
    }),
  );

  // ─── Grouping (canal `grouping`) ───

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_CREATED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      if (findGroup(stores, payload.group.id) !== undefined) return;
      stores.entities.getState().addGroup(payload.group);
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      const previous = findGroup(stores, payload.group.id);
      if (previous !== undefined && !groupExportStateChanged(previous, payload.group)) return;
      stores.entities.getState().updateGroup(payload.group);
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_REMOVED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      if (findGroup(stores, payload.groupId) === undefined) return;
      stores.entities.getState().removeGroup(payload.groupId);
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.GROUP_REPLACEMENT_CHANGED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      const group = findGroup(stores, payload.groupId);
      if (
        group === undefined ||
        (group.replacementMode === payload.mode && group.replacementValue === payload.value)
      )
        return;
      stores.entities.getState().updateReplacement(payload.groupId, payload.mode, payload.value);
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.GROUP_TOGGLED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      const group = findGroup(stores, payload.groupId);
      if (group === undefined || group.enabled === payload.enabled) return;
      stores.entities.getState().updateGroup({ ...group, enabled: payload.enabled });
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.CONFLICT_DETECTED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      if (stores.entities.getState().conflicts.some((item) => item.id === payload.conflict.id))
        return;
      stores.entities.getState().addConflict(payload.conflict);
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  unsubs.push(
    on(EventChannel.Grouping, EngineEvents.CONFLICT_RESOLVED, (payload, stores) => {
      if (payload.documentId !== stores.document.getState().id) return;
      const conflict = stores.entities
        .getState()
        .conflicts.find((item) => item.id === payload.conflictId);
      if (conflict === undefined || conflict.resolved) return;
      // ADR-083 §3: el tipo elegido viaja en el evento y hay que guardarlo —
      // sin esto `ConflictDialog` sigue mostrando el `resolvedType` que traía
      // el `CONFLICT_DETECTED` original, o sea el tipo VIEJO después de que el
      // usuario eligió otro. Mismo patrón que el bug de `updateGroup`: el
      // store fue el único lugar donde el contrato no se migró.
      stores.entities.getState().resolveConflict(payload.conflictId, payload.entityType);
      markExportContentChanged(stores, payload.documentId);
      invalidateInteractionGeometry(stores, payload.documentId);
    }),
  );

  // ─── Render (canal `render`) ───

  // PREVIEW_PAGE_FAILED **sí** necesita wiring, y la nota anterior decía lo
  // contrario: "al no llegar nunca un PREVIEW_UPDATED, `PageCanvas` ya dibuja
  // el skeleton gris". Es cierto para el dibujo y falso para el usuario —
  // dejaba un fallo permanente y una página que todavía no renderizó en el
  // MISMO estado, un rectángulo gris indistinguible. Con el fallo real que
  // motivó esto (`Post_Hito10.8_Pendientes.md` §21) el visor entero quedaba
  // gris sin una sola señal de que algo había fallado, ni en pantalla ni en
  // consola (el `warn` del motor va a un logger nulo).
  unsubs.push(
    on(EventChannel.Render, EngineEvents.PREVIEW_PAGE_FAILED, (payload, stores) => {
      if (stores !== defaults) contarFallo(stores, "render-page");
      // Sin `kind`: `PreviewPageFailed` no lo trae (ver `viewer.store.ts`).
      stores.viewer.getState().setPageFailed(payload.pageIndex);
    }),
  );

  unsubs.push(
    on(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, (payload, stores) => {
      const activeDocumentId = stores.document.getState().id;
      if (payload.documentId !== activeDocumentId) return;
      const geometry = payload.interactionGeometry;
      const currentRevision =
        payload.kind === "anonymized"
          ? (stores.getPreviewInteractionRevision?.(payload.documentId, payload.pageIndex) ?? null)
          : null;
      if (geometry !== undefined && geometry.revision !== currentRevision) return;
      const acceptedGeometry =
        geometry !== undefined && geometry.revision === currentRevision ? geometry : undefined;
      stores.viewer
        .getState()
        .setPreview(payload.pageIndex, payload.kind, payload.canvasBlobUrl, acceptedGeometry);

      // ADR-062 §3: **solo** el panel anonimizado trae veredicto. El original
      // se renderiza sin reemplazos, así que emite el array vacío por
      // construcción y borraría lo que el anonimizado había levantado.
      //
      // ADR-062 §2 — ausente ≡ vacío: `?? []` y no un early-return. Tratar la
      // ausencia como "no sé" (y no actualizar) deja marcas viejas encendidas
      // después de que el usuario arregló el reemplazo.
      //
      // ADR-062 §3 dice "por documento", y el store guarda solo por página: la
      // guarda que lo hace cierto es ésta. El Orchestrator documenta que un
      // PREVIEW_UPDATED puede llegar tarde, después de cerrar el documento;
      // sin el filtro, ese evento rezagado sembraría el veredicto de un
      // documento muerto sobre el que se acaba de abrir.
      if (payload.kind === "anonymized") {
        (stores.degraded ?? useDegradedStore)
          .getState()
          .setPageVerdict(payload.pageIndex, payload.degraded ?? []);
      }
    }),
  );

  // ─── Export (canal `export`) ───

  unsubs.push(
    on(EventChannel.Export, EngineEvents.EXPORT_PROGRESS, (payload, stores) => {
      if (
        payload.documentId !== stores.document.getState().id ||
        stores.pipeline.getState().exportingVersion === null
      )
        return;
      stores.pipeline.setState({
        exportProgress: { current: payload.current, total: payload.total },
      });
    }),
  );

  // EXPORT_FINISHED/EXPORT_FAILED limpian exportProgress (bug #7 del
  // Escenario 1 E2E, 2026-07-22): sin esto, PipelineStatus (`toolbar/
  // pipelineStageLabel.ts`) muestra el último "Exportando página N de N…"
  // para siempre tras terminar el export (`React_Client.md` §2.2).
  unsubs.push(
    on(EventChannel.Export, EngineEvents.EXPORT_FINISHED, (payload, stores) => {
      const pending = stores.pipeline.getState().exportingVersion;
      if (payload.documentId !== stores.document.getState().id || pending === null) return;
      stores.pipeline.setState({
        exportResult: { blobUrl: payload.blobUrl, sizeBytes: payload.sizeBytes },
        exportProgress: null,
        exportedVersion: pending,
        exportingVersion: null,
      });
    }),
  );

  unsubs.push(
    on(EventChannel.Export, EngineEvents.EXPORT_FAILED, (payload, stores) => {
      const pending = stores.pipeline.getState().exportingVersion;
      if (pending === null || stores.document.getState().id !== payload.documentId) return;
      stores.pipeline.setState({
        error: payload.error,
        exportProgress: null,
        exportingVersion: null,
      });
    }),
  );

  return () => {
    unsubs.forEach((unsub) => {
      unsub();
    });
  };
}

function markExportContentChanged(stores: Stores, documentId: string): void {
  if (stores.document.getState().id !== documentId) return;
  stores.pipeline.setState({ currentVersion: stores.pipeline.getState().currentVersion + 1 });
}

function findGroup(stores: Stores, groupId: string) {
  for (const groups of stores.entities.getState().groupsByType.values()) {
    const group = groups.find((item) => item.id === groupId);
    if (group !== undefined) return group;
  }
  return undefined;
}

function groupExportStateChanged(previous: EntityGroup, next: EntityGroup): boolean {
  return (
    previous.type !== next.type ||
    previous.canonicalValue !== next.canonicalValue ||
    previous.enabled !== next.enabled ||
    previous.replacementMode !== next.replacementMode ||
    previous.replacementValue !== next.replacementValue ||
    previous.members !== next.members
  );
}

function invalidateInteractionGeometry(stores: Stores, documentId: string): void {
  if (stores.document.getState().id !== documentId) return;
  const viewer = stores.viewer.getState();
  for (const [pageIndex, geometry] of viewer.interactionGeometryByPage) {
    if (stores.getPreviewInteractionRevision?.(documentId, pageIndex) !== geometry.revision) {
      viewer.clearInteractionGeometry(pageIndex);
    }
  }
  stores.viewer.getState().bumpInteractionEpoch();
}

/**
 * Suscripción **directa** de la UI al canal `pdf` para `PDF_PASSWORD_REQUIRED`
 * (`ui/Components.md` §2.7, `ADR-034-Auditoria-Pre-Hito9-Orchestrator.md` §4:
 * "la UI se suscribe directamente al canal pdf", a diferencia del resto de los
 * eventos de esta suscripción-adaptador — deliberadamente **no** incluidos en
 * `subscribe()` de arriba porque no mutan ningún store (el comentario junto a
 * `DOCUMENT_PARSED` ya lo aclaraba). Vive acá, y no en el componente, porque
 * `ui/Components.md` §13 regla 6 exige que las suscripciones al bus vivan en
 * `core-adapter`, no en componentes: `PasswordDialog` llama a esta función
 * dentro de su propio `useEffect`, que solo conecta el callback del adapter al
 * estado local del diálogo (abrir/cerrar), sin tocar el bus directamente.
 *
 * No hay evento equivalente para "contraseña incorrecta": el mismo
 * `PDF_PASSWORD_REQUIRED` se re-emite para el mismo `documentId` cuando el
 * reintento de `retryWithPassword` vuelve a fallar (`core/Orchestrator.md` §13
 * caso 3) — el handler recibe la misma notificación las veces que haga falta.
 */
export function subscribePasswordRequired(
  bus: IEventBus,
  handler: (documentId: string) => void,
): Unsubscribe {
  return bus.on(EventChannel.Pdf, EngineEvents.PDF_PASSWORD_REQUIRED, (payload) => {
    handler(payload.documentId);
  });
}

/**
 * ADR-242 §3 y ADR-247 §2: un Office cifrado pide su contraseña con el mismo
 * diálogo. A diferencia del PDF, el evento dice si la que llegó era la
 * equivocada (`incorrect`), y el documento espera en `Importing`.
 */
export function subscribeOfficePasswordRequired(
  bus: IEventBus,
  handler: (documentId: string, incorrect: boolean) => void,
): Unsubscribe {
  return bus.on(EventChannel.Convert, EngineEvents.OFFICE_PASSWORD_REQUIRED, (payload) => {
    handler(payload.documentId, payload.incorrect);
  });
}
