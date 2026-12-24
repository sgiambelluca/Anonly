/**
 * Defaults de `EngineConfig` (Contracts.md §6, "Constantes nombradas") +
 * merge con el `Partial<EngineConfig>` de `createCore(config?)`.
 *
 * Ajuste dinámico por hardware (`07_Performance_Strategy.md` §5.1): si
 * `navigator.deviceMemory < 4` GB o `navigator.hardwareConcurrency < 4`, los
 * pools de OCR/NER bajan a 1 y PDF/Render a 2 ("serializar" OCR y NER en
 * dispositivos chicos). `navigator.deviceMemory` es una extensión no
 * estándar (Device Memory API) ausente de los tipos DOM de TypeScript y del
 * runtime Node de los tests; se lee de forma defensiva.
 */

import { validateUserEntityType } from "@anonly/grouping-engine";
import type {
  EngineConfig,
  EngineConfigOverrides,
  ILogger,
  UserEntityTypeDefinition,
  WorkerJobType,
} from "@anonly/shared";
import { DEFAULT_DETECTION_CONFIG, IMAGE_MAX_PIXELS, IMAGE_MAX_SIDE } from "@anonly/shared";

const DEFAULT_TIMEOUTS: Readonly<Record<WorkerJobType, number>> = {
  "pdf-parse": 30_000,
  "ocr-page": 60_000,
  "ocr-orient": 60_000,
  "ner-page": 20_000,
  "render-page": 10_000,
  "export-page": 30_000,
  "convert-image": 30_000,
  "convert-office": 120_000,
  "decrypt-office": 60_000,
  "align-docx": 60_000,
  "office-to-pdf": 120_000,
  "pdf-tool": 120_000,
  "pdf-layout": 30_000,
  "layout-to-file": 120_000,
  "recode-image": 30_000,
  "compare-files": 120_000,
};

const DEFAULT_MAX_RETRIES: Readonly<Record<WorkerJobType, number>> = {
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
};

// ADR-034 §7: default 32 para PDF/Render, 8 para OCR/NER.
const DEFAULT_MAX_QUEUE_PER_POOL: Readonly<Record<"pdf" | "ocr" | "ner" | "render", number>> = {
  pdf: 32,
  ocr: 8,
  ner: 8,
  render: 32,
};

// ADR-143 §3: OCR_MAX_LIVE_IMAGE_BYTES (Contracts.md, "Constantes nombradas").
// Admite cuatro A4 a 300 dpi (33,2 MiB cada una) vivas a la vez — el doble de
// `ocrPoolSize: 2` del perfil normal, valor de partida que H-10 confirma o
// corrige con medición.
const DEFAULT_OCR_MAX_LIVE_IMAGE_BYTES = 128 * 1024 * 1024;

export interface DeviceHints {
  readonly deviceMemory?: number;
  readonly hardwareConcurrency?: number;
}

type NavigatorWithDeviceMemory = Navigator & { readonly deviceMemory?: number };

/** Lectura defensiva de las señales de hardware; `{}` si no hay `navigator` (Node, tests). */
export function readDeviceHints(): DeviceHints {
  if (typeof globalThis.navigator === "undefined") return {};
  const nav = globalThis.navigator as NavigatorWithDeviceMemory;
  return {
    ...(nav.deviceMemory !== undefined ? { deviceMemory: nav.deviceMemory } : {}),
    ...(nav.hardwareConcurrency !== undefined
      ? { hardwareConcurrency: nav.hardwareConcurrency }
      : {}),
  };
}

function isLowResourceDevice(hints: DeviceHints): boolean {
  return (
    (hints.deviceMemory !== undefined && hints.deviceMemory < 4) ||
    (hints.hardwareConcurrency !== undefined && hints.hardwareConcurrency < 4)
  );
}

function scaledPoolSize(hardwareConcurrency: number | undefined): number {
  const nCpu = hardwareConcurrency ?? 4;
  return Math.min(Math.max(nCpu - 1, 1), 4);
}

