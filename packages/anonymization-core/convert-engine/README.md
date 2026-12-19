# @anonly/convert-engine

Convierte un archivo que no es PDF en un PDF intermedio, para que el resto del pipeline lo lea como cualquier PDF. Con la 1.2 convierte imágenes sueltas (ADR-239: PNG, JPEG, WebP, GIF, BMP, TIFF y AVIF): una página por imagen, o por página de un TIFF, con una sola imagen de píxeles nativos que cubre la página entera (ADR-163). También convierte Word, Excel y PowerPoint (ADR-240) con un LibreOffice compilado a WebAssembly, y descifra un Office con contraseña antes de convertir (ADR-242).

## Office

- `decryptOffice` (`decrypt-office`): lector de OLE, Agile y Standard con `crypto.subtle`, sin cargar LibreOffice. La contraseña vive solo en la pila de la llamada.
- `convertOffice` (`convert-office`): LibreOffice corre en un **Worker clásico anidado**, `office-host`, que el motor crea dentro del Worker del pool `convert` solo cuando llega este trabajo y mata al terminar. `office-host.js` se empaqueta aparte (`apps/react-client/vite.office-host.config.ts`) y se sirve en `officeAssetsBase` junto a los archivos de LibreOffice, que baja `pnpm assets:mirror`, y a `zeta.js` y `zetaHelper.js` de `zetajs`, que el build copia de `node_modules` (ADR-248).
- La frontera con el conversor es `src/office-host-port.ts` (los tests de Node la mockean); la lógica de abrir, preprocesar y exportar es `src/office-conversion.ts`, que habla con LibreOffice por una API mínima (`LibreOfficeApi`) y se prueba con un doble. El puente con LibreOffice es `zetajs` (ADR-248): `src/office-host/uno-bridge.ts` arranca el WebAssembly y le pasa cada conversión al hilo de LibreOffice (`office-thread.ts`, `thread-controller.ts`), donde `uno-adapter.ts` implementa `LibreOfficeApi` con UNO. Los tres scripts (`office-host.js`, `office-thread.js` y `office-thread-wrap.js`) se arman con `apps/react-client/vite.office-host.config.ts`.
- El Word limpio (ADR-243) no entra todavía: un Word se convierte tal cual llega, aceptando sus cambios y borrando sus comentarios por la API de LibreOffice (ADR-240 §5).

## Ejecución

Corre en un **Web Worker real** (`ConvertWorker`) de tamaño 1: una conversión es un trabajo por documento, con una sola página decodificada a la vez. A diferencia de `ExportEngine`, el worker corre el **motor completo** (patrón de `pdf-engine`, ADR-036 §3 y ADR-055): el façade despacha el job `convert-image` y decodifica el resultado con `decodeConvertOutput`. Sin factory de worker inyectada corre in-process, que es como corren los tests.

El Orchestrator termina el pool al terminar cada conversión, sin esperar `idleDisposeMs`, para que su memoria vuelva antes del OCR (ADR-192).

Lo único que toca el navegador es `src/decode-native.ts` (`createImageBitmap` y `OffscreenCanvas`); los tests de Node lo mockean.

Spec: [`docs/core/Convert_Engine.md`](../../../docs/core/Convert_Engine.md).

Ver también: [`docs/adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md`](../../../docs/adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md), [`docs/adr/ADR-163-El-DPI-De-OCR-No-Supera-Al-Raster-Fuente.md`](../../../docs/adr/ADR-163-El-DPI-De-OCR-No-Supera-Al-Raster-Fuente.md), [`docs/adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md`](../../../docs/adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md).
