import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import nspell from "nspell";
import { describe, expect, it } from "vitest";

import { findDoubtful, type DoubtfulWord } from "../spelling/doubtfulWords.js";

const file = (name: string): string =>
  readFileSync(
    fileURLToPath(new URL(`../../node_modules/dictionary-es-ar/${name}`, import.meta.url)),
    "utf8",
  );
const dictionary = nspell(file("index.aff"), file("index.dic"));
const isWord = (word: string): boolean => dictionary.correct(word);

/** Cada palabra con 0,95 de confianza; «palabra|0.3» lleva la suya. */
function page(text: string, pageIndex = 0) {
  return {
    pageIndex,
    words: text.split(" ").map((entry) => {
      const [word = "", confidence = "0.95"] = entry.split("|");
      return { text: word, confidence: Number(confidence) };
    }),
  };
}
const find = (...pages: string[]): readonly DoubtfulWord[] => findDoubtful(pages.map(page), isWord);
const reads = (...pages: string[]) => find(...pages).map(({ read }) => read);

describe("palabras dudosas de un escaneo (ADR-273)", () => {
  it("marca la que no está en el diccionario y sugiere la correcta primero", () => {
    const text = "El tribunai revocó la sentencla del juzqado y citó a los cientes por confanza.";
    expect(find(text).map(({ read, suggestions }) => [read, suggestions[0]])).toEqual([
      ["tribunai", "tribunal"],
      ["sentencla", "sentencia"],
      ["juzqado", "juzgado"],
      ["cientes", "clientes"],
      ["confanza", "confianza"],
    ]);
    expect(find(text).every(({ suggestions }) => suggestions.length <= 3)).toBe(true);
  });

  it("junta las que se leyeron igual y guarda los signos pegados", () => {
    expect(find("el «tribunai», dijo", "ante el tribunai.")).toEqual([
      {
        read: "tribunai",
        known: false,
        suggestions: expect.arrayContaining(["tribunal"]) as unknown,
        places: [
          { pageIndex: 0, wordIndex: 1, before: "«", after: "»," },
          { pageIndex: 1, wordIndex: 2, before: "", after: "." },
        ],
      },
    ]);
  });

  it("no marca lo bien escrito, ni con pronombres pegados, ni con guion", () => {
    expect(
      reads("Notifíquese y archívese. Hagámonos cargo de entregárselo al perito jurídico-legal."),
    ).toEqual([]);
    expect(reads("La parte actora y la codemandada")).toEqual([]);
  });

  it("un nombre propio va solo si se leyó con dudas o si se parece a una palabra", () => {
    expect(reads("el perito Echegoyen y Quiroga")).toEqual([]);
    expect(find("el perito Echegoven|0.7")).toMatchObject([
      { read: "Echegoven", known: false, suggestions: [] },
    ]);
    expect(find("Tribunai de TRIBUNAI").map(({ suggestions }) => suggestions[0])).toEqual([
      "Tribunal",
      "TRIBUNAL",
    ]);
  });

  it("una palabra que existe, o un número, van solo si se leyeron muy mal", () => {
    expect(reads("vecina del barro|0.6 en 1990|0.6")).toEqual([]);
    const [mud, year] = find("vecina del barro|0.3 en 1990|0.3");
    expect(mud).toMatchObject({ read: "barro", known: true });
    expect(mud?.suggestions[0]).toBe("barrio");
    expect(year).toMatchObject({ read: "1990", known: true, suggestions: [] });
    // Un «su» o un signo suelto no valen la pena.
    expect(reads("su|0.1 —|0.1 a|0.2")).toEqual([]);
  });

  it("encuentra un número con una letra adentro, y no un código", () => {
    expect(find("la suma de $45O.000, más l2/03/2026")).toMatchObject([
      { read: "45O.000", suggestions: ["450.000"] },
      { read: "l2/03/2026", suggestions: ["12/03/2026"] },
    ]);
    expect(reads("patente AB123 del art.5 en www.ejemplo.com.ar a nombre@ejemplo.com")).toEqual([]);
  });

  it("no busca los pedazos de una palabra cortada al final del renglón", () => {
    expect(reads("recibió la notifi- cación correspondiente")).toEqual([]);
    expect(reads("recibió la notifi-|0.3 cación correspondiente")).toEqual(["notifi"]);
  });

  it("de una hoja en otro idioma van solo las que se leyeron muy mal", () => {
    const english =
      "the agreement shall remain binding between both parties whether signed or|0.2 not|0.2";
    expect(reads(english)).toEqual(["or", "not"]);
  });

  it("entre las sugerencias van antes las que ya están en el documento", () => {
    const alone = find("una casx vieja")[0]?.suggestions ?? [];
    const last = alone.at(-1) ?? "";
    expect(alone).toHaveLength(3);
    expect(find(`una casx vieja ${last}`)[0]?.suggestions[0]).toBe(last);
    // Pero primero van las letras que el OCR confunde.
    expect(find("los cientes sin dientes")[0]?.suggestions[0]).toBe("clientes");
  });
});
