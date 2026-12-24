/**
 * `fillTools.ts` — lo que se agrega al editar y firmar un PDF (ADR-258 §8 y
 * ADR-272 §1): qué mide, dónde cae y cómo se pide. Módulo puro. Todo en puntos,
 * como se ve la página.
 */

import type { PdfFieldValue, PdfFontFamily, PdfForm, PdfStamp } from "@anonly/anonymization-core";

import type { PickedImage } from "./pickedImage.js";

/** Se ponen con un clic. */
export type PlaceTool = "text" | "date" | "check" | "cross" | "signature" | "image";
/** Se dibujan arrastrando. */
export type DrawTool = "highlight" | "pen" | "line" | "arrow" | "rect" | "ellipse";
export type StampTool = PlaceTool | DrawTool;
export type PageSize = PdfForm["pages"][number];

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Con qué sale lo próximo que se ponga. */
export interface StampStyle {
  readonly color: string;
  /** El resaltador tiene el suyo: en negro taparía. */
  readonly highlight: string;
  readonly font: PdfFontFamily;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly lineWidth: number;
}
export const DEFAULT_STAMP_STYLE: StampStyle = {
  color: "#111827",
  highlight: "#facc15",
  font: "helvetica",
  fontSize: 12,
  bold: false,
  lineWidth: 2,
};

