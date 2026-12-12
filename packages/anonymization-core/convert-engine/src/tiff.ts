/**
 * TIFF con `utif2` (`core/Convert_Engine.md` §6.3, ADR-239 §4).
 *
 * `utif2` decodifica las compresiones de escáner (G3, G4, LZW, PackBits,
 * Deflate, JPEG-en-TIFF…) pero **no** aplica la orientación (etiqueta 274), y
 * su conversión de CMYK a RGBA (`toRGBA8`, photometric 5) busca `window`, que
 * en un Worker no existe. Por eso:
 *
 * - RGB, gris, paleta y 1 bit pasan por `UTIF.toRGBA8`;
 * - el CMYK lo convierte este módulo, con la fórmula simple sin ICC
 *   (`R = 255 × (1 − C) × (1 − K)` y análogos), sin llamar a `toRGBA8`;
 * - la orientación la aplica el motor (`pixels.ts`).
 *
 * Nunca se crea un `window` global en el Worker.
 */

import * as UtifModule from "utif2";
import type { IFD } from "utif2";

import type { ImageOrientation } from "./image-headers.js";
import { applyOrientation, rgbaToRaster, type Raster } from "./pixels.js";

export type TiffIfd = IFD;

type UtifApi = typeof UtifModule;

/**
 * `utif2` es CommonJS con `module.exports = UTIF`: según el empaquetador, sus
 * funciones llegan como export con nombre o colgadas de `default`.
 */
function resolveUtif(): UtifApi {
  const candidate = UtifModule as UtifApi & { readonly default?: UtifApi };
  return typeof candidate.decode === "function" ? candidate : (candidate.default ?? candidate);
}

/** Primer valor numérico de una etiqueta (`t262`, `t277`…) de un IFD de `utif2`. */
function tagNumber(ifd: IFD, tag: number): number | undefined {
  const value = ifd[`t${tag}`];
  if (Array.isArray(value)) {
    const first: unknown = value[0];
    return typeof first === "number" ? first : undefined;
  }
  return typeof value === "number" ? value : undefined;
}

/** Los IFD de la cadena principal, en orden. Solo lee etiquetas: no descomprime nada. */
export function readTiffIfds(buffer: ArrayBuffer): ReadonlyArray<IFD> {
  return resolveUtif().decode(buffer);
}

const PHOTOMETRIC_RGB = 2;
const PHOTOMETRIC_CMYK = 5;

/**
 * Compresiones que `utif2` descomprime de verdad: sin ninguna, CCITT (RLE, G3,
 * G4), LZW, JPEG, Deflate y PackBits. Con cualquier otra deja los bytes en
 * cero **sin avisar** y saldría una página negra: hay que rechazarla antes.
 */
const SUPPORTED_COMPRESSIONS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 7, 8, 32773, 32946]);

/** Interpretaciones de color que `toRGBA8` convierte: gris (0 y 1), RGB (2), paleta (3) y CMYK (5, lo hace este módulo). */
const SUPPORTED_PHOTOMETRICS: ReadonlySet<number> = new Set([0, 1, 2, 3, 5]);

function assertReadableVariant(ifd: IFD): void {
  const compression = tagNumber(ifd, 259) ?? 1;
  if (!SUPPORTED_COMPRESSIONS.has(compression)) {
    throw new Error(`Compresión de TIFF no soportada (${compression}).`);
  }
  // Una imagen en planos separados (PlanarConfiguration 2) saldría con los canales mezclados.
  if ((tagNumber(ifd, 284) ?? 1) !== 1) throw new Error("TIFF en planos separados no soportado.");
}

/** CMYK de 8 bits por canal a RGBA opaco, sin ICC. */
function cmykToRgba(ifd: IFD, data: Uint8Array, width: number, height: number): Uint8Array {
  const samples = tagNumber(ifd, 277) ?? 4;
  const bits = tagNumber(ifd, 258) ?? 8;
  if (samples < 4 || bits !== 8) throw new Error("CMYK de TIFF no soportado.");
  const pixels = width * height;
  if (data.length < pixels * samples) throw new Error("TIFF CMYK con datos incompletos.");
  const rgba = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i += 1) {
    const from = i * samples;
    const k = 1 - (data[from + 3] ?? 0) / 255;
    const to = i * 4;
    rgba[to] = Math.round(255 * (1 - (data[from] ?? 0) / 255) * k);
    rgba[to + 1] = Math.round(255 * (1 - (data[from + 1] ?? 0) / 255) * k);
    rgba[to + 2] = Math.round(255 * (1 - (data[from + 2] ?? 0) / 255) * k);
    rgba[to + 3] = 255;
  }
  return rgba;
}

/**
 * Aplana sobre blanco el alfa de un RGB con muestra extra (etiqueta 338):
 * 1 = alfa asociado (premultiplicado), 2 = no asociado. Con 0 («sin
 * especificar») el cuarto canal no es transparencia y se lo ignora.
 */
function flattenAlpha(rgba: Uint8Array, extraSamples: number | undefined): void {
  const associated = extraSamples === 1;
  const unassociated = extraSamples === 2;
  for (let at = 0; at < rgba.length; at += 4) {
    const alpha = rgba[at + 3] ?? 255;
    if (associated || unassociated) {
      for (let c = 0; c < 3; c += 1) {
        const value = rgba[at + c] ?? 0;
        rgba[at + c] = associated
          ? Math.min(255, value + (255 - alpha))
          : Math.round((value * alpha + 255 * (255 - alpha)) / 255);
      }
    }
    rgba[at + 3] = 255;
  }
}

/**
 * Decodifica una página y la devuelve como raster gris o RGB sobre blanco, con
 * la orientación del archivo ya aplicada. Libera los bytes descomprimidos del
 * IFD al terminar. Lanza ante cualquier variante que `utif2` no lee.
 */
export function decodeTiffPage(
  buffer: ArrayBuffer,
  ifd: IFD,
  orientation: ImageOrientation | undefined,
): Raster {
  const utif = resolveUtif();
  try {
    assertReadableVariant(ifd);
    utif.decodeImage(buffer, ifd);
    const data: unknown = ifd.data;
    const width: unknown = ifd.width;
    const height: unknown = ifd.height;
    if (
      !(data instanceof Uint8Array) ||
      data.length === 0 ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      !(width >= 1) ||
      !(height >= 1)
    ) {
      throw new Error("TIFF sin datos de imagen.");
    }
    // `decodeImage` ya pasó un JPEG-en-TIFF de YCbCr (6) a RGB (2).
    const photometric =
      tagNumber(ifd, 262) ?? ((tagNumber(ifd, 258) ?? 1) === 1 ? 0 : PHOTOMETRIC_RGB);
    if (!SUPPORTED_PHOTOMETRICS.has(photometric)) {
      throw new Error(`Interpretación de color de TIFF no soportada (${photometric}).`);
    }
    let rgba: Uint8Array;
    if (photometric === PHOTOMETRIC_CMYK) {
      rgba = cmykToRgba(ifd, data, width, height);
    } else {
      rgba = utif.toRGBA8(ifd);
      if (photometric === PHOTOMETRIC_RGB && (tagNumber(ifd, 277) ?? 3) >= 4) {
        flattenAlpha(rgba, tagNumber(ifd, 338));
      }
    }
    const raster = rgbaToRaster(rgba, width, height);
    return applyOrientation(raster, orientation ?? 1);
  } finally {
    ifd.data = new Uint8Array(0);
  }
}
