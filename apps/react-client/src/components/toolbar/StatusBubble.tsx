/**
 * El botón de estado de la barra del documento y su globo (ADR-256 §2). Se
 * cierra con Escape o con un clic afuera.
 */

import { ChevronDownIcon, CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

const TONE = {
  warning: { className: "text-warning-strong hover:bg-warning/15", Icon: TriangleAlertIcon },
  error: { className: "text-error hover:bg-error/10", Icon: CircleAlertIcon },
} as const;

export function StatusBubble({
  label,
  title,
  tone,
  children,
}: {
  readonly label: string;
  readonly title: string;
  readonly tone: keyof typeof TONE;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { className, Icon } = TONE[tone];

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent): void {
      if (event.target instanceof Node && container.current?.contains(event.target) !== true)
        setOpen(false);
    }
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeydown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeydown);
    };
  }, [open]);

  return (
    <div ref={container} className="relative shrink-0">
      <span role={tone === "error" ? "alert" : "status"}>
        <button
          ref={trigger}
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen((value) => !value)}
          className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          {label}
          <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </button>
      </span>
      {open ? (
        <div
          role="dialog"
          aria-label={title}
          className="absolute left-0 top-[calc(100%+8px)] z-50 w-[380px] max-w-[calc(100vw-2rem)] whitespace-normal rounded-xl border border-border bg-bg-primary px-3.5 py-3 text-sm leading-normal text-text-primary shadow-md"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
