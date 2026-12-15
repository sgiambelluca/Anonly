/**
 * Mocks y builders compartidos por los tests de @anonly/ocr-engine.
 *
 * `vi.mock("tesseract.js", ...)` NO vive acá: por el hoisting de Vitest, cada
 * archivo de test debe declarar su propio `vi.mock` en su propio módulo
 * (mismo motivo documentado en pdf-engine/src/__tests__/fixtures/test-helpers.ts).
 * Este archivo solo unifica los helpers de construcción de mocks
 * (Code_Standards.md §10; ADR-021 §5; precedente: mockGetDocumentResult en
 * pdf-engine).
 */
import type { EncodedPageImage, EngineConfig, EngineContext } from "@anonly/shared";
import { createEngineContext as sharedCreateEngineContext, createMockConfig as sharedCreateMockConfig } from "@anonly/test-utils";
import type { createWorker } from "tesseract.js";
import { vi } from "vitest";


import type { OcrImageProducer, OcrPageInput, OcrPageRequest } from "../../ocr.types.js";


/*
 * ADR-129: los dobles genéricos viven en `@anonly/test-utils`. Se re-exportan
 * acá para que cada suite siga importando de un solo lugar.
 */
export {
  createMockBus,
  createMockCache,
  createMockLogger,
} from "@anonly/test-utils";

type TesseractWorker = Awaited<ReturnType<typeof createWorker>>;

/**
 * Cast de frontera contra tesseract.js — ÚNICO lugar del paquete donde se
 * permite `as unknown as` (Code_Standards.md §10; ADR-019 nota 2026-07-09;
 * precedente `asLoadingTask`/`mockGetDocumentResult` en pdf-engine):
 * createWorker() resuelve a un Worker con decenas de miembros (recognize,
 * terminate, setParameters, load, reinitialize, detect, FS, writeText,
 * readText, removeFile, ...) que un mock estructural no puede satisfacer
 * honestamente sin implementarlos todos. `ocr.engine.ts` solo invoca
 * `recognize` y `terminate`; el mock solo provee esos dos. Los tests
 * construyen el worker mockeado vía mockTesseractWorker y nunca castean por
 * su cuenta.
 */
function asTesseractWorker(partial: Record<string, unknown>): TesseractWorker {
  return partial as unknown as TesseractWorker;
}

export type MockRecognizeWord = {
  readonly text: string;
  readonly confidence: number;
  readonly bbox: {
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
  };
};

/**
 * Arma la forma `data` que tesseract.js devuelve para
 * `recognize(image, {}, { blocks: true })`: jerarquía Block > Paragraph >
 * Line > Word (ver naptha/tesseract.js docs/api.md). `ocr.engine.ts` la
 * recorre con guards de runtime (no con un cast), así que este builder no
 * necesita ningún cast tampoco.
 */
export function mockRecognizeData(
  words: ReadonlyArray<MockRecognizeWord>,
  pageConfidence?: number,
): Record<string, unknown> {
  const confidence =
    pageConfidence ??
    (words.length > 0 ? words.reduce((sum, w) => sum + w.confidence, 0) / words.length : 0);

  return {
    confidence,
    blocks: [
      {
        paragraphs: [
          {
            lines: [
              {
                words: words.map((w) => ({ text: w.text, confidence: w.confidence, bbox: w.bbox })),
              },
            ],
          },
        ],
      },
    ],
  };
}

/** `recognize()` no devuelve ninguna palabra (página en blanco o solo imagen). */
export function mockEmptyRecognizeData(): Record<string, unknown> {
  return { confidence: 0, blocks: [] };
}

/** ¿El valor que recibió `recognize` tiene dimensiones legibles? */
function esRaster(value: unknown): value is { readonly width: number; readonly height: number } {
  if (typeof value !== "object" || value === null) return false;
  const { width, height } = value as { width?: unknown; height?: unknown };
  return typeof width === "number" && typeof height === "number";
}

