/**
 * El texto del paquete limpio con el mapa de cada carácter a su lugar del XML
 * (`core/OOXML.md` §6.3). Recorre el cuerpo, los encabezados y pies, las notas,
 * los cuadros de texto, las formas y las ecuaciones (`m:t` partido en runs
 * incluido), con tabulaciones, saltos y símbolos.
 *
 * El lugar de un carácter es (parte, casilla, desplazamiento): la casilla es la
 * posición del nodo de texto, o del elemento especial (tabulación, salto…), en
 * el recorrido en pre-orden de su parte. `collectSlots` es ese mismo recorrido,
 * y el escritor lo usa para volver al nodo.
 */

import { isLiveInstruction } from "./clean-tree.js";
import {
  FLAG_BODY,
  FLAG_SKIP,
  FLAG_WORD,
  Grow16,
  Grow32,
  Grow8,
  normalizeChar,
} from "./normalize.js";
import { directText, getAttr, type XEl } from "./xml.js";

export type UnseenLabel =
  | "Cuadro de texto"
  | "Celda"
  | "Encabezado"
  | "Pie"
  | "Nota al pie"
  | "Nota al final"
  | "Texto que no se dibujó";

export interface TextSource {
  readonly names: ReadonlyArray<string>;
  xml(name: string): XEl;
}

export interface ParaInfo {
  readonly start: number;
  readonly end: number;
  readonly label: UnseenLabel;
  readonly body: boolean;
}

export interface TextModel {
  readonly length: number;
  readonly chars: Uint16Array;
  readonly part: Uint16Array;
  readonly slot: Uint32Array;
  readonly off: Uint32Array;
  readonly rawLen: Uint8Array;
  readonly flags: Uint8Array;
  readonly parts: ReadonlyArray<string>;
  readonly paras: ReadonlyArray<ParaInfo>;
  /** Los caracteres del texto que se lee, con tabulaciones, saltos y símbolos. */
  readonly rawLength: number;
}

/** Los nodos que ocupan una casilla. */
export function isTextSlot(name: string): boolean {
  return name === "w:t" || name === "m:t" || name === "a:t" || name === "c:v";
}
export function isSpecialSlot(name: string): boolean {
  return (
    name === "w:tab" ||
    name === "w:br" ||
    name === "w:cr" ||
    name === "w:noBreakHyphen" ||
    name === "w:softHyphen" ||
    name === "w:sym" ||
    name === "w:ptab"
  );
}
export function isSlot(name: string): boolean {
  return isTextSlot(name) || isSpecialSlot(name);
}

/** Las casillas de una parte, en pre-orden. */
export function collectSlots(root: XEl): XEl[] {
  const out: XEl[] = [];
  const visit = (node: XEl): void => {
    if (isSlot(node.name)) out.push(node);
    for (const kid of node.kids) if (typeof kid !== "string") visit(kid);
  };
  visit(root);
  return out;
}

const SKIPPED_DIRS = /(^|\/)(charts|diagrams|theme|drawings|media|embeddings)\//;
const SKIPPED_BASENAMES = new Set(["styles", "numbering", "settings", "fontTable", "webSettings"]);

export function candidateParts(names: ReadonlyArray<string>): string[] {
  return names.filter((name) => {
    if (!name.endsWith(".xml") || name === "[Content_Types].xml" || name.includes("_rels/"))
      return false;
    if (SKIPPED_DIRS.test(name)) return false;
    const base = name.slice(name.lastIndexOf("/") + 1, -4);
    return !SKIPPED_BASENAMES.has(base);
  });
}

const PART_ORDER: Readonly<Record<string, number>> = {
  "w:document": 0,
  "w:hdr": 1,
  "w:ftr": 2,
  "w:footnotes": 3,
  "w:endnotes": 4,
};

