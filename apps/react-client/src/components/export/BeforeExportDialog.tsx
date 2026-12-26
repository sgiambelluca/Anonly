/**
 * Lo que conviene mirar antes de exportar (ADR-190 §4, ADR-281 §4): páginas sin
 * nombres buscados y páginas sin leer. No bloquea: decide quien exporta.
 */

import { FileWarningIcon, TriangleAlertIcon } from "lucide-react";

import { Button } from "../common/Button.js";
import { Checkbox } from "../common/Checkbox.js";
import { Dialog } from "../common/Dialog.js";
import { RETRY_INCOMPLETE_LABEL } from "../toolbar/retryIncomplete.js";

import {
  PENDING_REASON_TEXT,
  pendingPagesIntro,
  type NamesWarning,
  type PendingPage,
} from "./unreadableExportConfirmation.js";

export interface BeforeExportDialogProps {
  readonly open: boolean;
  readonly names: NamesWarning | null;
  readonly pendingPages: ReadonlyArray<PendingPage>;
  readonly uncheckedPages: ReadonlySet<number>;
  /** Hay algo que un reintento puede resolver: el contenido ilegible no lo es. */
  readonly canRetry: boolean;
  readonly onRetry: () => void;
  readonly onToggleCoverPage: (pageIndex: number) => void;
  readonly onGoToPage: (pageIndex: number) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function BeforeExportDialog({
  open,
  names,
  pendingPages,
  uncheckedPages,
  canRetry,
  onRetry,
  onToggleCoverPage,
  onGoToPage,
  onCancel,
  onConfirm,
}: BeforeExportDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Revisá esto antes de exportar"
      size="lg"
      footer={
        <div className="flex gap-2">
          <span className="flex-1">
            {canRetry ? (
              <Button variant="ghost" className="pl-0" onClick={onRetry}>
                {RETRY_INCOMPLETE_LABEL}
              </Button>
            ) : null}
          </span>
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="primary" className="min-w-[6rem]" onClick={onConfirm}>
            Exportar igual
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {names !== null ? (
          <div className="flex gap-2.5 rounded-xl border border-warning bg-warning/10 px-3.5 py-3">
            <TriangleAlertIcon
              className="mt-0.5 h-4 w-4 shrink-0 text-warning-strong"
              aria-hidden
            />
            <span className="flex flex-col gap-0.5 text-text-primary">
              <span className="font-semibold">{names.title}</span>
              <span>{names.text}</span>
            </span>
          </div>
        ) : null}
        {pendingPages.length > 0 ? (
          <>
            <p className="text-text-secondary">{pendingPagesIntro(pendingPages)}</p>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {pendingPages.map(({ pageIndex, reason }) => (
                <li key={pageIndex} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning-strong">
                    <FileWarningIcon className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-text-secondary">
                      <span className="font-semibold text-text-primary">
                        Página {pageIndex + 1}
                      </span>{" "}
                      · {PENDING_REASON_TEXT[reason]}
                    </span>
                    <Checkbox
                      id={`pending-page-${pageIndex}-cover`}
                      checked={!uncheckedPages.has(pageIndex)}
                      onCheckedChange={() => onToggleCoverPage(pageIndex)}
                      label="Tapar la página entera"
                    />
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => onGoToPage(pageIndex)}>
                    Ir a la página
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
