/** El PowerPoint (§6.9.5): una diapositiva por página, con todo en su lugar. */

import type { EncodedPageImage, LayoutPage } from "@anonly/shared";

import { crc32, writeZip, type ZipEntry } from "../../zip.js";
import { appProperties, contentTypes, entry, rootRelationships } from "../docx/package.js";
import { emu, Relationships, XML_HEADER } from "../docx/xml.js";
import type { Block, DocumentModel, PageModel, Paragraph, PlacedText, Table } from "../model.js";
import { readBlocks } from "../read-blocks.js";

import {
  CONTENT_TYPE,
  EMPTY_TREE,
  fixedParts,
  LAYOUT,
  MASTER,
  NAMESPACES,
  presentation,
  THEME,
} from "./package.js";
import {
  addLine,
  addPicture,
  addRectangle,
  addTextBox,
  paragraphXml,
  type Frame,
  type Slide,
} from "./shapes.js";
import { addTable } from "./table.js";

/** PowerPoint admite de 1 a 56 pulgadas, en puntos. */
const MIN_SIDE = 72;
const MAX_SIDE = 4032;
const MAX_BACKGROUND = 400; // rellenos y trazos por diapositiva
const SAME_EDGE = 1;

interface Size {
  readonly width: number;
  readonly height: number;
}

/** El tamaño de la mayoría de las páginas, escalado si no entra en los límites. */
function slideSize(pages: ReadonlyArray<PageModel>): Size {
  const count = new Map<string, { readonly size: Size; pages: number }>();
  for (const { width, height } of pages) {
    const key = `${Math.round(width)}x${Math.round(height)}`;
    const known = count.get(key);
    if (known) known.pages += 1;
    else count.set(key, { size: { width, height }, pages: 1 });
  }
  let usual: Size = { width: 595, height: 842 };
  let most = 0;
  for (const { size, pages: times } of count.values()) {
    if (times > most) [usual, most] = [size, times];
  }
  const longest = Math.max(usual.width, usual.height);
  const shortest = Math.max(1, Math.min(usual.width, usual.height));
  const scale = longest > MAX_SIDE ? MAX_SIDE / longest : Math.max(1, MIN_SIDE / shortest);
  const fit = (side: number): number => Math.min(MAX_SIDE, Math.max(MIN_SIDE, side * scale));
  return { width: fit(usual.width), height: fit(usual.height) };
}

/** A escala y centrada: la diapositiva tiene un solo tamaño. */
function frameOf(page: Size, slide: Size): Frame {
  const scale = Math.min(slide.width / page.width, slide.height / page.height);
  return {
    scale,
    dx: (slide.width - page.width * scale) / 2,
    dy: (slide.height - page.height * scale) / 2,
  };
}

/** Las imágenes del paquete: la que se repite se guarda una sola vez, sin copiarla. */
class Media {
  private readonly known = new Map<string, ZipEntry[]>();
  readonly entries: ZipEntry[] = [];

  add({ bytes, format }: EncodedPageImage): string {
    const data = new Uint8Array(bytes);
    const key = `${format}:${data.length}:${crc32(data)}`;
    const candidates = this.known.get(key) ?? [];
    const same = candidates.find((c) => c.data.every((byte, i) => byte === data[i]));
    if (same) return same.name;
    const added = { name: `ppt/media/image${this.entries.length + 1}.${format}`, data };
    this.entries.push(added);
    this.known.set(key, [...candidates, added]);
    return added.name;
  }
}

/** Los párrafos seguidos de una misma columna, para editarlos juntos. */
function addParagraphs(slide: Slide, group: ReadonlyArray<Paragraph>): void {
  const first = group[0];
  const last = group[group.length - 1];
  if (!first || !last) return;
  let cursor = first.top;
  const xml = group
    .map((paragraph) => {
      const out = paragraphXml(slide, paragraph, first.zoneLeft, paragraph.top - cursor);
      cursor = paragraph.bottom;
      return out;
    })
    .join("");
  const box = {
    x: first.zoneLeft,
    y: first.top,
    width: first.zoneRight - first.zoneLeft,
    height: last.bottom - first.top,
  };
  addTextBox(slide, box, xml);
}

const sameColumn = (above: Paragraph, below: Paragraph): boolean =>
  Math.abs(above.zoneLeft - below.zoneLeft) < SAME_EDGE &&
  Math.abs(above.zoneRight - below.zoneRight) < SAME_EDGE &&
  below.top > above.bottom - below.size / 2;

/** Sin líneas: un cuadro por celda. */
function addCells(slide: Slide, table: Table): void {
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (cell.merge !== "continue") addParagraphs(slide, cell.paragraphs);
    }
  }
}

