/**
 * ADR-252. Ensayo solo con DOCX sintéticos. La app conserva la conversión por
 * turno; acá se adelantan conversiones interceptando el pool `convert`.
 *
 * Modalidades (`ANONLY_OFFICE_ARMS`):
 *   turn    como la app, una apertura de LibreOffice por Word;
 *   batch   todos los Word con una sola apertura, antes de analizar el primero;
 *   first   el primero solo, y el resto en un lote cuando llega su turno;
 *   batch4  lotes de hasta cuatro.
 * Colas (`ANONLY_OFFICE_SCENARIOS`): ver `support/wordScenarios.ts`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, openApp, test } from "../e2e/support/electronApp.js";

import { installEngineOverrides } from "./support/engineOverrides.js";
import { peakSumBytes, startMemorySampling } from "./support/memorySampler.js";
import { createOfficePhotos, readOfficePhotos } from "./support/officePhotos.js";
import { wordScenario, wordScenarioNames, type WordScenario } from "./support/wordScenarios.js";

type Output = { pdf: ArrayBuffer; cleanPackage: ArrayBuffer; pageCount: number };
type Job = {
  jobType: string;
  payload: { documentId: string; buffer: ArrayBuffer };
  transferList: ArrayBuffer[];
};
type Pool = { options: { workerFactory: () => Worker }; dispatch(job: Job): Promise<Output> };
type Box = { x: number; y: number; width: number; height: number };
type Trial = {
  orchestrator: {
    config: unknown;
    pools: { getPool(key: string): Pool; disposePool(key: string): void };
    getDocumentOverview(id: string): { pageCount: number; docxUnavailable?: string };
    getPageWords(id: string, i: number): { text: string; bbox: Box }[];
  };
  bus: { on(channel: string, event: string, f: (p: { documentId: string }) => void): void };
};
const rounds = Number(process.env.ANONLY_OFFICE_ROUNDS ?? 3);
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10)
  throw new Error("Cantidad de rondas inválida");
const out = process.env.ANONLY_OFFICE_RESULTS ?? ".measure/office-batch";

const groupSizes: Record<string, (n: number) => number[]> = {
  turn: (n) => Array.from({ length: n }, () => 1),
  batch: (n) => [n],
  first: (n) => [1, n - 1],
  batch4: (n) => Array.from({ length: Math.ceil(n / 4) }, (_, i) => Math.min(4, n - i * 4)),
};
const arms = (process.env.ANONLY_OFFICE_ARMS ?? "turn,batch").split(",");
const scenarios = (process.env.ANONLY_OFFICE_SCENARIOS ?? "uniforme").split(",");
for (const arm of arms) if (!groupSizes[arm]) throw new Error("Modalidad desconocida: " + arm);
for (const name of scenarios)
  if (!wordScenarioNames.includes(name as WordScenario))
    throw new Error("Cola desconocida: " + name);
const needPhotos = scenarios.some((name) => name === "mixta" || name === "fotos");

if (needPhotos) {
  test("Fotos sintéticas", async ({ page }) => {
    await createOfficePhotos(page);
  });
}

for (let i = 1; i <= rounds; i++) {
  for (const scenario of scenarios as WordScenario[]) {
    for (const arm of i % 2 ? arms : [...arms].reverse()) {
      test(`Word / ${scenario} / ${arm} / ${i}`, async ({ page, electronApp }, testInfo) => {
        test.setTimeout(900000);
        const cases = await wordScenario(scenario, needPhotos ? await readOfficePhotos() : []);
        const total = cases.length;
        const groups = groupSizes[arm]?.(total) ?? [];
        const intercept = arm !== "turn";
        // Por ruta y no por contenido: Playwright no pasa más de 50 MB en memoria.
        const files: string[] = [];
        for (const { mark, buffer } of cases) {
          const path = testInfo.outputPath(mark + ".docx");
          await writeFile(path, buffer);
          files.push(path);
        }
        if (intercept)
          await installEngineOverrides(page, { convert: { docxCloseWorkerChars: 10_000_000 } });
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
        // alguna apertura durante cada conversión y durante cada alineación.
        const opened: Record<string, boolean[]> = { convert: [], align: [] };
        await page.exposeFunction("recordHost", async (save: string) => {
          const loaded = await requests.evaluate((read) => read());
          opened[save]?.push(loaded);
        });
        const probe = await page.evaluateHandle(
          ({ intercept, groups, total }) => {
            const { orchestrator: core, bus } = globalThis.__anonlyCore as unknown as Trial;
            const ids: string[] = [],
              ready: string[] = [],
              converted: number[] = [],
              done: number[] = [];
            let start = 0,
              failed = false,
              waitingBytes = 0,
              maxWaitingBytes = 0,
              next = 0;
            let files: File[] = [];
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
            // El largo del lote que empieza en cada posición; 0 si ya vino adelantado.
            const sizes = groups.flatMap((n) => [n, ...Array.from({ length: n - 1 }, () => 0)]);
            const pools = core.pools;
            const get = pools.getPool.bind(pools);
            const cached: Output[] = [];
            const weigh = (r: Output) => r.pdf.byteLength + r.cleanPackage.byteLength;
            const { recordHost } = globalThis as unknown as {
              recordHost(save: string): Promise<void>;
            };
            pools.getPool = (key) => {
              const pool = get(key);
              if (key !== "convert") return pool;
              return {
                options: pool.options,
                dispatch: async (job) => {
                  const timed = async (request: Job, kind: string) => {
                    await recordHost("");
                    const at = Date.now();
                    const result = await pool.dispatch(request);
                    if (kind === "convert") converted.push(Date.now() - at);
                    await recordHost(kind);
                    return result;
                  };
                  if (job.jobType === "align-docx") return timed(job, "align");
                  if (job.jobType !== "convert-office") return pool.dispatch(job);
                  const idx = next++;
                  const size = sizes[idx] ?? 1;
                  if (size === 0) {
                    const item = cached.shift();
                    if (!item) throw new Error("Falta conversión");
                    waitingBytes -= weigh(item);
                    return item;
                  }
                  if (!intercept) return timed(job, "convert");
                  // ADR-036. WorkerPool aún no envía INIT al ConvertWorker.
                  // Solo en el ensayo, pasarle la configuración del Core.
                  const factory = pool.options.workerFactory;
                  pool.options.workerFactory = () => {
                    const worker = factory();
                    worker.postMessage({ type: "INIT", config: core.config });
                    return worker;
                  };
                  const first = await timed(job, "convert");
                  // Reusar el mismo worker para convertir los siguientes ANTES de
                  // analizar este. Conservar el paquete limpio para align-docx.
                  for (const file of files.slice(idx + 1, idx + size)) {
                    const buffer = await file.arrayBuffer();
                    const result = await timed(
                      {
                        ...job,
                        payload: { ...job.payload, documentId: crypto.randomUUID(), buffer },
                        transferList: [buffer],
                      },
                      "convert",
                    );
                    cached.push(result);
                    waitingBytes += weigh(result);
                    maxWaitingBytes = Math.max(maxWaitingBytes, waitingBytes);
                  }
                  pools.disposePool("convert");
                  return first;
                },
              };
            };
            const digest = async (text: string) =>
              Array.from(
                new Uint8Array(
                  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
                ),
                (b) => b.toString(16).padStart(2, "0"),
              ).join("");
            return {
              status: () => failed || ready.length === total,
              result: async () => ({
                ids,
                ready,
                failed,
                converted,
                done,
                maxWaitingBytes,
                left: cached.length,
                pages: await Promise.all(
                  ready.map(async (id) => {
                    const overview = core.getDocumentOverview(id);
                    const pages = Array.from({ length: overview.pageCount }, (_, p) =>
                      core.getPageWords(id, p),
                    );
                    return {
                      unavailable: overview.docxUnavailable,
                      words: pages.map((words) => words.map((w) => w.text).join(" ")),
                      // Texto y posición de cada palabra: lo que recibe el resto del análisis.
                      digest: await digest(
                        JSON.stringify(
                          pages.map((words) =>
                            words.map(({ text, bbox }) => [
                              text,
                              ...[bbox.x, bbox.y, bbox.width, bbox.height].map((n) => n.toFixed(2)),
                            ]),
                          ),
                        ),
                      ),
                    };
                  }),
                ),
              }),
            };
          },
          { intercept, groups, total },
        );
        const sampler = startMemorySampling(electronApp, 100);
        try {
          await page.locator('input[type="file"][multiple]').setInputFiles(files);
          await expect
            .poll(() => probe.evaluate((t) => t.status()), { timeout: 800000 })
            .toBe(true);
          await sampler.sampleOnce();
          const peakMiB = Math.round(peakSumBytes(sampler.samples) / 1048576);
          const result = await probe.evaluate((t) => t.result());
          expect(result.failed).toBe(false);
          expect(result.ready).toHaveLength(total);
          expect(result.ready).toEqual(result.ids);
          expect(result.left).toBe(0);
          expect(result.converted).toHaveLength(total);
          for (const [j, doc] of result.pages.entries()) {
            const own = cases[j];
            const text = doc.words.join(" ");
            expect(doc.unavailable).toBeUndefined();
            expect(text).toContain(own?.mark);
            for (const other of cases) if (other !== own) expect(text).not.toContain(other.mark);
            if (own?.pages) {
              expect(doc.words.map((words) => words.replace(/\s/g, ""))).toEqual(
                own.pages.map((words) => words.replace(/\s/g, "")),
              );
            }
          }
          const { converted, done, maxWaitingBytes } = result;
          const summary = {
            scenario,
            opened: opened.convert,
            alignOpened: opened.align,
            arm,
            round: i,
            firstMs: done[0],
            totalMs: done[total - 1],
            done,
            converted,
            maxWaitingBytes,
            peakMiB,
            pageCounts: result.pages.map((doc) => doc.words.length),
            digests: result.pages.map((doc) => doc.digest),
          };
          console.log(JSON.stringify({ ...summary, digests: undefined }));
          expect(opened.convert).toEqual(
            groups.flatMap((n) => [true, ...Array.from({ length: n - 1 }, () => false)]),
          );
          await mkdir(out, { recursive: true });
          await writeFile(
            join(out, `${scenario}-${arm}-${i}.json`),
            JSON.stringify(summary) + "\n",
          );
        } finally {
          sampler.stop();
          await probe.dispose();
        }
      });
    }
  }
}
