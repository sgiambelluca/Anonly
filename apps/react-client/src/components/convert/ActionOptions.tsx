/**
 * Las opciones de cada acción (ADR-257 §2 y §5, ADR-258 §5 y §10). Van en el
 * panel derecho, entre el título y el botón.
 */

import type { ImagePdfOptions, OpenedFile } from "@anonly/anonymization-core";
import { CheckIcon, PlusIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { insertPagesFrom, setPdfOptions, undoPages } from "../../core-adapter/fileTools.js";
import { useConvertStore } from "../../store/convert.store.js";
import { Checkbox } from "../common/Checkbox.js";
import { Select } from "../common/Select.js";
import { showToast } from "../common/toast.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { SECONDARY } from "./buttons.js";
import { CompareOptions } from "./CompareOptions.js";
import {
  CLEANED,
  EXCEL_FITS,
  EXCEL_SHEETS,
  kindsOf,
  officeOptionsFor,
  pageCountLabel,
  WORD_ADVICE,
  type ConvertActionId,
} from "./convertModel.js";
import { FillOptions } from "./FillOptions.js";
import { partsOf, WATERMARK_MAX_CHARS } from "./pageTools.js";

const FIELD =
  "mt-1.5 h-[38px] w-full rounded-lg border border-border bg-bg-primary px-3 text-sm font-normal text-text-primary focus:outline-none focus:ring-2 focus:ring-accent";

export function ActionOptions({
  action,
  files,
}: {
  readonly action: ConvertActionId;
  readonly files: readonly OpenedFile[];
}) {
  switch (action) {
    case "pdf-to-word":
      return WORD_ADVICE.map(({ title, detail }) => (
        <div key={title} className="text-sm">
          <p className="font-semibold text-text-primary">{title}</p>
          <p className="mt-0.5 text-text-secondary">{detail}</p>
        </div>
      ));
    case "pdf-to-excel":
      return <ExcelSheets />;
    case "pdf-to-images":
      return <ImageFormat />;
    case "arrange-pages":
      return <InsertPages />;
    case "split-pdf":
      return <Split />;
    case "crop-pages":
      return <Crop />;
    case "number-pages":
      return <Numbering />;
    case "watermark-pdf":
      return <Watermark />;
    case "protect-pdf":
      return <NewPassword />;
    case "compare":
      return <CompareOptions files={files} />;
    case "fill-pdf":
      return <FillOptions />;
    case "clean-pdf":
      return <Clean files={files} />;
    case "convert-images":
      return <RecodeTo />;
    case "compress-pdf":
      return <Compress />;
    case "merge-pdf":
      return (
        <>
          <MergedName />
          <OfficeOptions files={files} />
        </>
      );
    case "to-pdf":
      return <OfficeOptions files={files} />;
    default:
      return null;
  }
}

interface Choice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly detail?: string;
}

