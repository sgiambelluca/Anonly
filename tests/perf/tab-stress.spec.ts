/** ADR-252/253/255. Reutiliza la misma ventana y el mismo Core entre tandas. */
import { join } from "node:path";

import type { Page } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { installBlobUrlTracker, liveBlobUrlCount } from "../e2e/support/blobUrlTracker.js";
import { captureDownload, expect, openApp, test } from "../e2e/support/electronApp.js";
import { rasterizeToScannedPdf } from "../e2e/support/scannedPdf.js";

import { connectCdpTargetSnapshotter } from "./support/cdpHeap.js";
import { startMemorySampling, peakSumBytes } from "./support/memorySampler.js";
import { tabProfiles, tabPdf } from "./support/tabPdf.js";

type Tab = { id: string };
type Queue = {
  state(): {
    tabs: Tab[];
    running: Tab | null;
    pausedAnalysis: Tab | null;
    pending: unknown[];
    selected: Tab | null;
  };
  pauseAnalysis(t: Tab, pause: boolean): boolean;
  movePendingDocument(a: Tab, b: Tab): boolean;
  cancelQueuedDocument(a: Tab): boolean;
  closeTab(t: Tab): void;
};
type Core = {
  orchestrator: {
    waitWhilePaused(id: string): Promise<void>;
    documents: Map<string, object>;
    retainedInputs: Map<string, { buffer: ArrayBuffer }>;
  };
  bus: {
    on(
      channel: string,
      event: string,
      cb: (p: { documentId: string; pageIndex: number }) => void,
    ): void;
  };
};

async function observe(page: Page, mode: "ner" | "ocr") {
  return page.evaluateHandle((mode) => {
    const { __anonlyQueue: q, __anonlyCore: core } = globalThis as unknown as {
      __anonlyQueue: Queue;
      __anonlyCore: Core;
    };
    const orc = core.orchestrator;
    // Guardar solo referencias débiles. El vaciado de los mapas no prueba
    // por sí solo que ninguna otra parte de la app conserve los documentos.
    const trackedTabs: WeakRef<Tab>[] = [];
    const trackedDocs: WeakRef<object>[] = [];
    const trackedBuffers: WeakRef<ArrayBuffer>[] = [];
    const trackDocument = (id: string) => {
      const doc = orc.documents.get(id);
      const input = orc.retainedInputs.get(id);
      if (doc) trackedDocs.push(new WeakRef(doc));
      if (input) trackedBuffers.push(new WeakRef(input.buffer));
    };
    const live = (refs: WeakRef<object>[]) =>
      refs.filter((ref) => ref.deref() !== undefined).length;
    let imported: string[] = [],
      ready: string[] = [],
      cancelled: string[] = [],
      exported: string[] = [],
      pages: number[] = [],
      waiting: string[] = [];
    let tabs: Tab[] = [];
    const tab = (i: number) => {
      const t = tabs[i];
      if (!t) throw new Error("Falta pestaña " + i);
      return t;
    };
    const wait = orc.waitWhilePaused.bind(orc);
    orc.waitWhilePaused = async (id) => {
      waiting.push(id);
      await wait(id);
    };
    core.bus.on("pipeline", "DOCUMENT_IMPORTED", (p) => {
      if (imported.length === 0) {
        tabs = [...q.state().tabs];
        for (const t of tabs) trackedTabs.push(new WeakRef(t));
      }
      imported.push(p.documentId);
    });
    core.bus.on("pipeline", "PIPELINE_READY", (p) => {
      trackDocument(p.documentId);
      ready.push(p.documentId);
    });
    core.bus.on("pipeline", "PIPELINE_CANCELLED", (p) => cancelled.push(p.documentId));
    core.bus.on("export", "EXPORT_FINISHED", (p) => exported.push(p.documentId));
    core.bus.on(mode, mode === "ocr" ? "OCR_PAGE_FINISHED" : "NER_PAGE_FINISHED", (p) => {
      const i = tabs.findIndex((t) => t.id === p.documentId);
      if (mode === "ocr" ? i !== 0 : i !== 1 && i !== 4) return;
      if (!pages.length) q.pauseAnalysis(tab(i), true);
      pages.push(p.pageIndex);
    });
    return {
      paused: (i: number) =>
        !!tabs[i] && waiting.includes(tab(i).id) && q.state().pausedAnalysis === tab(i),
      reorder: () => [
        q.pauseAnalysis(tab(0), true),
        q.movePendingDocument(tab(4), tab(2)),
        q.cancelQueuedDocument(tab(3)),
      ],
      cancel: () => {
        trackDocument(tab(1).id);
        pages = [];
        return q.cancelQueuedDocument(tab(1));
      },
      resume: (i: number) => q.pauseAnalysis(tab(i), false),
      retention: () => ({
        seen: [trackedTabs.length, trackedDocs.length, trackedBuffers.length],
        live: [live(trackedTabs), live(trackedDocs), live(trackedBuffers)],
      }),
      result: () => {
        const idx = (id: string) => tabs.findIndex((t) => t.id === id);
        return {
          imported: imported.map(idx),
          ready: ready.map(idx),
          cancelled: cancelled.map(idx),
          exported: exported.map(idx),
          pages,
          running: !!q.state().running,
        };
      },
      close: () => {
        for (const t of [...q.state().tabs].reverse()) q.closeTab(t);
      },
      empty: () =>
        !q.state().tabs.length &&
        !q.state().pending.length &&
        !q.state().running &&
        !q.state().selected &&
        !q.state().pausedAnalysis &&
        !orc.documents.size &&
        !orc.retainedInputs.size,
      reset: () => {
        imported = [];
        ready = [];
        cancelled = [];
        exported = [];
        pages = [];
        waiting = [];
        tabs = [];
      },
    };
  }, mode);
}

