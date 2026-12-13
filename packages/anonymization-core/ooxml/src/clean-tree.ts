/**
 * Las pasadas sobre el XML de una parte que arman el paquete limpio
 * (`core/OOXML.md` §6.2, ADR-243 §1): aceptar los cambios, borrar lo que
 * esconde datos, congelar los campos y sacar el texto oculto.
 */

import {
  child,
  children,
  el,
  getAttr,
  localName,
  removeAttr,
  removeAttrsWhere,
  setAttr,
  walk,
  type XEl,
  type XNode,
} from "./xml.js";

/**
 * Reemplaza hijos por lo que devuelve `fn`: `null` conserva el elemento (y
 * sigue adentro), un arreglo lo reemplaza (y sigue adentro de ese arreglo).
 */
export function transformKids(parent: XEl, fn: (kid: XEl) => XNode[] | null): void {
  const out: XNode[] = [];
  for (const kid of parent.kids) {
    if (typeof kid === "string") {
      out.push(kid);
      continue;
    }
    const replaced = fn(kid);
    if (replaced === null) {
      transformKids(kid, fn);
      out.push(kid);
    } else {
      const holder = el("", [], replaced);
      transformKids(holder, fn);
      for (const node of holder.kids) out.push(node);
    }
  }
  parent.kids = out;
}

function isOn(node: XEl | undefined): boolean {
  if (node === undefined) return false;
  const value = getAttr(node, "w:val");
  return value === undefined || !["0", "false", "off"].includes(value);
}

// ─── Cambios registrados ───

const DROP_CHANGE_NAMES = new Set([
  "w:del",
  "w:moveFrom",
  "w:moveFromRangeStart",
  "w:moveFromRangeEnd",
  "w:moveToRangeStart",
  "w:moveToRangeEnd",
  "w:tblGridChange",
  "w:numberingChange",
  "w:cellIns",
  "w:cellDel",
  "w:cellMerge",
]);

function markDeleted(paragraph: XEl): boolean {
  const props = child(paragraph, "w:pPr");
  const mark = props === undefined ? undefined : child(props, "w:rPr");
  return mark !== undefined && child(mark, "w:del") !== undefined;
}

function rowDeleted(row: XEl): boolean {
  const props = child(row, "w:trPr");
  return props !== undefined && child(props, "w:del") !== undefined;
}

function nextParagraph(kids: ReadonlyArray<XNode>, from: number): boolean {
  for (let i = from; i < kids.length; i += 1) {
    const kid = kids[i];
    if (typeof kid === "string") {
      if (kid.trim().length === 0) continue;
      return false;
    }
    return kid !== undefined && kid.name === "w:p";
  }
  return false;
}

/** Acepta los cambios: lo insertado entra; lo borrado, las filas borradas y los cambios de formato salen. */
export function acceptChanges(root: XEl): void {
  const accept = (parent: XEl): void => {
    const out: XNode[] = [];
    let carry: XNode[] | null = null;
    const kids = parent.kids;
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i];
      if (kid === undefined) continue;
      if (typeof kid === "string") {
        out.push(kid);
        continue;
      }
      const name = kid.name;
      if (name === "w:ins" || name === "w:moveTo") {
        accept(kid);
        for (const node of kid.kids) out.push(node);
        continue;
      }
      if (DROP_CHANGE_NAMES.has(name) || name.endsWith("PrChange")) continue;
      if (name === "w:tr" && rowDeleted(kid)) continue;
      if (name === "w:p") {
        const deleted = markDeleted(kid);
        accept(kid);
        if (carry !== null) {
          const at =
            kid.kids.length > 0 &&
            typeof kid.kids[0] !== "string" &&
            (kid.kids[0] as XEl).name === "w:pPr"
              ? 1
              : 0;
          kid.kids.splice(at, 0, ...carry);
          carry = null;
        }
        if (deleted && nextParagraph(kids, i + 1)) {
          carry = kid.kids.filter((node) => typeof node === "string" || node.name !== "w:pPr");
          continue;
        }
        out.push(kid);
        continue;
      }
      accept(kid);
      out.push(kid);
    }
    if (carry !== null) for (const node of carry) out.push(node);
    parent.kids = out;
  };
  accept(root);
}

// ─── Lo que esconde datos ───

const DROP_ELEMENTS = new Set([
  "w:commentRangeStart",
  "w:commentRangeEnd",
  "w:commentReference",
  "w:annotationRef",
  "w:proofErr",
  "w:permStart",
  "w:permEnd",
  "w:dataBinding",
  "w:placeholder",
  "o:OLEObject",
  "w:control",
  "w:altChunk",
  "w:subDoc",
  "w:rsids",
  "w:rsidRoot",
  "w:rsid",
  "w:tmpl",
  "w14:docId",
  "w15:docId",
  "c:externalData",
  "a:hlinkClick",
  "a:hlinkHover",
  "a:hlinkMouseOver",
  "w:lastRenderedPageBreak",
  "w:embedRegular",
  "w:embedBold",
  "w:embedItalic",
  "w:embedBoldItalic",
]);

