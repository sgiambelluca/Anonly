/**
 * `fontChoice.ts` — con qué letra se escribe lo que la del PDF no tiene (ADR-285). Módulo puro.
 * Arial y Times van con las que todo lector de PDF ya trae. Para las demás se usan las
 * que ya vienen con el conversor de Word: Carlito y Caladea miden igual que Calibri y Cambria.
 */

export interface FontStyle {
  readonly name: string;
  readonly family: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
}

/** Común, negrita, cursiva, y las dos juntas. */
const STANDARD: Readonly<Record<"sans" | "serif", readonly string[]>> = {
  sans: ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"],
  serif: ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"],
};
const FACES = ["Regular", "Bold", "Italic", "BoldItalic"] as const;
const DEJAVU = ["", "-Bold", "-Oblique", "-BoldOblique"] as const;
const LOOKS_LIKE: readonly (readonly [RegExp, string])[] = [
  [/calibri|carlito/i, "Carlito"],
  [/cambria|caladea/i, "Caladea"],
  [/arial\s*-?narrow|liberation\s*sans\s*narrow/i, "LiberationSansNarrow"],
  [/noto\s*serif/i, "NotoSerif"],
  [/noto\s*sans|open\s*sans|segoe|aptos|roboto|lato/i, "NotoSans"],
];

const at = ({ bold, italic }: FontStyle) => (bold ? 1 : 0) + (italic ? 2 : 0);

export interface FontChoice {
  /** Una de las que todo lector trae, o `null` si hay otra más parecida. */
  readonly standard: string | null;
  /** El archivo de la letra. */
  readonly file: string;
}

export function fontChoice(style: FontStyle): FontChoice {
  const name = style.name.replace(/^[A-Z]{6}\+/, "");
  const face = FACES[at(style)] ?? "Regular";
  if (/verdana|dejavu\s*sans(?!\s*mono)/i.test(name))
    return { standard: null, file: `DejaVuSans${DEJAVU[at(style)] ?? ""}.ttf` };
  const found = LOOKS_LIKE.find(([pattern]) => pattern.test(name));
  if (found !== undefined) return { standard: null, file: `${found[1]}-${face}.ttf` };
  if (style.family === "mono") return { standard: null, file: `LiberationMono-${face}.ttf` };
  return {
    standard: STANDARD[style.family][at(style)] ?? null,
    file: `Liberation${style.family === "serif" ? "Serif" : "Sans"}-${face}.ttf`,
  };
}

/** Las que se sacan del conversor. */
export const isReplacementFont = (path: string): boolean =>
  /\/(?:Carlito|Caladea|Liberation(?:Sans|Serif|Mono|SansNarrow)|NotoSans|NotoSerif)-(?:Regular|Bold|Italic|BoldItalic)\.ttf$|\/DejaVuSans(?:-Bold|-Oblique|-BoldOblique)?\.ttf$/.test(
    path,
  );
