import { afterEach, describe, expect, it, vi } from "vitest";

const initCore = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("../core-adapter/index.js", () => ({ initCore }));

import { startCore, useCoreStart } from "../core-adapter/coreStart.js";

// ADR-281 §7: el motor que no arranca se dice y se puede reintentar.

afterEach(() => {
  vi.restoreAllMocks();
  useCoreStart.setState({ status: "starting" });
});

describe("startCore", () => {
  it("queda listo cuando el Core arranca", async () => {
    initCore.mockResolvedValueOnce();
    await startCore();
    expect(useCoreStart.getState().status).toBe("ready");
  });

  it("un fallo queda a la vista, y el reintento avisa mientras prueba", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    initCore.mockRejectedValueOnce(new Error("sin motor"));
    await startCore();
    expect(useCoreStart.getState().status).toBe("failed");

    initCore.mockResolvedValueOnce();
    const retry = startCore();
    expect(useCoreStart.getState().status).toBe("retrying");
    await retry;
    expect(useCoreStart.getState().status).toBe("ready");
  });
});
