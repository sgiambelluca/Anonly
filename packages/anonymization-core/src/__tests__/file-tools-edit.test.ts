/**
 * `IFileTools`, las herramientas de páginas (`Orchestrator.md` §6.1, ADR-258 §9,
 * paso 3). El Convert Engine corre de verdad: cada PDF que sale se vuelve a
 * abrir con él, y sus objetos se leen descomprimidos.
 */

import { deflateSync, inflateSync } from "node:zlib";

import {
  EngineErrorCode,
  InvalidInputError,
  type FileToolProgress,
  type FileToolRequest,
  type PageLayout,
  type PdfNumbering,
  type PdfWatermark,
  type WorkerFactory,
  type WorkerInbound,
} from "@anonly/shared";
import { describe, expect, it, vi } from "vitest";

import { LruCache } from "../cache.js";
import { contentBoxes } from "../file-tools-edit.js";
import { FileTools } from "../file-tools.js";

import { PNG_BYTES } from "./fixtures/source-format-fixtures.js";
import {
  createEncodedPageImage,
  createEngineConfig,
  createFakeWorker,
  createMockEngines,
  createMockLogger,
  createRealBus,
} from "./fixtures/test-helpers.js";

/** Un PDF mínimo, con una página por texto: el texto va como comentario del contenido. */
function buildPdf(pages: ReadonlyArray<string>): ArrayBuffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [ ${pages
      .map((_, i) => `${3 + i * 2} 0 R`)
      .join(" ")} ] >>`,
  ];
  pages.forEach((text, i) => {
    const content = `% ${text}\n`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${4 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}endstream`,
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
  return new TextEncoder().encode(file).buffer;
}

/** Texto que no se comprime, para que una página pese. */
function noise(length: number, start: number): string {
  let seed = start;
  let out = "";
  for (let i = 0; i < length; i += 1) {
    seed = (seed * 48_271) % 2_147_483_647;
    out += String.fromCharCode(33 + (seed % 90));
  }
  return out;
}

/** El archivo con sus flujos descomprimidos (solo sirve sin cifrar). */
function inflated(pdf: ArrayBuffer): string {
  const raw = Buffer.from(pdf);
  const text = raw.toString("latin1");
  let out = text;
  for (const match of text.matchAll(/stream\r?\n/g)) {
    const from = match.index + match[0].length;
    const to = text.indexOf("endstream", from);
    try {
      out += inflateSync(raw.subarray(from, to)).toString("latin1");
    } catch {
      // No es Flate, o es el `endstream` de una palabra.
    }
  }
  return out;
}

async function setup(workerFactory?: WorkerFactory) {
  const engines = createMockEngines();
  const bus = createRealBus();
  const logger = createMockLogger();
  const config = createEngineConfig();
  const context = {
    bus,
    logger,
    cache: new LruCache(),
    config,
    abortSignal: new AbortController().signal,
  };
  await engines.convert.init(context);
  const edit = vi.spyOn(engines.convert, "editPdf");
  const layouts = vi.spyOn(engines.pdf, "readLayout");
  vi.spyOn(engines.render, "loadDocument").mockResolvedValue(undefined);
  vi.spyOn(engines.render, "unloadDocument").mockResolvedValue(undefined);
  const rasterize = vi
    .spyOn(engines.render, "rasterizePage")
    .mockImplementation(() => Promise.resolve(createEncodedPageImage()));
  const files = new FileTools({
    ...context,
    engines,
    ...(workerFactory !== undefined ? { workerFactory } : {}),
  });
  const open = (fileId: string, buffer: ArrayBuffer, password?: string) =>
    files.open({
      fileId,
      name: "a.pdf",
      buffer,
      ...(password !== undefined ? { password } : {}),
    });
  /** Abre el resultado de verdad. */
  const inspect = (buffer: ArrayBuffer, password?: string) =>
    engines.convert.inspectPdf(
      {
        tool: "inspect",
        documentId: "salida",
        buffer: buffer.slice(0),
        ...(password !== undefined ? { password } : {}),
      },
      context,
    );
  const locked = async (buffer: ArrayBuffer, password: string): Promise<ArrayBuffer> => {
    const { parts } = await engines.convert.editPdf(
      {
        documentId: "fuente",
        sources: [{ buffer: buffer.slice(0) }],
        edit: { tool: "protect", password, restrict: false },
      },
      context,
    );
    edit.mockClear();
    return (parts[0] as { pdf: ArrayBuffer }).pdf;
  };
  return { files, engines, edit, layouts, rasterize, open, inspect, locked };
}