export function mockTesseractWorker(
  // `unknown` (no Record<string, unknown>) a propósito: algunos tests de
  // resiliencia (ver unit.test.ts "Malformed tesseract.js response
  // resilience") necesitan simular respuestas de forma inesperada
  // (string, blocks/paragraphs/words con tipos incorrectos) para ejercitar
  // los guards de runtime de ocr.engine.ts. La forma real de recognizeData
  // no está fijada por ningún contrato propio (viene de una librería
  // externa), así que angostarla acá no aporta seguridad de tipos real.
  recognizeData: unknown,
  overrides?: {
    readonly recognize?: ReturnType<typeof vi.fn>;
    readonly terminate?: ReturnType<typeof vi.fn>;
    /** ADR-090 §3: OSD. Sin override, reporta página derecha. */
    readonly detect?: ReturnType<typeof vi.fn>;
    /** ADR-090 §2: `user_defined_dpi`. */
    readonly setParameters?: ReturnType<typeof vi.fn>;
  },
): TesseractWorker {
  /*
   * ADR-121: el doble devuelve los datos configurados para el PRIMER raster que
   * ve —la pasada derecha— y VACÍO para cualquier raster de otro tamaño.
   *
   * Las pasadas de franja reciben un recorte girado, o sea un raster distinto.
   * Un doble que devolviera lo mismo para todos estaría modelando que el sello
   * rotado dice exactamente lo mismo que el cuerpo, que no es un documento que
   * exista; y peor, haría que cada test de conteo de palabras midiera cinco
   * veces la misma página. Devolver vacío modela el caso MEDIDO: sobre un
   * documento sin texto rotado las cuatro pasadas de franja aportan 0 palabras.
   *
   * Un test que quiera ejercitar el hallazgo rotado pasa su propio `recognize`.
   */
  let primerRaster: string | null = null;
  const recognize =
    overrides?.recognize ??
    vi.fn((image: unknown) => {
      const size = esRaster(image) ? image.width + "x" + image.height : "?";
      primerRaster ??= size;
      const data = size === primerRaster ? recognizeData : mockEmptyRecognizeData();
      return Promise.resolve({ jobId: "mock-job", data });
    });
  const terminate = overrides?.terminate ?? vi.fn(() => Promise.resolve());
  const detect = overrides?.detect ?? vi.fn(() => Promise.resolve(mockDetectData(0)));
  const setParameters = overrides?.setParameters ?? vi.fn(() => Promise.resolve());
  return asTesseractWorker({ recognize, terminate, detect, setParameters });
}

/**
 * Forma que devuelve `worker.detect()` (ADR-090 §3). `orientation_degrees` es
 * la rotación HORARIA que hay que aplicarle al raster para enderezarlo;
 * `orientation_confidence` en la escala propia de Tesseract, que no es 0-100
 * — medido, una A4 con texto denso da ~17.
 */
export function mockDetectData(
  orientationDegrees: number | null,
  orientationConfidence = 17,
): { readonly jobId: string; readonly data: Record<string, unknown> } {
  return {
    jobId: "mock-detect-job",
    data: {
      tesseract_script_id: 1,
      script: "Latin",
      script_confidence: 20,
      orientation_degrees: orientationDegrees,
      orientation_confidence: orientationConfidence,
    },
  };
}

/**
 * `ImageData` es una interfaz estructural pura (4 campos readonly, sin
 * métodos: data/width/height/colorSpace — ver lib.dom.d.ts). No hace falta
 * ningún cast ni el `ImageData` global real (inexistente en el entorno
 * `node` de Vitest, ver vitest.config.ts `test.environment`): un literal que
 * matchea la forma alcanza.
 */
export function createImageData(width: number, height: number): ImageData {
  return {
    data: new Uint8ClampedArray(Math.max(width, 0) * Math.max(height, 0) * 4),
    width,
    height,
    colorSpace: "srgb",
  };
}

/**
 * ADR-158 §2: `EncodedPageImage` de prueba — `bytes` es un buffer no vacío
 * de relleno. La decodificación real (`createImageBitmap`) está stubbeada
 * acá abajo (`installCreateImageBitmapStub`) y `decodeEncodedImage`
 * (worker/kernel.ts) arma el canvas con `widthPx`/`heightPx` del propio
 * `EncodedPageImage` — nunca lee dimensiones del bitmap decodificado —, así
 * que el CONTENIDO de `bytes` nunca importa en tests, solo estos dos campos.
 * Tiene que ser no vacío: `byteLength === 0` es el guard de
 * `OCR_Engine.md` §9/§13 caso 4 (`image.bytes` detached), y un default vacío
 * dispararía ese guard en todos los tests que no lo ejercitan a propósito.
 */
