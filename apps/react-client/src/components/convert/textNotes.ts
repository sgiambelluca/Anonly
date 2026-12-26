/** Lo que hay que saber del texto de un PDF que se está cambiando (ADR-285). Módulo puro. */

import type { DrawnText, PdfTextPage } from "../../store/pdfText.store.js";

function onPages(indexes: readonly number[]): string {
  const numbers = [...indexes].sort((a, b) => a - b).map((index) => String(index + 1));
  const last = numbers.pop() ?? "";
  return numbers.length === 0
    ? `En la página ${last}`
    : `En las páginas ${numbers.join(", ")} y ${last}`;
}

export function textNotes(
  pages: ReadonlyMap<number, PdfTextPage>,
  drawn: ReadonlyMap<number, DrawnText>,
  pageCount: number,
): readonly string[] {
  const where = (matches: (page: PdfTextPage) => boolean) =>
    [...pages].flatMap(([index, page]) => (matches(page) ? [index] : []));
  const damaged = where((page) => page.damaged);
  const some = where((page) => !page.damaged && page.blocks.length > 0 && page.locked > 0);
  const noText = pages.size > 0 && where((page) => page.blocks.length === 0).length === pages.size;
  const of = (field: "substituted" | "crowded") =>
    [...drawn].flatMap(([index, page]) => (page[field].length > 0 ? [index] : []));
  const crowded = of("crowded");
  const replaced = of("substituted");
  const outside = [...drawn].flatMap(([index, { boxes }]) => {
    const page = pages.get(index);
    const out = Object.values(boxes).some(
      ({ x, y, width, height }) =>
        page !== undefined &&
        (x < 0 || y < 0 || x + width > page.width || y + height > page.height),
    );
    return out ? [index] : [];
  });
  const unwritable = [...drawn].flatMap(([index, page]) =>
    page.missing.length > 0
      ? [`${onPages([index])} no se pudo escribir ${page.missing.join(" ")}.`]
      : [],
  );
  if (noText)
    return [
      pages.size < pageCount
        ? "Hasta acá no encontramos texto que se pueda corregir."
        : "No encontramos texto que se pueda corregir: puede ser un escaneo.",
    ];
  return [
    ...(damaged.length === 0
      ? []
      : [`${onPages(damaged)} no se puede corregir el texto sin alterar el resto.`]),
    ...(some.length === 0
      ? []
      : [`${onPages(some)} hay partes del texto que no se pueden corregir.`]),
    ...(replaced.length === 0
      ? []
      : [`${onPages(replaced)} faltaban letras en el PDF: usamos una parecida.`]),
    ...unwritable,
    ...(crowded.length === 0
      ? []
      : [`${onPages(crowded)} el texto creció y no hay lugar para correr lo de abajo.`]),
    ...(outside.length === 0 ? [] : [`${onPages(outside)} hay un texto que se sale de la hoja.`]),
  ];
}
