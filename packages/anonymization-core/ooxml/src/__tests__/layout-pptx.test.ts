import type { LayoutPage } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { buildPptxFromPages } from "../layout/pptx/build.js";
import { getAttr, type XEl } from "../xml.js";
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
  textOf,
  textRun,
  vLine,
} from "./fixtures/layout-fixtures.js";

const EMU = 12700;
const marksIn = (pages: number) => {
  const marks: string[] = [];
  const mark = (): string => {
    const id = `marca${String(marks.length).padStart(3, "0")}x`;
    marks.push(id);
    return id;
  };
  const out = Array.from({ length: pages }, (_, i) =>
    page(
      [
        textRun("Informe inventado", 60, 40),
        textRun(`Hoja ${i + 1}`, 500, 770),
        textRun(mark(), 60, 90, { fontSize: 18, bold: true, color: "#112233" }),
        textRun(mark(), 60, 130, { italic: true }),
        textRun(mark(), 200, 130),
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
        links: [
          { bbox: { x: 55, y: 120, width: 90, height: 14 }, url: "https://ejemplo.test/a&b" },
        ],
      },
    ),
  );
  return { pages: out, marks };
};

const count = (text: string, needle: string): number => text.split(needle).length - 1;

async function slides(bytes: ArrayBuffer): Promise<string[]> {
  const all = await parts(bytes);
  return [...all.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]))
    .map((name) => all.get(name) ?? "");
}

const slideText = (xml: string): string => elements(xml, "a:t").map(textOf).join("\n");

const attr = (node: XEl | undefined, name: string): number =>
  Number(node ? getAttr(node, name) : Number.NaN);

/** La forma cuyo texto es `text`, con su posición en puntos. */
function shapeWith(xml: string, text: string) {
  const shape = elements(xml, "p:sp").find((sp) =>
    elementsOf(sp, "a:t").some((t) => textOf(t).includes(text)),
  );
  const [off] = elementsOf(shape, "a:off");
  const [ext] = elementsOf(shape, "a:ext");
  return {
    x: attr(off, "x") / EMU,
    y: attr(off, "y") / EMU,
    width: attr(ext, "cx") / EMU,
    height: attr(ext, "cy") / EMU,
  };
}

function elementsOf(node: XEl | undefined, name: string): XEl[] {
  if (!node) return [];
  const own = node.name === name ? [node] : [];
  return [
    ...own,
    ...node.kids.flatMap((kid) => (typeof kid === "string" ? [] : elementsOf(kid, name))),
  ];
}

