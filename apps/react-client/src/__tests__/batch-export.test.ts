import { EngineEvents } from "@anonly/anonymization-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  batchPercent,
  batchResultCopy,
  batchRow,
  type BatchFacts,
} from "../components/export/batchExportCopy.js";
import { buildExportOptions } from "../components/export/exportValidation.js";
import type { DocumentTab } from "../store/documentTabs.js";
import { usePipelineStore } from "../store/pipeline.store.js";
import { useViewerStore } from "../store/viewer.store.js";

// ADR-281 §3: exportar varios, de a uno y a una sola carpeta.

const { emit, suspendPreview } = vi.hoisted(() => ({
  emit: vi.fn(),
  suspendPreview: vi.fn(() => Promise.resolve()),
}));
vi.mock("../core-adapter/index.js", () => ({
  getCore: () => ({ bus: { emit }, orchestrator: { suspendPreview } }),
}));

const { runBatchExport } = await import("../core-adapter/batchExport.js");

const READY: BatchFacts = {
  kind: "ready",
  exporting: false,
  exported: false,
  blockReason: null,
  enabledGroups: 3,
  suggestions: 0,
  incompletePages: 0,
  coveredPages: 0,
  skippedFormats: 0,
};

describe("batchRow", () => {
  it("uno listo arranca elegido; uno ya exportado se elige a mano", () => {
    expect(batchRow(READY)).toMatchObject({ selectable: true, preselected: true, text: "Listo" });
    expect(batchRow({ ...READY, exported: true })).toMatchObject({
      selectable: true,
      preselected: false,
      text: "Ya lo exportaste",
    });
  });

  it("no se pueden elegir los que tienen un choque ni los que se analizan, y se dice por qué", () => {
    const blockReason = "Hay un conflicto sin resolver.";
    expect(batchRow({ ...READY, blockReason })).toMatchObject({
      selectable: false,
      canResolve: true,
      text: blockReason,
    });
    expect(batchRow({ ...READY, kind: "analysing" })?.selectable).toBe(false);
    expect(batchRow({ ...READY, kind: "waiting" })?.text).toBe("Todavía se analiza");
    expect(batchRow({ ...READY, kind: "password" })?.text).toBe("Falta la contraseña");
    expect(batchRow({ ...READY, exporting: true })?.selectable).toBe(false);
    expect(batchRow({ ...READY, kind: "failed" })).toBeNull();
  });

  it("las advertencias se juntan y no bloquean", () => {
    expect(
      batchRow({
        ...READY,
        suggestions: 2,
        incompletePages: 3,
        coveredPages: 1,
        skippedFormats: 1,
      }),
    ).toMatchObject({
      selectable: true,
      preselected: true,
      tone: "warning",
      text: "2 sugerencias sin revisar · 3 páginas sin analizar · 1 página ilegible sale tapada · 1 formato sin aplicar",
    });
    expect(batchRow({ ...READY, enabledGroups: 0 })).toMatchObject({
      preselected: false,
      text: "No tiene nada para ocultar",
    });
  });
});

describe("batchResultCopy y batchPercent", () => {
  it("cuenta lo que se guardó y lo que faltó", () => {
    const saved = { name: "a.pdf", status: "saved" } as const;
    const failed = { name: "b.pdf", status: "export-failed" } as const;
    expect(batchResultCopy([saved, saved], "Salida")).toEqual({
      tone: "success",
      title: "Se guardaron 2 documentos",
      detail: "En la carpeta «Salida»",
    });
    expect(batchResultCopy([saved, failed], "Salida")).toMatchObject({
      tone: "warning",
      title: "Se guardó 1 documento",
      detail: "En la carpeta «Salida». Falta 1.",
    });
    expect(batchResultCopy([failed], "Salida").title).toBe("No se guardó ningún documento");
  });

  it("el avance es el de todos juntos", () => {
    expect(batchPercent(0, 4, null)).toBe(0);
    expect(batchPercent(1, 4, { current: 5, total: 10 })).toBe(38);
  });
});

