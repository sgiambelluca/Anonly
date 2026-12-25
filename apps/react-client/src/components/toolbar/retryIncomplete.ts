/** «Volver a analizar»: reintenta solo las páginas que quedaron sin terminar (ADR-279 §2). */

import { actions } from "../../core-adapter/actions.js";
import { showToast } from "../common/toast.js";

export const RETRY_INCOMPLETE_LABEL = "Volver a analizar";

export function retryIncompleteAnalysis(): void {
  void actions.reanalyze({ retryIncomplete: true }).catch((error: unknown) => {
    console.error("No se pudo volver a analizar el documento.", error);
    showToast({
      title: "No se pudo volver a analizar",
      description: "Tu revisión sigue como estaba. Probá de nuevo.",
      tone: "error",
    });
  });
}
