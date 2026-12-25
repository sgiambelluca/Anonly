/**
 * `applyEdits.ts` — las ediciones de entidades como acciones del usuario, cada
 * una una entrada de la pila de deshacer (ADR-172 §2).
 *
 * Todas siguen el mismo patrón: `recordEdit(label)` **antes** de emitir
 * (el punto del estado previo), los pedidos de siempre por `actions`, y —si
 * la superficie lo lleva— el toast con "Deshacer" (`editToast`). El undo ya no
 * se arma acá con la operación contraria (la restitución grupo por grupo que
 * tenía `undoableEdits.ts`, retirada por ADR-172 §4): vuelve al punto de
 * restauración, que es exacto también donde no había inversa.
 *
 * La decisión pura (qué grupos cambian, qué dice el toast) vive en los
 * módulos de al lado; acá solo se emite y se avisa.
 */

import type {
  EditPreviewGroup,
  EntityGroup,
  EntityTypeId,
  PersonGenderChoice,
  ReplacementMode,
} from "@anonly/anonymization-core";

import { actions } from "../../core-adapter/actions.js";
import { useEntitiesStore } from "../../store/entities.store.js";
import { showToast } from "../common/toast.js";
import { removedGroupOverlapReveal } from "../conflicts/conflictResolution.js";

import { editToast, recordEdit } from "./editHistory.js";
import { typeChangeToastText } from "./editPreviews.js";
import { typeSingular } from "./entityTypeLabels.js";
import { SUGGESTIONS_DONE_TEXT, suggestionDecisionText } from "./suggestionWalk.js";
import {
  discardedTextToastText,
  enabledToastText,
  groupsToToggle,
  removedToastText,
} from "./undoableEdits.js";
import { currentUserTypes } from "./useUserTypes.js";

/**
 * Habilitar/deshabilitar uno o varios grupos. Cubre las dos superficies que
 * llegan acá: el checkbox de una fila y la cascada de una cabecera de tipo
 * (que en un tipo grande apaga decenas de grupos con un click).
 */
export function applyEnabled(params: {
  readonly groups: ReadonlyArray<EntityGroup>;
  readonly next: boolean;
  readonly label: string;
  readonly isType: boolean;
}): void {
  const changing = groupsToToggle(params.groups, params.next);
  if (changing.length === 0) return;

  const title = enabledToastText({
    count: changing.length,
    label: params.label,
    isType: params.isType,
    next: params.next,
  });
  const recorded = recordEdit(title);
  for (const entry of changing) {
    actions.updateGroup(entry.groupId, { enabled: params.next });
  }
  showToast(editToast({ title }, recorded));
}

/**
 * Decidir una sugerencia (ADR-281 §1). «No es un dato» se emite aunque el grupo
 * ya esté apagado: es la decisión lo que limpia `needsReview` (ADR-094 §4).
 */
export function applySuggestion(params: {
  readonly group: EntityGroup;
  readonly hide: boolean;
  /** Era la última: el aviso dice que ya están todas. */
  readonly last: boolean;
}): void {
  const title = suggestionDecisionText(params.group.canonicalValue, params.hide);
  const recorded = recordEdit(title);
  actions.updateGroup(params.group.id, { enabled: params.hide });
  showToast(
    editToast({ title, ...(params.last ? { description: SUGGESTIONS_DONE_TEXT } : {}) }, recorded),
  );
}

/** Editar a mano el valor de reemplazo (`EditReplacementDialog`). */
export function applyReplacementValue(params: {
  readonly group: EntityGroup;
  readonly value: string;
}): void {
  const { group, value } = params;
  const title = `«${group.canonicalValue}» se reemplaza por «${value}»`;
  const recorded = recordEdit(title);
  actions.updateGroup(group.id, { replacementValue: value });
  showToast(editToast({ title }, recorded));
}

/**
 * "Restaurar valor calculado" / "Volver al calculado" (ADR-078 §3):
 * re-aplicar el MISMO modo recalcula el valor y apaga el flag. Sin API nueva.
 */
export function restoreComputedValue(group: EntityGroup): void {
  const title = `«${group.canonicalValue}» volvió al reemplazo calculado`;
  const recorded = recordEdit(title);
  actions.updateGroup(group.id, { replacementMode: group.replacementMode });
  showToast(editToast({ title }, recorded));
}

