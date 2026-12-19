/**
 * Las piezas del formulario de un tipo propio que comparten `UserTypeDialog` y
 * el cuadro flotante «Nuevo tipo de entidad» de «Agregar entidad»
 * (`Components.md` §13d.3 y §13d.4, ADR-250 §4 y §5):
 *
 * - `TypeNameField`: «Nombre», sin ayuda fija. El contador `N/40` aparece
 *   adentro del campo desde los 32 caracteres; el error, recién después de
 *   escribir, en el espacio que ya hay debajo (no mueve nada, UX-10).
 * - `ReplacedByLine`: «Se reemplaza por [LEGAJO 01]», armado con el nombre.
 * - `SaveForLaterBox`: «Usarlo también en próximos documentos», con una línea
 *   de un renglón que dice qué pasa en cada estado. Marcada, la caja va en azul.
 *   No cambia de alto.
 *
 * `compact`: la medida del cuadro flotante de «Agregar entidad» (lienzo
 * `AgregarEntidadNuevoTipo`), un punto más chica. En un globo el cuadro mide
 * 332 px y la línea de la caja puede no entrar: se corta con «…» y el texto
 * entero queda en `title`, sin cambiar de alto (F-13).
 */

import { BookmarkIcon } from "lucide-react";
import type { KeyboardEvent } from "react";

import { Checkbox } from "../common/Checkbox.js";
import { fieldBorderClass } from "../common/fieldHintText.js";

import { saveBoxLine, TYPE_FORM_COPY, typeNameCounter } from "./userTypeForm.js";

export interface TypeNameFieldProps {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** El error del nombre, o `null`. */
  readonly error: string | null;
  readonly autoFocus?: boolean;
  readonly compact?: boolean;
  /** Enter adentro del campo: confirmar. */
  readonly onSubmit?: () => void;
}

export function TypeNameField({
  id,
  value,
  onChange,
  error,
  autoFocus = false,
  compact = false,
  onSubmit,
}: TypeNameFieldProps) {
  const counter = typeNameCounter(value);
  const hintId = `${id}-error`;
  return (
    <div className="flex flex-col">
      <label
        htmlFor={id}
        className={`mb-1.5 text-text-primary ${compact ? "text-[13px] font-medium" : "text-sm font-semibold"}`}
      >
        {TYPE_FORM_COPY.nameLabel}
      </label>
      <div className="relative">
        <input
          id={id}
          type="text"
          value={value}
          placeholder={TYPE_FORM_COPY.namePlaceholder}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error !== null}
          aria-describedby={hintId}
          autoFocus={autoFocus}
          autoComplete="off"
          {...(onSubmit !== undefined
            ? {
                onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  onSubmit();
                },
              }
            : {})}
          className={`${compact ? "h-[34px]" : "h-10"} w-full rounded-lg border ${fieldBorderClass(error !== null)} bg-bg-primary py-2 pl-3 ${
            counter !== null ? "pr-14" : "pr-3"
          } text-sm text-text-primary placeholder:text-text-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
        />
        {counter !== null ? (
          <span
            aria-live="polite"
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs tabular-nums text-text-secondary"
          >
            {counter}
          </span>
        ) : null}
      </div>
      {/* El espacio de abajo existe siempre: el error lo usa sin correr nada (dos renglones). */}
      <p id={hintId} role="alert" className="line-clamp-2 h-9 pt-1 text-xs leading-4 text-error">
        {error ?? ""}
      </p>
    </div>
  );
}

/** «Se reemplaza por [LEGAJO 01]» (ADR-250 §4); sin nombre, un guion largo. */
export function ReplacedByLine({
  token,
  compact = false,
}: {
  readonly token: string;
  readonly compact?: boolean;
}) {
  return (
    <div className={`flex min-w-0 items-center ${compact ? "gap-2" : "gap-2.5"}`}>
      <span className={`shrink-0 text-text-secondary ${compact ? "text-[13px]" : "text-sm"}`}>
        {TYPE_FORM_COPY.replacedBy}
      </span>
      <ReplacementTag token={token} />
    </div>
  );
}

/** Un reemplazo en monoespaciada, en su caja gris. */
export function ReplacementTag({ token }: { readonly token: string }) {
  return (
    <code className="min-w-0 truncate rounded-md bg-bg-tertiary px-[7px] py-0.5 font-mono text-[12.5px] text-text-primary">
      {token}
    </code>
  );
}

export interface SaveForLaterBoxProps {
  readonly id: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly compact?: boolean;
}

export function SaveForLaterBox({
  id,
  checked,
  onCheckedChange,
  compact = false,
}: SaveForLaterBoxProps) {
  return (
    <div
      className={`rounded-[10px] border ${compact ? "px-3 py-2.5" : "px-3.5 py-3"} transition-colors ${
        checked ? "border-accent bg-accent/[.06]" : "border-border bg-bg-secondary"
      }`}
    >
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        label={
          <span className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <span
                className={`font-semibold text-text-primary ${compact ? "text-[13px]" : "text-sm"}`}
              >
                {TYPE_FORM_COPY.saveTitle}
              </span>
              {/* Alto fijo: los dos textos ocupan lo mismo (F-13). */}
              <span
                title={saveBoxLine(checked)}
                className={`truncate text-text-secondary ${
                  compact
                    ? "h-[17px] text-[12.5px] leading-[17px]"
                    : "h-[18px] text-[13px] leading-[18px]"
                }`}
              >
                {saveBoxLine(checked)}
              </span>
            </span>
            <BookmarkIcon
              aria-hidden
              className={`mt-0.5 h-4 w-4 shrink-0 ${checked ? "text-accent" : "text-text-secondary"}`}
            />
          </span>
        }
      />
    </div>
  );
}
