/**
 * El puente del host con LibreOffice (`Convert_Engine.md` §6.4, ADR-248): arranca
 * el WebAssembly con `Module.uno_scripts` y le manda las conversiones al hilo de
 * LibreOffice, donde corre UNO (`thread-controller.ts`).
 *
 * El host es el único que toca el sistema de archivos en memoria de Emscripten
 * (`FS`): escribe el paquete en claro, espera al hilo y lee el PDF. Por el canal
 * al hilo solo van rutas y fases.
 *
 * **Toda URL sale de `officeAssetsBase`** (la carpeta del propio `office-host.js`):
 * `soffice.js`, `zeta.js`, el script que envuelve el hilo y el del hilo. El CDN de
 * ZetaOffice que `zetaHelper.js` trae por defecto no se usa nunca (ADR-248 §2), y
 * `zetaHelper.js` no se instancia: este puente hace lo que `ZetaHelperMain` hace,
 * sin su dependencia de `document`.
 */

import type { OfficePdfOptions } from "@anonly/shared";

import {
  OfficeHostFailure,
  ZETA_RUN_THREAD_SCRIPT,
  ZETA_THREAD_STARTED,
  type OfficeDocumentKind,
  type OfficeExportAs,
  type OfficeHostPhase,
  type ThreadConvertRequest,
  type ThreadResponse,
} from "./protocol.js";

/** El `FS` de Emscripten: lo único que el host le pide. */
export interface EmscriptenFs {
  writeFile(path: string, data: Uint8Array): void;
  readFile(path: string): Uint8Array;
  unlink(path: string): void;
}

