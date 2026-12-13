import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

/**
 * Arma los tres scripts propios que corren junto a LibreOffice (ADR-240 §2,
 * ADR-248 §2, `core/Convert_Engine.md` §6.4). Cada uno se arma con un `--mode`:
 *
 * - `host` (por defecto): `office-host.js`, el Worker **clásico** anidado donde
 *   corre LibreOffice. `soffice.js` es un script clásico de Emscripten y se
 *   carga con `importScripts`, que un Worker de módulo no tiene: por eso no pasa
 *   por el build principal (`worker.format: "es"`) y sale como un script IIFE.
 * - `thread`: `office-thread.js`, el módulo que corre dentro del hilo de
 *   LibreOffice y habla UNO. Sin imports estáticos: `zetaHelper.js` lo cargó antes.
 * - `wrap`: `office-thread-wrap.js`, el script que envuelve el hilo. Es el
 *   `threadWrapScript` de `zetaHelper.js`, que allí es una URL `data:` que la CSP
 *   bloquea; acá es un archivo del mismo origen.
 *
 * Los tres caen en `public/lowa/`, junto a los archivos de LibreOffice que baja
 * `pnpm assets:mirror` y a `zeta.js` y `zetaHelper.js` que copia
 * `scripts/copy-zetajs-assets.ts`, para que se sirvan desde el origen propio
 * (`officeAssetsBase`, nunca un CDN). Nada de esto se commitea: `public/lowa/`
 * está en `.gitignore`.
 *
 * Lo corren `predev` y `prebuild` (`package.json`). No suma ninguna dependencia:
 * es el mismo Vite del resto de la app.
 */
interface OfficeBundle {
  readonly source: string;
  readonly fileName: string;
  readonly format: "iife" | "es";
  readonly name: string;
}

const BUNDLES: Readonly<Record<string, OfficeBundle>> = {
  host: {
    source: "office-host.ts",
    fileName: "office-host.js",
    format: "iife",
    name: "AnonlyOfficeHost",
  },
  thread: {
    source: "office-thread.ts",
    fileName: "office-thread.js",
    format: "es",
    name: "AnonlyOfficeThread",
  },
  wrap: {
    source: "office-thread-wrap.ts",
    fileName: "office-thread-wrap.js",
    format: "iife",
    name: "AnonlyOfficeThreadWrap",
  },
};

export default defineConfig(({ mode }) => {
  const bundle = BUNDLES[mode] ?? BUNDLES["host"];
  if (bundle === undefined) throw new Error("falta el bundle del host de LibreOffice");
  return {
    publicDir: false,
    build: {
      target: "es2022",
      outDir: "public/lowa",
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: fileURLToPath(
          new URL(
            `../../packages/anonymization-core/convert-engine/src/office-host/${bundle.source}`,
            import.meta.url,
          ),
        ),
        formats: [bundle.format],
        name: bundle.name,
        fileName: () => bundle.fileName,
      },
    },
  };
});
