/**
 * `queueSummary.ts` — el botón de la cola y las secciones de la lista
 * «Documentos» (ADR-256 §3). Módulo puro.
 */

import type { TabIcon, TabKind, TabTone } from "./tabStatus.js";

export interface QueueSummary {
  readonly text: string;
  /** El de una ventana angosta, donde el botón mide la mitad. */
  readonly shortText: string;
  readonly icon: TabIcon | "list";
  readonly tone: TabTone;
}

export function summarizeQueue(kinds: ReadonlyArray<TabKind>, paused: boolean): QueueSummary {
  const total = kinds.length;
  const finished = kinds.filter((kind) => kind === "ready" || kind === "failed").length;
  const left = total - finished;
  if (kinds.includes("password")) {
    return {
      text: "Falta una contraseña",
      shortText: "Contraseña",
      icon: "lock",
      tone: "warning",
    };
  }
  if (left === 0) {
    const text = `${total} documentos`;
    return { text, shortText: String(total), icon: "list", tone: "neutral" };
  }
  if (paused) {
    return {
      text: `En pausa, ${left === 1 ? "falta 1" : `faltan ${left}`}`,
      shortText: "En pausa",
      icon: "paused",
      tone: "neutral",
    };
  }
  const position = `${finished + 1} de ${total}`;
  return { text: `Analizando ${position}`, shortText: position, icon: "clock", tone: "accent" };
}

export interface QueueSection<T> {
  readonly title: string;
  readonly items: ReadonlyArray<T>;
  /** Se reordena. */
  readonly sortable: boolean;
}

/** Las secciones con algo adentro, en el orden en que piden atención. */
export function queueSections<T>(
  items: ReadonlyArray<{ readonly item: T; readonly kind: TabKind }>,
  paused: boolean,
): ReadonlyArray<QueueSection<T>> {
  const of = (...kinds: TabKind[]): ReadonlyArray<T> =>
    items.filter(({ kind }) => kinds.includes(kind)).map(({ item }) => item);
  return [
    { title: "Para resolver", items: of("password", "failed"), sortable: false },
    { title: paused ? "En pausa" : "Analizando", items: of("analysing"), sortable: false },
    { title: "En espera", items: of("waiting"), sortable: true },
    { title: "Terminados", items: of("ready"), sortable: false },
  ].filter((section) => section.items.length > 0);
}
