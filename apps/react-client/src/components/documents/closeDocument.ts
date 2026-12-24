/** ADR-256 §6. El único camino para cerrar, cancelar o quitar un documento. */
import { actions } from "../../core-adapter/actions.js";
import { closeTab, removePendingDocument } from "../../core-adapter/documentQueue.js";
import { useDocumentsUi } from "../../store/documentsUi.js";
import { useDocumentTabs, type DocumentTab } from "../../store/documentTabs.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { showToast } from "../common/toast.js";

import { closeConfirmation } from "./closeRequest.js";
import { isExported, kindOf, wasReviewed } from "./useOpenDocuments.js";

/** Pide cerrar: pregunta si hay algo que perder y, si no, lo hace. */
export function requestClose(tab: DocumentTab): void {
  const kind = kindOf(tab);
  const confirmation = closeConfirmation({
    kind,
    name: tab.name,
    exported: isExported(tab),
    alone: useDocumentTabs.getState().tabs.length <= 1,
    reviewed: wasReviewed(tab),
  });
  if (confirmation === null) performClose(tab);
  else useDocumentsUi.setState({ closing: { tab, kind, confirmation } });
}

export function performClose(tab: DocumentTab): void {
  const kind = kindOf(tab);
  if (useDocumentTabs.getState().tabs.length === 0) {
    // El primer análisis se cancela y, cuando el Core confirma, vuelve al
    // inicio. Uno repetido deja el documento sin salida (`Cancelled`): se cierra.
    const { reanalyzeInFlight } = usePipelineStore.forTab(tab).getState();
    if (kind === "analysing" && !reanalyzeInFlight) actions.cancel();
    else actions.closeDocument();
    return;
  }
  const undo = kind === "waiting" ? removePendingDocument(tab) : null;
  if (undo === null) {
    closeTab(tab);
    return;
  }
  showToast({
    title: `Quitaste ${tab.name}`,
    description: "No se llegó a analizar.",
    tone: "deletion",
    actions: [{ label: "Deshacer", run: undo }],
  });
}
