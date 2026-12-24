/** Qué hace el clic en una pestaña o en su fila de la lista (ADR-256 §1). */
import { selectDocument } from "../../core-adapter/documentQueue.js";
import { useDocumentsUi } from "../../store/documentsUi.js";
import { useDocumentTabs, visibleTab, type DocumentTab } from "../../store/documentTabs.js";

import { kindOf } from "./useOpenDocuments.js";

export function openTab(tab: DocumentTab): void {
  const state = useDocumentTabs.getState();
  switch (kindOf(tab)) {
    case "password":
      useDocumentsUi.setState({ listOpen: false, passwordOpen: true });
      return;
    case "ready":
    case "failed":
      useDocumentsUi.setState({ listOpen: false });
      if (state.tabs.length > 0) selectDocument(tab);
      return;
    case "analysing":
    case "waiting":
      // El que ya está en pantalla no tiene más que mostrar en la lista.
      if (state.tabs.length > 1 && visibleTab(state) !== tab)
        useDocumentsUi.setState({ listOpen: true });
  }
}
