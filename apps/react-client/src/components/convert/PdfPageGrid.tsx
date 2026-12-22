/**
 * Las páginas del único PDF cargado (ADR-257 §1). Cada miniatura se pide
 * cuando su lugar entra en pantalla, y de a una: un PDF largo no llena la
 * memoria ni la cola de dibujo.
 */

import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { pageThumbnail, removeFile } from "../../core-adapter/fileTools.js";
import { useConvertStore, type ConvertFile } from "../../store/convert.store.js";
import { IconButton } from "../common/IconButton.js";
import { formatFileSize } from "../export/exportProgressFormat.js";

import { AddFilesButton } from "./AddFilesButton.js";
import { pageCountLabel } from "./convertModel.js";
import { FileKindIcon } from "./FileKindIcon.js";

/** Alto de la hoja en la grilla. La imagen se pide al doble, para que se vea nítida. */
const SHEET_PX = 124;

export function PdfPageGrid({ file }: { readonly file: ConvertFile }) {
  const editable = useConvertStore((state) => state.phase === "choose");
  const pageCount = file.opened?.pageCount ?? 0;
  const gridRef = useRef<HTMLOListElement>(null);
  const [images, setImages] = useState<ReadonlyMap<number, string>>(new Map());

  useEffect(() => {
    const grid = gridRef.current;
    if (grid === null) return;
    const wanted: number[] = [];
    const urls: string[] = [];
    let alive = true;
    let working = false;

    async function draw(): Promise<void> {
      if (working) return;
      working = true;
      for (let index = wanted.shift(); alive && index !== undefined; index = wanted.shift()) {
        const page = index;
        try {
          const image = await pageThumbnail(file.id, page, SHEET_PX * 2);
          if (!alive) return;
          const url = URL.createObjectURL(
            new Blob([image.bytes], { type: `image/${image.format}` }),
          );
          urls.push(url);
          setImages((previous) => new Map(previous).set(page, url));
        } catch {
          // Una página que no se puede dibujar queda en blanco: igual se convierte.
        }
      }
      working = false;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          wanted.push(Number((entry.target as HTMLElement).dataset.page));
        }
        void draw();
      },
      { rootMargin: "200px" },
    );
    for (const sheet of grid.children) observer.observe(sheet);
    return () => {
      alive = false;
      observer.disconnect();
      for (const url of urls) URL.revokeObjectURL(url);
      setImages(new Map());
    };
  }, [file.id, pageCount]);

  return (
    <section
      aria-label={file.name}
      className="flex max-h-[60vh] min-h-0 flex-col overflow-hidden lg:max-h-none rounded-xl border border-border"
    >
      <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border pl-5 pr-2.5">
        <FileKindIcon kind="pdf" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-text-primary" title={file.name}>
            {file.name}
          </span>
          <span className="block text-[12.5px] leading-[17px] text-text-secondary">
            {pageCountLabel(pageCount)}, {formatFileSize(file.size)}
          </span>
        </span>
        {editable ? (
          <>
            <AddFilesButton />
            <IconButton label={`Quitar ${file.name}`} onClick={() => removeFile(file.id)}>
              <XIcon className="h-4 w-4" aria-hidden />
            </IconButton>
          </>
        ) : null}
      </div>
      <ol
        ref={gridRef}
        aria-label="Páginas"
        className="flex min-h-0 flex-1 flex-wrap content-start gap-x-9 gap-y-3.5 overflow-y-auto px-6 pb-4 pt-5"
      >
        {Array.from({ length: pageCount }, (_, index) => (
          <li
            key={index}
            data-page={index}
            className="flex w-[92px] flex-col items-center gap-1 text-[12.5px] text-text-secondary"
          >
            <span className="flex h-[124px] w-[92px] items-center justify-center">
              {images.has(index) ? (
                <img
                  src={images.get(index)}
                  alt=""
                  draggable={false}
                  className="max-h-full max-w-full rounded-[3px] border border-border bg-white"
                />
              ) : (
                <span className="h-full w-full rounded-[3px] border border-border bg-white" />
              )}
            </span>
            {index + 1}
          </li>
        ))}
      </ol>
    </section>
  );
}
