/**
 * Bordes del paquete que ningún caso de §14 recorre solo: todas las formas del
 * texto (símbolos, tabulaciones, párrafos anidados), los campos, los estilos
 * ocultos, los encabezados por tipo, las imágenes sin ubicar y los formatos
 * rotos. Mismo criterio que el resto: sin mocks y con datos inventados.
 */

import { ReplacementMode, type Word } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { alignDocx } from "../align-docx.js";
import { alignStreams, matchUnits } from "../align.js";
import { decodeAlignment, encodeAlignment } from "../alignment.js";
import { cleanDocx } from "../clean.js";
import { listMediaParts, matchImages } from "../images.js";
import { ValueIndex } from "../matcher.js";
import { normalizeChar, normalizeValue } from "../normalize.js";
import { DocxPackage } from "../package.js";
import { planDocxReplacements } from "../plan.js";
import { relativeTarget, resolveTarget } from "../rels.js";
import { readTextModel } from "../text-model.js";
import { verifyCleanDocx } from "../verify.js";
import { writeCleanDocx } from "../write.js";
import { readZip, writeZip } from "../zip.js";

import {
  buildDocx,
  emfBytes,
  para,
  pngBytes,
  recoderDouble,
  REL,
  run,
  SECT,
  utf8,
  W_NS,
  wordsOf,
} from "./fixtures/docx-fixtures.js";
import { cleanAndAlign, pageOf, partText, replacementOn } from "./fixtures/helpers.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

