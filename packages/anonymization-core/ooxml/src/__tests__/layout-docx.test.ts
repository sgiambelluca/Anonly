import { describe, expect, it } from "vitest";

import { buildDocxFromPages } from "../layout/docx/build.js";

import {
  elements,
  grid,
  hLine,
  page,
  part,
  parts,
  PNG,
  tablePage,
  textOf,
  textRun,
  vLine,
  wordText,
} from "./fixtures/layout-fixtures.js";

const attr = (node: { attrs: string[] } | undefined, name: string): string | undefined => {
  const at = node?.attrs.indexOf(name) ?? -1;
  return at < 0 ? undefined : node?.attrs[at + 1];
};

describe("OOXML — unit: el Word de las páginas", () => {
  it("each page size gets its own section and page break", async () => {
    const landscape = { width: 800, height: 600 };
    const docx = await buildDocxFromPages([
      page([textRun("uno", 100, 100)]),
      page([textRun("dos", 100, 100)]),
      page([textRun("tres", 100, 100)], landscape),
    ]);
    const document = await part(docx, "word/document.xml");
    expect(elements(document, "w:sectPr")).toHaveLength(2);
    expect(elements(document, "w:pgSz").map((n) => attr(n, "w:w"))).toEqual(["12000", "16000"]);
    expect(elements(document, "w:br").filter((n) => attr(n, "w:type") === "page")).toHaveLength(1);
    expect(wordText(document)).toBe("uno\ndos\ntres");
  });

  it("images, drawings and rotated text keep their place", async () => {
    const docx = await buildDocxFromPages([
      page(
        [textRun("cuerpo", 100, 100), textRun("margen", 570, 300, { angle: 270, width: 10 })],
        {
          images: [{ bbox: { x: 100, y: 200, width: 50, height: 40 }, image: PNG }],
          drawings: [{ x: 300, y: 400, width: 20, height: 30 }],
        },
        { drawingImages: [{ ...PNG, format: "jpeg" }] },
      ),
    ]);
    const document = await part(docx, "word/document.xml");
    const offsets = elements(document, "wp:posOffset").map((n) => Number(n.kids[0]));
    expect(offsets.slice(0, 4)).toEqual([100, 200, 300, 400].map((v) => v * 12700));
    expect(elements(document, "wp:anchor").every((n) => attr(n, "behindDoc") === "1")).toBe(true);
    // Un cuarto de vuelta es texto vertical; otro ángulo gira el cuadro.
    expect(attr(elements(document, "wps:bodyPr")[0], "vert")).toBe("vert270");
    expect(attr(elements(document, "a:xfrm")[2], "rot")).toBeUndefined();
    const tilted = await buildDocxFromPages([
      page([textRun("uno", 100, 100), textRun("dos", 100, 200, { angle: 45 })]),
    ]);
    const xml = await part(tilted, "word/document.xml");
    expect(attr(elements(xml, "a:xfrm")[0], "rot")).toBe(String(45 * 60000));
    expect(attr(elements(xml, "wps:bodyPr")[0], "vert")).toBeUndefined();
    expect(wordText(document)).toContain("margen");
    const names = [...(await parts(docx)).keys()];
    expect(names).toContain("word/media/image1.png");
    expect(names).toContain("word/media/image2.jpeg");
  });

  it("the Word carries no author, date or file name", async () => {
    const all = await parts(await buildDocxFromPages([page([textRun("x", 100, 100)])]));
    expect(all.has("docProps/core.xml")).toBe(false);
    expect(all.get("docProps/app.xml")).toMatch(
      /<Application>Anonly<\/Application><\/Properties>$/,
    );
    for (const xml of all.values()) {
      expect(xml).not.toMatch(/creator|lastModifiedBy|dcterms|w:author|w:date|Template/);
    }
  });

  it("text is narrowed to take the same width as on the page", async () => {
    // 20 letras de Courier New en cuerpo 11,3: 135,6 pt. Word escribe 11,5.
    const text = "interpuso recurso ex";
    const widthOf = async (width: number, fontName = "Courier New", fontSize = 11.3) => {
      const run = textRun(text, 100, 100, { width, fontName, fontFamily: "mono", fontSize });
      const document = await part(await buildDocxFromPages([page([run])]), "word/document.xml");
      return attr(elements(document, "w:w")[0], "w:val");
    };
    expect(await widthOf(135.6)).toBe("98");
    expect(await widthOf(135.6 * 0.9)).toBe("88");
    expect(await widthOf(120, "Courier New", 10)).toBeUndefined();
    // Consolas no está en la tabla: solo se compensa el redondeo del cuerpo.
    expect(await widthOf(80, "Consolas")).toBe("98");
    // Una medida imposible no deforma el texto.
    expect(await widthOf(20, "Courier New", 10)).toBeUndefined();
  });

  it("a paragraph is tightened to keep the lines it had on the page", async () => {
    // El último renglón va más apretado que los otros: a su ancho normal pasaría a un cuarto.
    const line = "uno dos tres cuatro cinco seis siete och";
    const courier = { fontName: "Courier New", fontFamily: "mono" } as const;
    const widths = async (last: string) => {
      const runs = [line, line, line, last].map((text, i) =>
        textRun(text, 100, 100 + i * 12, { ...courier, width: 240 }),
      );
      const document = await part(await buildDocxFromPages([page(runs)]), "word/document.xml");
      return attr(elements(document, "w:w")[0], "w:val");
    };
    const normal = Number((await widths(line)) ?? 100);
    expect(normal).toBeGreaterThan(97);
    expect(Number(await widths(`${line}o y`))).toBeLessThan(normal);
  });

  it("the text of a cell does not make its row taller", async () => {
    const heights = [100, 112, 124];
    const cells = [110, 122].flatMap((y) => [textRun("uno", 54, y), textRun("dos", 114, y)]);
    const rules = [
      ...heights.map((y) => hLine(y, 50, 170)),
      ...[50, 110, 170].map((x) => vLine(x, 100, 124)),
    ];
    const document = await part(
      await buildDocxFromPages([page(cells, { rules })]),
      "word/document.xml",
    );
    const rows = document.split("<w:tr>").slice(1);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const height = Number(/<w:trHeight w:val="(\d+)"/.exec(row)?.[1]);
      const [, before, line] =
        /<w:spacing w:before="(\d+)" w:after="0" w:line="(\d+)"/.exec(row) ?? [];
      // 12 puntos menos la línea del borde, en veinteavos de punto.
      expect(height).toBe(230);
      expect(Number(before) + Number(line)).toBeLessThanOrEqual(height - 9);
    }
  });

  it("a word wider than its cell is tightened and does not split", async () => {
    const cells = [textRun("EXPEDIENTES-2", 52, 113, { width: 56 }), textRun("b", 114, 113)];
    const rest = ["c", "d"].map((t, i) => textRun(t, 54 + i * 60, 133));
    const rules = [
      ...[100, 120, 140].map((y) => hLine(y, 50, 170)),
      ...[50, 110, 170].map((x) => vLine(x, 100, 140)),
    ];
    // El resto del documento usa letras de ancho normal: la palabra es la que va apretada.
    const body = [300, 320, 340].map((y) =>
      textRun("palabras de un texto comun", 100, y, { width: 119 }),
    );
    const document = await part(
      await buildDocxFromPages([page([...cells, ...rest, ...body], { rules })]),
      "word/document.xml",
    );
    const run = /<w:rPr>((?:(?!<w:rPr>).)*)<w:t [^>]*>EXPEDIENTES-2/.exec(document)?.[1] ?? "";
    const width = Number(/<w:w w:val="(\d+)"/.exec(run)?.[1] ?? 100);
    expect(width).toBeLessThan(88);
    expect(width).toBeGreaterThanOrEqual(60);
  });

  it("links become hyperlinks", async () => {
    const docx = await buildDocxFromPages([
      page([textRun("ver", 100, 100), textRun("el sitio", 120, 100), textRun("hoy", 170, 100)], {
        links: [
          { bbox: { x: 118, y: 90, width: 46, height: 14 }, url: "https://example.org/?a=1&b=2" },
        ],
      }),
    ]);
    const document = await part(docx, "word/document.xml");
    const link = elements(document, "w:hyperlink")[0];
    const rels = await part(docx, "word/_rels/document.xml.rels");
    const relation = elements(rels, "Relationship").find(
      (r) => attr(r, "Id") === attr(link, "r:id"),
    );
    expect(attr(relation, "Target")).toBe("https://example.org/?a=1&b=2");
    expect(attr(relation, "TargetMode")).toBe("External");
    expect(elements(document, "w:hyperlink")).toHaveLength(1);
  });

  it("two texts at the same height do not push down the rest of the page", async () => {
    // Un membrete a dos columnas con los renglones intercalados.
    const letterhead = [0, 1, 2].flatMap((i) => [
      textRun(`izquierda ${i}`, 60, 60 + i * 14),
      textRun(`derecha ${i}`, 400, 66 + i * 14),
    ]);
    const xml = await part(
      await buildDocxFromPages([page([...letterhead, textRun("cuerpo", 60, 200)])]),
      "word/document.xml",
    );
    // Los intercalados son las celdas de una fila: ocupan el alto de la fila.
    const rows = [...xml.matchAll(/<w:trHeight w:val="(\d+)"/g)].map((m) => Number(m[1]));
    expect(rows).toHaveLength(1);
    const flow = xml.replace(/<w:tbl>.*<\/w:tbl>/s, "");
    const spacing = [...flow.matchAll(/<w:spacing ([^>]*)\/>/g)].map((m) => m[1] ?? "");
    const value = (text: string, name: string) =>
      Number(new RegExp(`w:${name}="(\\d+)"`).exec(text)?.[1] ?? 0);
    const used =
      spacing.reduce((sum, s) => sum + value(s, "before") + value(s, "line"), rows[0] ?? 0) / 20;
    // Del primer renglón (52) al último (202).
    expect(used).toBeGreaterThan(140);
    expect(used).toBeLessThan(155);
  });

  it("the body starts below the header and keeps its place", async () => {
    // Una página tiene algo más arriba que el encabezado: el margen no puede salir de ahí.
    const sheets = [0, 1, 2].map((i) =>
      page(
        [
          textRun("Expediente 12", 100, 80),
          textRun(`cuerpo ${"abc"[i]}`, 100, 150),
          ...(i === 2 ? [textRun("nota suelta", 300, 20)] : []),
        ],
        { pageIndex: i },
      ),
    );
    const document = await part(await buildDocxFromPages(sheets), "word/document.xml");
    const [before = 0] = [...document.matchAll(/w:before="(\d+)"/g)].map((m) => Number(m[1]));
    // Del pie del encabezado (82) a la primera línea del cuerpo (142), en veinteavos de punto.
    expect(before).toBeGreaterThan(50 * 20);
    expect(before).toBeLessThanOrEqual(62 * 20);
  });

  it("header, footer, headings, columns and fonts are written", async () => {
    const pages = [0, 1, 2].map((i) =>
      page(
        [
          ...(i === 0 ? [] : [textRun("Informe", 60, 40)]),
          ...(i === 0 ? [] : [textRun(`${i + 1}`, 300, 780)]),
          ...(i === 0
            ? [textRun("Portada", 60, 100, { fontSize: 22, fontName: "TimesNewRomanPSMT" })]
            : []),
          ...Array.from({ length: 9 }, (_, n) => [
            textRun(`uno ${n} dos tres cuatro`, 60, 200 + n * 12, { width: 220, fontName: "Rara" }),
            textRun(`cinco ${n} seis siete ocho`, 320, 200 + n * 12, {
              width: 220,
              fontFamily: "mono",
              fontName: "Otra",
            }),
          ]).flat(),
        ],
        { pageIndex: i },
      ),
    );
    const more = [
      ...pages,
      ...[3, 4].map((i) =>
        page([textRun("Informe", 60, 40), textRun(`${i + 1}`, 300, 780)], { pageIndex: i }),
      ),
    ];
    const docx = await buildDocxFromPages(more);
    const document = await part(docx, "word/document.xml");
    expect(await part(docx, "word/header1.xml")).toContain("Informe");
    expect(await part(docx, "word/footer1.xml")).toContain('w:instr=" PAGE "');
    expect(elements(document, "w:titlePg")).toHaveLength(1);
    expect(elements(document, "w:pStyle").map((n) => attr(n, "w:val"))).toContain("Heading1");
    expect(elements(document, "w:cols").filter((n) => attr(n, "w:num") === "2")).toHaveLength(3);
    const fonts = new Set(elements(document, "w:rFonts").map((n) => attr(n, "w:ascii")));
    expect([...fonts].sort()).toEqual(["Arial", "Courier New", "Times New Roman"]);
  });

  it("tables are written with fixed width, merges and borders only on rules", async () => {
    const base = tablePage([
      ["a", "b"],
      ["c", "d"],
    ]);
    const docx = await buildDocxFromPages([
      {
        ...base,
        layout: {
          ...base.layout,
          rules: [...base.layout.rules, hLine(300, 10, 20)],
          fills: [{ bbox: { x: 50, y: 100, width: 150, height: 20 }, color: "#00ff00" }],
        },
      },
    ]);
    const document = await part(docx, "word/document.xml");
    expect(elements(document, "w:tblLayout").map((n) => attr(n, "w:type"))).toEqual(["fixed"]);
    expect(elements(document, "w:gridCol")).toHaveLength(2);
    expect(attr(elements(document, "w:shd")[0], "w:fill")).toBe("00ff00");
    expect(wordText(document)).toBe("a\nb\nc\nd");
  });

  it("a text close to the bottom of the page does not open another page", async () => {
    // El último renglón termina a 20 pt del borde de abajo.
    const lines = Array.from({ length: 50 }, (_, i) => textRun(`renglon ${i}`, 60, 60 + i * 14.6));
    const document = await part(await buildDocxFromPages([page(lines)]), "word/document.xml");
    const sum = (name: string): number =>
      [...document.matchAll(new RegExp(`w:${name}="(\\d+)"`, "g"))].reduce(
        (total, m) => total + Number(m[1]),
        0,
      );
    const margins = elements(document, "w:pgMar")[0];
    const room = 800 * 20 - Number(attr(margins, "w:top")) - Number(attr(margins, "w:bottom"));
    expect(sum("before") + sum("line")).toBeLessThanOrEqual(room);
  });

  it("the lines that are not part of a table are drawn", async () => {
    const docx = await buildDocxFromPages([
      page([textRun("cuerpo", 100, 100)], { rules: [hLine(150, 100, 500), vLine(90, 80, 300)] }),
    ]);
    const document = await part(docx, "word/document.xml");
    expect(elements(document, "a:prstGeom").map((n) => attr(n, "prst"))).toEqual(["line", "line"]);
  });

  it("a table over sixty three columns is written as tabbed lines", async () => {
    const xs = Array.from({ length: 71 }, (_, i) => 20 + i * 8);
    const cells = xs
      .slice(0, 70)
      .map((x, i) => textRun(String(i % 10), x + 2, 112, { fontSize: 6 }));
    const wide = page(cells, { rules: grid(xs, [100, 120, 140]) });
    const document = await part(await buildDocxFromPages([wide]), "word/document.xml");
    expect(elements(document, "w:tbl")).toEqual([]);
    const written = elements(document, "w:t").map(textOf);
    expect(written.join("")).toBe(cells.map((c) => c.text).join(""));
    // Las tabulaciones de los renglones, sin las que definen dónde paran.
    expect(elements(document, "w:tab").filter((n) => n.attrs.length === 0)).toHaveLength(69);
    const narrow = page(cells.slice(0, 63), { rules: grid(xs.slice(0, 64), [100, 120, 140]) });
    const table = await part(await buildDocxFromPages([narrow]), "word/document.xml");
    expect(elements(table, "w:gridCol")).toHaveLength(63);
  });

  it("a page over twenty two inches is limited to what Word opens", async () => {
    const huge = page([textRun("plano", 100, 100), textRun("borde", 2900, 2300)], {
      width: 3000,
      height: 2400,
    });
    const document = await part(await buildDocxFromPages([huge]), "word/document.xml");
    const size = elements(document, "w:pgSz")[0];
    expect([attr(size, "w:w"), attr(size, "w:h")]).toEqual(["31680", "31680"]);
    const margins = elements(document, "w:pgMar")[0];
    for (const side of ["w:left", "w:right", "w:top", "w:bottom"]) {
      expect(Number(attr(margins, side))).toBeGreaterThanOrEqual(0);
      expect(Number(attr(margins, side))).toBeLessThanOrEqual(31680 / 2);
    }
    expect(wordText(document)).toContain("borde");
  });
});
