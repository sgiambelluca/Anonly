/**
 * `readLayout` y `decodePageLayouts` (PDF_Engine.md §6.1), contra pdfjs-dist sin
 * mockear y PDF armados a mano. La página mide 600 × 800: `y` de la salida es
 * `800 − y` del PDF.
 */
import {
  EngineErrorCode,
  InvalidInputError,
  type EngineContext,
  type EncodedPageImage,
  type PageLayout,
} from "@anonly/shared";
import { getDocument, OPS } from "pdfjs-dist";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import {
  isOpaqueImage,
  offscreenImageCodec,
  renderImage,
  type EncodeRequest,
  type LayoutImageCodec,
} from "../layout-images.js";
import { walkOperatorList, type ImagePaint } from "../layout-walk.js";
import { decodePageLayouts } from "../layout.js";
import { PdfEngine } from "../pdf.engine.js";

import { LayoutPdf, onePage, textAt } from "./fixtures/layout-pdf.js";
import {
  createEngineContext,
  createMockConfig,
  mockObjectStorePage,
} from "./fixtures/test-helpers.js";

/** Codec de prueba: guarda cada pedido en vez de dibujar. */
function recordingCodec() {
  const requests: EncodeRequest[] = [];
  const codec: LayoutImageCodec = {
    encode: vi.fn((request: EncodeRequest): Promise<EncodedPageImage> => {
      requests.push(request);
      return Promise.resolve({
        bytes: new ArrayBuffer(1),
        format: request.format,
        widthPx: request.width,
        heightPx: request.height,
      });
    }),
    readPixels: vi.fn(() => undefined),
  };
  return { codec, requests };
}

const rgb = (...pixels: ReadonlyArray<readonly [number, number, number]>): string =>
  pixels.map((p) => String.fromCharCode(...p)).join("");

/** Una imagen de `n` colores distintos en una fila por cada `height`. */
const noise = (width: number, height: number): string =>
  Array.from({ length: width * height }, (_, i) =>
    String.fromCharCode(i % 256, (i >> 8) % 256, 7),
  ).join("");

/** Un botón de 160 × 40 en (40, 600) con las cuatro puntas redondeadas. */
const ROUNDED =
  "48 600 m 192 600 l 196 600 200 604 200 608 c 200 632 l 200 636 196 640 192 640 c " +
  "48 640 l 44 640 40 636 40 632 c 40 608 l 40 604 44 600 48 600 c h";

const draw = (name: string, w: number, h: number, x: number, y: number): string =>
  `q ${w} 0 0 ${h} ${x} ${y} cm /${name} Do Q`;

