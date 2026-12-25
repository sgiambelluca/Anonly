/**
 * Pasa detecciones ya guardadas por el agrupador de hoy, sin volver a correr el
 * modelo. Sirve para comparar un cambio del agrupador en segundos.
 */
import { createEventBus } from "@anonly/event-system";
import { GroupingEngine } from "@anonly/grouping-engine";
import {
  DetectionSource,
  EngineEvents,
  EventChannel,
  type EntityGroup,
  type Occurrence,
} from "@anonly/shared";

import { createEngineContext } from "../../security/support/engine-context.js";

export async function regroup(
  documentId: string,
  occurrences: ReadonlyArray<Occurrence>,
): Promise<ReadonlyArray<EntityGroup>> {
  const base = createEngineContext();
  const bus = createEventBus({ logger: base.logger });
  const engine = new GroupingEngine();
  await engine.init({ ...base, bus });
  engine.startSession(documentId);
  for (const occurrence of occurrences) {
    const channel =
      occurrence.source === DetectionSource.NER ? EventChannel.Ner : EventChannel.Regex;
    bus.emit(channel, EngineEvents.ENTITY_FOUND, { documentId, occurrence });
  }
  await engine.finishSession(documentId);
  const { groups } = engine.getSnapshot(documentId);
  await engine.dispose();
  return groups;
}
