/**
 * Las páginas del único PDF cargado (ADR-257 §1, ADR-258 §10). Sobre cada una
 * se ve lo que va a cambiar: el orden, los cortes, el recorte, el número o la
 * marca de agua. Desde acá también se suman páginas de otro PDF (§13).
 */

import { FilePlusIcon, FilesIcon, XIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import {
  addFiles,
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
import { AddMenu } from "../common/AddMenu.js";
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";
import { useDragReorder } from "../documents/useDragReorder.js";
import { formatFileSize } from "../export/exportProgressFormat.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { addPagesFrom } from "./addPages.js";
import { pageCountLabel } from "./convertModel.js";
import { AddPagesSheet, CutMark, PageSheet, type SheetMark } from "./PageSheet.js";
import { arrangedDetail, nextScale, type GridPage } from "./pageTools.js";
import { PdfHeader } from "./PdfHeader.js";
import { useUndoKey } from "./useUndoKey.js";

function removePage(page: GridPage): void {
  if (!deletePage(page.key)) return;
  showToast({
    title: `${page.name} borrada`,
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoPages }],
  });
}

/** Los dos selectores de archivos y los dos lugares desde donde se agregan páginas. */
function useAddInputs() {
  const pagesInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const hidden = { type: "file", className: "sr-only", tabIndex: -1, "aria-hidden": true } as const;
  return {
    choosePages: () => pagesInput.current?.click(),
    chooseFiles: () => filesInput.current?.click(),
    inputs: (
      <>
        <input
          ref={pagesInput}
          {...hidden}
          accept=".pdf,application/pdf"
          data-insert-pages
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file !== undefined) void addPagesFrom(file);
          }}
        />
        <input
          ref={filesInput}
          {...hidden}
          multiple
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void addFiles(files);
          }}
        />
      </>
    ),
  };
}

/** Lo que tiene que quedar a la vista: las páginas nuevas, y al cambiar el zoom, las de antes. */
function useKeepInView(pages: readonly GridPage[], scale: number, guestCount: number) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const first = useRef<Element | null>(null);
  // `scrollIntoView` movería también la pantalla de afuera.
  function scrollTo(sheet: Element | null | undefined): void {
    if (!sheet || box.current === null) return;
    const gap = parseFloat(getComputedStyle(box.current).paddingTop);
    box.current.scrollTop +=
      sheet.getBoundingClientRect().top - box.current.getBoundingClientRect().top - gap;
  }
  useLayoutEffect(() => {
    scrollTo(first.current);
    first.current = null;
  }, [scale]);
  const guestsShown = useRef(guestCount);
  useEffect(() => {
    if (guestCount > guestsShown.current) {
      const last = pages.at(-1)?.fileId;
      const at = pages.findIndex((page) => page.fileId === last);
      scrollTo(list.current?.children[at]);
    }
    guestsShown.current = guestCount;
  }, [guestCount, pages]);
  return {
    box,
    list,
    /** Se llama justo antes de cambiar el zoom. Arriba de todo no hay nada que cuidar. */
    holdFirst: () => {
      const top = box.current?.getBoundingClientRect().top ?? 0;
      first.current =
        (box.current?.scrollTop ?? 0) === 0
          ? null
          : (Array.from(list.current?.children ?? []).find(
              (sheet) => sheet.getBoundingClientRect().bottom > top,
            ) ?? null);
    },
  };
}

export function PdfPageGrid({ file }: { readonly file: ConvertFile }) {
  const editable = useConvertStore((state) => state.phase === "choose");
  const action = useConvertStore((state) => state.action);
  const pages = useConvertStore((state) => state.pages);
  const guests = useConvertStore((state) => state.guests);
  const options = useConvertStore((state) => state.pdf);
  const crops = useConvertStore((state) => state.crops);
  const sizeCuts = useConvertStore((state) => state.sizeCuts);
  const scale = useConvertStore((state) => state.sheetScale);
  const { inputs, choosePages, chooseFiles } = useAddInputs();
  const { box, list, holdFirst } = useKeepInView(pages, scale, guests.size);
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

  const smaller = nextScale(scale, -1);
  const bigger = nextScale(scale, 1);
  function zoom(by: -1 | 1, button: HTMLButtonElement): void {
    const sheetScale = nextScale(scale, by);
    if (sheetScale === null) return;
    // En la punta este botón se apaga: el foco pasa al otro, para no perderse.
    if (nextScale(sheetScale, by) === null) {
      const other = button.previousElementSibling ?? button.nextElementSibling;
      if (other instanceof HTMLElement) other.focus();
    }
    holdFirst();
    useConvertStore.setState({ sheetScale });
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
        <div role="group" aria-label="Tamaño de las páginas" className="flex shrink-0">
          <IconButton
            label="Achicar las páginas"
            disabled={smaller === null}
            onClick={(event) => zoom(-1, event.currentTarget)}
          >
            <ZoomOutIcon className="h-[18px] w-[18px]" aria-hidden />
          </IconButton>
          <IconButton
            label="Agrandar las páginas"
            disabled={bigger === null}
            onClick={(event) => zoom(1, event.currentTarget)}
          >
            <ZoomInIcon className="h-[18px] w-[18px]" aria-hidden />
          </IconButton>
        </div>
        {editable ? (
          <>
            {inputs}
            <AddMenu
              soft
              wide
              menuLabel="Qué agregar"
              options={[
                {
                  key: "pages",
                  icon: FilePlusIcon,
                  title: "Páginas de otro PDF",
                  description: "Se suman a este, en el lugar que quieras.",
                  onSelect: choosePages,
                },
                {
                  key: "files",
                  icon: FilesIcon,
                  title: "Otros archivos",
                  description: "Para convertirlos o unirlos todos juntos.",
                  onSelect: chooseFiles,
                },
              ]}
            />
            <IconButton label={`Quitar ${file.name}`} onClick={() => removeFile(file.id)}>
              <XIcon className="h-4 w-4" aria-hidden />
            </IconButton>
          </>
        ) : null}
      </PdfHeader>
      <div
        ref={box}
        className="flex min-h-0 flex-1 flex-wrap content-start gap-y-3.5 overflow-y-auto pb-4 pl-6 pt-5"
      >
        <ol ref={list} aria-label="Páginas" className="contents">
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
                  scale={scale}
                  mark={markOf(index)}
                  onTurn={arranging ? () => turnPage(page.key) : undefined}
                  onDelete={arranging && pages.length > 1 ? () => removePage(page) : undefined}
                  onNudge={arranging ? (by) => nudgePage(page.key, by) : undefined}
                />
                {splitting && index < pages.length - 1 ? (
                  <CutMark
                    page={index + 1}
                    scale={scale}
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
        {editable && (action === null || arranging) ? (
          <AddPagesSheet scale={scale} onClick={choosePages} />
        ) : null}
      </div>
    </section>
  );
}
