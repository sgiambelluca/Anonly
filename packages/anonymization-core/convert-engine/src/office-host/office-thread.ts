/**
 * El script que corre **dentro del hilo de LibreOffice** (`em-pthread`), como
 * módulo: lo carga `zetaHelperWrapThread()` con un `import()` cuando el host le
 * manda `ZetaHelper::run_thr_script` (ADR-248 §2). Se empaqueta en un solo archivo
 * (`apps/react-client/vite.office-host.config.ts`), sin imports estáticos, y se
 * sirve junto a `zeta.js` en `officeAssetsBase`.
 *
 * `zetaHelperWrapThread()` deja `zetajs` en `globalThis.zetajsStore`.
 */

import { attachOfficeThread, type ThreadZetajs } from "./thread-controller.js";

interface ZetajsStore {
  readonly zetajs: ThreadZetajs;
}

const store = (globalThis as { zetajsStore?: ZetajsStore }).zetajsStore;
if (store === undefined) {
  throw new Error("zetajs no está cargado en el hilo de LibreOffice");
}
attachOfficeThread(store.zetajs);
