/** Un Word limpio y su alineación, armados con `@anonly/ooxml` real y datos inventados (Export_Engine.md §14). */

import {
  alignDocx,
  cleanDocx,
  encodeAlignment,
  listMediaParts,
  matchImages,
  readZip,
  writeZip,
} from "@anonly/ooxml";
import type { Word } from "@anonly/shared";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const enc = new TextEncoder();

export const WORD_TEXT = "Hola Juan Pérez con DNI 12345678 y fin del documento";

export function wordsOf(text: string, pageIndex = 0): Word[] {
  return text.split(" ").map((t, i) => ({
    text: t,
    bbox: { x: 10 + i * 40, y: 10, width: 35, height: 10 },
    pageIndex,
    confidence: 1,
    source: "pdf" as const,
  }));
}

export async function buildCleanWord(body = `<w:p><w:r><w:t>${WORD_TEXT}</w:t></w:r></w:p>`): Promise<{
  cleanPackage: ArrayBuffer;
  alignment: ArrayBuffer;
  words: Word[];
}> {
  const original = await writeZip([
    { name: "[Content_Types].xml", data: enc.encode(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`) },
    { name: "_rels/.rels", data: enc.encode(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: "word/document.xml", data: enc.encode(`${XML}<w:document ${W}><w:body>${body}</w:body></w:document>`) },
  ]);
  const cleaned = await cleanDocx(original, { recode: () => Promise.reject(new Error("sin imágenes")) });
  const words = wordsOf(WORD_TEXT);
  const aligned = await alignDocx(cleaned.package, [words]);
  return { cleanPackage: cleaned.package, alignment: encodeAlignment(aligned.alignment), words };
}

export async function documentText(docx: ArrayBuffer): Promise<string> {
  const entry = (await readZip(docx)).find((e) => e.name === "word/document.xml");
  return new TextDecoder().decode(entry?.data);
}

export async function partBytes(docx: ArrayBuffer, name: string): Promise<Uint8Array | undefined> {
  return (await readZip(docx)).find((e) => e.name === name)?.data;
}

function pngChunk(type: string, body: ReadonlyArray<number>): number[] {
  const n = body.length;
  return [
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
    ...Array.from(type).map((c) => c.charCodeAt(0)),
    ...body,
    0,
    0,
    0,
    0,
  ];
}

/** Un PNG mínimo, sin trozos auxiliares; `fill` cambia los bytes sin cambiar el tamaño. */
export function pngBytes(width: number, height: number, fill = 1): Uint8Array {
  const ihdr = [
    (width >>> 24) & 255,
    (width >>> 16) & 255,
    (width >>> 8) & 255,
    width & 255,
    (height >>> 24) & 255,
    (height >>> 16) & 255,
    (height >>> 8) & 255,
    height & 255,
    8,
    2,
    0,
    0,
    0,
  ];
  return Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk("IHDR", ihdr),
    ...pngChunk("IDAT", [fill, 2, 3, 4]),
    ...pngChunk("IEND", []),
  ]);
}

const IMAGE_NS =
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

export const IMAGE_BODY_TEXT = "texto del cuerpo aparte";

/**
 * Un Word limpio con una imagen que dibujan dos páginas (la misma parte en dos
 * dibujos), alineado con `@anonly/ooxml` real. `ocr` es una palabra de OCR
 * adentro de la imagen.
 */
export async function buildCleanWordWithImage(): Promise<{
  cleanPackage: ArrayBuffer;
  alignment: ArrayBuffer;
  bodyWords: Word[];
  ocr: Word;
  partName: string;
}> {
  const drawing =
    '<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="x"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdA"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const body = `${drawing}<w:p><w:r><w:t>${IMAGE_BODY_TEXT}</w:t></w:r></w:p>`;
  const original = await writeZip([
    {
      name: "[Content_Types].xml",
      data: enc.encode(
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
    },
    {
      name: "word/document.xml",
      data: enc.encode(`${XML}<w:document ${W} ${IMAGE_NS}><w:body>${body}</w:body></w:document>`),
    },
    {
      name: "word/_rels/document.xml.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdA" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/></Relationships>`,
      ),
    },
    { name: "word/media/a.png", data: pngBytes(100, 50) },
  ]);
  const cleaned = await cleanDocx(original, {
    recode: () => Promise.resolve({ bytes: pngBytes(100, 50), mime: "image/png" as const }),
  });
  const bodyWords = wordsOf(IMAGE_BODY_TEXT);
  const aligned = await alignDocx(cleaned.package, [bodyWords]);
  const thumbnail = new Uint8Array(1024).map((_, i) => (i * 7) % 251);
  const drawn = {
    pageIndex: 0,
    bbox: { x: 100, y: 100, width: 200, height: 100 },
    transform: [200, 0, 0, -100, 100, 200] as const,
    thumbnail,
  };
  const parts = await listMediaParts(cleaned.package);
  const partName = parts[0]?.partName ?? "";
  const matched = matchImages(
    aligned.alignment,
    [drawn, { ...drawn, pageIndex: 1 }],
    [{ partName, thumbnail }],
  );
  const ocr: Word = {
    text: "DNI",
    bbox: { x: 150, y: 120, width: 100, height: 30 },
    pageIndex: 0,
    confidence: 0.9,
    source: "ocr",
  };
  return {
    cleanPackage: cleaned.package,
    alignment: encodeAlignment(matched),
    bodyWords,
    ocr,
    partName,
  };
}
