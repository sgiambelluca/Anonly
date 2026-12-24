/** El visor mientras se rearma la vista de un documento (ADR-253, ADR-256 §8). */

import { Button } from "../common/Button.js";

const LINE_WIDTHS = [96, 88, 92, 70, 0, 94, 90, 97, 62, 0, 91, 85, 95, 48];

export function PreviewPlaceholder({
  failed,
  onRetry,
}: {
  readonly failed: boolean;
  readonly onRetry: () => void;
}) {
  if (failed) {
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-text-primary"
      >
        <p>No se pudo cargar la vista del documento. Tus cambios se conservan.</p>
        <Button variant="secondary" onClick={onRetry}>
          Reintentar
        </Button>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col items-center gap-2.5 overflow-hidden py-[18px]">
      <p role="status" className="text-[12.5px] text-text-secondary">
        Cargando la vista del documento…
      </p>
      {/* La hoja es blanca en los dos temas, como la página real. */}
      <div
        aria-hidden
        className="flex h-[880px] w-[640px] max-w-[calc(100%-2rem)] shrink-0 flex-col gap-4 bg-white p-16"
      >
        {LINE_WIDTHS.map((width, index) => (
          <span
            key={index}
            className="h-2.5 shrink-0 rounded bg-[#eef0f3]"
            style={{ width: `${width}%` }}
          />
        ))}
      </div>
    </div>
  );
}
