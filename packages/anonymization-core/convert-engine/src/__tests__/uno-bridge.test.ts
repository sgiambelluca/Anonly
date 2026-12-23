/**
 * El puente del host con LibreOffice (`office-host/uno-bridge.ts`, ADR-248), con
 * un scope y un hilo falsos: ningún test de Node carga el WebAssembly.
 */

import { describe, expect, it } from "vitest";

import {
  ZETA_RUN_THREAD_SCRIPT,
  OfficeHostFailure,
  type OfficeHostPhase,
  type ThreadConvertRequest,
} from "../office-host/protocol.js";
import {
  OFFICE_ASSET_FILES,
  buildLowaModule,
  startLibreOffice,
  type HostConversion,
} from "../office-host/uno-bridge.js";

import { createFakeBridge } from "./fixtures/office-bridge-helpers.js";

const BASE = "app://local/lowa/";

function conversion(overrides: Partial<HostConversion> = {}): HostConversion {
  return {
    kind: "writer",
    extension: "docx",
    bytes: new Uint8Array([1, 2, 3]),
    onPhase: () => undefined,
    ...overrides,
  };
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (err: unknown) => err,
  );
}

describe("uno-bridge", () => {
  it("builds the Module with every URL under the assets base", () => {
    const module = buildLowaModule("app://local/lowa");

    expect(module.uno_scripts).toEqual([
      "app://local/lowa/zeta.js",
      "app://local/lowa/office-thread-wrap.js",
    ]);
    expect(module.modUrlDir).toBe(BASE);
    expect(module.locateFile("soffice.wasm")).toBe("app://local/lowa/soffice.wasm");
    expect(module.canvas).toBeNull();
    expect(module.mainScriptUrlOrBlob.type).toBe("text/javascript");
  });

  it("starts the thread module from the assets base, as a module", async () => {
    const bridge = createFakeBridge();
    await startLibreOffice(BASE, bridge.scope);

    expect(bridge.imported).toEqual(["app://local/lowa/soffice.js"]);
    expect(bridge.sent).toEqual([
      {
        cmd: ZETA_RUN_THREAD_SCRIPT,
        threadJs: `${BASE}${OFFICE_ASSET_FILES.thread}`,
        threadJsType: "module",
      },
    ]);
  });

  it("writes the package, asks the thread, reports the phases and reads the PDF", async () => {
    const bridge = createFakeBridge();
    const host = await startLibreOffice(BASE, bridge.scope);
    const phases: OfficeHostPhase[] = [];
    let request: ThreadConvertRequest | undefined;
    const inner = bridge.onConvert;
    bridge.onConvert = (received, reply) => {
      request = received;
      // El paquete ya está en el sistema de archivos cuando el hilo lo pide.
      expect(Array.from(bridge.files.get(received.inputPath) ?? [])).toEqual([1, 2, 3]);
      inner(received, reply);
    };

    const pdf = await host.convert(conversion({ onPhase: (phase) => phases.push(phase) }));

    expect(Array.from(pdf)).toEqual([37, 80, 68, 70]);
    expect(phases).toEqual(["load", "preprocess", "export"]);
    expect(request).toEqual({
      cmd: "convert",
      id: 0,
      kind: "writer",
      inputPath: "/tmp/input.docx",
      outputPath: "/tmp/output.pdf",
    });
    // Nada queda en el sistema de archivos en memoria.
    expect(bridge.unlinked).toEqual(["/tmp/input.docx", "/tmp/output.pdf"]);
    expect(bridge.files.size).toBe(0);
  });

  it("passes the faithful options to the thread", async () => {
    const bridge = createFakeBridge();
    const host = await startLibreOffice(BASE, bridge.scope);
    let request: ThreadConvertRequest | undefined;
    const inner = bridge.onConvert;
    bridge.onConvert = (received, reply) => {
      request = received;
      inner(received, reply);
    };
    const faithful = {
      wordComments: true,
      wordTrackedChanges: false,
      excelFit: "none" as const,
      powerPointNotes: false,
    };

    await host.convert({ ...conversion({ onPhase: () => undefined }), faithful });

    expect(request?.faithful).toEqual(faithful);
  });

  it("rejects with the phase the thread reports", async () => {
    const bridge = createFakeBridge();
    const host = await startLibreOffice(BASE, bridge.scope);
    bridge.onConvert = (request, reply) =>
      reply({ cmd: "failed", id: request.id, phase: "preprocess", message: "quedan cambios" });

    const failure = await failureOf(host.convert(conversion()));

    expect(failure).toBeInstanceOf(OfficeHostFailure);
    expect(failure).toMatchObject({ phase: "preprocess", message: "quedan cambios" });
    expect(bridge.files.size).toBe(0);
  });

  it("fails in phase load when the package cannot be written", async () => {
    const bridge = createFakeBridge({ writeFails: true });
    const host = await startLibreOffice(BASE, bridge.scope);

    const failure = await failureOf(host.convert(conversion()));

    expect(failure).toMatchObject({ phase: "load" });
    expect((failure as Error).message).toContain("sin lugar en el disco en memoria");
  });

  it("fails in phase export when the PDF cannot be read", async () => {
    const bridge = createFakeBridge({ readFails: true });
    const host = await startLibreOffice(BASE, bridge.scope);

    const failure = await failureOf(host.convert(conversion({ extension: "xlsx", kind: "calc" })));

    expect(failure).toMatchObject({ phase: "export" });
  });

  it("converts one document at a time and keeps going after a failure", async () => {
    const bridge = createFakeBridge();
    const host = await startLibreOffice(BASE, bridge.scope);
    const order: number[] = [];
    bridge.onConvert = (request, reply) => {
      order.push(request.id);
      if (request.id === 0) {
        reply({ cmd: "failed", id: 0, phase: "load", message: "no abrió" });
      } else {
        bridge.files.set(request.outputPath, new Uint8Array([7]));
        reply({ cmd: "done", id: request.id });
      }
    };

    const first = failureOf(host.convert(conversion()));
    const second = host.convert(conversion({ kind: "impress", extension: "pptx" }));

    expect(await first).toBeInstanceOf(OfficeHostFailure);
    expect(Array.from(await second)).toEqual([7]);
    expect(order).toEqual([0, 1]);
  });

  it("ignores messages that are not from the protocol", async () => {
    const bridge = createFakeBridge();
    const host = await startLibreOffice(BASE, bridge.scope);

    bridge.emit("texto suelto");
    bridge.emit(null);
    bridge.emit({ sinCmd: true });
    bridge.emit({ cmd: "phase", id: 99, phase: "load" });
    bridge.emit({ cmd: "done", id: 99 });
    bridge.emit({ cmd: "failed", id: 99, phase: "load", message: "de otro trabajo" });

    expect(Array.from(await host.convert(conversion()))).toEqual([37, 80, 68, 70]);
  });

  it("fails to start when soffice.js does not load or does not open the UNO channel", async () => {
    const broken = createFakeBridge({ importFails: true });
    await expect(startLibreOffice(BASE, broken.scope)).rejects.toThrow("soffice.js");

    const noChannel = createFakeBridge({ noUnoMain: true });
    await expect(startLibreOffice(BASE, noChannel.scope)).rejects.toThrow("canal UNO");
  });

  it("fails a conversion in phase load when soffice.js left no file system", async () => {
    const bridge = createFakeBridge({ noFs: true });
    const host = await startLibreOffice(BASE, bridge.scope);

    const failure = await failureOf(host.convert(conversion()));

    expect(failure).toMatchObject({ phase: "load" });
  });
});
