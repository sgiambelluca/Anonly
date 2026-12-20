import { freemem } from "node:os";
import { setTimeout as settle } from "node:timers/promises";

import type { IPipelineOrchestrator } from "@anonly/anonymization-core";
import type { Page } from "@playwright/test";

import { installBlobUrlTracker, liveBlobUrlCount } from "../e2e/support/blobUrlTracker.js";
import { expect, openApp, test } from "../e2e/support/electronApp.js";
import { rasterizeToScannedPdf } from "../e2e/support/scannedPdf.js";
import { officeMime, wordFile } from "../fixtures/office.js";

import { connectCdpTargetSnapshotter } from "./support/cdpHeap.js";
import { peakSumBytes, startMemorySampling } from "./support/memorySampler.js";
import { tabLines, tabPdf, tabProfiles, tabText } from "./support/tabPdf.js";

const MiB = 1024 * 1024;
const limit = Number(process.env.ANONLY_TAB_LIMIT ?? 20);
const checkpoints = [1, 3, 5, 10, 20].filter((n) => n <= limit);
if (!checkpoints.includes(limit)) throw new Error("ANONLY_TAB_LIMIT debe ser 1, 3, 5, 10 o 20");

const imageCharacters = 1660;
const profiles = { ...tabProfiles, word: tabProfiles.dense, image: [imageCharacters] };

