/**
 * `OcrKernel` — el kernel sin estado por documento que ADR-045 §1/§3 asigna
 * al OcrWorker (espejo de `render-engine/src/worker/kernel.ts`, ADR-043).
 * Contiene TODO lo que toca `tesseract.js`: setup first-party (ADR-018),
 * reconocimiento con timeout/abort racing, extracción defensiva de
 * palabras/confidence, decodificación parcial de `EncodedPageImage` con
 * `createImageBitmap` (franjas de margen recortadas; el camino común con
 * orientación 0 no decodifica página completa, ADR-160).
 *
 * Este archivo lo importan DOS consumidores (mismo código, dos fronteras):
 * - `ocr.engine.ts` (host, in-process fallback): lo invoca directo desde el
 *   `run()` que pasa a `OcrJobPool.dispatch` cuando no hay `workerFactory`
 *   real configurada (ADR-035, fallback bit-idéntico).
 * - `worker/entry.ts` (worker real): lo invoca detrás de la mensajería
 *   `postMessage` cuando SÍ hay un Worker de SO real.
 *
 * La clase `OcrEngine` (loop por página, retry/timeout, depósito en
 * `ctx.cache`, emisión de eventos) NUNCA importa `tesseract.js` fuera de este
 * archivo — es la única frontera del paquete que lo hace.
 *
 * Estado: instancia de tesseract + set de idiomas cargado, a nivel de
 * módulo. Para el worker real, es "lo que ese worker tiene cargado"; para el
 * fallback in-process, es "el único kernel virtual" (coherente con que en
 * ese modo no hay paralelismo real de todos modos).
 *
 * Idiomas (ADR-045 §3): `ensureWorkerLoaded` recibe el set de idiomas que
 * `OcrEngine` decidió (la config efectiva, con fallback a default — nunca
 * `payload.languages` crudo, que es una restricción de la página, no la
 * fuente de lo que hay que cargar). Si ese set difiere del cargado, recrea la
 * instancia — cubre `reanalyze` con `ocr.languages` (ADR-038 §5.3) sin
 * mensaje de control nuevo.
 */
import {
  CancelledError,
  InvalidInputError,
  type BoundingBox,
  type EncodedPageImage,
  type OcrPagePayload,
  type Word,
} from "@anonly/shared";
import { createWorker, PSM } from "tesseract.js";

import { OcrModelMissingError, OcrPageFailedError, OcrTimeoutError } from "../ocr.errors.js";

import { busiestWindow } from "./busiest-window.js";
import {
  eraseBoxes,
  faintRows,
  fromJoined,
  joinCrops,
  levelsOf,
  sidewaysCrops,
  turnGray,
  writeGray,
  type Crop,
  type GrayImage,
} from "./leftover-ink.js";
import {
  resolveTesseractPath,
  TESSERACT_CORE_PATH,
  TESSERACT_LANG_PATH,
  TESSERACT_WORKER_PATH,
} from "./tesseract-paths.js";

type TesseractWorker = Awaited<ReturnType<typeof createWorker>>;

/*
 * ADR-018: assets de Tesseract servidos first-party, nunca desde CDNs de
 * terceros (jsDelivr/GitHub) en runtime. langPath = datos de idioma
 * entrenados (spa.traineddata/eng.traineddata, ~30MB); corePath/workerPath =
 * wasm + script del worker interno de tesseract.js.
 *
 * `langPath`/`corePath` SON directorios a propósito (tesseract.js resuelve
 * dentro de ellos: `<lang>.traineddata` y la variante de core SIMD/no-SIMD
 * respectivamente). `workerPath`, en cambio, tiene que ser la ruta al
 * ARCHIVO real: tesseract.js hace `importScripts(workerPath)` tal cual, sin
 * agregarle nombre de archivo — apuntar a un directorio falla en silencio
 * (errata corregida en ADR-018 §2 / OCR_Engine.md v1.2.1 §15.22, PR 17.6
 * parte a).
 */
// Las rutas y su resolución viven en `tesseract-paths.ts`, compartidas con OSD.

/*
 * ADR-018 §2 (precisión 2026-07-30) / OCR_Engine.md v1.2.2, §15.22 parte b:
 * las tres rutas de arriba son root-relative ("/wasm/…"), y ese formato solo
 * resuelve bien cuando tesseract.js las absolutiza contra `window.location`
 * por su cuenta — cosa que SOLO hace si detecta el entorno `'browser'`
 * (`typeof document === 'object'`). Este kernel corre, en producción, DENTRO
 * de un Worker real (OcrWorker, ADR-045 §3, wireado sin condición desde
 * PR14): ahí `WorkerGlobalScope` existe, tesseract.js detecta el entorno
 * `'webworker'` y NO absolutiza nada. Encima, con `workerBlobURL: true`
 * (default de tesseract.js) el worker interno que crea para `workerPath`
 * corre con `self.location` = una URL `blob:<origen>/<uuid>` — y un path
 * root-relative NO resuelve contra una base `blob:`
 * (`new URL("/foo", "blob:http://origen/uuid")` lanza `Invalid URL`,
 * verificado en browser real). Por eso el fix de más arriba (archivo, no
 * directorio) alcanza para el fallback in-process (`window`/`document`
 * existen ahí, tesseract.js sí absolutiza) pero NO para el camino real de
 * producción.
 *
 * Fix: absolutizar acá, nosotros, las tres rutas contra `self.location.origin`
 * ANTES de pasarlas a `createWorker` — sigue siendo first-party (mismo
 * origen, ADR-018; lo único que cambia es la FORMA de la URL, no el
 * destino). El **único** caso en que esta función es no-op es el entorno Node
 * de los tests (`environment: "node"` de vitest, sin `self` global salvo que
 * un test lo stubee explícitamente para `worker/entry.ts` — ver
 * `__tests__/worker-entry.test.ts`), donde el path root-relative se devuelve
 * tal cual y sigue siendo válido. En el browser absolutiza **siempre**,
 * también en el fallback in-process fuera de un Worker (`ocr.engine.ts` sin
 * pool real): ahí `self === window`, que sí tiene `location`.
 *
 * Palanca de reserva, NO usada acá (documentada para no reintentarla a
 * ciegas si aparece un problema nuevo): `createWorker(..., { workerBlobURL:
 * false })` elimina el wrapper `blob:` por completo (tesseract.js hace
 * `new Worker(workerPath)` directo, `spawnWorker.js` líneas 17-19) — pero
 * cambiar ESE mecanismo es una superficie más grande que absolutizar la URL,
 * y no está confirmado que haga falta. Si tras este fix apareciera todavía
 * una resolución interna root-relative de tesseract (candidato:
 * `worker-script/browser/getCore.js`, que hace su propio
 * `global.importScripts(corePathImportFile)` una vez que `workerPath` ya
 * cargó, con el `self.location` heredado del worker que `importScripts`
 * dejó — no verificado, la ejecución hoy no llega tan lejos), ahí sí
 * correspondería agregar `workerBlobURL: false` con su propio comentario
 * justificativo.
 */
