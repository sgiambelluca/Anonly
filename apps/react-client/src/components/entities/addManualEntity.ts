/**
 * `addManualEntity.ts` — el camino común de las tres vías de agregado
 * (ADR-061 §3, ADR-169 §7): el diálogo "Agregar entidad", la selección sobre
 * el original y la lupa.
 *
 * Espera el resultado (ADR-114 §2: con la promesa suelta, "no se encontró" y
 * "se agregaron 18" se veían igual) y, si se agregó, muestra el toast de
 * confirmación con "Ver en la lista", que lleva la fila a la vista y la
 * resalta (`entities.store.flashGroupId`). Hasta ADR-169 ninguna de las tres
 * vías confirmaba nada: el usuario no sabía si se había agregado.
 *
 * Toma el punto de deshacer **antes** de agregar (ADR-172 §2): un agregado,
 * por cualquiera de las tres vías, es una entrada de la pila, y su toast
 * lleva "Deshacer" junto a "Ver en la lista".
 *
 * **ADR-174 §4 / ADR-175 §3-§4**: si el resultado trae `heldConflictIds`, no
 * hay toast — se abre `ManualOverlapDialog` (vía `manualOverlapController.ts`,
 * porque este módulo no renderiza nada) con **todos** esos ids: una sola
 * decisión para todo el agregado.
 *
 * **N-3 (ronda 1) / ADR-175 §3**: si no encontró nada, no cambió nada
 * (`not-found`/`no-op`), o el resultado rompió el invariante del Core
 * (`"error"`), la entrada de deshacer que se registró antes de agregar se
 * retira (`discardLastEdit`): no hay nada que deshacer.
 *
 * La decisión y el texto son puros (`manualEntityFeedback.ts`); acá solo se
 * emite y se muestra.
 */

import type {
  EntityTypeId,
  ManualEntityRequest,
  ManualEntityResult,
} from "@anonly/anonymization-core";

import { actions } from "../../core-adapter/actions.js";
import { useEntitiesStore } from "../../store/entities.store.js";
import { showToast } from "../common/toast.js";
import { openManualOverlapDialog } from "../conflicts/manualOverlapController.js";

import { discardLastEdit, editToast, recordEdit } from "./editHistory.js";
import { linesAddedText, linesNotFoundText } from "./entityLines.js";
import {
  describeManualAdd,
  manualEntityFeedback,
  resolveAddedGroup,
  type ManualEntityFeedback,
} from "./manualEntityFeedback.js";
import { currentUserTypes } from "./useUserTypes.js";

/**
 * Un tipo nuevo se crea antes, en el cuadro «Nuevo tipo de entidad» del
 * selector (ADR-250 §5): acá `request.entityType` ya existe.
 */
export async function addManualEntityWithFeedback(
  request: ManualEntityRequest,
): Promise<ManualEntityFeedback> {
  const recorded = recordEdit(`Agregaste «${request.value}»`);
  const userTypes = currentUserTypes();
  let result: ManualEntityResult | null;
  try {
    result = await actions.addManualEntity(request);
  } catch (error: unknown) {
    // Rechaza con el análisis fallido o cortado (ADR-277): nada cambió.
    if (recorded) discardLastEdit();
    console.error("No se pudo agregar la entidad.", error);
    showToast({ title: `No se pudo agregar «${request.value}».`, tone: "error" });
    return "error";
  }
  const feedback = manualEntityFeedback(result);

  // `result !== null` en cada rama es siempre cierto para el feedback que la
  // guarda espera (`manualEntityFeedback` lee esos campos DE `result` para
  // devolverlo), pero el narrowing es del `if`, no de la llamada — se repite
  // la guarda para no necesitar una aserción no-nula.

  if (feedback === "held" && result !== null) {
    openManualOverlapDialog(result.heldConflictIds);
    return feedback;
  }

  if (feedback === "added" && result !== null) {
    const group = resolveAddedGroup(
      useEntitiesStore.getState().groupsByType,
      result.groupIds,
      request.entityType,
    );
    const text = describeManualAdd({
      value: request.value,
      entityType: request.entityType,
      occurrenceCount: result.occurrenceCount,
      group,
      userTypes,
    });
    showToast(
      editToast(
        {
          ...text,
          tone: "success",
          ...(group !== undefined
            ? {
                actions: [
                  {
                    label: "Ver en la lista",
                    run: () => useEntitiesStore.getState().setFlashGroupId(group.id),
                  },
                ],
              }
            : {}),
        },
        recorded,
      ),
    );
    return feedback;
  }

  if (feedback === "error") {
    // ADR-175 §3: `occurrenceCount > 0` sin `heldConflictIds` ni `groupIds`
    // rompe el invariante del Core — nunca se dice "no se encontró" sobre
    // algo que el Core sí encontró. Se retira la entrada fantasma, se avisa
    // con un toast de error y se loguea para poder investigarlo.
    if (recorded) discardLastEdit();
    console.error(
      `No se pudo agregar «${request.value}»: ManualEntityResult rompió su invariante ` +
        "(occurrenceCount > 0 sin heldConflictIds ni groupIds, ADR-175 §3).",
      result,
    );
    showToast({ title: `No se pudo agregar «${request.value}».`, tone: "error" });
    return feedback;
  }

  // "not-found" / "no-op" (o, defensivamente, "held"/"added" sin resultado):
  // nada cambió, la entrada que se registró arriba no tiene qué deshacer
  // (N-3, ronda 1).
  if (recorded) discardLastEdit();
  return feedback;
}

/**
 * Varios datos del mismo tipo (ADR-281 §2): un solo punto de deshacer, un solo
 * aviso, y los choques de todos en un mismo diálogo. Devuelve los que no se
 * encontraron, o `null` si no entró ninguno. Si uno falla, los anteriores ya
 * están: el aviso los cuenta y se pueden deshacer.
 */
export async function addManualEntities(
  values: ReadonlyArray<string>,
  entityType: EntityTypeId,
): Promise<ReadonlyArray<string> | null> {
  const recorded = recordEdit(linesAddedText(values.length, []).title);
  const notFound: string[] = [];
  const held: string[] = [];
  let added = 0;
  let failed = false;
  for (const value of values) {
    try {
      const result = await actions.addManualEntity({ value, entityType });
      const feedback = manualEntityFeedback(result);
      if (feedback === "held" && result !== null) held.push(...result.heldConflictIds);
      if (feedback === "not-found") notFound.push(value);
      else if (feedback === "error") failed = true;
      else if (feedback === "added") added += 1;
    } catch (error: unknown) {
      console.error("No se pudo agregar un dato de la lista.", error);
      failed = true;
      break;
    }
  }
  if (added === 0 && held.length === 0) {
    if (recorded) discardLastEdit();
    if (failed) showToast({ title: "No se pudieron agregar los datos.", tone: "error" });
    return failed ? notFound : null;
  }
  if (added === 0) {
    // Lo único que entró choca con otro dato y lo muestra su diálogo; el resto se avisa acá.
    if (failed) showToast({ title: "No se pudieron agregar todos los datos.", tone: "error" });
    else if (notFound.length > 0) {
      showToast({ title: linesNotFoundText(notFound), tone: "warning" });
    }
  } else {
    const text = linesAddedText(added, notFound);
    showToast(
      editToast(
        failed
          ? { ...text, description: "El resto no se pudo agregar.", tone: "warning" }
          : { ...text, tone: "success" },
        recorded,
      ),
    );
  }
  if (held.length > 0) openManualOverlapDialog(held);
  return notFound;
}
