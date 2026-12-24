/** Un documento de la cola que no se pudo abrir: el motivo y cómo sacarlo (ADR-256 §5). */

import { CircleAlertIcon } from "lucide-react";

import { closeTab } from "../../core-adapter/documentQueue.js";
import { useDocumentTabs, type DocumentTab } from "../../store/documentTabs.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";
import { describeImportFailure } from "../screens/importFailure.js";

export function FailedDocument({ tab }: { readonly tab: DocumentTab }) {
  const error = usePipelineStore((state) => state.error);
  const others = useDocumentTabs((state) => state.running !== null || state.pending.length > 0);
  const { title, message } = describeImportFailure(tab.name, error);
  return (
    <main className="flex h-full items-center justify-center bg-bg-primary p-6">
      <div
        role="alert"
        className="flex w-full max-w-[460px] flex-col items-center gap-2.5 text-center"
      >
        <span
          aria-hidden
          className="flex h-[60px] w-[60px] items-center justify-center rounded-2xl bg-error/10 text-error"
        >
          <CircleAlertIcon className="h-7 w-7" />
        </span>
        <h2 className="mt-1.5 text-lg font-semibold text-text-primary">{title}</h2>
        <p className="max-w-full break-all font-mono text-[13px] text-text-secondary">{tab.name}</p>
        <p className="text-sm leading-normal text-text-primary">
          {message}
          {others ? " Los otros documentos siguen su curso." : ""}
        </p>
        <Button variant="primary" className="mt-2" onClick={() => closeTab(tab)}>
          Quitar de la lista
        </Button>
      </div>
    </main>
  );
}
