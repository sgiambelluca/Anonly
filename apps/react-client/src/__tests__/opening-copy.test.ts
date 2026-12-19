import { PipelineStage } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  FORMAT_NAME,
  formatColorFor,
  openingCopyFor,
  openingKindFor,
} from "../components/screens/openingCopy.js";
import { resolveScanProgress } from "../components/screens/scanProgress.js";
import { resolveScanSteps } from "../components/screens/scanStepFlow.js";

// ADR-247 §2 y Components.md §13c.2: «Abriendo» cambia según el formato.

describe("openingKindFor", () => {
  it("el sourceFormat reconocido gana a la extensión", () => {
    expect(openingKindFor("docx", "algo.pdf")).toBe("word");
    expect(openingKindFor("tiff", null)).toBe("image");
  });

  it("sin sourceFormat (todavía convirtiendo) usa la extensión del archivo", () => {
    expect(openingKindFor(null, "Contrato.DOCX")).toBe("word");
    expect(openingKindFor(null, "sueldos.xlsx")).toBe("excel");
    expect(openingKindFor(null, "deck.pptx")).toBe("powerpoint");
    expect(openingKindFor(null, "foto.jpg")).toBe("image");
    expect(openingKindFor(null, "scan.tif")).toBe("image");
  });

  it("sin formato ni extensión conocida se muestra como un PDF", () => {
    expect(openingKindFor(null, "archivo")).toBe("pdf");
    expect(openingKindFor(null, "archivo.bin")).toBe("pdf");
    expect(openingKindFor(null, null)).toBe("pdf");
  });
});

describe("openingCopyFor", () => {
  it("cada formato tiene la descripción, la barra y la nota de ADR-247 §2", () => {
    expect(openingCopyFor("pdf")).toEqual({
      stepDescription: "Carga el archivo",
      label: "Abriendo el documento…",
      hint: null,
      countsPages: false,
    });
    expect(openingCopyFor("word").label).toBe("Convirtiendo el Word en páginas…");
    expect(openingCopyFor("excel").hint).toBe("Cada hoja sale como la imprimiría Excel.");
    expect(openingCopyFor("powerpoint").stepDescription).toBe("Pasa cada diapositiva a una página");
    expect(openingCopyFor("image")).toMatchObject({
      stepDescription: "Arma una página por imagen",
      label: "Abriendo las imágenes…",
      countsPages: true,
    });
  });

  it("el nombre y el color del formato son los de su chip", () => {
    expect(FORMAT_NAME.word).toBe("Word");
    expect(formatColorFor("word")).toBe("#2563eb");
    expect(formatColorFor("image")).toBe("#7c3aed");
  });
});

describe("«Abriendo» en los pasos y en la barra", () => {
  it("el paso «Abriendo» toma la descripción del formato; los otros tres no cambian", () => {
    const steps = resolveScanSteps(PipelineStage.Importing, new Set(), "Pasa el Word a páginas");
    expect(steps.map((step) => step.description)).toEqual([
      "Pasa el Word a páginas",
      "Saca el texto de cada página",
      "Busca datos sensibles",
      "Agrupa lo encontrado",
    ]);
    expect(steps).toHaveLength(4);
  });

  it("«Leyendo» sin OCR dice que el documento ya tenía texto", () => {
    const steps = resolveScanSteps(PipelineStage.Detecting, new Set([PipelineStage.Importing]));
    expect(steps[1]?.description).toBe("El documento ya tenía texto");
  });

  it("una imagen cuenta «página N de M» mientras se arma; un Office no", () => {
    const base = {
      stage: PipelineStage.Importing,
      current: 3,
      total: 12,
      pageCount: 0,
      modelLoadingProgress: null,
      lastOcrPageIndex: null,
    };
    expect(resolveScanProgress({ ...base, countsOpeningPages: true })).toEqual({
      kind: "determinate",
      percent: 25,
      counter: { current: 3, total: 12 },
    });
    expect(
      resolveScanProgress({ ...base, current: 0, total: 1, countsOpeningPages: false }),
    ).toEqual({ kind: "indeterminate" });
  });
});