describe("OOXML — contract: PowerPoint", () => {
  it("every visible run ends up in the PowerPoint exactly once", async () => {
    const { pages, marks } = marksIn(4);
    const all = (await slides(await buildPptxFromPages(pages))).map(slideText);
    expect(all).toHaveLength(4);
    for (const mark of marks) expect(count(all.join("\n"), mark), mark).toBe(1);
    // El encabezado y el pie van en cada diapositiva, con su número.
    all.forEach((text, i) => {
      expect(count(text, "Informe inventado")).toBe(1);
      expect(text).toContain(`${i + 1}`);
      expect(count(text, "Hoja ")).toBe(1);
    });

    const scanned = page(
      [],
      { images: [{ bbox: { x: 0, y: 0, width: 600, height: 800 }, image: PNG }], needsOcr: true },
      { ocrWords: [ocrWord("sueltas", 100, 400)] },
    );
    const [only] = await slides(await buildPptxFromPages([scanned]));
    expect(count(slideText(only ?? ""), "sueltas")).toBe(1);
    expect(only).toContain('<a:alpha val="0"/>');
  });

  it("the PowerPoint is a well-formed and deterministic package", async () => {
    const { pages } = marksIn(3);
    const bytes = await buildPptxFromPages(pages);
    expect(new Uint8Array(await buildPptxFromPages(pages))).toEqual(new Uint8Array(bytes));

    const entries = await readZip(bytes);
    const names = entries.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    const all = await parts(bytes);
    for (const [name, xml] of all) {
      if (name.endsWith(".xml") || name.endsWith(".rels")) elements(xml, "x");
    }

    // Toda parte tiene su tipo y alguien la nombra; todo destino existe.
    const types = await part(bytes, "[Content_Types].xml");
    const overrides = elements(types, "Override").map(
      (o) => getAttr(o, "PartName")?.slice(1) ?? "",
    );
    for (const name of overrides) expect(names).toContain(name);
    const referenced = new Set<string>();
    for (const [name, xml] of all) {
      if (!name.endsWith(".rels")) continue;
      const base = name.replace(/_rels\/(.*)\.rels$/, "$1");
      for (const rel of elements(xml, "Relationship")) {
        if (getAttr(rel, "TargetMode") === "External") continue;
        const target = new URL(getAttr(rel, "Target") ?? "", `zip:/${base}`).pathname.slice(1);
        expect(names).toContain(target);
        referenced.add(target);
      }
    }
    for (const name of names) {
      if (name === "[Content_Types].xml" || name.endsWith(".rels")) continue;
      expect(referenced, name).toContain(name);
      if (name.endsWith(".xml")) expect(overrides).toContain(name);
    }
    for (const needed of ["ppt/presentation.xml", "ppt/theme/theme1.xml"]) {
      expect(names).toContain(needed);
    }
    // La imagen repetida se guarda una sola vez.
    expect(names.filter((n) => n.startsWith("ppt/media/"))).toEqual(["ppt/media/image1.png"]);

    for (const slide of await slides(bytes)) {
      const ids = elements(slide, "p:cNvPr").map((n) => getAttr(n, "id"));
      expect(new Set(ids).size).toBe(ids.length);
      expect(slide).not.toMatch(/dc:creator|Author/);
    }

    const dirty = page([textRun('a\u0001b <c> & "d"', 60, 100)]);
    const [xml] = await slides(await buildPptxFromPages([dirty]));
    expect(slideText(xml ?? "")).toBe('ab <c> & "d"');
  });
});

