/**
 * Frente 8 de la 1.2. M2 y pico posterior, sin OCR en los reportes.
 * Cada caso se abre en un Electron frío y conserva la serie de RSS y los
 * intervalos de conversión y alineación (ADR-146 §7ter, ADR-243 §11).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { extname } from "node:path";

import type { IPipelineOrchestrator } from "@anonly/anonymization-core";
import { chromium } from "@playwright/test";

import { expect, openApp, test } from "../e2e/support/electronApp.js";
import type { E2eFilePayload } from "../e2e/support/fixtures.js";
import { excelFile, LINE, officeMime, powerPointFile, wordFile } from "../fixtures/office.js";

import { measureColdImport, type RunReport } from "./support/memoryProfile.js";
import { samplesBetween, peakSumBytesOrNull } from "./support/memorySampler.js";

const directory = ".measure/converted";
const mime = { ...officeMime, pdf: "application/pdf", png: "image/png" };

type Format = keyof typeof mime;
interface Scenario {
  readonly id: string;
  readonly file: () => Promise<E2eFilePayload>;
  readonly cleanWord?: boolean;
}

function payload(kind: Format, buffer: Buffer): E2eFilePayload {
  return { name: "prueba." + kind, mimeType: mime[kind], buffer };
}

// El extremo denso de la muestra real ronda 5.000 caracteres y 770 palabras.
// Rotar el vocabulario evita que las páginas sean copias idénticas.
function denseWord(count: number): Promise<ArrayBuffer> {
  const words =
    "pago plazo firma actual prueba archivo local entrega recibo copia modelo libro texto informe control fecha".split(
      " ",
    );
  const pages = Array.from({ length: count }, (_, i) => {
    const sentence = words
      .slice(i % words.length)
      .concat(words.slice(0, i % words.length))
      .join(" ");
    const start = i === 0 ? LINE : "Registro de prueba " + i;
    return (start + " " + (sentence + " ").repeat(55)).slice(0, 5000).trimEnd().padEnd(5000, ".");
  });
  return wordFile(pages);
}

/** JPEG distintos y decodificables. Se generan fuera del proceso que se mide. */
async function illustratedWord(): Promise<ArrayBuffer> {
  const browser = await chromium.launch();
  try {
    const generator = await browser.newPage();
    const images: Buffer[] = [];
    for (let i = 0; i < 100; i++) {
      const data = await generator.evaluate((seed) => {
        const canvas = document.createElement("canvas");
        canvas.width = 900;
        canvas.height = 600;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Sin canvas");
        const image = ctx.createImageData(canvas.width, canvas.height);
        let state = seed;
        for (let j = 0; j < image.data.length; j += 4) {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          image.data[j] = state >>> 24;
          image.data[j + 1] = (state >>> 16) & 255;
          image.data[j + 2] = (state >>> 8) & 255;
          image.data[j + 3] = 255;
        }
        ctx.putImageData(image, 0, 0);
        return canvas.toDataURL("image/jpeg", 0.65).slice("data:image/jpeg;base64,".length);
      }, i + 1);
      images.push(Buffer.from(data, "base64"));
    }
    return await wordFile(
      images.map((_, i) => LINE + " figura " + i),
      images,
    );
  } finally {
    await browser.close();
  }
}

/** ADR-239. Imagen en el límite exacto, generada fuera de Electron. */
async function imageAtLimit(): Promise<ArrayBuffer> {
  const browser = await chromium.launch();
  try {
    const generator = await browser.newPage();
    const data = await generator.evaluate((line) => {
      const canvas = document.createElement("canvas");
      canvas.width = 5000;
      canvas.height = 10000;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Sin canvas");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "black";
      ctx.font = "120px sans-serif";
      for (let y = 320; y < canvas.height; y += 320) ctx.fillText(line, 400, y);
      return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
    }, LINE);
    return Uint8Array.from(Buffer.from(data, "base64")).buffer;
  } finally {
    await browser.close();
  }
}

function synthetic(id: string, kind: Format, build: () => Promise<ArrayBuffer>): Scenario {
  return {
    id,
    cleanWord: kind === "docx",
    file: async () => payload(kind, Buffer.from(await build())),
  };
}

