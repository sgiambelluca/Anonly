/**
 * `HeaderNotices` — la ranura de avisos del encabezado con uno o más avisos
 * (ADR-247 §3, `Components.md` §13c.3). Qué avisos hay lo decide
 * `headerNoticeList.ts`; acá solo se dibujan.
 *
 * - Un aviso: el banner de la 1.1, con su botón.
 * - Dos o más: «N avisos» con «Ver avisos», que abre un globo flotante con
 *   cada aviso y su botón. El globo flota sobre el visor: no mueve nada.
 * - «Qué hacer» abre su propio globo con la explicación.
 *
 * Los globos se cierran con Escape o con un clic afuera.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";

import { useViewerStore } from "../../store/viewer.store.js";
import { Banner } from "../common/Banner.js";
import { Button } from "../common/Button.js";

import {
  noticesSummary,
  VIEW_NOTICES_LABEL,
  type HeaderNotice,
  type HeaderNoticeAction,
} from "./headerNoticeList.js";
import { goToPageLabel } from "./skippedFormatsText.js";

export function HeaderNotices({ notices }: { readonly notices: ReadonlyArray<HeaderNotice> }) {
  const single = notices.length === 1 ? notices[0] : undefined;
  if (single !== undefined) {
    return (
      <Banner variant="warning" actions={<NoticeAction action={single.action} />}>
        {single.message}
      </Banner>
    );
  }
  return (
    <Banner
      variant="warning"
      actions={
        <FloatingBubble label={VIEW_NOTICES_LABEL} title="Avisos" width={420}>
          <ul className="flex flex-col divide-y divide-border">
            {notices.map((notice) => (
              <li key={notice.id} className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0">
                <span>{notice.message}</span>
                {notice.action !== null ? (
                  <span className="flex justify-end">
                    <NoticeAction action={notice.action} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </FloatingBubble>
      }
    >
      {noticesSummary(notices.length)}
    </Banner>
  );
}

function NoticeAction({ action }: { readonly action: HeaderNoticeAction | null }) {
  if (action === null) return null;
  switch (action.kind) {
    case "reload":
      return (
        <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
          Recargar
        </Button>
      );
    case "page":
      return (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => useViewerStore.getState().requestPageJump(action.pageIndex)}
        >
          {goToPageLabel(action.pageIndex)}
        </Button>
      );
    case "explain":
      return (
        <FloatingBubble label={action.label} title={action.label} width={360}>
          {action.text}
        </FloatingBubble>
      );
  }
}

/** Un botón que abre un globo flotante debajo de él, alineado a la derecha. */
function FloatingBubble({
  label,
  title,
  width,
  children,
}: {
  readonly label: string;
  readonly title: string;
  readonly width: number;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent): void {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target) !== true) {
        setOpen(false);
      }
    }
    function handleKeydown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeydown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeydown);
    };
  }, [open]);

  return (
    <span ref={containerRef} className="relative inline-flex">
      <Button
        variant="secondary"
        size="sm"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </Button>
      {open ? (
        <span
          role="dialog"
          aria-label={title}
          className="absolute right-0 top-[calc(100%+10px)] z-50 block max-w-[calc(100vw-2rem)] whitespace-normal rounded-xl border border-border bg-bg-primary px-3.5 py-3 text-sm leading-normal text-text-primary shadow-md"
          style={{ width }}
        >
          {children}
        </span>
      ) : null}
    </span>
  );
}
