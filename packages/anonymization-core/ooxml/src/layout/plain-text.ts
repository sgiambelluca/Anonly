/** El texto sin formato (§6.9.4). */

import type { LayoutPage } from "@anonly/shared";

import type { Table } from "./model.js";
import { readBlocks } from "./read-blocks.js";
import { textBlocks } from "./text-flow.js";
import { paragraphText } from "./xlsx-tables.js";

function table(block: Table): string {
  const columns = block.edges.length - 1;
  return block.rows
    .map((row) => {
      const cells = Array.from({ length: columns }, () => "");
      for (const cell of row.cells) {
        if (cell.merge !== "continue") {
          cells[cell.column] = cell.paragraphs.map(paragraphText).join(" ");
        }
      }
      return cells.join("\t");
    })
    .join("\r\n");
}

export function buildTextFromPages(pages: ReadonlyArray<LayoutPage>): string {
  const out = textBlocks(readBlocks(pages))
    .map((block) => (block.kind === "table" ? table(block) : paragraphText(block)))
    .filter((text) => text.trim().length > 0)
    .join("\r\n\r\n");
  return out ? `${out}\r\n` : "";
}
