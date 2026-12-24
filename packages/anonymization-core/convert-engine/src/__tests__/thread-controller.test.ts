/**
 * El hilo de LibreOffice (`office-host/thread-controller.ts`, `office-thread.ts`
 * y `thread-wrap.ts`, ADR-248), con un `zetajs` falso.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ThreadConvertRequest } from "../office-host/protocol.js";
import { attachOfficeThread } from "../office-host/thread-controller.js";
import { wrapZetaHelperThread } from "../office-host/thread-wrap.js";

import { createFakeThreadZetajs } from "./fixtures/office-uno-fake.js";

const REQUEST: ThreadConvertRequest = {
  cmd: "convert",
  id: 4,
  kind: "writer",
  inputPath: "/tmp/input.docx",
  outputPath: "/tmp/output.pdf",
};

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("thread-controller", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("takes the faithful path when the request brings the options", async () => {
    const { zetajs, port, uno } = createFakeThreadZetajs();
    attachOfficeThread(zetajs);

    port.send({
      ...REQUEST,
      faithful: {
        wordComments: true,
        wordTrackedChanges: false,
        excelFit: "none" as const,
        powerPointNotes: false,
      },
    });
    await settle();

    expect(uno.properties.get("ShowChanges")).toBe(false);
    expect(uno.properties.has("RecordChanges")).toBe(false);
  });

  it("announces start and converts a request, reporting each phase", async () => {
    const { zetajs, port, uno } = createFakeThreadZetajs();
    attachOfficeThread(zetajs);
    expect(port.posted).toEqual([{ cmd: "start" }]);

    port.send(REQUEST);
    await settle();

    expect(port.posted.slice(1)).toEqual([
      { cmd: "phase", id: 4, phase: "load" },
      { cmd: "phase", id: 4, phase: "preprocess" },
      { cmd: "phase", id: 4, phase: "export" },
      { cmd: "done", id: 4 },
    ]);
    expect(uno.stores[0]?.url).toBe("file:///tmp/output.pdf");
  });

  it("reports a failure with its phase, and one that is not an OfficeHostFailure with the current one", async () => {
    const closed = createFakeThreadZetajs({ opens: false });
    attachOfficeThread(closed.zetajs);
    closed.port.send(REQUEST);
    await settle();
    expect(closed.port.posted.at(-1)).toEqual({
      cmd: "failed",
      id: 4,
      phase: "load",
      message: "LibreOffice no abrió el archivo",
    });

    // Una falla que no es del conversor (el puerto se cae al avisar la fase): cuenta en la fase en curso.
    const odd = createFakeThreadZetajs();
    attachOfficeThread(odd.zetajs);
    odd.port.postMessage = (message) => {
      if (message.cmd === "phase") throw new Error("el puerto se cerró");
      odd.port.posted.push(message);
    };
    odd.port.send(REQUEST);
    await settle();
    expect(odd.port.posted.at(-1)).toEqual({
      cmd: "failed",
      id: 4,
      phase: "load",
      message: "el puerto se cerró",
    });
  });

  it("converts one request at a time, in order, and ignores other commands", async () => {
    const { zetajs, port } = createFakeThreadZetajs();
    attachOfficeThread(zetajs);

    port.send(REQUEST);
    port.send({ ...REQUEST, id: 5 });
    const unknownRequest: ThreadConvertRequest = JSON.parse('{"cmd":"otra-cosa","id":6}');
    port.send(unknownRequest);
    await settle();

    const done = port.posted.filter((message) => message.cmd === "done");
    expect(done).toEqual([
      { cmd: "done", id: 4 },
      { cmd: "done", id: 5 },
    ]);
  });

  it("the thread script attaches to the zetajs that zetaHelper leaves in the global store", async () => {
    const { zetajs, port } = createFakeThreadZetajs();
    vi.stubGlobal("zetajsStore", { zetajs });

    await import("../office-host/office-thread.js");

    expect(port.posted).toEqual([{ cmd: "start" }]);
  });

  it("the thread script fails loudly when zetajs is not loaded", async () => {
    await expect(import("../office-host/office-thread.js")).rejects.toThrow("zetajs");
  });

  it("the wrap script hands the thread to zetaHelper and lets a failed import surface", async () => {
    const wrapThread = vi.fn();
    const load = vi.fn(() => Promise.resolve({ zetaHelperWrapThread: wrapThread }));

    await wrapZetaHelperThread(load, "app://local/lowa/zetaHelper.js");
    expect(load).toHaveBeenCalledWith("app://local/lowa/zetaHelper.js");
    expect(wrapThread).toHaveBeenCalledTimes(1);

    await expect(
      wrapZetaHelperThread(() => Promise.reject(new Error("404")), "./zetaHelper.js"),
    ).rejects.toThrow("404");
  });
});
