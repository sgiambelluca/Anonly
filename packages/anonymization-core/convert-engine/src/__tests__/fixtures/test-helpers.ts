/**
 * Helpers de los tests del Convert Engine: contexto, mock de `decode-native.ts`
 * (§14) e inspección del PDF resultante con `@cantoo/pdf-lib` real.
 */

import type { EngineConfig, EngineContext, WorkerJobType } from "@anonly/shared";
import { createEngineContext, createMockConfig } from "@anonly/test-utils";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
  type PDFStream,
} from "@cantoo/pdf-lib";
import { vi } from "vitest";

import * as decodeNativeModule from "../../decode-native.js";
import type { DecodedPixels } from "../../decode-native.js";

export function createConvertConfig(overrides?: {
  readonly convert?: Partial<EngineConfig["convert"]>;
  readonly maxPageCount?: number;
  readonly timeoutMs?: number;
  /** Plazos de los trabajos de Office, por documento (ADR-240 §7, ADR-242 §4). */
  readonly timeouts?: Partial<Record<WorkerJobType, number>>;
}): EngineConfig {
  const base = createMockConfig();
  return {
    ...base,
    pdf: { maxPageCount: overrides?.maxPageCount ?? base.pdf.maxPageCount },
    convert: { ...base.convert, ...overrides?.convert },
    workerPool: {
      ...base.workerPool,
      timeouts: {
        ...base.workerPool.timeouts,
        "convert-image": overrides?.timeoutMs ?? base.workerPool.timeouts["convert-image"],
        ...overrides?.timeouts,
      },
    },
  };
}

export function createConvertContext(
  overrides?: Partial<EngineContext>,
  config?: EngineConfig,
): EngineContext {
  return createEngineContext({ config: config ?? createConvertConfig(), ...overrides });
}

/** Píxeles RGBA de un color liso (alfa 255). */
export function solidRgba(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

export function decoded(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [200, 30, 30],
): DecodedPixels {
  return { width, height, rgba: solidRgba(width, height, rgb) };
}

/** El mock de `decode-native.ts`: `vi.mock("../decode-native.js")` en el test que lo usa. */
export const nativeMock = {
  get decodeNative(): ReturnType<typeof vi.mocked<typeof decodeNativeModule.decodeNative>> {
    return vi.mocked(decodeNativeModule.decodeNative);
  },
  get probeNative(): ReturnType<typeof vi.mocked<typeof decodeNativeModule.probeNative>> {
    return vi.mocked(decodeNativeModule.probeNative);
  },
};

// ─── Inspección del PDF ───

export interface InspectedImage {
  readonly width: number;
  readonly height: number;
  readonly colorSpace: string | undefined;
  readonly filter: string | undefined;
  /** Los bytes ya descomprimidos (Flate); el JPEG tal cual (DCT) no se descomprime. */
  readonly data: Uint8Array;
}

export interface InspectedPage {
  readonly width: number;
  readonly height: number;
  readonly xObjectCount: number;
  readonly images: ReadonlyArray<InspectedImage>;
  /** Los operadores del contenido, uno por línea, sin vacíos. */
  readonly operators: ReadonlyArray<string>;
}

function nameOf(value: unknown): string | undefined {
  return value instanceof PDFName ? value.asString().replace(/^\//, "") : undefined;
}

function filterOf(dict: PDFDict): string | undefined {
  const filter = dict.get(PDFName.of("Filter"));
  if (filter instanceof PDFArray) return nameOf(filter.get(0));
  return nameOf(filter);
}

function numberOf(value: unknown): number {
  if (value instanceof PDFNumber) return value.asNumber();
  throw new Error("no es un número PDF");
}

function contentText(contents: PDFStream | PDFArray | undefined): string {
  if (contents === undefined) return "";
  // `Contents` es un arreglo de referencias: se resuelven contra el documento.
  const streams =
    contents instanceof PDFArray
      ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i))
      : [contents];
  const decoder = new TextDecoder();
  return streams
    .map((entry) =>
      entry instanceof PDFRawStream ? decoder.decode(decodePDFRawStream(entry).decode()) : "",
    )
    .join("\n");
}

export async function inspectPdf(pdf: ArrayBuffer): Promise<ReadonlyArray<InspectedPage>> {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((page) => {
    const { width, height } = page.getSize();
    const xObjects = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const images: InspectedImage[] = [];
    for (const key of xObjects?.keys() ?? []) {
      const stream = xObjects?.lookup(key);
      if (!(stream instanceof PDFRawStream)) continue;
      const dict = stream.dict;
      const filter = filterOf(dict);
      images.push({
        width: numberOf(dict.get(PDFName.of("Width"))),
        height: numberOf(dict.get(PDFName.of("Height"))),
        colorSpace: nameOf(dict.get(PDFName.of("ColorSpace"))),
        filter,
        data: filter === "FlateDecode" ? decodePDFRawStream(stream).decode() : stream.contents,
      });
    }
    return {
      width,
      height,
      xObjectCount: xObjects?.keys().length ?? 0,
      images,
      operators: contentText(page.node.Contents())
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    };
  });
}

/** `true` si `needle` aparece como subsecuencia contigua en `haystack`. */
export function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}
