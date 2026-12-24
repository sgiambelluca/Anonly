/**
 * `DocumentBar` — la única barra del documento (ADR-256 §2).
 *
 * A la izquierda, con el ancho del panel de entidades: nombre, formato,
 * páginas y estado. A la derecha, sobre el visor: buscar, vista, zoom y
 * «Exportar». Por debajo de 1240 px la parte izquierda se achica, para que el
 * campo de búsqueda entre. En una ventana angosta el panel es un cajón: lo abre «Entidades»
 * y el estado se ve solo si pide atención.
 *
 * `z-30`: el globo de los avisos, la búsqueda y el de «Exportar» flotan sobre
 * el visor.
 */

import type { TextMatch } from "@anonly/anonymization-core";
import { PanelLeftIcon } from "lucide-react";

import { useDocumentStore } from "../../store/document.store.js";
import { Button } from "../common/Button.js";
import { FORMAT_NAME, openingKindFor } from "../screens/openingCopy.js";
import { DocumentSearchBox } from "../viewer/DocumentSearchBox.js";
import { countPages } from "../viewer/pageLabels.js";
import { ViewerModeToggle } from "../viewer/ViewerModeToggle.js";
import { ZoomControls } from "../viewer/ZoomControls.js";

import { CancelButton } from "./CancelButton.js";
import { ExportButton } from "./ExportButton.js";
import { describeDocumentDetail } from "./openDocumentLine.js";
import { PipelineStatus } from "./PipelineStatus.js";

export interface DocumentBarProps {
  readonly onActiveMatchChange: (match: TextMatch | null) => void;
  /** Solo con el panel en un cajón. */
  readonly drawer?: { readonly open: boolean; readonly onOpen: () => void };
}

export function DocumentBar({ onActiveMatchChange, drawer }: DocumentBarProps) {
  const name = useDocumentStore((state) => state.name) ?? "Documento";
  const pageCount = useDocumentStore((state) => state.pageCount);
  const sourceFormat = useDocumentStore((state) => state.sourceFormat);
  const overview = useDocumentStore((state) => state.overview);
  const detail = describeDocumentDetail({
    ...countPages(overview, pageCount),
    formatName: FORMAT_NAME[openingKindFor(sourceFormat, name)],
  });
  const compact = drawer !== undefined;

  return (
    <div className="relative z-30 flex h-14 shrink-0 border-b border-border bg-bg-primary">
      <div
        className={`flex shrink-0 items-center gap-3 px-4 ${
          compact
            ? "max-w-[45%] pr-0"
            : "w-[300px] min-[1240px]:w-[38%] min-[1240px]:min-w-[440px] min-[1240px]:max-w-[520px]"
        }`}
      >
        {drawer ? (
          <Button
            variant="secondary"
            className="shrink-0"
            aria-expanded={drawer.open}
            onClick={drawer.onOpen}
          >
            <PanelLeftIcon className="h-4 w-4" aria-hidden />
            Entidades
          </Button>
        ) : null}
        <div className={`min-w-0 flex-1 ${compact ? "max-[860px]:hidden" : ""}`}>
          <p
            className="truncate text-sm font-semibold leading-[19px] text-text-primary"
            title={name}
          >
            {name}
          </p>
          <p className="truncate text-[12.5px] leading-[17px] text-text-secondary" title={detail}>
            {detail}
          </p>
        </div>
        <PipelineStatus compact={compact} />
        <CancelButton />
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-3 px-4">
        <div className="min-w-0 flex-1">
          <DocumentSearchBox onActiveMatchChange={onActiveMatchChange} />
        </div>
        <ViewerModeToggle />
        <ZoomControls />
        <ExportButton />
      </div>
    </div>
  );
}