describe("OOXML — bordes", () => {
  it("cleans hidden styles, live fields, simple fields, data bindings, notes and headers by type", async () => {
    const styles = `${XML}<w:styles ${W_NS}><w:style w:type="character" w:styleId="Oculto"><w:rPr><w:vanish/></w:rPr></w:style><w:style w:type="character" w:styleId="Hijo"><w:basedOn w:val="Oculto"/></w:style><w:style w:type="paragraph" w:styleId="ParrOculto"><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;
    const original = await buildDocx({
      styles,
      settings: `${XML}<w:settings ${W_NS}><w:evenAndOddHeaders/><w:trackRevisions/><w:zoom w:percent="100"/></w:settings>`,
      body:
        para(
          '<w:r><w:rPr><w:rStyle w:val="Hijo"/></w:rPr><w:t>oculto-por-estilo</w:t></w:r>',
          '<w:r><w:rPr><w:rStyle w:val="Hijo"/><w:vanish w:val="0"/></w:rPr><w:t>visible-explicito</w:t></w:r>',
        ) +
        `<w:p><w:pPr><w:pStyle w:val="ParrOculto"/></w:pPr><w:r><w:t>parrafo-oculto</w:t></w:r></w:p>` +
        `<w:sdt><w:sdtPr><w:dataBinding w:xpath="/x"/><w:placeholder><w:docPart w:val="x"/></w:placeholder></w:sdtPr><w:sdtContent><w:p><w:r><w:t>contenido</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
        para(
          '<w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>3</w:t></w:r></w:fldSimple>',
          '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF x </w:instrText></w:r><w:r><w:t>sin-separador</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
        ) +
        para(
          '<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:endnoteReference w:id="3"/></w:r>',
        ) +
        `<w:sectPr><w:headerReference w:type="default" r:id="rIdA"/><w:headerReference w:type="even" r:id="rIdB"/><w:headerReference w:type="first" r:id="rIdC"/><w:footerReference w:type="default" r:id="rIdD"/><w:titlePg/></w:sectPr>`,
      rels:
        `<Relationship Id="rIdA" Type="${REL}/header" Target="h1.xml"/><Relationship Id="rIdB" Type="${REL}/header" Target="h2.xml"/><Relationship Id="rIdC" Type="${REL}/header" Target="h3.xml"/><Relationship Id="rIdD" Type="${REL}/footer" Target="f1.xml"/>` +
        `<Relationship Id="rIdN" Type="${REL}/footnotes" Target="fn.xml"/><Relationship Id="rIdE" Type="${REL}/endnotes" Target="en.xml"/>`,
      extra: [
        {
          name: "word/h1.xml",
          data: utf8(`${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>h-default</w:t></w:r></w:p></w:hdr>`),
        },
        {
          name: "word/h2.xml",
          data: utf8(`${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>h-even</w:t></w:r></w:p></w:hdr>`),
        },
        {
          name: "word/h3.xml",
          data: utf8(`${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>h-first</w:t></w:r></w:p></w:hdr>`),
        },
        {
          name: "word/f1.xml",
          data: utf8(`${XML}<w:ftr ${W_NS}><w:p><w:r><w:t>pie</w:t></w:r></w:p></w:ftr>`),
        },
        {
          name: "word/fn.xml",
          data: utf8(
            `${XML}<w:footnotes ${W_NS}><w:footnote w:id="1"><w:p><w:r><w:t>nota-uno</w:t></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:t>nota-dos</w:t></w:r></w:p></w:footnote></w:footnotes>`,
          ),
        },
        {
          name: "word/en.xml",
          data: utf8(
            `${XML}<w:endnotes ${W_NS}><w:endnote w:id="3"><w:p><w:r><w:t>fin-tres</w:t></w:r></w:p></w:endnote><w:endnote w:id="4"><w:p><w:r><w:t>fin-cuatro</w:t></w:r></w:p></w:endnote></w:endnotes>`,
          ),
        },
      ],
    });
    const result = await cleanDocx(original, recoderDouble().recoder);
    const doc = (await partText(result.package, "word/document.xml")) ?? "";
    expect(doc).not.toMatch(/oculto-por-estilo|parrafo-oculto|dataBinding|placeholder|REF x/);
    expect(doc).toContain("visible-explicito");
    expect(doc).toContain("NUMPAGES");
    expect(doc).not.toContain("sin-separador");
    expect(await partText(result.package, "word/h2.xml")).toContain("h-even");
    expect(await partText(result.package, "word/h3.xml")).toContain("h-first");
    expect(await partText(result.package, "word/fn.xml")).not.toContain("nota-dos");
    expect(await partText(result.package, "word/en.xml")).not.toContain("fin-cuatro");
    expect(await partText(result.package, "word/settings.xml")).not.toContain("trackRevisions");
  });

  it("reads symbols, tabs, hyphens and nested paragraphs and keeps their places", async () => {
    const original = await buildDocx({
      body:
        `<w:p><w:r><w:t>uno</w:t><w:tab/><w:t>dos</w:t><w:noBreakHyphen/><w:t>tres</w:t><w:softHyphen/><w:sym w:font="Symbol" w:char="F0B7"/><w:t>fin</w:t></w:r></w:p>` +
        `<w:p><w:r><w:t>antes </w:t></w:r><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:tbl><w:tr><w:tc><w:p><w:r><w:t>celda interna</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:txbxContent></v:textbox></v:shape></w:pict></w:r><w:r><w:t>después</w:t></w:r></w:p>` +
        `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>celda cuerpo</w:t></w:r></w:p></w:tc></w:tr></w:tbl>${SECT}`,
    });
    const clean = await cleanDocx(original, recoderDouble().recoder);
    const model = readTextModel(await DocxPackage.open(clean.package));
    const text = String.fromCharCode(...model.chars);
    expect(text).toContain("unodos-tres");
    expect(model.paras.map((p) => p.label)).toContain("Celda");
    expect(model.paras.map((p) => p.label)).toContain("Cuadro de texto");
    expect(model.rawLength).toBeGreaterThan(20);
    const aligned = await alignDocx(clean.package, [wordsOf("uno dos tres")]);
    expect(aligned.unseenPieces.length).toBeGreaterThan(0);
  });

  it("writes a replacement that starts on a hyphen and spans a special slot", async () => {
    const original = await buildDocx({
      body: `<w:p><w:r><w:t xml:space="preserve">Cod </w:t><w:t>AB</w:t><w:noBreakHyphen/><w:t>12</w:t><w:tab/><w:t>fin</w:t></w:r></w:p>${SECT}`,
    });
    const { clean, alignment, words } = await cleanAndAlign(original, "Cod AB-12 fin");
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [
        replacementOn(words, 1, 1, "AB-12", "[COD-01]"),
        replacementOn(words, 2, 1, "fin", "", ReplacementMode.Redact),
      ],
    });
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain("[COD-01]");
    expect(text).not.toContain("noBreakHyphen");
    expect(text).toContain("███");
  });

  it("drops a drawing whose image cannot be kept and tolerates unknown relations", async () => {
    const drawing = (rid: string, rect = ""): string =>
      `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="x"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${rid}" r:link="rIdExt"/>${rect}</pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const original = await buildDocx({
      body:
        para(
          run("texto"),
          drawing("rIdBad"),
          drawing("rIdEmf", '<a:srcRect l="1000"/>'),
          drawing("rIdMissing"),
          drawing("rIdNeg", '<a:srcRect l="-5000" r="200000"/>'),
        ) + SECT,
      rels:
        `<Relationship Id="rIdBad" Type="${REL}/image" Target="media/bad.bin"/><Relationship Id="rIdEmf" Type="${REL}/image" Target="media/v.emf"/>` +
        `<Relationship Id="rIdNeg" Type="${REL}/image" Target="media/n.png"/><Relationship Id="rIdExt" Type="${REL}/image" Target="http://x.example/i.png" TargetMode="External"/>` +
        `<Relationship Id="rIdMissing" Type="${REL}/image" Target="media/nope.png"/>`,
      extra: [
        { name: "word/media/bad.bin", data: Uint8Array.from([1, 2, 3]) },
        { name: "word/media/v.emf", data: emfBytes() },
        { name: "word/media/n.png", data: pngBytes(8, 8) },
      ],
    });
    const failing = { recode: () => Promise.reject(new Error("no decodifica")) };
    const result = await cleanDocx(original, failing);
    const doc = (await partText(result.package, "word/document.xml")) ?? "";
    expect(doc).not.toContain("w:drawing");
    expect(doc).toContain("texto");
    expect((await readZip(result.package)).some((e) => e.name.startsWith("word/media/"))).toBe(
      false,
    );
  });

  it("charts and diagrams keep their parts and lose the embedded workbook", async () => {
    const original = await buildDocx({
      body:
        para(
          `<w:r><w:drawing><wp:inline><a:graphic><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
        ) + SECT,
      rels: `<Relationship Id="rIdChart" Type="${REL}/chart" Target="charts/chart1.xml"/>`,
      extra: [
        {
          name: "word/charts/chart1.xml",
          data: utf8(
            `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:v>Serie</c:v><c:externalData r:id="rIdX"/></c:chartSpace>`,
          ),
        },
        {
          name: "word/charts/_rels/chart1.xml.rels",
          data: utf8(
            `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdX" Type="${REL}/package" Target="../embeddings/book.xlsx"/></Relationships>`,
          ),
        },
        { name: "word/embeddings/book.xlsx", data: Uint8Array.from([1]) },
      ],
    });
    const result = await cleanDocx(original, recoderDouble().recoder);
    const names = (await readZip(result.package)).map((e) => e.name);
    expect(names).toContain("word/charts/chart1.xml");
    expect(names.some((n) => n.includes("embeddings"))).toBe(false);
    expect(await partText(result.package, "word/charts/chart1.xml")).not.toContain("externalData");
    expect(await verifyCleanDocx(result.package, [])).toEqual({ ok: true });
  });

  it("the aligner copes with empty, repeated and unmatched streams", () => {
    const enc = (s: string): Uint16Array => Uint16Array.from(Array.from(s, (c) => c.charCodeAt(0)));
    const flags = (n: number): Uint8Array => new Uint8Array(n).fill(1);
    expect(alignStreams(enc(""), flags(0), enc("abc"), flags(3))).toEqual(
      Int32Array.from([-1, -1, -1]),
    );
    const repeated = "lorem ".repeat(300).replace(/ /g, "");
    expect(
      alignStreams(
        enc(repeated),
        flags(repeated.length),
        enc(repeated),
        flags(repeated.length),
      ).filter((x) => x >= 0).length,
    ).toBeGreaterThan(0);
    const a = enc("hola mundo cruel".replace(/ /g, ""));
    const b = enc("hola mundo duro".replace(/ /g, ""));
    expect(alignStreams(a, flags(a.length), b, flags(b.length)).some((x) => x >= 0)).toBe(true);
    const lost = Int32Array.from([-1, -1, -1, -1, -1]);
    matchUnits(
      [
        { s0: 0, s1: 2 },
        { s0: 0, s1: 5 },
      ],
      enc("abcde"),
      enc("zzzzz"),
      lost,
    );
    expect([...lost]).toEqual([-1, -1, -1, -1, -1]);
    matchUnits([], enc("a"), enc("a"), Int32Array.from([-1]));
  });

  it("the value index handles surrogate pairs, marks, punctuation values and overlaps", () => {
    const index = new ValueIndex([
      { original: "(011) 4555-1234", replacement: "[TEL]" },
      { original: "Zoë Müller", replacement: "[P]" },
      { original: "😀 ok", replacement: "[E]" },
      { original: "!!!", replacement: "[X]" },
      { original: "", replacement: "[V]" },
      { original: "Ana", replacement: "[A]" },
      { original: "Ana María", replacement: "[AM]" },
    ]);
    expect(index.size).toBeGreaterThan(3);
    const text = "Llamar al (011) 4555-1234 o a Zoë Müller 😀 ok y Ana María o Ana";
    const found = index.find(text).map((m) => [text.slice(m.start, m.end), m.replacement]);
    expect(found).toEqual(
      expect.arrayContaining([
        ["Zoë Müller", "[P]"],
        ["Ana María", "[AM]"],
        ["Ana", "[A]"],
      ]),
    );
    expect(index.find("")).toEqual([]);
    expect(normalizeValue("  Ａ  B ")).toBe("a b");
    expect(normalizeChar(" ")).toBe(" ");
    expect(normalizeChar("​")).toBe("");
    expect(normalizeChar("—")).toBe("-");
    expect(normalizeChar("ﬁ")).toBe("fi");
  });

  it("alignment and zip errors are typed and rels resolve relative paths", async () => {
    expect(resolveTarget("word/document.xml", "../customXml/x.xml")).toBe("customXml/x.xml");
    expect(resolveTarget("word/document.xml", "/docProps/core.xml")).toBe("docProps/core.xml");
    expect(relativeTarget("word/document.xml", "word/media/a.png")).toBe("media/a.png");
    expect(relativeTarget("word/charts/c.xml", "word/media/a.png")).toBe("../media/a.png");
    await expect(DocxPackage.open(new ArrayBuffer(0))).rejects.toMatchObject({ reason: "zip" });
    const empty = await writeZip([{ name: "a.txt", data: utf8("x") }]);
    await expect(cleanDocx(empty, recoderDouble().recoder)).rejects.toMatchObject({
      reason: "structure",
    });
    const pkg = await DocxPackage.open(empty);
    expect(() => pkg.bytes("falta")).toThrowError(
      expect.objectContaining({ reason: "structure" }) as Error,
    );
    expect(pkg.xmlParts()).toEqual([]);
    expect(await listMediaParts(empty)).toEqual([]);
    const { clean, alignment } = await cleanAndAlign(
      await buildDocx({ body: para(run("Hola")) + SECT }),
      "Hola",
    );
    const other = await cleanDocx(
      await buildDocx({ body: para(run("Otro documento")) + SECT }),
      recoderDouble().recoder,
    );
    await expect(
      planDocxReplacements({ cleanPackage: other.package, alignment, pages: [], replacements: [] }),
    ).rejects.toMatchObject({ reason: "alignment" });
    expect(encodeAlignment(decodeAlignment(encodeAlignment(alignment))).byteLength).toBeGreaterThan(
      20,
    );
    void clean;
  });

  it("matchImages ignores far images and a plan skips replacements on unknown pages", async () => {
    const { clean, alignment } = await cleanAndAlign(
      await buildDocx({ body: para(run("Hola mundo")) + SECT }),
      "Hola mundo",
    );
    const noisy = new Uint8Array(1024).map((_, i) => (i * 13) % 251);
    const matched = matchImages(
      alignment,
      [
        {
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 10, height: 10 },
          transform: [10, 0, 0, -10, 0, 10],
          thumbnail: noisy,
        },
      ],
      [{ partName: "word/media/x.png", thumbnail: new Uint8Array(1024).fill(0) }],
    );
    const word: Word = {
      text: "Hola",
      bbox: { x: 10, y: 10, width: 35, height: 10 },
      pageIndex: 9,
      confidence: 1,
      source: "pdf",
    };
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment: matched,
      pages: [pageOf(0, wordsOf("Hola mundo"))],
      replacements: [
        {
          groupId: "g",
          occurrenceId: "o",
          pageIndex: 9,
          bbox: word.bbox,
          originalValue: "Hola",
          replacementValue: "[X]",
          mode: ReplacementMode.Placeholder,
        },
      ],
      coveredPages: [0],
    });
    expect(plan.unlocated.length).toBeGreaterThanOrEqual(1);
    expect(plan.imageCovers).toEqual([]);
  });
});

