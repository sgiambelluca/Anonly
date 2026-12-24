/** El Excel: solo las tablas, nunca una fórmula (§6.9.3). */

import type { ExcelSheetsMode, LayoutPage } from "@anonly/shared";

import { escapeAttr, escapeText } from "../xml.js";
import { writeZip, type ZipEntry } from "../zip.js";

import { appProperties, contentTypes, entry, rootRelationships } from "./docx/package.js";
import { XML_HEADER } from "./docx/xml.js";
import { readBlocks } from "./read-blocks.js";
import {
  decimalSeparator,
  isIdentifierHeader,
  parseNumber,
  type DecimalSeparator,
} from "./xlsx-numbers.js";
import { collectTables, type SheetCell, type SheetTable } from "./xlsx-tables.js";

export interface XlsxResult {
  readonly bytes: ArrayBuffer;
  readonly tableCount: number; // 0: no hay tablas, y bytes está vacío
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const MAX_CELL_TEXT = 32767; // el límite de Excel; lo que sigue va en filas debajo
const POINTS_PER_CHARACTER = 5.25;

/** Los estilos que van apareciendo: negrita, fondo y formato de número. */
class Styles {
  private readonly fills: string[] = [];
  private readonly formats: string[] = [];
  private readonly xfs: string[] = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  ];
  private readonly byKey = new Map<string, number>([["false||General", 0]]);

  index(bold: boolean, fill: string | undefined, format: string): number {
    const key = `${bold}|${fill ?? ""}|${format}`;
    const known = this.byKey.get(key);
    if (known !== undefined) return known;
    let fillId = 0;
    if (fill) {
      let at = this.fills.indexOf(fill);
      if (at < 0) at = this.fills.push(fill) - 1;
      fillId = at + 2; // los dos primeros son obligatorios
    }
    let formatId = 0;
    if (format !== "General") {
      let at = this.formats.indexOf(format);
      if (at < 0) at = this.formats.push(format) - 1;
      formatId = 164 + at;
    }
    const xf =
      `<xf numFmtId="${formatId}" fontId="${bold ? 1 : 0}" fillId="${fillId}" borderId="0" xfId="0"` +
      ' applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>';
    this.byKey.set(key, this.xfs.length);
    return this.xfs.push(xf) - 1;
  }

  toXml(): string {
    const formats = this.formats
      .map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escapeAttr(code)}"/>`)
      .join("");
    const fills = this.fills
      .map(
        (color) =>
          `<fill><patternFill patternType="solid"><fgColor rgb="FF${color.toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`,
      )
      .join("");
    return (
      `${XML_HEADER}<styleSheet xmlns="${MAIN}">` +
      (formats ? `<numFmts count="${this.formats.length}">${formats}</numFmts>` : "") +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      `<fills count="${this.fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills}</fills>` +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
    );
  }
}

function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function cellXml(
  cell: SheetCell,
  ref: string,
  identifier: boolean,
  decimal: DecimalSeparator,
  styles: Styles,
): string {
  const number = identifier ? undefined : parseNumber(cell.text, decimal);
  const style = styles.index(cell.bold, cell.fill, number?.format ?? "General");
  if (number) return `<c r="${ref}" s="${style}"><v>${number.value}</v></c>`;
  if (!cell.text) return `<c r="${ref}" s="${style}"/>`;
  return stringXml(cell.text, ref, style);
}