const NUMBERING: PdfNumbering = {
  vertical: "bottom",
  horizontal: "center",
  margin: 28,
  template: "{n}",
  first: 1,
  facing: false,
  style: { font: "helvetica", fontSize: 10, color: "#000000" },
};

const textMark = (text: string): PdfWatermark => ({
  content: { kind: "text", text, color: "#808080" },
  direction: "diagonal",
  repeat: false,
  size: 0.8,
  opacity: 0.3,
  layer: "above",
});

const layout = (pageIndex: number, extra: Partial<PageLayout> = {}): PageLayout => ({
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
  ...extra,
});

describe("files, las páginas de un PDF (Orchestrator.md §6.1)", () => {
  it("files.run edits each PDF with its own password", async () => {
    const { files, edit, open, inspect, locked } = await setup();
    await open("a", await locked(buildPdf(["a1", "a2"]), "uno"), "uno");
    await open("b", await locked(buildPdf(["b1", "b2"]), "dos"), "dos");

    const requests: ReadonlyArray<FileToolRequest> = [
      { kind: "number-pages", fileIds: ["a", "b"], numbering: NUMBERING },
      { kind: "watermark-pdf", fileIds: ["a", "b"], watermark: textMark("COPIA") },
    ];
    for (const request of requests) {
      edit.mockClear();
      const progress: FileToolProgress[] = [];
      const result = await files.run(request, { onProgress: (p) => progress.push(p) });

      expect(result.failures).toEqual([]);
      expect(result.outputs.map((o) => [o.fileIds, o.extension])).toEqual([
        [["a"], "pdf"],
        [["b"], "pdf"],
      ]);
      expect(progress).toStrictEqual([
        { fileId: "a", done: 1, total: 2 },
        { fileId: "b", done: 2, total: 2 },
      ]);
      expect(edit.mock.calls.map(([input]) => input.sources[0]?.password)).toEqual(["uno", "dos"]);
      for (const [i, password] of ["uno", "dos"].entries()) {
        const bytes = result.outputs[i]?.bytes as ArrayBuffer;
        await expect(inspect(bytes, password)).resolves.toMatchObject({
          pageCount: 2,
          encrypted: true,
        });
        await expect(inspect(bytes)).rejects.toMatchObject({
          code: EngineErrorCode.PDF_PASSWORD_REQUIRED,
        });
      }
    }

    const relocked = await files.run({
      kind: "protect-pdf",
      fileIds: ["a"],
      password: "nueva",
      restrict: false,
    });
    await expect(
      inspect(relocked.outputs[0]?.bytes as ArrayBuffer, "nueva"),
    ).resolves.toBeDefined();
    const opened = await files.run({ kind: "unprotect-pdf", fileIds: ["a", "b"] });
    for (const output of opened.outputs) {
      await expect(inspect(output.bytes)).resolves.toMatchObject({ encrypted: false });
    }

    const split = await files.run({
      kind: "split-pdf",
      fileIds: ["a"],
      split: { by: "every", count: 1 },
    });
    expect(split.outputs.map((o) => o.part)).toEqual([
      { number: 1, total: 2 },
      { number: 2, total: 2 },
    ]);
    await expect(
      files.run({ kind: "split-pdf", fileIds: ["a", "b"], split: { by: "every", count: 1 } }),
    ).rejects.toBeInstanceOf(InvalidInputError);

    // La falla de uno no frena al otro.
    const failed = await files.run({
      kind: "watermark-pdf",
      fileIds: ["a", "b"],
      watermark: textMark("черновик"),
    });
    expect(failed.outputs).toEqual([]);
    expect(failed.failures.map((f) => [f.fileId, f.error.code])).toEqual([
      ["a", EngineErrorCode.PDF_TOOL_FAILED],
      ["b", EngineErrorCode.PDF_TOOL_FAILED],
    ]);
    await files.dispose();
  });

  it("files.run number-pages and watermark-pdf send their options to each file", async () => {
    const { files, edit, open } = await setup();
    await open("a", buildPdf(["a1", "a2"]));
    await open("b", buildPdf(["b1"]));
    // Un PNG RGB de 1 por 1: la marca se decodifica de verdad. El CRC no se comprueba.
    const chunk = (type: string, body: Uint8Array): Buffer => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      return Buffer.concat([size, Buffer.from(type), body, Buffer.alloc(4)]);
    };
    const png = Uint8Array.from(
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0)),
        chunk("IDAT", deflateSync(new Uint8Array(4))),
        chunk("IEND", new Uint8Array(0)),
      ]),
    ).buffer;
    const numbering: PdfNumbering = { ...NUMBERING, template: "{n} de {total}", pages: [1] };
    const watermark: PdfWatermark = {
      ...textMark(""),
      content: { kind: "image", image: { bytes: png, format: "png", widthPx: 1, heightPx: 1 } },
      layer: "below",
    };

    await files.run({ kind: "number-pages", fileIds: ["a", "b"], numbering });
    expect(edit.mock.calls.map(([input]) => input.edit)).toEqual([
      { tool: "number", numbering },
      { tool: "number", numbering },
    ]);

    edit.mockClear();
    const result = await files.run({ kind: "watermark-pdf", fileIds: ["a", "b"], watermark });
    expect(result.failures).toEqual([]);
    expect(edit.mock.calls.map(([input]) => input.edit)).toEqual([
      { tool: "watermark", watermark },
      { tool: "watermark", watermark },
    ]);
    // La imagen no se transfiere: se usa una vez por archivo y quien pide conserva la suya.
    expect(png.byteLength).toBeGreaterThan(0);
    await files.dispose();
  });

  it("files.run arrange-pages sends the sources in order", async () => {
    const { files, edit, open, inspect } = await setup();
    await open("a", buildPdf(["a1", "a2"]));
    await open("b", buildPdf(["b1"]));

    const progress: FileToolProgress[] = [];
    const result = await files.run(
      {
        kind: "arrange-pages",
        fileIds: ["a", "b"],
        pages: [
          { fileId: "b", pageIndex: 0, rotation: 90 },
          { fileId: "a", pageIndex: 1, rotation: 0 },
          { fileId: "a", pageIndex: 0, rotation: 0 },
        ],
      },
      { onProgress: (p) => progress.push(p) },
    );

    expect(edit).toHaveBeenCalledTimes(1);
    const [input] = edit.mock.calls[0] ?? [];
    expect(input?.sources.map((s) => inflated(s.buffer).includes("% b1"))).toEqual([false, true]);
    expect(input?.edit).toEqual({
      tool: "arrange",
      pages: [
        { source: 1, pageIndex: 0, rotation: 90 },
        { source: 0, pageIndex: 1, rotation: 0 },
        { source: 0, pageIndex: 0, rotation: 0 },
      ],
    });
    expect(result.outputs.map((o) => o.fileIds)).toEqual([["a", "b"]]);
    expect(progress).toStrictEqual([{ fileId: "a", done: 1, total: 1 }]);
    const bytes = result.outputs[0]?.bytes as ArrayBuffer;
    await expect(inspect(bytes)).resolves.toMatchObject({ pageCount: 3 });
    const inside = inflated(bytes);
    expect(inside.indexOf("% b1")).toBeLessThan(inside.indexOf("% a2"));
    expect(inside.indexOf("% a2")).toBeLessThan(inside.indexOf("% a1"));

    for (const page of [
      { fileId: "c", pageIndex: 0, rotation: 0 as const },
      { fileId: "b", pageIndex: 1, rotation: 0 as const },
    ]) {
      await expect(
        files.run({ kind: "arrange-pages", fileIds: ["a", "b"], pages: [page] }),
      ).rejects.toBeInstanceOf(InvalidInputError);
    }
    expect(edit).toHaveBeenCalledTimes(1);
    await files.dispose();
  });

  it("files.cropBoxes shares one size and run reuses it", async () => {
    // Las páginas del mismo tamaño comparten la unión de su contenido, más 14 pt.
    const at = (x: number, y: number) => ({ bbox: { x, y, width: 50, height: 20 }, color: "#000" });
    expect(
      contentBoxes([
        layout(0, { fills: [at(100, 100)] }),
        layout(1, { fills: [at(200, 400)] }),
        layout(2),
        layout(3, { width: 300, fills: [at(5, 5)] }),
        // La foto de una hoja escaneada: ni se recorta ni agranda a las demás.
        layout(4, {
          images: [
            { bbox: { x: 0, y: 0, width: 600, height: 800 }, image: createEncodedPageImage() },
          ],
        }),
      ]),
    ).toEqual([
      { x: 86, y: 86, width: 178, height: 348 },
      { x: 86, y: 86, width: 178, height: 348 },
      { x: 0, y: 0, width: 600, height: 800 },
      { x: 0, y: 0, width: 69, height: 39 },
      { x: 0, y: 0, width: 600, height: 800 },
    ]);

    const { files, edit, layouts, open } = await setup();
    await open("a", buildPdf(["a1", "a2", "a3"]));

    layouts.mockResolvedValue([layout(0, { fills: [at(100, 100)] })]);
    await expect(files.cropBoxes("a", { mode: "content" })).resolves.toEqual([
      { bbox: { x: 86, y: 86, width: 78, height: 48 }, width: 600, height: 800 },
    ]);
    expect(layouts.mock.calls[0]?.[0].images).toBe(true);

    layouts.mockResolvedValue([layout(0), layout(1), layout(2, { width: 100 })]);

    const crops = await files.cropBoxes("a", { mode: "margin", points: 30 });
    const boxes = crops.map(({ bbox }) => bbox);
    expect(crops.map(({ width, height }) => [width, height])).toEqual([
      [600, 800],
      [600, 800],
      [100, 800],
    ]);

    expect(boxes).toEqual([
      { x: 30, y: 30, width: 540, height: 740 },
      { x: 30, y: 30, width: 540, height: 740 },
      // Angosta: con 30 pt de cada lado quedan 40 de 100.
      { x: 30, y: 30, width: 40, height: 740 },
    ]);
    await expect(files.cropBoxes("a", { mode: "margin", points: 45 })).resolves.toMatchObject([
      {},
      {},
      { bbox: { x: 0, width: 100 } },
    ]);
    layouts.mockClear();

    const result = await files.run({
      kind: "crop-pages",
      fileIds: ["a"],
      crop: { mode: "margin", points: 30 },
    });

    expect(layouts).not.toHaveBeenCalled();
    expect(edit.mock.calls[0]?.[0].edit).toEqual({ tool: "crop", boxes });
    expect(inflated(result.outputs[0]?.bytes as ArrayBuffer)).toMatch(
      /\/CropBox \[ 30 30 570 770 \]/,
    );
    await expect(files.cropBoxes("a", { mode: "margin", points: -1 })).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    await files.dispose();
  });

  it("files.splitPoints returns the cuts that run applies", async () => {
    const { files, open, inspect, locked } = await setup();
    const source = buildPdf([noise(3000, 3), noise(3000, 5), noise(100, 7), noise(3000, 11)]);
    await open("a", await locked(source, "uno"), "uno");
    await open("img", PNG_BYTES.slice(0));
    const maxBytes = 6500;

    const cuts = await files.splitPoints("a", maxBytes);
    expect(cuts.length).toBeGreaterThan(0);

    const pending = files.run({
      kind: "split-pdf",
      fileIds: ["a"],
      split: { by: "size", maxBytes },
    });
    await expect(files.splitPoints("a", maxBytes)).rejects.toBeInstanceOf(InvalidInputError);
    await expect(files.cropBoxes("a", { mode: "margin", points: 1 })).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    const result = await pending;

    const counts: number[] = [];
    for (const output of result.outputs) {
      counts.push((await inspect(output.bytes, "uno")).pageCount);
      expect(output.bytes.byteLength).toBeLessThanOrEqual(maxBytes);
    }
    expect(counts.map((_, i) => counts.slice(0, i + 1).reduce((a, b) => a + b, 0))).toEqual([
      ...cuts,
      4,
    ]);

    const over = await files.run({
      kind: "split-pdf",
      fileIds: ["a"],
      split: { by: "size", maxBytes: 200 },
    });
    expect(over.outputs.map((o) => o.overLimit)).toEqual([true, true, true, true]);

    for (const call of [files.splitPoints("a", 0), files.splitPoints("img", maxBytes)]) {
      await expect(call).rejects.toBeInstanceOf(InvalidInputError);
    }
    await files.dispose();
  });

  it("files.run pdf-to-images reports each page", async () => {
    const { files, engines, rasterize, open } = await setup();
    const recode = vi
      .spyOn(engines.convert, "recodeImage")
      .mockImplementation(({ image }) =>
        Promise.resolve({ ...image, bytes: new Uint8Array([0xff, 0xd8]).buffer, format: "jpeg" }),
      );
    await open("a", buildPdf(["a1", "a2"]));
    await open("b", buildPdf(["b1"]));

    const progress: FileToolProgress[] = [];
    const jpg = await files.run(
      { kind: "pdf-to-images", fileIds: ["a", "b"], format: "jpeg" },
      { onProgress: (p) => progress.push(p) },
    );

    expect(progress).toStrictEqual([
      { fileId: "a", pages: { done: 1, total: 2 }, done: 0, total: 2 },
      { fileId: "a", pages: { done: 2, total: 2 }, done: 0, total: 2 },
      { fileId: "a", done: 1, total: 2 },
      { fileId: "b", pages: { done: 1, total: 1 }, done: 1, total: 2 },
      { fileId: "b", done: 2, total: 2 },
    ]);
    expect(rasterize.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([
      ["a", 0, 200 / 72],
      ["a", 1, 200 / 72],
      ["b", 0, 200 / 72],
    ]);
    expect(recode).toHaveBeenCalledTimes(3);
    expect(jpg.outputs.map((o) => [o.fileIds, o.extension, o.part])).toEqual([
      [["a"], "jpg", { number: 1, total: 2 }],
      [["a"], "jpg", { number: 2, total: 2 }],
      [["b"], "jpg", { number: 1, total: 1 }],
    ]);
    expect(new Uint8Array(jpg.outputs[0]?.bytes as ArrayBuffer)).toEqual(
      new Uint8Array([0xff, 0xd8]),
    );

    recode.mockClear();
    const png = await files.run({ kind: "pdf-to-images", fileIds: ["b"], format: "png" });
    expect(recode).not.toHaveBeenCalled();
    expect(png.outputs.map((o) => o.extension)).toEqual(["png"]);

    // Con una página que falla no salen las otras de ese archivo.
    rasterize.mockImplementationOnce(() => Promise.resolve(createEncodedPageImage()));
    rasterize.mockImplementationOnce(() => Promise.reject(new Error("sin memoria")));
    const failed = await files.run({ kind: "pdf-to-images", fileIds: ["a"], format: "png" });
    expect(failed.outputs).toEqual([]);
    expect(failed.failures.map((f) => f.fileId)).toEqual(["a"]);

    const cancel = new AbortController();
    await expect(
      files.run(
        { kind: "pdf-to-images", fileIds: ["a"], format: "png" },
        { signal: cancel.signal, onProgress: () => cancel.abort() },
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
    await files.dispose();
  });

  it("files.run rejects unprotecting an open PDF", async () => {
    // Por el transporte: el pedido no llega al worker.
    const runs: string[] = [];
    const factory: WorkerFactory = () => {
      const worker = createFakeWorker();
      worker.postMessage.mockImplementation((raw) => {
        const message = raw as WorkerInbound;
        if (message.type !== "RUN") return;
        runs.push(message.jobType);
        const result = {
          pageCount: 1,
          signed: false,
          encrypted: false,
          textlessPages: 0,
          hiddenTextPages: 0,
        };
        queueMicrotask(() =>
          worker.emitMessage({ type: "COMPLETED", jobId: message.jobId, result }),
        );
      });
      return worker;
    };
    const { files, open } = await setup(factory);
    await open("a", buildPdf(["a1"]));

    await expect(files.run({ kind: "unprotect-pdf", fileIds: ["a"] })).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    expect(runs).toEqual(["pdf-tool"]);
    await files.dispose();
  });
});

describe("files, limpiar y extraer (Orchestrator.md §6.1)", () => {
  it("files.run extract-images falls back to the page reader", async () => {
    const { files, engines, layouts, open } = await setup();
    const picture = (tag: number, side = 20) => ({
      bytes: new Uint8Array([tag]).buffer,
      format: "png" as const,
      widthPx: side,
      heightPx: side,
    });
    const extract = vi.spyOn(engines.convert, "extractImages").mockResolvedValue({
      images: [{ ...picture(1), format: "jpeg" }, picture(2)],
      complete: true,
    });
    const box = { x: 0, y: 0, width: 10, height: 10 };
    const at = (image: ReturnType<typeof picture>) => ({ bbox: box, image });
    layouts.mockResolvedValue([
      layout(0, { images: [at(picture(7)), at(picture(8, 15))] }),
      layout(1, { images: [at(picture(7)), at(picture(9))] }),
    ]);
    await open("a", buildPdf(["a1"]));

    const direct = await files.run({ kind: "extract-images", fileIds: ["a"] });

    expect(layouts).not.toHaveBeenCalled();
    expect(direct.outputs.map((o) => [o.extension, o.part])).toEqual([
      ["jpg", { number: 1, total: 2 }],
      ["png", { number: 2, total: 2 }],
    ]);

    // Con una que no sale tal cual, se descartan esas y van todas las de la lectura.
    extract.mockResolvedValue({ images: [picture(2)], complete: false });
    const fallback = await files.run({ kind: "extract-images", fileIds: ["a"] });

    expect(layouts.mock.calls[0]?.[0].images).toBe(true);
    expect(fallback.outputs.map((o) => new Uint8Array(o.bytes)[0])).toEqual([7, 9]);

    layouts.mockResolvedValue([layout(0)]);
    const none = await files.run({ kind: "extract-images", fileIds: ["a"] });
    expect(none.outputs).toEqual([]);
    expect(none.failures[0]?.error.details).toEqual({ tool: "extract", reason: "no-images" });
    await files.dispose();
  });

  it("cleans each PDF and passes the image page to to-pdf", async () => {
    const { files, engines, edit, open } = await setup();
    const convert = vi
      .spyOn(engines.convert, "convertImage")
      .mockResolvedValue({ pdf: buildPdf(["i"]), pageCount: 1 });
    await expect(open("a", buildPdf(["a1"]))).resolves.toMatchObject({
      textlessPages: 0,
      hiddenTextPages: 0,
    });
    await open("img", PNG_BYTES.slice(0));

    const cleaned = await files.run({
      kind: "clean-pdf",
      fileIds: ["a"],
      removeHiddenText: true,
    });

    expect(cleaned.outputs.map((o) => [o.fileIds, o.extension])).toEqual([[["a"], "pdf"]]);
    expect(edit.mock.calls[0]?.[0].edit).toEqual({ tool: "clean", removeHiddenText: true });

    const images = { page: "a4", orientation: "auto", margin: 18 } as const;
    const office = {
      wordComments: false,
      wordTrackedChanges: false,
      excelFit: "none",
      powerPointNotes: false,
    } as const;
    await files.run({ kind: "to-pdf", fileIds: ["img"], office, images });
    expect(convert.mock.calls[0]?.[0].page).toEqual(images);
    await files.dispose();
  });
});

describe("files, cambiar el formato de una imagen (Orchestrator.md §6.1)", () => {
  it("files.run convert-images gives one file per page and only takes images", async () => {
    const { files, engines, open } = await setup();
    const image = { bytes: new ArrayBuffer(1), format: "jpeg" as const, widthPx: 1, heightPx: 1 };
    const recode = vi.spyOn(engines.convert, "recodeFile").mockResolvedValue([image, image]);
    await open("img", PNG_BYTES.slice(0));
    await open("a", buildPdf(["a1"]));

    const two = await files.run({ kind: "convert-images", fileIds: ["img"], format: "jpeg" });

    expect(recode.mock.calls[0]?.[0]).toMatchObject({ sourceFormat: "png", format: "jpeg" });
    expect(two.outputs.map((o) => [o.extension, o.part])).toEqual([
      ["jpg", { number: 1, total: 2 }],
      ["jpg", { number: 2, total: 2 }],
    ]);
    recode.mockResolvedValue([{ ...image, format: "png" }]);
    const one = await files.run({ kind: "convert-images", fileIds: ["img"], format: "png" });
    expect(one.outputs).toEqual([{ fileIds: ["img"], extension: "png", bytes: image.bytes }]);
    await expect(
      files.run({ kind: "convert-images", fileIds: ["a"], format: "png" }),
    ).rejects.toThrow("Solo una imagen");
    await files.dispose();
  });
});
