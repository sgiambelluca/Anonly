/** Qué agregar o dibujar en la página, cómo sale, y la firma (ADR-258 §8 y ADR-272 §1). */

import {
  CalendarIcon,
  CheckIcon,
  CircleIcon,
  HighlighterIcon,
  ImageIcon,
  MoveUpRightIcon,
  PencilIcon,
  SignatureIcon,
  SlashIcon,
  SquareIcon,
  TypeIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type PointerEvent, type ReactNode } from "react";

import {
  pickPicture,
  pickTool,
  setStampStyle,
  signFromDrawing,
  signFromPhoto,
} from "../../core-adapter/formFill.js";
import { blockById, changeText } from "../../core-adapter/pdfText.js";
import { useConvertStore } from "../../store/convert.store.js";
import { useFillStore } from "../../store/fill.store.js";
import { usePdfTextStore } from "../../store/pdfText.store.js";
import { Select } from "../common/Select.js";
import { showToast } from "../common/toast.js";

import { SECONDARY } from "./buttons.js";
import { FONT_SIZES, LINE_WIDTHS } from "./drawStyle.js";
import { isDrawTool, type FillStamp, type StampStyle, type StampTool } from "./fillTools.js";
import { ColorRow, FontRow, Heading, Row, Segments } from "./optionControls.js";
import { textNotes } from "./textNotes.js";

interface Tool {
  readonly tool: StampTool;
  readonly label: string;
  readonly Icon: LucideIcon;
}
const PLACED: readonly Tool[] = [
  { tool: "text", label: "Texto", Icon: TypeIcon },
  { tool: "image", label: "Imagen", Icon: ImageIcon },
  { tool: "signature", label: "Tu firma", Icon: SignatureIcon },
  { tool: "date", label: "Fecha", Icon: CalendarIcon },
  { tool: "check", label: "Tilde", Icon: CheckIcon },
  { tool: "cross", label: "Cruz", Icon: XIcon },
];
const DRAWN: readonly Tool[] = [
  { tool: "highlight", label: "Resaltar", Icon: HighlighterIcon },
  { tool: "pen", label: "Lápiz", Icon: PencilIcon },
  { tool: "line", label: "Línea", Icon: SlashIcon },
  { tool: "arrow", label: "Flecha", Icon: MoveUpRightIcon },
  { tool: "rect", label: "Recuadro", Icon: SquareIcon },
  { tool: "ellipse", label: "Círculo", Icon: CircleIcon },
];
const PAIRS =
  "grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-border bg-border";
const TRIOS =
  "grid grid-cols-3 gap-px overflow-hidden rounded-[10px] border border-border bg-border";
const PAPER = "relative w-full overflow-hidden rounded-lg border border-border bg-white";
/** El recuadro donde se dibuja, en sus propias unidades. */
const PAD = { width: 414, height: 130 };

export function FillOptions() {
  const form = useFillStore((state) => state.form);
  const failed = useFillStore((state) => state.failed);
  const tool = useFillStore((state) => state.tool);
  const signature = useFillStore((state) => state.signature);
  if (failed) {
    return (
      <p role="status" className="text-sm text-text-secondary">
        No se pudieron leer las páginas de este PDF.
      </p>
    );
  }
  if (form === null) {
    return (
      <p role="status" className="text-sm text-text-secondary">
        Buscando los casilleros…
      </p>
    );
  }
  const fillable = form.fields.some((field) => !field.readOnly);
  return (
    <>
      <p aria-live="polite" className="text-sm text-text-secondary">
        {hint(tool, fillable, signature === null)}
      </p>
      <ToolGroup title="Agregar" tools={PLACED} />
      {tool === "signature" ? <SignatureSection /> : null}
      <ToolGroup title="Dibujar y marcar" tools={DRAWN} />
      <StyleSection />
      <TextNotes />
    </>
  );
}

function hint(tool: StampTool | null, fillable: boolean, unsigned: boolean): string {
  if (tool === "signature" && unsigned)
    return "Primero hacé tu firma, y después la ponés en la página.";
  if (isDrawTool(tool)) return "Arrastrá sobre la página para dibujar.";
  if (tool !== null) return "Hacé clic en la página donde va.";
  return fillable
    ? "Hacé clic en un texto para corregirlo o en un casillero celeste para llenarlo, o elegí qué agregar."
    : "Hacé clic en un texto para corregirlo, o elegí qué agregar.";
}

