/**
 * «Convertir con Anonly», el clic derecho de Windows (ADR-258 §12).
 *
 * El explorador abre el programa una vez por archivo, con `--convert <ruta>`. Acá
 * se juntan los que llegan seguidos y se le ofrecen al renderer como tokens de un
 * solo uso con su nombre. La ruta no sale de este módulo.
 */

import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";

export const CONVERT_FLAG = "--convert";

/** Lo que la pantalla acepta. El instalador registra estas mismas (`assets/installer.nsh`). */
export const CONVERT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".pdf",
  ".docx",
  ".xlsx",
  ".pptx",
  ".doc",
  ".xls",
  ".ppt",
  ".odt",
  ".ods",
  ".odp",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".tif",
  ".tiff",
]);

const GATHER_MS = 400;
const MAX_FILES = 100;

export interface ConvertEntry {
  readonly token: string;
  readonly name: string;
}

export interface ConvertFileContent {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** Solo lo que sigue a `--convert`, con ruta absoluta y una extensión de la lista. */
export function convertPathsFrom(argv: ReadonlyArray<unknown>): ReadonlyArray<string> {
  return argv.filter(
    (value, index): value is string => argv[index - 1] === CONVERT_FLAG && isConvertible(value),
  );
}

function isConvertible(value: unknown): boolean {
  return (
    typeof value === "string" &&
    isAbsolute(value) &&
    CONVERT_EXTENSIONS.has(extname(value).toLowerCase())
  );
}

export interface ConvertRequests {
  add(paths: ReadonlyArray<string>): void;
  /** El renderer ya escucha: recién ahí se le manda lo que estaba esperando. */
  ready(): void;
  /** `null` si el token no existe, ya se usó, o el archivo no se puede leer. */
  read(token: unknown): Promise<ConvertFileContent | null>;
}

export function createConvertRequests(
  send: (entries: ReadonlyArray<ConvertEntry>) => void,
): ConvertRequests {
  const paths = new Map<string, string>();
  let arrived: string[] = [];
  let waiting: ConvertEntry[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listening = false;

  const flush = (): void => {
    if (!listening || waiting.length === 0) return;
    send(waiting);
    waiting = [];
  };

  const gather = async (): Promise<void> => {
    const batch = [...new Set(arrived)].slice(0, MAX_FILES);
    arrived = [];
    const common = await Promise.all(
      batch.map((path) =>
        stat(path).then(
          (info) => info.isFile(),
          () => false,
        ),
      ),
    );
    for (const path of batch.filter((_path, index) => common[index] === true)) {
      const token = randomUUID();
      paths.set(token, path);
      waiting.push({ token, name: basename(path) });
    }
    flush();
  };

  return {
    add(found) {
      if (found.length === 0) return;
      arrived.push(...found);
      clearTimeout(timer);
      timer = setTimeout(() => void gather(), GATHER_MS);
    },
    ready() {
      listening = true;
      flush();
    },
    async read(token) {
      const path = typeof token === "string" ? paths.get(token) : undefined;
      if (path === undefined) return null;
      paths.delete(token as string);
      try {
        return { name: basename(path), bytes: await readFile(path) };
      } catch {
        return null;
      }
    },
  };
}
