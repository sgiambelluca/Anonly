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
  type LayoutPage,
} from "@anonly/shared";
import { createMockLogger } from "@anonly/test-utils";
import type * as UtifTypes from "utif2";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConvertEngine } from "../convert.engine.js";
import type { ConvertImageInput, LayoutTarget } from "../convert.types.js";
import {
  decodeAlignDocxOutput,
  decodeConvertOfficeOutput,
  decodeConvertOutput,
  decodeDecryptOfficeOutput,
  decodeCompareFilesOutput,
  decodeEditPdfOutput,
  decodeExtractImagesOutput,
  decodeLayoutToFileOutput,
  decodeFormFieldsOutput,
  decodePdfaCheckOutput,
  decodeRepairPdfOutput,
  decodeInspectPdfOutput,
} from "../decode-output.js";
import { convertWithLibreOffice } from "../office-conversion.js";
import { OfficeHostFailure } from "../office-host/protocol.js";

import { blankPdf, buildWord, installRecoder, wordsFor } from "./fixtures/docx-fixture.js";
import {
  buildBmp,
  buildJpeg,
  buildPng,
  buildTiff,
  solidPixels,
} from "./fixtures/image-fixtures.js";
import { blankLayoutPage, textLayoutPage } from "./fixtures/layout-page.js";
import {
  OFFICE_PASSWORD,
  encryptedFixture,
  pdfWithExtras,
  tamperAgileAttribute,
  unsupportedEncryptedOffice,
} from "./fixtures/office-fixtures.js";
import {
  createFakeDocument,
  createFakeLibreOffice,
  FAKE_PATHS,
  hostMock,
  installFakeHost,
} from "./fixtures/office-test-helpers.js";
import { PDF_PASSWORD, buildPdf } from "./fixtures/pdf-tool-fixtures.js";
import {
  createConvertConfig,
  createConvertContext,
  decoded,
  nativeMock,
} from "./fixtures/test-helpers.js";
import { resetUtifLog, utifLog } from "./fixtures/utif-spy.js";

vi.mock("../decode-native.js", () => ({
  decodeNative: vi.fn(),
  probeNative: vi.fn(),
  thumbnailNative: vi.fn(),
}));
vi.mock("../recode-native.js", () => ({ createNativeRecoder: vi.fn() }));
vi.mock("../office-host-port.js", () => ({ createOfficeHost: vi.fn() }));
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

// ─── Office (ADR-240, ADR-242) ───

const KDF_TIMEOUT_MS = 60_000;
const SOME_PACKAGE = new Uint8Array([1, 2, 3]);

async function failureOf(promise: Promise<unknown>): Promise<EngineError> {
  try {
    await promise;
  } catch (err: unknown) {
    if (err instanceof EngineError) return err;
    throw err;
  }
  throw new Error("se esperaba un error");
}

