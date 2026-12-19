/**
 * Dobles del scope de `office-host` y del hilo de LibreOffice para probar el
 * puente (`office-host/uno-bridge.ts`) sin WebAssembly: un `self` con
 * `importScripts`, `Module` y `FS`, y un `MessagePort` donde "el hilo" responde
 * lo que el test le diga.
 */

import {
  ZETA_RUN_THREAD_SCRIPT,
  ZETA_THREAD_STARTED,
  type ThreadConvertRequest,
  type ThreadResponse,
} from "../../office-host/protocol.js";
import type { BridgePort, BridgeScope, LowaModule } from "../../office-host/uno-bridge.js";

export interface FakeBridgeOptions {
  /** `soffice.js` no crea `Module.uno_main`. */
  readonly noUnoMain?: boolean;
  /** `soffice.js` no deja `FS`. */
  readonly noFs?: boolean;
  /** `importScripts` lanza (el archivo no existe o no carga). */
  readonly importFails?: boolean;
  /** `FS.writeFile` lanza. */
  readonly writeFails?: boolean;
  /** `FS.readFile` lanza. */
  readonly readFails?: boolean;
  /** El hilo nunca avisa `start`: queda esperando. */
  readonly threadNeverStarts?: boolean;
}

export interface FakeBridge {
  readonly scope: BridgeScope;
  /** Lo que el host le mandó al hilo. */
  readonly sent: unknown[];
  readonly imported: string[];
  readonly files: Map<string, Uint8Array>;
  readonly unlinked: string[];
  /** Qué hace el hilo con cada `convert`; por defecto escribe un PDF y termina. */
  onConvert: (request: ThreadConvertRequest, reply: (message: ThreadResponse) => void) => void;
  /** El hilo le dice algo al host. */
  emit(message: unknown): void;
  module(): LowaModule | undefined;
}

export function createFakeBridge(options: FakeBridgeOptions = {}): FakeBridge {
  const sent: unknown[] = [];
  const imported: string[] = [];
  const files = new Map<string, Uint8Array>();
  const unlinked: string[] = [];
  const port: BridgePort = {
    onmessage: null,
    postMessage(message) {
      sent.push(message);
      const { cmd } = message as { readonly cmd: string };
      if (cmd === ZETA_RUN_THREAD_SCRIPT) {
        if (options.threadNeverStarts !== true) setTimeout(() => bridge.emit({ cmd: "start" }), 0);
      } else if (cmd === "convert") {
        bridge.onConvert(message as ThreadConvertRequest, (reply) => bridge.emit(reply));
      }
    },
  };
  const scope: BridgeScope = {
    importScripts(...urls) {
      if (options.importFails === true) throw new Error("no se pudo cargar soffice.js");
      imported.push(...urls);
      if (options.noUnoMain !== true && scope.Module !== undefined) {
        scope.Module.uno_main = Promise.resolve(port);
      }
      if (options.noFs !== true) {
        scope.FS = {
          writeFile(path, data) {
            if (options.writeFails === true) throw new Error("sin lugar en el disco en memoria");
            files.set(path, data);
          },
          readFile(path) {
            const bytes = files.get(path);
            if (options.readFails === true || bytes === undefined) throw new Error("ENOENT");
            return bytes;
          },
          unlink(path) {
            unlinked.push(path);
            files.delete(path);
          },
        };
      }
      // El hilo de LibreOffice arranca solo después de que el host dejó su manejador.
      setTimeout(() => bridge.emit({ cmd: ZETA_THREAD_STARTED }), 0);
    },
  };
  const bridge: FakeBridge = {
    scope,
    sent,
    imported,
    files,
    unlinked,
    onConvert: (request, reply) => {
      files.set(request.outputPath, new Uint8Array([37, 80, 68, 70]));
      reply({ cmd: "phase", id: request.id, phase: "preprocess" });
      reply({ cmd: "phase", id: request.id, phase: "export" });
      reply({ cmd: "done", id: request.id });
    },
    emit(message) {
      port.onmessage?.({ data: message });
    },
    module: () => scope.Module,
  };
  return bridge;
}
