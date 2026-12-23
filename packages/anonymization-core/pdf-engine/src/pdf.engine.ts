import {
  type DrawnImage,
  CancelledError,
  EngineDisposedError,
  EngineEvents,
  EngineId,
  EngineNotInitializedError,
  EventChannel,
  HIDDEN_LAYER_COVERING_IMAGE_COVERAGE,
  HIDDEN_LAYER_MIN_IMAGE_COVERAGE,
  InvalidInputError,
  type BoundingBox,
  type Document,
  type DocumentMetadata,
  type EngineContext,
  type IEngine,
  type ILogger,
  type OcrRegion,
  type Page,
  type SourceFormat,
  type PdfEngineConfig,
  type Word,
} from "@anonly/shared";
import { getDocument, OPS, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist";

import {
  PdfCorruptedError,
  PdfInvalidError,
  PdfPageRotatedError,
  PdfPasswordRequiredError,
  PdfTimeoutError,
} from "./pdf.errors.js";
import type { PdfEngineInput, PdfEngineOutput } from "./pdf.types.js";

const DEFAULT_MAX_PAGE_COUNT = 10_000;
const DEFAULT_TIMEOUT_MS_PER_PAGE = 30_000;

/**
 * Prefijos first-party de los assets de pdfjs-dist que sirve la app bajo
 * `/pdfjs/` (ADR-053 §3/§4/§5, copiados de `node_modules` en `predev`/
 * `prebuild` de `apps/react-client` — PR B1 de ADR-053 §9). Constantes de
 * módulo, NO un campo de `EngineConfig` (mismo patrón que
 * `NER_LOCAL_MODEL_PATH`/`NER_WASM_PATH` en `ner-engine/src/worker/kernel.ts`
 * y que `RENDER_PDFJS_CMAP_URL`/`RENDER_PDFJS_STANDARD_FONT_DATA_URL` en
 * `render-engine/src/worker/kernel.ts`): `public/` se copia verbatim, sin
 * hashear, así que pdfjs-dist resuelve estos 169 archivos por nombre contra
 * un prefijo estable — no hace falta que el Core los conozca por config.
 */
const PDF_ENGINE_PDFJS_CMAP_URL = "/pdfjs/cmaps/";
const PDF_ENGINE_PDFJS_STANDARD_FONT_DATA_URL = "/pdfjs/standard_fonts/";

/**
 * `CMapReaderFactory` propia para `getDocument()` (ADR-053 §2/§5, trampa 2 de
 * Contexto §6): pdf.js instancia la CLASE que se le pasa en
 * `CMapReaderFactory` — nunca una instancia —, así que esto es exactamente lo
 * que necesita, ni más ni menos. Usa `fetch()` pelado: a diferencia de
 * `DOMCMapReaderFactory` de pdf.js (no exportada por el paquete, por eso no se
 * extiende — solo se implementa su forma), NUNCA referencia `document`, que no
 * existe dentro del `PdfWorker` (ADR-036 §2/`05_Worker_Architecture.md` §7.1).
 * Contrato (ADR-053 §2, verificado contra `pdfjs-dist@4.10.38/build/pdf.mjs`
 * líneas 6032-6060, `BaseCMapReaderFactory`): constructor
 * `{ baseUrl, isCompressed }`, `fetch({ name })` ->
 * `{ cMapData: Uint8Array, isCompressed }`, URL = `baseUrl + name +
 * (isCompressed ? ".bcmap" : "")`. Duplicada intencionalmente respecto de la
 * homónima de `render-engine` (no se importa de ahí: P-2 lo prohíbe).
 */
export class PdfEngineCMapReaderFactory {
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
 * `StandardFontDataFactory` propia para `getDocument()` (ADR-053 §2/§5, misma
 * trampa 2 que la factory de arriba): reemplaza a `DOMStandardFontDataFactory`
 * de pdf.js, que toca `document.baseURI` en su primer fetch. Contrato
 * (ADR-053 §2, verificado contra `pdf.mjs` líneas 6407-6431,
 * `BaseStandardFontDataFactory`): constructor `{ baseUrl }`, `fetch({
 * filename })` -> `Uint8Array`, URL = `baseUrl + filename`. Duplicada
 * intencionalmente respecto de la homónima de `render-engine` (P-2).
 */
export class PdfEngineStandardFontDataFactory {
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

/* TextContent from pdfjs-dist has items: Array<TextItem | TextMarkedContent>.
 * TextMarkedContent (type/id only) is filtered out in convertTextItemsToWords.
 * The `as` cast at the call site is valid because the structural subset
 * (optional str/transform/width/height) is compatible with both TextItem and
 * TextMarkedContent shapes. */
type TextContentLike = {
  items: ReadonlyArray<{
    str?: string;
    transform?: readonly number[];
    width?: number;
    height?: number;
    fontName?: string;
  }>;
  /* ADR-109 §1: `TextStyle` de pdfjs-dist, indexado por `item.fontName`.
   * Opcional porque el camino de anotaciones (ADR-066 §1) arma su propio
   * `TextContentLike` a mano y no tiene de dónde sacarlo. */
  styles?: Readonly<Record<string, { ascent?: number; descent?: number }>>;
};

/*
 * Funciones de módulo (ADR-013 §6, ADR-020 §10): parsePage() y sus helpers no
 * asumen host ni worker — Hito 9 las envuelve en un job del worker sin
 * modificarlas. No emiten eventos: la emisión queda en process() (host).
 */

async function parsePageTextWithTimeout(
  pageProxy: PDFPageProxy,
  documentId: string,
  pageIndex: number,
  timeoutMs: number,
): Promise<TextContentLike> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new PdfTimeoutError(documentId, pageIndex, timeoutMs));
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([pageProxy.getTextContent(), timeoutPromise]);
    return result as TextContentLike;
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

interface Vector2 {
  readonly x: number;
  readonly y: number;
}

/*
 * ADR-063 §1: versores de avance (dir) y ascenso (up) desde la parte lineal
 * [a, b, c, d] de la matriz de PDF.js. Degenerado (magnitud 0, §13 caso 20):
 * cae al comportamiento horizontal en vez de dividir por cero.
 */
function unitVectorOrDefault(x: number, y: number, fallback: Vector2): Vector2 {
  const magnitude = Math.hypot(x, y);
  if (magnitude === 0) return fallback;
  return { x: x / magnitude, y: y / magnitude };
}

/*
 * ADR-066 §6/§8: `rotation` sale del mismo versor de avance (`dir`) que la
 * envolvente ya calcula — no es un cálculo nuevo, es exponer uno que hoy se
 * descarta. Se puebla SOLO para 90/180/270: en 0° queda AUSENTE a propósito
 * (ausente ≡ 0, Contracts.md §5) — así ningún bbox horizontal existente
 * cambia de forma y el snapshot de `snapshot.test.ts` no se mueve (ADR-066
 * Validación: "rotation ausente en texto horizontal"). Fuera de los tres
 * ángulos rectos no nulos (con una tolerancia chica para ruido de punto
 * flotante) también queda ausente — es la envolvente conservadora de
 * ADR-063 §2, no la caja real, así que no hay ángulo confiable que reportar.
 */
const RIGHT_ANGLE_TOLERANCE_DEG = 1e-6;
const POPULATED_ROTATIONS: readonly (90 | 180 | 270)[] = [90, 180, 270];

/*
 * ADR-141 §3: `dir` compuesto vive en un marco con `y` hacia abajo (la parte
 * lineal del viewport incluye el volteo de eje — en `rotate: 0` es
 * `[1, 0, 0, -1]`), mientras que `atan2` mide ángulos suponiendo `y` hacia
 * arriba. Negar `dir.y` antes de medir es lo que convierte esa medición en el
 * ángulo VISUAL — el que un humano ve al mirar la hoja, que es la convención
 * que ADR-090 §4 fijó para `bbox.rotation` (90 ⇒ avanza hacia arriba en
 * pantalla, y decreciente) y que ADR-067 ya consume. Omitir la negación
 * intercambia 90 ↔ 270 para el mismo texto físico — ver la tabla medida de
 * ADR-141 §3.
 */
function deriveRotation(dir: Vector2): 90 | 180 | 270 | undefined {
  const angleDeg = ((Math.atan2(-dir.y, dir.x) * 180) / Math.PI + 360) % 360;
  for (const candidate of POPULATED_ROTATIONS) {
    if (Math.abs(angleDeg - candidate) < RIGHT_ANGLE_TOLERANCE_DEG) return candidate;
  }
  return undefined;
}

/*
 * ADR-063 §2 / ADR-141 §2: el bbox de un run/token es la envolvente
 * axis-aligned del paralelogramo origin -> +dir·width -> +up·height. `origin`/
 * `dir`/`up` llegan ya compuestos con `viewport.transform` (ADR-141): ese
 * compuesto YA incluye la inversión del eje `y` de la página presentada, así
 * que `yMin` es directamente el borde superior — voltear de nuevo acá sería
 * voltear dos veces (ADR-141 §2, el error que ADR-141 existe para evitar).
 * Con dir=(1,0)/up=(0,1) (0°, sin rotación) esto reduce carácter por carácter
 * a la fórmula anterior a ADR-063/141 (§13 caso 21): no hay regresión para
 * texto horizontal en un documento sin `/Rotate`.
 */
function boundingBoxFromParallelogram(
  origin: Vector2,
  dir: Vector2,
  up: Vector2,
  width: number,
  height: number,
): BoundingBox {
  const corners: readonly Vector2[] = [
    origin,
    { x: origin.x + dir.x * width, y: origin.y + dir.y * width },
    { x: origin.x + up.x * height, y: origin.y + up.y * height },
    {
      x: origin.x + dir.x * width + up.x * height,
      y: origin.y + dir.y * width + up.y * height,
    },
  ];

  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);

  const rotation = deriveRotation(dir);
  return {
    x: xMin,
    y: yMin,
    width: xMax - xMin,
    height: yMax - yMin,
    ...(rotation !== undefined ? { rotation } : {}),
  };
}

/*
 * ADR-109 §1: cuánto sube y cuánto baja la tinta de una fuente respecto de su
 * línea de base, en fracciones de cuerpo. `descent` se normaliza a positivo
 * (pdf.js lo reporta negativo, hacia abajo).
 */
interface FontExtents {
  readonly ascent: number;
  readonly descent: number;
}

/*
 * ADR-109 §2: métricas utilizables, o `undefined` si el productor no las
 * declara de forma aprovechable. Relevado sobre 10 documentos (4266 items),
 * `undefined` aplica a 2 — la fuente del código de barras de una carátula.
 */
function fontExtentsOf(
  styles: TextContentLike["styles"],
  fontName: string | undefined,
): FontExtents | undefined {
  if (styles === undefined || fontName === undefined) return undefined;
  const style = styles[fontName];
  if (style === undefined) return undefined;
  const { ascent, descent } = style;
  if (typeof ascent !== "number" || typeof descent !== "number") return undefined;
  if (!Number.isFinite(ascent) || !Number.isFinite(descent)) return undefined;
  if (ascent <= 0 || descent >= 0) return undefined;
  return { ascent, descent: -descent };
}

/*
 * ADR-109 §1: la caja de tinta de un token — el mismo paralelogramo de
 * ADR-063 §2, pero arrancando un descenso por debajo de la línea de base y
 * llegando hasta el ascenso en vez de hasta un cuerpo entero.
 *
 * Sin métricas cae a la caja previa a ADR-109. Bajar solo el piso, dejando el
 * techo en un cuerpo, NO es alternativa: medido sobre 752 pares de renglones
 * consecutivos, fusiona el 75,8 % de los pares de un documento con
 * interlineado de 1,15 cuerpos, y `sharesVerticalBand` es la definición de
 * "misma línea" de tres motores.
 */
function inkBoxFromParallelogram(
  origin: Vector2,
  dir: Vector2,
  up: Vector2,
  width: number,
  height: number,
  extents: FontExtents | undefined,
): BoundingBox {
  if (extents === undefined) {
    return boundingBoxFromParallelogram(origin, dir, up, width, height);
  }
  const drop = extents.descent * height;
  const baseline: Vector2 = { x: origin.x - up.x * drop, y: origin.y - up.y * drop };
  const inkHeight = (extents.ascent + extents.descent) * height;
  return boundingBoxFromParallelogram(baseline, dir, up, width, inkHeight);
}

/*
 * ADR-020 §1: PDF.js devuelve un TextItem por run (frecuentemente línea/frase
 * entera), no por palabra. Se divide str por whitespace en Words individuales,
 * prorrateando el avance linealmente por longitud de caracteres (aproximación:
 * asume ancho de carácter constante dentro del run). Con un solo token, se
 * conserva el bbox del item completo (comportamiento previo) y solo se aplica
 * normalización NFC (ADR-020 §2). ADR-063 §3: el prorrateo corre sobre el eje
 * de avance (dir), no sobre x — para dir=(1,0) las dos expresiones coinciden.
 */
/** ADR-102 §2: ancho de un token = suma de los avances de sus glifos. */
function sumGlyphAdvances(
  glyphs: ReadonlyArray<PageGlyph>,
  mapping: ReadonlyArray<number>,
  from: number,
  to: number,
): number {
  let total = 0;
  for (let i = from; i < to; i += 1) {
    const glyph = glyphs[mapping[i] ?? -1];
    if (glyph !== undefined) total += glyph.advance;
  }
  return total;
}

/*
 * ADR-097 §5: cuántos items multi-palabra encontraron su lugar en el flujo. Solo esos
 * consultan la tabla, así que solo esos aportan a la pregunta que decide si
 * alguna vez conviene la opción B de `Post_Hito10.8_Pendientes.md` §24.
 * `merged` es de ADR-142 §4: cuántas veces el último token de un item y el
 * primero del siguiente resultaron ser la misma palabra partida por pdf.js.
 */
interface TextRunJoinStats {
  readonly eligible: number;
  readonly joined: number;
  readonly merged: number;
}

interface ConvertedTextItems {
  readonly words: ReadonlyArray<Word>;
  readonly joinStats: TextRunJoinStats;
}

/*
 * ADR-142 §1.6: mismo factor con el que el extractor de pdf.js decide que un
 * hueco entre glifos no es un espacio (`TRACKING_SPACE_FACTOR`,
 * pdf.worker.mjs). Si el hueco entre el último glifo de un item y el primero
 * del siguiente fuera mayor, el propio pdf.js habría sintetizado un espacio y
 * no estaríamos ante una palabra partida — así que reusar su umbral no es una
 * elección arbitraria, es la misma pregunta que ya contestó el extractor.
 */
const TRACKING_SPACE_FACTOR = 0.102;

/** ADR-142 §1.4: mismo versor de avance/ascenso, con tolerancia de punto flotante. */
function vectorsClose(a: Vector2, b: Vector2, epsilon = 1e-9): boolean {
  return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
}

/*
 * ADR-142 §2: envolvente axis-aligned de dos cajas de tinta ya orientadas
 * igual (condición 4 del ADR ya lo garantiza antes de llegar acá). Con
 * kerning negativo los fragmentos pueden superponerse; la envolvente sigue
 * siendo correcta porque toma mín/máx de las cuatro coordenadas.
 */
function envelopeOfInkBoxes(a: BoundingBox, b: BoundingBox): BoundingBox {
  const xMin = Math.min(a.x, b.x);
  const yMin = Math.min(a.y, b.y);
  const xMax = Math.max(a.x + a.width, b.x + b.width);
  const yMax = Math.max(a.y + a.height, b.y + b.height);
  return {
    x: xMin,
    y: yMin,
    width: xMax - xMin,
    height: yMax - yMin,
    ...(a.rotation !== undefined ? { rotation: a.rotation } : {}),
  };
}

/**
 * ADR-142 §2: concatena dos fragmentos de una palabra partida entre items —
 * sin separador, normalizado NFC **después** de concatenar (un diacrítico
 * combinante partido entre items solo compone así).
 */
function mergeSplitWord(a: Word, b: Word): Word {
  return {
    text: (a.text + b.text).normalize("NFC"),
    bbox: envelopeOfInkBoxes(a.bbox, b.bbox),
    pageIndex: a.pageIndex,
    confidence: 1.0,
    source: "pdf",
  };
}

/** ADR-142 §1: lo que se necesita del último token alineado de un item para decidir si el próximo lo continúa. */
interface PendingWordTail {
  readonly dir: Vector2;
  readonly up: Vector2;
  readonly height: number;
  readonly lastGlyphIndex: number;
}

function convertTextItemsToWords(
  textContent: TextContentLike,
  pageIndex: number,
  // ADR-141 §2: `item.transform` llega en el marco CRUDO de
  // `getTextContent()` — nunca aplicó `/Rotate`. Se compone con
  // `viewport.transform` antes de usarlo, igual que el resto de la geometría
  // del módulo. Default identidad para el camino de anotaciones (§3 más
  // abajo llama a esta función con un item sintético cuyo `transform` sale de
  // `ctm.current`, que ya viene compuesto — componer OTRA vez ahí sería
  // voltear/rotar dos veces).
  viewportMatrix: Matrix2D = IDENTITY_MATRIX_2D,
  originCorrections: ReadonlyArray<TextOriginCorrection> = [],
  glyphs: ReadonlyArray<PageGlyph> = [],
  glyphIndex: GlyphIndex = new Map(),
): ConvertedTextItems {
  const words: Word[] = [];
  let eligible = 0;
  let joined = 0;
  let merged = 0;

  // ADR-142 §1: cola del item anterior, candidata a empalmarse con el
  // primero del próximo. `undefined` cuando el anterior no calificó (no
  // alineó, terminó en espacio, o hubo un hueco/salto de línea en el medio).
  let pendingTail: PendingWordTail | undefined;

  for (const item of textContent.items) {
    if (!item.str || item.str.trim().length === 0 || !item.transform) {
      // Un item vacío/blanco es, por definición, un espacio real entre lo
      // que vino antes y lo que sigue: nunca es una palabra partida.
      pendingTail = undefined;
      continue;
    }

    const str = item.str;
    // ADR-141 §2.1/§2.2: origen y parte lineal (de donde salen `dir`/`up`)
    // compuestos con `viewport.transform` — no alcanza con corregir `x`/`y`,
    // a 90°/270° la palabra cambia de orientación y ancho/alto se
    // intercambian. Con `viewportMatrix` identidad (0° o camino de
    // anotaciones ya compuesto) esto es exactamente `item.transform` tal cual
    // llegaba antes de ADR-141: no hay regresión para texto horizontal.
    const rawItemMatrix: Matrix2D = [
      item.transform[0] ?? 1,
      item.transform[1] ?? 0,
      item.transform[2] ?? 0,
      item.transform[3] ?? 1,
      item.transform[4] ?? 0,
      item.transform[5] ?? 0,
    ];
    const composedItemMatrix = composeMatrix(viewportMatrix, rawItemMatrix);
    const reportedX = composedItemMatrix[4];
    const reportedY = composedItemMatrix[5];
    // ADR-068: si el origen reportado coincide con uno que se sabe desplazado
    // por el word spacing, se usa el que dibuja el renderer. Sin coincidencia
    // —el caso de todo documento sin `Tw`— el item queda intacto. Las dos
    // fuentes que se comparan acá (`reportedX`/`reportedY` y
    // `originCorrections`) están compuestas por igual (ADR-141 §2.3): si un
    // lado se compusiera y el otro no, el empalme dejaría de alinear en toda
    // página rotada.
    const correction = originCorrections.find(
      (c) =>
        Math.abs(c.from.x - reportedX) <= ORIGIN_CORRECTION_EPSILON &&
        Math.abs(c.from.y - reportedY) <= ORIGIN_CORRECTION_EPSILON,
    );
    const originX = correction?.to.x ?? reportedX;
    const originY = correction?.to.y ?? reportedY;
    const width = item.width ?? 0;
    const height = item.height ?? 12;
    // ADR-141 §2: el fallback de un versor degenerado (§13 caso 20) también
    // se compone — es un default en espacio crudo, y `dir`/`up` acá son
    // siempre presentados. Sin esto, un `up` degenerado cae al eje crudo
    // aunque el resto del token ya esté compuesto (mismo error de "componer
    // en tres de los cuatro lugares" que ADR-141, Consecuencias, advierte).
    const dir = unitVectorOrDefault(
      composedItemMatrix[0],
      composedItemMatrix[1],
      composeVector(viewportMatrix, { x: 1, y: 0 }),
    );
    const up = unitVectorOrDefault(
      composedItemMatrix[2],
      composedItemMatrix[3],
      composeVector(viewportMatrix, { x: 0, y: 1 }),
    );

    const extents = fontExtentsOf(textContent.styles, item.fontName);
    const tokens = [...str.matchAll(/\S+/g)];

    /*
     * ADR-142 §3: la alineación se calcula para TODO item, tenga uno o más
     * tokens — el fragmento típico de una palabra partida ("N") es
     * justamente un item de un solo token, y sin su glifo de arranque acá el
     * empalme de más abajo nunca tiene a quién mirar.
     *
     * ADR-108 §4: `getTextContent` aplica `Tw` a todo espacio y el flujo solo
     * a los que lo llevan (§1), así que en un run con espacios iniciales de
     * fuente compuesta los dos orígenes difieren — 58,3 pt en la línea de la
     * fecha de la pericia. Ese es exactamente el par que mide ADR-068: el
     * reportado es `from` y el que dibuja el renderer es `to`. Se busca por el
     * reportado y, si no cae en ningún glifo, por el corregido.
     */
    const reportedStart = findGlyphAt(glyphs, glyphIndex, reportedX, reportedY);
    const start =
      reportedStart >= 0 || correction === undefined
        ? reportedStart
        : findGlyphAt(glyphs, glyphIndex, originX, originY);
    const mapping = start < 0 ? undefined : alignToGlyphs(glyphs, str, start);

    if (tokens.length > 1) {
      // ADR-097 §5: solo los items multi-palabra consultan la tabla de
      // avances; `merged` (ADR-142 §4) cuenta aparte, incluye items de un
      // solo token y no cambia el significado de este contador.
      eligible++;
      if (mapping !== undefined) joined++;
    }

    const itemWords: Word[] = [];
    if (tokens.length <= 1) {
      const text = (tokens[0]?.[0] ?? str).normalize("NFC");
      const bbox = inkBoxFromParallelogram(
        { x: originX, y: originY },
        dir,
        up,
        width,
        height,
        extents,
      );
      itemWords.push({ text, bbox, pageIndex, confidence: 1.0, source: "pdf" });
    } else {
      const charWidth = str.length > 0 ? width / str.length : 0;
      for (const token of tokens) {
        const tokenText = token[0];
        if (tokenText === undefined) continue;
        const offset = token.index ?? 0;
        const end = offset + tokenText.length;
        const anchor = mapping === undefined ? undefined : glyphs[mapping[offset] ?? -1];
        const advance = charWidth * offset;
        const tokenWidth =
          mapping === undefined
            ? charWidth * tokenText.length
            : sumGlyphAdvances(glyphs, mapping, offset, end);
        const tokenOrigin: Vector2 =
          anchor !== undefined
            ? { x: anchor.x, y: anchor.y }
            : { x: originX + dir.x * advance, y: originY + dir.y * advance };
        const bbox = inkBoxFromParallelogram(tokenOrigin, dir, up, tokenWidth, height, extents);
        itemWords.push({
          text: tokenText.normalize("NFC"),
          bbox,
          pageIndex,
          confidence: 1.0,
          source: "pdf",
        });
      }
    }

    /*
     * ADR-142 §1: las seis condiciones. La 1 (los dos items alinearon) y la 3
     * (sin espacio de por medio) ya están cubiertas por `mapping !== undefined`
     * acá y por `pendingTail`/`startsWithSpace` — un item que terminó en
     * espacio nunca deja `pendingTail`, y uno que empieza con espacio no
     * puede empalmar con lo anterior.
     */
    const firstWord = itemWords[0];
    const startsWithSpace = /^\s/.test(str);
    if (
      pendingTail !== undefined &&
      firstWord !== undefined &&
      mapping !== undefined &&
      !startsWithSpace &&
      vectorsClose(pendingTail.dir, dir) &&
      vectorsClose(pendingTail.up, up)
    ) {
      const b0Index = mapping[0];
      // Condición 2: el primer glifo de B es exactamente el siguiente del
      // último de A en el flujo continuo — un glifo en el medio (de espacio
      // o de cualquier otra cosa) cancela el empalme.
      if (b0Index !== undefined && b0Index === pendingTail.lastGlyphIndex + 1) {
        const glyphA = glyphs[pendingTail.lastGlyphIndex];
        const glyphB = glyphs[b0Index];
        if (glyphA !== undefined && glyphB !== undefined) {
          const deltaX = glyphB.x - (glyphA.x + dir.x * glyphA.advance);
          const deltaY = glyphB.y - (glyphA.y + dir.y * glyphA.advance);
          // Condición 6: hueco a lo largo del avance, proyectado sobre `dir`.
          const alongAdvance = deltaX * dir.x + deltaY * dir.y;
          // Condición 5: desplazamiento transversal, proyectado sobre `up`.
          const transverse = Math.abs(deltaX * up.x + deltaY * up.y);
          if (
            transverse <= SAME_LINE_TOLERANCE &&
            alongAdvance < TRACKING_SPACE_FACTOR * pendingTail.height
          ) {
            const previousWord = words.pop();
            if (previousWord !== undefined) {
              itemWords[0] = mergeSplitWord(previousWord, firstWord);
              merged++;
            }
          }
        }
      }
    }

    words.push(...itemWords);

    // ADR-142 §1: cola de ESTE item para el próximo — según su propia
    // alineación real, sin importar si su propio primer token se acaba de
    // empalmar con el anterior (transitividad: la regla se pliega de a pares).
    const endsWithSpace = /\s$/.test(str);
    const lastGlyphIndex = mapping?.at(-1);
    pendingTail =
      mapping !== undefined && !endsWithSpace && lastGlyphIndex !== undefined && lastGlyphIndex >= 0
        ? { dir, up, height, lastGlyphIndex }
        : undefined;
  }

  return { words, joinStats: { eligible, joined, merged } };
}

/*
 * ADR-067 §1: tolerancia de "misma línea" del orden de lectura, y —espejada
 * sobre el eje transversal— de "misma columna" para un run rotado.
 */
const SAME_LINE_TOLERANCE = 1;

/*
 * ADR-067 §2: hueco máximo, en cuerpos del glifo, entre dos palabras
 * consecutivas de un mismo run rotado. Medido sobre la firma de la pericia:
 * los huecos reales de un espacio van de 0,44 a 0,58 cuerpos, y el que separa
 * la marca de agua del run `Date:` —que comparten columna por 1,1 pt— es de
 * 30. Dos órdenes de margen para los dos lados.
 */
const ROTATED_RUN_GAP_IN_EMS = 2;

type Rotation = NonNullable<BoundingBox["rotation"]>;

/** Comparador de los runs rotados (`y` asc con tolerancia, luego `x` asc). */
function compareByReadingOrder(a: BoundingBox, b: BoundingBox): number {
  const dy = a.y - b.y;
  if (Math.abs(dy) > SAME_LINE_TOLERANCE) return dy;
  return a.x - b.x;
}

/*
 * ADR-110 §2: ancho de la banda de un renglón, en cuerpos, medido desde la
 * mediana de los centros verticales de las palabras que ya entraron.
 *
 * Barrido contra siete configuraciones sobre un escaneo real: 0,5 es el único
 * valor que reproduce exacto el orden de lectura del OCR, y el óptimo no es el
 * intuitivo — con 0,6 el `TRIBUNAL` de la columna izquierda del encabezado se
 * mete adentro de `PROVINCIA DE BUENOS AIRES`.
 */
const LINE_BAND_RATIO = 0.5;

/*
 * ADR-113 §1: hueco horizontal que separa una COLUMNA, en cuerpos del
 * renglón. Medido sobre el sello de un fallo escaneado, los huecos entre
 * palabras de una misma frase van de 2,4 a 13 pt mientras el que separa las
 * dos columnas del encabezado es de **113,5 pt**, con renglones de ~8 pt de
 * alto. La decisión queda a un orden de magnitud del umbral, al revés que la
 * banda vertical, que en ese mismo encabezado se decide por centésimas.
 *
 * Barrido sobre las 19 páginas del escaneo: de 2 a 10 cuerpos el sello sale
 * entero; 2 y 3 son la meseta con el mejor orden de lectura del cuerpo.
 */
const COLUMN_GAP_RATIO = 3;

function verticalCenterOf(bbox: BoundingBox): number {
  return bbox.y + bbox.height / 2;
}

/** Separación horizontal entre dos cajas; `0` si se solapan en `x`. */
function horizontalGapBetween(a: BoundingBox, b: BoundingBox): number {
  if (a.x >= b.x + b.width) return a.x - (b.x + b.width);
  if (b.x >= a.x + a.width) return b.x - (a.x + a.width);
  return 0;
}

function medianOf(values: ReadonlyArray<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/*
 * ADR-110 §1: agrupa el texto horizontal en renglones.
 *
 * El pre-orden por centro vertical es un orden TOTAL —sin tolerancia, por lo
 * tanto transitivo— y el acumulado es determinista. Eso es lo que reemplaza:
 * un comparador con tolerancia no es una relación de orden (`a ≈ b` y `b ≈ c`
 * no implican `a ≈ c`), así que `Array.sort` devolvía un resultado dependiente
 * de su secuencia interna de comparaciones. En un PDF nativo de una columna
 * nunca se notó; sobre un escaneo rompía uno de cada tres pares de palabras.
 *
 * La banda se mide contra la MEDIANA de los altos del renglón, no contra su
 * envolvente: una caja de OCR ruidosa —22,1 pt contra 13,9 del mismo renglón
 * impreso, medido— la ensancharía hasta tragarse el renglón siguiente.
 */
function groupIntoLines(words: ReadonlyArray<Word>): Word[][] {
  const byCenter = [...words].sort(
    (a, b) => verticalCenterOf(a.bbox) - verticalCenterOf(b.bbox) || a.bbox.x - b.bbox.x,
  );

  const lines: Word[][] = [];
  for (const word of byCenter) {
    const current = lines[lines.length - 1];
    if (current !== undefined) {
      const center = medianOf(current.map((w) => verticalCenterOf(w.bbox)));
      const height = medianOf(current.map((w) => w.bbox.height));
      if (Math.abs(verticalCenterOf(word.bbox) - center) < LINE_BAND_RATIO * height) {
        current.push(word);
        continue;
      }
    }
    lines.push([word]);
  }
  return mergeAdjacentFragments(splitLinesAtColumnGaps(lines));
}

/*
 * ADR-113 §1 — un renglón se corta donde hay una columna.
 *
 * El acumulado de arriba solo mira el ÚLTIMO renglón abierto y su banda sale
 * de la mediana de altos de ese renglón. Sobre un encabezado de dos columnas
 * con cuerpos distintos —el sello de un expediente: `PROVINCIA DE BUENOS
 * AIRES` en 8,6 pt a la izquierda, la carátula en 6,0 pt a la derecha— la
 * banda de la columna alta llega a la columna baja y se traga sus primeras
 * palabras. Medido: la caja que decide queda a 4,08 pt de una banda de 4,32,
 * y la siguiente a 4,32 exactos, o sea que **quién entra lo decide el
 * redondeo binario** — de ahí que fallara en unas páginas sí y en otras no.
 *
 * El hueco horizontal, en cambio, no es ambiguo. Se corta el renglón donde
 * supera `COLUMN_GAP_RATIO` cuerpos.
 */
function splitLinesAtColumnGaps(lines: ReadonlyArray<ReadonlyArray<Word>>): Word[][] {
  const pieces: Word[][] = [];
  for (const line of lines) {
    const byX = [...line].sort((a, b) => a.bbox.x - b.bbox.x);
    const height = medianOf(byX.map((w) => w.bbox.height));
    let piece: Word[] = [];
    let rightEdge = Number.NEGATIVE_INFINITY;
    for (const word of byX) {
      if (piece.length > 0 && word.bbox.x - rightEdge > COLUMN_GAP_RATIO * height) {
        pieces.push(piece);
        piece = [];
      }
      piece.push(word);
      rightEdge = Math.max(rightEdge, word.bbox.x + word.bbox.width);
    }
    if (piece.length > 0) pieces.push(piece);
  }
  return pieces;
}

/*
 * ADR-113 §2 — y se vuelve a unir lo que el acumulado partió.
 *
 * Cortar por hueco separa las columnas pero no repara el otro lado del mismo
 * defecto: cuando la banda de la columna izquierda se llevó las primeras
 * palabras de la derecha, el resto de esa línea impresa quedó en un renglón
 * aparte. Dos trozos son la misma línea impresa si están **pegados en x** (un
 * espacio de distancia, no una columna) y comparten banda. Sobre el caso
 * medido: `SUAREZ, BARTOLOME` termina en 338,5 y `ARTURO S/ RECURSO DE`
 * empieza en 343,2 — 4,7 pt —, mientras `PROVINCIA DE BUENOS AIRES` termina
 * 113,5 pt antes y no se une con ninguno de los dos.
 *
 * La adyacencia es lo que hace la diferencia: una versión previa fusionaba
 * por SOLAPAMIENTO en `x` y no arreglaba nada, porque los dos trozos de la
 * carátula no se solapan — se tocan.
 *
 * El trozo se fusiona en el PRIMERO que le calza, así que el renglón unido se
 * emite en la posición del trozo más temprano en el orden vertical.
 */
function mergeAdjacentFragments(pieces: ReadonlyArray<ReadonlyArray<Word>>): Word[][] {
  const merged: Word[][] = [];
  for (const piece of pieces) {
    const center = medianOf(piece.map((w) => verticalCenterOf(w.bbox)));
    const height = medianOf(piece.map((w) => w.bbox.height));
    const left = Math.min(...piece.map((w) => w.bbox.x));
    const right = Math.max(...piece.map((w) => w.bbox.x + w.bbox.width));

    const target = merged.find((candidate) => {
      const otherCenter = medianOf(candidate.map((w) => verticalCenterOf(w.bbox)));
      const otherHeight = medianOf(candidate.map((w) => w.bbox.height));
      const otherLeft = Math.min(...candidate.map((w) => w.bbox.x));
      const otherRight = Math.max(...candidate.map((w) => w.bbox.x + w.bbox.width));
      const reference = Math.min(height, otherHeight);
      const gap = horizontalGapBetween(
        { x: left, y: 0, width: right - left, height: 0 },
        { x: otherLeft, y: 0, width: otherRight - otherLeft, height: 0 },
      );
      return (
        gap < COLUMN_GAP_RATIO * reference &&
        Math.abs(center - otherCenter) < LINE_BAND_RATIO * reference
      );
    });

    if (target === undefined) merged.push([...piece]);
    else target.push(...piece);
  }
  return merged;
}

/*
 * ADR-067 §2: eje perpendicular al avance — el que identifica la columna de un
 * run. Para 90/270 el texto corre sobre `y`, así que la columna es `x`; para
 * 180 corre sobre `x` y la "columna" es la línea `y`.
 */
function crossAxisOf(bbox: BoundingBox, rotation: Rotation): number {
  return rotation === 180 ? bbox.y : bbox.x;
}

/** Cuerpo del glifo: la extensión del bbox sobre el eje transversal. */
function emSizeOf(bbox: BoundingBox, rotation: Rotation): number {
  return rotation === 180 ? bbox.height : bbox.width;
}

/*
 * Coordenadas del bbox sobre el eje de avance, en el sentido en que se lee:
 * un run a 90° avanza hacia arriba en pantalla (`y` decreciente), así que
 * "empieza" en el borde inferior y "termina" en el superior.
 */
function advanceStartOf(bbox: BoundingBox, rotation: Rotation): number {
  if (rotation === 90) return bbox.y + bbox.height;
  if (rotation === 270) return bbox.y;
  return bbox.x + bbox.width;
}

function advanceEndOf(bbox: BoundingBox, rotation: Rotation): number {
  if (rotation === 90) return bbox.y;
  if (rotation === 270) return bbox.y + bbox.height;
  return bbox.x;
}

/** ADR-067 §3: orden dentro de un run, en su dirección de avance. */
function compareAlongAdvance(a: BoundingBox, b: BoundingBox, rotation: Rotation): number {
  if (rotation === 90) return b.y - a.y;
  if (rotation === 270) return a.y - b.y;
  return b.x - a.x;
}

/*
 * ADR-067 §2: parte una columna ya ordenada por avance allí donde el hueco
 * entre dos palabras consecutivas supera `ROTATED_RUN_GAP_IN_EMS` cuerpos.
 * Es el criterio que separa dos runs independientes que comparten columna —
 * sin él el resultado dependería de la tolerancia transversal, o sea de 0,1 pt
 * sobre el documento medido.
 */
function splitColumnOnAdvanceGap(column: ReadonlyArray<Word>, rotation: Rotation): Word[][] {
  const runs: Word[][] = [];
  let current: Word[] = [];

  for (const word of column) {
    const previous = current[current.length - 1];
    if (previous !== undefined) {
      const gap = Math.abs(
        advanceStartOf(word.bbox, rotation) - advanceEndOf(previous.bbox, rotation),
      );
      if (gap > ROTATED_RUN_GAP_IN_EMS * emSizeOf(previous.bbox, rotation)) {
        runs.push(current);
        current = [];
      }
    }
    current.push(word);
  }

  if (current.length > 0) runs.push(current);
  return runs;
}

/*
 * ADR-067 §2: agrupa los words rotados en runs. Primero por ángulo (dos
 * rotaciones distintas nunca son el mismo run), después por columna
 * —coordenada transversal con la misma tolerancia que usa la rama
 * horizontal— y por último por contigüidad sobre el eje de avance.
 */
function buildRotatedRuns(words: ReadonlyArray<Word>): Word[][] {
  const byRotation = new Map<Rotation, Word[]>();
  for (const word of words) {
    const rotation = word.bbox.rotation;
    if (rotation === undefined || rotation === 0) continue;
    const bucket = byRotation.get(rotation);
    if (bucket === undefined) byRotation.set(rotation, [word]);
    else bucket.push(word);
  }

  const runs: Word[][] = [];
  for (const [rotation, bucket] of byRotation) {
    const byColumn = [...bucket].sort(
      (a, b) => crossAxisOf(a.bbox, rotation) - crossAxisOf(b.bbox, rotation),
    );

    let column: Word[] = [];
    let previousCross: number | undefined;
    const flushColumn = (): void => {
      if (column.length === 0) return;
      column.sort((a, b) => compareAlongAdvance(a.bbox, b.bbox, rotation));
      runs.push(...splitColumnOnAdvanceGap(column, rotation));
      column = [];
    };

    for (const word of byColumn) {
      const cross = crossAxisOf(word.bbox, rotation);
      if (previousCross !== undefined && Math.abs(cross - previousCross) > SAME_LINE_TOLERANCE) {
        flushColumn();
      }
      column.push(word);
      previousCross = cross;
    }
    flushColumn();
  }

  return runs;
}

/*
 * ADR-067: el orden se ramifica por `bbox.rotation`. Sin rotación (ausente o
 * `0`, `Contracts.md` §5) es exactamente el orden histórico. Con rotación, los
 * words se agrupan en runs (§2) y se ordenan en su dirección de avance (§3).
 *
 * ADR-067 §4 (corrección 2026-08-13): los runs se emiten DESPUÉS de todo el
 * texto horizontal, en dos pasadas separadas — nunca intercalados. La primera
 * redacción los ubicaba por el ancla, dentro del mismo `sort` que las palabras
 * horizontales, y eso podía **partir una línea horizontal al medio**: el
 * comparador tiene tolerancia de 1 y por lo tanto no es transitivo, así que un
 * ancla que cae dentro de la tolerancia de una palabra de la línea pero fuera
 * de la de otra se encaja entre las dos. `mapSpanToWords` une todo el rango de
 * índices de un match, con lo que el bbox de una entidad partida se tragaba el
 * run entero — verificado: una ocurrencia en `x = 250` salía en `x = 10`, 240
 * pt corrida hacia el margen izquierdo.
 *
 * Separar las pasadas hace que el orden relativo del texto horizontal sea
 * IDÉNTICO al previo a ADR-067 en cualquier página, tenga o no texto rotado
 * —ningún ancla ajena participa de su `sort`—, que es una garantía de no
 * regresión más fuerte que la que daba la versión anterior. De paso elimina el
 * mismo riesgo que ya existía ANTES del ADR, cuando cada word rotado se
 * ordenaba suelto entre las líneas horizontales.
 */
/**
 * ADR-120 §1: la rotación de una HOJA ESCANEADA TORCIDA, o `null`.
 *
 * Dos condiciones, y las dos hacen falta:
 *
 * 1. **Todas** las palabras comparten una misma rotación no nula. Un sello a
 *    90° en el margen de una hoja derecha no califica: ahí solo unas pocas la
 *    llevan, y ése sigue siendo el caso de ADR-067.
 * 2. **Todas** vienen de OCR. Es el discriminador que separa las dos cosas que
 *    se ven iguales en la geometría: una hoja escaneada de costado —donde
 *    ADR-090 §4 le estampa la misma rotación a cada palabra de la página— de
 *    una página NATIVA cuyo único contenido son runs rotados, que es el caso 36
 *    de ADR-067 (marca de agua y firma compartiendo columna) y tiene que seguir
 *    yendo por la rama de runs.
 *
 * La condición sobre `source` no es un atajo: el único camino que produce una
 * página entera con una sola rotación es el enderezado de ADR-090, y ése solo
 * existe para OCR. Un PDF nativo rota runs, no hojas — la hoja la rota su
 * `/Rotate`, que pdf.js ya aplica al viewport antes de que estas cajas existan.
 */
function scannedSheetRotationOf(words: ReadonlyArray<Word>): Rotation | null {
  const first = words[0];
  if (first === undefined) return null;
  const rotation = first.bbox.rotation;
  if (rotation === undefined || rotation === 0) return null;
  return words.every((word) => word.bbox.rotation === rotation && word.source === "ocr")
    ? rotation
    : null;
}

/**
 * ADR-120 §2: las coordenadas de una página uniformemente rotada, llevadas al
 * marco ENDEREZADO — la inversa de `unrotateBbox` de `ocr-engine`.
 *
 * Se descartan las constantes de traslación (el ancho y el alto del raster, que
 * esta función no conoce y no necesita): `groupIntoLines` compara **diferencias**
 * de centro, medianas de alto y huecos horizontales, y ordena por `x`. Todo eso
 * es invariante ante una traslación, así que un origen desplazado —o negativo—
 * produce exactamente el mismo orden.
 */
function toUprightFrame(bbox: BoundingBox, rotation: Rotation): BoundingBox {
  if (rotation === 90) {
    return { x: -(bbox.y + bbox.height), y: bbox.x, width: bbox.height, height: bbox.width };
  }
  if (rotation === 180) {
    return {
      x: -(bbox.x + bbox.width),
      y: -(bbox.y + bbox.height),
      width: bbox.width,
      height: bbox.height,
    };
  }
  return { x: bbox.y, y: -(bbox.x + bbox.width), width: bbox.height, height: bbox.width };
}

function sortWordsByReadingOrder(words: ReadonlyArray<Word>): Word[] {
  /*
   * ADR-120: una hoja entera escaneada torcida se lee en el orden HORIZONTAL de
   * su versión enderezada.
   *
   * Sin esto, `bbox.rotation` mandaba las palabras por la rama de runs rotados
   * de ADR-067 —pensada para un sello o un folio en un margen, y sin el
   * agrupado por renglón de ADR-110/113— y el orden colapsaba: medido sobre una
   * página de 268 palabras rotada 90/180/270, **132-152 de 267** pares
   * consecutivos preservados, contra **265/267** ordenando en el marco
   * enderezado. El texto se reconocía bien y llegaba al detector revuelto, que
   * es el mismo modo de falla que ADR-110 cerró para el texto derecho.
   *
   * Se ordenan copias con la caja transformada y se emiten los `Word`
   * ORIGINALES: la geometría que viaja al resto del sistema no se toca.
   */
  const uniform = scannedSheetRotationOf(words);
  if (uniform !== null) {
    const enMarcoDerecho = words.map((word) => ({
      word,
      proxy: { ...word, bbox: toUprightFrame(word.bbox, uniform) },
    }));
    const proxies = enMarcoDerecho.map((entry) => entry.proxy);
    const ordenados = groupIntoLines(proxies).flatMap((line) =>
      [...line].sort((a, b) => a.bbox.x - b.bbox.x),
    );
    const originalDe = new Map(enMarcoDerecho.map((entry) => [entry.proxy, entry.word]));
    // `as Word` es narrowing seguro: cada proxy sale del map de arriba, así que
    // siempre tiene su original.
    return ordenados.map((proxy) => originalDe.get(proxy) as Word);
  }

  const horizontalWords = words.filter(
    (word) => word.bbox.rotation === undefined || word.bbox.rotation === 0,
  );
  // ADR-110 §1: renglones primero, y dentro de cada uno por `x`.
  const horizontal = groupIntoLines(horizontalWords).flatMap((line) =>
    [...line].sort((a, b) => a.bbox.x - b.bbox.x),
  );

  if (horizontal.length === words.length) return horizontal;

  // Los runs se ordenan entre sí por el bbox de su primera palabra en orden de
  // lectura (la de más abajo en un run a 90°), con el mismo comparador.
  const runs = buildRotatedRuns(words);
  // `as Word` es narrowing seguro (Code_Standards.md §2): `splitColumnOnAdvanceGap`
  // solo empuja arrays con al menos un elemento —nunca `push` de un `current`
  // vacío—, así que `[0]` de un run siempre existe.
  runs.sort((a, b) => compareByReadingOrder((a[0] as Word).bbox, (b[0] as Word).bbox));

  return [...horizontal, ...runs.flat()];
}

// ─── Compuertas de OCR por región (ADR-065 §1, PDF_Engine.md §12) ───

const OCR_REGION_MIN_IMAGE_AREA_RATIO = 0.01; // filtro por rectángulo, nunca sobre el agregado
const OCR_REGION_GRID_SIZE = 64;
const OCR_REGION_WORD_DILATION_HORIZONTAL = 0.5; // × altura del glifo, por lado
const OCR_REGION_WORD_DILATION_VERTICAL = 0.8; // × altura del glifo, por lado
const OCR_REGION_MIN_EMPTY_AREA_RATIO = 0.4; // del área de la imagen, no de la página
const OCR_REGION_MIN_SIDE_PT = 100;

type Matrix2D = readonly [number, number, number, number, number, number];
const IDENTITY_MATRIX_2D: Matrix2D = [1, 0, 0, 1, 0, 0];

/*
 * Composición de matrices PDF [a,b,c,d,e,f] (misma convención que
 * `Util.transform` de pdfjs-dist): aplicar el resultado a un punto equivale a
 * aplicar `inner` y después `outer`. Usada para mantener la CTM vigente
 * mientras se recorre el operator list simulando save/restore/transform.
 */
function composeMatrix(outer: Matrix2D, inner: Matrix2D): Matrix2D {
  return [
    outer[0] * inner[0] + outer[2] * inner[1],
    outer[1] * inner[0] + outer[3] * inner[1],
    outer[0] * inner[2] + outer[2] * inner[3],
    outer[1] * inner[2] + outer[3] * inner[3],
    outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
    outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): Vector2 {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/*
 * Como `applyMatrix`, pero para un VECTOR (dirección), no un punto: ignora la
 * traslación (`e`/`f`). ADR-141 §2: el versor de reserva de
 * `unitVectorOrDefault` para un `dir`/`up` degenerado (magnitud 0, §13 caso
 * 20) es un default en espacio CRUDO — tiene que componerse con
 * `viewport.transform` igual que cualquier otro versor, o la reserva queda
 * en el marco viejo mientras el resto del token ya está en el presentado.
 */
function composeVector(m: Matrix2D, v: Vector2): Vector2 {
  return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
}

/*
 * ADR-065 §1: "aplicándola [la CTM] al cuadrado unidad sale el rectángulo de
 * esa imagen en puntos de página". Envolvente axis-aligned de los cuatro
 * vértices. `ctm` ya viene compuesta con `viewport.transform` (ADR-141 §2: el
 * `CtmTracker` arranca en `viewportMatrix`, no en identidad), así que `yMin`
 * es directamente el borde superior de la página presentada — sin flip
 * adicional (mismo motivo que `boundingBoxFromParallelogram`).
 */
function imageRectFromCTM(ctm: Matrix2D): BoundingBox {
  const corners: readonly Vector2[] = [
    applyMatrix(ctm, 0, 0),
    applyMatrix(ctm, 1, 0),
    applyMatrix(ctm, 0, 1),
    applyMatrix(ctm, 1, 1),
  ];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  return { x: xMin, y: yMin, width: xMax - xMin, height: yMax - yMin };
}

/*
 * Forma mínima de `PDFOperatorList` (pdfjs-dist tipa `argsArray` como
 * `Array<any>` — este tipo local evita propagar `any`, mismo criterio que
 * `TextContentLike` arriba).
 */
type OperatorListLike = {
  readonly fnArray: ReadonlyArray<number>;
  readonly argsArray: ReadonlyArray<unknown>;
};

/*
 * ADR-065 §1: ops de pintado de imagen. `OPS.paintJpegXObject`, nombrado en
 * PDF_Engine.md §12/ADR-065 §1, NO existe en `pdfjs-dist@4.10.38` (la misma
 * versión que cita el ADR): no está en el namespace `OPS` exportado
 * (`types/src/shared/util.d.ts`) ni se emite nunca en el operator-list
 * builder (`build/pdf.worker.mjs`) — cada rama de imagen usa
 * `paintImageXObject`/`paintImageMaskXObject`/`paintInlineImageXObject`,
 * nunca un cuarto op; el valor histórico 82 está salteado en la numeración
 * actual (entre `endAnnotation`=81 y `paintImageMaskXObject`=83). Las
 * imágenes JPEG comparten `paintImageXObject` con el resto. Documentado acá
 * para quien audite contra el spec, que sí lo nombra — ver informe del PR.
 */
const IMAGE_PAINT_OPS: ReadonlySet<number> = new Set([
  OPS.paintImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintInlineImageXObject,
]);

const NON_PAINTING_OPS: ReadonlySet<number> = new Set([
  OPS.save,
  OPS.restore,
  OPS.transform,
  OPS.dependency,
  OPS.beginAnnotation,
  OPS.endAnnotation,
  OPS.beginText,
  OPS.setFont,
  OPS.setTextMatrix,
  OPS.moveText,
  OPS.setCharSpacing,
  OPS.setWordSpacing,
  OPS.setHScale,
  OPS.setLeading,
  OPS.setLeadingMoveText,
  OPS.nextLine,
]);

function isNumberArray(value: unknown): value is ReadonlyArray<number> {
  return Array.isArray(value) && value.every((v) => typeof v === "number");
}

function toMatrix2D(args: ReadonlyArray<number>): Matrix2D {
  return [args[0] ?? 1, args[1] ?? 0, args[2] ?? 0, args[3] ?? 1, args[4] ?? 0, args[5] ?? 0];
}

/*
 * ADR-066 §2/§5: rastrea la CTM vigente mientras se recorre el operator list,
 * con DOS pilas independientes — la trampa 2 de ADR-066, Contexto §3. Fuera
 * de una anotación, `current` es la CTM de página de siempre (compuerta 1,
 * ADR-065 §1, sin cambios de comportamiento). Dentro de
 * beginAnnotation/endAnnotation, `current` es
 * `beginAnnotation.transform × CTM_de_página` compuesta con los
 * transform/save/restore internos de la anotación: esa pila NUNCA toca la de
 * página, porque las dos anidaciones no están balanceadas entre sí (una
 * anotación puede tener más `restore` que `save`, o viceversa, sin que eso
 * desincronice el resto de la página).
 *
 * ADR-141 §2: `pageCurrent` arranca en `baseMatrix` (`viewport.transform`,
 * nunca identidad) — así todo lo que se compone encima (`transform()`,
 * `beginAnnotation()`, y por lo tanto los glifos de ADR-102, las
 * correcciones de origen de ADR-068 y los rects de imagen de ADR-065) queda
 * en el marco presentado sin tocar un solo call site de esas funciones. Un
 * `restore()` de página sin `save()` previo cae de vuelta a `baseMatrix`, no
 * a la identidad cruda — es la misma CTM con la que arrancó el recorrido.
 */
class CtmTracker {
  private pageCurrent: Matrix2D;
  private readonly pageStack: Matrix2D[] = [];

  private insideAnnotationFlag = false;
  private annotationCurrent: Matrix2D = IDENTITY_MATRIX_2D;
  private readonly annotationStack: Matrix2D[] = [];
  // ADR-141 §2, mismo criterio que `baseMatrix` para la pila de página: la
  // semilla de la anotación vigente (`beginAnnotation.transform × CTM de
  // página`, fijada en `beginAnnotation`), no la identidad cruda. Un
  // `restore()` sin `save()` previo DENTRO de una anotación tiene que caer
  // de vuelta a esa semilla — es la misma CTM con la que arrancó la
  // anotación — y no a `IDENTITY_MATRIX_2D`, que ignora el flip/rotación de
  // la página y deja el texto de la anotación espejado en una página sin
  // rotar.
  private annotationSeed: Matrix2D = IDENTITY_MATRIX_2D;

  constructor(private readonly baseMatrix: Matrix2D) {
    this.pageCurrent = baseMatrix;
  }

  get current(): Matrix2D {
    return this.insideAnnotationFlag ? this.annotationCurrent : this.pageCurrent;
  }

  get isInsideAnnotation(): boolean {
    return this.insideAnnotationFlag;
  }

  save(): void {
    if (this.insideAnnotationFlag) {
      this.annotationStack.push(this.annotationCurrent);
    } else {
      this.pageStack.push(this.pageCurrent);
    }
  }

  restore(): void {
    if (this.insideAnnotationFlag) {
      this.annotationCurrent = this.annotationStack.pop() ?? this.annotationSeed;
    } else {
      this.pageCurrent = this.pageStack.pop() ?? this.baseMatrix;
    }
  }

  transform(m: Matrix2D): void {
    if (this.insideAnnotationFlag) {
      this.annotationCurrent = composeMatrix(this.annotationCurrent, m);
    } else {
      this.pageCurrent = composeMatrix(this.pageCurrent, m);
    }
  }

  // ADR-066 §2: beginAnnotation.transform × CTM (CTM = la de página vigente
  // en este punto del recorrido lineal). El resultado queda seedeado en la
  // pila de anotación, que arranca vacía e independiente.
  beginAnnotation(transform: Matrix2D): void {
    this.insideAnnotationFlag = true;
    this.annotationCurrent = composeMatrix(this.pageCurrent, transform);
    // ADR-141 §2: guarda la semilla de ESTA anotación para que `restore()`
    // tenga a qué caer de vuelta si el operator list de la anotación tiene
    // más `restore` que `save` (O-2, unbalanced restore).
    this.annotationSeed = this.annotationCurrent;
    this.annotationStack.length = 0;
  }

  endAnnotation(): void {
    this.insideAnnotationFlag = false;
    this.annotationCurrent = IDENTITY_MATRIX_2D;
    this.annotationSeed = IDENTITY_MATRIX_2D;
    this.annotationStack.length = 0;
  }
}

// ADR-066 §2, Contexto §3: forma de los argumentos de `beginAnnotation`
// ([id, rect, transform, matrix, isUsingOwnCanvas]). `matrix` es la de la
// appearance stream, y se compone después de `transform` (ADR-259 §3).
interface BeginAnnotationArgs {
  readonly id: string;
  readonly rect: readonly [number, number, number, number];
  readonly transform: Matrix2D;
}

function parseBeginAnnotationArgs(args: unknown): BeginAnnotationArgs | undefined {
  if (!Array.isArray(args) || args.length < 3) return undefined;
  const [id, rect, transform] = args as ReadonlyArray<unknown>;
  if (typeof id !== "string") return undefined;
  if (!isNumberArray(rect) || rect.length < 4) return undefined;
  if (!isNumberArray(transform) || transform.length < 6) return undefined;
  const matrix: unknown = args[3];
  const placed = toMatrix2D(transform);
  return {
    id,
    rect: [rect[0] ?? 0, rect[1] ?? 0, rect[2] ?? 0, rect[3] ?? 0],
    transform:
      isNumberArray(matrix) && matrix.length >= 6
        ? composeMatrix(placed, toMatrix2D(matrix))
        : placed,
  };
}

/*
 * El `rect` de `beginAnnotation` viaja en el mismo espacio crudo que
 * `item.transform` (`/Rect` en espacio de usuario de página, independiente de
 * cualquier CTM de content stream — ADR-066 §3, el oráculo). ADR-141 §2.4: se
 * compone con `viewport.transform` igual que el resto de la geometría del
 * módulo, aplicada a los CUATRO vértices (no a `[x0,y0]`/`[x1,y1]` como si
 * siguieran siendo esquinas opuestas del rectángulo compuesto — con rotación
 * en la composición ya no lo son necesariamente).
 */
function annotationRectToBoundingBox(
  rect: readonly [number, number, number, number],
  viewport: Matrix2D,
): BoundingBox {
  const [x0, y0, x1, y1] = rect;
  const corners: readonly Vector2[] = [
    applyMatrix(viewport, x0, y0),
    applyMatrix(viewport, x1, y0),
    applyMatrix(viewport, x0, y1),
    applyMatrix(viewport, x1, y1),
  ];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  return { x: xMin, y: yMin, width: xMax - xMin, height: yMax - yMin };
}

/*
 * ADR-066 §3 (Corrección 2026-08-10): el oráculo es de SOLAPAMIENTO, no de
 * contención estricta. El versor de ascenso extiende la caja del glifo más
 * allá de la línea de base, y el `rect` de una anotación está ajustado a la
 * tinta visible — un word legítimo puede salirse una fracción de punto (0,66
 * pt medido sobre la firma real, que con contención estricta se descartaba
 * entera). El umbral (intersección ≥ 50% del área del word) separa ese caso
 * (91,8% de solapamiento) de los dos modos de falla de composición medidos
 * en Contexto §3 (0% con `x = -679`, fuera de la página; solapamiento
 * marginal con `y = 0`, borde inferior) — casi dos órdenes de margen para
 * los dos lados.
 */
const ANNOTATION_RECT_OVERLAP_RATIO = 0.5;

function overlapRatioWithRect(word: BoundingBox, rect: BoundingBox): number {
  const overlapWidth = Math.max(
    0,
    Math.min(word.x + word.width, rect.x + rect.width) - Math.max(word.x, rect.x),
  );
  const overlapHeight = Math.max(
    0,
    Math.min(word.y + word.height, rect.y + rect.height) - Math.max(word.y, rect.y),
  );
  const wordArea = word.width * word.height;
  if (wordArea <= 0) return 0;
  return (overlapWidth * overlapHeight) / wordArea;
}

function overlapsAnnotationRectEnough(word: BoundingBox, rect: BoundingBox): boolean {
  return overlapRatioWithRect(word, rect) >= ANNOTATION_RECT_OVERLAP_RATIO;
}

interface AnnotationTextRun {
  readonly str: string;
  readonly transform: Matrix2D;
  readonly width: number;
  readonly height: number;
}

/*
 * ADR-066 §2 (corrección 2026-08-13): estado de texto de una anotación.
 *
 * La primera redacción componía `textMatrix × transformInterno ×
 * beginAnnotation.transform × CTM` y solo poblaba `textMatrix` desde
 * `setTextMatrix` (Tm). Eso alcanza para un appearance stream **aplanado**,
 * donde el cuerpo del glifo va metido en la escala de `Tm`; no alcanza para el
 * idioma normal de PDF, que pone el cuerpo en `Tf` y la posición en `Td`.
 *
 * El mismo documento en sus dos versiones lo muestra:
 *
 *   aplanado:  setTextMatrix [8,0,0,8,0,42.66] + setFont [f, 1]
 *   original:  setFont [f, 8]                  + moveText [0, 42.66]
 *
 * Con solo `Tm`, el original sale con cuerpo 1 en vez de 8, avances 8 veces
 * cortos y los cinco runs apilados en el mismo origen — cajas de 1 pt de ancho
 * en el lugar equivocado.
 *
 * La regla de PDF 32000-1 §9.4.4 es
 * `Trm = [Tfs·Th, 0, 0, Tfs, 0, Ts] × Tm × CTM`, y es la que se implementa:
 * `Tm` sigue viniendo de `setTextMatrix`/`moveText`/`nextLine`, y el cuerpo
 * (`Tfs`) y el escalado horizontal (`Th`) se aplican como factores. Las dos
 * formas quedan cubiertas por la misma fórmula.
 */
class TextState {
  private matrix: Matrix2D = IDENTITY_MATRIX_2D;
  private lineMatrix: Matrix2D = IDENTITY_MATRIX_2D;
  fontSize = 1; // Tfs
  horizontalScale = 1; // Th (Tz/100)
  charSpacing = 0; // Tc
  wordSpacing = 0; // Tw
  private leading = 0; // TL

  get textMatrix(): Matrix2D {
    return this.matrix;
  }

  /** BT: Tm y Tlm vuelven a la identidad. El cuerpo NO se resetea (Tf sobrevive a BT/ET). */
  beginText(): void {
    this.matrix = IDENTITY_MATRIX_2D;
    this.lineMatrix = IDENTITY_MATRIX_2D;
  }

  /** Tm: fija las dos matrices. */
  setMatrix(m: Matrix2D): void {
    this.matrix = m;
    this.lineMatrix = m;
  }

  /** Td: Tlm = translate(tx, ty) × Tlm; Tm = Tlm. */
  moveText(tx: number, ty: number): void {
    this.lineMatrix = composeMatrix(this.lineMatrix, [1, 0, 0, 1, tx, ty]);
    this.matrix = this.lineMatrix;
  }

  /** TD: como Td, y además fija el interlineado en -ty. */
  moveTextSetLeading(tx: number, ty: number): void {
    this.leading = -ty;
    this.moveText(tx, ty);
  }

  setLeading(value: number): void {
    this.leading = value;
  }

  /** ADR-259 §1: lo que escribe un `showText` corre `Tm`. `Tlm` no se toca. */
  advance(amount: number): void {
    this.matrix = composeMatrix(this.matrix, [1, 0, 0, 1, amount, 0]);
  }

  /** T*: Td(0, -TL). */
  nextLine(): void {
    this.moveText(0, -this.leading);
  }

  /** Estado que `save`/`restore` preservan (el resto es por bloque BT/ET). */
  snapshotGraphicsState(): TextGraphicsState {
    return {
      fontSize: this.fontSize,
      horizontalScale: this.horizontalScale,
      charSpacing: this.charSpacing,
      wordSpacing: this.wordSpacing,
    };
  }

  restoreGraphicsState(s: TextGraphicsState): void {
    this.fontSize = s.fontSize;
    this.horizontalScale = s.horizontalScale;
    this.charSpacing = s.charSpacing;
    this.wordSpacing = s.wordSpacing;
  }
}

interface TextGraphicsState {
  readonly fontSize: number;
  readonly horizontalScale: number;
  readonly charSpacing: number;
  readonly wordSpacing: number;
}

/*
 * ADR-068: corrección del origen que reporta `getTextContent`.
 *
 * `getTextContent()` aplica el word spacing (`Tw`) a los espacios que después
 * DESCARTA del `str`, y el renderer no lo aplica: para un run con espacios
 * iniciales y `Tw ≠ 0`, el `transform` del item queda a la izquierda de donde
 * el glifo se dibuja de verdad. Medido sobre la pericia: 90 espacios con
 * `Tw = -0,505618` desplazan el origen 58,3 pt — el reemplazo cae fuera del
 * texto.
 *
 * La corrección se expresa como un par de puntos: `from` es el origen que
 * `getTextContent` va a reportar (se reproduce exacto: 190,20 contra 190,20
 * medido) y `to` el que dibuja el renderer (248,93 contra 248,5 de tinta
 * real). `convertTextItemsToWords` solo corrige un item cuando su origen
 * coincide con un `from` — si la reproducción no acierta, el item queda
 * intacto y el comportamiento es el de siempre.
 */
interface TextOriginCorrection {
  readonly from: Vector2;
  readonly to: Vector2;
}

/** Tolerancia del match contra el origen reportado por `getTextContent`. */
const ORIGIN_CORRECTION_EPSILON = 0.05;

/*
 * ADR-102 §1: el flujo CONTINUO de glifos de una página, en orden de dibujo.
 *
 * Sin fronteras de run a propósito: las fronteras eran el problema.
 * `getTextContent()` re-segmenta el texto en fronteras propias, distintas de
 * las de dibujo, en una relación de muchos a muchos — medido, exigir que
 * coincidan (ADR-097 §2) acierta en el 0,2 % de los items de un cuento y en
 * el 2,9 % de los de un fallo judicial.
 */
interface PageGlyph {
  readonly unicode: string; // exactamente un carácter
  readonly x: number; // posición absoluta, espacio de página
  readonly y: number;
  readonly advance: number; // su propio avance, en unidades de página
}

/*
 * Índice por posición cuantizada, para no pagar O(items × glifos) en una
 * página densa. El bucket es de 0,1 pt y la tolerancia de 0,05, así que un
 * candidato válido cae en el bucket propio o en uno adyacente.
 */
const GLYPH_BUCKET = 10;

type GlyphIndex = ReadonlyMap<string, ReadonlyArray<number>>;

function indexGlyphs(glyphs: ReadonlyArray<PageGlyph>): GlyphIndex {
  const index = new Map<string, number[]>();
  for (let i = 0; i < glyphs.length; i += 1) {
    const glyph = glyphs[i];
    if (glyph === undefined) continue;
    const key = `${Math.round(glyph.x * GLYPH_BUCKET)}|${Math.round(glyph.y * GLYPH_BUCKET)}`;
    const bucket = index.get(key);
    if (bucket === undefined) index.set(key, [i]);
    else bucket.push(i);
  }
  return index;
}

/** Primer glifo cuya posición coincide con `(x, y)`, o `-1`. */
function findGlyphAt(
  glyphs: ReadonlyArray<PageGlyph>,
  index: GlyphIndex,
  x: number,
  y: number,
): number {
  const baseX = Math.round(x * GLYPH_BUCKET);
  const baseY = Math.round(y * GLYPH_BUCKET);
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const bucket = index.get(`${baseX + dx}|${baseY + dy}`);
      if (bucket === undefined) continue;
      for (const i of bucket) {
        const glyph = glyphs[i];
        if (
          glyph !== undefined &&
          Math.abs(glyph.x - x) <= ORIGIN_CORRECTION_EPSILON &&
          Math.abs(glyph.y - y) <= ORIGIN_CORRECTION_EPSILON
        ) {
          return i;
        }
      }
    }
  }
  return -1;
}

/*
 * ADR-102 §2: alinea `str` con el flujo a partir de `from`, devolviendo el
 * índice de glifo de cada carácter (`-1` para los que no tienen glifo), o
 * `undefined` si la alineación no llega hasta el final.
 *
 * Las dos segmentaciones no coinciden en cuántos espacios ven, y la tolerancia
 * va para los dos lados:
 *
 * - un espacio de la CADENA sin glifo detrás es uno que pdf.js sintetizó
 *   porque el productor separó las palabras moviendo el cursor (ADR-102 §2);
 * - un espacio del FLUJO que la cadena no trae es uno que pdf.js colapsó
 *   (ADR-108 §2). Se saltea la corrida entera de espacios y se reintenta.
 *
 * ADR-102 §3: esta alineación **es** el guard, y sigue siéndolo — todo
 * carácter visible exige su glifo exacto en orden. Lo único tolerante es la
 * cantidad de espacios, que es justo donde las segmentaciones difieren.
 */
function isBlankGlyph(glyph: PageGlyph | undefined): boolean {
  return glyph !== undefined && glyph.unicode.trim().length === 0;
}

function alignToGlyphs(
  glyphs: ReadonlyArray<PageGlyph>,
  str: string,
  from: number,
): ReadonlyArray<number> | undefined {
  const mapping: number[] = [];
  let cursor = from;
  for (const char of str) {
    if (glyphs[cursor]?.unicode === char) {
      mapping.push(cursor);
      cursor += 1;
      continue;
    }

    let ahead = cursor;
    while (isBlankGlyph(glyphs[ahead])) ahead += 1;
    if (ahead > cursor && glyphs[ahead]?.unicode === char) {
      mapping.push(ahead);
      cursor = ahead + 1;
      continue;
    }

    if (char === " ") {
      mapping.push(-1);
      continue;
    }
    return undefined;
  }
  return mapping;
}

/*
 * ADR-102 §1: agrega al flujo los glifos de un run de página, con su posición
 * absoluta y su avance ya en unidades de página.
 *
 * El avance por glifo es el de ADR-097 §1, verificado contra las métricas AFM
 * de Helvetica, MÁS el word spacing de ADR-108 §1. Que `Tw` faltara corría el
 * flujo ~1,2 pt por espacio, acumulativo dentro del run: sobre el encabezado
 * de una pericia la séptima palabra caía 9,0 pt a la derecha de su tinta, y
 * eso afectaba por igual a los items que empalmaban y a los que no. ADR-097 §4
 * queda superseded; su aritmética (§1), el prorrateo de reserva (§3) y la
 * instrumentación del empalme (§5) siguen.
 */
function appendRunGlyphs(into: PageGlyph[], args: unknown, text: TextState, ctm: Matrix2D): void {
  if (!Array.isArray(args) || args.length === 0) return;
  const glyphs: unknown = args[0];
  if (!Array.isArray(glyphs)) return;

  const composed = composeMatrix(ctm, text.textMatrix);
  const scale = Math.hypot(composed[0], composed[1]);
  // ADR-141 §2: `ctm` ya está compuesta con `viewport.transform` (el
  // CtmTracker arranca en `viewportMatrix`) — el fallback degenerado
  // (`Tm` sin parte lineal utilizable) tiene que salir de componer el eje
  // por defecto con `ctm`, no de un `(1,0)` crudo (mismo caso 20 que
  // `unitVectorOrDefault` en `convertTextItemsToWords`).
  const fallbackDir = scale === 0 ? composeVector(ctm, { x: 1, y: 0 }) : undefined;
  const dirX = fallbackDir?.x ?? composed[0] / scale;
  const dirY = fallbackDir?.y ?? composed[1] / scale;

  let accumulated = 0;
  for (const glyph of glyphs as ReadonlyArray<unknown>) {
    if (typeof glyph === "number") {
      // Ajuste de kerning de un TJ: avanza sin aportar carácter.
      accumulated += (-glyph / 1000) * text.fontSize * text.horizontalScale;
      continue;
    }
    if (!isRecord(glyph) || typeof glyph.unicode !== "string") continue;
    const width = typeof glyph.width === "number" ? glyph.width : 0;
    const wordSpacing = glyphTakesWordSpacing(glyph) ? text.wordSpacing : 0;
    const step =
      ((width / 1000) * text.fontSize + text.charSpacing + wordSpacing) * text.horizontalScale;
    const x = composed[4] + dirX * accumulated * scale;
    const y = composed[5] + dirY * accumulated * scale;
    // Una ligadura aporta su avance completo en el PRIMER carácter; los
    // siguientes quedan en la misma posición con avance 0, así que ningún
    // token arranca adentro de la ligadura.
    let first = true;
    for (const char of glyph.unicode) {
      into.push({ unicode: char, x, y, advance: first ? step * scale : 0 });
      first = false;
    }
    accumulated += step;
  }
}

function isWhitespaceGlyph(glyph: unknown): boolean {
  if (!isRecord(glyph)) return false;
  return typeof glyph.unicode === "string" && glyph.unicode.trim().length === 0;
}

/*
 * ADR-108 §1: a qué glifo le toca el word spacing. PDF 32000-1 §9.3.3 lo
 * restringe al código de **un byte** 32: en una fuente compuesta el espacio de
 * dos bytes NO lo lleva. pdf.js ya resuelve eso y lo deja en `glyph.isSpace`,
 * y su propio renderer decide con esa misma bandera
 * (`(glyph.isSpace ? wordSpacing : 0) + charSpacing`). Espejarla es lo que
 * pone al flujo de acuerdo con la tinta, y no es una heurística: es la misma
 * línea que dibuja.
 *
 * Medido sobre la pericia: el run de la fecha tiene 96 espacios y solo 7 con
 * `isSpace`. Tratarlos a todos por igual corría la caja 58,3 pt.
 */
function glyphTakesWordSpacing(glyph: Record<string, unknown>): boolean {
  return glyph["isSpace"] === true;
}

/*
 * ADR-259 §1: el avance completo de un `showText`, en espacio de texto y con el
 * escalado horizontal incluido. Es la misma cuenta por glifo que el flujo.
 */
function shownTextAdvance(args: unknown, text: TextState): number {
  const glyphs: unknown = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
  if (!Array.isArray(glyphs)) return 0;
  let total = 0;
  for (const glyph of glyphs as ReadonlyArray<unknown>) {
    if (typeof glyph === "number") {
      total += (-glyph / 1000) * text.fontSize * text.horizontalScale;
      continue;
    }
    if (!isRecord(glyph)) continue;
    const width = typeof glyph.width === "number" ? glyph.width : 0;
    const wordSpacing = glyphTakesWordSpacing(glyph) ? text.wordSpacing : 0;
    total +=
      ((width / 1000) * text.fontSize + text.charSpacing + wordSpacing) * text.horizontalScale;
  }
  return total;
}

/*
 * ADR-068: avance, en espacio de texto, de los glifos que preceden al primer
 * glifo visible de un run. Devuelve los dos totales —con y sin aplicar `Tw`—
 * porque la diferencia entre ambos ES el error de `getTextContent`.
 */
function leadingAdvance(
  glyphs: ReadonlyArray<unknown>,
  text: TextState,
): { readonly withWordSpacing: number; readonly withoutWordSpacing: number } {
  let withWordSpacing = 0;
  let withoutWordSpacing = 0;

  for (const glyph of glyphs) {
    if (typeof glyph === "number") {
      // Ajuste de kerning de un TJ: desplaza igual en los dos escenarios.
      const kerning = (-glyph / 1000) * text.fontSize * text.horizontalScale;
      withWordSpacing += kerning;
      withoutWordSpacing += kerning;
      continue;
    }
    if (!isWhitespaceGlyph(glyph)) break; // primer glifo visible: se corta
    const width = isRecord(glyph) && typeof glyph.width === "number" ? glyph.width : 0;
    const base = ((width / 1000) * text.fontSize + text.charSpacing) * text.horizontalScale;
    // `to` tiene que quedar donde el flujo pone el primer glifo visible, así que
    // usa la misma regla de `Tw` que él (ADR-108 §1); `from` reproduce lo que
    // reporta `getTextContent`, que lo aplica a todo espacio.
    const drawn = isRecord(glyph) && glyphTakesWordSpacing(glyph);
    withoutWordSpacing += base + (drawn ? text.wordSpacing * text.horizontalScale : 0);
    withWordSpacing += base + text.wordSpacing * text.horizontalScale;
  }

  return { withWordSpacing, withoutWordSpacing };
}

/*
 * ADR-068: par `from`/`to` para un run de página, o `undefined` si no hay nada
 * que corregir (sin `Tw`, sin espacios iniciales, o diferencia despreciable).
 */
function buildOriginCorrection(
  args: unknown,
  text: TextState,
  ctm: Matrix2D,
): TextOriginCorrection | undefined {
  if (text.wordSpacing === 0) return undefined;
  if (!Array.isArray(args) || args.length === 0) return undefined;
  const glyphs: unknown = args[0];
  if (!Array.isArray(glyphs)) return undefined;

  const advance = leadingAdvance(glyphs as ReadonlyArray<unknown>, text);
  const delta = advance.withoutWordSpacing - advance.withWordSpacing;
  if (Math.abs(delta) < ORIGIN_CORRECTION_EPSILON) return undefined;

  const composed = composeMatrix(ctm, text.textMatrix);
  const origin: Vector2 = { x: composed[4], y: composed[5] };
  const displace = (amount: number): Vector2 => ({
    x: origin.x + composed[0] * amount,
    y: origin.y + composed[1] * amount,
  });

  return { from: displace(advance.withWordSpacing), to: displace(advance.withoutWordSpacing) };
}

/*
 * ADR-066 §1, Contexto §2: reconstruye un run de `showText`/`showSpacedText`
 * dentro de una anotación. `args[0]` es el array de glifos que pdf.js ya
 * resolvió (cada uno con `.unicode`/`.width`; los números sueltos son
 * ajustes de kerning de un TJ y se ignoran — no aportan texto y su aporte al
 * avance es marginal frente a la aproximación de ancho uniforme que ADR-020
 * §1 ya acepta para el resto del módulo).
 *
 * `width`/`height` no vienen dados (a diferencia de `getTextContent()`, este
 * operator list no trae `item.width`/`item.height`): se derivan igual que el
 * resto de la geometría del módulo, de la matriz compuesta. `height` es la
 * magnitud del versor de ascenso (el mismo "cuerpo" que ADR-066, Contexto §3
 * verifica a mano: cuerpo 8 para `[0,8,-8,0,...]`). `width` suma el `.width`
 * de cada glifo —unidades de glifo, 1/1000 em, la convención universal de PDF
 * fuera de fuentes Type3 (PDF 32000-1 §9.2.4)— escalado por la magnitud del
 * versor de avance, que ya incluye cualquier escala de `Tm`/CTM acumulada.
 */
function buildAnnotationTextRun(
  args: unknown,
  text: TextState,
  ctm: Matrix2D,
): AnnotationTextRun | undefined {
  if (!Array.isArray(args) || args.length === 0) return undefined;
  const glyphs: unknown = args[0];
  if (!Array.isArray(glyphs)) return undefined;

  let str = "";
  let totalGlyphWidth = 0;
  for (const glyph of glyphs as ReadonlyArray<unknown>) {
    if (typeof glyph === "number") continue; // ajuste de kerning (TJ), ver comentario arriba
    if (!isRecord(glyph)) continue;
    if (typeof glyph.unicode === "string") str += glyph.unicode;
    if (typeof glyph.width === "number") totalGlyphWidth += glyph.width;
  }
  if (str.trim().length === 0) return undefined;

  // ADR-066 §2 (corrección): Trm = [Tfs·Th, 0, 0, Tfs, 0, Ts] × Tm × CTM. El
  // cuerpo y el escalado horizontal entran como factores sobre las magnitudes
  // de `Tm × CTM`, así que cubren tanto el appearance stream aplanado (cuerpo
  // en la escala de Tm, Tfs = 1) como el idioma normal (Tfs = cuerpo, Tm de
  // Td). Ver el doc de `TextState`.
  const composed = composeMatrix(ctm, text.textMatrix);
  const dirMagnitude = Math.hypot(composed[0], composed[1]) * text.fontSize * text.horizontalScale;
  const upMagnitude = Math.hypot(composed[2], composed[3]) * text.fontSize;

  return {
    str,
    transform: composed,
    width: (totalGlyphWidth / 1000) * dirMagnitude,
    height: upMagnitude,
  };
}

/**
 * ADR-245 §2: lo que el recorrido junta para decidir si la página es un
 * escaneo con capa invisible. `hiddenByWriting` es la condición 2 en sus dos
 * primeras formas (modo de dibujo, opacidad); las corridas de glifos y los
 * pintados de imagen de página alcanzan para la tercera (el texto dibujado
 * antes de una imagen que lo tapa).
 */
interface HiddenLayerSignals {
  readonly hiddenByWriting: boolean;
  readonly glyphRuns: ReadonlyArray<{
    readonly start: number;
    readonly end: number;
    readonly opIndex: number;
  }>;
  readonly pageImagePlacements: ReadonlyArray<{
    readonly opIndex: number;
    readonly rect: BoundingBox;
  }>;
}

interface AnnotationsAndImages {
  readonly imageRects: ReadonlyArray<BoundingBox>;
  readonly rasterCandidates: ReadonlyArray<{
    readonly nativeWidth: number | undefined;
    readonly nativeHeight: number | undefined;
    readonly ctm: Matrix2D;
  }>;
  readonly hasAdditionalPainting: boolean;
  /** ADR-243 §9: cada pintado de imagen (no máscara), con su índice de operador y su CTM. */
  readonly imagePaints: ReadonlyArray<{ readonly opIndex: number; readonly ctm: Matrix2D }>;
  readonly annotationWords: ReadonlyArray<Word>;
  // ADR-068: origen real de los runs de PÁGINA cuyo `transform` de
  // `getTextContent` viene desplazado por el word spacing.
  readonly originCorrections: ReadonlyArray<TextOriginCorrection>;
  // ADR-102 §1: flujo continuo de glifos de la página, en orden de dibujo.
  readonly pageGlyphs: ReadonlyArray<PageGlyph>;
  readonly hiddenLayerSignals: HiddenLayerSignals;
}

/** ADR-245 §2: estado gráfico que decide si el texto se ve (Tr, ca, CA). */
interface TextVisibilityState {
  readonly renderMode: number;
  readonly fillAlpha: number;
  readonly strokeAlpha: number;
}

const INITIAL_TEXT_VISIBILITY: TextVisibilityState = {
  renderMode: 0,
  fillAlpha: 1,
  strokeAlpha: 1,
};

/*
 * ADR-245 §2, condición 2: un glifo no se ve por cómo está escrito si el modo
 * de dibujo es invisible (3) o de solo recorte (7); si la opacidad de relleno
 * es 0 y el modo rellena (0, 2, 4, 6); o si la opacidad de trazo es 0 y el
 * modo es de solo trazo (1).
 */
function isWrittenInvisible(state: TextVisibilityState): boolean {
  const { renderMode, fillAlpha, strokeAlpha } = state;
  if (renderMode === 3 || renderMode === 7) return true;
  if (
    fillAlpha <= 0 &&
    (renderMode === 0 || renderMode === 2 || renderMode === 4 || renderMode === 6)
  )
    return true;
  return strokeAlpha <= 0 && renderMode === 1;
}

/** Aplica las parejas [clave, valor] de un `setGState` que importan acá (`ca` y `CA`). */
function applyGStateAlpha(state: TextVisibilityState, args: unknown): TextVisibilityState {
  const pairs: unknown = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
  if (!Array.isArray(pairs)) return state;
  let { fillAlpha, strokeAlpha } = state;
  for (const pair of pairs as ReadonlyArray<unknown>) {
    if (!Array.isArray(pair)) continue;
    const [key, value] = pair as ReadonlyArray<unknown>;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (key === "ca") fillAlpha = value;
    else if (key === "CA") strokeAlpha = value;
  }
  return { ...state, fillAlpha, strokeAlpha };
}

/*
 * Pasada única sobre el operator list que ya pide la compuerta 1 (ADR-065
 * §1): compone la CTM con la pila dual de CtmTracker y produce, a la vez,
 * (a) el texto de las anotaciones (ADR-066 §1-§4) y (c) los rectángulos de
 * imagen de la compuerta 1, corregidos para aplicar el `transform` de
 * `beginAnnotation` cuando la imagen está dentro de una anotación (ADR-066
 * §5). No hay una segunda llamada a `getOperatorList()` ni una pila
 * compartida entre página y anotación (ADR-066 §2).
 */
function walkOperatorListForAnnotationsAndImages(
  operatorList: OperatorListLike,
  pageIndex: number,
  viewportMatrix: Matrix2D,
  documentId: string,
  logger: ILogger,
): AnnotationsAndImages {
  const ctm = new CtmTracker(viewportMatrix);
  const imageRects: BoundingBox[] = [];
  const rasterCandidates: Array<{
    readonly nativeWidth: number | undefined;
    readonly nativeHeight: number | undefined;
    readonly ctm: Matrix2D;
  }> = [];
  let hasAdditionalPainting = false;
  const imagePaints: { opIndex: number; ctm: Matrix2D }[] = [];
  const annotationWords: Word[] = [];
  const originCorrections: TextOriginCorrection[] = [];
  const pageGlyphs: PageGlyph[] = [];
  // ADR-245 §2: lo que el mismo recorrido junta para la regla del escaneo con
  // capa invisible. No agrega una pasada ni cambia lo que ya se calcula.
  let visibility: TextVisibilityState = INITIAL_TEXT_VISIBILITY;
  const visibilityStack: TextVisibilityState[] = [];
  let visibilityBeforeAnnotation:
    | { readonly state: TextVisibilityState; readonly stack: ReadonlyArray<TextVisibilityState> }
    | undefined;
  let hiddenByWriting = false;
  const glyphRuns: { start: number; end: number; opIndex: number }[] = [];
  const pageImagePlacements: { opIndex: number; rect: BoundingBox }[] = [];

  const text = new TextState();
  // El cuerpo y el escalado horizontal son estado gráfico: `save`/`restore` los
  // preservan (ADR-066 §2, corrección). El appearance stream real envuelve cada
  // run en su propio `save`/`restore`.
  const textStateStack: ReturnType<TextState["snapshotGraphicsState"]>[] = [];
  let currentAnnotationRect: BoundingBox | undefined;
  let currentAnnotationId = "";

  const { fnArray, argsArray } = operatorList;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];

    // ADR-245 §2: estas cuatro cosas solo alimentan la visibilidad del texto y
    // NO consumen el operador: siguen su camino de siempre (los dos primeros,
    // como operadores desconocidos que cuentan como pintado).
    if (fn === OPS.setTextRenderingMode) {
      const mode = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
      if (typeof mode === "number" && Number.isFinite(mode)) {
        visibility = { ...visibility, renderMode: mode };
      }
    } else if (fn === OPS.setGState) {
      visibility = applyGStateAlpha(visibility, args);
    } else if (fn === OPS.paintFormXObjectBegin) {
      // ADR-259 §2: un Form guarda el estado gráfico y aplica su matriz.
      visibilityStack.push(visibility);
      ctm.save();
      textStateStack.push(text.snapshotGraphicsState());
      const matrix = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
      if (isNumberArray(matrix) && matrix.length >= 6) ctm.transform(toMatrix2D(matrix));
    } else if (fn === OPS.paintFormXObjectEnd) {
      visibility = visibilityStack.pop() ?? visibility;
      ctm.restore();
      const restored = textStateStack.pop();
      if (restored !== undefined) text.restoreGraphicsState(restored);
    }

    if (fn === OPS.save) {
      ctm.save();
      textStateStack.push(text.snapshotGraphicsState());
      visibilityStack.push(visibility);
    } else if (fn === OPS.restore) {
      ctm.restore();
      const restored = textStateStack.pop();
      if (restored !== undefined) text.restoreGraphicsState(restored);
      visibility = visibilityStack.pop() ?? visibility;
    } else if (fn === OPS.transform) {
      if (isNumberArray(args) && args.length >= 6) {
        ctm.transform(toMatrix2D(args));
      }
    } else if (fn === OPS.beginAnnotation) {
      const parsed = parseBeginAnnotationArgs(args);
      if (parsed !== undefined) {
        ctm.beginAnnotation(parsed.transform);
        currentAnnotationRect = annotationRectToBoundingBox(parsed.rect, viewportMatrix);
        currentAnnotationId = parsed.id;
      } else {
        // Forma inesperada de beginAnnotation: se preserva la separación de
        // pilas (trampa 2) igual, pero sin rect no hay oráculo contra el que
        // validar (ADR-066 §3), así que no se extrae texto de esta anotación.
        ctm.beginAnnotation(IDENTITY_MATRIX_2D);
        currentAnnotationRect = undefined;
        currentAnnotationId = "";
      }
      text.beginText();
      text.fontSize = 1;
      text.horizontalScale = 1;
      textStateStack.length = 0;
      // ADR-245 §2: la anotación tiene su propio estado gráfico, y al terminar
      // la página vuelve al que tenía.
      visibilityBeforeAnnotation = { state: visibility, stack: [...visibilityStack] };
      visibilityStack.length = 0;
    } else if (fn === OPS.endAnnotation) {
      ctm.endAnnotation();
      currentAnnotationRect = undefined;
      currentAnnotationId = "";
      text.beginText();
      textStateStack.length = 0;
      if (visibilityBeforeAnnotation !== undefined) {
        visibility = visibilityBeforeAnnotation.state;
        visibilityStack.length = 0;
        visibilityStack.push(...visibilityBeforeAnnotation.stack);
        visibilityBeforeAnnotation = undefined;
      }
    } else if (fn === OPS.beginText) {
      text.beginText();
    } else if (fn === OPS.setTextMatrix) {
      if (isNumberArray(args) && args.length >= 6) {
        text.setMatrix(toMatrix2D(args));
      }
    } else if (fn === OPS.setFont) {
      // args = [nombre, tamaño]; el tamaño es Tfs (ADR-066 §2, corrección).
      const size = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[1] : undefined;
      if (typeof size === "number" && Number.isFinite(size)) text.fontSize = size;
    } else if (fn === OPS.setHScale) {
      const scale = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
      if (typeof scale === "number" && Number.isFinite(scale)) text.horizontalScale = scale / 100;
    } else if (fn === OPS.setCharSpacing) {
      const value = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
      if (typeof value === "number" && Number.isFinite(value)) text.charSpacing = value;
    } else if (fn === OPS.setWordSpacing) {
      const value = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
      if (typeof value === "number" && Number.isFinite(value)) text.wordSpacing = value;
    } else if (fn === OPS.moveText) {
      if (isNumberArray(args) && args.length >= 2) text.moveText(args[0] ?? 0, args[1] ?? 0);
    } else if (fn === OPS.setLeadingMoveText) {
      if (isNumberArray(args) && args.length >= 2)
        text.moveTextSetLeading(args[0] ?? 0, args[1] ?? 0);
    } else if (fn === OPS.setLeading) {
      const leading = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
      if (typeof leading === "number" && Number.isFinite(leading)) text.setLeading(leading);
    } else if (fn === OPS.nextLine) {
      text.nextLine();
    } else if (ctm.isInsideAnnotation && (fn === OPS.showText || fn === OPS.showSpacedText)) {
      hasAdditionalPainting = true;
      const run = buildAnnotationTextRun(args, text, ctm.current);
      if (run !== undefined) {
        // ADR-097 §3: el camino de anotaciones NO usa la tabla de avances —
        // acá la cadena y la geometría salen de la misma fuente, así que no
        // hay dos fuentes que empalmar.
        // `run.transform` sale de `ctm.current`, ya compuesto con
        // `viewport.transform` (ADR-141 §2: el CtmTracker arranca en
        // `viewportMatrix`) — se deja `viewportMatrix` en su default
        // identidad para no componer dos veces.
        const { words } = convertTextItemsToWords(
          {
            items: [
              { str: run.str, transform: run.transform, width: run.width, height: run.height },
            ],
          },
          pageIndex,
        );
        for (const word of words) {
          if (currentAnnotationRect === undefined) continue;
          if (overlapsAnnotationRectEnough(word.bbox, currentAnnotationRect)) {
            annotationWords.push(word);
          } else {
            // ADR-066 §3: si la composición falló, la posición no es
            // confiable — se descarta en vez de recortar al rect.
            logger.warn("Word de anotación fuera del rect: se descarta (ADR-066 §3).", {
              documentId,
              pageIndex,
              annotationId: currentAnnotationId,
            });
          }
        }
      }
      text.advance(shownTextAdvance(args, text));
    } else if (!ctm.isInsideAnnotation && (fn === OPS.showText || fn === OPS.showSpacedText)) {
      hasAdditionalPainting = true;
      // ADR-068: el texto de página lo extrae `getTextContent()`; de este
      // recorrido salen la corrección del origen (ver `buildOriginCorrection`)
      // y —ADR-102 §1— los glifos del run, al flujo continuo de la página.
      const correction = buildOriginCorrection(args, text, ctm.current);
      if (correction !== undefined) originCorrections.push(correction);
      const glyphStart = pageGlyphs.length;
      appendRunGlyphs(pageGlyphs, args, text, ctm.current);
      // ADR-245 §2: un espacio escrito invisible no cuenta; hace falta un glifo
      // visible por escrito que no se vea.
      glyphRuns.push({ start: glyphStart, end: pageGlyphs.length, opIndex: i });
      text.advance(shownTextAdvance(args, text));
      if (!hiddenByWriting && isWrittenInvisible(visibility)) {
        for (let g = glyphStart; g < pageGlyphs.length; g++) {
          if (!isBlankGlyph(pageGlyphs[g])) {
            hiddenByWriting = true;
            break;
          }
        }
      }
    } else if (fn !== undefined && IMAGE_PAINT_OPS.has(fn)) {
      // ADR-066 §5: `ctm.current` ya aplica beginAnnotation.transform cuando
      // la imagen está dentro de una anotación — corrige el defecto latente
      // de ADR-065, Contexto §4.
      const paintedRect = imageRectFromCTM(ctm.current);
      imageRects.push(paintedRect);
      if (!ctm.isInsideAnnotation) pageImagePlacements.push({ opIndex: i, rect: paintedRect });
      if (fn === OPS.paintImageMaskXObject) {
        // A mask is not a demonstrably self-contained raster for this ADR.
        hasAdditionalPainting = true;
        continue;
      }
      imagePaints.push({ opIndex: i, ctm: ctm.current });
      const imageArgs = Array.isArray(args) ? (args as ReadonlyArray<unknown>) : [];
      const inlineDimensions =
        fn === OPS.paintInlineImageXObject && isRecord(imageArgs[0]) ? imageArgs[0] : undefined;
      const nativeWidth =
        typeof imageArgs[1] === "number"
          ? imageArgs[1]
          : inlineDimensions !== undefined && typeof inlineDimensions.width === "number"
            ? inlineDimensions.width
            : undefined;
      const nativeHeight =
        typeof imageArgs[2] === "number"
          ? imageArgs[2]
          : inlineDimensions !== undefined && typeof inlineDimensions.height === "number"
            ? inlineDimensions.height
            : undefined;
      rasterCandidates.push({ nativeWidth, nativeHeight, ctm: ctm.current });
    } else if (fn !== undefined) {
      // Unknown operators are treated as painting: preserving the cap requires
      // proof that the image is the complete painted content.
      if (!NON_PAINTING_OPS.has(fn)) hasAdditionalPainting = true;
    }
  }

  return {
    imageRects,
    rasterCandidates,
    hasAdditionalPainting,
    imagePaints,
    annotationWords,
    originCorrections,
    pageGlyphs,
    hiddenLayerSignals: { hiddenByWriting, glyphRuns, pageImagePlacements },
  };
}

