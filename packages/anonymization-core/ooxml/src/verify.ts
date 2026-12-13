/**
 * `verifyCleanDocx` (`core/OOXML.md` §6.8, ADR-243 §6): relee el Word limpio
 * con su propio paso por el XML, sin el modelo de texto del lector, y no lo
 * deja salir si aparece un valor original, una parte fuera de la lista o una
 * estructura prohibida. El resultado no lleva el valor ni dónde apareció.
 */

import { ValueIndex } from "./matcher.js";
import { detectMedia } from "./media.js";
import { isXmlPartName, parseRels, relKind, resolveTarget } from "./rels.js";
import { TEXT_ATTRIBUTES } from "./write.js";
import { getAttr, parseXml, type XEl } from "./xml.js";
import { readZip, type ZipEntry } from "./zip.js";

export type DocxVerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly check: "value" | "part" | "structure" };

const ALLOWED_KINDS = new Set([
  "officeDocument",
  "styles",
  "numbering",
  "theme",
  "fontTable",
  "settings",
  "footnotes",
  "endnotes",
  "header",
  "footer",
  "image",
  "chart",
  "diagramData",
  "diagramLayout",
  "diagramQuickStyle",
  "diagramColors",
  "diagramDrawing",
  "themeOverride",
  "chartUserShapes",
  "chartStyle",
  "chartColorStyle",
  "userShapes",
]);

/** Los nodos que no son texto: lo que guardan no es contenido del documento. */
const NOT_TEXT = new Set([
  "w:instrText",
  "w:delInstrText",
  "wp:posOffset",
  "wp:align",
  "cdr:x",
  "cdr:y",
  "c:f",
  "c:formatCode",
  "c:separator",
]);
const PARAGRAPH_TEXT = new Set(["w:t", "w:delText", "a:t", "m:t", "c:v"]);
const FORBIDDEN_ELEMENTS = new Set([
  "w:ins",
  "w:del",
  "w:moveFrom",
  "w:moveTo",
  "mc:Fallback",
  "w:commentReference",
  "w:commentRangeStart",
  "w:commentRangeEnd",
  "a:srcRect",
]);
const FORBIDDEN_PARTS =
  /(^|\/)(docProps|customXml|embeddings|activeX|glossary|fonts)\/|comments|people\.xml|webSettings|vbaProject/i;