function addBlocks(slide: Slide, blocks: ReadonlyArray<Block>): void {
  let group: Paragraph[] = [];
  const flush = (): void => {
    addParagraphs(slide, group);
    group = [];
  };
  for (const block of blocks) {
    if (block.kind === "paragraph") {
      const above = group[group.length - 1];
      if (above && !sameColumn(above, block)) flush();
      group.push(block);
      continue;
    }
    flush();
    if (block.kind === "columns") {
      for (const column of block.columns) addBlocks(slide, column.paragraphs);
    } else if (block.ruled) addTable(slide, block);
    else addCells(slide, block);
  }
  flush();
}

function addPlacedText(slide: Slide, text: PlacedText): void {
  const box = {
    x: text.centerX - text.length / 2,
    y: text.centerY - text.thickness / 2,
    width: text.length,
    height: text.thickness,
  };
  const paragraph = loose(text.spans, box.x, box.width, text.thickness);
  addTextBox(slide, box, paragraphXml(slide, paragraph, box.x, 0), text.angle);
}

function loose(
  spans: PlacedText["spans"],
  left: number,
  width: number,
  lineHeight: number,
): Paragraph {
  return {
    kind: "paragraph",
    spans,
    align: "left",
    zoneLeft: left,
    zoneRight: left + width,
    indent: 0,
    firstLine: 0,
    tabs: [],
    lineHeight,
    lineCount: 1,
    size: spans[0]?.style.size ?? 10,
    top: 0,
    bottom: lineHeight,
  };
}

/** Fondos y trazos, detrás de todo lo demás. */
function addBackground(slide: Slide, page: PageModel, media: Media): void {
  let room = MAX_BACKGROUND;
  for (const fill of page.fills.slice(0, room)) addRectangle(slide, fill, fill.color);
  room = Math.max(0, room - page.fills.length);
  for (const image of page.images) {
    const name = media.add(image.image);
    const relationId = slide.rels.add("image", `../media/${name.slice("ppt/media/".length)}`);
    addPicture(slide, image, image.rotation, relationId);
  }
  for (const rule of [...page.rules, ...page.tableRules].slice(0, room)) {
    const box = {
      x: rule.x,
      y: rule.y,
      width: rule.horizontal ? rule.length : 0,
      height: rule.horizontal ? 0 : rule.length,
    };
    addLine(slide, box, rule.width, rule.color);
  }
}

function writeSlide(
  model: DocumentModel,
  index: number,
  size: Size,
  media: Media,
): ReadonlyArray<ZipEntry> {
  const page = model.pages[index];
  if (!page) return [];
  const slide: Slide = {
    frame: frameOf(page, size),
    rels: new Relationships(),
    shapes: [],
    pageNumber: (model.firstPageNumber ?? 1) + index,
    nextId: 2,
  };
  slide.rels.add("slideLayout", "../slideLayouts/slideLayout1.xml");
  addBackground(slide, page, media);
  // Encabezado y pie, como texto común, en las páginas que los tenían.
  if (page.hasRunningText) for (const paragraph of model.header) addParagraphs(slide, [paragraph]);
  addBlocks(slide, page.blocks);
  for (const text of page.texts) addPlacedText(slide, text);
  if (page.hasRunningText) for (const paragraph of model.footer) addParagraphs(slide, [paragraph]);
  if (page.inImage) {
    // Ya se ven en la imagen: van transparentes, para que se puedan buscar y copiar.
    const height = page.inImage.style.size * 1.4;
    const box = { x: 0, y: page.height - height, width: page.width, height };
    const paragraph = loose([page.inImage], 0, page.width, height);
    addTextBox(slide, box, paragraphXml(slide, paragraph, 0, 0, true));
  }
  const name = `slide${index + 1}.xml`;
  const xml =
    `${XML_HEADER}<p:sld ${NAMESPACES}><p:cSld><p:spTree>${EMPTY_TREE}${slide.shapes.join("")}` +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>";
  return [
    entry(`ppt/slides/${name}`, xml),
    entry(`ppt/slides/_rels/${name}.rels`, slide.rels.toXml()),
  ];
}

export async function buildPptxFromPages(pages: ReadonlyArray<LayoutPage>): Promise<ArrayBuffer> {
  const model = readBlocks(pages);
  const size = slideSize(model.pages);
  const media = new Media();
  const slides = model.pages.flatMap((_, i) => writeSlide(model, i, size, media));
  const overrides: Array<readonly [string, string]> = [
    ["ppt/presentation.xml", CONTENT_TYPE.presentation],
    [MASTER, CONTENT_TYPE.slideMaster],
    [LAYOUT, CONTENT_TYPE.slideLayout],
    [THEME, CONTENT_TYPE.theme],
    ...model.pages.map((_, i) => [`ppt/slides/slide${i + 1}.xml`, CONTENT_TYPE.slide] as const),
  ];
  return writeZip([
    contentTypes(overrides),
    rootRelationships("ppt/presentation.xml"),
    appProperties(),
    ...presentation(model.pages.length, emu(size.width), emu(size.height)),
    ...fixedParts(),
    ...slides,
    ...media.entries,
  ]);
}