// La orientación se detecta en `orientation-kernel.ts`, una instancia por Core.

/*
 * ADR-112 §1: modo de segmentación de página, fijo.
 *
 * Con el default (`AUTO`) el análisis de layout de Tesseract **fusiona en una
 * sola caja de línea** dos renglones impresos muy juntos, y devuelve basura
 * para la mitad izquierda de la fusión. Sobre el sello del encabezado de un
 * fallo escaneado —`IPP …` justo encima de `APELLIDO, NOMBRE S/ RECURSO DE`—
 * eso hace que el apellido del imputado se lea `casino,`, `cuerno,`, `sro,`
 * según la página, y un valor mal leído no lo detecta nadie: el dato queda a
 * la vista sin dejar rastro. Es también la explicación de las cajas con 60 %
 * de diferencia de alto que ADR-110 §5 reportó sin explicar — son cajas de
 * dos renglones.
 *
 * `SPARSE_TEXT` no asume estructura de párrafo y encuentra cada renglón por
 * su cuenta. Medido sobre 19 páginas contra la transcripción a mano del
 * sello: 57/114 ítems → 109/114, y el apellido pasa de detectarse en 9 de 19
 * páginas a 19 de 19. Sobre 7 documentos nativos rasterizados (35 páginas,
 * 11.403 palabras) el recall queda igual (96,29 % → 96,26 %) y la precisión
 * **sube** (96,02 % → 96,50 %): el modo disperso inventa menos, no más.
 *
 * No es un campo de `OcrConfig` a propósito: no es una preferencia del
 * usuario, es el modo correcto para la familia de documento del producto.
 */
const PAGE_SEG_MODE = PSM.SPARSE_TEXT;

/** Instancia de tesseract cargada, y el set de idiomas con el que se cargó. */
let worker: TesseractWorker | null = null;
let loadedLanguages: ReadonlySet<string> = new Set();
/** ADR-090 §2: último `user_defined_dpi` aplicado a la instancia vigente. */
let appliedDpi: number | null = null;
/** Cómo separa Tesseract la tinta del papel: un corte para toda la imagen, o uno por zona. */
type Thresholding = "0" | "1";
const ONE_CUT: Thresholding = "0";
const BY_ZONES: Thresholding = "1";
/** ADR-264 §3: último `thresholding_method` aplicado. Una instancia nueva nace con uno solo. */
/** `null` es que no se sabe: un cambio de modo quedó a medias. */
let appliedThresholding: Thresholding | null = ONE_CUT;
/** ADR-112 §1: si la instancia vigente ya tiene aplicado `PAGE_SEG_MODE`. */
let pageSegModeApplied = false;

function languagesMatch(loaded: ReadonlySet<string>, requested: ReadonlyArray<string>): boolean {
  if (loaded.size !== requested.length) return false;
  return requested.every((lang) => loaded.has(lang));
}

/**
 * Garantiza que el worker de tesseract esté cargado con exactamente
 * `languages`. Si ya está cargado con ese mismo set, no-op. Si está cargado
 * con un set distinto, destruye la instancia vigente (best-effort) y crea
 * una nueva (ADR-045 §3).
 */
async function ensureWorkerLoaded(languages: ReadonlyArray<string>): Promise<void> {
  if (worker !== null && languagesMatch(loadedLanguages, languages)) return;

  if (worker !== null) {
    const previous = worker;
    worker = null;
    try {
      await previous.terminate();
    } catch {
      // best-effort: seguir cargando la instancia nueva igual.
    }
  }

  let nextWorker: TesseractWorker;
  try {
    /*
     * ADR-119 §1: este worker es SOLO de reconocimiento. Ya no carga `osd` ni
     * pide `legacyCore`.
     *
     * ADR-090 §1 los ponía acá razonando que `worker.detect()` está guardado
     * por `if (lstmOnlyCore) throw` en tesseract.js y que por lo tanto hacía
     * falta el core completo. La premisa es cierta y la conclusión no
     * alcanzaba: con el core legacy la llamada deja de tirar, pero devuelve
     * `orientation_degrees: 0, orientation_confidence: 0` **siempre** —
     * medido sobre dos documentos y cuatro orientaciones cada uno—, y el piso
     * de confianza lo descarta. Para que conteste hace falta que el OEM sea
     * legacy, y eso es incompatible con reconocer: ver `createOrientationKernel`
     * en `orientation-kernel.ts`, donde vive ese worker aparte (ADR-119 §1).
     */
    nextWorker = await createWorker([...languages], undefined, {
      langPath: resolveTesseractPath(TESSERACT_LANG_PATH),
      corePath: resolveTesseractPath(TESSERACT_CORE_PATH),
      workerPath: resolveTesseractPath(TESSERACT_WORKER_PATH),
    });
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new OcrModelMissingError(languages, reason);
  }

  worker = nextWorker;
  loadedLanguages = new Set(languages);
  appliedDpi = null;
  appliedThresholding = ONE_CUT;
  // ADR-112 §1: la instancia es nueva, así que el modo hay que volver a
  // aplicarlo — mismo criterio que `appliedDpi`.
  pageSegModeApplied = false;
}

/*
 * ADR-112 §1: aplica el modo de segmentación una vez por instancia de worker.
 * A diferencia del DPI, el valor no viaja por payload —es una constante— así
 * que la condición es "esta instancia ya lo tiene", no "cambió".
 *
 * Best-effort, mismo criterio que `ensureDpiApplied`: un `setParameters` que
 * rechaza no debe voltear la página. Sin el modo aplicado se reconoce con el
 * default de Tesseract, que es exactamente el comportamiento previo al ADR.
 */