function ToolGroup({ title, tools }: { readonly title: string; readonly tools: readonly Tool[] }) {
  const chosen = useFillStore((state) => state.tool);
  const inputRef = useRef<HTMLInputElement>(null);

  async function pick(file: File): Promise<void> {
    if (await pickPicture(file)) return;
    showToast({ title: `No se pudo leer ${file.name}`, tone: "error" });
  }

  return (
    <section className="flex flex-col gap-2 text-sm">
      <Heading>{title}</Heading>
      <div className={TRIOS}>
        {tools.map(({ tool, label, Icon }) => (
          <PairButton
            key={tool}
            pressed={chosen === tool}
            onClick={() =>
              // Una imagen se elige primero; volver a tocar el botón la suelta.
              tool === "image" && chosen !== "image" ? inputRef.current?.click() : pickTool(tool)
            }
          >
            <Icon className="h-[18px] w-[18px]" aria-hidden />
            {label}
            {tool === "image" ? (
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                data-page-image
                className="hidden"
                tabIndex={-1}
                aria-hidden
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file !== undefined) void pick(file);
                }}
              />
            ) : null}
          </PairButton>
        ))}
      </div>
    </section>
  );
}

const STYLE_OF: Partial<Record<StampTool | FillStamp["kind"], "text" | "highlight" | "line">> = {
  text: "text",
  date: "text",
  highlight: "highlight",
  pen: "line",
  line: "line",
  arrow: "line",
  rect: "line",
  ellipse: "line",
};

/** Lo que no se pudo dejar igual, y por qué. */
function TextNotes() {
  const pages = usePdfTextStore((state) => state.pages);
  const drawn = usePdfTextStore((state) => state.drawn);
  const failed = usePdfTextStore((state) => state.failed);
  const pageCount = useConvertStore((state) => state.files[0]?.opened?.pageCount ?? 0);
  const notes = failed
    ? ["No se pudo leer el texto de este PDF para corregirlo. Podés agregar cosas encima."]
    : textNotes(pages, drawn, pageCount);
  return (
    <div role="status" className="flex flex-col gap-2 text-sm text-text-secondary empty:hidden">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

/** De un texto que el PDF ya trae: la letra es la suya. */
function TextStyle({ id }: { readonly id: string }) {
  const edit = usePdfTextStore((state) => state.edits[id]);
  const block = blockById(id);
  if (block === undefined) return null;
  const size = Math.round(edit?.fontSize ?? block.fontSize);
  const sizes = [...new Set([...FONT_SIZES, size])].sort((a, b) => a - b);
  return (
    <section className="flex flex-col gap-3 text-sm">
      <Heading>Cómo sale</Heading>
      <ColorRow
        value={edit?.color ?? block.color}
        onChange={(color) => changeText(id, { color })}
      />
      <Row label="Tamaño">
        <Select
          aria-label="Tamaño de la letra"
          value={String(size)}
          options={sizes.map((option) => ({ value: String(option), label: String(option) }))}
          onChange={(value) => changeText(id, { fontSize: Number(value) })}
        />
      </Row>
    </section>
  );
}

/** De lo que está marcado o, si no, de lo próximo que se ponga. */
function StyleSection() {
  const tool = useFillStore((state) => state.tool);
  const next = useFillStore((state) => state.style);
  const stamp = useFillStore((state) => state.stamps.find(({ id }) => id === state.selected));
  const text = usePdfTextStore((state) => state.selected);
  if (text !== null) return <TextStyle id={text} />;
  const kind = STYLE_OF[stamp?.kind ?? tool ?? "image"];
  if (kind === undefined) return null;
  const style: StampStyle = {
    ...next,
    ...(stamp !== undefined && "color" in stamp ? { ...stamp, highlight: stamp.color } : {}),
  };
  return (
    <section className="flex flex-col gap-3 text-sm">
      <Heading>Cómo sale</Heading>
      {kind === "highlight" ? (
        <ColorRow value={style.highlight} onChange={(highlight) => setStampStyle({ highlight })} />
      ) : (
        <ColorRow value={style.color} onChange={(color) => setStampStyle({ color })} />
      )}
      {kind === "text" ? (
        <FontRow
          font={style.font}
          size={style.fontSize}
          onFont={(font) => setStampStyle({ font })}
          onSize={(fontSize) => setStampStyle({ fontSize })}
        >
          <button
            type="button"
            aria-label="Negrita"
            title="Negrita"
            aria-pressed={style.bold}
            onClick={() => setStampStyle({ bold: !style.bold })}
            className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-md border border-border bg-bg-primary text-sm font-bold text-text-primary transition-colors hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:text-accent"
          >
            N
          </button>
        </FontRow>
      ) : null}
      {kind === "line" ? (
        <Row label="Grosor">
          <Segments
            label="Grosor"
            choices={LINE_WIDTHS}
            value={style.lineWidth}
            onChange={(lineWidth) => setStampStyle({ lineWidth })}
          />
        </Row>
      ) : null}
    </section>
  );
}

function PairButton({
  pressed,
  onClick,
  children,
}: {
  readonly pressed?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`flex min-h-[42px] items-center gap-2 bg-bg-primary px-2.5 text-left font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
        pressed
          ? "text-accent ring-2 ring-inset ring-accent"
          : "text-text-primary hover:bg-bg-tertiary"
      }`}
    >
      {children}
    </button>
  );
}

function SignatureSection() {
  const signature = useFillStore((state) => state.signature);
  const [changing, setChanging] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const done = () => {
    setChanging(false);
    setDrawing(false);
  };

  async function fromPhoto(file: File): Promise<void> {
    if (await signFromPhoto(file)) done();
    else {
      showToast({
        title: "No encontramos una firma en esa foto",
        description: "Probá con una foto más clara, sobre papel blanco.",
        tone: "error",
      });
    }
  }

  return (
    <section aria-label="Tu firma" className="flex flex-col gap-2 text-sm">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        data-signature-photo
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void fromPhoto(file);
        }}
      />
      {drawing ? (
        <SignaturePad onDone={done} />
      ) : signature !== null && !changing ? (
        <>
          <div className={`${PAPER} flex h-[86px] items-center justify-center p-3`}>
            <img src={signature.url} alt="Tu firma" className="max-h-full max-w-full" />
          </div>
          <button type="button" className={SECONDARY} onClick={() => setChanging(true)}>
            Cambiarla
          </button>
        </>
      ) : (
        <div className={PAIRS}>
          <PairButton onClick={() => setDrawing(true)}>
            <SignatureIcon className="h-[18px] w-[18px]" aria-hidden />
            Dibujarla
          </PairButton>
          <PairButton onClick={() => inputRef.current?.click()}>
            <ImageIcon className="h-[18px] w-[18px]" aria-hidden />
            Usar una foto
          </PairButton>
        </div>
      )}
      <p className="text-[13px] leading-[18px] text-text-secondary">
        Queda como una imagen: no es una firma digital con certificado. Anonly no la guarda.
      </p>
    </section>
  );
}

