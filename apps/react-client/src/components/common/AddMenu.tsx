/**
 * `AddMenu` — un solo botón «Agregar ▾» por pantalla (ADR-250 §3 y §6,
 * `Components.md` §13d). Reemplaza a los botones y bandas de crear que había
 * en cada lugar: el panel ofrece «Tipo de entidad» y «Entidad»; Formatos de
 * detección, «Tipo de entidad» y «Formato».
 *
 * Cada opción lleva su título y una línea que dice qué es. El menú es flotante
 * (UX-10): no mueve nada al abrirse. Es un disclosure con botones, mismo patrón
 * y mismas razones que `GroupContextMenu` (sin `role="menu"`: ese rol promete
 * navegación por flechas que no está implementada).
 */

import { ChevronDownIcon, PlusIcon, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { useEscapeClosesMenu } from "./useEscapeClosesMenu.js";

export interface AddMenuOption {
  readonly key: string;
  readonly icon: LucideIcon;
  readonly title: string;
  readonly description: string;
  readonly onSelect: () => void;
}

export interface AddMenuProps {
  readonly options: ReadonlyArray<AddMenuOption>;
  /** Nombre accesible del menú abierto, p. ej. «Qué agregar». */
  readonly menuLabel: string;
  /** Alto del botón: el del panel mide 36 px; el de un diálogo, 32 px. */
  readonly size?: "md" | "sm";
  /** Menú de 340 px en vez de 280: las líneas de «Formatos de detección» son más largas. */
  readonly wide?: boolean;
  /** Suave donde el botón principal de la vista es otro (F-4). */
  readonly soft?: boolean;
}

const SOFT =
  "inline-flex items-center rounded-lg bg-accent/10 text-sm font-semibold text-accent transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export function AddMenu({
  options,
  menuLabel,
  size = "md",
  wide = false,
  soft = false,
}: AddMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent): void {
      // En un evento de mouse del documento, `target` siempre es un `Node`.
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  // `Esc` cierra el menú y no el diálogo que lo contiene («Formatos de detección»).
  const close = useCallback(() => setOpen(false), []);
  useEscapeClosesMenu(open, close);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`${soft ? SOFT : "anonly-button-primary"} gap-1.5 pl-3 pr-2.5 ${size === "md" ? "h-9" : "h-8"}`}
      >
        <PlusIcon className="h-4 w-4" aria-hidden />
        Agregar
        <ChevronDownIcon className="h-4 w-4" aria-hidden />
      </button>
      {open ? (
        <div
          role="group"
          aria-label={menuLabel}
          className={`absolute right-0 top-full z-50 mt-1.5 ${wide ? "w-[340px]" : "w-[280px]"} rounded-xl border border-border bg-bg-primary p-1 shadow-md`}
        >
          {options.map(({ key, icon: Icon, title, description, onSelect }) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-text-primary">{title}</span>
                <span className="text-xs leading-snug text-text-secondary">{description}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
