/**
 * `PdfViewer` (`ui/Components.md` §5.2, reescrito por
 * `adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md` §5,
 * `adr/ADR-054-Scroll-Independiente-Por-Panel.md` §1/§5 y
 * `adr/ADR-056-RenderRequested-Kind-Por-Panel.md` §1/§2).
 *
 * - Cambio de `visibleRange` (reportado por `PageVirtualizer` a partir de su
 *   `IntersectionObserver`) → `actions.requestRender(pageIndices, kind)`
 *   **inmediato**, con la escala vigente (`computeZoomRenderScale`).
 *   `pageIndices` es el rango **montado** (visible ± 1, `computeMountRange`),
 *   no solo el estrictamente visible: son exactamente las páginas que
 *   `PageVirtualizer` ya monta con contenido real, incluyendo el buffer que
 *   existe para evitar pop-in al scrollear (`07_Performance_Strategy.md` §3).
 * - Cambio de `zoom` → el escalado CSS/canvas es inmediato porque
 *   `PageCanvas`/`PageVirtualizer` leen `zoom` reactivamente vía la geometría de
 *   filas (`pageLayout.ts`, `pageSlots.ts`); el re-render real se dispara **debounced**
 *   (`ZOOM_RERENDER_DEBOUNCE_MS`, `zoomRenderScheduler.ts`) con
 *   `scale = previewScale × zoom` (`zoomRenderScale.ts`).
 * - Cambio de `kind` (el toggle) → `actions.requestRender` **inmediato** del
 *   rango montado, con la escala del zoom vigente (`kindChangeRender.ts`).
 * - Los emisores de render inicial al observar `Ready`, de cambio de rango
 *   montado (scroll), de cambio de vista y el reintento piden **solo** el `kind`
 *   de este `PdfViewer`, que desde ADR-087 §2 es `viewer.store.mode` — la
 *   posición del `ViewerModeToggle`. Sigue habiendo **una sola** fuente de
 *   verdad sobre qué lado necesita píxeles, que es lo que ADR-056 §2 protege.
 * - **El zoom es la excepción acotada (ADR-213 §1)**: el emisor debounced pide
 *   primero el `kind` que se mira y después el otro (`zoomRenderKinds.ts`), así
 *   que al conmutar la imagen del otro lado ya está a la escala del zoom.
 * - **Conmutar no muestra una imagen a otra escala (ADR-213 §3-§6)**: al pasar a
 *   Original, una página sin imagen vigente sigue pintando la anonimizada hasta
 *   que llega la vigente, con tope `KIND_SWITCH_HOLD_MS` (`kindSwitchHold.ts`), y
 *   su capa de selección queda inerte. **Al pasar a Anonimizado nunca se pinta la
 *   original**: se pinta la anonimizada que haya (aunque sea de otra escala) o el
 *   estado de carga, sin espera ni capa inerte.
 *
 * Desde ADR-087 §2 hay **un solo** `PdfViewer`, y `kind` sale de
 * `viewer.store.mode`. `RENDER_REQUESTED.kind` sigue requerido y con la misma
 * semántica de ADR-056: el motor renderiza únicamente el lado pedido, que
 * ahora es siempre el que el usuario está mirando. Conmutar el toggle cambia
 * `mode` → cambia `kind` → se pide el render del otro lado; si esa página ya
 * está en `previewByPage[kind]`, se pinta desde ahí sin esperar.
 *
 * Retirado con el lado a lado: la prop `scrollSync` y todo el controller de
 * sincronización (ADR-054 §3). Con un panel no hay dos scrolls que alinear.
 *
 * **Reintento de preview** (`previewRetry.ts`): mientras las páginas montadas
 * no tengan imagen, se re-pide. El Render Engine descarta en silencio los
 * pedidos de un documento que todavía no cargó, y con el pase temprano de
 * ADR-087 §6 ese descarte dejaba el visor gris durante todo el escaneo.
 */

