/**
 * `pipelineErrorPresentation.ts` — enrutamiento de errores para `PipelineStatus`
 * (`ui/React_Client.md` §8, filas `PIPELINE_FAILED` / `PDF_INVALID` /
 * `PIPELINE_FAILED con error.code === "NER_MODEL_MISSING"` / `EXPORT_FAILED`).
 *
 * Decisión de este PR: las cuatro filas de §8 que aplican acá comparten la
 * MISMA señal de store (`pipeline.stage === Failed` + `pipeline.error`) — el
 * bus-bridge de PR5 no distingue "toast" de "banner" en el store, y
 * `PDF_INVALID`/`EXPORT_FAILED` siempre llegan como `PIPELINE_FAILED` (ver
 * comentarios de `core-adapter/bus-bridge.ts` y `core/Orchestrator.md` §13
 * caso 4 para `PDF_INVALID`; `EXPORT_FAILED` con reintento agotado encadena a
 * `PIPELINE_FAILED`, `06_Pipeline.md` §13). Por eso se implementa como un único
 * banner persistente con mensaje específico por `error.code`, en vez de un
 * sistema de toasts efímeros separado (Radix `Toast.Provider`/`Viewport`, cola,
 * auto-dismiss) que no está especificado en ningún doc y que ninguno de los
 * componentes de este PR requiere de forma aislada.
 *
 * `OCR_PAGE_FAILED` (evento) queda **fuera** de esta función a propósito: el
 * bus-bridge de PR5 no lo suscribe a ningún store (no hay `pageIndex` ni
 * `error` disponibles para ese caso) — reportado como ambigüedad/gap en el
 * reporte del PR, no implementado acá.
 */

import {
  EngineErrorCode,
  PipelineStage,
  type SerializedEngineError,
} from "@anonly/anonymization-core";

export interface PipelineErrorPresentation {
  readonly message: string;
}

/** Lo que muestra la zona de carga con un archivo que no entra (ADR-247 §2). */
export interface LoadErrorCopy {
  readonly title: string;
  readonly message: string;
}

/** El título de un fallo de importación sin uno propio en ADR-247 §2 (los de la 1.1). */
export const DEFAULT_LOAD_ERROR_TITLE = "No se pudo abrir el archivo";

/**
 * ADR-247 §2: título y texto de cada `FORMAT_UNSUPPORTED` por su
 * `details.reason` (`UnsupportedFormatReason`, Contracts §5.3).
 */
const UNSUPPORTED_COPY: Readonly<Record<string, LoadErrorCopy>> = {
  unknown: {
    title: "Anonly no puede abrir este archivo",
    message: "Anonly no puede abrir este archivo. Acepta PDF, Word, Excel, PowerPoint e imágenes.",
  },
  "office-legacy": {
    title: "Es un Office de una versión vieja",
    message:
      "Es un archivo de una versión vieja de Office. Abrilo en Office y guardalo como .docx, .xlsx o .pptx.",
  },
  "office-variant": {
    title: "Tiene macros o es una plantilla",
    message:
      "Este archivo de Office tiene macros o es una plantilla. Abrilo en Office y guardalo como documento normal: .docx, .xlsx o .pptx.",
  },
  opendocument: {
    title: "Es un archivo de OpenDocument",
    message:
      "Anonly no abre archivos de OpenDocument. Guardalo como .docx, .xlsx o .pptx y cargalo de nuevo.",
  },
  "google-shortcut": {
    title: "Es un acceso directo de Google",
    message:
      "Es un acceso directo de Google, no el documento. Abrilo en Google, descargalo con Archivo → Descargar como Word, Excel o PowerPoint, y cargá ese archivo.",
  },
  heic: {
    title: "Es una foto HEIC",
    message:
      "Anonly no abre fotos HEIC, el formato del iPhone. Pasala a JPEG o PNG y cargala de nuevo. Para que el iPhone saque las fotos en JPEG: Ajustes → Cámara → Formatos → Más compatible.",
  },
  "office-encryption": {
    title: "Tiene una protección que Anonly no abre",
    message:
      "Este archivo usa un tipo de protección que Anonly no abre. Abrilo en Office, guardalo sin contraseña y cargalo de nuevo.",
  },
};

const IMAGE_TOO_LARGE_TITLE = "La imagen es demasiado grande";

/** Cuántos megapíxeles tiene, redondeado para leer («tiene 64 megapíxeles»). */
function megapixels(details: Readonly<Record<string, unknown>>): number | null {
  const { width, height } = details;
  if (typeof width !== "number" || typeof height !== "number") return null;
  return Math.round((width * height) / 1_000_000);
}

/**
 * `OFFICE_CONVERT_FAILED` llega antes de `DOCUMENT_PARSED`: el cliente no
 * tiene el `sourceFormat`, así que nombra el formato por la extensión del
 * archivo elegido (`Components.md` §13c.1).
 */
export function officeKindFromFileName(fileName: string | null): string {
  const lower = (fileName ?? "").toLowerCase();
  if (lower.endsWith(".docx")) return "este Word";
  if (lower.endsWith(".xlsx")) return "este Excel";
  if (lower.endsWith(".pptx")) return "este PowerPoint";
  return "este documento de Office";
}

/**
 * Título y texto de un archivo que no entra (ADR-247 §2). Los códigos de la
 * 1.2 tienen los suyos; el resto usa el mensaje de siempre con el título de la
 * 1.1. `fileName` es el archivo elegido, para nombrar el formato de un Office.
 */
