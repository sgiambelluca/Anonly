import type { LayoutPage } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { decimalSeparator, parseNumber } from "../layout/xlsx-numbers.js";
import { buildXlsxFromPages } from "../layout/xlsx.js";

import {
  elements,
  page,
  part,
  parts,
  tablePage,
  textOf,
  textRun,
} from "./fixtures/layout-fixtures.js";

interface ReadCell {
  readonly ref: string;
  readonly value: string;
  readonly isText: boolean;
}

async function cells(pages: ReadonlyArray<LayoutPage>, sheet = 1): Promise<ReadCell[]> {
  const { bytes } = await buildXlsxFromPages(pages, "per-table");
  const xml = await part(bytes, `xl/worksheets/sheet${sheet}.xml`);
  return elements(xml, "c").map((c) => ({
    ref: c.attrs[c.attrs.indexOf("r") + 1] ?? "",
    value: textOf(c),
    isText: c.attrs.includes("inlineStr"),
  }));
}

const column = async (values: ReadonlyArray<string>, header = "Dato"): Promise<ReadCell[]> =>
  (await cells([tablePage([[header, "z"], ...values.map((v) => [v, "z"])])])).filter(
    (c) => c.ref.startsWith("A") && c.ref !== "A1",
  );

describe("OOXML — unit: el Excel de las páginas", () => {
  it("numbers are typed by the separator of the document", async () => {
    const comma = await column(["1.234,50", "(10)", "$ 1.000", "25 %", "-3"]);
    expect(comma.map((c) => [c.value, c.isText])).toEqual([
      ["1234.5", false],
      ["-10", false],
      ["1000", false],
      ["0.25", false],
      ["-3", false],
    ]);
    const dot = await column(["1,234.50", "3.5", "12,000"]);
    expect(dot.map((c) => c.value)).toEqual(["1234.5", "3.5", "12000"]);
    expect(decimalSeparator(["1.234.567"])).toBe(",");
    expect(decimalSeparator(["1,234,567"])).toBe(".");
    expect(decimalSeparator(["1.234", "hola"])).toBe(",");
  });

  it("identifiers, dates and leading zeros stay as text", async () => {
    const values = [
      "007",
      "1234567890123456",
      "12/05/2024",
      "2024-05-12",
      "12.345.678",
      "20-12345678-9",
      "20000000001",
      "12.05.2024",
      "1,2,3",
    ];
    const read = await column(values);
    expect(read.map((c) => [c.value, c.isText])).toEqual(values.map((v) => [v, true]));
    const headed = await column(["30123456"], "D.N.I.");
    expect(headed[0]?.isText).toBe(true);
    expect(parseNumber("(5", ",")).toBeUndefined();
    expect(parseNumber("12.345.678,00", ",")?.value).toBe(12345678);
    expect(parseNumber("0,5", ",")?.value).toBe(0.5);
  });

  it("a cell never becomes a formula", async () => {
    const values = ["=SUM(A1)", "+cmd", "-x", "@ref", "=1+1"];
    const read = await column(values);
    expect(read.map((c) => [c.value, c.isText])).toEqual(values.map((v) => [v, true]));
    const { bytes } = await buildXlsxFromPages([tablePage([["=1", "b"]])], "single");
    for (const xml of (await parts(bytes)).values()) expect(xml).not.toMatch(/<f[ >]/);
  });

  it("a table that continues on the next page is one table", async () => {
    const pages = [
      tablePage([
        ["Nombre", "Monto"],
        ["Ana", "1"],
      ]),
      tablePage([
        ["Nombre", "Monto"],
        ["Luis", "2"],
      ]),
      tablePage([["Eva", "3"]]),
    ];
    const { tableCount } = await buildXlsxFromPages(pages, "per-table");
    expect(tableCount).toBe(1);
    expect((await cells(pages)).map((c) => `${c.ref}=${c.value}`)).toEqual([
      "A1=Nombre",
      "B1=Monto",
      "A2=Ana",
      "B2=1",
      "A3=Luis",
      "B3=2",
      "A4=Eva",
      "B4=3",
    ]);
    // Con texto en el medio son dos.
    const base = tablePage([["Eva", "3"]], 200);
    const split = [
      tablePage([
        ["Nombre", "Monto"],
        ["Ana", "1"],
      ]),
      {
        ...base,
        layout: { ...base.layout, runs: [textRun("Aparte", 50, 100), ...base.layout.runs] },
      },
    ];
    expect((await buildXlsxFromPages(split, "per-table")).tableCount).toBe(2);
  });

  it("sheets per table or all in one", async () => {
    const pages = [tablePage([["a", "b"]]), tablePage([["c", "d", "e"]])];
    const per = await parts((await buildXlsxFromPages(pages, "per-table")).bytes);
    expect(per.has("xl/worksheets/sheet2.xml")).toBe(true);
    expect(per.get("xl/workbook.xml")).toContain('name="Tabla 2"');
    const single = await buildXlsxFromPages(pages, "single");
    expect(single.tableCount).toBe(2);
    const sheet = await part(single.bytes, "xl/worksheets/sheet1.xml");
    expect(elements(sheet, "row").map((r) => r.attrs[1])).toEqual(["1", "3"]);
  });

  it("a document without tables returns tableCount 0", async () => {
    const result = await buildXlsxFromPages([page([textRun("solo texto", 100, 100)])], "single");
    expect(result.tableCount).toBe(0);
    expect(result.bytes.byteLength).toBe(0);
  });
});
