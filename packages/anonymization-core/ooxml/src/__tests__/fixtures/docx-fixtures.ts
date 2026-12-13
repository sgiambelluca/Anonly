/**
 * Fixtures de los tests de `@anonly/ooxml`: `.docx` armados a mano con
 * `writeZip` y XML escrito a mano, con datos inventados (`core/OOXML.md` §14).
 */

import type { ImageRecoder } from "../../clean.js";
import { writeZip, type ZipEntry } from "../../zip.js";

export const W_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" ' +
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" ' +
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ' +
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';

const enc = new TextEncoder();
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export function utf8(text: string): Uint8Array {
  return enc.encode(text);
}

function bytesOf(...values: ReadonlyArray<number | ReadonlyArray<number> | Uint8Array>): Uint8Array {
  const out: number[] = [];
  for (const value of values) {
    if (typeof value === "number") out.push(value);
    else for (const item of value) out.push(item);
  }
  return Uint8Array.from(out);
}

function chunk(type: string, body: ReadonlyArray<number> = []): number[] {
  const length = body.length;
  return [
    (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
    ...Array.from(type).map((c) => c.charCodeAt(0)), ...body, 0, 0, 0, 0,
  ];
}

/** Un PNG mínimo (la CRC no se verifica) con los trozos extra que se pidan. */
export function pngBytes(width = 4, height = 4, extra: ReadonlyArray<string> = []): Uint8Array {
  const ihdr = [
    (width >>> 24) & 255, (width >>> 16) & 255, (width >>> 8) & 255, width & 255,
    (height >>> 24) & 255, (height >>> 16) & 255, (height >>> 8) & 255, height & 255, 8, 2, 0, 0, 0,
  ];
  return bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    chunk("IHDR", ihdr),
    ...extra.map((type) => chunk(type, Array.from(enc.encode("Autor=Juan Pérez")))),
    chunk("IDAT", [1, 2, 3, 4]),
    chunk("IEND"),
  );
}

/** Un JPEG mínimo con segmentos APP1 y COM si se piden. */
export function jpegBytes(width = 4, height = 4, withMeta = false): Uint8Array {
  const segment = (marker: number, body: ReadonlyArray<number>): number[] => [
    0xff, marker, ((body.length + 2) >> 8) & 255, (body.length + 2) & 255, ...body,
  ];
  return bytesOf(
    [0xff, 0xd8],
    segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0]),
    ...(withMeta
      ? [segment(0xe1, Array.from(enc.encode("Exif\0Autor=Juan Pérez"))), segment(0xfe, Array.from(enc.encode("comentario")))]
      : []),
    segment(0xc0, [8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    [0xff, 0xda, 0, 2, 1, 2, 3],
    [0xff, 0xd9],
  );
}

export function gifBytes(): Uint8Array {
  return bytesOf(Array.from(enc.encode("GIF89a")), [4, 0, 4, 0, 0, 0, 0, 0x3b]);
}

/** Un EMF con una descripción y dos comentarios, uno `EMF+` y otro no. */
export function emfBytes(): Uint8Array {
  const description = Array.from(enc.encode("S\0e\0c\0r\0e\0t\0o\0\0\0"));
  const header = new Uint8Array(88 + description.length);
  const view = new DataView(header.buffer);
  view.setUint32(0, 1, true);
  view.setUint32(4, header.length, true);
  header.set(enc.encode(" EMF"), 40);
  view.setUint32(44, description.length / 2, true);
  view.setUint32(48, 88, true);
  header.set(description, 88);
  const comment = (identifier: string, text: string): Uint8Array => {
    const data = enc.encode(identifier + text);
    const size = 12 + ((data.length + 3) & ~3);
    const record = new Uint8Array(size);
    const rv = new DataView(record.buffer);
    rv.setUint32(0, 70, true);
    rv.setUint32(4, size, true);
    rv.setUint32(8, data.length, true);
    record.set(data, 12);
    return record;
  };
  const eof = new Uint8Array(20);
  new DataView(eof.buffer).setUint32(0, 14, true);
  new DataView(eof.buffer).setUint32(4, 20, true);
  return bytesOf(header, comment("EMF+", "plus-seguro"), comment("GDIC", "secreto-gdi"), eof);
}

