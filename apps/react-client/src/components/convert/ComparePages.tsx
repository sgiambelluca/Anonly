/**
 * Los dos PDF comparados, lado a lado, con cada diferencia marcada (ADR-258
 * §4). Elegir una en la lista lleva a los dos hasta ella.
 */

import type { FileDifference, PdfPageSize } from "@anonly/anonymization-core";
import { useEffect, useRef } from "react";

import { useCompareStore } from "../../store/compare.store.js";
import type { ConvertFile } from "../../store/convert.store.js";

import { usePageImage } from "./usePageImage.js";

type Side = "original" | "modified";
const SIDE_NAME: Readonly<Record<Side, string>> = {
  original: "Original",
  modified: "Versión nueva",
};
/** Cuánto mide de ancho la imagen de cada página. */
const IMAGE_WIDTH = 900;
/** Los colores van sobre la hoja, que siempre es blanca: no cambian con el tema. */
const TEXT_MARK: Readonly<Record<FileDifference["kind"], string>> = {
  changed: "bg-[#fde68a] mix-blend-multiply",
  added: "bg-[#bbf7d0] mix-blend-multiply",
  removed: "bg-[#fecaca] mix-blend-multiply",
};
const IMAGE_MARK: Readonly<Record<FileDifference["kind"], string>> = {
  changed: "border-2 border-[#b45309]",
  added: "border-2 border-[#15803d]",
  removed: "border-2 border-[#dc2626]",
};

export function ComparePages({ files }: { readonly files: readonly ConvertFile[] }) {
  const original = useCompareStore((state) => state.originalId);
  const modified = useCompareStore((state) => state.modifiedId);
  const nameOf = (id: string) => files.find((file) => file.id === id)?.name ?? "";
  return (
    <div className="grid max-h-[60vh] min-h-0 grid-cols-2 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-xl border border-border lg:max-h-none">
      <SideOf side="original" fileId={original} name={nameOf(original)} />
      <SideOf side="modified" fileId={modified} name={nameOf(modified)} />
    </div>
  );
}

function SideOf({
  side,
  fileId,
  name,
}: {
  readonly side: Side;
  readonly fileId: string;
  readonly name: string;
}) {
  const pages = useCompareStore((state) => state.result?.pages[side]);
  const differences = useCompareStore((state) => state.result?.differences);
  const selected = useCompareStore((state) => state.selected);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = scroller.current;
    const mark = place?.querySelector('[data-current="true"]');
    if (!place || !mark) return;
    // Solo este lado: `scrollIntoView` movería también la pantalla.
    const top = mark.getBoundingClientRect().top - place.getBoundingClientRect().top;
    place.scrollBy({ top: top - place.clientHeight / 3 });
  }, [selected]);
  return (
    <section
      aria-label={`${SIDE_NAME[side]}: ${name}`}
      className={`flex min-h-0 min-w-0 flex-col ${side === "modified" ? "border-l border-border" : ""}`}
    >
      <div className="flex min-h-14 shrink-0 flex-col justify-center border-b border-border px-4">
        <span className="text-[12.5px] leading-[17px] text-text-secondary">{SIDE_NAME[side]}</span>
        <span className="truncate text-sm font-medium text-text-primary" title={name}>
          {name}
        </span>
      </div>
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-bg-tertiary p-4 [scrollbar-gutter:stable]"
      >
        {(pages ?? []).map((page, index) => (
          <ComparedPage
            key={index}
            side={side}
            fileId={fileId}
            index={index}
            page={page}
            differences={differences ?? []}
            selected={selected}
          />
        ))}
      </div>
    </section>
  );
}

function ComparedPage({
  side,
  fileId,
  index,
  page,
  differences,
  selected,
}: {
  readonly side: Side;
  readonly fileId: string;
  readonly index: number;
  readonly page: PdfPageSize;
  readonly differences: readonly FileDifference[];
  readonly selected: number;
}) {
  const tall = Math.max(1, page.height / page.width);
  const { ref, image } = usePageImage<HTMLDivElement>(
    fileId,
    index,
    Math.round(IMAGE_WIDTH * tall),
    { dropFar: true },
  );
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`Página ${index + 1}`}
      className="relative w-full shrink-0 bg-white shadow-md"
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
      {differences.flatMap((difference, at) =>
        (difference[side]?.boxes ?? []).map(({ pageIndex, bbox }, box) =>
          pageIndex === index ? (
            <button
              key={`${at}-${box}`}
              type="button"
              tabIndex={-1}
              aria-hidden
              data-current={at === selected}
              onClick={() => useCompareStore.setState({ selected: at })}
              className={`absolute rounded-[2px] ${
                (difference.what === "image" ? IMAGE_MARK : TEXT_MARK)[difference.kind]
              } ${at === selected ? "outline outline-2 outline-offset-1 outline-[#2563eb]" : ""}`}
              style={{
                left: `${(bbox.x / page.width) * 100}%`,
                top: `${(bbox.y / page.height) * 100}%`,
                width: `${(bbox.width / page.width) * 100}%`,
                height: `${(bbox.height / page.height) * 100}%`,
              }}
            />
          ) : null,
        ),
      )}
    </div>
  );
}
