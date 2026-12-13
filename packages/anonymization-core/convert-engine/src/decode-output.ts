/**
 * Decoders del resultado que cruzó un Worker (ADR-055, `Code_Standards.md` §7):
 * el `COMPLETED.result` es `unknown` a nivel de transporte, así que quien
 * conoce el contrato escribe el guard y lo invoca el consumidor real, que acá
 * es el façade. Nunca devuelve un default en silencio: ante una forma que no
 * reconoce, lanza `InvalidInputError`.
 */

import { InvalidInputError } from "@anonly/shared";

import type { ConvertOfficeOutput, ConvertOutput, DecryptOfficeOutput } from "./convert.types.js";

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

/** El resultado de `decrypt-office`: el paquete OOXML en claro (ADR-242 §1). */
export function decodeDecryptOfficeOutput(value: unknown): DecryptOfficeOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de decrypt-office no es un objeto.");
  }
  const candidate = value as { readonly package?: unknown };
  if (!isArrayBuffer(candidate.package) || candidate.package.byteLength === 0) {
    throw new InvalidInputError("El resultado de decrypt-office no trae un `package` válido.");
  }
  return { package: candidate.package };
}

/**
 * El resultado de `convert-office`: el mismo `ConvertOutput` de ADR-239
 * (ADR-240 §2). ADR-243 le suma los campos del Word limpio.
 */
export function decodeConvertOfficeOutput(value: unknown): ConvertOfficeOutput {
  if (typeof value !== "object" || value === null) {
    throw new InvalidInputError("El resultado de convert-office no es un objeto.");
  }
  const candidate = value as { readonly pdf?: unknown; readonly pageCount?: unknown };
  if (!isArrayBuffer(candidate.pdf) || candidate.pdf.byteLength === 0) {
    throw new InvalidInputError("El resultado de convert-office no trae un `pdf` válido.");
  }
  if (
    typeof candidate.pageCount !== "number" ||
    !Number.isInteger(candidate.pageCount) ||
    candidate.pageCount < 1
  ) {
    throw new InvalidInputError("El resultado de convert-office no trae un `pageCount` válido.");
  }
  return { pdf: candidate.pdf, pageCount: candidate.pageCount };
}
