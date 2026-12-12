/**
 * Edge del Convert Engine (`core/Convert_Engine.md` §13 y §14): el tope antes
 * de decodificar, los errores de decodificación, el plazo por página, la
 * cancelación y que una sola página decodificada viva a la vez.
 */

import {
  CancelledError,
  EngineDisposedError,
  EngineError,
  EngineErrorCode,
  EngineEvents,
  EngineNotInitializedError,
  InvalidInputError,
  type EngineContext,
} from "@anonly/shared";
import type * as UtifTypes from "utif2";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { ConvertImageInput } from "../convert.types.js";
import { decodeConvertOutput } from "../decode-output.js";

import {
  buildBmp,
  buildJpeg,
  buildPng,
  buildTiff,
  solidPixels,
} from "./fixtures/image-fixtures.js";
import {
  createConvertConfig,
  createConvertContext,
  decoded,
  nativeMock,
} from "./fixtures/test-helpers.js";
import { resetUtifLog, utifLog } from "./fixtures/utif-spy.js";

vi.mock("../decode-native.js", () => ({ decodeNative: vi.fn(), probeNative: vi.fn() }));
vi.mock("utif2", async (importOriginal) => {
  const { wrapUtif } = await import("./fixtures/utif-spy.js");
  return wrapUtif(await importOriginal<typeof UtifTypes>());
});

async function engineFor(ctx: EngineContext): Promise<ConvertEngine> {
  const engine = new ConvertEngine();
  await engine.init(ctx);
  return engine;
}

function input(
  buffer: ArrayBuffer,
  sourceFormat: ConvertImageInput["sourceFormat"],
): ConvertImageInput {
  return { documentId: "doc-edge", buffer, sourceFormat };
}

async function rejection(promise: Promise<unknown>): Promise<EngineError> {
  try {
    await promise;
  } catch (err: unknown) {
    if (err instanceof EngineError) return err;
    throw err;
  }
  throw new Error("se esperaba un rechazo");
}

function grayTiff(
  pages: ReadonlyArray<{ readonly width: number; readonly height: number }>,
): ArrayBuffer {
  return buildTiff(
    pages.map((page) => ({
      width: page.width,
      height: page.height,
      samples: 1 as const,
      pixels: solidPixels(page.width, page.height, [128]),
    })),
  );
}

