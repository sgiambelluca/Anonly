/**
 * `readLayout` (PDF_Engine.md §6.1, ADR-257 §5): la forma de una página para
 * pasar el PDF a otro formato. La regla general es que solo pasa lo que se ve.
 */
import {
  EngineId,
  InvalidInputError,
  SPARSE_SCAN_MAX_CHARS,
  type BoundingBox,
  type LayoutFill,
  type LayoutImage,
  type LayoutLink,
  type LayoutRule,
  type LayoutRun,
  type PageLayout,
} from "@anonly/shared";
import type { PDFPageProxy } from "pdfjs-dist";

import {
  alignToGlyphs,
  applyMatrix,
  composeMatrix,
  composeVector,
  fontExtentsOf,
  indexGlyphs,
  inkBoxFromParallelogram,
  isBlankGlyph,
  isRecord,
  ORIGIN_CORRECTION_EPSILON,
  toMatrix2D,
  unitVectorOrDefault,
  type FontExtents,
  type Matrix2D,
  type PageGlyph,
  type Vector2,
} from "./glyph-flow.js";
import {
  bulletsOf,
  cleanText,
  describeFont,
  isBarcodeFont,
  isMostlyPrivateUse,
} from "./layout-fonts.js";
import {
  AreaIndex,
  BLACK,
  contains,
  containsPoint,
  intersect,
  rectOfPoints,
  sameColor,
  toHex,
  union,
  WHITE,
  type PaintedArea,
  type Rgb,
} from "./layout-geometry.js";
import {
  isOpaqueImage,
  renderImage,
  type ImageCover,
  type LayoutImageCodec,
} from "./layout-images.js";
import {
  rectOfSubpath,
  roundedBoxOf,
  unitRect,
  walkOperatorList,
  type FlowGlyph,
  type ImagePaint,
  type OperatorList,
  type PathPaint,
  type Subpath,
  type WalkResult,
} from "./layout-walk.js";

/** §6.1 punto 3: un rectángulo más fino que esto es un trazo. */
const THIN = 2.5;
const MIN_RULE_LENGTH = 1;
const STRAIGHT_TOLERANCE = 0.5;
const MIN_IMAGE_SIDE = 6;
const MIN_DRAWING_SIDE = 12;
const MAX_GRID_SEGMENTS = 12;
const MAX_DRAWING_WORDS = 20;
/** Un plano: curvas en buena parte de la hoja, y rótulos de pocas palabras. */
const MIN_PLAN_CURVES = 10;
const MIN_PLAN_COVERAGE = 0.15;
const MAX_LABEL_WORDS = 3.5;
/** Un código QR o de barras: muchos recuadros en poco lugar. */
const MIN_CODE_PIECES = 20;
const MAX_CODE_PIECE_AREA = 60;
const DRAWING_TOLERANCE = 2;
const OCR_IMAGE_COVERAGE = 0.6;
/** Un fondo de página no arrastra al grupo de todo lo que tiene encima. */
const BACKGROUND_RECT_COVERAGE = 0.25;
/** §6.1 punto 5: con esto tapado, una imagen ya no se puede extraer sola. */
const COVERED_IMAGE_AREA = 1;
/** §6.1 punto 6: un recuadro redondeado con texto son a lo sumo relleno y borde. */
const MAX_LABEL_PATHS = 2;
/** §6.1 punto 8: las anotaciones cuyo dibujo pasa, y las notas, que ni tapan. */
const PASSING_ANNOTATIONS = new Set(["Widget", "FreeText", "Stamp"]);
const NOTE_ANNOTATIONS = new Set(["Text", "Popup"]);
/** Anotaciones que no se dibujan: `Hidden` y `NoView`. */
const UNSEEN_FLAGS = 2 | 32;

export interface PageLayoutOptions {
  readonly images: boolean;
  readonly codec: LayoutImageCodec;
  readonly isContentVisible: (properties: unknown) => boolean;
}

interface TextItemLike {
  readonly str: string;
  readonly transform: ReadonlyArray<number>;
  readonly width: number;
  readonly fontName?: string;
  readonly hasEOL?: boolean;
}

type Styles = Readonly<Record<string, { ascent?: number; descent?: number; fontFamily?: string }>>;

interface AnnotationLike {
  readonly id: string;
  readonly subtype: string;
  readonly fieldType?: string | null;
  readonly rect: ReadonlyArray<number>;
  readonly annotationFlags?: number;
  readonly url?: string;
}

interface Seen {
  readonly visible: boolean;
  readonly color: Rgb;
}

/** Un texto ya filtrado, con lo que hace falta para decidir sobre él. */
interface Run {
  readonly run: LayoutRun;
  /** Código de barras o caracteres de uso privado: no es texto. */
  readonly pictorial: boolean;
}

function annotationRect(rect: ReadonlyArray<number>, viewport: Matrix2D): BoundingBox {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = rect;
  return rectOfPoints([
    applyMatrix(viewport, x0, y0),
    applyMatrix(viewport, x1, y0),
    applyMatrix(viewport, x0, y1),
    applyMatrix(viewport, x1, y1),
  ]);
}

/** El centro de un glifo: lo que se mira para saber si se ve. */
function glyphCenter({ glyph, dirX, dirY, size }: FlowGlyph): Vector2 {
  const middle = glyph.advance / 2;
  // El ascenso, en un marco con `y` hacia abajo, es el avance girado a la izquierda.
  return {
    x: glyph.x + dirX * middle + dirY * size * 0.3,
    y: glyph.y + dirY * middle - dirX * size * 0.3,
  };
}

/** El color que se ve: el escrito, mezclado con el fondo según su opacidad. */
function blend(color: Rgb, alpha: number, background: Rgb | null): Rgb {
  if (alpha >= 1) return color;
  const [r, g, b] = background ?? WHITE;
  const mix = (over: number, under: number): number =>
    Math.round(over * alpha + under * (1 - alpha));
  return [mix(color[0], r), mix(color[1], g), mix(color[2], b)];
}

function seenGlyph(flow: FlowGlyph, index: AreaIndex, pageRect: BoundingBox): Seen {
  const { style } = flow;
  const color = style.color ?? BLACK;
  const hidden = { visible: false, color };
  if (!style.writtenVisible) return hidden;
  const { x, y } = glyphCenter(flow);
  if (!containsPoint(intersect(pageRect, style.clip), x, y)) return hidden;
  const background = index.backgroundAt(x, y, style.order);
  if (background !== null && style.color !== null && sameColor(style.color, background)) {
    const extra = style.extraColor;
    if (extra === undefined || (extra !== null && sameColor(extra, background))) return hidden;
  }
  if (index.coveredAt(x, y, style.order)) return hidden;
  return { visible: true, color: blend(color, style.alpha, background) };
}

