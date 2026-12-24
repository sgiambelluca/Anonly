/**
 * La tinta que la pasada principal no leyó (ADR-264): el texto muy claro, que
 * Tesseract toma por papel porque usa un solo corte para toda la hoja, y el que
 * va de costado en los márgenes. Funciones puras sobre grises, sin canvas.
 */

import type { BoundingBox } from "@anonly/shared";

/** Una hoja o un pedazo en grises: 0 es negro y 255, blanco. */
export interface GrayImage {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** Un pedazo de la hoja y dónde quedó en la tira que se manda a leer. */
export interface Crop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Desde dónde empieza en la tira: en `y` si va apilado, en `x` si va al lado. */
  readonly at: number;
}

export interface Levels {
  /** El gris del papel. */
  readonly paper: number;
  /** El corte entre tinta y papel que usa la pasada principal (Otsu). */
  readonly cut: number;
}

/** Cuánto más oscuro que el papel tiene que ser un punto para contar como tinta. */
const MIN_CONTRAST = 20;
/** Lado de la celda en la que se cuenta la tinta: 16 px a 200 dpi, la mitad de un renglón. */
const CELL_INCHES = 0.08;
/** Fracción de la celda con tinta para que cuente: menos es polvo del escáner. */
const MIN_CELL_INK = 0.047;
/** Un renglón claro no pasa este alto; más es un párrafo, una foto o una mancha. */
const MAX_ROW_CELLS = 5;
/** Ancho del tajo en el que se buscan los renglones de un grupo alto. */
const SLICE_INCHES = 0.5;
const MIN_CELLS = 3;
/** Lo que ocupa a cada lado de la hoja lo que se toma por margen. */
const MARGIN_RATIO = 0.2;
/** Hasta dónde un grupo de costado cuenta como chico: por su ancho o por su superficie. */
const MAX_SMALL_INCHES = 0.64;
const MAX_SMALL_SQUARE_INCHES = 4;

const cellOf = (dpi: number): number => Math.max(4, Math.round(dpi * CELL_INCHES));

/** Los grises de una imagen RGBA, por filas, en el lugar que les toca de `gray`. */
export function writeGray(rgba: Uint8ClampedArray, gray: Uint8Array, from: number): void {
  for (let i = 0, at = from; i + 3 < rgba.length; i += 4, at += 1) {
    const alpha = rgba[i + 3] as number;
    const shade =
      ((rgba[i] as number) * 77 + (rgba[i + 1] as number) * 150 + (rgba[i + 2] as number) * 29) >>
      8;
    gray[at] = alpha === 255 ? shade : 255 - Math.round(((255 - shade) * alpha) / 255);
  }
}

export function levelsOf({ data }: GrayImage): Levels {
  const histogram = new Uint32Array(256);
  for (const shade of data) histogram[shade] = (histogram[shade] as number) + 1;
  let paper = 255;
  let sum = 0;
  histogram.forEach((count, shade) => {
    sum += count * shade;
    if (shade >= 128 && count > (histogram[paper] as number)) paper = shade;
  });
  let cut = 127;
  let best = 0;
  let dark = 0;
  let darkSum = 0;
  for (let shade = 0; shade < 256; shade += 1) {
    dark += histogram[shade] as number;
    darkSum += shade * (histogram[shade] as number);
    const light = data.length - dark;
    if (dark === 0) continue;
    if (light === 0) break;
    const apart = darkSum / dark - (sum - darkSum) / light;
    const variance = dark * light * apart * apart;
    if (variance > best) {
      best = variance;
      cut = shade;
    }
  }
  return { paper, cut };
}

/** Pinta de papel esas cajas, con un punto de más por lado para el borde suavizado de la letra. */
export function eraseBoxes(
  image: GrayImage,
  boxes: ReadonlyArray<BoundingBox>,
  paper: number,
): void {
  const { data, width, height } = image;
  for (const box of boxes) {
    const left = Math.max(0, Math.floor(box.x) - 1);
    const right = Math.min(width, Math.ceil(box.x + box.width) + 1);
    const bottom = Math.min(height, Math.ceil(box.y + box.height) + 1);
    if (!(right > left)) continue;
    for (let y = Math.max(0, Math.floor(box.y) - 1); y < bottom; y += 1) {
      data.fill(paper, y * width + left, y * width + right);
    }
  }
}

interface Group {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly cells: number;
}

