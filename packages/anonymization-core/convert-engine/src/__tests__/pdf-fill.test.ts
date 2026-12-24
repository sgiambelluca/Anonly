/**
 * Completar y firmar (ADR-258 §8; `core/Convert_Engine.md` §6.18 y §14).
 * `@cantoo/pdf-lib` corre de verdad y cada caso abre el PDF que sale: los textos
 * se buscan interpretando el contenido de la página, con sus matrices.
 */

import { deflateSync } from "node:zlib";

import {
  EngineErrorCode,
  InvalidInputError,
  type EngineContext,
  type PdfFieldValue,
  type PdfForm,
  type PdfStamp,
} from "@anonly/shared";
import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFHexString,
  PDFNumber,
  PDFRawStream,
  PDFString,
  type PDFRef,
  StandardFonts,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import { decodeFormFieldsOutput } from "../decode-output.js";
import { decodeStream, pageBytes, parseContent, type Operand } from "../pdf-content.js";

import { createConvertContext } from "./fixtures/test-helpers.js";

const name = (value: string): PDFName => PDFName.of(value);

/** Un PNG de 2 por 2 con transparencia (`color type` 6). El CRC no se comprueba. */
function transparentPng(): ArrayBuffer {
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    return Buffer.concat([size, Buffer.from(type), body, Buffer.alloc(4)]);
  };
  const header = Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0);
  const rows = Uint8Array.of(0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array(0)),
  ]);
  return Uint8Array.from(png).buffer;
}

/** La letra de un texto agregado, cuando no es lo que se prueba. */
const PLAIN = { font: "helvetica", fontSize: 10, color: "#000000", bold: false } as const;

/** El contenido de una página, con cada flujo ya descomprimido. */
const contentOf = (page: PDFPage): string => Buffer.from(pageBytes(page)).toString("latin1");

// ─── Leer lo que quedó dibujado ───

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

interface Shown {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** La dirección de la línea de base. */
  readonly dir: readonly [number, number];
}

interface Drawing {
  readonly texts: Shown[];
  /** Los operadores de trazo y relleno, y los nombres de `Do`. */
  readonly ops: string[];
  /** El origen de cada `cm`, ya compuesto. */
  readonly matrices: Matrix[];
}

const numbers = (operands: ReadonlyArray<Operand>): number[] =>
  operands.map((operand) => (operand.type === "number" ? operand.value : 0));

function interpret(
  bytes: Uint8Array,
  resources: PDFDict | undefined,
  base: Matrix,
  out: Drawing,
): void {
  let ctm = base;
  const stack: Matrix[] = [];
  let tm = IDENTITY;
  let size = 0;
  for (const op of parseContent(bytes)) {
    if (op.name === "q") stack.push(ctm);
    else if (op.name === "Q") ctm = stack.pop() ?? base;
    else if (op.name === "cm") {
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = numbers(op.operands);
      ctm = times([a, b, c, d, e, f], ctm);
      out.matrices.push(ctm);
    } else if (op.name === "BT") tm = IDENTITY;
    else if (op.name === "Tf") size = numbers(op.operands)[1] ?? 0;
    else if (op.name === "Tm") {
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = numbers(op.operands);
      tm = [a, b, c, d, e, f];
    } else if (op.name === "Tj") {
      const [operand] = op.operands;
      const at = times(tm, ctm);
      out.texts.push({
        text: operand?.type === "string" ? Buffer.from(operand.bytes).toString("latin1") : "",
        x: at[4],
        y: at[5],
        size,
        dir: [Math.round(at[0]), Math.round(at[1])],
      });
    } else if (op.name === "Do") {
      const [operand] = op.operands;
      const key = operand?.type === "name" ? operand.value.replace(/^\//, "") : "";
      out.ops.push("Do");
      const form = (resources?.lookup(name("XObject")) as PDFDict | undefined)?.lookup(name(key));
      if (!(form instanceof PDFRawStream)) continue;
      if (form.dict.lookup(name("Subtype")) !== name("Form")) {
        out.ops.push("image");
        continue;
      }
      const matrix = form.dict.lookup(name("Matrix"));
      const own =
        matrix instanceof PDFArray
          ? matrix.asArray().map((v) => (v as PDFNumber).asNumber())
          : [...IDENTITY];
      const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = own;
      const inner = form.dict.lookup(name("Resources"));
      interpret(
        decodeStream(form),
        inner instanceof PDFDict ? inner : resources,
        times([a, b, c, d, e, f], ctm),
        out,
      );
    } else if (["S", "f", "m", "l", "c"].includes(op.name)) out.ops.push(op.name);
  }
}

function drawingOf(page: PDFPage): Drawing {
  const out: Drawing = { texts: [], ops: [], matrices: [] };
  interpret(pageBytes(page), page.node.Resources(), IDENTITY, out);
  return out;
}

const textsOf = (page: PDFPage): string[] => drawingOf(page).texts.map((shown) => shown.text);

function shownAt(page: PDFPage, text: string): Shown {
  const found = drawingOf(page).texts.find((shown) => shown.text === text);
  if (found === undefined) throw new Error(`no está "${text}": ${textsOf(page).join("|")}`);
  return found;
}

/** Todo lo que el archivo lleva adentro, ya descomprimido y con los textos decodificados. */
async function everything(pdf: ArrayBuffer): Promise<string> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const seen: string[] = [];
  const visit = (object: PDFObject): void => {
    if (object instanceof PDFDict) object.values().forEach(visit);
    else if (object instanceof PDFArray) object.asArray().forEach(visit);
    else if ("decodeText" in object) seen.push((object as PDFString).decodeText());
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream) {
      visit(object.dict);
      const content = Buffer.from(decodeStream(object)).toString("latin1");
      seen.push(content);
      for (const [, hex = ""] of content.matchAll(/<([0-9A-Fa-f]+)>/g)) {
        seen.push(Buffer.from(hex, "hex").toString("latin1"));
      }
    } else visit(object);
  }
  return seen.join("\n");
}