describe("ConvertEngine — Office, casos de borde (ADR-240, ADR-242)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("an unsupported encryption throws office-encryption before asking for a password", async () => {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);

    for (const kind of ["extensible", "rc4"] as const) {
      for (const password of [undefined, "cualquiera"]) {
        const failure = await failureOf(
          engine.decryptOffice(
            {
              documentId: "doc-1",
              buffer: unsupportedEncryptedOffice(kind),
              ...(password !== undefined ? { password } : {}),
            },
            ctx,
          ),
        );

        expect(failure.code).toBe(EngineErrorCode.FORMAT_UNSUPPORTED);
        expect(failure.engineId).toBe("core");
        expect(failure.details).toEqual({ reason: "office-encryption" });
      }
    }
    // Nunca pidió la contraseña.
    expect(ctx.bus.emit).not.toHaveBeenCalled();
  });

  it(
    "a tampered Agile HMAC throws OFFICE_CONVERT_FAILED in phase decrypt",
    async () => {
      const ctx = createConvertContext();
      const engine = new ConvertEngine();
      await engine.init(ctx);
      const tampered = tamperAgileAttribute(encryptedFixture("MSO2013"), "encryptedHmacValue");

      const failure = await failureOf(
        engine.decryptOffice(
          { documentId: "doc-1", buffer: tampered, password: OFFICE_PASSWORD },
          ctx,
        ),
      );

      expect(failure.code).toBe(EngineErrorCode.OFFICE_CONVERT_FAILED);
      expect(failure.engineId).toBe("convert");
      expect(failure.details).toEqual({ phase: "decrypt" });
    },
    KDF_TIMEOUT_MS,
  );

  it("an unreadable container or EncryptionInfo throws OFFICE_CONVERT_FAILED in phase decrypt", async () => {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);

    const notOle = await failureOf(
      engine.decryptOffice({ documentId: "doc-1", buffer: new Uint8Array(900).buffer }, ctx),
    );
    expect(notOle.details).toEqual({ phase: "decrypt" });

    const noStreams = await failureOf(
      engine.decryptOffice(
        { documentId: "doc-1", buffer: unsupportedEncryptedOffice("rc4").slice(0, 600) },
        ctx,
      ),
    );
    expect(noStreams.details).toEqual({ phase: "decrypt" });
  });

  it(
    "the password never reaches the office host, a log or an error",
    async () => {
      const secret = "clave-de-prueba-ZZ-9137";
      const ctx = createConvertContext();
      const engine = new ConvertEngine();
      await engine.init(ctx);
      const host = installFakeHost(() => Promise.resolve(new ArrayBuffer(8)));

      const wrong = await failureOf(
        engine.decryptOffice(
          { documentId: "doc-1", buffer: encryptedFixture("MSO2007"), password: secret },
          ctx,
        ),
      );
      const broken = await failureOf(
        engine.decryptOffice(
          {
            documentId: "doc-1",
            buffer: tamperAgileAttribute(encryptedFixture("MSO2010"), "encryptedHmacValue"),
            password: OFFICE_PASSWORD,
          },
          ctx,
        ),
      );
      const unsupported = await failureOf(
        engine.decryptOffice(
          {
            documentId: "doc-1",
            buffer: unsupportedEncryptedOffice("extensible"),
            password: secret,
          },
          ctx,
        ),
      );

      const everything = JSON.stringify([
        wrong.serialize(),
        broken.serialize(),
        unsupported.serialize(),
        vi.mocked(ctx.bus.emit).mock.calls,
        vi.mocked(ctx.logger.info).mock.calls,
        vi.mocked(ctx.logger.warn).mock.calls,
        vi.mocked(ctx.logger.error).mock.calls,
        vi.mocked(ctx.logger.debug).mock.calls,
        host.convert.mock.calls.map((call) => call[0].extension),
      ]);
      expect(everything).not.toContain(secret);
      expect(everything).not.toContain(OFFICE_PASSWORD + '"');
      // Y el conversor ni se creó: el descifrado no lo necesita.
      expect(hostMock.create).not.toHaveBeenCalled();
    },
    KDF_TIMEOUT_MS,
  );

  it("a package with tracked changes left fails in phase preprocess", async () => {
    const document = createFakeDocument({ trackedChanges: true });

    const failure = await convertWithLibreOffice(createFakeLibreOffice(document), FAKE_PATHS, {
      kind: "writer",
    }).then(
      () => undefined,
      (err: unknown) => err as OfficeHostFailure,
    );

    expect(failure).toBeInstanceOf(OfficeHostFailure);
    expect(failure?.phase).toBe("preprocess");
    // Falla cerrado: no exportó nada, y igual cerró el documento.
    expect(document.log).not.toContain("export");
    expect(document.log.at(-1)).toBe("close");
  });

  it("a null load fails in phase load and a crashed host in the current phase", async () => {
    const nothing = await convertWithLibreOffice(createFakeLibreOffice(null), FAKE_PATHS, {
      kind: "calc",
    }).then(
      () => undefined,
      (err: unknown) => err as OfficeHostFailure,
    );
    expect(nothing?.phase).toBe("load");

    const throwing = await convertWithLibreOffice(
      createFakeLibreOffice(() => {
        throw new RangeError("memory access out of bounds");
      }),
      FAKE_PATHS,
      { kind: "impress" },
    ).then(
      () => undefined,
      (err: unknown) => err as OfficeHostFailure,
    );
    expect(throwing?.phase).toBe("load");

    const exportFails = await convertWithLibreOffice(
      createFakeLibreOffice(createFakeDocument({ exportThrows: true, closeThrows: true })),
      FAKE_PATHS,
      { kind: "writer" },
    ).then(
      () => undefined,
      (err: unknown) => err as OfficeHostFailure,
    );
    expect(exportFails?.phase).toBe("export");

    // El motor traduce la fase del host a `OFFICE_CONVERT_FAILED` y cierra el conversor.
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    for (const phase of ["load", "preprocess", "export"] as const) {
      const host = installFakeHost(() =>
        Promise.reject(new OfficeHostFailure(phase, "el host se cayó")),
      );
      const failure = await failureOf(
        engine.convertOffice(
          { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
          ctx,
        ),
      );
      expect(failure.code).toBe(EngineErrorCode.OFFICE_CONVERT_FAILED);
      expect(failure.details).toEqual({ phase });
      expect(host.terminate).toHaveBeenCalledTimes(1);
    }
    // Algo que no es una falla del host se propaga tal cual.
    installFakeHost(() => Promise.reject(new TypeError("otro")));
    await expect(
      engine.convertOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
        ctx,
      ),
    ).rejects.toBeInstanceOf(TypeError);
    // Un PDF que LibreOffice devolvió ilegible: falla en `export`.
    installFakeHost(() => Promise.resolve(new Uint8Array([1, 2, 3]).buffer));
    const unreadable = await failureOf(
      engine.convertOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "pptx" },
        ctx,
      ),
    );
    expect(unreadable.details).toEqual({ phase: "export" });
  });

  it("convertOffice over its timeout throws CONVERT_TIMEOUT with empty details", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "convert-office": 20, "decrypt-office": 20 } }),
    );
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const host = installFakeHost(() => new Promise<ArrayBuffer>(() => undefined));

    const failure = await failureOf(
      engine.convertOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
        ctx,
      ),
    );

    expect(failure.code).toBe(EngineErrorCode.CONVERT_TIMEOUT);
    expect(failure.details).toEqual({});
    expect(failure.retryable).toBe(false);
    // Y el conversor, que quedó en vuelo, se mata.
    expect(host.terminate).toHaveBeenCalledTimes(1);
  });

  it("decryptOffice over its timeout throws CONVERT_TIMEOUT with empty details", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "decrypt-office": 1 } }),
    );
    const engine = new ConvertEngine();
    await engine.init(ctx);

    const failure = await failureOf(
      engine.decryptOffice(
        { documentId: "doc-1", buffer: encryptedFixture("MSO2013"), password: OFFICE_PASSWORD },
        ctx,
      ),
    );

    expect(failure.code).toBe(EngineErrorCode.CONVERT_TIMEOUT);
    expect(failure.details).toEqual({});
  });

  it("a Word cancelled while it is cleaned never creates a converter", async () => {
    const controller = new AbortController();
    const ctx = createConvertContext({ abortSignal: controller.signal });
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const host = installFakeHost(() => new Promise<ArrayBuffer>(() => undefined));
    installRecoder();
    hostMock.create.mockClear();

    const pending = engine.convertOffice(
      { documentId: "doc-1", buffer: await buildWord(), sourceFormat: "docx" },
      ctx,
    );
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(CancelledError);
    // La limpieza en vuelo no se interrumpe: se espera a que termine.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(hostMock.create).not.toHaveBeenCalled();
    expect(host.convert).not.toHaveBeenCalled();
  });

  it("cancel aborts a convertOffice in flight and closes the converter", async () => {
    const controller = new AbortController();
    const ctx = createConvertContext({ abortSignal: controller.signal });
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const host = installFakeHost(() => new Promise<ArrayBuffer>(() => undefined));

    const pending = engine.convertOffice(
      { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
      ctx,
    );
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(CancelledError);
    expect(host.terminate).toHaveBeenCalledTimes(1);
    // Ya abortado, ni arranca.
    await expect(
      engine.convertOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
        ctx,
      ),
    ).rejects.toBeInstanceOf(CancelledError);
    await expect(
      engine.decryptOffice({ documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer }, ctx),
    ).rejects.toBeInstanceOf(CancelledError);
  });

  it("rejects an Office input that is not valid with InvalidInputError", async () => {
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const empty = new ArrayBuffer(0);

    await expect(
      engine.convertOffice({ documentId: "doc-1", buffer: empty, sourceFormat: "docx" }, ctx),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      engine.convertOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "png" as never },
        ctx,
      ),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      engine.convertOffice(
        { documentId: "", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
        ctx,
      ),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      engine.decryptOffice({ documentId: "doc-1", buffer: empty }, ctx),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      engine.decryptOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, password: "" },
        ctx,
      ),
    ).rejects.toBeInstanceOf(InvalidInputError);
    const disposed = new ConvertEngine();
    await expect(
      disposed.convertOffice(
        { documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer, sourceFormat: "xlsx" },
        ctx,
      ),
    ).rejects.toBeInstanceOf(EngineNotInitializedError);
    await engine.dispose();
    await expect(
      engine.decryptOffice({ documentId: "doc-1", buffer: SOME_PACKAGE.slice().buffer }, ctx),
    ).rejects.toBeInstanceOf(EngineDisposedError);
  });

  it("decodeDecryptOfficeOutput and decodeConvertOfficeOutput reject malformed values", async () => {
    const pdf = await pdfWithExtras();
    const valid = { pdf: pdf.slice().buffer, pageCount: 2 };

    expect(decodeConvertOfficeOutput(valid)).toEqual(valid);
    expect(
      decodeDecryptOfficeOutput({ package: SOME_PACKAGE.slice().buffer }).package.byteLength,
    ).toBe(3);

    for (const bad of [
      null,
      undefined,
      {},
      "texto",
      { pageCount: 1 },
      { pdf: new ArrayBuffer(0), pageCount: 1 },
      { pdf: valid.pdf, pageCount: "2" },
      { pdf: valid.pdf, pageCount: 0 },
      { pdf: valid.pdf, pageCount: 1.5 },
      { output: valid },
    ]) {
      expect(() => decodeConvertOfficeOutput(bad)).toThrow(InvalidInputError);
    }
    for (const bad of [
      null,
      {},
      { package: new ArrayBuffer(0) },
      { package: new Uint8Array(3) },
      { result: { package: SOME_PACKAGE.buffer } },
    ]) {
      expect(() => decodeDecryptOfficeOutput(bad)).toThrow(InvalidInputError);
    }
  });
});

