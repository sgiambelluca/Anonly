/**
 * El PDF/A de «Convertir archivos» pasa veraPDF (`Convert_Engine.md` §6.17), por el mismo recorrido
 * que el façade: `checkPdfa` dice qué páginas van como imagen y `pdfa` arma el archivo. Los PDF son
 * inventados y traen lo que un PDF ajeno suele tener y un PDF/A no admite.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ConvertEngine } from "@anonly/convert-engine";
import { degrees, PDFDocument, PDFString, StandardFonts, type PDFPage, type PDFRef } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { baselineJpeg } from "../../packages/anonymization-core/export-engine/src/__tests__/fixtures/baseline-images.js";
import { createEngineContext } from "../security/support/engine-context.js";

import { requireVerapdf, validate } from "./support/verapdf.js";

const FONT = new URL(
  "../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf",
  import.meta.url,
);
const FIRST = 32;
const LAST = 126;

/** Una TrueType incrustada con sus anchos, como la escribe un procesador de texto. */
function embeddedFont(doc: PDFDocument): PDFRef {
  const file = readFileSync(FONT);
  const tables = new Map<string, number>();
  for (let i = 0; i < file.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16;
    tables.set(file.toString("latin1", at, at + 4), file.readUInt32BE(at + 8));
  }
  const table = (tag: string): number => {
    const offset = tables.get(tag);
    if (offset === undefined) throw new Error(`La tipografía no trae ${tag}.`);
    return offset;
  };
  const scale = 1000 / file.readUInt16BE(table("head") + 18);
  const metrics = file.readUInt16BE(table("hhea") + 34);
  const cmap = table("cmap");
  let segments = -1;
  for (let i = 0; i < file.readUInt16BE(cmap + 2); i += 1) {
    const at = cmap + 4 + i * 8;
    const offset = cmap + file.readUInt32BE(at + 4);
    if (file.readUInt16BE(at) === 3 && file.readUInt16BE(offset) === 4) segments = offset;
  }
  if (segments < 0) throw new Error("La tipografía no trae un cmap de formato 4.");
  const size = file.readUInt16BE(segments + 6);
  const glyphOf = (code: number): number => {
    for (let i = 0; i < size; i += 2) {
      if (file.readUInt16BE(segments + 14 + i) < code) continue;
      const start = file.readUInt16BE(segments + 16 + size + i);
      if (start > code) return 0;
      const delta = file.readUInt16BE(segments + 16 + size * 2 + i);
      const rangeAt = segments + 16 + size * 3 + i;
      const range = file.readUInt16BE(rangeAt);
      if (range === 0) return (code + delta) & 0xffff;
      const glyph = file.readUInt16BE(rangeAt + range + (code - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
  const widthOf = (code: number): number =>
    Math.round(file.readUInt16BE(table("hmtx") + Math.min(glyphOf(code), metrics - 1) * 4) * scale);
  const { context } = doc;
  const descriptor = context.register(
    context.obj({
      Type: "FontDescriptor",
      FontName: "LiberationSans",
      Flags: 32,
      FontBBox: [-544, -303, 1302, 980],
      ItalicAngle: 0,
      Ascent: 905,
      Descent: -212,
      CapHeight: 729,
      StemV: 80,
      FontFile2: context.register(context.flateStream(file, { Length1: file.length })),
    }),
  );
  return context.register(
    context.obj({
      Type: "Font",
      Subtype: "TrueType",
      BaseFont: "LiberationSans",
      Encoding: "WinAnsiEncoding",
      FirstChar: FIRST,
      LastChar: LAST,
      Widths: Array.from({ length: LAST - FIRST + 1 }, (_, i) => widthOf(FIRST + i)),
      FontDescriptor: descriptor,
    }),
  );
}

function writeWithEmbeddedFont(page: PDFPage, text: string): void {
  const { context } = page.doc;
  page.node.setFontDictionary(page.node.newFontDictionaryKey("F"), embeddedFont(page.doc));
  const key = page.node.normalizedEntries().Font.keys()[0];
  if (key === undefined) throw new Error("La página quedó sin tipografía.");
  page.node.addContentStream(
    context.register(context.flateStream(`BT ${key.toString()} 14 Tf 40 700 Td (${text}) Tj ET`)),
  );
}

type Build = (doc: PDFDocument) => Promise<void>;

/** Nombre del caso, qué páginas tienen que ir como imagen y cómo se arma. */
const CASES: ReadonlyArray<readonly [string, readonly number[], Build]> = [
  [
    "tipografia-incrustada",
    [],
    async (doc) => writeWithEmbeddedFont(doc.addPage([595, 842]), "Texto inventado 123"),
  ],
  [
    "tipografia-sin-incrustar",
    [0],
    async (doc) => {
      const font = await doc.embedFont(StandardFonts.Helvetica);
      doc.addPage([595, 842]).drawText("Texto inventado", { x: 40, y: 700, font });
    },
  ],
  [
    "escaneo-girado",
    [],
    async (doc) => {
      const page = doc.addPage([595, 842]);
      page.drawImage(await doc.embedJpg(baselineJpeg()), { x: 0, y: 0, width: 595, height: 842 });
      page.setRotation(degrees(90));
    },
  ],
  [
    "datos-ocultos",
    [],
    async (doc) => {
      const page = doc.addPage([595, 842]);
      writeWithEmbeddedFont(page, "Con datos ocultos");
      doc.setAuthor("Persona Inventada");
      doc.addJavaScript("inicio", "app.alert('hola');");
      await doc.attach(new TextEncoder().encode("nota"), "nota.txt", { mimeType: "text/plain" });
      page.node.addAnnot(
        doc.context.register(
          doc.context.obj({
            Type: "Annot",
            Subtype: "Link",
            Rect: [40, 690, 200, 720],
            A: { S: "URI", URI: PDFString.of("https://example.invalid") },
          }),
        ),
      );
    },
  ],
  [
    "mezcla",
    [1],
    async (doc) => {
      writeWithEmbeddedFont(doc.addPage([595, 842]), "Queda como texto");
      const font = await doc.embedFont(StandardFonts.TimesRoman);
      doc.addPage([842, 595]).drawText("Pasa a imagen", { x: 40, y: 400, font });
    },
  ],
];

describe("El PDF/A del conversor pasa veraPDF (Convert_Engine §6.17)", () => {
  const ctx = createEngineContext();
  const engine = new ConvertEngine();
  let cli = "";
  let workDir = "";

  beforeAll(async () => {
    cli = requireVerapdf();
    workDir = mkdtempSync(join(tmpdir(), "anonly-convert-pdfa-"));
    await engine.init(ctx);
  });

  afterAll(async () => {
    if (workDir !== "") rmSync(workDir, { recursive: true, force: true });
    await engine.dispose();
  });

  it("converted PDF/A files pass veraPDF", { timeout: 60_000 }, async () => {
    const originals: string[] = [];
    const converted: string[] = [];
    for (const [id, expected, build] of CASES) {
      const doc = await PDFDocument.create();
      await build(doc);
      const original = await doc.save();
      originals.push(join(workDir, `${id}-original.pdf`));
      writeFileSync(originals.at(-1) ?? "", original);

      const source = { documentId: id, buffer: original.slice().buffer };
      const { imagePages } = await engine.checkPdfa(source, ctx);
      expect(imagePages, id).toEqual(expected);
      const images = imagePages.map((pageIndex) => ({
        pageIndex,
        words: [{ text: "Texto", bbox: { x: 40, y: 130, width: 60, height: 14 } }],
        image: {
          bytes: baselineJpeg().slice(0),
          format: "jpeg" as const,
          widthPx: 24,
          heightPx: 16,
        },
      }));
      const { parts } = await engine.editPdf(
        {
          documentId: id,
          sources: [{ buffer: original.slice().buffer }],
          edit: { tool: "pdfa", images },
        },
        ctx,
      );
      const [part] = parts;
      if (part === undefined) throw new Error(`${id} no dio ningún archivo.`);
      converted.push(join(workDir, `${id}.pdf`));
      writeFileSync(converted.at(-1) ?? "", new Uint8Array(part.pdf));
    }

    const verdicts = validate(cli, "2b", converted);
    expect(verdicts).toHaveLength(CASES.length);
    for (const verdict of verdicts) {
      expect(verdict, verdict.file).toMatchObject({ compliant: true, failedRules: 0 });
    }
    // Control negativo: los originales no son PDF/A. Prueba que el validador los mira.
    for (const verdict of validate(cli, "2b", originals)) {
      expect(verdict.compliant, verdict.file).toBe(false);
    }
  });
});