/** El ángulo en el sentido del reloj, en [0, 360). */
function angleOf(dir: Vector2): number {
  const degrees = (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
  const rounded = Math.round(((degrees + 360) % 360) * 100) / 100;
  return rounded >= 360 ? 0 : rounded;
}

/** Los datos de una fuente en `commonObjs`, o un objeto vacío. */
function fontObject(page: PDFPageProxy, fontId: string): Readonly<Record<string, unknown>> {
  if (fontId === "" || !page.commonObjs.has(fontId)) return {};
  const font = page.commonObjs.get(fontId) as unknown;
  return isRecord(font) ? font : {};
}

function fontReader(page: PDFPageProxy, styles: Styles) {
  return (fontId: string) => {
    const facts = fontObject(page, fontId);
    const name = typeof facts["name"] === "string" ? facts["name"] : "";
    const fallback =
      styles[fontId]?.fontFamily ??
      (typeof facts["fallbackName"] === "string" ? facts["fallbackName"] : "");
    return {
      rawName: name,
      description: describeFont({
        name,
        bold: facts["bold"] === true || facts["black"] === true,
        italic: facts["italic"] === true,
        fallback,
      }),
    };
  };
}

type ReadFont = ReturnType<typeof fontReader>;

function makeRun(
  text: string,
  fontId: string,
  origin: Vector2,
  dir: Vector2,
  up: Vector2,
  width: number,
  size: number,
  extents: FontExtents | undefined,
  color: Rgb,
  readFont: ReadFont,
): Run | undefined {
  const { rawName, description } = readFont(fontId);
  const clean = bulletsOf(cleanText(text), rawName);
  if (clean.trim().length === 0) return undefined;
  const {
    x,
    y,
    width: w,
    height: h,
  } = inkBoxFromParallelogram(origin, dir, up, width, size, extents);
  const angle = angleOf(dir);
  return {
    run: {
      text: clean,
      bbox: { x, y, width: w, height: h },
      baseline: angle === 0 ? origin.y : y + h / 2,
      angle,
      fontSize: Math.round(size * 100) / 100,
      ...description,
      color: toHex(color),
    },
    pictorial: isBarcodeFont(rawName) || isMostlyPrivateUse(clean),
  };
}

interface TextContext {
  readonly walk: WalkResult;
  readonly viewport: Matrix2D;
  readonly styles: Styles;
  readonly readFont: ReadFont;
  readonly seen: (flow: FlowGlyph) => Seen;
}

/**
 * Los textos de la página: los de `getTextContent`, cada uno partido donde
 * cambia lo que se ve, el color o la fuente de sus glifos.
 */
function textRuns(items: ReadonlyArray<TextItemLike>, context: TextContext): Run[] {
  const { walk, viewport, styles, readFont, seen } = context;
  const flow = walk.glyphs;
  const glyphs: PageGlyph[] = flow.map((f) => f.glyph);
  const index = indexGlyphs(glyphs);
  let cursor = 0;

  /** El primer glifo en ese punto que todavía no se usó; si no hay, el primero. */
  const glyphAt = (x: number, y: number): number => {
    let first = -1;
    let next = -1;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = index.get(`${Math.round(x * 10) + dx}|${Math.round(y * 10) + dy}`);
        for (const i of bucket ?? []) {
          const glyph = glyphs[i];
          if (
            glyph === undefined ||
            Math.abs(glyph.x - x) > ORIGIN_CORRECTION_EPSILON ||
            Math.abs(glyph.y - y) > ORIGIN_CORRECTION_EPSILON
          ) {
            continue;
          }
          if (first < 0 || i < first) first = i;
          if (i >= cursor && (next < 0 || i < next)) next = i;
        }
      }
    }
    return next >= 0 ? next : first;
  };

  const runs: Run[] = [];
  let last:
    | {
        readonly at: number;
        readonly origin: Vector2;
        readonly dir: Vector2;
        readonly size: number;
      }
    | undefined;

  for (const item of items) {
    const raw = toMatrix2D(item.transform);
    const matrix = composeMatrix(viewport, raw);
    const reported: Vector2 = { x: matrix[4], y: matrix[5] };

    if (item.str.trim().length === 0) {
      // El espacio que separa dos palabras del mismo renglón.
      const previous = last && runs[last.at];
      if (last && previous && item.str.length > 0 && !/\s$/.test(previous.run.text)) {
        const dx = reported.x - last.origin.x;
        const dy = reported.y - last.origin.y;
        if (Math.abs(dx * last.dir.y - dy * last.dir.x) < last.size * 0.3) {
          runs[last.at] = { ...previous, run: { ...previous.run, text: `${previous.run.text} ` } };
        }
      }
      if (item.hasEOL === true) last = undefined;
      continue;
    }

    const correction = walk.corrections.find(
      (c) =>
        Math.abs(c.from.x - reported.x) <= ORIGIN_CORRECTION_EPSILON &&
        Math.abs(c.from.y - reported.y) <= ORIGIN_CORRECTION_EPSILON,
    );
    const origin = correction?.to ?? reported;
    const dir = unitVectorOrDefault(matrix[0], matrix[1], composeVector(viewport, { x: 1, y: 0 }));
    const up = unitVectorOrDefault(matrix[2], matrix[3], composeVector(viewport, { x: 0, y: 1 }));
    const size = Math.hypot(matrix[2], matrix[3]);
    const extents = fontExtentsOf(styles, item.fontName);
    const push = (run: Run | undefined, at: Vector2): void => {
      if (run === undefined) return;
      runs.push(run);
      last = { at: runs.length - 1, origin: at, dir, size };
    };

    let start = glyphAt(reported.x, reported.y);
    if (start < 0 && correction !== undefined) start = glyphAt(origin.x, origin.y);
    const mapping = start < 0 ? undefined : alignToGlyphs(glyphs, item.str, start);

    if (mapping === undefined) {
      // Sin empalme: cuentan los glifos que caen dentro de la caja del texto.
      const inside = flow.filter((f) => {
        const dx = f.glyph.x - origin.x;
        const dy = f.glyph.y - origin.y;
        const along = dx * dir.x + dy * dir.y;
        const across = Math.abs(dx * dir.y - dy * dir.x);
        return along > -0.5 && along < item.width - 0.5 && across < size * 0.3;
      });
      const written = inside.filter((f) => !isBlankGlyph(f.glyph));
      if (written.some((f) => !seen(f).visible)) continue;
      const sample = written[0];
      // Sin un glifo que mirar no se sabe si se ve: no pasa.
      if (sample === undefined) continue;
      const color = seen(sample).color;
      const fontId = item.fontName ?? sample.style.fontId;
      push(
        makeRun(item.str, fontId, origin, dir, up, item.width, size, extents, color, readFont),
        origin,
      );
      continue;
    }

    const chars = Array.from(item.str);
    interface Piece {
      from: number;
      to: number;
      key: string;
      seen: Seen;
      glyphs: FlowGlyph[];
    }
    const pieces: Piece[] = [];
    for (let k = 0; k < chars.length; k += 1) {
      const at = mapping[k] ?? -1;
      const glyph = flow[at];
      if (at >= 0) cursor = Math.max(cursor, at + 1);
      const current = pieces.at(-1);
      if (glyph === undefined || isBlankGlyph(glyph.glyph)) {
        if (current) current.to = k + 1;
        continue;
      }
      const state = seen(glyph);
      const key = state.visible ? `${toHex(state.color)}|${glyph.style.fontId}` : "hidden";
      if (current?.key === key) {
        current.to = k + 1;
        current.glyphs.push(glyph);
      } else {
        pieces.push({
          from: current ? k : 0,
          to: k + 1,
          key,
          seen: state,
          glyphs: [glyph],
        });
      }
    }

    for (const piece of pieces) {
      if (!piece.seen.visible) continue;
      const text = chars.slice(piece.from, piece.to).join("");
      const head = piece.glyphs[0];
      const tail = piece.glyphs.at(-1);
      const fontId = item.fontName ?? head?.style.fontId ?? "";
      if (pieces.length === 1 || head === undefined || tail === undefined) {
        push(
          makeRun(
            text,
            fontId,
            origin,
            dir,
            up,
            item.width,
            size,
            extents,
            piece.seen.color,
            readFont,
          ),
          origin,
        );
        continue;
      }
      const from: Vector2 = { x: head.glyph.x, y: head.glyph.y };
      const width =
        (tail.glyph.x - from.x) * dir.x + (tail.glyph.y - from.y) * dir.y + tail.glyph.advance;
      push(
        makeRun(text, fontId, from, dir, up, width, size, extents, piece.seen.color, readFont),
        from,
      );
    }
  }
  return runs;
}

