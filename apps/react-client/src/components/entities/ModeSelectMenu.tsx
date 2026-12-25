/**
 * `ModeSelectMenu` — el menú de modos que comparten los tres niveles
 * (ADR-087 §3/§4; opciones exactas por ADR-169 §6 y ADR-170).
 *
 * Los tres niveles comparten el menú; lo que cambia entre ellos es el
 * tratamiento visual del disparador (§3.1), qué barren al aplicar (§3.1b) y qué
 * modos ofrecen (`modesForType`: «Iniciales» solo en Personas, ADR-251 §5;
 * «Dato falso» no en los tipos propios, ADR-229 §4).
 *
 * Cada opción es **título + descripción fija + vista previa exacta** del
 * resultado para esa entidad (`[HOMBRE 04]`, `XXXXX XXXXX`, el dato falso
 * real, el bloque negro), de `EntityGroup.replacementPreviews`. **Elegir otra
 * opción solo mueve el tilde**: ningún texto del menú cambia — antes el modo
 * vigente mostraba el valor exacto y los otros tres una descripción
 * esquemática, y al elegir se reescribía todo y el usuario perdía la
 * referencia.
 *
 * **Nombra la entidad** (ADR-169 §2): *"Cómo reemplazar «Juan Pérez»"* — junto
 * con el resaltado de la fila que lo abrió, es la defensa contra cambiar el
 * modo de la fila equivocada. Es **flotante** (UX-10): no expande la fila.
 *
 * Se abre **hacia abajo, o hacia arriba si abajo no entra**
 * (`menuPlacement.ts`): en las últimas filas de la lista quedaba recortado
 * por el área que scrollea y había que scrollear para leerlo.
 *
 * Es un disclosure con botones, mismo patrón y mismas razones que
 * `GroupContextMenu` (sin `role="menu"`: ese rol promete navegación por
 * flechas que no está implementada).
 *
 * **ADR-250 §3**: cada opción lleva el glifo del modo (`ModeGlyph`), y los tres
 * niveles comparten el mismo disparador (`ModeTrigger`): glifo, nombre corto y
 * flecha, en una ranura de ancho fijo donde entra «Tapar con negro». Cambian el
 * lugar y el peso: con borde y fondo en el documento y el tipo, *ghost* en la
 * fila que hereda, y borde y fondo de acento en la fila con modo propio.
 */

import { ReplacementMode, type ReplacementPreviews } from "@anonly/anonymization-core";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";

import { ModeGlyph } from "../common/ModeGlyph.js";
import { useMenuFocus } from "../common/useMenuFocus.js";

import { observeMenuLayout, type MenuLayout } from "./menuPlacement.js";
import {
  NO_SYNTHETIC_NOTE,
  REPLACEMENT_MODE_DESCRIPTION,
  REPLACEMENT_MODE_LABEL,
  DOCUMENT_MODES,
  resolveModePreview,
} from "./replacementModeOptions.js";

export interface ModeSelectMenuProps {
  /** Modo vigente, o `null` en el estado mixto ("Varios"). */
  readonly current: ReplacementMode | null;
  /**
   * Las vistas previas exactas (ADR-170 §1) del grupo que ilustra el menú:
   * el de la fila, el primero del tipo, o `null` en el nivel documento, que
   * es genérico.
   */
  readonly previews: ReplacementPreviews | null;
  readonly onSelect: (mode: ReplacementMode) => void;
  /** El disparador, que cada nivel estiliza a su manera (§3.1). */
  readonly children: (props: { readonly open: boolean; readonly toggle: () => void }) => ReactNode;
  /** Qué se está reemplazando: "Juan Pérez", "Personas", "todo el documento". */
  readonly subject: string;
  /** Avisa cuándo se abre o se cierra (la fila se resalta mientras está abierto). */
  readonly onOpenChange?: (open: boolean) => void;
  readonly align?: "left" | "right";
  /** Clases del contenedor, para que el nivel decida si puede encoger. */
  readonly className?: string;
  /**
   * Los modos que se ofrecen (`modesForType`); ausente = los de «Todo el documento», sin
   * «Iniciales» (ADR-251 §5). Un tipo propio no ofrece «Dato falso» (ADR-229 §4).
   */
  readonly modes?: ReadonlyArray<ReplacementMode>;
}

