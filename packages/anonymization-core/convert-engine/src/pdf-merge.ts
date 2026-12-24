/**
 * Suma las páginas extra de un Word al final de una copia del PDF intermedio
 * (`core/Convert_Engine.md` §6.7, paso 3; ADR-243 §4): `copyPages` con
 * `@cantoo/pdf-lib`. No trae el `Info` del PDF chico ni sus anotaciones.
 */

import { PDFDocument } from "@cantoo/pdf-lib";

import { cutLayersOff } from "./pdf-clean-tool.js";

export async function countPdfPages(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPageCount();
}

export async function appendPdfPages(base: Uint8Array, extra: Uint8Array): Promise<Uint8Array> {
  const target = await PDFDocument.load(base, { updateMetadata: false });
  const source = await PDFDocument.load(extra, { updateMetadata: false });
  await cutLayersOff(source, "merge");
  const pages = await target.copyPages(source, source.getPageIndices());
  for (const page of pages) target.addPage(page);
  return target.save({ useObjectStreams: false });
}
