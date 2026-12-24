/**
 * El puerto del motor hacia `office-host`, el Worker clásico anidado que corre
 * LibreOffice (`Convert_Engine.md` §6.4). Es la frontera de mensajes que los
 * tests de Node mockean (§14): ningún test de Node carga LibreOffice.
 *
 * El host se crea con el primer trabajo que lo necesita, **dentro** del Worker
 * del pool `convert`. Terminar ese Worker termina también el anidado.
 */

import type { OfficePdfOptions } from "@anonly/shared";

import {
  OfficeHostFailure,
  type OfficeDocumentKind,
  type OfficeExportAs,
  type OfficeHostConvertRequest,
  type OfficeHostPhase,
  type OfficeHostResponse,
  type OfficeInputFormat,
} from "./office-host/protocol.js";

export interface OfficeHostConversion {
  readonly kind: OfficeDocumentKind;
  readonly extension: OfficeInputFormat;
  /** El paquete en claro; se transfiere al host. */
  readonly bytes: ArrayBuffer;
  /** Solo el camino de §6.8: viaja tal cual en el pedido. */
  readonly faithful?: OfficePdfOptions;
  /** Ausente es `"pdf"` (§6.20). */
  readonly exportAs?: OfficeExportAs;
}

export interface OfficeHost {
  /** Resuelve con el PDF que dibuja LibreOffice (o el paquete, con `exportAs: "ooxml"`), o rechaza con `OfficeHostFailure`. */
  convert(conversion: OfficeHostConversion): Promise<ArrayBuffer>;
  /** Mata el host: libera su memoria y rechaza lo que esté en vuelo. */
  terminate(): void;
}

/** Une el prefijo de `officeAssetsBase` con un archivo, con una sola barra. */
export function officeAssetUrl(base: string, file: string): string {
  return `${base.endsWith("/") ? base : `${base}/`}${file}`;
}

interface Pending {
  readonly resolve: (pdf: ArrayBuffer) => void;
  readonly reject: (err: OfficeHostFailure) => void;
}

/**
 * Crea el Worker clásico `office-host.js` (servido en `officeAssetsBase`, nunca
 * desde un CDN) y espera su `ready`. Un host que se cae o no arranca rechaza
 * con la fase en la que estaba (`"load"` hasta el primer `phase`).
 */
export function createOfficeHost(base: string): OfficeHost {
  const worker = new Worker(officeAssetUrl(base, "office-host.js"), {
    type: "classic",
    name: "anonly-office-host",
  });
  let phase: OfficeHostPhase = "load";
  let nextId = 0;
  let terminated = false;
  const pending = new Map<number, Pending>();
  let markReady!: () => void;
  let failReady!: (err: OfficeHostFailure) => void;
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    failReady = reject;
  });
  // Un rechazo sin nadie esperando (el host se cae antes de la primera conversión) no es un error no manejado.
  ready.catch(() => undefined);

  const failAll = (failure: OfficeHostFailure): void => {
    failReady(failure);
    for (const entry of pending.values()) entry.reject(failure);
    pending.clear();
  };

  worker.addEventListener("message", (event: MessageEvent<OfficeHostResponse>) => {
    const message = event.data;
    switch (message.cmd) {
      case "ready":
        markReady();
        break;
      case "init-failed":
        failAll(new OfficeHostFailure("load", message.message));
        break;
      case "phase":
        phase = message.phase;
        break;
      case "converted": {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        entry?.resolve(message.pdf);
        break;
      }
      case "failed": {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        entry?.reject(new OfficeHostFailure(message.phase, message.message));
        break;
      }
    }
  });
  // El WebAssembly que se cae (`RuntimeError`) cuenta en la fase en la que estaba.
  worker.addEventListener("error", (event: ErrorEvent) => {
    failAll(new OfficeHostFailure(phase, `el host de LibreOffice se cayó: ${event.message}`));
  });
  worker.addEventListener("messageerror", () => {
    failAll(new OfficeHostFailure(phase, "el host de LibreOffice devolvió un mensaje ilegible"));
  });

  return {
    async convert(conversion) {
      if (terminated) throw new OfficeHostFailure(phase, "el host de LibreOffice ya está cerrado");
      await ready;
      const id = nextId;
      nextId += 1;
      phase = "load";
      const result = new Promise<ArrayBuffer>((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      const request: OfficeHostConvertRequest = { cmd: "convert", id, ...conversion };
      worker.postMessage(request, [conversion.bytes]);
      return result;
    },
    terminate() {
      terminated = true;
      worker.terminate();
      const failure = new OfficeHostFailure(phase, "el host de LibreOffice se cerró");
      failReady(failure);
      for (const entry of pending.values()) entry.reject(failure);
      pending.clear();
    },
  };
}
