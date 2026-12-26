/** El PDF abierto con PDFium, visto desde la pantalla (ADR-285). */

import type { PdfTextAnswers, PdfTextRequest } from "./pdfText.worker.js";

interface Answer {
  readonly id: number;
  readonly value?: unknown;
  readonly failed?: string;
}

export class PdfTextClient {
  private readonly worker = new Worker(new URL("./pdfText.worker.ts", import.meta.url), {
    type: "module",
    name: "pdf-text",
  });
  private readonly waiting = new Map<
    number,
    { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }
  >();
  private next = 0;
  private closed = false;

  constructor() {
    this.worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
      const asked = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.failed === undefined) asked?.resolve(data.value);
      else asked?.reject(new Error(data.failed));
    });
    this.worker.addEventListener("error", () => this.close());
  }

  ask<R extends PdfTextRequest>(
    request: R,
    transfer: Transferable[] = [],
  ): Promise<PdfTextAnswers[R["op"]]> {
    if (this.closed) return Promise.reject(new Error("El PDF se cerró."));
    this.next += 1;
    const id = this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.worker.postMessage({ id, request }, transfer);
    });
  }

  close(): void {
    this.closed = true;
    this.worker.terminate();
    for (const { reject } of this.waiting.values()) reject(new Error("El PDF se cerró."));
    this.waiting.clear();
  }
}
