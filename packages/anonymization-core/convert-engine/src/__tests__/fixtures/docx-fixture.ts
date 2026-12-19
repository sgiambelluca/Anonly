/**
 * Fixtures del Word limpio (ADR-243) para los tests del Convert Engine: un
 * `.docx` sintético armado con `@anonly/ooxml` (que corre sin mock) y datos
 * inventados, un PDF en blanco de N páginas y el doble del recodificador.
 */

import { writeZip } from "@anonly/ooxml";
import { PDFDocument } from "@cantoo/pdf-lib";
import { vi } from "vitest";

import * as recodeModule from "../../recode-native.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml"';
const enc = new TextEncoder();

export interface DocxSpec {
  readonly body?: string;
  readonly image?: boolean;
}

/** Un PNG de 4 × 4 mínimo (la CRC no se verifica). */
export function tinyPng(): Uint8Array {
  const chunk = (type: string, body: ReadonlyArray<number>): number[] => [
    0, 0, 0, body.length, ...Array.from(type).map((c) => c.charCodeAt(0)), ...body, 0, 0, 0, 0,
  ];
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", [0, 0, 0, 4, 0, 0, 0, 4, 8, 2, 0, 0, 0]),
    ...chunk("IDAT", [1, 2, 3, 4]),
    ...chunk("IEND", []),
  ]);
}

export const DEFAULT_BODY =
  '<w:p><w:r><w:t>Hola mundo desde el documento de prueba</w:t></w:r></w:p><w:p><w:del w:id="1"><w:r><w:delText>borradoSecreto</w:delText></w:r></w:del></w:p>';

export async function buildWord(spec: DocxSpec = {}): Promise<ArrayBuffer> {
  const image = spec.image === true;
  const drawing =
    '<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="x"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  return writeZip([
    {
      name: "[Content_Types].xml",
      data: enc.encode(
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
      ),
    },
    { name: "docProps/core.xml", data: enc.encode(`${XML}<cp:coreProperties xmlns:cp="x">Autora Inventada</cp:coreProperties>`) },
    {
      name: "word/_rels/document.xml.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${image ? '<Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/>' : ""}</Relationships>`,
      ),
    },
    ...(image ? [{ name: "word/media/a.png", data: tinyPng() }] : []),
    {
      name: "word/document.xml",
      data: enc.encode(
        `${XML}<w:document ${W}><w:body>${spec.body ?? DEFAULT_BODY}${image ? drawing : ""}</w:body></w:document>`,
      ),
    },
  ]);
}

export async function blankPdf(pages: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([200, 200]);
  const bytes = await doc.save({ useObjectStreams: false });
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** El recodificador de los tests: devuelve un PNG fijo. `vi.mock("../recode-native.js")` en el test que lo usa. */
export function installRecoder(): void {
  vi.mocked(recodeModule.createNativeRecoder).mockReturnValue({
    recode: () => Promise.resolve({ bytes: tinyPng(), mime: "image/png" as const }),
  });
}

export function wordsFor(text: string, pageIndex = 0): ReadonlyArray<{
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
  pageIndex: number;
  confidence: number;
  source: "pdf";
}> {
  return text.split(/\s+/).map((t, i) => ({
    text: t,
    bbox: { x: 10 + i * 30, y: 10, width: 25, height: 10 },
    pageIndex,
    confidence: 1,
    source: "pdf" as const,
  }));
}