export function getLoadErrorCopy(
  error: SerializedEngineError,
  fileName: string | null,
): LoadErrorCopy {
  const details = error.details;
  switch (error.code) {
    case EngineErrorCode.FORMAT_UNSUPPORTED: {
      const reason = typeof details.reason === "string" ? details.reason : "unknown";
      return UNSUPPORTED_COPY[reason] ?? (UNSUPPORTED_COPY.unknown as LoadErrorCopy);
    }
    case EngineErrorCode.IMAGE_TOO_LARGE: {
      if (details.reason === "pages") {
        return {
          title: "Tiene demasiadas páginas",
          message: "El archivo tiene demasiadas páginas.",
        };
      }
      if (details.reason === "side") {
        return {
          title: IMAGE_TOO_LARGE_TITLE,
          message:
            "La imagen es demasiado grande: uno de sus lados pasa los 16.384 píxeles que abre Anonly. Achicala y cargala de nuevo.",
        };
      }
      const mp = megapixels(details);
      return {
        title: IMAGE_TOO_LARGE_TITLE,
        message:
          mp === null
            ? "La imagen es demasiado grande: Anonly abre hasta 50 megapíxeles. Achicala y cargala de nuevo."
            : `La imagen es demasiado grande: tiene ${mp} megapíxeles y Anonly abre hasta 50. Achicala y cargala de nuevo.`,
      };
    }
    case EngineErrorCode.IMAGE_DECODE_FAILED:
      return {
        title: "No se pudo leer la imagen",
        message:
          "No se pudo leer la imagen. Puede estar dañada o en una variante que Anonly no abre. Probá guardarla de nuevo como PNG o JPEG.",
      };
    case EngineErrorCode.OFFICE_CONVERT_FAILED:
      return {
        title: "No se pudo abrir el documento",
        message: `Anonly no pudo abrir ${officeKindFromFileName(fileName)}. Probá abrirlo en Office, guardarlo de nuevo y cargarlo.`,
      };
    case EngineErrorCode.CONVERT_TIMEOUT:
      // Contracts §4: con `pageIndex` es una imagen (plazo por página); sin él, un Office.
      return {
        title: "Tardó demasiado en abrirse",
        message:
          typeof details.pageIndex === "number"
            ? "La imagen tardó demasiado en abrirse."
            : "El documento tardó demasiado en abrirse. Si es muy grande, probá separarlo en archivos más chicos.",
      };
    default:
      return {
        title: DEFAULT_LOAD_ERROR_TITLE,
        message: MESSAGE_BY_CODE[error.code] ?? error.message,
      };
  }
}

/**
 * Mensajes en lenguaje del usuario (ADR-087 §4): no nombran "NER" ni explican
 * cómo se distribuyen los modelos. **Cada uno dice qué pasó y qué se puede
 * hacer** — un mensaje de error sin salida es un cartel, no una ayuda
 * (`UX_Guidelines.md` §9 "error-recovery").
 *
 * La salida de `NER_MODEL_MISSING` es **reintentar**, no continuar (ADR-126
 * §2). Hasta acá ofrecía un botón de "Seguir sin detectar nombres" que
 * reanalizaba con NER apagado, y eso producía lo peor que esta herramienta
 * puede producir: un PDF que el usuario se lleva como anonimizado, con los
 * DNI y los emails tapados y **todos los nombres intactos**. Terminar el
 * análisis sin la categoría más sensible del documento no es una versión
 * degradada del resultado: es un resultado equivocado con cara de éxito.
 */
const MESSAGE_BY_CODE: Readonly<Partial<Record<EngineErrorCode, string>>> = {
  [EngineErrorCode.PDF_INVALID]: "El archivo no es un PDF válido. Probá con otro documento.",
  /*
   * ADR-140: el guard de página rotada con texto nativo. El mensaje evita dos
   * cosas a propósito — no dice "/Rotate" (jerga que no ayuda a nadie) y no
   * afirma que el archivo esté dañado (es un PDF válido; es una limitación de
   * esta versión, no un defecto del documento).
   */
  [EngineErrorCode.PDF_PAGE_ROTATED]:
    "Una de las páginas de este PDF está girada y esta versión no puede analizarla de forma segura. Es un PDF válido — probá con otro documento por ahora.",
  [EngineErrorCode.NER_MODEL_MISSING]:
    "No se pudo cargar el detector de nombres, así que el documento no se puede analizar completo. Recargá la página y probá de nuevo.",
  [EngineErrorCode.EXPORT_FAILED]: "No se pudo exportar el documento. Probá de nuevo.",
  /*
   * Sin esta fila, el `?? error.message` de abajo mostraba el string interno
   * crudo: "WorkerPool(render): worker (slot 0) emitió un error de
   * transporte." Un usuario no sabe qué es un WorkerPool ni un slot, y el
   * mensaje no le dice qué hacer — justo lo que ADR-087 §4 prohíbe.
   * `WORKER_CRASHED` existe desde ADR-077 y nunca se agregó acá.
   *
   * La salida ofrecida es recargar: el pool construye un worker nuevo por
   * slot caído, así que un crash aislado se recupera solo al reintentar, y
   * uno sistemático (visto el 2026-08-28: caché HTTP del navegador con una
   * copia podrida de una dependencia) se arregla recargando sin caché.
   */
  [EngineErrorCode.WORKER_CRASHED]:
    "Se interrumpió uno de los procesos que analizan el documento. Recargá la página y probá de nuevo.",
};

/**
 * `null` si no corresponde mostrar nada (stage distinto de `Failed`, o sin
 * error serializado — no debería ocurrir según el contrato de `PipelineFailed`,
 * pero se maneja de forma defensiva).
 */
export function getPipelineErrorPresentation(
  stage: PipelineStage,
  error: SerializedEngineError | null,
): PipelineErrorPresentation | null {
  if (stage !== PipelineStage.Failed || error === null) return null;

  return {
    message: MESSAGE_BY_CODE[error.code] ?? error.message,
  };
}
