/**
 * Mide qué le queda al usuario para revisar: cuenta cada «?» (un grupo, no una
 * detección) y cada aparición de un dato, por posición y no por valor. Si un
 * nombre aparece dos veces y se tapa una, la otra cuenta como perdida.
 */
import type { BoundingBox, EntityGroup, Occurrence } from "@anonly/shared";

import type { LabeledSpan } from "./layout.js";

/** Cuánto del ancho de un dato tiene que quedar tapado para darlo por cubierto. */
const MIN_COVERED = 0.9;

export type SuggestionVerdict = "útil" | "otro tipo" | "mal cortada" | "ruido";

export interface JudgedSuggestion {
  readonly verdict: SuggestionVerdict;
  readonly type: string;
  readonly value: string;
}

export interface SuggestionsReport {
  readonly spans: number;
  readonly covered: number;
  readonly suggested: number;
  readonly lost: ReadonlyArray<LabeledSpan>;
  readonly suggestions: ReadonlyArray<JudgedSuggestion>;
  /** Grupos activos sin ningún dato debajo. */
  readonly falseRedactions: ReadonlyArray<string>;
}

type Rect = Pick<BoundingBox, "x" | "y" | "width" | "height">;

/** Qué fracción del ancho de `span` pisan las cajas, en su mismo renglón. */
export function coveredFraction(span: Rect, boxes: ReadonlyArray<Rect>): number {
  const middle = span.y + span.height / 2;
  const parts = boxes
    .filter((box) => box.y <= middle && middle <= box.y + box.height)
    .map(
      (box) => [Math.max(box.x, span.x), Math.min(box.x + box.width, span.x + span.width)] as const,
    )
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let reached = span.x;
  for (const [from, to] of parts) {
    if (to <= reached) continue;
    covered += to - Math.max(from, reached);
    reached = to;
  }
  return covered / span.width;
}

const boxesOf = (occurrence: Occurrence): ReadonlyArray<Rect> =>
  occurrence.fragments ?? [occurrence.bbox];

export function evaluateSuggestions(
  spans: ReadonlyArray<LabeledSpan>,
  groups: ReadonlyArray<EntityGroup>,
  occurrences: ReadonlyArray<Occurrence>,
): SuggestionsReport {
  const byId = new Map(occurrences.map((occurrence) => [occurrence.id, occurrence]));
  const membersOf = (group: EntityGroup): ReadonlyArray<Occurrence> =>
    group.members.flatMap((member) => byId.get(member.occurrenceId) ?? []);
  const active = groups.filter((group) => group.enabled);
  const pending = groups.filter((group) => !group.enabled && group.needsReview);
  const fraction = (span: LabeledSpan, members: ReadonlyArray<Occurrence>): number =>
    coveredFraction(
      span.box,
      members.filter((member) => member.pageIndex === span.pageIndex).flatMap(boxesOf),
    );

  const activeMembers = active.flatMap(membersOf);
  const pendingMembers = pending.flatMap(membersOf);
  const covered = spans.filter((span) => fraction(span, activeMembers) >= MIN_COVERED);
  const open = spans.filter((span) => !covered.includes(span));
  const suggested = open.filter(
    (span) => fraction(span, [...activeMembers, ...pendingMembers]) >= MIN_COVERED,
  );

  const judge = (group: EntityGroup): JudgedSuggestion => {
    const members = membersOf(group);
    // Útil: completa un dato que sin ella queda a la vista.
    const helps = open.filter((span) => fraction(span, members) > 0);
    const whole = helps.filter((span) => fraction(span, members) >= MIN_COVERED);
    const verdict: SuggestionVerdict =
      helps.length === 0
        ? "ruido"
        : whole.length === 0
          ? "mal cortada"
          : whole.some((span) => span.type === group.type)
            ? "útil"
            : "otro tipo";
    return { verdict, type: group.type, value: group.canonicalValue };
  };

  return {
    spans: spans.length,
    covered: covered.length,
    suggested: suggested.length,
    lost: open.filter((span) => !suggested.includes(span)),
    suggestions: pending.map(judge),
    falseRedactions: active
      .filter((group) => spans.every((span) => fraction(span, membersOf(group)) === 0))
      .map((group) => `${group.type} ${JSON.stringify(group.canonicalValue)}`),
  };
}
