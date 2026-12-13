/**
 * La lógica del script que envuelve el hilo de LibreOffice (ADR-248 §2): el
 * código del `threadWrapScript` de `zetaHelper.js`, que allí es una URL `data:`
 * y la CSP bloquea (`script-src 'self' blob: 'wasm-unsafe-eval'`). El archivo
 * que la corre es `office-thread-wrap.ts`, del mismo origen y en `officeAssetsBase`.
 */

export interface ZetaHelperModule {
  zetaHelperWrapThread(): void;
}

/** Importa `zetaHelper.js` (por una URL de `officeAssetsBase`) y le entrega el hilo. */
export async function wrapZetaHelperThread(
  load: (url: string) => Promise<ZetaHelperModule>,
  url: string,
): Promise<void> {
  const helper = await load(url);
  helper.zetaHelperWrapThread();
}
