<!-- CONTEXT: scope=contratos-base | dependencias=adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,03_Data_Model.md,04_Event_System.md,adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md,adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md,adr/ADR-049-Errores-Cruzando-Worker-Discriminacion-Por-Code.md,adr/ADR-056-RenderRequested-Kind-Por-Panel.md,adr/ADR-061-Agregado-Manual-De-Entidades.md,adr/ADR-065-OCR-Por-Region.md,adr/ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-062-Veredicto-De-Degradacion-Hasta-La-UI.md,adr/ADR-086-El-Detector-De-Degradacion-Mide-El-Ancho.md,adr/ADR-109-La-Caja-De-Una-Palabra-Es-Su-Caja-De-Tinta.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-167-El-Modelo-De-NER-Se-Libera-A-Los-15-s-De-Inactividad.md,adr/ADR-170-Las-Vistas-Previas-De-Edicion-Las-Calcula-El-Core.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-172-Deshacer-Y-Rehacer-Exactos.md,adr/ADR-173-El-Motor-Rechaza-Fusiones-Y-Divisiones-Invalidas.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-175-Un-Choque-Manual-No-Queda-Colgado.md,adr/ADR-176-Un-Choque-Pendiente-Bloquea-El-Export.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-221-Los-Formatos-Base-Salen-De-Un-Catalogo-Por-Pais.md,adr/ADR-222-Dos-Formatos-Que-Se-Pisan-Van-Al-Panel-De-Conflicto.md,adr/ADR-223-Los-Formatos-Se-Configuran-Desde-Inicio-Y-Viajan-En-Un-Archivo.md,adr/ADR-224-Lo-Que-La-1.1-Cambia-En-El-Panel-De-Entidades-Y-El-Visor.md,adr/ADR-225-Un-Tipo-Del-Documento-Se-Edita-Se-Borra-Y-Se-Guarda.md,adr/ADR-233-Una-Variante-Puede-Tener-Nombre.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md,adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-242-Un-Office-Con-Contrasena-Se-Descifra-Antes-De-Convertir.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,adr/ADR-251-Iniciales-Es-Un-Modo-De-Reemplazo-Solo-Para-Personas.md | audiencia=IA-implementador | fase=3 (fase 10.9: §5 nota de `fragments` junto a `BoundingBox` — el campo va en `Occurrence`/`OccurrenceRef`/`Replacement`, no adentro del rectángulo, ADR-074 §1; §3.5 actualizado en fase 10: CoreRuntimeOptions/WorkerLike/WorkerFactory para transporte de workers —ADR-036 §2—, IPipelineOrchestrator.reanalyze/ReanalyzeConfigPatch —ADR-038 §1—; §6 gana MAX_RENDER_SCALE/PREVIEW_CACHE_MAX_BYTES —ADR-037 §2-3—; §8 RenderRequested.scale —ADR-037 §1—; §4 precisa qué garantiza deserialize() al cruzar el boundary, sin cambio de shape —ADR-049 §2—; fase 11: §8 RenderRequested.kind requerido —ADR-056 §1—; fase 10.5/10.6: §5 AnnotationKind.Degraded —ADR-058 §7— y PersonGender —ADR-060 §2—, §6 REPLACEMENT_FONT_HEIGHT_RATIO/AVG_GLYPH_ADVANCE_RATIO/estimateTokenWidth —ADR-057 §5— y DEGRADED_FONT_RATIO —ADR-058 §7—; fase 10.8: §5 gana los primeros tipos públicos que §10 regla 1 obliga a declarar acá antes que en `shared/src/types.ts` — `BoundingBox.rotation` —ADR-066 §6— y `OcrRegion` —ADR-065 §4—; fase 10.6: §5 `PersonGenderChoice` y §8 `GroupUpdateRequested.patch.personGender` —ADR-069 §4—, §5 `SyntheticRequest` y §6 la declaración de `synthesize` —ADR-072 §2, que la trae al contrato: se exportaba desde `shared` sin estar acá, contra §10 regla 1—; fase 10.7: §6 gana `sharesVerticalBand` y `normalizeForComparison` —ADR-061 §2 errata: dos primitivas que ya estaban duplicadas dentro de motores y façade por no tener lugar donde vivir—, y §3.5 gana `ManualEntityResult` con `addManualEntity` devolviéndolo en vez de `void` —ADR-061 §6 errata: sin eso la UI no puede distinguir "no se encontró" de "agregado"—; post-Hito 10.10: §8 `PreviewUpdated.degraded` —ADR-062, el veredicto de legibilidad sale de Render por acá— y §6 `DEGRADED_FONT_RATIO` con **criterio y valor nuevos** —ADR-086: pasa a medir la razón de ANCHOS y baja a 0,5, porque el cociente de tamaños era estructuralmente inalcanzable en cuerpo de texto—; fase 11: §5 la caja de una palabra pasa a ser su caja de tinta —del descenso al ascenso de su fuente, no de la línea de base hacia arriba por un cuerpo— y §6 `REPLACEMENT_FONT_HEIGHT_RATIO` se recalibra de 0,7 a 0,64 para que el token siga dibujándose igual —ADR-109 §1/§4—; fase 11 (plan de campaña, H-01A): §4 gana `EngineErrorCode.PDF_PAGE_ROTATED` —ADR-140: página con `/Rotate` heredado y texto nativo, rechazo tipado en vez de una geometría equivocada con cara de éxito; retirado por ángulo cuando ADR-141 lo verifique de punta a punta—; fase 11 (plan de campaña, H-09D3-b): §7.1 declara por primera vez `OcrPagePayload` —que se exportaba desde `shared` sin estar acá, contra §10 regla 1— y lo cambia: la imagen del job `ocr-page` viaja **codificada** (PNG) en vez de `ImageData` crudo, ADR-158 §2; fase 12.5 (Hito 12.5): §3.5 gana `previewEdit` con `EditPreviewRequest`/`EditPreview`/`EditPreviewGroup` y §5 `ReplacementPreviews`, nuevo campo requerido de `EntityGroup` —ADR-170: la UI muestra valores exactos antes de aplicar sin reimplementar el motor—; fase 12.5: §2/§8 `GROUP_REMOVE_REQUESTED` + `GroupRemoveRequested`, y §3.5 `addManualEntity` levanta la supresión de un valor eliminado —ADR-171: el usuario elimina una entidad y no vuelve tras un re-análisis—; fase 12.5: §3.5 `createEditCheckpoint`/`restoreEditCheckpoint`/`discardEditCheckpoints` y §6 `MAX_EDIT_CHECKPOINTS` —ADR-172: deshacer exacto por puntos de restauración que guarda el Core—; fase 1.1: §3.1 `EngineConfig.detection` —ADR-223 §2—, §3.5 tipos del documento y funciones puras de formatos —ADR-219 §5, ADR-220 §3, ADR-223 §6—, §5.2 tipos propios, formatos y catálogos —ADR-219 a ADR-224—, §6 límites `FORMAT_*`/`USER_TYPE_*` —ADR-219 §2, ADR-220 §1— y §8 `RegexFinished.skippedFormats` —ADR-220 §6—) -->

# Anonly — Contratos Base (`@anonly/shared`)

> **1.3.2 / ADR-279, aceptado el 2026-12-25**: en §3.5, `PageOverview` gana `unread` y `namesNotSearched`, y `ReanalyzeConfigPatch` gana `retryIncomplete`. Sin eventos ni códigos nuevos.

> **1.3.2 / ADR-277, aceptado el 2026-12-25**: sin tipos, eventos ni códigos nuevos. En §3.5, `addManualEntity` pide `stage` en `{Ready, Done}`: gana `Done` y pierde `Failed`. `EXPORT_FAILED` puede venir del Orchestrator si falla la preparación, y ya no lleva a `PIPELINE_FAILED`.

> **T-5 / ADR-164, revisión 2026-09-15**: orientación separada en `ocr-orient` y factory `ocr-orientation`; ver §7.2. La evolución añade un consumidor de preparación con dos LSTM (§6), sin nuevos tipos ni campos públicos. **Aceptado, implementado y validado** (T-5 cerrada el 2026-09-15, ADR-164). ADR-190 (2026-09-27) agrega `OcrOrientationResult.inkRatio` y `OcrPagePayload.upscale` (§7.1/§7.2); su enmienda de 2026-09-28 agrega `OcrOrientationResult.osdHadVerdict` (implementada en la ronda B).

> **1.1 / ADR-219 a ADR-224, aceptados el 2026-10-19**: tipos propios, formatos del generador y catálogos por país. §3.1 gana `EngineConfig.detection`; §3.5 gana `defineDocumentEntityType`/`getDocumentEntityTypes`, las funciones puras de formatos y la declaración de `ManualEntityRequest`; §5.2 declara los tipos nuevos y los campos nuevos sobre tipos existentes; §6 gana los límites `FORMAT_*`/`USER_TYPE_*`; §8 gana `RegexFinished.skippedFormats` y pasa a `EntityTypeId` los payloads de conflicto. **Contrato escrito, implementación pendiente** (frente F0 de `roadmap/Plan_1.1.md`; la hoja paginada, frente F4b).

> **1.1 / ADR-225, aceptado el 2026-11-16**: un tipo del documento se edita y se borra, y entra a los puntos de restauración. §3.5 gana `updateDocumentEntityType` y `removeDocumentEntityType`, y la nota de `createEditCheckpoint` suma las definiciones de tipo. Sin tipos, eventos ni códigos de error nuevos. **Contrato escrito, implementación pendiente** (frentes F3 y F4 de `roadmap/Plan_1.1.md`).

> **1.1 / precisiones del mantenedor del 2026-11-20** (ADR-219 §2 y ADR-225 §4), sin tipos, eventos ni códigos nuevos: la etiqueta de un tipo propio tampoco puede repetir `MUJER` ni `HOMBRE` (§5.2, `validateUserEntityType`), y `removeDocumentEntityType` descarta también el agregado a mano de ese tipo retenido en un choque (§3.5).

> **1.1 / precisiones de la auditoría de F4, 2026-11-20**, sin tipos, eventos ni códigos nuevos, todas en §3.5: `addManualEntity` declara el `InvalidInputError` de un tipo propio desconocido (ADR-219 §1); `getDocumentEntityTypes` sin sesión devuelve `[]`, como el motor; `updateDocumentEntityType` nombra el `GROUP_REPLACEMENT_CHANGED` que Grouping emite junto con `ENTITY_GROUP_UPDATED`; y la precondición de `reanalyze` suma `Done`, como decidió ADR-040. Además, por decisión del mantenedor (ADR-223 §6), `validateFormatsFile` rechaza como `version_newer` una referencia a un país que esta versión no conoce.

> **1.1 / ADR-233, aceptado el 2026-11-21**: una variante puede tener nombre. §5.2 gana `FormatDefinition.variantNames` (opcional, en paralelo a `variants`) y dos códigos de `FormatIssueCode`, `variant_name_too_long` y `variant_names_mismatch`, que `testFormat` no cuenta como problema de forma. El nombre no cambia qué se reconoce ni lo que `compareFormat` considera idéntico. Sin eventos ni constantes nuevas.

> **1.2 / ADR-238, aceptado el 2026-11-23**: el formato de origen se reconoce por el contenido y la salida se elige al exportar. §3.5 cambia el comentario de `ImportDocumentInput.buffer`; §4 gana `FORMAT_UNSUPPORTED` y `UnsupportedFormatError`; §5.3 declara `SourceFormat`, `UnsupportedFormatReason`, `ExportOutput`, tres funciones puras y los campos nuevos sobre `Document`, `DocumentMetadata`, `ExportOptions` y `PdfEngineInput`; §8 suma `DocumentParsed.sourceFormat` y `ExportFinished.output`/`pdfA`. **Implementado** (frente 1 de `roadmap/Plan_1.2.md`).

> **1.2 / ADR-239, aceptado el 2026-11-23**: una imagen suelta entra como un PDF que arma un motor nuevo, el Convert Engine (`core/Convert_Engine.md`). §1 gana `EngineId.Convert`; §2, `EventChannel.Convert` y `CONVERSION_PAGE_FINISHED`; §3.1, `EngineConfig.convert`; §3.5, `engines.convert`; §4, `IMAGE_TOO_LARGE`, `IMAGE_DECODE_FAILED` y `CONVERT_TIMEOUT`; §5, `WorkerJobType` `"convert-image"`; §6, `ConvertConfig` con `IMAGE_MAX_PIXELS` e `IMAGE_MAX_SIDE`, y los defaults del job; §8, `ConversionPageFinished`. **Implementado** (frente 2).

> **1.2 / ADR-240, ADR-242 y ADR-243, aceptados el 2026-11-24**: Word, Excel y PowerPoint entran por un LibreOffice compilado por nosotros, un Office con contraseña se descifra antes de convertir, y el Word se limpia al entrar y el Word limpio sale de ese paquete. §2 gana `OFFICE_PASSWORD_REQUIRED`; §3.5 nombra el caso de Office en `retryWithPassword`; §4, `OFFICE_CONVERT_FAILED`, `OFFICE_PASSWORD_REQUIRED`, `EXPORT_DOCX_UNLOCATED` y `EXPORT_DOCX_VERIFY_FAILED`, y los `details` de `CONVERT_TIMEOUT` pasan a opcionales; §5, `WorkerJobType` `"convert-office"`, `"decrypt-office"` y `"align-docx"`, y `Page.origin`; §5.3, `UnsupportedFormatReason` `"office-encryption"`, `DocxUnavailableReason`, `DrawnImage`, `Document.docxUnavailable`, los campos nuevos de `PdfEngineInput` y `PdfEngineOutput`, y `RenderPageProvider.coverImagePart` con `CoverImagePartInput`, `CoveredImagePart` y `CoverImagePartPayload` (precisiones de ADR-243 §9); §6, `ConvertConfig.officeAssetsBase`, `docxCloseWorkerChars` y `docxMaxChars`, y los defaults de los tres jobs; §8, `OfficePasswordRequired`. El paquete puro `@anonly/ooxml` tiene su spec, `core/OOXML.md`. **Implementado** (frentes 3 a 5).

> **1.2 / ADR-244 y ADR-245, aceptados el 2026-12-03**: el PDF con texto lleva solo el texto que se ve, y un escaneo con capa invisible se lee con OCR al importar. §3.1 y §6, `OcrConfig.readHiddenLayer`, que venía en `true` (enmendado a `false` el 2026-12-11, ver la nota de ese día); §3.5, `ReanalyzeConfigPatch.ocr.readHiddenLayer`; §4, `EXPORT_PDF_TEXT_VERIFY_FAILED`; §5, `Page.hiddenLayer` y `Page.hiddenLayerInWords`; §5.4, los tipos de la prueba de visibilidad, de la capa de texto y de la relectura del PDF exportado, `Occurrence.fromHiddenLayer`, y los campos nuevos de `PdfEngineInput`, `RenderPageInput`, `RenderPageOutput`, `RenderPageProvider`, `ExportEngineInput` y `ExportPagePayload`; §6, las constantes de la prueba de visibilidad. Se retira `pdf-text` de la regla de transición de §5.3. **Implementado** en el PR 3 de la 1.2 (frente 6).

> **1.2 / ADR-246, aceptado el 2026-12-03**: PDF/A sale del fork `@cantoo/pdf-lib`, que reemplaza a `pdf-lib` en el Export Engine y el Convert Engine. `pdfA: true` está implementado desde el PR 3 de la 1.2. El nivel lo fija la salida: PDF/A-2B con `pdf-image` y PDF/A-2U con `pdf-text`. `ExportSavePayload` (`03_Data_Model.md` §18, protocolo del ExportWorker) gana `pdfA?: "2B" | "2U"`. Sin eventos, códigos de error ni tipos públicos nuevos.

> **1.2 / enmiendas del 2026-12-11 (ADR-243 §10, ADR-245 §1 y ADR-246 §2), al cerrar la interfaz (ADR-247)**: `Document.figureText?: true` (`03_Data_Model.md` §2): un Word con una marca de agua o un WordArt, para que la revisión lo avise. `includeMarkerLegend` deja de ignorarse con `output: "docx"`: la hoja va como una tabla al final del Word limpio. `OcrConfig.readHiddenLayer` pasa a tener default `false` (§6). `ExportOptions.pdfA` no cambia: el cliente manda siempre `true` con `pdf-image` y `pdf-text`. Sin eventos ni códigos de error nuevos.

> **1.2 / ADR-249, aceptado el 2026-12-17**: §3.5 gana `getDocumentOverview(documentId)`, con `DocumentOverview` y `PageOverview`: lo que la interfaz necesita del `Document` (páginas del texto que no se ve, `docxUnavailable`, `figureText`, tamaño de cada página y `hiddenLayerInWords`), sin las palabras. Sin eventos ni códigos de error nuevos. Se implementa en el PR 4 de la 1.2 (frente 7).

> **1.2 / ADR-251, aceptado el 2026-12-17**: «Iniciales» es un modo de reemplazo solo para personas. §5 gana `ReplacementMode.Initials = "initials"` y el campo requerido `ReplacementPreviews.initials`, que vale `""` si el grupo no es `Person`. Sin eventos ni códigos de error nuevos: sobre otro tipo, un patch o una regla de tipo se rechazan con `GROUPING_INVALID_PATCH`, y una regla global o un modo heredado se resuelven como `placeholder` (`Grouping_Engine.md`, «Resolución de modo»). Se implementa en el PR 4 de la 1.2 (frente 7b).

> Define **todos** los tipos, interfaces, enums, error codes y contratos compartidos entre motores. Es el único paquete del que un motor puede importar tipos. Un implementador debe leer este archivo **completo** antes de tocar cualquier motor.

**Paquete**: `@anonly/shared`
**Ubicación**: `packages/anonymization-core/shared/`
**Reglas**: inmutable, ESM, TS estricto, sin dependencias externas, sin React, sin network, sin DOM.

> **1.3 / ADR-257, aceptado el 2026-12-22**: la pantalla «Convertir archivos». §3.5 gana `files`; §3.6 declara `IFileTools` y sus tipos; §4, `PDF_TOOL_FAILED`; §5, `WorkerJobType` `"office-to-pdf"` y `"pdf-tool"`; §6, sus defaults. Sin eventos nuevos. **Paso 1 implementado.**

> **1.3 / ADR-258 §9, paso 2 (2026-12-22)**: un PDF pasa a Word, Excel, Markdown o texto. §3.6 gana cuatro variantes de `FileToolRequest`, `FileToolProgress.reading`, las extensiones de `FileToolOutput` y los tipos de la forma de una página (`PageLayout` y los suyos); §4, valores nuevos en los `details` de `PDF_TOOL_FAILED`; §5, `WorkerJobType` `"pdf-layout"` y `"layout-to-file"`; §6, sus defaults. Sin eventos nuevos.

> **1.3 / ADR-258 §9, pasos 3 (segunda parte) a 8 (2026-12-23)**: limpiar, extraer imágenes, hacer buscable, comprimir, PDF/A, reparar, formatos viejos, completar y firmar, comparar y PowerPoint. §3.6 gana once variantes de `FileToolRequest`, `IFileTools.formFields` y `compare`, `OpenFileInput.repair`, cuatro campos de `OpenedFile`, tres de `FileToolOutput` y `LegacyOfficeFormat`; `OfficePdfOptions.excelSheetPerPage` pasa a `excelFit`, y `to-pdf` y `merge-pdf` ganan `images`. §3.6.1 gana `LayoutPage.unread`. §4, valores nuevos en los `details` de `PDF_TOOL_FAILED`; §5, `WorkerJobType` `"compare-files"`. Una página que el OCR no pudo leer ya no hace fallar el archivo. Sin eventos ni códigos nuevos.

> **1.3.1 / ADR-273 (2026-12-24)**: revisar las palabras dudosas de un escaneo. §3.6 gana `IFileTools.scannedPages` y `correctScan`, y los tipos `ScannedPage` y `ScanCorrection`. Sin eventos ni códigos nuevos.

> **1.3 / ADR-272 (2026-12-24)**: editar un PDF y más opciones de página. En §3.6, `number-pages` lleva `PdfNumbering` y `watermark-pdf`, `PdfWatermark`; `PdfSplit` gana `"every"` y `"ranges"` y pierde `"page"`; `PdfStamp` gana color, letra y cuatro formas. §3.6.2 declara las funciones puras de `page-marks.ts`. Sin eventos ni códigos nuevos.

> **1.3 / ADR-258 §9, paso 3, primera parte (2026-12-22)**: las páginas de un PDF, la contraseña y pasar a imágenes. §3.6 gana ocho variantes de `FileToolRequest`, `IFileTools.cropBoxes` y `splitPoints`, `FileToolProgress.pages` y `FileToolOutput.part`; §4, valores nuevos en los `details` de `PDF_TOOL_FAILED`; §5, `WorkerJobType` `"recode-image"`; §6, su default. Un resultado conserva la contraseña de su PDF. Sin eventos nuevos.

---

## 1. Engine ID

```ts
export enum EngineId {
  Pdf = "pdf",
  Ocr = "ocr",
  Regex = "regex",
  Ner = "ner",
  Grouping = "grouping",
  Render = "render",
  Export = "export",
  Convert = "convert", // ADR-239 §1: todo formato de origen que no es PDF
}
```

---

## 2. Engine events (canales del bus)

