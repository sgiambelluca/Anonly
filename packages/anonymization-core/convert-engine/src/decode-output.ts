/**
 * Decoders del resultado que cruzó un Worker (ADR-055, `Code_Standards.md` §7):
 * el `COMPLETED.result` es `unknown` a nivel de transporte, así que quien
 * conoce el contrato escribe el guard y lo invoca el consumidor real, que acá
 * es el façade. Nunca devuelve un default en silencio: ante una forma que no
 * reconoce, lanza `InvalidInputError`.
 */

import { InvalidInputError } from "@anonly/shared";

import type { ConvertOutput } from "./convert.types.js";

export function isArrayBuffer(value: unknown): value is ArrayBuffer {
  // `instanceof` falla entre realms (un resultado que cruzó un Worker).
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

export function decodeConvertOutput(value: unknown): ConvertOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de convert-image no es un objeto.");
  }
  const candidate = value as { readonly pdf?: unknown; readonly pageCount?: unknown };
  if (!isArrayBuffer(candidate.pdf) || candidate.pdf.byteLength === 0) {
    throw new InvalidInputError("El resultado de convert-image no trae un `pdf` válido.");
  }
  if (
    typeof candidate.pageCount !== "number" ||
    !Number.isInteger(candidate.pageCount) ||
    candidate.pageCount < 1
  ) {
    throw new InvalidInputError("El resultado de convert-image no trae un `pageCount` válido.");
  }
  return { pdf: candidate.pdf, pageCount: candidate.pageCount };
}
