/**
 * `fileTools.ts` — la pantalla «Convertir archivos» contra el puerto `files`
 * del Core (ADR-257 §8, `Contracts.md` §3.6).
 *
 * Los archivos se abren de a uno y en orden. Una contraseña que falta frena la
 * fila hasta que el usuario la escribe o quita el archivo. Cada salida de la
 * pantalla empieza una sesión nueva: lo que termine después de la vieja se
 * descarta.
 */

import {
  EngineError,
  EngineErrorCode,
  type EncodedPageImage,
  type FileToolRequest,
  type FileToolResult,
  type FileToolRunOptions,
  type IFileTools,
  type OpenedFile,
  type PdfForm,
} from "@anonly/anonymization-core";

import {
  DAMAGED,
  failureMessage,
  type ConvertActionId,
} from "../components/convert/convertModel.js";
import {
  cropFor,
  insertedPages,
  megasToBytes,
  movePage,
  numberingFor,
  pagesOf,
  rotatePage,
  splitFor,
  toggleCut,
  watermarkFor,
  type GridPage,
  type PdfToolOptions,
} from "../components/convert/pageTools.js";
import { describeImportFailure } from "../components/screens/importFailure.js";
import { EMPTY_COMPARE_STATE, useCompareStore } from "../store/compare.store.js";
import { EMPTY_CONVERT_STATE, useConvertStore, type ConvertFile } from "../store/convert.store.js";

import { applyDeferredSettings } from "./documentQueue.js";
import { filled, forgetSignature, loadForm, resetFill } from "./formFill.js";
import {
  forgetSource,
  hasTextChanges,
  pdfWithText,
  rememberSource,
  resetPdfText,
  sourcePassword,
} from "./pdfText.js";
import { readImage } from "./pickedImages.js";
import {
  closeReview,
  findDoubtfulWords,
  forgetReviewOf,
  hasUnsentCorrections,
  resetReview,
  sendCorrections,
} from "./wordReview.js";

import { getCoreWhenReady } from "./index.js";

let session = 0;
let opening: Promise<void> = Promise.resolve();
let running: AbortController | null = null;
/** El último cálculo de recortes o cortes por peso: el anterior se descarta. */
let preview = 0;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
/** Para deshacer en «Ordenar, girar o borrar». */
let pagesBefore: (readonly GridPage[])[] = [];
let answerPassword: ((password: string | null) => void) | null = null;

async function tools(): Promise<IFileTools> {
  return (await getCoreWhenReady()).files;
}

function patchFile(id: string, patch: Partial<ConvertFile>): void {
  useConvertStore.setState((state) => ({
    files: state.files.map((file) => (file.id === id ? { ...file, ...patch } : file)),
  }));
}

function isListed(id: string): boolean {
  return useConvertStore.getState().files.some((file) => file.id === id);
}

function release(id: string): void {
  forgetSource(id);
  void tools()
    .then((files) => files.close(id))
    .catch(() => undefined); // cerrar uno que nunca se abrió no cambia nada
}

export function openConvertScreen(): void {
  useConvertStore.setState({ ...EMPTY_CONVERT_STATE, open: true });
}

/** Vuelve a la zona de carga y suelta los archivos. */
export function clearFiles(): void {
  reset(useConvertStore.getState().open);
}

/** `open` va en el mismo cambio: un archivo que espera entra apenas la pantalla lo acepta. */
function reset(open: boolean): void {
  session += 1;
  running?.abort();
  running = null;
  answerPassword?.(null);
  dropPreview();
  pagesBefore = [];
  for (const file of useConvertStore.getState().files) release(file.id);
  for (const guest of useConvertStore.getState().guests.keys()) release(guest);
  useConvertStore.setState({ ...EMPTY_CONVERT_STATE, open });
  // Lo escrito en los casilleros y el texto de la comparación son de esos archivos.
  resetFill();
  resetPdfText();
  resetReview();
  useCompareStore.setState(EMPTY_COMPARE_STATE);
  // Un ajuste guardado con archivos abiertos esperaba a que no quede ninguno.
  applyDeferredSettings();
}

export function closeConvertScreen(): void {
  // Primero deja de usarlas la pantalla.
  reset(false);
  forgetSignature();
}

