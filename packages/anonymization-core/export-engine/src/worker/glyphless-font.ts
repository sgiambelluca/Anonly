/**
 * La fuente sin glifos de la capa de texto invisible (ADR-244 §6,
 * `Export_Engine.md` §10.2 paso 5): un TrueType mínimo con dos glifos vacíos,
 * embebido como Type0 con `CIDFontType2` e `Identity-H`. Cada carácter distinto
 * del documento recibe un CID, y todos van al mismo glifo vacío. El `ToUnicode`
 * es **por documento**: lo escribe `finalize()` en `save`, con todos los CID
 * que usó alguna página. Sirve para cualquier escritura, porque no depende de
 * ninguna codificación (la Helvetica estándar no codifica el 1,7 % de las
 * palabras del corpus del spike y se relee peor, ADR-244 §6).
 *
 * Sin glifos no hay nada que dibujar: la capa va en modo de render 3
 * (invisible) y solo sirve para seleccionar, copiar y buscar. Con
 * `@cantoo/pdf-lib` (ADR-246): el spike de PDF/A armó esta misma capa con las
 * dos librerías y pasa PDF/A-2U gracias a su `ToUnicode`.
 */
import type { BoundingBox, TextLayerWord } from "@anonly/shared";
import { PDFString, type PDFContext, type PDFRef } from "@cantoo/pdf-lib";

/** Ancho de cada glifo, en milésimas de em (`DW` y `hmtx`). */
const GLYPH_ADVANCE = 1000;
/** Un CID es de 16 bits; el 0 se reserva para `.notdef`. */
const MAX_CID = 65534;

function u16(value: number): number[] {
  return [(value >> 8) & 255, value & 255];
}

function u32(value: number): number[] {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}

function tableChecksum(bytes: ArrayLike<number>): number {
  const padding = bytes.length % 4 === 0 ? 0 : 4 - (bytes.length % 4);
  const padded = [...Array.from(bytes), ...new Array<number>(padding).fill(0)];
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) {
    sum =
      (sum +
        (((padded[i] ?? 0) << 24) |
          ((padded[i + 1] ?? 0) << 16) |
          ((padded[i + 2] ?? 0) << 8) |
          (padded[i + 3] ?? 0))) >>>
      0;
  }
  return sum;
}

/** El TrueType mínimo: `cmap`, `glyf`, `head`, `hhea`, `hmtx`, `loca`, `maxp`, `name` y `post`; dos glifos vacíos. */
export function buildGlyphlessTrueType(): Uint8Array {
  const head = [
    ...u32(0x00010000), // versión
    ...u32(0x00010000), // revisión de la fuente
    ...u32(0), // ajuste de checksum, se completa abajo
    ...u32(0x5f0f3cf5), // número mágico
    ...u16(0x000b), // flags
    ...u16(1000), // unidades por em
    ...new Array<number>(8).fill(0), // creada
    ...new Array<number>(8).fill(0), // modificada
    ...u16(0), // xMin
    ...u16(0), // yMin
    ...u16(0), // xMax
    ...u16(0), // yMax
    ...u16(0), // macStyle
    ...u16(8), // lowestRecPPEM
    ...u16(2), // fontDirectionHint
    ...u16(0), // indexToLocFormat: corto
    ...u16(0), // glyphDataFormat
  ];
  const hhea = [
    ...u32(0x00010000),
    ...u16(800), // ascender
    ...u16(0xff38), // descender: -200
    ...u16(0), // lineGap
    ...u16(GLYPH_ADVANCE), // advanceWidthMax
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(1),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(2), // numberOfHMetrics
  ];
  const maxp = [
    ...u32(0x00010000),
    ...u16(2), // dos glifos
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(1),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
  ];
  const hmtx = [...u16(GLYPH_ADVANCE), ...u16(0), ...u16(GLYPH_ADVANCE), ...u16(0)];
  const loca = [...u16(0), ...u16(0), ...u16(0)];
  const glyf = [0, 0, 0, 0];
  const cmap = [
    ...u16(0),
    ...u16(1),
    ...u16(3),
    ...u16(1),
    ...u32(12),
    ...u16(4),
    ...u16(24),
    ...u16(0),
    ...u16(2),
    ...u16(2),
    ...u16(0),
    ...u16(0),
    ...u16(0xffff),
    ...u16(0),
    ...u16(0xffff),
    ...u16(1),
    ...u16(0),
  ];
  const familyName = [..."GlyphLessFont"].flatMap((char) => u16(char.charCodeAt(0)));
  const name = [
    ...u16(0),
    ...u16(1),
    ...u16(18),
    ...u16(3),
    ...u16(1),
    ...u16(0x409),
    ...u16(6),
    ...u16(familyName.length),
    ...u16(0),
    ...familyName,
  ];
  const post = [
    ...u32(0x00030000),
    ...u32(0),
    ...u16(0xff9c),
    ...u16(50),
    ...u32(1),
    ...u32(0),
    ...u32(0),
    ...u32(0),
    ...u32(0),
  ];

  const tables: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
    ["cmap", cmap],
    ["glyf", glyf],
    ["head", head],
    ["hhea", hhea],
    ["hmtx", hmtx],
    ["loca", loca],
    ["maxp", maxp],
    ["name", name],
    ["post", post],
  ];
  const count = tables.length;
  let searchRange = 1;
  let entrySelector = 0;
  while (searchRange * 2 <= count) {
    searchRange *= 2;
    entrySelector += 1;
  }
  const directoryLength = 12 + 16 * count;
  let offset = directoryLength;
  const records: Array<{ tag: string; checksum: number; offset: number; length: number }> = [];
  const body: number[] = [];
  for (const [tag, data] of tables) {
    const padding = data.length % 4 === 0 ? 0 : 4 - (data.length % 4);
    records.push({ tag, checksum: tableChecksum(data), offset, length: data.length });
    body.push(...data, ...new Array<number>(padding).fill(0));
    offset += data.length + padding;
  }
  const out = [
    ...u32(0x00010000),
    ...u16(count),
    ...u16(searchRange * 16),
    ...u16(entrySelector),
    ...u16(count * 16 - searchRange * 16),
  ];
  for (const record of records) {
    out.push(
      ...[...record.tag].map((char) => char.charCodeAt(0)),
      ...u32(record.checksum),
      ...u32(record.offset),
      ...u32(record.length),
    );
  }
  out.push(...body);
  const bytes = Uint8Array.from(out);
  const adjustment = (0xb1b0afba - tableChecksum(bytes)) >>> 0;
  const headRecord = records.find((record) => record.tag === "head");
  if (headRecord !== undefined) bytes.set(u32(adjustment), headRecord.offset + 8);
  return bytes;
}

