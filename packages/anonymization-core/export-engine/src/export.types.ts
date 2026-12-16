/**
 * @anonly/export-engine — Tipos propios del motor.
 *
 * Fuente de verdad: docs/core/Export_Engine.md §6, §9, §10 (v1.1.0, ADR-032).
 *
 * Nota de nombrado (mismo precedente que render-engine/src/render.types.ts,
 * grouping-engine/src/grouping.types.ts, etc.): se sigue Code_Standards.md §4
 * (prefijo del motor) en vez del nombre literal "types.ts" del checklist §15
 * item 2.
 *
 * `ExportConfig` NO se redefine acá: es el tipo canónico de @anonly/shared
 * (Contracts.md §6, ADR-027). `ExportOptions`/`ExportMetadata` tampoco: viven
 * en @anonly/shared (03_Data_Model.md §19, ADR-032 §4). Se re-exportan desde
 * index.ts para conveniencia del caller.
 *
 * `EncodedPageImage` se definía acá localmente (ADR-032 §1) y fue promovida a
 * `@anonly/shared` (ADR-034 §3) al aparecer el segundo consumidor: Render la
 * produce (`RenderPageOutput.encoded`), Export la sigue consumiendo acá, el
 * Orchestrator la transporta. Se re-exporta desde `@anonly/shared` para no
 * romper a los callers existentes de `@anonly/export-engine`.
 *
 * `RenderPageProvider` sí se sigue definiendo acá: el contrato del provider lo
 * consume Export y lo implementa el Orchestrator, que ya importa motores — no
 * corresponde a @anonly/shared (superficie global) mientras Export sea su
 * único consumidor.
 */

import type {
  CoverImagePartInput,
  CoveredImagePart,
  Document,
  EncodedPageImage,
  EntityGroup,
  ExportedPdfReader,
  ExportOptions,
  MarkerLegendRow,
  RenderedPageWithText,
  Replacement,
  Rule,
  UserEntityTypeDefinition,
  Word,
} from "@anonly/shared";

export type { EncodedPageImage };

export interface RenderPageProvider {
  renderFull(
    pageIndex: number,
    replacements: ReadonlyArray<Replacement>,
    abortSignal: AbortSignal,
  ): Promise<EncodedPageImage>;
  // ADR-059 §5: mismo puerto, método nuevo — el kernel de Render dibuja
  // strings ya compuestos (MarkerLegendRow), nunca EntityType ni EntityGroup.
  // Implementado por el Orchestrator (único autorizado a hablarle a Export y
  // Render, P-1); solo se invoca con ExportOptions.includeMarkerLegend activo
  // y al menos una fila.
  // ADR-219 §6: una o más páginas, en orden; las pagina Render.
  renderLegend(
    rows: ReadonlyArray<MarkerLegendRow>,
    abortSignal: AbortSignal,
  ): Promise<ReadonlyArray<EncodedPageImage>>;
  // ADR-243 §9, punto 4: tapar una parte de imagen del Word. Solo con output "docx".
  coverImagePart(input: CoverImagePartInput, abortSignal: AbortSignal): Promise<CoveredImagePart>;
  // ADR-244 §3: la imagen del export y la prueba de visibilidad, del mismo
  // trabajo render-page. `words` son las Page.words de la página; los índices de
  // textVisibility son de ese array. Solo con output "pdf-text".
  renderFullWithText(
    pageIndex: number,
    replacements: ReadonlyArray<Replacement>,
    words: ReadonlyArray<Word>,
    abortSignal: AbortSignal,
  ): Promise<RenderedPageWithText>;
}

export interface ExportEngineInput {
  readonly documentId: string;
  readonly document: Document; // para dimensiones de página
  readonly groups: ReadonlyArray<EntityGroup>; // solo los enabled se procesan (§9)
  readonly rules: ReadonlyArray<Rule>;
  readonly options: ExportOptions;
  readonly renderPageProvider: RenderPageProvider;
  // ADR-219 §6: tipos propios guardados y del documento, para nombrar sus filas
  // en la hoja de referencia. Los pasa el Orchestrator.
  readonly userTypes: ReadonlyArray<UserEntityTypeDefinition>;
  // ADR-243 §5 y §9: solo con options.output "docx". Copias de lo que retiene el Orchestrator.
  readonly docx?: {
    readonly cleanPackage: ArrayBuffer;
    readonly alignment: ArrayBuffer; // formato de core/OOXML.md §6.5
  };
  // ADR-244 §7: obligatorio con options.output "pdf-text". Relee el PDF ya
  // armado; lo implementa el Orchestrator con el PDF Engine (P-1).
  readonly exportedPdfReader?: ExportedPdfReader;
}

export interface ExportEngineOutput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer; // PDF final, transferido
  readonly sizeBytes: number;
  readonly durationMs: number;
}
