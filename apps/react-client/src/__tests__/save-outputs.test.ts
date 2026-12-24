import { afterEach, describe, expect, it, vi } from "vitest";

import { saveInFolder } from "../components/convert/saveOutputs.js";

afterEach(() => vi.unstubAllGlobals());

describe("guardar en una carpeta (ADR-257)", () => {
  it("si la escritura falla, borra solo el archivo nuevo y no toca el que ya estaba", async () => {
    const calls: string[] = [];
    const writable = {
      write: () => Promise.reject(new Error("disco lleno")),
      close: () => Promise.resolve(),
      abort: () => {
        calls.push("abort");
        return Promise.resolve();
      },
    };
    const folder = {
      name: "Salida",
      getFileHandle: (name: string, options?: { readonly create?: boolean }) =>
        name === "Nota.pdf" || options?.create === true
          ? Promise.resolve({ createWritable: () => Promise.resolve(writable) })
          : Promise.reject(new DOMException("no está", "NotFoundError")),
      removeEntry: (name: string) => {
        calls.push(`borra ${name}`);
        return Promise.resolve();
      },
    };
    vi.stubGlobal("window", { showDirectoryPicker: () => Promise.resolve(folder) });

    await expect(saveInFolder([{ name: "Nota.pdf", bytes: new ArrayBuffer(1) }])).rejects.toThrow(
      "disco lleno",
    );
    expect(calls).toEqual(["abort", "borra Nota (2).pdf"]);
  });
});
