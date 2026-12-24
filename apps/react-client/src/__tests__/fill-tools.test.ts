import type { PdfForm } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  fillContent,
  liftInk,
  moveStamp,
  placeStamp,
  scaleStamp,
  todayText,
  type FillStamp,
  type Signature,
} from "../components/convert/fillTools.js";

const PAGE = { width: 600, height: 800 };
const NOW = new Date(2026, 2, 5);
const signature: Signature = {
  url: "blob:firma",
  image: { bytes: new ArrayBuffer(1), format: "png", widthPx: 300, heightPx: 100 },
};
const place = (tool: Parameters<typeof placeStamp>[0], x = 300, y = 400, own = signature) => {
  const stamp = placeStamp(tool, { pageIndex: 0, x, y }, PAGE, {
    id: "a",
    now: NOW,
    signature: own,
  });
  if (stamp === null) throw new Error("sin marca");
  return stamp;
};

describe("completar y firmar (ADR-258 §8)", () => {
  it("escribe la fecha de hoy como en un formulario", () => {
    expect(todayText(NOW)).toBe("05/03/2026");
    expect(place("date")).toMatchObject({ kind: "text", text: "05/03/2026" });
  });

  it("centra las marcas y la firma en el clic, sin deformarla", () => {
    expect(place("check")).toMatchObject({ kind: "check", x: 293, y: 393, width: 14, height: 14 });
    expect(place("signature")).toMatchObject({ x: 225, y: 375, width: 150, height: 50 });
    expect(
      placeStamp("signature", { pageIndex: 0, x: 1, y: 1 }, PAGE, {
        id: "a",
        now: NOW,
        signature: null,
      }),
    ).toBeNull();
  });

  it("no deja nada afuera de la página", () => {
    expect(place("cross", 599, 799)).toMatchObject({ x: 586, y: 786 });
    expect(moveStamp(place("signature"), -50, 5000, PAGE)).toMatchObject({ x: 0, y: 750 });
    const wide = scaleStamp(place("signature"), 50, PAGE);
    expect(wide.x + wide.width).toBeLessThanOrEqual(PAGE.width);
    expect(wide.width / wide.height).toBeCloseTo(3);
  });

  it("estirar un texto le cambia la letra, entre 6 y 72", () => {
    const text = place("text");
    expect(scaleStamp(text, 2, PAGE)).toMatchObject({ fontSize: 24, width: 120 });
    expect(scaleStamp(text, 0.01, PAGE)).toMatchObject({ fontSize: 6 });
  });

  it("pide solo lo que cambió", () => {
    const form: PdfForm = {
      pages: [PAGE],
      fields: [
        { name: "nombre", kind: "text", widgets: [], values: ["Ana"] },
        { name: "acepta", kind: "checkbox", widgets: [], values: [] },
      ],
    };
    const empty: FillStamp = { ...place("text"), id: "b" };
    expect(fillContent(form, { nombre: ["Ana"] }, [empty])).toBeNull();
    expect(fillContent(form, { nombre: [], acepta: ["on"] }, [place("check"), empty])).toEqual({
      fields: [
        { name: "nombre", values: [] },
        { name: "acepta", values: ["on"] },
      ],
      stamps: [{ kind: "check", pageIndex: 0, bbox: { x: 293, y: 393, width: 14, height: 14 } }],
    });
    expect(fillContent(null, {}, [place("signature")])?.stamps[0]).toMatchObject({
      kind: "image",
      image: signature.image,
    });
  });

  it("de la foto de una firma deja el trazo y saca el papel, aunque tenga sombra", () => {
    const [width, height] = [120, 60];
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const ink = x >= 30 && x < 80 && y >= 28 && y < 32;
        // Papel que se oscurece hacia la derecha.
        const tone = ink ? 40 : 230 - x * 0.6;
        pixels.set([tone, tone, tone, 255], (y * width + x) * 4);
      }
    }
    expect(liftInk(pixels, width, height)).toEqual({ x: 30, y: 28, width: 50, height: 4 });
    expect(pixels[(5 * width + 110) * 4 + 3]).toBe(0);
    expect(pixels[(30 * width + 50) * 4 + 3]).toBe(255);
  });

  it("una hoja en blanco no es una firma", () => {
    expect(liftInk(new Uint8ClampedArray(40 * 40 * 4).fill(250), 40, 40)).toBeNull();
  });
});
