/**
 * Decoders del resultado que cruzó un Worker (ADR-055, `Code_Standards.md` §7):
 * el `COMPLETED.result` es `unknown` a nivel de transporte, así que quien
 * conoce el contrato escribe el guard y lo invoca el consumidor real, que acá
 * es el façade. Nunca devuelve un default en silencio: ante una forma que no
 * reconoce, lanza `InvalidInputError`.
 */

import {
  InvalidInputError,
  type ComparisonSide,
  type EncodedPageImage,
  type FileDifference,
  type PdfForm,
  type PdfFormField,
} from "@anonly/shared";

import type {
  AlignDocxOutput,
  ConvertOfficeOutput,
  ConvertOutput,
  DecryptOfficeOutput,
  EditPdfOutput,
  ExtractImagesOutput,
  InspectPdfOutput,
  LayoutToFileOutput,
  PdfaCheckOutput,
  RecodedImage,
  RepairPdfOutput,
  SplitPointsOutput,
} from "./convert.types.js";

export function isArrayBuffer(value: unknown): value is ArrayBuffer {
  // `instanceof` falla entre realms (un resultado que cruzó un Worker).
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

export function decodeConvertOutput(value: unknown): ConvertOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de convert-image no es un objeto.");
  }
  const candidate = value as { readonly pdf?: unknown; readonly pageCount?: unknown };
  if (!isArrayBuffer(candidate.pdf) || candidate.pdf.byteLength === 0) {
    throw new InvalidInputError("El resultado de convert-image no trae un `pdf` válido.");
  }
  if (
    typeof candidate.pageCount !== "number" ||
    !Number.isInteger(candidate.pageCount) ||
    candidate.pageCount < 1
  ) {
    throw new InvalidInputError("El resultado de convert-image no trae un `pageCount` válido.");
  }
  return { pdf: candidate.pdf, pageCount: candidate.pageCount };
}

/** El resultado de `decrypt-office`: el paquete OOXML en claro (ADR-242 §1). */
export function decodeDecryptOfficeOutput(value: unknown): DecryptOfficeOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de decrypt-office no es un objeto.");
  }
  const candidate = value as { readonly package?: unknown };
  if (!isArrayBuffer(candidate.package) || candidate.package.byteLength === 0) {
    throw new InvalidInputError("El resultado de decrypt-office no trae un `package` válido.");
  }
  return { package: candidate.package };
}

/**
 * El resultado de `convert-office`: el mismo `ConvertOutput` de ADR-239
 * (ADR-240 §2). ADR-243 le suma los campos del Word limpio.
 */
export function decodeConvertOfficeOutput(value: unknown): ConvertOfficeOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de convert-office no es un objeto.");
  }
  const candidate = value as {
    readonly pdf?: unknown;
    readonly pageCount?: unknown;
    readonly cleanPackage?: unknown;
    readonly docxTextLength?: unknown;
    readonly docxFigureText?: unknown;
  };
  if (!isArrayBuffer(candidate.pdf) || candidate.pdf.byteLength === 0) {
    throw new InvalidInputError("El resultado de convert-office no trae un `pdf` válido.");
  }
  if (
    typeof candidate.pageCount !== "number" ||
    !Number.isInteger(candidate.pageCount) ||
    candidate.pageCount < 1
  ) {
    throw new InvalidInputError("El resultado de convert-office no trae un `pageCount` válido.");
  }
  const output: ConvertOfficeOutput = { pdf: candidate.pdf, pageCount: candidate.pageCount };
  // ADR-243: los campos de un Word van juntos o ninguno.
  if (candidate.cleanPackage === undefined) return output;
  if (
    !isArrayBuffer(candidate.cleanPackage) ||
    candidate.cleanPackage.byteLength === 0 ||
    typeof candidate.docxTextLength !== "number" ||
    !Number.isInteger(candidate.docxTextLength) ||
    candidate.docxTextLength < 0 ||
    typeof candidate.docxFigureText !== "boolean"
  ) {
    throw new InvalidInputError(
      "El resultado de convert-office no trae los campos de un Word válidos.",
    );
  }
  return {
    ...output,
    cleanPackage: candidate.cleanPackage,
    docxTextLength: candidate.docxTextLength,
    docxFigureText: candidate.docxFigureText,
  };
}

