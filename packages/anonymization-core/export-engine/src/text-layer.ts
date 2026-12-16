/**
 * La capa de texto del PDF con texto (ADR-244 §5 y §7, `Export_Engine.md`
 * §10.2): qué palabras entran, dónde va cada reemplazo, y cómo se verifica la
 * relectura del archivo. Funciones puras, sin pdf-lib ni pdfjs: el motor las
 * llama en host y el ExportWorker solo escribe lo que ya está decidido
 * (`ExportPagePayload.textLayer`).
 *
 * **La regla que manda todo lo demás: el texto de la capa es el que se ve en la
 * imagen, ni más ni menos** (ADR-244 §1). Lo que no pasó la prueba de
 * visibilidad no entra y no deja marca; lo que toca una tapa no entra, y en su
 * lugar va el `replacementValue` una sola vez.
 */
import {
  rectsOverlap,
  ReplacementMode,
  sharesVerticalBand,
  type BoundingBox,
  type Replacement,
  type TextLayerWord,
  type Word,
} from "@anonly/shared";

/** Una tapa de la página, para la verificación: sus fragmentos y el texto que la imagen muestra ahí. */
export interface PlannedCover {
  readonly fragments: ReadonlyArray<BoundingBox>;
  /** El `replacementValue` en NFC, o `null` en `redact` (en la imagen hay una caja negra sin nada). */
  readonly value: string | null;
}

/** Lo que se planeó para una página: la capa, la marca de cuáles de sus palabras son reemplazos, y las tapas. */
export interface PlannedPageText {
  readonly layer: ReadonlyArray<TextLayerWord>;
  /** En paralelo a `layer`: `true` si esa palabra es el reemplazo de una tapa. */
  readonly isReplacement: ReadonlyArray<boolean>;
  readonly covers: ReadonlyArray<PlannedCover>;
}

const EMPTY_PLAN: PlannedPageText = { layer: [], isReplacement: [], covers: [] };

/** Lo planeado para una página sin capa: vacío. */
export function emptyPageText(): PlannedPageText {
  return EMPTY_PLAN;
}

function fragmentsOf(replacement: Replacement): ReadonlyArray<BoundingBox> {
  return replacement.fragments ?? [replacement.bbox];
}

/** El fragmento más ancho; en un empate, el primero en orden de lectura (ADR-074 §5, como lo dibuja Render). */
function widestFragment(fragments: ReadonlyArray<BoundingBox>): BoundingBox | undefined {
  let widest: BoundingBox | undefined;
  for (const fragment of fragments) {
    if (widest === undefined || fragment.width > widest.width) widest = fragment;
  }
  return widest;
}

function isNonBlank(text: string): boolean {
  return text.trim().length > 0;
}

/** Recorta una caja a la página; `undefined` si queda sin área (ADR-244 §5: pdfjs descarta lo que cae afuera). */
function clipToPage(
  box: BoundingBox,
  pageWidth: number,
  pageHeight: number,
): BoundingBox | undefined {
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(pageWidth, box.x + box.width);
  const y1 = Math.min(pageHeight, box.y + box.height);
  if (!(x1 > x0) || !(y1 > y0)) return undefined;
  return {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
    ...(box.rotation !== undefined ? { rotation: box.rotation } : {}),
  };
}

/** ¿`item` va antes que `target` en el orden de lectura? Mismo renglón: por `x`; si no, por `y`. */
function readsBefore(item: BoundingBox, target: BoundingBox): boolean {
  if (sharesVerticalBand(item, target)) return item.x < target.x;
  return item.y < target.y;
}

interface LayerItem {
  readonly text: string;
  readonly bbox: BoundingBox;
  readonly isReplacement: boolean;
}

export interface PlanPageTextInput {
  readonly pageWidth: number;
  readonly pageHeight: number;
  /** Las `Page.words`. */
  readonly words: ReadonlyArray<Word>;
  /** Índices en `words` de las que pasaron la prueba de visibilidad (las de OCR, siempre). */
  readonly visibleWordIndices: ReadonlyArray<number>;
  /** Los reemplazos de la página, los mismos que dibuja la imagen (`buildPageReplacements`). */
  readonly replacements: ReadonlyArray<Replacement>;
}

/**
 * Arma lo que se planea para una página con capa (`Export_Engine.md` §10.2,
 * pasos 3 y 4): saca las palabras que tocan una tapa, pone cada reemplazo una
 * sola vez en su fragmento más ancho y donde estaba la primera palabra que
 * tapó, y recorta cada caja a la página.
 */