describe("Convert Engine — edge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetUtifLog();
    nativeMock.decodeNative.mockImplementation(() => Promise.resolve(decoded(12, 8)));
    nativeMock.probeNative.mockResolvedValue({ width: 12, height: 8 });
  });

  it("decodeConvertOutput throws InvalidInputError on a malformed value", () => {
    const valid = { pdf: new ArrayBuffer(8), pageCount: 1 };
    const malformed: ReadonlyArray<unknown> = [
      null,
      undefined,
      "texto",
      {},
      { pageCount: 1 },
      { pdf: new ArrayBuffer(8) },
      { pdf: new ArrayBuffer(8), pageCount: "1" },
      { pdf: new ArrayBuffer(8), pageCount: 0 },
      { pdf: new ArrayBuffer(8), pageCount: 1.5 },
      { pdf: new ArrayBuffer(0), pageCount: 1 },
      { pdf: new Uint8Array(8), pageCount: 1 },
      // Un resultado envuelto: el sobre del transporte no es la salida.
      { output: valid },
    ];
    for (const value of malformed) {
      expect(() => decodeConvertOutput(value)).toThrow(InvalidInputError);
    }
  });

  it("an image over the pixel cap throws IMAGE_TOO_LARGE before decoding", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);

    // 8000 × 8000 = 64 MP, con la cabecera nada más.
    const err = await rejection(
      engine.convertImage(input(buildPng({ width: 8000, height: 8000 }), "png"), ctx),
    );

    expect(err.code).toBe(EngineErrorCode.IMAGE_TOO_LARGE);
    expect(err.engineId).toBe("convert");
    expect(err.retryable).toBe(false);
    expect(err.details).toEqual({ reason: "pixels", width: 8000, height: 8000, pageIndex: 0 });
    expect(nativeMock.decodeNative).not.toHaveBeenCalled();
    expect(nativeMock.probeNative).not.toHaveBeenCalled();
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it("a side over the cap throws IMAGE_TOO_LARGE", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);

    // 17 000 × 100 = 1,7 MP: pasa el tope de píxeles, no el de lado (16 384).
    const err = await rejection(
      engine.convertImage(input(buildBmp({ width: 17_000, height: 100 }), "bmp"), ctx),
    );

    expect(err.code).toBe(EngineErrorCode.IMAGE_TOO_LARGE);
    expect(err.details).toMatchObject({ reason: "side", width: 17_000, height: 100 });
    expect(nativeMock.decodeNative).not.toHaveBeenCalled();
  });

  it("honors the caps of ctx.config.convert", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ convert: { maxImagePixels: 1000, maxImageSide: 40 } }),
    );
    const engine = await engineFor(ctx);

    const pixels = await rejection(
      engine.convertImage(input(buildPng({ width: 40, height: 30 }), "png"), ctx),
    );
    expect(pixels.details).toMatchObject({ reason: "pixels" });
    const side = await rejection(
      engine.convertImage(input(buildPng({ width: 41, height: 2 }), "png"), ctx),
    );
    expect(side.details).toMatchObject({ reason: "side" });
    // Justo en el tope entra.
    await expect(
      engine.convertImage(input(buildPng({ width: 40, height: 25 }), "png"), ctx),
    ).resolves.toMatchObject({ pageCount: 1 });
  });

  it("a TIFF page over the cap fails before decoding the first page", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);
    // La página 0 es chica y válida; la página 1 declara 64 MP (sin datos: solo se lee su cabecera).
    const tiff = buildTiff([
      { width: 4, height: 3, samples: 1, pixels: solidPixels(4, 3, [10]) },
      { width: 8000, height: 8000, samples: 1, pixels: new Uint8Array(0) },
    ]);

    const err = await rejection(engine.convertImage(input(tiff, "tiff"), ctx));

    expect(err.code).toBe(EngineErrorCode.IMAGE_TOO_LARGE);
    expect(err.details).toMatchObject({ reason: "pixels", pageIndex: 1 });
    // Ni la primera página se decodificó, ni se emitió progreso.
    expect(utifLog.calls).toEqual([]);
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it("a TIFF with too many pages throws IMAGE_TOO_LARGE", async () => {
    const ctx = createConvertContext(undefined, createConvertConfig({ maxPageCount: 2 }));
    const engine = await engineFor(ctx);
    const tiff = grayTiff([
      { width: 4, height: 3 },
      { width: 4, height: 3 },
      { width: 4, height: 3 },
    ]);

    const err = await rejection(engine.convertImage(input(tiff, "tiff"), ctx));

    expect(err.code).toBe(EngineErrorCode.IMAGE_TOO_LARGE);
    expect(err.details).toMatchObject({ reason: "pages" });
    expect(utifLog.calls).toEqual([]);
    // Con exactamente `maxPageCount` páginas entra.
    await expect(
      engine.convertImage(
        input(
          grayTiff([
            { width: 4, height: 3 },
            { width: 4, height: 3 },
          ]),
          "tiff",
        ),
        ctx,
      ),
    ).resolves.toMatchObject({ pageCount: 2 });
  });

  it("an arithmetic JPEG throws IMAGE_DECODE_FAILED", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);
    // `createImageBitmap` no lee un JPEG aritmético (SOF9); `embedJpg` sí lo
    // aceptaría, y nadie lo leería después: por eso se decodifica antes.
    nativeMock.probeNative.mockRejectedValue(new Error("The source image could not be decoded."));

    const err = await rejection(
      engine.convertImage(
        input(buildJpeg({ width: 40, height: 30, arithmetic: true }), "jpeg"),
        ctx,
      ),
    );

    expect(err.code).toBe(EngineErrorCode.IMAGE_DECODE_FAILED);
    expect(err.engineId).toBe("convert");
    expect(err.details).toEqual({ pageIndex: 0 });
    expect(nativeMock.probeNative).toHaveBeenCalledTimes(1);
  });

  it("a header that does not match the source format throws IMAGE_DECODE_FAILED", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);

    const err = await rejection(
      engine.convertImage(input(buildPng({ width: 10, height: 10 }), "jpeg"), ctx),
    );

    expect(err.code).toBe(EngineErrorCode.IMAGE_DECODE_FAILED);
    expect(err.details).toEqual({ pageIndex: 0 });
    expect(nativeMock.probeNative).not.toHaveBeenCalled();
    expect(nativeMock.decodeNative).not.toHaveBeenCalled();
  });

  it("a page over the timeout throws CONVERT_TIMEOUT", async () => {
    const ctx = createConvertContext(undefined, createConvertConfig({ timeoutMs: 30 }));
    const engine = await engineFor(ctx);
    // La decodificación nunca termina: el plazo es por página.
    nativeMock.decodeNative.mockReturnValue(new Promise(() => undefined));

    const err = await rejection(
      engine.convertImage(input(buildPng({ width: 12, height: 8 }), "png"), ctx),
    );

    expect(err.code).toBe(EngineErrorCode.CONVERT_TIMEOUT);
    expect(err.engineId).toBe("convert");
    expect(err.retryable).toBe(false);
    expect(err.details).toEqual({ pageIndex: 0 });
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it("a TIFF page whose synchronous work overruns the timeout throws CONVERT_TIMEOUT", async () => {
    const ctx = createConvertContext(undefined, createConvertConfig({ timeoutMs: 50 }));
    const engine = await engineFor(ctx);
    resetUtifLog();
    // Reloj controlado: pasan 1000 ms apenas `utif2` termina de decodificar la página.
    // No hay ningún `await` en el camino: el timer nunca llega a correr.
    const now = vi
      .spyOn(Date, "now")
      .mockImplementation(() => (utifLog.toRGBA8Count > 0 ? 1000 : 0));
    try {
      const err = await rejection(
        engine.convertImage(input(grayTiff([{ width: 4, height: 3 }]), "tiff"), ctx),
      );

      expect(err.code).toBe(EngineErrorCode.CONVERT_TIMEOUT);
      expect(err.details).toEqual({ pageIndex: 0 });
      expect(ctx.bus.emit).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it("maps a native decode failure to IMAGE_DECODE_FAILED", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);
    nativeMock.decodeNative.mockRejectedValue(new Error("InvalidStateError"));
    const failed = await rejection(
      engine.convertImage(input(buildPng({ width: 12, height: 8 }), "png"), ctx),
    );
    expect(failed.code).toBe(EngineErrorCode.IMAGE_DECODE_FAILED);

    // Píxeles que no coinciden con el tamaño que dice el bitmap.
    nativeMock.decodeNative.mockResolvedValue({
      width: 4,
      height: 4,
      rgba: new Uint8ClampedArray(7),
    });
    const inconsistent = await rejection(
      engine.convertImage(input(buildPng({ width: 4, height: 4 }), "png"), ctx),
    );
    expect(inconsistent.code).toBe(EngineErrorCode.IMAGE_DECODE_FAILED);
  });

  it("a TIFF that utif2 cannot read throws IMAGE_DECODE_FAILED with its page", async () => {
    const ctx = createConvertContext();
    const engine = await engineFor(ctx);
    // Compresión desconocida (código 99): `utif2` no deja datos.
    const bytes = buildTiff([
      { width: 4, height: 3, samples: 1, pixels: solidPixels(4, 3, [9]), compression: 99 },
    ]);

    const err = await rejection(engine.convertImage(input(bytes, "tiff"), ctx));

    expect(err.code).toBe(EngineErrorCode.IMAGE_DECODE_FAILED);
    expect(err.details).toEqual({ pageIndex: 0 });
  });

  it("cancel mid-TIFF discards the partial PDF", async () => {
    const abortController = new AbortController();
    const ctx = createConvertContext({ abortSignal: abortController.signal });
    // Se cancela al terminar la primera página.
    vi.mocked(ctx.bus.emit).mockImplementation((_channel, event) => {
      if (event === EngineEvents.CONVERSION_PAGE_FINISHED) abortController.abort();
    });
    const engine = await engineFor(ctx);
    const tiff = grayTiff([
      { width: 4, height: 3 },
      { width: 4, height: 3 },
      { width: 4, height: 3 },
    ]);

    const result = await engine.convertImage(input(tiff, "tiff"), ctx).then(
      (value) => ({ value }),
      (err: unknown) => ({ err }),
    );

    // Cancelado: sin PDF parcial, y sin más `CONVERSION_PAGE_FINISHED` que el de la página 0.
    expect("value" in result).toBe(false);
    expect("err" in result && result.err instanceof CancelledError).toBe(true);
    expect(ctx.bus.emit).toHaveBeenCalledTimes(1);
    expect(utifLog.calls.filter((call) => call.name === "decodeImage")).toHaveLength(1);
  });

  it("rejects an already aborted signal without reading anything", async () => {
    const abortController = new AbortController();
    abortController.abort();
    const ctx = createConvertContext({ abortSignal: abortController.signal });
    const engine = await engineFor(ctx);

    await expect(
      engine.convertImage(input(buildPng({ width: 12, height: 8 }), "png"), ctx),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(nativeMock.decodeNative).not.toHaveBeenCalled();
  });

  it("cancels a page that is still decoding", async () => {
    const abortController = new AbortController();
    const ctx = createConvertContext({ abortSignal: abortController.signal });
    const engine = await engineFor(ctx);
    nativeMock.decodeNative.mockImplementation(() => {
      queueMicrotask(() => abortController.abort());
      return new Promise(() => undefined);
    });

    await expect(
      engine.convertImage(input(buildPng({ width: 12, height: 8 }), "png"), ctx),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it("only one decoded page is alive at a time", async () => {
    const ctx = createConvertContext();
    const log: string[] = [];
    vi.mocked(ctx.bus.emit).mockImplementation((_channel, event) => {
      if (event === EngineEvents.CONVERSION_PAGE_FINISHED) log.push("page");
    });
    const engine = await engineFor(ctx);
    const tiff = grayTiff([
      { width: 4, height: 3 },
      { width: 4, height: 3 },
      { width: 4, height: 3 },
    ]);

    await engine.convertImage(input(tiff, "tiff"), ctx);

    // Cada página se decodifica, se agrega al PDF y se anuncia antes de decodificar la siguiente…
    const decodes = utifLog.calls.filter((call) => call.name === "decodeImage").length;
    expect(decodes).toBe(3);
    expect(log).toEqual(["page", "page", "page"]);
    // …y cuando arranca la siguiente, los píxeles de las anteriores ya se soltaron.
    expect(utifLog.previousReleased).toEqual([true, true, true]);
  });

  it("validates its input and its lifecycle", async () => {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    const valid = input(buildPng({ width: 12, height: 8 }), "png");

    await expect(engine.convertImage(valid, ctx)).rejects.toBeInstanceOf(EngineNotInitializedError);
    await engine.init(ctx);

    const invalid: ReadonlyArray<unknown> = [
      null,
      { ...valid, documentId: "" },
      { ...valid, buffer: new ArrayBuffer(0) },
      { ...valid, buffer: new Uint8Array(8) },
      { ...valid, sourceFormat: "pdf" },
      { ...valid, sourceFormat: "heic" },
      { ...valid, sourceFormat: undefined },
    ];
    for (const candidate of invalid) {
      await expect(engine.convertImage(candidate as ConvertImageInput, ctx)).rejects.toBeInstanceOf(
        InvalidInputError,
      );
    }

    await engine.dispose();
    await expect(engine.convertImage(valid, ctx)).rejects.toBeInstanceOf(EngineDisposedError);
    // Se puede volver a inicializar.
    await engine.init(ctx);
    await expect(engine.convertImage(valid, ctx)).resolves.toMatchObject({ pageCount: 1 });
  });
});