/** El `MessagePort` que `soffice.js` entrega en `Module.uno_main`. */
export interface BridgePort {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

/** El `Module` de Emscripten, con lo que `soffice.js` y `zeta.js` leen. */
export interface LowaModule {
  readonly canvas: null;
  readonly uno_scripts: readonly string[];
  readonly modUrlDir: string;
  readonly mainScriptUrlOrBlob: Blob;
  locateFile(path: string): string;
  /** Lo agrega `soffice.js` al cargarse. */
  uno_main?: Promise<BridgePort>;
}

/** Lo único del scope de un Worker clásico que el puente usa. */
export interface BridgeScope {
  Module?: LowaModule;
  /** Lo agrega `soffice.js` al cargarse. */
  FS?: EmscriptenFs;
  importScripts(...urls: string[]): void;
}

export interface HostConversion {
  readonly kind: OfficeDocumentKind;
  readonly extension: string;
  /** El paquete en claro. */
  readonly bytes: Uint8Array;
  readonly onPhase: (phase: OfficeHostPhase) => void;
  readonly faithful?: OfficePdfOptions;
  readonly exportAs?: OfficeExportAs;
}

export interface LibreOfficeHost {
  /** Resuelve con lo exportado (el PDF sin limpiar, o el paquete OOXML); rechaza con `OfficeHostFailure`. */
  convert(conversion: HostConversion): Promise<Uint8Array>;
}

/** Los archivos que el host sirve junto a `office-host.js`. */
export const OFFICE_ASSET_FILES = {
  soffice: "soffice.js",
  zeta: "zeta.js",
  threadWrap: "office-thread-wrap.js",
  thread: "office-thread.js",
} as const;

const OUTPUT_PATH = "/tmp/output.pdf";
const OOXML_OUTPUT_PATH = "/tmp/output.ooxml";

/** El scope del Worker clásico en el que corre `office-host.js`. */
declare const self: BridgeScope;

function withTrailingSlash(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

/** El `Module` que `soffice.js` lee al arrancar; todas sus URLs son de `base`. */
export function buildLowaModule(base: string): LowaModule {
  const dir = withTrailingSlash(base);
  return {
    canvas: null,
    uno_scripts: [dir + OFFICE_ASSET_FILES.zeta, dir + OFFICE_ASSET_FILES.threadWrap],
    modUrlDir: dir,
    mainScriptUrlOrBlob: new Blob(
      [`importScripts(${JSON.stringify(dir + OFFICE_ASSET_FILES.soffice)});`],
      {
        type: "text/javascript",
      },
    ),
    locateFile: (path) => dir + path,
  };
}

function describe(err: unknown): string {
  return (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 240);
}

interface Job {
  readonly onPhase: (phase: OfficeHostPhase) => void;
  readonly resolve: () => void;
  readonly reject: (failure: OfficeHostFailure) => void;
}

/**
 * Arranca LibreOffice y espera a que su hilo esté listo. Rechaza si
 * `soffice.js` no carga; el host lo informa como `init-failed`.
 */
export async function startLibreOffice(
  base: string,
  scope: BridgeScope = self,
): Promise<LibreOfficeHost> {
  const dir = withTrailingSlash(base);
  const module = buildLowaModule(dir);
  // Antes de importar `soffice.js`: lo lee al arrancar.
  scope.Module = module;
  scope.importScripts(dir + OFFICE_ASSET_FILES.soffice);
  if (module.uno_main === undefined) throw new Error("soffice.js no creó el canal UNO");
  const port = await module.uno_main;

  const jobs = new Map<number, Job>();
  let nextId = 0;
  let tail: Promise<unknown> = Promise.resolve();

  await new Promise<void>((resolve) => {
    port.onmessage = (event) => {
      const message: unknown = event.data;
      if (typeof message !== "object" || message === null || !("cmd" in message)) return;
      if (message.cmd === ZETA_THREAD_STARTED) {
        // El hilo existe: se le pide su script, un módulo propio de `base`.
        port.postMessage({
          cmd: ZETA_RUN_THREAD_SCRIPT,
          threadJs: dir + OFFICE_ASSET_FILES.thread,
          threadJsType: "module",
        });
        return;
      }
      const response = message as ThreadResponse;
      switch (response.cmd) {
        case "start":
          resolve();
          break;
        case "phase":
          jobs.get(response.id)?.onPhase(response.phase);
          break;
        case "done": {
          const job = jobs.get(response.id);
          jobs.delete(response.id);
          job?.resolve();
          break;
        }
        case "failed": {
          const job = jobs.get(response.id);
          jobs.delete(response.id);
          job?.reject(new OfficeHostFailure(response.phase, response.message));
          break;
        }
      }
    };
  });

  const fileFs = (): EmscriptenFs => {
    if (scope.FS === undefined) throw new Error("soffice.js no expone el sistema de archivos");
    return scope.FS;
  };

  const convertOnce = async (conversion: HostConversion): Promise<Uint8Array> => {
    const inputPath = `/tmp/input.${conversion.extension}`;
    const outputPath = conversion.exportAs === "ooxml" ? OOXML_OUTPUT_PATH : OUTPUT_PATH;
    try {
      conversion.onPhase("load");
      try {
        fileFs().writeFile(inputPath, conversion.bytes);
      } catch (err: unknown) {
        throw new OfficeHostFailure("load", describe(err));
      }
      const id = nextId;
      nextId += 1;
      await new Promise<void>((resolve, reject) => {
        jobs.set(id, { onPhase: conversion.onPhase, resolve, reject });
        const request: ThreadConvertRequest = {
          cmd: "convert",
          id,
          kind: conversion.kind,
          inputPath,
          outputPath,
          ...(conversion.faithful !== undefined ? { faithful: conversion.faithful } : {}),
          ...(conversion.exportAs !== undefined ? { exportAs: conversion.exportAs } : {}),
        };
        port.postMessage(request);
      });
      try {
        return fileFs().readFile(outputPath);
      } catch (err: unknown) {
        throw new OfficeHostFailure("export", describe(err));
      }
    } finally {
      for (const path of [inputPath, outputPath]) {
        try {
          fileFs().unlink(path);
        } catch {
          // el archivo puede no existir si la falla fue antes de crearlo
        }
      }
    }
  };

  return {
    convert(conversion) {
      // De a un documento: el hilo de LibreOffice es uno solo.
      const run = tail.then(() => convertOnce(conversion));
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
