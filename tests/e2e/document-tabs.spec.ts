import { join } from "node:path";

import type { Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

import { officeMime, wordFile } from "../fixtures/office.js";

import { installBlobUrlTracker, liveBlobUrlCount } from "./support/blobUrlTracker.js";
import {
  captureDownload,
  expect,
  expectDownloadFilename,
  openApp,
  test,
} from "./support/electronApp.js";
import {
  corruptFile,
  protectedFile,
  textTenPagesFile,
  manyNeutralPagesFile,
} from "./support/fixtures.js";
import { installSettingsOverride } from "./support/settingsOverride.js";

test.setTimeout(150_000);

// Intercalar las operaciones sin depender de la velocidad del equipo.
// Solo se demora la llamada elegida. Los dos motores ejecutan el trabajo real.
async function holdDetection(page: Page, until: "EXPORT_STARTED" | "PIPELINE_CANCELLED") {
  return page.evaluateHandle((event) => {
    type Core = {
      bus: {
        on(channel: string, event: string, run: (payload: { documentId: string }) => void): unknown;
      };
      engines: { regex: { process(...args: unknown[]): Promise<unknown> } };
    };
    const core = (window as typeof window & { __anonlyCore?: Core }).__anonlyCore;
    if (!core) throw new Error("Falta el Core de pruebas");
    const { regex } = core.engines;
    const process = regex.process.bind(regex);
    const imported: string[] = [];
    const ready: string[] = [];
    const finished: string[] = [];
    let waiting = false;
    let releasedBy = "";
    core.bus.on("pipeline", "DOCUMENT_IMPORTED", ({ documentId }) => imported.push(documentId));
    core.bus.on("pipeline", "PIPELINE_READY", ({ documentId }) => ready.push(documentId));
    core.bus.on("export", "EXPORT_FINISHED", ({ documentId }) => finished.push(documentId));
    const release = new Promise<void>((resolve) => {
      core.bus.on(event === "EXPORT_STARTED" ? "export" : "pipeline", event, ({ documentId }) => {
        if (!waiting) return;
        releasedBy = documentId;
        resolve();
      });
    });
    let turn = 0;
    regex.process = async (...args: unknown[]) => {
      turn++;
      if (turn === (event === "EXPORT_STARTED" ? 2 : 1)) {
        waiting = true;
        await release;
        waiting = false;
      }
      return process(...args);
    };
    return () => ({ waiting, imported, ready, finished, releasedBy });
  }, until);
}

test("exporta el PDF seleccionado mientras otro documento está en detección", async ({
  page,
  electronApp,
  electronUserDataDir,
}) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  const state = await holdDetection(page, "EXPORT_STARTED");
  await page.locator('input[type="file"]').setInputFiles([
    { ...(await textTenPagesFile()), name: "informe.pdf" },
    { ...(await manyNeutralPagesFile(2)), name: "anexo.pdf" },
  ]);
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  await expect.poll(() => state.evaluate((read) => read().waiting), { timeout: 20000 }).toBe(true);
  await expect(tabs.nth(1)).toBeDisabled();
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
  await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
  const download = dialog.getByRole("link", { name: "Descargar" });
  await expect(download).toBeVisible({ timeout: 60000 });
  await expect(download).toHaveAttribute("download", "informe-anonimizado.pdf");
  const bytes = await captureDownload(
    electronApp,
    () => download.click(),
    join(electronUserDataDir, "exportado.pdf"),
    30000,
  );
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(10);
  await dialog.getByRole("button", { name: "Listo" }).click();
  await expect(tabs.nth(1)).toBeEnabled({ timeout: 15000 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  const { ready, finished, imported, releasedBy } = await state.evaluate((read) => read());
  expect(imported).toHaveLength(2);
  expect(ready).toEqual(imported);
  expect(releasedBy).toBe(imported[0]);
  expect(finished).toEqual([imported[0]]);
  await tabs.nth(1).click();
  await expect(page.getByRole("checkbox", { name: "Habilitar 34.567.891" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Página 1, original" })).toBeVisible();
});

test("cancelar la primera detección abre el siguiente documento una sola vez", async ({ page }) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  const state = await holdDetection(page, "PIPELINE_CANCELLED");
  await page
    .locator('input[type="file"]')
    .setInputFiles([await manyNeutralPagesFile(2), await textTenPagesFile()]);
  await expect.poll(() => state.evaluate((read) => read().waiting), { timeout: 20000 }).toBe(true);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Cancelar procesamiento" })
    .getByRole("button", { name: "Cancelar procesamiento" })
    .click();
  await expect(page.getByRole("checkbox", { name: "Habilitar 34.567.891" })).toBeChecked({
    timeout: 20000,
  });
  const { ready, imported, releasedBy } = await state.evaluate((read) => read());
  expect(imported).toHaveLength(2);
  expect(releasedBy).toBe(imported[0]);
  expect(ready).toEqual([imported[1]]);
  await expect(page.getByRole("tablist", { name: "Documentos" }).getByRole("tab")).toHaveCount(1);
});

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

test("cancelar el protegido en segundo plano conserva la edición y continúa la cola", async ({
  page,
}) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  const input = page.locator('input[type="file"]');
  await input.setInputFiles(await textTenPagesFile());
  const enabled = page.getByRole("checkbox", { name: "Habilitar 34.567.891" });
  await enabled.click({ timeout: 20000 });
  await expect(enabled).not.toBeChecked();
  await input.setInputFiles([await protectedFile(), await manyNeutralPagesFile(2)]);
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  const password = page.getByRole("dialog", { name: "El documento tiene contraseña" });
  await expect(password).toBeVisible({ timeout: 20000 });
  await password.getByRole("button", { name: "Cancelar" }).click();
  await page
    .getByRole("dialog", { name: "Cerrar documento" })
    .getByRole("button", { name: "Cerrar documento" })
    .click();
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toBeEnabled({ timeout: 15000 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(enabled).not.toBeChecked();
  await page.keyboard.press("ControlOrMeta+z");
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
