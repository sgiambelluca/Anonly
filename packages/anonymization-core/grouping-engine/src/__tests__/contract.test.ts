import {
  DetectionSource,
  EngineDisposedError,
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EntityType,
  estimateTokenWidth,
  EventChannel,
  ReplacementMode,
  synthesize,
  type Conflict,
  type ConflictResolved,
  type EngineContext,
  type EntityGroupCreated,
  type EntityGroupRemoved,
  type EntityGroupUpdated,
  type GroupingFinished,
  type Occurrence,
  type UserEntityTypeDefinition,
} from "@anonly/shared";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { GroupingEngine } from "../grouping.engine.js";
import { MASK_FORMAT_BY_TYPE } from "../labels.js";

import {
  createEngineContext,
  makeBBox,
  makeOccurrence,
  makeRule,
} from "./fixtures/test-helpers.js";

describe("GroupingEngine — contract tests", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(() => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  it("init() stores context and marks engine as initialized", async () => {
    await engine.init(ctx);
    expect(engine.id).toBe(EngineId.Grouping);
    expect(engine["initialized"]).toBe(true);
    expect(engine["disposed"]).toBe(false);
  });

  it("init() multiple times is safe", async () => {
    await engine.init(ctx);
    await engine.init(ctx);
    expect(engine["initialized"]).toBe(true);
  });

  it("startSession() before init() throws EngineNotInitializedError", () => {
    expect(() => engine.startSession("doc-1")).toThrow(EngineNotInitializedError);
  });

  it("startSession() after dispose() throws EngineDisposedError", async () => {
    await engine.init(ctx);
    await engine.dispose();
    expect(() => engine.startSession("doc-1")).toThrow(EngineDisposedError);
  });

  it("reopenSession() before init() throws EngineNotInitializedError", () => {
    expect(() => engine.reopenSession("doc-1", { expectRegex: true, expectNer: true })).toThrow(
      EngineNotInitializedError,
    );
  });

  it("reopenSession() after dispose() throws EngineDisposedError", async () => {
    await engine.init(ctx);
    await engine.dispose();
    expect(() => engine.reopenSession("doc-1", { expectRegex: true, expectNer: true })).toThrow(
      EngineDisposedError,
    );
  });

  it("dropOccurrences() before init() throws EngineNotInitializedError", () => {
    expect(() => engine.dropOccurrences("doc-1", { source: DetectionSource.Regex })).toThrow(
      EngineNotInitializedError,
    );
  });

  it("dropOccurrences() after dispose() throws EngineDisposedError", async () => {
    await engine.init(ctx);
    await engine.dispose();
    expect(() => engine.dropOccurrences("doc-1", { source: DetectionSource.Regex })).toThrow(
      EngineDisposedError,
    );
  });

  it("emits ENTITY_GROUP_CREATED on first occurrence of a value", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");

    const occurrence = makeOccurrence();
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence,
    });

    const createdCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_CREATED,
    );
    expect(createdCalls).toHaveLength(1);
    const payload = createdCalls[0]?.[2] as EntityGroupCreated;
    expect(payload.documentId).toBe("doc-1");
    expect(payload.group.members).toHaveLength(1);
    expect(payload.group.indexInType).toBe(1);
  });

  it("emits ENTITY_GROUP_UPDATED on second occurrence of same value", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    const first = makeOccurrence({ value: "34.567.891", normalizedValue: "34567891" });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: first,
    });

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    const second = makeOccurrence({ value: "34.567.891", normalizedValue: "34567891" });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: second,
    });

    const updatedCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_UPDATED,
    );
    expect(updatedCalls).toHaveLength(1);
    const payload = updatedCalls[0]?.[2] as EntityGroupUpdated;
    expect(payload.group.members).toHaveLength(2);
    expect(payload.changes).toContain("members");

    const createdCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_CREATED,
    );
    expect(createdCalls).toHaveLength(0);
  });

  it("bounded fuzzy matching keeps the existing group update contract", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    for (const normalizedValue of ["maria fernandez", "maria fernandes"]) {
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
    expect(groups).toHaveLength(1);
    expect(groups[0]?.aliases).toEqual(["maria fernandez", "maria fernandes"]);
    const updates = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_UPDATED,
    );
    expect(updates).toHaveLength(1);
    const payload = updates[0]?.[2] as EntityGroupUpdated;
    expect(payload.group.members).toHaveLength(2);
    expect(payload.changes).toContain("members");
  });

  it("emits GROUPING_FINISHED after REGEX_FINISHED + NER_FINISHED", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");

    ctx.bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 0,
      durationMs: 1,
    });
    expect(
      busEmitSpy.mock.calls.some(([, event]) => event === EngineEvents.GROUPING_FINISHED),
    ).toBe(false);

    ctx.bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 0,
      durationMs: 1,
    });
    const finishedCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.GROUPING_FINISHED,
    );
    expect(finishedCalls).toHaveLength(1);
    const payload = finishedCalls[0]?.[2] as GroupingFinished;
    expect(payload.documentId).toBe("doc-1");
  });

  it("indexInType unique per (document, type)", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    for (const value of ["11111111", "22222222", "33333333"]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value, normalizedValue: value, entityType: EntityType.DNI }),
      });
    }

    const snapshot = engine.getSnapshot("doc-1");
    const indices = snapshot.groups.map((g) => g.indexInType).sort((a, b) => a - b);
    expect(indices).toEqual([1, 2, 3]);
    expect(new Set(indices).size).toBe(3);
  });

  it("closeSession clears state", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence(),
    });
    expect(engine.getSnapshot("doc-1").groups).toHaveLength(1);

    ctx.bus.emit(EventChannel.UI, EngineEvents.DOCUMENT_CLOSED, { documentId: "doc-1" });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1")).toEqual({
      documentId: "doc-1",
      groups: [],
      conflicts: [],
      rules: [],
    });
  });

  // Grouping es el primer motor que también CONSUME requests de UI vía el
  // bus (no solo las expone como métodos públicos) — se ejercita la ruta
  // completa (`ctx.bus.emit` → handler registrado en `init()` → apply*).
  it("GROUP_UPDATE_REQUESTED via the bus applies the patch", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;

    ctx.bus.emit(EventChannel.UI, EngineEvents.GROUP_UPDATE_REQUESTED, {
      documentId: "doc-1",
      groupId: group!.id,
      patch: { enabled: false },
    });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1").groups[0]?.enabled).toBe(false);
  });

  it("GROUP_MERGE_REQUESTED via the bus merges groups", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    for (const value of ["11111111", "22222222"]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value, normalizedValue: value }),
      });
    }
    const [g1, g2] = engine.getSnapshot("doc-1").groups;

    ctx.bus.emit(EventChannel.UI, EngineEvents.GROUP_MERGE_REQUESTED, {
      documentId: "doc-1",
      sourceGroupId: g2!.id,
      targetGroupId: g1!.id,
    });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1").groups).toHaveLength(1);
  });

  it("GROUP_SPLIT_REQUESTED via the bus splits a group", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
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

    ctx.bus.emit(EventChannel.UI, EngineEvents.GROUP_SPLIT_REQUESTED, {
      documentId: "doc-1",
      groupId: group!.id,
      occurrenceIds: [occB.id],
    });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1").groups).toHaveLength(2);
  });

  it("RULE_CREATED via the bus applies the rule to matching groups", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });

    ctx.bus.emit(EventChannel.UI, EngineEvents.RULE_CREATED, {
      documentId: "doc-1",
      rule: makeRule("global", ReplacementMode.Redact),
    });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1").groups[0]?.replacementMode).toBe(ReplacementMode.Redact);
  });

  it("RULE_UPDATED changes an existing rule's mode and recomputes groups", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const rule = makeRule("global", ReplacementMode.Redact);
    await engine.applyRuleCreated({ documentId: "doc-1", rule });
    expect(engine.getSnapshot("doc-1").groups[0]?.replacementMode).toBe(ReplacementMode.Redact);

    ctx.bus.emit(EventChannel.UI, EngineEvents.RULE_UPDATED, {
      documentId: "doc-1",
      ruleId: rule.id,
      patch: { mode: ReplacementMode.Mask },
    });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1").groups[0]?.replacementMode).toBe(ReplacementMode.Mask);
    expect(engine.getSnapshot("doc-1").rules[0]?.mode).toBe(ReplacementMode.Mask);
  });

  it("RULE_UPDATED with unknown ruleId is a no-op", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    await engine.applyRuleUpdated({
      documentId: "doc-1",
      ruleId: "does-not-exist",
      patch: { mode: ReplacementMode.Mask },
    });
    expect(ctx.logger.warn).toHaveBeenCalled();
  });

  it("RULE_DELETED removes a rule and recomputes groups back to default", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const rule = makeRule("global", ReplacementMode.Redact);
    await engine.applyRuleCreated({ documentId: "doc-1", rule });
    expect(engine.getSnapshot("doc-1").groups[0]?.replacementMode).toBe(ReplacementMode.Redact);

    ctx.bus.emit(EventChannel.UI, EngineEvents.RULE_DELETED, {
      documentId: "doc-1",
      ruleId: rule.id,
    });
    await Promise.resolve();

    expect(engine.getSnapshot("doc-1").rules).toHaveLength(0);
  });

  it("RULE_DELETED with unknown ruleId is a no-op", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    await engine.applyRuleDeleted({ documentId: "doc-1", ruleId: "does-not-exist" });
    expect(ctx.logger.warn).toHaveBeenCalled();
  });

  it("CONFLICT_RESOLVE_REQUESTED via the bus resolves a conflict and updates the group", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    const existing = makeOccurrence({
      entityType: EntityType.CreditCard,
      source: DetectionSource.Regex,
      confidence: 0.9,
      bbox: makeBBox(0, 0, 100, 20),
      value: "4111111111111111",
      normalizedValue: "4111111111111111",
    });
    const overlapping = makeOccurrence({
      entityType: EntityType.IBAN,
      source: DetectionSource.Regex,
      confidence: 0.5,
      bbox: makeBBox(0, 0, 100, 20),
      value: "ES1234",
      normalizedValue: "es1234",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: existing,
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: overlapping,
    });
    const [conflict] = engine.getSnapshot("doc-1").conflicts;

    // ADR-083 §1: el usuario elige el TIPO, no el modo de reemplazo.
    ctx.bus.emit(EventChannel.UI, EngineEvents.CONFLICT_RESOLVE_REQUESTED, {
      documentId: "doc-1",
      conflictId: conflict!.id,
      entityType: EntityType.IBAN,
    });
    await Promise.resolve();

    const resolved = engine
      .getSnapshot("doc-1")
      .conflicts.find((c) => c.id === conflict!.id) as Conflict;
    expect(resolved.resolved).toBe(true);
    expect(resolved.resolvedType).toBe(EntityType.IBAN);
    // Y la elección reclasifica el grupo por la vía de ADR-082 §2.
    expect(engine.getSnapshot("doc-1").groups[0]?.type).toBe(EntityType.IBAN);
  });

  // ADR-028: indexInType es provisional (orden de llegada) durante la sesión
  // y se renumera canónicamente en finishSession por posición documental —
  // el mismo conjunto de Occurrence debe terminar con los mismos índices sin
  // importar en qué orden llegaron los ENTITY_FOUND.
  it("final indexInType deterministic regardless of event arrival order", async () => {
    const occFirst = makeOccurrence({
      value: "22222222",
      normalizedValue: "22222222",
      pageIndex: 0,
      bbox: makeBBox(10, 50, 60, 12),
    });
    const occMiddle = makeOccurrence({
      value: "33333333",
      normalizedValue: "33333333",
      pageIndex: 1,
      bbox: makeBBox(10, 50, 60, 12),
    });
    const occLast = makeOccurrence({
      value: "11111111",
      normalizedValue: "11111111",
      pageIndex: 2,
      bbox: makeBBox(10, 50, 60, 12),
    });

    async function run(order: readonly [typeof occFirst, typeof occFirst, typeof occFirst]) {
      const runEngine = new GroupingEngine();
      const runCtx = createEngineContext();
      await runEngine.init(runCtx);
      runEngine.startSession("doc-1");
      for (const occurrence of order) {
        runCtx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
          documentId: "doc-1",
          occurrence,
        });
      }
      runCtx.bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
        documentId: "doc-1",
        occurrenceCount: order.length,
        durationMs: 1,
      });
      runCtx.bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
        documentId: "doc-1",
        occurrenceCount: 0,
        durationMs: 1,
      });
      const byValue = new Map(
        runEngine.getSnapshot("doc-1").groups.map((g) => [g.canonicalValue, g.indexInType]),
      );
      await runEngine.dispose();
      return byValue;
    }

    const arrivalOrderA = await run([occLast, occFirst, occMiddle]);
    const arrivalOrderB = await run([occMiddle, occLast, occFirst]);

    const expected = new Map([
      ["22222222", 1],
      ["33333333", 2],
      ["11111111", 3],
    ]);
    expect(arrivalOrderA).toEqual(expected);
    expect(arrivalOrderB).toEqual(expected);
  });

  // ADR-038 §2: reabrir una sesión NO descarta grupos/reglas/conflictos ni
  // las ediciones del usuario; una ocurrencia nueva que matchea por valor
  // hereda el grupo editado sin tocar su edición (mismo mecanismo del caso
  // 17, ahora atravesando un reopenSession).
  it("reopenSession preserves existing groups/rules/edits", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { enabled: false },
    });
    const rule = makeRule("global", ReplacementMode.Redact);
    await engine.applyRuleCreated({ documentId: "doc-1", rule });

    ctx.bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 1,
      durationMs: 1,
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 0,
      durationMs: 1,
    });

    const beforeReopen = engine.getSnapshot("doc-1");
    expect(beforeReopen.groups[0]?.enabled).toBe(false);
    expect(beforeReopen.rules).toHaveLength(1);

    engine.reopenSession("doc-1", { expectRegex: false, expectNer: true });

    // Reabrir por sí solo no dispara eventos ni cambia el estado observable.
    const afterReopen = engine.getSnapshot("doc-1");
    expect(afterReopen.groups).toEqual(beforeReopen.groups);
    expect(afterReopen.rules).toEqual(beforeReopen.rules);
    expect(afterReopen.conflicts).toEqual(beforeReopen.conflicts);

    // Segunda pasada: una ocurrencia NER nueva del mismo valor se agrega al
    // grupo existente sin reactivarlo (caso 17, ADR-038 §4: "un grupo
    // deshabilitado no se re-habilita porque lleguen members nuevos").
    ctx.bus.emit(EventChannel.Ner, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        source: DetectionSource.NER,
        confidence: 0.9,
        value: "11111111",
        normalizedValue: "11111111",
      }),
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 1,
      durationMs: 1,
    });

    const final = engine.getSnapshot("doc-1").groups[0];
    expect(final?.enabled).toBe(false);
    expect(final?.replacementMode).toBe(ReplacementMode.Redact);
    expect(final?.members).toHaveLength(2);
    expect(engine.getSnapshot("doc-1").rules).toHaveLength(1);
  });

  // Caso 26 (§13, ADR-038 §2): tras un reopenSession, finishSession vuelve a
  // correr — incluida la renumeración canónica — sobre la UNIÓN de
  // ocurrencias vigentes (las de la primera pasada + las de la segunda).
  it("finishSession re-run after reopenSession renumbers over union of occurrences", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    const occA = makeOccurrence({
      value: "11111111",
      normalizedValue: "11111111",
      pageIndex: 0,
      bbox: makeBBox(10, 50, 60, 12),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: occA,
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 1,
      durationMs: 1,
    });
    ctx.bus.emit(EventChannel.Ner, EngineEvents.NER_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 0,
      durationMs: 1,
    });
    expect(engine.getSnapshot("doc-1").groups[0]?.indexInType).toBe(1);

    // Segunda pasada de Regex (ej. tras reactivar OCR con nuevo idioma):
    // trae una ocurrencia que aparece ANTES en el documento (bbox.y menor).
    engine.reopenSession("doc-1", { expectRegex: true, expectNer: false });
    const occB = makeOccurrence({
      value: "22222222",
      normalizedValue: "22222222",
      pageIndex: 0,
      bbox: makeBBox(10, 10, 60, 12),
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: occB,
    });

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.REGEX_FINISHED, {
      documentId: "doc-1",
      occurrenceCount: 2,
      durationMs: 1,
    });

    const finishedCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.GROUPING_FINISHED,
    );
    expect(finishedCalls).toHaveLength(1);

    const groups = engine.getSnapshot("doc-1").groups;
    const gA = groups.find((g) => g.canonicalValue === "11111111");
    const gB = groups.find((g) => g.canonicalValue === "22222222");
    // occB (bbox.y=10) precede documentalmente a occA (bbox.y=50): la
    // renumeración de la SEGUNDA pasada debe reflejar la unión completa.
    expect(gB?.indexInType).toBe(1);
    expect(gA?.indexInType).toBe(2);
  });

  // ADR-057 §1-§2: la tabla canónica de la escalera de abreviaturas —
  // reproducida acá desde Grouping_Engine.md §"Escalera de abreviaturas",
  // NO desde la implementación, porque este es un test de contrato contra el
  // documento, no un espejo del código. Verifica, para los 13 EntityType,
  // que los tres niveles respetan el formato `[<LABEL> <NN>]` (0/1) /
  // `[<CORTO>-<NN>]` (2) y que `<NN>` conserva el padding a 2 dígitos.
  it("all three abbreviation levels respect their format for the 13 entity types", async () => {
    await engine.init(ctx);

    const LADDER_TABLE: ReadonlyArray<readonly [EntityType, string, string, string]> = [
      [EntityType.Person, "PERSONA", "PERS", "PRS"],
      [EntityType.Organization, "ORGANIZACION", "ORGA", "ORG"],
      [EntityType.Address, "DIRECCION", "DIRE", "DIR"],
      [EntityType.DNI, "DNI", "DNI", "DNI"],
      [EntityType.CUIT, "CUIT", "CUIT", "CUIT"],
      [EntityType.Phone, "TELEFONO", "TELE", "TEL"],
      [EntityType.Email, "EMAIL", "MAIL", "EML"],
      [EntityType.IBAN, "IBAN", "IBAN", "IBAN"],
      [EntityType.CreditCard, "TARJETA", "TARJ", "TRJ"],
      [EntityType.Date, "FECHA", "FECH", "FEC"],
      [EntityType.License, "MATRICULA", "MATR", "MAT"],
      [EntityType.Plate, "PATENTE", "PATE", "PAT"],
      [EntityType.Custom, "CUSTOM", "CUST", "CST"],
    ];

    const HEIGHT = 20;
    const WIDE_WIDTH = 100_000; // entra el token más largo de cualquier tipo.
    const TINY_WIDTH = 0.01; // no entra ni el token más corto.

    let docSeq = 0;
    function replacementValueFor(type: EntityType, width: number): string | undefined {
      docSeq += 1;
      const documentId = `ladder-doc-${docSeq}`;
      engine.startSession(documentId);
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId,
        occurrence: makeOccurrence({
          entityType: type,
          value: `v-${docSeq}`,
          normalizedValue: `v-${docSeq}`,
          bbox: makeBBox(0, 0, width, HEIGHT),
        }),
      });
      return engine.getSnapshot(documentId).groups[0]?.replacementValue;
    }

    for (const [type, label0, label1, label2] of LADDER_TABLE) {
      // Nivel 0: bbox holgado, entra el token más largo -> `<NN>` = "01".
      expect(replacementValueFor(type, WIDE_WIDTH)).toBe(`[${label0} 01]`);

      // Nivel 2: bbox tan angosto que ni el nivel 2 entra -> fallback nivel 2
      // (separador colapsado a guion, ADR-057 §1/§4).
      expect(replacementValueFor(type, TINY_WIDTH)).toBe(`[${label2}-01]`);

      // Nivel 1: bbox intermedio, solo tiene sentido para tipos NO
      // degenerados (DNI/CUIT/IBAN ya quedan cubiertos arriba: nivel 0 ==
      // nivel 1, ADR-057 §2).
      if (label0 !== label1) {
        const midWidth = estimateTokenWidth(label1.length + 5, HEIGHT) + 1;
        expect(replacementValueFor(type, midWidth)).toBe(`[${label1} 01]`);
      }
    }
  });

  // ADR-012, re-asertado por ADR-057 §4: `EntityGroup.replacementValue` es un
  // único campo por grupo (no hay forma estructural de que dos members
  // "vean" valores distintos), y ese único valor refleja el PEOR CASO de
  // TODOS los members — no el del primero, ni el de la mayoría.
  //
  // "Andrea"/"Andrea Diaz" (ambos `A`/ambiguo en el registro, ADR-069 §1):
  // este test prueba la escalera de abreviaturas, no la inferencia de
  // género — un nombre determinado desviaría la aserción hacia MUJER/HOMBRE.
  it("all members of a group share the same replacementValue", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    // Dos apariciones DISTINTAS (bbox.y difiere) del mismo valor: bbox
    // idéntico colisionaría con el dedup por identidad de ADR-038 §3.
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
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: EntityType.Person,
        value: "Andrea Diaz",
        normalizedValue: "andrea diaz",
        // ADR-117: en su propio renglon, no encima de "Andrea Perez". Lo que
        // este test mide son los ANCHOS (150 contra 90).
        bbox: makeBBox(0, 80, 90, 20),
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

    // Un único `replacementValue` para los 3 members combinados, y refleja
    // el peor caso (90 de ancho) — no el de los dos members holgados.
    expect(merged.members).toHaveLength(3);
    expect(merged.replacementValue).toBe("[PERS 01]");
  });

  // ADR-078 §1 — INVIERTE el test de ADR-076 §1, que afirmaba que este flag
  // nunca salía. El criterio real de ADR-069 §5 no era "los flags *UserSet no
  // salen" sino "sale el valor, no la procedencia", y acá el valor NO delata
  // su procedencia: `[P1]` a mano y `[P1]` calculado son idénticos. Ver el
  // test siguiente para el flag que sí se queda adentro.
  it("replacementValueUserSet is exposed in snapshots and event payloads", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    expect(group?.replacementValueUserSet).toBe(false);

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    const updated = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementValue: "[P1]" },
    });
    expect(updated.replacementValueUserSet).toBe(true);
    expect(engine.getSnapshot("doc-1").groups[0]?.replacementValueUserSet).toBe(true);

    // Y viaja en el evento, sin campo nuevo en el payload: `ENTITY_GROUP_UPDATED`
    // ya transporta el grupo entero (ADR-078 §5).
    // Mismo recorrido que el test de `personGenderUserSet` de abajo: se
    // itera el union de payloads y se filtra por forma, sin type predicate
    // (el union de `EventPayloadMap` no es asignable a una forma puntual).
    let payloadsWithGroup = 0;
    for (const [, , payload] of busEmitSpy.mock.calls) {
      if (payload !== null && typeof payload === "object" && "group" in payload) {
        payloadsWithGroup += 1;
        expect(payload.group).toHaveProperty("replacementValueUserSet", true);
      }
    }
    expect(payloadsWithGroup).toBeGreaterThan(0);
  });

  // ADR-069 §5, ratificado por ADR-078 §2: este flag SÍ se queda adentro,
  // porque su valor asociado delata la procedencia por sí mismo (quien eligió
  // "femenino" lee `[MUJER 01]`).
  it("personGenderUserSet never appears in snapshots or event payloads", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    expect(group).not.toHaveProperty("personGenderUserSet");

    const updated = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementValue: "[P1]" },
    });
    expect(updated).not.toHaveProperty("personGenderUserSet");
    expect(engine.getSnapshot("doc-1").groups[0]).not.toHaveProperty("personGenderUserSet");

    for (const [, , payload] of busEmitSpy.mock.calls) {
      if (payload !== null && typeof payload === "object" && "group" in payload) {
        expect(payload.group).not.toHaveProperty("personGenderUserSet");
      }
    }
  });

  // ADR-078 §3: "restaurar valor calculado" no necesita API nueva — re-aplicar
  // el MISMO modo recalcula y apaga el flag. Es lo que despacha el
  // `GroupContextMenu`.
  it("re-applying the same replacementMode clears replacementValueUserSet and restores the computed value", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    const computed = group!.replacementValue;

    const edited = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementValue: "[P1]" },
    });
    expect(edited.replacementValue).toBe("[P1]");
    expect(edited.replacementValueUserSet).toBe(true);

    const restored = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: group!.id,
      patch: { replacementMode: edited.replacementMode },
    });
    expect(restored.replacementValueUserSet).toBe(false);
    expect(restored.replacementValue).toBe(computed);
  });

  // Caso 46 (§13, ADR-170 §1) — invariante.
  it("every emitted group carries replacementPreviews consistent with replacementValue", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });

    const createdCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_CREATED,
    );
    expect(createdCalls).toHaveLength(1);
    const { group } = createdCalls[0]?.[2] as EntityGroupCreated;
    // replacementValueUserSet===false y modo vigente placeholder: la
    // invariante de `03_Data_Model.md` §9 exige que coincidan exactamente.
    expect(group.replacementValueUserSet).toBe(false);
    expect(group.replacementMode).toBe(ReplacementMode.Placeholder);
    expect(group.replacementPreviews.placeholder).toBe(group.replacementValue);
  });

  // Caso 47 (§13, ADR-170 §2).
  it("previewEdit does not mutate the session nor emit", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({ value: "11111111", normalizedValue: "11111111" }),
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    const before = engine.getSnapshot("doc-1");

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    const preview = engine.previewEdit("doc-1", {
      kind: "type",
      groupId: group!.id,
      type: EntityType.CUIT,
    });
    expect(preview.groups).toHaveLength(1);
    expect(preview.groups[0]?.type).toBe(EntityType.CUIT);

    expect(busEmitSpy).not.toHaveBeenCalled();
    const after = engine.getSnapshot("doc-1");
    expect(after).toEqual(before);
  });

  // Caso 48 (§13, ADR-171 §2).
  it("applyGroupRemove removes the group, resolves its conflicts and emits ENTITY_GROUP_REMOVED", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    const existing = makeOccurrence({
      entityType: EntityType.CreditCard,
      source: DetectionSource.Regex,
      confidence: 0.9,
      bbox: makeBBox(0, 0, 100, 20),
      value: "4111111111111111",
      normalizedValue: "4111111111111111",
    });
    const incoming = makeOccurrence({
      entityType: EntityType.IBAN,
      source: DetectionSource.Regex,
      confidence: 0.5,
      bbox: makeBBox(0, 0, 100, 20),
      value: "ES1234",
      normalizedValue: "es1234",
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: existing,
    });
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: incoming,
    });
    const [group] = engine.getSnapshot("doc-1").groups;
    const { conflicts } = engine.getSnapshot("doc-1");
    expect(conflicts).toHaveLength(1);

    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: group!.id });

    const removedCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.ENTITY_GROUP_REMOVED,
    );
    expect(removedCalls).toHaveLength(1);
    expect((removedCalls[0]?.[2] as EntityGroupRemoved).groupId).toBe(group!.id);

    const resolvedCalls = busEmitSpy.mock.calls.filter(
      ([channel, event]) =>
        channel === EventChannel.Grouping && event === EngineEvents.CONFLICT_RESOLVED,
    );
    expect(resolvedCalls).toHaveLength(1);
    expect((resolvedCalls[0]?.[2] as ConflictResolved).conflictId).toBe(conflicts[0]?.id);

    const after = engine.getSnapshot("doc-1");
    expect(after.groups.find((g) => g.id === group!.id)).toBeUndefined();
    expect(after.conflicts[0]?.resolved).toBe(true);
  });

  // Caso 51 (§13, ADR-172 §1) — el test de que deshacer no miente: una
  // secuencia por cada edición que §3.3b declaraba sin inversa (fusión,
  // división, reclasificación, eliminación).
  it("restoreCheckpoint returns the exact session, including internal state", async () => {
    await engine.init(ctx);
    engine.startSession("doc-1");

    for (const value of ["11111111", "22222222", "33333333"]) {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({ value, normalizedValue: value }),
      });
    }
    const [g1, g2, g3] = engine.getSnapshot("doc-1").groups;

    const checkpointId = engine.createCheckpoint("doc-1");
    // El checkpoint guardado es la referencia contra la que se compara
    // después de restaurar — no la sesión viva, que las ediciones de abajo
    // mutan en el lugar.
    const savedInternal = engine["checkpoints"].get("doc-1")?.get(checkpointId);
    expect(savedInternal).toBeDefined();

    // Fusión.
    const merged = await engine.applyGroupMerge({
      documentId: "doc-1",
      sourceGroupId: g1!.id,
      targetGroupId: g2!.id,
    });
    // División.
    const { created } = await engine.applyGroupSplit({
      documentId: "doc-1",
      groupId: merged.id,
      occurrenceIds: [merged.members[0]!.occurrenceId],
    });
    // Reclasificación.
    await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: created.id,
      patch: { type: EntityType.CUIT },
    });
    // Eliminación.
    await engine.applyGroupRemove({ documentId: "doc-1", groupId: g3!.id });

    // Confirma que de verdad cambió algo antes de restaurar.
    expect(engine.getSnapshot("doc-1").groups).not.toEqual([g1, g2, g3]);

    await engine.restoreCheckpoint("doc-1", checkpointId);

    const restoredInternal = engine["sessions"].get("doc-1");
    expect(restoredInternal?.groups).toEqual(savedInternal?.groups);
    expect(restoredInternal?.nextIndexByType).toEqual(savedInternal?.nextIndexByType);
    expect(restoredInternal?.recordedOccurrences).toEqual(savedInternal?.recordedOccurrences);
    expect(restoredInternal?.typeCorrections).toEqual(savedInternal?.typeCorrections);
    expect(restoredInternal?.removedValues).toEqual(savedInternal?.removedValues);

    // Vía pública: mismos id, indexInType y replacementValue.
    const restored = engine.getSnapshot("doc-1").groups;
    expect(new Set(restored.map((g) => g.id))).toEqual(new Set([g1!.id, g2!.id, g3!.id]));
    for (const original of [g1, g2, g3]) {
      const match = restored.find((g) => g.id === original!.id);
      expect(match?.indexInType).toBe(original!.indexInType);
      expect(match?.replacementValue).toBe(original!.replacementValue);
    }
  });
});