async function sampleFile(page: Page, profile: string, lengths: number[]) {
  if (profile === "word") {
    return {
      extension: "docx",
      mimeType: officeMime.docx,
      buffer: Buffer.from(await wordFile(lengths.map(tabText))),
    };
  }
  if (profile === "image") {
    const png = await page.evaluate(
      (lines) => {
        const canvas = document.createElement("canvas");
        canvas.width = 2380;
        canvas.height = 3368;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Sin canvas");
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "black";
        ctx.font = "48px Arial";
        lines.forEach((line, i) => ctx.fillText(line, 140, 188 + 60 * i));
        return canvas.toDataURL("image/png").split(",")[1];
      },
      tabLines(imageCharacters, 0),
    );
    if (!png) throw new Error("No se generó la imagen");
    return { extension: "png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
  }
  const source = await tabPdf(lengths);
  const buffer =
    profile === "scan" ? (await rasterizeToScannedPdf(page, source, 1.75)).buffer : source;
  return { extension: "pdf", mimeType: "application/pdf", buffer };
}

// Control optativo. El mismo build y los mismos archivos, con el render
// anticipado de todas las pestañas y sin descarga de los PDF del motor.
// La intervención se limita a la instancia de prueba de Electron.
const eagerControl = process.env.ANONLY_TAB_EAGER_CONTROL === "1";

async function useEagerPreviews(page: Page) {
  await page.evaluate(() => {
    const core = globalThis.__anonlyCore;
    if (!core || !("orchestrator" in core)) throw new Error("Falta el orquestador");
    const api = core.orchestrator as IPipelineOrchestrator;
    const load = api.importDocument.bind(api);
    api.importDocument = (input) => load({ ...input, deferPreview: false });
    api.suspendPreview = () => Promise.resolve();
  });
}

for (const [profile, lengths] of Object.entries(profiles)) {
  test("memoria de pestañas / " + profile, async ({ page, electronApp, electronUserDataDir }) => {
    test.setTimeout(3_600_000);
    // Antes de instrumentar y recargar la ventana. El tiempo de generar la
    // muestra queda fuera de la medición. Comparar solo dentro del mismo perfil.
    const { buffer, extension, mimeType } = await sampleFile(page, profile, lengths);
    await installBlobUrlTracker(page);
    await openApp(page, "networkidle");
    // El selector de vista original/anonimizada también es un tablist.
    const bar = page.getByRole("tablist", { name: "Documentos", exact: true });
    const tabs = bar.getByRole("tab");
    await page.waitForFunction(() => !!globalThis.__anonlyCore);
    if (eagerControl) await useEagerPreviews(page);
    const counters = await page.evaluateHandle(() => {
      const core = globalThis.__anonlyCore;
      if (!core) throw new Error("Falta el Core de prueba");
      const ready = new Set<string>();
      const previews = new Map<string, string>();
      let ocrPages = 0;
      let pages = 0;
      core.bus.on("pipeline", "PIPELINE_READY", (p) =>
        ready.add((p as { documentId: string }).documentId),
      );
      core.bus.on("pdf", "DOCUMENT_PARSED", (p) => {
        pages += (p as { pageCount: number }).pageCount;
      });
      core.bus.on("ocr", "OCR_PAGE_FINISHED", () => {
        ocrPages++;
      });
      core.bus.on("render", "PREVIEW_UPDATED", (p) => {
        const { documentId, canvasBlobUrl } = p as { documentId: string; canvasBlobUrl: string };
        previews.set(canvasBlobUrl, documentId);
      });
      return () => {
        const visible = new Set<string>();
        for (const [url, id] of previews) {
          if (window.__anonlyLiveBlobUrls?.has(url)) visible.add(id);
          else previews.delete(url);
        }
        return { ready: ready.size, pages, ocrPages, withPreviews: visible.size };
      };
    });
    const snapshotter = await connectCdpTargetSnapshotter(electronUserDataDir);
    const sampler = startMemorySampling(electronApp);
    let start = 0;
    const report = async (count: number, phase: string) => {
      const stats = await counters.evaluate((read) => read());
      expect(stats.ready).toBe(phase === "cierre" ? limit : count);
      if (phase === "sin visitas") expect(stats.withPreviews).toBe(eagerControl ? count : 1);
      if (!eagerControl && phase === "reposo") expect(stats.withPreviews).toBeLessThanOrEqual(2);
      const sample = await sampler.sampleOnce();
      const peak = peakSumBytes(sampler.samples.slice(start));
      // Primero el RSS natural. ADR-159: en reposo medir por separado el
      // heap de la página tras GC. No suma los workers ni los bytes externos.
      const heap =
        phase === "sin visitas" || phase === "reposo" || phase === "cierre"
          ? (await snapshotter.snapshotHeapByTarget()).find((target) => target.type === "page")
          : undefined;
      start = sampler.samples.length;
      console.log(
        JSON.stringify({
          profile,
          eagerControl,
          count,
          phase,
          ...stats,
          elapsedMs: sample.atMs,
          peakMiB: Math.round(peak / MiB),
          rssMiB: Math.round(sample.sumWorkingSetSizeBytes / MiB),
          pageHeapMiB:
            heap?.usedSizeBytes === undefined
              ? null
              : Math.round((heap.usedSizeBytes / MiB) * 10) / 10,
          pageBuffersMiB:
            heap?.backingStorageSizeBytes === undefined
              ? null
              : Math.round((heap.backingStorageSizeBytes / MiB) * 10) / 10,
          freeMiB: Math.round(freemem() / MiB),
          urls: await liveBlobUrlCount(page),
        }),
      );
    };
    try {
      await report(0, "inicio");
      let previous = 0;
      for (const n of checkpoints) {
        if (freemem() < 3400 * MiB)
          throw new Error("Se interrumpió la tanda por memoria disponible baja");
        const files = Array.from({ length: n - previous }, (_, i) => ({
          name: "prueba-" + (previous + i + 1) + "." + extension,
          mimeType,
          buffer,
        }));
        await page.locator('input[type="file"][multiple]').setInputFiles(files);
        if (n === 1)
          await page
            .getByRole("button", { name: "Agregar documentos" })
            .waitFor({ timeout: 300000 });
        else
          await expect(bar.locator('[role="tab"]:enabled')).toHaveCount(n, {
            timeout: 1_800_000,
          });
        await settle(2200);
        await report(n, "analizados");
        // Comparar los dos extremos antes de visitar otras pestañas, dejando
        // vencer en ambos el plazo de inactividad del modelo de NER (15 s).
        if (n === 1 || n === limit) {
          await settle(18000);
          await report(n, "sin visitas");
        }
        previous = n;
      }
      for (const index of [1, 2, 3, 4, 0].filter((i) => limit > 1 && i < limit)) {
        await tabs.nth(index).click();
        await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
        await expect(
          page.getByRole("img", { name: "Página 1, original", exact: true }),
        ).toBeVisible({ timeout: 30000 });
      }
      await settle(18000);
      await report(limit, "reposo");
      for (let left = limit - 1; left >= 0; left--) {
        await page.getByRole("button", { name: "Cerrar documento" }).click();
        await page
          .getByRole("dialog", { name: "Cerrar documento" })
          .getByRole("button", { name: "Cerrar documento" })
          .click();
        await expect(tabs).toHaveCount(left);
      }
      await expect.poll(() => liveBlobUrlCount(page), { timeout: 15000 }).toBe(0);
      await settle(3000);
      await report(0, "cierre");
    } finally {
      sampler.stop();
      snapshotter.close();
      await counters.dispose();
    }
  });
}
