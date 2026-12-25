/** Cambiar el texto de un PDF con PDFium de verdad (ADR-285). */

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";

import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import { PDFDocument, PDFRawStream, rgb, StandardFonts } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

import { textNotes } from "../components/convert/textNotes.js";
import { PdfiumText } from "../pdf-text/pdfiumText.js";
import { changedPieces } from "../pdf-text/textChange.js";
import type { TextLine } from "../pdf-text/types.js";

const require = createRequire(import.meta.url);
let pdfium: WrappedPdfiumModule;
let fallback: Uint8Array;

beforeAll(async () => {
  const wasm = await readFile(require.resolve("@embedpdf/pdfium/pdfium.wasm"));
  pdfium = await init({ wasmBinary: Uint8Array.from(wasm).buffer });
  pdfium.PDFiumExt_Init();
  const fonts = require.resolve("pdfjs-dist/package.json").replace("package.json", "");
  fallback = new Uint8Array(await readFile(`${fonts}standard_fonts/LiberationSans-Regular.ttf`));
});

async function note(): Promise<Uint8Array> {
  const source = await PDFDocument.create();
  const font = await source.embedFont(StandardFonts.TimesRoman);
  const sheet = source.addPage([595, 842]);
  ["Se entregaron doce cajas", "Este sobra", "Queda igual"].forEach((line, i) =>
    sheet.drawText(line, { x: 60, y: 700 - i * 30, size: 14, font, color: rgb(1, 0, 0) }),
  );
  return source.save();
}
const open = (bytes: Uint8Array) => new PdfiumText(pdfium, bytes, fallback);
const texts = (bytes: Uint8Array): readonly string[] => {
  const pdf = open(bytes);
  try {
    return pdf.readPage(0).lines.map(({ text }) => text);
  } finally {
    pdf.close();
  }
};
function lineWith(pdf: PdfiumText, text: string): TextLine {
  const line = pdf.readPage(0).lines.find((one) => one.text.includes(text));
  if (line === undefined) throw new Error(`No está «${text}»`);
  return line;
}

/** Todo lo que el archivo guarda, también lo que ninguna página usa. */
async function everything(bytes: Uint8Array): Promise<string> {
  const source = await PDFDocument.load(bytes);
  const streams = source.context.enumerateIndirectObjects().flatMap(([, object]) => {
    if (!(object instanceof PDFRawStream)) return [];
    try {
      return [inflateSync(object.contents).toString("latin1")];
    } catch {
      return [Buffer.from(object.contents).toString("latin1")];
    }
  });
  return [Buffer.from(bytes).toString("latin1"), ...streams].join("\n");
}
const written = (text: string) => Buffer.from(text, "latin1").toString("hex").toUpperCase();
const holds = (all: string, text: string) =>
  all.includes(text) || all.toUpperCase().includes(written(text));

