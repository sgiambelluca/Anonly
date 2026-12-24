/**
 * Hacer buscable, PDF/A y reparar (ADR-258 §9, paso 4; `Orchestrator.md` §6.1).
 * Comprimir va con las herramientas de páginas (`file-tools-edit.ts`). `FileTools`
 * abre, cancela y lleva los pools; acá está lo que hace cada uno.
 */

import {
  decodeConvertOutput,
  decodePdfaCheckOutput,
  decodeRecodeImageOutput,
  decodeRepairPdfOutput,
  PdfToolFailedError,
  type ConvertImageInput,
  type MergePdfsInput,
  type PdfSourceInput,
  type RecodeImageInput,
  type RepairPdfOutput,
} from "@anonly/convert-engine";
import {
  CancelledError,
  type EngineError,
  EngineErrorCode,
  isEngineErrorCode,
  type EncodedPageImage,
  type FileToolOutput,
  type FileToolProgress,
  type LayoutRun,
  type PageLayout,
  type TextLayerWord,
  type Word,
} from "@anonly/shared";

import { editPdf, type OpenPdfFile, type PageToolHost } from "./file-tools-edit.js";

/** La resolución de las páginas que pasan a imagen. */
const PAGE_SCALE = 200 / 72;
/** El lado largo de la hoja que arma `convert-image` con una imagen sin resolución declarada. */
const UNSIZED_LONG_SIDE_PT = 841.89;

type ReadingProgress = NonNullable<FileToolProgress["reading"]>;

/** Un PDF, abierto o por abrir. */
export type PdfBytes = Pick<OpenPdfFile, "fileId" | "buffer" | "password">;

export interface FinalToolHost<F extends OpenPdfFile> extends PageToolHost<F> {
  /** Sin imágenes: el texto y el tamaño de cada página. */
  readonly readLayouts: (file: PdfBytes, signal: AbortSignal) => Promise<ReadonlyArray<PageLayout>>;
  /** El OCR de las páginas con `needsOcr`; la que no se pudo leer no está. */
  readonly readScans: (
    fileId: string,
    layouts: ReadonlyArray<PageLayout>,
    signal: AbortSignal,
    onReading: (reading: ReadingProgress) => void,
  ) => Promise<ReadonlyMap<number, ReadonlyArray<Word>>>;
}

const layerWords = (
  words: ReadonlyArray<Pick<Word, "text" | "bbox">>,
  factor = 1,
): ReadonlyArray<TextLayerWord> =>
  words.map(({ text, bbox }) => ({
    text: text.normalize("NFC"),
    bbox: {
      x: bbox.x * factor,
      y: bbox.y * factor,
      width: bbox.width * factor,
      height: bbox.height * factor,
      ...(bbox.rotation !== undefined ? { rotation: bbox.rotation } : {}),
    },
  }));

const ROTATIONS: Readonly<Record<number, 90 | 180 | 270>> = { 90: 90, 180: 180, 270: 270 };

/**
 * El texto propio de una hoja, con el giro de cada tramo si es recto. `angle`
 * va en el sentido del reloj y `bbox.rotation` al revés: 90 avanza hacia arriba.
 */
const runWords = (runs: ReadonlyArray<LayoutRun>): ReadonlyArray<Pick<Word, "text" | "bbox">> =>
  runs.map(({ text, bbox, angle }) => {
    const straight = Math.round(angle / 90) * 90;
    const rotation = Math.abs(angle - straight) > 1 ? undefined : ROTATIONS[(360 - straight) % 360];
    return { text, bbox: rotation === undefined ? bbox : { ...bbox, rotation } };
  });

/** Lo que leyó el OCR; sin lectura (o sin necesitarla), el texto que la hoja ya traía. */
const pageWords = (
  layout: PageLayout,
  scanned: ReadonlyMap<number, ReadonlyArray<Word>>,
): ReadonlyArray<Pick<Word, "text" | "bbox">> =>
  (layout.needsOcr ? scanned.get(layout.pageIndex) : undefined) ?? runWords(layout.runs);

const sourceOf = ({ fileId, buffer, password }: PdfBytes): PdfSourceInput => ({
  documentId: fileId,
  buffer: buffer.slice(0),
  ...(password !== undefined ? { password } : {}),
});

