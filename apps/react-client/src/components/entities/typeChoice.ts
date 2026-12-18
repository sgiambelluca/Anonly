/**
 * `typeChoice.ts` — las flechas del `EntityTypePicker` (`Components.md` §8.10).
 *
 * Desde ADR-250 §5 la elección de tipo es solo el tipo elegido: «Nuevo tipo de
 * entidad» crea el tipo en su cuadro flotante y lo deja elegido, así que los
 * contenedores ya no tienen un tipo nuevo a medio escribir.
 *
 * Puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

import type { EntityTypeId } from "@anonly/anonymization-core";

/**
 * A qué tipo llevan las flechas del `EntityTypePicker`: el siguiente o el
 * anterior de `selectable`, en ronda. Sin un elegido de la lista, → va al
 * primero y ← al último.
 */
export function typeByArrow(
  selectable: ReadonlyArray<EntityTypeId>,
  value: EntityTypeId,
  step: 1 | -1,
): EntityTypeId | undefined {
  if (selectable.length === 0) return undefined;
  const at = selectable.indexOf(value);
  if (at === -1) return step === 1 ? selectable[0] : selectable[selectable.length - 1];
  return selectable[(at + step + selectable.length) % selectable.length];
}