/** El resultado de `align-docx` (ADR-243 §7 y §9). */
export function decodeAlignDocxOutput(value: unknown): AlignDocxOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de align-docx no es un objeto.");
  }
  const candidate = value as {
    readonly alignment?: unknown;
    readonly extraPageCount?: unknown;
    readonly extraPdf?: unknown;
    readonly mergedPdf?: unknown;
  };
  if (!isArrayBuffer(candidate.alignment) || candidate.alignment.byteLength === 0) {
    throw new InvalidInputError("El resultado de align-docx no trae una `alignment` válida.");
  }
  if (
    typeof candidate.extraPageCount !== "number" ||
    !Number.isInteger(candidate.extraPageCount) ||
    candidate.extraPageCount < 0
  ) {
    throw new InvalidInputError("El resultado de align-docx no trae un `extraPageCount` válido.");
  }
  if (candidate.extraPageCount === 0) {
    return { alignment: candidate.alignment, extraPageCount: 0 };
  }
  if (
    !isArrayBuffer(candidate.extraPdf) ||
    candidate.extraPdf.byteLength === 0 ||
    !isArrayBuffer(candidate.mergedPdf) ||
    candidate.mergedPdf.byteLength === 0
  ) {
    throw new InvalidInputError("El resultado de align-docx no trae los PDF de las páginas extra.");
  }
  return {
    alignment: candidate.alignment,
    extraPageCount: candidate.extraPageCount,
    extraPdf: candidate.extraPdf,
    mergedPdf: candidate.mergedPdf,
  };
}

/** El resultado de `pdf-tool` con `tool: "inspect"` (ADR-257). */
export function decodeInspectPdfOutput(value: unknown): InspectPdfOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de pdf-tool (inspect) no es un objeto.");
  }
  const candidate = value as {
    readonly pageCount?: unknown;
    readonly signed?: unknown;
    readonly encrypted?: unknown;
    readonly textlessPages?: unknown;
    readonly hiddenTextPages?: unknown;
  };
  const isCount = (n: unknown): n is number =>
    typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (
    typeof candidate.pageCount !== "number" ||
    !Number.isInteger(candidate.pageCount) ||
    candidate.pageCount < 0 ||
    typeof candidate.signed !== "boolean" ||
    typeof candidate.encrypted !== "boolean" ||
    !isCount(candidate.textlessPages) ||
    !isCount(candidate.hiddenTextPages)
  ) {
    throw new InvalidInputError("El resultado de pdf-tool (inspect) no tiene la forma esperada.");
  }
  return {
    pageCount: candidate.pageCount,
    signed: candidate.signed,
    encrypted: candidate.encrypted,
    textlessPages: candidate.textlessPages,
    hiddenTextPages: candidate.hiddenTextPages,
  };
}

/** El resultado de `layout-to-file` (`Convert_Engine.md` §6.10). */
function isPageList(value: unknown): value is ReadonlyArray<number> {
  return Array.isArray(value) && value.every((page) => Number.isInteger(page) && page >= 0);
}

export function decodeLayoutToFileOutput(value: unknown): LayoutToFileOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de layout-to-file no es un objeto.");
  }
  const candidate = value as {
    readonly bytes?: unknown;
    readonly imagePages?: unknown;
    readonly unreadPages?: unknown;
  };
  const { bytes, imagePages, unreadPages } = candidate;
  if (!isArrayBuffer(bytes) || bytes.byteLength === 0) {
    throw new InvalidInputError("El resultado de layout-to-file no trae `bytes` válidos.");
  }
  if (!isPageList(imagePages) || !isPageList(unreadPages)) {
    throw new InvalidInputError("El resultado de layout-to-file no trae páginas válidas.");
  }
  return { bytes, imagePages, unreadPages };
}

const DIFFERENCE_KINDS: ReadonlySet<unknown> = new Set(["added", "removed", "changed"]);