async function ensurePageSegModeApplied(
  documentId: string,
  pageIndex: number,
  opts: KernelRecognizeOptions,
): Promise<void> {
  if (worker === null || pageSegModeApplied) return;
  const activeWorker = worker;
  try {
    await withinDeadline(
      () => activeWorker.setParameters({ tessedit_pageseg_mode: PAGE_SEG_MODE }),
      documentId,
      pageIndex,
      opts.timeoutMs,
      opts.abortSignal,
    );
    pageSegModeApplied = true;
  } catch (err: unknown) {
    // Con plazo y cancelación, como el DPI (caso 65).
    if (err instanceof CancelledError || err instanceof OcrTimeoutError) throw err;
    // best-effort: seguir reconociendo con el modo default.
  }
}

/*
 * tesseract.js no acepta `ImageData` directamente: su `ImageLike` real
 * (node_modules/tesseract.js/src/index.d.ts) es
 * `string | HTMLImageElement | HTMLCanvasElement | HTMLVideoElement |
 * CanvasRenderingContext2D | File | Blob | Buffer | OffscreenCanvas` — sin
 * `ImageData`. El reconocimiento principal, el enderezado de ADR-120 y las
 * franjas de margen de ADR-121 operan todos sobre `ImageData` (rotar/recortar
 * son operaciones de píxeles), así que la conversión de vuelta a un
 * `OffscreenCanvas` que tesseract.js sí acepta vive acá, en cada pasada.
 */
function toTesseractImage(
  imageData: ImageData,
  documentId: string,
  pageIndex: number,
): OffscreenCanvas {
  /*
   * `Duplicacion_De_Logica.md` §6: `render-engine` protege sus dos
   * construcciones de `OffscreenCanvas` (`createCanvas`, y la factory que le
   * pasa a pdf.js) y acá se construía directo. Mismo patrón, protección en un
   * solo motor.
   *
   * Sin la guarda, un entorno sin `OffscreenCanvas` tira un `ReferenceError`
   * crudo desde el constructor: no es `OcrPageFailedError`, así que no llega
   * como `OCR_PAGE_FAILED` y la página se pierde sin el aviso de análisis
   * incompleto que ADR-094 existe para dar. Con ella, falla como falla
   * cualquier otra página de este motor.
   */
  if (typeof OffscreenCanvas === "undefined") {
    throw new OcrPageFailedError(
      documentId,
      pageIndex,
      "OffscreenCanvas no disponible en este entorno.",
    );
  }
  const canvas = new OffscreenCanvas(imageData.width, imageData.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    releaseCanvasBackingStore(canvas);
    throw new OcrPageFailedError(
      documentId,
      pageIndex,
      "No se pudo obtener un contexto 2D de OffscreenCanvas para convertir imageData.",
    );
  }
  try {
    context.putImageData(imageData, 0, 0);
  } catch (error: unknown) {
    releaseCanvasBackingStore(canvas);
    throw error;
  }
  return canvas;
}

/** Libera explícitamente el backing store del canvas cuando ningún consumidor lo usa. */
function releaseCanvasBackingStore(canvas: OffscreenCanvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

/*
 * ADR-158 §2/§3 + ADR-160: `OcrPagePayload.image` llega CODIFICADA (PNG).
 * Esta función la decodifica COMPLETA con `createImageBitmap`, pero desde
 * ADR-160 ya no es el camino común de `kernelRecognize`: solo la llama
 * `kernelRecognizeRotated` (orientación ≠ 0, el ~1 % de las páginas, ver más
 * abajo), donde el enderezado de ADR-120 necesita la página entera en
 * píxeles. El camino con orientación 0 (`kernelRecognizeUpright`) nunca pasa
 * por acá: el reconocimiento principal usa el `Blob` directo, sin ninguna
 * superficie de página completa.
 */
async function decodeEncodedImage(
  image: EncodedPageImage,
  documentId: string,
  pageIndex: number,
): Promise<ImageData> {
  if (typeof OffscreenCanvas === "undefined") {
    throw new OcrPageFailedError(
      documentId,
      pageIndex,
      "OffscreenCanvas no disponible en este entorno.",
    );
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([image.bytes], { type: `image/${image.format}` }));
  } catch (err: unknown) {
    throw new OcrPageFailedError(
      documentId,
      pageIndex,
      `No se pudo decodificar la imagen de la página ${pageIndex} (${image.format}): ` +
        `${err instanceof Error ? err.message : String(err)}.`,
    );
  }

  // `image.widthPx`/`heightPx` (no `bitmap.width`/`height`): son las
  // dimensiones AUTORITATIVAS que ya declaraba el productor (Render), las
  // mismas que `maxLiveImageBytes`/`estimatedBytes` usaron para presupuestar
  // (ADR-158 §4) — no hace falta releerlas del bitmap decodificado.
  const canvas = new OffscreenCanvas(image.widthPx, image.heightPx);
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new OcrPageFailedError(
        documentId,
        pageIndex,
        "No se pudo obtener un contexto 2D de OffscreenCanvas para decodificar la imagen.",
      );
    }
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, image.widthPx, image.heightPx);
  } finally {
    bitmap.close();
    releaseCanvasBackingStore(canvas);
  }
}

/**
 * ADR-190 §2 paso 4 / §5: agranda un `ImageData` ya decodificado (y,
 * eventualmente, ya enderezado) por `factor`, antes de reconocer. Redibuja
 * sobre un `OffscreenCanvas` del tamaño destino con `drawImage` — que SÍ
 * escala, a diferencia de `putImageData` (colocación exacta sin escalado)
 * que usan `toTesseractImage`/`decodeEncodedImage`.
 */
function upscaleImageData(
  source: ImageData,
  factor: number,
  documentId: string,
  pageIndex: number,
): ImageData {
  if (typeof OffscreenCanvas === "undefined") {
    throw new OcrPageFailedError(
      documentId,
      pageIndex,
      "OffscreenCanvas no disponible en este entorno.",
    );
  }
  const sourceCanvas = new OffscreenCanvas(source.width, source.height);
  let targetCanvas: OffscreenCanvas | undefined;
  try {
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    if (sourceContext === null) {
      throw new OcrPageFailedError(
        documentId,
        pageIndex,
        "No se pudo obtener un contexto 2D de OffscreenCanvas para agrandar la imagen.",
      );
    }
    sourceContext.putImageData(source, 0, 0);

    const targetWidth = Math.max(1, Math.round(source.width * factor));
    const targetHeight = Math.max(1, Math.round(source.height * factor));
    targetCanvas = new OffscreenCanvas(targetWidth, targetHeight);
    const targetContext = targetCanvas.getContext("2d");
    if (targetContext === null) {
      throw new OcrPageFailedError(
        documentId,
        pageIndex,
        "No se pudo obtener un contexto 2D de OffscreenCanvas para agrandar la imagen.",
      );
    }
    targetContext.drawImage(sourceCanvas, 0, 0, targetWidth, targetHeight);
    return targetContext.getImageData(0, 0, targetWidth, targetHeight);
  } finally {
    releaseCanvasBackingStore(sourceCanvas);
    if (targetCanvas !== undefined) releaseCanvasBackingStore(targetCanvas);
  }
}

