/**
 * Helpers de los tests del repaso y de la limpieza de spans (ADR-276): un pool
 * que hace de modelo y marca, en cada texto, solo las frases que se le dicen.
 */
import { EntityType, normalizeEntityValue, type NerKernelSpan } from "@anonly/shared";

import type { NerPageInput } from "../../ner.types.js";

import { createResolvedNerPool, makeNerPageInput } from "./test-helpers.js";
import type { NerPoolDispatchParams } from "./test-helpers.js";

export interface ModelMark {
  readonly phrase: string;
  readonly confidence?: number;
  readonly entityType?: EntityType;
}

/** Input de una página a partir de su texto, palabra por palabra. */
export function pageOf(
  pageIndex: number,
  text: string,
  overrides?: Partial<NerPageInput>,
): NerPageInput {
  return makeNerPageInput("doc-rescan", pageIndex, text.split(" "), overrides);
}

function payloadText(payload: unknown): string {
  if (typeof payload === "object" && payload !== null && "text" in payload) {
    if (typeof payload.text === "string") return payload.text;
  }
  throw new Error("El payload del despacho no trae texto.");
}

/** `marks` va por texto de página; un texto sin entrada no tiene entidades. */
export function createMarkingPool(
  marks: Readonly<Record<string, ReadonlyArray<ModelMark>>>,
): ReturnType<typeof createResolvedNerPool> {
  return {
    ...createResolvedNerPool([]),
    dispatch: (params: NerPoolDispatchParams<unknown>): Promise<unknown> => {
      const text = payloadText(params.payload);
      const spans = (marks[text] ?? []).map((mark): NerKernelSpan => {
        const startIndex = text.indexOf(mark.phrase);
        if (startIndex < 0) throw new Error(`"${mark.phrase}" no está en el texto de prueba.`);
        return {
          entityType: mark.entityType ?? EntityType.Person,
          value: mark.phrase,
          normalizedValue: normalizeEntityValue(mark.phrase),
          confidence: mark.confidence ?? 0.95,
          startIndex,
          endIndexExclusive: startIndex + mark.phrase.length,
        };
      });
      return Promise.resolve(spans);
    },
  };
}
