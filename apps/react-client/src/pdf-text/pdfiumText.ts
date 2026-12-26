/**
 * `pdfiumText.ts` — lee y cambia el texto de un PDF con PDFium (ADR-285).
 *
 * El original no se modifica: cada dibujo y cada guardado abre el archivo de nuevo y
 * aplica todos los cambios. Así deshacer es sacar un cambio de la lista.
 */

import type { WrappedPdfiumModule } from "@embedpdf/pdfium";

import { fontChoice } from "./fontChoice.js";
import { flow, isJustified, paragraphs, splitsWord, type Row, type Word } from "./paragraph.js";
import { changedPieces, lineText, type Piece } from "./textChange.js";
import type { Box, TextEdit, TextEdits, PageImageData, PageText, TextBlock } from "./types.js";

/** Lo que se usa del módulo de WebAssembly: el paquete lo declara con tipos que no trae. */
interface WasmMemory {
  readonly HEAPU8: Uint8Array;
  readonly wasmExports: {
    readonly malloc: (bytes: number) => number;
    readonly free: (at: number) => void;
  };
  readonly ccall: (
    name: string,
    returns: "number",
    argTypes: readonly "number"[],
    args: readonly number[],
  ) => number;
  readonly getValue: (at: number, type: "i32" | "float" | "double") => number;
  readonly setValue: (at: number, value: number, type: "float") => void;
  readonly UTF8ToString: (at: number) => string;
  readonly stringToUTF8: (text: string, at: number, bytes: number) => void;
  readonly stringToUTF16: (text: string, at: number, bytes: number) => void;
}
type Matrix = readonly [number, number, number, number, number, number];
interface Glyph {
  readonly char: string;
  readonly x: number;
  readonly y: number;
  /** Un espacio que no está escrito: es solo un hueco. */
  readonly unwritten?: boolean;
}
const isMemory = (module: unknown): module is WasmMemory =>
  typeof module === "object" && module !== null && "HEAPU8" in module && "wasmExports" in module;
/** Un objeto de texto del PDF. */
interface Part extends Piece {
  readonly object: number;
  readonly font: number;
  /** El tamaño escrito en el PDF, antes de la matriz. */
  readonly size: number;
  readonly matrix: Matrix;
  readonly glyphs: readonly Glyph[];
}
type Parts = readonly [Part, ...Part[]];
type Direction = readonly [number, number];
interface RawRow extends Row {
  readonly parts: Parts;
  /** El mismo texto dibujado de nuevo casi encima: así se hacen una sombra o una negrita falsa. */
  readonly copies: readonly number[];
}
interface RawBlock {
  readonly rows: readonly RawRow[];
  readonly block: TextBlock;
  /** Hacia dónde se lee. */
  readonly along: Direction;
  /** Un título centrado sigue centrado: acá está su medio. */
  readonly center: number | null;
}
/** Una letra del párrafo (medio emoji, si ocupa dos): de qué renglón y de qué parte sale. */
interface Char {
  readonly char: string;
  readonly part: Part;
  readonly row: number;
}
/** Un pedazo de palabra que va todo con la misma letra. */
interface Segment {
  readonly text: string;
  readonly model: Part;
  readonly font: number;
  readonly own: boolean;
  readonly width: number;
}
interface LaidWord extends Word {
  readonly segments: readonly Segment[];
  /** Dónde empieza en el texto nuevo. */
  readonly start: number;
}
interface Spacing {
  readonly space: number | null;
  readonly byWord: boolean;
}
interface FontInfo {
  readonly name: string;
  readonly subset: boolean;
  readonly family: TextBlock["family"];
  readonly bold: boolean;
  readonly italic: boolean;
}
interface Applied {
  readonly substituted: boolean;
  readonly objects: readonly number[];
  /** Cuánto más ocupa hacia abajo. */
  readonly grew: number;
}
interface Changed {
  readonly substituted: readonly string[];
  readonly crowded: readonly string[];
  readonly missing: readonly string[];
  readonly boxes: Readonly<Record<string, Box>>;
}
/** Lo que comparten los cambios de una página. */
interface Pass {
  readonly doc: number;
  readonly open: OpenPage;
  readonly seen: Map<number, Set<string>>;
  readonly fonts: Map<string, number>;
  /** Los signos que no tiene ninguna letra. */
  readonly missing: Set<string>;
}
interface OpenPage {
  readonly page: number;
  readonly text: number;
  readonly width: number;
  readonly height: number;
}

const TEXT_OBJECT = 1;
/** Hasta dónde, en letras, algo igual es una copia y no otro texto. */
const COPY = 0.3;
/** Un código sin signo asignado: ninguna letra lo tiene. */
const UNUSED = 0xe000;
const INVISIBLE = 3;
const TRUETYPE = 2;
const PRECISION = 100;
const SPACE = " ";
const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
const DEFAULT_SPACE = 0.25;
/** Hasta dónde se busca una letra que falta: un archivo largo no se lee entero. */
const OTHER_PAGES = 10;
/** Lo que baja una letra del renglón, y lo que hay de uno a otro si no se puede medir. */
const DESCENT = 0.22;
const LEADING = 1.2;
/** Un borde de tabla apenas afuera del párrafo también va con él, en puntos. */
const TOUCH = 8;
/** Un enlace, entre las anotaciones de un PDF. */
const LINK = 2;
/** Lo mínimo que se deja libre al pie, en puntos. */
const FOOT = 24;
/** Con cuánto cambio fuera de los renglones tocados se da por rota la página. */
const DAMAGE = { widthPx: 500, tone: 48, pixels: 12 };

const hex = (n: number) => n.toString(16).padStart(2, "0");
const size = (m: Matrix) => Math.hypot(m[2], m[3]);
const across = (m: Matrix) => Math.hypot(m[0], m[1]);

const dot = (at: { readonly x: number; readonly y: number }, [x, y]: Direction) =>
  at.x * x + at.y * y;
const directionOf = ({ matrix }: Part): Direction => {
  const wide = across(matrix) || 1;
  return [matrix[0] / wide, matrix[1] / wide];
};
const sameStyle = (one: Part, other: Part) =>
  one === other ||
  (one.font === other.font &&
    one.size === other.size &&
    [0, 1, 2, 3].every((i) => one.matrix[i] === other.matrix[i]));

/** El texto nuevo con la letra que le toca: lo escrito sigue a lo que reemplaza. */
function restyle(chars: readonly Char[], old: string, text: string) {
  const most = Math.min(old.length, text.length);
  let head = 0;
  while (head < most && old[head] === text[head]) head += 1;
  let tail = 0;
  while (tail < most - head && old[old.length - 1 - tail] === text[text.length - 1 - tail])
    tail += 1;
  const model = chars[head < old.length - tail ? head : Math.max(0, head - 1)] ?? chars[0];
  const middle = text.slice(head, text.length - tail);
  const next: readonly Char[] = [
    ...chars.slice(0, head),
    ...(model === undefined ? [] : middle.split("").map((char) => ({ ...model, char }))),
    ...chars.slice(chars.length - tail),
  ];
  return { next, head, tail };
}

export class PdfiumText {
  private readonly file: number;
  private readonly wasm: WasmMemory;

