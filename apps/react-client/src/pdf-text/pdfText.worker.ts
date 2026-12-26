/** PDFium fuera del hilo de la pantalla (ADR-285). Un worker por archivo abierto. */

import { init } from "@embedpdf/pdfium";
import wasmUrl from "@embedpdf/pdfium/pdfium.wasm?url";

import { isReplacementFont } from "./fontChoice.js";
import { PdfiumText } from "./pdfiumText.js";
import type { Box, TextEdits, PageText } from "./types.js";

export type PdfTextRequest =
  | { readonly op: "open"; readonly bytes: ArrayBuffer; readonly password: string }
  | { readonly op: "read"; readonly pageIndex: number }
  | {
      readonly op: "draw";
      readonly pageIndex: number;
      readonly edits: TextEdits;
      readonly widthPx: number;
    }
  | { readonly op: "save"; readonly edits: TextEdits };

export interface DrawnPage {
  readonly image: Blob;
  readonly substituted: readonly string[];
  readonly crowded: readonly string[];
  readonly missing: readonly string[];
  readonly boxes: Readonly<Record<string, Box>>;
}
export interface PdfTextAnswers {
  readonly open: null;
  readonly read: PageText & { readonly damaged: boolean };
  readonly draw: DrawnPage;
  readonly save: ArrayBuffer;
}

/** El paquete del conversor de Word trae las letras de reemplazo; su índice dice dónde. */
const OFFICE = "/lowa/soffice.data";
interface OfficeIndex {
  readonly files: readonly {
    readonly filename: string;
    readonly start: number;
    readonly end: number;
  }[];
}

const fonts = new Map<string, Uint8Array>();
let fontsReady: Promise<void> | null = null;

/** Recién con el primer cambio. Sin ellas quedan las que trae todo lector de PDF. */
async function loadFonts(): Promise<void> {
  try {
    const [index, data] = await Promise.all([load(`${OFFICE}.js.metadata`), load(OFFICE)]);
    const { files } = JSON.parse(new TextDecoder().decode(index)) as OfficeIndex;
    for (const { filename, start, end } of files)
      if (isReplacementFont(filename))
        fonts.set(filename.split("/").pop() ?? "", new Uint8Array(data.slice(start, end)));
  } catch {
    fonts.clear();
  }
}

let pdf: PdfiumText | null = null;

async function load(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo cargar ${url}`);
  return response.arrayBuffer();
}

async function answer(request: PdfTextRequest): Promise<PdfTextAnswers[PdfTextRequest["op"]]> {
  if (request.op === "open") {
    const pdfium = await init({ wasmBinary: await load(wasmUrl) });
    pdfium.PDFiumExt_Init();
    pdf = new PdfiumText(pdfium, new Uint8Array(request.bytes), fonts, request.password);
    return null;
  }
  if (pdf === null) throw new Error("No hay un PDF abierto.");
  if (request.op !== "read") await (fontsReady ??= loadFonts());
  switch (request.op) {
    case "read":
      return { ...pdf.readPage(request.pageIndex), damaged: pdf.damages(request.pageIndex) };
    case "draw": {
      const { width, height, rgba, ...changed } = pdf.drawPage(
        request.pageIndex,
        request.edits,
        request.widthPx,
      );
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")?.putImageData(new ImageData(rgba, width, height), 0, 0);
      return { image: await canvas.convertToBlob({ type: "image/png" }), ...changed };
    }
    case "save":
      return pdf.save(request.edits).buffer;
  }
}

// De a uno y en orden: PDFium no se puede llamar dos veces a la vez.
let last: Promise<unknown> = Promise.resolve();
self.addEventListener(
  "message",
  ({ data }: MessageEvent<{ readonly id: number; readonly request: PdfTextRequest }>) => {
    last = last.then(async () => {
      try {
        self.postMessage({ id: data.id, value: await answer(data.request) });
      } catch (error) {
        self.postMessage({ id: data.id, failed: String(error) });
      }
    });
  },
);
