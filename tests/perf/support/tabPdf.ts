import { PDFDocument, StandardFonts } from "pdf-lib";

// Densidades aproximadas de la muestra de referencia. Sin rutas ni texto real.
export const tabProfiles = {
  dense: [360, 3640, 4490, 4700, 4720],
  variable: [20, 100, 330, 5030, 5050],
  long: Array.from({ length: 51 }, (_, i) => (i === 50 ? 850 : 1550 + ((i * 67) % 210))),
  scan: Array.from({ length: 20 }, (_, i) =>
    i === 19 ? 0 : i < 2 ? 940 : 1700 + ((i * 89) % 300),
  ),
};

export function tabText(target: number, i: number): string {
  const words =
    "pago plazo firma actual prueba archivo local entrega recibo copia modelo libro texto informe control fecha sobre entre partes acuerdo monto horario".split(
      " ",
    );

  const phrase =
    words
      .slice(i % words.length)
      .concat(words.slice(0, i % words.length))
      .join(" ") + " ";
  const start = "Registro de prueba " + (i + 1) + ". DNI 34.567.891. Contacto prueba@example.org. ";
  return (start + phrase.repeat(Math.ceil(target / phrase.length))).slice(0, target).trimEnd();
}

export function tabLines(target: number, i: number, prefix = ""): string[] {
  let remaining = tabText(target, i);
  if (prefix && prefix.length < target) {
    remaining = (prefix + " " + remaining).slice(0, target).trimEnd();
  }
  const lines: string[] = [];
  while (remaining) {
    const max = target > 2500 ? 92 : 67;
    const end = remaining.length <= max ? remaining.length : remaining.lastIndexOf(" ", max);
    const line = remaining.slice(0, end);
    if (end < 1) throw new Error("Palabra demasiado larga");
    lines.push(line);
    remaining = remaining.slice(end).trimStart();
  }
  return lines;
}

export async function tabPdf(lengths: number[], prefixes: readonly string[] = []): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [i, target] of lengths.entries()) {
    const page = pdf.addPage([595, 842]);
    const size = target > 2500 ? 9 : 12;
    let y = 795;
    for (const line of tabLines(target, i, prefixes[i])) {
      if (y < 35 || font.widthOfTextAtSize(line, size) > 525)
        throw new Error("Texto fuera de página");
      page.drawText(line, { x: 35, y, font, size });
      y -= size + 3;
    }
  }
  return Buffer.from(await pdf.save());
}
