/**
 * Las páginas a tamaño de lectura, para editar y firmar (ADR-258 §8 y ADR-272
 * §1): los casilleros que el PDF ya trae, y lo que se pone o se dibuja encima. Todo está en
 * porcentajes de la página, así sigue al ancho de la ventana.
 */

import type { PdfFormField } from "@anonly/anonymization-core";
import { XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from "react";

import {
  clickPage,
  dragStampTo,
  drawOnPage,
  finishDrawing,
  measureStamp,
  nudgeStamp,
  pickTool,
  removeStamp,
  selectStamp,
  setField,
  startStampChange,
  stretchStamp,
  undoStamps,
  writeStamp,
} from "../../core-adapter/formFill.js";
import { selectLine, undoPdfText } from "../../core-adapter/pdfText.js";
import { useConvertStore, type ConvertFile } from "../../store/convert.store.js";
import { useFillStore } from "../../store/fill.store.js";
import { usePdfTextStore } from "../../store/pdfText.store.js";
import { showToast } from "../common/toast.js";
import { formatFileSize } from "../export/exportProgressFormat.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { pageCountLabel } from "./convertModel.js";
import { FONT_CSS } from "./drawStyle.js";
import {
  isDrawTool,
  LINE_HEIGHT,
  strokePath,
  type FillStamp,
  type PageSize,
  type Point,
} from "./fillTools.js";
import { PdfHeader } from "./PdfHeader.js";
import { TextLines } from "./TextLines.js";
import { usePageImage } from "./usePageImage.js";
import { useUndoKey } from "./useUndoKey.js";

/** El ancho de la hoja en pantalla, como máximo. */
const SHEET_WIDTH = 640;
const LETTER = { fontFamily: FONT_CSS.helvetica, lineHeight: LINE_HEIGHT };
const FIELD =
  "absolute border border-[#93b4f5] bg-[#e8f0fe] text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#2563eb] disabled:border-[#9ca3af] disabled:bg-white";

export function FillPages({ file }: { readonly file: ConvertFile }) {
  const editable = useConvertStore((state) => state.phase === "choose");
  const form = useFillStore((state) => state.form);
  const onText = usePdfTextStore((state) => state.on);
  useUndoKey(editable, onText ? undoPdfText : undoStamps);
  // Escape suelta la herramienta: si no, no se puede tocar lo que ya está puesto.
  useEffect(() => {
    if (!editable) return;
    const onKey = (event: KeyboardEvent) => {
      const { tool } = useFillStore.getState();
      if (event.key === "Escape" && tool !== null) pickTool(tool);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable]);
  return (
    <section
      aria-label={file.name}
      className="flex max-h-[60vh] min-h-0 flex-col overflow-hidden rounded-xl border border-border lg:max-h-none"
    >
      <PdfHeader
        name={file.name}
        detail={`${pageCountLabel(file.opened?.pageCount ?? 0)}, ${formatFileSize(file.size)}`}
      />
      <div className="flex min-h-0 flex-1 flex-col items-center gap-5 overflow-y-auto bg-bg-tertiary px-6 py-5">
        {(form?.pages ?? []).map((page, index) => (
          <FillPage key={index} fileId={file.id} index={index} page={page} editable={editable} />
        ))}
      </div>
    </section>
  );
}

function FillPage({
  fileId,
  index,
  page,
  editable: choosing,
}: {
  readonly fileId: string;
  readonly index: number;
  readonly page: PageSize;
  readonly editable: boolean;
}) {
  const onText = usePdfTextStore((state) => state.on);
  const changed = usePdfTextStore((state) => state.drawn.get(index)?.url);
  // Mientras se cambia el texto, lo que se agregó encima se ve pero no se toca.
  const editable = choosing && !onText;
  const wide = Math.max(1, page.height / page.width);
  const { ref, image } = usePageImage<HTMLDivElement>(
    fileId,
    index,
    Math.round(SHEET_WIDTH * wide * Math.min(2, window.devicePixelRatio || 1)),
    { dropFar: true },
  );
  const fields = useFillStore((state) => state.form?.fields);
  const stamps = useFillStore((state) => state.stamps);
  const draft = useFillStore((state) => (state.draft?.pageIndex === index ? state.draft : null));
  const placing = useFillStore((state) => state.tool !== null) && editable;
  const drawing = useFillStore((state) => isDrawTool(state.tool)) && editable;
  const trail = useRef<Point[] | null>(null);

  function pointAt(event: { clientX: number; clientY: number; currentTarget: Element }): Point {
    const box = event.currentTarget.getBoundingClientRect();
    const scale = page.width / box.width;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
  }
  function finish(keep: boolean): void {
    if (trail.current === null) return;
    trail.current = null;
    finishDrawing(keep);
  }
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`Página ${index + 1}`}
      onClick={(event) => {
        if (onText) selectLine(null);
        if (!editable) return;
        const { x, y } = pointAt(event);
        clickPage(index, x, y);
      }}
      onPointerDown={(event) => {
        if (!drawing || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        trail.current = [pointAt(event)];
      }}
      onPointerMove={(event) => {
        if (trail.current === null) return;
        trail.current.push(pointAt(event));
        drawOnPage(index, trail.current);
      }}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(false)}
      className={`relative w-full shrink-0 bg-white shadow-md [container-type:inline-size] ${
        placing ? "cursor-crosshair [&_*]:pointer-events-none" : ""
      } ${drawing ? "touch-none" : ""} ${onText ? "[&_[data-stamp]]:pointer-events-none" : ""}`}
      style={{ maxWidth: SHEET_WIDTH, aspectRatio: `${page.width} / ${page.height}` }}
    >
      {image === null ? null : (
        <img
          src={changed ?? image.url}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full select-none"
        />
      )}
      {(fields ?? []).flatMap((field) =>
        field.readOnly
          ? []
          : field.widgets.map((widget, i) =>
              widget.pageIndex === index ? (
                <Field
                  key={`${field.name}-${i}`}
                  field={field}
                  at={i}
                  page={page}
                  disabled={!editable}
                />
              ) : null,
            ),
      )}
      {stamps.map((stamp) =>
        stamp.pageIndex === index ? (
          <Stamp key={stamp.id} stamp={stamp} page={page} editable={editable} />
        ) : null,
      )}
      {onText ? (
        <TextLines pageIndex={index} page={page} visible={image !== null} editable={choosing} />
      ) : null}
      {draft === null ? null : (
        <div aria-hidden className="absolute" style={placeOf(draft, page)}>
          <StampPicture stamp={draft} />
        </div>
      )}
    </div>
  );
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function placeOf(box: Box, page: PageSize): CSSProperties {
  return {
    left: `${(box.x / page.width) * 100}%`,
    top: `${(box.y / page.height) * 100}%`,
    width: `${(box.width / page.width) * 100}%`,
    height: `${(box.height / page.height) * 100}%`,
  };
}

/** Un tamaño en puntos, que sigue al ancho de la hoja (`cqw` es 1 % de ella). */
const points = (size: number, page: PageSize) => `${(size / page.width) * 100}cqw`;

function Field({
  field,
  at,
  page,
  disabled,
}: {
  readonly field: PdfFormField;
  readonly at: number;
  readonly page: PageSize;
  readonly disabled: boolean;
}) {
  const typed = useFillStore((state) =>
    Object.hasOwn(state.values, field.name) ? state.values[field.name] : undefined,
  );
  const widget = field.widgets[at];
  if (widget === undefined) return null;
  const values = typed ?? field.values;
  const [value = ""] = values;
  const box = placeOf(widget.bbox, page);
  const write = (text: string) => setField(field.name, text === "" ? [] : [text]);
  const letter: CSSProperties = {
    ...LETTER,
    fontSize: points(Math.min(12, widget.bbox.height * 0.7), page),
    paddingInline: points(2, page),
  };
  const common = {
    "aria-label": field.name,
    disabled,
    className: FIELD,
    onClick: (event: React.MouseEvent) => event.stopPropagation(),
  };
  switch (field.kind) {
    case "checkbox":
    case "radio": {
      const on = field.kind === "radio" ? value === widget.option : values.length > 0;
      return (
        <input
          {...common}
          type={field.kind}
          // El navegador agrupa las opciones por este nombre.
          name={field.name}
          aria-label={widget.option ?? field.name}
          checked={on}
          // Deshabilitada se vería gris, y en el PDF la tilde es negra.
          disabled={false}
          aria-disabled={disabled}
          tabIndex={disabled ? -1 : undefined}
          onChange={() =>
            setField(field.name, field.kind === "radio" ? [widget.option ?? ""] : on ? [] : ["on"])
          }
          className={`absolute m-0 accent-[#1d4ed8] ${disabled ? "pointer-events-none" : ""}`}
          style={box}
        />
      );
    }
    case "dropdown":
    case "list":
      return (
        <select
          {...common}
          multiple={field.multiple === true}
          size={field.kind === "list" ? 2 : undefined}
          value={field.multiple ? [...values] : value}
          onChange={(event) =>
            setField(
              field.name,
              Array.from(event.target.selectedOptions, (option) => option.value).filter(Boolean),
            )
          }
          style={{ ...box, ...letter }}
        >
          {field.multiple ? null : <option value="" />}
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    case "text":
      return field.multiline ? (
        <textarea
          {...common}
          value={value}
          maxLength={field.maxLength}
          onChange={(event) => write(event.target.value)}
          className={`${FIELD} resize-none`}
          style={{ ...box, ...letter, fontSize: points(Math.min(12, widget.bbox.height), page) }}
        />
      ) : (
        <input
          {...common}
          type="text"
          value={value}
          maxLength={field.maxLength}
          onChange={(event) => write(event.target.value)}
          style={{ ...box, ...letter }}
        />
      );
  }
}

const STAMP_NAME: Readonly<Record<FillStamp["kind"], string>> = {
  text: "Texto agregado",
  check: "Tilde",
  cross: "Cruz",
  signature: "Tu firma",
  image: "Imagen",
  highlight: "Resaltado",
  pen: "Dibujo",
  line: "Línea",
  arrow: "Flecha",
  rect: "Recuadro",
  ellipse: "Círculo",
};
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
/** Solo se agarran del trazo: adentro de un recuadro se puede tocar lo que haya. */
const OUTLINED: ReadonlySet<FillStamp["kind"]> = new Set([
  "rect",
  "ellipse",
  "pen",
  "line",
  "arrow",
]);
/** Cuánto de más se puede errarle a un trazo fino, en puntos. */
const GRAB = 12;
/** Con menos que esto fue un clic, no un arrastre. */
const DRAG_PX = 3;

function erase(stamp: FillStamp): void {
  removeStamp(stamp.id);
  showToast({
    title: `${STAMP_NAME[stamp.kind]}: fuera de la página`,
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoStamps }],
  });
}

