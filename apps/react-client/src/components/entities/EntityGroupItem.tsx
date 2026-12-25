/**
 * `EntityGroupItem` — una fila de la lista de entidades (`ui/Components.md`
 * §3.3, rediseñada por ADR-169 §2-§4).
 *
 * **Grilla de columnas de ancho fijo** (`entityRowLayout.ts`, UX-10):
 * casilla · N.º · nombre con sus avisos · ×N · género · modo · ⋯ (ADR-250 §3).
 * Solo el nombre encoge; nada que aparezca en la fila corre a otra columna.
 *
 * - **N.º** es `indexInType` con dos dígitos, el mismo número del token
 *   (`[PERSONA 04]`). No se muestra hasta `Ready` (ADR-087 §6.1): durante el
 *   escaneo cada entidad nueva renumera, y la columna sería el único lugar
 *   donde eso se vería.
 * - **Avisos** (ADR-169 §3): conflicto, sugerida y espacio justo, cada uno con
 *   forma y color propios. Desde ADR-250 §3 van dentro de la celda del nombre,
 *   alineados a su borde derecho con 4 px entre ellos: el último termina
 *   siempre en el mismo lugar, y lo que se acorta es el nombre.
 * - **×N**: las apariciones, con el globo «Aparece N veces».
 * - **Género** (ADR-169 §4): ranura siempre reservada; el botón aparece solo
 *   donde ADR-071 lo dice (`isPersonGenderToggleVisible`).
 * - **La fila con un menú abierto** (modo o ⋯) se resalta con fondo y
 *   contorno de acento: es la defensa contra editar la fila equivocada.
 * - **"Ver en la lista"** del toast de un agregado (ADR-169 §7) lleva la fila
 *   a la vista y la resalta un momento (`entities.store.flashGroupId`).
 *
 * El atenuado de un grupo deshabilitado va en las celdas de datos, no en la
 * fila entera: `opacity` de CSS alcanza a los descendientes, y los menús
 * flotantes quedarían ilegibles justo en una entidad apagada. La fila
 * sugerida no se atenúa (ADR-094 §4, `needsReviewRow.ts`).
 *
 * Memoizado (`ui/Components.md` §13 regla 5).
 */

import { ReplacementMode, type EntityGroup } from "@anonly/anonymization-core";
import { memo, useEffect, useRef, useState } from "react";

import { useEntitiesStore } from "../../store/entities.store.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { useViewerStore } from "../../store/viewer.store.js";
import { Checkbox } from "../common/Checkbox.js";
import { ConflictBadge, ResolvedConflictBadge } from "../conflicts/ConflictBadge.js";

import { applyEnabled, restoreComputedValue } from "./applyEdits.js";
import { ChangeTypeDialog } from "./ChangeTypeDialog.js";
import { DegradedBadge } from "./DegradedBadge.js";
import { EditReplacementDialog } from "./EditReplacementDialog.js";
import { describeAppearances, ENTITY_ROW_GRID, ENTITY_ROW_PADDING } from "./entityRowLayout.js";
import { isIndexInTypeVisible } from "./entityTree.js";
import { describeEntityNumber, formatIndexInType } from "./entityTypeLabels.js";
import { GroupContextMenu } from "./GroupContextMenu.js";
import { MergeDialog } from "./MergeDialog.js";
import { NeedsReviewBadge } from "./NeedsReviewBadge.js";
import { buildTreeItemAriaLabel, isRowDimmed } from "./needsReviewRow.js";
import { PersonGenderToggle } from "./PersonGenderToggle.js";
import { isPersonGenderToggleVisible } from "./personGenderVisibility.js";
import { RemoveEntityDialog } from "./RemoveEntityDialog.js";
import { ReplacementModeSelect } from "./ReplacementModeSelect.js";
import { SplitDialog } from "./SplitDialog.js";
import { UnseenOnlyTag } from "./UnseenOnlyTag.js";
import { useUserTypes } from "./useUserTypes.js";

/** Cuánto dura el resaltado de "Ver en la lista". */
const FLASH_MS = 1600;

export interface EntityGroupItemProps {
  readonly group: EntityGroup;
  /** Roving tabindex del árbol — ver la cabecera de `EntitiesPanel`. */
  readonly nodeId: string;
  /** Es la fila que toma el foco. Un booleano: moverlo redibuja dos filas y no todas. */
  readonly active: boolean;
}

