/**
 * La conversión de un Office dentro de LibreOffice (ADR-240 §3 y §5;
 * `Convert_Engine.md` §6.6, pasos 2 a 4): abrir, preprocesar y exportar.
 *
 * Corre **adentro del hilo de LibreOffice** (`office-host/office-thread.ts`), pero
 * no toca UNO directo: habla con `LibreOfficeApi`, una frontera mínima que el
 * adaptador UNO implementa (`office-host/uno-adapter.ts`). Así la lógica
 * de las fases, los topes de vueltas y los `FilterData` se prueba en Node con un
 * doble, sin cargar el WebAssembly (§14).
 *
 * Lo que sale del documento hacia la página es lo que **se ve**: el preproceso
 * acepta los cambios y borra los comentarios para que el PDF no muestre texto
 * borrado ni notas (ADR-240 §5, §8.7 del plan).
 */

import {
  OfficeHostFailure,
  type OfficeDocumentKind,
  type OfficeHostPhase,
} from "./office-host/protocol.js";

/** Los filtros de PDF de cada aplicación (ADR-240 §3, paso 3). */
export const PDF_EXPORT_FILTER: Readonly<Record<OfficeDocumentKind, string>> = {
  writer: "writer_pdf_Export",
  calc: "calc_pdf_Export",
  impress: "impress_pdf_Export",
};

/**
 * Los `FilterData` del export (ADR-240 §3, paso 3): las etiquetas pierden texto
 * en algunas hojas y multiplican el tamaño; los comentarios y las notas no van
 * a la página.
 */
export const PDF_FILTER_DATA: Readonly<Record<string, boolean>> = {
  UseTaggedPDF: false,
  ExportNotes: false,
  ExportNotesPages: false,
  ExportNotesInMargin: false,
};

/** Cada vuelta del bucle de espera de los cambios; cede el bucle de eventos. */
const REDLINE_POLL_MS = 10;

/** Un documento abierto oculto. Cada método es una llamada a la API de LibreOffice. */
export interface OfficeDocumentApi {
  /** `RecordChanges` en `false` y `RedlineProtectionKey` vacío (ADR-240 §5, paso 1). Solo Writer. */
  disableChangeTracking(): void;
  /** `getRedlines().hasElements()`: no enumera, enumerar cuesta ~2 ms por cambio. Solo Writer. */
  hasTrackedChanges(): boolean;
  /** `.uno:AcceptAllTrackedChanges` por el despachador. Es asíncrono: la espera es del caller. Solo Writer. */
  acceptAllTrackedChanges(): void;
  /** Los campos de anotación de Writer, con sus respuestas. */
  writerCommentCount(): number;
  disposeWriterComment(index: number): void;
  /** Las hojas de Calc. */
  sheets(): ReadonlyArray<SheetApi>;
  /** Las diapositivas de Impress. */
  slides(): ReadonlyArray<SlideApi>;
  exportPdf(path: string, filterName: string, filterData: Readonly<Record<string, boolean>>): void;
  close(): void;
}

export interface SheetApi {
  /** Una hoja protegida con contraseña no deja borrar sus notas. */
  isProtected(): boolean;
  commentCount(): number;
  /** `removeByIndex`. */
  removeComment(index: number): void;
  /** Vacía el texto de la nota y la oculta. */
  blankAndHideComment(index: number): void;
  /** `PrintAnnotations` de la hoja. */
  setPrintAnnotations(print: boolean): void;
}

export interface SlideApi {
  commentCount(): number;
  /** `removeAnnotation`. */
  removeComment(index: number): void;
}

/**
 * La frontera con LibreOffice dentro de su hilo. El archivo ya está en el
 * sistema de archivos en memoria: escribirlo y leer el PDF es del host, que es
 * donde vive ese sistema de archivos (`office-host/uno-bridge.ts`).
 */
export interface LibreOfficeApi {
  /** `loadComponentFromURL` con `Hidden`; `null` si LibreOffice no abre el archivo. */
  loadHidden(path: string): OfficeDocumentApi | null;
}

export interface ConversionPaths {
  readonly input: string;
  readonly output: string;
}

export interface ConversionOptions {
  readonly kind: OfficeDocumentKind;
  readonly redlineWaitMs: number;
  /** Avisa la fase en curso: si el WebAssembly se cae, el motor sabe en cuál estaba. */
  readonly onPhase?: (phase: OfficeHostPhase) => void;
  readonly now?: () => number;
  readonly delay?: (ms: number) => Promise<void>;
}

function describe(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return raw.slice(0, 240);
}

