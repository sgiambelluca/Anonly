import { join } from "node:path";

import { PDFDocument } from "pdf-lib";

import { installBlobUrlTracker, liveBlobUrlCount } from "../e2e/support/blobUrlTracker.js";
import { captureDownload, expect, openApp, test } from "../e2e/support/electronApp.js";
import { rasterizeToScannedPdf } from "../e2e/support/scannedPdf.js";

import { startMemorySampling, samplesBetween, peakSumBytes } from "./support/memorySampler.js";
import { tabPdf, tabProfiles } from "./support/tabPdf.js";

// Sin demoras artificiales. Los eventos confirman que la exportación y el OCR
// estuvieron activos simultáneamente y pertenecen a documentos distintos.
test("exportación durante el OCR / overlap", async ({ page, electronApp, electronUserDataDir }) => {
  test.setTimeout(600_000);
  const pdf = await tabPdf(tabProfiles.dense);
  const scan = await rasterizeToScannedPdf(page, await tabPdf(tabProfiles.scan), 1.75);
  await installBlobUrlTracker(page);
  await openApp(page, "networkidle");
  await page.waitForFunction(() => !!globalThis.__anonlyCore);
  const timeline = await page.evaluateHandle(() => {
    const core = globalThis.__anonlyCore;
    if (!core) throw new Error("Falta el Core");
    const events: { event: string; id: string; at: number }[] = [];
    for (const [channel, event] of [
      ["pipeline", "DOCUMENT_IMPORTED"],
      ["pipeline", "PIPELINE_READY"],
      ["ocr", "OCR_PAGE_FINISHED"],
      ["ocr", "OCR_FINISHED"],
      ["export", "EXPORT_STARTED"],
      ["export", "EXPORT_FINISHED"],
    ] as const) {
      core.bus.on(channel, event, (p) => {
        events.push({ event, id: (p as { documentId: string }).documentId, at: Date.now() });
      });
    }
    return () => events;
  });
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  const sampler = startMemorySampling(electronApp);
  try {
    await page.locator('input[type="file"][multiple]').setInputFiles([
      { buffer: pdf, mimeType: "application/pdf", name: "informe.pdf" },
      { ...scan, name: "escaneo.pdf" },
    ]);
    await expect
      .poll(
        () => timeline.evaluate((read) => read().some((e) => e.event === "OCR_PAGE_FINISHED")),
        { timeout: 180000 },
      )
      .toBe(true);
    await expect(tabs.nth(1)).toBeDisabled();
    await page.getByRole("button", { name: "Exportar", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
    await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
    const link = dialog.getByRole("link", { name: "Descargar" });
    await expect(link).toHaveAttribute("download", "informe-anonimizado.pdf", { timeout: 120000 });
    const bytes = await captureDownload(
      electronApp,
      () => link.click(),
      join(electronUserDataDir, "informe.pdf"),
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(tabProfiles.dense.length);
    await dialog.getByRole("button", { name: "Listo" }).click();
    await expect(tabs.nth(1)).toBeEnabled({ timeout: 300000 });
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");

    const events = await timeline.evaluate((read) => read());
    const ids = (event: string) => events.filter((e) => e.event === event).map((e) => e.id);
    const imported = ids("DOCUMENT_IMPORTED");
    expect(new Set(imported).size).toBe(2);
    const ready = ids("PIPELINE_READY");
    expect(ready).toEqual(imported);
    expect(ids("EXPORT_STARTED")).toEqual([imported[0]]);
    expect(ids("EXPORT_FINISHED")).toEqual([imported[0]]);
    expect(ids("OCR_FINISHED")).toEqual([imported[1]]);
    const ocr = events.filter((e) => e.event === "OCR_PAGE_FINISHED" && e.id === imported[1]);
    expect(ocr).toHaveLength(tabProfiles.scan.length);
    function time(event: string) {
      const found = events.find((e) => e.event === event);
      if (!found) throw new Error("Falta el evento " + event);
      return found.at - sampler.startedAtMs;
    }
    const from = time("EXPORT_STARTED");
    const to = Math.min(time("EXPORT_FINISHED"), time("OCR_FINISHED"));
    expect(from).toBeGreaterThanOrEqual(time("OCR_PAGE_FINISHED"));
    expect(to).toBeGreaterThan(from);
    const samples = samplesBetween(sampler.samples, from, to);
    const mib = 1024 * 1024;
    console.log(
      JSON.stringify({
        profile: "overlap",
        phase: "analizados",
        ready: ready.length,
        ocrPages: ocr.length,
        overlapMs: to - from,
        overlapSamples: samples.length,
        overlapPeakMiB: samples.length ? Math.round(peakSumBytes(samples) / mib) : null,
        peakMiB: Math.round(peakSumBytes(sampler.samples) / mib),
      }),
    );
    for (let left = 1; left >= 0; left--) {
      await page.getByRole("button", { name: "Cerrar documento" }).click();
      await page
        .getByRole("dialog", { name: "Cerrar documento" })
        .getByRole("button", { name: "Cerrar documento" })
        .click();
      await expect(tabs).toHaveCount(left);
    }
    await expect.poll(() => liveBlobUrlCount(page), { timeout: 15000 }).toBe(0);
    console.log(
      JSON.stringify({
        profile: "overlap",
        phase: "cierre",
        ready: ready.length,
        urls: await liveBlobUrlCount(page),
      }),
    );
  } finally {
    sampler.stop();
    await timeline.dispose();
  }
});
