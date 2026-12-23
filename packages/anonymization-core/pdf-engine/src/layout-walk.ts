/**
 * El recorrido del operator list de `readLayout` (PDF_Engine.md §6.1): junta, con
 * su orden de dibujo, los glifos con el estado con que se escribieron, los
 * trazos, las imágenes y los degradés. No decide qué se ve: eso lo hace
 * `layout.ts` con todo lo pintado a la vista.
 */
import type { BoundingBox } from "@anonly/shared";
import { OPS } from "pdfjs-dist";

import {
  appendRunGlyphs,
  applyMatrix,
  buildOriginCorrection,
  composeMatrix,
  isRecord,
  shownTextAdvance,
  TextState,
  toMatrix2D,
  type Matrix2D,
  type PageGlyph,
  type TextOriginCorrection,
} from "./glyph-flow.js";
import { BLACK, intersect, rectOfPoints, type Rgb } from "./layout-geometry.js";

export interface OperatorList {
  readonly fnArray: ReadonlyArray<number>;
  readonly argsArray: ReadonlyArray<unknown>;
}

interface GraphicsState {
  readonly ctm: Matrix2D;
  /** `null`: patrón o degradé. */
  readonly fill: Rgb | null;
  readonly stroke: Rgb | null;
  readonly fillAlpha: number;
  readonly strokeAlpha: number;
  readonly lineWidth: number;
  /** Modo de fusión normal y sin máscara suave: lo pintado puede tapar. */
  readonly plain: boolean;
  readonly renderMode: number;
  /** `Ts`: la elevación de un superíndice o subíndice. */
  readonly rise: number;
  readonly clip: BoundingBox;
  /** `false` si algún recorte vigente no es un rectángulo derecho. */
  readonly exactClip: boolean;
  /** Dentro de un grupo transparente con opacidad 0. */
  readonly groupHidden: boolean;
  /** La opacidad de los grupos transparentes que lo contienen. */
  readonly groupAlpha: number;
  readonly fontId: string;
}

/** El estado con que se escribió un tramo de glifos. */
export interface GlyphStyle {
  readonly order: number;
  readonly color: Rgb | null;
  /** El color del trazo, con los modos que rellenan y trazan (2 y 6). */
  readonly extraColor?: Rgb | null;
  readonly alpha: number;
  readonly writtenVisible: boolean;
  readonly clip: BoundingBox;
  readonly fontId: string;
}

