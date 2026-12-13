/** Un paquete `.docx` abierto: las partes por nombre, con los XML parseados a pedido. */

import { OoxmlError } from "./errors.js";
import { isXmlPartName } from "./rels.js";
import { parseXml, type XEl } from "./xml.js";
import { readZip, type ZipEntry } from "./zip.js";

export class DocxPackage {
  readonly names: string[];
  private readonly files: Map<string, Uint8Array>;
  private readonly trees = new Map<string, XEl>();

  private constructor(entries: ReadonlyArray<ZipEntry>) {
    this.names = entries.map((entry) => entry.name);
    this.files = new Map(entries.map((entry) => [entry.name, entry.data]));
  }

  static async open(bytes: ArrayBuffer): Promise<DocxPackage> {
    if (bytes.byteLength === 0) throw new OoxmlError("zip", "el archivo está vacío");
    return new DocxPackage(await readZip(bytes));
  }

  has(name: string): boolean {
    return this.files.has(name);
  }

  bytes(name: string): Uint8Array {
    const data = this.files.get(name);
    if (data === undefined) throw new OoxmlError("structure", "falta una parte del paquete");
    return data;
  }

  /** El árbol de una parte XML; se parsea una vez y el mismo objeto sirve para editarlo. */
  xml(name: string): XEl {
    let tree = this.trees.get(name);
    if (tree === undefined) {
      tree = parseXml(this.bytes(name));
      this.trees.set(name, tree);
    }
    return tree;
  }

  xmlParts(): string[] {
    return this.names.filter((name) => isXmlPartName(name) && !name.includes("_rels/"));
  }

  /** Suelta un árbol parseado para liberar memoria. */
  release(name: string): void {
    this.trees.delete(name);
  }
}
