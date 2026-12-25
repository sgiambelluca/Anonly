import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createSaveFolder } from "../save-folder";

// ADR-280 §2: «Exportar varios» guarda en una sola carpeta.

function folderWith(files: ReadonlyArray<string>, answer: string | null = "/casa/Salida") {
  const taken = new Set(files.map((name) => join("/casa/Salida", name)));
  return createSaveFolder({
    ask: () => Promise.resolve(answer),
    exists: (path) => taken.has(path),
    nameOf: () => "Salida",
  });
}

describe("createSaveFolder", () => {
  it("sin carpeta elegida, cada descarga pregunta dónde", () => {
    expect(folderWith([]).pathFor("blob:app://local/1", "a.pdf")).toBeNull();
  });

  it("devuelve el nombre de la carpeta, nunca la ruta, y guarda ahí", async () => {
    const folder = folderWith([]);
    expect(await folder.choose()).toBe("Salida");
    expect(folder.pathFor("blob:app://local/1", "a.pdf")).toBe(join("/casa/Salida", "a.pdf"));
  });

  it("no pisa lo que ya está", async () => {
    const folder = folderWith(["a.pdf", "a (2).pdf"]);
    await folder.choose();
    expect(folder.pathFor("blob:x", "a.pdf")).toBe(join("/casa/Salida", "a (3).pdf"));
  });

  it("cancelar la elección, terminar o una descarga que no es de la aplicación preguntan", async () => {
    const cancelled = folderWith([], null);
    expect(await cancelled.choose()).toBeNull();
    expect(cancelled.pathFor("blob:x", "a.pdf")).toBeNull();
    const folder = folderWith([]);
    await folder.choose();
    expect(folder.pathFor("https://ejemplo.com/a.pdf", "a.pdf")).toBeNull();
    folder.end();
    expect(folder.pathFor("blob:x", "a.pdf")).toBeNull();
  });

  it("una elección que se contesta después de terminar no vale", async () => {
    let answer = (_: string): void => undefined;
    const folder = createSaveFolder({
      ask: () => new Promise((resolve) => (answer = resolve)),
      exists: () => false,
      nameOf: () => "Salida",
    });
    const choosing = folder.choose();
    folder.end();
    answer("/casa/Salida");
    expect(await choosing).toBeNull();
    expect(folder.pathFor("blob:x", "a.pdf")).toBeNull();
  });
});
