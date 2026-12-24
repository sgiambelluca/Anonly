/**
 * La letra y el color de lo que se escribe encima de una página (`Contracts.md`
 * §3.6). Lo comparten las marcas (`pdf-marks.ts`) y completar (`pdf-fill.ts`).
 */

import type { PdfFontFamily } from "@anonly/shared";
import { rgb, StandardFonts, type Color, type PDFFont } from "@cantoo/pdf-lib";

const FAMILIES: Readonly<Record<PdfFontFamily, readonly [StandardFonts, StandardFonts]>> = {
  helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  courier: [StandardFonts.Courier, StandardFonts.CourierBold],
};

/** Las letras que todo lector de PDF ya trae: no se incrusta ninguna. */
export const standardFont = (family: PdfFontFamily, bold: boolean): StandardFonts =>
  FAMILIES[family][bold ? 1 : 0];

/**
 * Dónde cae la línea de base en un renglón de 1,2, como parte del cuerpo: el
 * mismo lugar en que la dibuja la pantalla, que centra cada letra en su renglón.
 */
export const BASELINE: Readonly<Record<PdfFontFamily, number>> = {
  helvetica: 0.95,
  times: 0.94,
  courier: 0.87,
};

export const isFontFamily = (value: unknown): boolean =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(FAMILIES, value);

export const isHexColor = (value: unknown): boolean =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/** De `#rrggbb`, ya comprobado. */
export function colorOfHex(hex: string): Color {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return rgb(r, g, b);
}

/**
 * ¿Se puede escribir? Las estándar solo tienen WinAnsi, y la librería pone «?»
 * sin avisar: hay que preguntar antes. Los saltos y la tabulación pasan, porque
 * quien escribe los separa antes.
 */
export function writableBy(font: PDFFont): (text: string) => boolean {
  const glyphs = new Set(font.getCharacterSet());
  return (text) =>
    Array.from(text).every((char) => /[\n\r\t]/.test(char) || glyphs.has(char.codePointAt(0) ?? 0));
}
