/**
 * `ReplacementModeSelect` (`ui/Components.md` §3.4, ADR-087 §3.1a).
 *
 * Nivel fila de los tres de §3.4. Desde ADR-250 §3 los tres niveles usan el
 * mismo disparador (`ModeTrigger`): glifo, nombre corto y flecha. La fila que
 * hereda va **ghost** —sin borde y en gris—; la que **tiene decisión propia**
 * —una `Rule` de scope `group` para ese grupo— lleva borde y fondo de acento
 * y el nombre en negrita: no va a seguir a la cabecera de su tipo. El borde ya
 * no se confunde con el chip del tipo, porque el tipo dejó el chip relleno con
 * su color.
 *
 * **Escribe una `Rule` de scope `group`, no `GROUP_UPDATE_REQUESTED`**, y ese
 * es el cambio de comportamiento de ADR-087 §3.1a. Motivo, verificado en
 * `grouping.engine.ts`:
 *
 * ```js
 * group.replacementMode = replacementMode;                    // lo elegido
 * group.replacementMode = resolveMode(group, session.rules);  // y se lo pisa
 * ```
 *
 * `resolveMode` chequea las reglas **antes** que `group.replacementMode`, así
 * que con una regla de tipo vigente el selector de la fila era **inerte**.
 * Hasta este rediseño casi no se notaba porque nadie usaba el panel de Reglas;
 * con §3.9/§3.10 creando reglas de rutina, habría pasado a ser el
 * comportamiento normal.
 *
 * **Sin toast**, salvo un caso (§3.3): es la acción más frecuente de la app y
 * es autoevidente y autorreversible con el mismo control, así que un toast por
 * cada una sería ruido que arrastra la credibilidad de los toasts de los otros
 * dos niveles. La excepción es el grupo con el valor escrito a mano, donde
 * cambiar el modo **destruye ese texto sin vuelta**.
 */

import type { EntityGroup, ReplacementMode } from "@anonly/anonymization-core";

import { useRulesStore } from "../../store/rules.store.js";

import { applyModeAtLevel } from "./applyMode.js";
import { hasOwnDecision, planApplyGroupMode } from "./modeLevels.js";
import { ModeSelectMenu, ModeTrigger } from "./ModeSelectMenu.js";
import {
  modesForType,
  REPLACEMENT_MODE_LABEL,
  REPLACEMENT_MODE_SHORT_LABEL,
} from "./replacementModeOptions.js";
import { discardedTextToastText } from "./undoableEdits.js";

export interface ReplacementModeSelectProps {
  readonly group: EntityGroup;
  /** ADR-169 §2: la fila se resalta mientras el menú está abierto. */
  readonly onOpenChange?: (open: boolean) => void;
}

export function ReplacementModeSelect({ group, onOpenChange }: ReplacementModeSelectProps) {
  const rules = useRulesStore((state) => state.rules);
  const ownDecision = hasOwnDecision(rules, group.id);
  const current = group.replacementMode;

  function handleSelect(mode: ReplacementMode): void {
    if (mode === current) return;

    applyModeAtLevel({
      plan: planApplyGroupMode(rules, group.id),
      scope: "group",
      mode,
      groupId: group.id,
      historyLabel: `${group.canonicalValue} → ${REPLACEMENT_MODE_LABEL[mode]}`,
      // `Components.md` §3.4d/§3.11: la fila no lleva toast —es la acción más
      // frecuente y es autoevidente—, salvo el único caso donde se pierde algo
      // de verdad: cambiar el modo recalcula `replacementValue` y descarta el
      // texto escrito a mano. Con o sin toast, entra a la pila (ADR-172 §3).
      toastText: group.replacementValueUserSet
        ? discardedTextToastText(group.canonicalValue)
        : null,
    });
  }

  return (
    <ModeSelectMenu
      current={current}
      // ADR-170 §1: las vistas previas exactas de esta entidad.
      previews={group.replacementPreviews}
      onSelect={handleSelect}
      modes={modesForType(group.type)}
      subject={group.canonicalValue}
      {...(onOpenChange !== undefined ? { onOpenChange } : {})}
      align="right"
      // Ranura de ancho fijo (ADR-250 §3, UX-10): la columna de la grilla mide
      // lo mismo que el disparador.
      className="w-[10.25rem]"
    >
      {({ open, toggle }) => (
        <ModeTrigger
          mode={current}
          label={REPLACEMENT_MODE_SHORT_LABEL[current]}
          weight={ownDecision ? "own" : "inherit"}
          open={open}
          onClick={toggle}
          aria-label={`Modo de reemplazo de ${group.canonicalValue}: ${REPLACEMENT_MODE_LABEL[current]}${
            ownDecision ? " (propio, no sigue a su categoría)" : ""
          }`}
        />
      )}
    </ModeSelectMenu>
  );
}
