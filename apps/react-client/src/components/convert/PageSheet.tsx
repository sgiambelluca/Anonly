/**
 * Una hoja de la grilla, con lo que se le va a hacer dibujado encima (ADR-258
 * §10). La miniatura se pide cuando su lugar entra en pantalla, y de a una: un
 * PDF largo no llena la memoria ni la cola de dibujo.
 */

import type { PageCrop } from "@anonly/anonymization-core";
import { RotateCwIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { pageThumbnail } from "../../core-adapter/fileTools.js";

import type { GridPage } from "./pageTools.js";

const SHEET = { width: 92, height: 124 };
/** La imagen se pide al doble, para que se vea nítida. */
const IMAGE_PX = SHEET.height * 2;

export type SheetMark =
  | { readonly kind: "crop"; readonly crop: PageCrop }
  | { readonly kind: "number"; readonly text: string; readonly at: "center" | "right" }
  | { readonly kind: "watermark"; readonly text: string };

interface Thumbnail {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

let lastDrawn: Promise<void> = Promise.resolve();

function useThumbnail(fileId: string, pageIndex: number) {
  const ref = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState<Thumbnail | null>(null);
  useEffect(() => {
    const place = ref.current;
    if (place === null) return;
    let alive = true;
    let url: string | null = null;
    async function draw(): Promise<void> {
      if (!alive) return;
      try {
        const { bytes, format, widthPx, heightPx } = await pageThumbnail(
          fileId,
          pageIndex,
          IMAGE_PX,
        );
        if (!alive) return;
        url = URL.createObjectURL(new Blob([bytes], { type: `image/${format}` }));
        const scale = Math.min(SHEET.width / widthPx, SHEET.height / heightPx);
        setImage({ url, width: widthPx * scale, height: heightPx * scale });
      } catch {
        // Una página que no se puede dibujar queda en blanco: igual se convierte.
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        lastDrawn = lastDrawn.then(draw);
      },
      { rootMargin: "200px" },
    );
    observer.observe(place);
    return () => {
      alive = false;
      observer.disconnect();
      if (url !== null) URL.revokeObjectURL(url);
      setImage(null);
    };
  }, [fileId, pageIndex]);
  return { ref, image };
}

export function PageSheet({
  page,
  mark,
  onTurn,
  onDelete,
  onNudge,
}: {
  readonly page: GridPage;
  readonly mark: SheetMark | null;
  readonly onTurn?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
  readonly onNudge?: ((by: -1 | 1) => void) | undefined;
}) {
  const { ref, image } = useThumbnail(page.fileId, page.pageIndex);
  const size = image ?? SHEET;
  const sideways = page.rotation % 180 !== 0;
  const fit = sideways ? Math.min(1, SHEET.width / size.height, SHEET.height / size.width) : 1;
  const nudge = onNudge;
  return (
    <span className="flex w-[92px] flex-col items-center text-[12.5px] text-text-secondary">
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
        className={`flex h-[124px] w-[92px] items-center justify-center rounded-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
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
          {mark === null ? null : <Mark mark={mark} width={size.width} height={size.height} />}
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
  width,
  height,
}: {
  readonly mark: SheetMark;
  readonly width: number;
  readonly height: number;
}) {
  if (mark.kind === "number") {
    return (
      <span
        aria-hidden
        className={`absolute inset-x-[6%] bottom-[2.5%] text-[8px] font-bold leading-none ${
          mark.at === "center" ? "text-center" : "text-right"
        }`}
        style={{ color: INK }}
      >
        {mark.text}
      </span>
    );
  }
  if (mark.kind === "watermark") {
    const diagonal = Math.hypot(width, height);
    const style: CSSProperties = {
      color: INK,
      fontSize: Math.min(20, (diagonal * 0.7) / Math.max(1, mark.text.length * 0.68)),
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
        boxShadow: "0 0 0 200px rgb(37 99 235 / 16%)",
      }}
    />
  );
}

/** El lugar entre dos páginas: con un clic corta ahí, o deja de cortar. */
export function CutMark({
  page,
  cut,
  onToggle,
}: {
  /** La página que queda antes, desde 1. */
  readonly page: number;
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
      className={`group relative flex h-[124px] w-9 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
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
