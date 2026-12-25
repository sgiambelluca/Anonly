import { extname, join } from "node:path";

/**
 * La carpeta de «Exportar varios» (ADR-280 §2). Mientras está elegida, las
 * copias se guardan ahí sin preguntar por cada una. Nunca pisa un archivo.
 */
export interface SaveFolder {
  /** Pide la carpeta. Devuelve solo su nombre, o `null` si se canceló. */
  readonly choose: () => Promise<string | null>;
  /** La siguiente descarga vuelve a preguntar dónde. */
  readonly end: () => void;
  /** Dónde va la descarga, o `null` si le corresponde la ventana de guardar. */
  readonly pathFor: (url: string, filename: string) => string | null;
}

export interface SaveFolderDeps {
  /** La carpeta elegida, con su ruta. */
  readonly ask: () => Promise<string | null>;
  readonly exists: (path: string) => boolean;
  readonly nameOf: (path: string) => string;
}

export function createSaveFolder({ ask, exists, nameOf }: SaveFolderDeps): SaveFolder {
  let folder: string | null = null;
  return {
    async choose() {
      folder = await ask();
      return folder === null ? null : nameOf(folder);
    },
    end() {
      folder = null;
    },
    pathFor(url, filename) {
      if (folder === null || !url.startsWith("blob:")) return null;
      const extension = extname(filename);
      const stem = filename.slice(0, filename.length - extension.length);
      let path = join(folder, filename);
      for (let n = 2; exists(path); n += 1) path = join(folder, `${stem} (${n})${extension}`);
      return path;
    },
  };
}
