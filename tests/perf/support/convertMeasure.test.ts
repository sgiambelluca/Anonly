import { describe, expect, it } from "vitest";

import { fingerprint, median, outsideRepo, realCases, summarizeJobs } from "./convertMeasure.js";

const job = (type: string, atMs: number, delta: 1 | -1) => ({ type, atMs, delta });

describe("convertMeasure", () => {
  it("toma los documentos en orden numérico y con un ID neutro", () => {
    const env = {
      ANONLY_REAL_DOC_C10: "/x/diez.pdf",
      ANONLY_REAL_DOC_C2: "/x/dos.pdf",
      ANONLY_REAL_DOC_C3: "",
      ANONLY_REAL_DOC_R1: "/x/otro.pdf",
    };
    expect(realCases(env).map(({ id }) => id)).toEqual(["C2", "C10"]);
    expect(realCases(env, "C10").map(({ id }) => id)).toEqual(["C10"]);
  });

  it("rechaza guardar resultados dentro del repo", () => {
    expect(() => outsideRepo("/repo/.measure/salida", "/repo")).toThrow("fuera del repositorio");
    expect(() => outsideRepo("/repo", "/repo")).toThrow("fuera del repositorio");
    expect(outsideRepo("/repo-salida", "/repo")).toBe("/repo-salida");
  });

  it("cuenta, busca el máximo a la vez y no suma dos veces lo que se superpone", () => {
    const events = [
      job("ocr-page", 0, 1),
      job("ocr-page", 5, 1),
      job("ocr-page", 10, -1),
      job("ocr-page", 20, -1),
      job("ocr-page", 30, 1),
      job("ocr-page", 40, -1),
      job("render-page", 2, 1),
    ];
    expect(summarizeJobs(events, 0, 50)).toEqual({
      "ocr-page": { count: 3, peak: 2, busyMs: 30, workMs: 35 },
      "render-page": { count: 1, peak: 1, busyMs: 48, workMs: 48 },
    });
  });

  it("deja afuera lo que pasó fuera del tramo", () => {
    expect(summarizeJobs([job("ocr-page", 5, 1), job("ocr-page", 9, -1)], 10, 20)).toEqual({});
  });

  it("la huella cambia con el texto y no con los espacios", () => {
    expect(fingerprint("uno  dos\n")).toEqual(fingerprint("uno dos"));
    expect(fingerprint("uno dos").sha256).not.toBe(fingerprint("uno tres").sha256);
  });

  it("calcula la mediana", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});
