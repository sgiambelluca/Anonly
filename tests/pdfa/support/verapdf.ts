/** La CLI de veraPDF para los gates de `tests/pdfa/` (ADR-246 §6). */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const ENV_VAR = "ANONLY_VERAPDF";

export interface Verdict {
  readonly file: string;
  readonly compliant: boolean;
  readonly failedRules: number;
}

/** Valida los archivos con la CLI de veraPDF y devuelve un veredicto por archivo. */
export function validate(
  cli: string,
  flavour: "2b" | "2u",
  files: ReadonlyArray<string>,
): Verdict[] {
  const result = spawnSync(cli, ["-f", flavour, "--format", "json", ...files], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    shell: process.platform === "win32",
  });
  const out = result.stdout ?? "";
  const start = out.indexOf("{");
  if (start < 0) {
    throw new Error(`veraPDF no devolvió un reporte JSON: ${(result.stderr ?? out).slice(0, 500)}`);
  }
  const report: unknown = JSON.parse(out.slice(start));
  const jobs = (report as { report: { jobs: unknown[] } }).report.jobs;
  return jobs.map((job) => {
    const item = job as { itemDetails: { name: string }; validationResult?: unknown };
    const raw = Array.isArray(item.validationResult)
      ? item.validationResult[0]
      : item.validationResult;
    const validation = (raw ?? {}) as { compliant?: boolean; details?: { failedRules?: number } };
    return {
      file: item.itemDetails.name,
      compliant: validation.compliant === true,
      failedRules: validation.details?.failedRules ?? -1,
    };
  });
}

/** Ejecuta o falla: sin veraPDF no hay gate (ADR-149 §1). */
export function requireVerapdf(): string {
  const cli = process.env[ENV_VAR];
  if (cli === undefined || cli === "" || !existsSync(cli)) {
    throw new Error(
      `No se encontró veraPDF: la variable ${ENV_VAR} tiene que apuntar a la CLI (verapdf o verapdf.bat).`,
    );
  }
  return cli;
}
