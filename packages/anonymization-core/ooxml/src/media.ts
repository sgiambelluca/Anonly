/**
 * Bytes de las imágenes del paquete: el reconocimiento del formato, la
 * limpieza de metadatos de JPEG, PNG, EMF y SVG, y el tamaño en píxeles
 * (`core/OOXML.md` §6.2 y §6.4). No decodifica ni codifica píxeles.
 */

import { children, parseXml, serializeXml, type XEl } from "./xml.js";

export type MediaKind = "png" | "jpeg" | "gif" | "bmp" | "tiff" | "webp" | "emf" | "wmf" | "svg";

export function mimeOfKind(kind: MediaKind): string {
  switch (kind) {
    case "png":
      return "image/png";
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "tiff":
      return "image/tiff";
    case "webp":
      return "image/webp";
    case "emf":
      return "image/x-emf";
    case "wmf":
      return "image/x-wmf";
    case "svg":
      return "image/svg+xml";
  }
}

function startsWith(bytes: Uint8Array, signature: ReadonlyArray<number>, at = 0): boolean {
  return signature.every((value, i) => bytes[at + i] === value);
}

export function detectMedia(bytes: Uint8Array): MediaKind | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "gif";
  if (startsWith(bytes, [0x42, 0x4d])) return "bmp";
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]))
    return "tiff";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return "webp";
  if (startsWith(bytes, [0x20, 0x45, 0x4d, 0x46], 40)) return "emf";
  if (startsWith(bytes, [0xd7, 0xcd, 0xc6, 0x9a]) || startsWith(bytes, [0x01, 0x00, 0x09, 0x00]))
    return "wmf";
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 512));
  if (/<svg[\s>]/i.test(head)) return "svg";
  return undefined;
}

export function isRasterKind(kind: MediaKind): boolean {
  return kind !== "emf" && kind !== "wmf" && kind !== "svg";
}

/** Saca de un JPEG los segmentos APP1 a APP15 y COM que hay antes del scan (ADR-243 §1). */
export function stripJpegMeta(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xda || marker === 0xd9) break;
    const size = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
    if (size < 2 || at + 2 + size > bytes.length) break;
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) parts.push(bytes.subarray(at, at + 2 + size));
    at += 2 + size;
  }
  parts.push(bytes.subarray(at));
  return concat(parts);
}

const PNG_DROPPED = new Set(["iCCP", "eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

/** Saca de un PNG los trozos `iCCP`, `eXIf`, `tEXt`, `zTXt`, `iTXt` y `tIME`. */
export function stripPngMeta(bytes: Uint8Array): Uint8Array {
  if (!startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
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
    const end = at + 12 + length;
    if (end > bytes.length) break;
    if (!PNG_DROPPED.has(type)) parts.push(bytes.subarray(at, end));
    at = end;
  }
  parts.push(bytes.subarray(at));
  return concat(parts);
}

function concat(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Los metadatos de una imagen ráster ya recodificada. */
export function stripRasterMeta(bytes: Uint8Array, kind: "png" | "jpeg"): Uint8Array {
  return kind === "jpeg" ? stripJpegMeta(bytes) : stripPngMeta(bytes);
}

/**
 * EMF: vacía la descripción de la cabecera y los registros de comentario que no
 * son EMF+. La estructura no cambia de largo: lo vaciado queda en ceros.
 */
export function stripEmfMeta(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  if (out.length < 52) return out;
  const descLen = view.getUint32(44, true);
  const descOff = view.getUint32(48, true);
  if (descLen > 0 && descOff + descLen * 2 <= out.length)
    out.fill(0, descOff, descOff + descLen * 2);
  view.setUint32(44, 0, true);
  view.setUint32(48, 0, true);
  let at = view.getUint32(4, true);
  while (at + 8 <= out.length) {
    const type = view.getUint32(at, true);
    const size = view.getUint32(at + 4, true);
    if (size < 8 || at + size > out.length) break;
    if (type === 70 && size >= 16) {
      const identifier = view.getUint32(at + 12, true);
      if (identifier !== 0x2b464d45) out.fill(0, at + 8, at + size);
    }
    at += size;
  }
  return out;
}

/** SVG: sin `metadata`, `title`, `desc` ni comentarios (el parser ya descarta los comentarios). */
export function stripSvgMeta(bytes: Uint8Array): Uint8Array {
  let root: XEl;
  try {
    root = parseXml(bytes);
  } catch {
    return bytes;
  }
  const drop = (node: XEl): void => {
    node.kids = node.kids.filter((kid) => {
      if (typeof kid === "string") return true;
      const name = kid.name.slice(kid.name.indexOf(":") + 1);
      return !(name === "metadata" || name === "title" || name === "desc");
    });
    for (const kid of children(node)) drop(kid);
  };
  drop(root);
  return serializeXml(root);
}

/** El tamaño en píxeles de un PNG o un JPEG, si se puede leer de la cabecera. */
export function rasterSize(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]) && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (startsWith(bytes, [0xff, 0xd8])) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return undefined;
      const marker = bytes[at + 1] ?? 0;
      const size = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          height: ((bytes[at + 5] ?? 0) << 8) | (bytes[at + 6] ?? 0),
          width: ((bytes[at + 7] ?? 0) << 8) | (bytes[at + 8] ?? 0),
        };
      }
      if (size < 2) return undefined;
      at += 2 + size;
    }
  }
  return undefined;
}