describe("OOXML — bordes de la alineación y las imágenes", () => {
  it("every flip and rotation is found and inverted", async () => {
    const { inverseVariantPoint, variantPoint } = await import("../images.js");
    for (let v = 0; v < 8; v += 1) {
      const [u, w] = variantPoint(v, 0.2, 0.7);
      const [s, t] = inverseVariantPoint(v, u, w);
      expect(s).toBeCloseTo(0.2);
      expect(t).toBeCloseTo(0.7);
    }
    const { alignment } = await cleanAndAlign(
      await buildDocx({ body: para(run("hola mundo")) + SECT }),
      "hola mundo",
    );
    const part = new Uint8Array(1024);
    for (let i = 0; i < 256; i += 1) {
      part[i * 4] = (i * 5) % 256;
      part[i * 4 + 1] = (i * 11) % 256;
      part[i * 4 + 2] = i % 16 === 3 ? 250 : 20;
      part[i * 4 + 3] = i % 7 === 0 ? 128 : 255;
    }
    for (let v = 0; v < 8; v += 1) {
      const drawn = new Uint8Array(1024);
      for (let row = 0; row < 16; row += 1) {
        for (let col = 0; col < 16; col += 1) {
          const [u, w] = variantPoint(v, (col + 0.5) / 16, (row + 0.5) / 16);
          const to = (Math.floor(w * 16) * 16 + Math.floor(u * 16)) * 4;
          for (let c = 0; c < 4; c += 1) drawn[to + c] = part[(row * 16 + col) * 4 + c] ?? 0;
        }
      }
      const matched = matchImages(
        alignment,
        [
          {
            pageIndex: 0,
            bbox: { x: 0, y: 0, width: 5, height: 5 },
            transform: [5, 0, 0, -5, 0, 5],
            thumbnail: drawn,
          },
        ],
        [{ partName: "word/media/a.png", thumbnail: part }],
      );
      const images = (matched as unknown as { images: { parts: { variant: number }[] }[] }).images;
      expect(images[0]?.parts[0]?.variant).toBe(v);
    }
  });

  it("decodeAlignment rejects every truncation and a bad piece label", async () => {
    const original = await buildDocx({
      body:
        para(run("Cuerpo visible")) +
        `<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Cuadro aparte</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>${SECT}`,
    });
    const { alignment } = await cleanAndAlign(original, "Cuerpo visible");
    const withImage = matchImages(
      alignment,
      [
        {
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 5, height: 5 },
          transform: [5, 0, 0, -5, 0, 5],
          thumbnail: new Uint8Array(1024).fill(9),
        },
      ],
      [{ partName: "word/media/a.png", thumbnail: new Uint8Array(1024).fill(9) }],
    );
    const bytes = encodeAlignment(withImage);
    for (
      let cut = 0;
      cut < bytes.byteLength;
      cut += Math.max(1, Math.floor(bytes.byteLength / 40))
    ) {
      expect(() => decodeAlignment(bytes.slice(0, cut))).toThrowError(
        expect.objectContaining({ reason: "alignment" }) as Error,
      );
    }
    expect(decodeAlignment(bytes)).toBeDefined();
    const patched = new Uint8Array(bytes.slice(0));
    const labelAt = Buffer.from(patched).indexOf(Buffer.from("Cuadro aparte")) - 13;
    patched[labelAt] = 99;
    expect(() => decodeAlignment(patched.buffer)).toThrowError();
  });

  it("a long unmatched stretch is left alone and a page with no words aligns to nothing", async () => {
    const enc = (s: string): Uint16Array => Uint16Array.from(Array.from(s, (c) => c.charCodeAt(0)));
    const a = enc("ab".repeat(2500));
    const b = enc("ba".repeat(2500));
    const out = alignStreams(a, new Uint8Array(a.length), b, new Uint8Array(b.length));
    expect(out.length).toBe(b.length);
    const { alignment, pieces } = await cleanAndAlign(
      await buildDocx({ body: para(run("solo texto")) + SECT }),
      "",
    );
    expect(pieces.length).toBeGreaterThan(0);
    expect(alignment).toBeDefined();
  });
});

