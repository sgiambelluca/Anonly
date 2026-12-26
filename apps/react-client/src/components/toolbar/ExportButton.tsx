/**
 * `ExportButton` (`ui/Components.md` §2.5). Vive en `toolbar/` (no en
 * `export/`) siguiendo el árbol de componentes exacto de §1.
 *
 * Visible cuando `stage ∈ {Ready, Done}` — mismo criterio de auto-gating que
 * `CancelButton.tsx`: el propio componente decide su visibilidad, `DocumentBar`
 * solo lo monta sin condicionales (`ui/Components.md` §2.1: "Acciones:
 * ninguna directa; delega en hijos"). Atajo `Cmd/Ctrl+E`
 * (`ui/UX_Guidelines.md` §9), activo solo cuando el botón es visible **y no
 * está bloqueado**.
 *
 * El gate de `stage` aplica SOLO al botón: mientras `ExportDialog` esté
 * abierto, el componente sigue montado aunque `stage` salga de
 * `{Ready, Done}` (`Exporting`, durante el propio export) — ver
 * `exportButtonVisibility.ts` y `Components.md` §2.5/§13.9 (bug #7 del
 * Escenario 1 E2E, 2026-07-22).
 *
 * **Bloqueo por conflicto sin resolver** (ADR-176 §1, `ui/UX_Guidelines.md`
 * §8.1/§8.4): `exportBlockReason(conflicts)` decide si hay motivo. Con
 * motivo, el botón queda deshabilitado, el atajo no abre el diálogo, y un
 * **globo flotante** debajo del botón (ADR-177 §4, reemplaza la "ranura fija
 * con alto reservado" de ADR-176 §1 — UX-10: un globo es flotante, no una
 * ranura) muestra el motivo con "Resolver". El globo está siempre montado e
 * invisible sin motivo, así que aparecer no mueve nada; se ancla al borde
 * **derecho** del botón (`right-0`) para crecer hacia la izquierda, con un
 * ancho máximo que entra en la ventana más angosta soportada y el texto en
 * hasta dos renglones. El bloqueo condiciona el BOTÓN, no la vida de un
 * `ExportDialog` que ya estuviera abierto (`Components.md` §2.5, §9) — no
 * hay ningún efecto acá que lo cierre.
 */

import { useEffect, useRef, useState } from "react";

import { useDocumentTabs } from "../../store/documentTabs.js";
import { useEntitiesStore } from "../../store/entities.store.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";
import { ConflictDialog } from "../conflicts/ConflictDialog.js";
import {
  advanceConflictWalk,
  conflictWalkProgress,
  currentConflictId,
  startConflictWalk,
  type ConflictWalk,
} from "../conflicts/conflictWalk.js";
import { openFirstPendingManualOverlap } from "../conflicts/manualOverlapController.js";
import { pendingManualOverlapConflicts } from "../conflicts/manualOverlapWarning.js";
import { announceExport } from "../documents/announceExport.js";
import { ExportDialog } from "../export/ExportDialog.js";

import { exportBlockReason, pendingConflictIdsInTreeOrder } from "./exportBlockReason.js";
import { isExportTriggerVisible, shouldMountExportButton } from "./exportButtonVisibility.js";
import { matchesShortcut } from "./shortcuts.js";

