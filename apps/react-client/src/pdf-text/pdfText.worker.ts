/** PDFium fuera del hilo de la pantalla (ADR-285). Un worker por archivo abierto. */

import { init } from "@embedpdf/pdfium";
import wasmUrl from "@embedpdf/pdfium/pdfium.wasm?url";

import { PdfiumText } from "./pdfiumText.js";
import type { Box, LineEdits, PageText } from "./types.js";

export type PdfTextRequest =
  | { readonly op: "open"; readonly bytes: ArrayBuffer; readonly password: string }
  | { readonly op: "read"; readonly pageIndex: number }
  | {
      readonly op: "draw";
      readonly pageIndex: number;
      readonly edits: LineEdits;
      readonly widthPx: number;
    }
  | { readonly op: "save"; readonly edits: LineEdits };

export interface DrawnPage {
  readonly image: Blob;
  readonly substituted: readonly string[];
  readonly boxes: Readonly<Record<string, Box>>;
}
export interface PdfTextAnswers {
  readonly open: null;
  readonly read: PageText & { readonly damaged: boolean };
  readonly draw: DrawnPage;
  readonly save: ArrayBuffer;
}

/** La letra que ya viene con el lector de PDF, para lo que las comunes no tienen. */
const FALLBACK_FONT = "/pdfjs/standard_fonts/LiberationSans-Regular.ttf";

let pdf: PdfiumText | null = null;

async function load(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo cargar ${url}`);
  return response.arrayBuffer();
}

async function answer(request: PdfTextRequest): Promise<PdfTextAnswers[PdfTextRequest["op"]]> {
  if (request.op === "open") {
    const [wasmBinary, font] = await Promise.all([load(wasmUrl), load(FALLBACK_FONT)]);
    const pdfium = await init({ wasmBinary });
    pdfium.PDFiumExt_Init();
    pdf = new PdfiumText(
      pdfium,
      new Uint8Array(request.bytes),
      new Uint8Array(font),
      request.password,
    );
    return null;
  }
  if (pdf === null) throw new Error("No hay un PDF abierto.");
  switch (request.op) {
    case "read":
      return { ...pdf.readPage(request.pageIndex), damaged: pdf.damages(request.pageIndex) };
    case "draw": {
      const { width, height, rgba, substituted, boxes } = pdf.drawPage(
        request.pageIndex,
        request.edits,
        request.widthPx,
      );
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")?.putImageData(new ImageData(rgba, width, height), 0, 0);
      return { image: await canvas.convertToBlob({ type: "image/png" }), substituted, boxes };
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
