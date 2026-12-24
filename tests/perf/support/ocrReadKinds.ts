/**
 * Reparte los `ocr-page` del informe según para qué se leyó. El bus dice que hubo una lectura, no de
 * qué tipo; eso está en el pedido que el motor le hace a su pool. Los del pool salen en el orden en
 * que entraron, así que el pedido número N es el despacho número N.
 */
import type { Page } from "@playwright/test";

export async function installOcrReadKinds(page: Page): Promise<void> {
  await page.evaluate(() => {
    interface Pool {
      dispatch: (params: { readonly payload?: unknown }) => Promise<unknown>;
    }
    const core = globalThis.__anonlyCore;
    const run = globalThis.__anonlyMemoryRun;
    if (core === undefined || run === undefined) throw new Error("Falta instalar el colector.");
    const { ocr } = (core as unknown as { engines: { ocr: { pool: Pool; orientationPool: Pool } } })
      .engines;
    const fresh = new Set<number>();
    const waiting: string[] = [];
    const kindByJob = new Map<string, string>();

    const orient = ocr.orientationPool.dispatch.bind(ocr.orientationPool);
    ocr.orientationPool.dispatch = (params) => {
      fresh.add((params.payload as { pageIndex: number }).pageIndex);
      return orient(params);
    };
    const read = ocr.pool.dispatch.bind(ocr.pool);
    ocr.pool.dispatch = (params) => {
      const { pageIndex, known, sample } = params.payload as {
        pageIndex: number;
        known?: unknown;
        sample?: unknown;
      };
      if (sample !== undefined) waiting.push("lectura-muestra");
      else if (known !== undefined) waiting.push("lectura-segunda");
      else waiting.push(fresh.delete(pageIndex) ? "lectura-primera" : "lectura-otra");
      return read(params);
    };

    core.bus.on("workers", "WORKER_JOB_DISPATCHED", (payload: unknown) => {
      const { jobId, type } = payload as { jobId: string; type: string };
      if (type !== "ocr-page") return;
      const kind = waiting.shift() ?? "lectura-sin-tipo";
      kindByJob.set(jobId, kind);
      run.workerEvents.push({ type: kind, epochMs: Date.now(), delta: 1 });
    });
    for (const event of ["COMPLETED", "FAILED", "CANCELLED", "TIMEOUT"]) {
      core.bus.on("workers", `WORKER_JOB_${event}`, (payload: unknown) => {
        const { jobId } = payload as { jobId: string };
        const kind = kindByJob.get(jobId);
        if (kind === undefined) return;
        kindByJob.delete(jobId);
        run.workerEvents.push({ type: kind, epochMs: Date.now(), delta: -1 });
      });
    }
  });
}
