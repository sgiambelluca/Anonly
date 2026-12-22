/**
 * `tabStatus.ts` — qué dice la pestaña de un documento (ADR-256 §1).
 *
 * El estado sale siempre con ícono y texto; el tono acompaña. Módulo puro: los
 * tests de `apps/react-client` corren en Node sin jsdom.
 */

import { PipelineStage } from "@anonly/anonymization-core";

export type TabKind = "ready" | "analysing" | "waiting" | "password" | "failed";
export type TabTone = "accent" | "success" | "warning" | "error" | "neutral";
export type TabIcon = "document" | "exported" | "clock" | "paused" | "lock" | "alert";

export interface TabFacts {
  readonly stage: PipelineStage;
  /** Tiene el turno de análisis. */
  readonly running: boolean;
  /** Está en la cola y todavía no se leyó. */
  readonly waiting: boolean;
  /** Su turno espera una contraseña. */
  readonly asksPassword: boolean;
}

const READY_STAGES: ReadonlySet<PipelineStage> = new Set([
  PipelineStage.Ready,
  PipelineStage.Rendering,
  PipelineStage.Exporting,
  PipelineStage.Done,
]);

export function tabKind({ stage, running, waiting, asksPassword }: TabFacts): TabKind {
  if (asksPassword) return "password";
  if (waiting) return "waiting";
  if (running) return "analysing";
  if (READY_STAGES.has(stage)) return "ready";
  if (stage === PipelineStage.Failed || stage === PipelineStage.Cancelled) return "failed";
  return "analysing";
}

export interface TabStatusInput extends TabFacts {
  readonly paused: boolean;
  /** Ya se abrió alguna vez. */
  readonly viewed: boolean;
  /** La última exportación incluye todos los cambios. */
  readonly exported: boolean;
  readonly preparingDetector: boolean;
  readonly counter: { readonly current: number; readonly total: number } | null;
  readonly percent: number | null;
  /** «PDF», «Word»…: lo que muestra la lista de uno en espera. */
  readonly formatName: string;
}

export interface TabStatus {
  readonly kind: TabKind;
  readonly icon: TabIcon;
  readonly tone: TabTone;
  /** El renglón de la pestaña. */
  readonly text: string;
  /** El renglón de la lista «Documentos», que tiene más lugar. */
  readonly listText: string;
  /** Un resultado que nadie abrió: su nombre va en negrita. */
  readonly fresh: boolean;
  /** `null` ⇒ sin barra. */
  readonly percent: number | null;
}

/** La etapa en una palabra, cuando todavía no hay páginas que contar. */
export function shortStageLabel(stage: PipelineStage, preparingDetector: boolean): string {
  if (preparingDetector) return "Preparando el detector…";
  switch (stage) {
    case PipelineStage.OCRing:
      return "Leyendo…";
    case PipelineStage.Detecting:
      return "Escaneando…";
    case PipelineStage.Grouping:
    case PipelineStage.Ready:
      return "Ordenando…";
    default:
      return "Abriendo…";
  }
}

export function describeTab(input: TabStatusInput): TabStatus {
  const kind = tabKind(input);
  const base = { kind, fresh: false, percent: null };
  switch (kind) {
    case "ready": {
      if (input.exported) {
        const text = "Exportado";
        return { ...base, icon: "exported", tone: "success", text, listText: text };
      }
      const text = input.viewed ? "Sin exportar" : "Listo para revisar";
      return {
        ...base,
        icon: "document",
        tone: input.viewed ? "neutral" : "accent",
        text,
        listText: text,
        fresh: !input.viewed,
      };
    }
    case "analysing": {
      const { counter } = input;
      const counts = counter !== null && counter.current > 0;
      const progress = counts
        ? `Página ${counter.current} de ${counter.total}`
        : shortStageLabel(input.stage, input.preparingDetector);
      const percent = input.percent ?? 0;
      if (!input.paused) {
        return {
          ...base,
          icon: "clock",
          tone: "accent",
          text: progress,
          listText: progress,
          percent,
        };
      }
      return {
        ...base,
        icon: "paused",
        tone: "neutral",
        text: "En pausa",
        listText: counts
          ? `En pausa en la página ${counter.current} de ${counter.total}`
          : "En pausa",
        percent,
      };
    }
    case "waiting":
      return {
        ...base,
        icon: "clock",
        tone: "neutral",
        text: "En espera",
        listText: input.formatName,
      };
    case "password": {
      const text = "Pide contraseña";
      return { ...base, icon: "lock", tone: "warning", text, listText: text };
    }
    case "failed": {
      const text =
        input.stage === PipelineStage.Cancelled ? "Análisis cancelado" : "No se pudo abrir";
      return { ...base, icon: "alert", tone: "error", text, listText: text };
    }
  }
}