```ts
export enum EventChannel {
  Pipeline = "pipeline",
  UI = "ui",
  Pdf = "pdf",
  Ocr = "ocr",
  Regex = "regex",
  Ner = "ner",
  Grouping = "grouping",
  Render = "render",
  Export = "export",
  Workers = "workers",
  Convert = "convert", // ADR-239 §2
}

export enum EngineEvents {
  // Pipeline
  DOCUMENT_IMPORTED = "DOCUMENT_IMPORTED",
  PIPELINE_STAGE_CHANGED = "PIPELINE_STAGE_CHANGED",
  PIPELINE_PROGRESS = "PIPELINE_PROGRESS",
  PIPELINE_READY = "PIPELINE_READY",
  PIPELINE_CANCELLED = "PIPELINE_CANCELLED",
  PIPELINE_FAILED = "PIPELINE_FAILED",
  CANCEL_REQUESTED = "CANCEL_REQUESTED",

  // PDF
  PAGE_PARSED = "PAGE_PARSED",
  DOCUMENT_PARSED = "DOCUMENT_PARSED",
  PDF_PASSWORD_REQUIRED = "PDF_PASSWORD_REQUIRED",
  PDF_INVALID = "PDF_INVALID",

  // Convert (ADR-239 §2): una página convertida; el Orchestrator lo traduce
  // a PIPELINE_PROGRESS en la etapa Importing.
  CONVERSION_PAGE_FINISHED = "CONVERSION_PAGE_FINISHED",
  // ADR-242 §3: un Office cifrado necesita contraseña, o la que llegó no es
  // la correcta. El Orchestrator espera retryWithPassword, como con el PDF.
  OFFICE_PASSWORD_REQUIRED = "OFFICE_PASSWORD_REQUIRED",

  // OCR
  OCR_STARTED = "OCR_STARTED",
  OCR_PAGE_FINISHED = "OCR_PAGE_FINISHED",
  OCR_FINISHED = "OCR_FINISHED",
  OCR_PAGE_FAILED = "OCR_PAGE_FAILED",

  // Detectores
  ENTITY_FOUND = "ENTITY_FOUND",
  REGEX_FINISHED = "REGEX_FINISHED",
  NER_STARTED = "NER_STARTED",
  NER_MODEL_LOADING = "NER_MODEL_LOADING",
  NER_MODEL_READY = "NER_MODEL_READY",
  NER_PAGE_FINISHED = "NER_PAGE_FINISHED",
  NER_FINISHED = "NER_FINISHED",

  // Grouping
  ENTITY_GROUP_CREATED = "ENTITY_GROUP_CREATED",
  ENTITY_GROUP_UPDATED = "ENTITY_GROUP_UPDATED",
  ENTITY_GROUP_REMOVED = "ENTITY_GROUP_REMOVED",
  GROUP_REPLACEMENT_CHANGED = "GROUP_REPLACEMENT_CHANGED",
  GROUP_TOGGLED = "GROUP_TOGGLED",
  CONFLICT_DETECTED = "CONFLICT_DETECTED",
  CONFLICT_RESOLVED = "CONFLICT_RESOLVED",
  GROUPING_FINISHED = "GROUPING_FINISHED",

  // Render
  PREVIEW_UPDATED = "PREVIEW_UPDATED",
  PREVIEW_PAGE_FAILED = "PREVIEW_PAGE_FAILED",
  RENDER_REQUESTED = "RENDER_REQUESTED",
  RENDER_FINISHED = "RENDER_FINISHED",
  RENDER_FAILED = "RENDER_FAILED",

  // Export
  EXPORT_REQUESTED = "EXPORT_REQUESTED",
  EXPORT_STARTED = "EXPORT_STARTED",
  EXPORT_PROGRESS = "EXPORT_PROGRESS",
  EXPORT_FINISHED = "EXPORT_FINISHED",
  EXPORT_FAILED = "EXPORT_FAILED",

  // Workers
  WORKER_JOB_DISPATCHED = "WORKER_JOB_DISPATCHED",
  WORKER_JOB_COMPLETED = "WORKER_JOB_COMPLETED",
  WORKER_JOB_FAILED = "WORKER_JOB_FAILED",
  WORKER_JOB_CANCELLED = "WORKER_JOB_CANCELLED",
  WORKER_JOB_TIMEOUT = "WORKER_JOB_TIMEOUT",
  WORKER_POOL_SATURATED = "WORKER_POOL_SATURATED",

  // UI inputs
  GROUP_UPDATE_REQUESTED = "GROUP_UPDATE_REQUESTED",
  GROUP_MERGE_REQUESTED = "GROUP_MERGE_REQUESTED",
  GROUP_SPLIT_REQUESTED = "GROUP_SPLIT_REQUESTED",
  GROUP_REMOVE_REQUESTED = "GROUP_REMOVE_REQUESTED",   // ADR-171 §1
  RULE_CREATED = "RULE_CREATED",
  RULE_UPDATED = "RULE_UPDATED",
  RULE_DELETED = "RULE_DELETED",
  CONFLICT_RESOLVE_REQUESTED = "CONFLICT_RESOLVE_REQUESTED",
  DOCUMENT_CLOSED = "DOCUMENT_CLOSED",
}
```

---

## 3. Interfaces base

### 3.1 `IEngine`

Todo motor implementa esta interfaz.

```ts
export interface IEngine {
  readonly id: EngineId;
  init(ctx: EngineContext): Promise<void>;
  dispose(): Promise<void>;
}

export interface EngineContext {
  /** ADR-255. Espera local opcional entre trabajos de análisis. */
  readonly waitForResume?: () => Promise<void> | undefined;
  readonly bus: IEventBus;
  readonly logger: ILogger;
  readonly cache: ICache;
  readonly abortSignal: AbortSignal;
  readonly config: EngineConfig;
}

export interface EngineConfig {
  readonly workerPool: WorkerPoolConfig;
  readonly pdf: PdfEngineConfig;
  readonly ner: NerConfig;
  readonly ocr: OcrConfig;
  readonly grouping: GroupingConfig;
  readonly render: RenderConfig;
  readonly export: ExportConfig;
  readonly detection: DetectionConfig;   // ADR-223 §2: país, formatos y tipos del usuario (§5.2)
  readonly convert: ConvertConfig;       // ADR-239 §3: el tope de una imagen (§6)
}
```

`EngineConfig` es fija para la vida de un `createCore`, con una única excepción: `IPipelineOrchestrator.reanalyze` (§3.5) puede actualizar `ner.enabled`/`ocr.languages`, y desde ADR-245 §5 `ocr.readHiddenLayer`, en runtime vía una config efectiva mantenida por el Orchestrator (ADR-038 §1). Ningún otro campo es mutable en runtime.

`detection` (ADR-223 §1-§2) **no** entra en `ReanalyzeConfigPatch`: se cambia solo sin documento abierto, y el cambio recrea el Core por el camino de ADR-125 §2. La leen `regex-engine` (catálogo, formatos y referencias) y `grouping-engine` (país y tipos propios), cada uno de su `ctx.config`.

### 3.2 `IEventBus`

```ts
export interface IEventBus {
  on<E extends EngineEvents>(
    channel: EventChannel,
    event: E,
    handler: EventHandler<E>
  ): Unsubscribe;
  once<E extends EngineEvents>(
    channel: EventChannel,
    event: E,
    handler: EventHandler<E>
  ): Unsubscribe;
  off<E extends EngineEvents>(
    channel: EventChannel,
    event: E,
    handler: EventHandler<E>
  ): void;
  emit<E extends EngineEvents>(
    channel: EventChannel,
    event: E,
    payload: EventPayloadMap[E]
  ): void;
  emitAsync<E extends EngineEvents>(
    channel: EventChannel,
    event: E,
    payload: EventPayloadMap[E]
  ): Promise<void>;
}

export type EventHandler<E extends EngineEvents> = (payload: EventPayloadMap[E]) => void;
export type Unsubscribe = () => void;
```

### 3.3 `ILogger`

```ts
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface ILogger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}
```

Reglas: nunca loguear contenido del documento ni passwords. Ver `08_Security_Model.md` §7.

### 3.4 `ICache`

LRU con límite por items y bytes.

```ts
export interface ICache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T, bytes?: number): void;
  delete(key: string): void;
  clear(): void;
  readonly size: number;
  readonly bytes: number;
}
```

### 3.5 Façade del Core (`createCore`)

Contrato público del paquete `@anonly/anonymization-core` (ADR-034 §7: se comparte con la UI, por eso se refleja acá; el spec normativo completo es `core/Orchestrator.md` §6).

```ts
export interface IAnonymizationCore {
  readonly bus: IEventBus;
  readonly engines: {
    readonly pdf: PdfEngine;
    readonly ocr: OcrEngine;
    readonly regex: RegexEngine;
    readonly ner: NerEngine;
    readonly grouping: GroupingEngine;
    readonly render: RenderEngine;
    readonly export: ExportEngine;
    readonly convert: ConvertEngine;   // ADR-239 §1; spec: core/Convert_Engine.md
  };
  readonly orchestrator: IPipelineOrchestrator;
  readonly files: IFileTools;          // ADR-257 §8; §3.6
  dispose(): Promise<void>;
}

/** ADR-260: un Word que espera su turno. `read` se llama recién cuando le toca convertirse. */
export interface WaitingWord {
  readonly documentId: string;
  readonly sizeBytes: number;
  readonly read: () => Promise<ArrayBuffer>;
}

export interface ImportDocumentInput {
  /** ADR-253. Difiere el visor hasta resumePreview. OCR sigue disponible. */
  readonly deferPreview?: boolean;
  /**
   * ADR-260. Los Word que esperan detrás, en orden. Si este documento es un Word
   * de poco peso, se convierten con la misma apertura de LibreOffice y quedan
   * listos para su `importDocument`. Solo si ya hay un documento para revisar.
   */
  readonly waitingWords?: ReadonlyArray<WaitingWord>;
  // ADR-252: un análisis inicial por vez. Cada id queda reservado hasta su cierre.
  readonly documentId: string;        // UUID v4 generado por el caller
  readonly name: string;
  readonly buffer: ArrayBuffer;       // los bytes del archivo; el Core reconoce el formato por el contenido (ADR-238 §2)
  readonly password?: string;
}

// ADR-061 §1. Se declara acá desde la 1.1: vivía solo en `03_Data_Model.md`
// y en `shared/src/types.ts`, contra §10 regla 1. ADR-219 §1 ensancha el tipo.
export interface ManualEntityRequest {
  readonly value: string;
  readonly entityType: EntityTypeId;
}

// ADR-061 §6 (errata): lo único que el caller no puede deducir por su cuenta.
// Objeto y no `number` pelado para poder crecer sin romper firmas.
export interface ManualEntityResult {
  readonly occurrenceCount: number;   // apariciones del valor en el documento; 0 = no está
  // ADR-174 §2: conflictos sin resolver con `heldManual` que dejó este agregado
  // (la ocurrencia manual perdió una superposición y quedó retenida). [] = ninguno.
  // occurrenceCount > 0 con heldConflictIds no vacío NO es un agregado exitoso.
  // ADR-176 §3 (reemplaza el criterio de ADR-175 §3 y su errata): los calcula
  // Grouping con manualOutcome(documentId, idsDeLasOcurrenciasManualEmitidas):
  // conflictos heldManual sin resolver donde quedaron retenidas.
  readonly heldConflictIds: ReadonlyArray<string>;
  // ADR-176 §3: grupos actuales de los registros que absorbieron las ocurrencias
  // de este agregado (agrupadas, deduplicadas o contenidas, ADR-117). [] = ninguno.
  // Invariante, por construcción: occurrenceCount > 0 => heldConflictIds o groupIds no vacío.
  readonly groupIds: ReadonlyArray<string>;
}

export interface IPipelineOrchestrator {
  setAnalysisPaused(documentId: string, paused: boolean): boolean; // ADR-255
  importDocument(input: ImportDocumentInput): Promise<void>;   // etapas 0..7 (hasta Ready)
  // Un PDF protegido (ADR-050) o un Office cifrado (ADR-242 §3), con la misma
  // firma. Con un Office, la contraseña no se retiene (ADR-242 §3, paso 6).
  retryWithPassword(documentId: string, password: string): Promise<void>;
  // Re-corre detección (Regex/NER) y/o re-OCR sobre un documento ya cargado sin
  // perder las ediciones manuales del usuario (grupos, reglas, conflictos
  // resueltos). Ver ADR-038 §1. Precondición: stage ∈ {Ready, Done, Failed} (ADR-040).
  reanalyze(documentId: string, patch: ReanalyzeConfigPatch): Promise<void>;
  /**
   * ADR-061 §6: agrega a mano una entidad que el detector no encontró.
   * Orquesta reopenSession -> regex.findLiteral -> ENTITY_FOUND (source: Manual)
   * -> finishSession. Idempotente por el dedup de identidad de ADR-038 §3.
   * Valor ausente del documento -> no crea grupo, sin error: devuelve
   * occurrenceCount 0. Es el único modo en que el caller lo distingue de un
   * agregado exitoso (ADR-061 §6 errata) -- 0 NO lanza.
   * Precondición: stage in {Ready, Done} (si no, InvalidInputError; ADR-277 §2).
   * Desde Done el documento vuelve a Ready.
   * ADR-171 §4: antes de reopenSession llama a grouping.liftRemoval(value): un
   * agregado manual NUEVO revierte la eliminación de ese valor. La re-aplicación
   * automática de literales tras un re-análisis (ADR-061 §5) NO la llama.
   * ADR-219 §1: request.entityType es un EntityType o un tipo propio guardado
   * (EngineConfig.detection.userTypes) o de este documento
   * (getDocumentEntityTypes). Si no -> InvalidInputError, sin tocar la sesión.
   */
  addManualEntity(documentId: string, request: ManualEntityRequest): Promise<ManualEntityResult>;
  /** ADR-061 §8: misma búsqueda literal, salida para el buscador del visor. */
  findText(documentId: string, query: string): ReadonlyArray<TextMatch>;
  /**
   * ADR-219 §5: tipo propio que vive solo en este documento ("Nuevo tipo" con el
   * documento abierto). Sincrónica. Valida con validateUserEntityType contra los
   * tipos base del país activo, los guardados (EngineConfig.detection.userTypes)
   * y los del documento; etiqueta repetida, id repetido o documento sin sesión
   * -> InvalidInputError. La definición vive en la sesión de Grouping, sobrevive
   * a reanalyze y se descarta con DOCUMENT_CLOSED. No emite eventos.
   */
  defineDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): void;
  /** ADR-219 §5: los tipos del documento definidos hasta ahora, en orden de creación; sin sesión, []. */
  getDocumentEntityTypes(documentId: string): ReadonlyArray<UserEntityTypeDefinition>;
  /**
   * ADR-225 §3: reemplaza la definición de un tipo DEL DOCUMENTO; el id no
   * cambia. Misma validación que defineDocumentEntityType, sin compararse
   * contra sí mismo. Recalcula el valor de reemplazo y las vistas previas de
   * los grupos del tipo y emite ENTITY_GROUP_UPDATED por cada uno que cambió,
   * con el GROUP_REPLACEMENT_CHANGED de siempre de Grouping.
   * No cambia id del grupo, indexInType ni modo, y no pisa un reemplazo
   * escrito por el usuario (replacementValueUserSet, ADR-076).
   * Definición inválida, etiqueta repetida, id que no es de un tipo del
   * documento (incluido el de un tipo guardado), documento sin sesión o stage
   * en {Importing, Extracting, OCRing, Detecting, Grouping} -> InvalidInputError.
   */
  updateDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): Promise<void>;
  /**
   * ADR-225 §4: borra un tipo DEL DOCUMENTO. Cada grupo del tipo se elimina
   * con las reglas de ADR-171 §2: ENTITY_GROUP_REMOVED, conflictos descartados
   * con CONFLICT_RESOLVED y valores a removedValues, así un re-análisis no los
   * trae de vuelta. Después se descartan la definición, las correcciones de
   * tipo recordadas hacia ese tipo (ADR-085), las reglas que lo tienen de
   * objetivo y los literales manuales retenidos con ese tipo (ADR-061 §5).
   * Un agregado a mano de ese tipo retenido en un choque sin resolver
   * (ADR-174) se descarta: el choque se resuelve con lo detectado y emite
   * CONFLICT_RESOLVED (ADR-225 §4, precisión del 2026-11-20).
   * Mismas condiciones de error que updateDocumentEntityType.
   */
  removeDocumentEntityType(documentId: string, typeId: UserEntityTypeId): Promise<void>;
  /** ADR-204: revisión de geometría de una página existente; null si no existe. */
  getPreviewInteractionRevision(documentId: string, pageIndex: number): number | null;
  /**
   * ADR-170 §2: cómo quedarían los grupos si se aplicara la operación. Simulacro
   * sobre una copia descartable de la sesión de Grouping, con el mismo código que
   * el pedido real: no muta, no emite, sincrónico. Pedido que el real rechazaría,
   * o documento sin sesión -> InvalidInputError.
   */
  previewEdit(documentId: string, request: EditPreviewRequest): EditPreview;
  /**
   * ADR-172 §1: puntos de restauración del ESTADO DE EDICIÓN del documento (sesión
   * de Grouping completa con sus campos internos + literales manuales retenidos).
   * ADR-225 §6: la sesión incluye las definiciones de los tipos del documento;
   * restore las deja como estaban y no emite nada por ellas: el caller vuelve a
   * leer getDocumentEntityTypes.
   * create: sincrónico, id opaco, hasta MAX_EDIT_CHECKPOINTS (se descarta el más
   * viejo). restore: reemplaza el estado y emite la diferencia con los eventos de
   * Grouping de siempre; id desconocido o descartado -> InvalidInputError.
   * reanalyze, closeDocument y dispose los descartan todos. Precondición de
   * create/restore: sesión existente y stage fuera de {Importing, Extracting,
   * OCRing, Detecting, Grouping}; si no, InvalidInputError.
   */
  createEditCheckpoint(documentId: string): string;
  restoreEditCheckpoint(documentId: string, checkpointId: string): Promise<void>;
  discardEditCheckpoints(documentId: string): void;
  /** ADR-061 §4: habilitan el hit-test de selección sobre el canvas del original. */
  getPageWords(documentId: string, pageIndex: number): ReadonlyArray<Word>;
  getPageSize(documentId: string, pageIndex: number): { readonly width: number; readonly height: number };
  /** ADR-249: lo que la interfaz necesita del Document, sin las palabras. Síncrono; documentId desconocido → InvalidInputError. */
  getDocumentOverview(documentId: string): DocumentOverview;
  cancel(documentId: string, jobId?: string): Promise<void>;
  /** ADR-253. Conservan el análisis y las exportaciones en RAM. */
  suspendPreview(documentId: string): Promise<void>;
  resumePreview(documentId: string): Promise<void>;
  closeDocument(documentId: string): Promise<void>;
  getState(documentId: string): PipelineState;
  dispose(): Promise<void>;
}

// ─── Resumen del documento para la interfaz (ADR-249) ───
// Copia del estado de ese momento. Los opcionales siguen la regla de sus
// pares en Document y Page: ausentes cuando no aplican. El cliente lo lee con
// cada PIPELINE_STAGE_CHANGED a Ready (ADR-249 §2).
export interface DocumentOverview {
  readonly pageCount: number;                       // Document.pageCount, con las páginas del texto que no se ve
  readonly docxUnavailable?: DocxUnavailableReason; // Document.docxUnavailable
  readonly figureText?: true;                       // Document.figureText
  readonly pages: ReadonlyArray<PageOverview>;      // una por página, en el orden de Document.pages
}

export interface PageOverview {
  readonly width: number;               // Page.width
  readonly height: number;              // Page.height
  readonly origin?: "unseen-text";      // Page.origin
  readonly hiddenLayerInWords?: true;   // Page.hiddenLayerInWords
  readonly unread?: true;               // ADR-279 §1: su lectura con OCR no terminó bien
  readonly namesNotSearched?: true;     // ADR-279 §1: la búsqueda de nombres no terminó en ella
}

// ─── Vistas previas de edición (ADR-170 §2) ───
// Operaciones hipotéticas que la UI muestra antes de confirmar (ADR-169 §10).
// Los valores salen del mismo código que el pedido real sobre una copia de la
// sesión; la UI no los reimplementa (U-3).
export type EditPreviewRequest =
  | { readonly kind: "type"; readonly groupId: string; readonly type: EntityTypeId }   // ADR-219 §1
  | { readonly kind: "merge"; readonly sourceGroupId: string; readonly targetGroupIds: ReadonlyArray<string> }
  | { readonly kind: "split"; readonly groupId: string; readonly occurrenceIds: ReadonlyArray<string> };

export interface EditPreviewGroup {
  readonly groupId: string | null;   // null = el grupo que la operación crearía (parte nueva de un split)
  readonly type: EntityTypeId;       // ADR-219 §1
  readonly indexInType: number;
  readonly canonicalValue: string;
  readonly memberCount: number;
  readonly replacementMode: ReplacementMode;
  readonly replacementValue: string;
}

export interface EditPreview {
  // type -> 1 grupo (el reclasificado); merge -> 1 (el sobreviviente);
  // split -> 2 (el original y el nuevo, en ese orden).
  readonly groups: ReadonlyArray<EditPreviewGroup>;
}

// ─── Re-análisis parcial preservando ediciones (Hito 10, ADR-038 §1) ───
// Cubre exactamente los settings de UI que afectan detección
// (React_Client.md §3.6/§3.7; ADR-245 §5 suma el tercero). Ampliar el patch (p. ej. otros campos de
// NerConfig) requiere ADR nuevo. La inmutabilidad de EngineConfig por sesión
// (§3.1) se relaja únicamente por esta vía: el Orchestrator mantiene una
// config efectiva que reanalyze actualiza mergeando el patch.
// ADR-245 §5: `readHiddenLayer` se suma a `ocr`. Es opcional para que un patch
// de solo idiomas siga valiendo; ausente ≡ el valor de la config efectiva.
// `languages` sigue obligatorio: el cliente manda los idiomas vigentes cuando
// solo cambia la opción.
export interface ReanalyzeConfigPatch {
  readonly ner?: { readonly enabled: boolean };
  readonly ocr?: {
    readonly languages: ReadonlyArray<string>;
    readonly readHiddenLayer?: boolean;
  };
  // ADR-279 §2: reintenta solo las páginas con `unread` o `namesNotSearched`.
  // Va solo: con `ner` u `ocr`, InvalidInputError. Con stage Failed, también.
  readonly retryIncomplete?: true;
}

// ─── Transporte de Web Workers reales (Hito 10, ADR-036 §2) ───
// Los Worker de SO los crea la app (única con bundler: Vite resuelve
// `import X from "@anonly/<engine>/worker?worker"`) y los inyecta acá como
// factories. Sin factory para un kind, ese despacho queda in-process
// (comportamiento del Hito 9, ADR-035 §1) — la migración es motor por motor y
// los tests del Core siguen corriendo en node sin `Worker`.
// Las factories van en un parámetro aparte y NO dentro de EngineConfig:
// EngineConfig viaja serializado al worker en INIT y las funciones no son
// structured-cloneables.

export interface WorkerLike {
  postMessage(message: unknown, transfer?: ReadonlyArray<globalThis.Transferable>): void;
  addEventListener(type: "message" | "error", listener: (ev: unknown) => void): void;
  terminate(): void;
}

export type WorkerFactory = () => WorkerLike;

// "export" refiere al ExportWorker único (sin pool propio, ADR-036 §1).
// "convert" es el ConvertWorker (ADR-239 §2, 05_Worker_Architecture.md §1.1),
// con el mismo transporte que el ExportWorker.
export type WorkerEntryKind = "pdf" | "ocr" | "ocr-orientation" | "ner" | "render" | "export" | "convert";

export interface CoreRuntimeOptions {
  readonly workers?: Partial<Readonly<Record<WorkerEntryKind, WorkerFactory>>>;
}

// Overrides parciales de dos niveles (ADR-039): cada sección de EngineConfig
// admite un subconjunto de campos; lo ausente cae a los defaults de §6. El
// merge por sub-objeto ya era la semántica de runtime; este tipo la expone
// (antes: Partial<EngineConfig>, shallow — exigía secciones completas).
export type EngineConfigOverrides = {
  readonly [K in keyof EngineConfig]?: Partial<EngineConfig[K]>;
};

export async function createCore(
  config?: EngineConfigOverrides,
  runtime?: CoreRuntimeOptions
): Promise<IAnonymizationCore>;

// ─── Funciones puras de formatos y tipos propios (1.1) ───
// Las usa la pantalla de inicio, sin documento y sin Core creado (ADR-223 §1).
// Ninguna emite, loguea ni guarda nada: el texto de muestra de testFormat es
// texto que escribió el usuario y no sale de la llamada (ADR-220 §3).
// Tipos de entrada y salida en §5.2.

// Reexportada desde @anonly/shared (ADR-219 §1):
export function isUserEntityType(type: EntityTypeId): type is UserEntityTypeId;

// Reexportadas desde grouping-engine, dueño de las etiquetas (ADR-219 §2, ADR-057):
export function userTypeLabel(name: string): string;
export function validateUserEntityType(
  definition: UserEntityTypeDefinition,
  context: UserEntityTypeValidationContext
): UserEntityTypeValidation;

// Reexportadas desde regex-engine (ADR-220 §3, ADR-221 §2):
export function getCatalog(country: CountryCode): ReadonlyArray<CatalogFormatInfo>;
export function validateFormat(definition: FormatDefinition, context: FormatValidationContext): FormatValidation;
export function testFormat(definition: FormatDefinition, sampleText: string): ReadonlyArray<FormatTestMatch>;
export function compareFormat(definition: FormatDefinition, others: FormatComparisonInput): FormatComparison;

// Del façade, porque combina las dos anteriores (ADR-223 §6):
export function validateFormatsFile(text: string, country: CountryCode): FormatsFileValidation;
```