/**
 * Todo bucle de borrado tiene un tope de vueltas (ADR-240 §5, paso 3): sin tope,
 * una hoja protegida lo cuelga. El tope es la cantidad inicial más una vuelta.
 */
async function acceptTrackedChanges(
  doc: OfficeDocumentApi,
  waitMs: number,
  now: () => number,
  delay: (ms: number) => Promise<void>,
): Promise<void> {
  if (!doc.hasTrackedChanges()) return;
  doc.acceptAllTrackedChanges();
  const startedAt = now();
  while (doc.hasTrackedChanges()) {
    if (now() - startedAt >= waitMs) {
      // Falla cerrado: nunca se exporta con cambios pendientes (ADR-240 §5).
      throw new OfficeHostFailure("preprocess", "quedan cambios sin aceptar al vencer el plazo");
    }
    await delay(REDLINE_POLL_MS);
  }
}

function removeWriterComments(doc: OfficeDocumentApi): void {
  const cap = doc.writerCommentCount() + 1;
  for (let turn = 0; turn < cap && doc.writerCommentCount() > 0; turn += 1) {
    doc.disposeWriterComment(0);
  }
}

function removeSheetComments(sheet: SheetApi): void {
  const initial = sheet.commentCount();
  if (!sheet.isProtected()) {
    for (let turn = 0; turn < initial + 1 && sheet.commentCount() > 0; turn += 1) {
      sheet.removeComment(0);
    }
  }
  // Una hoja protegida no borra nada, y un borrado que no avanzó tampoco: la
  // vía aparte vacía el texto, oculta la nota y la saca de la impresión.
  const remaining = sheet.commentCount();
  if (remaining > 0) {
    for (let index = 0; index < remaining; index += 1) sheet.blankAndHideComment(index);
    sheet.setPrintAnnotations(false);
  }
}

function removeSlideComments(slide: SlideApi): void {
  const cap = slide.commentCount() + 1;
  for (let turn = 0; turn < cap && slide.commentCount() > 0; turn += 1) {
    slide.removeComment(0);
  }
}

async function preprocess(
  doc: OfficeDocumentApi,
  kind: OfficeDocumentKind,
  options: ConversionOptions,
): Promise<void> {
  const now = options.now ?? Date.now;
  const delay =
    options.delay ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (kind === "writer") {
    // Antes de tocar nada: sin esto, borrar un comentario queda registrado como
    // un cambio, y un documento con el control protegido traba la instancia.
    doc.disableChangeTracking();
    await acceptTrackedChanges(doc, options.redlineWaitMs, now, delay);
    removeWriterComments(doc);
    // Control: nada de lo anterior puede haber dejado cambios pendientes.
    if (doc.hasTrackedChanges()) {
      throw new OfficeHostFailure("preprocess", "quedan cambios sin aceptar");
    }
  } else if (kind === "calc") {
    for (const sheet of doc.sheets()) removeSheetComments(sheet);
  } else {
    for (const slide of doc.slides()) removeSlideComments(slide);
  }
}

/**
 * Abre el paquete, lo preprocesa y exporta el PDF que dibuja LibreOffice a
 * `paths.output`, **sin limpiar**: lo que el PDF lleva por fuera de la página lo
 * quita el motor (`pdf-clean.ts`). Lanza `OfficeHostFailure` con la fase en que
 * falló.
 */
export async function convertWithLibreOffice(
  api: LibreOfficeApi,
  paths: ConversionPaths,
  options: ConversionOptions,
): Promise<void> {
  const { kind } = options;
  let doc: OfficeDocumentApi | null = null;
  try {
    options.onPhase?.("load");
    try {
      doc = api.loadHidden(paths.input);
    } catch (err: unknown) {
      throw new OfficeHostFailure("load", describe(err));
    }
    if (doc === null) {
      throw new OfficeHostFailure("load", "LibreOffice no abrió el archivo");
    }

    options.onPhase?.("preprocess");
    try {
      await preprocess(doc, kind, options);
    } catch (err: unknown) {
      if (err instanceof OfficeHostFailure) throw err;
      throw new OfficeHostFailure("preprocess", describe(err));
    }

    options.onPhase?.("export");
    try {
      doc.exportPdf(paths.output, PDF_EXPORT_FILTER[kind], PDF_FILTER_DATA);
    } catch (err: unknown) {
      throw new OfficeHostFailure("export", describe(err));
    }
  } finally {
    try {
      doc?.close();
    } catch {
      // cerrar un documento que ya falló no cambia el resultado
    }
  }
}
