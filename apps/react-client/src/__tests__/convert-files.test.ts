import {
  CancelledError,
  EngineError,
  EngineErrorCode,
  type FileToolRequest,
  type FileToolResult,
  type FileToolRunOptions,
  type IFileTools,
  type OpenFileInput,
  type OpenedFile,
} from "@anonly/anonymization-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const files = {
  open: vi.fn<IFileTools["open"]>(),
  pageThumbnail: vi.fn<IFileTools["pageThumbnail"]>(),
  run: vi.fn<IFileTools["run"]>(),
  close: vi.fn<IFileTools["close"]>(),
};
const applyDeferredSettings = vi.fn();

vi.mock("../core-adapter/index.js", () => ({
  getCoreWhenReady: () => Promise.resolve({ files }),
}));
vi.mock("../core-adapter/documentQueue.js", () => ({
  applyDeferredSettings: () => {
    applyDeferredSettings();
  },
}));

const {
  addFiles,
  cancelRun,
  chooseAction,
  clearFiles,
  closeConvertScreen,
  moveFile,
  openConvertScreen,
  removeFile,
  runAction,
  submitFilePassword,
} = await import("../core-adapter/fileTools.js");
const { useConvertStore } = await import("../store/convert.store.js");

function engineError(code: EngineErrorCode, details: Record<string, unknown> = {}): EngineError {
  return EngineError.deserialize({
    code,
    engineId: "core",
    message: "interno",
    retryable: false,
    details,
  });
}

function openAsNamed(input: OpenFileInput): Promise<OpenedFile> {
  return Promise.resolve(
    input.name.endsWith(".pdf")
      ? { fileId: input.fileId, sourceFormat: "pdf", pageCount: 3 }
      : { fileId: input.fileId, sourceFormat: "docx" },
  );
}

const file = (name: string) => new File(["contenido"], name);
const state = () => useConvertStore.getState();
const names = () => state().files.map((entry) => entry.name);

beforeEach(() => {
  vi.clearAllMocks();
  clearFiles();
  vi.clearAllMocks();
  files.close.mockResolvedValue();
  files.open.mockImplementation(openAsNamed);
  openConvertScreen();
});

describe("abrir archivos en «Convertir archivos» (ADR-257)", () => {
  it("los abre de a uno, en orden", async () => {
    let active = 0;
    files.open.mockImplementation(async (input) => {
      active += 1;
      expect(active).toBe(1);
      const result = await openAsNamed(input);
      active -= 1;
      return result;
    });
    await addFiles([file("a.docx"), file("b.pdf")]);
    expect(files.open.mock.calls.map(([input]) => input.name)).toEqual(["a.docx", "b.pdf"]);
    expect(state().files.map((entry) => entry.opened?.sourceFormat)).toEqual(["docx", "pdf"]);
    expect(state().openingId).toBeNull();
  });

  it("el único archivo que no se abre deja su motivo en la zona de carga", async () => {
    files.open.mockRejectedValueOnce(
      engineError(EngineErrorCode.FORMAT_UNSUPPORTED, { reason: "heic" }),
    );
    await addFiles([file("foto.heic")]);
    expect(state().files).toEqual([]);
    expect(state().loadError).toMatchObject({ fileName: "foto.heic", title: "Es una foto HEIC" });
  });

  it("con varios, el que falla lo dice en su fila y los demás siguen", async () => {
    files.open.mockRejectedValueOnce(engineError(EngineErrorCode.PDF_INVALID));
    await addFiles([file("roto.pdf"), file("b.pdf")]);
    expect(state().files.map((entry) => [entry.failure !== null, entry.opened !== null])).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  it("pide la contraseña hasta que sirve y no la guarda", async () => {
    files.open
      .mockRejectedValueOnce(
        engineError(EngineErrorCode.PDF_PASSWORD_REQUIRED, { incorrect: false }),
      )
      .mockRejectedValueOnce(
        engineError(EngineErrorCode.PDF_PASSWORD_REQUIRED, { incorrect: true }),
      );
    const done = addFiles([file("a.pdf")]);
    await vi.waitFor(() => expect(state().asking?.wrong).toBe(false));
    submitFilePassword("mala");
    await vi.waitFor(() => expect(state().asking?.wrong).toBe(true));
    submitFilePassword("buena");
    await done;
    expect(files.open.mock.calls.map(([input]) => input.password)).toEqual([
      undefined,
      "mala",
      "buena",
    ]);
    expect(state().asking).toBeNull();
    expect(JSON.stringify(state())).not.toMatch(/mala|buena/);
  });

  it("sin contraseña, el archivo no se agrega y los demás se abren", async () => {
    files.open.mockRejectedValueOnce(engineError(EngineErrorCode.OFFICE_PASSWORD_REQUIRED));
    const done = addFiles([file("a.docx"), file("b.docx")]);
    await vi.waitFor(() => expect(state().asking).not.toBeNull());
    submitFilePassword(null);
    await done;
    expect(names()).toEqual(["b.docx"]);
  });

  it("salir mientras se abre suelta el archivo que termina después", async () => {
    let finish: (() => void) | undefined;
    files.open.mockImplementationOnce(
      (input) =>
        new Promise((resolve) => {
          finish = () => resolve({ fileId: input.fileId, sourceFormat: "docx" });
        }),
    );
    const done = addFiles([file("a.docx"), file("b.docx")]);
    await vi.waitFor(() => expect(finish).toBeDefined());
    const id = state().files[0]!.id;
    closeConvertScreen();
    finish?.();
    await done;
    // Una vez al salir y otra cuando termina de abrirse, ya sin nadie que lo use.
    await vi.waitFor(() =>
      expect(files.close.mock.calls.filter(([closed]) => closed === id)).toHaveLength(2),
    );
    expect(files.open).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ open: false, files: [] });
  });
});

