/** El Markdown (§6.9.4). */

import type { LayoutPage } from "@anonly/shared";

import type { Paragraph, Span, Table } from "./model.js";
import { readBlocks } from "./read-blocks.js";
import { textBlocks } from "./text-flow.js";

/** Los signos que cambiarían el texto en cualquier lugar del renglón. */
function escapeInline(text: string): string {
  return text.replace(/[\\`*_[\]<>|~]|&(?=#?\w+;)/g, "\\$&");
}

/** Los que solo lo cambian al principio. */
function escapeStart(text: string): string {
  return text.replace(/^([#+=-])/, "\\$1").replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
}

function marked(span: Span, plain: boolean): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(span.text);
  const [, lead = "", body = "", tail = ""] = match ?? [];
  if (!body) return span.text;
  let out = escapeInline(body);
  if (!plain) {
    const mark = (span.style.bold ? "**" : "") + (span.style.italic ? "*" : "");
    out = `${mark}${out}${[...mark].reverse().join("")}`;
  }
  if (span.url) {
    const url = span.url.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    out = `[${out}](${url})`;
  }
  return `${lead}${out}${tail}`;
}

/** Los tramos vecinos de igual marca se juntan, para no abrir y cerrar de más. */
function inline(spans: ReadonlyArray<Span>, plain: boolean): string {
  const joined: Span[] = [];
  for (const span of spans) {
    const last = joined[joined.length - 1];
    if (
      last &&
      last.url === span.url &&
      last.style.bold === span.style.bold &&
      last.style.italic === span.style.italic
    ) {
      joined[joined.length - 1] = { ...last, text: last.text + span.text };
    } else joined.push(span);
  }
  return joined
    .map((s) => marked(s, plain))
    .join("")
    .trim();
}

/** El párrafo sin su viñeta o su número, que Markdown escribe a su manera. */
function withoutMarker(spans: ReadonlyArray<Span>, marker: RegExp): Span[] {
  return spans.map((span, i) =>
    i === 0 ? { ...span, text: span.text.replace(marker, "") } : span,
  );
}

function paragraph(block: Paragraph): string {
  if (block.heading) return `${"#".repeat(block.heading)} ${inline(block.spans, true)}`;
  if (block.list === "bullet") {
    return `- ${inline(withoutMarker(block.spans, /^[•▪◦‣✓●■□·*–—-]\s*/), false)}`;
  }
  const number = /^(\d{1,3})[.)]\s*/.exec(block.spans[0]?.text ?? "");
  if (block.list === "number" && number) {
    return `${number[1]}. ${inline(withoutMarker(block.spans, /^\d{1,3}[.)]\s*/), false)}`;
  }
  return escapeStart(inline(block.spans, false));
}

function table(block: Table): string {
  const columns = block.edges.length - 1;
  const rows = block.rows.map((row) => {
    const cells = Array.from({ length: columns }, () => "");
    for (const cell of row.cells) {
      if (cell.merge === "continue") continue;
      cells[cell.column] = cell.paragraphs.map((p) => inline(p.spans, false)).join(" ");
    }
    return `| ${cells.join(" | ")} |`;
  });
  rows.splice(1, 0, `|${" --- |".repeat(columns)}`);
  return rows.join("\n");
}

export function buildMarkdownFromPages(pages: ReadonlyArray<LayoutPage>): string {
  const blocks = textBlocks(readBlocks(pages)).map((block) =>
    block.kind === "table" ? table(block) : paragraph(block),
  );
  const out = blocks.filter((b) => b.length > 0).join("\n\n");
  return out ? `${out}\n` : "";
}
