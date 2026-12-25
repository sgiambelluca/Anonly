/** Arma el PDF de un documento del corpus y calcula dónde cae cada dato marcado. */
import { EntityType, type BoundingBox } from "@anonly/shared";
import { PDFDocument, StandardFonts } from "pdf-lib";

import type { CorpusDocument } from "./corpus.js";

const TYPE_BY_MARK: Readonly<Record<string, EntityType>> = {
  P: EntityType.Person,
  O: EntityType.Organization,
  A: EntityType.Address,
  N: EntityType.DNI,
  U: EntityType.CUIT,
  T: EntityType.Phone,
  F: EntityType.Date,
  M: EntityType.License,
  E: EntityType.Email,
  L: EntityType.Plate,
};

export interface LabeledSpan {
  readonly type: EntityType;
  readonly value: string;
  readonly pageIndex: number;
  /** En puntos, con el origen arriba a la izquierda, como `Occurrence.bbox`. */
  readonly box: Pick<BoundingBox, "x" | "y" | "width" | "height">;
}

const PAGE = { width: 595, height: 842 } as const;
const MARGIN = 60;
const FONT_SIZE = 11;
const LINE_HEIGHT = 20;
const MARK = /\[\[([A-Z]):([^\]]+)\]\]/g;

export async function layoutDocument(
  document: CorpusDocument,
): Promise<{ readonly pdf: Uint8Array; readonly spans: ReadonlyArray<LabeledSpan> }> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const widthOf = (text: string): number => font.widthOfTextAtSize(text, FONT_SIZE);
  const spans: LabeledSpan[] = [];

  document.pages.forEach((text, pageIndex) => {
    const page = pdf.addPage([PAGE.width, PAGE.height]);
    text.split("\n").forEach((line, row) => {
      const baseline = MARGIN + row * LINE_HEIGHT;
      let plain = "";
      let end = 0;
      for (const match of line.matchAll(MARK)) {
        plain += line.slice(end, match.index);
        const [whole, mark = "", value = ""] = match;
        const type = TYPE_BY_MARK[mark];
        if (type === undefined) throw new Error(`Marca desconocida en ${document.id}: ${mark}`);
        const box = {
          x: MARGIN + widthOf(plain),
          y: baseline - FONT_SIZE,
          width: widthOf(value),
          height: FONT_SIZE * 1.3,
        };
        spans.push({ type, value, pageIndex, box });
        plain += value;
        end = match.index + whole.length;
      }
      plain += line.slice(end);
      page.drawText(plain, { x: MARGIN, y: PAGE.height - baseline, size: FONT_SIZE, font });
    });
  });
  return { pdf: await pdf.save(), spans };
}
