/**
 * El protocolo de mensajes entre el motor y `office-host`, el Worker clásico
 * anidado donde corre LibreOffice (`Convert_Engine.md` §6.4, ADR-240 §2).
 *
 * Es solo tipos y una clase de falla: lo importan los dos lados (el puerto del
 * motor, `../office-host-port.ts`, y el script del host) y nada más. **Ningún
 * mensaje lleva la contraseña**: un Office cifrado se descifra antes, en el
 * motor, y el conversor solo recibe el paquete en claro (ADR-242 §1).
 */

import type { LegacyOfficeFormat, OfficePdfOptions } from "@anonly/shared";

import type { OfficeConvertPhase } from "../convert.errors.js";
import type { OfficeSourceFormat } from "../convert.types.js";

/** La aplicación de LibreOffice que abre cada formato. */
export type OfficeDocumentKind = "writer" | "calc" | "impress";

/** Los formatos que el conversor puede abrir: los actuales y los viejos (§6.20). */
export type OfficeInputFormat = OfficeSourceFormat | LegacyOfficeFormat;

export const OFFICE_KIND_BY_FORMAT: Readonly<Record<OfficeInputFormat, OfficeDocumentKind>> = {
  docx: "writer",
  xlsx: "calc",
  pptx: "impress",
  doc: "writer",
  xls: "calc",
  ppt: "impress",
  odt: "writer",
  ods: "calc",
  odp: "impress",
};

/** En qué se guarda lo abierto: PDF, o el formato actual de su aplicación. */
export type OfficeExportAs = "pdf" | "ooxml";

/** Las fases que el host informa; `"decrypt"` es del motor, no del host. */
export type OfficeHostPhase = Exclude<OfficeConvertPhase, "decrypt">;

export interface OfficeHostConvertRequest {
  readonly cmd: "convert";
  readonly id: number;
  readonly kind: OfficeDocumentKind;
  /** La extensión del archivo en el sistema de archivos en memoria: LibreOffice elige el lector por ella. */
  readonly extension: OfficeInputFormat;
  /** El paquete en claro; se transfiere. */
  readonly bytes: ArrayBuffer;
  /** ADR-257 §2: el camino fiel. Ausente es el de §6.6, sin ningún cambio. */
  readonly faithful?: OfficePdfOptions;
  /** `Convert_Engine.md` §6.20; ausente es `"pdf"`. */
  readonly exportAs?: OfficeExportAs;
}

export type OfficeHostRequest = OfficeHostConvertRequest;

export type OfficeHostResponse =
  | { readonly cmd: "ready" }
  | { readonly cmd: "init-failed"; readonly message: string }
  | { readonly cmd: "phase"; readonly id: number; readonly phase: OfficeHostPhase }
  | { readonly cmd: "converted"; readonly id: number; readonly pdf: ArrayBuffer }
  | {
      readonly cmd: "failed";
      readonly id: number;
      readonly phase: OfficeHostPhase;
      readonly message: string;
    };

/**
 * Una falla de la conversión dentro del host, con la fase en la que pasó. El
 * motor la traduce a `OFFICE_CONVERT_FAILED` con `details: { phase }`.
 */
export class OfficeHostFailure extends Error {
  readonly phase: OfficeHostPhase;

  constructor(phase: OfficeHostPhase, message: string) {
    super(message);
    this.phase = phase;
  }
}

// ─── El canal entre `office-host` y el hilo de LibreOffice ───
//
// `office-host` (un Worker) y el hilo de LibreOffice (otro Worker, `em-pthread`)
// se hablan por el `MessagePort` que crea `soffice.js` (`Module.uno_main`). Todo
// lo que toca UNO corre en el hilo, que es donde la API es síncrona; el host
// solo toca el sistema de archivos en memoria de Emscripten. Ningún mensaje
// lleva una contraseña (ADR-242 §1).

/** Lo que `zetaHelper.js` intercambia con el hilo al arrancar (ADR-248 §2). */
export const ZETA_THREAD_STARTED = "ZetaHelper::thr_started";
export const ZETA_RUN_THREAD_SCRIPT = "ZetaHelper::run_thr_script";

export interface ThreadConvertRequest {
  readonly cmd: "convert";
  readonly id: number;
  readonly kind: OfficeDocumentKind;
  /** Rutas del sistema de archivos en memoria: el host ya escribió `inputPath`. */
  readonly inputPath: string;
  readonly outputPath: string;
  /** Como en `OfficeHostConvertRequest.faithful`. */
  readonly faithful?: OfficePdfOptions;
  readonly exportAs?: OfficeExportAs;
}

export type ThreadResponse =
  | { readonly cmd: "start" }
  | { readonly cmd: "phase"; readonly id: number; readonly phase: OfficeHostPhase }
  | { readonly cmd: "done"; readonly id: number }
  | {
      readonly cmd: "failed";
      readonly id: number;
      readonly phase: OfficeHostPhase;
      readonly message: string;
    };
