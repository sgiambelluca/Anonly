/**
 * `EmptyEntitiesHeader` — la cabecera del panel cuando todavía no hay entidades
 * ni tipos del documento (`UX_Guidelines.md` §11b.15, ADR-250 §3). Lleva
 * «Entidades» y el mismo «Agregar ▾» del panel, con sus dos diálogos; el estado
 * vacío de siempre queda debajo. Reemplaza a la banda punteada «Nuevo tipo».
 */

import { useState } from "react";

import { useDetectionStore } from "../../store/detection.store.js";
import { UserTypeDialog } from "../formats/UserTypeDialog.js";

import { AddEntityDialog } from "./AddEntityDialog.js";
import { applyCreateDocumentType } from "./documentTypeEdits.js";
import { EntitiesAddMenu } from "./EntitiesAddMenu.js";
import { useUserTypes } from "./useUserTypes.js";

export function EmptyEntitiesHeader() {
  const [typeOpen, setTypeOpen] = useState(false);
  const [entityOpen, setEntityOpen] = useState(false);
  const userTypes = useUserTypes();
  const country = useDetectionStore((state) => state.saved.country);
  return (
    <>
      <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-4">
        <h2 className="text-base font-semibold text-text-primary">Entidades</h2>
        <EntitiesAddMenu
          onAddType={() => setTypeOpen(true)}
          onAddEntity={() => setEntityOpen(true)}
        />
      </div>
      <UserTypeDialog
        open={typeOpen}
        scope="document"
        mode="create"
        existing={userTypes}
        country={country}
        onSubmit={(definition, save) => {
          setTypeOpen(false);
          applyCreateDocumentType(definition, save);
        }}
        onClose={() => setTypeOpen(false)}
      />
      <AddEntityDialog open={entityOpen} onClose={() => setEntityOpen(false)} />
    </>
  );
}