describe("runBatchExport", () => {
  const options = (filename: string) =>
    buildExportOptions({
      output: "pdf-image",
      defaultBasename: "copia",
      filename,
      includeMarkerLegend: false,
    });
  const tab = (id: string): DocumentTab => ({ id, name: `${id}.pdf`, scope: {} });
  const endSaveFolder = vi.fn();

  beforeEach(() => {
    emit.mockReset();
    suspendPreview.mockClear();
    endSaveFolder.mockClear();
    vi.stubGlobal("window", { anonlyShell: { endSaveFolder } });
    vi.stubGlobal("document", {
      createElement: () => ({ click: () => undefined, remove: () => undefined }),
      body: { appendChild: () => undefined },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Contesta `EXPORT_REQUESTED` como el Core y el contenedor. */
  function answer(
    outcomes: Readonly<Record<string, "saved" | "cancelled" | "error">>,
    tabs: ReadonlyArray<DocumentTab>,
  ): void {
    emit.mockImplementation(
      (_channel: string, event: EngineEvents, payload: { documentId: string }) => {
        const target = tabs.find((item) => item.id === payload.documentId);
        const store = usePipelineStore.forTab(target ?? null);
        if (event === EngineEvents.CANCEL_REQUESTED) {
          store.setState({ exportingVersion: null });
          return;
        }
        const outcome = outcomes[payload.documentId];
        if (outcome === undefined) return;
        queueMicrotask(() => {
          if (outcome === "error") {
            store.setState({ exportingVersion: null, error: { code: "EXPORT_FAILED" } as never });
            return;
          }
          store.setState({
            exportingVersion: null,
            exportedVersion: 0,
            exportResult: { blobUrl: `blob:${payload.documentId}`, sizeBytes: 1 },
          });
          setTimeout(() =>
            store.setState({
              saveOutcome: { status: outcome, name: `${payload.documentId}-anonimizado.pdf` },
              ...(outcome === "saved" ? { savedVersion: 0 } : {}),
            }),
          );
        });
      },
    );
  }

  it("exporta de a uno, suelta la copia guardada y uno que falla no frena a los demás", async () => {
    const tabs = [tab("a"), tab("b"), tab("c"), tab("d")];
    const [a, , c, d] = tabs;
    answer({ a: "saved", b: "error", c: "cancelled", d: "saved" }, tabs);
    if (d !== undefined) useViewerStore.forTab(d).setState({ suspended: true });
    const started: number[] = [];
    const run = runBatchExport(
      tabs.map((item) => ({ tab: item, options: options(`${item.id}-anonimizado.pdf`) })),
      (index) => started.push(index),
    );
    expect(await run.finished).toEqual([
      { name: "a-anonimizado.pdf", status: "saved" },
      { name: "b.pdf", status: "export-failed" },
      { name: "c.pdf", status: "save-failed" },
      { name: "d-anonimizado.pdf", status: "saved" },
    ]);
    expect(started).toEqual([0, 1, 2, 3]);
    expect(usePipelineStore.forTab(a ?? null).getState()).toMatchObject({
      exportResult: null,
      savedVersion: 0,
    });
    // La que no se pudo guardar sigue lista en su documento.
    expect(usePipelineStore.forTab(c ?? null).getState().exportResult).not.toBeNull();
    expect(suspendPreview.mock.calls).toEqual([["d"]]);
    expect(endSaveFolder).toHaveBeenCalledOnce();
  });

  it("cancelar corta el que está en marcha y no empieza otro", async () => {
    const tabs = [tab("e"), tab("f")];
    answer({}, tabs);
    const run = runBatchExport(
      tabs.map((item) => ({ tab: item, options: options("x.pdf") })),
      () => undefined,
    );
    run.cancel();
    expect((await run.finished).map((item) => item.status)).toEqual(["skipped", "skipped"]);
    expect(endSaveFolder).toHaveBeenCalledOnce();
  });
});
