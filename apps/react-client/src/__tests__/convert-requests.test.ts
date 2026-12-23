import { beforeEach, describe, expect, it, vi } from "vitest";

const addFiles = vi.hoisted(() => vi.fn((_files: readonly File[]) => Promise.resolve()));
vi.mock("../core-adapter/fileTools.js", async () => {
  const { useConvertStore } = await import("../store/convert.store.js");
  return { addFiles, openConvertScreen: () => useConvertStore.setState({ open: true }) };
});

import { subscribeToToasts, type ToastMessage } from "../components/common/toast.js";
import { listenConvertRequests } from "../core-adapter/convertRequests.js";
import { useConvertStore } from "../store/convert.store.js";
import { useDocumentStore } from "../store/document.store.js";

type Entry = { readonly token: string; readonly name: string };

let send: (entries: readonly Entry[]) => void = () => undefined;
const readConvertFile = vi.fn((token: string) =>
  Promise.resolve(token === "falta" ? null : { name: `${token}.pdf`, bytes: new Uint8Array([1]) }),
);
let toast: ToastMessage | null = null;

vi.stubGlobal("window", {
  anonlyShell: {
    onConvertFiles: (listener: typeof send) => {
      send = listener;
    },
    readConvertFile,
  },
});
subscribeToToasts((shown) => {
  toast = shown;
});
listenConvertRequests();

const names = () => addFiles.mock.calls.map(([files]) => files[0]?.name);

describe("«Convertir con Anonly» (ADR-258 §7)", () => {
  beforeEach(() => {
    addFiles.mockClear();
    readConvertFile.mockClear();
    toast = null;
    useConvertStore.setState({ open: false, phase: "choose" });
    useDocumentStore.forTab(null).setState({ id: null });
  });

  it("abre la pantalla con los archivos, leídos de a uno", async () => {
    send([
      { token: "a", name: "a.pdf" },
      { token: "b", name: "b.pdf" },
    ]);
    await vi.waitFor(() => expect(names()).toEqual(["a.pdf", "b.pdf"]));
    expect(useConvertStore.getState().open).toBe(true);
    expect(toast).toBeNull();
  });

  it("con un documento abierto avisa, no lee nada, y los abre al volver a Inicio", async () => {
    useDocumentStore.forTab(null).setState({ id: "doc" });
    send([{ token: "a", name: "a.pdf" }]);
    expect(toast?.title).toBe("a.pdf espera para convertirse");
    expect(readConvertFile).not.toHaveBeenCalled();
    useDocumentStore.forTab(null).setState({ id: null });
    await vi.waitFor(() => expect(names()).toEqual(["a.pdf"]));
  });

  it("espera a que termine la conversión en curso", async () => {
    useConvertStore.setState({ open: true, phase: "running" });
    send([{ token: "a", name: "a.pdf" }]);
    expect(readConvertFile).not.toHaveBeenCalled();
    useConvertStore.setState({ phase: "done" });
    await vi.waitFor(() => expect(names()).toEqual(["a.pdf"]));
  });

  it("dice cuál no se pudo leer y sigue con los demás", async () => {
    send([
      { token: "falta", name: "informe.pdf" },
      { token: "b", name: "b.pdf" },
    ]);
    await vi.waitFor(() => expect(toast?.title).toBe("No se pudo leer informe.pdf"));
    expect(names()).toEqual(["b.pdf"]);
  });
});
