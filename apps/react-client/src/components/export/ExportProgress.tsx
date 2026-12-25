/**
 * `ExportProgress` (`ui/Components.md` §7.2 y §13f).
 *
 * Lee `pipeline.store` directamente. `ExportDialog` solo lo monta después de
 * confirmar, así que un `exportResult`/`error` de una exportación anterior no
 * se muestra por accidente. `error` es el campo genérico del store: ver
 * `exportPhase.ts`.
 *
 * Guardar es un ancla a `blobUrl`. El contenedor avisa cómo terminó
 * (`saveOutcome`, ADR-280 §2): «Se guardó» aparece solo si se guardó, y
 * cancelar la ventana de guardar deja la copia lista para otro intento.
 */

import {
  CheckIcon,
  CircleAlertIcon,
  DownloadIcon,
  FileCheck2Icon,
  Loader2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { actions } from "../../core-adapter/actions.js";
import { noteSaveClick } from "../../core-adapter/shellBridge.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";

import { resolveExportPhase } from "./exportPhase.js";
import {
  exportProgressPercent,
  formatExportProgressLabel,
  formatFileSize,
} from "./exportProgressFormat.js";
import { saveOutcomeCopy } from "./saveOutcomeCopy.js";

export interface ExportProgressProps {
  /** Nombre elegido en el form, para el atributo `download` del ancla. */
  readonly filename: string;
  readonly onChangeOptions: () => void;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

export function ExportProgress({
  filename,
  onChangeOptions,
  onRetry,
  onClose,
}: ExportProgressProps) {
  const progress = usePipelineStore((state) => state.exportProgress);
  const result = usePipelineStore((state) => state.exportResult);
  const outcome = usePipelineStore((state) => state.saveOutcome);
  const error = usePipelineStore((state) => state.error);

  const phase = resolveExportPhase(true, result, error !== null);

  if (phase === "done" && result !== null) {
    const saved = outcome?.status === "saved";
    const copy = saveOutcomeCopy(outcome);
    const saveLink = (
      <a
        href={result.blobUrl}
        download={filename}
        className={saved ? "anonly-button-secondary" : "anonly-button-primary min-w-[6rem]"}
        onClick={() => noteSaveClick(result.blobUrl, filename)}
      >
        {saved ? null : <DownloadIcon className="h-4 w-4" aria-hidden />}
        {saved ? "Guardar de nuevo" : "Guardar"}
      </a>
    );
    return (
      <div className="flex flex-col gap-4 text-sm">
        <ResultCard
          tone={copy.tone}
          title={copy.title}
          detail={
            copy.detail ?? (
              <>
                <span className="break-all">{filename}</span> · {formatFileSize(result.sizeBytes)}
              </>
            )
          }
        />
        <div className="flex justify-end gap-2">
          {saved ? null : (
            <Button variant="secondary" onClick={onChangeOptions}>
              Cambiar opciones
            </Button>
          )}
          {saveLink}
          {saved ? (
            <Button variant="primary" className="min-w-[6rem]" onClick={onClose}>
              Listo
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="flex flex-col gap-4 text-sm">
        <div
          role="alert"
          className="flex gap-2.5 rounded-xl border border-error bg-error/10 px-3.5 py-3"
        >
          <CircleAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden />
          <span className="flex flex-col gap-0.5 text-text-primary">
            <span className="font-semibold">No se pudo exportar</span>
            <span>Tu revisión sigue como estaba. Probá de nuevo o elegí otro formato.</span>
          </span>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onChangeOptions}>
            Cambiar opciones
          </Button>
          <Button variant="primary" onClick={onRetry}>
            Reintentar
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <ExportProgressCard
        title="Generando la copia anonimizada"
        detail={formatExportProgressLabel(progress)}
        percent={exportProgressPercent(progress)}
      />
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => actions.cancel()}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

/** El avance de una exportación, la de este documento o la de varios. */
export function ExportProgressCard({
  title,
  detail,
  percent,
}: {
  readonly title: string;
  readonly detail: string;
  readonly percent: number;
}) {
  return (
    <div
      className="flex flex-col gap-3.5 rounded-xl border border-border bg-bg-secondary px-4 py-3.5"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
          <Loader2Icon className="anonly-spin h-5 w-5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="font-semibold text-text-primary">{title}</p>
          <p className="truncate text-text-secondary">{detail}</p>
        </div>
        <span className="shrink-0 font-semibold tabular-nums text-text-primary" aria-hidden>
          {percent}%
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-bg-tertiary">
        <div
          className="h-full rounded-full bg-accent transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

const RESULT_LOOK = {
  ready: { icon: FileCheck2Icon, className: "bg-accent/10 text-accent" },
  warning: { icon: TriangleAlertIcon, className: "bg-warning/15 text-warning-strong" },
  success: { icon: CheckIcon, className: "bg-success/15 text-success-strong" },
} as const;

/** La tarjeta del resultado: qué pasó y el detalle del archivo. */
export function ResultCard({
  tone,
  title,
  detail,
}: {
  readonly tone: keyof typeof RESULT_LOOK;
  readonly title: string;
  readonly detail: ReactNode;
}) {
  const { icon: Icon, className } = RESULT_LOOK[tone];
  return (
    <div
      role="status"
      className="flex items-center gap-3.5 rounded-xl border border-border bg-bg-secondary px-4 py-3.5"
    >
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${className}`}
      >
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="break-words font-semibold text-text-primary">{title}</p>
        <p className="text-text-secondary">{detail}</p>
      </div>
    </div>
  );
}
