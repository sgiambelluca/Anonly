/**
 * Las páginas que el análisis no pudo terminar (ADR-279 §1) y cómo se nombran.
 * Salen del resumen del documento, así que el aviso se va cuando se resuelve.
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import type { DocumentOverview } from "@anonly/anonymization-core";

export interface IncompletePages {
  /** No se pudo leer su texto. */
  readonly unread: ReadonlyArray<number>;
  /** Se leyeron, pero no se buscaron nombres. */
  readonly namesNotSearched: ReadonlyArray<number>;
}

export function incompletePages(overview: DocumentOverview | null): IncompletePages {
  const unread: number[] = [];
  const namesNotSearched: number[] = [];
  overview?.pages.forEach((page, index) => {
    if (page.unread === true) unread.push(index);
    if (page.namesNotSearched === true) namesNotSearched.push(index);
  });
  return { unread, namesNotSearched };
}

export function hasIncompletePages(pages: IncompletePages): boolean {
  return pages.unread.length > 0 || pages.namesNotSearched.length > 0;
}

/** «la página 4», «las páginas 9 a 11», «las páginas 2, 5 y 9 a 11». */
export function describePages(pages: ReadonlyArray<number>): string {
  const ranges: Array<{ readonly from: number; to: number }> = [];
  for (const pageIndex of pages) {
    const number = pageIndex + 1;
    const last = ranges[ranges.length - 1];
    if (last !== undefined && last.to === number - 1) last.to = number;
    else ranges.push({ from: number, to: number });
  }
  const parts = ranges.flatMap(({ from, to }) =>
    to - from >= 2 ? [`${from} a ${to}`] : from === to ? [`${from}`] : [`${from}`, `${to}`],
  );
  const list =
    parts.length <= 1
      ? (parts[0] ?? "")
      : `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
  return pages.length === 1 ? `la página ${list}` : `las páginas ${list}`;
}
