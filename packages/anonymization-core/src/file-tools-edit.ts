/**
 * Las herramientas de páginas de «Convertir archivos» (ADR-258 §9, paso 3;
 * `Orchestrator.md` §6.1). `FileTools` abre, cancela y lleva los pools; acá
 * está lo que hace cada pedido.
 */

import {
  decodeEditPdfOutput,
  decodeExtractImagesOutput,
  decodeRecodeImageOutput,
  type ConvertEngine,
  type EditPdfInput,
  PdfToolFailedError,
  type PdfEdit,
  type PdfSourceInput,
  type RecodeImageInput,
} from "@anonly/convert-engine";
import type { RenderEngine } from "@anonly/render-engine";
import {
  CancelledError,
  EngineError,
  EngineErrorCode,
  InvalidInputError,
  isEngineErrorCode,
  type BoundingBox,
  type EncodedPageImage,
  type EngineContext,
  type FileToolFailure,
  type FileToolOutput,
  type FileToolRequest,
  type FileToolResult,
  type FileToolRunOptions,
  type PageLayout,
  type PdfCrop,
  type WorkerJobType,
} from "@anonly/shared";

/** La resolución de «pasar a imágenes». */
const IMAGE_SCALE = 200 / 72;
/** El aire que queda alrededor del contenido al recortar. */
const CONTENT_PADDING = 14;
/** Una foto que tapa esto de la página es la hoja escaneada: no dice dónde está el contenido. */
const SHEET_SHARE = 0.9;
/** Lo que tiene que quedar de cada lado para que un margen se aplique. */
const MIN_KEPT_SHARE = 0.2;

export type PageToolRequest = Extract<
  FileToolRequest,
  {
    readonly kind:
      | "arrange-pages"
      | "split-pdf"
      | "crop-pages"
      | "number-pages"
      | "watermark-pdf"
      | "protect-pdf"
      | "unprotect-pdf"
      | "pdf-to-images"
      | "clean-pdf"
      | "extract-images"
      | "compress-pdf"
      | "fill-pdf";
  }
>;

/** Una imagen más chica que esto de lado no cuenta (`Convert_Engine.md` §6.13). */
const MIN_IMAGE_SIDE = 16;

const PAGE_TOOLS: ReadonlySet<string> = new Set<PageToolRequest["kind"]>([
  "arrange-pages",
  "split-pdf",
  "crop-pages",
  "number-pages",
  "watermark-pdf",
  "protect-pdf",
  "unprotect-pdf",
  "pdf-to-images",
  "clean-pdf",
  "extract-images",
  "compress-pdf",
  "fill-pdf",
]);

/** Lo que estas herramientas necesitan de un PDF abierto. */
export interface OpenPdfFile {
  readonly fileId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  readonly pageCount: number;
  /** Se abrió con contraseña. */
  readonly encrypted: boolean;
}

export interface PageToolHost<F extends OpenPdfFile> {
  readonly convert: ConvertEngine;
  readonly render: RenderEngine;
  readonly contextFor: (signal: AbortSignal) => EngineContext;
  readonly dispatch: (
    jobType: WorkerJobType,
    payload: unknown,
    transferList: ReadonlyArray<ArrayBuffer>,
    run: (ctx: EngineContext) => Promise<unknown>,
    signal: AbortSignal,
  ) => Promise<unknown>;
  /** Las mismas cajas que `IFileTools.cropBoxes`. */
  readonly cropBoxes: (
    file: F,
    crop: PdfCrop,
    signal: AbortSignal,
  ) => Promise<ReadonlyArray<BoundingBox>>;
  /** Las imágenes de todas las páginas, como las lee `pdf.readLayout`. */
  readonly pageImages: (file: F, signal: AbortSignal) => Promise<ReadonlyArray<EncodedPageImage>>;
}

export function isPageTool(request: FileToolRequest): request is PageToolRequest {
  return PAGE_TOOLS.has(request.kind);
}