/** Fracción de la página que cubre un rectángulo, recortado a la página. */
function pageCoverageOf(rect: BoundingBox, pageWidth: number, pageHeight: number): number {
  const pageArea = pageWidth * pageHeight;
  if (pageArea <= 0) return 0;
  const width = Math.min(rect.x + rect.width, pageWidth) - Math.max(rect.x, 0);
  const height = Math.min(rect.y + rect.height, pageHeight) - Math.max(rect.y, 0);
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / pageArea;
}

/*
 * ADR-245 §2: una página con palabras nativas es un escaneo con capa invisible
 * si (1) una imagen cubre al menos HIDDEN_LAYER_MIN_IMAGE_COVERAGE de la página,
 * por rectángulo y nunca sumando imágenes, y (2) al menos un glifo que no es un
 * espacio no se ve por cómo está escrito: por su modo de dibujo o su opacidad
 * (`hiddenByWriting`), o porque se dibujó antes de una imagen que cubre al menos
 * HIDDEN_LAYER_COVERING_IMAGE_COVERAGE y tapa el punto donde empieza. No usa la
 * prueba de visibilidad ni ningún dibujo de la página.
 */
function isScanWithInvisibleLayer(
  signals: HiddenLayerSignals,
  glyphs: ReadonlyArray<PageGlyph>,
  pageWidth: number,
  pageHeight: number,
): boolean {
  const covers = signals.pageImagePlacements.map((placement) => ({
    opIndex: placement.opIndex,
    rect: placement.rect,
    coverage: pageCoverageOf(placement.rect, pageWidth, pageHeight),
  }));
  if (!covers.some((c) => c.coverage >= HIDDEN_LAYER_MIN_IMAGE_COVERAGE)) return false;
  if (signals.hiddenByWriting) return true;

  const covering = covers.filter((c) => c.coverage >= HIDDEN_LAYER_COVERING_IMAGE_COVERAGE);
  if (covering.length === 0) return false;
  for (const run of signals.glyphRuns) {
    for (const cover of covering) {
      if (cover.opIndex <= run.opIndex) continue;
      const { x, y, width, height } = cover.rect;
      for (let g = run.start; g < run.end; g++) {
        const glyph = glyphs[g];
        if (glyph === undefined || isBlankGlyph(glyph)) continue;
        if (glyph.x >= x && glyph.x <= x + width && glyph.y >= y && glyph.y <= y + height) {
          return true;
        }
      }
    }
  }
  return false;
}