---

### 3.6 Convertir archivos (`IFileTools`, ADR-257)

El puerto de la pantalla «Convertir archivos». No crea un `Document`, no tiene etapas de pipeline y no
emite eventos: cada llamada devuelve su resultado. Los tipos viven en `@anonly/shared`. Cubre los
ocho pasos de ADR-258 §9, salvo el 7, que es del shell (`architecture/08_Security_Model.md`).

```ts
export interface IFileTools {
  // Reconoce el formato por el contenido (ADR-238 §2), descifra un Office con
  // contraseña y lee los datos de un PDF. El buffer queda retenido hasta close.
  open(input: OpenFileInput): Promise<OpenedFile>;
  // PNG de una página, para la grilla. Solo con un PDF; si no, InvalidInputError.
  // El lado más largo mide maxSidePx píxeles.
  pageThumbnail(fileId: string, pageIndex: number, maxSidePx: number): Promise<EncodedPageImage>;
  // Lo que queda a la vista de cada página al recortar, para dibujarlo antes de
  // aplicarlo. run usa las mismas cajas. Solo con un PDF.
  cropBoxes(fileId: string, crop: PdfCrop): Promise<ReadonlyArray<PageCrop>>;
  // Dónde corta «Por peso», con la forma de PdfSplit.cuts. Solo con un PDF.
  splitPoints(fileId: string, maxBytes: number): Promise<ReadonlyArray<number>>;
  // Los casilleros de un PDF y el tamaño de sus páginas, para dibujarlos encima. Solo con un PDF.
  formFields(fileId: string): Promise<PdfForm>;
  // Lo que el OCR leyó de las hojas de un PDF desde que se abrió, sin las correcciones y en orden de
  // página. Vacío si todavía no se leyó ninguna: no lee por su cuenta. Solo con un PDF.
  scannedPages(fileId: string): Promise<ReadonlyArray<ScannedPage>>;
  // Reemplaza todas las correcciones del archivo; [] las quita. Valen para cada run y compare que
  // siga, hasta close. Con un índice que no existe, un texto vacío o una palabra repetida,
  // InvalidInputError, y quedan las anteriores. Solo con un PDF.
  correctScan(fileId: string, corrections: ReadonlyArray<ScanCorrection>): Promise<void>;
  // Las diferencias entre dos PDF abiertos. No genera un archivo. Cuenta como un
  // run: de a uno por vez, y se cancela igual.
  compare(input: CompareInput, options?: FileToolRunOptions): Promise<FileComparison>;
  // De a una por vez: con otra en curso, InvalidInputError. Cancelar rechaza
  // con CancelledError y deja los archivos abiertos.
  run(request: FileToolRequest, options?: FileToolRunOptions): Promise<FileToolResult>;
  // Suelta el buffer y las miniaturas. Idempotente.
  close(fileId: string): Promise<void>;
}

export interface OpenFileInput {
  readonly fileId: string;        // UUID v4 del caller, distinto de todo documentId
  readonly name: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  readonly repair?: true;         // rearma un PDF dañado al abrirlo (Convert_Engine.md §6.14)
}

// Los que solo entran a esta pantalla: el flujo de anonimizar los sigue rechazando.
export type LegacyOfficeFormat = "doc" | "xls" | "ppt" | "odt" | "ods" | "odp";

export interface OpenedFile {
  readonly fileId: string;
  readonly sourceFormat: SourceFormat | LegacyOfficeFormat;
  readonly pageCount?: number;    // solo con un PDF
  readonly signed?: true;         // solo con un PDF: tiene al menos una firma digital
  readonly encrypted?: true;      // se abrió con contraseña
  readonly textlessPages?: number; // solo con un PDF: páginas con una foto y sin ningún texto; con más de 0 se ofrece hacerlo buscable
  readonly hiddenTextPages?: number; // solo con un PDF: páginas cuyo único texto es invisible, como el de un escaneo buscable
  readonly repaired?: { readonly pages: number }; // se abrió con repair y hubo que rearmarlo: cuántas páginas se recuperaron
}

export type FileToolRequest =
  | { readonly kind: "to-pdf"; readonly fileIds: ReadonlyArray<string>; readonly office: OfficePdfOptions; readonly images: ImagePdfOptions }
  // El PDF sale en el orden de fileIds.
  | { readonly kind: "merge-pdf"; readonly fileIds: ReadonlyArray<string>; readonly office: OfficePdfOptions; readonly images: ImagePdfOptions }
  // ADR-257 §5 y §6, ADR-258 §1. Solo con PDF; si no, InvalidInputError.
  | { readonly kind: "pdf-to-word" | "pdf-to-powerpoint" | "pdf-to-markdown" | "pdf-to-text"; readonly fileIds: ReadonlyArray<string> }
  | { readonly kind: "pdf-to-excel"; readonly fileIds: ReadonlyArray<string>; readonly sheets: ExcelSheetsMode }
  // ADR-258 §9, paso 3. Solo con PDF. Con varios archivos, a cada uno lo mismo;
  // arrange-pages y split-pdf van con uno solo.
  // fileIds: el PDF que se ordena y, después, los que prestan páginas.
  | { readonly kind: "arrange-pages"; readonly fileIds: ReadonlyArray<string>; readonly pages: ReadonlyArray<ArrangedPage> }
  | { readonly kind: "split-pdf"; readonly fileIds: ReadonlyArray<string>; readonly split: PdfSplit }
  | { readonly kind: "crop-pages"; readonly fileIds: ReadonlyArray<string>; readonly crop: PdfCrop }
  | { readonly kind: "number-pages"; readonly fileIds: ReadonlyArray<string>; readonly numbering: PdfNumbering }
  | { readonly kind: "watermark-pdf"; readonly fileIds: ReadonlyArray<string>; readonly watermark: PdfWatermark }
  // restrict: se abre sin pedirla, pero no deja imprimir ni copiar.
  | { readonly kind: "protect-pdf"; readonly fileIds: ReadonlyArray<string>; readonly password: string; readonly restrict: boolean }
  | { readonly kind: "unprotect-pdf"; readonly fileIds: ReadonlyArray<string> }
  | { readonly kind: "pdf-to-images"; readonly fileIds: ReadonlyArray<string>; readonly format: "png" | "jpeg" }
  // ADR-258 §2. removeHiddenText saca también el texto invisible de un escaneo buscable.
  | { readonly kind: "clean-pdf"; readonly fileIds: ReadonlyArray<string>; readonly removeHiddenText: boolean }
  | { readonly kind: "extract-images"; readonly fileIds: ReadonlyArray<string> }
  | { readonly kind: "convert-images"; readonly fileIds: ReadonlyArray<string>; readonly format: "png" | "jpeg" | "webp" } // solo imágenes
  // ADR-258 §9, paso 4.
  | { readonly kind: "make-searchable"; readonly fileIds: ReadonlyArray<string> }
  | { readonly kind: "compress-pdf"; readonly fileIds: ReadonlyArray<string>; readonly level: PdfCompression }
  | { readonly kind: "pdf-to-pdfa"; readonly fileIds: ReadonlyArray<string> }
  | { readonly kind: "repair-pdf"; readonly fileIds: ReadonlyArray<string> } // entrega lo que open rearmó
  | { readonly kind: "update-office"; readonly fileIds: ReadonlyArray<string> } // de un LegacyOfficeFormat al actual
  // ADR-258 §8. Con un solo PDF. Lo agregado queda fijo en la página.
  | { readonly kind: "fill-pdf"; readonly fileIds: ReadonlyArray<string>; readonly fields: ReadonlyArray<PdfFieldValue>; readonly stamps: ReadonlyArray<PdfStamp> };

export type PdfCompression =
  | { readonly mode: "balanced" | "smallest" }
  | { readonly mode: "target"; readonly maxBytes: number };

// En puntos, como se ve la página.
export interface PdfPageSize {
  readonly width: number;
  readonly height: number;
}

export interface PdfForm {
  readonly pages: ReadonlyArray<PdfPageSize>;
  readonly fields: ReadonlyArray<PdfFormField>;
}

// Un casillero que el PDF ya trae. Las cajas, como se ve la página.
export interface PdfFormField {
  readonly name: string;                 // el nombre completo del campo, único en el PDF
  readonly kind: "text" | "checkbox" | "radio" | "dropdown" | "list";
  readonly widgets: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox; readonly option?: string }>; // option, solo en radio
  readonly values: ReadonlyArray<string>; // lo que tiene puesto; en checkbox, ["on"] o []
  readonly options?: ReadonlyArray<string>; // radio, dropdown y list
  readonly multiline?: true;
  readonly multiple?: true;              // list que admite varias
  readonly maxLength?: number;
  readonly readOnly?: true;
}

export interface PdfFieldValue {
  readonly name: string;
  readonly values: ReadonlyArray<string>; // [] lo vacía
}

// Lo que se pone encima de la página.
export type PdfStamp = { readonly pageIndex: number; readonly bbox: BoundingBox } & (
  | ({ readonly kind: "text"; readonly text: string; readonly bold: boolean } & PdfTextStyle)
  | { readonly kind: "check" | "cross" }
  // La firma o una imagen; con su transparencia si es PNG.
  | { readonly kind: "image"; readonly image: EncodedPageImage }
  | { readonly kind: "highlight"; readonly color: string } // deja leer lo de abajo
  | { readonly kind: "rect" | "ellipse"; readonly color: string; readonly lineWidth: number } // solo el borde
  // Lápiz, línea o flecha. Cada punto, de 0 a 1 en su caja; con arrow, la punta va en el último.
  | {
      readonly kind: "path";
      readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
      readonly color: string;
      readonly lineWidth: number;
      readonly arrow?: true;
    }
);

// Las letras que todo lector de PDF ya trae: no se incrusta ninguna.
export type PdfFontFamily = "helvetica" | "times" | "courier";

export interface PdfTextStyle {
  readonly font: PdfFontFamily;
  readonly fontSize: number; // puntos
  readonly color: string; // "#rrggbb"
}

// ADR-272 §2. Medidas en puntos, desde el borde que se ve.
export interface PdfNumbering {
  readonly vertical: "top" | "bottom";
  readonly horizontal: "left" | "center" | "right";
  readonly margin: number;
  readonly template: string; // 1 a 60 caracteres; {n} es el número y {total}, el último
  readonly first: number; // un entero: el número de la primera página numerada
  readonly facing: boolean; // doble faz: en las páginas pares, left y right se cambian
  readonly style: PdfTextStyle;
  // Desde 0. Ausente: todas. Las que el archivo no tiene se ignoran.
  readonly pages?: ReadonlyArray<number>;
}

// ADR-272 §3.
export interface PdfWatermark {
  readonly content:
    | { readonly kind: "text"; readonly text: string; readonly color: string } // 1 a 60 caracteres
    | { readonly kind: "image"; readonly image: EncodedPageImage };
  readonly direction: "diagonal" | "horizontal" | "vertical";
  readonly repeat: boolean;
  readonly size: number; // de 0,05 a 1: la parte de lo más grande que entra
  readonly opacity: number; // de 0,05 a 1
  readonly layer: "above" | "below";
  readonly pages?: ReadonlyArray<number>; // como en PdfNumbering
}

export interface CompareInput {
  readonly originalId: string;
  readonly modifiedId: string;           // puede ser el mismo archivo abierto dos veces, no el mismo id
}

export interface ComparisonSide {
  readonly text: string;                 // "" en una diferencia de imagen
  readonly boxes: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox }>; // una por renglón
}

export interface FileDifference {
  readonly kind: "added" | "removed" | "changed";
  readonly what: "text" | "image";
  readonly original?: ComparisonSide;    // ausente en added
  readonly modified?: ComparisonSide;    // ausente en removed
}

export interface FileComparison {
  readonly differences: ReadonlyArray<FileDifference>; // en orden de lectura
  readonly pages: { readonly original: ReadonlyArray<PdfPageSize>; readonly modified: ReadonlyArray<PdfPageSize> };
  readonly scanned: boolean;             // alguno pasó por el OCR: puede haber errores de lectura
  // Páginas que no se pudieron leer, en cada uno: ahí no se comparó el texto.
  readonly unreadPages: { readonly original: ReadonlyArray<number>; readonly modified: ReadonlyArray<number> };
}

// Una página del PDF nuevo. La que no está en la lista, se borró.
export interface ArrangedPage {
  readonly fileId: string;
  readonly pageIndex: number;
  readonly rotation: 0 | 90 | 180 | 270; // se suma al giro que ya tenía, en el sentido del reloj
}

export type PdfSplit =
  // La página que abre cada parte nueva, de 1 a pageCount - 1, en orden.
  | { readonly by: "cuts"; readonly cuts: ReadonlyArray<number> }
  | { readonly by: "every"; readonly count: number } // la última parte puede tener menos
  // Las páginas from a to, desde 0 y con las dos incluidas. En el orden de la lista; se pueden repetir.
  // Con join, un solo PDF.
  | {
      readonly by: "ranges";
      readonly ranges: ReadonlyArray<{ readonly from: number; readonly to: number }>;
      readonly join: boolean;
    }
  | { readonly by: "size"; readonly maxBytes: number };

export type PdfCrop = { readonly mode: "content" } | { readonly mode: "margin"; readonly points: number };

// Lo que queda a la vista de una página, y cuánto mide entera: en puntos, como se ve.
export interface PageCrop {
  readonly bbox: BoundingBox;
  readonly width: number;
  readonly height: number;
}

// Una hoja leída por OCR: su medida en puntos, como se ve, y las palabras tal como se leyeron.
export interface ScannedPage {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
  readonly words: ReadonlyArray<Word>;
}

// wordIndex es la posición en ScannedPage.words. La palabra conserva su lugar y su confianza.
export interface ScanCorrection {
  readonly pageIndex: number;
  readonly wordIndex: number;
  readonly text: string;
}

export type ExcelSheetsMode = "per-table" | "single"; // una hoja por tabla, o todas en una

// ADR-257 §2. Cada opción vale solo para su tipo de archivo.
export interface OfficePdfOptions {
  readonly wordComments: boolean;      // como notas del PDF
  readonly wordTrackedChanges: boolean; // false: el texto sale como si estuvieran aceptados
  readonly excelFit: "none" | "sheet" | "width"; // cada hoja en una página, o al ancho de la página
  readonly powerPointNotes: boolean;
}

// Solo para las imágenes de la lista (ADR-258 §5).
export interface ImagePdfOptions {
  readonly page: "image" | "a4";         // la hoja mide lo que la imagen, o A4
  readonly orientation: "auto" | "portrait" | "landscape"; // solo con a4; auto sigue a cada imagen
  readonly margin: 0 | 18 | 36;          // puntos, en los cuatro lados
}

export interface FileToolRunOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: FileToolProgress) => void;
}

export interface FileToolProgress {
  readonly fileId: string;             // el que terminó, bien o mal; con reading, el que se está leyendo
  readonly failed?: true;              // no se pudo; el motivo va en failures
  // Solo mientras el OCR lee un escaneo: cuántas páginas leyó de las que hacen
  // falta. El archivo no terminó, y done no cambia.
  readonly reading?: { readonly done: number; readonly total: number };
  // Solo al pasar a imágenes: cuántas páginas salieron. El archivo no terminó.
  readonly pages?: { readonly done: number; readonly total: number };
  readonly done: number;
  readonly total: number;
}

export interface FileToolOutput {
  readonly fileIds: ReadonlyArray<string>; // de qué archivos sale; el nombre lo arma la UI
  readonly extension: "pdf" | "docx" | "xlsx" | "pptx" | "md" | "txt" | "png" | "jpg" | "webp";
  // Al separar, pasar a imágenes o extraerlas: cuál es de las que salen de ese archivo, desde 1.
  readonly part?: { readonly number: number; readonly total: number };
  readonly overLimit?: true; // al separar por peso, una sola página ya pasa el máximo; al comprimir con target, no llegó
  readonly alreadySmall?: true; // al comprimir: no se pudo achicar, y bytes son los del original
  // Desde 0. Páginas que salieron como imagen porque no se pudo leer su texto (Word y PowerPoint)
  // o porque no se podían archivar como estaban (PDF/A).
  readonly imagePages?: ReadonlyArray<number>;
  // Desde 0. Páginas cuyo texto falta en el archivo: Excel, Markdown, texto y PDF buscable.
  readonly unreadPages?: ReadonlyArray<number>;
  readonly bytes: ArrayBuffer;
}

export interface FileToolFailure {
  readonly fileId: string;
  readonly error: EngineError;
}

export interface FileToolResult {
  readonly outputs: ReadonlyArray<FileToolOutput>;
  readonly failures: ReadonlyArray<FileToolFailure>;
}
```

- **`open` sin la contraseña, o con una equivocada**, rechaza con `PDF_PASSWORD_REQUIRED` u
  `OFFICE_PASSWORD_REQUIRED`, los dos con `details: { incorrect: boolean }`, y no retiene nada. El caller vuelve
  a llamar con la contraseña. Un formato que no entra rechaza con `FORMAT_UNSUPPORTED`.
- **`to-pdf`** da un PDF por archivo. Un PDF en la lista sale igual que entró.
- **`merge-pdf` no entrega un PDF incompleto**: si un archivo falla, `outputs` queda vacío y `failures` dice
  cuál. Los demás archivos se intentan igual, para informar todas las fallas juntas.
- **La contraseña** de un PDF queda en memoria mientras el archivo está abierto, porque hace falta para dibujarlo.
  La de un Office no se retiene (ADR-242 §3). Nunca va a un log, a un error ni a un evento.
- **Una página que el OCR no pudo leer no hace fallar el archivo.** En el Word y el PowerPoint sale como imagen y va en
  `imagePages`; en los demás su texto falta y va en `unreadPages`, y la pantalla lo dice con el número de página. Si no
  se pudo leer ninguna de las que hacían falta, el archivo falla con el error del OCR.
- **`make-searchable`** no cambia lo que se ve. Solo agrega texto a las páginas sin ninguno; con `textlessPages` en 0 es
  `InvalidInputError`.
- **`repair-pdf`** con un archivo sin `repaired` es `InvalidInputError`. Un PDF que no abre rechaza `open` con
  `PDF_TOOL_FAILED` y `reason: "open"`; con `repair` y sin recuperar ninguna página, también, y no se retiene nada.
- **`pdf-to-pdfa`** sale sin contraseña, porque el formato no la admite. **`fill-pdf`** no deja casilleros: quien recibe
  el archivo no los cambia con un clic.
- **De un PDF a otro formato** da un archivo por PDF, sin contraseña. Un PDF sin tablas no da un Excel vacío, ni uno
  sin texto un `.md` o un `.txt` vacíos: van a `failures` con `PDF_TOOL_FAILED` y `reason` `"no-tables"` o
  `"no-text"`. Un Word sin texto sale con sus imágenes.
- **Un PDF que sale de otro conserva su contraseña**, con el mismo alcance: pedirla para abrir, o solo limitar. Las
  excepciones son `merge-pdf`, `protect-pdf`, que pone la nueva, y `unprotect-pdf`. Si se insertan páginas, vale la
  del primero de `fileIds`.
- **Un PDF firmado** sale sin la firma digital en todas las variantes que devuelven un PDF distinto. Queda el sello
  que se ve.
- **Una página borrada no queda adentro** del archivo nuevo. Lo recortado sí: la pantalla lo avisa (ADR-257 §6).
- **`unprotect-pdf` con un PDF que no tiene contraseña** es `InvalidInputError`.

#### 3.6.1 La forma de una página

Lo que el PDF Engine lee de cada página (`PDF_Engine.md` §6) y `@anonly/ooxml` convierte (`OOXML.md` §6.9). Los
tipos van en `@anonly/shared` porque pasan por el façade y el Convert Engine. Medidas en puntos, en el marco de
`03_Data_Model.md` §6: la página como se ve, con su giro ya aplicado.

