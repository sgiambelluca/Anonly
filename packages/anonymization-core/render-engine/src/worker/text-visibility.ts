/**
 * La prueba de visibilidad del PDF con texto (ADR-244 §3, `Render_Engine.md` §6).
 *
 * Una palabra nativa entra a la capa de texto solo si su tinta cambia la imagen
 * de la página. Para saberlo, el kernel dibuja la página dos veces —con el
 * texto (dibujo A) y sin las operaciones de dibujo de texto (dibujo B)— y
 * compara las dos imágenes adentro de la caja de cada palabra, en tres reglas:
 * el alto, el área propia y un tramo por carácter.
 *
 * **Falla cerrada.** Sacar el texto del segundo dibujo exige tocar una parte
 * interna de pdfjs 4.10 (`_intentStates`), que una actualización puede romper.
 * Cada página comprueba cuatro cosas antes de creer en la comparación; si una
 * falla, o si la parte interna no existe, devuelve `{ status: "unavailable" }`
 * (nunca lanza: no es un fallo de la página que un reintento arregle) y el
 * export con texto falla con `EXPORT_PDF_TEXT_VERIFY_FAILED`.
 *
 * Este módulo es el único del paquete que toca `_intentStates`. Se queda en el
 * kernel: la clase `RenderEngine` no importa pdfjs (ver el comentario de
 * cabecera de `kernel.ts`).
 *
 * **El orden importa** (ADR-244 §3): sacar el texto del segundo dibujo deja la
 * página de pdfjs sin texto hasta que se limpia (`cleanup()`). Quien llama dibuja
 * y codifica la imagen del export ANTES, y llama a `cleanup()` después de esto,
 * también si esta función falla.
 */
import {
  TEXT_VISIBILITY_LUMA_DELTA,
  TEXT_VISIBILITY_MIN_AREA_RATIO,
  TEXT_VISIBILITY_MIN_HEIGHT_PT,
  TEXT_VISIBILITY_MIN_PIXELS,
  TEXT_VISIBILITY_OWN_AREA_MARGIN_PX,
  type BoundingBox,
  type TextVisibility,
  type Word,
} from "@anonly/shared";
import { OPS, type PDFPageProxy, type PageViewport } from "pdfjs-dist";

