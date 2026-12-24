/**
 * Leer y cortar el contenido de una página (`Convert_Engine.md` §6.12).
 *
 * `parseContentStream` de `@cantoo/pdf-lib` no sirve para escribir: se saltea las
 * imágenes incrustadas. Acá se lee la posición en bytes de cada operador, y sacar
 * algo es copiar los bytes originales sin ese tramo: lo que no se toca queda
 * idéntico.
 */

import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFFlateStream,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";

export type Operand =
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "name"; readonly value: string }
  | { readonly type: "string"; readonly bytes: Uint8Array }
  | { readonly type: "array"; readonly items: ReadonlyArray<Operand> }
  | { readonly type: "dict"; readonly entries: ReadonlyMap<string, Operand> }
  | { readonly type: "keyword"; readonly value: string };

export interface ContentOp {
  /** El operador; una imagen incrustada entera es `"BI"`. */
  readonly name: string;
  readonly operands: ReadonlyArray<Operand>;
  /** Desde el primer operando. */
  readonly start: number;
  readonly end: number;
}

export interface ContentEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

/** El contenido no se puede leer: quien corta falla cerrado. */
export class UnreadableContent extends Error {
  constructor() {
    super("El contenido de una página no se puede leer.");
    this.name = "UnreadableContent";
  }
}

const MAX_NESTING = 32;
const MAX_FORM_DEPTH = 12;
const WHITE: ReadonlySet<number> = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS: ReadonlySet<number> = new Set(Array.from("()<>[]{}/%", (c) => c.charCodeAt(0)));

const isRegular = (byte: number | undefined): boolean =>
  byte !== undefined && !WHITE.has(byte) && !DELIMITERS.has(byte);

const latin1 = (bytes: Uint8Array): string => {
  let out = "";
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
};

class Lexer {
  pos = 0;

  constructor(
    readonly bytes: Uint8Array,
    /** Dónde anotar cada comentario que se saltea, para sacarlo. */
    private readonly comments?: ContentEdit[],
  ) {}

  skipSpace(): void {
    for (;;) {
      const byte = this.bytes[this.pos];
      if (byte === undefined) return;
      if (WHITE.has(byte)) this.pos += 1;
      else if (byte === 0x25) {
        const start = this.pos;
        while (this.pos < this.bytes.length && !/[\r\n]/.test(this.charAt(this.pos))) this.pos += 1;
        this.comments?.push({ start, end: this.pos, replacement: "" });
      } else return;
    }
  }

  charAt(index: number): string {
    return String.fromCharCode(this.bytes[index] ?? 0);
  }

  word(): string {
    const from = this.pos;
    while (isRegular(this.bytes[this.pos])) this.pos += 1;
    return latin1(this.bytes.subarray(from, this.pos));
  }

  literal(): Uint8Array {
    const out: number[] = [];
    let depth = 1;
    this.pos += 1;
    const escapes: Readonly<Record<string, number>> = { n: 10, r: 13, t: 9, b: 8, f: 12 };
    while (depth > 0) {
      const byte = this.bytes[this.pos];
      if (byte === undefined) throw new UnreadableContent();
      this.pos += 1;
      if (byte === 0x5c) {
        const next = this.charAt(this.pos);
        this.pos += 1;
        const octal = /^[0-7]{1,3}/.exec(
          next + this.charAt(this.pos) + this.charAt(this.pos + 1),
        )?.[0];
        if (octal !== undefined) {
          this.pos += octal.length - 1;
          out.push(parseInt(octal, 8) & 0xff);
        } else if (next === "\r") {
          if (this.charAt(this.pos) === "\n") this.pos += 1;
        } else if (next !== "\n") {
          out.push(escapes[next] ?? next.charCodeAt(0));
        }
        continue;
      }
      if (byte === 0x28) depth += 1;
      if (byte === 0x29) depth -= 1;
      if (depth > 0) out.push(byte);
    }
    return Uint8Array.from(out);
  }

