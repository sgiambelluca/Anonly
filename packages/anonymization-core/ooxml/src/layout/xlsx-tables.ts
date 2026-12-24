/** Las tablas del documento, con las que siguen en otra página ya unidas. */

import type { DocumentModel, Paragraph, Table } from "./model.js";

const SAME_COLUMN = 4;

export interface SheetCell {
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly colSpan: number;
  readonly text: string;
  readonly bold: boolean;
  readonly fill?: string;
}

export interface SheetTable {
  readonly widths: ReadonlyArray<number>; // en puntos
  readonly rowCount: number;
  readonly cells: ReadonlyArray<SheetCell>; // sin las tapadas por una unión
}

export function paragraphText(paragraph: Paragraph): string {
  return paragraph.spans
    .map((s) => s.text)
    .join("")
    .trim();
}

export function cellsOf(table: Table): SheetCell[] {
  return table.rows.flatMap((row, r) =>
    row.cells
      .filter((cell) => cell.merge !== "continue")
      .map((cell) => {
        const spans = cell.paragraphs.flatMap((p) => p.spans);
        return {
          row: r,
          column: cell.column,
          rowSpan: cell.rowSpan,
          colSpan: cell.colSpan,
          text: cell.paragraphs.map(paragraphText).join("\n"),
          bold: spans.length > 0 && spans.every((s) => s.style.bold),
          ...(cell.fill ? { fill: cell.fill } : {}),
        };
      }),
  );
}

function sameColumns(a: Table, b: Table): boolean {
  return (
    a.edges.length === b.edges.length &&
    a.edges.every((edge, i) => Math.abs(edge - (b.edges[i] ?? 0)) <= SAME_COLUMN)
  );
}

function firstRow(cells: ReadonlyArray<SheetCell>): string {
  return JSON.stringify(cells.filter((c) => c.row === 0).map((c) => [c.column, c.text]));
}

function toSheet(table: Table): SheetTable {
  return {
    widths: table.edges.slice(1).map((edge, i) => edge - (table.edges[i] ?? 0)),
    rowCount: table.rows.length,
    cells: cellsOf(table),
  };
}

/** Agrega las filas de la continuación, sin repetir la fila de títulos. */
function append(sheet: SheetTable, next: Table): SheetTable {
  const added = cellsOf(next);
  const skip = firstRow(added) === firstRow(sheet.cells) ? 1 : 0;
  return {
    widths: sheet.widths,
    rowCount: sheet.rowCount + next.rows.length - skip,
    cells: sheet.cells.concat(
      added.filter((c) => c.row >= skip).map((c) => ({ ...c, row: c.row - skip + sheet.rowCount })),
    ),
  };
}

export function collectTables(model: DocumentModel): SheetTable[] {
  const out: SheetTable[] = [];
  // La tabla con la que terminó la página anterior, si terminó en una.
  let open: Table | undefined;
  for (const page of model.pages) {
    page.blocks.forEach((block, i) => {
      if (block.kind !== "table") return;
      const last = out[out.length - 1];
      if (i === 0 && open && last && sameColumns(open, block)) {
        out[out.length - 1] = append(last, block);
      } else out.push(toSheet(block));
    });
    const end = page.blocks[page.blocks.length - 1];
    open = end?.kind === "table" ? end : undefined;
  }
  return out;
}
