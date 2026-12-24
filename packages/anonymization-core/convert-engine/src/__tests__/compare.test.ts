/** Comparar dos PDF ya leídos (`core/Convert_Engine.md` §6.19). `decode-native.ts` está mockeado (§14). */

import {
  EngineErrorCode,
  type FileDifference,
  type LayoutPage,
  type LayoutRun,
  type PageLayout,
  type Word,
} from "@anonly/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { diffRange, diffWords, MAX_EDITS, type Hunk } from "../compare-diff.js";
import { normalizeWord } from "../compare.js";
import { ConvertEngine } from "../convert.engine.js";
import { decodeNative, thumbnailNative } from "../decode-native.js";

import { createConvertConfig, createConvertContext } from "./fixtures/test-helpers.js";

vi.mock("../decode-native.js", async (original) => ({
  ...(await original<object>()),
  decodeNative: vi.fn(),
  thumbnailNative: vi.fn(),
}));

function run(text: string, x: number, baseline: number, width = text.length * 5): LayoutRun {
  return {
    text,
    bbox: { x, y: baseline - 8, width, height: 10 },
    baseline,
    angle: 0,
    fontSize: 10,
    fontName: "ArialMT",
    fontFamily: "sans",
    bold: false,
    italic: false,
    color: "#000000",
  };
}

function page(
  runs: ReadonlyArray<LayoutRun>,
  extra: Partial<PageLayout> = {},
  more: Partial<Omit<LayoutPage, "layout">> = {},
): LayoutPage {
  return {
    layout: {
      pageIndex: 0,
      width: 600,
      height: 800,
      runs,
      rules: [],
      fills: [],
      images: [],
      drawings: [],
      links: [],
      needsOcr: false,
      ...extra,
    },
    drawingImages: [],
    ...more,
  };
}

/** Un renglón por texto, separados como párrafos sueltos. */
const lines = (...texts: string[]): LayoutRun[] => texts.map((t, i) => run(t, 60, 100 + i * 40));

/** Cada imagen es un byte: su tono. */
const picture = (tone: number, x = 400, y = 600) => ({
  bbox: { x, y, width: 80, height: 40 },
  image: {
    bytes: new Uint8Array([tone]).buffer,
    format: "png" as const,
    widthPx: 8,
    heightPx: 4,
  },
});

const ocr = (text: string, x: number, y: number, confidence = 0.95): Word => ({
  text,
  bbox: { x, y, width: text.length * 5, height: 10 },
  pageIndex: 0,
  confidence,
  source: "ocr",
});

/** La miniatura RGBA de 16 × 16 de una firma de trazo fino sobre 320 × 120 píxeles. */
function thumbnail(
  points: ReadonlyArray<readonly [number, number]>,
  { shift = 0, paper = 255, noise = 0 } = {},
): Uint8Array {
  const [width, height] = [320, 120];
  const grey = new Uint8Array(width * height).fill(paper);
  for (let i = 1; i < points.length; i += 1) {
    const [[a, b], [c, d]] = [points[i - 1]!, points[i]!];
    for (let k = 0; k <= 400; k += 1) {
      const x = Math.round(a + ((c - a) * k) / 400) + shift;
      const y = Math.round(b + ((d - b) * k) / 400) + shift;
      for (let v = 0; v < 2; v += 1) grey.fill(0, (y + v) * width + x, (y + v) * width + x + 2);
    }
  }
  // Un ruido con semilla: siempre el mismo.
  let seed = 7;
  for (let i = 0; i < grey.length && noise > 0; i += 1) {
    seed = (seed * 48271) % 2147483647;
    grey[i] = Math.max(0, Math.min(255, grey[i]! + (seed % (2 * noise + 1)) - noise));
  }
  const out = new Uint8Array(16 * 16 * 4).fill(255);
  for (let j = 0; j < 16; j += 1) {
    for (let i = 0; i < 16; i += 1) {
      let [sum, count] = [0, 0];
      for (let y = Math.floor((j * height) / 16); y < ((j + 1) * height) / 16 - 1; y += 1) {
        for (let x = (i * width) / 16; x < ((i + 1) * width) / 16; x += 1) {
          sum += grey[y * width + x]!;
          count += 1;
        }
      }
      out.fill(Math.round(sum / count), (j * 16 + i) * 4, (j * 16 + i) * 4 + 3);
    }
  }
  return out;
}

async function compare(
  original: ReadonlyArray<LayoutPage>,
  modified: ReadonlyArray<LayoutPage>,
): Promise<ReadonlyArray<FileDifference>> {
  const engine = new ConvertEngine();
  const ctx = createConvertContext(undefined, createConvertConfig());
  await engine.init(ctx);
  return engine.compareFiles({ documentId: "o", original, modified }, ctx);
}

