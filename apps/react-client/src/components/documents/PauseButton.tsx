import { PauseIcon, PlayIcon } from "lucide-react";

import { pauseWork } from "../../core-adapter/documentQueue.js";
import { useDocumentTabs } from "../../store/documentTabs.js";
import { Button } from "../common/Button.js";

/** ADR-256 §4: la única pausa. Ancho fijo para que el texto no corra nada. */
export function PauseButton({ className = "" }: { readonly className?: string }) {
  const paused = useDocumentTabs((state) => state.paused);
  // Con una contraseña pendiente no hay nada andando que pausar.
  const waiting = useDocumentTabs((state) => state.awaitingPassword !== null);
  const Icon = paused ? PlayIcon : PauseIcon;
  return (
    <Button
      variant="secondary"
      className={`w-[7.25rem] shrink-0 ${className}`}
      disabled={waiting && !paused}
      onClick={() => pauseWork(!paused)}
    >
      <Icon className="h-4 w-4" aria-hidden />
      {paused ? "Reanudar" : "Pausar"}
    </Button>
  );
}
