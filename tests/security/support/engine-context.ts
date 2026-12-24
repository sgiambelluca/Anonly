/** El `EngineContext` mínimo de los tests de seguridad: bus y logger sin efecto, config completa. */
import { DEFAULT_DETECTION_CONFIG, type EngineConfig, type EngineContext } from "@anonly/shared";

export function createEngineConfig(): EngineConfig {
  return {
    workerPool: {
      pdfPoolSize: 1,
      ocrPoolSize: 1,
      nerPoolSize: 1,
      renderPoolSize: 1,
      maxQueuePerPool: { pdf: 32, ocr: 8, ner: 8, render: 32 },
      timeouts: {
        "pdf-parse": 30000,
        "ocr-page": 60000,
        "ocr-orient": 60000,
        "ner-page": 20000,
        "render-page": 10000,
        "export-page": 30000,
        "convert-image": 30000,
        "convert-office": 120000,
        "decrypt-office": 60000,
        "align-docx": 60000,
        "office-to-pdf": 120000,
        "pdf-tool": 120000,
        "pdf-layout": 30000,
        "layout-to-file": 120000,
        "recode-image": 30000,
        "compare-files": 120000,
      },
      maxRetries: {
        "pdf-parse": 1,
        "ocr-page": 2,
        "ocr-orient": 0,
        "ner-page": 1,
        "render-page": 1,
        "export-page": 1,
        "convert-image": 0,
        "convert-office": 0,
        "decrypt-office": 0,
        "align-docx": 0,
        "office-to-pdf": 0,
        "pdf-tool": 0,
        "pdf-layout": 0,
        "layout-to-file": 0,
        "recode-image": 0,
        "compare-files": 0,
      },
      baseRetryDelayMs: 250,
      maxRetryDelayMs: 2000,
      cancelSlaMs: 200,
      idleDisposeMs: 60000,
      nerIdleDisposeMs: 15000,
    },
    pdf: { maxPageCount: 10000 },
    ner: {
      modelId: "test",
      quantization: "q8",
      confidenceThreshold: 0.7,
      batchSize: 1,
      enabled: false,
    },
    ocr: {
      languages: ["spa"],
      dpi: 300,
      maxLiveImageBytes: 128 * 1024 * 1024,
      readHiddenLayer: false,
    },
    grouping: { similarityThreshold: 0.88, minAliasFrequency: 1 },
    render: { previewScale: 1, fullScale: 2.08, jpegQuality: 0.85, cachePages: 16 },
    export: { defaultDpi: 150, defaultImageFormat: "jpeg", defaultJpegQuality: 0.85 },
    detection: DEFAULT_DETECTION_CONFIG,
    convert: {
      maxImagePixels: 50_000_000,
      maxImageSide: 16_384,
      docxCloseWorkerChars: 0,
      docxMaxChars: 4_000_000,
    },
  };
}

export function createEngineContext(): EngineContext {
  return {
    bus: {
      on: () => () => undefined,
      once: () => () => undefined,
      off: () => undefined,
      emit: () => undefined,
      emitAsync: () => Promise.resolve(),
    },
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    cache: {
      get: () => undefined,
      set: () => undefined,
      delete: () => undefined,
      clear: () => undefined,
      size: 0,
      bytes: 0,
    },
    abortSignal: new AbortController().signal,
    config: createEngineConfig(),
  };
}
