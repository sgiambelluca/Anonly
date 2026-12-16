/**
 * La prueba de visibilidad del PDF con texto (ADR-244 §3, `Render_Engine.md`
 * §6 y casos 42-49), con pdfjs **real** (su build `legacy`, la de Node) y un
 * canvas con píxeles de verdad (`fixtures/node-canvas.ts`). Las páginas trampa
 * son sintéticas y armadas a mano (`fixtures/visibility-pdfs.ts`).
 */
import type { Word } from "@anonly/shared";
import { OPS, version as pdfjsVersion } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Patch de páginas para simular las fallas de la lista filtrada (caso 47): se aplica
// después del primer dibujo de cada página, que es cuando la prueba mira sus listas.
const simulate = vi.hoisted(() => ({
  afterFirstRender: undefined as ((page: object) => void) | undefined,
}));

vi.mock("pdfjs-dist", async () => {
  const legacy = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return {
    ...legacy,
    getDocument: (params: Parameters<typeof legacy.getDocument>[0]) => {
      const task = legacy.getDocument(params);
      const promise = task.promise.then((doc) => {
        const getPage = doc.getPage.bind(doc);
        doc.getPage = async (pageNumber: number) => {
          const page = await getPage(pageNumber);
          const render = page.render.bind(page);
          let first = true;
          page.render = (renderParams) => {
            const renderTask = render(renderParams);
            if (!first) return renderTask;
            first = false;
            const done = renderTask.promise.then(() => simulate.afterFirstRender?.(page));
            return { ...renderTask, promise: done } as typeof renderTask;
          };
          return page;
        };
        return doc;
      });
      return { promise, destroy: () => task.destroy() };
    },
  };
});

import { RenderPageFailedError } from "../render.errors.js";
import {
  kernelLoadDocument,
  kernelRenderPage,
  type KernelRenderOptions,
} from "../worker/kernel.js";
import { filteredListsAreSound } from "../worker/text-visibility.js";

import {
  canvasCount,
  darkPixels,
  decodeImage,
  installNodeCanvas,
  resetCanvasCount,
} from "./fixtures/node-canvas.js";
import { box, buildPdf, text, TRAPS, word } from "./fixtures/visibility-pdfs.js";

const SCALE = 150 / 72;
const OPTIONS: KernelRenderOptions = {
  jpegQuality: 0.85,
  timeoutMs: 30_000,
  abortSignal: new AbortController().signal,
};

let counter = 0;

async function load(contents: ReadonlyArray<string>): Promise<string> {
  const documentId = `vis-${(counter += 1)}`;
  await kernelLoadDocument({ documentId, buffer: buildPdf(contents) });
  return documentId;
}

function render(documentId: string, pageIndex: number, visibilityWords?: ReadonlyArray<Word>) {
  return kernelRenderPage(
    {
      documentId,
      pageIndex,
      kind: "anonymized",
      mode: "full",
      replacements: [],
      scale: SCALE,
      imageFormat: "png",
      ...(visibilityWords !== undefined ? { visibilityWords } : {}),
    },
    OPTIONS,
  );
}

function indices(result: Awaited<ReturnType<typeof render>>): ReadonlyArray<number> {
  if (result.textVisibility?.status !== "ok") throw new Error("la prueba no estuvo disponible");
  return result.textVisibility.visibleWordIndices;
}

