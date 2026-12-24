import { useEffect } from "react";

import { matchesShortcut } from "../toolbar/shortcuts.js";

/** Los campos en los que no se escribe. */
const CLICKED: ReadonlySet<string> = new Set(["checkbox", "radio"]);

/** Ctrl+Z, o ⌘Z en Mac, deshace el último cambio, salvo mientras se escribe. */
export function useUndoKey(active: boolean, undo: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (!matchesShortcut("undo", event)) return;
      if (event.target instanceof HTMLInputElement && !CLICKED.has(event.target.type)) return;
      if (event.target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, undo]);
}
