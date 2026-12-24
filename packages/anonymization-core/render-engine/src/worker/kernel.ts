/**
 * `RenderKernel` — el kernel sin estado por documento que ADR-043 §1 asigna
 * al RenderWorker (salvo los `PDFDocumentProxy` cargados, únicos que
 * sobreviven entre llamadas). Contiene TODO lo que toca pdfjs-dist/canvas:
 * carga/descarga de documentos, rasterización, composición de reemplazos y
 * highlights, y codificación PNG/JPEG.
 *
 * Este archivo lo importan DOS consumidores (mismo código, dos fronteras):
 * - `render.engine.ts` (host, in-process fallback): lo invoca directo desde
 *   el `run()` que pasa a `RenderPool.dispatch` cuando no hay `workerFactory`
 *   real configurada (ADR-035, fallback bit-idéntico).
 * - `worker/entry.ts` (worker real): lo invoca detrás de la mensajería
 *   `postMessage` cuando SÍ hay un Worker de SO real.
 *
 * La clase `RenderEngine` (estado, cache, supersede, subscripciones, eventos)
 * NUNCA importa `pdfjs-dist` fuera de este archivo — es la única frontera del
 * paquete que lo hace, junto con el cast documentado de
 * `renderPageOntoContext` (ADR-031 §4, Code_Standards.md §10).
 *
 * Estado: `documents: Map<string, PDFDocumentProxy>` a nivel de módulo. Para
 * el worker real, esto es literalmente "lo que ese worker tiene cargado". Para
 * el fallback in-process, representa "el único kernel virtual" que corre en
 * el mismo proceso que el host — coherente con que en ese modo no hay
 * paralelismo real de todos modos (un solo hilo de JS).
 *
 * ADR-050 (`LoadDocumentPayload.password`): `kernelLoadDocument` lo pasa a
 * `getDocument({ data, password })` y no lo retiene en ninguna variable de
 * módulo — el único lugar de este archivo donde el password existe es el
 * scope local de esa función, durante esa única llamada. Quien lo retiene
 * para re-primear workers nuevos/reemplazados es el host (`render.engine.ts`,
 * `RetainedDocument.password`), no este kernel (`08_Security_Model.md` §6).
 */

import {
  AnnotationKind,
  CancelledError,
  DEGRADED_FONT_RATIO,
  InvalidInputError,
  REPLACEMENT_FONT_HEIGHT_RATIO,
  rectsOverlap,
  ReplacementMode,
  sharesVerticalBand,
  type Annotation,
  type BoundingBox,
  type EncodedPageImage,
  type LoadDocumentPayload,
  type MarkerLegendRow,
  type PreviewCoveredRegion,
  type PreviewInteractionGeometry,
  type PreviewWordPosition,
  type RasterizePagePayload,
  type RenderLegendPageResult,
  type CoverImagePartPayload,
  type CoveredImagePart,
  type RenderLegendPayload,
  type RenderPagePayload,
  type Replacement,
  type TextVisibility,
  type UnloadDocumentPayload,
  type Word,
} from "@anonly/shared";
import {
  getDocument,
  type PageViewport,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";

import { RenderFailedError, RenderPageFailedError, RenderTimeoutError } from "../render.errors.js";

import {
  measureTextVisibility,
  releasePageAfterProbe,
  type DrawnPixels,
} from "./text-visibility.js";

// §13 casos 3/4/5/6/7/8: colores/estilos de cada modo (Contracts.md no expone
// `EntityType` en `Annotation`, así que el highlight usa un único color por
// `AnnotationKind` — ADR-031 §3).
const HIGHLIGHT_COLOR = "#2563eb";
const CONFLICT_COLOR = "#dc2626";
// ADR-058 §7: color de trazo propio para el aviso de degradación — ámbar, a
// propósito distinto del azul de highlight (agrupación) y el rojo de
// conflict (desacuerdo de detección): Degraded señala otra cosa (legibilidad
// del reemplazo pintado), no conviene que se confunda visualmente con esas
// dos. Decisión de estilo sin impacto de contrato (`Annotation` no expone
// color, ADR-031 §3).
const DEGRADED_COLOR = "#f59e0b";
const REDACT_FILL_COLOR = "#000000";
const REPLACEMENT_BG_COLOR = "#ffffff";
const REPLACEMENT_TEXT_COLOR = "#000000";
const ANNOTATION_LINE_WIDTH = 2;
// ADR-058 §1 (Hito 10.5, PR 1): piso del shrink-to-fit. Ya existía como el
// número mágico `8` dentro de `fontForMode` (Math.max(8, ...)); queda nombrado
// acá porque ahora es también la condición de corte del loop de encogido de
// `fitReplacementFont` — nunca se baja de acá aunque el token siga sin entrar
// (spec Render_Engine.md §13 caso 25).
const REPLACEMENT_MIN_FONT_PX = 8;

// ─── ADR-058 §2, §4, §6 + ADR-210 (Confianza 1.0.x) — repintado de línea: se mueven los píxeles ───
//
// Desde ADR-210 las palabras que siguen al token NO se vuelven a escribir con
// una tipografía deducida (la calibración de ADR-058 §3 y su condición (e) se
// eliminaron): el kernel lee sus píxeles con `getImageData` y los pega, un
// número ENTERO de píxeles a la derecha, con `putImageData`. Conservan su
// letra, su peso, su color y su suavizado porque son los mismos píxeles — en
// un PDF digital y en un escaneo por igual.
//
// Las dos constantes de abajo son heurísticas cuyo VALOR EXACTO el spec
// (`Render_Engine.md` §13 caso 26, ADR-058 §6) describe cualitativamente ("un
// hueco desproporcionado", "se infiere de las posiciones") sin dar el número.
// Se documentan acá (no exportadas: detalle interno del kernel, no contrato).

/**
 * (b) — huecos plausibles. El hueco entre dos palabras consecutivas de la
 * línea (candidata + reemplazo) se compara contra la altura de la mayor de
 * las dos cajas, como proxy del tamaño de fuente: un hueco de más de 4x esa
 * altura excede por mucho el espaciado inter-palabra normal (~0.3-0.5x el
 * tamaño de fuente) y delata una fila de tabla o columnas (celdas separadas
 * por un tabulador o alineación fija), no una línea de cuerpo. El piso
 * negativo tolera el ruido de OCR/el prorrateo de ADR-020 (Contexto §6): las
 * posiciones individuales son aproximadas, así que un leve solape no debería
 * bastar para descartar la línea.
 */
const MAX_LINE_GAP_TO_HEIGHT_RATIO = 4;
const MIN_LINE_GAP_TO_HEIGHT_RATIO = -0.5;

/**
 * (c) — proxy de "alineación a la izquierda". `lineWords` (ADR-058 §5) solo
 * trae palabras a la DERECHA del reemplazo — nunca las anteriores en la
 * misma línea — así que no hay forma de medir la alineación real contra un
 * margen izquierdo conocido (eso exigiría datos que este motor no recibe:
 * `Render_Engine.md` §9 dice explícitamente "no se valida contra Page.words
 * ... el motor confía en la selección host-side"). El proxy que SÍ se puede
 * calcular con lo disponible: cuánto de la página que queda a la derecha del
 * reemplazo ocupa la fila de vecinas (`densidad = tramoUsado / tramoDisponible`,
 * ambos medidos desde `replacement.bbox.x` hasta el margen derecho FÍSICO de
 * la página — sin inventar un margen tipográfico encima). Texto de cuerpo
 * corrido (el reemplazo está en medio o al final de una oración) típicamente
 * continúa hasta cerca del margen físico; un título o valor centrado/alineado
 * a la derecha dentro de una fila corta deja mucho margen físico sin usar.
 * Es conservador por diseño (ADR-058 §6: "cualquier duda cae al fallback") —
 * cae al fallback en más casos de los estrictamente necesarios antes que
 * arriesgar un repintado sobre una línea que no es texto de cuerpo corrido.
 */
const MIN_LINE_DENSITY_RATIO = 0.3;

/** Rectángulo en píxeles ENTEROS del canvas. */
interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Lo que `paintReplacements` ya midió para decidir si el token entra, y que el
 * repintado reutiliza sin volver a medir (ADR-210, «Tamaño de decisión»): la
 * fuente de decisión (familia del modo, tamaño SIN redondear) y el ancho del
 * token en píxeles con ella.
 */
interface RepaintToken {
  readonly font: string;
  readonly widthPx: number;
}

interface LineRepaintPlan {
  /** `ceil(anchoDelToken − anchoDeCaja)`: píxeles enteros, siempre ≥ 1 (el token no entraba). */
  readonly shiftPx: number;
  readonly neighbors: ReadonlyArray<Word>; // ordenadas por x, bbox SIN escalar.
  /** Rectángulo de origen: lo que se lee y se mueve. Nunca entra en la caja del dato. */
  readonly source: PixelRect;
}

/**
 * ADR-058 §6 + ADR-210 — evalúa las condiciones (a) a (e) de activación del
 * repintado y, si TODAS se cumplen, devuelve el plan geométrico (sin tocar el
 * canvas todavía: el muestreo, la lectura y el dibujo viven en `tryRepaintLine`,
 * que sí tiene `context`). Cualquier condición que falle devuelve `undefined` —
 * "cualquier duda cae al fallback" (spec §13 caso 26). La (e) de ADR-058
 * (calibración de tipografía) quedó eliminada por ADR-210; la (e) de hoy es otra:
 * la zona tocada no cruza otro reemplazo (enmienda del 2026-10-07).
 *
 * Las condiciones se evalúan en el espacio SIN escalar de
 * `replacement.bbox`/`Word.bbox` (mismo espacio que `selectLineWords` del
 * façade); solo el desplazamiento y el rectángulo de origen se llevan a píxeles
 * enteros, porque es lo único que se lee y se pega.
 *
 * Guard adicional, no numerado en ADR-058 §6 (que describe una única
 * ocurrencia por línea): `otherReplacements` son el resto de los reemplazos
 * de esta página (todos salvo `replacement`). Tres piezas, no una:
 *
 * 1. Cualquier `lineWord` cuyo bbox se solape con el de OTRO reemplazo se
 *    excluye de las vecinas — nunca se MUEVE el texto ORIGINAL de otra
 *    entidad (eso deshace su anonimización si esa entidad ya se pintó).
 * 2. `nextReplacementBoundaryPt` — si otro reemplazo comparte banda vertical
 *    y está a la derecha de `replacement`, su propio `bbox.x` es un límite
 *    DURO para la selección de vecinas, la densidad (c) y el margen (d):
 *    ninguno de los tres puede cruzar hacia su territorio, sin importar si el
 *    hueco que queda tras filtrar las palabras de esa otra entidad da
 *    "plausible" por (b) — un reemplazo corto (un DNI o teléfono enmascarado
 *    de pocos caracteres) dejaría un hueco perfectamente plausible bajo
 *    `MAX_LINE_GAP_TO_HEIGHT_RATIO`, y sin este límite lo que se tapa y se
 *    pega se pintaría ENCIMA de lo que esa otra entidad ya dibujó, borrándolo
 *    — sin exponer su texto original (eso ya lo evita la pieza 1), pero igual
 *    destruyendo su render. Es **independiente del orden** en que
 *    `paintReplacements` procesa el array: se calcula siempre desde las
 *    posiciones de `otherReplacements`, nunca desde lo que ya esté pintado en
 *    el canvas.
 * 3. Condición (e), después de (d): si la ZONA TOCADA (de `bbox.x` del dato al
 *    extremo derecho de la última vecina más el desplazamiento, sobre la banda
 *    vertical del dato y las vecinas, en puntos y sin redondear) se superpone
 *    —estricto— con la caja de CUALQUIER otro reemplazo, no hay plan. Cubre lo
 *    que las dos piezas anteriores no miran: la pieza 1 filtra palabras que se
 *    superponen con otro reemplazo (no mueve su texto original) y la pieza 2
 *    acota el eje horizontal solo para reemplazos que COMPARTEN banda con el
 *    dato; ninguna mira la altura de la banda. Con una vecina más alta que el
 *    dato, la banda llega a filas de un reemplazo de otro renglón, que no
 *    comparte banda con el dato, y su tinta original se movería fuera de la
 *    caja que la tapa. También retira el repintado cuando otro reemplazo
 *    pisa la propia caja del dato (dos reemplazos superpuestos). No es un
 *    límite de píxeles exacto: la zona se mide sin redondear, y por el
 *    redondeo a enteros del rectángulo real puede quedar, como mucho, una
 *    fila en el borde de dos cajas que se tocan.
 *
 * Las tres piezas son puramente conservadoras (nunca agregan repintado, solo
 * lo retiran o lo acortan) — mismo espíritu que las condiciones del spec:
 * cualquier duda cae al fallback.
 */
function planLineRepaint(
  replacement: Replacement,
  scaledBbox: BoundingBox,
  tokenWidthPx: number,
  lineWords: ReadonlyArray<Word>,
  otherReplacements: ReadonlyArray<Replacement>,
  scale: number,
  pageWidthPx: number,
  pageHeightPx: number,
): LineRepaintPlan | undefined {
  // Límite duro impuesto por el PRÓXIMO reemplazo a la derecha en la misma
  // banda vertical (pieza 2 de arriba). Ausente → +Infinity (no acota nada).
  const nextReplacementBoundaryPt = otherReplacements
    .filter(
      (other) =>
        sharesVerticalBand(other.bbox, replacement.bbox) &&
        other.bbox.x >= replacement.bbox.x + replacement.bbox.width,
    )
    .reduce((closest, other) => Math.min(closest, other.bbox.x), Number.POSITIVE_INFINITY);

  // (a) — al menos una palabra a la derecha del reemplazo, compartiendo banda
  // vertical, sin cruzar hacia el bbox de OTRO reemplazo (pieza 1) ni hacia
  // `nextReplacementBoundaryPt` (pieza 2). El texto rotado 90°/270° no
  // comparte banda (spec §13 caso 27) y se filtra acá mismo, sin código
  // especial.
  const neighbors = lineWords
    .filter(
      (word) =>
        sharesVerticalBand(word.bbox, replacement.bbox) &&
        word.bbox.x >= replacement.bbox.x + replacement.bbox.width &&
        word.bbox.x < nextReplacementBoundaryPt &&
        !otherReplacements.some((other) => rectsOverlap(word.bbox, other.bbox)),
    )
    .sort((wordA, wordB) => wordA.bbox.x - wordB.bbox.x);
  const firstNeighbor = neighbors[0];
  if (firstNeighbor === undefined) return undefined;

  // (b) — huecos plausibles entre palabras consecutivas (reemplazo incluido).
  let previous: BoundingBox = replacement.bbox;
  for (const neighbor of neighbors) {
    const gap = neighbor.bbox.x - (previous.x + previous.width);
    const refHeight = Math.max(previous.height, neighbor.bbox.height);
    if (
      gap > MAX_LINE_GAP_TO_HEIGHT_RATIO * refHeight ||
      gap < MIN_LINE_GAP_TO_HEIGHT_RATIO * refHeight
    ) {
      return undefined;
    }
    previous = neighbor.bbox;
  }

  const lastNeighbor = neighbors[neighbors.length - 1];
  if (lastNeighbor === undefined) return undefined; // defensivo; neighbors.length > 0 ya lo garantiza.

  // (c) — proxy de alineación izquierda (ver comentario de MIN_LINE_DENSITY_RATIO),
  // medido contra el límite derecho EFECTIVO: el menor entre el margen físico
  // de la página y `nextReplacementBoundaryPt` (pieza 2 — nunca el margen
  // físico solo, si hay otra entidad más cerca).
  const pageWidthPt = pageWidthPx / scale;
  const effectiveRightLimitPt = Math.min(pageWidthPt, nextReplacementBoundaryPt);
  const runStart = replacement.bbox.x;
  const runEnd = lastNeighbor.bbox.x + lastNeighbor.bbox.width;
  const available = effectiveRightLimitPt - runStart;
  if (available <= 0) return undefined;
  if ((runEnd - runStart) / available < MIN_LINE_DENSITY_RATIO) return undefined;

  // ADR-210 — desplazamiento ENTERO: pegar en una posición fraccionaria
  // interpolaría los píxeles y dejarían de ser los originales. El caller sólo
  // repinta cuando el token NO entra en su caja (`tokenWidthPx > anchoDeCaja`),
  // así que `deltaPx > 0` y el desplazamiento es siempre ≥ 1.
  const shiftPx = Math.ceil(tokenWidthPx - scaledBbox.width);

  // Rectángulo de origen, en píxeles enteros. Izquierda: nunca a la izquierda
  // del borde derecho de la caja del dato (ADR-210 §5) — ningún píxel del dato
  // original viaja con el renglón; lo que queda entre el dato y la primera
  // vecina se tapa, no se mueve. Derecha: el fin de la corrida. Arriba/abajo:
  // la banda del renglón (envolvente vertical de la caja del dato y de las
  // vecinas), `floor` arriba y `ceil` abajo.
  const sourceLeftPx = Math.ceil(
    Math.max(firstNeighbor.bbox.x, replacement.bbox.x + replacement.bbox.width) * scale,
  );
  const sourceRightPx = Math.ceil(runEnd * scale);

  // (d) — el desplazamiento ENTERO cabe antes del límite derecho EFECTIVO
  // (margen físico de la página, o el próximo reemplazo a la derecha si está
  // más cerca — pieza 2): nunca cruza hacia el territorio de otra entidad, sin
  // importar si el hueco calculado en (b) dio "plausible". El extremo derecho
  // de la corrida se lleva a píxeles con el mismo `ceil` del rectángulo de
  // origen, así que lo que se pega nunca sobrepasa el límite.
  if (sourceRightPx + shiftPx > effectiveRightLimitPt * scale) return undefined;

  const allBoxes = [replacement.bbox, ...neighbors.map((word) => word.bbox)];
  const bandTopPt = Math.min(...allBoxes.map((box) => box.y));
  const bandBottomPt = Math.max(...allBoxes.map((box) => box.y + box.height));

  // (e) — ADR-210, enmienda del 2026-10-07: la zona que el repintado borra y
  // pega no puede cruzar la caja de OTRO reemplazo. La banda es la envolvente
  // vertical del dato y de las vecinas: con una vecina más alta que el dato
  // puede alcanzar filas de un reemplazo de otro renglón, y esas filas de
  // tinta original se moverían fuera de la caja que las tapa. Se mide en
  // puntos y SIN redondear (de `bbox.x` del dato al extremo derecho de la
  // última vecina más el desplazamiento entero llevado a puntos), con la
  // superposición estricta de `rectsOverlap`: tocarse por el borde no cuenta.
  // Se evalúa después de (d), y falla igual que las demás: al encogido.
  const touchedZone: BoundingBox = {
    x: replacement.bbox.x,
    y: bandTopPt,
    width: runEnd + shiftPx / scale - replacement.bbox.x,
    height: bandBottomPt - bandTopPt,
  };
  if (otherReplacements.some((other) => rectsOverlap(touchedZone, other.bbox))) return undefined;

  const bandTopPx = Math.floor(bandTopPt * scale);
  const bandBottomPx = Math.ceil(bandBottomPt * scale);

  // Recortado a los límites del canvas (que es entero: el tamaño del
  // `OffscreenCanvas` trunca el del viewport). Sin área → no hay repintado.
  const left = Math.max(0, sourceLeftPx);
  const top = Math.max(0, bandTopPx);
  const right = Math.min(Math.floor(pageWidthPx), sourceRightPx);
  const bottom = Math.min(Math.floor(pageHeightPx), bandBottomPx);
  if (right <= left || bottom <= top) return undefined;

  return {
    shiftPx,
    neighbors,
    source: { x: left, y: top, width: right - left, height: bottom - top },
  };
}

/**
 * ADR-058 §4 — muestrea, sobre el bbox ESCALADO de la palabra original y
 * ANTES de tapar nada: la tinta (píxel más oscuro dentro de la caja) y el
 * fondo (color dominante del borde/anillo exterior de la caja). Aproximación
 * deliberada de "área del glifo" (no hay máscara de glifo disponible, solo
 * el bbox de la palabra completa) — spec Render_Engine.md §6.
 */
function sampleInkAndBackground(
  context: OffscreenCanvasRenderingContext2D,
  scaledBbox: BoundingBox,
): { readonly ink: string; readonly background: string } {
  const x = Math.max(0, Math.round(scaledBbox.x));
  const y = Math.max(0, Math.round(scaledBbox.y));
  const width = Math.max(1, Math.round(scaledBbox.width));
  const height = Math.max(1, Math.round(scaledBbox.height));
  const { data } = context.getImageData(x, y, width, height);

  let ink = { r: 0, g: 0, b: 0 };
  let darkestLuminance = Number.POSITIVE_INFINITY;
  const borderCounts = new Map<string, { count: number; r: number; g: number; b: number }>();

  for (let py = 0; py < height; py += 1) {
    for (let px = 0; px < width; px += 1) {
      const idx = (py * width + px) * 4;
      const r = data[idx] ?? 0;
      const g = data[idx + 1] ?? 0;
      const b = data[idx + 2] ?? 0;
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luminance < darkestLuminance) {
        darkestLuminance = luminance;
        ink = { r, g, b };
      }
      if (px === 0 || py === 0 || px === width - 1 || py === height - 1) {
        const key = `${r},${g},${b}`;
        const entry = borderCounts.get(key);
        if (entry === undefined) borderCounts.set(key, { count: 1, r, g, b });
        else entry.count += 1;
      }
    }
  }

  let background = { r: 255, g: 255, b: 255 };
  let bestCount = -1;
  for (const entry of borderCounts.values()) {
    if (entry.count > bestCount) {
      bestCount = entry.count;
      background = { r: entry.r, g: entry.g, b: entry.b };
    }
  }

  return {
    ink: `rgb(${ink.r}, ${ink.g}, ${ink.b})`,
    background: `rgb(${background.r}, ${background.g}, ${background.b})`,
  };
}

