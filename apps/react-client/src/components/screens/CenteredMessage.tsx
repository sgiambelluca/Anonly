/** Un mensaje a pantalla completa con una sola salida (`ui/Components.md` §13f). */

import { CircleAlertIcon, Loader2Icon } from "lucide-react";

import { Button } from "../common/Button.js";

export function CenteredMessage({
  title,
  message,
  action,
}: {
  readonly title: string;
  readonly message: string;
  /** `null` ⇒ hay algo en curso. */
  readonly action: { readonly label: string; readonly run: () => void } | null;
}) {
  return (
    <main className="flex h-full items-center justify-center bg-bg-primary p-6">
      <div
        role={action === null ? "status" : "alert"}
        className="flex w-full max-w-[460px] flex-col items-center gap-2.5 text-center"
      >
        <span
          aria-hidden
          className={`flex h-[60px] w-[60px] items-center justify-center rounded-2xl ${
            action === null ? "bg-accent/10 text-accent" : "bg-error/10 text-error"
          }`}
        >
          {action === null ? (
            <Loader2Icon className="anonly-spin h-7 w-7" />
          ) : (
            <CircleAlertIcon className="h-7 w-7" />
          )}
        </span>
        <h2 className="mt-1.5 text-lg font-semibold text-text-primary">{title}</h2>
        <p className="text-sm leading-normal text-text-primary">{message}</p>
        {/* La ranura del botón queda reservada: reintentar no mueve el texto. */}
        <div className="mt-2 h-10">
          {action !== null ? (
            <Button variant="primary" onClick={action.run}>
              {action.label}
            </Button>
          ) : null}
        </div>
      </div>
    </main>
  );
}

/** El Core no arrancó: sin él no se puede abrir nada (ADR-281 §7). */
export function CoreStartError({
  retrying,
  onRetry,
}: {
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  return retrying ? (
    <CenteredMessage title="Preparando Anonly…" message="Tarda unos segundos." action={null} />
  ) : (
    <CenteredMessage
      title="Anonly no pudo prepararse para leer documentos"
      message="Probá de nuevo. Si sigue igual, cerrá Anonly y abrilo otra vez."
      action={{ label: "Reintentar", run: onRetry }}
    />
  );
}
