/**
 * XML mínimo, sin `DOMParser` (que en un Worker no existe): un parser a un
 * árbol compacto y su serializador (`core/OOXML.md` §2). Descarta comentarios,
 * instrucciones de proceso y el DOCTYPE; los CDATA pasan a texto. Los prefijos
 * de los espacios de nombres que Office usa se llevan a su forma canónica
 * (`w:`, `wp:`, `a:`…) cuando el documento declara otro prefijo en la raíz.
 */

import { OoxmlError } from "./errors.js";

export interface XEl {
  name: string;
  /** Pares planos `[nombre, valor, nombre, valor…]`, en el orden de origen. */
  attrs: string[];
  kids: XNode[];
}
export type XNode = XEl | string;

export function el(name: string, attrs: string[] = [], kids: XNode[] = []): XEl {
  return { name, attrs, kids };
}

const CANONICAL_PREFIX: Readonly<Record<string, string>> = {
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://schemas.openxmlformats.org/drawingml/2006/picture": "pic",
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "wp",
  "http://schemas.openxmlformats.org/officeDocument/2006/math": "m",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "http://schemas.openxmlformats.org/drawingml/2006/chart": "c",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingShape": "wps",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup": "wpg",
  "http://schemas.microsoft.com/office/word/2010/wordml": "w14",
  "http://schemas.microsoft.com/office/word/2012/wordml": "w15",
  "urn:schemas-microsoft-com:vml": "v",
  "urn:schemas-microsoft-com:office:office": "o",
  "urn:schemas-microsoft-com:office:word": "w10",
};

function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, (whole, body: string) => {
    switch (body) {
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        const code = body.startsWith("#x")
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
        return String.fromCodePoint(code);
      }
    }
  });
}

export function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function decodeBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  const text = new TextDecoder("utf-8").decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const NAME_CHAR = /[^\s/>=]/;

/** Parsea un documento XML. `OoxmlError("xml")` si no está bien formado. */
export function parseXml(bytes: Uint8Array): XEl {
  const text = decodeBytes(bytes);
  const fail = (): never => {
    throw new OoxmlError("xml", "el XML no está bien formado");
  };
  const stack: XEl[] = [];
  let root: XEl | undefined;
  let i = 0;
  const n = text.length;
  const append = (node: XNode): void => {
    const top = stack[stack.length - 1];
    if (top === undefined) {
      if (typeof node === "string") {
        if (node.trim().length > 0) fail();
        return;
      }
      if (root !== undefined) fail();
      root = node;
      return;
    }
    const last = top.kids[top.kids.length - 1];
    if (typeof node === "string" && typeof last === "string")
      top.kids[top.kids.length - 1] = last + node;
    else top.kids.push(node);
  };
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      append(decodeEntities(text.slice(i)));
      break;
    }
    if (lt > i) append(decodeEntities(text.slice(i, lt)));
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end < 0) fail();
      i = end + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end < 0) fail();
      append(text.slice(lt + 9, end));
      i = end + 3;
    } else if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      if (end < 0) fail();
      i = end + 2;
    } else if (text.startsWith("<!", lt)) {
      // DOCTYPE: se descarta, con su subconjunto interno si lo hay.
      let depth = 0;
      let j = lt + 2;
      for (; j < n; j += 1) {
        const ch = text[j];
        if (ch === "[") depth += 1;
        else if (ch === "]") depth -= 1;
        else if (ch === ">" && depth <= 0) break;
      }
      if (j >= n) fail();
      i = j + 1;
    } else if (text[lt + 1] === "/") {
      const end = text.indexOf(">", lt + 2);
      if (end < 0) fail();
      const name = text.slice(lt + 2, end).trim();
      const top = stack.pop();
      if (top === undefined || top.name !== name) fail();
      i = end + 1;
    } else {
      let j = lt + 1;
      while (j < n && NAME_CHAR.test(text[j] ?? "")) j += 1;
      const name = text.slice(lt + 1, j);
      if (name.length === 0) fail();
      const attrs: string[] = [];
      let selfClosing = false;
      for (;;) {
        while (j < n && /\s/.test(text[j] ?? "")) j += 1;
        if (j >= n) fail();
        const ch = text[j];
        if (ch === ">") {
          j += 1;
          break;
        }
        if (ch === "/") {
          if (text[j + 1] !== ">") fail();
          selfClosing = true;
          j += 2;
          break;
        }
        const nameStart = j;
        while (j < n && NAME_CHAR.test(text[j] ?? "")) j += 1;
        const attrName = text.slice(nameStart, j);
        while (j < n && /\s/.test(text[j] ?? "")) j += 1;
        if (attrName.length === 0 || text[j] !== "=") fail();
        j += 1;
        while (j < n && /\s/.test(text[j] ?? "")) j += 1;
        const quote = text[j];
        if (quote !== '"' && quote !== "'") fail();
        const close = text.indexOf(quote ?? '"', j + 1);
        if (close < 0) fail();
        attrs.push(attrName, decodeEntities(text.slice(j + 1, close)));
        j = close + 1;
      }
      const node: XEl = { name, attrs, kids: [] };
      append(node);
      if (!selfClosing) stack.push(node);
      i = j;
    }
  }
  if (stack.length > 0 || root === undefined) fail();
  const parsed = root as XEl;
  canonicalize(parsed);
  return parsed;
}

