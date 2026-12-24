/**
 * `openDocumentLine.ts` — el renglón de la barra debajo del nombre del
 * documento (ADR-247 §3, ADR-256 §2): el formato, las páginas y, si las hay,
 * las del texto que no se ve, que no cuentan como páginas del documento:
 * `Word · 9 páginas y 1 de texto que no se ve`.
 *
 * Pura: los tests de `apps/react-client` corren en Node sin jsdom.
 */

export interface DocumentDetail {
  /** «PDF», «Word», «Excel», «PowerPoint» o «Imagen» (`openingCopy.ts`). */
  readonly formatName: string;
  readonly documentPages: number;
  /** Páginas del texto que no se ve (`pageLabels.countPages`). */
  readonly unseenPages: number;
}

/** Sin páginas todavía, solo el formato. */
export function describeDocumentDetail(detail: DocumentDetail): string {
  const { formatName, documentPages, unseenPages } = detail;
  if (documentPages <= 0) return formatName;
  const pages = `${documentPages} ${documentPages === 1 ? "página" : "páginas"}`;
  const extra = unseenPages > 0 ? ` y ${unseenPages} de texto que no se ve` : "";
  return `${formatName} · ${pages}${extra}`;
}