```ts
export interface PageLayout {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
  readonly runs: ReadonlyArray<LayoutRun>;      // en el orden en que se dibujan
  readonly rules: ReadonlyArray<LayoutRule>;    // trazos rectos: bordes de tabla, subrayados
  readonly fills: ReadonlyArray<LayoutFill>;    // rectángulos de color
  readonly images: ReadonlyArray<LayoutImage>;
  readonly drawings: ReadonlyArray<BoundingBox>; // zonas que se conservan como imagen
  readonly links: ReadonlyArray<LayoutLink>;
  readonly needsOcr: boolean;                   // su texto hay que leerlo con OCR
}

export interface LayoutRun {
  readonly text: string;            // solo lo que se ve en la página
  readonly bbox: BoundingBox;
  readonly baseline: number;        // y de la línea de base; con ángulo, la del centro de la caja
  readonly angle: number;           // grados, en el sentido del reloj; 0 es horizontal
  readonly fontSize: number;
  readonly fontName: string;        // sin el prefijo de subconjunto ("ABCDEF+") ni el estilo
  readonly fontFamily: "sans" | "serif" | "mono";
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color: string;           // "#rrggbb"
}

export interface LayoutRule {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;              // horizontal (y1 === y2) o vertical (x1 === x2)
  readonly width: number;
  readonly color: string;
}

export interface LayoutFill {
  readonly bbox: BoundingBox;
  readonly color: string;
}

export interface LayoutImage {
  readonly bbox: BoundingBox;       // lo que se ve, después del recorte
  readonly image: EncodedPageImage; // ya derecha, con el giro y el espejo aplicados
}

export interface LayoutLink {
  readonly bbox: BoundingBox;
  readonly url: string;             // solo http, https o mailto
}

// Una página lista para convertir. Lo que falta de layout lo completa el façade.
export interface LayoutPage {
  readonly layout: PageLayout;
  readonly ocrWords?: ReadonlyArray<Word>;                  // con needsOcr
  readonly unread?: true;                                   // con needsOcr y sin ocrWords: el OCR no la pudo leer
  readonly drawingImages: ReadonlyArray<EncodedPageImage>;  // una por layout.drawings, en orden
}
```

#### 3.6.2 Dónde cae un número o una marca (`page-marks.ts`, ADR-272 §6)

Funciones puras de `@anonly/shared`. Las usan el motor, para escribir, y la pantalla, para mostrar antes de aplicar. En puntos, como se ve la página.

```ts
export interface PageNumber {
  readonly pageIndex: number;
  readonly label: string;
  readonly horizontal: "left" | "center" | "right"; // ya espejado si facing
}
// Solo las páginas que llevan número, en orden.
export function pageNumbers(pageCount: number, numbering: PdfNumbering): ReadonlyArray<PageNumber>;

// Dónde empieza el texto (x) y su línea de base (y).
export function numberOrigin(page: PdfPageSize, textWidth: number, at: PageNumber["horizontal"], numbering: PdfNumbering): { readonly x: number; readonly y: number };

export interface MarkPlacement {
  readonly x: number;      // el centro
  readonly y: number;
  readonly width: number;  // sin girar
  readonly height: number;
  readonly angle: number;  // grados, en sentido contrario al reloj
}
// aspect: el ancho de la marca dividido por su alto, sin girar.
export function watermarkPlacements(page: PdfPageSize, aspect: number, mark: Pick<PdfWatermark, "direction" | "repeat" | "size">): ReadonlyArray<MarkPlacement>;
```

---

## 4. Error codes y clases

```ts
export enum EngineErrorCode {
  // PDF
  PDF_PASSWORD_REQUIRED = "PDF_PASSWORD_REQUIRED",
  PDF_INVALID = "PDF_INVALID",
  PDF_CORRUPTED = "PDF_CORRUPTED",
  // Ya no se emite (ADR-271): una página girada con texto se lee. Queda por compatibilidad.
  PDF_PAGE_ROTATED = "PDF_PAGE_ROTATED",
  PDF_TIMEOUT = "PDF_TIMEOUT",
  // Formato (ADR-238 §4): el archivo no se reconoce, o se reconoce como un
  // formato que no se admite. Lo lanza el Orchestrator, con engineId "core";
  // details.reason es un UnsupportedFormatReason (§5.3).
  FORMAT_UNSUPPORTED = "FORMAT_UNSUPPORTED",
  // Convert (ADR-239 §6), engineId "convert", retryable false
  IMAGE_TOO_LARGE = "IMAGE_TOO_LARGE",         // details: { reason: "pixels" | "side" | "pages", width?, height?, pageIndex?, pageCount? }
  IMAGE_DECODE_FAILED = "IMAGE_DECODE_FAILED", // details: { pageIndex }
  CONVERT_TIMEOUT = "CONVERT_TIMEOUT",         // details: { pageIndex? }; con pageIndex en una imagen (plazo por página), {} en un Office (plazo por documento, ADR-240 §8)
  // Convert, Office (ADR-240 §8, ADR-242 §4, ADR-243 §7), engineId "convert", retryable false
  OFFICE_CONVERT_FAILED = "OFFICE_CONVERT_FAILED",       // details: { phase: "decrypt" | "clean" | "load" | "preprocess" | "export" | "align" }
  OFFICE_PASSWORD_REQUIRED = "OFFICE_PASSWORD_REQUIRED", // details: { incorrect: boolean }; no lo reintenta el pool (ADR-049 §4)
  // Convert, herramientas de PDF (ADR-257), engineId "convert", retryable false
  PDF_TOOL_FAILED = "PDF_TOOL_FAILED", // details: { tool: "inspect" | "merge" | "word" | "excel" | "markdown" | "text" | "arrange" | "split" | "crop" | "number" | "watermark" | "protect" | "unprotect" | "images" | "powerpoint" | "clean" | "extract" | "searchable" | "compress" | "pdfa" | "repair" | "fields" | "fill" | "compare", reason: "open" | "pages" | "write" | "no-tables" | "no-text" | "no-images" | "font" }
  // OCR
  OCR_PAGE_FAILED = "OCR_PAGE_FAILED",
  OCR_TIMEOUT = "OCR_TIMEOUT",
  OCR_MODEL_MISSING = "OCR_MODEL_MISSING",
  // Regex
  REGEX_INVALID_PATTERN = "REGEX_INVALID_PATTERN",
  // NER
  NER_MODEL_MISSING = "NER_MODEL_MISSING",
  NER_MODEL_LOAD_FAILED = "NER_MODEL_LOAD_FAILED",
  NER_TIMEOUT = "NER_TIMEOUT",
  NER_PAGE_FAILED = "NER_PAGE_FAILED",
  // Grouping
  GROUPING_INVALID_PATCH = "GROUPING_INVALID_PATCH",
  GROUPING_GROUP_NOT_FOUND = "GROUPING_GROUP_NOT_FOUND",
  // Render
  RENDER_PAGE_FAILED = "RENDER_PAGE_FAILED",
  RENDER_TIMEOUT = "RENDER_TIMEOUT",
  RENDER_FAILED = "RENDER_FAILED", // fatal de batch (ADR-031)
  // Export
  EXPORT_FAILED = "EXPORT_FAILED",
  EXPORT_NO_ENABLED_GROUPS = "EXPORT_NO_ENABLED_GROUPS",
  EXPORT_TIMEOUT = "EXPORT_TIMEOUT",
  // ADR-176 §1: runExport con conflictos sin resolver. Solo viaja en la metadata
  // de un warn (patrón de EXPORT_NO_ENABLED_GROUPS): sin clase ni evento.
  EXPORT_UNRESOLVED_CONFLICTS = "EXPORT_UNRESOLVED_CONFLICTS",
  // ADR-243 §5 y §7, el Word limpio, retryable false. Ninguno de los dos
  // lleva un valor original en details.
  EXPORT_DOCX_UNLOCATED = "EXPORT_DOCX_UNLOCATED",         // details: { replacements: ReadonlyArray<{ pageIndex: number; bbox: BoundingBox }> }
  EXPORT_DOCX_VERIFY_FAILED = "EXPORT_DOCX_VERIFY_FAILED", // details: { check: "value" | "part" | "structure" }
  // ADR-244 §3 y §7, el PDF con texto, retryable false. La prueba de
  // visibilidad no se pudo correr ("visibility"), una palabra del original
  // quedó bajo una tapa ("covered") o el texto releído no es el planeado
  // ("text"). Sin el valor ni el texto en details.
  EXPORT_PDF_TEXT_VERIFY_FAILED = "EXPORT_PDF_TEXT_VERIFY_FAILED", // details: { check: "visibility" | "covered" | "text"; pageIndex: number }
  // Generic
  ENGINE_NOT_INITIALIZED = "ENGINE_NOT_INITIALIZED",
  ENGINE_DISPOSED = "ENGINE_DISPOSED",
  INVALID_INPUT = "INVALID_INPUT",
  CANCELLED = "CANCELLED",
  // ADR-077: crash de transporte de un Worker. `engineId: "core"` (es del
  // transporte, no del dominio) y `retryable: true` (el worker de reemplazo
  // arranca limpio, y el `RenderPool` además lo re-primea antes del primer job).
  WORKER_CRASHED = "WORKER_CRASHED",
}

export abstract class EngineError extends Error {
  abstract readonly code: EngineErrorCode;
  abstract readonly engineId: EngineId | "core";
  readonly retryable: boolean;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(message: string, retryable: boolean, details?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.retryable = retryable;
    this.details = Object.freeze({ ...(details ?? {}) });
  }

  serialize(): SerializedEngineError {
    return {
      code: this.code,
      engineId: this.engineId,
      message: this.message,
      retryable: this.retryable,
      details: this.details,
    };
  }

  // Reconstruye un EngineError genérico a partir de su forma serializada (cruza
  // el boundary de un Worker vía postMessage). Devuelve SIEMPRE un
  // DeserializedEngineError: la subclase concreta no sobrevive al structured
  // clone y no se reconstruye (ADR-049 §2). Discriminar por `code`, nunca por
  // `instanceof <SubclaseConcreta>`.
  static deserialize(serialized: SerializedEngineError): EngineError {
    return new DeserializedEngineError(serialized);
  }
}

// La implementación canónica de esa discriminación, para no reescribirla en
// cada consumidor (ADR-049 §3; vive en `@anonly/shared` desde que apareció el
// segundo consumidor fuera del façade). No publica ningún tipo nuevo: rangea
// sobre `EngineError` y `EngineErrorCode`, los dos de esta misma sección.
export function isEngineErrorCode<C extends EngineErrorCode>(
  err: unknown,
  code: C,
): err is EngineError & { readonly code: C };

export interface SerializedEngineError {
  readonly code: EngineErrorCode;
  // "core": error de infraestructura compartida no atribuible a un motor
  // concreto (p. ej. ENGINE_NOT_INITIALIZED, INVALID_INPUT). Ver ADR-019.
  readonly engineId: EngineId | "core";
  readonly message: string;
  readonly retryable: boolean;
  readonly details: Readonly<Record<string, unknown>>;
}
```

Cada motor define sus subclases concretas en su `<engine>.errors.ts`. Toda subclase setea `code`, `engineId`, `retryable` y `details`. Los errores genéricos compartidos (`EngineNotInitializedError`, `EngineDisposedError`, `InvalidInputError`, `CancelledError`, definidos en `shared/src/errors.ts`) usan `engineId: "core"` porque no pertenecen a ningún motor. `UnsupportedFormatError` (ADR-238 §4) también vive ahí, con `engineId: "core"`, `retryable: false` y `details: { reason: UnsupportedFormatReason }`. Quien lee `details.reason` lo valida con un guard propio, porque `details` cruza el worker sin tipo.

**Qué se garantiza al cruzar el boundary de un Worker** (ADR-049): un error lanzado dentro de un worker viaja como `SerializedEngineError` (`postMessage` no transporta prototipos) y el host lo reconstruye con `EngineError.deserialize()` como `DeserializedEngineError`. Sobreviven `code`, `engineId`, `message`, `retryable` y `details`; **no sobrevive la clase concreta**. Por lo tanto todo consumidor discrimina por `err.code` — `instanceof EngineError` sigue siendo válido (la jerarquía base sí se conserva), `instanceof <SubclaseConcreta>` no (`ai/Code_Standards.md` §7). Si un motor necesita su subclase concreta río abajo, la reinstancia por `code` en su propio host-bridge (`normalizeNerError`/`normalizeExportError`, ADR-045/ADR-046/ADR-047). `CancelledError` es el único caso exento y por construcción: el transporte tiene un frame `CANCELLED` propio y el host instancia el error localmente, sin pasar por `serialize()`.

---

## 5. Modelos de datos (replica de `03_Data_Model.md`)

Los tipos completos están en `03_Data_Model.md`. Aquí solo los enums referenciados en contratos, más los tipos públicos que §10 regla 1 obliga a declarar acá primero.

```ts
/**
 * ADR-170 §1: lo que valdría `EntityGroup.replacementValue` si el grupo pasara a
 * cada modo, calculado por Grouping con la misma función (`computeReplacementValue`)
 * e ignorando `replacementValueUserSet` (cambiar el modo recalcula, ADR-076 §3).
 * `redact` no tiene entrada: su valor es siempre "". Campo requerido de
 * `EntityGroup` (`03_Data_Model.md` §9).
 */
export interface ReplacementPreviews {
  readonly placeholder: string;
  readonly mask: string;
  readonly synthetic: string;
  /** ADR-251: las iniciales del grupo; `""` si el grupo no es `Person`. */
  readonly initials: string;
  /** Niveles distintos de la escalera de ADR-057, del más largo al más corto; incluye `placeholder`. */
  readonly placeholderLadder: ReadonlyArray<string>;
}

/**
 * ADR-163: límite opcional y conservador para rasterizar OCR. Solo existe
 * cuando pdf-engine demostró que la página sin texto es un único ráster con
 * dimensiones nativas válidas y sin otro contenido pintado. Ausente obliga a
 * usar OcrConfig.dpi. No reemplaza `dpi`, que describe una página ya OCR-eada.
 */
export interface Page {
  readonly index: number;
  readonly width: number;
  readonly height: number;
  readonly words: ReadonlyArray<Word>;
  readonly text: string;
  readonly requiresOCR: boolean;
  readonly ocrCompleted: boolean;
  readonly dpi?: number;
  readonly ocrDpiCap?: number;
  // ADR-243 §4: una página que la app suma al final de un Word con el texto
  // que LibreOffice no dibuja. Ausente ≡ una página del documento, así que
  // todo Page previo sigue valiendo. Los detectores la leen como a las demás;
  // ninguna salida PDF la lleva.
  readonly origin?: "unseen-text";
  // ADR-245 §3: un escaneo con capa invisible (la regla de §2 del ADR), con
  // OcrConfig.readHiddenLayer prendida. La capa sale de `words`, que pasan a
  // ser las del OCR, y queda acá. La leen solo Regex y NER. Ausente en
  // cualquier otra página.
  readonly hiddenLayer?: HiddenLayer;
  // ADR-245 §3: la misma página con la opción apagada. La capa sigue en
  // `words`, como hasta la 1.1, y la página sale sin texto en el PDF con
  // texto (ADR-244 §4). Nunca junto con `hiddenLayer`.
  readonly hiddenLayerInWords?: true;
}

// ADR-245 §3. `words` tienen source "pdf" y el mismo pageIndex que la
// página; `text` se arma con ellas como Page.text con las suyas. El wordSpan
// de una ocurrencia con fromHiddenLayer apunta a estas palabras.
export interface HiddenLayer {
  readonly words: ReadonlyArray<Word>;
  readonly text: string;
  // ADR-270 §3: escaneo con poco texto (un sello, una marca). Va al OCR con
  // cualquier valor de OcrConfig.readHiddenLayer.
  readonly sparse?: true;
}

/**
 * ADR-066 §6 (supersede ADR-063 §5): orientación del texto que ocupa la caja.
 * Ausente ≡ 0, así que todo `BoundingBox` previo sigue siendo válido y se
 * pinta igual. NO cambia la geometría — el rectángulo sigue siendo
 * axis-aligned y exacto para los cuatro ángulos rectos (ADR-063 §2); le dice
 * a quien dibuja adentro en qué dirección corre el texto. Va acá y no en
 * `Word` porque es lo que viaja por la cadena `Word → Occurrence →
 * Replacement` sin tocar tres tipos. Semántica completa en
 * `03_Data_Model.md` §5.
 *
 * ADR-109: la caja de una palabra es su **caja de tinta** — va del descenso
 * al ascenso de su fuente (`base − |descent|·cuerpo` … `base + ascent·cuerpo`),
 * no de la línea de base hacia arriba por un cuerpo entero. El tipo NO cambia
 * de forma; lo que cambia es qué significan `y` y `height` para una palabra
 * de `source: "pdf"`, y el cambio los pone de acuerdo con lo que
 * `source: "ocr"` ya significaba (ADR-064). Consecuencia para quien pinta:
 * tapar `bbox` tapa las descendentes, que antes quedaban afuera en una de
 * cada tres palabras.
 */
export interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: 0 | 90 | 180 | 270;
}

/*
 * ADR-074 §1 — una entidad puede cruzar un salto de línea, y entonces UN
 * rectángulo no alcanza: la unión de sus palabras es la envolvente, que
 * abarca las dos líneas enteras (medido: 557,2 × 18,2 pt sobre una pericia
 * real). La descomposición por línea viaja en un campo aparte,
 *
 *   readonly fragments?: ReadonlyArray<BoundingBox>;   // ausente ≡ [bbox]
 *
 * que llevan `Occurrence`, `OccurrenceRef` y `Replacement`
 * (`03_Data_Model.md` §7, §8, §12) — NO va adentro de `BoundingBox`: un
 * rectángulo no contiene rectángulos, y `bbox` sigue siendo la envolvente
 * para orden documental (ADR-028), solapamiento, hit-test y miniatura.
 * Quien PINTA usa `fragments ?? [bbox]`, nunca la envolvente sola.
 * No hay tipo nuevo que declarar acá (§10 regla 1): es un campo opcional
 * sobre tipos que ya existen, con el mismo patrón que `rotation` arriba.
 */

/**
 * Región de una página que `pdf-engine` marca para OCR **aunque la página
 * tenga texto nativo** (ADR-065 §4): una imagen cuyo interior ningún texto
 * explica. Semántica completa en `03_Data_Model.md` §4.1.
 *
 * `bbox` va en puntos de página, origen arriba-izquierda — el mismo espacio
 * que cualquier otro `BoundingBox` (`03_Data_Model.md` §137).
 *
 * Invariante: ningún `pageIndex` de `PdfEngineOutput.ocrRegions` aparece en
 * `PdfEngineOutput.textlessPages`. Son los dos caminos de OCR y son disjuntos:
 * la página sin texto nativo va entera, la página con texto nativo va por
 * región.
 */
export interface OcrRegion {
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
}
```

```ts
export enum EntityType {
  Person = "PERSON",
  Organization = "ORGANIZATION",
  Address = "ADDRESS",
  DNI = "DNI",
  CUIT = "CUIT",
  Phone = "PHONE",
  Email = "EMAIL",
  IBAN = "IBAN",
  CreditCard = "CREDIT_CARD",
  Date = "DATE",
  License = "LICENSE",
  Plate = "PLATE",
  // ADR-219 §1: se conserva por compatibilidad. La aplicación deja de
  // ofrecerlo desde la 1.1 (ADR-224 §6); lo reemplazan los tipos propios.
  Custom = "CUSTOM",
}
// ADR-219 §1: los campos que identifican el tipo de una entidad usan
// EntityTypeId (§5.2), que suma los tipos propios a este enum.

export enum ReplacementMode {
  Mask = "mask",
  Synthetic = "synthetic",
  Placeholder = "placeholder",
  Redact = "redact",
  // ADR-251: solo `Person`. "Martina Ferreyra" → "M.F."; dos iguales → "M.F. 1", "M.F. 2".
  Initials = "initials",
}

export enum DetectionSource {
  Regex = "regex",
  NER = "ner",
  OCR = "ocr",
  Manual = "manual",
}

export enum AnnotationKind {
  Highlight = "highlight",
  Replacement = "replacement",
  Redact = "redact",
  Conflict = "conflict",
  // ADR-058 §7: el reemplazo hubo que encogerlo por debajo del umbral de
  // legibilidad (DEGRADED_FONT_RATIO). Es una señal de RENDER, no de datos: marca
  // que esos píxeles quedaron comprometidos. No confundir con la marca de
  // "género sin determinar" del árbol de entidades, que es una afordancia de UI
  // sobre información faltante y no se pinta en el canvas (ADR-060 §5).
  Degraded = "degraded",
}

// ADR-060 §2: solo aplicable a EntityGroup de type === Person. Ausente = sin
// determinar; no es una tercera categoría (03_Data_Model.md §9).
export type PersonGender = "f" | "m";

// ADR-069 §4: lo que el usuario elige en el selector de tres estados. El
// tercer estado viaja como VALOR ("neutral"), no como ausencia de la clave:
// los otros campos de GroupUpdateRequested.patch siempre vienen con valor y se
// resuelven con `!== undefined`, así que sin este token el usuario no podría
// deshacer su elección. Al aplicarlo, "neutral" BORRA EntityGroup.personGender
// —el almacenamiento sigue siendo "f" | "m" | ausente— y el motor recuerda
// aparte que la elección la hizo el humano (Grouping_Engine.md §13 caso 34).
export type PersonGenderChoice = PersonGender | "neutral";

// ADR-072 §2: entrada de synthesize() (§6). Se declara acá porque un motor
// consume su forma y §10 regla 1 lo exige; hasta ADR-072 la función se
// exportaba desde `shared` sin estar en el contrato.
export interface SyntheticRequest {
  readonly type: EntityType;
  // ADR-072 §1: la SEMILLA del sorteo es la identidad del grupo
  // (EntityGroup.id), no su número. indexInType es un ordinal que la
  // renumeración canónica mueve (ADR-028), y sembrar sobre él hacía que el
  // valor sintético de un grupo cambiara por operaciones ajenas a ese grupo.
  readonly groupId: string;
  // Aleatorio por sesión, lo genera el Grouping Engine (ADR-012 §SAN,
  // ADR-019 §5). Nunca se expone en el PDF resultante.
  readonly seed: string;
  // ADR-072 §3: solo lo usan los tipos cuyo valor INTERPOLA el número del
  // grupo (Custom → "custom-3"). Los tipos que sortean no lo miran.
  readonly indexInType: number;
  // ADR-071 §5: solo se consulta sobre type === Person. Filtra el pool de
  // nombres de pila; NO entra a la semilla, así que ausente ≡ el mismo valor
  // que sin el campo.
  readonly personGender?: PersonGender;
  // ADR-221 §4: el país activo elige el generador de los tipos que dependen
  // del país (DNI, CUIT, Phone, License, Plate). No entra a la semilla: con
  // "AR", el mismo (type, groupId, seed) da el mismo valor que antes del campo.
  readonly country: CountryCode;
}
// `type` sigue siendo EntityType y no EntityTypeId: un tipo propio no
// sintetiza (ADR-219 §3), así que nunca llega acá.

export enum ConflictReason {
  Overlap = "overlap",
  Disagree = "disagree",
  LowConfidence = "low_confidence",
  AmbiguousCanonical = "ambiguous_canonical",
}

export enum PipelineStage {
  Idle = "idle",
  Importing = "importing",
  Extracting = "extracting",
  OCRing = "ocring",
  Detecting = "detecting",
  Grouping = "grouping",
  Ready = "ready",
  Rendering = "rendering",
  Exporting = "exporting",
  Done = "done",
  Failed = "failed",
  Cancelled = "cancelled",
}

export type RuleScope = "group" | "type" | "global";

export type WorkerJobType =
  | "pdf-parse"
  | "ocr-page"
  | "ocr-orient" // ADR-164: orientación serial compartida, distinta del reconocimiento
  | "ner-page"
  | "render-page"
  | "export-page"
  | "convert-image" // ADR-239 §1: pool propio de un worker
  | "convert-office" // ADR-240 §2: limpia (ADR-243 §1) y convierte, en el pool convert
  | "decrypt-office" // ADR-242 §1: descifra sin cargar el conversor, en el pool convert
  | "align-docx" // ADR-243 §7: alinea y convierte las páginas del texto que no se ve
  | "office-to-pdf" // ADR-257 §2: convierte un Office tal cual, sin limpiarlo; pool file-tools
  | "pdf-tool" // ADR-257 §8: lee o cambia un PDF; el payload dice cuál herramienta
  | "pdf-layout" // ADR-257 §5: lee la forma de las páginas; pool file-tools-pdf
  | "layout-to-file" // ADR-257 §5: arma el Word, el Excel, el Markdown o el texto; pool file-tools
  | "recode-image" // ADR-258 §9, paso 3: una página de PNG a JPEG; pool file-tools
  | "compare-files"; // ADR-258 §4: las diferencias entre dos PDF ya leídos; pool file-tools

// ADR-091 §1: el léxico de nombres de pila deja de ser de un motor.
// Claves PRE-NORMALIZADAS con `normalizeForComparison` (§6): quien
// construye un `GenderLexicon` normaliza antes de insertar.
export type GenderLexiconLabel = "f" | "m" | "ambiguous";
export type GenderLexicon = ReadonlyMap<string, GenderLexiconLabel>;
```