export interface RecoderCall {
  readonly mime: string;
  readonly crop?: { readonly l: number; readonly t: number; readonly r: number; readonly b: number };
}

/** El doble del recodificador: devuelve un PNG o un JPEG con metadatos y registra lo que recibe. */
export function recoderDouble(outputs: { png?: Uint8Array; jpeg?: Uint8Array } = {}): {
  recoder: ImageRecoder;
  calls: RecoderCall[];
} {
  const calls: RecoderCall[] = [];
  const recoder: ImageRecoder = {
    recode(input) {
      calls.push({ mime: input.mime, ...(input.crop === undefined ? {} : { crop: input.crop }) });
      if (input.mime === "image/jpeg") {
        return Promise.resolve({ bytes: outputs.jpeg ?? jpegBytes(4, 4, true), mime: "image/jpeg" as const });
      }
      return Promise.resolve({ bytes: outputs.png ?? pngBytes(4, 4, ["tEXt", "iCCP"]), mime: "image/png" as const });
    },
  };
  return { recoder, calls };
}

export const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface DocxSpec {
  readonly body: string;
  readonly extra?: ReadonlyArray<ZipEntry>;
  readonly rels?: string;
  readonly overrides?: string;
  readonly defaults?: string;
  readonly styles?: string;
  readonly settings?: string;
}

export async function buildDocx(spec: DocxSpec): Promise<ArrayBuffer> {
  const contentTypes =
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' +
    '<Default Extension="gif" ContentType="image/gif"/><Default Extension="emf" ContentType="image/x-emf"/>' +
    (spec.defaults ?? "") +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
    (spec.overrides ?? "") +
    "</Types>";
  const rootRels =
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    "</Relationships>";
  const docRels =
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rIdT" Type="${REL}/settings" Target="settings.xml"/>` +
    (spec.rels ?? "") +
    "</Relationships>";
  const styles =
    spec.styles ??
    `${XML}<w:styles ${W_NS}><w:style w:type="character" w:styleId="Oculto"><w:name w:val="Oculto"/><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;
  const settings =
    spec.settings ??
    `${XML}<w:settings ${W_NS}><w:zoom w:percent="100"/><w:rsids><w:rsidRoot w:val="00AB12CD"/></w:rsids><w:attachedTemplate r:id="rIdX"/><w:documentProtection w:edit="readOnly" w:hash="AAAA"/></w:settings>`;
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: utf8(contentTypes) },
    { name: "_rels/.rels", data: utf8(rootRels) },
    { name: "docProps/core.xml", data: utf8(`${XML}<cp:coreProperties xmlns:cp="x"><dc:creator xmlns:dc="y">Juan Pérez Autor</dc:creator></cp:coreProperties>`) },
    { name: "word/document.xml", data: utf8(`${XML}<w:document ${W_NS}><w:body>${spec.body}</w:body></w:document>`) },
    { name: "word/_rels/document.xml.rels", data: utf8(docRels) },
    { name: "word/styles.xml", data: utf8(styles) },
    { name: "word/settings.xml", data: utf8(settings) },
    ...(spec.extra ?? []),
  ];
  return writeZip(entries);
}

export const SECT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>';

export function para(...runs: ReadonlyArray<string>): string {
  return `<w:p>${runs.join("")}</w:p>`;
}

export function run(text: string, props = ""): string {
  return `<w:r>${props === "" ? "" : `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
}

export function word(text: string, index: number, page = 0): {
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
  pageIndex: number;
  confidence: number;
  source: "pdf" | "ocr";
} {
  return { text, bbox: { x: 10 + index * 40, y: 10, width: 35, height: 10 }, pageIndex: page, confidence: 1, source: "pdf" };
}

export function wordsOf(text: string, page = 0): ReturnType<typeof word>[] {
  return text.split(/\s+/).filter((t) => t.length > 0).map((t, i) => word(t, i, page));
}
