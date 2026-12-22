/**
 * Arrastrar un documento en espera, en las pestañas o en la lista (ADR-256 §3).
 * El orden cambia mientras se arrastra: lo que se ve es lo que queda.
 */
import { useState, type DragEvent } from "react";

import { movePendingDocument } from "../../core-adapter/documentQueue.js";
import type { DocumentTab } from "../../store/documentTabs.js";

export function useDragReorder() {
  const [dragging, setDragging] = useState<DocumentTab | null>(null);

  function dragProps(tab: DocumentTab, sortable: boolean) {
    return {
      draggable: sortable,
      onDragStart: (event: DragEvent) => {
        if (!sortable) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", tab.name);
        setDragging(tab);
      },
      onDragOver: (event: DragEvent) => {
        if (dragging === null || !sortable) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (dragging !== tab) movePendingDocument(dragging, tab);
      },
      onDrop: (event: DragEvent) => {
        if (dragging !== null) event.preventDefault();
      },
      onDragEnd: () => setDragging(null),
    };
  }

  return { dragging, dragProps };
}