export interface FlowGlyph {
  readonly glyph: PageGlyph;
  readonly style: GlyphStyle;
  /** Versor de avance y cuerpo del glifo, en la página. */
  readonly dirX: number;
  readonly dirY: number;
  readonly size: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Segment {
  readonly from: Point;
  readonly to: Point;
}

export interface Subpath {
  /** Puntos de la envolvente, con los de control de las curvas. */
  readonly points: Point[];
  readonly segments: Segment[];
  curves: number;
}

export interface PathPaint {
  readonly order: number;
  readonly subpaths: ReadonlyArray<Subpath>;
  readonly fill: boolean;
  readonly stroke: boolean;
  readonly evenOdd: boolean;
  readonly fillColor: Rgb | null;
  readonly strokeColor: Rgb | null;
  readonly fillAlpha: number;
  readonly strokeAlpha: number;
  readonly strokeWidth: number;
  readonly plain: boolean;
  readonly clip: BoundingBox;
  readonly exactClip: boolean;
  /** `false`: de una anotación que no pasa; solo cuenta por lo que tapa. */
  readonly passes: boolean;
}

export type ImageSource =
  { readonly id: string } | { readonly inline: unknown } | { readonly mask: unknown };

export interface ImagePaint {
  readonly order: number;
  /** Lleva el cuadrado unidad de la imagen a la página. */
  readonly matrix: Matrix2D;
  readonly source: ImageSource;
  /** Recorte dentro de la imagen de origen (tandas de imágenes en línea). */
  readonly crop?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  /** El color con que se pinta una máscara. */
  readonly color: Rgb;
  readonly clip: BoundingBox;
  readonly exactClip: boolean;
  readonly plain: boolean;
  /** Ver `PathPaint.passes`. */
  readonly passes: boolean;
}

export interface WalkResult {
  readonly glyphs: ReadonlyArray<FlowGlyph>;
  /** Los glifos de cada anotación que pasa (campo, `FreeText`, `Stamp`), por id. */
  readonly annotationGlyphs: ReadonlyMap<string, ReadonlyArray<FlowGlyph>>;
  readonly corrections: ReadonlyArray<TextOriginCorrection>;
  readonly paths: ReadonlyArray<PathPaint>;
  readonly images: ReadonlyArray<ImagePaint>;
  /** Degradés: el área del recorte en el que se pintaron. */
  readonly shadings: ReadonlyArray<{ readonly order: number; readonly rect: BoundingBox }>;
}

export interface WalkOptions {
  readonly viewport: Matrix2D;
  readonly pageRect: BoundingBox;
  /** `true`: lo que dibuja pasa; `false`: solo tapa. Sin entrada (notas, ocultas): ni eso. */
  readonly annotations: ReadonlyMap<string, boolean>;
  /** Capa opcional (OCG): `false` si la capa está apagada. */
  readonly isContentVisible: (properties: unknown) => boolean;
  /** Cuántos 1/1000 vale una unidad de ancho de glifo de la fuente (1 salvo en Type3). */
  readonly widthScaleOf: (fontId: string) => number;
}

const numbers = (value: unknown): ReadonlyArray<number> =>
  Array.isArray(value) || ArrayBuffer.isView(value) ? Array.from(value as ArrayLike<number>) : [];

const argumentsOf = (args: unknown): ReadonlyArray<unknown> =>
  Array.isArray(args) ? (args as ReadonlyArray<unknown>) : [];

const firstNumber = (args: unknown): number | undefined => {
  const value = argumentsOf(args)[0];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

function colorOf(args: unknown): Rgb {
  const [r = 0, g = 0, b = 0] = numbers(args);
  return [r, g, b];
}

function applyGState(state: GraphicsState, args: unknown): GraphicsState {
  let next = state;
  let { plain } = state;
  for (const pair of argumentsOf(argumentsOf(args)[0])) {
    const [key, value] = argumentsOf(pair);
    if (key === "ca" && typeof value === "number") next = { ...next, fillAlpha: value };
    else if (key === "CA" && typeof value === "number") next = { ...next, strokeAlpha: value };
    else if (key === "LW" && typeof value === "number") next = { ...next, lineWidth: value };
    else if (key === "BM") plain = plain && (value === "source-over" || value === "Normal");
    else if (key === "SMask") plain = plain && (value === false || value === "None");
  }
  return { ...next, plain };
}

/** Modo de dibujo, opacidad y transparencia: lo que decide si un glifo se ve por cómo está escrito. */
function styleOf(state: GraphicsState, order: number, hidden: boolean): GlyphStyle {
  const mode = state.renderMode;
  const fills = mode === 0 || mode === 2 || mode === 4 || mode === 6;
  const strokes = mode === 1 || mode === 2 || mode === 5 || mode === 6;
  const fillSeen = fills && state.fillAlpha > 0;
  const strokeSeen = strokes && state.strokeAlpha > 0;
  return {
    order,
    color: fillSeen ? state.fill : state.stroke,
    ...(fillSeen && strokeSeen ? { extraColor: state.stroke } : {}),
    alpha: state.groupAlpha * Math.min(1, fillSeen ? state.fillAlpha : state.strokeAlpha),
    writtenVisible: !hidden && !state.groupHidden && (fillSeen || strokeSeen),
    clip: state.clip,
    fontId: state.fontId,
  };
}

function parsePath(args: unknown, ctm: Matrix2D, into: Subpath[]): void {
  const [fns, coords] = argumentsOf(args);
  const values = numbers(coords);
  let at = 0;
  const point = (): Point => {
    const p = applyMatrix(ctm, values[at] ?? 0, values[at + 1] ?? 0);
    at += 2;
    return p;
  };
  let current: Subpath | undefined;
  let start: Point = { x: 0, y: 0 };
  let last: Point = start;
  const open = (p: Point): Subpath => {
    const subpath: Subpath = { points: [p], segments: [], curves: 0 };
    into.push(subpath);
    start = p;
    last = p;
    return subpath;
  };
  for (const op of numbers(fns)) {
    if (op === OPS.moveTo) {
      current = open(point());
    } else if (op === OPS.rectangle) {
      const x = values[at] ?? 0;
      const y = values[at + 1] ?? 0;
      const w = values[at + 2] ?? 0;
      const h = values[at + 3] ?? 0;
      at += 4;
      const corners = [
        applyMatrix(ctm, x, y),
        applyMatrix(ctm, x + w, y),
        applyMatrix(ctm, x + w, y + h),
        applyMatrix(ctm, x, y + h),
      ];
      const [a, b, c, d] = corners as [Point, Point, Point, Point];
      const subpath = open(a);
      subpath.points.push(b, c, d);
      subpath.segments.push({ from: a, to: b }, { from: b, to: c });
      subpath.segments.push({ from: c, to: d }, { from: d, to: a });
      current = undefined;
    } else if (op === OPS.lineTo) {
      const to = point();
      current ??= open(last);
      current.points.push(to);
      current.segments.push({ from: last, to });
      last = to;
    } else if (op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3) {
      const controls = op === OPS.curveTo ? [point(), point()] : [point()];
      const to = point();
      current ??= open(last);
      current.points.push(...controls, to);
      current.curves += 1;
      last = to;
    } else if (op === OPS.closePath && current !== undefined) {
      if (Math.abs(last.x - start.x) > 0.01 || Math.abs(last.y - start.y) > 0.01) {
        current.segments.push({ from: last, to: start });
      }
      last = start;
      current = undefined;
    }
  }
}

/** Un rectángulo derecho: sin curvas y con sus cuatro lados horizontales o verticales. */
export function rectOfSubpath(subpath: Subpath): BoundingBox | undefined {
  if (subpath.curves > 0 || subpath.segments.length < 3 || subpath.segments.length > 4) {
    return undefined;
  }
  const straight = subpath.segments.every(
    ({ from, to }) => Math.abs(from.x - to.x) < 0.1 || Math.abs(from.y - to.y) < 0.1,
  );
  return straight ? rectOfPoints(subpath.points) : undefined;
}

const PAINT_OPS: ReadonlyMap<number, readonly [fill: boolean, stroke: boolean, evenOdd: boolean]> =
  new Map([
    [OPS.stroke, [false, true, false]],
    [OPS.closeStroke, [false, true, false]],
    [OPS.fill, [true, false, false]],
    [OPS.eoFill, [true, false, true]],
    [OPS.fillStroke, [true, true, false]],
    [OPS.eoFillStroke, [true, true, true]],
    [OPS.closeFillStroke, [true, true, false]],
    [OPS.closeEOFillStroke, [true, true, true]],
    [OPS.endPath, [false, false, false]],
  ]);

const UNIT_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
];

export const unitRect = (m: Matrix2D): BoundingBox =>
  rectOfPoints(UNIT_CORNERS.map(([x, y]) => applyMatrix(m, x, y)));

const boxRect = (m: Matrix2D, box: ReadonlyArray<number>): BoundingBox => {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box;
  return rectOfPoints([
    applyMatrix(m, x0, y0),
    applyMatrix(m, x1, y0),
    applyMatrix(m, x0, y1),
    applyMatrix(m, x1, y1),
  ]);
};

/**
 * Un recuadro de puntas redondeadas: tramos rectos sobre los bordes de su caja
 * (al menos en dos lados opuestos) y curvas en las puntas.
 */
export function roundedBoxOf({ points, segments, curves }: Subpath): BoundingBox | undefined {
  if (curves === 0 || curves > 8 || segments.length < 2 || segments.length > 6) return undefined;
  const box = rectOfPoints(points);
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.5;
  const sides = new Set<string>();
  for (const { from, to } of segments) {
    if (near(from.x, to.x) && near(from.y, to.y)) continue;
    if (near(from.y, to.y) && near(from.y, box.y)) sides.add("top");
    else if (near(from.y, to.y) && near(from.y, box.y + box.height)) sides.add("bottom");
    else if (near(from.x, to.x) && near(from.x, box.x)) sides.add("left");
    else if (near(from.x, to.x) && near(from.x, box.x + box.width)) sides.add("right");
    else return undefined;
  }
  const opposite = (a: string, b: string): boolean => sides.has(a) && sides.has(b);
  return opposite("top", "bottom") || opposite("left", "right") ? box : undefined;
}

export function walkOperatorList(list: OperatorList, options: WalkOptions): WalkResult {
  const glyphs: FlowGlyph[] = [];
  const annotationGlyphs = new Map<string, FlowGlyph[]>();
  const corrections: TextOriginCorrection[] = [];
  const paths: PathPaint[] = [];
  const images: ImagePaint[] = [];
  const shadings: { order: number; rect: BoundingBox }[] = [];

  const initial = (ctm: Matrix2D, clip: BoundingBox): GraphicsState => ({
    ctm,
    fill: BLACK,
    stroke: BLACK,
    fillAlpha: 1,
    strokeAlpha: 1,
    lineWidth: 1,
    plain: true,
    renderMode: 0,
    rise: 0,
    clip,
    exactClip: true,
    groupHidden: false,
    groupAlpha: 1,
    fontId: "",
  });

  const text = new TextState();
  let state = initial(options.viewport, options.pageRect);
  type Saved = readonly [GraphicsState, ReturnType<TextState["snapshotGraphicsState"]>];
  let stack: Saved[] = [];
  const save = (): void => {
    stack.push([state, text.snapshotGraphicsState()]);
  };
  const restore = (): void => {
    const saved = stack.pop();
    if (saved === undefined) return;
    state = saved[0];
    text.restoreGraphicsState(saved[1]);
  };

  // La anotación tiene su propio estado y su propia pila (ADR-066 §2).
  let annotation: { readonly id: string; readonly passes: boolean | undefined } | undefined;
  let pageContext: { readonly state: GraphicsState; readonly stack: Saved[] } | undefined;
  const marked: boolean[] = [];
  let subpaths: Subpath[] = [];
  let pendingClip = false;

  /** `false` para lo que no se dibuja: capa apagada, nota o anotación oculta. */
  const painting = (): boolean =>
    (annotation === undefined || annotation.passes !== undefined) && marked.every(Boolean);
  const passes = (): boolean => annotation?.passes ?? true;

  const placeImage = (
    order: number,
    matrix: Matrix2D,
    source: ImageSource,
    crop?: ImagePaint["crop"],
  ): void => {
    if (!painting()) return;
    if (state.fillAlpha <= 0 || state.groupHidden) return;
    images.push({
      order,
      matrix,
      source,
      ...(crop !== undefined ? { crop } : {}),
      color: state.fill ?? BLACK,
      clip: state.clip,
      exactClip: state.exactClip,
      plain: state.plain && state.fillAlpha >= 1,
      passes: passes(),
    });
  };

  const { fnArray, argsArray } = list;
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i] ?? -1;
    const args = argsArray[i];
    const paint = PAINT_OPS.get(fn);