const WORD_WITH_HIDDEN_BOX =
  "<w:p><w:r><w:t>Cuerpo visible del documento</w:t></w:r></w:p><w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Cuadro invisible</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>";

describe("ConvertEngine — el Word limpio, casos de borde (ADR-243)", () => {
  async function wordInput(
    ctx: EngineContext,
  ): Promise<{ engine: ConvertEngine; clean: ArrayBuffer }> {
    installRecoder();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    installFakeHost(() => blankPdf(1));
    const out = await engine.convertOffice(
      {
        documentId: "d",
        buffer: await buildWord({ body: WORD_WITH_HIDDEN_BOX }),
        sourceFormat: "docx",
      },
      ctx,
    );
    return { engine, clean: out.cleanPackage as ArrayBuffer };
  }

  const alignInput = async (
    clean: ArrayBuffer,
  ): Promise<Parameters<ConvertEngine["alignDocx"]>[0]> => ({
    documentId: "d",
    cleanPackage: clean.slice(0),
    intermediatePdf: await blankPdf(1),
    pages: [wordsFor("Cuerpo visible del documento")],
    drawnImages: [],
  });

  it("an align failure throws OFFICE_CONVERT_FAILED in phase align", async () => {
    const ctx = createConvertContext();
    const { engine, clean } = await wordInput(ctx);
    // LibreOffice falla al convertir el documento chico.
    installFakeHost(() => Promise.reject(new OfficeHostFailure("export", "falló el filtro")));
    const failure = await engine.alignDocx(await alignInput(clean), ctx).then(
      () => undefined,
      (err: unknown) => err as EngineError,
    );
    expect(failure?.code).toBe(EngineErrorCode.OFFICE_CONVERT_FAILED);
    expect(failure?.details).toEqual({ phase: "align" });
    // Un paquete que no se puede alinear, igual.
    const broken = await engine
      .alignDocx(
        { ...(await alignInput(clean)), cleanPackage: new Uint8Array([1, 2, 3]).buffer },
        ctx,
      )
      .then(
        () => undefined,
        (err: unknown) => err as EngineError,
      );
    expect(broken?.details).toEqual({ phase: "align" });
  });

  it("alignDocx over its timeout throws CONVERT_TIMEOUT with empty details", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "align-docx": 20 } }),
    );
    const { engine, clean } = await wordInput(ctx);
    installFakeHost(() => new Promise<ArrayBuffer>(() => undefined));
    const failure = await engine.alignDocx(await alignInput(clean), ctx).then(
      () => undefined,
      (err: unknown) => err as EngineError,
    );
    expect(failure?.code).toBe(EngineErrorCode.CONVERT_TIMEOUT);
    expect(failure?.details).toEqual({});
  });

  it("a Word that cannot be cleaned throws OFFICE_CONVERT_FAILED in phase clean", async () => {
    installRecoder();
    const ctx = createConvertContext();
    const engine = new ConvertEngine();
    await engine.init(ctx);
    const failure = await engine
      .convertOffice(
        { documentId: "d", buffer: new Uint8Array([1, 2, 3]).buffer, sourceFormat: "docx" },
        ctx,
      )
      .then(
        () => undefined,
        (err: unknown) => err as EngineError,
      );
    expect(failure?.code).toBe(EngineErrorCode.OFFICE_CONVERT_FAILED);
    expect(failure?.details).toEqual({ phase: "clean" });
    expect(hostMock.create).not.toHaveBeenCalled();
  });

  it("alignDocx rejects an input that does not match its PDF", async () => {
    const ctx = createConvertContext();
    const { engine, clean } = await wordInput(ctx);
    const input = await alignInput(clean);
    await expect(engine.alignDocx({ ...input, pages: [] }, ctx)).rejects.toBeInstanceOf(
      InvalidInputError,
    );
    await expect(
      engine.alignDocx({ ...input, intermediatePdf: new ArrayBuffer(0) }, ctx),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(engine.alignDocx({ ...input, documentId: "" }, ctx)).rejects.toBeInstanceOf(
      InvalidInputError,
    );
  });

  it("decodeDecryptOfficeOutput, decodeConvertOfficeOutput and decodeAlignDocxOutput reject malformed values", () => {
    const buffer = new Uint8Array([1]).buffer;
    const bad: ReadonlyArray<unknown> = [
      null,
      {},
      { pdf: new ArrayBuffer(0) },
      { output: { pdf: buffer, pageCount: 1 } },
    ];
    for (const value of bad) {
      expect(() => decodeConvertOfficeOutput(value)).toThrow(InvalidInputError);
      expect(() => decodeDecryptOfficeOutput(value)).toThrow(InvalidInputError);
      expect(() => decodeAlignDocxOutput(value)).toThrow(InvalidInputError);
    }
    expect(() => decodeConvertOfficeOutput({ pdf: buffer, pageCount: 0 })).toThrow(
      InvalidInputError,
    );
    // Los campos de un Word van juntos o ninguno.
    expect(() =>
      decodeConvertOfficeOutput({ pdf: buffer, pageCount: 1, cleanPackage: buffer }),
    ).toThrow(InvalidInputError);
    expect(
      decodeConvertOfficeOutput({
        pdf: buffer,
        pageCount: 1,
        cleanPackage: buffer,
        docxTextLength: 3,
        docxFigureText: true,
      }),
    ).toEqual({
      pdf: buffer,
      pageCount: 1,
      cleanPackage: buffer,
      docxTextLength: 3,
      docxFigureText: true,
    });
    expect(() => decodeAlignDocxOutput({ alignment: buffer, extraPageCount: -1 })).toThrow(
      InvalidInputError,
    );
    expect(() =>
      decodeAlignDocxOutput({ alignment: buffer, extraPageCount: 1, extraPdf: buffer }),
    ).toThrow(InvalidInputError);
    expect(decodeAlignDocxOutput({ alignment: buffer, extraPageCount: 0 })).toEqual({
      alignment: buffer,
      extraPageCount: 0,
    });
    expect(
      decodeAlignDocxOutput({
        alignment: buffer,
        extraPageCount: 2,
        extraPdf: buffer,
        mergedPdf: buffer,
      }),
    ).toEqual({
      alignment: buffer,
      extraPageCount: 2,
      extraPdf: buffer,
      mergedPdf: buffer,
    });
  });
});

