/**
 * Guardar, reintentar, exportar varios y cerrar sin perder nada (ADR-280 y
 * ADR-281), con la ventana de escritorio de verdad.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import {
  captureDownload,
  expect,
  expectDownloadFilename,
  openApp,
  test,
} from "./support/electronApp.js";
import { interactionOnePageFile, manyNeutralPagesFile } from "./support/fixtures.js";
import { installSettingsOverride } from "./support/settingsOverride.js";

test.setTimeout(120_000);

const exportDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Exportar documento anonimizado" });

async function openDocuments(page: Page, names: ReadonlyArray<string>): Promise<void> {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  const file = await interactionOnePageFile();
  await page.locator('input[type="file"]').setInputFiles(names.map((name) => ({ ...file, name })));
  await expect(page.getByRole("button", { name: "Exportar", exact: true })).toBeVisible({
    timeout: 60_000,
  });
}

async function exportCopy(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  await exportDialog(page).getByRole("button", { name: "Exportar", exact: true }).click();
}

/** Pide cerrar la ventana, como con la X. */
async function requestClose(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
}

test("cancelar el guardado deja la copia lista, y solo guardarla cuenta como exportado", async ({
  page,
  electronApp,
  electronUserDataDir,
}) => {
  await openDocuments(page, ["informe.pdf"]);
  await exportCopy(page);
  const dialog = exportDialog(page);
  const save = dialog.getByRole("link", { name: "Guardar", exact: true });
  await expect(dialog).toContainText("La copia está lista", { timeout: 60_000 });

  await expectDownloadFilename(electronApp, () => save.click());
  await expect(dialog).toContainText("El archivo no se guardó");
  await expect(save).toBeVisible();

  await requestClose(electronApp);
  const closing = page.getByRole("alertdialog");
  await expect(closing).toContainText("informe.pdf");
  await closing.getByRole("button", { name: "Seguir editando" }).click();
  await expect(closing).toHaveCount(0);

  await captureDownload(
    electronApp,
    () => save.click(),
    join(electronUserDataDir, "informe-anonimizado.pdf"),
  );
  await expect(dialog).toContainText("Se guardó informe-anonimizado.pdf");
  await dialog.getByRole("button", { name: "Listo" }).click();

  // Ya no hay nada que perder: cierra sin preguntar. Se mira la ventana y no la app, que en
  // macOS sigue abierta sin ventanas.
  const closed = page.waitForEvent("close");
  await requestClose(electronApp);
  await closed;
});

test("una exportación que falla se puede reintentar sin perder la revisión", async ({ page }) => {
  await openDocuments(page, ["informe.pdf"]);
  await page.evaluate(() => {
    type Engine = { export(...args: unknown[]): Promise<unknown> };
    const core = (window as unknown as { __anonlyCore: { engines: { export: Engine } } })
      .__anonlyCore;
    const engine = core.engines.export;
    const original = engine.export.bind(engine);
    let failed = false;
    engine.export = (...args) => {
      if (failed) return original(...args);
      failed = true;
      return Promise.reject(new Error("falla de prueba"));
    };
  });
  await exportCopy(page);
  const dialog = exportDialog(page);
  await expect(dialog.getByRole("alert")).toContainText("No se pudo exportar", {
    timeout: 60_000,
  });
  await dialog.getByRole("button", { name: "Reintentar" }).click();
  await expect(dialog).toContainText("La copia está lista", { timeout: 60_000 });
});

test("exportar varios guarda todo en una carpeta y no pisa lo que había", async ({
  page,
  electronApp,
  electronUserDataDir,
}) => {
  const folder = join(electronUserDataDir, "Salida");
  await mkdir(folder);
  await writeFile(join(folder, "uno-anonimizado.pdf"), "ya estaba");
  await openDocuments(page, ["uno.pdf", "dos.pdf"]);
  await page
    .locator('input[type="file"]')
    .setInputFiles([{ ...(await manyNeutralPagesFile(1)), name: "sin datos.pdf" }]);
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  await expect(tabs.nth(2)).toContainText("Listo para revisar", { timeout: 60_000 });

  await electronApp.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, folder);
  await page.locator('button[aria-haspopup="dialog"]').click();
  await page.getByRole("button", { name: "Exportar varios" }).click();
  const batch = page.getByRole("dialog", { name: "Exportar varios documentos" });
  await expect(batch.getByRole("checkbox", { name: "sin datos.pdf" })).not.toBeChecked();
  await expect(batch).toContainText("No tiene nada para ocultar");
  await batch.getByRole("button", { name: "Elegir carpeta y exportar 2" }).click();
  await expect(batch).toContainText("Se guardaron 2 documentos", { timeout: 60_000 });
  await expect(batch).toContainText("En la carpeta «Salida»");
  expect((await readdir(folder)).sort()).toEqual([
    "dos-anonimizado.pdf",
    "uno-anonimizado (2).pdf",
    "uno-anonimizado.pdf",
  ]);
  await batch.getByRole("button", { name: "Listo" }).click();
  await expect(tabs.nth(0)).toContainText("Exportado");
  await expect(tabs.nth(1)).toContainText("Exportado");

  // Uno exportado sin estar abierto se sigue pudiendo ver.
  await tabs.nth(1).click();
  await expect(page.getByRole("img", { name: /Página 1/ }).first()).toBeVisible();
});
