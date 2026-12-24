/** El Word (§6.9.2). */

import type { LayoutPage } from "@anonly/shared";

import { writeZip, type ZipEntry } from "../../zip.js";
import type { Block, Columns, DocumentModel, PageModel } from "../model.js";
import { readBlocks } from "../read-blocks.js";
import { maxOf, minOf } from "../util.js";

import { pictureXml, ruleXml, textBoxXml } from "./drawing.js";
import {
  appProperties,
  CONTENT_TYPE,
  contentTypes,
  entry,
  rootRelationships,
  styles,
} from "./package.js";
import { tableXml } from "./table.js";
import {
  NAMESPACES,
  paragraphXml,
  Relationships,
  runs,
  spacer,
  twips,
  XML_HEADER,
  type Margins,
} from "./xml.js";

const PAGE_BREAK = '<w:r><w:br w:type="page"/></w:r>';
const COLUMN_BREAK = '<w:r><w:br w:type="column"/></w:r>';

const SLACK = 10; // lo que puede crecer una hoja sin pasar a otra
const KEPT_GAP = 6; // un espacio no se achica más que esto
const MAX_SIDE = 22 * 72; // la hoja más grande que abre Word

interface PageMargins extends Margins {
  readonly top: number;
  readonly bottom: number;
}

interface Section {
  readonly width: number;
  readonly height: number;
  readonly margins: PageMargins;
  readonly continuous: boolean;
  readonly columns: ReadonlyArray<{ readonly width: number; readonly space: number }>;
  readonly body: string[];
}

interface Context {
  readonly rels: Relationships;
  readonly media: ZipEntry[];
  nextId: number;
}

function contentBox(pages: ReadonlyArray<PageModel>): PageMargins {
  const width = pages[0]?.width ?? 595;
  const height = pages[0]?.height ?? 842;
  const blocks = pages.flatMap((p) => p.blocks);
  const lefts = blocks.map((b) =>
    b.kind === "paragraph"
      ? b.zoneLeft
      : b.kind === "table"
        ? (b.edges[0] ?? 0)
        : (b.columns[0]?.left ?? 0),
  );
  const rights = blocks.map((b) =>
    b.kind === "paragraph"
      ? b.zoneRight
      : b.kind === "table"
        ? (b.edges[b.edges.length - 1] ?? width)
        : (b.columns[b.columns.length - 1]?.right ?? width),
  );
  const top = Math.max(
    0,
    minOf(
      blocks.map((b) => b.top),
      36,
    ),
  );
  const bottom =
    height -
    maxOf(
      blocks.map((b) => b.bottom),
      height - 36,
    );
  return {
    left: Math.max(0, minOf(lefts, 36)),
    // Un poco de aire: la tipografía puede ser otra y ocupar más.
    right: Math.min(width, maxOf(rights, width - 36) + 2),
    top,
    bottom: Math.max(0, Math.min(bottom - SLACK, 14)),
  };
}

function columnsSection(block: Columns, section: Section): Section {
  return {
    ...section,
    continuous: true,
    columns: block.columns.map((column, i) => ({
      width: column.right - column.left,
      space: (block.columns[i + 1]?.left ?? column.right) - column.right,
    })),
    body: [],
  };
}

function columnsBody(block: Columns, context: Context): string[] {
  return block.columns.flatMap((column, i) => {
    const margins = { left: column.left, right: column.right };
    let cursor = block.top;
    const out = column.paragraphs.map((p) => {
      const xml = paragraphXml(p, margins, p.top - cursor, context.rels);
      cursor = p.bottom;
      return xml;
    });
    return i < block.columns.length - 1 ? [...out, spacer(1, COLUMN_BREAK)] : out;
  });
}

function drawings(page: PageModel, context: Context): string {
  const pictures = page.images.map((image) => {
    const id = context.nextId++;
    const name = `media/image${context.media.length + 1}.${image.image.format}`;
    context.media.push({ name: `word/${name}`, data: new Uint8Array(image.image.bytes) });
    return pictureXml(id, image, context.rels.add("image", name));
  });
  const boxes = page.texts.map((text) =>
    textBoxXml(context.nextId++, text, runs(text.spans, context.rels)),
  );
  const rules = page.rules.map((rule) => ruleXml(context.nextId++, rule));
  return [...pictures, ...rules, ...boxes].join("");
}