describe("GroupingEngine — contract tests (tipos propios y país)", () => {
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

  // Caso 87 (ADR-221 §3).
  it("AR labels and synthetic values are unchanged with country AR", () => {
    expect(ctx.config.detection.country).toBe("AR");
    const expectedLadders: ReadonlyArray<readonly [EntityType, ReadonlyArray<string>]> = [
      [EntityType.Person, ["[PERSONA 01]", "[PERS 01]", "[PRS-01]"]],
      [EntityType.Organization, ["[ORGANIZACION 01]", "[ORGA 01]", "[ORG-01]"]],
      [EntityType.Address, ["[DIRECCION 01]", "[DIRE 01]", "[DIR-01]"]],
      [EntityType.DNI, ["[DNI 01]", "[DNI-01]"]],
      [EntityType.CUIT, ["[CUIT 01]", "[CUIT-01]"]],
      [EntityType.Phone, ["[TELEFONO 01]", "[TELE 01]", "[TEL-01]"]],
      [EntityType.Email, ["[EMAIL 01]", "[MAIL 01]", "[EML-01]"]],
      [EntityType.IBAN, ["[IBAN 01]", "[IBAN-01]"]],
      [EntityType.CreditCard, ["[TARJETA 01]", "[TARJ 01]", "[TRJ-01]"]],
      [EntityType.Date, ["[FECHA 01]", "[FECH 01]", "[FEC-01]"]],
      [EntityType.License, ["[MATRICULA 01]", "[MATR 01]", "[MAT-01]"]],
      [EntityType.Plate, ["[PATENTE 01]", "[PATE 01]", "[PAT-01]"]],
      [EntityType.Custom, ["[CUSTOM 01]", "[CUST 01]", "[CST-01]"]],
    ];
    const seed = engine["sessions"].get("doc-1")?.seed ?? "";
    expectedLadders.forEach(([type, ladder], i) => {
      const occurrence = makeOccurrence({
        entityType: type,
        value: `valor ${String(i)}`,
        normalizedValue: `valor ${String(i)}`,
        bbox: makeBBox(10, 20 * i, 600, 12),
      });
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence,
      });
      const group = engine
        .getSnapshot("doc-1")
        .groups.find((g) => g.members.some((m) => m.occurrenceId === occurrence.id));
      expect(group?.replacementPreviews.placeholderLadder).toEqual(ladder);
      // `synthesize` recibe `country: "AR"` y da el mismo valor que antes del campo.
      expect(group?.replacementPreviews.synthetic).toBe(
        synthesize({ type, groupId: group?.id ?? "", seed, indexInType: 1, country: "AR" }),
      );
      expect(group?.replacementPreviews.mask).toBe(MASK_FORMAT_BY_TYPE[type]);
    });
  });

  // Casos 89 y 90.
  it("updateSessionType and removeSessionType emit only existing grouping events", async () => {
    const type: UserEntityTypeDefinition = {
      id: "user:00000000-0000-4000-8000-0000000000e1",
      name: "Número de afiliado",
    };
    const emitSpy = vi.spyOn(ctx.bus, "emit");
    engine.defineSessionType("doc-1", type);
    // `defineSessionType` no emite.
    expect(emitSpy).not.toHaveBeenCalled();

    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
      documentId: "doc-1",
      occurrence: makeOccurrence({
        entityType: type.id,
        value: "af-1",
        normalizedValue: "af-1",
        bbox: makeBBox(10, 10, 600, 12),
      }),
    });
    emitSpy.mockClear();

    await engine.updateSessionType("doc-1", { id: type.id, name: "Afiliado" });
    await engine.removeSessionType("doc-1", type.id);

    const known = new Set<string>(Object.values(EngineEvents));
    const emitted = emitSpy.mock.calls.map(([, event]) => event);
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.every((event) => known.has(event))).toBe(true);
    expect(new Set(emitted)).toEqual(
      new Set([
        EngineEvents.ENTITY_GROUP_UPDATED,
        EngineEvents.GROUP_REPLACEMENT_CHANGED,
        EngineEvents.ENTITY_GROUP_REMOVED,
      ]),
    );
  });
});

