import { describe, expect, it } from "vitest";

import { splitByDuration } from "../../scripts/ci/run-e2e-part.js";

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
});
