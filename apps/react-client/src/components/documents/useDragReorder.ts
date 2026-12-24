/**
 * Arrastrar una fila de una lista: un documento en espera, en las pestañas o en
 * la lista (ADR-256 §3), o un archivo por unir (ADR-257).
 * El orden cambia mientras se arrastra: lo que se ve es lo que queda.
 */
import { useState, type DragEvent } from "react";

export function useDragReorder<T extends { readonly name: string }>(
  move: (item: T, target: T) => void,
) {
  const [dragging, setDragging] = useState<T | null>(null);

  function dragProps(tab: T, sortable: boolean) {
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
        if (dragging !== tab) move(dragging, tab);
      },
      onDrop: (event: DragEvent) => {
        if (dragging !== null) event.preventDefault();
      },
      onDragEnd: () => setDragging(null),
    };
  }

  return { dragging, dragProps };
}
