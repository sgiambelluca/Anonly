/**
 * `LoadScreen` — momento ① (`ui/Components.md` §2.9, `UX_Guidelines.md` §2.1,
 * reorganizada en cajas por ADR-168 §1).
 *
 * Pantalla completa. No monta el árbol de entidades ni ninguna barra lateral:
 * sin documento no hay nada que mostrar ahí. En las pruebas de usuario la
 * versión anterior cumplía pero **se leía vacía** y no explicaba cómo funciona
 * la herramienta. Desde ADR-250 §2 (interfaz sin ruido) cada cosa se dice una
 * vez:
 *
 * - **Barra superior**: logo, nombre y `SettingsButton` (ADR-125 §1).
 * - **Caja principal**: título, bajada, la `DropZone` de cuatro estados y,
 *   debajo, `HowItWorksSteps`: los tres pasos en una línea. Reemplazan a la
 *   caja animada «Cómo funciona» y a la fila de garantías.
 * - **`WhatItFinds`**: «Qué encuentra», en la columna derecha. Reemplaza a la
 *   tarjeta «Detección automática» y abre `DetectionFormatsDialog` desde su
 *   enlace (ADR-227 §1).
 * - **Pie**: el botón de versión que abre "Novedades" (`ReleaseNotesMenu`,
 *   ADR-216), la licencia, "Acerca de…" (`AboutDialog`, ADR-168 §3) y
 *   "Reportar un problema".
 *
 * **Estado "Abriendo"**: cubre la ventana entre el drop y `DOCUMENT_IMPORTED`
 * —`actions.importDocument` hace `await file.arrayBuffer()` antes de llamar al
 * Orchestrator, y en un PDF grande esa lectura se nota—.
 *
 * **Estado "Error"**: el formato lo reconoce el Core (ADR-238 §1), así que un
 * fallo de importación (ADR-168 §4) llega desde `ScanScreen`, que cerró el
 * documento y dejó el error en `importFailure.ts` para que esta pantalla lo
 * tome al montarse.
 */

import { ArrowUpRightIcon, BugIcon, InfoIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { actions } from "../../core-adapter/actions.js";
import { enqueueDocuments } from "../../core-adapter/documentQueue.js";
import { Logo } from "../common/Logo.js";
import { showToast } from "../common/toast.js";
import { DetectionFormatsDialog } from "../formats/DetectionFormatsDialog.js";
import { SettingsButton } from "../toolbar/SettingsButton.js";

import { AboutDialog } from "./AboutDialog.js";
import { DropZone } from "./DropZone.js";
import { PRODUCT_LICENSE, REPORT_ISSUE_URL } from "./externalLinks.js";
import { HowItWorksSteps } from "./HowItWorksSteps.js";
import { clearImportFailure, peekImportFailure, type DropZoneError } from "./importFailure.js";
import { ReleaseNotesMenu } from "./ReleaseNotesMenu.js";
import { WhatItFinds } from "./WhatItFinds.js";

export function LoadScreen() {
  const [openingFileName, setOpeningFileName] = useState<string | null>(null);
  // El error de un fallo de importación se lee al montar y se vacía en un
  // efecto (ver `peekImportFailure`): si el usuario sale y vuelve a esta
  // pantalla por otro camino, no reaparece.
  const [error, setError] = useState<DropZoneError | null>(() => peekImportFailure());
  const [aboutOpen, setAboutOpen] = useState(false);
  const [formatsOpen, setFormatsOpen] = useState(false);

  useEffect(() => {
    clearImportFailure();
  }, []);

  function accept(files: readonly File[]): void {
    const file = files[0];
    if (!file) return;
    if (files.length > 1) return enqueueDocuments(files);
    setError(null);
    setOpeningFileName(file.name);
    void actions.importDocument(file).catch(() => {
      // El fallo real del import llega por `PIPELINE_FAILED` y vuelve a esta
      // pantalla con el error (ADR-168 §4). Lo único que hace falta acá es no
      // dejar la zona trabada en "Abriendo…" si la promesa rechaza antes de
      // que el pipeline llegue a emitir nada.
      setOpeningFileName(null);
    });
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-3 px-4 py-4 sm:px-6 [@media(max-height:760px)]:py-3">
        <header className="anonly-rise flex items-center justify-between rounded-xl border border-border bg-bg-primary py-1.5 pl-4 pr-3 shadow-sm">
          <div className="flex items-center gap-3">
            {/*
              El logo se dibuja censurando su propio renglón (`animated`): la
              marca hace lo que la app hace. Una sola vez al montar.
            */}
            <Logo size={28} animated />
            <span className="text-lg font-semibold tracking-tight text-text-primary">Anonly</span>
          </div>
          {/*
            ADR-125 §1: Configuración desde la pantalla de carga, que es cuando
            se elige con qué analizar el documento.
          */}
          <SettingsButton />
        </header>

        <main className="grid flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_25rem]">
          <section
            aria-labelledby="load-title"
            className="anonly-rise anonly-rise-1 flex flex-col gap-5 rounded-2xl border border-border bg-bg-primary p-6 shadow-sm [@media(max-height:760px)]:gap-4 [@media(max-height:760px)]:p-5"
          >
            <div className="flex flex-col gap-2">
              <h1
                id="load-title"
                className="text-2xl font-semibold leading-tight tracking-tight text-text-primary"
              >
                Anonimizá documentos sin que salgan de tu computadora
              </h1>
              <p className="text-[15px] leading-normal text-text-secondary">
                Anonly encuentra los datos que identifican a alguien, te deja revisarlos uno por uno
                y arma una copia nueva: lo que reemplazaste ya no está en el archivo.
              </p>
            </div>
            <DropZone openingFileName={openingFileName} error={error} onFiles={accept} />
            <HowItWorksSteps />
          </section>

          <div className="anonly-rise anonly-rise-2 flex flex-col">
            <WhatItFinds onOpenFormats={() => setFormatsOpen(true)} />
          </div>
        </main>

        <footer className="anonly-rise anonly-rise-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-bg-primary p-1.5">
          {/*
            ADR-216 §1: la versión es un botón que abre "Novedades"; la licencia
            sigue siendo texto, a su derecha.
          */}
          <div className="flex flex-wrap items-center gap-3">
            <ReleaseNotesMenu installedVersion={__ANONLY_VERSION__} />
            <p className="text-sm text-text-secondary">
              Software libre, licencia {PRODUCT_LICENSE}
            </p>
          </div>
          <nav aria-label="Pie de página" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAboutOpen(true)}
              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-bg-primary px-3.5 text-sm font-medium text-text-primary hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <InfoIcon className="h-4 w-4" aria-hidden />
              Acerca de…
            </button>
            <a
              href={REPORT_ISSUE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-bg-primary px-3.5 text-sm font-medium text-text-primary hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <BugIcon className="h-4 w-4" aria-hidden />
              Reportar un problema
              <ArrowUpRightIcon className="h-3.5 w-3.5 text-text-secondary" aria-hidden />
            </a>
          </nav>
        </footer>
      </div>

      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <DetectionFormatsDialog
        open={formatsOpen}
        onClose={() => setFormatsOpen(false)}
        onSaved={() =>
          showToast({
            title: "Formatos guardados",
            description: "Se aplican al próximo documento que abras.",
            tone: "success",
          })
        }
      />
    </div>
  );
}