    if (fn === OPS.save) save();
    else if (fn === OPS.restore) restore();
    else if (fn === OPS.transform) {
      state = { ...state, ctm: composeMatrix(state.ctm, toMatrix2D(numbers(args))) };
    } else if (fn === OPS.paintFormXObjectBegin) {
      save();
      const [matrix, bbox] = argumentsOf(args);
      if (matrix !== null && matrix !== undefined) {
        state = { ...state, ctm: composeMatrix(state.ctm, toMatrix2D(numbers(matrix))) };
      }
      if (bbox !== null && bbox !== undefined) {
        state = { ...state, clip: intersect(state.clip, boxRect(state.ctm, numbers(bbox))) };
      }
    } else if (fn === OPS.beginGroup) {
      save();
      const group = argumentsOf(args)[0];
      if (isRecord(group) && group["bbox"] !== null && group["bbox"] !== undefined) {
        const matrix = group["matrix"];
        const at =
          matrix === null || matrix === undefined
            ? state.ctm
            : composeMatrix(state.ctm, toMatrix2D(numbers(matrix)));
        state = { ...state, clip: intersect(state.clip, boxRect(at, numbers(group["bbox"]))) };
      }
      // La opacidad vigente es la del grupo entero; adentro arranca de nuevo.
      state = {
        ...state,
        groupHidden: state.groupHidden || state.fillAlpha <= 0,
        groupAlpha: state.groupAlpha * Math.min(1, state.fillAlpha),
        plain: state.plain && state.fillAlpha >= 1,
        fillAlpha: 1,
        strokeAlpha: 1,
      };
    } else if (fn === OPS.paintFormXObjectEnd || fn === OPS.endGroup) restore();
    else if (fn === OPS.beginAnnotation) {
      const [id, rect, transform, matrix] = argumentsOf(args);
      const key = typeof id === "string" ? id : "";
      annotation = { id: key, passes: options.annotations.get(key) };
      pageContext = { state, stack };
      stack = [];
      const ctm = composeMatrix(
        composeMatrix(options.viewport, toMatrix2D(numbers(transform))),
        toMatrix2D(numbers(matrix)),
      );
      state = initial(ctm, intersect(options.pageRect, boxRect(options.viewport, numbers(rect))));
      text.beginText();
      text.fontSize = 1;
      text.horizontalScale = 1;
      text.charSpacing = 0;
      text.wordSpacing = 0;
    } else if (fn === OPS.endAnnotation) {
      annotation = undefined;
      if (pageContext !== undefined) ({ state, stack } = pageContext);
      pageContext = undefined;
    } else if (fn === OPS.beginMarkedContent) marked.push(true);
    else if (fn === OPS.beginMarkedContentProps) {
      const [tag, properties] = argumentsOf(args);
      marked.push(tag !== "OC" || options.isContentVisible(properties));
    } else if (fn === OPS.endMarkedContent) marked.pop();
    else if (fn === OPS.setFillRGBColor) state = { ...state, fill: colorOf(args) };
    else if (fn === OPS.setStrokeRGBColor) state = { ...state, stroke: colorOf(args) };
    else if (fn === OPS.setFillColorN) state = { ...state, fill: null };
    else if (fn === OPS.setStrokeColorN) state = { ...state, stroke: null };
    else if (fn === OPS.setFillTransparent) state = { ...state, fillAlpha: 0 };
    else if (fn === OPS.setStrokeTransparent) state = { ...state, strokeAlpha: 0 };
    else if (fn === OPS.setLineWidth) {
      state = { ...state, lineWidth: firstNumber(args) ?? state.lineWidth };
    } else if (fn === OPS.setGState) state = applyGState(state, args);
    else if (fn === OPS.setTextRenderingMode) {
      state = { ...state, renderMode: firstNumber(args) ?? state.renderMode };
    } else if (fn === OPS.beginText) text.beginText();
    else if (fn === OPS.setTextMatrix) text.setMatrix(toMatrix2D(numbers(args)));
    else if (fn === OPS.setFont) {
      const [name, size] = argumentsOf(args);
      if (typeof name === "string") state = { ...state, fontId: name };
      if (typeof size === "number" && Number.isFinite(size)) text.fontSize = size;
    } else if (fn === OPS.setTextRise) {
      state = { ...state, rise: firstNumber(args) ?? state.rise };
    } else if (fn === OPS.setHScale) {
      text.horizontalScale = (firstNumber(args) ?? 100) / 100;
    } else if (fn === OPS.setCharSpacing) text.charSpacing = firstNumber(args) ?? 0;
    else if (fn === OPS.setWordSpacing) text.wordSpacing = firstNumber(args) ?? 0;
    else if (fn === OPS.moveText) {
      const [x = 0, y = 0] = numbers(args);
      text.moveText(x, y);
    } else if (fn === OPS.setLeadingMoveText) {
      const [x = 0, y = 0] = numbers(args);
      text.moveTextSetLeading(x, y);
    } else if (fn === OPS.setLeading) text.setLeading(firstNumber(args) ?? 0);
    else if (fn === OPS.nextLine) text.nextLine();
    else if (fn === OPS.showText || fn === OPS.showSpacedText) {
      const scaleOfWidth = options.widthScaleOf(state.fontId);
      let shown = argumentsOf(argumentsOf(args)[0]);
      if (scaleOfWidth !== 1) {
        shown = shown.map((g) =>
          isRecord(g) && typeof g.width === "number" ? { ...g, width: g.width * scaleOfWidth } : g,
        );
      }
      const scaled = [shown];
      let target: FlowGlyph[] | undefined;
      if (annotation === undefined) target = glyphs;
      else if (annotation.passes === true) {
        target = annotationGlyphs.get(annotation.id) ?? [];
        annotationGlyphs.set(annotation.id, target);
      }
      if (target !== undefined) {
        const run: PageGlyph[] = [];
        text.shift(0, state.rise);
        appendRunGlyphs(run, scaled, text, state.ctm);
        const composed = composeMatrix(state.ctm, text.textMatrix);
        const scale = Math.hypot(composed[0], composed[1]) || 1;
        const size = Math.hypot(composed[2], composed[3]) * text.fontSize;
        const style = styleOf(state, i, !marked.every(Boolean));
        for (const glyph of run) {
          target.push({
            glyph,
            style,
            dirX: composed[0] / scale,
            dirY: composed[1] / scale,
            size: Math.abs(size),
          });
        }
        if (annotation === undefined) {
          const correction = buildOriginCorrection(scaled, text, state.ctm);
          if (correction !== undefined) corrections.push(correction);
        }
        text.shift(0, -state.rise);
      }
      // pdf.js no reposiciona entre dos `showText` seguidos: `Tm` avanza solo.
      text.shift(shownTextAdvance([shown], text), 0);
    } else if (fn === OPS.constructPath) parsePath(args, state.ctm, subpaths);
    else if (fn === OPS.clip || fn === OPS.eoClip) pendingClip = true;
    else if (paint !== undefined) {
      const [fill, stroke, evenOdd] = paint;
      if (fn === OPS.closeStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) {
        const last = subpaths.at(-1);
        const first = last?.points[0];
        const end = last?.segments.at(-1)?.to;
        if (last && first && end && (end.x !== first.x || end.y !== first.y)) {
          last.segments.push({ from: end, to: first });
        }
      }
      if ((fill || stroke) && painting() && subpaths.length > 0) {
        const record: PathPaint = {
          order: i,
          subpaths,
          fill,
          stroke,
          evenOdd,
          fillColor: state.fill,
          strokeColor: state.stroke,
          fillAlpha: state.groupHidden ? 0 : state.fillAlpha,
          strokeAlpha: state.groupHidden ? 0 : state.strokeAlpha,
          strokeWidth:
            state.lineWidth *
            Math.sqrt(Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2])),
          plain: state.plain,
          clip: state.clip,
          exactClip: state.exactClip,
          passes: passes(),
        };
        paths.push(record);
      }
      if (pendingClip) {
        const only = subpaths.length === 1 ? subpaths[0] : undefined;
        state = {
          ...state,
          clip: intersect(state.clip, rectOfPoints(subpaths.flatMap((s) => s.points))),
          exactClip: state.exactClip && only !== undefined && rectOfSubpath(only) !== undefined,
        };
        pendingClip = false;
      }
      subpaths = [];
    } else if (fn === OPS.shadingFill) {
      if (painting() && state.fillAlpha > 0) {
        shadings.push({ order: i, rect: state.clip });
      }
    } else if (fn === OPS.paintImageXObject) {
      const id = argumentsOf(args)[0];
      if (typeof id === "string") placeImage(i, state.ctm, { id });
    } else if (fn === OPS.paintInlineImageXObject) {
      placeImage(i, state.ctm, { inline: argumentsOf(args)[0] });
    } else if (fn === OPS.paintImageMaskXObject) {
      placeImage(i, state.ctm, { mask: argumentsOf(args)[0] });
    } else if (fn === OPS.paintSolidColorImageMask) {
      placeImage(i, state.ctm, {
        mask: { width: 1, height: 1, data: new Uint8Array([0]) },
      });
    } else if (fn === OPS.paintImageXObjectRepeat) {
      const [id, scaleX, scaleY, positions] = argumentsOf(args);
      if (typeof id !== "string") continue;
      const at = numbers(positions);
      for (let p = 0; p + 1 < at.length; p += 2) {
        const local: Matrix2D = [Number(scaleX), 0, 0, Number(scaleY), at[p] ?? 0, at[p + 1] ?? 0];
        placeImage(i, composeMatrix(state.ctm, local), { id });
      }
    } else if (fn === OPS.paintImageMaskXObjectRepeat) {
      const [mask, sx, skx, sky, sy, positions] = argumentsOf(args);
      const at = numbers(positions);
      for (let p = 0; p + 1 < at.length; p += 2) {
        const local: Matrix2D = [
          Number(sx),
          Number(skx),
          Number(sky),
          Number(sy),
          at[p] ?? 0,
          at[p + 1] ?? 0,
        ];
        placeImage(i, composeMatrix(state.ctm, local), { mask });
      }
    } else if (fn === OPS.paintImageMaskXObjectGroup) {
      for (const mask of argumentsOf(argumentsOf(args)[0])) {
        if (!isRecord(mask)) continue;
        const local = toMatrix2D(numbers(mask["transform"]));
        placeImage(i, composeMatrix(state.ctm, local), { mask });
      }
    } else if (fn === OPS.paintInlineImageXObjectGroup) {
      const [inline, map] = argumentsOf(args);
      for (const entry of argumentsOf(map)) {
        if (!isRecord(entry)) continue;
        const local = toMatrix2D(numbers(entry["transform"]));
        const crop = {
          x: Number(entry["x"]),
          y: Number(entry["y"]),
          w: Number(entry["w"]),
          h: Number(entry["h"]),
        };
        placeImage(i, composeMatrix(state.ctm, local), { inline }, crop);
      }
    }
  }

  return { glyphs, annotationGlyphs, corrections, paths, images, shadings };
}
