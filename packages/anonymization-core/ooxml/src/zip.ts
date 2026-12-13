/**
 * ZIP con `DecompressionStream` y `CompressionStream` (`deflate-raw`) y un
 * CRC32 propio (`core/OOXML.md` §6.1). Lee el directorio central, no los
 * encabezados locales; escribe con la fecha fija 1980-01-01 00:00 para que dos
 * escrituras del mismo contenido den los mismos bytes.
 */

import { OoxmlError } from "./errors.js";

export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
/** La fecha fija de DOS: 1980-01-01 (día 1, mes 1) y hora 00:00. */
const DOS_DATE = (1 << 5) | 1;
const DOS_TIME = 0;

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function runStream(
  bytes: Uint8Array,
  transform: { readonly readable: ReadableStream<Uint8Array>; readonly writable: WritableStream },
): Promise<Uint8Array> {
  const writer = transform.writable.getWriter();
  const written = writer.write(bytes).then(() => writer.close());
  // Un rechazo de la escritura (datos corruptos) se atiende abajo, en la lectura.
  written.catch(() => undefined);
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  await written;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  return runStream(bytes, new DecompressionStream("deflate-raw"));
}

function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  return runStream(bytes, new CompressionStream("deflate-raw"));
}

function validName(name: string): boolean {
  if (name.length === 0 || name.startsWith("/") || name.includes("\\")) return false;
  return !name.split("/").some((segment) => segment === "..");
}

export async function readZip(bytes: ArrayBuffer): Promise<ReadonlyArray<ZipEntry>> {
  const view = new DataView(bytes);
  const data = new Uint8Array(bytes);
  if (bytes.byteLength < 22) throw new OoxmlError("zip", "el archivo no es un ZIP");
  let eocd = -1;
  const lowest = Math.max(0, bytes.byteLength - 22 - 0xffff);
  for (let at = bytes.byteLength - 22; at >= lowest; at -= 1) {
    if (view.getUint32(at, true) === EOCD_SIG) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new OoxmlError("zip", "no hay fin de directorio central");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new OoxmlError("zip", "ZIP64 no se admite");
  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== CEN_SIG) {
      throw new OoxmlError("zip", "el directorio central está dañado");
    }
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    if ((flags & 1) !== 0) throw new OoxmlError("zip", "una entrada cifrada no se admite");
    if (name.endsWith("/")) continue;
    if (!validName(name)) throw new OoxmlError("zip", "el nombre de una entrada no es válido");
    if (seen.has(name)) throw new OoxmlError("zip", "hay un nombre de entrada repetido");
    seen.add(name);
    if (localAt + 30 > bytes.byteLength || view.getUint32(localAt, true) !== LOC_SIG) {
      throw new OoxmlError("zip", "un encabezado local está dañado");
    }
    const start =
      localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    if (start + compressed > bytes.byteLength)
      throw new OoxmlError("zip", "una entrada está truncada");
    const raw = data.subarray(start, start + compressed);
    let content: Uint8Array;
    if (method === 0) content = raw.slice();
    else if (method === 8) {
      try {
        content = await inflateRaw(raw);
      } catch {
        throw new OoxmlError("zip", "una entrada no se pudo descomprimir");
      }
    } else throw new OoxmlError("zip", "método de compresión desconocido");
    if (content.length !== size)
      throw new OoxmlError("zip", "el tamaño de una entrada no coincide");
    entries.push({ name, data: content });
  }
  return entries;
}

function u16(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
}

function u32(value: number): Uint8Array {
  return new Uint8Array([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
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

export async function writeZip(entries: ReadonlyArray<ZipEntry>): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (const entry of entries) {
    if (!validName(entry.name) || seen.has(entry.name)) {
      throw new OoxmlError("zip", "el nombre de una entrada no es válido o está repetido");
    }
    seen.add(entry.name);
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const deflated = entry.data.length === 0 ? entry.data : await deflateRaw(entry.data);
    const useDeflate = deflated.length < entry.data.length;
    const body = useDeflate ? deflated : entry.data;
    const method = useDeflate ? 8 : 0;
    const flags = /^[\x20-\x7e]*$/.test(entry.name) ? 0 : 0x0800;
    const local = concat([
      u32(LOC_SIG),
      u16(20),
      u16(flags),
      u16(method),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(body.length),
      u32(entry.data.length),
      u16(name.length),
      u16(0),
      name,
      body,
    ]);
    centrals.push(
      concat([
        u32(CEN_SIG),
        u16(20),
        u16(20),
        u16(flags),
        u16(method),
        u16(DOS_TIME),
        u16(DOS_DATE),
        u32(crc),
        u32(body.length),
        u32(entry.data.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    locals.push(local);
    offset += local.length;
  }
  const central = concat(centrals);
  const end = concat([
    u32(EOCD_SIG),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.length),
    u32(offset),
    u16(0),
  ]);
  const all = concat([...locals, central, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer;
}
