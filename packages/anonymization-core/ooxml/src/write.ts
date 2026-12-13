/**
 * `writeCleanDocx` (`core/OOXML.md` §6.7, ADR-243 §5, pasos 3, 4 y 7, y §10.1):
 * aplica los cambios en su lugar, reemplaza cada valor en todo el XML que queda,
 * pone las imágenes tapadas y la hoja de referencia, y escribe el ZIP.
 */

import type { MarkerLegendRow } from "@anonly/shared";

import { OoxmlError } from "./errors.js";
import { ValueIndex, type ValueMatch } from "./matcher.js";
import { stripRasterMeta } from "./media.js";
import { DocxPackage } from "./package.js";
import type { DocxReplacementPlan, TextEdit } from "./plan.js";
import { collectSlots, isTextSlot } from "./text-model.js";
import {
  directText,
  el,
  getAttr,
  serializeXml,
  setAttr,
  setText,
  type XEl,
  type XNode,
} from "./xml.js";
import { writeZip, type ZipEntry } from "./zip.js";

/** Los atributos que llevan texto: elemento, atributo. */
export const TEXT_ATTRIBUTES: ReadonlyArray<readonly [string, string]> = [
  ["v:textpath", "string"],
  ["w:alias", "w:val"],
  ["w:tag", "w:val"],
  ["w:lvlText", "w:val"],
  ["w:listItem", "w:displayText"],
  ["w:listItem", "w:val"],
];

const NOT_SCANNED = new Set(["styles", "settings", "theme1", "fontTable", "webSettings"]);

