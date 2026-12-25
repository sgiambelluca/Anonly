/**
 * «Agregar entidad» con varios datos (ADR-281 §2): un dato por renglón y qué
 * pasa con cada uno. Módulo puro: los tests corren en Node sin jsdom.
 */

import type {
  BoundingBox,
  EntityGroup,
  OccurrenceRef,
  TextMatch,
} from "@anonly/anonymization-core";

/** Por debajo de esto no se busca: dos letras cualesquiera aparecen en todo documento. */
export const MIN_QUERY_LENGTH = 2;

/** La búsqueda no mira mayúsculas ni tildes: dos renglones que solo difieren en eso son uno. */
function lineKey(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ");
}

/** Los datos escritos, uno por renglón, sin vacíos ni repetidos. */
export function entityLines(text: string): ReadonlyArray<string> {
  const byKey = new Map<string, string>();
  for (const line of text.split(/\r?\n/u)) {
    const value = line.trim();
    if (value.length < MIN_QUERY_LENGTH) continue;
    const key = lineKey(value);
    if (!byKey.has(key)) byKey.set(key, value);
  }
  return [...byKey.values()];
}

export type EntityLineStatus =
  | { readonly kind: "found"; readonly count: number }
  | { readonly kind: "hidden" }
  | { readonly kind: "missing" };

/** Holgura al comparar cajas: las del dato y las de sus palabras no miden exactamente lo mismo. */
const BOX_TOLERANCE = 1;

function contains(outer: BoundingBox, inner: BoundingBox): boolean {
  return (
    inner.x >= outer.x - BOX_TOLERANCE &&
    inner.y >= outer.y - BOX_TOLERANCE &&
    inner.x + inner.width <= outer.x + outer.width + BOX_TOLERANCE &&
    inner.y + inner.height <= outer.y + outer.height + BOX_TOLERANCE
  );
}

/**
 * Una entidad partida en dos renglones se compara por tramo (ADR-074): su caja
 * entera abarca texto que no está oculto. Un hallazgo partido no trae sus
 * tramos, así que vale si su caja es la misma.
 */
function covers(member: OccurrenceRef, box: BoundingBox): boolean {
  if ((member.fragments ?? [member.bbox]).some((part) => contains(part, box))) return true;
  return contains(member.bbox, box) && contains(box, member.bbox);
}

/** Si cada aparición está dentro de una entidad activa, agregarlo no cambia nada. */
export function entityLineStatus(
  matches: ReadonlyArray<TextMatch>,
  groups: ReadonlyArray<EntityGroup>,
): EntityLineStatus {
  if (matches.length === 0) return { kind: "missing" };
  const active = groups.filter((group) => group.enabled).flatMap((group) => group.members);
  const hidden = matches.every((match) =>
    active.some((member) => member.pageIndex === match.pageIndex && covers(member, match.bbox)),
  );
  return hidden ? { kind: "hidden" } : { kind: "found", count: matches.length };
}

export function entityLineStatusText(status: EntityLineStatus): string {
  switch (status.kind) {
    case "found":
      return status.count === 1 ? "1 aparición" : `${status.count} apariciones`;
    case "hidden":
      return "Ya está oculto";
    case "missing":
      return "No aparece";
  }
}

export function addLinesLabel(count: number): string {
  if (count === 0) return "Agregar";
  return count === 1 ? "Agregar 1 dato" : `Agregar ${count} datos`;
}

/** Los que no se encontraron, por su nombre. */
export function linesNotFoundText(notFound: ReadonlyArray<string>): string {
  const names = notFound.map((value) => `«${value}»`).join(", ");
  return `${names} no ${notFound.length === 1 ? "aparece" : "aparecen"} en el documento`;
}

/** El aviso de una lista agregada: cuántos entraron y cuáles no. */
export function linesAddedText(
  added: number,
  notFound: ReadonlyArray<string>,
): { readonly title: string; readonly description?: string } {
  const title = added === 1 ? "Agregaste 1 dato" : `Agregaste ${added} datos`;
  return notFound.length === 0 ? { title } : { title, description: linesNotFoundText(notFound) };
}
