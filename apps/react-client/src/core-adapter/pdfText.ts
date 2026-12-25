/**
 * `pdfText.ts` — cambiar el texto que el PDF ya trae (ADR-285). PDFium vive en su worker
 * mientras el archivo está abierto en «Editar y firmar», y se carga recién al usarlo.
 */

import { PdfTextClient } from "../pdf-text/pdfTextClient.js";
import type { LineEdit, LineEdits, TextLine } from "../pdf-text/types.js";
import { EMPTY_PDF_TEXT_STATE, usePdfTextStore } from "../store/pdfText.store.js";

interface Source {
  readonly file: File;
  readonly password: string;
}
const sources = new Map<string, Source>();
let client: PdfTextClient | null = null;
let ready: Promise<PdfTextClient> | null = null;
let before: LineEdits[] = [];
/** El último dibujo pedido de cada página: los anteriores se descartan. */
const asked = new Map<number, number>();
const reading = new Set<number>();

/** El ancho del dibujo, en píxeles: el de la hoja en una pantalla de doble densidad. */
const DRAW_PX = 1280;

export function rememberSource(fileId: string, file: File, password: string | null): void {
  sources.set(fileId, { file, password: password ?? "" });
}

export function forgetSource(fileId: string): void {
  sources.delete(fileId);
}

export function resetPdfText(fileId: string | null = null): void {
  if (fileId !== null && usePdfTextStore.getState().fileId === fileId) return;
  client?.close();
  client = null;
  ready = null;
  before = [];
  asked.clear();
  reading.clear();
  for (const { url } of usePdfTextStore.getState().drawn.values()) URL.revokeObjectURL(url);
  usePdfTextStore.setState({ ...EMPTY_PDF_TEXT_STATE, fileId });
}

export function setTextMode(on: boolean): void {
  usePdfTextStore.setState({ on, selected: null, writing: false, failed: false });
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

/** Los renglones de una página, cuando entra en pantalla. */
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

export function selectLine(id: string | null, writing = false): void {
  usePdfTextStore.setState({ selected: id, writing: id !== null && writing });
}

const pageOf = (id: string) => Number(id.split(":")[0]);

export function lineById(id: string): TextLine | undefined {
  return usePdfTextStore
    .getState()
    .pages.get(pageOf(id))
    ?.lines.find((line) => line.id === id);
}

/** Lo que cambia respecto del PDF. Lo que vuelve a quedar como estaba no es un cambio. */
function clean(line: TextLine, edit: LineEdit): LineEdit | null {
  const { text, color, fontSize, dx, dy } = edit;
  const kept: LineEdit = {
    ...(text === undefined || text === line.text ? {} : { text }),
    ...(color === undefined || color === line.color ? {} : { color }),
    ...(fontSize === undefined || fontSize === line.fontSize ? {} : { fontSize }),
    ...(dx === undefined || dx === 0 ? {} : { dx }),
    ...(dy === undefined || dy === 0 ? {} : { dy }),
  };
  return Object.keys(kept).length === 0 ? null : kept;
}

export function changeLine(id: string, patch: LineEdit): void {
  const line = lineById(id);
  if (line === undefined) return;
  const { edits } = usePdfTextStore.getState();
  const edit = clean(line, { ...edits[id], ...patch });
  if (JSON.stringify(edit ?? undefined) === JSON.stringify(edits[id])) return;
  before.push(edits);
  const { [id]: _old, ...others } = edits;
  usePdfTextStore.setState({ edits: edit === null ? others : { ...others, [id]: edit } });
  void redraw(pageOf(id));
}

/** `false` si no había nada que deshacer. */
export function undoPdfText(): boolean {
  const previous = before.pop();
  if (previous === undefined) return false;
  const { edits } = usePdfTextStore.getState();
  usePdfTextStore.setState({ edits: previous, writing: false });
  const touched = [...Object.keys(edits), ...Object.keys(previous)].filter(
    (id) => edits[id] !== previous[id],
  );
  for (const page of new Set(touched.map(pageOf))) void redraw(page);
  return true;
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
      const { image, boxes, substituted } = answer;
      drawn.set(pageIndex, { url: URL.createObjectURL(image), boxes, substituted });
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
