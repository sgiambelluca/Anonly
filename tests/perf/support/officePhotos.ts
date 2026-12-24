/** JPEG sintéticos de 12 MP para los Word con fotos. Se guardan para no generarlos en cada medición. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "@playwright/test";

const COUNT = 12;
const DIRECTORY = join(".measure", "office-photos");
const fileOf = (i: number) => join(DIRECTORY, `foto-${i}.jpg`);

export async function createOfficePhotos(page: Page): Promise<void> {
  await mkdir(DIRECTORY, { recursive: true });
  for (let i = 0; i < COUNT; i += 1) {
    const data = await page.evaluate((seed) => {
      const canvas = document.createElement("canvas");
      canvas.width = 4000;
      canvas.height = 3000;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Sin canvas");
      // Manchas de distinto tamaño: comprime como una foto, no como un color liso.
      let x = seed * 7919 + 1;
      const next = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32;
      for (let n = 0; n < 60000; n += 1) {
        context.fillStyle = `hsl(${next() * 360} ${30 + next() * 40}% ${20 + next() * 60}%)`;
        context.fillRect(next() * 4000, next() * 3000, 8 + next() * 90, 8 + next() * 90);
      }
      return canvas.toDataURL("image/jpeg", 0.8).slice("data:image/jpeg;base64,".length);
    }, i);
    await writeFile(fileOf(i), Buffer.from(data, "base64"));
  }
}

export function readOfficePhotos(): Promise<Uint8Array[]> {
  return Promise.all(Array.from({ length: COUNT }, (_, i) => readFile(fileOf(i))));
}
