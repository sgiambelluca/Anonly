/**
 * La imagen de una página de un PDF abierto. Se pide cuando su lugar entra en
 * pantalla, y de a una: un PDF largo no llena la memoria ni la cola de dibujo.
 */

import { useEffect, useRef, useState } from "react";

import { pageThumbnail } from "../../core-adapter/fileTools.js";

export interface PageImage {
  readonly url: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

let lastDrawn: Promise<void> = Promise.resolve();

export function usePageImage<E extends Element>(
  fileId: string,
  pageIndex: number,
  maxSidePx: number,
  /** Suelta la imagen cuando la página queda lejos: a tamaño de lectura pesan. */
  { dropFar = false } = {},
) {
  const ref = useRef<E>(null);
  const [image, setImage] = useState<(PageImage & { readonly of: string }) | null>(null);
  const of = `${fileId}:${pageIndex}`;
  // Cada imagen se suelta cuando la reemplaza otra, o al irse la hoja.
  useEffect(() => {
    if (image === null) return;
    return () => URL.revokeObjectURL(image.url);
  }, [image]);
  useEffect(() => {
    const place = ref.current;
    if (place === null) return;
    let near = false;
    let asked = false;
    let drawn = false;
    function drop(): void {
      // Si el dibujo está en camino, al llegar ve que la hoja quedó lejos.
      if (drawn) asked = false;
      drawn = false;
      setImage(null);
    }
    async function draw(): Promise<void> {
      if (!near) {
        asked = false;
        return;
      }
      try {
        const { bytes, format, widthPx, heightPx } = await pageThumbnail(
          fileId,
          pageIndex,
          maxSidePx,
        );
        if (!near) {
          asked = false;
          return;
        }
        const url = URL.createObjectURL(new Blob([bytes], { type: `image/${format}` }));
        drawn = true;
        setImage({ of, url, widthPx, heightPx });
      } catch {
        // Una página que no se puede dibujar queda en blanco: igual se convierte.
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        near = entries.at(-1)?.isIntersecting === true;
        if (near && !asked) {
          asked = true;
          if (!dropFar) observer.disconnect();
          lastDrawn = lastDrawn.then(draw);
        } else if (!near) drop();
      },
      { rootMargin: dropFar ? "800px" : "200px" },
    );
    observer.observe(place);
    return () => {
      near = false;
      observer.disconnect();
    };
  }, [fileId, pageIndex, of, maxSidePx, dropFar]);
  // Con otro tamaño, la anterior sigue a la vista hasta que llega la nítida.
  return { ref, image: image?.of === of ? image : null };
}
