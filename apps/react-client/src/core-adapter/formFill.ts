/**
 * `formFill.ts` — editar y firmar un PDF (ADR-258 §8 y ADR-272 §1): los
 * casilleros que ya trae, y lo que el usuario pone encima. La firma vive en memoria mientras la
 * pantalla está abierta.
 */

import {
  drawStamp,
  fillContent,
  isDrawTool,
  liftInk,
  moveStamp,
  placeStamp,
  restyleStamp,
  scaleStamp,
  type FillStamp,
  type Point,
  type StampStyle,
  type StampTool,
} from "../components/convert/fillTools.js";
import { EMPTY_FILL_STATE, useFillStore } from "../store/fill.store.js";
import { usePdfTextStore } from "../store/pdfText.store.js";

import { forgetFillHistory, remember } from "./fillHistory.js";
import { forgetImages, keepCanvas, readImage } from "./pickedImages.js";

import { getCoreWhenReady } from "./index.js";

/** Empieza de cero, con la misma firma. */
export function resetFill(fileId: string | null = null): void {
  if (useFillStore.getState().fileId === fileId && fileId !== null) return;
  forgetFillHistory();
  const { signature, style } = useFillStore.getState();
  useFillStore.setState({ ...EMPTY_FILL_STATE, fileId, signature, style });
}

/** Al salir de la pantalla se va también la firma. */
export function forgetSignature(): void {
  forgetImages();
  forgetFillHistory();
  useFillStore.setState(EMPTY_FILL_STATE);
}

/** Lee los casilleros. Volver a entrar con el mismo archivo conserva lo escrito. */
export async function loadForm(fileId: string): Promise<void> {
  resetFill(fileId);
  if (useFillStore.getState().form !== null) return;
  useFillStore.setState({ failed: false });
  try {
    const form = await (await getCoreWhenReady()).files.formFields(fileId);
    if (useFillStore.getState().fileId === fileId) useFillStore.setState({ form });
  } catch {
    if (useFillStore.getState().fileId === fileId) useFillStore.setState({ failed: true });
  }
}

/** Lo que se pide al terminar; `null` si no se completó nada. */
export function filled(): ReturnType<typeof fillContent> {
  const { form, values, stamps } = useFillStore.getState();
  return fillContent(form, values, stamps);
}

export function setField(name: string, values: readonly string[]): void {
  useFillStore.setState((state) => ({ values: { ...state.values, [name]: values } }));
}

// ─── Lo que se pone encima ───

/** De a una cosa marcada por vez: lo agregado o lo que el PDF ya trae. */
function leaveText(): void {
  if (usePdfTextStore.getState().selected !== null)
    usePdfTextStore.setState({ selected: null, writing: false });
}

export function pickTool(tool: StampTool): void {
  leaveText();
  useFillStore.setState((state) => ({
    tool: state.tool === tool ? null : tool,
    selected: null,
    // Soltarla a mitad de un trazo lo descarta.
    draft: null,
  }));
}

export function selectStamp(id: string | null): void {
  leaveText();
  const { stamps, selected } = useFillStore.getState();
  if (selected === id) return;
  // Un texto que quedó vacío no se ve y no se puede volver a tocar.
  useFillStore.setState({
    selected: id,
    stamps: stamps.filter(
      (stamp) => stamp.id === id || stamp.kind !== "text" || stamp.text.trim() !== "",
    ),
  });
}

/** Elige la imagen que se va a poner. `false` si no se pudo leer. */
export async function pickPicture(file: File): Promise<boolean> {
  const picture = await readImage(file);
  if (picture === null) return false;
  useFillStore.setState({ picture, tool: "image", selected: null });
  return true;
}

/** Cambia cómo sale lo próximo y, si hay algo marcado, también eso. */
export function setStampStyle(patch: Partial<StampStyle>): void {
  const { selected, stamps } = useFillStore.getState();
  if (selected !== null) rememberStamps(stamps);
  useFillStore.setState((state) => ({
    style: { ...state.style, ...patch },
    stamps: state.stamps.map((stamp) =>
      stamp.id === selected ? restyleStamp(stamp, patch) : stamp,
    ),
  }));
}

/** Un clic en la página: pone lo elegido, o suelta lo que estaba marcado. */
export function clickPage(pageIndex: number, x: number, y: number): void {
  const { form, tool, signature, picture, stamps, style } = useFillStore.getState();
  const page = form?.pages[pageIndex];
  if (isDrawTool(tool)) return;
  if (tool === null || page === undefined) return selectStamp(null);
  const id = crypto.randomUUID();
  const stamp = placeStamp(tool, { pageIndex, x, y }, page, {
    id,
    now: new Date(),
    picture: tool === "image" ? picture : signature,
    style,
  });
  if (stamp === null) return;
  rememberStamps(stamps);
  useFillStore.setState({ stamps: [...stamps, stamp], tool: null, selected: id });
}

