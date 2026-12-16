/**
 * @anonly/render-engine — Tipos propios del motor.
 *
 * Fuente de verdad: docs/core/Render_Engine.md §6, §9, §10 (v1.1.1, ADR-030).
 *
 * Nota de nombrado (mismo precedente que pdf-engine/src/pdf.types.ts,
 * ocr-engine/src/ocr.types.ts, ner-engine/src/ner.types.ts,
 * grouping-engine/src/grouping.types.ts): se sigue Code_Standards.md §4
 * (prefijo del motor) en vez del nombre literal "types.ts" del checklist §15
 * item 2.
 *
 * `RenderConfig` NO se redefine acá: es el tipo canónico de @anonly/shared
 * (Contracts.md §6, ADR-027 — el alias "RenderEngineConfig" que aparecía en
 * el texto de Render_Engine.md §6/§15.2 fue eliminado por ADR-027 y nunca
 * existió en código). Se re-exporta desde index.ts para conveniencia del
 * caller, igual que grouping-engine hace con GroupingConfig.
 */

import type {
  Annotation,
  EncodedPageImage,
  PreviewInteractionGeometry,
  Replacement,
  TextVisibility,
  Word,
} from "@anonly/shared";

export interface RenderPageInput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  readonly mode: "preview" | "full";
  readonly replacements?: ReadonlyArray<Replacement>;
  readonly annotations?: ReadonlyArray<Annotation>;
  readonly scale?: number;
  readonly imageFormat?: "png" | "jpeg";
  /**
   * ADR-058 §5: palabras que comparten línea con algún reemplazo de esta
   * página, seleccionadas host-side por el Orchestrator (`Render_Engine.md`
   * §6/§9). Reenviado tal cual a `RenderPagePayload` — este motor no las
   * valida contra `Page.words` ni contra `pageIndex`: opcional, y su ausencia
   * nunca es un error (el kernel cae a shrink-to-fit, ADR-058 §1).
   */
  readonly lineWords?: ReadonlyArray<Word>;
  /** ADR-204: page revision attached to anonymized preview geometry. */
  readonly interactionRevision?: number;
  /**
   * ADR-244 §3: las `Page.words` de la página, para la prueba de visibilidad del
   * PDF con texto. Solo con `kind: "anonymized"` y `mode: "full"`; con otra
   * combinación es `InvalidInputError`. Vacío es válido. El render del export no
   * cambia en nada con el campo.
   */
  readonly visibilityWords?: ReadonlyArray<Word>;
}

export interface RenderPageOutput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  /**
   * ADR-156: opcional, y ausente en la práctica en los dos `mode` — ningún
   * consumidor de hoy lo lee (verificado sobre todo el repo antes de este
   * cambio). Se conserva el campo por si algún día hace falta reintroducirlo;
   * el preview arma su blob desde `encoded`, nunca desde acá.
   */
  readonly imageData?: ImageData;
  /**
   * Bytes codificados (PNG/JPEG), presente cuando `mode === "full"`
   * (ADR-034 §3). Generados donde vive el canvas (`convertToBlob`), consumidos
   * por el `RenderPageProvider` del Orchestrator para el Export.
   */
  readonly encoded?: EncodedPageImage;
  readonly durationMs: number;
  /** Present only for anonymized previews, including previews with no replacements. */
  readonly interactionGeometry?: PreviewInteractionGeometry;
  /** ADR-244 §3: presente si y solo si la entrada trajo `visibilityWords`. Los índices son de ese arreglo. */
  readonly textVisibility?: TextVisibility;
}
