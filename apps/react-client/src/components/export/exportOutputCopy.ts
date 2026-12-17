/**
 * `exportOutputCopy.ts` — las salidas del diálogo de exportar y lo que dice
 * según la elegida (ADR-247 §5, `Components.md` §13c.4).
 *
 * Todo lo que el diálogo decide sin tocar el DOM vive acá, para poder testearlo
 * en Node sin jsdom: qué salidas se ofrecen, cuál viene elegida, la línea de
 * cada una, la tarjeta de resumen, la ranura de 62 px, el aviso de los escaneos
 * leídos con el texto del escáner y el estado de error cuando el Word limpio
 * (o el PDF con texto) no sale.
 */

import {
  EngineErrorCode,
  defaultExportOutput,
  exportOutputsFor,
  type DocxUnavailableReason,
  type EntityGroup,
  type EntityTypeId,
  type ExportOutput,
  type SerializedEngineError,
  type SourceFormat,
} from "@anonly/anonymization-core";

export interface ExportOutputCopy {
  readonly extension: ".pdf" | ".docx";
  readonly name: string;
  readonly line: string;
}

export const EXPORT_OUTPUT_COPY: Readonly<Record<ExportOutput, ExportOutputCopy>> = {
  docx: {
    extension: ".docx",
    name: "Word limpio",
    line: "El mismo Word, con los datos reemplazados. Sin comentarios, cambios guardados ni datos del autor.",
  },
  "pdf-image": {
    extension: ".pdf",
    name: "PDF de imagen",
    line: "Cada página es una imagen. Lo que no se detectó se ve, pero no se puede copiar.",
  },
  "pdf-text": {
    extension: ".pdf",
    name: "PDF con texto",
    line: "La misma imagen, con el texto que se ve para buscar y copiar. También se copia lo que no se detectó.",
  },
};

export const OUTPUT_UNAVAILABLE_LINE = "No disponible para este documento.";

export interface ExportOutputChoice {
  readonly output: ExportOutput;
  readonly disabled: boolean;
  /** La línea de la lista: la de la salida o, deshabilitada, por qué. */
  readonly line: string;
}

/** Las salidas del documento; el Word limpio deshabilitado con `docxUnavailable`. */
export function exportOutputChoices(
  sourceFormat: SourceFormat,
  docxUnavailable: DocxUnavailableReason | undefined,
): ReadonlyArray<ExportOutputChoice> {
  return exportOutputsFor(sourceFormat).map((output) => {
    const disabled = output === "docx" && docxUnavailable !== undefined;
    return {
      output,
      disabled,
      line: disabled ? OUTPUT_UNAVAILABLE_LINE : EXPORT_OUTPUT_COPY[output].line,
    };
  });
}

/** La que viene elegida: la del formato que entró, o el PDF de imagen sin Word limpio. */
export function initialExportOutput(
  sourceFormat: SourceFormat,
  docxUnavailable: DocxUnavailableReason | undefined,
): ExportOutput {
  const output = defaultExportOutput(sourceFormat);
  return output === "docx" && docxUnavailable !== undefined ? "pdf-image" : output;
}

export const DOCX_UNAVAILABLE_TITLE = "El Word limpio no está disponible para este documento";

export const DOCX_UNAVAILABLE_TEXT: Readonly<Record<DocxUnavailableReason, string>> = {
  "too-large":
    "Es demasiado grande para rearmar el Word dentro del límite de memoria de Anonly. Podés exportarlo en PDF.",
  "align-failed":
    "No se pudo preparar el Word limpio al abrir el documento. Podés exportarlo en PDF.",
};

/** La descripción de la casilla de la referencia de marcadores. */
export function legendDescription(output: ExportOutput): string {
  return output === "docx"
    ? "Una tabla al final del Word que explica qué significa cada marcador. Solo los tipos: nunca los datos originales."
    : "Explica qué significa cada marcador. Solo los tipos: nunca los datos originales.";
}

export type ExportFootnote =
  | { readonly kind: "unseen"; readonly text: string; readonly pageIndex: number }
  | { readonly kind: "clean"; readonly text: string };

