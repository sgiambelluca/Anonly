/** El texto que el PDF ya trae y lo que se le cambió (ADR-285). Lo escribe `core-adapter/pdfText.ts`. */

import { create } from "zustand";

import type { Box, LineEdits, PageText } from "../pdf-text/types.js";

export interface PdfTextPage extends PageText {
  /** Escribirla cambiaría algo que nadie tocó: su texto no se ofrece. */
  readonly damaged: boolean;
}
export interface DrawnText {
  /** La página con los cambios puestos. */
  readonly url: string;
  readonly boxes: Readonly<Record<string, Box>>;
  readonly substituted: readonly string[];
}

export interface PdfTextState {
  readonly fileId: string | null;
  /** Se está cambiando el texto del PDF, y no agregando cosas encima. */
  readonly on: boolean;
  readonly failed: boolean;
  readonly pages: ReadonlyMap<number, PdfTextPage>;
  readonly drawn: ReadonlyMap<number, DrawnText>;
  readonly edits: LineEdits;
  readonly selected: string | null;
  /** El renglón marcado, mientras se escribe. */
  readonly writing: boolean;
}

export const EMPTY_PDF_TEXT_STATE: PdfTextState = {
  fileId: null,
  on: false,
  failed: false,
  pages: new Map(),
  drawn: new Map(),
  edits: {},
  selected: null,
  writing: false,
};

export const usePdfTextStore = create<PdfTextState>(() => EMPTY_PDF_TEXT_STATE);
