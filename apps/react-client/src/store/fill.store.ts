/** Lo que se completa y se firma en un PDF (ADR-258 §8 y ADR-272 §1). Lo escribe `core-adapter/formFill.ts`. */

import type { PdfForm } from "@anonly/anonymization-core";
import { create } from "zustand";

import {
  DEFAULT_STAMP_STYLE,
  type FillStamp,
  type StampStyle,
  type StampTool,
} from "../components/convert/fillTools.js";
import type { PickedImage } from "../components/convert/pickedImage.js";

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
  readonly signature: PickedImage | null;
  /** La imagen que se pone con el próximo clic. */
  readonly picture: PickedImage | null;
  /** Lo que se está dibujando. */
  readonly draft: FillStamp | null;
  readonly style: StampStyle;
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
  picture: null,
  draft: null,
  style: DEFAULT_STAMP_STYLE,
};

export const useFillStore = create<FillState>(() => EMPTY_FILL_STATE);