export function createEncodedPageImage(
  widthPx: number,
  heightPx: number,
  overrides?: Partial<EncodedPageImage>,
): EncodedPageImage {
  return {
    bytes: new ArrayBuffer(4),
    format: "png",
    widthPx,
    heightPx,
    ...overrides,
  };
}

export function createValidOcrPageInput(
  documentId: string,
  pageIndex = 0,
  overrides?: Partial<OcrPageInput>,
): OcrPageInput {
  return {
    documentId,
    pageIndex,
    image: createEncodedPageImage(100, 40),
    dpi: 300,
    languages: ["spa", "eng"],
    ...overrides,
  };
}

/** ADR-143 §1: descriptor liviano para `processSession`, espejo de `createValidOcrPageInput`. */
export function createValidOcrPageRequest(
  documentId: string,
  pageIndex = 0,
  overrides?: Partial<OcrPageRequest>,
): OcrPageRequest {
  return {
    documentId,
    pageIndex,
    dpi: 300,
    languages: ["spa", "eng"],
    // Chico y arbitrario: por debajo de cualquier maxLiveImageBytes salvo que
    // un test lo pise a propósito (§4, presupuesto excedido).
    estimatedBytes: 1024,
    ...overrides,
  };
}

/** `OcrImageProducer` trivial: siempre resuelve con el mismo `EncodedPageImage` (ADR-143 §1, ADR-158 §2). */
export function createImageProducer(
  image: EncodedPageImage = createEncodedPageImage(100, 40),
): OcrImageProducer {
  return () => Promise.resolve(image);
}

/**
 * Stub mínimo de `OffscreenCanvas` para el entorno `node` de Vitest (sin
 * DOM, ver vitest.config.ts `test.environment`). `ocr.engine.ts` construye
 * un `OffscreenCanvas` real para convertir `ImageData` al `ImageLike` que
 * tesseract.js realmente acepta (su `ImageLike` no incluye `ImageData`
 * directamente — ver node_modules/tesseract.js/src/index.d.ts). En un
 * navegador real `OffscreenCanvas` es global nativo; en tests, este stub se
 * instala una sola vez (no pisa un `OffscreenCanvas` real si existiera). No
 * rasteriza de verdad — `putImageData` es un no-op — porque los tests
 * mockean tesseract.js por completo y nunca inspeccionan el contenido de
 * los píxeles.
 */
let stubCanvasContextAvailable = true;
let stubDrawImageThrowsOnce = false;
let stubPutImageDataThrowsOnce = false;
let stubDecodedPixel: readonly [number, number, number, number] = [0, 0, 0, 255];
let stubDecodedPixelSequence: ReadonlyArray<readonly [number, number, number, number]> | undefined;
let stubDecodedDataReadThrowsOnce = false;
/**
 * ADR-165: a diferencia de `stubDecodedPixelSequence` (un color uniforme por
 * franja), los tests de la caja explicada necesitan un patrón NO uniforme
 * dentro de una misma franja — un solo píxel de tinta en una posición
 * precisa. Cada entrada pinta UNA decodificación completa (mismo criterio de
 * "una por llamada, en orden" que la secuencia de color uniforme).
 */
let stubDecodedPixelPainterSequence:
  | ReadonlyArray<(x: number, y: number) => readonly [number, number, number, number]>
  | undefined;
/** ADR-165: contenido real que llegó a `putImageData` (no-op en el resto del
 * stub) — permite afirmar que la franja reconocida recibe píxeles sin tocar. */
let putImageDataCalls: ImageData[] = [];

/** Permite a los tests de ADR-162 elegir el contenido de la franja decodificada. */
export function setStubDecodedPixel(
  pixel: readonly [number, number, number, number],
): void {
  stubDecodedPixel = pixel;
  stubDecodedPixelSequence = undefined;
  stubDecodedDataReadThrowsOnce = false;
  stubDecodedPixelPainterSequence = undefined;
  putImageDataCalls = [];
}

export function setStubDecodedPixelSequence(
  pixels: ReadonlyArray<readonly [number, number, number, number]>,
): void {
  stubDecodedPixelSequence = pixels;
}

export function setStubDecodedDataReadThrowsOnce(): void {
  stubDecodedDataReadThrowsOnce = true;
}