describe("OOXML — bordes de los ayudantes", () => {
  it("XML helpers read, edit and walk trees", async () => {
    const x = await import("../xml.js");
    const root = x.parseXml(utf8('<a:r xmlns:a="u" k="1" z="2"><a:b>hola</a:b><a:c/>texto</a:r>'));
    expect(x.getAttr(root, "k")).toBe("1");
    expect(x.getAttr(root, "nada")).toBeUndefined();
    x.setAttr(root, "k", "9");
    x.setAttr(root, "nuevo", "n");
    x.removeAttr(root, "z");
    x.removeAttr(root, "inexistente");
    x.removeAttrsWhere(root, (name) => name === "nuevo");
    expect(root.attrs.filter((_, i) => i % 2 === 0)).toEqual(["xmlns:a", "k"]);
    expect(x.children(root).map((c) => c.name)).toEqual(["a:b", "a:c"]);
    expect(x.child(root, "a:c")?.kids).toEqual([]);
    expect(x.child(root, "a:z")).toBeUndefined();
    expect(x.directText(root)).toBe("texto");
    const b = x.child(root, "a:b");
    if (b !== undefined) x.setText(b, " con espacios ");
    expect(b?.attrs).toContain("preserve");
    if (b !== undefined) x.setText(b, "");
    expect(b?.kids).toEqual([]);
    const seen: string[] = [];
    x.walk(root, (n) => {
      seen.push(n.name);
      return n.name === "a:b" ? false : undefined;
    });
    expect(seen).toEqual(["a:r", "a:b", "a:c"]);
    expect(x.localName("w:t")).toBe("t");
    expect(x.localName("t")).toBe("t");
    expect(x.escapeAttr('"<&')).toBe("&quot;&lt;&amp;");
    expect(x.el("a").attrs).toEqual([]);
  });

  it("media helpers tolerate short and unknown inputs", async () => {
    const m = await import("../media.js");
    for (const kind of ["png", "jpeg", "gif", "bmp", "tiff", "webp", "emf", "wmf", "svg"] as const)
      expect(m.mimeOfKind(kind)).toMatch(/^image\//);
    expect(
      m.detectMedia(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    ).toBe("webp");
    expect(m.rasterSize(Uint8Array.from([1, 2, 3]))).toBeUndefined();
    expect(m.rasterSize(Uint8Array.from([0xff, 0xd8, 0x00, 0x00]))).toBeUndefined();
    expect(m.stripPngMeta(Uint8Array.from([1, 2, 3]))).toEqual(Uint8Array.from([1, 2, 3]));
    expect(m.stripEmfMeta(Uint8Array.from([1, 2, 3])).length).toBe(3);
    expect(m.stripSvgMeta(utf8("<no-cierra"))).toEqual(utf8("<no-cierra"));
    expect(m.stripRasterMeta(pngBytes(), "png").length).toBeGreaterThan(0);
    expect(
      m.stripRasterMeta(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), "jpeg").length,
    ).toBeGreaterThan(0);
    const truncated = pngBytes(2, 2);
    expect(m.stripPngMeta(truncated.slice(0, truncated.length - 5)).length).toBeGreaterThan(8);
  });

  it("rels reject a part that is not a relationships file and keep absolute targets", async () => {
    const r = await import("../rels.js");
    expect(() => r.parseRels(utf8("<x/>"))).toThrowError(
      expect.objectContaining({ reason: "structure" }) as Error,
    );
    const rels = r.parseRels(
      utf8(
        '<Relationships><Relationship Id="a" Type="t/x" Target="y"/><Relationship Id="b"/><junk/></Relationships>',
      ),
    );
    expect(rels).toHaveLength(1);
    expect(r.relsNameFor("word/document.xml")).toBe("word/_rels/document.xml.rels");
    expect(r.relsNameFor("a.xml")).toBe("_rels/a.xml.rels");
    expect(r.relKind("http://x/relationships/styles")).toBe("styles");
    expect(r.isXmlPartName("[Content_Types].xml")).toBe(false);
    expect(r.rootNameOf({ name: "q", attrs: [], kids: [] })).toBe("q");
    expect(new TextDecoder().decode(r.serializeRels(rels))).toContain('Target="y"');
  });

  it("the plan rejects an alignment page that no longer matches and verifies empty values", async () => {
    const original = await buildDocx({ body: para(run("Hola Juan fin")) + SECT });
    const { clean, alignment } = await cleanAndAlign(original, "Hola Juan fin");
    const words = wordsOf("Hola Juan fin otra");
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 1, "Juan", "[P]")],
    });
    // La página ya no tiene las mismas palabras que cuando se alineó: no se arriesga una ubicación.
    expect(plan.unlocated).toHaveLength(1);
    expect(await verifyCleanDocx(clean, ["", "   "])).toEqual({ ok: true });
    await expect(
      writeCleanDocx({
        cleanPackage: clean,
        plan: {
          unlocated: [],
          imageCovers: [],
          textPlan: {
            edits: [
              {
                part: "word/nada.xml",
                slotStart: 0,
                offStart: 0,
                slotEnd: 0,
                offEnd: 1,
                text: "x",
              },
            ],
            values: [],
          },
        },
        coveredImages: new Map(),
      }),
    ).rejects.toMatchObject({ reason: "structure" });
    await expect(
      writeCleanDocx({
        cleanPackage: clean,
        plan: {
          unlocated: [],
          imageCovers: [],
          textPlan: {
            edits: [
              {
                part: "word/document.xml",
                slotStart: 99,
                offStart: 0,
                slotEnd: 99,
                offEnd: 1,
                text: "x",
              },
            ],
            values: [],
          },
        },
        coveredImages: new Map(),
      }),
    ).rejects.toMatchObject({ reason: "structure" });
  });
});
