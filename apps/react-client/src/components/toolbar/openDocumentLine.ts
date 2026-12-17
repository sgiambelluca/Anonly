/**
 * `openDocumentLine.ts` — la línea de la barra que dice qué documento está
 * abierto (`Components.md` §2.1): `doc.pdf · 4 páginas`.
 *
 * 1.2 (ADR-247 §3): suma el formato y, si las hay, las páginas del texto que
 * no se ve, que no cuentan como páginas del documento:
 * `contrato.docx · Word · 9 páginas y 1 de texto que no se ve`.
 *
 * Pura: los tests de `apps/react-client` corren en Node sin jsdom.
 */

export interface OpenDocumentDetail {
  /** «PDF», «Word», «Excel», «PowerPoint» o «Imagen» (`openingCopy.ts`). */
  readonly formatName: string;
  /** Páginas del texto que no se ve (`pageLabels.countPages`). */
  readonly unseenPages: number;
}

/** `doc.pdf · 4 páginas`; sin páginas todavía, solo el nombre; sin documento, `null`. */
export function describeOpenDocument(
  name: string | null,
  pageCount: number,
  detail?: OpenDocumentDetail,
): string | null {
  if (name === null || name.trim() === "") return null;
  if (pageCount <= 0) return name;
  const pages = `${pageCount} ${pageCount === 1 ? "página" : "páginas"}`;
  if (detail === undefined) return `${name} · ${pages}`;
  const extra = detail.unseenPages > 0 ? ` y ${detail.unseenPages} de texto que no se ve` : "";
  return `${name} · ${detail.formatName} · ${pages}${extra}`;
}