function clampConfidence(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/*
 * ADR-090 §2: el raster se arma a `dpi` (el Orchestrator usa `scale = dpi/72`),
 * así que la resolución se sabe y hasta ahora no se le decía a Tesseract, que
 * la estimaba de la imagen. Se aplica cuando cambia respecto de la instancia
 * vigente: el worker vive entre páginas y el dpi viaja por payload.
 * Best-effort — un `setParameters` que rechaza no debe voltear la página.
 *
 * Tesseract atiende de a un pedido: detrás de una lectura abandonada, un cambio
 * de parámetro espera a que ella termine. Por eso lleva el plazo y la
 * cancelación de una lectura (OCR_Engine.md §13 caso 65), que sí voltean.
 */
async function ensureDpiApplied(
  dpi: number,
  documentId: string,
  pageIndex: number,
  opts: KernelRecognizeOptions,
): Promise<void> {
  if (worker === null || appliedDpi === dpi) return;
  const activeWorker = worker;
  appliedDpi = null;
  try {
    await withinDeadline(
      () => activeWorker.setParameters({ user_defined_dpi: String(dpi) }),
      documentId,
      pageIndex,
      opts.timeoutMs,
      opts.abortSignal,
    );
    appliedDpi = dpi;
  } catch (err: unknown) {
    if (err instanceof CancelledError || err instanceof OcrTimeoutError) throw err;
    // best-effort: seguir reconociendo con la estimación de Tesseract.
  }
}

async function ensureThresholding(
  method: Thresholding,
  documentId: string,
  pageIndex: number,
  opts: KernelRecognizeOptions,
): Promise<void> {
  if (worker === null || appliedThresholding === method) return;
  const activeWorker = worker;
  appliedThresholding = null;
  try {
    await withinDeadline(
      () => activeWorker.setParameters({ thresholding_method: method }),
      documentId,
      pageIndex,
      opts.timeoutMs,
      opts.abortSignal,
    );
    appliedThresholding = method;
  } catch (err: unknown) {
    if (err instanceof CancelledError || err instanceof OcrTimeoutError) throw err;
    // best-effort, como el DPI: se lee con el modo que haya.
  }
}

// ─── Orientación del escaneo (ADR-090 §3/§4) ───────────────────────────────

/**
 * Rotación **horaria** que hay que aplicarle al raster para enderezarlo — la
 * misma convención con la que `worker.detect()` reporta
 * `orientation_degrees`, y el mismo valor que después va a `bbox.rotation`
 * (ADR-090 §4: la correspondencia es la identidad).
 */
export type Rotation = 0 | 90 | 180 | 270;

/** Conserva la forma estructural de los tests Node y crea un ImageData nativo
 * en browser, que es necesario para `OffscreenCanvas.putImageData`. */
function createImageDataResult(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  colorSpace: PredefinedColorSpace,
): ImageData {
  const stableData = new Uint8ClampedArray(data.length);
  stableData.set(data);
  if (typeof ImageData !== "undefined") return new ImageData(stableData, width, height);
  return { data: stableData, width, height, colorSpace };
}

/*
 * Rota `source` en HORARIO por `degrees`, por aritmética de píxeles: no hace
 * falta un canvas, y así la función es pura y testeable en el entorno `node`
 * de Vitest (`ImageData` es una interfaz estructural, ver
 * `__tests__/fixtures/test-helpers.ts`). En 90/270 las dimensiones se
 * intercambian.
 *
 * El destino se recorre en orden y la fuente se lee salteada — no al revés —
 * para escribir secuencialmente sobre el array de salida, que es el que se
 * aloca de cero.
 */
export function rotateImageData(source: ImageData, degrees: Rotation): ImageData {
  if (degrees === 0) return source;

  const { width: w, height: h, data } = source;
  const swap = degrees === 90 || degrees === 270;
  const outWidth = swap ? h : w;
  const outHeight = swap ? w : h;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);

  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      // Inversa de la rotación horaria: dónde estaba en el original el píxel
      // que ahora va en (x, y).
      let sx: number;
      let sy: number;
      if (degrees === 90) {
        sx = y;
        sy = h - 1 - x;
      } else if (degrees === 180) {
        sx = w - 1 - x;
        sy = h - 1 - y;
      } else {
        sx = w - 1 - y;
        sy = x;
      }
      const from = (sy * w + sx) * 4;
      const to = (y * outWidth + x) * 4;
      out[to] = data[from] ?? 0;
      out[to + 1] = data[from + 1] ?? 0;
      out[to + 2] = data[from + 2] ?? 0;
      out[to + 3] = data[from + 3] ?? 0;
    }
  }

  return createImageDataResult(out, outWidth, outHeight, source.colorSpace);
}

/*
 * Lleva una caja del espacio ENDEREZADO (donde reconoció Tesseract) de vuelta
 * al espacio del raster ORIGINAL. `sourceWidth`/`sourceHeight` son los del
 * raster original; `degrees` es la rotación horaria que se le aplicó.
 * Es la inversa exacta de `rotateImageData`, con el ancho y el alto de la caja
 * intercambiados en 90/270.
 */
export function unrotateBbox(
  bbox: BoundingBox,
  degrees: Rotation,
  sourceWidth: number,
  sourceHeight: number,
): BoundingBox {
  if (degrees === 0) return bbox;
  if (degrees === 90) {
    return {
      x: bbox.y,
      y: sourceHeight - (bbox.x + bbox.width),
      width: bbox.height,
      height: bbox.width,
    };
  }
  if (degrees === 180) {
    return {
      x: sourceWidth - (bbox.x + bbox.width),
      y: sourceHeight - (bbox.y + bbox.height),
      width: bbox.width,
      height: bbox.height,
    };
  }
  return {
    x: sourceWidth - (bbox.y + bbox.height),
    y: bbox.x,
    width: bbox.height,
    height: bbox.width,
  };
}

