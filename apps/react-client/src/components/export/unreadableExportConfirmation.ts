/**
 * `unreadableExportConfirmation.ts` — ADR-190 §4: qué páginas quedan
 * pendientes al pedir el export (`unreadableInk` y ninguna entidad, misma
 * regla que el aviso de `PageCanvas`, `ui/Components.md` §5.4/§7.1), y cómo
 * se arma `ExportOptions.coveredPages` a partir de esa lista + lo que el
 * usuario destildó en la confirmación.
 *
 * Funciones puras y testeables en Node: los tests de `apps/react-client`
 * corren sin jsdom (mismo criterio que `canvasDimensions.ts`,
 * `exportPreflight.ts`).
 */

import type { EntityGroup, EntityTypeId } from "@anonly/anonymization-core";

import { pageHasEntity } from "../../store/entities.store.js";
import { describePages } from "../viewer/incompletePages.js";

export interface PendingPage {
  readonly pageIndex: number;
  /** `ink`: tiene contenido ilegible (ADR-190). `failed`: su lectura falló (ADR-279). */
  readonly reason: "ink" | "failed";
  /** Tiene algo marcado: taparla entera también tapa lo que sí se leyó. */
  readonly hasEntity: boolean;
}

/**
 * Las páginas pendientes, en orden: las que tienen `unreadableInk` y ninguna
 * entidad, y todas las que no se pudieron leer (ADR-281 §4).
 */
export function computePendingPages(
  unreadableInkPages: ReadonlySet<number>,
  unreadPages: ReadonlyArray<number>,
  groupsByType: ReadonlyMap<EntityTypeId, ReadonlyArray<EntityGroup>>,
): ReadonlyArray<PendingPage> {
  const failed = new Set(unreadPages);
  return [...new Set([...unreadableInkPages, ...failed])]
    .sort((a, b) => a - b)
    .map((pageIndex): PendingPage => ({
      pageIndex,
      reason: failed.has(pageIndex) ? "failed" : "ink",
      hasEntity: pageHasEntity(groupsByType, pageIndex),
    }))
    .filter((page) => page.reason === "failed" || !page.hasEntity);
}

/** Las que arrancan sin «Tapar la página entera»: tienen datos marcados. */
export function initialUncheckedPages(
  pendingPages: ReadonlyArray<PendingPage>,
): ReadonlySet<number> {
  return new Set(pendingPages.filter((page) => page.hasEntity).map((page) => page.pageIndex));
}

export const PENDING_REASON_TEXT: Readonly<Record<PendingPage["reason"], string>> = {
  ink: "Tiene contenido que no se pudo leer",
  failed: "Falló la lectura",
};

export function pendingPagesIntro(pendingPages: ReadonlyArray<PendingPage>): string {
  return pendingPages.some((page) => page.hasEntity)
    ? "Estas páginas no se pudieron leer del todo."
    : "Estas páginas no se pudieron leer y no tienen nada marcado para tapar.";
}

export interface NamesWarning {
  readonly title: string;
  readonly text: string;
}

/** `null` si se buscaron nombres en todas (ADR-279 §1). */
export function namesNotSearchedWarning(pages: ReadonlyArray<number>): NamesWarning | null {
  if (pages.length === 0) return null;
  return {
    title: `No se buscaron nombres en ${pages.length === 1 ? "1 página" : `${pages.length} páginas`}`,
    text: `Puede haber datos sin ocultar en ${describePages(pages)}.`,
  };
}

/**
 * `coveredPages` a partir de la lista de pendientes y las filas que el
 * usuario destildó (`uncheckedPages`). "Tapar la página entera" viene **marcado
 * por defecto** (`ui/Components.md` §7.1): una página pendiente entra en
 * `coveredPages` salvo que su fila se haya destildado a mano.
 */
export function buildCoveredPages(
  pendingPages: ReadonlyArray<PendingPage>,
  uncheckedPages: ReadonlySet<number>,
): ReadonlyArray<number> {
  return pendingPages
    .map((page) => page.pageIndex)
    .filter((pageIndex) => !uncheckedPages.has(pageIndex));
}
