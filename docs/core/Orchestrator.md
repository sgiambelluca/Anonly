<!-- CONTEXT: scope=orchestrator | dependencias=adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,adr/ADR-225-Un-Tipo-Del-Documento-Se-Edita-Se-Borra-Y-Se-Guarda.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-223-Los-Formatos-Se-Configuran-Desde-Inicio-Y-Viajan-En-Un-Archivo.md,adr/ADR-191-Lo-Que-Muestra-La-Vista-Previa-Es-Lo-Que-Se-Exporta.md,adr/ADR-189-El-Preview-Se-Redibuja-A-La-Escala-Que-Se-Ve.md,adr/ADR-145-El-Deposito-No-Expulsa-Lo-Que-Acaba-De-Guardar.md,core/Contracts.md,architecture/03_Data_Model.md,architecture/04_Event_System.md,architecture/05_Worker_Architecture.md,architecture/06_Pipeline.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-013-PDF-Engine-Hito2-Inline.md,adr/ADR-014-OCR-PDF-Fusion-Orchestrator.md,adr/ADR-015-UI-Channel-Canonical.md,adr/ADR-030-RenderEngine-LoadDocument.md,adr/ADR-031-RenderFailed-ErrorCode-Erratas-Render.md,adr/ADR-032-Export-EncodedPageImage-Requested-Warning.md,adr/ADR-034-Auditoria-Pre-Hito9-Orchestrator.md,adr/ADR-035-Hito9-Pools-InProcess-Retryable.md,adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md,adr/ADR-041-FuseOcrPage-Funcion-Pura-Sin-Estado-Retenido.md,adr/ADR-044-Preview-Grupos-Mediacion-Orchestrator.md,adr/ADR-049-Errores-Cruzando-Worker-Discriminacion-Por-Code.md,adr/ADR-065-OCR-Por-Region.md,adr/ADR-143-Las-Imagenes-De-OCR-Se-Producen-Cuando-Hay-Lugar.md,adr/ADR-151-La-Primera-Pagina-Ya-Esta-Dibujada-Cuando-Se-Abre-El-Panel.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-167-El-Modelo-De-NER-Se-Libera-A-Los-15-s-De-Inactividad.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-172-Deshacer-Y-Rehacer-Exactos.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-175-Un-Choque-Manual-No-Queda-Colgado.md,adr/ADR-176-Un-Choque-Pendiente-Bloquea-El-Export.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md,adr/ADR-233-Una-Variante-Puede-Tener-Nombre.md | audiencia=IA-implementador | fase=10 (Hito 9 cerrado; transporte de workers Hito 10, ADR-036; método `reanalyze` Hito 10, ADR-038; fusión OCR→PDF como función pura host-side, ADR-041; mediación de grupos→Render para el preview, ADR-044; discriminación de errores por `code` a través del boundary de Worker, ADR-049; §2/§13/§15 en fase 10.8: enrutar las dos formas de OCR —textlessPages vs ocrRegions, disjuntos—, progreso de etapa textlessPages.length + ocrRegions.length, retención de ocrRegions por documento y reanalyze sobre la unión, ADR-065, casos 1/5/20/28/29, item 23); fase 10.9: §14/§15 ítem 22c — `selectLineWords` evalúa por fragmento y no por envolvente, ADR-074 §8; fase 11: §2/§13/§15 por ADR-143 — la etapa OCR arma descriptores y produce bajo demanda en vez de rasterizar todo el documento por adelantado; fase 11: §13 caso 32/§14/§15 ítem 26 por ADR-151 — la página 1 se precalienta al llegar a Ready (fase 12.5: `addManualEntity` llama a `grouping.liftRemoval` antes de `reopenSession` y la re-aplicación de literales no —ADR-171 §4, §13 caso 38—; fase 12.5: `createEditCheckpoint`/`restoreEditCheckpoint`/`discardEditCheckpoints` coordinan Grouping y los literales manuales retenidos, y `reanalyze` los descarta —ADR-172, §13 casos 39-40—) -->

# Orchestrator — Spec del Componente Host

> Secuencia las etapas del pipeline, invoca los motores, gestiona los pools de workers y la cancelación, y expone el façade público del Core (`createCore` / `IAnonymizationCore`). Es la **composition root**: el único código del Core autorizado a importar motores.

**Componente**: Orchestrator + façade `@anonly/anonymization-core` (no es un motor: **no tiene `EngineId`** y no implementa `IEngine`; este spec adapta la plantilla de 15 secciones de `ai/Module_Specification_Template.md` a un componente host)
**Ubicación**: `packages/anonymization-core/src/`
**Versión del spec**: 1.23.0
**Última actualización**: 2026-12-25

> **Nota (v1.23.0, ADR-279, 2026-12-25 — lo que no se pudo analizar)**: `getDocumentOverview` dice qué páginas quedaron sin leer o sin buscar nombres, y `reanalyze({ retryIncomplete: true })` reintenta solo esas. Casos 71 a 74.

> **Nota (v1.22.0, ADR-277, 2026-12-25 — una exportación que falla y un análisis cortado)**: toda exportación que falla devuelve el documento a su etapa y emite un solo `EXPORT_FAILED`, también si falló la preparación. `addManualEntity` acepta `Ready` y `Done`, y rechaza `Failed`. Casos 24 y 68 a 70.

> **Nota (v1.21.3, 2026-12-24 — revisión de la 1.3)**: un export cancelado nunca deja resultado (caso 9), y se escriben la pausa (caso 66, ADR-255) y la vista que se suspende mientras se restaura (caso 67, ADR-253).

> **Nota (v1.21.0, ADR-249, 2026-12-17 — el resumen del documento para la interfaz)**: `IPipelineOrchestrator` gana `getDocumentOverview(documentId)`, que devuelve lo que la UI necesita del `Document` retenido sin las palabras. Ver §6, §14 y el ítem 48 de §15.

> **Nota (v1.20.0, ADR-243 §10.2 y ADR-245 §1, 2026-12-11 — enmiendas al cerrar la interfaz)**: con un Word, `convert-office` devuelve además `docxFigureText`, y el Orchestrator pone `Document.figureText: true` cuando es `true` (caso 62). `OcrConfig.readHiddenLayer` pasa a tener default `false` en `mergeConfig`; los casos 56 a 60 no cambian, porque ya cubren las dos posiciones.

> **Nota (v1.19.0, ADR-244 y ADR-245, 2026-12-03 — el PDF con texto y el escaneo con capa invisible)**: al importar, `PdfEngineInput` lleva `readHiddenLayer` desde la config efectiva; una página reconocida con la opción prendida sale en `textlessPages` y va al OCR como cualquier escaneo. `ReanalyzeConfigPatch.ocr` gana `readHiddenLayer`: cambiarla pasa las páginas reconocidas de un estado al otro con `applyHiddenLayerOption` y vuelve a detectar solo en ellas, con OCR si la opción se prende. En el export con `output: "pdf-text"`, el `RenderPageProvider` gana `renderFullWithText`, sobre `renderPage` con `visibilityWords`, y el input lleva `exportedPdfReader`, sobre `PdfEngine.readExportedText`. Un `EXPORT_FAILED` con `EXPORT_PDF_TEXT_VERIFY_FAILED` devuelve el documento a su etapa, como el Word limpio. Ver §2, §6, §8, §13 casos 56 a 61, §14 y §15 ítems 41 y 42.

> **Nota (v1.18.0, ADR-240, ADR-242 y ADR-243, 2026-11-24 — Office, Office cifrado y Word limpio)**: en `Importing`, un Office pasa por `convert-office`, y uno cifrado antes por `decrypt-office`, con `retryWithPassword` para los dos formatos y la contraseña de Office sin retener. Con un Word, el pool `convert` queda vivo hasta `align-docx`, que corre en `Extracting`. Las páginas del texto que LibreOffice no dibuja se suman al final con `origin: "unseen-text"`, el PDF retenido pasa a ser `mergedPdf`, y se retienen el paquete limpio y la alineación para el export con `output: "docx"`. Un Word demasiado grande o una alineación que falla dejan `docxUnavailable`, sin `PIPELINE_FAILED`. Ver §2, §13 casos 4quater a 4sexies y §14.

> **Nota (v1.17.2, ADR-233, 2026-11-21 — una variante puede tener nombre)**: `validateFormatsFile` acepta en cada formato `variantNames` ausente o como lista de textos; cualquier otra cosa es un formato con forma inválida (`schema_invalid`). El largo y el tope los revisa `validateFormat`, y su falla da `format_invalid` (`Regex_Engine.md` v2.1.0). No cambia ningún contrato del Orchestrator. Ver caso 52 y una fila nueva en §14.

> **Nota (v1.17.1, 2026-11-20 — precisiones de F4b, de la auditoría de F4 y del mantenedor)**:
> - El ítem 37 de §15 aclara que la delegación de `renderLegend` en `renderLegendPages` y un `userTypes: []` provisional llegan con el commit de contrato de F4b (`Plan_1.1.md` §7). F4 llena `userTypes`.
> - `getDocumentEntityTypes` sin sesión devuelve `[]`, como `getSessionTypes` (`Grouping_Engine.md` §6). Antes decía que lanzaba, y es delegación pura.
> - El re-render de `updateDocumentEntityType` sale de `ENTITY_GROUP_UPDATED`. Antes decía `GROUP_REPLACEMENT_CHANGED`, que el Orchestrator no escucha (§8).
> - El caso 53 nombra el `CONFLICT_RESOLVED` del agregado a mano que esperaba en un choque (ADR-225 §4, `Grouping_Engine.md` v1.19.1 caso 90).
> - Tres filas nuevas de §14: el caso positivo de 49, ese choque del 53 y el tercer punto del 54.
> - Las funciones puras se reexportan también de `shared` (`isUserEntityType`).
> - Caso 52: una referencia a un país que esta versión no conoce da `version_newer` (ADR-223 §6, precisión del mantenedor). Quedan escritos tres detalles que el spec no fijaba: una raíz que no es objeto da `wrong_kind`, un formato sin su tipo da solo `format_type_missing`, y el `path` de cada issue. Una fila nueva de §14.

> **Nota (v1.17.0, ADR-231, 2026-11-05 — el pool de NER se da de baja al empezar la etapa de OCR)**: `runOcrStage` invoca `this.engines.ner.releaseIdleWorkers()` (`NER_Engine.md` §6, v1.13.0) **antes de despachar la primera página de OCR**. En caliente, el modelo de NER del documento anterior seguía residente 15 s (ADR-167) y el OCR del documento nuevo corría encima: el pico era OCR + NER, cuando en frío es el mayor de los dos. Con la baja, la recarga del modelo cae en `runDetectionStage`, cuando el pool de OCR ya se dio de baja (ADR-157), igual que en frío. Solo actúa cuando hay etapa de OCR: un documento sin páginas OCR ni regiones no llama a `runOcrStage` y no paga ninguna recarga, que es el caso que hizo retirar ADR-166. `reanalyze` hereda la regla al reutilizar `runOcrStage`. La guarda vive en el motor: con trabajo de NER en curso es un no-op. Sin estado, eventos, errores ni configuración nuevos. Ver §13 caso 55, §14, §15 ítem 40. Se escribió como v1.16.0, con el caso 53, el ítem 39 y otro número de ADR, en la branch `perf/pico-memoria`, y se renumeró el 2026-11-19 al integrarse después de la v1.16.0 de la 1.1.

> **Nota (v1.16.0, ADR-225, 2026-11-16 — un tipo del documento se edita, se borra y entra al deshacer)**: `IPipelineOrchestrator` gana `updateDocumentEntityType` y `removeDocumentEntityType`, que delegan en `grouping.updateSessionType` y `grouping.removeSessionType`. Al borrar, el Orchestrator descarta además sus literales manuales retenidos con ese tipo. Los tipos del documento pasan a formar parte de los puntos de restauración: cambia lo que decía la v1.15.0, donde deshacer no los tocaba. Ver §2, §6, los casos 48, 53 y 54, §14 y §15 ítem 39.

> **Nota (v1.15.0, ADR-219, ADR-220 y ADR-223, 2026-10-19 — configuración de detección, tipos del documento y funciones de formatos)**: `createCore` reparte `EngineConfig.detection` (país, formatos y tipos del usuario), con un default que es la detección de la 1.0.2, y descarta con `warn` los tipos propios inválidos. `IPipelineOrchestrator` gana `defineDocumentEntityType` y `getDocumentEntityTypes`, que delegan en Grouping. `addManualEntity` valida el tipo propio. El export recibe los tipos propios y la hoja de referencia se pagina. El façade reexporta las funciones puras de tipos y formatos, e implementa `validateFormatsFile`. Ver §2, §6, casos 47 a 52, §14 y §15 ítems 36 a 38.

> **Nota (v1.14.0, ronda E de la revisión de la branch, 2026-09-30)**: sincroniza el spec con el código y con ADRs ya aceptados, sin cambiar comportamiento público. §6: la firma de `createCore` usa `EngineConfigOverrides` (ADR-039, como `Contracts.md` §3.5), y `reanalyze` admite `Done` (ADR-040, caso 21) y **resuelve** también cuando el pipeline termina en `Failed`: el fallo llega por `PIPELINE_FAILED`, igual que en `importDocument`. §14: nombres exactos para los tests de T-5/ADR-164 y para la limpieza de los depósitos `ocr-words:` de ADR-145 §5; la fila de rasterización pasa al test del productor de ADR-143 §1; la de cancelación apunta al gate de `tests/cancel/`.

> **Nota (v1.12.0, ADR-163, T-6a — DPI efectivo por request)**: `runOcrStage`
> deja de cerrar sobre un único `scale`. Para cada página completa deriva
> `effectiveDpi = min(config.ocr.dpi, page.ocrDpiCap ?? config.ocr.dpi)`; ese
> valor va simultáneamente a `OcrPageRequest.dpi`, a `estimatedBytes` mediante
> `effectiveDpi/72`, y a `rasterizePage` porque el productor calcula
> `request.dpi/72`. Esa pareja inseparable preserva la geometría de ADR-064 y el
> presupuesto de ADR-143. Para regiones OCR, cap ausente o cap mayor al
> configurado, el resultado es bit-idéntico al actual. Como defensa del boundary,
> un cap no numérico, no finito o `<= 0` también se trata como ausente. Sin estado, eventos,
> errores ni configuración nuevos; `reanalyze` hereda la regla al reutilizar
> `runOcrStage`.

> **Nota (v1.11.0, ADR-157, 2026-09-11 — el pool de OCR se da de baja al terminar su etapa)**: `runOcrStage` da de baja los workers vivos de OCR (`this.engines.ocr.releaseIdleWorkers()`, ADR-157 §1bis) en un `finally` que envuelve toda la etapa — corre en los tres caminos terminales: éxito, cancelación y fallo. Reemplaza esperar los 60 s de inactividad de ADR-080, que para este pool llegan tarde: transcurren justo mientras corre la detección (NER) que sigue, que es donde está el pico de memoria (ADR-157 §2). El Orchestrator **no tiene ninguna referencia** al `OcrPool` desde ADR-045 —lo construye `create-core.ts` e inyecta directo en `OcrEngine`—, así que la baja no puede salir de `WorkerPoolManager`/`this.pools` (`getPool("ocr")` construiría un pool nuevo, vacío y desconectado): la expone el propio motor (`OcrEngine.releaseIdleWorkers()`, `OCR_Engine.md` §6). Esa llamada trae su propia guarda (ADR-080/ADR-157 §1ter): si el pool no está ocioso —un job en cancelación todavía en vuelo— no hace nada, y la memoria la libera igual el temporizador de ADR-080 como hasta hoy. `idleDisposeMs` no cambia: sigue gobernando los cinco pools. El pool queda usable después: un `reanalyze` con `ocr.languages` (caso 20) lo reconstruye perezoso y paga la recarga del modelo de Tesseract como costo declarado. NER no entra en este cambio (ADR-157 §4): su pool ya se libera a tiempo con el temporizador existente. Ver §13 caso 33.
>
> **Nota (v1.10.0, ADR-151, 2026-09-10 — la página 1 se precalienta al llegar a Ready)**: `handleGroupingFinished` invoca `renderPage({ pageIndex: 0, kind: "original", mode: "preview" }, ctx)` en el mismo turno en que emite `PIPELINE_READY` — **nunca antes** (un documento que termina `Cancelled` no llega a esta línea, ver el early return de `state.cancelRequested` que corre antes) **ni al cargar el documento** (se tiraría un render si el usuario cancela a mitad del escaneo). Es una invocación directa, mismo patrón que `renderMediatedPreview`: `RenderEngine` la despacha con prioridad de "preview no visible" (`PREVIEW_PRIORITY_NOT_VISIBLE = 20`, `05_Worker_Architecture.md` §6.2), así que nunca compite con un export. Sin `scale` explícito: cae al `previewScale` default, la misma escala con la que el visor pide al montar con zoom 1. Best-effort — un fallo se loguea y **nunca** escala a `PIPELINE_FAILED`, el preview no es motivo para fallar el pipeline — usando la misma señal `mediatedPreviewCtx(documentId)` que ya usa el seed anonimizado de ADR-044 (inmune a `cancelReanalyze`, abortada por `closeDocument`/`dispose`). **No hace falta tocar el visor ni el store**: `bus-bridge.ts` ya escribe todo `PREVIEW_UPDATED` en `viewer.store.previewByPage` haya o no un visor montado, así que el precalentado queda ahí para cuando la UI monte el panel de trabajo (ADR-150, que además hace que el pase espere este preview). Retira el renglón "First preview (página 1, lado original) < 1.5 s desde import" de `07_Performance_Strategy.md` §1 (medía la pantalla de escaneo, no el dibujo — ADR-151 §1 Contexto) y lo reemplaza por dos métricas medibles del producto que existe. Ver §13 caso 32, §14 y §15 ítem 26.

> **Nota (ADR-167, 2026-09-18 — `runDetectionStage` ya no da de baja el pool de NER)**: ADR-166 había agregado, en un `finally` alrededor de la etapa de detección, la llamada `this.engines.ner.releaseIdleWorkers()`, espejo de la baja de OCR de ADR-157. **Se retira**, junto con ese método del motor. T-8 la midió con A/B intercalado en dos sesiones: soltaba ~450 MB durante los primeros ~70 s, pero le trasladaba al documento siguiente **+1,2 s** y **+500-600 MB de pico**, porque la recarga del modelo caía dentro de su propia ventana (`roadmap/mediciones/ner/AB_Intercalado_Medicion.md`). El pool de NER se libera ahora por su propio temporizador, `nerIdleDisposeMs` (default 15 s, `Contracts.md` §6), que vive en el `WorkerPool` y no pasa por el Orchestrator: **el Orchestrator no hace nada con el pool de NER al cerrar la detección**. La asimetría con OCR es deliberada y medida: el minuto de OCR transcurría durante la detección, donde está el pico; el de NER, después de `PIPELINE_READY`. El reinicio del ciclo del modelo tras la baja lo resuelve el motor al enterarse por el pool (`NER_Engine.md` §6, ADR-167 §3), sin participación del Orchestrator. Ver §13 caso 37.

> **Nota (v1.9.0, ADR-143, 2026-09-09 — la etapa OCR deja de rasterizar por adelantado)**: `runOcrStage` rasterizaba **todo** el set (`textlessPages` + `ocrRegions`) antes de llamar a `OcrEngine.processPages` — el problema que motivó ADR-143 (`OCR_Engine.md`, "las imágenes de OCR se producen cuando hay lugar"). Este componente pasa a construir descriptores livianos (`OcrPageRequest`, sin imagen: `documentId`, `pageIndex`, `region?`, `dpi`, `languages`, `estimatedBytes`) a partir de `Document.pages[pageIndex].width/height` (o `region.bbox.width/height`) × `scale` — sin rasterizar nada todavía — y llama a `OcrEngine.processSession(requests, produce, ctx)`, donde `produce` es una función que este componente define y que rasteriza **bajo demanda**, llamando a `RenderEngine.rasterizePage(documentId, pageIndex, scale, ctx, request.region)` recién cuando `OcrEngine` tiene lugar para esa imagen (§3 de ADR-143: `C = min(ocrPoolSize, requests.length)` imágenes vivas a la vez, nunca todo el documento). `produce` nunca cruza un `postMessage` ni entra en `EngineConfig` — vive host-side porque llama a `RenderEngine`, y un motor no importa a otro (P-1). El enrutamiento de las dos formas de OCR (ADR-065, §2/§13 caso 28) no cambia: sigue siendo el `region` del descriptor —ahora un campo de `OcrPageRequest` en vez de un argumento posicional de `rasterizePage`— el que distingue página entera de recorte, y la fusión al `OCR_PAGE_FINISHED` sigue exactamente igual (ADR-014/ADR-041, sin tocar). Ver §2, §13 caso 28 y §15 item 25.

> **Nota (v1.8.0, ADR-065, 2026-08-09 — la etapa OCR enruta dos formas de OCR)**: `PdfEngineOutput` gana `ocrRegions`, disjunto de `textlessPages`. Una página sin texto nativo sigue yendo a OCR **entera** (camino intacto); una página **con** texto nativo y una imagen que ningún texto explica va por **región**: `rasterizePage` con `region`, el `OcrPageInput` de siempre, y `fuseOcrRegion` en vez de `fuseOcrPage` al llegar el `OCR_PAGE_FINISHED`. Este componente retiene `ocrRegions` por documento para saber, al llegar el evento, cuál de las dos fusiones corresponde y con qué región. El total de progreso de la etapa pasa a `textlessPages.length + ocrRegions.length`, y la etapa deja de saltarse cuando `textlessPages` está vacío pero hay regiones — que es exactamente el documento que motivó el ADR. Ver §2, §13 casos 1, 28 y 29.

> **Nota (v1.7.1, 2026-08-08 — el repintado de línea también en el export; sin ADR: no cambia ningún contrato, corrige una enumeración incompleta de la nota v1.6.0)**: la nota de ADR-058 §5 listaba como puntos de enganche de `lineWords` solo `renderMediatedPreview` y las dos construcciones de input que llaman `buildPageReplacements` — **las tres del panel de preview**. Faltaba la cuarta y la única que produce el archivo que el usuario se lleva: el `RenderPageInput` que arma `makeRenderPageProvider.renderFull` para el export, que se construye desde cero sin pasar por `renderMediatedPreview`. Con esa omisión, el repintado de ADR-058 §2-§6 se activa en el preview y **nunca en el PDF exportado**, que sigue cayendo siempre al shrink-to-fit de §1: correcto, pero exactamente la calidad que el ADR existe para mejorar. Peor todavía, el gate manual de ADR-058 §11 se podría verificar contra el preview y dar por bueno un PR cuyo export no tiene el comportamiento — un falso positivo silencioso. Se especifica: `renderFull` adjunta `lineWords` con la misma función pura y el mismo criterio que el preview, tomando `Page.words` del `Document` retenido en `documents`. **No se toca `RenderPageProvider`**: `lineWords` no es un dato que `export-engine` pueda proveer —es un derivado host-side del `Document` retenido, que Export no tiene por qué conocer— y todo lo necesario (`documentId` del closure, `pageIndex` y `replacements` de los parámetros) ya está dentro de `renderFull`. El puerto de `Export_Engine.md` §6 queda literal, sin ADR de contrato: el contraste es con ADR-059 §5, donde `renderLegend` **sí** exigió extender el puerto porque es Export quien decide que hay leyenda y quien compone las filas. **Orden**: este cableado (los cuatro puntos, no solo `renderFull`) va **después** del PR 5 de `render-engine` — el literal `RenderPageInput` no compila hasta que ese motor declara `lineWords` (`Render_Engine.md` §6), y agregarle el campo desde acá mezclaría dos módulos en un commit (R-1). Es `MVP.md` §4 PR **4b**, no un cierre del PR 4.

