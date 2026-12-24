import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { readZip } from "../../../packages/anonymization-core/ooxml/src/index.js";
import { officeMime } from "../../fixtures/office.js";

import { expect, openApp } from "./electronApp.js";
import type { E2eFilePayload } from "./fixtures.js";

/** Lo que comparten las pruebas de «Convertir archivos». */

export async function pageTexts(bytes: Uint8Array): Promise<readonly string[]> {
  const pdf = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  try {
    const texts: string[] = [];
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      texts.push(items.map((item) => ("str" in item ? item.str : "")).join(""));
    }
    return texts;
  } finally {
    await pdf.destroy();
  }
}

export async function word(name: string, build: Promise<ArrayBuffer>): Promise<E2eFilePayload> {
  return { name, mimeType: officeMime.docx, buffer: Buffer.from(await build) };
}

export async function pdf(name: string, path: string): Promise<E2eFilePayload> {
  return { name, mimeType: "application/pdf", buffer: await readFile(path) };
}

export async function openConverter(page: Page, files: readonly E2eFilePayload[]): Promise<void> {
  await openApp(page, "networkidle");
  await page.getByRole("button", { name: /^Convertir archivos/ }).click();
  await expect(page.getByRole("heading", { name: "Convertir archivos" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles([...files]);
}

export const panel = (page: Page) => page.getByRole("complementary", { name: "Qué hacer" });
export const button = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true });

/** Un título, un párrafo de dos renglones y una tabla con líneas. */
export async function reportPdf(name = "Informe.pdf"): Promise<E2eFilePayload> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const draw = (text: string, x: number, y: number, size = 11) =>
    page.drawText(text, { x, y, size, font });
  draw("Gastos del trimestre", 60, 770, 20);
  draw("Este informe junta los gastos de la oficina durante los primeros tres meses del", 60, 735);
  draw("periodo y los ordena por rubro.", 60, 720);
  const rows = [
    ["Rubro", "Importe"],
    ["Papel", "1.250,50"],
    ["Correo", "980,00"],
  ];
  rows.forEach(([label = "", amount = ""], index) => {
    draw(label, 66, 673 - index * 20);
    draw(amount, 226, 673 - index * 20);
  });
  for (let row = 0; row <= rows.length; row += 1) {
    const y = 688 - row * 20;
    page.drawLine({ start: { x: 60, y }, end: { x: 380, y }, thickness: 0.75 });
  }
  for (const x of [60, 220, 380]) {
    page.drawLine({ start: { x, y: 688 }, end: { x, y: 628 }, thickness: 0.75 });
  }
  return { name, mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
}

export async function parts(bytes: Uint8Array): Promise<ReadonlyMap<string, string>> {
  const entries = await readZip(Uint8Array.from(bytes).buffer);
  return new Map(entries.map((entry) => [entry.name, new TextDecoder().decode(entry.data)]));
}

/** El texto de un XML: lo que hay entre una etiqueta y la siguiente. */
export const plain = (xml = "") => [...xml.matchAll(/>([^<]*)/g)].map((m) => m[1] ?? "").join("");
