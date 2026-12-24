/**
 * Cuánto tarda y cuánta memoria pide «Convertir archivos» con documentos escaneados. Cómo se corre:
 * `tests/perf/README.md`, «Convertir archivos».
 *
 * Cada vuelta usa una app nueva: abre el archivo, lo pasa a Word y después, sin cerrarlo, a texto.
 * La segunda conversión no tiene que leer nada: usa lo que ya se leyó (ADR-267).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { cpus, loadavg, platform, release, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import type { ElectronApplication, Page } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { button, panel, parts, plain } from "../e2e/support/convertFiles.js";
import { captureDownload, expect, openApp, test } from "../e2e/support/electronApp.js";
import { installSettingsOverride, type SettingsOverride } from "../e2e/support/settingsOverride.js";

import {
  fingerprint,
  median,
  outsideRepo,
  realCases,
  summarizeJobs,
  type ConvertCase,
} from "./support/convertMeasure.js";
import { installRunCollector } from "./support/memoryProfile.js";
import {
  peakSumBytesOrNull,
  samplesBetween,
  startMemorySampling,
  type MemorySampler,
} from "./support/memorySampler.js";
import { installOcrReadKinds } from "./support/ocrReadKinds.js";
import { readSystemMemoryPressure } from "./support/systemMemoryPressure.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(ROOT, ".measure", "fixtures");
const env = process.env;
const MiB = 1024 * 1024;
const TIMEOUT_MS = 90 * 60_000;
const OPEN_TIMEOUT_MS = 3 * 60_000;

/** Solo para comprobar el medidor: sus números no son punto de partida de nada. */
const CHECKS: readonly ConvertCase[] = [
  { id: "prueba-4-giradas", path: "t5-rotated-0-90-180-270-1df5651d37c2b15d.pdf" },
  { id: "prueba-20-hojas", path: "ocr-dpi-down-sr-fs12-300dpi-3e248ce5c3895090.pdf" },
].map(({ id, path }) => ({ id, path: join(FIXTURES, path) }));

const checking = env.ANONLY_CONVERT_CHECK === "1";
const cases = checking ? CHECKS : realCases(env, env.ANONLY_CONVERT_ONLY);
const rounds = Number(env.ANONLY_CONVERT_ROUNDS ?? 3);
const restSeconds = Number(env.ANONLY_CONVERT_REST_S ?? 60);
const presets = (env.ANONLY_CONVERT_PRESETS ?? "medium").split(",");
const keep = env.ANONLY_CONVERT_OUTPUT_DIR
  ? outsideRepo(env.ANONLY_CONVERT_OUTPUT_DIR, ROOT)
  : undefined;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10)
  throw new Error("ANONLY_CONVERT_ROUNDS va de 1 a 10.");
if (!Number.isFinite(restSeconds) || restSeconds < 0)
  throw new Error("ANONLY_CONVERT_REST_S no puede ser negativo.");

type Preset = NonNullable<SettingsOverride["performancePreset"]>;
const isPreset = (value: string): value is Preset =>
  ["auto", "low", "medium", "high", "ultra"].includes(value);

const ACTIONS = [
  { id: "word", label: "Pasar a Word", done: "El Word está listo", extension: "docx" },
  { id: "texto", label: "Pasar a texto", done: "El archivo de texto está listo", extension: "txt" },
] as const;
type Action = (typeof ACTIONS)[number];

interface Step {
  readonly step: string;
  readonly ms: number;
  readonly peakMiB: number | null;
  readonly jobs: ReturnType<typeof summarizeJobs>;
  readonly output?: ReturnType<typeof fingerprint>;
}
interface Run {
  readonly id: string;
  readonly preset: string;
  readonly round: number;
  readonly before: unknown;
  readonly after: unknown;
  readonly idleMiB: number;
  readonly steps: readonly Step[];
}

// Después de una falla Playwright sigue en otro proceso: la fecha viaja en el entorno y las vueltas
// ya medidas se leen del informe, para que quede uno solo.
const started = (env.ANONLY_CONVERT_STARTED ??= new Date().toISOString());
const directory = join(ROOT, ".measure", "convert-files", started.replaceAll(":", "-"));
const report = join(directory, "results.json");
const runs: Run[] = existsSync(report)
  ? (JSON.parse(readFileSync(report, "utf8")) as { runs: Run[] }).runs
  : [];

