/** Las palabras dudosas de los escaneos convertidos (ADR-273). Lo escribe `core-adapter/wordReview.ts`. */

import type { ScannedPage } from "@anonly/anonymization-core";
import { create } from "zustand";

import type { HiddenPages, ReviewItem } from "../components/convert/reviewModel.js";

export interface ReviewState {
  /** Todas, en el orden de la lista de archivos y de sus páginas. */
  readonly items: readonly ReviewItem[];
  /** Lo que se leyó de cada archivo. */
  readonly pages: ReadonlyMap<string, readonly ScannedPage[]>;
  readonly hidden: HiddenPages;
  /** Se está revisando. */
  readonly open: boolean;
  /** La palabra que se mira, y en cuál de sus lugares. */
  readonly current: string | null;
  readonly place: number;
  /** Se abrió sin que faltara ninguna: se recorren todas. */
  readonly again: boolean;
  /** Hay un paso, aplicado o salteado, al que volver. */
  readonly canGoBack: boolean;
}

export const EMPTY_REVIEW_STATE: ReviewState = {
  items: [],
  pages: new Map(),
  hidden: new Set(),
  open: false,
  current: null,
  place: 0,
  again: false,
  canGoBack: false,
};

export const useReviewStore = create<ReviewState>(() => EMPTY_REVIEW_STATE);
