/** Archivos OpenDocument sintéticos, para probar los formatos viejos con el conversor real. */
import { crc32 } from "node:zlib";

const URN = "urn:oasis:names:tc:opendocument:xmlns:";
const MIME = "application/vnd.oasis.opendocument.";

export const openDocumentMime = {
  odt: MIME + "text",
  ods: MIME + "spreadsheet",
  odp: MIME + "presentation",
};

const NAMESPACES = [
  ["office", "office"],
  ["text", "text"],
  ["table", "table"],
  ["draw", "drawing"],
  ["svg", "svg-compatible"],
]
  .map(([prefix, name]) => `xmlns:${prefix}="${URN}${name}:1.0"`)
  .join(" ");

const row = (cells: string) => `<table:table-row>${cells}</table:table-row>`;
const cell = (text: string, value?: number) =>
  `<table:table-cell office:value-type="${value === undefined ? "string" : "float"}"${
    value === undefined ? "" : ` office:value="${value}"`
  }><text:p>${text}</text:p></table:table-cell>`;
const table = (rows: string) =>
  `<table:table table:name="Hoja uno"><table:table-column table:number-columns-repeated="2"/>${rows}</table:table>`;

const BODY: Readonly<Record<keyof typeof openDocumentMime, string>> = {
  odt: `<office:text><text:h text:outline-level="1">Título de prueba</text:h><text:p>Un párrafo.</text:p>${table(
    row(cell("Concepto") + cell("Importe")) + row(cell("Papel") + cell("1.250,50")),
  )}</office:text>`,
  ods: `<office:spreadsheet>${table(
    row(cell("Concepto") + cell("Importe")) + row(cell("Papel") + cell("1250.5", 1250.5)),
  )}</office:spreadsheet>`,
  odp: `<office:presentation>${["Primera hoja", "Segunda hoja"]
    .map(
      (text, i) =>
        `<draw:page draw:name="p${i}"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="18cm" svg:height="3cm"><draw:text-box><text:p>${text}</text:p></draw:text-box></draw:frame></draw:page>`,
    )
    .join("")}</office:presentation>`,
};

/** Un ZIP sin comprimir: `mimetype` tiene que ir primero y así, porque es lo que reconoce al formato. */
function stored(entries: ReadonlyArray<readonly [name: string, text: string]>): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text);
    // Desde la versión que hace falta hasta el largo del nombre: es igual en los dos encabezados.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const central = Buffer.alloc(14);
    central.writeUInt32LE(offset, 10);
    files.push(Buffer.from("PK\x03\x04"), common, Buffer.from(name), data);
    directory.push(Buffer.from("PK\x01\x02\x14\0"), common, central, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
}

export function openDocumentFile(extension: keyof typeof openDocumentMime): Buffer {
  const mime = openDocumentMime[extension];
  const head = '<?xml version="1.0" encoding="UTF-8"?>';
  return stored([
    ["mimetype", mime],
    [
      "content.xml",
      `${head}<office:document-content ${NAMESPACES} office:version="1.2"><office:body>${BODY[extension]}</office:body></office:document-content>`,
    ],
    [
      "META-INF/manifest.xml",
      `${head}<manifest:manifest xmlns:manifest="${URN}manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
    ],
  ]);
}
