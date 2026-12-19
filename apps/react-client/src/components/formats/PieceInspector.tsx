/**
 * `PieceInspector` — el ajuste de la pieza elegida (`Components.md` §13b.5,
 * ADR-228 §4), como en el lienzo de ADR-250 §7.
 *
 * Mide siempre 172 px: cambiar de pieza no mueve nada de lo que está debajo
 * (`UX_Guidelines.md` §11b.18). Arriba dice qué pieza es («Pieza 2 · Separador»)
 * y tiene ‹ y › para moverla (la alternativa por teclado al arrastre,
 * `UX_Guidelines.md` §11b.6) y el tacho para borrarla, botones de ícono con su
 * `aria-label` (`Components.md` §13d.6). Va pegado debajo de la tira, en la
 * misma caja: una flechita lo une con la pieza elegida.
 */

import { FORMAT_MAX_REPEAT, FORMAT_MAX_TEXT, type FormatPiece } from "@anonly/anonymization-core";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  MinusIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Checkbox } from "../common/Checkbox.js";

import {
  BUILDER_COPY,
  charsKindOf,
  describeOptionalInside,
  isExactly,
  pieceHeadingParts,
  SEPARATOR_OPTIONS,
  stepExactly,
  stepMax,
  stepMin,
  toExactMode,
  toggleSeparator,
  toRangeMode,
  withCharsCase,
  withCharsKind,
  type CharsKind,
  type CharsPiece,
  type PiecePath,
} from "./formatBuilderModel.js";

/** Lo que conviene escribir en un texto fijo (ADR-250 §7, `UX_Guidelines.md` §11b.9). */
export const SAVED_TEXT_NOTICE = "Usá un texto general, como «HC-» o «LEG».";

export const INSPECTOR_COPY = {
  textRule: "Tiene que estar escrito igual. Se tapa junto con el dato.",
  textPlaceholder: "Por ejemplo, LEG",
  separatorsNone: "Elegí al menos uno.",
  separatorsMany: "Podés elegir varios: cualquiera de ellos cuenta.",
  optionalHint: "Sumale piezas con el «+» de adentro de la caja, o arrastralas hasta ella.",
} as const;

const ICON_BUTTON =
  "flex h-7 w-7 items-center justify-center rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

/** Lo que el lienzo deja a la izquierda de los controles: 96 px de rótulo y 12 de espacio. */
const INDENT = "pl-[108px]";

export interface PieceInspectorProps {
  /** La pieza elegida; `null` = ninguna. */
  readonly piece: FormatPiece | null;
  /** Dónde está la pieza elegida y cuántas piezas tiene su variante: para el título. */
  readonly path: PiecePath | null;
  readonly variantLength: number;
  readonly canMoveLeft: boolean;
  readonly canMoveRight: boolean;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onDelete: () => void;
  readonly onChange: (piece: FormatPiece) => void;
}

const KIND_OPTIONS: ReadonlyArray<{
  readonly kind: CharsKind;
  readonly label: string;
  readonly glyph: string;
}> = [
  { kind: "digit", label: "Dígitos", glyph: "0–9" },
  { kind: "letter", label: "Letras", glyph: "Aa" },
  { kind: "alnum", label: "Letras o dígitos", glyph: "A1" },
];

const CASE_OPTIONS: ReadonlyArray<{
  readonly value: "letter" | "upper" | "lower";
  readonly label: string;
}> = [
  { value: "letter", label: "Mayúsculas o minúsculas" },
  { value: "upper", label: "Solo MAYÚSCULAS" },
  { value: "lower", label: "Solo minúsculas" },
];

/** Una fila del ajuste: el rótulo de 96 px a la izquierda y los controles a su derecha. */
function InspectorRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid min-h-8 grid-cols-[96px_minmax(0,1fr)] items-center gap-x-3">
      <span className="text-xs font-semibold text-text-secondary">{label}</span>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  );
}

interface SegmentOption {
  readonly key: string;
  readonly label: string;
  readonly glyph?: string;
  readonly on: boolean;
  readonly onPick: () => void;
}

