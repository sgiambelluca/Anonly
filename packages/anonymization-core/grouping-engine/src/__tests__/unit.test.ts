import {
  ConflictReason,
  DetectionSource,
  EngineEvents,
  EntityType,
  EventChannel,
  GENDER_LEXICON,
  ReplacementMode,
  USER_TYPE_NAME_MAX,
  USER_TYPE_SHORT_LABEL_MAX,
  type BoundingBox,
  type ConflictDetected,
  type EngineContext,
  type EntityGroupCreated,
  type EntityGroupRemoved,
  type EntityGroupUpdated,
  type EntityGroup,
  type EntityTypeId,
  type GenderLexicon,
  type GroupReplacementChanged,
  type Occurrence,
  type UserEntityTypeDefinition,
} from "@anonly/shared";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { inferPersonGender } from "../gender.js";
import { GroupingEngine, passesNecessaryTrigramCondition } from "../grouping.engine.js";
import { GroupingInvalidPatchError } from "../grouping.errors.js";
import { buildInitials } from "../initials.js";
import { buildPlaceholderValue } from "../labels.js";
import {
  levenshtein,
  levenshteinNormalized,
  levenshteinNormalizedAtLeast,
} from "../levenshtein.js";
import { userTypeLabel } from "../user-type-label.js";
import { validateUserEntityType } from "../user-types.js";

import {
  AR_LABEL_CONTEXT,
  CBU_TYPE,
  CLINICAL_TYPE,
  createEngineContext,
  createMockConfig,
  makeBBox,
  makeEntityGroup,
  makeOccurrence,
  makeRule,
} from "./fixtures/test-helpers.js";

describe("GroupingEngine — unit tests", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  it("bounded similarity predicate equals full normalized comparator", () => {
    let seed = 0x176;
    const random = (max: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };
    const alphabet = ["a", "b", "c", "ñ", "🙂"];
    const values = ["", "a", "aa", "abcdefghij", "xbcdefghij", "🙂ñ🙂"];
    for (let index = 0; index < 300; index++) {
      const length = random(24);
      values.push(Array.from({ length }, () => alphabet[random(alphabet.length)] ?? "a").join(""));
    }
    const thresholds = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      -1,
      0,
      0.01,
      0.5,
      0.88,
      0.9,
      1,
      2,
      Number.POSITIVE_INFINITY,
    ];
    for (const left of values) {
      for (let attempt = 0; attempt < 18; attempt++) {
        const right = values[random(values.length)] ?? "";
        const threshold = thresholds[random(thresholds.length)] ?? 0.88;
        expect(levenshteinNormalizedAtLeast(left, right, threshold)).toBe(
          levenshteinNormalized(left, right) >= threshold,
        );
      }
    }
    for (const left of ["abcdefghij", "abcdefghij", "abcdefghij"]) {
      for (const threshold of [0.8, 0.9, 0.91, 0.88]) {
        const distance = Math.floor((1 - threshold) * left.length);
        const right = `${"x".repeat(distance)}${left.slice(distance)}`;
        expect(levenshteinNormalizedAtLeast(left, right, threshold)).toBe(
          levenshteinNormalized(left, right) >= threshold,
        );
      }
    }
  });

  it("common affix trimming preserves normalized comparator", () => {
    let seed = 0x177;
    const random = (max: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };
    const alphabet = ["a", "b", "c", "ñ", "漢", "🙂", "𝄞"];
    const thresholds = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      -1,
      0,
      Number.MIN_VALUE,
      0.5,
      0.88,
      0.9,
      1,
      2,
      Number.POSITIVE_INFINITY,
    ];
    const pairs: Array<readonly [string, string]> = [
      ["", ""],
      ["", "x"],
      ["prefix-middle-suffix", "prefix-middlx-suffix"],
      ["prefix-common-tail-left", "prefix-common-tail-right"],
      ["aaaaabbbbbccccc", "aaaaaxbbbbbccccc"],
      ["same", "same"],
      ["🙂🙂🙂abc𝄞𝄞", "🙂🙂🙂axc𝄞𝄞"],
      ["𝄞abc", "𝄞xbc"],
      ["abca", "xabcax"],
    ];
    for (let index = 0; index < 1800; index += 1) {
      let base = "";
      const length = random(65);
      while (base.length < length) base += alphabet[random(alphabet.length)] ?? "a";
      base = base.slice(0, length);
      const editAt = random(base.length + 1);
      const replacement = alphabet[random(alphabet.length)] ?? "x";
      const mutation = random(3);
      let changed = base;
      if (mutation === 0 && base.length > 0) {
        changed = `${base.slice(0, editAt)}${base.slice(Math.min(base.length, editAt + 1))}`;
      } else if (mutation === 1) {
        changed = `${base.slice(0, editAt)}${replacement}${base.slice(editAt)}`;
      } else if (base.length > 0) {
        changed = `${base.slice(0, editAt)}${replacement}${base.slice(Math.min(base.length, editAt + 1))}`;
      }
      pairs.push([base, changed]);
    }

    for (const [left, right] of pairs) {
      const similarity = levenshteinNormalized(left, right);
      const boundaryDelta = Number.EPSILON * Math.max(1, Math.abs(similarity));
      const candidates = [
        ...thresholds,
        similarity,
        Math.min(1, similarity + boundaryDelta),
        Math.max(0, similarity - boundaryDelta),
      ];
      for (const threshold of candidates) {
        expect(levenshteinNormalizedAtLeast(left, right, threshold)).toBe(similarity >= threshold);
      }
    }
  });

  it("indexed candidate filter has no false negatives", () => {
    let seed = 0x184;
    const random = (max: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };
    const alphabet = ["a", "b", "c", "ñ", "🙂", "𝄞"];
    const thresholds = [Number.NaN, -1, 0, 0.01, 0.5, 0.88, 0.9, 1, 2, Number.POSITIVE_INFINITY];
    const samples: string[] = ["", "a", "aa", "🙂", "abcabcabc", "𝄞𝄞𝄞abc"];
    for (let i = 0; i < 500; i += 1) {
      const length = random(81);
      let value = "";
      for (let j = 0; j < length; j += 1) value += alphabet[random(alphabet.length)] ?? "a";
      samples.push(value);
    }
    for (let i = 0; i < 2500; i += 1) {
      const left = samples[random(samples.length)] ?? "";
      const right = samples[random(samples.length)] ?? "";
      const threshold = thresholds[random(thresholds.length)] ?? 0.88;
      const accepted = levenshteinNormalizedAtLeast(left, right, threshold);
      if (accepted) expect(passesNecessaryTrigramCondition(left, right, threshold)).toBe(true);
    }
    for (const [left, right] of [
      ["abcdef", "abcxef"],
      ["abcdef", "abcdefx"],
    ] as const) {
      const similarity = levenshteinNormalized(left, right);
      for (const threshold of [
        similarity,
        similarity + Number.EPSILON,
        similarity - Number.EPSILON,
      ]) {
        if (levenshteinNormalizedAtLeast(left, right, threshold)) {
          expect(passesNecessaryTrigramCondition(left, right, threshold)).toBe(true);
        }
      }
    }
  });

  it("indexed lookup preserves exact pass and first eligible alias", async () => {
    const values = ["abcdefghij", "xbcdefghij"];
    expect(Reflect.set(ctx.config.grouping, "similarityThreshold", 1)).toBe(true);
    for (const value of values) {
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: EntityType.Person,
          value,
          normalizedValue: value,
        }),
      });
    }
    const before = engine.getSnapshot("doc-1");
    const [fuzzyCandidate, exactGroup] = before.groups;
    expect(before.groups).toHaveLength(2);

    // Both distinct Person groups are seeded while fuzzy matching is disabled.
    // After restoring the normal threshold, the exact later group must beat
    // the earlier group that is also within fuzzy distance.
    expect(Reflect.set(ctx.config.grouping, "similarityThreshold", 0.88)).toBe(true);
    const exactOccurrence = makeOccurrence({
      entityType: EntityType.Person,
      value: values[1] ?? "",
      normalizedValue: values[1] ?? "",
    });
    const eventSpy = vi.spyOn(ctx.bus, "emit");
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: exactOccurrence,
    });

    const afterExact = engine.getSnapshot("doc-1");
    const exactAfter = afterExact.groups.find((group) => group.id === exactGroup?.id);
    expect(exactAfter?.members).toHaveLength(2);
    expect(
      afterExact.groups.find((group) => group.id === fuzzyCandidate?.id)?.members,
    ).toHaveLength(1);
    expect(afterExact).toEqual({
      documentId: before.documentId,
      groups: before.groups.map((group) =>
        group.id === exactGroup?.id
          ? {
              ...group,
              members: [
                ...group.members,
                {
                  occurrenceId: exactOccurrence.id,
                  value: exactOccurrence.value,
                  pageIndex: exactOccurrence.pageIndex,
                  bbox: exactOccurrence.bbox,
                  source: exactOccurrence.source,
                },
              ],
              updatedAt: exactAfter?.updatedAt,
            }
          : group,
      ),
      conflicts: before.conflicts,
      rules: before.rules,
    });
    const emittedUpdates = eventSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_UPDATED,
    );
    expect(emittedUpdates).toHaveLength(1);
    expect(emittedUpdates[0]?.[2]).toEqual({
      documentId: "doc-1",
      group: exactAfter,
      changes: ["members", "updatedAt", "replacementPreviews"],
    });

    // Reclassifying the earlier candidate must retain its absorbed detector
    // type in the live filter; the next fuzzy Person detection still joins it.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: fuzzyCandidate?.id ?? "missing",
      patch: { type: EntityType.Organization },
    });
    eventSpy.mockClear();
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "abcdefghijx",
        normalizedValue: "abcdefghijx",
      }),
    });
    const afterAbsorbed = engine.getSnapshot("doc-1");
    expect(afterAbsorbed.groups).toHaveLength(2);
    expect(afterAbsorbed.groups[0]?.type).toBe(EntityType.Organization);
    expect(afterAbsorbed.groups[0]?.aliases).toEqual(["abcdefghij", "abcdefghijx"]);
    expect(afterAbsorbed.groups[0]?.members).toHaveLength(2);
    expect(
      eventSpy.mock.calls.some(([, event]) => event === EngineEvents.ENTITY_GROUP_CREATED),
    ).toBe(false);
  });

  it("indexed lookup selects the same first group as an exhaustive scan", () => {
    let seed = 0x18473;
    const random = (max: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };
    const alphabet = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const corpus: string[] = [];
    for (let i = 0; i < 72; i += 1) {
      const length = 24 + (i % 57);
      let tail = "";
      for (let j = 0; j < length - 12; j += 1) tail += alphabet[random(alphabet.length)] ?? "a";
      corpus.push(`${i % 4 === 0 ? "abababababab" : "sharedprefix"}${tail}`);
    }
    const addressValue = "sharedprefixaddressvalue-long";
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Address,
        value: addressValue,
        normalizedValue: addressValue,
      }),
    });
    for (const value of corpus) {
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: EntityType.Person,
          value,
          normalizedValue: value,
        }),
      });
    }

    const sessionRegistry: unknown = Reflect.get(engine, "sessions");
    const lookup: unknown = Reflect.get(engine, "findMatchingGroup");
    if (!(sessionRegistry instanceof Map) || typeof lookup !== "function") {
      throw new Error("No se pudo inspeccionar el lookup interno de Grouping.");
    }
    const session: unknown = sessionRegistry.get("doc-1");
    const queries = [...corpus.slice(0, 36)];
    for (let i = 0; i < corpus.length; i += 1) {
      const source = corpus[i] ?? "";
      const position = Math.min(source.length - 1, 14 + (i % 9));
      const changed = source.charAt(position) === "x" ? "y" : "x";
      queries.push(`${source.slice(0, position)}${changed}${source.slice(position + 1)}`);
    }
    queries.push("unrelated-value-with-no-candidate");

    for (const query of queries) {
      const occurrence = makeOccurrence({
        entityType: EntityType.Person,
        value: query,
        normalizedValue: query,
      });
      const groups = engine.getSnapshot("doc-1").groups;
      const eligible = groups.filter((group) => group.type === EntityType.Person);
      const reference =
        eligible.find((group) => group.aliases.includes(query)) ??
        eligible.find((group) =>
          group.aliases.some((alias) =>
            levenshteinNormalizedAtLeast(query, alias, ctx.config.grouping.similarityThreshold),
          ),
        ) ??
        null;
      const actualUnknown: unknown = Reflect.apply(lookup, engine, [session, occurrence]);
      const actualId = actualUnknown == null ? null : Reflect.get(actualUnknown, "id");
      expect(actualId).toBe(reference?.id ?? null);
    }
  });

  it("special threshold fallback keeps insertion order across length buckets", () => {
    const entries = [
      { value: "aaaaa", type: EntityType.Address },
      { value: "zzzzzz", type: EntityType.Person },
      { value: "bbbbb", type: EntityType.Person },
    ];
    for (const entry of entries) {
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: entry.type,
          value: entry.value,
          normalizedValue: entry.value,
        }),
      });
    }
    expect(Reflect.set(ctx.config.grouping, "similarityThreshold", -1)).toBe(true);
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "xxyz",
        normalizedValue: "xxyz",
      }),
    });

    const groups = engine.getSnapshot("doc-1").groups;
    expect(groups[1]?.aliases).toContain("xxyz");
    expect(groups[1]?.members).toHaveLength(2);
    expect(groups[2]?.members).toHaveLength(1);
  });

  it("fuzzy matching preserves first eligible group and alias order", () => {
    const values = ["abcdefghij", "xbcdefghiX", "xbcdefghij"];
    for (const normalizedValue of values) {
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: EntityType.Person,
          value: normalizedValue,
          normalizedValue,
        }),
      });
    }
    const groups = engine.getSnapshot("doc-1").groups;
    expect(groups).toHaveLength(2);
    expect(groups[0]?.aliases).toEqual(["abcdefghij", "xbcdefghij"]);
    expect(groups[0]?.members).toHaveLength(2);
    expect(groups[1]?.aliases).toEqual(["xbcdefghiX"]);
    // A~B and B~C, but A!~C: the second group stays separate, and B joins
    // the first eligible group encountered rather than a best-scoring one.
    expect(levenshteinNormalized("abcdefghij", "xbcdefghiX")).toBeLessThan(0.88);
    expect(levenshteinNormalized("xbcdefghiX", "xbcdefghij")).toBeGreaterThanOrEqual(0.88);
  });

  it("canonicalValue ∈ aliases", () => {
    const values = ["11111111", "22222222", "11111111", "33333333"];
    for (const value of values) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value, normalizedValue: value, entityType: EntityType.DNI }),
      });
    }

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.aliases).toContain(group.canonicalValue);
    }
  });

  it("members.length ≥ 1", () => {
    for (const value of ["11111111", "22222222"]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value, normalizedValue: value, entityType: EntityType.DNI }),
      });
    }

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.members.length).toBeGreaterThanOrEqual(1);
    }
  });

  // Caso 3 (§13): "34.567.891" y "34567891" comparten normalizedValue.
  // ADR-073 §7: separa "los unificó el normalizer" de "los unificó el difuso".
  it("DNI with and without dots still groups by the EXACT pass", () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "34.567.891",
        normalizedValue: "34567891",
        entityType: EntityType.DNI,
      }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "34567891",
        normalizedValue: "34567891",
        entityType: EntityType.DNI,
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups).toHaveLength(1);
    const [group] = groups;
    expect(group?.members).toHaveLength(2);
    expect(group?.aliases).toEqual(expect.arrayContaining(["34.567.891", "34567891"]));
    // Empate de frecuencia (1 c/u): gana el alias más largo ("34.567.891").
    expect(group?.canonicalValue).toBe("34.567.891");
  });

  // "Algoritmos clave" > Matching: fuzzy match (normalizedValue distinto,
  // similitud ≥ 0.88 con el umbral default) agrupa como alias nuevo.
  it("fuzzy match merges near-duplicate values above the similarity threshold", () => {
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Maria Fernandez",
        normalizedValue: "maria fernandez",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      // Un solo carácter distinto (z→s): similitud 1 - 1/15 ≈ 0.933 ≥ 0.88.
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Maria Fernandes",
        normalizedValue: "maria fernandes",
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members).toHaveLength(2);
    expect(groups[0]?.aliases).toEqual(
      expect.arrayContaining(["Maria Fernandez", "Maria Fernandes"]),
    );
  });

  // ADR-073 §7 — el test que define el ADR: dos fechas que difieren en un
  // carácter (0.900 ≥ 0.88, el caso medido sobre la pericia real) producen
  // DOS grupos, no uno.
  it("two Dates differing in one character produce two groups", () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Date,
        value: "1/7/2026",
        normalizedValue: "01/07/2026",
      }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Date,
        value: "7/7/2026",
        normalizedValue: "07/07/2026",
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups.filter((g) => g.type === EntityType.Date)).toHaveLength(2);
  });

  // ADR-073 §7 — un carácter de diferencia, dos grupos, para cada uno de los
  // otros cinco tipos estructurados medidos en el reporte (Contexto §2).
  it("one-character difference produces two groups for CUIT, Phone, CreditCard, IBAN and Email", () => {
    const cases: ReadonlyArray<{ entityType: EntityType; a: string; b: string }> = [
      { entityType: EntityType.CUIT, a: "20123456789", b: "20123456799" },
      { entityType: EntityType.Phone, a: "1145678900", b: "1145678901" },
      { entityType: EntityType.CreditCard, a: "4111111111111111", b: "4111111111111112" },
      {
        entityType: EntityType.IBAN,
        a: "AR9700000000000000000001",
        b: "AR9700000000000000000002",
      },
      { entityType: EntityType.Email, a: "persona@estudio.com.ar", b: "persona@estudio.com.as" },
    ];

    for (const { entityType, a, b } of cases) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ entityType, value: a, normalizedValue: a }),
      });
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ entityType, value: b, normalizedValue: b }),
      });
    }

    const { groups } = engine.getSnapshot("doc-1");
    for (const { entityType } of cases) {
      expect(groups.filter((g) => g.type === entityType)).toHaveLength(2);
    }
  });

  // ADR-073 §7 — no-regresión: si esto se cae, ADR-073 rompió lo que vino a
  // proteger. Ídem Organization y Address, mismo umbral y mismo mecanismo.
  //
  // Nota: el par que ilustra ADR-073 Contexto §3 ("Diego Rarnos" por "Diego
  // Ramos", la confusión "rn"→"m") tiene distancia Levenshtein 2 contra
  // "Diego Ramos" (verificado con la implementación real), similitud 0.833 —
  // por debajo del umbral 0.88 independientemente de este ADR. No es un caso
  // que la fórmula sin cambios agrupe. Se usa acá una confusión de OCR real
  // de un solo carácter (O↔0) que sí clasifica como "un carácter distinto".
  it('"Diego Ramos" and "Diego Ram0s" still group together', () => {
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Diego Ramos",
        normalizedValue: "diego ramos",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Diego Ram0s",
        normalizedValue: "diego ram0s",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Organization,
        value: "Estudio Gonzalez",
        normalizedValue: "estudio gonzalez",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Organization,
        value: "Estudio Gonzalez.",
        normalizedValue: "estudio gonzalez.",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Address,
        value: "Av. Rivadavia 1234",
        normalizedValue: "av. rivadavia 1234",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Address,
        value: "Av. Rivadavia 1235",
        normalizedValue: "av. rivadavia 1235",
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    const personGroup = groups.find((g) => g.type === EntityType.Person);
    const orgGroup = groups.find((g) => g.type === EntityType.Organization);
    const addressGroup = groups.find((g) => g.type === EntityType.Address);
    expect(personGroup?.members).toHaveLength(2);
    expect(orgGroup?.members).toHaveLength(2);
    expect(addressGroup?.members).toHaveLength(2);
  });

  // Caso 22 (§13, ADR-029)
  it("mask uses occurrence maskFormat over type fallback", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Plate,
        value: "ABC 123",
        normalizedValue: "platevieja",
        maskFormat: "XXX XXX",
      }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;

    const updated = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementMode: ReplacementMode.Mask },
    });

    // El maskFormat de la Occurrence ("XXX XXX", patente vieja) gana sobre el
    // fallback de tipo (MASK_FORMAT_BY_TYPE[Plate] = "XX XXX XX", Mercosur).
    expect(updated.replacementValue).toBe("XXX XXX");
  });

  // ADR-057 §4 — no-regresión: un grupo cuyos bboxes son todos holgados
  // conserva exactamente el formato pre-ADR-057 (nivel 0, `TYPE_LABEL_ES` de
  // siempre). "El comportamiento previo a este ADR no cambia" (spec §14).
  //
  // Nombre "Andrea" (sin apellido determinante, ADR-069 §1: `A` en el
  // registro de Buenos Aires) a propósito: este test prueba la escalera de
  // abreviaturas, no la inferencia de género (ADR-069 §7 — un nombre
  // determinado desviaría la aserción hacia MUJER/HOMBRE sin que sea lo que
  // el test verifica).
  it("group with only wide bboxes stays at level 0 (no behaviour change)", () => {
    // Dos apariciones DISTINTAS (bbox.y difiere) del mismo valor: mismo
    // grupo, dos members — bbox idéntico colisionaría con el dedup por
    // identidad de ADR-038 §3 (entityType, pageIndex, bbox, normalizedValue).
    for (const y of [0, 40]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: EntityType.Person,
          value: "Andrea Perez",
          normalizedValue: "andrea perez",
          bbox: makeBBox(0, y, 150, 20),
        }),
      });
    }

    const [group] = engine.getSnapshot("doc-1").groups;
    expect(group?.members).toHaveLength(2);
    expect(group?.replacementValue).toBe("[PERSONA 01]");
  });

  // Caso 27 (§13, ADR-057 §4): sumar al grupo (acá, por fusión manual — un
  // disparador existente que YA recalcula replacementValue sin condiciones)
  // un member angosto baja el nivel de TODO el grupo, incluidos los members
  // holgados que ya tenía.
  //
  // "Andrea"/"Andrea Diaz" (ambos `A`/ambiguo en el registro, ADR-069 §1):
  // mismo motivo que el test anterior, desacoplar la escalera de la
  // inferencia de género.
  it("one narrow member lowers the level for the whole group", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Andrea Perez",
        normalizedValue: "andrea perez",
        bbox: makeBBox(0, 0, 200, 20),
      }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Andrea Diaz",
        normalizedValue: "andrea diaz",
        // ADR-117: en su propio renglon. Lo que este test mide son los ANCHOS
        // (200 contra 65); apilar dos personas DISTINTAS en el mismo origen es
        // una geometria que ningun documento produce, y desde ADR-117 la
        // contenida se descarta.
        bbox: makeBBox(0, 40, 65, 20),
      }),
    });

    const groups = engine.getSnapshot("doc-1").groups;
    const wideGroup = groups.find((g) => g.canonicalValue === "Andrea Perez");
    const narrowGroup = groups.find((g) => g.canonicalValue === "Andrea Diaz");
    expect(wideGroup?.replacementValue).toBe("[PERSONA 01]");

    const merged = await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: narrowGroup!.id,
      targetGroupId: wideGroup!.id,
    });

    // El member de 65 de ancho no entra ni en nivel 0 ni en nivel 1: el
    // grupo combinado cae directo a nivel 2 aunque su otro member (200) por
    // sí solo entraba cómodo en nivel 0.
    expect(merged.replacementValue).toBe("[PRS-01]");
  });

  // Caso 43 (§13, ADR-074 §1). toOccurrenceRef propaga fragments tal cual, y
  // es público (OccurrenceRef, no bookkeeping interno como
  // replacementValueUserSet): tiene que sobrevivir hasta getSnapshot.
  it("fragments survive from Occurrence to OccurrenceRef and reach getSnapshot", () => {
    const fragments = [makeBBox(0, 0, 200, 20), makeBBox(0, 30, 70, 20)];
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Diego Ramos Vargas",
        normalizedValue: "diego ramos vargas",
        bbox: makeBBox(0, 0, 200, 50),
        fragments,
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups[0]?.members).toHaveLength(1);
    expect(groups[0]?.members[0]?.fragments).toEqual(fragments);
  });

  // Caso 43 (§13, ADR-074 §7) — sin esto la escalera mide contra la
  // envolvente (557 pt en el caso real) y nunca baja de nivel. Una sola
  // ocurrencia, bbox ancho (200, entraría cómodo en nivel 0), pero uno de
  // sus DOS fragmentos es angosto (70, el mismo umbral que el test de
  // arriba): el peor caso tiene que salir de fragments, no de bbox.
  it("a narrow fragment hidden by a wide envelope lowers the abbreviation level", () => {
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      // "Andrea" es undeterminado en el léxico (ADR-069 §7): sin esto, la
      // inferencia de género movería el label de PERSONA a MUJER/HOMBRE y el
      // test dejaría de aislar lo que quiere probar.
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Andrea Vargas",
        normalizedValue: "andrea vargas",
        bbox: makeBBox(0, 0, 200, 50),
        fragments: [makeBBox(0, 0, 200, 20), makeBBox(0, 30, 65, 20)],
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    // Mismo nivel que "one narrow member..." arriba con el mismo ancho
    // angosto (65): la escalera no puede estar midiendo la envolvente de 200.
    expect(groups[0]?.replacementValue).toBe("[PRS-01]");
  });

  // Caso 39 (§13, ADR-071 §5). "julia" es `f` en el registro — verificado
  // contra la tabla real, que es lo que ADR-069 §7 exige para cualquier
  // enunciado sobre qué contesta el léxico.
  it("Person group with personGender resolved gets a matching synthetic first name", async () => {
    const FEMALE_FIRST_NAMES = ["María", "Ana", "Laura", "Sofía", "Elena", "Patricia", "Claudia"];

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Julia Gomez",
        normalizedValue: "julia gomez",
        bbox: makeBBox(0, 100, 200, 20),
      }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    expect(group?.personGender).toBe("f");

    const synthetic = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementMode: ReplacementMode.Synthetic },
    });

    // El nombre falso es femenino: antes de ADR-071, "Julia Gomez" podía
    // salir "Carlos Sánchez" — el modo ya imprimía un género, solo que al
    // azar y a veces el contrario al del original.
    expect(FEMALE_FIRST_NAMES).toContain(synthetic.replacementValue.split(" ")[0]);
  });
});

