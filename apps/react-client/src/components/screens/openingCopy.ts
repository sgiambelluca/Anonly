/**
 * `openingCopy.ts` — cómo se llama «Abriendo» según el formato (ADR-247 §2,
 * `Components.md` §13c.2, `UX_Guidelines.md` §11c.2).
 *
 * Convertir un Office o armar las páginas de una imagen es parte de
 * «Abriendo»: el paso cambia su descripción, la barra su texto, y abajo va
 * una nota. No se suma un paso.
 *
 * **De dónde sale el formato.** El \`sourceFormat\` llega con
 * \`DOCUMENT_PARSED\`, que se emite después de convertir: durante la
 * conversión el cliente todavía no lo tiene. Mientras tanto se deduce de la
 * extensión del archivo elegido, como el texto de \`OFFICE_CONVERT_FAILED\`
 * (\`Components.md\` §13c.1). Cuando llega el \`sourceFormat\`, gana él. Una
 * extensión que no se reconoce se muestra como un PDF: «Carga el archivo».
 *
 * Módulo puro: los tests de \`apps/react-client\` corren en Node sin jsdom.
 */

import type { SourceFormat } from "@anonly/anonymization-core";

import { FORMAT_CHIPS } from "../load/formatChips.js";

export type OpeningKind = "pdf" | "word" | "excel" | "powerpoint" | "image";

export interface OpeningCopy {
  /** La descripción del paso «Abriendo». */
  readonly stepDescription: string;
  /** El texto de la barra mientras se abre. */
  readonly label: string;
  /** La nota debajo de la barra, o \`null\` con un PDF. */
  readonly hint: string | null;
  /** Un Office no avisa por página (ADR-240 §7); una imagen cuenta «página N de M». */
  readonly countsPages: boolean;
}

const COPY: Readonly<Record<OpeningKind, OpeningCopy>> = {
  pdf: {
    stepDescription: "Carga el archivo",
    label: "Abriendo el documento…",
    hint: null,
    countsPages: false,
  },
  word: {
    stepDescription: "Pasa el Word a páginas",
    label: "Convirtiendo el Word en páginas…",
    hint: "Un Word grande puede tardar unos segundos.",
    countsPages: false,
  },
  excel: {
    stepDescription: "Pasa las hojas a páginas",
    label: "Convirtiendo el Excel en páginas…",
    hint: "Cada hoja sale como la imprimiría Excel.",
    countsPages: false,
  },
  powerpoint: {
    stepDescription: "Pasa cada diapositiva a una página",
    label: "Convirtiendo el PowerPoint en páginas…",
    hint: "Un PowerPoint grande puede tardar unos segundos.",
    countsPages: false,
  },
  image: {
    stepDescription: "Arma una página por imagen",
    label: "Abriendo las imágenes…",
    hint: "Después se leen como un escaneo.",
    countsPages: true,
  },
};

const KIND_BY_FORMAT: Readonly<Record<SourceFormat, OpeningKind>> = {
  pdf: "pdf",
  docx: "word",
  xlsx: "excel",
  pptx: "powerpoint",
  png: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  bmp: "image",
  tiff: "image",
  avif: "image",
};

const KIND_BY_EXTENSION: Readonly<Record<string, OpeningKind>> = {
  pdf: "pdf",
  docx: "word",
  xlsx: "excel",
  pptx: "powerpoint",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  bmp: "image",
  tif: "image",
  tiff: "image",
  avif: "image",
};

/** El formato reconocido gana; sin él, la extensión del archivo; sin ninguno, PDF. */
export function openingKindFor(
  sourceFormat: SourceFormat | null,
  fileName: string | null,
): OpeningKind {
  if (sourceFormat !== null) return KIND_BY_FORMAT[sourceFormat];
  const dot = (fileName ?? "").lastIndexOf(".");
  if (dot < 0) return "pdf";
  const extension = (fileName ?? "").slice(dot + 1).toLowerCase();
  return KIND_BY_EXTENSION[extension] ?? "pdf";
}

export function openingCopyFor(kind: OpeningKind): OpeningCopy {
  return COPY[kind];
}

/** El nombre del formato que va en el encabezado («Word», «Imagen»). */
export const FORMAT_NAME: Readonly<Record<OpeningKind, string>> = {
  pdf: "PDF",
  word: "Word",
  excel: "Excel",
  powerpoint: "PowerPoint",
  image: "Imagen",
};

/** El color de la marca del formato: el de su chip en la zona de carga (ADR-247 §7). */
export function formatColorFor(kind: OpeningKind): string {
  const label = kind === "image" ? "Imágenes" : FORMAT_NAME[kind];
  return FORMAT_CHIPS.find((chip) => chip.label === label)?.color ?? "#dc2626";
}