import type { TextMatch } from "@anonly/anonymization-core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { actions } from "../../core-adapter/actions.js";
import { useDocumentStore } from "../../store/document.store.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { useUnreadableInkStore } from "../../store/unreadableInk.store.js";
import { useViewerStore, type ViewerKind } from "../../store/viewer.store.js";

import { isAnonymizedAvailable } from "./anonymizedAvailability.js";
import { projectMatchBoxes } from "./interactionProjection.js";
import { shouldRenderOnKindChange } from "./kindChangeRender.js";
import { KIND_SWITCH_HOLD_MS, selectPageImage } from "./kindSwitchHold.js";
import { PageCanvas } from "./PageCanvas.js";
import { columnWidth, pageDisplaySize } from "./pageGeometry.js";
import { describePage, firstUnseenPageIndex, type PageLabel } from "./pageLabels.js";
import { computePageHeight, computePageWidth } from "./pageLayout.js";
import { computePageSlots } from "./pageSlots.js";
import { PageVirtualizer } from "./PageVirtualizer.js";
import { PREVIEW_RETRY_INTERVAL_MS, pagesMissingPreview } from "./previewRetry.js";
import { shouldTriggerReadyRender } from "./readyRenderTrigger.js";
import { createScrollRequestMerger } from "./scrollRequestMerge.js";
import { UnreadablePageStrip } from "./UnreadablePageStrip.js";
import { UnseenTextSeparator, UNSEEN_SEPARATOR_PX } from "./UnseenTextSeparator.js";
import { PAGE_SEPARATOR_PX, pageStride, zoomFromWheel } from "./viewerGestures.js";
import { computeMountRange, rangeToPageIndices, type VisibleRange } from "./visibleRange.js";
import { WordSelectionOverlay, type PageSelection } from "./WordSelectionOverlay.js";
import { kindsToRenderOnZoom } from "./zoomRenderKinds.js";
import { computeZoomRenderScale } from "./zoomRenderScale.js";
import { createZoomRenderScheduler } from "./zoomRenderScheduler.js";

/** Mapa vacío compartido: lo que se lee del otro lado cuando no hay espera. */
const NO_PREVIEWS: ReadonlyMap<number, string> = new Map();

const KIND_LABEL: Readonly<Record<ViewerKind, string>> = {
  original: "Documento original",
  anonymized: "Documento anonimizado",
};

export interface PdfViewerProps {
  /**
   * El resultado activo de la lupa (`DocumentSearchBox`), que ahora vive en la
   * barra del visor y no adentro de este componente (ADR-169 §7): el visor
   * scrollea a su página y lo resalta.
   */
  readonly activeMatch: TextMatch | null;
  /** Fuerza el salto aunque dos resultados caigan en la misma página. */
  readonly scrollNonce: number;
}

