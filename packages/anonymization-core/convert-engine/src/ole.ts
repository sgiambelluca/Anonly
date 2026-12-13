/**
 * Lector mínimo de OLE / Compound File Binary (MS-CFB), sin dependencias
 * (ADR-242 §1). Solo lee los streams del directorio raíz, que es lo que un
 * Office cifrado necesita (`EncryptionInfo` y `EncryptedPackage`).
 *
 * Corre igual en Node y en un Worker: usa solo `Uint8Array` y `DataView`.
 */

const FREESECT = 0xffffffff;
const MAXREG = 0xfffffffa;
const OLE_MAGIC: ReadonlyArray<number> = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const MAX_DIRECTORY_ENTRIES = 4096;
const STREAM_TYPE = 2;

/** El contenedor no se puede leer (estructura inválida o truncada). */
export class OleFormatError extends Error {}

export function isOle(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && OLE_MAGIC.every((value, index) => bytes[index] === value);
}

export interface OleContainer {
  /** Los nombres de los streams (no de los storages) que cuelgan de la raíz. */
  readonly names: ReadonlyArray<string>;
  has(name: string): boolean;
  readStream(name: string): Uint8Array;
}

interface DirectoryEntry {
  readonly name: string;
  readonly type: number;
  readonly left: number;
  readonly right: number;
  readonly child: number;
  readonly start: number;
  readonly size: number;
}

