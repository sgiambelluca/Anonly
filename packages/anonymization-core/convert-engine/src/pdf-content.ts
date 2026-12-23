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

  constructor(readonly bytes: Uint8Array) {}

  skipSpace(): void {
    for (;;) {
      const byte = this.bytes[this.pos];
      if (byte === undefined) return;
      if (WHITE.has(byte)) this.pos += 1;
      else if (byte === 0x25) {
        while (this.pos < this.bytes.length && !/[\r\n]/.test(this.charAt(this.pos))) this.pos += 1;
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

export function parseContent(bytes: Uint8Array): ReadonlyArray<ContentOp> {
  const lexer = new Lexer(bytes);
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
}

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

/**
 * Recorre el contenido de una página y de sus Form XObject. `seen` evita entrar
 * dos veces al mismo objeto. Lo que el visitante cambie queda escrito.
 */
export function walkPage(
  doc: PDFDocument,
  page: PDFPage,
  visitor: ContentVisitor,
  seen: Set<PDFRef>,
): void {
  const { context } = doc;
  const walk = (
    bytes: Uint8Array,
    resources: PDFDict | undefined,
    inherited: TextState,
    layers: ReadonlyArray<PDFObject>,
    depth: number,
    write: (changed: Uint8Array) => void,
  ): void => {
    const ops = parseContent(bytes);
    const stack: TextState[] = [];
    // `undefined` = sección marcada que no es de una capa.
    const marked: Array<PDFObject | undefined> = [];
    let state = inherited;
    const contexts: OpContext[] = [];
    for (const op of ops) {
      if (op.name === "q") stack.push(state);
      else if (op.name === "Q") state = stack.pop() ?? state;
      else state = stateAfter(state, op, resources);
      if (op.name === "BMC" || op.name === "BDC") marked.push(layerOf(op, resources));
      const inside = [...layers, ...marked.filter((layer) => layer !== undefined)];
      contexts.push({ op, state, resources, layers: inside });
      if (op.name === "EMC") marked.pop();

      if (op.name !== "Do" || depth >= MAX_FORM_DEPTH) continue;
      const name = nameAt(op, 0);
      const ref = dictAt(resources, "XObject")?.get(key(name));
      const form = xObjectAt(resources, name);
      if (!(ref instanceof PDFRef) || form === undefined || subtypeOf(form) !== "Form") continue;
      if (seen.has(ref)) continue;
      seen.add(ref);
      try {
        walk(
          decodeStream(form),
          dictAt(form.dict, "Resources") ?? resources,
          state,
          inside,
          depth + 1,
          (changed) => {
            const dict = form.dict.clone(context);
            for (const stale of ["Filter", "DecodeParms", "Length"]) dict.delete(key(stale));
            const stream = context.flateStream(changed);
            for (const [entry, value] of dict.entries()) stream.dict.set(entry, value);
            context.assign(ref, stream);
          },
        );
      } catch (err: unknown) {
        if (!(err instanceof UnreadableContent)) throw err;
        visitor.unreadable();
      }
    }
    const edits = visitor.content(contexts);
    if (edits.length > 0) write(cutContent(bytes, edits));
  };

  try {
    walk(pageBytes(page), page.node.Resources(), INITIAL_STATE, [], 0, (changed) => {
      page.node.set(key("Contents"), context.register(context.flateStream(changed)));
    });
  } catch (err: unknown) {
    if (!(err instanceof UnreadableContent)) throw err;
    visitor.unreadable();
  }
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
    new Set(),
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
      new Set(),
    );
    if (!unreadable) {
      if (images > 0 && shows === 0) textlessPages += 1;
      if (shows > 0 && hidden === shows) hiddenTextPages += 1;
    }
    await checkpoint();
  }
  return { textlessPages, hiddenTextPages };
}