export function PdfViewer({ activeMatch, scrollNonce }: PdfViewerProps) {
  // `kind` sale del toggle (ADR-087 §2), no de una prop: hay un solo visor.
  const kind = useViewerStore((state) => state.mode);
  const documentId = useDocumentStore((state) => state.id);
  const pageCount = useDocumentStore((state) => state.pageCount);
  // ADR-249: el tamaño, el origen y la marca del escáner de cada página.
  const overview = useDocumentStore((state) => state.overview);
  const sourceFormat = useDocumentStore((state) => state.sourceFormat);
  const pipelineStage = usePipelineStore((state) => state.stage);
  const zoom = useViewerStore((state) => state.zoom);
  const visibleRange = useViewerStore((state) => state.visibleRange);
  // `previewByPage` sigue siendo por `kind` (viewer.store.ts): las dos vistas
  // tienen imágenes distintas de la misma página, y conmutar el toggle pinta
  // la cacheada sin esperar un render nuevo.
  const previewByPage = useViewerStore((state) => state.previewByPage[kind]);
  // ADR-213 §2/§3: la escala a la que llegó cada imagen de este `kind`, para saber
  // cuál es la vigente (la del zoom).
  const previewScaleByPage = useViewerStore((state) => state.previewScaleByPage[kind]);
  const otherKind: ViewerKind = kind === "original" ? "anonymized" : "original";

  // ADR-213 §4: tras un cambio de vista hacia Original, las páginas sin imagen
  // vigente siguen pintando la anonimizada durante `KIND_SWITCH_HOLD_MS` (hacia
  // Anonimizado no hay espera, ver `kindSwitchHold.ts`). `settledKind` es
  // el `kind` del último render sin espera pendiente: la espera está activa
  // mientras difiere de `kind`, y se calcula **en el mismo render** del cambio
  // (no en un efecto), así que ese primer render ya no pinta la imagen vieja.
  const [settledKind, setSettledKind] = useState<ViewerKind>(kind);
  const holdActive = settledKind !== kind;
  useEffect(() => {
    if (settledKind === kind) return;
    const timer = window.setTimeout(() => setSettledKind(kind), KIND_SWITCH_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [kind, settledKind]);
  // El otro lado solo se lee mientras dura la espera: fuera de ella no hace falta
  // re-renderizar el visor cada vez que llega una imagen de un lado que no se mira.
  // Y solo mirando Original: mirando Anonimizado nunca se pinta la imagen original.
  const otherPreviewByPage = useViewerStore((state) =>
    holdActive && kind === "original" ? state.previewByPage[otherKind] : NO_PREVIEWS,
  );
  const interactionGeometryByPage = useViewerStore((state) => state.interactionGeometryByPage);
  const interactionEpoch = useViewerStore((state) => state.interactionEpoch);
  const failedPages = useViewerStore((state) => state.failedPages);

  // ADR-190 §4: las páginas marcadas `unreadableInk` reservan una franja de
  // aviso arriba de su imagen, así que las filas del visor dejan de medir lo
  // mismo (`pageSlots.ts`). Solo depende de la marca — no de las entidades —,
  // que cambia con un `reanalyze` de OCR o un documento nuevo.
  const unreadablePages = useUnreadableInkStore((state) => state.pages);

  // Alto y ancho de referencia (A4 vertical): la página sin resumen, y la
  // firma del zoom en `slots.baseHeight`.
  const pageHeight = computePageHeight(zoom);
  // ADR-247 §3: cada página con su proporción real y una sola escala
  // (`pageGeometry.ts`). La columna mide lo que la página más ancha.
  const pageSizes = useMemo(
    () =>
      Array.from({ length: Math.max(0, pageCount) }, (_, index) =>
        pageDisplaySize(overview?.pages[index], zoom),
      ),
    [overview, pageCount, zoom],
  );
  const pageWidth = columnWidth(pageSizes, computePageWidth(pageHeight));
  // El aviso del texto que no se ve va antes de su primera página (ADR-247 §3).
  const unseenStart = firstUnseenPageIndex(overview);
  const slots = useMemo(
    () =>
      computePageSlots({
        pageCount,
        // El paso incluye el separador de arriba de cada página (ADR-169 §9).
        baseHeight: pageStride(pageHeight),
        stripPages: unreadablePages,
        rowHeights: pageSizes.map(
          (size, index) =>
            pageStride(size.height) + (index === unseenStart ? UNSEEN_SEPARATOR_PX : 0),
        ),
      }),
    [pageCount, pageHeight, unreadablePages, pageSizes, unseenStart],
  );

  const mountRange = useMemo(
    () => computeMountRange(visibleRange, pageCount),
    [visibleRange.start, visibleRange.end, pageCount],
  );
  const mountedPageIndices = useMemo(() => rangeToPageIndices(mountRange), [mountRange]);

  const mountedPageIndicesRef = useRef(mountedPageIndices);
  mountedPageIndicesRef.current = mountedPageIndices;

  const schedulerRef = useRef<ReturnType<typeof createZoomRenderScheduler> | null>(null);
  if (schedulerRef.current === null) {
    schedulerRef.current = createZoomRenderScheduler();
  }

  // Fix del visor en blanco hasta que el usuario scrollea (`readyRenderTrigger.ts`):
  // el pipeline puede llegar a `Ready` después de que este componente ya
  // montó (y ya intentó, en vano, su primer `RENDER_REQUESTED` — ver el
  // efecto de abajo) sin que cambie `mountRange` de nuevo. Se re-pide el
  // render de las páginas montadas la primera vez que se observa `Ready` para
  // este `documentId`, una sola vez (la ref evita pedidos redundantes en
  // renders posteriores o tras un `reanalyze` que vuelve a `Ready`).
  const triggeredReadyRenderForRef = useRef<string | null>(null);
  useEffect(() => {
    const indices = mountedPageIndicesRef.current;
    if (
      !shouldTriggerReadyRender({
        documentId,
        stage: pipelineStage,
        mountedPageIndicesCount: indices.length,
        triggeredForDocumentId: triggeredReadyRenderForRef.current,
      })
    ) {
      return;
    }
    triggeredReadyRenderForRef.current = documentId;
    actions.requestRender(indices, kind, "preview", computeZoomRenderScale(zoom));
  }, [documentId, pipelineStage, mountRange.start, mountRange.end]);

  // Reintento mientras las páginas montadas sigan sin imagen
  // (`previewRetry.ts`). El re-pedido único de arriba dejó de alcanzar con el
  // pase temprano de ADR-087 §6: el visor se monta con el pipeline todavía
  // escaneando, sus pedidos se descartan porque el documento de render no
  // cargó, y `Ready` puede estar a minutos. Es autolimitado — apenas llegan
  // las imágenes, `pagesMissingPreview` devuelve vacío y el intervalo se
  // limpia.
  const retryAttemptsRef = useRef(0);
  useEffect(() => {
    // Cada conjunto montado nuevo estrena su cuota de intentos: al scrollear a
    // páginas que nunca se pidieron, el techo del conjunto anterior no tiene
    // por qué penalizarlas.
    retryAttemptsRef.current = 0;
  }, [mountRange.start, mountRange.end, documentId, kind]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const missing = pagesMissingPreview({
        documentId,
        mountedPageIndices: mountedPageIndicesRef.current,
        previewByPage,
        failedPages,
        attempts: retryAttemptsRef.current,
      });
      if (missing.length === 0) {
        window.clearInterval(timer);
        return;
      }
      retryAttemptsRef.current += 1;
      actions.requestRender(missing, kind, "preview", computeZoomRenderScale(zoom));
    }, PREVIEW_RETRY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [documentId, kind, previewByPage, failedPages, mountRange.start, mountRange.end]);

  // Cambio de visibleRange (scroll) → render inmediato, con la escala vigente.
  useEffect(() => {
    if (mountedPageIndices.length === 0) return;
    actions.requestRender(mountedPageIndices, kind, "preview", computeZoomRenderScale(zoom));
    // Se dispara por cambios de rango montado, no de zoom (ese caso lo cubre
    // el efecto debounced de abajo) — `zoom` se lee fresco igual porque el
    // cuerpo del efecto se recrea en cada render; solo la re-ejecución está
    // acotada a los deps listados (no hay `eslint-plugin-react-hooks` en este
    // repo que lo exija).
  }, [mountRange.start, mountRange.end]);

  // Cambio de zoom → re-render real debounced (ADR-037 §5, y los dos lados desde
  // ADR-213 §1). Se salta el
  // primer render (valor inicial, no un cambio de usuario): el efecto de
  // arriba ya cubre el render inicial del rango montado.
  const skippedInitialZoomRef = useRef(false);
  useEffect(() => {
    if (!skippedInitialZoomRef.current) {
      skippedInitialZoomRef.current = true;
      return;
    }
    const scheduler = schedulerRef.current;
    if (!scheduler) return;
    scheduler.schedule(() => {
      const indices = mountedPageIndicesRef.current;
      if (indices.length === 0) return;
      // ADR-213 §1: los dos lados, primero el que se mira. `kind` se lee fresco
      // del store (no del cierre): el usuario pudo conmutar dentro del debounce.
      const targets = kindsToRenderOnZoom({
        viewing: useViewerStore.getState().mode,
        anonymizedAvailable: isAnonymizedAvailable(usePipelineStore.getState().stage),
      });
      for (const target of targets) {
        actions.requestRender(indices, target, "preview", computeZoomRenderScale(zoom));
      }
    });
    return () => scheduler.cancel();
  }, [zoom]);

  // Cambio de vista (`kind`) → cuarto emisor (`kindChangeRender.ts`): pide el
  // rango montado del NUEVO `kind` a la escala del zoom vigente, de inmediato y
  // sin debounce. La imagen cacheada de ese lado se sigue pintando al instante
  // (`previewByPage[kind]`); sin este pedido quedaba estirada, a la escala
  // anterior, hasta el próximo zoom o scroll — el reintento solo pide las
  // páginas SIN imagen. La ref guarda el `kind` del render anterior: en el
  // montaje inicial es `null` (ese caso lo cubren los otros emisores).
  const previousKindRef = useRef<ViewerKind | null>(null);
  useEffect(() => {
    const previousKind = previousKindRef.current;
    previousKindRef.current = kind;
    const indices = mountedPageIndicesRef.current;
    if (
      !shouldRenderOnKindChange({
        previousKind,
        kind,
        mountedPageIndicesCount: indices.length,
      })
    ) {
      return;
    }
    actions.requestRender(indices, kind, "preview", computeZoomRenderScale(zoom));
  }, [kind]);

  function handleVisibleRangeChange(range: VisibleRange): void {
    useViewerStore.getState().setVisibleRange(range.start, range.end);
  }

  // Página actual derivada por geometría de scroll (ADR-054 §5, sigue
  // vigente), reportada por `PageVirtualizer` — no por el mínimo del
  // `IntersectionObserver`.
  function handleCurrentPageIndexChange(pageIndex: number): void {
    useViewerStore.getState().setPage(pageIndex);
  }

  // La selección vive acá —y no en cada página— para que haya una sola en
  // todo el documento y sobreviva a que su página salga del rango montado.
  // En Anonimizado queda ligada a la revisión de geometría de esa página.
  const [selection, setSelection] = useState<PageSelection | null>(null);
  const clearSelection = useCallback(() => setSelection(null), []);
  useEffect(() => {
    if (
      selection !== null &&
      selection.interactionRevision !== null &&
      actions.getPreviewInteractionRevision(selection.pageIndex) !== selection.interactionRevision
    ) {
      clearSelection();
    }
  }, [interactionEpoch, selection, clearSelection]);
  useEffect(() => {
    setSelection(null);
  }, [kind, documentId]);

  // ADR-169 §9: pellizco del trackpad y `Ctrl + rueda`. React registra
  // `onWheel` como pasivo, así que `preventDefault()` no frenaría el zoom de
  // la ventana entera: va por `addEventListener` con `{ passive: false }`.
  const viewportRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    function handleWheel(event: WheelEvent): void {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const state = useViewerStore.getState();
      state.setZoom(zoomFromWheel(state.zoom, event.deltaY));
    }
    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => node.removeEventListener("wheel", handleWheel);
  }, []);

  // ADR-190 §4: "Ir a la página" de la confirmación de `ExportDialog` pide un
  // salto sin pasar por la lupa — `ExportDialog` no es descendiente de este
  // componente (vive bajo `Toolbar`, no bajo `RightPanel`), así que el pedido
  // viaja por `viewer.store.pageJumpRequest` en vez de una prop. Los dos
  // nonces (el de la lupa y el del store) son contadores independientes: se
  // fusionan localmente en `mergedScrollRequest`, con nonce propio, así que
  // "cuál llegó después" siempre está bien definido sin comparar dominios
  // distintos entre sí.
  const pageJumpRequest = useViewerStore((state) => state.pageJumpRequest);
  const [mergedScrollRequest, setMergedScrollRequest] = useState<{
    pageIndex: number;
    nonce: number;
  } | null>(null);
  const scrollMergerRef = useRef(createScrollRequestMerger());

  useEffect(() => {
    if (activeMatch === null) return;
    setMergedScrollRequest(scrollMergerRef.current.next(activeMatch.pageIndex));
    // `scrollNonce` fuerza el salto aunque dos resultados de la lupa caigan en
    // la misma página — sin él en las deps, un segundo click sobre el mismo
    // resultado no dispararía este efecto.
  }, [activeMatch, scrollNonce]);

  // El pedido se **consume**: el store lo suelta apenas este efecto lo toma, así
  // que un `PdfViewer` que se desmonta y vuelve a montarse con un pedido viejo
  // todavía en el store no repite el salto. `consumePageJump` devuelve `null`
  // si otro efecto ya lo tomó (p. ej. la segunda pasada de StrictMode).
  useEffect(() => {
    if (pageJumpRequest === null) return;
    const request = useViewerStore.getState().consumePageJump();
    if (request === null) return;
    setMergedScrollRequest(scrollMergerRef.current.next(request.pageIndex));
  }, [pageJumpRequest]);

  const scrollRequest = mergedScrollRequest;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div ref={viewportRef} className="flex-1 overflow-hidden" aria-label={KIND_LABEL[kind]}>
        <PageVirtualizer
          pageCount={pageCount}
          visibleRange={visibleRange}
          // Geometría de filas: paso base (página + separador, ADR-169 §9) más
          // la franja de aviso en las páginas `unreadableInk` (ADR-190 §4).
          slots={slots}
          pageWidth={pageWidth}
          onVisibleRangeChange={handleVisibleRangeChange}
          onCurrentPageIndexChange={handleCurrentPageIndexChange}
          scrollRequest={scrollRequest}
          renderItem={(pageIndex) => {
            // `exactOptionalPropertyTypes`: no se puede pasar `blobUrl` en
            // `undefined` explícito a un `blobUrl?: string`.
            // ADR-213 §3/§4: la imagen vigente del lado que se mira, o —durante
            // la espera— la del lado anterior hasta que llegue.
            const choice = selectPageImage({
              viewing: kind,
              own: {
                blobUrl: previewByPage.get(pageIndex),
                scale: previewScaleByPage.get(pageIndex),
              },
              other: { blobUrl: otherPreviewByPage.get(pageIndex) },
              expectedScale: computeZoomRenderScale(zoom),
              holdActive,
              failed: failedPages.has(pageIndex),
            });
            const blobUrl = choice.blobUrl;
            // ADR-213 §5/§6: la imagen que se ve es del otro lado, así que la
            // capa de selección y el resaltado de la lupa no aplican.
            const holding = choice.fromOtherKind;
            const candidateGeometry = interactionGeometryByPage.get(pageIndex);
            const interactionGeometry =
              kind === "anonymized" &&
              candidateGeometry?.revision === actions.getPreviewInteractionRevision(pageIndex)
                ? candidateGeometry
                : undefined;
            const activeMatchBboxes =
              holding || activeMatch?.pageIndex !== pageIndex
                ? []
                : kind === "anonymized"
                  ? interactionGeometry === undefined
                    ? []
                    : projectMatchBoxes(
                        actions.getPageWords(pageIndex),
                        activeMatch,
                        interactionGeometry,
                      )
                  : [activeMatch.bbox];
            const size = pageSizes[pageIndex] ?? { width: pageWidth, height: pageHeight };
            const pageLabel = describePage(pageIndex, overview, pageCount, sourceFormat);
            return (
              <div className="flex shrink-0 flex-col items-center" style={{ width: pageWidth }}>
                {pageIndex === unseenStart ? (
                  <UnseenTextSeparator width={Math.min(680, Math.max(pageWidth, 520))} />
                ) : null}
                <PageSeparator label={pageLabel} />
                {/*
                  ADR-190 §4: franja fija justo arriba de la imagen, fuera de
                  ella, en toda página `unreadableInk` (su alto ya está en
                  `slots`). El texto aparece y desaparece dentro de la franja.
                */}
                {unreadablePages.has(pageIndex) ? (
                  <UnreadablePageStrip pageIndex={pageIndex} width={size.width} />
                ) : null}
                {/*
                  Ancho/alto explícitos y `shrink-0`: `WordSelectionOverlay` y
                  `wordSelectionRect.ts` asumen que la página mide exactamente
                  `pageWidth × pageHeight` — con `w-full` heredaba el ancho del
                  panel y la selección traducía coordenadas con otra escala
                  (Hito 10.7, ADR-061).
                */}
                <div
                  className={`relative shrink-0 bg-bg-tertiary ${
                    pageLabel.unseen
                      ? "outline-dashed outline-2 outline-offset-[6px] outline-accent/40"
                      : ""
                  }`}
                  style={{ width: size.width, height: size.height }}
                >
                  <PageCanvas
                    pageIndex={pageIndex}
                    kind={kind}
                    imageKind={holding ? otherKind : kind}
                    {...(blobUrl !== undefined ? { blobUrl } : {})}
                    width={size.width}
                    height={size.height}
                    failed={failedPages.has(pageIndex)}
                  />
                  <WordSelectionOverlay
                    pageIndex={pageIndex}
                    displayWidth={size.width}
                    displayHeight={size.height}
                    activeMatchBboxes={activeMatchBboxes}
                    kind={kind}
                    inert={holding}
                    {...(interactionGeometry !== undefined ? { interactionGeometry } : {})}
                    selection={!holding && selection?.pageIndex === pageIndex ? selection : null}
                    onSelect={setSelection}
                    onClearSelection={clearSelection}
                  />
                </div>
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}

/**
 * ADR-169 §9: el paso de una página a otra se nota — un espacio con una línea
 * punteada y *"Página N de M"* centrada. Va arriba de cada página.
 *
 * 1.2 (ADR-247 §3): la etiqueta nombra la forma de la página, y suma la marca
 * «No va en el PDF» en el texto que no se ve y «Leída con el texto del
 * escáner» en esas páginas (`pageLabels.ts`).
 */
function PageSeparator({ label }: { readonly label: PageLabel }) {
  const marks = [
    ...(label.unseen ? ["No va en el PDF"] : []),
    ...(label.scannerText ? ["Leída con el texto del escáner"] : []),
  ];
  return (
    <div
      role="separator"
      aria-label={[label.text, ...marks].join(" · ")}
      className="flex w-full shrink-0 items-center gap-3 text-sm font-semibold text-text-secondary"
      style={{ height: PAGE_SEPARATOR_PX }}
    >
      <i aria-hidden className="h-0 flex-1 border-t-2 border-dashed border-border" />
      <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-border bg-bg-primary py-0.5 pl-2.5 pr-1">
        <span className="pr-1.5">{label.text}</span>
        {label.unseen ? (
          <span className="rounded-full border border-border bg-bg-secondary px-2 py-px text-xs font-semibold text-text-primary">
            No va en el PDF
          </span>
        ) : null}
        {label.scannerText ? (
          <span className="rounded-full bg-warning/15 px-2 py-px text-xs font-semibold text-warning-strong">
            Leída con el texto del escáner
          </span>
        ) : null}
      </span>
      <i aria-hidden className="h-0 flex-1 border-t-2 border-dashed border-border" />
    </div>
  );
}