interface Op {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

function applyOps(text: string, ops: ReadonlyArray<Op>): string {
  const sorted = [...ops].sort((a, b) => a.from - b.from);
  let out = "";
  let cursor = 0;
  for (const op of sorted) {
    if (op.from < cursor) continue;
    out += text.slice(cursor, op.from) + op.insert;
    cursor = Math.max(cursor, Math.min(text.length, op.to));
  }
  return out + text.slice(cursor);
}

/** Los cambios de texto de una parte: el texto del reemplazo toma el formato del primer run del tramo. */
function applyEdits(root: XEl, edits: ReadonlyArray<TextEdit>): void {
  const slots = collectSlots(root);
  const ops = new Map<number, Op[]>();
  const add = (slot: number, op: Op): void => {
    const list = ops.get(slot) ?? [];
    list.push(op);
    ops.set(slot, list);
  };
  const blank = (node: XEl): void => {
    node.name = "w:t";
    node.attrs = [];
    node.kids = [];
  };
  for (const edit of edits) {
    const first = slots[edit.slotStart];
    if (first === undefined)
      throw new OoxmlError("structure", "el cambio apunta a una casilla que no existe");
    if (!isTextSlot(first.name)) {
      // Un guion no separable o un símbolo: el nodo pasa a llevar el texto.
      first.name = "w:t";
      first.attrs = [];
      first.kids = [];
      add(edit.slotStart, { from: 0, to: 0, insert: edit.text });
      if (edit.slotEnd === edit.slotStart) continue;
    } else if (edit.slotEnd === edit.slotStart) {
      add(edit.slotStart, { from: edit.offStart, to: edit.offEnd, insert: edit.text });
      continue;
    } else {
      add(edit.slotStart, { from: edit.offStart, to: Number.MAX_SAFE_INTEGER, insert: edit.text });
    }
    for (let s = edit.slotStart + 1; s < edit.slotEnd; s += 1) {
      const node = slots[s];
      if (node === undefined) continue;
      if (isTextSlot(node.name)) add(s, { from: 0, to: Number.MAX_SAFE_INTEGER, insert: "" });
      else blank(node);
    }
    const last = slots[edit.slotEnd];
    if (last !== undefined) {
      if (isTextSlot(last.name)) add(edit.slotEnd, { from: 0, to: edit.offEnd, insert: "" });
      else blank(last);
    }
  }
  for (const [slot, list] of ops) {
    const node = slots[slot];
    if (node === undefined) continue;
    setText(node, applyOps(directText(node), list));
  }
}

interface Unit {
  readonly nodes: {
    readonly node: XEl;
    readonly start: number;
    readonly end: number;
    readonly special: boolean;
  }[];
  text: string;
}

/** El reemplazo por valor en el texto de cada párrafo, cruzando runs, y en cada nodo suelto. */
function replaceByValue(root: XEl, index: ValueIndex): void {
  const finish = (unit: Unit): void => {
    if (unit.text.length === 0) return;
    const matches: ValueMatch[] = index.find(unit.text);
    if (matches.length === 0) return;
    for (const entry of unit.nodes) {
      const ops: Op[] = [];
      for (const match of matches) {
        if (match.end <= entry.start || match.start >= entry.end) continue;
        if (entry.special) {
          entry.node.name = "w:t";
          entry.node.attrs = [];
          entry.node.kids = [];
          continue;
        }
        const from = Math.max(match.start, entry.start) - entry.start;
        const to = Math.min(match.end, entry.end) - entry.start;
        ops.push({ from, to, insert: match.start >= entry.start ? match.replacement : "" });
      }
      if (ops.length > 0 && !entry.special)
        setText(entry.node, applyOps(directText(entry.node), ops));
    }
  };
  const stack: Unit[] = [];
  const visit = (node: XEl): void => {
    const name = node.name;
    const isPara = name === "w:p" || name === "a:p";
    if (isPara) stack.push({ nodes: [], text: "" });
    const top = stack[stack.length - 1];
    if (isTextSlot(name)) {
      const text = directText(node);
      if (top === undefined)
        finish({ nodes: [{ node, start: 0, end: text.length, special: false }], text });
      else {
        top.nodes.push({
          node,
          start: top.text.length,
          end: top.text.length + text.length,
          special: false,
        });
        top.text += text;
      }
      return;
    }
    if (
      top !== undefined &&
      (name === "w:tab" || name === "w:br" || name === "w:cr" || name === "w:ptab")
    ) {
      top.nodes.push({ node, start: top.text.length, end: top.text.length + 1, special: true });
      top.text += " ";
      return;
    }
    for (const attr of TEXT_ATTRIBUTES) {
      if (attr[0] !== name) continue;
      const value = getAttr(node, attr[1]);
      if (value === undefined) continue;
      const matches = index.find(value);
      if (matches.length === 0) continue;
      let out = "";
      let cursor = 0;
      for (const match of matches) {
        out += value.slice(cursor, match.start) + match.replacement;
        cursor = match.end;
      }
      setAttr(node, attr[1], out + value.slice(cursor));
    }
    for (const kid of node.kids) if (typeof kid !== "string") visit(kid);
    if (isPara) {
      const unit = stack.pop();
      if (unit !== undefined) finish(unit);
    }
  };
  visit(root);
}

function textRun(text: string, bold: boolean): XEl {
  const run = el("w:r", [], bold ? [el("w:rPr", [], [el("w:b")])] : []);
  const t = el("w:t", ["xml:space", "preserve"], [text]);
  run.kids.push(t);
  return run;
}

function legendBlock(rows: ReadonlyArray<MarkerLegendRow>): XEl[] {
  const border = (side: string): XEl =>
    el(`w:${side}`, ["w:val", "single", "w:sz", "4", "w:space", "0", "w:color", "000000"]);
  const cell = (text: string, bold: boolean): XEl =>
    el(
      "w:tc",
      [],
      [
        el("w:tcPr", [], [el("w:tcW", ["w:w", "3000", "w:type", "dxa"])]),
        el("w:p", [], [textRun(text, bold)]),
      ],
    );
  const row = (cells: ReadonlyArray<string>, bold: boolean): XEl =>
    el(
      "w:tr",
      [],
      cells.map((text) => cell(text, bold)),
    );
  const table = el(
    "w:tbl",
    [],
    [
      el(
        "w:tblPr",
        [],
        [
          el("w:tblW", ["w:w", "0", "w:type", "auto"]),
          el(
            "w:tblBorders",
            [],
            ["top", "left", "bottom", "right", "insideH", "insideV"].map(border),
          ),
        ],
      ),
      el(
        "w:tblGrid",
        [],
        [
          el("w:gridCol", ["w:w", "3000"]),
          el("w:gridCol", ["w:w", "3000"]),
          el("w:gridCol", ["w:w", "3000"]),
        ],
      ),
      row(["Marcadores", "Tipo", "Cantidad"], true),
      ...rows.map((r) => row([r.prefixes, r.typeName, r.countLabel], false)),
    ],
  );
  return [
    el("w:p", [], [el("w:r", [], [el("w:br", ["w:type", "page"])])]),
    el("w:p", [], [textRun("Anonimizado con Anonly — Referencia de marcadores", true)]),
    table,
  ];
}

export async function writeCleanDocx(input: {
  readonly cleanPackage: ArrayBuffer;
  readonly plan: DocxReplacementPlan;
  readonly coveredImages: ReadonlyMap<
    string,
    { readonly bytes: Uint8Array; readonly mime: "image/png" | "image/jpeg" }
  >;
  readonly legendRows?: ReadonlyArray<MarkerLegendRow>;
}): Promise<ArrayBuffer> {
  const { plan, coveredImages } = input;
  if (plan.unlocated.length > 0)
    throw new OoxmlError("structure", "el plan tiene reemplazos sin ubicar");
  for (const cover of plan.imageCovers) {
    if (!coveredImages.has(cover.partName))
      throw new OoxmlError("structure", "falta una imagen tapada");
  }
  const pkg = await DocxPackage.open(input.cleanPackage);
  const byPart = new Map<string, TextEdit[]>();
  for (const edit of plan.textPlan.edits) {
    const list = byPart.get(edit.part) ?? [];
    list.push(edit);
    byPart.set(edit.part, list);
  }
  for (const [part, edits] of byPart) {
    if (!pkg.has(part))
      throw new OoxmlError("structure", "el cambio apunta a una parte que no existe");
    applyEdits(pkg.xml(part), edits);
  }
  const index = new ValueIndex(plan.textPlan.values);
  const scanned: string[] = [];
  for (const name of pkg.xmlParts()) {
    const base = name.slice(name.lastIndexOf("/") + 1, -4);
    if (NOT_SCANNED.has(base)) continue;
    scanned.push(name);
    if (index.size > 0) replaceByValue(pkg.xml(name), index);
  }
  const rows = input.legendRows ?? [];
  if (rows.length > 0) {
    const main = pkg.names.find(
      (name) => pkg.xmlParts().includes(name) && pkg.xml(name).name === "w:document",
    );
    const body =
      main === undefined
        ? undefined
        : pkg.xml(main).kids.find((k): k is XEl => typeof k !== "string" && k.name === "w:body");
    if (main === undefined || body === undefined)
      throw new OoxmlError("structure", "falta el cuerpo del documento");
    let at = body.kids.length;
    for (let i = body.kids.length - 1; i >= 0; i -= 1) {
      const kid = body.kids[i];
      if (typeof kid !== "string" && kid?.name === "w:sectPr") {
        at = i;
        break;
      }
    }
    const block: XNode[] = legendBlock(rows);
    body.kids.splice(at, 0, ...block);
    if (!scanned.includes(main)) scanned.push(main);
  }
  const entries: ZipEntry[] = [];
  const dirty = new Set([...scanned, ...byPart.keys()]);
  for (const name of pkg.names) {
    const cover = coveredImages.get(name);
    if (cover !== undefined) {
      const kind = cover.mime === "image/jpeg" ? "jpeg" : "png";
      entries.push({ name, data: stripRasterMeta(cover.bytes, kind) });
    } else if (dirty.has(name)) entries.push({ name, data: serializeXml(pkg.xml(name)) });
    else entries.push({ name, data: pkg.bytes(name) });
  }
  return writeZip(entries);
}