function Choices<T extends string>({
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

function OptionText({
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

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="block text-sm font-medium text-text-primary">
      {label}
      {children}
    </label>
  );
}

function MergedName() {
  const mergedName = useConvertStore((state) => state.mergedName);
  return (
    <Field label="Nombre del PDF">
      <input
        type="text"
        value={mergedName}
        onChange={(event) => useConvertStore.setState({ mergedName: event.target.value })}
        className={FIELD}
      />
    </Field>
  );
}

function OfficeOptions({ files }: { readonly files: readonly OpenedFile[] }) {
  const office = useConvertStore((state) => state.office);
  const kinds = kindsOf(files);
  // Con tipos mezclados hay que saber de cuál es cada opción.
  const heading = (text: string) =>
    kinds.length > 1 ? <h4 className="text-sm font-semibold text-text-primary">{text}</h4> : null;
  return (
    <>
      {officeOptionsFor(files).map((option) => (
        <Checkbox
          key={option.key}
          checked={office[option.key]}
          onCheckedChange={(checked) =>
            useConvertStore.setState({ office: { ...office, [option.key]: checked } })
          }
          label={<OptionText label={option.label} detail={option.detail} />}
        />
      ))}
      {kinds.includes("excel") ? (
        <>
          {heading("Excel")}
          <Choices
            legend="Páginas de Excel"
            choices={EXCEL_FITS}
            value={office.excelFit}
            onChange={(excelFit) => useConvertStore.setState({ office: { ...office, excelFit } })}
          />
        </>
      ) : null}
      {kinds.includes("image") ? (
        <>
          {heading("Imágenes")}
          <ImageSheet />
        </>
      ) : null}
    </>
  );
}

const ORIENTATIONS = [
  { value: "auto", label: "Según la imagen" },
  { value: "portrait", label: "Vertical" },
  { value: "landscape", label: "Horizontal" },
] as const;
const MARGINS = [
  { value: "0", label: "Sin margen", points: 0 },
  { value: "18", label: "Chico", points: 18 },
  { value: "36", label: "Grande", points: 36 },
] as const;

function ImageSheet() {
  const images = useConvertStore((state) => state.images);
  const set = (patch: Partial<ImagePdfOptions>) =>
    useConvertStore.setState({ images: { ...images, ...patch } });
  return (
    <>
      <Choices
        legend="Hoja para las imágenes"
        choices={[
          { value: "image", label: "Del tamaño de la imagen" },
          { value: "a4", label: "En hojas A4" },
        ]}
        value={images.page}
        onChange={(page) => set({ page })}
      />
      {images.page === "a4" ? (
        <div className="grid grid-cols-[1fr_1.6fr] items-center gap-x-3 gap-y-3 pl-[26px] text-sm text-text-primary">
          <span aria-hidden>Orientación</span>
          <Select
            aria-label="Orientación"
            value={images.orientation}
            options={ORIENTATIONS}
            onChange={(orientation) => set({ orientation })}
          />
          <span aria-hidden>Margen</span>
          <Select
            aria-label="Margen"
            value={String(images.margin) as (typeof MARGINS)[number]["value"]}
            options={MARGINS}
            onChange={(value) =>
              set({ margin: MARGINS.find((margin) => margin.value === value)?.points ?? 0 })
            }
          />
        </div>
      ) : null}
    </>
  );
}

function Compress() {
  const { compress, compressMegas } = useConvertStore((state) => state.pdf);
  return (
    <>
      <Choices
        legend="Cuánto comprimir"
        choices={[
          {
            value: "balanced",
            label: "Equilibrado",
            detail: "Las fotos se siguen viendo bien en pantalla.",
          },
          {
            value: "smallest",
            label: "Lo más liviano posible",
            detail: "Las fotos pierden detalle.",
          },
          {
            value: "target",
            label: "Que no pase de cierto peso",
            detail: "Baja la calidad solo lo necesario para llegar.",
          },
        ]}
        value={compress}
        onChange={(value) => setPdfOptions({ compress: value })}
      />
      {compress === "target" ? (
        <Field label="Megas, como máximo">
          <input
            type="text"
            inputMode="decimal"
            value={compressMegas}
            onChange={(event) => setPdfOptions({ compressMegas: event.target.value })}
            className={FIELD}
          />
        </Field>
      ) : null}
    </>
  );
}

function RecodeTo() {
  const recodeTo = useConvertStore((state) => state.recodeTo);
  return (
    <Choices
      legend="Formato"
      choices={[
        { value: "jpeg", label: "JPG", detail: "Pesa menos." },
        { value: "png", label: "PNG", detail: "No pierde calidad." },
        { value: "webp", label: "WEBP", detail: "El más liviano, para la web." },
      ]}
      value={recodeTo}
      onChange={(value) => useConvertStore.setState({ recodeTo: value })}
    />
  );
}

function Clean({ files }: { readonly files: readonly OpenedFile[] }) {
  const removeHiddenText = useConvertStore((state) => state.pdf.removeHiddenText);
  return (
    <>
      <ul className="flex flex-col gap-2 text-sm text-text-primary">
        {CLEANED.map((item) => (
          <li key={item} className="flex items-center gap-2.5">
            <CheckIcon className="h-4 w-4 shrink-0 text-accent" aria-hidden />
            {item}
          </li>
        ))}
      </ul>
      {files.some((file) => (file.hiddenTextPages ?? 0) > 0) ? (
        <Checkbox
          checked={removeHiddenText}
          onCheckedChange={(checked) => setPdfOptions({ removeHiddenText: checked })}
          label={
            <OptionText
              label="Texto invisible del escaneo"
              detail="Si lo sacás, ya no se puede buscar en el documento."
            />
          }
        />
      ) : null}
    </>
  );
}

function ExcelSheets() {
  const sheets = useConvertStore((state) => state.excelSheets);
  return (
    <Choices
      legend="Hojas"
      choices={EXCEL_SHEETS.map(({ mode, label }) => ({ value: mode, label }))}
      value={sheets}
      onChange={(excelSheets) => useConvertStore.setState({ excelSheets })}
    />
  );
}

function ImageFormat() {
  const { imagesOf, imageFormat } = useConvertStore((state) => state.pdf);
  return (
    <>
      <Choices
        legend="Qué imágenes"
        choices={[
          { value: "pages", label: "Cada página como imagen" },
          {
            value: "photos",
            label: "Solo las fotos que tiene el PDF",
            detail: "Salen sueltas y con su calidad original.",
          },
        ]}
        value={imagesOf}
        onChange={(value) => setPdfOptions({ imagesOf: value })}
      />
      {imagesOf === "pages" ? (
        <>
          <h4 className="text-sm font-semibold text-text-primary">Formato</h4>
          <Choices
            legend="Formato"
            choices={[
              { value: "png", label: "PNG", detail: "El texto se ve más nítido." },
              { value: "jpeg", label: "JPG", detail: "Pesa menos." },
            ]}
            value={imageFormat}
            onChange={(value) => setPdfOptions({ imageFormat: value })}
          />
        </>
      ) : null}
    </>
  );
}

async function insertFrom(file: File): Promise<void> {
  const result = await insertPagesFrom(file);
  if (result === null) return;
  if ("problem" in result) {
    showToast({ title: `No se agregó ${file.name}`, description: result.problem, tone: "error" });
    return;
  }
  showToast({
    title: `${pageCountLabel(result.added)} de ${file.name}`,
    description: "Van al final. Arrastralas al lugar que quieras.",
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoPages }],
  });
}