function isSide(value: unknown): value is ComparisonSide {
  const side = (value ?? {}) as { readonly text?: unknown; readonly boxes?: unknown };
  return (
    typeof side.text === "string" &&
    Array.isArray(side.boxes) &&
    side.boxes.length > 0 &&
    side.boxes.every((box: unknown) => {
      const { pageIndex, bbox } = (box ?? {}) as { pageIndex?: unknown; bbox?: unknown };
      const sides = (bbox ?? {}) as Readonly<Record<string, unknown>>;
      return (
        Number.isInteger(pageIndex) &&
        ["x", "y", "width", "height"].every((key) => Number.isFinite(sides[key]))
      );
    })
  );
}

/** El resultado de `compare-files` (`Convert_Engine.md` §6.19). */
export function decodeCompareFilesOutput(value: unknown): ReadonlyArray<FileDifference> {
  if (!Array.isArray(value)) {
    throw new InvalidInputError("El resultado de compare-files no es una lista.");
  }
  const differences = value.map((item: unknown) => {
    const { kind, what, original, modified } = (item ?? {}) as Readonly<Record<string, unknown>>;
    // En added falta el original; en removed, el modificado.
    if (
      !DIFFERENCE_KINDS.has(kind) ||
      (what !== "text" && what !== "image") ||
      (kind === "added" ? original !== undefined : !isSide(original)) ||
      (kind === "removed" ? modified !== undefined : !isSide(modified))
    ) {
      throw new InvalidInputError("El resultado de compare-files trae una diferencia no válida.");
    }
    return item as FileDifference;
  });
  return differences;
}

/** El resultado de `pdf-tool` con `editPdf` (`Convert_Engine.md` §6.11). */
export function decodeEditPdfOutput(value: unknown): EditPdfOutput {
  const parts = (value as { readonly parts?: unknown } | null | undefined)?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new InvalidInputError("El resultado de pdf-tool (edit) no trae `parts`.");
  }
  return {
    parts: parts.map((part: unknown) => {
      const candidate = (part ?? {}) as {
        readonly pdf?: unknown;
        readonly overLimit?: unknown;
        readonly unchanged?: unknown;
      };
      if (
        !isArrayBuffer(candidate.pdf) ||
        candidate.pdf.byteLength === 0 ||
        (candidate.overLimit !== undefined && candidate.overLimit !== true) ||
        (candidate.unchanged !== undefined && candidate.unchanged !== true)
      ) {
        throw new InvalidInputError("El resultado de pdf-tool (edit) trae una parte no válida.");
      }
      return {
        pdf: candidate.pdf,
        ...(candidate.overLimit === true ? { overLimit: true as const } : {}),
        ...(candidate.unchanged === true ? { unchanged: true as const } : {}),
      };
    }),
  };
}

/** El resultado de `pdf-tool` con `repair`. */
export function decodeRepairPdfOutput(value: unknown): RepairPdfOutput {
  const candidate = (value ?? {}) as { readonly pdf?: unknown; readonly pages?: unknown };
  const { pdf, pages } = candidate;
  if (
    !isArrayBuffer(pdf) ||
    pdf.byteLength === 0 ||
    typeof pages !== "number" ||
    !Number.isInteger(pages) ||
    pages < 1
  ) {
    throw new InvalidInputError("El resultado de pdf-tool (repair) no es válido.");
  }
  return { pdf, pages };
}

/** El resultado de `pdf-tool` con `pdfa-check`. */
export function decodePdfaCheckOutput(value: unknown): PdfaCheckOutput {
  const imagePages = (value as { readonly imagePages?: unknown } | null | undefined)?.imagePages;
  if (
    !Array.isArray(imagePages) ||
    !imagePages.every(
      (page: unknown) => typeof page === "number" && Number.isInteger(page) && page >= 0,
    )
  ) {
    throw new InvalidInputError("El resultado de pdf-tool (pdfa-check) no es válido.");
  }
  return { imagePages: imagePages as ReadonlyArray<number> };
}

/** El resultado de `pdf-tool` con `splitPoints`. */
export function decodeSplitPointsOutput(value: unknown): SplitPointsOutput {
  const cuts = (value as { readonly cuts?: unknown } | null | undefined)?.cuts;
  if (
    !Array.isArray(cuts) ||
    !cuts.every((cut: unknown) => typeof cut === "number" && Number.isInteger(cut) && cut > 0)
  ) {
    throw new InvalidInputError("El resultado de pdf-tool (split-points) no trae `cuts` válidos.");
  }
  return { cuts: cuts as ReadonlyArray<number> };
}