/** Los píxeles de un dibujo, tal como los devuelve `getImageData`. */
export interface DrawnPixels {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface TextVisibilityInput {
  readonly pageProxy: PDFPageProxy;
  readonly viewport: PageViewport;
  /** La escala del dibujo (la del export). Los mínimos en píxeles se midieron a 150 dpi. */
  readonly scale: number;
  /** El dibujo A: la página con su texto, **antes** de pintar ningún reemplazo. */
  readonly drawA: DrawnPixels;
  /** Dibuja la página otra vez, sobre un canvas nuevo del mismo tamaño, y devuelve sus píxeles (dibujo B). */
  readonly drawB: () => Promise<DrawnPixels>;
  /** Las `Page.words` de la página: los índices de la salida son de este arreglo. */
  readonly words: ReadonlyArray<Word>;
}

/** Lado del cuadradito testigo, en puntos de página. */
const SENTINEL_SIDE_PT = 4;
/** Operaciones `restore` de más antes del testigo: deshacen un `save` sin cerrar de la página. */
const SENTINEL_UNWIND_RESTORES = 64;

interface OperatorList {
  readonly fnArray: number[];
  readonly argsArray: unknown[];
  length?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isOperatorList(value: unknown): value is OperatorList {
  return isRecord(value) && Array.isArray(value.fnArray) && Array.isArray(value.argsArray);
}

function textOperations(): ReadonlySet<number> {
  return new Set<number>([
    OPS.showText,
    OPS.showSpacedText,
    OPS.nextLineShowText,
    OPS.nextLineSetSpacingShowText,
  ]);
}

function countTextOperations(fnArray: ReadonlyArray<number>, text: ReadonlySet<number>): number {
  let count = 0;
  for (const code of fnArray) if (text.has(code)) count += 1;
  return count;
}

/**
 * Las listas de operaciones que pdfjs tiene cacheadas para la página, o `null`
 * si la parte interna no existe o no tiene la forma esperada.
 */
function readOperatorLists(pageProxy: PDFPageProxy): OperatorList[] | null {
  const intentStates: unknown = Reflect.get(pageProxy, "_intentStates");
  if (!(intentStates instanceof Map)) return null;
  const states: unknown[] = [...intentStates.values()];
  const lists: OperatorList[] = [];
  for (const state of states) {
    if (!isRecord(state)) continue;
    const list = state.operatorList;
    if (isOperatorList(list)) lists.push(list);
  }
  return lists.length > 0 ? lists : null;
}

interface ListSnapshot {
  readonly fnArray: number[];
  readonly argsArray: unknown[];
}

/**
 * Las tres primeras comprobaciones de ADR-244 §3, sobre las listas ya filtradas
 * contra su copia de antes de filtrar:
 *
 * 1. la lista filtrada no tiene operaciones de texto;
 * 2. se sacaron tantas operaciones de texto como cuenta `getOperatorList()`, la
 *    API pública;
 * 3. las demás operaciones no cambiaron, en orden ni en argumentos.
 */
export function filteredListsAreSound(
  lists: ReadonlyArray<OperatorList>,
  snapshots: ReadonlyArray<ListSnapshot>,
  removed: number,
  textBefore: number,
  publicTextCount: number,
  text: ReadonlySet<number>,
): boolean {
  if (removed !== textBefore || textBefore !== publicTextCount) return false;
  for (const [k, list] of lists.entries()) {
    const before = snapshots[k];
    if (before === undefined) return false;
    if (countTextOperations(list.fnArray, text) !== 0) return false;
    if (list.fnArray.length !== before.fnArray.length) return false;
    if (list.argsArray.length !== before.argsArray.length) return false;
    for (let i = 0; i < before.fnArray.length; i++) {
      const code = before.fnArray[i];
      if (code === undefined) return false;
      if (text.has(code)) {
        if (list.fnArray[i] !== OPS.dependency) return false;
        continue;
      }
      if (list.fnArray[i] !== code || list.argsArray[i] !== before.argsArray[i]) return false;
    }
  }
  return true;
}

/** Agrega el cuadradito testigo (magenta, esquina inferior derecha) al final de cada lista filtrada. */
function appendSentinel(lists: ReadonlyArray<OperatorList>, viewport: PageViewport): void {
  const point: unknown[] = viewport.convertToPdfPoint(viewport.width - 1, viewport.height - 1);
  const x = Number(point[0]);
  const y = Number(point[1]);
  const rect = [x - SENTINEL_SIDE_PT, y, SENTINEL_SIDE_PT, SENTINEL_SIDE_PT];
  const bounds = [x - SENTINEL_SIDE_PT, y, x, y + SENTINEL_SIDE_PT];
  for (const list of lists) {
    // Las anotaciones van aparte en la lista: el testigo entra antes de ellas.
    const annotationsAt = list.fnArray.indexOf(OPS.beginAnnotation);
    const at = annotationsAt < 0 ? list.fnArray.length : annotationsAt;
    const fns = [
      ...new Array<number>(SENTINEL_UNWIND_RESTORES).fill(OPS.restore),
      OPS.save,
      OPS.setGState,
      OPS.setFillRGBColor,
      OPS.constructPath,
      OPS.fill,
      OPS.restore,
    ];
    const args: unknown[] = [
      ...new Array<unknown>(SENTINEL_UNWIND_RESTORES).fill(null),
      null,
      [
        [
          ["ca", 1],
          ["CA", 1],
          ["BM", "source-over"],
          ["SMask", false],
        ],
      ],
      [255, 0, 255],
      [[OPS.rectangle], rect, bounds],
      null,
      null,
    ];
    list.fnArray.splice(at, 0, ...fns);
    list.argsArray.splice(at, 0, ...args);
    if (list.length !== undefined) list.length += fns.length;
  }
}

/** La cuarta comprobación: el testigo está en el dibujo B y no en el A, así que B salió de la lista filtrada. */
function sentinelProvesTheFilteredDraw(
  drawA: DrawnPixels,
  drawB: DrawnPixels,
  scale: number,
): boolean {
  const { width, height } = drawA;
  if (drawB.width !== width || drawB.height !== height) return false;
  const side = Math.ceil(SENTINEL_SIDE_PT * scale);
  const x0 = Math.max(0, width - side + 1);
  const y0 = Math.max(0, height - side + 1);
  let total = 0;
  let magentaB = 0;
  let magentaA = 0;
  const isMagenta = (data: Uint8ClampedArray, at: number): boolean =>
    (data[at] ?? 0) > 200 && (data[at + 1] ?? 255) < 80 && (data[at + 2] ?? 0) > 200;
  for (let y = y0; y < height - 1; y++) {
    for (let x = x0; x < width - 1; x++) {
      const at = (y * width + x) * 4;
      total += 1;
      if (isMagenta(drawB.data, at)) magentaB += 1;
      if (isMagenta(drawA.data, at)) magentaA += 1;
    }
  }
  return total > 0 && magentaB / total > 0.8 && magentaA / total < 0.2;
}

// ─── La prueba por palabra ───

interface PixelRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

function pixelRect(box: BoundingBox, scale: number, width: number, height: number): PixelRect {
  return {
    x0: Math.max(0, Math.floor(box.x * scale)),
    y0: Math.max(0, Math.floor(box.y * scale)),
    x1: Math.min(width, Math.ceil((box.x + box.width) * scale)),
    y1: Math.min(height, Math.ceil((box.y + box.height) * scale)),
  };
}

function rectArea(rect: PixelRect): number {
  return Math.max(0, rect.x1 - rect.x0) * Math.max(0, rect.y1 - rect.y0);
}

function rectsIntersect(a: PixelRect, b: PixelRect): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

/** Luma de Rec. 601, de 0 a 255. */
function luma(data: Uint8ClampedArray, at: number): number {
  return 0.299 * (data[at] ?? 0) + 0.587 * (data[at + 1] ?? 0) + 0.114 * (data[at + 2] ?? 0);
}

/** Un píxel cambia si su luma difiere entre A y B en más de `TEXT_VISIBILITY_LUMA_DELTA`. */
function changedPixels(a: DrawnPixels, b: DrawnPixels): Uint8Array {
  const mask = new Uint8Array(a.width * a.height);
  for (let i = 0; i < mask.length; i++) {
    const at = i * 4;
    if (Math.abs(luma(a.data, at) - luma(b.data, at)) > TEXT_VISIBILITY_LUMA_DELTA) mask[i] = 1;
  }
  return mask;
}

function enoughChange(changed: number, area: number, minPixels: number): boolean {
  return area > 0 && changed >= minPixels && changed / area >= TEXT_VISIBILITY_MIN_AREA_RATIO;
}

/** Cuántos píxeles de `rect` cambian y cuántos tiene, sin contar los que caen en alguna de `excluded`. */
function countChange(
  mask: Uint8Array,
  width: number,
  rect: PixelRect,
  excluded: ReadonlyArray<PixelRect>,
): { readonly changed: number; readonly area: number } {
  let changed = 0;
  let area = 0;
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) {
      if (
        excluded.some((other) => x >= other.x0 && x < other.x1 && y >= other.y0 && y < other.y1)
      ) {
        continue;
      }
      area += 1;
      if (mask[y * width + x] === 1) changed += 1;
    }
  }
  return { changed, area };
}