describe("ConvertEngine — casos límite de «Convertir archivos» (ADR-257)", () => {
  async function engineWith(ctx: EngineContext): Promise<ConvertEngine> {
    const engine = new ConvertEngine();
    await engine.init(ctx);
    return engine;
  }

  const source = (buffer: ArrayBuffer, password?: string) => ({
    tool: "inspect" as const,
    documentId: "f",
    buffer,
    ...(password !== undefined ? { password } : {}),
  });

  it("a missing or wrong PDF password throws PDF_PASSWORD_REQUIRED with incorrect", async () => {
    const logger = createMockLogger();
    const ctx = createConvertContext({ logger });
    const engine = await engineWith(ctx);
    const locked = await buildPdf({ encrypt: { userPassword: PDF_PASSWORD, modifying: true } });
    const restricted = await buildPdf({ encrypt: { userPassword: "", modifying: false } });
    const cases = [
      { buffer: locked, password: undefined, incorrect: false },
      { buffer: locked, password: "otra-clave", incorrect: true },
      // Se abre sin contraseña, pero restringe la edición: también la pide.
      { buffer: restricted, password: undefined, incorrect: false },
      { buffer: restricted, password: "", incorrect: false },
      { buffer: restricted, password: "otra-clave", incorrect: true },
    ];
    for (const { buffer, password, incorrect } of cases) {
      for (const run of [
        () => engine.inspectPdf(source(buffer.slice(0), password), ctx),
        () =>
          engine.mergePdfs(
            {
              tool: "merge",
              documentId: "f",
              sources: [
                { buffer: buffer.slice(0), ...(password !== undefined ? { password } : {}) },
              ],
            },
            ctx,
          ),
      ]) {
        const error = await run().then(
          () => undefined,
          (err: unknown) => err as EngineError,
        );
        expect(error).toMatchObject({
          code: EngineErrorCode.PDF_PASSWORD_REQUIRED,
          engineId: "convert",
          retryable: false,
          details: { incorrect },
        });
        expect(JSON.stringify(error?.serialize())).not.toContain("otra-clave");
      }
    }
    const logged = JSON.stringify(
      [logger.debug, logger.info, logger.warn, logger.error].map((fn) => vi.mocked(fn).mock.calls),
    );
    expect(logged).not.toContain("otra-clave");
    expect(logged).not.toContain(PDF_PASSWORD);
  });

  it("an unreadable PDF throws PDF_TOOL_FAILED with reason open", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const garbage = () => new TextEncoder().encode("esto no es un PDF").buffer;
    await expect(engine.inspectPdf(source(garbage()), ctx)).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "inspect", reason: "open" },
    });
    await expect(
      engine.mergePdfs({ tool: "merge", documentId: "f", sources: [{ buffer: garbage() }] }, ctx),
    ).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "merge", reason: "open" },
    });
  });

  it("layoutToFile fails without tables or without text", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    const write = (page: LayoutPage, target: LayoutTarget) =>
      engine.layoutToFile({ documentId: "f", pages: [page], target }, ctx);

    const cases = [
      [textLayoutPage(), { format: "xlsx", sheets: "per-table" }, "excel", "no-tables"],
      [blankLayoutPage(), { format: "md" }, "markdown", "no-text"],
      [blankLayoutPage(), { format: "txt" }, "text", "no-text"],
    ] as const;
    for (const [page, target, tool, reason] of cases) {
      await expect(write(page, target)).rejects.toMatchObject({
        code: EngineErrorCode.PDF_TOOL_FAILED,
        details: { tool, reason },
      });
    }
    // Un Word sin texto sale.
    const word = await write(blankLayoutPage(), { format: "docx" });
    expect(word.bytes.byteLength).toBeGreaterThan(0);
    // Cualquier otra falla del escritor.
    const broken = JSON.parse('{"drawingImages":[]}') as LayoutPage;
    await expect(write(broken, { format: "docx" })).rejects.toMatchObject({
      details: { tool: "word", reason: "write" },
    });
  });

  it("layoutToFile writes a PowerPoint and reports the pages left as images", async () => {
    const engine = new ConvertEngine();
    const ctx = createConvertContext();
    await engine.init(ctx);
    const unread: LayoutPage = { ...blankLayoutPage(), unread: true };
    const result = await engine.layoutToFile(
      { documentId: "f", pages: [textLayoutPage(), unread], target: { format: "pptx" } },
      ctx,
    );
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result).toMatchObject({ imagePages: [0], unreadPages: [] });
  });

  it("layoutToFile over its timeout throws CONVERT_TIMEOUT", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "layout-to-file": 500 } }),
    );
    const engine = await engineWith(ctx);
    // Reloj controlado: cada lectura avanza 1000 ms.
    let clock = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
    try {
      await expect(
        engine.layoutToFile(
          { documentId: "f", pages: [textLayoutPage()], target: { format: "md" } },
          ctx,
        ),
      ).rejects.toMatchObject({ code: EngineErrorCode.CONVERT_TIMEOUT, details: {} });
    } finally {
      now.mockRestore();
    }
  });

  /** Un reloj que avanza lo mismo en cada turno que cede el motor. */
  function slowClock(ms: number): { readonly restore: () => void } {
    let clock = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const realSetTimeout = globalThis.setTimeout;
    const timer = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      delay?: number,
    ) => {
      if (delay === 0) clock += ms;
      return realSetTimeout(run, delay);
    }) as typeof setTimeout);
    return {
      restore: () => {
        now.mockRestore();
        timer.mockRestore();
      },
    };
  }

  it("layoutToFile renews its deadline after each page and stops between pages when cancelled", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "layout-to-file": 500 } }),
    );
    const engine = await engineWith(ctx);
    const pages = Array.from({ length: 5 }, () => textLayoutPage());
    const input = { documentId: "f", pages, target: { format: "md" } } as const;
    const clock = slowClock(400);
    try {
      // Cinco páginas de 400 ms: 2 s en total, y ninguna pasa el plazo.
      await expect(engine.layoutToFile(input, ctx)).resolves.toMatchObject({ unreadPages: [] });
    } finally {
      clock.restore();
    }

    const controller = new AbortController();
    const cancelled = engine.layoutToFile(input, { ...ctx, abortSignal: controller.signal });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
  });

  it("editPdf renews its deadline while it advances", async () => {
    const ctx = createConvertContext(
      undefined,
      createConvertConfig({ timeouts: { "pdf-tool": 500 } }),
    );
    const engine = await engineWith(ctx);
    const pdf = await buildPdf({ pages: Array.from({ length: 5 }, () => ({ size: [100, 100] })) });
    const input = {
      documentId: "f",
      sources: [{ buffer: pdf }],
      edit: { tool: "pdfa", images: [] },
    } as const;
    const clock = slowClock(400);
    try {
      await expect(engine.editPdf(input, ctx)).resolves.toMatchObject({ parts: [{}] });
    } finally {
      clock.restore();
    }
  });

  it("a PDF over maxPageCount throws PDF_TOOL_FAILED with reason pages", async () => {
    const ctx = createConvertContext(undefined, createConvertConfig({ maxPageCount: 2 }));
    const engine = await engineWith(ctx);
    const three = await buildPdf({
      pages: [{ size: [100, 100] }, { size: [100, 100] }, { size: [100, 100] }],
    });
    const two = await buildPdf({ pages: [{ size: [100, 100] }, { size: [100, 100] }] });
    await expect(engine.inspectPdf(source(three.slice(0)), ctx)).rejects.toMatchObject({
      details: { tool: "inspect", reason: "pages" },
    });
    // Al unir, lo que no puede pasar el tope es el PDF que sale.
    await expect(
      engine.mergePdfs(
        {
          tool: "merge",
          documentId: "f",
          sources: [{ buffer: two.slice(0) }, { buffer: two.slice(0) }],
        },
        ctx,
      ),
    ).rejects.toMatchObject({
      code: EngineErrorCode.PDF_TOOL_FAILED,
      details: { tool: "merge", reason: "pages" },
    });
  });
  it("joining ranges over maxPageCount throws PDF_TOOL_FAILED with reason pages", async () => {
    const ctx = createConvertContext(undefined, createConvertConfig({ maxPageCount: 2 }));
    const engine = await engineWith(ctx);
    const pdf = await buildPdf({ pages: [{ size: [100, 100] }, { size: [100, 100] }] });
    const ranges = [
      { from: 0, to: 1 },
      { from: 0, to: 0 },
    ];
    const run = (join: boolean) =>
      engine.editPdf(
        {
          documentId: "doc",
          sources: [{ buffer: pdf.slice(0) }],
          edit: { tool: "split", split: { by: "ranges", ranges, join } },
        },
        ctx,
      );
    expect((await run(false)).parts).toHaveLength(2);
    await expect(run(true)).rejects.toMatchObject({ details: { tool: "split", reason: "pages" } });
  });

  it("decodeInspectPdfOutput rejects malformed values", () => {
    const valid = {
      pageCount: 1,
      signed: false,
      encrypted: false,
      textlessPages: 0,
      hiddenTextPages: 0,
    };
    expect(decodeInspectPdfOutput(valid)).toEqual(valid);
    for (const value of [
      null,
      {},
      { ...valid, pageCount: "1" },
      { ...valid, pageCount: -1 },
      { ...valid, pageCount: 1.5 },
      { ...valid, signed: undefined },
      { ...valid, encrypted: "no" },
      { ...valid, textlessPages: undefined },
      { ...valid, hiddenTextPages: -1 },
      { output: valid },
    ]) {
      expect(() => decodeInspectPdfOutput(value)).toThrow(InvalidInputError);
    }
  });

  it("merge and the tools reject empty input and honour cancellation", async () => {
    const ctx = createConvertContext();
    const engine = await engineWith(ctx);
    await expect(
      engine.mergePdfs({ tool: "merge", documentId: "f", sources: [] }, ctx),
    ).rejects.toThrow(InvalidInputError);
    await expect(engine.inspectPdf(source(new ArrayBuffer(0)), ctx)).rejects.toThrow(
      InvalidInputError,
    );
    await expect(
      engine.officeToPdf(
        {
          documentId: "f",
          buffer: new ArrayBuffer(1),
          sourceFormat: "docx",
          options: undefined as never,
        },
        ctx,
      ),
    ).rejects.toThrow(InvalidInputError);

    const controller = new AbortController();
    controller.abort();
    const aborted = createConvertContext({ abortSignal: controller.signal });
    const pdf = await buildPdf();
    await expect(engine.inspectPdf(source(pdf.slice(0)), aborted)).rejects.toMatchObject({
      code: EngineErrorCode.CANCELLED,
    });
    await expect(
      engine.mergePdfs(
        { tool: "merge", documentId: "f", sources: [{ buffer: pdf.slice(0) }] },
        aborted,
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.CANCELLED });
  });
});

