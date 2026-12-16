/**
 * Genera `export-1.1-baseline.pdf`: el export de la 1.1, armado con `pdf-lib`
 * 1.17.1 y con exactamente las llamadas que hacía el ensamblador del Export
 * Engine antes de pasar al fork (`worker/assembler.ts` de la 1.1: `embedJpg` o
 * `embedPng`, `addPage`, `drawImage`, los setters de metadata y
 * `save({ useObjectStreams: true })`).
 *
 * Es el archivo contra el que compara el test `pdf-image without pdfA exports
 * exactly as before` (ADR-246 §6, `Export_Engine.md` §13 caso 51). `pdf-lib`
 * 1.17.1 sigue como devDependency de la raíz justamente para esto (ADR-246 §1).
 *
 * Uso: `pnpm tsx tests/fixtures/generate-export-baseline.ts`
 *
 * Solo hay que volver a correrlo si cambian las imágenes de
 * `export-engine/src/__tests__/fixtures/baseline-images.ts`.
 */
import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PDFDocument } from "pdf-lib";

import {
  baselineJpeg,
  baselinePng,
  EXPORT_BASELINE_PAGES,
  EXPORT_BASELINE_TITLE,
} from "../../packages/anonymization-core/export-engine/src/__tests__/fixtures/baseline-images.js";

const FIXTURE_DIR = resolve(dirname(fileURLToPath(import.meta.url)));

export async function generateExport11Baseline(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  for (const page of EXPORT_BASELINE_PAGES) {
    const image =
      page.format === "jpeg"
        ? await pdfDoc.embedJpg(baselineJpeg())
        : await pdfDoc.embedPng(baselinePng());
    const pdfPage = pdfDoc.addPage([page.widthPt, page.heightPt]);
    pdfPage.drawImage(image, { x: 0, y: 0, width: page.widthPt, height: page.heightPt });
  }
  pdfDoc.setProducer("Anonly");
  pdfDoc.setCreator("Anonly");
  pdfDoc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  pdfDoc.setTitle(EXPORT_BASELINE_TITLE);
  return pdfDoc.save({ useObjectStreams: true });
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const bytes = await generateExport11Baseline();
  await writeFile(resolve(FIXTURE_DIR, "export-1.1-baseline.pdf"), bytes);
  process.stdout.write(`export-1.1-baseline.pdf (${bytes.length} bytes)\n`);
}
