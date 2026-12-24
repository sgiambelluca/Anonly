import type { Page, ElectronApplication } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { DNI } from "../../fixtures/office.js";

import { captureDownload, expect } from "./electronApp.js";
import { auditPdfWithIndependentOcr } from "./exportVerificationOcr.js";
import type { E2eFilePayload } from "./fixtures.js";

type Output = "Word limpio" | "PDF de imagen" | "PDF con texto";

/** ADR-247 §5. El tipo de salida se elige como en la app y se auditan los bytes descargados. */
export async function exportRedacted(
  page: Page,
  app: ElectronApplication,
  file: E2eFilePayload,
  output: Output,
  path: string,
  { pages = 1, scannerLayer = false } = {},
): Promise<Buffer> {
  await page.locator('input[type="file"]').setInputFiles(file);
  const group = page.getByRole("treeitem", { name: new RegExp(DNI.replaceAll(".", "\\.")) });
  const failure = page
    .getByRole("alert")
    .filter({ has: page.getByRole("button", { name: "El análisis falló" }) });
  await expect(group.or(failure).first()).toBeVisible({ timeout: 120_000 });
  await expect(failure).toHaveCount(0);
  await expect(group.first()).toBeVisible();
  const button = page.getByRole("button", { name: "Exportar", exact: true });
  await expect(button).toBeVisible({ timeout: 120_000 });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
  const select = dialog.getByRole("combobox", { name: "Salida" });
  const initial = file.name.endsWith(".docx") ? "Word limpio" : "PDF de imagen";
  await expect(select).toContainText(initial);
  if (scannerLayer) {
    await expect(dialog.getByText(/1 página se leyó con el texto del escáner/)).toBeVisible();
  }
  if (initial !== output) {
    await select.click();
    await page.getByRole("option", { name: new RegExp(output) }).click();
    await expect(select).toContainText(output);
  }
  if (output === "PDF con texto" && scannerLayer) {
    await expect(dialog.getByText(/1 página va a salir sin texto/)).toBeVisible();
    await expect(dialog.getByText(/salen solo como imagen/)).toBeVisible();
  }
  await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
  const link = dialog.getByRole("link", { name: "Descargar" });
  await expect(link).toBeVisible({ timeout: 90_000 });
  await expect(link).toHaveAttribute("download", output === "Word limpio" ? /\.docx$/ : /\.pdf$/);
  const bytes = await captureDownload(app, () => link.click(), path);
  if (output === "Word limpio") return bytes;
  const withText = output === "PDF con texto";
  const pdf = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  try {
    expect(pdf.numPages).toBe(pages);
    const { metadata } = await pdf.getMetadata();
    expect(metadata?.get("pdfaid:part")).toBe("2");
    expect(metadata?.get("pdfaid:conformance")).toBe(withText ? "U" : "B");
    for (let n = 1; n <= pages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      const layer = content.items.map((item) => ("str" in item ? item.str : "")).join("");
      expect(layer).not.toContain("CAPAFALSA");
      if (withText && !scannerLayer) checkRedaction(layer);
      else expect(layer.trim()).toBe("");
    }
  } finally {
    await pdf.destroy();
  }
  const audit = await auditPdfWithIndependentOcr(
    page,
    Uint8Array.from(bytes),
    Array<0>(pages).fill(0),
  );
  expect(audit.textByPage).toHaveLength(pages);
  for (const text of audit.textByPage) checkRedaction(text);
  return bytes;
}

export function checkRedaction(text: string): void {
  expect(text.toLowerCase()).toContain("registro");
  expect(text.replace(/\D/g, "")).not.toContain(DNI.replaceAll(".", ""));
}
