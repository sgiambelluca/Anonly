import type { LayoutPage } from "@anonly/shared";
import { describe, expect, it } from "vitest";

import { decimalSeparator, parseNumber } from "../layout/xlsx-numbers.js";
import { buildXlsxFromPages } from "../layout/xlsx.js";

import {
  elements,
  grid,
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
      "+5491122334455",
      "+3",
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

  it("a very long cell goes on in the rows below", async () => {
    // El corte caería en medio del par: el carácter entero pasa a la fila siguiente.
    const long = `${"a".repeat(32766)}\u{1F600}${"b".repeat(40000)}FIN`;
    const input = page(
      [
        textRun(long, 55, 114, { width: 100 }),
        textRun("al lado", 205, 114),
        textRun("abajo", 55, 134),
      ],
      { rules: grid([50, 200, 350], [100, 120, 140]) },
    );
    const read = await cells([input]);
    expect(read.map((c) => c.ref)).toEqual(["A1", "B1", "A2", "A3", "A4", "B4"]);
    const column = read.filter((c) => c.ref.startsWith("A")).slice(0, 3);
    expect(column.map((c) => c.value).join("")).toBe(long);
    expect(column.every((c) => c.value.length <= 32767)).toBe(true);
    expect(column[1]?.value.startsWith("\u{1F600}")).toBe(true);
    expect(read.find((c) => c.ref === "A4")?.value).toBe("abajo");
  });
});