/** Junta las celdas marcadas que están a `dx` y `dy` celdas o menos. */
function groupCells(
  marked: Uint8Array,
  columns: number,
  rows: number,
  dx: number,
  dy: number,
): Group[] {
  const groups: Group[] = [];
  const pending: number[] = [];
  for (let start = 0; start < marked.length; start += 1) {
    if (marked[start] !== 1) continue;
    marked[start] = 0;
    pending.push(start);
    let left = columns;
    let right = -1;
    let top = rows;
    let bottom = -1;
    let cells = 0;
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      const x = at % columns;
      const y = (at - x) / columns;
      cells += 1;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let ny = Math.max(0, y - dy); ny <= Math.min(rows - 1, y + dy); ny += 1) {
        for (let nx = Math.max(0, x - dx); nx <= Math.min(columns - 1, x + dx); nx += 1) {
          const next = ny * columns + nx;
          if (marked[next] !== 1) continue;
          marked[next] = 0;
          pending.push(next);
        }
      }
    }
    groups.push({ left, right, top, bottom, cells });
  }
  return groups;
}

/**
 * Si un grupo alto es un párrafo: en la mayoría de los tajos con tinta, esta se
 * corta en dos renglones o más, ninguno alto, con filas sin tinta en el medio.
 * Una foto o una mancha tiene tinta de corrido.
 */
function isParagraph(
  { data, width, height }: GrayImage,
  { paper, cut }: Levels,
  dpi: number,
  { left, right, top, bottom }: Group,
  dark: Uint8Array,
): boolean {
  const cell = cellOf(dpi);
  const columns = Math.ceil(width / cell);
  const slice = Math.round(dpi * SLICE_INCHES);
  const end = Math.min(width, (right + 1) * cell);
  const floor = Math.min(height, (bottom + 1) * cell);
  let inked = 0;
  let lined = 0;
  for (let from = left * cell; from < end; from += slice) {
    const to = Math.min(end, from + slice);
    let rows = 0;
    let tallest = 0;
    let run = 0;
    for (let y = top * cell; y < floor; y += 1) {
      const row = Math.floor(y / cell) * columns;
      let ink = false;
      for (let x = from; x < to && !ink; x += 1) {
        const shade = data[y * width + x] as number;
        ink = shade > cut && shade < paper - MIN_CONTRAST && dark[row + Math.floor(x / cell)] === 0;
      }
      if (ink && run === 0) rows += 1;
      run = ink ? run + 1 : 0;
      tallest = Math.max(tallest, run);
    }
    if (rows === 0) continue;
    inked += 1;
    if (rows >= 2 && tallest <= MAX_ROW_CELLS * cell) lined += 1;
  }
  return lined * 2 > inked;
}

/**
 * Los renglones de tinta más clara que el corte, a todo el ancho de la hoja. Una
 * celda con algo de tinta oscura no cuenta: es el borde suavizado de una letra
 * que la pasada principal ya vio.
 */
export function faintRows(image: GrayImage, levels: Levels, dpi: number): Crop[] {
  const { data, width, height } = image;
  const { paper, cut } = levels;
  const cell = cellOf(dpi);
  const columns = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const faint = new Uint16Array(columns * rows);
  const dark = new Uint8Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor(y / cell) * columns;
    for (let x = 0, at = y * width; x < width; x += 1, at += 1) {
      const shade = data[at] as number;
      if (shade >= paper - MIN_CONTRAST) continue;
      const i = row + Math.floor(x / cell);
      if (shade <= cut) dark[i] = 1;
      else faint[i] = (faint[i] as number) + 1;
    }
  }
  const marked = Uint8Array.from(faint, (ink, i) =>
    ink >= cell * cell * MIN_CELL_INK && dark[i] === 0 ? 1 : 0,
  );
  const pad = Math.round(cell / 2);
  const bands: { y: number; bottom: number }[] = [];
  for (const group of groupCells(marked, columns, rows, 2, 1).sort((a, b) => a.top - b.top)) {
    const { left, right, top, bottom, cells } = group;
    const tall = bottom - top + 1;
    if (cells < MIN_CELLS || right - left + 1 <= tall) continue;
    if (tall > MAX_ROW_CELLS && !isParagraph(image, levels, dpi, group, dark)) continue;
    const y = Math.max(0, top * cell - pad);
    const end = Math.min(height, (bottom + 1) * cell + pad);
    const last = bands.at(-1);
    if (last !== undefined && y <= last.bottom) last.bottom = Math.max(last.bottom, end);
    else bands.push({ y, bottom: end });
  }
  let at = 0;
  return bands.map(({ y, bottom }) => {
    const crop = { x: 0, y, width, height: bottom - y, at };
    at += crop.height + cell;
    return crop;
  });
}

/** Los pedazos puestos uno al lado del otro, con una celda de aire entre ellos. */
function sideBySide(crops: ReadonlyArray<Omit<Crop, "at">>, gap: number): Crop[] {
  let at = 0;
  return crops.map((crop) => {
    const placed = { ...crop, at };
    at += crop.width + gap;
    return placed;
  });
}