/** La parte de la caja de un campo que ocupa su texto, si es un renglón derecho. */
function fieldBox(flow: ReadonlyArray<FlowGlyph>, box: BoundingBox): BoundingBox {
  const ink = flow.filter((f) => !isBlankGlyph(f.glyph));
  const [head, tail] = [ink[0], ink.at(-1)];
  if (head === undefined || tail === undefined) return box;
  const inLine = ink.every(
    (f) => f.dirX > 0.999 && Math.abs(f.glyph.y - head.glyph.y) <= head.size * 0.5,
  );
  const x = Math.max(box.x, head.glyph.x);
  const right = Math.min(box.x + box.width, tail.glyph.x + tail.glyph.advance);
  return inLine && right > x ? { ...box, x, width: right - x } : box;
}

/** El valor que se ve de un campo de formulario. */
function fieldRun(
  flow: ReadonlyArray<FlowGlyph>,
  box: BoundingBox,
  seen: (flow: FlowGlyph) => Seen,
  readFont: ReadFont,
): Run | undefined {
  let text = "";
  let previous: FlowGlyph | undefined;
  let first: { readonly flow: FlowGlyph; readonly color: Rgb } | undefined;
  for (const item of flow) {
    if (!isBlankGlyph(item.glyph)) {
      const state = seen(item);
      if (!state.visible) continue;
      first ??= { flow: item, color: state.color };
    }
    if (previous !== undefined) {
      const dx = item.glyph.x - previous.glyph.x;
      const dy = item.glyph.y - previous.glyph.y;
      const gap = dx * previous.dirX + dy * previous.dirY - previous.glyph.advance;
      const across = Math.abs(dx * previous.dirY - dy * previous.dirX);
      if ((across > previous.size * 0.5 || gap > previous.size) && !/\s$/.test(text)) text += " ";
    }
    text += item.glyph.unicode;
    previous = item;
  }
  if (first === undefined || box.width <= 0 || box.height <= 0) return undefined;
  const { rawName, description } = readFont(first.flow.style.fontId);
  const clean = bulletsOf(cleanText(text.trim()), rawName);
  if (clean.length === 0) return undefined;
  const angle = angleOf({ x: first.flow.dirX, y: first.flow.dirY });
  return {
    run: {
      text: clean,
      bbox: fieldBox(flow, box),
      baseline: angle === 0 ? first.flow.glyph.y : box.y + box.height / 2,
      angle,
      fontSize: Math.round(first.flow.size * 100) / 100,
      ...description,
      color: toHex(first.color),
    },
    pictorial: isBarcodeFont(rawName) || isMostlyPrivateUse(clean),
  };
}

/**
 * El texto de un `FreeText` o un `Stamp`: un texto por renglón, con la caja de
 * sus glifos.
 */
function annotationRuns(
  flow: ReadonlyArray<FlowGlyph>,
  seen: (flow: FlowGlyph) => Seen,
  styles: Styles,
  readFont: ReadFont,
): Run[] {
  const lines: FlowGlyph[][] = [];
  for (const item of flow) {
    if (!isBlankGlyph(item.glyph) && !seen(item).visible) continue;
    const line = lines.at(-1);
    const previous = line?.at(-1);
    const same =
      previous !== undefined &&
      previous.style.fontId === item.style.fontId &&
      Math.abs(
        (item.glyph.x - previous.glyph.x) * previous.dirY -
          (item.glyph.y - previous.glyph.y) * previous.dirX,
      ) <=
        previous.size * 0.5;
    if (line && same) line.push(item);
    else lines.push([item]);
  }
  return lines.flatMap((line) => {
    const head = line.find((f) => !isBlankGlyph(f.glyph));
    const tail = line.at(-1);
    if (head === undefined || tail === undefined) return [];
    const { dirX, dirY, glyph } = head;
    const width =
      (tail.glyph.x - glyph.x) * dirX + (tail.glyph.y - glyph.y) * dirY + tail.glyph.advance;
    const run = makeRun(
      line.map((f) => f.glyph.unicode).join(""),
      head.style.fontId,
      { x: glyph.x, y: glyph.y },
      { x: dirX, y: dirY },
      { x: dirY, y: -dirX },
      width,
      head.size,
      fontExtentsOf(styles, head.style.fontId),
      seen(head).color,
      readFont,
    );
    return run ? [run] : [];
  });
}