describe("OOXML — unit: PowerPoint", () => {
  it("each block keeps its place on the slide", async () => {
    const one: LayoutPage = page(
      [
        textRun("Primera linea del parrafo que sigue en la otra y llega", 60, 200, { width: 480 }),
        textRun("hasta aqui", 60, 212),
        textRun("Segundo parrafo suelto", 60, 260),
        textRun("de costado", 560, 400, { angle: 90, width: 10 }),
      ],
      { images: [{ bbox: { x: 400, y: 600, width: 50, height: 40 }, image: PNG }] },
    );
    const [xml = ""] = await slides(await buildPptxFromPages([one]));
    const first = shapeWith(xml, "Primera linea");
    expect(first.x).toBeCloseTo(60, 0);
    expect(first.y).toBeCloseTo(200 - 12 * 0.8, 0);
    // Los renglones quedan partidos como en la página, sin ajuste de línea.
    expect(xml).toContain("<a:br/>");
    expect(xml).toContain('wrap="none"');
    expect(xml).toContain("<a:noAutofit/>");
    // Los dos párrafos de la columna van en un solo cuadro.
    expect(shapeWith(xml, "Segundo parrafo")).toEqual(first);

    const [picture] = elements(xml, "p:pic");
    const [off] = elementsOf(picture, "a:off");
    expect([attr(off, "x") / EMU, attr(off, "y") / EMU]).toEqual([400, 600]);
    const turned = elements(xml, "p:sp").find((sp) =>
      elementsOf(sp, "a:t").some((t) => textOf(t) === "de costado"),
    );
    expect(getAttr(elementsOf(turned, "a:xfrm")[0] as XEl, "rot")).toBe("5400000");
  });

  it("pages of another size are centered without distortion", async () => {
    const usual = page([textRun("Hoja comun", 60, 100)]);
    const wide = page([textRun("Hoja ancha", 60, 100)], {
      pageIndex: 2,
      width: 1200,
      height: 800,
      images: [{ bbox: { x: 0, y: 0, width: 1200, height: 800 }, image: PNG }],
    });
    const bytes = await buildPptxFromPages([usual, { ...usual }, wide]);
    const presentation = await part(bytes, "ppt/presentation.xml");
    const [size] = elements(presentation, "p:sldSz");
    expect([attr(size, "cx") / EMU, attr(size, "cy") / EMU]).toEqual([600, 800]);
    const [, , third = ""] = await slides(bytes);
    const [off] = elementsOf(elements(third, "p:pic")[0], "a:off");
    const [ext] = elementsOf(elements(third, "p:pic")[0], "a:ext");
    expect([attr(off, "x"), attr(off, "y") / EMU]).toEqual([0, 200]);
    expect([attr(ext, "cx") / EMU, attr(ext, "cy") / EMU]).toEqual([600, 400]);

    // Fuera de 1 a 56 pulgadas, se escala.
    const huge = await buildPptxFromPages([page([], { width: 8064, height: 4032 })]);
    const [limited] = elements(await part(huge, "ppt/presentation.xml"), "p:sldSz");
    expect([attr(limited, "cx") / EMU, attr(limited, "cy") / EMU]).toEqual([4032, 2016]);
    const tiny = await buildPptxFromPages([page([], { width: 36, height: 72 })]);
    const [grown] = elements(await part(tiny, "ppt/presentation.xml"), "p:sldSz");
    expect([attr(grown, "cx") / EMU, attr(grown, "cy") / EMU]).toEqual([72, 144]);
  });

  it("a ruled table becomes a slide table", async () => {
    const merged = page(
      [
        ...tableRuns([
          ["Titulo", ""],
          ["uno", "dos"],
          ["tres", "cuatro"],
        ]),
      ],
      {
        rules: [
          hLine(100, 50, 350),
          hLine(120, 50, 350),
          hLine(140, 200, 350),
          hLine(160, 50, 350),
          vLine(50, 100, 160),
          vLine(200, 120, 160),
          vLine(350, 100, 160),
        ],
        fills: [{ bbox: { x: 50, y: 100, width: 300, height: 20 }, color: "#eeeeee" }],
      },
    );
    const [xml = ""] = await slides(await buildPptxFromPages([merged]));
    expect(elements(xml, "a:tbl")).toHaveLength(1);
    expect(elements(xml, "a:gridCol").map((c) => attr(c, "w") / EMU)).toEqual([150, 150]);
    expect(elements(xml, "a:tr").map((r) => elementsOf(r, "a:tc").length)).toEqual([2, 2, 2]);
    expect(xml).toContain('<a:tc gridSpan="2">');
    expect(xml).toContain('<a:tc hMerge="1">');
    expect(xml).toContain('<a:tc rowSpan="2">');
    expect(xml).toContain('<a:tc vMerge="1">');
    expect(xml).toContain("eeeeee");
    expect(xml).toContain("<a:lnL");
    // El fondo de la celda no se dibuja además como rectángulo.
    expect(elements(xml, "p:cxnSp")).toHaveLength(0);
    expect(count(xml, "eeeeee")).toBe(2);

    // Sin líneas, un cuadro por celda.
    const unruled = page(
      tableRuns([
        ["a1", "b1"],
        ["a2", "b2"],
        ["a3", "b3"],
      ]),
      {
        fills: [{ bbox: { x: 0, y: 700, width: 20, height: 20 }, color: "#ff0000" }],
      },
    );
    const [loose = ""] = await slides(await buildPptxFromPages([unruled]));
    expect(elements(loose, "a:tbl")).toHaveLength(0);
    expect(elements(loose, "a:t").map(textOf)).toEqual(["a1", "b1", "a2", "b2", "a3", "b3"]);
    expect(loose).toContain("ff0000");
  });
});