const THUMB_SIDE = 16;

/** Una miniatura de 16 × 16 RGBA, promediando los píxeles de la imagen decodificada por pdfjs. */
function thumbnailOf(image: unknown): Uint8Array | undefined {
  if (!isRecord(image)) return undefined;
  const { width, height } = image;
  if (typeof width !== "number" || typeof height !== "number" || width < 1 || height < 1)
    return undefined;
  let rgba: ArrayLike<number> | undefined;
  let channels = 4;
  if (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray) {
    const kind = image.kind;
    if (kind === 3) channels = 4;
    else if (kind === 2) channels = 3;
    else return undefined;
    rgba = image.data;
  } else if (typeof OffscreenCanvas !== "undefined" && image.bitmap !== undefined) {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (context === null) return undefined;
    context.drawImage(image.bitmap as ImageBitmap, 0, 0);
    rgba = context.getImageData(0, 0, width, height).data;
  }
  if (rgba === undefined || rgba.length < width * height * channels) return undefined;
  const out = new Uint8Array(THUMB_SIDE * THUMB_SIDE * 4);
  for (let ty = 0; ty < THUMB_SIDE; ty += 1) {
    const y0 = Math.floor((ty * height) / THUMB_SIDE);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / THUMB_SIDE));
    for (let tx = 0; tx < THUMB_SIDE; tx += 1) {
      const x0 = Math.floor((tx * width) / THUMB_SIDE);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / THUMB_SIDE));
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const at = (y * width + x) * channels;
          sum[0] = (sum[0] ?? 0) + (rgba[at] ?? 0);
          sum[1] = (sum[1] ?? 0) + (rgba[at + 1] ?? 0);
          sum[2] = (sum[2] ?? 0) + (rgba[at + 2] ?? 0);
          sum[3] = (sum[3] ?? 0) + (channels === 4 ? (rgba[at + 3] ?? 255) : 255);
          count += 1;
        }
      }
      const to = (ty * THUMB_SIDE + tx) * 4;
      for (let c = 0; c < 4; c += 1) out[to + c] = Math.round((sum[c] ?? 0) / count);
    }
  }
  return out;
}

