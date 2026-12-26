/** Cambiar el texto de un PDF con PDFium de verdad (ADR-285). */

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";

import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import { degrees, PDFDocument, PDFRawStream, rgb, StandardFonts, TextRenderingMode } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

import { textNotes } from "../components/convert/textNotes.js";
import { fontChoice, isReplacementFont } from "../pdf-text/fontChoice.js";
import { flow, paragraphs } from "../pdf-text/paragraph.js";
import { PdfiumText } from "../pdf-text/pdfiumText.js";
import { changedPieces } from "../pdf-text/textChange.js";
import type { TextBlock } from "../pdf-text/types.js";

const require = createRequire(import.meta.url);
let pdfium: WrappedPdfiumModule;
const fonts = new Map<string, Uint8Array>();

beforeAll(async () => {
  const wasm = await readFile(require.resolve("@embedpdf/pdfium/pdfium.wasm"));
  pdfium = await init({ wasmBinary: Uint8Array.from(wasm).buffer });
  pdfium.PDFiumExt_Init();
  const folder = require.resolve("pdfjs-dist/package.json").replace("package.json", "");
  const file = "LiberationSans-Regular.ttf";
  fonts.set(file, new Uint8Array(await readFile(`${folder}standard_fonts/${file}`)));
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
const PARAGRAPH = [
  "Por la presente se deja constancia de que se entregaron doce cajas en el",
  "depósito central de la empresa, en presencia de las dos personas que firman al",
  "pie, y que ninguna de ellas tenía daños a la vista.",
];
async function article(): Promise<Uint8Array> {
  const source = await PDFDocument.create();
  const font = await source.embedFont(StandardFonts.Helvetica);
  const sheet = source.addPage([595, 842]);
  PARAGRAPH.forEach((line, i) => sheet.drawText(line, { x: 60, y: 700 - i * 16, size: 12, font }));
  sheet.drawText("Lo que sigue es otro párrafo.", { x: 60, y: 640, size: 12, font });
  sheet.drawText("Página 1", { x: 60, y: 40, size: 9, font });
  return source.save();
}
const open = (bytes: Uint8Array) => new PdfiumText(pdfium, bytes, fonts);
const texts = (bytes: Uint8Array): readonly string[] => {
  const pdf = open(bytes);
  try {
    return pdf.readPage(0).blocks.map(({ text }) => text);
  } finally {
    pdf.close();
  }
};
function lineWith(pdf: PdfiumText, text: string): TextBlock {
  const line = pdf.readPage(0).blocks.find((one) => one.text.includes(text));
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
    expect(pdf.readPage(0).blocks).toHaveLength(3);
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

  it("un párrafo se reacomoda y empuja lo de abajo, pero no el pie", async () => {
    const pdf = open(await article());
    const [first, second, foot] = pdf.readPage(0).blocks;
    if (first === undefined || second === undefined || foot === undefined)
      throw new Error("faltan");
    // Tres renglones que se leen como un solo texto.
    expect(first.text).toBe(PARAGRAPH.join(" "));
    const text = first.text.replace("doce cajas", `doce cajas ${"de madera y cartón ".repeat(5)}`);
    const { boxes, crowded } = pdf.drawPage(0, { [first.id]: { text } }, 300);
    const saved = pdf.save({ [first.id]: { text } });
    pdf.close();
    expect(crowded).toEqual([]);
    const grew = (boxes[first.id]?.height ?? 0) - first.height;
    expect(grew).toBeGreaterThan(first.leading * 0.7);
    expect(boxes[second.id]?.y).toBeGreaterThan(second.y + first.leading * 0.9);
    expect(boxes[foot.id]).toBeUndefined();
    const again = open(saved);
    const after = again.readPage(0).blocks;
    again.close();
    expect(after[0]?.text).toBe(text.replace(/\s+/g, " "));
    expect(after[0]?.width).toBeLessThanOrEqual(first.width + 2);
  });

  it("si vuelve a entrar, los renglones de abajo no se tocan", async () => {
    const pdf = open(await article());
    const [first] = pdf.readPage(0).blocks;
    if (first === undefined) throw new Error("falta");
    const { boxes } = pdf.drawPage(
      0,
      { [first.id]: { text: first.text.replace("doce", "once") } },
      300,
    );
    pdf.close();
    expect(Object.keys(boxes)).toEqual([first.id]);
    expect(boxes[first.id]?.height).toBeCloseTo(first.height, -1);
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

  it("un PDF con contraseña se corrige y la conserva", async () => {
    const bytes = await note();
    const memory = pdfium.pdfium as unknown as { readonly HEAPU8: Uint8Array };
    const plain = pdfium.pdfium.wasmExports.malloc(bytes.length);
    memory.HEAPU8.set(bytes, plain);
    const doc = pdfium.FPDF_LoadMemDocument(plain, bytes.length, "");
    expect(pdfium.EPDF_SetEncryption(doc, "clave", "dueño", -1)).toBe(true);
    const writer = pdfium.PDFiumExt_OpenFileWriter();
    pdfium.PDFiumExt_SaveAsCopy(doc, writer);
    const size = pdfium.PDFiumExt_GetFileWriterSize(writer);
    const at = pdfium.pdfium.wasmExports.malloc(size);
    pdfium.PDFiumExt_GetFileWriterData(writer, at, size);
    const locked = Uint8Array.from(memory.HEAPU8.subarray(at, at + size));
    pdfium.PDFiumExt_CloseFileWriter(writer);
    pdfium.FPDF_CloseDocument(doc);

    expect(() => open(locked)).toThrow();
    const pdf = new PdfiumText(pdfium, locked, fonts, "clave");
    const saved = pdf.save({ [lineWith(pdf, "doce").id]: { text: "Se entregaron quince cajas" } });
    pdf.close();
    expect(() => open(saved)).toThrow();
    const again = new PdfiumText(pdfium, saved, fonts, "clave");
    expect(again.readPage(0).blocks[0]?.text).toBe("Se entregaron quince cajas");
    again.close();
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

describe("paragraphs", () => {
  const row = {
    left: 0,
    right: 300,
    base: 0,
    fontSize: 10,
    text: "Un renglón cualquiera",
    firstWord: 12,
    bold: false,
    angle: 0,
  };
  it("junta los renglones llenos, y corta en uno corto, una viñeta o un título", () => {
    const rows = [
      { ...row, bold: true, right: 120 },
      { ...row, base: 14 },
      { ...row, base: 28, right: 290 },
      { ...row, base: 42, right: 150 },
      { ...row, base: 56 },
      { ...row, base: 70, text: "2) Otro punto" },
    ];
    expect(paragraphs(rows)).toEqual([[0], [1, 2, 3], [4], [5]]);
  });
  it("dos frases enteras y separadas son dos textos; con el renglón pegado, uno", () => {
    const phrase = { ...row, text: "Se entregaron las cajas." };
    expect(paragraphs([phrase, { ...phrase, base: 20 }])).toEqual([[0], [1]]);
    expect(paragraphs([phrase, { ...phrase, base: 13 }])).toEqual([[0, 1]]);
  });
  it("las filas de una tabla no son un párrafo", () => {
    const cell = { ...row, right: 40, firstWord: 40 };
    expect(paragraphs([cell, { ...cell, base: 14 }])).toEqual([[0], [1]]);
  });
});

describe("flow", () => {
  const word = { width: 30, spaces: 1, newRow: false };
  it("llena cada renglón y para donde todo vuelve a caer igual", () => {
    const words = Array.from({ length: 9 }, () => word);
    expect(flow(words, 0, () => 100, 5, new Map([[6, 1]]))).toEqual({
      rows: [
        [0, 3],
        [3, 6],
      ],
      rejoins: 1,
    });
  });
  it("respeta un renglón nuevo, y una palabra larga va sola", () => {
    const words = [word, { ...word, newRow: true }, { ...word, width: 500 }];
    expect(flow(words, 0, () => 100, 5, new Map()).rows).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });
});

describe("fontChoice", () => {
  const plain = { family: "sans", bold: false, italic: false } as const;
  it("usa la que mide igual", () => {
    expect(fontChoice({ ...plain, name: "ABCDEF+Calibri-Bold", bold: true })).toEqual({
      standard: null,
      file: "Carlito-Bold.ttf",
    });
    expect(fontChoice({ ...plain, name: "Cambria", family: "serif" }).file).toBe(
      "Caladea-Regular.ttf",
    );
    expect(fontChoice({ ...plain, name: "ArialMT" }).standard).toBe("Helvetica");
    expect(isReplacementFont("/instdir/fonts/Carlito-Bold.ttf")).toBe(true);
    expect(isReplacementFont("/instdir/fonts/opens___.ttf")).toBe(false);
  });
});

describe("textNotes", () => {
  const block = { id: "0:0" } as TextBlock;
  const page = { width: 100, height: 100, blocks: [], locked: 0, damaged: false };
  it("dice en qué páginas no se puede", () => {
    const pages = new Map([
      [2, { ...page, damaged: true }],
      [0, { ...page, blocks: [block] }],
    ]);
    expect(textNotes(pages, new Map(), 3)).toEqual([
      "En la página 3 no se puede corregir el texto sin alterar el resto.",
    ]);
  });
  it("no habla de un escaneo sin haber visto todas las páginas", () => {
    const pages = new Map([[0, page]]);
    expect(textNotes(pages, new Map(), 4)).toEqual([
      "Hasta acá no encontramos texto que se pueda corregir.",
    ]);
    expect(textNotes(pages, new Map(), 1)).toEqual([
      "No encontramos texto que se pueda corregir: puede ser un escaneo.",
    ]);
  });
});

describe("texto dibujado más de una vez", () => {
  type Draw = (
    text: string,
    x: number,
    y: number,
    more?: { readonly renderMode?: TextRenderingMode; readonly color?: ReturnType<typeof rgb> },
  ) => void;
  async function made(draw: (one: Draw) => void): Promise<Uint8Array> {
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    const sheet = source.addPage([595, 842]);
    draw((text, x, y, more) => {
      sheet.drawText(text, { x, y, size: 12, font, ...more });
    });
    return source.save();
  }
  const LINE = "Entregado a la clienta de siempre";
  const WORDS = LINE.split(" ");
  const cases: Readonly<Record<string, (draw: Draw) => void>> = {
    "negrita falsa": (draw) => {
      draw(LINE, 60, 700);
      draw(LINE, 60.3, 700);
    },
    "sombra de otro color": (draw) => {
      draw(LINE, 61, 699, { color: rgb(0.7, 0.7, 0.7) });
      draw(LINE, 60, 700);
    },
    "copia en blanco": (draw) => {
      draw(LINE, 60, 700);
      draw(LINE, 60, 700, { color: rgb(1, 1, 1) });
    },
    "copia invisible": (draw) => {
      draw(LINE, 60, 700);
      draw(LINE, 60, 700, { renderMode: TextRenderingMode.Invisible });
    },
    "copia lejos en el archivo": (draw) => {
      draw(LINE, 60, 700);
      for (let i = 0; i < 9; i += 1) draw(`Otro dato ${i}`, 60, 600 - i * 40);
      draw(LINE, 60.3, 700);
    },
    "palabra por palabra": (draw) => {
      for (const shift of [0, 0.3]) {
        let x = 60 + shift;
        for (const word of WORDS) {
          draw(word, x, 700);
          x += word.length * 6.2 + 4;
        }
      }
    },
  };
  it.each(Object.entries(cases))("%s: no queda al borrarlo ni al cambiarlo", async (_, draw) => {
    const bytes = await made(draw);
    const pdf = open(bytes);
    const lines = pdf.readPage(0).blocks.filter(({ text }) => text.includes("clienta"));
    expect(lines).toHaveLength(1);
    const { id = "", text = "" } = lines[0] ?? {};
    for (const next of ["", text.replace("clienta", "vecina")]) {
      const saved = pdf.save({ [id]: { text: next } });
      expect(texts(saved).filter((one) => one.includes("clienta"))).toEqual([]);
      const written = await everything(saved);
      expect(written).not.toContain("clienta");
      expect(written.toLowerCase()).not.toContain(Buffer.from("clienta").toString("hex"));
      expect(texts(saved).filter((one) => one.includes("vecina"))).toHaveLength(
        next === "" ? 0 : 1,
      );
    }
    pdf.close();
  });

  it("al moverlo, la copia va con él", async () => {
    const pdf = open(await made(cases["negrita falsa"] as (draw: Draw) => void));
    const { id } = lineWith(pdf, "clienta");
    const saved = pdf.save({ [id]: { dy: 100 } });
    pdf.close();
    const moved = open(saved);
    expect(moved.readPage(0).blocks).toHaveLength(1);
    const { id: again } = lineWith(moved, "clienta");
    const empty = moved.drawPage(0, { [again]: { text: "" } }, 300);
    expect(empty.rgba.every((value) => value === 255)).toBe(true);
    moved.close();
  });

  it.each(["Allende y Guillermo, calle 11", "Total..........500"])(
    "letra por letra, las que se repiten no son copias: %s",
    async (line) => {
      const source = await PDFDocument.create();
      const font = await source.embedFont(StandardFonts.Helvetica);
      const sheet = source.addPage([595, 842]);
      let x = 60;
      for (const char of line) {
        if (char !== " ") sheet.drawText(char, { x, y: 700, size: 12, font });
        x += font.widthOfTextAtSize(char, 12);
      }
      const pdf = open(await source.save());
      const [block] = pdf.readPage(0).blocks;
      expect(block?.text).toBe(line);
      const saved = pdf.save({ [block?.id ?? ""]: { text: `${line} y más` } });
      pdf.close();
      expect(texts(saved)).toEqual([`${line} y más`]);
    },
  );

  it("letra por letra y con sombra, se va todo", async () => {
    const bytes = await made((draw) => {
      for (const shift of [1, 0])
        Array.from("Guillermo").forEach((char, i) => {
          draw(char, 60 + i * 7 + shift, 700 - shift);
        });
    });
    const pdf = open(bytes);
    const { blocks } = pdf.readPage(0);
    expect(blocks.map(({ text }) => text.replaceAll(" ", ""))).toEqual(["Guillermo"]);
    const empty = pdf.drawPage(0, { [blocks[0]?.id ?? ""]: { text: "" } }, 300);
    expect(empty.rgba.every((value) => value === 255)).toBe(true);
    pdf.close();
  });

  it("en una hoja girada no ofrece lo que se ve de costado", async () => {
    const source = await PDFDocument.create();
    const font = await source.embedFont(StandardFonts.Helvetica);
    const sheet = source.addPage([595, 842]);
    sheet.setRotation(degrees(90));
    sheet.drawText("De costado", { x: 60, y: 700, size: 12, font });
    sheet.drawText("Derecho", { x: 300, y: 300, size: 12, font, rotate: degrees(90) });
    const pdf = open(await source.save());
    const { blocks, locked } = pdf.readPage(0);
    pdf.close();
    expect(blocks.map(({ text }) => text)).toEqual(["Derecho"]);
    expect(locked).toBeGreaterThan(0);
  });

  it("dos textos iguales en lugares distintos son dos", async () => {
    const bytes = await made((draw) => {
      draw(LINE, 60, 700);
      draw(LINE, 60, 660);
      draw(LINE, 320, 700);
    });
    const pdf = open(bytes);
    const { blocks } = pdf.readPage(0);
    expect(blocks).toHaveLength(3);
    expect(texts(pdf.save({ [blocks[0]?.id ?? ""]: { text: "" } }))).toHaveLength(2);
    pdf.close();
  });
});

describe("varios cambios en la página", () => {
  it("el orden en que se hicieron no cambia el resultado", async () => {
    const pdf = open(await article());
    const above = lineWith(pdf, "Por la presente");
    const below = lineWith(pdf, "Lo que sigue");
    const longer = above.text.replace(
      "doce cajas",
      `doce cajas ${"de madera y cartón ".repeat(6)}`,
    );
    const one = { [above.id]: { text: longer } };
    const other = { [below.id]: { text: `${below.text} ${"Se deja copia de todo. ".repeat(6)}` } };
    const results = [
      { ...one, ...other },
      { ...other, ...one },
    ].map((edits) => pdf.save(edits));
    pdf.close();
    const [first, second] = results.map((saved) => {
      const again = open(saved);
      const { blocks } = again.readPage(0);
      again.close();
      return blocks.map(({ text, y, height }) => ({ text, y, height }));
    });
    expect(first).toEqual(second);
    const [top, next] = first ?? [];
    expect((top?.y ?? 0) + (top?.height ?? 0)).toBeLessThan(next?.y ?? 0);
  });

  it("deja los renglones en blanco que se escriben", async () => {
    const pdf = open(await note());
    const { id, y } = lineWith(pdf, "Queda igual");
    const bottom = (text: string) => {
      const box = pdf.drawPage(0, { [id]: { text } }, 300).boxes[id];
      return (box?.y ?? 0) + (box?.height ?? 0) - y;
    };
    const step = bottom("Uno\nDos") - bottom("Uno");
    expect(step).toBeGreaterThan(5);
    expect(bottom("Uno\n\nDos") - bottom("Uno")).toBeCloseTo(step * 2, 0);
    pdf.close();
  });

  it("avisa de un signo que ninguna letra tiene", async () => {
    const pdf = open(await note());
    const { id } = lineWith(pdf, "Queda igual");
    expect(pdf.drawPage(0, { [id]: { text: "Queda 😀" } }, 300).missing).toEqual(["😀"]);
    // Un emoji ocupa dos lugares: lo que sigue no se corta.
    const [, , line] = texts(pdf.save({ [id]: { text: "Queda 😀 todo igual" } }));
    expect(line).toMatch(/todo igual$/);
    expect(pdf.drawPage(0, { [id]: { text: "Queda ñandú" } }, 300).missing).toEqual([]);
    pdf.close();
  });
});
