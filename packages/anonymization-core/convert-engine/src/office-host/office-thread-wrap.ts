/**
 * El script que envuelve el hilo de LibreOffice (ADR-248 §2). `soffice.js` lo
 * carga con `importScripts` dentro del hilo (`Module.uno_scripts`), así que es un
 * script clásico, empaquetado en un solo archivo y servido en `officeAssetsBase`
 * junto a `zetaHelper.js`.
 *
 * El `import()` es relativo a este archivo: no hay acá ninguna URL absoluta ni
 * de un CDN. No tiene lógica propia (vive en `thread-wrap.ts`); el humo con el
 * conversor real lo cubre.
 */

import { wrapZetaHelperThread, type ZetaHelperModule } from "./thread-wrap.js";

void wrapZetaHelperThread(
  (url) => import(/* @vite-ignore */ url) as Promise<ZetaHelperModule>,
  "./zetaHelper.js",
);
