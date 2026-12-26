/**
 * `wordReview.ts` — revisar las palabras dudosas de un escaneo (ADR-273). Las
 * busca al terminar una conversión y lleva lo que el usuario decide. Lo
 * decidido se manda al Core al volver a convertir.
 */

import type { FileToolOutput, IFileTools, ScannedPage } from "@anonly/anonymization-core";

import type { ConvertActionId } from "../components/convert/convertModel.js";
import {
  correctionsFor,
  decide,
  nextItem,
  pageKey,
  shownItems,
  shownPlaces,
  toItems,
  usesScannedWords,
  type ReviewItem,
} from "../components/convert/reviewModel.js";
import { searchDoubtful } from "../spelling/searchDoubtful.js";
import { EMPTY_REVIEW_STATE, useReviewStore } from "../store/review.store.js";

/** Cómo estaba antes de cada paso: lo aplicado y también lo salteado. */
let before: readonly Step[] = [];
interface Step {
  readonly items: readonly ReviewItem[];
  readonly current: string | null;
  readonly place: number;
}
/** Lo último que se mandó al Core de cada archivo. */
let sent = new Map<string, string>();

export function resetReview(): void {
  before = [];
  sent = new Map();
  useReviewStore.setState(EMPTY_REVIEW_STATE);
}

export function forgetReviewOf(fileId: string): void {
  before = [];
  sent.delete(fileId);
  useReviewStore.setState((state) => ({
    canGoBack: false,
    items: state.items.filter((item) => item.fileId !== fileId),
    pages: new Map([...state.pages].filter(([id]) => id !== fileId)),
    open: false,
  }));
}

/**
 * Las palabras dudosas de lo que se acaba de convertir. Un archivo ya revisado
 * conserva lo decidido. Si algo falla no hay revisión, y el archivo sale igual.
 */
export async function findDoubtfulWords(
  files: IFileTools,
  action: ConvertActionId,
  outputs: readonly FileToolOutput[],
  fileIds: readonly string[],
  signal: AbortSignal,
): Promise<void> {
  // La de PDF/A lleva el texto además de la imagen.
  const asImage = action === "pdf-to-word" || action === "pdf-to-powerpoint";
  const hidden = new Set(
    outputs.flatMap(({ fileIds: [id = ""], imagePages }) =>
      asImage ? (imagePages ?? []).map((page) => pageKey(id, page)) : [],
    ),
  );
  // Un paso de una palabra que en este archivo no se ve no tiene a dónde volver.
  before = before.filter(({ items, current }) =>
    shownItems(items, hidden).some(({ key }) => key === current),
  );
  useReviewStore.setState({ hidden, canGoBack: before.length > 0 });
  if (!usesScannedWords(action)) return;
  try {
    const known = useReviewStore.getState().pages;
    const fresh: { readonly fileId: string; readonly pages: readonly ScannedPage[] }[] = [];
    for (const fileId of fileIds) {
      const pages = await files.scannedPages(fileId);
      if (pages.length > 0 && pages.length !== known.get(fileId)?.length) {
        fresh.push({ fileId, pages });
      }
    }
    if (fresh.length === 0) return;
    const found = await searchDoubtful(
      fresh.map(({ pages }) =>
        pages.map(({ pageIndex, words }) => ({
          pageIndex,
          words: words.map(({ text, confidence }) => ({ text, confidence })),
        })),
      ),
      signal,
    );
    const decided = useReviewStore.getState().items;
    const added = new Map(
      fresh.map(({ fileId }, index) => [fileId, toItems(fileId, found[index] ?? [], decided)]),
    );
    before = [];
    useReviewStore.setState(({ items, pages }) => ({
      canGoBack: false,
      items: fileIds.flatMap((id) => added.get(id) ?? items.filter((item) => item.fileId === id)),
      pages: new Map([...pages, ...fresh.map((file) => [file.fileId, file.pages] as const)]),
    }));
  } catch {
    // Sin la lista, el archivo se guarda como siempre.
  }
}

/** Manda al Core lo decidido, si cambió. */
export async function sendCorrections(
  files: IFileTools,
  fileIds: readonly string[],
): Promise<void> {
  const { items, pages } = useReviewStore.getState();
  for (const fileId of fileIds) {
    if (!pages.has(fileId)) continue;
    const corrections = correctionsFor(items, fileId);
    const summary = JSON.stringify(corrections);
    if (summary === (sent.get(fileId) ?? "[]")) continue;
    await files.correctScan(fileId, corrections);
    sent.set(fileId, summary);
  }
}

/** Lo decidido no es lo que lleva el archivo convertido. */
export function hasUnsentCorrections(): boolean {
  const { items, pages } = useReviewStore.getState();
  return [...pages.keys()].some(
    (id) => JSON.stringify(correctionsFor(items, id)) !== (sent.get(id) ?? "[]"),
  );
}

export function openReview(): void {
  const { items, hidden } = useReviewStore.getState();
  const shown = shownItems(items, hidden);
  const pending = shown.find((item) => item.text === null);
  const first = pending ?? shown[0];
  if (first === undefined) return;
  useReviewStore.setState({ open: true, again: pending === undefined });
  goToWord(first.key);
}

export function closeReview(): void {
  useReviewStore.setState({ open: false });
}

/** `at` es el lugar dentro de `places`; sin él, el primero que se ve. */
export function goToWord(key: string, at?: number): void {
  const { items, hidden } = useReviewStore.getState();
  const item = items.find((candidate) => candidate.key === key);
  const [first] = item === undefined ? [] : shownPlaces(item, hidden);
  const place = at ?? (first === undefined ? 0 : (item?.places.indexOf(first) ?? 0));
  useReviewStore.setState({ current: key, place });
}

function rememberStep(): void {
  const { items, current, place } = useReviewStore.getState();
  before = [...before, { items, current, place }];
  useReviewStore.setState({ canGoBack: true });
}

/** Deja la palabra como está y pasa a la siguiente. `false` si era la última. */
export function skipWord(): boolean {
  rememberStep();
  return next();
}

/** `false` si no queda ninguna: la revisión se cierra. */
function next(): boolean {
  const { items, hidden, current, again } = useReviewStore.getState();
  const following = nextItem(shownItems(items, hidden), current ?? "", again);
  if (following === null) {
    closeReview();
    return false;
  }
  goToWord(following.key);
  return true;
}

/** Decide la que se mira y pasa a la siguiente. `false` si era la última. */
export function applyWord(text: string, everywhere: boolean): boolean {
  const { items, current, place } = useReviewStore.getState();
  const item = items.find(({ key }) => key === current);
  if (item === undefined) return false;
  rememberStep();
  const only = everywhere ? null : (item.places[place] ?? null);
  const decided = decide(items, item.key, text, only);
  // La decidida queda en su lugar de la lista; al partirla, su clave puede cambiar.
  useReviewStore.setState({
    items: decided,
    current: decided[items.indexOf(item)]?.key ?? null,
  });
  return next();
}

/** Vuelve al paso anterior: a esa palabra, como estaba antes de aplicarla o saltearla. */
export function undoWord(): void {
  const last = before.at(-1);
  if (last === undefined) return;
  before = before.slice(0, -1);
  useReviewStore.setState({ items: last.items, open: true, canGoBack: before.length > 0 });
  if (last.current !== null) goToWord(last.current, last.place);
}