> **Nota (v1.7.0, ADR-061, 2026-08-06 — agregado manual de entidades y búsqueda en el documento)**: cuatro entradas nuevas en `IPipelineOrchestrator`. `addManualEntity(documentId, { value, entityType })` orquesta el flujo completo —`reopenSession` (ADR-038 §2, preserva ediciones) → `regex.findLiteral` → `ENTITY_FOUND` con `source: Manual` → `finishSession` (ADR-028, renumeración canónica)— **sin agregar ningún camino nuevo**: el dedup por identidad de ADR-038 §3 hace que repetir un valor, o agregar uno ya detectado, se fusione en silencio en vez de duplicar. `findText(documentId, query)` devuelve los matches con sus bboxes para el buscador del visor: es **la misma búsqueda literal** con otra salida, no una implementación paralela. Y `getPageWords`/`getPageSize` exponen por página lo que el cliente hoy no tiene —`document.store` solo guarda `id`/`name`/`pageCount`/`sourceKind`— habilitando el hit-test de selección sobre el canvas y corrigiendo de paso la estimación de dimensiones de `pageLayout.ts`. **Estado retenido nuevo**: la lista de literales manuales por documento, que se **re-aplica después de cualquier re-detección** — sin eso, un `reanalyze` posterior borra las ocurrencias manuales de las páginas afectadas (`dropOccurrences`) y el dato se exporta sin anonimizar, en silencio (ADR-061 §5). Se descarta en `closeDocument`/`dispose` como el resto del estado por documento.

> **Nota (v1.6.0, ADR-059 §5, 2026-08-06 — mediación de la página de leyenda)**: `RenderPageProvider` —el puerto de `export-engine` que este componente implementa— gana `renderLegend(rows, abortSignal): Promise<EncodedPageImage>`, delegando a `RenderEngine.renderLegendPage`. Es la mediación de siempre y por el mismo motivo: `export-engine` no puede importar `render-engine` (P-1) y este componente es el único autorizado a hablarle a los dos. La leyenda se **rasteriza** en vez de dibujarse con `drawText` (ADR-059 §4) para que el export siga siendo 100% imagen sin excepciones; el costo de esa decisión es exactamente este método. Solo se invoca con `ExportOptions.includeMarkerLegend` activo y con al menos una fila; un fallo se propaga como fallo de página del export.

> **Nota (v1.6.0, ADR-058 §5, 2026-08-06 — selección host-side de las palabras de la línea)**: el kernel de Render necesita las palabras vecinas de cada reemplazo para repintar la línea, y `RenderPagePayload` no las transportaba. Se agrega una **función pura host-side** que filtra desde `Page.words` las que comparten línea con cada reemplazo y las adjunta como `RenderPagePayload.lineWords` / `RenderPageInput.lineWords`. Es el **mismo reparto que `fuseOcrPage`** (ADR-041): lógica pura que necesita el `Document` retenido, ejecutada por el Orchestrator, sin estado propio y sin que ningún motor importe a otro. Se adjuntan **solo cuando algún token de esa página podría no entrar**, estimado con `estimateTokenWidth` (`Contracts.md` §6) y con **margen conservador — ante la duda se adjuntan**: adjuntar de más cuesta payload, adjuntar de menos degrada silenciosamente al shrink-to-fit del motor. Incluye palabras de OCR (`source: "ocr"`) igual que las de PDF, que es lo que hace que el repintado funcione en documentos escaneados. Puntos de enganche: `renderMediatedPreview`, las dos construcciones de input que hoy llaman `buildPageReplacements` y —**corregido en v1.7.1**, esta nota los omitía— el `RenderPageInput` de `makeRenderPageProvider.renderFull`, que es el del export. **No se extrae el texto en el worker** —el kernel tiene el `pageProxy` y podría llamar `getTextContent()`— porque en un PDF escaneado eso devuelve vacío: las únicas palabras que existen son las de OCR, que viven en el `Document` que retiene este componente.

> **Nota (v1.5.4, 2026-07-30 — ADR-052: ningún blob URL sobrevive al cierre, ni el que llega tarde)**: `handlePreviewUpdated` y `handleExportFinished` registraban el blob URL entrante **incondicionalmente**. Un `PREVIEW_UPDATED`/`EXPORT_FINISHED` que llegara después del `revokeByPrefix` de `closeDocument` quedaba registrado para un `documentId` que ningún cierre futuro vuelve a barrer: leak permanente. Las fuentes de una llegada tardía son tres, no una: el preview mediado (su `AbortController` propio de la v1.5.1 nunca se aborta), **la vía por evento de Render** (`handleRenderRequested` usa el `ctx` de `init`, así que ningún render de `RENDER_REQUESTED` es cancelable con `abortRegistry.abort(documentId)`) y el export. Se especifica: (a) los dos handlers, ante un `documentId` que ya no está en `state`, **revocan el URL entrante en el acto** + `warn`, y no lo registran —nunca lo ignoran a secas: el URL ya lo creó el motor (ADR-034 §5) y si el Orchestrator no lo toma, nadie lo revoca—; (b) `mediatedPreviewCtx` pasa a un controlador **por documento** que `closeDocument`/`dispose` abortan y `cancelReanalyze` **no** (ADR-038 §6 intacto: inmune a la *cancelación*, no a la *baja*).

> **Nota (v1.5.3, 2026-07-30 — ADR-050: `retryWithPassword` persiste el password y lo propaga a Render)**: `retryWithPassword` armaba el input con la contraseña como variable local y **nunca reescribía `retainedInputs`**. Como `ensureRenderDocumentLoaded` lee ese mismo `retainedInputs`, `RenderEngine.loadDocument` recibía los bytes todavía encriptados y moría con `RenderFailedError("No password given")` → `PIPELINE_FAILED`: el mismo banner genérico, después de que el usuario hubiera ingresado la contraseña **correcta**. Rompía los tres caminos que dependen de la carga en Render (rasterización para OCR, seed del preview de ADR-044 y export en `mode: "full"`), y no dependía del transporte: fallaba igual con pools in-process. Se especifica: `retryWithPassword` **reescribe** `retainedInputs` con el input que incluye el password antes de re-correr el pipeline, y `ensureRenderDocumentLoaded` pasa `retained.password` como tercer argumento de `loadDocument` (ADR-050 §1/§4). El password se borra donde ya se borraba (`closeDocument`/`dispose`).

> **Nota (v1.5.2, 2026-07-30 — ADR-049: el password-required se discrimina por `code`, no por `instanceof`)**: con transporte real de workers (ADR-036 §2/§3), el `PdfPasswordRequiredError` que lanza el motor dentro del Worker llega al host como `DeserializedEngineError` — `postMessage` no transporta prototipos y `EngineError.deserialize()` no reconstruye la subclase (`Contracts.md` §4). El `instanceof PdfPasswordRequiredError` de `handleExtractionFailure` daba `false` y el caso 3 caía a `failPipeline`: el usuario veía el banner genérico de pipeline fallido en vez del `PasswordDialog` (bug reproducible, PR17/Escenario 3). El mismo `instanceof` en el `isRetryable` propio del despacho de `pdf-parse` hacía que el pool además **reintentara** el PDF protegido. Se especifica: la discriminación es por `err.code === EngineErrorCode.PDF_PASSWORD_REQUIRED` (type-guard `isEngineErrorCode` en `src/errors.ts`), y el override de `isRetryable` **se elimina** porque `PdfPasswordRequiredError.retryable` pasa a `false` (ADR-049 §4, cierra el pendiente de ADR-035 §3). Sin cambio de contrato público ni de eventos.

> **Nota (v1.5.1, 2026-07-23 — el seed/flush del preview mediado usa una señal propia, nunca abortada, sin ADR: precisa un detalle de ADR-044 §3 que quedó subespecificado)**: `cancelReanalyze` (ADR-038 §6) invoca `abortRegistry.abort(documentId)` **antes** de `await finishSession(...)`, y recién crea un `AbortController` nuevo después. Como `finishSession`/`GROUPING_FINISHED` corren síncronos (nota de sincronía de cabecera), el seed de ADR-044 que ese `GROUPING_FINISHED` dispara se ejecutaba con la señal **ya abortada** del documento — `RenderEngine.renderPage` rechazaba con `CancelledError` antes de `rememberInput`, así que el seed nunca llegaba a poblar `lastAnonymizedInputs` en ese camino, contradiciendo lo que §3/§13 caso 26 ya afirman ("se renderizan las páginas... `lastAnonymizedInputs` queda poblado"). No reabre el bug 1 (el documento ya estaba en `Ready` antes del `reanalyze`, con el preview ya poblado por un seed/flush previo), pero es una staleness real y evitable. Se especifica: `seedAnonymizedPreview`/`flushDirtyPages` arman su `EngineContext` con una señal **propia, nunca ligada a `abortRegistry`** (no la del documento, que sí debe seguir siendo cancelable para OCR/NER/export) — consistente con que ADR-044 §3 ya declara estos renders "best-effort... inmunes al supersede"; ahora también son inmunes a la cancelación del documento, sin tocar el orden `abort`/`finishSession` de `cancelReanalyze` (ADR-038 intacto).

> **Nota (ADR-044, 2026-07-23 — el preview anonimizado recibe los reemplazos reales por mediación del Orchestrator)**: el Orchestrator se suscribe a `ENTITY_GROUP_CREATED`/`ENTITY_GROUP_UPDATED`/`ENTITY_GROUP_REMOVED` (canal `grouping`), computa los reemplazos autoritativos desde `grouping.getSnapshot(documentId)` con `buildPageReplacements` (compartida con `export-engine`, que la exporta desde su `index.ts`) e invoca `RenderEngine.renderPage({ kind: "anonymized", mode: "preview", replacements })` directo — patrón ADR-014, call site directo preexistente por ADR-043. Seed inicial en el handler de `GROUPING_FINISHED` (incluida la vía suprimida por cancelación de `reanalyze`, ADR-038 §6); ediciones posteriores acumulan páginas sucias y se coalescen en un flush por microtask (§13 casos 26–27). El RenderEngine deja de escuchar `GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED` (retiro sancionado por ADR-044 §2; `Render_Engine.md` v1.5.0). Cierra el deadlock de arranque del preview (primer render `anonymized` con `replacements: []` irreversible) y el toggle off→on lossy del delta render por overrides.

> **Nota (v1.4.1, 2026-07-23 — visor en blanco para documentos con texto nativo, sin ADR: no cambia ningún contrato, restaura una invariante ya especificada en §2)**: la invariante de §2 ("invocar `RenderEngine.loadDocument(documentId, buffer)` una sola vez por documento: en la etapa 2 si `textlessPages.length > 0`, si no antes del primer preview") nunca se materializó para la rama `else` — el único call site fuera de `runOcrStage` era `runExport` (§13 casos 23/24). Un documento con texto nativo (sin páginas `textless`) llegaba a `Ready` con el documento **sin cargar** en `RenderEngine`; la UI monta el visor y emite `RENDER_REQUESTED` en cuanto observa `Ready` (antes de cualquier export), y `RenderEngine` lo descarta con un `warn` silencioso por documento no cargado (`Render_Engine.md` §8) — el preview queda en blanco indefinidamente (hasta que algún export posterior dispare el primer `loadDocument` real). Se especifica: el Orchestrator invoca `RenderEngine.loadDocument` también al cerrar la etapa de extracción cuando `textlessPages.length === 0` (mismo guard idempotente `renderLoadedDocuments`, misma copia `slice(0)` del buffer retenido que ya usan `runOcrStage`/`runExport`), **antes** de iniciar la etapa de detección — y por lo tanto antes de la cascada síncrona que termina en `PIPELINE_READY` (ver la nota de sincronía de cabecera de `orchestrator.ts`: el fix no puede vivir dentro de `handleGroupingFinished`, que debe seguir resolviendo síncrono). Ver §13 caso 25 y §14 (test nuevo + corrección del test de caso 23 que fijaba el bug como comportamiento esperado).

> **Nota (ADR-041, 2026-07-22)**: la fusión OCR→PDF mediada (ADR-014) pasa a invocar la **función pura** `fuseOcrPage(document, pageIndex, words)` de `pdf-engine` — síncrona, host-side, con el `Document` retenido por el Orchestrator como entrada y su resultado persistido como copia canónica. `PdfEngine.releaseDocument` desaparece (el motor ya no retiene documentos); `closeDocument` deja de invocarlo. La ejecución síncrona en el handler de `OCR_PAGE_FINISHED` elimina la carrera lost-update entre fusiones cercanas.