/** Quita lo que esconde datos y resuelve `mc:AlternateContent` dejando el `mc:Choice`. */
export function dropHiddenData(root: XEl): void {
  transformKids(root, (kid) => {
    const name = kid.name;
    if (DROP_ELEMENTS.has(name)) return [];
    if (name === "mc:AlternateContent") {
      const choice = child(kid, "mc:Choice") ?? child(kid, "mc:Fallback");
      return choice === undefined ? [] : choice.kids;
    }
    if (name === "w:smartTag" || name === "w:customXml") return kid.kids;
    return null;
  });
}

/** Los atributos de identificación de edición y el texto alternativo; el nombre de cada objeto pasa a «Objeto N». */
export function cleanAttributes(root: XEl, counter: { value: number }): void {
  walk(root, (node) => {
    const name = node.name;
    removeAttrsWhere(
      node,
      (key) =>
        key.startsWith("w:rsid") ||
        key === "w14:paraId" ||
        key === "w14:textId" ||
        key === "wp14:anchorId" ||
        key === "wp14:editId",
    );
    if (name.endsWith(":docPr") || name.endsWith(":cNvPr")) {
      removeAttr(node, "descr");
      removeAttr(node, "title");
      counter.value += 1;
      setAttr(node, "name", `Objeto ${counter.value}`);
    } else if (name.startsWith("v:")) {
      removeAttr(node, "alt");
      removeAttr(node, "title");
      removeAttr(node, "o:title");
    }
  });
}

/** Los hipervínculos pierden su destino externo; sin ancla interna, se despliegan (el texto queda). */
export function cleanHyperlinks(root: XEl): void {
  transformKids(root, (kid) => {
    if (kid.name !== "w:hyperlink") return null;
    removeAttr(kid, "r:id");
    removeAttr(kid, "w:tooltip");
    removeAttr(kid, "w:docLocation");
    removeAttr(kid, "w:history");
    return getAttr(kid, "w:anchor") === undefined ? kid.kids : null;
  });
}

// ─── Texto oculto ───

export interface HiddenStyles {
  readonly char: ReadonlySet<string>;
  readonly para: ReadonlySet<string>;
}

/** Los estilos que ocultan su texto, resueltos por `basedOn`. */
export function hiddenStyles(styles: XEl | undefined): HiddenStyles {
  const char = new Set<string>();
  const para = new Set<string>();
  if (styles === undefined) return { char, para };
  const byId = new Map<string, XEl>();
  for (const style of children(styles)) {
    const id = getAttr(style, "w:styleId");
    if (style.name === "w:style" && id !== undefined) byId.set(id, style);
  }
  const resolve = (id: string, seen: Set<string>): boolean => {
    const style = byId.get(id);
    if (style === undefined || seen.has(id)) return false;
    seen.add(id);
    const props = child(style, "w:rPr");
    const own = props === undefined ? undefined : child(props, "w:vanish");
    if (own !== undefined) return isOn(own);
    const base = child(style, "w:basedOn");
    const baseId = base === undefined ? undefined : getAttr(base, "w:val");
    return baseId === undefined ? false : resolve(baseId, seen);
  };
  for (const [id, style] of byId) {
    if (!resolve(id, new Set())) continue;
    (getAttr(style, "w:type") === "character" ? char : para).add(id);
  }
  return { char, para };
}

/** Quita las corridas ocultas: por formato directo, por estilo de carácter o por estilo de párrafo. */
export function dropHiddenRuns(root: XEl, hidden: HiddenStyles): void {
  const visit = (parent: XEl, paraHidden: boolean): void => {
    const out: XNode[] = [];
    for (const kid of parent.kids) {
      if (typeof kid === "string") {
        out.push(kid);
        continue;
      }
      if (kid.name === "w:r") {
        const props = child(kid, "w:rPr");
        const direct = props === undefined ? undefined : child(props, "w:vanish");
        const styleNode = props === undefined ? undefined : child(props, "w:rStyle");
        const style = styleNode === undefined ? undefined : getAttr(styleNode, "w:val");
        const isHidden =
          direct !== undefined
            ? isOn(direct)
            : (style !== undefined && hidden.char.has(style)) || paraHidden;
        if (isHidden) continue;
        out.push(kid);
        continue;
      }
      if (kid.name === "w:p") {
        const props = child(kid, "w:pPr");
        const styleNode = props === undefined ? undefined : child(props, "w:pStyle");
        const style = styleNode === undefined ? undefined : getAttr(styleNode, "w:val");
        visit(kid, style !== undefined && hidden.para.has(style));
      } else visit(kid, paraHidden);
      out.push(kid);
    }
    parent.kids = out;
  };
  visit(root, false);
}

