/** Relaciones y nombres de partes del paquete OPC (`core/OOXML.md` §6.2). */

import { OoxmlError } from "./errors.js";
import { escapeAttr, getAttr, parseXml, type XEl } from "./xml.js";

export interface Rel {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly external: boolean;
}

export function parseRels(bytes: Uint8Array): Rel[] {
  const root = parseXml(bytes);
  if (root.name !== "Relationships")
    throw new OoxmlError("structure", "no es una parte de relaciones");
  const rels: Rel[] = [];
  for (const kid of root.kids) {
    if (typeof kid === "string" || kid.name !== "Relationship") continue;
    const id = getAttr(kid, "Id");
    const type = getAttr(kid, "Type");
    const target = getAttr(kid, "Target");
    if (id === undefined || type === undefined || target === undefined) continue;
    rels.push({ id, type, target, external: getAttr(kid, "TargetMode") === "External" });
  }
  return rels;
}

export function serializeRels(rels: ReadonlyArray<Rel>): Uint8Array {
  const body = rels
    .map(
      (rel) =>
        `<Relationship Id="${escapeAttr(rel.id)}" Type="${escapeAttr(rel.type)}" Target="${escapeAttr(rel.target)}"${rel.external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("");
  return new TextEncoder().encode(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`,
  );
}

/** El sufijo de un tipo de relación: `.../relationships/styles` → `styles`. */
export function relKind(type: string): string {
  return type.slice(type.lastIndexOf("/") + 1);
}

function dirOf(part: string): string {
  const slash = part.lastIndexOf("/");
  return slash < 0 ? "" : part.slice(0, slash);
}

/** El nombre de la parte a la que apunta `target` desde `source` (`""` es la raíz del paquete). */
export function resolveTarget(source: string, target: string): string {
  const raw = target.startsWith("/") ? target.slice(1) : `${dirOf(source)}/${target}`;
  const out: string[] = [];
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") out.pop();
    else out.push(segment);
  }
  return out.join("/");
}

export function relsNameFor(part: string): string {
  const slash = part.lastIndexOf("/");
  const dir = slash < 0 ? "" : `${part.slice(0, slash)}/`;
  return `${dir}_rels/${part.slice(slash + 1)}.rels`;
}

/** El destino de `to` escrito relativo a `from`. */
export function relativeTarget(from: string, to: string): string {
  const base = dirOf(from)
    .split("/")
    .filter((s) => s.length > 0);
  const dest = to.split("/");
  let common = 0;
  while (common < base.length && common < dest.length - 1 && base[common] === dest[common])
    common += 1;
  return [...base.slice(common).map(() => ".."), ...dest.slice(common)].join("/");
}

export function isXmlPartName(name: string): boolean {
  return name.endsWith(".xml") && name !== "[Content_Types].xml";
}

export function rootNameOf(node: XEl): string {
  return node.name;
}
