import { readFile } from "node:fs/promises";

import type { Occurrence } from "@anonly/shared";

import { tabPdf, tabProfiles } from "../perf/support/tabPdf.js";

import { expect, openApp, test } from "./support/electronApp.js";
import { installSettingsOverride } from "./support/settingsOverride.js";

// Mismos textos y densidades que en la comparación WASM/WebGPU. Solo datos sintéticos.
const headers = [
  "María López se reunió con Juan Pérez en Buenos Aires. Domicilio de la reunión, San Martín 1240.",
  "El informe de Carlos García y Ana González se presentó en Córdoba. Dirección, Belgrano 123.",
  "Laura Torres y José Fernández firmaron el contrato en Rosario el lunes pasado.",
  "Daniel Rodríguez vive en Mendoza. Sofía Ramírez certificó su firma en el domicilio indicado.",
  "Valentina Suárez y Nicolás Romero solicitaron una copia en la oficina de Mar del Plata.",
];
const inputs = ["dense", "variable", "long"] as const;

type Bus = {
  on(channel: "pipeline", event: string, handler: (p: { documentId: string }) => void): void;
  on(
    channel: "ner",
    event: "ENTITY_FOUND",
    handler: (p: { documentId: string; occurrence: Occurrence }) => void,
  ): void;
  on(
    channel: "ner",
    event: "NER_PAGE_FINISHED",
    handler: (p: { documentId: string; pageIndex: number }) => void,
  ): void;
};

// Mantener las repeticiones. Ignorar orden, identificadores aleatorios y ruido de punto flotante.
function line(doc: string, o: Occurrence) {
  const { x, y, width, height } = o.bbox;
  const box = [x, y, width, height].map((v) => v.toFixed(3)).join(",");
  return [
    doc,
    String(o.pageIndex + 1).padStart(2, "0"),
    o.entityType,
    JSON.stringify(o.value),
    o.wordSpan?.startIndex,
    o.wordSpan?.endIndexExclusive,
    box,
  ].join(" | ");
}

test("NER conserva las detecciones de WASM por documento y página", async ({ page }, info) => {
  test.setTimeout(240_000);
  await installSettingsOverride(page, { performancePreset: "medium", nerEnabled: true });
  await openApp(page, "networkidle");
  await page.waitForFunction(() => !!globalThis.__anonlyCore);
  const trace = await page.evaluateHandle(() => {
    const { bus } = globalThis.__anonlyCore as unknown as { bus: Bus };
    const ids: string[] = [];
    const ready: string[] = [];
    const failed: string[] = [];
    const pages: { documentId: string; pageIndex: number }[] = [];
    const hits: { documentId: string; occurrence: Occurrence }[] = [];
    bus.on("pipeline", "DOCUMENT_IMPORTED", ({ documentId }) => ids.push(documentId));
    bus.on("pipeline", "PIPELINE_READY", ({ documentId }) => ready.push(documentId));
    bus.on("pipeline", "PIPELINE_FAILED", ({ documentId }) => failed.push(documentId));
    bus.on("ner", "NER_PAGE_FINISHED", ({ documentId, pageIndex }) =>
      pages.push({ documentId, pageIndex }),
    );
    bus.on("ner", "ENTITY_FOUND", ({ documentId, occurrence }) =>
      hits.push({ documentId, occurrence }),
    );
    return { ids, ready, failed, pages, hits };
  });
  try {
    const files = await Promise.all(
      inputs.map(async (name) => {
        const lengths = tabProfiles[name];
        const prefixes = lengths.map((_, i) => headers[i % headers.length] ?? "");
        return {
          name: name + ".pdf",
          mimeType: "application/pdf",
          buffer: await tabPdf(lengths, prefixes),
        };
      }),
    );
    await page.locator('input[type="file"][multiple]').setInputFiles(files);
    await expect
      .poll(() => trace.evaluate((t) => t.failed.length > 0 || t.ready.length >= 3), {
        timeout: 210_000,
      })
      .toBe(true);
    const { ids, ready, failed, pages, hits } = await trace.jsonValue();
    expect(failed).toEqual([]);
    expect(ids).toHaveLength(inputs.length);
    expect(new Set(ids).size).toBe(inputs.length);
    expect(ready).toEqual(ids);
    const expectedPages = inputs.flatMap((name, i) =>
      tabProfiles[name].map((_, pageIndex) => ({ documentId: ids[i], pageIndex })),
    );
    expect(pages).toHaveLength(expectedPages.length);
    expect(pages).toEqual(expect.arrayContaining(expectedPages));
    const actual =
      hits
        .map(({ documentId, occurrence }) => {
          const name = inputs[ids.indexOf(documentId)];
          if (!name) throw new Error("Detección de un documento ajeno a la cola");
          return line(name, occurrence);
        })
        .sort()
        .join("\n") + "\n";
    const expected = (await readFile("tests/quality/baselines/ner-wasm-v1.txt", "utf8")).replaceAll(
      "\r\n",
      "\n",
    );
    if (actual !== expected) {
      await info.attach("ner-observado.txt", { body: actual, contentType: "text/plain" });
    }
    expect(actual).toBe(expected);
  } finally {
    await trace.dispose();
  }
});
