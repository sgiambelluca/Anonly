<!-- CONTEXT: scope=export-engine | dependencias=core/Contracts.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,architecture/06_Pipeline.md,ADR-004-Rendering.md,ADR-009-Export-Strategy.md,ADR-012-Replacement-Modes.md,ADR-032-Export-EncodedPageImage-Requested-Warning.md,ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,ADR-044-Preview-Grupos-Mediacion-Orchestrator.md,adr/ADR-047-ExportEngine-Ensamblador-Worker-Dedicado.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md | audiencia=IA-implementador | fase=10 (fase 10.9: `buildPageReplacements` propaga `Replacement.fragments` —ADR-074 §1, el último salto de la cadena—, §15 ítem 16b; §12 corregido en fase 10: ExportWorker único, no RenderPool — ADR-036 §1; §15.16: export de `buildPageReplacements` — ADR-044 §4; §2/§6/§12/§13/§14/§15 por ADR-047: ensamblado pdf-lib en el worker, motor host-side dueño de su despacho; §9/§10/§13/§14/§15 en fase 10.5: leyenda opcional de marcadores, ADR-059; fase 10.6: §13 caso 22 y §14 —la leyenda absorbe los prefijos de género sin tocar `buildMarkerLegend`, ADR-060 §8—, y §4 + §"Sintetizadores (referencia)" —este motor NO consume `shared/synthesizer.ts`: el valor llega resuelto en `Replacement.replacementValue`, ADR-072 §2—) -->

# Export Engine — Spec de Motor

> Construye el PDF final reconstruido desde cero, adjuntando las imágenes renderizadas (lado anonimizado) como páginas con `@cantoo/pdf-lib`, el fork mantenido de pdf-lib (ADR-246). Garantiza no-recuperabilidad y metadata mínima.

**EngineId**: `export`
**Versión del spec**: 1.8.0
**Última actualización**: 2026-12-11

> **Nota (v1.8.0, ADR-243 §10.1 y ADR-246 §2, 2026-12-11 — enmiendas al cerrar la interfaz)**: `includeMarkerLegend` deja de ignorarse con `output: "docx"`: las filas de `buildMarkerLegend` llegan a `writeCleanDocx` como `legendRows`, y el Word limpio termina con la tabla de la hoja (§10.1, casos 52 a 54). La validación de `userTypes` de §9 vale también para el Word. Con PDF/A, el motor no cambia: el cliente manda siempre `pdfA: true` con las salidas PDF, y `false` sigue siendo válido.

> **Nota (v1.7.0, ADR-246, 2026-12-03 — PDF/A y el fork de pdf-lib)**: el motor pasa de `pdf-lib` a `@cantoo/pdf-lib` 2.11.1, el fork mantenido. El export sin PDF/A no cambia en lo que se ve ni en lo que contiene. Con `pdfA: true`, el host elige la conformidad según la salida (PDF/A-2B con `pdf-image` y PDF/A-2U con `pdf-text`) y la manda en `ExportSavePayload.pdfA`. El ensamblador llama a `convertToPDFA` antes de `save`, y el fork escribe el XMP, el `/ID` y el perfil sRGB, de cero y sin nada del original. La salida tiene su ADR; hasta que su frente la implementa, la regla de transición de ADR-238 §5 la sigue rechazando (§9, precisión del 2026-12-12). El test de no-regresión deja de exigir igualdad byte por byte. Ver §2, §4, §5, §9, §10, §10.3, §12, §13 casos 46 a 51, §14 y §15 ítem 33.

> **Nota (v1.6.0, ADR-244 y ADR-245 §6, 2026-12-03 — el PDF con texto)**: con `output: "pdf-text"`, cada página lleva la misma imagen que en `pdf-image` y encima una capa de texto invisible con solo el texto que se ve. Las palabras nativas pasan por la prueba de visibilidad del Render Engine (`RenderPageProvider.renderFullWithText`); las de OCR pasan siempre. Una palabra que toca una tapa no entra, y en el lugar de cada tapa va su reemplazo. El ExportWorker escribe la capa con una fuente propia sin glifos. Antes de entregar, el motor relee el PDF por un puerto nuevo, `ExportedPdfReader`, que implementa el Orchestrator con el PDF Engine, y falla cerrado con `EXPORT_PDF_TEXT_VERIFY_FAILED`. Las páginas de `hiddenLayerInWords` salen sin texto. `pdf-text` tiene su ADR; la regla de transición de ADR-238 §5 la rechaza hasta que su frente la implementa (§9, precisión del 2026-12-12). Ver §2, §3, §6, §9, §10, §10.2, §11, §13 casos 34 a 45, §14 y §15 ítem 32.

> **Nota (v1.5.0, ADR-243, 2026-11-24 — el Word limpio)**: con `output: "docx"`, el motor escribe el Word limpio desde el paquete limpio retenido, con `@anonly/ooxml` (`core/OOXML.md`), en vez de armar un PDF. Ubica cada reemplazo en el XML; si alguno no se ubica, falla con `EXPORT_DOCX_UNLOCATED` y la lista de los que no se ubicaron. Las imágenes tapadas las dibuja el Render Engine por `RenderPageProvider.coverImagePart`. Antes de entregar, relee el Word y falla cerrado con `EXPORT_DOCX_VERIFY_FAILED`. En las salidas PDF, las páginas de `origin: "unseen-text"` no se exportan. `docx` tiene su ADR; la regla de transición de ADR-238 §5 la rechaza hasta que su frente la implementa (§9, precisión del 2026-12-12). Ver §2, §6, §9, §10, §11, §13 casos 26 a 33 y §14.

> **Nota (v1.4.1, ADR-219 §6, 2026-11-20 — precisiones de la auditoría de F4b)**: §9 lista `userTypes` entre las entradas, como ya hacía §6. El caso 22 fija el orden de las filas de tipos propios (`localeCompare(…, "es")` y después `id`), y §9 rechaza con `InvalidInputError` un tipo propio de la leyenda sin definición en `userTypes`, que con el Orchestrator no ocurre. Dos filas nuevas de §14. El ítem 27 de §15 aclara que desde la 1.1 el Orchestrator delega en `renderLegendPages` (ítem 28b).

> **Nota (v1.4.0, ADR-219, 2026-10-19 — tipos propios en la hoja de referencia)**: `ExportEngineInput` gana `userTypes`, las definiciones de los tipos propios guardados y del documento, para nombrar sus filas. `RenderPageProvider.renderLegend` devuelve **una o más** imágenes, porque con tipos propios la hoja ya no entra siempre en una página (ADR-219 §6), y `ExportSavePayload.legendImage` pasa a `legendImages`. El PDF tiene `pageCount + N` páginas, con N ≥ 1 si hay leyenda. Ver §6, casos 21, 22 y 24, §14 y §15.

> **Nota (v1.3.0, ADR-059, 2026-08-06 — leyenda opcional de marcadores)**: `ExportOptions` gana `includeMarkerLegend: boolean` (default `false`). Con el flag, el `save` agrega una **página final** con la referencia `prefijo → tipo` de los marcadores que ADR-057 pudo abreviar — `MAT` y `PAT` no se leen solos, y son matrícula y patente. **Regla dura: `token → tipo`, nunca `token → valor original`**, garantizada **por tipo** y no por convención: `MarkerLegendEntry` no tiene ningún campo capaz de transportar contenido del documento, así que filtrar un dato exige cambiar el contrato (mismo mecanismo que `includeOriginalMetadata: false`). **La leyenda se rasteriza como cualquier otra página**: este motor no tiene canvas, así que la imagen se pide por `RenderPageProvider.renderLegend` —el puerto que ya existía para pedirle imágenes a Render, mediado por el Orchestrator (P-1)— y se embebe con `embedPng`/`embedJpg` + `addPage` + `drawImage`. Se evaluó dibujarla con `drawText` de pdf-lib, que era mucho más barato, y **se rechazó** para no romper que el export sea 100% imagen: esa propiedad se audita en un segundo, mientras que una sola capa de texto convierte la auditoría en un juicio sobre su contenido. Consecuencia: ADR-004 y ADR-009 quedan intactos, sin erratas ni salvedades. Va en el `save` y no en `appendPage` —se aplica una vez al final, igual que la metadata, y no tiene `pageIndex` del que ser idempotente—. Sin el flag, el export no cambia en nada. Ver §6, §9, §13 casos 21-25 y §14, incluidos los dos tests de `tests/security/`.

> **Nota (ADR-047, 2026-07-24 — reparto host/worker para PR16)**: `export()` queda **entero host-side** (validación, loop por página, `RenderPageProvider`, retry/timeout, los cuatro eventos, sanitización de `title`/`filename` y la creación del blob URL). Al ExportWorker cruzan **dos operaciones de pdf-lib**: `append-page` (`embedJpg`/`embedPng` + `addPage` + `drawImage`) y `save` (metadata + `save({ useObjectStreams: true })` → `ArrayBuffer` transferido). A diferencia de Render/Ocr/Ner, este worker **sí retiene estado**: el `PDFDocument` en construcción y el `documentId` al que pertenece — es un **ensamblador de un documento a la vez**, no un kernel puro, porque pdf-lib ensambla incrementalmente y no es thread-safe (§12). Reglas del estado: `documentId` distinto → descarta el parcial y arranca de nuevo; `append-page` con un `pageIndex` ya adjuntado → no-op idempotente (hace seguro el reintento del host y elimina el modo de falla "página duplicada" que el guard `pageCountBeforeAttempt` cubría cuando el `pdfDoc` era local); `CANCEL` descarta el parcial; tras un `save` exitoso, el estado se limpia. El transporte reusa `WorkerPool` con `size: 1` construido por el façade e inyectado por constructor (`new ExportEngine(pool?)`, sin argumento → fallback in-process bit-idéntico, ADR-035), con `maxRetriesOverride: 0` y normalización por `code` de `EXPORT_TIMEOUT`/`EXPORT_FAILED` en el borde del puerto — **matiza** ADR-036 §1 ("sin `WorkerPool`") sin revertir su sustancia: no hay quinta clave en `WorkerPoolConfig` ni cola multi-worker. Interfaz de §6: sin cambios de firma salvo el constructor.

> **Nota (ADR-044 §4, 2026-07-23)**: `buildPageReplacements` (función pura interna: grupos → `Replacement[]` de una página, filtrando `enabled === false`) pasa a exportarse desde `index.ts`: el façade la importa para computar los reemplazos del preview mediado por el Orchestrator con la misma semántica que el export. Sin ningún otro cambio en este motor (§15.16).

