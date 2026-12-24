import { readFile } from "node:fs/promises";

import { PDFDocument } from "pdf-lib";

import { DNI } from "../fixtures/office.js";

import { expect, openApp, test } from "./support/electronApp.js";
import { exportRedacted } from "./support/formatExport.js";

test.setTimeout(300_000);

test.describe("una foto JPEG, un PNG, un TIFF de 3 páginas y un AVIF se importan, se anonimizan y se exportan", () => {
  for (const format of ["jpeg", "png", "tiff", "avif", "gif", "bmp", "webp"]) {
    test(format, async ({ page, electronApp }, info) => {
      await openApp(page, "networkidle");
      const name = "registro." + format;
      const buffer = await readFile("tests/fixtures/formatos/" + name);
      await exportRedacted(
        page,
        electronApp,
        { name, mimeType: "image/" + format, buffer },
        "PDF de imagen",
        info.outputPath("salida.pdf"),
        { pages: format === "tiff" ? 3 : 1 },
      );
    });
  }
});

// ADR-245 §6. El texto debajo de la imagen simula la capa de un escáner.
// Con la opción activa, el DNI solo aparece en la imagen. La capa original
// no debe llegar a la descarga en ninguna de las dos configuraciones.
for (const scan of ["sin capa", "con capa", "con capa y lectura de imagen"] as const) {
  test(`escaneo ${scan} en PDF con texto`, async ({ page, electronApp }, info) => {
    const readImage = scan === "con capa y lectura de imagen";
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(await readFile("tests/fixtures/formatos/registro.png"));
    const sheet = pdf.addPage([600, 240]);
    if (scan !== "sin capa") {
      sheet.drawText("CAPAFALSA de prueba del archivo", { x: 47.5, y: 177.5, size: 24.5 });
      // Una capa con menos de 200 caracteres es un sello, y la foto se lee siempre (ADR-270).
      for (let y = 20; y < 100; y += 10)
        sheet.drawText("Renglón inventado de la capa del escáner", { x: 47.5, y, size: 8 });
      if (!readImage) sheet.drawText("DNI " + DNI, { x: 47.5, y: 120, size: 24.5 });
    }
    sheet.drawImage(image, { x: 0, y: 0, width: 600, height: 240 });
    const file = {
      name: "escaneo.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await pdf.save()),
    };
    await openApp(page, "networkidle");
    if (readImage) {
      await page.getByRole("button", { name: "Configuración" }).click();
      const settings = page.getByRole("dialog", { name: "Configuración" });
      const read = settings.getByRole("checkbox", { name: /Leer también la imagen/ });
      await expect(read).not.toBeChecked();
      await read.click();
      await expect(read).toBeChecked();
      await settings.getByRole("button", { name: "Guardar" }).click();
      await expect(settings).toBeHidden();
    }
    await exportRedacted(page, electronApp, file, "PDF con texto", info.outputPath("salida.pdf"), {
      scannerLayer: scan === "con capa",
    });
  });
}
