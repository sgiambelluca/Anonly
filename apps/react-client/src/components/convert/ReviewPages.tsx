/** Las hojas leídas, con las palabras dudosas subrayadas (ADR-273). Tocar una lleva a ella. */

import type { ScannedPage } from "@anonly/anonymization-core";
import { useEffect, useRef } from "react";

import { goToWord } from "../../core-adapter/wordReview.js";
import { useConvertStore } from "../../store/convert.store.js";
import { useReviewStore } from "../../store/review.store.js";

import { PdfHeader } from "./PdfHeader.js";
import { decisionCopy, pageKey, shownItems, type ReviewItem } from "./reviewModel.js";
import { usePageImage } from "./usePageImage.js";

/** Cuánto mide de ancho la imagen de cada página. */
const IMAGE_WIDTH = 1100;

export function ReviewPages() {
  const items = useReviewStore((state) => state.items);
  const hidden = useReviewStore((state) => state.hidden);
  const current = useReviewStore((state) => state.current);
  const place = useReviewStore((state) => state.place);
  const pages = useReviewStore((state) => state.pages);
  const fileId = items.find((item) => item.key === current)?.fileId ?? "";
  const name = useConvertStore((state) => state.files.find((file) => file.id === fileId)?.name);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const mark = box?.querySelector('[aria-current="true"]');
    if (!box || !mark) return;
    const at = mark.getBoundingClientRect();
    const seen = box.getBoundingClientRect();
    // La que ya está a la vista no mueve la hoja.
    if (at.top >= seen.top + 40 && at.bottom <= seen.bottom - 40) return;
    box.scrollBy({ top: at.top - seen.top - box.clientHeight / 3 });
  }, [current, place]);
  const read = (pages.get(fileId) ?? []).filter(
    ({ pageIndex }) => !hidden.has(pageKey(fileId, pageIndex)),
  );
  const ofFile = shownItems(items, hidden).filter((item) => item.fileId === fileId);
  return (
    <section
      aria-label={name}
      className="flex max-h-[60vh] min-h-0 flex-col overflow-hidden rounded-xl border border-border lg:max-h-none"
    >
      <PdfHeader
        name={name ?? ""}
        detail={read.length === 1 ? "1 página escaneada" : `${read.length} páginas escaneadas`}
      />
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-bg-tertiary p-4 [scrollbar-gutter:stable]"
      >
        {read.map((page) => (
          <Sheet key={`${fileId}:${page.pageIndex}`} fileId={fileId} page={page} items={ofFile} />
        ))}
      </div>
    </section>
  );
}

function Sheet({
  fileId,
  page,
  items,
}: {
  readonly fileId: string;
  readonly page: ScannedPage;
  readonly items: readonly ReviewItem[];
}) {
  const current = useReviewStore((state) => state.current);
  const place = useReviewStore((state) => state.place);
  const { ref, image } = usePageImage<HTMLDivElement>(
    fileId,
    page.pageIndex,
    Math.round(IMAGE_WIDTH * Math.max(1, page.height / page.width)),
    { dropFar: true },
  );
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`Página ${page.pageIndex + 1}`}
      className="relative mx-auto w-full max-w-[56rem] shrink-0 bg-white shadow-md"
      style={{ aspectRatio: `${page.width} / ${page.height}` }}
    >
      {image === null ? null : (
        <img
          src={image.url}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full select-none"
        />
      )}
      {items.flatMap((item) =>
        item.places.map(({ pageIndex, wordIndex }, at) => {
          const bbox = page.words[wordIndex]?.bbox;
          if (pageIndex !== page.pageIndex || bbox === undefined) return null;
          const here = item.key === current;
          const label = item.text === null ? item.read : decisionCopy(item.read, item.text);
          return (
            <button
              key={`${item.key}-${at}`}
              type="button"
              // La hoja es blanca en los dos temas: estos colores no cambian.
              className={`absolute rounded-[2px] border-b-2 transition-colors hover:bg-[#fde68a]/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563eb] ${
                item.text === null ? "border-[#d97706]" : "border-[#15803d]"
              } ${here ? "bg-[#fde68a] mix-blend-multiply" : ""} ${
                here && at === place ? "outline outline-2 outline-offset-1 outline-[#2563eb]" : ""
              }`}
              aria-label={label}
              title={label}
              aria-current={here && at === place}
              onClick={() => goToWord(item.key, at)}
              style={{
                left: `${((bbox.x - 1) / page.width) * 100}%`,
                top: `${((bbox.y - 1) / page.height) * 100}%`,
                width: `${((bbox.width + 2) / page.width) * 100}%`,
                height: `${((bbox.height + 3) / page.height) * 100}%`,
              }}
            />
          );
        }),
      )}
    </div>
  );
}