> **`EntityGroup.needsReview: boolean`** (ADR-094 §4) — campo nuevo sobre un tipo que ya existe, declarado acá primero por §10 regla 1. `true` en un grupo que **el detector sugirió sin estar seguro**: una ocurrencia de NER por debajo del `confidenceThreshold` que no encontró grupo candidato y que hasta ADR-094 se descartaba en silencio. Esos grupos nacen con `enabled: false`, así que **no tapan nada** hasta que el usuario los habilite.
>
> **Es un booleano y no la `confidence`, a propósito**: quien revisa un expediente necesita saber a qué prestarle atención, no qué tan segura estaba una red neuronal. Un número invita a leerse como una probabilidad, que no lo es. Misma forma y mismo lugar que `replacementValueUserSet` (ADR-078), el otro booleano que el panel renderiza como marca.
>
> Va en el **grupo** y no en la ocurrencia: es el grupo lo que el usuario revisa, y `OccurrenceRef` no lleva `confidence`, así que la UI no podría derivarlo.
>
> **Se apaga solo al promover** (ADR-094 §3): si después entra al grupo una ocurrencia que no es de baja confianza, el grupo pasa a `enabled: true` y `needsReview: false`. Sin esa regla un grupo sugerido absorbería una detección confiable posterior y se quedaría apagado — `findMatchingGroup` no filtra por `enabled`.

> **`GENDER_LEXICON`** (ADR-091 §1) — las 9.788 "Nombres Permitidos" de Buenos Aires (CC-BY-2.5-AR) como `GenderLexicon`, en un módulo **generado** por `scripts/build-gender-lexicon.ts` desde una fuente única (ADR-069 §1/§2). Vivía en `grouping-engine` por dónde se necesitó primero, no por diseño; se promueve a `@anonly/shared` porque tiene un segundo consumidor —la compuerta de nombre propio del patrón de carátula en `regex-engine`, que no puede importar otro motor (P-1/P-2)— y porque es un dato de dominio, no de motor. Mismo criterio y mismo precedente que `normalizeForComparison` y `sharesVerticalBand` (ADR-061 §2 errata).
>
> **Lo que se comparte es el dato, no la política.** `inferPersonGender` —el orden de pasos de ADR-060 §4, el descarte de la heurística de terminación, la guarda de iniciales de ADR-069 §3— **se queda en `grouping-engine`**: tiene un solo consumidor y es una decisión de producto, no una primitiva.
>
> **No confundir con `PERSON_FIRST_NAMES` de `shared/src/synthesizer.ts`**, que son 15 nombres curados para **generar** valores de reemplazo. Los dos son listas de nombres y tienen propósitos opuestos —uno reconoce, el otro inventa—: un documento anonimizado que dijera "Abdecalas" sería peor que uno que dice "Carlos". No se fusionan.

---

### 5.1 Geometría de interacción del preview (ADR-204)

Los siguientes tipos nuevos viven en `shared/src/types.ts` y se reexportan
desde shared y el façade. Todas las cajas están en puntos de página;
`sourceBbox` identifica la caja original dentro de la página del evento.
No se agregan IDs ni un boolean mutable a `Word`, ni se duplica su texto.

```typescript
export interface PreviewWordPosition {
  readonly sourceBbox: BoundingBox;
  readonly bbox: BoundingBox;
}

export interface PreviewCoveredRegion {
  readonly occurrenceId: string;
  readonly sourceBbox: BoundingBox;
  readonly bbox: BoundingBox;
}

export interface PreviewInteractionGeometry {
  readonly revision: number;
  readonly scale: number;
  readonly wordPositions: ReadonlyArray<PreviewWordPosition>;
  readonly coveredRegions: ReadonlyArray<PreviewCoveredRegion>;
}
```

`wordPositions` es disperso: solo las palabras trasladadas por el repintado.
Las demás conservan su bbox original. La cobertura se evalúa contra las cajas
originales con solapamiento de área positiva, sin umbral porcentual; el hit-test
contra las visibles. Un fragmento cubierto produce
una región, incluso si solo se tapa. La etiqueta expandida usa su extensión
real; la redacción negra y el fallback usan la caja pintada. La rotación
se conserva. El mapa no contiene texto oculto adicional.

`revision` es un entero no negativo de la página mantenido por el
Orchestrator (§3.5), independiente del contador de export local (ADR-205).
Un consumidor directo de Render que no pasa revisión obtiene 0.
`scale` es la escala efectiva del raster; no escala las cajas del mapa.
El mapa pertenece al mismo resultado que el blob, no se combina con otro.

### 5.2 Tipos propios, formatos y catálogos por país (1.1)

ADR-219 a ADR-224, aceptados el 2026-10-19. Viven en `shared/src/types.ts`
(las constantes, en `constants.ts`) y se reexportan desde `shared` y el
façade. Todo es dato serializable a JSON: lo guarda la aplicación (ADR-223
§3) y viaja en el archivo de formatos (ADR-223 §5).

```ts
// ─── País (ADR-221 §1) ───
// La 1.1 sale con "AR" sola; "CL" y "UY" entran al tipo con los demás países
// (sin versión, ADR-237), junto con sus catálogos (ADR-221 §7). Hasta entonces
// el tipo es "AR".
export type CountryCode = "AR";

// ─── Identidad de un tipo (ADR-219 §1) ───
export type UserEntityTypeId = `user:${string}`;     // "user:" + UUID v4
export type EntityTypeId = EntityType | UserEntityTypeId;

// ADR-219 §2. La etiqueta no se guarda: la deriva userTypeLabel(name).
export interface UserEntityTypeDefinition {
  readonly id: UserEntityTypeId;
  readonly name: string;                 // como lo escribió el usuario
  readonly shortLabels?: {
    readonly level1?: string;            // nivel 1 de ADR-057; ausente = automático
    readonly level2?: string;            // nivel 2 de ADR-057; ausente = automático
  };
}

// ─── Formato (ADR-220 §1) ───
export type FormatCharClass = "digit" | "letter" | "upper" | "lower" | "alnum";
export type FormatSeparator = " " | "-" | "." | "/";

export type FormatPiece =
  | { readonly kind: "chars"; readonly charClass: FormatCharClass; readonly min: number; readonly max: number }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "separator"; readonly chars: ReadonlyArray<FormatSeparator>; readonly optional: boolean }
  | { readonly kind: "optional"; readonly pieces: ReadonlyArray<FormatPiece> };   // sin optional adentro

export interface FormatDefinition {
  readonly id: string;                                   // "fmt:" + UUID v4; las del catálogo, "fmt:base:<id>" (ver validateFormat)
  readonly name: string;
  readonly entityType: EntityTypeId;                     // tipo propio o uno de FORMAT_ADMITTING_BASE_TYPES
  readonly variants: ReadonlyArray<ReadonlyArray<FormatPiece>>;
  // ADR-233: el nombre de cada variante, en el orden de `variants` y con su mismo largo.
  // Ausente = todas con el nombre automático de la interfaz; "" o solo espacios = esa variante.
  readonly variantNames?: ReadonlyArray<string>;
  readonly contextBefore?: ReadonlyArray<string>;        // ausente = sin contexto; [] o una palabra en blanco = context_empty
  readonly basedOn?: string;                             // ADR-220 §4: id del formato base editado
  readonly enabled: boolean;
}

// ADR-220 §5: los únicos tipos base que admiten formatos propios.
export const FORMAT_ADMITTING_BASE_TYPES: ReadonlySet<EntityType>;
// = { DNI, CUIT, Phone, License, Plate }

// ─── Catálogo (ADR-221 §2, ADR-220 §4) ───
export type CatalogFormatKind = "structure" | "control";

export interface CatalogFormatInfo {
  readonly id: string;                     // "dni-ar", "cuit-ar", …; "cl:…"/"uy:…" con los demás países (ADR-237)
  readonly country: CountryCode | "universal";
  readonly name: string;                   // nombre para la interfaz: "Celular"
  readonly entityType: EntityType;
  readonly kind: CatalogFormatKind;
  readonly definition?: FormatDefinition;  // solo "structure": la equivalente que se edita
}

// ADR-221 §5: un formato de otro catálogo, agregado como propio.
export interface CatalogFormatRef {
  readonly id: string;                     // "ref:" + UUID v4
  readonly country: CountryCode;
  readonly catalogFormatId: string;
  readonly enabled: boolean;
}

// ─── Configuración (ADR-223 §2) ───
export interface BaseFormatSetting {
  readonly formatId: string;               // id del catálogo del país activo
  readonly enabled: boolean;               // un formato base sin entrada está prendido
}

export interface DetectionConfig {
  readonly country: CountryCode;
  readonly baseFormats: ReadonlyArray<BaseFormatSetting>;
  readonly userTypes: ReadonlyArray<UserEntityTypeDefinition>;
  readonly userFormats: ReadonlyArray<FormatDefinition>;   // incluye las copias editadas
  readonly catalogRefs: ReadonlyArray<CatalogFormatRef>;
}

// ─── Validar un tipo propio (ADR-219 §2) ───
export type UserEntityTypeIssueCode =
  | "name_empty" | "name_too_long" | "name_invalid_chars" | "name_without_letter"
  | "short_label_invalid" | "label_taken" | "id_invalid" | "id_taken";

export interface UserEntityTypeValidationContext {
  readonly country: CountryCode;
  // Los tipos propios contra los que se compara la etiqueta. Quien edita un
  // tipo existente lo excluye de la lista (se compara por id).
  readonly existing: ReadonlyArray<UserEntityTypeDefinition>;
}

export interface UserEntityTypeValidation {
  readonly ok: boolean;                    // ok === (issues.length === 0)
  readonly issues: ReadonlyArray<{ readonly code: UserEntityTypeIssueCode }>;
}

// ─── Validar, probar y comparar un formato (ADR-220 §3) ───
export type FormatIssueCode =
  | "name_empty" | "name_too_long" | "name_taken"
  | "no_variants" | "too_many_variants"
  | "variant_name_too_long" | "variant_names_mismatch"   // ADR-233
  | "variant_empty" | "variant_without_chars" | "too_many_pieces"
  | "chars_range_invalid" | "chars_repeat_too_large"
  | "text_empty" | "text_too_long"
  | "separator_empty"
  | "optional_empty" | "optional_nested"
  | "context_empty" | "context_too_long" | "too_many_context_words"
  | "too_many_states"
  | "type_unknown" | "type_not_admitted"
  | "id_invalid";

export interface FormatIssue {
  readonly code: FormatIssueCode;
  readonly variantIndex?: number;          // ausente = el problema es del formato entero
  readonly pieceIndex?: number;            // índice en preorden dentro de la variante: un optional cuenta, y después sus piezas
}

export interface FormatValidationContext {
  readonly userTypes: ReadonlyArray<UserEntityTypeDefinition>;   // guardados; un formato no apunta a un tipo del documento
  readonly existingFormats: ReadonlyArray<{ readonly id: string; readonly name: string }>;   // excluye el que se edita
}

export interface FormatValidation {
  readonly ok: boolean;                    // ok === (issues.length === 0)
  readonly issues: ReadonlyArray<FormatIssue>;
}

// Un tramo de sampleText que se detectaría. Índices en code units, end exclusivo.
export interface FormatTestMatch {
  readonly start: number;
  readonly end: number;
}

export interface FormatComparisonInput {
  readonly country: CountryCode;                         // los formatos base salen del catálogo de ese país
  readonly baseFormats: ReadonlyArray<BaseFormatSetting>; // los apagados no se comparan
  readonly userFormats: ReadonlyArray<FormatDefinition>;  // excluye el que se edita; los apagados también se comparan
  readonly catalogRefs: ReadonlyArray<CatalogFormatRef>;  // las apagadas también se comparan
}

export interface FormatComparison {
  readonly identicalTo: string | null;     // id del formato con la misma estructura canónica; bloquea crear
  // Formatos que comparten algún texto, con el texto más corto que ambos
  // reconocen (exacto contra formatos del generador; por ejemplos contra los
  // de control, ADR-220 §3). Avisa y deja crear.
  readonly overlaps: ReadonlyArray<{ readonly formatId: string; readonly example: string }>;
}

// ─── Archivo de formatos (ADR-223 §5-§6) ───
export interface FormatsFileContent {
  readonly kind: "anonly-formats";
  readonly version: 1;
  readonly types: ReadonlyArray<UserEntityTypeDefinition>;
  readonly formats: ReadonlyArray<FormatDefinition>;
  readonly catalogRefs: ReadonlyArray<CatalogFormatRef>;
}

export type FormatsFileIssueCode =
  | "not_json" | "wrong_kind" | "version_invalid" | "version_newer"
  | "schema_invalid" | "type_invalid" | "format_invalid" | "format_type_missing";

export type FormatsFileValidation =
  | { readonly ok: true; readonly content: FormatsFileContent }
  | { readonly ok: false; readonly issues: ReadonlyArray<{ readonly code: FormatsFileIssueCode; readonly path?: string }> };
```

**Semántica de las funciones** (declaradas en §3.5):

- **`userTypeLabel(name)`**: NFD, sin marcas combinantes, mayúsculas,
  espacios colapsados y recortados. «Historia clínica» → `HISTORIA CLINICA`.
  Es el nivel 0 de la escalera (ADR-057). Los niveles 1 y 2 automáticos son
  las primeras 4 y 3 letras o dígitos de esa etiqueta, sin espacios
  (ADR-219 §2).
- **`validateUserEntityType`**: nombre de 1 a `USER_TYPE_NAME_MAX`
  caracteres, con al menos una letra, y solo letras, dígitos, espacios y
  guiones. Cada versión corta escrita a mano, de 1 a
  `USER_TYPE_SHORT_LABEL_MAX` letras o dígitos. El `id` con forma
  `user:<uuid>` y sin repetir. La etiqueta no puede ser la de un tipo base en
  `country` (nivel 0 de la tabla de etiquetas de ese país, **incluidas
  `MUJER` y `HOMBRE`**, las de `Person` según el género; precisión de
  ADR-219 §2 del 2026-11-20) ni la de otro tipo de `existing`. Cada código
  de `UserEntityTypeIssueCode` tiene su texto para el usuario en
  `UX_Guidelines.md` §11b.16.
- **`validateFormat`**: los límites de §6 (`FORMAT_*`), cada variante con al
  menos una pieza `chars`, `1 ≤ min ≤ max ≤ FORMAT_MAX_REPEAT`, el nombre sin
  repetir contra `existingFormats` (sin distinguir mayúsculas ni tildes), el
  tipo propio presente en `userTypes` o el tipo base dentro de
  `FORMAT_ADMITTING_BASE_TYPES`, y el autómata compilado dentro de
  `FORMAT_MAX_STATES`. `id_invalid` cuando el `id` no es `fmt:` + UUID v4.
  Con `variantNames` (ADR-233): `variant_names_mismatch` si su largo no es el
  de `variants`, y `variant_name_too_long`, con `variantIndex`, si el nombre
  de una variante que existe pasa de `FORMAT_MAX_TEXT` caracteres; los nombres
  sobrantes no se miden, porque ya dan `variant_names_mismatch`. Un nombre
  vacío o de espacios, de cualquier largo, es el automático y no da nada; los
  nombres repetidos se admiten.
  Las definiciones `structure` del catálogo (`CatalogFormatInfo.definition`,
  con id `fmt:base:<id del patrón>`) son la excepción: nunca pasan por
  `validateFormat` ni entran en `userFormats`, porque al editarlas la
  aplicación crea una copia con un id nuevo (`Regex_Engine.md`,
  «Definiciones equivalentes»).
- **`testFormat`**: el mismo recorrido que `process` (ADR-220 §2), con
  bordes, contexto y guarda de corrida, sobre el texto de muestra tal como
  llega. No aplica `enabled`. Devuelve `[]` si el formato tiene un problema
  de forma: algún código de `validateFormat` salvo `name_empty`,
  `name_too_long`, `name_taken`, `variant_name_too_long`,
  `variant_names_mismatch`, `type_unknown`, `type_not_admitted` e
  `id_invalid`. Esos no cambian qué se reconoce, y `testFormat` no recibe el
  contexto para revisarlos. La interfaz valida antes de guardar.
- **`compareFormat`**: compara contra los formatos base de `country` que
  corren (prendidos y sin una copia editada prendida), y contra **todos** los
  propios y las referencias, prendidos o apagados: uno apagado también
  bloquea crear uno idéntico. Un formato idéntico va solo en `identicalTo`, y
  no también en `overlaps`. `variantNames` no cuenta: dos formatos que solo
  difieren en los nombres de sus variantes son idénticos (ADR-233 §3).
- **`getCatalog(country)`**: los formatos base de ese país más los
  universales, en el orden en que corren.
- **`validateFormatsFile(text, country)`**: parsea el JSON y valida el archivo
  **entero** antes de que la aplicación toque nada. Revisa la forma, `kind`
  y `version` (`version > 1` → `version_newer`; también una referencia de
  `catalogRefs` a un país que esta versión no conoce, ADR-223 §6), cada tipo con
  `validateUserEntityType` (contra `country` y los otros tipos del archivo) y cada
  formato con `validateFormat`, cuyos tipos propios tienen que venir en el
  mismo archivo (`format_type_missing`). Una sola falla y el resultado es
  `ok: false`. Los cruces con lo que el usuario ya tiene (mismo nombre,
  formato idéntico, formatos que comparten textos) los resuelve la
  aplicación después, con `compareFormat` (ADR-223 §6).

> **Campos nuevos sobre tipos que ya existen** (definidos en `03_Data_Model.md`, declarados acá primero por §10 regla 1):
>
> - **`EntityTypeId` en lugar de `EntityType`** (ADR-219 §1): `Occurrence.entityType`, `EntityGroup.type`, `ConflictCandidate.entityType`, `Conflict.resolvedType`, `RuleTarget.entityType`, `MarkerLegendEntry.type`, `ManualEntityRequest.entityType` (§3.5), `EditPreviewRequest`/`EditPreviewGroup` (§3.5) y los payloads `ConflictResolved`/`ConflictResolveRequested` (§8). `RegexPattern.entityType` y `SyntheticRequest.type` siguen siendo `EntityType`.
> - **`Occurrence.formatId?: string` y `Occurrence.formatOrigin?: "base" | "user"`** (ADR-222 §2): solo en `source: Regex`. `"user"` es un formato propio, una copia editada o una referencia de otro país.
> - **`OccurrenceRef.formatId?: string`** (ADR-222 §2): se copia de la `Occurrence` con propagación explícita, como `fragments`.
> - **`ConflictCandidate.formatId?: string`** (ADR-222 §2): para que el panel nombre el formato.
> - **`EntityGroup.formatId?: string`** (ADR-224 §2): el formato del primer miembro en orden documental que salió de un formato del tipo actual del grupo; ausente si no hay ninguno. Lo calcula Grouping.
> - **`ReplacementPreviews.synthetic === ""`** en un grupo de tipo propio (ADR-219 §3). El campo sigue siendo requerido. Lo mismo vale, desde la 1.2, para **`ReplacementPreviews.initials === ""`** en todo grupo que no es `Person` (ADR-251 §1).
> - **La hoja de referencia se pagina** (ADR-219 §6): `RenderLegendPayload.startRow`, `RenderLegendPageResult` y `ExportSavePayload.legendImages` en lugar de `legendImage` (`03_Data_Model.md` §18).

> **`alphanumericKey(value: string): string`** (ADR-219 §4, ADR-220 §5) — función pura de `@anonly/shared`: NFC, sin diacríticos, minúsculas y **sin nada que no sea letra o dígito**. `"0170-0994 11"` → `"0170099411"`. Es el `normalizedValue` de una aparición de un formato bajo un tipo propio, y la clave con la que Grouping compara las apariciones de un tipo propio, vengan de un formato o de un agregado a mano. La usan dos motores que no pueden importarse entre sí (`regex-engine` y `grouping-engine`), mismo argumento que `normalizeEntityValue`. **No reemplaza a `normalizeEntityValue`**, que conserva la puntuación interna y sigue siendo la clave de los tipos base.
>
> **`maskByCharacters(value: string): string`** (ADR-219 §3, ADR-220 §5) — función pura de `@anonly/shared`: cada letra o dígito pasa a `X` y el resto queda. `"0170-0994 11"` → `"XXXX-XXXX XX"`. La usan `grouping-engine` (la máscara de un tipo propio, desde `canonicalValue`) y `regex-engine` (el `maskFormat` de una aparición de un formato propio bajo un tipo base).

