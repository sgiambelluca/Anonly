/**
 * Un doble de la API UNO que `zeta.js` expone dentro del hilo de LibreOffice,
 * con un documento en memoria. Alcanza para probar el adaptador
 * (`office-host/uno-adapter.ts`) y el controlador del hilo
 * (`office-host/thread-controller.ts`) sin WebAssembly.
 */

import type { ThreadConvertRequest, ThreadResponse } from "../../office-host/protocol.js";
import type { ThreadPort, ThreadZetajs } from "../../office-host/thread-controller.js";
import type {
  UnoComment,
  UnoDesktop,
  UnoDocument,
  UnoDrawPage,
  UnoEnumeration,
  UnoNamedContainer,
  UnoPageStyle,
  UnoPropertyValue,
  UnoSheet,
  UnoTextField,
  UnoThreadContext,
  UnoUrl,
} from "../../office-host/uno-adapter.js";

export interface FakeUnoOptions {
  readonly redlines?: number;
  /** Cuántas consultas tarda en bajar a cero `hasElements` después de aceptar. */
  readonly acceptAfterPolls?: number;
  readonly writerComments?: number;
  readonly otherFields?: number;
  readonly sheets?: ReadonlyArray<{ readonly protected?: boolean; readonly comments?: number }>;
  readonly slides?: ReadonlyArray<number>;
  readonly noFrame?: boolean;
  readonly noDispatch?: boolean;
  /** `RedlineDisplayType` no da error, pero tampoco se aplica. */
  readonly ignoresRedlineDisplay?: boolean;
  readonly opens?: boolean;
  /** Lanza una excepción UNO (un valor opaco) en `storeToURL`. */
  readonly storeThrows?: boolean;
  /** Lanza algo que no es una excepción UNO en `loadComponentFromURL`. */
  readonly loadThrows?: boolean;
}

export interface FakeUno {
  readonly thread: UnoThreadContext;
  readonly log: string[];
  readonly stores: Array<{ readonly url: string; readonly args: readonly unknown[] }>;
  readonly pageStyles: Map<string, boolean>;
  readonly properties: Map<string, unknown>;
  readonly comments: { readonly sheets: UnoComment[][]; slides: number[] };
}

function enumeration<T>(items: readonly T[]): UnoEnumeration<T> {
  let next = 0;
  return {
    hasMoreElements: () => next < items.length,
    nextElement: () => items[next++] as T,
  };
}

/** Lo que `catchUnoException` reconoce como una excepción UNO. */
export class FakeUnoException extends Error {
  readonly uno = true;
}

class Any {
  constructor(
    readonly type: unknown,
    readonly value: unknown,
  ) {}
}

