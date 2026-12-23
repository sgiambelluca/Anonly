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
  type IFileTools,
} from "@anonly/anonymization-core";

import { failureMessage, type ConvertActionId } from "../components/convert/convertModel.js";
import { describeImportFailure } from "../components/screens/importFailure.js";
import { EMPTY_CONVERT_STATE, useConvertStore, type ConvertFile } from "../store/convert.store.js";

import { applyDeferredSettings } from "./documentQueue.js";

import { getCoreWhenReady } from "./index.js";

let session = 0;
let opening: Promise<void> = Promise.resolve();
let running: AbortController | null = null;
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
  void tools()
    .then((files) => files.close(id))
    .catch(() => undefined); // cerrar uno que nunca se abrió no cambia nada
}

export function openConvertScreen(): void {
  useConvertStore.setState({ ...EMPTY_CONVERT_STATE, open: true });
}

/** Vuelve a la zona de carga y suelta los archivos. */
export function clearFiles(): void {
  session += 1;
  running?.abort();
  running = null;
  answerPassword?.(null);
  for (const file of useConvertStore.getState().files) release(file.id);
  useConvertStore.setState({ ...EMPTY_CONVERT_STATE, open: useConvertStore.getState().open });
  // Un ajuste guardado con archivos abiertos esperaba a que no quede ninguno.
  applyDeferredSettings();
}

export function closeConvertScreen(): void {
  clearFiles();
  useConvertStore.setState({ open: false });
}

export function addFiles(picked: readonly File[]): Promise<void> {
  if (picked.length === 0 || useConvertStore.getState().phase === "running") return opening;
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
      })),
    ],
    loadError: null,
    phase: "choose",
    finished: [],
    outputs: [],
  }));
  const current = session;
  opening = opening.then(async () => {
    for (const { file, id } of entries) {
      if (current !== session) return;
      if (isListed(id)) await openFile(id, file, current);
    }
    if (current === session) useConvertStore.setState({ openingId: null });
  });
  return opening;
}

async function openFile(id: string, file: File, current: number): Promise<void> {
  useConvertStore.setState({ openingId: id });
  let password: string | null = null;
  for (;;) {
    try {
      const files = await tools();
      const opened = await files.open({
        fileId: id,
        name: file.name,
        buffer: await file.arrayBuffer(),
        ...(password === null ? {} : { password }),
      });
      if (current === session && isListed(id)) patchFile(id, { opened });
      else release(id);
      return;
    } catch (error) {
      if (current !== session || !isListed(id)) return;
      if (needsPassword(error)) {
        password = await askPassword(id, error.details.incorrect === true);
        if (current !== session) return;
        if (password !== null) continue;
        removeFile(id);
        return;
      }
      fail(id, file.name, error);
      return;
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

function askPassword(fileId: string, wrong: boolean): Promise<string | null> {
  useConvertStore.setState({ asking: { fileId, wrong } });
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
  useConvertStore.setState({ files: remaining, phase: "choose", finished: [], outputs: [] });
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
  useConvertStore.setState({ action, phase: "choose", finished: [], outputs: [] });
}

function requestFor(action: ConvertActionId, fileIds: readonly string[]): FileToolRequest {
  const { office, excelSheets } = useConvertStore.getState();
  switch (action) {
    case "to-pdf":
    case "merge-pdf":
      return { kind: action, fileIds, office };
    case "pdf-to-excel":
      return { kind: action, fileIds, sheets: excelSheets };
    default:
      return { kind: action, fileIds };
  }
}

export async function runAction(action: ConvertActionId): Promise<void> {
  const { files, phase } = useConvertStore.getState();
  const ready = files.filter((file) => file.opened !== null);
  if (phase === "running" || ready.length === 0) return;
  const controller = new AbortController();
  running = controller;
  useConvertStore.setState({
    action,
    phase: "running",
    finished: [],
    reading: null,
    outputs: [],
    // Un archivo que falló en la corrida anterior vuelve a intentarse.
    files: files.map((file) => (file.opened === null ? file : { ...file, failure: null })),
  });
  try {
    const result = await (
      await tools()
    ).run(
      requestFor(
        action,
        ready.map((file) => file.id),
      ),
      {
        signal: controller.signal,
        onProgress: ({ fileId, failed, reading }) => {
          if (running !== controller) return;
          if (reading !== undefined) {
            useConvertStore.setState({ reading });
            return;
          }
          if (failed) patchFile(fileId, { failure: "No se pudo convertir." });
          useConvertStore.setState((state) => ({
            finished: [...state.finished, fileId],
            reading: null,
          }));
        },
      },
    );
    if (running !== controller) return;
    for (const { fileId, error } of result.failures) {
      const name = ready.find((file) => file.id === fileId)?.name ?? "";
      patchFile(fileId, { failure: failureMessage(error.serialize(), name) });
    }
    useConvertStore.setState({ phase: "done", outputs: result.outputs });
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