/** Lo que se sabe mal antes de empezar. El resto lo comprueba el motor. */
export function validatePageRequest(
  request: PageToolRequest,
  files: ReadonlyArray<OpenPdfFile>,
): void {
  if (request.kind === "split-pdf" && files.length > 1) {
    throw new InvalidInputError("Separar va con un solo archivo.");
  }
  if (request.kind === "fill-pdf" && files.length > 1) {
    throw new InvalidInputError("Completar va con un solo archivo.");
  }
  if (request.kind === "unprotect-pdf" && files.some((file) => !file.encrypted)) {
    throw new InvalidInputError("Ese PDF no tiene contraseña.");
  }
  if (request.kind !== "arrange-pages") return;
  for (const { fileId, pageIndex } of request.pages) {
    const file = files.find((candidate) => candidate.fileId === fileId);
    if (file === undefined || !(pageIndex >= 0 && pageIndex < file.pageCount)) {
      throw new InvalidInputError("Una página pedida no está en los archivos.", { fileId });
    }
  }
}

/** La página menos el margen; si de algún lado queda menos de un 20 %, entera. */
export function marginBoxes(
  layouts: ReadonlyArray<PageLayout>,
  points: number,
): ReadonlyArray<BoundingBox> {
  return layouts.map(({ width, height }) => {
    const w = width - 2 * points;
    const h = height - 2 * points;
    return w >= width * MIN_KEPT_SHARE && h >= height * MIN_KEPT_SHARE
      ? { x: points, y: points, width: w, height: h }
      : { x: 0, y: 0, width, height };
  });
}

function boxesOf(layout: PageLayout): ReadonlyArray<BoundingBox> {
  return [
    ...layout.runs.map((run) => run.bbox),
    ...layout.rules.map(({ x1, y1, x2, y2 }) => ({
      x: x1,
      y: y1,
      width: x2 - x1,
      height: y2 - y1,
    })),
    ...layout.fills.map((fill) => fill.bbox),
    ...layout.images.map((image) => image.bbox),
    ...layout.drawings,
  ];
}

/** La página es la foto de una hoja: qué parte tiene contenido no se sabe. */
const isSheet = ({ width, height, images }: PageLayout): boolean =>
  images.some(
    ({ bbox }) => bbox.width >= width * SHEET_SHARE && bbox.height >= height * SHEET_SHARE,
  );

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Lo que queda a la vista según el contenido: las páginas del mismo tamaño
 * comparten la unión de todas, más 14 pt de aire. Una página sin nada, o que es
 * la foto de una hoja entera, queda como está.
 */
export function contentBoxes(layouts: ReadonlyArray<PageLayout>): ReadonlyArray<BoundingBox> {
  const sizeKey = ({ width, height }: PageLayout): string =>
    `${Math.round(width)}x${Math.round(height)}`;
  const unions = new Map<string, Edges>();
  for (const layout of layouts) {
    if (isSheet(layout)) continue;
    for (const box of boxesOf(layout)) {
      const union = unions.get(sizeKey(layout));
      unions.set(sizeKey(layout), {
        left: Math.min(union?.left ?? Infinity, box.x),
        top: Math.min(union?.top ?? Infinity, box.y),
        right: Math.max(union?.right ?? -Infinity, box.x + box.width),
        bottom: Math.max(union?.bottom ?? -Infinity, box.y + box.height),
      });
    }
  }
  return layouts.map((layout) => {
    const { width, height } = layout;
    const union =
      boxesOf(layout).length > 0 && !isSheet(layout) ? unions.get(sizeKey(layout)) : undefined;
    if (union === undefined) return { x: 0, y: 0, width, height };
    const x = Math.max(0, union.left - CONTENT_PADDING);
    const y = Math.max(0, union.top - CONTENT_PADDING);
    return {
      x,
      y,
      width: Math.min(width, union.right + CONTENT_PADDING) - x,
      height: Math.min(height, union.bottom + CONTENT_PADDING) - y,
    };
  });
}

