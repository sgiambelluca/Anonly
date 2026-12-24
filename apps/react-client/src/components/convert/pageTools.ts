/**
 * `pageTools.ts` — las herramientas de páginas de «Convertir archivos» (ADR-258
 * §5, §9 y §10): las páginas que se ordenan, los cortes y las opciones de cada
 * una. Módulo puro.
 */

import type {
  ArrangedPage,
  PdfCompression,
  PdfCrop,
  PdfFontFamily,
  PdfNumbering,
  PdfSplit,
  PdfWatermark,
} from "@anonly/anonymization-core";

import type { DrawColor } from "./drawStyle.js";
import type { PickedImage } from "./pickedImage.js";

/** Una página de la grilla. */
export interface GridPage {
  readonly key: string;
  /** «Página 3», o «Página 2 de Anexo.pdf» si vino de otro PDF. */
  readonly name: string;
  /** Lo que se lee debajo: «3», o «A2» si vino de otro PDF. */
  readonly label: string;
  readonly fileId: string;
  readonly pageIndex: number;
  readonly rotation: ArrangedPage["rotation"];
  readonly inserted?: true;
}

/** Cuántas veces el tamaño de siempre puede medir una hoja de la grilla. */
export const SHEET_SCALES = [1, 1.5, 2, 3, 4] as const;
export type SheetScale = (typeof SHEET_SCALES)[number];

/** El tamaño siguiente o el anterior; `null` si no hay más. */
export function nextScale(scale: SheetScale, by: -1 | 1): SheetScale | null {
  return SHEET_SCALES[SHEET_SCALES.indexOf(scale) + by] ?? null;
}

/** Lo que escribió el usuario: puede no servir todavía. */
export interface TypedRange {
  readonly from: string;
  readonly to: string;
}

export interface PdfToolOptions {
  readonly splitBy: PdfSplit["by"];
  /** La página que abre cada parte nueva, desde 0 (`PdfSplit.cuts`). */
  readonly cuts: readonly number[];
  readonly ranges: readonly TypedRange[];
  readonly joinRanges: boolean;
  readonly splitEvery: string;
  readonly splitMegas: string;
  readonly cropBy: PdfCrop["mode"];
  readonly cropMillimeters: string;
  readonly numberAt: Pick<PdfNumbering, "vertical" | "horizontal">;
  readonly numberTemplate: (typeof NUMBER_TEMPLATES)[number];
  readonly numberMargin: number;
  readonly numberFont: PdfFontFamily;
  readonly numberSize: number;
  readonly numberColor: DrawColor;
  /** «1-3, 8»; `null` son todas. */
  readonly numberPages: string | null;
  readonly numberFirst: string;
  readonly facing: boolean;
  readonly markWith: PdfWatermark["content"]["kind"];
  readonly markText: string;
  readonly markImage: (PickedImage & { readonly name: string }) | null;
  readonly markDirection: PdfWatermark["direction"];
  readonly markRepeat: boolean;
  /** En porcentaje. */
  readonly markSize: number;
  readonly markOpacity: number;
  readonly markColor: DrawColor;
  readonly markLayer: PdfWatermark["layer"];
  readonly markPages: string | null;
  readonly restrict: boolean;
  /** «Pasar a imágenes»: la página entera, o las fotos que tiene adentro. */
  readonly imagesOf: "pages" | "photos";
  readonly imageFormat: "png" | "jpeg";
  readonly removeHiddenText: boolean;
  readonly compress: PdfCompression["mode"];
  readonly compressMegas: string;
}

export const NUMBER_TEMPLATES = ["{n}", "{n} de {total}", "Página {n}"] as const;
/** Chico, normal y grande, en puntos. */
export const NUMBER_MARGINS = [
  { value: 20, label: "Chico" },
  { value: 34, label: "Normal" },
  { value: 56, label: "Grande" },
] as const;

export const DEFAULT_PDF_OPTIONS: PdfToolOptions = {
  splitBy: "cuts",
  cuts: [],
  ranges: [{ from: "1", to: "1" }],
  joinRanges: false,
  splitEvery: "2",
  splitMegas: "10",
  cropBy: "content",
  cropMillimeters: "10",
  numberAt: { vertical: "bottom", horizontal: "center" },
  numberTemplate: "{n}",
  numberMargin: 34,
  numberFont: "helvetica",
  numberSize: 12,
  numberColor: "#111827",
  numberPages: null,
  numberFirst: "1",
  facing: false,
  markWith: "text",
  markText: "BORRADOR",
  markImage: null,
  markDirection: "diagonal",
  markRepeat: false,
  markSize: 60,
  markOpacity: 25,
  markColor: "#6b7280",
  markLayer: "above",
  markPages: null,
  restrict: false,
  imagesOf: "pages",
  imageFormat: "png",
  removeHiddenText: false,
  compress: "balanced",
  compressMegas: "5",
};

