/**
 * `pageLabels.ts` — cómo se nombra cada página y el documento en la revisión
 * (ADR-247 §3, `Components.md` §13c.3).
 *
 * - Una página del documento: «Página 3 de 9», más su forma si tiene nombre
 *   («· diapositiva 16:9», `pageGeometry.ts`). El total son las páginas del
 *   documento, sin las del texto que no se ve.
 * - Una página del texto que no se ve (`origin: "unseen-text"`): «Texto que no
 *   se ve · 1 de N», con la marca «No va en el PDF».
 * - Una página leída con el texto del escáner (`hiddenLayerInWords`) suma la
 *   marca «Leída con el texto del escáner».
 *
 * Sin resumen (antes del primer `Ready`) todo queda como en la 1.1.
 *
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import type { DocumentOverview, SourceFormat } from "@anonly/anonymization-core";

import { pageShapeLabel } from "./pageGeometry.js";

export interface PageLabel {
  readonly text: string;
  /** Es una página del texto que no se ve. */
  readonly unseen: boolean;
  /** Se leyó con el texto del escáner (ADR-245 §7). */
  readonly scannerText: boolean;
}

/** Cuántas páginas son del documento y cuántas del texto que no se ve. */
export function countPages(
  overview: DocumentOverview | null,
  pageCount: number,
): { readonly documentPages: number; readonly unseenPages: number } {
  if (overview === null) return { documentPages: pageCount, unseenPages: 0 };
  let unseen = 0;
  for (const page of overview.pages) if (page.origin === "unseen-text") unseen += 1;
  return { documentPages: overview.pages.length - unseen, unseenPages: unseen };
}

/** El índice de la primera página del texto que no se ve, o `null`. */
export function firstUnseenPageIndex(overview: DocumentOverview | null): number | null {
  if (overview === null) return null;
  const index = overview.pages.findIndex((page) => page.origin === "unseen-text");
  return index < 0 ? null : index;
}

/** Las páginas leídas con el texto del escáner, en orden (ADR-245 §7). */
export function scannerTextPages(overview: DocumentOverview | null): ReadonlyArray<number> {
  if (overview === null) return [];
  const pages: number[] = [];
  overview.pages.forEach((page, index) => {
    if (page.hiddenLayerInWords === true) pages.push(index);
  });
  return pages;
}

export function describePage(
  pageIndex: number,
  overview: DocumentOverview | null,
  pageCount: number,
  sourceFormat: SourceFormat | null,
): PageLabel {
  const page = overview?.pages[pageIndex];
  const { documentPages, unseenPages } = countPages(overview, pageCount);
  if (page?.origin === "unseen-text") {
    const position = pageIndex - documentPages + 1;
    return {
      text: `Texto que no se ve · ${position} de ${unseenPages}`,
      unseen: true,
      scannerText: false,
    };
  }
  const shape = page === undefined ? null : pageShapeLabel(page, sourceFormat);
  const base = `Página ${pageIndex + 1} de ${documentPages}`;
  return {
    text: shape === null ? base : `${base} · ${shape}`,
    unseen: false,
    scannerText: page?.hiddenLayerInWords === true,
  };
}
