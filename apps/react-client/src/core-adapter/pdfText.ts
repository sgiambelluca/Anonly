/**
 * `pdfText.ts` — cambiar el texto que el PDF ya trae (ADR-285). PDFium vive en su worker
 * mientras el archivo está abierto en «Editar y firmar», y se carga cuando se ve la primera página.
 */

import { PdfTextClient } from "../pdf-text/pdfTextClient.js";
import type { TextEdit, TextEdits, TextBlock } from "../pdf-text/types.js";
import { useFillStore } from "../store/fill.store.js";
import { EMPTY_PDF_TEXT_STATE, usePdfTextStore } from "../store/pdfText.store.js";

import { remember } from "./fillHistory.js";

interface Source {
  readonly file: File;
  readonly password: string;
}
const sources = new Map<string, Source>();
let client: PdfTextClient | null = null;
let ready: Promise<PdfTextClient> | null = null;
/** El último dibujo pedido de cada página: los anteriores se descartan. */
const asked = new Map<number, number>();
const reading = new Set<number>();

/** El ancho del dibujo, en píxeles: el de la hoja en una pantalla de doble densidad. */
const DRAW_PX = 1280;

export function rememberSource(fileId: string, file: File, password: string | null): void {
  sources.set(fileId, { file, password: password ?? "" });
}

/** La del archivo original: la conserva también el que sale con el texto cambiado. */
export const sourcePassword = (fileId: string): string => sources.get(fileId)?.password ?? "";

export function forgetSource(fileId: string): void {
  sources.delete(fileId);
}

export function resetPdfText(fileId: string | null = null): void {
  if (fileId !== null && usePdfTextStore.getState().fileId === fileId) return;
  client?.close();
  client = null;
  ready = null;
  asked.clear();
  reading.clear();
  for (const { url } of usePdfTextStore.getState().drawn.values()) URL.revokeObjectURL(url);
  usePdfTextStore.setState({ ...EMPTY_PDF_TEXT_STATE, fileId });
}

function opened(): Promise<PdfTextClient> {
  ready ??= (async () => {
    const source = sources.get(usePdfTextStore.getState().fileId ?? "");
    if (source === undefined) throw new Error("No está el archivo original.");
    const own = new PdfTextClient();
    client = own;
    const bytes = await source.file.arrayBuffer();
    await own.ask({ op: "open", bytes, password: source.password }, [bytes]);
    return own;
  })();
  return ready;
}

/** Los textos de una página, cuando entra en pantalla. */
export async function readTextPage(pageIndex: number): Promise<void> {
  const { fileId, pages } = usePdfTextStore.getState();
  if (pages.has(pageIndex) || reading.has(pageIndex)) return;
  reading.add(pageIndex);
  try {
    const page = await (await opened()).ask({ op: "read", pageIndex });
    if (usePdfTextStore.getState().fileId !== fileId) return;
    usePdfTextStore.setState((state) => ({ pages: new Map(state.pages).set(pageIndex, page) }));
  } catch {
    if (usePdfTextStore.getState().fileId === fileId) usePdfTextStore.setState({ failed: true });
  } finally {
    reading.delete(pageIndex);
  }
}

export function selectText(id: string | null, writing = false): void {
  usePdfTextStore.setState({ selected: id, writing: id !== null && writing });
  if (id !== null) useFillStore.setState({ selected: null });
}

const pageOf = (id: string) => Number(id.split(":")[0]);

export function blockById(id: string): TextBlock | undefined {
  return usePdfTextStore
    .getState()
    .pages.get(pageOf(id))
    ?.blocks.find((block) => block.id === id);
}

/** Lo que cambia respecto del PDF. Lo que vuelve a quedar como estaba no es un cambio. */
function clean(block: TextBlock, edit: TextEdit): TextEdit | null {
  const { text, color, fontSize, dx, dy } = edit;
  const kept: TextEdit = {
    ...(text === undefined || text === block.text ? {} : { text }),
    ...(color === undefined || color === block.color ? {} : { color }),
    ...(fontSize === undefined || fontSize === block.fontSize ? {} : { fontSize }),
    ...(dx === undefined || dx === 0 ? {} : { dx }),
    ...(dy === undefined || dy === 0 ? {} : { dy }),
  };
  return Object.keys(kept).length === 0 ? null : kept;
}

export function changeText(id: string, patch: TextEdit): void {
  const block = blockById(id);
  if (block === undefined) return;
  const { edits } = usePdfTextStore.getState();
  const edit = clean(block, { ...edits[id], ...patch });
  if (JSON.stringify(edit ?? undefined) === JSON.stringify(edits[id])) return;
  remember(() => restore(edits));
  const { [id]: _old, ...others } = edits;
  usePdfTextStore.setState({ edits: edit === null ? others : { ...others, [id]: edit } });
  void redraw(pageOf(id));
}

function restore(previous: TextEdits): void {
  const { edits } = usePdfTextStore.getState();
  usePdfTextStore.setState({ edits: previous, selected: null, writing: false });
  const touched = [...Object.keys(edits), ...Object.keys(previous)].filter(
    (id) => edits[id] !== previous[id],
  );
  for (const page of new Set(touched.map(pageOf))) void redraw(page);
}

async function redraw(pageIndex: number): Promise<void> {
  const { fileId, edits } = usePdfTextStore.getState();
  const turn = (asked.get(pageIndex) ?? 0) + 1;
  asked.set(pageIndex, turn);
  const own = Object.fromEntries(Object.entries(edits).filter(([id]) => pageOf(id) === pageIndex));
  const current = () =>
    usePdfTextStore.getState().fileId === fileId && asked.get(pageIndex) === turn;
  try {
    const answer =
      Object.keys(own).length === 0
        ? null
        : await (await opened()).ask({ op: "draw", pageIndex, edits: own, widthPx: DRAW_PX });
    if (!current()) return;
    const old = usePdfTextStore.getState().drawn.get(pageIndex);
    const drawn = new Map(usePdfTextStore.getState().drawn);
    if (answer === null) drawn.delete(pageIndex);
    else {
      const { image, ...rest } = answer;
      drawn.set(pageIndex, { url: URL.createObjectURL(image), ...rest });
    }
    usePdfTextStore.setState({ drawn });
    if (old !== undefined) URL.revokeObjectURL(old.url);
  } catch {
    if (current()) usePdfTextStore.setState({ failed: true });
  }
}

export const hasTextChanges = (): boolean =>
  Object.keys(usePdfTextStore.getState().edits).length > 0;

/** El PDF con el texto cambiado. */
export async function pdfWithText(): Promise<ArrayBuffer> {
  return (await opened()).ask({ op: "save", edits: usePdfTextStore.getState().edits });
}
