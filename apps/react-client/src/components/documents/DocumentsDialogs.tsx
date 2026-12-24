/** La confirmación de cerrar o cancelar cualquier documento (ADR-256 §6). */

import { useEffect } from "react";

import { useDocumentsUi } from "../../store/documentsUi.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";

import { performClose } from "./closeDocument.js";
import { useTabKinds } from "./useOpenDocuments.js";

export function DocumentsDialogs() {
  const closing = useDocumentsUi((state) => state.closing);
  const [kind] = useTabKinds(closing === null ? [] : [closing.tab]);
  // El análisis puede terminar con la pregunta abierta. Confirmarla cerraría
  // un documento listo cuando se había pedido cancelar: se retira.
  const stale = closing !== null && kind !== closing.kind;

  useEffect(() => {
    if (stale) useDocumentsUi.setState({ closing: null });
  }, [stale]);

  if (closing === null || stale) return null;
  return (
    <ConfirmDialog
      open
      {...closing.confirmation}
      variant="danger"
      onCancel={() => useDocumentsUi.setState({ closing: null })}
      onConfirm={() => {
        useDocumentsUi.setState({ closing: null });
        performClose(closing.tab);
      }}
    />
  );
}
