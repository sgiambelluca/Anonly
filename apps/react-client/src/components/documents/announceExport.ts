/** ADR-256 §7. El aviso que sigue a una exportación, con el próximo documento. */
import { selectDocument } from "../../core-adapter/documentQueue.js";
import { useDocumentTabs } from "../../store/documentTabs.js";
import { showToast } from "../common/toast.js";

import { exportFollowUp } from "./exportFollowUp.js";
import { isExported, kindOf } from "./useOpenDocuments.js";

export function announceExport(): void {
  const { tabs, selected } = useDocumentTabs.getState();
  if (selected === null) return;
  const followUp = exportFollowUp(
    tabs.map((tab) => ({
      item: tab,
      name: tab.name,
      kind: kindOf(tab),
      exported: isExported(tab),
    })),
    selected,
  );
  if (followUp === null) return;
  const { title, description, next } = followUp;
  showToast({
    title,
    description,
    tone: "success",
    ...(next
      ? { actions: [{ label: "Ir a ese documento", run: () => selectDocument(next) }] }
      : {}),
  });
}