/** La caja de un subcamino que es un recuadro, derecho o de puntas redondeadas. */
const boxOfSubpath = (subpath: Subpath): BoundingBox | undefined =>
  rectOfSubpath(subpath) ?? roundedBoxOf(subpath);

/** El signo del área: dos rectángulos anidados del mismo sentido no dejan hueco sin `f*`. */
const windingOf = (points: Subpath["points"]): number =>
  Math.sign(
    points.reduce((sum, p, i) => {
      const next = points[(i + 1) % points.length] ?? p;
      return sum + p.x * next.y - next.x * p.y;
    }, 0),
  );

/** Los rectángulos de un relleno: los de un marco (uno dentro de otro) no son lisos. */
function rectsOf(path: PathPaint): {
  readonly solid: BoundingBox[];
  readonly frames: ReadonlyArray<readonly [outer: BoundingBox, inner: BoundingBox]>;
} {
  const winding = new Map<BoundingBox, number>();
  const rects = path.subpaths.flatMap((s) => {
    const box = boxOfSubpath(s);
    if (box === undefined) return [];
    winding.set(box, windingOf(s.points));
    return [box];
  });
  const frames: Array<readonly [BoundingBox, BoundingBox]> = [];
  const hollow = new Set<BoundingBox>();
  if (rects.length <= 200) {
    for (const outer of rects) {
      for (const inner of rects) {
        if (
          outer !== inner &&
          !hollow.has(inner) &&
          (path.evenOdd || winding.get(inner) !== winding.get(outer)) &&
          inner.width < outer.width &&
          inner.height < outer.height &&
          contains(outer, inner, 0)
        ) {
          frames.push([outer, inner]);
          hollow.add(outer);
          hollow.add(inner);
        }
      }
    }
  }
  return { solid: rects.filter((r) => !hollow.has(r)), frames };
}

const pathBox = (path: PathPaint): BoundingBox =>
  rectOfPoints(path.subpaths.flatMap((s) => s.points));

/** Lo pintado que puede ser fondo o tapar, en orden de dibujo. */
function areaIndexOf(
  walk: WalkResult,
  pageRect: BoundingBox,
): { readonly index: AreaIndex; readonly images: ReadonlyArray<[PaintedArea, ImagePaint]> } {
  const index = new AreaIndex(pageRect.width, pageRect.height);
  for (const path of walk.paths) {
    const clip = intersect(pageRect, path.clip);
    // Una raya gruesa, como la de un marcador negro, también tapa.
    if (path.stroke && path.strokeAlpha > 0 && path.strokeWidth >= THIN) {
      const solid = path.plain && path.strokeAlpha >= 0.99;
      for (const { rect, exact } of strokeBoxes(path)) {
        if (!exact) continue;
        index.add({
          order: path.order + 0.5,
          rect: intersect(rect, clip),
          color: solid ? path.strokeColor : null,
          opaque: solid && path.exactClip && path.strokeColor !== null,
        });
      }
    }
    if (!path.fill || path.fillAlpha <= 0) continue;
    const blended = !path.plain || path.fillAlpha < 0.99;
    const color = blended ? null : path.fillColor;
    const { solid, frames } = rectsOf(path);
    for (const rect of solid) {
      index.add({
        order: path.order,
        rect: intersect(rect, clip),
        color,
        opaque: !blended && path.exactClip && path.fillColor !== null,
      });
    }
    // Una forma que no es un recuadro es fondo de lo que tiene encima, pero no tapa.
    if (solid.length === 0 && frames.length === 0) {
      index.add({ order: path.order, rect: intersect(pathBox(path), clip), color, opaque: false });
    }
  }
  const images: Array<[PaintedArea, ImagePaint]> = [];
  for (const paint of walk.images) {
    const area: PaintedArea = {
      order: paint.order,
      rect: intersect(intersect(unitRect(paint.matrix), paint.clip), pageRect),
      color: null,
      opaque: false,
    };
    index.add(area);
    images.push([area, paint]);
  }
  for (const shading of walk.shadings) {
    index.add({
      order: shading.order,
      rect: intersect(shading.rect, pageRect),
      color: null,
      opaque: false,
    });
  }
  return { index, images };
}

/** Un trazo de la página, ya recortado; `undefined` si no se ve. */
function visibleRule(
  from: Vector2,
  to: Vector2,
  width: number,
  color: Rgb,
  order: number,
  clip: BoundingBox,
  index: AreaIndex,
): LayoutRule | undefined {
  const horizontal = Math.abs(from.y - to.y) <= STRAIGHT_TOLERANCE;
  if (!horizontal && Math.abs(from.x - to.x) > STRAIGHT_TOLERANCE) return undefined;
  const at = horizontal ? (from.y + to.y) / 2 : (from.x + to.x) / 2;
  const [acrossFrom, acrossSize] = horizontal ? [clip.y, clip.height] : [clip.x, clip.width];
  if (at < acrossFrom - width || at > acrossFrom + acrossSize + width) return undefined;
  const [alongFrom, alongSize] = horizontal ? [clip.x, clip.width] : [clip.y, clip.height];
  const a = horizontal ? from.x : from.y;
  const b = horizontal ? to.x : to.y;
  const start = Math.max(Math.min(a, b), alongFrom);
  const end = Math.min(Math.max(a, b), alongFrom + alongSize);
  if (end - start < MIN_RULE_LENGTH) return undefined;
  const middle = (start + end) / 2;
  const [mx, my] = horizontal ? [middle, at] : [at, middle];
  const background = index.backgroundAt(mx, my, order);
  if (background !== null && sameColor(color, background)) return undefined;
  const box = horizontal
    ? { x: start, y: at - width / 2, width: end - start, height: width }
    : { x: at - width / 2, y: start, width, height: end - start };
  if (index.covered(box, order)) {
    // Un trazo repetido encima, del mismo color, no lo oculta.
    const top = index.backgroundAt(mx, my, Number.POSITIVE_INFINITY);
    if (top === null || !sameColor(color, top)) return undefined;
  }
  return horizontal
    ? { x1: start, y1: at, x2: end, y2: at, width, color: toHex(color) }
    : { x1: at, y1: start, x2: at, y2: end, width, color: toHex(color) };
}

