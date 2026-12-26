/** Suelta un PDF en la app y devuelve lo que pasó por el bus. Lo comparten las mediciones de esta carpeta. */
import type { Page } from "@playwright/test";

import { rasterizeToScannedPdf } from "../e2e/support/scannedPdf.js";
import { installSettingsOverride } from "../e2e/support/settingsOverride.js";

import { TIMED_EVENTS, type BrowserCollector, type MeasuredDocument } from "./collect.js";

/**
 * `MEASURE_SCAN=1` rasteriza cada documento antes de importarlo: el mismo
 * contenido, sin capa de texto, o sea que el pipeline tiene que llegar a las
 * entidades **vía OCR**.
 *
 * Es la única forma que hay hoy de medir la calidad del OCR. El dataset de
 * referencia no tiene documentos escaneados —y no los puede tener sin
 * commitear binarios que CI no sabe regenerar, porque rasterizar necesita un
 * canvas de browser— así que el escaneo se hace **en el momento**, dentro de
 * la misma página, con el helper que ya usa el escenario 2 de `tests/e2e/`.
 *
 * El ground truth es el del documento de texto: son el mismo documento. La
 * diferencia entre las dos corridas **es** la calidad del OCR.
 */
export function scanMode(): boolean {
  return process.env.MEASURE_SCAN === "1";
}

export async function measureOne(
  page: Page,
  documentId: string,
  pdfBuffer: ArrayBuffer,
): Promise<MeasuredDocument> {
  /*
   * Página nueva por documento. No es una preferencia de estilo: una vez
   * importado un documento la app muestra el visor y el `input[type=file]`
   * deja de existir, así que no hay dónde soltar el segundo.
   *
   * El costo es que cada documento vuelve a cargar el modelo de NER (~2 s).
   * Se reporta aparte —columna `modelo`— justamente para poder descontarlo:
   * lo que comparan A/B/C es el tiempo POR PÁGINA, no el arranque.
   */
  // ADR-194 §8: la medición no deja que Automático elija el nivel del equipo.
  await installSettingsOverride(page, {});
  await page.goto("/", { waitUntil: "networkidle" });
  // El hook de dev de `core-adapter/index.ts`; sin él no hay bus que escuchar.
  await page.waitForFunction(() => "__anonlyCore" in globalThis, undefined, { timeout: 60_000 });

  /*
   * El rasterizado va ANTES de instalar el recolector: es preparación del
   * insumo, no parte del pipeline, y cronometrarlo ensuciaría los tiempos.
   */
  const file = scanMode()
    ? await rasterizeToScannedPdf(page, new Uint8Array(pdfBuffer))
    : {
        name: `${documentId}.pdf`,
        mimeType: "application/pdf",
        buffer: Buffer.from(pdfBuffer),
      };

  // Recolector nuevo por documento: se instala ANTES de soltar el archivo.
  await page.evaluate(
    ({ timed, id }: { timed: ReadonlyArray<readonly [string, string]>; id: string }) => {
      const core = globalThis.__anonlyCore;
      if (core === undefined) throw new Error("__anonlyCore ausente: ¿el dev server corre en dev?");

      const timings = new Map<string, { first: number; last: number; count: number }>();
      const occurrences = new Map<string, never>();
      const groups = new Map<string, never>();
      let ok = true;

      const mark = (event: string): void => {
        const now = performance.now();
        const prev = timings.get(event);
        timings.set(
          event,
          prev === undefined
            ? { first: now, last: now, count: 1 }
            : { first: prev.first, last: now, count: prev.count + 1 },
        );
      };

      for (const [channel, event] of timed) {
        core.bus.on(channel, event, () => {
          mark(event);
          if (event === "PIPELINE_FAILED") ok = false;
        });
      }

      const collectOccurrence = (payload: unknown): void => {
        const { occurrence } = payload as { occurrence: { id: string } };
        occurrences.set(occurrence.id, occurrence as never);
      };
      core.bus.on("regex", "ENTITY_FOUND", collectOccurrence);
      core.bus.on("ner", "ENTITY_FOUND", collectOccurrence);

      // Por id y con el ÚLTIMO estado, igual que `tests/quality/run-document.ts`:
      // un grupo gana `enabled`/`needsReview` por UPDATED (ADR-094 §3), así
      // que quedarse con el payload de creación contaría de menos.
      const collectGroup = (payload: unknown): void => {
        const { group } = payload as { group: { id: string } };
        groups.set(group.id, group as never);
      };
      core.bus.on("grouping", "ENTITY_GROUP_CREATED", collectGroup);
      core.bus.on("grouping", "ENTITY_GROUP_UPDATED", collectGroup);

      globalThis.__anonlyMeasure = {
        documentId: id,
        startedAt: performance.now(),
        timings,
        occurrences,
        groups,
        isOk: () => ok,
      };
    },
    { timed: TIMED_EVENTS, id: documentId },
  );

  await page.locator('input[type="file"]').setInputFiles(file);

  // `PIPELINE_READY` o `PIPELINE_FAILED`: los dos cierran la medición.
  await page.waitForFunction(
    () => {
      const m = globalThis.__anonlyMeasure;
      return (
        m !== undefined && (m.timings.has("PIPELINE_READY") || m.timings.has("PIPELINE_FAILED"))
      );
    },
    undefined,
    { timeout: 240_000 },
  );

  return page.evaluate((): MeasuredDocument => {
    const m = globalThis.__anonlyMeasure as BrowserCollector;
    const ready = m.timings.get("PIPELINE_READY") ?? m.timings.get("PIPELINE_FAILED");
    return {
      documentId: m.documentId,
      startedAt: m.startedAt,
      readyAt: ready?.last ?? m.startedAt,
      timings: [...m.timings.entries()].map(([event, t]) => ({ event, ...t })),
      occurrences: [...m.occurrences.values()],
      groups: [...m.groups.values()],
      ok: m.isOk(),
    };
  });
}