/*
 * Orden **interno** de este motor, y no el que ve el detector (OCR_Engine.md
 * §10, ADR-110): `fuseOcrPage` re-ordena al fusionar, con el criterio de
 * renglones de `pdf-engine`, que es el autoritativo del Core. Que acá haya un
 * comparador propio no es una copia que quedó suelta: es deliberado, y el
 * spec lo fija — su tolerancia de 1px vive en el espacio de PÍXELES, antes de
 * la conversión a puntos (ADR-064 §2), que es el único donde significa lo que
 * dice.
 *
 * `Duplicacion_De_Logica.md` §4 lo listaba como duplicado de
 * `sortWordsByReadingOrder` de `pdf-engine`. Ya no lo son: aquélla creció con
 * el agrupado por renglones (ADR-110), el corte por columnas (ADR-113) y la
 * hoja torcida (ADR-120); ésta son ocho líneas que ordenan lo que este kernel
 * devuelve.
 */
function sortWordsByReadingOrder(words: ReadonlyArray<Word>): Word[] {
  const sorted = [...words];
  sorted.sort((a, b) => {
    const dy = a.bbox.y - b.bbox.y;
    if (Math.abs(dy) > 1) return dy;
    return a.bbox.x - b.bbox.x;
  });
  return sorted;
}

// ─── Extracción defensiva del resultado de tesseract.js ───
//
// tesseract.js no tiene un tipo propio publicado en Contracts.md (regla §10:
// "ningún tipo puede referenciar tipos de librerías externas"; wrappers
// propios). En vez de castear el resultado real de recognize() contra un tipo
// local asumido, se usan guards de runtime sobre `unknown`.

interface ExtractedWord {
  readonly text: string;
  readonly confidence: number;
  readonly bbox: {
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isUnknownArray(value: unknown): value is ReadonlyArray<unknown> {
  return Array.isArray(value);
}

function toBboxIfValid(value: unknown): ExtractedWord["bbox"] | null {
  if (!isRecord(value)) return null;
  const { x0, y0, x1, y1 } = value;
  if (
    typeof x0 !== "number" ||
    typeof y0 !== "number" ||
    typeof x1 !== "number" ||
    typeof y1 !== "number"
  ) {
    return null;
  }
  return { x0, y0, x1, y1 };
}

function toWordIfValid(value: unknown): ExtractedWord | null {
  if (!isRecord(value)) return null;
  const { text, confidence, bbox } = value;
  const parsedBbox = toBboxIfValid(bbox);
  if (typeof text !== "string" || typeof confidence !== "number" || parsedBbox === null) {
    return null;
  }
  return { text, confidence, bbox: parsedBbox };
}

function extractTesseractWords(data: unknown): ReadonlyArray<ExtractedWord> {
  const words: ExtractedWord[] = [];
  if (!isRecord(data) || !isUnknownArray(data.blocks)) return words;

  for (const block of data.blocks) {
    if (!isRecord(block) || !isUnknownArray(block.paragraphs)) continue;
    for (const paragraph of block.paragraphs) {
      if (!isRecord(paragraph) || !isUnknownArray(paragraph.lines)) continue;
      for (const line of paragraph.lines) {
        if (!isRecord(line) || !isUnknownArray(line.words)) continue;
        for (const wordValue of line.words) {
          const word = toWordIfValid(wordValue);
          if (word !== null) words.push(word);
        }
      }
    }
  }
  return words;
}

function extractPageConfidence(data: unknown): number {
  if (isRecord(data) && typeof data.confidence === "number") {
    return data.confidence;
  }
  return 0;
}

const POINTS_PER_INCH = 72;

/*
 * ADR-064 §1: Tesseract devuelve píxeles de la imagen recibida, y esa imagen
 * viene rasterizada a `dpi` (el Orchestrator usa scale = dpi/72). El contrato
 * de 03_Data_Model.md §137 exige puntos de página. Escalado puro, sin
 * corrimiento de origen: el raster sale de getViewport({ scale }), que ya usa
 * esquina superior-izquierda con y hacia abajo — la misma convención.
 */
function toPagePoints(bbox: BoundingBox, dpi: number): BoundingBox {
  const factor = POINTS_PER_INCH / dpi;
  return {
    x: bbox.x * factor,
    y: bbox.y * factor,
    width: bbox.width * factor,
    height: bbox.height * factor,
  };
}

/*
 * ADR-064 §2: el orden se calcula en PÍXELES y la conversión va después. Si se
 * convirtiera antes, la tolerancia de 1px de sortWordsByReadingOrder pasaría a
 * valer 1 punto (≈ 4,17 px a 300 DPI) y el agrupado por línea cambiaría de
 * comportamiento como efecto colateral de un cambio de unidades. El map
 * preserva el orden, así que el array queda idéntico al de antes del ADR.
 */
function toWords(
  data: unknown,
  pageIndex: number,
  dpi: number,
  orientation: Rotation,
  sourceWidth: number,
  sourceHeight: number,
): Word[] {
  const tesseractWords = extractTesseractWords(data);
  const words: Word[] = tesseractWords.map((w) => ({
    text: w.text.normalize("NFC"),
    bbox: {
      x: w.bbox.x0,
      y: w.bbox.y0,
      width: w.bbox.x1 - w.bbox.x0,
      height: w.bbox.y1 - w.bbox.y0,
    },
    pageIndex,
    confidence: clampConfidence(w.confidence / 100),
    source: "ocr" as const,
  }));

  /*
   * ADR-090 §3: el orden se calcula sobre el espacio ENDEREZADO, que es el
   * único donde "arriba-abajo, izquierda-derecha" significa el sentido de
   * lectura; recién después las cajas vuelven al espacio del raster original
   * y se convierten a puntos. Con `orientation === 0` las dos operaciones son
   * la identidad y el resultado es idéntico al previo al ADR.
   */
  return sortWordsByReadingOrder(words).map((w) => {
    const bbox = toPagePoints(unrotateBbox(w.bbox, orientation, sourceWidth, sourceHeight), dpi);
    // ADR-090 §4: `orientation_degrees` y `bbox.rotation` coinciden. Ausente
    // ≡ 0 (`Contracts.md` §5), así que un escaneo derecho no gana el campo.
    return { ...w, bbox: orientation === 0 ? bbox : { ...bbox, rotation: orientation } };
  });
}

/**
 * La caja de una palabra ya leída —en puntos, sobre la hoja ORIGINAL— en
 * píxeles de la hoja ENDEREZADA: la inversa de lo que hace `toWords`, con el
 * ángulo complementario y las dimensiones del espacio al que la caja va.
 */
export function wordBoxInUpright(
  bbox: BoundingBox,
  dpi: number,
  orientation: Rotation,
  uprightWidth: number,
  uprightHeight: number,
): BoundingBox {
  const factor = dpi / POINTS_PER_INCH;
  const pixels = {
    x: bbox.x * factor,
    y: bbox.y * factor,
    width: bbox.width * factor,
    height: bbox.height * factor,
  };
  return unrotateBbox(pixels, ((360 - orientation) % 360) as Rotation, uprightWidth, uprightHeight);
}

/** Espera un pedido a Tesseract hasta el plazo o la cancelación, lo que llegue antes. */
async function withinDeadline<T>(
  start: () => Promise<T>,
  documentId: string,
  pageIndex: number,
  timeoutMs: number,
  abortSignal: AbortSignal,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new OcrTimeoutError(documentId, pageIndex, timeoutMs));
    }, timeoutMs);
  });

  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    if (abortSignal.aborted) {
      reject(new CancelledError(documentId));
      return;
    }
    onAbort = (): void => reject(new CancelledError(documentId));
    abortSignal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    return await Promise.race([Promise.resolve().then(start), timeoutPromise, abortPromise]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (onAbort !== undefined) abortSignal.removeEventListener("abort", onAbort);
  }
}

