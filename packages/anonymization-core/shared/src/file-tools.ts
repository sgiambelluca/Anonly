/**
 * El puerto de la pantalla «Convertir archivos» (ADR-257, `Contracts.md` §3.6).
 * No crea un `Document` ni emite eventos: cada llamada devuelve su resultado.
 */

import type { EngineError } from "./errors.js";
import type { BoundingBox, EncodedPageImage, SourceFormat, Word } from "./types.js";

export interface IFileTools {
  // Reconoce el formato por el contenido (ADR-238 §2), descifra un Office con
  // contraseña y lee los datos de un PDF. El buffer queda retenido hasta close.
  open(input: OpenFileInput): Promise<OpenedFile>;
  // PNG de una página, para la grilla. Solo con un PDF; si no, InvalidInputError.
  // El lado más largo mide maxSidePx píxeles.
  pageThumbnail(fileId: string, pageIndex: number, maxSidePx: number): Promise<EncodedPageImage>;
  // Lo que queda a la vista de cada página al recortar, para dibujarlo antes de
  // aplicarlo. run usa las mismas cajas. Solo con un PDF.
  cropBoxes(fileId: string, crop: PdfCrop): Promise<ReadonlyArray<PageCrop>>;
  // Dónde corta «Por peso», con la forma de PdfSplit.cuts. Solo con un PDF.
  splitPoints(fileId: string, maxBytes: number): Promise<ReadonlyArray<number>>;
  // Los casilleros de un PDF y el tamaño de sus páginas, para dibujarlos encima. Solo con un PDF.
  formFields(fileId: string): Promise<PdfForm>;
  // Lo que el OCR leyó de las hojas de un PDF desde que se abrió, sin las correcciones y en orden de
  // página. Vacío si todavía no se leyó ninguna: no lee por su cuenta. Solo con un PDF.
  scannedPages(fileId: string): Promise<ReadonlyArray<ScannedPage>>;
  // Reemplaza todas las correcciones del archivo; [] las quita. Valen para cada run y compare que
  // siga, hasta close. Con un índice que no existe, un texto vacío o una palabra repetida,
  // InvalidInputError, y quedan las anteriores. Solo con un PDF.
  correctScan(fileId: string, corrections: ReadonlyArray<ScanCorrection>): Promise<void>;
  // Las diferencias entre dos PDF abiertos. No genera un archivo. Cuenta como un
  // run: de a uno por vez, y se cancela igual.
  compare(input: CompareInput, options?: FileToolRunOptions): Promise<FileComparison>;
  // De a una por vez: con otra en curso, InvalidInputError. Cancelar rechaza
  // con CancelledError y deja los archivos abiertos.
  run(request: FileToolRequest, options?: FileToolRunOptions): Promise<FileToolResult>;
  // Suelta el buffer y las miniaturas. Idempotente.
  close(fileId: string): Promise<void>;
}

export interface OpenFileInput {
  readonly fileId: string; // UUID v4 del caller, distinto de todo documentId
  readonly name: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  readonly repair?: true; // rearma un PDF dañado al abrirlo (Convert_Engine.md §6.14)
}

// Los que solo entran a esta pantalla: el flujo de anonimizar los sigue rechazando.
export type LegacyOfficeFormat = "doc" | "xls" | "ppt" | "odt" | "ods" | "odp";

export interface OpenedFile {
  readonly fileId: string;
  readonly sourceFormat: SourceFormat | LegacyOfficeFormat;
  readonly pageCount?: number; // solo con un PDF
  readonly signed?: true; // solo con un PDF: tiene al menos una firma digital
  readonly encrypted?: true; // se abrió con contraseña
  // Solo con un PDF: páginas con una foto y sin ningún texto; con más de 0 se ofrece hacerlo buscable.
  readonly textlessPages?: number;
  // Solo con un PDF: páginas cuyo único texto es invisible, como el de un escaneo buscable.
  readonly hiddenTextPages?: number;
  // Se abrió con repair y hubo que rearmarlo: cuántas páginas se recuperaron.
  readonly repaired?: { readonly pages: number };
}