/**
 * ADR-058 §2 + ADR-210 — si `planLineRepaint` aprueba las condiciones (a) a
 * (e), ejecuta el repintado **moviendo píxeles**. El orden de las operaciones
 * es normativo (`Render_Engine.md`, enmienda ADR-210) y la lectura va ANTES de
 * tapar, porque tapar destruye lo que hay que mover:
 *
 * 1. muestrear tinta y fondo sobre la caja del dato (ADR-058 §4);
 * 2. leer con `getImageData` el rectángulo de origen;
 * 3. tapar con el fondo muestreado desde `bbox.x` hasta la derecha del
 *    rectángulo de origen más el desplazamiento, sobre la misma banda entera;
 * 4. pegar con `putImageData` lo leído, corrido el desplazamiento entero hacia
 *    la derecha y sin cambio vertical (ni `drawImage` ni posición fraccionaria:
 *    los píxeles movidos tienen que ser los leídos);
 * 5. dibujar el token con la tinta muestreada, en `bbox.x`, alineado a la
 *    izquierda y centrado en vertical, con la familia de su modo a su tamaño de
 *    decisión (sin redondear) y `maxWidth` = su ancho medido.
 *
 * Reposicionamiento, no re-maquetado (ADR-058, Contexto §6): el desplazamiento
 * es uniforme, así que las posiciones relativas —y el texto justificado— se
 * conservan. Devuelve `true` si pintó (el caller no debe caer al
 * shrink-to-fit) o `false` si alguna condición falló (el caller cae al camino
 * existente de PR1, sin error ni warning).
 */
function tryRepaintLine(
  context: OffscreenCanvasRenderingContext2D,
  replacement: Replacement,
  scaledBbox: BoundingBox,
  token: RepaintToken,
  lineWords: ReadonlyArray<Word>,
  otherReplacements: ReadonlyArray<Replacement>,
  scale: number,
  pageWidthPx: number,
  pageHeightPx: number,
  interaction?: InteractionGeometryCollector,
): boolean {
  const plan = planLineRepaint(
    replacement,
    scaledBbox,
    token.widthPx,
    lineWords,
    otherReplacements,
    scale,
    pageWidthPx,
    pageHeightPx,
  );
  if (plan === undefined) return false;
  const { source, shiftPx } = plan;

  // 1. §4: muestreo ANTES de tapar nada, una sola vez por línea repintada.
  const { ink, background } = sampleInkAndBackground(context, scaledBbox);

  // 2. Lectura del rectángulo de origen, también antes de tapar.
  const movedPixels = context.getImageData(source.x, source.y, source.width, source.height);

  // 3. Tapado: de `bbox.x` a la derecha del origen más el desplazamiento.
  context.fillStyle = background;
  context.fillRect(
    scaledBbox.x,
    source.y,
    source.x + source.width + shiftPx - scaledBbox.x,
    source.height,
  );

  // 4. Pegado: los mismos píxeles, `shiftPx` enteros a la derecha.
  context.putImageData(movedPixels, source.x + shiftPx, source.y);

  // 5. El token, anclado a la izquierda en `bbox.x` (no centrado). `maxWidth`
  // es redundante por construcción —es el ancho medido a esa misma fuente—:
  // red de seguridad, mismo espíritu que la de ADR-058 §1.
  context.fillStyle = ink;
  context.font = token.font;
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.fillText(
    replacement.replacementValue,
    scaledBbox.x,
    scaledBbox.y + scaledBbox.height / 2,
    token.widthPx,
  );

  if (interaction !== undefined) {
    const metrics = context.measureText(replacement.replacementValue);
    interaction.coveredRegions.push({
      occurrenceId: replacement.occurrenceId,
      sourceBbox: replacement.bbox,
      bbox: {
        x: scaledBbox.x / scale,
        y: (scaledBbox.y + scaledBbox.height / 2 - metrics.actualBoundingBoxAscent) / scale,
        width: metrics.width / scale,
        height: (metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) / scale,
        ...(replacement.bbox.rotation !== undefined ? { rotation: replacement.bbox.rotation } : {}),
      },
    });
    // ADR-210 / ADR-204: cada vecina conserva su tamaño y se corre el MISMO
    // desplazamiento entero que sus píxeles. `shiftPx ≥ 1`, así que siempre se
    // desplazó.
    for (const neighbor of plan.neighbors) {
      interaction.wordPositions.set(interactionBboxKey(neighbor.bbox), {
        sourceBbox: neighbor.bbox,
        bbox: { ...neighbor.bbox, x: neighbor.bbox.x + shiftPx / scale },
      });
    }
  }

  return true;
}

