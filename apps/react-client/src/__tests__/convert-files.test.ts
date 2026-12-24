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
  cropBoxes: vi.fn<IFileTools["cropBoxes"]>(),
  splitPoints: vi.fn<IFileTools["splitPoints"]>(),
  run: vi.fn<IFileTools["run"]>(),
  close: vi.fn<IFileTools["close"]>(),
  formFields: vi.fn<IFileTools["formFields"]>(),
  scannedPages: vi.fn<IFileTools["scannedPages"]>(),
  correctScan: vi.fn<IFileTools["correctScan"]>(),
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
  cutAfter,
  deletePage,
  dragPage,
  insertPagesFrom,
  moveFile,
  nudgePage,
  openConvertScreen,
  removeFile,
  repairFile,
  requestFor,
  runAction,
  setPdfOptions,
  startPageDrag,
  submitFilePassword,
  turnPage,
  undoPages,
} = await import("../core-adapter/fileTools.js");
const { useConvertStore } = await import("../store/convert.store.js");
const { useFillStore } = await import("../store/fill.store.js");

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
  files.scannedPages.mockResolvedValue([]);
  files.correctScan.mockResolvedValue();
  files.formFields.mockResolvedValue({ pages: [{ width: 600, height: 800 }], fields: [] });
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

  it("un PDF dañado queda en la lista, y repararlo lo deja listo para guardar", async () => {
    files.open.mockRejectedValueOnce(
      engineError(EngineErrorCode.PDF_TOOL_FAILED, { tool: "inspect", reason: "open" }),
    );
    await addFiles([file("roto.pdf")]);
    const [damaged] = state().files;
    expect(damaged).toMatchObject({ failure: "Está dañado y no se puede abrir", opened: null });
    expect(state().loadError).toBeNull();

    files.open.mockImplementationOnce(async (input) => ({
      ...(await openAsNamed(input)),
      repaired: { pages: 2 },
    }));
    const outputs = [{ fileIds: ["x"], extension: "pdf" as const, bytes: new ArrayBuffer(1) }];
    files.run.mockResolvedValueOnce({ outputs, failures: [] });
    await repairFile(damaged?.id ?? "");
    expect(files.open.mock.lastCall?.[0].repair).toBe(true);
    expect(files.run.mock.lastCall?.[0]).toEqual({ kind: "repair-pdf", fileIds: [damaged?.id] });
    expect(state()).toMatchObject({ phase: "done", action: "repair-pdf", outputs });
    expect(state().files[0]).toMatchObject({ failure: null, damaged: null });
  });

  it("si no se recupera ninguna página, lo dice y no lo vuelve a ofrecer", async () => {
    const broken = engineError(EngineErrorCode.PDF_TOOL_FAILED, { reason: "open" });
    files.open.mockRejectedValueOnce(broken).mockRejectedValueOnce(broken);
    await addFiles([file("roto.pdf")]);
    await repairFile(state().files[0]?.id ?? "");
    expect(state().files[0]).toMatchObject({
      failure: "No se pudo recuperar ninguna página.",
      damaged: null,
    });
    expect(files.run).not.toHaveBeenCalled();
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

describe("volver a Inicio con una conversión en curso", () => {
  it("no pasa por la zona de carga: ahí entrarían los archivos que esperan (ADR-258 §7)", async () => {
    await addFiles([file("a.docx")]);
    useConvertStore.setState({ phase: "running" });
    const seen: string[] = [];
    const stop = useConvertStore.subscribe(({ open, phase }) => {
      seen.push(`${open ? "abierta" : "cerrada"} ${phase}`);
    });
    closeConvertScreen();
    stop();
    expect(seen).not.toContain("abierta choose");
    expect(state()).toMatchObject({ open: false, phase: "choose", files: [] });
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
      images: { ...state().images, margin: 0 },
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

describe("las páginas de un PDF (ADR-258 §5 y §10)", () => {
  const labels = () => state().pages.map((page) => page.label);
  const crop = { bbox: { x: 1, y: 1, width: 8, height: 8 }, width: 10, height: 10 };

  beforeEach(async () => {
    files.cropBoxes.mockResolvedValue([crop, crop, crop]);
    files.splitPoints.mockResolvedValue([2]);
    await addFiles([file("a.pdf")]);
  });

  it("ordena, gira y borra, y deshace de a un cambio", () => {
    chooseAction("arrange-pages");
    const id = state().files[0]!.id;
    startPageDrag();
    dragPage(`${id}:2`, `${id}:1`);
    dragPage(`${id}:2`, `${id}:0`);
    turnPage(`${id}:0`);
    expect(deletePage(`${id}:1`)).toBe(true);
    expect(requestFor("arrange-pages", [id])).toEqual({
      kind: "arrange-pages",
      fileIds: [id],
      pages: [
        { fileId: id, pageIndex: 2, rotation: 0 },
        { fileId: id, pageIndex: 0, rotation: 90 },
      ],
    });
    undoPages();
    undoPages();
    expect(state().pages.map((page) => page.rotation)).toEqual([0, 0, 0]);
    expect(labels()).toEqual(["3", "1", "2"]);
    // Un arrastre pasó por dos lugares y se deshace de una vez.
    undoPages();
    expect(labels()).toEqual(["1", "2", "3"]);
    nudgePage(`${id}:0`, -1);
    nudgePage(`${id}:0`, 1);
    expect(labels()).toEqual(["2", "1", "3"]);
    // Volver al menú deja el archivo como estaba.
    chooseAction(null);
    expect(labels()).toEqual(["1", "2", "3"]);
  });

  it("no borra la última página", () => {
    const id = state().files[0]!.id;
    deletePage(`${id}:0`);
    deletePage(`${id}:1`);
    expect(deletePage(`${id}:2`)).toBe(false);
    expect(labels()).toEqual(["3"]);
  });

  it("suma al final las páginas de otro PDF y lo suelta al salir", async () => {
    chooseAction("arrange-pages");
    const id = state().files[0]!.id;
    await expect(insertPagesFrom(file("Anexo.pdf"))).resolves.toEqual({ added: 3 });
    expect(labels()).toEqual(["1", "2", "3", "A1", "A2", "A3"]);
    expect(names()).toEqual(["a.pdf"]);
    const [guest] = [...state().guests.keys()];
    expect(requestFor("arrange-pages", [id])?.fileIds).toEqual([id, guest]);
    chooseAction(null);
    await vi.waitFor(() => expect(files.close).toHaveBeenCalledWith(guest));
    expect(state().guests.size).toBe(0);
  });

  it("agregar páginas desde el menú o desde otra acción pasa a ordenarlas", async () => {
    for (const from of [null, "watermark-pdf"] as const) {
      chooseAction(from);
      await insertPagesFrom(file("Anexo.pdf"));
      expect(state().action).toBe("arrange-pages");
      expect(labels()).toEqual(["1", "2", "3", "A1", "A2", "A3"]);
      undoPages();
      expect(labels()).toEqual(["1", "2", "3"]);
    }
  });

  it("si mientras se abría empezó otra cosa, no la toca y suelta el PDF", async () => {
    chooseAction("watermark-pdf");
    const adding = insertPagesFrom(file("Anexo.pdf"));
    useConvertStore.setState({ phase: "running" });
    await expect(adding).resolves.toBeNull();
    expect(state()).toMatchObject({ phase: "running", action: "watermark-pdf" });
    expect(labels()).toEqual(["1", "2", "3"]);
    const guest = files.open.mock.lastCall?.[0].fileId;
    expect(guest).not.toBe(state().files[0]!.id);
    await vi.waitFor(() => expect(files.close).toHaveBeenCalledWith(guest));
  });

  it("dice por qué no se pudo insertar, y no agrega nada", async () => {
    chooseAction("watermark-pdf");
    await expect(insertPagesFrom(file("nota.docx"))).resolves.toMatchObject({
      problem: expect.stringContaining("PDF") as string,
    });
    files.open.mockRejectedValueOnce(engineError(EngineErrorCode.PDF_INVALID));
    await expect(insertPagesFrom(file("roto.pdf"))).resolves.toHaveProperty("problem");
    files.open.mockRejectedValueOnce(engineError(EngineErrorCode.PDF_PASSWORD_REQUIRED));
    const locked = insertPagesFrom(file("cerrado.pdf"));
    await vi.waitFor(() => expect(state().asking?.name).toBe("cerrado.pdf"));
    submitFilePassword(null);
    await expect(locked).resolves.toBeNull();
    expect(state().action).toBe("watermark-pdf");
    expect(labels()).toEqual(["1", "2", "3"]);
  });

  it("corta donde se marca, también desde los cortes por peso", async () => {
    chooseAction("split-pdf");
    expect(requestFor("split-pdf", ["a"])).toBeNull();
    setPdfOptions({ splitBy: "size", splitMegas: "2" });
    expect(state().sizeCuts).toBeNull();
    await vi.waitFor(() => expect(state().sizeCuts).toEqual([2]));
    expect(files.splitPoints).toHaveBeenCalledWith(state().files[0]!.id, 2_000_000);
    expect(requestFor("split-pdf", ["a"])).toMatchObject({
      split: { by: "size", maxBytes: 2_000_000 },
    });
    cutAfter(1, state().sizeCuts ?? []);
    expect(state().pdf).toMatchObject({ splitBy: "cuts", cuts: [1, 2] });
    expect(requestFor("split-pdf", ["a"])).toMatchObject({ split: { by: "cuts", cuts: [1, 2] } });
    setPdfOptions({ splitBy: "every", splitEvery: "1" });
    expect(requestFor("split-pdf", ["a"])).toMatchObject({ split: { by: "every", count: 1 } });
  });

  it("muestra el recorte y descarta el que quedó viejo", async () => {
    let finishOld: ((crops: (typeof crop)[]) => void) | undefined;
    files.cropBoxes.mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)));
    chooseAction("crop-pages");
    await vi.waitFor(() => expect(finishOld).toBeDefined());
    setPdfOptions({ cropBy: "margin" });
    await vi.waitFor(() => expect(state().crops).toHaveLength(3));
    finishOld?.([]);
    await Promise.resolve();
    expect(state().crops).toHaveLength(3);
    setPdfOptions({ cropMillimeters: "" });
    expect(requestFor("crop-pages", ["a"])).toBeNull();
    expect(state().crops).toBeNull();
  });

  it("arma el pedido de numerar, marcar, proteger y pasar a imágenes", () => {
    setPdfOptions({
      numberPages: "2-3",
      markText: "  COPIA ",
      imageFormat: "jpeg",
    });
    expect(requestFor("number-pages", ["a"])).toMatchObject({ numbering: { pages: [1, 2] } });
    expect(requestFor("watermark-pdf", ["a"])).toMatchObject({
      watermark: { content: { text: "COPIA" } },
    });
    expect(requestFor("pdf-to-images", ["a"])).toMatchObject({ format: "jpeg" });
    expect(requestFor("clean-pdf", ["a"])).toMatchObject({ removeHiddenText: false });
    setPdfOptions({ imagesOf: "photos" });
    expect(requestFor("pdf-to-images", ["a"])).toEqual({ kind: "extract-images", fileIds: ["a"] });
    expect(requestFor("convert-images", ["a"])).toMatchObject({ format: "jpeg" });
    // El margen es de la hoja A4; con la hoja de la imagen no se ve.
    const a4 = { page: "a4", orientation: "portrait", margin: 36 } as const;
    useConvertStore.setState({ images: a4 });
    expect(requestFor("to-pdf", ["a"])).toMatchObject({ images: a4 });
    setPdfOptions({ markText: "  " });
    expect(requestFor("watermark-pdf", ["a"])).toBeNull();
    chooseAction("protect-pdf");
    expect(requestFor("protect-pdf", ["a"])).toBeNull();
    useConvertStore.setState({ newPassword: "clave" });
    expect(requestFor("protect-pdf", ["a"])).toMatchObject({ password: "clave", restrict: false });
    // La contraseña no queda dando vueltas al salir de la acción, ni después de usarla.
    chooseAction(null);
    expect(state().newPassword).toBe("");
  });

  it("borra la contraseña nueva cuando ya se usó", async () => {
    files.run.mockResolvedValue({ outputs: [], failures: [] });
    chooseAction("protect-pdf");
    useConvertStore.setState({ newPassword: "clave" });
    await runAction("protect-pdf");
    expect(state().newPassword).toBe("");
  });

  it("muestra cuántas páginas salieron como imagen", async () => {
    const id = state().files[0]!.id;
    files.run.mockImplementation((_request, options) => {
      options?.onProgress?.({ fileId: id, pages: { done: 1, total: 3 }, done: 0, total: 1 });
      expect(state()).toMatchObject({ drawn: { done: 1, total: 3 }, finished: [] });
      options?.onProgress?.({ fileId: id, done: 1, total: 1 });
      expect(state()).toMatchObject({ drawn: null, finished: [id] });
      return Promise.resolve({ outputs: [], failures: [] });
    });
    await runAction("pdf-to-images");
    expect(files.run).toHaveBeenCalledTimes(1);
  });
});

describe("volver a un solo PDF con una acción elegida (ADR-272 §6)", () => {
  it("vuelve a leer las medidas para dibujar la marca", async () => {
    await addFiles([file("a.pdf")]);
    chooseAction("number-pages");
    const id = state().files[0]!.id;
    await vi.waitFor(() => expect(state().pageSizes?.fileId).toBe(id));
    await addFiles([file("b.pdf")]);
    expect(state().pageSizes).toBeNull();
    useConvertStore.setState({ sheetScale: 1 });
    removeFile(state().files[1]!.id);
    expect(state()).toMatchObject({ action: "number-pages", sheetScale: 1.5 });
    await vi.waitFor(() => expect(state().pageSizes?.fileId).toBe(id));
  });

  it("vuelve a leer los casilleros para editar", async () => {
    await addFiles([file("a.pdf"), file("b.pdf")]);
    chooseAction("fill-pdf");
    removeFile(state().files[1]!.id);
    await vi.waitFor(() => expect(useFillStore.getState().form).not.toBeNull());
  });
});
