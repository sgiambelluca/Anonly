/**
 * `exportValidation.ts` — los valores fijos del export y la construcción de
 * `ExportOptions` (ADR-087 §5, `ui/UX_Guidelines.md` §8.2).
 *
 * **El formulario ya no tiene campos técnicos**, así que tampoco tiene qué
 * validar: `imageFormat`, `jpegQuality`, `dpi` y `title` son constantes de
 * este módulo. El **nombre de archivo sí sigue siendo del usuario** — ver
 * `ExportFormState.filename`. El criterio del recorte (ADR-087 §5): se
 * pregunta lo que **altera el documento**, no lo que ajusta su codificación.
 * Lo único que queda en el diálogo es el checkbox de la referencia de
 * marcadores, que **suma una página** (ADR-059 §6).
 *
 * Se conservan las constantes de rango de `core/Export_Engine.md` §9 aunque
 * ningún camino de la UI pueda violarlas ahora: son el contrato del motor, y
 * documentan que los valores fijos de abajo caen adentro.
 */

import { exportExtension } from "@anonly/anonymization-core";
import type { ExportOptions, ExportOutput } from "@anonly/anonymization-core";

export const MIN_EXPORT_DPI = 1;
export const MAX_EXPORT_DPI = 600;
export const MIN_JPEG_QUALITY = 0.5;
export const MAX_JPEG_QUALITY = 1;

/**
 * Menor tamaño a fidelidad equivalente en documentos de texto
 * (`Export_Engine.md` §13 caso 6).
 */
export const EXPORT_IMAGE_FORMAT = "jpeg" as const;

/**
 * **`0.92` y no `1.00`**, y no es una concesión: a `1.00` el archivo crece
 * ×3–4 sobre q 0.85 (`Export_Engine.md` §12: ~100–300 KB/página a 0.85), lo
 * que lleva un expediente de 100 páginas de ~20 MB a ~80–120 MB **sin ninguna
 * diferencia visible en texto**. Y no compra fidelidad: el original ya se
 * perdió al rasterizar — el export es 100 % imagen (`Export_Engine.md` §11,
 * con test de CI). La palanca de fidelidad real es el DPI.
 */
export const EXPORT_JPEG_QUALITY = 0.92;

/** Default de `ExportConfig`. */
export const EXPORT_DPI = 150;

/** El nombre sin extensión cuando no hay archivo de origen del que sacarlo. */
export const DEFAULT_EXPORT_BASENAME = "anonimizado";

/** Las extensiones que el usuario puede haber escrito y que se sacan (ADR-247 §5). */
const EXPORT_EXTENSIONS: ReadonlyArray<string> = [".pdf", ".docx"];

/**
 * ADR-247 §5: el campo trae solo el nombre, por defecto
 * «<nombre del archivo>-anonimizado», sin la extensión del original.
 */
export function defaultExportBasename(documentName: string | null): string {
  const name = (documentName ?? "").trim();
  if (name === "") return DEFAULT_EXPORT_BASENAME;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem}-anonimizado`;
}

export interface ExportFormState {
  /**
   * ADR-247 §5: la salida elegida en el diálogo. Arranca en la del formato que
   * entró (`exportOutputCopy.initialExportOutput`) y no se recuerda.
   */
  readonly output: ExportOutput;
  /** El nombre por defecto, sin extensión (`defaultExportBasename`). */
  readonly defaultBasename?: string;
  /**
   * Nombre con el que se descarga. **Vuelve al formulario** tras la primera
   * versión de ADR-087 §5, que lo había fijado junto con los campos técnicos.
   *
   * No era lo mismo que los otros cinco: el criterio del recorte es "se
   * pregunta lo que altera el documento", y el nombre de archivo **sí** es
   * decisión del usuario — no ajusta la codificación, identifica el resultado.
   * Y el argumento de que "el navegador ya deja renombrar al guardar" es
   * falso en la configuración por defecto de Chrome, que descarga directo sin
   * diálogo.
   */
  readonly filename: string;
  readonly includeMarkerLegend: boolean;
  /**
   * ADR-190 §4: páginas a tapar enteras porque tienen contenido que el OCR no
   * pudo leer y el usuario no marcó nada a mano — "Tapar la página entera" de la
   * confirmación de `ExportDialog`. Ausente/vacío dejan el export sin cambios
   * (`ExportOptions.coveredPages` es opcional, `Contracts.md`).
   */
  readonly coveredPages?: ReadonlyArray<number>;
}

/**
 * Un nombre vacío cae al default en vez de rechazarse: el campo arranca
 * poblado, así que vaciarlo es "no me importa el nombre", no un error que
 * merezca frenar el export con un mensaje.
 *
 * ADR-247 §5: la extensión la pone la salida (`exportExtension`). Si el
 * usuario escribió una (.pdf o .docx), se saca antes, para que «informe.pdf»
 * con el Word limpio no salga «informe.pdf.docx».
 */
export function normalizeExportFilename(
  filename: string,
  output: ExportOutput,
  defaultBasename: string = DEFAULT_EXPORT_BASENAME,
): string {
  let base = filename.trim();
  const lower = base.toLowerCase();
  const typed = EXPORT_EXTENSIONS.find((extension) => lower.endsWith(extension));
  if (typed !== undefined) base = base.slice(0, base.length - typed.length).trimEnd();
  if (base === "") base = defaultBasename;
  return `${base}${exportExtension(output)}`;
}

export function buildExportOptions(form: ExportFormState): ExportOptions {
  return {
    imageFormat: EXPORT_IMAGE_FORMAT,
    jpegQuality: EXPORT_JPEG_QUALITY,
    dpi: EXPORT_DPI,
    // Nunca `true`: el export no arrastra metadata del original
    // (`Export_Engine.md` §9). Por eso el campo "Título" del formulario
    // anterior tampoco se echa de menos — lo que protegía ya estaba protegido.
    includeOriginalMetadata: false,
    filename: normalizeExportFilename(form.filename, form.output, form.defaultBasename),
    includeMarkerLegend: form.includeMarkerLegend,
    output: form.output,
    // ADR-247 §5 (enmienda de ADR-246 §2): PDF/A con las dos salidas PDF y
    // nunca con el Word limpio. No se ve ni se elige.
    pdfA: form.output !== "docx",
    // `exactOptionalPropertyTypes`: no se puede pasar `coveredPages` en
    // `undefined` explícito a un campo opcional — se omite del todo cuando no
    // hay páginas a tapar, que es exactamente "deja el export sin cambios"
    // (ADR-190 §4).
    ...(form.coveredPages !== undefined && form.coveredPages.length > 0
      ? { coveredPages: form.coveredPages }
      : {}),
  };
}
