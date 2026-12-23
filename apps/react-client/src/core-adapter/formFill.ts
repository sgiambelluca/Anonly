/**
 * `formFill.ts` — completar y firmar un PDF (ADR-258 §8): los casilleros que ya
 * trae, y lo que el usuario pone encima. La firma vive en memoria mientras la
 * pantalla está abierta.
 */

import {
  fillContent,
  liftInk,
  moveStamp,
  placeStamp,
  scaleStamp,
  type FillStamp,
  type Signature,
  type StampTool,
} from "../components/convert/fillTools.js";
import { EMPTY_FILL_STATE, useFillStore } from "../store/fill.store.js";

import { getCoreWhenReady } from "./index.js";

/** Las firmas de esta visita: una que se cambió puede seguir puesta en la página. */
let signatureUrls: string[] = [];
/** Para deshacer lo que se puso en la página. */
let before: (readonly FillStamp[])[] = [];

/** Empieza de cero, con la misma firma. */
export function resetFill(fileId: string | null = null): void {
  if (useFillStore.getState().fileId === fileId && fileId !== null) return;
  before = [];
  const { signature } = useFillStore.getState();
  useFillStore.setState({ ...EMPTY_FILL_STATE, fileId, signature });
}

/** Al salir de la pantalla se va también la firma. */
export function forgetSignature(): void {
  for (const url of signatureUrls) URL.revokeObjectURL(url);
  signatureUrls = [];
  before = [];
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

export function pickTool(tool: StampTool): void {
  useFillStore.setState((state) => ({
    tool: state.tool === tool ? null : tool,
    selected: null,
  }));
}

export function selectStamp(id: string | null): void {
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

/** Un clic en la página: pone lo elegido, o suelta lo que estaba marcado. */
export function clickPage(pageIndex: number, x: number, y: number): void {
  const { form, tool, signature, stamps } = useFillStore.getState();
  const page = form?.pages[pageIndex];
  if (tool === null || page === undefined) return selectStamp(null);
  const id = crypto.randomUUID();
  const stamp = placeStamp(tool, { pageIndex, x, y }, page, { id, now: new Date(), signature });
  if (stamp === null) return;
  before.push(stamps);
  useFillStore.setState({ stamps: [...stamps, stamp], tool: null, selected: id });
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
  before.push(useFillStore.getState().stamps);
}

export function dragStampTo(id: string, x: number, y: number): void {
  change(id, (stamp) => moveStamp(stamp, x, y, pageOf(stamp)));
}

/** Siempre desde cómo estaba al empezar a estirar. */
export function stretchStamp(start: FillStamp, factor: number): void {
  change(start.id, () => scaleStamp(start, factor, pageOf(start)));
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
  before.push(stamps);
  useFillStore.setState({ stamps: stamps.filter((stamp) => stamp.id !== id), selected: null });
}

export function undoStamps(): void {
  const stamps = before.pop();
  if (stamps !== undefined) useFillStore.setState({ stamps, selected: null });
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
  const blob = await cut.convertToBlob({ type: "image/png" });
  const signature: Signature = {
    url: URL.createObjectURL(blob),
    image: {
      bytes: await blob.arrayBuffer(),
      format: "png",
      widthPx: box.width,
      heightPx: box.height,
    },
  };
  signatureUrls.push(signature.url);
  useFillStore.setState({ signature });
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
