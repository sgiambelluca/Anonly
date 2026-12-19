/**
 * @anonly/render-engine — `RenderEngine` (implementa `IEngine`).
 *
 * Fuente de verdad: docs/core/Render_Engine.md (v1.16.0, ADR-030, ADR-031,
 * ADR-034, ADR-037, ADR-043, ADR-044, ADR-050, ADR-053, ADR-056, ADR-059,
 * ADR-065, ADR-144, ADR-156).
 *
 * ADR-156 (2026-09-11 — el preview no guarda ni transporta los píxeles que
 * nadie lee): `RenderPageOutput.imageData` pasa a opcional y queda siempre
 * ausente en la práctica — verificado sobre todo el repo, ningún consumidor
 * lo lee en ninguno de los dos `mode`. `InternalCacheEntry` deja de
 * retenerlo (`estimateEntryBytes` cuenta solo `encoded`), y el kernel deja
 * de incluirlo en el resultado que cruza el `postMessage` cuando
 * `mode: "preview"` (`KernelRenderResult.imageData`, `worker/kernel.ts`) —
 * en `mode: "full"` no cambia nada. Ver §6, §10, §12, §13 caso 37.
 * ADR-055 NO está en esa lista: es un PR preventivo de endurecimiento (D2 de
 * la serie D1..D4 de `roadmap/MVP.md`, ADR-055 §9 fila "3-5") que no cambia
 * ningún contrato público ni comportamiento
 * documentado en el spec — solo angosta el puerto interno de este archivo
 * (nota más abajo), así que Render_Engine.md no se toca (R-21).
 *
 * ADR-144 (2026-09-09 — el input se registra ya; el trabajo se planifica,
 * H-09B de la campaña de hardening, resuelve D-08 del plan): el seed
 * (`Orchestrator.seedAnonymizedPreview`) llama `renderPage` por cada página
 * del documento sin esperar, y `WorkerPool.enqueue` acepta encolar de más
 * aunque pase `maxQueue` (emite `WORKER_POOL_SATURATED` y encola igual) — en
 * un expediente de 200 páginas eso son ~200 renders lanzados en el mismo
 * turno. Posponer `renderPage` entero para acotar la cola rompería
 * `rememberInput` (nota de implementación 1, abajo), que tiene que correr YA
 * para que la reconstrucción de `RENDER_REQUESTED` no pierda reemplazos: las
 * dos mitades de `renderPage` tienen urgencias distintas. `rememberInput`
 * sigue sincrónico al principio de `renderPageInternal`, sin condicionar a
 * nada (§1 del ADR); lo que se demora es el trabajo PESADO —cache check +
 * dispatch al kernel— y SOLO para `mode: "preview"` (`mode: "full"`/export
 * sigue despachando inmediato, prioridad 1000, bit a bit como antes). Ese
 * trabajo pasa por `PreviewRenderScheduler` (`./preview-scheduler.ts`, no
 * exportado desde `index.ts` — wiring interno, mismo criterio que
 * `RenderJobPool`): coalesce por clave `documentId|pageIndex|kind|mode|
 * scale|imageFormat` (§3 — sin `replacements`/`annotations`, que es
 * justamente lo que cambia entre una ráfaga de ediciones sobre la misma
 * página) y acota la concurrencia a `ctx.config.workerPool.renderPoolSize`
 * despachos de preview EN VUELO a la vez (§4), con el cupo reservado ANTES
 * de despachar. Una solicitud nueva sobre una clave con trabajo pendiente
 * reemplaza el descriptor (bump de generación + `Math.max` de prioridad) y
 * devuelve la MISMA promesa — no dispara nada nuevo; si el kernel resuelve
 * con una generación vieja (alguien coalesció una solicitud más nueva
 * mientras corría), el resultado se descarta sin cachear ni emitir
 * `PREVIEW_UPDATED` y se redespacha leyendo el input VIGENTE
 * (`lastAnonymizedInputs`/`lastOriginalInputs`, nunca el snapshot que armó
 * la entrada — §5). Prioridad (§7, la fila que `05_Worker_Architecture.md`
 * §6.2 ya documentaba y el código no implementaba: preview visible=70, no
 * visible=20): la decide `renderPageInternal` a partir del
 * `participatesInSupersede` que YA recibía (viene de `handleRenderRequested`
 * → 70; llamada directa, seed/flush mediado → 20), sin parámetro nuevo en la
 * firma pública. El mecanismo de supersede de ADR-037 §4 (`pendingRenders`,
 * checkpoint antes/después del kernel) NO se toca: son dos coalescings
 * ortogonales — ADR-037 detecta "cambió la escala pedida para esta clave SIN
 * escala"; ADR-144 coalesce por una clave que SÍ incluye `scale`, y solo
 * bajo `mode: "preview"` (ver el comentario de `previewSchedulerKey`). Baja
 * de documento (§8): `clearDocumentState`/`dispose` propagan a
 * `previewScheduler.clearDocument`/`.clear()` — un descriptor que sobreviva
 * a un `unloadDocument` es la fuga que el ADR declara en sus Consecuencias.
 * Sin cambios de contrato (`Contracts.md` intacto), sin tocar el camino de
 * export, la mediación de ADR-044 del lado del Orchestrator ni `WorkerPool`
 * (ADR-144, "Lo que no toca").
 *
 * ADR-065 (2026-08-09 — `rasterizePage` acepta un recorte, Hito 10.8 PR6):
 * quinto parámetro opcional `region?: BoundingBox` (§6/§13 caso 30). El motor
 * no la valida acá (no tiene las dimensiones de página en puntos, solo el
 * kernel las conoce vía `pageProxy.getViewport()`): la reenvía tal cual en el
 * payload existente de `rasterizePage`, sin `WorkerJobType` nuevo. El campo
 * es `RasterizePagePayload.region` de `@anonly/shared` (`03_Data_Model.md`
 * §18, `05_Worker_Architecture.md` §7.4): la forma que cruza el `postMessage`
 * se declara en un solo lugar, mismo criterio que `lineWords` en
 * `RenderPagePayload` (ADR-058 §5). Sin `region`,
 * comportamiento previo a ADR-065 bit a bit — no participa de cache/eventos/
 * supersede, mismo perfil que el resto de `rasterizePage` (ADR-034 §1).
 *
 * ADR-059 (2026-08-06 — `renderLegendPage`, desde ADR-219 §6
 * `renderLegendPages`: las páginas de leyenda del
 * export): método público nuevo, sin `documentId` en su firma —es la ÚNICA
 * excepción del motor a la precondición de `loadDocument` que rige todo el
 * resto (§13 caso 29)—, que construye un `RenderLegendPayload` y despacha
 * por el mismo `this.pool.dispatch(...)` que `rasterizePage` (nota 7 de
 * abajo): mismo mecanismo, sin cache LRU, sin supersede y sin eventos (mismo
 * perfil que `rasterizePage`, ADR-034 §1). El resultado se decodifica con
 * `decodeRenderLegendResult` (reusa el guard `isEncodedPageImage` ya
 * definido para `decodeKernelRenderResult`) — mismo criterio ADR-055 que el
 * resto de esta lista, aunque la operación es nueva y no formaba parte del
 * alcance original de ADR-055 §2. Sin `documentId`/`pageIndex` reales para
 * los mensajes de error, se reusa el mismo rótulo sintético que
 * `worker/kernel.ts#kernelRenderLegendPage` usa para sus propios helpers
 * internos (`"(legend)"`/`-1`) — nunca contenido del documento
 * (Code_Standards.md §9). Prioridad de despacho 1000, igual que el resto del
 * camino de export (`05_Worker_Architecture.md` §6.2: "aplica al camino
 * completo del export"), porque solo se invoca desde
 * `RenderPageProvider.renderLegend` durante un export.
 *
 * ADR-055 (2026-07-31 — el resultado que cruza un Worker se decodifica con
 * un guard, nunca con un cast): `RenderJobPool` angosta `dispatch` Y
 * `broadcast` (nota 7, más abajo) de `Promise<T>` genérico a
 * `Promise<unknown>`/`Promise<ReadonlyArray<unknown>>`. Ese `<T>` era una
 * afirmación que el compilador no podía verificar — del otro lado de `run()`
 * puede haber cruzado un `postMessage` real. Con `unknown`, el compilador
 * obliga a pasar por uno de los tres decoders definidos junto a
 * `IMMEDIATE_POOL` (`decodeKernelRenderResult`, `decodeRasterizeResult`,
 * `decodeLoadDocumentResult`) antes de tocar `imageData`/`encoded`/
 * `pageCount`: no hay otra forma de escribir el consumidor. Este motor NUNCA
 * tuvo el bug de ADR-055 Contexto §1 (exclusivo de `ner-engine`): las cuatro
 * operaciones que cruzan el puerto (`renderPageInternal`/`rasterizePage` vía
 * `dispatch`; `loadDocument`/`unloadDocument`/`reprimeWorkers` vía
 * `broadcast`) tienen cada una UNA sola forma legítima de resultado,
 * idéntica en el camino remoto (`worker/entry.ts` postea el `result` pelado
 * de la función de kernel correspondiente, sin sobre adicional) y en el
 * in-process (`IMMEDIATE_POOL` invoca la misma función de kernel) — ver el
 * comentario de cada decoder para la prueba de paridad puntual.
 *
 * Alcance de `broadcast` (decisión propia de este PR: ADR-055 §2 enumera los
 * puertos por motor — `RenderJobPool` entre ellos — sin bifurcar método por
 * método dentro de cada uno): se angosta igual que `dispatch` porque el
 * invariante de ADR-055 §1 ("ningún valor que haya cruzado la frontera de un
 * Worker se consume sin decodificar") no distingue por qué método del puerto
 * cruzó — `broadcast` pasa por el mismo `postMessage`/mismo cast a ciegas
 * (`result as TResult` en `WorkerPool#sendBroadcastToWorker`,
 * `../../src/worker-pool.ts`, que ADR-055 §8 deja intacto por ser
 * transporte) que `dispatch`. De las tres operaciones que usan `broadcast`,
 * solo `loadDocument` CONSUME un campo del resultado (`pageCount`) — tiene
 * decoder real. `unloadDocument`/`reprimeWorkers` nunca leen ningún campo
 * del valor resuelto (ver sus comentarios puntuales, más abajo en este
 * archivo) — deliberadamente sin decoder: no hay "consumo" que proteger.
 *
 * Fallo de decodificación por operación (criterio ADR-055 §3: nunca
 * `[]`/`undefined` en silencio, "que falle ruidosamente es el punto"; razón
 * completa en el comentario de cada decoder): `renderPageInternal`/
 * `rasterizePage` lanzan `RenderPageFailedError` — spec §11/§6 ya mapean
 * "Fallo de pdfjs/canvas" a esa clase, y una forma de kernel irreconocible
 * ES esa categoría de fallo; retryable, y agotados los reintentos de
 * `renderPagesInternal` emite `PREVIEW_PAGE_FAILED` y continúa con las demás
 * páginas del batch — mismo patrón que `ocr-engine` (evento observable de
 * fallo puntual por página, nada se disfraza de resultado sano).
 * `loadDocument` lanza `RenderFailedError` (misma clase que el chequeo
 * preexistente, inmediatamente adyacente en el código, para "load-document
 * no devolvió resultado de ningún worker": no recuperable, aborta la carga
 * del documento completo — acá no hay noción de "página" que tolerar).
 * Ninguna de las cuatro operaciones necesitó la maquinaria de escalada de
 * `ner-engine` (`NerDispatchEnvelopeError`/`NerDispatchDecodeFailure`): a
 * diferencia de NER, acá ninguna forma de fallo de decodificación puede
 * disfrazarse de "no había nada que renderizar" — o hay una imagen usable o
 * hay un error observable, nunca un silencio.
 *
 * ADR-050 (2026-07-30 — el password de un PDF protegido llega hasta
 * `loadDocument`): tercer parámetro opcional `password?: string`. Reparto
 * exacto de dónde vive (ADR-050 §2): este archivo (host) lo retiene en
 * `RetainedDocument.password`, junto a `{ buffer, pageCount }`, únicamente
 * para re-primear workers nuevos o reemplazados (`reprimeWorkers`, ADR-043
 * §5) — se borra en `unloadDocument`/`dispose` igual que el resto de
 * `RetainedDocument` (nada nuevo que limpiar: ya viaja dentro del mismo
 * objeto que `documents.delete`/`documents.clear` ya cubrían). El **kernel**
 * (`./worker/kernel.ts#kernelLoadDocument`) lo usa en `getDocument({ data,
 * password })` y no lo guarda — una vez abierto el `PDFDocumentProxy`, no se
 * vuelve a necesitar. Nunca en logs ni eventos (`08_Security_Model.md` §6,
 * enmendada por ADR-050 §3). Parámetro opcional: ningún call site existente
 * cambia de comportamiento.
 *
 * ADR-044 (2026-07-23 — el motor deja de escuchar eventos de Grouping; el
 * delta render por overrides se retira): los reemplazos autoritativos del
 * preview `anonymized` llegan por invocación directa del Orchestrator
 * (`renderPage({ kind: "anonymized", mode: "preview", replacements })`,
 * computados desde el snapshot de Grouping — `Orchestrator.md` §2/§8/§13
 * casos 26-27). Se retiran de este archivo: las suscripciones a
 * `GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED`, el método público
 * `requestDeltaRender` (sin callers externos), el estado `groupOverrides` +
 * `applyReplacementOverrides`/`applyAnnotationOverrides`, y el índice
 * `pageIndex → groupIds` (`pageGroupIndex`, cuyo único consumidor era
 * `requestDeltaRender`). Motivo: el primer render `anonymized` salía con
 * `replacements: []` y dejaba `pageGroupIndex` vacío para siempre (deadlock
 * de arranque del preview), y el mecanismo de overrides era lossy (un toggle
 * off→on no podía resucitar los `Replacement` filtrados del input recordado).
 * `lastAnonymizedInputs`/`lastOriginalInputs` se conservan intactos
 * (reconstrucción de `RENDER_REQUESTED`, nota 1 de abajo), igual que todo el
 * reparto host/worker, supersede y cache de ADR-043/ADR-037. Canal
 * escuchado: solo `EventChannel.UI` (`RENDER_REQUESTED`).
 *
 * ADR-043 (reparto host/worker, Hito 10 PR13): la clase `RenderEngine` queda
 * ENTERA host-side — todo su estado (`documents`, cache LRU,
 * `lastAnonymizedInputs`/`lastOriginalInputs`, `pendingRenders`), sus
 * suscripciones al bus, el supersede (ADR-037 §4) y la emisión de
 * eventos/blob URLs. El trabajo que SÍ cruza al
 * worker —rasterización pdfjs + composición OffscreenCanvas + encode— vive en
 * el **kernel** sin estado por documento (`./worker/kernel.ts`,
 * `05_Worker_Architecture.md` §7.4), invocado siempre a través de
 * `this.pool.dispatch({ run, payload })`: con una `RenderPool` real
 * (inyectada por el façade en `createCore`, ver `create-core.ts`) despacha
 * por `postMessage`; sin ella (fallback, usado por los tests de este motor
 * que construyen `new RenderEngine()` directo) invoca el kernel in-process,
 * en el mismo proceso — comportamiento bit-idéntico al de antes de este PR
 * (ADR-035). `documents` pasa de `Map<documentId, PDFDocumentProxy>` a
 * `Map<documentId, { buffer, pageCount }>`: los proxies viven en cada
 * RenderWorker (o en el kernel local, en fallback); el host retiene el
 * `buffer` (para el broadcast/re-priming) y el `pageCount` (para las
 * precondiciones de ADR-030 y la validación de `pageIndex`).
 *
 * ADR-021 (motores inline hasta Hito 9): sin pool PROPIO en el sentido de
 * "instanciado por este archivo" — el pool lo inyecta el façade (constructor,
 * ver `RenderJobPool` más abajo); ausente, cae al fallback in-process
 * trivial. La cancelación es cooperativa vía `ctx.abortSignal` con
 * checkpoints entre operaciones de canvas (ahora dentro del kernel).
 *
 * ADR-034 (auditoría pre-Hito 9): `rasterizePage` (rasterización pura sin
 * eventos/cache, para el flujo OCR del Orchestrator) y `RenderPageOutput.encoded`
 * (bytes codificados en mode "full", vía `convertToBlob`, ahora en el kernel).
 *
 * ADR-030 (`RenderEngine.loadDocument`): el motor obtiene el PDF fuente por
 * invocación directa del caller; en modo worker, el `PDFDocumentProxy` vive en
 * cada RenderWorker — el host solo retiene `{ buffer, pageCount }` (ADR-043 §3).
 *
 * Notas de diseño no triviales (dentro del margen que el spec deja abierto,
 * ninguna rompe un contrato público de Contracts.md/Render_Engine.md):
 *
 * 1. `RENDER_REQUESTED` (§8) trae `kind` (ADR-056 §1, requerido) pero no
 *    `replacements`/`annotations` — el handler reconstruye un único
 *    `RenderPageInput` por página, del `kind` pedido, a partir del último
 *    input recordado para esa página y ese kind (`lastOriginalInputs` o
 *    `lastAnonymizedInputs` según corresponda; el mapa del otro lado ni se
 *    consulta), o valores por defecto (`replacements: []` si `kind` es
 *    `"anonymized"`) si nunca se renderizó antes. Antes de ADR-056 el handler
 *    reconstruía incondicionalmente los dos lados por página (`06_Pipeline.md`
 *    §10, válido mientras el scroll de los dos paneles estaba sincronizado
 *    por diseño); con el scroll independiente de ADR-054 eso hacía que pedir
 *    el render de un panel refrescara también el otro.
 * 2. (Retirado por ADR-044) El índice `pageIndex → groupIds` y el delta
 *    render por overrides (`requestDeltaRender`, `groupOverrides`) vivían
 *    acá; el re-render por cambio de grupo lo media ahora el Orchestrator con
 *    reemplazos autoritativos del snapshot de Grouping (ver la nota ADR-044
 *    de cabecera).
 * 3. La clave de cache es `documentId:pageIndex:kind:mode:scale:
 *    hash(replacements ++ annotations)` (ADR-031 §2, extendida con `scale`
 *    por ADR-037 §3).
 * 4. `PREVIEW_UPDATED.canvasBlobUrl` (§7): el host arma el blob a partir del
 *    `ImageData` que devuelve el kernel (`encodeImageData` → `convertToBlob`,
 *    ADR-034 §3). El Orchestrator no crea el blob: solo lo rastrea y revoca
 *    (ADR-034 §5).
 * 5. El cast `as unknown as CanvasRenderingContext2D` (ADR-031 §4, único de
 *    este paquete) vive ahora en `./worker/kernel.ts#renderPageOntoContext`
 *    (relocalizado desde este archivo por ADR-043: es el kernel quien invoca
 *    pdfjs, no `RenderEngine`).
 * 6. ADR-037 (zoom con re-render real): guard de rango de `scale`, cache por
 *    escala + límite por bytes, y supersede por página (`pendingRenders`) —
 *    ver el detalle completo en la nota histórica de ADR-037 en versiones
 *    previas de este archivo (comportamiento sin cambios; ADR-043 solo mueve
 *    DÓNDE corre el trabajo de canvas, no la lógica de supersede/cache).
 *    Único cambio de granularidad: el checkpoint de supersede que antes se
 *    chequeaba en 4 puntos intermedios de `renderPageInternal` (antes/después
 *    de cada paso de canvas) ahora se chequea en 2 (antes de despachar al
 *    kernel, y una vez más cuando el kernel resuelve) — el trabajo de canvas
 *    en sí corre atómicamente dentro del kernel. La cancelación real
 *    (`ctx.abortSignal`) SÍ mantiene su granularidad fina: el kernel repite
 *    los mismos checkpoints que antes vivían acá, contra la misma señal.
 * 7. ADR-043 §2: puerto interno `RenderJobPool`/`RenderDispatchParams`
 *    (definidos más abajo, NO exportados desde `index.ts` — detalle de
 *    wiring interno, mismo criterio que `PipelineOrchestratorOptions` en
 *    `orchestrator.ts`, tampoco documentado en `Orchestrator.md` §6).
 *    Estructural a propósito (mismo patrón que `WorkerLike`, Contracts.md
 *    §3.5): la `WorkerPool` real del façade (`packages/anonymization-core/
 *    src/worker-pool.ts`) expone `dispatch<TResult>(params): Promise<TResult>`
 *    y `broadcast<TResult>(payload, run): Promise<ReadonlyArray<TResult>>`,
 *    genéricos — eso no cambia con ADR-055 (`worker-pool.ts` no se toca,
 *    ADR-055 §8: es transporte, no conoce el contrato de payload de cada
 *    motor). Desde ADR-055 §2 este puerto (`RenderJobPool`) deja de ser
 *    genérico y declara `Promise<unknown>`/`Promise<ReadonlyArray<unknown>>`;
 *    contra eso, la `WorkerPool` real simplemente instancia
 *    `TResult = unknown` y lo sigue satisfaciendo sin cast ni import cruzado
 *    (P-2: este paquete no puede importar del façade, que es quien lo
 *    importa a él) — el mismo razonamiento que ADR-055 §2 documenta para
 *    `NerJobPool`/`OcrJobPool` ("`create-core.ts` no cambia"). El façade
 *    inyecta la pool real vía el constructor (`new RenderEngine(pool)`, en
 *    `create-core.ts`); sin argumento, cae al fallback in-process trivial
 *    (usado por los ~150 tests de este motor, que construyen
 *    `new RenderEngine()` sin pool y esperan exactamente el comportamiento
 *    de antes de este PR — ejecución inmediata, sin cola). Su resultado
 *    (remoto o in-process) pasa igual por el decoder correspondiente
 *    (`decodeKernelRenderResult`/`decodeRasterizeResult`) antes de tocarlo:
 *    es la prueba de paridad entre los dos caminos (ADR-055 §2).
 *    `maxRetriesOverride: 0` en cada `dispatch(...)`: el reintento de
 *    "1 vez" (spec §11) lo sigue implementando este motor en
 *    `renderPagesInternal`, no la pool (evitar reintentos compuestos).
 */

