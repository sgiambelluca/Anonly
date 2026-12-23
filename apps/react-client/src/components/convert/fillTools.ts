/**
 * `fillTools.ts` — lo que se agrega al completar y firmar un PDF (ADR-258 §8):
 * qué mide, dónde cae y cómo se pide. Módulo puro. Todo en puntos, como se ve la
 * página.
 */

import type {
  EncodedPageImage,
  PdfFieldValue,
  PdfForm,
  PdfStamp,
} from "@anonly/anonymization-core";

export type StampTool = "text" | "date" | "check" | "cross" | "signature";
export type PageSize = PdfForm["pages"][number];

export interface Signature {
  readonly url: string;
  readonly image: EncodedPageImage;
}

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
    | { readonly kind: "text"; readonly text: string; readonly fontSize: number }
    | { readonly kind: "check" | "cross" }
    | { readonly kind: "signature"; readonly signature: Signature }
  );

const TEXT_SIZE = 12;
const MARK_SIZE = 14;
const SIGNATURE_WIDTH = 150;
const MIN_SIDE = 6;
const TEXT_SIZES = { min: 6, max: 72 };
/** El interlineado con el que el motor escribe (Convert_Engine.md §6.18). */
export const LINE_HEIGHT = 1.2;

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
  tool: StampTool,
  at: { readonly pageIndex: number; readonly x: number; readonly y: number },
  page: PageSize,
  {
    id,
    now,
    signature,
  }: { readonly id: string; readonly now: Date; readonly signature: Signature | null },
): FillStamp | null {
  const { pageIndex } = at;
  if (tool === "text" || tool === "date") {
    const height = TEXT_SIZE * LINE_HEIGHT;
    return inside(
      {
        id,
        pageIndex,
        kind: "text",
        text: tool === "date" ? todayText(now) : "",
        fontSize: TEXT_SIZE,
        x: at.x,
        y: at.y - height / 2,
        width: 60,
        height,
      },
      page,
    );
  }
  let mark:
    | { readonly kind: "check" | "cross" }
    | { readonly kind: "signature"; readonly signature: Signature };
  let width = MARK_SIZE;
  let height = MARK_SIZE;
  if (tool === "signature") {
    if (signature === null) return null;
    mark = { kind: "signature", signature };
    const { widthPx, heightPx } = signature.image;
    // Una firma en una hoja chica no la tapa entera.
    width = Math.min(SIGNATURE_WIDTH, page.width / 2, (page.height / 2) * (widthPx / heightPx));
    height = (width * heightPx) / widthPx;
  } else mark = { kind: tool };
  return inside(
    { id, pageIndex, ...mark, width, height, x: at.x - width / 2, y: at.y - height / 2 },
    page,
  );
}

export function moveStamp(stamp: FillStamp, x: number, y: number, page: PageSize): FillStamp {
  return inside({ ...stamp, x, y }, page);
}

/** Estirar desde la esquina de abajo a la derecha: en proporción. Un texto cambia el tamaño de la letra. */
export function scaleStamp(stamp: FillStamp, factor: number, page: PageSize): FillStamp {
  const fits = Math.min(
    (page.width - stamp.x) / stamp.width,
    (page.height - stamp.y) / stamp.height,
  );
  const least = MIN_SIDE / Math.min(stamp.width, stamp.height);
  if (stamp.kind === "text") {
    const fontSize = clamp(stamp.fontSize * Math.min(factor, fits), TEXT_SIZES.min, TEXT_SIZES.max);
    const by = fontSize / stamp.fontSize;
    return { ...stamp, fontSize, width: stamp.width * by, height: stamp.height * by };
  }
  const by = Math.max(Math.min(factor, fits), Math.min(1, least));
  return { ...stamp, width: stamp.width * by, height: stamp.height * by };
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
        return text === "" ? [] : [{ ...base, kind: "text", text, fontSize: stamp.fontSize }];
      }
      case "signature":
        return [{ ...base, kind: "image", image: stamp.signature.image }];
      default:
        return [{ ...base, kind: stamp.kind }];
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