/**
 * Los tres pasos de ADR-244 §3 para una palabra nativa: el alto, el área propia
 * y un tramo por carácter. Si un tramo no pasa, la palabra entera no pasa,
 * también su parte visible.
 */
function wordIsVisible(
  word: Word,
  rect: PixelRect,
  others: ReadonlyArray<PixelRect>,
  mask: Uint8Array,
  width: number,
  minPixels: number,
): boolean {
  if (word.bbox.height < TEXT_VISIBILITY_MIN_HEIGHT_PT) return false;
  if (rectArea(rect) === 0) return false;

  const own = countChange(mask, width, rect, others);
  if (!enoughChange(own.changed, own.area, minPixels)) return false;

  const characters = [...word.text].length;
  if (characters === 0) return false;
  const boxWidth = rect.x1 - rect.x0;
  const boxHeight = rect.y1 - rect.y0;
  const horizontal = boxWidth >= boxHeight;
  const length = horizontal ? boxWidth : boxHeight;
  for (let c = 0; c < characters; c++) {
    const from = Math.floor((c / characters) * length);
    const to = Math.max(from + 1, Math.ceil(((c + 1) / characters) * length));
    const span: PixelRect = horizontal
      ? { x0: rect.x0 + from, x1: Math.min(rect.x1, rect.x0 + to), y0: rect.y0, y1: rect.y1 }
      : { x0: rect.x0, x1: rect.x1, y0: rect.y0 + from, y1: Math.min(rect.y1, rect.y0 + to) };
    const { changed, area } = countChange(mask, width, span, []);
    if (!enoughChange(changed, area, minPixels)) return false;
  }
  return true;
}

/** Los dos valores en píxeles se midieron a 150 dpi: a otro dpi se multiplican por `dpi / 150` y se redondean hacia arriba. */
function scaledPixelThreshold(base: number, scale: number): number {
  return Math.ceil((base * scale * 72) / 150);
}

/**
 * Comprobación 4 (ADR-244 §3): los píxeles del testigo, que solo existe en el dibujo B, no
 * cuentan para ninguna palabra. Se borran de la máscara con un margen por el antialias.
 */
