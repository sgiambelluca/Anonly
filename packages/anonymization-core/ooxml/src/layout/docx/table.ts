/** Las tablas de Word: ancho fijo, celdas unidas y borde solo donde hay trazo. */

import type { Cell, Table } from "../model.js";

import { paragraphXml, spacer, twips, type Margins, type Relationships } from "./xml.js";

const SIDES = ["top", "left", "bottom", "right"] as const;

function cellXml(table: Table, cell: Cell, top: number, rels: Relationships): string {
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
  let cursor = top;
  const content = cell.paragraphs
    .map((paragraph) => {
      const before = paragraph.top - cursor;
      cursor = paragraph.bottom;
      return paragraphXml(paragraph, margins, before, rels);
    })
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
    .map((row) => {
      const cells = row.cells.map((cell) => cellXml(table, cell, top, rels)).join("");
      top += row.height;
      return `<w:tr><w:trPr><w:trHeight w:val="${twips(row.height)}" w:hRule="atLeast"/></w:trPr>${cells}</w:tr>`;
    })
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/>` +
    `<w:tblInd w:w="${twips(first - margins.left)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    '<w:tblCellMar><w:left w:w="40" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tblCellMar>' +
    `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows}</w:tbl>`
  );
}