describe("ConvertEngine — salidas nuevas (ADR-258)", () => {
  it("decodeLayoutToFileOutput rejects malformed values", () => {
    const valid = { bytes: new ArrayBuffer(2), imagePages: [1], unreadPages: [] };
    expect(decodeLayoutToFileOutput(valid)).toEqual(valid);
    for (const value of [
      null,
      "texto",
      {},
      { ...valid, bytes: new ArrayBuffer(0) },
      { ...valid, bytes: [1, 2] },
      { ...valid, imagePages: undefined },
      { ...valid, imagePages: [-1] },
      { ...valid, unreadPages: [0.5] },
      { ...valid, unreadPages: ["0"] },
    ]) {
      expect(() => decodeLayoutToFileOutput(value)).toThrow(InvalidInputError);
    }
  });

  it("every new output is decoded", () => {
    const image = { bytes: new ArrayBuffer(2), format: "png", widthPx: 1, heightPx: 1 };
    const valid = { images: [image], complete: false };
    expect(decodeExtractImagesOutput(valid)).toEqual(valid);
    for (const value of [
      null,
      {},
      { images: [] },
      { complete: true },
      { images: [{ ...image, format: "gif" }], complete: true },
      { output: valid },
    ]) {
      expect(() => decodeExtractImagesOutput(value)).toThrow(InvalidInputError);
    }

    const pdf = new ArrayBuffer(3);
    const edited = { parts: [{ pdf, unchanged: true as const, overLimit: true as const }] };
    expect(decodeEditPdfOutput(edited)).toEqual(edited);
    expect(decodeRepairPdfOutput({ pdf, pages: 2 })).toEqual({ pdf, pages: 2 });
    expect(decodePdfaCheckOutput({ imagePages: [0, 3] })).toEqual({ imagePages: [0, 3] });
    for (const value of [null, {}, { parts: [] }, { parts: [{ pdf, unchanged: false }] }]) {
      expect(() => decodeEditPdfOutput(value)).toThrow(InvalidInputError);
    }
    for (const value of [null, {}, { pdf, pages: 0 }, { pdf: new ArrayBuffer(0), pages: 1 }]) {
      expect(() => decodeRepairPdfOutput(value)).toThrow(InvalidInputError);
    }
    for (const value of [null, {}, { imagePages: [-1] }, { imagePages: ["0"] }]) {
      expect(() => decodePdfaCheckOutput(value)).toThrow(InvalidInputError);
    }

    const widget = { pageIndex: 0, bbox: { x: 0, y: 0, width: 1, height: 1 } };
    const field = { name: "a", kind: "text", widgets: [widget], values: [] };
    const form = { pages: [{ width: 1, height: 1 }], fields: [field] };
    expect(decodeFormFieldsOutput(form)).toBe(form);
    for (const value of [
      null,
      {},
      { pages: [], fields: {} },
      { ...form, pages: [{ width: 1 }] },
      { ...form, fields: [{ ...field, kind: "button" }] },
      { ...form, fields: [{ ...field, values: [1] }] },
      { ...form, fields: [{ ...field, widgets: [{ pageIndex: 0 }] }] },
      { ...form, fields: [{ ...field, readOnly: false }] },
    ]) {
      expect(() => decodeFormFieldsOutput(value)).toThrow(InvalidInputError);
    }

    const side = { text: "a", boxes: [widget] };
    const differences = [
      { kind: "changed", what: "text", original: side, modified: side },
      { kind: "added", what: "image", modified: side },
      { kind: "removed", what: "text", original: side },
    ];
    expect(decodeCompareFilesOutput(differences)).toEqual(differences);
    for (const value of [
      null,
      {},
      [null],
      [{ kind: "moved", what: "text", original: side, modified: side }],
      [{ kind: "added", what: "sound", modified: side }],
      [{ kind: "added", what: "text", original: side, modified: side }],
      [{ kind: "removed", what: "text", original: side, modified: side }],
      [{ kind: "changed", what: "text", original: side }],
      [{ kind: "added", what: "text", modified: { text: "a", boxes: [] } }],
      [{ kind: "added", what: "text", modified: { text: "a", boxes: [{ pageIndex: 0 }] } }],
    ]) {
      expect(() => decodeCompareFilesOutput(value)).toThrow(InvalidInputError);
    }
  });
});
