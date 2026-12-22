/**
 * `closeRequest.ts` — qué hace la × de un documento (ADR-256 §6): se confirma
 * solo si hay algo que perder. Módulo puro.
 */

import type { TabKind } from "./tabStatus.js";

export interface CloseConfirmation {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
}

export interface CloseRequestInput {
  readonly kind: TabKind;
  readonly name: string;
  readonly exported: boolean;
  /** Es el único documento. */
  readonly alone: boolean;
  /** Ya se estaba revisando: puede tener ediciones. */
  readonly reviewed: boolean;
}

/** `null` ⇒ se quita sin preguntar. */
export function closeConfirmation(input: CloseRequestInput): CloseConfirmation | null {
  const { kind, name, exported, alone, reviewed } = input;
  if (kind === "analysing") {
    return {
      title: `Cancelar el análisis de ${name}`,
      message: reviewed
        ? "Los cambios que hiciste se pierden."
        : alone
          ? "Volvés a la pantalla de inicio."
          : "Los otros documentos siguen como están.",
      confirmLabel: "Cancelar análisis",
      cancelLabel: "Seguir analizando",
    };
  }
  if (kind !== "ready" && !(kind === "failed" && reviewed)) return null;
  return {
    title: `Cerrar ${name}`,
    message: exported
      ? "Ya lo exportaste. Se pierden los cambios que hiciste en Anonly."
      : "Todavía no lo exportaste. Se pierden los cambios que hiciste.",
    confirmLabel: "Cerrar documento",
    cancelLabel: "Seguir editando",
  };
}

/** Lo que dice la × según lo que hace. */
export function closeLabel(kind: TabKind): string {
  if (kind === "ready") return "Cerrar documento";
  return kind === "analysing" ? "Cancelar el análisis de" : "Quitar";
}
