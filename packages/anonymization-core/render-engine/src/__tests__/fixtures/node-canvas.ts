/**
 * Un `OffscreenCanvas` de Node con píxeles de verdad, para los tests que miran
 * la imagen que dibuja pdfjs (la prueba de visibilidad del PDF con texto,
 * ADR-244 §3). El stub de `test-helpers.ts` solo registra qué se dibujó; esto
 * dibuja.
 *
 * Se apoya en `@napi-rs/canvas`, la dependencia opcional de `pdfjs-dist` que
 * pdf.js ya usa en Node: no es una dependencia nueva de este paquete, se
 * resuelve **desde** `pdfjs-dist` (`createRequire` sobre su `package.json`).
 *
 * Es el único archivo de este paquete que toca esa librería, y el único cast de
 * frontera de los tests de píxeles (Code_Standards.md §10): la forma mínima del
 * canvas nativo, declarada acá, y nada más.
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

import { vi } from "vitest";

/** La parte del canvas nativo que usa esta shim. */
interface NativeCanvas {
  width: number;
  height: number;
  getContext(type: "2d", options?: unknown): unknown;
  toBuffer(mime: "image/png" | "image/jpeg", quality?: number): Buffer;
}
interface NativeImage {
  readonly width: number;
  readonly height: number;
}
interface NativeCanvasModule {
  createCanvas(width: number, height: number): NativeCanvas;
  loadImage(source: Buffer): Promise<NativeImage>;
}

const requireFromPdfjs = createRequire(import.meta.url);
const PDFJS_PACKAGE_JSON = requireFromPdfjs.resolve("pdfjs-dist/package.json");
export const PDFJS_DIR = dirname(PDFJS_PACKAGE_JSON);
const native = createRequire(PDFJS_PACKAGE_JSON)("@napi-rs/canvas") as NativeCanvasModule;

let created = 0;

/** Cuántos canvas se crearon desde la última vez que se pidió `resetCanvasCount`. */
export function canvasCount(): number {
  return created;
}

export function resetCanvasCount(): void {
  created = 0;
}

class NodeOffscreenCanvas {
  readonly #canvas: NativeCanvas;

  constructor(width: number, height: number) {
    created += 1;
    this.#canvas = native.createCanvas(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
  }

  get width(): number {
    return this.#canvas.width;
  }
  set width(value: number) {
    this.#canvas.width = value;
  }
  get height(): number {
    return this.#canvas.height;
  }
  set height(value: number) {
    this.#canvas.height = value;
  }

  getContext(type: "2d", options?: unknown): unknown {
    return this.#canvas.getContext(type, options);
  }

  convertToBlob(options?: { readonly type?: string; readonly quality?: number }): Promise<Blob> {
    const mime = options?.type === "image/jpeg" ? "image/jpeg" : "image/png";
    const bytes =
      mime === "image/jpeg"
        ? this.#canvas.toBuffer("image/jpeg", Math.round((options?.quality ?? 0.85) * 100))
        : this.#canvas.toBuffer("image/png");
    return Promise.resolve(new Blob([new Uint8Array(bytes)], { type: mime }));
  }
}

/** Instala el `OffscreenCanvas` de Node y el `fetch` de los assets first-party de pdf.js. */
export function installNodeCanvas(): void {
  vi.stubGlobal("OffscreenCanvas", NodeOffscreenCanvas);
  vi.stubGlobal("fetch", async (input: unknown): Promise<Response> => {
    const url = String(input);
    const match = /^\/pdfjs\/(standard_fonts|cmaps)\/(.+)$/.exec(url);
    if (match === null) return new Response(null, { status: 404 });
    try {
      const bytes = await readFile(resolve(PDFJS_DIR, match[1] ?? "", match[2] ?? ""));
      return new Response(bytes, { status: 200 });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  /** RGBA, fila por fila. */
  readonly data: Uint8ClampedArray;
}

/** Decodifica una imagen PNG o JPEG a RGBA. */
export async function decodeImage(bytes: ArrayBuffer): Promise<DecodedImage> {
  const image = await native.loadImage(Buffer.from(bytes));
  const canvas = native.createCanvas(image.width, image.height);
  const context = canvas.getContext("2d") as {
    drawImage(image: NativeImage, x: number, y: number): void;
    getImageData(x: number, y: number, w: number, h: number): DecodedImage;
  };
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  return { width: image.width, height: image.height, data };
}

/** Cuántos píxeles de la imagen son oscuros (luma < 128). */
export function darkPixels(image: DecodedImage): number {
  let count = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const luma =
      0.299 * (image.data[i] ?? 0) + 0.587 * (image.data[i + 1] ?? 0) + 0.114 * (image.data[i + 2] ?? 0);
    if (luma < 128) count += 1;
  }
  return count;
}