export async function editPdf<F extends OpenPdfFile>(
  host: PageToolHost<F>,
  files: ReadonlyArray<Pick<F, "fileId" | "buffer" | "password">>,
  edit: PdfEdit,
  signal: AbortSignal,
  /** Lo que el propio pedido lleva además de los PDF, y se puede entregar. */
  transfer: ReadonlyArray<ArrayBuffer> = [],
): ReturnType<ConvertEngine["editPdf"]> {
  const sources = files.map(({ buffer, password }) => ({
    buffer: buffer.slice(0),
    ...(password !== undefined ? { password } : {}),
  }));
  const payload: EditPdfInput = { documentId: files[0]?.fileId ?? "", sources, edit };
  const raw = await host.dispatch(
    "pdf-tool",
    payload,
    [...sources.map((source) => source.buffer), ...transfer],
    (ctx) => host.convert.editPdf(payload, ctx),
    signal,
  );
  return decodeEditPdfOutput(raw);
}

/** El pedido de un PDF a la vez, salvo `arrange-pages`. */
async function editOf<F extends OpenPdfFile>(
  host: PageToolHost<F>,
  request: Exclude<
    PageToolRequest,
    { readonly kind: "arrange-pages" | "pdf-to-images" | "extract-images" }
  >,
  file: F,
  signal: AbortSignal,
): Promise<PdfEdit> {
  switch (request.kind) {
    case "split-pdf":
      return { tool: "split", split: request.split };
    case "crop-pages":
      return { tool: "crop", boxes: await host.cropBoxes(file, request.crop, signal) };
    case "number-pages":
      return { tool: "number", numbering: request.numbering };
    case "watermark-pdf":
      // La imagen de una marca tampoco: con varios archivos se usa una vez por cada uno.
      return { tool: "watermark", watermark: request.watermark };
    case "protect-pdf":
      return { tool: "protect", password: request.password, restrict: request.restrict };
    case "unprotect-pdf":
      return { tool: "unprotect" };
    case "clean-pdf":
      return { tool: "clean", removeHiddenText: request.removeHiddenText };
    case "compress-pdf":
      return { tool: "compress", level: request.level };
    case "fill-pdf":
      // Las firmas no van en `transfer`: el worker recibe su copia y quien pide conserva la suya.
      return { tool: "fill", fields: request.fields, stamps: request.stamps };
  }
}

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer): boolean => {
  if (a.byteLength !== b.byteLength) return false;
  const other = new Uint8Array(b);
  return new Uint8Array(a).every((byte, i) => byte === other[i]);
};

/** Las imágenes sueltas; si alguna no sale tal cual, todas las del lector de páginas. */
async function extractImages<F extends OpenPdfFile>(
  host: PageToolHost<F>,
  file: F,
  signal: AbortSignal,
): Promise<ReadonlyArray<FileToolOutput>> {
  const { fileId, password } = file;
  const payload: PdfSourceInput = {
    documentId: fileId,
    buffer: file.buffer.slice(0),
    ...(password !== undefined ? { password } : {}),
  };
  const message = { tool: "extract", ...payload };
  const raw = await host.dispatch(
    "pdf-tool",
    message,
    [payload.buffer],
    (ctx) => host.convert.extractImages(payload, ctx),
    signal,
  );
  const extracted = decodeExtractImagesOutput(raw);
  let { images } = extracted;
  if (!extracted.complete) {
    const unique: EncodedPageImage[] = [];
    for (const image of await host.pageImages(file, signal)) {
      if (image.widthPx < MIN_IMAGE_SIDE || image.heightPx < MIN_IMAGE_SIDE) continue;
      if (!unique.some((other) => sameBytes(other.bytes, image.bytes))) unique.push(image);
    }
    images = unique;
  }
  if (images.length === 0) throw new PdfToolFailedError("extract", "no-images");
  return images.map(({ bytes, format }, i) => ({
    fileIds: [fileId],
    extension: format === "jpeg" ? ("jpg" as const) : ("png" as const),
    part: { number: i + 1, total: images.length },
    bytes,
  }));
}