### 5.3 Formato de origen y salida (1.2)

ADR-238. Reglas completas del reconocimiento en el ADR, §2.

```ts
// ADR-238 §1: el formato del archivo que eligió el usuario, no el del PDF
// intermedio. Un .docx convertido sigue siendo "docx".
export type SourceFormat =
  | "pdf"
  | "docx" | "xlsx" | "pptx"
  | "png" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "avif";

// ADR-238 §4: por qué un archivo no entra. Viaja en
// UnsupportedFormatError.details.reason.
export type UnsupportedFormatReason =
  | "unknown"           // no se reconoce
  | "office-legacy"     // .doc, .xls, .ppt
  | "office-variant"    // con macros, plantilla, libro binario o presentación de diapositivas
  | "opendocument"      // .odt, .ods, .odp
  | "google-shortcut"   // .gdoc, .gsheet, .gslides: solo el enlace
  | "heic"              // fotos HEIC: fuera de la 1.2
  | "office-encryption"; // ADR-242 §2: cifrado Extensible, RC4 de CryptoAPI o IRM

// ADR-243 §9, punto 3: una imagen que dibuja una página de un Word, como la
// informa el PDF Engine. Solo con sourceFormat "docx". align-docx la compara
// con las partes de word/media para tapar la imagen adentro del Word.
export interface DrawnImage {
  readonly pageIndex: number;
  readonly bbox: BoundingBox;   // la caja en la página, en el marco de §6 de 03_Data_Model.md
  readonly transform: readonly [number, number, number, number, number, number]; // lleva el cuadrado unidad de la imagen (y hacia arriba, como la pinta el PDF) al marco de la página de bbox, con el giro y el espejo (precisión del 2026-12-13)
  readonly thumbnail: Uint8Array; // 16 × 16 RGBA, 1024 bytes, sin girar
}

// ADR-243 §7: por qué un Word entró sin el Word limpio como salida.
export type DocxUnavailableReason =
  | "too-large"     // el texto del paquete limpio pasa el techo de ADR-243 §3
  | "align-failed"; // el trabajo align-docx falló o venció su plazo

// ADR-238 §5
export type ExportOutput = "pdf-image" | "pdf-text" | "docx";

// ADR-238 §6. La tabla de roadmap/Plan_1.2.md §6.6.
// "docx" → ["docx", "pdf-image", "pdf-text"]; cualquier otro → ["pdf-image", "pdf-text"].
export function exportOutputsFor(format: SourceFormat): ReadonlyArray<ExportOutput>;
// "docx" → "docx"; cualquier otro → "pdf-image".
export function defaultExportOutput(format: SourceFormat): ExportOutput;
// "pdf-image" y "pdf-text" → ".pdf"; "docx" → ".docx".
export function exportExtension(output: ExportOutput): ".pdf" | ".docx";
```

> **Campos nuevos sobre tipos que ya existen** (ADR-238 §3 y §5; declarados acá primero por §10 regla 1):
>
> - **`Document.sourceFormat: SourceFormat`**, obligatorio (`03_Data_Model.md` §2). Lo copia el PDF Engine de su entrada.
> - **`PdfEngineInput.sourceFormat: SourceFormat`**, obligatorio (`core/PDF_Engine.md` §6). Lo pasa el Orchestrator.
> - **`DocumentMetadata.pdfVersion?: string`** pasa a ser opcional (`03_Data_Model.md` §3). Con `sourceFormat: "pdf"` está siempre. Con otro formato, el PDF Engine deja afuera `pdfVersion`, `title`, `producer` y `creationTool`, que son del PDF intermedio, y `encrypted` y `hasForms` valen `false`.
> - **`ExportOptions.output: ExportOutput` y `ExportOptions.pdfA: boolean`**, obligatorios (`03_Data_Model.md` §19). El Export Engine rechaza con `InvalidInputError` un `output` fuera de `exportOutputsFor(document.sourceFormat)`, `pdfA: true` con `output: "docx"` y un `filename` que no termina en `exportExtension(output)`, sin importar mayúsculas. Con `pdfA: true`, el nivel lo fija la salida (ADR-246 §2): PDF/A-2B con `pdf-image` y PDF/A-2U con `pdf-text`.
> - **`Word.source` no cambia**: las palabras del PDF intermedio son `"pdf"`.
> - **`Document.docxUnavailable?: DocxUnavailableReason`** (ADR-243 §7; `03_Data_Model.md` §2). Solo con `sourceFormat: "docx"`. Ausente, el Word limpio se ofrece. Presente, la salida `docx` no se ofrece, y el Export Engine rechaza `output: "docx"` con `InvalidInputError`. `exportOutputsFor` no cambia: quien arma la lista de salidas de un documento le saca `docx` cuando el campo está.
> - **`Document.figureText?: true`** (ADR-243 §10.2; `03_Data_Model.md` §2). Solo con `sourceFormat: "docx"`: el paquete limpio tiene una marca de agua o un WordArt con texto. Ausente, no tiene ninguna. Solo informa: no cambia la detección ni el export.
> - **`PdfEngineInput.pageIndexOffset?: number` y `PdfEngineInput.pageOrigin?: "unseen-text"`** (ADR-243 §9, punto 2; `core/PDF_Engine.md` §6). Los pasa el Orchestrator cuando lee las páginas extra de un Word: el motor numera las páginas desde `pageIndexOffset`, les pone ese `origin`, y no emite `DOCUMENT_PARSED`. Ausentes, el motor hace lo de siempre.
> - **`PdfEngineOutput.drawnImages?: ReadonlyArray<DrawnImage>`** (ADR-243 §9, punto 3). Solo con `sourceFormat: "docx"` y sin `pageOrigin`; con otro formato queda ausente.
> - **`Page.origin?: "unseen-text"`** (ADR-243 §4; `03_Data_Model.md` §4). Esas páginas van siempre al final de `Document.pages`, después de todas las del documento, y solo en un Word. Cuentan en `Document.pageCount`, pero no en el `DocumentParsed.pageCount` del documento, que se emite antes de que existan; sus `PAGE_PARSED` llegan después, con su índice final (`core/Orchestrator.md`). No salen en ninguna salida PDF (`core/Export_Engine.md`).
> - **`RenderPageProvider.coverImagePart(input: CoverImagePartInput, abortSignal: AbortSignal): Promise<CoveredImagePart>`** (ADR-243 §9, punto 4; `core/Export_Engine.md` §6 y `core/Render_Engine.md`). Solo con `output: "docx"`. Lo implementa el Orchestrator con el Render Engine (P-1). Sus dos tipos son de `@anonly/shared`:
>
> ```ts
> // ADR-243 §9, punto 4: una parte de imagen del Word (word/media), tapada.
> export interface CoverImagePartInput {
>   readonly bytes: ArrayBuffer;
>   readonly mime: string;              // el de la parte: image/png, image/jpeg…
>   readonly covers: ReadonlyArray<{    // en píxeles de la parte
>     readonly bbox: BoundingBox;
>     readonly replacementValue: string;
>     readonly mode: ReplacementMode;
>   }>;
> }
> export interface CoveredImagePart {
>   readonly bytes: ArrayBuffer;
>   readonly mime: "image/png" | "image/jpeg"; // JPEG sigue JPEG; lo demás, PNG
> }
> ```
>
> - **`CoverImagePartPayload`** (ADR-243 §9, punto 4; `03_Data_Model.md` §18), el payload de `coverImagePart` en el RenderWorker, bajo `jobType: "render-page"`. Sin `WorkerJobType` nuevo.
>
> **Regla de transición** (ADR-238 §5 y §6): mientras un formato admitido no tenga su camino de entrada, el Orchestrator lo rechaza con `FORMAT_UNSUPPORTED` y `reason: "unknown"`, y lo mismo vale para un Office cifrado. **Terminó**: el PR 2 de la 1.2 le dio camino a todo formato admitido, y el PR 3 implementó `pdf-text` y `pdfA: true`. El cliente manda `pdfA: false` hasta que la interfaz del frente 7 lo pida en `true` con toda salida PDF (ADR-246 §2).

### 5.4 Texto preservado y escaneos con capa invisible (1.2)

ADR-244 (el PDF con texto) y ADR-245 (el escaneo con capa invisible). Reglas completas en los ADR; el reparto entre motores, en `core/Render_Engine.md`, `core/Export_Engine.md`, `core/PDF_Engine.md` y `core/Orchestrator.md`.

```ts
// ADR-244 §3: lo que el Render Engine devuelve de la prueba de visibilidad,
// en el mismo trabajo render-page que dibuja la imagen del export.
export type TextVisibility =
  | {
      readonly status: "ok";
      // Índices en RenderPageInput.visibilityWords de las palabras que pasan,
      // ascendentes y sin repetir. Las de source "ocr" están siempre: salen
      // de la tinta y no se prueban.
      readonly visibleWordIndices: ReadonlyArray<number>;
    }
  // Falló una de las cuatro comprobaciones de ADR-244 §3, o falta la parte
  // interna de pdfjs que usa la prueba. El export con texto falla cerrado.
  | { readonly status: "unavailable" };

// ADR-244 §3: la imagen del export y la prueba, del mismo trabajo.
export interface RenderedPageWithText {
  readonly image: EncodedPageImage;
  readonly textVisibility: TextVisibility;
}

// ADR-244 §5 y §6: una palabra de la capa de texto, ya decidida. La arma el
// Export Engine y la escribe el ExportWorker.
export interface TextLayerWord {
  readonly text: string;       // NFC: una palabra del original, o un replacementValue
  readonly bbox: BoundingBox;  // en puntos de la página, recortada a la página, con su rotation
}

// ADR-244 §7: la relectura del PDF exportado. La implementa el Orchestrator
// con PdfEngine.readExportedText; el Export Engine no tiene pdfjs.
export interface ExportedPdfReader {
  // Una entrada por página del PDF, en orden, con las palabras que arma el
  // PDF Engine de esa página (marco de 03_Data_Model.md §6). Sin eventos.
  // El buffer se clona: el Export Engine todavía lo tiene que entregar.
  readText(buffer: ArrayBuffer, abortSignal: AbortSignal): Promise<ReadonlyArray<ReadonlyArray<Word>>>;
}
```

> **Campos nuevos sobre tipos que ya existen** (ADR-244 y ADR-245; declarados acá primero por §10 regla 1):
>
> - **`Page.hiddenLayer?: HiddenLayer` y `Page.hiddenLayerInWords?: true`** (ADR-245 §3; §5 de este archivo y `03_Data_Model.md` §4). Una página tiene uno, el otro o ninguno, nunca los dos.
> - **`Occurrence.fromHiddenLayer?: true`** (ADR-245 §4; `03_Data_Model.md` §7). La ponen el Regex Engine y el NER Engine en lo que encuentran en `Page.hiddenLayer`, y su `wordSpan` apunta a `hiddenLayer.words`. El Grouping Engine la usa para fundir las dos fuentes y no la copia a `OccurrenceRef`.
> - **`PdfEngineInput.readHiddenLayer: boolean`**, obligatorio (ADR-245 §3; `core/PDF_Engine.md` §6). Lo pasa el Orchestrator desde la config efectiva del documento.
> - **`RenderPageInput.visibilityWords?: ReadonlyArray<Word>` y `RenderPageOutput.textVisibility?: TextVisibility`** (ADR-244 §3; `core/Render_Engine.md` §6). Solo con `kind: "anonymized"` y `mode: "full"`. La salida trae el campo si y solo si la entrada lo trajo.
> - **`RenderPageProvider.renderFullWithText(pageIndex, replacements, words, abortSignal): Promise<RenderedPageWithText>`** (ADR-244 §3; `core/Export_Engine.md` §6). Solo con `output: "pdf-text"`.
> - **`ExportEngineInput.exportedPdfReader?: ExportedPdfReader`** (ADR-244 §7; `core/Export_Engine.md` §6). Obligatorio con `output: "pdf-text"`: sin él, el Export Engine rechaza con `InvalidInputError`.
> - **`ExportPagePayload.textLayer?: ReadonlyArray<TextLayerWord>`** (ADR-244 §6; `03_Data_Model.md` §18). Solo con `output: "pdf-text"`, en el orden de lectura de la página. Ausente o vacío, la página sale sin capa.
> - **`ReadExportedTextPayload`** (ADR-244 §7; `03_Data_Model.md` §18), el payload de `PdfEngine.readExportedText` en el PdfWorker, bajo `jobType: "pdf-parse"`. Sin `WorkerJobType` nuevo.

## 6. Configuración por motor

**ADR-164 (T-5)**: `WorkerJobType` gana `ocr-orient`; los mapas exhaustivos de
`timeouts` y `maxRetries` ganan defaults **60000** y **0**, respectivamente.
`maxRetries["ocr-page"]` sigue gobernando el único retry del motor sobre ambos
pasos. El timeout OSD empieza al obtener turno y viaja en su payload. No se
agrega tamaño de pool ni clave de `maxQueuePerPool`: orientación tiene tamaño
fijo 1 y usa la cola máxima de OCR. Ningún preset cambia.

**Adelanto, ADR-164 §2.3 (2026-09-15)**: `ocrPoolSize` sigue significando
capacidad del pool LSTM. Con puerto de reconocimiento inyectado,
`processSession` admite un request más que ese tamaño, con cualquier valor
(ADR-266); el fallback sin puerto conserva su límite. No agrega un campo
a `OcrConfig`: cada imagen, incluida la adelantada, reserva RGBA estimado
contra `maxLiveImageBytes` antes de producir y hasta completar su trabajo.
El presupuesto puede impedir admitir la imagen de más y nunca se amplía.

**ADR-167 (2026-09-18)**: `WorkerPoolConfig` gana `nerIdleDisposeMs`, default
**15000**. El pool de NER deja de usar `idleDisposeMs` y usa el suyo; los demás
—pdf, render, ocr, ocr-orientation y export— siguen con `idleDisposeMs` en 60000. Es aditivo: un consumidor que no lo
conoce recibe el default por `mergeConfig`. Reemplaza la baja inmediata de
ADR-166 §1, que T-8 midió trasladándole ~1,2 s y ~500-600 MB de pico al
documento siguiente. Sin tipo, evento ni error code nuevo.

**ADR-239 (1.2)**: `WorkerJobType` gana `convert-image`, con defaults
`timeouts["convert-image"]` **30000** (plazo **por página**, no por documento)
y `maxRetries["convert-image"]` **0** (decodificar es determinista). El pool
`convert` tiene tamaño fijo 1 y no agrega clave a `maxQueuePerPool` ni campo
de tamaño: recibe un job por documento. No usa `idleDisposeMs`: el
Orchestrator lo termina al terminar cada conversión, para que su memoria
vuelva antes del OCR. `EngineConfig` gana `convert: ConvertConfig`, con el
tope de una imagen; la cantidad de páginas de un TIFF usa
`pdf.maxPageCount`.

**ADR-240, ADR-242 y ADR-243 (1.2)**: `WorkerJobType` gana tres trabajos del
mismo pool `convert`, con estos defaults:

| Trabajo | `timeouts` | `maxRetries` | Plazo |
|---|---|---|---|
| `convert-office` | **120000** | **0** | por documento (ADR-240 §7) |
| `decrypt-office` | **60000** | **0** | por intento (ADR-242 §4) |
| `align-docx` | **60000** | **0** | por documento (ADR-243 §7) |

Con un Word, el Orchestrator deja vivo el pool entre `convert-office` y
`align-docx`, y lo termina después (ADR-243 §7). `ConvertConfig` gana
`officeAssetsBase`, la ruta de los archivos del conversor, que inyecta el
host como `NerWasmPaths`, y los dos números del Word limpio,
`docxCloseWorkerChars` y `docxMaxChars` (ADR-243 §9), con valores medidos
en Windows el 2026-12-19 (ADR-243 §11).

**ADR-257 (1.3)**: `WorkerJobType` gana dos trabajos, los dos con `maxRetries` **0** y `timeouts`
**120000** por archivo: `office-to-pdf` y `pdf-tool`. Corren en un pool propio, `file-tools`, de tamaño fijo 1 y
con la misma factory que `convert`: así ni el Orchestrator puede terminar una conversión de la pantalla ni al
revés. También corre ahí el `convert-image` de la pantalla. No agrega claves a `maxQueuePerPool`.

**ADR-258 §9, paso 2 (1.3)**: `WorkerJobType` gana `pdf-layout`, con `timeouts` **30000** por página, y
`layout-to-file`, con **120000** por archivo; los dos con `maxRetries` **0**. `compare-files` (ADR-258 §4) lleva los
mismos valores que `layout-to-file`. `recode-image` (ADR-258 §9, paso 3) lleva **30000** por
imagen y `maxRetries` **0**, en el pool `file-tools`. El plazo de `pdf-tool` y `layout-to-file` cuenta desde el último avance (ADR-263). `pdf-layout` corre en otro pool
propio, `file-tools-pdf`, de tamaño fijo 1 y con la factory `pdf`.

```ts
export interface WorkerPoolConfig {
  readonly pdfPoolSize: number;
  readonly ocrPoolSize: number;
  readonly nerPoolSize: number;
  readonly renderPoolSize: number;
  // Por pool: el default documentado (32 PDF/Render, 8 OCR/NER) no era
  // expresable con un escalar (ADR-034 §7).
  readonly maxQueuePerPool: Readonly<Record<"pdf" | "ocr" | "ner" | "render", number>>;
  readonly timeouts: Readonly<Record<WorkerJobType, number>>;
  readonly maxRetries: Readonly<Record<WorkerJobType, number>>;
  readonly baseRetryDelayMs: number;
  readonly maxRetryDelayMs: number;
  readonly cancelSlaMs: number;
  // Inactividad antes de que un pool libere sus workers (ADR-080). Gobierna
  // pdf, ocr, ocr-orientation, render y export. Default 60000.
  readonly idleDisposeMs: number;
  // Lo mismo, solo para el pool de NER (ADR-167). Default 15000: suelta el
  // modelo poco después de la detección, pero todavía lo encuentra cargado
  // un documento que llega enseguida. No lo mueve ningún preset.
  readonly nerIdleDisposeMs: number;
}

export interface PdfEngineConfig {
  readonly maxPageCount: number; // default 10000
}

// ADR-239 §3: tope de una imagen suelta, por imagen o por página de un TIFF,
// medido en la cabecera antes de decodificar.
export interface ConvertConfig {
  readonly maxImagePixels: number; // default IMAGE_MAX_PIXELS (50 000 000, decisión del mantenedor)
  readonly maxImageSide: number;   // default IMAGE_MAX_SIDE (16 384, el límite de los canvas de Chromium)
  // ADR-243 §3 y §9: los dos números del Word limpio, en caracteres del
  // texto del paquete limpio. Medición del frente 8 en ADR-243 §11.
  readonly docxCloseWorkerChars: number; // default DOCX_CLOSE_WORKER_CHARS (0): el Worker se cierra siempre antes de alinear
  readonly docxMaxChars: number;         // default DOCX_MAX_CHARS (4 000 000); por encima, docxUnavailable: "too-large"
  // ADR-240 §6: prefijo same-origin de soffice.js, soffice.wasm y
  // soffice.data, que sirve el host desde app://, nunca un CDN. Solo un
  // string (EngineConfig viaja al worker en INIT). Ausente → "/lowa/".
  readonly officeAssetsBase?: string;
}

// Rutas del runtime WASM de onnxruntime-web, inyectadas por el host (la app,
// única capa con bundler — ADR-036 §2, ADR-039). Solo strings (serializable:
// EngineConfig viaja al worker en INIT). Forma objeto: URLs explícitas por
// archivo (necesario con bundlers que hashean nombres); forma string: prefijo
// de directorio. Ausente → el motor usa su default "/wasm/onnxruntime/".
export interface NerWasmPaths {
  readonly wasm?: string;
  readonly mjs?: string;
}

export interface NerConfig {
  readonly modelId: string;
  readonly quantization: "q8" | "q4" | "f32";
  readonly confidenceThreshold: number;
  readonly batchSize: number;
  readonly enabled: boolean;
  readonly wasmPaths?: string | NerWasmPaths; // ADR-039
}

export interface OcrConfig {
  readonly languages: ReadonlyArray<string>;
  readonly dpi: number;
  // Timeout y retries por pagina: fuente unica workerPool.timeouts["ocr-page"] y
  // maxRetries["ocr-page"] (ADR-021 §2, precedente ADR-013).
  // ADR-143 §3: máximo de bytes RGBA estimados en vivo entre las imágenes que
  // OcrEngine.processSession produce a la vez (reserva atómica antes de
  // rasterizar). Un descriptor cuyo estimatedBytes lo supera por sí solo
  // falla la página (OCR_PAGE_FAILED), no se encoge en silencio.
  readonly maxLiveImageBytes: number; // OCR_MAX_LIVE_IMAGE_BYTES, default 128 MiB
  // ADR-245 §5: leer con OCR un escaneo con capa invisible. Default false
  // (enmienda de ADR-245 §1, 2026-12-11). La
  // pasa el Orchestrator al PDF Engine (PdfEngineInput.readHiddenLayer) y la
  // cambia reanalyze. Un consumidor que no la conoce recibe el default por
  // mergeConfig.
  readonly readHiddenLayer: boolean;
}

export interface GroupingConfig {
  readonly similarityThreshold: number;
  readonly minAliasFrequency: number;
}

export interface RenderConfig {
  readonly previewScale: number;
  readonly fullScale: number;
  readonly jpegQuality: number;
  readonly cachePages: number; // PREVIEW_CACHE_PAGES, default 16
}

export interface ExportConfig {
  readonly defaultDpi: number;
  readonly defaultImageFormat: "png" | "jpeg";
  readonly defaultJpegQuality: number;
}
```

### Constantes nombradas (umbrales)

