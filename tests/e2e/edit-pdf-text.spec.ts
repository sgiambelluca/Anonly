import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { button, openConverter, pageTexts, panel } from "./support/convertFiles.js";
import { captureDownload, expect, openApp, test } from "./support/electronApp.js";

/** Corregir el texto que un PDF ya trae, en la app real (ADR-285). */

test.setTimeout(180_000);

async function letter() {
  const source = await PDFDocument.create();
  const font = await source.embedFont(StandardFonts.TimesRoman);
  const bold = await source.embedFont(StandardFonts.HelveticaBold);
  const sheet = source.addPage([595, 842]);
  sheet.drawText("Nota de entrega", { x: 60, y: 760, size: 20, font: bold });
  [
    "Rosario, 3 de abril de 2025.",
    "Se entregaron doce cajas en el deposito central.",
    "Este renglón sobra y hay que sacarlo.",
    "Quedan a la espera de la firma del recibo.",
  ].forEach((line, i) => sheet.drawText(line, { x: 60, y: 710 - i * 26, size: 13, font }));
  return {
    name: "Nota.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await source.save()),
  };
}

const line = (page: Page, text: string) => page.getByRole("button", { name: text });

async function saved(page: Page, app: Parameters<typeof captureDownload>[0], to: string) {
  await button(page, "Guardar el PDF").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 60_000 });
  const [text = ""] = await pageTexts(
    await captureDownload(app, () => button(page, "Guardar").click(), to),
  );
  return text;
}

test("corrige, mueve y borra renglones de un PDF", async ({ page, electronApp }, info) => {
  await openApp(page, "networkidle");
  await openConverter(page, [await letter()]);
  await button(page, "Editar y firmar").click({ timeout: 60_000 });
  await expect(button(page, "Guardar el PDF")).toBeDisabled();

  await line(page, "Se entregaron doce cajas").click();
  const typing = page.getByRole("textbox", { name: "Texto del PDF" });
  await expect(typing).toBeFocused();
  // Escape deja todo como estaba.
  await typing.fill("Otra cosa");
  await typing.press("Escape");
  await expect(button(page, "Guardar el PDF")).toBeDisabled();
  await line(page, "Se entregaron doce cajas").click();
  await typing.fill("Se entregaron quince cajas en el depósito central.");
  await typing.press("ControlOrMeta+Enter");
  // Con el teclado, el foco vuelve al texto corregido.
  await expect(line(page, "Se entregaron quince cajas en el depósito central.")).toBeFocused();

  await line(page, "Este renglón sobra").focus();
  await page.keyboard.press("Delete");
  await expect(line(page, "Este renglón sobra")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line(page, "Este renglón sobra")).toHaveCount(1);
  await line(page, "Este renglón sobra").focus();
  await page.keyboard.press("Delete");

  const recibo = line(page, "Quedan a la espera");
  const from = await recibo.boundingBox();
  if (from === null) throw new Error("sin renglón");
  await page.mouse.move(from.x + 40, from.y + 6);
  await page.mouse.down();
  await page.mouse.move(from.x + 90, from.y + 86, { steps: 5 });
  await page.mouse.up();
  // El marco se ajusta al texto al redibujar: por eso se acepta un par de píxeles.
  await expect
    .poll(async () => {
      const to = await recibo.boundingBox();
      if (to === null) return Infinity;
      return Math.max(Math.abs(to.x - from.x - 50), Math.abs(to.y - from.y - 80));
    })
    .toBeLessThanOrEqual(2);

  const text = await saved(page, electronApp, info.outputPath("corregido.pdf"));
  expect(text).toContain("Se entregaron quince cajas en el depósito central.");
  expect(text).not.toContain("doce");
  expect(text).not.toContain("sobra");
  expect(text).toContain("Quedan a la espera de la firma del recibo.");
});

test("corrige el texto y además agrega encima", async ({ page, electronApp }, info) => {
  await openApp(page, "networkidle");
  await openConverter(page, [await letter()]);
  await button(page, "Editar y firmar").click({ timeout: 60_000 });
  await line(page, "Rosario, 3 de abril").click();
  const typing = page.getByRole("textbox", { name: "Texto del PDF" });
  await typing.fill("Rosario, 4 de mayo de 2025.");
  await typing.press("ControlOrMeta+Enter");
  await button(page, "Texto").click();
  await page.getByRole("group", { name: "Página 1" }).click({ position: { x: 100, y: 500 } });
  await page.getByRole("textbox", { name: "Texto agregado" }).fill("RECIBIDO");
  // Un solo «Deshacer»: primero lo último, sea agregado o corregido.
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Editar y firmar" }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("[data-stamp]")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line(page, "Rosario, 3 de abril")).toBeVisible();
  await line(page, "Rosario, 3 de abril").click();
  await typing.fill("Rosario, 4 de mayo de 2025.");
  await typing.press("ControlOrMeta+Enter");
  await button(page, "Texto").click();
  await page.getByRole("group", { name: "Página 1" }).click({ position: { x: 100, y: 500 } });
  await page.getByRole("textbox", { name: "Texto agregado" }).fill("RECIBIDO");
  const text = await saved(page, electronApp, info.outputPath("corregido-y-agregado.pdf"));
  expect(text).toContain("Rosario, 4 de mayo de 2025.");
  expect(text).toContain("RECIBIDO");
});

test("un PDF con contraseña la conserva al corregirlo y agregarle algo", async ({
  page,
  electronApp,
}, info) => {
  await openApp(page, "networkidle");
  const buffer = await readFile("tests/fixtures/protected.pdf");
  await openConverter(page, [{ name: "Protegido.pdf", mimeType: "application/pdf", buffer }]);
  const dialog = page.getByRole("dialog", { name: /^Protegido\.pdf tiene contraseña$/ });
  await dialog.getByLabel("Contraseña").fill("test1234");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await button(page, "Editar y firmar").click({ timeout: 60_000 });
  await page.locator("[data-pdf-text]").first().click();
  const typing = page.getByRole("textbox", { name: "Texto del PDF" });
  await typing.fill("Corregido");
  await typing.press("ControlOrMeta+Enter");
  await button(page, "Texto").click();
  await page
    .getByRole("group", { name: "Página 1", exact: true })
    .click({ position: { x: 100, y: 500 } });
  await page.getByRole("textbox", { name: "Texto agregado" }).fill("RECIBIDO");
  await button(page, "Guardar el PDF").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 60_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("protegido.pdf"),
  );
  await expect(pageTexts(bytes)).rejects.toThrow(/password/i);
  const opened = await getDocument({
    data: Uint8Array.from(bytes),
    password: "test1234",
    verbosity: 0,
  }).promise;
  const { items } = await (await opened.getPage(1)).getTextContent();
  const text = items.map((item) => ("str" in item ? item.str : "")).join(" ");
  expect(text).toContain("Corregido");
  expect(text).toContain("RECIBIDO");
  await opened.destroy();
});