/*
 * ADR-160 §1: `image` acepta también `Blob` — el camino común (orientación 0)
 * le pasa a `recognize()` el blob codificado directo, sin canvas de por
 * medio. El camino lento (orientación ≠ 0) sigue pasando un `OffscreenCanvas`
 * (`toTesseractImage`), porque necesita la rotación de píxeles que solo corre
 * sobre `ImageData`.
 */
async function recognizeWithTimeout(
  image: OffscreenCanvas | Blob,
  documentId: string,
  pageIndex: number,
  timeoutMs: number,
  abortSignal: AbortSignal,
): Promise<unknown> {
  if (worker === null) {
    throw new OcrModelMissingError([], "El worker de Tesseract no está inicializado.");
  }
  const activeWorker = worker;

  // El callback de progreso de Tesseract es el checkpoint de cancelación
  // documentado (OCR_Engine.md §12); tesseract.js no expone una API pública
  // de cancelación por-job, así que el mecanismo real de "dejar de esperar"
  // es el Promise.race contra el AbortSignal — la computación WASM en curso
  // no se interrumpe, el caller simplemente deja de esperarla.
  const result = await withinDeadline(
    () => {
      const job = activeWorker.recognize(image, {}, { blocks: true });
      // Un timeout/cancel solo deja de esperar y Tesseract todavía puede estar
      // leyendo el canvas. Liberarlo al terminar el job real evita invalidar su
      // input en ese caso.
      if (typeof OffscreenCanvas !== "undefined" && image instanceof OffscreenCanvas) {
        void job.then(
          () => releaseCanvasBackingStore(image),
          () => releaseCanvasBackingStore(image),
        );
      }
      return job;
    },
    documentId,
    pageIndex,
    timeoutMs,
    abortSignal,
  );
  return result.data;
}

/** Filas que se leen del canvas por vez: la hoja entera en RGBA no se arma nunca. */
const GRAY_ROWS = 256;

/** La hoja en grises, a un byte por píxel (ADR-264 §2). */
async function decodeGray(
  image: EncodedPageImage,
  documentId: string,
  pageIndex: number,
): Promise<GrayImage> {
  const { widthPx: width, heightPx: height } = image;
  const blob = new Blob([image.bytes], { type: `image/${image.format}` });
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(width, Math.min(GRAY_ROWS, height));
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new OcrPageFailedError(documentId, pageIndex, "No hay un contexto 2D para la hoja.");
    }
    context.globalCompositeOperation = "copy";
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y += GRAY_ROWS) {
      context.drawImage(bitmap, 0, -y);
      const rows = context.getImageData(0, 0, width, Math.min(GRAY_ROWS, height - y));
      writeGray(rows.data, data, y * width);
    }
    return { data, width, height };
  } finally {
    bitmap.close();
    releaseCanvasBackingStore(canvas);
  }
}

/** Leptonica lee PGM directo: los grises llegan a Tesseract sin canvas ni PNG de por medio. */
function toPgm({ data, width, height }: GrayImage): Blob {
  return new Blob([`P5\n${width} ${height}\n255\n`, new Uint8Array(data)]);
}

/** Una palabra ya leída con esta confianza no se vuelve a mirar (`Word.confidence`, 0 a 1). */
const SURE_WORD_CONFIDENCE = 0.6;
/** Piso de una palabra muy clara (0 a 100): por debajo, casi todo es ruido. */
const FAINT_MIN_CONFIDENCE = 80;
/** Piso de una de costado (ADR-121 §2): más bajo a propósito, para no perder un dato. */
const SIDEWAYS_MIN_CONFIDENCE = 60;

function overlap(a: BoundingBox, b: BoundingBox): boolean {
  return (
    Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)
  );
}

/** Si `cover` le tapa a `box` la mitad de su superficie o más. */
function coversHalf(cover: BoundingBox, box: BoundingBox): boolean {
  const width = Math.min(cover.x + cover.width, box.x + box.width) - Math.max(cover.x, box.x);
  const height = Math.min(cover.y + cover.height, box.y + box.height) - Math.max(cover.y, box.y);
  return width > 0 && height > 0 && width * height * 2 >= box.width * box.height;
}

/** Una palabra de la segunda lectura, con su caja en píxeles de la hoja enderezada. */
interface Leftover {
  readonly word: Word;
  readonly box: BoundingBox;
}

/**
 * ADR-264: lee la tinta que la pasada principal no explicó. `payload.known`
 * son las palabras que ya se leyeron. Devuelve esas mismas y las nuevas; una
 * palabra dudosa se va si una nueva le tapa la mitad o más.
 *
 * Ninguna lectura que falle cuesta la hoja: lo ya leído vuelve igual.
 */
