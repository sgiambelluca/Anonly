/** Estado de la pantalla «Convertir archivos» (ADR-257). Lo escribe `core-adapter/fileTools.ts`. */

import type {
  ExcelSheetsMode,
  FileToolOutput,
  FileToolProgress,
  OfficePdfOptions,
  OpenedFile,
} from "@anonly/anonymization-core";
import { create } from "zustand";

import {
  DEFAULT_MERGED_NAME,
  DEFAULT_OFFICE_OPTIONS,
  type ConvertActionId,
} from "../components/convert/convertModel.js";
import type { DropZoneError } from "../components/screens/importFailure.js";

export interface ConvertFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** `null` mientras se abre, o si no se pudo abrir. */
  readonly opened: OpenedFile | null;
  /** Por qué no se pudo abrir o convertir. */
  readonly failure: string | null;
}

export interface ConvertState {
  /** La pantalla está a la vista. */
  readonly open: boolean;
  readonly files: readonly ConvertFile[];
  /** El archivo que se está abriendo. */
  readonly openingId: string | null;
  /** El único archivo elegido no se pudo abrir: el motivo va en la zona de carga. */
  readonly loadError: DropZoneError | null;
  readonly asking: { readonly fileId: string; readonly wrong: boolean } | null;
  readonly action: ConvertActionId | null;
  readonly office: OfficePdfOptions;
  readonly excelSheets: ExcelSheetsMode;
  readonly mergedName: string;
  readonly phase: "choose" | "running" | "done";
  /** Los que ya se procesaron en esta corrida, bien o mal. */
  readonly finished: readonly string[];
  /** Cuánto se leyó del escaneo que se está convirtiendo. */
  readonly reading: NonNullable<FileToolProgress["reading"]> | null;
  readonly outputs: readonly FileToolOutput[];
}

export const EMPTY_CONVERT_STATE: ConvertState = {
  open: false,
  files: [],
  openingId: null,
  loadError: null,
  asking: null,
  action: null,
  office: DEFAULT_OFFICE_OPTIONS,
  excelSheets: "per-table",
  mergedName: DEFAULT_MERGED_NAME,
  phase: "choose",
  finished: [],
  reading: null,
  outputs: [],
};

export const useConvertStore = create<ConvertState>(() => EMPTY_CONVERT_STATE);
