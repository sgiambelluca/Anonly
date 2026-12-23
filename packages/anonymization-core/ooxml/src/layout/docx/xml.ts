/** Piezas de WordprocessingML, con los elementos en el orden del esquema. */

import { escapeAttr, escapeText } from "../../xml.js";
import type { Paragraph, Span, TextStyle } from "../model.js";

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  wps: "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
} as const;

export const NAMESPACES = Object.entries(NS)
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(" ");

/** Puntos a veinteavos de punto. */
export const twips = (points: number): number => Math.round(points * 20);
/** Puntos a unidades del dibujo. */
export const emu = (points: number): number => Math.round(points * 12700);

const SYSTEM_FONTS = [
  "Aptos",
  "Arial",
  "Book Antiqua",
  "Bookman Old Style",
  "Calibri",
  "Cambria",
  "Candara",
  "Century Gothic",
  "Century Schoolbook",
  "Comic Sans MS",
  "Consolas",
  "Constantia",
  "Corbel",
  "Courier New",
  "Franklin Gothic",
  "Garamond",
  "Georgia",
  "Impact",
  "Lucida Console",
  "Lucida Sans Unicode",
  "Palatino Linotype",
  "Segoe UI",
  "Symbol",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
  "Wingdings",
];
const fontKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[\s_-]/g, "")
    .replace(/(psmt|mt|ps)$/, "");
const FONT_BY_KEY = new Map(SYSTEM_FONTS.map((name) => [fontKey(name), name]));
const FALLBACK = { sans: "Arial", serif: "Times New Roman", mono: "Courier New" } as const;

export function fontOf(style: TextStyle): string {
  return FONT_BY_KEY.get(fontKey(style.fontName)) ?? FALLBACK[style.fontFamily];
}

export function runProperties(style: TextStyle): string {
  const font = escapeAttr(fontOf(style));
  const size = Math.max(2, Math.round(style.size * 2));
  return (
    `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>` +
    (style.bold ? "<w:b/><w:bCs/>" : "") +
    (style.italic ? "<w:i/><w:iCs/>" : "") +
    `<w:color w:val="${style.color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` +
    (style.underline ? '<w:u w:val="single"/>' : "") +
    "</w:rPr>"
  );
}

function textRun(span: Span): string {
  const properties = runProperties(span.style);
  const content = span.text
    .split("\t")
    .map((text) => (text ? `<w:t xml:space="preserve">${escapeText(text)}</w:t>` : ""))
    .join("<w:tab/>");
  const run = `<w:r>${properties}${content}</w:r>`;
  return span.pageNumber ? `<w:fldSimple w:instr=" PAGE ">${run}</w:fldSimple>` : run;
}

/** Las relaciones de una parte (documento, encabezado o pie). */
export class Relationships {
  private readonly entries: string[] = [];
  private readonly links = new Map<string, string>();

  add(type: string, target: string, external = false): string {
    const id = `rId${this.entries.length + 1}`;
    this.entries.push(
      `<Relationship Id="${id}" Type="${NS.r}/${type}" Target="${escapeAttr(target)}"` +
        (external ? ' TargetMode="External"/>' : "/>"),
    );
    return id;
  }

  link(url: string): string {
    let id = this.links.get(url);
    if (!id) {
      id = this.add("hyperlink", url, true);
      this.links.set(url, id);
    }
    return id;
  }

  get empty(): boolean {
    return this.entries.length === 0;
  }

  toXml(): string {
    return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.entries.join("")}</Relationships>`;
  }
}

export function runs(spans: ReadonlyArray<Span>, rels: Relationships): string {
  let out = "";
  for (let i = 0; i < spans.length;) {
    const url = spans[i]?.url;
    let group = "";
    for (let span = spans[i]; span && span.url === url; i += 1, span = spans[i]) {
      group += textRun(span);
    }
    out += url ? `<w:hyperlink r:id="${rels.link(url)}">${group}</w:hyperlink>` : group;
  }
  return out;
}

export interface Margins {
  readonly left: number; // el borde izquierdo del área de texto
  readonly right: number; // el derecho
}

/** Un párrafo; `before` es el espacio que lo separa de lo anterior. */
export function paragraphXml(
  paragraph: Paragraph,
  margins: Margins,
  before: number,
  rels: Relationships,
): string {
  const { align } = paragraph;
  const left = paragraph.zoneLeft - margins.left + paragraph.indent;
  const right = align === "left" ? 0 : Math.max(0, margins.right - paragraph.zoneRight);
  const tabs = paragraph.tabs
    .map((x) => `<w:tab w:val="left" w:pos="${twips(x - margins.left)}"/>`)
    .join("");
  const first =
    paragraph.firstLine < 0
      ? `w:hanging="${twips(-paragraph.firstLine)}"`
      : `w:firstLine="${twips(paragraph.firstLine)}"`;
  const properties =
    (paragraph.heading ? `<w:pStyle w:val="Heading${paragraph.heading}"/>` : "") +
    (tabs ? `<w:tabs>${tabs}</w:tabs>` : "") +
    `<w:spacing w:before="${twips(Math.max(0, before))}" w:after="0" w:line="${twips(paragraph.lineHeight)}" w:lineRule="exact"/>` +
    `<w:ind w:left="${twips(left)}" w:right="${twips(right)}" ${first}/>` +
    (align === "left" ? "" : `<w:jc w:val="${align}"/>`);
  return `<w:p><w:pPr>${properties}</w:pPr>${runs(paragraph.spans, rels)}</w:p>`;
}

/** Un párrafo de un punto: separa tablas, lleva dibujos y saltos. */
export function spacer(height = 1, content = "", section = ""): string {
  return (
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${twips(Math.max(1, height))}" w:lineRule="exact"/>${section}</w:pPr>` +
    `${content}</w:p>`
  );
}
