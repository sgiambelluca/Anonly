/** La barra de Inicio y de «Convertir archivos»: la marca y la configuración. */

import { Logo } from "../common/Logo.js";
import { SettingsButton } from "../toolbar/SettingsButton.js";

export function HomeHeader({ animated = false }: { readonly animated?: boolean }) {
  return (
    <header
      className={`${animated ? "anonly-rise " : ""}flex shrink-0 items-center justify-between rounded-xl border border-border bg-bg-primary py-1.5 pl-4 pr-3 shadow-sm`}
    >
      <div className="flex items-center gap-3">
        {/*
          El logo se dibuja censurando su propio renglón (`animated`): la
          marca hace lo que la app hace. Una sola vez al montar Inicio.
        */}
        <Logo size={28} animated={animated} />
        <span className="text-lg font-semibold tracking-tight text-text-primary">Anonly</span>
      </div>
      {/*
        ADR-125 §1: Configuración desde la pantalla de carga, que es cuando
        se elige con qué analizar el documento.
      */}
      <SettingsButton />
    </header>
  );
}