describe("la prueba de visibilidad (ADR-244 §3)", () => {
  beforeEach(() => {
    installNodeCanvas();
    simulate.afterFirstRender = undefined;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("the export image is the same with and without the visibility test", async () => {
    const id = await load([TRAPS.visible.content]);
    const plain = await render(id, 0);
    const probed = await render(id, 0, [TRAPS.visible.word]);

    expect(Array.from(new Uint8Array(probed.encoded.bytes))).toEqual(
      Array.from(new Uint8Array(plain.encoded.bytes)),
    );
    // El orden: el dibujo de la imagen va antes de sacar el texto, así que la imagen lo trae.
    expect(darkPixels(await decodeImage(probed.encoded.bytes))).toBeGreaterThan(50);
    expect(indices(probed)).toEqual([0]);
  });

  it("hidden words never pass the visibility test", async () => {
    const names = Object.keys(TRAPS) as Array<keyof typeof TRAPS>;
    const id = await load(names.map((name) => TRAPS[name].content));
    for (const [pageIndex, name] of names.entries()) {
      const trap = TRAPS[name];
      const result = await render(id, pageIndex, [{ ...trap.word, pageIndex }]);
      expect(indices(result), name).toEqual(trap.passes ? [0] : []);
    }
  });

  it("a hidden word over visible text does not pass, the visible one does", async () => {
    // «HELLO» visible y «WORLD» invisible (Tr 3) a medio camino de pisarse.
    const content = text(10, 70, "HELLO") + text(10 + 4.2 * 5, 70, "WORLD", "3 Tr");
    const id = await load([content]);
    const visible = word("HELLO", box(10, 70, "HELLO"));
    const hidden = word("WORLD", box(10 + 4.2 * 5, 70, "WORLD"));
    const result = await render(id, 0, [visible, hidden]);
    expect(indices(result)).toEqual([0]);

    // Sin ningún píxel propio (su caja entera cae adentro de la ensanchada de la otra): no pasa.
    const inside = word("EL", box(10 + 8.4, 70, "EL"));
    const sinPropios = await render(id, 0, [visible, inside]);
    expect(indices(sinPropios)).toEqual([0]);
  });

  it("a word fused with hidden letters does not pass at all", async () => {
    const full = word("ABCDEF", box(10, 70, "ABCDEF"));
    const cover = (from: number, to: number): string =>
      `0 g ${10 + from * 8.4 - 0.5} 55 ${(to - from) * 8.4 + 1} 25 re f\n`;
    const pages = [
      text(10, 70, "ABCDEF") + cover(0, 2), // al principio
      text(10, 70, "ABCDEF") + cover(2, 4), // en el medio
      text(10, 70, "ABCDEF") + cover(4, 6), // al final
      text(10, 70, "ABCDEF") + cover(2, 3), // una sola letra
      text(10, 70, "ABCDEF"), // control: entera visible
    ];
    const id = await load(pages);
    for (let i = 0; i < 4; i++)
      expect(indices(await render(id, i, [full])), `página ${i}`).toEqual([]);
    expect(indices(await render(id, 4, [full]))).toEqual([0]);
  });

  it("ocr words pass without a second draw", async () => {
    const id = await load([TRAPS.blackBox.content]);
    const ocr = word("HELLO", box(10, 70, "HELLO"), "ocr");
    resetCanvasCount();
    const withoutNative = await render(id, 0, [ocr]);
    const canvasesWithoutSecondDraw = canvasCount();
    expect(indices(withoutNative)).toEqual([0]);

    // Con una palabra nativa de por medio hay un canvas más (el segundo dibujo) y la de OCR pasa igual.
    resetCanvasCount();
    const mixed = await render(id, 0, [ocr, { ...TRAPS.blackBox.word }]);
    expect(canvasCount()).toBe(canvasesWithoutSecondDraw + 1);
    expect(indices(mixed)).toEqual([0]);

    // Vacío: ok, sin índices y sin segundo dibujo.
    resetCanvasCount();
    const empty = await render(id, 0, []);
    expect(indices(empty)).toEqual([]);
    expect(canvasCount()).toBe(canvasesWithoutSecondDraw);
  });

  it("every simulated filter failure returns unavailable without throwing", async () => {
    const sims: Record<string, (page: object) => void> = {
      // el filtro no se aplica: las escrituras sobre las listas se pierden
      noop: (page) => {
        for (const state of intentStates(page)) {
          const list = state["operatorList"] as { fnArray: number[]; argsArray: unknown[] };
          list.fnArray = new Proxy(list.fnArray, { set: () => true });
        }
      },
      // los códigos de texto corridos en la lista cacheada
      wrongCodes: (page) => {
        for (const state of intentStates(page)) {
          const list = state["operatorList"] as { fnArray: number[] };
          list.fnArray = list.fnArray.map((code) =>
            code === 44 || code === 45 ? code + 100 : code,
          );
        }
      },
      // el campo interno desaparece
      renamed: (page) => {
        Object.defineProperty(page, "_intentStates", { value: undefined, configurable: true });
      },
      // se filtra una copia y el dibujo usa otra lista
      detached: (page) => {
        const original = Reflect.get(page, "_intentStates") as Map<
          unknown,
          Record<string, unknown>
        >;
        const clone = new Map(
          [...original].map(([key, state]) => {
            const list = state["operatorList"] as { fnArray: number[]; argsArray: unknown[] };
            return [
              key,
              {
                ...state,
                operatorList: {
                  ...list,
                  fnArray: [...list.fnArray],
                  argsArray: [...list.argsArray],
                },
              },
            ] as const;
          }),
        );
        let reads = 0;
        Object.defineProperty(page, "_intentStates", {
          configurable: true,
          get: () => (reads++ === 0 ? clone : original),
        });
      },
    };
    for (const [name, simulation] of Object.entries(sims)) {
      // Un documento nuevo por falla: cada simulación deja su página rota.
      const id = await load([TRAPS.visible.content]);
      simulate.afterFirstRender = simulation;
      const result = await render(id, 0, [TRAPS.visible.word]);
      expect(result.textVisibility, name).toEqual({ status: "unavailable" });
      // La imagen del export está igual: no depende de la prueba.
      expect(darkPixels(await decodeImage(result.encoded.bytes)), name).toBeGreaterThan(50);
    }
  });

  it("a filter that removes more than text is detected", () => {
    const before = { fnArray: [1, 44, 2, 85], argsArray: [null, ["x"], null, ["img"]] };
    const text = new Set([44]);
    // Saca el texto (44) y de más la imagen (85).
    const dep = OPS.dependency;
    const stripped = { fnArray: [1, dep, 2, dep], argsArray: [null, [], null, []] };
    expect(filteredListsAreSound([stripped], [before], 1, 1, 1, text)).toBe(false);
    const good = { fnArray: [1, dep, 2, 85], argsArray: [null, [], null, before.argsArray[3]] };
    expect(filteredListsAreSound([good], [before], 1, 1, 1, text)).toBe(true);
  });

  it("a hidden word over the sentinel does not pass", async () => {
    // Texto invisible (Tr 3) en la esquina inferior derecha, donde el dibujo B pone el testigo.
    const content = `BT 3 Tr /F1 6 Tf 192 1 Td (XY) Tj ET\n0 Tr\n` + text(10, 70, "HELLO");
    const id = await load([content]);
    const hidden = word("XY", { x: 192, y: 95, width: 8, height: 5 });
    const result = await render(id, 0, [hidden, TRAPS.visible.word]);
    // La visible pasa; la escondida sobre el testigo no, aunque ahí cambien píxeles entre A y B.
    expect(indices(result)).toEqual([1]);
  });

  it("the page is cleaned up on every path when the probe is active", async () => {
    const cleanups = vi.fn();
    const watch = (page: object): void => {
      const original = Reflect.get(page, "cleanup") as () => void;
      Reflect.set(page, "cleanup", () => {
        cleanups();
        original.call(page);
      });
    };
    // Falla pintar o codificar después del dibujo A: la señal se cancela justo después del primer dibujo.
    const id = await load([TRAPS.visible.content]);
    const controller = new AbortController();
    simulate.afterFirstRender = (page) => {
      watch(page);
      controller.abort();
    };
    await expect(
      kernelRenderPage(
        {
          documentId: id,
          pageIndex: 0,
          kind: "anonymized",
          mode: "full",
          replacements: [],
          scale: SCALE,
          imageFormat: "png",
          visibilityWords: [TRAPS.visible.word],
        },
        { ...OPTIONS, abortSignal: controller.signal },
      ),
    ).rejects.toBeDefined();
    expect(cleanups).toHaveBeenCalledTimes(1);

    // Y por el camino normal: una sola vez.
    cleanups.mockClear();
    const other = await load([TRAPS.visible.content]);
    simulate.afterFirstRender = watch;
    await render(other, 0, [TRAPS.visible.word]);
    expect(cleanups).toHaveBeenCalledTimes(1);
  });

  it("pdfjs version is the one the visibility checks were proven on", () => {
    // Al actualizar pdfjs, las cuatro comprobaciones se vuelven a probar contra sus fallas simuladas.
    expect(pdfjsVersion).toBe("4.10.38");
  });

  it("a failed second draw is a page failure, not an unavailable test", async () => {
    const id = await load([TRAPS.visible.content]);
    vi.stubGlobal("OffscreenCanvas", undefined);
    await expect(render(id, 0, [TRAPS.visible.word])).rejects.toBeInstanceOf(RenderPageFailedError);
  });
});

function intentStates(page: object): Array<Record<string, unknown>> {
  const states = Reflect.get(page, "_intentStates") as Map<unknown, Record<string, unknown>>;
  return [...states.values()];
}
