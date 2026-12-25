import { join } from "node:path";

import type { Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

import { officeMime, wordFile } from "../fixtures/office.js";

import { installBlobUrlTracker, liveBlobUrlCount } from "./support/blobUrlTracker.js";
import { closeVisibleDocument } from "./support/closeDocument.js";
import { captureDownload, expect, openApp, test } from "./support/electronApp.js";
import {
  corruptFile,
  protectedFile,
  textTenPagesFile,
  manyNeutralPagesFile,
} from "./support/fixtures.js";
import { installSettingsOverride } from "./support/settingsOverride.js";

test.setTimeout(150_000);

const READY = /Listo para revisar|Sin exportar/;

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
  // La pestaña de uno en curso no cambia de documento: abre la lista.
  await tabs.nth(1).click();
  const list = page.getByRole("dialog", { name: "Documentos" });
  await expect(list.getByRole("region", { name: "Analizando" })).toContainText("anexo.pdf");
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
  await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
  const download = dialog.getByRole("link", { name: "Guardar" });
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
  await expect(tabs.nth(0)).toContainText("Exportado");
  await expect(tabs.nth(1)).toContainText("Listo para revisar", { timeout: 15000 });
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
    .getByRole("dialog", { name: /^Cancelar el análisis de / })
    .getByRole("button", { name: "Cancelar análisis" })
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
  await expect(second).toContainText("Abriendo…");
  await expect(third).toContainText("En espera");
  const enabled = page.getByRole("checkbox", { name: "Habilitar 34.567.891" });
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  // Pausar antes de que el archivo entre al Core: espera ahí, y el tercero también.
  await page.getByRole("button", { name: /^Analizando 2 de 3/ }).click();
  await page.getByRole("button", { name: "Pausar" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("leer-segundo")));
  await expect(second).toContainText("En pausa");
  await expect(third).toContainText("En espera");
  await page.getByRole("button", { name: "Reanudar" }).click();
  await expect(second).toContainText("Listo para revisar", { timeout: 15000 });
  await expect(third).toContainText("Listo para revisar", { timeout: 15000 });
  await expect(first).toHaveAttribute("aria-selected", "true");
  await second.click();
  await expect(page.getByRole("dialog", { name: "Documentos" })).toHaveCount(0);
  await expect(second).toContainText("Sin exportar");
  await expect(enabled).toBeChecked();
  await third.click();
  await expect(enabled).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Página 1, original" })).toBeVisible();
  await first.click();
  await expect(enabled).not.toBeChecked();
  // ADR-256 §8: el panel ya se ve, pero no acepta cambios hasta que la vista está lista.
  await expect(page.getByRole("img", { name: "Página 1, original" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(enabled).toBeChecked();
  await enabled.click();
  await closeVisibleDocument(page);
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
  // Avisa sin interrumpir la edición: el diálogo no se abre solo.
  await expect(tabs.nth(1)).toContainText("Pide contraseña", { timeout: 20000 });
  const toast = page.getByRole("button", { name: "Escribir la contraseña" });
  await expect(toast).toBeVisible();
  const password = page.getByRole("dialog", { name: /tiene contraseña$/ });
  await expect(password).toHaveCount(0);
  await tabs.nth(1).click();
  await password.getByRole("button", { name: "Ahora no" }).click();
  await expect(tabs.nth(1)).toContainText("Pide contraseña");
  await page.getByRole("button", { name: "Quitar protected.pdf" }).click();
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toContainText("Listo para revisar", { timeout: 15000 });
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
  await page.getByRole("button", { name: "Escribir la contraseña" }).click({ timeout: 15000 });
  const dialog = page.getByRole("dialog", { name: /tiene contraseña$/ });
  await dialog.locator('input[type="password"]').fill("otra");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  await expect(dialog.getByText("La contraseña no es correcta. Probá de nuevo.")).toBeVisible();
  await dialog.locator('input[type="password"]').fill("test1234");
  await dialog.getByRole("button", { name: "Abrir" }).click();
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  await expect(tabs.nth(3)).toContainText("Listo para revisar", { timeout: 15000 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(2)).toContainText("Listo para revisar");
  await expect(tabs.nth(1)).toContainText("No se pudo abrir");
  await tabs.nth(1).click();
  await page.getByRole("button", { name: "Quitar de la lista" }).click();
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
});

test("la lista reordena con el teclado, adelanta y repone lo que se quitó", async ({ page }) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await openApp(page, "networkidle");
  // Sin leer el primero no avanza ninguno: el orden queda quieto para mirarlo.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === "a.pdf") {
        await new Promise<void>((resolve) => {
          window.addEventListener("leer-a", () => resolve(), { once: true });
        });
      }
      return read.call(this);
    };
  });
  const file = await manyNeutralPagesFile(1);
  await page
    .locator('input[type="file"]')
    .setInputFiles(["a", "b", "c", "d"].map((name) => ({ ...file, name: `${name}.pdf` })));
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  const order = async () =>
    (await tabs.allTextContents()).map((text) => /^(.)\.pdf/.exec(text)?.[1]).join("");
  await expect.poll(order).toBe("abcd");
  await page.getByRole("button", { name: /^Analizando 1 de 4/ }).click();
  const list = page.getByRole("dialog", { name: "Documentos" });
  await list.getByRole("button", { name: /^Mover b\.pdf/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(order).toBe("acbd");
  await expect(list.getByRole("button", { name: /^Mover b\.pdf/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect.poll(order).toBe("acdb");
  await expect(list.getByText("b.pdf: lugar 3 de 3 en espera")).toBeAttached();
  await list.getByRole("button", { name: "Analizar primero b.pdf" }).click();
  await expect.poll(order).toBe("abcd");
  await list.getByRole("button", { name: "Quitar c.pdf" }).click();
  await expect.poll(order).toBe("abd");
  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect.poll(order).toBe("abcd");
  await page.evaluate(() => window.dispatchEvent(new Event("leer-a")));
  await expect(page.getByRole("button", { name: "4 documentos" })).toBeVisible({ timeout: 30000 });
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
});

test("una cola de PDF y Word conserva las salidas de cada archivo y libera las vistas al cerrar", async ({
  page,
  electronApp,
}, testInfo) => {
  await installSettingsOverride(page, { nerEnabled: false });
  await installBlobUrlTracker(page);
  await openApp(page, "networkidle");
  await page.locator('input[type="file"]').setInputFiles([
    { ...(await textTenPagesFile()), name: "informe.pdf" },
    { name: "anexo.docx", mimeType: officeMime.docx, buffer: Buffer.from(await wordFile()) },
  ]);
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  await expect(tabs.nth(1)).toContainText(READY, { timeout: 90000 });
  await tabs.nth(1).click();
  const exportButton = page.getByRole("button", { name: "Exportar", exact: true });
  await exportButton.click();
  const dialog = page.getByRole("dialog", { name: "Exportar documento anonimizado" });
  await expect(dialog.getByRole("combobox", { name: "Salida" })).toContainText("Word limpio");
  await dialog.getByRole("button", { name: "Exportar", exact: true }).click();
  const download = dialog.getByRole("link", { name: "Guardar" });
  await expect(download).toBeVisible({ timeout: 30000 });
  await expect(download).toHaveAttribute("download", "anexo-anonimizado.docx");
  // «Listo» aparece solo con la copia guardada, así que se guarda de verdad.
  await captureDownload(
    electronApp,
    () => download.click(),
    testInfo.outputPath("anexo-anonimizado.docx"),
  );
  await dialog.getByRole("button", { name: "Listo" }).click();
  // El aviso nombra el que falta exportar y lleva ahí.
  // Exacto: el lector de pantalla recibe el mismo texto, un momento, dentro del aviso entero.
  await expect(page.getByText("Sigue sin exportar informe.pdf.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ir a ese documento" }).click();
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await exportButton.click();
  await expect(dialog.getByRole("combobox", { name: "Salida" })).toContainText("PDF de imagen");
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  for (let remaining = 1; remaining >= 0; remaining--) {
    await closeVisibleDocument(page);
    await expect(tabs).toHaveCount(remaining);
  }
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible();
  await expect.poll(() => liveBlobUrlCount(page), { timeout: 15000 }).toBe(0);
});

test("los Word que esperan se convierten juntos y cada uno conserva lo suyo (ADR-260)", async ({
  page,
}) => {
  await installSettingsOverride(page, { nerEnabled: false });
  // Una conversión suelta termina su worker y, con él, LibreOffice: se anota qué
  // worker recibió cada una.
  await page.addInitScript(() => {
    const seen: number[] = [];
    const ids = new WeakMap<Worker, number>();
    let next = 0;
    const post = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const message = args[0] as { type?: string; jobType?: string } | undefined;
      if (message?.type === "RUN" && message.jobType === "convert-office") {
        if (!ids.has(this)) ids.set(this, next++);
        seen.push(ids.get(this) ?? -1);
      }
      post.apply(this, args);
    };
    Object.assign(window, { __conversions: seen });
  });
  await openApp(page, "networkidle");
  const numbers = ["34.567.891", "28.456.789", "31.234.567", "25.678.912"];
  const words = await Promise.all(
    numbers.map(async (dni, index) => ({
      name: `nota-${index + 1}.docx`,
      mimeType: officeMime.docx,
      buffer: Buffer.from(await wordFile([`El DNI es ${dni}.`])),
    })),
  );
  await page.locator('input[type="file"]').setInputFiles(words);
  const tabs = page.getByRole("tablist", { name: "Documentos" }).getByRole("tab");
  for (let index = 0; index < words.length; index += 1) {
    await expect(tabs.nth(index)).toContainText(READY, { timeout: 90_000 });
  }
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  for (const [index, dni] of numbers.entries()) {
    await tabs.nth(index).click();
    await expect(page.getByRole("checkbox", { name: `Habilitar ${dni}` })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /^Habilitar \d/ })).toHaveCount(1);
  }
  // El primero, solo; los otros tres, con LibreOffice abierto una sola vez.
  const conversions = await page.evaluate(
    () => (window as typeof window & { __conversions?: number[] }).__conversions,
  );
  expect(conversions).toEqual([0, 1, 1, 1]);
});
