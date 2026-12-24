/**
 * El script de `office-host` (`office-host/office-host.ts`): un Worker clásico
 * que arranca LibreOffice y convierte lo que le llega. Se corre con un `self`
 * falso y el puente UNO mockeado: no hay WebAssembly.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OfficeHostFailure,
  type OfficeHostRequest,
  type OfficeHostResponse,
} from "../office-host/protocol.js";
import type { HostConversion, LibreOfficeHost } from "../office-host/uno-bridge.js";

const PDF = new Uint8Array([37, 80, 68, 70]);

/** Un host de LibreOffice que recorre las tres fases y devuelve `PDF`, o falla como se le pida. */
function fakeHost(failWith?: unknown): LibreOfficeHost {
  return {
    convert(conversion: HostConversion) {
      conversion.onPhase("load");
      if (failWith !== undefined) return Promise.reject(failWith as Error);
      conversion.onPhase("preprocess");
      conversion.onPhase("export");
      return Promise.resolve(PDF);
    },
  };
}

const startLibreOffice = vi.fn<(base: string) => Promise<LibreOfficeHost>>();
vi.mock("../office-host/uno-bridge.js", () => ({
  startLibreOffice: (base: string) => startLibreOffice(base),
}));

interface FakeScope {
  readonly posted: Array<{
    readonly message: OfficeHostResponse;
    readonly transfer?: Transferable[];
  }>;
  send(request: OfficeHostRequest): void;
}

async function boot(start: () => Promise<LibreOfficeHost>): Promise<FakeScope> {
  vi.resetModules();
  startLibreOffice.mockImplementation(start);
  let listener: ((event: { readonly data: OfficeHostRequest }) => void) | undefined;
  const posted: FakeScope["posted"] = [];
  vi.stubGlobal("self", {
    location: { href: "app://local/lowa/office-host.js" },
    postMessage: (message: OfficeHostResponse, transfer?: Transferable[]) => {
      posted.push(transfer === undefined ? { message } : { message, transfer });
    },
    addEventListener: (_type: string, fn: typeof listener) => {
      listener = fn;
    },
  });
  await import("../office-host/office-host.js");
  await flush();
  return { posted, send: (request) => listener?.({ data: request }) };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const REQUEST: OfficeHostRequest = {
  cmd: "convert",
  id: 7,
  kind: "writer",
  extension: "docx",
  bytes: new Uint8Array([1, 2, 3]).buffer,
};

describe("office-host", () => {
  beforeEach(() => {
    startLibreOffice.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts LibreOffice from its own directory and announces ready", async () => {
    const scope = await boot(() => Promise.resolve(fakeHost()));

    expect(startLibreOffice).toHaveBeenCalledWith("app://local/lowa/");
    expect(scope.posted.map((entry) => entry.message)).toEqual([{ cmd: "ready" }]);
  });

  it("announces init-failed when LibreOffice does not start", async () => {
    const scope = await boot(() => Promise.reject(new Error("sin puente UNO")));
    expect(scope.posted[0]?.message).toEqual({ cmd: "init-failed", message: "sin puente UNO" });

    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- el caso es justamente que no sea un Error
    const other = await boot(() => Promise.reject("algo que no es un Error"));
    expect(other.posted[0]?.message).toEqual({
      cmd: "init-failed",
      message: "LibreOffice no arrancó",
    });
  });

  it("converts a request, reports the phases and transfers the PDF", async () => {
    const scope = await boot(() => Promise.resolve(fakeHost()));

    scope.send(REQUEST);
    await flush();

    const messages = scope.posted.map((entry) => entry.message);
    expect(
      messages
        .filter((message) => message.cmd === "phase")
        .map((m) => (m as { phase: string }).phase),
    ).toEqual(["load", "preprocess", "export"]);
    const converted = messages.at(-1);
    expect(converted).toMatchObject({ cmd: "converted", id: 7 });
    expect(Array.from(new Uint8Array((converted as { pdf: ArrayBuffer }).pdf))).toEqual([
      37, 80, 68, 70,
    ]);
    expect(scope.posted.at(-1)?.transfer).toHaveLength(1);
  });

  it("reports a failed conversion with its phase, and ignores messages it does not know", async () => {
    const scope = await boot(() =>
      Promise.resolve(fakeHost(new OfficeHostFailure("load", "LibreOffice no abrió el archivo"))),
    );

    scope.send(REQUEST);
    const unknownRequest: OfficeHostRequest = JSON.parse('{"cmd":"otra-cosa"}');
    scope.send(unknownRequest);
    await flush();

    const failed = scope.posted
      .map((entry) => entry.message)
      .find((message) => message.cmd === "failed");
    expect(failed).toMatchObject({ cmd: "failed", id: 7, phase: "load" });
  });

  it("reports a failure that is not an OfficeHostFailure in phase load", async () => {
    const scope = await boot(() => Promise.resolve(fakeHost("un throw que no es un Error")));

    scope.send(REQUEST);
    await flush();

    expect(scope.posted.map((entry) => entry.message)).toContainEqual(
      expect.objectContaining({ cmd: "failed", phase: "load" }),
    );
  });
});
