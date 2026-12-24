/**
 * ADR-252. ¿Se puede convertir un Word detrás de otro con LibreOffice abierto?
 * Solo la conversión, sin análisis: compara cada Word convertido solo contra el
 * mismo Word en un lote, y prueba un archivo roto, una cancelación y muchas
 * conversiones seguidas. Solo sintéticos.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expect, openApp, test } from "../e2e/support/electronApp.js";

import { installEngineOverrides } from "./support/engineOverrides.js";
import { peakSumBytes, startMemorySampling } from "./support/memorySampler.js";
import { createOfficePhotos, readOfficePhotos } from "./support/officePhotos.js";
import { wordScenario, type WordCase } from "./support/wordScenarios.js";

const out = process.env.ANONLY_OFFICE_RESULTS ?? ".measure/office-batch";
const repeats = Number(process.env.ANONLY_OFFICE_REPEATS ?? 40);

interface Step {
  readonly mark: string;
  readonly ms: number;
  readonly error?: string;
  readonly pdf?: string;
  readonly clean?: string;
  readonly pageCount?: number;
}
type Output = { pdf: ArrayBuffer; cleanPackage: ArrayBuffer; pageCount: number };
type Pool = {
  options: { workerFactory: () => Worker };
  dispatch(job: Record<string, unknown>): Promise<Output>;
};
type Trial = {
  orchestrator: {
    config: unknown;
    pools: { getPool(key: string): Pool; disposePool(key: string): void };
  };
};
type OfficeScope = { officeInput: ArrayBuffer[] };

/** Deja los Word en la ventana, una sola vez. */
async function load(page: Page, cases: readonly WordCase[]): Promise<void> {
  await installEngineOverrides(page, { convert: { docxCloseWorkerChars: 10_000_000 } });
  await openApp(page, "networkidle");
  await page.waitForFunction(() => !!globalThis.__anonlyCore);
  for (const { buffer } of cases) {
    await page.evaluate(async (data) => {
      const scope = globalThis as unknown as Partial<OfficeScope>;
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      (scope.officeInput ??= []).push(bytes.buffer);
    }, buffer.toString("base64"));
  }
}

/** Convierte en orden con un solo conversor abierto y lo cierra al final. */
function convert(
  page: Page,
  cases: readonly WordCase[],
  order: readonly number[],
  abortAt?: { step: number; ms: number },
): Promise<Step[]> {
  return page.evaluate(
    async ({ marks, order, abortAt }) => {
      const { orchestrator: core } = globalThis.__anonlyCore as unknown as Trial;
      const { officeInput } = globalThis as unknown as OfficeScope;
      const pool = core.pools.getPool("convert");
      const factory = pool.options.workerFactory;
      pool.options.workerFactory = () => {
        const worker = factory();
        worker.postMessage({ type: "INIT", config: core.config });
        return worker;
      };
      const hash = async (data: ArrayBuffer) =>
        Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("");
      // La fecha y el identificador del PDF cambian en cada exportación.
      const stable = (pdf: ArrayBuffer) => {
        const text = new TextDecoder("latin1").decode(pdf);
        return new TextEncoder().encode(
          text
            .replace(/\/(CreationDate|ModDate)\s*\([^)]*\)/g, "")
            .replace(/\/ID\s*\[[^\]]*\]/g, ""),
        ).buffer;
      };
      const steps: Step[] = [];
      for (const [n, index] of order.entries()) {
        const buffer = officeInput[index]?.slice(0);
        if (!buffer) throw new Error("Falta el Word " + index);
        const mark = marks[index] ?? "";
        const controller = new AbortController();
        if (abortAt?.step === n) setTimeout(() => controller.abort(), abortAt.ms);
        const at = performance.now();
        try {
          const result = await pool.dispatch({
            run: () => Promise.reject(new Error("sin worker")),
            signal: controller.signal,
            priority: 100,
            jobType: "convert-office",
            payload: { documentId: crypto.randomUUID(), buffer, sourceFormat: "docx" },
            transferList: [buffer],
          });
          const ms = Math.round(performance.now() - at);
          steps.push({
            mark,
            ms,
            pdf: await hash(stable(result.pdf)),
            clean: await hash(result.cleanPackage),
            pageCount: result.pageCount,
          });
        } catch (err: unknown) {
          const ms = Math.round(performance.now() - at);
          const code = (err as { code?: unknown }).code;
          steps.push({ mark, ms, error: typeof code === "string" ? code : String(err) });
        }
      }
      pool.options.workerFactory = factory;
      core.pools.disposePool("convert");
      return steps;
    },
    { marks: cases.map((c) => c.mark), order: [...order], ...(abortAt ? { abortAt } : {}) },
  );
}