export const WATERMARK_MAX_CHARS = 60;
const POINTS_PER_MILLIMETER = 72 / 25.4;
/** El mega de los límites de un correo; con el de Windows, una parte podría pasarse. */
const BYTES_PER_MEGA = 1_000_000;

export function pagesOf(fileId: string, pageCount: number): readonly GridPage[] {
  return Array.from({ length: pageCount }, (_, pageIndex) => ({
    key: `${fileId}:${pageIndex}`,
    name: `Página ${pageIndex + 1}`,
    label: String(pageIndex + 1),
    fileId,
    pageIndex,
    rotation: 0,
  }));
}

/** Las páginas que presta otro PDF. `nth` es cuántos se insertaron antes. */
export function insertedPages(
  fileId: string,
  fileName: string,
  pageCount: number,
  nth: number,
): readonly GridPage[] {
  const letter = String.fromCharCode(65 + (nth % 26));
  return pagesOf(fileId, pageCount).map((page) => ({
    ...page,
    name: `${page.name} de ${fileName}`,
    label: `${letter}${page.label}`,
    inserted: true,
  }));
}

export function movePage(
  pages: readonly GridPage[],
  key: string,
  targetKey: string,
): readonly GridPage[] {
  const from = pages.findIndex((page) => page.key === key);
  const to = pages.findIndex((page) => page.key === targetKey);
  if (from < 0 || to < 0 || from === to) return pages;
  const next = [...pages];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function rotatePage(pages: readonly GridPage[], key: string): readonly GridPage[] {
  return pages.map((page) =>
    page.key === key
      ? { ...page, rotation: ((page.rotation + 90) % 360) as GridPage["rotation"] }
      : page,
  );
}

/** Todavía están como en el archivo. */
export function isUntouched(pages: readonly GridPage[], pageCount: number): boolean {
  return (
    pages.length === pageCount &&
    pages.every(
      (page, index) => page.pageIndex === index && page.rotation === 0 && page.inserted !== true,
    )
  );
}

/** «Quedan 8 de 10 páginas», «12 páginas, con 2 de Anexo.pdf»; `null` si no cambió nada. */
export function arrangedDetail(
  pages: readonly GridPage[],
  pageCount: number,
  guestNames: ReadonlyMap<string, string>,
): string | null {
  const inserted = pages.filter((page) => page.inserted === true);
  const names = new Set(inserted.map((page) => guestNames.get(page.fileId) ?? ""));
  if (inserted.length > 0) {
    const from = names.size === 1 ? `de ${[...names][0]}` : `de ${names.size} archivos`;
    return `${pages.length} páginas, con ${inserted.length} ${from}`;
  }
  if (pages.length === pageCount) return null;
  return pages.length === 1
    ? `Queda 1 de ${pageCount} páginas`
    : `Quedan ${pages.length} de ${pageCount} páginas`;
}

export function toggleCut(cuts: readonly number[], page: number): readonly number[] {
  return cuts.includes(page)
    ? cuts.filter((cut) => cut !== page)
    : [...cuts, page].sort((a, b) => a - b);
}

const whole = (typed: string): number | null =>
  /^\s*\d{1,6}\s*$/.test(typed) ? Number(typed) : null;

/**
 * «1-3, 8» son las páginas 0, 1, 2 y 7. `null` si no se entiende, o si el PDF no
 * tiene ninguna de esas.
 */
export function parsePages(typed: string, pageCount: number): readonly number[] | null {
  const pages = new Set<number>();
  for (const piece of typed.replace(/,\s*$/, "").split(",")) {
    const [from, to] = (/^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(piece) ?? []).slice(1);
    if (from === undefined) return null;
    const ends = [Number(from), Number(to ?? from)];
    const last = Math.min(Math.max(...ends), pageCount);
    for (let page = Math.max(1, Math.min(...ends)); page <= last; page += 1) pages.add(page - 1);
  }
  return pages.size === 0 ? null : [...pages].sort((a, b) => a - b);
}

/** Desde 0. `null` si falta un número, o la página no está. Da lo mismo cuál va primero. */
export function parseRange(
  { from, to }: TypedRange,
  pageCount: number,
): { readonly from: number; readonly to: number } | null {
  const [a, b] = [whole(from), whole(to)];
  if (a === null || b === null || Math.min(a, b) < 1 || Math.max(a, b) > pageCount) return null;
  return { from: Math.min(a, b) - 1, to: Math.max(a, b) - 1 };
}

/** El rango que sigue al último, hasta el final. */
export function nextRange(ranges: readonly TypedRange[], pageCount: number): TypedRange {
  const last = Math.max(
    0,
    ...ranges.map(({ from, to }) => Math.max(whole(from) ?? 0, whole(to) ?? 0)),
  );
  return { from: String(Math.min(pageCount, last + 1)), to: String(pageCount) };
}

/** `null`: falta marcar o escribir algo. */
export function splitFor(options: PdfToolOptions, pageCount: number): PdfSplit | null {
  switch (options.splitBy) {
    case "cuts":
      return options.cuts.length === 0 ? null : { by: "cuts", cuts: options.cuts };
    case "ranges": {
      const ranges = options.ranges.flatMap((range) => parseRange(range, pageCount) ?? []);
      return ranges.length < options.ranges.length || ranges.length === 0
        ? null
        : { by: "ranges", ranges, join: options.joinRanges };
    }
    case "every": {
      const count = whole(options.splitEvery) ?? 0;
      return count < 1 ? null : { by: "every", count };
    }
    case "size": {
      const maxBytes = megasToBytes(options.splitMegas);
      return maxBytes === null ? null : { by: "size", maxBytes };
    }
  }
}

/** En qué partes sale cada página, desde 0; una lista vacía es una que queda afuera. */
export function partsByPage(
  split: PdfSplit | null,
  sizeCuts: readonly number[] | null,
  pageCount: number,
): readonly (readonly number[])[] {
  const pages = Array.from({ length: pageCount }, (_, page) => page);
  if (split?.by === "ranges") {
    return pages.map((page) =>
      split.ranges.flatMap(({ from, to }, part) => (page >= from && page <= to ? [part] : [])),
    );
  }
  if (split?.by === "every") return pages.map((page) => [Math.floor(page / split.count)]);
  const cuts = split?.by === "cuts" ? split.cuts : split?.by === "size" ? (sizeCuts ?? []) : [];
  return pages.map((page) => [cuts.filter((cut) => cut <= page).length]);
}

/** `null`: lo escrito no sirve. */
export function numberingFor(options: PdfToolOptions, pageCount: number): PdfNumbering | null {
  const first = whole(options.numberFirst);
  const pages =
    options.numberPages === null ? undefined : parsePages(options.numberPages, pageCount);
  if (first === null || pages === null) return null;
  return {
    ...options.numberAt,
    margin: options.numberMargin,
    template: options.numberTemplate,
    first,
    facing: options.facing && options.numberAt.horizontal !== "center",
    style: {
      font: options.numberFont,
      fontSize: options.numberSize,
      color: options.numberColor,
    },
    ...(pages === undefined ? {} : { pages }),
  };
}

export function watermarkFor(options: PdfToolOptions, pageCount: number): PdfWatermark | null {
  const text = options.markText.trim();
  const pages = options.markPages === null ? undefined : parsePages(options.markPages, pageCount);
  const content: PdfWatermark["content"] | null =
    options.markWith === "text"
      ? text === ""
        ? null
        : { kind: "text", text, color: options.markColor }
      : options.markImage === null
        ? null
        : { kind: "image", image: options.markImage.image };
  if (content === null || pages === null) return null;
  return {
    content,
    direction: options.markDirection,
    repeat: options.markRepeat,
    size: options.markSize / 100,
    opacity: options.markOpacity / 100,
    layer: options.markLayer,
    ...(pages === undefined ? {} : { pages }),
  };
}

function positive(typed: string): number | null {
  const value = Number(typed.replace(",", "."));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** `null` si lo escrito no sirve. */
export function megasToBytes(typed: string): number | null {
  const megas = positive(typed);
  return megas === null ? null : Math.floor(megas * BYTES_PER_MEGA);
}

export function cropFor({ cropBy, cropMillimeters }: PdfToolOptions): PdfCrop | null {
  if (cropBy === "content") return { mode: "content" };
  const millimeters = positive(cropMillimeters);
  return millimeters === null
    ? null
    : { mode: "margin", points: millimeters * POINTS_PER_MILLIMETER };
}
