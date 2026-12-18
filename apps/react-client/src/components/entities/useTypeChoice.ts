/**
 * `useTypeChoice` — la elección de tipo de un contenedor del `EntityTypePicker`:
 * el tipo elegido y las props que el selector necesita. Los cuatro contenedores
 * ofrecen «Nuevo tipo de entidad» (ADR-250 §5).
 */

import type { EntityTypeId } from "@anonly/anonymization-core";
import { useCallback, useState } from "react";

import { useKnownUserTypes } from "./useUserTypes.js";

export function useTypeChoice(initial: EntityTypeId) {
  const [value, setValue] = useState<EntityTypeId>(initial);
  const userTypes = useKnownUserTypes();
  /** Vuelve a la elección de apertura (los contenedores lo llaman al abrirse). */
  const reset = useCallback((type: EntityTypeId) => setValue(type), []);

  return {
    value,
    userTypes,
    /** Props del `EntityTypePicker`. */
    pickerProps: { value, onChange: setValue, userTypes, allowNewType: true },
    reset,
  };
}
