import type { DocumentOverview, PageOverview } from "@anonly/anonymization-core";

/** El resumen de un documento analizado, con las páginas que pida el test. */
export function makeOverview(pages: ReadonlyArray<PageOverview> = []): DocumentOverview {
  return { pageCount: pages.length, pages };
}