/** Texto invisible en las páginas que no tienen: lo que se ve no cambia. */
export async function makeSearchable<F extends OpenPdfFile>(
  host: FinalToolHost<F>,
  file: F,
  signal: AbortSignal,
  onReading: (reading: ReadingProgress) => void,
): Promise<FileToolOutput> {
  const { fileId } = file;
  const layouts = await host.readLayouts(file, signal);
  const words = await host.readScans(fileId, layouts, signal, onReading);
  const pages = [...words].map(([pageIndex, read]) => ({ pageIndex, words: layerWords(read) }));
  const unread = layouts
    .filter((layout) => layout.needsOcr && !words.has(layout.pageIndex))
    .map((layout) => layout.pageIndex);
  const { parts } = await editPdf(host, [file], { tool: "text-layer", pages }, signal);
  return {
    fileIds: [fileId],
    extension: "pdf",
    bytes: (parts[0] as (typeof parts)[number]).pdf,
    ...(unread.length > 0 ? { unreadPages: unread } : {}),
  };
}

/** Una página que igual va como imagen no se pierde porque su texto no se pudo leer. */
async function wordsIfRead<F extends OpenPdfFile>(
  host: FinalToolHost<F>,
  fileId: string,
  layouts: ReadonlyArray<PageLayout>,
  signal: AbortSignal,
  onReading: (reading: ReadingProgress) => void,
): Promise<ReadonlyMap<number, ReadonlyArray<Word>>> {
  try {
    return await host.readScans(fileId, layouts, signal, onReading);
  } catch (err: unknown) {
    const ofThePage =
      isEngineErrorCode(err, EngineErrorCode.OCR_PAGE_FAILED) ||
      isEngineErrorCode(err, EngineErrorCode.OCR_TIMEOUT);
    if (signal.aborted || !ofThePage) throw err;
    return new Map();
  }
}

export async function toPdfa<F extends OpenPdfFile>(
  host: FinalToolHost<F>,
  file: F,
  signal: AbortSignal,
  onReading: (reading: ReadingProgress) => void,
): Promise<FileToolOutput> {
  const { fileId } = file;
  const source = sourceOf(file);
  const check = { tool: "pdfa-check", ...source };
  const { imagePages } = decodePdfaCheckOutput(
    await host.dispatch(
      "pdf-tool",
      check,
      [source.buffer],
      (ctx) => host.convert.checkPdfa(source, ctx),
      signal,
    ),
  );

  const images: Array<{
    readonly pageIndex: number;
    readonly words: ReadonlyArray<TextLayerWord>;
    readonly image: EncodedPageImage;
  }> = [];
  if (imagePages.length > 0) {
    const wanted = new Set(imagePages);
    const layouts = (await host.readLayouts(file, signal)).filter((layout) =>
      wanted.has(layout.pageIndex),
    );
    const scanned = await wordsIfRead(host, fileId, layouts, signal, onReading);
    const ctx = host.contextFor(signal);
    for (const layout of layouts) {
      if (signal.aborted) throw new CancelledError(fileId);
      const { pageIndex } = layout;
      const drawn = await host.render.rasterizePage(fileId, pageIndex, PAGE_SCALE, ctx);
      const payload: RecodeImageInput = { documentId: fileId, image: drawn };
      const image = decodeRecodeImageOutput(
        await host.dispatch(
          "recode-image",
          payload,
          [drawn.bytes],
          (jobCtx) => host.convert.recodeImage(payload, jobCtx),
          signal,
        ),
      );
      const words = layerWords(pageWords(layout, scanned));
      images.push({ pageIndex, words, image });
    }
  }
  const transfer = images.map(({ image }) => image.bytes);
  const { parts } = await editPdf(host, [file], { tool: "pdfa", images }, signal, transfer);
  return {
    fileIds: [fileId],
    extension: "pdf",
    bytes: (parts[0] as (typeof parts)[number]).pdf,
    ...(imagePages.length > 0 ? { imagePages } : {}),
  };
}

const cannotRepair = (): PdfToolFailedError => new PdfToolFailedError("repair", "open");