| Constante | Valor default | Dónde |
|---|---|---|
| `GROUPING_SIMILARITY_THRESHOLD` | `0.88` | `GroupingConfig.similarityThreshold` |
| `NER_CONFIDENCE_THRESHOLD` | `0.7` | `NerConfig.confidenceThreshold` |
| `CANCEL_SLA_MS` | `200` | `WorkerPoolConfig.cancelSlaMs` |
| `IMAGE_MAX_PIXELS` | `50_000_000` | `ConvertConfig.maxImagePixels` (ADR-239 §3, decisión del mantenedor del 2026-11-23) |
| `IMAGE_MAX_SIDE` | `16_384` | `ConvertConfig.maxImageSide` (ADR-239 §3: pasarlo da una página en blanco sin error) |
| `WORD_BATCH_MAX_FILE_BYTES` | `5 * 1024 * 1024` | ADR-260 §3: un Word más pesado se convierte en su turno |
| `WORD_BATCH_MAX_FILES` | `20` | ADR-260 §3: cuántos Word entran a un lote |
| `WORD_BATCH_MAX_HELD_BYTES` | `64 * 1024 * 1024` | ADR-260 §3: resultados en espera; al superarlo, el lote se cierra |
| `DOCX_CLOSE_WORKER_CHARS` | `0` | `ConvertConfig.docxCloseWorkerChars` (ADR-243 §11, con `0` todo Word cierra LibreOffice antes de alinear) |
| `DOCX_MAX_CHARS` | `4_000_000` | `ConvertConfig.docxMaxChars` (ADR-243 §11, medido el 2026-12-19) |
| `MAX_QUEUE_PER_POOL` | `{ pdf: 32, ocr: 8, ner: 8, render: 32 }` | `WorkerPoolConfig.maxQueuePerPool` (ADR-034 §7) |
| `PREVIEW_CACHE_PAGES` | `16` | `RenderConfig` |
| `WORDS_CACHE_PAGES` | `32` | `EngineConfig.cache` |
| `MAX_RENDER_SCALE` | `4` | Guard de `RenderRequested.scale`/`RenderPageInput.scale` (ADR-037 §2) |
| `OCR_MAX_LIVE_IMAGE_BYTES` | `128 * 1024 * 1024` (128 MiB) | `OcrConfig.maxLiveImageBytes` (ADR-143 §3) |
| `PREVIEW_CACHE_MAX_BYTES` | `200 MB` | Límite por bytes del cache LRU de previews, además de `PREVIEW_CACHE_PAGES` (ADR-037 §3) |
| `REPLACEMENT_FONT_HEIGHT_RATIO` | `0.64` | Fracción de `bbox.height` que el render usa como tamaño de fuente del reemplazo. Deja de ser número mágico de `fontForMode` (ADR-057 §5; **valor recalibrado por ADR-109 §4**, de `0.7`) |
| `AVG_GLYPH_ADVANCE_RATIO` | `0.6` | Avance medio de glifo como fracción del tamaño de fuente, para estimar ancho sin canvas (ADR-057 §5) |
| `MAX_EDIT_CHECKPOINTS` | `50` | Puntos de restauración de edición por documento; al pasarse se descarta el más viejo (ADR-172 §1) |
| `TEXT_VISIBILITY_LUMA_DELTA` | `6` | Prueba de visibilidad (ADR-244 §3): un píxel cambia si su luma difiere en **más** de este valor entre los dos dibujos. Constante del kernel de Render, no config |
| `TEXT_VISIBILITY_MIN_PIXELS` | `2` | Prueba de visibilidad: mínimo de píxeles que cambian en el área que se mira, a 150 dpi. Constante del kernel |
| `TEXT_VISIBILITY_MIN_AREA_RATIO` | `0.01` | Prueba de visibilidad: mínimo de píxeles que cambian, como fracción del área que se mira. Se piden los dos mínimos. Constante del kernel |
| `TEXT_VISIBILITY_MIN_HEIGHT_PT` | `2` | Prueba de visibilidad: una palabra con la caja más baja no entra. Constante del kernel |
| `TEXT_VISIBILITY_OWN_AREA_MARGIN_PX` | `2` | Prueba de visibilidad, área propia: cuánto se ensanchan las cajas de las otras palabras, a 150 dpi, redondeando hacia afuera. Constante del kernel |
| `HIDDEN_LAYER_MIN_IMAGE_COVERAGE` | `0.6` | Escaneo con capa invisible (ADR-245 §2, condición 1): fracción de la página que cubre una imagen. Constante del PDF Engine |
| `HIDDEN_LAYER_COVERING_IMAGE_COVERAGE` | `0.5` | Escaneo con capa invisible (ADR-245 §2, condición 2): una imagen de al menos esta fracción de la página, dibujada después del texto, lo tapa. Constante del PDF Engine |
| `HIDDEN_LAYER_FUSION_MIN_OVERLAP` | `0.5` | Fusión de las dos fuentes (ADR-245 §4): fracción del área de la caja más chica en que se pisan. La usan el Grouping Engine y el PDF Engine |
| `HIDDEN_LAYER_FUSION_MAX_AREA_RATIO` | `4` | La misma fusión (ADR-270 §5): cuántas veces más grande que la del OCR puede ser la caja de la capa. La usan el Grouping Engine y el PDF Engine |
| `SPARSE_SCAN_MAX_CHARS` | `200` | Escaneo con poco texto (ADR-270 §1): con menos caracteres nativos sobre una imagen de página, la página va al OCR. Constante del PDF Engine, también para `readLayout` |
| `DEGRADED_FONT_RATIO` | `0.5` | Umbral del aviso de degradación: se marca cuando **`anchoDisponible / anchoNatural`** cae por debajo, donde `anchoNatural` es lo que el texto mediría a `boxHeight × REPLACEMENT_FONT_HEIGHT_RATIO` (ADR-058 §7, **criterio y valor reemplazados por ADR-086**) |
| `FORMAT_MAX_VARIANTS` | `8` | Variantes de un `FormatDefinition` (ADR-220 §1) |
| `FORMAT_MAX_PIECES` | `16` | Piezas por variante, contadas como `pieceIndex`: el `optional` y las de adentro (ADR-220 §1) |
| `FORMAT_MAX_REPEAT` | `64` | `max` de una pieza `chars` (ADR-220 §1) |
| `FORMAT_MAX_TEXT` | `40` | Caracteres de un texto fijo, de una palabra de contexto y del nombre de un formato (ADR-220 §1) |
| `FORMAT_MAX_CONTEXT` | `5` | Palabras de contexto de un formato (ADR-220 §1) |
| `FORMAT_MAX_STATES` | `1024` | Estados del autómata compilado de un formato (ADR-220 §2) |
| `USER_TYPE_NAME_MAX` | `40` | Caracteres del nombre de un tipo propio (ADR-219 §2) |
| `USER_TYPE_SHORT_LABEL_MAX` | `8` | Letras o dígitos de una versión corta escrita a mano (ADR-219 §2) |

> **`DEFAULT_DETECTION_CONFIG`** (ADR-223 §2) — `{ country: "AR", baseFormats: [], userTypes: [], userFormats: [], catalogRefs: [] }`: Argentina, todos los formatos base prendidos y nada propio. Es exactamente la detección de la 1.0.2, y es lo que recibe un `createCore` sin override de `detection`.

> **Por qué `REPLACEMENT_FONT_HEIGHT_RATIO` bajó de 0,7 a 0,64** (ADR-109 §4). La constante no cambió de significado ni de intención: sigue siendo "qué fracción del alto de la caja mide la fuente del reemplazo". Lo que cambió es **la caja**. Hasta ADR-109, `bbox.height` de una palabra de PDF era el **cuerpo** de la fuente; desde ADR-109 es su **alto de tinta**, `(ascent + |descent|) × cuerpo`, que sobre el corpus relevado —10 documentos, 4266 items— vale **1,101** pesado por items. Entonces `0,70 / 1,101 = 0,636 → 0,64` es la recalibración que deja **todo igual a la vista**: el token se dibuja del mismo tamaño y el detector de degradación mide contra la misma referencia. No es una decisión tipográfica.
>
> Residuo por documento: dentro de ±3 % en todo el corpus salvo la fuente de cuerpo de una de las pericias (`ascent + |descent| = 0,906`, un `/Ascent` de tipo *typo ascender*), donde el token queda ~17 % más chico.
>
> **Lo que esta recalibración NO decide** es si el token debería dibujarse del tamaño del texto que lo rodea — hoy sale ~30 % más chico por construcción. Eso es `roadmap/hitos/Post_Hito10.8_Pendientes.md` §25 (§23g) y sigue abierto: mezclarlo acá haría imposible saber cuál de los dos cambios movió qué.

> **Qué mide `DEGRADED_FONT_RATIO`, y por qué cambió** (ADR-086). Un reemplazo que no entra se aprieta de dos formas: se achica la fuente (vertical) y, cuando la fuente ya no puede achicarse más, `fillText(..., maxWidth)` aplasta los glifos a lo ancho (horizontal). El criterio original de ADR-058 §7 medía **solo la vertical**, y esa es justamente la que en una caja de cuerpo de texto no puede ocurrir: `tamañoNatural` y `tamañoEfectivo` chocaban contra el mismo piso de fuente mínima, así que el cociente daba 1,00 por construcción y el aviso era inalcanzable fuera de titulares. Ahora se mide la razón de **anchos**, que es la compresión total: el producto de las dos se simplifica exactamente a ella, porque el tamaño final se cancela.
>
> El **valor** bajó de 0,6 a 0,5 en el mismo movimiento porque el número viejo medía otra magnitud; con 0,6 el criterio nuevo marcaría placeholders normales en cajas apretadas. Y la **invariancia de escala** —el motivo por el que esto es una razón y no un piso en píxeles— pasa a ser exacta: el tamaño de referencia no lleva piso ni redondeo, y el piso de dibujo escala con el render. Eso es lo que hace que el veredicto del preview valga para el PDF exportado.

> **`estimateTokenWidth(charCount, boxHeight)`** (ADR-057 §5) — función pura y determinista de `@anonly/shared`, derivada de las dos primeras constantes. La usan **dos** motores: `grouping-engine` para elegir el nivel de abreviatura del `placeholder` y `render-engine` como punto de partida de su medición real con `measureText`. Vive en `shared` precisamente porque dos motores no pueden importarse entre sí (P-1) pero los dos pueden importar `shared`. **No se duplica en ninguno de los dos.**
>
> **`buildOccurrenceContext(text: string, startIndex: number, endIndexExclusive: number): OccurrenceContext | undefined`** y **`OCCURRENCE_CONTEXT_CHARS = 40`** (ADR-105) — la frase que rodea a una ocurrencia, para que el separador pueda distinguir apariciones del **mismo** valor: dos personas que se llaman igual, o un topónimo usado como ciudad y como nombre de un organismo. Devuelve `before`/`after` como **dos cadenas** —la UI arma `…{before}` **{value}** `{after}…` sin aritmética— y el valor **no** se repite adentro. Ventana de caracteres a cada lado, recortada al límite de palabra; **no** corte por oración, porque partir oraciones en español jurídico es un problema propio (`Dr.`, `N°`, `art.`, `I.P.P.` son puntos que no terminan nada). `undefined` cuando no hay nada alrededor o el rango es imposible, para que el consumidor distinga "sin contexto" de "contexto vacío". Vive en `shared` y no en cada motor por la misma razón que las dos de abajo: `regex-engine` y `ner-engine` la necesitan igual y no pueden importarse entre sí (P-1/P-2).

> **`sharesVerticalBand(a: BoundingBox, b: BoundingBox): boolean`** (ADR-061 §2, errata) — predicado puro de `@anonly/shared`: `true` cuando las extensiones en Y de los dos bboxes se solapan. Es **la** definición de "misma línea" del producto, con el criterio de ADR-058 §5: cualquier solapamiento cuenta, sin umbral de proporción, y tocarse por el borde exacto **no** cuenta (solapamiento estricto). La usan **tres** consumidores que no pueden importarse entre sí: `render-engine` (condición (a) del repintado y el límite que impone el próximo reemplazo de la línea, `Render_Engine.md` §13 caso 26), el façade (`selectLineWords`, que elige las vecinas de la línea) y `regex-engine` (`findLiteral`, que exige misma línea a las palabras de un valor multi-palabra). Mismo razonamiento que `estimateTokenWidth`, y por la misma razón **no se duplica en ninguno**: nació duplicada entre el façade y el kernel de render justamente por no tener este lugar donde vivir.
>
> **Lo que se comparte es el criterio, no el envoltorio.** `selectLineWords` (façade, `src/line-words.ts`) sigue siendo del façade: opera sobre `Replacement[]` y selecciona vecinas **a la derecha** para el repintado, una forma que no le sirve a nadie más. Lo que no puede divergir es qué significa "misma línea"; si `regex-engine` y `render-engine` respondieran distinto a esa pregunta, el producto tendría dos nociones de línea y ninguna suite lo notaría.
>
> **`startWorkerEntry(definition: WorkerEntryDefinition): void`** y **`postWorkerMessage(message, transfer?)`** (ADR-128) — el **esqueleto del `worker/entry.ts` de un motor**, en `@anonly/shared`. Instala el ciclo de vida completo del entry-point: `WORKER_ID` con sufijo aleatorio, el `Map<signalId, AbortController>`, el guard de `jobType`, el mapeo de un `RUN` a `COMPLETED` / `CANCELLED` / `FAILED` (con `err.serialize()` si es `EngineError`, y envuelto en `InvalidInputError` conservando el mensaje si no lo es), la limpieza del `Map`, el switch `INIT`/`RUN`/`CANCEL`/`DISPOSE` y el `READY` eager. Los puntos de variación viajan en la `definition`: `applyConfig` (que **puede devolver una promesa**, y entonces el `READY` espera a que resuelva — el caso de `pdf-engine`, que espera a su `engine.init()`), `run(payload, ctx)`, `onCancel` (trabajo extra al cancelar, además de abortar — `export-engine` descarta ahí su PDF parcial), `ready` (una promesa que el `READY` **eager** espera, para `pdf-engine`, que no puede declararse listo antes que su motor), `dispose`, `transferablesOf` y las `capabilities`. `ctx` da `abortSignal`, `jobId`, `progress()` y `jobType`. **`extraJobTypes?: ReadonlyArray<WorkerJobType>`** (precisión del 2026-12-13, ADR-240 §2 y ADR-243 §3): los trabajos que el worker acepta además del suyo; el guard de `jobType` admite el propio y esos, y `run` distingue cuál llegó por `ctx.jobType`. Hoy lo usa solo el pool `convert`, con `decrypt-office`, `convert-office` y `align-docx` además de `convert-image`. `postWorkerMessage` es la válvula para lo que vive **fuera** del ciclo de un job —hoy solo el puente de `EVENT`/`LOG` de `pdf-engine`—. **Este módulo no importa nada de Web Workers**: toca `self` dentro del cuerpo de las funciones, nunca a nivel de módulo, así que importarlo desde el hilo principal no ejecuta nada. Estaba escrito cinco veces y ya había divergido (la firma de `post()` no era la misma en los cinco).

> **`rectsOverlap(a: BoundingBox, b: BoundingBox): boolean`** (ADR-127) — predicado puro de `@anonly/shared`: `true` cuando los dos rectángulos comparten **área**. **Estricto** (tocarse por el borde exacto no cuenta, mismo criterio que `sharesVerticalBand`) y **un rectángulo sin área no se solapa con nada**. Estaba escrito dos veces —`intersects`, privada de `words-in-rect.ts`, y `overlapsBbox` en el kernel de `render-engine`—, con la misma AABB y solo una de las dos con la guarda de área cero; llega acá por el mismo camino y con el mismo argumento que `sharesVerticalBand` y `normalizeForComparison` (ADR-061 §2 errata). **No reemplaza a `sharesVerticalBand`**, que mira solo el eje Y: son dos preguntas distintas y tienen que poder responder distinto (ADR-127 §3). Tampoco a los ratios de solapamiento de `grouping-engine` y `pdf-engine`, que comparten la aritmética pero son **reglas de negocio distintas** (denominadores distintos, calibrados por separado).

> **`normalizeForComparison(value: string): string`** (ADR-061 §2, errata) — función pura de `@anonly/shared`: NFC, minúsculas, sin diacríticos (marcas combinantes `U+0300`–`U+036F` sobre la forma NFD), `trim` y colapso de espacios repetidos. Es la normalización de comparación de **texto libre** —nombres, direcciones—, distinta de los `normalizer` por tipo de dato de `RegexPattern` (`stripDots`, `stripDashes`), que asumen un formato estructurado. La usan `grouping-engine` (claves del léxico de género, ADR-060 §4: el build script y el lookup de runtime tienen que coincidir) y `regex-engine` (`findLiteral`). Incluye `trim` y colapso **a propósito**: es lo que hace que los dos consumidores la usen tal cual, sin wrapper. **Ya no produce el `normalizedValue` de las ocurrencias manuales** — eso pasó a `normalizeEntityValue` (ADR-115 §1).

> **`normalizeEntityValue(value: string): string`** (ADR-115 §1) — función pura de `@anonly/shared`: `normalizeForComparison` **más el recorte de todo lo que no sea letra ni dígito en los bordes** (`/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu`). Es la normalización de **`Occurrence.normalizedValue`**, o sea la clave con la que `grouping-engine` agrupa. Existe separada de `normalizeForComparison` porque ésa es además la del léxico de género, donde build y runtime tienen que coincidir carácter a carácter (ADR-060 §4) y el recorte no aporta nada. Solo los **bordes**: `A.C.` → `a.c`, `Empresa S.A.` → `empresa s.a`, un CUIT con guiones queda intacto. Sin el recorte, el mismo apellido llega con la puntuación que le tocó al lado —`SUAREZ,` en un sello, `“SUAREZ,` en una carátula, `Suarez.` al final de una oración— y sale con tres claves que el pase difuso de grouping no junta (0,857 y 0,750 contra un umbral de 0,88): medido, un solo apellido abría cuatro grupos.
>
> **Es la única definición de `normalizedValue`** (ADR-118): `ner-engine` también la usa, en vez de la copia local que tenía. Esa copia no sacaba diacríticos, así que el mismo nombre llegaba con dos claves según qué detector lo encontró — medido, de 108 ocurrencias con diacríticos **23 se partían en dos grupos**, con `muñíz`/`muniz` en 0,600 contra un umbral de 0,88.
>
> **`DEGRADED_FONT_RATIO` es una razón, no un tamaño en píxeles, y eso es deliberado** (ADR-058 §7): el preview y el export renderizan a escalas distintas, así que un piso absoluto haría que discreparan sobre si hay que avisar por el mismo reemplazo. La razón es invariante a la escala — y desde **ADR-086 §2** lo es de forma exacta, no aproximada. El piso de fuente mínima se conserva, pero es un piso de **dibujo** y nunca un criterio de aviso: por eso no entra en el tamaño de referencia contra el que se mide, y por eso escala con el render igual que todo lo demás que se dibuja.
>
> **`synthesize(req: SyntheticRequest): string`** (ADR-072 §2, `SyntheticRequest` en §5) — función pura y determinista de `@anonly/shared` que produce el `replacementValue` del modo `synthetic`. Su único caller de producción es `grouping-engine` (`computeReplacementValue`); **`export-engine` no la usa**, pese a lo que decía `Grouping_Engine.md` §"`replacementValue` por modo" antes de ADR-072.
>
> **Determinismo, con precisión** (ADR-072 §1 y §5): mismo `(type, groupId, seed)` ⇒ mismo valor, **y cambiar `indexInType` no cambia nada** en los tipos que sortean. Eso es lo que hace que renumerar (ADR-028), agregar una entidad a mano (ADR-061) o fusionar no muevan un valor sintético ya emitido. Lo que **no** garantiza es reproducir un export entre sesiones: el `seed` es un `crypto.randomUUID()` por sesión y no hay forma de fijarlo, por decisión de ADR-019 §5 — la política es decorrelacionar sesiones, no reproducirlas.
>
> **La semilla nunca deriva del valor real** (ADR-072 §6). Sembrar con el `canonicalValue` daría determinismo entre corridas y convertiría al sintetizador en un oráculo de confirmación real→falso para quien tenga el seed. `groupId` es un UUID sin relación con el contenido.

---

## 7. Tipos de transporte binario (`Transferable`, `EncodedPageImage`)

Wrapper para `ArrayBuffer` que se transfiere (zero-copy) al cruzar boundary de worker. Solo se puede consumir una vez.

```ts
export interface Transferable<T extends ArrayBuffer | ImageData> {
  readonly buffer: T;
  consume(): T;   // lanza si ya fue consumido
}
```

Imagen de página codificada (PNG/JPEG), lista para `embedPng`/`embedJpg` de pdf-lib. Definida originalmente en `export-engine` (ADR-032 §1) y promovida a `@anonly/shared` al aparecer el segundo consumidor: Render la produce (`RenderPageOutput.encoded`), Export la consume (`RenderPageProvider.renderFull`), el Orchestrator la transporta (ADR-034 §3).

```ts
export interface EncodedPageImage {
  readonly bytes: ArrayBuffer;     // imagen codificada (PNG o JPEG)
  readonly format: "png" | "jpeg";
  readonly widthPx: number;
  readonly heightPx: number;
}
```

### 7.1 Payload del job `ocr-page`

> **Traído acá por ADR-158 §2.** Este tipo se exportaba desde `@anonly/shared` sin estar declarado en este documento, contra §10 regla 1 — el mismo hueco que ADR-072 §2 corrigió para `synthesize`. Entra ahora porque ADR-158 lo cambia, y un cambio de contrato no se puede auditar sobre un tipo que el contrato no declara.

Lo que cruza el `postMessage` hacia el OcrWorker por cada página. **Lleva la imagen codificada, no píxeles crudos**:

```ts
export interface OcrPagePayload {
  readonly documentId: string;
  readonly pageIndex: number;
  // ADR-158 §2. Antes: `imageData: ImageData` (~35 MB por A4 a 300 dpi).
  // El consumidor final —tesseract.js— no acepta píxeles en ningún formato:
  // su `loadImage` convierte toda entrada a bytes de imagen codificada. Se
  // mandaba crudo, se reconstruía un canvas del otro lado, y se encodeaba
  // igual. Ahora el encode ocurre una sola vez, donde el canvas ya existe
  // (`RenderEngine.rasterizePage`, `Render_Engine.md` §6).
  readonly image: EncodedPageImage;   // format: "png" (sin pérdida)
  readonly orientation: OcrOrientation; // ADR-164: requerido; validado, nunca inferido por LSTM
  readonly dpi: number;
  readonly languages: ReadonlyArray<string>;
  // ADR-190 §2 paso 4 y §5: factor con el que el kernel agranda la imagen
  // decodificada antes de reconocer. Default 1. upscale = 1 vale con cualquier
  // dpi; si upscale > 1, además upscale ≤ 300/dpi. No finito o fuera de
  // rango → InvalidInputError.
  // Las coordenadas se convierten con dpi × upscale (el bbox sigue en puntos).
  readonly upscale?: number;
  // ADR-264: con las palabras que ya se leyeron, el job no repite la pasada
  // principal: lee solo la tinta que quedó afuera (el texto muy claro y el que
  // va de costado) y devuelve las mismas palabras más las nuevas. Una palabra
  // con confianza menor a 0.6 se va si una nueva le tapa la mitad o más. La confianza del
  // resultado no se usa. No se combina con upscale.
  readonly known?: ReadonlyArray<Word>;
  // ADR-265: el job lee solo un recorte de la hoja, el que tiene más letras.
  // Sirve para comparar un ángulo sin pagar la lectura entera: sus palabras no
  // son las de la hoja. No se combina con upscale ni con known.
  readonly sample?: true;
}
```

