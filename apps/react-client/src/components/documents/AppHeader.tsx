/**
 * `AppHeader` — el encabezado de la ventana desde que hay un documento
 * (ADR-256 §1): logo, pestañas, «Agregar documentos», la cola y Configuración.
 *
 * `z-[36]`: la lista «Documentos» flota sobre la barra del documento (`z-30`)
 * y sobre el globo de «Exportar» (`z-[35]`), y queda por debajo del fondo de
 * los diálogos (`z-40`).
 */

import { Logo } from "../common/Logo.js";
import { SettingsButton } from "../toolbar/SettingsButton.js";

import { AddDocumentsButton } from "./AddDocumentsButton.js";
import { DocumentsButton } from "./DocumentsButton.js";
import { DocumentTabs } from "./DocumentTabs.js";

export function AppHeader() {
  return (
    <header className="relative z-[36] flex h-14 shrink-0 items-end gap-1.5 bg-bg-secondary pl-3.5 pr-3">
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-border" />
      <span className="flex h-14 w-9 shrink-0 items-center">
        <Logo size={26} />
      </span>
      <DocumentTabs />
      <div className="mb-1.5">
        <AddDocumentsButton />
      </div>
      <div className="mb-2.5 ml-auto flex shrink-0 items-center gap-1.5">
        <DocumentsButton />
        <SettingsButton />
      </div>
    </header>
  );
}
