/** El color de cada parte al separar: el mismo en la grilla y en el panel. No cambia con el tema. */
const COLORS = ["#2563eb", "#d97706", "#16a34a", "#9333ea", "#dc2626", "#0891b2"];

export const partColor = (part: number): string => COLORS[part % COLORS.length] ?? "";
