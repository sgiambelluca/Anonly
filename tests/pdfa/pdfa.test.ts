/**
 * Gate `pnpm test:pdfa` (ADR-246 §6): cada PDF que exporta la app con PDF/A pasa
 * veraPDF en su nivel, con 0 reglas fallidas. Usa el Export Engine real por el
 * camino sin worker (ADR-035), con un `RenderPageProvider` de prueba que entrega
 * imágenes ya codificadas, y el PDF Engine real para releer la capa del PDF con
 * texto (ADR-244 §7).
 *
 * **Ejecuta o falla** (ADR-149 §1): si no hay veraPDF, el gate falla, no se saltea.
 * La CLI se busca en la variable de entorno `ANONLY_VERAPDF` (la ruta a
 * `verapdf` o `verapdf.bat`); Java 11 o más nuevo tiene que estar en el PATH o en
 * `JAVA_HOME`. veraPDF es herramienta de desarrollo: no viaja con la app.
 *
 * Cubre: PDF imagen (2B) y PDF con texto latino y no latino (2U), con y sin hoja
 * de referencia; más un control negativo: el mismo export sin PDF/A, validado
 * como 2B, tiene que fallar (prueba que el validador corre).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ExportEngine } from "@anonly/export-engine";
import { PdfEngine } from "@anonly/pdf-engine";
import {
  DetectionSource,
  EntityType,
  ReplacementMode,
  type Document,
  type EntityGroup,
  type ExportOptions,
  type Word,
} from "@anonly/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  baselineJpeg,
  baselinePng,
} from "../../packages/anonymization-core/export-engine/src/__tests__/fixtures/baseline-images.js";
import { createEngineContext } from "../security/support/engine-context.js";

vi.mock("pdfjs-dist", async () => await import("pdfjs-dist/legacy/build/pdf.mjs"));

const ENV_VAR = "ANONLY_VERAPDF";

interface Verdict {
  readonly file: string;
  readonly compliant: boolean;
  readonly failedRules: number;
}

/** Valida los archivos con la CLI de veraPDF y devuelve un veredicto por archivo. */
function validate(cli: string, flavour: "2b" | "2u", files: ReadonlyArray<string>): Verdict[] {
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

function word(text: string, x: number, y: number, width: number): Word {
  return { text, bbox: { x, y, width, height: 12 }, pageIndex: 0, confidence: 1, source: "pdf" };
}

function documentWith(words: ReadonlyArray<Word>): Document {
  return {
    id: "doc-pdfa",
    name: "sintetico.pdf",
    pageCount: 1,
    pages: [
      {
        index: 0,
        width: 300,
        height: 200,
        words,
        text: words.map((w) => w.text).join(" "),
        requiresOCR: false,
        ocrCompleted: false,
      },
    ],
    metadata: { pdfVersion: "1.7", encrypted: false, hasForms: false },
    sourceKind: "text",
    sourceFormat: "pdf",
    importedAt: 0,
  };
}

const LATIN = documentWith([
  word("Informe", 10, 20, 50),
  word("Juan", 70, 20, 30),
  word("Perez", 110, 20, 40),
  word("expediente", 10, 50, 70),
]);
const NON_LATIN = documentWith([
  word("Привет", 10, 20, 50),
  word("你好世界", 70, 20, 50),
  word("مرحبا", 130, 20, 40),
  word("שלום", 10, 50, 40),
  word("Ωmega", 70, 50, 40),
]);

function group(value: string, bbox: Word["bbox"], replacement: string): EntityGroup {
  return {
    id: `g-${value}`,
    type: EntityType.Person,
    canonicalValue: value,
    members: [
      { occurrenceId: `o-${value}`, value, pageIndex: 0, bbox, source: DetectionSource.Regex },
    ],
    replacementMode: ReplacementMode.Placeholder,
    replacementValue: replacement,
    indexInType: 1,
    enabled: true,
    aliases: [],
    replacementValueUserSet: false,
    replacementPreviews: {
      placeholder: replacement,
      mask: replacement,
      synthetic: replacement,
      initials: "",
      placeholderLadder: [replacement],
    },
    needsReview: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe("PDF/A pasa veraPDF (ADR-246 §6)", () => {
  const cli = process.env[ENV_VAR];
  let workDir = "";
  const ctx = createEngineContext();
  const pdfEngine = new PdfEngine();

  beforeAll(async () => {
    // Ejecuta o falla: sin veraPDF no hay gate (ADR-149 §1).
    if (cli === undefined || cli === "" || !existsSync(cli)) {
      throw new Error(
        `No se encontró veraPDF: la variable ${ENV_VAR} tiene que apuntar a la CLI (verapdf o verapdf.bat).`,
      );
    }
    workDir = mkdtempSync(join(tmpdir(), "anonly-pdfa-"));
    await pdfEngine.init(ctx);
  });

  afterAll(() => {
    if (workDir !== "") rmSync(workDir, { recursive: true, force: true });
  });

  async function exportPdf(
    name: string,
    document: Document,
    options: Pick<ExportOptions, "output" | "pdfA" | "includeMarkerLegend">,
  ): Promise<string> {
    const engine = new ExportEngine();
    await engine.init(ctx);
    const first = document.pages[0]?.words[1];
    const groups =
      options.includeMarkerLegend && first !== undefined
        ? [group(first.text, first.bbox, "[PERSONA 01]")]
        : [];
    const jpeg = { bytes: baselineJpeg(), format: "jpeg", widthPx: 24, heightPx: 16 } as const;
    const result = await engine.export(
      {
        documentId: "doc-pdfa",
        document,
        groups,
        rules: [],
        userTypes: [],
        options: {
          imageFormat: "jpeg",
          jpegQuality: 0.85,
          dpi: 150,
          includeOriginalMetadata: false,
          filename: `${name}.pdf`,
          ...options,
        },
        renderPageProvider: {
          renderFull: () => Promise.resolve(jpeg),
          renderFullWithText: (_pageIndex, _replacements, words) =>
            Promise.resolve({
              image: jpeg,
              textVisibility: { status: "ok", visibleWordIndices: words.map((_w, i) => i) },
            }),
          renderLegend: () =>
            Promise.resolve([{ bytes: baselinePng(), format: "png", widthPx: 16, heightPx: 12 }]),
          coverImagePart: () => Promise.reject(new Error("sin Word")),
        },
        exportedPdfReader: {
          readText: (buffer) => pdfEngine.readExportedText(buffer.slice(0), ctx),
        },
      },
      ctx,
    );
    await engine.dispose();
    const path = join(workDir, `${name}.pdf`);
    writeFileSync(path, new Uint8Array(result.buffer));
    return path;
  }

  // Siete exportaciones y tres arranques de la JVM superan los 5 s de
  // Vitest en Windows. El tiempo de la CLI no es un presupuesto de la app.
  it("pdfA exports pass veraPDF", { timeout: 60_000 }, async () => {
    const tool = cli ?? "";
    const image = [
      await exportPdf("imagen", LATIN, {
        output: "pdf-image",
        pdfA: true,
        includeMarkerLegend: false,
      }),
      await exportPdf("imagen-hoja", LATIN, {
        output: "pdf-image",
        pdfA: true,
        includeMarkerLegend: true,
      }),
    ];
    const text = [
      await exportPdf("texto-latino", LATIN, {
        output: "pdf-text",
        pdfA: true,
        includeMarkerLegend: false,
      }),
      await exportPdf("texto-latino-hoja", LATIN, {
        output: "pdf-text",
        pdfA: true,
        includeMarkerLegend: true,
      }),
      await exportPdf("texto-no-latino", NON_LATIN, {
        output: "pdf-text",
        pdfA: true,
        includeMarkerLegend: false,
      }),
      await exportPdf("texto-no-latino-hoja", NON_LATIN, {
        output: "pdf-text",
        pdfA: true,
        includeMarkerLegend: true,
      }),
    ];

    // PDF imagen: PDF/A-2B. PDF con texto: PDF/A-2U (lo cumple el ToUnicode de la capa).
    const verdicts = [...validate(tool, "2b", image), ...validate(tool, "2u", text)];
    expect(verdicts).toHaveLength(6);
    for (const verdict of verdicts) {
      expect(verdict, verdict.file).toMatchObject({ compliant: true, failedRules: 0 });
    }

    // Control negativo: el mismo export sin PDF/A, validado como 2B, falla. Prueba que el validador corre.
    const control = await exportPdf("control", LATIN, {
      output: "pdf-image",
      pdfA: false,
      includeMarkerLegend: false,
    });
    const [controlVerdict] = validate(tool, "2b", [control]);
    expect(controlVerdict?.compliant).toBe(false);
    expect(controlVerdict?.failedRules).toBeGreaterThan(0);
  });
});
