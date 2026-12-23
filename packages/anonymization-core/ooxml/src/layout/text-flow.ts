/** El orden de lectura que comparten el Markdown y el texto (§6.9.4). */

import type { Block, DocumentModel, Paragraph, Span, Table } from "./model.js";

export type TextBlock = Paragraph | Table;

/** El encabezado o el pie, sin el número de página; vacío si no queda texto. */
function runningParagraphs(paragraphs: ReadonlyArray<Paragraph>): Paragraph[] {
  return paragraphs.flatMap((paragraph) => {
    const spans: Span[] = [];
    for (const span of paragraph.spans) {
      if (span.pageNumber) continue;
      // Sin el número, no quedan dos espacios seguidos.
      const doubled = /\s$/.test(spans[spans.length - 1]?.text ?? "");
      spans.push(doubled ? { ...span, text: span.text.replace(/^\s+/, "") } : span);
    }
    const text = spans.map((s) => s.text).join("");
    return /[\p{L}\p{N}]/u.test(text) ? [{ ...paragraph, spans }] : [];
  });
}

function flat(block: Block): ReadonlyArray<TextBlock> {
  return block.kind === "columns" ? block.columns.flatMap((c) => c.paragraphs) : [block];
}

/** Un texto girado o dentro de una imagen, como un párrafo aparte al final de su página. */
function loose(span: Span): Paragraph {
  return {
    kind: "paragraph",
    spans: [span],
    align: "left",
    zoneLeft: 0,
    zoneRight: 0,
    indent: 0,
    firstLine: 0,
    tabs: [],
    lineHeight: span.style.size,
    lineCount: 1,
    size: span.style.size,
    top: 0,
    bottom: 0,
  };
}

export function textBlocks(model: DocumentModel): TextBlock[] {
  return [
    ...runningParagraphs(model.header),
    ...model.pages.flatMap((page) => [
      ...page.blocks.flatMap(flat),
      ...page.rotated.map((r) => loose(r.span)),
      ...(page.inImage === undefined ? [] : [loose(page.inImage)]),
    ]),
    ...runningParagraphs(model.footer),
  ];
}
