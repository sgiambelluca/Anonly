/** Los datos escritos encima de una línea de puntos (§6.9.1, paso 3). */

import { naturalWidth } from "./fonts.js";
import type { Item } from "./page-input.js";

export const LEADER = /[.…_]{8,}\s*$/;
const NEAR = 0.6; // en cuerpos, entre las líneas de base
const SLACK = 2; // pt

/**
 * «Nombre: ........» con el dato encima, unos puntos más arriba: en el Word serían
 * dos renglones. El dato ocupa el lugar de los puntos que tapa.
 */
export function fillLeaders(items: ReadonlyArray<Item>): Item[] {
  const leaders = items.filter((item) => item.angle === 0 && LEADER.test(item.text));
  if (leaders.length === 0) return [...items];
  const out = new Map<Item, Item[]>(items.map((item) => [item, [item]]));
  for (const leader of leaders) {
    const text = leader.text.trimEnd();
    const dots = LEADER.exec(text)?.[0].length ?? 0;
    const label = text.slice(0, text.length - dots);
    const { size } = leader.style;
    const values = items
      .filter(
        (item) =>
          item.angle === 0 &&
          !LEADER.test(item.text) &&
          Math.abs(item.baseline - leader.baseline) <= NEAR * size &&
          item.x0 > leader.x0 &&
          item.x0 < leader.x1,
      )
      .sort((a, b) => a.x0 - b.x0);
    const [first] = values;
    if (first === undefined) continue;
    const dotWidth = dotWidthOf(leader, label, dots, first);
    if (dotWidth === undefined) continue;
    const parts: Item[] = [];
    // Los puntos que quedan a la vista entre dos datos, con el rótulo si es el primero.
    const push = (prefix: string, from: number, to: number): void => {
      const count = Math.max(0, Math.floor((to - from) / dotWidth));
      const shown = prefix + (text.at(-1) ?? ".").repeat(count);
      const x0 = parts.length === 0 ? leader.x0 : from;
      if (shown.length > 0)
        parts.push({ ...leader, ...narrowed(leader, x0, to), text: shown, x0, x1: to });
    };
    let at = leader.x1 - dots * dotWidth;
    push(label, at, first.x0);
    for (const [i, value] of values.entries()) {
      out.set(value, []);
      parts.push({ ...value, baseline: leader.baseline });
      at = Math.max(at, value.x1);
      push("", at, values[i + 1]?.x0 ?? leader.x1);
    }
    out.set(leader, parts);
  }
  return [...out.values()].flat();
}

/** El pedazo de la línea de puntos que queda, también en su caja de la página. */
function narrowed({ source }: Item, x0: number, x1: number): Pick<Item, "source"> {
  if (!source || source.angle !== 0) return {};
  const width = Math.max(0, x1 - x0);
  return { source: { ...source, bbox: { ...source.bbox, x: x0, width } } };
}

/** Lo que ocupa cada punto; `undefined` si el dato tapa el rótulo y no los puntos. */
function dotWidthOf(leader: Item, label: string, dots: number, first: Item): number | undefined {
  const { style, x0, x1 } = leader;
  const natural = (text: string): number => naturalWidth(text, style) ?? text.length * 0.5;
  const share =
    natural(".".repeat(dots)) / Math.max(0.01, natural(label) + natural(".".repeat(dots)));
  const start = x1 - (x1 - x0) * share;
  return first.x0 >= start - SLACK ? (x1 - start) / dots : undefined;
}