function EntityGroupItemImpl({ group, nodeId, active }: EntityGroupItemProps) {
  const conflict = useEntitiesStore((state) =>
    state.conflicts.find((candidate) => candidate.groupId === group.id && !candidate.resolved),
  );
  // ADR-229 §5: con el filtro «con conflicto» activo, un conflicto resuelto lleva su ícono gris.
  const resolvedConflict = useEntitiesStore((state) =>
    state.filters.review.has("conflict")
      ? state.conflicts.find((candidate) => candidate.groupId === group.id && candidate.resolved)
      : undefined,
  );
  const userTypes = useUserTypes();
  const flashing = useEntitiesStore((state) => state.flashGroupId === group.id);
  const showIndex = usePipelineStore((state) => isIndexInTypeVisible(state.stage));
  const [mergeOpen, setMergeOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [changeTypeOpen, setChangeTypeOpen] = useState(false);
  const [editReplacementOpen, setEditReplacementOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!flashing) return;
    rowRef.current?.scrollIntoView({ block: "center" });
    const timer = window.setTimeout(() => {
      useEntitiesStore.getState().setFlashGroupId(null);
    }, FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashing]);

  const menuOpen = modeMenuOpen || actionsMenuOpen;
  const dim = isRowDimmed(group) ? "opacity-50" : "";

  return (
    <div
      ref={rowRef}
      role="treeitem"
      aria-checked={group.enabled}
      aria-label={buildTreeItemAriaLabel(group)}
      data-tree-node-id={nodeId}
      tabIndex={active ? 0 : -1}
      className={`relative h-[42px] border-b border-border last:border-b-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${ENTITY_ROW_GRID} ${ENTITY_ROW_PADDING} ${
        menuOpen
          ? "bg-accent/10 shadow-[inset_0_0_0_1.5px_rgb(var(--color-accent))]"
          : "bg-bg-primary hover:bg-bg-secondary"
      } ${flashing ? "anonly-flash" : ""}`}
    >
      <Checkbox
        checked={group.enabled}
        onCheckedChange={(checked) =>
          applyEnabled({
            groups: [group],
            next: checked,
            label: group.canonicalValue,
            isType: false,
          })
        }
        aria-label={`Habilitar ${group.canonicalValue}`}
      />
      <span
        className={`text-sm tabular-nums text-text-secondary ${dim}`}
        title={
          showIndex ? describeEntityNumber(group.type, group.indexInType, userTypes) : undefined
        }
      >
        {showIndex ? formatIndexInType(group.indexInType) : ""}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={`truncate text-sm text-text-primary ${dim}`} title={group.canonicalValue}>
          {group.canonicalValue}
        </span>
        {group.replacementValueUserSet ? (
          <span
            role="img"
            aria-label="Valor de reemplazo editado manualmente"
            title="Valor de reemplazo editado manualmente"
            className={`h-2 w-2 shrink-0 rounded-full bg-accent ${dim}`}
          />
        ) : null}
        {/* ADR-247 §3: el valor se acorta antes que la etiqueta. */}
        <UnseenOnlyTag group={group} />
        {/*
          ADR-250 §3: los avisos, alineados al borde derecho de la celda. Sin
          avisos el grupo no ocupa nada; el nombre es lo que se acorta.
        */}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {conflict !== undefined ? (
            <ConflictBadge groupId={group.id} />
          ) : resolvedConflict !== undefined ? (
            <ResolvedConflictBadge conflictId={resolvedConflict.id} />
          ) : null}
          {/*
          ADR-094 §4 y ADR-062: los dos se montan siempre y deciden solos si
          hay algo que mostrar (sugerida por `needsReview`, espacio justo por
          el veredicto por página de `degraded.store`).
        */}
          <NeedsReviewBadge group={group} />
          <DegradedBadge group={group} onEditReplacement={() => setEditReplacementOpen(true)} />
        </span>
      </span>
      <span
        className={`text-right text-xs tabular-nums text-text-secondary ${dim}`}
        title={describeAppearances(group.members.length)}
      >
        ×{group.members.length}
      </span>
      {/* Ranura de género siempre reservada (ADR-169 §4). */}
      <span className={`flex justify-center ${dim}`}>
        {isPersonGenderToggleVisible(group) ? (
          <PersonGenderToggle
            groupId={group.id}
            label={group.canonicalValue}
            currentGender={group.personGender}
          />
        ) : null}
      </span>
      <ReplacementModeSelect group={group} onOpenChange={setModeMenuOpen} />
      <GroupContextMenu
        onOpenChange={setActionsMenuOpen}
        onMerge={() => setMergeOpen(true)}
        onSplit={() => setSplitOpen(true)}
        {...(group.replacementMode === ReplacementMode.Redact
          ? {}
          : { onEditReplacement: () => setEditReplacementOpen(true) })}
        // ADR-084 §2: escribir la consulta es TODO lo que hace falta — la
        // lupa reacciona por el camino que ya tiene (busca, cuenta y lista).
        onViewOccurrences={() => {
          // `getState()` y NO un selector que construya su valor: zustand
          // compara el snapshot con `Object.is`, y una referencia nueva por
          // llamada deja la UI en un loop de render.
          useViewerStore.getState().setSearchQuery(group.canonicalValue);
        }}
        onChangeType={() => setChangeTypeOpen(true)}
        {...(group.replacementValueUserSet
          ? {
              // ADR-078 §3: re-aplicar el MISMO `replacementMode` recalcula el
              // valor y apaga el flag (ADR-076 §4 fila 4). Sin API nueva.
              onRestoreComputedValue: () => restoreComputedValue(group),
            }
          : {})}
        onRemove={() => setRemoveOpen(true)}
      />
      {/* Se montan al abrirlos: en una lista larga, cinco por fila pesan. */}
      {mergeOpen ? (
        <MergeDialog sourceGroupId={group.id} open onClose={() => setMergeOpen(false)} />
      ) : null}
      {splitOpen ? (
        <SplitDialog groupId={group.id} open onClose={() => setSplitOpen(false)} />
      ) : null}
      {editReplacementOpen ? (
        <EditReplacementDialog group={group} open onClose={() => setEditReplacementOpen(false)} />
      ) : null}
      {changeTypeOpen ? (
        <ChangeTypeDialog group={group} open onClose={() => setChangeTypeOpen(false)} />
      ) : null}
      {/* ADR-171 §5 + ADR-215 §2: la única acción del menú que confirma (Components.md §3.11). */}
      {removeOpen ? (
        <RemoveEntityDialog group={group} open onClose={() => setRemoveOpen(false)} />
      ) : null}
    </div>
  );
}

export const EntityGroupItem = memo(EntityGroupItemImpl);
