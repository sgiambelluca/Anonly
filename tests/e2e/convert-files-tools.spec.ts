import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

import { openDocumentFile, openDocumentMime } from "../fixtures/open-document.js";

import {
  button,
  openConverter,
  pageTexts,
  panel,
  parts,
  plain,
  reportPdf,
} from "./support/convertFiles.js";
import { captureDownload, expect, openApp, test } from "./support/electronApp.js";
import { rasterizeToScannedPdf } from "./support/scannedPdf.js";

/** «Convertir archivos» en la app real (ADR-258 §9, pasos 4 a 8). */

test.setTimeout(300_000);

test("un escaneo queda buscable y se ve igual", async ({ page, electronApp }, info) => {
  await openApp(page, "networkidle");
  const scan = await rasterizeToScannedPdf(page, (await reportPdf()).buffer);
  await openConverter(page, [{ ...scan, name: "Escaneo.pdf" }]);
  await button(page, "Hacerlo buscable").click({ timeout: 60_000 });
  await button(page, "Hacerlo buscable").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 180_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("buscable.pdf"),
  );
  expect(await pageTexts(scan.buffer)).toEqual([""]);
  expect((await pageTexts(bytes)).join("").toLowerCase()).toContain("gastos del trimestre");
});

/** Un escaneo con palabras mal escritas a propósito: el OCR las lee como están. */
async function misspelledScan(page: Page) {
  const source = await PDFDocument.create();
  const font = await source.embedFont(StandardFonts.Helvetica);
  for (const lines of [
    ["El tribunal dictó la sentenzia del juicio.", "El perito presentó su informe ante la jueza."],
    ["La sentenzia quedó firme y se notificó al clidnte.", "Las partes firmaron el acuerdo."],
  ]) {
    const sheet = source.addPage([595, 842]);
    lines.forEach((line, index) =>
      sheet.drawText(line, { x: 60, y: 740 - index * 34, size: 17, font }),
    );
  }
  return rasterizeToScannedPdf(page, Buffer.from(await source.save()));
}

test("revisa las palabras dudosas de un escaneo", async ({ page, electronApp }, info) => {
  await openApp(page, "networkidle");
  await openConverter(page, [{ ...(await misspelledScan(page)), name: "Escaneo.pdf" }]);
  await button(page, "Pasar a texto").click({ timeout: 60_000 });
  await button(page, "Pasar a texto").click();
  const open = panel(page).getByRole("button", { name: /^Revisar las \d+ palabras dudosas$/ });
  await expect(open).toBeVisible({ timeout: 180_000 });
  await open.click();

  // Las dos veces que aparece «sentenzia», de una sola vez.
  await expect(panel(page).getByText("Anonly leyó «sentenzia»")).toBeVisible();
  await expect(panel(page).getByRole("radio", { name: "sentencia" })).toBeChecked();
  await expect(panel(page).getByRole("img").locator("img")).toBeVisible({ timeout: 60_000 });
  await button(page, "Aplicar").click();
  // `exact`: por un instante el aviso tiene además una copia para lectores de pantalla.
  await expect(page.getByText("«sentenzia» pasa a «sentencia»", { exact: true })).toBeVisible();
  // Deshacer vuelve a esa palabra; otra vez, y sigue.
  await expect(panel(page).getByText("Anonly leyó «clidnte»")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(panel(page).getByText("Anonly leyó «sentenzia»")).toBeVisible();
  await page.keyboard.press("Enter");

  // Un «Saltear» sin querer se arregla con «Atrás».
  await expect(panel(page).getByText("Anonly leyó «clidnte»")).toBeVisible();
  await button(page, "Atrás").click();
  await expect(panel(page).getByText("Anonly leyó «sentenzia»")).toBeVisible();
  await expect(button(page, "Atrás")).toBeDisabled();
  await button(page, "Saltear").click();
  await expect(panel(page).getByText("Anonly leyó «clidnte»")).toBeVisible();
  // Al saltear la última el panel se cierra, y el aviso lleva de vuelta.
  await button(page, "Saltear").click();
  await page.getByRole("button", { name: /^Volver a la última/ }).click();
  await expect(panel(page).getByText("Anonly leyó «clidnte»")).toBeVisible();
  await button(page, "Atrás").click();
  // La flecha vuelve al resultado, y al entrar otra vez se sigue donde se estaba.
  await button(page, "Volver al resultado").click();
  await open.click();
  await expect(panel(page).getByText("Anonly leyó «sentenzia»")).toBeVisible();
  await page.keyboard.press("Enter");

  // Solo la segunda, escrita a mano: la que queda empieza de cero, sin heredar esa elección.
  await page.keyboard.press("Control+z");
  await page.getByRole("button", { name: "sentenzia", exact: true }).last().click();
  await panel(page).getByLabel("Escribir otra", { exact: true }).last().fill("otra cosa");
  await panel(page).getByRole("checkbox").click();
  await button(page, "Aplicar").click();
  await expect(panel(page).getByText("Anonly leyó «sentenzia»")).toBeVisible();
  await expect(panel(page).getByRole("radio", { name: "sentencia" })).toBeChecked();
  // Deshacer vuelve a juntarlas, con la casilla marcada.
  await page.keyboard.press("Control+z");
  await expect(panel(page).getByRole("radio", { name: "sentencia" })).toBeChecked();
  await expect(panel(page).getByRole("checkbox")).toBeChecked();
  await button(page, "Aplicar").click();

  // La hoja lleva a una palabra, y se puede escribir otra.
  await page.getByRole("button", { name: "clidnte", exact: true }).click();
  await panel(page).getByLabel("Escribir otra", { exact: true }).last().fill("cliente");
  await button(page, "Aplicar").click();
  await expect(panel(page).getByText("Con 2 correcciones tuyas.")).toBeVisible({ timeout: 60_000 });
  const text = (
    await captureDownload(
      electronApp,
      () => button(page, "Guardar").click(),
      info.outputPath("escaneo.txt"),
    )
  ).toString("utf8");
  expect(text.match(/sentencia/g)).toHaveLength(2);
  expect(text).toContain("cliente");
  expect(text).not.toMatch(/sentenzia|clidnte/);
});

test("comprime las fotos y pasa a PDF/A", async ({ page, electronApp }, info) => {
  await openApp(page, "networkidle");
  // Ruido: una foto que un PNG no puede achicar.
  const photo = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1600, 1200);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("sin 2d");
    const pixels = context.createImageData(1600, 1200);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const shade = 120 + 80 * Math.sin(i / 9000) + Math.random() * 40;
      pixels.data.set([shade, shade * 0.8, 200 - shade / 2, 255], i);
    }
    context.putImageData(pixels, 0, 0);
    return Array.from(new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()));
  });
  const source = await PDFDocument.create();
  source
    .addPage([400, 300])
    .drawImage(await source.embedPng(Uint8Array.from(photo)), { width: 400, height: 300 });
  const buffer = Buffer.from(await source.save());
  await openConverter(page, [{ name: "Fotos.pdf", mimeType: "application/pdf", buffer }]);

  await button(page, "Comprimir").click({ timeout: 60_000 });
  await button(page, "Comprimir").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 120_000 });
  const small = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("chico.pdf"),
  );
  expect(small.byteLength).toBeLessThan(buffer.byteLength / 2);

  await button(page, "Hacer otra cosa con este archivo").click();
  await button(page, "Pasar a PDF/A").click();
  await button(page, "Pasar a PDF/A").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 120_000 });
  const archived = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("archivo.pdf"),
  );
  expect(archived.toString("latin1")).toContain("pdfaid:part");
});