/** Opciones excluyentes en una tira gris, la elegida en blanco (`role="radiogroup"`). */
function Segmented({
  label,
  options,
}: {
  readonly label: string;
  readonly options: ReadonlyArray<SegmentOption>;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex shrink-0 gap-0.5 rounded-lg bg-bg-tertiary p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          role="radio"
          aria-checked={option.on}
          onClick={option.onPick}
          className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            option.on
              ? "bg-bg-primary font-semibold text-text-primary shadow-[0_1px_2px_rgba(17,24,39,0.1)]"
              : "text-text-secondary hover:text-text-primary"
          }`}
        >
          {option.glyph !== undefined ? (
            <code aria-hidden className="font-mono text-[11px] font-semibold">
              {option.glyph}
            </code>
          ) : null}
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Un número con sus botones − y +, en una caja de 30 px. */
function Stepper({
  value,
  minusLabel,
  plusLabel,
  onMinus,
  onPlus,
}: {
  readonly value: number;
  readonly minusLabel: string;
  readonly plusLabel: string;
  readonly onMinus: () => void;
  readonly onPlus: () => void;
}) {
  const buttonClass =
    "flex h-7 w-7 items-center justify-center text-text-secondary hover:bg-bg-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
  return (
    <span className="inline-flex h-[30px] shrink-0 items-center rounded-lg border border-border bg-bg-primary">
      <button
        type="button"
        aria-label={minusLabel}
        onClick={onMinus}
        className={`${buttonClass} rounded-l-[7px]`}
      >
        <MinusIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span className="min-w-[26px] text-center text-[13px] font-semibold tabular-nums text-text-primary">
        {value}
      </span>
      <button
        type="button"
        aria-label={plusLabel}
        onClick={onPlus}
        className={`${buttonClass} rounded-r-[7px]`}
      >
        <PlusIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
    </span>
  );
}

function CharsEditor({
  piece,
  onChange,
}: {
  readonly piece: CharsPiece;
  readonly onChange: (piece: FormatPiece) => void;
}) {
  const kind = charsKindOf(piece.charClass);
  const exactly = isExactly(piece);
  return (
    <>
      <InspectorRow label="Qué va">
        <Segmented
          label="Qué va"
          options={KIND_OPTIONS.map((option) => ({
            key: option.kind,
            label: option.label,
            glyph: option.glyph,
            on: kind === option.kind,
            onPick: () => onChange(withCharsKind(piece, option.kind)),
          }))}
        />
      </InspectorRow>

      <InspectorRow label="Cuántos">
        <Segmented
          label="Cantidad"
          options={[
            {
              key: "exactly",
              label: "Exactamente",
              on: exactly,
              onPick: () => onChange(toExactMode(piece)),
            },
            {
              key: "range",
              label: "Entre",
              on: !exactly,
              onPick: () => onChange(toRangeMode(piece, FORMAT_MAX_REPEAT)),
            },
          ]}
        />
        {exactly ? (
          <Stepper
            value={piece.max}
            minusLabel="Uno menos"
            plusLabel="Uno más"
            onMinus={() => onChange(stepExactly(piece, -1, FORMAT_MAX_REPEAT))}
            onPlus={() => onChange(stepExactly(piece, 1, FORMAT_MAX_REPEAT))}
          />
        ) : (
          <>
            <Stepper
              value={piece.min}
              minusLabel="Mínimo, uno menos"
              plusLabel="Mínimo, uno más"
              onMinus={() => onChange(stepMin(piece, -1))}
              onPlus={() => onChange(stepMin(piece, 1))}
            />
            <span className="text-[13px] text-text-secondary">a</span>
            <Stepper
              value={piece.max}
              minusLabel="Máximo, uno menos"
              plusLabel="Máximo, uno más"
              onMinus={() => onChange(stepMax(piece, -1, FORMAT_MAX_REPEAT))}
              onPlus={() => onChange(stepMax(piece, 1, FORMAT_MAX_REPEAT))}
            />
          </>
        )}
      </InspectorRow>

      {kind === "letter" ? (
        <InspectorRow label="Escritas">
          <Segmented
            label="Mayúsculas o minúsculas"
            options={CASE_OPTIONS.map((option) => ({
              key: option.value,
              label: option.label,
              on: piece.charClass === option.value,
              onPick: () => onChange(withCharsCase(piece, option.value)),
            }))}
          />
        </InspectorRow>
      ) : null}
    </>
  );
}

export function PieceInspector({
  piece,
  path,
  variantLength,
  canMoveLeft,
  canMoveRight,
  onMove,
  onDelete,
  onChange,
}: PieceInspectorProps) {
  const empty = piece === null || path === null;
  return (
    <section
      aria-label="Ajuste de la pieza"
      // Sin borde propio: es la mitad de abajo de la caja de la tira (`FormatBuilderDialog`).
      className="flex h-[172px] shrink-0 flex-col gap-2 rounded-b-[9px] bg-bg-primary px-3.5 py-3"
    >
      {empty ? (
        <p className="m-auto max-w-[36rem] text-center text-[13px] text-text-secondary">
          {variantLength === 0 ? BUILDER_COPY.noPieces : BUILDER_COPY.noPieceSelected}
        </p>
      ) : (
        <>
          <div className="flex h-7 shrink-0 items-center gap-2">
            <span className="text-[13px] font-semibold text-text-primary">
              {pieceHeadingParts(path, piece).title}
            </span>
            <span className="text-[13px] text-text-secondary">
              {pieceHeadingParts(path, piece).name}
            </span>
            <span className="flex-1" />
            <button
              type="button"
              aria-label="Mover a la izquierda"
              title="Mover a la izquierda"
              disabled={!canMoveLeft}
              onClick={() => onMove(-1)}
              className={ICON_BUTTON}
            >
              <ChevronLeftIcon className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Mover a la derecha"
              title="Mover a la derecha"
              disabled={!canMoveRight}
              onClick={() => onMove(1)}
              className={ICON_BUTTON}
            >
              <ChevronRightIcon className="h-4 w-4" aria-hidden />
            </button>
            {/* El mismo nombre en las dos: «Borrar pieza» (`Components.md` §13d.9). */}
            <button
              type="button"
              aria-label="Borrar pieza"
              title="Borrar pieza"
              onClick={onDelete}
              className={`${ICON_BUTTON} hover:!text-error`}
            >
              <Trash2Icon className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {piece.kind === "chars" ? <CharsEditor piece={piece} onChange={onChange} /> : null}

          {piece.kind === "separator" ? (
            <>
              <InspectorRow label="Cuáles admite">
                <div role="group" aria-label="Cuáles admite" className="flex gap-1.5">
                  {SEPARATOR_OPTIONS.map((option) => {
                    const on = piece.chars.includes(option.char);
                    return (
                      <button
                        key={option.char}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          onChange({ ...piece, chars: toggleSeparator(piece.chars, option.char) })
                        }
                        className={`inline-flex h-[30px] items-center gap-1.5 rounded-[7px] border px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          on
                            ? "border-accent bg-accent/10 text-accent"
                            : "border-border bg-bg-primary text-text-primary hover:border-border-strong hover:bg-bg-secondary"
                        }`}
                      >
                        <code aria-hidden className="font-mono text-[15px] font-semibold">
                          {option.char === " " ? "␣" : option.char}
                        </code>
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </InspectorRow>
              <div className={INDENT}>
                <Checkbox
                  checked={piece.optional}
                  onCheckedChange={(optional) => onChange({ ...piece, optional })}
                  label={BUILDER_COPY.separatorOptional(piece.chars[0] ?? "-")}
                />
              </div>
              <p
                className={`${INDENT} text-xs ${piece.chars.length === 0 ? "text-error" : "text-text-secondary"}`}
              >
                {piece.chars.length === 0
                  ? INSPECTOR_COPY.separatorsNone
                  : INSPECTOR_COPY.separatorsMany}
              </p>
            </>
          ) : null}

          {piece.kind === "text" ? (
            <>
              <InspectorRow label="Texto">
                <input
                  type="text"
                  value={piece.value}
                  maxLength={FORMAT_MAX_TEXT}
                  aria-label="Texto fijo"
                  placeholder={INSPECTOR_COPY.textPlaceholder}
                  onChange={(event) => onChange({ ...piece, value: event.target.value })}
                  className="h-8 w-[220px] rounded-lg border border-border bg-bg-primary px-3 font-mono text-sm text-text-primary placeholder:text-text-secondary focus-visible:border-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/15"
                />
                <span className="text-xs text-text-secondary">
                  {piece.value.length}/{FORMAT_MAX_TEXT}
                </span>
              </InspectorRow>
              <p className={`${INDENT} text-xs text-text-secondary`}>{INSPECTOR_COPY.textRule}</p>
              <p className={`${INDENT} flex items-center gap-1.5 text-xs text-text-secondary`}>
                <InfoIcon className="h-[13px] w-[13px] shrink-0" aria-hidden />
                {SAVED_TEXT_NOTICE}
              </p>
            </>
          ) : null}

          {piece.kind === "optional" ? (
            // Se suma con el «+» de adentro de la caja, en la tira: ahí se ve dónde cae.
            <>
              <p className="mt-1 text-[13px] leading-normal text-text-primary">
                {describeOptionalInside(piece.pieces)}
              </p>
              <p className="text-[13px] leading-normal text-text-secondary">
                {INSPECTOR_COPY.optionalHint}
              </p>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