**Se clona, no se transfiere** (ADR-158 §5): el reintento del pool reusa el buffer (ADR-079), y a unos pocos MB el ahorro de `transferList` no compensa dejarlo *detached* en el segundo intento. Es el mismo criterio de antes, ahora sobre un buffer mucho más chico.

**El presupuesto no sigue al transporte** (ADR-158 §4): `OcrConfig.maxLiveImageBytes` y `OcrPageRequest.estimatedBytes` (`OCR_Engine.md` §6) siguen midiendo el tamaño **decodificado** —`widthPx × heightPx × 4`—, porque eso es lo que el worker materializa. Estimar el PNG aflojaría el presupuesto de ADR-143 entre diez y treinta veces sin que nadie lo hubiera decidido.

---

### 7.2 Orientación compartida de OCR (ADR-164)

```ts
export type OcrOrientation = 0 | 90 | 180 | 270;

export interface OcrOrientationPayload {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly image: EncodedPageImage;
  readonly languages: ReadonlyArray<string>; // contexto del error; carga solo osd
  readonly timeoutMs: number; // config efectiva timeouts["ocr-orient"]
}

export interface OcrOrientationResult {
  readonly orientation: OcrOrientation;
  // ADR-190 §3: fracción de píxeles presentes (predicado de ADR-162) sobre la
  // imagen reducida del OSD, en [0, 1]. La página tiene tinta si
  // inkRatio ≥ INK_PRESENT_RATIO (0.002).
  readonly inkRatio: number;
  // ADR-190, enmienda 2026-09-28: true solo si el OSD detectó un ángulo
  // válido con confianza ≥ 1; false si orientation=0 es fallback.
  readonly osdHadVerdict: boolean;
  // ADR-268: parte de la hoja más oscura que el papel, en [0, 1], sobre la
  // misma imagen. Ausente si no se pudo medir: no habilita nada.
  readonly darkRatio?: number;
  // ADR-269: seguridad del OSD, sin tope. Solo si osdHadVerdict.
  readonly confidence?: number;
}
```

`ocr-orient` recibe PNG clonado y devuelve `OcrOrientationResult`; el motor
valida su forma en runtime. La correlación usa jobId por intento, también si
varias regiones comparten pageIndex. La orientación es el giro horario de
corrección (ADR-090/119), no el giro original de la imagen.
`OcrPagePayload.orientation` se hace requerido; `OcrPageInput` público no cambia.
El LSTM rechaza ángulo ausente/inválido: no crea OSD ni asume 0 como fallback.
Cada instancia de Core posee un servicio OSD independiente, serial, con creación
perezosa y liberación de etapa. Los detalles del transporte, timeout y ciclo de
vida están en ADR-164 §2/§3 y OCR_Engine §6/§13. No hay eventos ni errores nuevos.

---

## 8. Tipos de payload de eventos (`EventPayloadMap`)

**Transporte ADR-204:** `RenderPagePayload` (definición canónica en
`architecture/03_Data_Model.md` §18) y `RenderPageInput` (Render §6) ganan
`readonly interactionRevision?: number`; entero no negativo, ausente equivale
a 0 para callers directos. `PreviewInteractionGeometry` es el tipo de §5.1.
El worker devuelve ese mapa en su resultado de preview anonimizado; el
decoder, output y cache de Render lo transportan sin reconstruirlo.

> **Nota técnica**: la forma canónica es **interfaces individuales exportadas + un type map (`EventPayloadMap`)**, no un `namespace`. Un `namespace EventPayloads` con indexed access (`EventPayloads.Foo` o `EventPayloads[E]`) importado con `import type` no es compatible con `verbatimModuleSyntax` (Code_Standards.md §2): el compilador no puede garantizar en runtime que el namespace exporta solo tipos. Interfaces top-level + type map logran el mismo resultado (un tipo por evento, indexable por `EngineEvents`) sin ese problema. El **contenido** de cada payload es idéntico al que tendría dentro del namespace; solo cambia el empaquetado.

```ts
// Pipeline
export interface DocumentImported { readonly documentId: string; readonly name: string; readonly sizeBytes: number; }
export interface PipelineStageChanged { readonly documentId: string; readonly stage: PipelineStage; readonly progress: number; }
export interface PipelineProgress { readonly documentId: string; readonly stage: PipelineStage; readonly current: number; readonly total: number; }
export interface PipelineReady { readonly documentId: string; readonly groupCount: number; readonly conflictCount: number; }
export interface PipelineCancelled { readonly documentId: string; readonly reason: string; }
export interface PipelineFailed { readonly documentId: string; readonly error: SerializedEngineError; }
export interface CancelRequested { readonly documentId: string; readonly jobId?: string; }

// PDF
export interface PageParsed { readonly documentId: string; readonly pageIndex: number; readonly wordCount: number; readonly requiresOCR: boolean; }
export interface DocumentParsed { readonly documentId: string; readonly pageCount: number; readonly textlessPages: ReadonlyArray<number>; readonly sourceKind: "text" | "scanned" | "mixed"; readonly sourceFormat: SourceFormat; } // sourceFormat: ADR-238 §3
export interface PdfPasswordRequired { readonly documentId: string; }
export interface PdfInvalid { readonly documentId: string; readonly reason: string; }
export interface ConversionPageFinished { readonly documentId: string; readonly pageIndex: number; readonly pageCount: number; } // ADR-239 §2
export interface OfficePasswordRequired { readonly documentId: string; readonly incorrect: boolean; } // ADR-242 §3: incorrect es true si llegó una contraseña y no es la correcta

// OCR
export interface OcrStarted { readonly documentId: string; readonly pagesToProcess: ReadonlyArray<number>; readonly modelLoading?: boolean; }
export interface OcrPageFinished { readonly documentId: string; readonly pageIndex: number; readonly wordCount: number; readonly confidence: number; readonly unreadableInk?: true; } // unreadableInk (ADR-190 §4): una página entera con tinta terminó sin lectura fiable; ausente ≡ false
export interface OcrFinished { readonly documentId: string; readonly durationMs: number; readonly modelDownloaded?: boolean; }
export interface OcrPageFailed { readonly documentId: string; readonly pageIndex: number; readonly error: SerializedEngineError; }

// Detectores
export interface EntityFound { readonly documentId: string; readonly occurrence: Occurrence; }
export interface RegexFinished {
  readonly documentId: string;
  readonly occurrenceCount: number;
  readonly durationMs: number;
  // ADR-220 §6: formatos que no se aplicaron en alguna página (un fallo del
  // recorrido, o una definición inválida al init: figura con todas las
  // páginas). Ausente ≡ ninguno, misma convención que unreadableInk (ADR-190 §4).
  // Nunca lleva texto del documento.
  readonly skippedFormats?: ReadonlyArray<{ readonly formatId: string; readonly pageIndices: ReadonlyArray<number> }>;
}
export interface NerStarted { readonly documentId: string; readonly pageCount: number; readonly modelId: string; readonly modelLoading?: boolean; }
export interface NerModelLoading { readonly modelId: string; readonly progress: number; }
export interface NerModelReady { readonly modelId: string; }
export interface NerPageFinished { readonly documentId: string; readonly pageIndex: number; readonly occurrenceCount: number; }
export interface NerFinished { readonly documentId: string; readonly occurrenceCount: number; readonly durationMs: number; }

// Grouping
export interface EntityGroupCreated { readonly documentId: string; readonly group: EntityGroup; }
export interface EntityGroupUpdated { readonly documentId: string; readonly group: EntityGroup; readonly changes: ReadonlyArray<keyof EntityGroup>; }
export interface EntityGroupRemoved { readonly documentId: string; readonly groupId: string; }
export interface GroupReplacementChanged { readonly documentId: string; readonly groupId: string; readonly mode: ReplacementMode; readonly value: string; }
export interface GroupToggled { readonly documentId: string; readonly groupId: string; readonly enabled: boolean; }
export interface ConflictDetected { readonly documentId: string; readonly conflict: Conflict; }
export interface ConflictResolved { readonly documentId: string; readonly conflictId: string; readonly entityType: EntityTypeId; } // ADR-083 §3 (antes: mode); EntityTypeId por ADR-219 §1
export interface GroupingFinished { readonly documentId: string; readonly groupCount: number; readonly conflictCount: number; readonly durationMs: number; }

// Render
export interface PreviewUpdated {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  readonly canvasBlobUrl: string;
  /** ADR-204: ausente significa geometría desconocida; no un mapa vacío. */
  readonly interactionGeometry?: PreviewInteractionGeometry;
  // ADR-062 §1: las anotaciones `Degraded` (ADR-058 §7) que el kernel detectó
  // en ESTE render de ESTA página. Es el único camino por el que el veredicto
  // de legibilidad sale de `render-engine`.
  //
  // ADR-062 §2 — **ausente ≡ vacío**: las dos formas significan "esta página,
  // ahora mismo, no tiene ningún reemplazo degradado". El consumidor lee
  // `degraded ?? []` y no las distingue nunca. La ausencia NO significa "no
  // sé": interpretarla así deja marcas viejas encendidas.
  //
  // ADR-062 §3 — el consumidor **reemplaza** el veredicto de esa página (no
  // acumula) y **descarta los eventos con `kind: "original"`**, que emiten el
  // array vacío por construcción y borrarían el veredicto del panel
  // anonimizado de la misma página.
  readonly degraded?: ReadonlyArray<Annotation>;
}
export interface PreviewPageFailed { readonly documentId: string; readonly pageIndex: number; readonly error: SerializedEngineError; }
export interface RenderRequested {
  readonly documentId: string;
  readonly pageIndices: ReadonlyArray<number>;
  readonly mode: "preview" | "full";
  // ADR-056 §1: panel que pide el render. REQUERIDO — el motor renderiza solo
  // ese lado, nunca los dos. Lo determina el panel emisor (un PdfViewer por
  // kind), NUNCA el toggle de sincronización de scroll (ADR-056 §2).
  readonly kind: "original" | "anonymized";
  // ADR-037 §1: escala absoluta pdfjs (1.0 = 72 DPI), misma semántica que
  // RenderPageInput.scale (Render_Engine.md §6). Ausente → previewScale/fullScale
  // según mode. Rango válido: 0 < scale ≤ MAX_RENDER_SCALE.
  readonly scale?: number;
}
export interface RenderFinished { readonly documentId: string; readonly pageIndices: ReadonlyArray<number>; readonly durationMs: number; }
export interface RenderFailed { readonly documentId: string; readonly error: SerializedEngineError; }

// Export
export interface ExportRequested { readonly documentId: string; readonly options: ExportOptions; }
export interface ExportStarted { readonly documentId: string; }
export interface ExportProgress { readonly documentId: string; readonly current: number; readonly total: number; }
export interface ExportFinished { readonly documentId: string; readonly blobUrl: string; readonly sizeBytes: number; readonly durationMs: number; readonly output: ExportOutput; readonly pdfA: boolean; } // output y pdfA: ADR-238 §5
export interface ExportFailed { readonly documentId: string; readonly error: SerializedEngineError; }

// Workers
export interface WorkerJobDispatched { readonly jobId: string; readonly workerId: string; readonly type: WorkerJobType; }
export interface WorkerJobCompleted { readonly jobId: string; readonly result: unknown; }
export interface WorkerJobFailed { readonly jobId: string; readonly error: SerializedEngineError; }
export interface WorkerJobCancelled { readonly jobId: string; readonly signalId: string; }
export interface WorkerJobTimeout { readonly jobId: string; readonly timeoutMs: number; }
export interface WorkerPoolSaturated { readonly type: WorkerJobType; readonly queueLength: number; }

// UI inputs
export interface GroupUpdateRequested {
  readonly documentId: string;
  readonly groupId: string;
  // ADR-069 §4: personGender no sale de un Pick de EntityGroup porque su tercer
  // estado ("neutral") no existe como valor almacenado — borra el campo. Sobre
  // un grupo de type distinto de Person se ignora con warn.
  // ADR-082 §1: `type` corrige una clasificación equivocada del detector.
  readonly patch: Partial<Pick<EntityGroup, "type" | "replacementMode" | "replacementValue" | "enabled" | "canonicalValue">>
    & { readonly personGender?: PersonGenderChoice };
}
export interface GroupMergeRequested { readonly documentId: string; readonly sourceGroupId: string; readonly targetGroupId: string; }
export interface GroupSplitRequested { readonly documentId: string; readonly groupId: string; readonly occurrenceIds: ReadonlyArray<string>; }
// ADR-171 §1: el usuario elimina la entidad. Grouping la quita, emite
// ENTITY_GROUP_REMOVED y suprime sus valores para que un re-análisis no la traiga.
export interface GroupRemoveRequested { readonly documentId: string; readonly groupId: string; }
export interface RuleCreated { readonly documentId: string; readonly rule: Rule; }
export interface RuleUpdated { readonly documentId: string; readonly ruleId: string; readonly patch: Partial<Rule>; }
export interface RuleDeleted { readonly documentId: string; readonly ruleId: string; }
export interface ConflictResolveRequested {
  readonly documentId: string;
  readonly conflictId: string;
  readonly entityType?: EntityTypeId;            // ADR-083 §1: el usuario elige el TIPO; ausente = default (mayor confidence; entre dos de Regex, ADR-222 §3). EntityTypeId por ADR-219 §1
  // ADR-174 §3: solo en conflictos con `heldManual`. "manual" agrupa la ocurrencia
  // manual retenida; "detected" la descarta. Ausente = "detected". En un conflicto
  // sin heldManual -> GroupingInvalidPatchError (rechazo con warn).
  readonly winner?: "manual" | "detected";
}
export interface DocumentClosed { readonly documentId: string; }

// Type map: EngineEvents → payload type. Reemplaza al namespace EventPayloads;
// permite EventPayloadMap[E] en IEventBus (§3.2) siendo compatible con
// verbatimModuleSyntax + import type.
export type EventPayloadMap = {
  [EngineEvents.DOCUMENT_IMPORTED]: DocumentImported;
  [EngineEvents.PIPELINE_STAGE_CHANGED]: PipelineStageChanged;
  [EngineEvents.PIPELINE_PROGRESS]: PipelineProgress;
  [EngineEvents.PIPELINE_READY]: PipelineReady;
  [EngineEvents.PIPELINE_CANCELLED]: PipelineCancelled;
  [EngineEvents.PIPELINE_FAILED]: PipelineFailed;
  [EngineEvents.CANCEL_REQUESTED]: CancelRequested;
  [EngineEvents.PAGE_PARSED]: PageParsed;
  [EngineEvents.DOCUMENT_PARSED]: DocumentParsed;
  [EngineEvents.PDF_PASSWORD_REQUIRED]: PdfPasswordRequired;
  [EngineEvents.PDF_INVALID]: PdfInvalid;
  [EngineEvents.CONVERSION_PAGE_FINISHED]: ConversionPageFinished; // ADR-239 §2
  [EngineEvents.OFFICE_PASSWORD_REQUIRED]: OfficePasswordRequired; // ADR-242 §3
  [EngineEvents.OCR_STARTED]: OcrStarted;
  [EngineEvents.OCR_PAGE_FINISHED]: OcrPageFinished;
  [EngineEvents.OCR_FINISHED]: OcrFinished;
  [EngineEvents.OCR_PAGE_FAILED]: OcrPageFailed;
  [EngineEvents.ENTITY_FOUND]: EntityFound;
  [EngineEvents.REGEX_FINISHED]: RegexFinished;
  [EngineEvents.NER_STARTED]: NerStarted;
  [EngineEvents.NER_MODEL_LOADING]: NerModelLoading;
  [EngineEvents.NER_MODEL_READY]: NerModelReady;
  [EngineEvents.NER_PAGE_FINISHED]: NerPageFinished;
  [EngineEvents.NER_FINISHED]: NerFinished;
  [EngineEvents.ENTITY_GROUP_CREATED]: EntityGroupCreated;
  [EngineEvents.ENTITY_GROUP_UPDATED]: EntityGroupUpdated;
  [EngineEvents.ENTITY_GROUP_REMOVED]: EntityGroupRemoved;
  [EngineEvents.GROUP_REPLACEMENT_CHANGED]: GroupReplacementChanged;
  [EngineEvents.GROUP_TOGGLED]: GroupToggled;
  [EngineEvents.CONFLICT_DETECTED]: ConflictDetected;
  [EngineEvents.CONFLICT_RESOLVED]: ConflictResolved;
  [EngineEvents.GROUPING_FINISHED]: GroupingFinished;
  [EngineEvents.PREVIEW_UPDATED]: PreviewUpdated;
  [EngineEvents.PREVIEW_PAGE_FAILED]: PreviewPageFailed;
  [EngineEvents.RENDER_REQUESTED]: RenderRequested;
  [EngineEvents.RENDER_FINISHED]: RenderFinished;
  [EngineEvents.RENDER_FAILED]: RenderFailed;
  [EngineEvents.EXPORT_REQUESTED]: ExportRequested;
  [EngineEvents.EXPORT_STARTED]: ExportStarted;
  [EngineEvents.EXPORT_PROGRESS]: ExportProgress;
  [EngineEvents.EXPORT_FINISHED]: ExportFinished;
  [EngineEvents.EXPORT_FAILED]: ExportFailed;
  [EngineEvents.WORKER_JOB_DISPATCHED]: WorkerJobDispatched;
  [EngineEvents.WORKER_JOB_COMPLETED]: WorkerJobCompleted;
  [EngineEvents.WORKER_JOB_FAILED]: WorkerJobFailed;
  [EngineEvents.WORKER_JOB_CANCELLED]: WorkerJobCancelled;
  [EngineEvents.WORKER_JOB_TIMEOUT]: WorkerJobTimeout;
  [EngineEvents.WORKER_POOL_SATURATED]: WorkerPoolSaturated;
  [EngineEvents.GROUP_UPDATE_REQUESTED]: GroupUpdateRequested;
  [EngineEvents.GROUP_MERGE_REQUESTED]: GroupMergeRequested;
  [EngineEvents.GROUP_SPLIT_REQUESTED]: GroupSplitRequested;
  [EngineEvents.GROUP_REMOVE_REQUESTED]: GroupRemoveRequested;
  [EngineEvents.RULE_CREATED]: RuleCreated;
  [EngineEvents.RULE_UPDATED]: RuleUpdated;
  [EngineEvents.RULE_DELETED]: RuleDeleted;
  [EngineEvents.CONFLICT_RESOLVE_REQUESTED]: ConflictResolveRequested;
  [EngineEvents.DOCUMENT_CLOSED]: DocumentClosed;
};
```

> Los tipos `Occurrence`, `EntityGroup`, `Conflict`, `Rule`, `ExportOptions`, etc. están definidos en `03_Data_Model.md`. Estas interfaces los referencian sin redefinirlos.

### 8.1 `PipelineError`

Referenciado por `PipelineState.errors` (`03_Data_Model.md` §17):

```ts
export interface PipelineError {
  readonly stage: PipelineStage;
  readonly code: string;
  readonly message: string;
  readonly documentId: string;
}
```

---

## 9. Glosario

| Término | Significado |
|---|---|
| **Core** | `packages/anonymization-core`, todo el código de anonimización. |
| **Cliente** | App que consume el Core (MVP: `apps/react-client`). |
| **Motor / Engine** | Paquete del Core que implementa una etapa del pipeline. |
| **Orchestrator** | Componente del host que secuencia etapas y dispatcha jobs a pools. |
| **Pool** | Conjunto de Web Workers del mismo tipo, con cola prioritaria. |
| **Job** | Unidad de trabajo enviado a un Worker. |
| **Grupo / EntityGroup** | Unidad central de UI y reemplazo. Agrupa ocurrencias del mismo valor. |
| **Ocurrencia / Occurrence** | Detección cruda (interna, no expuesta a la UI). |
| **Placeholder** | Modo de reemplazo `[<TYPE> <NN>]`. |
| **Modo de reemplazo** | `mask \| synthetic \| placeholder \| redact`. |
| **Sanitización** | Proceso de limpiar metadata sensible y reconstruir el PDF. |
| **CANAL** | Subscripción del bus (`pipeline`, `ui`, `pdf`, etc.). |
| **Transferable** | Buffer que se transfiere zero-copy al worker. |
| **Snapshot** | Imagen renderizada de una página (original o anonimizada). |
| **First paint** | Tiempo hasta ver la primera página renderizada. |
| **Ready** | Estado del pipeline cuando grouping terminó y el usuario puede editar. |
| **Tipo propio** | Tipo de entidad que crea el usuario (`UserEntityTypeId`). Guardado si se creó desde inicio; del documento si se creó con uno abierto (ADR-219). |
| **Formato** | La forma de un texto que se reconoce como un tipo. Base (del catálogo) o propio (`FormatDefinition`, del generador) (ADR-220). |
| **Catálogo** | Los formatos base de un país, más los universales. Hay uno activo (ADR-221). |

---

## 10. Reglas para nuevos tipos

1. Todo tipo público se agrega primero aquí (en `Contracts.md` y en `shared/src/types.ts`).
2. Todo `EngineErrorCode` nuevo se agrega al enum aquí y al spec del motor.
3. Todo `EngineEvents` nuevo se agrega al enum aquí, a su interfaz de payload y al `EventPayloadMap`, y a `04_Event_System.md`.
4. Ningún tipo puede referenciar tipos de librerías externas (pdfjs, tesseract, onnx). Se definen wrappers propios.
5. Todo tipo es inmutable (`readonly`, `ReadonlyArray`).

---

## 11. Referencias

- `03_Data_Model.md` — definiciones semánticas de los modelos.
- `04_Event_System.md` — tabla exhaustiva de eventos.
- `ai/Module_Specification_Template.md` — cómo se usa este archivo desde un spec.
- `ai/Code_Standards.md` — reglas de TS estricto.