export function createFakeUno(options: FakeUnoOptions = {}): FakeUno {
  const log: string[] = [];
  const stores: FakeUno["stores"] = [];
  const properties = new Map<string, unknown>();
  const pageStyles = new Map<string, boolean>([
    ["Default", true],
    ["Report", true],
  ]);
  let redlines = options.redlines ?? 0;
  let accepted = false;
  let polls = 0;
  let fields: UnoTextField[] = [];
  const makeField = (id: number, service: string): UnoTextField => {
    const field: UnoTextField = {
      getSupportedServiceNames: () => [service],
      dispose: () => {
        log.push(`dispose:${id}`);
        fields = fields.filter((other) => other !== field);
      },
    };
    return field;
  };
  fields = [
    ...Array.from({ length: options.writerComments ?? 0 }, (_, i) =>
      makeField(i, "com.sun.star.text.TextField.Annotation"),
    ),
    ...Array.from({ length: options.otherFields ?? 0 }, (_, i) =>
      makeField(1000 + i, "com.sun.star.text.TextField.PageNumber"),
    ),
  ];
  const sheetComments: UnoComment[][] = (options.sheets ?? []).map((sheet) =>
    Array.from({ length: sheet.comments ?? 0 }, (_, i) => ({
      setString: (text: string) => void log.push(`setString:${i}:${text}`),
      setIsVisible: (visible: boolean) => void log.push(`visible:${i}:${String(visible)}`),
    })),
  );
  const slideCounts = [...(options.slides ?? [])];

  const sheets: UnoSheet[] = (options.sheets ?? []).map((sheet, sheetIndex) => ({
    isProtected: () => sheet.protected === true,
    getAnnotations: () => ({
      getCount: () => sheetComments[sheetIndex]?.length ?? 0,
      getByIndex: (index) => sheetComments[sheetIndex]?.[index] as UnoComment,
      removeByIndex: (index) => {
        log.push(`removeByIndex:${sheetIndex}:${index}`);
        if (sheet.protected !== true) sheetComments[sheetIndex]?.splice(index, 1);
      },
    }),
  }));

  const drawPages: UnoDrawPage[] = slideCounts.map((_, pageIndex) => ({
    createAnnotationEnumeration: () =>
      enumeration(Array.from({ length: slideCounts[pageIndex] ?? 0 }, (__, i) => ({ slide: i }))),
    removeAnnotation: () => {
      log.push(`removeAnnotation:${pageIndex}`);
      slideCounts[pageIndex] = (slideCounts[pageIndex] ?? 1) - 1;
    },
  }));

  const styleContainer: UnoNamedContainer<UnoPageStyle> = {
    getElementNames: () => [...pageStyles.keys()],
    getByName: (name) => ({
      setPropertyValue: (property, value) => {
        log.push(`style:${name}:${property}:${String(value)}`);
        pageStyles.set(name, value);
      },
    }),
  };

  const dispatch = {
    dispatch: (url: UnoUrl) => {
      log.push(`dispatch:${url.Complete}`);
      accepted = true;
    },
  };

  const doc: UnoDocument = {
    getPropertyValue: (name) => properties.get(name),
    setPropertyValue: (name, value) => {
      properties.set(name, value);
      // Como el LibreOffice real: `ShowChanges` solo cambia por `RedlineDisplayType`.
      if (name === "RedlineDisplayType" && options.ignoresRedlineDisplay !== true) {
        properties.set("ShowChanges", value instanceof Any && value.value === 2);
      }
    },
    getRedlines: () => ({
      hasElements: () => {
        if (accepted) {
          polls += 1;
          if (polls > (options.acceptAfterPolls ?? 0)) redlines = 0;
        }
        return redlines > 0;
      },
    }),
    getCurrentController: () =>
      options.noFrame === true
        ? null
        : {
            getFrame: () => ({
              queryDispatch: () => (options.noDispatch === true ? null : dispatch),
            }),
          },
    getTextFields: () => ({ createEnumeration: () => enumeration(fields) }),
    getSheets: () => ({ getCount: () => sheets.length, getByIndex: (i) => sheets[i] as UnoSheet }),
    getDrawPages: () => ({
      getCount: () => drawPages.length,
      getByIndex: (i) => drawPages[i] as UnoDrawPage,
    }),
    getStyleFamilies: () => ({ getByName: () => styleContainer }),
    storeToURL: (url, args) => {
      if (options.storeThrows === true) throw new FakeUnoException();
      stores.push({ url, args });
    },
    close: (deliverOwnership) => void log.push(`close:${String(deliverOwnership)}`),
  };
  class PropertyValue {
    readonly Name: string;
    readonly Value: unknown;
    constructor(init: { Name: string; Value: unknown }) {
      this.Name = init.Name;
      this.Value = init.Value;
    }
  }
  class Url {
    Complete: string;
    constructor(init: { Complete: string }) {
      this.Complete = init.Complete;
    }
  }

  const desktop: UnoDesktop = {
    loadComponentFromURL: (url, target, flags, args: readonly UnoPropertyValue[]) => {
      if (options.loadThrows === true) throw new FakeUnoException();
      log.push(`load:${url}:${target}:${flags}:${args.map((a) => a.Name).join(",")}`);
      return options.opens === false ? null : doc;
    },
  };

  const thread: UnoThreadContext = {
    zetajs: {
      type: {
        byte: "byte",
        short: "short",
        sequence: (element) => `sequence<${String(element)}>`,
        struct: () => "struct",
      },
      Any,
      catchUnoException: (error) => {
        if (!(error instanceof FakeUnoException)) throw new TypeError("no es una excepción UNO");
        return { Message: "falló el filtro" };
      },
      getAnyType: () => "com.sun.star.io.IOException",
    },
    css: {
      beans: { PropertyValue },
      util: {
        URL: Url,
        URLTransformer: {
          create: () => ({
            parseStrict: (inout) => {
              inout.val = { Complete: `parsed:${inout.val.Complete}` };
              return true;
            },
          }),
        },
      },
    },
    context: "contexto",
    desktop,
  };

  return {
    thread,
    log,
    stores,
    pageStyles,
    properties,
    comments: { sheets: sheetComments, slides: slideCounts },
  };
}

// ─── El hilo completo: zetajs con puerto ───

export interface FakeThreadPort extends ThreadPort {
  readonly posted: ThreadResponse[];
  send(request: ThreadConvertRequest): void;
}

export function createFakeThreadZetajs(options: FakeUnoOptions = {}): {
  readonly zetajs: ThreadZetajs;
  readonly port: FakeThreadPort;
  readonly uno: FakeUno;
} {
  const uno = createFakeUno(options);
  const posted: ThreadResponse[] = [];
  const port: FakeThreadPort = {
    posted,
    onmessage: null,
    postMessage: (message) => void posted.push(message),
    send(request) {
      port.onmessage?.({ data: request });
    },
  };
  const zetajs: ThreadZetajs = {
    ...uno.thread.zetajs,
    mainPort: port,
    uno: { com: { sun: { star: { ...uno.thread.css, frame: { Desktop: { create: () => uno.thread.desktop } } } } } },
    getUnoComponentContext: () => uno.thread.context,
  };
  return { zetajs, port, uno };
}