/** ADR-165: una función de pintado por decodificación, consumida en orden. */
export function setStubDecodedPixelPainterSequence(
  painters: ReadonlyArray<(x: number, y: number) => readonly [number, number, number, number]>,
): void {
  stubDecodedPixelPainterSequence = painters;
}

/** ADR-165: lo que efectivamente se dibujó vía `putImageData`, en orden de llamada. */
export function getPutImageDataCalls(): ReadonlyArray<ImageData> {
  return putImageDataCalls;
}


class StubOffscreenCanvas {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  /*
   * ADR-119 §2: `drawImage` existe porque `scaleForOsd` reduce el raster antes
   * de detectar la orientación. Como `putImageData`, no rasteriza: los tests
   * mockean tesseract.js entero y lo único observable —y lo único que hace
   * falta observar— son las DIMENSIONES del canvas que recibe `detect`.
   *
   * ADR-158 §2/§3: `getImageData` existe porque `decodeEncodedImage`
   * (worker/kernel.ts) lo llama para materializar el `ImageData` decodificado
   * — devuelve un `createImageData(w, h)` de la forma pedida, mismo criterio
   * que el resto del stub: sin píxeles reales, solo dimensiones correctas.
   */
  getContext(): {
    putImageData: (imageData: ImageData, dx: number, dy: number) => void;
    drawImage: () => void;
    getImageData: (x: number, y: number, w: number, h: number) => ImageData;
  } | null {
    if (!stubCanvasContextAvailable) return null;
    return {
      putImageData: (imageData: ImageData): void => {
        if (stubPutImageDataThrowsOnce) {
          stubPutImageDataThrowsOnce = false;
          throw new Error("stub putImageData failed");
        }
        putImageDataCalls.push(imageData);
      },
      drawImage: () => {
        if (stubDrawImageThrowsOnce) {
          stubDrawImageThrowsOnce = false;
          throw new Error("stub drawImage failed");
        }
      },
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const image = createImageData(w, h);
        if (stubDecodedPixelPainterSequence !== undefined) {
          const [painter, ...rest] = stubDecodedPixelPainterSequence;
          if (painter !== undefined) {
            stubDecodedPixelPainterSequence = rest;
            for (let y = 0; y < h; y++) {
              for (let x = 0; x < w; x++) {
                const [r, g, b, a] = painter(x, y);
                const index = (y * w + x) * 4;
                image.data[index] = r;
                image.data[index + 1] = g;
                image.data[index + 2] = b;
                image.data[index + 3] = a;
              }
            }
            return image;
          }
        }
        const nextPixel = stubDecodedPixelSequence?.[0] ?? stubDecodedPixel;
        if (stubDecodedPixelSequence !== undefined) {
          stubDecodedPixelSequence = stubDecodedPixelSequence.slice(1);
        }
        for (let index = 0; index < image.data.length; index += 4) {
          image.data[index] = nextPixel[0];
          image.data[index + 1] = nextPixel[1];
          image.data[index + 2] = nextPixel[2];
          image.data[index + 3] = nextPixel[3];
        }
        if (stubDecodedDataReadThrowsOnce) {
          stubDecodedDataReadThrowsOnce = false;
          let throwOnDataRead = true;
          return new Proxy(image, {
            get(target, property) {
              if (property === "data") {
                if (throwOnDataRead) {
                  throwOnDataRead = false;
                  throw new Error("uncertain");
                }
                return target.data;
              }
              if (property === "width") return target.width;
              if (property === "height") return target.height;
              if (property === "colorSpace") return target.colorSpace;
              return undefined;
            },
          });
        }
        return image;
      },
    };
  }
}

/**
 * Simula un entorno sin soporte de contexto 2D (edge case defensivo de
 * `toTesseractImage`, ocr.engine.ts). Referencia el stub por closure — no
 * pasa por `globalThis.OffscreenCanvas` (evita castear contra su tipo
 * ambient real de lib.dom.d.ts, que el stub no implementa por completo).
 * Los tests deben restaurar con `setStubCanvasContextAvailable(true)` en un
 * `finally`.
 */
export function setStubCanvasContextAvailable(available: boolean): void {
  stubCanvasContextAvailable = available;
}

export function setStubDrawImageThrowsOnce(): void {
  stubDrawImageThrowsOnce = true;
}

export function setStubPutImageDataThrowsOnce(): void {
  stubPutImageDataThrowsOnce = true;
}

