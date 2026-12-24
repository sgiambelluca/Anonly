/**
 * `CancelButton` (`ui/Components.md` §2.4, ADR-256 §6).
 *
 * Visible mientras el pipeline trabaja sobre el documento que se ve. No se ve
 * en `Ready` (ADR-087 §7): ahí no hay nada que cancelar. Cancelar un análisis
 * es lo mismo que la × de su pestaña, con la misma pregunta. Cancelar una
 * exportación no pregunta: la revisión queda como estaba.
 *
 * Atajo `Cmd/Ctrl+.`.
 */

import { PipelineStage } from "@anonly/anonymization-core";
import { useEffect } from "react";

import { actions } from "../../core-adapter/actions.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";
import { requestClose } from "../documents/closeDocument.js";
import { isModalOpen } from "../documents/modalOpen.js";
import { kindOf, useVisibleDocument } from "../documents/useOpenDocuments.js";

import { shortcutHint } from "./shortcutHint.js";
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
  const visible = tab !== null && !HIDDEN_STAGES.has(stage);

  function ask(): void {
    if (tab === null) return;
    if (kindOf(tab) === "ready") actions.cancel();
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
    <Button variant="secondary" title={`Cancelar (${shortcutHint("cancel")})`} onClick={ask}>
      Cancelar
    </Button>
  );
}
