/**
 * Envoltorio de `utif2` para los tests (se usa dentro de `vi.mock("utif2", …)`):
 * delega en la librería real y registra qué se llamó y en qué orden, sin
 * cambiar su comportamiento.
 */

import type * as UtifTypes from "utif2";

export interface UtifLog {
  /** Orden de las llamadas: "decodeImage" y "toRGBA8", con el índice del IFD. */
  readonly calls: Array<{ readonly name: "decodeImage" | "toRGBA8"; readonly width: number }>;
  /** Por cada `decodeImage`: si los IFD anteriores ya habían soltado sus bytes. */
  readonly previousReleased: boolean[];
  toRGBA8Count: number;
}

export const utifLog: UtifLog = { calls: [], previousReleased: [], toRGBA8Count: 0 };

export function resetUtifLog(): void {
  utifLog.calls.length = 0;
  utifLog.previousReleased.length = 0;
  utifLog.toRGBA8Count = 0;
}

type UtifApi = typeof UtifTypes;

export function wrapUtif(actualModule: UtifApi): UtifApi & { readonly default: UtifApi } {
  const real: UtifApi = (actualModule as UtifApi & { default?: UtifApi }).default ?? actualModule;
  const decoded: Array<UtifTypes.IFD> = [];
  const wrapped: UtifApi = {
    ...real,
    decode: (buffer) => {
      decoded.length = 0;
      return real.decode(buffer);
    },
    decodeImage: (buffer, ifd) => {
      utifLog.previousReleased.push(decoded.every((earlier) => earlier.data.length === 0));
      decoded.push(ifd);
      utifLog.calls.push({ name: "decodeImage", width: ifd.width });
      real.decodeImage(buffer, ifd);
    },
    toRGBA8: (ifd) => {
      utifLog.toRGBA8Count += 1;
      utifLog.calls.push({ name: "toRGBA8", width: ifd.width });
      return real.toRGBA8(ifd);
    },
  };
  return { ...wrapped, default: wrapped };
}
