/** «Convertir con Anonly» (ADR-258 §12). */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONVERT_EXTENSIONS,
  convertPathsFrom,
  createConvertRequests,
  type ConvertEntry,
} from "../convert-requests";

import { desdeLaRaiz } from "./repoRoot";
import { sinComentarios } from "./sourceText";

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "anonly-convert-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("qué archivos se aceptan", () => {
  it("solo lo que sigue a --convert, absoluto y con una extensión de la lista", () => {
    const pdf = join(folder, "a.pdf");
    const word = join(folder, "B.DOCX");
    expect(convertPathsFrom(["Anonly.exe", "--convert", pdf])).toEqual([pdf]);
    expect(convertPathsFrom(["--convert", word, "--convert", pdf])).toEqual([word, pdf]);
    expect(convertPathsFrom(["Anonly.exe", pdf])).toEqual([]);
    expect(convertPathsFrom(["--convert", "a.pdf"])).toEqual([]);
    expect(convertPathsFrom(["--convert", join(folder, "a.exe")])).toEqual([]);
    expect(convertPathsFrom(["--convert"])).toEqual([]);
    expect(convertPathsFrom(["--convert", 7])).toEqual([]);
  });
});

describe("cómo llegan al renderer", () => {
  function setup() {
    const sent: ReadonlyArray<ConvertEntry>[] = [];
    return { sent, requests: createConvertRequests((entries) => sent.push(entries)) };
  }

  it("junta los que llegan seguidos, y espera a que el renderer escuche", async () => {
    const paths = ["a.pdf", "b.pdf"].map((name) => join(folder, name));
    for (const path of paths) await writeFile(path, "x");
    const { sent, requests } = setup();
    for (const path of paths) requests.add([path]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(sent).toEqual([]);
    requests.ready();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.map(({ name }) => name)).toEqual(["a.pdf", "b.pdf"]);
    expect(JSON.stringify(sent)).not.toContain(JSON.stringify(folder).slice(1, -1));
  });

  it("un token sirve una vez, y una carpeta no es un archivo", async () => {
    const path = join(folder, "a.pdf");
    await writeFile(path, "hola");
    await mkdir(join(folder, "carpeta.pdf"));
    const { sent, requests } = setup();
    requests.ready();
    requests.add([path, join(folder, "carpeta.pdf"), join(folder, "no-esta.pdf")]);
    await vi.waitFor(() => expect(sent).toHaveLength(1), 2000);
    expect(sent[0]).toHaveLength(1);
    const token = sent[0]?.[0]?.token;
    const content = await requests.read(token);
    expect(content?.name).toBe("a.pdf");
    expect(Buffer.from(content?.bytes ?? []).toString()).toBe("hola");
    expect(await requests.read(token)).toBeNull();
    expect(await requests.read(path)).toBeNull();
  });

  it("un archivo que ya no está no hace fallar nada", async () => {
    const path = join(folder, "a.pdf");
    await writeFile(path, "x");
    const { sent, requests } = setup();
    requests.ready();
    requests.add([path]);
    await vi.waitFor(() => expect(sent).toHaveLength(1), 2000);
    await rm(path);
    expect(await requests.read(sent[0]?.[0]?.token)).toBeNull();
  });
});

describe("instalador y cableado", () => {
  const leer = (ruta: string): Promise<string> =>
    readFile(desdeLaRaiz(`apps/desktop-shell/${ruta}`), "utf8");

  it("registra las mismas extensiones que el programa acepta, y las saca al desinstalar", async () => {
    const nsh = await leer("assets/installer.nsh");
    const listed = [...nsh.matchAll(/!insertmacro \$\{ACTION\} "(\w+)"/g)].map((m) => `.${m[1]}`);
    expect(listed.sort()).toEqual([...CONVERT_EXTENSIONS].sort());
    expect(nsh).toMatch(
      /!macro customInstall[\s\S]*?forEachConvertExtension addConvertMenu[\s\S]*?!macroend/,
    );
    expect(nsh).toMatch(
      /!macro customUnInstall\s+!insertmacro forEachConvertExtension removeConvertMenu\s+!macroend/,
    );
    expect(nsh).not.toContain("UserChoice");
  });

  it("la segunda ventana termina antes de arrancar nada", async () => {
    const main = sinComentarios(await leer("src/main.ts"));
    expect(main).toMatch(
      /if \(app\.requestSingleInstanceLock\([\s\S]*?\)\) \{\s*start\(\);\s*\} else \{\s*app\.quit\(\);/,
    );
  });
});
