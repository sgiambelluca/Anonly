import { readFile } from "node:fs/promises";

import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import {
  excelFile,
  officeMime,
  powerPointFile,
  reviewedWordFile,
  wordFile,
} from "../fixtures/office.js";

import {
  button,
  openConverter,
  pageTexts,
  panel,
  parts,
  pdf,
  plain,
  reportPdf,
  word,
} from "./support/convertFiles.js";
import { captureDownload, expect, openApp, test } from "./support/electronApp.js";
import { rasterizeToScannedPdf } from "./support/scannedPdf.js";

/** «Convertir archivos» en la app real (ADR-258 §9, pasos 1 a 3). */

test.setTimeout(240_000);

/** Los comentarios de un Word quedan como notas del PDF. */
async function noteTexts(bytes: Uint8Array): Promise<readonly string[]> {
  const pdf = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise;
  try {
    const notes = (await (await pdf.getPage(1)).getAnnotations()) as readonly {
      readonly subtype: string;
      readonly contentsObj?: { readonly str: string };
    }[];
    return notes
      .filter((note) => note.subtype === "Text")
      .map((note) => note.contentsObj?.str ?? "");
  } finally {
    await pdf.destroy();
  }
}

test("un Word pasa a PDF con sus cambios a la vista y sin los comentarios", async ({
  page,
  electronApp,
}, info) => {
  await openConverter(page, [await word("Nota.docx", reviewedWordFile())]);

  // Como viene: con los cambios a la vista y sin los comentarios.
  await button(page, "Pasar a PDF").click({ timeout: 60_000 });
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const shown = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("con-cambios.pdf"),
  );
  const [withChanges = ""] = await pageTexts(shown);
  expect(withChanges).toContain("AGREGADO");
  expect(withChanges).toContain("BORRADO");
  expect(withChanges).not.toContain("COMENTARIO");
  expect(await noteTexts(shown)).toEqual([]);
});

test("sin los cambios, el Word sale como si estuvieran aceptados, y con sus comentarios", async ({
  page,
  electronApp,
}, info) => {
  await openConverter(page, [await word("Nota.docx", reviewedWordFile())]);
  await panel(page)
    .getByLabel(/^Incluir los comentarios de Word/)
    .click({ timeout: 60_000 });
  await panel(page)
    .getByLabel(/^Mostrar los cambios sin aceptar/)
    .click();
  await button(page, "Pasar a PDF").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("aceptados.pdf"),
  );
  const text = (await pageTexts(bytes)).join("");
  expect(text).toContain("AGREGADO");
  expect(text).not.toContain("BORRADO");
  expect(await noteTexts(bytes)).toEqual(["COMENTARIO"]);
});

test("las opciones de Excel y PowerPoint cambian las páginas que salen", async ({
  page,
  electronApp,
}, info) => {
  const cases = [
    ["Costos.xlsx", officeMime.xlsx, await excelFile(4), /^Cada hoja de Excel/],
    ["Charla.pptx", officeMime.pptx, await powerPointFile(), /^Incluir las notas/],
  ] as const;
  for (const [name, mimeType, bytes, option] of cases) {
    const counts: number[] = [];
    for (const checked of [false, true]) {
      await openConverter(page, [{ name, mimeType, buffer: Buffer.from(bytes) }]);
      await expect(panel(page).getByLabel(option)).toBeVisible({ timeout: 60_000 });
      if (checked) await panel(page).getByLabel(option).click();
      await button(page, "Pasar a PDF").click();
      await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
      const pdfBytes = await captureDownload(
        electronApp,
        () => button(page, "Guardar").click(),
        info.outputPath(`${name}-${String(checked)}.pdf`),
      );
      counts.push((await pageTexts(pdfBytes)).length);
    }
    const [off = 0, on = 0] = counts;
    if (name.endsWith(".xlsx")) {
      expect(off).toBeGreaterThan(1);
      expect(on).toBe(1);
    } else {
      expect(off).toBe(1);
      expect(on).toBe(2);
    }
  }
});

