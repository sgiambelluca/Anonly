/**
 * `HeaderNotices` — los avisos del análisis en la barra del documento
 * (ADR-247 §3, ADR-256 §2). Qué avisos hay lo decide `headerNoticeList.ts`;
 * acá solo se dibujan: un botón corto que abre un globo con cada mensaje
 * entero y su acción. El globo flota sobre el visor, así que no mueve nada.
 */

import { useViewerStore } from "../../store/viewer.store.js";
import { Button } from "../common/Button.js";

import { noticesSummary, type HeaderNotice, type HeaderNoticeAction } from "./headerNoticeList.js";
import { RETRY_INCOMPLETE_LABEL, retryIncompleteAnalysis } from "./retryIncomplete.js";
import { goToPageLabel } from "./skippedFormatsText.js";
import { StatusBubble } from "./StatusBubble.js";

export function HeaderNotices({ notices }: { readonly notices: ReadonlyArray<HeaderNotice> }) {
  return (
    <StatusBubble label={noticesSummary(notices)} tone="warning" title="Avisos">
      <ul className="flex flex-col divide-y divide-border">
        {notices.map((notice) => (
          <li key={notice.id} className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0">
            <span>{notice.message}</span>
            {notice.action !== null ? <NoticeAction action={notice.action} /> : null}
          </li>
        ))}
      </ul>
    </StatusBubble>
  );
}

function NoticeAction({ action }: { readonly action: HeaderNoticeAction }) {
  switch (action.kind) {
    case "retry":
      return (
        <span className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={retryIncompleteAnalysis}>
            {RETRY_INCOMPLETE_LABEL}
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
