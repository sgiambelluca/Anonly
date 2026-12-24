/** Lo que se completa y se firma en un PDF (ADR-258 §8). Lo escribe `core-adapter/formFill.ts`. */

import type { PdfForm } from "@anonly/anonymization-core";
import { create } from "zustand";

import type { FillStamp, Signature, StampTool } from "../components/convert/fillTools.js";

export interface FillState {
  /** De qué archivo es todo lo que sigue. */
  readonly fileId: string | null;
  /** `null` mientras se lee. */
  readonly form: PdfForm | null;
  readonly failed: boolean;
  /** Solo los casilleros que el usuario tocó. */
  readonly values: Readonly<Record<string, readonly string[]>>;
  readonly stamps: readonly FillStamp[];
  readonly selected: string | null;
  /** Lo que se pone con el próximo clic en una página. */
  readonly tool: StampTool | null;
  /** Dura mientras la pantalla está abierta, y no va al disco. */
  readonly signature: Signature | null;
}

export const EMPTY_FILL_STATE: FillState = {
  fileId: null,
  form: null,
  failed: false,
  values: {},
  stamps: [],
  selected: null,
  tool: null,
  signature: null,
};

export const useFillStore = create<FillState>(() => EMPTY_FILL_STATE);