test("une un PDF y un Word en el orden que se elige", async ({ page, electronApp }, info) => {
  await openConverter(page, [
    await pdf("Anexo.pdf", "tests/fixtures/text-10p.pdf"),
    await word("Nota.docx", wordFile(["PRIMERA HOJA"])),
  ]);
  await button(page, "Unir en un solo PDF").click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Subir Nota.docx" }).click();
  await panel(page).getByLabel("Nombre del PDF").fill("Expediente");
  await button(page, "Unir").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("unido.pdf"),
  );
  const texts = await pageTexts(bytes);
  expect(texts).toHaveLength(11);
  expect(texts[0]).toContain("PRIMERA HOJA");
  expect(texts[1]).not.toContain("PRIMERA HOJA");
});

test("varios se guardan en una carpeta sin pisar lo que ya está", async ({ page }) => {
  await openConverter(page, [
    await word("Nota.docx", wordFile(["NOTA"])),
    { name: "Costos.xlsx", mimeType: officeMime.xlsx, buffer: Buffer.from(await excelFile()) },
  ]);
  await button(page, "Pasar a PDF").click({ timeout: 60_000 });
  await button(page, "Pasar a PDF").click();
  await expect(panel(page).getByText("Los 2 PDF están listos")).toBeVisible({ timeout: 120_000 });
  // La carpeta la elige el sistema: se cambia por la privada de la app, que es del mismo tipo.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle("salida", { create: true });
    await folder.getFileHandle("Nota.pdf", { create: true });
    Object.assign(window, { showDirectoryPicker: () => Promise.resolve(folder) });
  });
  await button(page, "Guardar los 2").click();
  await expect(page.getByText("2 archivos guardados", { exact: true })).toBeVisible();
  const sizes = await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("salida");
    const found: Record<string, number> = {};
    for (const name of ["Nota.pdf", "Nota (2).pdf", "Costos.pdf"]) {
      found[name] = (await (await folder.getFileHandle(name)).getFile()).size;
    }
    return found;
  });
  expect(sizes["Nota.pdf"]).toBe(0);
  expect(sizes["Nota (2).pdf"]).toBeGreaterThan(500);
  expect(sizes["Costos.pdf"]).toBeGreaterThan(500);
});

test("un solo PDF muestra sus páginas, y uno con contraseña la pide", async ({ page }) => {
  await openConverter(page, [await pdf("Anexo.pdf", "tests/fixtures/text-10p.pdf")]);
  const pages = page.getByRole("list", { name: "Páginas" });
  await expect(pages.getByRole("listitem")).toHaveCount(10, { timeout: 60_000 });
  await expect(pages.locator("img").first()).toBeVisible({ timeout: 30_000 });

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Agregar archivos", exact: true }).click();
  await (await chooser).setFiles(await pdf("Protegido.pdf", "tests/fixtures/protected.pdf"));
  const dialog = page.getByRole("dialog", { name: /^Protegido\.pdf tiene contraseña$/ });
  await dialog.getByLabel("Contraseña").fill("incorrecta");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await expect(dialog.getByRole("alert")).toContainText("La contraseña no es correcta");
  await dialog.getByLabel("Contraseña").fill("test1234");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await expect(dialog).toBeHidden();
  await button(page, "Unir en un solo PDF").click();
  await expect(panel(page).getByText("El archivo nuevo sale sin contraseña.")).toBeVisible();
});

test("un Word con contraseña la pide una sola vez y se convierte", async ({
  page,
  electronApp,
}, info) => {
  await openConverter(page, [
    {
      name: "Cifrado.docx",
      mimeType: officeMime.docx,
      buffer: await readFile(
        "packages/anonymization-core/convert-engine/src/__tests__/fixtures/office-encrypted/Encrypted_MSO2013_abc.docx",
      ),
    },
  ]);
  await expect(page.getByRole("dialog")).toHaveCount(1, { timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: /^Cifrado\.docx tiene contraseña$/ });
  await dialog.getByLabel("Contraseña").fill("abc");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await button(page, "Pasar a PDF").click({ timeout: 60_000 });
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("cifrado.pdf"),
  );
  expect((await pageTexts(bytes)).length).toBeGreaterThan(0);
});

