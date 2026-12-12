# @anonly/convert-engine

Convierte un archivo que no es PDF en un PDF intermedio, para que el resto del pipeline lo lea como cualquier PDF. Con la 1.2 convierte imágenes sueltas (ADR-239: PNG, JPEG, WebP, GIF, BMP, TIFF y AVIF): una página por imagen, o por página de un TIFF, con una sola imagen de píxeles nativos que cubre la página entera (ADR-163).

## Ejecución

Corre en un **Web Worker real** (`ConvertWorker`) de tamaño 1: una conversión es un trabajo por documento, con una sola página decodificada a la vez. A diferencia de `ExportEngine`, el worker corre el **motor completo** (patrón de `pdf-engine`, ADR-036 §3 y ADR-055): el façade despacha el job `convert-image` y decodifica el resultado con `decodeConvertOutput`. Sin factory de worker inyectada corre in-process, que es como corren los tests.

El Orchestrator termina el pool al terminar cada conversión, sin esperar `idleDisposeMs`, para que su memoria vuelva antes del OCR (ADR-192).

Lo único que toca el navegador es `src/decode-native.ts` (`createImageBitmap` y `OffscreenCanvas`); los tests de Node lo mockean.

Spec: [`docs/core/Convert_Engine.md`](../../../docs/core/Convert_Engine.md).

Ver también: [`docs/adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md`](../../../docs/adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md), [`docs/adr/ADR-163-El-DPI-De-OCR-No-Supera-Al-Raster-Fuente.md`](../../../docs/adr/ADR-163-El-DPI-De-OCR-No-Supera-Al-Raster-Fuente.md), [`docs/adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md`](../../../docs/adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md).
