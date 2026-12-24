/**
 * Tests de la geometría de orientación del kernel de OCR (ADR-090 §3/§4).
 *
 * `rotateImageData` y `unrotateBbox` son inversas una de la otra, y de eso
 * depende que una palabra de un escaneo rotado quede tapada donde está
 * impresa. Se prueban acá, sobre la función pura, porque a través de
 * `processPage` los píxeles no son observables: el `OffscreenCanvas` de los
 * tests es un stub cuyo `putImageData` es un no-op (`./fixtures/test-helpers.ts`).
 * El resto del camino —que `detect` se consulte, que las cajas vuelvan al
 * espacio original, que `rotation` viaje hasta la `Word`— se prueba de punta a
 * punta en `./unit.test.ts`.
 *
 * Ninguna de las dos se exporta desde `index.ts`: son internas del paquete,
 * como todo `worker/kernel.ts`.
 */
import type { BoundingBox } from "@anonly/shared";
import { describe, it, expect } from "vitest";

import {
  rotateImageData,
  unrotateBbox,
  wordBoxInUpright,
  type Rotation,
} from "../worker/kernel.js";

/**
 * Imagen de `width × height` donde cada píxel lleva su índice en el canal R:
 * alcanza para seguir a dónde fue cada uno.
 */
function numberedImage(width: number, height: number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = i;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height, colorSpace: "srgb" };
}

function redChannel(image: ImageData): number[] {
  const out: number[] = [];
  for (let i = 0; i < image.width * image.height; i++) out.push(image.data[i * 4] ?? -1);
  return out;
}

describe("OcrKernel — geometría de orientación (ADR-090 §3/§4)", () => {
  it("rotating by 0 returns the very same object", () => {
    const image = numberedImage(3, 2);
    expect(rotateImageData(image, 0)).toBe(image);
  });

  it("swaps the dimensions on 90 and 270, keeps them on 180", () => {
    const image = numberedImage(4, 2);
    expect(rotateImageData(image, 90)).toMatchObject({ width: 2, height: 4 });
    expect(rotateImageData(image, 270)).toMatchObject({ width: 2, height: 4 });
    expect(rotateImageData(image, 180)).toMatchObject({ width: 4, height: 2 });
  });

  it("rotates clockwise: the top-left pixel lands on the top-right corner", () => {
    // 3 × 2, índices:  0 1 2      Rotada 90° en horario (2 × 3):  3 0
    //                  3 4 5                                      4 1
    //                                                             5 2
    const rotated = rotateImageData(numberedImage(3, 2), 90);
    expect(redChannel(rotated)).toEqual([3, 0, 4, 1, 5, 2]);
  });

  it("four 90° turns return the original, pixel by pixel", () => {
    const original = numberedImage(5, 3);
    let image = original;
    for (let i = 0; i < 4; i++) image = rotateImageData(image, 90);

    expect(image.width).toBe(original.width);
    expect(image.height).toBe(original.height);
    expect(redChannel(image)).toEqual(redChannel(original));
  });

  it("180 is two 90° turns", () => {
    const original = numberedImage(4, 3);
    expect(redChannel(rotateImageData(original, 180))).toEqual(
      redChannel(rotateImageData(rotateImageData(original, 90), 90)),
    );
  });

  it("270 is three 90° turns", () => {
    const original = numberedImage(4, 3);
    expect(redChannel(rotateImageData(original, 270))).toEqual(
      redChannel(rotateImageData(rotateImageData(rotateImageData(original, 90), 90), 90)),
    );
  });

  it("unrotateBbox brings the box back inside the original raster, on the three angles", () => {
    // El raster original es 100 × 40. Para cada ángulo, una caja que cabe en
    // el espacio enderezado correspondiente.
    const casos: ReadonlyArray<{ readonly degrees: Rotation; readonly bbox: BoundingBox }> = [
      { degrees: 90, bbox: { x: 5, y: 20, width: 20, height: 40 } }, // enderezado 40 × 100
      { degrees: 180, bbox: { x: 10, y: 5, width: 30, height: 20 } }, // enderezado 100 × 40
      { degrees: 270, bbox: { x: 5, y: 20, width: 20, height: 40 } }, // enderezado 40 × 100
    ];

    for (const { degrees, bbox } of casos) {
      const back = unrotateBbox(bbox, degrees, 100, 40);
      // Cae dentro del raster original — lo primero que rompe un mapeo mal
      // hecho, y lo que hace que la censura tape donde no hay nada.
      expect(back.x, `${degrees}°`).toBeGreaterThanOrEqual(0);
      expect(back.y, `${degrees}°`).toBeGreaterThanOrEqual(0);
      expect(back.x + back.width, `${degrees}°`).toBeLessThanOrEqual(100);
      expect(back.y + back.height, `${degrees}°`).toBeLessThanOrEqual(40);
      // El área se conserva: una rotación recta no deforma.
      expect(back.width * back.height, `${degrees}°`).toBe(bbox.width * bbox.height);
    }
  });

  it("unrotateBbox by 0 leaves the box untouched", () => {
    const bbox: BoundingBox = { x: 7, y: 9, width: 11, height: 13 };
    expect(unrotateBbox(bbox, 0, 100, 40)).toEqual(bbox);
  });
});

