/**
 * @anonly/regex-engine — Guarda de contexto (ADR-275 §1).
 *
 * Fuente de verdad: docs/adr/ADR-275-Montos-Y-Leyes-No-Son-Datos-Y-Mas-Formas-
 * De-Escribir-Uno.md §1. Corre junto a la guarda de corrida y mira el texto
 * pegado al match. Solo alcanza a los formatos base `dni-ar` y `plate-vieja-ar`:
 * un formato del usuario, o su copia de uno de estos, lleva otro id y no pasa
 * por acá. No es parte del patrón.
 */

import { DNI_LABEL_SOURCE } from "./patterns/default-ar.js";

/* Alcanza para el rótulo más largo y el carácter anterior a él. */
const DNI_WINDOW_BEFORE = 40;
const WINDOW_AFTER = 16;

const CURRENCY_BEFORE_RE = /(?:\$|€|U\$S|(?<![\p{L}\p{N}])(?:ARS|USD))\s{0,3}$/u;
const DNI_LABEL_BEFORE_RE = new RegExp(`(?:${DNI_LABEL_SOURCE})$`, "u");
/* Decimales con coma, o la moneda escrita después. */
const AMOUNT_AFTER_RE = /^(?:,\d{1,2}(?!\d)|\s{0,3}(?:pesos|d[oó]lares|euros)(?!\p{L}))/iu;

/* Abreviaturas de norma o de escrito que tienen la forma de las letras de una patente. */
const CITATION_LETTERS: ReadonlySet<string> = new Set([
  "LEY",
  "ART",
  "LCT",
  "LRT",
  "DEC",
  "DTO",
  "RES",
  "INC",
  "CAP",
  "CCC",
  "CPC",
  "CPP",
  "EXP",
  "PAG",
  "NRO",
  "TEL",
  "INT",
]);
const PLATE_WINDOW_BEFORE = 30;
const PLATE_CUE_RE = /(?<![\p{L}\p{N}])(?:dominio|patente|chapa)/iu;

function textBefore(text: string, startIndex: number, length: number): string {
  return text.slice(Math.max(0, startIndex - length), startIndex);
}

/* La moneda delante gana siempre; lo de después no cuenta si delante hay un rótulo de DNI. */
function isAmountOfMoney(text: string, startIndex: number, endIndexExclusive: number): boolean {
  const before = textBefore(text, startIndex, DNI_WINDOW_BEFORE);
  if (CURRENCY_BEFORE_RE.test(before)) return true;
  if (DNI_LABEL_BEFORE_RE.test(before)) return false;
  return AMOUNT_AFTER_RE.test(text.slice(endIndexExclusive, endIndexExclusive + WINDOW_AFTER));
}

function isCitation(text: string, startIndex: number): boolean {
  if (!CITATION_LETTERS.has(text.slice(startIndex, startIndex + 3))) return false;
  return !PLATE_CUE_RE.test(textBefore(text, startIndex, PLATE_WINDOW_BEFORE));
}

/** `true` si el match hay que conservarlo. */
export function passesContextGuard(
  text: string,
  startIndex: number,
  endIndexExclusive: number,
  formatId: string,
): boolean {
  if (formatId === "dni-ar") return !isAmountOfMoney(text, startIndex, endIndexExclusive);
  if (formatId === "plate-vieja-ar") return !isCitation(text, startIndex);
  return true;
}
