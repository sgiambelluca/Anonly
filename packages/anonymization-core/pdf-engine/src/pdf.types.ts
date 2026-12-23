import type { Document, DrawnImage, OcrRegion, SourceFormat } from "@anonly/shared";

export interface PdfEngineInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  // ADR-238 §3: el formato del archivo del usuario (puede no ser PDF: el buffer
  // es entonces el PDF intermedio). Se copia a Document.sourceFormat.
  readonly sourceFormat: SourceFormat;
  // ADR-243 §9, punto 2: las páginas extra de un Word. Juntos o ninguno: el
  // motor numera desde el offset, les pone ese origin y no emite DOCUMENT_PARSED.
  readonly pageIndexOffset?: number;
  readonly pageOrigin?: "unseen-text";
  // ADR-245 §3: OcrConfig.readHiddenLayer de la config efectiva del documento.
  // Decide qué pasa con una página que la regla de §12 reconoce como escaneo
  // con capa invisible; no cambia nada en las demás.
  readonly readHiddenLayer: boolean;
}

export interface PdfEngineOutput {
  readonly document: Document;
  readonly pageCount: number;
  readonly textlessPages: ReadonlyArray<number>;
  readonly sourceKind: "text" | "scanned" | "mixed";
  // ADR-065 §4: regiones a OCR-ear en páginas que SÍ tienen texto nativo.
  // Disjunto de textlessPages (ningún pageIndex aparece en los dos), máximo
  // una entrada por página (ADR-065 §2). Vacío es el caso normal.
  readonly ocrRegions: ReadonlyArray<OcrRegion>;
  // ADR-243 §9, punto 3: solo con sourceFormat "docx" y sin pageOrigin.
  readonly drawnImages?: ReadonlyArray<DrawnImage>;
}

// ADR-257 §5 (PDF_Engine.md §6). Es también el payload del trabajo "pdf-layout".
export interface ReadLayoutInput {
  readonly documentId: string; // el fileId de Contracts.md §3.6
  readonly buffer: ArrayBuffer; // una copia; se transfiere
  readonly password?: string;
  readonly images: boolean; // false: images y drawings salen vacíos
}
