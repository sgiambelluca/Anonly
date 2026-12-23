/**
 * `office-host`: el Worker **clásico** anidado donde corre LibreOffice
 * (`Convert_Engine.md` §6.4, ADR-240 §2). Lo crea el motor dentro del Worker del
 * pool `convert`, solo cuando llega un `convert-office`.
 *
 * Es un script clásico, no un módulo: `soffice.js` es un script clásico de
 * Emscripten y se carga con `importScripts`. Se empaqueta en un solo archivo
 * (`apps/react-client/vite.office-host.config.ts`) y se sirve junto a los
 * archivos de LibreOffice, en `officeAssetsBase`.
 *
 * Es pura mensajería: arranca LibreOffice (`uno-bridge.ts`), avisa `ready` y
 * convierte lo que le llega, con el hilo de LibreOffice haciendo el trabajo de
 * UNO (`thread-controller.ts`). El documento solo vive en el sistema de archivos
 * en memoria de Emscripten y el PDF sale de ahí. Ningún
 * mensaje lleva una contraseña (ADR-242 §1).
 */

import { OfficeHostFailure, type OfficeHostRequest, type OfficeHostResponse } from "./protocol.js";
import { startLibreOffice } from "./uno-bridge.js";

/** Lo único del scope global de un Worker que este script usa. */
interface HostScope {
  readonly location: { readonly href: string };
  postMessage(message: OfficeHostResponse, transfer?: Transferable[]): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<OfficeHostRequest>) => void,
  ): void;
}

declare const self: HostScope;

function directoryOf(url: string): string {
  return url.slice(0, url.lastIndexOf("/") + 1);
}

const post = (message: OfficeHostResponse, transfer?: Transferable[]): void => {
  self.postMessage(message, transfer);
};

const started = startLibreOffice(directoryOf(self.location.href));
started.then(
  () => post({ cmd: "ready" }),
  (err: unknown) =>
    post({
      cmd: "init-failed",
      message: err instanceof Error ? err.message.slice(0, 240) : "LibreOffice no arrancó",
    }),
);

self.addEventListener("message", (event) => {
  const request = event.data;
  if (request.cmd !== "convert") return;
  void started.then(async (host) => {
    try {
      const pdf = await host.convert({
        kind: request.kind,
        extension: request.extension,
        bytes: new Uint8Array(request.bytes),
        ...(request.faithful !== undefined ? { faithful: request.faithful } : {}),
        ...(request.exportAs !== undefined ? { exportAs: request.exportAs } : {}),
        onPhase: (phase) => post({ cmd: "phase", id: request.id, phase }),
      });
      const out = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
      post({ cmd: "converted", id: request.id, pdf: out }, [out]);
    } catch (err: unknown) {
      post({
        cmd: "failed",
        id: request.id,
        phase: err instanceof OfficeHostFailure ? err.phase : "load",
        message: err instanceof Error ? err.message.slice(0, 240) : "falló la conversión",
      });
    }
  });
});