/** Los grupos de tinta más altos que anchos de una franja vertical de la hoja. */
function sidewaysGroups(
  image: GrayImage,
  paper: number,
  cell: number,
  x0: number,
  stripWidth: number,
): Omit<Crop, "at">[] {
  const { data, width, height } = image;
  const columns = Math.ceil(stripWidth / cell);
  const rows = Math.ceil(height / cell);
  const ink = new Uint16Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor(y / cell) * columns;
    for (let x = 0, at = y * width + x0; x < stripWidth; x += 1, at += 1) {
      if ((data[at] as number) >= paper - MIN_CONTRAST) continue;
      const i = row + Math.floor(x / cell);
      ink[i] = (ink[i] as number) + 1;
    }
  }
  const marked = Uint8Array.from(ink, (count) => (count >= cell * cell * MIN_CELL_INK ? 1 : 0));
  const pad = Math.round(cell / 2);
  return groupCells(marked, columns, rows, 1, 2).flatMap(({ left, right, top, bottom, cells }) => {
    if (cells < MIN_CELLS || bottom - top <= right - left) return [];
    const x = Math.max(0, left * cell - pad);
    const y = Math.max(0, top * cell - pad);
    return [
      {
        x: x0 + x,
        y,
        width: Math.min(stripWidth, (right + 1) * cell + pad) - x,
        height: Math.min(height, (bottom + 1) * cell + pad) - y,
      },
    ];
  });
}

/**
 * Los grupos de tinta de los márgenes que pueden ser texto de costado: los
 * chicos —un folio, un sello— y los grandes —una foto, un marco—, aparte porque
 * se leen distinto. En el medio no se busca: ahí se pegan al texto de al lado.
 */
export function sidewaysCrops(
  image: GrayImage,
  paper: number,
  dpi: number,
): { readonly small: ReadonlyArray<Crop>; readonly large: ReadonlyArray<Crop> } {
  const cell = cellOf(dpi);
  const isSmall = ({ width, height }: Omit<Crop, "at">): boolean =>
    width <= dpi * MAX_SMALL_INCHES || width * height <= dpi * dpi * MAX_SMALL_SQUARE_INCHES;
  const margin = Math.round(image.width * MARGIN_RATIO);
  const found = [0, image.width - margin].flatMap((x0) =>
    sidewaysGroups(image, paper, cell, x0, margin),
  );
  return {
    small: sideBySide(found.filter(isSmall), cell),
    large: sideBySide(
      found.filter((crop) => !isSmall(crop)),
      cell,
    ),
  };
}

/** Los pedazos juntos en una sola imagen, para leerlos de una vez. */
export function joinCrops(
  image: GrayImage,
  crops: ReadonlyArray<Crop>,
  paper: number,
  direction: "down" | "across",
): GrayImage {
  const down = direction === "down";
  const width = Math.max(0, ...crops.map((crop) => crop.width + (down ? 0 : crop.at)));
  const height = Math.max(0, ...crops.map((crop) => crop.height + (down ? crop.at : 0)));
  const data = new Uint8Array(width * height).fill(paper);
  for (const crop of crops) {
    for (let y = 0; y < crop.height; y += 1) {
      const from = (crop.y + y) * image.width + crop.x;
      const to = (y + (down ? crop.at : 0)) * width + (down ? 0 : crop.at);
      data.set(image.data.subarray(from, from + crop.width), to);
    }
  }
  return { data, width, height };
}

/** De una caja en la tira a la misma caja en la hoja; `null` si no cae en ningún pedazo. */
export function fromJoined(
  box: BoundingBox,
  crops: ReadonlyArray<Crop>,
  direction: "down" | "across",
): BoundingBox | null {
  const down = direction === "down";
  const middle = down ? box.y + box.height / 2 : box.x + box.width / 2;
  const crop = crops.find(
    ({ at, width, height }) => middle >= at && middle < at + (down ? height : width),
  );
  if (crop === undefined) return null;
  return {
    ...box,
    x: box.x + crop.x - (down ? 0 : crop.at),
    y: box.y + crop.y - (down ? crop.at : 0),
  };
}

/** La imagen girada en sentido horario. */
export function turnGray(image: GrayImage, degrees: 0 | 90 | 180 | 270): GrayImage {
  if (degrees === 0) return image;
  const { data, width, height } = image;
  if (degrees === 180) return { data: data.slice().reverse(), width, height };
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const to = degrees === 90 ? x * height + (height - 1 - y) : (width - 1 - x) * height + y;
      out[to] = data[y * width + x] as number;
    }
  }
  return { data: out, width: height, height: width };
}
