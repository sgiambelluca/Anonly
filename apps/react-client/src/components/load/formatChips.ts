/**
 * `formatChips.ts` — los cinco formatos que lista la zona de carga (ADR-247
 * §2, `Components.md` §13c.1). Datos, no componente.
 *
 * El color de cada formato es el mismo en claro y en oscuro (ADR-247 §7): es
 * la marca del formato, no un token del tema.
 */

export interface FormatChip {
  readonly label: string;
  /** Color de la marca, igual en los dos temas. */
  readonly color: string;
}

export const FORMAT_CHIPS: ReadonlyArray<FormatChip> = [
  { label: "PDF", color: "#dc2626" },
  { label: "Word", color: "#2563eb" },
  { label: "Excel", color: "#16a34a" },
  { label: "PowerPoint", color: "#ea580c" },
  { label: "Imágenes", color: "#7c3aed" },
];
