/**
 * `FormatStatusBox` — el estado del generador **con ícono, en hasta dos
 * renglones** (`Components.md` §13d.6, ADR-250 §7, `UX_Guidelines.md` §11b.8).
 * Va al pie, a la izquierda de los botones, y ocupa siempre el mismo lugar: el
 * alto de los dos renglones queda reservado, así nada se mueve cuando cambia el
 * mensaje. Verde («Listo: detecta textos como AB-1234.»), ámbar con un aviso que
 * deja crear, rojo con un error que lo impide. Un texto que no entra ni en dos
 * renglones termina en «…» y se lee entero en su `title`. Reemplaza a la caja
 * fija de tres renglones (ADR-228 §7).
 */

import { CircleCheckIcon, TriangleAlertIcon, XCircleIcon } from "lucide-react";

import type { BuilderStatus, StatusTone } from "./formatBuilderStatus.js";

const TONE_CLASS: Readonly<Record<StatusTone, string>> = {
  ready: "text-success-strong",
  warning: "text-warning-strong",
  error: "text-error",
};

function ToneIcon({ tone }: { readonly tone: StatusTone }) {
  if (tone === "error") return <XCircleIcon className="h-4 w-4" aria-hidden />;
  if (tone === "warning") return <TriangleAlertIcon className="h-4 w-4" aria-hidden />;
  return <CircleCheckIcon className="h-4 w-4" aria-hidden />;
}

export interface FormatStatusBoxProps {
  readonly status: BuilderStatus;
}

export function FormatStatusBox({ status }: FormatStatusBoxProps) {
  return (
    <p
      role={status.tone === "error" ? "alert" : "status"}
      data-status-tone={status.tone}
      title={status.text}
      // 39 px = dos renglones de 19,5 px: el lugar de los dos, siempre.
      className={`flex h-[39px] min-w-0 flex-1 items-center gap-2 text-[13px] leading-[19.5px] ${TONE_CLASS[status.tone]}`}
    >
      <span className="shrink-0">
        <ToneIcon tone={status.tone} />
      </span>
      <span className="min-w-0 line-clamp-2">
        {status.headline === undefined ? (
          status.text
        ) : (
          <>
            <strong className="font-semibold">{status.headline}</strong> {status.detail}
          </>
        )}
      </span>
    </p>
  );
}
