import { describe, expect, it } from "vitest";

import { diffReanalyzeChange, planReanalyzePatches } from "../components/toolbar/reanalyzePlan.js";
import { readHiddenLayerHint } from "../components/toolbar/settingsCopy.js";

describe("planReanalyzePatches", () => {
  it("returns an empty plan when nothing changed", () => {
    expect(planReanalyzePatches({})).toEqual([]);
  });

  it("returns a single ocr patch when only ocrLanguages changed", () => {
    const patches = planReanalyzePatches({ ocr: { languages: ["spa"] } });
    expect(patches).toEqual([{ ocr: { languages: ["spa"] } }]);
  });

  it("returns a single ner patch when only nerEnabled changed", () => {
    const patches = planReanalyzePatches({ ner: { enabled: false } });
    expect(patches).toEqual([{ ner: { enabled: false } }]);
  });

  it("returns two sequential patches, ocr first, when both changed (PR3 mitigation)", () => {
    const patches = planReanalyzePatches({
      ner: { enabled: true },
      ocr: { languages: ["spa", "eng"] },
    });
    expect(patches).toEqual([{ ocr: { languages: ["spa", "eng"] } }, { ner: { enabled: true } }]);
  });
});

describe("diffReanalyzeChange", () => {
  const base = { nerEnabled: true, ocrLanguages: ["spa", "eng"] };

  it("returns an empty diff when nothing changed", () => {
    expect(diffReanalyzeChange(base, { nerEnabled: true, ocrLanguages: ["spa", "eng"] })).toEqual(
      {},
    );
  });

  it("ignores ocrLanguages order when comparing", () => {
    expect(diffReanalyzeChange(base, { nerEnabled: true, ocrLanguages: ["eng", "spa"] })).toEqual(
      {},
    );
  });

  it("detects a nerEnabled change", () => {
    expect(diffReanalyzeChange(base, { nerEnabled: false, ocrLanguages: ["spa", "eng"] })).toEqual({
      ner: { enabled: false },
    });
  });

  it("detects an ocrLanguages content change", () => {
    expect(diffReanalyzeChange(base, { nerEnabled: true, ocrLanguages: ["spa"] })).toEqual({
      ocr: { languages: ["spa"] },
    });
  });

  it("detects both changing at once", () => {
    expect(diffReanalyzeChange(base, { nerEnabled: false, ocrLanguages: ["eng"] })).toEqual({
      ner: { enabled: false },
      ocr: { languages: ["eng"] },
    });
  });
});

describe("la casilla de los escaneos que ya traen texto (ADR-245 §5, ADR-247 §6)", () => {
  it("cambiarla sola manda un patch de ocr con los idiomas vigentes", () => {
    const change = diffReanalyzeChange(
      { nerEnabled: true, ocrLanguages: ["spa"], readHiddenLayer: false },
      { nerEnabled: true, ocrLanguages: ["spa"], readHiddenLayer: true },
    );
    expect(change).toEqual({ ocr: { languages: ["spa"], readHiddenLayer: true } });
    expect(planReanalyzePatches(change)).toEqual([
      { ocr: { languages: ["spa"], readHiddenLayer: true } },
    ]);
  });

  it("sin cambiarla el patch de idiomas no la lleva", () => {
    const change = diffReanalyzeChange(
      { nerEnabled: true, ocrLanguages: ["spa"], readHiddenLayer: true },
      { nerEnabled: true, ocrLanguages: ["spa", "eng"], readHiddenLayer: true },
    );
    expect(change).toEqual({ ocr: { languages: ["spa", "eng"] } });
  });

  it("la nota avisa el re-análisis solo con un documento abierto y la casilla cambiada", () => {
    expect(readHiddenLayerHint({ checked: true, saved: false, documentOpen: true })).toBe(
      "Al guardar se vuelve a analizar el documento abierto. Tus ediciones se conservan.",
    );
    expect(readHiddenLayerHint({ checked: true, saved: false, documentOpen: false })).toContain(
      "Solo cambia los escaneos que traen texto",
    );
    expect(readHiddenLayerHint({ checked: false, saved: false, documentOpen: true })).toContain(
      "Viene apagada",
    );
  });

  it("ningún texto de la casilla dice OCR ni capa (UX §11c.6)", () => {
    for (const checked of [true, false]) {
      for (const saved of [true, false]) {
        const text = readHiddenLayerHint({ checked, saved, documentOpen: true });
        expect(text).not.toMatch(/OCR|capa/i);
      }
    }
  });
});