> **Nota (ADR-040, 2026-07-22)**: `Done` es el equivalente operativo de `Ready` ("`Ready` con un export ya completado", informativo para la UI, no restrictivo): `reanalyze` acepta `stage ∈ {Ready, Done, Failed}` (§13.21; amenda la precondición de ADR-038). Sin transición `Done → Ready` ni cambio de `PipelineStage`.
**Estado de implementación**: implementado (Hito 9, PR #19; pools en modo in-process — ADR-035 §1). Pendientes de Hito 10: transporte por Web Workers reales vía `CoreRuntimeOptions` (ADR-036 §2); método `reanalyze` para re-análisis parcial preservando ediciones (ADR-038 §1, §5-§6).

> **Nota (ADR-034, 2026-07-16)**: este spec incorpora los cierres de Hitos 7–8 que le fueron diferidos y las decisiones de la auditoría pre-Hito 9: rasterización para OCR vía `RenderEngine.rasterizePage` (§2, §8); gestión de la sesión de Grouping (`startSession`/`finishSession`, incluido el caso NER desactivado — §2, §13.6); `RenderPageProvider` implementado sobre `RenderPageOutput.encoded` (§2); blob URLs creados por los motores y **revocados** por el Orchestrator (§2, §8); consumo de `EXPORT_REQUESTED` y `PREVIEW_UPDATED` (§8, ADR-032/031); `RenderEngine.loadDocument`/`unloadDocument` y retención del buffer original (§2, ADR-030); migración a los **cuatro** pools (§15.11, ADR-021).
>
> **Nota (v1.2.1, 2026-07-22 — bug #6 del Escenario 1 E2E, sin ADR: no cambia ningún contrato, restaura invariantes ya especificadas)**: la invariante de §2/§12 ("lo entregado a un motor es una copia; el buffer retenido nunca se reutiliza tras una transferencia") quedó sin materializar cuando ADR-035 dejó los pools in-process: el Orchestrator pasaba `input.buffer` (el retenido) directo a `PdfEngine.process`, y `pdfjs-dist` lo **transfiere a su worker interno** (configurado real desde el Hito 10 PR10 vía `GlobalWorkerOptions.workerSrc`), dejándolo detached (`byteLength = 0`). La primera víctima es `RenderEngine.loadDocument` (rechaza con `InvalidInputError` por buffer vacío) — en `runExport` para PDFs con texto, en `runOcrStage` para escaneados. Se especifica explícito: **toda entrega de bytes del documento a un motor es una copia (`slice(0)`)**; el retenido es del Orchestrator y jamás sale de él (§13.23). Segunda parte del bug: en `runExport`, `loadDocument` corría **fuera** del `try/catch` que enruta a `failPipeline`, y como `EXPORT_REQUESTED` dispara con `void enqueueExport(...)`, el rechazo era un unhandled rejection silencioso — pipeline congelado sin `EXPORT_FAILED`. Se especifica: toda la preparación del export (incluido `loadDocument` y el guard de buffer retenido ausente, que pasa a lanzar en vez de log-warn-return) queda dentro del `try/catch` → `failPipeline`, y el handler de `EXPORT_REQUESTED` agrega un `.catch` terminal de última instancia (§13.24). Los tests en Node nunca lo detectaron: mockean `pdfjs-dist` (ADR-021 §5), que sin worker real no transfiere nada.

---

## 1. Objetivo

Coordinar el ciclo de vida completo de un documento (etapas 0–11 de `06_Pipeline.md`) sin que ningún motor conozca a otro: el Orchestrator escucha los eventos de fin de etapa, decide la etapa siguiente, invoca al motor correspondiente y mantiene el `PipelineState` observable por la UI.

---

## 2. Responsabilidades

- Exponer `createCore(config)` que instancia bus, engines, pools y orchestrator, y devuelve `IAnonymizationCore`.
- Secuenciar las etapas del pipeline según `06_Pipeline.md`: extracción → OCR (si `textlessPages.length > 0`) → normalización → Regex → NER → agrupación → conflictos → preview → edición → render → export.
- Emitir los eventos del canal `pipeline`: `DOCUMENT_IMPORTED`, `PIPELINE_STAGE_CHANGED`, `PIPELINE_PROGRESS`, `PIPELINE_READY`, `PIPELINE_CANCELLED`, `PIPELINE_FAILED`.
- **Reconocer el formato de origen por el contenido (ADR-238 §2)**, en la etapa `Importing`: después de emitir `DOCUMENT_IMPORTED` y antes de pasar a `Extracting`. Lo hace un módulo puro y no público del façade (`source-format.ts`), con las reglas de ADR-238 §2 en ese orden, sin dependencias nuevas: el ZIP y el contenedor OLE se leen con código propio, y `[Content_Types].xml` se descomprime con `DecompressionStream("deflate-raw")`, con un tope de 1 MiB. El nombre y la extensión no deciden nada. Un archivo que no entra lanza `UnsupportedFormatError` con su `reason` (§11, §13 caso 4bis). El formato reconocido viaja en `PdfEngineInput.sourceFormat`.
- **Convertir una imagen suelta antes del PDF Engine (ADR-239 §2)**: con un `sourceFormat` de imagen, todavía en `Importing`, despacha el job `convert-image` al pool `convert`, con una copia del buffer, y decodifica el resultado con `decodeConvertOutput`. Traduce cada `CONVERSION_PAGE_FINISHED` a `PIPELINE_PROGRESS` con `stage: Importing`, `current: pageIndex + 1` y `total: pageCount`. Al terminar, con éxito o con error, **termina el pool `convert`** sin esperar `idleDisposeMs`, para que su memoria vuelva antes del OCR (ADR-192). Después pasa el PDF intermedio al PDF Engine con el `sourceFormat` original y sigue como con un PDF. Los errores del motor (`IMAGE_TOO_LARGE`, `IMAGE_DECODE_FAILED`, `CONVERT_TIMEOUT`) terminan en `PIPELINE_FAILED` (§13 caso 4ter).
- **Convertir un Office antes del PDF Engine (ADR-240 §2 y §7)**: con `sourceFormat` `docx`, `xlsx` o `pptx`, todavía en `Importing`, despacha `convert-office` al pool `convert` con una copia del buffer, y decodifica con `decodeConvertOfficeOutput`. Emite `PIPELINE_PROGRESS` con `stage: Importing`, `current: 0` y `total: 1` al despachar, y `current: 1` al recibir el PDF. Con un Excel o un PowerPoint, termina el pool al terminar, como con una imagen. Los errores del motor (`OFFICE_CONVERT_FAILED`, `CONVERT_TIMEOUT`) terminan en `PIPELINE_FAILED` (§13 caso 4quater).
- **Descifrar un Office cifrado (ADR-242 §3)**: cuando `source-format.ts` reconoce el contenedor OLE cifrado, despacha `decrypt-office` sin contraseña. Con `OFFICE_PASSWORD_REQUIRED` (reconocido por `code`), deja el documento en `Importing` esperando `retryWithPassword`, que vuelve a despachar `decrypt-office` con la contraseña. Con el paquete en claro, corre `source-format.ts` sobre él y sigue con `convert-office` con ese `sourceFormat`. **La contraseña no se retiene**: no entra a `retainedInputs`, y los bytes cifrados se sueltan (§13 caso 4quinquies).
- **El Word: paquete limpio, alineación y páginas extra (ADR-243 §7 y §9)**. Con `sourceFormat: "docx"`:
  1. `convert-office` devuelve el PDF intermedio, `cleanPackage`, `docxTextLength` y `docxFigureText`. Con `docxFigureText: true`, el documento lleva `figureText: true` (ADR-243 §10.2); con `false` o ausente, el campo no está. El pool `convert` **no se termina** todavía.
  2. El PDF Engine lee el intermedio como cualquier PDF y devuelve también `drawnImages`.
  3. Si `docxTextLength > ctx.config.convert.docxMaxChars`, no despacha `align-docx`: termina el pool y el documento queda con `docxUnavailable: "too-large"`.
  4. Si no, despacha `align-docx`, todavía en `Extracting`, con copias del paquete limpio y del intermedio, las palabras de cada página y `drawnImages`.
  5. Con páginas extra (`extraPageCount > 0`), el PDF Engine lee `extraPdf` con `pageIndexOffset` igual a la cantidad de páginas del documento y `pageOrigin: "unseen-text"`. Las páginas que devuelve se suman al final de `Document.pages`, y `mergedPdf` reemplaza al intermedio como PDF retenido. Todo esto pasa antes de `RenderEngine.loadDocument`.
  6. Termina el pool `convert`.
  - **Si `align-docx` falla** (`OFFICE_CONVERT_FAILED` con `phase: "align"`, `CONVERT_TIMEOUT` o un crash del worker), no lo propaga: termina el pool, deja el documento sin páginas extra y con `docxUnavailable: "align-failed"`, y sigue con el intermedio. Lo loguea con `warn`, sin datos del documento.
  - **Retiene `{ cleanPackage, alignment }`** junto al resto del estado por documento, para el export con `output: "docx"` (§2, export), y los suelta en `closeDocument` y `dispose`. El `.docx` original no se retiene (ADR-243 §1).
- Invocar directamente los motores de entrada/salida pura (`PdfEngine.process`, `OcrEngine.processSession`, `RegexEngine.process`, `NerEngine.processPages`) — estos motores no se suscriben al bus (ADR-014).
- Mediar la fusión OCR→PDF: escuchar `OCR_PAGE_FINISHED`, leer las `Word[]` de `ctx.cache` (clave `ocr-words:<documentId>:<pageIndex>`) e invocar la función pura `fuseOcrPage(document, pageIndex, words)` de `pdf-engine` con el `Document` retenido, persistiendo el resultado como copia canónica — síncrono, host-side, sin pasar por `PdfPool` (ADR-014, ADR-041). En modo pool, las `Word[]` las deposita en `ctx.cache` el lado host del `OcrPool` (ADR-014 §1).
- **Enrutar las dos formas de OCR (ADR-065)**: `PdfEngineOutput` trae `textlessPages` (páginas sin texto nativo, OCR de página entera — camino de siempre) y `ocrRegions` (páginas **con** texto nativo y una imagen que ningún texto explica). Los dos conjuntos son **disjuntos** por contrato, así que cada página entra por exactamente un camino y la clave de cache `ocr-words:<documentId>:<pageIndex>` sigue siendo única. Para una región: el `OcrPageRequest` lleva `region: region.bbox` (ADR-143 §1) — el productor que este componente le pasa a `processSession` lo reenvía a `rasterizePage(documentId, pageIndex, scale, ctx, request.region)` cuando corresponde —, y al `OCR_PAGE_FINISHED` correspondiente **`fuseOcrRegion(document, pageIndex, region.bbox, words)`** en vez de `fuseOcrPage` — invocar la equivocada lanza `InvalidInputError` por los guards espejo de los dos (`PDF_Engine.md` §6). El Orchestrator retiene `ocrRegions` junto al resto del estado por documento para saber, al llegar el evento, cuál de las dos fusiones corresponde y con qué región.
- **Progreso de la etapa OCR (ADR-065)**: el total pasa a ser `textlessPages.length + ocrRegions.length`. Sin eso, un documento cuyo OCR es solo por región mostraría progreso sobre un total de 0.
- **Retener `ocrRegions` por documento y descartarlas al cerrar (ADR-065 §8)**: a diferencia de `textlessPages` —que se recomputa en cualquier momento desde `page.requiresOCR`— las regiones **no viven en el modelo de datos**, así que si este componente no las retiene se pierden apenas termina la extracción. Se guardan en un mapa por documento y se borran en `closeDocument`/`dispose` junto al resto del estado por documento (`retainedInputs`, `effectiveConfigByDocument`, `groupPagesByDocument`, …).
- **`reanalyze` con `ocr.*` tiene que incluir las regiones (ADR-065 §8)**: `runReanalyzeOcr` deriva hoy las páginas a re-escanear de `document.pages.filter((p) => p.requiresOCR)`. Una página con región tiene `requiresOCR === false`, así que quedaría afuera — y si el OCR del documento fue **solo** por región, la guarda `ocrPages.length === 0` convierte el `reanalyze` entero en un **no-op silencioso**. Debe operar sobre la **unión** de las páginas `requiresOCR` y los `pageIndex` de las regiones retenidas, tanto para la guarda de salida temprana como para `dropOccurrences` y para el conjunto `rerunPages` de NER. Sobre una página con región, `dropOccurrences` descarta también las ocurrencias de su **texto nativo**: es correcto —Regex re-corre sobre el documento completo y NER sobre `rerunPages`, así que se vuelven a detectar— pero es visible (una edición manual sobre esa página se pierde igual que en cualquier página re-OCR-eada) y por eso queda escrito.
- Retener el `ArrayBuffer` original de la etapa 0 (lo transferido a `PdfPool` es una copia, `06_Pipeline.md` §3). **Con una imagen suelta, lo retenido es el PDF intermedio**, no la imagen, cuyos bytes se sueltan al terminar la conversión (ADR-239 §2). **Con un Office, también**: el `.docx`, `.xlsx` o `.pptx` se suelta al terminar `convert-office`, y con un Word con páginas extra lo retenido es `mergedPdf` (ADR-243 §9, punto 2). Lo único que queda del Word, además del PDF, es su paquete limpio y su alineación. Invocar `RenderEngine.loadDocument(documentId, buffer, password?)` **una sola vez por documento** (el tercer argumento es opcional y lo agregó ADR-050: se pasa el password retenido cuando el documento venía encriptado): en la etapa 2 si `textlessPages.length > 0`, si no antes del primer preview (etapa 8) (ADR-030, ADR-034 §1).
- **Construir los descriptores de OCR sin rasterizar, y producir bajo demanda (ADR-143)**: por cada página/región a OCR-ear arma un `OcrPageRequest` — `estimatedBytes` sale de `Math.ceil(width × scale) × Math.ceil(height × scale) × 4` (RGBA — **sigue siendo el tamaño decodificado aunque desde ADR-158 §4 lo que viaje sea un PNG**: es lo que el worker materializa, y estimar el transportado aflojaría el presupuesto de ADR-143 entre diez y treinta veces), con `width`/`height` de `Document.pages[pageIndex]` o de `region.bbox`, **sin** llamar a `rasterizePage` todavía — y le pasa a `OcrEngine.processSession(requests, produce, ctx)` un `produce: OcrImageProducer` que recién invoca `RenderEngine.rasterizePage(documentId, pageIndex, scale, ctx, request.region)` cuando `OcrEngine` lo pide (el Orchestrator **no** rasteriza por sí mismo — no puede importar pdfjs, §5). `scale = ctx.config.ocr.dpi / 72`. **El `dpi` que lleva `OcrPageRequest` debe ser el mismo del que derivó ese `scale`** (ADR-064 §3): desde ADR-064 el motor lo usa como divisor para convertir las coordenadas de Tesseract a puntos de página, así que las dos expresiones —`scale = dpi/72` y `dpi: config.ocr.dpi`— tienen que moverse juntas. El motor no puede verificarlo (no conoce el tamaño en puntos de la página); la responsabilidad es de este componente, que las deriva del mismo `ctx.config.ocr.dpi`.
- Gestionar la sesión de Grouping: invocar `grouping.startSession(documentId)` al iniciar la etapa de detección (antes de despachar Regex/NER); si `ctx.config.ner.enabled === false`, invocar `grouping.finishSession(documentId)` tras `REGEX_FINISHED` (ADR-034 §2). Con NER activo, Grouping auto-finaliza al recibir ambos `*_FINISHED`.
- Re-analizar un documento ya cargado (`reanalyze`, ADR-038 §1) sin perder las ediciones manuales del usuario: mantener una `EngineConfig` efectiva por documento que el patch actualiza, reabrir la sesión de Grouping (`grouping.reopenSession`) en vez de crear una nueva, invocar `grouping.dropOccurrences` para las ocurrencias que dejan de ser válidas, y re-despachar solo los motores de detección/OCR afectados por el patch (§13.18-§13.21, ADR-038 §5). Desde ADR-245 §5 el patch puede cambiar `ocr.readHiddenLayer` (§13.56-§13.58).
- **El escaneo con capa invisible** (ADR-245 §3): al importar, pasar `readHiddenLayer` en `PdfEngineInput` desde la config efectiva del documento. El PDF Engine decide la página; el Orchestrator no hace nada distinto con ella: con la opción prendida está en `textlessPages` y va por la etapa de OCR como cualquier escaneo, y `fuseOcrPage` conserva su `hiddenLayer`. Regex la lee del `Document` que recibe. Para NER, el Orchestrator arma por cada página con `hiddenLayer` un segundo `NerPageInput` con `hiddenLayer.text`, `hiddenLayer.words` y `fromHiddenLayer: true` (`core/NER_Engine.md` §6), en la etapa de detección y en todo `reanalyze` que despacha NER sobre esa página.
- Ejecutar la etapa de normalización (`shared`) en main thread.
- Gestionar `WorkerPoolManager` y `AbortRegistry` (`05_Worker_Architecture.md`): creación perezosa de pools, timeouts, reintentos con backoff, backpressure (pausar ingest ante `WORKER_POOL_SATURATED`), traducción de eventos `WORKER_*` a eventos funcionales.
- Gestionar la cancelación: escuchar `CANCEL_REQUESTED`, abortar el `AbortController` del `signalId`, propagar `CANCEL` a los pools, emitir `PIPELINE_CANCELLED` (SLA < 200 ms, `05_Worker_Architecture.md` §3).
- Escuchar `EXPORT_REQUESTED` (canal `ui`): armar `ExportEngineInput` (documento, grupos/reglas desde `grouping.getSnapshot`, `options`) e invocar `ExportEngine.export()` directamente — Export no se suscribe a eventos (ADR-032 §2, patrón ADR-014). **Con `options.output: "docx"`** (ADR-243 §5), el input lleva además copias del paquete limpio y de la alineación retenidos (`ExportEngineInput.docx`, `core/Export_Engine.md` §6). Sin ellos (un documento que no es Word, o con `docxUnavailable`), el Export Engine rechaza con `InvalidInputError`. El `RenderPageProvider` gana `coverImagePart`, que el Orchestrator implementa sobre el método de Render del mismo nombre (ADR-243 §9, punto 4). **Con `options.output: "pdf-text"`** (ADR-244 §3 y §7), el provider implementa `renderFullWithText` sobre el mismo `renderPage` que `renderFull`, con `visibilityWords` = las `words` que pasa Export y el mismo `lineWords`, y devuelve `{ image: output.encoded, textVisibility: output.textVisibility }`. El input lleva además `exportedPdfReader`, que el Orchestrator implementa sobre `PdfEngine.readExportedText` con una copia del buffer (`core/PDF_Engine.md` §6). Con otra salida no lo pasa.
- Implementar el `RenderPageProvider` (preconfigurado con las `ExportOptions` del request) sobre `RenderEngine.renderPage({ kind: "anonymized", mode: "full", ... })`, devolviendo `output.encoded` (`EncodedPageImage`; ADR-034 §3), e inyectarlo al Export Engine (`core/Export_Engine.md` §6). El `RenderPageInput` que arma `renderFull` adjunta `lineWords` con la **misma** función pura y el mismo criterio que el preview (ADR-058 §5, v1.7.1): sin eso el repintado de línea no existe en el PDF exportado. La firma del puerto **no cambia** — `lineWords` sale del `Document` retenido, no de Export.
- Mediar el estado de grupos hacia el preview (ADR-044): escuchar `ENTITY_GROUP_CREATED`/`UPDATED`/`REMOVED`, mantener por documento el mapa `groupId → Set<pageIndex>` (alimentado por los payloads; limpiado en `DOCUMENT_CLOSED`) y re-renderizar las páginas afectadas vía `RenderEngine.renderPage({ kind: "anonymized", mode: "preview", replacements })` con los reemplazos computados del snapshot de Grouping (`buildPageReplacements`). Seed inicial en `GROUPING_FINISHED`; flush coalescido por microtask fuera de las etapas pre-`Ready` (§13 casos 26–27). Errores de estos renders: `warn` + continuar (preview best-effort, nunca `PIPELINE_FAILED`).
- Gestionar el ciclo de vida de los blob URLs: los **crean** los motores en su lado host (`PREVIEW_UPDATED.canvasBlobUrl`, `EXPORT_FINISHED.blobUrl`); el Orchestrator los registra por clave (`documentId`, `pageIndex`, `kind` — export: por `documentId`), **revoca el anterior** de la clave al recibir un reemplazo, y revoca todos en `DOCUMENT_CLOSED` (ADR-034 §5, ADR-031 §5, `07_Performance_Strategy.md` §8).
- Serializar OCR y NER (no paralelos) cuando `deviceMemory < 4` GB (`07_Performance_Strategy.md` §5.1, §7.1).
- Encolar exports: un segundo `EXPORT_REQUESTED` durante un export en curso se encola, no se superpone (`07_Performance_Strategy.md` §11.6).
- Liberar todos los recursos ante `DOCUMENT_CLOSED`: invocar `RenderEngine.unloadDocument(documentId)` (ADR-030; patrón general para motores con estado por documento, ADR-021 §7), soltar el buffer retenido, limpiar caches y revocar blobUrls; Grouping limpia su sesión por suscripción propia. Desde ADR-041, `PdfEngine` no retiene documentos y no requiere liberación (`releaseDocument` eliminado). Los pools se disponen tras 60 s idle.
- Mantener `PipelineState` por documento, consultable vía `getState`.
- **Repartir la configuración de detección** (ADR-223 §2): `createCore` mergea `EngineConfig.detection` con `DEFAULT_DETECTION_CONFIG` y descarta con `warn` los tipos propios inválidos antes de repartirla. Regex y Grouping la leen de `ctx.config`. Con un documento abierto no cambia: no entra en `ReanalyzeConfigPatch`.
- **Tipos del documento** (ADR-219 §5, ADR-225): `defineDocumentEntityType`, `getDocumentEntityTypes`, `updateDocumentEntityType` y `removeDocumentEntityType` delegan en Grouping.
- **Exponer las funciones puras de tipos y formatos** (`Contracts.md` §3.5), reexportadas de `shared`, `grouping-engine` y `regex-engine`, e implementar `validateFormatsFile` (ADR-223 §6), que combina las dos.

---

## 3. Fuera de alcance

- Parsear, detectar, agrupar, renderizar o exportar (eso es de los motores; el Orchestrator solo coordina).
- Conocer React ni ningún framework de UI.
- Contener lógica de anonimización o decisiones de reemplazo.
- Resolver conflictos entre detectores (Grouping Engine).
- Persistir documentos, hacer network.
- Validar patches de grupos/reglas (Grouping Engine escucha el canal `ui` directamente, ver `core/Grouping_Engine.md` §8).

---

## 4. Dependencias permitidas

Como composition root, es el **único** paquete del Core que puede importar motores (excepción a P-2 documentada en `ai/Code_Standards.md` §12):

- `@anonly/shared` (tipos, contratos, error codes)
- `@anonly/event-system` (bus)
- `@anonly/pdf-engine`, `@anonly/ocr-engine`, `@anonly/regex-engine`, `@anonly/ner-engine`, `@anonly/grouping-engine`, `@anonly/render-engine`, `@anonly/export-engine`
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `EngineConfig`, `PipelineState`, `PipelineStage`, `WorkerJob`, `WorkerPoolConfig`, `ICache`, `ILogger`, `IEventBus`

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- `pdfjs-dist`, `tesseract.js`, `@huggingface/transformers`, `onnxruntime-web`, `pdf-lib` (las libs externas pertenecen a los motores, nunca al Orchestrator)
- Node builtins (`fs`, `http`), libs de network

---

## 6. Interfaces públicas

**ADR-164 (T-5, revisión 2026-09-15; aceptación pendiente)**: createCore
construye un WorkerPool adicional `ocr-orientation`, job `ocr-orient`, size 1,
maxQueue de OCR, retries 0, mismo backoff/idle y factory
`runtime.workers["ocr-orientation"]`. Lo inyecta como segundo puerto en
OcrEngine y lo dispone junto al pool LSTM. No lo registra en WorkerPoolManager;
PoolKey gana la clave y ManagedPoolKey la excluye junto con export.
Defaults del contrato: timeout ocr-orient 60000 y retries 0. El Orchestrator
sigue usando processSession y releaseIdleWorkers del motor, sin gestionar el
ángulo ni retener referencias al nuevo pool. La app aporta la nueva factory.
La ventana de imágenes se decide en OCR_Engine §6/ADR-164 §2.3: con pool 2
inyectado puede haber tres requests bajo el mismo presupuesto. Esta regla
sustituye el límite de consumidores de la nota histórica v1.9.0; el
Orchestrator conserva su productor bajo demanda y no cambia tamaños de pool
ni retiene una lista de imágenes/ángulos por adelantado.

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
    readonly convert: ConvertEngine; // ADR-239 §2: el octavo motor
  };
  readonly orchestrator: IPipelineOrchestrator;
  readonly files: IFileTools; // ADR-257 §8: §6.1
  dispose(): Promise<void>;
}

export interface ImportDocumentInput {
  /** ADR-253. Difiere el visor hasta resumePreview. OCR sigue disponible. */
  readonly deferPreview?: boolean;
  /** ADR-260: los Word que esperan detrás (Contracts.md §3.5, caso 63). */
  readonly waitingWords?: ReadonlyArray<WaitingWord>;
  readonly documentId: string;        // UUID v4 generado por el caller
  readonly name: string;
  readonly buffer: ArrayBuffer;       // los bytes del archivo; el formato se reconoce por el contenido (ADR-238 §2)
  readonly password?: string;
}

export interface ReanalyzeConfigPatch {
  readonly ner?: { readonly enabled: boolean };
  readonly ocr?: {
    readonly languages: ReadonlyArray<string>;
    readonly readHiddenLayer?: boolean; // ADR-245 §5; ausente ≡ la config efectiva
  };
  readonly retryIncomplete?: true;      // ADR-279 §2; va solo
}

export interface IPipelineOrchestrator {
  importDocument(input: ImportDocumentInput): Promise<void>;   // dispara etapas 0..7 (hasta Ready)
  retryWithPassword(documentId: string, password: string): Promise<void>; // PDF (ADR-050) u Office cifrado (ADR-242 §3, caso 4quinquies)
  reanalyze(documentId: string, patch: ReanalyzeConfigPatch): Promise<void>;
  getPreviewInteractionRevision(documentId: string, pageIndex: number): number | null; // ADR-204
  // addManualEntity / findText / getPageWords / getPageSize: ver Contracts.md §3.5 (ADR-061).
  // getDocumentOverview: ver Contracts.md §3.5 (ADR-249). Lee el Document retenido; no muta ni emite.
  defineDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): void;   // ADR-219 §5
  getDocumentEntityTypes(documentId: string): ReadonlyArray<UserEntityTypeDefinition>;
  updateDocumentEntityType(documentId: string, definition: UserEntityTypeDefinition): Promise<void>;   // ADR-225 §3
  removeDocumentEntityType(documentId: string, typeId: UserEntityTypeId): Promise<void>;               // ADR-225 §4
  previewEdit(documentId: string, request: EditPreviewRequest): EditPreview;   // ADR-170 §2
  createEditCheckpoint(documentId: string): string;                            // ADR-172 §1
  restoreEditCheckpoint(documentId: string, checkpointId: string): Promise<void>;
  discardEditCheckpoints(documentId: string): void;
  cancel(documentId: string, jobId?: string): Promise<void>;
  /** ADR-253. Conservan el análisis y las exportaciones en RAM. */
  suspendPreview(documentId: string): Promise<void>;
  resumePreview(documentId: string): Promise<void>;
  closeDocument(documentId: string): Promise<void>;
  getState(documentId: string): PipelineState;
  dispose(): Promise<void>;
}

export async function createCore(config?: EngineConfigOverrides, runtime?: CoreRuntimeOptions): Promise<IAnonymizationCore>; // ADR-039; Contracts.md §3.5