export type FileToolRequest =
  | {
      readonly kind: "to-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly office: OfficePdfOptions;
      readonly images: ImagePdfOptions;
    }
  // El PDF sale en el orden de fileIds.
  | {
      readonly kind: "merge-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly office: OfficePdfOptions;
      readonly images: ImagePdfOptions;
    }
  // ADR-257 §5 y §6, ADR-258 §1. Solo con PDF; si no, InvalidInputError.
  | {
      readonly kind: "pdf-to-word" | "pdf-to-powerpoint" | "pdf-to-markdown" | "pdf-to-text";
      readonly fileIds: ReadonlyArray<string>;
    }
  | {
      readonly kind: "pdf-to-excel";
      readonly fileIds: ReadonlyArray<string>;
      readonly sheets: ExcelSheetsMode;
    }
  // ADR-258 §9, paso 3. Solo con PDF. Con varios archivos, a cada uno lo mismo;
  // arrange-pages y split-pdf van con uno solo.
  // fileIds: el PDF que se ordena y, después, los que prestan páginas.
  | {
      readonly kind: "arrange-pages";
      readonly fileIds: ReadonlyArray<string>;
      readonly pages: ReadonlyArray<ArrangedPage>;
    }
  | {
      readonly kind: "split-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly split: PdfSplit;
    }
  | { readonly kind: "crop-pages"; readonly fileIds: ReadonlyArray<string>; readonly crop: PdfCrop }
  | {
      readonly kind: "number-pages";
      readonly fileIds: ReadonlyArray<string>;
      readonly numbering: PdfNumbering;
    }
  | {
      readonly kind: "watermark-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly watermark: PdfWatermark;
    }
  // restrict: se abre sin pedirla, pero no deja imprimir ni copiar.
  | {
      readonly kind: "protect-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly password: string;
      readonly restrict: boolean;
    }
  | { readonly kind: "unprotect-pdf"; readonly fileIds: ReadonlyArray<string> }
  | {
      readonly kind: "pdf-to-images";
      readonly fileIds: ReadonlyArray<string>;
      readonly format: "png" | "jpeg";
    }
  // ADR-258 §2. removeHiddenText saca también el texto invisible de un escaneo buscable.
  | {
      readonly kind: "clean-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly removeHiddenText: boolean;
    }
  | { readonly kind: "extract-images"; readonly fileIds: ReadonlyArray<string> }
  // Solo imágenes.
  | {
      readonly kind: "convert-images";
      readonly fileIds: ReadonlyArray<string>;
      readonly format: "png" | "jpeg" | "webp";
    }
  // ADR-258 §9, paso 4.
  | { readonly kind: "make-searchable"; readonly fileIds: ReadonlyArray<string> }
  | {
      readonly kind: "compress-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly level: PdfCompression;
    }
  | { readonly kind: "pdf-to-pdfa"; readonly fileIds: ReadonlyArray<string> }
  // Entrega lo que open rearmó.
  | { readonly kind: "repair-pdf"; readonly fileIds: ReadonlyArray<string> }
  // De un LegacyOfficeFormat al actual.
  | { readonly kind: "update-office"; readonly fileIds: ReadonlyArray<string> }
  // ADR-258 §8. Con un solo PDF. Lo agregado queda fijo en la página.
  | {
      readonly kind: "fill-pdf";
      readonly fileIds: ReadonlyArray<string>;
      readonly fields: ReadonlyArray<PdfFieldValue>;
      readonly stamps: ReadonlyArray<PdfStamp>;
    };

// En puntos, como se ve la página.
export interface PdfPageSize {
  readonly width: number;
  readonly height: number;
}

export interface PdfForm {
  readonly pages: ReadonlyArray<PdfPageSize>;
  readonly fields: ReadonlyArray<PdfFormField>;
}

// Un casillero que el PDF ya trae. Las cajas, como se ve la página.
export interface PdfFormField {
  readonly name: string; // el nombre completo del campo, único en el PDF
  readonly kind: "text" | "checkbox" | "radio" | "dropdown" | "list";
  readonly widgets: ReadonlyArray<{
    readonly pageIndex: number;
    readonly bbox: BoundingBox;
    readonly option?: string; // solo en radio
  }>;
  readonly values: ReadonlyArray<string>; // lo que tiene puesto; en checkbox, ["on"] o []
  readonly options?: ReadonlyArray<string>; // radio, dropdown y list
  readonly multiline?: true;
  readonly multiple?: true; // list que admite varias
  readonly maxLength?: number;
  readonly readOnly?: true;
}

export interface PdfFieldValue {
  readonly name: string;
  readonly values: ReadonlyArray<string>; // [] lo vacía
}

// Lo que se pone encima de la página.
export type PdfStamp = { readonly pageIndex: number; readonly bbox: BoundingBox } & (
  | ({ readonly kind: "text"; readonly text: string; readonly bold: boolean } & PdfTextStyle)
  | { readonly kind: "check" | "cross" }
  // La firma o una imagen; con su transparencia si es PNG.
  | { readonly kind: "image"; readonly image: EncodedPageImage }
  | { readonly kind: "highlight"; readonly color: string } // deja leer lo de abajo
  | { readonly kind: "rect" | "ellipse"; readonly color: string; readonly lineWidth: number } // solo el borde
  // Lápiz, línea o flecha. Cada punto, de 0 a 1 en su caja; con arrow, la punta va en el último.
  | {
      readonly kind: "path";
      readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
      readonly color: string;
      readonly lineWidth: number;
      readonly arrow?: true;
    }
);