export function readTextModel(source: TextSource): TextModel {
  const chars = new Grow16();
  const partIdx = new Grow16();
  const slotIdx = new Grow32();
  const offs = new Grow32();
  const rawLens = new Grow8();
  const flags = new Grow8();
  const paras: ParaInfo[] = [];
  const parts: string[] = [];
  let rawLength = 0;

  const ordered = candidateParts(source.names)
    .map((name) => ({ name, root: source.xml(name) }))
    .filter((entry) => PART_ORDER[entry.root.name] !== undefined)
    .sort(
      (a, b) =>
        (PART_ORDER[a.root.name] ?? 9) - (PART_ORDER[b.root.name] ?? 9) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );

  for (const { name, root } of ordered) {
    const partNumber = parts.length;
    parts.push(name);
    const isMain = root.name === "w:document";
    const partLabel: UnseenLabel =
      root.name === "w:hdr"
        ? "Encabezado"
        : root.name === "w:ftr"
          ? "Pie"
          : root.name === "w:footnotes"
            ? "Nota al pie"
            : root.name === "w:endnotes"
              ? "Nota al final"
              : "Texto que no se dibujó";
    let slotCounter = 0;
    let pending = true;
    let textbox = 0;
    let cell = 0;
    const fields: { live: boolean; phase: "instr" | "result"; instr: string }[] = [];
    const paraStack: { start: number; label: UnseenLabel; body: boolean }[] = [];

    const label = (): UnseenLabel =>
      textbox > 0 ? "Cuadro de texto" : cell > 0 ? "Celda" : partLabel;

    const pushText = (text: string, slot: number, skip: boolean): void => {
      rawLength += text.length;
      for (let k = 0; k < text.length; ) {
        const cp = text.codePointAt(k) ?? 0;
        const raw = String.fromCodePoint(cp);
        const at = k;
        k += raw.length;
        const norm = normalizeChar(raw);
        if (norm === " ") {
          pending = true;
          continue;
        }
        for (let u = 0; u < norm.length; u += 1) {
          chars.push(norm.charCodeAt(u));
          partIdx.push(partNumber);
          slotIdx.push(slot);
          offs.push(at);
          rawLens.push(raw.length);
          flags.push(
            (pending ? FLAG_WORD : 0) |
              (skip ? FLAG_SKIP : 0) |
              (isMain && textbox === 0 ? FLAG_BODY : 0),
          );
          pending = false;
        }
      }
    };

    const visit = (node: XEl): void => {
      const nodeName = node.name;
      let slot = -1;
      if (isSlot(nodeName)) {
        slot = slotCounter;
        slotCounter += 1;
      }
      if (nodeName === "w:t" || nodeName === "m:t") {
        const top = fields[fields.length - 1];
        pushText(directText(node), slot, top !== undefined && top.live && top.phase === "result");
        return;
      }
      if (slot >= 0) {
        // Un elemento especial: separa palabras, salvo el guion no separable y el símbolo.
        rawLength += 1;
        if (nodeName === "w:noBreakHyphen") pushText("-", slot, false);
        else if (nodeName === "w:sym") {
          chars.push(0xe000);
          partIdx.push(partNumber);
          slotIdx.push(slot);
          offs.push(0);
          rawLens.push(0);
          flags.push((pending ? FLAG_WORD : 0) | (isMain && textbox === 0 ? FLAG_BODY : 0));
          pending = false;
        } else if (nodeName !== "w:softHyphen") pending = true;
        return;
      }
      if (nodeName === "w:fldChar") {
        const type = getAttr(node, "w:fldCharType");
        if (type === "begin") fields.push({ live: false, phase: "instr", instr: "" });
        else if (type === "separate") {
          const top = fields[fields.length - 1];
          if (top !== undefined) {
            top.phase = "result";
            top.live = isLiveInstruction(top.instr);
          }
        } else if (type === "end") fields.pop();
        return;
      }
      if (nodeName === "w:instrText") {
        const top = fields[fields.length - 1];
        if (top !== undefined && top.phase === "instr") top.instr += directText(node);
        return;
      }
      if (nodeName === "w:txbxContent") textbox += 1;
      else if (nodeName === "w:tc") cell += 1;
      const isPara = nodeName === "w:p";
      if (isPara) {
        // Un párrafo adentro de otro (un cuadro de texto): el de afuera se parte en dos tramos.
        const outer = paraStack[paraStack.length - 1];
        if (outer !== undefined && chars.length > outer.start) {
          paras.push({
            start: outer.start,
            end: chars.length,
            label: outer.label,
            body: outer.body,
          });
        }
        paraStack.push({ start: chars.length, label: label(), body: isMain && textbox === 0 });
      }
      for (const kid of node.kids) if (typeof kid !== "string") visit(kid);
      if (isPara) {
        const own = paraStack.pop();
        if (own !== undefined && chars.length > own.start) {
          paras.push({ start: own.start, end: chars.length, label: own.label, body: own.body });
        }
        const outer = paraStack[paraStack.length - 1];
        if (outer !== undefined) outer.start = chars.length;
        pending = true;
      }
      if (nodeName === "w:txbxContent") textbox -= 1;
      else if (nodeName === "w:tc") cell -= 1;
    };
    visit(root);
  }

  return {
    length: chars.length,
    chars: chars.done(),
    part: partIdx.done(),
    slot: slotIdx.done(),
    off: offs.done(),
    rawLen: rawLens.done(),
    flags: flags.done(),
    parts,
    paras,
    rawLength,
  };
}
