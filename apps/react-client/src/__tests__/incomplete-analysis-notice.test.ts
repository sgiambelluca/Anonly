/**
 * `incomplete-analysis-notice.test.ts` — el aviso de "terminó, pero
 * incompleto". El caso que lo motivó está en `incompleteAnalysisNotice.ts`:
 * los 11 jobs de NER caídos y la app diciendo "Listo". Desde ADR-279 sale de
 * las páginas del resumen y dice cuáles son.
 */
import { PipelineStage } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import { getIncompleteAnalysisNotice } from "../components/toolbar/incompleteAnalysisNotice.js";
import { describePages, incompletePages } from "../components/viewer/incompletePages.js";

import { makeOverview } from "./helpers/overviewFixtures.js";

const NONE = { unread: [], namesNotSearched: [] };

describe("incompletePages", () => {
  it("lee las dos marcas de cada página del resumen", () => {
    const size = { width: 1, height: 1 };
    const overview = makeOverview([
      size,
      { ...size, unread: true },
      { ...size, namesNotSearched: true },
    ]);
    expect(incompletePages(overview)).toEqual({ unread: [1], namesNotSearched: [2] });
    expect(incompletePages(null)).toEqual(NONE);
  });

  it("nombra las páginas en rangos", () => {
    expect(describePages([3])).toBe("la página 4");
    expect(describePages([3, 4])).toBe("las páginas 4 y 5");
    expect(describePages([8, 9, 10])).toBe("las páginas 9 a 11");
    expect(describePages([1, 4, 8, 9, 10])).toBe("las páginas 2, 5 y 9 a 11");
  });
});

describe("getIncompleteAnalysisNotice", () => {
  it("no avisa nada cuando se analizó todo", () => {
    expect(getIncompleteAnalysisNotice(PipelineStage.Ready, {}, NONE)).toBeNull();
  });

  it("dice en qué páginas no se buscaron nombres, y lo marca como riesgo de detección", () => {
    const notice = getIncompleteAnalysisNotice(
      PipelineStage.Ready,
      {},
      { unread: [], namesNotSearched: [8, 9, 10] },
    );
    expect(notice).toEqual({
      message: "No se buscaron nombres en las páginas 9 a 11. Puede haber datos sin ocultar.",
      affectsDetection: true,
    });
  });

  it("junta lo que no se leyó y lo que quedó sin nombres en un solo aviso", () => {
    const notice = getIncompleteAnalysisNotice(
      PipelineStage.Done,
      {},
      { unread: [3], namesNotSearched: [5, 6] },
    );
    expect(notice?.message).toBe(
      "No se pudo leer la página 4. No se buscaron nombres en las páginas 6 y 7. " +
        "Puede haber datos sin ocultar.",
    );
  });

  it("un trabajo que falló y después se resolvió ya no avisa", () => {
    expect(
      getIncompleteAnalysisNotice(PipelineStage.Ready, { "ner-page": 11, "ocr-page": 2 }, NONE),
    ).toBeNull();
  });

  it("un fallo de render no se anuncia como riesgo de detección, y la detección le gana", () => {
    const failed = { "render-page": 4 };
    const notice = getIncompleteAnalysisNotice(PipelineStage.Ready, failed, NONE);
    expect(notice?.affectsDetection).toBe(false);
    expect(notice?.message).toMatch(/vista previa/);
    expect(
      getIncompleteAnalysisNotice(PipelineStage.Ready, failed, { ...NONE, unread: [0] })
        ?.affectsDetection,
    ).toBe(true);
  });

  it("no avisa mientras el pipeline todavía corre: el reintento puede salvarlo", () => {
    for (const stage of [PipelineStage.Detecting, PipelineStage.Extracting, PipelineStage.Idle]) {
      expect(getIncompleteAnalysisNotice(stage, {}, { ...NONE, unread: [0] })).toBeNull();
    }
  });

  it("no nombra motores ni códigos internos (ADR-087 §4)", () => {
    const pages = { unread: [0], namesNotSearched: [1] };
    expect(getIncompleteAnalysisNotice(PipelineStage.Ready, {}, pages)?.message).not.toMatch(
      /NER|OCR|worker|ner-page|ocr-page/i,
    );
  });
});
