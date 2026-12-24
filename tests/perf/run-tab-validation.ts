/** Un proceso Electron por escenario, una única cola sin reintentos. */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = join(root, ".measure", "tab-validation", new Date().toISOString().replaceAll(":", "-"));
mkdirSync(out, { recursive: true });
console.log(out);
for (const [config, spec, repeat] of [
  ["perf", "tab-office-batch", 1],
  ["perf", "tab-stress", 1],
  ["electron", "document-tabs", 3],
] as const) {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/@playwright/test/cli.js",
      "test",
      "--config=playwright." + config + ".config.ts",
      spec + ".spec.ts",
      "--workers=1",
      "--retries=0",
      "--reporter=list",
      "--repeat-each=" + repeat,
      "--output",
      join(out, spec),
    ],
    {
      windowsHide: true,
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, ANONLY_OFFICE_RESULTS: join(out, "office") },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  if (result.signal) break;
}