/**
 * El género de una persona (ADR-069 §4). Es un control de la fila, como el
 * modo: sin toast, pero entra a la pila (ADR-172 §2).
 */
export function applyPersonGender(params: {
  readonly groupId: string;
  readonly label: string;
  readonly next: PersonGenderChoice;
}): void {
  recordEdit(`Género de «${params.label}»`);
  actions.updateGroup(params.groupId, { personGender: params.next });
}

/**
 * El modo de un grupo puesto desde el aviso de espacio justo (ADR-062 §3):
 * tapar con negro. Entra a la pila como cualquier cambio de modo.
 *
 * Confirma como el cambio de modo de la fila (ADR-215 §1, `Components.md`
 * §3.11): toast con "Deshacer" **solo si** el texto estaba escrito a mano,
 * porque cambiar el modo lo descarta. Sin texto a mano, no hay toast.
 */
export function applyGroupMode(group: EntityGroup, mode: ReplacementMode): void {
  const recorded = recordEdit(`«${group.canonicalValue}» cambia de modo`);
  actions.updateGroup(group.id, { replacementMode: mode });
  if (!group.replacementValueUserSet) return;
  showToast(editToast({ title: discardedTextToastText(group.canonicalValue) }, recorded));
}

/**
 * Dejar un dato a la vista desde el aviso de espacio justo: deshabilitarlo.
 *
 * Es el mismo cambio que destildar la casilla de la fila, así que confirma
 * igual: el toast con "Deshacer" de `applyEnabled` (ADR-215 §1, que corrige el
 * Contexto §3 — hasta entonces esta salida no avisaba nada).
 */
export function applyLeaveVisible(group: EntityGroup): void {
  applyEnabled({ groups: [group], next: false, label: group.canonicalValue, isType: false });
}

/**
 * "Cambiar tipo…" (ADR-082 §6). `next` es la vista previa del Core, para el toast.
 * Un tipo nuevo se crea antes, en el cuadro «Nuevo tipo de entidad» del
 * selector (ADR-250 §5): acá el tipo ya existe.
 */
export function applyTypeChange(
  group: EntityGroup,
  type: EntityTypeId,
  next: EditPreviewGroup | undefined,
): boolean {
  const text = typeChangeToastText(
    group.canonicalValue,
    typeSingular(type, currentUserTypes()),
    next,
  );
  const recorded = recordEdit(text.title);
  actions.updateGroup(group.id, { type });
  showToast(editToast(text, recorded));
  return true;
}

/**
 * "Fusionar con…": los N pedidos de `mergePlan` son **una** entrada de la
 * pila (ADR-172 §2).
 */
export function applyMerge(params: {
  readonly steps: ReadonlyArray<{ readonly sourceGroupId: string; readonly targetGroupId: string }>;
  readonly toast: { readonly title: string; readonly description?: string } | null;
  readonly historyLabel: string;
}): void {
  const recorded = recordEdit(params.historyLabel);
  for (const step of params.steps) {
    actions.mergeGroups(step.sourceGroupId, step.targetGroupId);
  }
  if (params.toast !== null) showToast(editToast(params.toast, recorded));
}

/** "Dividir…". */
export function applySplit(params: {
  readonly group: EntityGroup;
  readonly occurrenceIds: ReadonlyArray<string>;
  readonly toast: { readonly title: string; readonly description?: string };
}): void {
  const recorded = recordEdit(params.toast.title);
  actions.splitGroup(params.group.id, params.occurrenceIds);
  showToast(editToast(params.toast, recorded));
}

/**
 * "Eliminar entidad" (ADR-171 §5): borrar la regla de grupo y pedir la
 * eliminación son **un** punto de deshacer.
 *
 * **ADR-175 §1**: si este mismo pedido resuelve solo un conflicto
 * `heldManual` de este grupo —la detección que chocaba con algo marcado a
 * mano desaparece, así que lo marcado deja de estar retenido y se oculta—,
 * el toast lo dice en vez del de siempre. `actions.removeGroup` emite
 * `GROUP_REMOVE_REQUESTED` **sync** (`04_Event_System.md` §10): para cuando
 * la llamada vuelve, `entities.store.conflicts` ya refleja la resolución, si
 * la hubo — comparar el snapshot de antes contra el de después alcanza, sin
 * esperar ningún evento por separado.
 */
