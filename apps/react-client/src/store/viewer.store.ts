/**
 * `viewer.store.ts` — estado del visor (página actual, zoom, previews)
 * (Zustand).
 *
 * Fuente de verdad: docs/ui/React_Client.md §3.5.
 *
 * ADR-087 §2: hay **un solo visor** con un toggle `Original | Anonimizado`,
 * así que `currentPageIndex` y `visibleRange` vuelven a ser escalares. El
 * reparto por `ViewerKind` que introdujo ADR-054 §1 existía porque los dos
 * paneles del lado a lado scrolleaban independiente; sin lado a lado no hay
 * dos rangos que llevar. Se retira con ellos toda la sincronización de scroll
 * (ADR-054 §3): `scrollSyncController.ts` y `settings.scrollSyncEnabled`.
 *
 * **`previewByPage` sigue siendo por `kind`**, y ahí no cambia nada: las dos
 * vistas tienen imágenes distintas para la misma página, y conmutar el toggle
 * tiene que poder pintar la que ya está cacheada sin esperar un render nuevo.
 *
 * `mode` es la posición del toggle, y es lo que determina el `kind` de
 * `RENDER_REQUESTED` (ADR-056 sigue vigente: se renderiza un solo lado, el que
 * se está mirando). `"anonymized"` es inalcanzable mientras el pipeline no
 * llegue a `Ready` — ese gate lo aplica `ViewerModeToggle`, no el store: acá
 * no vive el `stage`.
 */

import type { PreviewInteractionGeometry } from "@anonly/anonymization-core";

import { PREVIEW_SCALE_DEFAULT } from "../components/viewer/zoomRenderScale.js";

import { createTabStore } from "./documentTabs.js";

/** `"original" | "anonymized"` — qué muestra el visor (ADR-087 §2). */
export type ViewerKind = "original" | "anonymized";

export interface VisibleRange {
  readonly start: number;
  readonly end: number;
}

