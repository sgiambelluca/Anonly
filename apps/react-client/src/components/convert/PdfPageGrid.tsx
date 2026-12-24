/**
 * Las páginas del único PDF cargado (ADR-257 §1, ADR-258 §10). Sobre cada una
 * se ve lo que va a cambiar: el orden, los cortes, el recorte, el número o la
 * marca de agua.
 */

import { XIcon } from "lucide-react";

import {
  cutAfter,
  deletePage,
  dragPage,
  nudgePage,
  removeFile,
  startPageDrag,
  turnPage,
  undoPages,
} from "../../core-adapter/fileTools.js";
import { useConvertStore, type ConvertFile } from "../../store/convert.store.js";
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";
import { useDragReorder } from "../documents/useDragReorder.js";
import { formatFileSize } from "../export/exportProgressFormat.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { AddFilesButton } from "./AddFilesButton.js";
import { pageCountLabel } from "./convertModel.js";
import { CutMark, PageSheet, type SheetMark } from "./PageSheet.js";
import { arrangedDetail, type GridPage } from "./pageTools.js";
import { PdfHeader } from "./PdfHeader.js";
import { useUndoKey } from "./useUndoKey.js";

function removePage(page: GridPage): void {
  if (!deletePage(page.key)) return;
  showToast({
    title: `${page.name} borrada`,
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoPages }],
  });
}

export function PdfPageGrid({ file }: { readonly file: ConvertFile }) {
  const editable = useConvertStore((state) => state.phase === "choose");
  const action = useConvertStore((state) => state.action);
  const pages = useConvertStore((state) => state.pages);
  const guests = useConvertStore((state) => state.guests);
  const options = useConvertStore((state) => state.pdf);
  const crops = useConvertStore((state) => state.crops);
  const sizeCuts = useConvertStore((state) => state.sizeCuts);
  const { dragging, dragProps } = useDragReorder<GridPage>((page, target) =>
    dragPage(page.key, target.key),
  );

  const pageCount = file.opened?.pageCount ?? 0;
  const scanned = pageCount > 0 && file.opened?.textlessPages === pageCount;
  const arranging = action === "arrange-pages" && editable;
  const splitting = action === "split-pdf";
  const cuts =
    options.splitBy === "page"
      ? pages.slice(1).map((page) => page.pageIndex)
      : options.splitBy === "size"
        ? (sizeCuts ?? [])
        : options.cuts;
  useUndoKey(arranging, undoPages);

  function markOf(index: number): SheetMark | null {
    switch (action) {
      case "crop-pages": {
        const crop = crops?.[index];
        return crop === undefined ? null : { kind: "crop", crop };
      }
      case "number-pages":
        return options.skipFirst && index === 0
          ? null
          : { kind: "number", text: String(index + 1), at: options.numberAt };
      case "watermark-pdf":
        return { kind: "watermark", text: options.watermark.trim() };
      default:
        return null;
    }
  }

  const arranged = action === "arrange-pages" ? arrangedDetail(pages, pageCount, guests) : null;

  return (
    <section
      aria-label={file.name}
      className="flex max-h-[60vh] min-h-0 flex-col overflow-hidden lg:max-h-none rounded-xl border border-border"
    >
      <PdfHeader
        name={file.name}
        detail={arranged ?? `${pageCountLabel(pageCount, scanned)}, ${formatFileSize(file.size)}`}
      >
        {editable ? (
          <>
            <AddFilesButton />
            <IconButton label={`Quitar ${file.name}`} onClick={() => removeFile(file.id)}>
              <XIcon className="h-4 w-4" aria-hidden />
            </IconButton>
          </>
        ) : null}
      </PdfHeader>
      <ol
        aria-label="Páginas"
        className="flex min-h-0 flex-1 flex-wrap content-start gap-y-3.5 overflow-y-auto pb-4 pl-6 pt-5"
      >
        {pages.map((page, index) => {
          const drag = dragProps(page, arranging);
          return (
            <li
              key={page.key}
              {...drag}
              onDragStart={(event) => {
                if (arranging) startPageDrag();
                drag.onDragStart(event);
              }}
              className={`flex ${dragging?.key === page.key ? "opacity-45" : ""}`}
            >
              <PageSheet
                page={page}
                mark={markOf(index)}
                onTurn={arranging ? () => turnPage(page.key) : undefined}
                onDelete={arranging && pages.length > 1 ? () => removePage(page) : undefined}
                onNudge={arranging ? (by) => nudgePage(page.key, by) : undefined}
              />
              {splitting && index < pages.length - 1 ? (
                <CutMark
                  page={index + 1}
                  cut={cuts.includes(index + 1)}
                  onToggle={editable ? () => cutAfter(index + 1, cuts) : undefined}
                />
              ) : (
                <span className="w-9" />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
