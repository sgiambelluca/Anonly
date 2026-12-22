/** ADR-252. Ensayo solo con DOCX sintéticos. La app conserva la conversión por turno. */
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

import { expect, openApp, test } from "../e2e/support/electronApp.js";
import { officeMime, wordFile } from "../fixtures/office.js";

import { installEngineOverrides } from "./support/engineOverrides.js";
import { peakSumBytes, startMemorySampling } from "./support/memorySampler.js";
import { tabProfiles, tabText } from "./support/tabPdf.js";

type Output = { pdf: ArrayBuffer; cleanPackage: ArrayBuffer; pageCount: number };
type Job = {
  jobType: string;
  payload: { documentId: string; buffer: ArrayBuffer };
  transferList: ArrayBuffer[];
};
type Pool = { options: { workerFactory: () => Worker }; dispatch(job: Job): Promise<Output> };
type Trial = {
  orchestrator: {
    config: unknown;
    pools: { getPool(key: string): Pool; disposePool(key: string): void };
    getDocumentOverview(id: string): { pageCount: number; docxUnavailable?: string };
    getPageWords(id: string, i: number): { text: string }[];
  };
  bus: { on(channel: string, event: string, f: (p: { documentId: string }) => void): void };
};
const rounds = Number(process.env.ANONLY_OFFICE_ROUNDS ?? 3);
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10)
  throw new Error("Cantidad de rondas inválida");
