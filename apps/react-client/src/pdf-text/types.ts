/** Lo que se ve y se cambia del texto de un PDF (ADR-285). Todo en puntos, como se ve la página. */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TextLine extends Box {
  /** `página:orden`. Sale siempre igual del mismo archivo. */
  readonly id: string;
  readonly text: string;
  readonly fontSize: number;
  readonly color: string;
  readonly family: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
  /** En grados; 0 es derecho. */
  readonly angle: number;
}

export interface LineEdit {
  /** Vacío: el renglón se borra. */
  readonly text?: string;
  readonly color?: string;
  readonly fontSize?: number;
  /** Cuánto se corrió. */
  readonly dx?: number;
  readonly dy?: number;
}
export type LineEdits = Readonly<Record<string, LineEdit>>;

export interface PageText {
  readonly width: number;
  readonly height: number;
  readonly lines: readonly TextLine[];
  /** Hay texto, pero metido en un bloque que no se puede tocar, o invisible sobre un escaneo. */
  readonly locked: number;
}

export interface PageImageData {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  /** Los renglones que necesitaron otra letra. */
  readonly substituted: readonly string[];
  /** Dónde quedó cada renglón cambiado. */
  readonly boxes: Readonly<Record<string, Box>>;
}
