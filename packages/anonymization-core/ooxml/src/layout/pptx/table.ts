/** Una tabla con líneas como tabla de PowerPoint (`a:tbl`), con sus celdas unidas. */

import { emu } from "../docx/xml.js";
import type { Cell, Table } from "../model.js";

import { addGraphicTable, paragraphXml, type Slide } from "./shapes.js";

const SIDES = [
  ["left", "lnL"],
  ["right", "lnR"],
  ["top", "lnT"],
  ["bottom", "lnB"],
] as const;
const CELL_MARGIN = 2; // pt, a los costados
const BORDER_WIDTH = 0.5;
const EMPTY_CELL = '<a:p><a:endParaRPr sz="100"/></a:p>';

function properties(slide: Slide, cell: Cell | undefined): string {
  const lines = SIDES.map(([side, tag]) => {
    const color = cell?.borders[side];
    return color
      ? `<a:${tag} w="${emu(BORDER_WIDTH * slide.frame.scale)}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:${tag}>`
      : `<a:${tag} w="0"><a:noFill/></a:${tag}>`;
  }).join("");
  const fill = cell?.fill
    ? `<a:solidFill><a:srgbClr val="${cell.fill}"/></a:solidFill>`
    : "<a:noFill/>";
  const margin = emu(CELL_MARGIN * slide.frame.scale);
  return `<a:tcPr marL="${margin}" marR="${margin}" marT="0" marB="0">${lines}${fill}</a:tcPr>`;
}

function content(slide: Slide, table: Table, cell: Cell | undefined, top: number): string {
  if (!cell || cell.paragraphs.length === 0) return EMPTY_CELL;
  const left = (table.edges[cell.column] ?? 0) + CELL_MARGIN;
  let cursor = top;
  return cell.paragraphs
    .map((paragraph) => {
      const xml = paragraphXml(slide, paragraph, left, paragraph.top - cursor);
      cursor = paragraph.bottom;
      return xml;
    })
    .join("");
}

/** La celda que ocupa cada lugar de la grilla, con la esquina de su unión. */
interface Place {
  readonly cell: Cell;
  readonly column: number;
  readonly row: number;
}

function places(table: Table): ReadonlyArray<ReadonlyArray<Place | undefined>> {
  const columns = table.edges.length - 1;
  const grid: Array<Array<Place | undefined>> = table.rows.map(() =>
    Array.from({ length: columns }),
  );
  table.rows.forEach((row, r) => {
    for (const cell of row.cells) {
      if (cell.merge === "continue") continue;
      for (let down = 0; down < cell.rowSpan; down += 1) {
        for (let across = 0; across < cell.colSpan; across += 1) {
          const target = grid[r + down];
          if (target && cell.column + across < columns) {
            target[cell.column + across] = { cell, column: cell.column, row: r };
          }
        }
      }
    }
  });
  return grid;
}

export function addTable(slide: Slide, table: Table): void {
  const { scale } = slide.frame;
  const left = table.edges[0] ?? 0;
  const width = (table.edges[table.edges.length - 1] ?? left) - left;
  const columns = table.edges
    .slice(1)
    .map((edge, i) => `<a:gridCol w="${emu((edge - (table.edges[i] ?? 0)) * scale)}"/>`)
    .join("");
  const grid = places(table);
  let top = table.top;
  let height = 0;
  const rows = table.rows
    .map((row, r) => {
      const cells = (grid[r] ?? [])
        .map((place, column) => {
          if (!place) return `<a:tc>${body(EMPTY_CELL)}${properties(slide, undefined)}</a:tc>`;
          const { cell } = place;
          const across = column > place.column;
          const down = r > place.row;
          const span =
            (!across && cell.colSpan > 1 ? ` gridSpan="${cell.colSpan}"` : "") +
            (!down && cell.rowSpan > 1 ? ` rowSpan="${cell.rowSpan}"` : "") +
            (across ? ' hMerge="1"' : "") +
            (down ? ' vMerge="1"' : "");
          const text = across || down ? EMPTY_CELL : content(slide, table, cell, top);
          return `<a:tc${span}>${body(text)}${properties(slide, cell)}</a:tc>`;
        })
        .join("");
      top += row.height;
      height += row.height;
      return `<a:tr h="${emu(row.height * scale)}">${cells}</a:tr>`;
    })
    .join("");
  addGraphicTable(
    slide,
    { x: left, y: table.top, width, height },
    `<a:tbl><a:tblPr/><a:tblGrid>${columns}</a:tblGrid>${rows}</a:tbl>`,
  );
}

const body = (paragraphs: string): string =>
  `<a:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</a:txBody>`;
