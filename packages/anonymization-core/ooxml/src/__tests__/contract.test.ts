import { ReplacementMode } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { alignDocx } from "../align-docx.js";
import { decodeAlignment, encodeAlignment } from "../alignment.js";
import { cleanDocx } from "../clean.js";
import { planDocxReplacements } from "../plan.js";
import { verifyCleanDocx } from "../verify.js";
import { writeCleanDocx } from "../write.js";
import { readZip, writeZip } from "../zip.js";

import {
  buildDocx,
  emfBytes,
  jpegBytes,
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
import { cleanAndAlign, pageOf, partNames, replacementOn } from "./fixtures/helpers.js";

const TEXT = "Nombre Juan Pérez DNI 12.345.678 correo juan@ejemplo.com fin del texto de prueba";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

async function simpleDocx(): Promise<ArrayBuffer> {
  return buildDocx({ body: para(run(TEXT)) + SECT });
}

describe("OOXML — contract", () => {
  it("readZip and writeZip round-trip byte for byte", async () => {
    const entries = [
      { name: "a.xml", data: utf8("<a>".repeat(2000)) },
      { name: "dir/b.bin", data: Uint8Array.from([1, 2, 3, 250, 251]) },
      { name: "vacio.txt", data: new Uint8Array(0) },
    ];
    const zip = await writeZip(entries);
    const back = await readZip(zip);
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (const [i, entry] of back.entries())
      expect([...entry.data]).toEqual([...(entries[i]?.data ?? [])]);
    const again = await writeZip(back);
    expect(Buffer.from(again).equals(Buffer.from(zip))).toBe(true);
  });

  it("the clean package keeps only the closed list", async () => {
    const original = await buildDocx({
      body:
        para(
          run("Texto "),
          '<w:r><w:drawing><wp:inline><wp:docPr id="1" name="foto-secreta.png" descr="Juan Pérez"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>',
          '<w:r><w:footnoteReference w:id="1"/></w:r>',
        ) +
        `<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:headerReference w:type="first" r:id="rIdH2"/></w:sectPr>`,
      rels:
        `<Relationship Id="rIdH1" Type="${REL}/header" Target="header1.xml"/><Relationship Id="rIdH2" Type="${REL}/header" Target="header2.xml"/>` +
        `<Relationship Id="rIdF" Type="${REL}/footnotes" Target="footnotes.xml"/><Relationship Id="rIdC" Type="${REL}/comments" Target="comments.xml"/>` +
        `<Relationship Id="rIdP" Type="http://schemas.microsoft.com/office/2011/relationships/people" Target="people.xml"/>` +
        `<Relationship Id="rIdW" Type="${REL}/webSettings" Target="webSettings.xml"/>` +
        `<Relationship Id="rIdSE" Type="http://schemas.microsoft.com/office/2007/relationships/stylesWithEffects" Target="stylesWithEffects.xml"/>` +
        `<Relationship Id="rIdG" Type="${REL}/glossaryDocument" Target="glossary/document.xml"/><Relationship Id="rIdM" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>` +
        `<Relationship Id="rIdO" Type="${REL}/oleObject" Target="embeddings/oleObject1.bin"/><Relationship Id="rIdFo" Type="${REL}/font" Target="fonts/font1.odttf"/>` +
        `<Relationship Id="rIdL" Type="${REL}/hyperlink" Target="http://secreto.example/x" TargetMode="External"/>` +
        `<Relationship Id="rIdCx" Type="${REL}/customXml" Target="../customXml/item1.xml"/><Relationship Id="rIdImg" Type="${REL}/image" Target="media/image9.png"/>`,
      overrides:
        '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
        '<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
        '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>',
      extra: [
        {
          name: "docProps/app.xml",
          data: utf8(`${XML}<Properties><Company>Empresa Secreta</Company></Properties>`),
        },
        { name: "docProps/thumbnail.jpeg", data: jpegBytes() },
        { name: "customXml/item1.xml", data: utf8(`${XML}<root>datos</root>`) },
        {
          name: "word/header1.xml",
          data: utf8(
            `${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>Encabezado usado</w:t></w:r></w:p></w:hdr>`,
          ),
        },
        {
          name: "word/header2.xml",
          data: utf8(
            `${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>Encabezado no usado</w:t></w:r></w:p></w:hdr>`,
          ),
        },
        {
          name: "word/footnotes.xml",
          data: utf8(
            `${XML}<w:footnotes ${W_NS}><w:footnote w:id="1"><w:p><w:r><w:t>Nota usada</w:t></w:r></w:p></w:footnote></w:footnotes>`,
          ),
        },
        { name: "word/comments.xml", data: utf8(`${XML}<w:comments ${W_NS}/>`) },
        { name: "word/people.xml", data: utf8(`${XML}<w15:people xmlns:w15="x"/>`) },
        { name: "word/webSettings.xml", data: utf8(`${XML}<w:webSettings ${W_NS}/>`) },
        { name: "word/stylesWithEffects.xml", data: utf8(`${XML}<w:styles ${W_NS}/>`) },
        { name: "word/glossary/document.xml", data: utf8(`${XML}<w:document ${W_NS}/>`) },
        { name: "word/vbaProject.bin", data: Uint8Array.from([1, 2, 3]) },
        { name: "word/embeddings/oleObject1.bin", data: Uint8Array.from([1, 2, 3]) },
        { name: "word/fonts/font1.odttf", data: Uint8Array.from([1, 2, 3]) },
        { name: "word/media/image9.png", data: pngBytes() },
      ],
    });
    const { recoder } = recoderDouble();
    const result = await cleanDocx(original, recoder);
    const names = await partNames(result.package);
    expect([...names].sort()).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "word/_rels/document.xml.rels",
        "word/document.xml",
        "word/footnotes.xml",
        "word/header1.xml",
        "word/media/image1.png",
        "word/settings.xml",
        "word/styles.xml",
      ].sort(),
    );
  });

  it("alignDocx returns the same pieces for the same input", async () => {
    const original = await buildDocx({
      body:
        para(run(TEXT)) +
        `<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Cuadro que nadie dibuja</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>${SECT}`,
    });
    const { recoder } = recoderDouble();
    const clean = await cleanDocx(original, recoder);
    const a = await alignDocx(clean.package, [wordsOf(TEXT)]);
    const b = await alignDocx(clean.package, [wordsOf(TEXT)]);
    expect(a.unseenPieces).toEqual(b.unseenPieces);
    expect(a.unseenPieces.length).toBeGreaterThan(0);
    expect(
      Buffer.from(encodeAlignment(a.alignment)).equals(Buffer.from(encodeAlignment(b.alignment))),
    ).toBe(true);
  });

  it("encodeAlignment and decodeAlignment round-trip", async () => {
    const { alignment } = await cleanAndAlign(await simpleDocx(), TEXT);
    const bytes = encodeAlignment(alignment);
    const back = decodeAlignment(bytes);
    expect(Buffer.from(encodeAlignment(back)).equals(Buffer.from(bytes))).toBe(true);
  });

  it("the clean Word passes its own verification", async () => {
    const { clean, alignment, words } = await cleanAndAlign(await simpleDocx(), TEXT);
    const replacements = [
      replacementOn(words, 1, 2, "Juan Pérez", "[PERSONA-01]"),
      replacementOn(words, 4, 1, "12.345.678", "[DNI-01]"),
    ];
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements,
    });
    expect(plan.unlocated).toEqual([]);
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    expect(await verifyCleanDocx(docx, ["Juan Pérez", "12.345.678"])).toEqual({ ok: true });
    const document = (await readZip(docx)).find((e) => e.name === "word/document.xml");
    const text = new TextDecoder().decode(document?.data);
    expect(text).toContain("[PERSONA-01]");
    expect(text).toContain("[DNI-01]");
    expect(text).not.toContain("Pérez");
    expect(replacements[0]?.mode).toBe(ReplacementMode.Placeholder);
  });

  it("verification finds every value in an unreplaced package", async () => {
    const { clean } = await cleanAndAlign(await simpleDocx(), TEXT);
    for (const value of ["Juan Pérez", "12.345.678", "juan@ejemplo.com"]) {
      expect(await verifyCleanDocx(clean, [value])).toEqual({ ok: false, check: "value" });
    }
  });

  it("without legendRows the clean Word is byte-identical", async () => {
    const { clean, alignment, words } = await cleanAndAlign(await simpleDocx(), TEXT);
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 2, "Juan Pérez", "[P]")],
    });
    const a = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const b = await writeCleanDocx({
      cleanPackage: clean,
      plan,
      coveredImages: new Map(),
      legendRows: [],
    });
    const c = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a).equals(Buffer.from(c))).toBe(true);
    void emfBytes;
  });
});
