import { describe, expect, it } from "vitest";

import { readPlainWords } from "../layout/plain-words.js";

import { grid, ocrWord, page, PNG, tableRuns, textRun } from "./fixtures/layout-fixtures.js";

const texts = (words: ReadonlyArray<{ readonly text: string }>) => words.map((w) => w.text);

describe("OOXML — unit: las palabras para comparar", () => {
  it("plain words follow the reading order and join hyphens", () => {
    const { body, furniture } = readPlainWords([
      page(
        [
          textRun("Este renglon largo llena la caja y termina con una pala-", 60, 100, {
            width: 480,
          }),
          textRun("bra partida", 60, 112),
          // Media palabra en cada dibujo de texto.
          textRun("Otra pal", 60, 200, { width: 40 }),
          textRun("abra junta", 100, 200),
          ...tableRuns(
            [
              ["uno", "dos"],
              ["tres", "cuatro"],
            ],
            300,
          ),
        ],
        { rules: grid([50, 200, 350], [300, 320, 340]) },
      ),
    ]);
    expect(furniture).toEqual([]);
    expect(texts(body).slice(-8)).toEqual([
      "partida",
      "Otra",
      "palabra",
      "junta",
      "uno",
      "dos",
      "tres",
      "cuatro",
    ]);
    expect(texts(body)).toContain("palabra");
    expect(texts(body)).not.toContain("pala-");
    expect(body.every((w) => w.pageIndex === 0 && w.confidence === undefined)).toBe(true);
    const joined = body.find((w) => w.text === "palabra" && w.bbox.y > 150);
    expect(joined?.bbox.x).toBeCloseTo(85, 0);
    expect(joined?.bbox.width).toBeGreaterThan(15);
    // Cada celda es un párrafo distinto.
    const cells = body.slice(-4).map((w) => w.paragraph);
    expect(new Set(cells).size).toBe(4);
    expect([...cells].sort((a, b) => a - b)).toEqual(cells);

    // Una hoja torcida o girada: las cajas son las de la página como se ve.
    const scanned = readPlainWords([
      page(
        [],
        {
          pageIndex: 3,
          images: [{ bbox: { x: 0, y: 0, width: 600, height: 800 }, image: PNG }],
          needsOcr: true,
        },
        {
          ocrWords: [
            ocrWord("alfa", 100, 100),
            ocrWord("beta", 130, 100),
            ocrWord("gama", 160, 100),
          ],
        },
      ),
    ]);
    expect(scanned.body.map((w) => [w.text, w.pageIndex, w.bbox.x, w.confidence])).toEqual([
      ["alfa", 3, 100, 0.9],
      ["beta", 3, 130, 0.9],
      ["gama", 3, 160, 0.9],
    ]);
    const sideways = readPlainWords([
      page([textRun("uno dos", 100, 300, { angle: 90, width: 10 })], {
        width: 800,
        height: 600,
      }),
    ]);
    expect(texts(sideways.body)).toEqual(["uno", "dos"]);
    expect(sideways.body[1]?.bbox.y).toBeGreaterThan(sideways.body[0]?.bbox.y ?? 0);

    const few = readPlainWords([
      page([], { needsOcr: true }, { ocrWords: [ocrWord("sola", 100, 100)] }),
    ]);
    expect(texts(few.body)).toEqual(["sola"]);
  });

  it("plain words set the header and footer apart", () => {
    const pages = [0, 1, 2, 3].map((i) =>
      page(
        [
          textRun("Informe inventado", 60, 40),
          textRun(`Hoja ${i + 1}`, 500, 770),
          textRun(`Cuerpo numero ${i + 10}`, 60, 300),
        ],
        { pageIndex: i },
      ),
    );
    const { body, furniture } = readPlainWords(pages);
    expect(texts(furniture)).toEqual(["Informe", "inventado", "Hoja"]);
    expect(furniture.every((w) => w.pageIndex === 0)).toBe(true);
    expect(texts(body)).toEqual([10, 11, 12, 13].flatMap((n) => ["Cuerpo", "numero", String(n)]));
  });

  it("a number with a comma keeps its place in the line", () => {
    // Pocas palabras: la página queda como imagen y la cola de la coma corre el pie.
    const input = page(
      [],
      {},
      { ocrWords: [ocrWord("Total", 60, 100), ocrWord("1,000", 100, 100)] },
    );
    expect(texts(readPlainWords([input]).body)).toEqual(["Total", "1,000"]);
  });
});
