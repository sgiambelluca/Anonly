/**
 * Una hoja de la grilla, con lo que se le va a hacer dibujado encima (ADR-258
 * §10).
 */

import type { PageCrop } from "@anonly/anonymization-core";
import { PlusIcon, RotateCwIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import type { CSSProperties } from "react";

import type { GridPage, SheetScale } from "./pageTools.js";
import { usePageImage } from "./usePageImage.js";

const BASE = { width: 92, height: 124 };

export type SheetMark =
  | { readonly kind: "crop"; readonly crop: PageCrop }
  | { readonly kind: "number"; readonly text: string; readonly at: "center" | "right" }
  | { readonly kind: "watermark"; readonly text: string };

export function PageSheet({
  page,
  scale,
  mark,
  onTurn,
  onDelete,
  onNudge,
}: {
  readonly page: GridPage;
  readonly scale: SheetScale;
  readonly mark: SheetMark | null;
  readonly onTurn?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
  readonly onNudge?: ((by: -1 | 1) => void) | undefined;
}) {
  const sheet = { width: BASE.width * scale, height: BASE.height * scale };
  // La imagen se pide al doble, para que se vea nítida. Las grandes pesan: lejos, se sueltan.
  const { ref, image } = usePageImage<HTMLSpanElement>(
    page.fileId,
    page.pageIndex,
    sheet.height * 2,
    { dropFar: scale > 1.5 },
  );
  const shrink =
    image === null ? 1 : Math.min(sheet.width / image.widthPx, sheet.height / image.heightPx);
  const size =
    image === null ? sheet : { width: image.widthPx * shrink, height: image.heightPx * shrink };
  const sideways = page.rotation % 180 !== 0;
  const fit = sideways ? Math.min(1, sheet.width / size.height, sheet.height / size.width) : 1;
  const nudge = onNudge;
  return (
    <span
      className="flex flex-col items-center text-[12.5px] text-text-secondary"
      style={{ width: sheet.width }}
    >
      <span
        ref={ref}
        {...(nudge === undefined
          ? {}
          : {
              role: "button",
              tabIndex: 0,
              "aria-label": `${page.name}. Con las flechas izquierda y derecha cambia de lugar`,
              onKeyDown: (event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                nudge(event.key === "ArrowLeft" ? -1 : 1);
              },
            })}
        style={sheet}
        className={`flex items-center justify-center rounded-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          nudge === undefined ? "" : "cursor-grab"
        }`}
      >
        <span
          className={`relative block overflow-hidden rounded-[3px] border bg-white transition-transform duration-150 ${
            page.inserted ? "border-2 border-accent" : "border-border"
          }`}
          style={{
            width: size.width,
            height: size.height,
            transform: `rotate(${page.rotation}deg) scale(${fit})`,
          }}
        >
          {image === null ? null : (
            <img src={image.url} alt="" draggable={false} className="h-full w-full" />
          )}
          {mark === null ? null : (
            <Mark mark={mark} scale={scale} width={size.width} height={size.height} />
          )}
        </span>
      </span>
      {/* El mismo alto con botones y sin ellos: al elegir la acción nada se corre. */}
      {onTurn === undefined ? (
        <span className="h-6 leading-6">{page.label}</span>
      ) : (
        <span className="flex h-6 w-full items-center justify-between">
          <SheetButton label={`Girar la ${lower(page.name)}`} onClick={onTurn}>
            <RotateCwIcon className="h-3.5 w-3.5" aria-hidden />
          </SheetButton>
          {page.label}
          <SheetButton
            label={`Borrar la ${lower(page.name)}`}
            disabled={onDelete === undefined}
            onClick={onDelete}
          >
            <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
          </SheetButton>
        </span>
      )}
    </span>
  );
}

const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);

function SheetButton({
  label,
  ...rest
}: { readonly label: string } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-bg-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-30"
      {...rest}
    />
  );
}

/** El azul no cambia con el tema: va sobre la hoja, que siempre es blanca. */
const INK = "#2563eb";

function Mark({
  mark,
  scale,
  width,
  height,
}: {
  readonly mark: SheetMark;
  readonly scale: SheetScale;
  readonly width: number;
  readonly height: number;
}) {
  if (mark.kind === "number") {
    return (
      <span
        aria-hidden
        className={`absolute inset-x-[6%] bottom-[2.5%] font-bold leading-none ${
          mark.at === "center" ? "text-center" : "text-right"
        }`}
        style={{ color: INK, fontSize: 8 * scale }}
      >
        {mark.text}
      </span>
    );
  }
  if (mark.kind === "watermark") {
    const diagonal = Math.hypot(width, height);
    const style: CSSProperties = {
      color: INK,
      fontSize: Math.min(20 * scale, (diagonal * 0.7) / Math.max(1, mark.text.length * 0.68)),
      transform: `rotate(${-Math.atan2(height, width)}rad)`,
    };
    return (
      <span
        aria-hidden
        className="absolute inset-0 flex items-center justify-center whitespace-nowrap font-bold opacity-60"
        style={style}
      >
        {mark.text}
      </span>
    );
  }
  const { bbox, width: pageWidth, height: pageHeight } = mark.crop;
  return (
    <span
      aria-hidden
      className="absolute border border-dashed"
      style={{
        left: `${(bbox.x / pageWidth) * 100}%`,
        top: `${(bbox.y / pageHeight) * 100}%`,
        width: `${(bbox.width / pageWidth) * 100}%`,
        height: `${(bbox.height / pageHeight) * 100}%`,
        borderColor: INK,
        boxShadow: "0 0 0 1000px rgb(37 99 235 / 16%)",
      }}
    />
  );
}

/** El lugar entre dos páginas: con un clic corta ahí, o deja de cortar. */
export function CutMark({
  page,
  scale,
  cut,
  onToggle,
}: {
  /** La página que queda antes, desde 1. */
  readonly page: number;
  readonly scale: SheetScale;
  readonly cut: boolean;
  readonly onToggle?: (() => void) | undefined;
}) {
  return (
    <button
      type="button"
      aria-pressed={cut}
      aria-label={`Cortar después de la página ${page}`}
      title={cut ? "Quitar este corte" : "Cortar acá"}
      disabled={onToggle === undefined}
      onClick={onToggle}
      style={{ height: BASE.height * scale }}
      className={`group relative flex w-9 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        cut ? "text-accent" : "text-text-secondary"
      }`}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-1/2 border-l-2 border-dashed ${
          cut ? "border-accent" : "border-transparent group-enabled:group-hover:border-border"
        }`}
      />
      <ScissorsIcon
        aria-hidden
        className={`relative h-[22px] w-4 bg-bg-primary py-[3px] ${
          cut ? "" : "opacity-30 group-enabled:group-hover:opacity-100 group-disabled:opacity-0"
        }`}
      />
    </button>
  );
}

/** Después de la última página: suma las de otro PDF (ADR-258 §13). */
export function AddPagesSheet({
  scale,
  onClick,
}: {
  readonly scale: SheetScale;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ width: BASE.width * scale, height: BASE.height * scale }}
      className="flex shrink-0 flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-text-secondary/50 text-[13px] font-semibold leading-[17px] text-text-secondary transition-colors hover:border-accent hover:bg-accent/10 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <PlusIcon className="h-5 w-5" aria-hidden />
      Agregar páginas
    </button>
  );
}