// Funciones puras de tipos y formatos, sin Core: ver Contracts.md §3.5 (ADR-219 §2, ADR-220 §3, ADR-223 §6).
```

Notas:

- `importDocument` emite `DOCUMENT_IMPORTED` y encadena las etapas automáticas (1–7). No espera a la edición: resuelve cuando el pipeline llega a `Ready`, `Failed` o `Cancelled`.
- La UI **no** llama a los motores directamente para el flujo del pipeline: usa `orchestrator.importDocument` y los eventos del canal `ui` (`GROUP_*`, `RULE_*`, `RENDER_REQUESTED`, `EXPORT_REQUESTED`, `CANCEL_REQUESTED`, `DOCUMENT_CLOSED`).
- `config` se mergea con los defaults de `core/Contracts.md` §6.
- `reanalyze(documentId, patch)` (ADR-038 §1): precondición `stage ∈ {Ready, Done, Failed}` (`Done` desde ADR-040, caso 21), si no `InvalidInputError`. Actualiza la config efectiva del documento mergeando `patch`, reabre la sesión de Grouping (`reopenSession`) y re-despacha únicamente lo que el patch afecta — ver §13.18-§13.21 para el detalle por combinación de campos. Resuelve cuando el pipeline vuelve a `Ready` y **también cuando termina en `Failed`**: el fallo se informa por `PIPELINE_FAILED`, como en `importDocument`, y la promesa no rechaza (sincronizado con el código el 2026-09-30); las precondiciones sí rechazan con `InvalidInputError`. Cancelado (§13.22) también resuelve; no crea un documento nuevo ni descarta ediciones. Patch vacío, con campos no soportados, o idéntico a la config efectiva → ver §13.21. **Un patch con `ner` y `ocr` a la vez se rechaza** con `InvalidInputError` (ADR-081): la equivalencia que ADR-038 §5 regla 4 prometía nunca se implementó, así que en vez de producir un resultado silenciosamente incorrecto se pide componer dos llamadas, **OCR primero** — ver §13.30.
- `runtime?: CoreRuntimeOptions` (ADR-036 §2): factories de `Worker` por motor: ver `Contracts.md` §3.5. Sin factory para un kind, ese pool despacha in-process (comportamiento de Hito 9).
- `previewEdit(documentId, request)` (ADR-170 §2): **delegación pura** en `GroupingEngine.previewEdit`, sin estado propio, sin emitir y sin pasar por `reopenSession`. Sincrónico. `documentId` sin sesión → `InvalidInputError` (lo lanza el motor). Mismo patrón que `findText` (ADR-061 §8 errata).
- `addManualEntity(documentId, request)` y la eliminación (ADR-171 §4): **antes** de `reopenSession`, llama a `grouping.liftRemoval(documentId, request.value)` — un agregado manual es una decisión nueva del usuario y revierte una eliminación previa de ese valor. La **re-aplicación** de literales retenidos tras una re-detección (ADR-061 §5) **no** la llama: así una entidad agregada a mano y después eliminada no reaparece en el próximo re-análisis.
- `createEditCheckpoint` / `restoreEditCheckpoint` / `discardEditCheckpoints` (ADR-172 §1): el Orchestrator **coordina**: delega en `grouping.createCheckpoint`/`restoreCheckpoint`/`discardCheckpoints` y guarda, **bajo el mismo id**, una copia de la lista de literales manuales retenidos (ADR-061 §5), que restaura junto con la sesión. Sin eso, deshacer un agregado manual dejaría el literal retenido y el próximo re-análisis lo recrearía. Precondición: sesión existente y `stage` fuera de `{Importing, Extracting, OCRing, Detecting, Grouping}` → si no, `InvalidInputError`. `reanalyze` descarta todos los puntos del documento **antes** de reabrir la sesión; `closeDocument` y `dispose` también. El re-render después de restaurar sale solo, por las suscripciones de ADR-044 a los eventos de Grouping.
- `addManualEntity` y los choques (ADR-174 §2, ADR-175 §3, **ADR-176 §3**): mientras dura `findLiteral`, junta el `id` de cada ocurrencia `source: Manual` que emite `ENTITY_FOUND` para ese documento (suscripción en `try/finally`). Después de `finishSession`, `grouping.manualOutcome(documentId, ids)` y su resultado va tal cual a `heldConflictIds` y `groupIds`. **El façade no compara valores ni tipos**: el criterio por `normalizedValue` y tipo de ADR-175 §3 y su errata quedan reemplazados. El invariante `occurrenceCount > 0` ⇒ alguna lista no vacía se cumple por construcción.
- **`runExport` con conflictos sin resolver** (ADR-176 §1): antes de cambiar de etapa, si `snapshot.conflicts` tiene alguno sin resolver, no llama a `export()`, no cambia de etapa (sigue `Ready`), no emite nada y loguea `warn` con `code: EXPORT_UNRESOLVED_CONFLICTS` y la cantidad en la metadata (sin valores). Mismo patrón que `EXPORT_NO_ENABLED_GROUPS` (ADR-032 §3).
- **`config.detection`** (ADR-223 §2): sin override, `DEFAULT_DETECTION_CONFIG`. `createCore` pasa cada tipo de `userTypes`, en orden, por `validateUserEntityType` contra el país y los tipos ya aceptados. Uno inválido o con la etiqueta repetida se descarta con `warn`, que lleva el `id` y el código pero no el nombre. Los formatos los valida `regex-engine` al `init` (`Regex_Engine.md` §6): un formato de un tipo descartado queda inválido y se informa en `skippedFormats`.
- **`defineDocumentEntityType` / `getDocumentEntityTypes`** (ADR-219 §5): delegación pura en `grouping.defineSessionType` / `getSessionTypes`. Sin sesión, `defineDocumentEntityType` lanza el `InvalidInputError` del motor y `getDocumentEntityTypes` devuelve `[]`, como `getSessionTypes`. Desde la v1.16.0 los tipos del documento **entran** en los puntos de restauración (ADR-225 §6): los copia y los restaura Grouping, dentro de su sesión, así que el Orchestrator no guarda nada aparte. `closeDocument` los descarta.
- **`updateDocumentEntityType` / `removeDocumentEntityType`** (ADR-225 §3 y §4):
  - **Precondición**, que chequea el Orchestrator porque es quien conoce la etapa: documento con sesión y `stage ∉ {Importing, Extracting, OCRing, Detecting, Grouping}`. Si no, `InvalidInputError`. Es la misma de `createEditCheckpoint`.
  - `updateDocumentEntityType` delega en `grouping.updateSessionType` y nada más. El re-render de las páginas afectadas sale de `ENTITY_GROUP_UPDATED`, por el camino de siempre (ADR-044, caso 27). El `GROUP_REPLACEMENT_CHANGED` que Grouping emite junto con él no lo escucha el Orchestrator (§8).
  - `removeDocumentEntityType` delega en `grouping.removeSessionType` y, si no lanzó, **descarta los literales manuales retenidos cuyo `entityType` es ese tipo** (ADR-061 §5). Sin eso, el próximo `reanalyze` volvería a emitir ocurrencias de un tipo que ya no existe. El re-render sale de `ENTITY_GROUP_REMOVED` (caso 27).
  - Un agregado a mano de ese tipo que esperaba en un choque lo resuelve Grouping como `detected`, con su `CONFLICT_RESOLVED` (`Grouping_Engine.md` caso 90). Su literal retenido es del tipo borrado, así que el descarte de arriba también lo saca. El choque deja de frenar el export (caso 46).
  - Los errores de validación los lanza el motor; el Orchestrator no los envuelve.
- **`addManualEntity` con un tipo propio** (ADR-219 §1): antes de `reopenSession`, `request.entityType` tiene que ser un `EntityType` o un tipo propio de `config.detection.userTypes` o de `getDocumentEntityTypes(documentId)`. Un tipo de otro documento, o uno que se borró o que una restauración se llevó, no está ahí. Si no, `InvalidInputError`, sin tocar la sesión.
- **Export y tipos propios** (ADR-219 §6): `ExportEngineInput.userTypes` lleva los tipos guardados y los del documento. `RenderPageProvider.renderLegend` delega en `RenderEngine.renderLegendPages` y devuelve sus imágenes.
- **`validateFormatsFile(text, country)`** (ADR-223 §6) vive en `src/formats-file.ts`: parsea el JSON y valida `kind`, `version`, la forma, cada tipo con `validateUserEntityType` contra `country` y los demás tipos del archivo, y cada formato con `validateFormat` contra los tipos del archivo. No lanza: devuelve `FormatsFileValidation`.
- **Tope de las copias de literales** (hallazgo N-4 del revisor, ADR-172 §1): cuando Grouping desaloja el punto más viejo al pasar `MAX_EDIT_CHECKPOINTS`, el Orchestrator descarta también la copia de literales retenidos de ese id. Nunca guarda más copias que puntos vivos tiene Grouping.


### 6.1 `files`: convertir archivos (ADR-257)

`IFileTools` (`Contracts.md` §3.6) lo implementa el façade en `src/file-tools.ts`, aparte del Orchestrator:
no comparten estado, y `createCore` construye los dos.

- **Pool propio**: `file-tools`, un `WorkerPool` de tamaño 1 con la factory `runtime.workers.convert`. `PoolKey` gana
  la clave y `ManagedPoolKey` la excluye, como la orientación del OCR. Al terminar cada `run`, bien, mal o
  cancelado, se termina el worker para devolver la memoria de LibreOffice. Si un `open` lo está usando, se
  termina apenas ese `open` responde. La pantalla no deja convertir mientras se abre un archivo.
  LibreOffice se abre una sola vez por `run` y no queda abierto para la conversión siguiente.
- **`open`**: `detectSourceFormat` sobre los bytes, la misma función que `importDocument`. Un Office cifrado se
  descifra con `decrypt-office` y se retiene el paquete en claro. Un PDF pasa por `pdf-tool` con `tool: "inspect"` y
  se carga en el Render Engine con el `fileId`. Si algo falla, no queda nada retenido.
- **`pageThumbnail`**: `render.rasterizePage`, con la escala que da `maxSidePx`. No emite eventos ni usa la caché de
  vistas previas (ADR-034 §1).
- **`run`**: un archivo por vez y en orden, con una **copia** del buffer retenido. Una imagen usa `convert-image`; un
  Office, `office-to-pdf`; un PDF pasa sin tocarse. `merge-pdf` hace lo mismo y une al final. Una falla va a
  `failures` y sigue el próximo.
- **De un PDF a otro formato** (ADR-258 §9, paso 2), por archivo:
  1. `pdf.readLayout` en un trabajo `pdf-layout`, con `images: true` solo para Word y PowerPoint. Corre en otro pool propio, `file-tools-pdf`, de tamaño 1 y con la factory `runtime.workers.pdf`. `PoolKey` gana la clave y `ManagedPoolKey`
     la excluye. Se termina junto con el otro.
  2. Las páginas con `needsOcr` van a `ocr.processSession`, con las imágenes de `render.rasterizePage` a
     **200 ppp**, o a `config.ocr.dpi` si es menos, y los idiomas de `config.ocr.languages`. A 300 ppp una hoja tarda un 45 % más
     y no se lee mejor. La
     anonimización sigue a `config.ocr.dpi`. Una hoja tan grande que a esa resolución pasa
     `config.ocr.maxLiveImageBytes` va con los ppp que entran. Al terminar se llama a `releaseIdleWorkers`. El
     `ctx` lleva **un bus propio**, que el façade crea para eso: los eventos `OCR_*` no llegan al bus de la
     aplicación, y cada `OCR_PAGE_FINISHED` da un `onProgress` con `reading`. El `ctx` lleva
     también `maxRetries["ocr-page"]` en 0: la hoja que agotó el plazo lo agota de nuevo. Con `OCR_TIMEOUT` u
     `OCR_PAGE_FAILED`, esa página va con `unread` y el archivo sigue: una fotocopia manchada no puede hacer perder las otras
     cien. Si fallan todas, o con otro error, como `OCR_MODEL_MISSING`, falla el archivo. Lo que no se leyó vuelve en
     `imagePages` o `unreadPages`, nunca en silencio.
     Cada pedido lleva `skipPhotoTurns`: una foto no se prueba en los cuatro ángulos (ADR-268). La anonimización no lo manda.
     **Lo leído se guarda hasta `close`** (ADR-267): otra conversión del mismo archivo manda al OCR solo las hojas que faltan, y el
     progreso cuenta solo esas. La que no se pudo leer se intenta de nuevo; si vuelve a fallar, el archivo sale con las demás.
     **Las correcciones** (ADR-273): `correctScan` las guarda aparte de lo leído, y se aplican cada vez que se piden las palabras
     de una hoja. Cambia solo `text`: con el mismo lugar y la misma confianza, el motor arma la hoja igual. `scannedPages` da lo leído sin
     ellas. Con un `run` en curso, las dos son `InvalidInputError`.
  3. Cada zona de `drawings` se dibuja con `render.rasterizePage` y su `region`, a 220 ppp. Para Excel y Markdown no hay
     dibujos, pero una página con `needsOcr` va con la hoja entera como dibujo, a 150 ppp: de esa foto salen las líneas
     de sus tablas (`Convert_Engine.md` §6.10). Una zona que falla se
     descarta con un aviso al logger, sin contenido.
  4. `convert.layoutToFile` en un trabajo `layout-to-file`.

  Un archivo que no es un PDF en el pedido es `InvalidInputError` antes de empezar.
- **Cambiar un PDF** (ADR-258 §9, paso 3): `convert.editPdf` en un trabajo `pdf-tool`, con la contraseña retenida.
  `arrange-pages` manda primero el PDF que se ordena y después los que prestan páginas, y da un solo `onProgress`, con el primer `fileId` y `done` 1 de 1. Los
  workers que abren `cropBoxes`, `splitPoints` y `formFields` se terminan con el `run` siguiente, o al cerrar el último archivo.
- **`cropBoxes`**: con `"margin"`, la página menos esa medida; si no queda al menos un 20 % de cada lado, la página
  entera. Con `"content"`, `pdf.readLayout` con `images: true` da las cajas de textos, trazos, rellenos, fotos y dibujos: sin eso no las informa, y el recorte cortaría una foto. Las imágenes se sueltan enseguida; quedan solo las cajas. La foto que cubre una hoja escaneada entera no cuenta: esa página queda como está.
  Las páginas del mismo tamaño comparten la unión de todas, más 14 pt de aire, para que sigan midiendo lo mismo. Una
  página sin nada queda entera. El resultado se guarda hasta `close`, y `crop-pages` lo reusa.
- **`splitPoints`**: `convert.splitPoints`.
- **Pasar a imágenes**: `render.rasterizePage` a 200 ppp, de a una página, con un `onProgress` con `pages` por cada
  una. Con `"jpeg"`, cada una pasa por `convert.recodeImage`. `rasterizePage` no cambia.
- **PDF a PowerPoint**: el mismo camino que el Word, con las fotos y los dibujos.
- **Limpiar, comprimir y completar**: `convert.editPdf`. **Extraer imágenes**: `convert.extractImages`; con `complete: false`,
  se descartan esas y salen las de `pdf.readLayout` con `images: true`, una vez cada una.
- **Hacer que se pueda buscar**: `pdf.readLayout` sin imágenes, el OCR del punto 2 sobre las páginas con `needsOcr`, y
  `editPdf` con `text-layer`. Cada palabra lleva su `rotation`: una hoja acostada se busca y se copia bien. Las que no se leyeron van en `unreadPages`.
- **PDF/A**: `convert.checkPdfa`. Cada página que devuelve se dibuja con `render.rasterizePage` a 200 ppp, en JPEG, y su texto sale de
  `pdf.readLayout`, o del OCR si la hoja tiene `needsOcr`. Si el OCR de una hoja falla y la hoja traía texto propio, como un sello, va ese. Después, `editPdf` con `pdfa`. Van en `imagePages`.
- **Reparar**: `open` con `repair` llama a `convert.repairPdf` y retiene lo que devuelve. Si falla, prueba con el Render
  Engine: carga el archivo, dibuja a 200 ppp las páginas que pueda y arma el PDF con `convert-image` y `text-layer`.
  `repair-pdf` entrega el buffer retenido. Un PDF que abre bien ignora `repair`. En ese segundo camino, el texto sale de
  `pdf.readLayout`, o del OCR si la página no tiene; la hoja puede cambiar de tamaño, sin deformarse, y si el original tenía contraseña se
  vuelve a poner.
- **Una página de PDF/A o de un PDF reparado cuyo texto no se pudo leer** queda como imagen, sin texto. No hace fallar el archivo.
- **Formatos viejos**: `detectSourceFormat` los sigue rechazando, y su resultado gana `legacy?: LegacyOfficeFormat`. Solo
  `files.open` lo mira; `importDocument` no cambia, y un test lo comprueba. `to-pdf` y `merge-pdf` los aceptan;
  `update-office` usa `convert.updateOffice`.
- **`convert-images`**: por archivo, `convert.recodeFile` en un trabajo `recode-image`. Un TIFF de varias páginas da una
  imagen por página, con `part`. Una sola página va sin `part`.
- **`formFields`**: `convert.readFormFields`. Se guarda hasta `close`.
- **`compare`**: lee los dos como para el Word, de a uno, y manda `compareFiles` en un trabajo `compare-files`. Al terminar
  suelta las fotos: solo quedan las diferencias.
- **Memoria de una conversión larga**: las fotos y los dibujos de una página se sueltan apenas pasan al worker que arma el
  archivo. Nunca hay dos copias de las de todo el documento. Antes de leer escaneos se terminan los workers del
  conversor que estén ociosos: el que arma el archivo se crea de nuevo después (ADR-261 §4).
- **`cropBoxes`, `splitPoints`, `formFields` y `compare` con un `run` en curso** son `InvalidInputError`, como un segundo `run`.
- **Los eventos del bus** que emite el motor al convertir una imagen (`CONVERSION_PAGE_FINISHED`) o al descifrar un
  Office (`OFFICE_PASSWORD_REQUIRED`) llevan el `fileId`. El Orchestrator y la UI ignoran los de un id que no es un
  documento suyo. `files` no traduce nada a eventos de pipeline.
- **Si falla la unión misma**, y no un archivo, `run` rechaza con ese error.
- **`close`** y `dispose` sueltan los buffers y descargan el PDF del Render Engine. Cerrar un archivo con un `run` en
  curso que lo usa lo cancela.

| Nombre | Archivo |
|---|---|
| `files.open recognizes the format by content and reads a PDF` | `file-tools.test.ts` |
| `files.open rejects a missing or wrong password and retains nothing` | `file-tools.test.ts` |
| `files.run to-pdf converts each file in order and reports progress` | `file-tools.test.ts` |
| `files.run keeps going after a file fails` | `file-tools.test.ts` |
| `files.run merge-pdf returns no output when a file fails` | `file-tools.test.ts` |
| `files.run rejects a second run while one is active` | `file-tools.test.ts` |
| `cancelling files.run leaves the files open and ends the worker` | `file-tools.test.ts` |
| `files.pageThumbnail scales the longest side and rejects a non-PDF` | `file-tools.test.ts` |
| `files.close and dispose release buffers and rendered documents` | `file-tools.test.ts` |
| `files emits no pipeline events` | `file-tools.test.ts` |
| `files.run converts a PDF to each format` | `file-tools-layout.test.ts` |
| `files.run reads scanned pages with OCR and reports reading` | `file-tools-layout.test.ts` |
| `files.run keeps OCR events off the application bus` | `file-tools-layout.test.ts` |
| `files.run keeps going when a scanned page cannot be read` | `file-tools-layout.test.ts` |
| `files.run fails when no scanned page can be read` | `file-tools-layout.test.ts` |
| `files.run does not retry a page that timed out` | `file-tools-layout.test.ts` |
| `files.run reads each scanned page once while the file is open` | `file-tools-layout.test.ts` |
| `files.run tries an unread page again and keeps the ones already read` | `file-tools-layout.test.ts` |
| `files.scannedPages returns what the OCR read, without corrections` | `file-tools-layout.test.ts` |
| `files.correctScan changes the words of the next run without reading again` | `file-tools-layout.test.ts` |
| `files.correctScan replaces the earlier corrections and rejects a wrong one` | `file-tools-layout.test.ts` |
| `files.scannedPages and correctScan reject a non-PDF and a run in progress` | `file-tools-layout.test.ts` |
| `files.run rasterizes drawings only for Word and for scans` | `file-tools-layout.test.ts` |
| `files.run rejects a non-PDF in a PDF conversion` | `file-tools-layout.test.ts` |
| `the PDF workers end before the scanned pages are read` | `file-tools-layout.test.ts` |
| `cancelling a PDF conversion ends both workers and the OCR` | `file-tools-layout.test.ts` |
| `files.run edits each PDF with its own password` | `file-tools-edit.test.ts` |
| `files.run arrange-pages sends the sources in order` | `file-tools-edit.test.ts` |
| `files.cropBoxes shares one size and run reuses it` | `file-tools-edit.test.ts` |
| `files.splitPoints returns the cuts that run applies` | `file-tools-edit.test.ts` |
| `files.run pdf-to-images reports each page` | `file-tools-edit.test.ts` |
| `files.run rejects unprotecting an open PDF` | `file-tools-edit.test.ts` |
| `files.run number-pages and watermark-pdf send their options to each file` | `file-tools-edit.test.ts` |
| `files.run extract-images falls back to the page reader` | `file-tools-edit.test.ts` |
| `files.run make-searchable reads only pages without text` | `file-tools-final.test.ts` |
| `files.run pdf-to-pdfa draws only the pages that need it` | `file-tools-final.test.ts` |
| `a sideways scan keeps the rotation of its words in the text layer` | `file-tools-final.test.ts` |
| `a scan that cannot be read keeps the text it already had` | `file-tools-final.test.ts` |
| `files.open repairs a damaged PDF and run returns it` | `file-tools-final.test.ts` |
| `old Office formats open here and importDocument still rejects them` | `file-tools-final.test.ts` |
| `files.formFields and fill-pdf round trip` | `file-tools-final.test.ts` |
| `files.compare reads both files and returns differences` | `file-tools-compare.test.ts` |
| `cancelling files.compare leaves both files open` | `file-tools-compare.test.ts` |

---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `DOCUMENT_IMPORTED` | al iniciar `importDocument` | `DocumentImported` | async | sí |
| `PIPELINE_STAGE_CHANGED` | en cada transición de etapa | `PipelineStageChanged` | async | sí |
| `PIPELINE_PROGRESS` | progreso granular por página/etapa | `PipelineProgress` | async | sí |
| `PIPELINE_READY` | al recibir `GROUPING_FINISHED` (puede repetirse por documento: una vez por `reanalyze` exitoso, ADR-038 §5) | `PipelineReady` | async | sí |
| `PIPELINE_CANCELLED` | cancelación completada en todos los pools | `PipelineCancelled` | async | sí |
| `PIPELINE_FAILED` | error fatal no recuperable de cualquier etapa | `PipelineFailed` | async | sí |

Canal: `EventChannel.Pipeline`.

## 8. Eventos que consume

| Evento (canal) | Acción |
|---|---|
| `PAGE_PARSED`, `DOCUMENT_PARSED`, `PDF_PASSWORD_REQUIRED`, `PDF_INVALID` (`pdf`) | progreso; decidir OCR vs detección; en password-required, dejar el stage en `Extracting` a la espera de `retryWithPassword` (la UI se suscribe al canal `pdf` directamente, ADR-034 §4); abortar en invalid |
| `OCR_STARTED`, `OCR_PAGE_FINISHED`, `OCR_FINISHED`, `OCR_PAGE_FAILED` (`ocr`) | progreso; **fusión mediada**: leer `ctx.cache` e invocar la función pura `fuseOcrPage` con el `Document` retenido, persistiendo el resultado (ADR-014, ADR-041); al `OCR_FINISHED`, iniciar detección |
| `REGEX_FINISHED` (`regex`), `NER_PAGE_FINISHED`, `NER_FINISHED` (`ner`) | progreso; bookkeeping de fin de detección; si `ner.enabled === false`, tras `REGEX_FINISHED` invocar `grouping.finishSession(documentId)` (ADR-034 §2) |
| `ENTITY_GROUP_CREATED`, `ENTITY_GROUP_UPDATED`, `ENTITY_GROUP_REMOVED` (`grouping`) | actualizar el mapa `groupId → Set<pageIndex>` del documento y marcar sucias las páginas afectadas (actuales ∪ previamente conocidas del grupo); flush coalescido por microtask salvo en etapas pre-`Ready` (ahí cubre el seed de `GROUPING_FINISHED`) — ADR-044, §13 casos 26–27 |
| `GROUPING_FINISHED` (`grouping`) | emitir `PIPELINE_READY`, stage → `Ready`; **seed del preview anonimizado** (ADR-044): `renderPage({ kind: "anonymized", mode: "preview" })` por cada página con ≥ 1 reemplazo habilitado según `grouping.getSnapshot` — también en la vía suprimida por cancelación de `reanalyze` (§13.22, ADR-038 §6) |
| `PREVIEW_UPDATED` (`render`) | registrar `canvasBlobUrl` por clave `(documentId, pageIndex, kind)` y revocar el URL anterior de esa clave (ADR-034 §5) |
| `PREVIEW_PAGE_FAILED`, `RENDER_FINISHED`, `RENDER_FAILED` (`render`) | según `06_Pipeline.md` §10/§12: preview fallido → placeholder en UI; `RENDER_FAILED` agotado el reintento → `EXPORT_FAILED` (que devuelve el documento a su etapa, ADR-277 §1) |
| `EXPORT_REQUESTED` (`ui`) | armar `ExportEngineInput` + `RenderPageProvider` preconfigurado con las `options` e invocar `ExportEngine.export()` directamente; si hay un export en curso, encolar (ADR-032 §2) |
| `EXPORT_FINISHED`, `EXPORT_FAILED` (`export`) | stage → `Done`, registrar/revocar `blobUrl` por `documentId` / el stage vuelve al que tenía antes de `Exporting` (`Ready` o `Done`), sin `PIPELINE_FAILED` (ADR-277 §1). La UI lee el error del payload. |
| `CANCEL_REQUESTED` (`pipeline`) | abortar `AbortRegistry` + `CANCEL` a pools + `PIPELINE_CANCELLED` |
| `DOCUMENT_CLOSED` (`ui`) | `closeDocument`: `RenderEngine.unloadDocument(documentId)` + soltar buffer retenido, liberar caches y revocar todos los blobUrls (ADR-021 §7, ADR-030, ADR-034 §5; `PdfEngine` sin liberación por documento desde ADR-041); Grouping se limpia solo (suscripción propia) |
| `WORKER_JOB_TIMEOUT`, `WORKER_POOL_SATURATED` (`workers`) | reintento/cancelación según config; backpressure (pausar ingest hasta que la cola baje del 50%) |

El Orchestrator **no** escucha `ENTITY_FOUND` (interno Regex/NER → Grouping) ni `GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED` (redundantes para la mediación: sus dos únicos puntos de emisión en Grouping acompañan siempre a un `ENTITY_GROUP_UPDATED` — ADR-044 §Contexto).

---

## 9. Entradas

`ImportDocumentInput` (ver §6). Restricciones:

- `buffer.byteLength > 0`; si no, rechaza con `InvalidInputError` sin emitir eventos.
- `documentId` único en la sesión; repetirlo con un documento abierto rechaza con `InvalidInputError`.
- `input` `null`/`undefined` → `InvalidInputError`.

## 10. Salidas

No retorna datos de documento. Expone:

- `PipelineState` inmutable vía `getState(documentId)` (`03_Data_Model.md` §17). Lanza `InvalidInputError` si el `documentId` no existe.
- Eventos del canal `pipeline` (§7).
- Efectos: blobUrls creados/revocados en el host, jobs despachados a pools.

---

## 11. Errores posibles

El Orchestrator define **un solo código propio**, `FORMAT_UNSUPPORTED` (ADR-238 §4). Para todo lo demás propaga `SerializedEngineError` de los motores dentro de `PIPELINE_FAILED` y usa los códigos genéricos de `core/Contracts.md` §4.

| Code | Cuándo | Recuperable | Acción |
|---|---|---|---|
| `FORMAT_UNSUPPORTED` | el archivo no se reconoce, o se reconoce como un formato que no se admite (ADR-238 §2); `details.reason` dice cuál | no | `PIPELINE_FAILED` inmediato, como `PDF_INVALID` (§13 caso 4bis); la UI muestra el aviso de esa `reason` |
| `INVALID_INPUT` | input inválido en `importDocument`/`getState` | no | bug del caller |
| `ENGINE_NOT_INITIALIZED` | uso antes de `createCore` completo | no | bug del caller |
| `ENGINE_DISPOSED` | uso tras `dispose()` | no | bug del caller |
| `CANCELLED` | etapa abortada por cancelación | – | flujo normal de cancelación |
| (propagados) | cualquier `EngineError` fatal de un motor | según `retryable` | reintento según `05_Worker_Architecture.md` §5; agotado → `PIPELINE_FAILED` |

---

## 12. Consideraciones de rendimiento

**ADR-253, sesiones en segundo plano.** Con `deferPreview` la importación
omite la carga inicial de Render para texto nativo, la preparación de vistas y
el precalentado. OCR sí puede usar Render. El cliente llama a `suspendPreview`
al final del turno para soltar también esa carga. Solo se suspenden sesiones
en Ready o Done sin exportación en curso. Se revocan las URL de preview y se
descartan las llegadas tardías. Los datos de edición y exportación sobreviven.
Antes de mostrar de nuevo la sesión, el cliente espera la suspensión y luego
`resumePreview`. El Core vuelve a preparar las sustituciones desde el snapshot
actual, sin rasterizar el documento entero ni emitir otro PIPELINE_READY.


- Corre en **main thread**: solo coordina; nunca ejecuta trabajo pesado (A-9). Todo lo pesado va a pools.
- Creación perezosa de pools (`05_Worker_Architecture.md` §8); dispose tras 60 s idle.
- Prioridades de jobs por visibilidad de página (`05_Worker_Architecture.md` §6.2): la priorización por visibilidad la aplica **Render** al despachar a su pool (recibe `RENDER_REQUESTED` con los `pageIndices` visibles); el Orchestrator no se suscribe a `RENDER_REQUESTED` (errata corregida, ADR-034 §7).
- Si `deviceMemory < 4` GB o `hardwareConcurrency < 4`: pools reducidos y OCR/NER serializados (`07_Performance_Strategy.md` §5.1).
- Regex y Grouping en main thread (< 5% del total, `06_Pipeline.md` §14); si crecen, migran a pool vía ADR.
- Los `ArrayBuffer`/`ImageData` viajan como `Transferable` (zero-copy); el Orchestrator garantiza no reutilizar buffers transferidos. Con pools in-process (ADR-035) la transferencia igual ocurre **dentro** del motor (pdfjs-dist transfiere el buffer a su worker interno), así que la garantía se cumple entregando siempre una copia (`slice(0)`) del buffer retenido a `PdfEngine.process` y a `RenderEngine.loadDocument` — nunca el original (v1.2.1; costo: una copia transitoria por entrega, el pico de memoria ya estaba presupuestado en `06_Pipeline.md` §3).
- Handlers del bus no bloqueantes (< 1 ms de trabajo propio; el resto se delega).

- **La caché LRU no expulsa lo que acaba de guardar (ADR-145 §1, §3).** `LruCache.evictIfNeeded` recorre desde la entrada más antigua y se detiene antes de la recién insertada. Si, expulsado todo lo demás, esa entrada sigue superando `maxBytes`, se queda y la caché queda por encima de su presupuesto **por esa única entrada** hasta el próximo `set`/`delete`. `set` valida `bytes`: tiene que ser finito y no negativo, y un valor inválido lanza `InvalidInputError` en vez de normalizarse a cero. `bytes` sigue siendo opcional en `ICache`. Con esta regla, el `warn` de `handleOcrPageFinished` ("sin ocr-words en cache") es inalcanzable en el camino normal; se conserva como guard defensivo, cubierto por un test que lo fuerza.
---

## 13. Casos límite

1. **PDF sin páginas textless**: salta la etapa OCR **si además `ocrRegions` está vacío** (ADR-065). Con regiones, la etapa OCR corre igual aunque `textlessPages` esté vacío: es exactamente el documento que motivó ADR-065 (texto nativo en todas las páginas, una con una imagen sin explicar).
2. **Todas las páginas textless**: `sourceKind = "scanned"`; OCR de todas antes de detección.
3. **`PDF_PASSWORD_REQUIRED`**: stage queda en `Extracting`; la UI llama `retryWithPassword`; el pipeline reintenta desde la etapa 1. El fallo de extracción se reconoce **por `code`** (`isEngineErrorCode(err, EngineErrorCode.PDF_PASSWORD_REQUIRED)`), nunca por `instanceof PdfPasswordRequiredError`: con transporte real el error llega deserializado y el `instanceof` da `false`, con lo que el caso caía a `PIPELINE_FAILED` (v1.5.2, ADR-049). El despacho de `pdf-parse` **no** lleva `isRetryable` propio: el predicado por defecto del pool alcanza, porque `PdfPasswordRequiredError.retryable === false` (ADR-049 §4) y el flag sí sobrevive al boundary. `retryWithPassword` **reescribe `retainedInputs`** con el input que incluye la contraseña (v1.5.3, ADR-050 §4): todo lo que corre después lee de ahí — `ensureRenderDocumentLoaded` la pasa a `RenderEngine.loadDocument`, sin lo cual el documento protegido se abre en `PdfEngine` pero no en Render, y el pipeline muere igual con el banner genérico.
4. **`PDF_INVALID`**: `PIPELINE_FAILED` inmediato; recursos de la importación liberados. Desde ADR-238 queda para lo que el reconocimiento de formato dio como PDF y pdf.js no puede abrir.

4bis. **Formato no admitido (ADR-238 §4)**: el reconocimiento de §2 no reconoce el archivo, o lo reconoce como un formato que no se admite. Después de `DOCUMENT_IMPORTED`, `PIPELINE_FAILED` inmediato con `UnsupportedFormatError` serializado y su `details.reason`; recursos liberados; no se despacha nada al pool `pdf`. La regla de transición de ADR-238 §6 terminó con el PR 2 de la 1.2: todo formato admitido tiene su camino de entrada.

4ter. **Imagen suelta (ADR-239)**: conversión en `Importing` (§2), progreso por página, pool `convert` terminado al final y PDF intermedio retenido. Si el motor lanza `IMAGE_TOO_LARGE`, `IMAGE_DECODE_FAILED` o `CONVERT_TIMEOUT`: `PIPELINE_FAILED` inmediato con el error serializado, pool terminado y recursos liberados, sin despachar al pool `pdf`.

4quater. **Office (ADR-240)**: `convert-office` en `Importing`, con el progreso de 0 a 1. Un Excel o un PowerPoint termina el pool al recibir el PDF. Con `OFFICE_CONVERT_FAILED` o `CONVERT_TIMEOUT`: `PIPELINE_FAILED`, pool terminado y recursos liberados, sin despachar al pool `pdf`.

4quinquies. **Office cifrado (ADR-242 §3)**: `decrypt-office` sin contraseña → `OFFICE_PASSWORD_REQUIRED`, stage en `Importing`. `retryWithPassword` con la equivocada → el mismo evento con `incorrect: true`, y se puede volver a intentar. Con la correcta → `source-format.ts` sobre el paquete y `convert-office`. Un `.docm` adentro da `UnsupportedFormatError` con `office-variant` (caso 4bis). `office-encryption` termina en `PIPELINE_FAILED` sin pedir la contraseña. La contraseña no queda en `retainedInputs` ni en ningún otro estado.

4sexies. **Word (ADR-243 §7 y §9)**: el pool `convert` queda vivo hasta después de `align-docx`. Sin texto que LibreOffice no dibuja, no hay páginas extra y el PDF retenido es el intermedio. Con páginas extra, van al final con `origin: "unseen-text"`, el PDF retenido es `mergedPdf` y `RenderEngine.loadDocument` recibe ese. `docxTextLength > docxMaxChars` → `docxUnavailable: "too-large"`, sin `align-docx`. `align-docx` que falla → `docxUnavailable: "align-failed"`, sin páginas extra y sin `PIPELINE_FAILED`.
5. **OCR falla en una página tras reintentos**: esa página queda sin texto; la detección la salta; el pipeline continúa con warning (no `PIPELINE_FAILED`). **Si lo que falló fue una región** (ADR-065 §9), la página **conserva su texto nativo** y su `requiresOCR` sigue en `false`: lo único que se pierde es el contenido de esa región, con `ocrCompleted = false`.
6. **NER desactivado en settings**: la etapa 5 se salta; tras `REGEX_FINISHED` el Orchestrator invoca `grouping.finishSession(documentId)` y Grouping emite `GROUPING_FINISHED` con solo lo de Regex (ADR-034 §2).
7. **NER falla en una página**: se descartan las ocurrencias NER de esa página; las Regex se conservan.
8. **Cancelación durante cualquier etapa**: aborto de todos los jobs del `documentId`, `PIPELINE_CANCELLED`, estado `Cancelled`, documento queda cargado en el último estado estable. **`Cancelled` es terminal (ADR-134)**: abortar la señal no detiene los jobs ya despachados, y sus handlers seguían llamando `setStage`/`emitProgress` — el usuario veía "Cancelado" y medio segundo después el pipeline reportando progreso otra vez. Ningún evento tardío pisa el stage ni emite progreso para un documento cancelado. Lo que esto **no** hace es detener el trabajo en vuelo: eso pide que cada kernel mire su `AbortSignal`, y sigue pendiente.
9. **Cancelación durante export**: el `PDFDocument` parcial se descarta; no se emite `EXPORT_FINISHED`. El documento **vuelve a la etapa que tenía** (`Ready` o `Done`), con `PIPELINE_STAGE_CHANGED` y después `PIPELINE_CANCELLED`, y se puede volver a exportar: la revisión no se pierde. Los exports encolados detrás se descartan, y la señal del documento se renueva, como en el caso 22. Vale también si se cancela mientras el export se prepara. Antes quedaba en `Cancelled`, que es terminal, sin poder exportarse (2026-12-22). Un export cancelado **nunca** deja resultado, aunque su motor termine igual: hasta que se cierra su llamada, un `EXPORT_FINISHED` suyo se descarta con su blob revocado, un `EXPORT_FAILED` suyo se ignora, y el export siguiente no empieza (2026-12-24).
10. **Doble `EXPORT_REQUESTED`**: el segundo se encola y corre al terminar el primero.
11. **`DOCUMENT_CLOSED` con pipeline corriendo**: equivale a cancelar + liberar todo. **Invariante (v1.5.4, ADR-052 §1)**: tras el cierre no queda vivo **ningún** blob URL de ese documento — ni los vigentes al momento del barrido, ni los que lleguen después en un `PREVIEW_UPDATED`/`EXPORT_FINISHED` tardío (esos los revoca el guard de los handlers, §8). El cierre **no** espera a los renders en vuelo: los aborta y sigue (`DOCUMENT_CLOSED` tiene que ser inmediato — la UI lo usa para volver al estado vacío).
12. **Segundo `importDocument` con otro documento** (ADR-252). Mientras se analiza el anterior, incluso si espera contraseña, rechaza con `InvalidInputError`. Al llegar a `Ready` queda libre el turno. Los resultados siguen disponibles hasta el cierre individual. El id de un documento abierto sigue reservado (§9).
13. **`WORKER_POOL_SATURATED`**: pausa el ingest de jobs de ese tipo hasta que la cola baje del 50%; no OOM.
14. **Worker crashea**: el pool lo reemplaza y reintenta si `retryable` (`05_Worker_Architecture.md` §9); el Orchestrator solo observa.
15. **Edición del usuario mientras NER corre**: los eventos `ui` fluyen a Grouping sin pasar por el Orchestrator; el pipeline no se ve afectado.
16. **`getState` de documento inexistente**: `InvalidInputError`.
17. **`dispose()` global**: cancela todo, dispone todos los engines y pools, dessuscribe todos los handlers.
18. **`reanalyze` con `ner.enabled: false → true`**: stage → `Detecting`; `grouping.reopenSession(documentId, { expectRegex: false, expectNer: true })`; solo NER se despacha sobre el documento retenido; `NER_FINISHED` → auto-finish → `Ready`. Regex no se re-corre (ADR-038 §5.1).
19. **`reanalyze` con `ner.enabled: true → false`**: stage → `Grouping` (transitorio, sin despacho asíncrono); `reopenSession(..., { expectRegex: false, expectNer: false })` + `dropOccurrences(documentId, { source: DetectionSource.NER })` + `finishSession(documentId)` directo → `Ready` (ADR-038 §5.2).
20. **`reanalyze` con `ocr.languages`** (documento con páginas `requiresOCR` **o con `ocrRegions` retenidas**, ADR-065 §8 — las páginas con región tienen `requiresOCR === false` y quedarían afuera del filtro, volviendo el `reanalyze` un no-op silencioso si el OCR del documento fue solo por región): stage → `OCRing`; `dropOccurrences` de las páginas afectadas (todas sus ocurrencias, incluidas Regex); re-rasterización + OCR + `fuseOcrPage` (páginas enteras) o `fuseOcrRegion` (páginas con región, re-rasterizadas con su `bbox`) según corresponda; stage → `Detecting`: Regex sobre el documento completo (el dedup de Grouping descarta los duplicados de páginas intactas) + NER solo sobre las páginas re-OCR si está activo → `Ready` (ADR-038 §5.3). **Sin páginas `requiresOCR` y sin regiones retenidas**: no-op (nada que re-detectar). Que la guarda mire la unión y no solo `requiresOCR` es lo que evita el no-op silencioso de ADR-065 §8.
21. **`reanalyze` con `stage` fuera de `{Ready, Done, Failed}`** (un `reanalyze`/`importDocument` ya en curso): `InvalidInputError`, sin efectos — esto además hace que un segundo `reanalyze` concurrente se rechace solo (durante una corrida el stage está en `Detecting`/`OCRing`/`Exporting`/etc.). Se rechaza igual si hay un export en espera, como el que se pide mientras se cierra uno cancelado (caso 9): arrancaría a mitad del reanálisis, con los grupos a medias. `Done` aceptado desde ADR-040 (equivalente operativo de `Ready`; habilita `SettingsDialog` post-export). Patch vacío o con campos no soportados por `ReanalyzeConfigPatch`: `InvalidInputError`. Patch idéntico a la config efectiva vigente: no-op, resuelve sin emitir eventos (ADR-038 §1).
22. **`CANCEL_REQUESTED` durante un `reanalyze`**: se abortan los jobs OCR/NER en vuelo; las ocurrencias ya mergeadas se conservan; el Orchestrator invoca `grouping.finishSession` (renumeración determinista) **antes** de emitir `PIPELINE_CANCELLED`, suprimiendo el `PIPELINE_READY` derivado de ese `GROUPING_FINISHED`; el stage final es `Ready`, no `Cancelled` — a diferencia de cancelar un `importDocument` (caso 8), acá sí hay un estado editable previo al que volver (ADR-038 §6).
23. **Un motor deja detached el buffer que recibió** (pdfjs-dist transfiere a su worker interno, v1.2.1): sin efecto sobre el resto del pipeline — cada motor recibió su propia copia (`slice(0)`); el buffer retenido del Orchestrator sigue íntegro (`byteLength > 0`) para `retryWithPassword`, `runOcrStage` y `runExport`.
24. **Fallo en la preparación del export** (`ensureRenderDocumentLoaded` o `getSnapshot` lanzan, o no hay buffer retenido con el documento aún presente): el Export Engine no llegó a correr, así que el Orchestrator emite `EXPORT_FAILED` con el error serializado y el documento queda en la etapa que tenía, sin `PIPELINE_FAILED` (ADR-277 §1, reemplaza lo decidido en v1.2.1). **Nunca** un unhandled rejection ni un pipeline congelado en `Ready`/`Exporting`. El guard «documento no disponible» (carrera con `DOCUMENT_CLOSED`) sigue siendo warn + return: ahí no hay a quién avisarle.
25. **Documento con texto nativo, sin páginas `textless`**: `RenderEngine.loadDocument` se invoca al cerrar la etapa de extracción (antes de `Detecting`), simétrico al caso 2 (OCR) — ya no queda diferido hasta el export (v1.4.1). Evita que el primer `RENDER_REQUESTED` (la UI lo emite en cuanto el pipeline llega a `Ready`) se descarte en silencio por documento no cargado (`Render_Engine.md` §8).
26. **Seed del preview anonimizado (ADR-044)**: los `ENTITY_GROUP_*` que llegan durante las etapas pre-`Ready` (`Importing`/`Extracting`/`OCRing`/`Detecting`/`Grouping`) solo actualizan el mapa y acumulan; ningún render se dispara hasta el seed de `GROUPING_FINISHED`. Como esa cascada es síncrona hasta `Ready` y `renderPage` registra su input síncrono (`rememberInput` antes de cualquier `await`), el primer `RENDER_REQUESTED` de la UI reconstruye con reemplazos reales. Los seeds son invocaciones directas: inmunes al supersede de `RENDER_REQUESTED` (`Render_Engine.md` §13 caso 21). Páginas sin ningún reemplazo habilitado no se siembran (anonymized = original; la reconstrucción default con `[]` ya es correcta).
27. **Flush incremental (ADR-044)**: fuera de las etapas pre-`Ready` — incluye `Ready`, `Done` y `Exporting` (caso 15: la edición fluye a Grouping sin pasar por el pipeline) — las páginas sucias se procesan en un flush por microtask: una ráfaga de `ENTITY_GROUP_UPDATED` (regla `type`, merge, renumeración) produce **un** render por página afectada. `ENTITY_GROUP_REMOVED` (payload sin `members`) toma las páginas del mapa retenido. Un toggle off→on queda correcto por construcción: el flush recomputa del snapshot, no de un estado filtrado previo. Fallo de un render del flush: `warn` + continuar.
28. **Documento con `ocrRegions` (ADR-065)**: la etapa OCR arma un `OcrPageRequest` con `region: region.bbox` (ADR-143 §1) para cada región; el productor que este componente le pasa a `processSession` rasteriza **solo el recorte** cuando `OcrEngine` lo pide, lo manda a OCR como cualquier página y fusiona con `fuseOcrRegion`, que traslada las palabras por el origen de la región y las **concatena** con las nativas. `requiresOCR` de esa página sigue en `false` y `ocrCompleted` pasa a `true` (invariante relajado, `03_Data_Model.md` §4). El progreso de la etapa cuenta `textlessPages.length + ocrRegions.length`.
30. **`reanalyze` con `ner` y `ocr` en el mismo patch** (ADR-081): rechaza con `InvalidInputError` en `validateReanalyzePatch`, o sea **antes** de tocar cualquier estado — no actualiza la config efectiva, no emite ningún evento, no cambia el `stage`. Motivo: con ambos campos se entraba solo por `runReanalyzeOcrFlow`, que por diseño toca únicamente las páginas re-OCR; apagar NER dejaba sus ocurrencias vivas en el resto del documento, y encenderlo solo lo corría sobre las páginas escaneadas. Los dos fallaban en silencio, con el pipeline llegando a `Ready`. El resultado que la regla retirada prometía se obtiene con dos llamadas secuenciales (`{ocr}` y después `{ner}`), que es lo que `SettingsDialog` hace desde el PR6 del Hito 10 — el orden importa: al revés, el flujo de NER correría sobre un texto que el OCR posterior invalida.
31. **Página en `textlessPages` y en `ocrRegions` a la vez**: no puede ocurrir — los dos conjuntos son disjuntos por contrato de `PdfEngineOutput` (ADR-065 §4). Si un `PdfEngineOutput` los trajera solapados sería un bug de `pdf-engine`: el Orchestrator no lo compensa, y la doble fusión fallaría ruidosamente por los guards espejo de `fuseOcrPage`/`fuseOcrRegion`.
32. **Precalentado de la página 1 al llegar a `Ready` (ADR-151; una vez por documento desde ADR-189 §3)**: `handleGroupingFinished` dispara `prewarmFirstPagePreview` solo la **primera** vez que el documento llega a emitir `PIPELINE_READY`: un `Ready` posterior (agregado manual, reanálisis, eliminar o restaurar) no vuelve a precalentar, y la marca muere con `closeDocument`. Además, solo cuando la cascada llega a emitir `PIPELINE_READY` — un documento que corta antes por `state.cancelRequested` (caso 22, reanalyze cancelado) no precalienta nada, porque ese camino retorna antes de la línea que lo invoca. El fallo del render precalentado es best-effort: se loguea y no toca `stage` ni emite `PIPELINE_FAILED`, igual que el seed/flush del preview mediado (ADR-044, casos 26/27).
33. **Baja del pool de OCR al terminar `runOcrStage` (ADR-157)**: `this.engines.ocr.releaseIdleWorkers()` corre en un `finally` que envuelve toda la etapa. **Camino feliz**: `processSession` ya resolvió con todas las páginas asentadas, el pool está ocioso, la baja ocurre — el próximo `reanalyze` con `ocr.languages` (caso 20) reconstruye el pool perezoso y paga la recarga del modelo. **Cancelación o fallo a mitad de etapa**: la llamada puede encontrar el pool NO ocioso (un job todavía en vuelo) — `releaseIdleWorkers()` trae su propia guarda y no hace nada en ese caso, sin lanzar ni enmascarar el error/cancelación real de la etapa; la memoria la libera el temporizador de ADR-080 (60 s) como hasta hoy. Ninguna de las dos ramas dispone el motor (`dispose()`): sigue usable en ambas.
34. **Página completa con `ocrDpiCap = 200` y config 300** (ADR-163): el descriptor lleva `dpi: 200`, la reserva se estima a escala `200/72` y el productor rasteriza a esa misma escala.
35. **Cap ausente, inválido, cap 400 con config 300 o request de región** (ADR-163): todos conservan `dpi: 300` y `scale: 300/72`; inválido incluye no numérico, no finito o `<= 0` recibido a través del boundary superficial.
36. **Dos páginas con caps distintos** (ADR-163): cada invocación del productor deriva la escala de su propio `request.dpi`; una escala global capturada es una regresión aunque el primer request pase.
37. **`runDetectionStage` no da de baja el pool de NER** (ADR-167, reemplaza el caso de ADR-166): la etapa termina sin ninguna llamada de baja sobre NER, en éxito, cancelación o fallo. El pool se libera solo cuando lleva `nerIdleDisposeMs` sin trabajo, y un documento o reanálisis que llega antes lo encuentra con el modelo cargado. El caso que agregó ADR-166 salió numerado **35**, repitiendo el número del caso de ADR-163 que ya existía; se retiró de ese lugar y el 35 vuelve a ser solo el de ADR-163.
38. **Eliminar y re-analizar (ADR-171 §3-§4)**: una entidad agregada a mano (su literal queda retenido, ADR-061 §5) y después eliminada por `GROUP_REMOVE_REQUESTED` **no** reaparece tras un `reanalyze`: la re-aplicación del literal emite su `ENTITY_FOUND` y Grouping lo descarta por la supresión. Un `addManualEntity` posterior del mismo valor sí la vuelve a crear, porque llama a `liftRemoval`.
39. **Deshacer un agregado manual (ADR-172 §1)**: `createEditCheckpoint` → `addManualEntity(v)` → `restoreEditCheckpoint` deja la sesión **y** la lista de literales retenidos como antes; un `reanalyze` posterior **no** recrea `v`.
40. **Los puntos no cruzan un re-análisis (ADR-172 §1)**: tras `reanalyze`, restaurar un punto anterior → `InvalidInputError`. `createEditCheckpoint` durante una pasada (`Detecting`, etc.) → `InvalidInputError`.
41. **Agregado manual que choca (ADR-174 §2)**: `addManualEntity(v)` donde `v` se superpone con una detección de Regex de otro tipo → `occurrenceCount > 0`, `heldConflictIds` con el id del conflicto, y ningún grupo nuevo con `v`. Sin choque, `heldConflictIds` es `[]`.
42. **Copias de literales acotadas (ADR-172 §1)**: tras `MAX_EDIT_CHECKPOINTS + 1` puntos, restaurar el más viejo → `InvalidInputError` y el Orchestrator ya no guarda su copia de literales.
43. **El choque se encuentra aunque el documento tenga puntuación pegada (ADR-175 §3)**: documento con «34567891.» detectado como otro tipo; `addManualEntity({ value: "34567891", entityType: Phone })` → `heldConflictIds` con el conflicto y `groupIds` vacío. Re-agregar el mismo valor con el choque todavía pendiente devuelve el mismo id.
44. **`groupIds` (ADR-175 §3)**: agregar un valor sin choque → `groupIds` con el grupo donde quedó; agregar un valor que ya estaba en un grupo (dedup) → `groupIds` con ese grupo; valor ausente → `occurrenceCount: 0` y las dos listas vacías.
45. **Contenida y reclasificada (ADR-176 §3)**: agregar `4567-8901` como Teléfono dentro del Teléfono detectado «11 4567-8901» → `occurrenceCount: 1`, `groupIds` con el grupo contenedor, `heldConflictIds` vacío. Los casos 43-44 siguen valiendo, ahora vía `manualOutcome`.
46. **El export no sale con un choque pendiente (ADR-176 §1)**: con un conflicto `heldManual` sin resolver, `EXPORT_REQUESTED` → `export()` no se llama, la etapa sigue `Ready`, no hay `EXPORT_STARTED` ni `PIPELINE_FAILED`, y hay un `warn` con `EXPORT_UNRESOLVED_CONFLICTS`. Resuelto el conflicto, el mismo pedido exporta.

47. **`createCore` con `detection`** (ADR-223 §2): sin override, Regex y Grouping reciben `DEFAULT_DETECTION_CONFIG`. Con tipos propios, uno inválido o con la etiqueta repetida se descarta con `warn` y el resto llega. Un `reanalyze` no lo cambia.
48. **Tipos del documento** (ADR-219 §5): `defineDocumentEntityType` delega en `grouping.defineSessionType` y `getDocumentEntityTypes` en `getSessionTypes`. Sin sesión, el primero lanza `InvalidInputError` y el segundo devuelve `[]`. `closeDocument` los descarta. Frente a `restoreEditCheckpoint` vale el caso 54 (ADR-225 §6, que cambia lo que este caso decía en la v1.15.0).
49. **Agregado manual con tipo propio** (ADR-219 §1): `addManualEntity` con un tipo propio guardado o del documento funciona como con un tipo base. Con uno desconocido lanza `InvalidInputError` sin tocar la sesión.
50. **Export con tipos propios** (ADR-219 §6): `ExportEngineInput.userTypes` lleva los guardados y los del documento, y `renderLegend` devuelve las páginas de `renderLegendPages`.
51. **Funciones puras reexportadas** (ADR-220 §3): el façade exporta `isUserEntityType`, `userTypeLabel`, `validateUserEntityType`, `getCatalog`, `validateFormat`, `testFormat`, `compareFormat` y `validateFormatsFile`, y se pueden llamar sin `createCore`.
52. **`validateFormatsFile`** (ADR-223 §6):
    - un texto que no es JSON da `not_json`; un `kind` distinto, `wrong_kind`; `version: 2`, `version_newer`;
    - un formato cuyo tipo propio no viene en el archivo da `format_type_missing`;
    - un formato inválido entre varios válidos da `ok: false` para el archivo entero;
    - una raíz que no es un objeto también da `wrong_kind`;
    - una referencia de `catalogRefs` a un país que esta versión no conoce da `version_newer` (ADR-223 §6, precisión del 2026-11-20);
    - un formato cuyo tipo falta da solo `format_type_missing`, sin sumar `format_invalid` por la misma causa;
    - cada issue lleva en `path` el elemento que falla, como `types[0]` o `formats[1]`;
    - un formato con `variantNames` que no es una lista de textos da `schema_invalid`; uno cuyo `variantNames` no tiene el largo de `variants`, `format_invalid`; uno con nombres de variante válidos pasa y los conserva tal cual (ADR-233 §4);
    - un archivo válido da `ok: true` con el contenido.
53. **Editar y borrar un tipo del documento** (ADR-225 §3 y §4):
    - `updateDocumentEntityType` delega en `grouping.updateSessionType`, y las páginas de los grupos que cambiaron de reemplazo se vuelven a renderizar;
    - `removeDocumentEntityType` delega en `grouping.removeSessionType` y descarta los literales retenidos de ese tipo: un `reanalyze` posterior no vuelve a emitir sus valores;
    - con una pasada de detección en curso, o sin sesión, los dos lanzan `InvalidInputError` sin llamar al motor;
    - un `id` de un tipo guardado lanza el `InvalidInputError` del motor, y los literales retenidos no se tocan;
    - con un agregado a mano de ese tipo esperando en un choque, el choque sale resuelto como `detected` con su `CONFLICT_RESOLVED` (`Grouping_Engine.md` caso 90), el literal se descarta y el export ya no queda frenado (caso 46).
54. **Deshacer con tipos del documento** (ADR-225 §6):
    - `createEditCheckpoint` → `defineDocumentEntityType` → `restoreEditCheckpoint`: `getDocumentEntityTypes` vuelve a no devolverlo;
    - `createEditCheckpoint` → `removeDocumentEntityType` de un tipo con un agregado manual → `restoreEditCheckpoint`: vuelven el tipo, sus grupos y el literal retenido, y un `reanalyze` posterior conserva la entidad;
    - `addManualEntity` con un tipo del documento que una restauración se llevó lanza `InvalidInputError`, como con cualquier tipo desconocido (caso 49).


55. **El pool de NER se da de baja al empezar la etapa de OCR** (ADR-231): `runOcrStage` llama a `engines.ner.releaseIdleWorkers()` una sola vez, antes de despachar la primera página de OCR, en el camino del pipeline y en el de `reanalyze` que lo reutiliza. Un documento sin `textlessPages` ni `ocrRegions` no entra a `runOcrStage` y no llama a la baja. La guarda vive en el motor. La baja no lanza en la práctica (`WorkerPool.releaseIdleWorkers` solo termina workers ociosos); si lanzara, escalaría como cualquier fallo de la etapa, igual que la baja de OCR del `finally` (ADR-157). La baja de OCR del `finally` (ADR-157) no cambia.

56. **`reanalyze` con `ocr.readHiddenLayer: false → true`** (ADR-245 §5): las páginas con `hiddenLayerInWords` van al OCR de página entera. Stage → `OCRing`; cada página se rasteriza y se OCR-ea con su capa todavía en `words`, y **cuando su OCR terminó** el Orchestrator aplica juntos `applyHiddenLayerOption(document, pageIndex, true)` y `fuseOcrPage`. Stage → `Detecting`: `dropOccurrences` de esas páginas, Regex sobre el documento completo (el dedup de Grouping descarta los duplicados de las páginas intactas) y NER solo sobre esas páginas si está activo, cada uno sobre `text` y sobre `hiddenLayer` → `Ready`. Sin páginas con `hiddenLayerInWords`: actualiza la config efectiva y no hace nada más. **Región retenida** (precisión del 2026-12-15): durante el pase, la región de OCR retenida de esas páginas sale de las regiones retenidas, para que sigan disjuntas (ADR-065 §4); se restaura si el pase se cancela o falla, y no se recalcula si después se apaga la opción.
57. **`reanalyze` con `ocr.readHiddenLayer: true → false`**: las páginas con `hiddenLayer` vuelven a la capa con `applyHiddenLayerOption(document, pageIndex, false)`, que descarta sus palabras de OCR. Sin OCR: stage → `Detecting`, `dropOccurrences` de esas páginas, Regex sobre el documento completo y NER solo sobre esas páginas si está activo → `Ready`. Sin páginas con `hiddenLayer`: actualiza la config efectiva y no hace nada más. Una con `hiddenLayer.sparse` (ADR-270) no cuenta: sigue con su OCR.
58. **Cancelar el caso 56 en `OCRing`**: las páginas de este pase que ya pasaron vuelven a la capa con `applyHiddenLayerOption(…, false)`, no se descarta ninguna ocurrencia y la config efectiva vuelve a `readHiddenLayer: false`. El documento queda como antes del `reanalyze`, con el stage `Ready` del caso 22. Una página nunca queda sin palabras y sin sus ocurrencias. En `Detecting`, la cancelación es la del caso 22.
59. **`ocr` con `languages` y `readHiddenLayer` cambiados en el mismo patch**: un solo pase. Las páginas que la opción manda al OCR se suman a las del caso 20, y las que vuelven a la capa no se OCR-ean. Con solo `readHiddenLayer` cambiado, `languages` llega igual a la config efectiva y no dispara el caso 20.
60. **Importar con `readHiddenLayer: true`** (ADR-245 §3): `PdfEngineInput.readHiddenLayer` viene de la config efectiva. Una página reconocida está en `textlessPages`, pasa por la etapa de OCR como cualquier escaneo, y después de `fuseOcrPage` conserva `hiddenLayer`. Con `false`, la página no va al OCR y lleva `hiddenLayerInWords`.
61. **Export con `output: "pdf-text"`** (ADR-244 §3 y §7): `renderFullWithText` llama a `renderPage` con `kind: "anonymized"`, `mode: "full"`, el mismo `lineWords` que `renderFull` y `visibilityWords`, y devuelve `encoded` y `textVisibility`. `exportedPdfReader.readText` llama a `PdfEngine.readExportedText` con una copia del buffer. Un `EXPORT_FAILED` con `EXPORT_PDF_TEXT_VERIFY_FAILED` devuelve el stage al que tenía antes de `Exporting`, sin `PIPELINE_FAILED`, y un export en PDF imagen después anda.
62. **Un Word con una marca de agua o un WordArt** (ADR-243 §10.2): `docxFigureText: true` → `Document.figureText: true`, también con `docxUnavailable`. Con `false`, y en cualquier otro formato, `figureText` no está.
63. **Los Word en lote** (ADR-260). Con `waitingWords` y un documento que es un `.docx` en claro de hasta `WORD_BATCH_MAX_FILE_BYTES`, todavía en `Importing`: se convierte con `keepOfficeOpen: true` y, sin terminar el pool, se convierten después los que esperan, en orden y de a uno. Antes de cada uno se respeta la pausa y la cancelación, y se saltea el que ya se cerró. `read()` se llama recién ahí. Entra el que `detectSourceFormat` reconoce como `docx` y pesa hasta el tope; los demás, y los ya preparados, se saltean sin avisar. El lote termina con `WORD_BATCH_MAX_FILES` archivos, contando el del turno, o al superar `WORD_BATCH_MAX_HELD_BYTES` entre los PDF y los paquetes limpios retenidos. Al final **siempre** se termina el pool, antes de `Extracting`: `align-docx` corre en uno nuevo. Nada de esto emite eventos con el id de los que esperan. El progreso va de 0 a la cantidad del lote.
64. **Importar un Word ya preparado** (ADR-260): `importDocument` con ese `documentId` usa el PDF intermedio, el paquete limpio, el largo del texto y la marca de figuras retenidos, sin despachar `convert-office`, y los suelta. El resto es igual que con cualquier Word, incluido `align-docx`. `closeDocument` de un id que solo está preparado lo suelta, sin error, y `dispose` suelta todos.
65. **Un Word del lote que falla** no queda preparado y no afecta a los demás: se convierte en su turno. Si falla el del turno, su `PIPELINE_FAILED` es el de siempre y no se prepara ninguno. `WORKER_CRASHED` y `CONVERT_TIMEOUT` cortan el lote; los ya preparados quedan. Con cualquier otro error, el lote sigue: el siguiente abre LibreOffice de nuevo si hace falta.
66. **Pausar el análisis** (ADR-255): `setAnalysisPaused(documentId, true)` se acepta solo para la importación activa, y devuelve si se aceptó. La espera es entre trabajos: antes de extraer, al terminar la extracción, antes de OCR y de la detección, y dentro de los motores por `EngineContext.waitForResume`. Lo ya despachado termina. Cancelar, cerrar, fallar, pedir contraseña o destruir el Core la liberan.
67. **`suspendPreview` y `resumePreview` cruzados** (ADR-253): si se suspende o se cierra el documento mientras se está restaurando, al terminar no queda cargado en Render. Se vuelve a mirar el estado después de cada espera.
68. **Una exportación que falla no traba la revisión** (ADR-277 §1): `EXPORT_FAILED` con cualquier código, desde `Ready` y desde `Done`: el stage vuelve al que tenía, sale un solo `EXPORT_FAILED`, ningún `PIPELINE_FAILED`, y otra exportación después anda. Lo mismo si falla el dibujo de una página (`RENDER_FAILED`).
69. **Agregar un dato después de exportar** (ADR-277 §2): `addManualEntity` con `Done` agrega el dato y deja el documento en `Ready`.
70. **Agregar un dato con el análisis cortado** (ADR-277 §2): `addManualEntity` con `Failed` lanza `InvalidInputError`, sin retener el literal, sin tocar el stage y sin reabrir la sesión. `reanalyze` sigue funcionando desde ahí.
71. **Qué páginas quedaron sin analizar** (ADR-279 §1): el façade cuenta por página lo mandado a OCR (páginas enteras y regiones) y a NER (una vez por página: el envío de `hiddenLayer` no avisa cuando termina, `NER_Engine.md` §13 caso 38), y descuenta con cada `OCR_PAGE_FINISHED` y `NER_PAGE_FINISHED`. Con algo sin descontar, `getDocumentOverview` marca la página con `unread` o `namesNotSearched`. Mandar una página de nuevo reemplaza su cuenta. En el flujo de OCR de `reanalyze` con NER activo, la cuenta de nombres de las páginas afectadas empieza al descartar sus ocurrencias, no al despachar NER: una cancelación en el medio también las deja marcadas. Apagar los nombres borra esa cuenta. Una página cuyas ocurrencias descartó un reanálisis también es `unread` hasta que terminan Regex y, si hay, los literales manuales, salvo que ya esté en `namesNotSearched`: si no, cancelar en el medio con los nombres apagados perdería sus datos sin avisar. La marca se quita **antes** del último `Ready` del reanálisis, que es cuando la interfaz lee el resumen. Y una página que vuelve a la capa invisible (casos 57 y 58) borra la suya de lectura. `closeDocument` y `dispose` borran las dos.
72. **`reanalyze({ retryIncomplete: true })`** (ADR-279 §2): con páginas `unread`, stage → `OCRing`, `dropOccurrences` de esas páginas y OCR de cada una (entera si `requiresOCR`; si no, todas sus regiones retenidas). Después `Detecting`, Regex sobre el documento completo y, si los nombres están activos, NER sobre las `namesNotSearched` más las releídas; al final, los literales manuales (ADR-061 §5) → `Ready`. Sin páginas `unread`, empieza en `Detecting` sin descartar nada, y Regex corre igual: una cancelación anterior pudo dejar páginas leídas sin detectar. La config efectiva no cambia. Los puntos de restauración se descartan, como en todo reanálisis (ADR-172 §1).
73. **`retryIncomplete` sin nada pendiente**: no hace nada y no emite. Con `ner` u `ocr` en el mismo patch, con un valor que no sea `true`, o con stage `Failed`: `InvalidInputError` sin efectos.
74. **Cancelar un `retryIncomplete`**: es la cancelación del caso 22. Las páginas que no terminaron siguen marcadas, también las que ya se leyeron y no llegaron a detectarse.

---

## 14. Casos de prueba

**T-5 / ADR-164**: tests de createCore deben afirmar que la factory
ocr-orientation recibe RUN de ocr-orient, que dos páginas orientadas pasan al
pool ocr-page con sus propios ángulos y que dispose libera ambos pools. Dos
Core no comparten workers OSD. Los tests del manager verifican que no administra
la nueva clave. Fakes remotos resuelven el sobre real, no ejecutan run().

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `addManualEntity reports held conflicts when the manual value loses an overlap` | `unit.test.ts` | unit | caso 41 (ADR-174 §2) — con el `GroupingEngine` y el `RegexEngine` reales |
| `evicting the oldest checkpoint also drops its retained-literals copy` | `unit.test.ts` | unit | caso 42 |
| `addManualEntity finds the held conflict despite attached punctuation` | `unit.test.ts` | unit | caso 43 (ADR-175 §3) — con `GroupingEngine` y `RegexEngine` reales |
| `addManualEntity reports the groupIds its occurrences landed in` | `unit.test.ts` | unit | caso 44 |
| `addManualEntity reports the container group of a contained occurrence` | `unit.test.ts` | unit | caso 45 (ADR-176 §3) — con `GroupingEngine` y `RegexEngine` reales |
| `export is refused while a conflict is unresolved` | `edge.test.ts` | edge | caso 46 (ADR-176 §1) |
| `restoring a checkpoint also restores the retained manual literals` | `unit.test.ts` | unit | caso 39 (ADR-172) — **con el `GroupingEngine` real, no simulado**: el simulado ocultó que `reopenSession` descartaba los puntos (errata de `Grouping_Engine.md` §13 caso 53) |
| `reanalyze discards edit checkpoints; checkpoints are refused during a detection pass` | `edge.test.ts` | edge | caso 40 |
| `addManualEntity lifts a previous removal; the reanalyze re-application does not` | `unit.test.ts` | unit | caso 38 (ADR-171 §4) |
| `previewEdit delegates to grouping.previewEdit and does not alter the snapshot` | `unit.test.ts` | unit | ADR-170 §2 |
| `los jobs en vuelo no resucitan el stage ni emiten progreso` | `edge.test.ts` | edge | ADR-134: se cancela con un job de PDF colgado y se lo libera **después**; el stage sigue en `Cancelled` y no se emite `PIPELINE_PROGRESS`. Verificado que falla sin la guarda (`Expected "cancelled"`, `Received "detecting"`) |
| `createCore returns wired IAnonymizationCore` | `contract.test.ts` | contract | bus, engines, orchestrator poblados |
| `importDocument emits DOCUMENT_IMPORTED then PIPELINE_STAGE_CHANGED` | `contract.test.ts` | contract | orden de eventos |
| `pipeline reaches Ready on GROUPING_FINISHED` | `contract.test.ts` | contract | secuencia feliz con engines mockeados |
| `textless pages trigger OCR stage` | `contract.test.ts` | contract | caso 2 |
| `no textless pages skip OCR stage` | `contract.test.ts` | contract | caso 1 |
| `OCR_PAGE_FINISHED triggers fuseOcrPage with cached words` | `contract.test.ts` | contract | mediación ADR-014; función pura host-side desde ADR-041 |
| `line-word selection is pure: same input, same output, no retained state` | `unit.test.ts` | unit | ADR-058 §5 (mismo criterio que los tests de `fuseOcrPage`) |
| `groups by vertical band and returns only words to the right of the replacement` | `unit.test.ts` | unit | ADR-058 §5 |
| `page where every token fits omits lineWords from the payload` | `unit.test.ts` | unit | ADR-058 §5 |
| `OCR words (source: "ocr") are selected like PDF words` | `edge.test.ts` | edge | ADR-058 §5 — la propiedad que hace entrar a los escaneados |
| **`renderFull attaches the same lineWords as the preview for the same page`** | `contract.test.ts` | contract | v1.7.1 — **el test del falso positivo del gate**: sin él, el repintado queda solo en el preview y el PDF exportado no lo tiene, en silencio |
| `renderFull omits lineWords when every token of the page fits` | `unit.test.ts` | unit | v1.7.1 — el export no paga payload en el caso mayoritario, igual que el preview |
| **`selectLineWords picks the neighbours of the fragment's line, not the envelope's`** | `unit.test.ts` | unit | ADR-074 §8 — con la envolvente, `mightOverflow` e `isLineNeighbor` fallan los dos y el repintado no se activa nunca sobre una entidad multi-línea |
| `selectLineWords with single-rect replacements returns exactly what it returned before` | `unit.test.ts` | unit | ADR-074 §8 — no-regresión del caso mayoritario |
| `renderLegend delegates to RenderEngine.renderLegendPages and returns its images` | `contract.test.ts` | contract | ADR-059 §5, paginada por ADR-219 §6 |
| `createCore merges the default detection config and drops invalid user types` | `unit.test.ts` | unit | caso 47 (ADR-223 §2) |
| `document types delegate to grouping` | `unit.test.ts` | unit | caso 48 (ADR-219 §5). Renombrado en la v1.16.0: antes terminaba en `and survive undo` |
| **`updating and removing a document type delegate to grouping and guard the stage`** | `unit.test.ts` | unit | caso 53 (ADR-225 §3 y §4) |
| `removing a document type drops its retained manual literals` | `unit.test.ts` | unit | caso 53: un `reanalyze` posterior no los vuelve a emitir |
| `removing a saved type id leaves retained literals untouched` | `edge.test.ts` | edge | caso 53 |
| `removing a document type resolves its held manual conflict and drops its literal` | `unit.test.ts` | unit | caso 53 (ADR-225 §4; `Grouping_Engine.md` caso 90) |
| **`undo restores document types together with their groups and literals`** | `unit.test.ts` | unit | caso 54 (ADR-225 §6) |
| `addManualEntity accepts a saved or a document user type like a base type` | `unit.test.ts` | unit | caso 49 (ADR-219 §1) |
| `addManualEntity rejects an unknown user type` | `edge.test.ts` | edge | caso 49 |
| `addManualEntity rejects a document type that a restore took away` | `edge.test.ts` | edge | caso 54 |
| `export receives saved and document user types` | `unit.test.ts` | unit | caso 50 (ADR-219 §6) |
| **`format and user type functions are exported and work without a core`** | `contract.test.ts` | contract | caso 51 |
| `validateFormatsFile rejects the whole file on any invalid item` | `unit.test.ts` | unit | caso 52 (ADR-223 §6) |
| `validateFormatsFile reports each file issue code` | `edge.test.ts` | edge | caso 52 |
| `validateFormatsFile keeps variant names and rejects a malformed list` | `edge.test.ts` | edge | caso 52 (ADR-233) |
| `validateFormatsFile rejects a reference to an unknown country as a newer version` | `edge.test.ts` | edge | caso 52 (ADR-223 §6, precisión del 2026-11-20) |
| `renderLegend is not invoked when includeMarkerLegend is false` | `unit.test.ts` | unit | ADR-059 §5. En el façade, con `ExportEngine` mockeado, afirma las dos mitades que le tocan: `export` recibe `options.includeMarkerLegend === false` y el Orchestrator no invoca la leyenda por su cuenta. Que Export no la pida lo cubre `export-engine` |
| `addManualEntity produces a new group visible in the grouping snapshot` | `contract.test.ts` | contract | ADR-061 §6 |
| `adding an already-detected value merges instead of duplicating` | `contract.test.ts` | contract | ADR-061 §6 (dedup ADR-038 §3) |
| `adding the same value twice is idempotent` | `contract.test.ts` | contract | ADR-061 §6 |
| **`manual literals are re-applied after a reanalyze that drops their pages`** | `unit.test.ts` | unit | ADR-061 §5 — **el test del modo de falla silencioso**: sin él, el dato desaparece del árbol sin aviso y se exporta sin anonimizar |
| `manual literal list is discarded on closeDocument` | `unit.test.ts` | unit | ADR-061 §5 |
| `getPageWords/getPageSize on unknown documentId or pageIndex throw InvalidInputError` | `edge.test.ts` | edge | ADR-061 §4 |
| `getDocumentOverview mirrors the Document without words` | `contract.test.ts` | contract | ADR-249 §1: `pageCount`, `docxUnavailable`, `figureText` y, por página, tamaño, `origin` y `hiddenLayerInWords`; sin `words`, `text` ni `hiddenLayer` |
| `getDocumentOverview on an unknown documentId throws InvalidInputError` | `edge.test.ts` | edge | ADR-249 §1 |
| `findText returns the same matches as regex.searchText over the retained document, including OCR pages` | `unit.test.ts` | unit | ADR-061 §8 |
| `findText on an unknown documentId throws InvalidInputError, same as getPageWords/getPageSize` | `unit.test.ts` | unit | ADR-061 §8 errata |
| **`findText does not alter the grouping snapshot`** | `contract.test.ts` | contract | ADR-061 §8 errata — **el test de que buscar no anonimiza**: sin él, la regresión que la errata describe vuelve sin que nada la note |
| `addManualEntity with a value absent from the document returns occurrenceCount 0, does not throw, and creates no group` | `contract.test.ts` | contract | ADR-061 §6 errata |
| `addManualEntity with a value present N times returns occurrenceCount N, including when every occurrence merges by dedup and the group tree does not change` | `contract.test.ts` | contract | ADR-061 §6 errata |
| `manual literal is retained even when findLiteral found zero occurrences, and a later reanalyze searches for it again` | `unit.test.ts` | unit | ADR-061 §6 errata, punto 6 |
| `PdfEngine has no bus subscriptions` | `contract.test.ts` | contract | invariante matriz §11 |
| `matrix emitter→receiver holds for all subscriptions` | `contract.test.ts` | contract | valida `04_Event_System.md` §11 |
| `password retry re-runs extraction` | `edge.test.ts` | edge | caso 3 |
| `deserialized PDF_PASSWORD_REQUIRED keeps stage at Extracting` | `edge.test.ts` | edge | caso 3 (ADR-049; el mock **debe** rechazar con `EngineError.deserialize(new PdfPasswordRequiredError(id).serialize())` — con la clase concreta el test pasa igual con el bug vivo) |
| `deserialized PDF_PASSWORD_REQUIRED is not retried by the pool` | `edge.test.ts` | edge | caso 3 (ADR-049 §4; una sola invocación del despacho, sin backoff) |
| `retryWithPassword persists the password in retainedInputs` | `edge.test.ts` | edge | caso 3 (ADR-050 §4) |
| `render loadDocument receives the password after a successful retry` | `edge.test.ts` | edge | caso 3 (ADR-050 §4; spy sobre `render.loadDocument`, tercer argumento) |
| `closeDocument leaves no password behind` | `unit.test.ts` | unit | ADR-050 §2 (`08_Security_Model.md` §6.2) |
| `PDF_INVALID emits PIPELINE_FAILED and frees resources` | `edge.test.ts` | edge | caso 4. Desde ADR-238 el fixture empieza con `%PDF-` y está roto: con bytes que no son PDF el caso pasa a ser el 4bis |
| `an unsupported format emits PIPELINE_FAILED with FORMAT_UNSUPPORTED and frees resources` | `edge.test.ts` | edge | caso 4bis (ADR-238 §4): después de `DOCUMENT_IMPORTED`, sin despachar al pool `pdf`; el error se reconoce por `code` y lleva `details.reason` |
| `the format is recognized by content, not by name` | `edge.test.ts` | edge | §2 (ADR-238 §2): un PDF llamado `.docx` sigue el camino del PDF; bytes de PNG llamados `.pdf` pasan por el Convert Engine, y el PDF Engine recibe el PDF intermedio, no el PNG (ADR-239) |
| `PdfEngine receives the recognized sourceFormat` | `contract.test.ts` | contract | §2 (ADR-238 §3): `PdfEngineInput.sourceFormat` es el reconocido |
| `an image is converted before PdfEngine and the intermediate PDF is retained` | `contract.test.ts` | contract | caso 4ter (ADR-239 §2): el PDF Engine recibe el PDF del Convert Engine con el `sourceFormat` de la imagen; el buffer retenido es ese PDF |
| `CONVERSION_PAGE_FINISHED becomes PIPELINE_PROGRESS in Importing` | `contract.test.ts` | contract | §2 (ADR-239 §2): `current` y `total` por página |
| `the convert pool is terminated after each conversion` | `unit.test.ts` | unit | §2: con éxito y con error, sin esperar `idleDisposeMs` |
| `a convert engine error emits PIPELINE_FAILED and frees resources` | `edge.test.ts` | edge | caso 4ter: `IMAGE_TOO_LARGE`, `IMAGE_DECODE_FAILED` y `CONVERT_TIMEOUT`, deserializados (ADR-049), sin despachar al pool `pdf` |
| `an Office file is converted before PdfEngine with progress from 0 to 1` | `contract.test.ts` | contract | §2, caso 4quater (ADR-240 §7) |
| `an Excel or PowerPoint conversion terminates the convert pool` | `unit.test.ts` | unit | caso 4quater |
| `an Office converter error emits PIPELINE_FAILED and frees resources` | `edge.test.ts` | edge | caso 4quater: `OFFICE_CONVERT_FAILED` y `CONVERT_TIMEOUT` deserializados |
| `an encrypted Office waits for retryWithPassword in Importing` | `contract.test.ts` | contract | caso 4quinquies (ADR-242 §3) |
| `a wrong Office password emits OFFICE_PASSWORD_REQUIRED with incorrect true` | `edge.test.ts` | edge | caso 4quinquies |
| `the Office password is never retained` | `edge.test.ts` | edge | caso 4quinquies: ni en `retainedInputs` ni en otro estado tras abrir |
| `the decrypted package goes through source-format before converting` | `unit.test.ts` | unit | caso 4quinquies: un `.docm` cifrado termina en `office-variant` |
| `a Word keeps the convert pool alive until align-docx ends` | `unit.test.ts` | unit | caso 4sexies |
| `unseen-text pages are appended last and Render loads the merged PDF` | `contract.test.ts` | contract | caso 4sexies (ADR-243 §9, punto 2): `pageIndexOffset`, `pageOrigin`, y `loadDocument` con `mergedPdf` |
| `waiting Words are converted with one LibreOffice start and imported without converting (ADR-260)` | `word-batch.test.ts` | contract | casos 63 y 64 |
| `a heavy, protected or non-Word file stays out of the batch (ADR-260)` | `word-batch.test.ts` | unit | caso 63 |
| `the batch stops at its limits and always ends the pool (ADR-260)` | `word-batch.test.ts` | edge | caso 63 |
| `a waiting Word that fails is converted in its turn (ADR-260)` | `word-batch.test.ts` | edge | caso 65 |
| `cancelling or closing stops the batch and releases what is prepared (ADR-260)` | `word-batch.test.ts` | edge | casos 63 y 64 |
| `a Word over docxMaxChars is marked too-large without align-docx` | `edge.test.ts` | edge | caso 4sexies |
| `an align-docx failure marks align-failed and the pipeline goes on` | `edge.test.ts` | edge | caso 4sexies: con `OFFICE_CONVERT_FAILED` en `phase: "align"`, con `CONVERT_TIMEOUT` y con un crash |
| `the clean package and alignment are retained and freed on close` | `unit.test.ts` | unit | §2: el `.docx` original no se retiene |
| `a docx export passes the retained package and alignment to the Export Engine` | `contract.test.ts` | contract | §2, export (ADR-243 §5): `ExportEngineInput.docx` con copias |
| `an unlocated or unverified clean Word returns to the previous stage` | `edge.test.ts` | edge | §8, `EXPORT_FAILED` con `EXPORT_DOCX_UNLOCATED` y con `EXPORT_DOCX_VERIFY_FAILED`: sin `PIPELINE_FAILED`, y un export en PDF después anda |
| `coverImagePart is implemented over RenderEngine.coverImagePart` | `unit.test.ts` | unit | §2, export (ADR-243 §9, punto 4) |
| `recognizes each image signature` | `unit.test.ts` | unit | ADR-238 §2: PNG, JPEG, GIF, WebP, BMP, TIFF (las dos órdenes de bytes) y AVIF |
| `recognizes docx, xlsx and pptx by the main content type` | `unit.test.ts` | unit | ADR-238 §2.1, con comillas simples y dobles |
| `office variants are office-variant` | `unit.test.ts` | unit | ADR-238 §2.1: cada `ContentType` de la tabla (macros, plantillas, libro binario, presentación de diapositivas) |
| `an OpenDocument zip is opendocument` | `unit.test.ts` | unit | ADR-238 §2.1: primera entrada `mimetype` sin comprimir |
| `an OLE container with EncryptionInfo and EncryptedPackage is an encrypted Office` | `unit.test.ts` | unit | ADR-238 §2.2 |
| `an OLE container with a legacy Office stream is office-legacy` | `unit.test.ts` | unit | ADR-238 §2.2: `WordDocument`, `Workbook`, `Book` y `PowerPoint Document`, cada uno |
| `a JSON object with a doc_id string is google-shortcut` | `unit.test.ts` | unit | ADR-238 §2, con y sin BOM. El fixture es sintético: solo la estructura, con un `doc_id` inventado. Falta confirmar la regla con un acceso directo real, que el mantenedor revisa aparte y que no entra al repo (ADR-238, Consecuencias) |
| `an HEVC brand is heic` | `unit.test.ts` | unit | ADR-238 §2: cada marca de la lista, como principal y como compatible |
| `%PDF- within the first 1024 bytes is pdf` | `unit.test.ts` | unit | ADR-238 §2: en el byte 0 y en el 1019 es `pdf`; en el 1020 en adelante ya no |
| `a truncated, ZIP64 or oversized zip is unknown` | `edge.test.ts` | edge | ADR-238 §2.1: sin registro final, con valores ZIP64 y con `[Content_Types].xml` de más de 1 MiB descomprimido |
| `a BM header with an invalid DIB size is unknown` | `edge.test.ts` | edge | ADR-238 §2 |
| `an OLE container over 4096 directory entries is unknown` | `edge.test.ts` | edge | ADR-238 §2.2 |
| `random bytes are unknown` | `edge.test.ts` | edge | ADR-238 §2: incluido un JSON sin `doc_id` |
| `failed OCR page skipped with warning, pipeline continues` | `edge.test.ts` | edge | caso 5 |
| `NER disabled skips stage 5 and finishes grouping after REGEX_FINISHED` | `edge.test.ts` | edge | caso 6 (ADR-034 §2) |
| `startSession invoked before dispatching detection` | `contract.test.ts` | contract | ADR-034 §2 |
| `con runtime.workers.pdf configurado, pdf-parse se despacha por postMessage (PR12, ADR-036 §2/§3)` | `unit.test.ts` | unit | PR12 (transporte); desde ADR-055 §10 (D3.2) es además el test de sobre del §5 de ADR-055 en su único consumidor: el pool fake **ignora `run()`** y resuelve el `PdfEngineOutput` que postea el `PdfWorker` — el pipeline avanza igual |
| `garbage from the pdf pool fails the pipeline loudly` | `edge.test.ts` | edge | ADR-055 §3/§10 (D3.2): el mismo fake resolviendo `{}`/`null` → `PIPELINE_FAILED` con `INVALID_INPUT`, nunca un avance silencioso con un `Document` roto |
| `an enveloped pdf result fails the pipeline instead of advancing silently` | `edge.test.ts` | edge | ADR-055 §10 (D3.2): un `PdfEngineOutput` correcto pero envuelto (`{ output: {...} }`) — la regresión exacta de Contexto §1 (el sobre `{ spans }` de NER) trasladada a PDF — también falla ruidoso en vez de avanzar con campos `undefined` |
| `OCR dispatch passes a producer that rasterizes via RenderEngine on demand (ADR-143 §1)` | `contract.test.ts` | contract | ADR-034 §1, reescrito por ADR-143 §1: el Orchestrator ya no rasteriza antes de despachar; le pasa a OCR un productor que rasteriza cuando hay lugar |
| `EXPORT_REQUESTED builds provider and calls export directly` | `contract.test.ts` | contract | ADR-032 §2 |
| `PREVIEW_UPDATED replaces and revokes previous blob URL for same key` | `unit.test.ts` | unit | ADR-034 §5 |
| `cancelling an export returns the document to its stage and it can export again` | `edge.test.ts` | edge | caso 9 |
| `an export that finishes after being cancelled leaves no result` | `edge.test.ts` | edge | caso 9: el motor termina o falla después de la cancelación, y el export siguiente es el único que llega |
| `reanalyze is rejected while an export waits for a cancelled one` | `edge.test.ts` | edge | casos 9 y 21 |
| `pausing holds the import between jobs and cancelling releases it (ADR-255)` | `edge.test.ts` | edge | caso 66 |
| `suspending or closing during a restore leaves nothing loaded (ADR-253)` | `edge.test.ts` | edge | caso 67 |
| `double export queues second request` | `edge.test.ts` | edge | caso 10 |
| `DOCUMENT_CLOSED during pipeline cancels and frees` | `edge.test.ts` | edge | caso 11 |
| `second importDocument while active rejects` | `edge.test.ts` | edge | caso 12 |
| `suspends and restores previews without analyzing again` | `edge.test.ts` | edge | ADR-253 |
| `ready documents stay open across sequential imports` | `edge.test.ts` | edge | caso 12, ADR-252 |
| `saturated pool pauses ingest until 50%` | `unit.test.ts` | unit | caso 13 |
| `retry with exponential backoff honors maxRetries` | `unit.test.ts` | unit | `05` §5 |
| `low-memory device serializes OCR and NER` | `unit.test.ts` | unit | `07` §5.1 |
| `getState returns immutable snapshot` | `unit.test.ts` | unit | §10 |
| `createCore wires the ocr-orientation factory to ocr-orient jobs` | `contract.test.ts` | contract | T-5 / ADR-164: la factory `ocr-orientation` recibe el `RUN` de `ocr-orient`; fake remoto que resuelve el sobre real sin ejecutar `run()` |
| `two oriented pages reach the ocr-page pool with their own angles` | `unit.test.ts` | unit | T-5 / ADR-164: cada `ocr-page` lleva el `orientation` de su página |
| `dispose releases the ocr-page and ocr-orientation pools` | `contract.test.ts` | contract | T-5 / ADR-164 |
| `two cores do not share OSD workers` | `edge.test.ts` | edge | T-5 / ADR-164 |
| `the worker pool manager does not manage the ocr-orientation key` | `unit.test.ts` | unit | T-5 / ADR-164 |
| `createCore without a ner factory unloads the in-process model on idle release` | `unit.test.ts` | unit | enmienda de ADR-167, NER §13 caso 33: `createCore` sin factory para `ner`, Transformers mockeado; inferir, vencer `nerIdleDisposeMs` con timers falsos e inferir otra página: la segunda emite `NER_MODEL_LOADING`/`NER_MODEL_READY`, el modelo se cargó dos veces e `isModelReady()` termina en `true`. Control que falla contra `768e5d3` |
| `an idle release blocked by an in-flight ner job unloads nothing` | `edge.test.ts` | edge | NER §13 caso 33, última frase (ADR-167 §4): con un job de `ner-page` en vuelo pasado el plazo de inactividad, no hay baja ni descarte (el job que entra reinicia el temporizador; la guarda `isIdle` del pool la cubren sus propios tests), y la página siguiente reusa el modelo sin `NER_MODEL_LOADING` |
| `closeDocument and dispose drop the document's ocr-words entries` | `unit.test.ts` | unit | ADR-145 §5: `closeDocument` borra las entradas `ocr-words:<documentId>:*` de ese documento (no las de otro) y `dispose` borra todas; control que falla contra `768e5d3` |
| `gate de cancelación — SLA de 200 ms sobre el façade real (ADR-149 §3, H-07)` (describe, tres etapas y su control discriminante) | `tests/cancel/pipeline-cancel.test.ts` | cancel | caso 8, Hito 11, ADR-149 §3 |
| `dispose cleans all subscriptions and pools` | `contract.test.ts` | contract | caso 17 |
| `blobUrls revoked on close` | `unit.test.ts` | unit | leak de object URLs |
| `engines receive a copy: retained buffer stays intact if engine detaches its input` | `edge.test.ts` | edge | caso 23 (v1.2.1; el mock de PdfEngine debe simular el detach — `structuredClone(buf, {transfer:[buf]})`) |
| `no-OCR document loads Render right after extraction, before Ready` | `edge.test.ts` | edge | caso 25 (v1.4.1; corrige la premisa de v1.2.1 abajo — `loadDocument` ya no queda diferido al export) |
| `export after import reuses the already-loaded Render document (no reload)` | `edge.test.ts` | edge | caso 23 (v1.4.1; antes "primera llamada real a `loadDocument` en el flujo con texto" — dejó de serlo al resolverse el caso 25) |
| `export preparation failure emits EXPORT_FAILED and keeps the stage` | `edge.test.ts` | edge | caso 24 (ADR-277 §1; antes, `export preparation failure emits PIPELINE_FAILED, no hang`) |
| `a failed export returns to the previous stage whatever the error` | `edge.test.ts` | edge | caso 68 (ADR-277 §1), desde `Ready` y desde `Done`, y con otra exportación después |
| `addManualEntity after an export returns to Ready` | `unit.test.ts` | unit | caso 69 (ADR-277 §2) |
| `addManualEntity rejects a document whose analysis failed` | `edge.test.ts` | edge | caso 70 (ADR-277 §2) |
| `overview marks the pages whose OCR or NER did not finish` | `unit.test.ts` | unit | caso 71 (ADR-279 §1): página entera, región y `hiddenLayer`; un documento sano no lleva ninguno de los dos campos |
| `a job that succeeds on retry leaves no mark` | `edge.test.ts` | edge | caso 71 |
| `turning names off clears namesNotSearched` | `edge.test.ts` | edge | caso 71 |
| `retryIncomplete re-reads and re-detects only the pending pages` | `unit.test.ts` | unit | caso 72 (ADR-279 §2): páginas exactas mandadas a OCR, a `dropOccurrences` y a NER; el resto conserva sus ediciones y las marcas desaparecen |
| `retryIncomplete without unread pages does not run OCR nor drop occurrences` | `unit.test.ts` | unit | caso 72 |
| `retryIncomplete that fails again keeps the mark` | `edge.test.ts` | edge | caso 72 |
| `retryIncomplete with nothing pending is a no-op` | `edge.test.ts` | edge | caso 73 |
| `retryIncomplete rejects combined patches and a failed document` | `edge.test.ts` | edge | caso 73 |
| `cancelling retryIncomplete keeps the unfinished pages marked` | `edge.test.ts` | edge | caso 74 |
| `cancelling before Regex with names off keeps the re-read pages marked` | `edge.test.ts` | edge | casos 71 y 74: también al cambiar los idiomas |
| `a finished re-read is unmarked by the time Ready is announced` | `edge.test.ts` | edge | caso 71: con nombres activos y apagados, con y sin datos manuales |
| `EXPORT_REQUESTED handler never produces unhandled rejection` | `edge.test.ts` | edge | caso 24 (v1.2.1; seatbelt `.catch` sobre `enqueueExport`) |
| `reanalyze accepted from Done stage` | `edge.test.ts` | edge | caso 21 (ADR-040; post-export → `Detecting`/…→ `Ready`) |
| `reanalyze still rejected during Exporting` | `edge.test.ts` | edge | caso 21 (ADR-040; el auto-rechazo concurrente se preserva) |
| `reanalyze with both ner and ocr in one patch is rejected without side effects` | `edge.test.ts` | edge | caso 30 (ADR-081): rechaza con `InvalidInputError` **y** el estado queda idéntico — sin evento, sin cambio de stage, sin config efectiva actualizada |
| `GROUPING_FINISHED seeds anonymized preview with snapshot replacements` | `contract.test.ts` | contract | caso 26 (ADR-044; verificar el `RenderPageInput` exacto: `kind`, `mode`, `replacements`) |
| `group events during detection accumulate without rendering` | `contract.test.ts` | contract | caso 26 (ADR-044; cero llamadas a `renderPage` antes de `GROUPING_FINISHED`) |
| `burst of ENTITY_GROUP_UPDATED coalesces into one render per page` | `unit.test.ts` | unit | caso 27 (ADR-044) |
| `ENTITY_GROUP_REMOVED re-renders pages the group occupied` | `unit.test.ts` | unit | caso 27 (ADR-044; páginas tomadas del mapa retenido) |
| `toggle off then on restores the replacement in preview` | `edge.test.ts` | edge | caso 27 (ADR-044; bug 2 — el flush recomputa del snapshot) |
| `group edit during Exporting flushes preview render` | `edge.test.ts` | edge | caso 27 (ADR-044) |
| `seed also runs on suppressed GROUPING_FINISHED after cancelled reanalyze` | `edge.test.ts` | edge | caso 26 (ADR-044, ADR-038 §6; v1.5.1 — el mock de `render.renderPage` debe rechazar con `CancelledError` si recibe `ctx.abortSignal.aborted === true`, igual que el motor real, para que el test no pase de forma vacía con una señal abortada) |
| `seed render failure warns without PIPELINE_FAILED` | `edge.test.ts` | edge | caso 27 (ADR-044; preview best-effort) |
| `group page map cleared on DOCUMENT_CLOSED` | `unit.test.ts` | unit | ADR-044 (sin leak entre documentos) |
| `late PREVIEW_UPDATED after closeDocument revokes its blob url` | `edge.test.ts` | edge | caso 11 (ADR-052 §2; el render mediado queda pendiente **a través** del cierre y resuelve después — es el test que el E2E no puede dar de forma confiable) |
| `late EXPORT_FINISHED after closeDocument revokes its blob url` | `edge.test.ts` | edge | caso 11 (ADR-052 §2) |
| `PREVIEW_UPDATED during unloadDocument await is registered and swept` | `edge.test.ts` | edge | caso 11 (ADR-052 §2; el guard no debe adelantarse al `revokeByPrefix`) |
| `cancelReanalyze still lets the mediated seed run` | `edge.test.ts` | edge | ADR-052 §3 + ADR-038 §6 (no-regresión de la v1.5.1: el controlador nuevo se ata a la baja, no a la cancelación) |
| `renderiza la página 1, lado original, en preview, en el mismo turno en que se alcanza Ready` | `unit.test.ts` | unit | caso 32 (ADR-151 §1): verifica `pageIndex: 0`, `kind: "original"`, `mode: "preview"` y ausencia de `scale` (cae al `previewScale` default) |
| `no precalienta un documento que terminó Cancelled` | `unit.test.ts` | unit | caso 32 (ADR-151 §1: solo Ready/Done — fuerza el camino de reanalyze cancelado, caso 22, y verifica que `renderPage` nunca recibe `kind: "original"`) |
| `un fallo del precalentado no escala a PIPELINE_FAILED` | `unit.test.ts` | unit | caso 32 (ADR-151 §1, best-effort — mismo criterio que `seed render failure warns without PIPELINE_FAILED`, caso 27) |
| `first page is prewarmed only on the first Ready of a document` | `unit.test.ts` | unit | caso 32, ADR-189 §3 |
| `runOcrStage releases idle NER workers before dispatching OCR (ADR-231)` | `unit.test.ts` | unit | caso 55: con un documento escaneado, `ner.releaseIdleWorkers` se llama una vez y antes de la primera llamada a `ocr.processSession` (el despacho de OCR desde ADR-143) |
| `a document without OCR pages does not release the NER pool (ADR-231)` | `unit.test.ts` | unit | caso 55: documento con texto nativo y sin regiones OCR; `ner.releaseIdleWorkers` no se llama |
| `reanalyze through OCR releases idle NER workers before its OCR stage (ADR-231)` | `unit.test.ts` | unit | caso 55: `runReanalyzeOcrFlow` reutiliza `runOcrStage` y hereda la llamada |
| `turning readHiddenLayer on sends the recognized pages through OCR (ADR-245)` | `unit.test.ts` | unit | caso 56: el paso de cada página va junto con su `fuseOcrPage`; Regex sobre el documento completo y NER solo sobre esas páginas, como dice el caso |
| `turning readHiddenLayer off puts the layer back without OCR (ADR-245)` | `unit.test.ts` | unit | caso 57 |
| `turning readHiddenLayer off keeps a sparse scan on its OCR (ADR-270)` | `unit.test.ts` | unit | caso 57, un escaneo con poco texto |
| `cancelling a readHiddenLayer reanalyze in OCRing leaves the document as it was (ADR-245)` | `edge.test.ts` | edge | caso 58: ninguna página sin palabras ni sin ocurrencias; config efectiva de vuelta |
| `languages and readHiddenLayer in one patch run a single pass (ADR-245)` | `edge.test.ts` | edge | caso 59 |
| `the import passes readHiddenLayer from the effective config (ADR-245)` | `contract.test.ts` | contract | caso 60, con las dos posiciones |
| `a pdf-text export wires renderFullWithText and the exported pdf reader (ADR-244)` | `contract.test.ts` | contract | caso 61: `visibilityWords`, `lineWords`, copia del buffer |
| `an unverified pdf-text export returns to the previous stage (ADR-244)` | `edge.test.ts` | edge | caso 61: `EXPORT_PDF_TEXT_VERIFY_FAILED` sin `PIPELINE_FAILED` |
| `a Word with figure text sets Document.figureText (ADR-243)` | `contract.test.ts` | contract | caso 62: con `true`, con `false` y con un Excel |

