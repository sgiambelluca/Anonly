export {
  PdfEngine,
  applyHiddenLayerOption,
  fuseOcrPage,
  fuseOcrRegion,
  decodePdfEngineOutput,
  decodeExportedText,
} from "./pdf.engine.js";
export type { PdfEngineConfig } from "@anonly/shared";
export type { PdfEngineInput, PdfEngineOutput } from "./pdf.types.js";
export {
  PdfPasswordRequiredError,
  PdfInvalidError,
  PdfCorruptedError,
  PdfTimeoutError,
} from "./pdf.errors.js";
