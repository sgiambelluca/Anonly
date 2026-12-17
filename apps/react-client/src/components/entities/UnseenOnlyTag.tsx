/**
 * `UnseenOnlyTag` — la etiqueta «Solo en texto que no se ve» de una fila del
 * panel de entidades (ADR-247 §3). Decide sola si se muestra
 * (`unseenOnly.ts`). Borde punteado, como el de esas páginas en el visor.
 */

import type { EntityGroup } from "@anonly/anonymization-core";
import { useMemo } from "react";

import { useDocumentStore } from "../../store/document.store.js";
import { Tooltip } from "../common/Tooltip.js";

import {
  isUnseenOnly,
  UNSEEN_ONLY_LABEL,
  UNSEEN_ONLY_TOOLTIP,
  unseenPageSet,
} from "./unseenOnly.js";

export function UnseenOnlyTag({ group }: { readonly group: EntityGroup }) {
  const overview = useDocumentStore((state) => state.overview);
  const unseenPages = useMemo(() => unseenPageSet(overview), [overview]);
  if (!isUnseenOnly(group, unseenPages)) return null;
  return (
    <Tooltip content={UNSEEN_ONLY_TOOLTIP}>
      <span
        tabIndex={0}
        className="inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full border border-dashed border-accent/40 px-[7px] text-[11.5px] font-semibold text-accent"
      >
        {UNSEEN_ONLY_LABEL}
      </span>
    </Tooltip>
  );
}