export function ExportButton() {
  const stage = usePipelineStore((state) => state.stage);
  const visible = isExportTriggerVisible(stage);
  const [open, setOpen] = useState(false);
  const [conflictWalk, setConflictWalk] = useState<ConflictWalk | null>(null);

  const conflicts = useEntitiesStore((state) => state.conflicts);
  const groupsByType = useEntitiesStore((state) => state.groupsByType);
  const sortOrder = useEntitiesStore((state) => state.sortOrder);
  const blockReason = exportBlockReason(conflicts);
  // ADR-256 §8: mientras se rearma la vista no se opera sobre el documento.
  const restoring = useDocumentTabs((state) => state.restoring !== null);
  const outcomeAtOpen = useRef<unknown>(null);

  function openDialog(): void {
    outcomeAtOpen.current = usePipelineStore.getState().saveOutcome;
    setOpen(true);
  }

  function closeDialog(): void {
    setOpen(false);
    const { saveOutcome } = usePipelineStore.getState();
    if (saveOutcome?.status === "saved" && saveOutcome !== outcomeAtOpen.current) announceExport();
  }

  useEffect(() => {
    if (!visible || restoring) return;
    function onKeydown(event: KeyboardEvent): void {
      if (matchesShortcut("export", event)) {
        if (blockReason !== null) return;
        event.preventDefault();
        openDialog();
      }
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  }, [visible, blockReason, restoring]);

  if (!shouldMountExportButton(stage, open)) return null;

  function handleResolve(): void {
    // ADR-175 §5 / §6.3: mismo "Resolver" que el aviso persistente — se
    // reusa, no se reimplementa. Si lo pendiente no es `heldManual` (hoy no
    // existe ese caso), el `ConflictDialog` de siempre, recorriendo todos
    // los pendientes del documento de una sola vez (`conflictWalk.ts`).
    if (pendingManualOverlapConflicts(conflicts).length > 0) {
      openFirstPendingManualOverlap();
      return;
    }
    setConflictWalk(
      startConflictWalk(pendingConflictIdsInTreeOrder({ conflicts, groupsByType, sortOrder })),
    );
  }

  // Sirve para "Aplicar" y para "Saltear": los dos pasan al siguiente; lo que
  // cambia es si antes se resolvió el actual.
  function handleConflictAdvance(): void {
    // El store todavía puede no reflejar lo recién aplicado: el conflicto
    // actual queda atrás en la cola, y de los que siguen se saltean los que
    // ya no estén pendientes.
    setConflictWalk((walk) =>
      walk === null ? null : advanceConflictWalk(walk, useEntitiesStore.getState().conflicts),
    );
  }

  return (
    <>
      {visible ? (
        <div className="relative">
          <Button variant="primary" onClick={openDialog} disabled={blockReason !== null}>
            Exportar
          </Button>
          {/*
            Globo flotante (UX-10, ADR-177 §4): siempre montado e invisible
            sin motivo, así que aparecer no mueve nada. Anclado al borde
            DERECHO del botón (`right-0`) para crecer hacia la izquierda,
            donde hay lugar -- la raíz es `h-screen overflow-hidden` y
            anclar a la izquierda lo cortaba (B4-3). Ancho máximo que entra
            en la ventana más angosta soportada, texto en hasta dos
            renglones. Mismos tokens de superficie que `GroupContextMenu`
            (`entities/GroupContextMenu.tsx`): fondo, borde y sombra para
            leerse sobre el contenido de abajo en los dos temas.
            `z-[35]`: por encima de la barra del visor (`relative z-30`),
            que si no lo tapa con un choque pendiente; por debajo del
            overlay de `Dialog.tsx` (`z-40`), porque "Resolver" abre un
            diálogo y el globo no tiene que atravesar su overlay.
          */}
          <div
            role={blockReason !== null ? "alert" : undefined}
            aria-live="polite"
            className={`absolute right-0 top-full z-[35] mt-1 flex w-max max-w-[min(20rem,calc(100vw-2rem))] items-start gap-1.5 rounded-xl border border-border bg-bg-primary p-2 text-sm shadow-md ${
              blockReason !== null ? "" : "invisible"
            }`}
          >
            <span className="text-text-secondary">{blockReason ?? "—"}</span>
            <button
              type="button"
              onClick={handleResolve}
              className="shrink-0 font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Resolver
            </button>
          </div>
        </div>
      ) : null}
      <ExportDialog open={open} onClose={closeDialog} />
      {conflictWalk !== null ? (
        <ConflictDialog
          conflictId={currentConflictId(conflictWalk)}
          open
          onClose={() => setConflictWalk(null)}
          // Con un solo conflicto no hay a dónde seguir: ni contador ni "Saltear".
          {...(conflictWalk.ids.length > 1
            ? { progress: conflictWalkProgress(conflictWalk), onSkip: handleConflictAdvance }
            : {})}
          onApplied={handleConflictAdvance}
        />
      ) : null}
    </>
  );
}