describe("la lista de «Convertir archivos»", () => {
  it("quitar y mover cambian la lista y sueltan lo quitado", async () => {
    await addFiles([file("a.pdf"), file("b.pdf"), file("c.pdf")]);
    const [a, b, c] = state().files;
    moveFile(c!.id, a!.id);
    expect(names()).toEqual(["c.pdf", "a.pdf", "b.pdf"]);
    removeFile(b!.id);
    await vi.waitFor(() => expect(files.close).toHaveBeenCalledWith(b!.id));
    expect(names()).toEqual(["c.pdf", "a.pdf"]);
  });

  it("al quedar vacía aplica los ajustes que esperaban", async () => {
    await addFiles([file("a.pdf")]);
    removeFile(state().files[0]!.id);
    expect(applyDeferredSettings).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ open: true, files: [], action: null });
  });
});

describe("convertir (ADR-257 §3)", () => {
  function runWith(
    script: (request: FileToolRequest, options?: FileToolRunOptions) => Promise<FileToolResult>,
  ): void {
    files.run.mockImplementation(script);
  }

  it("manda los archivos en el orden de la lista y marca el avance", async () => {
    await addFiles([file("a.docx"), file("b.docx")]);
    const ids = state().files.map((entry) => entry.id);
    const seen: number[] = [];
    runWith((request, options) => {
      request.fileIds.forEach((fileId, index) => {
        options?.onProgress?.({ fileId, done: index + 1, total: 2 });
        seen.push(state().finished.length);
      });
      return Promise.resolve({
        outputs: request.fileIds.map((id) => ({
          fileIds: [id],
          extension: "pdf",
          bytes: new ArrayBuffer(1),
        })),
        failures: [],
      });
    });
    await runAction("to-pdf");
    expect(files.run.mock.calls[0]?.[0]).toEqual({
      kind: "to-pdf",
      fileIds: ids,
      office: state().office,
    });
    expect(seen).toEqual([1, 2]);
    expect(state()).toMatchObject({ phase: "done" });
    expect(state().outputs).toHaveLength(2);
  });

  it("pide cada conversión de PDF con lo suyo", async () => {
    await addFiles([file("a.pdf")]);
    const fileIds = state().files.map((entry) => entry.id);
    runWith(() => Promise.resolve({ outputs: [], failures: [] }));
    await runAction("pdf-to-word");
    useConvertStore.setState({ excelSheets: "single" });
    await runAction("pdf-to-excel");
    expect(files.run.mock.calls.map(([request]) => request)).toEqual([
      { kind: "pdf-to-word", fileIds },
      { kind: "pdf-to-excel", fileIds, sheets: "single" },
    ]);
  });

  it("muestra cuánto se leyó de un escaneo sin dar el archivo por terminado", async () => {
    await addFiles([file("a.pdf"), file("b.pdf")]);
    const [a] = state().files;
    runWith((_request, options) => {
      const reading = { done: 2, total: 5 };
      options?.onProgress?.({ fileId: a!.id, reading, done: 0, total: 2 });
      expect(state()).toMatchObject({ reading, finished: [] });
      options?.onProgress?.({ fileId: a!.id, done: 1, total: 2 });
      expect(state()).toMatchObject({ reading: null, finished: [a!.id] });
      return Promise.resolve({ outputs: [], failures: [] });
    });
    await runAction("pdf-to-text");
    expect(files.run).toHaveBeenCalledTimes(1);
  });

  it("muestra el motivo de la falla y lo limpia al volver a intentar", async () => {
    await addFiles([file("a.docx"), file("b.docx")]);
    const [a] = state().files;
    runWith((_request, options) => {
      options?.onProgress?.({ fileId: a!.id, failed: true, done: 1, total: 2 });
      expect(state().files[0]?.failure).toBe("No se pudo convertir.");
      return Promise.resolve({
        outputs: [],
        failures: [{ fileId: a!.id, error: engineError(EngineErrorCode.OFFICE_CONVERT_FAILED) }],
      });
    });
    await runAction("merge-pdf");
    expect(state().files[0]?.failure).toContain("este Word");
    // Volver al detalle deja la marca, para saber cuál quitar.
    chooseAction("merge-pdf");
    expect(state().files[0]?.failure).toContain("este Word");
    runWith(() => {
      expect(state().files[0]?.failure).toBeNull();
      return Promise.resolve({ outputs: [], failures: [] });
    });
    await runAction("merge-pdf");
  });

  it("cancelar vuelve al detalle con las opciones puestas", async () => {
    await addFiles([file("a.docx")]);
    useConvertStore.setState({ office: { ...state().office, wordComments: true } });
    runWith(
      (_request, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new CancelledError()));
        }),
    );
    const done = runAction("to-pdf");
    await vi.waitFor(() => expect(files.run).toHaveBeenCalled());
    removeFile(state().files[0]!.id); // en curso no se quita nada
    cancelRun();
    await done;
    expect(state()).toMatchObject({ phase: "choose", action: "to-pdf", finished: [] });
    expect(state().office.wordComments).toBe(true);
    expect(names()).toEqual(["a.docx"]);
  });

  it("si se cae la corrida entera lo dice en las filas", async () => {
    await addFiles([file("a.docx")]);
    runWith(() => Promise.reject(engineError(EngineErrorCode.WORKER_CRASHED)));
    await runAction("to-pdf");
    expect(state()).toMatchObject({ phase: "done", outputs: [] });
    expect(state().files[0]?.failure).toContain("se interrumpió");
  });
});
