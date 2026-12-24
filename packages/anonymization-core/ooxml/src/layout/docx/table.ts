/** Las tablas de Word: ancho fijo, celdas unidas y borde solo donde hay trazo. */

import type { Cell, Paragraph, Span, Table } from "../model.js";

import { paragraphXml, runs, spacer, twips, type Margins, type Relationships } from "./xml.js";

const SIDES = ["top", "left", "bottom", "right"] as const;

const BORDER_WIDTH = 0.5; // pt
const BORDER_ROOM = 2 * BORDER_WIDTH; // la línea de la celda también ocupa alto
const MIN_LINE = 0.85; // de su interlineado
const MAX_COLUMNS = 63; // Word no abre una tabla más ancha

/**
 * Los párrafos de una celda con el espacio que va antes de cada uno. Si no entran
 * en su alto, ceden primero los espacios y después el interlineado: medio punto
 * por fila alcanza para que la última pase a otra hoja.
 */
function fitCell(
  paragraphs: ReadonlyArray<Paragraph>,
  top: number,
  bottom: number,
): Array<{ readonly paragraph: Paragraph; readonly before: number }> {
  const room = bottom - top - BORDER_ROOM;
  const height = paragraphs.reduce((sum, p) => sum + p.bottom - p.top, 0);
  const scale = height > room ? Math.max(MIN_LINE, room / height) : 1;
  let cursor = top;
  const gaps = paragraphs.map((p) => {
    const gap = Math.max(0, p.top - cursor);
    cursor = Math.max(cursor, p.top) + p.bottom - p.top;
    return gap;
  });
  let over = gaps.reduce((sum, gap) => sum + gap, height * scale) - room;
  return paragraphs.map((p, i) => {
    const gap = gaps[i] ?? 0;
    const before = Math.max(0, gap - Math.max(0, over));
    over -= gap - before;
    return { paragraph: { ...p, lineHeight: p.lineHeight * scale }, before };
  });
}

function cellXml(
  table: Table,
  cell: Cell,
  top: number,
  bottom: number,
  rels: Relationships,
): string {
  const left = table.edges[cell.column] ?? 0;
  const right = table.edges[cell.column + cell.colSpan] ?? left;
  const borders = SIDES.map((side) => {
    const color = cell.borders[side];
    return color
      ? `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${color}"/>`
      : `<w:${side} w:val="nil"/>`;
  }).join("");
  const properties =
    `<w:tcW w:w="${twips(right - left)}" w:type="dxa"/>` +
    (cell.colSpan > 1 ? `<w:gridSpan w:val="${cell.colSpan}"/>` : "") +
    (cell.merge === "start" ? '<w:vMerge w:val="restart"/>' : "") +
    (cell.merge === "continue" ? "<w:vMerge/>" : "") +
    `<w:tcBorders>${borders}</w:tcBorders>` +
    (cell.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${cell.fill}"/>` : "");
  const margins: Margins = { left: left + 2, right: right - 2 };
  const content = fitCell(cell.paragraphs, top, bottom)
    .map(({ paragraph, before }) => paragraphXml(paragraph, margins, before, rels))
    .join("");
  // Una celda termina siempre en un párrafo.
  return `<w:tc><w:tcPr>${properties}</w:tcPr>${content || spacer()}</w:tc>`;
}

/** Las filas como renglones, con una tabulación hasta el borde de cada celda con texto. */
function tabbedXml(table: Table, margins: Margins, rels: Relationships): string {
  const first = table.edges[0] ?? 0;
  return table.rows
    .map((row) => {
      const tabs: number[] = [];
      const spans: Span[] = [];
      for (const cell of row.cells) {
        if (cell.merge === "continue" || cell.paragraphs.length === 0) continue;
        const own = cell.paragraphs.flatMap((paragraph, i) =>
          paragraph.spans.map((span, j) =>
            i > 0 && j === 0 ? { ...span, text: ` ${span.text}` } : span,
          ),
        );
        const [head, ...tail] = own;
        if (!head) continue;
        if (cell.column > 0) tabs.push(table.edges[cell.column] ?? first);
        spans.push(cell.column > 0 ? { ...head, text: `\t${head.text}` } : head, ...tail);
      }
      const stops = tabs
        .map((x) => `<w:tab w:val="left" w:pos="${twips(x - margins.left)}"/>`)
        .join("");
      return (
        "<w:p><w:pPr>" +
        (stops ? `<w:tabs>${stops}</w:tabs>` : "") +
        `<w:spacing w:before="0" w:after="0" w:line="${twips(Math.max(1, row.height))}" w:lineRule="atLeast"/>` +
        `<w:ind w:left="${twips(first - margins.left)}"/></w:pPr>${runs(spans, rels)}</w:p>`
      );
    })
    .join("");
}

export function tableXml(table: Table, margins: Margins, rels: Relationships): string {
  if (table.edges.length - 1 > MAX_COLUMNS) return tabbedXml(table, margins, rels);
  const first = table.edges[0] ?? 0;
  const width = (table.edges[table.edges.length - 1] ?? first) - first;
  const grid = table.edges
    .slice(1)
    .map((edge, i) => `<w:gridCol w:w="${twips(edge - (table.edges[i] ?? 0))}"/>`)
    .join("");
  let top = table.top;
  const rows = table.rows
    .map((row, r) => {
      const cells = row.cells
        .map((cell) => {
          const spanned = table.rows.slice(r, r + cell.rowSpan);
          const bottom = spanned.reduce((sum, { height }) => sum + height, top);
          return cellXml(table, cell, top, bottom, rels);
        })
        .join("");
      top += row.height;
      // LibreOffice le suma el borde al alto de la fila.
      const lined = row.cells.some(({ borders }) => borders.top ?? borders.bottom);
      const height = Math.max(1, row.height - (lined ? BORDER_WIDTH : 0));
      return `<w:tr><w:trPr><w:trHeight w:val="${twips(height)}" w:hRule="atLeast"/></w:trPr>${cells}</w:tr>`;
    })
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/>` +
    `<w:tblInd w:w="${twips(first - margins.left)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    '<w:tblCellMar><w:left w:w="40" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tblCellMar>' +
    `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows}</w:tbl>`
  );
}
