import {
  CancelledError,
  EngineError,
  EngineEvents,
  EntityType,
  EventChannel,
  type EngineContext,
  type EntityFound,
  type NerFinished,
  type NerKernelSpan,
  type NerModelReady,
  type NerPageFinished,
} from "@anonly/shared";
import { pipeline } from "@huggingface/transformers";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@huggingface/transformers", () => ({
  pipeline: vi.fn(),
  env: {
    allowRemoteModels: true,
    localModelPath: "/models/",
    backends: { onnx: { wasm: {} } },
  },
}));

import { extendAddressSpan } from "../address-extension.js";
import { NerEngine } from "../ner.engine.js";
import { NerModelMissingError, NerPageFailedError, NerTimeoutError } from "../ner.errors.js";

import { extendedAddressText } from "./fixtures/address-helpers.js";
import { createMarkingPool, pageOf } from "./fixtures/rescan-helpers.js";
import {
  asPipelineMock,
  createEngineContext,
  createMockConfig,
  createResolvedNerPool,
  makeNerPageInput,
  mockTokenClassificationPipeline,
  nerToken,
  type NerPoolDispatchParams,
} from "./fixtures/test-helpers.js";

describe("NerEngine — unit tests", () => {
  let engine: NerEngine;
  let ctx: EngineContext;

  beforeEach(() => {
    vi.clearAllMocks();
    engine = new NerEngine();
    ctx = createEngineContext();
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  it("confidence ∈ [0,1] (promedio de los scores de los tokens del span)", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([nerToken("B-PER", "Juan", 0.8, 0), nerToken("I-PER", "Pérez", 0.6, 1)]),
      ),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-confidence", 0, ["Juan", "Pérez"]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toHaveLength(1);
    const confidence = output.occurrences[0]?.confidence ?? -1;
    expect(confidence).toBeCloseTo(0.7, 5);
    expect(confidence).toBeGreaterThanOrEqual(0);
    expect(confidence).toBeLessThanOrEqual(1);
  });

  it("bbox mapped correctly to words (unión de las Word que componen la entidad)", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([nerToken("B-PER", "Juan", 0.9, 0), nerToken("I-PER", "Pérez", 0.9, 1)]),
      ),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-bbox", 0, ["Juan", "Pérez", "vive", "en", "Madrid"]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toHaveLength(1);
    const occurrence = output.occurrences[0];
    const words = input.words;
    const wordJuan = words[0];
    const wordPerez = words[1];
    expect(wordJuan).toBeDefined();
    expect(wordPerez).toBeDefined();
    if (wordJuan === undefined || wordPerez === undefined) throw new Error("unreachable");

    const expectedX = Math.min(wordJuan.bbox.x, wordPerez.bbox.x);
    const expectedY = Math.min(wordJuan.bbox.y, wordPerez.bbox.y);
    const expectedRight = Math.max(
      wordJuan.bbox.x + wordJuan.bbox.width,
      wordPerez.bbox.x + wordPerez.bbox.width,
    );

    expect(occurrence?.bbox.x).toBe(expectedX);
    expect(occurrence?.bbox.y).toBe(expectedY);
    expect(occurrence?.bbox.width).toBe(expectedRight - expectedX);
    expect(occurrence?.wordSpan).toEqual({ startIndex: 0, endIndexExclusive: 2 });
  });

  // ADR-066 §6: la unión de bboxes arma un bbox NUEVO; sin propagación
  // explícita `rotation` se cae en silencio y el pintado rotado de §7 nunca se
  // activa. Es el camino que recorre el nombre de un firmante vertical desde
  // que ADR-067 lo dejó contiguo en `Page.text`.
  it("propagates rotation when every word of the entity agrees on the angle", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([
          nerToken("B-PER", "Echeverria,", 0.9, 0),
          nerToken("I-PER", "Marta", 0.9, 1),
        ]),
      ),
    );
    await engine.init(ctx);
    const base = makeNerPageInput("doc-rot", 0, ["Echeverria,", "Marta", "firmo"]);
    const input = {
      ...base,
      words: base.words.map((w) => ({ ...w, bbox: { ...w.bbox, rotation: 90 as const } })),
    };
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences[0]?.bbox.rotation).toBe(90);
  });

  // ADR-088 §1 supersede el caso que este test cubría. La regla de ADR-066 §6
  // —si las palabras del span discrepan en el ángulo, `rotation` queda
  // ausente— sigue en `mapSpanToWords` como defensa en profundidad, pero
  // `processPage` ya no puede producir un span así: un batch es de una sola
  // orientación, así que la garantía que se afirma acá es más fuerte que la
  // anterior (no se omite el ángulo: no se mezclan las palabras).
  it("never puts words that disagree on the angle in the same occurrence", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([nerToken("B-PER", "Juan", 0.9, 0), nerToken("I-PER", "Pérez", 0.9, 1)]),
      ),
    );
    await engine.init(ctx);
    const base = makeNerPageInput("doc-rot-mixta", 0, ["Juan", "Pérez", "vive"]);
    const input = {
      ...base,
      words: base.words.map((w, i) =>
        i === 0 ? { ...w, bbox: { ...w.bbox, rotation: 90 as const } } : w,
      ),
    };
    const output = await engine.processPage(input, ctx);

    // "Juan" está rotado y "Pérez" no: caen en batches distintos, así que
    // ninguna ocurrencia abarca a los dos y cada una conserva su propio ángulo.
    for (const occurrence of output.occurrences) {
      expect(occurrence.value).not.toContain("Juan Pérez");
    }
    const rotada = output.occurrences.find((o) => o.value === "Juan");
    expect(rotada?.bbox.rotation).toBe(90);
  });

  // ─── ADR-088 §1: el batch nunca mezcla orientaciones ───

  describe("batches por corrida rotada (ADR-088 §1, NER_Engine.md §13 caso 19)", () => {
    /** `ctx` con un `batchSize` propio, mismo patrón que el test de §12 de más abajo. */
    function ctxWithBatchSize(batchSize: number): EngineContext {
      return createEngineContext({
        config: createMockConfig({
          ner: {
            modelId: "test-model",
            quantization: "q8",
            confidenceThreshold: 0.7,
            batchSize,
            enabled: true,
          },
        }),
      });
    }

    /** Los textos con los que se invocó al modelo, en orden — un batch cada uno. */
    function captureBatchTexts(): { readonly seen: string[] } {
      const seen: string[] = [];
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline((text: string) => {
          seen.push(text);
          return Promise.resolve([]);
        }),
      );
      return { seen };
    }

    it("a page with no rotated text produces the same batches as before ADR-088", async () => {
      const { seen } = captureBatchTexts();
      await engine.init(ctx);
      const input = makeNerPageInput("doc-plano", 0, ["uno", "dos", "tres", "cuatro", "cinco"]);

      await engine.processPage(input, ctxWithBatchSize(2));

      // 5 palabras, batchSize 2 ⇒ 3 batches por batchSize, sin ningún borde de
      // corrida de por medio. Es la no regresión: sobre texto horizontal el
      // corte nuevo no existe.
      expect(seen).toEqual(["uno dos", "tres cuatro", "cinco"]);
    });

    it("a 90° run and a 270° run never share a batch", async () => {
      const { seen } = captureBatchTexts();
      await engine.init(ctx);
      const base = makeNerPageInput("doc-dos-runs", 0, [
        "cuerpo",
        "Folio",
        "Pérez",
        "JUZGADO",
        "LOPEZ",
      ]);
      const rotations = [undefined, 270, 270, 90, 90] as const;
      const input = {
        ...base,
        words: base.words.map((w, i) => {
          const rotation = rotations[i];
          return rotation === undefined ? w : { ...w, bbox: { ...w.bbox, rotation } };
        }),
      };

      await engine.processPage(input, ctxWithBatchSize(256));

      // El tercer batch llega al modelo en Title Case: los dos cambios de
      // ADR-088 componen sobre el mismo texto, y es el caso real del sello.
      expect(seen).toEqual(["cuerpo", "Folio Pérez", "Juzgado Lopez"]);
    });

    it("a rotated run longer than batchSize is still split by batchSize", async () => {
      const { seen } = captureBatchTexts();
      await engine.init(ctx);
      const base = makeNerPageInput("doc-run-largo", 0, ["a", "b", "c", "d"]);
      const input = {
        ...base,
        words: base.words.map((w) => ({ ...w, bbox: { ...w.bbox, rotation: 90 as const } })),
      };

      await engine.processPage(input, ctxWithBatchSize(3));

      // El corte por corrida AGREGA bordes, no los saca: batchSize sigue siendo
      // el máximo adentro de la corrida.
      expect(seen).toEqual(["a b c", "d"]);
    });

    it("chunk offsets still point at the same slice of Page.text", async () => {
      const { seen } = captureBatchTexts();
      await engine.init(ctx);
      const base = makeNerPageInput("doc-offsets", 0, ["cuerpo", "largo", "Folio", "Pérez"]);
      const input = {
        ...base,
        words: base.words.map((w, i) =>
          i >= 2 ? { ...w, bbox: { ...w.bbox, rotation: 270 as const } } : w,
        ),
      };

      await engine.processPage(input, ctx);

      // Cada batch tiene que ser un slice literal de Page.text: de eso depende
      // que los offsets que devuelve el kernel sigan siendo absolutos al
      // sumarles el startIndex del chunk.
      for (const text of seen) {
        expect(input.text).toContain(text);
      }
      expect(seen.join(" ")).toBe(input.text);
    });
  });

  it("leaves rotation absent for horizontal text", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([nerToken("B-PER", "Juan", 0.9, 0)])),
    );
    await engine.init(ctx);
    const output = await engine.processPage(
      makeNerPageInput("doc-rot-ausente", 0, ["Juan", "Pérez"]),
      ctx,
    );

    expect(output.occurrences[0]?.bbox.rotation).toBeUndefined();
  });

  // Caso 26 (§13, ADR-074 §2/§3). Espejo exacto de los tests de regex-engine
  // (P-2 prohíbe compartir código entre motores).
  describe("fragments (footprint multi-línea)", () => {
    // El test que define el ADR de este lado, y el motor donde se midió
    // (NER_Engine.md §10): "Diego" cierra un renglón, "Ramos Vargas," abre
    // el siguiente. Envolvente medida sobre la pericia real: 557,2 × 18,2 pt.
    // Emite UNA Occurrence con fragments.length === 2, y bbox sigue siendo
    // la envolvente de los dos.
    it("an entity split across two lines emits one occurrence with two fragments", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() =>
          Promise.resolve([
            nerToken("B-PER", "Diego", 0.9, 0),
            nerToken("I-PER", "Ramos", 0.9, 1),
            nerToken("I-PER", "Vargas,", 0.9, 2),
          ]),
        ),
      );
      await engine.init(ctx);
      const base = makeNerPageInput("doc-two-lines", 0, ["Diego", "Ramos", "Vargas,", "firmo"]);
      const input = {
        ...base,
        words: base.words.map((w, i) => (i >= 1 ? { ...w, bbox: { ...w.bbox, y: 130 } } : w)),
      };
      const output = await engine.processPage(input, ctx);

      const wordDiego = input.words[0]!;
      const wordRamos = input.words[1]!;
      const wordVargas = input.words[2]!;
      expect(output.occurrences[0]?.fragments).toEqual([
        wordDiego.bbox,
        {
          x: wordRamos.bbox.x,
          y: wordRamos.bbox.y,
          width: wordVargas.bbox.x + wordVargas.bbox.width - wordRamos.bbox.x,
          height: 12,
        },
      ]);
      expect(output.occurrences[0]?.bbox).toEqual({
        x: Math.min(wordDiego.bbox.x, wordRamos.bbox.x),
        y: Math.min(wordDiego.bbox.y, wordRamos.bbox.y),
        width:
          Math.max(
            wordDiego.bbox.x + wordDiego.bbox.width,
            wordVargas.bbox.x + wordVargas.bbox.width,
          ) - Math.min(wordDiego.bbox.x, wordRamos.bbox.x),
        height: wordRamos.bbox.y + 12 - wordDiego.bbox.y,
      });
    });

    // No-regresión: el caso normal (una sola línea) no cambia ni un byte.
    it("a single-line entity carries no fragments and its bbox is unchanged", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() =>
          Promise.resolve([nerToken("B-PER", "Juan", 0.9, 0), nerToken("I-PER", "Pérez", 0.9, 1)]),
        ),
      );
      await engine.init(ctx);
      const input = makeNerPageInput("doc-single-line", 0, ["Juan", "Pérez", "vive"]);
      const output = await engine.processPage(input, ctx);

      expect(output.occurrences[0]?.fragments).toBeUndefined();
      const wordJuan = input.words[0]!;
      const wordPerez = input.words[1]!;
      expect(output.occurrences[0]?.bbox).toEqual({
        x: wordJuan.bbox.x,
        y: wordJuan.bbox.y,
        width: wordPerez.bbox.x + wordPerez.bbox.width - wordJuan.bbox.x,
        height: 12,
      });
    });

    it("three lines produce three fragments in reading order", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() =>
          Promise.resolve([
            nerToken("B-PER", "Echeverria,", 0.9, 0),
            nerToken("I-PER", "Marta", 0.9, 1),
            nerToken("I-PER", "Mercedes", 0.9, 2),
          ]),
        ),
      );
      await engine.init(ctx);
      const base = makeNerPageInput("doc-three-lines", 0, ["Echeverria,", "Marta", "Mercedes"]);
      const input = {
        ...base,
        words: base.words.map((w, i) => ({ ...w, bbox: { ...w.bbox, y: 100 + i * 30 } })),
      };
      const output = await engine.processPage(input, ctx);

      expect(output.occurrences[0]?.fragments).toHaveLength(3);
      expect(output.occurrences[0]?.fragments?.map((f) => f.y)).toEqual([100, 130, 160]);
    });

    // Interacción con ADR-066 §6: el texto rotado no se fragmenta aunque sus
    // palabras estén apiladas en y distintos (la geometría normal de un run
    // vertical), y conserva la rotation que ya propagaba antes de este ADR.
    it("a rotated entity carries no fragments and keeps its rotation", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() =>
          Promise.resolve([
            nerToken("B-PER", "Echeverria,", 0.9, 0),
            nerToken("I-PER", "Marta", 0.9, 1),
          ]),
        ),
      );
      await engine.init(ctx);
      const base = makeNerPageInput("doc-rotated-two-lines", 0, ["Echeverria,", "Marta", "firmo"]);
      const input = {
        ...base,
        words: base.words.map((w, i) => ({
          ...w,
          bbox: { ...w.bbox, y: 100 + i * 30, rotation: 90 as const },
        })),
      };
      const output = await engine.processPage(input, ctx);

      expect(output.occurrences[0]?.fragments).toBeUndefined();
      expect(output.occurrences[0]?.bbox.rotation).toBe(90);
    });
  });

  it("normalizedValue is lowercase and strips redundant punctuation", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([nerToken("B-ORG", "ACME,", 0.9, 0)])),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-normalize", 0, ["ACME,", "S.A."]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toHaveLength(1);
    expect(output.occurrences[0]?.value).toBe("ACME,");
    expect(output.occurrences[0]?.normalizedValue).toBe("acme");
  });

  it("strips wordpiece continuation markers ('##') when reconstructing offsets", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([nerToken("B-PER", "Gonz", 0.9, 0), nerToken("I-PER", "##alez", 0.9, 1)]),
      ),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-wordpiece", 0, ["Gonzalez", "trabaja", "aqui"]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toHaveLength(1);
    expect(output.occurrences[0]?.value).toBe("Gonzalez");
    expect(output.occurrences[0]?.entityType).toBe(EntityType.Person);
  });

  it("ignores unsupported labels (e.g. MISC) without crashing", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([nerToken("B-MISC", "Mundial", 0.9, 0), nerToken("B-PER", "Juan", 0.9, 1)]),
      ),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-unsupported-label", 0, ["Mundial", "Juan"]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toHaveLength(1);
    expect(output.occurrences[0]?.value).toBe("Juan");
  });

  it("discards tokens whose decoded word cannot be located in the chunk text", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([
          nerToken("B-PER", "Inexistente", 0.9, 0),
          nerToken("B-ORG", "Acme", 0.9, 1),
        ]),
      ),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-unmappable-token", 0, ["Acme"]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toHaveLength(1);
    expect(output.occurrences[0]?.value).toBe("Acme");
  });

  it("tolerates a malformed classifier response by treating it as empty", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      // @ts-expect-error — se simula deliberadamente una respuesta con forma
      // inesperada (string en vez de array) para ejercitar el guard de
      // runtime isTokenClassificationOutput.
      mockTokenClassificationPipeline(() => Promise.resolve("not-an-array")),
    );
    await engine.init(ctx);
    const input = makeNerPageInput("doc-malformed-response", 0, ["Hola"]);
    const output = await engine.processPage(input, ctx);

    expect(output.occurrences).toEqual([]);
  });

  it("splits a page into multiple batches when batchSize < word count", async () => {
    const config = createMockConfig({
      ner: {
        modelId: "test-model",
        quantization: "q8",
        confidenceThreshold: 0.7,
        batchSize: 2,
        enabled: true,
      },
    });
    const batchedCtx = createEngineContext({ config });

    const classify = vi.fn((text: string) => {
      if (text === "Juan Pérez") {
        return Promise.resolve([
          nerToken("B-PER", "Juan", 0.9, 0),
          nerToken("I-PER", "Pérez", 0.9, 1),
        ]);
      }
      if (text === "trabaja en") {
        return Promise.resolve([]);
      }
      if (text === "Acme") {
        return Promise.resolve([nerToken("B-ORG", "Acme", 0.9, 0)]);
      }
      return Promise.resolve([]);
    });
    asPipelineMock(pipeline).mockResolvedValue(mockTokenClassificationPipeline(classify));

    await engine.init(batchedCtx);
    const input = makeNerPageInput("doc-multi-batch", 0, [
      "Juan",
      "Pérez",
      "trabaja",
      "en",
      "Acme",
    ]);
    const output = await engine.processPage(input, batchedCtx);

    // 5 palabras, batchSize 2 -> 3 lotes ("Juan Pérez" | "trabaja en" | "Acme").
    expect(classify).toHaveBeenCalledTimes(3);
    expect(output.occurrences).toHaveLength(2);
    expect(output.occurrences.map((o) => o.value).sort()).toEqual(["Acme", "Juan Pérez"]);

    // La entidad del tercer lote ("Acme") debe mapear al Word correcto (índice
    // 4 de la página completa), no al offset relativo del lote — verifica que
    // runInferenceInBatches suma chunk.startIndex correctamente.
    const acmeOccurrence = output.occurrences.find((o) => o.value === "Acme");
    expect(acmeOccurrence?.wordSpan).toEqual({ startIndex: 4, endIndexExclusive: 5 });
  });

  it("retries once on NerTimeoutError and then throws NerPageFailedError", async () => {
    vi.useFakeTimers();
    try {
      const classify = vi.fn(() => new Promise<never>(() => {})); // nunca resuelve -> siempre timeout
      asPipelineMock(pipeline).mockResolvedValue(mockTokenClassificationPipeline(classify));

      const config = createMockConfig({
        ner: {
          modelId: "test-model",
          quantization: "q8",
          confidenceThreshold: 0.7,
          batchSize: 256,
          enabled: true,
        },
      });
      const timeoutCtx = createEngineContext({ config });
      await engine.init(timeoutCtx);

      const input = makeNerPageInput("doc-timeout", 0, ["Hola", "mundo"]);
      const resultPromise = engine.processPage(input, timeoutCtx);
      const caught = resultPromise.catch((err: unknown) => err);

      // timeout default 20000ms, maxRetries default 1 -> 2 intentos totales.
      await vi.advanceTimersByTimeAsync(20001);
      await vi.advanceTimersByTimeAsync(20001);

      const err = await caught;
      expect(err).toBeInstanceOf(NerPageFailedError);
      expect(classify).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("processPages continues with remaining pages after one page fails", async () => {
    let callIndex = 0;
    const classify = vi.fn(() => {
      callIndex++;
      if (callIndex === 1) {
        return Promise.reject(new Error("fallo de inferencia"));
      }
      return Promise.resolve([nerToken("B-PER", "Ana", 0.9, 0)]);
    });
    asPipelineMock(pipeline).mockResolvedValue(mockTokenClassificationPipeline(classify));

    await engine.init(ctx);
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    const warnSpy = vi.spyOn(ctx.logger, "warn");
    const inputs = [
      makeNerPageInput("doc-partial-failure", 0, ["Hola"]),
      makeNerPageInput("doc-partial-failure", 1, ["Ana"]),
    ];

    const outputs = await engine.processPages(inputs, ctx);

    // Página 0 falló (descartada); página 1 se procesó con éxito.
    expect(outputs).toHaveLength(1);
    expect(outputs[0]?.pageIndex).toBe(1);
    expect(outputs[0]?.occurrences).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalled();

    const finishedCall = busEmitSpy.mock.calls.find(
      ([, event]) => event === EngineEvents.NER_FINISHED,
    );
    expect((finishedCall?.[2] as NerFinished).occurrenceCount).toBe(1);
  });

  it("processPages rethrows NerModelMissingError instead of continuing", async () => {
    asPipelineMock(pipeline).mockRejectedValue(new Error("modelo no disponible"));

    await engine.init(ctx);
    const inputs = [
      makeNerPageInput("doc-model-missing-batch", 0, ["Hola"]),
      makeNerPageInput("doc-model-missing-batch", 1, ["Chau"]),
    ];

    await expect(engine.processPages(inputs, ctx)).rejects.toThrow(/no se pudo cargar/i);
    // El modelo solo se intenta cargar una vez (para la primera página); la
    // segunda página nunca se procesa porque el error aborta todo el batch.
    expect(pipeline).toHaveBeenCalledTimes(2); // intento inicial + 1 re-descarga
  });

  it("processPages handles an empty inputs array", async () => {
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    await engine.init(ctx);
    const outputs = await engine.processPages([], ctx);

    expect(outputs).toEqual([]);
    expect(pipeline).not.toHaveBeenCalled();

    const startedCall = busEmitSpy.mock.calls.find(
      ([, event]) => event === EngineEvents.NER_STARTED,
    );
    expect(startedCall).toBeDefined();
    const finishedCall = busEmitSpy.mock.calls.find(
      ([, event]) => event === EngineEvents.NER_FINISHED,
    );
    expect((finishedCall?.[2] as NerFinished).occurrenceCount).toBe(0);
  });

  describe("NER_STARTED modelLoading flag (ADR-024 §1)", () => {
    it("NER_STARTED includes modelLoading=true on first run", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      await engine.init(ctx);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.processPages([makeNerPageInput("doc-model-first", 0, ["Hola"])], ctx);

      expect(busEmitSpy).toHaveBeenCalledWith(
        EventChannel.Ner,
        EngineEvents.NER_STARTED,
        expect.objectContaining({ modelLoading: true }),
      );
    });

    it("NER_STARTED omits modelLoading once the model is already loaded", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      await engine.init(ctx);
      await engine.processPages([makeNerPageInput("doc-model-warm", 0, ["Hola"])], ctx);

      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      busEmitSpy.mockClear();
      await engine.processPages([makeNerPageInput("doc-model-warm", 1, ["Chau"])], ctx);

      expect(busEmitSpy).not.toHaveBeenCalledWith(
        EventChannel.Ner,
        EngineEvents.NER_STARTED,
        expect.objectContaining({ modelLoading: true }),
      );
    });
  });

  it("getModelId() before init() falls back to the documented default model", () => {
    const freshEngine = new NerEngine();
    expect(freshEngine.getModelId()).toBe("Xenova/bert-base-multilingual-cased-ner-hrl");
  });

  it("non-q8 quantization is requested as unquantized (library limitation, documented)", async () => {
    const config = createMockConfig({
      ner: {
        modelId: "test-model",
        quantization: "f32",
        confidenceThreshold: 0.7,
        batchSize: 256,
        enabled: true,
      },
    });
    const f32Ctx = createEngineContext({ config });
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([])),
    );

    await engine.init(f32Ctx);
    const input = makeNerPageInput("doc-f32", 0, ["Hola"]);
    await engine.processPage(input, f32Ctx);

    expect(pipeline).toHaveBeenCalledWith(
      "token-classification",
      "test-model",
      expect.objectContaining({ dtype: "fp32" }),
    );
  });

  it("cancellation during a later batch still throws CancelledError", async () => {
    const config = createMockConfig({
      ner: {
        modelId: "test-model",
        quantization: "q8",
        confidenceThreshold: 0.7,
        batchSize: 1,
        enabled: true,
      },
    });
    const abortController = new AbortController();
    const abortedCtx = createEngineContext({ abortSignal: abortController.signal, config });

    let calls = 0;
    const classify = vi.fn(() => {
      calls++;
      if (calls === 2) {
        abortController.abort();
      }
      return Promise.resolve([]);
    });
    asPipelineMock(pipeline).mockResolvedValue(mockTokenClassificationPipeline(classify));

    await engine.init(abortedCtx);
    const input = makeNerPageInput("doc-cancel-later-batch", 0, ["Uno", "Dos", "Tres"]);

    await expect(engine.processPage(input, abortedCtx)).rejects.toThrow(CancelledError);
    // El tercer lote nunca se llega a clasificar: el checkpoint corta el loop
    // apenas se detecta el abort, antes de invocar el tercer batch.
    expect(classify).toHaveBeenCalledTimes(2);
  });

  it("ENTITY_FOUND payload carries the full occurrence with expected shape", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() =>
        Promise.resolve([nerToken("B-LOC", "Rosario", 0.77, 0)]),
      ),
    );
    await engine.init(ctx);
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    const input = makeNerPageInput("doc-payload-shape", 0, ["Rosario"]);
    await engine.processPage(input, ctx);

    const entityFoundCall = busEmitSpy.mock.calls.find(
      ([channel, event]) => channel === EventChannel.Ner && event === EngineEvents.ENTITY_FOUND,
    );
    expect(entityFoundCall).toBeDefined();
    const payload = entityFoundCall?.[2] as EntityFound;
    expect(payload.documentId).toBe("doc-payload-shape");
    expect(payload.occurrence.entityType).toBe(EntityType.Address);
    expect(payload.occurrence.confidence).toBeCloseTo(0.77, 5);
    expect(typeof payload.occurrence.id).toBe("string");
    expect(payload.occurrence.id.length).toBeGreaterThan(0);
  });

  // ─── ADR-046 §4 (caso 17) / §2 (caso 18) ───

  it("no emite NER_MODEL_LOADING una vez que el modelo ya está listo (ADR-135)", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([])),
    );
    const config = createMockConfig({
      ner: {
        modelId: "test-model-warm",
        quantization: "q8",
        confidenceThreshold: 0.7,
        batchSize: 1,
        enabled: true,
      },
    });
    const warmCtx = createEngineContext({ config });

    /*
     * Reproduce un pool de dos workers: el primero reporta que el modelo quedó
     * listo, el segundo arranca después y reporta su propia carga. Antes de
     * ADR-135 ese `model-loading` tardío volvía a prender "Preparando el
     * detector de nombres…" en el cliente, y como su `model-ready` ya estaba
     * deduplicado, nadie lo apagaba: el usuario veía el cartel de carga
     * mientras la app ya escaneaba páginas.
     */
    const pool = {
      dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
        params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-warm" });
        params.onProgress?.(0.4, { phase: "model-loading", modelId: "test-model-warm" });
        return params.run();
      },
      onWorkersReleased: (): (() => void) => () => {},
      releaseIdleWorkers: (): boolean => false,
    };
    const pooledEngine = new NerEngine(pool);
    await pooledEngine.init(warmCtx);
    const busEmitSpy = vi.spyOn(warmCtx.bus, "emit");
    await pooledEngine.processPage(makeNerPageInput("doc-warm", 0, ["Juan", "Pérez"]), warmCtx);

    const loadingCalls = busEmitSpy.mock.calls.filter(
      ([, event]) => event === EngineEvents.NER_MODEL_LOADING,
    );
    expect(loadingCalls).toHaveLength(0);

    await pooledEngine.dispose();
  });

  it("NER_MODEL_READY emitted once per instance across several model-ready reports", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([])),
    );
    const config = createMockConfig({
      ner: {
        modelId: "test-model-dedupe",
        quantization: "q8",
        confidenceThreshold: 0.7,
        batchSize: 1,
        enabled: true,
      },
    });
    const dedupCtx = createEngineContext({ config });

    // Simula el `model-ready` de un segundo worker (spec §13 caso 17): un
    // reporte adicional, en cada batch, que no debería producir un segundo
    // NER_MODEL_READY. Delega en `params.run()` para que el kernel real siga
    // resolviendo el resultado (sin necesidad de fabricar un valor `T`).
    const pool = {
      dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
        params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-dedupe" });
        return params.run();
      },
      onWorkersReleased: (): (() => void) => () => {},
      releaseIdleWorkers: (): boolean => false,
    };
    const pooledEngine = new NerEngine(pool);
    await pooledEngine.init(dedupCtx);
    const busEmitSpy = vi.spyOn(dedupCtx.bus, "emit");
    await pooledEngine.processPage(
      makeNerPageInput("doc-dedupe-ready", 0, ["Juan", "Pérez"]),
      dedupCtx,
    );

    const readyCalls = busEmitSpy.mock.calls.filter(
      ([, event]) => event === EngineEvents.NER_MODEL_READY,
    );
    expect(readyCalls).toHaveLength(1);
    expect((readyCalls[0]?.[2] as NerModelReady).modelId).toBe("test-model-dedupe");
    expect(pooledEngine.isModelReady()).toBe(true);

    await pooledEngine.dispose();
  });

  // ─── ADR-167 §3 (spec §13 casos 28/30/31) — onWorkersReleased ───

  describe("onWorkersReleased (ADR-167 §3)", () => {
    it("subscribes in the constructor and resets modelWarm on a notified release (caso 28)", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      let releaseListener: (() => void) | undefined;
      const pool = {
        dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
          params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-release" });
          return params.run();
        },
        onWorkersReleased: (listener: () => void): (() => void) => {
          releaseListener = listener;
          return () => {
            releaseListener = undefined;
          };
        },
        releaseIdleWorkers: (): boolean => false,
      };
      const pooledEngine = new NerEngine(pool);
      await pooledEngine.init(ctx);
      expect(releaseListener).toBeDefined();

      await pooledEngine.processPage(makeNerPageInput("doc-release", 0, ["Juan"]), ctx);
      expect(pooledEngine.isModelReady()).toBe(true);

      // Simula al pool notificando una baja efectiva (ADR-167 §3): venga del
      // temporizador de inactividad o de una llamada explícita, el único
      // rastro que le llega al motor es esta notificación.
      releaseListener?.();

      expect(pooledEngine.isModelReady()).toBe(false);

      await pooledEngine.dispose();
    });

    // Discriminante (ADR-149 §2): antes de ADR-167 el motor no se suscribía
    // a nada — la única baja que reiniciaba `modelWarm` era la que el propio
    // motor pedía (ADR-166 §1bis, retirado). Una baja que llega por el
    // temporizador de `WorkerPool` (que nunca pasaba por el motor) dejaba la
    // recarga siguiente muda: el kernel sí reportaba `model-loading`/
    // `model-ready`, pero `handleKernelProgress` los deduplicaba contra un
    // `modelWarm` que seguía en `true`. Medido: ~2 s de recarga sin
    // `NER_MODEL_READY` (ADR-167 Contexto §4).
    it("a reload after the pool notifies a release re-emits NER_MODEL_LOADING and NER_MODEL_READY (caso 30)", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      const config = createMockConfig({
        ner: {
          modelId: "test-model-reload",
          quantization: "q8",
          confidenceThreshold: 0.7,
          batchSize: 1,
          enabled: true,
        },
      });
      const reloadCtx = createEngineContext({ config });

      let releaseListener: (() => void) | undefined;
      // Reporta el par LOADING/READY en cada dispatch, como haría el kernel
      // de un worker recién reconstruido tras la baja (ADR-046 §4).
      const pool = {
        dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
          params.onProgress?.(0.5, { phase: "model-loading", modelId: "test-model-reload" });
          params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-reload" });
          return params.run();
        },
        onWorkersReleased: (listener: () => void): (() => void) => {
          releaseListener = listener;
          return () => {
            releaseListener = undefined;
          };
        },
        releaseIdleWorkers: (): boolean => false,
      };
      const pooledEngine = new NerEngine(pool);
      await pooledEngine.init(reloadCtx);
      const busEmitSpy = vi.spyOn(reloadCtx.bus, "emit");

      await pooledEngine.processPage(makeNerPageInput("doc-reload-1", 0, ["Juan"]), reloadCtx);
      expect(pooledEngine.isModelReady()).toBe(true);

      // El temporizador de `nerIdleDisposeMs` vence: el pool notifica.
      releaseListener?.();
      expect(pooledEngine.isModelReady()).toBe(false);

      await pooledEngine.processPage(makeNerPageInput("doc-reload-2", 0, ["Pérez"]), reloadCtx);
      expect(pooledEngine.isModelReady()).toBe(true);

      const loadingCalls = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.NER_MODEL_LOADING,
      );
      const readyCalls = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.NER_MODEL_READY,
      );
      expect(loadingCalls).toHaveLength(2);
      expect(readyCalls).toHaveLength(2);

      await pooledEngine.dispose();
    });

    // Caso 33 (enmienda de ADR-167): un pool que despacha in-process (`WorkerPool`
    // sin `workerFactory`) corre `run()` en este hilo, así que el kernel y el
    // modelo viven acá y la baja tiene que soltarlos de verdad. El doble es
    // equivalente: `dispatch` ejecuta `run()` y la baja se notifica a mano.
    it("an in-process pool release unloads the model and the next page reloads it", async () => {
      asPipelineMock(pipeline).mockImplementation((_task, _model, options) => {
        options?.progress_callback?.({ status: "progress", progress: 50, loaded: 50, total: 100 });
        return Promise.resolve(mockTokenClassificationPipeline(() => Promise.resolve([])));
      });
      const config = createMockConfig({
        ner: {
          modelId: "test-model-inprocess-release",
          quantization: "q8",
          confidenceThreshold: 0.7,
          batchSize: 1,
          enabled: true,
        },
      });
      const inProcessCtx = createEngineContext({ config });

      let releaseListener: (() => void) | undefined;
      const pool = {
        dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => params.run(),
        onWorkersReleased: (listener: () => void): (() => void) => {
          releaseListener = listener;
          return () => {
            releaseListener = undefined;
          };
        },
        releaseIdleWorkers: (): boolean => false,
      };
      const pooledEngine = new NerEngine(pool);
      await pooledEngine.init(inProcessCtx);
      const busEmitSpy = vi.spyOn(inProcessCtx.bus, "emit");

      await pooledEngine.processPage(makeNerPageInput("doc-inproc-1", 0, ["Juan"]), inProcessCtx);
      expect(pooledEngine.isModelReady()).toBe(true);
      expect(asPipelineMock(pipeline)).toHaveBeenCalledTimes(1);

      releaseListener?.();
      expect(pooledEngine.isModelReady()).toBe(false);

      await pooledEngine.processPage(makeNerPageInput("doc-inproc-2", 0, ["Pérez"]), inProcessCtx);
      expect(pooledEngine.isModelReady()).toBe(true);
      expect(asPipelineMock(pipeline)).toHaveBeenCalledTimes(2);

      const countOf = (event: EngineEvents): number =>
        busEmitSpy.mock.calls.filter(([, name]) => name === event).length;
      expect(countOf(EngineEvents.NER_MODEL_LOADING)).toBe(2);
      expect(countOf(EngineEvents.NER_MODEL_READY)).toBe(2);

      await pooledEngine.dispose();
    });

    it("without a release notification between two loads, the model is reused: no reload, no LOADING/READY pair (caso 31)", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      const config = createMockConfig({
        ner: {
          modelId: "test-model-no-release",
          quantization: "q8",
          confidenceThreshold: 0.7,
          batchSize: 1,
          enabled: true,
        },
      });
      const noReleaseCtx = createEngineContext({ config });

      // Mismo pool que arriba (reporta LOADING/READY en cada dispatch, como
      // haría un worker real), pero acá nunca se invoca el listener: el
      // caso de quien procesa una tanda dentro de `nerIdleDisposeMs`
      // (ADR-167 §5.3).
      const pool = {
        dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
          params.onProgress?.(0.5, { phase: "model-loading", modelId: "test-model-no-release" });
          params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-no-release" });
          return params.run();
        },
        onWorkersReleased: (): (() => void) => () => {},
        releaseIdleWorkers: (): boolean => false,
      };
      const pooledEngine = new NerEngine(pool);
      await pooledEngine.init(noReleaseCtx);
      const busEmitSpy = vi.spyOn(noReleaseCtx.bus, "emit");

      await pooledEngine.processPage(
        makeNerPageInput("doc-no-release-1", 0, ["Juan"]),
        noReleaseCtx,
      );
      await pooledEngine.processPage(
        makeNerPageInput("doc-no-release-2", 0, ["Pérez"]),
        noReleaseCtx,
      );

      const loadingCalls = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.NER_MODEL_LOADING,
      );
      const readyCalls = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.NER_MODEL_READY,
      );
      expect(loadingCalls).toHaveLength(1);
      expect(readyCalls).toHaveLength(1);

      await pooledEngine.dispose();
    });

    it("dispose() unsubscribes: a release notified afterward no longer touches modelWarm", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      let releaseListener: (() => void) | undefined;
      const pool = {
        dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => params.run(),
        onWorkersReleased: (listener: () => void): (() => void) => {
          releaseListener = listener;
          return () => {
            releaseListener = undefined;
          };
        },
        releaseIdleWorkers: (): boolean => false,
      };
      const pooledEngine = new NerEngine(pool);
      await pooledEngine.init(ctx);
      expect(releaseListener).toBeDefined();

      await pooledEngine.dispose();

      expect(releaseListener).toBeUndefined();
    });

    // O-8: `dispose()` desuscribe (test de arriba); sin re-suscribir en
    // `init()`, un segundo ciclo init→processPage→release dejaba
    // `modelWarm` sin resetear para siempre — la baja del pool quedaba
    // muda a partir del primer dispose(), no solo hasta el próximo.
    it("re-subscribes on a second init() after dispose(), so a later release still resets modelWarm", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() => Promise.resolve([])),
      );
      let releaseListener: (() => void) | undefined;
      const pool = {
        dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
          params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-resubscribe" });
          return params.run();
        },
        onWorkersReleased: (listener: () => void): (() => void) => {
          releaseListener = listener;
          return () => {
            releaseListener = undefined;
          };
        },
        releaseIdleWorkers: (): boolean => false,
      };
      const pooledEngine = new NerEngine(pool);

      await pooledEngine.init(ctx);
      await pooledEngine.processPage(makeNerPageInput("doc-resub-1", 0, ["Juan"]), ctx);
      expect(pooledEngine.isModelReady()).toBe(true);

      await pooledEngine.dispose();
      expect(releaseListener).toBeUndefined();

      await pooledEngine.init(ctx);
      await pooledEngine.processPage(makeNerPageInput("doc-resub-2", 0, ["Pérez"]), ctx);
      expect(pooledEngine.isModelReady()).toBe(true);
      expect(releaseListener).toBeDefined();

      releaseListener?.();

      expect(pooledEngine.isModelReady()).toBe(false);

      await pooledEngine.dispose();
    });
  });

  it("deserialized NER_TIMEOUT is retried; deserialized NER_MODEL_MISSING aborts", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([])),
    );

    // NER_TIMEOUT: el primer dispatch devuelve un error deserializado (no
    // `instanceof NerTimeoutError`, tal como cruzaría un worker remoto vía
    // `EngineError.deserialize`, Contracts.md §4). El motor debe reintentar
    // igual que si el timeout fuera local.
    let timeoutAttempts = 0;
    const timeoutPool = {
      dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
        timeoutAttempts++;
        if (timeoutAttempts === 1) {
          const deserialized = EngineError.deserialize(
            new NerTimeoutError("doc-deserialized-timeout", 0, 20000).serialize(),
          );
          expect(deserialized).not.toBeInstanceOf(NerTimeoutError);
          return Promise.reject(deserialized);
        }
        return params.run();
      },
      onWorkersReleased: (): (() => void) => () => {},
      releaseIdleWorkers: (): boolean => false,
    };
    const timeoutEngine = new NerEngine(timeoutPool);
    await timeoutEngine.init(ctx);
    const output = await timeoutEngine.processPage(
      makeNerPageInput("doc-deserialized-timeout", 0, ["Hola"]),
      ctx,
    );
    expect(output.occurrences).toEqual([]);
    expect(timeoutAttempts).toBe(2); // 1 timeout deserializado + 1 reintento exitoso
    await timeoutEngine.dispose();

    // NER_MODEL_MISSING: deserializado también, pero aborta sin reintentar
    // ni envolver en NerPageFailedError (ensureModelLoaded corría fuera del
    // loop de retry; el equivalente en el kernel es que este error nunca es
    // recuperable por el motor).
    const missingPool = {
      dispatch: <T>(): Promise<T> => {
        const deserialized = EngineError.deserialize(
          new NerModelMissingError("test-model", "no disponible").serialize(),
        );
        expect(deserialized).not.toBeInstanceOf(NerModelMissingError);
        return Promise.reject(deserialized);
      },
      onWorkersReleased: (): (() => void) => () => {},
      releaseIdleWorkers: (): boolean => false,
    };
    const missingEngine = new NerEngine(missingPool);
    await missingEngine.init(ctx);
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    busEmitSpy.mockClear();
    await expect(
      missingEngine.processPage(makeNerPageInput("doc-deserialized-missing", 0, ["Hola"]), ctx),
    ).rejects.toBeInstanceOf(NerModelMissingError);
    expect(
      busEmitSpy.mock.calls.some(([, event]) => event === EngineEvents.NER_PAGE_FINISHED),
    ).toBe(false);
    await missingEngine.dispose();
  });

  // ─── ADR-055 §5 — tests de sobre, obligatorios (NER_Engine.md §14) ───
  //
  // A diferencia de `createTrackingNerPool`/los pools ad-hoc de arriba (que
  // delegan en `params.run()`, o sea el camino in-process), `createResolvedNerPool`
  // IGNORA `run()` y resuelve directo con el valor dado — es el único fake de
  // este paquete que cruza de verdad el sobre `COMPLETED.result` (ADR-055
  // Contexto §2). Sin él, ningún test ejercita `decodeKernelSpans`.

  describe("Sobre del dispatch (ADR-055)", () => {
    const span: NerKernelSpan = {
      entityType: EntityType.Person,
      value: "Juan",
      normalizedValue: "juan",
      confidence: 0.9,
      startIndex: 0,
      endIndexExclusive: 4,
    };

    it("decodes the remote envelope { spans } from NerWorker", async () => {
      const pool = createResolvedNerPool({ spans: [span] });
      const pooledEngine = new NerEngine(pool);
      await pooledEngine.init(ctx);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const input = makeNerPageInput("doc-envelope-decode", 0, ["Juan"]);

      const output = await pooledEngine.processPage(input, ctx);

      expect(output.occurrences).toHaveLength(1);
      const entityFoundCalls = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.ENTITY_FOUND,
      );
      expect(entityFoundCalls).toHaveLength(1);
      const pageFinishedCall = busEmitSpy.mock.calls.find(
        ([, event]) => event === EngineEvents.NER_PAGE_FINISHED,
      );
      expect(pageFinishedCall).toBeDefined();
      expect((pageFinishedCall?.[2] as NerPageFinished).occurrenceCount).toBeGreaterThan(0);

      await pooledEngine.dispose();
    });

    it("decodes the in-process bare array identically", async () => {
      const envelopePool = createResolvedNerPool({ spans: [span] });
      const envelopeEngine = new NerEngine(envelopePool);
      await envelopeEngine.init(ctx);
      const envelopeOutput = await envelopeEngine.processPage(
        makeNerPageInput("doc-envelope-parity", 0, ["Juan"]),
        ctx,
      );
      await envelopeEngine.dispose();

      const bareArrayCtx = createEngineContext();
      const bareArrayPool = createResolvedNerPool([span]);
      const bareArrayEngine = new NerEngine(bareArrayPool);
      await bareArrayEngine.init(bareArrayCtx);
      const bareArrayOutput = await bareArrayEngine.processPage(
        makeNerPageInput("doc-envelope-parity", 0, ["Juan"]),
        bareArrayCtx,
      );
      await bareArrayEngine.dispose();

      // `id` es no determinista (crypto.randomUUID() por ocurrencia);
      // `durationMs` depende de Date.now(). El resto tiene que ser idéntico
      // — la paridad remoto/in-process que exige ADR-055 §2.
      const stripNonDeterministic = (occ: (typeof envelopeOutput.occurrences)[number]) => {
        const { id: _id, ...rest } = occ;
        return rest;
      };
      expect(bareArrayOutput.occurrences).toHaveLength(1);
      expect(bareArrayOutput.occurrences.map(stripNonDeterministic)).toEqual(
        envelopeOutput.occurrences.map(stripNonDeterministic),
      );
    });

    // Test de regresión: una revisión encontró que `processPages` había
    // quedado abortando el batch entero ante CUALQUIER `InvalidInputError`,
    // no solo los de `decodeKernelSpans` — incluyendo el `InvalidInputError`
    // genérico que los guards tempranos de `processPage` (`input ==
    // null`/`pageIndex < 0`, spec §9) ya lanzaban antes de ADR-055. Antes de
    // esa regresión, ese caso caía en el warn+continue de `processPages`
    // (fallo tolerable de esa página nada más); nada lo cubría vía
    // `processPages` (solo existían tests de esos guards contra
    // `processPage` directo), así que la regresión no rompió ningún test
    // rojo. Este test cierra ese hueco.
    it(
      "processPages treats a per-page InvalidInputError (invalid pageIndex) as a " +
        "tolerable page failure, unlike a genuine envelope decode failure",
      async () => {
        asPipelineMock(pipeline).mockResolvedValue(
          mockTokenClassificationPipeline(() =>
            Promise.resolve([nerToken("B-PER", "Ana", 0.9, 0)]),
          ),
        );
        await engine.init(ctx);
        const busEmitSpy = vi.spyOn(ctx.bus, "emit");
        const inputs = [
          // pageIndex < 0: mismo guard temprano que "input == null"
          // (ner.engine.ts, ANTES del loop de retry) — un InvalidInputError
          // genérico, no un sobre roto (NerDispatchEnvelopeError). No tiene
          // que abortar processPages entero.
          makeNerPageInput("doc-invalid-page-tolerable", -1, ["Hola"]),
          makeNerPageInput("doc-invalid-page-tolerable", 0, ["Ana"]),
        ];

        const outputs = await engine.processPages(inputs, ctx);

        // La página -1 se descarta (fallo tolerable de ESA página); la
        // página 0, válida, se sigue procesando — a diferencia de una falla
        // de decodificación real ("throws on an unrecognized dispatch
        // result", edge.test.ts), que sí debe abortar todo el batch.
        expect(outputs).toHaveLength(1);
        expect(outputs[0]?.pageIndex).toBe(0);

        const finishedCall = busEmitSpy.mock.calls.find(
          ([, event]) => event === EngineEvents.NER_FINISHED,
        );
        expect(finishedCall).toBeDefined();
        expect((finishedCall?.[2] as NerFinished).occurrenceCount).toBe(1);
      },
    );
  });

  // ─── Caso 34 (ADR-212): la dirección incluye la altura que la sigue ───

  describe("extensión de Address hasta la altura (caso 34, ADR-212)", () => {
    const addressSpan = (
      pageText: string,
      spanText: string,
      overrides?: Partial<NerKernelSpan>,
    ): NerKernelSpan => {
      const startIndex = pageText.indexOf(spanText);
      return {
        entityType: EntityType.Address,
        value: spanText,
        normalizedValue: spanText.toLowerCase(),
        confidence: 0.83,
        startIndex,
        endIndexExclusive: startIndex + spanText.length,
        ...overrides,
      };
    };

    it("address span extends over a following street number", async () => {
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() =>
          Promise.resolve([nerToken("B-LOC", "Maipú", 0.9, 3)]),
        ),
      );
      await engine.init(ctx);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      // Sin ninguna palabra de dirección en la oración: el número se suma
      // igual, sin mirar el contexto.
      const input = makeNerPageInput("doc-address-number", 0, [
        "Reunión",
        "en",
        "la",
        "Maipú",
        "1434",
        "hoy",
      ]);
      const output = await engine.processPage(input, ctx);

      expect(output.occurrences).toHaveLength(1);
      const [occurrence] = output.occurrences;
      expect(occurrence?.entityType).toBe(EntityType.Address);
      expect(occurrence?.value).toBe("Maipú 1434");
      expect(occurrence?.normalizedValue).toBe("maipu 1434");
      expect(occurrence?.confidence).toBeCloseTo(0.9, 5);
      expect(occurrence?.wordSpan).toEqual({ startIndex: 3, endIndexExclusive: 5 });
      const entityFound = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.ENTITY_FOUND,
      );
      expect(entityFound).toHaveLength(1);

      // Con «domicilio» en la oración sale igual: una sola ocurrencia.
      const withCue = await engine.processPage(
        makeNerPageInput("doc-address-number-cue", 0, [
          "Con",
          "domicilio",
          "en",
          "Maipú",
          "1434",
          "hoy",
        ]),
        ctx,
      );
      expect(withCue.occurrences.map((o) => o.value)).toEqual(["Maipú 1434"]);
      expect(withCue.occurrences[0]?.wordSpan).toEqual({ startIndex: 3, endIndexExclusive: 5 });

      // La misma regla, sin modelo: solo cambian el fin, el valor y la clave.
      const text = "Reunión en la Maipú 1434 hoy";
      const span = addressSpan(text, "Maipú");
      const extended = extendAddressSpan(span, text);
      expect(extended).toEqual({
        ...span,
        value: "Maipú 1434",
        normalizedValue: "maipu 1434",
        endIndexExclusive: span.endIndexExclusive + " 1434".length,
      });
      expect(extendedAddressText(text, "Maipú")).toBe("Maipú 1434");
    });

    it("address extension is idempotent and leaves other entity types untouched", async () => {
      // Idempotencia: el span ya termina en dígitos, no se busca otro número.
      const text = "sita en Av. Corrientes 1234 5678";
      const alreadyNumbered = addressSpan(text, "Av. Corrientes 1234");
      expect(extendAddressSpan(alreadyNumbered, text)).toBe(alreadyNumbered);
      expect(extendedAddressText(text, "Av. Corrientes 1234")).toBe("Av. Corrientes 1234");

      // Aplicarla dos veces da lo mismo que una.
      const bare = addressSpan("en Maipú 1434", "Maipú");
      const once = extendAddressSpan(bare, "en Maipú 1434");
      expect(extendAddressSpan(once, "en Maipú 1434")).toBe(once);

      // Los demás tipos no se tocan, aunque los siga un número.
      const personText = "Juan 1434";
      for (const entityType of [EntityType.Person, EntityType.Organization, EntityType.Date]) {
        const span = addressSpan(personText, "Juan", { entityType });
        expect(extendAddressSpan(span, personText)).toBe(span);
      }

      // Y de punta a punta: una Person y una Organization seguidas de un número.
      asPipelineMock(pipeline).mockResolvedValue(
        mockTokenClassificationPipeline(() =>
          Promise.resolve([nerToken("B-PER", "Juan", 0.9, 0), nerToken("B-ORG", "Acme", 0.9, 2)]),
        ),
      );
      await engine.init(ctx);
      const input = makeNerPageInput("doc-address-other-types", 0, ["Juan", "1434", "Acme", "55"]);
      const output = await engine.processPage(input, ctx);
      expect(output.occurrences.map((o) => o.value)).toEqual(["Juan", "Acme"]);
    });

    it("leaves a span untouched when its offsets do not fit the page text", () => {
      const text = "Maipú 1434";
      const outOfRange = addressSpan(text, "Maipú", { endIndexExclusive: text.length + 5 });
      expect(extendAddressSpan(outOfRange, text)).toBe(outOfRange);
      const empty = addressSpan(text, "Maipú", { endIndexExclusive: 0, startIndex: 0 });
      expect(extendAddressSpan(empty, text)).toBe(empty);
    });

    it("does not extend a span that ends the page text", () => {
      const text = "domicilio en Maipú";
      const span = addressSpan(text, "Maipú");
      expect(extendAddressSpan(span, text)).toBe(span);
    });
  });

  // ─── ADR-231 (spec §13 caso 35) — baja explícita con el pool ocioso ───

  it("releaseIdleWorkers with an idle pool releases its workers and the next page reloads the model (ADR-231)", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([])),
    );
    const config = createMockConfig({
      ner: {
        modelId: "test-model-explicit-release",
        quantization: "q8",
        confidenceThreshold: 0.7,
        batchSize: 1,
        enabled: true,
      },
    });
    const releaseCtx = createEngineContext({ config });

    const listeners = new Set<() => void>();
    let releaseCalls = 0;
    // Reporta el par LOADING/READY en cada dispatch, como un worker recién
    // reconstruido tras la baja; una baja efectiva notifica a los suscriptos.
    const pool = {
      dispatch: <T>(params: NerPoolDispatchParams<T>): Promise<T> => {
        params.onProgress?.(0.5, {
          phase: "model-loading",
          modelId: "test-model-explicit-release",
        });
        params.onProgress?.(1, { phase: "model-ready", modelId: "test-model-explicit-release" });
        return params.run();
      },
      onWorkersReleased: (listener: () => void): (() => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      releaseIdleWorkers: (): boolean => {
        releaseCalls += 1;
        for (const listener of listeners) listener();
        return true;
      },
    };
    const pooledEngine = new NerEngine(pool);
    await pooledEngine.init(releaseCtx);
    await pooledEngine.processPage(makeNerPageInput("doc-explicit-1", 0, ["Juan"]), releaseCtx);
    expect(pooledEngine.isModelReady()).toBe(true);

    const busEmitSpy = vi.spyOn(releaseCtx.bus, "emit");
    expect(pooledEngine.releaseIdleWorkers()).toBeUndefined();

    expect(releaseCalls).toBe(1);
    expect(pooledEngine.isModelReady()).toBe(false);

    await pooledEngine.processPage(makeNerPageInput("doc-explicit-2", 0, ["Pérez"]), releaseCtx);

    const events = busEmitSpy.mock.calls.map(([, event]) => event);
    expect(events).toContain(EngineEvents.NER_MODEL_LOADING);
    expect(events).toContain(EngineEvents.NER_MODEL_READY);
    expect(pooledEngine.isModelReady()).toBe(true);

    await pooledEngine.dispose();
  });
  it("a page with a hidden layer input emits one NER_PAGE_FINISHED", async () => {
    asPipelineMock(pipeline).mockResolvedValue(
      mockTokenClassificationPipeline(() => Promise.resolve([nerToken("B-PER", "Juan", 0.9, 0)])),
    );
    await engine.init(ctx);
    const busEmitSpy = vi.spyOn(ctx.bus, "emit");
    const pageInput = makeNerPageInput("doc-two-inputs", 0, ["Juan", "Pérez"]);
    const layerInput = makeNerPageInput("doc-two-inputs", 0, ["Juan", "Perez"], {
      fromHiddenLayer: true,
    });

    const outputs = await engine.processPages([pageInput, layerInput], ctx);

    expect(outputs).toHaveLength(2);
    expect(outputs[0]?.occurrences.map((o) => o.fromHiddenLayer)).toEqual([undefined]);
    expect(outputs[1]?.occurrences.map((o) => o.fromHiddenLayer)).toEqual([true]);
    const calls = busEmitSpy.mock.calls;
    const pageFinished = calls.filter(([, event]) => event === EngineEvents.NER_PAGE_FINISHED);
    expect(pageFinished).toHaveLength(1);
    expect((pageFinished[0]?.[2] as NerPageFinished).pageIndex).toBe(0);
    expect(calls.filter(([, event]) => event === EngineEvents.NER_FINISHED)).toHaveLength(1);
    // La capa no cuenta como una página más.
    const started = calls.find(([, event]) => event === EngineEvents.NER_STARTED);
    expect((started?.[2] as { pageCount: number }).pageCount).toBe(1);
    // Una capa sin texto no emite nada de página y no rompe.
    busEmitSpy.mockClear();
    const empty = makeNerPageInput("doc-two-inputs", 0, [], { fromHiddenLayer: true });
    await engine.processPage(empty, ctx);
    expect(busEmitSpy.mock.calls.map(([, event]) => event)).not.toContain(
      EngineEvents.NER_PAGE_FINISHED,
    );
  });

  describe("repaso con lo confirmado y limpieza de spans (ADR-276)", () => {
    const confirmedText = "Declara Hugo Molina ante el juez";

    it("a confirmed full name is found everywhere, also surname first", async () => {
      const cover = "MOLINA, HUGO s/ amparo. Actor Molina Hugo";
      const split = "Se presenta Hugo Molina hoy";
      const marked = new NerEngine(
        createMarkingPool({ [confirmedText]: [{ phrase: "Hugo Molina", confidence: 0.9 }] }),
      );
      await marked.init(ctx);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const splitInput = pageOf(2, split);
      // «Hugo» cierra un renglón y «Molina» abre el siguiente.
      const words = splitInput.words.map((word, i) =>
        i >= 3 ? { ...word, bbox: { ...word.bbox, x: 10 + i, y: 130 } } : word,
      );

      const outputs = await marked.processPages(
        [pageOf(0, cover), pageOf(1, confirmedText), { ...splitInput, words }],
        ctx,
      );

      expect(outputs[0]?.occurrences.map((o) => o.value)).toEqual(["MOLINA, HUGO", "Molina Hugo"]);
      for (const occurrence of [
        ...(outputs[0]?.occurrences ?? []),
        ...(outputs[2]?.occurrences ?? []),
      ]) {
        expect(occurrence.entityType).toBe(EntityType.Person);
        expect(occurrence.normalizedValue).toBe("hugo molina");
        expect(occurrence.confidence).toBe(0.9);
      }
      expect(outputs[0]?.occurrences[0]?.wordSpan).toEqual({ startIndex: 0, endIndexExclusive: 2 });
      expect(outputs[0]?.occurrences[0]?.context?.after).toContain("s/ amparo");
      expect(outputs[2]?.occurrences[0]?.fragments).toHaveLength(2);
      const calls = busEmitSpy.mock.calls;
      expect(calls.filter(([, event]) => event === EngineEvents.ENTITY_FOUND)).toHaveLength(4);
      expect(calls.filter(([, event]) => event === EngineEvents.NER_PAGE_FINISHED)).toHaveLength(3);
      const finished = calls[calls.length - 1];
      expect(finished?.[1]).toBe(EngineEvents.NER_FINISHED);
      expect((finished?.[2] as NerFinished).occurrenceCount).toBe(4);

      // Cada confirmado se busca como está escrito: sin el tratamiento, con las
      // partículas en minúscula y con el punto de la inicial.
      const sources = [
        { text: "Firma Dr. Ana Sosa hoy", phrase: "Dr. Ana Sosa" },
        { text: "Firma Juan del Valle hoy", phrase: "Juan del Valle" },
        { text: "Firma Hugo R. Paz hoy", phrase: "Hugo R. Paz" },
      ];
      const variants = new NerEngine(
        createMarkingPool(
          Object.fromEntries(sources.map(({ text, phrase }) => [text, [{ phrase }]])),
        ),
      );
      await variants.init(ctx);
      const searched = "Ana Sosa, VALLE JUAN del y Paz, Hugo R. ante Hugo R. Paz";

      const found = await variants.processPages(
        [...sources.map(({ text }, i) => pageOf(i, text)), pageOf(3, searched)],
        ctx,
      );

      expect(found[3]?.occurrences.map((o) => [o.value, o.normalizedValue])).toEqual([
        ["Ana Sosa", "dr. ana sosa"],
        ["VALLE JUAN del", "juan del valle"],
        ["Paz, Hugo R.", "hugo r. paz"],
        ["Hugo R. Paz", "hugo r. paz"],
      ]);
    });

    it("a partial, lowercase or interrupted name is not found by the final pass", async () => {
      const others = [
        "Molina declara solo",
        "Hugo R. Molina",
        "Molina. Hugo",
        "hugo molina",
        "Hugo de Molina",
        "Hugo, , Molina",
        "Hugo Molinari",
      ];
      const marked = new NerEngine(
        createMarkingPool({ [confirmedText]: [{ phrase: "Hugo Molina" }] }),
      );
      await marked.init(ctx);

      const outputs = await marked.processPages(
        [pageOf(0, confirmedText), ...others.map((text, i) => pageOf(i + 1, text))],
        ctx,
      );

      expect(outputs.slice(1).flatMap((o) => o.occurrences)).toEqual([]);

      // Tampoco se busca lo que no llega a confirmado: confianza baja o un solo nombre largo.
      const weakText = "Declara Ana Sosa y Li Paz";
      const weak = new NerEngine(
        createMarkingPool({
          [weakText]: [{ phrase: "Ana Sosa", confidence: 0.5 }, { phrase: "Li Paz" }],
        }),
      );
      await weak.init(ctx);
      const weakOutputs = await weak.processPages(
        [pageOf(0, weakText), pageOf(1, "Sosa Ana y Paz Li")],
        ctx,
      );
      expect(weakOutputs[1]?.occurrences).toEqual([]);

      // Una sola coma en todo el nombre; y sin el tratamiento tiene que seguir
      // habiendo dos palabras.
      const longText = "Declara Molina Hugo Raúl y Dr. Ferreyra";
      const long = new NerEngine(
        createMarkingPool({
          [longText]: [{ phrase: "Molina Hugo Raúl" }, { phrase: "Dr. Ferreyra" }],
        }),
      );
      await long.init(ctx);
      const longOutputs = await long.processPages(
        [pageOf(0, longText), pageOf(1, "Molina, Hugo, Raúl y Ferreyra Dr")],
        ctx,
      );
      expect(longOutputs[1]?.occurrences).toEqual([]);
    });

    it("the final pass does not repeat what the model already covered", async () => {
      const titled = "El Sr. Hugo Molina firma";
      const twice = "Hugo Molina, Hugo Molina";
      const partial = "Luego Hugo Molina declara";
      const marked = new NerEngine(
        createMarkingPool({
          [confirmedText]: [{ phrase: "Hugo Molina" }],
          [titled]: [{ phrase: "Sr. Hugo Molina" }],
          [twice]: [{ phrase: "Hugo Molina" }],
          [partial]: [{ phrase: "Molina" }],
        }),
      );
      await marked.init(ctx);

      const outputs = await marked.processPages(
        [pageOf(0, confirmedText), pageOf(1, titled), pageOf(2, twice), pageOf(3, partial)],
        ctx,
      );

      expect(outputs[0]?.occurrences).toHaveLength(1);
      expect(outputs[1]?.occurrences.map((o) => o.value)).toEqual(["Sr. Hugo Molina"]);
      // La segunda aparición se suma; el giro «Molina, Hugo» que las cruza, no.
      expect(outputs[2]?.occurrences.map((o) => o.wordSpan?.startIndex)).toEqual([0, 2]);
      // Cubierto solo en parte: sale el nombre entero.
      expect(outputs[3]?.occurrences.map((o) => o.value)).toEqual(["Molina", "Hugo Molina"]);
    });

    it("a span that crosses a sentence end is split", async () => {
      const text = "Vive en Córdoba. Dirección Avda. Mitre 10 Dr. Paz Sur S.A. Rosario";
      const marked = new NerEngine(
        createMarkingPool({
          [text]: [
            { phrase: "Córdoba. Dirección", entityType: EntityType.Address, confidence: 0.8 },
            { phrase: "Avda. Mitre", entityType: EntityType.Address },
            { phrase: "Dr. Paz" },
            { phrase: "Sur S.A. Rosario", entityType: EntityType.Organization },
          ],
        }),
      );
      await marked.init(ctx);

      const output = await marked.processPage(pageOf(0, text), ctx);

      expect(output.occurrences.map((o) => o.value)).toEqual([
        "Córdoba",
        "Avda. Mitre 10",
        "Dr. Paz",
        "Sur S.A. Rosario",
      ]);
      expect(output.occurrences[0]?.entityType).toBe(EntityType.Address);
      expect(output.occurrences[0]?.confidence).toBe(0.8);
      expect(output.occurrences[0]?.normalizedValue).toBe("cordoba");

      const both = "Juicio de Hugo Molina. Rosario";
      const splitting = new NerEngine(
        createMarkingPool({ [both]: [{ phrase: "Molina. Rosario" }] }),
      );
      await splitting.init(ctx);
      const parts = await splitting.processPage(pageOf(0, both), ctx);
      expect(parts.occurrences.map((o) => [o.value, o.wordSpan?.startIndex])).toEqual([
        ["Molina", 3],
        ["Rosario", 4],
      ]);
    });

    it("a lone surname is doubted only with a cue", async () => {
      /** Cada texto de `lines` va en su propio renglón. */
      const inLines = (pageIndex: number, lines: ReadonlyArray<string>) => {
        const page = pageOf(pageIndex, lines.join(" "));
        const lineOfWord = lines.flatMap((line, i) => line.split(" ").map(() => i));
        const words = page.words.map((word, i) => ({
          ...word,
          bbox: { ...word.bbox, y: 100 + (lineOfWord[i] ?? 0) * 30 },
        }));
        return { ...page, words };
      };
      const source = "Declararon Hugo Molina y también BUSTOS, ELENA y Rosa Ledesma";
      const suggested = async (lines: ReadonlyArray<string>): Promise<ReadonlyArray<string>> => {
        const marked = new NerEngine(
          createMarkingPool({
            [source]: [
              { phrase: "Hugo Molina" },
              { phrase: "BUSTOS, ELENA" },
              { phrase: "Rosa Ledesma" },
            ],
          }),
        );
        await marked.init(ctx);
        const outputs = await marked.processPages([pageOf(0, source), inLines(1, lines)], ctx);
        const occurrences = outputs[1]?.occurrences ?? [];
        for (const occurrence of occurrences) {
          expect(occurrence.entityType).toBe(EntityType.Person);
          expect(occurrence.confidence).toBe(0.5);
          expect(occurrence.normalizedValue).toBe(occurrence.value.toLowerCase());
        }
        return occurrences.map((o) => o.value);
      };

      for (const [lines, expected] of [
        [["El Sr. Molina no contestó"], ["Molina"]],
        [["La testigo Molina declaró"], ["Molina"]],
        [["Actora: Bustos."], ["Bustos"]],
        [["Es todo cuanto declara", "MOLINA", "Ante mí"], ["MOLINA"]],
        [
          ["Firman", "LEDESMA BUSTOS", "Ante mí"],
          ["LEDESMA", "BUSTOS"],
        ],
        [["Consta la Dra. Ledesma", "Matrícula vigente"], ["Ledesma"]],
        [["Finca Molina"], []],
        [["Vive en Barrio Molina hoy"], []],
        [["El Sr. Molina Campos no vino"], []],
        [["Declaró Elena Molina hoy"], []],
        [["El sr. molina no contestó"], []],
        [["Declaró el testigo. Molina queda lejos"], []],
      ] as const) {
        expect(await suggested(lines), lines.join(" / ")).toEqual(expected);
      }
    });

    it("a lone title or label is not an entity", async () => {
      const lone = ["Sr", "Dra.", "D.N.I.", "D", ".", "Doña", "Teléfono:", "Sr. Dr.", "Cdor."];
      for (const phrase of lone) {
        const text = `Consta ${phrase} aquí`;
        const marked = new NerEngine(createMarkingPool({ [text]: [{ phrase }] }));
        await marked.init(ctx);
        const output = await marked.processPage(pageOf(0, text), ctx);
        expect(output.occurrences, phrase).toEqual([]);
      }

      // Las iniciales de una persona no son un rótulo; las abreviaturas no cortan (caso 42).
      for (const phrase of ["Sr. Paz", "J. P.", "M. A. G.", "Cdor. Juan Paz", "Hosp. Italiano"]) {
        const text = `Consta ${phrase} aquí`;
        const marked = new NerEngine(createMarkingPool({ [text]: [{ phrase }] }));
        await marked.init(ctx);
        const output = await marked.processPage(pageOf(0, text), ctx);
        expect(
          output.occurrences.map((o) => o.value),
          phrase,
        ).toEqual([phrase]);
      }
    });
  });
});
