/**
 * Helpers de los tests de Office del Convert Engine (§14): el doble del puerto
 * del conversor anidado (`office-host-port.ts`) y un doble de la API de
 * LibreOffice (`LibreOfficeApi`). Ningún test de Node carga LibreOffice.
 */

import { vi, type Mock } from "vitest";

import type { LibreOfficeApi, OfficeDocumentApi, SheetApi, SlideApi } from "../../office-conversion.js";
import * as portModule from "../../office-host-port.js";
import type { OfficeHost, OfficeHostConversion } from "../../office-host-port.js";

/** El mock de `office-host-port.ts`: `vi.mock("../office-host-port.js")` en el test que lo usa. */
export const hostMock = {
  get create(): ReturnType<typeof vi.mocked<typeof portModule.createOfficeHost>> {
    return vi.mocked(portModule.createOfficeHost);
  },
};

export interface FakeHost extends OfficeHost {
  readonly convert: Mock<(conversion: OfficeHostConversion) => Promise<ArrayBuffer>>;
  readonly terminate: Mock<() => void>;
}

/** Un host que convierte con `convert` y queda registrado como el que crea `createOfficeHost`. */
export function installFakeHost(
  convert: (conversion: OfficeHostConversion) => Promise<ArrayBuffer>,
): FakeHost {
  const host: FakeHost = {
    convert: vi.fn(convert),
    terminate: vi.fn(),
  };
  hostMock.create.mockReturnValue(host);
  return host;
}

// ─── Un doble de LibreOffice ───

export interface FakeSheetOptions {
  readonly protectedSheet?: boolean;
  readonly comments?: number;
  /** Un `removeByIndex` que no borra nada (el cuelgue que el tope de vueltas evita). */
  readonly removeDoesNothing?: boolean;
}

export interface FakeSheet extends SheetApi {
  readonly log: string[];
  readonly texts: string[];
  hiddenCount(): number;
}

export function createFakeSheet(options: FakeSheetOptions = {}): FakeSheet {
  const texts = Array.from({ length: options.comments ?? 0 }, (_, i) => `nota ${i}`);
  const hidden = new Set<number>();
  const log: string[] = [];
  return {
    log,
    texts,
    hiddenCount: () => hidden.size,
    isProtected: () => options.protectedSheet === true,
    commentCount: () => texts.length,
    removeComment(index) {
      log.push(`remove:${index}`);
      if (options.protectedSheet === true || options.removeDoesNothing === true) return;
      texts.splice(index, 1);
    },
    blankAndHideComment(index) {
      log.push(`blank:${index}`);
      texts[index] = "";
      hidden.add(index);
    },
    setPrintAnnotations(print) {
      log.push(`print:${String(print)}`);
    },
  };
}

export interface FakeDocumentOptions {
  readonly trackedChanges?: boolean;
  /** Aceptar los cambios no avanza: quedan pendientes para siempre. */
  readonly acceptDoesNothing?: boolean;
  /** Cuántas consultas tarda en bajar a cero `hasTrackedChanges` después de aceptar. */
  readonly acceptAfterPolls?: number;
  readonly writerComments?: number;
  readonly sheets?: ReadonlyArray<SheetApi>;
  readonly slideComments?: ReadonlyArray<number>;
  readonly exportThrows?: boolean;
  readonly closeThrows?: boolean;
}

export interface FakeDocument extends OfficeDocumentApi {
  readonly log: string[];
  readonly exportCalls: Array<{
    readonly path: string;
    readonly filterName: string;
    readonly filterData: Readonly<Record<string, boolean>>;
  }>;
}

export function createFakeDocument(options: FakeDocumentOptions = {}): FakeDocument {
  const log: string[] = [];
  const exportCalls: FakeDocument["exportCalls"] = [];
  let pending = options.trackedChanges === true;
  let accepted = false;
  let polls = 0;
  let comments = options.writerComments ?? 0;
  const slides: SlideApi[] = (options.slideComments ?? []).map((initial, slideIndex) => {
    let count = initial;
    return {
      commentCount: () => count,
      removeComment(index) {
        log.push(`slide${slideIndex}:remove:${index}`);
        count -= 1;
      },
    };
  });
  return {
    log,
    exportCalls,
    disableChangeTracking: () => void log.push("disableChangeTracking"),
    hasTrackedChanges() {
      if (accepted && options.acceptDoesNothing !== true) {
        polls += 1;
        if (polls > (options.acceptAfterPolls ?? 0)) pending = false;
      }
      return pending;
    },
    acceptAllTrackedChanges() {
      log.push("accept");
      accepted = true;
    },
    writerCommentCount: () => comments,
    disposeWriterComment(index) {
      log.push(`dispose:${index}`);
      comments -= 1;
    },
    sheets: () => options.sheets ?? [],
    slides: () => slides,
    exportPdf(path, filterName, filterData) {
      log.push("export");
      if (options.exportThrows === true) throw new Error("falló el filtro de PDF");
      exportCalls.push({ path, filterName, filterData });
    },
    close() {
      log.push("close");
      if (options.closeThrows === true) throw new Error("ya estaba cerrado");
    },
  };
}

/** Las rutas que el host le pasa al hilo de LibreOffice. */
export const FAKE_PATHS = { input: "/tmp/input.docx", output: "/tmp/output.pdf" } as const;

export interface FakeLibreOffice extends LibreOfficeApi {
  readonly loaded: string[];
}

/** `LibreOfficeApi` que abre `document` (o `null`, o lanza) y recuerda qué rutas abrió. */
export function createFakeLibreOffice(
  document: OfficeDocumentApi | null | (() => never),
): FakeLibreOffice {
  const loaded: string[] = [];
  return {
    loaded,
    loadHidden(path) {
      loaded.push(path);
      if (typeof document === "function") return document();
      return document;
    },
  };
}