import {
  CancelledError,
  EngineDisposedError,
  EngineErrorCode,
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EventChannel,
  InvalidInputError,
  isEngineErrorCode,
  MAX_RENDER_SCALE,
  PREVIEW_CACHE_MAX_BYTES,
  type Annotation,
  type BoundingBox,
  type EncodedPageImage,
  type EngineContext,
  type EngineError,
  type IEngine,
  type LoadDocumentPayload,
  type MarkerLegendRow,
  type PreviewInteractionGeometry,
  type RasterizePagePayload,
  type RenderLegendPageResult,
  type CoverImagePartInput,
  type CoverImagePartPayload,
  type CoveredImagePart,
  type RenderLegendPayload,
  type RenderPagePayload as RenderPagePayloadWire,
  type RenderRequested,
  type Replacement,
  type TextVisibility,
  type Unsubscribe,
  type UnloadDocumentPayload,
  type Word,
} from "@anonly/shared";

import { PreviewRenderScheduler } from "./preview-scheduler.js";
import { isRetryablePageError, RenderFailedError, RenderPageFailedError } from "./render.errors.js";
import type { RenderPageInput, RenderPageOutput } from "./render.types.js";
import {
  kernelDisposeAll,
  kernelLoadDocument,
  kernelRasterizePage,
  kernelCoverImagePart,
  kernelRenderLegendPage,
  kernelRenderPage,
  kernelUnloadDocument,
  type KernelRenderResult,
} from "./worker/kernel.js";

const DEFAULT_TIMEOUT_MS = 10_000; // render-page preview (05_Worker_Architecture.md §4); full=30s idem si config lo define.
const MAX_RETRIES = 1; // spec §11: "reintentar 1 vez"
const DEFAULT_CACHE_PAGES = 16;

// ADR-144 §7: la fila que 05_Worker_Architecture.md §6.2 ya documentaba
// (preview visible=70, no visible=20) — antes de este ADR el código
// despachaba 70 fijo para todo "preview" (ver nota 7 de cabecera, versiones
// previas de este archivo). `PreviewRenderScheduler.schedule` recibe una de
// estas dos, decidida acá según `participatesInSupersede` (nunca al revés).
const PREVIEW_PRIORITY_VISIBLE = 70; // RENDER_REQUESTED (handleRenderRequested): el visor pide lo que mira.
const PREVIEW_PRIORITY_NOT_VISIBLE = 20; // invocación directa: seed/flush mediado, barre el documento entero.
const EXPORT_PRIORITY = 1000; // mode "full": camino completo del export (05_Worker_Architecture.md §6.2).

// ADR-144 §4: mismo criterio defensivo que `evictCacheIfNeeded` con
// `DEFAULT_CACHE_PAGES` — un `renderPoolSize` no positivo dejaría al
// scheduler sin ningún slot que otorgar nunca (deadlock de todo preview).
const DEFAULT_RENDER_POOL_SIZE = 2;

// ─── Puerto interno de despacho (ADR-043 §2; ver nota 7 de cabecera) ───

// `dispatch`/`broadcast` dejan de ser genéricos (ADR-055 §2, nota de
// cabecera "Alcance de broadcast"): el parámetro de tipo `<T>` que tenían
// antes era una afirmación que el compilador no podía verificar — del otro
// lado de `run()` puede haber cruzado un `postMessage` real. Con `unknown`,
// el compilador obliga a pasar por uno de los decoders definidos más abajo
// antes de leer cualquier campo del resultado: no hay otra forma de escribir
// el consumidor.
interface RenderDispatchParams {
  readonly run: () => Promise<unknown>;
  readonly signal: AbortSignal;
  readonly priority?: number;
  readonly payload?: unknown;
  readonly maxRetriesOverride?: number;
}

interface RenderJobPool {
  dispatch(params: RenderDispatchParams): Promise<unknown>;
  /**
   * Broadcast (ADR-043 §4): usado por `loadDocument`/`unloadDocument`/
   * `reprimeWorkers` — a diferencia de `dispatch` (un job a UN worker), un
   * control debe llegar a TODOS los workers vivos del pool. `run` es el
   * fallback in-process (in-process: `broadcast` degenera en una sola
   * invocación de `run()`, ADR-043 §4).
   */
  broadcast(payload: unknown, run: () => Promise<unknown>): Promise<ReadonlyArray<unknown>>;
}

/**
 * Fallback in-process trivial: sin `RenderPool` inyectada, ejecuta `run()`
 * directo, sin cola ni reintentos propios (los reintentos de "1 vez" del
 * spec §11 los sigue aplicando `renderPagesInternal`). Es EXACTAMENTE el
 * comportamiento de este motor antes de ADR-043 (no había ninguna pool
 * involucrada en `renderPage`/`rasterizePage`/`loadDocument`/`unloadDocument`
 * — el Orchestrator envolvía por fuera, en `runOcrStage`/`makeRenderPageProvider`,
 * y los tests de este paquete siempre invocaron los métodos directo). El
 * resultado de `run()` (la forma pelada que produce cada función del kernel)
 * pasa igual por el decoder correspondiente en el call site — es la prueba
 * de paridad entre los dos caminos (ADR-055 §2).
 */