  constructor(
    private readonly pdfium: WrappedPdfiumModule,
    private readonly bytes: Uint8Array,
    private readonly fontFiles: ReadonlyMap<string, Uint8Array>,
    private readonly password = "",
  ) {
    const module: unknown = pdfium.pdfium;
    if (!isMemory(module)) throw new Error("PDFium no está listo.");
    this.wasm = module;
    this.file = this.wasm.wasmExports.malloc(bytes.length);
    this.heap.set(bytes, this.file);
    this.withDocument(() => undefined);
  }

  close(): void {
    this.wasm.wasmExports.free(this.file);
  }

  pageCount(): number {
    return this.withDocument((doc) => this.pdfium.FPDF_GetPageCount(doc));
  }

  readPage(pageIndex: number): PageText {
    return this.withDocument((doc) =>
      this.withPage(doc, pageIndex, (open) => {
        const { blocks, locked } = this.readBlocks(open, pageIndex);
        const { width, height } = open;
        return { width, height, locked, blocks: blocks.map(({ block }) => block) };
      }),
    );
  }

  /** La página con los cambios puestos. */
  drawPage(pageIndex: number, edits: TextEdits, widthPx: number): PageImageData {
    return this.withDocument((doc) => {
      const changed = this.applyToPage(doc, pageIndex, edits);
      return this.withPage(doc, pageIndex, (open) => ({
        ...this.bitmap(open, widthPx),
        ...changed,
      }));
    });
  }

  /**
   * Si escribir la página cambió algo que nadie tocó. PDFium la escribe entera de nuevo, y con
   * algunas transparencias y rellenos no la deja igual. Se mira en la imagen, fuera de los
   * renglones: prender y apagar un renglón alcanza, no depende de qué se escribió.
   */
  damages(pageIndex: number): boolean {
    const [line] = this.readPage(pageIndex).blocks;
    if (line === undefined) return false;
    const before = this.drawPage(pageIndex, {}, DAMAGE.widthPx);
    const after = this.drawPage(pageIndex, { [line.id]: { color: line.color } }, DAMAGE.widthPx);
    let changed = 0;
    for (let i = 0; i < before.rgba.length; i += 1)
      if (Math.abs((before.rgba[i] ?? 0) - (after.rgba[i] ?? 0)) > DAMAGE.tone) changed += 1;
    return changed > DAMAGE.pixels;
  }

  save(edits: TextEdits): Uint8Array<ArrayBuffer> {
    return this.withDocument((doc) => {
      for (const page of new Set(Object.keys(edits).map((id) => Number(id.split(":")[0]))))
        this.applyToPage(doc, page, edits);
      const p = this.pdfium;
      // La contraseña y los permisos del original se conservan, como en las demás herramientas.
      const writer = p.PDFiumExt_OpenFileWriter();
      try {
        p.PDFiumExt_SaveAsCopy(doc, writer);
        const length = p.PDFiumExt_GetFileWriterSize(writer);
        if (length === 0) throw new Error("PDFium no pudo guardar el archivo.");
        return this.withMemory(length, (at) => {
          p.PDFiumExt_GetFileWriterData(writer, at, length);
          return this.heap.slice(at, at + length) as Uint8Array<ArrayBuffer>;
        });
      } finally {
        p.PDFiumExt_CloseFileWriter(writer);
      }
    });
  }

  // ─── Cambiar ───

  private applyToPage(doc: number, pageIndex: number, edits: TextEdits): Changed {
    const own = Object.entries(edits).filter(([id]) => id.startsWith(`${pageIndex}:`));
    if (own.length === 0) return { substituted: [], crowded: [], missing: [], boxes: {} };
    return this.withPage(doc, pageIndex, (open) => {
      const { blocks } = this.readBlocks(open, pageIndex);
      const pass: Pass = { doc, open, seen: new Map(), fonts: new Map(), missing: new Set() };
      for (const block of blocks) this.see(pass.seen, block);
      this.seeOtherPages(pass, pageIndex, own, blocks);
      const substituted: string[] = [];
      const crowded: string[] = [];
      const touched = new Set<string>();
      const objects = new Map(blocks.map(({ block, rows }) => [block.id, this.allOf(rows)]));
      const changes = own
        .flatMap(([id, edit]) => {
          const raw = blocks.find(({ block }) => block.id === id);
          return raw === undefined ? [] : [{ id, edit, raw }];
        })
        .sort((one, other) => other.raw.block.y - one.raw.block.y);
      // De abajo hacia arriba: lo que crece corre a lo de abajo, que ya está escrito.
      for (const { id, edit, raw } of changes) {
        const applied = this.write(pass, raw, edit);
        touched.add(id);
        objects.set(id, applied.objects);
        if (applied.substituted) substituted.push(id);
        if (applied.grew <= 0.5) continue;
        const moved = this.pushDown(pass, raw, applied);
        if (moved === null) crowded.push(id);
        else
          for (const [other, its] of objects)
            if (other !== id && its.some((object) => moved.has(object))) touched.add(other);
      }
      for (const { id, edit, raw } of changes)
        this.place(open.page, objects.get(id) ?? [], edit, raw);
      const boxes: Record<string, Box> = {};
      for (const { block } of blocks)
        if (touched.has(block.id))
          boxes[block.id] = this.boxOf(open, objects.get(block.id) ?? []) ?? block;
      if (!this.pdfium.FPDFPage_GenerateContent(open.page))
        throw new Error("PDFium no pudo escribir la página.");
      return { substituted, crowded, missing: [...pass.missing], boxes };
    });
  }

  /** Si a la letra le falta algo en esta página, quizás está en otra del mismo archivo. */
  private seeOtherPages(
    { doc, seen }: Pass,
    pageIndex: number,
    edits: readonly (readonly [string, TextEdit])[],
    blocks: readonly RawBlock[],
  ): void {
    const missing = (): boolean =>
      edits.some(([id, { text }]) => {
        const parts =
          blocks.find(({ block }) => block.id === id)?.rows.flatMap((row) => row.parts) ?? [];
        return Array.from(text ?? "").some(
          (char) => char.trim() !== "" && !parts.some(({ font }) => this.has(font, char, seen)),
        );
      });
    const count = Math.min(this.pdfium.FPDF_GetPageCount(doc), pageIndex + OTHER_PAGES);
    for (let i = Math.max(0, pageIndex - OTHER_PAGES); i < count && missing(); i += 1) {
      if (i === pageIndex) continue;
      this.withPage(doc, i, (open) => {
        for (const block of this.readBlocks(open, i).blocks) this.see(seen, block);
      });
    }
  }

  private see(seen: Map<number, Set<string>>, { rows }: RawBlock): void {
    for (const { font, glyphs } of rows.flatMap(({ parts }) => parts)) {
      const known = seen.get(font) ?? new Set();
      for (const { char, unwritten } of glyphs) if (unwritten !== true) known.add(char);
      seen.set(font, known);
    }
  }

  private allOf(rows: readonly RawRow[]): readonly number[] {
    return rows.flatMap(({ parts, copies }) => [...parts.map(({ object }) => object), ...copies]);
  }