const cycles = Number(process.env.ANONLY_STRESS_CYCLES ?? 5);
if (!Number.isInteger(cycles) || cycles < 1 || cycles > 50)
  throw new Error("Cantidad de ciclos inválida");
test("homónimos, pausa, reordenamiento, cancelación, exportación y cierre", async ({
  page,
  electronApp,
  electronUserDataDir,
}) => {
  test.setTimeout(120000 * cycles);
  await installBlobUrlTracker(page);
  await openApp(page, "networkidle");
  const monitor = await observe(page, "ner");
  const tabs = page.getByRole("tablist", { name: "Documentos", exact: true }).getByRole("tab");
  const dni = page.getByRole("checkbox", { name: "Habilitar 34.567.891" });
  const sampler = startMemorySampling(electronApp, 150);
  const heap = await connectCdpTargetSnapshotter(electronUserDataDir);
  const timeout = 45000;
  try {
    for (let round = 1; round <= cycles; round++) {
      const start = sampler.samples.length;
      const markers = ["alfa", "beta", "gama", "delta", "epsilon"].map(
        (x) => "prueba" + x + "r" + round,
      );
      const files = await Promise.all(
        markers.map(async (marker) => ({
          name: "igual.pdf",
          mimeType: "application/pdf",
          buffer: await tabPdf(tabProfiles.dense, [marker]),
        })),
      );
      await page.locator('input[type="file"][multiple]').setInputFiles(files);
      await expect.poll(() => monitor.evaluate((m) => m.paused(1)), { timeout }).toBe(true);
      await expect(tabs.nth(1)).toContainText("En pausa");
      expect(await monitor.evaluate((m) => m.reorder())).toEqual([false, true, true]);
      await expect(dni).toBeChecked();
      await page.getByRole("button", { name: "Exportar", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
      await dialog.getByRole("combobox", { name: "Salida" }).click();
      await page.getByRole("option", { name: /PDF con texto/ }).click();
      await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
      const download = dialog.getByRole("link", { name: "Descargar" });
      await expect(download).toBeVisible({ timeout });
      const bytes = await captureDownload(
        electronApp,
        () => download.click(),
        join(electronUserDataDir, "export-" + round + ".pdf"),
        30000,
      );
      await dialog.getByRole("button", { name: "Listo" }).click();
      // Leer en Node. Importar PDF.js desde una URL distinta en cada vuelta
      // deja el módulo en la ventana cuyo heap estamos midiendo.
      const pdf = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
      try {
        expect(pdf.numPages).toBe(5);
        for (let n = 1; n <= pdf.numPages; n++) {
          const content = await (await pdf.getPage(n)).getTextContent();
          const text = content.items
            .map((item) => ("str" in item ? item.str : ""))
            .join("")
            .replace(/\s/g, "");
          if (n === 1) expect(text).toContain(markers[0]);
          for (const marker of markers.slice(1)) expect(text).not.toContain(marker);
          expect(text.replace(/\D/g, "")).not.toContain("34567891");
        }
      } finally {
        await pdf.destroy();
      }
      await dni.click();
      await expect(dni).not.toBeChecked();
      expect((await monitor.evaluate((m) => m.result())).pages).toEqual([0]);
      expect(await monitor.evaluate((m) => m.cancel())).toBe(true);
      await expect.poll(() => monitor.evaluate((m) => m.paused(4)), { timeout }).toBe(true);
      expect(await monitor.evaluate((m) => m.resume(4))).toBe(true);
      await expect.poll(() => monitor.evaluate((m) => m.result().running), { timeout }).toBe(false);
      expect(await monitor.evaluate((m) => m.result())).toEqual({
        imported: [0, 1, 4, 2],
        ready: [0, 4, 2],
        cancelled: [1],
        exported: [0],
        pages: [0, 1, 2, 3, 4],
        running: false,
      });
      for (const i of [1, 2, 0]) {
        await tabs.nth(i).click();
        await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
        await expect(dni).toBeChecked({ checked: i !== 0 });
        await expect(page.getByRole("img", { name: "Página 1, original" })).toBeVisible();
      }
      await monitor.evaluate((m) => m.close());
      await expect.poll(() => monitor.evaluate((m) => m.empty()), { timeout }).toBe(true);
      await expect.poll(() => liveBlobUrlCount(page), { timeout }).toBe(0);
      await monitor.evaluate((m) => m.reset());
      const rss = (await sampler.sampleOnce()).sumWorkingSetSizeBytes;
      const snapshot = (await heap.snapshotHeapByTarget()).find((t) => t.type === "page");
      if (snapshot?.usedSizeBytes === undefined) throw new Error("Falta la lectura del heap");
      const retention = await monitor.evaluate((m) => m.retention());
      expect(retention.seen).toEqual([round * 5, round * 4, round * 4]);
      console.log(
        JSON.stringify({
          round,
          ...retention,
          peakMiB: Math.round(peakSumBytes(sampler.samples.slice(start)) / 1048576),
          closedMiB: Math.round(rss / 1048576),
          heapMiB: Math.round(snapshot.usedSizeBytes / 104857.6) / 10,
        }),
      );
    }
  } finally {
    sampler.stop();
    heap.close();
    await monitor.dispose();
  }
});

test("pausar y reanudar OCR conserva cada página una sola vez", async ({ page }) => {
  test.setTimeout(240000);
  const input = await tabPdf(tabProfiles.scan.slice(0, 6));
  const { buffer } = await rasterizeToScannedPdf(page, input, 1.75);
  await installBlobUrlTracker(page);
  await openApp(page, "networkidle");
  const monitor = await observe(page, "ocr");
  await page.locator('input[type="file"][multiple]').setInputFiles(
    [buffer, await tabPdf(tabProfiles.variable)].map((buffer) => ({
      buffer,
      mimeType: "application/pdf",
      name: "igual.pdf",
    })),
  );
  await expect.poll(() => monitor.evaluate((m) => m.paused(0)), { timeout: 90000 }).toBe(true);
  const before = await monitor.evaluate((m) => m.result());
  expect(before.imported).toEqual([0]);
  expect(before.pages.length).toBeLessThan(6);
  expect(await monitor.evaluate((m) => m.resume(0))).toBe(true);
  await expect
    .poll(() => monitor.evaluate((m) => m.result().running), { timeout: 130000 })
    .toBe(false);
  const after = await monitor.evaluate((m) => m.result());
  expect(after.ready).toEqual([0, 1]);
  expect(after.pages.sort()).toEqual([0, 1, 2, 3, 4, 5]);
  await monitor.evaluate((m) => m.close());
  await expect.poll(() => monitor.evaluate((m) => m.empty())).toBe(true);
  await expect.poll(() => liveBlobUrlCount(page), { timeout: 15000 }).toBe(0);
  await monitor.dispose();
});