/** Una forma que se ve: para saber si la página dibuja algo y para armar los dibujos. */
interface Mark {
  readonly rect: BoundingBox;
  readonly segments: number;
  readonly curves: number;
  readonly grid: boolean;
  readonly plainRect: boolean;
  /** Cuántos trazados suma, si todos son recuadros y si alguno es redondeado. */
  readonly paths: number;
  readonly boxes: boolean;
  readonly rounded: boolean;
}

interface Shapes {
  readonly rules: LayoutRule[];
  readonly fills: LayoutFill[];
  readonly marks: Mark[];
}

function sidesOf({ x, y, width, height }: BoundingBox): ReadonlyArray<{
  readonly from: Vector2;
  readonly to: Vector2;
}> {
  const a = { x, y };
  const b = { x: x + width, y };
  const c = { x: x + width, y: y + height };
  const d = { x, y: y + height };
  return [
    { from: a, to: b },
    { from: d, to: c },
    { from: a, to: d },
    { from: b, to: c },
  ];
}

function shapesOf(walk: WalkResult, pageRect: BoundingBox, index: AreaIndex): Shapes {
  const rules: LayoutRule[] = [];
  const fills: LayoutFill[] = [];
  const marks: Mark[] = [];

  for (const path of walk.paths) {
    if (!path.passes) continue;
    const clip = intersect(pageRect, path.clip);
    const fill = path.fill && path.fillAlpha > 0;
    const stroke = path.stroke && path.strokeAlpha > 0;
    if (!fill && !stroke) continue;
    const box = intersect(pathBox(path), clip);
    const centerX = box.x + box.width / 2;
    const centerY = box.y + box.height / 2;
    const background = index.backgroundAt(centerX, centerY, path.order);
    const differs = (color: Rgb | null): boolean =>
      color === null || background === null || !sameColor(color, background);
    const inside = containsPoint(pageRect, centerX, centerY);
    if (
      inside &&
      ((fill && differs(path.fillColor)) || (stroke && differs(path.strokeColor))) &&
      !index.covered(box, path.order + 0.5)
    ) {
      const segments = path.subpaths.reduce((sum, s) => sum + s.segments.length + s.curves, 0);
      const curves = path.subpaths.reduce((sum, s) => sum + s.curves, 0);
      const single = path.subpaths.length === 1 ? path.subpaths[0] : undefined;
      marks.push({
        rect: box,
        segments,
        curves,
        grid:
          curves === 0 &&
          path.subpaths.every((s) =>
            s.segments.every(
              ({ from, to }) =>
                Math.abs(from.x - to.x) <= STRAIGHT_TOLERANCE ||
                Math.abs(from.y - to.y) <= STRAIGHT_TOLERANCE,
            ),
          ),
        plainRect: single !== undefined && rectOfSubpath(single) !== undefined,
        paths: 1,
        boxes: path.subpaths.every((s) => boxOfSubpath(s) !== undefined),
        rounded: path.subpaths.some((s) => roundedBoxOf(s) !== undefined),
      });
    }

    const strokeColor = path.strokeColor ?? BLACK;
    const addRule = (
      from: Vector2,
      to: Vector2,
      width: number,
      color: Rgb,
      order: number,
    ): void => {
      const rule = visibleRule(from, to, width, color, order, clip, index);
      if (rule !== undefined) rules.push(rule);
    };
    const { solid, frames } = rectsOf(path);
    const thin = new Set<string>();
    const keyOf = (r: BoundingBox): string => `${r.x}|${r.y}|${r.width}|${r.height}`;

    for (const [outer, inner] of frames) {
      const gap = Math.max((outer.width - inner.width) / 2, (outer.height - inner.height) / 2);
      if (!fill || gap >= THIN || path.fillColor === null) continue;
      const x0 = outer.x + gap / 2;
      const x1 = outer.x + outer.width - gap / 2;
      const y0 = outer.y + gap / 2;
      const y1 = outer.y + outer.height - gap / 2;
      addRule({ x: x0, y: y0 }, { x: x1, y: y0 }, gap, path.fillColor, path.order);
      addRule({ x: x0, y: y1 }, { x: x1, y: y1 }, gap, path.fillColor, path.order);
      addRule({ x: x0, y: y0 }, { x: x0, y: y1 }, gap, path.fillColor, path.order);
      addRule({ x: x1, y: y0 }, { x: x1, y: y1 }, gap, path.fillColor, path.order);
    }

    for (const rect of solid) {
      const short = Math.min(rect.width, rect.height);
      if (short < THIN) {
        // Un rectángulo finito es un solo trazo, por su eje largo.
        thin.add(keyOf(rect));
        const color = fill ? path.fillColor : strokeColor;
        if (color === null) continue;
        const y = rect.y + rect.height / 2;
        const x = rect.x + rect.width / 2;
        const flat = rect.width >= rect.height;
        addRule(
          flat ? { x: rect.x, y } : { x, y: rect.y },
          flat ? { x: rect.x + rect.width, y } : { x, y: rect.y + rect.height },
          Math.max(short, stroke ? path.strokeWidth : 0.1),
          color,
          path.order,
        );
        continue;
      }
      if (!fill || path.fillColor === null) continue;
      const shown = intersect(rect, clip);
      if (shown.width <= 0 || shown.height <= 0) continue;
      const under = index.backgroundAt(
        shown.x + shown.width / 2,
        shown.y + shown.height / 2,
        path.order,
      );
      // Solo blanco sobre blanco: un relleno repetido del mismo color se ve igual.
      if (under !== null && sameColor(path.fillColor, WHITE) && sameColor(under, WHITE)) continue;
      if (index.covered(shown, path.order)) continue;
      fills.push({ bbox: shown, color: toHex(path.fillColor) });
    }

    if (!stroke) continue;
    for (const subpath of path.subpaths) {
      const rect = rectOfSubpath(subpath);
      if (rect !== undefined && thin.has(keyOf(rect))) continue;
      // Un recuadro redondeado da los cuatro lados de su caja.
      const rounded = roundedBoxOf(subpath);
      for (const { from, to } of rounded ? sidesOf(rounded) : subpath.segments) {
        // El borde se dibuja después del relleno del mismo camino.
        addRule(from, to, Math.max(path.strokeWidth, 0.1), strokeColor, path.order + 0.5);
      }
    }
  }
  return { rules, fills, marks };
}

