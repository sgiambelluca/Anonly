/** Pide la exportación de un documento, el de la pantalla o uno de varios (ADR-281 §3). */

import { EngineEvents, EventChannel, type ExportOptions } from "@anonly/anonymization-core";

import type { DocumentTab } from "../store/documentTabs.js";
import { usePipelineStore } from "../store/pipeline.store.js";

import { getCore } from "./index.js";

/** `false` si ese documento ya se está exportando. */
export function startExport(tab: DocumentTab, options: ExportOptions): boolean {
  const pipeline = usePipelineStore.forTab(tab).getState();
  if (pipeline.exportingVersion !== null) return false;
  pipeline.setState({
    exportingVersion: pipeline.currentVersion,
    exportResult: null,
    exportOptions: options,
    saveOutcome: null,
    exportProgress: null,
    error: null,
  });
  getCore().bus.emit(EventChannel.UI, EngineEvents.EXPORT_REQUESTED, {
    documentId: tab.id,
    options,
  });
  return true;
}