Los tests de contract/unit/edge mockean los motores (interfaces de `Contracts.md`); la integración real con motores vive en `tests/integration/` (Hito 9) y E2E (Hito 10). Pares críticos mínimos de `tests/integration/` (ADR-034 §6): Regex+NER → Grouping vía `ENTITY_FOUND`; `OCR_PAGE_FINISHED` → Orchestrator → `fuseOcrPage` (función pura, ADR-014/ADR-041); happy path `createCore` → `PIPELINE_READY` con motores reales y fronteras de libs mockeadas (ADR-021 §5). Corre bajo `pnpm test` y con `pnpm test:integration` (filtro posicional, ADR-033); al crearla, quitar `integration/**` del `exclude` de `tests/tsconfig.json` y agregar alias/`paths` por motor a demanda.

---

## 15. Checklist de implementación

- [x] 28. (ADR-164, T-5-F) Conectar orientationPool size 1 según §6; nuevos
  defaults de config y PoolKey/ManagedPoolKey; dispose de ambos pools y pruebas
  de §14. Sin cambio en runOcrStage ni en los otros motores. Scopes/medición en
  `roadmap/ocr/T5_OSD_Compartido_Handoff.md`.

- [ ] 1. Definir `types.ts` con `IAnonymizationCore`, `IPipelineOrchestrator`, `ImportDocumentInput`, reflejados en `core/Contracts.md` §3.5 (ADR-034 §7: sí se comparten — la UI los importa).
- [ ] 2. Implementar `EngineContext` real: bus, logger, cache LRU, abortSignal, config mergeada con defaults.
- [ ] 3. Implementar `WorkerPoolManager` + `AbortRegistry` según `05_Worker_Architecture.md` (pools, colas prioritarias, timeouts, reintentos, backpressure).
- [ ] 4. Implementar `orchestrator.ts`: máquina de estados de `PipelineStage` con transiciones de `06_Pipeline.md` y `02_System_Diagrams.md` §7.
- [ ] 5. Implementar `importDocument` (etapas 0–7) con invocación directa de motores, suscripciones de §8, retención del buffer original y gestión de sesión de Grouping (`startSession` al iniciar detección; `finishSession` tras `REGEX_FINISHED` si NER off — ADR-034 §2).
- [ ] 6. Implementar mediación OCR→PDF (ADR-014) y rasterización de páginas para OCR vía `RenderEngine.loadDocument` (adelantado a etapa 2) + `rasterizePage` (ADR-034 §1).
- [ ] 7. Implementar cancelación (abort + CANCEL a pools + `PIPELINE_CANCELLED`).
- [ ] 8. Implementar cola de export + `RenderPageProvider` sobre `renderPage(mode: "full")` → `output.encoded` (ADR-034 §3), inyectado al Export Engine.
- [ ] 8b. (ADR-044) Implementar la mediación grupos→Render del preview: suscripciones `ENTITY_GROUP_CREATED`/`UPDATED`/`REMOVED`, mapa `groupId → Set<pageIndex>` por documento, seed en `GROUPING_FINISHED`, flush coalescido por microtask (§13 casos 26–27), `buildPageReplacements` importada de `@anonly/export-engine`. Limpieza del mapa en `DOCUMENT_CLOSED`.
- [ ] 9. Implementar registro y revocación de blobUrls (por clave en `PREVIEW_UPDATED`/`EXPORT_FINISHED`; todos en `DOCUMENT_CLOSED` — ADR-034 §5).
- [ ] 10. Implementar `closeDocument`/`dispose` con liberación total (`unloadDocument`, buffer retenido, caches, blobUrls; `PdfEngine` sin liberación por documento desde ADR-041).
- [ ] 11a. Implementar `reanalyze(documentId, patch)` (ADR-038 §1, §5-§6): config efectiva por documento, `grouping.reopenSession`/`dropOccurrences`, los cuatro flujos por combinación de patch (§13.18-§13.21) y la cancelación con cierre a `Ready` (§13.22). Depende del PR de `grouping-engine` que agrega `reopenSession`/`dropOccurrences`/dedup (ADR-038 §2-§4).
- [ ] 11. Migrar los motores pesados a sus **cuatro** pools: `PdfPool` (item §15.5b de `core/PDF_Engine.md`, ADR-013, verificando misma salida inline vs pool), `OcrPool`, `NerPool` y `RenderPool` (ítems de pool de cada spec de motor, ADR-021; eventos siempre emitidos en host — ADR-013 §6; `ocr-words` al cache lo deposita el lado host del `OcrPool` — ADR-014 §1). En Hito 9 los pools son colas de concurrencia **in-process** (ADR-035 §1); el despacho por `postMessage` a Web Workers reales → Hito 10 (ADR-035 §2).
- [ ] 12. Implementar `createCore` (façade) exportado desde `src/index.ts`.
- [ ] 13. Escribir `contract.test.ts`, `unit.test.ts`, `edge.test.ts` según §14; agregar el glob del paquete a `thresholds` de `vitest.config.ts`.
- [ ] 14. Test de contrato de la matriz emisor→receptor (§14; la matriz canónica es la de `04_Event_System.md` §11 corregida por ADR-034 §4 — "receptor" = suscripción real).
- [ ] 15. Crear `tests/integration/` con los pares críticos mínimos (ADR-034 §6): quitar `integration/**` del `exclude` de `tests/tsconfig.json`, alias/`paths` por motor a demanda (ADR-033), script `test:integration` con filtro posicional.
- [ ] 16. `pnpm lint && pnpm typecheck && pnpm test` verde.
- [ ] 17. Verificar que solo este paquete importa motores (ESLint lo permite únicamente en `packages/anonymization-core/src/`).
- [ ] 18. Verificar `no-network-from-core`.
- [x] 19. (ADR-049, PR 17.2 — depende del PR 17.1 de `pdf-engine`) `isEngineErrorCode` en `src/errors.ts`; `handleExtractionFailure` discrimina por `code` (§13 caso 3); retiro del `isRetryable` propio del despacho de `pdf-parse` y del import huérfano de `PdfPasswordRequiredError`; los dos tests de §14 con el error **deserializado**; des-`fixme` de `tests/e2e/scenario-3-protected-pdf.spec.ts`. Grep de control: ningún `instanceof` de subclase concreta de `EngineError` —salvo `CancelledError`, exento por el frame `CANCELLED` del transporte— en `packages/anonymization-core/src/`.
- [x] 20. (ADR-050, PR 17.5 — depende del PR 17.4 de `render-engine`) `retryWithPassword` reescribe `retainedInputs` con el input que incluye el password; `ensureRenderDocumentLoaded` lo pasa como tercer argumento de `loadDocument`. Los tres tests de §14 (persistencia, propagación, limpieza en `closeDocument`) y el cierre del Escenario 3 E2E **con preview visible**.
- [x] 21. (ADR-052, PR 17.8) Guard en `handlePreviewUpdated`/`handleExportFinished`: `documentId` fuera de `state` → `URL.revokeObjectURL` del URL entrante + `warn`, sin registrar. `mediatedPreviewCtx` pasa a un `AbortController` por documento, abortado por `closeDocument`/`dispose` y **no** por `cancelReanalyze`, limpiado como el resto del estado por documento. Los cuatro tests de §14. Grep de control: ningún `blobTracker.set` sin guard en `orchestrator.ts`.
- [x] 22a. (Hito 10.5, PR 4 — ADR-058 §5) `selectLineWords(pageWords, replacements)` como función pura host-side en `src/line-words.ts` (precedente `fuseOcrPage`/ADR-041), con sus tests. Queda **sin cablear**: `RenderPageInput` todavía no declara `lineWords` y el campo es de `render-engine` (R-1).
- [x] 22c. (Hito 10.9, PR 10 — ADR-074 §8) `selectLineWords` evalúa sus dos criterios **por fragmento** (`fragments ?? [bbox]` de cada `Replacement`), no sobre la envolvente. Con una entidad partida en dos líneas la envolvente rompe los dos: `mightOverflow` compara el token contra ~557 pt de ancho y decide que entra sobrado, e `isLineNeighbor` exige `word.bbox.x >= bbox.x + bbox.width`, que con ese ancho no lo cumple ninguna palabra de ninguna de las dos líneas — o sea que hoy el repintado de línea **no se activa nunca** sobre estas ocurrencias, ni en el preview ni en el export. Sigue siendo pura, sin estado retenido, y sigue devolviendo `undefined` cuando ningún reemplazo de la página podría no entrar. Con un solo rectángulo, resultado idéntico al previo (test de no regresión). El PR de `shared` que declara el campo (Hito 10.9 PR 4) es precondición; los cuatro puntos de enganche del ítem 22b no cambian.
- [ ] 22b. (Hito 10.5, PR **4b** — v1.7.1; **después del PR 5**, que es el que agrega `RenderPageInput.lineWords`) Cablear `selectLineWords` en los **cuatro** puntos: `renderMediatedPreview`, las dos construcciones que llaman `buildPageReplacements`, y `makeRenderPageProvider.renderFull` tomando `Page.words` de `documents.get(documentId)`. Sin firma nueva en `RenderPageProvider` (`Export_Engine.md` §6 queda literal). Los dos tests de §14. **El cuarto punto es lo que hace que el repintado exista en el PDF exportado y no solo en el preview**; sin él el gate manual de ADR-058 §11 puede dar verde sobre un export que nunca repinta. Grep de control: ninguna construcción de `RenderPageInput` con `kind: "anonymized"` en `orchestrator.ts` sin `lineWords`. Al cablear, corregir el comentario de `line-words.ts` que hoy dice "el cableado real es del PR 5".
- [x] 23. (Hito 10.8, paso 2 — ADR-065) Cablear el stage de OCR por región: retener `ocrRegions` por documento y descartarlas en `closeDocument`/`dispose` (§8); rasterizar con `region.bbox`; rutear la fusión a `fuseOcrRegion` cuando el `pageIndex` del `OCR_PAGE_FINISHED` tiene región retenida; total de progreso `textlessPages.length + ocrRegions.length`; la etapa deja de saltarse cuando `textlessPages` está vacío pero hay regiones; `runReanalyzeOcrFlow` sobre la **unión** (guarda, `dropOccurrences` y `rerunPages`). Casos 1, 5, 20, 28 y 29 de §13.
- [x] 24. (Hito 10.7, PR 3 — ADR-061 §4/§5/§6; v1.7.0) Tres de las cuatro entradas nuevas de `IPipelineOrchestrator`: `addManualEntity` orquestando `reopenSession` → `regex.findLiteral` → `finishSession`; `getPageWords`/`getPageSize` por página y a demanda, con `InvalidInputError` sobre `documentId`/`pageIndex` inexistente. La cuarta, `findText`, es el ítem 24c: el motor no tenía todavía una entrada de solo lectura sobre la que apoyarla (errata de ADR-061 §8). **Estado retenido nuevo**: la lista de `{ value, entityType }` por documento, **re-aplicada después de toda re-detección** — en la práctica, el único flujo de re-detección que puede dropear ocurrencias `Manual` es `runReanalyzeOcrFlow` (`runReanalyzeNerOffFlow` filtra por `source: NER` y nunca las toca) — y descartada en `closeDocument`/`dispose`. El test de la re-aplicación tras `reanalyze` (§14) es el que protege el modo de falla silencioso de ADR-061 §5 — sin él el dato desaparece del árbol sin aviso y se exporta sin anonimizar.
- [x] 24b. (Hito 10.7, PR 3 — ADR-061 §2 errata) `line-words.ts` consume `sharesVerticalBand` de `@anonly/shared` (`Contracts.md` §6) y borra su copia local. De-dup puro, **sin cambio de comportamiento**: el criterio promovido es idéntico al que esta función ya usaba, y sus tests actuales lo prueban. Va en este PR y no en uno propio porque es el mismo módulo (R-1 no se toca). `selectLineWords` **no** se mueve a `shared`: opera sobre `Replacement[]` y selecciona vecinas a la derecha, una forma que es del façade y de nadie más — lo compartido es el criterio de "misma línea", no el envoltorio.
- [x] 24c. (Hito 10.7, PR **3d** — ADR-061 §8 errata; **después del PR 3c** de `regex-engine`, que agrega `searchText`) `findText(documentId, query): ReadonlyArray<TextMatch>` entra a `IPipelineOrchestrator`: resuelve el `Document` retenido, delega en `regex.searchText` y devuelve. **Sincrónico** (`Contracts.md` §3.5 lo declara sin `Promise`, y `searchText` lo es). `documentId` inexistente → `InvalidInputError`, igual que `getPageWords`/`getPageSize`. Se borró la nota de ausencia que el PR 3 había dejado en `src/types.ts`. **No** pasa por `reopenSession`/`finishSession` ni emite nada: buscar no es agregar — el test de que el snapshot de Grouping no cambia (§14) es lo que lo protege. Desbloqueó el PR 6 (la lupa).
- [x] 24d. (Hito 10.7, PR **4c** — ADR-061 §6 errata) `addManualEntity` devuelve `Promise<ManualEntityResult>` (`Contracts.md` §3.5) en vez de `Promise<void>`: propaga el `occurrenceCount` del `RegexEngineOutput` que `regex.findLiteral` ya devuelve y que antes se descartaba. **Cero sigue sin lanzar** — es un resultado, no un error (ADR-061 §6). El conteo es el de `findLiteral`, o sea apariciones **antes** del dedup de Grouping: no se reinterpreta ni se recalcula contra el árbol. Cambio **aditivo**: los call sites que ignoran el retorno siguen compilando, así que los tests del PR 3 fueron la no regresión. `ManualEntityResult` se declaró en `src/types.ts`, junto a `ImportDocumentInput` y **no** en `shared` — ningún motor lo toca (errata de §6, punto 5). Los tres tests de §14. Desbloqueó el PR 4 (diálogo de agregado).
- [x] 25. (Hito 11, ADR-143) `runOcrStage` deja de rasterizar por adelantado: arma `OcrPageRequest[]` desde `Document.pages[pageIndex].width/height`/`region.bbox` × `scale` (`estimateRasterBytes`, función de módulo) y llama a `OcrEngine.processSession(requests, produce, ctx)` con un `produce: OcrImageProducer` que rasteriza vía `RenderEngine.rasterizePage` recién cuando `OcrEngine` lo pide. **No** toca el enrutamiento de página/región (ADR-065, `region` ahora vive en el descriptor en vez de ser un argumento posicional de `rasterizePage`) ni la mediación de fusión (ADR-014/ADR-041, sin tocar). `runReanalyzeOcrFlow` hereda el fix automáticamente: sigue llamando a `runOcrStage`.
- [x] 26. (Hito 11, ADR-151) `prewarmFirstPagePreview(documentId)`: invocación directa de `renderPage({pageIndex: 0, kind: "original", mode: "preview"}, mediatedPreviewCtx(documentId))`, disparada desde `handleGroupingFinished` en el mismo turno que `PIPELINE_READY`, después del early return de `cancelRequested`. Best-effort (catch + `logger.warn`, nunca `PIPELINE_FAILED`). Sin cambios en `Contracts.md`, el visor ni el store — `bus-bridge.ts` ya deja todo `PREVIEW_UPDATED` en `viewer.store.previewByPage`. Los tres tests de §14 (caso 32).