/**
 * El espacio que va antes de cada bloque. Dos cosas a la misma altura van una
 * debajo de la otra: ese corrimiento sale del espacio que sigue y, si no alcanza,
 * de los más grandes de la hoja, para que lo último no pase a otra.
 */
function gapsBefore(blocks: ReadonlyArray<Block>, start: number, limit: number): number[] {
  let cursor = start;
  const gaps = blocks.map((block, i) => {
    // Sin un párrafo en el medio, Word funde dos tablas en una.
    const least = block.kind === "table" && (i === 0 || blocks[i - 1]?.kind === "table") ? 1 : 0;
    const gap = Math.max(least, block.top - cursor);
    cursor += gap + block.bottom - block.top;
    return gap;
  });
  const over = cursor - limit;
  const room = gaps.reduce((sum, gap) => sum + Math.max(0, gap - KEPT_GAP), 0);
  if (over <= 0 || room <= 0) return gaps;
  const share = Math.min(1, over / room);
  return gaps.map((gap) => gap - Math.max(0, gap - KEPT_GAP) * share);
}

/** Los bloques de una página, en la sección abierta y en las que abran sus columnas. */
function writePage(
  page: PageModel,
  sections: Section[],
  context: Context,
  box: { readonly start: number; readonly end: number },
): void {
  let section = sections[sections.length - 1];
  if (!section) return;
  const anchored = drawings(page, context);
  if (anchored) section.body.push(spacer(1, anchored));
  const gaps = gapsBefore(page.blocks, box.start + (anchored ? 1 : 0), box.end);
  let previous: Block | undefined;
  for (const [i, block] of page.blocks.entries()) {
    const gap = gaps[i] ?? 0;
    if (block.kind === "columns") {
      const columns = columnsSection(block, section);
      columns.body.push(...columnsBody(block, context));
      const after: Section = { ...section, continuous: true, columns: [], body: [] };
      sections.push(columns, after);
      section = after;
    } else if (block.kind === "table") {
      if (gap > 0) section.body.push(spacer(gap));
      section.body.push(tableXml(block, section.margins, context.rels));
    } else {
      section.body.push(paragraphXml(block, section.margins, gap, context.rels));
    }
    previous = block;
  }
  if (previous?.kind === "table") section.body.push(spacer());
}

function buildSections(model: DocumentModel, context: Context): Section[] {
  const groups: PageModel[][] = [];
  for (const page of model.pages) {
    const group = groups[groups.length - 1];
    const first = group?.[0];
    if (
      first &&
      Math.abs(first.width - page.width) < 1 &&
      Math.abs(first.height - page.height) < 1
    ) {
      group.push(page);
    } else groups.push([page]);
  }
  const sections: Section[] = [];
  for (const group of groups) {
    const { width, height } = group[0] ?? { width: 595, height: 842 };
    const box = contentBox(group);
    // Word empieza el cuerpo debajo del encabezado: el espacio de arriba se mide desde ahí.
    const headerEnd = model.header[model.header.length - 1]?.bottom ?? 0;
    const margins = { ...box, top: Math.max(box.top, headerEnd) };
    // El cuerpo termina donde empieza el pie.
    const footerStart = model.footer[0]?.top ?? height;
    const end = Math.min(height - margins.bottom - SLACK / 2, footerStart);
    sections.push({ width, height, margins, continuous: false, columns: [], body: [] });
    group.forEach((page, i) => {
      if (i > 0) sections[sections.length - 1]?.body.push(spacer(1, PAGE_BREAK));
      writePage(page, sections, context, { start: margins.top + (i > 0 ? 1 : 0), end });
    });
  }
  return sections;
}

interface Running {
  readonly references: string;
  readonly entries: ReadonlyArray<ZipEntry>;
  readonly overrides: ReadonlyArray<readonly [string, string]>;
}

