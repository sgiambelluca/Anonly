/**
 * El puerto del motor hacia `office-host` (`office-host-port.ts`,
 * `Convert_Engine.md` §6.4), con un `Worker` falso: ningún test de Node carga
 * LibreOffice. Cubre el protocolo de mensajes y qué pasa cuando el host se cae.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OfficeHostFailure, type OfficeHostResponse } from "../office-host/protocol.js";
import { createOfficeHost, officeAssetUrl } from "../office-host-port.js";

interface FakeWorker {
  readonly url: string;
  readonly options: WorkerOptions | undefined;
  readonly posted: Array<{ readonly message: unknown; readonly transfer: unknown }>;
  readonly terminate: ReturnType<typeof vi.fn>;
  reply(message: OfficeHostResponse): void;
  crash(message: string): void;
  garble(): void;
}

const created: FakeWorker[] = [];

class StubWorker {
  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  readonly fake: FakeWorker;
  readonly terminate = vi.fn();

  constructor(url: string, options?: WorkerOptions) {
    const emit = (type: string, event: unknown): void => {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    };
    const posted: FakeWorker["posted"] = [];
    this.fake = {
      url,
      options,
      posted,
      terminate: this.terminate,
      reply: (message) => emit("message", { data: message }),
      crash: (message) => emit("error", { message }),
      garble: () => emit("messageerror", {}),
    };
    created.push(this.fake);
    this.postMessage = (message: unknown, transfer?: unknown): void => {
      posted.push({ message, transfer });
    };
  }

  postMessage: (message: unknown, transfer?: unknown) => void;

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
}

const CONVERSION = {
  kind: "writer",
  extension: "docx",
  redlineWaitMs: 1000,
} as const;

function lastWorker(): FakeWorker {
  const worker = created.at(-1);
  if (worker === undefined) throw new Error("no se creó ningún Worker");
  return worker;
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createOfficeHost", () => {
  beforeEach(() => {
    created.length = 0;
    vi.stubGlobal("Worker", StubWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("joins the assets base with the file using a single slash", () => {
    expect(officeAssetUrl("/lowa/", "office-host.js")).toBe("/lowa/office-host.js");
    expect(officeAssetUrl("/lowa", "office-host.js")).toBe("/lowa/office-host.js");
    expect(officeAssetUrl("app://x/office", "soffice.js")).toBe("app://x/office/soffice.js");
  });

  it("creates a classic Worker from officeAssetsBase and converts once it is ready", async () => {
    const host = createOfficeHost("/lowa/");
    const worker = lastWorker();
    expect(worker.url).toBe("/lowa/office-host.js");
    expect(worker.options).toMatchObject({ type: "classic" });

    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const pending = host.convert({ ...CONVERSION, bytes });
    await settle();
    // Hasta que el host no dice \`ready\`, no se le manda nada.
    expect(worker.posted).toHaveLength(0);

    worker.reply({ cmd: "ready" });
    await settle();
    expect(worker.posted).toHaveLength(1);
    const posted = worker.posted[0];
    expect(posted?.message).toMatchObject({
      cmd: "convert",
      id: 0,
      kind: "writer",
      extension: "docx",
    });
    expect(posted?.transfer).toEqual([bytes]);

    const pdf = new Uint8Array([37, 80, 68, 70]).buffer;
    worker.reply({ cmd: "phase", id: 0, phase: "export" });
    worker.reply({ cmd: "converted", id: 0, pdf });
    await expect(pending).resolves.toBe(pdf);
  });

  it("rejects with the phase the host reports on a failed conversion", async () => {
    const host = createOfficeHost("/lowa");
    const worker = lastWorker();
    worker.reply({ cmd: "ready" });
    const pending = host.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) });
    await settle();

    worker.reply({ cmd: "failed", id: 0, phase: "preprocess", message: "quedan cambios" });

    const failure = await pending.then(
      () => undefined,
      (err: unknown) => err as OfficeHostFailure,
    );
    expect(failure).toBeInstanceOf(OfficeHostFailure);
    expect(failure?.phase).toBe("preprocess");
    expect(failure?.message).toBe("quedan cambios");
  });

  it("reports a crash in the phase it was in, and an unreadable message too", async () => {
    const host = createOfficeHost("/lowa/");
    const worker = lastWorker();
    worker.reply({ cmd: "ready" });
    const crashed = host.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) });
    await settle();
    worker.reply({ cmd: "phase", id: 0, phase: "export" });

    worker.crash("RuntimeError: unreachable");

    const failure = await crashed.then(
      () => undefined,
      (err: unknown) => err as OfficeHostFailure,
    );
    expect(failure?.phase).toBe("export");
    expect(failure?.message).toContain("RuntimeError");

    const second = createOfficeHost("/lowa/");
    const other = lastWorker();
    other.reply({ cmd: "ready" });
    const garbled = second.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) });
    await settle();
    other.garble();
    await expect(garbled).rejects.toMatchObject({ phase: "load" });
  });

  it("fails every conversion in phase load when LibreOffice does not start", async () => {
    const host = createOfficeHost("/lowa/");
    const worker = lastWorker();
    worker.reply({ cmd: "init-failed", message: "no arrancó" });

    await expect(host.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) })).rejects.toMatchObject({
      phase: "load",
      message: "no arrancó",
    });
  });

  it("a host that crashes before any conversion fails the next one", async () => {
    const host = createOfficeHost("/lowa/");
    lastWorker().crash("no se pudo cargar soffice.wasm");

    await expect(host.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) })).rejects.toMatchObject({
      phase: "load",
    });
  });

  it("terminate kills the Worker, rejects what is in flight and refuses new work", async () => {
    const host = createOfficeHost("/lowa/");
    const worker = lastWorker();
    worker.reply({ cmd: "ready" });
    const inFlight = host.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) });
    await settle();

    host.terminate();

    expect(worker.terminate).toHaveBeenCalledTimes(1);
    await expect(inFlight).rejects.toBeInstanceOf(OfficeHostFailure);
    await expect(host.convert({ ...CONVERSION, bytes: new ArrayBuffer(1) })).rejects.toBeInstanceOf(
      OfficeHostFailure,
    );
  });
});
