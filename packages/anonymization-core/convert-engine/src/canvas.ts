/**
 * Un lienzo que solo va y vuelve de píxeles (ADR-261): nace en memoria común, sin
 * copiarse a la placa, y se suelta al terminar sin esperar al recolector.
 */
export async function withCanvas<T>(
  width: number,
  height: number,
  draw: (context: OffscreenCanvasRenderingContext2D, canvas: OffscreenCanvas) => T | Promise<T>,
): Promise<T> {
  const canvas = new OffscreenCanvas(width, height);
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("OffscreenCanvas sin contexto 2d.");
    return await draw(context, canvas);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
