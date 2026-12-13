/**
 * Copia `zeta.js` y `zetaHelper.js` de `zetajs` 1.2.0 a `public/lowa/`
 * (ADR-248 §2), junto a `office-host.js` y a los archivos de LibreOffice.
 *
 * Los dos corren **dentro del hilo de LibreOffice**, así que no van
 * empaquetados con el resto: se sirven tal cual desde `officeAssetsBase`
 * (`app://`), nunca desde un CDN. Los bytes salen de `node_modules/zetajs`,
 * una dependencia ya pinneada por `pnpm-lock.yaml`: no pasan por
 * `assets.lock.json` ni se commitean (`public/lowa/` está en `.gitignore`).
 *
 * El origen se resuelve con `createRequire` sobre el `exports` del paquete,
 * nunca con una ruta literal a `node_modules/.pnpm/...` (mismo criterio que
 * `copy-pdfjs-assets.ts`). Idempotente: no recopia lo que ya tiene el mismo
 * tamaño.
 */
import { copyFile, mkdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Los archivos de `zetajs` que el build copia, por su subpath de `exports`. */
export const ZETAJS_FILES = ["zetajs/zeta.js", "zetajs/zetaHelper.js"] as const;

export interface CopyZetajsOutcome {
  readonly copied: number;
  readonly skipped: number;
}

export async function copyZetajsAssets(destDir: string): Promise<CopyZetajsOutcome> {
  await mkdir(destDir, { recursive: true });
  let copied = 0;
  let skipped = 0;
  for (const specifier of ZETAJS_FILES) {
    const source = require.resolve(specifier);
    const dest = join(destDir, basename(source));
    const [from, to] = await Promise.all([stat(source), stat(dest).catch(() => null)]);
    if (to !== null && to.size === from.size) {
      skipped += 1;
      continue;
    }
    await copyFile(source, dest);
    copied += 1;
  }
  return { copied, skipped };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outcome = await copyZetajsAssets(join(APP_ROOT, "public", "lowa"));
  process.stdout.write(
    `zetajs: ${String(outcome.copied)} copiados, ${String(outcome.skipped)} ya estaban\n`,
  );
}
