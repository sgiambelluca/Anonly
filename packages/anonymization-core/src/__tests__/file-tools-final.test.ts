/**
 * `IFileTools`: hacer buscable, comprimir, PDF/A y reparar (`Orchestrator.md`
 * §6.1, ADR-258 §9, paso 4). El Convert Engine corre de verdad; lo que es del
 * navegador, del PDF Engine y del OCR son dobles.
 */

import { inflateSync } from "node:zlib";

import { OcrPageFailedError } from "@anonly/ocr-engine";
import {
  EngineErrorCode,
  EngineEvents,
  EventChannel,
  InvalidInputError,
  type EncodedPageImage,
  type LayoutRun,
  type PageLayout,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import { LruCache } from "../cache.js";
import { FileTools } from "../file-tools.js";
import { PipelineOrchestrator } from "../orchestrator.js";

import { buildOle, openDocumentZip } from "./fixtures/source-format-fixtures.js";
import {
  createEncodedPageImage,
  createEngineConfig,
  createImportInput,
  createMockEngines,
  createMockLogger,
  createRealBus,
  wireHappyPathSpies,
} from "./fixtures/test-helpers.js";

const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  ),
);
const png = (): EncodedPageImage => ({
  bytes: PNG.slice().buffer,
  format: "png",
  widthPx: 1,
  heightPx: 1,
});

const bytesOf = (text: string): ArrayBuffer => Uint8Array.from(Buffer.from(text, "latin1")).buffer;

