import { describe, expect, it } from "vitest";

import type { Block, Paragraph, Table } from "../layout/model.js";
import { readBlocks } from "../layout/read-blocks.js";

import { grid, hLine, ocrWord, page, PNG, textRun, vLine } from "./fixtures/layout-fixtures.js";

const textOfParagraph = (p: Paragraph): string => p.spans.map((s) => s.text).join("");
const paragraphs = (blocks: ReadonlyArray<Block>): Paragraph[] =>
  blocks.filter((b): b is Paragraph => b.kind === "paragraph");
const tables = (blocks: ReadonlyArray<Block>): Table[] =>
  blocks.filter((b): b is Table => b.kind === "table");
const cellTexts = (table: Table): string[][] =>
  table.rows.map((r) => r.cells.map((c) => c.paragraphs.map(textOfParagraph).join(" ")));

/** Un renglón que ocupa de x a x + width, con palabras. */
const full = (text: string, y: number, x = 100, width = 400) => textRun(text, x, y, { width });

describe("OOXML — unit: el modelo de las páginas", () => {
  it("lines join into justified, centered and right paragraphs", () => {
    const model = readBlocks([
      page([
        full("uno dos tres cuatro", 100),
        full("cinco seis siete ocho", 112),
        textRun("nueve.", 100, 124),
        textRun("Titulo centrado", 262.5, 200),
        textRun("Firma a la derecha", 410, 260),
      ]),
    ]);
    const found = paragraphs(model.pages[0]?.blocks ?? []);
    expect(found.map((p) => p.align)).toEqual(["both", "center", "right"]);
    expect(textOfParagraph(found[0] as Paragraph)).toBe(
      "uno dos tres cuatro cinco seis siete ocho nueve.",
    );
    expect(found[0]?.lineHeight).toBeCloseTo(12);

    // Un título centrado no sigue al renglón lleno que tiene arriba.
    const titled = readBlocks([
      page([
        full("uno dos tres cuatro", 100),
        textRun("CENTRADO", 280, 112),
        full("cinco seis siete ocho", 124),
      ]),
    ]);
    expect(paragraphs(titled.pages[0]?.blocks ?? []).map(textOfParagraph)).toEqual([
      "uno dos tres cuatro",
      "CENTRADO",
      "cinco seis siete ocho",
    ]);
  });

  it("a hyphenated word is joined across lines", () => {
    const model = readBlocks([page([full("el expedien-", 100), textRun("te sigue", 100, 112)])]);
    expect(textOfParagraph(paragraphs(model.pages[0]?.blocks ?? [])[0] as Paragraph)).toBe(
      "el expediente sigue",
    );
  });

  it("repeated lines become header and footer with the page number", () => {
    const pages = [0, 1, 2, 3].map((i) =>
      page(
        [
          textRun("Municipio inventado", 100, 40),
          textRun(`cuerpo ${"abcd"[i] ?? ""}`, 100, 400),
          textRun(`Página ${i + 1} de 4`, 100, 770),
          textRun(`Total ${[7, 3, 9, 1][i] ?? 0}`, 100, 740),
        ],
        { pageIndex: i },
      ),
    );
    const model = readBlocks(pages);
    expect(model.header.map(textOfParagraph)).toEqual(["Municipio inventado"]);
    expect(model.footer.map(textOfParagraph)).toEqual(["Página 1 de 4"]);
    expect(model.footer[0]?.spans.filter((s) => s.pageNumber).map((s) => s.text)).toEqual(["1"]);
    expect(model.firstPageNumber).toBe(1);
    // Un número que no sigue al de la página no se puede sacar del cuerpo.
    for (const p of model.pages) {
      const body = paragraphs(p.blocks).map(textOfParagraph);
      expect(body).toHaveLength(2);
      expect(body[1]).toMatch(/^Total/);
    }
  });

  it("a ruled table keeps merged cells and shading", () => {
    const model = readBlocks([
      page(
        [
          textRun("Encabezado unido", 60, 114),
          textRun("alto", 60, 134),
          textRun("b", 210, 134),
          textRun("c", 210, 154),
        ],
        {
          rules: [
            hLine(100, 50, 350),
            hLine(120, 50, 350),
            hLine(140, 200, 350),
            hLine(160, 50, 350),
            vLine(50, 100, 160),
            vLine(350, 100, 160),
            vLine(200, 120, 160),
          ],
          fills: [{ bbox: { x: 50, y: 100, width: 300, height: 20 }, color: "#dddddd" }],
        },
      ),
    ]);
    const table = tables(model.pages[0]?.blocks ?? [])[0] as Table;
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0]?.cells[0]).toMatchObject({ colSpan: 2, fill: "dddddd" });
    expect(table.rows[1]?.cells[0]).toMatchObject({ merge: "start", rowSpan: 2 });
    expect(table.rows[2]?.cells[0]).toMatchObject({ merge: "continue" });
    expect(cellTexts(table)).toEqual([["Encabezado unido"], ["alto", "b"], ["", "c"]]);
  });

  it("the wide spaces of a justified line are not columns", () => {
    const line = (y: number, gap: number, words: ReadonlyArray<string>) => {
      let x = 100;
      return words.map((word) => {
        const run = textRun(word, x, y, { width: word.length * 6 });
        x += word.length * 6 + gap;
        return run;
      });
    };
    const model = readBlocks([
      page([
        ...line(100, 20, ["Altuve,", "interpuso", "recurso", "extraordinario"]),
        full("de inaplicabilidad de la ley que fue", 112, 100, 282),
        textRun("rechazado.", 100, 124),
      ]),
    ]);
    const [paragraph, ...others] = model.pages[0]?.blocks ?? [];
    expect(others).toEqual([]);
    expect(textOfParagraph(paragraph as Paragraph)).toBe(
      "Altuve, interpuso recurso extraordinario de inaplicabilidad de la ley que fue rechazado.",
    );
    // Con palabras del mismo ancho, los huecos iguales no dicen nada: son columnas.
    const [row] = readBlocks([page(line(100, 20, ["uno", "dos", "mil"]))]).pages[0]?.blocks ?? [];
    expect(textOfParagraph(row as Paragraph)).toBe("uno\tdos\tmil");
  });

  it("an unruled table is found by its gaps", () => {
    const row = (y: number, a: string, b: string, c: string) => [
      textRun(a, 100, y),
      textRun(b, 250, y),
      textRun(c, 400, y),
    ];
    const model = readBlocks([
      page([
        ...row(100, "Nombre", "Cargo", "Monto"),
        ...row(114, "Ana", "Jefa", "10"),
        ...row(128, "Luis", "Peón", "20"),
      ]),
    ]);
    const table = tables(model.pages[0]?.blocks ?? [])[0] as Table;
    expect(cellTexts(table)).toEqual([
      ["Nombre", "Cargo", "Monto"],
      ["Ana", "Jefa", "10"],
      ["Luis", "Peón", "20"],
    ]);
    // Con un trazo horizontal alcanzan dos renglones.
    const two = readBlocks([
      page([...row(100, "Nombre", "Cargo", "Monto"), ...row(114, "Ana", "Jefa", "10")], {
        rules: [hLine(105, 100, 440)],
      }),
    ]);
    expect(tables(two.pages[0]?.blocks ?? [])).toHaveLength(1);
  });

  it("two text columns are read one after the other and are not a table", () => {
    const runs = Array.from({ length: 10 }, (_, i) => [
      textRun(`izq ${i} una dos tres`, 60, 100 + i * 12, { width: 220 }),
      textRun(`der ${i} una dos tres`, 320, 100 + i * 12, { width: 220 }),
    ]).flat();
    const blocks = readBlocks([page(runs)]).pages[0]?.blocks ?? [];
    expect(tables(blocks)).toHaveLength(0);
    const columns = blocks.find((b) => b.kind === "columns");
    expect(columns?.kind === "columns" && columns.columns).toHaveLength(2);
    if (columns?.kind !== "columns") return;
    const read = columns.columns.flatMap((c) => c.paragraphs.map(textOfParagraph)).join(" ");
    expect(read.indexOf("izq 9")).toBeLessThan(read.indexOf("der 0"));
  });

  it("headings come from the size of the text", () => {
    const model = readBlocks([
      page([
        textRun("Parte primera", 100, 100, { fontSize: 20 }),
        textRun("Capítulo uno", 100, 140, { fontSize: 14 }),
        full("texto común del documento que se repite mucho", 180),
        textRun("y sigue con más texto común para pesar", 100, 220),
      ]),
    ]);
    expect(paragraphs(model.pages[0]?.blocks ?? []).map((p) => p.heading)).toEqual([
      1,
      2,
      undefined,
      undefined,
    ]);
  });

  it("a bulleted list is not an unruled table", () => {
    const runs = ["primero", "segundo", "tercero"].flatMap((text, i) => [
      textRun("•", 100, 100 + i * 14),
      textRun(text, 130, 100 + i * 14),
    ]);
    const blocks = readBlocks([page(runs)]).pages[0]?.blocks ?? [];
    expect(tables(blocks)).toHaveLength(0);
    expect(paragraphs(blocks).map((p) => [textOfParagraph(p), p.list])).toEqual([
      ["•\tprimero", "bullet"],
      ["•\tsegundo", "bullet"],
      ["•\ttercero", "bullet"],
    ]);
    expect(paragraphs(blocks)[0]?.firstLine).toBeLessThan(0);
  });

  it("a sideways page is read upright", () => {
    const vertical = (text: string, x: number) => ({
      ...textRun(text, 0, 0),
      bbox: { x, y: 100, width: 10, height: text.length * 5 },
      angle: 90,
    });
    // Con 90°, el primer renglón queda a la derecha.
    const model = readBlocks([
      page([vertical("primer renglón", 500), vertical("segundo renglón", 470)]),
    ]);
    const sheet = model.pages[0];
    expect([sheet?.width, sheet?.height]).toEqual([800, 600]);
    expect(sheet?.rotated).toHaveLength(0);
    expect(paragraphs(sheet?.blocks ?? []).map(textOfParagraph)).toEqual([
      "primer renglón",
      "segundo renglón",
    ]);
    // El sello de una firma digital va en el margen: la carátula queda derecha.
    const cover = readBlocks([
      page([textRun("Carátula", 250, 100), vertical("Firmado digitalmente por alguien", 20)]),
    ]).pages[0];
    expect([cover?.width, cover?.height]).toEqual([600, 800]);
    expect(cover?.rotated).toHaveLength(1);
    for (const angle of [180, 270]) {
      const turned = readBlocks([
        page([{ ...textRun("al revés o de abajo arriba", 100, 100), angle }], {
          rules: [hLine(200, 10, 20)],
          images: [{ bbox: { x: 10, y: 20, width: 30, height: 40 }, image: PNG }],
        }),
      ]).pages[0];
      expect(turned?.rotated).toHaveLength(0);
      expect(turned?.images[0]?.rotation).toBe((360 - angle) % 360);
    }
  });

  it("ocr words replace the scan and few words keep the image", () => {
    const layout = {
      images: [{ bbox: { x: 0, y: 0, width: 600, height: 800 }, image: PNG }],
      needsOcr: true,
    };
    const words = [
      ocrWord("Acta", 100, 100, 12),
      ocrWord("de", 130, 101, 9),
      ocrWord("prueba", 150, 100, 11),
    ];
    const read = readBlocks([page([textRun("descartado", 100, 300)], layout, { ocrWords: words })])
      .pages[0];
    expect(read?.images).toHaveLength(0);
    // Una foto tachada llega como dibujo, y también se reemplaza.
    const { images: _photo, ...covered } = layout;
    const asDrawing = page(
      [],
      { ...covered, drawings: [layout.images[0]!.bbox] },
      { ocrWords: words, drawingImages: [PNG] },
    );
    expect(readBlocks([asDrawing]).pages[0]?.images).toHaveLength(0);
    const found = paragraphs(read?.blocks ?? []);
    expect(found.map(textOfParagraph)).toEqual(["Acta de prueba"]);
    expect(found[0]?.spans[0]?.style).toMatchObject({ fontName: "Arial", size: 11 });
    const few = readBlocks([
      page([textRun("sello", 100, 300)], layout, { ocrWords: words.slice(0, 2) }),
    ]).pages[0];
    expect(few?.images).toHaveLength(1);
    expect(paragraphs(few?.blocks ?? []).map(textOfParagraph)).toEqual(["sello"]);
  });

  it("underlines are a format and a single boxed cell is not a table", () => {
    const blocks = readBlocks([
      page([textRun("subrayado", 100, 100), textRun("enmarcado", 100, 215)], {
        rules: [hLine(101.5, 100, 145), ...grid([90, 250], [200, 230])],
      }),
    ]).pages[0]?.blocks;
    expect(tables(blocks ?? [])).toHaveLength(0);
    expect(paragraphs(blocks ?? []).map((p) => p.spans[0]?.style.underline)).toEqual([true, false]);
  });
});
