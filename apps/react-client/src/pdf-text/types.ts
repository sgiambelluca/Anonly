/** Lo que se ve y se cambia del texto de un PDF (ADR-285). Todo en puntos, como se ve la página. */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Un párrafo, o un renglón suelto. */
export interface TextBlock extends Box {
  /** `página:orden`. Sale siempre igual del mismo archivo. */
  readonly id: string;
  readonly text: string;
  readonly fontSize: number;
  readonly color: string;
  readonly family: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
  /** De un renglón al siguiente; con uno solo, lo de siempre para esa letra. */
  readonly leading: number;
  /** Hasta dónde puede llegar el texto antes de pasar al renglón de abajo. */
  readonly room: number;
  /** En grados; 0 es derecho. */
  readonly angle: number;
}

export interface TextEdit {
  /** Vacío: se borra. */
  readonly text?: string;
  readonly color?: string;
  readonly fontSize?: number;
  /** Cuánto se corrió. */
  readonly dx?: number;
  readonly dy?: number;
}
export type TextEdits = Readonly<Record<string, TextEdit>>;

export interface PageText {
  readonly width: number;
  readonly height: number;
  readonly blocks: readonly TextBlock[];
  /** Hay texto, pero metido en un bloque que no se puede tocar, o invisible sobre un escaneo. */
  readonly locked: number;
}

export interface PageImageData {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  /** Los textos que necesitaron otra letra. */
  readonly substituted: readonly string[];
  /** Los que crecieron y no había lugar para correr lo de abajo. */
  readonly crowded: readonly string[];
  /** Los signos que no tiene ninguna letra: no se pudieron escribir. */
  readonly missing: readonly string[];
  /** Dónde quedó cada texto que cambió o se corrió. */
  readonly boxes: Readonly<Record<string, Box>>;
}