/** Grupos de formas que se tocan, sobre una grilla de celdas. */
function groupMarks(marks: ReadonlyArray<Mark>, pageRect: BoundingBox): Mark[] {
  const cell = 4;
  const columns = Math.max(1, Math.ceil(pageRect.width / cell) + 2);
  const rows = Math.max(1, Math.ceil(pageRect.height / cell) + 2);
  const owner = new Int32Array(columns * rows).fill(-1);
  const parent = marks.map((_, i) => i);
  const root = (i: number): number => {
    let at = i;
    while (parent[at] !== at) {
      parent[at] = parent[parent[at] as number] as number;
      at = parent[at] as number;
    }
    return at;
  };
  marks.forEach((mark, i) => {
    const { x, y, width, height } = mark.rect;
    const clampColumn = (v: number): number => Math.min(columns - 1, Math.max(0, v));
    const clampRow = (v: number): number => Math.min(rows - 1, Math.max(0, v));
    for (
      let r = clampRow(Math.floor((y - 1) / cell));
      r <= clampRow(Math.floor((y + height + 1) / cell));
      r += 1
    ) {
      for (
        let c = clampColumn(Math.floor((x - 1) / cell));
        c <= clampColumn(Math.floor((x + width + 1) / cell));
        c += 1
      ) {
        const at = r * columns + c;
        const other = owner[at] as number;
        if (other >= 0) parent[root(other)] = root(i);
        owner[at] = i;
      }
    }
  });
  const groups = new Map<number, Mark>();
  marks.forEach((mark, i) => {
    const key = root(i);
    const group = groups.get(key);
    groups.set(
      key,
      group === undefined
        ? mark
        : {
            rect: union(group.rect, mark.rect),
            segments: group.segments + mark.segments,
            curves: group.curves + mark.curves,
            grid: group.grid && mark.grid,
            plainRect: false,
            paths: group.paths + mark.paths,
            boxes: group.boxes && mark.boxes,
            rounded: group.rounded || mark.rounded,
          },
    );
  });
  return [...groups.values()];
}

const overlaps = (a: BoundingBox, b: BoundingBox): boolean => {
  const common = intersect(a, b);
  return common.width > 0 && common.height > 0;
};

/** Un dibujo con mucho texto, o que corta un renglón, es un fondo: el texto manda. */
function textRulesOut(box: BoundingBox, runs: ReadonlyArray<Run>): boolean {
  const inside: LayoutRun[] = [];
  const outside: LayoutRun[] = [];
  for (const { run } of runs) {
    if (contains(box, run.bbox, DRAWING_TOLERANCE)) inside.push(run);
    else {
      const middle = run.bbox.y + run.bbox.height / 2;
      if (overlaps(box, run.bbox) && middle > box.y && middle < box.y + box.height) return true;
      outside.push(run);
    }
  }
  const words = inside.reduce((sum, r) => sum + r.text.trim().split(/\s+/).length, 0);
  if (words > MAX_DRAWING_WORDS) return true;
  return inside.some((a) =>
    outside.some((b) => {
      const gap = Math.max(
        b.bbox.x - (a.bbox.x + a.bbox.width),
        a.bbox.x - (b.bbox.x + b.bbox.width),
      );
      return Math.abs(a.baseline - b.baseline) < a.fontSize * 0.3 && gap <= a.fontSize;
    }),
  );
}

function mergeBoxes(boxes: ReadonlyArray<BoundingBox>): BoundingBox[] {
  const out: BoundingBox[] = [];
  for (let box of boxes) {
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const other = out[i] as BoundingBox;
      if (overlaps(box, other)) {
        box = union(box, other);
        out.splice(i, 1);
        i = out.length;
      }
    }
    out.push(box);
  }
  return out;
}

/** §6.1 punto 6: un botón o una etiqueta, con su texto adentro. */
function isLabel(group: Mark, runs: ReadonlyArray<Run>): boolean {
  return (
    group.paths <= MAX_LABEL_PATHS &&
    group.boxes &&
    group.rounded &&
    runs.some(({ run }) => contains(group.rect, run.bbox, DRAWING_TOLERANCE))
  );
}

/** Algo opaco dibujado sobre lo anterior. Sin `color` no se puede repetir pintando su caja. */
interface Cover {
  readonly order: number;
  readonly rect: BoundingBox;
  readonly color: Rgb | null;
}

/** Los lados de un trazo recto grueso como rectángulos; una curva o una diagonal, por su caja. */
function strokeBoxes(path: PathPaint): ReadonlyArray<{ rect: BoundingBox; exact: boolean }> {
  const half = Math.max(path.strokeWidth, 0.1) / 2;
  return path.subpaths.flatMap((subpath) => {
    const rounded = roundedBoxOf(subpath);
    const lines = rounded
      ? sidesOf(rounded).map(({ from, to }) => [from, to])
      : subpath.curves > 0
        ? [subpath.points]
        : subpath.segments.map(({ from, to }) => [from, to]);
    return lines.map((line) => {
      const { x, y, width, height } = rectOfPoints(line);
      return {
        rect: { x: x - half, y: y - half, width: width + half * 2, height: height + half * 2 },
        exact: Math.min(width, height) <= STRAIGHT_TOLERANCE,
      };
    });
  });
}

/** Lo que queda de `outer` sin `inner`: los cuatro lados de un marco. */
function frameSides(outer: BoundingBox, inner: BoundingBox): BoundingBox[] {
  const bottom = inner.y + inner.height;
  const right = inner.x + inner.width;
  return [
    { ...outer, height: inner.y - outer.y },
    { ...outer, y: bottom, height: outer.y + outer.height - bottom },
    { x: outer.x, y: inner.y, width: inner.x - outer.x, height: inner.height },
    { x: right, y: inner.y, width: outer.x + outer.width - right, height: inner.height },
  ];
}