function runningParts(model: DocumentModel, box: PageMargins, context: Context): Running {
  const entries: ZipEntry[] = [];
  const overrides: Array<readonly [string, string]> = [];
  let references = "";
  const parts = [
    { kind: "header", tag: "hdr", paragraphs: model.header },
    { kind: "footer", tag: "ftr", paragraphs: model.footer },
  ] as const;
  for (const { kind, tag, paragraphs } of parts) {
    const first = paragraphs[0];
    if (!first) continue;
    const rels = new Relationships();
    // La sangría se mide desde el margen de la primera sección.
    const margins = {
      left: box.left,
      right: maxOf(
        paragraphs.map((p) => p.zoneRight),
        box.right,
      ),
    };
    let cursor = first.top;
    const body = paragraphs
      .map((paragraph) => {
        const xml = paragraphXml(paragraph, margins, paragraph.top - cursor, rels);
        cursor = paragraph.bottom;
        return xml;
      })
      .join("");
    const name = `${kind}1.xml`;
    entries.push(entry(`word/${name}`, `${XML_HEADER}<w:${tag} ${NAMESPACES}>${body}</w:${tag}>`));
    if (!rels.empty) entries.push(entry(`word/_rels/${name}.rels`, rels.toXml()));
    overrides.push([`word/${name}`, CONTENT_TYPE[kind]]);
    references += `<w:${kind}Reference w:type="default" r:id="${context.rels.add(kind, name)}"/>`;
  }
  return { references, entries, overrides };
}

function sectionProperties(
  section: Section,
  model: DocumentModel,
  running: Running,
  first: boolean,
): string {
  const { margins } = section;
  const width = Math.min(MAX_SIDE, section.width);
  const height = Math.min(MAX_SIDE, section.height);
  // En una hoja recortada los márgenes no pueden pasar de la mitad.
  const inside = (value: number, side: number, full: number): number =>
    side < full ? Math.max(0, Math.min(value, side / 2)) : value;
  const across = (value: number): number => inside(value, width, section.width);
  const down = (value: number): number => inside(value, height, section.height);
  const headerAt = model.header[0]?.top;
  const last = model.footer[model.footer.length - 1];
  const footerAt = last ? (model.pages[0]?.height ?? section.height) - last.bottom : 0;
  const top = Math.max(margins.top, headerAt ?? 0);
  // Sin encabezado ni pie en la primera hoja, Word la deja sin ninguno.
  const titlePage = first && running.references !== "" && model.pages[0]?.hasRunningText === false;
  const cols =
    section.columns.length > 1
      ? `<w:cols w:num="${section.columns.length}" w:equalWidth="0">` +
        section.columns
          .map(
            (c, i) =>
              `<w:col w:w="${twips(c.width)}"${i < section.columns.length - 1 ? ` w:space="${twips(c.space)}"` : ""}/>`,
          )
          .join("") +
        "</w:cols>"
      : '<w:cols w:space="708"/>';
  const start = first ? model.firstPageNumber : undefined;
  return (
    `<w:sectPr>${running.references}` +
    (section.continuous ? '<w:type w:val="continuous"/>' : "") +
    `<w:pgSz w:w="${twips(width)}" w:h="${twips(height)}"${width > height ? ' w:orient="landscape"' : ""}/>` +
    `<w:pgMar w:top="${twips(down(top))}" w:right="${twips(across(width - margins.right))}" w:bottom="${twips(down(margins.bottom))}" w:left="${twips(across(margins.left))}"` +
    ` w:header="${twips(down(Math.max(0, headerAt ?? 0)))}" w:footer="${twips(down(Math.max(0, footerAt)))}" w:gutter="0"/>` +
    (start === undefined ? "" : `<w:pgNumType w:start="${start}"/>`) +
    cols +
    (titlePage ? "<w:titlePg/>" : "") +
    "</w:sectPr>"
  );
}

export async function buildDocxFromPages(pages: ReadonlyArray<LayoutPage>): Promise<ArrayBuffer> {
  const model = readBlocks(pages);
  const context: Context = { rels: new Relationships(), media: [], nextId: 1 };
  context.rels.add("styles", "styles.xml");
  const sections = buildSections(model, context);
  const running = runningParts(model, sections[0]?.margins ?? contentBox([]), context);
  const body = sections
    .map((section, i) => {
      const properties = sectionProperties(section, model, running, i === 0);
      const content = section.body.join("");
      // La última sección va suelta; las demás, en su último párrafo.
      return i === sections.length - 1
        ? `${content || spacer()}${properties}`
        : `${content}${spacer(1, "", properties)}`;
    })
    .join("");
  const document = `${XML_HEADER}<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>`;
  return writeZip([
    contentTypes([
      ["word/document.xml", CONTENT_TYPE.document],
      ["word/styles.xml", CONTENT_TYPE.styles],
      ...running.overrides,
    ]),
    rootRelationships("word/document.xml"),
    appProperties(),
    entry("word/document.xml", document),
    entry("word/_rels/document.xml.rels", context.rels.toXml()),
    styles(),
    ...running.entries,
    ...context.media,
  ]);
}
