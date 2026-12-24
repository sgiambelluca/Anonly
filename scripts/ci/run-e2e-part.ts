/**
 * Corre una de las partes en que la CI divide los E2E: `run-e2e-part.ts 1/3`.
 *
 * El `--shard` de Playwright reparte por cantidad de tests, y una mitad tardaba
 * más del doble que la otra. Acá se reparte por lo que tarda cada archivo
 * (`e2e-durations.json`). Los números solo equilibran: un archivo que no figura
 * corre igual, con la duración media. Para actualizarlos, correr los E2E con
 * `--reporter=json` y anotar los segundos de cada uno.
 */

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Tiene su propio job (`playwright.electron.config.ts`, `testIgnore`). */
const OWN_JOB = "export-verification.spec.ts";

/** De mayor a menor, cada archivo va a la parte que hasta ahí tarda menos. */
export function splitByDuration(
  files: readonly string[],
  seconds: Readonly<Record<string, number>>,
  parts: number,
): readonly (readonly string[])[] {
  const known = Object.values(seconds);
  const typical = known.length === 0 ? 1 : known.reduce((sum, n) => sum + n, 0) / known.length;
  const cost = (file: string): number => seconds[file] ?? typical;
  const result = Array.from({ length: parts }, () => ({ total: 0, files: [] as string[] }));
  // El nombre desempata: cada máquina tiene que llegar al mismo reparto.
  const sorted = [...files].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1));
  for (const file of sorted) {
    const lightest = result.reduce((best, part) => (part.total < best.total ? part : best));
    lightest.total += cost(file);
    lightest.files.push(file);
  }
  return result.map((part) => part.files);
}

function main(argument: string | undefined): number {
  const match = /^(\d+)\/(\d+)$/.exec(argument ?? "");
  const [part, parts] = [Number(match?.[1]), Number(match?.[2])];
  if (match === null || part < 1 || part > parts) {
    console.error("Uso: run-e2e-part.ts <parte>/<total>, por ejemplo 1/3.");
    return 2;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "../..");
  const files = readdirSync(join(root, "tests/e2e")).filter(
    (name) => name.endsWith(".spec.ts") && name !== OWN_JOB,
  );
  const seconds = JSON.parse(readFileSync(join(here, "e2e-durations.json"), "utf8")) as Record<
    string,
    number
  >;
  const mine = splitByDuration(files, seconds, parts)[part - 1] ?? [];
  if (mine.length === 0) {
    // Sin filtros, Playwright correría todo.
    console.error("A esta parte no le toca ningún archivo: hay más partes que archivos.");
    return 2;
  }
  const environment = { ...process.env };
  delete environment.TSX_TSCONFIG_PATH;
  const windows = process.platform === "win32";
  const result = spawnSync(
    windows ? "pnpm.cmd" : "pnpm",
    ["test:e2e", ...mine.map((file) => `tests/e2e/${file}`)],
    { cwd: root, env: environment, stdio: "inherit", shell: windows },
  );
  if (result.error !== undefined) console.error(result.error.message);
  return result.status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv[2]);
}
