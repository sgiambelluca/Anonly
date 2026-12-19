/**
 * `NewTypePopover` — «Nuevo tipo de entidad», el cuadro flotante del
 * `EntityTypePicker` (`Components.md` §13d.4, ADR-250 §5). Reemplaza a la
 * celda punteada con campo en línea de ADR-229 §2.
 *
 * Flota sobre el botón que lo abre, sin mover el resto (UX-10), y mide lo que
 * haya hasta 430 px: en un globo, su ancho. Tiene el nombre, «Se reemplaza
 * por», la caja de guardar de §13d.3 y «Cancelar» y «Crear tipo».
 *
 * **Crea al confirmar**, con `applyCreateDocumentType` (y guarda si se marcó,
 * como `UserTypeDialog`): el tipo se suma a «Tus tipos» y queda elegido. Un
 * nombre repetido o con caracteres que no van se avisa debajo del campo.
 * Escape cierra el cuadro, no el diálogo que lo contiene.
 */

import type { UserEntityTypeDefinition, UserEntityTypeId } from "@anonly/anonymization-core";
import { TagIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useDetectionStore } from "../../store/detection.store.js";
import { Button } from "../common/Button.js";
import { ReplacedByLine, SaveForLaterBox, TypeNameField } from "../formats/userTypeFields.js";

import { applyCreateDocumentType } from "./documentTypeEdits.js";
import { createNewTypeDefinition, evaluateNewType } from "./newTypeInline.js";

export interface NewTypePopoverProps {
  /** Los tipos propios contra los que se compara la etiqueta. */
  readonly existing: ReadonlyArray<UserEntityTypeDefinition>;
  readonly onCreated: (id: UserEntityTypeId) => void;
  readonly onClose: () => void;
}

export function NewTypePopover({ existing, onCreated, onClose }: NewTypePopoverProps) {
  const country = useDetectionStore((state) => state.saved.country);
  const [name, setName] = useState("");
  const [save, setSave] = useState(false);
  const evaluation = evaluateNewType({ name }, existing, country);

  function create(): void {
    if (!evaluation.canSubmit) return;
    const definition = createNewTypeDefinition({ name });
    if (!applyCreateDocumentType(definition, save)) return;
    onCreated(definition.id);
  }

  return (
    <div
      role="dialog"
      aria-labelledby="new-type-popover-title"
      data-new-type="popover"
      data-escape-local
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Cierra el cuadro, no el diálogo ni el globo que lo contienen.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      className="absolute bottom-[calc(100%+0.5rem)] left-1/2 z-30 flex w-[min(26.875rem,100%)] -translate-x-1/2 flex-col rounded-xl border border-border bg-bg-primary px-4 pb-4 pt-3.5 text-text-primary shadow-md"
    >
      <div className="mb-3 flex items-center gap-2">
        <TagIcon aria-hidden className="h-4 w-4 shrink-0 text-accent" />
        <span id="new-type-popover-title" className="flex-1 text-sm font-semibold">
          Nuevo tipo de entidad
        </span>
        <button
          type="button"
          aria-label="Cerrar"
          onClick={onClose}
          className="flex h-[26px] w-[26px] items-center justify-center rounded-md text-text-secondary hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <XIcon aria-hidden className="h-4 w-4" />
        </button>
      </div>
      <TypeNameField
        id="new-type-name"
        value={name}
        onChange={setName}
        error={evaluation.error}
        autoFocus
        compact
        onSubmit={create}
      />
      <div className="mb-3">
        <ReplacedByLine token={evaluation.preview === "" ? "—" : evaluation.preview} compact />
      </div>
      <div className="mb-3.5">
        <SaveForLaterBox id="new-type-save" checked={save} onCheckedChange={setSave} compact />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button variant="primary" disabled={!evaluation.canSubmit} onClick={create}>
          Crear tipo
        </Button>
      </div>
    </div>
  );
}
