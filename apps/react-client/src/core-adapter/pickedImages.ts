/** Las imágenes que el usuario pone en un PDF. Duran mientras la pantalla está abierta, y no van al disco. */

import type { PickedImage } from "../components/convert/pickedImage.js";

/** El lado más largo, en píxeles: sobra para imprimirla en toda la hoja. */
const MAX_SIDE = 2400;

/** Una que se cambió puede seguir puesta en la página: se sueltan todas juntas. */
let urls: string[] = [];

export async function keepCanvas(
  canvas: OffscreenCanvas,
  format: "png" | "jpeg" = "png",
): Promise<PickedImage> {
  const blob = await canvas.convertToBlob({ type: `image/${format}`, quality: 0.92 });
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return {
    url,
    image: {
      bytes: await blob.arrayBuffer(),
      format,
      widthPx: canvas.width,
      heightPx: canvas.height,
    },
  };
}

/** `null` si no es una imagen que se pueda leer. */
export async function readImage(file: File): Promise<PickedImage | null> {
  try {
    const picture = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(picture.width * scale)),
      Math.max(1, Math.round(picture.height * scale)),
    );
    const context = canvas.getContext("2d");
    if (context === null) return null;
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    // Un JPG no tiene partes transparentes, y como PNG pesaría mucho más.
    return await keepCanvas(canvas, file.type === "image/jpeg" ? "jpeg" : "png");
  } catch {
    return null;
  }
}

export function forgetImages(): void {
  for (const url of urls) URL.revokeObjectURL(url);
  urls = [];
}