- [x] 27. (ADR-163, T-6a) `runOcrStage`: helper puro para el DPI efectivo de página completa; construir cada `OcrPageRequest` con su `dpi` y su `estimatedBytes` derivados de la misma escala. El `OcrImageProducer` usa `request.dpi / 72`, nunca una variable global. Regiones conservan `ctx.config.ocr.dpi`. No tocar `OcrConfig`, Render, OCR, eventos, fusión ni progreso. Tests de casos 34-36 y no-regresión cuando el campo falta.
- [x] 28. (Hito 12.5 — ADR-170 §2) `previewEdit(documentId, request)` en `IPipelineOrchestrator`: delegación en `GroupingEngine.previewEdit`, sincrónica, sin estado ni eventos. Un test en §14.
- [x] 29. (Hito 12.5 — ADR-171 §4) `addManualEntity` llama a `grouping.liftRemoval` antes de `reopenSession`; la re-aplicación de literales retenidos no. Caso 38 y su test.
- [x] 30. (Hito 12.5 — ADR-172 §1) `createEditCheckpoint`/`restoreEditCheckpoint`/`discardEditCheckpoints`: delegación en Grouping + copia de los literales retenidos bajo el mismo id; descarte en `reanalyze` (antes de `reopenSession`), `closeDocument` y `dispose`; precondición de etapa. Casos 39-40.
- [x] 31. (Hito 12.5 — ADR-174 §2, N-4) `ManualEntityResult.heldConflictIds` desde el snapshot tras `finishSession`; descarte de la copia de literales al desalojarse un punto. Casos 41-42.
- [x] 32. (Hito 12.5 — ADR-175 §3) `heldConflictIds` y `groupIds` por el `normalizedValue` de las ocurrencias emitidas en el agregado. Casos 43-44.
- [x] 33. (Hito 12.5 — ADR-176 §1, §3) `addManualEntity` delega en `grouping.manualOutcome`; guard de conflictos sin resolver en `runExport`. Casos 45-46.