function coversOf(path: PathPaint, pageRect: BoundingBox): Cover[] {
  if (!path.plain) return [];
  const clip = intersect(path.clip, pageRect);
  const covers: Cover[] = [];
  const add = (rect: BoundingBox, color: Rgb | null, exact: boolean, order: number): void => {
    covers.push({
      order,
      rect: intersect(rect, clip),
      color: exact && path.exactClip ? color : null,
    });
  };
  if (path.fill && path.fillAlpha >= 0.99) {
    const { solid, frames } = rectsOf(path);
    for (const [outer, inner] of frames) {
      for (const side of frameSides(outer, inner)) add(side, path.fillColor, true, path.order);
    }
    for (const rect of solid) add(rect, path.fillColor, true, path.order);
    for (const subpath of path.subpaths) {
      if (boxOfSubpath(subpath) === undefined) {
        add(rectOfPoints(subpath.points), path.fillColor, false, path.order);
      }
    }
  }
  if (path.stroke && path.strokeAlpha >= 0.99) {
    for (const { rect, exact } of strokeBoxes(path)) {
      add(rect, path.strokeColor, exact, path.order + 0.5);
    }
  }
  return covers;
}

/**
 * §6.1 punto 5: lo opaco dibujado sobre cada imagen. Ante la duda se cuenta
 * (cualquier forma, por su caja), sin color: la zona se dibuja como se ve.
 */
function coverFinder(
  walk: WalkResult,
  images: ReadonlyArray<[PaintedArea, ImagePaint]>,
  pageRect: BoundingBox,
): (area: PaintedArea) => ReadonlyArray<Cover> {
  const covers: Cover[] = [
    ...walk.paths.flatMap((path) => coversOf(path, pageRect)),
    ...images
      .filter(([, paint]) => paint.plain)
      .map(([area]) => ({ order: area.order, rect: area.rect, color: null })),
    ...walk.shadings.map(({ order, rect }) => ({ order, rect, color: null })),
  ].sort((x, y) => x.order - y.order);
  return (area) =>
    covers.filter((cover) => {
      const common = intersect(cover.rect, area.rect);
      return cover.order > area.order && common.width * common.height > COVERED_IMAGE_AREA;
    });
}

/**
 * Un plano o un esquema: curvas que ocupan buena parte de la hoja, con rótulos
 * sueltos. Un adorno con un texto corrido encima tiene frases, no rótulos.
 */
function isPlan(group: Mark, runs: ReadonlyArray<Run>, pageRect: BoundingBox): boolean {
  const { rect, curves, grid } = group;
  if (grid || curves < MIN_PLAN_CURVES) return false;
  if (rect.width * rect.height < MIN_PLAN_COVERAGE * pageRect.width * pageRect.height) return false;
  const inside = runs
    .map(({ run }) => run)
    .filter((run) => contains(rect, run.bbox, DRAWING_TOLERANCE))
    .sort((a, b) => a.baseline - b.baseline || a.bbox.x - b.bbox.x);
  let phrases = 0;
  let words = 0;
  let last: LayoutRun | undefined;
  for (const run of inside) {
    const follows =
      last !== undefined &&
      Math.abs(run.baseline - last.baseline) < run.fontSize * 0.3 &&
      Math.abs(run.bbox.x - last.bbox.x - last.bbox.width) < run.fontSize;
    if (!follows) phrases += 1;
    words += run.text.trim().split(/\s+/).length;
    last = run;
  }
  return words <= phrases * MAX_LABEL_WORDS;
}

/** Un código hecho con recuadros: sus piezas son mucho más chicas que las celdas de una tabla. */
function isCode(group: Mark, runs: ReadonlyArray<Run>): boolean {
  const pieces = group.segments / 4;
  return (
    pieces >= MIN_CODE_PIECES &&
    group.rect.width * group.rect.height <= pieces * MAX_CODE_PIECE_AREA &&
    !runs.some(({ run }) => contains(group.rect, run.bbox, DRAWING_TOLERANCE))
  );
}

function drawingsOf(
  marks: ReadonlyArray<Mark>,
  runs: ReadonlyArray<Run>,
  pageRect: BoundingBox,
): BoundingBox[] {
  const loose = marks.filter(
    (m) =>
      !(
        m.plainRect &&
        m.rect.width * m.rect.height > pageRect.width * pageRect.height * BACKGROUND_RECT_COVERAGE
      ),
  );
  const text = runs.filter((r) => !r.pictorial);
  const vector = groupMarks(loose, pageRect)
    .filter(
      (g) =>
        (g.curves > 0 || (g.segments > MAX_GRID_SEGMENTS && !g.grid) || isCode(g, text)) &&
        g.rect.width > MIN_DRAWING_SIDE &&
        g.rect.height > MIN_DRAWING_SIDE &&
        !isLabel(g, text) &&
        (isPlan(g, text, pageRect) || !textRulesOut(g.rect, text)),
    )
    .map((g) => g.rect);
  const pictorial = runs
    .filter((r) => r.pictorial)
    .map((r) => intersect(r.run.bbox, pageRect))
    .filter((r) => r.width > 0 && r.height > 0);
  return mergeBoxes([...pictorial, ...vector]);
}

function linksOf(
  annotations: ReadonlyArray<AnnotationLike>,
  viewport: Matrix2D,
  pageRect: BoundingBox,
): LayoutLink[] {
  return annotations.flatMap((a) => {
    if (a.subtype !== "Link" || ((a.annotationFlags ?? 0) & UNSEEN_FLAGS) !== 0) return [];
    const { url } = a;
    if (url === undefined || !/^(https?|mailto):/i.test(url)) return [];
    const bbox = intersect(annotationRect(a.rect, viewport), pageRect);
    return bbox.width > 0 && bbox.height > 0 ? [{ bbox, url }] : [];
  });
}

