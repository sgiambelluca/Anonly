/**
 * `CancelButton` (`ui/Components.md` §2.4, ADR-256 §6).
 *
 * Visible mientras el pipeline trabaja sobre el documento que se ve. No se ve
 * en `Ready` (ADR-087 §7): ahí no hay nada que cancelar. Cancelar un análisis
 * es lo mismo que la × de su pestaña, con la misma pregunta; una exportación
 * no cierra el documento, así que pregunta aparte.
 *
 * Atajo `Cmd/Ctrl+.`.
 */

import { PipelineStage } from "@anonly/anonymization-core";
import { useEffect, useState } from "react";

import { actions } from "../../core-adapter/actions.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";
import { requestClose } from "../documents/closeDocument.js";
import { isModalOpen } from "../documents/modalOpen.js";
import { kindOf, useVisibleDocument } from "../documents/useOpenDocuments.js";

import { matchesShortcut } from "./shortcuts.js";

const HIDDEN_STAGES: ReadonlySet<PipelineStage> = new Set([
  PipelineStage.Idle,
  PipelineStage.Ready,
  PipelineStage.Done,
  PipelineStage.Failed,
  PipelineStage.Cancelled,
]);

export function CancelButton() {
  const stage = usePipelineStore((state) => state.stage);
  const tab = useVisibleDocument();
  const [exportConfirmOpen, setExportConfirmOpen] = useState(false);
  const visible = tab !== null && !HIDDEN_STAGES.has(stage);

  function ask(): void {
    if (tab === null) return;
    if (kindOf(tab) === "ready") setExportConfirmOpen(true);
    else requestClose(tab);
  }

  useEffect(() => {
    if (!visible) return;
    function onKeydown(event: KeyboardEvent): void {
      if (!matchesShortcut("cancel", event)) return;
      event.preventDefault();
      if (!isModalOpen()) ask();
    }
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  });

  if (!visible) return null;

  return (
    <>
      <Button variant="secondary" title="Cancelar (Ctrl+.)" onClick={ask}>
        Cancelar
      </Button>
      <ConfirmDialog
        open={exportConfirmOpen}
        title="Cancelar la exportación"
        message="Los cambios que hiciste se pierden."
        confirmLabel="Cancelar exportación"
        cancelLabel="Seguir exportando"
        variant="danger"
        onCancel={() => setExportConfirmOpen(false)}
        onConfirm={() => {
          setExportConfirmOpen(false);
          actions.cancel();
        }}
      />
    </>
  );
}