> **Nota (ADR-074 §1, 2026-08-15 — `buildPageReplacements` propaga `fragments`)**: `OccurrenceRef` gana `fragments`, la descomposición por línea de una ocurrencia que cruza un salto de renglón (`03_Data_Model.md` §8), y esta función es **el último salto** de la cadena `Word → Occurrence → OccurrenceRef → Replacement`: copia el campo del member al `Replacement`, y un member sin el campo produce un `Replacement` sin el campo. Es una copia de un campo más, pero **se propaga explícitamente y tiene test**, por el precedente de ADR-066 §6: un campo geométrico que "viaja solo" por esta cadena se cayó en silencio una vez y el defecto llegó a prueba manual con todos los gates en verde. Quien **pinta** por fragmento es `render-engine` (ADR-074 §4); este motor solo tiene que no perder el dato. Ningún otro cambio acá — el ensamblado pdf-lib recibe imágenes ya rasterizadas y no mira bboxes.

> **Nota (ADR-032, 2026-07-16)**: `RenderPageProvider.renderFull` devuelve `EncodedPageImage` (bytes codificados; pdf-lib no embebe `ImageData`); `EXPORT_REQUESTED` lo escucha el **Orchestrator**, que llama `export()` directamente (Export no se suscribe a eventos; patrón ADR-014); `EXPORT_NO_ENABLED_GROUPS` es `logger.warn` + continuar, la confirmación del usuario es pre-export. `ExportOptions`/`ExportMetadata` quedan formalizados en `03_Data_Model.md` §19.
>
> **Nota (ADR-034 §3, 2026-07-16)**: `EncodedPageImage` se **promueve a `@anonly/shared`** (apareció el segundo consumidor que ADR-032 anticipó: Render lo produce vía `RenderPageOutput.encoded`). La definición canónica pasa a `Contracts.md` §7 (forma intacta); la de §6 de este spec queda como réplica documental y `export-engine` re-importa el tipo desde shared — cambio de código en el PR del Hito 9 (patrón ADR-029 §4).

> **Nota (ADR-027, 2026-07-11)**: el tipo de config canónico es `ExportConfig` (Contracts.md §6); el alias `ExportEngineConfig` de §6/§15.2 queda eliminado (mismo patrón que ADR-021 §2, ADR-023 §1 y ADR-026).

> **Nota (ADR-021, 2026-07-09)**: este motor se implementa **inline** en su hito, sin crear su pool propio; `WorkerPoolManager` y los pools llegan con el Orchestrator (Hito 9), sin cambio de interfaz pública (precedentes ADR-013/ADR-020). Leer §12 y los ítems de workers/pool del §15 como Hito 9; cancelación cooperativa con checkpoints inline, el SLA < 200 ms se valida en Hito 9/11. Los tests unit/contract/edge mockean la frontera de la librería externa (Code_Standards §10, ADR-021 §5).

---

## 1. Objetivo

Ejecutar el flujo de export al ser invocado por el Orchestrator (que escucha `EXPORT_REQUESTED` y arma el `ExportEngineInput`; ADR-032 §2): coordinar el render full de las páginas anonimizadas, ensamblar un `PDFDocument` nuevo con pdf-lib y devolver un `ArrayBuffer` (transferido) que el host expone como `blobUrl` para descarga.

---

## 2. Responsabilidades

- Ejecutar `export(input)` cuando el Orchestrator lo invoca (el Orchestrator escucha `EXPORT_REQUESTED`; ADR-032 §2).
- Validar que haya al menos un grupo `enabled`; si no, loguear warning (`ctx.logger.warn` con code `EXPORT_NO_ENABLED_GROUPS` en metadata) y continuar (ADR-032 §3).
- Coordinar con `RenderEngine` el render full (`mode = "full"`, `kind = "anonymized"`) de cada página con los `Replacement[]` resueltos.
- Construir un `PDFDocument` vacío con `@cantoo/pdf-lib` (ADR-246). Hito 8: inline; desde PR16 (ADR-047): en el **ExportWorker** — el `PDFDocument` vive del otro lado de la frontera; el fallback in-process usa el mismo módulo de ensamblado.
- Adjuntar cada imagen renderizada como página (con dimensiones correctas según DPI), vía el mensaje `append-page` (idempotente por `pageIndex`, ADR-047 §4).
- Generar metadata mínima (`ExportMetadata`) sin copiar nada del original — se arma y sanitiza en host y viaja en `ExportSavePayload`, que es donde el ensamblador la aplica.
- Serializar el `PDFDocument` a `ArrayBuffer` y transferirlo al host.
- Emitir `EXPORT_STARTED`, `EXPORT_PROGRESS`, `EXPORT_FINISHED`, `EXPORT_FAILED`.
- Garantizar no-recuperabilidad (sin capas de texto, sin bookmarks, sin JS, sin forms, sin XMP del original). Con `output: "pdf-text"`, la única capa de texto es la de §10.2, con solo el texto que se ve, y se verifica antes de entregar.
- **Con `output: "pdf-text"`, armar, escribir y verificar la capa de texto** (ADR-244, §10.2 de este spec).
- **Con `pdfA: true`, convertir el PDF a PDF/A antes de guardarlo** (ADR-246, §10.3 de este spec).
- **En las salidas PDF, no exportar las páginas de `origin: "unseen-text"`** (ADR-243 §4): el PDF sale de las páginas del documento.
- **Con `output: "docx"`, escribir el Word limpio** (ADR-243 §5 y §6, §10 de este spec): ubicar los reemplazos, pedir las imágenes tapadas, escribir y verificar, con `@anonly/ooxml`.

---

## 3. Fuera de alcance

- Renderizar imágenes (es tarea de `render-engine`; Export las consume).
- Detectar entidades.
- Agrupar ocurrencias.
- Conocer React ni UI.
- Persistir nada.
- Hacer OCR.
- Conservar texto que no se ve en la imagen. Con `output: "pdf-text"`, la capa lleva solo el texto que se ve (ADR-244 §1); el texto del original no se copia nunca.
- Hacer OCR de la imagen exportada para la capa: la vía de OCR al exportar no entra en la 1.2 (ADR-244 §4).

---

## 4. Dependencias permitidas

- `@anonly/shared`
- `@cantoo/pdf-lib` **2.11.1**, versión exacta, y su peer `html-entities` con `^2.6.0` (ADR-246 §1). Reemplaza a `pdf-lib` (ADR-001, ADR-009, ADR-241). Sus dependencias (`fflate`, `culori`, `node-html-better-parser` y `tslib`) entran con los rangos que pide el fork. Actualizarlo es un commit propio, con los tests de §14 de PDF/A y la no-regresión.
- `@anonly/ooxml` (ADR-243 §2, `core/OOXML.md`): el plan, la escritura y la verificación del Word limpio. Es un paquete puro, no un motor.
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `Document`, `Page`, `EntityGroup`, `Replacement`, `ExportOptions`, `ExportMetadata`, `ExportConfig`, `Rule`, `BoundingBox`, `ReplacementMode`, `Word`, `TextLayerWord`, `ExportedPdfReader`, `RenderedPageWithText`, `CoverImagePartInput`, `CoveredImagePart`, `ExportOutput`
- Tipos de `architecture/03_Data_Model.md` §18: `MarkerLegendRow`
- `architecture/04_Event_System.md`: `EXPORT_STARTED`, `EXPORT_PROGRESS`, `EXPORT_FINISHED`, `EXPORT_FAILED` (solo emisión; Export no consume eventos — ADR-032 §2)
- ~~Sintetizadores: `shared/synthesizer.ts` para valores sintéticos deterministas por seed.~~ **Retirado por ADR-072 §2**: este motor nunca lo usó y no debe usarlo. El valor sintético llega ya resuelto en `Replacement.replacementValue`; recomputarlo acá sería una segunda fuente de verdad capaz de discrepar del preview. Ver §"Sintetizadores (referencia)".

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- Cualquier otro motor (Export consume `RenderEngine` por evento/injection, no por import directo)
- `pdfjs-dist`, `tesseract.js`, `@huggingface/transformers`, `onnxruntime-web`
- `pdf-lib`: lo reemplaza `@cantoo/pdf-lib` (ADR-246 §1). ESLint lo bloquea en `packages/`, tests incluidos.
- Node builtins (`fs`, `http`), libs de network

> Nota: Export no importa `render-engine` directamente. Recibe las imágenes renderizadas vía un contrato con el Orchestrator (que sí conoce ambos). Ver §6.

---

## 6. Interfaces públicas

```ts
// ExportConfig es el tipo canónico de Contracts.md §6 (re-exportado por @anonly/shared);
// se reproduce aquí solo para documentar sus defaults (ADR-027).
export interface ExportConfig {
  readonly defaultDpi: number;              // default 150
  readonly defaultImageFormat: "png" | "jpeg"; // default "jpeg"
  readonly defaultJpegQuality: number;      // default 0.85
}

export interface ExportEngineInput {
  readonly documentId: string;
  readonly document: Document;              // para dimensiones de página
  readonly groups: ReadonlyArray<EntityGroup>; // grupos enabled se incluyen
  readonly rules: ReadonlyArray<Rule>;
  readonly options: ExportOptions;
  readonly renderPageProvider: RenderPageProvider; // abstraction over RenderEngine
  // ADR-219 §6: tipos propios guardados y del documento, para nombrar sus filas
  // en la hoja de referencia. Los pasa el Orchestrator.
  readonly userTypes: ReadonlyArray<UserEntityTypeDefinition>;
  // ADR-243 §5 y §9: solo con options.output "docx". Copias de lo que retiene
  // el Orchestrator de un Word; se transfieren.
  readonly docx?: {
    readonly cleanPackage: ArrayBuffer;
    readonly alignment: ArrayBuffer;   // formato de core/OOXML.md §6.5
  };
  // ADR-244 §7: obligatorio con options.output "pdf-text". Relee el PDF ya
  // armado; lo implementa el Orchestrator con el PDF Engine (P-1).
  readonly exportedPdfReader?: ExportedPdfReader;
}

// ADR-243 §9, punto 4: una parte de imagen del Word, tapada. Declarados en
// @anonly/shared (Contracts.md §5.3): Render y Export los usan sin importarse.
export interface CoverImagePartInput {
  readonly bytes: ArrayBuffer;
  readonly mime: string;              // el de la parte: image/png, image/jpeg…
  readonly covers: ReadonlyArray<{    // en píxeles de la parte
    readonly bbox: BoundingBox;
    readonly replacementValue: string;
    readonly mode: ReplacementMode;
  }>;
}
export interface CoveredImagePart {
  readonly bytes: ArrayBuffer;
  readonly mime: "image/png" | "image/jpeg";
}

export interface EncodedPageImage {
  readonly bytes: ArrayBuffer;     // imagen codificada (PNG o JPEG), lista para embedPng/embedJpg
  readonly format: "png" | "jpeg";
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface RenderPageProvider {
  renderFull(pageIndex: number, replacements: ReadonlyArray<Replacement>, abortSignal: AbortSignal): Promise<EncodedPageImage>;
  // ADR-059 §5: la leyenda se rasteriza como cualquier otra página, y este motor
  // no tiene canvas. Se extiende el puerto que ya existía en vez de inventar un
  // canal nuevo entre motores: lo implementa el Orchestrator, único autorizado a
  // hablarle a los dos (P-1). Recibe filas de strings YA COMPUESTAS — el kernel de
  // Render no ve EntityType ni EntityGroup. Solo se invoca con includeMarkerLegend.
  // ADR-219 §6: una o más páginas, en orden; las pagina Render.
  renderLegend(rows: ReadonlyArray<MarkerLegendRow>, abortSignal: AbortSignal): Promise<ReadonlyArray<EncodedPageImage>>;
  // ADR-243 §9, punto 4: tapar una parte de imagen del Word. La dibuja Render
  // como una página, con la caja y el texto del reemplazo, y la devuelve en el
  // mismo formato (JPEG sigue JPEG; lo demás, PNG). Solo con output "docx".
  coverImagePart(input: CoverImagePartInput, abortSignal: AbortSignal): Promise<CoveredImagePart>;
  // ADR-244 §3: la imagen del export y la prueba de visibilidad, del mismo
  // trabajo render-page. `words` son las Page.words de la página; los índices
  // de textVisibility son de ese array. Solo con output "pdf-text".
  renderFullWithText(
    pageIndex: number,
    replacements: ReadonlyArray<Replacement>,
    words: ReadonlyArray<Word>,
    abortSignal: AbortSignal,
  ): Promise<RenderedPageWithText>;
}

export interface ExportEngineOutput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;    // PDF final, o el Word limpio con output "docx"; transferido
  readonly sizeBytes: number;
  readonly durationMs: number;
}

export class ExportEngine implements IEngine {
  readonly id = EngineId.Export;
  // pool (ADR-047 §2): puerto interno de despacho (espejo de OcrJobPool/ADR-045
  // §2), inyectado por el façade en createCore sobre un WorkerPool de size 1.
  // Sin argumento → fallback in-process que invoca el mismo ensamblador
  // (bit-idéntico, ADR-035); es lo que los tests del motor ya esperan.
  constructor(pool?: ExportJobPool);
  init(ctx: EngineContext): Promise<void>;
  export(input: ExportEngineInput, ctx: EngineContext): Promise<ExportEngineOutput>;
  dispose(): Promise<void>;
}
```

