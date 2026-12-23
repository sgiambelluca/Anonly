/** Las tablas de Word: ancho fijo, celdas unidas y borde solo donde hay trazo. */

import type { Cell, Paragraph, Table } from "../model.js";

import { paragraphXml, spacer, twips, type Margins, type Relationships } from "./xml.js";

const SIDES = ["top", "left", "bottom", "right"] as const;

const BORDER_WIDTH = 0.5; // pt
const BORDER_ROOM = 2 * BORDER_WIDTH; // la línea de la celda también ocupa alto
const MIN_LINE = 0.85; // de su interlineado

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

export function tableXml(table: Table, margins: Margins, rels: Relationships): string {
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
