import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import {
  excelFile,
  officeMime,
  powerPointFile,
  reviewedWordFile,
  wordFile,
} from "../fixtures/office.js";

import { captureDownload, expect, openApp, test } from "./support/electronApp.js";
import type { E2eFilePayload } from "./support/fixtures.js";

/** «Convertir archivos» en la app real (ADR-257 §7, paso 1). */

test.setTimeout(240_000);

async function pageTexts(bytes: Uint8Array): Promise<readonly string[]> {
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

async function word(name: string, build: Promise<ArrayBuffer>): Promise<E2eFilePayload> {
  return { name, mimeType: officeMime.docx, buffer: Buffer.from(await build) };
}

async function pdf(name: string, path: string): Promise<E2eFilePayload> {
  return { name, mimeType: "application/pdf", buffer: await readFile(path) };
}

async function openConverter(page: Page, files: readonly E2eFilePayload[]): Promise<void> {
  await openApp(page, "networkidle");
  await page.getByRole("button", { name: /^Convertir archivos/ }).click();
  await expect(page.getByRole("heading", { name: "Convertir archivos" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles([...files]);
}

const panel = (page: Page) => page.getByRole("complementary", { name: "Qué hacer" });
const button = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });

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
  await expect(page.getByText("2 archivos guardados")).toBeVisible();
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

  await page
    .locator('input[type="file"]')
    .setInputFiles(await pdf("Protegido.pdf", "tests/fixtures/protected.pdf"));
  const dialog = page.getByRole("dialog", { name: /^Protegido\.pdf tiene contraseña$/ });
  await dialog.getByLabel("Contraseña").fill("incorrecta");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await expect(dialog.getByRole("alert")).toContainText("La contraseña no es correcta");
  await dialog.getByLabel("Contraseña").fill("test1234");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel(page).getByText("El PDF nuevo sale sin contraseña.")).toBeVisible();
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