// ─── El formulario de prueba ───

async function buildForm(
  change: (doc: PDFDocument) => void | Promise<void> = () => undefined,
): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  const second = doc.addPage([300, 400]);
  const form = doc.getForm();
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

  const nombre = form.createTextField("persona.nombre");
  nombre.setText("Valor viejo secreto");
  nombre.addToPage(page, box(10, 360, 180, 20));
  const intacto = form.createTextField("intacto");
  intacto.setText("Sin tocar");
  intacto.addToPage(page, box(10, 330, 180, 20));
  const detalle = form.createTextField("detalle");
  detalle.enableMultiline();
  detalle.addToPage(page, box(10, 250, 120, 70));
  const codigo = form.createTextField("codigo");
  codigo.setMaxLength(5);
  codigo.enableCombing();
  codigo.addToPage(page, box(10, 220, 100, 20));
  const acepta = form.createCheckBox("acepta");
  acepta.addToPage(page, box(10, 190, 16, 16));
  const medio = form.createRadioGroup("medio");
  medio.addOptionToPage("correo", page, box(40, 190, 16, 16));
  medio.addOptionToPage("teléfono", page, box(70, 190, 16, 16));
  const pais = form.createDropdown("pais");
  pais.addOptions(["Argentina", "Uruguay"]);
  pais.select("Argentina");
  pais.addToPage(page, box(10, 160, 120, 20));
  const cosas = form.createOptionList("cosas");
  cosas.addOptions(["Mesa", "Silla", "Lámpara"]);
  cosas.enableMultiselect();
  cosas.select("Silla");
  cosas.addToPage(page, box(10, 90, 120, 60));
  const fijo = form.createTextField("fijo");
  fijo.setText("No se cambia");
  fijo.enableReadOnly();
  fijo.addToPage(page, box(10, 60, 120, 20));
  const doble = form.createTextField("doble");
  doble.setText("En dos hojas");
  doble.addToPage(page, box(10, 30, 120, 20));
  doble.addToPage(second, box(50, 100, 120, 20));
  const boton = form.createButton("boton");
  boton.addToPage("Enviar", page, box(200, 30, 60, 20));

  await change(doc);
  return (await doc.save({ updateFieldAppearances: false })).slice().buffer;
}

const widgetsOf = (doc: PDFDocument, field: string): PDFDict[] =>
  doc
    .getForm()
    .getField(field)
    .acroField.getWidgets()
    .map((widget) => widget.dict);

/** El estado «puesto» de una casilla pasa a llamarse `Si`, y queda puesto. */
function ownState(doc: PDFDocument): void {
  const [widget] = widgetsOf(doc, "acepta");
  const normal = (widget?.lookup(name("AP")) as PDFDict).lookup(name("N")) as PDFDict;
  const on = normal.keys().find((state) => state !== name("Off")) as PDFName;
  normal.set(name("Si"), normal.get(on) as PDFObject);
  normal.delete(on);
}

