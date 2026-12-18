/**
 * `formatChips.ts` — los cinco formatos que lista la zona de carga (ADR-247
 * §2, `Components.md` §13c.1). Datos, no componente.
 *
 * El color de cada formato es el mismo en claro y en oscuro (ADR-247 §7): es
 * la marca del formato, no un token del tema. Desde ADR-250 §2 cada chip lleva
 * un ícono en ese color —de documento, o de imagen en «Imágenes»—, no un punto.
 */

export interface FormatChip {
  readonly label: string;
  /** Color de la marca, igual en los dos temas. */
  readonly color: string;
  /** Qué ícono lleva el chip. */
  readonly icon: "document" | "image";
}

export const FORMAT_CHIPS: ReadonlyArray<FormatChip> = [
  { label: "PDF", color: "#dc2626", icon: "document" },
  { label: "Word", color: "#2563eb", icon: "document" },
  { label: "Excel", color: "#16a34a", icon: "document" },
  { label: "PowerPoint", color: "#ea580c", icon: "document" },
  { label: "Imágenes", color: "#7c3aed", icon: "image" },
];
