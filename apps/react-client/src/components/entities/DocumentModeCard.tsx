/**
 * `DocumentModeCard` (`ui/Components.md` §13d.2, ADR-250 §3; nivel documento
 * de ADR-087 §3). Reemplaza a la caja de dos líneas de `DocumentModeSelect`.
 *
 * Una tarjeta de **un renglón**, arriba del árbol y fuera de él: es el control
 * de mayor alcance, y no estando entre las filas no puede confundirse con una.
 * Lleva el nombre y el modo, con el mismo disparador que el tipo y la fila
 * (`ModeTrigger`, peso de nivel).
 *
 * **Avisa sin crecer** (UX-10): con entidades de modo propio la tarjeta se pone
 * ámbar, con un triángulo y «1 editada» o «N editadas»; su globo explica que
 * cambiar este modo las pisa. Sin filas que vayan a cambiar no dice nada más,
 * aunque quede una regla sin filas: sale la línea «Se aplica a todas las
 * entidades.». Nunca se señala solo con color: ícono + texto, en
 * `warning-strong` (contraste AA).
 *
 * **Barre todo** al aplicarse: reglas de tipo y de grupo (§3.1b regla 3).
 * "Todo el documento" significa todo, y por eso lleva la fricción más alta de
 * los tres niveles — confirmación cuando hay algo que romper, y toast con
 * "Deshacer" siempre. Su menú **no ofrece «Iniciales»** (ADR-251 §5).
 */

import type { ReplacementMode } from "@anonly/anonymization-core";
import { FileTextIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useEntitiesStore } from "../../store/entities.store.js";
import { useRulesStore } from "../../store/rules.store.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";
import { Tooltip } from "../common/Tooltip.js";

import { applyModeAtLevel } from "./applyMode.js";
import {
  countEntitiesWithOwnMode,
  countOverrides,
  describeEditedCount,
  describeOverrides,
  describeOwnModeTooltip,
  needsConfirmation,
  planApplyDocumentMode,
  resolveDocumentMode,
} from "./modeLevels.js";
import { ModeSelectMenu, ModeTrigger } from "./ModeSelectMenu.js";
import {
  DOCUMENT_MODES,
  REPLACEMENT_MODE_LABEL,
  REPLACEMENT_MODE_SHORT_LABEL,
} from "./replacementModeOptions.js";

export function DocumentModeCard() {
  const rules = useRulesStore((state) => state.rules);
  const groupsByType = useEntitiesStore((state) => state.groupsByType);
  const [pendingMode, setPendingMode] = useState<ReplacementMode | null>(null);

  const current = resolveDocumentMode(rules);
  const groups = Array.from(groupsByType.values()).flat();
  // Solo cuentan las reglas que tocan alguna fila (ADR-250 §3): una que quedó
  // sin filas no enciende el ámbar ni pide confirmación.
  const counts = countOverrides(rules, groups);
  const atRisk = needsConfirmation(counts);
  const withOwnMode = countEntitiesWithOwnMode(rules, groups);

  function apply(mode: ReplacementMode): void {
    applyModeAtLevel({
      plan: planApplyDocumentMode(rules),
      scope: "global",
      mode,
      historyLabel: `Todo el documento → ${REPLACEMENT_MODE_LABEL[mode]}`,
      toastText: `Todo el documento → ${REPLACEMENT_MODE_LABEL[mode]}`,
    });
  }

  function handleSelect(mode: ReplacementMode): void {
    if (atRisk) {
      setPendingMode(mode);
      return;
    }
    apply(mode);
  }

  return (
    <>
      <div
        className={`flex h-10 items-center gap-2 rounded-[10px] border pl-3 pr-[23px] transition-colors ${
          atRisk ? "border-warning-strong/40 bg-warning/15" : "border-border bg-bg-primary"
        }`}
      >
        <FileTextIcon className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden />
        <span className="shrink-0 text-sm font-semibold text-text-primary">Todo el documento</span>
        <span
          aria-live="polite"
          className="flex min-w-0 flex-1 items-center gap-[5px] text-[13px] font-medium text-warning-strong"
        >
          {atRisk ? (
            <>
              <TriangleAlertIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <Tooltip content={describeOwnModeTooltip(withOwnMode)}>
                <span
                  // Enfocable: el globo abre también con el teclado (ADR-250 §3).
                  tabIndex={0}
                  aria-label={describeOwnModeTooltip(withOwnMode)}
                  className="min-w-0 truncate rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {describeEditedCount(withOwnMode)}
                </span>
              </Tooltip>
            </>
          ) : null}
        </span>
        <ModeSelectMenu
          current={current}
          previews={null}
          onSelect={handleSelect}
          modes={DOCUMENT_MODES}
          subject="todo el documento"
          align="right"
          className="shrink-0"
        >
          {({ open, toggle }) => (
            <ModeTrigger
              mode={current}
              label={REPLACEMENT_MODE_SHORT_LABEL[current]}
              weight="level"
              open={open}
              onClick={toggle}
              aria-label={`Modo de reemplazo de todo el documento: ${REPLACEMENT_MODE_LABEL[current]}`}
            />
          )}
        </ModeSelectMenu>
      </div>

      <ConfirmDialog
        open={pendingMode !== null}
        title="¿Cambiar el modo de todo el documento?"
        message={`Vas a reemplazar los ajustes de ${describeOverrides(counts)} que modificaste a mano.`}
        confirmLabel="Cambiar todo"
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
