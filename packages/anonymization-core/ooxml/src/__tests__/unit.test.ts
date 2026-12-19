import { ReplacementMode, type Word } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { alignDocx, buildUnseenDocx } from "../align-docx.js";
import { decodeAlignment, encodeAlignment } from "../alignment.js";
import { cleanDocx } from "../clean.js";
import { matchImages, variantPoint } from "../images.js";
import { planDocxReplacements } from "../plan.js";
import { verifyCleanDocx } from "../verify.js";
import { writeCleanDocx } from "../write.js";
import { readZip } from "../zip.js";

import {
  buildDocx,
  emfBytes,
  gifBytes,
  jpegBytes,
  para,
  pngBytes,
  recoderDouble,
  REL,
  run,
  SECT,
  utf8,
  W_NS,
  word,
  wordsOf,
} from "./fixtures/docx-fixtures.js";
import { cleanAndAlign, pageOf, partText, replacementOn } from "./fixtures/helpers.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

async function cleaned(spec: Parameters<typeof buildDocx>[0], recoder = recoderDouble().recoder) {
  return cleanDocx(await buildDocx(spec), recoder);
}

describe("OOXML — unit: la limpieza", () => {
  it("tracked changes are accepted and deletions leave the package", async () => {
    const result = await cleaned({
      body:
        `<w:p><w:r><w:t xml:space="preserve">Antes </w:t></w:r><w:ins w:id="1" w:author="Juan"><w:r><w:t xml:space="preserve">insertado </w:t></w:r></w:ins><w:del w:id="2" w:author="Juan"><w:r><w:delText>borradoSecreto</w:delText></w:r></w:del><w:r><w:t>despues</w:t></w:r></w:p>` +
        `<w:tbl><w:tr><w:trPr><w:del w:id="3"/></w:trPr><w:tc><w:p><w:r><w:t>filaborrada</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>filaviva</w:t></w:r></w:p></w:tc></w:tr></w:tbl>` +
        `<w:p><w:pPr><w:rPr><w:del w:id="4"/></w:rPr></w:pPr><w:r><w:t>unido</w:t></w:r></w:p><w:p><w:r><w:t>siguiente</w:t></w:r></w:p>${SECT}`,
    });
    const text = (await partText(result.package, "word/document.xml")) ?? "";
    expect(text).toContain("insertado");
    expect(text).toContain("despues");
    expect(text).toContain("filaviva");
    expect(text).toContain("unido");
    expect(text).not.toContain("borradoSecreto");
    expect(text).not.toContain("filaborrada");
    expect(text).not.toMatch(/<w:(ins|del)\b/);
    // El párrafo con la marca borrada se une con el siguiente.
    expect(text.match(/<w:p>/g)?.length).toBe(3);
  });

  it("fields are frozen except page numbers", async () => {
    const field = (instr: string, result: string): string =>
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const result = await cleaned({
      body:
        para(
          field("FILENAME", "C:\\ficha-secreta.docx"),
          field("PAGE", "1"),
          `<w:fldSimple w:instr="DATE"><w:r><w:t>13/12/2026</w:t></w:r></w:fldSimple>`,
        ) + SECT,
    });
    const text = (await partText(result.package, "word/document.xml")) ?? "";
    expect(text).toContain("C:\\ficha-secreta.docx");
    expect(text).toContain("13/12/2026");
    expect(text).not.toContain("FILENAME");
    expect(text).not.toContain("fldSimple");
    expect(text).toContain("PAGE");
    expect(text.match(/fldChar /g)?.length).toBe(3);
  });

  it("unused headers and orphan notes are dropped", async () => {
    const result = await cleaned({
      body:
        para(run("Cuerpo"), '<w:r><w:footnoteReference w:id="2"/></w:r>') +
        `<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:headerReference w:type="first" r:id="rIdH2"/></w:sectPr>`,
      rels: `<Relationship Id="rIdH1" Type="${REL}/header" Target="header1.xml"/><Relationship Id="rIdH2" Type="${REL}/header" Target="header2.xml"/><Relationship Id="rIdF" Type="${REL}/footnotes" Target="footnotes.xml"/>`,
      extra: [
        {
          name: "word/header1.xml",
          data: utf8(`${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>Usado</w:t></w:r></w:p></w:hdr>`),
        },
        {
          name: "word/header2.xml",
          data: utf8(`${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>SinUso</w:t></w:r></w:p></w:hdr>`),
        },
        {
          name: "word/footnotes.xml",
          data: utf8(
            `${XML}<w:footnotes ${W_NS}><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote><w:footnote w:id="1"><w:p><w:r><w:t>Huerfana</w:t></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:t>Referida</w:t></w:r></w:p></w:footnote></w:footnotes>`,
          ),
        },
      ],
    });
    expect(await partText(result.package, "word/header1.xml")).toContain("Usado");
    expect(await partText(result.package, "word/header2.xml")).toBeUndefined();
    const notes = (await partText(result.package, "word/footnotes.xml")) ?? "";
    expect(notes).toContain("Referida");
    expect(notes).not.toContain("Huerfana");
    expect(notes).toContain("separator");
    const document = (await partText(result.package, "word/document.xml")) ?? "";
    expect(document).not.toContain("rIdH2");
  });

  it("mc:Fallback is dropped and mc:Choice kept", async () => {
    const result = await cleaned({
      body:
        para(
          `<mc:AlternateContent><mc:Choice Requires="wps"><w:r><w:t>elegido</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>respaldoSecreto</w:t></w:r></mc:Fallback></mc:AlternateContent>`,
        ) + SECT,
    });
    const text = (await partText(result.package, "word/document.xml")) ?? "";
    expect(text).toContain("elegido");
    expect(text).not.toContain("respaldoSecreto");
    expect(text).not.toContain("mc:");
  });

  const picture = (rid: string, rect = ""): string =>
    `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="foto-de-juan.png" descr="Juan Pérez en la playa" title="t"/><a:graphic><a:graphicData><pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="secreto.png"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/>${rect}</pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  const imageRels = (...ids: ReadonlyArray<readonly [string, string]>): string =>
    ids
      .map(([id, target]) => `<Relationship Id="${id}" Type="${REL}/image" Target="${target}"/>`)
      .join("");

  it("JPEG APP segments and PNG text chunks are stripped after recoding", async () => {
    const { recoder } = recoderDouble();
    const result = await cleaned(
      {
        body: para(picture("rIdA"), picture("rIdB")) + SECT,
        rels: imageRels(["rIdA", "media/a.png"], ["rIdB", "media/b.jpeg"]),
        extra: [
          { name: "word/media/a.png", data: pngBytes(4, 4, ["tEXt"]) },
          { name: "word/media/b.jpeg", data: jpegBytes(4, 4, true) },
        ],
      },
      recoder,
    );
    const zip = await readZip(result.package);
    const media = zip.filter((e) => e.name.startsWith("word/media/"));
    expect(media.length).toBe(2);
    for (const entry of media) {
      const text = Buffer.from(entry.data).toString("latin1");
      expect(text).not.toContain("Autor");
      expect(text).not.toContain("tEXt");
      expect(text).not.toContain("iCCP");
      if (entry.name.endsWith("jpeg")) {
        expect(Buffer.from(entry.data).includes(Buffer.from([0xff, 0xe1]))).toBe(false);
        expect(Buffer.from(entry.data).includes(Buffer.from([0xff, 0xfe]))).toBe(false);
      }
    }
    const document = (await partText(result.package, "word/document.xml")) ?? "";
    expect(document).not.toContain("Juan");
    expect(document).not.toContain("descr=");
    expect(document).toContain("Objeto 1");
  });

  it("srcRect is applied as a real crop", async () => {
    const { recoder, calls } = recoderDouble();
    const result = await cleaned(
      {
        body: para(picture("rIdA", '<a:srcRect l="10000" t="20000" r="5000" b="0"/>')) + SECT,
        rels: imageRels(["rIdA", "media/a.png"]),
        extra: [{ name: "word/media/a.png", data: pngBytes(10, 10) }],
      },
      recoder,
    );
    expect(calls[0]?.crop).toEqual({ l: 0.1, t: 0.2, r: 0.05, b: 0 });
    expect((await partText(result.package, "word/document.xml")) ?? "").not.toContain("srcRect");
  });

  it("EMF description and non EMF+ comments are removed", async () => {
    const result = await cleaned({
      body: para(picture("rIdA")) + SECT,
      rels: imageRels(["rIdA", "media/v.emf"]),
      extra: [{ name: "word/media/v.emf", data: emfBytes() }],
    });
    const emf = (await readZip(result.package)).find((e) => e.name.endsWith(".emf"));
    expect(emf).toBeDefined();
    const latin = Buffer.from(emf?.data ?? new Uint8Array()).toString("latin1");
    expect(latin).toContain("plus-seguro");
    expect(latin).not.toContain("secreto-gdi");
    expect(latin.replace(/\0/g, "")).not.toContain("Secreto");
  });

  it("an animated GIF becomes a PNG of its first frame and a TIFF becomes a PNG", async () => {
    const { recoder, calls } = recoderDouble();
    const tiff = Uint8Array.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0]);
    const result = await cleaned(
      {
        body: para(picture("rIdA"), picture("rIdB")) + SECT,
        rels: imageRels(["rIdA", "media/a.gif"], ["rIdB", "media/b.tif"]),
        extra: [
          { name: "word/media/a.gif", data: gifBytes() },
          { name: "word/media/b.tif", data: tiff },
        ],
      },
      recoder,
    );
    expect(calls.map((c) => c.mime)).toEqual(["image/gif", "image/tiff"]);
    const media = (await readZip(result.package)).filter((e) => e.name.startsWith("word/media/"));
    expect(media.map((e) => e.name.slice(e.name.lastIndexOf(".")))).toEqual([".png", ".png"]);
  });

  it("anchored bookmarks are renamed and still resolve", async () => {
    const result = await cleaned({
      body:
        `<w:p><w:bookmarkStart w:id="7" w:name="_Toc123"/><w:r><w:t>Capitulo</w:t></w:r><w:bookmarkEnd w:id="7"/></w:p>` +
        `<w:p><w:bookmarkStart w:id="8" w:name="SecretoDeJuan"/><w:r><w:t>otro</w:t></w:r><w:bookmarkEnd w:id="8"/></w:p>` +
        `<w:p><w:hyperlink w:anchor="_Toc123"><w:r><w:t>ir</w:t></w:r></w:hyperlink><w:hyperlink r:id="rIdL"><w:r><w:t>externo</w:t></w:r></w:hyperlink></w:p>${SECT}`,
      rels: `<Relationship Id="rIdL" Type="${REL}/hyperlink" Target="http://secreto.example" TargetMode="External"/>`,
    });
    const text = (await partText(result.package, "word/document.xml")) ?? "";
    expect(text).toContain('w:name="_bm1"');
    expect(text).toContain('w:anchor="_bm1"');
    expect(text).not.toContain("_Toc123");
    expect(text).not.toContain("SecretoDeJuan");
    expect(text.match(/bookmarkEnd/g)?.length).toBe(1);
    expect(text).toContain("externo");
    expect(text.match(/<w:hyperlink/g)?.length).toBe(1);
    expect(await partText(result.package, "word/_rels/document.xml.rels")).not.toContain(
      "secreto.example",
    );
  });

  it("cleanDocx reports figureText for a watermark and for WordArt", async () => {
    const watermark = await cleaned({
      body:
        para(`<w:r><w:pict><v:shape><v:textpath string="CONFIDENCIAL"/></v:shape></w:pict></w:r>`) +
        SECT,
    });
    expect(watermark.figureText).toBe(true);
    const wordArt = await cleaned({
      body:
        para(
          `<w:r><w:drawing><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>Arte</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr><a:prstTxWarp prst="textArchUp"/></wps:bodyPr></wps:wsp></w:drawing></w:r>`,
        ) + SECT,
    });
    expect(wordArt.figureText).toBe(true);
    const plain = await cleaned({ body: para(run("nada")) + SECT });
    expect(plain.figureText).toBe(false);
  });
});

describe("OOXML — unit: la alineación y el plan", () => {
  it("split equation runs are read, replaced and verified", async () => {
    const original = await buildDocx({
      body:
        para(
          run("Valor"),
          `<m:oMath><m:r><m:t>12</m:t></m:r><m:r><m:t>34</m:t></m:r><m:r><m:t>5678</m:t></m:r></m:oMath>`,
          run("fin"),
        ) + SECT,
    });
    const { clean, alignment, words, pieces } = await cleanAndAlign(original, "Valor 12345678 fin");
    expect(pieces).toEqual([]);
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 1, "12345678", "[NUM-01]")],
    });
    expect(plan.unlocated).toEqual([]);
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    expect(await verifyCleanDocx(docx, ["12345678"])).toEqual({ ok: true });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain("[NUM-01]");
    expect(text).not.toMatch(/12.*34.*5678/);
  });

  it("a header repeated on many pages maps to one place", async () => {
    const original = await buildDocx({
      body:
        para(run("Pagina uno cuerpo alfa beta gamma")) +
        para(run("Pagina dos cuerpo delta epsilon zeta")) +
        para(run("Pagina tres cuerpo eta theta iota")) +
        `<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/></w:sectPr>`,
      rels: `<Relationship Id="rIdH1" Type="${REL}/header" Target="header1.xml"/>`,
      extra: [
        {
          name: "word/header1.xml",
          data: utf8(
            `${XML}<w:hdr ${W_NS}><w:p><w:r><w:t>Empresa Ejemplo SA CUIT 30111111111</w:t></w:r></w:p></w:hdr>`,
          ),
        },
      ],
    });
    const { recoder } = recoderDouble();
    const clean = await cleanDocx(original, recoder);
    const header = "Empresa Ejemplo SA CUIT 30111111111";
    const pages = [
      [
        ...wordsOf(header, 0),
        ...wordsOf("Pagina uno cuerpo alfa beta gamma", 0).map((w, i) => word(w.text, 5 + i, 0)),
      ],
      [
        ...wordsOf(header, 1),
        ...wordsOf("Pagina dos cuerpo delta epsilon zeta", 1).map((w, i) => word(w.text, 5 + i, 1)),
      ],
      [
        ...wordsOf(header, 2),
        ...wordsOf("Pagina tres cuerpo eta theta iota", 2).map((w, i) => word(w.text, 5 + i, 2)),
      ],
    ];
    const aligned = await alignDocx(clean.package, pages);
    expect(aligned.unseenPieces).toEqual([]);
    const replacements = [0, 1, 2].map((p) =>
      replacementOn(
        pages[p] ?? [],
        4,
        1,
        "30111111111",
        "[CUIT-01]",
        ReplacementMode.Placeholder,
        p,
      ),
    );
    const plan = await planDocxReplacements({
      cleanPackage: clean.package,
      alignment: aligned.alignment,
      pages: pages.map((w, i) => pageOf(i, w)),
      replacements,
    });
    expect(plan.unlocated).toEqual([]);
    // Las tres apariciones apuntan al mismo lugar del XML: un solo cambio.
    expect(plan.textPlan.edits.length).toBe(1);
    expect(plan.textPlan.edits[0]?.part).toBe("word/header1.xml");
  });

  it("an undrawn text box becomes a labeled piece", async () => {
    const original = await buildDocx({
      body:
        para(run("Cuerpo visible del documento")) +
        `<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Texto del cuadro oculto</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>${SECT}`,
    });
    const { pieces } = await cleanAndAlign(original, "Cuerpo visible del documento");
    expect(pieces).toEqual([{ label: "Cuadro de texto", text: "Texto del cuadro oculto" }]);
  });

  it("buildUnseenDocx writes one paragraph per piece", async () => {
    const docx = await buildUnseenDocx([
      { label: "Cuadro de texto", text: "uno & dos" },
      { label: "Celda", text: "tres" },
    ]);
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text.match(/<w:p>/g)?.length).toBe(2);
    expect(text).toContain("Cuadro de texto: ");
    expect(text).toContain("uno &amp; dos");
    expect(text).toContain("Liberation Sans");
    expect(text).toContain("<w:b/>");
    expect((await readZip(docx)).map((e) => e.name)).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "word/document.xml",
    ]);
  });

  it("matchImages finds a rotated and mirrored image", async () => {
    const { alignment } = await cleanAndAlign(
      await buildDocx({ body: para(run("hola mundo")) + SECT }),
      "hola mundo",
    );
    const part = new Uint8Array(1024);
    for (let row = 0; row < 16; row += 1) {
      for (let col = 0; col < 16; col += 1) {
        const i = (row * 16 + col) * 4;
        part[i] = col * 15;
        part[i + 1] = row * 7;
        part[i + 2] = (col * row) % 255;
        part[i + 3] = 255;
      }
    }
    const other = new Uint8Array(1024).fill(255);
    const drawn = new Uint8Array(1024);
    // La imagen dibujada es la parte con la variante 5 (giro de 90°).
    for (let row = 0; row < 16; row += 1) {
      for (let col = 0; col < 16; col += 1) {
        const [u, v] = variantPoint(5, (col + 0.5) / 16, (row + 0.5) / 16);
        const to = (Math.floor(v * 16) * 16 + Math.floor(u * 16)) * 4;
        for (let c = 0; c < 4; c += 1) drawn[to + c] = part[(row * 16 + col) * 4 + c] ?? 0;
      }
    }
    const matched = matchImages(
      alignment,
      [
        {
          pageIndex: 0,
          bbox: { x: 0, y: 0, width: 50, height: 50 },
          transform: [50, 0, 0, -50, 0, 50],
          thumbnail: drawn,
        },
      ],
      [
        { partName: "word/media/otra.png", thumbnail: other },
        { partName: "word/media/image1.png", thumbnail: part },
      ],
    );
    const back = decodeAlignment(encodeAlignment(matched));
    expect(Buffer.from(encodeAlignment(back)).equals(Buffer.from(encodeAlignment(matched)))).toBe(
      true,
    );
    const images = (
      matched as unknown as { images: { parts: { partName: string; variant: number }[] }[] }
    ).images;
    expect(images[0]?.parts).toEqual([{ partName: "word/media/image1.png", variant: 5 }]);
  });

  it("a replacement across three runs keeps the first run format", async () => {
    const original = await buildDocx({
      body:
        para(
          run("Hola "),
          '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Juan </w:t></w:r>',
          '<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">Carlos </w:t></w:r>',
          "<w:r><w:t>Pérez</w:t></w:r>",
          run(" fin"),
        ) + SECT,
    });
    const { clean, alignment, words } = await cleanAndAlign(original, "Hola Juan Carlos Pérez fin");
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 3, "Juan Carlos Pérez", "[PERSONA-01]")],
    });
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">[PERSONA-01]</w:t>');
    expect(text).not.toContain("Carlos");
    expect(text).not.toContain("Pérez");
    expect(text).toContain(" fin");
  });

  it("value replacement covers text attributes", async () => {
    const original = await buildDocx({
      body:
        para(run("Contacto Juan Pérez fin")) +
        `<w:sdt><w:sdtPr><w:alias w:val="Juan Pérez"/><w:tag w:val="cliente Juan Pérez"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>otro</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
        para(`<w:r><w:pict><v:shape><v:textpath string="Juan Pérez"/></v:shape></w:pict></w:r>`) +
        SECT,
    });
    const { clean, alignment, words } = await cleanAndAlign(
      original,
      "Contacto Juan Pérez fin otro",
    );
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 2, "Juan Pérez", "[PERSONA-01]")],
    });
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain('<w:alias w:val="[PERSONA-01]"/>');
    expect(text).toContain('w:val="cliente [PERSONA-01]"');
    expect(text).toContain('string="[PERSONA-01]"');
    expect(await verifyCleanDocx(docx, ["Juan Pérez"])).toEqual({ ok: true });
  });

  it("ambiguous copies are all replaced", async () => {
    const original = await buildDocx({
      body:
        para(run("Direccion Calle Falsa 123 Springfield")) +
        para(run("Direccion Calle Falsa 123 Springfield")) +
        para(run("Direccion Calle Falsa 123 Springfield")) +
        SECT,
    });
    // La página dibuja una sola copia.
    const { clean, alignment, words } = await cleanAndAlign(
      original,
      "Direccion Calle Falsa 123 Springfield",
    );
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [replacementOn(words, 1, 3, "Calle Falsa 123", "[DIR-01]")],
    });
    // La alineación guarda las tres copias: el plan de texto ya trae los tres cambios, sin el reemplazo por valor.
    expect(plan.textPlan.edits.length).toBe(3);
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text.match(/\[DIR-01\]/g)?.length).toBe(3);
    expect(text).not.toContain("Falsa");
  });

  it("a replacement on an unseen-text page goes back to its piece", async () => {
    const original = await buildDocx({
      body:
        para(run("Cuerpo visible del documento")) +
        `<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Ficha DNI 33444555 del cliente</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>${SECT}`,
    });
    const { clean, alignment, words, pieces } = await cleanAndAlign(
      original,
      "Cuerpo visible del documento",
    );
    expect(pieces.length).toBe(1);
    const extraWords: Word[] = wordsOf(`${pieces[0]?.label}: ${pieces[0]?.text}`, 1);
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words), pageOf(1, extraWords, "unseen-text")],
      replacements: [
        replacementOn(extraWords, 5, 1, "33444555", "[DNI-01]", ReplacementMode.Placeholder, 1),
      ],
    });
    expect(plan.unlocated).toEqual([]);
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain("Ficha DNI [DNI-01] del cliente");
  });

  it("redact writes one block per character of the original", async () => {
    const original = await buildDocx({ body: para(run("Hola Juan Pérez y Ana 😀 fin")) + SECT });
    const { clean, alignment, words } = await cleanAndAlign(
      original,
      "Hola Juan Pérez y Ana 😀 fin",
    );
    const plan = await planDocxReplacements({
      cleanPackage: clean,
      alignment,
      pages: [pageOf(0, words)],
      replacements: [
        replacementOn(words, 1, 2, "Juan Pérez", "", ReplacementMode.Redact),
        replacementOn(words, 5, 1, "😀", "", ReplacementMode.Redact),
      ],
    });
    const docx = await writeCleanDocx({ cleanPackage: clean, plan, coveredImages: new Map() });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain(`${"█".repeat(10)}`);
    expect(text).toContain(`Ana █ fin`);
  });

  it("an image cover is mapped to part pixels with the inverse transform", async () => {
    const original = await buildDocx({
      body:
        para(
          `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="x"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdA"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
        ) +
        para(run("texto del cuerpo aparte")) +
        SECT,
      rels: `<Relationship Id="rIdA" Type="${REL}/image" Target="media/a.png"/>`,
      extra: [{ name: "word/media/a.png", data: pngBytes(100, 50) }],
    });
    const { recoder } = recoderDouble({ png: pngBytes(100, 50) });
    const cleaned2 = await cleanDocx(original, recoder);
    const words = wordsOf("texto del cuerpo aparte");
    const aligned = await alignDocx(cleaned2.package, [words]);
    const thumb = new Uint8Array(1024).map((_, i) => (i * 7) % 251);
    const drawnOne = {
      pageIndex: 0,
      bbox: { x: 100, y: 100, width: 200, height: 100 },
      transform: [200, 0, 0, -100, 100, 200] as const,
      thumbnail: thumb,
    };
    const matched = matchImages(
      aligned.alignment,
      [drawnOne, { ...drawnOne, pageIndex: 1 }],
      [{ partName: "word/media/image1.png", thumbnail: thumb }],
    );
    const ocr: Word = {
      text: "DNI",
      bbox: { x: 150, y: 120, width: 100, height: 30 },
      pageIndex: 0,
      confidence: 0.9,
      source: "ocr",
    };
    const ocr2: Word = { ...ocr, pageIndex: 1 };
    const pages = [pageOf(0, [...words, ocr]), pageOf(1, [ocr2])];
    const replacements = [
      {
        groupId: "g",
        occurrenceId: "a",
        pageIndex: 0,
        bbox: ocr.bbox,
        originalValue: "DNI",
        replacementValue: "[DNI-01]",
        mode: ReplacementMode.Placeholder,
      },
      {
        groupId: "g",
        occurrenceId: "b",
        pageIndex: 1,
        bbox: ocr.bbox,
        originalValue: "DNI",
        replacementValue: "[DNI-01]",
        mode: ReplacementMode.Placeholder,
      },
    ];
    const plan = await planDocxReplacements({
      cleanPackage: cleaned2.package,
      alignment: matched,
      pages,
      replacements,
    });
    expect(plan.unlocated).toEqual([]);
    expect(plan.imageCovers.length).toBe(1);
    expect(plan.imageCovers[0]?.partName).toBe("word/media/image1.png");
    // Las dos tapas (la misma parte en dos dibujos) quedan en la parte.
    expect(plan.imageCovers[0]?.covers.length).toBe(2);
    const bbox = plan.imageCovers[0]?.covers[0]?.bbox;
    expect(bbox?.x).toBeCloseTo(25, 5);
    expect(bbox?.y).toBeCloseTo(10, 5);
    expect(bbox?.width).toBeCloseTo(50, 5);
    expect(bbox?.height).toBeCloseTo(15, 5);
    const covered = new Map([
      ["word/media/image1.png", { bytes: pngBytes(100, 50, ["tEXt"]), mime: "image/png" as const }],
    ]);
    const docx = await writeCleanDocx({
      cleanPackage: cleaned2.package,
      plan,
      coveredImages: covered,
    });
    const media = (await readZip(docx)).find((e) => e.name === "word/media/image1.png");
    expect(Buffer.from(media?.data ?? new Uint8Array()).toString("latin1")).not.toContain("tEXt");
  });

  it("writeCleanDocx appends the marker legend as a table at the end", async () => {
    const { clean } = await cleanAndAlign(
      await buildDocx({ body: para(run("Texto base")) + SECT }),
      "Texto base",
    );
    const plan = { unlocated: [], imageCovers: [], textPlan: { edits: [], values: [] } };
    const docx = await writeCleanDocx({
      cleanPackage: clean,
      plan,
      coveredImages: new Map(),
      legendRows: [{ prefixes: "PERSONA, PERS", typeName: "Persona", countLabel: "2 marcadores" }],
    });
    const text = (await partText(docx, "word/document.xml")) ?? "";
    expect(text).toContain('<w:br w:type="page"/>');
    expect(text).toContain("Anonimizado con Anonly — Referencia de marcadores");
    expect(text.indexOf("<w:tbl>")).toBeGreaterThan(text.indexOf("Texto base"));
    expect(text.indexOf("<w:tbl>")).toBeLessThan(text.indexOf("<w:sectPr"));
    for (const cell of [
      "Marcadores",
      "Tipo",
      "Cantidad",
      "PERSONA, PERS",
      "Persona",
      "2 marcadores",
    ])
      expect(text).toContain(cell);
    expect(text.match(/<w:tr>/g)?.length).toBe(2);
  });
});

describe("OOXML — unit: XML, imágenes y verificación (cobertura de los bordes)", () => {
  it("the XML parser reads entities, CDATA, comments, a DOCTYPE and renames odd prefixes", async () => {
    const { parseXml, serializeXml } = await import("../xml.js");
    const root = parseXml(
      utf8(
        `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><!-- nota --><q:doc xmlns:q="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><q:t a='1 &amp; 2'>x &lt; y &#65;&#x42;<![CDATA[<raw>]]></q:t><q:br/></q:doc>`,
      ),
    );
    expect(root.name).toBe("w:doc");
    const text = new TextDecoder().decode(serializeXml(root));
    expect(text).toContain(
      'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
    );
    expect(text).toContain("x &lt; y AB&lt;raw&gt;");
    expect(text).toContain('a="1 &amp; 2"');
    const utf16 = Uint8Array.from([
      0xff,
      0xfe,
      ...Array.from("<a>é</a>").flatMap((c) => [c.charCodeAt(0), 0]),
    ]);
    expect(parseXml(utf16).kids).toEqual(["é"]);
    for (const bad of ["<a><b></a>", "<a", "<a x=1/>", "texto", "<a></a><b/>", "<!-- sin cierre"]) {
      expect(() => parseXml(utf8(bad))).toThrowError(
        expect.objectContaining({ reason: "xml" }) as Error,
      );
    }
  });

  it("media helpers recognize each format and strip metadata", async () => {
    const media = await import("../media.js");
    const png = pngBytes(7, 5);
    expect(media.detectMedia(png)).toBe("png");
    expect(media.rasterSize(png)).toEqual({ width: 7, height: 5 });
    expect(media.rasterSize(jpegBytes(9, 3))).toEqual({ width: 9, height: 3 });
    expect(media.detectMedia(jpegBytes())).toBe("jpeg");
    expect(media.detectMedia(gifBytes())).toBe("gif");
    expect(media.detectMedia(emfBytes())).toBe("emf");
    expect(media.detectMedia(utf8('<svg xmlns="x"/>'))).toBe("svg");
    expect(media.detectMedia(Uint8Array.from([0x42, 0x4d, 0, 0]))).toBe("bmp");
    expect(media.detectMedia(Uint8Array.from([0x4d, 0x4d, 0, 0x2a]))).toBe("tiff");
    expect(media.detectMedia(Uint8Array.from([0xd7, 0xcd, 0xc6, 0x9a]))).toBe("wmf");
    expect(media.detectMedia(Uint8Array.from([1, 2, 3]))).toBeUndefined();
    expect(media.mimeOfKind("webp")).toBe("image/webp");
    expect(media.isRasterKind("svg")).toBe(false);
    const svg = media.stripSvgMeta(
      utf8(
        '<svg xmlns="http://www.w3.org/2000/svg"><metadata>autor</metadata><title>t</title><g><desc>d</desc></g></svg>',
      ),
    );
    expect(new TextDecoder().decode(svg)).not.toMatch(/autor|<title|<desc/);
    expect(media.stripPngMeta(pngBytes(2, 2, ["tIME", "iTXt"])).length).toBeLessThan(
      pngBytes(2, 2, ["tIME", "iTXt"]).length,
    );
    expect(media.stripJpegMeta(Uint8Array.from([1, 2]))).toEqual(Uint8Array.from([1, 2]));
  });

  it("verification flags a JPEG with segments, a PNG with chunks and a broken bookmark", async () => {
    const { clean } = await cleanAndAlign(
      await buildDocx({ body: para(run("Hola")) + SECT }),
      "Hola",
    );
    const entries = await readZip(clean);
    const add = (extra: { name: string; data: Uint8Array }[], patch?: (xml: string) => string) =>
      import("../zip.js").then(({ writeZip }) =>
        writeZip([
          ...entries.map((e) =>
            e.name === "word/document.xml" && patch !== undefined
              ? { name: e.name, data: utf8(patch(new TextDecoder().decode(e.data))) }
              : e,
          ),
          ...extra,
        ]),
      );
    const relsName = "word/_rels/document.xml.rels";
    const withImage = async (name: string, data: Uint8Array) => {
      const rels = entries.find((e) => e.name === relsName);
      const text = new TextDecoder()
        .decode(rels?.data)
        .replace(
          "</Relationships>",
          `<Relationship Id="rIdM" Type="${REL}/image" Target="media/${name}"/></Relationships>`,
        );
      const { writeZip } = await import("../zip.js");
      return writeZip([
        ...entries.filter((e) => e.name !== relsName),
        { name: relsName, data: utf8(text) },
        { name: `word/media/${name}`, data },
      ]);
    };
    expect(await verifyCleanDocx(await withImage("a.jpeg", jpegBytes(4, 4, true)), [])).toEqual({
      ok: false,
      check: "structure",
    });
    expect(await verifyCleanDocx(await withImage("a.png", pngBytes(4, 4, ["tEXt"])), [])).toEqual({
      ok: false,
      check: "structure",
    });
    expect(await verifyCleanDocx(await withImage("a.png", pngBytes(4, 4)), [])).toEqual({
      ok: true,
    });
    for (const patch of [
      (xml: string) => xml.replace("<w:p>", '<w:p><w:bookmarkStart w:id="1" w:name="secreto"/>'),
      (xml: string) => xml.replace("<w:p>", '<w:p><w:bookmarkStart w:id="1" w:name="_bm1"/>'),
      (xml: string) =>
        xml.replace("<w:p>", "<w:p><w:hyperlink><w:r><w:t>x</w:t></w:r></w:hyperlink>"),
      (xml: string) => xml.replace("<w:p>", "<w:p><w:ins/>"),
    ]) {
      expect(await verifyCleanDocx(await add([], patch), [])).toEqual({
        ok: false,
        check: "structure",
      });
    }
  });
});