/** Que el archivo no abre, y no otra cosa: es lo que se puede reparar. */
export function isDamaged(err: unknown): boolean {
  return (
    isEngineErrorCode(err, EngineErrorCode.PDF_TOOL_FAILED) &&
    (err as EngineError).details?.["reason"] === "open"
  );
}

/**
 * El PDF rearmado por el motor; si no puede, uno nuevo con las páginas que el
 * Render Engine consiga dibujar y su texto invisible.
 */
export async function repairPdfFile<F extends OpenPdfFile>(
  host: FinalToolHost<F>,
  file: PdfBytes,
  signal: AbortSignal,
): Promise<RepairPdfOutput> {
  const source = sourceOf(file);
  const message = { tool: "repair", ...source };
  try {
    return decodeRepairPdfOutput(
      await host.dispatch(
        "pdf-tool",
        message,
        [source.buffer],
        (ctx) => host.convert.repairPdf(source, ctx),
        signal,
      ),
    );
  } catch (err: unknown) {
    if (signal.aborted || !isDamaged(err)) throw err;
  }
  return redraw(host, file, signal);
}

async function redraw<F extends OpenPdfFile>(
  host: FinalToolHost<F>,
  file: PdfBytes,
  signal: AbortSignal,
): Promise<RepairPdfOutput> {
  const { fileId, password } = file;
  /** Cancelar y pedir la contraseña siguen su camino; el resto es que no se puede. */
  const giveUp = (err: unknown): never => {
    if (signal.aborted) throw new CancelledError(fileId);
    if (isEngineErrorCode(err, EngineErrorCode.PDF_PASSWORD_REQUIRED)) throw err;
    throw cannotRepair();
  };
  let layouts: ReadonlyArray<PageLayout>;
  try {
    layouts = await host.readLayouts(file, signal);
    await host.render.loadDocument(fileId, file.buffer.slice(0), password);
  } catch (err: unknown) {
    return giveUp(err);
  }

  try {
    const ctx = host.contextFor(signal);
    const drawn: PageLayout[] = [];
    const sources: Array<{ readonly buffer: ArrayBuffer }> = [];
    for (const layout of layouts) {
      if (signal.aborted) throw new CancelledError(fileId);
      try {
        const image = await host.render.rasterizePage(fileId, layout.pageIndex, PAGE_SCALE, ctx);
        const payload: ConvertImageInput = {
          documentId: fileId,
          buffer: image.bytes,
          sourceFormat: image.format,
          page: { page: "image", orientation: "auto", margin: 0 },
        };
        const raw = await host.dispatch(
          "convert-image",
          payload,
          [payload.buffer],
          (jobCtx) => host.convert.convertImage(payload, jobCtx),
          signal,
        );
        sources.push({ buffer: decodeConvertOutput(raw).pdf });
        drawn.push(layout);
      } catch {
        // La página que no se puede dibujar se pierde.
        if (signal.aborted) throw new CancelledError(fileId);
      }
    }
    if (drawn.length === 0) throw cannotRepair();

    const merge: MergePdfsInput = { tool: "merge", documentId: fileId, sources };
    const merged = decodeConvertOutput(
      await host.dispatch(
        "pdf-tool",
        merge,
        sources.map((source) => source.buffer),
        (jobCtx) => host.convert.mergePdfs(merge, jobCtx),
        signal,
      ),
    ).pdf;

    const scanned = await wordsIfRead(host, fileId, drawn, signal, () => undefined);
    const pages = drawn.map((layout, pageIndex) => ({
      pageIndex,
      words: layerWords(
        pageWords(layout, scanned),
        UNSIZED_LONG_SIDE_PT / Math.max(layout.width, layout.height),
      ),
    }));
    const searchable = await editPdf(
      host,
      [{ fileId, buffer: merged }],
      { tool: "text-layer", pages },
      signal,
    );
    let { pdf } = searchable.parts[0] as (typeof searchable.parts)[number];
    // La contraseña del original se conserva.
    if (password !== undefined && password.length > 0) {
      const edit = { tool: "protect", password, restrict: false } as const;
      const locked = await editPdf(host, [{ fileId, buffer: pdf }], edit, signal);
      pdf = (locked.parts[0] as (typeof locked.parts)[number]).pdf;
    }
    return { pdf, pages: drawn.length };
  } finally {
    await host.render.unloadDocument(fileId);
  }
}