interface InteractionGeometryCollector {
  readonly wordPositions: Map<string, PreviewWordPosition>;
  readonly coveredRegions: PreviewCoveredRegion[];
}

function interactionBboxKey(bbox: BoundingBox): string {
  return `${bbox.x},${bbox.y},${bbox.width},${bbox.height},${bbox.rotation ?? 0}`;
}

/**
 * Prefijos first-party de los assets de pdfjs-dist que sirve la app bajo
 * `/pdfjs/` (ADR-053 §3/§4, copiados de `node_modules` en `predev`/`prebuild`
 * de `apps/react-client` — PR B1 de ADR-053 §9). Constantes de módulo, NO un
 * campo de `EngineConfig` (mismo patrón que `NER_LOCAL_MODEL_PATH`/
 * `NER_WASM_PATH` en `ner-engine/src/worker/kernel.ts`): `public/` se copia
 * verbatim, sin hashear, así que pdfjs-dist resuelve estos 169 archivos por
 * nombre contra un prefijo estable — no hace falta que el Core los conozca
 * por config.
 */
const RENDER_PDFJS_CMAP_URL = "/pdfjs/cmaps/";
const RENDER_PDFJS_STANDARD_FONT_DATA_URL = "/pdfjs/standard_fonts/";

/** `PDFDocumentProxy` cargados por este kernel, indexados por `documentId`. */
const documents = new Map<string, PDFDocumentProxy>();

/**
 * `CMapReaderFactory` propia para `getDocument()` (ADR-053 §2, trampa 2 de
 * Contexto §6): pdf.js instancia la CLASE que se le pasa en
 * `CMapReaderFactory` — nunca una instancia —, así que esto es exactamente lo
 * que necesita, ni más ni menos. Usa `fetch()` pelado: a diferencia de
 * `DOMCMapReaderFactory` de pdf.js (no exportada por el paquete, por eso no se
 * extiende — solo se implementa su forma), NUNCA referencia `document`, que
 * no existe dentro de un Worker. Contrato (ADR-053 §2, verificado contra
 * `pdfjs-dist@4.10.38/build/pdf.mjs` líneas 6032-6060, `BaseCMapReaderFactory`):
 * constructor `{ baseUrl, isCompressed }`, `fetch({ name })` ->
 * `{ cMapData: Uint8Array, isCompressed }`, URL = `baseUrl + name +
 * (isCompressed ? ".bcmap" : "")`.
 */
export class RenderKernelCMapReaderFactory {
  private readonly baseUrl: string;
  private readonly isCompressed: boolean;

  constructor(params: { readonly baseUrl: string; readonly isCompressed: boolean }) {
    this.baseUrl = params.baseUrl;
    this.isCompressed = params.isCompressed;
  }

  async fetch(params: {
    readonly name: string;
  }): Promise<{ readonly cMapData: Uint8Array; readonly isCompressed: boolean }> {
    const url = `${this.baseUrl}${params.name}${this.isCompressed ? ".bcmap" : ""}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`No se pudo cargar el CMap en ${url} (status ${response.status}).`);
    }
    const buffer = await response.arrayBuffer();
    return { cMapData: new Uint8Array(buffer), isCompressed: this.isCompressed };
  }
}

/**
 * `CanvasFactory` propia para `getDocument()` — **la tercera trampa de la
 * misma familia** que las dos factories de acá arriba, y la que faltaba.
 *
 * pdf.js pide canvas auxiliares a esta factory cuando una página los necesita:
 * grupos de transparencia, soft masks, patrones de mosaico y fuentes Type3.
 * Sin pasarla, cae a su `DOMCanvasFactory`, que hace
 * `document.createElement("canvas")` — y **dentro de un Worker `document` no
 * existe**. El error que sale de ahí es
 * `Cannot read properties of undefined (reading 'createElement')`, envuelto en
 * `RENDER_PAGE_FAILED`.
 *
 * **Por qué no se había visto**: una página que solo dibuja texto y vectores
 * nunca pide un canvas auxiliar, así que los fixtures del repo —todos
 * generados con `pdf-lib`, texto plano— renderizan bien. Un PDF real que pasó
 * por un convertidor sí los pide, y ahí **fallan todas sus páginas**: el visor
 * queda gris de punta a punta. Reproducido con un expediente de 50 páginas.
 *
 * Contrato (`pdfjs-dist@4.10.38/build/pdf.mjs` líneas 5969-6009,
 * `BaseCanvasFactory`): pdf.js instancia la CLASE, `create(w, h)` devuelve
 * `{ canvas, context }`, `reset` redimensiona y `destroy` libera. Se
 * implementa su forma en vez de extenderla porque `BaseCanvasFactory` no está
 * exportada por el paquete — mismo criterio que las otras dos factories.
 */
export class RenderKernelCanvasFactory {
  create(
    width: number,
    height: number,
  ): { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D } {
    if (width <= 0 || height <= 0) {
      throw new Error("Tamaño de canvas inválido.");
    }
    // No reusa `createCanvas` del kernel: ese helper pide `documentId` y
    // `pageIndex` para el contexto del error, y una factory que pdf.js
    // instancia por documento no los tiene. La guarda de §13 caso 14 se
    // repite acá, que es más barato que arrastrar dos parámetros muertos.
    if (typeof OffscreenCanvas === "undefined") {
      throw new Error("OffscreenCanvas no disponible en este entorno.");
    }
    const canvas = new OffscreenCanvas(width, height);
    // `willReadFrequently`: pdf.js lee de vuelta estos canvas auxiliares para
    // componer (soft masks sobre todo). Sin el flag, el navegador los sube a
    // GPU y cada lectura fuerza una bajada.
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new Error("No se pudo obtener un contexto 2D del canvas auxiliar.");
    }
    return { canvas, context };
  }

  reset(canvasAndContext: { canvas: OffscreenCanvas | null }, width: number, height: number): void {
    if (!canvasAndContext.canvas) {
      throw new Error("Canvas auxiliar no especificado.");
    }
    if (width <= 0 || height <= 0) {
      throw new Error("Tamaño de canvas inválido.");
    }
    canvasAndContext.canvas.width = width;
    canvasAndContext.canvas.height = height;
  }

  destroy(canvasAndContext: {
    canvas: OffscreenCanvas | null;
    context: OffscreenCanvasRenderingContext2D | null;
  }): void {
    if (!canvasAndContext.canvas) {
      throw new Error("Canvas auxiliar no especificado.");
    }
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

/**
 * `StandardFontDataFactory` propia para `getDocument()` (ADR-053 §2, misma
 * trampa 2 que la factory de arriba): reemplaza a `DOMStandardFontDataFactory`
 * de pdf.js, que toca `document.baseURI` en su primer fetch. Contrato
 * (ADR-053 §2, verificado contra `pdf.mjs` líneas 6407-6431,
 * `BaseStandardFontDataFactory`): constructor `{ baseUrl }`, `fetch({
 * filename })` -> `Uint8Array`, URL = `baseUrl + filename`.
 */
export class RenderKernelStandardFontDataFactory {
  private readonly baseUrl: string;

  constructor(params: { readonly baseUrl: string }) {
    this.baseUrl = params.baseUrl;
  }

  async fetch(params: { readonly filename: string }): Promise<Uint8Array> {
    const url = `${this.baseUrl}${params.filename}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `No se pudo cargar la fuente estándar en ${url} (status ${response.status}).`,
      );
    }
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }
}

function scaleBbox(bbox: BoundingBox, scale: number): BoundingBox {
  return {
    x: bbox.x * scale,
    y: bbox.y * scale,
    width: bbox.width * scale,
    height: bbox.height * scale,
  };
}

/**
 * El tamaño con el que se ARRANCA a dibujar: entero (los tamaños de fuente se
 * eligen en píxeles enteros) y acotado por abajo, porque por debajo de cierto
 * tamaño el texto ya no es texto.
 *
 * `minFontPx` es parámetro y no la constante directa por ADR-086 §2(b): el
 * piso es un límite de legibilidad **en píxeles de pantalla**, así que escala
 * igual que todo lo demás que el kernel dibuja. Un preview a escala 2 que
 * frenara en los mismos 8 px que uno a escala 1 estaría aplicando dos umbrales
 * visuales distintos a la misma decisión.
 */
function replacementFontSize(boxHeight: number, minFontPx: number): number {
  return Math.max(minFontPx, Math.round(boxHeight * REPLACEMENT_FONT_HEIGHT_RATIO));
}

/**
 * ADR-210 — el «tamaño de decisión»: el tamaño de DIBUJO de siempre (con el
 * piso escalado de ADR-086 §2(b)) **sin el redondeo a píxeles enteros**.
 *
 * Con él se decide si el token «entra» y se mide su ancho para el repintado de
 * línea. Redondear primero hacía que la decisión dependiera de la escala de
 * render: el mismo renglón repintaba al 100 % y no al 130 %, porque `Math.round`
 * cae de un lado u otro según cuánto valga `boxHeight × ratio` en esa escala.
 * Sin redondeo es exactamente proporcional a la escala, igual que la referencia
 * de ADR-086 §2(a) (y, a diferencia de ella, conserva el piso: es un tamaño con
 * el que se DIBUJA, no uno contra el que sólo se mide).
 *
 * El bucle de encogido de `fitReplacementFontSized` sigue arrancando desde el
 * tamaño REDONDEADO (`replacementFontSize`): es el camino de siempre y no
 * cambia ni un byte.
 */
function replacementDecisionSize(boxHeight: number, minFontPx: number): number {
  return Math.max(minFontPx, boxHeight * REPLACEMENT_FONT_HEIGHT_RATIO);
}

/**
 * El tamaño de REFERENCIA: el que la caja pediría si el ancho no fuera
 * problema. **Nunca se dibuja** — solo se mide contra él.
 *
 * Por eso no lleva piso ni redondeo (ADR-086 §2(a)), a diferencia de
 * `replacementFontSize`. El piso existe para no dibujar texto ilegible, y acá
 * no se dibuja nada; tenerlo era lo que hacía que la referencia mintiera
 * ("lo natural acá son 8 px" cuando la caja pedía 8,4) y, como el piso es
 * absoluto y `boxHeight` escala, lo que rompía la invariancia de escala que
 * ADR-058 §7 daba por sentada. Sin piso y sin `Math.round`, la referencia es
 * exactamente proporcional a la caja y el veredicto sale idéntico a cualquier
 * escala.
 */
function naturalReferenceSize(boxHeight: number): number {
  return boxHeight * REPLACEMENT_FONT_HEIGHT_RATIO;
}

function replacementFontFamily(mode: ReplacementMode): string {
  return mode === ReplacementMode.Placeholder ? "monospace, sans-serif" : "sans-serif";
}

function buildReplacementFont(size: number, family: string): string {
  return `${size}px ${family}`;
}

/**
 * ADR-058 §1 (Hito 10.5, PR 1) — la garantía dura del ADR, la única de sus
 * cuatro piezas que no es "calidad" (spec Render_Engine.md §2): `paintReplacements`
 * derivaba el tamaño de fuente solo de `bbox.height` y llamaba `fillText` sin
 * `maxWidth`, con el texto centrado — un token más ancho que su caja se
 * derramaba hacia los dos lados, encima de palabras del original dibujadas
 * debajo (ADR-058, Contexto §1). Esta función mide con `measureWidth` (que en
 * producción es `context.measureText`, ver `paintReplacements` abajo) y
 * encoge el tamaño de fuente hasta que `text` entra en `availableWidth`, sin
 * bajar nunca de `REPLACEMENT_MIN_FONT_PX`. Si el token ya entraba al tamaño
 * inicial, el loop no itera ni una vez y el resultado es exactamente el que
 * producía la fórmula anterior — no-regresión bit a bit (ADR-058 §1: "si el
 * token entra, no se toca nada").
 *
 * `measureWidth` desacopla la medición real de canvas (que exige
 * `context.font` seteado antes de medir) de esta función, que queda pura y
 * testeable con cualquier función de medición determinista, sin necesitar un
 * `OffscreenCanvas`. Exportada para test directo (`kernel.test.ts`) — no
 * forma parte del `index.ts` público del paquete, mismo patrón que el resto
 * de las funciones exportadas de este archivo (ADR-043 §2).
 */