  hex(): Uint8Array {
    let digits = "";
    this.pos += 1;
    for (;;) {
      const byte = this.bytes[this.pos];
      if (byte === undefined) throw new UnreadableContent();
      this.pos += 1;
      if (byte === 0x3e) break;
      if (WHITE.has(byte)) continue;
      const digit = String.fromCharCode(byte);
      if (!/[0-9a-fA-F]/.test(digit)) throw new UnreadableContent();
      digits += digit;
    }
    if (digits.length % 2 === 1) digits += "0";
    return Uint8Array.from(digits.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  }

  /** El próximo operando u operador; `undefined` al terminar. */
  next(depth = 0): Operand | { readonly type: "operator"; readonly value: string } | undefined {
    if (depth > MAX_NESTING) throw new UnreadableContent();
    this.skipSpace();
    const char = this.bytes[this.pos] === undefined ? undefined : this.charAt(this.pos);
    if (char === undefined) return undefined;
    if (char === "(") return { type: "string", bytes: this.literal() };
    if (char === "<" && this.charAt(this.pos + 1) !== "<") {
      return { type: "string", bytes: this.hex() };
    }
    if (char === "[") {
      this.pos += 1;
      const items: Operand[] = [];
      for (;;) {
        this.skipSpace();
        if (this.charAt(this.pos) === "]") break;
        items.push(this.operand(depth));
      }
      this.pos += 1;
      return { type: "array", items };
    }
    if (char === "<") {
      this.pos += 2;
      const entries = new Map<string, Operand>();
      for (;;) {
        this.skipSpace();
        if (this.charAt(this.pos) === ">" && this.charAt(this.pos + 1) === ">") break;
        const name = this.operand(depth);
        if (name.type !== "name") throw new UnreadableContent();
        entries.set(name.value, this.operand(depth));
      }
      this.pos += 2;
      return { type: "dict", entries };
    }
    if (char === "/") {
      this.pos += 1;
      const raw = this.word();
      return {
        type: "name",
        value: raw.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
          String.fromCharCode(parseInt(hex, 16)),
        ),
      };
    }
    const word = this.word();
    if (word.length === 0) throw new UnreadableContent();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { type: "number", value: Number(word) };
    if (word === "true" || word === "false" || word === "null") {
      return { type: "keyword", value: word };
    }
    return { type: "operator", value: word };
  }

  operand(depth: number): Operand {
    const token = this.next(depth + 1);
    if (token === undefined || token.type === "operator") throw new UnreadableContent();
    return token;
  }
}

/** Dónde termina una imagen incrustada, con `pos` en el primer byte de sus datos. */
function inlineImageEnd(lexer: Lexer, dict: ReadonlyMap<string, Operand>): number {
  const { bytes } = lexer;
  const length = dict.get("L") ?? dict.get("Length");
  let from = lexer.pos;
  if (length?.type === "number") from += length.value;
  for (let i = from; i + 1 < bytes.length; i += 1) {
    if (
      bytes[i] === 0x45 &&
      bytes[i + 1] === 0x49 &&
      (i === lexer.pos || WHITE.has(bytes[i - 1] ?? 0)) &&
      !isRegular(bytes[i + 2])
    ) {
      return i + 2;
    }
  }
  throw new UnreadableContent();
}

export function parseContent(
  bytes: Uint8Array,
  comments?: ContentEdit[],
): ReadonlyArray<ContentOp> {
  const lexer = new Lexer(bytes, comments);
  const ops: ContentOp[] = [];
  let operands: Operand[] = [];
  let start = -1;
  for (;;) {
    lexer.skipSpace();
    const at = lexer.pos;
    const token = lexer.next();
    if (token === undefined) break;
    if (start < 0) start = at;
    if (token.type !== "operator") {
      operands.push(token);
      continue;
    }
    if (token.value === "BI") {
      const dict = new Map<string, Operand>();
      for (;;) {
        const key = lexer.next();
        if (key === undefined) throw new UnreadableContent();
        if (key.type === "operator") {
          if (key.value !== "ID") throw new UnreadableContent();
          break;
        }
        if (key.type !== "name") throw new UnreadableContent();
        dict.set(key.value, lexer.operand(0));
      }
      // Un solo blanco separa `ID` de los datos.
      lexer.pos += 1;
      lexer.pos = inlineImageEnd(lexer, dict);
      ops.push({ name: "BI", operands: [{ type: "dict", entries: dict }], start, end: lexer.pos });
    } else {
      ops.push({ name: token.value, operands, start, end: lexer.pos });
    }
    operands = [];
    start = -1;
  }
  return ops;
}

