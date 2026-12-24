/**
 * `headerNoticeList.ts` — qué muestra la ranura de avisos del encabezado
 * (ADR-247 §3, `Components.md` §13c.3).
 *
 * La ranura es la de la 1.1 (ADR-229 §7): el análisis incompleto o, si no, los
 * formatos que no se aplicaron. Entre esos dos sigue mandando el orden de la
 * 1.1: se muestra uno solo. La 1.2 suma dos avisos, que nunca coinciden entre
 * sí (uno es de un PDF y el otro de un Word):
 *
 * - las páginas leídas con el texto del escáner (`PageOverview.hiddenLayerInWords`,
 *   ADR-245 §7), con «Ir a la página N» a la primera;
 * - la marca de agua o el WordArt (`DocumentOverview.figureText`, ADR-243
 *   §10.2), con «Qué hacer» y su globo. No lleva «Ir a la página»: el Core no
 *   dice en qué página está.
 *
 * La barra muestra un botón corto con cuántos hay (ADR-256 §2), que abre un
 * globo con el texto entero de cada uno. Así nunca cambia de tamaño.
 *
 * Módulo puro: los tests de `apps/react-client` corren en Node sin jsdom.
 */

export type HeaderNoticeAction =
  | { readonly kind: "reload" }
  | { readonly kind: "page"; readonly pageIndex: number }
  | { readonly kind: "explain"; readonly label: string; readonly text: string };

export interface HeaderNotice {
  readonly id: "incomplete" | "skipped-formats" | "scanner-text" | "figure-text";
  readonly message: string;
  readonly action: HeaderNoticeAction | null;
}

export const FIGURE_TEXT_MESSAGE =
  "Este Word tiene una marca de agua o un WordArt, y Anonly no busca datos ahí.";
export const FIGURE_TEXT_HELP_LABEL = "Qué hacer";
export const FIGURE_TEXT_HELP =
  "Si tiene un dato, sacalo en Word y cargá el archivo de nuevo. En el PDF sale tal como se ve.";

/** «3 páginas se leyeron con el texto del escáner, no desde la imagen. Revisalas.» */
export function scannerTextMessage(count: number): string {
  return count === 1
    ? "1 página se leyó con el texto del escáner, no desde la imagen. Revisala."
    : `${count} páginas se leyeron con el texto del escáner, no desde la imagen. Revisalas.`;
}

export interface BuildHeaderNoticesInput {
  /** El aviso de la 1.1 que ya ganó su orden (análisis incompleto o formatos), o `null`. */
  readonly legacy: HeaderNotice | null;
  /** Las páginas leídas con el texto del escáner, en orden (`pageLabels.scannerTextPages`). */
  readonly scannerTextPages: ReadonlyArray<number>;
  readonly figureText: boolean;
}

export function buildHeaderNotices(input: BuildHeaderNoticesInput): ReadonlyArray<HeaderNotice> {
  const notices: HeaderNotice[] = [];
  if (input.legacy !== null) notices.push(input.legacy);
  const firstScanner = input.scannerTextPages[0];
  if (firstScanner !== undefined) {
    notices.push({
      id: "scanner-text",
      message: scannerTextMessage(input.scannerTextPages.length),
      action: { kind: "page", pageIndex: firstScanner },
    });
  }
  if (input.figureText) {
    notices.push({
      id: "figure-text",
      message: FIGURE_TEXT_MESSAGE,
      action: { kind: "explain", label: FIGURE_TEXT_HELP_LABEL, text: FIGURE_TEXT_HELP },
    });
  }
  return notices;
}

export const INCOMPLETE_ANALYSIS_LABEL = "Análisis incompleto";

/**
 * El botón de la barra (ADR-256 §2): «1 aviso», «2 avisos» o, si falló una
 * parte de la detección, «Análisis incompleto», que es el que no puede pasar
 * como uno más.
 */
export function noticesSummary(notices: ReadonlyArray<HeaderNotice>): string {
  if (notices.some((notice) => notice.id === "incomplete")) return INCOMPLETE_ANALYSIS_LABEL;
  return notices.length === 1 ? "1 aviso" : `${notices.length} avisos`;
}

/** La etiqueta de la ranura sin avisos, con el documento listo. */
export const ANALYSIS_COMPLETE_LABEL = "Análisis completo";