export async function readPageLayout(
  page: PDFPageProxy,
  pageIndex: number,
  options: PageLayoutOptions,
): Promise<PageLayout> {
  const viewport = page.getViewport({ scale: 1 });
  const viewportMatrix = toMatrix2D(viewport.transform);
  const pageRect = { x: 0, y: 0, width: viewport.width, height: viewport.height };

  const annotations = (await page.getAnnotations()) as ReadonlyArray<AnnotationLike>;
  const content = await page.getTextContent({ disableNormalization: true });
  const operatorList = (await page.getOperatorList()) as OperatorList;
  const drawn = annotations.filter(
    (a) => !NOTE_ANNOTATIONS.has(a.subtype) && ((a.annotationFlags ?? 0) & UNSEEN_FLAGS) === 0,
  );
  const walk = walkOperatorList(operatorList, {
    viewport: viewportMatrix,
    pageRect,
    annotations: new Map(drawn.map((a) => [a.id, PASSING_ANNOTATIONS.has(a.subtype)])),
    isContentVisible: options.isContentVisible,
    widthScaleOf: (fontId) => {
      const font = fontObject(page, fontId);
      const matrix: unknown = font["fontMatrix"];
      const scale: unknown = Array.isArray(matrix) ? (matrix as ReadonlyArray<unknown>)[0] : 0;
      return typeof scale === "number" && scale !== 0 ? scale * 1000 : 1;
    },
  });

  const { index, images: imageAreas } = areaIndexOf(walk, pageRect);
  // Si una imagen tapa o no solo importa cuando se pintó encima de un glifo o de otra.
  const allGlyphs = [...walk.glyphs, ...[...walk.annotationGlyphs.values()].flat()];
  for (const [area, paint] of imageAreas) {
    const onTop =
      allGlyphs.some((f) => {
        const { x, y } = glyphCenter(f);
        return f.style.order < area.order && containsPoint(area.rect, x, y);
      }) ||
      imageAreas.some(([other]) => other.order < area.order && overlaps(area.rect, other.rect));
    if (onTop) area.opaque = await isOpaqueImage(page, paint, options.codec);
  }

  const styles = content.styles as Styles;
  const readFont = fontReader(page, styles);
  const cache = new Map<FlowGlyph, Seen>();
  const seen = (flow: FlowGlyph): Seen => {
    let state = cache.get(flow);
    if (state === undefined) {
      state = seenGlyph(flow, index, pageRect);
      cache.set(flow, state);
    }
    return state;
  };

  const items = content.items.flatMap((item) => ("str" in item ? [item as TextItemLike] : []));
  const runs = textRuns(items, {
    walk,
    viewport: viewportMatrix,
    styles,
    readFont,
    seen,
  });
  for (const field of drawn) {
    const flow = walk.annotationGlyphs.get(field.id);
    if (flow === undefined) continue;
    // El sello de una firma digital es un campo, pero no tiene un valor: son renglones.
    if (field.subtype !== "Widget" || field.fieldType === "Sig") {
      runs.push(...annotationRuns(flow, seen, styles, readFont));
      continue;
    }
    const box = intersect(annotationRect(field.rect, viewportMatrix), pageRect);
    const run = fieldRun(flow, box, seen, readFont);
    if (run !== undefined) runs.push(run);
  }

  const { rules, fills, marks } = shapesOf(walk, pageRect, index);
  const shownImages = imageAreas.filter(
    ([area, paint]) =>
      paint.passes &&
      area.rect.width > 0 &&
      area.rect.height > 0 &&
      !index.covered(area.rect, area.order),
  );

  const characters = runs
    .filter((r) => !r.pictorial)
    .reduce((sum, r) => sum + r.run.text.replace(/\s/g, "").length, 0);
  const draws = marks.length > 0 || shownImages.length > 0 || walk.shadings.length > 0;
  const scanned = shownImages.some(
    ([area]) =>
      area.rect.width * area.rect.height >= pageRect.width * pageRect.height * OCR_IMAGE_COVERAGE,
  );
  const needsOcr = (characters === 0 && draws) || (scanned && characters < SPARSE_SCAN_MAX_CHARS);

  const zones = options.images ? drawingsOf(marks, runs, pageRect) : [];
  const insideOf = (boxes: ReadonlyArray<BoundingBox>, box: BoundingBox): boolean =>
    boxes.some((d) => contains(d, box, DRAWING_TOLERANCE));
  const images: LayoutImage[] = [];
  const covered: BoundingBox[] = [];
  if (options.images) {
    const coversOver = coverFinder(walk, imageAreas, pageRect);
    const large = shownImages.filter(
      ([{ rect }]) => Math.min(rect.width, rect.height) >= MIN_IMAGE_SIDE && !insideOf(zones, rect),
    );
    const paintable: Array<readonly [BoundingBox, ImagePaint, ReadonlyArray<ImageCover>]> = [];
    for (const [area, paint] of large) {
      const covers = coversOver(area).flatMap(({ rect, color }) =>
        color === null ? [] : [{ rect: intersect(rect, area.rect), color }],
      );
      if (covers.length === coversOver(area).length) paintable.push([area.rect, paint, covers]);
      else covered.push(area.rect);
    }
    for (const [rect, paint, covers] of paintable) {
      if (insideOf(covered, rect)) continue;
      const image = await renderImage(page, paint, rect, options.codec, covers);
      if (image !== undefined) images.push({ bbox: rect, image });
    }
  }
  const drawings = mergeBoxes([...zones, ...covered]);
  // Un dibujo se lleva su texto, salvo que sea el fondo de un párrafo.
  const text = runs.filter((r) => !r.pictorial);
  const takers = [...zones, ...covered.filter((box) => !textRulesOut(box, text))];
  const outsideDrawings = (box: BoundingBox): boolean => !insideOf(drawings, box);

  return {
    pageIndex,
    width: viewport.width,
    height: viewport.height,
    runs: text.filter((r) => !insideOf(takers, r.run.bbox)).map((r) => r.run),
    rules: rules.filter((r) =>
      outsideDrawings({ x: r.x1, y: r.y1, width: r.x2 - r.x1, height: r.y2 - r.y1 }),
    ),
    fills: fills.filter((f) => outsideDrawings(f.bbox)),
    images,
    drawings,
    links: linksOf(annotations, viewportMatrix, pageRect),
    needsOcr,
  };
}

const PAGE_LISTS = ["runs", "rules", "fills", "images", "drawings", "links"] as const;

function isPageLayout(value: unknown): value is PageLayout {
  return (
    isRecord(value) &&
    typeof value["pageIndex"] === "number" &&
    typeof value["width"] === "number" &&
    typeof value["height"] === "number" &&
    typeof value["needsOcr"] === "boolean" &&
    PAGE_LISTS.every((key) => Array.isArray(value[key]))
  );
}

const isPageLayouts = (value: unknown): value is ReadonlyArray<PageLayout> =>
  Array.isArray(value) && value.every(isPageLayout);

/**
 * Decodifica lo que cruzó la frontera del `PdfWorker` para `readLayout`
 * (ADR-055): las medidas y las listas de cada página, sin recorrerlas.
 */
export function decodePageLayouts(value: unknown): ReadonlyArray<PageLayout> {
  if (isPageLayouts(value)) return value;
  const shape = Array.isArray(value)
    ? `array(length=${value.length})`
    : isRecord(value)
      ? `object(keys=[${Object.keys(value).join(", ")}])`
      : value === null
        ? "null"
        : typeof value;
  throw new InvalidInputError("El resultado de readLayout no tiene la forma esperada.", {
    engineId: EngineId.Pdf,
    receivedShape: shape,
  });
}
