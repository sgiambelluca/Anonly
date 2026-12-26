import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { splitByDuration } from "../../scripts/ci/run-e2e-part.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("el reparto de los E2E en la CI", () => {
  it("equilibra por lo que tarda cada archivo, no por la cantidad", () => {
    const seconds = { a: 100, b: 40, c: 30, d: 20, e: 10 };
    expect(splitByDuration(["e", "d", "c", "b", "a"], seconds, 2)).toEqual([
      ["a"],
      ["b", "c", "d", "e"],
    ]);
  });

  it("cada archivo va a una sola parte, también el que no tiene duración", () => {
    const files = ["nuevo", "a", "b", "otro"];
    const parts = splitByDuration(files, { a: 5, b: 1, borrado: 3 }, 3);
    expect(parts).toHaveLength(3);
    expect(parts.flat().sort()).toEqual([...files].sort());
    expect(splitByDuration(files, {}, 2).flat()).toHaveLength(4);
  });

  it("no depende del orden en que se listan los archivos", () => {
    const files = ["a", "b", "c", "d", "e"];
    expect(splitByDuration(files, {}, 3)).toEqual(splitByDuration([...files].reverse(), {}, 3));
  });

  it("las tres partes de hoy tardan parecido, y no quedan duraciones de archivos borrados", () => {
    const files = readdirSync(join(ROOT, "tests/e2e")).filter(
      (name) => name.endsWith(".spec.ts") && name !== "export-verification.spec.ts",
    );
    const seconds = JSON.parse(
      readFileSync(join(ROOT, "scripts/ci/e2e-durations.json"), "utf8"),
    ) as Record<string, number>;
    expect(Object.keys(seconds).filter((name) => !files.includes(name))).toEqual([]);
    const totals = splitByDuration(files, seconds, 3).map((part) =>
      part.reduce((sum, file) => sum + (seconds[file] ?? 0), 0),
    );
    expect(Math.max(...totals)).toBeLessThan(1.2 * Math.min(...totals));
  });
});
