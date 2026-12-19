/**
 * Las dos mitades de ADR-126 §3, que son asimétricas a propósito:
 *
 * - `persist()` **no** escribe `nerEnabled`. Desde ADR-126 la detección de
 *   nombres no es una preferencia y nada en la app la apaga, así que no hay
 *   nada que guardar. Si volviera a escribirse, un `false` que quedara en
 *   `localStorage` dejaría la app sin detección de nombres para siempre y sin
 *   ningún control con el que volver, que es exactamente el modo de falla que
 *   el ADR evita.
 * - `load()` **sí** lo lee si está presente. Es el canal de override por el
 *   que seis specs E2E arrancan sin NER (`tests/e2e/support/settingsOverride.ts`)
 *   en vez de descargar y correr el modelo en cada uno. Si esta mitad se cae,
 *   la suite sigue en verde y se vuelve mucho más lenta, sin que nada avise.
 *
 * `localStorage` se stubea porque los tests de `apps/react-client` corren en
 * Node sin jsdom (mismo criterio que el resto de este directorio).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installsWithoutAsking,
  searchesAutomatically,
  useSettingsStore,
} from "../store/settings.store.js";

const STORAGE_KEY = "anonly:settings";

function stubLocalStorage(initial?: string): { readonly written: () => string | null } {
  let stored: string | null = initial ?? null;
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => (key === STORAGE_KEY ? stored : null),
      setItem: (key: string, value: string) => {
        if (key === STORAGE_KEY) stored = value;
      },
    },
  });
  return { written: () => stored };
}

describe("settings.store persistence", () => {
  beforeEach(() => {
    useSettingsStore.setState({
      language: "es",
      performancePreset: "auto",
      nerEnabled: true,
      ocrLanguages: ["spa", "eng"],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not write nerEnabled, so a stale false can never outlive the session", () => {
    const storage = stubLocalStorage();
    useSettingsStore.setState({ nerEnabled: false });

    useSettingsStore.getState().persist();

    const raw = storage.written();
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? "{}")).not.toHaveProperty("nerEnabled");
  });

  it("still writes the settings that are the user's to choose", () => {
    const storage = stubLocalStorage();
    useSettingsStore.setState({ language: "en", performancePreset: "low", ocrLanguages: ["spa"] });

    useSettingsStore.getState().persist();

    expect(JSON.parse(storage.written() ?? "{}")).toMatchObject({
      language: "en",
      performancePreset: "low",
      ocrLanguages: ["spa"],
    });
  });

  it("clears a nerEnabled left over by an older version on the first persist", () => {
    const storage = stubLocalStorage(JSON.stringify({ language: "es", nerEnabled: false }));

    useSettingsStore.getState().persist();

    expect(JSON.parse(storage.written() ?? "{}")).not.toHaveProperty("nerEnabled");
  });

  it("still honours a persisted nerEnabled on load: it is the E2E override channel", () => {
    stubLocalStorage(JSON.stringify({ nerEnabled: false }));

    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().nerEnabled).toBe(false);
  });

  it("leaves nerEnabled on when nothing overrode it", () => {
    stubLocalStorage(JSON.stringify({ language: "en" }));

    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().nerEnabled).toBe(true);
  });
});

describe("updateMode (ADR-195)", () => {
  beforeEach(() => {
    // Desde el default REAL del módulo (`getInitialState()`), no forzando el
    // literal que se espera: así "arranca en notify" puede fallar.
    useSettingsStore.setState(useSettingsStore.getInitialState());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("arranca en notify: busca y pregunta antes de instalar", () => {
    // Reemplazarle la app en silencio a alguien que está anonimizando pericias
    // es lo que erosiona la confianza en una herramienta que se vende como
    // local (ADR-131 §3). El default es preguntar.
    expect(useSettingsStore.getInitialState().updateMode).toBe("notify");
  });

  it("se persiste, sobrevive a una sesión nueva y no escribe las claves viejas", () => {
    const storage = stubLocalStorage();
    useSettingsStore.setState({ updateMode: "install" });
    useSettingsStore.getState().persist();

    const written = JSON.parse(storage.written() ?? "{}") as Record<string, unknown>;
    expect(written).toHaveProperty("updateMode", "install");
    expect(written).not.toHaveProperty("autoUpdate");
    expect(written).not.toHaveProperty("checkUpdates");

    useSettingsStore.setState(useSettingsStore.getInitialState());
    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().updateMode).toBe("install");
  });

  // ADR-195 §2: la tabla de migración, combinación por combinación.
  it.each([
    [{ checkUpdates: false, autoUpdate: true }, "off"],
    [{ checkUpdates: false, autoUpdate: false }, "off"],
    [{ checkUpdates: false }, "off"],
    [{ checkUpdates: true, autoUpdate: true }, "install"],
    [{ autoUpdate: true }, "install"],
    [{ checkUpdates: true, autoUpdate: false }, "notify"],
    [{ checkUpdates: true }, "notify"],
    [{ language: "en" }, "notify"],
  ] as const)("sin updateMode guardado, %j carga como %s", (stored, expected) => {
    stubLocalStorage(JSON.stringify(stored));
    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().updateMode).toBe(expected);
  });

  it("un updateMode guardado gana sobre las claves viejas", () => {
    stubLocalStorage(JSON.stringify({ updateMode: "off", checkUpdates: true, autoUpdate: true }));
    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().updateMode).toBe("off");
  });

  it("un updateMode desconocido carga como notify", () => {
    stubLocalStorage(JSON.stringify({ updateMode: "siempre", checkUpdates: false }));
    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().updateMode).toBe("notify");
  });

  it("load() no escribe: la migración se repite hasta el primer persist()", () => {
    const stored = JSON.stringify({ checkUpdates: false });
    const storage = stubLocalStorage(stored);
    useSettingsStore.getState().load();

    expect(storage.written()).toBe(stored);
  });

  it("solo off deja de buscar, y solo install instala sin preguntar", () => {
    expect((["install", "notify", "off"] as const).map(searchesAutomatically)).toEqual([
      true,
      true,
      false,
    ]);
    expect((["install", "notify", "off"] as const).map(installsWithoutAsking)).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("theme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useSettingsStore.setState({ theme: "system" });
  });

  it('arranca en "system": la mayoría ya eligió una vez a nivel del sistema', () => {
    expect(useSettingsStore.getState().theme).toBe("system");
  });

  it("se persiste y sobrevive a una sesión nueva", () => {
    const storage = stubLocalStorage();
    useSettingsStore.setState({ theme: "dark" });
    useSettingsStore.getState().persist();

    expect(JSON.parse(storage.written() ?? "{}")).toHaveProperty("theme", "dark");

    useSettingsStore.setState({ theme: "light" });
    useSettingsStore.getState().load();

    expect(useSettingsStore.getState().theme).toBe("dark");
  });
});

describe("migración de performancePreset (ADR-194 §5)", () => {
  beforeEach(() => {
    useSettingsStore.setState(useSettingsStore.getInitialState());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const loadWith = (stored: Record<string, unknown>) => {
    const storage = stubLocalStorage(JSON.stringify(stored));
    useSettingsStore.getState().load();
    return { preset: useSettingsStore.getState().performancePreset, storage };
  };

  it("un `high` sin versión carga como `auto`", () => {
    expect(loadWith({ performancePreset: "high" }).preset).toBe("auto");
  });

  it("un `high` con una versión menor que 2 carga como `auto`", () => {
    expect(loadWith({ performancePreset: "high", settingsVersion: 1 }).preset).toBe("auto");
  });

  it("un `high` con `settingsVersion: 2` carga como `high`", () => {
    expect(loadWith({ performancePreset: "high", settingsVersion: 2 }).preset).toBe("high");
  });

  it("`low` y `auto` sin versión se conservan", () => {
    expect(loadWith({ performancePreset: "low" }).preset).toBe("low");
    expect(loadWith({ performancePreset: "auto" }).preset).toBe("auto");
  });

  it("`medium` y `ultra` guardados se conservan", () => {
    expect(loadWith({ performancePreset: "medium", settingsVersion: 2 }).preset).toBe("medium");
    expect(loadWith({ performancePreset: "ultra", settingsVersion: 2 }).preset).toBe("ultra");
  });

  it("un valor desconocido carga como `auto`", () => {
    useSettingsStore.setState({ performancePreset: "low" });
    expect(loadWith({ performancePreset: "turbo", settingsVersion: 2 }).preset).toBe("auto");
    expect(loadWith({ performancePreset: 7 }).preset).toBe("auto");
  });

  it("`load()` no escribe: el JSON guardado queda como estaba", () => {
    const original = JSON.stringify({ performancePreset: "high" });
    const storage = stubLocalStorage(original);
    useSettingsStore.getState().load();
    expect(storage.written()).toBe(original);
  });

  it("`persist()` escribe `settingsVersion: 2`, y desde ahí un `high` se respeta", () => {
    const storage = stubLocalStorage(JSON.stringify({ performancePreset: "high" }));
    useSettingsStore.getState().load();
    useSettingsStore.getState().persist();
    expect(JSON.parse(storage.written() ?? "{}")).toHaveProperty("settingsVersion", 2);

    useSettingsStore.setState({ performancePreset: "high" });
    useSettingsStore.getState().persist();
    useSettingsStore.setState(useSettingsStore.getInitialState());
    useSettingsStore.getState().load();
    expect(useSettingsStore.getState().performancePreset).toBe("high");
  });

  // ADR-245 §5 (enmienda de §1, 2026-12-11): la opción de leer la capa invisible.
  it("readHiddenLayer comes off by default and is persisted (ADR-245)", () => {
    const storage = stubLocalStorage();
    useSettingsStore.setState({ readHiddenLayer: false });
    expect(useSettingsStore.getState().readHiddenLayer).toBe(false);

    useSettingsStore.setState({ readHiddenLayer: true });
    useSettingsStore.getState().persist();

    expect(JSON.parse(storage.written() ?? "{}")).toMatchObject({ readHiddenLayer: true });
  });

  it("readHiddenLayer is read back on load, and anything that is not a boolean is ignored (ADR-245)", () => {
    stubLocalStorage(JSON.stringify({ readHiddenLayer: true }));
    useSettingsStore.setState({ readHiddenLayer: false });
    useSettingsStore.getState().load();
    expect(useSettingsStore.getState().readHiddenLayer).toBe(true);

    for (const bad of ["yes", 1, null, {}]) {
      stubLocalStorage(JSON.stringify({ readHiddenLayer: bad }));
      useSettingsStore.setState({ readHiddenLayer: false });
      useSettingsStore.getState().load();
      expect(useSettingsStore.getState().readHiddenLayer, JSON.stringify(bad)).toBe(false);
    }

    stubLocalStorage(JSON.stringify({ language: "en" }));
    useSettingsStore.setState({ readHiddenLayer: false });
    useSettingsStore.getState().load();
    expect(useSettingsStore.getState().readHiddenLayer).toBe(false);
  });
});