const IMMEDIATE_POOL: RenderJobPool = {
  dispatch: (params: RenderDispatchParams): Promise<unknown> => params.run(),
  broadcast: async (
    _payload: unknown,
    run: () => Promise<unknown>,
  ): Promise<ReadonlyArray<unknown>> => [await run()],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Detalle legible de una forma no reconocida, para el mensaje/`details` de
 * los errores de decodificación de abajo — nunca contenido del documento
 * (Code_Standards.md §9: "Nunca loguear contenido del documento"), solo la
 * forma del valor.
 */
function describeDispatchResultShape(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `array(length=${value.length})`;
  if (isRecord(value)) return `object(keys=[${Object.keys(value).join(", ")}])`;
  return typeof value;
}

// ─── Decoders del `Promise<unknown>` que resuelven dispatch/broadcast
// (ADR-055 §2-§4; ver "ADR-055" en la nota de cabecera del archivo para el
// resumen de las 4 operaciones). Cada uno acepta la ÚNICA forma legítima que
// puede producir la operación correspondiente — idéntica en el camino remoto
// (`worker/entry.ts` postea el `result` pelado de la función de kernel, sin
// sobre) y en el in-process (`IMMEDIATE_POOL` invoca la misma función) — y
// ante cualquier otra forma LANZA (ADR-055 §3): devolver un default en
// silencio es exactamente el modo de falla que este mecanismo cierra. ───

function isImageData(value: unknown): value is ImageData {
  return (
    isRecord(value) &&
    value.data instanceof Uint8ClampedArray &&
    typeof value.width === "number" &&
    typeof value.height === "number"
  );
}

const ENCODED_IMAGE_FORMATS: ReadonlySet<string> = new Set(["png", "jpeg"]);

function isEncodedPageImage(value: unknown): value is EncodedPageImage {
  return (
    isRecord(value) &&
    value.bytes instanceof ArrayBuffer &&
    typeof value.format === "string" &&
    ENCODED_IMAGE_FORMATS.has(value.format) &&
    typeof value.widthPx === "number" &&
    typeof value.heightPx === "number"
  );
}

function isTextVisibility(value: unknown): value is TextVisibility {
  if (!isRecord(value)) return false;
  if (value.status === "unavailable") return true;
  return (
    value.status === "ok" &&
    Array.isArray(value.visibleWordIndices) &&
    value.visibleWordIndices.every((index) => Number.isInteger(index) && index >= 0)
  );
}

function isKernelRenderResult(value: unknown): value is KernelRenderResult {
  return (
    isRecord(value) &&
    // ADR-244 §3: opcional; si viene, tiene que tener una de las dos formas.
    (value.textVisibility === undefined || isTextVisibility(value.textVisibility)) &&
    // ADR-156 §2: `imageData` es opcional — presente en `mode: "full"`,
    // ausente en `mode: "preview"`. Las dos formas son legítimas; ausente no
    // es "forma no reconocida".
    (value.imageData === undefined || isImageData(value.imageData)) &&
    isEncodedPageImage(value.encoded) &&
    // ADR-062 §1: `degraded` es obligatorio en el resultado del kernel (array
    // vacío cuando no hay ninguna). Se valida acá y no se tolera ausente:
    // aceptarlo sería devolver un default en silencio, que ADR-055 §3
    // prohíbe — y el default silencioso de un veredicto de legibilidad es
    // "no hay nada degradado", que es justamente la mentira peligrosa.
    Array.isArray(value.degraded) &&
    (value.interactionGeometry === undefined ||
      isPreviewInteractionGeometry(value.interactionGeometry))
  );
}

function isPreviewInteractionGeometry(value: unknown): value is PreviewInteractionGeometry {
  const isBox = (box: unknown): boolean =>
    isRecord(box) &&
    [box.x, box.y, box.width, box.height].every(
      (part) => typeof part === "number" && Number.isFinite(part),
    ) &&
    (box.rotation === undefined ||
      box.rotation === 0 ||
      box.rotation === 90 ||
      box.rotation === 180 ||
      box.rotation === 270);
  return (
    isRecord(value) &&
    Number.isInteger(value.revision) &&
    typeof value.scale === "number" &&
    Number.isFinite(value.scale) &&
    value.scale > 0 &&
    Array.isArray(value.wordPositions) &&
    value.wordPositions.every(
      (item) => isRecord(item) && isBox(item.sourceBbox) && isBox(item.bbox),
    ) &&
    Array.isArray(value.coveredRegions) &&
    value.coveredRegions.every(
      (item) =>
        isRecord(item) &&
        typeof item.occurrenceId === "string" &&
        isBox(item.sourceBbox) &&
        isBox(item.bbox),
    )
  );
}

/**
 * Decodifica el resultado de `pool.dispatch` en `renderPageInternal`
 * (operación 1/4): única forma legítima, `KernelRenderResult`
 * (`{ imageData: ImageData, encoded: EncodedPageImage }`,
 * `worker/kernel.ts#kernelRenderPage`) — ver `worker/entry.ts`, que postea
 * el `result` de esa función pelado, sin sobre ("ADR-042: COMPLETED.result
 * es unknown a nivel de transporte — compila directo, sin cast").
 *
 * Ante cualquier otra forma lanza `RenderPageFailedError` en vez de
 * `InvalidInputError` genérico (Code_Standards.md §7: "InvalidInputError si
 * no hay una específica" — acá SÍ la hay): el spec (§11) ya mapea "Fallo de
 * pdfjs/canvas (PDF.js lanza, OOM en canvas)" a esa clase, y una forma de
 * kernel irreconocible es exactamente esa categoría — "el kernel no produjo
 * algo usable" — no un error de input del caller. `InvalidInputError` sería
 * la clase equivocada: `renderPageInternal` ya la usa para SUS propios
 * errores (documento no cargado, pageIndex fuera de rango) y esos SIEMPRE
 * abortan el batch completo en `renderPagesInternal` sin tolerancia por
 * página (ver el comentario "RenderFailedError / InvalidInputError: no
 * recuperable → aborta el batch" en esa función) — mezclar ahí un fallo de
 * decodificación cambiaría silenciosamente esa semántica. `RenderPageFailedError`
 * en cambio es retryable: mismo tratamiento que "PDF.js lanza" — se
 * reintenta 1 vez y, si persiste, `renderPagesInternal` emite
 * `PREVIEW_PAGE_FAILED` y continúa con las demás páginas del batch. Mismo
 * criterio que `ocr-engine` (ver el comentario de cabecera de
 * `ocr.engine.ts`): ya hay un evento observable por fallo de página, así que
 * un sobre roto nunca se disfraza de resultado sano — no hace falta la
 * maquinaria de escalada de `ner-engine`.
 */
function decodeKernelRenderResult(
  dispatchResult: unknown,
  documentId: string,
  pageIndex: number,
): KernelRenderResult {
  if (isKernelRenderResult(dispatchResult)) return dispatchResult;
  throw new RenderPageFailedError(
    documentId,
    pageIndex,
    "RenderJobPool.dispatch() resolvió con una forma no reconocida: se esperaba " +
      "{ imageData?: ImageData, encoded: EncodedPageImage, degraded: Annotation[] } (KernelRenderResult, " +
      "imageData presente solo en mode: 'full' desde ADR-156) (worker/kernel.ts#kernelRenderPage) " +
      "— misma forma en el camino remoto y en el in-process (ADR-055 §2). Devolver un default en silencio está prohibido " +
      `(ADR-055 §3). Forma recibida: ${describeDispatchResultShape(dispatchResult)}.`,
  );
}

/**
 * Decodifica el resultado de `pool.dispatch` en `rasterizePage` (operación
 * 2/4): única forma legítima, `EncodedPageImage` pelado
 * (`worker/kernel.ts#kernelRasterizePage`) — reusa el guard
 * `isEncodedPageImage` ya definido para `decodeKernelRenderResult`, mismo
 * razonamiento de paridad remoto/in-process (ADR-158 §1: antes de este ADR
 * la única forma legítima era `ImageData` pelado).
 *
 * Mismo mapeo de clase que arriba y por el mismo motivo (spec §6: "Fallo de
 * pdfjs/canvas → RenderPageFailedError (retryable)"): `RenderPageFailedError`,
 * no `InvalidInputError` genérico. A diferencia de `renderPageInternal`,
 * `rasterizePage` no envuelve su dispatch en un retry loop propio (spec §6:
 * sin reintentos documentados acá — el único "reintentar 1 vez" del spec
 * §11 es de `renderPage`/`renderPages`); el error simplemente se propaga tal
 * cual al caller (el Orchestrator, que alimenta OCR), que decide qué hacer.
 */
function decodeRasterizeResult(
  dispatchResult: unknown,
  documentId: string,
  pageIndex: number,
): EncodedPageImage {
  if (isEncodedPageImage(dispatchResult)) return dispatchResult;
  throw new RenderPageFailedError(
    documentId,
    pageIndex,
    "RenderJobPool.dispatch() resolvió con una forma no reconocida: se esperaba " +
      "EncodedPageImage pelado (worker/kernel.ts#kernelRasterizePage) — misma forma en " +
      "el camino remoto y en el in-process (ADR-055 §2). Devolver un default en " +
      `silencio está prohibido (ADR-055 §3). Forma recibida: ${describeDispatchResultShape(dispatchResult)}.`,
  );
}

interface LoadDocumentKernelResult {
  readonly pageCount: number;
}

function isLoadDocumentKernelResult(value: unknown): value is LoadDocumentKernelResult {
  return isRecord(value) && typeof value.pageCount === "number";
}

/**
 * Decodifica `results[0]` de `pool.broadcast` en `loadDocument` (operación
 * 3/4): única forma legítima, `{ pageCount: number }`
 * (`worker/kernel.ts#kernelLoadDocument`) — mismo razonamiento de paridad
 * remoto/in-process que los decoders de arriba.
 *
 * A diferencia de `renderPageInternal`/`rasterizePage`, acá no hay noción de
 * "página": una forma no reconocida es un fallo de la carga del documento
 * COMPLETO, así que la clase que corresponde es `RenderFailedError` (no
 * recuperable) — la misma que ya usa, dos líneas más arriba en
 * `loadDocument`, el chequeo preexistente para "load-document no devolvió
 * resultado de ningún worker" (`results.length === 0`): ambos casos son
 * "esta carga no puede continuar", solo difieren en si hubo cero resultados
 * o un resultado con forma inválida.
 */
function decodeLoadDocumentResult(
  dispatchResult: unknown,
  documentId: string,
): LoadDocumentKernelResult {
  if (isLoadDocumentKernelResult(dispatchResult)) return dispatchResult;
  throw new RenderFailedError(
    documentId,
    "RenderJobPool.broadcast() resolvió load-document con una forma no reconocida: " +
      "se esperaba { pageCount: number } (worker/kernel.ts#kernelLoadDocument) — " +
      "misma forma en el camino remoto y en el in-process (ADR-055 §2). Devolver un " +
      `default en silencio está prohibido (ADR-055 §3). Forma recibida: ${describeDispatchResultShape(dispatchResult)}.`,
  );
}

// ADR-059 §5: mismo rótulo sintético que usa `worker/kernel.ts#kernelRenderLegendPage`
// para sus propios errores internos — `renderLegendPage` no tiene `documentId`
// ni `pageIndex` reales (no corresponde a ninguna página de ningún PDF).
const LEGEND_DOCUMENT_LABEL = "(legend)";
const LEGEND_PAGE_LABEL = -1;

function isRenderLegendPageResult(value: unknown): value is RenderLegendPageResult {
  return (
    isRecord(value) &&
    isEncodedPageImage(value.image) &&
    typeof value.rowsDrawn === "number" &&
    Number.isInteger(value.rowsDrawn) &&
    // ≥ 1 (ADR-219 §6): con 0 el host no avanzaría nunca.
    value.rowsDrawn >= 1
  );
}

/**
 * Decodifica el resultado de `pool.dispatch` en `renderLegendPages` (ADR-059
 * §5, ADR-219 §6): única forma legítima, `RenderLegendPageResult`
 * (`worker/kernel.ts#kernelRenderLegendPage`) — reusa el guard
 * `isEncodedPageImage` ya definido para `decodeKernelRenderResult`, mismo
 * razonamiento de paridad remoto/in-process. `RenderPageFailedError`
 * (retryable): mismo criterio que el resto de los decoders de esta lista —
 * Export trata un fallo de leyenda como un fallo de página (retry, y si
 * persiste `EXPORT_FAILED` — Render_Engine.md §6, `Export_Engine.md` §13
 * caso 25) y discrimina por `code`, nunca por los detalles del mensaje
 * (Code_Standards.md §7).
 */
function decodeRenderLegendResult(dispatchResult: unknown): RenderLegendPageResult {
  if (isRenderLegendPageResult(dispatchResult)) return dispatchResult;
  throw new RenderPageFailedError(
    LEGEND_DOCUMENT_LABEL,
    LEGEND_PAGE_LABEL,
    "RenderJobPool.dispatch() resolvió renderLegendPages con una forma no reconocida: " +
      "se esperaba RenderLegendPageResult (worker/kernel.ts#kernelRenderLegendPage) — " +
      "misma forma en el camino remoto y en el in-process (ADR-055 §2). Devolver un " +
      `default en silencio está prohibido (ADR-055 §3). Forma recibida: ${describeDispatchResultShape(dispatchResult)}.`,
  );
}

function decodeCoveredImagePart(value: unknown): CoveredImagePart {
  const candidate = value as { readonly bytes?: unknown; readonly mime?: unknown } | null;
  if (
    typeof candidate === "object" &&
    candidate !== null &&
    candidate.bytes instanceof ArrayBuffer &&
    (candidate.mime === "image/png" || candidate.mime === "image/jpeg")
  ) {
    return { bytes: candidate.bytes, mime: candidate.mime };
  }
  throw new RenderPageFailedError(
    "image-part",
    0,
    "RenderJobPool.dispatch() resolvió coverImagePart con una forma no reconocida: se esperaba CoveredImagePart.",
  );
}

// Hash determinista y compacto (FNV-1a), mismo estilo que shared/src/synthesizer.ts (hashStringToInt).
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

// Nota de implementación 3 (cabecera del archivo): hash(replacements ++ annotations).
// El `bbox` participa del hash porque determina el raster (posición/tamaño de
// lo pintado, ADR-058 §1): dos llamadas que solo difieren en `bbox` no pueden
// compartir entrada de cache. `pageIndex` y `originalValue` quedan afuera
// deliberadamente: `pageIndex` ya está en `buildCacheKey` (redundante acá) y
// `originalValue` no se pinta nunca (solo `replacementValue` llega al canvas).
function hashPageContent(
  replacements: ReadonlyArray<Replacement>,
  annotations: ReadonlyArray<Annotation>,
): string {
  const replacementPart = replacements.map(
    (r) =>
      `R|${r.groupId}|${r.occurrenceId}|${r.mode}|${r.replacementValue}|${r.bbox.x}|${r.bbox.y}|${r.bbox.width}|${r.bbox.height}`,
  );
  const annotationPart = annotations.map(
    (a) => `A|${a.id}|${a.kind}|${a.bbox.x}|${a.bbox.y}|${a.bbox.width}|${a.bbox.height}`,
  );
  const combined = [...replacementPart, ...annotationPart].sort().join(";");
  return combined.length === 0 ? "0" : fnv1a(combined);
}

// ADR-037 §3: la clave incorpora la escala EFECTIVA (nunca `input.scale` crudo,
// que puede ser `undefined`) — así un `scale` explícito numéricamente igual al
// default de `mode` cae en la misma entrada de cache (nota de "Consecuencias"
// de ADR-037: evita invalidar el hit entre "preview default" y "scale=1" explícito).
function buildCacheKey(
  documentId: string,
  pageIndex: number,
  kind: "original" | "anonymized",
  mode: "preview" | "full",
  scale: number,
  interactionRevision: number,
  replacements: ReadonlyArray<Replacement>,
  annotations: ReadonlyArray<Annotation>,
): string {
  return `${documentId}:${pageIndex}:${kind}:${mode}:${scale}:${interactionRevision}:${hashPageContent(replacements, annotations)}`;
}

function pageKey(documentId: string, pageIndex: number): string {
  return `${documentId}:${pageIndex}`;
}

// ADR-037 §4: clave de coalescing del supersede por página — NO incluye `mode`
// (la decisión del ADR es explícita: la clave es (documentId, pageIndex, kind)).
function supersedeKey(
  documentId: string,
  pageIndex: number,
  kind: "original" | "anonymized",
): string {
  return `${documentId}:${pageIndex}:${kind}`;
}

// ADR-037 §2: rango válido de scale, compartido por el guard de invocación
// directa (InvalidInputError) y el de la vía por evento (warn + no-op).
function isValidScale(scale: number): boolean {
  return Number.isFinite(scale) && scale > 0 && scale <= MAX_RENDER_SCALE;
}

// ADR-189 §1: clave de `currentPreviewScale` — por `(documentId, kind)`, sin
// `pageIndex` (a diferencia de `supersedeKey`): la escala vigente es del
// LADO, no de la página.
function currentScaleKey(documentId: string, kind: "original" | "anonymized"): string {
  return `${documentId}:${kind}`;
}

// ADR-144 §3: clave de coalescencia de PreviewRenderScheduler — construida
// SOLO para mode "preview" ("full" nunca entra al scheduler). Deliberadamente
// NO incluye `replacements`/`annotations` (`buildCacheKey`, arriba, sí): son
// justo lo que cambia entre una ráfaga de ediciones sobre la misma página, y
// coalescerlas es el objetivo del ADR. Separador "|" (no ":", que ya usan
// `buildCacheKey`/`pageKey`/`supersedeKey`) para que `clearDocument` del
// scheduler pueda matchear por prefijo `${documentId}|` sin ambigüedad
// contra esas otras claves si algún día conviven en el mismo namespace.
function previewSchedulerKey(
  documentId: string,
  pageIndex: number,
  kind: "original" | "anonymized",
  mode: "preview" | "full",
  scale: number,
  imageFormat: "png" | "jpeg",
): string {
  return `${documentId}|${pageIndex}|${kind}|${mode}|${scale}|${imageFormat}`;
}

/**
 * Entrada interna del cache LRU: a diferencia de `RenderPageOutput` (público,
 * `encoded` opcional según `mode` — Render_Engine.md §10), acá `encoded`
 * SIEMPRE está presente (el kernel lo computa incondicionalmente desde
 * ADR-043, ver `KernelRenderResult`) — permite reusar los mismos bytes para
 * el blob de `PREVIEW_UPDATED` en cache hits de `mode: "preview"` sin volver
 * a tocar `OffscreenCanvas` fuera del kernel.
 *
 * ADR-156: **no lleva `imageData`**, en ningún `mode`. Nadie fuera de este
 * motor lo leía (verificado sobre todo el repo) — dentro, solo lo leían el
 * contador de bytes de abajo y `toPublicOutput`, que lo copiaba a un campo
 * público que tampoco consumía nadie. En `mode: "full"` el kernel sigue
 * devolviendo `imageData` (sin cambios ahí), pero esta entrada ya no lo
 * retiene: se descarta una vez decodificado, junto con el resto del
 * `KernelRenderResult` que no hace falta cachear.
 */
interface InternalCacheEntry {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  readonly encoded: EncodedPageImage;
  readonly durationMs: number;
  /**
   * ADR-062 §1/§2: el veredicto de legibilidad de ESTE render, guardado en la
   * entrada porque `emitPreviewUpdated` lee de acá — también en los **aciertos
   * de cache**, que re-emiten `PREVIEW_UPDATED` sin volver a invocar el
   * kernel. Sin guardarlo, un acierto emitiría el array vacío y **borraría la
   * marca** que el render anterior había levantado; es exactamente el modo de
   * falla que ADR-062 §2 describe al decir que "ausente ≡ vacío" y que la
   * ausencia nunca significa "no sé".
   */
  readonly degraded: ReadonlyArray<Annotation>;
  readonly interactionGeometry?: PreviewInteractionGeometry;
}

// ADR-037 §3 (redefinido por ADR-156): tamaño estimado de una entrada de
// cache para el límite por bytes (PREVIEW_CACHE_MAX_BYTES). Antes sumaba
// `imageData.data.byteLength` — los píxeles RGBA crudos, que dominaban el
// costo (hasta ~32 MB por página a `MAX_RENDER_SCALE` contra ~1 MB
// codificado) — y ya no existen en la entrada: se cuenta solo lo que de
// verdad queda retenido.
function estimateEntryBytes(entry: InternalCacheEntry): number {
  const geometry = entry.interactionGeometry;
  return (
    entry.encoded.bytes.byteLength +
    (geometry === undefined
      ? 0
      : geometry.wordPositions.length * 80 + geometry.coveredRegions.length * 112)
  );
}

/**
 * Proyecta la entrada interna al `RenderPageOutput` público: `encoded` solo
 * se expone si `mode === "full"` (Render_Engine.md §10). `imageData` no se
 * proyecta nunca (ADR-156) — la entrada ya no lo tiene, en ningún `mode`.
 */
function toPublicOutput(entry: InternalCacheEntry, mode: "preview" | "full"): RenderPageOutput {
  return {
    documentId: entry.documentId,
    pageIndex: entry.pageIndex,
    kind: entry.kind,
    durationMs: entry.durationMs,
    ...(mode === "full" ? { encoded: entry.encoded } : {}),
    ...(mode === "preview" && entry.interactionGeometry !== undefined
      ? { interactionGeometry: entry.interactionGeometry }
      : {}),
  };
}

/**
 * Salida de la "cola pesada" de un render (ADR-144, "Ojo con la
 * responsabilidad de cachear/emitir" en la decisión): cache check + dispatch
 * al kernel, SIN cachear ni emitir — eso lo hace `settleRenderJob`, invocado
 * por el caller (directo para `mode: "full"`; por `PreviewRenderScheduler`,
 * solo si la generación no quedó vieja, para `mode: "preview"`).
 */
interface PreviewJobResult {
  readonly cacheKey: string;
  readonly entry: InternalCacheEntry;
  readonly output: RenderPageOutput;
  readonly cacheHit: boolean;
}

/**
 * Documento retenido host-side desde ADR-043 §3: ya no es el
 * `PDFDocumentProxy` (vive en el worker/kernel), solo lo necesario para las
 * precondiciones de ADR-030 y el re-priming. `password` (ADR-050 §2):
 * retenido únicamente para re-primear workers nuevos/reemplazados
 * (`reprimeWorkers`) — nunca expuesto fuera de este archivo/kernel, nunca en
 * logs ni eventos.
 */
interface RetainedDocument {
  readonly buffer: ArrayBuffer;
  readonly pageCount: number;
  readonly password?: string;
}

export class RenderEngine implements IEngine {
  readonly id = EngineId.Render;

  private readonly pool: RenderJobPool;

  private ctx: EngineContext | null = null;
  private initialized = false;
  private disposed = false;
  private unsubscribers: Unsubscribe[] = [];

  private readonly documents = new Map<string, RetainedDocument>();
  private readonly cache = new Map<string, InternalCacheEntry>();
  // Bytes totales cacheados (ADR-037 §3), mantenido en paralelo a `cache` vía
  // setCacheEntry/deleteCacheEntry — nunca se lee directo de `cache.values()`.
  private cacheBytes = 0;
  // Último RenderPageInput usado por página (para la reconstrucción de RENDER_REQUESTED).
  private readonly lastAnonymizedInputs = new Map<string, RenderPageInput>();
  private readonly lastOriginalInputs = new Map<string, RenderPageInput>();
  // A valid anonymous preview request materializes a page even while its
  // raster is pending. Seeds use this to refresh materialized pages only.
  private readonly requestedAnonymizedPreviewPages = new Set<string>();
  // Supersede por página (ADR-037 §4, nota 6 de cabecera) — clave
  // `documentId:pageIndex:kind` → escala vigente registrada por el último
  // RENDER_REQUESTED. Poblada únicamente por handleRenderRequested y
  // consultada solo por renders con participatesInSupersede = true.
  private readonly pendingRenders = new Map<string, number>();
  // ADR-189 §1: escala VIGENTE del preview por `(documentId, kind)` — clave
  // `currentScaleKey`. La del último RENDER_REQUESTED válido con
  // `mode: "preview"` para ese `kind`, o ausente hasta el primer pedido (cae
  // a `previewScale` en ese caso). La usa una invocación DIRECTA de preview
  // sin `scale` (preview mediado de ADR-044, precalentado de ADR-151) — a
  // diferencia de `pendingRenders`, que es por página y solo lo consultan
  // los renders con `participatesInSupersede = true`. Se borra con el resto
  // del estado del documento: `unloadDocument`, `loadDocument` (reload) y
  // `dispose`.
  private readonly currentPreviewScale = new Map<string, number>();
  // ADR-144: planificador del trabajo pesado de "mode: preview" — coalesce
  // por clave (ADR-144 §3) y acota la concurrencia a
  // ctx.config.workerPool.renderPoolSize (§4). Construido en init() (recién
  // ahí se conoce ctx.config); null hasta entonces/tras dispose() — mismo
  // criterio nullable que `this.ctx`.
  private previewScheduler: PreviewRenderScheduler<PreviewJobResult> | null = null;

  /**
   * `pool` (ADR-043 §2): inyectada por el façade en `createCore`
   * (`create-core.ts`, que ya posee `WorkerPoolManager` — P-1 intacto). Sin
   * argumento, cae al fallback in-process trivial (`IMMEDIATE_POOL`) — el
   * comportamiento que este motor tenía antes de este PR, usado por sus
   * propios tests.
   */
  constructor(pool?: RenderJobPool) {
    this.pool = pool ?? IMMEDIATE_POOL;
  }

  init(ctx: EngineContext): Promise<void> {
    this.ctx = ctx;
    this.initialized = true;
    this.disposed = false;
    // ADR-144 §4: tamaño del semáforo de despachos de preview en vuelo. Piso
    // defensivo de DEFAULT_RENDER_POOL_SIZE — ver su comentario arriba.
    const renderPoolSize =
      ctx.config.workerPool.renderPoolSize > 0
        ? ctx.config.workerPool.renderPoolSize
        : DEFAULT_RENDER_POOL_SIZE;
    this.previewScheduler = new PreviewRenderScheduler<PreviewJobResult>(renderPoolSize);
    // ADR-044: único canal escuchado desde el retiro del delta render por
    // eventos de Grouping (`GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED`).
    this.unsubscribers = [
      ctx.bus.on(EventChannel.UI, EngineEvents.RENDER_REQUESTED, (payload) =>
        this.handleRenderRequested(payload),
      ),
    ];
    ctx.logger.info("Render Engine initialized");
    return Promise.resolve();
  }

  async loadDocument(documentId: string, buffer: ArrayBuffer, password?: string): Promise<void> {
    this.assertNotDisposed();
    this.assertInitialized();
    // assertInitialized ya garantiza this.ctx !== null; guard explícito solo
    // para que TS estreche el tipo dentro de este método (sin non-null assertion).
    if (this.ctx === null) {
      throw new EngineNotInitializedError(EngineId.Render);
    }
    const ctx = this.ctx;

    if (buffer == null || buffer.byteLength === 0) {
      throw new InvalidInputError("buffer vacío o null en loadDocument.", { documentId });
    }

    // ADR-043 §4: broadcast "load-document" (control, no job encolable) —
    // llega a CADA RenderWorker vivo (buffer clonado por worker,
    // 05_Worker_Architecture.md §2.3); en fallback, invoca el kernel local
    // directo. `loadDocument` sobre un `documentId` ya cargado recarga
    // determinísticamente (el kernel destruye el proxy anterior — ADR-030
    // §1). Todos los workers parsean el mismo buffer clonado -> mismo
    // `pageCount`; se toma el primero como canónico.
    // ADR-050 §1: `password` opcional, conditional spread (exactOptionalPropertyTypes,
    // Code_Standards.md §2) — sin password, `LoadDocumentPayload` no lleva la clave.
    const payload: LoadDocumentPayload = {
      documentId,
      buffer,
      ...(password !== undefined ? { password } : {}),
    };
    const results = await this.pool.broadcast(payload, () => kernelLoadDocument(payload));
    const rawResult = results[0];
    if (rawResult === undefined) {
      throw new RenderFailedError(
        documentId,
        "load-document no devolvió resultado de ningún worker.",
      );
    }
    // ADR-055 §2/§4: decodeLoadDocumentResult es el único paso permitido
    // antes de leer `pageCount` (nunca un cast a ciegas) — ver su comentario
    // más arriba.
    const result = decodeLoadDocumentResult(rawResult, documentId);

    // ADR-043 §3: el host retiene { buffer, pageCount } — nunca el proxy.
    // ADR-050 §2: + password, solo para re-primear workers (reprimeWorkers).
    this.documents.set(documentId, {
      buffer,
      pageCount: result.pageCount,
      ...(password !== undefined ? { password } : {}),
    });
    this.clearDocumentState(documentId);
    ctx.logger.info(`Documento cargado en Render Engine: ${documentId}`, {
      documentId,
      pageCount: result.pageCount,
    });
  }

  unloadDocument(documentId: string): Promise<void> {
    // ADR-030 §1/§3: sin asserts — no-op idempotente en cualquier secuencia de
    // teardown, incluso tras dispose() (mismo patrón que PdfEngine.releaseDocument).
    const existing = this.documents.get(documentId);
    if (existing === undefined) return Promise.resolve();

    // ADR-043 §4: broadcast "unload-document" simétrico a "load-document" —
    // libera el PDFDocumentProxy de ese documento en cada RenderWorker (o en
    // el kernel local, en fallback).
    //
    // ADR-055 (operación 4/4 — ver nota de cabecera del archivo): el
    // resultado que resuelve `broadcast` acá NUNCA se lee — el `.then` de
    // abajo no liga ningún parámetro, por construcción. `kernelUnloadDocument`
    // es `Promise<void>`: "no importa qué devuelva" ES el contrato real de
    // esta operación, a diferencia de `loadDocument` (arriba), que sí lee
    // `.pageCount` y por eso sí tiene un decoder real
    // (`decodeLoadDocumentResult`). Agregar un decoder acá sería validar una
    // forma sin ningún consumidor que proteger — lo opuesto al problema que
    // ADR-055 cierra (un valor que SÍ se consume sin verificar).
    const payload: UnloadDocumentPayload = { documentId };
    return this.pool
      .broadcast(payload, () => kernelUnloadDocument(payload))
      .then(() => {
        this.documents.delete(documentId);
        this.clearDocumentState(documentId);
      });
  }

  /**
   * Re-priming (ADR-043 §5): re-envía `load-document` (vía `broadcast`, que
   * llega a TODOS los workers vivos, incluido el recién creado) para cada
   * documento actualmente retenido. Invocado por el façade (`create-core.ts`)
   * como `onWorkerCreated` de la `RenderPool` real — `WorkerPool#workerForSlot`
   * lo espera (`await`) antes de que ese worker acepte cualquier job
   * `render-page`. No forma parte de la interfaz pública documentada
   * (Render_Engine.md §6): wiring interno entre este motor y su pool, mismo
   * criterio que `PipelineOrchestratorOptions` en `orchestrator.ts`. Reenviar
   * a workers que YA tienen el documento cargado es redundante pero
   * inofensivo (recarga determinística, ADR-030 §1) — se prioriza la
   * simplicidad de reusar `broadcast` tal cual sobre evitar ese resend.
   *
   * ADR-050 §2: si el documento retenido tiene `password` (PDF protegido), se
   * reenvía también en el `LoadDocumentPayload` — sin esto, un worker
   * reemplazado tras crash no podría recargar un documento protegido y el
   * preview quedaría muerto en silencio (alternativa C descartada del ADR).
   */
  async reprimeWorkers(): Promise<void> {
    if (this.ctx === null) return;
    const ctx = this.ctx;
    await Promise.all(
      [...this.documents.entries()].map(([documentId, doc]) => {
        const payload: LoadDocumentPayload = {
          documentId,
          buffer: doc.buffer,
          ...(doc.password !== undefined ? { password: doc.password } : {}),
        };
        // ADR-055 (operación 4/4 — ver nota de cabecera): el resultado que
        // resuelve `broadcast` tampoco se lee acá, mismo motivo que
        // `unloadDocument`. A diferencia de `loadDocument`, re-primear no
        // necesita revalidar `pageCount` (el host ya lo tiene, retenido de
        // la carga original en `RetainedDocument`) — solo le interesa si el
        // broadcast RECHAZÓ (capturado por `.catch` abajo), nunca la forma
        // de lo que resolvió. Sin decoder por el mismo motivo que
        // `unloadDocument`: no hay consumo que proteger.
        return this.pool
          .broadcast(payload, () => kernelLoadDocument(payload))
          .catch((err: unknown) => {
            ctx.logger.warn("Fallo al re-primear un RenderWorker nuevo con un documento vigente.", {
              documentId,
              reason: err instanceof Error ? err.message : String(err),
            });
          });
      }),
    );
  }

  /**
   * Render directo de una página (§6). No participa del supersede por página
   * de ADR-037 §4 (spec §13 caso 21): las entradas de `pendingRenders` que
   * deja el flujo de `RENDER_REQUESTED` no afectan a esta vía (export del
   * Orchestrator, delta render, tests) — ver nota 6 de cabecera.
   */
  async renderPage(input: RenderPageInput, ctx: EngineContext): Promise<RenderPageOutput> {
    return this.renderPageInternal(input, ctx, false);
  }

  /**
   * Remember an anonymized preview without raster work. Returns whether this
   * page already had a valid preview request since loadDocument.
   */
  preparePreviewInput(input: RenderPageInput): boolean {
    this.assertNotDisposed();
    this.assertInitialized();
    this.validateRenderPageInput(input);
    if (input.kind !== "anonymized" || input.mode !== "preview") {
      throw new InvalidInputError("preparePreviewInput requiere anonymized preview.", {
        documentId: input.documentId,
        pageIndex: input.pageIndex,
        kind: input.kind,
        mode: input.mode,
      });
    }

    const key = pageKey(input.documentId, input.pageIndex);
    const wasRequested = this.requestedAnonymizedPreviewPages.has(key);
    this.rememberInput(input);
    return wasRequested;
  }

  private async renderPageInternal(
    input: RenderPageInput,
    ctx: EngineContext,
    participatesInSupersede: boolean,
  ): Promise<RenderPageOutput> {
    this.assertNotDisposed();
    this.assertInitialized();

    this.validateRenderPageInput(input);
    const { documentId, pageIndex, kind, mode } = input;

    if (ctx.abortSignal.aborted) {
      throw new CancelledError(documentId);
    }

    // §9: replacements solo aplica a "anonymized"; annotations solo a "original".
    // Caso 1: replacements ausente/vacío en "anonymized" = idéntico al original.
    const replacements = kind === "anonymized" ? (input.replacements ?? []) : [];
    const annotations = kind === "original" ? (input.annotations ?? []) : [];
    // ADR-189 §2: una invocación de preview SIN `scale` explícita (el
    // preview mediado de ADR-044, el precalentado de ADR-151 — nunca
    // `RENDER_REQUESTED`, que siempre reconstruye `scale: effectiveScale`
    // arriba) sigue la escala VIGENTE de su `kind`, no `previewScale` fijo.
    // `followsCurrentPreviewScale` gobierna el loop de redespacho más abajo,
    // que revalida esa escala en el momento de asentar (§2, "no se emite").
    const followsCurrentPreviewScale = mode === "preview" && input.scale === undefined;
    const scale =
      input.scale ??
      (mode === "preview"
        ? this.getCurrentPreviewScale(documentId, kind, ctx)
        : ctx.config.render.fullScale);
    const imageFormat = input.imageFormat ?? (mode === "preview" ? "png" : "jpeg");
    const interactionRevision = input.interactionRevision ?? 0;

    // ADR-037 §4, alcance precisado por el hallazgo del PR4 (nota 6 de
    // cabecera): solo los renders originados en RENDER_REQUESTED participan
    // del supersede; en la vía directa el checkpoint degrada al chequeo
    // preexistente de ctx.abortSignal. ADR-144 NO toca este mecanismo: son
    // dos mecanismos de supersede/coalescing distintos y complementarios
    // (ver el comentario de `previewSchedulerKey`).
    const checkpoint = participatesInSupersede
      ? (): void => {
          this.throwIfSuperseded(ctx, documentId, pageIndex, kind, scale);
        }
      : (): void => {
          if (ctx.abortSignal.aborted) throw new CancelledError(documentId);
        };

    // ADR-037 §4: primer checkpoint — un render por evento "en cola" se
    // descarta acá, antes de tocar rememberInput/cache, sin haber ejecutado nada.
    checkpoint();

    // ADR-144 §1: el registro del input autoritativo es SIEMPRE sincrónico y
    // corre ACÁ, antes de decidir si esta clave va al scheduler o despacha
    // inmediato — ninguna página queda sin su input por estar esperando
    // turno. `handleRenderRequested` reconstruye RENDER_REQUESTED desde acá.
    if (kind === "anonymized" && mode === "preview") {
      this.requestedAnonymizedPreviewPages.add(pageKey(documentId, pageIndex));
    }
    // ADR-244 §3: `visibilityWords` es solo del render del export y puede pesar miles de
    // palabras: no se retiene en el input recordado (que sirve a la reconstrucción de
    // RENDER_REQUESTED, nota 1 de cabecera).
    const { visibilityWords, ...rememberable } = input;
    this.rememberInput(rememberable);

    if (mode === "full") {
      // ADR-144 §2, Decisión: "full" (export) NO entra al scheduler —
      // despacho inmediato, autoritativo, no se coalesce ni se demora nunca.
      // Bit a bit el comportamiento de siempre, solo reordenado (extraído a
      // runRenderKernelJob + settleRenderJob).
      const result = await this.runRenderKernelJob({
        documentId,
        pageIndex,
        kind,
        mode,
        scale,
        imageFormat,
        interactionRevision,
        replacements,
        annotations,
        lineWords: input.lineWords,
        visibilityWords,
        ctx,
        checkpoint,
        priority: EXPORT_PRIORITY,
      });
      // ADR-244 §3: un render con la prueba de visibilidad no pasa por el cache (ni lee
      // ni escribe): su resultado lleva palabras de esta exportación.
      if (visibilityWords === undefined) await this.settleRenderJob(ctx, mode, result);
      return result.output;
    }

    // mode === "preview": el trabajo pesado pasa por PreviewRenderScheduler
    // (ADR-144), coalescido por clave (sin replacements/annotations, ver
    // previewSchedulerKey) y acotado a
    // ctx.config.workerPool.renderPoolSize despachos simultáneos.
    if (this.previewScheduler === null) {
      // assertInitialized() ya garantiza this.ctx !== null; previewScheduler
      // se construye junto con él en init() — guard explícito solo para que
      // TS estreche el tipo acá (mismo patrón que loadDocument).
      throw new EngineNotInitializedError(EngineId.Render);
    }
    const scheduler = this.previewScheduler;

    // ADR-144 §7: la fila que 05_Worker_Architecture.md §6.2 ya documentaba
    // (preview visible=70, no visible=20). `participatesInSupersede` YA
    // distingue exactamente esto — viene de `handleRenderRequested` (el
    // visor pidiendo lo que mira) vs. una llamada directa (seed/flush
    // mediado del Orchestrator, que barre el documento entero) — así que no
    // hace falta ningún parámetro nuevo en la firma pública.
    const priority = participatesInSupersede
      ? PREVIEW_PRIORITY_VISIBLE
      : PREVIEW_PRIORITY_NOT_VISIBLE;

    // ADR-189 §2: cuando la escala sigue a la VIGENTE (`followsCurrentPreviewScale`
    // — sin `scale` explícita en la invocación), el resultado se revalida al
    // asentar: si la vigente cambió mientras el kernel corría, se descarta
    // sin cachear ni emitir y este loop redespacha a la escala nueva, con el
    // input vigente — mismo criterio que la generación vieja de ADR-144,
    // pero sobre otra dimensión: la clave del scheduler ya fija `scale`
    // (`previewSchedulerKey`), así que un cambio de escala es una clave
    // NUEVA, no una coalescencia sobre la misma entrada. Para cualquier otra
    // invocación (export, escala explícita, o vía `RENDER_REQUESTED`, que
    // siempre trae `scale: effectiveScale`) la escala es fija y el loop
    // corre una sola vez, idéntico al despacho de antes de este ADR.
    for (;;) {
      const dispatchScale = followsCurrentPreviewScale
        ? this.getCurrentPreviewScale(documentId, kind, ctx)
        : scale;
      const key = previewSchedulerKey(
        documentId,
        pageIndex,
        kind,
        mode,
        dispatchScale,
        imageFormat,
      );

      const result = await scheduler.schedule(
        key,
        priority,
        ctx,
        (currentPriority) => {
          // ADR-144 §5: el input se lee al DESPACHAR, no al encolar/coalescer
          // — nunca el `replacements`/`annotations`/`lineWords` de ESTA
          // invocación de renderPageInternal (puede estar obsoleto para
          // cuando el kernel efectivamente corre), sino el vigente
          // (readFreshInputParts). `documentId`/`pageIndex`/`kind`/`scale`/
          // `imageFormat` sí son fijos: forman parte de `key`, así que son
          // idénticos para toda solicitud coalescida en esta entrada.
          const fresh = this.readFreshInputParts(documentId, pageIndex, kind);
          return this.runRenderKernelJob({
            documentId,
            pageIndex,
            kind,
            mode,
            scale: dispatchScale,
            imageFormat,
            replacements: fresh.replacements,
            annotations: fresh.annotations,
            lineWords: fresh.lineWords,
            interactionRevision: fresh.interactionRevision,
            ctx,
            checkpoint,
            priority: currentPriority,
          });
        },
        (settledResult) => {
          // ADR-189 §2: "nunca se emite un PREVIEW_UPDATED a una escala que
          // ya no es la vigente" — no cachea, no emite. Este `onSettle` SOLO
          // corre para quien creó la entrada del scheduler (ADR-144: una
          // solicitud coalescida sobre la misma clave nunca vuelve a invocar
          // `runJob`/`onSettle`, devuelve la MISMA promesa) — la revalidación
          // de CADA llamador vive después del `await`, no acá (ver nota N-5
          // más abajo).
          if (
            followsCurrentPreviewScale &&
            this.getCurrentPreviewScale(documentId, kind, ctx) !== dispatchScale
          ) {
            return;
          }
          return this.settleRenderJob(ctx, mode, settledResult);
        },
      );

      if (!followsCurrentPreviewScale) return result.output;

      // N-5 (ADR-189 §2, revisión ronda B): esta revalidación es del
      // LLAMADOR, no del `onSettle` de arriba — un segundo llamador
      // coalescido sobre la MISMA entrada (misma clave: misma escala en el
      // momento de encolar) nunca ejecuta SU `onSettle` propio (ADR-144: el
      // coalescing descarta `runJob`/`onSettle` de la solicitud que llega
      // después y devuelve la promesa compartida), así que su variable local
      // de staleness nunca se pondría en `true` aunque el resultado
      // compartido sea justo el que `onSettle` decidió no cachear/emitir.
      // Chequear la escala vigente ACÁ, después del `await`, en vez de
      // depender de un flag que solo actualiza el dueño del `onSettle`,
      // hace que TODO llamador —dueño o coalescido— redespache si la
      // vigente se movió, y la promesa "resuelve con el render final" (ADR-189
      // §2) para los dos, no solo para el primero.
      if (this.getCurrentPreviewScale(documentId, kind, ctx) === dispatchScale) {
        return result.output;
      }
    }
  }

  /**
   * "Cola pesada" de un render de página (ADR-144, decisión "Ojo con la
   * responsabilidad de cachear/emitir"): cache check + dispatch al kernel +
   * construcción de la entrada de cache — SIN cachear ni emitir. Eso queda a
   * cargo de `settleRenderJob`, invocado por el caller: directo para
   * `mode: "full"`, o por `PreviewRenderScheduler` (solo si la generación no
   * quedó vieja) para `mode: "preview"` — así se puede saltear cachear/emitir
   * un resultado descartado por obsoleto sin tocar esta función.
   *
   * Segundo checkpoint (ver nota 6 de cabecera de este archivo): revalida
   * supersede/abort una vez más ahora que el kernel resolvió, antes de
   * construir la entrada — ADR-144 no toca este mecanismo. Un
   * `CancelledError` acá se propaga tal cual: para `mode: "full"` rechaza
   * `renderPageInternal` directo; para `mode: "preview"` rechaza `runJob`
   * dentro del scheduler, que sin lógica especial adicional (ver
   * `preview-scheduler.ts`) rechaza la promesa compartida de esa clave.
   */
  private async runRenderKernelJob(params: {
    readonly documentId: string;
    readonly pageIndex: number;
    readonly kind: "original" | "anonymized";
    readonly mode: "preview" | "full";
    readonly scale: number;
    readonly interactionRevision: number;
    readonly imageFormat: "png" | "jpeg";
    readonly replacements: ReadonlyArray<Replacement>;
    readonly annotations: ReadonlyArray<Annotation>;
    readonly lineWords: ReadonlyArray<Word> | undefined;
    readonly visibilityWords?: ReadonlyArray<Word> | undefined;
    readonly ctx: EngineContext;
    readonly checkpoint: () => void;
    readonly priority: number;
  }): Promise<PreviewJobResult> {
    const {
      documentId,
      pageIndex,
      kind,
      mode,
      scale,
      interactionRevision,
      imageFormat,
      replacements,
      annotations,
      lineWords,
      visibilityWords,
      ctx,
      checkpoint,
      priority,
    } = params;

    const cacheKey = buildCacheKey(
      documentId,
      pageIndex,
      kind,
      mode,
      scale,
      interactionRevision,
      replacements,
      annotations,
    );
    // ADR-244 §3: con `visibilityWords` no se lee el cache: la imagen sola no trae la prueba.
    const cached = visibilityWords === undefined ? this.cache.get(cacheKey) : undefined;
    if (cached !== undefined) {
      return { cacheKey, entry: cached, output: toPublicOutput(cached, mode), cacheHit: true };
    }

    const startedAt = Date.now();
    const timeoutMs = ctx.config.workerPool.timeouts["render-page"] ?? DEFAULT_TIMEOUT_MS;

    const payload: RenderPagePayloadWire = {
      documentId,
      pageIndex,
      kind,
      mode,
      replacements,
      annotations,
      scale,
      imageFormat,
      ...(mode === "preview" && kind === "anonymized" ? { interactionRevision } : {}),
      // ADR-058 §5: reenvío puro, sin tocar hashPageContent/buildCacheKey — es
      // función pura de (documentId, pageIndex, replacements), datos que ya
      // integran la clave de cache (ver comentario de hashPageContent), mismo
      // razonamiento por el que pageIndex tampoco entra ahí.
      // exactOptionalPropertyTypes: conditional spread, no asignar `undefined`
      // explícito (mismo patrón que `password` más arriba en este archivo).
      ...(lineWords !== undefined ? { lineWords } : {}),
      ...(visibilityWords !== undefined ? { visibilityWords } : {}),
    };

    // ADR-043 §2: única vía de despacho — converge en pool.dispatch (kernel
    // remoto o in-process). maxRetriesOverride: 0 — ver nota 7 de cabecera
    // (el reintento de "1 vez" lo sigue aplicando renderPagesInternal, no la
    // pool). Prioridad (05_Worker_Architecture.md §6.2, ADR-144 §7): la
    // decide el caller — 1000 fijo para "full"; para "preview", la vigente
    // de la entrada del scheduler (70 visible / 20 no visible, coalescida
    // por Math.max si el request más urgente llegó después).
    const dispatchResult = await this.pool.dispatch({
      run: () =>
        kernelRenderPage(payload, {
          jpegQuality: ctx.config.render.jpegQuality,
          timeoutMs,
          abortSignal: ctx.abortSignal,
          onWarn: (message, meta) => ctx.logger.warn(message, meta),
        }),
      signal: ctx.abortSignal,
      priority,
      payload,
      maxRetriesOverride: 0,
    });
    // ADR-055 §2: dispatchResult es unknown — decodeKernelRenderResult es el
    // único paso permitido antes de tocar imageData/encoded (nunca un cast a
    // ciegas). Ver su comentario más arriba (junto a IMMEDIATE_POOL).
    const kernelResult = decodeKernelRenderResult(dispatchResult, documentId, pageIndex);
    if (
      mode === "preview" &&
      kind === "anonymized" &&
      (kernelResult.interactionGeometry === undefined ||
        kernelResult.interactionGeometry.revision !== interactionRevision ||
        kernelResult.interactionGeometry.scale !== scale)
    ) {
      throw new RenderPageFailedError(
        documentId,
        pageIndex,
        "El kernel no devolvió geometría vigente para el preview anonimizado.",
      );
    }
    if (
      (mode !== "preview" || kind !== "anonymized") &&
      kernelResult.interactionGeometry !== undefined
    ) {
      throw new RenderPageFailedError(
        documentId,
        pageIndex,
        "El kernel devolvió geometría fuera del preview anonimizado.",
      );
    }

    // ADR-244 §3: la entrada de la prueba y su salida van juntas; sin una, la otra es un sobre roto.
    if ((visibilityWords === undefined) !== (kernelResult.textVisibility === undefined)) {
      throw new RenderPageFailedError(
        documentId,
        pageIndex,
        "El kernel no devolvió textVisibility para visibilityWords, o la devolvió sin pedirla.",
      );
    }

    // Segundo checkpoint — ver el comentario de cabecera de este método.
    checkpoint();

    const durationMs = Date.now() - startedAt;
    // ADR-156: `kernelResult.imageData` (presente solo en mode: "full") se
    // descarta acá — la entrada interna no lo retiene en ningún `mode`.
    const entry: InternalCacheEntry = {
      documentId,
      pageIndex,
      kind,
      encoded: kernelResult.encoded,
      durationMs,
      degraded: kernelResult.degraded,
      ...(kernelResult.interactionGeometry !== undefined
        ? { interactionGeometry: kernelResult.interactionGeometry }
        : {}),
    };

    const output: RenderPageOutput = {
      ...toPublicOutput(entry, mode),
      ...(kernelResult.textVisibility !== undefined
        ? { textVisibility: kernelResult.textVisibility }
        : {}),
    };
    return { cacheKey, entry, output, cacheHit: false };
  }

  /**
   * Único punto donde se cachea/emite (ADR-144 §6): para `mode: "full"` lo
   * invoca `renderPageInternal` directo, siempre; para `mode: "preview"` lo
   * invoca `PreviewRenderScheduler` desde adentro de su loop de despacho,
   * SOLO cuando la generación no quedó vieja durante el despacho — así un
   * resultado obsoleto (superado por una solicitud más nueva sobre la misma
   * clave) nunca cachea ni emite `PREVIEW_UPDATED` (ADR-144 §5).
   *
   * `touchCache` en el hit vs. `setCacheEntry`+`evictCacheIfNeeded` en el
   * miss: mismo comportamiento que tenía `renderPageInternal` antes de este
   * refactor, solo movido a un método propio.
   */
  private settleRenderJob(
    ctx: EngineContext,
    mode: "preview" | "full",
    result: PreviewJobResult,
  ): Promise<void> {
    if (result.cacheHit) {
      this.touchCache(result.cacheKey);
    } else {
      this.setCacheEntry(result.cacheKey, result.entry);
      this.evictCacheIfNeeded(ctx);
    }
    if (mode === "preview") {
      return this.emitPreviewUpdated(ctx, result.entry);
    }
    return Promise.resolve();
  }

  /**
   * Input autoritativo VIGENTE para una clave de preview, leído en el
   * momento del despacho (ADR-144 §5) — nunca el `input` que originó la
   * llamada que armó/coalesció la entrada del scheduler, que puede estar
   * obsoleto para cuando el kernel efectivamente corre.
   *
   * Invariante: `rememberInput` corre SIEMPRE sincrónico en
   * `renderPageInternal`, antes de programar cualquier trabajo para esta
   * `(documentId, pageIndex, kind)` (ver más arriba) — así que la entrada
   * remembrada está garantizada presente acá. No hace falta un guard
   * defensivo que lance: el `?.` de abajo alcanza para que TypeScript
   * compile sin asumir lo que el invariante ya garantiza.
   */
  private readFreshInputParts(
    documentId: string,
    pageIndex: number,
    kind: "original" | "anonymized",
  ): {
    readonly replacements: ReadonlyArray<Replacement>;
    readonly annotations: ReadonlyArray<Annotation>;
    readonly lineWords: ReadonlyArray<Word> | undefined;
    readonly interactionRevision: number;
  } {
    const key = pageKey(documentId, pageIndex);
    const remembered =
      kind === "anonymized" ? this.lastAnonymizedInputs.get(key) : this.lastOriginalInputs.get(key);
    return {
      replacements: kind === "anonymized" ? (remembered?.replacements ?? []) : [],
      annotations: kind === "original" ? (remembered?.annotations ?? []) : [],
      lineWords: remembered?.lineWords,
      interactionRevision: remembered?.interactionRevision ?? 0,
    };
  }

  /**
   * Rasterización pura de una página, sin reemplazos ni highlights (ADR-034
   * §1): alimenta el OCR desde el Orchestrator, que no puede importar pdfjs.
   * No emite eventos (ni `PREVIEW_UPDATED`) ni toca el cache LRU de previews.
   *
   * ADR-158 §1: devuelve `EncodedPageImage` (PNG, sin pérdida) en vez de
   * `ImageData` pelado — el `convertToBlob` se hace del lado donde el canvas
   * ya existe (el kernel), así que el consumidor recibe unos pocos MB
   * codificados en vez de ~35 MB de píxeles crudos cruzando el boundary del
   * worker.
   *
   * `region` opcional (ADR-065 §5): recorte en PUNTOS de página. Este método
   * no la valida/clampea — no tiene las dimensiones de página en puntos
   * (`RetainedDocument` solo guarda `{ buffer, pageCount, password? }`); eso
   * solo lo sabe el kernel, vía `pageProxy.getViewport()`
   * (`./worker/kernel.js#kernelRasterizePage`), que es donde se clampea y se
   * lanza `InvalidInputError` si el área clampeada es cero o negativa.
   * Ausente: comportamiento previo a ADR-065, bit a bit.
   */
  async rasterizePage(
    documentId: string,
    pageIndex: number,
    scale: number,
    ctx: EngineContext,
    region?: BoundingBox,
  ): Promise<EncodedPageImage> {
    this.assertNotDisposed();
    this.assertInitialized();

    const doc = this.documents.get(documentId);
    if (doc === undefined) {
      throw new InvalidInputError(
        `Documento ${documentId} no está cargado. Llamá loadDocument antes de rasterizePage (ADR-030, ADR-034 §1).`,
        { documentId },
      );
    }

    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= doc.pageCount) {
      throw new InvalidInputError(
        `pageIndex ${pageIndex} fuera de rango para documento con ${doc.pageCount} páginas.`,
        { documentId, pageIndex, pageCount: doc.pageCount },
      );
    }

    if (!(scale > 0)) {
      throw new InvalidInputError(`scale debe ser mayor a 0. Recibido: ${scale}.`, {
        documentId,
        pageIndex,
        scale,
      });
    }

    if (ctx.abortSignal.aborted) {
      throw new CancelledError(documentId);
    }

    const timeoutMs = ctx.config.workerPool.timeouts["render-page"] ?? DEFAULT_TIMEOUT_MS;
    // ADR-065 §5: conditional spread (exactOptionalPropertyTypes,
    // Code_Standards.md §2), mismo patrón que `password` en loadDocument.
    const payload: RasterizePagePayload = {
      documentId,
      pageIndex,
      scale,
      ...(region !== undefined ? { region } : {}),
    };

    // Prioridad 90 (05_Worker_Architecture.md §6.2: espejo de ocr-page
    // visible, a la que esta rasterización alimenta — ADR-036 §4).
    const dispatchResult = await this.pool.dispatch({
      run: () =>
        kernelRasterizePage(payload, {
          timeoutMs,
          abortSignal: ctx.abortSignal,
          onWarn: (message, meta) => ctx.logger.warn(message, meta),
        }),
      signal: ctx.abortSignal,
      priority: 90,
      payload,
      maxRetriesOverride: 0,
    });
    // ADR-055 §2: idem renderPageInternal — decodeRasterizeResult antes de
    // devolver el EncodedPageImage al caller (nunca un cast a ciegas).
    return decodeRasterizeResult(dispatchResult, documentId, pageIndex);
  }

  /**
   * Páginas de leyenda del export (ADR-059 §5, ADR-219 §6): dibujo puro sobre
   * un `OffscreenCanvas` en blanco del tamaño pedido, sin `pageProxy`, sin
   * pdfjs, sin cache LRU, sin supersede y sin eventos — mismo perfil que
   * `rasterizePage` (ADR-034 §1). Es la ÚNICA excepción de este motor a la
   * precondición de `loadDocument` que rige todo el resto (§13 casos 16/22):
   * no hay `documentId` en su firma ni en `RenderLegendPayload` porque no
   * corresponde a ninguna página de ningún PDF.
   */
  async renderLegendPages(
    rows: ReadonlyArray<MarkerLegendRow>,
    pageWidthPt: number,
    pageHeightPt: number,
    ctx: EngineContext,
  ): Promise<ReadonlyArray<EncodedPageImage>> {
    this.assertNotDisposed();
    this.assertInitialized();

    if (rows == null) {
      throw new InvalidInputError("rows es null o undefined en renderLegendPages.", {
        engineId: EngineId.Render,
      });
    }

    if (!(pageWidthPt > 0) || !(pageHeightPt > 0)) {
      throw new InvalidInputError(
        `pageWidthPt/pageHeightPt deben ser mayores a 0. Recibido: ${pageWidthPt}x${pageHeightPt}.`,
        { pageWidthPt, pageHeightPt },
      );
    }

    if (ctx.abortSignal.aborted) {
      throw new CancelledError();
    }

    // Sin filas no hay nada que dibujar: ninguna página, nunca una en blanco
    // (§6; Export ya no invoca este método en ese caso, caso 23).
    if (rows.length === 0) return [];

    // ADR-219 §6: el kernel dibuja UNA página por job, desde `startRow`, con
    // las filas que entran enteras (siempre al menos una), y dice cuántas
    // dibujó. El host repite con `startRow + rowsDrawn` hasta dibujarlas todas.
    const pages: EncodedPageImage[] = [];
    let startRow = 0;
    while (startRow < rows.length) {
      if (ctx.abortSignal.aborted) {
        throw new CancelledError();
      }
      const payload: RenderLegendPayload = { rows, startRow, pageWidthPt, pageHeightPt };

      // Prioridad 1000 (05_Worker_Architecture.md §6.2: "aplica al camino
      // completo del export"): renderLegendPages solo se invoca desde
      // RenderPageProvider.renderLegend durante un export (ADR-059 §5), mismo
      // nivel que los render-page en mode "full" de ese mismo camino.
      const dispatchResult = await this.pool.dispatch({
        run: () =>
          kernelRenderLegendPage(payload, {
            jpegQuality: ctx.config.render.jpegQuality,
            onWarn: (message, meta) => ctx.logger.warn(message, meta),
          }),
        signal: ctx.abortSignal,
        priority: 1000,
        payload,
        maxRetriesOverride: 0,
      });
      // ADR-055 §2: decodeRenderLegendResult antes de usar el resultado
      // (nunca un cast a ciegas). Garantiza rowsDrawn ≥ 1, así que el bucle
      // avanza siempre.
      const pageResult = decodeRenderLegendResult(dispatchResult);
      pages.push(pageResult.image);
      startRow += pageResult.rowsDrawn;
    }
    return pages;
  }

  /**
   * ADR-243 §9, punto 4: tapa una parte de imagen de un Word. Mismo perfil que
   * `renderLegendPages`: sin `loadDocument`, sin eventos, sin cache y sin
   * supersede. Lo invoca el Orchestrator para `RenderPageProvider.coverImagePart`.
   */
  async coverImagePart(input: CoverImagePartInput, ctx: EngineContext): Promise<CoveredImagePart> {
    this.assertNotDisposed();
    this.assertInitialized();
    if (input == null || !(input.bytes instanceof ArrayBuffer) || input.bytes.byteLength === 0) {
      throw new InvalidInputError("coverImagePart recibe una imagen vacía.", {
        engineId: EngineId.Render,
      });
    }
    if (ctx.abortSignal.aborted) throw new CancelledError();
    const payload: CoverImagePartPayload = {
      bytes: input.bytes.slice(0),
      mime: input.mime,
      covers: input.covers,
    };
    const dispatchResult = await this.pool.dispatch({
      run: () =>
        kernelCoverImagePart(payload, {
          abortSignal: ctx.abortSignal,
          onWarn: (message, meta) => ctx.logger.warn(message, meta),
        }),
      signal: ctx.abortSignal,
      priority: 1000,
      payload,
      maxRetriesOverride: 0,
    });
    return decodeCoveredImagePart(dispatchResult);
  }

  /**
   * Render directo de un batch (§6). Igual que `renderPage`, no participa del
   * supersede por página (spec §13 caso 21) — ver nota 6 de cabecera.
   */
  async renderPages(
    inputs: ReadonlyArray<RenderPageInput>,
    ctx: EngineContext,
  ): Promise<ReadonlyArray<RenderPageOutput>> {
    return this.renderPagesInternal(inputs, ctx, false);
  }

  private async renderPagesInternal(
    inputs: ReadonlyArray<RenderPageInput>,
    ctx: EngineContext,
    participatesInSupersede: boolean,
  ): Promise<ReadonlyArray<RenderPageOutput>> {
    this.assertNotDisposed();
    this.assertInitialized();

    if (inputs == null) {
      throw new InvalidInputError("inputs es null o undefined.", { engineId: EngineId.Render });
    }

    const documentId = inputs[0]?.documentId ?? "";
    const startedAt = Date.now();
    const outputs: RenderPageOutput[] = [];
    const pageIndices: number[] = [];

    // §12: prioridad visible-first — el caller ya ordena `inputs` de esa forma;
    // el motor procesa en el orden recibido (mismo patrón "secuencial en el
    // orden recibido" documentado en ocr-engine, ADR-021 §5).
    for (const input of inputs) {
      if (ctx.abortSignal.aborted) {
        throw new CancelledError(documentId);
      }

      let lastError: unknown = null;
      let succeeded = false;
      let superseded = false;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (ctx.abortSignal.aborted) {
          throw new CancelledError(documentId);
        }
        try {
          const output = await this.renderPageInternal(input, ctx, participatesInSupersede);
          outputs.push(output);
          pageIndices.push(input.pageIndex);
          succeeded = true;
          break;
        } catch (err: unknown) {
          if (err instanceof CancelledError) {
            // ADR-037 §4: distingue una cancelación real de batch/pipeline
            // (ctx.abortSignal, comportamiento preexistente: aborta todo el
            // batch) de un supersede page-local (throwIfSuperseded dentro de
            // renderPageInternal): se descarta esta página sin emitir nada y
            // se continúa con las demás del batch. En la vía directa
            // (participatesInSupersede = false) un CancelledError solo puede
            // venir de ctx.abortSignal, así que siempre re-lanza.
            if (ctx.abortSignal.aborted) throw err;
            superseded = true;
            break;
          }
          // Discriminación por `code`, nunca por `instanceof` de la subclase:
          // el error llega deserializado del worker (ver `isRetryablePageError`
          // en `render.errors.ts` para el bug que esto arregla).
          if (isRetryablePageError(err)) {
            lastError = err;
            continue; // retryable: reintenta si quedan intentos.
          }
          // RENDER_FAILED / InvalidInputError: no recuperable → aborta el batch (§11).
          if (isEngineErrorCode(err, EngineErrorCode.RENDER_FAILED)) {
            ctx.bus.emit(EventChannel.Render, EngineEvents.RENDER_FAILED, {
              documentId: input.documentId,
              error: err.serialize(),
            });
          }
          throw err;
        }
      }

      if (!succeeded && !superseded) {
        // §11/§13 caso 12: falla una página tras reintentos → PREVIEW_PAGE_FAILED, continúa con las demás.
        const failure = this.toPageFailure(input.documentId, input.pageIndex, lastError);
        ctx.bus.emit(EventChannel.Render, EngineEvents.PREVIEW_PAGE_FAILED, {
          documentId: input.documentId,
          pageIndex: input.pageIndex,
          error: failure.serialize(),
        });
        ctx.logger.warn(
          `Render de la página ${input.pageIndex} falló tras reintentos; se continúa con las demás páginas.`,
          { documentId: input.documentId, pageIndex: input.pageIndex },
        );
      }
    }

    const durationMs = Date.now() - startedAt;
    ctx.bus.emit(EventChannel.Render, EngineEvents.RENDER_FINISHED, {
      documentId,
      pageIndices,
      durationMs,
    });

    return outputs;
  }

  dispose(): Promise<void> {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    // ADR-043 §2: no pasa por pool.dispatch (dispose no es una de las 4
    // operaciones del puerto) — libera directo el kernel local. La
    // liberación de PDFDocumentProxy en RenderWorkers reales llega por el
    // mensaje genérico DISPOSE del protocolo, disparado por
    // WorkerPoolManager.disposeAll() (05_Worker_Architecture.md §7.4).
    kernelDisposeAll();
    this.documents.clear();
    this.cache.clear();
    this.cacheBytes = 0;
    this.lastAnonymizedInputs.clear();
    this.lastOriginalInputs.clear();
    this.requestedAnonymizedPreviewPages.clear();
    this.pendingRenders.clear();
    this.currentPreviewScale.clear();
    // ADR-144 §8: mismo criterio que `clearDocument` (ver
    // `clearDocumentState` más abajo) pero sin filtro de prefijo — rechaza
    // TODA entrada pendiente/en vuelo del scheduler. `?.` porque `dispose()`
    // puede correr sin `init()` previo exitoso en algún camino de teardown.
    this.previewScheduler?.clear();
    this.previewScheduler = null;
    this.disposed = true;
    this.initialized = false;
    this.ctx = null;
    return Promise.resolve();
  }

  // ─── Eventos consumidos (§8) ───

  private handleRenderRequested(payload: RenderRequested): void {
    if (this.ctx === null) return;
    const ctx = this.ctx;

    if (!this.documents.has(payload.documentId)) {
      // ADR-030 §3: sin caller al que lanzarle → warn + no-op.
      ctx.logger.warn(`RENDER_REQUESTED para documento no cargado: ${payload.documentId}`, {
        documentId: payload.documentId,
      });
      return;
    }

    // ADR-037 §2: guard de rango en la vía por evento → warn + no-op (sin
    // caller al que lanzarle, mismo tratamiento que documento no cargado).
    if (payload.scale !== undefined && !isValidScale(payload.scale)) {
      ctx.logger.warn(`RENDER_REQUESTED con scale fuera de rango: ${payload.scale}`, {
        documentId: payload.documentId,
        scale: payload.scale,
      });
      return;
    }

    // ADR-037 §1: escala efectiva del request completo (ausente → previewScale/
    // fullScale según mode); se propaga a cada RenderPageInput reconstruido.
    const effectiveScale =
      payload.scale ??
      (payload.mode === "preview" ? ctx.config.render.previewScale : ctx.config.render.fullScale);

    // ADR-189 §1: se actualiza acá — ya pasado el guard de escala inválida
    // (arriba), antes de tocar `pendingRenders`/reconstruir los inputs por
    // página — y SOLO para "preview" ("full"/export nunca la toca).
    if (payload.mode === "preview") {
      this.currentPreviewScale.set(
        currentScaleKey(payload.documentId, payload.kind),
        effectiveScale,
      );
    }

    // ADR-056 §1/§4: RenderRequested trae kind requerido — se reconstruye un
    // solo RenderPageInput por página, del kind pedido, leyendo únicamente el
    // mapa correspondiente (el otro mapa ni se toca) — ver nota de
    // implementación 1.
    const lastInputs =
      payload.kind === "original" ? this.lastOriginalInputs : this.lastAnonymizedInputs;
    const inputs: RenderPageInput[] = [];
    for (const pageIndex of payload.pageIndices) {
      const key = pageKey(payload.documentId, pageIndex);

      // ADR-037 §4 + ADR-056 §4: registra la escala vigente SOLO para el kind
      // pedido — registrar también el otro kind dejaría una entrada de
      // supersede sobre la clave del panel que no pidió nada y abortaría
      // renders en vuelo legítimos de ese otro panel (ver nota 6 de cabecera).
      this.registerPendingRender(payload.documentId, pageIndex, payload.kind, effectiveScale);

      const lastInput = lastInputs.get(key);
      inputs.push(
        lastInput !== undefined
          ? { ...lastInput, mode: payload.mode, scale: effectiveScale }
          : payload.kind === "original"
            ? {
                documentId: payload.documentId,
                pageIndex,
                kind: "original",
                mode: payload.mode,
                scale: effectiveScale,
              }
            : {
                documentId: payload.documentId,
                pageIndex,
                kind: "anonymized",
                mode: payload.mode,
                replacements: [],
                scale: effectiveScale,
              },
      );
    }

    // Única vía que participa del supersede (nota 6 de cabecera): los
    // renders de este batch chequean pendingRenders en sus checkpoints.
    void this.renderPagesInternal(inputs, ctx, true).catch((err: unknown) => {
      if (err instanceof CancelledError) return;
      ctx.logger.warn("Fallo al procesar RENDER_REQUESTED.", {
        documentId: payload.documentId,
        reason: err instanceof Error ? err.message : String(err),
      });
    });
  }

  // ─── Supersede por página (ADR-037 §4, nota 6 de cabecera) ───

  /**
   * Registra `scale` como la escala vigente para `(documentId, pageIndex, kind)`
   * del flujo por eventos. Un render por evento ya en cola o en vuelo para esa
   * clave con OTRA escala detecta el reemplazo en su próximo checkpoint
   * (`throwIfSuperseded`) y se descarta. Poblado únicamente desde
   * `handleRenderRequested`; las entradas persisten hasta `unloadDocument`/
   * `loadDocument` (reload)/`dispose` — deliberadamente NO se limpian al
   * completar un render (nota 6 de cabecera: limpiarlas reintroduce la
   * carrera en la que el "perdedor" en cola deja de detectar que fue superado
   * si el "ganador" completa y borra la entrada primero).
   */
  private registerPendingRender(
    documentId: string,
    pageIndex: number,
    kind: "original" | "anonymized",
    scale: number,
  ): void {
    this.pendingRenders.set(supersedeKey(documentId, pageIndex, kind), scale);
  }

  /**
   * Escala vigente del preview de `(documentId, kind)` (ADR-189 §1): la del
   * último `RENDER_REQUESTED` válido con `mode: "preview"` para ese lado, o
   * `previewScale` si todavía no hubo ninguno.
   */
  private getCurrentPreviewScale(
    documentId: string,
    kind: "original" | "anonymized",
    ctx: EngineContext,
  ): number {
    return (
      this.currentPreviewScale.get(currentScaleKey(documentId, kind)) ??
      ctx.config.render.previewScale
    );
  }

  /**
   * Checkpoint combinado (ctx.abortSignal + supersede de página) del flujo por
   * eventos — mismos puntos donde la vía directa solo chequea
   * `ctx.abortSignal.aborted`. Lanza `CancelledError` si el batch fue
   * cancelado, o si un `RENDER_REQUESTED` más reciente registró OTRA escala
   * para la misma `(documentId, pageIndex, kind)` (ADR-037 §4). Solo lo
   * invocan renders con `participatesInSupersede = true` (originados en
   * `handleRenderRequested`); las invocaciones directas nunca llegan acá
   * (nota 6 de cabecera, spec §13 caso 21).
   */
  private throwIfSuperseded(
    ctx: EngineContext,
    documentId: string,
    pageIndex: number,
    kind: "original" | "anonymized",
    scale: number,
  ): void {
    if (ctx.abortSignal.aborted) {
      throw new CancelledError(documentId);
    }
    const pendingScale = this.pendingRenders.get(supersedeKey(documentId, pageIndex, kind));
    if (pendingScale !== undefined && pendingScale !== scale) {
      throw new CancelledError(documentId);
    }
  }

  // ─── Helpers de host ───

  private toPageFailure(documentId: string, pageIndex: number, err: unknown): EngineError {
    // Mismo criterio que el bucle de reintentos: por `code`. Un error que ya
    // ES un fallo de página se propaga tal cual — envolverlo perdería el
    // `details` original (`pageIndex`, `reason`) que la UI y los tests leen.
    if (isRetryablePageError(err)) return err;
    const reason = err instanceof Error ? err.message : String(err);
    return new RenderPageFailedError(documentId, pageIndex, reason);
  }

  /**
   * Emite `PREVIEW_UPDATED` reusando `entry.encoded` (siempre presente en la
   * entrada interna del cache, ver `InternalCacheEntry` — el kernel lo
   * computa incondicionalmente desde ADR-043, tanto para `mode: "preview"`
   * como `"full"`). No vuelve a tocar `OffscreenCanvas`: ni acá ni en ningún
   * otro punto de esta clase — esa frontera vive exclusivamente en
   * `./worker/kernel.ts` desde ADR-043 §1.
   */
  private emitPreviewUpdated(ctx: EngineContext, entry: InternalCacheEntry): Promise<void> {
    const blob = new Blob([entry.encoded.bytes], { type: `image/${entry.encoded.format}` });
    const canvasBlobUrl = URL.createObjectURL(blob);
    // ADR-062 §1: el veredicto sale acá, y sale de la ENTRADA (no de una
    // variable del render) — así un acierto de cache, que re-emite este evento
    // sin invocar al kernel, re-emite el mismo veredicto en vez de un array
    // vacío que borraría la marca (§2).
    ctx.bus.emit(EventChannel.Render, EngineEvents.PREVIEW_UPDATED, {
      documentId: entry.documentId,
      pageIndex: entry.pageIndex,
      kind: entry.kind,
      canvasBlobUrl,
      degraded: entry.degraded,
      ...(entry.interactionGeometry !== undefined
        ? { interactionGeometry: entry.interactionGeometry }
        : {}),
    });
    return Promise.resolve();
  }

  private validateRenderPageInput(input: RenderPageInput): RetainedDocument {
    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Render });
    }
    const { documentId, pageIndex } = input;
    const doc = this.documents.get(documentId);
    if (doc === undefined) {
      throw new InvalidInputError(
        `Documento ${documentId} no está cargado. Llamá loadDocument antes de renderPage/renderPages (ADR-030).`,
        { documentId },
      );
    }
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= doc.pageCount) {
      throw new InvalidInputError(
        `pageIndex ${pageIndex} fuera de rango para documento con ${doc.pageCount} páginas.`,
        { documentId, pageIndex, pageCount: doc.pageCount },
      );
    }
    if (input.scale !== undefined && !isValidScale(input.scale)) {
      throw new InvalidInputError(
        `scale ${input.scale} fuera de rango (0, ${MAX_RENDER_SCALE}] o no finito.`,
        { documentId, pageIndex, scale: input.scale },
      );
    }
    // ADR-244 §3: la prueba de visibilidad es solo del render del export. Vacío es válido.
    if (
      input.visibilityWords !== undefined &&
      (input.kind !== "anonymized" || input.mode !== "full")
    ) {
      throw new InvalidInputError(
        'visibilityWords solo se admite con kind: "anonymized" y mode: "full" (ADR-244 §3).',
        { documentId, pageIndex, kind: input.kind, mode: input.mode },
      );
    }
    if (
      input.interactionRevision !== undefined &&
      (!Number.isInteger(input.interactionRevision) || input.interactionRevision < 0)
    ) {
      throw new InvalidInputError("interactionRevision debe ser un entero no negativo.", {
        documentId,
        pageIndex,
        interactionRevision: input.interactionRevision,
      });
    }
    return doc;
  }

  /** Recuerda el último `RenderPageInput` por página, para la reconstrucción de `RENDER_REQUESTED` (nota 1 de cabecera). */
  private rememberInput(input: RenderPageInput): void {
    const key = pageKey(input.documentId, input.pageIndex);
    if (input.kind === "anonymized") {
      // Full renders (export) draw their own snapshot but must not replace an
      // already remembered preview input. Zoom/refresh reconstructs from this
      // map, where interactionRevision and the latest edits must stay paired.
      // Keep the legacy fallback when no preview has been remembered yet.
      if (input.mode === "full" && this.lastAnonymizedInputs.get(key)?.mode === "preview") return;
      this.lastAnonymizedInputs.set(key, input);
    } else {
      this.lastOriginalInputs.set(key, input);
    }
  }

  private touchCache(key: string): void {
    const value = this.cache.get(key);
    if (value === undefined) return;
    this.cache.delete(key);
    this.cache.set(key, value);
  }

  // ADR-037 §3: setCacheEntry/deleteCacheEntry mantienen `cacheBytes` en
  // sincronía con `cache` — todo alta/baja del cache pasa por acá (nunca
  // `this.cache.set`/`.delete` directo fuera de estos dos métodos y `touchCache`,
  // que reordena sin cambiar bytes).
  private setCacheEntry(key: string, entry: InternalCacheEntry): void {
    const existing = this.cache.get(key);
    if (existing !== undefined) this.cacheBytes -= estimateEntryBytes(existing);
    this.cache.set(key, entry);
    this.cacheBytes += estimateEntryBytes(entry);
  }

  private deleteCacheEntry(key: string): void {
    const existing = this.cache.get(key);
    if (existing === undefined) return;
    this.cacheBytes -= estimateEntryBytes(existing);
    this.cache.delete(key);
  }

  private evictCacheIfNeeded(ctx: EngineContext): void {
    const capacity =
      ctx.config.render.cachePages > 0 ? ctx.config.render.cachePages : DEFAULT_CACHE_PAGES;
    // ADR-037 §3: además del límite por items (cachePages), un límite por
    // bytes (PREVIEW_CACHE_MAX_BYTES) — se evictan las entradas más viejas
    // (orden de inserción del Map) hasta satisfacer ambos límites.
    while (
      this.cache.size > 0 &&
      (this.cache.size > capacity || this.cacheBytes > PREVIEW_CACHE_MAX_BYTES)
    ) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.deleteCacheEntry(oldestKey);
    }
  }

  private clearDocumentState(documentId: string): void {
    // Los documentId son UUID v4 (03_Data_Model.md §2): sin ":" propio, así
    // que el prefijo `${documentId}:` no colisiona con otro documentId.
    const prefix = `${documentId}:`;
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(prefix)) this.deleteCacheEntry(key);
    }
    for (const key of [...this.lastAnonymizedInputs.keys()]) {
      if (key.startsWith(prefix)) this.lastAnonymizedInputs.delete(key);
    }
    for (const key of [...this.lastOriginalInputs.keys()]) {
      if (key.startsWith(prefix)) this.lastOriginalInputs.delete(key);
    }
    for (const key of this.requestedAnonymizedPreviewPages) {
      if (key.startsWith(prefix)) this.requestedAnonymizedPreviewPages.delete(key);
    }
    for (const key of [...this.pendingRenders.keys()]) {
      if (key.startsWith(prefix)) this.pendingRenders.delete(key);
    }
    // ADR-189 §1: la escala vigente del preview se borra con el resto del
    // estado del documento — mismo criterio de prefijo que las tres de
    // arriba (`currentScaleKey` también empieza por `${documentId}:`).
    for (const key of [...this.currentPreviewScale.keys()]) {
      if (key.startsWith(prefix)) this.currentPreviewScale.delete(key);
    }
    // ADR-144 §8: baja de documento — toda entrada pendiente/en vuelo del
    // scheduler para este documentId se rechaza (CancelledError) y se borra
    // de inmediato, sin esperar ningún despacho en curso. `?.` porque
    // `unloadDocument` corre sin asserts (no-op idempotente incluso tras
    // dispose(), ADR-030 §1/§3) y puede llegar acá con el scheduler ya null.
    this.previewScheduler?.clearDocument(documentId);
  }

  private assertInitialized(): void {
    if (!this.initialized || this.ctx === null) {
      throw new EngineNotInitializedError(EngineId.Render);
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new EngineDisposedError(EngineId.Render);
    }
  }
}
