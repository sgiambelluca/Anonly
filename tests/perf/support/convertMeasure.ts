/**
 * Partes sin Electron del medidor de «Convertir archivos» (`convert-files.spec.ts`). Los documentos
 * reales entran solo por variable de entorno y salen como C1, C2…: ni la ruta, ni el nombre, ni el
 * texto llegan al informe.
 */
import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";

import type { WorkerJobEventAtMs } from "./memoryProfile.js";

const REAL_PREFIX = "ANONLY_REAL_DOC_C";

export interface ConvertCase {
  readonly id: string;
  readonly path: string;
}

/** `ANONLY_REAL_DOC_C1`, `…_C2`, en orden numérico. `only` deja algunos (`C1,C3`). */
export function realCases(env: NodeJS.ProcessEnv, only?: string): readonly ConvertCase[] {
  const wanted = only?.split(",").map((id) => id.trim());
  return Object.entries(env)
    .flatMap(([name, path]) => {
      const number = name.startsWith(REAL_PREFIX) ? name.slice(REAL_PREFIX.length) : "";
      return /^\d+$/.test(number) && path ? [{ id: `C${number}`, path }] : [];
    })
    .filter(({ id }) => wanted === undefined || wanted.includes(id))
    .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

/** Los resultados de un documento real no pueden quedar dentro del repo, ni ignorados por git. */
export function outsideRepo(directory: string, repo: string): string {
  const target = resolve(directory);
  const inside = relative(resolve(repo), target);
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside)))
    throw new Error("La carpeta de resultados tiene que estar fuera del repositorio.");
  return target;
}

export interface JobSummary {
  readonly count: number;
  /** La mayor cantidad en curso a la vez. */
  readonly peak: number;
  /** Tiempo con al menos uno en curso, sin contar dos veces los que se superponen. */
  readonly busyMs: number;
  /** La suma de lo que tardó cada uno: dos a la vez durante un segundo son dos segundos. */
  readonly workMs: number;
}

export function summarizeJobs(
  events: ReadonlyArray<WorkerJobEventAtMs>,
  fromMs: number,
  toMs: number,
): Readonly<Record<string, JobSummary>> {
  const byType = new Map<string, WorkerJobEventAtMs[]>();
  for (const event of events) {
    if (event.atMs < fromMs || event.atMs > toMs) continue;
    byType.set(event.type, [...(byType.get(event.type) ?? []), event]);
  }
  const summaries: Record<string, JobSummary> = {};
  for (const [type, list] of byType) {
    let running = 0;
    let since = fromMs;
    let previous = fromMs;
    let workMs = 0;
    let count = 0;
    let peak = 0;
    let busyMs = 0;
    for (const { atMs, delta } of [...list].sort((a, b) => a.atMs - b.atMs || a.delta - b.delta)) {
      workMs += running * (atMs - previous);
      previous = atMs;
      if (delta === 1) {
        count += 1;
        if (running === 0) since = atMs;
      } else if (running === 1) busyMs += atMs - since;
      running = Math.max(0, running + delta);
      peak = Math.max(peak, running);
    }
    if (running > 0) busyMs += toMs - since;
    workMs += running * (toMs - previous);
    summaries[type] = { count, peak, busyMs, workMs };
  }
  return summaries;
}

export interface TextFingerprint {
  readonly words: number;
  readonly sha256: string;
}

/** Para saber si un cambio alteró el resultado, sin guardar lo que dice. */
export function fingerprint(text: string): TextFingerprint {
  const words = text.split(/\s+/).filter((word) => word !== "");
  return {
    words: words.length,
    sha256: createHash("sha256").update(words.join(" ")).digest("hex"),
  };
}

export function median(values: ReadonlyArray<number>): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle];
  if (high === undefined) return null;
  return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] ?? high) + high) / 2;
}
