/** Un Word limpio y su alineación, armados con `@anonly/ooxml` real y datos inventados (Export_Engine.md §14). */

import { alignDocx, cleanDocx, encodeAlignment, readZip, writeZip } from "@anonly/ooxml";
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