test("un PDF pasa a Word, Excel, texto y Markdown", async ({ page, electronApp }, info) => {
  await openConverter(page, [await reportPdf()]);
  const convert = async (action: string, title: string, file: string): Promise<Buffer> => {
    await button(page, action).click({ timeout: 60_000 });
    await button(page, action).click();
    await expect(panel(page).getByText(title)).toBeVisible({ timeout: 90_000 });
    const bytes = await captureDownload(
      electronApp,
      () => button(page, "Guardar").click(),
      info.outputPath(file),
    );
    await button(page, "Volver a las opciones").click();
    return bytes;
  };

  const docx = await parts(await convert("Pasar a Word", "El Word está listo", "Informe.docx"));
  const document = docx.get("word/document.xml");
  expect(plain(document)).toContain("Gastos del trimestre");
  expect(plain(document)).toContain("tres meses del periodo y los ordena");
  expect(document).toContain("<w:tbl>");

  const xlsx = await parts(await convert("Pasar a Excel", "El Excel está listo", "Informe.xlsx"));
  const sheet = [...xlsx].find(([name]) => name.startsWith("xl/worksheets/"))?.[1];
  expect(sheet).toContain("<v>1250.5</v>");
  expect(plain([...xlsx.values()].join(""))).not.toContain("trimestre");

  const text = String(await convert("Pasar a texto", "El archivo de texto está listo", "a.txt"));
  expect(text).toContain("Papel\t1.250,50\r\n");
  const markdown = String(
    await convert("Pasar a Markdown", "El archivo Markdown está listo", "a.md"),
  );
  expect(markdown).toMatch(/^# Gastos del trimestre$/m);
  expect(markdown).toMatch(/\| Papel \| 1\.250,50 \|/);
});

test("un PDF sin tablas lo dice y no guarda un Excel vacío", async ({ page }) => {
  await openConverter(page, [await pdf("Anexo.pdf", "tests/fixtures/text-10p.pdf")]);
  await button(page, "Pasar a Excel").click({ timeout: 60_000 });
  await button(page, "Pasar a Excel").click();
  await expect(panel(page).getByText("No encontramos tablas en este PDF.")).toBeVisible({
    timeout: 90_000,
  });
  await expect(button(page, "Guardar")).toHaveCount(0);
});

test("un escaneo se lee antes de pasar a Word", async ({ page, electronApp }, info) => {
  await openApp(page, "networkidle");
  const scan = await rasterizeToScannedPdf(page, (await reportPdf()).buffer);
  await openConverter(page, [{ ...scan, name: "Escaneo.pdf" }]);
  await button(page, "Pasar a Word").click({ timeout: 60_000 });
  await button(page, "Pasar a Word").click();
  await expect(panel(page).getByText("El Word está listo")).toBeVisible({ timeout: 180_000 });
  const docx = await parts(
    await captureDownload(
      electronApp,
      () => button(page, "Guardar").click(),
      info.outputPath("Escaneo.docx"),
    ),
  );
  expect(plain(docx.get("word/document.xml")).toLowerCase()).toContain("gastos del trimestre");
});

test("ordena, borra e inserta páginas, y separa donde se marca", async ({
  page,
  electronApp,
}, info) => {
  await openConverter(page, [await pdf("Anexo.pdf", "tests/fixtures/text-10p.pdf")]);
  await button(page, "Ordenar, girar o borrar").click({ timeout: 60_000 });
  const sheets = page.getByRole("list", { name: "Páginas" });
  await sheets.getByRole("button", { name: "Borrar la página 1", exact: true }).click();
  await sheets.getByRole("button", { name: "Borrar la página 2", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await sheets.getByRole("button", { name: "Girar la página 2", exact: true }).click();
  await sheets.getByRole("button", { name: /^Página 2\./ }).press("ArrowRight");
  await page.locator("input[data-insert-pages]").setInputFiles(await reportPdf());
  await expect(page.getByText("10 páginas, con 1 de Informe.pdf")).toBeVisible();
  await button(page, "Aplicar").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const arranged = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("ordenado.pdf"),
  );
  const original = await pageTexts(await readFile("tests/fixtures/text-10p.pdf"));
  const texts = await pageTexts(arranged);
  expect(texts.slice(0, 9)).toEqual([original[2], original[1], ...original.slice(3)]);
  expect(texts[9]).toContain("Gastos del trimestre");
  const saved = await PDFDocument.load(arranged);
  expect(saved.getPages().map((sheet) => sheet.getRotation().angle)).toEqual([
    0, 90, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);

  await button(page, "Volver a las opciones").click();
  await button(page, "Separar en partes").click();
  await expect(button(page, "Separar")).toBeDisabled();
  await sheets.getByRole("button", { name: "Cortar después de la página 3" }).click();
  await expect(panel(page).getByText("Salen 2 PDF")).toBeVisible();
  await button(page, "Separar").click();
  await expect(panel(page).getByText("Los 2 PDF están listos")).toBeVisible({ timeout: 90_000 });
});

test("agrega páginas desde el menú y agranda las hojas", async ({ page }) => {
  await openConverter(page, [await pdf("Anexo.pdf", "tests/fixtures/text-10p.pdf")]);
  const sheets = page.getByRole("list", { name: "Páginas" });
  await expect(sheets.getByRole("listitem")).toHaveCount(10, { timeout: 60_000 });

  // Estos botones están sobre las hojas, y no en el panel.
  const onGrid = (name: string) => page.getByRole("button", { name, exact: true });
  const bigger = onGrid("Agrandar las páginas");
  await expect(onGrid("Achicar las páginas")).toBeDisabled();
  const width = async () => (await sheets.getByRole("listitem").first().boundingBox())?.width ?? 0;
  const before = await width();
  await bigger.click();
  await bigger.click();
  // El lugar entre dos hojas (36 px) no crece.
  expect(await width()).toBeCloseTo((before - 36) * 2 + 36, 0);

  // Más allá del tope el botón se apaga, y el foco queda en el otro.
  await bigger.press("Enter");
  await bigger.press("Enter");
  await expect(bigger).toBeDisabled();
  await expect(onGrid("Achicar las páginas")).toBeFocused();
  // Con otro tamaño, las hojas a la vista siguen teniendo su imagen.
  await expect(sheets.getByRole("listitem").first().locator("img")).toBeVisible();

  const chooser = page.waitForEvent("filechooser");
  await button(page, "Agregar páginas de otro PDF").click();
  await (await chooser).setFiles(await reportPdf());
  await expect(page.getByText("11 páginas, con 1 de Informe.pdf")).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: "Ordenar, girar o borrar" })).toBeVisible();
  await expect(sheets.getByRole("button", { name: /^Página 1 de Informe\.pdf/ })).toBeInViewport();
});