**Semántica del despacho (ADR-047 §1–§5)**: por cada página, tras obtener el `EncodedPageImage` del `renderPageProvider`, el motor despacha `append-page` (`ExportPagePayload`, `03_Data_Model.md` §18: bytes + `imageFormat` + `pageWidthPt`/`pageHeightPt`) con `maxRetriesOverride: 0`; al terminar el loop despacha `save` (`ExportSavePayload` con la `ExportMetadata` ya sanitizada) y recibe el `ArrayBuffer` transferido. Los dos loops de retry (render y `save`) y el timeout de 30 s (`workerPool.timeouts["export-page"]`) siguen siendo host-side; un `EXPORT_TIMEOUT`/`EXPORT_FAILED` que cruzó el worker llega deserializado y se re-instancia por `code` antes de decidir el reintento. El blob URL de `EXPORT_FINISHED` lo crea el motor en host, nunca el worker.

> El `RenderPageProvider` es inyectado por el Orchestrator (que conoce ambos engines). Esto evita la dependencia directa `export-engine → render-engine`, manteniendo el principio A-6 (sin dependencias entre motores).

> `renderFull` devuelve bytes **codificados** (ADR-032 §1): pdf-lib solo embebe PNG/JPEG (`embedPng`/`embedJpg`), y codificar `ImageData` requiere canvas — dominio de Render/host, no del ensamblador (coherente con `ExportPagePayload.pageImage: ArrayBuffer` y 05 §7.4/§7.5). El Orchestrator construye el provider **preconfigurado con las `ExportOptions`** del request (dpi/formato/calidad); Export solo pasa `pageIndex`/`replacements`/`abortSignal`. Las dimensiones de página en puntos PDF salen de `document.pages[i].width/height`.

---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `EXPORT_STARTED` | al iniciar el export | `ExportStarted` | async | sí |
| `EXPORT_PROGRESS` | por página ensamblada | `ExportProgress` | async | sí |
| `EXPORT_FINISHED` | al serializar y transferir el PDF final | `ExportFinished` con `blobUrl`, y con `output` y `pdfA` copiados de las opciones (ADR-238 §5) | async | sí |
| `EXPORT_FAILED` | al fallar el export | `ExportFailed` | async | sí |

Canal: `EventChannel.Export`.

> `EXPORT_FINISHED.blobUrl` (ADR-032 §4): en Hito 8 (inline) el motor lo crea él mismo con `URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }))` — blob real, a diferencia del placeholder de Render (ADR-031 §5). En Hito 9 lo arma el host a partir del `ArrayBuffer` transferido (un worker no tiene `createObjectURL` garantizado); la revocación del URL es responsabilidad del host (mismo criterio que el pendiente de Render en MVP.md §4).

---

## 8. Eventos que consume

**Ninguno** (ADR-032 §2). `EXPORT_REQUESTED` lo escucha el **Orchestrator**, que arma `ExportEngineInput` y llama `ExportEngine.export()` directamente — mismo patrón que `DOCUMENT_IMPORTED`/ADR-014. En Hito 8 (inline) el caller directo son los tests/el façade (precedente ADR-030 §1).

Tampoco escucha `RENDER_FINISHED`: las imágenes llegan vía `renderPageProvider` (síncrono desde el punto de vista del flujo de export).

---

## 9. Entradas

```ts
ExportEngineInput {
  documentId: string;
  document: Document;
  groups: ReadonlyArray<EntityGroup>;  // solo los enabled se procesan
  rules: ReadonlyArray<Rule>;
  options: ExportOptions;
  renderPageProvider: RenderPageProvider;
  userTypes: ReadonlyArray<UserEntityTypeDefinition>;  // ADR-219 §6: guardados y del documento
  exportedPdfReader?: ExportedPdfReader;  // ADR-244 §7: obligatorio con output "pdf-text"
}

ExportOptions {
  imageFormat: "png" | "jpeg";
  jpegQuality: number;        // 0..1
  dpi: number;                // 150 default, 300 alta calidad
  includeOriginalMetadata: false;  // SIEMPRE false por tipo
  title?: string;
  filename: string;
  includeMarkerLegend: boolean;    // ADR-059 §1, default false
  coveredPages?: ReadonlyArray<number>; // ADR-190 §5: páginas enteramente negras
}
```

**Restricciones**:
- `document.pageCount > 0`. Si `pageCount = 0`, lanza `InvalidInputError`.
- `options.dpi > 0` y `≤ 600` (limit superior razonable).
- `options.jpegQuality ∈ [0.5, 1]` si `imageFormat = "jpeg"`.
- `options.includeOriginalMetadata` debe ser literalmente `false` (garantía de tipo).
- `options.coveredPages` (ADR-190 §5), si está, tiene índices enteros en `[0, document.pageCount)`. Un índice fuera de rango o no entero lanza `InvalidInputError`, y los duplicados se ignoran.
- `renderPageProvider` debe estar poblado.
- **La salida (ADR-238 §5)**, antes de rasterizar ninguna página. Lanza `InvalidInputError`:
  - si `options.output` no está en `exportOutputsFor(document.sourceFormat)`;
  - si `options.pdfA` es `true` con `options.output === "docx"`;
  - si `options.filename` no termina en `exportExtension(options.output)`, sin importar mayúsculas.
- **La regla de transición** de ADR-238 §5 (precisión del 2026-12-12): las tres salidas tienen su ADR, pero hasta que su frente de `Plan_1.2.md` §9 las implementa, el motor rechaza con `InvalidInputError`, antes de cualquier trabajo, `output: "pdf-text"` y `pdfA: true` (frente 6) y `output: "docx"` (frente 4). Nunca cae en `pdf-image` con otra salida pedida. Es un estado de la branch de trabajo: ningún build publicado pasa por él, y cada rechazo se borra con su test cuando llega su frente. Con `output: "pdf-image"` y `pdfA: false`, el export es el de siempre (ADR-009): las mismas páginas, los mismos píxeles, sin texto y con las mismas claves de Info (caso 51). Ya no es igual byte por byte, porque el fork arma el flujo de objetos de otra forma y recomprime el PNG con `fflate` (ADR-246 §6).
- **Con `output: "pdf-text"`** (ADR-244 §7), además lanza `InvalidInputError` si falta `input.exportedPdfReader`, antes de rasterizar ninguna página.
- **Con `output: "docx"`** (ADR-243 §7), además lanza `InvalidInputError`:
  - si `document.docxUnavailable` está;
  - si falta `input.docx`.
- **Las páginas de `origin: "unseen-text"`** en las salidas PDF: no se rasterizan ni se exportan, y `coveredPages` puede nombrarlas sin efecto en el PDF.
- Con `options.includeMarkerLegend`, cada tipo propio de un grupo `enabled` en modo `placeholder` tiene su definición en `userTypes` (ADR-219 §6). Si falta, lanza `InvalidInputError` antes de rasterizar ninguna página. Con el Orchestrator no ocurre: pasa los tipos guardados y los del documento, y borrar un tipo del documento borra sus grupos (ADR-225 §4). Sin la leyenda, `userTypes` no se consulta.

---

## 10. Salidas

```ts
ExportEngineOutput {
  documentId: string;
  buffer: ArrayBuffer;        // PDF final, transferido
  sizeBytes: number;
  durationMs: number;
}
```

Garantías del PDF final:
- Sin capas de texto del original. **Con `output: "pdf-image"`, sin capas de texto, punto** (ADR-059 §4): ninguna página del export contiene objetos de texto, incluida la de leyenda, que se rasteriza como cualquier otra. Verificado por el test `export-has-no-text-objects` (`08_Security_Model.md` §11), que convierte "el export es 100% imagen" en una aserción de CI en vez de una convención.
- **Con `output: "pdf-text"`** (ADR-244), la única capa de texto es la de §10.2: invisible, con solo el texto que se ve en la imagen, y releída y verificada antes de entregar. La hoja de referencia, las páginas de `coveredPages` y las de `hiddenLayerInWords` no llevan texto.
- Sin bookmarks, links, JavaScript, forms del original.
- Sin XMP ni metadata sensible del original. Con `pdfA: true`, el fork escribe un XMP de cero, con solo los campos de §10.3.
- Metadata propia: `producer = "Anonly"`, `creator = "Anonly"`, `creationDate = now`, `title` opcional.
- Cada página es una imagen a `options.dpi` con `options.imageFormat`.
- Las páginas de `origin: "unseen-text"` no están (ADR-243 §4).

