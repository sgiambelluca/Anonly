/** Los colores y las letras con que se escribe sobre un PDF (ADR-272). Módulo puro. */

import type { PdfFontFamily } from "@anonly/anonymization-core";

/** El color va sobre el papel, así que no cambia con el tema. */
export const DRAW_COLORS = [
  { name: "Negro", hex: "#111827" },
  { name: "Gris", hex: "#6b7280" },
  { name: "Rojo", hex: "#dc2626" },
  { name: "Azul", hex: "#2563eb" },
  { name: "Verde", hex: "#16a34a" },
  { name: "Amarillo", hex: "#facc15" },
] as const;
export type DrawColor = (typeof DRAW_COLORS)[number]["hex"];

export const DRAW_FONTS: ReadonlyArray<{ readonly value: PdfFontFamily; readonly label: string }> =
  [
    { value: "helvetica", label: "Helvetica" },
    { value: "times", label: "Times" },
    { value: "courier", label: "Courier" },
  ];
/** La letra de la pantalla que mide lo mismo que la del PDF. */
export const FONT_CSS: Readonly<Record<PdfFontFamily, string>> = {
  helvetica: "Helvetica, Arial, sans-serif",
  times: "'Times New Roman', Times, serif",
  courier: "'Courier New', Courier, monospace",
};
export const FONT_SIZES = [8, 10, 12, 14, 18, 24, 36] as const;

export const LINE_WIDTHS = [
  { value: 1, label: "Fino" },
  { value: 2, label: "Medio" },
  { value: 4, label: "Grueso" },
] as const;