function InsertPages() {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        data-insert-pages
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void insertFrom(file);
        }}
      />
      <button type="button" className={SECONDARY} onClick={() => inputRef.current?.click()}>
        <PlusIcon className="h-4 w-4" aria-hidden />
        Insertar páginas de otro PDF
      </button>
    </>
  );
}

function Split() {
  const { splitBy, cuts, splitMegas } = useConvertStore((state) => state.pdf);
  const sizeCuts = useConvertStore((state) => state.sizeCuts);
  const pageCount = useConvertStore((state) => state.pages.length);
  const shown = splitBy === "size" ? sizeCuts : cuts;
  const parts = shown === null ? null : partsOf(shown, pageCount);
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
          { value: "page", label: "Una página por archivo" },
          {
            value: "size",
            label: "Por peso",
            detail: "Para un correo o una página que limita el tamaño.",
          },
        ]}
        value={splitBy}
        onChange={(value) => setPdfOptions({ splitBy: value })}
      />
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
      {splitBy === "page" ? null : (
        <div className="text-sm" aria-live="polite">
          <p className="font-semibold text-text-primary">
            {parts === null
              ? "Calculando las partes…"
              : parts.length === 1
                ? "Queda 1 parte"
                : `Quedan ${parts.length} partes`}
          </p>
          <ul className="mt-1.5">
            {(parts ?? []).map((part) => (
              <li
                key={part.number}
                className="flex justify-between border-t border-border py-1.5 text-text-primary"
              >
                Parte {part.number}
                <span className="text-text-secondary">{part.pages}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Crop() {
  const { cropBy, cropMillimeters } = useConvertStore((state) => state.pdf);
  return (
    <>
      <Choices
        legend="Cuánto recortar"
        choices={[
          {
            value: "content",
            label: "Ajustar al contenido",
            detail: "Saca el blanco de alrededor. Todas las páginas quedan del mismo tamaño.",
          },
          { value: "margin", label: "La misma medida en los cuatro lados" },
        ]}
        value={cropBy}
        onChange={(value) => setPdfOptions({ cropBy: value })}
      />
      {cropBy === "margin" ? (
        <Field label="Milímetros">
          <input
            type="number"
            min="1"
            max="500"
            step="any"
            value={cropMillimeters}
            onChange={(event) => setPdfOptions({ cropMillimeters: event.target.value })}
            className={FIELD}
          />
        </Field>
      ) : null}
    </>
  );
}

function Numbering() {
  const { numberAt, skipFirst } = useConvertStore((state) => state.pdf);
  return (
    <>
      <Choices
        legend="Dónde va el número"
        choices={[
          { value: "center", label: "Abajo, al centro" },
          { value: "right", label: "Abajo, a la derecha" },
        ]}
        value={numberAt}
        onChange={(value) => setPdfOptions({ numberAt: value })}
      />
      <Checkbox
        checked={skipFirst}
        onCheckedChange={(checked) => setPdfOptions({ skipFirst: checked })}
        label={<OptionText label="Dejar la primera sin número" />}
      />
    </>
  );
}

function Watermark() {
  const watermark = useConvertStore((state) => state.pdf.watermark);
  return (
    <Field label="Texto">
      <input
        type="text"
        maxLength={WATERMARK_MAX_CHARS}
        value={watermark}
        onChange={(event) => setPdfOptions({ watermark: event.target.value })}
        className={FIELD}
      />
    </Field>
  );
}

function NewPassword() {
  const password = useConvertStore((state) => state.newPassword);
  const restrict = useConvertStore((state) => state.pdf.restrict);
  return (
    <>
      <p className="text-sm text-text-secondary">
        {restrict
          ? "Cualquiera puede abrir el PDF y leerlo."
          : "Va a hacer falta para abrir el PDF. Anotala: si se pierde, no se puede recuperar."}
      </p>
      <Field label="Contraseña">
        {/* A la vista: es nueva, y un error de tipeo no tiene arreglo. */}
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={password}
          onChange={(event) => useConvertStore.setState({ newPassword: event.target.value })}
          className={FIELD}
        />
      </Field>
      <Choices
        legend="Para qué hace falta"
        choices={[
          { value: "open", label: "Pedirla para abrir el PDF" },
          {
            value: "restrict",
            label: "Dejar que se abra, pero no imprimir ni copiar",
            detail:
              "La contraseña hace falta para sacar el límite. Algunos programas no lo respetan.",
          },
        ]}
        value={restrict ? "restrict" : "open"}
        onChange={(value) => setPdfOptions({ restrict: value === "restrict" })}
      />
    </>
  );
}
