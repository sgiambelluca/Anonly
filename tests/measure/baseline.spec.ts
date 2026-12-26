/**
 * Harness de medición — la **línea de base** de
 * `roadmap/rendimiento/Optimizacion_De_Rendimiento.md`.
 *
 * **Por qué corre en un browser y no en Node.** Los dos números que hacen
 * falta son inseparables del entorno real:
 *
 * 1. *Calidad con NER encendido.* El kernel resuelve el modelo contra
 *    `env.localModelPath = "/models/ner/"`, una ruta de servidor — en Node no
 *    existe y por eso `tests/quality/` mide con NER apagado (ADR-095 §5).
 *    Acá el dev server la sirve desde `public/`, así que el modelo carga de
 *    verdad.
 * 2. *Tiempos representativos.* En Node, Transformers.js usa el backend
 *    nativo de onnxruntime; en el browser usa WASM. Medido: **82 ms contra
 *    1590 ms** para las mismas 256 palabras — 19×. Un número de Node no
 *    describiría el producto.
 *
 * Prerequisito: `pnpm assets:mirror` (igual que `tests/e2e/`, ver su README).
 *
 * **Esto no es un gate**: no afirma umbrales, mide y reporta. Se corre a mano
 * antes y después de un cambio para comparar.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import type { BaselineRuntime } from "../quality/baseline/schema.js";
import { classifyGroups } from "../quality/classify-groups.js";
import { aggregateEvaluations, evaluateDocument } from "../quality/evaluate.js";
import { loadReferenceDataset } from "../quality/load-reference-dataset.js";
import { formatReport } from "../quality/print-report.js";

import type { MeasuredDocument } from "./collect.js";
import { measureOne, scanMode } from "./measure-document.js";

/**
 * ADR-147 §6: el runtime es parte de la identidad de la baseline, y el
 * comparador exige que coincida — tiene que salir de ACÁ (el único lugar que
 * sabe de verdad qué corrió esta medición), no asumirse después en
 * `tests/quality/baseline/generate-candidate.ts`, que solo ve el JSON que
 * este archivo escribe en disco.
 *
 * Este harness corre siempre dentro de una `page` de Playwright — nunca en
 * Node, es la razón de ser de este archivo (ver el comentario de cabecera:
 * "en el browser usa WASM"). `playwright.measure.config.ts` declara hoy un
 * solo proyecto, `"chromium"`, para el que Transformers.js resuelve NER por
 * WASM (nunca el backend nativo de Node). Si algún día se agrega otro
 * proyecto (Firefox, WebKit, un runtime headless distinto), este `throw`
 * fuerza a decidir su `BaselineRuntime` explícitamente en vez de heredar
 * `"chromium-wasm"` en silencio para un backend que no se verificó.
 */
function detectRuntime(projectName: string): BaselineRuntime {
  if (projectName === "chromium") return "chromium-wasm";
  throw new Error(
    `No hay un BaselineRuntime definido para el proyecto de Playwright "${projectName}". ` +
      "Decidilo explícitamente en tests/measure/baseline.spec.ts (ADR-147 §6) antes de medir con él.",
  );
}

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(HERE, "../../.measure");

/** Documentos a medir; `MEASURE_DOCS=doc-001,doc-016` acota la corrida. */
function selectedDocumentIds(): ReadonlyArray<string> | undefined {
  const raw = process.env.MEASURE_DOCS;
  if (raw === undefined || raw.trim().length === 0) return undefined;
  return raw.split(",").map((s) => s.trim());
}

test("línea de base sobre el dataset de referencia, con NER encendido", async ({
  page,
}, testInfo) => {
  const runtime = detectRuntime(testInfo.project.name);
  const dataset = await loadReferenceDataset();
  const only = selectedDocumentIds();
  const documents = only ? dataset.filter((d) => only.includes(d.entry.documentId)) : dataset;
  expect(documents.length, "el dataset de referencia vino vacío").toBeGreaterThan(0);

  const results: MeasuredDocument[] = [];

  for (const doc of documents) {
    const measured = await measureOne(page, doc.entry.documentId, doc.pdfBuffer);
    results.push(measured);
    // Un documento que falla no aborta la corrida: se reporta y se sigue, que
    // es lo útil cuando se compara un antes y un después.
    if (!measured.ok)
      console.warn(`${doc.entry.documentId}: el pipeline terminó en PIPELINE_FAILED`);
  }

  // Calidad: se reusa el evaluador de ADR-095 tal cual, alimentado con lo
  // que capturó el browser en vez de con una corrida de Node. La regla de
  // matcheo queda en un solo lugar (`tests/quality/matching.ts`).
  //
  // Ojo con lo que este número significa HOY: `evaluateDocument` excluye del
  // recall las entidades `detector: "ner"` (ADR-095 §5), así que el recall
  // sigue siendo el de Regex aunque NER esté encendido. Lo que sí cambia es
  // la PRECISIÓN, que ahora incluye las detecciones de NER. Medir recall de
  // NER pide extender el evaluador — decisión abierta.
  const evaluations = documents.map((doc, i) => {
    const measured = results[i]!;
    const occurrencesById = new Map(measured.occurrences.map((o) => [o.id, o]));
    const { detections, suggestions } = classifyGroups(measured.groups, occurrencesById);
    return evaluateDocument(doc.truth, detections, suggestions.length);
  });
  console.log(
    `\n${scanMode() ? "*** MODO ESCANEO: el pipeline llegó a las entidades vía OCR ***\n" : ""}` +
      `${formatReport(aggregateEvaluations(evaluations), { nerActive: true })}`,
  );

  console.log("\nTiempos por documento (ms):");
  for (const r of results) {
    const ner = r.timings.find((t) => t.event === "NER_FINISHED");
    const modelReady = r.timings.find((t) => t.event === "NER_MODEL_READY");
    const parsed = r.timings.find((t) => t.event === "DOCUMENT_PARSED");
    const fmt = (v: number | undefined): string =>
      v === undefined ? "     —" : (v - r.startedAt).toFixed(0).padStart(6);
    console.log(
      `  ${r.documentId}  total=${(r.readyAt - r.startedAt).toFixed(0).padStart(6)}` +
        `  pdf=${fmt(parsed?.last)}  modelo=${fmt(modelReady?.last)}  ner=${fmt(ner?.last)}`,
    );
  }

  await mkdir(OUT_DIR, { recursive: true });
  const outFile = resolve(OUT_DIR, `${process.env.MEASURE_LABEL ?? "baseline"}.json`);
  await writeFile(
    outFile,
    JSON.stringify({ capturedAt: new Date().toISOString(), runtime, results }, null, 2),
  );
  console.log(`\nMedición escrita en ${outFile}`);
});