### 10.1 El Word limpio (`output: "docx"`)

ADR-243 §5 y §6. El buffer de salida es el Word limpio, no un PDF.

1. **Plan**, en el ExportWorker: `planDocxReplacements` (`core/OOXML.md` §6.6) con el paquete limpio, la alineación, `document.pages` y los `Replacement` de todos los grupos `enabled`.
   - **Con `coveredPages`** (ADR-190 §5): cada palabra de esa página cuenta como un reemplazo en modo `redact`, y cada imagen que dibuja, como una tapa entera. Es lo que hace una página tapada en el PDF, llevado al Word (ADR-243 §9, punto 7).
2. **Si `unlocated` no está vacío**, falla con `EXPORT_DOCX_UNLOCATED` y esa lista en `details.replacements`, sin escribir nada. La interfaz los muestra y ofrece el PDF.
3. **Imágenes**: por cada `imageCovers[i]`, `renderPageProvider.coverImagePart`, de a una.
4. **Escritura**, en el ExportWorker: `writeCleanDocx` (`core/OOXML.md` §6.7).
5. **Verificación**, en el ExportWorker: `verifyCleanDocx` con los `originalValue` de los reemplazos, sin repetir (§6.8 de `core/OOXML.md`). Si da `{ ok: false }`, falla con `EXPORT_DOCX_VERIFY_FAILED` y su `check`, sin entregar el archivo.
6. **Entrega** el Word limpio en `ExportEngineOutput.buffer`, con su blob URL.

- **El transporte** es el mismo ExportWorker, con dos operaciones nuevas bajo `jobType: "export-page"`, sin `WorkerJobType` nuevo (mismo criterio que ADR-059 §5): `plan-docx`, que retiene el plan por `documentId` como hoy retiene el `PDFDocument`, y `write-docx`, que escribe, verifica, devuelve el `ArrayBuffer` transferido y limpia el estado. `CANCEL` descarta el plan.
- **Plazo**: `timeouts["export-page"]` por operación. **Sin reintentos** en el camino del Word: escribir y verificar es determinista, y un reintento no cambia el resultado.
- **Progreso**: `EXPORT_PROGRESS` con `total` = cantidad de imágenes tapadas + 2, una vez después del plan, una por imagen y una al escribir.
- **Metadata**: el Word limpio no lleva `docProps` (ADR-243 §1). `options.title` no se escribe en el Word.
- **La hoja de referencia** (ADR-243 §10.1): con `options.includeMarkerLegend`, el paso 4 pasa a `writeCleanDocx` las filas de `buildMarkerLegend` como `legendRows`, las mismas que irían a `renderLegend` en un PDF. Sin filas, no pasa nada y avisa como el caso 23.
- **Lo que no hace**: rasterizar páginas, llamar a `renderFull` o `renderLegend`.

### 10.2 El PDF con texto (`output: "pdf-text"`)

ADR-244, con la enmienda de ADR-245 §6. Es el PDF de `pdf-image`, con la misma imagen por página, y una capa de texto invisible encima. **La regla que manda todo lo demás: el texto de la capa es el que se ve en la imagen, ni más ni menos.**

1. **Qué páginas llevan capa.** Todas las del documento salvo estas, que salen como en `pdf-image`:
   - las de `coveredPages` (ADR-190 §5), que salen negras;
   - las de `hiddenLayerInWords` (ADR-244 §4, ADR-245 §6): un escaneo con capa invisible analizado con la opción apagada;
   - las de la hoja de referencia (ADR-059), que siguen siendo solo imagen.

   Las de `origin: "unseen-text"` no salen (ADR-243 §4). Una página con `hiddenLayer` lleva el texto de `Page.words`, que es el del OCR; `hiddenLayer` no se lee nunca acá (ADR-245 §6).
2. **Imagen y prueba** (ADR-244 §3), por cada página que lleva capa:
   - Con al menos una palabra de `source: "pdf"`: `renderPageProvider.renderFullWithText(pageIndex, replacements, page.words, abortSignal)`. Las palabras que pasan son las de `visibleWordIndices`. Si `textVisibility.status` es `"unavailable"`, el export falla con `EXPORT_PDF_TEXT_VERIFY_FAILED`, `check: "visibility"` y ese `pageIndex`, sin reintentar.
   - Sin ninguna (una página escaneada, o vacía): `renderFull`, como en `pdf-image`, y pasan todas sus palabras, que salen de la tinta.
   - El plazo y el reintento por página son los de `renderFull` (§11): un render que falla se reintenta igual.
3. **Las tapas** (ADR-244 §5), sobre las palabras que pasaron. Los reemplazos son los mismos que dibuja la imagen (`buildPageReplacements`).
   - Una palabra cuya caja tiene área de intersección mayor que cero con cualquier fragmento (`fragments ?? [bbox]`) de cualquier reemplazo de la página **no entra**, aunque la toque apenas.
   - Cada reemplazo que no es `redact` suma una palabra con su `replacementValue`, **una sola vez**, en su fragmento más ancho (empate: el primero en orden de lectura) y con la `rotation` de ese fragmento, como lo dibuja la imagen (ADR-074 §4).
   - `redact` no suma nada: en la imagen hay una caja negra sin texto.
   - Una palabra que no pasó la prueba no deja marca: no se reemplaza por nada, ni por `[####]`.
4. **Orden y recorte.** La capa va en el orden de lectura de la página (`03_Data_Model.md` §4): las palabras que quedaron, en el orden de `Page.words`, y cada reemplazo donde estaba la primera palabra que tapó. Un reemplazo que no tapó ninguna palabra se intercala por la posición de su fragmento: después de los renglones de arriba y, en su renglón, por `x`. Cada caja se recorta a la página, porque pdfjs descarta el texto que cae fuera de la hoja; una caja que queda sin área sale de la capa. El texto va en NFC.
5. **La escritura** (ADR-244 §6), en el ExportWorker: `append-page` lleva la capa en `ExportPagePayload.textLayer`, y el worker la escribe encima de la imagen.
   - **La fuente**: un TrueType mínimo, constante del motor, con dos glifos vacíos. Se embebe una vez por documento como Type0 con `CIDFontType2` e `Identity-H`. Cada carácter distinto del documento recibe un CID, y todos van al glifo vacío, con el mismo avance. `save` escribe el `ToUnicode` del documento con todos los CID usados. Sirve para cualquier escritura.
   - **Una palabra por objeto de texto**, en modo de render 3 (invisible), con el cuerpo del alto de su caja, `Tz` para que el ancho del texto coincida con el de la caja, y `Tm` para los giros de 90, 180 y 270°. Un espacio entre palabras consecutivas de la capa, para que la relectura las separe.
   - **Contenido comprimido.** La imagen de la página es la misma que en `pdf-image`, byte por byte.
   - Con `@cantoo/pdf-lib` (ADR-246). El spike de PDF/A armó esta capa con las dos librerías, y pasa PDF/A-2U y 3U gracias a su `ToUnicode`.
6. **La verificación** (ADR-244 §7), después de `save` y antes de entregar. Es independiente de quien escribió la capa: la lee pdfjs, por `input.exportedPdfReader.readText(buffer, abortSignal)`.
   - Por cada página del PDF, con lo que se planeó para ella (vacío en las páginas sin capa):
     - **`check: "covered"`**: una palabra releída cuya caja tiene intersección mayor que cero con un fragmento de un reemplazo de esa página pasa solo si su texto es el `replacementValue` de alguno de esos reemplazos, un pedazo contiguo de él (pdfjs relee partido el texto de una caja angosta), o uno de esos con palabras planeadas vecinas pegadas que no tocan ninguna tapa. Sobre un `redact` no pasa ninguna.
     - **`check: "text"`**: los caracteres releídos, sin espacios y en NFC, son los planeados, comparados como bolsa de caracteres. Una comparación exacta marcaría de más: pdfjs pega palabras y reordena el texto bidireccional. Una página que no lleva capa no tiene que releer ningún carácter.
   - `pageIndex` es el índice de la página en el PDF exportado. Para las páginas del documento coincide con `Page.index`, porque las de `origin: "unseen-text"` van al final y no salen.
   - **Si algo no da**, falla con `EXPORT_PDF_TEXT_VERIFY_FAILED`, su `check` y su `pageIndex`, sin el texto ni el valor. No se entrega el archivo ni se crea el blob URL.
   - **Si la relectura misma falla**, el export falla con `EXPORT_FAILED`, sin reintentar: no se entrega un archivo que no se pudo verificar.
   - **Lo que no ve**: una palabra del original que además es un pedazo del reemplazo (1 de 461 tapas en el spike, ADR-244 §7). Esa palabra ya está a la vista en el reemplazo.
7. **Progreso**: `EXPORT_PROGRESS` como en `pdf-image`, con un paso más al final para la verificación.
8. **Costo** (ADR-244 §9): unos 65 ms más por página con texto nativo, medidos en Node: 30 ms de la prueba, menos de 1 ms de la capa y 35 ms de la relectura. Una página escaneada casi no suma.

### 10.3 PDF/A (`pdfA: true`)

ADR-246. Es una variante de las dos salidas PDF, no una salida aparte.

1. **El nivel lo fija la salida** (ADR-246 §2): PDF/A-2B con `pdf-image` y PDF/A-2U con `pdf-text`. El usuario no lo elige.
2. **El host** pone la conformidad en `ExportSavePayload.pdfA` (`"2B"` o `"2U"`). Sin PDF/A, el campo no está y el ensamblador no llama a `convertToPDFA`.
3. **`savePdf`, en el ExportWorker**, sigue este orden:
   1. aplica los metadatos, como hoy;
   2. llama a `convertToPDFA({ conformance })`, sin ninguna otra opción;
   3. guarda con `save({ useObjectStreams: true })`.

   `convertToPDFA` va antes de `save` porque el fork regenera el XMP a partir del Info en cada guardado.
4. **Qué suma** (ADR-246 §4). Todo es de la app, y nada sale del original:
   - el XMP, copiado del Info: `dc:title` (si hay título), `xmp:CreatorTool`, `xmp:CreateDate`, `xmp:ModifyDate`, `xmp:MetadataDate` y `pdf:Producer`, más `dc:format`, `pdfaid:part`, `pdfaid:conformance` y `x:xmptk`;
   - un `/ID` de 16 bytes aleatorios, distinto en cada export;
   - el OutputIntent con el perfil sRGB que trae el fork.
5. **Lo que no cambia**: las páginas y sus imágenes, la capa de texto de §10.2 y el Info. La hoja de referencia y las páginas de `coveredPages` salen igual.
6. **Fallas**: si `convertToPDFA` o `save` lanzan, es una falla del ensamblado como cualquier otra (§11 y §12).
7. **Costo**: unos 4 KB más por archivo. `convertToPDFA` tarda menos de 1 ms.
8. **La parte 1 no se ofrece**: obligaría a guardar sin flujos de objetos, y el fork lanza un error si se guarda con ellos (ADR-246 §2).

