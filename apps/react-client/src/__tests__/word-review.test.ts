import type { FileToolRequest, IFileTools, ScannedPage } from "@anonly/anonymization-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { searchDoubtful as SearchDoubtful } from "../spelling/searchDoubtful.js";

const files = {
  open: vi.fn<IFileTools["open"]>(),
  run: vi.fn<IFileTools["run"]>(),
  close: vi.fn<IFileTools["close"]>(),
  compare: vi.fn<IFileTools["compare"]>(),
  scannedPages: vi.fn<IFileTools["scannedPages"]>(),
  correctScan: vi.fn<IFileTools["correctScan"]>(),
};
const searchDoubtful = vi.fn<typeof SearchDoubtful>();

vi.mock("../core-adapter/index.js", () => ({ getCoreWhenReady: () => Promise.resolve({ files }) }));
vi.mock("../core-adapter/documentQueue.js", () => ({ applyDeferredSettings: () => undefined }));
vi.mock("../spelling/searchDoubtful.js", () => ({ searchDoubtful }));

const { addFiles, cancelRun, chooseAction, clearFiles, finishReview, removeFile, runAction } =
  await import("../core-adapter/fileTools.js");
const { applyWord, goToWord, openReview, skipWord, undoWord } =
  await import("../core-adapter/wordReview.js");
const { useConvertStore } = await import("../store/convert.store.js");
const { useReviewStore } = await import("../store/review.store.js");

const review = () => useReviewStore.getState();
const convert = () => useConvertStore.getState();
const reads = () => review().items.map(({ read, text }) => [read, text]);

const scanned = (pageIndex: number, words: readonly string[]): ScannedPage => ({
  pageIndex,
  width: 600,
  height: 800,
  words: words.map((text) => ({
    text,
    bbox: { x: 0, y: 0, width: 10, height: 10 },
    pageIndex,
    confidence: 0.9,
    source: "ocr",
  })),
});
const place = (pageIndex: number, wordIndex: number) => ({
  pageIndex,
  wordIndex,
  before: "",
  after: "",
});

let imagePages: readonly number[] | undefined;

beforeEach(async () => {
  clearFiles();
  vi.clearAllMocks();
  imagePages = undefined;
  files.close.mockResolvedValue();
  files.correctScan.mockResolvedValue();
  files.open.mockImplementation(({ fileId }) =>
    Promise.resolve({ fileId, sourceFormat: "pdf", pageCount: 2 }),
  );
  files.run.mockImplementation((request: FileToolRequest) =>
    Promise.resolve({
      failures: [],
      outputs: ("fileIds" in request ? request.fileIds : []).map((id) => ({
        fileIds: [id],
        extension: "docx" as const,
        bytes: new ArrayBuffer(1),
        ...(imagePages === undefined ? {} : { imagePages }),
      })),
    }),
  );
  files.scannedPages.mockResolvedValue([
    scanned(0, ["el", "tribunai", "barro", "tribunai"]),
    scanned(1, ["sentencla"]),
  ]);
  searchDoubtful.mockImplementation((all) =>
    Promise.resolve(
      all.map(() => [
        {
          read: "tribunai",
          known: false,
          suggestions: ["tribunal"],
          places: [place(0, 1), place(0, 3)],
        },
        { read: "barro", known: true, suggestions: ["barrio"], places: [place(0, 2)] },
        { read: "sentencla", known: false, suggestions: ["sentencia"], places: [place(1, 0)] },
      ]),
    ),
  );
  await addFiles([new File(["x"], "a.pdf")]);
});

