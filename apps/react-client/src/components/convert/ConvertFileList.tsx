/**
 * La lista de «Convertir archivos» (ADR-257 §1 y §3). Al unir, el orden de la
 * lista es el del PDF: se cambia arrastrando o con las flechas.
 */

import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  GripVerticalIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";

import { moveFile, removeFile, repairFile } from "../../core-adapter/fileTools.js";
import { useConvertStore, type ConvertFile } from "../../store/convert.store.js";
import { IconButton } from "../common/IconButton.js";
import { useDragReorder } from "../documents/useDragReorder.js";
import { formatFileSize } from "../export/exportProgressFormat.js";

import { AddFilesButton } from "./AddFilesButton.js";
import { fileKind, kindFromName, pageCountLabel } from "./convertModel.js";
import { FileKindIcon } from "./FileKindIcon.js";

function fileDetail(file: ConvertFile): string {
  const size = formatFileSize(file.size);
  const pages = file.opened?.pageCount;
  return pages === undefined ? size : `${pageCountLabel(pages)}, ${size}`;
}

export function ConvertFileList({ sortable }: { readonly sortable: boolean }) {
  const files = useConvertStore((state) => state.files);
  const openingId = useConvertStore((state) => state.openingId);
  const phase = useConvertStore((state) => state.phase);
  const finished = useConvertStore((state) => state.finished);
  const { dragging, dragProps } = useDragReorder<ConvertFile>((file, target) =>
    moveFile(file.id, target.id),
  );
  const nothingDone = useConvertStore((state) => state.outputs.length === 0);
  // Si no salió nada, se puede quitar el que falló sin volver antes.
  const editable = phase === "choose" || (phase === "done" && nothingDone);
  const movable = sortable && editable;
  // Los que no se abrieron no participan de la corrida.
  const current =
    phase === "running"
      ? files.find((file) => file.opened !== null && !finished.includes(file.id))?.id
      : openingId;

  return (
    // La lista se desplaza sola, así la zona para agregar queda siempre a la vista.
    <div className="flex min-h-0 flex-col gap-3">
      <ul
        aria-label="Archivos"
        className="min-h-0 overflow-y-auto rounded-xl border border-border bg-bg-primary"
      >
        {files.map((file, index) => (
          <li
            key={file.id}
            {...dragProps(file, movable)}
            className={`flex min-h-14 items-center gap-3 border-t border-border py-1.5 pl-4 pr-2.5 transition-colors first:border-t-0 hover:bg-accent/5 ${
              dragging?.id === file.id ? "opacity-45" : ""
            }`}
          >
            {movable ? (
              <GripVerticalIcon
                className="-ml-1.5 h-4 w-4 shrink-0 cursor-grab text-text-secondary"
                aria-hidden
              />
            ) : null}
            {file.failure === null ? (
              <FileKindIcon
                kind={file.opened ? fileKind(file.opened.sourceFormat) : kindFromName(file.name)}
              />
            ) : (
              <TriangleAlertIcon className="h-5 w-5 shrink-0 text-error" aria-hidden />
            )}
            <span className="min-w-0 flex-1">
              <span
                className="block truncate text-sm font-medium text-text-primary"
                title={file.name}
              >
                {file.name}
              </span>
              <span
                className={`block text-[12.5px] leading-[17px] ${
                  file.failure === null ? "text-text-secondary" : "text-error"
                }`}
              >
                {file.failure ?? fileDetail(file)}
              </span>
            </span>
            {file.id === current ? (
              <LoaderCircleIcon
                role="img"
                aria-label={phase === "running" ? "Convirtiendo" : "Abriendo"}
                className="anonly-spin mr-2 h-[18px] w-[18px] shrink-0 text-accent"
              />
            ) : null}
            {finished.includes(file.id) && file.failure === null ? (
              <CheckIcon
                role="img"
                aria-label="Listo"
                className="mr-2 h-[18px] w-[18px] shrink-0 text-success-strong"
              />
            ) : null}
            {movable ? (
              <>
                <IconButton
                  label={`Subir ${file.name}`}
                  disabled={index === 0}
                  onClick={() => moveFile(file.id, files[index - 1]?.id ?? file.id)}
                >
                  <ChevronUpIcon className="h-4 w-4" aria-hidden />
                </IconButton>
                <IconButton
                  label={`Bajar ${file.name}`}
                  disabled={index === files.length - 1}
                  onClick={() => moveFile(file.id, files[index + 1]?.id ?? file.id)}
                >
                  <ChevronDownIcon className="h-4 w-4" aria-hidden />
                </IconButton>
              </>
            ) : null}
            {file.damaged !== null && files.length > 1 && editable && file.id !== current ? (
              <button
                type="button"
                className="shrink-0 rounded-md px-2 py-1.5 text-sm font-medium text-accent hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                onClick={() => void repairFile(file.id)}
              >
                Intentar repararlo
              </button>
            ) : null}
            {editable ? (
              <IconButton label={`Quitar ${file.name}`} onClick={() => removeFile(file.id)}>
                <XIcon className="h-4 w-4" aria-hidden />
              </IconButton>
            ) : null}
          </li>
        ))}
      </ul>
      {editable ? <AddFilesButton zone /> : null}
    </div>
  );
}