// Las letras que todo lector de PDF ya trae: no se incrusta ninguna.
export type PdfFontFamily = "helvetica" | "times" | "courier";

export interface PdfTextStyle {
  readonly font: PdfFontFamily;
  readonly fontSize: number; // puntos
  readonly color: string; // "#rrggbb"
}

// ADR-272 §2. Medidas en puntos, desde el borde que se ve.
export interface PdfNumbering {
  readonly vertical: "top" | "bottom";
  readonly horizontal: "left" | "center" | "right";
  readonly margin: number;
  readonly template: string; // 1 a 60 caracteres; {n} es el número y {total}, el último
  readonly first: number; // un entero: el número de la primera página numerada
  readonly facing: boolean; // doble faz: en las páginas pares, left y right se cambian
  readonly style: PdfTextStyle;
  // Desde 0. Ausente: todas. Las que el archivo no tiene se ignoran.
  readonly pages?: ReadonlyArray<number>;
}

// ADR-272 §3.
export interface PdfWatermark {
  readonly content:
    | { readonly kind: "text"; readonly text: string; readonly color: string } // 1 a 60 caracteres
    | { readonly kind: "image"; readonly image: EncodedPageImage };
  readonly direction: "diagonal" | "horizontal" | "vertical";
  readonly repeat: boolean;
  readonly size: number; // de 0,05 a 1: la parte de lo más grande que entra
  readonly opacity: number; // de 0,05 a 1
  readonly layer: "above" | "below";
  readonly pages?: ReadonlyArray<number>; // como en PdfNumbering
}

export type PdfCompression =
  | { readonly mode: "balanced" | "smallest" }
  | { readonly mode: "target"; readonly maxBytes: number };

// Una página del PDF nuevo. La que no está en la lista, se borró.
export interface ArrangedPage {
  readonly fileId: string;
  readonly pageIndex: number;
  readonly rotation: 0 | 90 | 180 | 270; // se suma al giro que ya tenía, en el sentido del reloj
}

export type PdfSplit =
  // La página que abre cada parte nueva, de 1 a pageCount - 1, en orden.
  | { readonly by: "cuts"; readonly cuts: ReadonlyArray<number> }
  | { readonly by: "every"; readonly count: number } // la última parte puede tener menos
  // Las páginas from a to, desde 0 y con las dos incluidas. En el orden de la lista; se pueden repetir.
  // Con join, un solo PDF.
  | {
      readonly by: "ranges";
      readonly ranges: ReadonlyArray<{ readonly from: number; readonly to: number }>;
      readonly join: boolean;
    }
  | { readonly by: "size"; readonly maxBytes: number };

export type PdfCrop =
  { readonly mode: "content" } | { readonly mode: "margin"; readonly points: number };

// Lo que queda a la vista de una página, y cuánto mide entera: en puntos, como se ve.
export interface PageCrop {
  readonly bbox: BoundingBox;
  readonly width: number;
  readonly height: number;
}

// Una hoja leída por OCR: su medida en puntos, como se ve, y las palabras tal como se leyeron.
export interface ScannedPage {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
  readonly words: ReadonlyArray<Word>;
}

// wordIndex es la posición en ScannedPage.words. La palabra conserva su lugar y su confianza.
export interface ScanCorrection {
  readonly pageIndex: number;
  readonly wordIndex: number;
  readonly text: string;
}

export type ExcelSheetsMode = "per-table" | "single"; // una hoja por tabla, o todas en una

export interface CompareInput {
  readonly originalId: string;
  readonly modifiedId: string; // puede ser el mismo archivo abierto dos veces, no el mismo id
}

export interface ComparisonSide {
  readonly text: string; // "" en una diferencia de imagen
  // Una por renglón.
  readonly boxes: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox }>;
}

export interface FileDifference {
  readonly kind: "added" | "removed" | "changed";
  readonly what: "text" | "image";
  readonly original?: ComparisonSide; // ausente en added
  readonly modified?: ComparisonSide; // ausente en removed
}

export interface FileComparison {
  readonly differences: ReadonlyArray<FileDifference>; // en orden de lectura
  readonly pages: {
    readonly original: ReadonlyArray<PdfPageSize>;
    readonly modified: ReadonlyArray<PdfPageSize>;
  };
  readonly scanned: boolean; // alguno pasó por el OCR: puede haber errores de lectura
  // Páginas que no se pudieron leer, en cada uno: ahí no se comparó el texto.
  readonly unreadPages: {
    readonly original: ReadonlyArray<number>;
    readonly modified: ReadonlyArray<number>;
  };
}