function Stamp({
  stamp,
  page,
  editable,
}: {
  readonly stamp: FillStamp;
  readonly page: PageSize;
  readonly editable: boolean;
}) {
  const selected = useFillStore((state) => state.selected === stamp.id) && editable;
  const drag = useRef<{
    readonly how: "move" | "stretch";
    readonly x: number;
    readonly y: number;
    readonly scale: number;
    readonly from: FillStamp;
    moved: boolean;
  } | null>(null);

  function grab(event: PointerEvent<HTMLElement>, how: "move" | "stretch"): void {
    const sheet = event.currentTarget.closest("[role=group]");
    if (!editable || sheet === null || event.button !== 0) return;
    event.stopPropagation();
    selectStamp(stamp.id);
    drag.current = {
      how,
      x: event.clientX,
      y: event.clientY,
      scale: page.width / sheet.getBoundingClientRect().width,
      from: stamp,
      moved: false,
    };
  }

  function follow(event: PointerEvent<HTMLElement>): void {
    const start = drag.current;
    if (start === null) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.moved) {
      if (Math.hypot(dx, dy) < DRAG_PX) return;
      start.moved = true;
      startStampChange();
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const { from, scale } = start;
    if (start.how === "move") dragStampTo(from.id, from.x + dx * scale, from.y + dy * scale);
    else {
      const wider = (from.width + dx * scale) / from.width;
      const taller = (from.height + dy * scale) / from.height;
      stretchStamp(from, wider, taller);
    }
  }

  const release = () => {
    drag.current = null;
  };
  const box = placeOf(stamp, page);
  return (
    <div
      role="button"
      data-stamp={stamp.kind}
      tabIndex={editable ? 0 : -1}
      aria-label={`${STAMP_NAME[stamp.kind]}. Con las flechas se mueve y con Suprimir se saca`}
      onClick={(event) => event.stopPropagation()}
      onFocus={() => {
        if (editable) selectStamp(stamp.id);
      }}
      onKeyDown={(event) => {
        if (!editable || event.target !== event.currentTarget) return;
        const step = ARROWS[event.key];
        if (step !== undefined) nudgeStamp(stamp.id, step[0] * 2, step[1] * 2);
        else if (event.key === "Delete" || event.key === "Backspace") erase(stamp);
        else return;
        event.preventDefault();
      }}
      onPointerDown={(event) => grab(event, "move")}
      onPointerMove={follow}
      onPointerUp={release}
      onPointerCancel={release}
      className={`absolute touch-none focus:outline-none ${editable ? "cursor-grab" : ""} ${
        OUTLINED.has(stamp.kind) ? "pointer-events-none" : ""
      } ${
        selected
          ? "rounded-[2px] outline outline-[1.5px] outline-offset-[3px] outline-[#2563eb]"
          : ""
      }`}
      // El texto mide lo que ocupa; lo demás, su caja.
      style={stamp.kind === "text" ? { left: box.left, top: box.top } : box}
    >
      {stamp.kind === "text" ? (
        <StampText stamp={stamp} page={page} editable={editable} />
      ) : (
        <StampPicture stamp={stamp} grabbable={editable} />
      )}
      {selected ? (
        <>
          <button
            type="button"
            aria-label="Sacar de la página"
            title="Sacar de la página"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => erase(stamp)}
            className="pointer-events-auto absolute -right-4 -top-4 flex h-6 w-6 items-center justify-center rounded-full bg-[#111827] text-white"
          >
            <XIcon className="h-3 w-3" aria-hidden />
          </button>
          <span
            title="Cambiar el tamaño"
            onPointerDown={(event) => grab(event, "stretch")}
            onPointerMove={follow}
            onPointerUp={release}
            onPointerCancel={release}
            className="pointer-events-auto absolute -bottom-2 -right-2 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-[#2563eb]"
          />
        </>
      ) : null}
    </div>
  );
}