/** El resultado de `recode-image`. */
export function decodeRecodeImageOutput(value: unknown): EncodedPageImage {
  const { format, ...image } = decodeImage(value);
  if (format === "webp") {
    throw new InvalidInputError("El resultado de recode-image no es una imagen válida.");
  }
  return { ...image, format };
}

function decodeImage(value: unknown): RecodedImage {
  const candidate = (value ?? {}) as {
    readonly bytes?: unknown;
    readonly format?: unknown;
    readonly widthPx?: unknown;
    readonly heightPx?: unknown;
  };
  const { bytes, format, widthPx, heightPx } = candidate;
  if (
    !isArrayBuffer(bytes) ||
    bytes.byteLength === 0 ||
    (format !== "png" && format !== "jpeg" && format !== "webp") ||
    typeof widthPx !== "number" ||
    !(widthPx > 0) ||
    typeof heightPx !== "number" ||
    !(heightPx > 0)
  ) {
    throw new InvalidInputError("El resultado de recode-image no es una imagen válida.");
  }
  return { bytes, format, widthPx, heightPx };
}

/** El resultado de `recode-image` con una imagen de la lista: una por página. */
export function decodeRecodeFileOutput(value: unknown): ReadonlyArray<RecodedImage> {
  if (!Array.isArray(value) || value.length === 0) {
    throw new InvalidInputError("El resultado de recode-image no trae imágenes.");
  }
  return value.map(decodeImage);
}

export function decodeExtractImagesOutput(value: unknown): ExtractImagesOutput {
  const candidate = value as { readonly images?: unknown; readonly complete?: unknown } | null;
  const images = candidate?.images;
  if (!Array.isArray(images) || typeof candidate?.complete !== "boolean") {
    throw new InvalidInputError("El resultado de pdf-tool (extract) no tiene la forma esperada.");
  }
  return {
    images: (images as ReadonlyArray<unknown>).map(decodeRecodeImageOutput),
    complete: candidate.complete,
  };
}

const FIELD_KINDS: ReadonlySet<unknown> = new Set<PdfFormField["kind"]>([
  "text",
  "checkbox",
  "radio",
  "dropdown",
  "list",
]);

const isTextList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isPositive = (value: unknown): boolean => typeof value === "number" && value >= 0;

function isWidgetShape(value: unknown): boolean {
  const widget = (value ?? {}) as Readonly<Record<string, unknown>>;
  const box = (widget["bbox"] ?? {}) as Readonly<Record<string, unknown>>;
  return (
    isPositive(widget["pageIndex"]) &&
    ["x", "y", "width", "height"].every((side) => Number.isFinite(box[side])) &&
    (widget["option"] === undefined || typeof widget["option"] === "string")
  );
}

function isFieldShape(value: unknown): boolean {
  const field = (value ?? {}) as Readonly<Record<string, unknown>>;
  return (
    typeof field["name"] === "string" &&
    FIELD_KINDS.has(field["kind"]) &&
    Array.isArray(field["widgets"]) &&
    field["widgets"].every(isWidgetShape) &&
    isTextList(field["values"]) &&
    (field["options"] === undefined || isTextList(field["options"])) &&
    (field["maxLength"] === undefined || isPositive(field["maxLength"])) &&
    ["multiline", "multiple", "readOnly"].every(
      (flag) => field[flag] === undefined || field[flag] === true,
    )
  );
}

/** El resultado de `pdf-tool` con `fields`. */
export function decodeFormFieldsOutput(value: unknown): PdfForm {
  const candidate = (value ?? {}) as { readonly pages?: unknown; readonly fields?: unknown };
  const { pages, fields } = candidate;
  if (
    !Array.isArray(pages) ||
    !pages.every((page: unknown) => {
      const size = (page ?? {}) as { readonly width?: unknown; readonly height?: unknown };
      return isPositive(size.width) && isPositive(size.height);
    }) ||
    !Array.isArray(fields) ||
    !fields.every(isFieldShape)
  ) {
    throw new InvalidInputError("El resultado de pdf-tool (fields) no tiene la forma esperada.");
  }
  return value as PdfForm;
}
