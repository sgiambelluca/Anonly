/** Las formas de una diapositiva. Las medidas llegan en puntos de la página. */

import { escapeAttr, escapeText } from "../../xml.js";
import { emu, type Relationships } from "../docx/xml.js";
import { fontOf, naturalWidth } from "../fonts.js";
import type { Paragraph, Span } from "../model.js";

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Lleva la página a la diapositiva, que puede medir otra cosa: a escala y centrada. */
export interface Frame {
  readonly scale: number;
  readonly dx: number;
  readonly dy: number;
}

export interface Slide {
  readonly frame: Frame;
  readonly rels: Relationships;
  readonly shapes: string[];
  readonly pageNumber: number;
  nextId: number;
}

const ALIGN = { left: "l", center: "ctr", right: "r", both: "just" } as const;
const MIN_SIZE = 100; // en centésimas de punto
const MAX_SIZE = 400_000;
const MAX_TABS = 32;

function transform(slide: Slide, box: Box, rotation = 0, tag = "a:xfrm"): string {
  const { scale, dx, dy } = slide.frame;
  const turn = rotation % 360;
  const rot = turn ? ` rot="${Math.round(((turn + 360) % 360) * 60000)}"` : "";
  return (
    `<${tag}${rot}><a:off x="${emu(dx + box.x * scale)}" y="${emu(dy + box.y * scale)}"/>` +
    `<a:ext cx="${Math.max(0, emu(box.width * scale))}" cy="${Math.max(0, emu(box.height * scale))}"/></${tag}>`
  );
}

function identity(slide: Slide): string {
  const id = slide.nextId++;
  return `<p:cNvPr id="${id}" name="Objeto ${id}"/>`;
}

const solid = (color: string, alpha = ""): string =>
  `<a:solidFill><a:srgbClr val="${color}">${alpha}</a:srgbClr></a:solidFill>`;

const RECTANGLE = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

export function addRectangle(slide: Slide, box: Box, color: string): void {
  slide.shapes.push(
    `<p:sp><p:nvSpPr>${identity(slide)}<p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${transform(slide, box)}${RECTANGLE}${solid(color)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
  );
}

export function addLine(slide: Slide, box: Box, width: number, color: string): void {
  slide.shapes.push(
    `<p:cxnSp><p:nvCxnSpPr>${identity(slide)}<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
      `<p:spPr>${transform(slide, box)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
      `<a:ln w="${emu(Math.max(0.25, width) * slide.frame.scale)}">${solid(color)}</a:ln></p:spPr></p:cxnSp>`,
  );
}

export function addPicture(slide: Slide, box: Box, rotation: number, relationId: string): void {
  // Con un cuarto de vuelta, la caja sin girar tiene los lados al revés.
  const turned = rotation % 180 !== 0;
  const width = turned ? box.height : box.width;
  const height = turned ? box.width : box.height;
  const unturned = {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height,
  };
  slide.shapes.push(
    `<p:pic><p:nvPicPr>${identity(slide)}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="${relationId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
      `<p:spPr>${transform(slide, unturned, rotation)}${RECTANGLE}</p:spPr></p:pic>`,
  );
}

/**
 * DrawingML no angosta las letras: el ancho del renglón se iguala con el espacio
 * entre ellas, que también compensa el redondeo del cuerpo.
 */
function runProperties(slide: Slide, span: Span, text: string, invisible: boolean): string {
  const { style } = span;
  const size = Math.min(
    MAX_SIZE,
    Math.max(MIN_SIZE, Math.round(style.size * slide.frame.scale * 2) * 50),
  );
  const natural = naturalWidth(text, style);
  const letters = [...text].length;
  const target = (natural ?? 0) * style.stretch * style.size * slide.frame.scale;
  const spacing =
    natural && letters > 0 && style.stretch !== 1
      ? Math.round(((target - (natural * size) / 100) / letters) * 100)
      : 0;
  const font = escapeAttr(fontOf(style));
  const link = span.url ? `<a:hlinkClick r:id="${slide.rels.link(span.url)}"/>` : "";
  return (
    `<a:rPr sz="${size}"` +
    (style.bold ? ' b="1"' : "") +
    (style.italic ? ' i="1"' : "") +
    (style.underline ? ' u="sng"' : "") +
    (spacing ? ` spc="${spacing}"` : "") +
    `>${solid(style.color, invisible ? '<a:alpha val="0"/>' : "")}` +
    `<a:latin typeface="${font}"/><a:cs typeface="${font}"/>${link}</a:rPr>`
  );
}

function lineRuns(slide: Slide, spans: ReadonlyArray<Span>, invisible: boolean): string {
  return spans
    .map((span) => {
      const text = span.pageNumber ? String(slide.pageNumber) : span.text;
      if (!text) return "";
      return `<a:r>${runProperties(slide, span, text, invisible)}<a:t>${escapeText(text)}</a:t></a:r>`;
    })
    .join("");
}

/** Un párrafo con sus renglones partidos como en la página. `left` es el borde de su caja. */
export function paragraphXml(
  slide: Slide,
  paragraph: Paragraph,
  left: number,
  before: number,
  invisible = false,
): string {
  const { scale } = slide.frame;
  const shift = paragraph.zoneLeft - left;
  const tabs = [...new Set(paragraph.tabs.map((x) => emu((x - left) * scale)))]
    .filter((position) => position > 0)
    .sort((a, b) => a - b)
    .slice(0, MAX_TABS)
    .map((position) => `<a:tab pos="${position}" algn="l"/>`)
    .join("");
  const hundredths = (points: number): number => Math.max(0, Math.round(points * scale * 100));
  const margin = Math.max(0, emu((shift + paragraph.indent) * scale));
  const first = Math.max(-margin, emu(paragraph.firstLine * scale));
  const lines = paragraph.lines ?? [paragraph.spans];
  return (
    `<a:p><a:pPr marL="${margin}" indent="${first}" algn="${ALIGN[paragraph.align]}">` +
    `<a:lnSpc><a:spcPts val="${hundredths(paragraph.lineHeight)}"/></a:lnSpc>` +
    `<a:spcBef><a:spcPts val="${hundredths(before)}"/></a:spcBef>` +
    (tabs ? `<a:tabLst>${tabs}</a:tabLst>` : "") +
    `</a:pPr>${lines.map((spans) => lineRuns(slide, spans, invisible)).join("<a:br/>")}</a:p>`
  );
}

/** Un cuadro de texto sin ajuste de línea ni de tamaño y sin márgenes. */
export function addTextBox(slide: Slide, box: Box, paragraphs: string, rotation = 0): void {
  slide.shapes.push(
    `<p:sp><p:nvSpPr>${identity(slide)}<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${transform(slide, box, rotation)}${RECTANGLE}<a:noFill/></p:spPr>` +
      '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0"><a:noAutofit/></a:bodyPr>' +
      `<a:lstStyle/>${paragraphs}</p:txBody></p:sp>`,
  );
}

export function addGraphicTable(slide: Slide, box: Box, table: string): void {
  slide.shapes.push(
    `<p:graphicFrame><p:nvGraphicFramePr>${identity(slide)}` +
      '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
      `${transform(slide, box, 0, "p:xfrm")}<a:graphic>` +
      `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">${table}</a:graphicData>` +
      "</a:graphic></p:graphicFrame>",
  );
}