/*
 * `wordBoxInUpright` va en el sentido contrario al de `toWords`: de la hoja
 * original a la enderezada. Es la clase de mapeo donde la v1.16.1 tuvo un
 * error de producto por pasar las dimensiones del espacio equivocado: cada
 * caso lleva una caja a puntos como `toWords` y comprueba que vuelva intacta.
 */
describe("OcrKernel — una caja ya leída, en la hoja enderezada (ADR-264 §2)", () => {
  const ORIGINAL_WIDTH = 100;
  const ORIGINAL_HEIGHT = 40;
  const DPI = 300;
  const POINTS_PER_PIXEL = 72 / DPI;

  function toPoints(box: BoundingBox): BoundingBox {
    return {
      x: box.x * POINTS_PER_PIXEL,
      y: box.y * POINTS_PER_PIXEL,
      width: box.width * POINTS_PER_PIXEL,
      height: box.height * POINTS_PER_PIXEL,
    };
  }

  const casos: ReadonlyArray<{
    readonly degrees: Rotation;
    readonly uprightWidth: number;
    readonly uprightHeight: number;
    readonly rawUprightBox: BoundingBox;
  }> = [
    // 0°: enderezado === original, sin swap.
    {
      degrees: 0,
      uprightWidth: ORIGINAL_WIDTH,
      uprightHeight: ORIGINAL_HEIGHT,
      rawUprightBox: { x: 10, y: 5, width: 20, height: 40 },
    },
    // 90°/270°: enderezado 40×100, dimensiones INTERCAMBIADAS respecto del
    // original — la pareja donde v1.16.1 tuvo el error en sentido contrario.
    {
      degrees: 90,
      uprightWidth: 40,
      uprightHeight: 100,
      rawUprightBox: { x: 1, y: 5, width: 4, height: 90 },
    },
    {
      degrees: 270,
      uprightWidth: 40,
      uprightHeight: 100,
      rawUprightBox: { x: 1, y: 5, width: 4, height: 90 },
    },
    // 180°: no intercambia dimensiones (control, como en la errata v1.16.1).
    {
      degrees: 180,
      uprightWidth: ORIGINAL_WIDTH,
      uprightHeight: ORIGINAL_HEIGHT,
      rawUprightBox: { x: 10, y: 5, width: 10, height: 10 },
    },
  ];

  for (const { degrees, uprightWidth, uprightHeight, rawUprightBox } of casos) {
    it(`recovers the upright box at ${degrees}°`, () => {
      // Mismo camino que `toWords`: enderezado → original (unrotateBbox con
      // el ángulo de la PÁGINA) → puntos.
      const originalPixelBox = unrotateBbox(
        rawUprightBox,
        degrees,
        ORIGINAL_WIDTH,
        ORIGINAL_HEIGHT,
      );
      const wordBboxPoints = toPoints(originalPixelBox);

      const box = wordBoxInUpright(wordBboxPoints, DPI, degrees, uprightWidth, uprightHeight);

      for (const side of ["x", "y", "width", "height"] as const) {
        expect(box[side], side).toBeCloseTo(rawUprightBox[side], 6);
      }
    });
  }
});