/** Las miniaturas de las imágenes que pinta la página, por índice de operador; se leen antes del `cleanup()`. */
function collectThumbnails(
  pageProxy: PDFPageProxy,
  operatorList: OperatorListLike,
): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  for (let i = 0; i < operatorList.fnArray.length; i += 1) {
    const fn = operatorList.fnArray[i];
    const args = operatorList.argsArray[i];
    let image: unknown;
    try {
      if (fn === OPS.paintImageXObject && Array.isArray(args) && typeof args[0] === "string") {
        const id = args[0];
        image = pageProxy.objs.has(id) ? pageProxy.objs.get(id) : pageProxy.commonObjs.get(id);
      } else if (fn === OPS.paintInlineImageXObject && Array.isArray(args)) {
        image = args[0];
      } else continue;
    } catch {
      continue;
    }
    const thumbnail = thumbnailOf(image);
    if (thumbnail !== undefined) out.set(i, thumbnail);
  }
  return out;
}

function deriveOcrDpiCap(
  requiresOCR: boolean,
  rasterCandidates: ReadonlyArray<{
    readonly nativeWidth: number | undefined;
    readonly nativeHeight: number | undefined;
    readonly ctm: Matrix2D;
  }>,
  hasAdditionalPainting: boolean,
): number | undefined {
  if (!requiresOCR || hasAdditionalPainting || rasterCandidates.length !== 1) return undefined;
  const candidate = rasterCandidates[0];
  if (candidate === undefined) return undefined;
  const { nativeWidth, nativeHeight, ctm } = candidate;
  if (
    nativeWidth === undefined ||
    nativeHeight === undefined ||
    !Number.isFinite(nativeWidth) ||
    !Number.isFinite(nativeHeight) ||
    nativeWidth <= 0 ||
    nativeHeight <= 0
  )
    return undefined;
  const axisX = Math.hypot(ctm[0], ctm[1]);
  const axisY = Math.hypot(ctm[2], ctm[3]);
  if (!Number.isFinite(axisX) || !Number.isFinite(axisY) || axisX <= 0 || axisY <= 0) {
    return undefined;
  }
  const cap = Math.ceil(72 * Math.max(nativeWidth / axisX, nativeHeight / axisY));
  return Number.isFinite(cap) && cap > 0 ? cap : undefined;
}

