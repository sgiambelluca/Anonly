/** Qué celdas son números y con qué separador (§6.9.3). */

export type DecimalSeparator = "," | ".";

export interface NumberValue {
  readonly value: number;
  readonly format: string; // el código de formato de Excel
}

const CURRENCY = "US\\$|U\\$S|USD|ARS|\\$|€|£";
const NUMBER = new RegExp(
  `^(\\()?\\s*([+-])?\\s*(${CURRENCY})?\\s*([+-])?\\s*(\\d[\\d.,]*)\\s*(%|${CURRENCY})?\\s*(\\))?$`,
);
const MAX_DIGITS = 15; // Excel no guarda más
const IDENTIFIER_HEADER = /\b(d\.?n\.?i|c\.?u\.?i\.?[tl]|documento)\b/i;
/** Un DNI con puntos: sin decimales ni moneda no se distingue de un importe. */
const DOTTED_DNI = /^\d{1,2}\.\d{3}\.\d{3}$/;

export function isIdentifierHeader(text: string): boolean {
  return IDENTIFIER_HEADER.test(text);
}

function isCuit(digits: string): boolean {
  if (!/^(20|23|24|27|30|33|34)\d{9}$/.test(digits)) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0);
  const check = (11 - (sum % 11)) % 11;
  return check === Number(digits[10]);
}

/** El decimal que delatan las celdas que no dejan duda; si ninguna, la coma. */
export function decimalSeparator(cells: Iterable<string>): DecimalSeparator {
  const votes = { ",": 0, ".": 0 };
  for (const cell of cells) {
    const digits = NUMBER.exec(cell.trim())?.[5];
    if (!digits) continue;
    const marks = digits.match(/[.,]/g);
    if (!marks) continue;
    const last = marks[marks.length - 1] === "." ? "." : ",";
    const other = last === "." ? "," : ".";
    if (marks.some((m) => m !== last)) votes[last] += 1;
    else if (marks.length > 1) votes[other] += 1;
    else if (digits.length - digits.indexOf(last) - 1 !== 3) votes[last] += 1;
  }
  return votes["."] > votes[","] ? "." : ",";
}

function formatOf(decimals: number, grouped: boolean, parens: boolean, suffix: string): string {
  const base = (grouped ? "#,##0" : "0") + (decimals > 0 ? `.${"0".repeat(decimals)}` : "");
  const positive = suffix === "%" ? `${base}%` : suffix ? `"${suffix}" ${base}` : base;
  return parens ? `${positive};(${positive})` : positive;
}

export function parseNumber(text: string, decimal: DecimalSeparator): NumberValue | undefined {
  const trimmed = text.trim();
  // Como un teléfono: el «+» se perdería.
  if (trimmed.startsWith("+")) return undefined;
  const match = NUMBER.exec(trimmed);
  if (!match) return undefined;
  const [, open, sign1, before, sign2, digits = "", after, close] = match;
  if (!open !== !close || (sign1 && sign2) || (before && after)) return undefined;
  const thousands = decimal === "," ? "\\." : ",";
  const shape = new RegExp(`^(\\d+|\\d{1,3}(?:${thousands}\\d{3})+)(?:\\${decimal}(\\d+))?$`);
  const parts = shape.exec(digits);
  if (!parts) return undefined;
  const [, integer = "", fraction = ""] = parts;
  const whole = integer.replace(/[.,]/g, "");
  if (whole.length > 1 && whole.startsWith("0")) return undefined;
  if (whole.length + fraction.length > MAX_DIGITS) return undefined;
  const bare = !open && !sign1 && !sign2 && !before && !after && !fraction;
  if (bare && (DOTTED_DNI.test(digits) || isCuit(whole))) return undefined;
  const percent = after === "%";
  const magnitude = Number(`${whole}.${fraction || "0"}`);
  const negative = Boolean(open) || sign1 === "-" || sign2 === "-";
  return {
    value: (negative ? -magnitude : magnitude) / (percent ? 100 : 1),
    format: formatOf(
      fraction.length,
      whole !== integer,
      Boolean(open),
      percent ? "%" : (before ?? after ?? ""),
    ),
  };
}
