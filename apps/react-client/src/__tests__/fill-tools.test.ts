import type { PdfForm } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_STAMP_STYLE,
  drawStamp,
  fillContent,
  liftInk,
  moveStamp,
  placeStamp,
  restyleStamp,
  scaleStamp,
  strokePath,
  todayText,
  type DrawTool,
  type FillStamp,
} from "../components/convert/fillTools.js";
import type { PickedImage } from "../components/convert/pickedImage.js";

const PAGE = { width: 600, height: 800 };
const NOW = new Date(2026, 2, 5);
const signature: PickedImage = {
  url: "blob:firma",
  image: { bytes: new ArrayBuffer(1), format: "png", widthPx: 300, heightPx: 100 },
};
const place = (tool: Parameters<typeof placeStamp>[0], x = 300, y = 400, own = signature) => {
  const stamp = placeStamp(tool, { pageIndex: 0, x, y }, PAGE, {
    id: "a",
    now: NOW,
    picture: own,
    style: DEFAULT_STAMP_STYLE,
  });
  if (stamp === null) throw new Error("sin marca");
  return stamp;
};

const draw = (tool: DrawTool, ...trail: (readonly [number, number])[]) =>
  drawStamp(
    tool,
    0,
    trail.map(([x, y]) => ({ x, y })),
    PAGE,
    { id: "d", style: DEFAULT_STAMP_STYLE },
  );

describe("editar y firmar (ADR-258 §8 y ADR-272 §1)", () => {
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
        picture: null,
        style: DEFAULT_STAMP_STYLE,
      }),
    ).toBeNull();
  });

  it("no deja nada afuera de la página", () => {
    expect(place("cross", 599, 799)).toMatchObject({ x: 586, y: 786 });
    expect(moveStamp(place("signature"), -50, 5000, PAGE)).toMatchObject({ x: 0, y: 750 });
    const wide = scaleStamp(place("signature"), 50, 50, PAGE);
    expect(wide.x + wide.width).toBeLessThanOrEqual(PAGE.width);
    expect(wide.width / wide.height).toBeCloseTo(3);
  });

  it("estirar un texto le cambia la letra, entre 6 y 72", () => {
    const text = place("text");
    expect(scaleStamp(text, 2, 1, PAGE)).toMatchObject({ fontSize: 24, width: 120 });
    expect(scaleStamp(text, 0.01, 0.01, PAGE)).toMatchObject({ fontSize: 6 });
  });

  it("dibuja en cualquier dirección y no deja nada afuera de la página", () => {
    expect(draw("rect", [200, 300], [100, 250])).toMatchObject({
      kind: "rect",
      x: 100,
      y: 250,
      width: 100,
      height: 50,
      color: "#111827",
      lineWidth: 2,
    });
    expect(draw("highlight", [10, 10], [900, 30])).toMatchObject({ width: 590, color: "#facc15" });
    // Un clic sin arrastrar no deja nada.
    expect(draw("ellipse", [10, 10], [11, 11])).toBeNull();
    expect(draw("pen")).toBeNull();
  });

  it("una línea derecha va por el medio de una caja que no mide cero", () => {
    expect(draw("line", [100, 50], [200, 50])).toMatchObject({
      y: 49.5,
      height: 1,
      points: [
        { x: 0, y: 0.5 },
        { x: 1, y: 0.5 },
      ],
    });
  });

  it("el lápiz junta los puntos pegados y la flecha termina donde se soltó", () => {
    const pen = draw("pen", [10, 10], [10.2, 10], [30, 10], [30, 50]);
    expect(pen).toMatchObject({
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ],
    });
    const arrow = draw("arrow", [100, 100], [50, 50], [0, 100]);
    if (arrow?.kind !== "arrow") throw new Error("sin flecha");
    expect(arrow.points.at(-1)).toEqual({ x: 0, y: 0.5 });
    expect(strokePath(arrow)).toBe("M100.00 0.50L0.00 0.50M12.29 7.21L0.00 0.50L12.29 -6.21");
  });

  it("una figura se estira libre, y un dibujo en proporción", () => {
    const rect = draw("rect", [100, 100], [200, 150]);
    const pen = draw("pen", [100, 100], [200, 150]);
    if (rect === null || pen === null) throw new Error("sin dibujo");
    expect(scaleStamp(rect, 2, 0.5, PAGE)).toMatchObject({ width: 200, height: 25 });
    expect(scaleStamp(rect, 99, -1, PAGE)).toMatchObject({ width: 500, height: 6 });
    expect(scaleStamp(pen, 2, 0.5, PAGE)).toMatchObject({ width: 200, height: 100 });
  });

  it("cambia el estilo de lo que lo tiene, y a una marca no le hace nada", () => {
    const patch = { color: "#dc2626", highlight: "#16a34a", lineWidth: 4, bold: true } as const;
    expect(restyleStamp(place("text"), patch)).toMatchObject({ color: "#dc2626", bold: true });
    const line = draw("line", [0, 0], [50, 50]);
    const mark = draw("highlight", [0, 0], [50, 50]);
    if (line === null || mark === null) throw new Error("sin dibujo");
    expect(restyleStamp(line, patch)).toMatchObject({ color: "#dc2626", lineWidth: 4 });
    expect(restyleStamp(mark, patch)).toMatchObject({ color: "#16a34a" });
    expect(restyleStamp(place("check"), patch)).toEqual(place("check"));
  });

  it("pide cada dibujo con su forma", () => {
    const stamps = (["highlight", "pen", "arrow", "ellipse"] as const).flatMap(
      (tool) => draw(tool, [0, 0], [50, 50]) ?? [],
    );
    const text = place("date");
    const asked = fillContent(null, {}, [...stamps, text])?.stamps;
    expect(asked?.map(({ kind }) => kind)).toEqual([
      "highlight",
      "path",
      "path",
      "ellipse",
      "text",
    ]);
    expect(asked?.[1]).not.toHaveProperty("arrow");
    expect(asked?.[2]).toMatchObject({ arrow: true, lineWidth: 2, color: "#111827" });
    expect(asked?.[4]).toMatchObject({ font: "helvetica", bold: false, color: "#111827" });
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
