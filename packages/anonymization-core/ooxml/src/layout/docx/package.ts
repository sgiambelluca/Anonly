/** Las partes fijas del `.docx`. `docProps` lleva solo la aplicación (§6.9.2). */

import type { ZipEntry } from "../../zip.js";

import { NAMESPACES, XML_HEADER } from "./xml.js";

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const OFFICE_RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

export function entry(name: string, xml: string): ZipEntry {
  return { name, data: new TextEncoder().encode(xml) };
}

export function appProperties(): ZipEntry {
  return entry(
    "docProps/app.xml",
    `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Anonly</Application></Properties>`,
  );
}

export function rootRelationships(mainPart: string): ZipEntry {
  return entry(
    "_rels/.rels",
    `${XML_HEADER}<Relationships xmlns="${PACKAGE}/relationships">` +
      `<Relationship Id="rId1" Type="${OFFICE_RELS}/officeDocument" Target="${mainPart}"/>` +
      `<Relationship Id="rId2" Type="${OFFICE_RELS}/extended-properties" Target="docProps/app.xml"/>` +
      "</Relationships>",
  );
}

export function contentTypes(overrides: ReadonlyArray<readonly [string, string]>): ZipEntry {
  const parts = overrides
    .map(([name, type]) => `<Override PartName="/${name}" ContentType="${type}"/>`)
    .join("");
  return entry(
    "[Content_Types].xml",
    `${XML_HEADER}<Types xmlns="${PACKAGE}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${parts}</Types>`,
  );
}

export const CONTENT_TYPE = {
  document: `${WORD}.document.main+xml`,
  styles: `${WORD}.styles+xml`,
  header: `${WORD}.header+xml`,
  footer: `${WORD}.footer+xml`,
} as const;

export function styles(): ZipEntry {
  const heading = (level: number): string =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`;
  return entry(
    "word/styles.xml",
    `${XML_HEADER}<w:styles ${NAMESPACES}>` +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="20"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      `${heading(1)}${heading(2)}${heading(3)}</w:styles>`,
  );
}
