import { useEffect } from "react";

import { matchesShortcut } from "../toolbar/shortcuts.js";

/** Ctrl+Z, o ⌘Z en Mac, deshace el último cambio, salvo mientras se escribe. */
export function useUndoKey(active: boolean, undo: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (!matchesShortcut("undo", event)) return;
      if (event.target instanceof HTMLInputElement && event.target.type !== "checkbox") return;
      if (event.target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, undo]);
}
