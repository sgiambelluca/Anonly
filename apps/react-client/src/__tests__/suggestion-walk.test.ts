import type { EntityGroup } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  pendingSuggestions,
  settleSuggestionWalk,
  startSuggestionWalk,
  stepSuggestionWalk,
  suggestionCountText,
  suggestionDecisionText,
} from "../components/entities/suggestionWalk.js";

import { makeGroup } from "./helpers/groupFixtures.js";

// ADR-281 §1: el recorrido de las sugerencias «?».

const group = (id: string, needsReview = true): EntityGroup =>
  makeGroup({ id, needsReview, enabled: !needsReview });
const ids = (...values: string[]): ReadonlySet<string> => new Set(values);

describe("el recorrido de sugerencias", () => {
  it("recorre solo lo que falta decidir, en el orden de la lista", () => {
    const pending = pendingSuggestions([group("a"), group("b", false), group("c")]);
    expect(startSuggestionWalk(pending)).toEqual({ ids: ["a", "c"], index: 0 });
    expect(startSuggestionWalk([])).toBeNull();
  });

  it("anterior y siguiente saltean lo ya decidido y no dan la vuelta", () => {
    const walk = { ids: ["a", "b", "c"], index: 0 };
    expect(stepSuggestionWalk(walk, ids("a", "c"), 1)?.index).toBe(2);
    expect(stepSuggestionWalk(walk, ids("a", "c"), -1)).toBeNull();
    expect(stepSuggestionWalk({ ...walk, index: 2 }, ids("a", "c"), 1)).toBeNull();
    expect(stepSuggestionWalk({ ...walk, index: 2 }, ids("a", "c"), -1)?.index).toBe(0);
  });

  it("al decidir pasa a la siguiente, después a la salteada y después termina", () => {
    const walk = { ids: ["a", "b", "c"], index: 1 };
    expect(settleSuggestionWalk(walk, ids("a", "b", "c"))?.index).toBe(1);
    expect(settleSuggestionWalk(walk, ids("a", "c"))?.index).toBe(2);
    expect(settleSuggestionWalk({ ...walk, index: 2 }, ids("a"))?.index).toBe(0);
    expect(settleSuggestionWalk(walk, ids())).toBeNull();
  });

  it("dice cuántas faltan y qué se decidió", () => {
    expect(suggestionCountText(1)).toBe("1 sugerencia por revisar");
    expect(suggestionCountText(4)).toBe("4 sugerencias por revisar");
    expect(suggestionDecisionText("Molina", true)).toBe("«Molina» queda oculto");
    expect(suggestionDecisionText("Molina", false)).toBe("«Molina» queda a la vista");
  });
});