---

## 11. Errores posibles

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `EXPORT_FAILED` | `ExportFailedError` | error fatal durante ensamblado o serialización | sí | reintentar 1 vez; si persiste, `EXPORT_FAILED` |
| `EXPORT_NO_ENABLED_GROUPS` | `ExportNoEnabledGroupsError` | ningún grupo `enabled`. `export()` **no la lanza**: loguea warn con el code en metadata y continúa (ADR-032 §3). La clase es el tipo de la validación **pre-export** del Orchestrator (Hito 9), donde el usuario confirma | no | warning al usuario en el flujo pre-export; si confirma, export = original reconstruido |
| `EXPORT_TIMEOUT` | `ExportTimeoutError` | timeout (default 30 s por página) | sí | reintentar 1 vez; en el camino del Word, sin reintento (§10.1) |
| `EXPORT_DOCX_UNLOCATED` | `ExportDocxUnlocatedError` | §10.1, paso 2. `details: { replacements: { pageIndex, bbox }[] }`, sin valores | no | la interfaz muestra los reemplazos y ofrece el PDF (ADR-243 §5) |
| `EXPORT_DOCX_VERIFY_FAILED` | `ExportDocxVerifyFailedError` | §10.1, paso 5. `details: { check: "value" \| "part" \| "structure" }`, sin el valor | no | la interfaz ofrece el PDF; no se escribe ningún archivo |
| `EXPORT_PDF_TEXT_VERIFY_FAILED` | `ExportPdfTextVerifyFailedError` | §10.2, pasos 2 y 6. `details: { check: "visibility" \| "covered" \| "text"; pageIndex }`, sin el texto ni el valor | no | la interfaz ofrece el PDF imagen; no se entrega ningún archivo (ADR-244 §7) |
| `ENGINE_NOT_INITIALIZED` | `EngineNotInitializedError` | `export` antes de `init` | no | bug del caller |
| `ENGINE_DISPOSED` | `EngineDisposedError` | `export` tras `dispose` | no | bug del caller |
| `INVALID_INPUT` | `InvalidInputError` | input null/undefined o `options` inválidas | no | bug del caller |

`retryable`: `EXPORT_FAILED = true`, `EXPORT_TIMEOUT = true`. Resto `false`.

---

## 12. Consideraciones de rendimiento

- El ensamblado corre en el **ExportWorker único** de este motor (jobs `export-page`; la redacción previa "corre en `RenderPool`" era errata, ADR-036 §1). `export()` sigue en host: dirige el loop, emite `EXPORT_*` (ADR-013 §6); solo la frontera pdf-lib cruza al worker. El render full por página sí corre en `RenderPool` (vía `RenderPageProvider`, prioridad 1000). Desde ADR-047 §2 el transporte es un `WorkerPool` de `size: 1` construido por el façade e inyectado al motor: un solo slot ⇒ el ensamblado sigue siendo estrictamente secuencial (pdf-lib no es thread-safe sobre el mismo `PDFDocument`) y dos exports concurrentes se serializan solos (§13 caso 14), sin cola prioritaria ni clave nueva en `WorkerPoolConfig`.
- Cada `ArrayBuffer` de página hace dos saltos zero-copy (RenderWorker → host → ExportWorker): el encode vive donde vive el canvas (ADR-034 §3) y el ensamblado donde vive pdf-lib.
- Costo: 200–800 ms por página (render full + ensamblado pdf-lib). Serialización final: 500–2000 ms.
- Memoria: 60–200 MB por worker (pdf-lib `PDFDocument` crece con cada página adjuntada).
- `ArrayBuffer` final se transfiere zero-copy al host.
- Streaming: las imágenes se ensamblan página por página; `EXPORT_PROGRESS` se emite por página.
- Cancelación: entre páginas. SLA < 200 ms. El `PDFDocument` parcial se descarta.
- Tamaño del PDF: escala con `dpi²` y `jpegQuality`. Para A4 150 DPI JPEG q 0.85: ~100–300 KB por página.
- Reintentos: si una página falla al renderizar, el `renderPageProvider` reintenta (es su contrato); Export reintenta el ensamblado solo si pdf-lib falla (raro).
- **`@cantoo/pdf-lib`** (ADR-246): el chunk del export pesa 736 KB minificado, 283 KB más que con `pdf-lib` (98 KB más con gzip), y se carga recién al exportar (ADR-099). Con PDF/A, cada archivo pesa unos 4 KB más.
- Paralelismo: el render full de las páginas se despacha en paralelo al `RenderPool`; el ensamblado en pdf-lib se hace en un solo worker (pdf-lib no es thread-safe para el mismo `PDFDocument`).

---

## 13. Casos límite

1. **Documento con 0 páginas**: lanza `InvalidInputError`.
2. **Todos los grupos `enabled = false`**: `export()` loguea warn (code `EXPORT_NO_ENABLED_GROUPS`) y continúa; el export es idéntico al original (reconstruido, sin reemplazos). La confirmación del usuario es pre-export, en el Orchestrator/UI (Hito 9/10; ADR-032 §3).
3. **Solo grupos Regex habilitados**: export normal, solo patrones determinísticos reemplazados.
4. **Solo grupos NER habilitados**: export normal, solo personas/organizaciones/direcciones reemplazadas.
5. **DPI 300 (alta calidad)**: páginas más grandes, archivo final ~4x más grande. Más lento.
6. **Formato PNG**: sin pérdida, archivo más grande. Útil para documentos con texto fino.
7. **Formato JPEG q 1.0**: máxima calidad JPEG, aún con pérdida sutil en bordes de texto.
8. **PDF original con bookmarks**: el export no los replica. Sin error.
9. **PDF original con JavaScript**: el export no lo replica. Sin error.
10. **PDF original con forms (AcroForm)**: el export no los replica. Sin error.
11. **PDF original con XMP sensible**: el export no lo replica. Test `metadata-strip` valida.
12. **PDF original con texto seleccionable**: el export no tiene texto seleccionable (es "scanned-like"). Trade-off aceptado por ADR-004. **Sin excepciones, tampoco la leyenda** (ADR-059 §4): se rasteriza como cualquier otra página, y hay un test de CI que lo verifica.
13. **Cancelación a mitad de ensamblado**: aborta en < 200 ms, `PDFDocument` parcial descartado, no se emite `EXPORT_FINISHED`.
14. **Doble export simultáneo**: el segundo `EXPORT_REQUESTED` se encola (no se superpone). El Orchestrator serializa.
15. **`export` tras `dispose`**: lanza `EngineDisposedError`.
16. **Título muy largo o caracteres especiales**: pdf-lib los maneja; se sanitiza para evitar PDF injection.
17. **1000 páginas**: memoria del `PDFDocument` puede llegar a 500 MB. Mitigado: ensamblar en chunks y usar `pdf-lib` con `save({ useObjectStreams: true })` para compresión.
18. **Reintento de una página que el worker sí adjuntó (ADR-047 §4)**: el host reintenta tras un timeout, pero el `append-page` original había terminado del otro lado. El worker ignora el `pageIndex` ya adjuntado y responde `COMPLETED`: el PDF final no tiene páginas duplicadas. Sin esta idempotencia el fallo sería silencioso (salida incorrecta, ningún error).
19. **`append-page` con un `documentId` distinto del retenido (ADR-047 §4)**: el worker descarta el `PDFDocument` parcial y arranca uno nuevo. Cubre un export abandonado por fallo o cancelación seguido de otro, sin mensaje de control nuevo.
20. **Fallback in-process (sin factory de worker, ADR-035)**: el ensamblado corre en el mismo módulo, en el host. Eventos, orden, bytes de salida y garantías de §10 idénticos; los tests del motor corren por este camino.
21. **Leyenda de marcadores activa (ADR-059 §5/§6)**: con `options.includeMarkerLegend === true`, el PDF final tiene `document.pageCount + N` páginas, con N ≥ 1 las páginas de leyenda que devuelve `renderLegend` (ADR-219 §6; hasta la v1.4.0, N era siempre 1). La imagen se pide por `RenderPageProvider.renderLegend` —el mismo puerto mediado por el Orchestrator que ya se usa para `renderFull`— y se embebe dentro del `save`, **antes** de aplicar la metadata y serializar, con las mismas cuatro llamadas de pdf-lib que usa `appendPage`. **No pasa por `appendPage`** aunque el dibujo sea idéntico: esa función es idempotente por `pageIndex` y la leyenda no tiene uno — no es una página del documento (caso 18). Con el flag apagado (default), `renderLegend` **no se invoca** y el export es bit a bit el mismo que antes de ADR-059.
22. **Qué puede y qué no puede contener la leyenda (ADR-059 §2/§3)**: una fila por tipo presente, base o propio. Las filas de los tipos base van primero, en el orden de siempre; las de los tipos propios van después, ordenadas por nombre, con el `name` de su definición en `ExportEngineInput.userTypes` como nombre del tipo (ADR-219 §6). El orden es `name` con `localeCompare(…, "es")`, el mismo del orden A–Z de la lista (`UX_Guidelines.md`), y a igual nombre decide el `id`. Un tipo propio sin definición en `userTypes` no tiene nombre que mostrar: lo rechaza la validación de §9. Cada fila va con los **prefijos efectivamente usados** —pueden ser varios, porque ADR-057 elige el nivel por grupo y dos grupos del mismo tipo pueden quedar en niveles distintos— y el conteo de marcadores. **Nunca un valor original.** La imposibilidad está garantizada **por tipo**: `MarkerLegendEntry` (`03_Data_Model.md` §18) no tiene ningún campo capaz de transportar contenido del documento, así que filtrar un dato no requiere disciplina del implementador sino cambiar el contrato. Mismo mecanismo que `includeOriginalMetadata: false` de ADR-009. Solo participan grupos `enabled` en modo `placeholder`: el `mask` de todos los DNI del documento es el mismo, listarlo no dice nada; `synthetic` produce valores que se leen como reales; `redact` no produce marcador. Los prefijos de género de ADR-060 (`MUJER`/`MUJ`/`HOMBRE`/`HOM`) caen bajo la fila `Person` sin cambio alguno en `buildMarkerLegend`.
23. **Flag activo sin ningún grupo `placeholder` (ADR-059 §2)**: **no se agrega página** y se loguea `warn`. Nunca una página en blanco.
24. **La leyenda puede ocupar varias páginas (ADR-219 §6, reemplaza la cota de ADR-059 §2)**: con tipos propios, el número de filas ya no está acotado por la cardinalidad de `EntityType`. `renderLegend` devuelve las páginas que hagan falta, y `savePdf` las agrega todas, en orden, al final. Con solo tipos base sigue siendo **una sola página**, idéntica a la de antes.
25. **Fallo al renderizar la leyenda (ADR-059 §8)**: se trata como un fallo de página —retry y, si persiste, `EXPORT_FAILED`—, nunca dejando el PDF a medio ensamblar ni emitiendo `EXPORT_FINISHED` con un documento incompleto. Una leyenda que no se pudo dibujar **no** degrada a "export sin leyenda" en silencio: el usuario la pidió explícitamente.

