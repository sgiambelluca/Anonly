/**
 * @anonly/shared — Jerarquía de errores del Core.
 *
 * Fuente de verdad: docs/core/Contracts.md §4 y docs/ai/Code_Standards.md §7.
 *
 * Reglas:
 * - Toda función pública que puede fallar retorna Result<T, EngineError> O lanza
 *   una subclase de EngineError (nunca Error genérico ni string).
 * - Toda subclase setea code, engineId, retryable y details.
 * - details es Readonly<Record<string, unknown>> y se freezea en el constructor.
 */

import { EngineErrorCode, type EngineId } from "./enums.js";
import type { UnsupportedFormatReason } from "./types.js";

export interface SerializedEngineError {
  readonly code: EngineErrorCode;
  readonly engineId: EngineId | "core";
  readonly message: string;
  readonly retryable: boolean;
  readonly details: Readonly<Record<string, unknown>>;
}

export abstract class EngineError extends Error {
  abstract readonly code: EngineErrorCode;
  abstract readonly engineId: EngineId | "core";
  readonly retryable: boolean;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(message: string, retryable: boolean, details?: Record<string, unknown>) {
    // EngineError es abstract: las subclases concretas setean `code` y `engineId`.
    // DeserializedEngineError es la única instanciación directa permitida (vía deserialize()).
    if (new.target === EngineError) {
      throw new TypeError(
        "EngineError es abstract. Usá una subclase concreta (InvalidInputError, EngineNotInitializedError, etc.).",
      );
    }
    super(message);
    this.name = this.constructor.name;
    this.retryable = retryable;
    this.details = Object.freeze({ ...(details ?? {}) });
  }

  serialize(): SerializedEngineError {
    return {
      code: this.code,
      engineId: this.engineId,
      message: this.message,
      retryable: this.retryable,
      details: this.details,
    };
  }

  static deserialize(serialized: SerializedEngineError): EngineError {
    // Reconstruye un error genérico tipado a partir de su forma serializada.
    // Devuelve SIEMPRE un `DeserializedEngineError`: la subclase concreta no
    // sobrevive al `postMessage`, y ADR-049 decidió que así se queda. Un
    // registry `code -> constructor` invertiría capas (`shared` no puede
    // conocer las clases de los motores, P-1/P-2) y además sería lossy: los
    // constructores toman argumentos de dominio, así que reconstruir
    // descartaría el `message`/`details` que de verdad viajaron.
    // Corolario, normativo en `Code_Standards.md` §7: quien recibe un error
    // que cruzó un Worker discrimina por `err.code`, NUNCA por
    // `instanceof <SubclaseConcreta>` — ese `instanceof` da `false` en
    // producción y `true` en los tests que no serializan, que es exactamente
    // cómo el bug de ADR-049 pasó todos los gates.
    return new DeserializedEngineError(serialized);
  }
}

class DeserializedEngineError extends EngineError {
  readonly code: EngineErrorCode;
  readonly engineId: EngineId | "core";

  constructor(serialized: SerializedEngineError) {
    super(serialized.message, serialized.retryable, { ...serialized.details });
    this.code = serialized.code;
    this.engineId = serialized.engineId;
  }
}

/**
 * Type-guard para discriminar un `EngineError` por `code`, no por
 * `instanceof <SubclaseConcreta>` (ADR-049 §3). La subclase concreta no
 * sobrevive al boundary de un Worker: `postMessage` no transporta prototipos y
 * `EngineError.deserialize()` siempre reconstruye un `DeserializedEngineError`
 * genérico (`Contracts.md` §4). Lo que sí sobrevive — y por lo tanto lo único
 * seguro para discriminar — es `code`. `instanceof EngineError` sigue siendo
 * válido (distingue un error tipado del Core de un `Error` cualquiera); lo que
 * este helper reemplaza es el `instanceof` de la subclase
 * (`ai/Code_Standards.md` §7).
 *
 * **Vive acá y no en el façade** desde que apareció el segundo consumidor.
 * ADR-049 §3 lo puso en `packages/anonymization-core/src/errors.ts` con un
 * motivo explícito —"hoy tiene un único consumidor (el Orchestrator), y
 * ponerlo en `shared` obligaría a que el PR toque dos paquetes (R-1/R-5)"— y
 * con la salida ya escrita: "si aparece un segundo consumidor fuera del
 * façade, promoverlo a `shared` es un movimiento mecánico y sin cambio de
 * contrato". `render-engine` es ese segundo consumidor. Un motor no puede
 * importar el façade (P-1), así que la alternativa era duplicar el helper.
 */
export function isEngineErrorCode<C extends EngineErrorCode>(
  err: unknown,
  code: C,
): err is EngineError & { readonly code: C } {
  return err instanceof EngineError && err.code === code;
}

// Errores genéricos compartidos por todos los motores.

export class EngineNotInitializedError extends EngineError {
  readonly code = EngineErrorCode.ENGINE_NOT_INITIALIZED;
  readonly engineId = "core" as const;

  constructor(engineId: EngineId) {
    super(`Engine ${engineId} no está inicializado. Llamá init() antes de process().`, false, {
      engineId,
    });
  }
}

export class EngineDisposedError extends EngineError {
  readonly code = EngineErrorCode.ENGINE_DISPOSED;
  readonly engineId = "core" as const;

  constructor(engineId: EngineId) {
    super(`Engine ${engineId} fue dispuesto. No se puede usar después de dispose().`, false, {
      engineId,
    });
  }
}

/**
 * ADR-238 §4: el archivo no se reconoce o se reconoce como un formato que no se
 * admite. Lo lanza el Orchestrator. Se discrimina por `code` (ADR-049); la UI
 * valida `details.reason` con un guard propio porque `details` cruza sin tipo.
 */
export class UnsupportedFormatError extends EngineError {
  readonly code = EngineErrorCode.FORMAT_UNSUPPORTED;
  readonly engineId = "core" as const;

  constructor(reason: UnsupportedFormatReason) {
    super(`Formato de archivo no admitido: ${reason}.`, false, { reason });
  }
}

export class InvalidInputError extends EngineError {
  readonly code = EngineErrorCode.INVALID_INPUT;
  readonly engineId = "core" as const;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message, false, details);
  }
}

/**
 * Crash de transporte de un Worker (ADR-077). Lo construye `WorkerPool` en
 * host —nunca cruza un `postMessage`—, así que no tiene el problema de
 * identidad de clase de ADR-049.
 *
 * `retryable: true` es su única razón de ser: el worker que murió se
 * reemplaza por uno limpio (y el `RenderPool` lo re-primea antes del primer
 * job, ADR-043 §5), así que reintentar el mismo payload es exactamente el
 * caso de uso del backoff del pool. Hasta ADR-077 este rechazo era un
 * `InvalidInputError` no-retryable, y el job en vuelo se perdía en silencio:
 * páginas en blanco en el visor, o páginas sin entidades NER indistinguibles
 * de "no había nada que detectar" (el `warn` va al logger nulo, P-4).
 */
export class WorkerCrashedError extends EngineError {
  readonly code = EngineErrorCode.WORKER_CRASHED;
  readonly engineId = "core" as const;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message, true, details);
  }
}

export class CancelledError extends EngineError {
  readonly code = EngineErrorCode.CANCELLED;
  readonly engineId = "core" as const;

  constructor(jobId?: string) {
    super("Operación cancelada por el usuario.", false, { jobId });
  }
}
