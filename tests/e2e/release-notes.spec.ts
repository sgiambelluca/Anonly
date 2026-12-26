/** ADR-216. El pie y la primera entrada deben coincidir con el shell que se ejecuta. */
import { expect, openApp, test } from "./support/electronApp.js";
import { setContentSizeAndWait } from "./support/windowSize.js";

for (const theme of ["light", "dark"]) {
  test(`Novedades muestra la versión instalada y el historial en tema ${theme}`, async ({
    page,
    electronApp,
  }, info) => {
    await page.addInitScript((theme) => {
      localStorage.setItem("anonly:settings", JSON.stringify({ theme }));
    }, theme);
    await openApp(page);
    await setContentSizeAndWait(page, electronApp, { width: 1024, height: 600 });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(
      theme,
    );
    const version = await electronApp.evaluate(({ app }) => app.getVersion());
    const trigger = page.getByRole("button", { name: `Anonly ${version} Novedades`, exact: true });
    const panel = page.getByRole("region", { name: "Novedades" });
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole("heading", { level: 3 }).first()).toHaveText(version);
    await expect(panel.getByText("Instalada", { exact: true })).toBeInViewport();
    await expect(panel.getByRole("link")).toHaveCount(0);
    await panel.screenshot({ path: info.outputPath(`novedades-${theme}.png`) });

    // La barra de desplazamiento empieza debajo de la línea del título.
    expect(await panel.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
    // Las dos medidas en el mismo cuadro: el pie todavía puede estar entrando con su animación.
    const gap = await panel.evaluate((node) => {
      const [title, notes] = node.querySelectorAll(":scope > div");
      return notes!.getBoundingClientRect().top - title!.getBoundingClientRect().bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
    const notes = panel.locator(":scope > div").nth(1);
    expect(await notes.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);

    const firstRelease = panel.getByRole("heading", { name: "1.0.0", exact: true });
    await firstRelease.scrollIntoViewIfNeeded();
    await expect(firstRelease).toBeInViewport();
    const close = panel.getByRole("button", { name: "Cerrar novedades" });
    await expect(close).toBeInViewport();
    await close.click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    await page.getByText("Software libre, licencia MIT", { exact: true }).click();
    await expect(panel).toBeHidden();
  });
}