async function toImages<F extends OpenPdfFile>(
  host: PageToolHost<F>,
  file: F,
  format: "png" | "jpeg",
  signal: AbortSignal,
  onPage: (done: number) => void,
): Promise<ReadonlyArray<FileToolOutput>> {
  const { fileId, pageCount } = file;
  const ctx = host.contextFor(signal);
  const outputs: FileToolOutput[] = [];
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    if (signal.aborted) throw new CancelledError(fileId);
    let image = await host.render.rasterizePage(fileId, pageIndex, IMAGE_SCALE, ctx);
    if (format === "jpeg") {
      const payload: RecodeImageInput = { documentId: fileId, image };
      image = decodeRecodeImageOutput(
        await host.dispatch(
          "recode-image",
          payload,
          [image.bytes],
          (jobCtx) => host.convert.recodeImage(payload, jobCtx),
          signal,
        ),
      );
    }
    outputs.push({
      fileIds: [fileId],
      extension: format === "jpeg" ? "jpg" : "png",
      part: { number: pageIndex + 1, total: pageCount },
      bytes: image.bytes,
    });
    onPage(pageIndex + 1);
  }
  return outputs;
}

export async function runPageTool<F extends OpenPdfFile>(
  host: PageToolHost<F>,
  request: PageToolRequest,
  files: ReadonlyArray<F>,
  signal: AbortSignal,
  onProgress: FileToolRunOptions["onProgress"],
): Promise<FileToolResult> {
  const outputs: FileToolOutput[] = [];
  const failures: FileToolFailure[] = [];
  // `arrange-pages` da un solo archivo con todos; lo demás, lo mismo a cada uno.
  const jobs = request.kind === "arrange-pages" ? files.slice(0, 1) : files;
  const total = jobs.length;
  for (const [index, file] of jobs.entries()) {
    if (signal.aborted) throw new CancelledError();
    const { fileId } = file;
    let failed = false;
    try {
      if (request.kind === "arrange-pages") {
        const pages = request.pages.map(({ fileId: from, pageIndex, rotation }) => ({
          source: request.fileIds.indexOf(from),
          pageIndex,
          rotation,
        }));
        const { parts } = await editPdf(host, files, { tool: "arrange", pages }, signal);
        for (const { pdf } of parts) {
          outputs.push({ fileIds: [...request.fileIds], extension: "pdf", bytes: pdf });
        }
      } else if (request.kind === "pdf-to-images") {
        outputs.push(
          ...(await toImages(host, file, request.format, signal, (done) =>
            onProgress?.({
              fileId,
              pages: { done, total: file.pageCount },
              done: index,
              total,
            }),
          )),
        );
      } else if (request.kind === "extract-images") {
        outputs.push(...(await extractImages(host, file, signal)));
      } else {
        const edit = await editOf(host, request, file, signal);
        const { parts } = await editPdf(host, [file], edit, signal);
        parts.forEach(({ pdf, overLimit, unchanged }, i) => {
          outputs.push({
            fileIds: [fileId],
            extension: "pdf",
            bytes: pdf,
            ...(request.kind === "split-pdf"
              ? { part: { number: i + 1, total: parts.length } }
              : {}),
            ...(overLimit === true ? { overLimit } : {}),
            ...(unchanged === true ? { alreadySmall: true as const } : {}),
          });
        });
      }
    } catch (err: unknown) {
      if (signal.aborted || isEngineErrorCode(err, EngineErrorCode.CANCELLED)) {
        throw new CancelledError(fileId);
      }
      failed = true;
      failures.push({
        fileId,
        error:
          err instanceof EngineError
            ? err
            : new InvalidInputError(err instanceof Error ? err.message : String(err)),
      });
    }
    onProgress?.({
      fileId,
      ...(failed ? { failed: true as const } : {}),
      done: index + 1,
      total,
    });
  }
  if (signal.aborted) throw new CancelledError();
  return { outputs, failures };
}
