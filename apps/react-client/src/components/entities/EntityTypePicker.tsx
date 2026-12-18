/**
 * `EntityTypePicker` — el selector de tipo único de la app (ADR-169 §7,
 * `Components.md` §8.10; ADR-250 §5, `Components.md` §13d.4).
 *
 * Va en cuatro lugares: la selección sobre el original y la lupa (los globos
 * «Agregar «X» como…»), «Agregar entidad» y «Cambiar tipo».
 *
 * - **Una grilla de tarjetas** (`role="radio"`) con borde, el ícono del tipo en
 *   su color y el nombre, que se levantan con el hover. La elegida lleva borde
 *   y fondo de acento y una tilde.
 * - **«Catálogo»**: los **doce** tipos base (`Custom` no se ofrece, ADR-224 §6).
 * - **«Tus tipos»**: los propios, con el ícono de etiqueta y una segunda línea.
 *   El borde es entero si el tipo está guardado y punteado si es solo de este
 *   documento, con su globo. **Sin tipos propios, la sección no se muestra.**
 * - **«Nuevo tipo de entidad»**, abajo, abre `NewTypePopover`, flotante sobre
 *   el botón. Al crear, el tipo se suma a «Tus tipos» y queda elegido.
 *
 * `role="radiogroup"` + `role="radio"` con `aria-checked`. Las flechas mueven la
 * elección entre los tipos (patrón WAI-ARIA de radio group): un solo tab stop, el
 * del elegido. «Nuevo tipo de entidad» se alcanza con `Tab`.
 */