export function readOle(bytes: Uint8Array): OleContainer {
  if (!isOle(bytes)) throw new OleFormatError("no es un contenedor OLE");
  if (bytes.length < 512) throw new OleFormatError("cabecera OLE truncada");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  const miniShift = view.getUint16(32, true);
  if (sectorShift !== 9 && sectorShift !== 12) {
    throw new OleFormatError(`tamaño de sector no soportado: ${sectorShift}`);
  }
  if (miniShift > 12) throw new OleFormatError(`tamaño de minisector inválido: ${miniShift}`);
  const sectorSize = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  const fatCount = view.getUint32(44, true);
  const directoryStart = view.getUint32(48, true);
  const miniCutoff = view.getUint32(56, true);
  const miniFatStart = view.getUint32(60, true);
  const difatStart = view.getUint32(68, true);
  const difatCount = view.getUint32(72, true);
  const maxSectors = Math.floor(bytes.length / sectorSize);
  const sectorOffset = (sector: number): number => (sector + 1) * sectorSize;

  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatCount; i += 1) {
    const sector = view.getUint32(76 + i * 4, true);
    if (sector <= MAXREG) fatSectors.push(sector);
  }
  let difat = difatStart;
  let guard = 0;
  while (difat <= MAXREG && guard < difatCount + 1) {
    guard += 1;
    const offset = sectorOffset(difat);
    if (offset + sectorSize > bytes.length) throw new OleFormatError("DIFAT fuera de rango");
    for (let i = 0; i < sectorSize / 4 - 1 && fatSectors.length < fatCount; i += 1) {
      const sector = view.getUint32(offset + i * 4, true);
      if (sector <= MAXREG) fatSectors.push(sector);
    }
    difat = view.getUint32(offset + sectorSize - 4, true);
  }

  const entriesPerSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * entriesPerSector);
  fatSectors.forEach((sector, k) => {
    const offset = sectorOffset(sector);
    if (offset + sectorSize > bytes.length) throw new OleFormatError("FAT fuera de rango");
    for (let i = 0; i < entriesPerSector; i += 1) {
      fat[k * entriesPerSector + i] = view.getUint32(offset + i * 4, true);
    }
  });

  const chain = (start: number): number[] => {
    const sectors: number[] = [];
    let sector = start;
    while (sector <= MAXREG) {
      if (sector >= maxSectors || sectors.length > maxSectors) {
        throw new OleFormatError("cadena de sectores inválida");
      }
      sectors.push(sector);
      const next = fat[sector];
      if (next === undefined) throw new OleFormatError("FAT corta");
      sector = next;
    }
    return sectors;
  };

  const readChain = (start: number, size?: number): Uint8Array => {
    const sectors = chain(start);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((sector, k) => {
      const offset = sectorOffset(sector);
      out.set(bytes.subarray(offset, offset + sectorSize), k * sectorSize);
    });
    return size === undefined ? out : out.subarray(0, size);
  };

  const directory = readChain(directoryStart);
  if (directory.length / 128 > MAX_DIRECTORY_ENTRIES) {
    throw new OleFormatError("directorio con demasiadas entradas");
  }
  const directoryView = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const entries: Array<DirectoryEntry | null> = [];
  for (let i = 0; i < directory.length / 128; i += 1) {
    const offset = i * 128;
    const nameLength = directoryView.getUint16(offset + 64, true);
    const type = directory[offset + 66] ?? 0;
    if (type === 0) {
      entries.push(null);
      continue;
    }
    let name = "";
    for (let k = 0; k < Math.max(0, nameLength / 2 - 1); k += 1) {
      name += String.fromCharCode(directoryView.getUint16(offset + k * 2, true));
    }
    entries.push({
      name,
      type,
      left: directoryView.getUint32(offset + 68, true),
      right: directoryView.getUint32(offset + 72, true),
      child: directoryView.getUint32(offset + 76, true),
      start: directoryView.getUint32(offset + 116, true),
      size: Number(directoryView.getBigUint64(offset + 120, true)),
    });
  }
  const root = entries[0];
  if (root === null || root === undefined) throw new OleFormatError("sin entrada raíz");

  let miniFat: Uint32Array | undefined;
  let miniStream: Uint8Array | undefined;
  const ensureMini = (): { readonly fat: Uint32Array; readonly stream: Uint8Array } => {
    if (miniFat === undefined || miniStream === undefined) {
      const raw = readChain(miniFatStart);
      const rawView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      miniFat = new Uint32Array(raw.length / 4);
      for (let i = 0; i < miniFat.length; i += 1) miniFat[i] = rawView.getUint32(i * 4, true);
      miniStream = readChain(root.start, root.size);
    }
    return { fat: miniFat, stream: miniStream };
  };
  const readMini = (start: number, size: number): Uint8Array => {
    const mini = ensureMini();
    const out = new Uint8Array(size);
    let sector = start;
    let copied = 0;
    let steps = 0;
    while (sector <= MAXREG && copied < size) {
      steps += 1;
      if (steps > mini.fat.length) throw new OleFormatError("minicadena inválida");
      const offset = sector * miniSize;
      const length = Math.min(miniSize, size - copied);
      out.set(mini.stream.subarray(offset, offset + length), copied);
      copied += length;
      const next = mini.fat[sector];
      if (next === undefined) throw new OleFormatError("minicadena inválida");
      sector = next;
    }
    return out;
  };

  // Los hijos de la raíz: recorrido del árbol rojo-negro, el orden no importa.
  const children: DirectoryEntry[] = [];
  const pending: number[] = [root.child];
  const seen = new Set<number>();
  while (pending.length > 0) {
    const index = pending.pop();
    if (index === undefined || index > MAXREG || index === FREESECT || seen.has(index)) continue;
    seen.add(index);
    const entry = entries[index];
    if (entry === null || entry === undefined) continue;
    children.push(entry);
    pending.push(entry.left, entry.right);
  }

  const streams = children.filter((entry) => entry.type === STREAM_TYPE);

  return {
    names: streams.map((entry) => entry.name),
    has: (name) => streams.some((entry) => entry.name === name),
    readStream(name) {
      const entry = streams.find((candidate) => candidate.name === name);
      if (entry === undefined) throw new OleFormatError(`no existe el stream ${name}`);
      return entry.size < miniCutoff
        ? readMini(entry.start, entry.size)
        : readChain(entry.start, entry.size);
    },
  };
}