export interface ViewerSlice {
  readonly currentPageIndex: number;
  readonly visibleRange: VisibleRange;
  readonly zoom: number; // 0.5..3
  /** Posición del toggle Original/Anonimizado (ADR-087 §2). */
  readonly mode: ViewerKind;
  readonly suspended: boolean;
  readonly previewByPage: Readonly<Record<ViewerKind, ReadonlyMap<number, string>>>;
  /**
   * ADR-213 §2: la última escala pedida en un `RENDER_REQUESTED` de preview, por
   * `kind` (la anota `actions.requestRender`). Antes del primer pedido de un
   * lado vale la escala por defecto del motor, que es la que ese lado tiene
   * hasta entonces (ADR-189 §1: «o `previewScale` si no hay vigente»).
   */
  readonly requestedPreviewScale: Readonly<Record<ViewerKind, number>>;
  /**
   * ADR-213 §2: la escala a la que llegó cada imagen de `previewByPage`, por
   * `kind` y página: `requestedPreviewScale[kind]` en el momento del
   * `PREVIEW_UPDATED`. El evento no la trae (ADR-189 descartó agregarla), pero
   * el cliente es el único emisor con escala y el motor nunca entrega una imagen
   * a una escala que no sea la vigente de su lado (ADR-189 §2).
   */
  readonly previewScaleByPage: Readonly<Record<ViewerKind, ReadonlyMap<number, number>>>;
  /** Geometry paired atomically with each anonymized preview URL. */
  readonly interactionGeometryByPage: ReadonlyMap<number, PreviewInteractionGeometry>;
  readonly interactionEpoch: number;
  /**
   * Páginas cuyo render **falló** (`PREVIEW_PAGE_FAILED`).
   *
   * Existe porque sin esto un fallo permanente y una página que todavía no
   * renderizó son **el mismo estado**: sin entrada en `previewByPage`, y por
   * lo tanto el mismo rectángulo gris. El bridge tenía escrito que
   * `PREVIEW_PAGE_FAILED` "no necesita wiring propio" justamente por eso — y
   * era cierto para el dibujo, pero dejaba a la UI sin poder distinguir
   * "esperá" de "esto no va a llegar" (`Post_Hito10.8_Pendientes.md` §21).
   *
   * **Sin `kind`, y no por decisión de acá**: `PreviewPageFailed`
   * (`Contracts.md` §8) trae `documentId`, `pageIndex` y `error`, pero **no**
   * de qué panel era el render que falló. Atribuirlo a uno sería inventar un
   * dato; marcar la página entera es lo único que el payload sostiene. La
   * consecuencia real es acotada —un fallo del anonimizado marca también el
   * original— y el desvío correcto sería agregar `kind` al evento, que es
   * cambio de contrato y pide ADR.
   */
  readonly failedPages: ReadonlySet<number>;
  /**
   * ADR-084 §1: la consulta del `DocumentSearchBox`. Sube al store —en vez de
   * quedar en el `useState` del propio buscador— para que "Ver ocurrencias"
   * del panel de entidades pueda escribirla desde el otro extremo del árbol.
   *
   * El resto del estado del buscador (matches, `activeIndex`, el tipo del
   * "Agregar como…") sigue siendo local: es trabajo interno suyo.
   */
  readonly searchQuery: string;
  /**
   * ADR-190 §4: pedido de "ir a esta página" que no nace del buscador
   * (`activeMatch`/`scrollNonce` de `PdfViewer`, ADR-169 §7) — hoy solo lo usa
   * la fila "Ir a la página" de la confirmación de `ExportDialog`, que vive
   * fuera del árbol del visor y no tiene cómo pasarle una prop. `nonce` fuerza
   * el salto aunque se pida la misma página dos veces seguidas, mismo
   * mecanismo que `scrollRequest` en `PageVirtualizer`.
   *
   * **Se consume una sola vez** (`consumePageJump`): el visor lo toma y lo
   * deja en `null`. Sin eso, un `PdfViewer` que se desmonta y vuelve a
   * montarse con el pedido viejo todavía en el store repetiría el salto y
   * arrancaría el scroll de un documento donde el usuario ya estaba en otro
   * lado.
   */
  readonly pageJumpRequest: { readonly pageIndex: number; readonly nonce: number } | null;
  setPage(index: number): void;
  setSearchQuery(query: string): void;
  setZoom(z: number): void;
  setMode(mode: ViewerKind): void;
  /** Anota la escala de un pedido de preview de `kind` (ADR-213 §2). */
  setRequestedPreviewScale(kind: ViewerKind, scale: number): void;
  setPreview(
    pageIndex: number,
    kind: ViewerKind,
    blobUrl: string,
    interactionGeometry?: PreviewInteractionGeometry,
  ): void;
  bumpInteractionEpoch(): void;
  clearInteractionGeometry(pageIndex: number): void;
  setPageFailed(pageIndex: number): void;
  setVisibleRange(start: number, end: number): void;
  requestPageJump(pageIndex: number): void;
  /**
   * Toma el pedido de salto pendiente y lo borra del store. Devuelve `null` si
   * no hay ninguno (o si otro consumidor ya lo tomó): quien lo recibe es el
   * único que debe saltar.
   */
  consumePageJump(): { readonly pageIndex: number; readonly nonce: number } | null;
  reset(): void;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

type ViewerData = Pick<
  ViewerSlice,
  | "currentPageIndex"
  | "zoom"
  | "mode"
  | "suspended"
  | "previewByPage"
  | "requestedPreviewScale"
  | "previewScaleByPage"
  | "interactionGeometryByPage"
  | "interactionEpoch"
  | "failedPages"
  | "visibleRange"
  | "searchQuery"
  | "pageJumpRequest"
>;

const initialState: ViewerData = {
  currentPageIndex: 0,
  zoom: 1,
  // `original` de arranque: es la única vista disponible hasta `Ready`
  // (UX-3b), así que cualquier otro default sería inalcanzable.
  mode: "original",
  suspended: false,
  previewByPage: { original: new Map(), anonymized: new Map() },
  requestedPreviewScale: { original: PREVIEW_SCALE_DEFAULT, anonymized: PREVIEW_SCALE_DEFAULT },
  previewScaleByPage: { original: new Map(), anonymized: new Map() },
  interactionGeometryByPage: new Map(),
  interactionEpoch: 0,
  failedPages: new Set(),
  searchQuery: "",
  visibleRange: { start: 0, end: 0 },
  pageJumpRequest: null,
};

let jumpNonce = 0;

export const useViewerStore = createTabStore<ViewerSlice>((set, get) => ({
  ...initialState,
  setSearchQuery(query) {
    set({ searchQuery: query });
  },
  setPage(index) {
    set({ currentPageIndex: index });
  },
  setZoom(z) {
    set({ zoom: clampZoom(z) });
  },
  setMode(mode) {
    set({ mode });
  },
  setRequestedPreviewScale(kind, scale) {
    set((state) =>
      state.requestedPreviewScale[kind] === scale
        ? {}
        : { requestedPreviewScale: { ...state.requestedPreviewScale, [kind]: scale } },
    );
  },
  setPreview(pageIndex, kind, blobUrl, interactionGeometry) {
    set((state) => {
      const next = new Map(state.previewByPage[kind]);
      next.set(pageIndex, blobUrl);
      // ADR-213 §2: la imagen y su escala entran en la misma actualización.
      const scales = new Map(state.previewScaleByPage[kind]);
      scales.set(pageIndex, state.requestedPreviewScale[kind]);
      const previewScaleByPage = { ...state.previewScaleByPage, [kind]: scales };
      const interactionGeometryByPage = new Map(state.interactionGeometryByPage);
      if (kind === "anonymized" && interactionGeometry !== undefined) {
        interactionGeometryByPage.set(pageIndex, interactionGeometry);
      } else if (kind === "anonymized") {
        interactionGeometryByPage.delete(pageIndex);
      }
      // Una página que ahora sí renderizó deja de estar fallada: un reintento
      // que prospera tiene que poder limpiar la marca, o el error quedaría
      // pegado sobre una imagen correcta.
      if (!state.failedPages.has(pageIndex)) {
        return {
          previewByPage: { ...state.previewByPage, [kind]: next },
          previewScaleByPage,
          interactionGeometryByPage,
        };
      }
      const failed = new Set(state.failedPages);
      failed.delete(pageIndex);
      return {
        previewByPage: { ...state.previewByPage, [kind]: next },
        previewScaleByPage,
        interactionGeometryByPage,
        failedPages: failed,
      };
    });
  },
  bumpInteractionEpoch() {
    set((state) => ({ interactionEpoch: state.interactionEpoch + 1 }));
  },
  clearInteractionGeometry(pageIndex) {
    set((state) => {
      if (!state.interactionGeometryByPage.has(pageIndex))
        return { interactionEpoch: state.interactionEpoch + 1 };
      const next = new Map(state.interactionGeometryByPage);
      next.delete(pageIndex);
      return { interactionGeometryByPage: next, interactionEpoch: state.interactionEpoch + 1 };
    });
  },
  setPageFailed(pageIndex) {
    set((state) => {
      if (state.failedPages.has(pageIndex)) return {};
      const next = new Set(state.failedPages);
      next.add(pageIndex);
      return { failedPages: next };
    });
  },
  setVisibleRange(start, end) {
    set({ visibleRange: { start, end } });
  },
  requestPageJump(pageIndex) {
    // Contador propio (no `pageJumpRequest.nonce + 1`): como el pedido se
    // consume y vuelve a `null`, derivarlo del anterior reiniciaría en 1.
    jumpNonce += 1;
    set({ pageJumpRequest: { pageIndex, nonce: jumpNonce } });
  },
  consumePageJump() {
    const request = get().pageJumpRequest;
    if (request === null) return null;
    set({ pageJumpRequest: null });
    return request;
  },
  reset() {
    set(initialState);
  },
}));
