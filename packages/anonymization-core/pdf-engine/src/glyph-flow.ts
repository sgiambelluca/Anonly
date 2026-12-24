/**
 * La geometría de texto que comparten `process` (parsePage) y `readLayout`
 * (PDF_Engine.md §6.1: "con el emparejamiento por glifo que ya usa el motor"):
 * matrices, estado de texto, flujo continuo de glifos (ADR-102) y cajas
 * (ADR-063, ADR-109). Es interno: `index.ts` no lo exporta.
 */
import type { BoundingBox } from "@anonly/shared";

export interface Vector2 {
  readonly x: number;
  readonly y: number;
}

/*
 * ADR-063 §1: versores de avance (dir) y ascenso (up) desde la parte lineal
 * [a, b, c, d] de la matriz de PDF.js. Degenerado (magnitud 0, §13 caso 20):
 * cae al comportamiento horizontal en vez de dividir por cero.
 */
export function unitVectorOrDefault(x: number, y: number, fallback: Vector2): Vector2 {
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
export const RIGHT_ANGLE_TOLERANCE_DEG = 1e-6;

export const POPULATED_ROTATIONS: readonly (90 | 180 | 270)[] = [90, 180, 270];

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
export function deriveRotation(dir: Vector2): 90 | 180 | 270 | undefined {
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
export function boundingBoxFromParallelogram(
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
export interface FontExtents {
  readonly ascent: number;
  readonly descent: number;
}

/*
 * ADR-109 §2: métricas utilizables, o `undefined` si el productor no las
 * declara de forma aprovechable. Relevado sobre 10 documentos (4266 items),
 * `undefined` aplica a 2 — la fuente del código de barras de una carátula.
 */
export function fontExtentsOf(
  styles: Readonly<Record<string, { ascent?: number; descent?: number }>> | undefined,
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
export function inkBoxFromParallelogram(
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

export type Matrix2D = readonly [number, number, number, number, number, number];

export const IDENTITY_MATRIX_2D: Matrix2D = [1, 0, 0, 1, 0, 0];

/*
 * Composición de matrices PDF [a,b,c,d,e,f] (misma convención que
 * `Util.transform` de pdfjs-dist): aplicar el resultado a un punto equivale a
 * aplicar `inner` y después `outer`. Usada para mantener la CTM vigente
 * mientras se recorre el operator list simulando save/restore/transform.
 */
export function composeMatrix(outer: Matrix2D, inner: Matrix2D): Matrix2D {
  return [
    outer[0] * inner[0] + outer[2] * inner[1],
    outer[1] * inner[0] + outer[3] * inner[1],
    outer[0] * inner[2] + outer[2] * inner[3],
    outer[1] * inner[2] + outer[3] * inner[3],
    outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
    outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
  ];
}

export function applyMatrix(m: Matrix2D, x: number, y: number): Vector2 {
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
export function composeVector(m: Matrix2D, v: Vector2): Vector2 {
  return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
}

export function isNumberArray(value: unknown): value is ReadonlyArray<number> {
  return Array.isArray(value) && value.every((v) => typeof v === "number");
}

export function toMatrix2D(args: ReadonlyArray<number>): Matrix2D {
  return [args[0] ?? 1, args[1] ?? 0, args[2] ?? 0, args[3] ?? 1, args[4] ?? 0, args[5] ?? 0];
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
export class TextState {
  private matrix: Matrix2D = IDENTITY_MATRIX_2D;
  private lineMatrix: Matrix2D = IDENTITY_MATRIX_2D;
  fontSize = 1; // Tfs
  horizontalScale = 1; // Th (Tz/100)
  charSpacing = 0; // Tc
  wordSpacing = 0; // Tw
  rise = 0; // Ts
  /** Escala de los anchos de la fuente vigente (ver `widthScaleOf`). */
  widthScale = 1;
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

  /** Corre `Tm` sin tocar `Tlm`: el avance de un `showText` (ADR-259 §1) o la elevación `Ts`. */
  shift(tx: number, ty: number): void {
    this.matrix = composeMatrix(this.matrix, [1, 0, 0, 1, tx, ty]);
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
      rise: this.rise,
      widthScale: this.widthScale,
    };
  }

  restoreGraphicsState(s: TextGraphicsState): void {
    this.fontSize = s.fontSize;
    this.horizontalScale = s.horizontalScale;
    this.charSpacing = s.charSpacing;
    this.wordSpacing = s.wordSpacing;
    this.rise = s.rise;
    this.widthScale = s.widthScale;
  }
}

export interface TextGraphicsState {
  readonly fontSize: number;
  readonly horizontalScale: number;
  readonly charSpacing: number;
  readonly wordSpacing: number;
  readonly rise: number;
  readonly widthScale: number;
}

/** Cuánto agranda el viewport una unidad de usuario: 1, o `/UserUnit` (ADR-259, enmienda §4). */
export function viewportScaleOf(viewport: Matrix2D): number {
  return Math.hypot(viewport[0], viewport[1]);
}

/** Los objetos comunes de una página de pdf.js: de ahí salen las fuentes. */
export interface FontStore {
  has(id: string): boolean;
  get(id: string): unknown;
}

export function fontObject(
  fonts: FontStore | undefined,
  fontId: string,
): Readonly<Record<string, unknown>> {
  if (fontId === "" || fonts === undefined || !fonts.has(fontId)) return {};
  const font = fonts.get(fontId);
  return isRecord(font) ? font : {};
}

/*
 * ADR-259, enmienda §3: cuántos 1/1000 vale una unidad de ancho de glifo de la
 * fuente. El renderer de pdf.js avanza `width × fontMatrix[0] × Tfs`, en las
 * Type3 y en las demás.
 */
export function widthScaleOf(fonts: FontStore | undefined, fontId: string): number {
  const matrix: unknown = fontObject(fonts, fontId)["fontMatrix"];
  const scale: unknown = Array.isArray(matrix) ? (matrix as ReadonlyArray<unknown>)[0] : 0;
  return typeof scale === "number" && scale !== 0 ? scale * 1000 : 1;
}

/*
 * Los argumentos de un `showText` con los anchos ya en 1/1000. Los ajustes de un
 * TJ no dependen de la fuente y quedan como están.
 */
export function scaleShownText(args: unknown, scale: number): ReadonlyArray<unknown> {
  const glyphs: unknown = Array.isArray(args) ? (args as ReadonlyArray<unknown>)[0] : undefined;
  const shown = Array.isArray(glyphs) ? (glyphs as ReadonlyArray<unknown>) : [];
  if (scale === 1) return [shown];
  return [
    shown.map((g) =>
      isRecord(g) && typeof g.width === "number" ? { ...g, width: g.width * scale } : g,
    ),
  ];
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
export interface TextOriginCorrection {
  readonly from: Vector2;
  readonly to: Vector2;
}

/** Tolerancia del match contra el origen reportado por `getTextContent`. */
export const ORIGIN_CORRECTION_EPSILON = 0.05;

/*
 * ADR-102 §1: el flujo CONTINUO de glifos de una página, en orden de dibujo.
 *
 * Sin fronteras de run a propósito: las fronteras eran el problema.
 * `getTextContent()` re-segmenta el texto en fronteras propias, distintas de
 * las de dibujo, en una relación de muchos a muchos — medido, exigir que
 * coincidan (ADR-097 §2) acierta en el 0,2 % de los items de un cuento y en
 * el 2,9 % de los de un fallo judicial.
 */
export interface PageGlyph {
  readonly unicode: string; // exactamente un carácter
  readonly x: number; // posición absoluta, espacio de página
  readonly y: number;
  readonly advance: number; // su propio avance, en unidades de página
  readonly ink: number; // el ancho de su dibujo, sin `Tc` ni `Tw`
}

/*
 * ADR-259, enmienda §7: hasta dónde llega un glifo desde su posición. Con `Tc`
 * negativo el avance queda corto respecto del dibujo.
 */
export function glyphReach(glyph: PageGlyph): number {
  return Math.max(glyph.advance, glyph.ink);
}

/*
 * Del borde izquierdo al derecho de los glifos de una palabra, medido sobre
 * `dir` desde el primero. Sale de las posiciones, así que incluye los ajustes de
 * `TJ` que caen adentro.
 */
export function inkSpan(
  glyphs: ReadonlyArray<PageGlyph>,
  dir: Vector2,
): { readonly from: number; readonly to: number } {
  const first = glyphs[0];
  if (first === undefined) return { from: 0, to: 0 };
  let from = 0;
  let to = 0;
  for (const glyph of glyphs) {
    const along = (glyph.x - first.x) * dir.x + (glyph.y - first.y) * dir.y;
    from = Math.min(from, along, along + glyph.advance);
    to = Math.max(to, along + glyphReach(glyph));
  }
  return { from, to };
}

/*
 * Índice por posición cuantizada, para no pagar O(items × glifos) en una
 * página densa. El bucket es de 0,1 pt y la tolerancia de 0,05, así que un
 * candidato válido cae en el bucket propio o en uno adyacente.
 */
export const GLYPH_BUCKET = 10;

export type GlyphIndex = ReadonlyMap<string, ReadonlyArray<number>>;

export function indexGlyphs(glyphs: ReadonlyArray<PageGlyph>): GlyphIndex {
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
export function findGlyphAt(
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
export function isBlankGlyph(glyph: PageGlyph | undefined): boolean {
  return glyph !== undefined && glyph.unicode.trim().length === 0;
}

export function alignToGlyphs(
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
export function appendRunGlyphs(
  into: PageGlyph[],
  args: unknown,
  text: TextState,
  ctm: Matrix2D,
): void {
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
      const own = (width / 1000) * text.fontSize * text.horizontalScale;
      into.push({
        unicode: char,
        x,
        y,
        advance: first ? step * scale : 0,
        ink: first ? own * scale : 0,
      });
      first = false;
    }
    accumulated += step;
  }
}

export function isWhitespaceGlyph(glyph: unknown): boolean {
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
export function glyphTakesWordSpacing(glyph: Record<string, unknown>): boolean {
  return glyph["isSpace"] === true;
}

/*
 * ADR-259 §1: el avance completo de un `showText`, en espacio de texto y con el
 * escalado horizontal incluido. Es la misma cuenta por glifo que el flujo.
 */
export function shownTextAdvance(args: unknown, text: TextState): number {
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
export function leadingAdvance(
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
export function buildOriginCorrection(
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