/** Lo que se lleva dibujado, mientras se arrastra. */
export function drawOnPage(pageIndex: number, trail: readonly Point[]): void {
  const { form, tool, style } = useFillStore.getState();
  const page = form?.pages[pageIndex];
  if (!isDrawTool(tool) || page === undefined) return;
  useFillStore.setState({
    draft: drawStamp(tool, pageIndex, trail, page, { id: crypto.randomUUID(), style }),
    selected: null,
  });
}

/** Al soltar. La herramienta sigue elegida, para dibujar otra. */
export function finishDrawing(keep: boolean): void {
  const { draft, stamps } = useFillStore.getState();
  if (draft === null || !keep) return useFillStore.setState({ draft: null });
  rememberStamps(stamps);
  useFillStore.setState({ stamps: [...stamps, draft], draft: null, selected: draft.id });
}

function change(id: string, next: (stamp: FillStamp) => FillStamp): void {
  useFillStore.setState((state) => ({
    stamps: state.stamps.map((stamp) => (stamp.id === id ? next(stamp) : stamp)),
  }));
}

const pageOf = (stamp: FillStamp) =>
  useFillStore.getState().form?.pages[stamp.pageIndex] ?? { width: 0, height: 0 };

/** Un arrastre pasa por muchos lugares y se deshace de una vez: se guarda al empezar. */
export function startStampChange(): void {
  rememberStamps(useFillStore.getState().stamps);
}

export function dragStampTo(id: string, x: number, y: number): void {
  change(id, (stamp) => moveStamp(stamp, x, y, pageOf(stamp)));
}

/** Siempre desde cómo estaba al empezar a estirar. */
export function stretchStamp(start: FillStamp, across: number, down: number): void {
  change(start.id, () => scaleStamp(start, across, down, pageOf(start)));
}

/** Con el teclado. */
export function nudgeStamp(id: string, dx: number, dy: number): void {
  startStampChange();
  change(id, (stamp) => moveStamp(stamp, stamp.x + dx, stamp.y + dy, pageOf(stamp)));
}

/** El tamaño sale de lo que ocupa en la pantalla. */
export function writeStamp(id: string, text: string): void {
  change(id, (stamp) => (stamp.kind === "text" ? { ...stamp, text } : stamp));
}

export function measureStamp(id: string, width: number, height: number): void {
  change(id, (stamp) =>
    Math.abs(stamp.width - width) < 0.5 && Math.abs(stamp.height - height) < 0.5
      ? stamp
      : { ...stamp, width, height },
  );
}

export function removeStamp(id: string): void {
  const { stamps } = useFillStore.getState();
  rememberStamps(stamps);
  useFillStore.setState({ stamps: stamps.filter((stamp) => stamp.id !== id), selected: null });
}

function rememberStamps(stamps: readonly FillStamp[]): void {
  remember(() => restoreStamps(stamps));
}

function restoreStamps(stamps: readonly FillStamp[]): void {
  // Escribir no es un paso: lo escrito después se conserva.
  const written = new Map(
    useFillStore
      .getState()
      .stamps.flatMap((stamp) => (stamp.kind === "text" ? [[stamp.id, stamp.text]] : [])),
  );
  useFillStore.setState({
    stamps: stamps.map((stamp) =>
      stamp.kind === "text" ? { ...stamp, text: written.get(stamp.id) ?? stamp.text } : stamp,
    ),
    selected: null,
  });
}

// ─── La firma ───

const INK = "#1e3a8a";
/** El lado más largo de la firma, en píxeles: sobra para imprimirla. */
const SIGNATURE_PX = 1200;

async function keepSignature(
  canvas: OffscreenCanvas,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<void> {
  const cut = new OffscreenCanvas(box.width, box.height);
  cut.getContext("2d")?.drawImage(canvas, -box.x, -box.y);
  useFillStore.setState({ signature: await keepCanvas(cut) });
}

/** `path` es lo dibujado en un recuadro de `width` × `height`. */
export async function signFromDrawing(
  path: string,
  width: number,
  height: number,
): Promise<boolean> {
  const scale = SIGNATURE_PX / width;
  const canvas = new OffscreenCanvas(SIGNATURE_PX, Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) return false;
  context.scale(scale, scale);
  context.strokeStyle = INK;
  context.lineWidth = 3;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.stroke(new Path2D(path));
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const box = liftInk(data, canvas.width, canvas.height);
  if (box === null) return false;
  await keepSignature(canvas, box);
  return true;
}

/** Una foto o un escaneo de la firma. `false` si no se pudo leer o no hay nada escrito. */
export async function signFromPhoto(file: File): Promise<boolean> {
  try {
    const photo = await createImageBitmap(file);
    const scale = Math.min(1, SIGNATURE_PX / Math.max(photo.width, photo.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(photo.width * scale)),
      Math.max(1, Math.round(photo.height * scale)),
    );
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) return false;
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    photo.close();
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const box = liftInk(pixels.data, canvas.width, canvas.height);
    if (box === null) return false;
    context.putImageData(pixels, 0, 0);
    await keepSignature(canvas, box);
    return true;
  } catch {
    return false;
  }
}