function run(command: string, args: readonly string[]): string {
  try {
    return execFileSync(command, [...args], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

async function machine() {
  return {
    load: loadavg()[0],
    memory: await readSystemMemoryPressure(),
    pluggedIn: platform() === "darwin" ? run("pmset", ["-g", "ps"]).includes("AC Power") : null,
  };
}

/** Los errores de lectura llevan la ruta: se cambian por uno que solo nombra el ID. */
async function readCase({ id, path }: ConvertCase): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch {
    throw new Error(`${id} no se puede leer.`);
  }
}

async function describeCase(item: ConvertCase) {
  const { id } = item;
  const bytes = await readCase(item);
  const pdf = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  try {
    return { id, sizeMiB: Number((bytes.length / MiB).toFixed(1)), pages: pdf.numPages };
  } finally {
    await pdf.destroy();
  }
}

/** Mide un tramo: el tiempo, el pico de todos los procesos y el trabajo de cada pool. */
async function measureStep(
  page: Page,
  sampler: MemorySampler,
  step: string,
  work: () => Promise<void>,
): Promise<Step> {
  const from = Date.now() - sampler.startedAtMs;
  await work();
  const to = Date.now() - sampler.startedAtMs;
  // Un tramo más corto que el intervalo no tendría ninguna muestra: cuenta también la del final.
  const last = await sampler.sampleOnce();
  const events = await page.evaluate(() => globalThis.__anonlyMemoryRun?.workerEvents ?? []);
  const peak = peakSumBytesOrNull(samplesBetween(sampler.samples, from, last.atMs));
  return {
    step,
    ms: to - from,
    peakMiB: peak === null ? null : Math.round(peak / MiB),
    jobs: summarizeJobs(
      events.map(({ type, delta, epochMs }) => ({
        type,
        delta,
        atMs: epochMs - sampler.startedAtMs,
      })),
      from,
      to,
    ),
  };
}

async function convert(page: Page, action: Action): Promise<void> {
  await button(page, action.label).click();
  await button(page, action.label).click();
  const finished = panel(page).getByRole("button", { name: /^(Guardar|Volver a las opciones)$/ });
  await expect(finished.first()).toBeVisible({ timeout: TIMEOUT_MS });
  if (!(await panel(page).getByText(action.done).isVisible()))
    throw new Error(`La conversión (${action.id}) no terminó bien.`);
}

async function readOutput(
  electronApp: ElectronApplication,
  page: Page,
  action: Action,
  target: string,
) {
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    `${target}.${action.extension}`,
  );
  if (action.id === "texto") return fingerprint(new TextDecoder().decode(bytes));
  const xml = (await parts(bytes)).get("word/document.xml") ?? "";
  return fingerprint(plain(xml.replaceAll("</w:p>", " ")));
}

// Cada tanto Playwright no se conecta a una app que ya cargó. Pasa antes de medir: se repite.
test.describe.configure({ mode: "default", retries: 1 });

test("hay documentos para medir", () => {
  expect(cases.length, "Definí ANONLY_REAL_DOC_C1, C2… o ANONLY_CONVERT_CHECK=1").toBeGreaterThan(
    0,
  );
  expect(presets.every(isPreset), "Perfil desconocido en ANONLY_CONVERT_PRESETS").toBe(true);
});

// Por vueltas y no por documento: el equipo se calienta, y así el desgaste se reparte entre todos.
for (let round = 1; round <= rounds; round += 1) {
  for (const preset of presets.filter(isPreset)) {
    for (const item of cases) {
      test(`${item.id} · ${preset} · vuelta ${round}`, async ({ page, electronApp }) => {
        test.setTimeout(TIMEOUT_MS * 2);
        const temporary = await mkdtemp(join(tmpdir(), "anonly-convert-"));
        try {
          // El enlace le da un nombre neutro, y evita el tope de 50 MB de los archivos en memoria.
          const input = join(temporary, `${item.id}.pdf`);
          const readable = await stat(item.path).catch(() => null);
          if (!readable?.isFile()) throw new Error(`${item.id} no se puede leer.`);
          await symlink(resolve(item.path), input);
          const outputs = keep === undefined ? temporary : join(keep, started.replaceAll(":", "-"));
          await mkdir(outputs, { recursive: true });

          await installSettingsOverride(page, { performancePreset: preset, updateMode: "off" });
          await openApp(page, "networkidle");
          await page.getByRole("button", { name: /^Convertir archivos/ }).click();
          await installRunCollector(page, { captureOcrWords: false });
          await installOcrReadKinds(page);
          if (runs.length > 0) await sleep(restSeconds * 1000);
          const before = await machine();

          const sampler = startMemorySampling(electronApp, 250);
          try {
            const idle = await sampler.sampleOnce();
            const steps: Step[] = [];
            steps.push(
              await measureStep(page, sampler, "abrir", async () => {
                await page.locator('input[type="file"]').setInputFiles(input);
                const ready = button(page, ACTIONS[0].label);
                const rejected = page.getByRole("alert").or(button(page, "Intentar repararlo"));
                await expect(ready.or(rejected).first()).toBeVisible({ timeout: OPEN_TIMEOUT_MS });
                if (!(await ready.isVisible())) throw new Error(`${item.id} no se pudo abrir.`);
              }),
            );
            for (const [index, action] of ACTIONS.entries()) {
              if (index > 0) await button(page, "Hacer otra cosa con este archivo").click();
              const step = await measureStep(page, sampler, action.id, () => convert(page, action));
              const target = join(outputs, `${item.id}-${preset}-${round}`);
              steps.push({ ...step, output: await readOutput(electronApp, page, action, target) });
            }
            runs.push({
              id: item.id,
              preset,
              round,
              before,
              after: await machine(),
              idleMiB: Math.round(idle.sumWorkingSetSizeBytes / MiB),
              steps,
            });
          } finally {
            sampler.stop();
          }
          await save();
        } finally {
          await rm(temporary, { recursive: true, force: true });
        }
      });
    }
  }
}

async function save(): Promise<void> {
  const summary = presets.flatMap((preset) =>
    cases.flatMap(({ id }) => {
      const own = runs.filter((entry) => entry.id === id && entry.preset === preset);
      return ["abrir", ...ACTIONS.map((action) => action.id)].map((name) => {
        const steps = own.flatMap(({ steps }) => steps.filter(({ step }) => step === name));
        const times = steps.map(({ ms }) => ms);
        return {
          id,
          preset,
          step: name,
          rounds: times.length,
          medianMs: median(times),
          minMs: times.length === 0 ? null : Math.min(...times),
          maxMs: times.length === 0 ? null : Math.max(...times),
          peakMiB: median(steps.flatMap(({ peakMiB }) => (peakMiB === null ? [] : [peakMiB]))),
          sameOutput: new Set(steps.map(({ output }) => output?.sha256)).size <= 1,
        };
      });
    }),
  );
  await mkdir(directory, { recursive: true });
  await writeFile(
    report,
    JSON.stringify(
      {
        started,
        onlyChecksTheHarness: checking,
        commit: run("git", ["rev-parse", "HEAD"]),
        changedFiles: run("git", ["status", "--porcelain"]) !== "",
        host: {
          system: `${platform()} ${release()}`,
          cpu: cpus()[0]?.model,
          threads: cpus().length,
          memoryMiB: Math.round(totalmem() / MiB),
        },
        documents: await Promise.all(
          cases.filter(({ id }) => runs.some((entry) => entry.id === id)).map(describeCase),
        ),
        summary,
        runs,
      },
      null,
      2,
    ) + "\n",
  );
}

test.afterAll(() => {
  if (runs.length === 0) return;
  console.log(`\nInforme: ${report}`);
  for (const { id, preset, round, steps } of runs)
    console.log(
      `${id} ${preset} v${round}: ` +
        steps
          .map(
            ({ step, ms, peakMiB, jobs }) =>
              `${step} ${(ms / 1000).toFixed(1)} s, ${peakMiB} MiB, ocr ${jobs["ocr-page"]?.count ?? 0}`,
          )
          .join(" | "),
    );
});
