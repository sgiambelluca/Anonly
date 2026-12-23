/**
 * Predicado de «píxel presente» de ADR-162, que `orientation-kernel.ts` usa
 * para `inkRatio` (ADR-190 §3).
 */
export function isPixelPresent(
  r: number | undefined,
  g: number | undefined,
  b: number | undefined,
  alpha: number | undefined,
): boolean {
  return alpha !== 0 && (r !== 255 || g !== 255 || b !== 255);
}
