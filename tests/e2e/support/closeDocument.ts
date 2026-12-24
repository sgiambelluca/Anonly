import type { Page } from "@playwright/test";

/**
 * Cierra el documento que se está viendo desde la × de su pestaña y confirma
 * (ADR-256 §6). Sirve con uno o con varios. El diálogo lleva el nombre del
 * documento, y por eso se busca por el comienzo del título.
 */
export async function closeVisibleDocument(page: Page, timeout = 30_000): Promise<void> {
  await page
    .getByRole("tablist", { name: "Documentos", exact: true })
    .locator('[data-active="true"]')
    .getByRole("button", { name: /^Cerrar documento/ })
    .click({ timeout });
  const dialog = page.getByRole("dialog", { name: /^Cerrar / });
  await dialog.getByRole("button", { name: "Cerrar documento" }).click();
  await dialog.waitFor({ state: "hidden" });
}
