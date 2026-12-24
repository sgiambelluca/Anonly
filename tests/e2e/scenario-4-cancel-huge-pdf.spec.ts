/**
 * Escenario 4 (`docs/architecture/07_Performance_Strategy.md` §11.3, item 4):
 * "Cargar PDF enorme → cancelar a mitad → verificar cese de CPU < 200 ms."
 *
 * Fixture (ADR-048 §2, `tests/fixtures/README.md` fila 4): `manyNeutralPagesFile`
 * (`support/fixtures.ts`) genera un PDF grande en memoria con texto neutro —
 * ya promovida y usada por `viewer-scroll-jump.spec.ts` como precedente. No
 * hace falta `huge-1000p.pdf` ni Git LFS (ADR-048 §2, fila 4 de la tabla).
 *
 * SLA del proyecto (`07_Performance_Strategy.md` §1: "Cancelación efectiva
 * < 200 ms desde input hasta cese de CPU"): el mecanismo es
 * `AbortController.abort()` (`abortRegistry.abort(documentId)`,
 * `packages/anonymization-core/src/orchestrator.ts`), síncrono por diseño —
 * no depende de I/O ni de un tick de cola de eventos. Medir milisegundos de
 * punta a punta *desde Playwright* mezclaría esa latencia real del Core con
 * el overhead de automatización del navegador (click → evento DOM → React →
 * store → re-render), que por sí solo puede superar 200 ms en un Chromium
 * headless sin relación alguna con el SLA del Core. Por eso este spec
 * verifica lo que SÍ es determinista y observable desde E2E — mismo criterio
 * que ADR-048 §3 aplicó al Escenario 7 (memoria): el **flujo** (cancelar
 * confirma y el stage pasa a "Cancelado" con margen generoso, no ajustado a
 * 200 ms) y, sobre todo, el **cese de actividad** (una vez cancelado, no
 * llega más `PIPELINE_PROGRESS` que delate CPU corriendo en segundo plano).
 * La medición fina de nanosegundos del propio `AbortController` es
 * responsabilidad de un test de Core (`tests/cancel/`, gate `pnpm test:cancel`,
 * Hito 11, `07_Performance_Strategy.md` §11.4) — no existe todavía en este PR.
 */

import { expect, openApp, test } from "./support/electronApp.js";
import { manyNeutralPagesFile } from "./support/fixtures.js";

const PAGE_COUNT = 500;

test.setTimeout(120_000);

test("cargar PDF enorme, cancelar a mitad del procesamiento y verificar cese de actividad", async ({
  page,
}) => {
  await openApp(page, "networkidle");

  const file = await manyNeutralPagesFile(PAGE_COUNT);
  await page.locator('input[type="file"]').setInputFiles(file);

  // "a mitad del procesamiento": con 500 páginas (Regex y NER reales) hay
  // sobrado margen para cancelar bien antes de `Ready`.
  const cancelButton = page.getByRole("button", { name: "Cancelar", exact: true });
  await expect(cancelButton).toBeVisible({ timeout: 30_000 });
  await cancelButton.click();
  const confirmDialog = page.getByRole("dialog", { name: /^Cancelar el análisis de / });
  await expect(confirmDialog).toBeVisible();

  const confirmClickedAt = Date.now();
  await confirmDialog.getByRole("button", { name: "Cancelar análisis" }).click();

  // Cancelar el único documento vuelve al inicio (ADR-256 §6), con margen
  // generoso frente al SLA de 200 ms del Core (ver comentario de cabecera: el
  // margen absorbe overhead de Playwright/React, no mide el SLA en sí).
  const start = page.getByRole("button", { name: "Elegir archivo" });
  await expect(start).toBeVisible({ timeout: 5_000 });
  expect(
    Date.now() - confirmClickedAt,
    "tiempo hasta volver al inicio (incluye overhead de automatización, no es el SLA del Core)",
  ).toBeLessThan(5_000);
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Cese de actividad: un `PIPELINE_PROGRESS` tardío volvería a montar la
  // pantalla de análisis. Se comprueba con una ventana muy por encima del SLA.
  await page.waitForTimeout(500);
  await expect(start).toBeVisible();
  await expect(cancelButton).toHaveCount(0);
});
