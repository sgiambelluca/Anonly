/**
 * Las páginas del único PDF cargado (ADR-257 §1, ADR-258 §10). Sobre cada una
 * se ve lo que va a cambiar: el orden, los cortes, el recorte, el número o la
 * marca de agua (ADR-272).
 */

import { pageNumbers } from "@anonly/anonymization-core";
import { PlusIcon, XIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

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
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";
import { useDragReorder } from "../documents/useDragReorder.js";
import { formatFileSize } from "../export/exportProgressFormat.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { pageCountLabel } from "./convertModel.js";
import { NumberMark, WatermarkMark } from "./PageMarks.js";
import { CropMark, CutMark, PageSheet, type SheetPart } from "./PageSheet.js";
import {
  arrangedDetail,
  nextScale,
  numberingFor,
  partsByPage,
  splitFor,
  watermarkFor,
  type GridPage,
} from "./pageTools.js";
import { partColor } from "./partColor.js";
import { PdfHeader } from "./PdfHeader.js";
import { useUndoKey } from "./useUndoKey.js";

function removePage(page: GridPage): void {
  if (!deletePage(page.key)) return;
  showToast({
    title: `${page.name} borrada`,
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoPages }],
  });
}

/** «Agregar archivos»: pasan todos a la lista, para convertirlos o unirlos. */
function AddFiles() {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void addFiles(files);
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-accent/10 pl-2.5 pr-3 text-sm font-semibold text-accent transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <PlusIcon className="h-4 w-4" aria-hidden />
        Agregar archivos
      </button>
    </>
  );
}

/** Lo que tiene que quedar a la vista: las páginas nuevas, y al cambiar el zoom, las de antes. */
function useKeepInView(pages: readonly GridPage[], scale: number, guestCount: number) {
  const list = useRef<HTMLOListElement>(null);
  const first = useRef<Element | null>(null);
  // `scrollIntoView` movería también la pantalla de afuera.
  function scrollTo(sheet: Element | null | undefined): void {
    if (!sheet || list.current === null) return;
    const gap = parseFloat(getComputedStyle(list.current).paddingTop);
    list.current.scrollTop +=
      sheet.getBoundingClientRect().top - list.current.getBoundingClientRect().top - gap;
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
    list,
    /** Se llama justo antes de cambiar el zoom. Arriba de todo no hay nada que cuidar. */
    holdFirst: () => {
      const top = list.current?.getBoundingClientRect().top ?? 0;
      first.current =
        (list.current?.scrollTop ?? 0) === 0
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
  const sizes = useConvertStore((state) => state.pageSizes?.pages);
  const scale = useConvertStore((state) => state.sheetScale);
  const { list, holdFirst } = useKeepInView(pages, scale, guests.size);
  const { dragging, dragProps } = useDragReorder<GridPage>((page, target) =>
    dragPage(page.key, target.key),
  );

  const pageCount = file.opened?.pageCount ?? 0;
  const scanned = pageCount > 0 && file.opened?.textlessPages === pageCount;
  const arranging = action === "arrange-pages" && editable;
  const split = action === "split-pdf" ? splitFor(options, pageCount) : null;
  const parts = action === "split-pdf" ? partsByPage(split, sizeCuts, pageCount) : null;
  // Los rangos se escriben; los demás cortes se pueden pasar a mano con un clic.
  const cutting = action === "split-pdf" && options.splitBy !== "ranges";
  const cuts = (parts ?? []).flatMap((part, page) =>
    page > 0 && part[0] !== parts?.[page - 1]?.[0] ? [page] : [],
  );
  useUndoKey(arranging, undoPages);

  const numbering = action === "number-pages" ? numberingFor(options, pageCount) : null;
  const numbers = numbering === null ? [] : pageNumbers(pageCount, numbering);
  const watermark = action === "watermark-pdf" ? watermarkFor(options, pageCount) : null;

  function markOf(index: number): ReactNode {
    const crop = action === "crop-pages" ? crops?.[index] : undefined;
    if (crop !== undefined) return <CropMark crop={crop} />;
    const size = sizes?.[index];
    if (size === undefined) return null;
    const number = numbers.find(({ pageIndex }) => pageIndex === index);
    if (numbering !== null && number !== undefined) {
      return <NumberMark size={size} number={number} numbering={numbering} />;
    }
    return watermark === null || watermark.pages?.includes(index) === false ? null : (
      <WatermarkMark size={size} watermark={watermark} imageUrl={options.markImage?.url ?? null} />
    );
  }

  function partsOf(index: number): readonly SheetPart[] | null {
    const mine = parts?.[index];
    if (mine === undefined) return null;
    const joined = split?.by === "ranges" && split.join;
    return (joined ? mine.slice(0, 1).map(() => 0) : mine).map((at) => ({
      number: at + 1,
      color: partColor(at),
    }));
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
            <AddFiles />
            <IconButton label={`Quitar ${file.name}`} onClick={() => removeFile(file.id)}>
              <XIcon className="h-4 w-4" aria-hidden />
            </IconButton>
          </>
        ) : null}
      </PdfHeader>
      <ol
        ref={list}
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
                scale={scale}
                parts={partsOf(index)}
                onTurn={arranging ? () => turnPage(page.key) : undefined}
                onDelete={arranging && pages.length > 1 ? () => removePage(page) : undefined}
                onNudge={arranging ? (by) => nudgePage(page.key, by) : undefined}
              >
                {markOf(index)}
              </PageSheet>
              {cutting && index < pages.length - 1 ? (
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
    </section>
  );
}
