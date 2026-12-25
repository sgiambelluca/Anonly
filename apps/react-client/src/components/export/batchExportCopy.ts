/**
 * «Exportar varios» (ADR-281 §3, `Components.md` §13f): qué documentos se pueden
 * elegir, qué dice cada uno y cómo se cuenta el resultado. Módulo puro.
 */

import type { ExportOutput } from "@anonly/anonymization-core";

import type { TabKind } from "../documents/tabStatus.js";

export const BATCH_OUTPUTS: ReadonlyArray<{
  readonly value: ExportOutput;
  readonly label: string;
}> = [
  { value: "pdf-image", label: "PDF de imagen" },
  { value: "pdf-text", label: "PDF con texto" },
];

export interface BatchFacts {
  readonly kind: TabKind;
  /** Hay una exportación suya en marcha. */
  readonly exporting: boolean;
  readonly exported: boolean;
  /** Por qué no se puede exportar (`exportBlockReason`), o `null`. */
  readonly blockReason: string | null;
  readonly enabledGroups: number;
  readonly suggestions: number;
  /** Páginas que no se leyeron o donde no se buscaron nombres. */
  readonly incompletePages: number;
  /** Páginas ilegibles sin nada marcado: salen tapadas, como en `ExportDialog`. */
  readonly coveredPages: number;
  readonly skippedFormats: number;
}

export interface BatchRow {
  readonly selectable: boolean;
  /** Se resuelve entrando al documento. */
  readonly canResolve: boolean;
  /** Si arranca elegido. */
  readonly preselected: boolean;
  readonly tone: "neutral" | "warning";
  readonly text: string;
}

function count(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** `null` ⇒ no va en la lista: el análisis falló y no hay nada para exportar. */
export function batchRow(facts: BatchFacts): BatchRow | null {
  const blocked = { selectable: false, canResolve: false, preselected: false } as const;
  if (facts.kind === "failed") return null;
  if (facts.kind === "password")
    return { ...blocked, tone: "warning", text: "Falta la contraseña" };
  if (facts.kind !== "ready") return { ...blocked, tone: "neutral", text: "Todavía se analiza" };
  if (facts.exporting) return { ...blocked, tone: "neutral", text: "Se está exportando" };
  if (facts.blockReason !== null)
    return { ...blocked, canResolve: true, tone: "warning", text: facts.blockReason };

  const warnings: string[] = [];
  if (facts.enabledGroups === 0) warnings.push("No tiene nada para ocultar");
  if (facts.suggestions > 0)
    warnings.push(`${count(facts.suggestions, "sugerencia", "sugerencias")} sin revisar`);
  if (facts.incompletePages > 0)
    warnings.push(`${count(facts.incompletePages, "página", "páginas")} sin analizar`);
  if (facts.coveredPages > 0)
    warnings.push(
      facts.coveredPages === 1
        ? "1 página ilegible sale tapada"
        : `${facts.coveredPages} páginas ilegibles salen tapadas`,
    );
  if (facts.skippedFormats > 0)
    warnings.push(`${count(facts.skippedFormats, "formato", "formatos")} sin aplicar`);
  return {
    selectable: true,
    canResolve: false,
    // Uno ya exportado o sin nada para ocultar sale solo si se lo elige.
    preselected: !facts.exported && facts.enabledGroups > 0,
    tone: warnings.length > 0 ? "warning" : "neutral",
    text: warnings.join(" · ") || (facts.exported ? "Ya lo exportaste" : "Listo"),
  };
}

export interface BatchItemResult {
  readonly name: string;
  /** `skipped`: se canceló antes de guardarlo. */
  readonly status: "saved" | "export-failed" | "save-failed" | "skipped";
}

export const BATCH_FAILURE_TEXT: Readonly<Record<BatchItemResult["status"], string | null>> = {
  saved: null,
  "export-failed": "No se pudo exportar",
  "save-failed": "No se pudo guardar en esa carpeta",
  skipped: "No se exportó",
};

/** El título y el detalle del final. */
export function batchResultCopy(
  results: ReadonlyArray<BatchItemResult>,
  folder: string | null,
): { readonly tone: "success" | "warning"; readonly title: string; readonly detail: string } {
  const saved = results.filter((item) => item.status === "saved").length;
  const missing = results.length - saved;
  const where = folder === null ? "En tus descargas" : `En la carpeta «${folder}»`;
  if (saved === 0) {
    return {
      tone: "warning",
      title: "No se guardó ningún documento",
      detail: "Tu revisión sigue como estaba.",
    };
  }
  return {
    tone: missing === 0 ? "success" : "warning",
    title: saved === 1 ? "Se guardó 1 documento" : `Se guardaron ${saved} documentos`,
    detail: missing === 0 ? where : `${where}. ${missing === 1 ? "Falta 1" : `Faltan ${missing}`}.`,
  };
}

/** El avance de todos juntos, de 0 a 100. */
export function batchPercent(
  index: number,
  total: number,
  progress: { readonly current: number; readonly total: number } | null,
): number {
  if (total === 0) return 0;
  const own = progress === null || progress.total === 0 ? 0 : progress.current / progress.total;
  return Math.round(((index + own) / total) * 100);
}
