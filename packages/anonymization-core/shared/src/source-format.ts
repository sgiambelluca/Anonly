/**
 * @anonly/shared — Formato de origen y salida (ADR-238 §6, Contracts.md §5.3).
 *
 * Funciones puras: la tabla de salidas por formato de `roadmap/Plan_1.2.md` §6.6.
 */

import type { ExportOutput, SourceFormat } from "./types.js";

const WORD_OUTPUTS: ReadonlyArray<ExportOutput> = ["docx", "pdf-image", "pdf-text"];
const PDF_OUTPUTS: ReadonlyArray<ExportOutput> = ["pdf-image", "pdf-text"];

/** "docx" → ["docx", "pdf-image", "pdf-text"]; cualquier otro → ["pdf-image", "pdf-text"]. */
export function exportOutputsFor(format: SourceFormat): ReadonlyArray<ExportOutput> {
  return format === "docx" ? WORD_OUTPUTS : PDF_OUTPUTS;
}

/** "docx" → "docx"; cualquier otro → "pdf-image" (decisión del mantenedor, 2026-11-23). */
export function defaultExportOutput(format: SourceFormat): ExportOutput {
  return format === "docx" ? "docx" : "pdf-image";
}

/** "pdf-image" y "pdf-text" → ".pdf"; "docx" → ".docx". */
export function exportExtension(output: ExportOutput): ".pdf" | ".docx" {
  return output === "docx" ? ".docx" : ".pdf";
}
