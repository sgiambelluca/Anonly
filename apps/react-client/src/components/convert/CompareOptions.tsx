/** Elegir qué se compara, y la lista de lo que cambió (ADR-258 §4). */

import type { FileDifference, OpenedFile } from "@anonly/anonymization-core";
import { ArrowDownUpIcon, FileIcon } from "lucide-react";
import { useRef } from "react";

import { addFiles, moveFile } from "../../core-adapter/fileTools.js";
import { useCompareStore } from "../../store/compare.store.js";
import { useConvertStore } from "../../store/convert.store.js";

import { SECONDARY } from "./buttons.js";
import { differenceCopy } from "./convertModel.js";
import { FileKindIcon } from "./FileKindIcon.js";

export function CompareOptions({ files }: { readonly files: readonly OpenedFile[] }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const names = useConvertStore((state) => state.files);
  const [original, modified] = files;
  if (original === undefined || modified === undefined) {
    return (
      <>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          data-compare-with
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (picked !== undefined) void addFiles([picked]);
          }}
        />
        <button
          type="button"
          className="anonly-button-primary min-h-10 w-full justify-center px-4"
          onClick={() => inputRef.current?.click()}
        >
          <FileIcon className="h-4 w-4" aria-hidden />
          Elegir el otro PDF
        </button>
      </>
    );
  }
  const rows = [
    { title: "Original", id: original.fileId },
    { title: "Versión nueva", id: modified.fileId },
  ];
  return (
    <>
      <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-bg-primary">
        {rows.map(({ title, id }) => (
          <li key={title} className="flex min-h-[60px] items-center gap-3 px-4">
            <FileKindIcon kind="pdf" />
            <span className="min-w-0">
              <span className="block text-[12.5px] leading-[17px] text-text-secondary">
                {title}
              </span>
              <span className="block truncate text-sm font-medium text-text-primary">
                {names.find((file) => file.id === id)?.name}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={SECONDARY}
        onClick={() => moveFile(modified.fileId, original.fileId)}
      >
        <ArrowDownUpIcon className="h-4 w-4" aria-hidden />
        Intercambiar
      </button>
    </>
  );
}

const TONE: Readonly<Record<FileDifference["kind"], string>> = {
  changed: "text-[#b45309] dark:text-[#fbbf24]",
  added: "text-success-strong",
  removed: "text-error",
};

export function DifferenceList() {
  const differences = useCompareStore((state) => state.result?.differences ?? NONE);
  const selected = useCompareStore((state) => state.selected);
  if (differences.length === 0) return null;
  return (
    <ul className="min-h-0 shrink divide-y divide-border overflow-y-auto rounded-[10px] border border-border bg-bg-primary">
      {differences.map((difference, index) => {
        const { title, detail } = differenceCopy(difference);
        return (
          <li key={index} className="[content-visibility:auto] [contain-intrinsic-height:58px]">
            <button
              type="button"
              aria-pressed={index === selected}
              onClick={() => useCompareStore.setState({ selected: index })}
              className={`w-full px-3.5 py-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                index === selected ? "bg-accent/10" : "hover:bg-bg-tertiary"
              }`}
            >
              <span
                className={`block text-[12.5px] font-semibold leading-[17px] ${TONE[difference.kind]}`}
              >
                {title}
              </span>
              <span className="mt-0.5 line-clamp-3 break-words text-text-primary">{detail}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const NONE: readonly FileDifference[] = [];