function hex4(value: number): string {
  return value.toString(16).toUpperCase().padStart(4, "0");
}

function utf16Hex(codePoint: number): string {
  if (codePoint < 0x10000) return hex4(codePoint);
  const offset = codePoint - 0x10000;
  return hex4(0xd800 + (offset >> 10)) + hex4(0xdc00 + (offset & 0x3ff));
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? (Math.round(value * 1000) / 1000).toString() : "0";
}

/** Dirección del avance del texto por giro: el vector unitario `(a, b)` de `Tm`. */
const ADVANCE_DIRECTION: Readonly<Record<0 | 90 | 180 | 270, readonly [number, number]>> = {
  0: [1, 0],
  90: [0, 1],
  180: [-1, 0],
  270: [0, -1],
};

/** Tamaño mínimo del cuerpo, en puntos: una caja más baja se escribe con éste y `Tz` ajusta el ancho. */
const MIN_FONT_SIZE = 0.5;
/** Fracción del grosor de la caja a la que va la línea de base, desde el borde de abajo. */
const BASELINE_FRACTION = 0.2;
const MIN_TZ = 1;
const MAX_TZ = 2000;

/**
 * La fuente de un documento: asigna CID a medida que las páginas la usan y
 * escribe sus objetos una sola vez, en `finalize()`. Con estado (el mapa
 * carácter → CID), por eso vive en `AssemblerState` y no es un valor puro.
 */
export class GlyphlessFont {
  /** La referencia del Type0, la que va en el recurso `/Font` de cada página con capa. */
  readonly fontRef: PDFRef;

  private readonly context: PDFContext;
  private readonly cidFontRef: PDFRef;
  private readonly descriptorRef: PDFRef;
  private readonly trueTypeRef: PDFRef;
  private readonly cidToGidRef: PDFRef;
  private readonly toUnicodeRef: PDFRef;
  private readonly cidByCodePoint = new Map<number, number>();
  private readonly codePoints: number[] = [];

  constructor(context: PDFContext) {
    this.context = context;
    this.fontRef = context.nextRef();
    this.cidFontRef = context.nextRef();
    this.descriptorRef = context.nextRef();
    this.trueTypeRef = context.nextRef();
    this.cidToGidRef = context.nextRef();
    this.toUnicodeRef = context.nextRef();
  }

  /** La cantidad de caracteres distintos que usó el documento hasta ahora. */
  get characterCount(): number {
    return this.codePoints.length;
  }

  private cidOf(codePoint: number): number {
    const existing = this.cidByCodePoint.get(codePoint);
    if (existing !== undefined) return existing;
    const cid = this.codePoints.length + 1;
    if (cid > MAX_CID)
      throw new RangeError("La capa de texto usa más caracteres distintos que CID.");
    this.cidByCodePoint.set(codePoint, cid);
    this.codePoints.push(codePoint);
    return cid;
  }

  private hexString(text: string): string {
    let out = "";
    for (const char of text)
      out += this.cidOf(char.codePointAt(0) ?? 0)
        .toString(16)
        .padStart(4, "0");
    return `<${out}>`;
  }

