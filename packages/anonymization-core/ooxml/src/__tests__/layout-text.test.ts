import { describe, expect, it } from "vitest";

import { buildMarkdownFromPages } from "../layout/markdown.js";
import { buildTextFromPages } from "../layout/plain-text.js";

import { grid, ocrWord, page, PNG, tableRuns, textRun } from "./fixtures/layout-fixtures.js";

const pages = [
  page(
    [
      textRun("Título", 100, 60, { fontSize: 20 }),
      textRun("Un texto común con [corchetes] y *asteriscos* y una_barra", 100, 110),
      textRun("negrita", 100, 140, { bold: true }),
      textRun("cursiva", 145, 140, { italic: true }),
      textRun("web", 190, 140),
      textRun("# no es título", 100, 170),
      textRun("• viñeta", 100, 200),
      textRun("2) número", 100, 230),
      ...tableRuns(
        [
          ["a|b", "c"],
          ["d", "e"],
        ],
        300,
      ),
      textRun("al margen", 570, 500, { angle: 270, width: 10 }),
    ],
    {
      rules: grid([50, 200, 350], [300, 320, 340]),
      links: [{ bbox: { x: 188, y: 130, width: 20, height: 14 }, url: "https://example.org/a b" }],
      images: [{ bbox: { x: 10, y: 20, width: 30, height: 40 }, image: PNG }],
    },
  ),
];

describe("OOXML — unit: Markdown y texto", () => {
  it("Markdown marks headings, lists and tables and escapes the rest", () => {
    expect(buildMarkdownFromPages(pages)).toBe(
      [
        "# Título",
        "Un texto común con \\[corchetes\\] y \\*asteriscos\\* y una\\_barra",
        "**negrita** *cursiva* [web](https://example.org/a%20b)",
        "\\# no es título",
        "- viñeta",
        "2. número",
        "| a\\|b | c |\n| --- | --- |\n| d | e |",
        "al margen",
      ].join("\n\n") + "\n",
    );
    expect(buildMarkdownFromPages([page([])])).toBe("");
  });

  it("plain text keeps the reading order", () => {
    const repeated = [0, 1, 2].map((i) =>
      page(
        [
          textRun(`Página ${i + 1}`, 100, 780),
          textRun("Encabezado", 100, 40),
          textRun(`cuerpo ${"abc"[i] ?? ""}`, 100, 400),
        ],
        { pageIndex: i },
      ),
    );
    expect(buildTextFromPages(repeated)).toBe(
      "Encabezado\r\n\r\ncuerpo a\r\n\r\ncuerpo b\r\n\r\ncuerpo c\r\n\r\nPágina\r\n",
    );
    expect(buildTextFromPages(pages)).toContain("a|b\tc\r\nd\te\r\n\r\nal margen\r\n");
    expect(buildTextFromPages([page([])])).toBe("");
  });

  it("the few words of a page kept as an image come out once", () => {
    const words = [ocrWord("APROBADO", 100, 100), ocrWord("sello", 100, 300)];
    const scan = page([textRun("sello", 100, 300)], { needsOcr: true }, { ocrWords: words });
    expect(buildTextFromPages([scan])).toBe("sello\r\n\r\nAPROBADO\r\n");
    expect(buildMarkdownFromPages([scan])).toBe("sello\n\nAPROBADO\n");
  });
});
