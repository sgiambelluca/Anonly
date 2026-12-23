/**
 * Tipografía de un texto de `readLayout` (PDF_Engine.md §6.1, puntos 2 y 6):
 * nombre, estilo y familia; las viñetas de Symbol y Wingdings; y las fuentes que
 * no son texto (códigos de barras, caracteres de uso privado).
 */

export interface FontFacts {
  /** El `BaseFont` real, o vacío si pdf.js no lo dio. */
  readonly name: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** La familia que pdf.js deduce de las marcas de la fuente. */
  readonly fallback: string;
}

export interface FontDescription {
  readonly fontName: string;
  readonly fontFamily: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
}

const SUBSET_PREFIX = /^[A-Z]{6}\+/;
const VENDOR_SUFFIX = /(?:PSMT|PS|MT)$/;
const STYLE_SUFFIX =
  /(?:[-,_ ]+(?:Bold|Italic|Oblique|Regular|Roman|Medium|Light|SemiBold|Semibold|DemiBold|Demi|ExtraBold|Black|Heavy|Book|Thin|It|BoldItalic|BoldOblique|LightItalic)|(?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular))$/i;

function familyNameOf(name: string): string {
  let out = name.replace(SUBSET_PREFIX, "");
  for (;;) {
    const next = out.replace(VENDOR_SUFFIX, "").replace(STYLE_SUFFIX, "");
    if (next === out || next.length === 0) return out;
    out = next;
  }
}

export function describeFont(facts: FontFacts): FontDescription {
  const name = facts.name.replace(SUBSET_PREFIX, "");
  let fontFamily: FontDescription["fontFamily"];
  if (/cour|mono|consol/i.test(name)) fontFamily = "mono";
  else if (/sans|arial|helvetica|calibri|carlito|verdana|tahoma/i.test(name)) fontFamily = "sans";
  else if (/times|roman|georgia|garamond|cambria|caladea|serif|minion|antiqua/i.test(name)) {
    fontFamily = "serif";
  } else if (facts.fallback === "monospace") fontFamily = "mono";
  else fontFamily = facts.fallback === "serif" ? "serif" : "sans";
  return {
    fontName: familyNameOf(facts.name),
    fontFamily,
    bold: facts.bold || /bold|black|heavy|semibold|demi/i.test(name),
    italic: facts.italic || /italic|oblique/i.test(name),
  };
}

const SYMBOL_BULLETS: ReadonlyMap<string, string> = new Map([
  ["\u00b7", "•"],
  ["\uf0b7", "•"],
]);

const WINGDINGS_BULLETS: ReadonlyMap<string, string> = new Map([
  ["\u00a7", "▪"],
  ["\uf0a7", "▪"],
  ["n", "▪"],
  ["\uf06e", "▪"],
  ["l", "•"],
  ["\uf06c", "•"],
  ["\u00fc", "✓"],
  ["\uf0fc", "✓"],
]);

/** El signo Unicode de una viñeta de Symbol o Wingdings; el resto queda igual. */
export function bulletsOf(text: string, fontName: string): string {
  const table = /wingdings/i.test(fontName)
    ? WINGDINGS_BULLETS
    : /symbol/i.test(fontName)
      ? SYMBOL_BULLETS
      : undefined;
  if (table === undefined) return text;
  // Wingdings usa letras como viñetas: solo cuando el texto es la viñeta sola.
  const alone = text.trim().length <= 1;
  return Array.from(text, (ch) => (/[a-z]/i.test(ch) && !alone ? ch : (table.get(ch) ?? ch))).join(
    "",
  );
}

const BARCODE_FONT =
  /bar[-_ ]?code|code[-_ ]?(?:39|93|128)|3[-_ ]?of[-_ ]?9|2[-_ ]?of[-_ ]?5|i2of5|interleaved|ean[-_ ]?(?:8|13)|upc[-_ ]?[ae]\b|pdf417|data[-_ ]?matrix|qr[-_ ]?code|(?:^|[-_ +])qr(?:$|[-_ ])/i;

export function isBarcodeFont(fontName: string): boolean {
  return BARCODE_FONT.test(fontName);
}

export function isMostlyPrivateUse(text: string): boolean {
  let total = 0;
  let privateUse = 0;
  for (const ch of text) {
    if (ch.trim().length === 0) continue;
    total += 1;
    if (/\p{Co}/u.test(ch)) privateUse += 1;
  }
  return total > 0 && privateUse * 2 > total;
}

/** NFC, con las ligaduras abiertas: el texto sale sin normalizar de pdf.js para poder empalmarlo. */
export function cleanText(text: string): string {
  return text.replace(/[\ufb00-\ufb4f]/g, (ch) => ch.normalize("NFKC")).normalize("NFC");
}