async function recognizeLeftovers(
  payload: OcrPagePayload,
  known: ReadonlyArray<Word>,
  opts: KernelRecognizeOptions,
): Promise<ReadonlyArray<Word>> {
  const { documentId, pageIndex, image, dpi, orientation } = payload;
  const page = turnGray(await decodeGray(image, documentId, pageIndex), orientation);
  const levels = levelsOf(page);
  const boxes = known.map(({ bbox }) =>
    wordBoxInUpright(bbox, dpi, orientation, page.width, page.height),
  );
  const isSure = (word: Word): boolean => word.confidence >= SURE_WORD_CONFIDENCE;
  const taken = boxes.filter((_, i) => isSure(known[i] as Word));
  eraseBoxes(page, taken, levels.paper);

  const read = async (
    crops: ReadonlyArray<Crop>,
    direction: "down" | "across",
    turn: Rotation,
    thresholding: Thresholding,
  ): Promise<Leftover[]> => {
    const floor = turn === 0 ? FAINT_MIN_CONFIDENCE : SIDEWAYS_MIN_CONFIDENCE;
    if (crops.length === 0) return [];
    if (opts.abortSignal.aborted) throw new CancelledError(documentId);
    let joined: GrayImage;
    let data: unknown;
    try {
      joined = joinCrops(page, crops, levels.paper, direction);
      await ensureThresholding(thresholding, documentId, pageIndex, opts);
      data = await recognizeWithTimeout(
        toPgm(turnGray(joined, turn)),
        documentId,
        pageIndex,
        opts.timeoutMs,
        opts.abortSignal,
      );
    } catch (err: unknown) {
      if (err instanceof CancelledError) throw err;
      return [];
    }
    return extractTesseractWords(data).flatMap(({ text, confidence, bbox: { x0, y0, x1, y1 } }) => {
      if (confidence < floor || text.trim().length === 0) return [];
      const inJoined = unrotateBbox(
        { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        turn,
        joined.width,
        joined.height,
      );
      const box = fromJoined(inJoined, crops, direction);
      if (box === null) return [];
      const bbox = toPagePoints(unrotateBbox(box, orientation, image.widthPx, image.heightPx), dpi);
      // La rotación que ve el resto del sistema es la de la hoja ORIGINAL.
      const rotation = ((turn + orientation) % 360) as Rotation;
      const word: Word = {
        text: text.normalize("NFC"),
        bbox: rotation === 0 ? bbox : { ...bbox, rotation },
        pageIndex,
        confidence: clampConfidence(confidence / 100),
        source: "ocr",
      };
      return [{ word, box }];
    });
  };

  const found: Leftover[] = [];
  /** De dos lecturas de la misma tinta queda la más segura. */
  const keep = (candidates: Leftover[]): void => {
    for (const candidate of candidates.sort((a, b) => b.word.confidence - a.word.confidence)) {
      if (taken.some((box) => overlap(box, candidate.box))) continue;
      taken.push(candidate.box);
      found.push(candidate);
    }
  };

  keep(await read(faintRows(page, levels, dpi), "down", 0, BY_ZONES));
  eraseBoxes(
    page,
    found.map(({ box }) => box),
    levels.paper,
  );

  const { small, large } = sidewaysCrops(page, levels.paper, dpi);
  const sideways: Leftover[] = [];
  for (const turn of [90, 270] as const) {
    sideways.push(...(await read(small, "across", turn, BY_ZONES)));
    sideways.push(...(await read(large, "across", turn, ONE_CUT)));
  }
  keep(sideways);

  const kept = known.filter(
    (word, i) => isSure(word) || !found.some(({ box }) => coversHalf(box, boxes[i] as BoundingBox)),
  );
  return [...kept, ...found.map(({ word }) => word)];
}

/** ADR-265 §2: la lectura de un recorte de la hoja, para saber si ese ángulo se lee. */
async function recognizeSample(
  { documentId, pageIndex, image, dpi, orientation }: OcrPagePayload,
  opts: KernelRecognizeOptions,
): Promise<KernelOcrResult> {
  const page = await decodeGray(image, documentId, pageIndex);
  const { paper, cut } = levelsOf(page);
  const area = busiestWindow(page, cut);
  const crop = joinCrops(page, [{ ...area, at: 0 }], paper, "down");
  if (opts.abortSignal.aborted) throw new CancelledError(documentId);
  const data = await recognizeWithTimeout(
    toPgm(turnGray(crop, orientation)),
    documentId,
    pageIndex,
    opts.timeoutMs,
    opts.abortSignal,
  );
  const { x, y } = toPagePoints(area, dpi);
  return {
    words: toWords(data, pageIndex, dpi, orientation, area.width, area.height).map((word) => ({
      ...word,
      bbox: { ...word.bbox, x: word.bbox.x + x, y: word.bbox.y + y },
    })),
    confidence: clampConfidence(extractPageConfidence(data) / 100),
  };
}

export interface KernelRecognizeOptions {
  readonly timeoutMs: number;
  readonly abortSignal: AbortSignal;
}

export interface KernelOcrResult {
  readonly words: ReadonlyArray<Word>;
  readonly confidence: number;
}

/*
 * ADR-160 §1/§3: camino común — orientación 0, ~99 % de las páginas. Nunca
 * decodifica la página: `recognize()` recibe el blob codificado directo
 * (los píxeles que llegan al core son bit a bit los mismos que produce hoy
 * `convertToBlob()`, porque PNG es sin pérdida). Cero `OffscreenCanvas` de
 * página completa.
 */
async function kernelRecognizeUpright(
  blob: Blob,
  image: EncodedPageImage,
  dpi: number,
  documentId: string,
  pageIndex: number,
  opts: KernelRecognizeOptions,
): Promise<KernelOcrResult> {
  const data = await recognizeWithTimeout(
    blob,
    documentId,
    pageIndex,
    opts.timeoutMs,
    opts.abortSignal,
  );
  // ADR-160 §1: dimensiones AUTORITATIVAS del payload (ADR-158 §4) — no hay
  // ningún `ImageData` decodificado del que leerlas en este camino.
  return {
    words: toWords(data, pageIndex, dpi, 0, image.widthPx, image.heightPx),
    confidence: clampConfidence(extractPageConfidence(data) / 100),
  };
}

/*
 * ADR-160 §4: camino lento, declarado — orientación ≠ 0 necesita la página
 * entera en píxeles para el enderezado de ADR-120 (§4 del Contexto: el
 * `angle` de `SetImageFile` no sirve para esto). Decodifica completo, igual
 * que antes de ADR-160; es el ~1 % de las páginas.
 *
 * ADR-190 §2 paso 4 / §5: también es el camino de `upscale` — agrandar la
 * imagen decodificada exige tenerla en píxeles, así que una página con
 * `upscale > 1` pasa por acá aunque su orientación sea 0 (`kernelRecognize`
 * la despacha para acá). El agrandado ocurre DESPUÉS de enderezar: las
 * coordenadas que Tesseract devuelve están en el espacio ENDEREZADO Y
 * AGRANDADO, así que `sourceWidth`/`sourceHeight` para `unrotateBbox` y el
 * `dpi` para `toPagePoints` viajan multiplicados por `upscale` — es
 * exactamente la conversión `dpi × upscale` que exige el contrato.
 */
async function kernelRecognizeRotated(
  image: EncodedPageImage,
  orientation: Rotation,
  dpi: number,
  documentId: string,
  pageIndex: number,
  opts: KernelRecognizeOptions,
  upscale = 1,
): Promise<KernelOcrResult> {
  const imageData = await decodeEncodedImage(image, documentId, pageIndex);

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  const upright = rotateImageData(imageData, orientation);
  const scaled = upscale > 1 ? upscaleImageData(upright, upscale, documentId, pageIndex) : upright;

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  const data = await recognizeWithTimeout(
    toTesseractImage(scaled, documentId, pageIndex),
    documentId,
    pageIndex,
    opts.timeoutMs,
    opts.abortSignal,
  );
  const effectiveDpi = dpi * upscale;
  const scaledWidth = image.widthPx * upscale;
  const scaledHeight = image.heightPx * upscale;
  return {
    words: toWords(data, pageIndex, effectiveDpi, orientation, scaledWidth, scaledHeight),
    confidence: clampConfidence(extractPageConfidence(data) / 100),
  };
}

/**
 * Tolerancia del tope `upscale ≤ 300/dpi` (Contracts.md §7.1): cubre solo el
 * redondeo del cociente calculado en el host.
 */
const UPSCALE_RANGE_TOLERANCE = 1e-9;

/**
 * Reconocimiento de una página (ADR-045 §2/§3): garantiza el idioma cargado
 * (recreando si `payload.languages` difiere del set vigente) y reconoce con
 * timeout/abort racing. `payload.languages` es la config efectiva que
 * `OcrEngine` decidió (no una restricción per-request adicional — esa
 * validación vive host-side, `OcrEngine#assertLanguagesRequestable`).
 */
export async function kernelRecognize(
  payload: OcrPagePayload,
  opts: KernelRecognizeOptions,
): Promise<KernelOcrResult> {
  const { documentId, pageIndex, image, languages, dpi, orientation } = payload;
  // ADR-190 §2 paso 4 / §5: factor con el que se agranda la imagen antes de
  // reconocer. Default 1 (sin cambios de comportamiento previos al ADR).
  const upscale = payload.upscale ?? 1;

  if (orientation !== 0 && orientation !== 90 && orientation !== 180 && orientation !== 270) {
    throw new InvalidInputError("orientation inválida en OcrPagePayload.", {
      engineId: "ocr",
      orientation,
    });
  }

  // Contracts.md §7.1 (`OcrPagePayload.upscale`): rango 1 ≤ upscale ≤ 300/dpi.
  // El payload cruza un puerto (ADR-055 §2): un NaN o un factor fuera de rango
  // llegaría a `ensureDpiApplied` y a `upscaleImageData` sin control.
  // Sin agrandar (upscale = 1) es válido con cualquier dpi, incluso > 300.
  if (
    !Number.isFinite(upscale) ||
    upscale < 1 ||
    (upscale > 1 && upscale > (300 / dpi) * (1 + UPSCALE_RANGE_TOLERANCE))
  ) {
    throw new InvalidInputError("upscale fuera de rango en OcrPagePayload.", {
      engineId: "ocr",
      upscale,
      dpi,
    });
  }

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  await ensureWorkerLoaded(languages);
  // ADR-090 §2: se le informa a Tesseract el dpi EFECTIVO de la imagen que va
  // a leer — el de la imagen ya agrandada, no el original.
  await ensureDpiApplied(dpi * upscale, documentId, pageIndex, opts);
  await ensurePageSegModeApplied(documentId, pageIndex, opts);

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  if (payload.known !== undefined) {
    return { words: await recognizeLeftovers(payload, payload.known, opts), confidence: 0 };
  }
  await ensureThresholding(ONE_CUT, documentId, pageIndex, opts);
  if (payload.sample === true) return recognizeSample(payload, opts);

  // ADR-190 §2 paso 4: agrandar exige decodificar la imagen completa (no hay
  // agrandado sobre el `Blob` sin decodificar), así que una página con
  // `upscale > 1` pasa por el camino lento aunque su orientación sea 0.
  if (upscale > 1) {
    return kernelRecognizeRotated(image, orientation, dpi, documentId, pageIndex, opts, upscale);
  }

  // ADR-160 §1: el blob codificado (ADR-158 §2) es la única forma de imagen
  // que existe hasta que el camino lento decide que hace falta más.
  const blob = new Blob([image.bytes], { type: `image/${image.format}` });

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  return orientation === 0
    ? kernelRecognizeUpright(blob, image, dpi, documentId, pageIndex, opts)
    : kernelRecognizeRotated(image, orientation, dpi, documentId, pageIndex, opts);
}

/**
 * Libera la instancia de tesseract cargada por este kernel. Invocado DIRECTO
 * (sin pasar por `OcrJobPool.dispatch`, ver `ocr.engine.ts#dispose`) porque
 * `dispose()` no es la operación del puerto (ADR-045 §2, mismo criterio que
 * `kernelDisposeAll` de render-engine, ADR-043 §2); para el modo worker real,
 * la liberación server-side llega por el mensaje genérico `DISPOSE` del
 * protocolo, manejado en `worker/entry.ts`. Resiliente a que `terminate()`
 * rechace (best-effort, mismo criterio que `ocr.engine.ts` mantenía).
 */
// O-6: devuelve si HABÍA una instancia viva para liberar — `kernelModule`
// (el import cacheado a nivel de módulo en ocr.engine.ts) se queda definido
// para siempre una vez cargado, así que no sirve como señal de "se liberó
// algo esta vez"; esto sí, porque lee `worker` (el estado real) antes de
// nulearlo.
export async function kernelDispose(): Promise<boolean> {
  const hadWorker = worker !== null;
  if (worker !== null) {
    const current = worker;
    worker = null;
    try {
      await current.terminate();
    } catch {
      // best-effort: liberar igual el estado interno aunque terminate() falle.
    }
  }
  loadedLanguages = new Set();
  appliedDpi = null;
  appliedThresholding = ONE_CUT;
  pageSegModeApplied = false;
  return hadWorker;
}