  /** El texto y el tamaño, que son lo que reacomoda el párrafo. */
  private write(pass: Pass, raw: RawBlock, edit: TextEdit): Applied {
    const { rows, block } = raw;
    const objects = this.allOf(rows);
    const text = edit.text ?? block.text;
    const scale = (edit.fontSize ?? block.fontSize) / block.fontSize;
    if (text.trim() === "") {
      for (const object of objects) this.remove(pass.open.page, object);
      return { substituted: false, objects: [], grew: 0 };
    }
    if (text === block.text && scale === 1) return { substituted: false, objects, grew: 0 };
    // Lo nuevo se dibuja una sola vez: una copia de lo de antes no puede quedar abajo.
    for (const object of rows.flatMap(({ copies }) => copies)) this.remove(pass.open.page, object);
    return this.rewrite(pass, raw, text, scale);
  }

  /**
   * Vuelve a armar los renglones desde el que cambió hasta que las palabras caen igual que
   * antes. Los de arriba no se tocan; los de abajo, a lo sumo se corren.
   */
  private rewrite(pass: Pass, raw: RawBlock, text: string, scale: number): Applied {
    const { rows, block, along, center } = raw;
    const { chars, starts } = this.charsOf(rows);
    const { next, head, tail } = restyle(chars, block.text, text);
    const words = this.wordsOf(pass, next, scale);
    const justified = isJustified(rows);
    const parts = rows.flatMap((row) => row.parts);
    const [model] = parts;
    if (model === undefined) return { substituted: false, objects: [], grew: 0 };
    const measured = this.spacing(parts, along);
    const natural = this.naturalSpace(model);
    const space = (justified ? natural : (measured.space ?? natural)) * scale;
    let first = scale === 1 ? (chars[Math.min(head, chars.length - 1)]?.row ?? 0) : 0;
    // La primera palabra del renglón, más corta, puede entrar en el de arriba.
    while (first > 0) {
      const start = starts[first] ?? 0;
      const wordEnd = /\s/.exec(block.text.slice(start))?.index ?? Infinity;
      if (block.text[start - 1] === SPACE && head > start + wordEnd) break;
      first -= 1;
    }
    const from = words.findIndex(({ start }) => start >= (starts[first] ?? 0));
    const rejoin = new Map<number, number>();
    if (scale === 1)
      starts.forEach((start, row) => {
        if (row <= first || start < block.text.length - tail) return;
        if (block.text[start - 1] !== SPACE) return;
        const word = words.findIndex(
          (one) => one.start === start + text.length - block.text.length,
        );
        if (word >= 0) rejoin.set(word, row);
      });
    const second = rows[1] ?? rows[0];
    const leftOf = (row: number) => (row === 0 ? rows[0] : second)?.left ?? 0;
    const edge = (rows[0]?.left ?? 0) + block.room;
    const slack = block.fontSize * 0.05;
    const { rows: laid, rejoins } = flow(
      words,
      Math.max(0, from),
      (row) => (center === null ? edge - leftOf(first + row) : block.room) + slack,
      space,
      rejoin,
    );
    const end = rejoins ?? rows.length;
    // Un solo renglón que sigue siendo uno: se toca nada más que la parte que cambió.
    const only = rows[first];
    const same =
      laid.length === 1 && end === first + 1 && !justified && scale === 1 && center === null;
    if (same && only !== undefined) {
      const [start, stop] = laid[0] ?? [0, 0];
      const to = words[stop]?.start ?? next.length;
      const line = text.slice(words[start]?.start ?? 0, to).trimEnd();
      const done = this.writeRow(pass, only.parts, line, along);
      const others = rows.filter((row) => row !== only).flatMap((row) => row.parts);
      return { ...done, objects: [...others.map(({ object }) => object), ...done.objects] };
    }
    const leading = block.leading * scale;
    const down: Direction = [along[1], -along[0]];
    const base = rows[first]?.base ?? 0;
    const index = this.indexOf(pass.open.page, rows[first]?.parts[0]?.object ?? 0);
    const made: number[] = [];
    let substituted = false;
    laid.forEach(([start, stop], n) => {
      const line = words.slice(start, stop);
      const spaces = line.slice(1).reduce((sum, word) => sum + word.spaces, 0);
      const used = line.reduce((sum, word) => sum + word.width, 0);
      const left = center === null ? leftOf(first + n) : center - (used + spaces * space) / 2;
      const inner = stop < words.length && words[stop]?.newRow !== true;
      const gap = justified && inner && spaces > 0 ? (edge - left - used) / spaces : space;
      const apart = measured.byWord || justified || Math.abs(gap - natural * scale) > gap * 0.08;
      const y = base + n * leading;
      let x = left;
      let run: { text: string; x: number; readonly segment: Segment } | null = null;
      const flush = (): void => {
        if (run === null) return;
        const { segment } = run;
        if (!segment.own) substituted = true;
        const object = this.makeText(pass, segment, run.text, scale, [
          along[0] * run.x + down[0] * y,
          along[1] * run.x + down[1] * y,
        ]);
        this.insert(pass.open.page, object, index + made.length);
        made.push(object);
        run = null;
      };
      line.forEach((word, w) => {
        const before = w === 0 ? 0 : word.spaces;
        x += before * gap;
        word.segments.forEach((segment, s) => {
          const last: { text: string; readonly segment: Segment } | null = run;
          const joins =
            last !== null &&
            last.segment.model === segment.model &&
            last.segment.font === segment.font &&
            (s > 0 || (!apart && this.has(segment.font, SPACE, pass.seen)));
          if (joins && last !== null)
            last.text += (s === 0 ? SPACE.repeat(before) : "") + segment.text;
          else {
            flush();
            run = { text: segment.text, x, segment };
          }
          x += segment.width;
        });
      });
      flush();
    });
    for (const row of rows.slice(first, end))
      for (const { object } of row.parts) this.remove(pass.open.page, object);
    const step = first + laid.length - end;
    const rest = rows.slice(end).flatMap((row) => row.parts.map(({ object }) => object));
    for (const object of rest)
      this.transform(object, [1, 0, 0, 1, down[0] * step * leading, down[1] * step * leading]);
    const kept = rows.slice(0, first).flatMap((row) => row.parts.map(({ object }) => object));
    const bottom = rows.at(-1)?.base ?? base;
    const newBottom =
      rejoins === null ? base + (laid.length - 1) * leading : bottom + step * leading;
    return {
      substituted,
      objects: [...kept, ...made, ...rest],
      grew: newBottom - bottom + block.fontSize * DESCENT * (scale - 1),
    };
  }

  /** Cambia un renglón que sigue entrando: lo que quedó igual conserva sus letras y su lugar. */
  private writeRow(pass: Pass, parts: readonly Part[], text: string, along: Direction): Applied {
    const page = pass.open.page;
    const objects = parts.map(({ object }) => object);
    const change = changedPieces(parts, text);
    const old = change === null ? [] : parts.slice(change.from, change.to);
    const [model] = old;
    if (change === null || model === undefined) return { substituted: false, objects, grew: 0 };
    const start = model.glyphs[0] ?? { x: model.matrix[4], y: model.matrix[5] };
    const index = this.indexOf(page, model.object);
    const spacing = this.spacing(old, along);
    const made: number[] = [];
    let substituted = false;
    let x = 0;
    for (const run of this.runs(change.text, model, pass.seen, spacing.byWord)) {
      const font = run.own ? model.font : this.replacement(pass, model.font, run.text);
      if (run.text.trim() !== "") {
        if (!run.own) substituted = true;
        const segment: Segment = { text: run.text, model, font, own: run.own, width: 0 };
        const object = this.makeText(pass, segment, run.text, 1, [
          start.x + along[0] * x,
          start.y + along[1] * x,
        ]);
        this.insert(page, object, index + made.length);
        made.push(object);
      }
      x += this.advance(font, model, run.text, spacing);
    }
    const last = old.at(-1);
    const end = last === undefined ? 0 : this.endOf(last, along) - dot(start, along);
    // Lo que sigue en el renglón se corre lo que creció o se achicó el texto.
    for (const part of parts.slice(change.to))
      this.transform(part.object, [1, 0, 0, 1, along[0] * (x - end), along[1] * (x - end)]);
    for (const part of old) this.remove(page, part.object);
    const kept = [...parts.slice(0, change.from), ...parts.slice(change.to)];
    return { substituted, objects: [...kept.map(({ object }) => object), ...made], grew: 0 };
  }