export function planPageText(input: PlanPageTextInput): PlannedPageText {
  const { pageWidth, pageHeight, words, visibleWordIndices, replacements } = input;
  const covers: PlannedCover[] = replacements.map((replacement) => ({
    fragments: fragmentsOf(replacement),
    value:
      replacement.mode === ReplacementMode.Redact
        ? null
        : replacement.replacementValue.normalize("NFC"),
  }));

  // Cada reemplazo aporta una palabra solo si no es `redact` y tiene texto.
  const anchor: Array<number | undefined> = replacements.map(() => undefined);
  const touched = new Set<number>();
  const visible = [...new Set(visibleWordIndices)].sort((a, b) => a - b);
  for (const index of visible) {
    const word = words[index];
    if (word === undefined) continue;
    replacements.forEach((_replacement, r) => {
      const cover = covers[r];
      if (cover === undefined) return;
      if (!cover.fragments.some((fragment) => rectsOverlap(word.bbox, fragment))) return;
      touched.add(index);
      if (anchor[r] === undefined) anchor[r] = index;
    });
  }

  const wordsOf = (index: number): string => (words[index]?.text ?? "").normalize("NFC");
  const items: LayerItem[] = [];
  const orphans: LayerItem[] = [];
  const replacementItems = replacements.map((replacement, r): LayerItem | undefined => {
    const cover = covers[r];
    if (cover === undefined || cover.value === null || !isNonBlank(cover.value)) return undefined;
    const fragment = widestFragment(fragmentsOf(replacement));
    if (fragment === undefined) return undefined;
    return { text: cover.value, bbox: fragment, isReplacement: true };
  });

  for (const index of visible) {
    const word = words[index];
    if (word === undefined) continue;
    if (!touched.has(index) && isNonBlank(wordsOf(index))) {
      items.push({ text: wordsOf(index), bbox: word.bbox, isReplacement: false });
    }
    replacements.forEach((_replacement, r) => {
      if (anchor[r] !== index) return;
      const item = replacementItems[r];
      if (item !== undefined) items.push(item);
    });
  }
  replacements.forEach((_replacement, r) => {
    const item = replacementItems[r];
    if (anchor[r] === undefined && item !== undefined) orphans.push(item);
  });
  // Un reemplazo que no tapó ninguna palabra se intercala por la posición de su fragmento.
  for (const orphan of orphans) {
    const at = items.findIndex((item) => !readsBefore(item.bbox, orphan.bbox));
    if (at < 0) items.push(orphan);
    else items.splice(at, 0, orphan);
  }

  const layer: TextLayerWord[] = [];
  const isReplacement: boolean[] = [];
  for (const item of items) {
    const bbox = clipToPage(item.bbox, pageWidth, pageHeight);
    if (bbox === undefined) continue;
    layer.push({ text: item.text, bbox });
    isReplacement.push(item.isReplacement);
  }
  return { layer, isReplacement, covers };
}

// ─── Verificación de la relectura (ADR-244 §7, Export_Engine.md §10.2 paso 6) ───

function normalizeText(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

function bagOfCharacters(text: string): string {
  return [...text.normalize("NFC").replace(/\s+/g, "")].sort().join("");
}

/**
 * ¿Una palabra releída que cae sobre una tapa es lo que debe? Pasa si es el
 * `replacementValue`, un pedazo contiguo de él (pdfjs relee partido el texto de
 * una caja angosta), o una palabra planeada vecina pegada a un pedazo del
 * reemplazo (pdfjs pega palabras que no tienen espacio de por medio).
 */
function isAllowedOverCover(
  reread: Word,
  values: ReadonlyArray<string>,
  neighbors: ReadonlyArray<TextLayerWord>,
): boolean {
  const text = normalizeText(reread.text);
  return values.some((value) => {
    const expected = normalizeText(value);
    if (text.length === 0) return true;
    if (expected.includes(text)) return true;
    return neighbors.some((neighbor) => {
      const neighborText = normalizeText(neighbor.text);
      if (neighborText.length === 0 || neighborText.length >= text.length) return false;
      if (!rectsOverlap(neighbor.bbox, reread.bbox)) return false;
      if (text.startsWith(neighborText) && expected.includes(text.slice(neighborText.length))) {
        return true;
      }
      return text.endsWith(neighborText) && expected.includes(text.slice(0, -neighborText.length));
    });
  });
}

/** Qué comprobación de ADR-244 §7 falla en una página, o `null` si da. Nunca devuelve texto ni valores. */
export function verifyRereadPage(
  planned: PlannedPageText,
  reread: ReadonlyArray<Word>,
): "covered" | "text" | null {
  const neighbors = planned.layer.filter((_word, i) => planned.isReplacement[i] !== true);
  for (const word of reread) {
    const touching = planned.covers.filter((cover) =>
      cover.fragments.some((fragment) => rectsOverlap(word.bbox, fragment)),
    );
    if (touching.length === 0) continue;
    const values = touching.flatMap((cover) => (cover.value === null ? [] : [cover.value]));
    if (!isAllowedOverCover(word, values, neighbors)) return "covered";
  }
  const plannedText = planned.layer.map((word) => word.text).join(" ");
  const rereadText = reread.map((word) => word.text).join(" ");
  return bagOfCharacters(plannedText) === bagOfCharacters(rereadText) ? null : "text";
}