export function addFiles(picked: readonly File[]): Promise<void> {
  if (picked.length === 0 || useConvertStore.getState().phase === "running") return opening;
  closeReview();
  const entries = picked.map((file) => ({ file, id: crypto.randomUUID() }));
  useConvertStore.setState((state) => ({
    files: [
      ...state.files,
      ...entries.map(({ file, id }) => ({
        id,
        name: file.name,
        size: file.size,
        opened: null,
        failure: null,
        damaged: null,
      })),
    ],
    loadError: null,
    phase: "choose",
    finished: [],
    outputs: [],
  }));
  resetPages();
  const current = session;
  opening = opening.then(async () => {
    for (const { file, id } of entries) {
      if (current !== session) return;
      if (isListed(id)) await openFile(id, file, current);
    }
    if (current !== session) return;
    useConvertStore.setState({ openingId: null });
    resetPages();
  });
  return opening;
}

async function openFile(id: string, file: File, current: number): Promise<void> {
  useConvertStore.setState({ openingId: id });
  const wanted = () => current === session && isListed(id);
  try {
    const opened = await openAsking(id, file, wanted);
    if (opened !== null) patchFile(id, { opened });
    else if (wanted()) removeFile(id);
  } catch (error) {
    if (!wanted()) return;
    if (isDamaged(error)) patchFile(id, { failure: DAMAGED, damaged: file });
    else fail(id, file.name, error);
  }
}

function isDamaged(error: unknown): boolean {
  return (
    error instanceof EngineError &&
    error.code === EngineErrorCode.PDF_TOOL_FAILED &&
    error.details.reason === "open"
  );
}

/** Lo abre rearmándolo (ADR-258 §3). Si es el único, sigue con el PDF listo para guardar. */
export function repairFile(id: string): Promise<void> {
  const file = useConvertStore.getState().files.find((candidate) => candidate.id === id);
  if (!file?.damaged || useConvertStore.getState().phase === "running") return opening;
  const source = file.damaged;
  const current = session;
  const wanted = () => current === session && isListed(id);
  opening = opening.then(async () => {
    if (!wanted()) return;
    useConvertStore.setState({ openingId: id });
    try {
      const opened = await openAsking(id, source, wanted, true);
      if (opened !== null) patchFile(id, { opened, failure: null, damaged: null });
    } catch {
      if (wanted())
        patchFile(id, { failure: "No se pudo recuperar ninguna página.", damaged: null });
    }
    if (current !== session) return;
    useConvertStore.setState({ openingId: null });
    resetPages();
    const { files } = useConvertStore.getState();
    if (files.length === 1 && files[0]?.opened?.repaired) await runAction("repair-pdf");
  });
  return opening;
}

/**
 * Abre un archivo, pidiendo la contraseña las veces que haga falta. `null` si el
 * usuario no la puso, o si mientras tanto dejó de hacer falta.
 */
async function openAsking(
  id: string,
  file: File,
  wanted: () => boolean,
  repair = false,
): Promise<OpenedFile | null> {
  let password: string | null = null;
  for (;;) {
    try {
      const files = await tools();
      const opened = await files.open({
        fileId: id,
        name: file.name,
        buffer: await file.arrayBuffer(),
        ...(password === null ? {} : { password }),
        ...(repair ? { repair: true } : {}),
      });
      if (wanted()) {
        // De uno reparado, lo que se ve no son estos bytes: su texto no se ofrece.
        if (opened.repaired === undefined) rememberSource(id, file, password);
        return opened;
      }
      release(id);
      return null;
    } catch (error) {
      if (!wanted()) return null;
      if (!needsPassword(error)) throw error;
      password = await askPassword(id, file.name, error.details.incorrect === true);
      if (password === null) return null;
    }
  }
}

function needsPassword(error: unknown): error is EngineError {
  return (
    error instanceof EngineError &&
    (error.code === EngineErrorCode.PDF_PASSWORD_REQUIRED ||
      error.code === EngineErrorCode.OFFICE_PASSWORD_REQUIRED)
  );
}

function askPassword(fileId: string, name: string, wrong: boolean): Promise<string | null> {
  useConvertStore.setState({ asking: { fileId, name, wrong } });
  return new Promise((resolve) => {
    answerPassword = (password) => {
      answerPassword = null;
      useConvertStore.setState({ asking: null });
      resolve(password);
    };
  });
}