  private makeText(
    { doc }: Pass,
    { model, font }: Segment,
    text: string,
    scale: number,
    [x, y]: readonly [number, number],
  ): number {
    const object = this.pdfium.FPDFPageObj_CreateTextObj(doc, font, model.size);
    this.withText(text, (at) => this.pdfium.FPDFText_SetText(object, at));
    const [a, b, c, d] = model.matrix;
    this.setMatrix(object, [a * scale, b * scale, c * scale, d * scale, x, y]);
    this.copyColor(model.object, object);
    return object;
  }

  private insert(page: number, object: number, index: number): void {
    if (!this.pdfium.FPDFPage_InsertObjectAtIndex(page, object, index))
      this.pdfium.FPDFPage_InsertObject(page, object);
  }

  /** El color y el lugar, sobre lo que haya quedado. */
  private place(
    page: number,
    objects: readonly number[],
    { dx, dy, color }: TextEdit,
    { rows, block }: RawBlock,
  ): void {
    const move = this.toPage(page, dx ?? 0, dy ?? 0);
    if (move.x !== 0 || move.y !== 0)
      for (const object of objects) this.transform(object, [1, 0, 0, 1, move.x, move.y]);
    if (color === undefined) return;
    const rgb = Number.parseInt(color.slice(1), 16);
    // Una sombra de otro color sigue siendo sombra.
    const shadows = new Set(
      rows.flatMap(({ copies }) => copies).filter((copy) => this.colorOf(copy) !== block.color),
    );
    for (const object of objects.filter((one) => !shadows.has(one)))
      this.pdfium.FPDFPageObj_SetFillColor(object, rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255);
  }

  /**
   * Corre lo que está debajo de un párrafo que creció, hasta donde un hueco lo absorbe: el pie
   * de página queda en su lugar. `null` si no hay dónde.
   */
  private pushDown(
    { open }: Pass,
    { block, rows, along }: RawBlock,
    { grew, objects }: Applied,
  ): ReadonlySet<number> | null {
    if (along[0] < 0.999) return null;
    const p = this.pdfium;
    const own = new Set(objects);
    const under = -(rows.at(-1)?.base ?? 0) - block.fontSize * DESCENT;
    const start = Math.min(...rows.map(({ left }) => left));
    let range = [start - TOUCH, (rows[0]?.left ?? start) + block.room + TOUCH] as const;
    const below = this.objectsOf(open.page)
      .filter((object) => !own.has(object))
      .flatMap((object) => {
        const [l, b, r, t] = this.boundsOf(object);
        if (l === undefined || b === undefined || r === undefined || t === undefined) return [];
        return t <= under + block.fontSize * 0.3 ? [{ object, l, b, r, t }] : [];
      })
      .sort((one, other) => other.t - one.t);
    const moving = new Set<number>();
    let bottom = under;
    for (const { object, l, b, r, t } of below) {
      if (r < range[0] || l > range[1]) continue;
      if (bottom - t > grew + block.leading) break;
      moving.add(object);
      bottom = Math.min(bottom, b);
      range = [Math.min(range[0], l), Math.max(range[1], r)];
    }
    if (bottom - grew < FOOT) return null;
    // Los enlaces van con su texto. Un casillero o una nota no se pueden dejar atrás.
    const links: { readonly at: number; readonly rect: readonly number[] }[] = [];
    const notes = p.FPDFPage_GetAnnotCount(open.page);
    for (let i = 0; i < notes; i += 1) {
      const note = p.FPDFPage_GetAnnot(open.page, i);
      const rect = this.withFloats(4, (at) =>
        p.FPDFAnnot_GetRect(note, at) ? this.floats(at, 4) : [],
      );
      const link = p.FPDFAnnot_GetSubtype(note) === LINK;
      p.FPDFPage_CloseAnnot(note);
      // Van como izquierda, arriba, derecha y abajo.
      const [l = 0, t = 0, r = 0, b = 0] = rect;
      if (r < range[0] || l > range[1] || b > under || t < bottom) continue;
      if (!link) return null;
      links.push({ at: i, rect: [l, t - grew, r, b - grew] });
    }
    for (const { at: i, rect } of links) {
      const note = p.FPDFPage_GetAnnot(open.page, i);
      this.withFloats(4, (at) => {
        rect.forEach((value, n) => this.wasm.setValue(at + n * 4, value, "float"));
        p.FPDFAnnot_SetRect(note, at);
      });
      p.FPDFPage_CloseAnnot(note);
    }
    for (const object of moving) this.transform(object, [1, 0, 0, 1, 0, -grew]);
    return moving;
  }

  private objectsOf(page: number): readonly number[] {
    const count = this.pdfium.FPDFPage_CountObjects(page);
    return Array.from({ length: count }, (_, i) => this.pdfium.FPDFPage_GetObject(page, i));
  }

  /** El texto del párrafo, letra por letra, y dónde empieza cada renglón. */
  private charsOf(rows: readonly RawRow[]): {
    readonly chars: readonly Char[];
    readonly starts: readonly number[];
  } {
    const chars: Char[] = [];
    const starts: number[] = [];
    rows.forEach(({ parts, text }, row) => {
      const before = rows[row - 1];
      const joined = chars.at(-1);
      if (before !== undefined && joined !== undefined) {
        if (splitsWord(before.text, text)) chars.pop();
        else chars.push({ ...joined, char: SPACE });
      }
      starts.push(chars.length);
      const own: Char[] = [];
      parts.forEach((part, i) => {
        for (const char of ((i === 0 ? "" : part.gap) + part.text).split(""))
          own.push({ char, part, row });
      });
      while (own.at(-1)?.char.trim() === "") own.pop();
      chars.push(...own.slice(own.findIndex(({ char }) => char.trim() !== "")));
    });
    return { chars, starts };
  }

  private wordsOf(pass: Pass, chars: readonly Char[], scale: number): readonly LaidWord[] {
    const words: LaidWord[] = [];
    let spaces = 0;
    let enters = 0;
    let i = 0;
    while (i < chars.length) {
      const { char } = chars[i] ?? { char: SPACE };
      if (char.trim() === "") {
        if (char === "\n") enters += 1;
        else spaces += 1;
        i += 1;
        continue;
      }
      const start = i;
      while (i < chars.length && chars[i]?.char.trim() !== "") i += 1;
      const segments = this.segmentsOf(pass, chars.slice(start, i), scale);
      const width = segments.reduce((sum, segment) => sum + segment.width, 0);
      words.push({
        segments,
        width,
        start,
        spaces: Math.max(1, spaces),
        newRow: enters > 0,
        blank: Math.max(0, enters - 1),
      });
      spaces = 0;
      enters = 0;
    }
    return words;
  }

