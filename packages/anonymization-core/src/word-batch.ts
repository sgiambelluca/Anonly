/**
 * Los Word de la cola en lote (ADR-260, `core/Orchestrator.md` casos 63 a 65).
 *
 * Módulo no público del façade. Convierte, de a uno, los Word que esperan detrás
 * del documento del turno y retiene cada resultado por `documentId` hasta su
 * `importDocument`. No emite eventos ni crea estado de pipeline: el despacho, el
 * pool y el progreso son del Orchestrator.
 */

import type { ConvertOfficeInput, ConvertOfficeOutput } from "@anonly/convert-engine";
import {
  CancelledError,
  EngineError,
  EngineErrorCode,
  WORD_BATCH_MAX_FILE_BYTES,
  WORD_BATCH_MAX_FILES,
  WORD_BATCH_MAX_HELD_BYTES,
  type EngineContext,
} from "@anonly/shared";

import { detectSourceFormat } from "./source-format.js";
import type { WaitingWord } from "./types.js";

/** Lo que queda de un `convert-office` ya hecho: lo que usa el import de ese Word. */
export interface PreparedWord {
  readonly pdf: ArrayBuffer;
  readonly cleanPackage: ArrayBuffer;
  readonly textLength: number;
  readonly figureText: boolean;
}

export interface PlannedBatch {
  readonly words: ReadonlyArray<WaitingWord>;
  /** Los que siguen haciendo falta: cerrar uno lo saca de acá. */
  readonly pending: Set<string>;
}

export interface RunWordBatchParams {
  readonly batch: PlannedBatch;
  /** El de `importDocument` del turno: su señal y su pausa mandan sobre el lote. */
  readonly ctx: EngineContext;
  readonly convert: (payload: ConvertOfficeInput) => Promise<ConvertOfficeOutput>;
  /** De 0 a la cantidad del lote, contando el del turno. */
  readonly onProgress: (current: number, total: number) => void;
}

export class WordBatchStore {
  private readonly prepared = new Map<string, PreparedWord>();
  private pending = new Set<string>();

  /**
   * Los que pueden entrar al lote sin leerlos: por peso, sin los ya preparados ni
   * los abiertos. `undefined` si no queda ninguno: es el camino de siempre.
   */
  plan(
    turnDocumentId: string,
    waiting: ReadonlyArray<WaitingWord>,
    isOpen: (documentId: string) => boolean,
  ): PlannedBatch | undefined {
    const pending = new Set<string>();
    const words = waiting.filter((word) => {
      const { documentId, sizeBytes } = word;
      if (documentId === turnDocumentId || pending.has(documentId)) return false;
      if (sizeBytes > WORD_BATCH_MAX_FILE_BYTES) return false;
      if (this.prepared.has(documentId) || isOpen(documentId)) return false;
      pending.add(documentId);
      return true;
    });
    if (words.length === 0) return undefined;
    this.pending = pending;
    return { words, pending };
  }

  async run({ batch, ctx, convert, onProgress }: RunWordBatchParams): Promise<void> {
    const signal = ctx.abortSignal;
    let done = 1; // el del turno, ya convertido
    let left = batch.words.length;
    let reported = 0;
    const report = (total: number): void => {
      reported = total;
      onProgress(done, total);
    };
    const size = (): number => Math.min(WORD_BATCH_MAX_FILES, done + left);
    report(size());

    for (const word of batch.words) {
      if (done >= WORD_BATCH_MAX_FILES || this.heldBytes() > WORD_BATCH_MAX_HELD_BYTES) break;
      const pause = ctx.waitForResume?.();
      if (pause) await pause;
      if (signal.aborted) return;
      left -= 1;
      const { documentId } = word;
      if (!batch.pending.has(documentId)) continue;

      let attempted = false;
      try {
        const buffer = await untilAborted(documentId, () => word.read(), signal);
        if (!batch.pending.has(documentId)) continue;
        if (buffer.byteLength > WORD_BATCH_MAX_FILE_BYTES) continue;
        const detection = await detectSourceFormat(buffer);
        if (signal.aborted) return;
        if (detection.kind !== "supported" || detection.format !== "docx") continue;

        attempted = true;
        // Una copia: el buffer se transfiere y el del que llama no se toca (P-5).
        const output = await convert({
          documentId,
          buffer: buffer.slice(0),
          sourceFormat: "docx",
          keepOfficeOpen: true,
        });
        // Cerrado mientras se convertía: el resultado se descarta.
        if (batch.pending.has(documentId) && output.cleanPackage !== undefined) {
          this.prepared.set(documentId, {
            pdf: output.pdf,
            cleanPackage: output.cleanPackage,
            textLength: output.docxTextLength ?? 0,
            figureText: output.docxFigureText === true,
          });
        }
      } catch (err: unknown) {
        if (signal.aborted || err instanceof CancelledError) return;
        // Caso 65: no queda preparado y se convierte en su turno. Solo el id y el
        // código: el mensaje de `read()` puede traer el nombre del archivo.
        ctx.logger.warn("Un Word del lote no se pudo preparar: se convierte en su turno.", {
          documentId,
          code: err instanceof EngineError ? err.code : "UNKNOWN",
        });
        if (breaksBatch(err)) break;
      }
      if (attempted) {
        done += 1;
        report(size());
      }
    }
    // Salteados o un tope: el lote resultó más chico que lo previsto.
    if (!signal.aborted && reported !== done) report(done);
  }

  /** Lo usa una vez y lo suelta (caso 64). */
  take(documentId: string): PreparedWord | undefined {
    const word = this.prepared.get(documentId);
    this.prepared.delete(documentId);
    return word;
  }

  /** `closeDocument`: suelta lo preparado y saca del lote en curso. */
  release(documentId: string): void {
    this.prepared.delete(documentId);
    this.pending.delete(documentId);
  }

  /** `dispose`. */
  clear(): void {
    this.prepared.clear();
    this.pending.clear();
  }

  private heldBytes(): number {
    let total = 0;
    for (const word of this.prepared.values()) {
      total += word.pdf.byteLength + word.cleanPackage.byteLength;
    }
    return total;
  }
}

/**
 * Caso 65: el Worker o LibreOffice muertos cortan el lote. Por `code`: con un
 * worker real el error llega deserializado (ADR-049 §5). `CONVERT_TIMEOUT` cuenta
 * porque el motor cierra LibreOffice al vencer.
 */
function breaksBatch(err: unknown): boolean {
  return (
    err instanceof EngineError &&
    (err.code === EngineErrorCode.WORKER_CRASHED || err.code === EngineErrorCode.CONVERT_TIMEOUT)
  );
}

/** `read()` puede tardar: cancelar no la espera. */
function untilAborted<T>(
  documentId: string,
  work: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(new CancelledError(documentId));
      return;
    }
    const onAbort = (): void => reject(new CancelledError(documentId));
    signal.addEventListener("abort", onAbort, { once: true });
    void Promise.resolve()
      .then(work)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}
