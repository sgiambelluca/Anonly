/**
 * `HowItWorksSteps` — los tres pasos de Inicio en una línea, debajo de la zona
 * de carga (ADR-250 §2, `Components.md` §13d.1). Reemplaza a la caja «Cómo
 * funciona» con su animación y a la fila de garantías: «se abre en tu
 * computadora» lo dice el primer paso, y «lo que reemplazaste ya no está» la
 * bajada.
 *
 * Es una lista con nombre accesible; las flechas son decorativas.
 */

import {
  ArrowUpFromLineIcon,
  ChevronRightIcon,
  EyeIcon,
  FileCheckIcon,
  type LucideIcon,
} from "lucide-react";
import { Fragment } from "react";

const STEPS: ReadonlyArray<{ readonly icon: LucideIcon; readonly text: string }> = [
  { icon: ArrowUpFromLineIcon, text: "Lo abrís acá, sin subirlo" },
  { icon: EyeIcon, text: "Revisás qué se reemplaza" },
  { icon: FileCheckIcon, text: "Exportás una copia limpia" },
];

export function HowItWorksSteps() {
  return (
    <ol
      aria-label="Cómo funciona"
      className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5"
    >
      {STEPS.map(({ icon: Icon, text }, index) => (
        <Fragment key={text}>
          {index > 0 ? (
            <li aria-hidden className="text-text-secondary">
              <ChevronRightIcon className="h-4 w-4" />
            </li>
          ) : null}
          <li className="flex items-center gap-2 text-sm text-text-secondary">
            <Icon className="h-4 w-4 shrink-0 text-text-primary" aria-hidden />
            {text}
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