- [x] 34. (ADR-145 §1, §3) `LruCache`: la expulsión se detiene antes de la entrada recién insertada; `set` rechaza `bytes` no finito o negativo con `InvalidInputError`; test que fuerza el guard de `handleOcrPageFinished` con una caché mínima.

- [x] 36. (1.1, frente F4 — **ADR-223 §2**) `detection` en `createCore`: default, filtro de tipos propios inválidos con `warn` y reparto por `ctx.config`; fuera de `ReanalyzeConfigPatch`. Caso 47.
- [x] 37. (1.1, F4 — **ADR-219 §5 y §6**) `defineDocumentEntityType` y `getDocumentEntityTypes`; validación del tipo en `addManualEntity`; `userTypes` en `ExportEngineInput`; `renderLegend` sobre `renderLegendPages`. Casos 48 a 50. La delegación en `renderLegendPages` y un `userTypes: []` provisional llegan antes, como adaptación mecánica del commit de contrato de F4b (`Plan_1.1.md` §7); F4 llena `userTypes` con los guardados y los del documento.
- [x] 38. (1.1, F4 — **ADR-220 §3, ADR-223 §6**) Reexportar las funciones puras e implementar `validateFormatsFile` en `src/formats-file.ts`. Casos 51 y 52.
- [x] 39. (1.1, F4 — **ADR-225**) `updateDocumentEntityType` y `removeDocumentEntityType`: precondición de etapa, delegación en Grouping y descarte de los literales retenidos del tipo borrado. Casos 53 y 54.

