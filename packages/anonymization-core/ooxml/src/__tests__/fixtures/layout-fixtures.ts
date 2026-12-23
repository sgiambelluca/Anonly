/** Páginas inventadas para los escritores de `core/OOXML.md` §6.9. */

import type {
  EncodedPageImage,
  LayoutPage,
  LayoutRule,
  LayoutRun,
  PageLayout,
  Word,
} from "@anonly/shared";

import { parseXml, type XEl, walk } from "../../xml.js";
import { readZip } from "../../zip.js";

export const PNG: EncodedPageImage = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer,
  format: "png",
  widthPx: 10,
  heightPx: 10,
};

export interface RunOptions extends Partial<Omit<LayoutRun, "text" | "bbox">> {
  readonly width?: number;
}

/** Un texto con su esquina en x y su línea de base en y; cada letra mide medio cuerpo. */
export function textRun(text: string, x: number, baseline: number, o: RunOptions = {}): LayoutRun {
  const fontSize = o.fontSize ?? 10;
  const width = o.width ?? text.length * fontSize * 0.5;
  return {
    text,
    bbox: { x, y: baseline - fontSize * 0.8, width, height: fontSize },
    baseline,
    angle: o.angle ?? 0,
    fontSize,
    fontName: o.fontName ?? "ArialMT",
    fontFamily: o.fontFamily ?? "sans",
    bold: o.bold ?? false,
    italic: o.italic ?? false,
    color: o.color ?? "#000000",
  };
}

export function page(
  runs: ReadonlyArray<LayoutRun>,
  extra: Partial<PageLayout> = {},
  more: Partial<Omit<LayoutPage, "layout">> = {},
): LayoutPage {
  return {
    layout: {
      pageIndex: 0,
      width: 600,
      height: 800,
      runs,
      rules: [],
      fills: [],
      images: [],
      drawings: [],
      links: [],
      needsOcr: false,
      ...extra,
    },
    drawingImages: [],
    ...more,
  };
}

export function hLine(y: number, x1: number, x2: number): LayoutRule {
  return { x1, y1: y, x2, y2: y, width: 0.5, color: "#000000" };
}

export function vLine(x: number, y1: number, y2: number): LayoutRule {
  return { x1: x, y1, x2: x, y2, width: 0.5, color: "#000000" };
}

/** Una grilla con bordes en xs y ys. */
export function grid(xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): LayoutRule[] {
  const x0 = xs[0] ?? 0;
  const x1 = xs[xs.length - 1] ?? 0;
  const y0 = ys[0] ?? 0;
  const y1 = ys[ys.length - 1] ?? 0;
  return [...ys.map((y) => hLine(y, x0, x1)), ...xs.map((x) => vLine(x, y0, y1))];
}

/** Las celdas de una tabla, con un texto por celda. */
export function tableRuns(rows: ReadonlyArray<ReadonlyArray<string>>, top = 100): LayoutRun[] {
  return rows.flatMap((cells, r) =>
    cells.flatMap((text, c) => (text ? [textRun(text, 55 + c * 150, top + 14 + r * 20)] : [])),
  );
}

export function tablePage(rows: ReadonlyArray<ReadonlyArray<string>>, top = 100): LayoutPage {
  const columns = rows[0]?.length ?? 1;
  const xs = Array.from({ length: columns + 1 }, (_, i) => 50 + i * 150);
  const ys = Array.from({ length: rows.length + 1 }, (_, i) => top + i * 20);
  return page(tableRuns(rows, top), { rules: grid(xs, ys) });
}

export function ocrWord(text: string, x: number, y: number, height = 10): Word {
  return {
    text,
    bbox: { x, y, width: text.length * 5, height },
    pageIndex: 0,
    confidence: 0.9,
    source: "ocr",
  };
}

export async function parts(bytes: ArrayBuffer): Promise<ReadonlyMap<string, string>> {
  const entries = await readZip(bytes);
  return new Map(entries.map((e) => [e.name, new TextDecoder().decode(e.data)]));
}

export async function part(bytes: ArrayBuffer, name: string): Promise<string> {
  const found = (await parts(bytes)).get(name);
  if (found === undefined) throw new Error(`falta la parte ${name}`);
  return found;
}

export function elements(xml: string, name: string): XEl[] {
  const out: XEl[] = [];
  walk(parseXml(new TextEncoder().encode(xml)), (node) => {
    if (node.name === name) out.push(node);
  });
  return out;
}

export function textOf(node: XEl): string {
  return node.kids.map((k) => (typeof k === "string" ? k : textOf(k))).join("");
}

/** El texto de todos los w:t de una parte. */
export function wordText(xml: string): string {
  return elements(xml, "w:p")
    .map((p) => {
      const out: string[] = [];
      walk(p, (node) => {
        // El párrafo de un cuadro de texto se cuenta aparte.
        if (node.name === "w:txbxContent") return false;
        if (node.name === "w:t") out.push(textOf(node));
        if (node.name === "w:tab") out.push("\t");
        return true;
      });
      return out.join("");
    })
    .filter((t) => t.length > 0)
    .join("\n");
}