  private segmentsOf(pass: Pass, chars: readonly Char[], scale: number): readonly Segment[] {
    const pieces: { text: string; readonly model: Part }[] = [];
    for (const { char, part } of chars) {
      const last = pieces.at(-1);
      if (last !== undefined && sameStyle(last.model, part)) last.text += char;
      else pieces.push({ text: char, model: part });
    }
    return pieces.map(({ text, model }) => {
      const own = Array.from(text).every((char) => this.has(model.font, char, pass.seen));
      const font = own ? model.font : this.replacement(pass, model.font, text);
      const size = model.size * across(model.matrix) * scale;
      const width = Array.from(text).reduce((sum, char) => sum + this.width(font, char, size), 0);
      return { text, model, font, own, width };
    });
  }

  /** El texto partido donde cambia la letra; por palabra, si el renglón está justificado. */
  private runs(
    text: string,
    model: Part,
    seen: ReadonlyMap<number, ReadonlySet<string>>,
    byWord: boolean,
  ): readonly { readonly text: string; readonly own: boolean }[] {
    const runs: { text: string; own: boolean }[] = [];
    const apart = byWord || !this.has(model.font, SPACE, seen);
    for (const word of text.match(/\s+|\S+/g) ?? []) {
      const space = word.trim() === "";
      const last = runs.at(-1);
      const own = space
        ? (last?.own ?? true) && this.has(model.font, SPACE, seen)
        : Array.from(word).every((char) => this.has(model.font, char, seen));
      if (!apart && last?.own === own) last.text += word;
      else runs.push({ text: word, own });
    }
    return runs;
  }

  /** Si la letra del PDF tiene ese carácter. Muchas traen solo los que el documento usa. */
  private has(font: number, char: string, seen: ReadonlyMap<number, ReadonlySet<string>>): boolean {
    // Lo que PDFium lee pero no sabe volver a escribir también mide cero.
    if (char !== SPACE && this.width(font, char, 100) === 0) return false;
    if (seen.get(font)?.has(char) === true) return true;
    if (this.fontInfo(font).subset) return false;
    // Sin su prefijo, una letra incluida igual puede venir recortada.
    return char === SPACE ? this.width(font, char, 100) > 0 : !this.lacks(font, char);
  }

  /** Lo que falta mide cero, no tiene dibujo, o se dibuja como el recuadro de «no está». */
  private lacks(font: number, char: string): boolean {
    if (this.width(font, char, 100) === 0) return true;
    const path = (code: number) => this.pdfium.FPDFFont_GetGlyphPath(font, code, 10);
    const drawn = path(char.codePointAt(0) ?? 0);
    return (
      drawn === 0 ||
      drawn === path(UNUSED) ||
      this.pdfium.FPDFGlyphPath_CountGlyphSegments(drawn) === 0
    );
  }

  /** La letra de reemplazo más parecida que tenga todo lo que hay que escribir. */
  private replacement({ doc, fonts, missing }: Pass, original: number, text: string): number {
    const { standard, file } = fontChoice(this.fontInfo(original));
    const load = (key: string, open: () => number): number => {
      const font = fonts.get(key) ?? open();
      if (font === 0) throw new Error("PDFium no pudo cargar la letra de reemplazo.");
      fonts.set(key, font);
      return font;
    };
    const common = (name: string) =>
      load(name, () =>
        this.withUtf8(name, (at) =>
          this.wasm.ccall("FPDFText_LoadStandardFont", "number", ["number", "number"], [doc, at]),
        ),
      );
    const without = (font: number) =>
      Array.from(text).filter((char) => char.trim() !== "" && this.lacks(font, char));
    const complete = (font: number) => without(font).length === 0;
    const last = (font: number): number => {
      for (const char of without(font)) missing.add(char);
      return font;
    };
    if (standard !== null && complete(common(standard))) return common(standard);
    const bytes = this.fontFiles.get(file) ?? this.fontFiles.get("LiberationSans-Regular.ttf");
    if (bytes === undefined) return last(common(standard ?? "Helvetica"));
    return last(
      load(file, () =>
        this.withMemory(bytes.length, (at) => {
          this.heap.set(bytes, at);
          return this.pdfium.FPDFText_LoadFont(doc, at, bytes.length, TRUETYPE, true);
        }),
      ),
    );
  }

  // ─── Medir ───

  private width(font: number, char: string, fontSize: number): number {
    return this.withFloats(1, (at) =>
      this.pdfium.FPDFFont_GetGlyphWidth(font, char.codePointAt(0) ?? 0, fontSize, at)
        ? (this.floats(at, 1)[0] ?? 0)
        : 0,
    );
  }

  /** Cuánto ocupa un espacio en este renglón, y si hay que ubicar palabra por palabra. */
  private spacing(parts: readonly Part[], direction: Direction): Spacing {
    const seen: number[] = [];
    let natural = 0;
    let unwritten = false;
    for (const part of parts) {
      const wide = across(part.matrix);
      part.glyphs.forEach((glyph, i) => {
        const [before, next] = [part.glyphs[i - 1], part.glyphs[i + 1]];
        if (glyph.char !== SPACE || before === undefined || next === undefined) return;
        const step = (next.x - before.x) * direction[0] + (next.y - before.y) * direction[1];
        seen.push(step - this.width(part.font, before.char, part.size) * wide);
        natural = this.width(part.font, SPACE, part.size) * wide;
        unwritten ||= glyph.unwritten === true;
      });
    }
    if (seen.length === 0) return { space: null, byWord: false };
    const space = seen.reduce((sum, one) => sum + one, 0) / seen.length;
    return { space, byWord: unwritten || Math.abs(space - natural) > space * 0.08 };
  }

  private advance(font: number, model: Part, text: string, { space }: Spacing): number {
    let total = 0;
    for (const char of text) {
      const own = this.width(font, char, model.size) * across(model.matrix);
      const em = model.size * across(model.matrix);
      total += char === SPACE ? (space ?? (own || em * DEFAULT_SPACE)) : own;
    }
    return total;
  }

  private naturalSpace(part: Part): number {
    const wide = across(part.matrix);
    return this.width(part.font, SPACE, part.size) * wide || part.size * wide * DEFAULT_SPACE;
  }

  private endOf(part: Part, along: Direction): number {
    const last = part.glyphs.at(-1);
    if (last === undefined) return 0;
    return dot(last, along) + this.width(part.font, last.char, part.size) * across(part.matrix);
  }

  private fontInfo(font: number): FontInfo {
    const p = this.pdfium;
    const length = p.FPDFFont_GetBaseFontName(font, 0, 0);
    const name = this.withMemory(Math.max(1, length), (at) => {
      p.FPDFFont_GetBaseFontName(font, at, length);
      return this.wasm.UTF8ToString(at);
    });
    const flags = p.FPDFFont_GetFlags(font);
    const mono = (flags & 1) !== 0 || /courier|mono|consol/i.test(name);
    const serif =
      ((flags & 2) !== 0 ||
        /times|serif|georgia|garamond|rom|cambria|book|minion|palat|^(?:[A-Z]{6}\+)?cm[rb]/i.test(
          name,
        )) &&
      !/sans|arial|helvet|calibri|verdana/i.test(name);
    return {
      name,
      subset: /^[A-Z]{6}\+/.test(name),
      family: mono ? "mono" : serif ? "serif" : "sans",
      bold: /bold|black|heavy|semibold|demi/i.test(name) || p.FPDFFont_GetWeight(font) >= 600,
      italic: /ital|obli/i.test(name) || (flags & 64) !== 0,
    };
  }

