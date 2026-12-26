/**
 * `pipeline.store.ts` — estado del pipeline (stage, progreso, errores) (Zustand).
 *
 * Fuente de verdad: docs/ui/React_Client.md §3.4.
 *
 * Placeholder de Hito 10 PR1 (scaffold): store puramente local, arranca en
 * `PipelineStage.Idle` y permanece ahí — sin conexión al bus todavía (eso es
 * `bus-bridge.ts`, PR5 `core-adapter`).
 */

import {
  PipelineStage,
  type ExportOptions,
  type SerializedEngineError,
} from "@anonly/anonymization-core";

import type { FailedJobs } from "../components/toolbar/incompleteAnalysisNotice.js";
import type { SkippedFormat } from "../components/toolbar/skippedFormatsText.js";

import { createTabStore } from "./documentTabs.js";

export interface SaveOutcome {
  /** `cancelled`: se cerró la ventana de guardar. `failed`: no se pudo escribir. */
  readonly status: "saved" | "cancelled" | "failed";
  readonly name: string;
}

export interface PipelineSlice {
  readonly stage: PipelineStage;
  readonly progress: number;
  readonly current: number;
  readonly total: number;
  readonly groupCount: number;
  readonly conflictCount: number;
  readonly modelLoading: { modelId: string; progress: number } | null;
  /**
   * `pageIndex` del último `OCR_PAGE_FINISHED` (ADR-152 §3): la pantalla de
   * escaneo lo usa para mostrar "página X de Y" durante `OCRing`, numerado
   * sobre `document.store.pageCount` y no sobre el tamaño del trabajo de OCR
   * (`current`/`total` de esta misma store). `null` hasta que termine la
   * primera página.
   */
  readonly lastOcrPageIndex: number | null;
  readonly exportProgress: { current: number; total: number } | null;
  readonly exportResult: { blobUrl: string; sizeBytes: number } | null;
  /** Con qué se pidió `exportResult`: de acá salen su nombre y su formato al reabrirlo. */
  readonly exportOptions: ExportOptions | null;
  readonly currentVersion: number;
  readonly exportedVersion: number | null;
  readonly exportingVersion: number | null;
  /** La versión cuyo archivo se guardó (ADR-281 §5). De acá sale «Exportado». */
  readonly savedVersion: number | null;
  /** Cómo terminó el último intento de guardar `exportResult`. */
  readonly saveOutcome: SaveOutcome | null;
  readonly error: SerializedEngineError | null;
  /**
   * Jobs que fallaron sin tumbar el pipeline, por tipo. Un worker caído
   * rechaza su job pero el pipeline sigue y llega a `Ready`, así que sin esto
   * la UI no tiene forma de distinguir "terminó" de "terminó a medias" —ver
   * `components/toolbar/degradationNotice.ts` para el caso real que lo
   * motivó—. Vacío es el caso sano.
   */
  readonly failedJobs: FailedJobs;
  /**
   * De `REGEX_FINISHED.skippedFormats` (ADR-220 §6, ADR-229 §7): los formatos
   * del usuario que no se aplicaron en alguna página, con sus páginas. `[]` es
   * el caso sano. Lo escribe el bridge (un `reanalyze` lo reemplaza) y lo vacía
   * cada `DOCUMENT_IMPORTED` y `reset()`. No participa de `exportBlockReason`:
   * no bloquea la exportación.
   */
  readonly skippedFormats: ReadonlyArray<SkippedFormat>;
  /**
   * ADR-168 §4: la última etapa observada antes de `Failed`, o `null` si el
   * pipeline no falló. `Importing`/`Extracting` = fallo de importación: la UI
   * cierra el documento y vuelve a `LoadScreen` con el error en la `DropZone`
   * (`components/screens/importFailure.ts`). La registra el bridge al recibir
   * `PIPELINE_FAILED`, con el `stage` que este store tenía en ese momento.
   */
  readonly failedAtStage: PipelineStage | null;
  /**
   * ADR-168 §5: las etapas que el pipeline atravesó en el documento vigente.
   * Alimenta `ScanSteps` (`scanStepFlow.ts`): sin esto no hay forma de saber si
   * el paso "Leer" se salteó porque el PDF ya tenía texto. Se vacía en cada
   * `DOCUMENT_IMPORTED`.
   */
  readonly visitedStages: ReadonlySet<PipelineStage>;
  /**
   * Hay un `reanalyze` en curso: lo enciende `actions.reanalyze` y lo apaga en
   * un `finally`. Con él, `PIPELINE_CANCELLED` deja `Ready` y no `Cancelled`
   * (`React_Client.md` §2.2 regla 2, Orchestrator §13.22).
   */
  readonly reanalyzeInFlight: boolean;
  setState(patch: Partial<PipelineSlice>): void;
  reset(): void;
}

type PipelineData = Omit<PipelineSlice, "setState" | "reset">;

const initialState: PipelineData = {
  stage: PipelineStage.Idle,
  progress: 0,
  current: 0,
  total: 0,
  groupCount: 0,
  conflictCount: 0,
  modelLoading: null,
  lastOcrPageIndex: null,
  exportProgress: null,
  exportResult: null,
  exportOptions: null,
  currentVersion: 0,
  exportedVersion: null,
  exportingVersion: null,
  savedVersion: null,
  saveOutcome: null,
  error: null,
  failedJobs: {},
  skippedFormats: [],
  failedAtStage: null,
  visitedStages: new Set(),
  reanalyzeInFlight: false,
};

export const usePipelineStore = createTabStore<PipelineSlice>((set) => ({
  ...initialState,
  setState(patch) {
    set(patch);
  },
  reset() {
    set(initialState);
  },
}));