/** Los bytes originales con cada tramo cambiado por su reemplazo. */
export function cutContent(bytes: Uint8Array, edits: ReadonlyArray<ContentEdit>): Uint8Array {
  const chunks: Uint8Array[] = [];
  let from = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    chunks.push(bytes.subarray(from, edit.start));
    if (edit.replacement.length > 0) {
      // Entre blancos: el reemplazo no puede pegarse a lo que lo rodea.
      chunks.push(Uint8Array.from(` ${edit.replacement} `, (c) => c.charCodeAt(0)));
    }
    from = edit.end;
  }
  chunks.push(bytes.subarray(from));
  return concat(chunks);
}

function concat(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// ─── Recorrer las páginas ───

export interface TextState {
  /** `Tr`: 3 y 7 no pintan el texto. */
  readonly render: number;
  readonly font: PDFDict | undefined;
  readonly size: number;
  readonly charSpacing: number;
  readonly wordSpacing: number;
}

const INITIAL_STATE: TextState = {
  render: 0,
  font: undefined,
  size: 0,
  charSpacing: 0,
  wordSpacing: 0,
};

/** Un operador con lo que vale cuando se ejecuta. */
export interface OpContext {
  readonly op: ContentOp;
  readonly state: TextState;
  /** Los recursos del contenido donde está. */
  readonly resources: PDFDict | undefined;
  /** Los `OC` de las secciones marcadas que lo encierran, de afuera hacia adentro. */
  readonly layers: ReadonlyArray<PDFObject>;
}

export interface ContentVisitor {
  /** Todos los operadores de un contenido, en orden; devuelve lo que hay que cambiar. */
  content(ops: ReadonlyArray<OpContext>): ReadonlyArray<ContentEdit>;
  /** Un contenido que no se puede leer. */
  unreadable(): void;
  /** ¿No entrar al formulario que dibuja este `Do`? */
  skip?(context: OpContext): boolean;
  /**
   * Con qué estado se usa el formulario de este `Do`. Vacío: se cambia en el
   * lugar. Si no, se cambia una copia y el `Do` pasa a dibujarla.
   */
  variant?(context: OpContext): string;
  /** Entrar también a los patrones de mosaico de los recursos. */
  readonly patterns?: boolean;
  /** Sacar los comentarios `%` de lo recorrido. */
  readonly comments?: boolean;
}

/**
 * Los contenidos ya recorridos: por objeto y estado (y por recursos heredados, si
 * no tiene propios), el que quedó.
 */
export type Walked = Map<string, PDFRef>;

const key = (name: string): PDFName => PDFName.of(name);

export function dictAt(dict: PDFDict | undefined, name: string): PDFDict | undefined {
  const value = dict?.lookup(key(name));
  return value instanceof PDFDict ? value : undefined;
}

export function xObjectAt(resources: PDFDict | undefined, name: string): PDFStream | undefined {
  const value = dictAt(resources, "XObject")?.lookup(key(name));
  return value instanceof PDFStream ? value : undefined;
}

export function subtypeOf(object: PDFStream | PDFDict): string {
  const dict = object instanceof PDFStream ? object.dict : object;
  const value = dict.lookup(key("Subtype"));
  return value instanceof PDFName ? value.asString().slice(1) : "";
}

export function decodeStream(stream: PDFObject | undefined): Uint8Array {
  // Lo que se acaba de dibujar en la página todavía no está comprimido.
  if (stream instanceof PDFFlateStream) return stream.getUnencodedContents();
  if (!(stream instanceof PDFRawStream)) throw new UnreadableContent();
  try {
    return decodePDFRawStream(stream).decode();
  } catch {
    throw new UnreadableContent();
  }
}

/** Los flujos de una página son uno solo: un `q` de uno se cierra en otro. */
export function pageBytes(page: PDFPage): Uint8Array {
  const contents = page.node.Contents();
  if (contents === undefined) return new Uint8Array(0);
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((_, i) => contents.lookup(i))
      : [contents];
  return concat(streams.flatMap((stream) => [decodeStream(stream), Uint8Array.of(10)]));
}

function numberAt(op: ContentOp, index: number): number {
  const operand = op.operands[index];
  return operand?.type === "number" ? operand.value : 0;
}

function nameAt(op: ContentOp, index: number): string {
  const operand = op.operands[index];
  return operand?.type === "name" ? operand.value : "";
}

function stateAfter(state: TextState, op: ContentOp, resources: PDFDict | undefined): TextState {
  switch (op.name) {
    case "Tr":
      return { ...state, render: numberAt(op, 0) };
    case "Tc":
      return { ...state, charSpacing: numberAt(op, 0) };
    case "Tw":
      return { ...state, wordSpacing: numberAt(op, 0) };
    case '"':
      return { ...state, wordSpacing: numberAt(op, 0), charSpacing: numberAt(op, 1) };
    case "Tf":
      return {
        ...state,
        font: dictAt(dictAt(resources, "Font"), nameAt(op, 0)),
        size: numberAt(op, 1),
      };
    default:
      return state;
  }
}

/** El `OC` que abre una sección marcada, si es de una capa. */
function layerOf(op: ContentOp, resources: PDFDict | undefined): PDFObject | undefined {
  if (op.name !== "BDC" || nameAt(op, 0) !== "OC") return undefined;
  return dictAt(resources, "Properties")?.get(key(nameAt(op, 1)));
}

/** Un número por cada diccionario de recursos que se hereda. */
const resourceIds = new WeakMap<PDFDict, number>();
let lastResourceId = 0;

function resourceId(resources: PDFDict): number {
  const known = resourceIds.get(resources);
  if (known !== undefined) return known;
  lastResourceId += 1;
  resourceIds.set(resources, lastResourceId);
  return lastResourceId;
}

function walker(
  doc: PDFDocument,
  visitor: ContentVisitor,
  walked: Walked,
): {
  readonly walk: (
    bytes: Uint8Array,
    resources: PDFDict | undefined,
    inherited: TextState,
    layers: ReadonlyArray<PDFObject>,
    depth: number,
    write: (changed: Uint8Array) => void,
  ) => void;
  readonly stream: (
    ref: PDFRef,
    inherited: TextState,
    layers: ReadonlyArray<PDFObject>,
    depth: number,
    fallback: PDFDict | undefined,
    variant: string,
  ) => PDFRef;
} {
  const { context } = doc;

  /** Un formulario, un patrón o una apariencia; devuelve el que hay que dibujar. */
  const stream = (
    ref: PDFRef,
    inherited: TextState,
    layers: ReadonlyArray<PDFObject>,
    depth: number,
    fallback: PDFDict | undefined,
    variant: string,
  ): PDFRef => {
    const source = context.lookup(ref);
    if (!(source instanceof PDFStream)) return ref;
    const own = dictAt(source.dict, "Resources");
    // Sin recursos propios, lo que se corta depende de los de quien lo dibuja.
    const borrowed = own === undefined && fallback !== undefined;
    const id = `${ref.toString()} ${variant} ${borrowed ? resourceId(fallback) : ""}`;
    const known = walked.get(id);
    if (known !== undefined) return known;
    walked.set(id, ref);
    let result = ref;
    try {
      if (depth > MAX_FORM_DEPTH) throw new UnreadableContent();
      walk(decodeStream(source), own ?? fallback, inherited, layers, depth, (changed) => {
        const dict = source.dict.clone(context);
        for (const stale of ["Filter", "DecodeParms", "Length"]) dict.delete(key(stale));
        const next = context.flateStream(changed);
        for (const [entry, value] of dict.entries()) next.dict.set(entry, value);
        // Lo prestado no se cambia en el lugar: otra página puede verlo entero.
        if (borrowed) {
          // Las copias que dicen lo mismo se comparten.
          const said = `copia ${ref.toString()} ${latin1(changed)}`;
          result = walked.get(said) ?? context.register(next);
          walked.set(said, result);
        } else if (variant === "") context.assign(ref, next);
        else result = context.register(next);
      });
    } catch (err: unknown) {
      if (!(err instanceof UnreadableContent)) throw err;
      visitor.unreadable();
    }
    walked.set(id, result);
    return result;
  };

  /** El nombre con el que los recursos pasan a tener la copia. */
  const addCopy = (map: PDFDict, name: string, ref: PDFRef): string => {
    let free = `${name}-copia`;
    while (map.has(key(free)) && map.get(key(free)) !== ref) free += "-copia";
    map.set(key(free), ref);
    return free;
  };

  const walk = (
    bytes: Uint8Array,
    resources: PDFDict | undefined,
    inherited: TextState,
    layers: ReadonlyArray<PDFObject>,
    depth: number,
    write: (changed: Uint8Array) => void,
  ): void => {
    const comments: ContentEdit[] = [];
    const ops = parseContent(bytes, visitor.comments === true ? comments : undefined);
    const stack: TextState[] = [];
    // `undefined` = sección marcada que no es de una capa.
    const marked: Array<PDFObject | undefined> = [];
    let state = inherited;
    const contexts: OpContext[] = [];
    const renames: ContentEdit[] = [];
    for (const op of ops) {
      if (op.name === "q") stack.push(state);
      else if (op.name === "Q") state = stack.pop() ?? state;
      else state = stateAfter(state, op, resources);
      if (op.name === "BMC" || op.name === "BDC") marked.push(layerOf(op, resources));
      const inside = [...layers, ...marked.filter((layer) => layer !== undefined)];
      let current: OpContext = { op, state, resources, layers: inside };
      contexts.push(current);
      if (op.name === "EMC") marked.pop();

      // Un mosaico sin recursos propios usa los de quien lo pinta.
      if (visitor.patterns === true && (op.name === "scn" || op.name === "SCN")) {
        const last = op.operands[op.operands.length - 1];
        const patterns = dictAt(resources, "Pattern");
        if (last?.type !== "name" || patterns === undefined) continue;
        const ref = patterns.get(key(last.value));
        const pattern = patterns.lookup(key(last.value));
        if (!(ref instanceof PDFRef) || !(pattern instanceof PDFStream)) continue;
        if (dictAt(pattern.dict, "Resources") !== undefined) continue;
        const drawn = stream(ref, INITIAL_STATE, [], depth + 1, resources, "");
        if (drawn === ref) continue;
        const copy = addCopy(patterns, last.value, drawn);
        const operands: ReadonlyArray<Operand> = [
          ...op.operands.slice(0, -1),
          { type: "name", value: copy },
        ];
        renames.push({
          start: op.start,
          end: op.end,
          // Los operandos de antes son los números del color.
          replacement: `${op.operands
            .slice(0, -1)
            .map((item) => (item.type === "number" ? item.value : 0))
            .join(" ")} ${key(copy).toString()} ${op.name}`.trim(),
        });
        current = { ...current, op: { ...op, operands } };
        contexts[contexts.length - 1] = current;
        continue;
      }

      if (op.name !== "Do" || visitor.skip?.(current) === true) continue;
      const name = nameAt(op, 0);
      const xObjects = dictAt(resources, "XObject");
      const ref = xObjects?.get(key(name));
      const form = xObjectAt(resources, name);
      if (xObjects === undefined || !(ref instanceof PDFRef) || form === undefined) continue;
      if (subtypeOf(form) !== "Form") continue;
      const variant = visitor.variant?.(current) ?? "";
      const drawn = stream(ref, state, inside, depth + 1, resources, variant);
      if (drawn === ref) continue;
      const copy = addCopy(xObjects, name, drawn);
      renames.push({ start: op.start, end: op.end, replacement: `${key(copy).toString()} Do` });
      current = { ...current, op: { ...op, operands: [{ type: "name", value: copy }] } };
      contexts[contexts.length - 1] = current;
    }
    if (visitor.patterns === true) {
      for (const value of dictAt(resources, "Pattern")?.values() ?? []) {
        const pattern = context.lookup(value);
        // Los de degradado no tienen contenido.
        if (!(value instanceof PDFRef) || !(pattern instanceof PDFStream)) continue;
        // Los que no tienen recursos se recorren donde se pintan.
        if (dictAt(pattern.dict, "Resources") === undefined) continue;
        stream(value, INITIAL_STATE, [], depth + 1, undefined, "");
      }
    }
    const visited = visitor.content(contexts);
    // Si el visitante saca el operador, eso manda sobre el nombre nuevo.
    const kept = renames.filter(({ start }) => !visited.some((edit) => edit.start === start));
    const changes = [...kept, ...visited];
    // Un comentario adentro de lo que ya se cambia se va con eso.
    const loose = comments.filter(
      ({ start }) => !changes.some((edit) => start >= edit.start && start < edit.end),
    );
    const edits = [...changes, ...loose];
    if (edits.length > 0) write(cutContent(bytes, edits));
  };

  return { walk, stream };
}

/**
 * Recorre el contenido de una página y de sus Form XObject. `walked` evita entrar
 * dos veces al mismo objeto con el mismo estado. Lo que el visitante cambie queda
 * escrito.
 */
export function walkPage(
  doc: PDFDocument,
  page: PDFPage,
  visitor: ContentVisitor,
  walked: Walked,
): void {
  try {
    walker(doc, visitor, walked).walk(
      pageBytes(page),
      page.node.Resources(),
      INITIAL_STATE,
      [],
      0,
      (changed) => {
        page.node.set(key("Contents"), doc.context.register(doc.context.flateStream(changed)));
      },
    );
  } catch (err: unknown) {
    if (!(err instanceof UnreadableContent)) throw err;
    visitor.unreadable();
  }
}

/** Lo mismo con un contenido suelto, como la apariencia de una anotación. */
export function walkStream(
  doc: PDFDocument,
  ref: PDFRef,
  visitor: ContentVisitor,
  walked: Walked,
): void {
  walker(doc, visitor, walked).stream(ref, INITIAL_STATE, [], 0, undefined, "");
}

// ─── Podar los recursos ───

/** Las categorías que se podan, y el operador que nombra a cada una. */
const PRUNABLE = ["XObject", "Pattern", "Shading", "ExtGState", "Properties"] as const;
type Category = (typeof PRUNABLE)[number];

function namedBy(op: ContentOp): readonly [Category, string] | undefined {
  const last = op.operands[op.operands.length - 1];
  if (last?.type !== "name") return undefined;
  if (op.name === "Do") return ["XObject", last.value];
  if (op.name === "sh") return ["Shading", last.value];
  if (op.name === "gs") return ["ExtGState", last.value];
  if (op.name === "scn" || op.name === "SCN") return ["Pattern", last.value];
  const marks = op.name === "BDC" || op.name === "DP";
  return marks && op.operands.length > 1 ? ["Properties", last.value] : undefined;
}

/** El contenido propio de un recurso: un formulario, un mosaico o la máscara de un `ExtGState`. */
function contentOfResource(value: PDFObject | undefined): PDFStream | undefined {
  if (value instanceof PDFDict) {
    const mask = dictAt(value, "SMask")?.lookup(key("G"));
    return mask instanceof PDFStream ? mask : undefined;
  }
  if (!(value instanceof PDFStream)) return undefined;
  return subtypeOf(value) === "Form" || value.dict.has(key("PatternType")) ? value : undefined;
}

/**
 * Los recursos sin lo que no usa el contenido; lo que tiene recursos propios
 * (formularios, mosaicos, tipografías `Type3`) se poda también. `undefined` si
 * algo no se puede leer: ahí no se toca nada.
 */
export function prunedResources(
  doc: PDFDocument,
  resources: PDFDict,
  read: () => ReadonlyArray<Uint8Array>,
  seen: Set<PDFObject>,
  /** Algo de adentro no se pudo leer, y quedó sin podar. */
  incomplete: () => void = () => undefined,
): PDFDict | undefined {
  const used = new Map<Category, Set<string>>(PRUNABLE.map((name) => [name, new Set()]));
  const inner: Array<readonly [PDFDict, ReadonlyArray<PDFStream>]> = [];
  /** Sin recursos propios usa estos: lo que nombre también cuenta. */
  const add = (holder: PDFDict, streams: ReadonlyArray<PDFStream>, queue: PDFStream[]): void => {
    if (dictAt(holder, "Resources") === undefined) queue.push(...streams);
    else inner.push([holder, streams]);
  };
  try {
    const queue: PDFStream[] = [];
    for (const value of dictAt(resources, "Font")?.values() ?? []) {
      const font = doc.context.lookup(value);
      const glyphs = font instanceof PDFDict ? dictAt(font, "CharProcs") : undefined;
      if (!(font instanceof PDFDict) || glyphs === undefined) continue;
      const streams = glyphs.values().map((glyph) => doc.context.lookup(glyph));
      add(
        font,
        streams.filter((glyph): glyph is PDFStream => glyph instanceof PDFStream),
        queue,
      );
    }
    const visited = new Set<PDFStream>();
    const collect = (bytes: Uint8Array): void => {
      for (const op of parseContent(bytes)) {
        const named = namedBy(op);
        if (named === undefined) continue;
        const [category, name] = named;
        used.get(category)?.add(name);
        const stream = contentOfResource(dictAt(resources, category)?.lookup(key(name)));
        if (stream === undefined || visited.has(stream)) continue;
        visited.add(stream);
        add(stream.dict, [stream], queue);
      }
    };
    for (const bytes of read()) collect(bytes);
    for (let i = 0; i < queue.length; i += 1) collect(decodeStream(queue[i]));
  } catch (err: unknown) {
    if (err instanceof UnreadableContent) return undefined;
    throw err;
  }
  for (const [holder, streams] of inner) {
    const own = dictAt(holder, "Resources");
    if (own === undefined || seen.has(holder)) continue;
    seen.add(holder);
    const pruned = prunedResources(doc, own, () => streams.map(decodeStream), seen, incomplete);
    if (pruned !== undefined) holder.set(key("Resources"), pruned);
    else incomplete();
  }
  const result = resources.clone(doc.context);
  for (const category of PRUNABLE) {
    const map = dictAt(resources, category);
    if (map === undefined) continue;
    const kept = doc.context.obj({});
    for (const name of used.get(category) ?? []) {
      const value = map.get(key(name));
      if (value !== undefined) kept.set(key(name), value);
    }
    result.set(key(category), kept);
  }
  return result;
}

/**
 * Deja en los recursos de una página solo lo que usa. Hay PDF con un diccionario
 * para todas, y lo de una página borrada o de una capa apagada quedaría adentro.
 * `false` si algo no se pudo leer.
 */
export function prunePage(doc: PDFDocument, page: PDFPage, seen: Set<PDFObject>): boolean {
  const resources = page.node.Resources();
  if (resources === undefined) return true;
  let complete = true;
  const own = prunedResources(
    doc,
    resources,
    () => [pageBytes(page)],
    seen,
    () => {
      complete = false;
    },
  );
  if (own !== undefined) page.node.set(key("Resources"), own);
  return complete && own !== undefined;
}

export const SHOW_OPERATORS: ReadonlySet<string> = new Set(["Tj", "TJ", "'", '"']);

/** ¿Dibuja algún texto, aunque sea invisible? Un contenido ilegible no lo dice. */
export function hasText(doc: PDFDocument, page: PDFPage): boolean {
  let found = false;
  walkPage(
    doc,
    page,
    {
      content: (ops) => {
        found ||= ops.some(({ op }) => SHOW_OPERATORS.has(op.name));
        return [];
      },
      unreadable: () => undefined,
    },
    new Map(),
  );
  return found;
}

export interface TextPageCounts {
  readonly textlessPages: number;
  readonly hiddenTextPages: number;
}

/** Lo que cuenta `inspectPdf`: fotos sin texto y texto que no se ve. Lo ilegible no cuenta. */
export async function countTextPages(
  doc: PDFDocument,
  checkpoint: () => Promise<void>,
): Promise<TextPageCounts> {
  let textlessPages = 0;
  let hiddenTextPages = 0;
  for (const page of doc.getPages()) {
    let images = 0;
    let shows = 0;
    let hidden = 0;
    let unreadable = false;
    walkPage(
      doc,
      page,
      {
        content: (ops) => {
          for (const { op, state, resources } of ops) {
            if (SHOW_OPERATORS.has(op.name)) {
              shows += 1;
              if (state.render === 3) hidden += 1;
            } else if (op.name === "BI") {
              images += 1;
            } else if (op.name === "Do") {
              const object = xObjectAt(resources, nameAt(op, 0));
              if (object !== undefined && subtypeOf(object) === "Image") images += 1;
            }
          }
          return [];
        },
        unreadable: () => {
          unreadable = true;
        },
      },
      new Map(),
    );
    if (!unreadable) {
      if (images > 0 && shows === 0) textlessPages += 1;
      if (shows > 0 && hidden === shows) hiddenTextPages += 1;
    }
    await checkpoint();
  }
  return { textlessPages, hiddenTextPages };
}