/** Lo que va en la ranura de 62 px debajo de la casilla. */
export function exportFootnote(
  output: ExportOutput,
  firstUnseenPageIndex: number | null,
): ExportFootnote {
  if (output === "docx" && firstUnseenPageIndex !== null) {
    return {
      kind: "unseen",
      text: `Antes de exportar, revisá la página ${firstUnseenPageIndex + 1}: junta texto del Word, como cuadros o formas, que no aparece en las demás páginas pero sí va en el Word limpio.`,
      pageIndex: firstUnseenPageIndex,
    };
  }
  return {
    kind: "clean",
    text:
      output === "docx"
        ? "El Word limpio sale sin comentarios, control de cambios, datos del autor, texto oculto, macros ni vínculos a otros archivos."
        : "El PDF sale sin los datos del archivo original: ni el autor, ni el programa, ni las fechas, ni los comentarios.",
  };
}

export interface SummaryTileCopy {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
  readonly note: string | null;
}

/** La segunda tarjeta del resumen: el formato con el Word limpio, las páginas con un PDF. */
export function outputSummaryTile(params: {
  readonly output: ExportOutput;
  readonly documentPages: number;
  readonly unseenPages: number;
  readonly includeMarkerLegend: boolean;
}): SummaryTileCopy {
  if (params.output === "docx") {
    return {
      label: "Formato",
      value: "Igual al original",
      detail: "con su diseño, estilos y tablas",
      note: null,
    };
  }
  const { documentPages, unseenPages, includeMarkerLegend } = params;
  return {
    label: "Páginas",
    value: String(includeMarkerLegend ? documentPages + 1 : documentPages),
    detail: includeMarkerLegend
      ? `${documentPages} del documento + 1 de referencia`
      : "en la copia anonimizada",
    note: unseenPages > 0 ? `+ ${unseenPages} de texto que no se ve, que no va en el PDF` : null,
  };
}

/** «Página 2», «Páginas 2 y 3», «Páginas 2, 3 y 5». */
export function pagesList(pageIndices: ReadonlyArray<number>): string {
  const numbers = pageIndices.map((index) => String(index + 1));
  if (numbers.length <= 1) return `Página ${numbers[0] ?? ""}`.trimEnd();
  return `Páginas ${numbers.slice(0, -1).join(", ")} y ${numbers[numbers.length - 1] ?? ""}`;
}

export interface ScannerTextExportNotice {
  readonly title: string;
  readonly text: string;
  readonly pages: string;
  readonly pageIndex: number;
}

const SCANNER_TEXT_REASON =
  "Son escaneos que ya traían texto, y se leyeron solo con ese texto, porque en Configuración está apagado leer también la imagen.";

/** El aviso de los escaneos leídos con el texto del escáner, arriba del formulario. */
export function scannerTextExportNotice(
  output: ExportOutput,
  pageIndices: ReadonlyArray<number>,
): ScannerTextExportNotice | null {
  const first = pageIndices[0];
  if (first === undefined) return null;
  const count = pageIndices.length;
  const pdfText = output === "pdf-text";
  const title = pdfText
    ? count === 1
      ? "1 página va a salir sin texto"
      : `${count} páginas van a salir sin texto`
    : count === 1
      ? "1 página se leyó con el texto del escáner"
      : `${count} páginas se leyeron con el texto del escáner`;
  const text = pdfText
    ? `${SCANNER_TEXT_REASON} En el PDF con texto salen solo como imagen.`
    : `${SCANNER_TEXT_REASON} Un dato que se ve en la imagen puede no estar detectado.`;
  return { title, text, pages: pagesList(pageIndices), pageIndex: first };
}

export interface UnlocatedRow {
  readonly type: EntityTypeId | null;
  readonly value: string | null;
  readonly pageIndex: number;
}

export type ExportOutputError =
  | {
      readonly kind: "unlocated";
      readonly title: string;
      readonly text: string;
      readonly rows: ReadonlyArray<UnlocatedRow>;
    }
  | { readonly kind: "verify"; readonly title: string; readonly text: string };