  /**
   * Las operaciones de una página: una palabra por objeto de texto, en modo de
   * render 3, con el cuerpo del alto de su caja, `Tz` para que el ancho del
   * texto coincida con el de la caja, y `Tm` para los giros de 90, 180 y 270°.
   * Un espacio después de cada palabra menos la última, para que la relectura
   * las separe. `fontName` es la clave del recurso `/Font` de la página.
   */
  buildPageOperators(
    words: ReadonlyArray<TextLayerWord>,
    pageHeightPt: number,
    fontName: string,
  ): string {
    let ops = "";
    words.forEach((word, i) => {
      const geometry = textGeometry(word.bbox, pageHeightPt);
      const length = [...word.text].length;
      if (length === 0) return;
      const tz = Math.max(
        MIN_TZ,
        Math.min(MAX_TZ, (100 * geometry.length) / (length * geometry.fontSize)),
      );
      const shown = i === words.length - 1 ? word.text : `${word.text} `;
      const { a, b } = geometry;
      ops +=
        `BT /${fontName} ${formatNumber(geometry.fontSize)} Tf 3 Tr ${formatNumber(tz)} Tz ` +
        `${formatNumber(a)} ${formatNumber(b)} ${formatNumber(-b)} ${formatNumber(a)} ` +
        `${formatNumber(geometry.originX)} ${formatNumber(geometry.originY)} Tm ${this.hexString(shown)} Tj ET\n`;
    });
    return ops;
  }

  /**
   * Escribe los objetos de la fuente. Idempotente: un `save` reintentado
   * reasigna las mismas referencias con el mismo contenido (los CID ya usados
   * no cambian).
   */
  finalize(): void {
    const context = this.context;
    const trueType = buildGlyphlessTrueType();
    context.assign(this.trueTypeRef, context.flateStream(trueType, { Length1: trueType.length }));
    context.assign(
      this.descriptorRef,
      context.obj({
        Type: "FontDescriptor",
        FontName: "GlyphLessFont",
        Flags: 5,
        FontBBox: [0, -200, GLYPH_ADVANCE, 800],
        ItalicAngle: 0,
        Ascent: 800,
        Descent: -200,
        CapHeight: 800,
        StemV: 80,
        FontFile2: this.trueTypeRef,
      }),
    );
    const cidCount = this.codePoints.length + 1;
    const cidToGid = new Uint8Array(cidCount * 2);
    for (let i = 0; i < cidCount; i++) cidToGid[2 * i + 1] = 1; // todos al glifo vacío
    context.assign(this.cidToGidRef, context.flateStream(cidToGid));
    context.assign(
      this.cidFontRef,
      context.obj({
        Type: "Font",
        Subtype: "CIDFontType2",
        BaseFont: "GlyphLessFont",
        CIDSystemInfo: {
          Registry: PDFString.of("Adobe"),
          Ordering: PDFString.of("Identity"),
          Supplement: 0,
        },
        FontDescriptor: this.descriptorRef,
        DW: GLYPH_ADVANCE,
        CIDToGIDMap: this.cidToGidRef,
      }),
    );
    context.assign(
      this.toUnicodeRef,
      context.flateStream(new TextEncoder().encode(this.toUnicodeCMap())),
    );
    context.assign(
      this.fontRef,
      context.obj({
        Type: "Font",
        Subtype: "Type0",
        BaseFont: "GlyphLessFont",
        Encoding: "Identity-H",
        DescendantFonts: [this.cidFontRef],
        ToUnicode: this.toUnicodeRef,
      }),
    );
  }

  private toUnicodeCMap(): string {
    let cmap =
      "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
      "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
      "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n";
    for (let i = 0; i < this.codePoints.length; i += 100) {
      const chunk = this.codePoints.slice(i, i + 100);
      cmap += `${chunk.length} beginbfchar\n`;
      chunk.forEach((codePoint, j) => {
        cmap += `<${hex4(i + j + 1)}> <${utf16Hex(codePoint)}>\n`;
      });
      cmap += "endbfchar\n";
    }
    cmap += "endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n";
    return cmap;
  }
}

interface TextGeometry {
  readonly fontSize: number;
  readonly a: number;
  readonly b: number;
  readonly originX: number;
  readonly originY: number;
  /** El largo de la caja a lo largo del avance del texto. */
  readonly length: number;
}

/** Dónde y cómo se escribe una palabra para que su caja coincida con la de la imagen (marco PDF: `y` hacia arriba). */
function textGeometry(bbox: BoundingBox, pageHeightPt: number): TextGeometry {
  const rotation = bbox.rotation ?? 0;
  const sideways = rotation === 90 || rotation === 270;
  const length = sideways ? bbox.height : bbox.width;
  const thickness = sideways ? bbox.width : bbox.height;
  const fontSize = Math.max(MIN_FONT_SIZE, thickness);
  const descent = BASELINE_FRACTION * thickness;
  const left = bbox.x;
  const right = bbox.x + bbox.width;
  const top = pageHeightPt - bbox.y;
  const bottom = pageHeightPt - (bbox.y + bbox.height);
  let originX: number;
  let originY: number;
  if (rotation === 0) {
    originX = left;
    originY = bottom + descent;
  } else if (rotation === 180) {
    originX = right;
    originY = top - descent;
  } else if (rotation === 90) {
    originX = right - descent;
    originY = bottom;
  } else {
    originX = left + descent;
    originY = top;
  }
  const [a, b] = ADVANCE_DIRECTION[rotation];
  return { fontSize, a, b, originX, originY, length };
}
