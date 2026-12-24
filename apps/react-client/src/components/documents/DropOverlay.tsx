/**
 * Soltar archivos sobre la pantalla los agrega: a la cola en la de trabajo
 * (ADR-256 §7), o a la lista en «Convertir archivos» (ADR-257).
 */

import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { isModalOpen } from "./modalOpen.js";

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") === true;
}

export interface DropOverlayProps {
  readonly canAdd: boolean;
  readonly onFiles: (files: readonly File[]) => void;
  readonly note?: string;
}

export function DropOverlay({ canAdd, onFiles, note }: DropOverlayProps) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    // Entrar a un hijo dispara `dragenter` antes que el `dragleave` del padre:
    // contar evita que el cartel parpadee al mover el archivo.
    let depth = 0;
    function onEnter(event: DragEvent): void {
      if (!hasFiles(event) || !canAdd || isModalOpen()) return;
      depth += 1;
      setActive(true);
    }
    function onLeave(event: DragEvent): void {
      if (!hasFiles(event) || depth === 0) return;
      depth -= 1;
      if (depth === 0) setActive(false);
    }
    function onOver(event: DragEvent): void {
      // También con un diálogo abierto: sin esto, soltar navega al archivo.
      if (hasFiles(event)) event.preventDefault();
    }
    function onDrop(event: DragEvent): void {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const accepted = depth > 0;
      depth = 0;
      setActive(false);
      if (accepted) onFiles(Array.from(event.dataTransfer?.files ?? []));
    }
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [canAdd, onFiles]);

  if (!active) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] bg-black/40 p-3.5">
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent bg-bg-primary/95">
        <PlusIcon className="h-9 w-9 text-accent" aria-hidden />
        <p className="text-lg font-semibold text-text-primary">
          Soltá los archivos para agregarlos
        </p>
        {note !== undefined ? <p className="text-sm text-text-secondary">{note}</p> : null}
      </div>
    </div>
  );
}