test("la contraseña nueva abre el PDF, y sin ella no se abre", async ({
  page,
  electronApp,
}, info) => {
  await openConverter(page, [await reportPdf()]);
  await button(page, "Contraseña").click({ timeout: 60_000 });
  await panel(page).getByLabel("Contraseña", { exact: true }).fill("clave de prueba");
  await button(page, "Poner contraseña").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const bytes = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("protegido.pdf"),
  );
  await expect(pageTexts(bytes)).rejects.toThrow(/password/i);
  const opened = await getDocument({
    data: Uint8Array.from(bytes),
    password: "clave de prueba",
    verbosity: 0,
  }).promise;
  expect(opened.numPages).toBe(1);
  await opened.destroy();
});

test("recorta, numera, marca y pasa a imágenes", async ({ page, electronApp }, info) => {
  await openConverter(page, [await pdf("Anexo.pdf", "tests/fixtures/text-10p.pdf")]);
  const apply = async (action: string, submit: string, file: string): Promise<Buffer> => {
    await button(page, action).click({ timeout: 60_000 });
    await button(page, submit).click();
    await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
    const bytes = await captureDownload(
      electronApp,
      () => button(page, "Guardar").click(),
      info.outputPath(file),
    );
    await button(page, "Hacer otra cosa con este archivo").click();
    return bytes;
  };
  const cropped = await PDFDocument.load(await apply("Recortar márgenes", "Recortar", "r.pdf"));
  for (const sheet of cropped.getPages()) {
    expect(sheet.getCropBox().height).toBeLessThan(sheet.getMediaBox().height / 2);
  }
  const numbered = await pageTexts(await apply("Numerar", "Numerar", "n.pdf"));
  numbered.forEach((text, index) => expect(text).toMatch(new RegExp(`${index + 1}$`)));
  const marked = await pageTexts(await apply("Marca de agua", "Poner la marca", "m.pdf"));
  for (const text of marked) expect(text).toContain("BORRADOR");

  // Con otras opciones: solo algunas páginas, y con la vista previa en las hojas.
  await button(page, "Numerar").click();
  await button(page, "Página 1").click();
  await panel(page).getByRole("combobox", { name: "Qué páginas" }).click();
  await page.getByRole("option", { name: "Solo algunas" }).click();
  await expect(button(page, "Numerar")).toBeDisabled();
  await panel(page).getByLabel("Cuáles").fill("2-3, 10");
  await panel(page).getByLabel("Empezar en").fill("5");
  const shown = page.getByRole("list", { name: "Páginas" }).locator("[data-page-mark]");
  await expect(shown).toHaveText(["Página 5", "Página 6", "Página 13"]);
  await button(page, "Volver a las opciones").click();
  const some = await pageTexts(await apply("Numerar", "Numerar", "s.pdf"));
  expect(some.map((text) => /Página (\d+)$/.exec(text)?.[1] ?? null)).toEqual([
    null,
    "5",
    "6",
    null,
    null,
    null,
    null,
    null,
    null,
    "13",
  ]);

  await button(page, "Separar en partes").click();
  await panel(page).getByText("Por rangos", { exact: true }).click();
  await panel(page).getByLabel("Rango 1, hasta").fill("3");
  await button(page, "Otro rango").click();
  await expect(panel(page).getByLabel("Rango 2, desde")).toHaveValue("4");
  await expect(panel(page).getByText("Salen 2 PDF")).toBeVisible();
  await panel(page).getByLabel("Rango 2, desde").fill("9");
  await panel(page).getByLabel("Juntar los rangos en un solo PDF").click();
  await button(page, "Separar").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const joined = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("rangos.pdf"),
  );
  expect((await PDFDocument.load(joined)).getPageCount()).toBe(5);
  await button(page, "Hacer otra cosa con este archivo").click();

  await button(page, "Pasar a imágenes").click();
  await button(page, "Pasar a imágenes").click();
  await expect(panel(page).getByText("Las 10 imágenes están listas")).toBeVisible({
    timeout: 90_000,
  });
});