  // ─── Leer ───

  private readBlocks(open: OpenPage, pageIndex: number) {
    const p = this.pdfium;
    const top = new Set(this.objectsOf(open.page));
    const groups: [Part, ...Part[]][] = [];
    const heard = this.heard(open);
    const copies = this.copiesIn(heard, top);
    let locked = 0;
    let part: (Part & { glyphs: Glyph[]; text: string }) | null = null;
    let gap = "";
    let broken = true;
    let pending = false;
    const chars = p.FPDFText_CountChars(open.text);
    for (let i = 0; i < chars; i += 1) {
      const code = p.FPDFText_GetUnicode(open.text, i);
      // Así marca PDFium el guion que corta una palabra al final del renglón.
      const char = code === 0xfffe || code === 2 ? "-" : String.fromCodePoint(code);
      if (p.FPDFText_IsGenerated(open.text, i) === 1) {
        if (code === 13 || code === 10) broken = true;
        else {
          gap = SPACE;
          // Muchos PDF no escriben los espacios: solo dejan un hueco dentro del mismo objeto.
          pending = true;
        }
        continue;
      }
      const object = p.FPDFText_GetTextObject(open.text, i);
      if (object === 0 || code === 0 || code === 13 || code === 10) continue;
      if (copies.has(object)) {
        // Es como si no estuviera: lo que sigue continúa el mismo renglón.
        [broken, pending, gap] = [false, false, ""];
        continue;
      }
      const glyph = this.glyphAt(open, i, char);
      if (part?.object === object) {
        if (pending) {
          part.glyphs.push({ char: SPACE, x: glyph.x, y: glyph.y, unwritten: true });
          part.text += SPACE;
        }
        pending = false;
        part.glyphs.push(glyph);
        part.text += char;
        gap = "";
        continue;
      }
      pending = false;
      if (
        !top.has(object) ||
        p.FPDFPageObj_GetType(object) !== TEXT_OBJECT ||
        p.FPDFTextObj_GetTextRenderMode(object) === INVISIBLE
      ) {
        locked += 1;
        part = null;
        broken = true;
        continue;
      }
      const matrix = this.matrixOf(object);
      const next: Part & { glyphs: Glyph[]; text: string } = {
        object,
        font: p.FPDFTextObj_GetFont(object),
        size: this.sizeOf(object),
        matrix,
        glyphs: [glyph],
        text: char,
        gap,
      };
      const group = groups.at(-1);
      if (!broken && part !== null && group !== undefined && this.follows(part, next))
        group.push(next);
      else groups.push([next]);
      part = next;
      gap = "";
      broken = false;
    }
    const all = groups
      .filter((parts) => {
        const text = lineText(parts);
        // Lo que se lee de derecha a izquierda no se sabe reescribir.
        if (RIGHT_TO_LEFT.test(text)) locked += text.length;
        return text.trim() !== "" && !RIGHT_TO_LEFT.test(text);
      })
      .map((parts) => this.rowOf(parts));
    const rows = this.withCopies(all, copies, heard, top);
    const left = Math.min(...rows.map((row) => row.left));
    const farthest = Math.max(...rows.map((row) => row.right));
    // Aunque todos los renglones sean cortos, se puede escribir hasta un margen como el izquierdo.
    const upright = p.FPDFPage_GetRotation(open.page) === 0;
    const right = upright ? Math.max(farthest, open.width - Math.max(left, FOOT)) : farthest;
    const blocks = paragraphs(rows).map((at, order): RawBlock => {
      const own = at.flatMap((i) => rows[i] ?? []);
      const [part] = own[0]?.parts ?? [];
      const along: Direction = part === undefined ? [1, 0] : directionOf(part);
      const [only] = own;
      const wall = this.wallOf(open.page, only, along);
      const center = only === undefined || own.length > 1 ? null : (only.left + only.right) / 2;
      const inMiddle =
        center !== null &&
        only !== undefined &&
        wall > right &&
        only.left > left + only.fontSize * 2 &&
        Math.abs(center - (left + right) / 2) < only.fontSize;
      const edge =
        own.length > 1 ? Math.max(...own.map((row) => row.right)) : Math.min(right, wall);
      const room = inMiddle ? right - left : edge - (only?.left ?? 0);
      const block = this.blockOf(open, `${pageIndex}:${order}`, own, room);
      return { rows: own, along, block, center: inMiddle ? center : null };
    });
    // En una hoja girada, lo que se ve de costado no se sabe reacomodar.
    const sideways = (raw: RawBlock) => !upright && raw.block.angle !== 0;
    for (const { block } of blocks.filter(sideways)) locked += block.text.length;
    return { blocks: blocks.filter((raw) => !sideways(raw)), locked };
  }

  private glyphAt(open: OpenPage, i: number, char: string): Glyph {
    const [x = 0, y = 0] = this.withDoubles(2, (at) =>
      this.pdfium.FPDFText_GetCharOrigin(open.text, i, at, at + 8) ? this.doubles(at, 2) : [],
    );
    return { char, x, y };
  }

  /** Lo que se lee de cada objeto, también de los que no se pueden tocar. */
  private heard(open: OpenPage): ReadonlyMap<number, readonly Glyph[]> {
    const p = this.pdfium;
    const heard = new Map<number, Glyph[]>();
    const chars = p.FPDFText_CountChars(open.text);
    for (let i = 0; i < chars; i += 1) {
      const object = p.FPDFText_GetTextObject(open.text, i);
      if (object === 0 || p.FPDFText_IsGenerated(open.text, i) === 1) continue;
      const own = heard.get(object) ?? [];
      own.push(this.glyphAt(open, i, String.fromCodePoint(p.FPDFText_GetUnicode(open.text, i))));
      heard.set(object, own);
    }
    return heard;
  }

  /**
   * Los objetos que repiten, casi encima, lo que ya escribió otro. Cada uno con el que repite.
   * Primero los que se ven: una copia invisible no puede ser la que se ofrece para corregir.
   */
  private copiesIn(
    heard: ReadonlyMap<number, readonly Glyph[]>,
    top: ReadonlySet<number>,
  ): ReadonlyMap<number, number> {
    const p = this.pdfium;
    const objects = [...heard.keys()].filter(
      (object) => top.has(object) && p.FPDFPageObj_GetType(object) === TEXT_OBJECT,
    );
    const hidden = (object: number) => p.FPDFTextObj_GetTextRenderMode(object) === INVISIBLE;
    const copies = new Map<number, number>();
    const written = new Map<string, (Glyph & { readonly object: number })[]>();
    for (const object of [...objects.filter((one) => !hidden(one)), ...objects.filter(hidden)]) {
      const glyphs = (heard.get(object) ?? []).filter(({ char }) => char.trim() !== "");
      const matrix = this.matrixOf(object);
      const fontSize = this.sizeOf(object);
      const wide = across(matrix) || 1;
      const font = p.FPDFTextObj_GetFont(object);
      const width = glyphs.reduce((sum, { char }) => sum + this.width(font, char, fontSize), 0);
      const near = fontSize * size(matrix) * COPY;
      // Una «l» al lado de otra está más cerca que eso: a lo largo no puede pasar de la mitad.
      const beside = Math.min(near, (width * wide) / 2);
      const over = (one: Glyph, { x, y }: Glyph) => {
        const [dx, dy] = [one.x - x, one.y - y];
        const along = Math.abs(dx * matrix[0] + dy * matrix[1]) / wide;
        return along < beside && Math.hypot(dx, dy) < near;
      };
      const hosts = glyphs.map((glyph) =>
        written.get(glyph.char)?.find((other) => over(other, glyph)),
      );
      const [first] = hosts;
      if (first !== undefined && hosts.every((host) => host !== undefined)) {
        copies.set(object, first.object);
        continue;
      }
      for (const glyph of glyphs)
        written.set(glyph.char, [...(written.get(glyph.char) ?? []), { ...glyph, object }]);
    }
    return copies;
  }