export function buildDefaultEngineConfig(hints?: DeviceHints): EngineConfig {
  const resolvedHints = hints ?? readDeviceHints();
  const lowResource = isLowResourceDevice(resolvedHints);

  return {
    workerPool: {
      pdfPoolSize: lowResource ? 2 : scaledPoolSize(resolvedHints.hardwareConcurrency),
      ocrPoolSize: lowResource ? 1 : 2,
      nerPoolSize: lowResource ? 1 : 2,
      renderPoolSize: lowResource ? 2 : scaledPoolSize(resolvedHints.hardwareConcurrency),
      maxQueuePerPool: DEFAULT_MAX_QUEUE_PER_POOL,
      timeouts: DEFAULT_TIMEOUTS,
      maxRetries: DEFAULT_MAX_RETRIES,
      baseRetryDelayMs: 250,
      maxRetryDelayMs: 2000,
      cancelSlaMs: 200,
      idleDisposeMs: 60_000,
      // ADR-167 §2: propio del pool de NER; los presets no lo modifican.
      nerIdleDisposeMs: 15_000,
    },
    pdf: { maxPageCount: 10_000 },
    ner: {
      modelId: "Xenova/bert-base-multilingual-cased-ner-hrl",
      quantization: "q8",
      confidenceThreshold: 0.7,
      batchSize: 256,
      enabled: true,
    },
    ocr: {
      languages: ["spa", "eng"],
      dpi: 300,
      maxLiveImageBytes: DEFAULT_OCR_MAX_LIVE_IMAGE_BYTES,
      // ADR-245 §5, enmienda de §1 (2026-12-11): viene apagada, como en el cliente.
      readHiddenLayer: false,
    },
    grouping: { similarityThreshold: 0.88, minAliasFrequency: 1 },
    render: { previewScale: 1, fullScale: 2.08, jpegQuality: 0.85, cachePages: 16 },
    export: { defaultDpi: 150, defaultImageFormat: "jpeg", defaultJpegQuality: 0.85 },
    detection: DEFAULT_DETECTION_CONFIG,
    // ADR-239 §3: el tope de una imagen suelta.
    convert: {
      maxImagePixels: IMAGE_MAX_PIXELS,
      maxImageSide: IMAGE_MAX_SIDE,
      docxCloseWorkerChars: 0,
      docxMaxChars: 4_000_000,
    },
  };
}

/**
 * Mergea `overrides` (`EngineConfigOverrides` de `createCore(config?)`,
 * ADR-039) sobre los defaults. Merge de un nivel por sub-objeto (cada
 * sub-objeto de `EngineConfig` es plano; no hace falta un deep-merge
 * recursivo genérico) — el spread ya tolera overrides parciales dentro de
 * cada sección, así que ensanchar el tipo de `Partial<EngineConfig>` a
 * `EngineConfigOverrides` no cambia nada acá, solo en la firma.
 */
export function mergeEngineConfig(
  overrides?: EngineConfigOverrides,
  hints?: DeviceHints,
): EngineConfig {
  const base = buildDefaultEngineConfig(hints);
  if (overrides === undefined) return base;
  return {
    workerPool: { ...base.workerPool, ...overrides.workerPool },
    pdf: { ...base.pdf, ...overrides.pdf },
    ner: { ...base.ner, ...overrides.ner },
    ocr: { ...base.ocr, ...overrides.ocr },
    grouping: { ...base.grouping, ...overrides.grouping },
    render: { ...base.render, ...overrides.render },
    export: { ...base.export, ...overrides.export },
    // Merge por sección, igual que las demás (ADR-039). Los tipos propios
    // inválidos los descarta `sanitizeDetectionConfig` (ADR-223 §2), que
    // `createCore` aplica después de este merge.
    detection: { ...base.detection, ...overrides.detection },
    convert: { ...base.convert, ...overrides.convert },
  };
}

/**
 * ADR-223 §2, Orchestrator.md §6 y caso 47: pasa cada tipo de
 * `detection.userTypes`, en orden, por `validateUserEntityType` contra el país
 * y los tipos ya aceptados. Uno inválido o con la etiqueta repetida se descarta
 * con `warn`, que lleva el `id` y los códigos pero nunca el nombre. Los
 * formatos de un tipo descartado los informa `regex-engine` en `skippedFormats`.
 * Devuelve la misma `config` si no se descartó nada.
 */
export function sanitizeDetectionConfig(config: EngineConfig, logger: ILogger): EngineConfig {
  const accepted: UserEntityTypeDefinition[] = [];
  for (const definition of config.detection.userTypes) {
    const validation = validateUserEntityType(definition, {
      country: config.detection.country,
      existing: accepted,
    });
    if (validation.ok) {
      accepted.push(definition);
      continue;
    }
    const codes = validation.issues.map((issue) => issue.code);
    logger.warn("Tipo propio inválido descartado de la configuración de detección.", {
      id: definition.id,
      code: codes[0],
      codes,
    });
  }
  if (accepted.length === config.detection.userTypes.length) return config;
  return { ...config, detection: { ...config.detection, userTypes: accepted } };
}