/** Siempre como cadena en línea: un texto que empieza con "=" no es una fórmula. */
function stringXml(text: string, ref: string, style: number): string {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeText(text)}</t></is></c>`;
}

/** Parte un texto en pedazos que entran en una celda, sin separar un par de un carácter. */
function cellChunks(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  while (text.length - from > MAX_CELL_TEXT) {
    let to = from + MAX_CELL_TEXT;
    const last = text.charCodeAt(to - 1);
    if (last >= 0xd800 && last <= 0xdbff) to -= 1;
    out.push(text.slice(from, to));
    from = to;
  }
  out.push(text.slice(from));
  return out;
}

/** Cuántas filas se agregan debajo de cada una para lo que no entra en sus celdas. */
function addedRows(table: SheetTable): ReadonlyArray<number> {
  const added = Array.from({ length: table.rowCount }, () => 0);
  for (const cell of table.cells) {
    if (cell.text.length <= MAX_CELL_TEXT) continue;
    // Debajo de la unión: adentro quedarían tapadas.
    const last = cell.row + cell.rowSpan - 1;
    added[last] = Math.max(added[last] ?? 0, cellChunks(cell.text).length - 1);
  }
  return added;
}

/** Una hoja con una o más tablas, separadas por una fila vacía. */
function sheetXml(
  tables: ReadonlyArray<SheetTable>,
  decimal: DecimalSeparator,
  styles: Styles,
): string {
  const widths: number[] = [];
  const rows: Array<Array<{ readonly column: number; readonly xml: string }>> = [];
  const merges: string[] = [];
  let offset = 0;
  for (const table of tables) {
    table.widths.forEach((width, i) => {
      widths[i] = Math.max(widths[i] ?? 0, width);
    });
    const identifiers = new Set(
      table.cells.filter((c) => c.row === 0 && isIdentifierHeader(c.text)).map((c) => c.column),
    );
    const added = addedRows(table);
    // Dónde queda cada fila de la tabla, corrida por las agregadas arriba.
    const at: number[] = [];
    let end = offset;
    for (const extra of added) {
      at.push(end);
      end += 1 + extra;
    }
    for (const cell of table.cells) {
      const row = at[cell.row] ?? offset + cell.row;
      const lastIndex = cell.row + cell.rowSpan - 1;
      const last = at[lastIndex] ?? offset + lastIndex;
      const right = columnName(cell.column + cell.colSpan - 1);
      const put = (into: number, xml: string): void => {
        (rows[into] ??= []).push({ column: cell.column, xml });
      };
      const ref = `${columnName(cell.column)}${row + 1}`;
      const [first = "", ...more] = cellChunks(cell.text);
      put(
        row,
        cellXml({ ...cell, text: first }, ref, identifiers.has(cell.column), decimal, styles),
      );
      if (cell.rowSpan > 1 || cell.colSpan > 1) merges.push(`${ref}:${right}${last + 1}`);
      more.forEach((text, i) => {
        const line = last + 2 + i;
        const below = `${columnName(cell.column)}${line}`;
        put(line - 1, stringXml(text, below, styles.index(cell.bold, cell.fill, "General")));
        if (cell.colSpan > 1) merges.push(`${below}:${right}${line}`);
      });
    }
    offset = end + 1;
  }
  const cols = widths
    .map((width, i) => {
      const chars = Math.min(100, Math.max(4, Math.round(width / POINTS_PER_CHARACTER)));
      return `<col min="${i + 1}" max="${i + 1}" width="${chars}" customWidth="1"/>`;
    })
    .join("");
  const data = rows
    .map((cells, i) => {
      const sorted = [...cells].sort((a, b) => a.column - b.column);
      return `<row r="${i + 1}">${sorted.map((c) => c.xml).join("")}</row>`;
    })
    .join("");
  const merged = merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("");
  return (
    `${XML_HEADER}<worksheet xmlns="${MAIN}"><cols>${cols}</cols><sheetData>${data}</sheetData>` +
    (merged ? `<mergeCells count="${merges.length}">${merged}</mergeCells>` : "") +
    "</worksheet>"
  );
}

export async function buildXlsxFromPages(
  pages: ReadonlyArray<LayoutPage>,
  sheets: ExcelSheetsMode,
): Promise<XlsxResult> {
  const tables = collectTables(readBlocks(pages));
  if (tables.length === 0) return { bytes: new ArrayBuffer(0), tableCount: 0 };
  const decimal = decimalSeparator(tables.flatMap((t) => t.cells.map((c) => c.text)));
  const styles = new Styles();
  const groups = sheets === "single" ? [tables] : tables.map((t) => [t]);
  const parts: ZipEntry[] = groups.map((group, i) =>
    entry(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(group, decimal, styles)),
  );
  const workbook =
    `${XML_HEADER}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>` +
    groups
      .map((_, i) => `<sheet name="Tabla ${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("") +
    "</sheets></workbook>";
  const relationships =
    `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    groups
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join("") +
    `<Relationship Id="rId${groups.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`;
  const bytes = await writeZip([
    contentTypes([
      ["xl/workbook.xml", `${TYPE}.sheet.main+xml`],
      ["xl/styles.xml", `${TYPE}.styles+xml`],
      ...parts.map((p) => [p.name, `${TYPE}.worksheet+xml`] as const),
    ]),
    rootRelationships("xl/workbook.xml"),
    appProperties(),
    entry("xl/workbook.xml", workbook),
    entry("xl/_rels/workbook.xml.rels", relationships),
    entry("xl/styles.xml", styles.toXml()),
    ...parts,
  ]);
  return { bytes, tableCount: tables.length };
}