describe("PdfEngine.readLayout", () => {
  let engine: PdfEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new PdfEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
    engine["layoutImageCodec"] = recordingCodec().codec;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await engine.dispose();
  });

  const read = (buffer: ArrayBuffer, images = true): Promise<ReadonlyArray<PageLayout>> =>
    engine.readLayout({ documentId: "doc-layout", buffer, images }, ctx);

  async function firstPage(buffer: ArrayBuffer, images = true): Promise<PageLayout> {
    const [page] = await read(buffer, images);
    return page!;
  }

  const textsOf = (page: PageLayout): string[] => page.runs.map((r) => r.text.trim());

  it("readLayout returns one entry per page without events", async () => {
    const pdf = new LayoutPdf();
    const pages = await read(
      pdf.build([
        { content: textAt(50, 700, "uno") },
        { content: "" },
        { content: textAt(50, 700, "tres") },
      ]),
    );

    expect(pages.map((p) => p.pageIndex)).toEqual([0, 1, 2]);
    expect(pages.map((p) => [p.width, p.height])).toEqual([
      [600, 800],
      [600, 800],
      [600, 800],
    ]);
    expect(textsOf(pages[0]!)).toEqual(["uno"]);
    expect(textsOf(pages[2]!)).toEqual(["tres"]);
    expect(ctx.bus.emit).not.toHaveBeenCalled();
    expect(ctx.bus.emitAsync).not.toHaveBeenCalled();
  });

  it("runs carry font, size, style, color and baseline", async () => {
    const page = await firstPage(
      onePage(
        [
          textAt(50, 700, "Hola mundo"),
          `1 0 0 rg ${textAt(50, 660, "fuerte", "F2", 20)}`,
          `0 0.5 0 rg ${textAt(50, 620, "codigo", "F3", 10)}`,
          `0 g ${textAt(50, 580, "\\267", "F4")}`,
          "BT /F1 12 Tf 50 540 Td (rojo ) Tj 1 0 0 rg (y) Tj 0 g ( negro) Tj ET",
        ].join("\n"),
      ),
    );

    const [hola, strong, code, bullet] = page.runs;
    expect(hola).toMatchObject({
      text: "Hola mundo",
      fontName: "Helvetica",
      fontFamily: "sans",
      bold: false,
      italic: false,
      color: "#000000",
      fontSize: 12,
      angle: 0,
      baseline: 100,
    });
    expect(hola!.bbox.x).toBeCloseTo(50, 3);
    expect(hola!.bbox.y).toBeLessThan(100);
    expect(hola!.bbox.y + hola!.bbox.height).toBeGreaterThan(100);
    expect(strong).toMatchObject({
      fontName: "Times",
      fontFamily: "serif",
      bold: true,
      italic: true,
      color: "#ff0000",
      fontSize: 20,
      baseline: 140,
    });
    expect(code).toMatchObject({ fontName: "Courier", fontFamily: "mono", color: "#008000" });
    expect(bullet!.text).toBe("•");
    // Un cambio de color dentro del mismo renglón parte el texto.
    const last = page.runs.filter((r) => r.baseline === 260);
    expect(last.map((r) => [r.text.trim(), r.color])).toEqual([
      ["rojo", "#000000"],
      ["y", "#ff0000"],
      ["negro", "#000000"],
    ]);
    expect(last[1]!.bbox.x).toBeGreaterThan(last[0]!.bbox.x);
    expect(last[2]!.bbox.x).toBeGreaterThan(last[1]!.bbox.x);
  });

  it("faded text takes the color that is seen", async () => {
    const pdf = new LayoutPdf();
    const half = pdf.add("<< /Type /ExtGState /ca 0.5 >>");
    const group = pdf.stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 90 20] /Group << /S /Transparency >> " +
        "/Resources << /Font << /F1 3 0 R >> >>",
      "BT /F1 12 Tf 2 5 Td (grupo) Tj ET",
    );
    const content = [
      `q /H gs ${textAt(50, 700, "marca")} Q`,
      `q 1 0 0 rg 40 650 200 20 re f 0 g /H gs ${textAt(50, 655, "sobre rojo")} Q`,
      "q /H gs 1 0 0 1 50 600 cm /Fm Do Q",
      textAt(50, 560, "pleno"),
    ].join("\n");
    const resources = `/ExtGState << /H ${half} >> /XObject << /Fm ${group} >>`;

    const page = await firstPage(pdf.build([{ content, resources }]));

    expect(page.runs.map((r) => [r.text, r.color])).toEqual([
      ["marca", "#808080"],
      ["sobre rojo", "#800000"],
      ["grupo", "#808080"],
      ["pleno", "#000000"],
    ]);
  });

  it("text that is not visible never reaches the layout", async () => {
    const pdf = new LayoutPdf();
    const transparent = pdf.add("<< /Type /ExtGState /ca 0 /CA 0 >>");
    const layer = pdf.add("<< /Type /OCG /Name (apagada) >>");
    const form = pdf.stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 40 20] /Resources << /Font << /F1 3 0 R >> >>",
      "BT /F1 12 Tf 2 5 Td (dentro) Tj 0 100 Td (FUERADELFORM) Tj ET",
    );
    const content = [
      textAt(50, 700, "visible"),
      `3 Tr ${textAt(50, 680, "MODO3")} 0 Tr`,
      `7 Tr ${textAt(50, 660, "MODO7")} 0 Tr`,
      `q /T gs ${textAt(50, 640, "TRANSPARENTE")} Q`,
      textAt(700, 620, "FUERADEPAGINA"),
      `q 0 0 100 100 re W n ${textAt(50, 600, "RECORTADO")} Q`,
      `1 g ${textAt(50, 580, "BLANCO")} 0 g`,
      `0.2 0.4 0.6 rg 40 550 200 20 re f ${textAt(50, 555, "MISMOCOLOR")} 0 g`,
      `/OC /off BDC ${textAt(50, 520, "CAPAAPAGADA")} EMC`,
      `q 1 0 0 1 300 300 cm /Fm Do Q`,
      "BT /F1 12 Tf 50 480 Td (con ) Tj 3 Tr (OCULTO ) Tj 0 Tr (resto) Tj ET",
    ].join("\n");
    const buffer = pdf.build(
      [
        {
          content,
          resources:
            `/ExtGState << /T ${transparent} >> /XObject << /Fm ${form} >> ` +
            `/Properties << /off ${layer} >>`,
        },
      ],
      `/OCProperties << /OCGs [${layer}] /D << /OFF [${layer}] >> >>`,
    );

    const page = await firstPage(buffer);

    expect(textsOf(page)).toEqual(["visible", "dentro", "con", "resto"]);
  });

  it("white text over a dark fill is kept", async () => {
    const buffer = onePage(
      [
        `0.1 g 40 690 200 30 re f 1 g ${textAt(50, 700, "titulo")}`,
        // Un botón redondeado: el fondo es la forma aunque no sea un rectángulo.
        `0.1 g ${ROUNDED} f 1 g ${textAt(60, 615, "boton")}`,
      ].join("\n"),
    );

    const page = await firstPage(buffer);

    expect(textsOf(page)).toEqual(["titulo", "boton"]);
    expect(page.runs[0]!.color).toBe("#ffffff");
  });

  it("text covered later by an opaque box is dropped", async () => {
    const pdf = new LayoutPdf();
    const opaque = pdf.image(2, 2, rgb([9, 9, 9], [9, 9, 9], [9, 9, 9], [9, 9, 9]));
    const half = pdf.add("<< /Type /ExtGState /ca 0.5 >>");
    const multiply = pdf.add("<< /Type /ExtGState /BM /Multiply >>");
    const content = [
      textAt(50, 700, "TAPADOCAJA"),
      "0 g 45 695 200 20 re f",
      textAt(50, 600, "TAPADOIMAGEN"),
      draw("Im", 200, 30, 45, 592),
      textAt(50, 500, "semi"),
      "q /H gs 1 g 45 495 200 20 re f Q",
      "0 g",
      textAt(50, 400, "resaltado"),
      "q /M gs 1 1 0 rg 45 395 200 20 re f Q",
      "0 g",
      textAt(50, 300, "marco"),
      "1 g 30 280 200 50 re 35 285 190 40 re f* 0 g",
      "BT /F1 12 Tf 50 200 Td (antes SECRETO despues) Tj ET",
      "0 g 82 195 62 20 re f",
    ].join("\n");
    const page = await firstPage(
      pdf.build([
        {
          content,
          resources: `/XObject << /Im ${opaque} >> /ExtGState << /H ${half} /M ${multiply} >>`,
        },
      ]),
    );

    expect(textsOf(page)).toEqual(["semi", "resaltado", "marco", "antes", "despues"]);
  });

  it("a box short by a few points or split in parts still hides the text", async () => {
    const page = await firstPage(
      onePage(
        [
          // 1,7 pt corto sobre la última letra.
          "BT /F1 12 Tf 50 700 Td (antes SECRETO despues) Tj ET",
          "0 g 82 695 57 20 re f",
          // Tapado entre dos rectángulos.
          `${textAt(50, 600, "PARTIDO")} 40 595 35 20 re f 75 595 60 20 re f`,
          // Dos rectángulos anidados del mismo sentido, sin f*: se ven llenos.
          `${textAt(50, 500, "ANIDADO")} 40 490 120 30 re 45 493 100 22 re f`,
          // Un recuadro redondeado negro también tapa.
          `${textAt(60, 615, "REDONDO")} ${ROUNDED} f`,
        ].join("\n"),
      ),
    );

    expect(textsOf(page)).toEqual(["antes", "despues"]);
  });

  it("a thick stroke hides the text under it", async () => {
    const page = await firstPage(
      onePage(
        [
          // La raya de un marcador negro sobre un dato.
          `${textAt(50, 700, "MARCADO")} 12 w 45 704 m 130 704 l S`,
          // Un subrayado y un tachado finos, y un resaltado que va antes, no tapan.
          `${textAt(50, 600, "subrayado")} 1 w 45 598 m 130 598 l S 45 604 m 130 604 l S`,
          `1 1 0 RG 12 w 45 504 m 130 504 l S ${textAt(50, 500, "resaltado")}`,
        ].join("\n"),
      ),
    );

    expect(textsOf(page)).toEqual(["subrayado", "resaltado"]);
    expect(page.needsOcr).toBe(false);
  });

  it("an image keeps what was painted over it", async () => {
    const pdf = new LayoutPdf();
    const photo = pdf.image(4, 4, noise(4, 4));
    const xobject = `/XObject << /Im ${photo} >>`;
    const at = draw("Im", 200, 100, 100, 500);
    const half = pdf.add("<< /Type /ExtGState /ca 0.5 >>");
    const { codec, requests } = recordingCodec();
    engine["layoutImageCodec"] = codec;
    const pages = await read(
      pdf.build(
        [
          `${at} 0 g 150 540 100 10 re f ${textAt(110, 510, "sobre")}`,
          // Una raya gruesa.
          `${at} 1 0 0 RG 8 w 100 550 m 300 550 l S`,
          // Un marco alrededor: pisa la imagen por sus cuatro lados.
          `${at} 0 g 100 500 200 100 re 110 510 180 80 re f*`,
          // Apenas rozada: menos de 1 pt².
          `${at} 0 g 299.5 500 10 1 re f`,
          // Un resaltado transparente y un texto no cuentan.
          `${at} q /H gs 150 540 100 10 re f Q ${textAt(110, 510, "sobre")}`,
          // Tapada del todo.
          `${at} 0 g 90 490 220 120 re f`,
        ].map((content) => ({ content, resources: `${xobject} /ExtGState << /H ${half} >>` })),
      ),
    );

    // 4 px en 100 pt de alto: la salida va a 0,04 px por punto, y lo tapado se redondea hacia afuera.
    expect(pages.map((p) => p.images.length)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(pages.map((p) => p.drawings)).toEqual([[], [], [], [], [], []]);
    expect(textsOf(pages[0]!)).toEqual(["sobre"]);
    const [bar, stroke, frame, touched, clean] = requests.map((r) => r.covers);
    expect(bar).toEqual([{ rect: { x: 2, y: 2, width: 4, height: 1 }, color: "#000000" }]);
    expect(stroke?.map((c) => c.color)).toEqual(["#ff0000"]);
    expect(frame).toHaveLength(4);
    expect([touched, clean]).toEqual([[], []]);
  });

  it("an image under an odd shape becomes a drawing", async () => {
    const pdf = new LayoutPdf();
    const photo = pdf.image(4, 4, noise(4, 4));
    const at = draw("Im", 200, 100, 100, 500);
    const long = Array.from({ length: 21 }, (_, i) =>
      textAt(110 + (i % 7) * 20, 590 - i * 4, "ab"),
    );
    const pages = await read(
      pdf.build(
        [
          `${at} 0 g 150 540 m 250 540 l 200 560 l f ${textAt(110, 510, "sobre")}`,
          // Otra imagen encima.
          `${at} ${draw("Im", 20, 20, 110, 510)}`,
          // Con un párrafo encima, el texto queda además de la imagen.
          `${at} ${draw("Im", 20, 20, 270, 510)} ${long.join(" ")}`,
        ].map((content) => ({ content, resources: `/XObject << /Im ${photo} >>` })),
      ),
    );

    for (const page of pages) {
      expect(page.images).toEqual([]);
      expect(page.drawings).toEqual([{ x: 100, y: 200, width: 200, height: 100 }]);
    }
    expect(pages.map((p) => p.runs.length > 0)).toEqual([false, false, true]);
  });

  it("a rounded label keeps its text editable", async () => {
    const page = await firstPage(
      onePage(
        [
          `0.8 g 0 0 1 RG 1 w ${ROUNDED} B 0 g ${textAt(60, 615, "etiqueta")}`,
          // Una píldora sin texto sigue siendo un dibujo.
          "0 g 340 300 m 400 300 l 420 300 420 340 400 340 c 340 340 l 320 340 320 300 340 300 c f",
        ].join("\n"),
      ),
    );

    expect(textsOf(page)).toEqual(["etiqueta"]);
    expect(page.fills).toEqual([
      { bbox: { x: 40, y: 160, width: 160, height: 40 }, color: "#cccccc" },
    ]);
    expect(page.rules.map((r) => [r.x1, r.y1, r.x2, r.y2])).toEqual([
      [40, 160, 200, 160],
      [40, 200, 200, 200],
      [40, 160, 40, 200],
      [200, 160, 200, 200],
    ]);
    expect(page.drawings).toHaveLength(1);
    expect(page.drawings[0]!.y).toBe(460);
  });

  it("free text and stamps pass and notes do not", async () => {
    const pdf = new LayoutPdf();
    const appearance = (content: string, extra = ""): string =>
      pdf.stream(
        `/Type /XObject /Subtype /Form /BBox [0 0 100 40] ${extra} /Resources << /Font << /F1 3 0 R >> >>`,
        content,
      );
    const free = appearance("BT /F1 10 Tf 2 25 Td (libre) Tj 0 -14 Td (abajo) Tj ET");
    // Con `/Matrix`: el dibujo se escala al rectángulo de la anotación.
    const stamp = appearance(
      "1 0 0 RG 0 0 100 40 re S 1 0 0 rg BT /F1 10 Tf 10 15 Td (APROBADO) Tj ET",
      "/Matrix [2 0 0 2 7 9]",
    );
    const note = appearance("BT /F1 10 Tf 2 5 Td (NOTA) Tj ET");
    const black = appearance("0 g 0 0 100 40 re f");
    const page = await firstPage(
      pdf.build([
        {
          content: textAt(110, 110, "debajo"),
          annots: [
            `/Subtype /FreeText /Rect [100 300 200 340] /AP << /N ${free} >>`,
            `/Subtype /Stamp /Rect [300 300 400 340] /AP << /N ${stamp} >>`,
            `/Subtype /Text /Rect [100 200 200 240] /AP << /N ${note} >>`,
            `/Subtype /Popup /Rect [100 400 200 440] /AP << /N ${note} >>`,
            `/Subtype /Square /Rect [100 100 200 140] /AP << /N ${black} >>`,
          ],
        },
      ]),
    );

    expect(textsOf(page)).toEqual(["libre", "abajo", "APROBADO"]);
    const stamped = page.runs[2]!;
    expect(stamped.bbox.x).toBeCloseTo(310, 3);
    expect(stamped.baseline).toBeCloseTo(800 - 315, 3);
    expect(stamped.fontSize).toBe(10);
    expect(stamped.color).toBe("#ff0000");
    expect(page.rules).toHaveLength(4);
    // El cuadrado negro tapa pero no sale.
    expect(page.fills).toEqual([]);
  });

  it("a signature stamp keeps its lines", async () => {
    const pdf = new LayoutPdf();
    // Un sello al costado, de abajo hacia arriba y con dos renglones.
    const seal = pdf.stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 40 200] /Resources << /Font << /F1 3 0 R >> >>",
      "BT /F1 8 Tf 0 1 -1 0 10 5 Tm (Firmado por alguien) Tj 0 -10 Td (Lugar) Tj ET",
    );
    const page = await firstPage(
      pdf.build([
        {
          content: textAt(110, 110, "cuerpo"),
          annots: [
            `/Subtype /Widget /FT /Sig /T (firma) /Rect [10 300 50 500] /AP << /N ${seal} >>`,
          ],
        },
      ]),
    );
    expect(textsOf(page)).toEqual(["cuerpo", "Firmado por alguien", "Lugar"]);
    expect(page.runs.slice(1).map((run) => run.angle)).toEqual([270, 270]);
    const [first, second] = page.runs.slice(1);
    expect((second?.bbox.x ?? 0) - (first?.bbox.x ?? 0)).toBeCloseTo(10, 1);
  });

  it("readLayout asks for the password", async () => {
    // Cifrado estándar con una clave que no es la vacía: alcanza para que pdf.js la pida.
    const hex = "<" + "ab".repeat(32) + ">";
    const pdf = new LayoutPdf();
    const encrypt = pdf.add(`<< /Filter /Standard /V 1 /R 2 /O ${hex} /U ${hex} /P -4 >>`);
    const buffer = pdf.build(
      [{ content: "" }],
      "",
      `/Encrypt ${encrypt} /ID [<0123456789abcdef> <0123456789abcdef>]`,
    );

    for (const password of [undefined, "otra"]) {
      await expect(
        engine.readLayout(
          {
            documentId: "p",
            buffer: buffer.slice(0),
            images: false,
            ...(password !== undefined ? { password } : {}),
          },
          ctx,
        ),
      ).rejects.toMatchObject({ code: EngineErrorCode.PDF_PASSWORD_REQUIRED });
    }
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it("rules come from lines, thin rectangles and borders", async () => {
    const page = await firstPage(
      onePage(
        [
          "2 w 100 700 m 300 700 l S",
          "1 w 100 500 m 100 600 l S",
          "0 0 1 rg 100 400 200 1 re f",
          "0 G 1 w 100 200 150 100 re S",
          "100 150 m 200 180 l S",
          "1 G 100 100 m 300 100 l S",
          "0 G q 0 0 50 50 re W n 0 25 m 200 25 l S Q",
          "0 g 400 100 100 100 re 401 101 98 98 re f*",
        ].join("\n"),
      ),
    );

    expect(page.rules.map((r) => [r.x1, r.y1, r.x2, r.y2])).toEqual([
      [100, 100, 300, 100], // línea
      [100, 200, 100, 300], // línea vertical
      [100, 399.5, 300, 399.5], // rectángulo fino: un solo trazo
      [100, 600, 250, 600], // los cuatro lados de un borde
      [250, 500, 250, 600],
      [100, 500, 250, 500],
      [100, 500, 100, 600],
      [0, 775, 50, 775], // recortada; la diagonal y la blanca no están
      [400.5, 600.5, 499.5, 600.5], // un marco relleno (f*) es un borde
      [400.5, 699.5, 499.5, 699.5],
      [400.5, 600.5, 400.5, 699.5],
      [499.5, 600.5, 499.5, 699.5],
    ]);
    expect(page.rules).toHaveLength(12);
    expect(page.rules[0]!.width).toBe(2);
    expect(page.rules[2]).toMatchObject({ color: "#0000ff", width: 1 });
  });

  it("a rule drawn twice is kept once", async () => {
    const page = await firstPage(
      onePage(
        [
          "50 700 200 0.75 re f 50 700 200 0.75 re f",
          // Tapado por otro color, no se ve.
          "50 600 200 0.75 re f 1 0 0 rg 40 590 300 20 re f 0 g",
        ].join("\n"),
      ),
    );
    expect(page.rules).toHaveLength(1);
    expect(page.rules[0]).toMatchObject({ x1: 50, x2: 250 });
  });

  it("a plan with many labels is a drawing", async () => {
    // Doce esquinas redondeadas y un marco: las calles de un croquis.
    const streets = Array.from({ length: 12 }, (_, i) => {
      const [x, y] = [100 + (i % 4) * 90, 300 + Math.floor(i / 4) * 120];
      return `${x} ${y} m ${x + 40} ${y} ${x + 60} ${y + 20} ${x + 60} ${y + 60} c S`;
    }).join("\n");
    const crossing = "80 280 420 400 re S 80 480 m 500 480 l S 290 280 m 290 680 l S";
    const joined = Array.from({ length: 4 }, (_, i) => {
      const x = 100 + i * 90;
      return `${x} 280 m ${x} 680 l S ${x + 60} 280 m ${x + 60} 680 l S`;
    }).join("\n");
    const labels = Array.from(
      { length: 30 },
      (_, i) =>
        `BT /F1 6 Tf ${110 + (i % 5) * 75} ${300 + Math.floor(i / 5) * 60} Td (calle ${i}) Tj ET`,
    ).join("\n");
    const page = await firstPage(onePage([streets, crossing, joined, labels].join("\n")));
    expect(page.drawings).toHaveLength(1);
    expect(page.runs).toEqual([]);
    expect(page.rules).toEqual([]);
  });

  it("a code made of small boxes is a drawing and a table is not", async () => {
    const code = Array.from({ length: 12 }, (_, row) =>
      Array.from({ length: 12 }, (_, column) =>
        (row * 7 + column * 5) % 3 === 0 ? "" : `${50 + column * 2} ${700 + row * 2} 2 2 re f`,
      ).join(" "),
    ).join("\n");
    const bars = Array.from({ length: 30 }, (_, i) => `${200 + i * 3} 700 1 20 re f`).join(" ");
    const table = Array.from({ length: 8 }, (_, row) =>
      Array.from({ length: 6 }, (_, i) => `${50 + i * 60} ${400 + row * 14} 60 14 re S`).join(" "),
    ).join("\n");
    const page = await firstPage(onePage([code, bars, table].join("\n")));

    expect(page.drawings).toHaveLength(2);
    expect(page.rules.length).toBeGreaterThan(0);
    expect(page.rules.filter((rule) => rule.y1 < 200)).toEqual([]);
  });

  it("fills skip white on white", async () => {
    const page = await firstPage(
      onePage(
        [
          "1 g 0 0 600 800 re f",
          "0.8 g 100 600 100 50 re f",
          "1 g 120 610 20 20 re f",
          "1 g 400 100 50 50 re f",
          "1 0 0 rg 100 400 80 40 re f",
          "0 g 300 300 40 40 re f 300 300 40 40 re f",
        ].join("\n"),
      ),
    );

    expect(page.fills.map((f) => [f.color, Math.round(f.bbox.x), Math.round(f.bbox.y)])).toEqual([
      ["#cccccc", 100, 150],
      ["#ffffff", 120, 170],
      ["#ff0000", 100, 360],
      ["#000000", 300, 460],
    ]);
  });

  it("images are clipped, upright and capped in resolution", async () => {
    const pdf = new LayoutPdf();
    const big = pdf.image(400, 400, noise(400, 400));
    const flat = pdf.image(2, 1, rgb([255, 0, 0], [0, 0, 255]));
    const tiny = pdf.image(1, 1, rgb([0, 0, 0]));
    const mask = pdf.stream(
      "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ImageMask true /BitsPerComponent 1",
      "\x0f".repeat(8),
    );
    const content = [
      // 100 pt de lado: 400 px serían 288 ppp; el tope son 220.
      draw("Big", 100, 100, 50, 600),
      // Recortada a la mitad derecha.
      `q 150 600 50 100 re W n ${draw("Big", 100, 100, 100, 600)} Q`,
      // Espejada: la columna roja queda a la derecha.
      "q -100 0 0 50 500 400 cm /Flat Do Q",
      draw("Tiny", 5, 100, 50, 100),
      // Girada 90 grados.
      "q 0 100 -50 0 300 100 cm /Flat Do Q",
      `0 0 1 rg ${draw("Mask", 40, 40, 400, 200)}`,
      // Fotografía apenas inclinada: deja esquinas transparentes.
      "q 100 10 -10 100 200 200 cm /Big Do Q",
    ].join("\n");
    const { codec, requests } = recordingCodec();
    engine["layoutImageCodec"] = codec;

    const page = await firstPage(
      pdf.build([
        {
          content,
          resources: `/XObject << /Big ${big} /Flat ${flat} /Tiny ${tiny} /Mask ${mask} >>`,
        },
      ]),
    );

    expect(page.images.map((i) => [Math.round(i.bbox.x), Math.round(i.bbox.width)])).toEqual([
      [50, 100],
      [150, 50],
      [400, 100],
      [250, 50],
      [400, 40],
      [190, 110],
    ]);
    const [capped, clipped, mirrored, turned, stencil, slanted] = requests;
    expect([capped!.width, capped!.height]).toEqual([306, 306]);
    expect(capped!.format).toBe("jpeg");
    expect(capped!.quality).toBe(0.9);
    expect(clipped!.width).toBe(153);
    // El píxel (200, 0) del origen cae en la columna 0 de la salida recortada.
    expect(clipped!.matrix[0] * 200 + clipped!.matrix[4]).toBeCloseTo(0, 6);
    expect(mirrored!.format).toBe("png");
    expect(mirrored!.matrix[0]).toBeLessThan(0);
    expect([turned!.width, turned!.height]).toEqual([1, 2]);
    expect(Math.abs(turned!.matrix[0])).toBeLessThan(1e-6);
    expect(stencil!.format).toBe("png");
    expect([...stencil!.source.data.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
    expect(stencil!.source.data[4 * 4 + 3]).toBe(0);
    expect(slanted!.format).toBe("png");
  });

  it("the default image codec draws on an OffscreenCanvas", async () => {
    const calls: string[] = [];
    class FakeCanvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext(): unknown {
        return {
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: () => calls.push("put"),
          setTransform: (...m: number[]) => calls.push(`transform ${m.join(",")}`),
          fillRect: (...r: number[]) => calls.push(`fill ${r.join(",")}`),
          drawImage: () => calls.push("draw"),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
        };
      }
      convertToBlob(options: { type: string }): Promise<Blob> {
        return Promise.resolve(new Blob([options.type]));
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeCanvas);
    const source = { data: new Uint8ClampedArray(4), width: 1, height: 1 };

    const jpeg = await offscreenImageCodec.encode({
      source,
      matrix: [2, 0, 0, 2, 0, 0],
      width: 2,
      height: 2,
      covers: [{ rect: { x: 0, y: 1, width: 2, height: 1 }, color: "#000000" }],
      format: "jpeg",
      quality: 0.9,
    });

    expect(jpeg).toMatchObject({ format: "jpeg", widthPx: 2, heightPx: 2 });
    expect(new TextDecoder().decode(jpeg.bytes)).toBe("image/jpeg");
    expect(calls).toEqual([
      "put",
      "fill 0,0,2,2",
      "transform 2,0,0,2,0,0",
      "draw",
      "transform 1,0,0,1,0,0",
      "fill 0,1,2,1",
    ]);
    expect(offscreenImageCodec.readPixels({}, 3, 2)?.data).toHaveLength(24);
  });

  it("the default image codec frees the canvas when the encoding fails", async () => {
    const canvases: { width: number; height: number }[] = [];
    class FailingCanvas {
      constructor(
        public width: number,
        public height: number,
      ) {
        canvases.push(this);
      }
      getContext(): unknown {
        return {
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: () => undefined,
          setTransform: () => undefined,
          drawImage: () => undefined,
        };
      }
      convertToBlob(): Promise<Blob> {
        return Promise.reject(new Error("sin memoria"));
      }
    }
    vi.stubGlobal("OffscreenCanvas", FailingCanvas);

    await expect(
      offscreenImageCodec.encode({
        source: { data: new Uint8ClampedArray(4), width: 1, height: 1 },
        matrix: [1, 0, 0, 1, 0, 0],
        width: 20,
        height: 30,
        covers: [],
        format: "png",
        quality: 1,
      }),
    ).rejects.toThrow("sin memoria");

    expect(canvases.map(({ width, height }) => [width, height])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("a vector drawing and a barcode font become drawings", async () => {
    const pdf = new LayoutPdf();
    const barcode = pdf.add("<< /Type /Font /Subtype /Type1 /BaseFont /Code39Barcode >>");
    const content = [
      // Un logo: curvas, más de 12 pt de lado, con una sigla adentro.
      "0 0 1 rg 100 700 m 100 760 160 760 160 700 c 160 680 100 680 100 700 c f",
      `1 g ${textAt(120, 710, "SA")} 0 g`,
      // Una grilla de 13 segmentos rectos es una tabla, no un dibujo.
      Array.from({ length: 13 }, (_, i) => `300 ${600 + i * 4} m 400 ${600 + i * 4} l S`).join(
        "\n",
      ),
      // Un ícono de menos de 12 pt: no alcanza.
      "500 700 m 505 710 510 700 508 700 c f",
      textAt(50, 300, "*A1234*", "B", 30),
      textAt(50, 200, "afuera"),
    ].join("\n");
    const page = await firstPage(
      pdf.build([
        {
          content,
          resources: `/Font << /F1 3 0 R /B ${barcode} >>`,
        },
      ]),
    );

    expect(page.drawings).toHaveLength(2);
    const [code, logo] = page.drawings;
    expect(code!.y).toBeGreaterThan(460);
    expect(code!.y).toBeLessThan(500);
    expect(logo!.x).toBeCloseTo(100, 1);
    expect(logo!.width).toBeCloseTo(60, 1);
    expect(textsOf(page)).toEqual(["afuera"]);
    expect(page.rules).toHaveLength(13);
  });

  it("a background with a paragraph over it is not a drawing", async () => {
    const wave = (y: number): string =>
      `0.9 g 40 ${y} m 100 ${y + 80} 300 ${y + 80} 360 ${y} c f 0 g`;
    const words = Array.from({ length: 25 }, (_, i) => `p${i}`);
    const content = [
      // Más de 20 palabras adentro.
      wave(600),
      textAt(60, 640, words.slice(0, 13).join(" "), "F1", 8),
      textAt(60, 620, words.slice(13).join(" "), "F1", 8),
      // Un renglón que entra al dibujo y sigue afuera.
      wave(400),
      textAt(300, 420, "este renglon sigue despues del dibujo y termina lejos"),
      // Un renglón que sigue afuera, en un texto aparte.
      wave(200),
      textAt(350, 210, "a"),
      textAt(364, 210, "b"),
    ].join("\n");

    const page = await firstPage(onePage(content));

    expect(page.drawings).toEqual([]);
    expect(textsOf(page)).toHaveLength(5);
  });

  it("a rotated page is read in the frame that is seen", async () => {
    const content = `${textAt(50, 700, "girada")} 0 G 100 100 m 100 300 l S`;
    for (const [rotate, width, height, angle] of [
      [90, 800, 600, 90],
      [180, 600, 800, 180],
      [270, 800, 600, 270],
    ] as const) {
      const page = await firstPage(onePage(content, { rotate }));

      expect([page.width, page.height]).toEqual([width, height]);
      const [run] = page.runs;
      expect(run!.text).toBe("girada");
      expect(run!.angle).toBe(angle);
      expect(run!.baseline).toBeCloseTo(run!.bbox.y + run!.bbox.height / 2, 6);
      expect(run!.bbox.x).toBeGreaterThanOrEqual(0);
      expect(run!.bbox.x + run!.bbox.width).toBeLessThanOrEqual(width);
      expect(page.rules).toHaveLength(1);
      const [rule] = page.rules;
      expect(rule!.y1 === rule!.y2).toBe(rotate !== 180);
    }
  });

  it("slanted and vertical text keeps its angle", async () => {
    const page = await firstPage(
      onePage(
        [
          "BT /F1 12 Tf 0 1 -1 0 30 200 Tm (margen) Tj ET",
          "BT /F1 12 Tf 0.7071 0.7071 -0.7071 0.7071 200 400 Tm (diagonal) Tj ET",
          "BT /F1 12 Tf 0 -1 1 0 570 600 Tm (baja) Tj ET",
        ].join("\n"),
      ),
    );

    expect(page.runs.map((r) => [r.text, r.angle])).toEqual([
      ["margen", 270],
      ["diagonal", 315],
      ["baja", 90],
    ]);
    const [vertical, diagonal] = page.runs;
    expect(vertical!.bbox.height).toBeGreaterThan(vertical!.bbox.width);
    expect(diagonal!.baseline).toBeCloseTo(diagonal!.bbox.y + diagonal!.bbox.height / 2, 6);
  });

  it("needsOcr covers scans and outlined text but not a blank page", async () => {
    const pdf = new LayoutPdf();
    const scan = pdf.image(4, 4, noise(4, 4));
    const xobject = `/XObject << /Scan ${scan} >>`;
    const full = draw("Scan", 600, 800, 0, 0);
    const long = "palabra ".repeat(30);
    const half = "palabra ".repeat(16).trim();
    const pages = await read(
      pdf.build([
        { content: "" },
        { content: "1 g 0 0 600 800 re f" },
        { content: full, resources: xobject },
        // Escaneo con capa invisible: la capa no cuenta como texto.
        { content: `${full} 3 Tr ${textAt(50, 700, long, "F1", 4)}`, resources: xobject },
        // Texto convertido en trazos.
        { content: "50 700 m 60 720 80 690 90 700 c f" },
        // Foto a página completa con poco texto encima, y con mucho.
        { content: `${full} ${textAt(50, 700, "sello")}`, resources: xobject },
        {
          content: `${full} ${textAt(10, 700, half, "F1", 8)} ${textAt(10, 680, half, "F1", 8)}`,
          resources: xobject,
        },
        { content: textAt(50, 700, "solo texto") },
        // Una imagen que no llega al 60 % con un texto.
        { content: `${draw("Scan", 600, 400, 0, 0)} ${textAt(50, 700, "x")}`, resources: xobject },
      ]),
    );

    expect(pages.map((p) => p.needsOcr)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(pages[3]!.runs).toEqual([]);
  });

  it("links keep only web and mail addresses", async () => {
    const link = (uri: string, flags = 0): string =>
      `/Subtype /Link /Rect [50 690 100 712] /F ${flags} /A << /S /URI /URI (${uri}) >>`;
    const page = await firstPage(
      onePage(textAt(50, 700, "aqui"), {
        annots: [
          link("https://ejemplo.test/a"),
          link("http://ejemplo.test/"),
          link("mailto:alguien@ejemplo.test"),
          link("file:///c:/secreto"),
          link("ftp://ejemplo.test/"),
          link("javascript:alert\\(1\\)"),
          link("https://oculto.test/", 2),
          "/Subtype /Link /Rect [50 690 100 712] /Dest [3 0 R /Fit]",
        ],
      }),
    );

    expect(page.links.map((l) => l.url)).toEqual([
      "https://ejemplo.test/a",
      "http://ejemplo.test/",
      "mailto:alguien@ejemplo.test",
    ]);
    expect(page.links[0]!.bbox).toEqual({ x: 50, y: 88, width: 50, height: 22 });
  });

  it("form field values enter with the field box and notes do not", async () => {
    const pdf = new LayoutPdf();
    const appearance = pdf.stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 200 40] /Resources << /Font << /F1 3 0 R >> >>",
      "0.9 g 0 0 200 40 re f 0 g BT /F1 10 Tf 2 25 Td (primer renglon) Tj 0 -14 Td (segundo) Tj ET",
    );
    const page = await firstPage(
      pdf.build([
        {
          content: textAt(50, 700, "Nombre:"),
          annots: [
            `/Subtype /Widget /FT /Tx /T (a) /Rect [100 300 300 340] /V (primer renglon) /AP << /N ${appearance} >>`,
            `/Subtype /Text /Rect [100 100 120 120] /Contents (NOTA)`,
          ],
        },
      ]),
    );

    expect(textsOf(page)).toEqual(["Nombre:", "primer renglon segundo"]);
    expect(page.runs[1]!.bbox).toEqual({ x: 100, y: 460, width: 200, height: 40 });
    expect(page.runs[1]!.fontSize).toBe(10);
    expect(page.fills.map((f) => f.color)).toEqual(["#e6e6e6"]);
  });

  it("a one line field value takes the width of its text", async () => {
    const pdf = new LayoutPdf();
    const appearance = pdf.stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 400 20] /Resources << /Font << /F1 3 0 R >> >>",
      "BT /F1 10 Tf 2 6 Td (hoja uno) Tj ET",
    );
    const annots = [
      `/Subtype /Widget /FT /Tx /T (a) /Rect [100 300 500 320] /V (hoja uno) /AP << /N ${appearance} >>`,
    ];
    const page = await firstPage(pdf.build([{ content: textAt(50, 700, "Nombre:"), annots }]));
    const { bbox } = page.runs[1]!;
    expect(bbox).toMatchObject({ x: 102, y: 480, height: 20 });
    expect(bbox.width).toBeGreaterThan(30);
    expect(bbox.width).toBeLessThan(50);
  });

  it("with images false no image is decoded", async () => {
    const pdf = new LayoutPdf();
    const scan = pdf.image(4, 4, noise(4, 4));
    const barcode = pdf.add("<< /Type /Font /Subtype /Type1 /BaseFont /Code128 >>");
    const content = [
      draw("Scan", 600, 600, 0, 0),
      "50 700 m 60 760 90 760 90 700 c f",
      textAt(50, 300, "ABC", "B", 30),
      textAt(50, 200, "visible"),
    ].join("\n");
    const build = (): ArrayBuffer =>
      pdf.build([
        { content, resources: `/XObject << /Scan ${scan} >> /Font << /F1 3 0 R /B ${barcode} >>` },
      ]);
    const buffer = build();
    const copy = buffer.slice(0);
    const { codec } = recordingCodec();
    engine["layoutImageCodec"] = codec;

    const without = await firstPage(buffer, false);
    expect(codec.encode).not.toHaveBeenCalled();
    expect(codec.readPixels).not.toHaveBeenCalled();
    const withImages = await firstPage(copy, true);

    expect(without.images).toEqual([]);
    expect(without.drawings).toEqual([]);
    expect(textsOf(without)).toEqual(["visible"]);
    expect(without.needsOcr).toBe(withImages.needsOcr);
    expect(withImages.images).toHaveLength(1);
  });

  it("readLayout destroys the document on failure and on cancel", async () => {
    const probe = await getDocument({ data: onePage("") }).promise;
    const destroy = vi.spyOn(Object.getPrototypeOf(probe) as typeof probe, "destroy");
    await probe.cleanup();
    const proxyDestroyed = async (): Promise<void> => {
      await vi.waitFor(() => expect(destroy).toHaveBeenCalled());
      destroy.mockClear();
    };
    const two = (): ArrayBuffer =>
      new LayoutPdf().build([{ content: textAt(50, 700, "a") }, { content: textAt(50, 700, "b") }]);

    // Falla una página (el codec de imágenes).
    const pdf = new LayoutPdf();
    const image = pdf.image(1, 1, rgb([1, 2, 3]));
    engine["layoutImageCodec"] = {
      encode: () => Promise.reject(new Error("sin canvas")),
      readPixels: () => undefined,
    };
    const failing = pdf.build([
      { content: draw("Im", 100, 100, 0, 0), resources: `/XObject << /Im ${image} >>` },
    ]);
    await expect(read(failing)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_CORRUPTED,
      details: { pageIndex: 0 },
    });
    await proxyDestroyed();

    // Cancelada en medio de la página.
    const controller = new AbortController();
    engine["layoutImageCodec"] = {
      encode: () => {
        controller.abort();
        return new Promise<never>(() => undefined);
      },
      readPixels: () => undefined,
    };
    const hanging = new LayoutPdf();
    const other = hanging.image(1, 1, rgb([1, 2, 3]));
    const slow = hanging.build([
      { content: draw("Im", 100, 100, 0, 0), resources: `/XObject << /Im ${other} >>` },
    ]);
    await expect(
      engine.readLayout(
        { documentId: "c", buffer: slow.slice(0), images: true },
        createEngineContext({ abortSignal: controller.signal }),
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await proxyDestroyed();

    // Plazo vencido.
    await expect(
      engine.readLayout(
        { documentId: "t", buffer: slow.slice(0), images: true },
        createEngineContext({
          config: createMockConfig({
            workerPool: {
              ...createMockConfig().workerPool,
              timeouts: { ...createMockConfig().workerPool.timeouts, "pdf-layout": 20 },
            },
          }),
        }),
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.PDF_TIMEOUT });
    await proxyDestroyed();

    // Cancelada antes de empezar, documentos ilegibles y límite de páginas.
    await expect(
      engine.readLayout(
        { documentId: "c", buffer: two(), images: false },
        createEngineContext({ abortSignal: AbortSignal.abort() }),
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer;
    for (const buffer of [new ArrayBuffer(0), bytes("hola mundo"), bytes("%PDF-1.7\nbasura")]) {
      await expect(read(buffer)).rejects.toMatchObject({ code: EngineErrorCode.PDF_INVALID });
    }
    await expect(
      engine.readLayout({ documentId: "p", buffer: two(), password: "", images: false }, ctx),
    ).rejects.toMatchObject({ code: EngineErrorCode.PDF_INVALID });
    await engine.init(
      createEngineContext({ config: createMockConfig({ pdf: { maxPageCount: 1 } }) }),
    );
    await expect(read(two())).rejects.toMatchObject({ code: EngineErrorCode.PDF_INVALID });
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it("decodePageLayouts rejects malformed values", async () => {
    const pages = await read(onePage(textAt(50, 700, "a")));
    expect(decodePageLayouts(pages)).toBe(pages);
    expect(decodePageLayouts([])).toEqual([]);

    const [page] = pages;
    for (const value of [
      null,
      undefined,
      "x",
      42,
      {},
      { output: pages },
      [null],
      [{ ...page, runs: undefined }],
      [{ ...page, width: "600" }],
      [{ ...page, needsOcr: 1 }],
      [{ ...page, links: {} }],
    ]) {
      expect(() => decodePageLayouts(value)).toThrow(InvalidInputError);
    }
  });
});

describe("PdfEngine.readLayout: formas menos comunes del contenido", () => {
  let engine: PdfEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new PdfEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  async function firstPage(buffer: ArrayBuffer): Promise<PageLayout> {
    const [page] = await engine.readLayout({ documentId: "doc", buffer, images: true }, ctx);
    return page!;
  }

  it("keeps raised text and reads Type3 widths", async () => {
    const pdf = new LayoutPdf();
    const proc = pdf.stream("", "500 0 d0 0 0 400 700 re f");
    const type3 = pdf.add(
      "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 750 750] /FontMatrix [0.002 0 0 0.002 0 0] " +
        `/CharProcs << /a ${proc} >> /Encoding << /Differences [97 /a] >> /FirstChar 97 ` +
        "/LastChar 97 /Widths [250] >>",
    );
    const page = await firstPage(
      pdf.build([
        {
          content: [
            "BT /F1 12 Tf 50 700 Td (base) Tj 6 Ts (alto) Tj 0 Ts 1 g 5 Ts (FANTASMA) Tj ET",
            "0 g BT /T 12 Tf 50 600 Td [(aaa) -2000 (aa)] TJ ET",
          ].join("\n"),
          resources: `/Font << /F1 3 0 R /T ${type3} >>`,
        },
      ]),
    );

    const texts = page.runs.map((r) => r.text.trim());
    expect(texts.slice(0, 2)).toEqual(["base", "alto"]);
    expect(page.runs[1]!.baseline).toBeCloseTo(94, 3);
    expect(texts.join(" ")).not.toContain("FANTASMA");
    expect(texts.slice(2).join("").replace(/\s/g, "")).toBe("aaaaa");
  });

  it("places repeated, inline, one bit and soft masked images", async () => {
    const pdf = new LayoutPdf();
    const gray = pdf.stream(
      "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1",
      "\x0f".repeat(8),
    );
    const soft = pdf.stream(
      "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8",
      "\x00\x80\xff\xff",
    );
    const alpha = pdf.image(
      2,
      2,
      rgb([1, 2, 3], [4, 5, 6], [7, 8, 9], [1, 1, 1]),
      `/SMask ${soft}`,
    );
    const mask = pdf.stream(
      "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ImageMask true /BitsPerComponent 1",
      "\x0f".repeat(8),
    );
    const repeat = (name: string, y: number, times: number): string =>
      Array.from({ length: times }, (_, i) => draw(name, 20, 20, 30 + i * 30, y)).join("\n");
    const inline = (x: number): string =>
      `q 20 0 0 20 ${x} 100 cm BI /W 2 /H 2 /CS /RGB /BPC 8 ID abcdefghijkl EI Q`;
    const inlineMask = (x: number, y: number): string =>
      `q 20 0 0 20 ${x} ${y} cm BI /W 8 /H 1 /IM true /BPC 1 ID \x0f EI Q`;
    const content = [
      textAt(50, 700, "antes"),
      repeat("Gray", 600, 4),
      repeat("Alpha", 560, 1),
      repeat("Mask", 500, 4),
      // Tandas en línea: imágenes distintas y máscaras distintas.
      Array.from({ length: 12 }, (_, i) => inline(30 + i * 30)).join("\n"),
      Array.from({ length: 12 }, (_, i) => inlineMask(30 + i * 30, 50)).join("\n"),
      // Una imagen con transparencia suave no tapa lo de abajo.
      draw("Alpha", 100, 30, 45, 692),
    ].join("\n");
    const { codec, requests } = recordingCodec();
    engine["layoutImageCodec"] = codec;

    const page = await firstPage(
      pdf.build([
        { content, resources: `/XObject << /Gray ${gray} /Alpha ${alpha} /Mask ${mask} >>` },
      ]),
    );

    expect(page.runs.map((r) => r.text)).toEqual(["antes"]);
    expect(page.images).toHaveLength(4 + 1 + 4 + 12 + 12 + 1);
    expect(
      requests.every((r) => r.source.data.length === r.source.width * r.source.height * 4),
    ).toBe(true);
    expect([...requests[0]!.source.data.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...requests[0]!.source.data.subarray(16, 20)]).toEqual([255, 255, 255, 255]);
    expect(requests[4]!.source.data[3]).toBe(0);
    expect(requests[4]!.format).toBe("png");
  });

  it("follows path operators, patterns, shadings, groups and graphics states", async () => {
    const pdf = new LayoutPdf();
    const state = pdf.add("<< /Type /ExtGState /LW 4 >>");
    const faded = pdf.add("<< /Type /ExtGState /ca 0 >>");
    const shading = pdf.add(
      "<< /ShadingType 2 /ColorSpace /DeviceGray /Coords [0 0 100 0] " +
        "/Function << /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [1] /N 1 >> >>",
    );
    const pattern = pdf.stream(
      "/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 5 5] /XStep 5 " +
        "/YStep 5 /Resources << >>",
      "0 0 2 2 re f",
    );
    const group = pdf.stream(
      "/Type /XObject /Subtype /Form /BBox [0 0 300 100] /Matrix [1 0 0 1 50 300] " +
        "/Group << /S /Transparency >> /Resources << /Font << /F1 3 0 R >> >>",
      "BT /F1 12 Tf 10 10 Td (agrupado) Tj ET",
    );
    const content = [
      // Cierres y curvas abreviadas.
      "q /W gs 100 700 m 200 700 l 200 750 l 100 750 l s Q",
      "0.5 g 100 600 m 200 600 l 200 650 l 100 650 l b 0 g",
      "300 600 m 300 600 400 650 v 320 700 340 700 y h B*",
      "q /Pattern cs /P scn 40 400 100 40 re f Q",
      `/Pattern cs /P scn ${textAt(50, 405, "con patron")} 0 g`,
      `q 40 500 100 40 re W n /S sh Q 1 g ${textAt(50, 510, "sobre degrade")} 0 g`,
      "q /Fm Do Q",
      "q /F gs /Fm Do Q",
      "1 0 0 1 0 0 cm 50 50 m 50 50 l h S",
      "BT /F1 12 Tf 14 TL 50 200 Td (uno) Tj T* (dos) Tj 0 -14 TD (tres) ' 1 0 (cuatro) \" ET",
      "BT /F1 12 Tf 90 Tz 0.4 Tc 1 Tw 50 100 Td (con espaciado) Tj ET",
    ].join("\n");

    const page = await firstPage(
      pdf.build([
        {
          content,
          resources:
            `/ExtGState << /W ${state} /F ${faded} >> /Shading << /S ${shading} >> ` +
            `/Pattern << /P ${pattern} >> /XObject << /Fm ${group} >>`,
        },
      ]),
    );

    expect(page.runs.map((r) => r.text.trim())).toEqual([
      "con patron",
      "sobre degrade",
      "agrupado",
      "uno",
      "dos",
      "tres",
      "cuatro",
      "con espaciado",
    ]);
    expect(page.rules.filter((r) => r.width === 4)).toHaveLength(4);
  });
});

describe("readLayout: imágenes y operadores que pdf.js no siempre entrega", () => {
  const paint = (source: ImagePaint["source"], extra: Partial<ImagePaint> = {}): ImagePaint => ({
    order: 1,
    matrix: [10, 0, 0, 10, 0, 0],
    source,
    color: [255, 0, 0],
    clip: { x: 0, y: 0, width: 100, height: 100 },
    exactClip: true,
    plain: true,
    passes: true,
    ...extra,
  });
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const pixels = (alpha: number) => ({
    data: new Uint8ClampedArray([9, 9, 9, alpha]),
    width: 1,
    height: 1,
  });

  it("reads bitmaps, shared objects and late masks", async () => {
    const { codec, requests } = recordingCodec();
    codec.readPixels = vi.fn(() => pixels(255));
    const page = mockObjectStorePage({
      g_shared: { width: 1, height: 1, bitmap: {} },
      "later-mask": new Uint8Array([0]),
      "mask-object": { data: new Uint8Array([0]) },
      unknown: { width: 1, height: 1, kind: 9, data: new Uint8Array(4) },
      broken: { width: 0, height: 1 },
    });

    await renderImage(page, paint({ id: "g_shared" }), box, codec);
    await renderImage(page, paint({ mask: { width: 1, height: 1, bitmap: {} } }), box, codec);
    await renderImage(
      page,
      paint({ mask: { width: 1, height: 1, data: "later-mask" } }),
      box,
      codec,
    );
    await renderImage(
      page,
      paint({ mask: { width: 1, height: 1, data: "mask-object" } }),
      box,
      codec,
    );
    for (const source of [{ id: "unknown" }, { id: "broken" }, { inline: null }] as const) {
      expect(await renderImage(page, paint(source), box, codec)).toBeUndefined();
    }
    const noData = paint({ inline: { width: 1, height: 1 } });
    expect(await renderImage(page, noData, box, codec)).toBeUndefined();

    expect(requests.map((r) => [...r.source.data])).toEqual([
      [9, 9, 9, 255],
      [255, 0, 0, 255],
      [255, 0, 0, 255],
      [255, 0, 0, 255],
    ]);
    expect(await isOpaqueImage(page, paint({ id: "g_shared" }), codec)).toBe(true);
    codec.readPixels = vi.fn(() => pixels(0));
    expect(await isOpaqueImage(page, paint({ id: "g_shared" }), codec)).toBe(false);
    for (const extra of [{ plain: false }, { matrix: [10, 2, 0, 10, 0, 0] as const }]) {
      expect(await isOpaqueImage(page, paint({ id: "g_shared" }, extra), codec)).toBe(false);
    }
    expect(await isOpaqueImage(page, paint({ mask: { width: 1, height: 1 } }), codec)).toBe(false);
  });

  it("walks solid masks, transparent colors and unbalanced state", () => {
    const list: ReadonlyArray<readonly [number, unknown]> = [
      [OPS.restore, []],
      [OPS.endAnnotation, []],
      [OPS.paintSolidColorImageMask, []],
      [OPS.paintImageXObjectRepeat, [null]],
      [OPS.paintImageMaskXObjectGroup, [[null]]],
      [OPS.paintInlineImageXObjectGroup, [null, [null]]],
      [OPS.setStrokeColorN, []],
      [OPS.setFillTransparent, []],
      [OPS.setStrokeTransparent, []],
      [OPS.paintImageXObject, ["invisible"]],
      [OPS.constructPath, [[OPS.lineTo, OPS.closePath], [10, 10], null]],
      [OPS.stroke, []],
      [OPS.beginMarkedContent, []],
      [OPS.endMarkedContent, []],
      [OPS.beginGroup, [null]],
      [OPS.endGroup, [null]],
    ];
    const walk = walkOperatorList(
      { fnArray: list.map((o) => o[0]), argsArray: list.map((o) => o[1]) },
      {
        viewport: [1, 0, 0, 1, 0, 0],
        pageRect: { x: 0, y: 0, width: 100, height: 100 },
        annotations: new Map(),
        isContentVisible: () => true,
        widthScaleOf: () => 1,
      },
    );

    expect(walk.images).toHaveLength(1);
    expect(walk.paths).toHaveLength(1);
    expect(walk.paths[0]!.strokeColor).toBeNull();
    expect(walk.paths[0]!.strokeAlpha).toBe(0);
  });
});
