/** Una búsqueda, con su worker: se crea, responde y se cierra (ADR-273 §5). */

import type { DoubtfulWord, ReadPage } from "./doubtfulWords.js";
import type { SpellingAnswer, SpellingRequest } from "./spelling.worker.js";

/** Rechaza si el worker falla o si se cancela. */
export function searchDoubtful(
  files: ReadonlyArray<readonly ReadPage[]>,
  signal: AbortSignal,
): Promise<ReadonlyArray<readonly DoubtfulWord[]>> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./spelling.worker.ts", import.meta.url), {
      type: "module",
      name: "spelling",
    });
    const finish = (): void => {
      worker.terminate();
      signal.removeEventListener("abort", fail);
    };
    const fail = (): void => {
      finish();
      reject(new Error("No se pudieron buscar las palabras dudosas."));
    };
    worker.addEventListener("message", ({ data }: MessageEvent<SpellingAnswer>) => {
      finish();
      resolve(data.found);
    });
    worker.addEventListener("error", fail);
    signal.addEventListener("abort", fail);
    if (signal.aborted) return fail();
    const request: SpellingRequest = { files };
    worker.postMessage(request);
  });
}