const out = process.env.ANONLY_OFFICE_RESULTS ?? ".measure/office-batch";
const markers = ["Alfa", "Beta", "Gama"];
for (let i = 1; i <= rounds; i++) {
  for (const batch of i % 2 ? [false, true] : [true, false]) {
    const arm = batch ? "batch" : "turn";
    test("Word / " + arm + " / " + i, async ({ page, electronApp }) => {
      test.setTimeout(300000);
      const files = await Promise.all(
        markers.map(async (mark) => ({
          name: mark + ".docx",
          mimeType: officeMime.docx,
          buffer: Buffer.from(
            await wordFile(
              tabProfiles.dense.map((len, n) => tabText(len, n).replace("Registro", mark + "2026")),
            ),
          ),
        })),
      );
      if (batch) await installEngineOverrides(page, { convert: { docxCloseWorkerChars: 100000 } });
      await openApp(page, "networkidle");
      const requests = await electronApp.evaluateHandle(({ session }) => {
        let count = 0;
        session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
          if (new URL(details.url).pathname.endsWith("/office-host.js")) count++;
          callback({});
        });
        return () => {
          const loaded = count > 0;
          count = 0;
          return loaded;
        };
      });
      // app:// puede emitir varias peticiones por carga. Medir si hubo
      // alguna apertura durante cada conversión, excluyendo la alineación.
      const opened: boolean[] = [];
      await page.exposeFunction("recordHost", async (save: boolean) => {
        const loaded = await requests.evaluate((read) => read());
        if (save) opened.push(loaded);
      });
      const probe = await page.evaluateHandle((batch) => {
        const { orchestrator: core, bus } = globalThis.__anonlyCore as unknown as Trial;
        const ids: string[] = [],
          ready: string[] = [],
          converted: number[] = [],
          done: number[] = [];
        let start = 0,
          failed = false,
          waitingBytes = 0,
          next = 0;
        let files: File[] = [];
        if (batch)
          document.addEventListener(
            "change",
            (ev) => {
              if (ev.target instanceof HTMLInputElement && ev.target.files)
                files = Array.from(ev.target.files);
            },
            true,
          );
        bus.on("pipeline", "DOCUMENT_IMPORTED", (p) => {
          if (!start) start = Date.now();
          ids.push(p.documentId);
        });
        bus.on("pipeline", "PIPELINE_READY", (p) => {
          ready.push(p.documentId);
          done.push(Date.now() - start);
        });
        bus.on("pipeline", "PIPELINE_FAILED", () => {
          failed = true;
        });
        const pools = core.pools;
        const get = pools.getPool.bind(pools);
        const cached: Output[] = [];
        pools.getPool = (key) => {
          const pool = get(key);
          if (key !== "convert") return pool;
          return {
            options: pool.options,
            dispatch: async (job) => {
              if (job.jobType !== "convert-office") return pool.dispatch(job);
              const idx = next++;
              if (batch && idx > 0) {
                const item = cached.shift();
                if (!item) throw new Error("Falta conversión");
                return item;
              }
              const convert = async (request: Job) => {
                const { recordHost } = globalThis as unknown as {
                  recordHost(save: boolean): Promise<void>;
                };
                await recordHost(false);
                const at = Date.now();
                const result = await pool.dispatch(request);
                converted.push(Date.now() - at);
                await recordHost(true);
                return result;
              };
              if (batch) {
                // ADR-036. WorkerPool aún no envía INIT al ConvertWorker.
                // Solo en el ensayo, pasarle la configuración del Core.
                const factory = pool.options.workerFactory;
                pool.options.workerFactory = () => {
                  const worker = factory();
                  worker.postMessage({ type: "INIT", config: core.config });
                  return worker;
                };
              }
              const first = await convert(job);
              if (batch) {
                // Reusar el mismo worker para convertir los pendientes ANTES de
                // analizar el primero. Conservar el paquete limpio para align-docx.
                for (const file of files.slice(1)) {
                  const buffer = await file.arrayBuffer();
                  const result = await convert({
                    ...job,
                    payload: { ...job.payload, documentId: crypto.randomUUID(), buffer },
                    transferList: [buffer],
                  });
                  cached.push(result);
                  waitingBytes += result.pdf.byteLength + result.cleanPackage.byteLength;
                }
                pools.disposePool("convert");
              }
              return first;
            },
          };
        };
        return {
          status: () => failed || ready.length === 3,
          result: () => ({
            ids,
            ready,
            failed,
            converted,
            done,
            waitingBytes,
            left: cached.length,
            pages: ready.map((id) => {
              const overview = core.getDocumentOverview(id);
              return {
                unavailable: overview.docxUnavailable,
                words: Array.from({ length: overview.pageCount }, (_, p) =>
                  core
                    .getPageWords(id, p)
                    .map((w) => w.text)
                    .join(" "),
                ),
              };
            }),
          }),
        };
      }, batch);
      const sampler = startMemorySampling(electronApp, 100);
      try {
        await page.locator('input[type="file"][multiple]').setInputFiles(files);
        await expect.poll(() => probe.evaluate((t) => t.status()), { timeout: 250000 }).toBe(true);
        await sampler.sampleOnce();
        const peakMiB = Math.round(peakSumBytes(sampler.samples) / 1048576);
        const result = await probe.evaluate((t) => t.result());
        expect(result.failed).toBe(false);
        expect(result.ready).toHaveLength(3);
        expect(result.ready).toEqual(result.ids);
        expect(result.left).toBe(0);
        expect(result.converted).toHaveLength(3);
        for (const [j, doc] of result.pages.entries()) {
          expect(doc.unavailable).toBeUndefined();
          expect(doc.words).toHaveLength(5);
          for (const [k, text] of doc.words.entries()) {
            const marker = markers[j];
            expect(text.replace(/\s/g, "")).toBe(
              tabText(tabProfiles.dense[k] ?? 0, k)
                .replace("Registro", marker + "2026")
                .replace(/\s/g, ""),
            );
          }
        }
        const { converted, done, waitingBytes } = result;
        const summary = {
          opened,
          arm,
          round: i,
          firstMs: done[0],
          totalMs: done[2],
          converted,
          waitingBytes,
          peakMiB,
        };
        console.log(JSON.stringify(summary));
        expect(opened).toEqual([true, !batch, !batch]);
        await mkdir(out, { recursive: true });
        await writeFile(join(out, arm + "-" + i + ".json"), JSON.stringify(summary) + "\n");
      } finally {
        sampler.stop();
        await probe.dispose();
      }
    });
  }
}