/** `null` es «Ahora no»: el archivo sale de la lista. */
export function submitFilePassword(password: string | null): void {
  answerPassword?.(password);
}

function fail(id: string, name: string, error: unknown): void {
  const serialized = error instanceof EngineError ? error.serialize() : null;
  if (useConvertStore.getState().files.length === 1) {
    useConvertStore.setState({ files: [], loadError: describeImportFailure(name, serialized) });
    return;
  }
  patchFile(id, {
    failure:
      serialized === null ? "El archivo no se pudo abrir." : failureMessage(serialized, name),
  });
}

export function removeFile(id: string): void {
  if (useConvertStore.getState().phase === "running") return;
  const remaining = useConvertStore.getState().files.filter((file) => file.id !== id);
  if (remaining.length === 0) return clearFiles();
  release(id);
  forgetReviewOf(id);
  useConvertStore.setState({ files: remaining, phase: "choose", finished: [], outputs: [] });
  resetPages();
}

/** Lleva un archivo al lugar de otro. */
export function moveFile(id: string, targetId: string): void {
  const files = [...useConvertStore.getState().files];
  const from = files.findIndex((file) => file.id === id);
  const to = files.findIndex((file) => file.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  files.splice(to, 0, ...files.splice(from, 1));
  useConvertStore.setState({ files });
}

export function chooseAction(action: ConvertActionId | null): void {
  const changed = action !== useConvertStore.getState().action;
  closeReview();
  useConvertStore.setState({ action, phase: "choose", finished: [], outputs: [] });
  useCompareStore.setState(EMPTY_COMPARE_STATE);
  // «Volver» después de una falla deja todo como estaba.
  if (!changed) return;
  useConvertStore.setState({ newPassword: "" });
  resetPages();
}

// ─── Las páginas del único PDF ───

function onlyPdf() {
  const { files } = useConvertStore.getState();
  const [file] = files;
  return files.length === 1 && file?.opened?.sourceFormat === "pdf" ? file : null;
}

/** Como están en el archivo, y sin las de otros. */
function resetPages(): void {
  const file = onlyPdf();
  resetFill(file?.id);
  resetPdfText(file?.id);
  useCompareStore.setState(EMPTY_COMPARE_STATE);
  for (const guest of useConvertStore.getState().guests.keys()) release(guest);
  pagesBefore = [];
  useConvertStore.setState((state) => ({
    pages: file === null ? [] : pagesOf(file.id, file.opened?.pageCount ?? 0),
    guests: new Map(),
    pdf: {
      ...state.pdf,
      cuts: [],
      ranges: [{ from: "1", to: String(file?.opened?.pageCount ?? 1) }],
    },
    pageSizes: state.pageSizes?.fileId === file?.id ? state.pageSizes : null,
  }));
  loadForAction();
}

/** Lo que la acción elegida muestra del archivo. También al volver a quedar uno solo en la lista. */
function loadForAction(): void {
  const { action } = useConvertStore.getState();
  const file = onlyPdf();
  if (action === "fill-pdf" && file !== null) void loadForm(file.id);
  if ((action === "number-pages" || action === "watermark-pdf") && file !== null) {
    // Con las hojas más chicas, un número casi no se ve.
    useConvertStore.setState((state) => ({
      sheetScale: state.sheetScale === 1 ? 1.5 : state.sheetScale,
    }));
    void loadPageSizes(file.id);
  }
  refreshPreview(0);
}

/** Cambia las páginas y guarda cómo estaban. */
function changePages(change: (pages: readonly GridPage[]) => readonly GridPage[]): void {
  const { pages } = useConvertStore.getState();
  const next = change(pages);
  if (next === pages) return;
  pagesBefore.push(pages);
  useConvertStore.setState({ pages: next });
}

export function undoPages(): void {
  const pages = pagesBefore.pop();
  if (pages !== undefined) useConvertStore.setState({ pages });
}

/** Un arrastre pasa por muchos lugares, y se deshace de una vez: lo guarda al empezar. */
export function startPageDrag(): void {
  pagesBefore.push(useConvertStore.getState().pages);
}

export function dragPage(key: string, targetKey: string): void {
  useConvertStore.setState((state) => ({ pages: movePage(state.pages, key, targetKey) }));
}

/** Con el teclado: un lugar antes o después. */
export function nudgePage(key: string, by: -1 | 1): void {
  changePages((pages) => {
    const target = pages[pages.findIndex((page) => page.key === key) + by];
    return target === undefined ? pages : movePage(pages, key, target.key);
  });
}

export function turnPage(key: string): void {
  changePages((pages) => rotatePage(pages, key));
}

/** La última no se borra: un PDF sin páginas no existe. */
export function deletePage(key: string): boolean {
  if (useConvertStore.getState().pages.length < 2) return false;
  changePages((pages) => pages.filter((page) => page.key !== key));
  return true;
}

/**
 * Suma al final las páginas de otro PDF, y pasa a ordenarlas si se estaba en
 * otra cosa. `null` si no se puso la contraseña, o si ya no se está eligiendo.
 */
export async function insertPagesFrom(
  file: File,
): Promise<{ readonly added: number } | { readonly problem: string } | null> {
  const current = session;
  const host = onlyPdf()?.id;
  const id = crypto.randomUUID();
  const wanted = () => current === session && host !== undefined && onlyPdf()?.id === host;
  let opened: OpenedFile | null;
  try {
    opened = await openAsking(id, file, wanted);
  } catch (error) {
    return {
      problem:
        error instanceof EngineError
          ? failureMessage(error.serialize(), file.name)
          : "El archivo no se pudo abrir.",
    };
  }
  if (opened === null) return null;
  if (opened.sourceFormat !== "pdf") {
    release(id);
    return { problem: "Solo se pueden insertar páginas de un PDF." };
  }
  // Mientras se abría pudo empezar una conversión, y esa no se toca.
  if (useConvertStore.getState().phase !== "choose") {
    release(id);
    return null;
  }
  chooseAction("arrange-pages");
  const { guests } = useConvertStore.getState();
  const extra = insertedPages(id, file.name, opened.pageCount ?? 0, guests.size);
  useConvertStore.setState({ guests: new Map(guests).set(id, file.name) });
  changePages((pages) => [...pages, ...extra]);
  return { added: extra.length };
}

/** Para dibujar encima lo que va a salir. Sin la medida no hay vista previa, y se aplica igual. */
async function loadPageSizes(fileId: string): Promise<void> {
  if (useConvertStore.getState().pageSizes !== null) return;
  const form: PdfForm | null = await tools()
    .then((files) => files.formFields(fileId))
    .catch(() => null);
  if (form !== null && onlyPdf()?.id === fileId) {
    useConvertStore.setState({ pageSizes: { fileId, pages: form.pages } });
  }
}

// ─── Opciones con vista previa ───

/** La imagen de la marca de agua. `false` si no se pudo leer. */
export async function pickMarkImage(file: File): Promise<boolean> {
  const picked = await readImage(file);
  if (picked === null) return false;
  setPdfOptions({ markImage: { ...picked, name: file.name } });
  return true;
}

export function setPdfOptions(patch: Partial<PdfToolOptions>): void {
  useConvertStore.setState((state) => ({ pdf: { ...state.pdf, ...patch } }));
  // Mientras se escribe un número no se recalcula con cada tecla.
  refreshPreview("splitMegas" in patch || "cropMillimeters" in patch ? 400 : 0);
}

/** Tocar entre dos páginas corta ahí, también si los cortes venían de otra opción. */
export function cutAfter(page: number, shown: readonly number[]): void {
  setPdfOptions({ splitBy: "cuts", cuts: toggleCut(shown, page) });
}

function dropPreview(): void {
  preview += 1;
  clearTimeout(previewTimer);
}

/** Calcula lo que se dibuja sobre las páginas: el recorte, o los cortes por peso. */
function refreshPreview(delay: number): void {
  dropPreview();
  const { action, pdf } = useConvertStore.getState();
  const file = onlyPdf();
  const crop = action === "crop-pages" ? cropFor(pdf) : null;
  const bytes =
    action === "split-pdf" && pdf.splitBy === "size" ? megasToBytes(pdf.splitMegas) : null;
  useConvertStore.setState({ crops: null, sizeCuts: null });
  if (file === null || (crop === null && bytes === null)) return;
  const current = preview;
  previewTimer = setTimeout(() => {
    void (async () => {
      try {
        const files = await tools();
        const result =
          crop !== null
            ? { crops: await files.cropBoxes(file.id, crop) }
            : { sizeCuts: await files.splitPoints(file.id, bytes ?? 0) };
        if (current === preview) useConvertStore.setState(result);
      } catch {
        // Sin vista previa se puede aplicar igual: si algo falla, lo dice el resultado.
        if (current === preview && bytes !== null) useConvertStore.setState({ sizeCuts: [] });
      }
    })();
  }, delay);
}

/** Con varios PDF, las páginas pedidas tienen que estar al menos en el más largo. */
function mostPages(): number {
  const { files } = useConvertStore.getState();
  return Math.max(0, ...files.map((file) => file.opened?.pageCount ?? 0));
}

/** `null`: a la acción le falta algo que escribir. */
export function requestFor(
  action: Exclude<ConvertActionId, "compare">,
  fileIds: readonly string[],
): FileToolRequest | null {
  const { office, images, recodeTo, excelSheets, pdf, newPassword, pages } =
    useConvertStore.getState();
  switch (action) {
    case "to-pdf":
    case "merge-pdf":
      return {
        kind: action,
        fileIds,
        office,
        images: images.page === "image" ? { ...images, margin: 0 } : images,
      };
    case "pdf-to-excel":
      return { kind: action, fileIds, sheets: excelSheets };
    case "arrange-pages": {
      const used = new Set(pages.map((page) => page.fileId));
      return {
        kind: action,
        fileIds: [...fileIds, ...[...used].filter((id) => !fileIds.includes(id))],
        pages: pages.map(({ fileId, pageIndex, rotation }) => ({ fileId, pageIndex, rotation })),
      };
    }
    case "split-pdf": {
      const split = splitFor(pdf, pages.length);
      return split === null ? null : { kind: action, fileIds, split };
    }
    case "crop-pages": {
      const crop = cropFor(pdf);
      return crop === null ? null : { kind: action, fileIds, crop };
    }
    case "number-pages": {
      const numbering = numberingFor(pdf, mostPages());
      return numbering === null ? null : { kind: action, fileIds, numbering };
    }
    case "watermark-pdf": {
      const watermark = watermarkFor(pdf, mostPages());
      return watermark === null ? null : { kind: action, fileIds, watermark };
    }
    case "protect-pdf":
      return newPassword === ""
        ? null
        : { kind: action, fileIds, password: newPassword, restrict: pdf.restrict };
    case "pdf-to-images":
      return pdf.imagesOf === "photos"
        ? { kind: "extract-images", fileIds }
        : { kind: action, fileIds, format: pdf.imageFormat };
    case "clean-pdf":
      return { kind: action, fileIds, removeHiddenText: pdf.removeHiddenText };
    case "compress-pdf": {
      if (pdf.compress !== "target")
        return { kind: action, fileIds, level: { mode: pdf.compress } };
      const maxBytes = megasToBytes(pdf.compressMegas);
      return maxBytes === null
        ? null
        : { kind: action, fileIds, level: { mode: "target", maxBytes } };
    }
    case "fill-pdf": {
      const content = filled();
      if (content !== null) return { kind: action, fileIds, ...content };
      return hasTextChanges() ? { kind: action, fileIds, fields: [], stamps: [] } : null;
    }
    case "convert-images":
      return { kind: action, fileIds, format: recodeTo };
    default:
      return { kind: action, fileIds };
  }
}

export async function runAction(action: ConvertActionId): Promise<void> {
  const { files, phase } = useConvertStore.getState();
  const ready = files.filter((file) => file.opened !== null);
  if (phase === "running" || ready.length === 0) return;
  const [original, modified] = ready;
  if (action === "compare" && (original === undefined || modified === undefined)) return;
  const request =
    action === "compare"
      ? null
      : requestFor(
          action,
          ready.map((file) => file.id),
        );
  if (request === null && action !== "compare") return;
  const controller = new AbortController();
  running = controller;
  useConvertStore.setState({
    action,
    phase: "running",
    finished: [],
    reading: null,
    drawn: null,
    outputs: [],
    // Un archivo que falló en la corrida anterior vuelve a intentarse.
    files: files.map((file) => (file.opened === null ? file : { ...file, failure: null })),
  });
  const options: FileToolRunOptions = {
    signal: controller.signal,
    onProgress: ({ fileId, failed, reading, pages }) => {
      if (running !== controller) return;
      if (reading !== undefined || pages !== undefined) {
        useConvertStore.setState({ reading: reading ?? null, drawn: pages ?? null });
        return;
      }
      if (failed) patchFile(fileId, { failure: "No se pudo convertir." });
      useConvertStore.setState((state) => ({
        finished: [...state.finished, fileId],
        reading: null,
        drawn: null,
      }));
    },
  };
  try {
    const files = await tools();
    if (request === null) {
      const ids = { originalId: original?.id ?? "", modifiedId: modified?.id ?? "" };
      await sendCorrections(files, [ids.originalId, ids.modifiedId]);
      const comparison = await files.compare(ids, options);
      if (running !== controller) return;
      useCompareStore.setState({ ...ids, result: comparison, selected: 0 });
      useConvertStore.setState({ phase: "done" });
      return;
    }
    const fileIds = ready.map((file) => file.id);
    await sendCorrections(files, fileIds);
    const result = await runWithText(files, request, options);
    if (running !== controller) return;
    await findDoubtfulWords(files, action, result.outputs, fileIds, controller.signal);
    if (running !== controller) return;
    if (controller.signal.aborted) {
      useConvertStore.setState({ phase: "choose", finished: [] });
      return;
    }
    for (const { fileId, error } of result.failures) {
      const name = ready.find((file) => file.id === fileId)?.name ?? "";
      patchFile(fileId, { failure: failureMessage(error.serialize(), name) });
    }
    useConvertStore.setState({ phase: "done", outputs: result.outputs });
    // Ya cumplió; si falló, queda escrita para probar de nuevo.
    if (result.failures.length === 0) useConvertStore.setState({ newPassword: "" });
  } catch (error) {
    if (running !== controller) return;
    if (error instanceof EngineError && error.code === EngineErrorCode.CANCELLED) {
      useConvertStore.setState({ phase: "choose", finished: [] });
      return;
    }
    // Falla la corrida entera y no un archivo: se dice en todas las filas.
    const failure =
      error instanceof EngineError
        ? failureMessage(error.serialize(), "")
        : "La conversión se interrumpió. Probá de nuevo.";
    for (const file of ready) patchFile(file.id, { failure });
    useConvertStore.setState({ phase: "done", outputs: [] });
  } finally {
    if (running === controller) running = null;
  }
}

/**
 * En «Editar y firmar», primero se cambia el texto del PDF con PDFium (ADR-285) y lo que se
 * agregó encima va sobre ese archivo. Las demás acciones corren como siempre.
 */
async function runWithText(
  files: IFileTools,
  request: FileToolRequest,
  options: FileToolRunOptions,
): Promise<FileToolResult> {
  const [fileId] = request.fileIds;
  if (request.kind !== "fill-pdf" || fileId === undefined || !hasTextChanges())
    return files.run(request, options);
  const bytes = await pdfWithText();
  if (filled() === null)
    return { outputs: [{ fileIds: [fileId], extension: "pdf", bytes }], failures: [] };
  const changed = crypto.randomUUID();
  const password = sourcePassword(fileId);
  try {
    await files.open({
      fileId: changed,
      name: "texto.pdf",
      buffer: bytes,
      ...(password === "" ? {} : { password }),
    });
    const result = await files.run({ ...request, fileIds: [changed] }, options);
    return {
      outputs: result.outputs.map((output) => ({ ...output, fileIds: [fileId] })),
      failures: result.failures.map((failure) => ({ ...failure, fileId })),
    };
  } finally {
    void files.close(changed).catch(() => undefined);
  }
}

/** Cierra la revisión. Si algo cambió, vuelve a armar lo convertido (ADR-273 §1). */
export async function finishReview(): Promise<boolean> {
  closeReview();
  const { action } = useConvertStore.getState();
  if (action === null || !hasUnsentCorrections()) return false;
  await runAction(action);
  const { phase, outputs } = useConvertStore.getState();
  return phase === "done" && outputs.length > 0;
}

/** Vuelve al detalle con las opciones puestas (ADR-257 §3). */
export function cancelRun(): void {
  running?.abort();
}

export async function pageThumbnail(
  fileId: string,
  pageIndex: number,
  maxSidePx: number,
): Promise<EncodedPageImage> {
  return (await tools()).pageThumbnail(fileId, pageIndex, maxSidePx);
}
