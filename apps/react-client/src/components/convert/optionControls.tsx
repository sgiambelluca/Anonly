/** Los controles con que se arman las opciones de cada acción (ADR-257 §2 y ADR-272). */

import type { PdfFontFamily } from "@anonly/anonymization-core";
import { useId, type ReactNode } from "react";

import { Select } from "../common/Select.js";

import { DRAW_COLORS, DRAW_FONTS, FONT_SIZES } from "./drawStyle.js";

/** Una caja de texto, sola o al lado de su nombre. */
export const INPUT =
  "h-[38px] w-full rounded-lg border border-border bg-bg-primary px-3 text-sm font-normal text-text-primary focus:outline-none focus:ring-2 focus:ring-accent";
/** La que va debajo de su nombre. */
export const FIELD = `mt-1.5 ${INPUT}`;

export interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly detail?: string;
}

export function Choices<T extends string>({
  legend,
  choices,
  value,
  onChange,
}: {
  readonly legend: string;
  readonly choices: ReadonlyArray<Choice<T>>;
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="sr-only">{legend}</legend>
      {choices.map((choice) => (
        <label key={choice.value} className="flex items-start gap-2.5 text-sm">
          <input
            type="radio"
            name={legend}
            checked={value === choice.value}
            onChange={() => onChange(choice.value)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
          />
          <OptionText label={choice.label} detail={choice.detail} />
        </label>
      ))}
    </fieldset>
  );
}

export function OptionText({
  label,
  detail,
}: {
  readonly label: string;
  readonly detail?: string | undefined;
}) {
  return (
    <span>
      <span className="block font-medium text-text-primary">{label}</span>
      {detail === undefined ? null : (
        <span className="block text-[13px] leading-[18px] text-text-secondary">{detail}</span>
      )}
    </span>
  );
}

export function Field({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <label className="block text-sm font-medium text-text-primary">
      {label}
      {children}
    </label>
  );
}

/** Su nombre a la izquierda y el control a la derecha. El control lleva su propio nombre accesible. */
export function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[92px_1fr] items-center gap-x-3 text-sm text-text-primary">
      <span aria-hidden>{label}</span>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  );
}

export function Heading({ children }: { readonly children: ReactNode }) {
  return <h3 className="text-sm font-semibold text-text-primary">{children}</h3>;
}

/** Pocas opciones cortas, todas a la vista. */
export function Segments<T extends string | number | boolean>({
  label,
  choices,
  value,
  onChange,
  stacked = false,
}: {
  readonly label: string;
  readonly choices: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly stacked?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`flex min-w-0 flex-1 gap-0.5 rounded-[9px] bg-bg-tertiary p-0.5 ${stacked ? "flex-col" : ""}`}
    >
      {choices.map((choice) => (
        <button
          key={String(choice.value)}
          type="button"
          aria-pressed={choice.value === value}
          onClick={() => onChange(choice.value)}
          className={`min-h-8 flex-1 whitespace-nowrap rounded-[7px] px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            stacked ? "px-3 text-left" : ""
          } ${
            choice.value === value
              ? "bg-bg-primary text-text-primary shadow-sm"
              : "text-text-secondary hover:text-text-primary"
          }`}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}

export function ColorRow<T extends string>({
  value,
  onChange,
}: {
  readonly value: T;
  readonly onChange: (hex: (typeof DRAW_COLORS)[number]["hex"]) => void;
}) {
  return (
    <Row label="Color">
      <div role="group" aria-label="Color" className="flex gap-2.5">
        {DRAW_COLORS.map(({ name, hex }) => (
          <button
            key={hex}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={value === hex}
            onClick={() => onChange(hex)}
            className="h-7 w-7 rounded-full border border-border outline-2 outline-offset-2 outline-accent focus-visible:outline aria-pressed:outline"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
    </Row>
  );
}

export function FontRow({
  font,
  size,
  onFont,
  onSize,
  children,
}: {
  readonly font: PdfFontFamily;
  readonly size: number;
  readonly onFont: (font: PdfFontFamily) => void;
  readonly onSize: (size: number) => void;
  readonly children?: ReactNode;
}) {
  // Un texto estirado con el mouse puede quedar en una medida que no está en la lista.
  const shown = Math.round(size);
  const sizes = [...new Set([...FONT_SIZES, shown])].sort((a, b) => a - b);
  return (
    <Row label="Letra">
      <Select aria-label="Letra" value={font} options={DRAW_FONTS} onChange={onFont} />
      <Select
        aria-label="Tamaño de la letra"
        value={String(shown)}
        options={sizes.map((option) => ({ value: String(option), label: String(option) }))}
        onChange={(value) => onSize(Number(value))}
      />
      {children}
    </Row>
  );
}

/** Todas las páginas, o las que se escriban. */
export function PagesRow({
  typed,
  invalid,
  onChange,
}: {
  readonly typed: string | null;
  readonly invalid: boolean;
  readonly onChange: (typed: string | null) => void;
}) {
  const hint = useId();
  const wrong = invalid && typed !== null && typed.trim() !== "";
  return (
    <div className="flex flex-col gap-1.5">
      <Row label="Páginas">
        <Select
          aria-label="Qué páginas"
          value={typed === null ? "all" : "some"}
          options={[
            { value: "all", label: "Todas" },
            { value: "some", label: "Solo algunas" },
          ]}
          onChange={(value) => onChange(value === "all" ? null : "")}
        />
        {typed === null ? null : (
          <input
            type="text"
            aria-label="Cuáles"
            aria-invalid={wrong}
            aria-describedby={wrong ? hint : undefined}
            placeholder="1-3, 8"
            value={typed}
            onChange={(event) => onChange(event.target.value)}
            className={INPUT}
          />
        )}
      </Row>
      {wrong ? (
        <p
          id={hint}
          role="status"
          className="pl-[104px] text-[13px] leading-[18px] text-text-secondary"
        >
          Escribí páginas que estén en el PDF, por ejemplo «1-3, 8».
        </p>
      ) : null}
    </div>
  );
}