test("limpia un PDF, saca sus fotos y cambia el formato de una imagen", async ({
  page,
  electronApp,
}, info) => {
  const photo = await page.screenshot();
  const source = await PDFDocument.create();
  source.setAuthor("AUTOR OCULTO");
  await source.attach(new TextEncoder().encode("adjunto"), "nota.txt", { mimeType: "text/plain" });
  source.addPage([400, 300]).drawImage(await source.embedPng(photo), { width: 300, height: 200 });
  await openConverter(page, [
    { name: "Fotos.pdf", mimeType: "application/pdf", buffer: Buffer.from(await source.save()) },
  ]);

  await button(page, "Limpiar datos ocultos").click({ timeout: 60_000 });
  await button(page, "Limpiar").click();
  await expect(panel(page).getByText("El PDF está listo")).toBeVisible({ timeout: 90_000 });
  const clean = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("limpio.pdf"),
  );
  const opened = await getDocument({ data: Uint8Array.from(clean), verbosity: 0 }).promise;
  expect(await opened.getAttachments()).toBeNull();
  expect((await opened.getMetadata()).info).not.toHaveProperty("Author");
  await opened.destroy();

  await button(page, "Hacer otra cosa con este archivo").click();
  await button(page, "Pasar a imágenes").click();
  await panel(page)
    .getByLabel(/^Solo las fotos/)
    .click();
  await button(page, "Pasar a imágenes").click();
  await expect(panel(page).getByText("La imagen está lista")).toBeVisible({ timeout: 90_000 });

  await openConverter(page, [{ name: "Foto.png", mimeType: "image/png", buffer: photo }]);
  await button(page, "Cambiar el formato").click({ timeout: 60_000 });
  await panel(page).getByLabel(/^WEBP/).click();
  await button(page, "Cambiar el formato").click();
  await expect(panel(page).getByText("La imagen está lista")).toBeVisible({ timeout: 90_000 });
  const webp = await captureDownload(
    electronApp,
    () => button(page, "Guardar").click(),
    info.outputPath("foto.webp"),
  );
  expect(webp.subarray(8, 12).toString("latin1")).toBe("WEBP");
});