---
26. **Página tapada entera (ADR-190 §4-§5)**: con `pageIndex ∈ options.coveredPages`, esa página se exporta como un rectángulo **negro lleno** con las mismas dimensiones que la página del documento. **No se invoca `renderPageProvider.renderFull`** para esa página, así que ningún píxel original llega al archivo. El resto de las páginas se exporta igual que siempre, y la leyenda (caso 21) no cambia. Con `coveredPages` ausente o vacío, el export es bit a bit el mismo que antes.
27. **Un Word con páginas `unseen-text` exportado a PDF**: el PDF tiene solo las páginas del documento; ninguna página extra se rasteriza.
28. **Word limpio sin reemplazos sin ubicar**: §10.1 completo; la salida abre en LibreOffice y pasa su propia verificación.
29. **Un reemplazo sin ubicar** (una tapa sobre una vectorial, una imagen sin ubicar): `EXPORT_DOCX_UNLOCATED` con su página y su caja; ningún archivo, ninguna llamada a `coverImagePart`.
30. **La verificación falla**: `EXPORT_DOCX_VERIFY_FAILED` con su `check` y sin valor; ningún archivo ni blob URL.
31. **Una imagen tapada**: `coverImagePart` una vez por parte, y la parte nueva reemplaza a la vieja.
32. **`coveredPages` con `output: "docx"`**: todas las palabras de esa página se reemplazan por `█` del largo de cada una, y sus imágenes se tapan enteras; lo que no se ubique es un reemplazo sin ubicar (§10.1, paso 1).
33. **`output: "docx"` con `docxUnavailable`, o sin `input.docx`**: `InvalidInputError` antes de cualquier trabajo (§9).
34. **PDF con texto de una página nativa** (ADR-244): la imagen es la misma que en `pdf-image`, byte por byte, y la capa releída tiene las palabras visibles en su lugar.
35. **Las palabras que no pasan la prueba no llegan a la capa ni dejan marca**: ninguna de las escondidas, y ningún `[####]` en su lugar (§10.2, pasos 2 y 3).
36. **Una página escaneada o con una región de OCR** (ADR-065): sus palabras de OCR van a la capa sin la prueba. Una página sin palabras de `source: "pdf"` usa `renderFull`, no `renderFullWithText`.
37. **Tapas**: una palabra que toca un fragmento de un reemplazo, aunque sea un poco, no entra. El `replacementValue` va una sola vez, en el fragmento más ancho y con su giro, donde estaba la primera palabra tapada. `redact` no suma texto. Un reemplazo que no tapó ninguna palabra se intercala por posición.
38. **Una caja que se sale de la página** se recorta; una que queda sin área sale de la capa.
39. **Páginas sin capa con `pdf-text`**: las de `coveredPages`, las de `hiddenLayerInWords` y la hoja de referencia salen como en `pdf-image`, sin texto releído. Una página con `hiddenLayer` lleva el texto del OCR y nada de la capa vieja (ADR-245 §6).
40. **La prueba no se pudo correr**: `textVisibility.status: "unavailable"` → `EXPORT_PDF_TEXT_VERIFY_FAILED` con `check: "visibility"` y el `pageIndex`, sin reintento ni archivo.
41. **Una palabra del original queda bajo una tapa en la relectura** (un plan alterado en el test): `check: "covered"` con su `pageIndex`, sin el texto.
42. **El texto releído no es el planeado** (una palabra de más o de menos, alterada en el test): `check: "text"`. Las palabras pegadas o reordenadas por pdfjs, con los mismos caracteres, no disparan nada.
43. **Escrituras no latinas** (árabe, hebreo, chino, cirílico): se escriben con la fuente sin glifos y se releen. La Helvetica estándar no las codificaba (ADR-244 §6).
44. **La relectura falla** (el reader lanza): `EXPORT_FAILED`, sin reintento y sin archivo.
45. **`output: "pdf-text"` sin `exportedPdfReader`**: `InvalidInputError` antes de rasterizar ninguna página (§9).
46. **`pdf-image` con PDF/A** (ADR-246): el archivo declara `pdfaid:part` 2 y `pdfaid:conformance` B, y pasa veraPDF en 2B. Las páginas son las mismas que sin PDF/A.
47. **`pdf-text` con PDF/A**: declara 2U y pasa veraPDF en 2U. La capa releída es la misma que sin PDF/A.
48. **PDF/A con la hoja de referencia o con `coveredPages`**: también pasa su nivel.
49. **El XMP de PDF/A** tiene solo los campos de §10.3, punto 4. Ningún dato del `Document` de entrada (título, productor ni nombre) aparece en el archivo. Sin `options.title`, no hay `dc:title`.
50. **Dos exports del mismo documento con PDF/A** tienen `/ID` distintos.
51. **Sin PDF/A, el export no cambia** contra el de la 1.1: las mismas páginas y los mismos píxeles, sin texto, con las mismas claves de Info, y sin `/Metadata`, `/ID` ni OutputIntent. El tamaño puede variar unos bytes (ADR-246 §6).
52. **Hoja de referencia en el Word** (ADR-243 §10.1): con `output: "docx"` e `includeMarkerLegend: true`, `writeCleanDocx` recibe `legendRows` con las mismas filas que el caso 22; el progreso no cambia.
53. **Word sin hoja**: con `includeMarkerLegend: false`, `legendRows` no se pasa y el Word limpio es igual al de la v1.7.0.
54. **Hoja en el Word sin grupos en `placeholder`**: no se pasan filas y se avisa como el caso 23. Un tipo propio que falta en `userTypes` lanza `InvalidInputError` antes del plan, como en el PDF.