function jpegHasMeta(bytes: Uint8Array): boolean {
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xda || marker === 0xd9) return false;
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) return true;
    at += 2 + (((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
  }
  return false;
}

function pngHasMeta(bytes: Uint8Array): boolean {
  const dropped = new Set(["iCCP", "eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length =
      (((bytes[at] ?? 0) << 24) |
        ((bytes[at + 1] ?? 0) << 16) |
        ((bytes[at + 2] ?? 0) << 8) |
        (bytes[at + 3] ?? 0)) >>>
      0;
    const type = String.fromCharCode(
      bytes[at + 4] ?? 0,
      bytes[at + 5] ?? 0,
      bytes[at + 6] ?? 0,
      bytes[at + 7] ?? 0,
    );
    if (dropped.has(type)) return true;
    at += 12 + length;
  }
  return false;
}

function checkParts(entries: ReadonlyArray<ZipEntry>): boolean {
  const names = new Set(entries.map((entry) => entry.name));
  const reachable = new Set<string>();
  for (const entry of entries) {
    if (!entry.name.endsWith(".rels")) continue;
    // `_rels/.rels` es de la raíz; `dir/_rels/x.xml.rels` es de `dir/x.xml`.
    const slash = entry.name.lastIndexOf("_rels/");
    const source =
      entry.name === "_rels/.rels"
        ? ""
        : `${entry.name.slice(0, slash)}${entry.name.slice(slash + 6, -5)}`;
    let rels;
    try {
      rels = parseRels(entry.data);
    } catch {
      return false;
    }
    for (const rel of rels) {
      if (rel.external || !ALLOWED_KINDS.has(relKind(rel.type))) return false;
      const target = resolveTarget(source, rel.target);
      if (!names.has(target)) return false;
      reachable.add(target);
    }
  }
  for (const name of names) {
    if (name === "[Content_Types].xml" || name.endsWith(".rels")) continue;
    if (FORBIDDEN_PARTS.test(name) || !reachable.has(name)) return false;
  }
  return true;
}

interface Scan {
  structureOk: boolean;
  found: boolean;
}

function scanPart(root: XEl, index: ValueIndex, scan: Scan): void {
  const bookmarkStarts = new Set<string>();
  const bookmarkEnds = new Set<string>();
  const paragraphs: string[][] = [];
  const visit = (node: XEl): void => {
    const name = node.name;
    for (let i = 0; i < node.attrs.length; i += 2) {
      const key = node.attrs[i] ?? "";
      if (key.startsWith("w:rsid") || key === "w14:paraId" || key === "w14:textId")
        scan.structureOk = false;
    }
    if (FORBIDDEN_ELEMENTS.has(name)) scan.structureOk = false;
    if (name === "w:hyperlink" && getAttr(node, "w:anchor") === undefined) scan.structureOk = false;
    if (name === "w:bookmarkStart") {
      const id = getAttr(node, "w:id") ?? "";
      if (!/^_bm\d+$/.test(getAttr(node, "w:name") ?? "") || bookmarkStarts.has(id))
        scan.structureOk = false;
      bookmarkStarts.add(id);
    } else if (name === "w:bookmarkEnd") bookmarkEnds.add(getAttr(node, "w:id") ?? "");
    for (const [element, attribute] of TEXT_ATTRIBUTES) {
      if (element !== name) continue;
      const value = getAttr(node, attribute);
      if (value !== undefined && index.find(value).length > 0) scan.found = true;
    }
    const isPara = name === "w:p" || name === "a:p";
    if (isPara) paragraphs.push([]);
    let own = "";
    for (const kid of node.kids) if (typeof kid === "string") own += kid;
    if (!NOT_TEXT.has(name) && own.trim().length > 0 && index.find(own).length > 0)
      scan.found = true;
    if (PARAGRAPH_TEXT.has(name)) paragraphs[paragraphs.length - 1]?.push(own);
    for (const kid of node.kids) if (typeof kid !== "string") visit(kid);
    if (isPara) {
      const text = paragraphs.pop()?.join("") ?? "";
      if (text.length > 0 && index.find(text).length > 0) scan.found = true;
    }
  };
  visit(root);
  if (
    bookmarkStarts.size !== bookmarkEnds.size ||
    [...bookmarkStarts].some((id) => !bookmarkEnds.has(id))
  ) {
    scan.structureOk = false;
  }
}

export async function verifyCleanDocx(
  docx: ArrayBuffer,
  originalValues: ReadonlyArray<string>,
): Promise<DocxVerifyResult> {
  let entries: ReadonlyArray<ZipEntry>;
  try {
    entries = await readZip(docx);
  } catch {
    return { ok: false, check: "structure" };
  }
  if (!checkParts(entries)) return { ok: false, check: "part" };
  const index = new ValueIndex(originalValues.map((original) => ({ original, replacement: "" })));
  const scan: Scan = { structureOk: true, found: false };
  for (const entry of entries) {
    if (entry.name.startsWith("word/media/")) {
      const kind = detectMedia(entry.data);
      if (
        (kind === "jpeg" && jpegHasMeta(entry.data)) ||
        (kind === "png" && pngHasMeta(entry.data))
      )
        scan.structureOk = false;
      continue;
    }
    if (!isXmlPartName(entry.name)) continue;
    try {
      scanPart(parseXml(entry.data), index, scan);
    } catch {
      return { ok: false, check: "structure" };
    }
  }
  if (!scan.structureOk) return { ok: false, check: "structure" };
  if (scan.found) return { ok: false, check: "value" };
  return { ok: true };
}