export const VERIFY_FAILED_TITLE = "El archivo no pasó el control final y no se guardó";
export const VERIFY_FAILED_TEXT =
  "Antes de guardar, Anonly vuelve a leer el archivo terminado y comprueba que no quede ningún dato que reemplazaste. Esta vez algo no dio bien, así que no guardó nada: es preferible a sacar un archivo con un dato a la vista. El PDF de imagen se arma de otra forma y se puede exportar. Si vuelve a pasar, avisanos desde «Reportar un problema», sin adjuntar el documento.";

interface ReplacementRef {
  readonly pageIndex: number;
  readonly bbox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

function isReplacementRef(value: unknown): value is ReplacementRef {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { pageIndex?: unknown; bbox?: unknown };
  if (typeof candidate.pageIndex !== "number") return false;
  const bbox = candidate.bbox as Record<string, unknown> | null | undefined;
  return (
    typeof bbox === "object" &&
    bbox !== null &&
    typeof bbox["x"] === "number" &&
    typeof bbox["y"] === "number" &&
    typeof bbox["width"] === "number" &&
    typeof bbox["height"] === "number"
  );
}

const BBOX_TOLERANCE = 0.5;

function sameBox(a: ReplacementRef["bbox"], b: ReplacementRef["bbox"]): boolean {
  return (
    Math.abs(a.x - b.x) <= BBOX_TOLERANCE &&
    Math.abs(a.y - b.y) <= BBOX_TOLERANCE &&
    Math.abs(a.width - b.width) <= BBOX_TOLERANCE &&
    Math.abs(a.height - b.height) <= BBOX_TOLERANCE
  );
}

/**
 * El estado de error del diálogo cuando la salida pedida no sale, o `null` si
 * el error es otro (ese sigue en `ExportProgress`).
 *
 * Con `EXPORT_DOCX_UNLOCATED`, el error trae solo la página y la caja de cada
 * reemplazo; el tipo y el valor los pone la UI con la aparición de esa caja
 * (ADR-247 §5). Nunca salen a un log.
 */
export function exportOutputError(
  error: SerializedEngineError | null,
  groups: ReadonlyArray<EntityGroup>,
): ExportOutputError | null {
  if (error === null) return null;
  if (
    error.code === EngineErrorCode.EXPORT_DOCX_VERIFY_FAILED ||
    error.code === EngineErrorCode.EXPORT_PDF_TEXT_VERIFY_FAILED
  ) {
    return { kind: "verify", title: VERIFY_FAILED_TITLE, text: VERIFY_FAILED_TEXT };
  }
  if (error.code !== EngineErrorCode.EXPORT_DOCX_UNLOCATED) return null;
  const raw = error.details["replacements"];
  const replacements = Array.isArray(raw) ? raw.filter(isReplacementRef) : [];
  const rows = replacements.map((replacement): UnlocatedRow => {
    for (const group of groups) {
      const member = group.members.find(
        (candidate) =>
          candidate.pageIndex === replacement.pageIndex &&
          sameBox(candidate.bbox, replacement.bbox),
      );
      if (member !== undefined) {
        return { type: group.type, value: member.value, pageIndex: replacement.pageIndex };
      }
    }
    return { type: null, value: null, pageIndex: replacement.pageIndex };
  });
  const count = rows.length;
  const subject = count === 1 ? "Este dato se ve" : `Estos ${count} datos se ven`;
  const object = count === 1 ? "no lo encontró" : "no los encontró";
  const replace = count === 1 ? "reemplazarlo" : "reemplazarlos";
  const cover = count === 1 ? "lo tapa" : "los tapa";
  return {
    kind: "unlocated",
    title: "No se pudo armar el Word limpio",
    text: `${subject} en las páginas, pero Anonly ${object} adentro del archivo de Word, así que no puede ${replace} ahí. Para no sacar un Word con un dato a la vista, no lo generó. El PDF sí ${cover}, porque se arma con las páginas que revisaste.`,
    rows,
  };
}
