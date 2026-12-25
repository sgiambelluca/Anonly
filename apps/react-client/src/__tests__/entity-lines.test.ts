import type { TextMatch } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  addLinesLabel,
  entityLines,
  entityLineStatus,
  entityLineStatusText,
  linesAddedText,
} from "../components/entities/entityLines.js";

import { makeGroup, member } from "./helpers/groupFixtures.js";

// ADR-281 §2: un dato por renglón.

const box = { x: 10, y: 10, width: 40, height: 10 };
const match = (pageIndex: number): TextMatch => ({
  pageIndex,
  bbox: box,
  text: "Molina",
  wordSpan: { startIndex: 0, endIndexExclusive: 1 },
});

describe("entityLines", () => {
  it("un dato por renglón, sin vacíos, sin letras sueltas y sin repetidos", () => {
    expect(entityLines(" Hugo Molina \n\nJosé Pérez\r\njose  perez\nx\n")).toEqual([
      "Hugo Molina",
      "José Pérez",
    ]);
    expect(entityLines("")).toEqual([]);
  });
});

describe("entityLineStatus", () => {
  const hidden = makeGroup({
    id: "g",
    members: [{ ...member({}), pageIndex: 0, bbox: { x: 5, y: 9.5, width: 60, height: 11 } }],
  });

  it("dice que ya está oculto solo si todas sus apariciones lo están", () => {
    expect(entityLineStatus([match(0)], [hidden])).toEqual({ kind: "hidden" });
    expect(entityLineStatus([match(0), match(1)], [hidden])).toEqual({ kind: "found", count: 2 });
    expect(entityLineStatus([match(0)], [{ ...hidden, enabled: false }]).kind).toBe("found");
  });

  it("una entidad de dos renglones oculta sus tramos, no lo que queda entre medio", () => {
    const top = { x: 300, y: 10, width: 100, height: 10 };
    const bottom = { x: 10, y: 25, width: 80, height: 10 };
    const wrapped = makeGroup({
      members: [
        member({ bbox: { x: 10, y: 10, width: 390, height: 25 }, fragments: [top, bottom] }),
      ],
    });
    expect(entityLineStatus([match(0)], [wrapped]).kind).toBe("found");
    expect(entityLineStatus([{ ...match(0), bbox: bottom }], [wrapped]).kind).toBe("hidden");
    const whole = { x: 10, y: 10, width: 390, height: 25 };
    expect(entityLineStatus([{ ...match(0), bbox: whole }], [wrapped]).kind).toBe("hidden");
  });

  it("distingue lo que no aparece", () => {
    expect(entityLineStatus([], [hidden])).toEqual({ kind: "missing" });
  });
});

describe("los textos", () => {
  it("cuenta en singular y en plural", () => {
    expect(entityLineStatusText({ kind: "found", count: 1 })).toBe("1 aparición");
    expect(entityLineStatusText({ kind: "found", count: 3 })).toBe("3 apariciones");
    expect(addLinesLabel(0)).toBe("Agregar");
    expect(addLinesLabel(1)).toBe("Agregar 1 dato");
    expect(addLinesLabel(3)).toBe("Agregar 3 datos");
    expect(linesAddedText(1, [])).toEqual({ title: "Agregaste 1 dato" });
    expect(linesAddedText(2, ["A", "B"]).description).toBe("«A», «B» no aparecen en el documento");
  });
});