// ─── Campos ───

const LIVE_FIELDS = new Set(["PAGE", "NUMPAGES", "SECTIONPAGES", "SECTION"]);

export function isLiveInstruction(instr: string): boolean {
  const first = instr.trim().split(/[\s\\]/)[0] ?? "";
  return LIVE_FIELDS.has(first.toUpperCase());
}

function instrOf(node: XEl): string {
  let out = "";
  for (const kid of node.kids) if (typeof kid === "string") out += kid;
  return out;
}

/** Congela los campos a su resultado guardado, salvo `PAGE`, `NUMPAGES`, `SECTIONPAGES` y `SECTION`. */
export function freezeFields(root: XEl): void {
  // Pasada A: la instrucción de cada campo complejo, en orden de aparición.
  const live: boolean[] = [];
  const open: { index: number; instr: string; phase: "instr" | "result" }[] = [];
  walk(root, (node) => {
    if (node.name === "w:fldChar") {
      const type = getAttr(node, "w:fldCharType");
      if (type === "begin") {
        live.push(false);
        open.push({ index: live.length - 1, instr: "", phase: "instr" });
      } else if (type === "separate") {
        const top = open[open.length - 1];
        if (top !== undefined) top.phase = "result";
      } else if (type === "end") {
        const top = open.pop();
        if (top !== undefined) live[top.index] = isLiveInstruction(top.instr);
      }
    } else if (node.name === "w:instrText") {
      const top = open[open.length - 1];
      if (top !== undefined && top.phase === "instr") top.instr += instrOf(node);
    }
  });
  while (open.length > 0) {
    const top = open.pop();
    if (top !== undefined) live[top.index] = isLiveInstruction(top.instr);
  }
  // Pasada B: lo mismo, quitando lo que se congela.
  let nextField = 0;
  const stack: { live: boolean; phase: "instr" | "result" }[] = [];
  const dropping = (): boolean => stack.some((frame) => !frame.live && frame.phase === "instr");
  const freeze = (parent: XEl): void => {
    const out: XNode[] = [];
    for (const kid of parent.kids) {
      if (typeof kid === "string") {
        if (!dropping()) out.push(kid);
        continue;
      }
      if (kid.name === "w:r") {
        const kept: XNode[] = [];
        for (const part of kid.kids) {
          if (typeof part === "string") {
            if (!dropping()) kept.push(part);
            continue;
          }
          if (part.name === "w:fldChar") {
            const type = getAttr(part, "w:fldCharType");
            let keep = true;
            if (type === "begin") {
              const frame = { live: live[nextField] === true, phase: "instr" as const };
              nextField += 1;
              stack.push(frame);
              keep = frame.live;
            } else if (type === "separate") {
              const top = stack[stack.length - 1];
              if (top !== undefined) top.phase = "result";
              keep = top?.live === true;
            } else if (type === "end") {
              const top = stack.pop();
              keep = top?.live === true;
            }
            if (keep) kept.push(part);
            continue;
          }
          if (part.name === "w:instrText" || part.name === "w:delInstrText") {
            const top = stack[stack.length - 1];
            if (top?.live === true) kept.push(part);
            continue;
          }
          if (!dropping()) {
            freeze(part);
            kept.push(part);
          }
        }
        kid.kids = kept;
        if (kept.every((node) => typeof node !== "string" && node.name === "w:rPr")) continue;
        out.push(kid);
        continue;
      }
      if (kid.name === "w:fldSimple") {
        const keep = isLiveInstruction(getAttr(kid, "w:instr") ?? "");
        freeze(kid);
        if (keep) out.push(kid);
        else for (const node of kid.kids) out.push(node);
        continue;
      }
      freeze(kid);
      out.push(kid);
    }
    parent.kids = out;
  };
  freeze(root);
}

// ─── Encabezados, pies y notas ───

export interface UsedReferences {
  readonly used: ReadonlySet<string>;
}

/** Los `r:id` de encabezados y pies que alguna sección usa, con la herencia entre secciones. */
export function usedHeaderFooters(body: XEl, evenAndOdd: boolean): UsedReferences {
  const used = new Set<string>();
  const current: Record<string, string | undefined> = {};
  walk(body, (node) => {
    if (node.name !== "w:sectPr") return;
    for (const ref of children(node)) {
      if (ref.name !== "w:headerReference" && ref.name !== "w:footerReference") continue;
      const id = getAttr(ref, "r:id");
      if (id === undefined) continue;
      current[`${localName(ref.name)}:${getAttr(ref, "w:type") ?? "default"}`] = id;
    }
    const titlePg = isOn(child(node, "w:titlePg"));
    for (const kind of ["headerReference", "footerReference"]) {
      const types = ["default", ...(titlePg ? ["first"] : []), ...(evenAndOdd ? ["even"] : [])];
      for (const type of types) {
        const id = current[`${kind}:${type}`];
        if (id !== undefined) used.add(id);
      }
    }
  });
  return { used };
}

