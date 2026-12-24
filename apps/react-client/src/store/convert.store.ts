/** Estado de la pantalla «Convertir archivos» (ADR-257). Lo escribe `core-adapter/fileTools.ts`. */

import type {
  ExcelSheetsMode,
  FileToolOutput,
  FileToolProgress,
  ImagePdfOptions,
  OfficePdfOptions,
  OpenedFile,
  PageCrop,
  PdfPageSize,
} from "@anonly/anonymization-core";
import { create } from "zustand";

import {
  DEFAULT_MERGED_NAME,
  DEFAULT_IMAGE_OPTIONS,
  DEFAULT_OFFICE_OPTIONS,
  type ConvertActionId,
} from "../components/convert/convertModel.js";
import {
  DEFAULT_PDF_OPTIONS,
  type GridPage,
  type PdfToolOptions,
  type SheetScale,
} from "../components/convert/pageTools.js";
import type { DropZoneError } from "../components/screens/importFailure.js";

export interface ConvertFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** `null` mientras se abre, o si no se pudo abrir. */
  readonly opened: OpenedFile | null;
  /** Por qué no se pudo abrir o convertir. */
  readonly failure: string | null;
  /** El original de un PDF dañado, mientras se pueda intentar repararlo. */
  readonly damaged: File | null;
}

export interface ConvertState {
  /** La pantalla está a la vista. */
  readonly open: boolean;
  readonly files: readonly ConvertFile[];
  /** El archivo que se está abriendo. */
  readonly openingId: string | null;
  /** El único archivo elegido no se pudo abrir: el motivo va en la zona de carga. */
  readonly loadError: DropZoneError | null;
  readonly asking: {
    readonly fileId: string;
    readonly name: string;
    readonly wrong: boolean;
  } | null;
  readonly action: ConvertActionId | null;
  readonly office: OfficePdfOptions;
  /** En qué hoja va una imagen que pasa a PDF. */
  readonly images: ImagePdfOptions;
  /** El formato nuevo de las imágenes de la lista. */
  readonly recodeTo: "png" | "jpeg" | "webp";
  readonly excelSheets: ExcelSheetsMode;
  readonly mergedName: string;
  readonly pdf: PdfToolOptions;
  /** La contraseña nueva. Se borra al terminar o al salir de la acción. */
  readonly newPassword: string;
  /** Las páginas del único PDF, como van a quedar. */
  readonly pages: readonly GridPage[];
  /** Cuánto mide cada página del único PDF, en puntos; `null` si no se leyó. */
  readonly pageSizes: {
    readonly fileId: string;
    readonly pages: readonly PdfPageSize[];
  } | null;
  /** El zoom de la grilla de páginas. */
  readonly sheetScale: SheetScale;
  /** Los PDF de los que se insertaron páginas: abiertos, pero fuera de la lista. */
  readonly guests: ReadonlyMap<string, string>;
  /** Lo que queda a la vista al recortar, o dónde corta «Por peso»; `null` mientras se calcula. */
  readonly crops: readonly PageCrop[] | null;
  readonly sizeCuts: readonly number[] | null;
  readonly phase: "choose" | "running" | "done";
  /** Los que ya se procesaron en esta corrida, bien o mal. */
  readonly finished: readonly string[];
  /** Cuánto se leyó del escaneo que se está convirtiendo. */
  readonly reading: NonNullable<FileToolProgress["reading"]> | null;
  /** Cuántas páginas salieron como imagen. */
  readonly drawn: NonNullable<FileToolProgress["pages"]> | null;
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
  images: DEFAULT_IMAGE_OPTIONS,
  recodeTo: "jpeg",
  excelSheets: "per-table",
  mergedName: DEFAULT_MERGED_NAME,
  pdf: DEFAULT_PDF_OPTIONS,
  newPassword: "",
  pages: [],
  pageSizes: null,
  sheetScale: 1,
  guests: new Map(),
  crops: null,
  sizeCuts: null,
  phase: "choose",
  finished: [],
  reading: null,
  drawn: null,
  outputs: [],
};

export const useConvertStore = create<ConvertState>(() => EMPTY_CONVERT_STATE);