/** Todo lo que no es un texto. */
function StampPicture({
  stamp,
  grabbable = false,
}: {
  readonly stamp: FillStamp;
  readonly grabbable?: boolean;
}) {
  const { width, height } = stamp;
  switch (stamp.kind) {
    case "text":
      return null;
    case "signature":
    case "image":
      return <img src={stamp.picture.url} alt="" draggable={false} className="h-full w-full" />;
    case "check":
    case "cross":
      return (
        <svg viewBox="0 0 24 24" aria-hidden className="h-full w-full">
          <path
            d={stamp.kind === "check" ? "M3 13 9 20 21 4" : "M4 4 20 20M20 4 4 20"}
            fill="none"
            stroke="#000"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "highlight":
      return (
        <div
          className="h-full w-full opacity-50 mix-blend-multiply"
          style={{ backgroundColor: stamp.color }}
        />
      );
    default: {
      const line = {
        fill: "none",
        stroke: stamp.color,
        strokeWidth: stamp.lineWidth,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      } as const;
      const shape = (extra: React.SVGProps<SVGElement>) => {
        const props = { ...line, ...extra } as object;
        if (stamp.kind === "rect") return <rect width={width} height={height} {...props} />;
        if (stamp.kind === "ellipse") {
          const [rx, ry] = [width / 2, height / 2];
          return <ellipse cx={rx} cy={ry} rx={rx} ry={ry} {...props} />;
        }
        return "points" in stamp ? <path d={strokePath(stamp)} {...props} /> : null;
      };
      return (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden
          className="block h-full w-full overflow-visible"
        >
          {shape({})}
          {grabbable
            ? shape({
                stroke: "transparent",
                strokeWidth: stamp.lineWidth + GRAB,
                className: "[pointer-events:stroke]",
              })
            : null}
        </svg>
      );
    }
  }
}

function StampText({
  stamp,
  page,
  editable,
}: {
  readonly stamp: Extract<FillStamp, { kind: "text" }>;
  readonly page: PageSize;
  readonly editable: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { id, text, fontSize, font, bold, color } = stamp;
  // El que se acaba de poner vacío espera que se escriba.
  useLayoutEffect(() => {
    if (ref.current?.value === "") ref.current.focus({ preventScroll: true });
  }, []);
  // Lo que ocupa en la pantalla es lo que se le manda al motor.
  useLayoutEffect(() => {
    const area = ref.current;
    const sheet = area?.closest("[role=group]");
    if (!area || !sheet || text === "") return;
    const scale = page.width / sheet.getBoundingClientRect().width;
    const own = area.getBoundingClientRect();
    measureStamp(id, own.width * scale, own.height * scale);
  }, [id, text, fontSize, font, bold, page]);
  return (
    <textarea
      ref={ref}
      aria-label="Texto agregado"
      placeholder="Escribí acá"
      rows={1}
      value={text}
      disabled={!editable}
      spellCheck={false}
      onChange={(event) => writeStamp(id, event.target.value)}
      className="block resize-none overflow-hidden whitespace-pre border-0 bg-transparent p-0 [field-sizing:content] placeholder:text-[#5b6472] focus:outline-none"
      style={{
        fontFamily: FONT_CSS[font],
        fontWeight: bold ? 700 : 400,
        lineHeight: LINE_HEIGHT,
        color,
        fontSize: points(fontSize, page),
      }}
    />
  );
}