/** Resultado de `fitReplacementFontSized`: el font string con el que se dibuja, los dos tamaños, y el veredicto de legibilidad de ADR-086. */
export interface FittedReplacementFont {
  readonly font: string;
  /** Referencia, nunca dibujada: `boxHeight × REPLACEMENT_FONT_HEIGHT_RATIO`, exacto (ADR-086 §2a). */
  readonly naturalSizePx: number;
  /** El que se dibuja: entero y acotado por el piso escalado. */
  readonly finalSizePx: number;
  /**
   * ADR-086 §1 — `anchoDisponible / anchoNatural`, acotado a 1. **Es el
   * veredicto**: se compara contra `DEGRADED_FONT_RATIO`.
   *
   * Mide la compresión TOTAL, no una tercera cosa además del encogido de
   * fuente. El producto de las dos compresiones —vertical (`final/natural`) y
   * horizontal (el aplastado de `fillText(..., maxWidth)`)— se simplifica a
   * esto, porque el tamaño final se cancela:
   *
   * ```
   * (final/natural) × (anchoDisp / (final × k)) = anchoDisp / (natural × k)
   * ```
   *
   * Con `measureText` real la cancelación es aproximada en vez de exacta, por
   * dos motivos: las métricas no son perfectamente lineales en el tamaño (por
   * hinting, y `naturalWidth` se mide a un tamaño FRACCIONARIO, que es donde
   * esa cuantización es peor), y el aplastado horizontal no es una propiedad
   * de la fuente sino una **elección del navegador** — el spec de HTML le
   * permite satisfacer `maxWidth` comprimiendo los glifos o sustituyendo por
   * una variante condensada. La formulación por anchos es la primaria y la del
   * producto solo explica de dónde sale; y las dos cosas suben la apuesta del
   * gate visual de ADR-086 §4, no la bajan.
   *
   * El `Math.min(1, …)` acota el caso en que el texto entra con holgura: ahí
   * la compresión horizontal real es 1 y el producto verdadero sería
   * `final/natural`, algo menor que este cociente. La discrepancia está acotada
   * por un escalón de fuente (el bucle baja de a 1 px) y va en la dirección
   * conservadora que ADR-086 §3 declara: ante la duda, no se marca.
   */
  readonly widthRatio: number;
}

/**
 * Núcleo real del shrink-to-fit. Devuelve el font con el que se dibuja, el
 * tamaño de REFERENCIA (`naturalReferenceSize(boxHeight)`, que nunca se
 * dibuja), el FINAL (tras encoger o no) y el **veredicto de legibilidad**.
 *
 * Desde ADR-086 el veredicto es `widthRatio` —la razón de anchos— y no el
 * cociente de tamaños que pedía ADR-058 §7: aquél medía el encogido vertical
 * de la fuente, que en una caja de cuerpo de texto no puede ocurrir porque los
 * dos términos chocaban contra el mismo piso. Sigue siendo una razón y no un
 * tamaño absoluto (Contracts.md §6), que es el principio que no cambió.
 *
 * `minFontPx` acota el bucle y es parámetro porque escala con el render
 * (ADR-086 §2b). `fitReplacementFont` (abajo) sigue devolviendo solo el string
 * de fuente sobre el mismo cálculo: ningún call site ni test de PR1 cambia.
 */
export function fitReplacementFontSized(
  measureWidth: (font: string, text: string) => number,
  text: string,
  mode: ReplacementMode,
  boxHeight: number,
  availableWidth: number,
  minFontPx: number = REPLACEMENT_MIN_FONT_PX,
): FittedReplacementFont {
  const family = replacementFontFamily(mode);

  // El veredicto se calcula sobre la REFERENCIA y es independiente de dónde
  // termine el bucle: cuánto más angosto que su ancho natural quedó el texto
  // (ADR-086 §1). Un ancho natural de 0 —texto vacío— no puede degradar nada,
  // y además haría una división por cero.
  const naturalSizePx = naturalReferenceSize(boxHeight);
  const naturalWidth = measureWidth(buildReplacementFont(naturalSizePx, family), text);
  const widthRatio = naturalWidth > 0 ? Math.min(1, availableWidth / naturalWidth) : 1;

  let size = replacementFontSize(boxHeight, minFontPx);
  let font = buildReplacementFont(size, family);

  while (measureWidth(font, text) > availableWidth && size > minFontPx) {
    size -= 1;
    font = buildReplacementFont(size, family);
  }

  return { font, naturalSizePx, finalSizePx: size, widthRatio };
}

export function fitReplacementFont(
  measureWidth: (font: string, text: string) => number,
  text: string,
  mode: ReplacementMode,
  boxHeight: number,
  availableWidth: number,
): string {
  return fitReplacementFontSized(measureWidth, text, mode, boxHeight, availableWidth).font;
}

/**
 * `RenderingCancelledException` de pdfjs: el render de una página se descartó
 * porque llegó otro más nuevo para la misma página.
 *
 * Se reconoce por `name` y no por el texto del mensaje —"Rendering cancelled,
 * page N"— porque el mensaje es de la librería y puede cambiar entre
 * versiones sin aviso; `name` es parte de su API pública.
 */
function isRenderingCancelled(err: unknown): boolean {
  return err instanceof Error && err.name === "RenderingCancelledException";
}

/**
 * **Una cancelación no es una falla, y confundirlas le miente al usuario.**
 *
 * pdfjs cancela el render en vuelo de una página cuando llega uno más nuevo
 * para esa misma página — al hacer zoom, al cambiar el tamaño de la ventana, o
 * al conmutar Original ↔ Anonimizado. Es el camino normal: la vista previa se
 * dibuja igual, con el pedido nuevo.
 *
 * Hasta ADR-133 eso se envolvía en `RenderPageFailedError`, la pool lo emitía
 * como `WORKER_JOB_FAILED`, y el cliente levantaba el aviso "No se pudo
 * generar la vista previa de algunas páginas" — un susto por una operación
 * que salió bien. Medido el 2026-09-04 en el contenedor de escritorio: la
 * página 0 lo disparaba en cada importación.
 *
 * `CancelledError` es el tipo correcto y la pool ya lo distingue: lo re-lanza
 * sin emitir `WORKER_JOB_FAILED` (`worker-pool.ts`), así que la cancelación
 * deja de contarse como fallo sin tocar el cliente ni el contrato de eventos.
 */
export function toPageFailure(
  documentId: string,
  pageIndex: number,
  err: unknown,
): RenderPageFailedError | RenderTimeoutError | CancelledError {
  if (err instanceof RenderPageFailedError || err instanceof RenderTimeoutError) return err;
  if (err instanceof CancelledError || isRenderingCancelled(err)) return new CancelledError();
  const reason = err instanceof Error ? err.message : String(err);
  return new RenderPageFailedError(documentId, pageIndex, reason);
}

/**
 * Callback de logging opcional (spec §13 caso 14: "mostrar warning" cuando
 * `OffscreenCanvas` no está disponible). El kernel no tiene acceso a
 * `ctx.logger` (no es un `EngineContext` completo, ADR-043 §2) — el host
 * (`render.engine.ts`) lo cablea a `ctx.logger.warn` para el fallback
 * in-process; el worker real (`worker/entry.ts`) no lo cablea (sin bus/logger
 * puente, ver su nota de cabecera) — gap conocido, no bloqueante: en ese modo
 * el render igual falla con `RenderPageFailedError`, solo sin el warning
 * diagnóstico adicional.
 */
export type KernelWarnLogger = (message: string, meta: Readonly<Record<string, unknown>>) => void;

function createCanvas(
  documentId: string,
  pageIndex: number,
  width: number,
  height: number,
  onWarn?: KernelWarnLogger,
): OffscreenCanvas {
  // §13 caso 14: v1.0 puede requerir OffscreenCanvas.
  if (typeof OffscreenCanvas === "undefined") {
    onWarn?.(
      "OffscreenCanvas no disponible en este entorno; Render Engine v1.0 lo requiere (spec §13 caso 14).",
      {
        documentId,
        pageIndex,
      },
    );
    throw new RenderPageFailedError(
      documentId,
      pageIndex,
      "OffscreenCanvas no disponible en este entorno.",
    );
  }
  return new OffscreenCanvas(width, height);
}

/**
 * Suelta los píxeles sin esperar al recolector: un lienzo grande vive en la
 * memoria de la placa de video, que el recolector no ve (ADR-261 §1).
 */
function releaseCanvas(canvas: OffscreenCanvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

function get2dContext(
  canvas: OffscreenCanvas,
  documentId: string,
  pageIndex: number,
): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new RenderPageFailedError(
      documentId,
      pageIndex,
      "No se pudo obtener un contexto 2D de OffscreenCanvas.",
    );
  }
  return context;
}