describe("convert-engine: completar y firmar", () => {
  let engine: ConvertEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    ctx = createConvertContext();
    engine = new ConvertEngine();
    await engine.init(ctx);
  });
  afterEach(async () => {
    await engine.dispose();
  });

  const read = (buffer: ArrayBuffer): Promise<PdfForm> =>
    engine.readFormFields({ documentId: "f", buffer }, ctx);

  async function fill(
    buffer: ArrayBuffer,
    fields: ReadonlyArray<PdfFieldValue>,
    stamps: ReadonlyArray<PdfStamp> = [],
  ): Promise<ArrayBuffer> {
    const out = await engine.editPdf(
      {
        documentId: "f",
        sources: [{ buffer: buffer.slice(0) }],
        edit: { tool: "fill", fields, stamps },
      },
      ctx,
    );
    return (out.parts[0] as { pdf: ArrayBuffer }).pdf;
  }

  it("readFormFields describes each kind of field", async () => {
    const buffer = await buildForm(ownState);
    const form = await read(buffer.slice(0));
    expect(decodeFormFieldsOutput(form)).toBe(form);
    expect(form.pages).toEqual([
      { width: 300, height: 400 },
      { width: 300, height: 400 },
    ]);
    const byName = new Map(form.fields.map((field) => [field.name, field]));
    // Ni botones ni firmas.
    expect([...byName.keys()].sort()).toEqual([
      "acepta",
      "codigo",
      "cosas",
      "detalle",
      "doble",
      "fijo",
      "intacto",
      "medio",
      "pais",
      "persona.nombre",
    ]);
    expect(byName.get("persona.nombre")).toMatchObject({
      kind: "text",
      values: ["Valor viejo secreto"],
    });
    const [widget] = byName.get("persona.nombre")?.widgets ?? [];
    // La caja incluye el borde del widget, de 1 pt.
    expect(widget?.pageIndex).toBe(0);
    expect(widget?.bbox.x).toBeCloseTo(9.5, 1);
    expect(widget?.bbox.y).toBeCloseTo(19.5, 1);
    expect(byName.get("detalle")).toMatchObject({ multiline: true, values: [] });
    expect(byName.get("codigo")).toMatchObject({ maxLength: 5 });
    expect(byName.get("acepta")).toMatchObject({ kind: "checkbox", values: [] });
    const medio = byName.get("medio");
    expect(medio).toMatchObject({ kind: "radio", options: ["correo", "teléfono"], values: [] });
    expect(medio?.widgets.map((w) => w.option)).toEqual(["correo", "teléfono"]);
    expect(byName.get("pais")).toMatchObject({
      kind: "dropdown",
      options: ["Argentina", "Uruguay"],
      values: ["Argentina"],
    });
    expect(byName.get("cosas")).toMatchObject({
      kind: "list",
      multiple: true,
      values: ["Silla"],
    });
    expect(byName.get("fijo")).toMatchObject({ readOnly: true });
    expect(byName.get("doble")?.widgets.map((w) => w.pageIndex)).toEqual([0, 1]);

    // Página girada y con la caja visible corrida: la caja es la de lo que se ve.
    const turned = await buildForm((doc) => {
      const [page] = doc.getPages();
      page?.setRotation(degrees(90));
      page?.setCropBox(5, 10, 280, 380);
    });
    const seen = await read(turned);
    expect(seen.pages[0]).toEqual({ width: 380, height: 280 });
    const box = seen.fields.find((field) => field.name === "persona.nombre")?.widgets[0]?.bbox;
    expect(box?.x).toBeCloseTo(360 - 10 - 0.5, 1);
    expect(box?.y).toBeCloseTo(10 - 5 - 0.5, 1);
    expect(box?.width).toBeCloseTo(21, 1);
    expect(box?.height).toBeCloseTo(181, 1);
    for (const rotation of [180, 270]) {
      const other = await read(
        await buildForm((doc) => doc.getPages()[0]?.setRotation(degrees(rotation))),
      );
      const first = other.fields.find((field) => field.name === "intacto")?.widgets[0]?.bbox;
      expect(first?.x).toBeGreaterThanOrEqual(0);
      expect(first?.y).toBeGreaterThanOrEqual(0);
    }

    // Sin formulario, o solo con XFA: lista vacía.
    const plain = await PDFDocument.create();
    plain.addPage([100, 100]);
    expect((await read((await plain.save()).slice().buffer)).fields).toEqual([]);
    plain.catalog.set(
      name("AcroForm"),
      plain.context.obj({ Fields: [], XFA: PDFString.of("<xdp/>") }),
    );
    expect((await read((await plain.save()).slice().buffer)).fields).toEqual([]);

    await expect(read(new TextEncoder().encode("no es un PDF").buffer)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "fields", reason: "open" },
    });
  });

  it("fill writes the values and leaves no fields", async () => {
    const buffer = await buildForm(ownState);
    const before = await PDFDocument.load(buffer);
    const untouched = decodeStream(
      before.context.lookup(
        ((widgetsOf(before, "intacto")[0]?.lookup(name("AP")) as PDFDict).get(name("N")) ??
          name("x")) as PDFName,
      ),
    );

    const pdf = await fill(buffer, [
      { name: "persona.nombre", values: ["Ana Inventada"] },
      // El mismo valor que ya tenía: se ve igual que antes.
      { name: "intacto", values: ["Sin tocar"] },
      {
        name: "detalle",
        values: ["Primer renglón\r\nSegundo renglón bastante más largo que la caja"],
      },
      { name: "codigo", values: ["AB12"] },
      { name: "acepta", values: ["on"] },
      { name: "medio", values: ["teléfono"] },
      { name: "pais", values: ["Uruguay"] },
      { name: "cosas", values: ["Mesa", "Lámpara"] },
      { name: "doble", values: ["Repetido"] },
    ]);

    const doc = await PDFDocument.load(pdf);
    expect(doc.catalog.has(name("AcroForm"))).toBe(false);
    for (const page of doc.getPages()) expect(page.node.Annots()?.size() ?? 0).toBe(0);
    const all = await everything(pdf);
    expect(all).not.toContain("Valor viejo secreto");
    expect(all).not.toContain("En dos hojas");

    const [first, second] = doc.getPages() as [PDFPage, PDFPage];
    const nombre = shownAt(first, "Ana Inventada");
    // Centrado en la caja de 20 pt, y adentro de ella.
    expect(nombre.y).toBeGreaterThan(363);
    expect(nombre.y).toBeLessThan(368);
    expect(nombre.x).toBeGreaterThanOrEqual(10);
    expect(shownAt(first, "No se cambia").size).toBeGreaterThan(0);
    expect(textsOf(first)).toEqual(expect.arrayContaining(["Sin tocar", "Enviar", "Repetido"]));
    expect(textsOf(second)).toEqual(["Repetido"]);
    expect(shownAt(second, "Repetido").x).toBeGreaterThanOrEqual(50);
    // La apariencia sin tocar es la misma de antes.
    expect(all).toContain(Buffer.from(untouched).toString("latin1"));

    const top = shownAt(first, "Primer renglón");
    expect(top.y).toBeGreaterThan(300);
    expect(top.y + top.size * 0.72).toBeLessThanOrEqual(320);
    const rest = drawingOf(first).texts.filter((shown) => shown.y < top.y && shown.y >= 250);
    expect(rest.map((shown) => shown.text).join(" ")).toContain("Segundo renglón");
    expect(rest.length).toBeGreaterThan(1);

    // Un carácter por casillero, a igual distancia.
    const cells = ["A", "B", "1", "2"].map((char) => shownAt(first, char));
    expect((cells[1]?.x ?? 0) - (cells[0]?.x ?? 0)).toBeGreaterThan(15);
    expect(cells.every((cell) => cell.x >= 10 && cell.x < 110)).toBe(true);
    expect(textsOf(first)).toEqual(expect.arrayContaining(["Uruguay", "Mesa", "Silla", "Lámpara"]));

    // Lo que no se tocó sigue igual cuando no se pide nada.
    const same = await PDFDocument.load(await fill(await buildForm(), []));
    const page = same.getPages()[0] as PDFPage;
    expect(textsOf(page)).toEqual(expect.arrayContaining(["Valor viejo secreto", "Argentina"]));

    // Sin apariencia guardada: lo que el campo tiene puesto se dibuja igual.
    const bare = await buildForm((target) => {
      const form = target.getForm();
      form.getCheckBox("acepta").check();
      form.getRadioGroup("medio").select("correo");
      for (const field of ["persona.nombre", "acepta", "medio"]) {
        for (const widget of widgetsOf(target, field)) widget.delete(name("AP"));
      }
    });
    const drawn = (await PDFDocument.load(await fill(bare, []))).getPages()[0] as PDFPage;
    expect(textsOf(drawn)).toContain("Valor viejo secreto");
    expect(drawingOf(drawn).ops).toEqual(expect.arrayContaining(["S", "c", "f"]));
    const unchecked = await fill(bare, [
      { name: "acepta", values: [] },
      { name: "medio", values: [] },
    ]);
    expect(
      drawingOf((await PDFDocument.load(unchecked)).getPages()[0] as PDFPage).ops,
    ).not.toContain("c");

    // `NeedAppearances`, tamaño automático, alineación, giro del widget y contraseña.
    const special = await buildForm((target) => {
      const form = target.getForm();
      const acro = form.acroForm.dict;
      acro.set(name("NeedAppearances"), target.context.obj(true));
      const nombre = form.getTextField("persona.nombre");
      nombre.acroField.dict.set(name("DA"), PDFString.of("1 0 0 rg /Helv 0 Tf"));
      nombre.acroField.dict.set(name("Q"), PDFNumber.of(2));
      nombre.enablePassword();
      const [widget] = widgetsOf(target, "intacto");
      widget?.set(name("MK"), target.context.obj({ R: 90, BG: [0.9], BC: [0, 0, 0, 1] }));
      widget?.set(name("Rect"), target.context.obj([200, 200, 220, 380]));
    });
    const result = await PDFDocument.load(await fill(special, []));
    const out = result.getPages()[0] as PDFPage;
    const password = shownAt(out, "*".repeat("Valor viejo secreto".length));
    expect(password.x).toBeGreaterThan(20);
    expect(password.size).toBe(12);
    expect(shownAt(out, "Sin tocar").dir).toEqual([0, 1]);

    // Una lista con más opciones de las que entran se ve desde la elegida.
    const long = await buildForm((target) => {
      const list = target.getForm().getOptionList("cosas");
      list.setOptions(Array.from({ length: 20 }, (_, i) => `Opción ${i}`));
    });
    const scrolled = await fill(long, [{ name: "cosas", values: ["Opción 17"] }]);
    const rows = textsOf((await PDFDocument.load(scrolled)).getPages()[0] as PDFPage);
    expect(rows).toContain("Opción 17");
    expect(rows).not.toContain("Opción 0");
  });

  /** Una página con casilleros armados a mano; cada apariencia lleva su marca. */
  async function handMade(
    widgets: (
      context: PDFDocument["context"],
      shape: (mark: string) => PDFRef,
    ) => ReadonlyArray<Record<string, unknown>>,
    layer?: (doc: PDFDocument, group: PDFRef) => void,
  ): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const page = doc.addPage([100, 100]);
    const shape = (mark: string): PDFRef =>
      context.register(
        context.flateStream(`/${mark} MP`, {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 9, 9],
        }),
      );
    const group = context.register(context.obj({ Type: "OCG", Name: PDFString.of("capa") }));
    layer?.(doc, group);
    const refs = widgets(context, shape).map((widget) =>
      context.register(
        context.obj({
          Type: "Annot",
          Subtype: "Widget",
          Rect: [0, 0, 9, 9],
          ...widget,
          ...(widget["OC"] === true ? { OC: group } : {}),
        } as Parameters<typeof context.obj>[0]),
      ),
    );
    page.node.set(name("Annots"), context.obj(refs));
    doc.catalog.set(name("AcroForm"), context.obj({ Fields: refs }));
    return (await doc.save()).slice().buffer;
  }

  /** Las marcas de las apariencias que quedaron en el archivo. */
  const stamped = async (pdf: ArrayBuffer): Promise<string[]> =>
    [...(await everything(pdf)).matchAll(/\/(\w+) MP/g)].map((match) => match[1] ?? "").sort();

  async function split(pdf: ArrayBuffer): Promise<ArrayBuffer> {
    const { parts } = await engine.editPdf(
      {
        documentId: "f",
        sources: [{ buffer: pdf.slice(0) }],
        edit: { tool: "split", split: { by: "every", count: 1 } },
      },
      ctx,
    );
    return parts[0]?.pdf as ArrayBuffer;
  }

  it("a field in a layer that is off is not stamped", async () => {
    const buffer = await handMade(
      (_, shape) => [
        { FT: "Tx", T: PDFString.of("a"), AP: { N: shape("visible") } },
        { FT: "Tx", T: PDFString.of("b"), AP: { N: shape("apagado") }, OC: true },
      ],
      (doc, group) => {
        doc.catalog.set(
          name("OCProperties"),
          doc.context.obj({ OCGs: [group], D: { OFF: [group] } }),
        );
      },
    );
    const merged = await engine.mergePdfs(
      { tool: "merge", documentId: "f", sources: [{ buffer: buffer.slice(0) }] },
      ctx,
    );

    for (const out of [merged.pdf, await split(buffer), await fill(buffer, [])]) {
      expect(await stamped(out)).toEqual(["visible"]);
    }
  });

  it("a checked box without AS keeps its mark", async () => {
    const buffer = await handMade((context, shape) => {
      const states = (on: string) => ({
        N: { Si: shape(`${on}marcada`), Off: shape(`${on}vacia`) },
      });
      // La primera hereda `V` de su padre; la segunda tiene uno que no está entre sus estados.
      const parent = context.register(context.obj({ FT: "Btn", V: "Si" }));
      return [
        { T: PDFString.of("a"), Parent: parent, AP: states("a") },
        { FT: "Btn", T: PDFString.of("b"), V: "Otro", AP: states("b") },
        // `V` escrito como texto, y un `AS` que no está entre los estados.
        { FT: "Btn", T: PDFString.of("c"), V: PDFString.of("Si"), AP: states("c") },
        { FT: "Btn", T: PDFString.of("d"), V: PDFHexString.fromText("Si"), AP: states("d") },
        { FT: "Btn", T: PDFString.of("e"), V: "Si", AS: "Perdido", AP: states("e") },
      ];
    });
    const merged = await engine.mergePdfs(
      { tool: "merge", documentId: "f", sources: [{ buffer: buffer.slice(0) }] },
      ctx,
    );

    expect(await stamped(merged.pdf)).toEqual([
      "amarcada",
      "bvacia",
      "cmarcada",
      "dmarcada",
      "evacia",
    ]);
  });

  it("boxes with one name and different values are options", async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const page = doc.addPage([100, 100]);
    const parent = context.nextRef();
    const state = (body: string) =>
      context.register(
        context.flateStream(body, { Type: "XObject", Subtype: "Form", BBox: [0, 0, 9, 9] }),
      );
    const boxAt = (group: PDFRef, on: string, x: number) =>
      context.register(
        context.obj({
          Type: "Annot",
          Subtype: "Widget",
          Parent: group,
          Rect: [x, 0, x + 9, 9],
          AS: "Off",
          AP: { N: { [on]: state(`% marcada-${on}`), Off: state("") } },
        }),
      );
    const kids = [boxAt(parent, "Si", 0), boxAt(parent, "No", 20)];
    context.assign(
      parent,
      context.obj({ FT: "Btn", T: PDFString.of("acepta"), Kids: kids, V: "Off" }),
    );
    // Con el mismo valor son la misma casilla repetida.
    const repeated = context.nextRef();
    const same = [boxAt(repeated, "Ok", 40), boxAt(repeated, "Ok", 60)];
    context.assign(
      repeated,
      context.obj({ FT: "Btn", T: PDFString.of("copia"), Kids: same, V: "Off" }),
    );
    page.node.set(name("Annots"), context.obj([...kids, ...same]));
    doc.catalog.set(name("AcroForm"), context.obj({ Fields: [parent, repeated] }));
    const buffer = (await doc.save()).slice().buffer;

    const form = await read(buffer.slice(0));

    // Dos campos separados con un nombre: lo elegido se informa aunque sea del segundo.
    const twice = await handMade((_, shape) =>
      ["Si", "No"].map((on) => ({
        FT: "Btn",
        T: PDFString.of("q"),
        V: on === "No" ? "No" : "Off",
        AP: { N: { [on]: shape(on), Off: shape("Off") } },
      })),
    );
    expect((await read(twice)).fields.map((field) => field.values)).toEqual([["No"]]);
    // Al aplanar, cada uno se dibuja con lo suyo: el valor del segundo no va en el primero.
    const texts = await handMade(() => [
      { FT: "Tx", T: PDFString.of("t") },
      { FT: "Tx", T: PDFString.of("t"), V: PDFString.of("valor"), Rect: [20, 20, 90, 40] },
    ]);
    const flat = await PDFDocument.load(await fill(texts, []));
    const drawn = parseContent(pageBytes(flat.getPage(0))).filter((op) => op.name === "Tj");
    expect(drawn).toHaveLength(1);

    expect(form.fields.map((field) => [field.name, field.kind, field.options])).toEqual([
      ["acepta", "radio", ["Si", "No"]],
      ["copia", "checkbox", undefined],
    ]);
    const inside = await everything(await fill(buffer, [{ name: "acepta", values: ["No"] }]));
    expect(inside).toContain("% marcada-No");
    expect(inside).not.toContain("% marcada-Si");
  });

  it("fill draws text, marks and a signature on a rotated page", async () => {
    const source = await PDFDocument.create();
    const page = source.addPage([300, 400]);
    page.setRotation(degrees(90));
    page.setCropBox(20, 30, 250, 350);
    const buffer = (await source.save()).slice().buffer;
    const signature = {
      bytes: transparentPng(),
      format: "png" as const,
      widthPx: 2,
      heightPx: 2,
    };

    const pdf = await fill(
      buffer,
      [],
      [
        {
          pageIndex: 0,
          bbox: { x: 40, y: 50, width: 100, height: 40 },
          kind: "text",
          text: "Uno\nDos",
          ...PLAIN,
        },
        { pageIndex: 0, bbox: { x: 40, y: 120, width: 20, height: 20 }, kind: "check" },
        { pageIndex: 0, bbox: { x: 80, y: 120, width: 20, height: 20 }, kind: "cross" },
        {
          pageIndex: 0,
          bbox: { x: 150, y: 100, width: 100, height: 40 },
          kind: "image",
          image: signature,
        },
      ],
    );

    const out = (await PDFDocument.load(pdf)).getPages()[0] as PDFPage;
    // Vista girada 90: x = 20 + vy, y = 30 + vx. La línea de base corre hacia arriba en el PDF.
    const uno = shownAt(out, "Uno");
    expect(uno.dir).toEqual([0, 1]);
    expect(uno.x).toBeCloseTo(20 + 50 + 9.5, 1);
    expect(uno.y).toBeCloseTo(30 + 40, 1);
    expect(shownAt(out, "Dos").x).toBeCloseTo(20 + 50 + 9.5 + 12, 1);
    const drawing = drawingOf(out);
    expect(drawing.ops.filter((op) => op === "S")).toHaveLength(2);
    expect(drawing.ops).toContain("image");
    // La imagen cuadrada entra entera y centrada en una caja de 100 por 40.
    const placed = drawing.matrices.at(-1) as Matrix;
    expect(Math.hypot(placed[0], placed[1])).toBeCloseTo(40, 1);
    expect(Math.hypot(placed[2], placed[3])).toBeCloseTo(40, 1);
    expect(placed[5]).toBeCloseTo(30 + 150 + 30, 1);
    // La transparencia viaja en su máscara.
    expect(await everything(pdf)).toContain("DeviceGray");

    for (const rotation of [0, 180, 270]) {
      page.setRotation(degrees(rotation));
      const turned = await fill(
        (await source.save()).slice().buffer,
        [],
        [
          {
            pageIndex: 0,
            bbox: { x: 10, y: 10, width: 50, height: 20 },
            kind: "text",
            text: "Ok",
            ...PLAIN,
          },
        ],
      );
      const [first] = (await PDFDocument.load(turned)).getPages();
      expect(shownAt(first as PDFPage, "Ok").dir).toEqual(
        rotation === 0 ? [1, 0] : rotation === 180 ? [-1, 0] : [0, -1],
      );
    }
  });

  async function blank(): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    return (await doc.save()).slice().buffer;
  }

  it("fill draws shapes, strokes and highlights with their color", async () => {
    const bbox = { x: 50, y: 100, width: 80, height: 40 };
    const at = { pageIndex: 0, bbox };
    const points = [
      { x: 0, y: 1 },
      { x: 1, y: 0 },
    ];
    const draw = async (stamp: PdfStamp): Promise<{ text: string; pdf: ArrayBuffer }> => {
      const pdf = await fill(await blank(), [], [stamp]);
      return { text: contentOf((await PDFDocument.load(pdf)).getPage(0)), pdf };
    };

    const highlight = await draw({ ...at, kind: "highlight", color: "#ffff00" });
    expect(highlight.text).toContain("1 0 0 1 50 260 cm");
    expect(highlight.text).toContain("1 1 0 rg");
    expect(highlight.text).toMatch(/\/GS[\w-]* gs/);
    expect(highlight.text).toContain("0 0 80 40 re");
    const inside = await everything(highlight.pdf);
    const state = (await PDFDocument.load(highlight.pdf)).context
      .enumerateIndirectObjects()
      .map(([, object]) => object.toString())
      .find((object) => object.includes("/Multiply"));
    expect(state).toContain("/ca 0.5");
    expect(inside).not.toContain("Helvetica");

    const rect = await draw({ ...at, kind: "rect", color: "#ff0000", lineWidth: 3 });
    expect(rect.text).toContain("1 0 0 RG");
    expect(rect.text).toContain("3 w");
    expect(rect.text).toContain("0 0 80 40 re\nS");
    expect(rect.text).not.toMatch(/\bf\b/);

    const round = await draw({ ...at, kind: "ellipse", color: "#0000ff", lineWidth: 2 });
    expect(round.text).toContain("0 0 1 RG");
    expect(round.text).toContain("80 20 m");
    expect(round.text.match(/ c$/gm)).toHaveLength(4);
    expect(round.text).not.toMatch(/\bf\b/);

    const line = await draw({ ...at, kind: "path", points, color: "#00ff00", lineWidth: 2 });
    expect(line.text).toContain("0 1 0 RG");
    expect(line.text).toContain("1 J");
    expect(line.text).toContain("1 j");
    expect(line.text).toContain("0 0 m\n80 40 l\nS");

    const arrow = await draw({
      ...at,
      kind: "path",
      // El último punto repetido: la punta sigue el último tramo con largo.
      points: [...points, { x: 1, y: 0 }],
      color: "#000000",
      lineWidth: 2,
      arrow: true,
    });
    const found = [...arrow.text.matchAll(/^(-?[\d.]+) (-?[\d.]+) m\n80 40 l\n(\S+) (\S+) l\nS/gm)];
    expect(found).toHaveLength(1);
    const [, ax, ay, bx, by] = (found[0] ?? []).map(Number);
    const heading = Math.atan2(40, 80);
    for (const [x, y, turn] of [
      [ax, ay, 0.5],
      [bx, by, -0.5],
    ] as ReadonlyArray<readonly [number, number, number]>) {
      // Dos trazos de 8 + 3 × 2 puntos, a 0,5 radianes.
      expect(x).toBeCloseTo(80 - 14 * Math.cos(heading + turn), 3);
      expect(y).toBeCloseTo(40 - 14 * Math.sin(heading + turn), 3);
    }

    // Con todos los puntos iguales no hay tramo, y no se dibuja punta.
    const still = await draw({
      ...at,
      kind: "path",
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
      color: "#000000",
      lineWidth: 1,
      arrow: true,
    });
    expect(still.text.match(/ m$/gm)).toHaveLength(1);
  });

  it("fill writes each text with its font, weight and color", async () => {
    const styles = [
      { font: "helvetica", bold: false, color: "#000000", base: "Helvetica" },
      { font: "helvetica", bold: true, color: "#ff0000", base: "Helvetica-Bold" },
      { font: "times", bold: false, color: "#00ff00", base: "Times-Roman" },
      { font: "times", bold: true, color: "#0000ff", base: "Times-Bold" },
      { font: "courier", bold: false, color: "#ffffff", base: "Courier" },
      { font: "courier", bold: true, color: "#ff00ff", base: "Courier-Bold" },
    ] as const;
    const stamps = styles.map(({ font, bold, color }, i): PdfStamp => ({
      pageIndex: 0,
      bbox: { x: 10, y: 20 + i * 40, width: 100, height: 30 },
      kind: "text",
      text: `n${i}`,
      font,
      bold,
      color,
      fontSize: 10 + i,
    }));
    const baseFonts = async (pdf: ArrayBuffer): Promise<string[]> =>
      (await PDFDocument.load(pdf)).context
        .enumerateIndirectObjects()
        .flatMap(([, object]) =>
          object instanceof PDFDict && object.has(name("BaseFont"))
            ? [String(object.lookup(name("BaseFont"))).slice(1)]
            : [],
        )
        .sort();

    const pdf = await fill(await blank(), [], stamps);

    const page = (await PDFDocument.load(pdf)).getPage(0);
    expect(drawingOf(page).texts.map((shown) => [shown.text, shown.size])).toEqual(
      styles.map((_, i) => [`n${i}`, 10 + i]),
    );
    const content = contentOf(page);
    for (const rgb of ["0 0 0", "1 0 0", "0 1 0", "0 0 1", "1 1 1", "1 0 1"]) {
      expect(content).toContain(`${rgb} rg`);
    }
    expect(await baseFonts(pdf)).toEqual(styles.map(({ base }) => base).sort());
    // Solo quedan las que se usan.
    const times = await fill(await blank(), [], [stamps[2] as PdfStamp]);
    expect(await baseFonts(times)).toEqual(["Times-Roman"]);
  });

  it("fill rejects a stamp with an invalid color, width or point", async () => {
    const at = { pageIndex: 0, bbox: { x: 1, y: 1, width: 10, height: 10 } };
    const text = { ...at, kind: "text", text: "a", ...PLAIN };
    const rect = { ...at, kind: "rect", color: "#000000", lineWidth: 1 };
    const ends = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ];
    const path = { ...at, kind: "path", color: "#000000", lineWidth: 1, points: ends };
    const bad: ReadonlyArray<object> = [
      { ...text, color: "black" },
      { ...text, font: "arial" },
      { ...text, bold: undefined },
      { ...at, kind: "highlight", color: "#fff" },
      { ...rect, color: "#gggggg" },
      { ...rect, lineWidth: 0 },
      { ...rect, kind: "ellipse", lineWidth: Number.POSITIVE_INFINITY },
      { ...path, lineWidth: -1 },
      { ...path, points: [ends[0]] },
      { ...path, points: [ends[0], { x: 1.1, y: 0 }] },
      { ...path, points: [ends[0], { x: 0, y: -0.1 }] },
      { ...path, points: [ends[0], {}] },
      { ...path, points: "no" },
    ];
    const buffer = await blank();
    for (const stamp of bad) {
      // El bueno va primero: no se escribe nada.
      await expect(
        fill(buffer, [], [rect, stamp] as ReadonlyArray<object> as ReadonlyArray<PdfStamp>),
      ).rejects.toBeInstanceOf(InvalidInputError);
    }
  });

  it("fill rejects a letter without a glyph before writing", async () => {
    const buffer = await buildForm();
    const font = {
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "fill", reason: "font" },
    };
    await expect(
      fill(buffer, [{ name: "persona.nombre", values: ["Ivan Ж"] }]),
    ).rejects.toMatchObject(font);
    const at = { pageIndex: 0, bbox: { x: 1, y: 1, width: 10, height: 10 } };
    await expect(
      fill(buffer, [], [{ ...at, kind: "text", text: "日本", ...PLAIN }]),
    ).rejects.toMatchObject(font);

    // Con `NeedAppearances` y un valor que no se puede escribir, queda la apariencia guardada.
    const stale = await buildForm(async (doc) => {
      const form = doc.getForm();
      form.acroForm.dict.set(name("NeedAppearances"), doc.context.obj(true));
      const embedded = await doc.embedFont(StandardFonts.Helvetica);
      form.updateFieldAppearances(embedded);
      form.getTextField("intacto").acroField.dict.set(name("V"), PDFString.of("x"));
      form
        .getTextField("persona.nombre")
        .acroField.dict.set(name("V"), doc.context.obj("Ж" as never));
    });
    await expect(fill(stale, [])).resolves.toBeInstanceOf(ArrayBuffer);

    const bad: ReadonlyArray<PdfFieldValue> = [
      { name: "no existe", values: ["a"] },
      { name: "fijo", values: ["a"] },
      { name: "pais", values: ["Chile"] },
      { name: "pais", values: ["Argentina", "Uruguay"] },
      { name: "codigo", values: ["123456"] },
      { name: "acepta", values: ["si"] },
      { name: "medio", values: ["fax"] },
    ];
    for (const field of bad) {
      await expect(fill(buffer, [field])).rejects.toBeInstanceOf(InvalidInputError);
    }
    const stamps = [
      { ...at, pageIndex: 9, kind: "check" },
      { ...at, bbox: { x: 0, y: 0, width: 0, height: 1 }, kind: "cross" },
      { ...at, kind: "text", text: "a", ...PLAIN, fontSize: 0 },
      { ...at, kind: "image", image: { bytes: new ArrayBuffer(0), format: "png" } },
      { ...at, kind: "rectangle" },
    ] as ReadonlyArray<object> as ReadonlyArray<PdfStamp>;
    for (const stamp of stamps) {
      await expect(fill(buffer, [], [stamp])).rejects.toBeInstanceOf(InvalidInputError);
    }
    await expect(
      fill(buffer, JSON.parse("null") as ReadonlyArray<PdfFieldValue>),
    ).rejects.toBeInstanceOf(InvalidInputError);
  });
});
