/**
 * `TypeModeSelect` (`ui/Components.md` §3.10, ADR-087 §3, nivel tipo).
 *
 * En la banda del tipo, con el mismo disparador que la fila (`ModeTrigger`,
 * ADR-250 §3) y el peso de nivel: borde y fondo. Deja el chip relleno con el
 * color de su categoría: el color ya está en la banda.
 *
 * **Barre las reglas de grupo de sus grupos** al aplicarse (§3.1b regla 2). Sin
 * ese barrido, una fila puesta a mano antes le ganaría para siempre a la
 * cabecera, y uniformar un tipo obligaría a repasar fila por fila.
 *
 * **Estado mixto** (§3.2): cuando los grupos no comparten modo muestra
 * `Varios`, porque no puede mostrar un modo concreto sin mentir sobre las filas
 * que no lo tienen. El menú es el normal — con el barrido, cualquier opción
 * uniforma el tipo, así que no hace falta un ítem especial de "aplicar a
 * todos".
 */

import type { EntityGroup, EntityTypeId, ReplacementMode } from "@anonly/anonymization-core";
import { useState } from "react";

import { useRulesStore } from "../../store/rules.store.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";

import { applyModeAtLevel } from "./applyMode.js";
import { typePlural } from "./entityTypeLabels.js";
import { hasOwnDecision, planApplyTypeMode, resolveTypeHeaderState } from "./modeLevels.js";
import { ModeSelectMenu, ModeTrigger } from "./ModeSelectMenu.js";
import {
  modesForType,
  REPLACEMENT_MODE_LABEL,
  REPLACEMENT_MODE_SHORT_LABEL,
} from "./replacementModeOptions.js";
import { useUserTypes } from "./useUserTypes.js";

export interface TypeModeSelectProps {
  readonly type: EntityTypeId;
  readonly groups: ReadonlyArray<EntityGroup>;
  /**
   * La franja es `sticky` (un contexto de apilamiento propio): mientras el
   * menú está abierto tiene que subir por encima de las franjas siguientes, o
   * el menú queda debajo de ellas.
   */
  readonly onOpenChange?: (open: boolean) => void;
}

export function TypeModeSelect({ type, groups, onOpenChange }: TypeModeSelectProps) {
  const rules = useRulesStore((state) => state.rules);
  const typeName = typePlural(type, useUserTypes());
  const [pendingMode, setPendingMode] = useState<ReplacementMode | null>(null);

  const state = resolveTypeHeaderState(
    rules,
    type,
    groups.map((group) => group.replacementMode),
  );
  const label = state.kind === "mixed" ? "Varios" : REPLACEMENT_MODE_SHORT_LABEL[state.mode];
  const current = state.kind === "mixed" ? null : state.mode;

  const ownDecisionCount = groups.filter((group) => hasOwnDecision(rules, group.id)).length;
  // El primer grupo del tipo como muestra (ADR-087 §4): en este nivel no hay
  // un grupo único, pero un ejemplo con un dato real del propio documento se
  // lee mucho mejor que uno inventado.
  const sampleGroup = groups[0];

  function apply(mode: ReplacementMode): void {
    applyModeAtLevel({
      plan: planApplyTypeMode(rules, type, new Set(groups.map((group) => group.id))),
      scope: "type",
      mode,
      entityType: type,
      historyLabel: `${typeName} → ${REPLACEMENT_MODE_LABEL[mode]}`,
      toastText: `${typeName} → ${REPLACEMENT_MODE_LABEL[mode]}`,
    });
  }

  function handleSelect(mode: ReplacementMode): void {
    // Solo se confirma si el barrido va a destruir algo: sin filas con
    // decisión propia, aplicar un modo de tipo no rompe nada (§3.3).
    if (ownDecisionCount > 0) {
      setPendingMode(mode);
      return;
    }
    apply(mode);
  }

  return (
    <>
      <ModeSelectMenu
        current={current}
        previews={sampleGroup?.replacementPreviews ?? null}
        onSelect={handleSelect}
        modes={modesForType(type)}
        subject={typeName}
        {...(onOpenChange !== undefined ? { onOpenChange } : {})}
        align="right"
        // Ranura de ancho fijo (UX-10: "Varios" y "Tapar con negro" miden
        // distinto), alineada con la del modo de las filas: la banda deja libre
        // lo que ocupa el ⋯ de abajo.
        className="mr-8 w-[10.25rem] shrink-0"
      >
        {({ open, toggle }) => (
          <ModeTrigger
            mode={current}
            label={label}
            weight="level"
            open={open}
            onClick={(event) => {
              // La cabecera entera expande/colapsa el tipo: sin esto, abrir el
              // menú también colapsaría el grupo debajo.
              event.stopPropagation();
              toggle();
            }}
            aria-label={`Modo de reemplazo de ${typeName}: ${
              state.kind === "mixed" ? "Varios" : REPLACEMENT_MODE_LABEL[state.mode]
            }`}
          />
        )}
      </ModeSelectMenu>

      <ConfirmDialog
        open={pendingMode !== null}
        title={`¿Cambiar el modo de ${typeName}?`}
        message={`Vas a reemplazar los ajustes de ${ownDecisionCount} ${
          ownDecisionCount === 1 ? "entidad que modificaste" : "entidades que modificaste"
        } a mano.`}
        confirmLabel="Cambiar todas"
        cancelLabel="Cancelar"
        variant="danger"
        onCancel={() => setPendingMode(null)}
        onConfirm={() => {
          const mode = pendingMode;
          setPendingMode(null);
          if (mode !== null) apply(mode);
        }}
      />
    </>
  );
}