async function renderPageOntoContext(
  pageProxy: PDFPageProxy,
  context: OffscreenCanvasRenderingContext2D,
  viewport: PageViewport,
  documentId: string,
  pageIndex: number,
  timeoutMs: number,
): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new RenderTimeoutError(documentId, pageIndex, timeoutMs));
    }, timeoutMs);
  });

  try {
    /*
     * pdfjs-dist@4.x tipa `PDFPageProxy.render({ canvasContext })` como
     * `CanvasRenderingContext2D` (contexto de un <canvas> de DOM), pero en
     * runtime pdf.js acepta cualquier contexto de canvas 2D válido —
     * incluido `OffscreenCanvasRenderingContext2D`, exactamente lo que exige
     * Render_Engine.md §1 y 05_Worker_Architecture.md §7.4 (OffscreenCanvas +
     * pdfjs-dist; fe de erratas ADR-030 §5, antes decía "pdf-lib"). El `.d.ts`
     * de la librería no refleja ese soporte (gap de tipos conocido, no
     * corregible sin tocar el paquete). Único `as unknown as` de este
     * paquete (ADR-031 §4, Code_Standards.md §10) — relocalizado acá desde
     * `render.engine.ts` por ADR-043 (el kernel es ahora quien invoca pdfjs).
     */
    await Promise.race([
      pageProxy.render({
        canvasContext: context as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise,
      timeoutPromise,
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

/**
 * ADR-066 §7 — ángulo de `context.rotate()` para `bbox.rotation: 90 | 270`.
 * `rotation` sale de `atan2(dir.y, dir.x)` sobre la matriz de PDF.js en
 * espacio de usuario (Y hacia arriba, CCW positivo —
 * `pdf-engine/src/pdf.engine.ts#deriveRotation`, ADR-063 §1). El canvas
 * dibuja en espacio página (Y hacia abajo, origen arriba-izquierda — el mismo
 * que `bbox.x`/`bbox.y`), donde `context.rotate()` es horario para ángulos
 * positivos. La conversión entre los dos espacios invierte la componente Y de
 * cualquier vector (la misma reflexión que ya aplica `pageHeight - yMax` al
 * bbox, `pdf.engine.ts`), lo que invierte el sentido de giro observado:
 * `rotation: 90` (el texto avanza hacia +Y en espacio PDF) resulta en un
 * avance hacia arriba en el canvas, `context.rotate(-π/2)`; `rotation: 270`
 * es el espejo, `+π/2`.
 */
const CANVAS_ROTATION_RADIANS: Readonly<Record<90 | 270, number>> = {
  90: -Math.PI / 2,
  270: Math.PI / 2,
};

/**
 * ADR-074 §4/§5 — expande un `Replacement` con `fragments` en N **unidades de
 * pintado**, cada una un `Replacement` de un solo rectángulo (`bbox` =
 * fragmento, sin `fragments`): el bucle de `paintReplacements` no se entera
 * de que existe la fragmentación, recibe exactamente lo que siempre asumió.
 *
 * Una unidad **primaria** —el fragmento más ancho, empate → el primero en
 * orden de lectura (ADR-074 §5; los fragmentos ya vienen ordenados así,
 * `mapSpanToWords`)— conserva `replacementValue` y pasa por el camino
 * completo de siempre. Las N-1 restantes son de **solo tapado**:
 * `replacementValue: ""`, la señal que `paintReplacements` usa para tapar el
 * fondo y cortar ahí mismo — sin `fillText`, sin fitting, sin veredicto de
 * degradación (no puede degradar lo que no dibuja). En `redact`, el bucle ya
 * ignora `replacementValue` (fill negro sin texto, primera rama de
 * `paintReplacements`), así que las N unidades se comportan igual sin
 * ninguna distinción primaria/secundaria.
 *
 * Sin `fragments` (el caso normal, ~99% de las ocurrencias): una sola unidad,
 * el `Replacement` original sin tocar — no-regresión bit a bit.
 */
function expandReplacementToUnits(replacement: Replacement): ReadonlyArray<Replacement> {
  const { fragments, ...withoutFragments } = replacement;
  if (fragments === undefined) return [replacement];

  let widestIndex = 0;
  for (let i = 1; i < fragments.length; i++) {
    const current = fragments[i];
    const widest = fragments[widestIndex];
    if (current !== undefined && widest !== undefined && current.width > widest.width) {
      widestIndex = i;
    }
  }

  return fragments.map((fragment, i) => ({
    ...withoutFragments,
    bbox: fragment,
    ...(i === widestIndex ? {} : { replacementValue: "" }),
  }));
}

/**
 * Pinta los reemplazos y devuelve las anotaciones `Degraded` (ADR-058 §7) que
 * detectó al hacerlo: una por cada reemplazo cuyo shrink-to-fit (§1) lo dejó
 * por debajo de `DEGRADED_FONT_RATIO`. Sintetizadas acá mismo (no en
 * `kernelRenderPage`) porque es este loop el único lugar que tiene, a la vez,
 * el `Replacement` original y el resultado del encogido — separarlo exigiría
 * repetir la misma iteración o transportar el resultado por otro lado.
 *
 * ADR-066 §7: cuando `bbox.rotation` es `90`/`270`, el eje que hace de "ancho
 * disponible" para el shrink-to-fit y el token se intercambian —mide contra
 * el lado largo (`bbox.height` en una franja vertical), el tamaño de fuente
 * sale del lado corto— y el token se dibuja rotado, centrado en la caja.
 * `180` cae al camino sin intercambiar ejes (la caja es la misma que en 0°,
 * rotarlo lo dejaría cabeza abajo). Sin `rotation`, ningún byte de este loop
 * cambia respecto de antes de ADR-066 (no-regresión).
 */
function paintReplacements(
  context: OffscreenCanvasRenderingContext2D,
  replacements: ReadonlyArray<Replacement>,
  lineWords: ReadonlyArray<Word>,
  scale: number,
  pageWidthPx: number,
  pageHeightPx: number,
  abortSignal: AbortSignal,
  documentId: string,
  interaction?: InteractionGeometryCollector,
): ReadonlyArray<Annotation> {
  const measureWidth = (font: string, text: string): number => {
    context.font = font;
    return context.measureText(text).width;
  };
  const degraded: Annotation[] = [];
  // ADR-074 §4: unidades de pintado, no `Replacement[]` — cada fragmento de
  // cada reemplazo es un rectángulo independiente para el resto del bucle,
  // INCLUIDO `otherReplacements` más abajo (caso 33: los fragmentos vecinos,
  // propios o ajenos, se ven como reemplazos independientes).
  const units = replacements.flatMap(expandReplacementToUnits);

  for (const replacement of units) {
    if (abortSignal.aborted) throw new CancelledError(documentId);
    const bbox = scaleBbox(replacement.bbox, scale);

    if (replacement.mode === ReplacementMode.Redact) {
      // §13 caso 3: fill opaco negro, sin texto.
      context.fillStyle = REDACT_FILL_COLOR;
      context.fillRect(bbox.x, bbox.y, bbox.width, bbox.height);
      interaction?.coveredRegions.push({
        occurrenceId: replacement.occurrenceId,
        sourceBbox: replacement.bbox,
        bbox: replacement.bbox,
      });
      continue;
    }

    // ADR-066 §7: `90`/`270` intercambian qué eje escalado es "tamaño de
    // fuente" y cuál es "largo disponible" — `180`/ausente usan bbox.height/
    // bbox.width tal cual (no-regresión). `sidewaysRotation` (en vez de un
    // booleano) es lo que deja a TS angostar el tipo de `rotation` a `90|270`
    // dentro del branch de dibujo rotado, sin `as`.
    const rotation = replacement.bbox.rotation;
    const sidewaysRotation: 90 | 270 | undefined =
      rotation === 90 || rotation === 270 ? rotation : undefined;
    const fontSizeAxisPx = sidewaysRotation !== undefined ? bbox.width : bbox.height;
    const availableLengthPx = sidewaysRotation !== undefined ? bbox.height : bbox.width;

    // ADR-058 §2 + ADR-210: punto de decisión. Si el token entra a su TAMAÑO DE
    // DECISIÓN (el de dibujo, sin redondear: `replacementDecisionSize`) en el
    // largo disponible, camino actual sin cambios — ni un byte distinto de
    // antes (no-regresión, "line repaint does not trigger when the token
    // fits"). Si no entra, se intenta el repintado de línea (condiciones (a) a
    // (e) de §6); si `tryRepaintLine` devuelve `false` (alguna condición no se
    // cumple, o `lineWords` vino ausente/sin vecinas útiles), se cae al
    // shrink-to-fit ya existente de PR1 — sin error, sin warning (spec §9:
    // "ausentes nunca es un error"). El repintado de línea queda **fuera de
    // alcance para texto rotado** (ADR-066 §7, caso 27 de Render_Engine.md §13
    // no cambia): `sidewaysRotation !== undefined` salta directo al
    // shrink-to-fit, nunca llama a `tryRepaintLine`.
    //
    // **Acá va el tamaño de DIBUJO, no la referencia de ADR-086 §2(a)**, y es
    // deliberado — se intentó al revés y estaba mal. `fitsNaturally` es la
    // condición de activación del repintado, no un veredicto: pregunta "¿hace
    // falta repintar la línea, o el token se dibuja sin problema?". Para que esa
    // respuesta signifique algo tiene que medir contra el tamaño con el que se
    // va a dibujar, piso escalado incluido: con una caja de 8 pt a `fullScale`
    // la referencia da 11,65 px y el dibujo arranca en 16,64 —el piso
    // escalado—, así que un token podía declararse "entra", saltear el
    // repintado, dibujarse a 16,64 y ser aplastado por `maxWidth` igual. La
    // referencia de §2(a) es para MEDIR el veredicto (`widthRatio`, adentro de
    // `fitReplacementFontSized`) y solo para eso.
    //
    // ADR-210: lo único que cambia es que ese tamaño ya NO se redondea a píxeles
    // enteros — era lo que hacía que la decisión dependiera de la escala — y que
    // el ancho medido acá es el mismo que usa el repintado para su
    // desplazamiento, así que se mide una sola vez.
    const decisionFont = buildReplacementFont(
      replacementDecisionSize(fontSizeAxisPx, REPLACEMENT_MIN_FONT_PX * scale),
      replacementFontFamily(replacement.mode),
    );
    const tokenWidthPx = measureWidth(decisionFont, replacement.replacementValue);
    const fitsNaturally = tokenWidthPx <= availableLengthPx;

    if (!fitsNaturally && sidewaysRotation === undefined) {
      // Guard defensivo (ver doc de `planLineRepaint`): el resto de las
      // unidades de esta página nunca se pisan por el repintado de esta —
      // incluidos los fragmentos hermanos de este mismo Replacement (ADR-074
      // §4, caso 33), que ya vienen aparte en `units`.
      const otherReplacements = units.filter((other) => other !== replacement);
      const repainted = tryRepaintLine(
        context,
        replacement,
        bbox,
        { font: decisionFont, widthPx: tokenWidthPx },
        lineWords,
        otherReplacements,
        scale,
        pageWidthPx,
        pageHeightPx,
        interaction,
      );
      if (repainted) continue;
    }

    // §13 casos 4/5/6 (mask/placeholder/synthetic): fondo + texto centrado,
    // encogido para entrar en el largo disponible (ADR-058 §1: shrink-to-fit,
    // piso REPLACEMENT_MIN_FONT_PX). `maxWidth` en `fillText` es la red de
    // seguridad final para cuando ni el piso alcanza (caso 25 del spec). Es
    // el mismo bloque de siempre: cuando `fitsNaturally` es `true`,
    // `fitReplacementFont` no itera ni una vez y produce el mismo resultado
    // de antes de ADR-058 §2-§6 (no-regresión bit a bit).
    context.fillStyle = REPLACEMENT_BG_COLOR;
    context.fillRect(bbox.x, bbox.y, bbox.width, bbox.height);

    // ADR-074 §4: unidad de "solo tapado" — un fragmento que no es el
    // primario (`expandReplacementToUnits` le vacía `replacementValue`). El
    // fondo ya se tapó arriba; sin texto que dibujar, tampoco hay fitting ni
    // veredicto de degradación que evaluar (no puede degradar lo que no
    // dibuja), así que corta acá y nunca llega a `fillText`.
    if (replacement.replacementValue === "") {
      interaction?.coveredRegions.push({
        occurrenceId: replacement.occurrenceId,
        sourceBbox: replacement.bbox,
        bbox: replacement.bbox,
      });
      continue;
    }

    context.fillStyle = REPLACEMENT_TEXT_COLOR;
    context.textAlign = "center";
    context.textBaseline = "middle";
    const fitted = fitReplacementFontSized(
      measureWidth,
      replacement.replacementValue,
      replacement.mode,
      fontSizeAxisPx,
      availableLengthPx,
      // ADR-086 §2(b): el piso de dibujo escala con el render.
      REPLACEMENT_MIN_FONT_PX * scale,
    );
    context.font = fitted.font;

    if (sidewaysRotation !== undefined) {
      // ADR-066 §7 (a): rota alrededor del centro de la caja y dibuja
      // centrado en (0,0) — el token queda dentro del rectángulo porque
      // `fitted`/`maxWidth` ya midieron contra `availableLengthPx` (el eje
      // largo, ahora el eje local tras la rotación); misma garantía de
      // ADR-058 §1 (caso 25), con los ejes intercambiados.
      context.save();
      context.translate(bbox.x + bbox.width / 2, bbox.y + bbox.height / 2);
      context.rotate(CANVAS_ROTATION_RADIANS[sidewaysRotation]);
      context.fillText(replacement.replacementValue, 0, 0, availableLengthPx);
      context.restore();
    } else {
      context.fillText(
        replacement.replacementValue,
        bbox.x + bbox.width / 2,
        bbox.y + bbox.height / 2,
        bbox.width,
      );
    }

    if (interaction !== undefined) {
      const metrics = context.measureText(replacement.replacementValue);
      const widthRatio = metrics.width > 0 ? Math.min(1, availableLengthPx / metrics.width) : 1;
      const textWidth = metrics.width * widthRatio;
      const centerX = bbox.x + bbox.width / 2;
      const centerY = bbox.y + bbox.height / 2;
      const localLeft = -textWidth / 2;
      const localRight = textWidth / 2;
      const localTop = -metrics.actualBoundingBoxAscent;
      const localBottom = metrics.actualBoundingBoxDescent;
      const localCorners: ReadonlyArray<readonly [number, number]> = [
        [localLeft, localTop],
        [localRight, localTop],
        [localRight, localBottom],
        [localLeft, localBottom],
      ];
      const angle = sidewaysRotation === undefined ? 0 : CANVAS_ROTATION_RADIANS[sidewaysRotation];
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const corners: Array<[number, number]> = localCorners.map(([x, y]) => {
        return [centerX + cosine * x - sine * y, centerY + sine * x + cosine * y];
      });
      const left = Math.min(...corners.map(([x]) => x));
      const right = Math.max(...corners.map(([x]) => x));
      const top = Math.min(...corners.map(([, y]) => y));
      const bottom = Math.max(...corners.map(([, y]) => y));
      interaction.coveredRegions.push({
        occurrenceId: replacement.occurrenceId,
        sourceBbox: replacement.bbox,
        bbox: {
          x: left / scale,
          y: top / scale,
          width: (right - left) / scale,
          height: (bottom - top) / scale,
          ...(replacement.bbox.rotation !== undefined
            ? { rotation: replacement.bbox.rotation }
            : {}),
        },
      });
    }

    // ADR-086 §1 (reemplaza el criterio de ADR-058 §7/caso 28): la razón, y
    // ahora la de ANCHOS. `widthRatio` compara el ancho disponible contra el
    // que el texto tendría a su tamaño de referencia, así que mide la
    // compresión total —el encogido de fuente y el aplastado horizontal de
    // `fillText(..., maxWidth)` juntos—, no solo la primera.
    //
    // **Errata de ADR-062, que este comentario arrastraba**: decía que el
    // cociente era invariante "sin ningún ajuste adicional". No lo era: el piso
    // de fuente mínima es absoluto y `boxHeight` escala, así que cuando el
    // bucle terminaba por el piso el cociente derivaba con el zoom. La
    // invariancia es exacta recién con ADR-086 §2(a): la referencia va sin piso
    // y sin redondeo, así que es exactamente proporcional a la caja.
    //
    // El piso escalado de §2(b) **no** interviene en el veredicto —`widthRatio`
    // no lo lee en ninguna rama—: eso es del tamaño que se dibuja, no del que
    // se mide.
    if (fitted.widthRatio < DEGRADED_FONT_RATIO) {
      degraded.push({
        id: replacement.occurrenceId,
        groupId: replacement.groupId,
        pageIndex: replacement.pageIndex,
        bbox: replacement.bbox,
        kind: AnnotationKind.Degraded,
      });
    }
  }

  return degraded;
}

function paintAnnotations(
  context: OffscreenCanvasRenderingContext2D,
  annotations: ReadonlyArray<Annotation>,
  scale: number,
  abortSignal: AbortSignal,
  documentId: string,
): void {
  for (const annotation of annotations) {
    if (abortSignal.aborted) throw new CancelledError(documentId);
    // §2/§13 casos 7-8/28: en kind="original" pinta highlight y conflict; en
    // kind="anonymized" (ADR-058 §7) `kernelRenderPage` reusa esta misma
    // función solo para las `Degraded` que detectó `paintReplacements` — un
    // AnnotationKind sin dibujo definido acá simplemente se ignora.
    if (
      annotation.kind !== AnnotationKind.Highlight &&
      annotation.kind !== AnnotationKind.Conflict &&
      annotation.kind !== AnnotationKind.Degraded
    ) {
      continue;
    }
    const bbox = scaleBbox(annotation.bbox, scale);
    context.strokeStyle =
      annotation.kind === AnnotationKind.Conflict
        ? CONFLICT_COLOR
        : annotation.kind === AnnotationKind.Degraded
          ? DEGRADED_COLOR
          : HIGHLIGHT_COLOR;
    context.lineWidth = ANNOTATION_LINE_WIDTH;
    context.strokeRect(bbox.x, bbox.y, bbox.width, bbox.height);
  }
}

/**
 * Codifica `ImageData` a PNG/JPEG vía `OffscreenCanvas.convertToBlob`
 * (ADR-034 §3): "donde vive el canvas" — un `OffscreenCanvas` temporal
 * pintado con `putImageData`.
 */
async function encodeImageData(
  imageData: ImageData,
  imageFormat: "png" | "jpeg",
  quality: number,
  documentId: string,
  pageIndex: number,
  onWarn?: KernelWarnLogger,
): Promise<EncodedPageImage> {
  const canvas = createCanvas(documentId, pageIndex, imageData.width, imageData.height, onWarn);
  const context = get2dContext(canvas, documentId, pageIndex);
  context.putImageData(imageData, 0, 0);

  let blob: Blob;
  try {
    blob = await canvas.convertToBlob({ type: `image/${imageFormat}`, quality });
  } catch (err: unknown) {
    throw toPageFailure(documentId, pageIndex, err);
  } finally {
    releaseCanvas(canvas);
  }
  const bytes = await blob.arrayBuffer();
  return { bytes, format: imageFormat, widthPx: imageData.width, heightPx: imageData.height };
}

/**
 * Codifica un `OffscreenCanvas` ya pintado directo a PNG, sin pasar por
 * `getImageData`/`putImageData` (ADR-158 §1: el kernel ya tiene el canvas en
 * la mano). Mismo manejo de errores que `encodeImageData`: `convertToBlob`
 * puede lanzar (canvas vacío, backend sin soporte de codificación) y eso se
 * mapea a `RenderPageFailedError`/`CancelledError` vía `toPageFailure`.
 */
async function encodeCanvasToPngBytes(
  canvas: OffscreenCanvas,
  documentId: string,
  pageIndex: number,
): Promise<ArrayBuffer> {
  let blob: Blob;
  try {
    blob = await canvas.convertToBlob({ type: "image/png" });
  } catch (err: unknown) {
    throw toPageFailure(documentId, pageIndex, err);
  } finally {
    releaseCanvas(canvas);
  }
  return blob.arrayBuffer();
}

// ─── Puerto interno (ADR-043 §2): las 4 operaciones ───

export async function kernelLoadDocument(
  payload: LoadDocumentPayload,
): Promise<{ readonly pageCount: number }> {
  // ADR-050 §1/§2: `password` opcional — se usa una única vez acá, abajo, y
  // no se guarda en ningún estado del kernel (ni en `documents`, ni en
  // ninguna otra variable de módulo). Una vez que `getDocument` resuelve el
  // `PDFDocumentProxy`, el password ya no se vuelve a necesitar.
  const { documentId, buffer, password } = payload;

  // ADR-030 §1: recarga determinística — destruye el proxy anterior si existía.
  const existing = documents.get(documentId);
  if (existing !== undefined) void existing.destroy();

  let pdfDocument: PDFDocumentProxy;
  try {
    // Regla transversal de 05_Worker_Architecture.md §7 (ADR-053): este
    // kernel corre la capa de display de pdf.js dentro de un Web Worker, sin
    // `document`. Las cinco opciones de abajo + las dos factories propias son
    // SOLIDARIAS — omitir cualquiera rompe el visor entero (ADR-053 Contexto
    // §6):
    //  - disableFontFace: dibuja los glifos como Path2D desde el programa de
    //    fuente embebido en vez de un @font-face registrado en el DOM (que no
    //    existe acá); además viaja en evaluatorOptions y es lo que hace que
    //    pdf.js construya y envíe las siluetas (trampa 3).
    //  - useSystemFonts: false evita el camino loadSystemFont, que sin Font
    //    Loading API llega a un unreachable().
    //  - useWorkerFetch: false EXPLÍCITO (trampa 1): el default de pdf.js
    //    evalúa `document.baseURI` al calcularse — con las URLs de cMap/
    //    standardFont ya pasadas, esa expresión se evalúa completa y tira
    //    ReferenceError dentro del Worker.
    //  - cMapUrl/cMapPacked + standardFontDataUrl: fuentes CID con CMap
    //    predefinido y fuentes no embebidas (standard-14/sustituciones).
    //  - CMapReaderFactory/StandardFontDataFactory propias (trampa 2): las
    //    DOM* de pdf.js tocan document.baseURI en su primer fetch; servir los
    //    assets sin esto no alcanza.
    const loadingTask = getDocument({
      data: buffer,
      password,
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      cMapUrl: RENDER_PDFJS_CMAP_URL,
      cMapPacked: true,
      standardFontDataUrl: RENDER_PDFJS_STANDARD_FONT_DATA_URL,
      CMapReaderFactory: RenderKernelCMapReaderFactory,
      StandardFontDataFactory: RenderKernelStandardFontDataFactory,
      // Sin esto, pdf.js cae a su `DOMCanvasFactory` y toca `document` —
      // que no existe en un Worker. Ver `RenderKernelCanvasFactory`.
      CanvasFactory: RenderKernelCanvasFactory,
    });
    pdfDocument = await loadingTask.promise;
  } catch (err: unknown) {
    // ADR-030 §2: getDocument() fallando acá es excepcional (la etapa 1 ya validó el PDF).
    const reason = err instanceof Error ? err.message : String(err);
    throw new RenderFailedError(documentId, reason);
  }

  documents.set(documentId, pdfDocument);
  return { pageCount: pdfDocument.numPages };
}

export function kernelUnloadDocument(payload: UnloadDocumentPayload): Promise<void> {
  const existing = documents.get(payload.documentId);
  if (existing === undefined) return Promise.resolve(); // ADR-030 §1/§3: no-op idempotente.
  documents.delete(payload.documentId);
  void existing.destroy();
  return Promise.resolve();
}

export interface KernelRenderOptions {
  readonly jpegQuality: number;
  readonly timeoutMs: number;
  readonly abortSignal: AbortSignal;
  readonly onWarn?: KernelWarnLogger;
}

export interface KernelRenderResult {
  /**
   * ADR-156: presente solo en `mode: "full"`. En `mode: "preview"` el kernel
   * ya no lo incluye en el resultado que cruza el `postMessage` — el ahorro
   * no es dejar de guardarlo (eso lo resuelve el host, `InternalCacheEntry`),
   * es dejar de materializar la copia completa del RGBA (hasta ~32 MB por
   * página a `MAX_RENDER_SCALE`) en el proceso host para algo que ningún
   * consumidor lee. `getImageData()` sigue corriendo igual en los dos modos
   * —hace falta para producir `encoded`—, lo que cambia es si el resultado
   * ya construido se **incluye** en lo que se devuelve.
   */
  readonly imageData?: ImageData;
  /**
   * ADR-062 §1: las anotaciones `Degraded` de ESTE render. El kernel ya las
   * calculaba para decidir si pintar el recuadro de aviso en el preview; lo
   * que faltaba era **devolverlas**, que es el único camino por el que el
   * veredicto sale de este motor.
   *
   * Siempre presente (array vacío si no hay ninguna) y siempre calculado, en
   * los dos modos: el cociente `finalSize/naturalSize` es invariante a la
   * escala por diseño (ADR-058 §7), así que preview y export coinciden
   * siempre sobre si hay que avisar. Vacío también para `kind: "original"`,
   * que no pinta reemplazos.
   */
  readonly degraded: ReadonlyArray<Annotation>;
  /** Sparse interaction geometry produced during anonymized preview painting. */
  readonly interactionGeometry?: PreviewInteractionGeometry;
  // Siempre presente (a diferencia de `RenderPageOutput.encoded`, público y
  // opcional según `mode` — Render_Engine.md §10): el host decide si lo
  // expone según `mode === "full"`, y reusa este mismo valor para el blob de
  // `PREVIEW_UPDATED` en `mode: "preview"` sin re-codificar ni tocar
  // OffscreenCanvas fuera del kernel (ver `render.engine.ts#emitPreviewUpdated`).
  readonly encoded: EncodedPageImage;
  /**
   * ADR-244 §3: la prueba de visibilidad del mismo trabajo. Presente si y solo si
   * el payload trajo `visibilityWords` (solo `anonymized` + `full`).
   */
  readonly textVisibility?: TextVisibility;
}

/**
 * `RenderPagePayload` construido por el host con `scale`/`imageFormat` ya
 * resueltos (nunca `undefined` en la práctica: `render.engine.ts` aplica los
 * defaults de `previewScale`/`fullScale`/formato antes de despachar) —
 * defensivamente se toleran acá también por si algún día un caller directo al
 * kernel omite alguno.
 */
export async function kernelRenderPage(
  payload: RenderPagePayload,
  opts: KernelRenderOptions,
): Promise<KernelRenderResult> {
  const { documentId, pageIndex, kind, mode } = payload;
  const pdfDocument = documents.get(documentId);
  if (pdfDocument === undefined) {
    throw new InvalidInputError(
      `Documento ${documentId} no está cargado en el kernel de Render (ADR-030).`,
      { documentId },
    );
  }
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pdfDocument.numPages) {
    throw new InvalidInputError(
      `pageIndex ${pageIndex} fuera de rango para documento con ${pdfDocument.numPages} páginas.`,
      { documentId, pageIndex, pageCount: pdfDocument.numPages },
    );
  }

  const replacements = payload.replacements ?? [];
  const annotations = payload.annotations ?? [];
  const scale = payload.scale ?? 1;
  if (
    payload.interactionRevision !== undefined &&
    (!Number.isInteger(payload.interactionRevision) || payload.interactionRevision < 0)
  ) {
    throw new InvalidInputError("interactionRevision debe ser un entero no negativo.", {
      documentId,
      pageIndex,
      interactionRevision: payload.interactionRevision,
    });
  }
  const imageFormat = payload.imageFormat ?? (mode === "preview" ? "png" : "jpeg");
  // ADR-244 §3: la prueba de visibilidad es solo del render del export con texto.
  const visibilityWords = payload.visibilityWords;
  if (visibilityWords !== undefined && (kind !== "anonymized" || mode !== "full")) {
    throw new InvalidInputError(
      'visibilityWords solo se admite con kind: "anonymized" y mode: "full" (ADR-244 §3).',
      { documentId, pageIndex, kind, mode },
    );
  }

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  let pageProxy: PDFPageProxy;
  try {
    pageProxy = await pdfDocument.getPage(pageIndex + 1);
  } catch (err: unknown) {
    throw toPageFailure(documentId, pageIndex, err);
  }

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  const viewport = pageProxy.getViewport({ scale });
  const canvas = createCanvas(documentId, pageIndex, viewport.width, viewport.height, opts.onWarn);
  const context2d = get2dContext(canvas, documentId, pageIndex);

  // ADR-244 §3: con palabras nativas por probar, el dibujo A se guarda **antes** de
  // pintar ningún reemplazo, y la limpieza de la página (ADR-232) espera al
  // segundo dibujo: sacar el texto lo deja la página de pdfjs sin texto hasta
  // el `cleanup()`.
  const probesVisibility =
    visibilityWords !== undefined && visibilityWords.some((word) => word.source === "pdf");
  let drawA: DrawnPixels | undefined;
  // ADR-244 §3, paso 5: con la prueba activa la limpieza va **en todo camino**, también si
  // pintar los reemplazos o codificar la imagen lanza después del dibujo A.
  let probeOpen = false;
  try {
    await renderPageOntoContext(
      pageProxy,
      context2d,
      viewport,
      documentId,
      pageIndex,
      opts.timeoutMs,
    );
    if (probesVisibility) {
      drawA = context2d.getImageData(0, 0, canvas.width, canvas.height);
      probeOpen = true;
    } else if (mode === "full") {
      // ADR-232: solo en `mode: "full"` (export, una vez por página). El preview
      // conserva lo que dibujó para que un zoom o un cambio de vista no vuelva
      // a decodificar la imagen. Después de este punto la función no vuelve a
      // usar `pageProxy` (el viewport ya está calculado).
      pageProxy.cleanup();
    }
  } catch (err: unknown) {
    releaseCanvas(canvas);
    // El render A pudo terminar y `getImageData` fallar: la página igual se limpia.
    if (probesVisibility) releasePageAfterProbe(pageProxy);
    throw toPageFailure(documentId, pageIndex, err);
  }

  try {
    if (opts.abortSignal.aborted) throw new CancelledError(documentId);

    let degradedVerdict: ReadonlyArray<Annotation> = [];
    const interaction =
      mode === "preview" && kind === "anonymized"
        ? {
            wordPositions: new Map<string, PreviewWordPosition>(),
            coveredRegions: [] as PreviewCoveredRegion[],
          }
        : undefined;
    if (kind === "anonymized") {
      // ADR-058 §5: `lineWords` ausente es el caso normal (página donde todo
      // entra a tamaño natural) y nunca un error — se resuelve a `[]`, que hace
      // que `tryRepaintLine` falle la condición (a) para cada reemplazo y el
      // kernel caiga al shrink-to-fit de PR1 sin tocar `getImageData` ni una vez.
      const degraded = paintReplacements(
        context2d,
        replacements,
        payload.lineWords ?? [],
        scale,
        viewport.width,
        viewport.height,
        opts.abortSignal,
        documentId,
        interaction,
      );
      // ADR-058 §7 + nota posterior (ver ADR-058 "Docs actualizados", entrada de
      // repintado preview-only): la anotación Degraded se pinta reutilizando
      // `paintAnnotations`, pero SOLO en `mode: "preview"`. El export es el
      // archivo que un tercero recibe; un recuadro de aviso ahí no tiene ninguna
      // afordancia que lo explique (ADR-062 dejó la marca accionable del árbol
      // fuera de este hito) y queda como ruido visual permanente en el
      // documento final. El veredicto en sí (`degraded`) se sigue calculando
      // igual en los dos modos — es invariante a la escala por diseño (§7) — solo
      // cambia si se pinta.
      if (mode === "preview" && degraded.length > 0) {
        paintAnnotations(context2d, degraded, scale, opts.abortSignal, documentId);
      }
      degradedVerdict = degraded;
    } else {
      paintAnnotations(context2d, annotations, scale, opts.abortSignal, documentId);
    }

    if (opts.abortSignal.aborted) throw new CancelledError(documentId);

    const imageData = context2d.getImageData(0, 0, viewport.width, viewport.height);
    releaseCanvas(canvas);

    // ADR-034 §3 + ADR-043 (relocalizado al kernel): se codifica siempre —
    // tanto `mode: "full"` (para `RenderPageOutput.encoded` público) como
    // `mode: "preview"` (para el blob de `PREVIEW_UPDATED`, que antes de
    // ADR-043 se re-codificaba por fuera, host-side; ahora lo hace el mismo
    // kernel una sola vez). El host decide qué exponer públicamente.
    const encoded = await encodeImageData(
      imageData,
      imageFormat,
      opts.jpegQuality,
      documentId,
      pageIndex,
      opts.onWarn,
    );

    // ADR-244 §3: el segundo dibujo va **después** de codificar la imagen del export, y
    // la limpieza de la página después de él, aunque falle (si no, un preview de la
    // misma página saldría sin texto).
    let textVisibility: TextVisibility | undefined;
    if (visibilityWords !== undefined) {
      if (drawA === undefined) {
        textVisibility = { status: "ok", visibleWordIndices: visibilityWords.map((_word, i) => i) };
      } else {
        try {
          textVisibility = await measureTextVisibility({
            pageProxy,
            viewport,
            scale,
            drawA,
            words: visibilityWords,
            drawB: async (): Promise<DrawnPixels> => {
              const canvasB = createCanvas(
                documentId,
                pageIndex,
                viewport.width,
                viewport.height,
                opts.onWarn,
              );
              try {
                const contextB = get2dContext(canvasB, documentId, pageIndex);
                await renderPageOntoContext(
                  pageProxy,
                  contextB,
                  viewport,
                  documentId,
                  pageIndex,
                  opts.timeoutMs,
                );
                return contextB.getImageData(0, 0, canvasB.width, canvasB.height);
              } finally {
                releaseCanvas(canvasB);
              }
            },
          });
        } catch (err: unknown) {
          throw toPageFailure(documentId, pageIndex, err);
        } finally {
          releasePageAfterProbe(pageProxy);
          probeOpen = false;
        }
      }
    }

    // ADR-156 §2: `imageData` solo cruza el postMessage en `mode: "full"` — es
    // exactamente el ahorro del ADR (no materializar en el host una copia que
    // nadie lee en preview). `getImageData()` de arriba ya corrió en los dos
    // modos, sin condicional: hace falta igual para producir `encoded`.
    const interactionGeometry =
      interaction === undefined
        ? undefined
        : {
            revision: payload.interactionRevision ?? 0,
            scale,
            wordPositions: [...interaction.wordPositions.values()],
            coveredRegions: interaction.coveredRegions,
          };
    return mode === "full"
      ? {
          imageData,
          encoded,
          degraded: degradedVerdict,
          ...(textVisibility !== undefined ? { textVisibility } : {}),
        }
      : {
          encoded,
          degraded: degradedVerdict,
          ...(interactionGeometry !== undefined ? { interactionGeometry } : {}),
        };
  } finally {
    // También si el dibujo falla o se cancela (ADR-261 §1).
    releaseCanvas(canvas);
    if (probeOpen) releasePageAfterProbe(pageProxy);
  }
}

export interface KernelRasterizeOptions {
  readonly timeoutMs: number;
  readonly abortSignal: AbortSignal;
  readonly onWarn?: KernelWarnLogger;
}

/**
 * ADR-065 §5 / `Render_Engine.md` §13 caso 30 — clampea `region` (puntos de
 * página) a los límites de la página ya convertidos a píxeles por `scale`.
 * Redondea cada BORDE (no cada dimensión) para que el recorte quede alineado
 * a píxel entero sin el sesgo de redondear ancho y alto por separado. Lanza
 * `InvalidInputError` si el área resultante es cero o negativa — mismo
 * patrón que el guard existente de `scale <= 0`.
 */
function clampRegionToViewportPx(
  region: BoundingBox,
  scale: number,
  viewportWidthPx: number,
  viewportHeightPx: number,
  documentId: string,
  pageIndex: number,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const left = Math.round(Math.max(0, region.x * scale));
  const top = Math.round(Math.max(0, region.y * scale));
  const right = Math.round(Math.min(viewportWidthPx, (region.x + region.width) * scale));
  const bottom = Math.round(Math.min(viewportHeightPx, (region.y + region.height) * scale));
  const width = right - left;
  const height = bottom - top;

  if (!(width > 0) || !(height > 0)) {
    throw new InvalidInputError(
      "region clampeada a los límites de la página quedó con área cero o negativa (ADR-065 §5).",
      { documentId, pageIndex, region, scale, viewportWidthPx, viewportHeightPx },
    );
  }

  return { x: left, y: top, width, height };
}

/**
 * Rasterización pura sin reemplazos ni highlights (ADR-034 §1). `region`
 * opcional (ADR-065 §5): ausente reproduce el comportamiento previo bit a
 * bit (rama `else` sin tocar); presente, el kernel clampea a los límites de
 * la página ANTES de rasterizar (evita pagar el costo de
 * `renderPageOntoContext` sobre una región inválida) y devuelve únicamente el
 * recorte, ya codificado.
 *
 * ADR-158 §1: devuelve `EncodedPageImage` (PNG, sin pérdida — nunca JPEG,
 * este método alimenta el reconocimiento de OCR) en vez de `ImageData`: es
 * lo que cruza el boundary del worker. Sin `region`, el canvas recién
 * pintado se codifica DIRECTO con `convertToBlob` — el kernel ya lo tiene en
 * la mano, así que no hace falta el round-trip `getImageData`+`putImageData`
 * que exigiría reusar `encodeImageData` sobre un `ImageData` ya extraído.
 * Con `region`, ese round-trip es inevitable —`convertToBlob` no recorta—
 * así que el recorte se extrae con `getImageData` y se codifica con
 * `encodeImageData`, igual que hacía con la página entera antes de este ADR.
 */
export async function kernelRasterizePage(
  payload: RasterizePagePayload,
  opts: KernelRasterizeOptions,
): Promise<EncodedPageImage> {
  const { documentId, pageIndex, scale, region } = payload;
  const pdfDocument = documents.get(documentId);
  if (pdfDocument === undefined) {
    throw new InvalidInputError(
      `Documento ${documentId} no está cargado en el kernel de Render (ADR-030, ADR-034 §1).`,
      { documentId },
    );
  }
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pdfDocument.numPages) {
    throw new InvalidInputError(
      `pageIndex ${pageIndex} fuera de rango para documento con ${pdfDocument.numPages} páginas.`,
      { documentId, pageIndex, pageCount: pdfDocument.numPages },
    );
  }

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  let pageProxy: PDFPageProxy;
  try {
    pageProxy = await pdfDocument.getPage(pageIndex + 1);
  } catch (err: unknown) {
    throw toPageFailure(documentId, pageIndex, err);
  }

  if (opts.abortSignal.aborted) throw new CancelledError(documentId);

  const viewport = pageProxy.getViewport({ scale });
  const cropRect =
    region !== undefined
      ? clampRegionToViewportPx(
          region,
          scale,
          viewport.width,
          viewport.height,
          documentId,
          pageIndex,
        )
      : undefined;

  const canvas = createCanvas(documentId, pageIndex, viewport.width, viewport.height, opts.onWarn);
  try {
    const context2d = get2dContext(canvas, documentId, pageIndex);

    try {
      await renderPageOntoContext(
        pageProxy,
        context2d,
        viewport,
        documentId,
        pageIndex,
        opts.timeoutMs,
      );
      // ADR-232: pdf.js deja en `pageProxy.objs` las imágenes decodificadas para
      // dibujar, y `PDFDocumentProxy` retiene la página hasta `destroy()`. Se
      // sueltan apenas el dibujo terminó, antes de recortar o codificar. Si el
      // render falla o se cancela no se llega acá. No se vuelve a usar
      // `pageProxy` después (viewport y `cropRect` ya están calculados).
      pageProxy.cleanup();
    } catch (err: unknown) {
      throw toPageFailure(documentId, pageIndex, err);
    }

    if (opts.abortSignal.aborted) throw new CancelledError(documentId);

    if (cropRect !== undefined) {
      // `convertToBlob` no recorta: para el recorte no hay forma de evitar
      // extraer el `ImageData` del rectángulo y codificarlo aparte.
      const cropped = context2d.getImageData(
        cropRect.x,
        cropRect.y,
        cropRect.width,
        cropRect.height,
      );
      return encodeImageData(cropped, "png", 1, documentId, pageIndex, opts.onWarn);
    }

    // ADR-158 §1: sin `region`, el canvas ya tiene el ráster completo — se
    // codifica directo, sin reconstruir un segundo canvas vía `encodeImageData`.
    // `canvas.width`/`canvas.height` (no `viewport.width`/`viewport.height`,
    // que pdfjs puede devolver fraccionario) son los píxeles enteros que el
    // PNG codificado realmente tiene.
    const { width: widthPx, height: heightPx } = canvas;
    const bytes = await encodeCanvasToPngBytes(canvas, documentId, pageIndex);
    return { bytes, format: "png", widthPx, heightPx };
  } finally {
    // También si el dibujo falla o se cancela (ADR-261 §1).
    releaseCanvas(canvas);
  }
}

// ─── ADR-059 §5 (Hito 10.5, PR 7) — página de leyenda del export ───
//
// `createCanvas`/`get2dContext`/`encodeImageData`/`toPageFailure` (arriba)
// están tipados para pedir `documentId`/`pageIndex` porque el resto del
// kernel sí los tiene. `renderLegendPage` no tiene ninguno de los dos — no
// corresponde a ninguna página de ningún PDF (spec §13 caso 29) — así que se
// les pasa un rótulo sintético fijo, usado únicamente en mensajes de
// diagnóstico (nunca contenido del documento, Code_Standards.md §9). Reusar
// estos tres helpers tal cual, en vez de duplicarlos sin `documentId`/
// `pageIndex`, es lo que mantiene a esta operación con el mismo
// comportamiento de errores (OffscreenCanvas no disponible, `convertToBlob`
// falla) que el resto del kernel.
const LEGEND_DOCUMENT_LABEL = "(legend)";
const LEGEND_PAGE_LABEL = -1;

// Layout (ADR-059 §5, Render_Engine.md §6/§13 casos 29 y 40): tabla a `y`
// incremental con columnas a `x` fijas, **con salto de línea dentro de cada
// celda**, paginada por job desde `startRow` (ADR-219 §6). El
// espaciado/tipografía exactos no están en el spec ("decisión de estilo
// visual, sin spec pixel-perfect"): título en negrita, tres columnas fijas en
// el mismo orden que el ejemplo de ADR-059 §2 (prefixes, tipo, conteo),
// fuente sans-serif genérica — igual criterio que `replacementFontFamily` (el
// kernel corre con `disableFontFace: true`, ADR-053: solo hay familias
// genéricas disponibles).
//
// El salto de línea NO es cosmético (corregido 2026-08-19): la celda de
// prefijos crece con la escalera de abreviaturas (ADR-057, 3 niveles) por las
// variantes de género (ADR-060), así que un tipo `Person` puede acumular hasta
// 9 prefijos distintos — `"HOMB, PRS, MUJ, HOMBRE, HOM, MUJER"` medido en un
// export real. Escrito en una sola línea, ese texto **se superpone con la
// columna del nombre del tipo** y la referencia queda ilegible justo donde
// tiene que explicar qué significa cada marcador.
const LEGEND_MARGIN_PT = 40;
const LEGEND_TITLE_FONT = "bold 16px sans-serif";
const LEGEND_ROW_FONT = "12px sans-serif";
const LEGEND_TITLE_TO_TABLE_GAP_PT = 30;
/** Alto de línea del título, si se envuelve en una página angosta. */
const LEGEND_TITLE_LINE_HEIGHT_PT = 20;
const LEGEND_ROW_HEIGHT_PT = 20;
const LEGEND_TEXT_COLOR = "#000000";
const LEGEND_BACKGROUND_COLOR = "#ffffff";
const LEGEND_TITLE_TEXT = "Anonimizado con Anonly — Referencia de marcadores";
/**
 * Offsets de columna como **fracción del ancho útil**, no en puntos
 * absolutos. La leyenda se dibuja sobre una página del tamaño del documento
 * (`legendPageWidthPt` = ancho de la primera página), así que constantes
 * absolutas tuneadas para A4 (0/220/420 pt) ponían la tercera columna
 * **fuera de la página** en cualquier documento más angosto que ~520 pt.
 *
 * Los valores conservan el layout de A4: con 595 pt de ancho (útil 515) dan
 * 0 / 221 / 417 pt, a un punto de los offsets absolutos anteriores.
 */
const LEGEND_COLUMN_FRACTIONS: Readonly<{
  readonly prefixes: number;
  readonly typeName: number;
  readonly countLabel: number;
}> = { prefixes: 0, typeName: 0.43, countLabel: 0.81 };
/** Aire entre el final de una celda y el principio de la siguiente columna. */
const LEGEND_COLUMN_GUTTER_PT = 12;
/** Alto de cada línea DENTRO de una celda con varias líneas. */
const LEGEND_LINE_HEIGHT_PT = 15;

/**
 * Corte greedy por palabras contra el ancho disponible de la celda, midiendo
 * con `measureText` (el mismo mecanismo con el que `paintReplacements` decide
 * si un token entra en su línea, ADR-058 §1).
 *
 * Una palabra más ancha que la celda entera se deja sola en su línea y se
 * desborda: partirla por caracteres haría ilegible un prefijo, que es
 * justamente lo que la leyenda tiene que poder leerse. No ocurre con los
 * datos reales — el prefijo más largo es `"ORGANIZACION,"`, muy por debajo de
 * los 208 pt de la primera columna.
 */
function wrapCellText(
  context: OffscreenCanvasRenderingContext2D,
  text: string,
  maxWidthPt: number,
): ReadonlyArray<string> {
  const words = text.split(" ").filter((word) => word.length > 0);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (current.length > 0 && context.measureText(candidate).width > maxWidthPt) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

function paintLegendTable(
  context: OffscreenCanvasRenderingContext2D,
  rows: ReadonlyArray<MarkerLegendRow>,
  startRow: number,
  pageWidthPt: number,
  pageHeightPt: number,
): number {
  context.fillStyle = LEGEND_BACKGROUND_COLOR;
  context.fillRect(0, 0, pageWidthPt, pageHeightPt);

  context.textAlign = "left";
  context.textBaseline = "top";
  context.fillStyle = LEGEND_TEXT_COLOR;

  const usableWidthPt = Math.max(0, pageWidthPt - LEGEND_MARGIN_PT * 2);

  // El título también se envuelve: son 48 caracteres a 16 px, así que en un
  // documento más angosto que ~520 pt se salía de la página por la derecha.
  context.font = LEGEND_TITLE_FONT;
  const titleLines = wrapCellText(context, LEGEND_TITLE_TEXT, usableWidthPt);
  let titleY = LEGEND_MARGIN_PT;
  for (const line of titleLines) {
    context.fillText(line, LEGEND_MARGIN_PT, titleY);
    titleY += LEGEND_TITLE_LINE_HEIGHT_PT;
  }

  context.font = LEGEND_ROW_FONT;

  // Ancho de cada celda: hasta donde empieza la columna siguiente, menos el
  // gutter. La última llega hasta el margen derecho de la página.
  const offsets = {
    prefixes: usableWidthPt * LEGEND_COLUMN_FRACTIONS.prefixes,
    typeName: usableWidthPt * LEGEND_COLUMN_FRACTIONS.typeName,
    countLabel: usableWidthPt * LEGEND_COLUMN_FRACTIONS.countLabel,
  };
  const columnWidths = {
    prefixes: offsets.typeName - offsets.prefixes,
    typeName: offsets.countLabel - offsets.typeName,
    countLabel: usableWidthPt - offsets.countLabel,
  };

  const bottomLimitPt = pageHeightPt - LEGEND_MARGIN_PT;
  // La tabla arranca bajo la ÚLTIMA línea del título, no bajo la primera.
  let y = titleY - LEGEND_TITLE_LINE_HEIGHT_PT + LEGEND_TITLE_TO_TABLE_GAP_PT;

  let rowsDrawn = 0;
  for (const row of rows.slice(startRow)) {
    const cells = [
      { text: row.prefixes, offset: offsets.prefixes, width: columnWidths.prefixes },
      { text: row.typeName, offset: offsets.typeName, width: columnWidths.typeName },
      {
        text: row.countLabel,
        offset: offsets.countLabel,
        width: columnWidths.countLabel,
        // Última columna: no se le descuenta gutter — no hay columna
        // siguiente con la que chocar, el margen derecho ya es el aire.
        isLast: true,
      },
    ].map((cell) => ({
      ...cell,
      lines: wrapCellText(
        context,
        cell.text,
        Math.max(0, cell.width - ("isLast" in cell ? 0 : LEGEND_COLUMN_GUTTER_PT)),
      ),
    }));

    const rowLines = Math.max(...cells.map((cell) => cell.lines.length));
    const rowHeightPt = Math.max(LEGEND_ROW_HEIGHT_PT, rowLines * LEGEND_LINE_HEIGHT_PT);

    // Paginación (ADR-219 §6): la fila que no entra entera abre la página
    // siguiente, así que se corta acá y el host sigue desde `startRow +
    // rowsDrawn`. Una página dibuja siempre al menos una fila: una más alta
    // que la página entera va sola y se recorta contra el borde del canvas, y
    // la que sigue arranca la página siguiente. Sin esta excepción el host no
    // avanzaría nunca.
    if (rowsDrawn > 0 && y + rowHeightPt > bottomLimitPt) break;

    for (const cell of cells) {
      let lineY = y;
      for (const line of cell.lines) {
        context.fillText(line, LEGEND_MARGIN_PT + cell.offset, lineY);
        lineY += LEGEND_LINE_HEIGHT_PT;
      }
    }
    y += rowHeightPt;
    rowsDrawn += 1;
  }
  return rowsDrawn;
}

export interface KernelRenderLegendOptions {
  readonly jpegQuality: number;
  readonly onWarn?: KernelWarnLogger;
}

/**
 * `renderLegendPage` (ADR-059 §5): dibujo puro sobre un `OffscreenCanvas` en
 * blanco del tamaño pedido — sin `pageProxy`, sin pdfjs, y por eso sin
 * `AbortSignal`/timeout en sus opciones (a diferencia de
 * `kernelRenderPage`/`kernelRasterizePage`): no hay ningún await largo
 * comparable a `pageProxy.render()` que cancelar a mitad de camino, es una
 * operación de dibujo síncrona seguida de un único `convertToBlob`
 * (`encodeImageData`, ya usado por el resto del kernel).
 */
export async function kernelRenderLegendPage(
  payload: RenderLegendPayload,
  opts: KernelRenderLegendOptions,
): Promise<RenderLegendPageResult> {
  const { rows, startRow, pageWidthPt, pageHeightPt } = payload;
  // Default "png" (no está en el spec, que no expone `imageFormat` en la
  // firma pública §6): es texto sobre fondo blanco, sin degradado ni foto —
  // el caso exacto para el que PNG sin pérdida es la elección barata, mismo
  // criterio que el default de "preview" en `kernelRenderPage`.
  const imageFormat = payload.imageFormat ?? "png";

  const canvas = createCanvas(
    LEGEND_DOCUMENT_LABEL,
    LEGEND_PAGE_LABEL,
    pageWidthPt,
    pageHeightPt,
    opts.onWarn,
  );
  let rowsDrawn: number;
  let imageData: ImageData;
  try {
    const context = get2dContext(canvas, LEGEND_DOCUMENT_LABEL, LEGEND_PAGE_LABEL);
    rowsDrawn = paintLegendTable(context, rows, startRow, pageWidthPt, pageHeightPt);
    imageData = context.getImageData(0, 0, pageWidthPt, pageHeightPt);
  } finally {
    releaseCanvas(canvas);
  }
  const image = await encodeImageData(
    imageData,
    imageFormat,
    opts.jpegQuality,
    LEGEND_DOCUMENT_LABEL,
    LEGEND_PAGE_LABEL,
    opts.onWarn,
  );
  return { image, rowsDrawn };
}

const COVER_DOCUMENT_LABEL = "image-part";
const COVER_JPEG_QUALITY = 0.92;

/**
 * `coverImagePart` (ADR-243 §9, punto 4): tapa una parte de imagen de un Word
 * con el mismo kernel que pinta los reemplazos de una página. Sin documento,
 * sin pdfjs, sin cache y sin eventos (mismo perfil que `kernelRenderLegendPage`).
 * Un JPEG sigue JPEG; lo demás sale PNG.
 */
export async function kernelCoverImagePart(
  payload: CoverImagePartPayload,
  opts: { readonly abortSignal: AbortSignal; readonly onWarn?: KernelWarnLogger },
): Promise<CoveredImagePart> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([payload.bytes], { type: payload.mime }));
  } catch (err: unknown) {
    throw toPageFailure(COVER_DOCUMENT_LABEL, 0, err);
  }
  try {
    const { width, height } = bitmap;
    for (const cover of payload.covers) {
      const { bbox } = cover;
      if (
        bbox.x < 0 ||
        bbox.y < 0 ||
        bbox.x + bbox.width > width + 0.5 ||
        bbox.y + bbox.height > height + 0.5
      ) {
        throw new RenderPageFailedError(
          COVER_DOCUMENT_LABEL,
          0,
          "Una tapa queda fuera de la imagen.",
        );
      }
    }
    const canvas = createCanvas(COVER_DOCUMENT_LABEL, 0, width, height, opts.onWarn);
    const context = get2dContext(canvas, COVER_DOCUMENT_LABEL, 0);
    context.drawImage(bitmap, 0, 0);
    const replacements: Replacement[] = payload.covers.map((cover, i) => ({
      groupId: "cover",
      occurrenceId: `cover-${i}`,
      pageIndex: 0,
      bbox: cover.bbox,
      originalValue: "",
      replacementValue: cover.replacementValue,
      mode: cover.mode,
    }));
    paintReplacements(
      context,
      replacements,
      [],
      1,
      width,
      height,
      opts.abortSignal,
      COVER_DOCUMENT_LABEL,
    );
    const jpeg = payload.mime === "image/jpeg";
    let blob: Blob;
    try {
      blob = await canvas.convertToBlob(
        jpeg ? { type: "image/jpeg", quality: COVER_JPEG_QUALITY } : { type: "image/png" },
      );
    } catch (err: unknown) {
      throw toPageFailure(COVER_DOCUMENT_LABEL, 0, err);
    } finally {
      releaseCanvas(canvas);
    }
    return { bytes: await blob.arrayBuffer(), mime: jpeg ? "image/jpeg" : "image/png" };
  } finally {
    bitmap.close();
  }
}

/**
 * Libera todos los `PDFDocumentProxy` cargados por este kernel. Invocado
 * DIRECTO (sin pasar por `RenderPool.dispatch`, ver `render.engine.ts#dispose`)
 * porque `dispose()` no es una de las 4 operaciones del puerto (ADR-043 §2) —
 * es un efecto local de teardown; para el modo worker real, la liberación
 * server-side llega por el mensaje genérico `DISPOSE` del protocolo
 * (`05_Worker_Architecture.md` §7.4), manejado en `worker/entry.ts`.
 */
export function kernelDisposeAll(): void {
  for (const doc of documents.values()) void doc.destroy();
  documents.clear();
}