function realFiles(): Scenario[] {
  return Object.keys(process.env)
    .filter((key) => /^ANONLY_REAL_DOC_\d+$/.test(key))
    .sort()
    .map((key, i) => ({
      id: "real-" + (i + 1),
      file: async () => {
        const path = process.env[key] ?? "";
        const ext = extname(path).toLowerCase().slice(1);
        if (ext !== "pdf" && ext !== "docx" && ext !== "xlsx" && ext !== "pptx")
          throw new Error("Formato de muestra desconocido");
        const bytes = await readFile(path).catch(() => {
          throw new Error("No se pudo leer " + key);
        });
        return payload(ext, bytes);
      },
    }));
}

function jobPeak(run: RunReport, type: string): number | null {
  const start = run.workerEvents.find((e) => e.type === type && e.delta === 1);
  const end = run.workerEvents.find((e) => e.type === type && e.delta === -1);
  if (!start || !end) return null;
  return peakSumBytesOrNull(samplesBetween(run.samples, start.atMs, end.atMs));
}

const cases: Scenario[] = [
  synthetic("png-50mp", "png", imageAtLimit),
  synthetic("word-50k", "docx", () => denseWord(10)),
  synthetic("excel", "xlsx", excelFile),
  synthetic("powerpoint", "pptx", powerPointFile),
  ...realFiles(),
  synthetic("word-images", "docx", illustratedWord),
  synthetic("word-4m", "docx", () => denseWord(800)),
  synthetic("word-3m", "docx", () => denseWord(600)),
];

for (const scenario of cases) {
  test(scenario.id, async ({ page, electronApp, electronUserDataDir }) => {
    test.setTimeout(1_900_000);
    const file = await scenario.file();
    await openApp(page, "networkidle");
    const run = await measureColdImport(page, electronApp, electronUserDataDir, file, 1_800_000);
    const overview = run.ok
      ? await page.evaluate(() => {
          function hasOverview(
            value: unknown,
          ): value is Pick<IPipelineOrchestrator, "getDocumentOverview"> {
            return (
              typeof value === "object" &&
              value !== null &&
              "getDocumentOverview" in value &&
              typeof value.getDocumentOverview === "function"
            );
          }
          const id = globalThis.__anonlyMemoryRun?.documentId;
          const core = globalThis.__anonlyCore;
          if (!core || !id) throw new Error("Falta el documento medido");
          if (!("orchestrator" in core) || !hasOverview(core.orchestrator)) {
            throw new Error("El build de prueba no expuso getDocumentOverview");
          }
          const { pageCount, docxUnavailable } = core.orchestrator.getDocumentOverview(id);
          return { pageCount, docxUnavailable };
        })
      : null;
    const summary = {
      id: scenario.id,
      physicalMemoryBytes: totalmem(),
      inputBytes: file.buffer.length,
      ...overview,
      ok: run.ok,
      totalMs: run.totalMs,
      m2: run.peakSumBytes,
      postReady: run.postReadyPeakBytes,
      position: run.peakPosition,
      convert: jobPeak(run, file.mimeType === mime.png ? "convert-image" : "convert-office"),
      align: jobPeak(run, "align-docx"),
      jobs: run.workerPeakByType,
    };
    await mkdir(directory, { recursive: true });
    await writeFile(
      directory + "/" + scenario.id + ".json",
      JSON.stringify({ ...summary, samples: run.samples, workerEvents: run.workerEvents }),
    );
    process.stdout.write(JSON.stringify(summary) + "\n");
    expect(run.ok).toBe(true);
    expect(run.peakSumBytes).toBeGreaterThan(0);
    expect(run.peakPosition).not.toBe("before-imported");
    if (file.mimeType === mime.png) {
      expect(overview?.pageCount).toBe(1);
      expect(run.workerPeakByType["convert-image"]).toBe(1);
      expect(summary.convert).toBeGreaterThan(0);
    }
    if (scenario.cleanWord) {
      expect(overview?.docxUnavailable).toBeUndefined();
      expect(run.workerPeakByType["align-docx"]).toBe(1);
    }
  });
}
