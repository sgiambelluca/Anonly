import { describe, expect, it, vi } from "vitest";

import { createCloseGuard, type CancelableEvent } from "../close-guard";

function setup() {
  const deps = { ask: vi.fn(), closeWindow: vi.fn(), quit: vi.fn() };
  return { deps, guard: createCloseGuard(deps) };
}

function closing(defaultPrevented = false): CancelableEvent & { preventDefault: () => void } {
  return { defaultPrevented, preventDefault: vi.fn() };
}

describe("cerrar con trabajo sin exportar (ADR-280 §1)", () => {
  it("sin trabajo pendiente cierra sin preguntar", () => {
    const { deps, guard } = setup();
    const event = closing();
    guard.onWindowClose(event);
    guard.onBeforeQuit(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("frena, pregunta y sigue con lo que se había pedido", () => {
    for (const kind of ["close", "quit"] as const) {
      const { deps, guard } = setup();
      guard.setUnsavedWork(true);
      const event = closing();
      if (kind === "close") guard.onWindowClose(event);
      else guard.onBeforeQuit(event);
      expect(event.preventDefault).toHaveBeenCalledOnce();
      expect(deps.ask).toHaveBeenCalledOnce();

      guard.answer(true);
      expect(deps.closeWindow).toHaveBeenCalledTimes(kind === "close" ? 1 : 0);
      expect(deps.quit).toHaveBeenCalledTimes(kind === "quit" ? 1 : 0);

      // El cierre que se dispara ahora pasa, también en cascada.
      const again = closing();
      guard.onWindowClose(again);
      guard.onBeforeQuit(again);
      expect(again.preventDefault).not.toHaveBeenCalled();
    }
  });

  it("«Seguir editando» no cierra, y la próxima vez vuelve a preguntar", () => {
    const { deps, guard } = setup();
    guard.setUnsavedWork(true);
    guard.onWindowClose(closing());
    guard.answer(false);
    expect(deps.closeWindow).not.toHaveBeenCalled();
    guard.onWindowClose(closing());
    expect(deps.ask).toHaveBeenCalledTimes(2);
  });

  it("una respuesta sin pregunta, o que no es un booleano, no hace nada", () => {
    const { deps, guard } = setup();
    guard.answer(true);
    guard.setUnsavedWork("sí");
    guard.onWindowClose(closing());
    expect(deps.ask).not.toHaveBeenCalled();
    expect(deps.closeWindow).not.toHaveBeenCalled();
  });

  it("si la pantalla no responde, o ya se confirmó, cierra sin preguntar", () => {
    const { deps, guard } = setup();
    guard.setUnsavedWork(true);
    guard.setResponsive(false);
    guard.onWindowClose(closing());
    guard.setResponsive(true);
    guard.approve();
    guard.onBeforeQuit(closing());
    expect(deps.ask).not.toHaveBeenCalled();
    guard.revoke();
    guard.onBeforeQuit(closing());
    expect(deps.ask).toHaveBeenCalledOnce();
  });

  it("una ventana nueva empieza de cero", () => {
    const { deps, guard } = setup();
    guard.approve();
    guard.reset();
    guard.setUnsavedWork(true);
    guard.onWindowClose(closing());
    expect(deps.ask).toHaveBeenCalledOnce();
  });
});
