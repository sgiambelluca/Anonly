/**
 * Una relectura del PDF exportado con pdfjs **real**, para los tests del PDF con
 * texto (ADR-244 §7). Es el doble de `ExportedPdfReader` que en producción
 * implementa el Orchestrator con el PDF Engine: acá el Export Engine no puede
 * importar otro motor (P-2), así que se arma una versión mínima sobre pdfjs, con
 * la geometría exacta de la capa que escribe el ExportWorker (una palabra por
 * objeto de texto, línea de base a un quinto del cuerpo, ascenso de cuatro
 * quintos), y devuelve las palabras en el marco de `03_Data_Model.md` §6.
 *
 * Es el único archivo de este paquete que importa `pdfjs-dist`, y solo desde
 * `__tests__`: el motor no lo tiene (Export_Engine.md §5).
 */
import type { ExportedPdfReader, Word } from "@anonly/shared";
import { getDocument } from "pdfjs-dist";

/** El cuerpo de la fuente de la capa llega a un quinto bajo la línea de base y a cuatro quintos sobre ella. */
const DESCENT = 0.2;
const ASCENT = 0.8;

interface TextItemLike {
  readonly str: string;
  readonly transform: ReadonlyArray<number>;
  readonly width: number;
}

function textItemOf(item: unknown): TextItemLike | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  const str: unknown = Reflect.get(item, "str");
  const rawTransform: unknown = Reflect.get(item, "transform");
  const width: unknown = Reflect.get(item, "width");
  if (typeof str !== "string" || typeof width !== "number" || !Array.isArray(rawTransform)) {
    return undefined;
  }
  const values: unknown[] = rawTransform;
  const transform = values.filter((value): value is number => typeof value === "number");
  return transform.length === 6 ? { str, transform, width } : undefined;
}

function rotationOf(dx: number, dy: number): 0 | 90 | 180 | 270 {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 0 : 180;
  return dy >= 0 ? 90 : 270;
}

export function createPdfjsReader(): ExportedPdfReader {
  return {
    async readText(buffer, abortSignal) {
      const pdf = await getDocument({
        data: new Uint8Array(buffer.slice(0)),
        useSystemFonts: false,
        verbosity: 0,
      }).promise;
      try {
        const pages: Word[][] = [];
        for (let index = 0; index < pdf.numPages; index++) {
          if (abortSignal.aborted) throw new Error("aborted");
          const page = await pdf.getPage(index + 1);
          const pageHeight = page.getViewport({ scale: 1 }).height;
          const content = await page.getTextContent();
          const words: Word[] = [];
          for (const entry of content.items) {
            const item = textItemOf(entry);
            if (item === undefined) continue;
            const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform;
            const horizontalScale = Math.hypot(a, b) || 1;
            const fontSize = Math.hypot(c, d);
            const dx = a / horizontalScale;
            const dy = b / horizontalScale;
            const characters = [...item.str];
            if (characters.length === 0) continue;
            const advance = item.width / characters.length;
            const rotation = rotationOf(dx, dy);
            let start = 0;
            for (const token of item.str.split(/(\s+)/)) {
              const length = [...token].length;
              if (token.trim().length > 0) {
                const fromX = e + dx * advance * start;
                const fromY = f + dy * advance * start;
                const toX = fromX + dx * advance * length;
                const toY = fromY + dy * advance * length;
                const normalX = -dy;
                const normalY = dx;
                const xs = [
                  fromX - normalX * DESCENT * fontSize,
                  fromX + normalX * ASCENT * fontSize,
                  toX - normalX * DESCENT * fontSize,
                  toX + normalX * ASCENT * fontSize,
                ];
                const ys = [
                  fromY - normalY * DESCENT * fontSize,
                  fromY + normalY * ASCENT * fontSize,
                  toY - normalY * DESCENT * fontSize,
                  toY + normalY * ASCENT * fontSize,
                ];
                const minX = Math.min(...xs);
                const maxX = Math.max(...xs);
                const minYPdf = Math.min(...ys);
                const maxYPdf = Math.max(...ys);
                words.push({
                  text: token,
                  bbox: {
                    x: minX,
                    y: pageHeight - maxYPdf,
                    width: maxX - minX,
                    height: maxYPdf - minYPdf,
                    ...(rotation !== 0 ? { rotation } : {}),
                  },
                  pageIndex: index,
                  confidence: 1,
                  source: "pdf",
                });
              }
              start += length;
            }
          }
          pages.push(words);
        }
        return pages;
      } finally {
        void pdf.destroy();
      }
    },
  };
}