function installOffscreenCanvasStub(): void {
  if (typeof globalThis.OffscreenCanvas !== "undefined") return;

  Object.defineProperty(globalThis, "OffscreenCanvas", {
    value: StubOffscreenCanvas,
    writable: true,
    configurable: true,
  });
}

installOffscreenCanvasStub();

/**
 * Stub de `createImageBitmap` para el entorno `node` de Vitest (sin DOM):
 * `createImageBitmap` no existe en Node de forma nativa (a diferencia de
 * `Blob`, global desde Node 18). `decodeEncodedImage` (worker/kernel.ts) lo
 * llama para decodificar `EncodedPageImage.bytes`, pero nunca lee
 * `bitmap.width`/`bitmap.height` — arma el canvas con `widthPx`/`heightPx`
 * del propio `EncodedPageImage` — así que el bitmap devuelto acá solo
 * necesita `close()`. No instala si ya existe (entorno con soporte real).
 */
function installCreateImageBitmapStub(): void {
  if (typeof globalThis.createImageBitmap !== "undefined") return;

  Object.defineProperty(globalThis, "createImageBitmap", {
    value: (): Promise<{ close: () => void }> => Promise.resolve({ close: () => undefined }),
    writable: true,
    configurable: true,
  });
}

installCreateImageBitmapStub();

// ─── Instrumentación para ADR-160 (el kernel no decodifica la página) ───────

export interface OffscreenCanvasConstruction {
  readonly width: number;
  readonly height: number;
}

/**
 * Intercepta cada `new OffscreenCanvas(...)` durante la vida del test
 * (ADR-160 §6.2: el test estructural "cero superficies de página completa").
 * Envuelve la clase YA instalada (`StubOffscreenCanvas` arriba, o la nativa
 * si el entorno la trae) en vez de reemplazarla por una propia: el
 * comportamiento de `getContext`/`drawImage`/`getImageData` sigue siendo el
 * mismo, solo se agrega el registro de tamaños. Llamar a `restore()` en un
 * `finally` — deja `globalThis.OffscreenCanvas` como estaba.
 */
export function trackOffscreenCanvasConstructions(): {
  readonly constructions: ReadonlyArray<OffscreenCanvasConstruction>;
  readonly canvases: ReadonlyArray<OffscreenCanvas>;
  readonly restore: () => void;
} {
  const original = globalThis.OffscreenCanvas;
  const constructions: OffscreenCanvasConstruction[] = [];
  const canvases: OffscreenCanvas[] = [];
  class TrackingOffscreenCanvas extends original {
    constructor(width: number, height: number) {
      super(width, height);
      constructions.push({ width, height });
      canvases.push(this);
    }
  }
  Object.defineProperty(globalThis, "OffscreenCanvas", {
    value: TrackingOffscreenCanvas,
    writable: true,
    configurable: true,
  });
  return {
    constructions,
    canvases,
    restore: (): void => {
      Object.defineProperty(globalThis, "OffscreenCanvas", {
        value: original,
        writable: true,
        configurable: true,
      });
    },
  };
}

/**
 * Intercepta cada `createImageBitmap(...)` (ADR-160 §2/§3: verificar que el
 * OSD y las franjas de margen piden un recorte/resize, no la página entera)
 * delegando en la implementación ya instalada. Mismo criterio de `restore()`
 * que `trackOffscreenCanvasConstructions`.
 */
export function trackCreateImageBitmapCalls(): {
  readonly calls: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly restore: () => void;
} {
  const original = globalThis.createImageBitmap;
  const calls: unknown[][] = [];
  Object.defineProperty(globalThis, "createImageBitmap", {
    value: (...args: Parameters<typeof original>): ReturnType<typeof original> => {
      calls.push(args);
      return original(...args);
    },
    writable: true,
    configurable: true,
  });
  return {
    calls,
    restore: (): void => {
      Object.defineProperty(globalThis, "createImageBitmap", {
        value: original,
        writable: true,
        configurable: true,
      });
    },
  };
}

// ─── Puerto interno OcrJobPool (ADR-045 §2) — fake estructural para tests ───

export interface OcrPoolDispatchParams<T> {
  readonly run: () => Promise<T>;
  readonly signal: AbortSignal;
  readonly priority?: number;
  readonly payload?: unknown;
  readonly maxRetriesOverride?: number;
}

