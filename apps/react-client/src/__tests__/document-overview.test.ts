import {
  createEventBus,
  EngineEvents,
  EventChannel,
  PipelineStage,
  type DocumentOverview,
  type ILogger,
} from "@anonly/anonymization-core";
import { beforeEach, describe, expect, it } from "vitest";

import { subscribe, type Stores } from "../core-adapter/bus-bridge.js";
import { useDocumentStore } from "../store/document.store.js";
import { useEntitiesStore } from "../store/entities.store.js";
import { usePipelineStore } from "../store/pipeline.store.js";
import { useRulesStore } from "../store/rules.store.js";
import { useSettingsStore } from "../store/settings.store.js";
import { useUnreadableInkStore } from "../store/unreadableInk.store.js";
import { useViewerStore } from "../store/viewer.store.js";

// ADR-249 §2: el bridge lee el resumen del documento con cada paso a Ready.

const logger: ILogger = { debug() {}, info() {}, warn() {}, error() {} };

const OVERVIEW: DocumentOverview = {
  pageCount: 3,
  figureText: true,
  pages: [
    { width: 612, height: 792 },
    { width: 792, height: 612 },
    { width: 595, height: 842, origin: "unseen-text" },
  ],
};

function makeStores(read: (documentId: string) => DocumentOverview | null): Stores {
  return {
    document: useDocumentStore,
    entities: useEntitiesStore,
    rules: useRulesStore,
    pipeline: usePipelineStore,
    viewer: useViewerStore,
    settings: useSettingsStore,
    unreadableInk: useUnreadableInkStore,
    getDocumentOverview: read,
  };
}

describe("el resumen del documento (ADR-249)", () => {
  beforeEach(() => {
    useDocumentStore.getState().reset();
    usePipelineStore.getState().reset();
    useDocumentStore.getState().setPage("doc-1", "contrato.docx", 2, "text");
  });

  it("al llegar a Ready guarda el resumen y pageCount pasa a contar las páginas extra", () => {
    const bus = createEventBus({ logger });
    const reads: string[] = [];
    const unsubscribe = subscribe(
      bus,
      makeStores((documentId) => {
        reads.push(documentId);
        return OVERVIEW;
      }),
    );

    bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, {
      documentId: "doc-1",
      stage: PipelineStage.Detecting,
      progress: 0.5,
    });
    expect(reads).toEqual([]);
    expect(useDocumentStore.getState().overview).toBeNull();

    bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, {
      documentId: "doc-1",
      stage: PipelineStage.Ready,
      progress: 1,
    });
    expect(reads).toEqual(["doc-1"]);
    expect(useDocumentStore.getState().overview).toEqual(OVERVIEW);
    expect(useDocumentStore.getState().pageCount).toBe(3);
    unsubscribe();
  });

  it("un Ready de otro documento, o sin resumen, no cambia nada", () => {
    const bus = createEventBus({ logger });
    const unsubscribe = subscribe(
      bus,
      makeStores((documentId) => (documentId === "doc-1" ? null : OVERVIEW)),
    );

    bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, {
      documentId: "doc-viejo",
      stage: PipelineStage.Ready,
      progress: 1,
    });
    bus.emit(EventChannel.Pipeline, EngineEvents.PIPELINE_STAGE_CHANGED, {
      documentId: "doc-1",
      stage: PipelineStage.Ready,
      progress: 1,
    });
    expect(useDocumentStore.getState().overview).toBeNull();
    expect(useDocumentStore.getState().pageCount).toBe(2);
    unsubscribe();
  });

  it("abrir otro documento borra el resumen anterior", () => {
    useDocumentStore.setState({ overview: OVERVIEW });
    useDocumentStore.getState().setPage("doc-2", "otro.pdf", 1, "text");
    expect(useDocumentStore.getState().overview).toBeNull();
  });
});