/** Quita de las secciones las referencias a encabezados y pies que no se usan. */
export function pruneHeaderFooterRefs(body: XEl, used: ReadonlySet<string>): void {
  transformKids(body, (kid) => {
    if (kid.name !== "w:headerReference" && kid.name !== "w:footerReference") return null;
    const id = getAttr(kid, "r:id");
    return id !== undefined && used.has(id) ? null : [];
  });
}

export function noteReferences(roots: ReadonlyArray<XEl>): {
  footnotes: Set<string>;
  endnotes: Set<string>;
} {
  const footnotes = new Set<string>();
  const endnotes = new Set<string>();
  for (const root of roots) {
    walk(root, (node) => {
      if (node.name === "w:footnoteReference") footnotes.add(getAttr(node, "w:id") ?? "");
      else if (node.name === "w:endnoteReference") endnotes.add(getAttr(node, "w:id") ?? "");
    });
  }
  return { footnotes, endnotes };
}

/** Deja las notas que una referencia usa y las de separación. */
export function pruneNotes(
  notes: XEl,
  tag: "w:footnote" | "w:endnote",
  referenced: ReadonlySet<string>,
): void {
  notes.kids = notes.kids.filter((kid) => {
    if (typeof kid === "string" || kid.name !== tag) return true;
    const type = getAttr(kid, "w:type");
    if (type !== undefined && type !== "normal") return true;
    return referenced.has(getAttr(kid, "w:id") ?? "");
  });
}

// ─── Marcadores ───

/** Los marcadores que un `w:anchor` referencia quedan con nombres neutros (`_bm1`…); el resto se va. */
export function renameBookmarks(roots: ReadonlyArray<XEl>): void {
  const names = new Map<string, string>();
  for (const root of roots) {
    walk(root, (node) => {
      if (node.name !== "w:hyperlink") return;
      const anchor = getAttr(node, "w:anchor");
      if (anchor !== undefined && !names.has(anchor)) names.set(anchor, `_bm${names.size + 1}`);
    });
  }
  let nextId = 0;
  for (const root of roots) {
    walk(root, (node) => {
      if (node.name !== "w:hyperlink") return;
      const anchor = getAttr(node, "w:anchor");
      if (anchor !== undefined) setAttr(node, "w:anchor", names.get(anchor) ?? anchor);
    });
    const ids = new Map<string, string>();
    const seen = new Set<string>();
    transformKids(root, (kid) => {
      if (kid.name === "w:bookmarkStart") {
        const name = getAttr(kid, "w:name") ?? "";
        const id = getAttr(kid, "w:id") ?? "";
        const neutral = names.get(name);
        if (neutral === undefined || seen.has(name)) return [];
        seen.add(name);
        nextId += 1;
        ids.set(id, String(nextId));
        setAttr(kid, "w:name", neutral);
        setAttr(kid, "w:id", String(nextId));
        removeAttr(kid, "w:displacedByCustomXml");
        return null;
      }
      return null;
    });
    transformKids(root, (kid) => {
      if (kid.name !== "w:bookmarkEnd") return null;
      const mapped = ids.get(getAttr(kid, "w:id") ?? "");
      if (mapped === undefined) return [];
      setAttr(kid, "w:id", mapped);
      removeAttr(kid, "w:displacedByCustomXml");
      return null;
    });
  }
}

// ─── Figuras con texto (ADR-243 §10.2) ───

function hasText(node: XEl): boolean {
  let found = false;
  walk(node, (inner) => {
    if (found) return false;
    if (inner.name === "w:t" || inner.name === "a:t") {
      for (const kid of inner.kids)
        if (typeof kid === "string" && kid.trim().length > 0) found = true;
    }
    return undefined;
  });
  return found;
}

/** Una marca de agua o un WordArt con texto. */
export function hasFigureText(root: XEl): boolean {
  let found = false;
  walk(root, (node) => {
    if (found) return false;
    if (node.name === "v:textpath") {
      if ((getAttr(node, "string") ?? "").length > 0) found = true;
    } else if (node.name === "wps:wsp") {
      const body = child(node, "wps:bodyPr");
      const warp = body === undefined ? undefined : child(body, "a:prstTxWarp");
      if (warp !== undefined && getAttr(warp, "prst") !== "textNoShape" && hasText(node))
        found = true;
    }
    return undefined;
  });
  return found;
}
