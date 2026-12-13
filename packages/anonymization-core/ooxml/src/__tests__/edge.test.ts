import { ReplacementMode, type Word } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { alignDocx } from "../align-docx.js";
import { decodeAlignment, encodeAlignment } from "../alignment.js";
import { cleanDocx } from "../clean.js";
import { OoxmlError } from "../errors.js";
import { matchImages } from "../images.js";
import { planDocxReplacements, type DocxReplacementPlan } from "../plan.js";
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
import { cleanAndAlign, pageOf, replacementOn } from "./fixtures/helpers.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const emptyPlan = (
  values: ReadonlyArray<{ original: string; replacement: string }> = [],
): DocxReplacementPlan => ({
  unlocated: [],
  imageCovers: [],
  textPlan: { edits: [], values },
});

function patchAscii(bytes: Uint8Array, from: string, to: string): Uint8Array {
  const out = bytes.slice();
  const text = Buffer.from(out).toString("latin1");
  let at = text.indexOf(from);
  while (at >= 0) {
    out.set(Buffer.from(to, "latin1"), at);
    at = text.indexOf(from, at + 1);
  }
  return out;
}

const drawing = (rid: string): string =>
  `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="x"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

describe("OOXML — edge", () => {
  it("a cover on an unlocated or vector image is unlocated", async () => {
    const original = await buildDocx({
      body:
        para(drawing("rIdA")) + para(drawing("rIdB")) + para(run("texto del cuerpo aparte")) + SECT,
      rels: `<Relationship Id="rIdA" Type="${REL}/image" Target="media/a.emf"/><Relationship Id="rIdB" Type="${REL}/image" Target="media/b.png"/>`,
      extra: [
        { name: "word/media/a.emf", data: emfBytes() },
        { name: "word/media/b.png", data: pngBytes(10, 10) },
      ],
    });
    const { recoder } = recoderDouble({ png: pngBytes(10, 10) });
    const clean = await cleanDocx(original, recoder);
    const words = wordsOf("texto del cuerpo aparte");
    const aligned = await alignDocx(clean.package, [words]);
    const thumb = new Uint8Array(1024).map((_, i) => (i * 5) % 253);
    const box = { x: 100, y: 100, width: 100, height: 100 };
    const matched = matchImages(
      aligned.alignment,
      [
        { pageIndex: 0, bbox: box, transform: [100, 0, 0, -100, 100, 200], thumbnail: thumb },
        {
          pageIndex: 0,
          bbox: { x: 300, y: 100, width: 100, height: 100 },
          transform: [100, 0, 0, -100, 300, 200],
          thumbnail: new Uint8Array(1024).fill(7),
        },
      ],
      [
        { partName: "word/media/image1.emf", thumbnail: thumb },
        { partName: "word/media/image2.png", thumbnail: new Uint8Array(1024).fill(200) },
      ],
    );
    const ocr = (x: number): Word => ({
      text: "DNI",
      bbox: { x, y: 120, width: 30, height: 20 },
      pageIndex: 0,
      confidence: 0.9,
      source: "ocr",
    });
    for (const x of [120, 320]) {
      const plan = await planDocxReplacements({
        cleanPackage: clean.package,
        alignment: matched,
        pages: [pageOf(0, [...words, ocr(x)])],
        replacements: [
          {
            groupId: "g",
            occurrenceId: "a",
            pageIndex: 0,
            bbox: ocr(x).bbox,
            originalValue: "DNI",
            replacementValue: "[X]",
            mode: ReplacementMode.Placeholder,
          },
        ],
      });
      expect(plan.unlocated.length).toBe(1);
      expect(plan.imageCovers).toEqual([]);
    }
  });

  it("a partially located replacement is unlocated", async () => {
    const original = await buildDocx({ body: para(run("Hola Juan Pérez fin")) + SECT });
    const { clean, alignment } = await cleanAndAlign(original, "Hola Juan XYZQW fin");
    const pageWords = wordsOf("Hola Juan XYZQW fin");
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, pageWords)],
      replacements: [replacementOn(pageWords, 1, 2, "Juan XYZQW", "[P]")],
    });
    expect(plan.unlocated.length).toBe(1);
    expect(plan.textPlan.edits).toEqual([]);
  });

  it("writeCleanDocx refuses a plan with unlocated replacements", async () => {
    const { clean } = await cleanAndAlign(
      await buildDocx({ body: para(run("Texto")) + SECT }),
      "Texto",
    );
    const plan: DocxReplacementPlan = {
      ...emptyPlan(),
      unlocated: [{ pageIndex: 0, bbox: { x: 0, y: 0, width: 1, height: 1 } }],
    };
    await expect(
      writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() }),
    ).rejects.toMatchObject({ reason: "structure" });
    const missing: DocxReplacementPlan = {
      ...emptyPlan(),
      imageCovers: [
        { partName: "word/media/x.png", mime: "image/png", bytes: new Uint8Array(1), covers: [] },
      ],
    };
    await expect(
      writeCleanDocx({ cleanPackage: clean, plan: missing, coveredImages: new Map() }),
    ).rejects.toBeInstanceOf(OoxmlError);
  });

  it("a substring of a longer word is not a finding", async () => {
    const { clean } = await cleanAndAlign(
      await buildDocx({ body: para(run("Los perezosos y Pérezoso")) + SECT }),
      "Los perezosos",
    );
    expect(await verifyCleanDocx(clean, ["Pérez"])).toEqual({ ok: true });
    expect(await verifyCleanDocx(clean, ["perezosos"])).toEqual({ ok: false, check: "value" });
  });

  it("numeric values are compared by digits", async () => {
    const original = await buildDocx({
      body: para(run("DNI 12345678 y otro 12.345.678 y 912345678 y 1234 5678")) + SECT,
    });
    const { clean } = await cleanAndAlign(original, "DNI 12345678");
    expect(await verifyCleanDocx(clean, ["12.345.678"])).toEqual({ ok: false, check: "value" });
    const plan = emptyPlan([{ original: "12.345.678", replacement: "[DNI-01]" }]);
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = new TextDecoder().decode(
      (await readZip(docx)).find((e) => e.name === "word/document.xml")?.data,
    );
    expect(text).toContain("DNI [DNI-01] y otro [DNI-01] y 912345678");
    expect(await verifyCleanDocx(docx, ["12.345.678"])).toEqual({ ok: true });
  });

  it("a document made of the letter x fails verification closed", async () => {
    // Un valor cuyo reemplazo es él mismo: el Word no sale, aunque no haya ningún dato real.
    const original = await buildDocx({ body: para(run("xxxx xxxx xxxx")) + SECT });
    const { clean } = await cleanAndAlign(original, "xxxx xxxx xxxx");
    const docx = await writeCleanDocx({
      cleanPackage: clean,
      plan: emptyPlan([{ original: "xxxx", replacement: "xxxx" }]),
      coveredImages: new Map(),
    });
    expect(await verifyCleanDocx(docx, ["xxxx"])).toEqual({ ok: false, check: "value" });
  });

  it("an unknown text node counts in verification", async () => {
    const { clean } = await cleanAndAlign(
      await buildDocx({
        body: `<w:p><w:r><w:t>Hola</w:t></w:r></w:p><x:desconocido xmlns:x="x">Juan Pérez</x:desconocido>${SECT}`,
      }),
      "Hola",
    );
    expect(await verifyCleanDocx(clean, ["Juan Pérez"])).toEqual({ ok: false, check: "value" });
    // Los nodos de la lista negra no son texto.
    const listed = await cleanAndAlign(
      await buildDocx({
        body: `<w:p><w:r><w:instrText>Juan Pérez</w:instrText></w:r></w:p>${SECT}`,
      }),
      "x",
    );
    expect(await verifyCleanDocx(listed.clean, ["Juan Pérez"])).toEqual({ ok: true });
  });

  it("verification reports part and structure failures without the value", async () => {
    const { clean } = await cleanAndAlign(
      await buildDocx({ body: para(run("Hola mundo")) + SECT }),
      "Hola mundo",
    );
    const entries = await readZip(clean);
    const withProps = await writeZip([
      ...entries,
      { name: "docProps/core.xml", data: utf8(`${XML}<cp>Juan Pérez</cp>`) },
    ]);
    const part = await verifyCleanDocx(withProps, ["Juan Pérez"]);
    expect(part).toEqual({ ok: false, check: "part" });
    const rsid = entries.map((e) =>
      e.name === "word/document.xml"
        ? {
            name: e.name,
            data: utf8(
              new TextDecoder().decode(e.data).replace("<w:p>", '<w:p w:rsidR="00AB12CD">'),
            ),
          }
        : e,
    );
    const structure = await verifyCleanDocx(await writeZip(rsid), ["Juan Pérez"]);
    expect(structure).toEqual({ ok: false, check: "structure" });
    expect(JSON.stringify([part, structure])).not.toContain("Juan");
    const external = entries.map((e) =>
      e.name === "word/_rels/document.xml.rels"
        ? {
            name: e.name,
            data: utf8(
              new TextDecoder()
                .decode(e.data)
                .replace(
                  "</Relationships>",
                  `<Relationship Id="rIdZ" Type="${REL}/hyperlink" Target="http://x.example" TargetMode="External"/></Relationships>`,
                ),
            ),
          }
        : e,
    );
    expect(await verifyCleanDocx(await writeZip(external), [])).toEqual({
      ok: false,
      check: "part",
    });
    expect(await verifyCleanDocx(clean, [])).toEqual({ ok: true });
    expect(await verifyCleanDocx(new ArrayBuffer(8), [])).toEqual({
      ok: false,
      check: "structure",
    });
  });

  it("a zip with a parent path or a repeated name is rejected", async () => {
    const base = new Uint8Array(
      await writeZip([
        { name: "aaaa", data: utf8("uno") },
        { name: "bbbb", data: utf8("dos") },
      ]),
    );
    const parent = patchAscii(base, "aaaa", "../a");
    await expect(readZip(parent.buffer as ArrayBuffer)).rejects.toMatchObject({ reason: "zip" });
    const repeated = patchAscii(base, "bbbb", "aaaa");
    await expect(readZip(repeated.buffer as ArrayBuffer)).rejects.toMatchObject({ reason: "zip" });
    await expect(readZip(new ArrayBuffer(10))).rejects.toMatchObject({ reason: "zip" });
    await expect(writeZip([{ name: "/abs", data: new Uint8Array(1) }])).rejects.toMatchObject({
      reason: "zip",
    });
    const wrongSize = base.slice();
    const central = Buffer.from(wrongSize).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    new DataView(wrongSize.buffer).setUint32(central + 24, 99, true);
    await expect(readZip(wrongSize.buffer as ArrayBuffer)).rejects.toMatchObject({ reason: "zip" });
  });

  it("an unknown alignment version is rejected", async () => {
    const { alignment } = await cleanAndAlign(
      await buildDocx({ body: para(run("Texto de prueba")) + SECT }),
      "Texto de prueba",
    );
    const bytes = encodeAlignment(alignment);
    const other = bytes.slice(0);
    new DataView(other).setUint32(4, 99, true);
    expect(() => decodeAlignment(other)).toThrowError(OoxmlError);
    expect(() => decodeAlignment(other)).toThrowError(
      expect.objectContaining({ reason: "alignment" }) as Error,
    );
    expect(() => decodeAlignment(bytes.slice(0, bytes.byteLength - 3))).toThrowError(OoxmlError);
    expect(() => decodeAlignment(new ArrayBuffer(4))).toThrowError(OoxmlError);
  });

  it("errors never carry document text", async () => {
    const secret = "SECRETOdeJuan";
    const { recoder } = recoderDouble();
    const broken = await buildDocx({ body: `<w:p><w:r><w:t>${secret}</w:r></w:p>${SECT}` });
    const caught: unknown[] = [];
    await cleanDocx(broken, recoder).catch((e: unknown) => caught.push(e));
    const noMain = await writeZip([
      { name: "[Content_Types].xml", data: utf8(`${XML}<Types xmlns="x"/>`) },
      { name: "_rels/.rels", data: utf8(`${XML}<Relationships xmlns="x"/>`) },
      { name: `${secret}.txt`, data: utf8(secret) },
    ]);
    await cleanDocx(noMain, recoder).catch((e: unknown) => caught.push(e));
    await readZip(new TextEncoder().encode(secret).buffer as ArrayBuffer).catch((e: unknown) =>
      caught.push(e),
    );
    expect(caught.length).toBe(3);
    for (const error of caught) {
      expect(error).toBeInstanceOf(OoxmlError);
      expect(String((error as Error).message)).not.toContain(secret);
    }
    expect(caught.map((e) => (e as OoxmlError).reason)).toEqual(["xml", "structure", "zip"]);
  });

  it("verification and value replacement stay linear", async () => {
    const paragraph = `<w:p><w:r><w:t>${"palabra comun del texto largo ".repeat(4)}</w:t></w:r></w:p>`;
    const body = paragraph.repeat(17_000) + SECT;
    const big = (await cleanDocx(await buildDocx({ body }), recoderDouble().recoder)).package;
    const values = Array.from({ length: 300 }, (_, i) => ({
      original: `Persona Numero ${i}x`,
      replacement: `[P-${i}]`,
    }));
    const startWrite = performance.now();
    const docx = await writeCleanDocx({
      cleanPackage: big,
      plan: emptyPlan(values),
      coveredImages: new Map(),
    });
    const writeMs = performance.now() - startWrite;
    const startVerify = performance.now();
    const result = await verifyCleanDocx(
      docx,
      values.map((v) => v.original),
    );
    const verifyMs = performance.now() - startVerify;
    expect(result).toEqual({ ok: true });
    // 2 millones de caracteres de texto; el parseo de XML entra en la medición.
    expect(writeMs).toBeLessThan(3000);
    expect(verifyMs).toBeLessThan(3000);
    // El índice por token: el tiempo no crece con la cantidad de valores.
    const few = performance.now();
    await verifyCleanDocx(docx, ["Persona Numero 1x"]);
    const fewMs = performance.now() - few;
    expect(verifyMs).toBeLessThan(fewMs * 5 + 2000);
  }, 30_000);

  it("a plain text box is not figure text", async () => {
    const result = await cleanDocx(
      await buildDocx({
        body:
          para(
            `<w:r><w:drawing><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>Cuadro común</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr><a:prstTxWarp prst="textNoShape"/></wps:bodyPr></wps:wsp></w:drawing></w:r>`,
          ) +
          para(
            `<w:r><w:drawing><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>Otro</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></w:drawing></w:r>`,
          ) +
          SECT,
      }),
      recoderDouble().recoder,
    );
    expect(result.figureText).toBe(false);
  });

  it("figure text in an unused header is cleaned and not reported", async () => {
    const original = await buildDocx({
      body:
        para(run("Cuerpo")) +
        `<w:sectPr><w:headerReference w:type="first" r:id="rIdH2"/></w:sectPr>`,
      rels: `<Relationship Id="rIdH2" Type="${REL}/header" Target="header2.xml"/>`,
      extra: [
        {
          name: "word/header2.xml",
          data: utf8(
            `${XML}<w:hdr ${W_NS}><w:p><w:r><w:pict><v:shape><v:textpath string="BORRADOR"/></v:shape></w:pict></w:r></w:p></w:hdr>`,
          ),
        },
      ],
    });
    const result = await cleanDocx(original, recoderDouble().recoder);
    expect(result.figureText).toBe(false);
    expect((await readZip(result.package)).some((e) => e.name === "word/header2.xml")).toBe(false);
  });

  it("the legend table passes verifyCleanDocx and holds no original value", async () => {
    const { clean, alignment, words } = await cleanAndAlign(
      await buildDocx({ body: para(run("Hola Juan Pérez fin")) + SECT }),
      "Hola Juan Pérez fin",
    );
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 2, "Juan Pérez", "[PERSONA-01]")],
    });
    const docx = await writeCleanDocx({
      cleanPackage: clean,
      plan,
      coveredImages: new Map(),
      legendRows: [{ prefixes: "PERSONA, PERS", typeName: "Persona", countLabel: "1 marcador" }],
    });
    expect(await verifyCleanDocx(docx, ["Juan Pérez"])).toEqual({ ok: true });
    const text = new TextDecoder().decode(
      (await readZip(docx)).find((e) => e.name === "word/document.xml")?.data,
    );
    expect(text).toContain("PERSONA, PERS");
    expect(text).not.toContain("Pérez");
  });
});