/**
 * `inferPersonGender` (ADR-060 §4) es una función pura: no depende de una
 * sesión del motor, solo de `canonicalValue` + un léxico (Map). Se prueba
 * igual que `levenshtein`/`levenshteinNormalized` abajo, con fixtures
 * sintéticas que protegen el ORDEN de los pasos del algoritmo (ADR-069 §7a).
 * El artefacto real commiteado (`GENDER_LEXICON`) se prueba aparte, más
 * abajo.
 */
describe("GroupingEngine — cambio de tipo del grupo (ADR-082)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  function seedGroup(entityType: EntityType, value: string) {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value, normalizedValue: value, entityType }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    return group!;
  }

  it("cambia el tipo, toma índice del tipo nuevo y recalcula el token", async () => {
    // Dos grupos Organization primero, para que la secuencia de ese tipo ya
    // vaya por 2: así el índice del reclasificado solo puede salir de la
    // secuencia NUEVA (3) y no de conservar la vieja (1). Sin este seed, la
    // aserción pasaba igual con el recálculo de índice removido.
    seedGroup(EntityType.Organization, "Empresa Uno S.A.");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "Empresa Dos S.A.",
        normalizedValue: "empresa dos s.a.",
        entityType: EntityType.Organization,
      }),
    });

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "Fiscalía de Quilmes",
        normalizedValue: "fiscalia de quilmes",
        entityType: EntityType.Address,
      }),
    });
    const group = engine.getSnapshot("doc-1").groups.find((g) => g.type === EntityType.Address)!;
    expect(group.indexInType).toBe(1);

    const updated = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { type: EntityType.Organization },
    });

    expect(updated.type).toBe(EntityType.Organization);
    // Índice de la secuencia del tipo DESTINO, no el que traía.
    expect(updated.indexInType).toBe(3);
    // El label del token sigue al tipo (ADR-057 + ADR-082 §2 paso 3).
    expect(updated.replacementValue).not.toBe(group.replacementValue);
    // El nivel de abreviatura lo elige la escalera de ADR-057 según el ancho
    // del bbox, así que se afirma la familia del label, no el literal.
    expect(updated.replacementValue).toMatch(/ORG/);
  });

  it("un patch con el tipo vigente es no-op: no emite ENTITY_GROUP_UPDATED", async () => {
    const group = seedGroup(EntityType.DNI, "34567891");
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { type: EntityType.DNI },
    });

    const updates = emitSpy.mock.calls.filter(
      ([, event]) => event === EngineEvents.ENTITY_GROUP_UPDATED,
    );
    expect(updates).toHaveLength(0);
  });

  it("salir de Person borra personGender; volver a Person lo re-infiere", async () => {
    // "Julia Ruiz" y NO "Andrea Ruiz": el léxico declara `Andrea` **ambiguo**
    // (`A`, ADR-069 §1), así que su `personGender` es `undefined` SIEMPRE — y
    // con ese nombre las dos aserciones de este test pasaban vacuamente,
    // incluso borrando la rama que dicen probar.
    const group = seedGroup(EntityType.Person, "Julia Ruiz");
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { canonicalValue: "Julia Ruiz" },
    });

    // Precondición explícita: sin esto, las dos aserciones de abajo pasan
    // vacuamente si la inferencia dejara de resolver "Andrea Ruiz".
    const before = engine.getSnapshot("doc-1").groups.find((g) => g.id === group.id);
    expect(before?.personGender).toBe("f");

    const asOrg = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { type: EntityType.Organization },
    });
    expect(asOrg.personGender).toBeUndefined();

    const backToPerson = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { type: EntityType.Person },
    });
    // La mitad "lo re-infiere" del título: es lo que el test NO verificaba,
    // así que borrar la rama `inferGenderIfDue` de `changeGroupType` lo dejaba
    // en verde.
    expect(backToPerson.type).toBe(EntityType.Person);
    expect(backToPerson.personGender).toBe("f");
  });

  // ADR-082 §5: `personGender` tiene que llegar en `changes`, o la UI no se
  // entera de que el campo se borró al reclasificar.
  it("un cambio de tipo que borra personGender lo reporta en changes", async () => {
    const group = seedGroup(EntityType.Person, "Julia Ruiz");
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { canonicalValue: "Julia Ruiz" },
    });

    const emitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { type: EntityType.Organization },
    });

    const updated = emitSpy.mock.calls.find(
      ([, event]) => event === EngineEvents.ENTITY_GROUP_UPDATED,
    );
    const changes = (updated?.[2] as { readonly changes: ReadonlyArray<string> }).changes;
    expect(changes).toContain("type");
    expect(changes).toContain("indexInType");
    expect(changes).toContain("personGender");
  });

  // ADR-078 §1: la fila que `Grouping_Engine.md` §14 lista y que no existía.
  it("a group starts with replacementValueUserSet false and turns true after a manual replacementValue edit", async () => {
    const group = seedGroup(EntityType.Person, "Andrea Ruiz");
    expect(group.replacementValueUserSet).toBe(false);

    const edited = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { replacementValue: "[P1]" },
    });
    expect(edited.replacementValueUserSet).toBe(true);
    expect(edited.replacementValue).toBe("[P1]");
  });

  it("una edición manual del replacementValue sobrevive al cambio de tipo (ADR-082 §4)", async () => {
    const group = seedGroup(EntityType.Address, "Fiscalía de Quilmes");
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { replacementValue: "[FQ]" },
    });

    const updated = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { type: EntityType.Organization },
    });

    expect(updated.type).toBe(EntityType.Organization);
    expect(updated.replacementValue).toBe("[FQ]");
    expect(updated.replacementValueUserSet).toBe(true);
  });

  // ADR-082 §3 — la parte no obvia, y la que este test fijó al escribirse:
  // los registros de sesión conservan el tipo del DETECTOR. Si siguieran al
  // grupo reclasificado, el dedup por identidad (que corre ANTES que la
  // detección de conflictos) dejaría de reconocer la ocurrencia re-emitida en
  // un reanalyze, y esta caería en `findOverlapConflict` contra su propio
  // grupo → conflicto espurio del grupo consigo mismo.
  // ─── ADR-085: memoria de reclasificación por documento ───

  async function reclassify(
    from: EntityType,
    to: EntityType,
    value = "Fiscalía de Quilmes",
    normalizedValue = "fiscalia de quilmes",
  ) {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value, normalizedValue, entityType: from, pageIndex: 0 }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { type: to },
    });
    return group!;
  }

  // Escenario B de ADR-082 (Consecuencias): una ocurrencia NUEVA del mismo
  // valor creaba un grupo paralelo del tipo del detector, y el mismo texto
  // salía del export con dos tokens distintos.
  it("una ocurrencia nueva del mismo valor cae en el grupo reclasificado, sin crear uno paralelo", async () => {
    await reclassify(EntityType.Address, EntityType.Organization);

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "Fiscalía de Quilmes",
        normalizedValue: "fiscalia de quilmes",
        entityType: EntityType.Address,
        pageIndex: 7,
        bbox: makeBBox(10, 10, 80, 12),
      }),
    });

    const snapshot = engine.getSnapshot("doc-1");
    expect(snapshot.groups).toHaveLength(1);
    expect(snapshot.groups[0]?.type).toBe(EntityType.Organization);
    expect(snapshot.groups[0]?.members).toHaveLength(2);
  });

  // Escenario C: `dropOccurrences({ source: NER })` —lo que corre al APAGAR
  // NER— borra el grupo corregido, y la re-detección lo recreaba con el tipo
  // del detector. Es lo único que `absorbedTypes` no puede cubrir: se fue con
  // el grupo.
  it("un grupo recreado tras borrarse nace con el tipo corregido", async () => {
    await reclassify(EntityType.Address, EntityType.Organization);

    engine.dropOccurrences("doc-1", { pageIndices: [0] });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "Fiscalía de Quilmes",
        normalizedValue: "fiscalia de quilmes",
        entityType: EntityType.Address,
        pageIndex: 0,
      }),
    });

    const snapshot = engine.getSnapshot("doc-1");
    expect(snapshot.groups).toHaveLength(1);
    expect(snapshot.groups[0]?.type).toBe(EntityType.Organization);
  });

  it("el difuso NO hereda la corrección en un tipo estructurado (ADR-073)", async () => {
    // Un falso positivo de teléfono corregido a Custom.
    //
    // Los valores tienen 10 dígitos normalizados A PROPÓSITO: a distancia 1
    // dan 0.900, por ENCIMA del umbral 0.88, así que el difuso sí los
    // fusionaría si corriera. Con 8 dígitos darían 0.875 y el test pasaría
    // por casualidad, sin ejercitar el guard — que es como estaba escrito
    // antes de verificarlo falseando la implementación. Es la misma tabla de
    // `Post_Hito10.8_Pendientes.md` §1: el DNI se salva por 0,005 y el
    // teléfono no.
    await reclassify(EntityType.Phone, EntityType.Custom, "20-12345678", "2012345678");
    engine.dropOccurrences("doc-1", { pageIndices: [0] });

    // Otro teléfono a distancia 1: NO debe heredar — es otra entidad.
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "20-12345679",
        normalizedValue: "2012345679",
        entityType: EntityType.Phone,
        pageIndex: 0,
      }),
    });

    expect(engine.getSnapshot("doc-1").groups[0]?.type).toBe(EntityType.Phone);
  });

  it("ni absorbedTypes ni typeCorrections salen en el snapshot", async () => {
    await reclassify(EntityType.Address, EntityType.Organization);
    const [group] = engine.getSnapshot("doc-1").groups;
    expect(group).not.toHaveProperty("absorbedTypes");
    expect(group).not.toHaveProperty("typeCorrections");
  });

  it("re-emitir la misma ocurrencia tras un cambio de tipo no duplica ni crea conflicto", async () => {
    const occurrence = makeOccurrence({
      value: "Fiscalía de Quilmes",
      normalizedValue: "fiscalia de quilmes",
      entityType: EntityType.Address,
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence,
    });
    const [group] = engine.getSnapshot("doc-1").groups;

    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { type: EntityType.Organization },
    });

    // Misma ocurrencia, con el entityType con el que la detectó el motor.
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence,
    });

    const snapshot = engine.getSnapshot("doc-1");
    expect(snapshot.groups).toHaveLength(1);
    expect(snapshot.groups[0]?.members).toHaveLength(1);
    expect(snapshot.conflicts).toHaveLength(0);
  });

  it("tras un cambio de tipo, finishSession renumera sin colisiones de (type, indexInType)", async () => {
    for (const value of ["11111111", "22222222", "33333333"]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value, normalizedValue: value, entityType: EntityType.DNI }),
      });
    }
    const [first] = engine.getSnapshot("doc-1").groups;
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: first!.id,
      patch: { type: EntityType.CUIT },
    });

    await engine.finishSession("doc-1");

    const keys = engine
      .getSnapshot("doc-1")
      .groups.map((g) => `${g.type}#${String(g.indexInType)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("inferPersonGender (ADR-060 §4)", () => {
  // Caso 32 (§13): nombre inequívocamente femenino/masculino.
  it("unambiguously feminine/masculine name infers personGender", () => {
    const lexicon: GenderLexicon = new Map([
      ["julia", "f"],
      ["juan", "m"],
    ]);
    expect(inferPersonGender("Julia Gomez", lexicon)).toBe("f");
    expect(inferPersonGender("Juan Perez", lexicon)).toBe("m");
  });

  // Caso 33 (§13): protege el ORDEN de los pasos de §4 — se busca primero la
  // secuencia completa de nombres de pila ("maria jose", compuesto real de
  // Buenos Aires Data) y recién si eso falla el primer token solo ("jose").
  // Comparten los mismos dos tokens en distinto orden.
  it('"José María" → m and "María José" → f', () => {
    const lexicon: GenderLexicon = new Map([
      ["jose", "m"],
      ["maria jose", "f"],
    ]);
    expect(inferPersonGender("José María Gómez", lexicon)).toBe("m");
    expect(inferPersonGender("María José Gómez", lexicon)).toBe("f");
  });

  // Caso 32 (§13, ADR-060 §4/§5, ADR-069 §1): tres caminos distintos que
  // convergen en "sin determinar" — ausencia del léxico, marca de ambiguo
  // ("A", unisex en el registro de Buenos Aires) y unas iniciales que nunca
  // están en un léxico de nombres. Nunca se elige un género dudoso.
  it(
    'name absent from lexicon, unisex name ("A") and initials → ' + "undetermined + neutral token",
    () => {
      const lexicon: GenderLexicon = new Map([["andrea", "ambiguous"]]);

      expect(inferPersonGender("Nombre Desconocido Apellido", lexicon)).toBeUndefined();
      expect(inferPersonGender("Andrea", lexicon)).toBeUndefined();
      expect(inferPersonGender("J. Pérez", lexicon)).toBeUndefined();

      // Token neutro: un grupo sin personGender resuelto sigue usando
      // PERSONA/PERS/PRS, exactamente como antes de ADR-060.
      const group = makeEntityGroup({ canonicalValue: "Andrea Fernandez", indexInType: 3 });
      expect(buildPlaceholderValue(group, AR_LABEL_CONTEXT)).toBe("[PERSONA 03]");
    },
  );

  it("empty canonicalValue (no tokens) has nothing to look up → undetermined", () => {
    const lexicon: GenderLexicon = new Map([["julia", "f"]]);
    expect(inferPersonGender("   ", lexicon)).toBeUndefined();
  });

  // ADR-069 §7, regla permanente: las tablas sintéticas de arriba prueban el
  // ORDEN de los pasos de §4 (son el fixture del algoritmo). Todo enunciado
  // sobre qué contesta el léxico exige un test contra el ARTEFACTO
  // COMMITEADO — es la distinción que el PR 11 no hacía: sus tests pasaban
  // en verde con léxicos de dos entradas inventados a mano mientras
  // `inferPersonGender("J. Pérez", <artefacto real>)` devolvía `"m"` contra
  // la tabla real (ADR-069, Contexto §2/§3).
  describe("inferPersonGender against the REAL artifact (GENDER_LEXICON, ADR-069 §7)", () => {
    // Caso 32 (§13, ADR-069 §3/§7): el defecto que el PR 11 no vio — las 130
    // entradas basura de UCI (iniciales, letras sueltas) hacían que
    // "J. Pérez" resolviera "m" contra el artefacto real de entonces. La
    // fuente única de ADR-069 §1 ya no tiene esas entradas (el build las
    // descarta), y el guard de runtime de gender.ts (ADR-069 §3) es la
    // segunda barrera, independiente del contenido del artefacto.
    it('initials are never looked up: "J. Pérez" and "J.M. Pérez" against the REAL table', () => {
      expect(inferPersonGender("J. Pérez", GENDER_LEXICON)).toBeUndefined();
      expect(inferPersonGender("J.M. Pérez", GENDER_LEXICON)).toBeUndefined();
    });

    // Caso 32 (§13, ADR-069 §1/§7): errata de ADR-060 corregida por ADR-069
    // §8 — "Andrea" NO resuelve "f": el registro de Buenos Aires la declara
    // `A` (unisex), sin determinar. "Joan" es el ejemplo verdadero de que el
    // registro local manda sobre datos anglosajones (Joan Manuel Serrat,
    // `M` acá, mayoritariamente femenino allá).
    it('"Andrea" is undetermined and "Joan" is m, against the REAL table', () => {
      expect(inferPersonGender("Andrea", GENDER_LEXICON)).toBeUndefined();
      expect(inferPersonGender("Joan Fernandez", GENDER_LEXICON)).toBe("m");
    });

    // Caso 33 (§13, ADR-069 §7): mismo par que protege el orden de los pasos
    // de §4 arriba, pero contra la tabla real en vez de un fixture de dos
    // entradas — "maria jose" está en el registro como secuencia de pila
    // compuesta (f) y gana sobre el primer token solo ("jose" -> m).
    it('"José María"/"María José" resolve against the REAL table', () => {
      expect(inferPersonGender("José María Gómez", GENDER_LEXICON)).toBe("m");
      expect(inferPersonGender("María José Gómez", GENDER_LEXICON)).toBe("f");
    });

    // Defensa en profundidad (ADR-069 §3): el guard de runtime de gender.ts
    // es deliberadamente redundante con el filtro del build. Se prueba acá
    // con un léxico sintético "envenenado" que SÍ tiene una entrada
    // determinada para una clave de iniciales — algo que el artefacto real
    // nunca produce, pero que probaría que "J. Pérez" resuelve "m" si algún
    // día se regenera con otro criterio o se sirve un artefacto viejo. El
    // guard hace que ese escenario sea imposible independientemente del
    // contenido de la tabla.
    it('the runtime guard blocks "j"/"j."/"j.m." even if a poisoned lexicon has a determined entry', () => {
      const poisoned: GenderLexicon = new Map([
        ["j", "m"],
        ["j.", "m"],
        ["j.m.", "m"],
        ["pérez", "m"],
      ]);
      expect(inferPersonGender("J Pérez", poisoned)).toBeUndefined();
      expect(inferPersonGender("J. Pérez", poisoned)).toBeUndefined();
      expect(inferPersonGender("J.M. Pérez", poisoned)).toBeUndefined();
    });
  });
});

describe("levenshtein / levenshteinNormalized", () => {
  it("identical strings have distance 0 and similarity 1", () => {
    expect(levenshtein("abc", "abc")).toBe(0);
    expect(levenshteinNormalized("abc", "abc")).toBe(1);
  });

  it("distance against an empty string equals the other string's length", () => {
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("abc", "")).toBe(3);
  });

  it("levenshteinNormalized: both empty → 1.0, one empty → 0.0", () => {
    expect(levenshteinNormalized("", "")).toBe(1);
    expect(levenshteinNormalized("", "abc")).toBe(0);
    expect(levenshteinNormalized("abc", "")).toBe(0);
  });

  it("computes edit distance between differing non-empty strings", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
  });
});

describe("GroupingEngine — replacementPreviews (ADR-170 §1)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 46 (§13).
  it("replacementPreviews ignore replacementValueUserSet", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    const computedPlaceholder = group!.replacementPreviews.placeholder;

    const edited = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementValue: "[P1]" },
    });
    expect(edited.replacementValueUserSet).toBe(true);
    expect(edited.replacementValue).toBe("[P1]");
    // La vista previa sigue mostrando lo que valdría CALCULADO, no lo que el
    // usuario escribió a mano — es "lo que quedaría al cambiar de modo".
    expect(edited.replacementPreviews.placeholder).toBe(computedPlaceholder);
    expect(edited.replacementPreviews.placeholder).not.toBe(edited.replacementValue);
  });

  // Caso 46 (§13, ADR-057).
  it("placeholderLadder lists distinct ladder tokens, longest first, including placeholder", () => {
    // Organization (no Person: sin inferencia de género que confunda el
    // ejemplo) — ORGANIZACION(12) > ORGA(4) > ORG(3), los tres niveles
    // distintos.
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Organization,
        value: "Empresa S.A.",
        normalizedValue: "empresa s.a.",
      }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    const ladder = group!.replacementPreviews.placeholderLadder;

    expect(ladder).toEqual([
      `[ORGANIZACION ${String(group!.indexInType).padStart(2, "0")}]`,
      `[ORGA ${String(group!.indexInType).padStart(2, "0")}]`,
      `[ORG-${String(group!.indexInType).padStart(2, "0")}]`,
    ]);
    expect(ladder).toContain(group!.replacementPreviews.placeholder);
    // Sin repetidos.
    expect(new Set(ladder).size).toBe(ladder.length);
  });

  describe("previewEdit reuses the real request (ADR-170 §2)", () => {
    // Caso 47 (§13) — un test por kind.
    it("previewEdit(type) equals the group emitted by the real request", async () => {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
      });
      const [group] = engine.getSnapshot("doc-1").groups;

      const preview = engine.previewEdit("doc-1", {
        kind: "type",
        groupId: group!.id,
        type: EntityType.CUIT,
      });
      expect(preview.groups).toHaveLength(1);

      const real = await engine.applyGroupUpdate({
        documentId: "doc-1",
        groupId: group!.id,
        patch: { type: EntityType.CUIT },
      });

      expect(preview.groups[0]).toEqual({
        groupId: real.id,
        type: real.type,
        indexInType: real.indexInType,
        canonicalValue: real.canonicalValue,
        memberCount: real.members.length,
        replacementMode: real.replacementMode,
        replacementValue: real.replacementValue,
      });
    });

    it("previewEdit(merge) equals the group emitted by the real request", async () => {
      for (const value of ["11111111", "22222222", "33333333"]) {
        ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
          documentId: "doc-1",
          occurrence: makeOccurrence({ value, normalizedValue: value }),
        });
      }
      const before = engine.getSnapshot("doc-1").groups;
      const [g1, g2, g3] = before;

      // Fusión múltiple: source -> targetGroupIds[0], después
      // targetGroupIds[1] -> targetGroupIds[0] (ADR-170 §2).
      const preview = engine.previewEdit("doc-1", {
        kind: "merge",
        sourceGroupId: g1!.id,
        targetGroupIds: [g2!.id, g3!.id],
      });
      expect(preview.groups).toHaveLength(1);

      const step1 = await engine.applyGroupMerge({
        documentId: "doc-1",
        sourceGroupId: g1!.id,
        targetGroupId: g2!.id,
      });
      const step2 = await engine.applyGroupMerge({
        documentId: "doc-1",
        sourceGroupId: g3!.id,
        targetGroupId: g2!.id,
      });

      expect(step1.id).toBe(g2!.id);
      expect(preview.groups[0]).toEqual({
        groupId: step2.id,
        type: step2.type,
        indexInType: step2.indexInType,
        canonicalValue: step2.canonicalValue,
        memberCount: step2.members.length,
        replacementMode: step2.replacementMode,
        replacementValue: step2.replacementValue,
      });
    });

    it("previewEdit(split) equals the group emitted by the real request", async () => {
      const occA = makeOccurrence({
        entityType: EntityType.Person,
        value: "Juan Pérez",
        normalizedValue: "juan perez",
      });
      const occB = makeOccurrence({
        entityType: EntityType.Person,
        value: "J. Pérez",
        normalizedValue: "juan perez",
      });
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: occA,
      });
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: occB,
      });
      const [group] = engine.getSnapshot("doc-1").groups;

      const preview = engine.previewEdit("doc-1", {
        kind: "split",
        groupId: group!.id,
        occurrenceIds: [occB.id],
      });
      expect(preview.groups).toHaveLength(2);
      expect(preview.groups[0]?.groupId).toBe(group!.id);
      expect(preview.groups[1]?.groupId).toBeNull();

      const { merged, created } = await engine.applyGroupSplit({
        documentId: "doc-1",
        groupId: group!.id,
        occurrenceIds: [occB.id],
      });

      expect(preview.groups[0]).toEqual({
        groupId: merged.id,
        type: merged.type,
        indexInType: merged.indexInType,
        canonicalValue: merged.canonicalValue,
        memberCount: merged.members.length,
        replacementMode: merged.replacementMode,
        replacementValue: merged.replacementValue,
      });
      expect(preview.groups[1]).toEqual({
        groupId: null,
        type: created.type,
        indexInType: created.indexInType,
        canonicalValue: created.canonicalValue,
        memberCount: created.members.length,
        replacementMode: created.replacementMode,
        replacementValue: created.replacementValue,
      });
    });
  });
});

describe("GroupingEngine — eliminar una entidad (ADR-171)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 49 (§13).
  it("merge and dropOccurrences do not register suppression", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "22222222", normalizedValue: "22222222" }),
    });
    const [g1, g2] = engine.getSnapshot("doc-1").groups;

    await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: g1!.id,
      targetGroupId: g2!.id,
    });
    const afterMerge = engine["sessions"].get("doc-1");
    expect(afterMerge?.removedValues.size).toBe(0);

    engine.dropOccurrences("doc-1", { source: DetectionSource.Regex });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);
    const afterDrop = engine["sessions"].get("doc-1");
    expect(afterDrop?.removedValues.size).toBe(0);
  });

  // Caso 49 (§13, ADR-085 §8: mismo criterio que typeCorrections).
  it("removedValues is not in the snapshot and dies on closeSession", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: group!.id });

    const snapshot = engine.getSnapshot("doc-1");
    expect(snapshot).not.toHaveProperty("removedValues");
    expect(Object.keys(snapshot)).toEqual(["documentId", "groups", "conflicts", "rules"]);

    const sessionBeforeClose = engine["sessions"].get("doc-1");
    expect(sessionBeforeClose?.removedValues.has("11111111")).toBe(true);

    await engine.closeSession("doc-1");
    expect(engine["sessions"].get("doc-1")).toBeUndefined();
  });

  // Caso 50 (§13, ADR-171 §4).
  it("liftRemoval lets the next manual occurrence of that value group normally", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: group!.id });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);

    engine.liftRemoval("doc-1", "11111111");

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        value: "11111111",
        normalizedValue: "11111111",
        source: DetectionSource.Manual,
        bbox: makeBBox(0, 500, 60, 12),
      }),
    });

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.aliases).toContain("11111111");
  });
});

describe("GroupingEngine — puntos de restauración (ADR-172)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 75 (§13, ADR-191 §2).
  it("split preview and the real split create the same group", async () => {
    const occA = makeOccurrence({
      entityType: EntityType.Person,
      value: "Juan Pérez",
      normalizedValue: "juan perez",
    });
    const occB = makeOccurrence({
      entityType: EntityType.Person,
      value: "J. Pérez",
      normalizedValue: "juan perez",
    });
    for (const occurrence of [occA, occB]) {
      ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence,
      });
    }
    const [group] = engine.getSnapshot("doc-1").groups;
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementMode: ReplacementMode.Synthetic },
    });
    const checkpointId = engine.createCheckpoint("doc-1");
    const request = {
      kind: "split",
      groupId: group!.id,
      occurrenceIds: [occB.id],
    } as const;

    const previews = Array.from({ length: 5 }, () => engine.previewEdit("doc-1", request));
    const previewValues = new Set(previews.map((p) => p.groups[1]?.replacementValue));
    expect(previewValues.size).toBe(1);
    const reserved = engine["sessions"].get("doc-1")?.reservedSplitGroupId;
    expect(typeof reserved).toBe("string");

    const { created } = await engine.applyGroupSplit({
      documentId: "doc-1",
      groupId: group!.id,
      occurrenceIds: [occB.id],
    });
    expect(created.id).toBe(reserved);
    expect(created.replacementValue).toBe(previews[0]?.groups[1]?.replacementValue);
    const renewed = engine["sessions"].get("doc-1")?.reservedSplitGroupId;
    expect(renewed).not.toBe(reserved);

    // Restaurar devuelve el id reservado anterior: repetir la división da el mismo grupo.
    await engine.restoreCheckpoint("doc-1", checkpointId);
    expect(engine["sessions"].get("doc-1")?.reservedSplitGroupId).toBe(reserved);
    const again = await engine.applyGroupSplit({
      documentId: "doc-1",
      groupId: group!.id,
      occurrenceIds: [occB.id],
    });
    expect(again.created.id).toBe(created.id);
    expect(again.created.replacementValue).toBe(created.replacementValue);
  });

  // Caso 76 (§13, ADR-191 §3).
  it("restoreCheckpoint emits a conflict that moved to another group", async () => {
    const first = makeOccurrence({
      entityType: EntityType.Email,
      value: "a@x.com",
      normalizedValue: "a@x.com",
      bbox: makeBBox(0, 0, 100, 12),
    });
    const second = makeOccurrence({
      entityType: EntityType.Email,
      value: "zzz@qq.org",
      normalizedValue: "zzz@qq.org",
      bbox: makeBBox(0, 200, 100, 12),
    });
    for (const occurrence of [first, second]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence,
      });
    }
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        source: DetectionSource.Manual,
        value: "texto",
        normalizedValue: "texto",
        bbox: makeBBox(0, 200, 100, 12),
      }),
    });
    const [g1, g2] = [...engine.getSnapshot("doc-1").groups].sort(
      (a, b) => a.indexInType - b.indexInType,
    );
    const held = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
    if (!g1 || !g2 || !held) throw new Error("expected two groups and a held conflict");
    expect(held.groupId).toBe(g2.id);

    await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: g2.id,
      targetGroupId: g1.id,
    });
    const survivor = engine.getSnapshot("doc-1").groups[0];
    expect(engine.getSnapshot("doc-1").conflicts.find((c) => c.id === held.id)?.groupId).toBe(
      survivor?.id,
    );
    const checkpointId = engine.createCheckpoint("doc-1");

    await engine.applyGroupSplit({
      documentId: "doc-1",
      groupId: survivor!.id,
      occurrenceIds: [second.id],
    });
    const moved = engine.getSnapshot("doc-1").conflicts.find((c) => c.id === held.id);
    expect(moved?.groupId).not.toBe(survivor?.id);

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.restoreCheckpoint("doc-1", checkpointId);

    const detected = busEmitSpy.mock.calls
      .filter(([, event]) => event === EngineEvents.CONFLICT_DETECTED)
      .map(([, , payload]) => (payload as ConflictDetected).conflict);
    expect(detected).toHaveLength(1);
    expect(detected[0]?.id).toBe(held.id);
    expect(detected[0]?.groupId).toBe(survivor?.id);
    expect(engine.getSnapshot("doc-1").conflicts.find((c) => c.id === held.id)?.groupId).toBe(
      survivor?.id,
    );

    // Lo mismo si lo único que difiere es `candidates` o `heldManual`.
    const sameGroupCheckpoint = engine.createCheckpoint("doc-1");
    const current = engine["sessions"].get("doc-1")!.conflicts.get(held.id)!;
    const mutations = [
      { ...current, candidates: current.candidates.slice(0, 1) },
      (({ heldManual: _heldManual, ...rest }) => rest)(current),
    ];
    for (const mutated of mutations) {
      // restoreCheckpoint reemplaza la sesión: la Map se pide de nuevo en cada vuelta.
      engine["sessions"].get("doc-1")!.conflicts.set(held.id, mutated);
      busEmitSpy.mockClear();

      await engine.restoreCheckpoint("doc-1", sameGroupCheckpoint);

      const reemitted = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.CONFLICT_DETECTED)
        .map(([, , payload]) => (payload as ConflictDetected).conflict);
      expect(reemitted).toHaveLength(1);
      expect(reemitted[0]).toEqual(current);
    }
  });

  // Caso 52 (§13).
  it("restoreCheckpoint emits only the diff", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "22222222", normalizedValue: "22222222" }),
    });
    const [g1, g2] = engine.getSnapshot("doc-1").groups;
    const checkpointId = engine.createCheckpoint("doc-1");

    // g1 no se toca. g2 se edita (UPDATED al restaurar). Un g3 nuevo aparece
    // después del checkpoint (REMOVED al restaurar, porque ahí no existía).
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: g2!.id,
      patch: { replacementMode: ReplacementMode.Mask },
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "33333333", normalizedValue: "33333333" }),
    });
    const g3 = engine.getSnapshot("doc-1").groups.find((g) => g.aliases.includes("33333333"));

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.restoreCheckpoint("doc-1", checkpointId);

    const groupEvents = busEmitSpy.mock.calls.filter(
      ([channel]) => channel === EventChannel.Grouping,
    );

    // g1 idéntico: ni CREATED ni UPDATED ni REMOVED para su id.
    expect(
      groupEvents.some(([, event, payload]) => {
        if (event === EngineEvents.ENTITY_GROUP_REMOVED) {
          return (payload as EntityGroupRemoved).groupId === g1!.id;
        }
        if (
          event === EngineEvents.ENTITY_GROUP_UPDATED ||
          event === EngineEvents.ENTITY_GROUP_CREATED
        ) {
          return (payload as EntityGroupUpdated | EntityGroupCreated).group.id === g1!.id;
        }
        return false;
      }),
    ).toBe(false);

    // g2 cambió: UPDATED con "replacementMode" en changes exacto.
    const g2Updated = groupEvents.find(
      ([, event, payload]) =>
        event === EngineEvents.ENTITY_GROUP_UPDATED &&
        (payload as EntityGroupUpdated).group.id === g2!.id,
    );
    expect(g2Updated).toBeDefined();
    expect((g2Updated?.[2] as EntityGroupUpdated).changes).toContain("replacementMode");

    // g3 sobra: REMOVED.
    expect(
      groupEvents.some(
        ([, event, payload]) =>
          event === EngineEvents.ENTITY_GROUP_REMOVED &&
          (payload as EntityGroupRemoved).groupId === g3!.id,
      ),
    ).toBe(true);
  });

  // Caso 53 (§13). Errata (2026-09-23): la redacción original decía que
  // reopenSession también descartaba los puntos, contradiciendo ADR-172 —
  // el descarte por re-análisis lo hace el Orchestrator en `reanalyze`,
  // antes de llamar a `reopenSession` (Orchestrator.md §6). Este test
  // reemplaza al que afirmaba lo contrario.
  it("closeSession discards all checkpoints; reopenSession keeps them", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const checkpointId = engine.createCheckpoint("doc-1");
    const savedInternal = engine["checkpoints"].get("doc-1")?.get(checkpointId);
    expect(engine["checkpoints"].get("doc-1")?.size).toBe(1);

    // reopenSession NO descarta: el mismo escenario que addManualEntity
    // (ADR-061 §6) — reabrir la sesión, agregar una ocurrencia nueva y
    // volver a cerrar con finishSession no debe tirar el punto.
    engine.reopenSession("doc-1", { expectRegex: true, expectNer: false });
    expect(engine["checkpoints"].get("doc-1")?.size).toBe(1);

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "22222222", normalizedValue: "22222222" }),
    });
    await engine.finishSession("doc-1");
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(2);

    // El punto sigue restaurando la sesión exacta de antes del reopen: la
    // ocurrencia nueva desaparece.
    await engine.restoreCheckpoint("doc-1", checkpointId);
    const restoredInternal = engine["sessions"].get("doc-1");
    expect(restoredInternal?.groups).toEqual(savedInternal?.groups);
    expect(restoredInternal?.nextIndexByType).toEqual(savedInternal?.nextIndexByType);

    const restored = engine.getSnapshot("doc-1").groups;
    expect(restored).toHaveLength(1);
    expect(restored[0]?.aliases).toContain("11111111");
    expect(restored.some((g) => g.aliases.includes("22222222"))).toBe(false);

    // restoreCheckpoint no toca el registro de puntos: el original sigue
    // ahí, y uno nuevo se suma.
    expect(engine["checkpoints"].get("doc-1")?.size).toBe(1);
    engine.createCheckpoint("doc-1");
    expect(engine["checkpoints"].get("doc-1")?.size).toBe(2);

    // Ahora sí: closeSession descarta todo.
    await engine.closeSession("doc-1");
    expect(engine["checkpoints"].has("doc-1")).toBe(false);
  });
});

describe("GroupingEngine — agregado manual que choca (ADR-174)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 56 (§13, ADR-174 §1).
  it("a losing manual occurrence is held, not grouped, and marks the conflict heldManual", () => {
    const detected = makeOccurrence({
      entityType: EntityType.CreditCard,
      source: DetectionSource.Regex,
      confidence: 1,
      bbox: makeBBox(0, 0, 100, 20),
      value: "4111111111111111",
      normalizedValue: "4111111111111111",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: detected,
    });
    const manual = makeOccurrence({
      entityType: EntityType.IBAN,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 0, 100, 20),
      value: "ES1234",
      normalizedValue: "es1234",
    });

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: manual,
    });

    // Se emite el conflicto, pero NINGÚN evento de grupo para el IBAN: no se
    // agrupa ni se descarta en silencio.
    const conflictCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.CONFLICT_DETECTED,
    );
    expect(conflictCalls).toHaveLength(1);
    const conflict = (conflictCalls[0]?.[2] as ConflictDetected).conflict;
    expect(conflict.heldManual).toBe(true);
    expect(conflict.resolved).toBe(false);
    expect(conflict.resolvedType).toBeUndefined();

    const groupEvents = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping &&
        (event === EngineEvents.ENTITY_GROUP_CREATED ||
          event === EngineEvents.ENTITY_GROUP_UPDATED),
    );
    expect(groupEvents).toHaveLength(0);

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups.some((g) => g.type === EntityType.IBAN)).toBe(false);
    // La detección que ya estaba no se toca.
    const creditCardGroup = groups.find((g) => g.type === EntityType.CreditCard);
    expect(creditCardGroup?.members).toHaveLength(1);
  });

  // Caso 57 (§13, ADR-174 §3).
  it("resolve winner manual groups the held occurrence; detected discards it", async () => {
    function buildHeldConflict(ibanValue: string, ibanNormalized: string) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: EntityType.CreditCard,
          source: DetectionSource.Regex,
          confidence: 1,
          bbox: makeBBox(0, 0, 100, 20),
          value: "4111111111111111",
          normalizedValue: "4111111111111111",
        }),
      });
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType: EntityType.IBAN,
          source: DetectionSource.Manual,
          confidence: 1,
          bbox: makeBBox(0, 0, 100, 20),
          value: ibanValue,
          normalizedValue: ibanNormalized,
        }),
      });
      // El snapshot acumula conflictos de llamadas anteriores (ya resueltos,
      // sin heldManual): el nuevo retenido es el que todavía lo tiene.
      const conflict = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
      if (!conflict) throw new Error("expected a held conflict");
      return conflict;
    }

    // winner: "manual" agrupa la retenida, sin tocar la detección existente.
    const heldA = buildHeldConflict("ES1111", "es1111");
    const resolvedManual = await engine.applyConflictResolve({
      documentId: "doc-1",
      conflictId: heldA.id,
      winner: "manual",
    });
    expect(resolvedManual.resolved).toBe(true);
    expect(resolvedManual.resolvedType).toBe(EntityType.IBAN);
    expect(resolvedManual.heldManual).toBeUndefined();
    const afterManual = engine.getSnapshot("doc-1").groups;
    expect(afterManual.some((g) => g.type === EntityType.IBAN)).toBe(true);
    expect(afterManual.find((g) => g.type === EntityType.CreditCard)?.members).toHaveLength(1);

    // winner: "detected" descarta la retenida — se resuelve por el tipo YA
    // vigente de la detección, que este camino no toca.
    const heldB = buildHeldConflict("ES2222", "es2222");
    const resolvedDetected = await engine.applyConflictResolve({
      documentId: "doc-1",
      conflictId: heldB.id,
      winner: "detected",
    });
    expect(resolvedDetected.resolved).toBe(true);
    expect(resolvedDetected.resolvedType).toBe(EntityType.CreditCard);
    expect(resolvedDetected.heldManual).toBeUndefined();
    const afterDetected = engine.getSnapshot("doc-1").groups;
    expect(afterDetected.filter((g) => g.type === EntityType.IBAN)).toHaveLength(1); // solo la de heldA
  });
});

describe("GroupingEngine — un choque manual no queda colgado (ADR-175)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 58, segunda cláusula (§13, ADR-172 + ADR-174 §3): un punto de
  // restauración tomado ANTES de resolver un heldManual trae de vuelta la
  // retención, y winner: "manual" sigue funcionando sobre el conflicto
  // restaurado.
  it("restoring a checkpoint brings back the held manual occurrence and winner manual groups it", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.CreditCard,
        source: DetectionSource.Regex,
        confidence: 1,
        bbox: makeBBox(0, 0, 100, 20),
        value: "4111111111111111",
        normalizedValue: "4111111111111111",
      }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.IBAN,
        source: DetectionSource.Manual,
        confidence: 1,
        bbox: makeBBox(0, 0, 100, 20),
        value: "ES1234",
        normalizedValue: "es1234",
      }),
    });
    const held = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
    if (!held) throw new Error("expected a held conflict");

    const checkpointId = engine.createCheckpoint("doc-1");

    await engine.applyConflictResolve({
      documentId: "doc-1",
      conflictId: held.id,
      winner: "detected",
    });
    const afterDetected = engine.getSnapshot("doc-1").conflicts.find((c) => c.id === held.id);
    expect(afterDetected?.resolved).toBe(true);
    expect(afterDetected?.heldManual).toBeUndefined();

    await engine.restoreCheckpoint("doc-1", checkpointId);
    const restored = engine.getSnapshot("doc-1").conflicts.find((c) => c.id === held.id);
    expect(restored?.resolved).toBe(false);
    expect(restored?.heldManual).toBe(true);

    const resolvedManual = await engine.applyConflictResolve({
      documentId: "doc-1",
      conflictId: held.id,
      winner: "manual",
    });
    expect(resolvedManual.resolvedType).toBe(EntityType.IBAN);
    expect(engine.getSnapshot("doc-1").groups.some((g) => g.type === EntityType.IBAN)).toBe(true);
  });

  // Caso 59 (§13, ADR-175 §1): applyGroupRemove del grupo detectado oculta
  // sola la retenida — se agrupa por el camino de winner: "manual" y, si su
  // valor normalizado coincidía con un alias del grupo eliminado, la
  // supresión que ese mismo pedido acaba de agregar se revierte para ese
  // valor.
  it("removing the detected group of a held conflict groups the held occurrence", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Email,
        source: DetectionSource.Regex,
        confidence: 1,
        bbox: makeBBox(0, 0, 100, 20),
        value: "34567891",
        normalizedValue: "34567891",
      }),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Phone,
        source: DetectionSource.Manual,
        confidence: 1,
        bbox: makeBBox(0, 0, 100, 20),
        value: "34567891",
        normalizedValue: "34567891",
      }),
    });
    const held = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
    if (!held) throw new Error("expected a held conflict");
    const detectedGroup = engine
      .getSnapshot("doc-1")
      .groups.find((g) => g.type === EntityType.Email);
    if (!detectedGroup) throw new Error("expected the detected group");

    await engine.applyGroupRemove({ documentId: "doc-1", groupId: detectedGroup.id });

    const snapshot = engine.getSnapshot("doc-1");
    const resolved = snapshot.conflicts.find((c) => c.id === held.id);
    expect(resolved?.resolved).toBe(true);
    expect(resolved?.heldManual).toBeUndefined();
    expect(resolved?.resolvedType).toBe(EntityType.Phone);

    const phoneGroup = snapshot.groups.find((g) => g.type === EntityType.Phone);
    expect(phoneGroup?.members).toHaveLength(1);
    expect(snapshot.groups.some((g) => g.type === EntityType.Email)).toBe(false);

    // El valor normalizado ("34567891") es el mismo en los dos candidatos:
    // applyGroupRemove lo agrega a removedValues al barrer los aliases del
    // grupo Email eliminado, y el camino de arriba lo tiene que revertir —
    // lo que el usuario marcó a mano gana sobre esa supresión.
    expect(engine["sessions"].get("doc-1")?.removedValues.has("34567891")).toBe(false);
  });

  // Caso 62 (§13, ADR-175 §2): un agregado nuevo reabre una decisión
  // "detected" anterior — liftRemoval olvida la identidad suprimida y una
  // re-emisión del mismo literal vuelve a crear un conflicto heldManual.
  it("liftRemoval reopens a choice resolved as detected", async () => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.CreditCard,
        source: DetectionSource.Regex,
        confidence: 1,
        bbox: makeBBox(0, 0, 100, 20),
        value: "4111111111111111",
        normalizedValue: "4111111111111111",
      }),
    });
    const manual = makeOccurrence({
      entityType: EntityType.IBAN,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 0, 100, 20),
      value: "ES1234",
      normalizedValue: "es1234",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: manual,
    });
    const held = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
    if (!held) throw new Error("expected a held conflict");

    await engine.applyConflictResolve({
      documentId: "doc-1",
      conflictId: held.id,
      winner: "detected",
    });

    // Re-emitir la misma ocurrencia manual TODAVÍA suprimida: el dedup por
    // identidad la descarta, sin conflicto nuevo (caso 58).
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: manual,
    });
    expect(engine.getSnapshot("doc-1").conflicts.filter((c) => c.heldManual === true)).toHaveLength(
      0,
    );

    engine.liftRemoval("doc-1", "ES1234");

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: manual,
    });
    const conflictCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.CONFLICT_DETECTED,
    );
    expect(conflictCalls).toHaveLength(1);
    const reopened = (conflictCalls[0]?.[2] as ConflictDetected).conflict;
    expect(reopened.heldManual).toBe(true);
    expect(reopened.resolved).toBe(false);
  });
});

describe("GroupingEngine — un choque pendiente bloquea el export (ADR-176)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 63 (§13, ADR-176 §3): manualOutcome resuelve los cuatro desenlaces
  // de una ocurrencia Manual -- agrupada, deduplicada contra un registro
  // existente, contenida (ADR-117) y retenida (ADR-174) -- sin comparar
  // ningún valor: solo lee la anotación que dejó processOccurrence.
  it("manualOutcome reports grouped, deduped, contained and held occurrences", () => {
    // (1) Agrupada: valor nuevo, sin choque -- crea grupo, su propio registro.
    const grouped = makeOccurrence({
      entityType: EntityType.DNI,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 0, 60, 12),
      pageIndex: 0,
      value: "11111111",
      normalizedValue: "11111111",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: grouped,
    });
    const groupedGroup = engine.getSnapshot("doc-1").groups.find((g) => g.type === EntityType.DNI);
    if (!groupedGroup) throw new Error("expected the group created for 'grouped'");

    // (2) Deduplicada: MISMA identidad que una detección Regex ya registrada.
    const detected = makeOccurrence({
      entityType: EntityType.DNI,
      source: DetectionSource.Regex,
      confidence: 1,
      bbox: makeBBox(0, 0, 60, 12),
      pageIndex: 1,
      value: "22222222",
      normalizedValue: "22222222",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: detected,
    });
    const deduped = makeOccurrence({
      id: "man-dedup",
      entityType: EntityType.DNI,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 0, 60, 12), // misma bbox que `detected`
      pageIndex: 1, // misma página que `detected`
      value: "22222222",
      normalizedValue: "22222222",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: deduped,
    });
    const dedupedGroup = engine
      .getSnapshot("doc-1")
      .groups.find((g) => g.canonicalValue === "22222222");
    if (!dedupedGroup) throw new Error("expected the group of the deduped-against record");

    // (3) Contenida (ADR-117): entera adentro de una detección del mismo tipo.
    const container = makeOccurrence({
      entityType: EntityType.Phone,
      source: DetectionSource.Regex,
      confidence: 1,
      bbox: makeBBox(0, 0, 100, 12),
      pageIndex: 2,
      value: "11 4567-8901",
      normalizedValue: "11 4567-8901",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: container,
    });
    const contained = makeOccurrence({
      id: "man-contained",
      entityType: EntityType.Phone,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(20, 0, 40, 12), // estrictamente adentro de `container`
      pageIndex: 2,
      value: "4567-8901",
      normalizedValue: "4567-8901",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: contained,
    });
    const containerGroup = engine
      .getSnapshot("doc-1")
      .groups.find((g) => g.type === EntityType.Phone);
    if (!containerGroup) throw new Error("expected the container's group");

    // (4) Retenida (ADR-174): pierde una superposición contra otro tipo.
    const heldDetected = makeOccurrence({
      entityType: EntityType.Email,
      source: DetectionSource.Regex,
      confidence: 1,
      bbox: makeBBox(0, 0, 100, 12),
      pageIndex: 3,
      value: "a@b.com",
      normalizedValue: "a@b.com",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: heldDetected,
    });
    const held = makeOccurrence({
      id: "man-held",
      entityType: EntityType.Person,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 0, 100, 12),
      pageIndex: 3,
      value: "email a@b.com.",
      normalizedValue: "email a@b.com.",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: held,
    });
    const heldConflict = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
    if (!heldConflict) throw new Error("expected a held conflict");

    const outcome = engine.manualOutcome("doc-1", [grouped.id, deduped.id, contained.id, held.id]);

    expect(new Set(outcome.groupIds)).toEqual(
      new Set([groupedGroup.id, dedupedGroup.id, containerGroup.id]),
    );
    expect(outcome.heldConflictIds).toEqual([heldConflict.id]);
  });

  // Caso 63 (§13, ADR-176 §3): manualOutcome se vacía en reopenSession y
  // nunca sale por getSnapshot.
  it("manualOutcome is cleared on reopenSession and absent from the snapshot", () => {
    const manual = makeOccurrence({
      entityType: EntityType.DNI,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 0, 60, 12),
      pageIndex: 0,
      value: "11111111",
      normalizedValue: "11111111",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: manual,
    });
    expect(engine.manualOutcome("doc-1", [manual.id]).groupIds).toHaveLength(1);

    // No sale en getSnapshot: GroupingEngineSnapshot no tiene ningún campo
    // que lo exponga (chequeo estructural: las claves conocidas y nada más).
    const snapshot = engine.getSnapshot("doc-1");
    expect(Object.keys(snapshot).sort()).toEqual(
      ["conflicts", "documentId", "groups", "rules"].sort(),
    );

    engine.reopenSession("doc-1", { expectRegex: true, expectNer: false });
    expect(engine.manualOutcome("doc-1", [manual.id]).groupIds).toEqual([]);
  });

  // Caso 64 (§13, ADR-176 §4): liftRemoval olvida TODA identidad suprimida
  // con ese valor -- también la que dejó una eliminación (ADR-171 §2), no
  // solo la de un winner: "detected" (ADR-175 §2, caso 62).
  it("liftRemoval forgets removal-suppressed identities of the value", async () => {
    const original = makeOccurrence({
      entityType: EntityType.DNI,
      source: DetectionSource.Regex,
      confidence: 1,
      bbox: makeBBox(0, 0, 60, 12),
      pageIndex: 0,
      value: "11111111",
      normalizedValue: "11111111",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: original,
    });
    const group = engine.getSnapshot("doc-1").groups[0];
    if (!group) throw new Error("expected a group");

    await engine.applyGroupRemove({ documentId: "doc-1", groupId: group.id });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);

    // Una ocurrencia NUEVA (identidad distinta: otra página/bbox) del mismo
    // valor cae en el paso 0 de Matching y queda registrada como suprimida.
    const newPosition = makeOccurrence({
      entityType: EntityType.DNI,
      source: DetectionSource.Manual,
      confidence: 1,
      bbox: makeBBox(0, 100, 60, 12),
      pageIndex: 1,
      value: "11111111",
      normalizedValue: "11111111",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: newPosition,
    });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);

    // Sin liftRemoval, re-emitirla otra vez no crea grupo: el dedup por
    // identidad la sigue descartando contra el registro suprimido.
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: { ...newPosition, id: "retry-still-suppressed" },
    });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);
    const groupEventsBeforeLift = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping &&
        (event === EngineEvents.ENTITY_GROUP_CREATED ||
          event === EngineEvents.ENTITY_GROUP_UPDATED),
    );
    expect(groupEventsBeforeLift).toHaveLength(0);

    engine.liftRemoval("doc-1", "11111111");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: { ...newPosition, id: "retry-after-lift" },
    });
    const afterLift = engine.getSnapshot("doc-1").groups;
    expect(afterLift).toHaveLength(1);
    expect(afterLift[0]?.type).toBe(EntityType.DNI);
  });

  // Caso 64 (§13, ADR-177 §2 -- reemplaza ADR-176 §4). B4-0 de la revisión 4:
  // liftRemoval solo olvidaba SUPPRESSED_GROUP_ID; los registros del grupo
  // ELIMINADO conservaban su groupId original y el dedup los seguía
  // encontrando, así que re-agregar en la MISMA posición no creaba nada.
  it("re-adding a removed value at the same position creates a new group", async () => {
    const samePageIndex = 0;
    const sameBbox = makeBBox(100, 200, 120, 12);
    const detected = makeOccurrence({
      entityType: EntityType.Person,
      source: DetectionSource.NER,
      confidence: 0.99,
      value: "Juan Perez",
      normalizedValue: "juan perez",
      pageIndex: samePageIndex,
      bbox: sameBbox,
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: detected,
    });
    const removedGroup = engine.getSnapshot("doc-1").groups[0];
    if (!removedGroup) throw new Error("expected a group");
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: removedGroup.id });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(0);

    engine.liftRemoval("doc-1", "juan perez");

    // Re-emitir Manual en la MISMA posición que el member eliminado: nuevo
    // grupo, no lo descarta el dedup contra el registro del grupo eliminado.
    const manual = makeOccurrence({
      entityType: EntityType.Person,
      source: DetectionSource.Manual,
      confidence: 1.0,
      value: "Juan Perez",
      normalizedValue: "juan perez",
      pageIndex: samePageIndex,
      bbox: sameBbox,
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: manual,
    });

    const groups = engine.getSnapshot("doc-1").groups;
    expect(groups).toHaveLength(1);
    const newGroup = groups[0];
    if (!newGroup) throw new Error("expected a new group");
    expect(newGroup.id).not.toBe(removedGroup.id);
    expect(engine.manualOutcome("doc-1", [manual.id]).groupIds).toEqual([newGroup.id]);

    // Los registros VIVOS no se tocan: llamar liftRemoval OTRA vez con el
    // mismo valor (p. ej. desde un segundo agregado manual) no borra el
    // registro del grupo recién creado, que sigue vivo.
    const liveRecordBefore = engine["sessions"]
      .get("doc-1")
      ?.recordedOccurrences.find((rec) => rec.occurrenceId === manual.id);
    expect(liveRecordBefore).toBeDefined();
    expect(liveRecordBefore?.groupId).toBe(newGroup.id);

    engine.liftRemoval("doc-1", "juan perez");

    const liveRecordAfter = engine["sessions"]
      .get("doc-1")
      ?.recordedOccurrences.find((rec) => rec.occurrenceId === manual.id);
    expect(liveRecordAfter).toEqual(liveRecordBefore);
    expect(engine.getSnapshot("doc-1").groups).toEqual([newGroup]);
  });

  // Caso 67 (§13, ADR-178 §1-§2): el probe de B5-1 de la revisión 5 -- una
  // ocurrencia manual contenida queda guardada a nombre de su contenedor y
  // se agrupa recién cuando el contenedor se elimina.
  it("a manual occurrence contained in a removed entity is grouped on removal", async () => {
    const containerBbox = makeBBox(100, 200, 120, 12);
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        source: DetectionSource.NER,
        confidence: 0.99,
        value: "Juan Perez",
        normalizedValue: "juan perez",
        bbox: containerBbox,
      }),
    });
    const containerGroup = engine.getSnapshot("doc-1").groups[0];
    if (!containerGroup) throw new Error("expected the container group");

    const contained = makeOccurrence({
      entityType: EntityType.Person,
      source: DetectionSource.Manual,
      confidence: 1.0,
      value: "Perez",
      normalizedValue: "perez",
      bbox: makeBBox(160, 200, 45, 12), // adentro del contenedor
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: contained,
    });
    // Contenida: no crea grupo, no se registra.
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(1);

    const loose = makeOccurrence({
      entityType: EntityType.Person,
      source: DetectionSource.Manual,
      confidence: 1.0,
      value: "Perez",
      normalizedValue: "perez",
      bbox: makeBBox(400, 200, 45, 12), // suelta
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: loose,
    });
    const groupsBeforeRemoval = engine.getSnapshot("doc-1").groups;
    expect(groupsBeforeRemoval).toHaveLength(2);
    const perezGroup = groupsBeforeRemoval.find((g) => g.canonicalValue === "Perez");
    if (!perezGroup) throw new Error("expected the loose Perez group");
    expect(perezGroup.members).toHaveLength(1);

    // manualOutcome ANTES de eliminar: la contenida sigue apuntando al
    // contenedor (ADR-176 §3, sin cambios); la suelta, a su propio grupo.
    const outcomeBefore = engine.manualOutcome("doc-1", [contained.id, loose.id]);
    expect(new Set(outcomeBefore.groupIds)).toEqual(new Set([containerGroup.id, perezGroup.id]));

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: containerGroup.id });

    const groupsAfter = engine.getSnapshot("doc-1").groups;
    expect(groupsAfter).toHaveLength(1);
    const finalPerez = groupsAfter[0];
    if (!finalPerez) throw new Error("expected the surviving Perez group");
    expect(finalPerez.id).toBe(perezGroup.id);
    expect(finalPerez.members).toHaveLength(2);
    expect(new Set(finalPerez.members.map((m) => m.occurrenceId))).toEqual(
      new Set([contained.id, loose.id]),
    );

    const updateCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_UPDATED,
    );
    expect(updateCalls.length).toBeGreaterThan(0);
  });
});

describe("GroupingEngine — tipos propios, país y formato del grupo (ADR-219 a ADR-225)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  const wide = (y: number): BoundingBox => makeBBox(10, y, 600, 12);

  /** Ocurrencia de Regex de un tipo propio, con una caja ancha para que entre el nivel 0. */
  function occ(type: EntityTypeId, value: string, y: number, extra?: Partial<Occurrence>) {
    return makeOccurrence({
      entityType: type,
      value,
      normalizedValue: value.toLowerCase(),
      bbox: wide(y),
      ...extra,
    });
  }

  function found(occurrence: Occurrence, channel: EventChannel = EventChannel.Regex): void {
    ctx.bus.emit(channel, EngineEvents.ENTITY_FOUND, { documentId: "doc-1", occurrence });
  }

  function groups(): ReadonlyArray<EntityGroup> {
    return engine.getSnapshot("doc-1").groups;
  }

  function groupOf(occurrence: Occurrence): EntityGroup {
    const group = groups().find((g) => g.members.some((m) => m.occurrenceId === occurrence.id));
    if (!group) throw new Error(`sin grupo para ${occurrence.id}`);
    return group;
  }

  async function startEngine(userTypes: ReadonlyArray<UserEntityTypeDefinition> = []) {
    engine = new GroupingEngine();
    ctx = createEngineContext({
      config: createMockConfig({ detection: { ...createMockConfig().detection, userTypes } }),
    });
    await engine.init(ctx);
    engine.startSession("doc-1");
  }

  beforeEach(async () => {
    await startEngine();
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 78.
  it("two user types number independently", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    engine.defineSessionType("doc-1", CLINICAL_TYPE);
    const late = occ(CBU_TYPE.id, "2222", 90);
    const early = occ(CBU_TYPE.id, "1111", 10);
    const clinical = occ(CLINICAL_TYPE.id, "hc-77", 50);
    for (const o of [late, early, clinical]) found(o);

    expect(groupOf(late).replacementValue).toBe("[CBU 01]");
    expect(groupOf(early).replacementValue).toBe("[CBU 02]");
    expect(groupOf(clinical).replacementValue).toBe("[HISTORIA CLINICA 01]");

    // La renumeración canónica (ADR-028) corre por tipo propio igual que por tipo base.
    await engine.finishSession("doc-1");
    expect(groupOf(early).replacementValue).toBe("[CBU 01]");
    expect(groupOf(late).replacementValue).toBe("[CBU 02]");
    expect(groupOf(clinical).replacementValue).toBe("[HISTORIA CLINICA 01]");
  });

  // Caso 79.
  it("user type placeholder ladder uses short labels or the automatic ones", async () => {
    await engine.dispose();
    const withShort: UserEntityTypeDefinition = {
      ...CLINICAL_TYPE,
      shortLabels: { level1: "hc" },
    };
    await startEngine([withShort]);
    engine.defineSessionType("doc-1", CBU_TYPE);
    const clinical = occ(CLINICAL_TYPE.id, "hc-1", 10);
    const cbu = occ(CBU_TYPE.id, "0001", 40);
    found(clinical);
    found(cbu);

    // Con versión corta escrita a mano: nivel 1 «HC», nivel 2 automático.
    expect(groupOf(clinical).replacementPreviews.placeholderLadder).toEqual([
      "[HISTORIA CLINICA 01]",
      "[HC 01]",
      "[HIS-01]",
    ]);
    // Nombre de tres letras: los tres niveles son «CBU» y se saltean los repetidos.
    expect(groupOf(cbu).replacementPreviews.placeholderLadder).toEqual(["[CBU 01]", "[CBU-01]"]);

    // Sin versiones cortas: niveles automáticos de 4 y 3 letras.
    const affiliate: UserEntityTypeDefinition = {
      id: "user:00000000-0000-4000-8000-0000000000c3",
      name: "Número de afiliado",
    };
    engine.defineSessionType("doc-1", affiliate);
    const afiliado = occ(affiliate.id, "af-1", 70);
    found(afiliado);
    expect(groupOf(afiliado).replacementPreviews.placeholderLadder).toEqual([
      "[NUMERO DE AFILIADO 01]",
      "[NUME 01]",
      "[NUM-01]",
    ]);
  });

  // Caso 80.
  it("user type mask keeps separators and follows the canonical value", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const a = occ(CBU_TYPE.id, "0170-0994 11", 10, { maskFormat: "ZZ ZZ" });
    found(a);
    const groupA = groupOf(a);
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupA.id,
      patch: { replacementMode: ReplacementMode.Mask },
    });
    // No mira `maskFormat`: cada letra o dígito pasa a X y el resto queda.
    expect(groupOf(a).replacementValue).toBe("XXXX-XXXX XX");
    expect(groupOf(a).replacementPreviews.mask).toBe("XXXX-XXXX XX");

    // Una fusión que trae un alias más frecuente cambia el valor canónico y la máscara.
    const b1 = occ(CBU_TYPE.id, "99-99", 40);
    const b2 = occ(CBU_TYPE.id, "99-99", 70);
    found(b1);
    found(b2);
    await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: groupOf(b1).id,
      targetGroupId: groupA.id,
    });
    const merged = groupOf(a);
    expect(merged.canonicalValue).toBe("99-99");
    expect(merged.replacementValue).toBe("XX-XX");
  });

  // Caso 81.
  it("synthetic never reaches a user type", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const base = makeOccurrence({
      value: "11111111",
      normalizedValue: "11111111",
      bbox: wide(10),
    });
    const own = occ(CBU_TYPE.id, "0001", 40);
    found(base);
    found(own);
    await engine.applyRuleCreated({
      documentId: "doc-1",
      rule: makeRule("global", ReplacementMode.Synthetic),
    });
    // Una regla global en synthetic: el tipo base sintetiza, el propio queda en placeholder.
    expect(groupOf(base).replacementMode).toBe(ReplacementMode.Synthetic);
    expect(groupOf(own).replacementMode).toBe(ReplacementMode.Placeholder);
    expect(groupOf(own).replacementValue).toBe("[CBU 01]");
    expect(groupOf(own).replacementPreviews.synthetic).toBe("");

    // Reclasificar a un tipo propio un grupo en synthetic lo deja en placeholder.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(base).id,
      patch: { type: CBU_TYPE.id },
    });
    expect(groupOf(base).replacementMode).toBe(ReplacementMode.Placeholder);
    expect(groupOf(base).replacementPreviews.synthetic).toBe("");
  });

  // Caso 82.
  it("user type groups by alphanumeric key, never fuzzy", () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const fromFormat = occ(CBU_TYPE.id, "0170-0994", 10);
    const manual = occ(CBU_TYPE.id, "01700994", 40, { source: DetectionSource.Manual });
    const other = occ(CBU_TYPE.id, "0170-0995", 70);
    found(fromFormat);
    found(manual);
    found(other);

    expect(groups()).toHaveLength(2);
    expect(groupOf(fromFormat).id).toBe(groupOf(manual).id);
    expect(groupOf(fromFormat).members).toHaveLength(2);
    expect(groupOf(other).id).not.toBe(groupOf(fromFormat).id);
  });

  // Caso 83.
  it("document types live in the session and survive reopen", async () => {
    const emitSpy = vi.spyOn(ctx.bus, "emit");
    expect(engine.getSessionTypes("doc-1")).toEqual([]);
    engine.defineSessionType("doc-1", CBU_TYPE);
    engine.defineSessionType("doc-1", CLINICAL_TYPE);

    expect(engine.getSessionTypes("doc-1")).toEqual([CBU_TYPE, CLINICAL_TYPE]);
    expect(emitSpy).not.toHaveBeenCalled();

    engine.reopenSession("doc-1", { expectRegex: true, expectNer: false });
    expect(engine.getSessionTypes("doc-1")).toEqual([CBU_TYPE, CLINICAL_TYPE]);

    await engine.closeSession("doc-1");
    expect(engine.getSessionTypes("doc-1")).toEqual([]);
    engine.startSession("doc-1");
    expect(engine.getSessionTypes("doc-1")).toEqual([]);
  });

  // Caso 84.
  it("reclassify and resolve conflicts to a user type", async () => {
    await engine.dispose();
    await startEngine([CLINICAL_TYPE]);
    engine.defineSessionType("doc-1", CBU_TYPE);

    // patch.type hacia un tipo propio del documento y hacia uno guardado.
    const a = makeOccurrence({ value: "11111111", normalizedValue: "11111111", bbox: wide(10) });
    const b = makeOccurrence({ value: "22222222", normalizedValue: "22222222", bbox: wide(40) });
    found(a);
    found(b);
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(a).id,
      patch: { type: CBU_TYPE.id },
    });
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(b).id,
      patch: { type: CLINICAL_TYPE.id },
    });
    expect(groupOf(a).type).toBe(CBU_TYPE.id);
    expect(groupOf(a).replacementValue).toBe("[CBU 01]");
    expect(groupOf(b).type).toBe(CLINICAL_TYPE.id);

    // Hacia un tipo propio desconocido se rechaza.
    await expect(
      engine.applyGroupUpdate({
        documentId: "doc-1",
        groupId: groupOf(a).id,
        patch: { type: "user:00000000-0000-4000-8000-00000000ffff" },
      }),
    ).rejects.toBeInstanceOf(GroupingInvalidPatchError);
    expect(groupOf(a).type).toBe(CBU_TYPE.id);

    // Un conflicto se resuelve a un tipo propio que está entre los candidatos.
    const dni = makeOccurrence({
      value: "33333333",
      normalizedValue: "33333333",
      bbox: wide(100),
    });
    const own = occ(CBU_TYPE.id, "33333333", 100);
    found(dni);
    found(own);
    const dniGroupId = groupOf(dni).id;
    const conflict = engine.getSnapshot("doc-1").conflicts.find((c) => c.groupId === dniGroupId);
    if (!conflict) throw new Error("se esperaba un conflicto");
    await engine.applyConflictResolve({
      documentId: "doc-1",
      conflictId: conflict.id,
      entityType: CBU_TYPE.id,
    });
    expect(groupOf(dni).type).toBe(CBU_TYPE.id);
  });

  // Caso 85.
  it("a user format beats a base format in a regex-regex conflict", () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    // Llega primero el base, después el propio sobre el mismo tramo: gana el propio.
    const base = makeOccurrence({
      value: "12345678",
      normalizedValue: "12345678",
      bbox: wide(10),
      formatId: "fmt:base:dni-ar",
      formatOrigin: "base",
    });
    const own = occ(CBU_TYPE.id, "12345678", 10, { formatId: "fmt:own", formatOrigin: "user" });
    found(base);
    found(own);

    const [conflict] = engine.getSnapshot("doc-1").conflicts;
    expect(conflict?.reason).toBe(ConflictReason.Overlap);
    expect(conflict?.resolved).toBe(true);
    expect(conflict?.heldManual).toBeUndefined();
    expect(conflict?.resolvedType).toBe(CBU_TYPE.id);
    expect(conflict?.candidates.map((c) => c.formatId)).toEqual(["fmt:base:dni-ar", "fmt:own"]);
    expect(groups()).toHaveLength(2);

    // Al revés: la registrada es la propia y la que llega es la base; sigue ganando la propia.
    const own2 = occ(CBU_TYPE.id, "87654321", 50, { formatId: "fmt:own", formatOrigin: "user" });
    const base2 = makeOccurrence({
      value: "87654321",
      normalizedValue: "87654321",
      bbox: wide(50),
      formatId: "fmt:base:dni-ar",
      formatOrigin: "base",
    });
    found(own2);
    found(base2);
    const second = engine.getSnapshot("doc-1").conflicts[1];
    expect(second?.resolvedType).toBe(CBU_TYPE.id);
    expect(second?.candidates.map((c) => c.formatId)).toEqual(["fmt:own", "fmt:base:dni-ar"]);
    // La base perdedora queda contenida entera en la ganadora y no crea grupo.
    expect(groups()).toHaveLength(3);
  });

  it("regex-regex conflict falls back to the longer value and then the registered one", () => {
    // Mismo origen, la que llega es más larga: gana la que llega.
    const short = makeOccurrence({
      entityType: EntityType.DNI,
      value: "123",
      normalizedValue: "123",
      bbox: wide(10),
      formatId: "fmt:a",
      formatOrigin: "base",
    });
    const long = makeOccurrence({
      entityType: EntityType.Phone,
      value: "1234",
      normalizedValue: "1234",
      bbox: wide(10),
      formatId: "fmt:b",
      formatOrigin: "base",
    });
    found(short);
    found(long);
    expect(engine.getSnapshot("doc-1").conflicts[0]?.resolvedType).toBe(EntityType.Phone);

    // Mismo origen y largo: gana la que ya estaba registrada.
    const first = makeOccurrence({
      entityType: EntityType.DNI,
      value: "9999",
      normalizedValue: "9999",
      bbox: wide(60),
      formatId: "fmt:a",
      formatOrigin: "base",
    });
    const second = makeOccurrence({
      entityType: EntityType.Phone,
      value: "8888",
      normalizedValue: "8888",
      bbox: wide(60),
      formatId: "fmt:b",
      formatOrigin: "base",
    });
    found(first);
    found(second);
    expect(engine.getSnapshot("doc-1").conflicts[1]?.resolvedType).toBe(EntityType.DNI);
    expect(engine.getSnapshot("doc-1").conflicts[1]?.resolved).toBe(true);
  });

  // Caso 86.
  it("formatId follows the first member of the group's own type", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const later = occ(CBU_TYPE.id, "0170-0994", 300, { formatId: "fmt:2", formatOrigin: "user" });
    const earlier = occ(CBU_TYPE.id, "01700994", 100, { formatId: "fmt:1", formatOrigin: "user" });
    found(later);
    expect(groupOf(later).formatId).toBe("fmt:2");
    const emitSpy = vi.spyOn(ctx.bus, "emit");
    found(earlier);
    // Un grupo con miembros de dos formatos toma el del primero en orden documental.
    expect(groupOf(later).formatId).toBe("fmt:1");
    expect(groupOf(later).members.map((m) => m.formatId)).toEqual(["fmt:2", "fmt:1"]);
    const updated = emitSpy.mock.calls
      .filter(([, event]) => event === EngineEvents.ENTITY_GROUP_UPDATED)
      .map(([, , payload]) => payload as EntityGroupUpdated);
    expect(updated.at(-1)?.changes).toContain("formatId");

    // Ausente en un grupo del modelo y en uno agregado a mano.
    const model = makeOccurrence({
      entityType: EntityType.Person,
      value: "Ana Gómez",
      normalizedValue: "ana gomez",
      source: DetectionSource.NER,
      bbox: wide(400),
    });
    const manual = occ(CBU_TYPE.id, "5555", 450, { source: DetectionSource.Manual });
    found(model, EventChannel.Ner);
    found(manual);
    expect(groupOf(model).formatId).toBeUndefined();
    expect(groupOf(manual).formatId).toBeUndefined();

    // La división lo recalcula en las dos mitades.
    const groupId = groupOf(later).id;
    const { merged, created } = await engine.applyGroupSplit({
      documentId: "doc-1",
      groupId,
      occurrenceIds: [earlier.id],
    });
    expect(merged.formatId).toBe("fmt:2");
    expect(created.formatId).toBe("fmt:1");

    // La fusión también.
    const survivor = await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: created.id,
      targetGroupId: groupId,
    });
    expect(survivor.formatId).toBe("fmt:1");

    // Un grupo reclasificado a otro tipo pierde el subnivel, y lo recupera si vuelve a su tipo.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId,
      patch: { type: EntityType.Custom },
    });
    expect(groupOf(later).formatId).toBeUndefined();
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId,
      patch: { type: CBU_TYPE.id },
    });
    expect(groupOf(later).formatId).toBe("fmt:1");
  });

  it("formatId is recalculated when dropOccurrences removes the first member", () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const a = occ(CBU_TYPE.id, "0170-0994", 100, {
      pageIndex: 0,
      formatId: "fmt:1",
      formatOrigin: "user",
    });
    const b = occ(CBU_TYPE.id, "01700994", 100, {
      pageIndex: 1,
      formatId: "fmt:2",
      formatOrigin: "user",
    });
    found(a);
    found(b);
    expect(groupOf(a).formatId).toBe("fmt:1");
    engine.dropOccurrences("doc-1", { pageIndices: [0] });
    expect(groupOf(b).formatId).toBe("fmt:2");
  });

  it("userTypeLabel strips accents and uppercases", () => {
    expect(userTypeLabel("Historia clínica")).toBe("HISTORIA CLINICA");
    expect(userTypeLabel("  año   nuevo ")).toBe("ANO NUEVO");
    expect(userTypeLabel("Ñandú de cuenta-2")).toBe("NANDU DE CUENTA-2");
  });

  it("validateUserEntityType reports each issue code", () => {
    const codes = (
      definition: UserEntityTypeDefinition,
      existing: ReadonlyArray<UserEntityTypeDefinition> = [],
    ): ReadonlyArray<string> =>
      validateUserEntityType(definition, { country: "AR", existing }).issues.map((i) => i.code);
    const base: UserEntityTypeDefinition = { id: CBU_TYPE.id, name: "Número de cuenta" };

    expect(validateUserEntityType(base, { country: "AR", existing: [] })).toEqual({
      ok: true,
      issues: [],
    });
    expect(codes({ ...base, name: "   " })).toEqual(["name_empty"]);
    expect(codes({ ...base, name: "A".repeat(USER_TYPE_NAME_MAX + 1) })).toContain("name_too_long");
    expect(codes({ ...base, name: "Cuenta/1" })).toEqual(["name_invalid_chars"]);
    expect(codes({ ...base, name: "123 45" })).toEqual(["name_without_letter"]);
    expect(codes({ ...base, shortLabels: { level1: "" } })).toEqual(["short_label_invalid"]);
    expect(
      codes({ ...base, shortLabels: { level2: "A".repeat(USER_TYPE_SHORT_LABEL_MAX + 1) } }),
    ).toEqual(["short_label_invalid"]);
    expect(codes({ ...base, shortLabels: { level1: "A B" } })).toEqual(["short_label_invalid"]);
    // Etiqueta de un tipo base del país, y de otro tipo de `existing`.
    expect(codes({ ...base, name: "Teléfono" })).toEqual(["label_taken"]);
    expect(codes({ ...base, name: "cbu" }, [{ id: CLINICAL_TYPE.id, name: "CBU" }])).toEqual([
      "label_taken",
    ]);
    expect(codes({ ...base, id: "user:no-es-uuid" })).toEqual(["id_invalid"]);
    // Un UUID v1 no es v4.
    expect(codes({ ...base, id: "user:00000000-0000-1000-8000-0000000000c1" })).toEqual([
      "id_invalid",
    ]);
    expect(codes(base, [{ id: base.id, name: "Otro nombre" }])).toEqual(["id_taken"]);
  });

  // Caso 89.
  it("updateSessionType relabels the groups of the type and keeps id, index and mode", async () => {
    const affiliate: UserEntityTypeDefinition = {
      id: "user:00000000-0000-4000-8000-0000000000a1",
      name: "Número de afiliado",
    };
    engine.defineSessionType("doc-1", affiliate);
    const placeholder = occ(affiliate.id, "af-1", 10);
    const masked = occ(affiliate.id, "af-2", 40);
    const redacted = occ(affiliate.id, "af-3", 70);
    for (const o of [placeholder, masked, redacted]) found(o);
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(masked).id,
      patch: { replacementMode: ReplacementMode.Mask },
    });
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(redacted).id,
      patch: { replacementMode: ReplacementMode.Redact },
    });
    const before = [placeholder, masked, redacted].map((o) => groupOf(o));
    expect(before[0]?.replacementValue).toBe("[NUMERO DE AFILIADO 01]");

    const emitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.updateSessionType("doc-1", { id: affiliate.id, name: "Afiliado" });

    const after = [placeholder, masked, redacted].map((o) => groupOf(o));
    expect(after[0]?.replacementValue).toBe("[AFILIADO 01]");
    for (const [i, group] of after.entries()) {
      expect(group.id).toBe(before[i]?.id);
      expect(group.indexInType).toBe(before[i]?.indexInType);
      expect(group.replacementMode).toBe(before[i]?.replacementMode);
      expect(group.replacementPreviews.placeholder).toBe(
        `[AFILIADO ${String(group.indexInType).padStart(2, "0")}]`,
      );
    }
    // Un grupo en mask o en redact no cambia su valor.
    expect(after[1]?.replacementValue).toBe(before[1]?.replacementValue);
    expect(after[2]?.replacementValue).toBe("");

    const events = emitSpy.mock.calls.map(([, event]) => event);
    expect(events.filter((e) => e === EngineEvents.ENTITY_GROUP_UPDATED)).toHaveLength(3);
    expect(events.filter((e) => e === EngineEvents.GROUP_REPLACEMENT_CHANGED)).toHaveLength(1);
    const updated = emitSpy.mock.calls
      .filter(([, event]) => event === EngineEvents.ENTITY_GROUP_UPDATED)
      .map(([, , payload]) => payload as EntityGroupUpdated);
    expect(updated.every((u) => u.changes.includes("replacementPreviews"))).toBe(true);

    // Cambiar solo las versiones cortas cambia los niveles 1 y 2 de la escalera.
    await engine.updateSessionType("doc-1", {
      id: affiliate.id,
      name: "Afiliado",
      shortLabels: { level1: "AFI", level2: "AF" },
    });
    expect(groupOf(placeholder).replacementPreviews.placeholderLadder).toEqual([
      "[AFILIADO 01]",
      "[AFI 01]",
      "[AF-01]",
    ]);
    expect(engine.getSessionTypes("doc-1")).toEqual([
      { id: affiliate.id, name: "Afiliado", shortLabels: { level1: "AFI", level2: "AF" } },
    ]);

    // La misma etiqueta que ya tenía no es una repetición.
    await expect(
      engine.updateSessionType("doc-1", { id: affiliate.id, name: "afiliado" }),
    ).resolves.toBeUndefined();
  });

  it("updateSessionType keeps a replacement value written by the user", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const a = occ(CBU_TYPE.id, "0001", 10);
    found(a);
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(a).id,
      patch: { replacementValue: "[MI CUENTA]" },
    });

    await engine.updateSessionType("doc-1", { id: CBU_TYPE.id, name: "Cuenta bancaria" });

    expect(groupOf(a).replacementValue).toBe("[MI CUENTA]");
    expect(groupOf(a).replacementValueUserSet).toBe(true);
    expect(groupOf(a).replacementPreviews.placeholder).toBe("[CUENTA BANCARIA 01]");
  });

  // Caso 90.
  it("removeSessionType removes every group of the type and suppresses its values", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    engine.defineSessionType("doc-1", CLINICAL_TYPE);
    const a = occ(CBU_TYPE.id, "1234", 10);
    const b = occ(CBU_TYPE.id, "5678", 40);
    const other = occ(CLINICAL_TYPE.id, "hc-1", 70);
    for (const o of [a, b, other]) found(o);
    // Un conflicto sobre el grupo de `a` (otro tipo sobre el mismo tramo).
    found(makeOccurrence({ value: "1234", normalizedValue: "1234", bbox: wide(10) }));
    const ids = [groupOf(a).id, groupOf(b).id];
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await engine.removeSessionType("doc-1", CBU_TYPE.id);

    const events = emitSpy.mock.calls.map(([, event, payload]) => ({ event, payload }));
    const removed = events
      .filter((e) => e.event === EngineEvents.ENTITY_GROUP_REMOVED)
      .map((e) => (e.payload as EntityGroupRemoved).groupId);
    expect(new Set(removed)).toEqual(new Set(ids));
    expect(events.some((e) => e.event === EngineEvents.CONFLICT_RESOLVED)).toBe(true);
    expect(engine.getSessionTypes("doc-1")).toEqual([CLINICAL_TYPE]);
    expect(groups().some((g) => g.type === CBU_TYPE.id)).toBe(false);
    expect(groupOf(other).type).toBe(CLINICAL_TYPE.id);

    // Una ocurrencia posterior de uno de esos valores se descarta, venga de donde venga.
    const again = makeOccurrence({
      entityType: EntityType.Person,
      source: DetectionSource.NER,
      value: "1234",
      normalizedValue: "1234",
      bbox: wide(200),
    });
    found(again, EventChannel.Ner);
    expect(groups().some((g) => g.members.some((m) => m.occurrenceId === again.id))).toBe(false);
    // liftRemoval la vuelve a admitir.
    engine.liftRemoval("doc-1", "1234");
    const admitted = makeOccurrence({ ...again, id: "again-2", bbox: wide(230) });
    found(admitted, EventChannel.Ner);
    expect(groups().some((g) => g.members.some((m) => m.occurrenceId === "again-2"))).toBe(true);

    // Un tipo sin grupos se borra sin emitir eventos.
    engine.defineSessionType("doc-1", CBU_TYPE);
    emitSpy.mockClear();
    await engine.removeSessionType("doc-1", CBU_TYPE.id);
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it("removeSessionType resolves a pending held manual occurrence of the type as detected", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const detected = makeOccurrence({
      value: "12345678",
      normalizedValue: "12345678",
      bbox: wide(10),
    });
    found(detected);
    found(occ(CBU_TYPE.id, "12345678", 10, { source: DetectionSource.Manual }));
    const held = engine.getSnapshot("doc-1").conflicts.find((c) => c.heldManual === true);
    if (!held) throw new Error("se esperaba un conflicto retenido");
    const detectedBefore = groupOf(detected);
    const emitSpy = vi.spyOn(ctx.bus, "emit");

    await engine.removeSessionType("doc-1", CBU_TYPE.id);

    expect(
      emitSpy.mock.calls.some(
        ([, event, payload]) =>
          event === EngineEvents.CONFLICT_RESOLVED &&
          (payload as { conflictId: string }).conflictId === held.id,
      ),
    ).toBe(true);
    const resolved = engine.getSnapshot("doc-1").conflicts.find((c) => c.id === held.id);
    expect(resolved?.resolved).toBe(true);
    expect(resolved?.heldManual).toBeUndefined();
    expect(groupOf(detected)).toEqual(detectedBefore);

    // Elegir después la retenida ya no aplica: se rechaza y no crea un grupo del tipo borrado.
    await expect(
      engine.applyConflictResolve({
        documentId: "doc-1",
        conflictId: held.id,
        winner: "manual",
      }),
    ).rejects.toBeInstanceOf(GroupingInvalidPatchError);
    expect(groups().some((g) => g.type === CBU_TYPE.id)).toBe(false);
    expect(groups()).toHaveLength(1);
    expect(engine.getSessionTypes("doc-1")).toEqual([]);
  });

  it("removeSessionType drops type corrections and rules that target the type", async () => {
    engine.defineSessionType("doc-1", CBU_TYPE);
    const a = makeOccurrence({ value: "11111111", normalizedValue: "11111111", bbox: wide(10) });
    found(a);
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(a).id,
      patch: { type: CBU_TYPE.id },
    });
    const ownRule = makeRule("type", ReplacementMode.Mask, { entityType: CBU_TYPE.id });
    const otherRule = makeRule("type", ReplacementMode.Redact, { entityType: EntityType.DNI });
    await engine.applyRuleCreated({ documentId: "doc-1", rule: ownRule });
    await engine.applyRuleCreated({ documentId: "doc-1", rule: otherRule });
    expect(engine["sessions"].get("doc-1")?.typeCorrections.size).toBe(1);

    await engine.removeSessionType("doc-1", CBU_TYPE.id);

    expect(engine["sessions"].get("doc-1")?.typeCorrections.size).toBe(0);
    expect(engine.getSnapshot("doc-1").rules.map((r) => r.id)).toEqual([otherRule.id]);
  });

  // Caso 91.
  it("restoreCheckpoint restores session types exactly", async () => {
    // Un punto tomado antes de defineSessionType deja la sesión sin ese tipo.
    const beforeDefine = engine.createCheckpoint("doc-1");
    engine.defineSessionType("doc-1", CBU_TYPE);
    const a = occ(CBU_TYPE.id, "0001", 10);
    found(a);
    const withType = engine.createCheckpoint("doc-1");
    const original = groupOf(a);

    // Uno tomado antes de updateSessionType devuelve la definición y el valor anteriores.
    await engine.updateSessionType("doc-1", { id: CBU_TYPE.id, name: "Cuenta bancaria" });
    expect(groupOf(a).replacementValue).toBe("[CUENTA BANCARIA 01]");
    await engine.restoreCheckpoint("doc-1", withType);
    expect(engine.getSessionTypes("doc-1")).toEqual([CBU_TYPE]);
    expect(groupOf(a).replacementValue).toBe("[CBU 01]");

    // Uno tomado antes de removeSessionType devuelve el tipo y sus grupos.
    await engine.removeSessionType("doc-1", CBU_TYPE.id);
    expect(groups()).toHaveLength(0);
    expect(engine["sessions"].get("doc-1")?.removedValues.has("0001")).toBe(true);
    await engine.restoreCheckpoint("doc-1", withType);
    expect(engine.getSessionTypes("doc-1")).toEqual([CBU_TYPE]);
    const restored = groupOf(a);
    expect(restored.id).toBe(original.id);
    expect(restored.indexInType).toBe(original.indexInType);
    expect(restored.replacementValue).toBe(original.replacementValue);
    expect(engine["sessions"].get("doc-1")?.removedValues.has("0001")).toBe(false);

    // restoreCheckpoint no emite nada por las definiciones: solo la diferencia de grupos.
    const emitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.restoreCheckpoint("doc-1", beforeDefine);
    expect(engine.getSessionTypes("doc-1")).toEqual([]);
    const events = emitSpy.mock.calls.map(([, event]) => event);
    expect(events).toEqual([EngineEvents.ENTITY_GROUP_REMOVED]);
  });
});

describe("GroupingEngine — la capa invisible de un escaneo, unit (ADR-245 §4)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  const emitFound = (occurrence: Occurrence): void => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence,
    });
  };

  it("a hidden layer occurrence without an ocr twin is kept", async () => {
    // El OCR leyó mal el correo y la capa no: la ocurrencia de la capa se queda.
    emitFound(
      makeOccurrence({
        id: "ocr-dni",
        bbox: makeBBox(10, 100, 80, 12),
      }),
    );
    emitFound(
      makeOccurrence({
        id: "layer-mail",
        entityType: EntityType.Email,
        value: "ana@example.com",
        normalizedValue: "ana@example.com",
        bbox: makeBBox(10, 300, 120, 12),
        fromHiddenLayer: true,
      }),
    );

    await engine.finishSession("doc-1");

    const { groups } = engine.getSnapshot("doc-1");
    expect(groups).toHaveLength(2);
    const email = groups.find((g) => g.type === EntityType.Email);
    expect(email?.members.map((m) => m.value)).toEqual(["ana@example.com"]);
    expect(email?.canonicalValue).toBe("ana@example.com");
  });

  it("a name in a diagonal mark survives the names under its box (ADR-270)", async () => {
    // La caja de la marca es enorme y contiene enteros los renglones de la foto.
    emitFound(makeOccurrence({ id: "ocr", bbox: makeBBox(220, 400, 60, 12) }));
    emitFound(
      makeOccurrence({
        id: "mark",
        value: "99.999.999",
        normalizedValue: "99999999",
        bbox: makeBBox(200, 340, 150, 130),
        fromHiddenLayer: true,
      }),
    );

    await engine.finishSession("doc-1");

    const members = engine.getSnapshot("doc-1").groups.flatMap((g) => g.members);
    expect(members.map((m) => m.occurrenceId)).toContain("mark");
  });

  it("dropOccurrences takes the stored hidden layer ones of those pages (ADR-245)", async () => {
    emitFound(
      makeOccurrence({
        id: "layer-p0",
        pageIndex: 0,
        bbox: makeBBox(10, 100),
        fromHiddenLayer: true,
      }),
    );
    emitFound(
      makeOccurrence({
        id: "layer-p1",
        pageIndex: 1,
        normalizedValue: "99999999",
        value: "99.999.999",
        bbox: makeBBox(10, 100),
        fromHiddenLayer: true,
      }),
    );

    engine.dropOccurrences("doc-1", { pageIndices: [0] });
    await engine.finishSession("doc-1");

    const members = engine.getSnapshot("doc-1").groups.flatMap((g) => g.members);
    expect(members.map((m) => m.occurrenceId)).toEqual(["layer-p1"]);
  });

  it("a stored hidden layer occurrence travels in the restore points (ADR-245)", async () => {
    emitFound(makeOccurrence({ id: "layer", bbox: makeBBox(10, 100), fromHiddenLayer: true }));
    const checkpointId = engine.createCheckpoint("doc-1");
    engine.dropOccurrences("doc-1", { pageIndices: [0] });
    await engine.restoreCheckpoint("doc-1", checkpointId);

    await engine.finishSession("doc-1");

    expect(engine.getSnapshot("doc-1").groups.flatMap((g) => g.members)).toHaveLength(1);
  });

  it("a manual occurrence fused with an ocr one counts as absorbed by it (ADR-245, ADR-176)", async () => {
    emitFound(makeOccurrence({ id: "ocr", bbox: makeBBox(10, 100, 100, 12) }));
    engine.reopenSession("doc-1", { expectRegex: true, expectNer: false });
    emitFound(
      makeOccurrence({
        id: "manual-layer",
        source: DetectionSource.Manual,
        bbox: makeBBox(10, 100, 100, 12),
        normalizedValue: "34567899",
        fromHiddenLayer: true,
      }),
    );

    await engine.finishSession("doc-1");

    const outcome = engine.manualOutcome("doc-1", ["manual-layer"]);
    const groups = engine.getSnapshot("doc-1").groups;
    expect(groups).toHaveLength(1);
    expect(outcome.groupIds).toEqual([groups[0]?.id]);
    expect(outcome.heldConflictIds).toEqual([]);
  });
});

describe("GroupingEngine — Iniciales (ADR-251)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;
  let updates: EntityGroupUpdated[];
  let replacementChanges: GroupReplacementChanged[];

  function person(value: string, y: number, extra?: Partial<Occurrence>): Occurrence {
    return makeOccurrence({
      entityType: EntityType.Person,
      value,
      normalizedValue: value.toLowerCase(),
      bbox: makeBBox(10, y, 600, 12),
      ...extra,
    });
  }

  function found(occurrence: Occurrence): void {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence,
    });
  }

  function groupOf(occurrence: Occurrence): EntityGroup {
    const group = engine
      .getSnapshot("doc-1")
      .groups.find((g) => g.members.some((m) => m.occurrenceId === occurrence.id));
    if (!group) throw new Error(`sin grupo para ${occurrence.id}`);
    return group;
  }

  function setMode(group: EntityGroup, mode: ReplacementMode): Promise<EntityGroup> {
    return engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group.id,
      patch: { replacementMode: mode },
    });
  }

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
    updates = [];
    replacementChanges = [];
    ctx.bus.on(EventChannel.Grouping, EngineEvents.ENTITY_GROUP_UPDATED, (payload) => {
      updates.push(payload);
    });
    ctx.bus.on(EventChannel.Grouping, EngineEvents.GROUP_REPLACEMENT_CHANGED, (payload) => {
      replacementChanges.push(payload);
    });
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  // Caso 98.
  it('initials are built from canonicalValue: "Martina Ferreyra" gives "M.F."', async () => {
    expect(buildInitials("Martina Ferreyra")).toBe("M.F.");

    const martina = person("Martina Ferreyra", 10);
    found(martina);
    const updated = await setMode(groupOf(martina), ReplacementMode.Initials);

    expect(updated.replacementMode).toBe(ReplacementMode.Initials);
    expect(updated.replacementValue).toBe("M.F.");
    expect(updated.replacementPreviews.initials).toBe("M.F.");
    expect(replacementChanges.at(-1)).toMatchObject({
      mode: ReplacementMode.Initials,
      value: "M.F.",
    });
  });

  // Caso 99.
  it("initials skip de, del, la, las, los and y, keep accents and split on hyphens", () => {
    expect(buildInitials("María de los Ángeles Pérez")).toBe("M.Á.P.");
    expect(buildInitials("Ana Pérez-Gómez")).toBe("A.P.G.");
    expect(buildInitials("Del Valle")).toBe("V.");
    expect(buildInitials("MARTINA FERREYRA")).toBe("M.F.");
    expect(buildInitials("Juan Pablo Pérez Gómez")).toBe("J.P.P.G.");
    // Un valor que ya viene con iniciales.
    expect(buildInitials("J. Pérez")).toBe("J.P.");
    // Sin distinguir mayúsculas, y «y» también se saltea.
    expect(buildInitials("Pedro Y MARÍA DEL Pozo")).toBe("P.M.P.");
    // Si no queda ninguna palabra después de saltear, se usan todas.
    expect(buildInitials("de la")).toBe("D.L.");
    // La tilde sobrevive aunque el valor llegue descompuesto (NFC primero).
    expect(buildInitials("Ángeles Ruiz")).toBe("Á.R.");
    // Una palabra sin letras se descarta; el guion separa.
    expect(buildInitials("Ana 123 - Pérez")).toBe("A.P.");
    // La primera LETRA de la palabra, no su primer carácter.
    expect(buildInitials("(Marta) 'Ruiz'")).toBe("M.R.");
  });

  // Caso 101.
  it('persons with the same initials get " 1" and " 2" by indexInType, whatever their mode', async () => {
    const martina = person("Martina Ferreyra", 10);
    const lucas = person("Lucas Gómez", 40);
    const mariano = person("Mariano Fernández", 70);
    found(martina);
    found(lucas);
    found(mariano);

    // Sin choque no hay número.
    expect(groupOf(lucas).replacementPreviews.initials).toBe("L.G.");
    expect(groupOf(martina).replacementPreviews.initials).toBe("M.F. 1");
    expect(groupOf(mariano).replacementPreviews.initials).toBe("M.F. 2");
    expect(groupOf(martina).indexInType).toBe(1);
    expect(groupOf(mariano).indexInType).toBe(3);

    // El primero en `initials`, el otro en `placeholder`: el número no depende del modo del otro.
    const asInitials = await setMode(groupOf(martina), ReplacementMode.Initials);
    expect(asInitials.replacementValue).toBe("M.F. 1");
    expect(groupOf(mariano).replacementMode).toBe(ReplacementMode.Placeholder);
    expect(groupOf(mariano).replacementPreviews.initials).toBe("M.F. 2");

    // Pasar al segundo a `initials` no mueve el valor del primero.
    const second = await setMode(groupOf(mariano), ReplacementMode.Initials);
    expect(second.replacementValue).toBe("M.F. 2");
    expect(groupOf(martina).replacementValue).toBe("M.F. 1");

    // También cuentan los deshabilitados.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(martina).id,
      patch: { enabled: false },
    });
    expect(groupOf(mariano).replacementValue).toBe("M.F. 2");
  });

  // Caso 102.
  it("a new person with the same initials renumbers the other group and emits GROUP_REPLACEMENT_CHANGED", async () => {
    const martina = person("Martina Ferreyra", 10);
    found(martina);
    await setMode(groupOf(martina), ReplacementMode.Initials);
    expect(groupOf(martina).replacementValue).toBe("M.F.");
    updates.length = 0;
    replacementChanges.length = 0;

    // A mano: la ocurrencia entra con `source: Manual`, como la que agrega el usuario.
    const marcos = person("Marcos Funes", 40, { source: DetectionSource.Manual });
    found(marcos);

    expect(groupOf(martina).replacementValue).toBe("M.F. 1");
    expect(groupOf(marcos).replacementPreviews.initials).toBe("M.F. 2");
    expect(replacementChanges).toEqual([
      expect.objectContaining({
        groupId: groupOf(martina).id,
        mode: ReplacementMode.Initials,
        value: "M.F. 1",
      }),
    ]);
    const martinaUpdate = updates.find((u) => u.group.id === groupOf(martina).id);
    expect(martinaUpdate?.changes).toEqual(
      expect.arrayContaining(["replacementValue", "replacementPreviews"]),
    );
    expect(martinaUpdate?.group.replacementValue).toBe("M.F. 1");
  });

  it("a person in placeholder mode only gets updated previews when the initials start to collide", () => {
    const martina = person("Martina Ferreyra", 10);
    found(martina);
    updates.length = 0;
    replacementChanges.length = 0;

    found(person("Marcos Funes", 40));

    expect(groupOf(martina).replacementValue).toBe("[MUJER 01]");
    expect(replacementChanges).toEqual([]);
    const martinaUpdate = updates.find((u) => u.group.id === groupOf(martina).id);
    expect(martinaUpdate?.changes).toContain("replacementPreviews");
    expect(martinaUpdate?.changes).not.toContain("replacementValue");
    expect(martinaUpdate?.group.replacementPreviews.initials).toBe("M.F. 1");
  });

  it("a hand-written initials value is never touched by the collision number", async () => {
    const martina = person("Martina Ferreyra", 10);
    found(martina);
    await setMode(groupOf(martina), ReplacementMode.Initials);
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(martina).id,
      patch: { replacementValue: "la Sra. F." },
    });
    updates.length = 0;
    replacementChanges.length = 0;

    found(person("Marcos Funes", 40));

    const group = groupOf(martina);
    expect(group.replacementValue).toBe("la Sra. F.");
    expect(group.replacementValueUserSet).toBe(true);
    expect(replacementChanges).toEqual([]);
    // La vista previa sí sigue el choque: es lo que valdría al volver al modo.
    expect(group.replacementPreviews.initials).toBe("M.F. 1");
  });

  it("initials follow removal, canonicalValue edits and retyping", async () => {
    const martina = person("Martina Ferreyra", 10);
    const marcos = person("Marcos Funes", 40);
    const mariano = person("Mariano Fernández", 70);
    found(martina);
    found(marcos);
    found(mariano);
    for (const o of [martina, marcos, mariano]) await setMode(groupOf(o), ReplacementMode.Initials);
    expect([martina, marcos, mariano].map((o) => groupOf(o).replacementValue)).toEqual([
      "M.F. 1",
      "M.F. 2",
      "M.F. 3",
    ]);

    // Eliminar la del medio suelta su número.
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: groupOf(marcos).id });
    expect([groupOf(martina).replacementValue, groupOf(mariano).replacementValue]).toEqual([
      "M.F. 1",
      "M.F. 2",
    ]);

    // Editar el valor canónico de una a otras iniciales deja sola a la otra.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(mariano).id,
      patch: { canonicalValue: "Lucía Ríos" },
    });
    expect(groupOf(mariano).replacementValue).toBe("L.R.");
    expect(groupOf(martina).replacementValue).toBe("M.F.");

    // Reclasificar a otro tipo la saca del conjunto de personas: pasa a placeholder.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: groupOf(martina).id,
      patch: { type: EntityType.Organization },
    });
    expect(groupOf(martina).replacementMode).toBe(ReplacementMode.Placeholder);
    expect(groupOf(martina).replacementPreviews.initials).toBe("");
  });

  it("initials follow split and merge", async () => {
    const first = person("Lucía Ríos", 10);
    const second = person("Lucía Ríos", 50);
    found(first);
    found(second);
    const group = await setMode(groupOf(first), ReplacementMode.Initials);
    expect(group.members).toHaveLength(2);
    expect(group.replacementValue).toBe("L.R.");

    // Dividir: la mitad nueva es otra persona con las mismas iniciales.
    const { merged, created } = await engine.applyGroupSplit({
      documentId: "doc-1",
      groupId: group.id,
      occurrenceIds: [second.id],
    });
    expect(created.replacementMode).toBe(ReplacementMode.Initials);
    expect(merged.replacementPreviews.initials).toBe("L.R. 1");
    expect(created.replacementPreviews.initials).toBe("L.R. 2");
    expect(groupOf(first).replacementValue).toBe("L.R. 1");
    expect(groupOf(second).replacementValue).toBe("L.R. 2");

    // Fusionar las dos mitades: queda una sola, sin número.
    const survivor = await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: created.id,
      targetGroupId: merged.id,
    });
    expect(survivor.replacementValue).toBe("L.R.");
    expect(survivor.replacementPreviews.initials).toBe("L.R.");
  });

  it("finishSession renumbering reorders the collision numbers by document order", async () => {
    // Llegan fuera de orden documental: el índice provisional sigue la llegada.
    const late = person("Mariano Fernández", 300);
    const early = person("Martina Ferreyra", 20);
    found(late);
    found(early);
    for (const o of [late, early]) await setMode(groupOf(o), ReplacementMode.Initials);
    expect(groupOf(late).replacementValue).toBe("M.F. 1");
    expect(groupOf(early).replacementValue).toBe("M.F. 2");
    updates.length = 0;
    replacementChanges.length = 0;

    await engine.finishSession("doc-1");

    expect(groupOf(early).indexInType).toBe(1);
    expect(groupOf(early).replacementValue).toBe("M.F. 1");
    expect(groupOf(late).replacementValue).toBe("M.F. 2");
    expect(replacementChanges.map((c) => c.value).sort()).toEqual(["M.F. 1", "M.F. 2"]);
    // Cada emisión sale con los índices ya renumerados y vistas previas coherentes.
    expect(updates.length).toBeGreaterThan(0);
    for (const update of updates) {
      expect(update.group.replacementValue).toBe(update.group.replacementPreviews.initials);
    }
  });

  it("restoreCheckpoint brings the initials back", async () => {
    const martina = person("Martina Ferreyra", 10);
    found(martina);
    await setMode(groupOf(martina), ReplacementMode.Initials);
    const checkpoint = engine.createCheckpoint("doc-1");
    found(person("Marcos Funes", 40));
    expect(groupOf(martina).replacementValue).toBe("M.F. 1");

    await engine.restoreCheckpoint("doc-1", checkpoint);

    expect(groupOf(martina).replacementValue).toBe("M.F.");
    expect(groupOf(martina).replacementPreviews.initials).toBe("M.F.");
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(1);
  });

  it("previewEdit gives the initials a merge would leave, and does not mutate", async () => {
    const martina = person("Martina Ferreyra", 10);
    const marcos = person("Marcos Funes", 40);
    found(martina);
    found(marcos);
    await setMode(groupOf(martina), ReplacementMode.Initials);
    expect(groupOf(martina).replacementValue).toBe("M.F. 1");
    const before = engine.getSnapshot("doc-1");

    const preview = engine.previewEdit("doc-1", {
      kind: "merge",
      sourceGroupId: groupOf(marcos).id,
      targetGroupIds: [groupOf(martina).id],
    });

    expect(preview.groups).toHaveLength(1);
    expect(preview.groups[0]?.replacementMode).toBe(ReplacementMode.Initials);
    expect(preview.groups[0]?.replacementValue).toBe("M.F.");
    expect(engine.getSnapshot("doc-1")).toEqual(before);

    const merged = await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: groupOf(marcos).id,
      targetGroupId: groupOf(martina).id,
    });
    expect(merged.replacementValue).toBe(preview.groups[0]?.replacementValue);
  });

  it("a global initials rule leaves persons in initials and other types in placeholder", async () => {
    const martina = person("Martina Ferreyra", 10);
    const dni = makeOccurrence({ bbox: makeBBox(10, 40, 600, 12) });
    found(martina);
    found(dni);

    await engine.applyRuleCreated({
      documentId: "doc-1",
      rule: makeRule("global", ReplacementMode.Initials),
    });

    expect(groupOf(martina).replacementMode).toBe(ReplacementMode.Initials);
    expect(groupOf(martina).replacementValue).toBe("M.F.");
    expect(groupOf(dni).replacementMode).toBe(ReplacementMode.Placeholder);
    expect(groupOf(dni).replacementPreviews.initials).toBe("");
  });
});

// ADR-274 §3: la forma que se le pide a una duda para sugerirla, por tipo.
describe("forma de una sugerencia (ADR-274)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    await engine.dispose();
  });

  /** ¿Una duda con este valor, sola en el documento, termina sugerida? */
  async function seSugiere(
    entityType: EntityType,
    value: string,
    contextBefore?: string,
  ): Promise<boolean> {
    const documentId = `doc-${value}-${contextBefore ?? ""}`;
    engine.startSession(documentId);
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId,
      occurrence: makeOccurrence({
        entityType,
        value,
        normalizedValue: value.toLowerCase(),
        source: DetectionSource.NER,
        confidence: 0.6,
        ...(contextBefore !== undefined ? { context: { before: contextBefore, after: "" } } : {}),
      }),
    });
    await engine.finishSession(documentId);
    return engine.getSnapshot(documentId).groups.length === 1;
  }

  it("a surname-first doubt needs a comma or a name cue before it", async () => {
    await expect(seSugiere(EntityType.Person, "Gomez, Ana")).resolves.toBe(true);
    await expect(seSugiere(EntityType.Person, "Gomez Ana")).resolves.toBe(false);
    for (const antes of ["el Dr.", "la Sra. ", "Firmado:", "Apellido y nombre: ", "la actora"]) {
      await expect(seSugiere(EntityType.Person, "Gomez Ana", antes), antes).resolves.toBe(true);
    }
    // El rótulo tiene que terminar el texto de antes, y como palabra entera.
    for (const antes of ["Dr. Paz declara sobre", "el redactor", "cuadra"]) {
      await expect(seSugiere(EntityType.Person, "Gomez Ana", antes), antes).resolves.toBe(false);
    }
    // Sin un nombre del léxico después de la primera palabra, la coma no alcanza.
    await expect(seSugiere(EntityType.Person, "Gomez, Ledesma")).resolves.toBe(false);
  });

  it("a doubtful address needs a number or an address word", async () => {
    await expect(seSugiere(EntityType.Address, "Rosario")).resolves.toBe(false);
    for (const value of ["calle Belgrano", "Belgrano 123", "Av. Belgrano", "Barrio Norte"]) {
      await expect(seSugiere(EntityType.Address, value), value).resolves.toBe(true);
    }
  });

  it("a generic public body is not suggested unless it names a person", async () => {
    for (const value of [
      "Juzgado Civil N° 3",
      "Juzgado de Segunda Instancia",
      "Ministerio de Salud",
      "Excma. Cámara de Apelaciones",
      // Ninguna palabra de tres letras o más con mayúscula inicial.
      "ferretería del centro",
      "La SA",
    ]) {
      await expect(seSugiere(EntityType.Organization, value), value).resolves.toBe(false);
    }
    for (const value of [
      "Juzgado del Dr. Juan Paz",
      "Ferretería Paz",
      "Fiscalía de la Dra. Ledesma",
      "Municipalidad de San Juan",
    ]) {
      await expect(seSugiere(EntityType.Organization, value), value).resolves.toBe(true);
    }
  });
});
