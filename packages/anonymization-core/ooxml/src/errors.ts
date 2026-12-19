/**
 * Errores del paquete (`core/OOXML.md` §11). El mensaje nunca lleva texto del
 * documento, nombres de partes del usuario ni valores: el motor que llama
 * decide qué hace con el `reason`.
 */

export type OoxmlErrorReason = "zip" | "xml" | "structure" | "alignment";

export class OoxmlError extends Error {
  readonly reason: OoxmlErrorReason;

  constructor(reason: OoxmlErrorReason, message: string) {
    super(message);
    this.name = "OoxmlError";
    this.reason = reason;
  }
}
