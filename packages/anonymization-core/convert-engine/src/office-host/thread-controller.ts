/**
 * El controlador del hilo de LibreOffice (`Convert_Engine.md` §6.4, ADR-248):
 * recibe del host las órdenes de convertir y corre `convertWithLibreOffice`
 * contra el adaptador UNO. El host ya escribió el paquete en el sistema de
 * archivos en memoria y leerá el PDF de ahí; por el canal solo van rutas y
 * fases, nunca el documento ni una contraseña (ADR-242 §1).
 */

import { convertWithLibreOffice } from "../office-conversion.js";

import {
  OfficeHostFailure,
  type OfficeHostPhase,
  type ThreadConvertRequest,
  type ThreadResponse,
} from "./protocol.js";
import {
  createUnoLibreOffice,
  type UnoDesktop,
  type UnoNamespace,
  type Zetajs,
} from "./uno-adapter.js";

/** El `MessagePort` hacia el host (`zetajs.mainPort`). */
export interface ThreadPort {
  onmessage: ((event: { readonly data: ThreadConvertRequest }) => void) | null;
  postMessage(message: ThreadResponse): void;
}

/** Lo que `zeta.js` le da al hilo: su API, los espacios de nombres de UNO y el puerto. */
export interface ThreadZetajs extends Zetajs {
  readonly mainPort: ThreadPort;
  readonly uno: {
    readonly com: {
      readonly sun: {
        readonly star: UnoNamespace & {
          readonly frame: {
            readonly Desktop: { create(context: unknown): UnoDesktop };
          };
        };
      };
    };
  };
  getUnoComponentContext(): unknown;
}

export interface ThreadOptions {
  readonly delay?: (ms: number) => Promise<void>;
}

const MESSAGE_LIMIT = 240;

function describe(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, MESSAGE_LIMIT);
}

/** Engancha el hilo al puerto del host y avisa `start`. */
export function attachOfficeThread(zetajs: ThreadZetajs, options: ThreadOptions = {}): void {
  const css = zetajs.uno.com.sun.star;
  const context = zetajs.getUnoComponentContext();
  const api = createUnoLibreOffice({
    zetajs,
    css,
    context,
    desktop: css.frame.Desktop.create(context),
  });
  const port = zetajs.mainPort;
  const post = (message: ThreadResponse): void => port.postMessage(message);
  // Un documento a la vez: LibreOffice no es reentrante sobre el mismo hilo.
  let queue: Promise<void> = Promise.resolve();

  const run = async (request: ThreadConvertRequest): Promise<void> => {
    let phase: OfficeHostPhase = "load";
    try {
      await convertWithLibreOffice(
        api,
        { input: request.inputPath, output: request.outputPath },
        {
          kind: request.kind,
          redlineWaitMs: request.redlineWaitMs,
          ...(options.delay === undefined ? {} : { delay: options.delay }),
          onPhase: (next) => {
            phase = next;
            post({ cmd: "phase", id: request.id, phase: next });
          },
        },
      );
      post({ cmd: "done", id: request.id });
    } catch (err: unknown) {
      post({
        cmd: "failed",
        id: request.id,
        phase: err instanceof OfficeHostFailure ? err.phase : phase,
        message: describe(err),
      });
    }
  };

  port.onmessage = (event) => {
    const request = event.data;
    if (request.cmd !== "convert") return;
    queue = queue.then(() => run(request));
  };
  post({ cmd: "start" });
}
