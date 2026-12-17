/**
 * `unseenOnly.ts` — si una entidad aparece solo en el texto que no se ve
 * (ADR-247 §3, `Components.md` §13c.3).
 *
 * Una entidad con todas sus apariciones en páginas `origin: "unseen-text"`
 * lleva la etiqueta «Solo en texto que no se ve»: en el PDF no aparece, y en
 * el Word limpio se reemplaza en su lugar. Sin resumen (ADR-249), o sin
 * páginas así, ninguna la lleva.
 *
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import type { DocumentOverview, OccurrenceRef } from "@anonly/anonymization-core";

export const UNSEEN_ONLY_LABEL = "Solo en texto que no se ve";
export const UNSEEN_ONLY_TOOLTIP =
  "Aparece solo en el texto que no se ve: en el PDF no aparece, y en el Word limpio se reemplaza en su lugar.";

/** Los índices de las páginas del texto que no se ve. */
export function unseenPageSet(overview: DocumentOverview | null): ReadonlySet<number> {
  const pages = new Set<number>();
  overview?.pages.forEach((page, index) => {
    if (page.origin === "unseen-text") pages.add(index);
  });
  return pages;
}

export function isUnseenOnly(
  group: { readonly members: ReadonlyArray<Pick<OccurrenceRef, "pageIndex">> },
  unseenPages: ReadonlySet<number>,
): boolean {
  if (unseenPages.size === 0 || group.members.length === 0) return false;
  return group.members.every((member) => unseenPages.has(member.pageIndex));
}
