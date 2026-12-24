/** Las diferencias entre dos PDF (ADR-258 §4). Lo escribe `core-adapter/fileTools.ts`. */

import type { FileComparison } from "@anonly/anonymization-core";
import { create } from "zustand";

export interface CompareState {
  readonly result: FileComparison | null;
  readonly originalId: string;
  readonly modifiedId: string;
  /** Cuál de la lista se está mirando. */
  readonly selected: number;
}

export const EMPTY_COMPARE_STATE: CompareState = {
  result: null,
  originalId: "",
  modifiedId: "",
  selected: 0,
};

export const useCompareStore = create<CompareState>(() => EMPTY_COMPARE_STATE);
