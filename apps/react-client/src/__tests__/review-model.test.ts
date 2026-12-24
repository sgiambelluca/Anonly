import { describe, expect, it } from "vitest";

import {
  correctionsFor,
  cropView,
  decide,
  decisionCopy,
  nextItem,
  pageKey,
  preselected,
  reviewCopy,
  shownItems,
  shownPlaces,
  toItems,
  usesScannedWords,
} from "../components/convert/reviewModel.js";
import type { DoubtfulWord } from "../spelling/doubtfulWords.js";

const at = (pageIndex: number, wordIndex: number, after = "") => ({
  pageIndex,
  wordIndex,
  before: "",
  after,
});
const doubtful = (read: string, extra: Partial<DoubtfulWord> = {}): DoubtfulWord => ({
  read,
  known: false,
  suggestions: [],
  places: [at(0, 0)],
  ...extra,
});
const items = toItems("a", [
  doubtful("tribunai", { suggestions: ["tribunal"], places: [at(0, 1), at(0, 5, ","), at(2, 3)] }),
  doubtful("barro", { known: true, suggestions: ["barrio"], places: [at(1, 0)] }),
]);
const [first, second] = items;
if (first === undefined || second === undefined) throw new Error("faltan palabras");

describe("el recorrido de las palabras dudosas (ADR-273)", () => {
  it("elige la sugerencia solo si lo leído no existe, y lo decidido si ya se decidió", () => {
    expect(preselected(first)).toBe("tribunal");
    expect(preselected(second)).toBe("barro");
    expect(preselected({ ...second, text: "barrio" })).toBe("barrio");
    expect(preselected({ ...first, suggestions: [] })).toBe("tribunai");
  });

  it("decide todas las iguales de una vez, con sus signos", () => {
    const next = decide(items, first.key, "tribunal", null);
    expect(correctionsFor(next, "a")).toEqual([
      { pageIndex: 0, wordIndex: 1, text: "tribunal" },
      { pageIndex: 0, wordIndex: 5, text: "tribunal," },
      { pageIndex: 2, wordIndex: 3, text: "tribunal" },
    ]);
    expect(correctionsFor(next, "otro")).toEqual([]);
  });

  it("decide una sola y deja las demás para después", () => {
    const next = decide(items, first.key, "tribunal", first.places[1] ?? null);
    expect(next).toHaveLength(3);
    expect(correctionsFor(next, "a")).toEqual([{ pageIndex: 0, wordIndex: 5, text: "tribunal," }]);
    expect(next[1]).toMatchObject({ text: null, places: [{ wordIndex: 1 }, { wordIndex: 3 }] });
    expect(new Set(next.map(({ key }) => key)).size).toBe(3);
    // Otra vez, y las claves siguen siendo distintas.
    const again = decide(next, next[1]?.key ?? "", "x", next[1]?.places[0] ?? null);
    expect(new Set(again.map(({ key }) => key)).size).toBe(4);
  });

  it("partir dos veces, por cualquier lugar, no repite una clave ni pisa lo decidido", () => {
    for (const [one, two] of [
      [1, 2],
      [2, 1],
      [0, 2],
      [2, 0],
    ] as const) {
      const once = decide(items, first.key, "A", first.places[one] ?? null);
      const left = once.find(({ read, text }) => read === "tribunai" && text === null);
      const twice = decide(once, left?.key ?? "", "B", first.places[two] ?? null);
      expect(new Set(twice.map(({ key }) => key)).size).toBe(4);
      const last = twice.find(({ read, text }) => read === "tribunai" && text === null);
      const all = decide(twice, last?.key ?? "", "C", null);
      expect(all.slice(0, 3).map(({ text }) => text)).toEqual(["A", "B", "C"]);
    }
  });

  it("lo decidido sigue si después se lee otra hoja, y lo nuevo queda sin decidir", () => {
    const words = [doubtful("tribunai", { places: [at(0, 1), at(0, 5), at(2, 3)] })];
    const [whole] = toItems("a", words);
    const done = decide([whole ?? first], "a:0:1", "tribunal", whole?.places[1] ?? null);
    const more = [
      doubtful("tribunai", { places: [at(0, 1), at(0, 5), at(1, 4), at(2, 3)] }),
      doubtful("barro", { places: [at(1, 0)] }),
    ];
    const merged = toItems("a", more, done);
    expect(merged.map(({ key, text, places }) => [key, text, places.length])).toEqual([
      ["a:0:1", null, 3],
      ["a:0:5", "tribunal", 1],
      ["a:1:0", null, 1],
    ]);
    // Lo de otro archivo no cuenta.
    expect(toItems("b", more, done).every(({ text }) => text === null)).toBe(true);
  });

  it("dejarla como está no es una corrección", () => {
    const next = decide(items, second.key, "barro", null);
    expect(correctionsFor(next, "a")).toEqual([]);
    expect(decisionCopy("barro", "barro")).toBe("«barro» queda igual");
    expect(decisionCopy("barro", "barrio")).toBe("«barro» pasa a «barrio»");
  });

  it("pasa a la siguiente que falta, o a todas al volver a mirar", () => {
    const decided = decide(items, second.key, "barrio", null);
    expect(nextItem(decided, first.key, false)).toBeNull();
    expect(nextItem(decided, first.key, true)?.read).toBe("barro");
    expect(nextItem(items, second.key, false)).toBeNull();
  });

  it("no ofrece las de una hoja que quedó como imagen", () => {
    const hidden = new Set([pageKey("a", 1), pageKey("a", 2)]);
    expect(shownItems(items, hidden)).toEqual([first]);
    expect(shownPlaces(first, hidden)).toHaveLength(2);
  });

  it("el resultado dice cuántas faltan y cuántas se corrigieron", () => {
    const decided = (texts: (string | null)[]) =>
      texts.map((text, index) => ({ ...first, key: String(index), text }));
    expect(reviewCopy([])).toBeNull();
    expect(reviewCopy(decided([null]))).toEqual({
      note: "1 palabra del escaneo se leyó con dudas.",
      button: "Revisar la palabra dudosa",
    });
    expect(reviewCopy(decided([null, null]))?.button).toBe("Revisar las 2 palabras dudosas");
    expect(reviewCopy(decided(["x", "tribunai", null]))).toEqual({
      note: "Con 1 corrección tuya. Queda 1 palabra dudosa.",
      button: "Seguir con las palabras dudosas",
    });
    expect(reviewCopy(decided(["x", "y"]))).toEqual({
      note: "Con 2 correcciones tuyas.",
      button: "Volver a las palabras dudosas",
    });
    expect(reviewCopy(decided(["tribunai", null, null]))?.note).toBe(
      "Sin correcciones. Quedan 2 palabras dudosas.",
    );
  });

  it("se ofrece solo en lo que lleva las palabras del escaneo", () => {
    expect(usesScannedWords("pdf-to-word")).toBe(true);
    expect(usesScannedWords("make-searchable")).toBe(true);
    expect(usesScannedWords("split-pdf")).toBe(false);
  });

  it("el recorte pone la palabra en el medio y no la deja más ancha que la caja", () => {
    const box = { width: 400, height: 90 };
    for (const bbox of [
      { x: 100, y: 200, width: 40, height: 10 },
      { x: 10, y: 20, width: 500, height: 10 },
      { x: 300, y: 20, width: 10, height: 60 },
    ]) {
      const { scale, left, top } = cropView(bbox, box);
      expect(left + (bbox.x + bbox.width / 2) * scale).toBeCloseTo(200);
      expect(top + (bbox.y + bbox.height / 2) * scale).toBeCloseTo(45);
      expect(bbox.width * scale).toBeLessThanOrEqual(300.001);
      expect(bbox.height * scale).toBeLessThanOrEqual(72.001);
    }
  });
});
