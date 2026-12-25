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
): readonly string[] {
  const where = (matches: (page: PdfTextPage) => boolean) =>
    [...pages].flatMap(([index, page]) => (matches(page) ? [index] : []));
  const damaged = where((page) => page.damaged);
  const none = where((page) => !page.damaged && page.lines.length === 0);
  const some = where((page) => !page.damaged && page.lines.length > 0 && page.locked > 0);
  const outside = [...drawn].flatMap(([index, { boxes }]) => {
    const page = pages.get(index);
    const out = Object.values(boxes).some(
      ({ x, y, width, height }) =>
        page !== undefined &&
        (x < 0 || y < 0 || x + width > page.width || y + height > page.height),
    );
    return out ? [index] : [];
  });
  const replaced = [...drawn].flatMap(([index, { substituted }]) =>
    substituted.length > 0 ? [index] : [],
  );
  return [
    ...(damaged.length === 0
      ? []
      : [`${onPages(damaged)} no se puede cambiar el texto sin alterar el resto.`]),
    ...(none.length === 0
      ? []
      : [`${onPages(none)} no hay texto que se pueda cambiar: puede ser un escaneo.`]),
    ...(some.length === 0
      ? []
      : [`${onPages(some)} hay partes del texto que no se pueden cambiar.`]),
    ...(replaced.length === 0
      ? []
      : [
          `${onPages(replaced)} el PDF no trae todas las letras que escribiste: usamos una parecida.`,
        ]),
    ...(outside.length === 0 ? [] : [`${onPages(outside)} hay un renglón que se sale de la hoja.`]),
  ];
}
