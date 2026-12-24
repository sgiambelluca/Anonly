import type { LayoutRun, Word } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import type { Block, Paragraph, Table } from "../layout/model.js";
import { buildTextFromPages } from "../layout/plain-text.js";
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
    expect(sheet?.texts).toHaveLength(0);
    expect(paragraphs(sheet?.blocks ?? []).map(textOfParagraph)).toEqual([
      "primer renglón",
      "segundo renglón",
    ]);
    // El sello de una firma digital va en el margen: la carátula queda derecha.
    const cover = readBlocks([
      page([textRun("Carátula", 250, 100), vertical("Firmado digitalmente por alguien", 20)]),
    ]).pages[0];
    expect([cover?.width, cover?.height]).toEqual([600, 800]);
    expect(cover?.texts).toHaveLength(1);
    for (const angle of [180, 270]) {
      const turned = readBlocks([
        page([{ ...textRun("al revés o de abajo arriba", 100, 100), angle }], {
          rules: [hLine(200, 10, 20)],
          images: [{ bbox: { x: 10, y: 20, width: 30, height: 40 }, image: PNG }],
        }),
      ]).pages[0];
      expect(turned?.texts).toHaveLength(0);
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
    // Las cajas miden 12, 9 y 11 de alto; por las letras que tienen, el cuerpo es 12.
    expect(found[0]?.spans[0]?.style).toMatchObject({ fontName: "Arial", size: 12 });
    const few = readBlocks([
      page([textRun("sello", 100, 300)], layout, { ocrWords: words.slice(0, 2) }),
    ]).pages[0];
    expect(few?.images).toHaveLength(1);
    expect(paragraphs(few?.blocks ?? []).map(textOfParagraph)).toEqual(["sello"]);
  });

  it("a tilted scan is read in straight lines with one size", () => {
    // La tinta de cada palabra, en una hoja torcida un grado: 12 pt en todas.
    const slope = Math.tan(Math.PI / 180);
    const size = 12;
    const written = (text: string, x: number, baseline: number): Word => {
      const above = (/[A-Zbdfhkl]/.test(text) ? 0.72 : 0.52) * size;
      const below = (/[gpq]/.test(text) ? 0.21 : 0) * size;
      const width = text.length * 6;
      const middle = baseline + slope * (x + width / 2) + (below - above) / 2;
      const height = above + below + slope * width;
      return {
        ...ocrWord(text, x - slope * middle, middle - height / 2, height),
        bbox: { x: x - slope * middle, y: middle - height / 2, width, height },
      };
    };
    const rows = [
      "La causa que nos ocupa llega como",
      "nace en su seno para que sean leidos",
      "un caso cuya prueba se expone",
      "a menos que haya mora en su pago",
    ];
    const words = rows.flatMap((row, i) => {
      let x = 80;
      return row.split(" ").map((text) => {
        const word = written(text, x, 120 + i * 17);
        x += text.length * 6 + 4;
        return word;
      });
    });
    const seal = { bbox: { x: 400, y: 100, width: 40, height: 40 }, image: PNG };
    // Una mota, la sombra del borde y una caja que trae un pedazo del renglón vecino.
    const speck = { ...ocrWord("—.", 130, 60, 1), confidence: 0.2 };
    const shadow = { ...ocrWord("[x]", 300, 794, 5), confidence: 0.2 };
    const read = readBlocks([
      page([], { needsOcr: true, images: [seal] }, { ocrWords: [speck, shadow, ...words] }),
    ]).pages[0];
    const found = paragraphs(read?.blocks ?? []);
    expect(tables(read?.blocks ?? [])).toHaveLength(0);
    expect(found.map(textOfParagraph).join(" ")).toBe(rows.join(" "));
    expect(new Set(found.flatMap((p) => p.spans.map((s) => s.style.size)))).toEqual(new Set([12]));
    // El sello se corre con la hoja.
    expect(read?.images[0]?.y).toBeCloseTo(100 - slope * 420, 0);
  });

  it("a justified line of a scan has no tabs and a tall box does not enlarge the text", () => {
    // Los huecos de un renglón justificado, con el error de más de un punto del OCR.
    let x = 100;
    const line = ["En", "contraposicion", "a", "lo", "sostenido", "por", "la"].map((text, i) => {
      const width = text.length * 5.5;
      const word = { ...ocrWord(text, x, 100, 8.6), bbox: { x, y: 100, width, height: 8.6 } };
      x += width + 14 + (i % 3) * 0.7;
      return word;
    });
    const title = {
      ...ocrWord("SENTENCIA", 300, 200),
      bbox: { x: 300, y: 200, width: 69, height: 18 },
    };
    const found = paragraphs(
      readBlocks([page([], { needsOcr: true }, { ocrWords: [...line, title] })]).pages[0]?.blocks ??
        [],
    );
    expect(found.map(textOfParagraph)).toEqual([
      "En contraposicion a lo sostenido por la",
      "SENTENCIA",
    ]);
    expect(found[1]?.spans[0]?.style.size).toBeLessThan(13);
  });

  it("the page number of a scan is a footer although each sheet moved", () => {
    const sheets = [0, 5, 11].map((shift, index) =>
      page(
        [],
        { pageIndex: index, needsOcr: true },
        {
          ocrWords: [
            ocrWord("Texto", 100, 300 + shift),
            ocrWord("de", 130, 300 + shift),
            ocrWord("prueba", 145, 300 + shift),
            ocrWord(String(index + 1), 300, 760 + shift),
            ocrWord("Causa", 400, 40 + shift),
            ocrWord(["n°", "n*", "n®"][index] ?? "", 428, 40 + shift),
            ocrWord("124", 441, 40 + shift),
          ],
        },
      ),
    );
    const { header, footer, pages } = readBlocks(sheets);
    expect(header.map(textOfParagraph)).toEqual(["Causa n° 124"]);
    expect(footer[0]?.spans).toMatchObject([{ text: "1", pageNumber: true }]);
    expect(pages.map((p) => paragraphs(p.blocks).map(textOfParagraph))).toEqual([
      ["Texto de prueba"],
      ["Texto de prueba"],
      ["Texto de prueba"],
    ]);
  });

  it("a repeated line below the body is not a header", () => {
    const sheet = (index: number, extra: ReadonlyArray<LayoutRun>) =>
      page(
        [...extra, textRun("Expediente 12", 100, 80), textRun(`cuerpo ${"abcd"[index]}`, 100, 300)],
        {
          pageIndex: index,
        },
      );
    const above = [0, 1, 2].map((i) => sheet(i, [textRun(`Nota ${"xyz"[i]}`, 100, 50)]));
    expect(readBlocks(above).header).toHaveLength(0);
    expect(readBlocks([0, 1, 2].map((i) => sheet(i, []))).header).toHaveLength(1);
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

  it("cells with lines at different heights are rows of a table", () => {
    // La fecha va en dos renglones; el detalle, en otros dos, a otra altura.
    const small = { fontSize: 7 };
    const rows = [0, 1, 2].flatMap((i) => {
      const y = 100 + i * 36;
      return [
        textRun("01/02/2030", 50, y, small),
        textRun("10:11:12", 50, y + 8.6, small),
        textRun(`AVISO ${i}`, 130, y, small),
        textRun("PUESTO 9", 360, y, small),
        textRun("Un detalle que pasa por debajo del puesto", 130, y + 13.4, {
          ...small,
          width: 280,
        }),
      ];
    });
    const lines = [0, 1, 2].map((i) => hLine(92 + i * 36, 48, 550));
    const [table] = tables(readBlocks([page(rows, { rules: lines })]).pages[0]?.blocks ?? []);
    expect(table?.rows).toHaveLength(3);
    expect(table?.rows[0]?.height).toBeCloseTo(36);
    expect(table?.rows[0]?.cells.map((c) => c.paragraphs.map(textOfParagraph))).toEqual([
      ["01/02/2030 10:11:12"],
      ["AVISO 0\tPUESTO 9", "Un detalle que pasa por debajo del puesto"],
    ]);
    expect(table?.rows[1]?.cells[0]?.borders.top).toBe("000000");
  });

  it("text wider than its cell takes the empty one beside it", () => {
    const xs = [50, 80, 120, 200];
    const fill = (x: number, width: number) => ({
      bbox: { x, y: 100, width, height: 20 },
      color: "#dddddd",
    });
    const rules = [hLine(100, 50, 200), hLine(120, 50, 200), hLine(140, 50, 200)];
    const sides = xs.map((x) => vLine(x, 120, 140));
    const cells = [
      textRun("RECURSO", 52, 113, { width: 40 }),
      textRun("TIPO", 122, 113),
      ...["a", "b", "c"].map((t, i) => textRun(t, (xs[i] ?? 0) + 4, 133)),
    ];
    const [table] = tables(
      readBlocks([
        page(cells, {
          rules: [...rules, ...sides],
          fills: [fill(50, 30), fill(80, 40), fill(120, 80)],
        }),
      ]).pages[0]?.blocks ?? [],
    );
    expect(table?.rows.map((r) => r.cells.map((c) => c.colSpan))).toEqual([
      [2, 1],
      [1, 1, 1],
    ]);
    expect(cellTexts(table as Table)[0]).toEqual(["RECURSO", "TIPO"]);
  });

  it("a wide line below does not change how the text above is aligned", () => {
    const body = [100, 124, 148].map((y) => full("uno dos tres cuatro cinco", y, 100, 350));
    const model = readBlocks([
      page([
        textRun("TITULO", 260, 60, { width: 30 }),
        ...body,
        textRun("fin.", 100, 172),
        textRun("un sello mas ancho que el texto", 40, 780, { width: 540, fontSize: 6 }),
      ]),
    ]);
    const [title, text] = paragraphs(model.pages[0]?.blocks ?? []);
    expect(title?.align).toBe("center");
    // A doble espacio sigue siendo un solo párrafo.
    expect(text?.align).toBe("both");
    expect(text?.lineCount).toBe(4);
    expect(text?.zoneRight).toBeCloseTo(450);
  });

  it("the lines of a tilted scan are straightened with it", () => {
    const slope = 0.02;
    const words = Array.from({ length: 30 }, (_, i) => {
      const x = 60 + (i % 5) * 40;
      return ocrWord("palabra", x, 100 + Math.floor(i / 5) * 20 + slope * x);
    });
    const at = (y: number) => y + slope * 300; // la altura en el medio de la línea
    const rules = [90, 110].map((y) => hLine(at(y), 50, 550));
    const [first] = readBlocks([page([], { rules }, { ocrWords: words })]).pages;
    const found = first?.rules.map((r) => r.y) ?? [];
    // La primera pasa por encima del primer renglón, que quedó en 100.
    expect(found).toHaveLength(2);
    expect(found[0]).toBeCloseTo(90, 0);
  });

  it("a row without vertical rules keeps the columns of the row above", () => {
    const xs = [50, 150, 250, 350];
    const rules = [100, 120, 160].map((y) => hLine(y, 50, 350));
    const cells = [
      ...["Movil", "Desde", "Hasta"].map((t, i) => textRun(t, (xs[i] ?? 0) + 4, 113)),
      textRun("A1", 54, 134),
      ...[154, 254].map((x) => textRun("01/02/2030", x, 134)),
      textRun("unidad", 54, 144, { fontSize: 7 }),
      ...[154, 254].map((x) => textRun("10:11", x, 147)),
    ];
    const sides = [50, 350].map((x) => vLine(x, 100, 160));
    const inner = [150, 250].map((x) => vLine(x, 100, 120));
    const model = readBlocks([page(cells, { rules: [...rules, ...sides, ...inner] })]);
    const [table] = tables(model.pages[0]?.blocks ?? []);
    expect(cellTexts(table as Table)).toEqual([
      ["Movil", "Desde", "Hasta"],
      ["A1 unidad", "01/02/2030 10:11", "01/02/2030 10:11"],
    ]);
    expect(table?.rows[1]?.cells[0]?.borders.right).toBeUndefined();
  });

  it("a list of short labels is not a paragraph", () => {
    const labels = ["Alarma:", "Comentario: x", "Seguimiento No", "Etiqueta: AMB", "VG: No"];
    const model = readBlocks([
      page([
        full("un renglon ancho arriba", 60),
        ...labels.map((text, i) => textRun(text, 100, 120 + i * 14)),
      ]),
    ]);
    const found = paragraphs(model.pages[0]?.blocks ?? []).map(textOfParagraph);
    expect(found.slice(1)).toEqual(labels);
  });

  it("a line at the very bottom of the page is placed apart from the body", () => {
    const model = readBlocks([
      page([full("cuerpo del texto", 100), textRun("Impreso por uno", 60, 790)]),
    ]);
    expect(paragraphs(model.pages[0]?.blocks ?? []).map(textOfParagraph)).toEqual([
      "cuerpo del texto",
    ]);
    const [text] = model.pages[0]?.texts ?? [];
    expect(text?.angle).toBe(0);
    expect(text?.spans.map((s) => s.text)).toEqual(["Impreso por uno"]);
    expect((text?.centerX ?? 0) - (text?.length ?? 0) / 2).toBeCloseTo(60);

    // Si el texto llega seguido hasta abajo, es el cuerpo.
    const running = readBlocks([
      page(Array.from({ length: 5 }, (_, i) => full(`renglon numero ${i}`, 730 + i * 13))),
    ]);
    expect(running.pages[0]?.texts).toEqual([]);
  });

  it("a value written over a dotted line takes the place of its dots", () => {
    const label = "Nombre: ";
    const model = readBlocks([
      page([
        textRun(label + ".".repeat(80), 50, 200, { width: 260 }),
        textRun("Un Dato", 120, 195.5),
        textRun("otro renglon", 50, 230),
      ]),
    ]);
    const found = paragraphs(model.pages[0]?.blocks ?? []).map(textOfParagraph);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^Nombre: \.+ ?Un Dato ?\.+$/);
    expect(found[0]?.length).toBeLessThan(label.length + 80);
    // Cada línea de puntos es su propio párrafo.
    const form = [200, 214, 228].map((y) => textRun(label + ".".repeat(80), 50, y, { width: 260 }));
    const lines = readBlocks([page(form)]).pages[0]?.blocks ?? [];
    expect(paragraphs(lines)).toHaveLength(3);
    // Un dato sobre el rótulo no toca los puntos.
    const over = readBlocks([
      page([textRun(label + ".".repeat(80), 50, 200, { width: 260 }), textRun("x", 55, 195)]),
    ]);
    expect(paragraphs(over.pages[0]?.blocks ?? [])).toHaveLength(2);
  });

  it("a one column frame with interleaved lines finds its columns", () => {
    const rowsAt = [110, 150];
    const runs = rowsAt.flatMap((y) => [
      textRun("01/02/2030", 54, y),
      textRun("INICIO", 150, y),
      textRun("puesto 1", 300, y),
      textRun("10:11:12", 54, y + 11),
      textRun("un detalle largo", 150, y + 15),
    ]);
    const rules = [
      ...[95, 135, 175].map((y) => hLine(y, 50, 450)),
      ...[50, 450].map((x) => vLine(x, 95, 175)),
    ];
    const [table] = tables(readBlocks([page(runs, { rules })]).pages[0]?.blocks ?? []);
    expect(cellTexts(table as Table)).toEqual([
      ["01/02/2030 10:11:12", "INICIO un detalle largo", "puesto 1"],
      ["01/02/2030 10:11:12", "INICIO un detalle largo", "puesto 1"],
    ]);
  });

  it("close lines of a scan are one border", () => {
    // La segunda línea de arriba y la segunda del medio son la misma, leída dos veces.
    const rules = [
      ...[100, 106, 130, 160].map((y) => hLine(y, 50, 350)),
      ...[50, 200, 206, 350].map((x) => vLine(x, 100, 160)),
    ];
    const texts = ["uno", "dos", "tres", "cuatro"];
    const at = (i: number) => [60 + (i % 2) * 160, 122 + Math.floor(i / 2) * 30] as const;
    const scan = page([], { rules }, { ocrWords: texts.map((t, i) => ocrWord(t, ...at(i))) });
    const digital = page(
      texts.map((t, i) => textRun(t, ...at(i))),
      { rules },
    );
    const size = (input: typeof scan) => {
      const table = tables(readBlocks([input]).pages[0]?.blocks ?? [])[0] as Table;
      return [table.rows.length, table.edges.length - 1];
    };
    expect(size(scan)).toEqual([2, 2]);
    expect(size(digital)).toEqual([3, 3]);
  });

  it("text that starts left of its cell is kept", () => {
    // La última fila no tiene líneas verticales y su primer dato sale por la izquierda.
    const xs = [50, 150, 250, 350];
    const rules = [
      ...[100, 120, 140].map((y) => hLine(y, 50, 350)),
      ...[50, 350].map((x) => vLine(x, 100, 140)),
      ...[150, 250].map((x) => vLine(x, 100, 120)),
    ];
    for (const x of [52, 49.5, 48, 45]) {
      const runs = [
        ...["uno", "dos", "tres"].map((t, i) => textRun(t, (xs[i] ?? 0) + 4, 113)),
        textRun("APELLIDO", x, 133),
        textRun("30111222", 154, 133),
        textRun("OTRO", 254, 133),
      ];
      const text = buildTextFromPages([page(runs, { rules })]);
      for (const run of runs) expect(text.split(run.text), `x=${x}`).toHaveLength(2);
    }
  });

  it("codes and zero padded numbers that differ are not a repeated line", () => {
    const same = (values: ReadonlyArray<string>) =>
      readBlocks(
        values.map((value, i) =>
          page(
            [textRun(`cuerpo ${"abcd"[i] ?? ""}`, 100, 400), textRun(`Legajo ${value}`, 100, 740)],
            { pageIndex: i },
          ),
        ),
      );
    const codes = [1, 2, 3, 4].map((i) => `0001234567890123450${i}`);
    for (const values of [codes, ["7", "07", "007", "7"]]) {
      const model = same(values);
      expect(model.footer).toEqual([]);
      model.pages.forEach((p, i) => {
        expect(paragraphs(p.blocks).map(textOfParagraph)).toContain(`Legajo ${values[i] ?? ""}`);
      });
    }
    // El campo de Word no conserva los ceros: «001» queda en el cuerpo, como está escrito.
    expect(same(["001", "002", "003", "004"]).footer).toEqual([]);
  });

  it("a code that goes up on each sheet is not the page number", () => {
    for (const codes of [
      [4501, 4502, 4503, 4504].map((n) => `Comprobante 0001-0000${n}`),
      [1, 2, 3, 4].map((n) => `Codigo 20240000000${n}`),
      [45, 46, 47, 48].map((n) => `Folio ${n}`),
    ]) {
      const input = codes.map((code, i) =>
        page([textRun(`cuerpo ${"abcd"[i] ?? ""}`, 100, 400), textRun(code, 100, 740)], {
          pageIndex: i,
        }),
      );
      const text = buildTextFromPages(input);
      for (const code of codes) expect(text).toContain(code);
    }
  });

  it("a word inside a longer number is not taken as repeated", () => {
    const input = page(
      [textRun("Expediente 2021", 60, 100)],
      {},
      { ocrWords: [ocrWord("20", 300, 300), ocrWord("2021", 340, 300)] },
    );
    expect(buildTextFromPages([input])).toBe("Expediente 2021\r\n\r\n20\r\n");
  });
});
