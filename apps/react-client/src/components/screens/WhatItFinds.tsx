/**
 * `WhatItFinds` — «Qué encuentra», la columna derecha de Inicio (ADR-250 §2,
 * `Components.md` §13d.1). Reemplaza a la tarjeta «Detección automática».
 *
 * Un renglón por tipo del catálogo: su ícono, su nombre en plural y un ejemplo
 * inventado en monoespaciada (`whatItFindsExamples.ts`). Cierra con «Y los
 * tipos que crees vos.» y el enlace que abre Formatos de detección (ADR-227 §1).
 */

import { ArrowRightIcon } from "lucide-react";

import { EntityTypeIcon } from "../common/EntityTypeIcon.js";
import { ENTITY_TYPE_LABEL } from "../entities/entityTypeLabels.js";

import { WHAT_IT_FINDS } from "./whatItFindsExamples.js";

export interface WhatItFindsProps {
  /** Abre Formatos de detección. */
  readonly onOpenFormats: () => void;
}

export function WhatItFinds({ onOpenFormats }: WhatItFindsProps) {
  return (
    <section
      aria-labelledby="what-it-finds-title"
      className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-bg-primary shadow-sm"
    >
      <h2
        id="what-it-finds-title"
        className="px-5 pb-1.5 pt-5 text-sm font-semibold text-text-primary"
      >
        Qué encuentra
      </h2>
      <ul className="flex-1 px-5">
        {WHAT_IT_FINDS.map((row) => (
          <li
            key={row.type}
            className="grid h-10 grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border text-sm text-text-primary last:border-b-0 [@media(min-height:741px)_and_(max-height:840px)]:h-9 [@media(max-height:740px)]:h-8"
          >
            <EntityTypeIcon type={row.type} />
            <span className="truncate">{ENTITY_TYPE_LABEL[row.type]}</span>
            <code className="font-mono text-[12.5px] text-text-secondary">{row.example}</code>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-3 border-t border-border bg-bg-secondary px-5 py-3">
        <span className="text-sm text-text-secondary">Y los tipos que crees vos.</span>
        <button
          type="button"
          onClick={onOpenFormats}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded text-sm font-medium text-accent underline-offset-[3px] hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Ver y editar los formatos
          <ArrowRightIcon className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </section>
  );
}