/** Un PDF mínimo, con una página por contenido. */
function buildPdf(contents: ReadonlyArray<string>): ArrayBuffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${contents.length} /Kids [ ${contents
      .map((_, i) => `${3 + i * 2} 0 R`)
      .join(" ")} ] >>`,
  ];
  contents.forEach((content, i) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${4 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  });
  let file = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return bytesOf(file);
}

/** Dos páginas sueltas, sin catálogo ni árbol. */
const broken = (): ArrayBuffer =>
  bytesOf(
    "%PDF-1.7\n3 0 obj\n<< /Type /Page /MediaBox [0 0 600 800] >>\nendobj\n" +
      "4 0 obj\n<< /Type /Page /MediaBox [0 0 600 800] >>\nendobj\n",
  );
/** Nada que la librería pueda rearmar. */
const unrecoverable = (): ArrayBuffer => bytesOf("%PDF-1.7\nbasura\n");

/** Una página con un casillero de texto. */
function formPdf(): ArrayBuffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [4 0 R] >>",
    "<< /Type /Annot /Subtype /Widget /FT /Tx /T (nombre) /V (antes) /Rect [10 700 210 720] /P 3 0 R >>",
  ];
  let file = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return bytesOf(file);
}

/** El archivo con sus flujos descomprimidos. */
function inflated(pdf: ArrayBuffer): string {
  const raw = Buffer.from(pdf);
  const text = raw.toString("latin1");
  let out = text;
  for (const match of text.matchAll(/stream\r?\n/g)) {
    const from = match.index + match[0].length;
    try {
      out += inflateSync(raw.subarray(from, text.indexOf("endstream", from))).toString("latin1");
    } catch {
      // No es Flate.
    }
  }
  return out;
}

const run = (text: string): LayoutRun => ({
  text,
  bbox: { x: 10, y: 20, width: 40, height: 10 },
  baseline: 28,
  angle: 0,
  fontSize: 10,
  fontName: "Sans",
  fontFamily: "sans",
  bold: false,
  italic: false,
  color: "#000000",
});

const layout = (pageIndex: number, over: Partial<PageLayout> = {}): PageLayout => ({
  pageIndex,
  width: 600,
  height: 800,
  runs: [],
  rules: [],
  fills: [],
  images: [],
  drawings: [],
  links: [],
  needsOcr: false,
  ...over,
});

async function setup() {
  const engines = createMockEngines();
  const context = {
    bus: createRealBus(),
    logger: createMockLogger(),
    cache: new LruCache(),
    config: createEngineConfig(),
    abortSignal: new AbortController().signal,
  };
  await engines.convert.init(context);
  const edit = vi.spyOn(engines.convert, "editPdf");
  const read = vi.spyOn(engines.pdf, "readLayout");
  const session = vi.spyOn(engines.ocr, "processSession").mockImplementation((requests) =>
    Promise.resolve(
      requests.map(({ documentId, pageIndex }) => ({
        documentId,
        pageIndex,
        words: [
          {
            confidence: 0.9,
            pageIndex,
            text: "leida",
            bbox: { x: 30, y: 40, width: 40, height: 10 },
            source: "ocr" as const,
          },
        ],
        confidence: 0.9,
        durationMs: 1,
      })),
    ),
  );
  vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  const rasterize = vi
    .spyOn(engines.render, "rasterizePage")
    .mockImplementation(() => Promise.resolve(createEncodedPageImage()));
  const files = new FileTools({ ...context, engines });
  const open = (fileId: string, buffer: ArrayBuffer, repair?: true) =>
    files.open({ fileId, name: "a.pdf", buffer, ...(repair === true ? { repair } : {}) });
  const inspect = (buffer: ArrayBuffer) =>
    engines.convert.inspectPdf(
      { tool: "inspect", documentId: "salida", buffer: buffer.slice(0) },
      context,
    );
  return { engines, files, open, inspect, edit, read, session, rasterize };
}

/** Una página con una foto y sin texto, para `inspect`. */
const SCAN = "q 600 0 0 800 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID a EI Q";

describe("IFileTools: buscable, comprimir, PDF/A y reparar", () => {
  it("files.run make-searchable reads only pages without text", async () => {
    const t = await setup();
    const opened = await t.open("a", buildPdf(["BT ET", SCAN, SCAN]));
    expect(opened.textlessPages).toBeGreaterThan(0);
    t.read.mockResolvedValue([
      layout(0, { runs: [run("ya está")] }),
      layout(1, { needsOcr: true }),
      layout(2, { needsOcr: true }),
    ]);
    const answer = t.session.getMockImplementation();
    t.session.mockImplementation(async (requests, produce, ctx) =>
      ((await answer?.(requests, produce, ctx)) ?? []).filter((output) => output.pageIndex === 1),
    );

    const result = await t.files.run({ kind: "make-searchable", fileIds: ["a"] });

    expect(t.session.mock.calls[0]?.[0].map((request) => request.pageIndex)).toEqual([1, 2]);
    expect(t.read.mock.calls[0]?.[0].images).toBe(false);
    expect(t.edit.mock.calls[0]?.[0].edit).toEqual({
      tool: "text-layer",
      pages: [
        { pageIndex: 1, words: [{ text: "leida", bbox: { x: 30, y: 40, width: 40, height: 10 } }] },
      ],
    });
    expect(result.failures).toEqual([]);
    expect(result.outputs[0]).toMatchObject({ extension: "pdf", unreadPages: [2] });
    expect((await t.inspect(result.outputs[0]?.bytes ?? new ArrayBuffer(0))).pageCount).toBe(3);

    // Lo corregido también se busca (ADR-273).
    await t.files.correctScan("a", [{ pageIndex: 1, wordIndex: 0, text: "leída" }]);
    await t.files.run({ kind: "make-searchable", fileIds: ["a"] });
    expect(t.edit.mock.calls[1]?.[0].edit).toMatchObject({
      pages: [{ pageIndex: 1, words: [{ text: "leída" }] }],
    });
  });

  it("a sideways scan keeps the rotation of its words in the text layer", async () => {
    const t = await setup();
    await t.open("a", buildPdf([SCAN]));
    t.read.mockResolvedValue([layout(0, { needsOcr: true })]);
    const bbox = { x: 100, y: 200, width: 12, height: 60, rotation: 90 as const };
    t.session.mockResolvedValue([
      {
        documentId: "a",
        pageIndex: 0,
        words: [{ text: "costado", bbox, pageIndex: 0, confidence: 0.9, source: "ocr" }],
        confidence: 0.9,
        durationMs: 1,
      },
    ]);

    await t.files.run({ kind: "make-searchable", fileIds: ["a"] });

    expect(t.edit.mock.calls[0]?.[0].edit).toEqual({
      tool: "text-layer",
      pages: [{ pageIndex: 0, words: [{ text: "costado", bbox }] }],
    });
  });

  it("a scan that cannot be read keeps the text it already had", async () => {
    const t = await setup();
    await t.open("a", buildPdf(["1 2 NOEXISTE"]));
    // Un sello de costado: `angle` va en el sentido del reloj, `rotation` al revés.
    t.read.mockResolvedValue([
      layout(0, {
        needsOcr: true,
        runs: [
          { ...run("sello"), angle: 270 },
          { ...run("pie"), angle: 90 },
          { ...run("torcido"), angle: 12 },
        ],
      }),
    ]);
    t.session.mockImplementation((_requests, _produce, ctx) => {
      ctx.bus.emit(EventChannel.Ocr, EngineEvents.OCR_PAGE_FAILED, {
        documentId: "a",
        pageIndex: 0,
        error: new OcrPageFailedError("a", 0, "ilegible").serialize(),
      });
      return Promise.resolve([]);
    });
    vi.spyOn(t.engines.convert, "recodeImage").mockResolvedValue(png());

    await t.files.run({ kind: "pdf-to-pdfa", fileIds: ["a"] });

    const edit = t.edit.mock.calls[0]?.[0].edit;
    const words = edit?.tool === "pdfa" ? edit.images[0]?.words : undefined;
    expect(words?.map((word) => [word.text, word.bbox.rotation])).toEqual([
      ["sello", 90],
      ["pie", 270],
      ["torcido", undefined],
    ]);
  });

  it("files.run make-searchable rejects a PDF that already has text", async () => {
    const t = await setup();
    await t.open("a", buildPdf([""]));

    await expect(t.files.run({ kind: "make-searchable", fileIds: ["a"] })).rejects.toThrow(
      InvalidInputError,
    );
  });

  it("files.run compress-pdf says when the PDF could not get smaller", async () => {
    const t = await setup();
    const original = buildPdf([""]);
    await t.open("a", original.slice(0));

    const result = await t.files.run({
      kind: "compress-pdf",
      fileIds: ["a"],
      level: { mode: "target", maxBytes: 10 },
    });

    expect(result.outputs).toEqual([
      expect.objectContaining({ alreadySmall: true, overLimit: true }),
    ]);
    expect(new Uint8Array(result.outputs[0]?.bytes ?? new ArrayBuffer(0))).toEqual(
      new Uint8Array(original),
    );
  });

  it("files.run pdf-to-pdfa draws only the pages that need it", async () => {
    const t = await setup();
    await t.open("a", buildPdf(["0 0 5 5 re f", "0 0 0 1 k 0 0 5 5 re f", "1 2 NOEXISTE"]));
    t.read.mockResolvedValue([
      layout(0, { runs: [run("uno")] }),
      layout(1, { runs: [run("dos")] }),
      layout(2, { needsOcr: true }),
    ]);
    const recode = vi.spyOn(t.engines.convert, "recodeImage").mockResolvedValue(png());

    const result = await t.files.run({ kind: "pdf-to-pdfa", fileIds: ["a"] });

    expect(result.failures).toEqual([]);
    expect(t.rasterize.mock.calls.map(([, pageIndex, scale]) => [pageIndex, scale])).toEqual([
      [1, 200 / 72],
      [2, 200 / 72],
    ]);
    expect(recode).toHaveBeenCalledTimes(2);
    expect(t.session.mock.calls[0]?.[0].map((request) => request.pageIndex)).toEqual([2]);
    expect(result.outputs[0]?.imagePages).toEqual([1, 2]);
    const text = inflated(result.outputs[0]?.bytes ?? new ArrayBuffer(0));
    expect(text).toContain("pdfaid");
    expect(text).not.toContain("NOEXISTE");
  });

  it("files.run pdf-to-pdfa draws nothing when every page can be archived", async () => {
    const t = await setup();
    await t.open("a", buildPdf(["0 0 5 5 re f"]));

    const result = await t.files.run({ kind: "pdf-to-pdfa", fileIds: ["a"] });

    expect(t.rasterize).not.toHaveBeenCalled();
    expect(t.read).not.toHaveBeenCalled();
    expect(result.outputs[0]).not.toHaveProperty("imagePages");
  });

  it("files.open repairs a damaged PDF and run returns it", async () => {
    const t = await setup();
    await expect(t.open("sin", broken())).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
    });

    const opened = await t.open("a", broken(), true);
    const result = await t.files.run({ kind: "repair-pdf", fileIds: ["a"] });

    expect(opened).toMatchObject({ pageCount: 2, repaired: { pages: 2 } });
    const bytes = result.outputs[0]?.bytes ?? new ArrayBuffer(0);
    expect((await t.inspect(bytes)).pageCount).toBe(2);
    // Lo retenido no se transfiere: se puede pedir otra vez.
    const again = await t.files.run({ kind: "repair-pdf", fileIds: ["a"] });
    expect(again.outputs[0]?.bytes.byteLength).toBe(bytes.byteLength);
  });

  it("files.open ignores repair for a PDF that opens, and repair-pdf rejects it", async () => {
    const t = await setup();

    const opened = await t.open("a", buildPdf([""]), true);

    expect(opened).not.toHaveProperty("repaired");
    await expect(t.files.run({ kind: "repair-pdf", fileIds: ["a"] })).rejects.toThrow(
      InvalidInputError,
    );
  });

  it("files.open rebuilds from drawn pages what the library cannot", async () => {
    const t = await setup();
    t.read.mockResolvedValue([
      layout(0, { runs: [run("uno")] }),
      layout(1),
      layout(2, { needsOcr: true }),
    ]);
    t.rasterize.mockImplementation((_id, pageIndex) =>
      pageIndex === 1
        ? Promise.reject(new Error("no se dibuja"))
        : Promise.resolve(createEncodedPageImage()),
    );
    const convert = vi
      .spyOn(t.engines.convert, "convertImage")
      .mockImplementation(() => Promise.resolve({ pdf: buildPdf([""]), pageCount: 1 }));

    const opened = await t.open("a", unrecoverable(), true);

    expect(opened).toMatchObject({ pageCount: 2, repaired: { pages: 2 } });
    expect(convert.mock.calls[0]?.[0].page).toEqual({
      page: "image",
      orientation: "auto",
      margin: 0,
    });
    const layer = t.edit.mock.calls[0]?.[0].edit;
    expect(layer?.tool === "text-layer" && layer.pages.map((page) => page.words.length)).toEqual([
      1, 1,
    ]);
    // Las cajas siguen a la hoja nueva, con el lado largo de una A4.
    const first = layer?.tool === "text-layer" ? layer.pages[0]?.words[0]?.bbox : undefined;
    expect(first?.x).toBeCloseTo((10 * 841.89) / 800);
  });

  it("files.open rejects a PDF with no page to recover and keeps nothing", async () => {
    const t = await setup();
    t.read.mockResolvedValue([layout(0)]);
    t.rasterize.mockRejectedValue(new Error("no se dibuja"));

    await expect(t.open("a", unrecoverable(), true)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "repair", reason: "open" },
    });
    t.read.mockRejectedValue(new Error("no abre"));
    await expect(t.open("a", unrecoverable(), true)).rejects.toMatchObject({
      details: { tool: "repair", reason: "open" },
    });
    // El mismo `fileId` queda libre.
    await expect(t.open("a", buildPdf([""]))).resolves.toMatchObject({ pageCount: 1 });
  });

  it("old Office formats open here and importDocument still rejects them", async () => {
    const t = await setup();
    const toPdfSpy = vi
      .spyOn(t.engines.convert, "officeToPdf")
      .mockImplementation(() => Promise.resolve({ pdf: buildPdf([""]), pageCount: 1 }));
    const update = vi
      .spyOn(t.engines.convert, "updateOffice")
      .mockImplementation(() =>
        Promise.resolve({ bytes: bytesOf("PK"), imagePages: [], unreadPages: [] }),
      );
    const word = buildOle(["WordDocument"]);
    const slides = await openDocumentZip("application/vnd.oasis.opendocument.presentation");

    await expect(t.open("doc", word.slice(0))).resolves.toEqual({
      fileId: "doc",
      sourceFormat: "doc",
    });
    await expect(t.open("odp", slides.slice(0))).resolves.toEqual({
      fileId: "odp",
      sourceFormat: "odp",
    });

    const updated = await t.files.run({ kind: "update-office", fileIds: ["doc", "odp"] });
    expect(updated.failures).toEqual([]);
    expect(updated.outputs.map((output) => output.extension)).toEqual(["docx", "pptx"]);
    expect(update.mock.calls.map(([input]) => input.sourceFormat)).toEqual(["doc", "odp"]);

    const office = {
      excelFit: "width" as const,
      wordComments: false,
      wordTrackedChanges: false,
      powerPointNotes: false,
    };
    const images = { page: "a4" as const, orientation: "auto" as const, margin: 0 as const };
    const pdfs = await t.files.run({ kind: "to-pdf", fileIds: ["doc"], office, images });
    expect(pdfs.outputs[0]?.extension).toBe("pdf");
    const merged = await t.files.run({
      kind: "merge-pdf",
      fileIds: ["doc", "odp"],
      office,
      images,
    });
    expect((await t.inspect(merged.outputs[0]?.bytes ?? new ArrayBuffer(0))).pageCount).toBe(2);
    expect(toPdfSpy.mock.calls.map(([input]) => input.sourceFormat)).toEqual(["doc", "doc", "odp"]);

    await t.open("pdf", buildPdf([""]));
    await expect(t.files.run({ kind: "update-office", fileIds: ["pdf"] })).rejects.toThrow(
      InvalidInputError,
    );
    await expect(t.files.run({ kind: "pdf-to-word", fileIds: ["doc"] })).rejects.toThrow(
      InvalidInputError,
    );

    for (const [buffer, reason] of [
      [word, "office-legacy"],
      [slides, "opendocument"],
    ] as const) {
      const bus = createRealBus();
      const engines = createMockEngines();
      wireHappyPathSpies(engines, bus);
      const orchestrator = new PipelineOrchestrator({
        bus,
        logger: createMockLogger(),
        cache: new LruCache(),
        config: createEngineConfig(),
        engines,
      });
      const failed = vi.fn();
      bus.on(EventChannel.Pipeline, EngineEvents.PIPELINE_FAILED, failed);

      await orchestrator.importDocument(createImportInput({ buffer }));

      expect(failed.mock.calls[0]?.[0]).toMatchObject({
        error: { code: EngineErrorCode.FORMAT_UNSUPPORTED, details: { reason } },
      });
    }
  });

  it("files.formFields and fill-pdf round trip", async () => {
    const t = await setup();
    const readForm = vi.spyOn(t.engines.convert, "readFormFields");
    await t.open("a", formPdf());

    const form = await t.files.formFields("a");
    expect(form.pages).toEqual([{ width: 600, height: 800 }]);
    expect(form.fields).toMatchObject([{ name: "nombre", kind: "text", values: ["antes"] }]);
    // Se guarda hasta `close`.
    await expect(t.files.formFields("a")).resolves.toBe(form);
    expect(readForm).toHaveBeenCalledTimes(1);

    const signature = png();
    const result = await t.files.run({
      kind: "fill-pdf",
      fileIds: ["a"],
      fields: [{ name: "nombre", values: ["despues"] }],
      stamps: [
        {
          pageIndex: 0,
          bbox: { x: 10, y: 10, width: 50, height: 20 },
          kind: "image",
          image: signature,
        },
      ],
    });

    expect(result.failures).toEqual([]);
    expect(result.outputs[0]).toMatchObject({ fileIds: ["a"], extension: "pdf" });
    // Quien pide conserva su imagen.
    expect(signature.bytes.byteLength).toBeGreaterThan(0);
    const bytes = result.outputs[0]?.bytes ?? new ArrayBuffer(0);
    expect(inflated(bytes)).not.toContain("/AcroForm");
    await t.open("salida", bytes.slice(0));
    await expect(t.files.formFields("salida")).resolves.toMatchObject({ fields: [] });

    await t.open("b", formPdf());
    await expect(
      t.files.run({ kind: "fill-pdf", fileIds: ["a", "b"], fields: [], stamps: [] }),
    ).rejects.toThrow(InvalidInputError);
    const running = t.files.run({ kind: "fill-pdf", fileIds: ["b"], fields: [], stamps: [] });
    await expect(t.files.formFields("b")).rejects.toThrow(InvalidInputError);
    await running;

    const closing = t.files.formFields("b");
    await t.files.close("b");
    await expect(closing).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await expect(t.files.formFields("b")).rejects.toThrow(InvalidInputError);
  });
});
