/**
 * `pageTools.ts` — las herramientas de páginas de «Convertir archivos» (ADR-258
 * §5, §9 y §10): las páginas que se ordenan, los cortes y las opciones de cada
 * una. Módulo puro.
 */

import type { ArrangedPage, PdfCrop, PdfSplit, PdfCompression } from "@anonly/anonymization-core";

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

export interface PdfToolOptions {
  readonly splitBy: PdfSplit["by"];
  /** La página que abre cada parte nueva, desde 0 (`PdfSplit.cuts`). */
  readonly cuts: readonly number[];
  readonly splitMegas: string;
  readonly cropBy: PdfCrop["mode"];
  readonly cropMillimeters: string;
  readonly numberAt: "center" | "right";
  readonly skipFirst: boolean;
  readonly watermark: string;
  readonly restrict: boolean;
  /** «Pasar a imágenes»: la página entera, o las fotos que tiene adentro. */
  readonly imagesOf: "pages" | "photos";
  readonly imageFormat: "png" | "jpeg";
  readonly removeHiddenText: boolean;
  readonly compress: PdfCompression["mode"];
  readonly compressMegas: string;
}

export const DEFAULT_PDF_OPTIONS: PdfToolOptions = {
  splitBy: "cuts",
  cuts: [],
  splitMegas: "10",
  cropBy: "content",
  cropMillimeters: "10",
  numberAt: "center",
  skipFirst: false,
  watermark: "BORRADOR",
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

export interface SplitPart {
  readonly number: number;
  readonly pages: string;
}

/** Qué páginas lleva cada parte, contadas desde 1. */
export function partsOf(cuts: readonly number[], pageCount: number): readonly SplitPart[] {
  const starts = [0, ...cuts];
  return starts.map((from, index) => {
    const to = starts[index + 1] ?? pageCount;
    return {
      number: index + 1,
      pages: to - from === 1 ? `página ${to}` : `páginas ${from + 1} a ${to}`,
    };
  });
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