export function applyRemove(group: EntityGroup): void {
  const conflictsBefore = useEntitiesStore.getState().conflicts;
  const recorded = recordEdit(`Eliminaste «${group.canonicalValue}»`);
  actions.removeGroup(group.id);
  const conflictsAfter = useEntitiesStore.getState().conflicts;

  const reveal = removedGroupOverlapReveal({ conflictsBefore, conflictsAfter, groupId: group.id });
  const text =
    reveal !== null
      ? {
          title: `Eliminaste «${group.canonicalValue}»`,
          description: `Lo que marcaste («${reveal.value}») ahora se oculta`,
          tone: "deletion" as const,
        }
      : { ...removedToastText(group.canonicalValue), tone: "deletion" as const };
  showToast(editToast(text, recorded));
}

/**
 * Resolver un conflicto (ADR-083): elegir la grafía y el tipo son una sola
 * decisión del usuario y una sola entrada de la pila.
 *
 * **Confirma con un toast con «Deshacer»** cuando el tipo elegido cambia el del
 * grupo (`currentType`): «{valor}» ahora es {Tipo} · Se reemplaza como {token}
 * (`Conflicto.dc.html`, `Components.md` §6.2). El token sale de la vista previa
 * del Core, pedida **antes** de resolver. Sin `currentType` o sin cambio de tipo
 * no hay toast: no cambió nada que avisar.
 */
export function applyConflictResolution(params: {
  readonly conflictId: string;
  readonly groupId: string;
  readonly spelling: string | null;
  readonly entityType: EntityTypeId | undefined;
  readonly currentType?: EntityTypeId | undefined;
  readonly label: string;
}): void {
  const retype =
    params.entityType !== undefined &&
    params.currentType !== undefined &&
    params.entityType !== params.currentType
      ? params.entityType
      : null;
  const next =
    retype !== null
      ? (actions.previewEdit({ kind: "type", groupId: params.groupId, type: retype })?.groups[0] ??
        undefined)
      : undefined;
  const recorded = recordEdit(`Revisaste «${params.label}»`);
  if (params.spelling !== null) {
    actions.updateGroup(params.groupId, { canonicalValue: params.spelling });
  }
  actions.resolveConflict(
    params.conflictId,
    params.entityType !== undefined ? { entityType: params.entityType } : undefined,
  );
  if (retype !== null) {
    showToast(
      editToast(
        typeChangeToastText(params.label, typeSingular(retype, currentUserTypes()), next),
        recorded,
      ),
    );
  }
}

/**
 * `ManualOverlapDialog` (ADR-174 §3-§4, ADR-175 §4, `Components.md` §6.3):
 * el usuario elige quién gana, y esa elección vale para **todos** los
 * `conflictIds` del diálogo — un `resolveConflict` por conflicto, con el
 * mismo `winner`, dentro de **una sola** entrada de deshacer.
 */
export function applyManualOverlapResolution(params: {
  readonly conflictIds: ReadonlyArray<string>;
  readonly winner: "manual" | "detected";
  readonly value: string;
  /** Cuántos datos distintos entran en la decisión: más de uno al agregar una lista. */
  readonly valueCount?: number;
}): void {
  const count = params.conflictIds.length;
  const many = params.valueCount !== undefined && params.valueCount > 1;
  const what = many ? `${params.valueCount} datos` : `«${params.value}»`;
  const recorded = recordEdit(
    count === 1 ? `Resolviste el choque de ${what}` : `Resolviste ${count} choques de ${what}`,
  );
  for (const conflictId of params.conflictIds) {
    actions.resolveConflict(conflictId, { winner: params.winner });
  }
  // Copy literal de ADR-175 §4 / `Components.md` §6.3: "Ocultaste «X»" /
  // "Dejaste lo que ya estaba detectado", con " en N lugares" solo si N > 1.
  const suffix = count > 1 ? ` en ${count} lugares` : "";
  showToast(
    editToast(
      {
        title:
          params.winner === "manual"
            ? `Ocultaste ${what}${suffix}`
            : `Dejaste lo que ya estaba detectado${suffix}`,
        tone: "success",
      },
      recorded,
    ),
  );
}
