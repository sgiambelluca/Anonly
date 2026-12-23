/**
 * PDF armados a mano para `readLayout`: el test escribe el content stream y los
 * objetos tal como van al archivo (modo de dibujo, recorte, Form XObjects,
 * anotaciones), que es lo que ningún generador de alto nivel deja controlar.
 */
export interface LayoutPdfPage {
  readonly content: string;
  readonly rotate?: number;
  /** Cuerpos de los diccionarios de anotación, sin `<< >>`. */
  readonly annots?: ReadonlyArray<string>;
  /** Entradas extra de `/Resources`, como `/XObject << /Im 9 0 R >>`. */
  readonly resources?: string;
}

/** Fuentes disponibles en toda página. */
const FONTS: ReadonlyArray<readonly [string, string]> = [
  ["F1", "/BaseFont /Helvetica"],
  ["F2", "/BaseFont /Times-BoldItalic"],
  ["F3", "/BaseFont /Courier"],
  ["F4", "/BaseFont /Symbol"],
];

export class LayoutPdf {
  private readonly objects: string[] = [];
  /** Las fuentes son los primeros objetos (`3 0 R` es F1): un Form las puede citar. */
  private readonly fonts = FONTS.map(
    ([name, base]) => `/${name} ${this.add(`<< /Type /Font /Subtype /Type1 ${base} >>`)}`,
  ).join(" ");

  /** Agrega un objeto y devuelve su referencia (`"7 0 R"`). */
  add(body: string): string {
    this.objects.push(body);
    return `${this.objects.length + 2} 0 R`;
  }

  stream(dictionary: string, data: string): string {
    return this.add(`<< ${dictionary} /Length ${data.length} >>\nstream\n${data}\nendstream`);
  }

  /** Una imagen RGB de 8 bits; `pixels` son los bytes como caracteres latin1. */
  image(width: number, height: number, pixels: string, extra = ""): string {
    return this.stream(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 ${extra}`,
      pixels,
    );
  }

  build(pages: ReadonlyArray<LayoutPdfPage>, catalog = "", trailer = ""): ArrayBuffer {
    const kids = pages.map((page) => {
      const contents = this.stream("", page.content);
      const annots = (page.annots ?? []).map((body) => this.add(`<< /Type /Annot ${body} >>`));
      const extra = page.resources ?? "";
      const resources = extra.includes("/Font") ? extra : `/Font << ${this.fonts} >> ${extra}`;
      return this.add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << ${resources} >> ` +
          `/Contents ${contents}${page.rotate ? ` /Rotate ${page.rotate}` : ""}` +
          `${annots.length > 0 ? ` /Annots [${annots.join(" ")}]` : ""} >>`,
      );
    });
    const all = [
      `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
      `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`,
      ...this.objects,
    ];
    let pdf = "%PDF-1.7\n";
    const offsets = all.map((body, i) => {
      const offset = pdf.length;
      pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return offset;
    });
    const xref = pdf.length;
    pdf +=
      `xref\n0 ${all.length + 1}\n0000000000 65535 f \n` +
      offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
      `trailer\n<< /Size ${all.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF`;
    const bytes = Buffer.from(pdf, "latin1");
    const out = new ArrayBuffer(bytes.length);
    new Uint8Array(out).set(bytes);
    return out;
  }
}

/** Un documento de una sola página con un content stream. */
export function onePage(content: string, page: Omit<LayoutPdfPage, "content"> = {}): ArrayBuffer {
  return new LayoutPdf().build([{ content, ...page }]);
}

/** `text` escrito en `(x, y)` de PDF con la fuente y el cuerpo dados. */
export function textAt(x: number, y: number, text: string, font = "F1", size = 12): string {
  return `BT /${font} ${size} Tf ${x} ${y} Td (${text}) Tj ET`;
}
