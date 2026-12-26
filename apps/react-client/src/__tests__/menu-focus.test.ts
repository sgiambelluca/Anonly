import { describe, expect, it } from "vitest";

import { nextMenuIndex } from "../components/common/useMenuFocus.js";

describe("nextMenuIndex", () => {
  it("recorre con las flechas y da la vuelta", () => {
    expect(nextMenuIndex("ArrowDown", 0, 3)).toBe(1);
    expect(nextMenuIndex("ArrowDown", 2, 3)).toBe(0);
    expect(nextMenuIndex("ArrowUp", 0, 3)).toBe(2);
    expect(nextMenuIndex("ArrowUp", -1, 3)).toBe(2);
  });

  it("Inicio y Fin van a las puntas; las demás teclas no son del menú", () => {
    expect(nextMenuIndex("Home", 2, 3)).toBe(0);
    expect(nextMenuIndex("End", 0, 3)).toBe(2);
    expect(nextMenuIndex("Enter", 0, 3)).toBeNull();
    expect(nextMenuIndex("ArrowDown", 0, 0)).toBeNull();
  });
});
