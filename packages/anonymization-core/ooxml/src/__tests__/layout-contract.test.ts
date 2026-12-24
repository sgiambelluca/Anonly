import { describe, expect, it } from "vitest";

import { buildDocxFromPages } from "../layout/docx/build.js";
import { buildMarkdownFromPages } from "../layout/markdown.js";
import { buildTextFromPages } from "../layout/plain-text.js";
import { buildPptxFromPages } from "../layout/pptx/build.js";
import { buildXlsxFromPages } from "../layout/xlsx.js";
import { parseXml } from "../xml.js";
import { readZip } from "../zip.js";

import {
  elements,
  grid,
  hLine,
  ocrWord,
  page,
  part,
  parts,
  PNG,
  tableRuns,
  textRun,
  vLine,
  wordText,
} from "./fixtures/layout-fixtures.js";

/** Varias páginas con de todo, y una marca única en cada texto. */
function mixedPages() {
  const marks: string[] = [];
  const mark = (): string => {
    const id = `marca${String(marks.length).padStart(3, "0")}x`;
    marks.push(id);
    return id;
  };
  const pages = [0, 1, 2, 3].map((i) =>
    page(
      [
        textRun("Informe inventado", 60, 40),
        textRun(`Hoja ${i + 1}`, 500, 770),
        textRun(mark(), 60, 90, { fontSize: 18, bold: true }),
        textRun(mark(), 60, 130),
        textRun(mark(), 200, 130),
        textRun(mark(), 60, 142),
        textRun(mark(), 560, 300, { angle: 90, width: 10 }),
        textRun(mark(), 55, 414),
        textRun(mark(), 205, 434),
        textRun(mark(), 60, 500),
        textRun(mark(), 300, 500),
        textRun(mark(), 60, 512),
        textRun(mark(), 300, 512),
        textRun(mark(), 60, 524),
        textRun(mark(), 300, 524),
      ],
      {
        pageIndex: i,
        rules: [...grid([50, 200, 350], [400, 420, 440]), hLine(144, 60, 100), vLine(580, 10, 20)],
        fills: [{ bbox: { x: 55, y: 180, width: 100, height: 20 }, color: "#ffee00" }],
        images: [{ bbox: { x: 400, y: 100, width: 50, height: 50 }, image: PNG }],
      },
    ),
  );
  return { pages, marks };
}

async function allText(bytes: ArrayBuffer): Promise<string> {
  let out = "";
  for (const [name, xml] of await parts(bytes)) {
    if (name.startsWith("word/") && name.endsWith(".xml") && !name.includes("styles")) {
      out += `${wordText(xml)}\n`;
    }
  }
  return out;
}

const count = (text: string, needle: string): number => text.split(needle).length - 1;