  private sizeOf(object: number): number {
    return this.withFloats(1, (at) =>
      this.pdfium.FPDFTextObj_GetFontSize(object, at) ? (this.floats(at, 1)[0] ?? 0) : 0,
    );
  }

  /** Cada renglón con sus copias, también las que PDFium calla por estar cerca en el archivo. */
  private withCopies(
    rows: readonly RawRow[],
    copies: ReadonlyMap<number, number>,
    heard: ReadonlyMap<number, readonly Glyph[]>,
    top: ReadonlySet<number>,
  ): readonly RawRow[] {
    const unheard = [...top].flatMap((object) => {
      if (heard.has(object) || this.pdfium.FPDFPageObj_GetType(object) !== TEXT_OBJECT) return [];
      const [l = 0, b = 0, r = 0, t = 0] = this.boundsOf(object);
      return r > l && t > b ? [{ object, l, b, r, t }] : [];
    });
    return rows.map((row) => {
      const own = new Set(row.parts.map(({ object }) => object));
      const found = [...copies].flatMap(([copy, of]) => (own.has(of) ? [copy] : []));
      if (unheard.length === 0) return { ...row, copies: found };
      const bounds = [...own].map((object) => this.boundsOf(object));
      const side = (i: number) => bounds.flatMap((one) => one[i] ?? []);
      const pad = row.fontSize * COPY;
      const [left, low] = [Math.min(...side(0)) - pad, Math.min(...side(1)) - pad];
      const [right, high] = [Math.max(...side(2)) + pad, Math.max(...side(3)) + pad];
      const silent = unheard.filter(
        ({ l, b, r, t }) => l >= left && r <= right && b >= low && t <= high,
      );
      return { ...row, copies: [...found, ...silent.map(({ object }) => object)] };
    });
  }

  private rowOf(parts: Parts): RawRow {
    const [first] = parts;
    const last = parts.at(-1) ?? first;
    const along = directionOf(first);
    const start = first.glyphs[0] ?? { x: first.matrix[4], y: first.matrix[5] };
    const text = lineText(parts).trim();
    let firstWord = 0;
    for (const char of /^\S+/.exec(text)?.[0] ?? "")
      firstWord += this.width(first.font, char, first.size) * across(first.matrix);
    return {
      parts,
      copies: [],
      text,
      firstWord,
      left: dot(start, along),
      right: this.endOf(last, along),
      base: dot(start, [along[1], -along[0]]),
      fontSize: first.size * size(first.matrix),
      bold: parts.every(({ font }) => this.fontInfo(font).bold),
      angle: Math.round((Math.atan2(along[1], along[0]) * 180) / Math.PI),
    };
  }

  /** Lo primero que un renglón suelto se choca si crece: otro texto, o el borde de una tabla. */
  private wallOf(page: number, row: RawRow | undefined, along: Direction): number {
    if (row === undefined || along[0] < 0.999) return Infinity;
    const own = new Set(this.allOf([row]));
    const [low, high] = [-row.base, -row.base + row.fontSize * 0.6];
    const pad = row.fontSize * 0.2;
    let wall = Infinity;
    for (const object of this.objectsOf(page)) {
      if (own.has(object)) continue;
      const [l, b, r, t] = this.boundsOf(object);
      if (l === undefined || b === undefined || r === undefined || t === undefined) continue;
      if (b > high || t < low) continue;
      if (l >= row.right - pad) wall = Math.min(wall, l - pad);
      else if (l <= row.left && r >= row.right) wall = Math.min(wall, r - pad);
    }
    return Math.max(wall, row.right);
  }

  /** Si va en el mismo renglón: misma dirección, misma altura y sin un hueco de columna. */
  private follows(before: Part, next: Part): boolean {
    const m = before.matrix;
    const wide = across(m) || 1;
    const em = before.size * size(m) || 1;
    const turn =
      (m[0] * next.matrix[1] - m[1] * next.matrix[0]) / wide / (across(next.matrix) || 1);
    if (Math.abs(turn) > 0.02) return false;
    const last = before.glyphs.at(-1);
    const [first] = next.glyphs;
    if (last === undefined || first === undefined) return false;
    const [dx, dy] = [first.x - last.x, first.y - last.y];
    const forward = (dx * m[0] + dy * m[1]) / wide;
    const up = (dy * m[0] - dx * m[1]) / wide;
    const gap = forward - this.width(before.font, last.char, before.size) * wide;
    return Math.abs(up) < em * 0.15 && gap > -em * 0.6 && gap < em * 1.2;
  }