function SignaturePad({ onDone }: { readonly onDone: () => void }) {
  const [path, setPath] = useState("");
  const down = useRef(false);

  function pointAt(event: PointerEvent<HTMLElement>): string {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * PAD.width;
    const y = ((event.clientY - box.top) / box.height) * PAD.height;
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  }

  async function keep(): Promise<void> {
    if (await signFromDrawing(path, PAD.width, PAD.height)) onDone();
  }

  return (
    <>
      <div
        className={`${PAPER} cursor-crosshair touch-none`}
        style={{ aspectRatio: `${PAD.width} / ${PAD.height}` }}
        onPointerDown={(event) => {
          down.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          const point = pointAt(event);
          // Un toque sin mover también deja su punto.
          setPath((current) => `${current}M${point}L${point}`);
        }}
        onPointerMove={(event) => {
          if (!down.current) return;
          const point = pointAt(event);
          setPath((current) => `${current}L${point}`);
        }}
        onPointerUp={() => {
          down.current = false;
        }}
        onPointerCancel={() => {
          down.current = false;
        }}
      >
        <svg
          viewBox={`0 0 ${PAD.width} ${PAD.height}`}
          role="img"
          aria-label="Tu firma"
          className="block h-full w-full"
        >
          <path
            d={path}
            fill="none"
            stroke="#1e3a8a"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {path === "" ? (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[#5b6472]">
            Dibujá acá con el mouse o el dedo
          </span>
        ) : null}
      </div>
      <div className="flex gap-2">
        <button type="button" className={SECONDARY} onClick={() => setPath("")}>
          Borrar
        </button>
        <button
          type="button"
          className={`${SECONDARY} disabled:pointer-events-none disabled:opacity-50`}
          disabled={path === ""}
          onClick={() => void keep()}
        >
          Usar esta firma
        </button>
      </div>
    </>
  );
}