/*
 * ADR-245 §4 (Grouping_Engine.md §6, «Fusión de las dos fuentes», casos 92-97).
 * Las cajas de la capa y del OCR se arman a mano: una ocurrencia de la capa
 * espera a finishSession y ahí se funde con la del OCR que la pisa.
 */
describe("GroupingEngine — la capa invisible de un escaneo (ADR-245 §4)", () => {
  let engine: GroupingEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new GroupingEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  const emitFound = (documentId: string, occurrence: Occurrence): void => {
    ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, { documentId, occurrence });
  };

  it("the ocr occurrence wins over the hidden layer one in either order", async () => {
    for (const layerFirst of [true, false]) {
      const documentId = `doc-order-${layerFirst ? "layer" : "ocr"}`;
      engine.startSession(documentId);
      // Las cajas se pisan al 80 %; la capa leyó mal el último dígito (caso 93).
      const ocr = makeOccurrence({
        id: "ocr",
        value: "20.123.456",
        normalizedValue: "20123456",
        bbox: makeBBox(10, 100, 100, 12),
      });
      const layer = makeOccurrence({
        id: "layer",
        value: "20.123.458",
        normalizedValue: "20123458",
        bbox: makeBBox(30, 100, 100, 12),
        fromHiddenLayer: true,
      });
      for (const occurrence of layerFirst ? [layer, ocr] : [ocr, layer]) {
        emitFound(documentId, occurrence);
      }
      // La de la capa no se procesa al llegar.
      expect(
        engine
          .getSnapshot(documentId)
          .groups.flatMap((g) => g.members)
          .some((m) => m.occurrenceId === "layer"),
      ).toBe(false);

      await engine.finishSession(documentId);

      const { groups } = engine.getSnapshot(documentId);
      expect(groups).toHaveLength(1);
      expect(groups[0]?.members).toHaveLength(1);
      expect(groups[0]?.members[0]?.occurrenceId).toBe("ocr");
      expect(groups[0]?.members[0]?.value).toBe("20.123.456");
      expect(groups[0]?.canonicalValue).toBe("20.123.456");
      // fromHiddenLayer no se copia a OccurrenceRef.
      expect(groups[0]?.members[0] && "fromHiddenLayer" in groups[0].members[0]).toBe(false);
    }
  });
});