test("un formato viejo pasa al de hoy y a PDF", async ({ page, electronApp }, info) => {
  const cases = [
    ["odt", "word/document.xml", "Título de prueba"],
    ["ods", "xl/sharedStrings.xml", "Concepto"],
    ["odp", "ppt/slides/slide1.xml", "Primera hoja"],
  ] as const;
  for (const [extension, part, text] of cases) {
    const file = {
      name: `Viejo.${extension}`,
      mimeType: openDocumentMime[extension],
      buffer: openDocumentFile(extension),
    };
    await openConverter(page, [file]);
    await button(page, "Actualizar el formato").click({ timeout: 60_000 });
    await button(page, "Actualizar").click();
    await expect(panel(page).getByText("El archivo está listo")).toBeVisible({ timeout: 120_000 });
    const updated = await captureDownload(
      electronApp,
      () => button(page, "Guardar").click(),
      info.outputPath(`${extension}.zip`),
    );
    expect(plain((await parts(updated)).get(part))).toContain(text);

    await button(page, "Hacer otra cosa con este archivo").click();
    await button(page, "Pasar a PDF").click();
    await button(page, "Pasar a PDF").click();
    await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 120_000 });
    const pdf = await captureDownload(
      electronApp,
      () => button(page, "Guardar").click(),
      info.outputPath(`${extension}.pdf`),
    );
    expect((await pageTexts(pdf)).join("")).toContain(text);
  }
});

test("completa un formulario, le suma un texto y lo deja fijo", async ({
  page,
  electronApp,
}, info) => {
  const source = await PDFDocument.create();
  const sheet = source.addPage([595, 842]);
  sheet.drawText("Nombre:", { x: 60, y: 706, size: 12 });
  const form = source.getForm();
  form.createTextField("nombre").addToPage(sheet, { x: 130, y: 700, width: 200, height: 22 });
  form.createCheckBox("acepta").addToPage(sheet, { x: 60, y: 660, width: 16, height: 16 });
  await openConverter(page, [
    {
      name: "Formulario.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await source.save()),
    },
  ]);
  await button(page, "Editar y firmar").click({ timeout: 60_000 });
  await page.getByLabel("nombre", { exact: true }).fill("PERSONA DE PRUEBA");
  await page.getByLabel("acepta", { exact: true }).check();
  await button(page, "Texto").click();
  await page.getByRole("group", { name: "Página 1" }).click({ position: { x: 100, y: 300 } });
  await page.getByRole("textbox", { name: "Texto agregado" }).fill("AGREGADO A MANO");
  await button(page, "Guardar el PDF").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("completo.pdf"),
  );
  const [text = ""] = await pageTexts(bytes);
  expect(text).toContain("PERSONA DE PRUEBA");
  expect(text).toContain("AGREGADO A MANO");
  const opened = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  expect(await opened.getFieldObjects()).toBeNull();
  await opened.destroy();
});

