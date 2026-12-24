/**
 * El modelo interno de `core/OOXML.md` §6.9.1: lo que leen los cinco
 * escritores. Las medidas van en puntos, con el origen arriba a la izquierda.
 */

import type { EncodedPageImage } from "@anonly/shared";

import type { Line } from "./lines.js";
import type { Item } from "./page-input.js";

export type FontFamily = "sans" | "serif" | "mono";

export interface TextStyle {
  readonly fontName: string;
  readonly fontFamily: FontFamily;
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly color: string; // "rrggbb"
  readonly stretch: number; // el ancho de sus letras, respecto de la tipografía del Word
}

export interface Span {
  readonly text: string; // puede traer "\t"
  readonly style: TextStyle;
  readonly url?: string;
  readonly pageNumber?: true; // el número de página de un encabezado o pie
}

export type Align = "left" | "center" | "right" | "both";

export interface Paragraph {
  readonly kind: "paragraph";
  readonly spans: ReadonlyArray<Span>;
  readonly align: Align;
  readonly zoneLeft: number; // la caja en la que se alinea: página, columna o celda
  readonly zoneRight: number;
  readonly indent: number; // sangría respecto de zoneLeft
  readonly firstLine: number; // negativa: sangría francesa
  readonly tabs: ReadonlyArray<number>; // posiciones absolutas
  readonly lineHeight: number;
  readonly lineCount: number;
  readonly size: number;
  readonly top: number;
  readonly bottom: number;
  readonly list?: "bullet" | "number";
  readonly heading?: 1 | 2 | 3;
  /** Sus renglones, como en la página; ausente si es uno solo (vale `spans`). */
  readonly lines?: ReadonlyArray<ReadonlyArray<Span>>;
  /** Los renglones de la página de los que salió: ahí están las cajas de sus palabras. */
  readonly source?: ReadonlyArray<Line>;
}

export interface CellBorders {
  readonly top?: string;
  readonly left?: string;
  readonly bottom?: string;
  readonly right?: string;
}

export interface Cell {
  readonly column: number;
  readonly colSpan: number;
  readonly merge: "none" | "start" | "continue"; // unión vertical
  readonly rowSpan: number;
  readonly paragraphs: ReadonlyArray<Paragraph>;
  readonly fill?: string;
  readonly borders: CellBorders;
}

export interface Row {
  readonly height: number;
  readonly cells: ReadonlyArray<Cell>;
}

export interface Table {
  readonly kind: "table";
  readonly edges: ReadonlyArray<number>; // los bordes de las columnas
  readonly rows: ReadonlyArray<Row>;
  readonly top: number;
  readonly bottom: number;
  /** Tiene líneas (paso 5); sin ellas, sus columnas salieron de los huecos (paso 6). */
  readonly ruled?: true;
}

export interface TextColumn {
  readonly left: number;
  readonly right: number;
  readonly paragraphs: ReadonlyArray<Paragraph>;
}

export interface Columns {
  readonly kind: "columns";
  readonly columns: ReadonlyArray<TextColumn>;
  readonly top: number;
  readonly bottom: number;
}

export type Block = Paragraph | Table | Columns;

export interface PlacedImage {
  readonly x: number; // la caja que ocupa en la página
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number; // giro que hay que darle a los píxeles, en grados
  readonly image: EncodedPageImage;
}

/** Un texto con lugar propio: girado, o pegado al borde de abajo de la hoja. */
export interface PlacedText {
  readonly centerX: number;
  readonly centerY: number;
  readonly length: number; // el ancho sin girar
  readonly thickness: number;
  readonly angle: number; // 0 es horizontal
  readonly spans: ReadonlyArray<Span>;
  readonly source?: ReadonlyArray<Line>;
}

export interface PlacedFill {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
}

/** Un trazo que no es de una tabla ni un subrayado: va dibujado. */
export interface PlacedRule {
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly horizontal: boolean;
  readonly width: number;
  readonly color: string;
}

export interface PageModel {
  readonly width: number;
  readonly height: number;
  readonly blocks: ReadonlyArray<Block>;
  readonly images: ReadonlyArray<PlacedImage>;
  readonly texts: ReadonlyArray<PlacedText>;
  readonly rules: ReadonlyArray<PlacedRule>;
  readonly tableRules: ReadonlyArray<PlacedRule>; // los de las tablas sin líneas: el Word los pone como bordes
  readonly fills: ReadonlyArray<PlacedFill>; // los que no son el fondo de una celda con líneas
  readonly hasRunningText: boolean; // la página tenía su encabezado o pie
  // Las 1 o 2 palabras de una página que quedó como imagen: el Word ya las muestra ahí.
  readonly inImage?: Span;
  readonly inImageSource?: ReadonlyArray<Item>;
}

export interface DocumentModel {
  readonly pages: ReadonlyArray<PageModel>;
  readonly header: ReadonlyArray<Paragraph>;
  readonly footer: ReadonlyArray<Paragraph>;
  readonly firstPageNumber?: number; // el número que muestra la primera hoja
}
