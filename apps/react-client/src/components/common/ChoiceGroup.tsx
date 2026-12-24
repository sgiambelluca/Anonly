/**
 * Una pregunta con sus opciones, para elegir una (`ui/Components.md` §6.2). La
 * usan `ConflictDialog` y la revisión de las palabras de un escaneo (§13e).
 */

import type { EntityTypeId } from "@anonly/anonymization-core";
import type { ReactNode } from "react";

import { EntityTypeIcon } from "./EntityTypeIcon.js";

/** La pregunta y sus opciones, en la misma caja gris de `EntityTypePicker`. */
export function ChoiceGroup({
  id,
  label,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="font-semibold text-text-secondary">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className="flex flex-col gap-0.5 rounded-lg border border-border bg-bg-tertiary p-1.5"
      >
        {children}
      </div>
    </div>
  );
}

export function ChoiceOption({
  name,
  value,
  checked,
  isCurrent,
  dotType,
  detail,
  onSelect,
  children,
}: {
  readonly name: string;
  readonly value: string;
  readonly checked: boolean;
  /** La opción que ya está aplicada. */
  readonly isCurrent: boolean;
  readonly dotType?: EntityTypeId;
  /** Segunda línea: el formato y su origen, en un conflicto entre formatos (ADR-229 §6). */
  readonly detail?: ReactNode;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}) {
  return (
    <label
      className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-text-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
        checked
          ? "border-accent bg-bg-primary font-semibold ring-2 ring-accent/15"
          : "border-transparent hover:border-border hover:bg-bg-primary"
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onSelect}
        className="sr-only"
      />
      {dotType !== undefined ? <EntityTypeIcon type={dotType} /> : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="break-words">{children}</span>
        {detail !== undefined ? (
          <span className="flex items-center gap-1.5 text-sm font-normal text-text-secondary">
            {detail}
          </span>
        ) : null}
      </span>
      {isCurrent ? <span className="shrink-0 font-normal text-text-secondary">Actual</span> : null}
      <span
        aria-hidden
        className={`h-3.5 w-3.5 shrink-0 rounded-full ${
          checked ? "border-4 border-accent" : "border-[1.5px] border-text-secondary/60"
        }`}
      />
    </label>
  );
}