describe("OOXML — contract: de las páginas a un archivo", () => {
  it("every visible run ends up in the Word exactly once", async () => {
    const { pages, marks } = mixedPages();
    const text = await allText(await buildDocxFromPages(pages));
    for (const mark of marks) expect(count(text, mark), mark).toBe(1);
    expect(count(text, "Informe inventado")).toBe(1);
    expect(count(text, "Hoja ")).toBe(1);
  });

  it("the four writers are deterministic", async () => {
    const { pages } = mixedPages();
    const bytes = async (): Promise<number[][]> => [
      [...new Uint8Array(await buildDocxFromPages(pages))],
      [...new Uint8Array((await buildXlsxFromPages(pages, "single")).bytes)],
    ];
    expect(await bytes()).toEqual(await bytes());
    expect(buildMarkdownFromPages(pages)).toBe(buildMarkdownFromPages(pages));
    expect(buildTextFromPages(pages)).toBe(buildTextFromPages(pages));
  });

  it("the Word and the Excel are well-formed packages", async () => {
    const { pages } = mixedPages();
    const docx = await buildDocxFromPages(pages);
    const xlsx = (await buildXlsxFromPages(pages, "per-table")).bytes;
    for (const bytes of [docx, xlsx]) {
      const entries = await readZip(bytes);
      const names = new Set(entries.map((e) => e.name));
      expect(names.has("[Content_Types].xml")).toBe(true);
      expect(names.has("_rels/.rels")).toBe(true);
      for (const e of entries) {
        if (/\.(xml|rels)$/.test(e.name)) expect(() => parseXml(e.data)).not.toThrow();
      }
      // Cada parte tiene tipo, y cada relación interna apunta a algo que está.
      const types = await part(bytes, "[Content_Types].xml");
      for (const name of names) {
        const extension = name.split(".").pop() ?? "";
        expect(
          types.includes(`PartName="/${name}"`) || types.includes(`Extension="${extension}"`),
        ).toBe(true);
      }
      for (const [name, xml] of await parts(bytes)) {
        if (!name.endsWith(".rels")) continue;
        const base = name.replace(/_rels\/[^/]*\.rels$/, "");
        for (const rel of elements(xml, "Relationship")) {
          if (rel.attrs.includes("External")) continue;
          const target = rel.attrs[rel.attrs.indexOf("Target") + 1] ?? "";
          expect(names.has(`${base}${target}`), `${name} ${target}`).toBe(true);
        }
      }
    }
    const document = await part(docx, "word/document.xml");
    for (const cell of elements(document, "w:tc")) {
      const last = cell.kids[cell.kids.length - 1];
      expect(typeof last === "object" && last.name).toBe("w:p");
    }
    const body = elements(document, "w:body")[0]?.kids ?? [];
    const kinds = body.map((k) => (typeof k === "string" ? "" : k.name));
    expect(kinds.join(",")).not.toContain("w:tbl,w:tbl");
  });

  it("invalid XML characters are removed", async () => {
    const pages = [page([textRun("ho\u0001la\ud800 mundo\uffff 😀", 60, 100)])];
    const document = await part(await buildDocxFromPages(pages), "word/document.xml");
    expect(wordText(document)).toBe("hola mundo 😀");
    expect(buildTextFromPages(pages)).toBe("hola mundo 😀\r\n");
  });

  it("two thousand alternating lines stay under two seconds", () => {
    // Renglones pegados que van y vienen entre dos columnas.
    const lines = (count: number, overlapped: boolean) => {
      const runs = Array.from({ length: count }, (_, i) =>
        textRun(`palabra ${i}`, i % 2 ? 320 : 60, 50 + i * 11),
      );
      // Al final, dos renglones pisados que tapan el pasillo: se recorre todo y se descarta.
      if (overlapped) runs.push(textRun("x".repeat(100), 60, 50 + count * 11 - 5));
      return page(runs, { height: 100 + count * 11 });
    };
    // El segundo caso es el peor: con menos renglones, para que no dependa de la máquina.
    for (const input of [lines(2000, false), lines(1000, true)]) {
      const started = performance.now();
      buildTextFromPages([input]);
      expect(performance.now() - started).toBeLessThan(2000);
    }
  });

  it("a measure that is not a number does not reach the file", async () => {
    const pages = [
      page([textRun("sintamaño", 0, 0)], { width: 0, height: Number.NaN }),
      page(
        [
          textRun("perdido", Number.NaN, Number.NaN, { angle: Number.NaN }),
          textRun("infinito", 10, 100, { fontSize: Number.POSITIVE_INFINITY }),
          textRun("sano", 100, 200),
        ],
        {
          rules: [hLine(Number.NaN, 0, 10), vLine(5, 0, Number.POSITIVE_INFINITY)],
          fills: [{ bbox: { x: Number.NaN, y: 0, width: 5, height: 5 }, color: "#ff0000" }],
          images: [{ bbox: { x: 0, y: 0, width: Number.NaN, height: 5 }, image: PNG }],
          drawings: [{ x: Number.NaN, y: 0, width: 5, height: 5 }],
          links: [{ bbox: { x: Number.NaN, y: 0, width: 5, height: 5 }, url: "https://a.invalid" }],
        },
        { drawingImages: [PNG] },
      ),
      page(
        [],
        {},
        { ocrWords: ["muy", "bien", "leída"].map((w, i) => ocrWord(w, Number.NaN, 50 + i * 20)) },
      ),
    ];
    for (const build of [buildDocxFromPages, buildPptxFromPages]) {
      const written = await parts(await build(pages));
      for (const [name, xml] of written) {
        if (name.endsWith(".xml")) expect(xml, name).not.toMatch(/NaN|Infinity/);
      }
      const all = [...written.values()].join("");
      for (const text of ["sintamaño", "perdido", "infinito", "sano", "leída"]) {
        expect(all).toContain(text);
      }
    }
    const document = await part(await buildDocxFromPages(pages.slice(0, 1)), "word/document.xml");
    expect(document).toContain('<w:pgSz w:w="11900" w:h="16840"/>');
  });

  it("no text is lost on random tables", () => {
    let seed = 0;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let k = 1; k <= 300; k += 1) {
      seed = k * 7919;
      const xs = [50];
      for (let i = Math.floor(random() * 5); i >= 0; i -= 1) {
        xs.push((xs.at(-1) ?? 0) + 20 + random() * 110);
      }
      const ys = [100];
      for (let i = Math.floor(random() * 6); i >= 0; i -= 1) {
        ys.push((ys.at(-1) ?? 0) + 12 + random() * 30);
      }
      // Grillas a las que les faltan trazos, con textos que caen en cualquier lado.
      const rules = [
        ...ys.flatMap((y) =>
          xs.slice(1).flatMap((x, c) => (random() < 0.85 ? [hLine(y, xs[c] ?? 0, x)] : [])),
        ),
        ...xs.flatMap((x) =>
          ys.slice(1).flatMap((y, r) => (random() < 0.75 ? [vLine(x, ys[r] ?? 0, y)] : [])),
        ),
      ];
      const runs = Array.from({ length: 5 + Math.floor(random() * 40) }, (_, i) =>
        textRun(
          `k${String(i).padStart(3, "0")}z`,
          30 + random() * 450,
          random() < 0.7 ? 95 + random() * 200 : 40 + random() * 750,
          { fontSize: 6 + Math.floor(random() * 8), angle: random() < 0.05 ? 90 : 0 },
        ),
      );
      const text = buildTextFromPages([page(runs, { rules })]);
      for (const run of runs) expect(text.split(run.text), `página ${k}`).toHaveLength(2);
    }
  });

  it("fifty thousand rules on a page stay under two seconds", async () => {
    // Un plano: una trama densa de trazos cortos que se cruzan.
    const rules = Array.from({ length: 25000 }, (_, i) => [
      hLine(10 + (i % 700), 10 + (i % 500), 60 + (i % 500)),
      vLine(10 + (i % 550), 10 + (i % 700), 80 + (i % 700)),
    ]).flat();
    const runs = Array.from({ length: 2000 }, (_, i) =>
      textRun(`t${i}`, 20 + (i % 10) * 55, 20 + Math.floor(i / 10) * 3.8, { fontSize: 3 }),
    );
    const started = performance.now();
    await buildDocxFromPages([page([...runs, ...tableRuns([["a", "b"]])], { rules })]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