describe("revisar las palabras dudosas (ADR-273)", () => {
  it("las busca al terminar, y el resultado aparece cuando ya están", async () => {
    let ready: () => void = () => undefined;
    const found = searchDoubtful.getMockImplementation();
    searchDoubtful.mockImplementationOnce(async (all, signal) => {
      await new Promise<void>((resolve) => (ready = resolve));
      return (await found?.(all, signal)) ?? [];
    });
    const running = runAction("pdf-to-word");
    await vi.waitFor(() => expect(searchDoubtful).toHaveBeenCalled());
    expect(convert().phase).toBe("running");
    ready();
    await running;
    expect(convert().phase).toBe("done");
    expect(reads()).toEqual([
      ["tribunai", null],
      ["barro", null],
      ["sentencla", null],
    ]);
    expect(files.correctScan).not.toHaveBeenCalled();
  });

  it("sin nada escaneado, o en lo que no usa las palabras, no busca", async () => {
    await runAction("compress-pdf");
    expect(files.scannedPages).not.toHaveBeenCalled();
    files.scannedPages.mockResolvedValue([]);
    await runAction("pdf-to-word");
    expect(searchDoubtful).not.toHaveBeenCalled();
    expect(convert().phase).toBe("done");
  });

  it("si la búsqueda falla, el archivo sale igual", async () => {
    searchDoubtful.mockRejectedValueOnce(new Error("sin diccionario"));
    await runAction("pdf-to-word");
    expect(convert()).toMatchObject({ phase: "done", outputs: [{ extension: "docx" }] });
    expect(review().items).toEqual([]);
  });

  it("cancelar durante la búsqueda vuelve a las opciones", async () => {
    searchDoubtful.mockImplementationOnce((_all, signal) => {
      cancelRun();
      expect(signal.aborted).toBe(true);
      return Promise.reject(new Error("cancelada"));
    });
    await runAction("pdf-to-word");
    expect(convert()).toMatchObject({ phase: "choose", finished: [], outputs: [] });
  });

  it("al terminar vuelve a armar el archivo con lo corregido", async () => {
    await runAction("pdf-to-word");
    openReview();
    expect(review()).toMatchObject({ open: true, place: 0 });
    expect(applyWord("tribunal", true)).toBe(true);
    expect(skipWord()).toBe(true);
    expect(applyWord("sentencia", true)).toBe(false);
    expect(review().open).toBe(false);
    files.run.mockClear();
    expect(await finishReview()).toBe(true);
    const id = convert().files[0]?.id;
    expect(files.correctScan.mock.calls).toEqual([
      [
        id,
        [
          { pageIndex: 0, wordIndex: 1, text: "tribunal" },
          { pageIndex: 0, wordIndex: 3, text: "tribunal" },
          { pageIndex: 1, wordIndex: 0, text: "sentencia" },
        ],
      ],
    ]);
    expect(files.run).toHaveBeenCalledTimes(1);
    expect(searchDoubtful).toHaveBeenCalledTimes(1);
    // Sin nada nuevo, no se vuelve a armar.
    openReview();
    expect(review().current).toBe(review().items[1]?.key);
    expect(await finishReview()).toBe(false);
    expect(files.run).toHaveBeenCalledTimes(1);
  });

  it("deshacer vuelve a esa palabra, y todo deshecho quita las correcciones", async () => {
    await runAction("pdf-to-word");
    openReview();
    const first = review().current;
    goToWord(first ?? "", 1);
    applyWord("tribunal", false);
    expect(reads()).toHaveLength(4);
    // La otra vez que aparece queda para revisar aparte.
    expect(review().items[1]).toMatchObject({ read: "tribunai", places: [{ wordIndex: 1 }] });
    await finishReview();
    undoWord();
    expect(review()).toMatchObject({ open: true, current: first });
    expect(reads()).toHaveLength(3);
    await finishReview();
    expect(files.correctScan).toHaveBeenLastCalledWith(convert().files[0]?.id, []);
    undoWord();
    expect(review().open).toBe(false);
  });

  it("volver atrás recorre también lo salteado, hasta la última", async () => {
    await runAction("pdf-to-word");
    openReview();
    expect(review().canGoBack).toBe(false);
    const [first, second, third] = review().items.map(({ key }) => key);
    skipWord();
    applyWord("barrio", true);
    expect(skipWord()).toBe(false);
    expect(review().open).toBe(false);
    // Saltear la última cierra la revisión: también se vuelve de ahí.
    undoWord();
    expect(review()).toMatchObject({ open: true, current: third });
    undoWord();
    expect(review().current).toBe(second);
    expect(reads()[1]).toEqual(["barro", null]);
    undoWord();
    expect(review()).toMatchObject({ current: first, canGoBack: false });
  });

  it("una por una, en cualquier orden, cada decisión queda en su lugar", async () => {
    await runAction("pdf-to-word");
    openReview();
    goToWord(review().current ?? "", 1);
    applyWord("A", false);
    // Sigue la otra vez que aparece, no la palabra siguiente.
    expect(review().items.find(({ key }) => key === review().current)).toMatchObject({
      text: null,
      places: [{ wordIndex: 1 }],
    });
    applyWord("B", false);
    await finishReview();
    expect(files.correctScan).toHaveBeenLastCalledWith(convert().files[0]?.id, [
      { pageIndex: 0, wordIndex: 1, text: "B" },
      { pageIndex: 0, wordIndex: 3, text: "A" },
    ]);
  });

  it("si después se lee una hoja que faltaba, lo corregido no se revierte", async () => {
    files.scannedPages.mockResolvedValue([scanned(0, ["el", "tribunai", "barro", "tribunai"])]);
    await runAction("pdf-to-word");
    openReview();
    applyWord("tribunal", true);
    await finishReview();
    files.scannedPages.mockResolvedValue([
      scanned(0, ["el", "tribunai", "barro", "tribunai"]),
      scanned(1, ["tribunai"]),
    ]);
    searchDoubtful.mockResolvedValueOnce([
      [
        {
          read: "tribunai",
          known: false,
          suggestions: ["tribunal"],
          places: [place(0, 1), place(0, 3), place(1, 0)],
        },
      ],
    ]);
    await runAction("pdf-to-text");
    expect(reads()).toEqual([
      ["tribunai", "tribunal"],
      ["tribunai", null],
    ]);
    await runAction("pdf-to-text");
    expect(files.correctScan).toHaveBeenCalledTimes(1);
  });

  it("comparar usa lo corregido", async () => {
    await runAction("pdf-to-word");
    openReview();
    applyWord("tribunal", true);
    await addFiles([new File(["x"], "b.pdf")]);
    files.compare.mockRejectedValueOnce(new Error("alcanza con la llamada"));
    await runAction("compare");
    expect(files.compare).toHaveBeenCalledTimes(1);
    expect(files.correctScan).toHaveBeenCalledTimes(1);
  });

  it("no ofrece las de una hoja que quedó como imagen", async () => {
    imagePages = [0];
    await runAction("pdf-to-word");
    openReview();
    expect(review().current).toBe(review().items[2]?.key);
    expect(skipWord()).toBe(false);
  });

  it("conserva lo decidido al hacer otra cosa, y lo olvida al quitar el archivo", async () => {
    await runAction("pdf-to-word");
    openReview();
    applyWord("tribunal", true);
    chooseAction("pdf-to-text");
    expect(review().open).toBe(false);
    await runAction("pdf-to-text");
    expect(files.correctScan).toHaveBeenCalledTimes(1);
    expect(reads()[0]).toEqual(["tribunai", "tribunal"]);

    await addFiles([new File(["x"], "b.pdf")]);
    await runAction("pdf-to-text");
    expect(reads()).toHaveLength(6);
    expect(reads()[0]).toEqual(["tribunai", "tribunal"]);
    removeFile(convert().files[0]?.id ?? "");
    expect(reads()).toEqual([
      ["tribunai", null],
      ["barro", null],
      ["sentencla", null],
    ]);
    clearFiles();
    expect(review().items).toEqual([]);
    openReview();
    expect(review().open).toBe(false);
  });
});