interface Placed {
  readonly id: string;
  readonly pageIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export type FillStamp = Placed &
  (
    | {
        readonly kind: "text";
        readonly text: string;
        readonly fontSize: number;
        readonly font: PdfFontFamily;
        readonly bold: boolean;
        readonly color: string;
      }
    | { readonly kind: "check" | "cross" }
    | { readonly kind: "signature" | "image"; readonly picture: PickedImage }
    | { readonly kind: "highlight"; readonly color: string }
    | { readonly kind: "rect" | "ellipse"; readonly color: string; readonly lineWidth: number }
    | {
        readonly kind: "pen" | "line" | "arrow";
        /** De 0 a 1 en su caja, como en `PdfStamp`. */
        readonly points: readonly Point[];
        readonly color: string;
        readonly lineWidth: number;
      }
  );

const MARK_SIZE = 14;
const PICTURE_WIDTH = 150;
const MIN_SIDE = 6;
const TEXT_SIZES = { min: 6, max: 72 };
/** Con menos que esto fue un clic y no un dibujo. */
const MIN_DRAWN = 4;
/** Dos puntos del lápiz más cerca que esto son el mismo. */
const PEN_STEP = 0.7;
/** El interlineado con el que el motor escribe (Convert_Engine.md §6.18). */
export const LINE_HEIGHT = 1.2;

const DRAWN: ReadonlySet<string> = new Set<DrawTool>([
  "highlight",
  "pen",
  "line",
  "arrow",
  "rect",
  "ellipse",
]);
export const isDrawTool = (tool: StampTool | null): tool is DrawTool =>
  tool !== null && DRAWN.has(tool);

export function todayText(now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(now.getDate())}/${two(now.getMonth() + 1)}/${now.getFullYear()}`;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/** Adentro de la página, sin cambiarle el tamaño. */
function inside<S extends FillStamp>(stamp: S, page: PageSize): S {
  return {
    ...stamp,
    x: clamp(stamp.x, 0, page.width - stamp.width),
    y: clamp(stamp.y, 0, page.height - stamp.height),
  };
}

/** Lo que se agrega con un clic: una marca, centrada ahí; un texto, desde ahí. */
export function placeStamp(
  tool: PlaceTool,
  at: { readonly pageIndex: number; readonly x: number; readonly y: number },
  page: PageSize,
  {
    id,
    now,
    picture,
    style: { font, fontSize, bold, color },
  }: {
    readonly id: string;
    readonly now: Date;
    /** La firma o la imagen que se va a poner. */
    readonly picture: PickedImage | null;
    readonly style: StampStyle;
  },
): FillStamp | null {
  const { pageIndex } = at;
  if (tool === "text" || tool === "date") {
    const height = fontSize * LINE_HEIGHT;
    const text = tool === "date" ? todayText(now) : "";
    return inside(
      {
        id,
        pageIndex,
        kind: "text",
        text,
        fontSize,
        font,
        bold,
        color,
        x: at.x,
        y: at.y - height / 2,
        width: fontSize * 5,
        height,
      },
      page,
    );
  }
  const centered = (width: number, height: number) => ({
    id,
    pageIndex,
    width,
    height,
    x: at.x - width / 2,
    y: at.y - height / 2,
  });
  if (tool === "check" || tool === "cross") {
    return inside({ ...centered(MARK_SIZE, MARK_SIZE), kind: tool }, page);
  }
  if (picture === null) return null;
  const { widthPx, heightPx } = picture.image;
  // En una hoja chica no la tapa entera.
  const width = Math.min(PICTURE_WIDTH, page.width / 2, (page.height / 2) * (widthPx / heightPx));
  return inside({ ...centered(width, (width * heightPx) / widthPx), kind: tool, picture }, page);
}

/**
 * Lo que se dibujó arrastrando por esos puntos. `null` si casi no se movió. Una
 * caja nunca mide cero: una línea derecha va por el medio de la suya.
 */
export function drawStamp(
  tool: DrawTool,
  pageIndex: number,
  trail: readonly Point[],
  page: PageSize,
  { id, style }: { readonly id: string; readonly style: StampStyle },
): FillStamp | null {
  const kept = trail.map(({ x, y }) => ({
    x: clamp(x, 0, page.width),
    y: clamp(y, 0, page.height),
  }));
  const first = kept[0];
  const last = kept.at(-1);
  if (first === undefined || last === undefined) return null;
  const points =
    tool === "pen"
      ? kept.reduce<Point[]>((line, point) => {
          const before = line.at(-1);
          const near =
            before !== undefined && Math.hypot(point.x - before.x, point.y - before.y) < PEN_STEP;
          return near ? line : [...line, point];
        }, [])
      : [first, last];
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const across = Math.max(...xs) - left;
  const down = Math.max(...ys) - top;
  if (points.length < 2 || Math.hypot(across, down) < MIN_DRAWN) return null;
  const width = Math.max(1, across);
  const height = Math.max(1, down);
  const box = {
    id,
    pageIndex,
    x: left - (width - across) / 2,
    y: top - (height - down) / 2,
    width,
    height,
  };
  const { color, highlight, lineWidth } = style;
  switch (tool) {
    case "highlight":
      return { ...box, kind: tool, color: highlight };
    case "rect":
    case "ellipse":
      return { ...box, kind: tool, color, lineWidth };
    case "pen":
    case "line":
    case "arrow":
      return {
        ...box,
        kind: tool,
        color,
        lineWidth,
        points: points.map(({ x, y }) => ({
          x: clamp((x - box.x) / width, 0, 1),
          y: clamp((y - box.y) / height, 0, 1),
        })),
      };
  }
}

/** El trazo de un lápiz, una línea o una flecha, en puntos desde su caja (Convert_Engine.md §6.18). */
export function strokePath(stamp: Extract<FillStamp, { points: unknown }>): string {
  const points = stamp.points.map(({ x, y }) => ({ x: x * stamp.width, y: y * stamp.height }));
  const write = (line: readonly Point[]) =>
    `M${line.map(({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}`;
  const tip = points.at(-1);
  const before = points.at(-2);
  if (stamp.kind !== "arrow" || tip === undefined || before === undefined) return write(points);
  const angle = Math.atan2(tip.y - before.y, tip.x - before.x);
  const side = 8 + 3 * stamp.lineWidth;
  const barb = (by: number) => ({
    x: tip.x - side * Math.cos(angle + by),
    y: tip.y - side * Math.sin(angle + by),
  });
  return write(points) + write([barb(0.5), tip, barb(-0.5)]);
}

export function moveStamp(stamp: FillStamp, x: number, y: number, page: PageSize): FillStamp {
  return inside({ ...stamp, x, y }, page);
}

/** Una figura se estira libre; lo demás, en proporción. */
const FREE: ReadonlySet<FillStamp["kind"]> = new Set(["highlight", "rect", "ellipse"]);

/**
 * Estirar desde la esquina de abajo a la derecha. Un texto cambia el tamaño de
 * la letra. `across` y `down` son cuántas veces el ancho y el alto de antes.
 */
export function scaleStamp(
  stamp: FillStamp,
  across: number,
  down: number,
  page: PageSize,
): FillStamp {
  const widest = (page.width - stamp.x) / stamp.width;
  const tallest = (page.height - stamp.y) / stamp.height;
  if (FREE.has(stamp.kind)) {
    return {
      ...stamp,
      width: clamp(stamp.width * across, MIN_SIDE, stamp.width * widest),
      height: clamp(stamp.height * down, MIN_SIDE, stamp.height * tallest),
    };
  }
  const factor = Math.min(Math.max(across, down, 0.05), widest, tallest);
  if (stamp.kind === "text") {
    const fontSize = clamp(stamp.fontSize * factor, TEXT_SIZES.min, TEXT_SIZES.max);
    const by = fontSize / stamp.fontSize;
    return { ...stamp, fontSize, width: stamp.width * by, height: stamp.height * by };
  }
  // El lado más largo es el que cuenta: una línea derecha no tiene alto.
  const least = MIN_SIDE / Math.max(stamp.width, stamp.height);
  const by = Math.max(factor, Math.min(1, least));
  return { ...stamp, width: stamp.width * by, height: stamp.height * by };
}

/** Le cambia lo que tenga: a una imagen, nada. */
export function restyleStamp(stamp: FillStamp, patch: Partial<StampStyle>): FillStamp {
  const { color, highlight, lineWidth, font, fontSize, bold } = patch;
  switch (stamp.kind) {
    case "text":
      return {
        ...stamp,
        color: color ?? stamp.color,
        font: font ?? stamp.font,
        fontSize: fontSize ?? stamp.fontSize,
        bold: bold ?? stamp.bold,
      };
    case "highlight":
      return { ...stamp, color: highlight ?? stamp.color };
    case "rect":
    case "ellipse":
    case "pen":
    case "line":
    case "arrow":
      return {
        ...stamp,
        color: color ?? stamp.color,
        lineWidth: lineWidth ?? stamp.lineWidth,
      };
    default:
      return stamp;
  }
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/** Solo lo que cambió. `null` si no hay nada para guardar. */
export function fillContent(
  form: PdfForm | null,
  values: Readonly<Record<string, readonly string[]>>,
  stamps: readonly FillStamp[],
): { readonly fields: readonly PdfFieldValue[]; readonly stamps: readonly PdfStamp[] } | null {
  const fields = (form?.fields ?? []).flatMap(({ name, values: before }) => {
    const after = Object.hasOwn(values, name) ? values[name] : undefined;
    return after === undefined || same(after, before) ? [] : [{ name, values: after }];
  });
  const placed = stamps.flatMap((stamp): PdfStamp[] => {
    const { pageIndex, x, y, width, height } = stamp;
    const base = { pageIndex, bbox: { x, y, width, height } };
    switch (stamp.kind) {
      case "text": {
        const text = stamp.text.trimEnd();
        const { fontSize, font, bold, color } = stamp;
        return text === "" ? [] : [{ ...base, kind: "text", text, fontSize, font, bold, color }];
      }
      case "signature":
      case "image":
        return [{ ...base, kind: "image", image: stamp.picture.image }];
      case "check":
      case "cross":
        return [{ ...base, kind: stamp.kind }];
      case "highlight":
        return [{ ...base, kind: "highlight", color: stamp.color }];
      case "rect":
      case "ellipse":
        return [{ ...base, kind: stamp.kind, color: stamp.color, lineWidth: stamp.lineWidth }];
      default: {
        const { points, color, lineWidth } = stamp;
        const arrow = stamp.kind === "arrow" ? { arrow: true as const } : {};
        return [{ ...base, kind: "path", points, color, lineWidth, ...arrow }];
      }
    }
  });
  return fields.length + placed.length === 0 ? null : { fields, stamps: placed };
}

/** Una zona de papel, en píxeles, para saber qué tan claro es ahí. */
const PAPER_BLOCK = 24;

/**
 * La foto de una firma sobre papel pasa a ser solo el trazo: lo que es tan claro
 * como el papel que tiene alrededor queda transparente. Cambia `rgba`. Devuelve
 * la caja de la tinta, o `null` si no hay ninguna.
 */
export function liftInk(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} | null {
  const luma = (i: number) =>
    0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
  const transparent = rgba.some((value, i) => i % 4 === 3 && value < 128);
  if (!transparent) {
    const columns = Math.ceil(width / PAPER_BLOCK);
    const rows = Math.ceil(height / PAPER_BLOCK);
    const paper = new Float32Array(columns * rows);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const block = Math.floor(y / PAPER_BLOCK) * columns + Math.floor(x / PAPER_BLOCK);
        paper[block] = Math.max(paper[block] ?? 0, luma((y * width + x) * 4));
      }
    }
    // Un trazo grueso puede llenar un bloque: vale el papel de los vecinos.
    const around = (x: number, y: number) => {
      const column = Math.floor(x / PAPER_BLOCK);
      const row = Math.floor(y / PAPER_BLOCK);
      let lightest = 1;
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r += 1) {
        for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c += 1) {
          lightest = Math.max(lightest, paper[r * columns + c] ?? 0);
        }
      }
      return lightest;
    };
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const tone = luma(i) / around(x, y);
        rgba[i + 3] = Math.round(255 * clamp((0.8 - tone) / 0.25, 0, 1));
      }
    }
  }
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((rgba[(y * width + x) * 4 + 3] ?? 0) < 96) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}