## 14. Casos de prueba

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `emits EXPORT_STARTED at beginning` | `contract.test.ts` | contract | invariante |
| `emits EXPORT_PROGRESS per page` | `contract.test.ts` | contract | invariante |
| `emits EXPORT_FINISHED with non-empty buffer` | `contract.test.ts` | contract | invariante |
| `output buffer is a valid PDF (%PDF- header)` | `contract.test.ts` | contract | invariante |
| `no original text recoverable in export` | `security.test.ts` (en `tests/security/`, donde corre `pnpm test:security`; ADR-032 §4) | security | no-recuperabilidad |
| `export metadata has producer = Anonly` | `contract.test.ts` | contract | invariante |
| `export metadata has no author/creator/title from original` | `security.test.ts` | security | metadata strip |
| `export has no bookmarks` | `unit.test.ts` | unit | caso 8 |
| `export has no JavaScript` | `unit.test.ts` | unit | caso 9 |
| `export has no AcroForm` | `unit.test.ts` | unit | caso 10 |
| `export has no XMP from original` | `security.test.ts` | security | caso 11, con `pdfA: false`: el catálogo no tiene `/Metadata` (ADR-246 §6) |
| `export has no text layer` | `security.test.ts` | security | caso 12 |
| `0 enabled groups logs EXPORT_NO_ENABLED_GROUPS warning and continues` | `edge.test.ts` | edge | caso 2 (ADR-032 §3) |
| `DPI 300 produces larger file than DPI 150` | `unit.test.ts` | unit | caso 5 |
| `PNG produces larger file than JPEG q 0.85` | `unit.test.ts` | unit | caso 6 |
| `cancel within 200ms` | `cancel.test.ts` | cancel | caso 13 |
| `throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 15 |
| `throws InvalidInputError on 0 pages` | `edge.test.ts` | edge | caso 1 |
| `1000 pages completes within memory budget` | `stress.test.ts` (en `src/__tests__/` hasta que exista `tests/stress/`; mismo criterio que ADR-031 §5) | stress | caso 17 |
| `filename sanitized for PDF injection` | `edge.test.ts` | edge | caso 16 |
| `re-appending the same pageIndex does not duplicate the page` | `worker/__tests__/entry.test.ts` | unit | caso 18 (ADR-047 §4) |
| `append-page with a new documentId discards the partial document` | `worker/__tests__/entry.test.ts` | unit | caso 19 |
| `entry-point discriminates append-page vs save by payload shape` | `worker/__tests__/entry.test.ts` | unit | ADR-047 §3 |
| `CANCEL discards the partial PDFDocument and answers CANCELLED` | `worker/__tests__/entry.test.ts` | unit | caso 13 |
| `every dispatch uses maxRetriesOverride: 0` | `contract.test.ts` | contract | ADR-047 §2 |
| `same events, order and output bytes with and without injected pool` | `contract.test.ts` | contract | caso 20 (fallback ADR-035) |
| `deserialized EXPORT_TIMEOUT is retried like the local one` | `unit.test.ts` | unit | ADR-047 §5 |
| `blob URL is created in host, never in the worker` | `contract.test.ts` | contract | ADR-047 §6 |
| `includeMarkerLegend: false yields exactly pageCount pages and never calls renderLegend` | `contract.test.ts` | contract | caso 21 (ADR-059) — **no-regresión de todos los exports existentes** |
| `includeMarkerLegend: true yields pageCount + 1 pages` | `contract.test.ts` | contract | caso 21: con solo tipos base, una página de leyenda |
| **`a legend that spans several pages adds all of them, in order`** | `contract.test.ts` | contract | caso 24 (ADR-219 §6) |
| `user types appear in the legend by their name, after the base types` | `unit.test.ts` | unit | caso 22 (ADR-219 §6) |
| `user type rows sort by name in Spanish order, then by id` | `unit.test.ts` | unit | caso 22 (ADR-219 §6) |
| `a legend user type missing from userTypes rejects the export before rendering any page` | `edge.test.ts` | edge | caso 22 y §9 |
| `legend groups by type and lists the distinct prefixes used, including mixed levels` | `unit.test.ts` | unit | caso 22 (ADR-059 §2) |
| `mask/synthetic/redact groups and disabled groups produce no legend rows` | `unit.test.ts` | unit | caso 22 |
| `rows reaching renderLegend are composed strings, never EntityType or EntityGroup` | `unit.test.ts` | unit | ADR-059 §5 |
| `legend active with no placeholder groups adds no page, does not call renderLegend, and warns` | `edge.test.ts` | edge | caso 23 |
| `all 13 entity types still fit in a single legend page` | `edge.test.ts` | edge | caso 24 |
| `renderLegend failure retries and then fails the export; never a half-assembled PDF` | `edge.test.ts` | edge | caso 25 (ADR-059 §8) |
| `gender prefixes fall under the Person row without touching buildMarkerLegend` | `unit.test.ts` | unit | caso 22 (ADR-060 §8) |
| **`export buffer with legend contains no canonicalValue nor originalValue`** | `tests/security/security.test.ts` | security | caso 22 — **el test que no puede faltar**; mismo criterio y dataset que el `no-recuperability` de ADR-009, corrido específicamente sobre el camino con leyenda |
| **`no page of the export contains text objects`** | `tests/security/security.test.ts` | security | ADR-059 §4 — convierte "el export es 100% imagen" en una aserción de CI en vez de una convención |
| `covered pages are exported fully black with the same size and no page render` | `contract.test.ts` | contract | ADR-190 §5 |
| `coveredPages with an out-of-range index throws InvalidInputError` | `edge.test.ts` | edge | ADR-190 §5 |
| `absent coveredPages leaves the export unchanged` | `contract.test.ts` | contract | ADR-190 §5: no-regresión |
| `duplicate coveredPages entries are ignored` | `contract.test.ts` | contract | ADR-190 §5 |
| `empty coveredPages leaves the export identical to an absent one` | `contract.test.ts` | contract | ADR-190 §5: no-regresión |
| `EXPORT_FINISHED carries the output and pdfA of the options` | `contract.test.ts` | contract | ADR-238 §5 |
| `an output not implemented yet throws InvalidInputError` | `edge.test.ts` | edge | regla de transición de ADR-238 §5 (§9): `pdf-text`, `docx` y `pdfA: true`, sin render de ninguna página; cada caso se borra cuando su frente implementa la salida |
| `an output the source format does not admit throws InvalidInputError` | `edge.test.ts` | edge | ADR-238 §5: `output: "docx"` con `sourceFormat: "pdf"`, sin render de ninguna página |
| `pdfA with a docx output throws InvalidInputError` | `edge.test.ts` | edge | ADR-238 §5 |
| `a filename without the output extension throws InvalidInputError` | `edge.test.ts` | edge | ADR-238 §5: `anonimizado.docx` con `pdf-image`; `ANONIMIZADO.PDF` sí pasa |
| `unseen-text pages are left out of every PDF output` | `contract.test.ts` | contract | caso 27 (ADR-243 §4): `renderFull` no se llama para esas páginas |
| `a docx export writes and verifies the clean Word` | `contract.test.ts` | contract | §10.1, caso 28, con `@anonly/ooxml` real y un paquete sintético |
| `a docx export with an unlocated replacement fails with its page and box` | `contract.test.ts` | contract | caso 29: `EXPORT_DOCX_UNLOCATED`, sin `coverImagePart` ni archivo |
| `a failed verification throws EXPORT_DOCX_VERIFY_FAILED without the value` | `edge.test.ts` | edge | caso 30: con un plan alterado en el test para dejar un valor |
| `image covers go through coverImagePart once per part` | `unit.test.ts` | unit | caso 31 |
| `covered pages in a docx export redact every word and image of the page` | `unit.test.ts` | unit | caso 32 (ADR-243 §9, punto 7) |
| `docx output is rejected with docxUnavailable or without the retained package` | `edge.test.ts` | edge | caso 33 |
| `the docx path does not retry and reports progress per step` | `unit.test.ts` | unit | §10.1: plazo, sin reintento, `EXPORT_PROGRESS` con `total` = imágenes + 2 |
| `cancel during a docx export discards the plan` | `edge.test.ts` | edge | §10.1: `CANCEL` en el ExportWorker |
| `un Word se exporta como Word limpio y se abre sin ningún dato` | `tests/security/docx-clean.test.ts` | security | ADR-243 §6: la misma verificación sobre los sintéticos, como ADR-148 con el PDF |
| `pdf-image without pdfA exports exactly as before` | `contract.test.ts` | contract | caso 51 (ADR-238 §5, ADR-246 §6): contra el export de la 1.1, las mismas páginas y píxeles, sin texto, las mismas claves de Info y sin `/Metadata`; ya no byte por byte |
| `a pdf-text export keeps the pdf-image page image and adds the visible words` | `contract.test.ts` | contract | caso 34 (ADR-244), `@cantoo/pdf-lib` y pdfjs reales |
| `words that fail the visibility test leave no mark in the layer` | `unit.test.ts` | unit | caso 35 |
| `ocr words skip the visibility test` | `unit.test.ts` | unit | caso 36: `renderFull` en una página sin palabras nativas |
| `a word touching a cover is left out and the replacement goes once in its widest fragment` | `unit.test.ts` | unit | caso 37, con `redact`, giro y reemplazo sin palabras |
| `layer boxes are clipped to the page` | `unit.test.ts` | unit | caso 38 |
| `covered pages, hidden-layer-in-words pages and the legend carry no text` | `contract.test.ts` | contract | caso 39 (ADR-244 §1, §4; ADR-245 §6) |
| `an unavailable visibility test fails the export without a file` | `edge.test.ts` | edge | caso 40: `EXPORT_PDF_TEXT_VERIFY_FAILED`, `check: "visibility"` |
| `an original word under a cover in the reread fails the export` | `edge.test.ts` | edge | caso 41: `check: "covered"`, sin el texto en `details` |
| `a reread text that is not the planned one fails the export` | `edge.test.ts` | edge | caso 42: `check: "text"`; pegadas y reordenadas no disparan |
| `non-latin scripts are written and reread` | `contract.test.ts` | contract | caso 43 |
| `a failed reread fails the export without retry` | `edge.test.ts` | edge | caso 44 |
| `pdf-text without an exported pdf reader is rejected` | `edge.test.ts` | edge | caso 45 |
| `el PDF con texto no deja copiar nada escondido ni tapado` | `tests/security/pdf-text.test.ts` | security | ADR-244 §8: las páginas trampa de las rondas 1 a 4 del spike, rearmadas como sintéticos, exportadas con `pdf-text`; ningún token escondido ni valor tapado en el texto que relee pdfjs |
| `pdfA declares 2B for pdf-image and 2U for pdf-text` | `unit.test.ts` | unit | casos 46 y 47: `ExportSavePayload.pdfA` según la salida, ausente sin PDF/A |
| `savePdf converts to PDF/A before saving` | `worker/__tests__/entry.test.ts` | unit | §10.3, punto 3: `convertToPDFA` antes de `save`, y no se llama sin `pdfA` |
| `a pdfA export adds the XMP, a random ID and the sRGB output intent` | `unit.test.ts` | unit | casos 49 y 50, con el fork real |
| `pdfA exports pass veraPDF` | `tests/pdfa/pdfa.test.ts` | pdfa | casos 46 a 48 con veraPDF, más un control: el mismo export sin PDF/A, validado como 2B, falla (ADR-246 §6) |
| `el XMP de PDF/A tiene solo campos de la app` | `tests/security/security.test.ts` | security | caso 49 (ADR-246 §6), con cadenas centinela en el `Document` de entrada |
| `a docx export with includeMarkerLegend passes the legend rows to writeCleanDocx` | `contract.test.ts` | contract | caso 52 (ADR-243 §10.1) |
| `a docx export without includeMarkerLegend passes no legend rows` | `contract.test.ts` | contract | caso 53 |
| `a docx legend with no placeholder groups adds nothing and warns` | `edge.test.ts` | edge | caso 54 |
| `a docx legend user type missing from userTypes rejects the export before planning` | `edge.test.ts` | edge | caso 54 |
| **`clean Word with legend contains no canonicalValue nor originalValue`** | `tests/security/security.test.ts` | security | caso 52, con el mismo dataset que el test de la hoja del PDF |

Fixtures: `tests/fixtures/text-10p.pdf`, `text-50p.pdf`, `huge-1000p.pdf`.

---

## 15. Checklist de implementación

- [ ] 1. Crear paquete `packages/anonymization-core/export-engine/`.
- [ ] 2. Definir `types.ts` con `ExportEngineInput`, `ExportEngineOutput`, `RenderPageProvider`, `EncodedPageImage` (ADR-032 §1; `ExportConfig` viene de `@anonly/shared`/Contracts.md §6; ADR-027).
- [ ] 3. Definir `errors.ts` con `ExportFailedError`, `ExportNoEnabledGroupsError`, `ExportTimeoutError`.
- [ ] 4. Implementar `export.engine.ts` respetando `IEngine` y la firma pública de §6.
- [ ] 5. Implementar `init` (sin suscripciones a eventos — ADR-032 §2; el worker de ensamblado es Hito 9/ADR-021).
- [ ] 6. Implementar `export` con `AbortSignal`, `EXPORT_STARTED`, render full por página vía `renderPageProvider` (`EncodedPageImage`; ADR-032 §1), `EXPORT_PROGRESS` por página, ensamblado pdf-lib (`embedJpg`/`embedPng` de `bytes`), `EXPORT_FINISHED` con `ArrayBuffer` transferido.
- [ ] 7. Implementar generación de metadata mínima (`ExportMetadata`).
- [ ] 8. Implementar sanitización de `title`/`filename` para PDF injection.
- [ ] 9. Implementar `dispose` (libera `PDFDocument` y worker de ensamblado).
- [ ] 10. Validar que ningún campo del original se copia al `PDFDocument` nuevo (sin `copyPages` de pdf-lib desde el original; solo `embedJpg`/`embedPng` de las imágenes renderizadas).
- [ ] 11. Escribir `contract.test.ts` con todos los tests contractuales.
- [ ] 12. Escribir `unit.test.ts` con cobertura ≥ 85%.
- [ ] 13. Escribir `edge.test.ts` con todos los casos límite.
- [ ] 14. Escribir `security.test.ts` con `no-recuperability` y `metadata-strip`.
- [ ] 15. Ejecutar `pnpm lint && pnpm typecheck && pnpm test` verde.
- [x] 16b. (Hito 10.9, PR 8 — ADR-074 §1) `buildPageReplacements` copia `fragments` del `OccurrenceRef` al `Replacement`; sin el campo en el member, sin el campo en el reemplazo. Dos tests unitarios (con y sin), que son la red contra el modo de falla de ADR-066 §6. El PR de `shared` que declara el campo (Hito 10.9 PR 4) es precondición. Nada más de este motor se toca.
- [ ] 16. Verificar `index.ts` exporta solo `ExportEngine`, tipos, errores — y, desde ADR-044 §4, la función pura `buildPageReplacements` (grupos → `Replacement[]` por página): la importa el façade para computar los reemplazos del preview mediado con la **misma** semántica que el export (única excepción sancionada; ningún otro helper interno se exporta).
- [ ] 17. Verificar imports sin dependencias prohibidas (`grep -r 'react\|pdfjs\|tesseract\|onnx\|transformers' src/`).
- [ ] 18. Verificar `no-network-from-core`.
- [ ] 19. Verificar test de cancelación < 200 ms.
- [ ] 20. Validar gate `no-recuperability` en CI.

### PR16 — ExportWorker (ADR-047)

- [ ] 21. Extraer a `src/worker/assembler.ts` la frontera pdf-lib: `appendPage(state, payload)` (embed + `addPage` + `drawImage`, idempotente por `pageIndex`) y `savePdf(state, metadata)` (setters + `save({ useObjectStreams: true })`), sobre un estado explícito `{ documentId, pdfDoc, appendedPages }`. Sin bus, sin logger, sin eventos.
- [ ] 22. Escribir `src/worker/entry.ts`: `INIT`/`READY`, `RUN(export-page)` discriminando por forma (`"pageImage" in payload` → append; si no → save), `COMPLETED` (el `save` devuelve el `ArrayBuffer` **transferido**), `CANCEL` (descarta el parcial), `DISPOSE`. `jobType ≠ "export-page"` → `FAILED`. Agregar el subpath `"./worker"` al `package.json` del paquete.
- [ ] 23. Adaptar `export.engine.ts`: puerto `ExportJobPool` + `IMMEDIATE_POOL` + `constructor(pool?)`; despacho `append-page` por página y `save` al final con `maxRetriesOverride: 0`; normalización por `code` de `EXPORT_TIMEOUT`/`EXPORT_FAILED`; retirar el guard `pageCountBeforeAttempt` (lo reemplaza la idempotencia por índice del worker); `dispose()` libera el ensamblador local.
- [ ] 24. Costuras ajenas sancionadas por ADR-047 §2/§7: `PoolKey` gana `"export"` en `worker-pool.ts` y `WorkerPoolManager` conserva su unión de cuatro vía `ManagedPoolKey = Exclude<PoolKey, "export">`; `create-core.ts` construye el `exportPool` (`size: 1`) e inyecta `new ExportEngine(exportPool)` y lo dispone; `orchestrator.ts` **retira** `exportWorkerFactory` (campo, log y comentario); wiring de la factory `export` en `apps/react-client`.
- [ ] 25. Tests nuevos de §14 + glob de cobertura de `worker/**` en `vitest.config.ts`; `pnpm test:security` verde por el camino nuevo (no-recuperabilidad y metadata-strip no dependen de dónde corre pdf-lib). Gates completos verdes.

### Hito 10.5, PR 8 — Leyenda de marcadores (ADR-059)

- [ ] 26. Proyección host-side `EntityGroup[] → MarkerLegendEntry[]`, en el mismo lugar donde ya se proyectan los grupos para el export: solo `enabled` en modo `placeholder`, agrupados por `type`, con los prefijos distintos usados y el conteo (§13 caso 22). **La proyección es el único punto donde se ve un `EntityGroup`**; de ahí en adelante solo viajan tipo/prefijos/conteo, y después solo strings.
- [ ] 27. `buildMarkerLegend(entries) → MarkerLegendRow[]` (strings ya compuestos) y `RenderPageProvider.renderLegend` en el puerto (§6), con su implementación en el Orchestrator delegando a `RenderEngine.renderLegendPage` (ADR-059 §5; desde la 1.1, `renderLegendPages`, ítem 28b). **Toca motor y façade en el mismo diff** — excepción acotada a R-1 justificada en ADR-059 §7: un método nuevo en un puerto no admite estado intermedio verde.
- [x] 28b. (1.1 — **ADR-219 §6**) `ExportEngineInput.userTypes`; filas de tipos propios con su nombre, después de las de base, ordenadas por nombre; la validación de §9 para un tipo propio sin definición; reemplazar la guarda provisional de F0 (`toBaseEntityType`); `renderLegend` devuelve varias imágenes y `savePdf` embebe todas en orden (`ExportSavePayload.legendImages`). Casos 21, 22 y 24, y sus filas de §14.
- [ ] 28. Embebido en `savePdf` con `embedPng`/`embedJpg` + `addPage` + `drawImage`, antes de aplicar la metadata y serializar. **No** por `appendPage` (§13 caso 21). Sin filas → no se invoca `renderLegend`, no se agrega página, `warn` (caso 23). Un fallo de `renderLegend` sigue el camino de fallo de página (caso 25).
- [ ] 29. La imagen de la leyenda en `ExportSavePayload`; `includeMarkerLegend` en la validación de `options` (§9).
- [ ] 30. Tests de §14, **incluidos los dos de `tests/security/`**. Verificación manual: abrir el PDF exportado e **intentar seleccionar texto en cualquier página, incluida la leyenda — no debe seleccionarse nada**. Es la verificación de un segundo que motivó rasterizarla (ADR-059 §4).

- [x] 31. (ADR-190 §5) `coveredPages`: validación en §9, página negra con las dimensiones del documento y sin `renderFull`, tests de §14.

- [ ] 32. (1.2, frente 6 — **ADR-244**) `output: "pdf-text"` (§10.2): validación de `exportedPdfReader` en §9; imagen y prueba con `renderFullWithText` o `renderFull`; tapas, orden y recorte; `ExportPagePayload.textLayer` (`@anonly/shared`); en el ExportWorker, la fuente sin glifos, la capa por página y el `ToUnicode` en `save`; la verificación con el reader; `ExportPdfTextVerifyFailedError` y el código en `@anonly/shared`. La regla de transición ya está vacía (ADR-246). Casos 34-45 de §13, las filas de §14 y el test de `tests/security/`. Precondición: el ítem 36 de `core/Render_Engine.md` y el de la relectura de `core/PDF_Engine.md`.

- [ ] 33. (1.2, frente 6 — **ADR-246**) Pasar a `@cantoo/pdf-lib` 2.11.1 exacta, con `html-entities` `^2.6.0` (§4), sin cambiar el export sin PDF/A (caso 51), en un commit propio. Después, PDF/A (§10.3): `ExportSavePayload.pdfA` desde el host, `convertToPDFA` en `savePdf`, los casos 46 a 51 y los tests de §14, incluidos el gate `pnpm test:pdfa` y el de `tests/security/`.
- [ ] 34. (1.2 — **ADR-243 §10.1**) `legendRows` en el camino del Word (§10.1), con la validación de §9; casos 52 a 54.
- [ ] 35. (1.2, frente 1 — **ADR-238 §5**) La validación de la salida en §9: `output` dentro de `exportOutputsFor(document.sourceFormat)`, `pdfA: true` con `docx` y la extensión de `filename`, todas con `InvalidInputError`; `ExportFinished.output` y `ExportFinished.pdfA`. Las filas de §14 de ADR-238.
- [ ] 36. (1.2, frente 4 — **ADR-243 §5 y §6**) El camino del Word limpio (§10.1): plan con `@anonly/ooxml`, `coverImagePart` por cada imagen tapada, `writeCleanDocx`, `verifyCleanDocx`, `EXPORT_DOCX_UNLOCATED` y `EXPORT_DOCX_VERIFY_FAILED`, el progreso y el rechazo con `docxUnavailable`. Casos 27 a 33 y sus filas de §14.

---

## Flujo de export (diagrama)

```text
EXPORT_REQUESTED (UI) → lo escucha el Orchestrator, que arma el input (ADR-032 §2)
        │
        ▼
ExportEngine.export(input)
        │
        ├─ validar input (pageCount > 0, options válidas)
        ├─ emit EXPORT_STARTED
        ├─ si no hay grupos enabled: logger.warn (EXPORT_NO_ENABLED_GROUPS), continuar (ADR-032 §3)
        │
        for each pageIndex:
        │   ├─ replacements = resolver replacements de grupos enabled para esta página
        │   ├─ pageImage = await renderPageProvider.renderFull(pageIndex, replacements, abortSignal)  // EncodedPageImage
        │   ├─ pdfPage = pdfDoc.addPage([width, height])  // puntos PDF, de document.pages[pageIndex]
        │   ├─ pdfPage.drawImage(embedJpg/embedPng(pageImage.bytes))
        │   ├─ emit EXPORT_PROGRESS(current, total)
        │   └─ si abortSignal.aborted: discard pdfDoc, return CANCELLED
        │
        ├─ pdfDoc.setProducer("Anonly")
        ├─ pdfDoc.setCreator("Anonly")
        ├─ pdfDoc.setCreationDate(now)
        ├─ si options.title: pdfDoc.setTitle(sanitized)
        │
        ├─ buffer = await pdfDoc.save({ useObjectStreams: true })
        ├─ emit EXPORT_FINISHED(documentId, buffer, sizeBytes, durationMs)
        └─ return { buffer (transferido), sizeBytes, durationMs }
```

---

## Sintetizadores (referencia)

Los sintetizadores para `mode = "synthetic"` viven en `shared/synthesizer.ts`. Ver `adr/ADR-012-Replacement-Modes.md` para la tabla de formatos por tipo, y `core/Contracts.md` §5-§6 para el tipo y la firma, que desde ADR-072 §2 están **declarados en el contrato**.

> **Corregido por ADR-072 §2 (2026-08-14), en tres puntos.** Esta sección decía que el sintetizador es "consumido por Grouping y por Export/Render (consistencia visual)"; **su único caller es Grouping** (`computeReplacementValue`), y este motor nunca lo llamó. Export recibe el `replacementValue` ya resuelto en `Replacement`, que es justamente lo que garantiza la consistencia visual — llamar al sintetizador desde acá sería una segunda fuente de verdad capaz de discrepar del preview. Además la firma cambió (objeto en vez de posicionales) y **la semilla dejó de ser `indexInType`**.

```ts
export function synthesize(req: SyntheticRequest): string;
```

Determinismo, con precisión: mismo `(type, groupId, seed)` → mismo valor, y **cambiar `indexInType` no cambia nada** en los tipos que sortean (ADR-072 §1). El seed es aleatorio por sesión y **no es configurable** — ADR-019 §5 lo decidió así para decorrelacionar sesiones, así que reproducir un export entre sesiones no es posible ni deseado (ADR-012 §SAN, `roadmap/Future_Ideas.md` §3.4).

---

## Referencias

- `architecture/06_Pipeline.md` §13 (etapa 11)
- `architecture/05_Worker_Architecture.md` §7.5 (ExportWorker)
- `architecture/08_Security_Model.md` §4, §5
- `adr/ADR-004-Rendering.md` (reconstrucción)
- `adr/ADR-009-Export-Strategy.md` (estrategia completa)
- `adr/ADR-012-Replacement-Modes.md` (modos y formatos)
- `adr/ADR-032-Export-EncodedPageImage-Requested-Warning.md` (provider codificado, invocación directa, warning)
- `core/Contracts.md` §6 (ExportConfig)
- `architecture/03_Data_Model.md` §19 (ExportOptions, ExportMetadata)
