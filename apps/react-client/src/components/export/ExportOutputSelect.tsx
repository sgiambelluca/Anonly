/**
 * `ExportOutputSelect` — el desplegable de la salida, pegado a la derecha del
 * nombre del archivo (ADR-247 §5, `Components.md` §13c.4).
 *
 * El botón muestra la extensión y el nombre; la lista suma la línea de cada
 * salida. El Word limpio sin `docxUnavailable` se ve deshabilitado, con «No
 * disponible para este documento.».
 *
 * Radix Select, como `common/Select`: teclado y foco resueltos, y la lista se
 * abre en un portal sobre el diálogo sin cerrarlo (`useDialogSelectOpenChange`).
 */

import type { ExportOutput } from "@anonly/anonymization-core";
import * as RadixSelect from "@radix-ui/react-select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import { useDialogSelectOpenChange } from "../common/Dialog.js";

import { EXPORT_OUTPUT_COPY, type ExportOutputChoice } from "./exportOutputCopy.js";

export interface ExportOutputSelectProps {
  readonly value: ExportOutput;
  readonly choices: ReadonlyArray<ExportOutputChoice>;
  readonly onChange: (output: ExportOutput) => void;
}

function isExportOutput(value: string): value is ExportOutput {
  return value === "docx" || value === "pdf-image" || value === "pdf-text";
}

export function ExportOutputSelect({ value, choices, onChange }: ExportOutputSelectProps) {
  const onOpenChange = useDialogSelectOpenChange();
  const selected = EXPORT_OUTPUT_COPY[value];
  return (
    <RadixSelect.Root
      value={value}
      onValueChange={(next) => {
        if (isExportOutput(next)) onChange(next);
      }}
      onOpenChange={onOpenChange}
    >
      <RadixSelect.Trigger
        aria-label="Salida"
        className="-ml-px flex h-10 w-[236px] shrink-0 items-center gap-2 rounded-r-lg border border-border bg-bg-secondary pl-3 pr-2.5 text-left text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent data-[state=open]:border-accent"
      >
        {/* El botón dibuja la extensión y el nombre de la elegida, no el ItemText. */}
        <RadixSelect.Value asChild>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="w-11 shrink-0 font-mono text-[13px] font-semibold">
              {selected.extension}
            </span>
            <span className="truncate font-medium">{selected.name}</span>
          </span>
        </RadixSelect.Value>
        <RadixSelect.Icon>
          <ChevronDownIcon className="h-4 w-4 text-text-secondary" aria-hidden />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          side="bottom"
          align="end"
          sideOffset={6}
          className="z-[95] w-[420px] overflow-hidden rounded-xl border border-border bg-bg-primary shadow-md"
        >
          <RadixSelect.Viewport className="flex flex-col gap-0.5 p-1.5">
            {choices.map((choice) => {
              const copy = EXPORT_OUTPUT_COPY[choice.output];
              return (
                <RadixSelect.Item
                  key={choice.output}
                  value={choice.output}
                  disabled={choice.disabled}
                  className="grid cursor-pointer select-none grid-cols-[44px_minmax(0,1fr)_16px] items-start gap-2 rounded-lg px-2.5 py-2 text-sm text-text-primary outline-none data-[disabled]:cursor-default data-[highlighted]:bg-bg-tertiary data-[state=checked]:bg-accent/10 data-[disabled]:opacity-50"
                >
                  <span className="pt-px font-mono text-[13px] font-semibold">
                    {copy.extension}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="font-semibold">
                      <RadixSelect.ItemText>{copy.name}</RadixSelect.ItemText>
                    </span>
                    <span className="text-text-secondary">{choice.line}</span>
                  </span>
                  <RadixSelect.ItemIndicator className="pt-0.5">
                    <CheckIcon className="h-4 w-4 text-accent" aria-hidden />
                  </RadixSelect.ItemIndicator>
                </RadixSelect.Item>
              );
            })}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