- [x] 35. (ADR-189 §3) `prewarmFirstPagePreview` solo en el primer `Ready` de cada documento; marca en el estado del documento, borrada por `closeDocument`. Test de §14 (caso 32).

- [x] 40. (1.1 — ADR-231) `runOcrStage` llama a `this.engines.ner.releaseIdleWorkers()` antes de despachar la primera página de OCR. Actualizar los dobles de `NerEngine` de los tests del Orchestrator con el método nuevo. Tests de §14 con los nombres exactos. Caso 55.
- [x] 41. (1.2 — **ADR-245 §3 y §5**) `readHiddenLayer` en `PdfEngineInput` desde la config efectiva; `ReanalyzeConfigPatch.ocr.readHiddenLayer` con los flujos de los casos 56 a 59, sobre `applyHiddenLayerOption` de `pdf-engine`. El default lo cubre el ítem 43. Casos 56-60 y sus filas de §14.
- [x] 42. (1.2, frente 6 — **ADR-244 §3 y §7**) `renderFullWithText` en el `RenderPageProvider` y `exportedPdfReader` sobre `PdfEngine.readExportedText`, solo con `output: "pdf-text"`; `EXPORT_PDF_TEXT_VERIFY_FAILED` en la lista de los códigos que devuelven el documento a su etapa (§8). Caso 61 y sus filas de §14.
- [x] 43. (1.2 — **ADR-243 §10.2 y ADR-245 §1**) `docxFigureText` → `Document.figureText` (caso 62), y el default `false` de `readHiddenLayer` en `mergeConfig`.
- [x] 44. (1.2, frente 1 — **ADR-238 §2 a §4**) `source-format.ts`: el reconocimiento por contenido en la etapa 0, `sourceFormat` en `PdfEngineInput`, y `FORMAT_UNSUPPORTED` después de `DOCUMENT_IMPORTED` con su `reason`. Caso 4bis y sus filas de §14.
- [x] 45. (1.2, frente 2 — **ADR-239**) Una imagen suelta pasa por `convert-image` en el pool `convert` antes de la etapa 1, y el PDF armado alimenta al PDF Engine y al Render Engine. Caso 4ter y sus filas de §14.
- [x] 46. (1.2, frentes 3 y 5 — **ADR-240 y ADR-242**) Un Office pasa por `convert-office`, y uno cifrado antes por `decrypt-office` con `OFFICE_PASSWORD_REQUIRED` y `retryWithPassword`. Casos 4quater y 4quinquies y sus filas de §14.
- [x] 47. (1.2, frente 4 — **ADR-243 §7 y §9**) El Word: `align-docx` con el techo `docxMaxChars`, las páginas extra con `pageIndexOffset` y `pageOrigin`, `docxUnavailable`, y `coverImagePart` en el `RenderPageProvider` del export. Caso 4sexies y sus filas de §14.
- [x] 48. (1.2, frente 7 — **ADR-249**) `getDocumentOverview(documentId)`: copia de `Document.pageCount`, `docxUnavailable`, `figureText` y, por página, `width`, `height`, `origin` y `hiddenLayerInWords`. Síncrono, sin emitir; `documentId` desconocido → `InvalidInputError`.
- [x] 49. (1.3 — **ADR-260**) Los Word en lote: `waitingWords`, lo preparado por `documentId` y sus topes en `@anonly/shared`. Casos 63 a 65.
- [x] 50. (1.3.2 — **ADR-277**) Toda exportación que falla vuelve a su etapa con un solo `EXPORT_FAILED`; `addManualEntity` acepta `Ready` y `Done`. Casos 24 y 68 a 70.
- [x] 51. (1.3.2 — **ADR-279**) Páginas sin leer y sin buscar nombres en el resumen, y `retryIncomplete`. Casos 71 a 74.

---

## Enmienda normativa ADR-204 — revisión de interacción por página

Amplía §6 y la mediación de §8. Implementar el nuevo getter de Contracts
§3.5: `getPreviewInteractionRevision(documentId, pageIndex): number | null`.
Devuelve 0 inicialmente para una página existente; `null` para documento
cerrado, índice inválido o página inexistente. No muta ni emite.

La revisión se incrementa síncronamente al marcar una página afectada por
creación/edición/eliminación de grupo, incluidas habilitación, fusión,
división, reglas aplicadas y restauración. Usar la unión de páginas previas
y nuevas del grupo, también al quitar su última ocurrencia. Reemplazar las
palabras por OCR o reanálisis invalida las páginas afectadas antes de admitir
otro mapa; conservar la monotonicidad durante toda la vida del documento.

Los inputs mediados de preview llevan la revisión actual. Al volver a
Ready tras reanálisis, actualizar también páginas que ahora tienen cero
reemplazos: no conservar `lastAnonymizedInputs` ni geometría de la sesión
anterior. Preparar síncronamente el input de todas las páginas mediante
`RenderEngine.preparePreviewInput`; renderizar en el seed solo si tienen
reemplazos o el método indica una solicitud previa de preview. Refrescar
esas solicitudes inmediatamente, también las que siguen en vuelo, para
coalescer con la nueva revisión. Las páginas vacías nunca solicitadas se
rasterizan al llegar su `RENDER_REQUESTED`, con el input preparado y la
revisión vigente, que puede ser mayor que 0 después de OCR. No convertir
el seed en un render anticipado de todo el documento. El flush de páginas
sucias conserva su comportamiento. No modificar el snapshot full del export.

Close/dispose eliminan revisiones con el resto del estado. El guard de URLs
tardías permanece (ADR-052); el cliente valida revisión antes de interactuar
y el Core conserva ownership de los blobs. Los números de revisión no son
hashes ni se reutilizan para el contador de export del cliente.

Pruebas nuevas para §13: `interaction revision follows group changes and
removed pages`; `interaction revision invalidates OCR and empty reanalysis
pages`; `interaction revision disappears on close and rejects stale maps`.
Cubrir undo/redo, consultas de solo lectura y vuelta de resultados tardíos.
Agregar `empty preview pages stay lazy through OCR and reanalysis`: el seed
registra todas las revisiones sin rasterizar vacías nunca solicitadas, limpia
las que perdieron su última entidad y refresca las solicitudes en vuelo.

## Referencias

- `architecture/06_Pipeline.md` (etapas y transiciones)
- `architecture/05_Worker_Architecture.md` (pools, cancelación, reintentos)
- `architecture/04_Event_System.md` (tabla de eventos y matriz §11)
- `architecture/07_Performance_Strategy.md` §5, §7, §8, §11.6
- `adr/ADR-013-PDF-Engine-Hito2-Inline.md`, `adr/ADR-014-OCR-PDF-Fusion-Orchestrator.md`, `adr/ADR-015-UI-Channel-Canonical.md`
- `adr/ADR-030-RenderEngine-LoadDocument.md` (carga del PDF fuente en Render), `adr/ADR-031-RenderFailed-ErrorCode-Erratas-Render.md` §5 (blob real), `adr/ADR-032-Export-EncodedPageImage-Requested-Warning.md` (provider/export), `adr/ADR-033-Test-Infra-Global-Scripts-Alias.md` (scripts/alias), `adr/ADR-034-Auditoria-Pre-Hito9-Orchestrator.md` (decisiones de la v1.1.0), `adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md` (transporte de workers, `CoreRuntimeOptions`), `adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md` (`reanalyze`, decisiones de la v1.2.0)
- `core/Grouping_Engine.md` §6 (`reopenSession`/`dropOccurrences`, ADR-038 §2-§4)
- `adr/ADR-044-Preview-Grupos-Mediacion-Orchestrator.md` (mediación grupos→Render del preview, decisiones de la v1.5.0)
- `adr/ADR-049-Errores-Cruzando-Worker-Discriminacion-Por-Code.md` (discriminación por `code` en `handleExtractionFailure`, retiro del override `isRetryable`, decisiones de la v1.5.2)
- `ui/React_Client.md` §4 (cómo la UI consume el façade)
