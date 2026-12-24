/**
 * «Convertir archivos» (ADR-257): se suelta uno o varios archivos y Anonly
 * ofrece lo que sirve para ellos. A la izquierda, los archivos; a la derecha,
 * qué hacer. Convertir no anonimiza: la zona de carga lo dice una vez.
 */

import { ArrowLeftIcon, ArrowLeftRightIcon } from "lucide-react";

import { addFiles, closeConvertScreen, submitFilePassword } from "../../core-adapter/fileTools.js";
import { useConvertStore } from "../../store/convert.store.js";
import { useReviewStore } from "../../store/review.store.js";
import { IconButton } from "../common/IconButton.js";
import { PasswordFormDialog } from "../common/PasswordFormDialog.js";
import { DropOverlay } from "../documents/DropOverlay.js";
import { DropZone } from "../screens/DropZone.js";
import { HomeHeader } from "../screens/HomeHeader.js";

import { ComparePages } from "./ComparePages.js";
import { ConvertFileList } from "./ConvertFileList.js";
import { actionsFor, currentAction } from "./convertModel.js";
import { ConvertPanel } from "./ConvertPanel.js";
import { FillPages } from "./FillPages.js";
import { PdfPageGrid } from "./PdfPageGrid.js";
import { ReviewPages } from "./ReviewPages.js";

const IDLE = {
  icon: <ArrowLeftRightIcon className="h-7 w-7" aria-hidden />,
  title: "Arrastrá uno o varios archivos acá",
  hint: "Cuando se abran, elegís qué hacer con ellos.",
  note: "Se convierten con todo su contenido. Para ocultar datos, abrí el documento desde Inicio.",
};

function add(files: readonly File[]): void {
  void addFiles(files);
}

export function ConvertScreen() {
  const files = useConvertStore((state) => state.files);
  const openingId = useConvertStore((state) => state.openingId);
  const loadError = useConvertStore((state) => state.loadError);
  const asking = useConvertStore((state) => state.asking);
  const action = useConvertStore((state) => state.action);
  const phase = useConvertStore((state) => state.phase);
  const reviewing = useReviewStore((state) => state.open) && phase === "done";

  const opened = files.flatMap((file) => (file.opened ? [file.opened] : []));
  // El primer archivo se abre en la zona de carga; desde ahí, en la lista.
  const [only] = files;
  const loading =
    files.length === 0 || (files.length === 1 && only?.opened === null && only.failure === null);
  const single = files.length === 1 && only?.opened?.sourceFormat === "pdf" ? only : null;

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-[90rem] flex-col gap-3 px-4 py-4 sm:px-6 lg:h-full [@media(max-height:760px)]:py-3">
        <HomeHeader />
        <main className="flex min-h-0 flex-1 flex-col gap-5 rounded-2xl border border-border bg-bg-primary p-6 shadow-sm [@media(max-height:760px)]:gap-4 [@media(max-height:760px)]:p-5">
          <div className="flex shrink-0 items-center gap-3">
            <IconButton label="Volver a Inicio" onClick={closeConvertScreen}>
              <ArrowLeftIcon className="h-5 w-5" aria-hidden />
            </IconButton>
            <h1 className="text-2xl font-semibold leading-8 tracking-tight text-text-primary">
              Convertir archivos
            </h1>
          </div>
          {loading ? (
            <DropZone
              openingFileName={openingId === null ? null : (only?.name ?? null)}
              error={loadError}
              onFiles={add}
              idle={IDLE}
            />
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_28.5rem] lg:grid-rows-[minmax(0,1fr)]">
              {reviewing ? (
                <ReviewPages />
              ) : phase === "done" && action === "compare" ? (
                <ComparePages files={files} />
              ) : single !== null ? (
                action === "fill-pdf" ? (
                  <FillPages file={single} />
                ) : (
                  <PdfPageGrid file={single} />
                )
              ) : (
                <ConvertFileList
                  sortable={currentAction(action, actionsFor(opened)) === "merge-pdf"}
                />
              )}
              <ConvertPanel />
            </div>
          )}
        </main>
      </div>
      {loading ? null : <DropOverlay canAdd={phase !== "running"} onFiles={add} />}
      <PasswordFormDialog
        open={asking !== null}
        fileName={asking?.name ?? "El archivo"}
        wrong={asking?.wrong === true}
        dismissLabel={files.length > 1 || single !== null ? "No agregarlo" : "Cancelar"}
        onDismiss={() => submitFilePassword(null)}
        onSubmit={submitFilePassword}
      />
    </div>
  );
}
