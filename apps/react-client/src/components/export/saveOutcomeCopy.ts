/** Qué dice la tarjeta de una copia terminada según cómo fue el guardado (ADR-281 §5). */

import type { SaveOutcome } from "../../store/pipeline.store.js";

export interface SaveOutcomeCopy {
  readonly tone: "ready" | "warning" | "success";
  readonly title: string;
  /** `null` ⇒ el nombre y el peso del archivo. */
  readonly detail: string | null;
}

export function saveOutcomeCopy(outcome: SaveOutcome | null): SaveOutcomeCopy {
  switch (outcome?.status) {
    case undefined:
      return { tone: "ready", title: "La copia está lista", detail: null };
    case "saved":
      return {
        tone: "success",
        title: `Se guardó ${outcome.name}`,
        detail: "En la carpeta que elegiste",
      };
    case "cancelled":
      return {
        tone: "warning",
        title: "El archivo no se guardó",
        detail: "Cerraste la ventana de guardar. La copia sigue lista.",
      };
    case "failed":
      return {
        tone: "warning",
        title: "El archivo no se guardó",
        detail: "No se pudo escribir en esa carpeta. La copia sigue lista: probá en otra.",
      };
  }
}