async function save(name: string, data: unknown): Promise<void> {
  await mkdir(out, { recursive: true });
  await writeFile(join(out, name + ".json"), JSON.stringify(data, null, 1) + "\n");
}

const output = (step: Step | undefined) => [step?.mark, step?.pdf, step?.clean, step?.pageCount];

test("Word / estado / el lote da lo mismo que cada archivo solo", async ({ page }) => {
  test.setTimeout(600000);
  await createOfficePhotos(page);
  const cases = await wordScenario("mixta", await readOfficePhotos());
  await load(page, cases);
  const all = cases.map((_, i) => i);
  const alone: Step[] = [];
  for (const i of all) alone.push(...(await convert(page, cases, [i])));
  const again: Step[] = [];
  for (const i of all) again.push(...(await convert(page, cases, [i])));
  const forward = await convert(page, cases, all);
  const backward = await convert(page, cases, [...all].reverse());
  await save("estado", { alone, again, forward, backward });
  // Primero, que la comparación sirva: el mismo Word solo, dos veces, da lo mismo.
  expect(again.map(output)).toEqual(alone.map(output));
  expect(forward.map(output)).toEqual(alone.map(output));
  expect([...backward].reverse().map(output)).toEqual(alone.map(output));
});

test("Word / estado / un archivo roto no afecta a los demás", async ({ page }) => {
  test.setTimeout(300000);
  const cases = await wordScenario("uniforme", []);
  const first = cases[0]?.buffer ?? Buffer.alloc(0);
  const broken = [...cases, { mark: "Roto", buffer: first.subarray(0, first.length >> 1) }];
  await load(page, broken);
  const alone = [
    ...(await convert(page, broken, [0])),
    ...(await convert(page, broken, [1])),
    ...(await convert(page, broken, [2])),
  ];
  const steps = await convert(page, broken, [0, 3, 1, 2]);
  await save("roto", { alone, steps });
  expect(steps[1]?.error).toBeDefined();
  expect([steps[0], steps[2], steps[3]].map(output)).toEqual(alone.map(output));
});

test("Word / estado / cancelar uno no afecta a los demás", async ({ page }) => {
  test.setTimeout(300000);
  const cases = [
    ...(await wordScenario("uniforme", [])),
    ...(await wordScenario("mixta", await readOfficePhotos())).slice(3, 4),
  ];
  await load(page, cases);
  const alone = [
    ...(await convert(page, cases, [0])),
    ...(await convert(page, cases, [1])),
    ...(await convert(page, cases, [2])),
  ];
  const steps = await convert(page, cases, [0, 3, 1, 2], { step: 1, ms: 60 });
  await save("cancelado", { alone, steps });
  expect(steps[1]?.error).toBeDefined();
  expect([steps[0], steps[2], steps[3]].map(output)).toEqual(alone.map(output));
});

test("Word / estado / muchas conversiones seguidas", async ({ page, electronApp }) => {
  test.setTimeout(900000);
  const cases = await wordScenario("uniforme", []);
  await load(page, cases);
  const sampler = startMemorySampling(electronApp, 100);
  try {
    const steps = await convert(
      page,
      cases,
      Array.from({ length: repeats }, (_, i) => i % cases.length),
    );
    const series = sampler.samples.map((sample) => Math.round(peakSumBytes([sample]) / 1048576));
    await save("repetidas", { steps, series });
    console.log(JSON.stringify({ ms: steps.map((s) => s.ms), series }));
    expect(steps.every((s) => s.error === undefined)).toBe(true);
    expect(new Set(steps.map((s) => s.pdf)).size).toBe(cases.length);
  } finally {
    sampler.stop();
  }
});
