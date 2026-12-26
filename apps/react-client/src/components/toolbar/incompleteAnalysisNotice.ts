/**
 * `incompleteAnalysisNotice.ts` — el aviso de "terminó, pero incompleto".
 *
 * **Por qué existe.** Cuando un worker de un motor se cae, el pool rechaza
 * ese job pero el pipeline sigue: `NER_FINISHED` se emite igual, con
 * `occurrenceCount: 0`, y detrás va `PIPELINE_READY`. Nada de eso es un
 * `PIPELINE_FAILED`, así que `pipelineErrorPresentation.ts` no aplica y la
 * toolbar dice **"Listo"** sobre un documento en el que no se detectó nada.
 *
 * Medido el 2026-08-28 sobre una pericia real: los 11 jobs de `ner-page`
 * fallaron con `WORKER_CRASHED` en 10 ms cada uno, y la app mostró "Listo,
 * Exportar" con un único grupo —una patente que encontró Regex— sin un solo
 * cartel. En una herramienta de privacidad ese es el peor modo de falla que
 * existe: **silencioso y con cara de éxito**. El usuario exporta creyendo que
 * anonimizó, y publica los nombres.
 *
 * `OCR_PAGE_FAILED` entra en el mismo aviso: hasta este cambio no estaba
 * suscrito a ningún store (gap conocido y anotado desde el PR5 del Hito 10),
 * así que un escaneo cuyo OCR falla entero llegaba igual a "Listo" sin texto.
 *
 * Desde ADR-279 qué quedó sin analizar sale del resumen del documento, por
 * página, y no de contar jobs caídos: así dice dónde y se va al resolverse.
 *
 * Módulo puro, sin React: los tests de `apps/react-client` corren en Node sin
 * jsdom (mismo criterio que `pipelineStageLabel.ts` y `layoutMode.ts`).
 */

import { PipelineStage, type WorkerJobType } from "@anonly/anonymization-core";

import {
  describePages,
  hasIncompletePages,
  type IncompletePages,
} from "../viewer/incompletePages.js";

/** Cuántos jobs fallaron, por tipo. Ausente = ninguno falló. */
export type FailedJobs = Readonly<Partial<Record<WorkerJobType, number>>>;

export interface IncompleteAnalysisNotice {
  readonly message: string;
  /**
   * `true` si lo que falló pudo **dejar datos sensibles sin detectar**. Separa
   * "la vista previa salió fea" de "puede haber nombres sin tapar", que para
   * esta herramienta no son el mismo problema ni merecen el mismo tono.
   */
  readonly affectsDetection: boolean;
}

/**
 * Solo en stages terminales: mientras el pipeline corre, un job caído todavía
 * puede recuperarse por reintento (`WorkerCrashedError` es `retryable`,
 * ADR-077), y avisar de algo que se va a arreglar solo es ruido.
 */
const TERMINAL_STAGES: ReadonlySet<PipelineStage> = new Set([
  PipelineStage.Ready,
  PipelineStage.Done,
]);

/** `null` si no hay nada que avisar. */
export function getIncompleteAnalysisNotice(
  stage: PipelineStage,
  failedJobs: FailedJobs,
  pages: IncompletePages,
): IncompleteAnalysisNotice | null {
  if (!TERMINAL_STAGES.has(stage)) return null;

  if (hasIncompletePages(pages)) {
    // Dice qué pasó, dónde y qué significa; la salida es «Volver a analizar».
    const facts = [
      ...(pages.unread.length > 0
        ? [
            `No se ${pages.unread.length === 1 ? "pudo" : "pudieron"} leer ${describePages(pages.unread)}.`,
          ]
        : []),
      ...(pages.namesNotSearched.length > 0
        ? [`No se buscaron nombres en ${describePages(pages.namesNotSearched)}.`]
        : []),
    ];
    return {
      message: `${facts.join(" ")} Puede haber datos sin ocultar.`,
      affectsDetection: true,
    };
  }

  // Molesta, pero no esconde datos.
  if ((failedJobs["render-page"] ?? 0) > 0) {
    return {
      message:
        "No se pudo generar la vista previa de algunas páginas. La detección no se vio afectada.",
      affectsDetection: false,
    };
  }

  return null;
}
