/** Cerrar Anonly, o reiniciarlo para actualizar, con documentos sin exportar (ADR-280 §1). */

import { FileTextIcon } from "lucide-react";

import { answerLeaving } from "../../core-adapter/shellBridge.js";
import { useDocumentsUi } from "../../store/documentsUi.js";
import { getShellUpdater } from "../../updater/index.js";
import { Button } from "../common/Button.js";
import { Dialog } from "../common/Dialog.js";

import { leavingCopy } from "./leavingCopy.js";
import { unsavedDocuments } from "./useOpenDocuments.js";

export function CloseAppDialog() {
  const leaving = useDocumentsUi((state) => state.leaving);
  if (leaving === null) return null;
  const documents = unsavedDocuments();
  const { title, message, confirmLabel } = leavingCopy(leaving, documents.length);
  const answer = (accepted: boolean) => answerLeaving(accepted, () => getShellUpdater()?.install());
  return (
    <Dialog
      open
      onClose={() => answer(false)}
      title={title}
      description={message}
      role="alertdialog"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => answer(true)}>
            {confirmLabel}
          </Button>
          <Button variant="primary" onClick={() => answer(false)}>
            Seguir editando
          </Button>
        </div>
      }
    >
      <ul className="divide-y divide-border rounded-[10px] border border-border text-sm">
        {documents.map((tab) => (
          <li key={tab.id} className="flex h-11 items-center gap-2.5 px-3.5">
            <FileTextIcon className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden />
            <span className="truncate text-text-primary">{tab.name}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