export function ModeSelectMenu({
  current,
  previews,
  onSelect,
  children,
  subject,
  onOpenChange,
  align = "left",
  className = "",
  modes = DOCUMENT_MODES,
}: ModeSelectMenuProps) {
  const [open, setOpenState] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<MenuLayout>({
    placement: "bottom",
    top: 0,
    maxHeight: 0,
  });
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  function setOpen(next: boolean): void {
    setOpenState(next);
    onOpenChangeRef.current?.(next);
  }

  // Antes de pintar: el menú nunca llega a verse en el lado equivocado.
  useLayoutEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    const menu = menuRef.current;
    if (container === null || menu === null) return;
    return observeMenuLayout(container, menu, (next) => {
      setLayout((previous) =>
        previous.placement === next.placement &&
        previous.top === next.top &&
        previous.maxHeight === next.maxHeight
          ? previous
          : next,
      );
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent): void {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }
    function handleKeydown(event: KeyboardEvent): void {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeydown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeydown);
    };
  }, [open]);

  useMenuFocus(open, menuRef);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {children({ open, toggle: () => setOpen(!open) })}
      {open ? (
        <div
          ref={menuRef}
          role="group"
          aria-label="Modo de reemplazo"
          data-placement={layout.placement}
          style={{ top: `${layout.top}px`, maxHeight: `${layout.maxHeight}px` }}
          className={`absolute z-50 w-[27.5rem] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-bg-primary p-1.5 shadow-md ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <p className="truncate px-2.5 pb-2 pt-1.5 text-[13px] text-text-secondary">
            Cómo reemplazar <b className="font-semibold text-text-primary">«{subject}»</b>
          </p>
          {modes.map((mode) => {
            const preview = resolveModePreview(mode, previews);
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={current === mode}
                onClick={() => {
                  setOpen(false);
                  onSelect(mode);
                }}
                className={`grid w-full grid-cols-[1rem_26px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-lg px-2.5 py-[7px] text-left hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  current === mode ? "bg-accent/10" : ""
                }`}
              >
                <span className="text-accent">
                  {current === mode ? <CheckIcon className="h-4 w-4" aria-hidden /> : null}
                </span>
                <ModeGlyph mode={mode} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-[13px] font-semibold text-text-primary">
                    {REPLACEMENT_MODE_LABEL[mode]}
                  </span>
                  <span className="truncate text-[12.5px] leading-snug text-text-secondary">
                    {REPLACEMENT_MODE_DESCRIPTION[mode]}
                  </span>
                </span>
                {preview.kind === "text" ? (
                  <span
                    className="max-w-[8rem] truncate rounded-md bg-bg-tertiary px-1.5 py-0.5 font-mono text-[12.5px] text-text-primary"
                    title={preview.value}
                  >
                    {preview.value}
                  </span>
                ) : preview.kind === "bar" ? (
                  <span
                    aria-label="Bloque negro"
                    className="inline-block h-[13px] w-20 rounded-sm bg-[#111827] ring-1 ring-border"
                  />
                ) : (
                  <span />
                )}
              </button>
            );
          })}
          {modes.includes(ReplacementMode.Synthetic) ? null : (
            <p className="px-2.5 pb-1 pt-1.5 text-sm text-text-secondary">{NO_SYNTHETIC_NOTE}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Cómo pesa el disparador (ADR-250 §3, `UX_Guidelines.md` §3.4): el peso sigue
 * marcando a cuántas filas alcanza.
 *
 * - `level`: el documento y el tipo, con borde y fondo.
 * - `inherit`: la fila que sigue a su tipo, sin borde y en gris (*ghost*).
 * - `own`: la fila con modo propio, con borde y fondo de acento y en negrita.
 *   El borde es la señal de la excepción.
 */
export type ModeTriggerWeight = "level" | "inherit" | "own";

const TRIGGER_WEIGHT_CLASS: Readonly<Record<ModeTriggerWeight, string>> = {
  level: "border-border-strong bg-bg-primary text-text-primary",
  inherit: "border-transparent bg-transparent text-text-secondary hover:bg-bg-tertiary",
  own: "border-accent bg-accent/10 font-semibold text-accent",
};

export interface ModeTriggerProps {
  /** El modo que muestra, o `null` en el estado mixto del tipo («Varios»). */
  readonly mode: ReplacementMode | null;
  /** La forma corta (`REPLACEMENT_MODE_SHORT_LABEL`) o «Varios». */
  readonly label: string;
  readonly weight: ModeTriggerWeight;
  readonly open: boolean;
  readonly onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  /** El nombre accesible, con la forma larga del modo. */
  readonly "aria-label": string;
}

/**
 * El disparador de los tres niveles: glifo, nombre corto y flecha, en una
 * ranura de 164 px (F-13: entra «Tapar con negro» entero).
 */
export function ModeTrigger({
  mode,
  label,
  weight,
  open,
  onClick,
  "aria-label": ariaLabel,
}: ModeTriggerProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={ariaLabel}
      className={`flex h-7 w-[10.25rem] shrink-0 items-center gap-[7px] rounded-md border pl-[7px] pr-1.5 text-left text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${TRIGGER_WEIGHT_CLASS[weight]}`}
    >
      {mode === null ? (
        <span aria-hidden className="inline-block h-4 w-[26px] shrink-0 rounded bg-bg-tertiary" />
      ) : (
        <ModeGlyph mode={mode} />
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden />
    </button>
  );
}
