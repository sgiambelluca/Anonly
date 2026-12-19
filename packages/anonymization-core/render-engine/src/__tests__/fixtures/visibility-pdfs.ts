/**
 * PDF sintéticos de las páginas trampa de la prueba de visibilidad (ADR-244 §3),
 * armados a mano (sin librerías de PDF): una página de 200×100 pt por trampa, con
 * texto en Courier de 14 pt (avance de 8,4 pt por carácter). Las cajas de las
 * palabras son las que un lector les daría: del ancho exacto del texto y de 14 pt de alto.
 */
import type { Word } from "@anonly/shared";

export const PAGE_W = 200;
export const PAGE_H = 100;
const SIZE = 14;
const ADVANCE = 0.6 * SIZE;

/** Texto en Courier con la línea de base en `baseline` (marco PDF, `y` hacia arriba). */
export function text(x: number, baseline: number, value: string, prefix = ""): string {
  return `BT ${prefix} /F1 ${SIZE} Tf ${x} ${baseline} Td (${value}) Tj ET\n`;
}

/** La caja de ese texto en el marco de la página (`y` hacia abajo). */
export function box(x: number, baseline: number, value: string): Word["bbox"] {
  return { x, y: PAGE_H - (baseline + 11), width: value.length * ADVANCE, height: SIZE };
}

export function word(
  value: string,
  bbox: Word["bbox"],
  source: "pdf" | "ocr" = "pdf",
  pageIndex = 0,
): Word {
  return { text: value, bbox, pageIndex, confidence: 1, source };
}

/** Un PDF de varias páginas con los contenidos dados. */
export function buildPdf(contents: ReadonlyArray<string>): ArrayBuffer {
  const objects: string[] = [];
  const kids = contents.map((_content, i) => `${4 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${contents.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>");
  contents.forEach((content, i) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${5 + i * 2} 0 R ` +
        "/Resources << /Font << /F1 3 0 R >> /ExtGState << /G0 << /ca 0 /CA 0 >> >> >> >>",
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  });
  let out = "%PDF-1.7\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = Uint8Array.from(out, (char) => char.charCodeAt(0) & 255);
  return bytes.buffer;
}

const BLACK_BOX = "0 g 5 55 100 25 re f\n";
const GRAY_IMAGE = "q 100 0 0 25 5 55 cm\nBI /W 1 /H 1 /CS /G /BPC 8 ID \x80\nEI Q\n";

/** Las trampas: cada una es una página y la palabra que no tiene que pasar. */
export const TRAPS = {
  visible: { content: text(10, 70, "HELLO"), word: word("HELLO", box(10, 70, "HELLO")), passes: true },
  blackBox: { content: text(10, 70, "HELLO") + BLACK_BOX, word: word("HELLO", box(10, 70, "HELLO")), passes: false },
  whiteOnWhite: { content: `1 g\n${text(10, 70, "HELLO")}`, word: word("HELLO", box(10, 70, "HELLO")), passes: false },
  opacityZero: { content: `/G0 gs\n${text(10, 70, "HELLO")}`, word: word("HELLO", box(10, 70, "HELLO")), passes: false },
  underImage: { content: text(10, 70, "HELLO") + GRAY_IMAGE, word: word("HELLO", box(10, 70, "HELLO")), passes: false },
  invisibleMode: { content: text(10, 70, "HELLO", "3 Tr"), word: word("HELLO", box(10, 70, "HELLO")), passes: false },
  clipped: { content: `q 150 5 40 20 re W n\n${text(10, 70, "HELLO")}Q\n`, word: word("HELLO", box(10, 70, "HELLO")), passes: false },
  tiny: {
    content: `BT /F1 0.1 Tf 10 70 Td (HELLO) Tj ET\n`,
    word: word("HELLO", { x: 10, y: 29, width: 3, height: 0.1 }),
    passes: false,
  },
} as const;
