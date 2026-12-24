/**
 * Colas de Word sintéticos para el ensayo de conversión por lotes (ADR-252).
 *
 * Cada documento lleva una marca propia («Alfa2026») en todos sus párrafos:
 * si un Word tomara algo del anterior mientras el conversor sigue abierto, la
 * marca ajena lo delata. Las densidades salen de `tabProfiles`.
 */
import { writeZip } from "../../../packages/anonymization-core/ooxml/src/index.js";
import { wordFile } from "../../fixtures/office.js";

import { tabProfiles, tabText } from "./tabPdf.js";

export interface WordCase {
  readonly mark: string;
  readonly buffer: Buffer;
  /** El texto de cada página, si el documento permite compararlo entero. */
  readonly pages?: readonly string[];
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org";
const R = NS + "/officeDocument/2006/relationships";
const W = `xmlns:w="${NS}/wordprocessingml/2006/main" xmlns:r="${R}"`;
const WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const enc = new TextEncoder();

const marked = (mark: string, length: number, i: number): string =>
  tabText(length, i).replace("Registro", mark);

interface RichWord {
  readonly body: string;
  readonly font: string;
  readonly halfPoints: number;
  readonly landscape?: boolean;
  readonly header?: string;
  readonly footnote?: string;
}

/** Un Word con estilos, orientación, encabezado y nota propios: lo que podría quedar pegado. */
async function richWord(doc: RichWord): Promise<Buffer> {
  const parts: { name: string; kind: string; type: string; text: string }[] = [
    {
      name: "styles.xml",
      kind: "styles",
      type: "styles",
      text: `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${doc.font}" w:hAnsi="${doc.font}"/><w:sz w:val="${doc.halfPoints}"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
    },
  ];
  if (doc.header !== undefined) {
    parts.push({
      name: "header1.xml",
      kind: "header",
      type: "header",
      text: `<w:hdr ${W}><w:p><w:r><w:t>${doc.header}</w:t></w:r></w:p></w:hdr>`,
    });
  }
  if (doc.footnote !== undefined) {
    parts.push({
      name: "footnotes.xml",
      kind: "footnotes",
      type: "footnotes",
      text: `<w:footnotes ${W}><w:footnote w:id="2"><w:p><w:r><w:t>${doc.footnote}</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    });
  }
  const headerId = parts.findIndex((part) => part.kind === "header") + 1;
  const size = doc.landscape
    ? '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'
    : '<w:pgSz w:w="11906" w:h="16838"/>';
  const section = `<w:sectPr>${
    headerId > 0 ? `<w:headerReference w:type="default" r:id="rId${headerId}"/>` : ""
  }${size}<w:pgMar w:top="1000" w:bottom="1000" w:left="1000" w:right="1000"/></w:sectPr>`;
  const file = (name: string, text: string) => ({ name, data: enc.encode(XML + text) });
  return Buffer.from(
    await writeZip([
      file(
        "[Content_Types].xml",
        `<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WORD_MIME}document.main+xml"/>${parts
          .map(
            (part) =>
              `<Override PartName="/word/${part.name}" ContentType="${WORD_MIME}${part.type}+xml"/>`,
          )
          .join("")}</Types>`,
      ),
      file(
        "_rels/.rels",
        `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      file(
        "word/_rels/document.xml.rels",
        `<Relationships xmlns="${NS}/package/2006/relationships">${parts
          .map(
            (part, i) =>
              `<Relationship Id="rId${i + 1}" Type="${R}/${part.kind}" Target="${part.name}"/>`,
          )
          .join("")}</Relationships>`,
      ),
      file(
        "word/document.xml",
        `<w:document ${W}><w:body>${doc.body}${section}</w:body></w:document>`,
      ),
      ...parts.map((part) => file("word/" + part.name, part.text)),
    ]),
  );
}

const run = (text: string): string => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const paragraph = (content: string, breakBefore = false): string =>
  `<w:p>${breakBefore ? "<w:pPr><w:pageBreakBefore/></w:pPr>" : ""}${content}</w:p>`;

/** Una carta corta con encabezado y una nota al pie. */
function letter(mark: string): Promise<Buffer> {
  return richWord({
    font: "Arial",
    halfPoints: 24,
    header: `${mark} Estudio de prueba`,
    footnote: `${mark} nota al pie de prueba`,
    body:
      paragraph(run(marked(mark, 360, 0)) + '<w:r><w:footnoteReference w:id="2"/></w:r>') +
      paragraph(run(marked(mark, 700, 1))),
  });
}

/** Planillas apaisadas, con otra fuente y otro tamaño. */
function tables(mark: string, pages: number): Promise<Buffer> {
  const edge = (side: string) => `<w:${side} w:val="single" w:sz="4" w:color="000000"/>`;
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map(edge).join("");
  const cell = (text: string) =>
    `<w:tc><w:tcPr><w:tcW w:w="4900" w:type="dxa"/></w:tcPr>${paragraph(run(text))}</w:tc>`;
  const body = Array.from({ length: pages }, (_, p) => {
    const rows = Array.from(
      { length: 22 },
      (_, i) =>
        `<w:tr>${cell(`${mark} fila ${p + 1}.${i + 1}`)}${cell("DNI 34.567.891")}${cell("entrega recibo copia modelo")}</w:tr>`,
    ).join("");
    return `${paragraph(run(`${mark} planilla ${p + 1}`), p > 0)}<w:tbl><w:tblPr><w:tblW w:w="14700" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="4900"/><w:gridCol w:w="4900"/><w:gridCol w:w="4900"/></w:tblGrid>${rows}</w:tbl>`;
  }).join("");
  return richWord({ font: "Times New Roman", halfPoints: 20, landscape: true, body });
}

/** Cambios controlados y una celda que recorta su texto: la alineación vuelve a abrir el conversor. */
function revised(mark: string): Promise<Buffer> {
  const change = 'w:id="7" w:author="Prueba" w:date="2026-01-01T00:00:00Z"';
  return richWord({
    font: "Courier New",
    halfPoints: 22,
    body:
      paragraph(
        run(marked(mark, 900, 0)) +
          `<w:ins ${change}>${run(` ${mark} agregado`)}</w:ins>` +
          `<w:del ${change}><w:r><w:delText>borrado</w:delText></w:r></w:del>`,
      ) +
      `<w:tbl><w:tblPr><w:tblW w:w="4000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:trPr><w:trHeight w:val="300" w:hRule="exact"/></w:trPr><w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${paragraph(run(`${mark} a la vista`))}${paragraph(run("renglon")).repeat(4)}${paragraph(run(`${mark} recortado DNI 34.567.891`))}</w:tc></w:tr></w:tbl>` +
      paragraph(""),
  });
}

async function plain(mark: string, lengths: readonly number[]): Promise<WordCase> {
  const pages = lengths.map((length, i) => marked(mark, length, i));
  return { mark, pages, buffer: Buffer.from(await wordFile(pages)) };
}

async function pictures(mark: string, photos: readonly Uint8Array[]): Promise<WordCase> {
  const pages = photos.map((_, i) => marked(mark, 500, i));
  return { mark, buffer: Buffer.from(await wordFile(pages, photos)) };
}

export const wordScenarioNames = ["uniforme", "mixta", "cortos", "fotos"] as const;
export type WordScenario = (typeof wordScenarioNames)[number];

/** `photos`: al menos 12 JPEG; solo los usan `mixta` y `fotos`. */
export async function wordScenario(
  name: WordScenario,
  photos: readonly Uint8Array[],
): Promise<WordCase[]> {
  switch (name) {
    case "uniforme":
      return Promise.all(
        ["Alfa2026", "Beta2026", "Gama2026"].map((mark) => plain(mark, tabProfiles.dense)),
      );
    case "mixta":
      return [
        { mark: "Alfa2026", buffer: await letter("Alfa2026") },
        await pictures("Beta2026", photos.slice(0, 6)),
        { mark: "Gama2026", buffer: await tables("Gama2026", 6) },
        await plain("Delta2026", tabProfiles.long),
        { mark: "Epsilon2026", buffer: await revised("Epsilon2026") },
        await plain("Zeta2026", tabProfiles.dense),
      ];
    case "cortos":
      return Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          plain(`Corto${String.fromCharCode(65 + i)}2026`, [1500 + i * 60, 900]),
        ),
      );
    case "fotos":
      return Promise.all(
        ["Alfa2026", "Beta2026", "Gama2026", "Delta2026"].map((mark, i) =>
          pictures(mark, [...photos.slice(i), ...photos.slice(0, i)].slice(0, 12)),
        ),
      );
  }
}