function canonicalize(root: XEl): void {
  const renames = new Map<string, string>();
  for (let i = 0; i + 1 < root.attrs.length; i += 2) {
    const key = root.attrs[i] ?? "";
    if (!key.startsWith("xmlns:")) continue;
    const canonical = CANONICAL_PREFIX[root.attrs[i + 1] ?? ""];
    const prefix = key.slice(6);
    if (canonical !== undefined && canonical !== prefix) renames.set(prefix, canonical);
  }
  if (renames.size === 0) return;
  const rename = (name: string): string => {
    const colon = name.indexOf(":");
    if (colon < 0) return name;
    const to = renames.get(name.slice(0, colon));
    return to === undefined ? name : `${to}:${name.slice(colon + 1)}`;
  };
  const visit = (node: XEl): void => {
    node.name = rename(node.name);
    for (let i = 0; i < node.attrs.length; i += 2) {
      const key = node.attrs[i] ?? "";
      node.attrs[i] =
        key.startsWith("xmlns:") && renames.has(key.slice(6))
          ? `xmlns:${renames.get(key.slice(6)) ?? ""}`
          : rename(key);
    }
    for (const kid of node.kids) if (typeof kid !== "string") visit(kid);
  };
  visit(root);
}

export function serializeXml(root: XEl): Uint8Array {
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'];
  const write = (node: XEl): void => {
    out.push("<", node.name);
    for (let i = 0; i + 1 < node.attrs.length; i += 2) {
      out.push(" ", node.attrs[i] ?? "", '="', escapeAttr(node.attrs[i + 1] ?? ""), '"');
    }
    if (node.kids.length === 0) {
      out.push("/>");
      return;
    }
    out.push(">");
    for (const kid of node.kids) {
      if (typeof kid === "string") out.push(escapeText(kid));
      else write(kid);
    }
    out.push("</", node.name, ">");
  };
  write(root);
  return new TextEncoder().encode(out.join(""));
}

// ─── Helpers de lectura y edición ───

export function getAttr(node: XEl, name: string): string | undefined {
  for (let i = 0; i + 1 < node.attrs.length; i += 2)
    if (node.attrs[i] === name) return node.attrs[i + 1];
  return undefined;
}

export function setAttr(node: XEl, name: string, value: string): void {
  for (let i = 0; i + 1 < node.attrs.length; i += 2) {
    if (node.attrs[i] === name) {
      node.attrs[i + 1] = value;
      return;
    }
  }
  node.attrs.push(name, value);
}

export function removeAttr(node: XEl, name: string): void {
  for (let i = 0; i + 1 < node.attrs.length; i += 2) {
    if (node.attrs[i] === name) {
      node.attrs.splice(i, 2);
      return;
    }
  }
}

/** Quita los atributos cuyo nombre cumple el predicado. */
export function removeAttrsWhere(node: XEl, test: (name: string) => boolean): void {
  if (node.attrs.length === 0) return;
  const kept: string[] = [];
  for (let i = 0; i + 1 < node.attrs.length; i += 2) {
    const key = node.attrs[i] ?? "";
    if (!test(key)) kept.push(key, node.attrs[i + 1] ?? "");
  }
  if (kept.length !== node.attrs.length) node.attrs = kept;
}

export function children(node: XEl): XEl[] {
  return node.kids.filter((kid): kid is XEl => typeof kid !== "string");
}

export function child(node: XEl, name: string): XEl | undefined {
  for (const kid of node.kids) if (typeof kid !== "string" && kid.name === name) return kid;
  return undefined;
}

/** El texto directo (sin descender) de un elemento. */
export function directText(node: XEl): string {
  let out = "";
  for (const kid of node.kids) if (typeof kid === "string") out += kid;
  return out;
}

export function setText(node: XEl, text: string): void {
  node.kids = text.length === 0 ? [] : [text];
  if (/^\s|\s$/.test(text)) setAttr(node, "xml:space", "preserve");
}

/** Recorre en pre-orden. Si `visit` devuelve `false`, no desciende. */
export function walk(node: XEl, visit: (node: XEl) => boolean | void): void {
  if (visit(node) === false) return;
  for (const kid of node.kids) if (typeof kid !== "string") walk(kid, visit);
}

export function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon < 0 ? name : name.slice(colon + 1);
}
