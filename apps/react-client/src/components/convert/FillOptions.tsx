/** Qué agregar en la página, y la firma (ADR-258 §8). */

import {
  CalendarIcon,
  CheckIcon,
  ImageIcon,
  SignatureIcon,
  TypeIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type PointerEvent, type ReactNode } from "react";

import { pickTool, signFromDrawing, signFromPhoto } from "../../core-adapter/formFill.js";
import { useFillStore } from "../../store/fill.store.js";
import { showToast } from "../common/toast.js";

import { SECONDARY } from "./buttons.js";
import type { StampTool } from "./fillTools.js";

const TOOLS: readonly {
  readonly tool: StampTool;
  readonly label: string;
  readonly Icon: LucideIcon;
}[] = [
  { tool: "text", label: "Texto", Icon: TypeIcon },
  { tool: "date", label: "Fecha de hoy", Icon: CalendarIcon },
  { tool: "check", label: "Tilde", Icon: CheckIcon },
  { tool: "cross", label: "Cruz", Icon: XIcon },
];
const PAIRS =
  "grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-border bg-border";
const PAPER = "relative w-full overflow-hidden rounded-lg border border-border bg-white";
/** El recuadro donde se dibuja, en sus propias unidades. */
const PAD = { width: 414, height: 130 };

export function FillOptions() {
  const form = useFillStore((state) => state.form);
  const failed = useFillStore((state) => state.failed);
  const tool = useFillStore((state) => state.tool);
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
      <p className="text-sm text-text-secondary">
        {fillable
          ? "Hacé clic en los casilleros celestes para llenarlos."
          : "Este PDF no trae casilleros. Elegí qué agregar y hacé clic en la página."}
      </p>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="font-semibold text-text-primary">Agregar en la página</h3>
        <div className={PAIRS}>
          {TOOLS.map(({ tool: own, label, Icon }) => (
            <PairButton key={own} pressed={tool === own} onClick={() => pickTool(own)}>
              <Icon className="h-[18px] w-[18px]" aria-hidden />
              {label}
            </PairButton>
          ))}
        </div>
        <p aria-live="polite" className="min-h-5 text-text-secondary">
          {tool === null ? null : "Hacé clic en la página donde va."}
        </p>
      </section>
      <SignatureSection />
    </>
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
      className={`flex min-h-[42px] items-center gap-3 bg-bg-primary px-3 text-left font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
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
    <section className="flex flex-col gap-2 text-sm">
      <h3 className="font-semibold text-text-primary">Tu firma</h3>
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
          <div className="flex gap-2">
            <button type="button" className={SECONDARY} onClick={() => setChanging(true)}>
              Cambiarla
            </button>
            <button type="button" className={SECONDARY} onClick={() => pickTool("signature")}>
              Ponerla en la página
            </button>
          </div>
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