export interface OcrDispatchCall {
  readonly payload: unknown;
  readonly maxRetriesOverride: number | undefined;
}

export interface TrackingOcrPool {
  readonly dispatch: <T>(params: OcrPoolDispatchParams<T>) => Promise<T>;
  readonly calls: OcrDispatchCall[];
  readonly releaseIdleWorkers: () => boolean;
  readonly releaseIdleWorkersCallCount: () => number;
}

/**
 * Pool estructural mínima (ADR-045 §2, espejo del `RenderJobPool` de
 * render-engine) que registra cada dispatch y delega en `params.run()` — usada
 * por los tests que necesitan inspeccionar los parámetros de despacho
 * (`maxRetriesOverride`, `payload`) sin depender de un `WorkerPool` real.
 * `OcrJobPool` no se exporta desde `ocr.engine.ts` (detalle de wiring
 * interno, mismo criterio que `RenderJobPool` en render-engine); esta
 * interfaz estructuralmente compatible alcanza sin importarlo — TypeScript
 * acepta pasar esta pool a `new OcrEngine(pool)` por duck typing.
 */
export function createTrackingOcrPool(): TrackingOcrPool {
  const calls: OcrDispatchCall[] = [];
  let releaseIdleWorkersCalls = 0;
  return {
    calls,
    dispatch: <T>(params: OcrPoolDispatchParams<T>): Promise<T> => {
      calls.push({ payload: params.payload, maxRetriesOverride: params.maxRetriesOverride });
      return params.run();
    },
    // ADR-157 §1bis: cuenta las llamadas en vez de simular la guarda de
    // ociosidad real de `WorkerPool` — esa guarda ya la prueba
    // `worker-pool.test.ts`/`unit.test.ts` de `packages/anonymization-core/src`
    // (`releaseIdleWorkers es no-op si el pool NO está ocioso`); acá solo
    // hace falta confirmar que `OcrEngine.releaseIdleWorkers()` delega.
    releaseIdleWorkers: (): boolean => {
      releaseIdleWorkersCalls += 1;
      return true;
    },
    releaseIdleWorkersCallCount: (): number => releaseIdleWorkersCalls,
  };
}

/**
 * Pool estructural que **ignora `params.run()`** y resuelve directo con
 * `resolvedValue` (ADR-055 §5 / Code_Standards.md §7 "Test obligatorio por
 * motor"): a diferencia de `createTrackingOcrPool` (arriba) y de todos los
 * fakes ad-hoc preexistentes de este paquete — que delegan en `run()`, o sea
 * el camino in-process, y por lo tanto **nunca cruzan el sobre**
 * `COMPLETED.result` — este es el único fake que reproduce lo que un
 * `OcrJobPool` real resolvería tras un `postMessage`. Es la pieza que faltaba
 * para poder ejercitar `decodeKernelOcrResult` de verdad (mismo precedente:
 * `createResolvedNerPool` en ner-engine).
 */
export function createResolvedOcrPool(resolvedValue: unknown): {
  readonly dispatch: (params: OcrPoolDispatchParams<unknown>) => Promise<unknown>;
  readonly releaseIdleWorkers: () => boolean;
} {
  return {
    dispatch: (): Promise<unknown> => Promise.resolve(resolvedValue),
    releaseIdleWorkers: (): boolean => false,
  };
}

/*
 * ADR-129: el `workerPool` —idéntico en los seis motores— sale del doble
 * compartido; acá quedan **solo** los campos que este motor necesita distintos,
 * con los mismos valores que tenía su copia propia.
 */
export function createMockConfig(overrides?: Partial<EngineConfig>): EngineConfig {
  return sharedCreateMockConfig({
    ocr: { languages: ["spa", "eng"], dpi: 300, maxLiveImageBytes: 128 * 1024 * 1024, readHiddenLayer: false },
    ...overrides,
  });
}

/*
 * El `EngineContext` compartido arma su config internamente, así que hay que
 * pasarle la de este motor: si no, `ctx.config` sale con los defaults genéricos
 * y no con los que sus tests necesitan (ADR-129).
 */
export function createEngineContext(overrides?: Partial<EngineContext>): EngineContext {
  return sharedCreateEngineContext({ config: createMockConfig(), ...overrides });
}
