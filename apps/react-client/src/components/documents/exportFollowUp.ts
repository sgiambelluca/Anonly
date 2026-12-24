/**
 * `exportFollowUp.ts` — qué sigue después de exportar un documento cuando hay
 * otros abiertos (ADR-256 §7). Módulo puro.
 */

import type { TabKind } from "./tabStatus.js";

export interface FollowUpDocument<T> {
  readonly item: T;
  readonly name: string;
  readonly kind: TabKind;
  readonly exported: boolean;
}

export interface ExportFollowUp<T> {
  readonly title: string;
  readonly description: string;
  /** El siguiente que falta exportar, o `null`. */
  readonly next: T | null;
}

/** `null` ⇒ no hay otros documentos: no hay nada que ofrecer. */
export function exportFollowUp<T>(
  documents: ReadonlyArray<FollowUpDocument<T>>,
  current: T,
): ExportFollowUp<T> | null {
  const at = documents.findIndex(({ item }) => item === current);
  const exported = documents[at];
  if (!exported || documents.length < 2) return null;
  // Desde el que está al lado, dando la vuelta: el orden de las pestañas.
  const others = [...documents.slice(at + 1), ...documents.slice(0, at)];
  const title = `Exportaste ${exported.name}`;
  const next = others.find(({ kind, exported: done }) => kind === "ready" && !done);
  if (next) return { title, description: `Sigue sin exportar ${next.name}.`, next: next.item };
  const pending = others.some(({ kind }) => kind !== "ready" && kind !== "failed");
  return {
    title,
    description: pending
      ? "Los que faltan todavía no terminaron de analizarse."
      : "No queda ninguno sin exportar.",
    next: null,
  };
}
