import { describe, expect, it } from "vitest";

import { CRASH_LOOP_WINDOW_MS, createCrashPolicy } from "../crash-policy";

describe("caídas de la pantalla (ADR-280 §4)", () => {
  it("la primera vuelve a cargar, y otra enseguida termina", () => {
    let now = 0;
    const onCrash = createCrashPolicy(() => now);
    expect(onCrash("crashed")).toBe("recover");
    now += CRASH_LOOP_WINDOW_MS - 1;
    expect(onCrash("oom")).toBe("give-up");
  });

  it("dos caídas separadas se recuperan las dos", () => {
    let now = 0;
    const onCrash = createCrashPolicy(() => now);
    expect(onCrash("crashed")).toBe("recover");
    now += CRASH_LOOP_WINDOW_MS;
    expect(onCrash("crashed")).toBe("recover");
  });

  it("una salida normal no cuenta", () => {
    const onCrash = createCrashPolicy(() => 0);
    expect(onCrash("clean-exit")).toBe("ignore");
    expect(onCrash("crashed")).toBe("recover");
  });
});
