/** El recorte de la hoja con la palabra que se revisa, resaltada (ADR-273). */

import { useLayoutEffect, useState } from "react";

import type { WordPlace } from "../../spelling/doubtfulWords.js";
import { useReviewStore } from "../../store/review.store.js";

import { cropView, type ReviewItem } from "./reviewModel.js";
import { usePageImage } from "./usePageImage.js";

const HEIGHT = 92;
/** La hoja entera, a un tamaño que alcanza para ampliar una palabra. */
const IMAGE_SIDE = 2400;

export function WordCrop({
  item: { fileId },
  place: { pageIndex, wordIndex },
}: {
  readonly item: ReviewItem;
  readonly place: WordPlace;
}) {
  const page = useReviewStore((state) =>
    state.pages.get(fileId)?.find((candidate) => candidate.pageIndex === pageIndex),
  );
  const { ref, image } = usePageImage<HTMLDivElement>(fileId, pageIndex, IMAGE_SIDE);
  const [width, setWidth] = useState(414);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null) return;
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, [ref]);
  const bbox = page?.words[wordIndex]?.bbox;
  const view = bbox === undefined ? null : cropView(bbox, { width, height: HEIGHT });
  return (
    <div
      ref={ref}
      role="img"
      aria-label={`La palabra en la página ${pageIndex + 1}`}
      className="relative shrink-0 overflow-hidden rounded-[10px] border border-border bg-white"
      style={{ height: HEIGHT }}
    >
      {page === undefined || bbox === undefined || view === null || image === null ? null : (
        <>
          <img
            src={image.url}
            alt=""
            draggable={false}
            className="absolute max-w-none select-none"
            style={{
              left: view.left,
              top: view.top,
              width: page.width * view.scale,
              height: page.height * view.scale,
            }}
          />
          <span
            className="absolute rounded-[3px] bg-[#fde68a] mix-blend-multiply"
            style={{
              left: view.left + bbox.x * view.scale - 3,
              top: view.top + bbox.y * view.scale - 3,
              width: bbox.width * view.scale + 6,
              height: bbox.height * view.scale + 6,
            }}
          />
        </>
      )}
    </div>
  );
}
