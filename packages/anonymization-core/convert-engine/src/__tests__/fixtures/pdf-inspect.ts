/** Mirar adentro de un PDF que salió: su contenido y dónde cae cada texto. */

import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFRawStream,
  type PDFPage,
} from "@cantoo/pdf-lib";

export const latin1 = (data: Uint8Array): string => Buffer.from(data).toString("latin1");

export const load = (pdf: ArrayBuffer, password?: string): Promise<PDFDocument> =>
  PDFDocument.load(pdf, {
    updateMetadata: false,
    ...(password === undefined ? {} : { password }),
  });

export function contentOf(page: PDFPage): string {
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((_, i) => contents.lookup(i))
      : [contents];
  return streams
    .map((s) => (s instanceof PDFRawStream ? latin1(decodePDFRawStream(s).decode()) : ""))
    .join("\n");
}

type Matrix = readonly [number, number, number, number, number, number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** Dónde empieza cada texto, en el espacio del PDF. */
export function textOrigins(content: string): ReadonlyArray<readonly [number, number]> {
  const origins: Array<readonly [number, number]> = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  let numbers: number[] = [];
  const operands = (): Matrix => {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = numbers.slice(-6);
    return [a, b, c, d, e, f];
  };
  for (const token of content.split(/\s+/)) {
    if (token !== "" && !Number.isNaN(Number(token))) {
      numbers.push(Number(token));
      continue;
    }
    if (token === "q") stack.push(ctm);
    else if (token === "Q") ctm = stack.pop() ?? ctm;
    else if (token === "cm") ctm = multiply(operands(), ctm);
    else if (token === "Tm") {
      const tm = multiply(operands(), ctm);
      origins.push([Math.round(tm[4] * 10) / 10, Math.round(tm[5] * 10) / 10]);
    }
    numbers = [];
  }
  return origins;
}
