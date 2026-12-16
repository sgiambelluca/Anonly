/**
 * Documentos sintéticos de los tests del PDF con texto (ADR-244): una página de
 * 200×100 pt con cuatro palabras y un grupo que reemplaza dos de ellas. Sin
 * datos reales: los nombres son inventados.
 *
 *   Hola  Juan  Perez        (renglón de arriba, y = 20)
 *   mundo                    (renglón de abajo, y = 50)
 *
 * El grupo reemplaza «Juan Perez» por `[PERSONA 01]`, en una sola caja (x 60 a 155).
 */
import {
  DetectionSource,
  EntityType,
  ReplacementMode,
  type BoundingBox,
  type Document,
  type EntityGroup,
  type OccurrenceRef,
  type Word,
} from "@anonly/shared";

import { createDocument, createEntityGroup, createPage, createWord } from "./test-helpers.js";

export const PAGE_WIDTH_PT = 200;
export const PAGE_HEIGHT_PT = 100;

export function textWords(pageIndex = 0): Word[] {
  return [
    createWord("Hola", { x: 10, y: 20, width: 40, height: 12 }, "pdf", pageIndex),
    createWord("Juan", { x: 60, y: 20, width: 40, height: 12 }, "pdf", pageIndex),
    createWord("Perez", { x: 105, y: 20, width: 50, height: 12 }, "pdf", pageIndex),
    createWord("mundo", { x: 10, y: 50, width: 50, height: 12 }, "pdf", pageIndex),
  ];
}

export function textDocument(words: ReadonlyArray<Word> = textWords()): Document {
  return createDocument({
    pageCount: 1,
    pages: [createPage({ index: 0, width: PAGE_WIDTH_PT, height: PAGE_HEIGHT_PT, words })],
  });
}

/** La ocurrencia «Juan Perez», de la caja de las dos palabras. */
export function personMember(
  pageIndex = 0,
  bbox: BoundingBox = { x: 60, y: 20, width: 95, height: 12 },
  fragments?: ReadonlyArray<BoundingBox>,
  occurrenceId = "occ-person",
): OccurrenceRef {
  return {
    occurrenceId,
    value: "Juan Perez",
    pageIndex,
    bbox,
    source: DetectionSource.Regex,
    ...(fragments !== undefined ? { fragments } : {}),
  };
}

export function personGroup(overrides?: Partial<EntityGroup>): EntityGroup {
  return createEntityGroup({
    id: "group-person",
    type: EntityType.Person,
    canonicalValue: "Juan Perez",
    members: [personMember()],
    replacementMode: ReplacementMode.Placeholder,
    replacementValue: "[PERSONA 01]",
    ...overrides,
  });
}
