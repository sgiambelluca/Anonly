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
 * Un Word llega ya limpio (ADR-243 §1): sin cambios registrados ni comentarios.
 * Su preproceso es solo un control (`Convert_Engine.md` §6.6, paso 3). Excel y
 * PowerPoint siguen vaciando sus comentarios por la API (ADR-240 §5), para que
 * el PDF no muestre notas.
 *
 * Con `faithful` (la pantalla «Convertir archivos», §6.8) no se preprocesa nada:
 * solo se muestran u ocultan los cambios registrados de un Word y se exporta con
 * las opciones del usuario.
 */

import type { OfficePdfOptions } from "@anonly/shared";

import {
  OfficeHostFailure,
  type OfficeDocumentKind,
  type OfficeExportAs,
  type OfficeHostPhase,
} from "./office-host/protocol.js";

/** Los filtros de PDF de cada aplicación (ADR-240 §3, paso 3). */
export const PDF_EXPORT_FILTER: Readonly<Record<OfficeDocumentKind, string>> = {
  writer: "writer_pdf_Export",
  calc: "calc_pdf_Export",
  impress: "impress_pdf_Export",
};

/** Los filtros del formato actual de cada aplicación (§6.20). */
export const OOXML_EXPORT_FILTER: Readonly<Record<OfficeDocumentKind, string>> = {
  writer: "MS Word 2007 XML",
  calc: "Calc MS Excel 2007 XML",
  impress: "Impress MS PowerPoint 2007 XML",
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

/**
 * Los `FilterData` del camino fiel (§6.8, paso 3): sin etiquetas, y la opción de
 * cada aplicación. `ExportNotesInMargin` no sirve: el LibreOffice de WebAssembly
 * falla al dibujar la columna de comentarios.
 */
export function faithfulFilterData(
  kind: OfficeDocumentKind,
  options: OfficePdfOptions,
): Readonly<Record<string, boolean>> {
  const base = { UseTaggedPDF: false, ExportNotes: false };
  if (kind === "writer") return { ...base, ExportNotes: options.wordComments };
  if (kind === "calc") return { ...base, SinglePageSheets: options.excelFit === "sheet" };
  return { ...base, ExportNotesPages: options.powerPointNotes };
}

/** Un documento abierto oculto. Cada método es una llamada a la API de LibreOffice. */
export interface OfficeDocumentApi {
  /** `RecordChanges` en `false` y `RedlineProtectionKey` vacío (ADR-240 §5, paso 1). Solo Writer. */
  disableChangeTracking(): void;
  /** `getRedlines().hasElements()`: no enumera, enumerar cuesta ~2 ms por cambio. Solo Writer. */
  hasTrackedChanges(): boolean;
  /** Muestra u oculta los cambios registrados sin aceptarlos ni borrarlos (§6.8). Solo Writer. */
  showTrackedChanges(show: boolean): void;
  /** Cada estilo de página entra a lo ancho y sigue en las páginas que haga falta (§6.8). Solo Calc. */
  fitSheetsToWidth(): void;
  /** Las hojas de Calc. */
  sheets(): ReadonlyArray<SheetApi>;
  /** Las diapositivas de Impress. */
  slides(): ReadonlyArray<SlideApi>;
  exportPdf(path: string, filterName: string, filterData: Readonly<Record<string, boolean>>): void;
  /** `storeToURL` con un filtro que no es de PDF (§6.20). */
  saveAs(path: string, filterName: string): void;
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
export interface LoadOptions {
  readonly untrusted: true;
}

export interface LibreOfficeApi {
  /**
   * `loadComponentFromURL` con `Hidden`; `null` si LibreOffice no abre el archivo.
   * Con `untrusted`, además no ejecuta macros ni actualiza vínculos externos.
   */
  loadHidden(path: string, options?: LoadOptions): OfficeDocumentApi | null;
}

export interface ConversionPaths {
  readonly input: string;
  readonly output: string;
}

export interface ConversionOptions {
  readonly kind: OfficeDocumentKind;
  /** Avisa la fase en curso: si el WebAssembly se cae, el motor sabe en cuál estaba. */
  readonly onPhase?: (phase: OfficeHostPhase) => void;
  /** Presente: el camino fiel de §6.8. */
  readonly faithful?: OfficePdfOptions;
  /** `"ooxml"`: el formato actual, sin preproceso (§6.20). Ausente es `"pdf"`. */
  readonly exportAs?: OfficeExportAs;
}

function describe(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return raw.slice(0, 240);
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

function preprocess(doc: OfficeDocumentApi, kind: OfficeDocumentKind): void {
  if (kind === "writer") {
    // Control (ADR-243 §1): el paquete limpio no tiene cambios. Si todavía hay,
    // la limpieza falló, y la conversión falla cerrada.
    doc.disableChangeTracking();
    if (doc.hasTrackedChanges()) {
      throw new OfficeHostFailure("preprocess", "el paquete limpio todavía tiene cambios");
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
export function convertWithLibreOffice(
  api: LibreOfficeApi,
  paths: ConversionPaths,
  options: ConversionOptions,
): Promise<void> {
  // Una falla (que es síncrona) llega como un rechazo, como cuando la conversión esperaba los cambios.
  return new Promise<void>((resolve) => {
    convertNow(api, paths, options);
    resolve();
  });
}

function convertNow(api: LibreOfficeApi, paths: ConversionPaths, options: ConversionOptions): void {
  const { kind, faithful } = options;
  const toOoxml = options.exportAs === "ooxml";
  let doc: OfficeDocumentApi | null = null;
  try {
    options.onPhase?.("load");
    try {
      doc =
        faithful === undefined && !toOoxml
          ? api.loadHidden(paths.input)
          : api.loadHidden(paths.input, { untrusted: true });
    } catch (err: unknown) {
      throw new OfficeHostFailure("load", describe(err));
    }
    if (doc === null) {
      throw new OfficeHostFailure("load", "LibreOffice no abrió el archivo");
    }

    options.onPhase?.("preprocess");
    try {
      if (toOoxml) {
        // El archivo pasa entero: no se saca ni se muestra nada.
      } else if (faithful === undefined) preprocess(doc, kind);
      else if (kind === "writer") doc.showTrackedChanges(faithful.wordTrackedChanges);
      else if (kind === "calc" && faithful.excelFit === "width") doc.fitSheetsToWidth();
    } catch (err: unknown) {
      if (err instanceof OfficeHostFailure) throw err;
      throw new OfficeHostFailure("preprocess", describe(err));
    }

    options.onPhase?.("export");
    try {
      if (toOoxml) doc.saveAs(paths.output, OOXML_EXPORT_FILTER[kind]);
      else {
        doc.exportPdf(
          paths.output,
          PDF_EXPORT_FILTER[kind],
          faithful === undefined ? PDF_FILTER_DATA : faithfulFilterData(kind, faithful),
        );
      }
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