describe("PdfiumText", () => {
  it("lee los renglones con su letra, su color y su lugar", async () => {
    const pdf = open(await note());
    const line = lineWith(pdf, "doce");
    pdf.close();
    expect(line).toMatchObject({ text: "Se entregaron doce cajas", color: "#ff0000", angle: 0 });
    expect(line.family).toBe("serif");
    expect(line.fontSize).toBeCloseTo(14, 1);
    expect(line.x).toBeCloseTo(60, 0);
  });

  it("cambia un renglón y borra otro sin tocar los demás", async () => {
    const pdf = open(await note());
    const saved = pdf.save({
      [lineWith(pdf, "doce").id]: { text: "Se entregaron quince cajas en el depósito" },
      [lineWith(pdf, "sobra").id]: { text: "" },
    });
    // El original no cambia: deshacer es sacar un cambio de la lista.
    expect(pdf.readPage(0).lines).toHaveLength(3);
    pdf.close();
    expect(texts(saved)).toEqual(["Se entregaron quince cajas en el depósito", "Queda igual"]);
  });

  it("lo que se cambió o se borró no queda escondido en el archivo", async () => {
    const bytes = await note();
    expect(holds(await everything(bytes), "doce")).toBe(true);
    expect(holds(await everything(bytes), "Este sobra")).toBe(true);
    const pdf = open(bytes);
    const saved = pdf.save({
      [lineWith(pdf, "doce").id]: { text: "Se entregaron quince cajas" },
      [lineWith(pdf, "sobra").id]: { text: "" },
    });
    pdf.close();
    const all = await everything(saved);
    expect(holds(all, "Queda igual")).toBe(true);
    expect(holds(all, "doce")).toBe(false);
    expect(holds(all, "Este sobra")).toBe(false);
  });

  it("mueve, agranda y pinta, y dice dónde quedó", async () => {
    const pdf = open(await note());
    const line = lineWith(pdf, "Queda igual");
    const { boxes } = pdf.drawPage(0, { [line.id]: { dx: 50, dy: 20 } }, 300);
    expect(boxes[line.id]?.x).toBeCloseTo(line.x + 50, -1);
    const saved = pdf.save({ [line.id]: { dx: 50, dy: 20, fontSize: 28, color: "#2563eb" } });
    pdf.close();
    const again = open(saved);
    const after = lineWith(again, "Queda igual");
    again.close();
    expect(after).toMatchObject({ color: "#2563eb" });
    expect(after.fontSize).toBeCloseTo(28, 0);
    expect(after.x).toBeCloseTo(line.x + 50, 0);
  });

  it("avisa cuando hizo falta otra letra", async () => {
    const pdf = open(await note());
    const { id } = lineWith(pdf, "sobra");
    const same = pdf.drawPage(0, { [id]: { text: "Este no sobra" } }, 300);
    const other = pdf.drawPage(0, { [id]: { text: "Este Ω sobra" } }, 300);
    pdf.close();
    expect(same.substituted).toEqual([]);
    expect(other.substituted).toEqual([id]);
  });

  it("los casilleros del PDF siguen estando", async () => {
    const source = await PDFDocument.load(await note());
    const field = source.getForm().createTextField("nombre");
    field.setText("Ana");
    field.addToPage(source.getPage(0), { x: 60, y: 500, width: 200, height: 22 });
    const pdf = open(await source.save());
    const saved = pdf.save({ [lineWith(pdf, "sobra").id]: { text: "" } });
    pdf.close();
    const form = (await PDFDocument.load(saved)).getForm();
    expect(form.getTextField("nombre").getText()).toBe("Ana");
  });

  it("no ve daño en una página común", async () => {
    const pdf = open(await note());
    expect(pdf.damages(0)).toBe(false);
    pdf.close();
  });
});

describe("changedPieces", () => {
  const pieces = [
    { text: "Firmado en", gap: "" },
    { text: "Rosario", gap: " " },
    { text: "hoy", gap: " " },
  ];
  it("toca solo la parte que cambió", () => {
    expect(changedPieces(pieces, "Firmado en Rosario hoy")).toBeNull();
    expect(changedPieces(pieces, "Firmado en Córdoba hoy")).toEqual({
      from: 1,
      to: 2,
      text: "Córdoba",
    });
  });
  it("lo agregado al final va con la última parte", () => {
    expect(changedPieces(pieces, "Firmado en Rosario hoy mismo")).toEqual({
      from: 2,
      to: 3,
      text: "hoy mismo",
    });
  });
});

describe("textNotes", () => {
  const page = { width: 100, height: 100, lines: [], locked: 0, damaged: false };
  it("dice en qué páginas no se puede", () => {
    const pages = new Map([
      [2, { ...page, damaged: true }],
      [0, page],
      [4, page],
    ]);
    expect(textNotes(pages, new Map())).toEqual([
      "En la página 3 no se puede cambiar el texto sin alterar el resto.",
      "En las páginas 1 y 5 no hay texto que se pueda cambiar: puede ser un escaneo.",
    ]);
  });
});