function clearSentinel(mask: Uint8Array, width: number, height: number, scale: number): void {
  const reach =
    Math.ceil(SENTINEL_SIDE_PT * scale) +
    scaledPixelThreshold(TEXT_VISIBILITY_OWN_AREA_MARGIN_PX, scale);
  for (let y = Math.max(0, height - reach); y < height; y++) {
    mask.fill(0, y * width + Math.max(0, width - reach), (y + 1) * width);
  }
}

function testWords(
  words: ReadonlyArray<Word>,
  drawA: DrawnPixels,
  drawB: DrawnPixels,
  scale: number,
): number[] {
  const { width, height } = drawA;
  const mask = changedPixels(drawA, drawB);
  clearSentinel(mask, width, height, scale);
  const minPixels = scaledPixelThreshold(TEXT_VISIBILITY_MIN_PIXELS, scale);
  const margin = scaledPixelThreshold(TEXT_VISIBILITY_OWN_AREA_MARGIN_PX, scale);
  const rects = words.map((word) => pixelRect(word.bbox, scale, width, height));
  // Las cajas de las otras palabras, ensanchadas por lado y redondeadas hacia afuera.
  const widened = rects.map(
    (rect): PixelRect => ({
      x0: rect.x0 - margin,
      y0: rect.y0 - margin,
      x1: rect.x1 + margin,
      y1: rect.y1 + margin,
    }),
  );
  const visible: number[] = [];
  words.forEach((word, i) => {
    if (word.source === "ocr") {
      visible.push(i); // Salen de la tinta: no se prueban.
      return;
    }
    const rect = rects[i];
    if (rect === undefined) return;
    const others = widened.filter((other, j) => j !== i && rectsIntersect(other, rect));
    if (wordIsVisible(word, rect, others, mask, width, minPixels)) visible.push(i);
  });
  return visible;
}

/**
 * Corre la prueba. Devuelve `{ status: "unavailable" }` si falla una de las
 * cuatro comprobaciones o si falta la parte interna de pdfjs; nunca lanza por
 * eso. Un error del propio dibujo B (plazo, cancelación, canvas) sí se
 * propaga: eso lo decide quien llama, como cualquier fallo de render.
 */
export async function measureTextVisibility(input: TextVisibilityInput): Promise<TextVisibility> {
  const { pageProxy, viewport, scale, drawA, drawB, words } = input;

  // Sin palabras nativas no hay nada que probar ni segundo dibujo: pasan todas (las de OCR).
  if (!words.some((word) => word.source === "pdf")) {
    return { status: "ok", visibleWordIndices: words.map((_word, i) => i) };
  }

  const lists = readOperatorLists(pageProxy);
  if (lists === null) return { status: "unavailable" };
  const text = textOperations();

  // La cuenta de la API pública se pide antes de tocar nada.
  const publicList: unknown = await pageProxy.getOperatorList();
  if (!isOperatorList(publicList)) return { status: "unavailable" };
  const publicTextCount = countTextOperations(publicList.fnArray, text);

  const snapshots: ListSnapshot[] = lists.map((list) => ({
    fnArray: [...list.fnArray],
    argsArray: [...list.argsArray],
  }));
  const textBefore = snapshots.reduce(
    (sum, list) => sum + countTextOperations(list.fnArray, text),
    0,
  );

  let removed = 0;
  for (const list of lists) {
    for (let i = 0; i < list.fnArray.length; i++) {
      const code = list.fnArray[i];
      if (code !== undefined && text.has(code)) {
        list.fnArray[i] = OPS.dependency;
        list.argsArray[i] = [];
        removed += 1;
      }
    }
  }
  if (!filteredListsAreSound(lists, snapshots, removed, textBefore, publicTextCount, text)) {
    return { status: "unavailable" };
  }

  appendSentinel(lists, viewport);
  const drawnB = await drawB();
  if (!sentinelProvesTheFilteredDraw(drawA, drawnB, scale)) return { status: "unavailable" };

  return { status: "ok", visibleWordIndices: testWords(words, drawA, drawnB, scale) };
}

/**
 * La limpieza de la página (ADR-232) después de la prueba, también si falló: sin
 * ella, un preview de la misma página saldría sin texto. Si la parte interna de
 * pdfjs está rota (`unavailable`), la limpieza misma puede fallar: eso no tapa el
 * resultado.
 */
export function releasePageAfterProbe(pageProxy: PDFPageProxy): void {
  try {
    pageProxy.cleanup();
  } catch {
    // Nada que hacer: la página ya está rota.
  }
}