const summary = (differences: ReadonlyArray<FileDifference>) =>
  differences.map(({ kind, what, original, modified }) => [
    kind,
    what,
    original?.text,
    modified?.text,
  ]);

beforeEach(() => {
  vi.mocked(decodeNative).mockReset().mockRejectedValue(new Error("sin lienzo"));
  vi.mocked(thumbnailNative)
    .mockReset()
    .mockImplementation((bytes) =>
      Promise.resolve(new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : bytes[0]!))),
    );
});

describe("Convert Engine — compare (§6.19)", () => {
  it("compare ignores line and page breaks", async () => {
    const original = [
      page([
        run("El acta se firma en la sala principal del edificio y queda ar-", 60, 100, 480),
        run("chivada con las demás.", 60, 112),
        run("Segundo párrafo “citado” — al final.", 60, 200),
      ]),
    ];
    const modified = [
      page([
        run("El acta se firma en la", 60, 100),
        run("sala principal del edificio y queda archivada", 60, 140),
      ]),
      page([run("con las demás.", 60, 100), run('Segundo párrafo "citado" - al final.', 60, 200)], {
        pageIndex: 1,
      }),
    ];
    await expect(compare(original, modified)).resolves.toEqual([]);
    expect(normalizeWord("so\u00adplo ‘a’ «b» –")).toBe("soplo'a'\"b\"-");
  });

  it("compare reports added, removed and changed text", async () => {
    const original = [
      page(
        lines(
          "Primera linea comun del texto",
          "El monto total es 100 pesos",
          "Esta frase desaparece entera",
          "Otra linea comun",
          "Cierre comun del escrito",
        ),
      ),
    ];
    const modified = [
      page(
        lines(
          "Primera linea comun del texto",
          "El monto total es 250 pesos",
          "Otra linea comun",
          "Parrafo nuevo agregado ahora",
          "Cierre comun del escrito",
        ),
      ),
    ];
    const differences = await compare(original, modified);
    expect(summary(differences)).toEqual([
      ["changed", "text", "100", "250"],
      ["removed", "text", "Esta frase desaparece entera", undefined],
      ["added", "text", undefined, "Parrafo nuevo agregado ahora"],
    ]);
    const [changed, removed, added] = differences;
    expect(changed?.modified?.boxes).toHaveLength(1);
    const box = changed?.modified?.boxes[0]?.bbox;
    expect([box?.x, box?.y, Math.round(box?.width ?? 0), box?.height]).toEqual([150, 132, 15, 10]);
    expect(removed?.original?.boxes).toHaveLength(1);
    expect(added?.modified?.boxes[0]?.bbox).toMatchObject({ x: 60, y: 212 });

    // Una caja por renglón; y dos cambios separados por una palabra corta son uno.
    const two = await compare(
      [page(lines("rojo y azul"))],
      [page([...lines("verde y negro"), run("algo mas", 60, 112)])],
    );
    expect(summary(two)).toEqual([["changed", "text", "rojo y azul", "verde y negro algo mas"]]);
    expect(two[0]?.modified?.boxes).toHaveLength(2);

    // El encabezado y el pie van aparte y sin el número de página.
    const running = (title: string) =>
      [0, 1, 2].map((i) =>
        page([run(title, 60, 40), run(`Hoja ${i + 1}`, 500, 770), ...lines(`Cuerpo ${i + 20}`)], {
          pageIndex: i,
        }),
      );
    expect(summary(await compare(running("Informe viejo"), running("Informe nuevo")))).toEqual([
      ["changed", "text", "viejo", "nuevo"],
    ]);
  });

  it("compare reports a different signature with the same text", async () => {
    const signed = (tone: number, extra: ReturnType<typeof picture>[] = []) => [
      page(lines("El mismo texto en los dos"), { images: [picture(tone), ...extra] }),
    ];
    await expect(compare(signed(10), signed(30))).resolves.toEqual([]);
    const changed = await compare(signed(10), signed(200));
    expect(summary(changed)).toEqual([["changed", "image", "", ""]]);
    expect(changed[0]?.modified?.boxes).toEqual([
      { pageIndex: 0, bbox: { x: 400, y: 600, width: 80, height: 40 } },
    ]);
    expect(summary(await compare(signed(10), signed(10, [picture(120, 60, 20)])))).toEqual([
      ["added", "image", undefined, ""],
    ]);
    expect(summary(await compare(signed(10, [picture(120, 60, 700)]), signed(10)))).toEqual([
      ["removed", "image", "", undefined],
    ]);

    // Un dibujo también cuenta; una imagen que no se puede abrir se compara por sus bytes.
    const drawn = (tone: number): LayoutPage => {
      const { bbox, image } = picture(tone);
      return page(lines("Texto"), { drawings: [bbox] }, { drawingImages: [image] });
    };
    expect(summary(await compare([drawn(10)], [drawn(200)]))).toEqual([
      ["changed", "image", "", ""],
    ]);
    vi.mocked(thumbnailNative).mockResolvedValue(null);
    await expect(compare([drawn(10)], [drawn(10)])).resolves.toEqual([]);
    expect(summary(await compare([drawn(10)], [drawn(30)]))).toEqual([
      ["changed", "image", "", ""],
    ]);
  });

  it("compare tells apart two thin signatures and an empty box", async () => {
    // Imagen 1: una firma; 2: otra; 3: la primera escaneada de nuevo; 4 y 5: recuadros vacíos.
    const A = [
      [20, 90],
      [50, 20],
      [70, 95],
      [95, 30],
      [115, 90],
      [150, 50],
      [190, 80],
      [300, 60],
    ] as const;
    const B = [
      [30, 30],
      [60, 100],
      [100, 25],
      [130, 25],
      [120, 100],
      [200, 100],
      [210, 40],
      [290, 95],
    ] as const;
    const prints = new Map([
      [1, thumbnail(A)],
      [2, thumbnail(B)],
      [3, thumbnail(A, { shift: 1, paper: 236, noise: 12 })],
      [4, thumbnail([])],
      [5, thumbnail([], { paper: 240, noise: 10 })],
    ]);
    vi.mocked(thumbnailNative).mockImplementation((bytes) =>
      Promise.resolve(prints.get(bytes[0]!)!),
    );
    const signed = (id: number) => [page(lines("Firma"), { images: [picture(id)] })];
    const changed = [["changed", "image", "", ""]];
    expect(summary(await compare(signed(1), signed(2)))).toEqual(changed);
    expect(summary(await compare(signed(1), signed(4)))).toEqual(changed);
    expect(summary(await compare(signed(1), signed(5)))).toEqual(changed);
    await expect(compare(signed(1), signed(3))).resolves.toEqual([]);
    await expect(compare(signed(4), signed(5))).resolves.toEqual([]);
  });

  it("compare always reports a changed digit", async () => {
    const amount = (text: string): LayoutPage[] => [
      page([], { needsOcr: true }, { ocrWords: [ocr("Total", 60, 100), ocr(text, 100, 100, 0.5)] }),
    ];
    expect(summary(await compare(amount("1.000"), amount("9.000")))).toEqual([
      ["changed", "text", "1.000", "9.000"],
    ]);
    expect(summary(await compare(amount("100"), amount("1000")))).toEqual([
      ["changed", "text", "100", "1000"],
    ]);
    // Una letra dudosa al lado de las mismas cifras sigue sin informarse.
    await expect(compare(amount("art.5"), amount("arl.5"))).resolves.toEqual([]);
  });

  it("compare skips doubtful OCR letters", async () => {
    const scan = (word: string, confidence: number): LayoutPage =>
      page(
        [],
        {
          needsOcr: true,
          images: [{ ...picture(50), bbox: { x: 0, y: 0, width: 600, height: 800 } }],
        },
        {
          ocrWords: [
            ocr("Primera", 60, 100),
            ocr(word, 120, 100, confidence),
            ocr("final", 200, 100),
          ],
        },
      );
    // La foto de la hoja no se compara.
    await expect(compare([scan("casa", 0.95)], [scan("casa", 0.95)])).resolves.toEqual([]);
    await expect(compare([scan("casa", 0.95)], [scan("cesa", 0.5)])).resolves.toEqual([]);
    await expect(compare([scan("casa", 0.95)], [scan("casas", 0.7)])).resolves.toEqual([]);
    expect(thumbnailNative).not.toHaveBeenCalled();
    expect(summary(await compare([scan("casa", 0.95)], [scan("cesa", 0.9)]))).toEqual([
      ["changed", "text", "casa", "cesa"],
    ]);
    expect(summary(await compare([scan("casa", 0.95)], [scan("perro", 0.5)]))).toEqual([
      ["changed", "text", "casa", "perro"],
    ]);
    // Una sola palabra leída por el OCR sobre la foto también se compara.
    const lone = (text: string): LayoutPage =>
      page([], { needsOcr: true }, { ocrWords: [ocr(text, 60, 100)] });
    expect(summary(await compare([lone("uno")], [lone("otro")]))).toEqual([
      ["changed", "text", "uno", "otro"],
    ]);
  });

  it("compare handles two unrelated long files", async () => {
    const long = (prefix: string): LayoutPage[] =>
      Array.from({ length: 100 }, (_, p) =>
        page(
          Array.from({ length: 60 }, (_, l) =>
            run(
              Array.from({ length: 10 }, (_, w) => `${prefix}${p * 600 + l * 10 + w}`).join(" "),
              40,
              60 + l * 12,
              500,
            ),
          ),
          { pageIndex: p },
        ),
      );
    const original = long("a");
    const modified = long("b");
    const start = performance.now();
    const differences = await compare(original, modified);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(differences.map((d) => d.kind)).toEqual(["changed"]);
    expect(differences[0]?.original?.text.split(" ")).toHaveLength(60_000);

    // Pasado el tope, se parte por los párrafos iguales y únicos en los dos.
    const count = MAX_EDITS;
    const a = Int32Array.from([...Array.from({ length: count }, (_, i) => i), 1_000_000]);
    const b = Int32Array.from([1_000_000, ...Array.from({ length: count }, (_, i) => i + 500_000)]);
    const paragraphsA = [...new Array<number>(count).fill(0), 1];
    const paragraphsB = [0, ...new Array<number>(count).fill(1)];
    expect(diffWords(a, b, paragraphsA, paragraphsB)).toEqual([
      { aFrom: 0, aTo: count, bFrom: 0, bTo: 0 },
      { aFrom: count + 1, aTo: count + 1, bFrom: 1, bTo: count + 1 },
    ]);
    const short: Hunk[] = [];
    expect(diffRange({ aFrom: 0, aTo: 9, bFrom: 0, bTo: 9 }, (i, j) => i === j + 4, 3, short)).toBe(
      false,
    );
    expect(short).toEqual([]);
  });

  it("finds the same differences as the dynamic program", () => {
    // Un generador con semilla: los casos son siempre los mismos.
    let seed = 7;
    const random = (): number => (seed = (seed * 48271) % 2147483647) % 4;
    const length = (): number => (seed = (seed * 48271) % 2147483647) % 14;
    for (let round = 0; round < 400; round += 1) {
      const a = Array.from({ length: length() }, random);
      const b = Array.from({ length: length() }, random);
      const common = a.reduce<number[]>(
        (row, x) =>
          row.reduce<number[]>(
            (next, _, j) =>
              j === 0
                ? [0]
                : [...next, x === b[j - 1] ? row[j - 1]! + 1 : Math.max(next[j - 1]!, row[j]!)],
            [],
          ),
        new Array<number>(b.length + 1).fill(0),
      )[b.length]!;
      const hunks: Hunk[] = [];
      diffRange(
        { aFrom: 0, aTo: a.length, bFrom: 0, bTo: b.length },
        (i, j) => a[i] === b[j],
        99,
        hunks,
      );
      const edits = hunks.reduce((sum, h) => sum + h.aTo - h.aFrom + h.bTo - h.bFrom, 0);
      expect(edits, `${a.join("")} ${b.join("")}`).toBe(a.length + b.length - 2 * common);
      // Lo que queda fuera de los tramos es igual de los dos lados.
      let [i, j] = [0, 0];
      for (const h of [
        ...hunks,
        { aFrom: a.length, aTo: a.length, bFrom: b.length, bTo: b.length },
      ]) {
        expect(a.slice(i, h.aFrom)).toEqual(b.slice(j, h.bFrom));
        [i, j] = [h.aTo, h.bTo];
      }
    }
  });

  it("compareFiles checks its input, its deadline and cancellation", async () => {
    const engine = new ConvertEngine();
    const ctx = createConvertContext(undefined, createConvertConfig());
    await engine.init(ctx);
    const input = { documentId: "o", original: [page(lines("a"))], modified: [page(lines("b"))] };
    await expect(engine.compareFiles({ ...input, documentId: "" }, ctx)).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
    const broken = JSON.parse('{"documentId":"o","original":{}}') as typeof input;
    await expect(engine.compareFiles(broken, ctx)).rejects.toMatchObject({
      code: EngineErrorCode.INVALID_INPUT,
    });
    await expect(
      engine.compareFiles({ ...input, original: [JSON.parse("{}") as LayoutPage] }, ctx),
    ).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "compare" },
    });
    const controller = new AbortController();
    const running = engine.compareFiles(input, { ...ctx, abortSignal: controller.signal });
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await expect(
      engine.compareFiles(input, { ...ctx, abortSignal: controller.signal }),
    ).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
  });
});