// Filtro por rectángulo (ADR-065 §1): descarta imágenes < 1% del área de
// página, evaluado por rectángulo individual — nunca sobre el agregado.
function isLargeEnoughImage(rect: BoundingBox, pageWidth: number, pageHeight: number): boolean {
  const pageArea = pageWidth * pageHeight;
  if (pageArea <= 0) return false;
  const rectArea = Math.max(0, rect.width) * Math.max(0, rect.height);
  return rectArea / pageArea >= OCR_REGION_MIN_IMAGE_AREA_RATIO;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/*
 * Dilatación de un bbox nativo (ADR-065 §1): 0,5× el cuerpo del glifo
 * (bbox.height) por lado en horizontal, 0,8× por lado en vertical — evita que
 * el interlineado cuente como hueco.
 */
function dilatedWordBBox(bbox: BoundingBox): BoundingBox {
  const dx = bbox.height * OCR_REGION_WORD_DILATION_HORIZONTAL;
  const dy = bbox.height * OCR_REGION_WORD_DILATION_VERTICAL;
  return {
    x: bbox.x - dx,
    y: bbox.y - dy,
    width: bbox.width + 2 * dx,
    height: bbox.height + 2 * dy,
  };
}

interface CellRect {
  readonly rowStart: number;
  readonly rowEnd: number; // inclusive
  readonly colStart: number;
  readonly colEnd: number; // inclusive
}

// Grilla de 64×64 celdas de LA PÁGINA (ADR-065 §1): true = celda cubierta por
// el bbox dilatado de alguna palabra nativa.
function buildOccupancyGrid(
  words: ReadonlyArray<Word>,
  pageWidth: number,
  pageHeight: number,
): boolean[][] {
  const grid: boolean[][] = Array.from({ length: OCR_REGION_GRID_SIZE }, () =>
    new Array<boolean>(OCR_REGION_GRID_SIZE).fill(false),
  );
  if (pageWidth <= 0 || pageHeight <= 0) return grid;

  const cellWidth = pageWidth / OCR_REGION_GRID_SIZE;
  const cellHeight = pageHeight / OCR_REGION_GRID_SIZE;

  for (const word of words) {
    const dilated = dilatedWordBBox(word.bbox);
    const range = cellRangeOf(dilated, cellWidth, cellHeight);

    for (let row = range.rowStart; row <= range.rowEnd; row++) {
      const gridRow = grid[row];
      if (gridRow === undefined) continue;
      for (let col = range.colStart; col <= range.colEnd; col++) {
        gridRow[col] = true;
      }
    }
  }

  return grid;
}

function cellRangeOf(rect: BoundingBox, cellWidth: number, cellHeight: number): CellRect {
  const colStart = clamp(Math.floor(rect.x / cellWidth), 0, OCR_REGION_GRID_SIZE - 1);
  const colEnd = clamp(
    Math.ceil((rect.x + rect.width) / cellWidth) - 1,
    0,
    OCR_REGION_GRID_SIZE - 1,
  );
  const rowStart = clamp(Math.floor(rect.y / cellHeight), 0, OCR_REGION_GRID_SIZE - 1);
  const rowEnd = clamp(
    Math.ceil((rect.y + rect.height) / cellHeight) - 1,
    0,
    OCR_REGION_GRID_SIZE - 1,
  );
  return { rowStart, rowEnd, colStart, colEnd };
}

function imageCellRange(image: BoundingBox, pageWidth: number, pageHeight: number): CellRect {
  return cellRangeOf(image, pageWidth / OCR_REGION_GRID_SIZE, pageHeight / OCR_REGION_GRID_SIZE);
}

function cellRectToBoundingBox(rect: CellRect, pageWidth: number, pageHeight: number): BoundingBox {
  const cellWidth = pageWidth / OCR_REGION_GRID_SIZE;
  const cellHeight = pageHeight / OCR_REGION_GRID_SIZE;
  return {
    x: rect.colStart * cellWidth,
    y: rect.rowStart * cellHeight,
    width: (rect.colEnd - rect.colStart + 1) * cellWidth,
    height: (rect.rowEnd - rect.rowStart + 1) * cellHeight,
  };
}

// El rectángulo se clampea al rect de la imagen antes de emitirse (ADR-065
// §1): la cuantización de la grilla lo hace desbordar.
function clampRectToImage(rect: BoundingBox, image: BoundingBox): BoundingBox {
  const x = Math.max(rect.x, image.x);
  const y = Math.max(rect.y, image.y);
  const right = Math.min(rect.x + rect.width, image.x + image.width);
  const bottom = Math.min(rect.y + rect.height, image.y + image.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

interface HistogramRect {
  readonly area: number;
  readonly left: number; // índice inclusive
  readonly right: number; // índice inclusive
  readonly height: number;
}

// Mayor rectángulo en un histograma (pila monótona), O(n) por fila — la mitad
// del algoritmo de "mayor rectángulo vacío en matriz binaria" (ADR-065 §1).
function largestRectInHistogram(heights: ReadonlyArray<number>): HistogramRect | undefined {
  const stack: number[] = [];
  let best: HistogramRect | undefined;

  for (let i = 0; i <= heights.length; i++) {
    const currentHeight = i < heights.length ? (heights[i] ?? 0) : 0;
    while (stack.length > 0) {
      const topIndex = stack[stack.length - 1];
      if (topIndex === undefined) break;
      const topHeight = heights[topIndex] ?? 0;
      if (currentHeight >= topHeight) break;
      stack.pop();
      const leftNeighbor = stack.length === 0 ? undefined : stack[stack.length - 1];
      const left = leftNeighbor === undefined ? 0 : leftNeighbor + 1;
      const area = topHeight * (i - left);
      if (topHeight > 0 && (best === undefined || area > best.area)) {
        best = { area, left, right: i - 1, height: topHeight };
      }
    }
    stack.push(i);
  }

  return best;
}

interface CellRectResult extends CellRect {
  readonly areaCells: number;
}

/*
 * Mayor rectángulo axis-aligned de celdas NO ocupadas, restringido al rango
 * de celdas de una imagen (ADR-065 §1: "dentro de cada imagen se busca el
 * mayor rectángulo vacío axis-aligned"). `undefined` si no hay ninguna celda
 * vacía en ese rango.
 */
function largestEmptyCellRect(
  grid: ReadonlyArray<ReadonlyArray<boolean>>,
  range: CellRect,
): CellRectResult | undefined {
  const width = range.colEnd - range.colStart + 1;
  if (width <= 0 || range.rowEnd - range.rowStart + 1 <= 0) return undefined;

  const heights = new Array<number>(width).fill(0);
  let best: CellRectResult | undefined;

  for (let row = range.rowStart; row <= range.rowEnd; row++) {
    const gridRow = grid[row];
    for (let col = 0; col < width; col++) {
      const occupied = gridRow?.[range.colStart + col] ?? true;
      heights[col] = occupied ? 0 : (heights[col] ?? 0) + 1;
    }

    const rowBest = largestRectInHistogram(heights);
    if (rowBest !== undefined && (best === undefined || rowBest.area > best.areaCells)) {
      best = {
        rowStart: row - rowBest.height + 1,
        rowEnd: row,
        colStart: range.colStart + rowBest.left,
        colEnd: range.colStart + rowBest.right,
        areaCells: rowBest.area,
      };
    }
  }

  return best;
}

interface OcrRegionCandidate {
  readonly bbox: BoundingBox; // clampeado al rect de la imagen
  readonly emptyAreaPt2: number; // área del bbox clampeado, en pt² — para comparar candidatas
}

/*
 * Compuerta 2 para UNA imagen candidata (ADR-065 §1): mayor rectángulo vacío
 * inscrito, normalizado por el área de esa imagen. Candidata válida si su
 * área es ≥40% del área de la imagen y sus dos lados miden ≥100pt.
 */
function evaluateImageCandidate(
  imageRect: BoundingBox,
  grid: ReadonlyArray<ReadonlyArray<boolean>>,
  pageWidth: number,
  pageHeight: number,
): OcrRegionCandidate | undefined {
  const imageArea = imageRect.width * imageRect.height;
  if (imageArea <= 0) return undefined;

  const cellRange = imageCellRange(imageRect, pageWidth, pageHeight);
  const emptyCellRect = largestEmptyCellRect(grid, cellRange);
  if (emptyCellRect === undefined) return undefined;

  const rawBbox = cellRectToBoundingBox(emptyCellRect, pageWidth, pageHeight);
  const clampedBbox = clampRectToImage(rawBbox, imageRect);
  const clampedArea = clampedBbox.width * clampedBbox.height;

  const passesArea = clampedArea / imageArea >= OCR_REGION_MIN_EMPTY_AREA_RATIO;
  const passesSides =
    clampedBbox.width >= OCR_REGION_MIN_SIDE_PT && clampedBbox.height >= OCR_REGION_MIN_SIDE_PT;
  if (!passesArea || !passesSides) return undefined;

  return { bbox: clampedBbox, emptyAreaPt2: clampedArea };
}

/*
 * Compuertas 1+2 completas para una página (ADR-065 §1-§2), a partir de los
 * `imageRects` que `walkOperatorListForAnnotationsAndImages` ya recolectó
 * (mismo operator list, sin una segunda llamada a `getOperatorList()`).
 * Devuelve `undefined` si no hay ninguna región candidata; si hay más de una,
 * solo la de mayor rectángulo vacío (ADR-065 §2, caso 26).
 */
function detectOcrRegionFromImageRects(
  imageRects: ReadonlyArray<BoundingBox>,
  pageWidth: number,
  pageHeight: number,
  nativeWords: ReadonlyArray<Word>,
): BoundingBox | undefined {
  const largeEnoughRects = imageRects.filter((rect) =>
    isLargeEnoughImage(rect, pageWidth, pageHeight),
  );
  if (largeEnoughRects.length === 0) return undefined; // Compuerta 1: sin imágenes candidatas, compuerta 2 no corre.

  const grid = buildOccupancyGrid(nativeWords, pageWidth, pageHeight);

  let best: OcrRegionCandidate | undefined;
  for (const imageRect of largeEnoughRects) {
    const candidate = evaluateImageCandidate(imageRect, grid, pageWidth, pageHeight);
    if (
      candidate !== undefined &&
      (best === undefined || candidate.emptyAreaPt2 > best.emptyAreaPt2)
    ) {
      best = candidate;
    }
  }

  return best?.bbox;
}

interface ParsePageResult {
  readonly page: Page;
  readonly ocrRegionBbox?: BoundingBox;
  readonly drawnImages?: ReadonlyArray<DrawnImage>;
}

/** ADR-243 §9: el índice final de la página, su origen y si se leen las imágenes que dibuja. */
interface ParsePageOptions {
  readonly finalIndex: number;
  readonly origin?: "unseen-text";
  readonly collectImages: boolean;
  // ADR-245 §3: OcrConfig.readHiddenLayer de la config efectiva del documento.
  readonly readHiddenLayer: boolean;
  /**
   * ADR-244 §7: la relectura del PDF exportado (`readExportedText`) solo quiere las
   * palabras que arma esta función. Con `true` devuelve la página apenas armada:
   * sin la regla del escaneo con capa, sin las compuertas de OCR por región y sin
   * imágenes dibujadas.
   */
  readonly wordsOnly?: boolean;
}

/*
 * ADR-020 §10: parsePage() puro — obtiene la página, viewport y texto (con
 * timeout), convierte a Words y arma la Page. Lanza PdfCorruptedError /
 * PdfTimeoutError con el documentId correcto (ADR-020 §5). No emite eventos.
 *
 * ADR-066 §1: el mismo `getOperatorList()` que ya pedía la compuerta 1
 * (ADR-065 §1) se adelanta a ANTES de decidir `requiresOCR`, porque el texto
 * de una anotación puede ser la única fuente de texto de la página — no hay
 * una segunda llamada, solo un reordenamiento de la que ya existía.
 */
async function parsePage(
  pdfDocument: PDFDocumentProxy,
  documentId: string,
  pageIndex: number,
  timeoutMs: number,
  logger: ILogger,
  options: ParsePageOptions,
): Promise<ParsePageResult> {
  const pageNum = pageIndex + 1;

  let pageProxy: PDFPageProxy;
  try {
    pageProxy = await pdfDocument.getPage(pageNum);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PdfCorruptedError(documentId, message, pageIndex);
  }

  const viewport = pageProxy.getViewport({ scale: 1 });
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;
  /*
   * ADR-141 §1/§2: el marco canónico es el de la página presentada —
   * `viewport.transform` ya aplicó `/Rotate` y la inversión del eje `y`. Se
   * compone exactamente una vez, en este productor, sobre las cuatro fuentes
   * crudas del módulo (items de texto, flujo de glifos + correcciones de
   * origen, rects de imagen, palabras de anotación); nadie más cambia.
   */
  const viewportMatrix = toMatrix2D(viewport.transform);

  let textContent: TextContentLike;
  let operatorList: OperatorListLike;
  let thumbnails = new Map<number, Uint8Array>();
  try {
    textContent = await parsePageTextWithTimeout(pageProxy, documentId, pageIndex, timeoutMs);
    // Cast de frontera contra pdfjs-dist (Code_Standards.md §2/§10, mismo
    // criterio que `TextContentLike` arriba): `PDFOperatorList.argsArray`
    // tipa `Array<any>`; narrowing a la forma local evita propagar `any`.
    operatorList = (await pageProxy.getOperatorList()) as OperatorListLike;
    // ADR-243 §9, punto 3: las miniaturas se leen de `pageProxy.objs` ANTES del cleanup.
    if (options.collectImages) thumbnails = collectThumbnails(pageProxy, operatorList);
    // ADR-230: pdf.js decodifica las imágenes de la página para armar el
    // operator list y las deja en `pageProxy.objs`; `PDFDocumentProxy` retiene
    // cada página hasta `destroy()`. El recorrido de abajo solo lee operadores
    // y argumentos, así que se sueltan ya (`rotate` y el viewport siguen
    // disponibles). Si `getOperatorList()` falla, el documento se destruye en
    // el camino de fallo: no hace falta el cleanup.
    pageProxy.cleanup();
  } catch (err: unknown) {
    if (err instanceof PdfTimeoutError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new PdfCorruptedError(documentId, message, pageIndex);
  }

  // ADR-068: el recorrido del operator list precede a la conversión de items
  // porque produce la corrección de origen que ésta consume.
  const {
    imageRects,
    rasterCandidates,
    hasAdditionalPainting,
    imagePaints,
    annotationWords,
    originCorrections,
    pageGlyphs,
    hiddenLayerSignals,
  } = walkOperatorListForAnnotationsAndImages(
    operatorList,
    options.finalIndex,
    viewportMatrix,
    documentId,
    logger,
  );

  const { words: contentWords, joinStats } = convertTextItemsToWords(
    textContent,
    options.finalIndex,
    viewportMatrix,
    originCorrections,
    pageGlyphs,
    indexGlyphs(pageGlyphs),
  );

  // ADR-097 §5: sin esta cuenta, "¿cada cuánto falla el empalme en un
  // documento real?" —la pregunta que decide si alguna vez conviene la
  // opción B de `Post_Hito10.8_Pendientes.md` §24— no tiene cómo
  // contestarse. Es `debug`: un empalme que no ocurre no es un error, es el
  // camino de reserva funcionando.
  if (joinStats.eligible > 0) {
    logger.debug("Empalme de avances por glifo (ADR-097 §5).", {
      documentId,
      pageIndex,
      joined: joinStats.joined,
      eligible: joinStats.eligible,
    });
  }

  // ADR-142 §4: sin esta cuenta, "¿cada cuánto pasa esto en un documento
  // real?" tampoco tiene cómo contestarse sin volver a instrumentar a mano.
  // Un merge que no ocurre no es un error, es la ausencia de una palabra
  // partida — y `merged` puede ser > 0 aunque `joinStats.eligible` sea 0
  // (el fragmento típico de una palabra partida es un item de un solo token).
  if (joinStats.merged > 0) {
    logger.debug("Palabras empalmadas entre items adyacentes (ADR-142).", {
      documentId,
      pageIndex,
      merged: joinStats.merged,
    });
  }

  /*
   * ADR-140 §2/§3: una página con `/Rotate` distinto de 0 que produce al
   * menos una palabra nativa (content stream o anotación) mezcla el marco de
   * `viewport` —que ya aplicó la rotación, y del que salen `pageWidth`/
   * `pageHeight`— con el de `item.transform`, que no. Una página rotada SIN
   * texto nativo no entra acá: va entera por OCR, cuyo ráster ya está
   * rotado por el mismo `getViewport()` (consistente, ADR-140 §3).
   */
  if (pageProxy.rotate !== 0 && (contentWords.length > 0 || annotationWords.length > 0)) {
    throw new PdfPageRotatedError(documentId, pageIndex, pageProxy.rotate);
  }

  // ADR-066 §1: el texto de anotaciones se suma al del content stream — las
  // dos fuentes son disjuntas por construcción (getTextContent() no lee
  // appearance streams).
  const sortedWords = sortWordsByReadingOrder([...contentWords, ...annotationWords]);
  const text = sortedWords.map((w) => w.text).join(" ");
  const requiresOCR = sortedWords.length === 0;
  const ocrDpiCap = deriveOcrDpiCap(requiresOCR, rasterCandidates, hasAdditionalPainting);

  const parsedPage: Page = {
    index: options.finalIndex,
    width: pageWidth,
    height: pageHeight,
    words: sortedWords,
    text,
    requiresOCR,
    ocrCompleted: false,
    ...(ocrDpiCap !== undefined ? { ocrDpiCap } : {}),
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
  };
  // ADR-244 §7: la relectura del PDF exportado no aplica la regla del escaneo con capa.
  if (options.wordsOnly === true) return { page: parsedPage };
  // ADR-245 §2-§3: un escaneo con capa invisible se arma como hasta la 1.1 y
  // lleva la marca; con la opción prendida, el mismo paso que
  // applyHiddenLayerOption la manda a OCR de página entera con la capa aparte.
  // Una página de texto que la app suma a un Word (origin) no entra en la regla.
  const recognized =
    !requiresOCR &&
    options.origin === undefined &&
    isScanWithInvisibleLayer(hiddenLayerSignals, pageGlyphs, pageWidth, pageHeight);
  const markedPage: Page = recognized ? { ...parsedPage, hiddenLayerInWords: true } : parsedPage;
  const page: Page = recognized
    ? pageWithHiddenLayerOption(markedPage, options.readHiddenLayer)
    : markedPage;
  const drawnImages: DrawnImage[] = options.collectImages
    ? imagePaints.flatMap((paint) => {
        const thumbnail = thumbnails.get(paint.opIndex);
        return thumbnail === undefined
          ? []
          : [
              {
                pageIndex: options.finalIndex,
                bbox: imageRectFromCTM(paint.ctm),
                transform: paint.ctm,
                thumbnail,
              },
            ];
      })
    : [];

  // ADR-065 §1/§4: las compuertas de OCR por región solo corren para páginas
  // que SÍ tienen texto nativo (ahora incluyendo el de anotaciones). Una
  // página textless va entera por fuseOcrPage; correr las compuertas ahí
  // violaría trivialmente el invariante de disjunción con textlessPages
  // (grilla de palabras vacía = "toda la imagen es hueco", falso positivo
  // garantizado). ADR-245 §3: una página reconocida con la opción prendida ya
  // es `requiresOCR` acá, así que tampoco lleva región (ADR-065 §4).
  if (page.requiresOCR) {
    return options.collectImages ? { page, drawnImages } : { page };
  }

  const ocrRegionBbox = detectOcrRegionFromImageRects(
    imageRects,
    pageWidth,
    pageHeight,
    sortedWords,
  );

  return {
    page,
    ...(ocrRegionBbox !== undefined ? { ocrRegionBbox } : {}),
    ...(options.collectImages ? { drawnImages } : {}),
  };
}

// EngineError.details es Readonly<Record<string, unknown>>; `reason` es un
// string en PdfCorruptedError, pero el tipo no lo garantiza estáticamente.
function reasonFromCorruptedError(err: PdfCorruptedError): string {
  const { reason } = err.details;
  return typeof reason === "string" ? reason : err.message;
}

/*
 * ADR-041: fuseOcrPage es una función pura y síncrona, sin instancia ni
 * estado retenido. El caller (Orchestrator) provee el Document que él mismo
 * retiene como copia canónica y persiste el resultado — no hay lookup por
 * documentId ni asserts de initialized/disposed (no hay instancia). Preserva
 * el guard de ADR-020 §6 (requiresOCR) y la normalización NFC (ADR-020 §2).
 * Reemplaza al método PdfEngine.fuseOcrPage; el caso "documento no
 * encontrado" desaparece porque el caller siempre provee el Document.
 *
 * ADR-245 §3: conserva `Page.hiddenLayer` tal cual (el spread de la página);
 * solo reemplaza `words` y `text`.
 */
export function fuseOcrPage(
  document: Document,
  pageIndex: number,
  words: ReadonlyArray<Word>,
): Document {
  const existingPage = document.pages[pageIndex];
  if (pageIndex < 0 || pageIndex >= document.pageCount || existingPage === undefined) {
    throw new InvalidInputError(
      `pageIndex ${pageIndex} fuera de rango para documento con ${document.pageCount} páginas.`,
      { pageIndex },
    );
  }

  // ADR-020 §6: fuseOcrPage solo aplica a páginas genuinamente textless.
  if (existingPage.requiresOCR !== true) {
    throw new InvalidInputError(
      `La página ${pageIndex} del documento ${document.id} no requiere OCR (requiresOCR=false); ` +
        "fuseOcrPage solo aplica a páginas sin texto nativo.",
      { documentId: document.id, pageIndex },
    );
  }

  const normalizedWords: Word[] = words.map((w) => ({
    text: w.text.normalize("NFC"),
    bbox: w.bbox,
    pageIndex,
    confidence: w.confidence,
    source: "ocr" as const,
  }));

  const sortedWords = sortWordsByReadingOrder(normalizedWords);
  const mergedText = sortedWords.map((w) => w.text).join(" ");

  // requiresOCR ya es true (precondición del guard); no se fuerza, se
  // hereda del spread de existingPage.
  const updatedPage: Page = {
    ...existingPage,
    words: sortedWords,
    text: mergedText,
    ocrCompleted: true,
  };

  const updatedPages = document.pages.map((p) => (p.index === pageIndex ? updatedPage : p));

  return {
    ...document,
    pages: updatedPages,
  };
}

/*
 * ADR-245 §3 y §5: pasa una página reconocida como escaneo con capa invisible
 * al estado que pide la opción. Lo comparten `parsePage` y
 * `applyHiddenLayerOption`, para que el parseo y `reanalyze` dejen la misma
 * página. Una página que ya está en el estado pedido vuelve tal cual.
 *
 *  - Prendida: las palabras y el texto nativos pasan a `hiddenLayer`; la página
 *    queda sin palabras, `requiresOCR` y sin `dpi`.
 *  - Apagada: la capa vuelve a `words` y `text`, se descartan las palabras del
 *    OCR, y la página queda sin `dpi` ni `ocrDpiCap`, con `hiddenLayerInWords`.
 *
 * Lanza InvalidInputError si la página no lleva ninguno de los dos campos.
 */
function pageWithHiddenLayerOption(page: Page, readHiddenLayer: boolean): Page {
  if (readHiddenLayer) {
    if (page.hiddenLayer !== undefined) return page;
    if (page.hiddenLayerInWords !== true) throw notRecognizedPageError(page);
    const { hiddenLayerInWords: _inWords, dpi: _dpi, ...rest } = page;
    return {
      ...rest,
      words: [],
      text: "",
      requiresOCR: true,
      ocrCompleted: false,
      hiddenLayer: { words: page.words, text: page.text },
    };
  }
  if (page.hiddenLayerInWords === true) return page;
  if (page.hiddenLayer === undefined) throw notRecognizedPageError(page);
  const { hiddenLayer, hiddenLayerInWords: _inWords, dpi: _dpi, ocrDpiCap: _cap, ...rest } = page;
  return {
    ...rest,
    words: hiddenLayer.words,
    text: hiddenLayer.text,
    requiresOCR: false,
    ocrCompleted: false,
    hiddenLayerInWords: true,
  };
}

function notRecognizedPageError(page: Page): InvalidInputError {
  return new InvalidInputError(
    `La página ${page.index} no es un escaneo con capa invisible (sin hiddenLayer ni hiddenLayerInWords); ` +
      "applyHiddenLayerOption solo aplica a una página reconocida.",
    { pageIndex: page.index },
  );
}

/*
 * ADR-245 §3 y §5: función pura y síncrona, del mismo perfil que fuseOcrPage
 * (ADR-041). El Orchestrator la llama en `reanalyze`; `parsePage` hace el mismo
 * paso sobre la página que arma, con la opción de la entrada. Pedir el estado
 * que la página ya tiene devuelve el mismo Document.
 */
export function applyHiddenLayerOption(
  document: Document,
  pageIndex: number,
  readHiddenLayer: boolean,
): Document {
  const existingPage = document.pages[pageIndex];
  if (pageIndex < 0 || pageIndex >= document.pageCount || existingPage === undefined) {
    throw new InvalidInputError(
      `pageIndex ${pageIndex} fuera de rango para documento con ${document.pageCount} páginas.`,
      { pageIndex },
    );
  }
  const updatedPage = pageWithHiddenLayerOption(existingPage, readHiddenLayer);
  if (updatedPage === existingPage) return document;
  return {
    ...document,
    pages: document.pages.map((p) => (p.index === pageIndex ? updatedPage : p)),
  };
}

/*
 * ADR-065 §6: espejo INVERTIDO de fuseOcrPage, para el camino de OCR por
 * región. Mismo perfil (pura, síncrona, host-side, el caller provee y
 * persiste el Document). Tres diferencias deliberadas frente a fuseOcrPage:
 *   1. Guard invertido: exige requiresOCR === false. Una página textless va
 *      por fuseOcrPage; invocar ésta es un bug de wiring (§13 caso 27).
 *   2. Traslada: las `words` llegan en puntos relativos al RECORTE (ADR-064
 *      convierte px->pt, el origen sigue siendo el del recorte) — se les suma
 *      region.x/region.y para llevarlas a coordenadas de página.
 *   3. Concatena en vez de reemplazar: la región es, por construcción de la
 *      compuerta 2 (§12), área sin una sola palabra nativa encima — seguro
 *      sin dedupe (ADR-065 §3).
 * Marca ocrCompleted = true dejando requiresOCR intacto en false (ADR-065 §7:
 * el invariante de 03_Data_Model.md §4 se relaja para admitir este caso).
 */
export function fuseOcrRegion(
  document: Document,
  pageIndex: number,
  region: BoundingBox,
  words: ReadonlyArray<Word>,
): Document {
  const existingPage = document.pages[pageIndex];
  if (pageIndex < 0 || pageIndex >= document.pageCount || existingPage === undefined) {
    throw new InvalidInputError(
      `pageIndex ${pageIndex} fuera de rango para documento con ${document.pageCount} páginas.`,
      { pageIndex },
    );
  }

  // ADR-065 §6: guard invertido — fuseOcrRegion solo aplica a páginas CON
  // texto nativo. Una página textless (requiresOCR=true) va por fuseOcrPage.
  if (existingPage.requiresOCR !== false) {
    throw new InvalidInputError(
      `La página ${pageIndex} del documento ${document.id} requiere OCR de página completa ` +
        "(requiresOCR=true); fuseOcrRegion solo aplica a páginas con texto nativo.",
      { documentId: document.id, pageIndex },
    );
  }

  const translatedWords: Word[] = words.map((w) => ({
    text: w.text.normalize("NFC"),
    // El spread preserva cualquier campo del bbox que esta traslación no
    // toque. Hoy solo puede ser `rotation`, y `ocr-engine` nunca lo puebla
    // (`OCR_Engine.md` §10), así que es inerte — pero reconstruir el bbox
    // campo a campo es exactamente la forma de caída silenciosa que ADR-066 §6
    // costó dos sesiones detectar en `mapSpanToWords`. No se repite.
    bbox: {
      ...w.bbox,
      x: w.bbox.x + region.x,
      y: w.bbox.y + region.y,
    },
    pageIndex,
    confidence: w.confidence,
    source: "ocr" as const,
  }));

  // ADR-065 §3: concatena — las nativas se conservan, las de OCR se suman,
  // se reordena por orden de lectura y se recalcula Page.text.
  const mergedWords = sortWordsByReadingOrder([...existingPage.words, ...translatedWords]);
  const mergedText = mergedWords.map((w) => w.text).join(" ");

  const updatedPage: Page = {
    ...existingPage,
    words: mergedWords,
    text: mergedText,
    ocrCompleted: true,
  };

  const updatedPages = document.pages.map((p) => (p.index === pageIndex ? updatedPage : p));

  return {
    ...document,
    pages: updatedPages,
  };
}

// ─── Decoder del `COMPLETED.result` del PdfWorker (ADR-055 §10, nota v1.4.0
// de PDF_Engine.md) ───
//
// A diferencia de los otros cuatro motores, `pdf-engine` NO tiene puerto
// interno de despacho que angostar a `Promise<unknown>` (ADR-055 §2): nunca se
// partió en mitad host + kernel (ADR-043/045/046/047), su entry-point corre el
// motor real completo (ADR-036 §3) y por lo tanto el único consumidor de un
// resultado suyo que cruzó un `postMessage` vive en el façade
// (`orchestrator.ts`, stage de extracción). El guard lo escribe igual ESTE
// motor —es el que conoce el contrato de su propio worker, ADR-055 §8— y se
// exporta para que el façade lo invoque host-side sobre un `dispatch<unknown>`.
// Misma forma que `fuseOcrPage` (ADR-041): función pura de este paquete,
// ejecutada por el façade, que como façade sí puede importar de un motor (P-1).

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const PDF_SOURCE_KINDS: ReadonlySet<string> = new Set(["text", "scanned", "mixed"]);

/**
 * Detalle legible de una forma no reconocida, para el `details` del
 * `InvalidInputError`. Reporta SOLO la forma —claves y tipos—, nunca el
 * contenido del valor (`Code_Standards.md` §9: nunca loguear contenido del
 * documento; acá el valor sospechoso puede contener el texto extraído entero).
 */
function describeDispatchResultShape(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `array(length=${value.length})`;
  if (isRecord(value)) return `object(keys=[${Object.keys(value).join(", ")}])`;
  return typeof value;
}

/**
 * Type predicate, no un `as`: es lo que permite que `decodePdfEngineOutput`
 * devuelva `PdfEngineOutput` sin un solo cast sobre el valor que cruzó la
 * frontera (ADR-055, Validación: "ningún `as` sobre el resultado de un
 * `dispatch`"). Lo que el guard no chequea —el interior de `pages`— queda
 * cubierto por el contrato del propio motor, que es quien produjo ese array:
 * la duda que ADR-055 cierra es si el valor viene del `PdfEngine` o de otra
 * cosa, no si `PdfEngine` construyó mal sus propias páginas.
 */
/*
 * ADR-065 §4: `ocrRegions` se recorre elemento a elemento, igual que
 * `textlessPages` y por el mismo motivo — está acotado a una entrada por
 * página (ADR-065 §2), o sea la misma clase de costo. Lo que ADR-055 excluye
 * del walk son los datos NO acotados por página (`words`/`bbox` de las
 * páginas), no los arrays en general.
 */
function isOcrRegion(value: unknown): boolean {
  if (!isRecord(value) || typeof value.pageIndex !== "number") return false;
  const { bbox } = value;
  return (
    isRecord(bbox) &&
    typeof bbox.x === "number" &&
    typeof bbox.y === "number" &&
    typeof bbox.width === "number" &&
    typeof bbox.height === "number"
  );
}

function isPdfEngineOutput(value: unknown): value is PdfEngineOutput {
  return (
    isRecord(value) &&
    isRecord(value.document) &&
    typeof value.document.id === "string" &&
    Array.isArray(value.document.pages) &&
    typeof value.pageCount === "number" &&
    Array.isArray(value.textlessPages) &&
    value.textlessPages.every((p): boolean => typeof p === "number") &&
    Array.isArray(value.ocrRegions) &&
    value.ocrRegions.every((r): boolean => isOcrRegion(r)) &&
    typeof value.sourceKind === "string" &&
    PDF_SOURCE_KINDS.has(value.sourceKind)
  );
}

/**
 * Decodifica un valor que cruzó la frontera del `PdfWorker` y lo devuelve
 * tipado como `PdfEngineOutput` (ADR-055 §1: verificar la forma en runtime, no
 * afirmarla con un `dispatch<T>` que el compilador no puede verificar).
 *
 * Este motor NO envuelve su resultado en ningún sobre: `worker/entry.ts` postea
 * `result` = lo que devolvió `engine.process()`, así que el camino remoto y el
 * in-process resuelven exactamente la misma forma. Esa es la única válida
 * (PDF_Engine.md §13 casos 16-17); cualquier otra —incluido un `{ output }` que
 * envuelva un resultado por lo demás correcto— **lanza**. Devolver un default
 * en silencio está prohibido (ADR-055 §3): que falle ruidosamente es el punto.
 *
 * Verificación superficial y deliberada: los cuatro campos de `PdfEngineOutput`
 * más `document.id`/`document.pages`, sin recorrer `words`/`bbox`. Corre una
 * vez por import sobre documentos de hasta 10.000 páginas, y una corrupción
 * campo a campo no es el modo de falla que ADR-055 cierra (el sobre de forma
 * distinta sí lo es).
 */
export function decodePdfEngineOutput(value: unknown): PdfEngineOutput {
  if (isPdfEngineOutput(value)) return value;

  throw new InvalidInputError(
    "El resultado del despacho de pdf-parse no tiene la forma de PdfEngineOutput: " +
      "se esperaba { document: { id, pages }, pageCount, textlessPages, ocrRegions, sourceKind } " +
      "(la misma forma en el camino remoto y en el in-process — este motor no envuelve " +
      "su resultado, PDF_Engine.md §13 caso 16). Devolver un default en silencio está " +
      "prohibido (ADR-055 §3).",
    { engineId: EngineId.Pdf, receivedShape: describeDispatchResultShape(value) },
  );
}

function isExportedText(value: unknown): value is ReadonlyArray<ReadonlyArray<Word>> {
  return Array.isArray(value) && value.every((page: unknown): boolean => Array.isArray(page));
}

/**
 * Decodifica lo que cruzó la frontera del `PdfWorker` para `readExportedText`
 * (ADR-055 §1, ADR-244 §7): un arreglo con una entrada por página, cada una un
 * arreglo de palabras. Verificación superficial, como `decodePdfEngineOutput`:
 * la forma de cada página, sin recorrer las palabras. Cualquier otra forma
 * lanza; devolver un default en silencio (`[]`: "ninguna página tiene texto")
 * es exactamente el modo de falla que la regla prohíbe.
 */
export function decodeExportedText(value: unknown): ReadonlyArray<ReadonlyArray<Word>> {
  if (isExportedText(value)) return value;
  throw new InvalidInputError(
    "El resultado de readExportedText no tiene la forma esperada: un arreglo con un arreglo de " +
      "palabras por página. Devolver un default en silencio está prohibido (ADR-055 §3).",
    { engineId: EngineId.Pdf, receivedShape: describeDispatchResultShape(value) },
  );
}

/*
 * `_pdfInfo` es una propiedad pública en la clase PDFDocumentProxy
 * (tipo `any`), usada para acceder a isEncrypted y pdfVersion que no
 * están en la interfaz pública de TypeScript.
 */
/**
 * Las opciones de `getDocument()` de la extracción de texto (ver el comentario de
 * `process()`, ADR-053 §5): las comparten `process` y `readExportedText`.
 */
const PDFJS_TEXT_EXTRACTION_OPTIONS = {
  useWorkerFetch: false,
  cMapUrl: PDF_ENGINE_PDFJS_CMAP_URL,
  cMapPacked: true,
  standardFontDataUrl: PDF_ENGINE_PDFJS_STANDARD_FONT_DATA_URL,
  CMapReaderFactory: PdfEngineCMapReaderFactory,
  StandardFontDataFactory: PdfEngineStandardFontDataFactory,
} as const;

/** El `documentId` de los errores de `readExportedText`: el PDF exportado no es un documento del usuario. */
const EXPORTED_PDF_DOCUMENT_ID = "exported-pdf";

export class PdfEngine implements IEngine {
  readonly id = EngineId.Pdf;

  private ctx: EngineContext | null = null;
  private config: PdfEngineConfig = {
    maxPageCount: DEFAULT_MAX_PAGE_COUNT,
  };
  private initialized = false;
  private disposed = false;

  init(ctx: EngineContext): Promise<void> {
    this.ctx = ctx;
    this.config = {
      maxPageCount: ctx.config.pdf.maxPageCount ?? DEFAULT_MAX_PAGE_COUNT,
    };
    this.initialized = true;
    this.disposed = false;
    ctx.logger.info("PDF Engine initialized");
    return Promise.resolve();
  }

  async process(input: PdfEngineInput, operationCtx: EngineContext): Promise<PdfEngineOutput> {
    this.assertNotDisposed();
    this.assertInitialized();

    if (input == null) {
      throw new InvalidInputError("Input es null o undefined.", { engineId: EngineId.Pdf });
    }

    const { documentId, buffer, password, sourceFormat, pageIndexOffset, pageOrigin } = input;
    if ((pageIndexOffset === undefined) !== (pageOrigin === undefined)) {
      throw new InvalidInputError("pageIndexOffset y pageOrigin van juntos o ninguno.", {
        documentId,
      });
    }
    if (
      pageIndexOffset !== undefined &&
      (!Number.isInteger(pageIndexOffset) || pageIndexOffset < 0)
    ) {
      throw new InvalidInputError("pageIndexOffset no es un entero no negativo.", { documentId });
    }
    const offset = pageIndexOffset ?? 0;
    const collectImages = sourceFormat === "docx" && pageOrigin === undefined;
    const drawnImages: DrawnImage[] = [];

    if (buffer.byteLength === 0) {
      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, {
        documentId,
        reason: "Buffer vacío.",
      });
      throw new PdfInvalidError(documentId, "Buffer vacío.");
    }

    if (password !== undefined && password.length === 0) {
      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, {
        documentId,
        reason: "Password vacío no permitido.",
      });
      throw new PdfInvalidError(documentId, "Password vacío no permitido.");
    }

    if (operationCtx.abortSignal.aborted) {
      throw new CancelledError(documentId);
    }

    const header = new Uint8Array(buffer, 0, 5);
    const headerStr = new TextDecoder().decode(header);
    if (headerStr !== "%PDF-") {
      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, {
        documentId,
        reason: "No es un PDF válido: header no comienza con %PDF-.",
      });
      throw new PdfInvalidError(documentId, "No es un PDF válido: header no comienza con %PDF-.");
    }

    let pdfDocument: PDFDocumentProxy;
    try {
      // ADR-053 §5: extracción de texto, no rasterización — por eso NO lleva
      // disableFontFace (esta ruta nunca dibuja glifos como Path2D; agregarlo
      // solo haría que pdf.js construya siluetas que nadie va a pintar, ver
      // `05_Worker_Architecture.md` §7.1). Las opciones de abajo son la mitad
      // de la regla transversal de §7 que SÍ aplica acá:
      //  - useWorkerFetch: false EXPLÍCITO (trampa 1 de ADR-053 Contexto §6):
      //    ya estaba puesto y es lo que protege esta llamada de que el default
      //    de pdf.js evalúe `document.baseURI` dentro del PdfWorker en cuanto
      //    se pasan cMapUrl/standardFontDataUrl. No se toca.
      //  - cMapUrl/cMapPacked + standardFontDataUrl: sin esto, un PDF con
      //    fuentes CID de CMap predefinido se EXTRAE con unicode incorrecto —
      //    degrada regex-engine/ner-engine, no solo el dibujo (ADR-053 §5).
      //  - CMapReaderFactory/StandardFontDataFactory propias (trampa 2): las
      //    DOM* de pdf.js tocan document.baseURI en su primer fetch; servir
      //    los assets sin esto no alcanza.
      const loadingTask = getDocument({
        data: buffer,
        password,
        ...PDFJS_TEXT_EXTRACTION_OPTIONS,
      });
      pdfDocument = await loadingTask.promise;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const name = err instanceof Error ? err.name : "";

      if (
        name === "PasswordException" ||
        message.toLowerCase().includes("password") ||
        message.includes("NeedsPwd") ||
        message.includes("IncorrectPassword")
      ) {
        operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_PASSWORD_REQUIRED, { documentId });
        throw new PdfPasswordRequiredError(documentId);
      }
      // ADR-020 §4: cualquier error a nivel de documento (matcheado por "invalid"/
      // "corrupt" o desconocido) se reclasifica como PdfInvalidError. PDF_CORRUPTED
      // queda reservado a fallos de página interna (getPage/getTextContent).
      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, {
        documentId,
        reason: message,
      });
      throw new PdfInvalidError(documentId, message);
    }

    if (operationCtx.abortSignal.aborted) {
      void pdfDocument.destroy();
      throw new CancelledError(documentId);
    }

    const pageCount = pdfDocument.numPages;

    if (pageCount > this.config.maxPageCount) {
      void pdfDocument.destroy();
      const reason = `El documento supera el límite de ${this.config.maxPageCount} páginas.`;
      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, { documentId, reason });
      throw new PdfInvalidError(documentId, reason);
    }

    const pages: Page[] = [];
    const textlessPages: number[] = [];
    const ocrRegions: OcrRegion[] = [];
    const timeoutMs =
      operationCtx.config.workerPool.timeouts["pdf-parse"] ?? DEFAULT_TIMEOUT_MS_PER_PAGE;

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
      if (operationCtx.abortSignal.aborted) {
        void pdfDocument.destroy();
        throw new CancelledError(documentId);
      }

      let parsed: ParsePageResult;
      try {
        parsed = await parsePage(
          pdfDocument,
          documentId,
          pageIndex,
          timeoutMs,
          operationCtx.logger,
          {
            finalIndex: offset + pageIndex,
            ...(pageOrigin !== undefined ? { origin: pageOrigin } : {}),
            collectImages,
            readHiddenLayer: input.readHiddenLayer === true,
          },
        );
      } catch (err: unknown) {
        void pdfDocument.destroy();
        // ADR-020 §3: todo error fatal de parseo emite su evento antes de lanzar.
        // PdfTimeoutError no emite (la señal es el rechazo de la promesa; el
        // retry queda diferido al WorkerPool en Hito 9, ver ADR-020 §5).
        if (err instanceof PdfCorruptedError) {
          operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PDF_INVALID, {
            documentId,
            reason: reasonFromCorruptedError(err),
          });
        }
        throw err;
      }

      const { page, ocrRegionBbox } = parsed;
      if (parsed.drawnImages !== undefined) drawnImages.push(...parsed.drawnImages);

      if (page.requiresOCR) {
        textlessPages.push(page.index);
      }
      pages.push(page);

      if (ocrRegionBbox !== undefined) {
        ocrRegions.push({ pageIndex: page.index, bbox: ocrRegionBbox });
      }

      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.PAGE_PARSED, {
        documentId,
        pageIndex: page.index,
        wordCount: page.words.length,
        requiresOCR: page.requiresOCR,
      });
    }

    textlessPages.sort((a, b) => a - b);
    ocrRegions.sort((a, b) => a.pageIndex - b.pageIndex);
    const sourceKind = this.determineSourceKind(textlessPages, pageCount);

    const metadata = await this.extractMetadata(pdfDocument, sourceFormat);
    void pdfDocument.destroy();

    const document: Document = {
      id: documentId,
      name: "",
      pageCount,
      pages,
      metadata,
      sourceKind,
      sourceFormat,
      importedAt: Date.now(),
    };

    // ADR-243 §9: las páginas extra de un Word no emiten un segundo DOCUMENT_PARSED.
    if (pageOrigin === undefined) {
      operationCtx.bus.emit(EventChannel.Pdf, EngineEvents.DOCUMENT_PARSED, {
        documentId,
        pageCount,
        textlessPages,
        sourceKind,
        sourceFormat,
      });
    }

    operationCtx.logger.info(`Documento parseado: ${documentId}`, {
      pageCount,
      textlessPagesCount: textlessPages.length,
      sourceKind,
    });

    const output: PdfEngineOutput = {
      document,
      pageCount,
      textlessPages,
      sourceKind,
      ocrRegions,
      ...(collectImages ? { drawnImages } : {}),
    };

    return output;
  }

  /**
   * ADR-244 §7: relee el PDF que armó el Export Engine, para su verificación. Una
   * entrada por página, en orden, con las `Word` que arma `parsePage` de esa
   * página, también el empalme de ítems de ADR-142: la verificación compara
   * contra lo que pdfjs lee, no contra lo que se escribió. Sin eventos, sin las
   * compuertas de OCR por región, sin la regla del escaneo con capa y sin
   * anotaciones; no arma un `Document` y no retiene nada.
   *
   * El buffer llega **clonado** (el Export Engine todavía lo tiene que
   * entregar). Se lee sin contraseña y el documento se destruye al terminar,
   * también si falla. Un archivo que pdfjs no lee lanza `PdfCorruptedError`, sin
   * emitir `PDF_INVALID`: no es el documento del usuario.
   */
  async readExportedText(
    buffer: ArrayBuffer,
    operationCtx: EngineContext,
  ): Promise<ReadonlyArray<ReadonlyArray<Word>>> {
    this.assertNotDisposed();
    this.assertInitialized();
    if (operationCtx.abortSignal.aborted) throw new CancelledError(EXPORTED_PDF_DOCUMENT_ID);

    let pdfDocument: PDFDocumentProxy;
    try {
      pdfDocument = await getDocument({ data: buffer, ...PDFJS_TEXT_EXTRACTION_OPTIONS }).promise;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new PdfCorruptedError(EXPORTED_PDF_DOCUMENT_ID, message);
    }

    try {
      const timeoutMs =
        operationCtx.config.workerPool.timeouts["pdf-parse"] ?? DEFAULT_TIMEOUT_MS_PER_PAGE;
      const pages: Word[][] = [];
      for (let pageIndex = 0; pageIndex < pdfDocument.numPages; pageIndex++) {
        if (operationCtx.abortSignal.aborted) throw new CancelledError(EXPORTED_PDF_DOCUMENT_ID);
        const { page } = await parsePage(
          pdfDocument,
          EXPORTED_PDF_DOCUMENT_ID,
          pageIndex,
          timeoutMs,
          operationCtx.logger,
          { finalIndex: pageIndex, collectImages: false, readHiddenLayer: false, wordsOnly: true },
        );
        pages.push([...page.words]);
      }
      return pages;
    } finally {
      void pdfDocument.destroy();
    }
  }

  dispose(): Promise<void> {
    this.disposed = true;
    this.ctx = null;
    this.initialized = false;
    return Promise.resolve();
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new EngineNotInitializedError(EngineId.Pdf);
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new EngineDisposedError(EngineId.Pdf);
    }
  }

  private determineSourceKind(
    textlessPages: ReadonlyArray<number>,
    pageCount: number,
  ): "text" | "scanned" | "mixed" {
    if (textlessPages.length === 0) return "text";
    if (textlessPages.length === pageCount) return "scanned";
    return "mixed";
  }

  private async extractMetadata(
    pdfDocument: PDFDocumentProxy,
    sourceFormat: SourceFormat,
  ): Promise<DocumentMetadata> {
    let title: string | undefined;
    let producer: string | undefined;
    let creationTool: string | undefined;
    let pdfVersion = "1.4";
    let encrypted = false;
    let hasForms = false;

    try {
      const result = await pdfDocument.getMetadata();
      const info = result.info as Record<string, unknown> | undefined;
      if (info) {
        if (typeof info.Title === "string") title = info.Title;
        if (typeof info.Producer === "string") producer = info.Producer;
        if (typeof info.Creator === "string") creationTool = info.Creator;
        hasForms = info.IsAcroFormPresent === true;
        if (typeof info.PDFVersion === "string") {
          pdfVersion = info.PDFVersion;
        }
      }
    } catch {
      // metadata no disponible — valores por defecto
    }

    try {
      const pdfInfo = pdfDocument._pdfInfo as
        { encrypted?: boolean; pdfVersion?: string } | undefined;
      encrypted = pdfInfo?.encrypted === true;
      if (typeof pdfInfo?.pdfVersion === "string") {
        pdfVersion = pdfInfo.pdfVersion;
      }
    } catch {
      // no se pudo determinar isEncrypted ni pdfVersion
    }

    // ADR-238 §3: con un formato que no es PDF, estos datos son del PDF
    // intermedio y no del archivo del usuario: pdfVersion, title, producer y
    // creationTool quedan afuera, y encrypted y hasForms valen false.
    if (sourceFormat !== "pdf") {
      return { encrypted: false, hasForms: false };
    }

    const md: DocumentMetadata = {
      pdfVersion,
      encrypted,
      hasForms,
      ...(title !== undefined ? { title } : {}),
      ...(producer !== undefined ? { producer } : {}),
      ...(creationTool !== undefined ? { creationTool } : {}),
    };
    return md;
  }
}
