import { officeMime, wordFile } from "../fixtures/office.js";

import { installBlobUrlTracker, liveBlobUrlCount } from "./support/blobUrlTracker.js";
import { expect, expectDownloadFilename, openApp, test } from "./support/electronApp.js";
import {
  corruptFile,
  protectedFile,
  textTenPagesFile,
  manyNeutralPagesFile,
} from "./support/fixtures.js";
import { installSettingsOverride } from "./support/settingsOverride.js";

test.setTimeout(150_000);

test("tres pestañas independientes, solo se puede abrir lo que ya se analizó", async ({ page }) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  // Detener solamente la lectura del segundo archivo para poder verificar el
  // orden incluso en un equipo que resuelva las tres importaciones enseguida.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === "segundo.pdf") {
        await new Promise<void>((resolve) => {
          window.addEventListener("leer-segundo", () => resolve(), { once: true });
        });
      }
      return read.call(this);
    };
  });
  const file = await textTenPagesFile();
  await page.locator('input[type="file"]').setInputFiles([
    { ...file, name: "primero.pdf" },
    { ...file, name: "segundo.pdf" },
    { ...(await manyNeutralPagesFile(2)), name: "tercero.pdf" },
  ]);
  const tabs = page.getByRole("tablist", { name: "Documentos" });
  const first = tabs.getByRole("tab", { name: /primero.pdf/ });
  const second = tabs.getByRole("tab", { name: /segundo.pdf/ });
  const third = tabs.getByRole("tab", { name: /tercero.pdf/ });
  await expect(first).toHaveAttribute("aria-selected", "true", { timeout: 20000 });
  await expect(second).toBeDisabled();
  await expect(third).toBeDisabled();
  await expect(third).toContainText("En espera");
  const enabled = page.getByRole("checkbox", { name: "Habilitar 34.567.891" });
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  await page.getByRole("button", { name: "Pausar cola" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("leer-segundo")));
  await expect(second).toBeEnabled({ timeout: 15000 });
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(third).toBeDisabled();
  await second.click();
  await expect(enabled).toBeChecked();
  await page.getByRole("button", { name: "Reanudar cola" }).click();
  await expect(third).toBeEnabled({ timeout: 15000 });
  await third.click();
  await expect(enabled).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Página 1, original" })).toBeVisible();
  await first.click();
  await expect(enabled).not.toBeChecked();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(enabled).toBeChecked();
  await enabled.click();
  await page.getByRole("button", { name: "Cerrar documento" }).click();
  await page
    .getByRole("dialog", { name: "Cerrar documento" })
    .getByRole("button", { name: "Cerrar documento" })
    .click();
  await expect(first).toHaveCount(0);
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(enabled).toBeChecked();
});

test("un error y una contraseña se resuelven sin reemplazar la pestaña abierta", async ({
  page,
}) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  await page.locator('input[type="file"]').setInputFiles(await manyNeutralPagesFile(1));
  await page.getByRole("button", { name: "Agregar documentos" }).waitFor({ timeout: 15000 });
  await page
    .locator('input[type="file"]')
    .setInputFiles([await corruptFile(), await protectedFile(), await textTenPagesFile()]);
  const dialog = page.getByRole("dialog", { name: "El documento tiene contraseña" });
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await dialog.locator('input[type="password"]').fill("test1234");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  await expect(tabs.nth(3)).toBeEnabled({ timeout: 15000 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(1)).toBeDisabled();
  await expect(tabs.nth(2)).toBeEnabled();
});

test("una cola de PDF y Word conserva las salidas de cada archivo y libera las vistas al cerrar", async ({
  page,
  electronApp,
}) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await installBlobUrlTracker(page);
  await openApp(page, "networkidle");
  await page.locator('input[type="file"]').setInputFiles([
    { ...(await textTenPagesFile()), name: "informe.pdf" },
    { name: "anexo.docx", mimeType: officeMime.docx, buffer: Buffer.from(await wordFile()) },
  ]);
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  await expect(tabs.nth(1)).toBeEnabled({ timeout: 90000 });
  await tabs.nth(1).click();
  const exportButton = page.getByRole("button", { name: "Exportar", exact: true });
  await exportButton.click();
  const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
  await expect(dialog.getByRole("combobox", { name: "Salida" })).toContainText("Word limpio");
  await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
  const download = dialog.getByRole("link", { name: "Descargar" });
  await expect(download).toBeVisible({ timeout: 30000 });
  expect(await expectDownloadFilename(electronApp, () => download.click())).toBe(
    "anexo-anonimizado.docx",
  );
  await dialog.getByRole("button", { name: "Listo" }).click();
  await tabs.nth(0).click();
  await exportButton.click();
  await expect(dialog.getByRole("combobox", { name: "Salida" })).toContainText("PDF de imagen");
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  for (let remaining = 1; remaining >= 0; remaining--) {
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await page
      .getByRole("dialog", { name: "Cerrar documento" })
      .getByRole("button", { name: "Cerrar documento" })
      .click();
    await expect(tabs).toHaveCount(remaining);
  }
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible();
  await expect.poll(() => liveBlobUrlCount(page), { timeout: 15000 }).toBe(0);
});