/** Cuántas veces dibuja algo cada operador en la primera página. */
async function drawn(bytes: Uint8Array): Promise<ReadonlyMap<string, number>> {
  const opened = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  try {
    const { fnArray } = await (await opened.getPage(1)).getOperatorList();
    const names = new Map(Object.entries(OPS).map(([name, code]) => [code as number, name]));
    const counts = new Map<string, number>();
    for (const code of fnArray) {
      const name = names.get(code) ?? "";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  } finally {
    await opened.destroy();
  }
}

test("dibuja, escribe y pone una imagen sobre un PDF", async ({ page, electronApp }, info) => {
  await openConverter(page, [await linesPdf("Nota.pdf", ["Un renglón cualquiera."])]);
  await button(page, "Editar y firmar").click({ timeout: 60_000 });
  const sheet = page.getByRole("group", { name: "Página 1", exact: true });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  const stamps = sheet.locator("[data-stamp]");
  const box = await sheet.boundingBox();
  if (box === null) throw new Error("sin página");
  const draw = async (
    tool: string,
    from: readonly [number, number],
    to: readonly [number, number],
  ) => {
    await button(page, tool).click();
    await page.mouse.move(box.x + from[0], box.y + from[1]);
    await page.mouse.down();
    await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 5 });
    await page.mouse.up();
  };
  await draw("Resaltar", [60, 80], [260, 100]);
  await draw("Flecha", [300, 300], [200, 200]);
  await button(page, "Rojo").click();
  await draw("Recuadro", [60, 220], [180, 280]);
  await expect(stamps).toHaveCount(3);
  // Escape suelta la herramienta, y recién ahí se puede tocar lo que ya está.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(stamps).toHaveCount(2);

  await button(page, "Texto").click();
  await sheet.click({ position: { x: 320, y: 60 } });
  await page.getByRole("textbox", { name: "Texto agregado" }).fill("REVISADO");
  await button(page, "Negrita").click();
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Imagen").click();
  await (
    await chooser
  ).setFiles({ name: "Logo.png", mimeType: "image/png", buffer: await page.screenshot() });
  await expect(button(page, "Imagen")).toHaveAttribute("aria-pressed", "true");
  await sheet.click({ position: { x: 300, y: 330 } });
  await expect(stamps).toHaveCount(4);

  await button(page, "Guardar el PDF").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("editado.pdf"),
  );
  expect((await pageTexts(bytes))[0]).toContain("REVISADO");
  const operators = await drawn(bytes);
  expect(operators.get("paintImageXObject")).toBe(1);
  expect(operators.get("setGState")).toBeGreaterThan(0);
  expect(operators.get("constructPath")).toBeGreaterThanOrEqual(2);
});

/** Una página con esos renglones. */
async function linesPdf(name: string, lines: readonly string[]) {
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((line, i) => sheet.drawText(line, { x: 60, y: 760 - i * 18, size: 11, font }));
  return { name, mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
}

test("compara dos versiones y marca lo que cambió", async ({ page }) => {
  await openConverter(page, [
    await linesPdf("Antes.pdf", [
      "El plazo de entrega es de treinta dias desde la firma.",
      "El pago se hace en dos cuotas iguales.",
    ]),
    await linesPdf("Despues.pdf", [
      "El plazo de entrega es de noventa dias desde la firma.",
      "El pago se hace en dos cuotas iguales.",
      "Cualquier cambio se avisa por escrito.",
    ]),
  ]);
  await button(page, "Comparar").click({ timeout: 60_000 });
  await button(page, "Comparar").click();
  await expect(panel(page).getByText("Hay 2 diferencias")).toBeVisible({ timeout: 120_000 });
  await expect(panel(page).getByText("noventa")).toBeVisible();
});

test("un PDF pasa a PowerPoint con una diapositiva por página", async ({
  page,
  electronApp,
}, info) => {
  await openConverter(page, [
    {
      name: "Anexo.pdf",
      mimeType: "application/pdf",
      buffer: await readFile("tests/fixtures/text-10p.pdf"),
    },
  ]);
  await button(page, "Pasar a PowerPoint").click({ timeout: 60_000 });
  await button(page, "Pasar a PowerPoint").click();
  await expect(panel(page).getByText("El PowerPoint está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("Anexo.pptx"),
  );
  const names = [...(await parts(bytes)).keys()];
  expect(names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(10);

  // El PowerPoint que sale también se abre: vuelve a PDF con sus diez páginas.
  await openConverter(page, [
    {
      name: "Anexo.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buffer: bytes,
    },
  ]);
  await button(page, "Pasar a PDF").click({ timeout: 60_000 });
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 120_000 });
  const back = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("vuelta.pdf"),
  );
  expect(await pageTexts(back)).toHaveLength(10);
});
