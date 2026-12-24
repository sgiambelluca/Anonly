/**
 * `HeaderNotices` — los avisos del análisis en la barra del documento
 * (ADR-247 §3, ADR-256 §2). Qué avisos hay lo decide `headerNoticeList.ts`;
 * acá solo se dibujan: un botón corto que abre un globo con cada mensaje
 * entero y su acción. El globo flota sobre el visor, así que no mueve nada.
 */

import { useState } from "react";

import { useViewerStore } from "../../store/viewer.store.js";
import { Button } from "../common/Button.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";

import { noticesSummary, type HeaderNotice, type HeaderNoticeAction } from "./headerNoticeList.js";
import { goToPageLabel } from "./skippedFormatsText.js";
import { StatusBubble } from "./StatusBubble.js";

export function HeaderNotices({ notices }: { readonly notices: ReadonlyArray<HeaderNotice> }) {
  const [reloading, setReloading] = useState(false);
  return (
    <>
      <StatusBubble label={noticesSummary(notices)} tone="warning" title="Avisos">
        <ul className="flex flex-col divide-y divide-border">
          {notices.map((notice) => (
            <li key={notice.id} className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0">
              <span>{notice.message}</span>
              {notice.action !== null ? (
                <NoticeAction action={notice.action} onReload={() => setReloading(true)} />
              ) : null}
            </li>
          ))}
        </ul>
      </StatusBubble>
      {/* Recargar cierra todas las pestañas, no solo la de este aviso. */}
      <ConfirmDialog
        open={reloading}
        title="Recargar Anonly"
        message="Se cierran todos los documentos abiertos y se pierden los cambios que hiciste."
        confirmLabel="Recargar"
        cancelLabel="Seguir editando"
        variant="danger"
        onCancel={() => setReloading(false)}
        onConfirm={() => window.location.reload()}
      />
    </>
  );
}

function NoticeAction({
  action,
  onReload,
}: {
  readonly action: HeaderNoticeAction;
  readonly onReload: () => void;
}) {
  switch (action.kind) {
    case "reload":
      return (
        <span className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={onReload}>
            Recargar
          </Button>
        </span>
      );
    case "page":
      return (
        <span className="flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => useViewerStore.getState().requestPageJump(action.pageIndex)}
          >
            {goToPageLabel(action.pageIndex)}
          </Button>
        </span>
      );
    case "explain":
      return (
        <span className="text-text-secondary">
          <span className="font-semibold text-text-primary">{action.label}:</span> {action.text}
        </span>
      );
  }
}