describe("GroupingEngine — contract tests, Iniciales (ADR-251)", () => {
  // Caso 105 (§13)
  it('replacementPreviews.initials is "" outside Person and equals replacementValue in initials mode', async () => {
    const engine = new GroupingEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    engine.startSession("doc-1");
    const emit = (entityType: EntityType, value: string, y: number): void => {
      ctx.bus.emit(EventChannel.Regex, EngineEvents.ENTITY_FOUND, {
        documentId: "doc-1",
        occurrence: makeOccurrence({
          entityType,
          value,
          normalizedValue: value.toLowerCase(),
          bbox: makeBBox(10, y, 600, 12),
        }),
      });
    };
    emit(EntityType.DNI, "11111111", 10);
    emit(EntityType.Person, "Martina Ferreyra", 40);

    const groups = engine.getSnapshot("doc-1").groups;
    const dni = groups.find((g) => g.type === EntityType.DNI);
    const person = groups.find((g) => g.type === EntityType.Person);
    if (!dni || !person) throw new Error("faltan grupos");
    expect(dni.replacementPreviews.initials).toBe("");
    expect(person.replacementPreviews.initials).toBe("M.F.");

    const updated = await engine.applyGroupUpdate({
      documentId: "doc-1",
      groupId: person.id,
      patch: { replacementMode: ReplacementMode.Initials },
    });
    expect(updated.replacementMode).toBe(ReplacementMode.Initials);
    expect(updated.replacementValue).toBe(updated.replacementPreviews.initials);
    await engine.dispose();
  });
});
