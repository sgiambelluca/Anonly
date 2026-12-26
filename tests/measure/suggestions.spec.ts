/**
 * Guarda lo que Regex y NER detectan en el corpus de sugerencias
 * (`tests/quality/suggestions/corpus.ts`). `replay.ts` lo pasa
 * después por el agrupador y mide los «?», sin volver a correr el modelo.
 *
 *   MEASURE_LABEL=antes pnpm test:measure suggestions
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { CORPUS } from "../quality/suggestions/corpus.js";
import { layoutDocument } from "../quality/suggestions/layout.js";

import { measureOne, scanMode } from "./measure-document.js";

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../.measure");

test("detecciones del corpus de sugerencias", async ({ page }) => {
  const results: Array<{ readonly documentId: string; readonly occurrences: unknown }> = [];
  for (const document of CORPUS) {
    const { pdf } = await layoutDocument(document);
    const measured = await measureOne(page, document.id, new Uint8Array(pdf).buffer);
    expect(measured.ok, document.id).toBe(true);
    results.push({ documentId: document.id, occurrences: measured.occurrences });
  }
  await mkdir(OUT_DIR, { recursive: true });
  const label = process.env.MEASURE_LABEL ?? (scanMode() ? "escaneado" : "texto");
  await writeFile(resolve(OUT_DIR, `sugerencias-${label}.json`), JSON.stringify(results, null, 2));
});
