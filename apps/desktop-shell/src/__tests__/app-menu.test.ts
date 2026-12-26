import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";

import { appMenuTemplate } from "../app-menu";

function items(platform: NodeJS.Platform, isPackaged: boolean): MenuItemConstructorOptions[] {
  return appMenuTemplate({ platform, isPackaged }).flatMap((menu) => [
    menu,
    ...(menu.submenu as MenuItemConstructorOptions[]),
  ]);
}

const roles = (platform: NodeJS.Platform, isPackaged: boolean): readonly string[] =>
  items(platform, isPackaged).flatMap(({ role }) => (role === undefined ? [] : [role]));

describe("menú de la aplicación (ADR-280 §3)", () => {
  it("nunca ofrece recargar", () => {
    for (const platform of ["win32", "darwin", "linux"] as const) {
      for (const isPackaged of [true, false]) {
        const all = roles(platform, isPackaged);
        expect(all).not.toContain("reload");
        expect(all).not.toContain("forceReload");
        // Estos menús ya armados traen los textos en inglés, y `viewMenu` recarga.
        expect(all.filter((role) => role.endsWith("Menu"))).toEqual([]);
      }
    }
  });

  it("todo lo que se lee tiene su texto en español", () => {
    for (const item of items("darwin", false)) {
      if (item.type !== "separator") expect(item.label).toBeTruthy();
    }
  });

  it("macOS conserva copiar y pegar, y las herramientas de desarrollo no salen empaquetadas", () => {
    expect(roles("darwin", true)).toEqual(expect.arrayContaining(["copy", "paste", "quit"]));
    expect(roles("win32", true)).not.toContain("toggleDevTools");
    expect(roles("win32", false)).toContain("toggleDevTools");
  });
});