  private blockOf(open: OpenPage, id: string, rows: readonly RawRow[], room: number): TextBlock {
    const parts = rows.flatMap((row) => row.parts);
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    const include = (x: number, y: number) => {
      const seen = this.toSeen(open, x, y);
      left = Math.min(left, seen.x);
      right = Math.max(right, seen.x);
      top = Math.min(top, seen.y);
      bottom = Math.max(bottom, seen.y);
    };
    for (const { object, glyphs, matrix, size: written } of parts) {
      const [l, b, r, t] = this.boundsOf(object);
      if (l !== undefined && b !== undefined && r !== undefined && t !== undefined && r > l) {
        include(l, b);
        include(r, t);
      }
      // El alto es el de la letra, no el de lo escrito: «casa» y «Página» miden igual.
      for (const glyph of [glyphs[0], glyphs.at(-1)]) {
        if (glyph === undefined) continue;
        include(glyph.x + matrix[2] * written * 0.78, glyph.y + matrix[3] * written * 0.78);
        include(glyph.x - matrix[2] * written * 0.22, glyph.y - matrix[3] * written * 0.22);
      }
    }
    const [first] = parts;
    if (first === undefined) throw new Error("Un párrafo sin renglones.");
    const info = this.fontInfo(first.font);
    const from = this.toSeen(open, 0, 0);
    const to = this.toSeen(open, first.matrix[0] * 1000, first.matrix[1] * 1000);
    return {
      id,
      text: this.charsOf(rows)
        .chars.map(({ char }) => char)
        .join(""),
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      fontSize: Math.round(first.size * size(first.matrix) * 10) / 10,
      leading:
        rows.length > 1
          ? ((rows.at(-1)?.base ?? 0) - (rows[0]?.base ?? 0)) / (rows.length - 1)
          : first.size * size(first.matrix) * LEADING,
      room: Math.max(room, (rows[0]?.right ?? 0) - (rows[0]?.left ?? 0)),
      color: this.colorOf(first.object),
      family: info.family,
      bold: info.bold,
      italic: info.italic,
      angle: Math.round((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI),
    };
  }

  private boundsOf(object: number): readonly number[] {
    return this.withFloats(4, (at) =>
      this.pdfium.FPDFPageObj_GetBounds(object, at, at + 4, at + 8, at + 12)
        ? this.floats(at, 4)
        : [],
    );
  }

  private boxOf(open: OpenPage, objects: readonly number[]): Box | null {
    const corners = objects.flatMap((object) => {
      const [l, b, r, t] = this.boundsOf(object);
      if (l === undefined || b === undefined || r === undefined || t === undefined) return [];
      return [this.toSeen(open, l, b), this.toSeen(open, r, t)];
    });
    if (corners.length === 0) return null;
    const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }

  /** De las coordenadas del PDF a las de la página como se ve: girada y recortada. */
  private toSeen(open: OpenPage, x: number, y: number): { x: number; y: number } {
    return this.withMemory(8, (at) => {
      const [w, h] = [Math.round(open.width * PRECISION), Math.round(open.height * PRECISION)];
      this.pdfium.FPDF_PageToDevice(open.page, 0, 0, w, h, 0, x, y, at, at + 4);
      const { getValue } = this.wasm;
      return { x: getValue(at, "i32") / PRECISION, y: getValue(at + 4, "i32") / PRECISION };
    });
  }

  /** Un corrimiento visto en pantalla, en las coordenadas del PDF. */
  private toPage(page: number, dx: number, dy: number): { x: number; y: number } {
    switch (this.pdfium.FPDFPage_GetRotation(page)) {
      case 1:
        return { x: dy, y: dx };
      case 2:
        return { x: -dx, y: dy };
      case 3:
        return { x: -dy, y: -dx };
      default:
        return { x: dx, y: -dy };
    }
  }

  private bitmap(open: OpenPage, widthPx: number) {
    const p = this.pdfium;
    const width = Math.max(1, Math.round(widthPx));
    const height = Math.max(1, Math.round((widthPx * open.height) / open.width));
    const bitmap = p.FPDFBitmap_Create(width, height, 0);
    try {
      p.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
      // 1: anotaciones; 16: en el orden rojo, verde, azul del canvas.
      p.FPDF_RenderPageBitmap(bitmap, open.page, 0, 0, width, height, 0, 1 | 16);
      const at = p.FPDFBitmap_GetBuffer(bitmap);
      const rgba = new Uint8ClampedArray(
        this.heap.slice(at, at + width * height * 4).buffer as ArrayBuffer,
      );
      for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
      return { width, height, rgba };
    } finally {
      p.FPDFBitmap_Destroy(bitmap);
    }
  }

  // ─── Lo de abajo: memoria y objetos ───

  /** Se pide cada vez: cuando la memoria crece, la anterior deja de servir. */
  private get heap(): Uint8Array {
    return this.wasm.HEAPU8;
  }

  private withDocument<T>(use: (doc: number) => T): T {
    const p = this.pdfium;
    const doc = this.withUtf8(this.password, (at) =>
      this.wasm.ccall(
        "FPDF_LoadMemDocument",
        "number",
        ["number", "number", "number"],
        [this.file, this.bytes.length, at],
      ),
    ) as number;
    if (doc === 0) throw new Error("PDFium no pudo abrir el archivo.");
    try {
      return use(doc);
    } finally {
      p.FPDF_CloseDocument(doc);
    }
  }

  private withPage<T>(doc: number, index: number, use: (open: OpenPage) => T): T {
    const p = this.pdfium;
    const page = p.FPDF_LoadPage(doc, index);
    if (page === 0) throw new Error("PDFium no pudo abrir la página.");
    const text = p.FPDFText_LoadPage(page);
    try {
      return use({
        page,
        text,
        width: p.FPDF_GetPageWidthF(page),
        height: p.FPDF_GetPageHeightF(page),
      });
    } finally {
      p.FPDFText_ClosePage(text);
      p.FPDF_ClosePage(page);
    }
  }

  private indexOf(page: number, object: number): number {
    const count = this.pdfium.FPDFPage_CountObjects(page);
    for (let i = 0; i < count; i += 1)
      if (this.pdfium.FPDFPage_GetObject(page, i) === object) return i;
    return count;
  }

  private remove(page: number, object: number): void {
    // No se destruye: la página de texto abierta todavía lo mira.
    this.pdfium.FPDFPage_RemoveObject(page, object);
  }

  private matrixOf(object: number): Matrix {
    return this.withFloats(6, (at) => {
      const known = this.pdfium.FPDFPageObj_GetMatrix(object, at);
      const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = known ? this.floats(at, 6) : [];
      return [a, b, c, d, x, y];
    });
  }

  private setMatrix(object: number, matrix: Matrix): void {
    this.withFloats(6, (at) => {
      matrix.forEach((value, i) => this.wasm.setValue(at + i * 4, value, "float"));
      this.pdfium.FPDFPageObj_SetMatrix(object, at);
    });
  }

  private transform(object: number, matrix: Matrix): void {
    this.withFloats(6, (at) => {
      matrix.forEach((value, i) => this.wasm.setValue(at + i * 4, value, "float"));
      this.pdfium.FPDFPageObj_TransformF(object, at);
    });
  }

  private rgba(object: number): readonly number[] {
    return this.withMemory(16, (at) => {
      if (!this.pdfium.FPDFPageObj_GetFillColor(object, at, at + 4, at + 8, at + 12))
        return [0, 0, 0, 255];
      return [0, 4, 8, 12].map((i) => this.wasm.getValue(at + i, "i32"));
    });
  }

  private colorOf(object: number): string {
    const [r = 0, g = 0, b = 0] = this.rgba(object);
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  }

  private copyColor(from: number, to: number): void {
    const [r = 0, g = 0, b = 0, a = 255] = this.rgba(from);
    this.pdfium.FPDFPageObj_SetFillColor(to, r, g, b, a);
  }

  private withMemory<T>(bytes: number, use: (at: number) => T): T {
    const { malloc, free } = this.wasm.wasmExports;
    const at = malloc(bytes);
    try {
      return use(at);
    } finally {
      free(at);
    }
  }
  private withFloats<T>(count: number, use: (at: number) => T): T {
    return this.withMemory(count * 4, use);
  }
  private withDoubles<T>(count: number, use: (at: number) => T): T {
    return this.withMemory(count * 8, use);
  }
  private floats(at: number, count: number): number[] {
    return Array.from({ length: count }, (_, i) => this.wasm.getValue(at + i * 4, "float"));
  }
  private doubles(at: number, count: number): number[] {
    return Array.from({ length: count }, (_, i) => this.wasm.getValue(at + i * 8, "double"));
  }
  private withText<T>(text: string, use: (at: number) => T): T {
    const bytes = (text.length + 1) * 2;
    return this.withMemory(bytes, (at) => {
      this.wasm.stringToUTF16(text, at, bytes);
      return use(at);
    });
  }
  private withUtf8<T>(text: string, use: (at: number) => T): T {
    const bytes = text.length * 4 + 1;
    return this.withMemory(bytes, (at) => {
      this.wasm.stringToUTF8(text, at, bytes);
      return use(at);
    });
  }
}