// ADR-257 §2. Cada opción vale solo para su tipo de archivo.
export interface OfficePdfOptions {
  readonly wordComments: boolean; // como notas del PDF
  readonly wordTrackedChanges: boolean; // false: el texto sale como si estuvieran aceptados
  readonly excelFit: "none" | "sheet" | "width"; // cada hoja en una página, o al ancho de la página
  readonly powerPointNotes: boolean;
}

// Solo para las imágenes de la lista (ADR-258 §5).
export interface ImagePdfOptions {
  readonly page: "image" | "a4"; // la hoja mide lo que la imagen, o A4
  readonly orientation: "auto" | "portrait" | "landscape"; // solo con a4; auto sigue a cada imagen
  readonly margin: 0 | 18 | 36; // puntos, en los cuatro lados
}

export interface FileToolRunOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: FileToolProgress) => void;
}

export interface FileToolProgress {
  readonly fileId: string; // el que terminó, bien o mal; con reading, el que se está leyendo
  readonly failed?: true; // no se pudo; el motivo va en failures
  // Solo mientras el OCR lee un escaneo: cuántas páginas leyó de las que hacen
  // falta. El archivo no terminó, y done no cambia.
  readonly reading?: { readonly done: number; readonly total: number };
  // Solo al pasar a imágenes: cuántas páginas salieron. El archivo no terminó.
  readonly pages?: { readonly done: number; readonly total: number };
  readonly done: number;
  readonly total: number;
}

export interface FileToolOutput {
  readonly fileIds: ReadonlyArray<string>; // de qué archivos sale; el nombre lo arma la UI
  readonly extension: "pdf" | "docx" | "xlsx" | "pptx" | "md" | "txt" | "png" | "jpg" | "webp";
  // Al separar, pasar a imágenes o extraerlas: cuál es de las que salen de ese archivo, desde 1.
  readonly part?: { readonly number: number; readonly total: number };
  // Al separar por peso, una sola página ya pasa el máximo; al comprimir con target, no llegó.
  readonly overLimit?: true;
  readonly alreadySmall?: true; // al comprimir: no se pudo achicar, y bytes son los del original
  /** Desde 0. Páginas que salieron como imagen: sin texto legible (Word y PowerPoint) o no archivables (PDF/A). */
  readonly imagePages?: ReadonlyArray<number>;
  /** Desde 0. Páginas cuyo texto falta en el archivo. */
  readonly unreadPages?: ReadonlyArray<number>;
  readonly bytes: ArrayBuffer;
}

export interface FileToolFailure {
  readonly fileId: string;
  readonly error: EngineError;
}

export interface FileToolResult {
  readonly outputs: ReadonlyArray<FileToolOutput>;
  readonly failures: ReadonlyArray<FileToolFailure>;
}

// ─── La forma de una página (`Contracts.md` §3.6.1) ───
// Medidas en puntos, en el marco de `03_Data_Model.md` §6.

export interface PageLayout {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
  readonly runs: ReadonlyArray<LayoutRun>; // en el orden en que se dibujan
  readonly rules: ReadonlyArray<LayoutRule>; // trazos rectos: bordes de tabla, subrayados
  readonly fills: ReadonlyArray<LayoutFill>; // rectángulos de color
  readonly images: ReadonlyArray<LayoutImage>;
  readonly drawings: ReadonlyArray<BoundingBox>; // zonas que se conservan como imagen
  readonly links: ReadonlyArray<LayoutLink>;
  readonly needsOcr: boolean; // su texto hay que leerlo con OCR
}

export interface LayoutRun {
  readonly text: string; // solo lo que se ve en la página
  readonly bbox: BoundingBox;
  readonly baseline: number; // y de la línea de base; con ángulo, la del centro de la caja
  readonly angle: number; // grados, en el sentido del reloj; 0 es horizontal
  readonly fontSize: number;
  readonly fontName: string; // sin el prefijo de subconjunto ("ABCDEF+") ni el estilo
  readonly fontFamily: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string; // "#rrggbb"
}

export interface LayoutRule {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number; // horizontal (y1 === y2) o vertical (x1 === x2)
  readonly width: number;
  readonly color: string;
}

export interface LayoutFill {
  readonly bbox: BoundingBox;
  readonly color: string;
}

export interface LayoutImage {
  readonly bbox: BoundingBox; // lo que se ve, después del recorte
  readonly image: EncodedPageImage; // ya derecha, con el giro y el espejo aplicados
}

export interface LayoutLink {
  readonly bbox: BoundingBox;
  readonly url: string; // solo http, https o mailto
}

// Una página lista para convertir. Lo que falta de layout lo completa el façade.
export interface LayoutPage {
  readonly layout: PageLayout;
  readonly ocrWords?: ReadonlyArray<Word>; // con needsOcr
  readonly unread?: true; // con needsOcr y sin ocrWords: el OCR no la pudo leer
  readonly drawingImages: ReadonlyArray<EncodedPageImage>; // una por layout.drawings, en orden
}
