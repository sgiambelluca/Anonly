/** Campaña 1.3. Una sola cola, un Electron nuevo por caso. */
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, freemem, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const all = ["dense", "control", "variable", "long", "word", "image", "scan"];
const supported = [...all, "overlap"];
const selected = process.argv.slice(2);
const queue = selected.length ? [...new Set(selected)] : all;
if (queue.some((name) => !supported.includes(name)))
  throw new Error("Casos válidos " + supported.join(", "));
const limit = Number(process.env.ANONLY_TAB_LIMIT ?? 20);
if (![1, 3, 5, 10, 20].includes(limit)) throw new Error("Límite de pestañas inválido");
const started = new Date().toISOString();
const directory = resolve(root, ".measure", "tab-memory", started.replaceAll(":", "-"));
mkdirSync(directory, { recursive: true });
const MiB = 1024 * 1024;
interface Sample {
  readonly ready: number;
  readonly phase: string;
  readonly urls: number;
}
interface Run {
  readonly name: string;
  readonly before: { busy: number; available: number };
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly samples: Sample[];
}
const report = {
  started,
  totalMiB: Math.round(totalmem() / MiB),
  limit,
  queue,
  runs: [] as Run[],
  finished: null as string | null,
};
const save = () =>
  writeFileSync(join(directory, "results.json"), JSON.stringify(report, null, 2) + "\n");
save();
console.log(directory);

function cpu() {
  let total = 0;
  let idle = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.sys + times.idle + times.irq + times.nice;
  }
  return { total, idle };
}

async function baseline() {
  // Solo entre casos, sin interrumpir la importación ni competir con ella.
  for (let attempt = 0; attempt < 20; attempt++) {
    const a = cpu();
    await sleep(3000);
    const b = cpu();
    const busy = Math.round(100 * (1 - (b.idle - a.idle) / Math.max(1, b.total - a.total)));
    const available = Math.round(freemem() / MiB);
    if (busy <= 35 && available >= 4000) return { busy, available };
    await sleep(12000);
  }
  return null;
}

for (const name of queue) {
  const before = await baseline();
  if (!before) {
    console.error("Campaña interrumpida por carga sostenida o poca RAM disponible.");
    process.exitCode = 1;
    break;
  }
  const profile = name === "control" ? "dense" : name;
  const overlap = name === "overlap";
  const log = join(directory, name + ".log");
  const fd = openSync(log, "w");
  let result;
  try {
    result = spawnSync(
      process.execPath,
      [
        "node_modules/@playwright/test/cli.js",
        "test",
        "--config=playwright.perf.config.ts",
        overlap ? "tab-export.spec.ts" : "tab-memory.spec.ts",
        "--workers=1",
        "--retries=0",
        "--reporter=list",
        "--grep",
        " / " + profile + "$",
        "--output",
        join(directory, name),
      ],
      {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", fd, fd],
        env: {
          ...process.env,
          ANONLY_TAB_LIMIT: String(limit),
          ANONLY_TAB_EAGER_CONTROL: name === "control" ? "1" : "0",
        },
      },
    );
  } finally {
    closeSync(fd);
  }
  const samples = readFileSync(log, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trimStart().startsWith('{"profile":'))
    .map((line) => JSON.parse(line) as Sample);
  const last = samples.at(-1);
  const ok =
    result.status === 0 &&
    last?.phase === "cierre" &&
    last.ready === (overlap ? 2 : limit) &&
    last.urls === 0;
  report.runs.push({ name, before, ok, exitCode: result.status, samples });
  save();
  console.log(name, ok ? "OK" : "ERROR", samples.length, "muestras");
  if (!ok) process.exitCode = 1;
}
report.finished = new Date().toISOString();
save();