import type { EntityTypeId } from "@anonly/anonymization-core";
import { CheckIcon, PlusIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { EntityTypeIcon } from "../common/EntityTypeIcon.js";

import {
  DOCUMENT_ONLY_TOOLTIP,
  PICKER_DOCUMENT_ONLY_CAPTION,
  PICKER_SAVED_CAPTION,
  SAVED_TYPE_TOOLTIP,
} from "./documentTypeCopy.js";
import { PICKER_TYPE_ORDER, typeSingular } from "./entityTypeLabels.js";
import { NewTypePopover } from "./NewTypePopover.js";
import { typeByArrow } from "./typeChoice.js";
import { userTypeDefinitions, type KnownUserType } from "./userTypes.js";

export interface EntityTypePickerProps {
  readonly value: EntityTypeId;
  readonly onChange: (type: EntityTypeId) => void;
  /** Tipo vigente: se muestra marcado "Actual" y no se puede elegir (`ChangeTypeDialog`). */
  readonly current?: EntityTypeId;
  /** Dos columnas en globos, tres en diálogos (`Components.md` §8.10). */
  readonly columns?: 2 | 3;
  /** Los tipos propios, con su marca de «solo de este documento». */
  readonly userTypes?: ReadonlyArray<KnownUserType>;
  /** Ofrece «Nuevo tipo de entidad» (ADR-250 §5). */
  readonly allowNewType?: boolean;
  readonly "aria-label"?: string;
  readonly "aria-labelledby"?: string;
}

const COLUMNS_CLASS: Readonly<Record<2 | 3, string>> = {
  2: "grid-cols-2",
  3: "grid-cols-2 sm:grid-cols-3",
};

export function EntityTypePicker({
  value,
  onChange,
  current,
  columns = 2,
  userTypes = [],
  allowNewType = false,
  ...aria
}: EntityTypePickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const newTypeButtonRef = useRef<HTMLButtonElement>(null);
  const [newTypeOpen, setNewTypeOpen] = useState(false);
  const definitions = userTypeDefinitions(userTypes);
  const selectable: ReadonlyArray<EntityTypeId> = [
    ...PICKER_TYPE_ORDER,
    ...userTypes.map((entry) => entry.definition.id),
  ].filter((type) => type !== current);
  // Un solo tab stop: el elegido, o el primero elegible si todavía no hay uno.
  const focusType = selectable.includes(value) ? value : selectable[0];

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = typeByArrow(selectable, value, step);
    if (next === undefined) return;
    onChange(next);
    containerRef.current?.querySelector<HTMLButtonElement>(`[data-entity-type="${next}"]`)?.focus();
  }

  function closeNewType(): void {
    setNewTypeOpen(false);
    newTypeButtonRef.current?.focus();
  }

  function card(type: EntityTypeId, own?: { readonly documentOnly: boolean }) {
    const isCurrent = type === current;
    const checked = type === value && !isCurrent;
    const caption =
      own === undefined
        ? null
        : own.documentOnly
          ? PICKER_DOCUMENT_ONLY_CAPTION
          : PICKER_SAVED_CAPTION;
    return (
      <button
        key={type}
        type="button"
        role="radio"
        aria-checked={checked}
        aria-disabled={isCurrent}
        disabled={isCurrent}
        data-entity-type={type}
        tabIndex={type === focusType ? 0 : -1}
        {...(own !== undefined
          ? { title: own.documentOnly ? DOCUMENT_ONLY_TOOLTIP : SAVED_TYPE_TOOLTIP }
          : {})}
        onClick={() => {
          if (!isCurrent) onChange(type);
        }}
        className={`flex ${own === undefined ? "h-9" : "h-11"} min-w-0 items-center gap-[9px] rounded-lg border px-2.5 text-left text-[13px] transition-[transform,box-shadow,border-color,background-color,filter] duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          own?.documentOnly === true ? "border-dashed" : ""
        } ${
          checked
            ? "border-accent bg-accent/10 font-semibold text-text-primary shadow-[0_0_0_1px_rgb(var(--color-accent))]"
            : isCurrent
              ? "cursor-default border-border bg-bg-primary text-text-secondary"
              : "border-border bg-bg-primary text-text-primary hover:-translate-y-px hover:border-border-strong hover:shadow-[0_3px_8px_rgba(17,24,39,.08)]"
        }`}
      >
        <EntityTypeIcon type={type} />
        <span className="flex min-w-0 flex-1 flex-col leading-4">
          <span className="truncate">{typeSingular(type, definitions)}</span>
          {caption !== null ? (
            <span className="truncate text-[11.5px] font-normal text-text-secondary">
              {caption}
            </span>
          ) : null}
        </span>
        {isCurrent ? (
          <span className="shrink-0 text-xs text-text-secondary">Actual</span>
        ) : checked ? (
          <CheckIcon aria-hidden className="h-4 w-4 shrink-0 text-accent" />
        ) : null}
      </button>
    );
  }

  return (
    <div className="flex flex-col rounded-[10px] border border-border bg-bg-secondary p-3">
      <div
        ref={containerRef}
        role="radiogroup"
        {...(aria["aria-label"] !== undefined ? { "aria-label": aria["aria-label"] } : {})}
        {...(aria["aria-labelledby"] !== undefined
          ? { "aria-labelledby": aria["aria-labelledby"] }
          : {})}
        onKeyDown={handleKeyDown}
        className="flex flex-col gap-3"
      >
        <section aria-label="Catálogo" className="flex flex-col gap-1.5">
          <h3 className="text-xs font-semibold text-text-secondary">Catálogo</h3>
          <div className={`grid gap-1.5 ${COLUMNS_CLASS[columns]}`}>
            {PICKER_TYPE_ORDER.map((type) => card(type))}
          </div>
        </section>
        {userTypes.length > 0 ? (
          <section aria-label="Tus tipos" className="flex flex-col gap-1.5">
            <h3 className="text-xs font-semibold text-text-secondary">Tus tipos</h3>
            <div className={`grid gap-1.5 ${COLUMNS_CLASS[columns]}`}>
              {userTypes.map((entry) =>
                card(entry.definition.id, { documentOnly: entry.documentOnly }),
              )}
            </div>
          </section>
        ) : null}
      </div>
      {allowNewType ? (
        <div className="relative -mx-3 mt-2.5 border-t border-border px-3 pt-2.5">
          {newTypeOpen ? (
            <NewTypePopover
              existing={definitions}
              onClose={closeNewType}
              onCreated={(id) => {
                onChange(id);
                setNewTypeOpen(false);
              }}
            />
          ) : null}
          <button
            ref={newTypeButtonRef}
            type="button"
            aria-expanded={newTypeOpen}
            onClick={() => setNewTypeOpen((open) => !open)}
            className={`flex h-[34px] w-full items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium text-accent hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              newTypeOpen ? "bg-accent/10" : ""
            }`}
          >
            <PlusIcon aria-hidden className="h-4 w-4" />
            Nuevo tipo de entidad
          </button>
        </div>
      ) : null}
    </div>
  );
}
