/** Las opciones de numerar, marcar y separar un PDF (ADR-272 §2 a §4). */

import type { PdfNumbering } from "@anonly/anonymization-core";
import { PlusIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import { pickMarkImage, setPdfOptions } from "../../core-adapter/fileTools.js";
import { useConvertStore } from "../../store/convert.store.js";
import { Checkbox } from "../common/Checkbox.js";
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";

import {
  ColorRow,
  Choices,
  Field,
  FIELD,
  FontRow,
  Heading,
  INPUT,
  OptionText,
  PagesRow,
  Row,
  Segments,
} from "./optionControls.js";
import {
  nextRange,
  NUMBER_MARGINS,
  NUMBER_TEMPLATES,
  parsePages,
  parseRange,
  partsByPage,
  splitFor,
  WATERMARK_MAX_CHARS,
  type TypedRange,
} from "./pageTools.js";
import { partColor } from "./partColor.js";

const SOFT =
  "inline-flex min-h-9 items-center gap-1.5 self-start rounded-lg bg-accent/10 px-3 text-sm font-semibold text-accent transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/** Con varios PDF, las páginas que se escriben tienen que estar en alguno. */
const useMostPages = () =>
  useConvertStore((state) =>
    Math.max(0, ...state.files.map((file) => file.opened?.pageCount ?? 0)),
  );

// ─── Separar ───

export function Split() {
  const options = useConvertStore((state) => state.pdf);
  const sizeCuts = useConvertStore((state) => state.sizeCuts);
  const pageCount = useConvertStore((state) => state.pages.length);
  const { splitBy, splitMegas, splitEvery, joinRanges } = options;
  const split = splitFor(options, pageCount);
  const parts = new Set(partsByPage(split, sizeCuts, pageCount).flat()).size;
  const outputs = split?.by === "ranges" ? (joinRanges ? 1 : split.ranges.length) : parts;
  const summary =
    splitBy === "size" && split !== null && sizeCuts === null
      ? "Calculando las partes…"
      : splitBy !== "cuts" && split === null
        ? "Falta completar las páginas"
        : outputs === 1
          ? "Sale 1 PDF"
          : `Salen ${outputs} PDF`;
  return (
    <>
      <Choices
        legend="Dónde separar"
        choices={[
          {
            value: "cuts",
            label: "Donde vos marques",
            detail: "Tocá entre dos páginas para cortar ahí.",
          },
          {
            value: "ranges",
            label: "Por rangos",
            detail: "Elegís qué páginas salen; las demás quedan afuera.",
          },
          {
            value: "every",
            label: "Cada tantas páginas",
            detail: "Con 1, sale un archivo por página.",
          },
          {
            value: "size",
            label: "Por peso",
            detail: "Para un correo o una página que limita el tamaño.",
          },
        ]}
        value={splitBy}
        onChange={(value) => setPdfOptions({ splitBy: value })}
      />
      {splitBy === "ranges" ? <Ranges pageCount={pageCount} /> : null}
      {splitBy === "every" ? (
        <Field label="Páginas por parte">
          <input
            type="number"
            min="1"
            value={splitEvery}
            onChange={(event) => setPdfOptions({ splitEvery: event.target.value })}
            className={FIELD}
          />
        </Field>
      ) : null}
      {splitBy === "size" ? (
        <Field label="Megas por parte, como máximo">
          <input
            type="number"
            min="0.1"
            step="any"
            value={splitMegas}
            onChange={(event) => setPdfOptions({ splitMegas: event.target.value })}
            className={FIELD}
          />
        </Field>
      ) : null}
      <div className="border-t border-border pt-3 text-sm" aria-live="polite">
        <p className="font-semibold text-text-primary">{summary}</p>
        <p className="text-text-secondary">
          {splitBy !== "ranges"
            ? "Cada color es un archivo."
            : joinRanges
              ? "Con las páginas de todos los rangos, en este orden."
              : "Uno por rango. Las páginas apagadas no salen."}
        </p>
      </div>
    </>
  );
}

function Ranges({ pageCount }: { readonly pageCount: number }) {
  const { ranges, joinRanges } = useConvertStore((state) => state.pdf);
  const change = (at: number, patch: Partial<TypedRange>) =>
    setPdfOptions({
      ranges: ranges.map((range, i) => (i === at ? { ...range, ...patch } : range)),
    });
  return (
    <section aria-label="Rangos" className="flex flex-col gap-3 text-sm text-text-primary">
      {ranges.map((range, i) => {
        const valid = parseRange(range, pageCount);
        const count = valid === null ? 0 : valid.to - valid.from + 1;
        const end = (side: keyof TypedRange, label: string) => (
          <input
            type="number"
            min="1"
            max={pageCount}
            aria-label={`Rango ${i + 1}, ${label}`}
            value={range[side]}
            onChange={(event) => change(i, { [side]: event.target.value })}
            className={`${INPUT} !w-[68px] shrink-0`}
          />
        );
        return (
          <div key={i} className="flex items-center gap-2">
            <span
              aria-hidden
              className="h-6 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: partColor(joinRanges ? 0 : i) }}
            />
            De la
            {end("from", "desde")}a la
            {end("to", "hasta")}
            <span className="flex-1 truncate text-text-secondary">
              {count === 0
                ? `Hay ${pageCount} páginas`
                : count === 1
                  ? "1 página"
                  : `${count} páginas`}
            </span>
            {ranges.length === 1 ? null : (
              <IconButton
                label={`Sacar el rango ${i + 1}`}
                onClick={() => setPdfOptions({ ranges: ranges.filter((_, at) => at !== i) })}
              >
                <XIcon className="h-4 w-4" aria-hidden />
              </IconButton>
            )}
          </div>
        );
      })}
      <button
        type="button"
        className={SOFT}
        onClick={() => setPdfOptions({ ranges: [...ranges, nextRange(ranges, pageCount)] })}
      >
        <PlusIcon className="h-4 w-4" aria-hidden />
        Otro rango
      </button>
      {ranges.length === 1 ? null : (
        <Checkbox
          checked={joinRanges}
          onCheckedChange={(checked) => setPdfOptions({ joinRanges: checked })}
          label={<OptionText label="Juntar los rangos en un solo PDF" />}
        />
      )}
    </section>
  );
}

// ─── Numerar ───

const SPOTS: ReadonlyArray<{
  readonly at: Pick<PdfNumbering, "vertical" | "horizontal">;
  readonly label: string;
  readonly place: string;
}> = [
  {
    at: { vertical: "top", horizontal: "left" },
    label: "Arriba, a la izquierda",
    place: "left-1.5 top-1.5",
  },
  {
    at: { vertical: "top", horizontal: "center" },
    label: "Arriba, al centro",
    place: "left-1/2 top-1.5 -translate-x-1/2",
  },
  {
    at: { vertical: "top", horizontal: "right" },
    label: "Arriba, a la derecha",
    place: "right-1.5 top-1.5",
  },
  {
    at: { vertical: "bottom", horizontal: "left" },
    label: "Abajo, a la izquierda",
    place: "bottom-1.5 left-1.5",
  },
  {
    at: { vertical: "bottom", horizontal: "center" },
    label: "Abajo, al centro",
    place: "bottom-1.5 left-1/2 -translate-x-1/2",
  },
  {
    at: { vertical: "bottom", horizontal: "right" },
    label: "Abajo, a la derecha",
    place: "bottom-1.5 right-1.5",
  },
];

export function Numbering() {
  const options = useConvertStore((state) => state.pdf);
  const pageCount = useMostPages();
  const { numberAt } = options;
  const chosen = (at: typeof numberAt) =>
    at.vertical === numberAt.vertical && at.horizontal === numberAt.horizontal;
  return (
    <>
      <section className="grid grid-cols-[132px_1fr] gap-x-5">
        <div className="flex flex-col gap-2">
          <Heading>Dónde va</Heading>
          <div
            role="group"
            aria-label="Dónde va el número"
            className="relative h-[156px] w-[132px] rounded-md border border-border bg-bg-primary"
          >
            {SPOTS.map(({ at, label, place }) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={chosen(at)}
                onClick={() =>
                  setPdfOptions({
                    numberAt: at,
                    // En el centro no hay lado de afuera.
                    ...(at.horizontal === "center" ? { facing: false } : {}),
                  })
                }
                className={`absolute h-7 w-8 rounded-md text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${place} ${
                  chosen(at)
                    ? "bg-accent text-accent-foreground"
                    : "text-text-secondary hover:bg-bg-tertiary"
                }`}
              >
                1
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Heading>Qué dice</Heading>
          <Segments
            stacked
            label="Qué dice"
            choices={NUMBER_TEMPLATES.map((template) => ({
              value: template,
              label: template.replace("{n}", "1").replace("{total}", String(pageCount)),
            }))}
            value={options.numberTemplate}
            onChange={(numberTemplate) => setPdfOptions({ numberTemplate })}
          />
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <Row label="Margen">
          <Segments
            label="Margen"
            choices={NUMBER_MARGINS}
            value={options.numberMargin}
            onChange={(numberMargin) => setPdfOptions({ numberMargin })}
          />
        </Row>
        <FontRow
          font={options.numberFont}
          size={options.numberSize}
          onFont={(numberFont) => setPdfOptions({ numberFont })}
          onSize={(numberSize) => setPdfOptions({ numberSize })}
        />
        <ColorRow
          value={options.numberColor}
          onChange={(numberColor) => setPdfOptions({ numberColor })}
        />
        <PagesRow
          typed={options.numberPages}
          invalid={
            options.numberPages !== null && parsePages(options.numberPages, pageCount) === null
          }
          onChange={(numberPages) => setPdfOptions({ numberPages })}
        />
        <Row label="Empezar en">
          <input
            type="number"
            min="0"
            aria-label="Empezar en"
            value={options.numberFirst}
            onChange={(event) => setPdfOptions({ numberFirst: event.target.value })}
            className={`${INPUT} !w-24`}
          />
        </Row>
      </section>
      <Checkbox
        checked={options.facing}
        onCheckedChange={(facing) =>
          setPdfOptions({
            facing,
            ...(facing && numberAt.horizontal === "center"
              ? { numberAt: { ...numberAt, horizontal: "right" } }
              : {}),
          })
        }
        label={
          <OptionText
            label="Es para imprimir doble faz"
            detail="El número queda siempre del lado de afuera de la hoja."
          />
        }
      />
    </>
  );
}

// ─── Marca de agua ───

export function Watermark() {
  const options = useConvertStore((state) => state.pdf);
  const pageCount = useMostPages();
  // La foto de un escaneo tapa lo que se ponga debajo.
  const scanned = useConvertStore((state) =>
    state.files.some((file) => (file.opened?.textlessPages ?? 0) > 0),
  );
  const withText = options.markWith === "text";
  return (
    <>
      <div className="flex">
        <Segments
          label="Qué va de marca"
          choices={[
            { value: "text", label: "Un texto" },
            { value: "image", label: "Una imagen" },
          ]}
          value={options.markWith}
          onChange={(markWith) => setPdfOptions({ markWith })}
        />
      </div>
      {withText ? (
        <input
          type="text"
          aria-label="Texto de la marca"
          maxLength={WATERMARK_MAX_CHARS}
          value={options.markText}
          onChange={(event) => setPdfOptions({ markText: event.target.value })}
          className={INPUT}
        />
      ) : (
        <MarkImage />
      )}
      <section className="flex flex-col gap-3">
        <Row label="Orientación">
          <Segments
            label="Orientación"
            choices={[
              { value: "diagonal", label: "Diagonal" },
              { value: "horizontal", label: "Horizontal" },
              { value: "vertical", label: "Vertical" },
            ]}
            value={options.markDirection}
            onChange={(markDirection) => setPdfOptions({ markDirection })}
          />
        </Row>
        <Row label="Dónde va">
          <Segments
            label="Dónde va"
            choices={[
              { value: false, label: "Una vez" },
              { value: true, label: "Repetida" },
            ]}
            value={options.markRepeat}
            onChange={(markRepeat) => setPdfOptions({ markRepeat })}
          />
        </Row>
        <Percent
          label="Tamaño"
          min={20}
          value={options.markSize}
          onChange={(markSize) => setPdfOptions({ markSize })}
        />
        <Percent
          label="Se ve"
          name="Cuánto se ve la marca"
          min={5}
          value={options.markOpacity}
          onChange={(markOpacity) => setPdfOptions({ markOpacity })}
        />
        {withText ? (
          <ColorRow
            value={options.markColor}
            onChange={(markColor) => setPdfOptions({ markColor })}
          />
        ) : null}
        <Row label="Capa">
          <Segments
            label="Capa"
            choices={[
              { value: "above", label: "Encima del texto" },
              { value: "below", label: "Debajo" },
            ]}
            value={options.markLayer}
            onChange={(markLayer) => setPdfOptions({ markLayer })}
          />
        </Row>
        {options.markLayer === "below" && scanned ? (
          <p className="text-[13px] leading-[18px] text-text-secondary">
            En las páginas escaneadas no se va a ver: la foto ocupa toda la hoja.
          </p>
        ) : null}
        <PagesRow
          typed={options.markPages}
          invalid={options.markPages !== null && parsePages(options.markPages, pageCount) === null}
          onChange={(markPages) => setPdfOptions({ markPages })}
        />
      </section>
    </>
  );
}

function Percent({
  label,
  name = label,
  min,
  value,
  onChange,
}: {
  readonly label: string;
  /** Para el lector de pantalla, si el de la vista solo no alcanza. */
  readonly name?: string;
  readonly min: number;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  return (
    <Row label={label}>
      <input
        type="range"
        aria-label={name}
        aria-valuetext={`${value} %`}
        min={min}
        max={100}
        step={5}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-8 min-w-0 flex-1 cursor-pointer accent-accent"
      />
      <span className="w-12 text-right tabular-nums text-text-secondary">{value} %</span>
    </Row>
  );
}

function MarkImage() {
  const image = useConvertStore((state) => state.pdf.markImage);
  const inputRef = useRef<HTMLInputElement>(null);

  async function pick(file: File): Promise<void> {
    if (await pickMarkImage(file)) return;
    showToast({ title: `No se pudo leer ${file.name}`, tone: "error" });
  }

  return (
    <div className="flex min-h-[38px] items-center gap-3 text-sm">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        data-mark-image
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void pick(file);
        }}
      />
      {image === null ? null : (
        <>
          <img
            src={image.url}
            alt=""
            className="h-10 w-14 rounded-md border border-border bg-white object-contain p-0.5"
          />
          <span className="min-w-0 flex-1 truncate text-text-primary" title={image.name}>
            {image.name}
          </span>
        </>
      )}
      <button type="button" className={SOFT} onClick={() => inputRef.current?.click()}>
        {image === null ? "Elegir la imagen" : "Cambiarla"}
      </button>
    </div>
  );
}
