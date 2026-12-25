/**
 * El recorrido de las sugerencias «?» (ADR-281 §1): una detrás de otra, con un
 * contador que no cambia mientras se avanza. La cola se arma al tocar
 * «Revisar», como en `conflictWalk.ts`; acá además se puede volver atrás.
 *
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import type { EntityGroup } from "@anonly/anonymization-core";

export interface SuggestionWalk {
  readonly ids: ReadonlyArray<string>;
  /** Cuál se está mostrando. Siempre un índice válido de `ids`. */
  readonly index: number;
}

/** Las sugerencias sin decidir, en el orden en que se ven. */
export function pendingSuggestions(
  groupsInOrder: ReadonlyArray<EntityGroup>,
): ReadonlyArray<EntityGroup> {
  return groupsInOrder.filter((group) => group.needsReview);
}

/** `null` si no hay nada que recorrer. */
export function startSuggestionWalk(pending: ReadonlyArray<EntityGroup>): SuggestionWalk | null {
  return pending.length === 0 ? null : { ids: pending.map((group) => group.id), index: 0 };
}

function find(
  walk: SuggestionWalk,
  pending: ReadonlySet<string>,
  from: number,
  step: 1 | -1,
): SuggestionWalk | null {
  for (let index = from; index >= 0 && index < walk.ids.length; index += step) {
    const id = walk.ids[index];
    if (id !== undefined && pending.has(id)) return { ids: walk.ids, index };
  }
  return null;
}

/** La siguiente o la anterior sin decidir; `null` si para ese lado no queda ninguna. */
export function stepSuggestionWalk(
  walk: SuggestionWalk,
  pending: ReadonlySet<string>,
  step: 1 | -1,
): SuggestionWalk | null {
  return find(walk, pending, walk.index + step, step);
}

/**
 * Dónde queda el recorrido después de un cambio: en la misma si sigue sin
 * decidir (también se puede decidir desde la fila), si no en la siguiente, y si
 * no en una anterior que se haya salteado. `null` ⇒ terminó.
 */
export function settleSuggestionWalk(
  walk: SuggestionWalk,
  pending: ReadonlySet<string>,
): SuggestionWalk | null {
  return find(walk, pending, walk.index, 1) ?? find(walk, pending, walk.index, -1);
}

export function suggestionCountText(count: number): string {
  return count === 1 ? "1 sugerencia por revisar" : `${count} sugerencias por revisar`;
}

export function suggestionDecisionText(value: string, hide: boolean): string {
  return hide ? `«${value}» queda oculto` : `«${value}» queda a la vista`;
}

export const SUGGESTIONS_DONE_TEXT = "Sugerencias revisadas";
