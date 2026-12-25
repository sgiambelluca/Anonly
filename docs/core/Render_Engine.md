<!-- CONTEXT: scope=render-engine | dependencias=adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-189-El-Preview-Se-Redibuja-A-La-Escala-Que-Se-Ve.md,core/Contracts.md,architecture/05_Worker_Architecture.md,architecture/06_Pipeline.md,ADR-004-Rendering.md,ADR-012-Replacement-Modes.md,ADR-030-RenderEngine-LoadDocument.md,adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md,adr/ADR-043-RenderEngine-Reparto-Host-Worker-Kernel.md,adr/ADR-044-Preview-Grupos-Mediacion-Orchestrator.md,adr/ADR-053-Pdfjs-Dentro-De-Un-Worker-Fuentes-Y-Cmaps.md,adr/ADR-056-RenderRequested-Kind-Por-Panel.md,adr/ADR-061-Agregado-Manual-De-Entidades.md,adr/ADR-065-OCR-Por-Region.md,adr/ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md,adr/ADR-062-Veredicto-De-Degradacion-Hasta-La-UI.md,adr/ADR-086-El-Detector-De-Degradacion-Mide-El-Ancho.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-144-El-Input-Se-Registra-Ya-El-Trabajo-Se-Planifica.md,adr/ADR-158-El-Raster-De-OCR-Viaja-Codificado.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md | audiencia=IA-implementador | fase=11 (§2/§13 casos 35-36/§14/§15 ítem 31 en fase 11 por ADR-144: PreviewRenderScheduler acota la concurrencia del trabajo pesado de preview, coalescido por clave, sin demorar el registro sincrónico de rememberInput; §2/§13 casos 32-33/§14/§15 ítem 29 en fase 10.9: un `Replacement` con `fragments` se expande en unidades de pintado, el token va en el fragmento más ancho y el veredicto de degradación se computa contra ése —ADR-074 §4-§6—; §6/§8/§12/§13 actualizados en fase 10: RENDER_REQUESTED.scale, guard MAX_RENDER_SCALE, cache LRU por escala + límite de bytes, supersede, ADR-037; reparto host/worker para PR13 por ADR-043; retiro del delta render por eventos de grouping por ADR-044; opciones de fuentes/CMaps de pdf.js en el kernel por ADR-053, cierre de fase 10; §2/§8/§13/§14/§15 en fase 11: RENDER_REQUESTED.kind requerido y render de un solo lado por ADR-056; §2/§6/§9/§13/§14/§15 en fase 10.5: shrink-to-fit, repintado de línea por calibración, lineWords y AnnotationKind.Degraded por ADR-058; renderLegendPage y RenderLegendPayload por ADR-059 §5; §6/§13/§14/§15 en fase 10.8: rasterizePage gana region?: BoundingBox —ADR-065 §5, caso 30— y paintReplacements rota el token cuando bbox.rotation es 90/270 —ADR-066 §7, caso 31—; §15 en fase 10.7: ítem 28, el kernel consume sharesVerticalBand de @anonly/shared en vez de su copia local —errata de ADR-061 §2, de-dup diferible—; post-Hito 10.10: §7/§12/§14/§15 por ADR-062 —el veredicto de degradación viaja en `PREVIEW_UPDATED.degraded` y se guarda en la entrada del cache, para que el acierto emita lo mismo que el fallo— y §2/§13 casos 25 y 28/§14/§15 por ADR-086 —el criterio pasa a la razón de anchos, la referencia va sin piso ni redondeo y el piso de dibujo escala; la calibración del caso 26 conserva el piso SIN escalar—; fase 11: nota v1.14.0 por ADR-109 — la caja que llega pasa a ser la de tinta y `REPLACEMENT_FONT_HEIGHT_RATIO` se recalibra a 0,64; el motor no cambia código—) -->

# Render Engine — Spec de Motor

> Renderiza páginas del PDF (original o anonimado) a imágenes usando OffscreenCanvas en Web Workers. Produce highlight de grupos habilitados y aplica reemplazos visualmente según `ReplacementMode`. Soporta preview incremental y render full para export.

**EngineId**: `render`
**Versión del spec**: 1.23.2

> **Nota (v1.23.2, ADR-278, 2026-12-25 — sin trabajo de más)**: el kernel no devuelve píxeles crudos tampoco en `mode: "full"`: `KernelRenderResult` pierde `imageData`. El re-priming (ADR-043 §5) va solo al worker nuevo, no a todos. Sin cambios en la interfaz pública ni en la imagen.

> **Nota (v1.23.1, ADR-261, 2026-12-23 — los lienzos se sueltan)**: el kernel pone en 0 el ancho y el alto de cada `OffscreenCanvas` apenas saca sus píxeles o lo codifica, también si el dibujo o la codificación fallan o se cancelan. Ningún píxel cambia. Ver §12.

> **Nota (v1.23.0, ADR-244 §3, 2026-12-03 — la prueba de visibilidad del PDF con texto)**: `RenderPageInput` gana `visibilityWords` y `RenderPageOutput` gana `textVisibility`, solo en el render del export y solo con `output: "pdf-text"`. En el mismo trabajo, el kernel guarda el dibujo de la página antes de tapar, tapa y codifica la imagen como siempre, dibuja la página otra vez sin el texto y compara los dos dibujos en la caja de cada palabra nativa, con el área propia y un tramo por carácter. Cuatro comprobaciones de la lista filtrada fallan cerrado con `status: "unavailable"`, sin lanzar. El `cleanup()` de ADR-232 pasa a después del segundo dibujo. La imagen del export no cambia. Ver §6, §9, §10, §13 casos 42-49, §14 y §15 ítem 36.

> **Nota (v1.22.0, ADR-243 §9, 2026-11-24 — tapar una imagen del Word)**: el motor gana `coverImagePart`, que tapa una parte de imagen de un Word para el Word limpio, con el mismo kernel que pinta los reemplazos de una página. Mismo perfil que `renderLegendPages`: sin documento, sin eventos, sin cache y sin supersede. Cruza como sexto caso de `render-page`. Lo invoca el Orchestrator para `RenderPageProvider.coverImagePart`. Ver §6 y §14.

> **Nota (v1.21.1, ADR-219 §6, 2026-11-20 — precisiones de la auditoría de F4b, sin conducta nueva)**: el ítem 1.1 de §15 tenía el número 8f, repetido con un ítem viejo, y pasa a 8h. El caso 40 nombra la única excepción a «cada fila entera», que §6 ya describía (una fila más alta que la página va sola y se recorta), y suma su fila de §14. El ítem 8e aclara que desde la 1.1 el método es `renderLegendPages`.

> **Nota (v1.21.0, ADR-232, 2026-11-05 — el render suelta las imágenes de la página al terminar de dibujarla, solo en OCR y export)**: el kernel llama a `pageProxy.cleanup()` después de dibujar una página en `kernelRasterizePage` (la imagen que va al OCR) y en `kernelRenderPage` cuando `mode === "full"` (export). **El preview (`mode: "preview"`) no cambia**: conserva lo que dibujó, así que un zoom o un cambio de vista no vuelve a decodificar la imagen. En pdfjs-dist 4.10.38, después de `render()` con intent `display` pdf.js solo programa una limpieza, con 5 s de retardo y cancelable si la página se vuelve a dibujar, y solo si alguna imagen superó 10e6 bytes; las más chicas quedan en `pageProxy.objs` y `_intentStates` hasta `destroy()`. Cada worker de Render retenía así lo que dibujó para el OCR hasta cerrar el documento. Medido con A/B intercalado (P2 sin NER, Linux): −328 a −383 MB de pico a 144 dpi y −178 a −232 MB a 216 dpi, unos 370 y 160 MB menos después de `Ready`, el mismo texto de OCR y los mismos grupos; a 216 dpi, ~1,1 s más sobre ~26 s (`roadmap/memoria/Reduccion_De_Pico_Nube_2026-11.md` §4.4). El cleanup va **después** de que la imagen quedó dibujada en el canvas: no cambia ningún píxel de lo que se entrega. Si la misma página se vuelve a dibujar, pdf.js la decodifica de nuevo desde el PDF. Sin cambios de tipos, eventos, errores ni configuración. Ver §13 caso 41, §14, §15 ítem 35.
**Última actualización**: 2026-12-03

> **Nota (v1.20.0, ADR-219 §6, 2026-10-19 — la hoja de referencia se pagina)**: con tipos propios, la hoja de referencia de marcadores deja de tener una cota de 13 filas. `renderLegendPage` pasa a `renderLegendPages` y devuelve una o más imágenes. El kernel dibuja una página por job, desde `RenderLegendPayload.startRow`, con las filas que entran enteras, y devuelve cuántas dibujó (`RenderLegendPageResult`, `03_Data_Model.md`). El host repite hasta terminar. Cada página repite el título. El resto del perfil de ADR-059 §5 no cambia: sin documento, sin eventos, sin cache y sin supersede. Ver §6, caso 29 ampliado, caso nuevo 40, §14 y §15.

> **Nota (v1.19.0, enmienda de ADR-210, 2026-10-07 — la zona que toca el repintado no cruza otro reemplazo)**: la banda del renglón es la envolvente vertical del dato y de sus vecinas. Con una vecina más alta que el dato, la banda podía alcanzar filas de un reemplazo de otro renglón, y esas filas de tinta original se movían con el texto y quedaban fuera de la caja que las tapa. Lo encontró el revisor leyendo el código; antes de ADR-210 esa franja se borraba. Desde esta versión, si la zona que el repintado borra y pega se superpone con la caja de otro reemplazo de la página, no hay repintado y se cae al encogido. Ver «Enmienda normativa ADR-210», condición (e), §14 y §15 ítem 34.

> **Nota (v1.18.0, ADR-210, 2026-10-07 — el repintado de línea mueve píxeles)**: el repintado de ADR-058 §2 volvía a escribir las palabras que siguen al token con una tipografía calibrada. Medido en la aplicación de escritorio, la calibración elegía `monospace` a unos 0,6 o 0,7 cuerpos, y su activación dependía de la escala de render. Desde esta versión las palabras vecinas **no se vuelven a escribir**: el kernel copia sus píxeles y los pega desplazados. **Se elimina la calibración** (los doce candidatos, el umbral y la condición (e) del caso 26). El token se dibuja con la familia de su modo, y la decisión de repintar deja de depender de redondeos a píxeles. No cambia ningún contrato. Lo normativo está en la «Enmienda normativa ADR-210», al final; donde esa enmienda contradice a §2, §6, §13 o §14, manda la enmienda.

> **Nota (v1.16.0, ADR-156, 2026-09-11 — el preview no guarda ni transporta los píxeles que nadie lee)**: verificado sobre todo el repo (condición que el humano puso para aprobar el cambio): ningún consumidor —ni `apps/react-client`, ni el façade, ni el export (que usa `output.encoded`)— lee jamás `RenderPageOutput.imageData`. Dentro del motor lo leían dos cosas: el contador de bytes del cache LRU (§12) y la proyección al output público, que copiaba el campo a un lugar que nadie consultaba. Tres cambios:
>
> 1. **`RenderPageOutput.imageData` pasa a `imageData?: ImageData`** (§6, §10) y **queda siempre ausente en la práctica**: ningún camino de hoy lo puebla, en ninguno de los dos `mode`. El campo se conserva opcional "por si algún consumidor futuro lo necesita" — deuda declarada (ADR-156, Consecuencias): si en un año nadie lo pobló nunca, corresponde sacarlo.
> 2. **El kernel deja de transportar los píxeles crudos en `mode: "preview"`**: `KernelRenderResult.imageData` pasa a opcional (`worker/kernel.ts`) y `kernelRenderPage` solo lo incluye en su resultado cuando `mode === "full"` — ahí no cambia nada, el kernel sigue devolviendo `{ imageData, encoded, degraded }` como siempre, y la razón es exclusivamente conservar el alcance del cambio acotado a preview (ADR-156, "Lo que no toca"). El **ahorro mayor no es dejar de guardarlos, es dejar de materializarlos en el host**: antes, cada preview cruzaba el `postMessage` con una copia completa del RGBA (hasta ~32 MB por página a `MAX_RENDER_SCALE`) solo para que el host la descartara. El decoder de ADR-055 (`isKernelRenderResult`) acepta `imageData` ausente o válido — sigue siendo un guard explícito, nunca un cast.
> 3. **El cache LRU de previews guarda solo lo codificado**: `InternalCacheEntry` deja de llevar `imageData` (en ningún `mode` — ver punto 1) y `estimateEntryBytes` (§12) cuenta solo `encoded.bytes.byteLength`. A `MAX_RENDER_SCALE` eso es ~1 MB por página en vez de ~32 MB; el tope `PREVIEW_CACHE_MAX_BYTES` de 200 MB pasa a acotar del orden de diez veces más páginas de lo que acotaba antes de este cambio.
>
> **Lo que no cambia** (alcance de ADR-156; `rasterizePage` **sí** cambia, por ADR-158 — ver la nota siguiente): `rasterizePage` y el camino de OCR no participan de este cache ni de `RenderPageOutput`; `emitPreviewUpdated`, que ya construía el blob desde `entry.encoded.bytes`, nunca desde `imageData`; el veredicto de degradación de ADR-062 (sigue saliendo de la entrada, intacto); ningún evento, error code ni tipo de `Contracts.md` (`RenderPageOutput` no está replicado ahí — vive solo en este spec, §6/§10; nada que actualizar en `Contracts.md` §5 para este cambio). Ver §6, §10, §12, §13.

> **Nota (v1.17.0, ADR-158, 2026-09-12 — el ráster de OCR viaja codificado)**: `rasterizePage` pasa a devolver `EncodedPageImage` (PNG) en vez de `ImageData`. Medido sobre 50 páginas escaneadas, la aplicación crece entre 335 y 563 MB dentro de la ventana `OCR_STARTED → OCR_FINISHED` (3 de 3 corridas), con el grueso en el proceso del renderer y entre 80 y 216 MB más en el proceso GPU; de eso, ~209 MB son las **tres copias simultáneas** de cada página en vuelo a 300 dpi — el canvas del kernel, el `ImageData` que llegaba al host, y el clon estructurado que cruzaba al worker de OCR. Y había una cuarta: ese worker reconstruía **otro** `OffscreenCanvas` con `putImageData`, después de lo cual **tesseract.js encodeaba ese canvas a PNG igual** (su `loadImage` convierte cualquier entrada a bytes de imagen codificada; su core no acepta píxeles crudos). Movíamos 35 MB por página, los copiábamos cuatro veces, y el consumidor final los comprimía de todas formas. Ahora el encode ocurre **una sola vez**, en el kernel, sobre el canvas que ya existe. Este motor no pierde ninguna capacidad: el camino de preview/export (`renderPage`, `RenderPageOutput.encoded`) no se toca, y `rasterizePage` sigue sin emitir eventos, sin tocar el cache LRU y sin participar del supersede. Ver §6, §10, §13 caso 30, §14, §15.
>
> **Nota (v1.15.0, ADR-144, 2026-09-09 — el input se registra ya; el trabajo se planifica)**: `Orchestrator.seedAnonymizedPreview` llama `renderPage` por cada página del documento sin esperar, y `WorkerPool.enqueue` acepta encolar de más aunque pase `maxQueue` (emite `WORKER_POOL_SATURATED` y encola igual) — en un expediente de 200 páginas eso son ~200 renders lanzados en el mismo turno, sin que el límite documentado limite nada. `rememberInput` (§9, nota de implementación 1) sigue corriendo **sincrónico** al principio de `renderPageInternal`, sin condicionar a nada — posponerlo rompería la reconstrucción de `RENDER_REQUESTED`. Lo que se demora es el trabajo **pesado** —cache check + dispatch al kernel— y **solo para `mode: "preview"`**: `mode: "full"` (export) sigue despachando inmediato, prioridad 1000, bit a bit como siempre. Ese trabajo pasa por `PreviewRenderScheduler` (wiring interno, no exportado desde `index.ts` — mismo criterio que `RenderJobPool`): coalesce por clave `documentId|pageIndex|kind|mode|scale|imageFormat` (sin `replacements`/`annotations`, que es justo lo que cambia entre una ráfaga de ediciones sobre la misma página) y acota la concurrencia a `ctx.config.workerPool.renderPoolSize` despachos de preview **en vuelo** a la vez, con el cupo reservado **antes** de despachar. Una solicitud nueva sobre una clave con trabajo pendiente reemplaza el descriptor (bump de generación + máximo de prioridad) y devuelve la MISMA promesa — no dispara nada nuevo; si el kernel resuelve con una generación vieja, el resultado se descarta sin cachear ni emitir `PREVIEW_UPDATED` y se redespacha leyendo el input **vigente** (`lastAnonymizedInputs`/`lastOriginalInputs`, nunca el snapshot que armó la entrada). Prioridad (la fila que `05_Worker_Architecture.md` §6.2 ya documentaba y el código no implementaba: preview visible=70, no visible=20): la decide `renderPageInternal` a partir del `participatesInSupersede` que ya recibía — `handleRenderRequested` (el visor pidiendo lo que mira) → 70; llamada directa (seed/flush mediado) → 20 — sin parámetro nuevo en la firma pública. El mecanismo de supersede de ADR-037 §4 (`pendingRenders`, checkpoint antes/después del kernel) **no se toca**: son dos coalescings ortogonales — ADR-037 detecta "cambió la escala pedida para esta clave SIN escala"; ADR-144 coalesce por una clave que SÍ incluye `scale`, y solo bajo `mode: "preview"`. Baja de documento: `clearDocumentState`/`dispose` propagan a `previewScheduler.clearDocument`/`.clear()` — un descriptor que sobreviva a un `unloadDocument` es la fuga que el ADR declara en sus Consecuencias; no hay forma de cancelar a mitad de camino un `pool.dispatch` en curso sin una señal nueva que el ADR no pide, así que la baja rechaza (`CancelledError`) e invalida de inmediato, dejando que el kernel en vuelo termine en segundo plano con su resultado descartado. Sin cambios de contrato (`Contracts.md` intacto), sin tocar el camino de export ni la mediación de ADR-044 del lado del Orchestrator. Ver §2, §9, §13 casos 35-36, §14, §15 ítem 31.

> **Nota (v1.14.0, ADR-109, 2026-08-30 — la caja que llega es la de tinta, y el motor no cambia una línea)**: `Word.bbox`, y con él `Replacement.bbox`, deja de ir de la línea de base hacia arriba por un cuerpo entero y pasa a ser la **caja de tinta** de la palabra (`Contracts.md` §5). Este motor **no se toca**: consume el rectángulo que le llega y sigue haciendo exactamente lo mismo. Tres consecuencias que conviene tener presentes al leer el spec:
> - **Tapar el bbox ahora tapa las descendentes.** Antes las colas de `g`, `j`, `p`, `q`, `y`, la `Q` y las comas quedaban fuera del rectángulo en una de cada tres palabras. Es el defecto que este cambio cierra, y se ve en el export.
> - **`REPLACEMENT_FONT_HEIGHT_RATIO` baja de 0,7 a 0,64** (`Contracts.md` §6, ADR-109 §4), y es exactamente la recalibración que hace que `replacementFontSize` y `naturalReferenceSize` den lo mismo que hoy sobre una caja ~1,10 veces más alta. El veredicto de degradación (§13 caso 28) se preserva por la misma aritmética: `DEGRADED_FONT_RATIO` no cambia.
> - **El repintado de línea centra mejor.** `tryRepaintLine` dibuja con `textBaseline: "middle"` en el medio de la caja; ese medio baja ~0,9 pt sobre un cuerpo de 8 pt, **hacia** el centro óptico real. Es una mejora esperada sobre el "token levantado" de `roadmap/hitos/Post_Hito10.8_Pendientes.md` §25, no un cierre de ese punto.

> **Nota (v1.13.0, ADR-066 §7, 2026-08-10 — el reemplazo sobre texto vertical se pinta rotado)**: `paintReplacements` llamaba `fillText` siempre horizontal, con el `maxWidth` limitado al **ancho** del bbox. Sobre una firma digital vertical —franja de 16×173 pt— eso encoge el token hasta el piso de 8 px y lo recorta igual: el dato queda tapado, pero el reemplazo es ilegible. `BoundingBox` gana `rotation` (ADR-066 §6, **supersede ADR-063 §5**) y cuando vale `90` o `270` el kernel rota el contexto —`translate` al centro, `rotate`, dibujar centrado, `restore`— y el shrink-to-fit de ADR-058 §1 mide contra el **lado largo** de la caja en vez de contra `width`. **La garantía dura de ADR-058 §1 no cambia**: nada se derrama fuera del rectángulo; lo único que cambia es contra qué eje se mide para lograrlo. En la firma medida el token pasa de 16 pt de largo disponible a 173, con el cuerpo mandado por el lado corto. `redact` es inmune (rellena el rectángulo) y **180° no se rota** — quedaría cabeza abajo, que es peor que horizontal, y la caja es la misma. Sin `rotation`, el pintado es idéntico al previo. Ver §6, §13 caso 31, §14.

> **Nota (v1.12.0, ADR-065 §5, 2026-08-09 — `rasterizePage` acepta un recorte)**: el OCR por región del Hito 10.8 necesita el raster de **una parte** de la página, no de la página entera. `rasterizePage` gana un quinto parámetro **opcional** `region?: BoundingBox`, en puntos de página (el mismo espacio que cualquier `bbox`, `03_Data_Model.md` §137), que el motor multiplica por `scale` y clampea a los límites de la página. **Ausente es el comportamiento previo, bit a bit**, así que el flujo de OCR de páginas textless no se toca. Va acá y no en el caller —que podría rasterizar entero y recortar host-side— porque así el `ImageData` que cruza el boundary del worker es solo el recorte: a 300 DPI una A4 completa son ~35 MB, y transportarlos para quedarse con el 15% es desperdicio en el punto más caro del pipeline. Sin cambios de eventos, cache LRU ni supersede: el perfil de "render sin efectos" de ADR-034 §1 queda intacto. Ver §6, §13 caso 30, §14.

> **Nota (v1.11.0, ADR-062, 2026-08-09 — el veredicto de degradación sale del motor)**: la anotación `Degraded` de ADR-058 §7 se calculaba con el `groupId` puesto, se pintaba y **se descartaba**: ni `KernelRenderResult` ni `RenderPageOutput` la llevaban, así que el árbol de entidades no tenía forma de saber qué grupo degradó. Se especifica el camino de vuelta, **sin tocar ni el umbral ni la anotación ni el dibujo**: el kernel devuelve las `Degraded` que detectó, el host las guarda en la entrada del cache LRU y las emite en `PREVIEW_UPDATED.degraded` (§7). **El cache hit las emite igual, desde la entrada guardada** — un hit no corre el kernel, y sin esto la marca de la UI se apagaría sola al volver a una página ya vista (ADR-062 §4). El campo es **opcional con ausencia ≡ vacío** (ADR-062 §2), mismo criterio que `lineWords`; en `kind: "original"` va vacío por construcción. Este motor **no** agrega ningún evento ni entrada pública nueva, y sigue siendo el único que juzga legibilidad: la agregación por grupo es estado derivado de la UI (ADR-062 §5). Ver §7, §12, §14 y §15 ítem 8f.

> **Nota (v1.10.0, ADR-059 §5, 2026-08-06 — `renderLegendPage`: el único render que no es de una página del documento)**: la leyenda opcional de marcadores del export **se rasteriza como cualquier otra página** —decisión de ADR-059 §4, para que "el export es 100% imagen" siga siendo auditable en un segundo en vez de convertirse en un juicio sobre el contenido de una capa de texto—, y `export-engine` no tiene canvas. Este motor gana `renderLegendPage(rows, pageWidthPt, pageHeightPt, ctx): Promise<EncodedPageImage>`: un dibujo **puro sobre un `OffscreenCanvas` en blanco**, sin `pageProxy`, sin pdfjs, sin cache LRU, sin supersede y sin eventos — mismo perfil que `rasterizePage` (ADR-034 §1), que ya estableció el precedente de "render sin efectos". **No requiere `loadDocument` previo**, a diferencia de todo el resto del motor: es la única entrada del spec que no habla de un documento. Recibe `MarkerLegendRow`, que son **strings ya compuestos** — el kernel dibuja texto y no gana ninguna dependencia semántica sobre `EntityType`, `EntityGroup` ni labels. Cruza al RenderWorker como `RenderLegendPayload` bajo `jobType: "render-page"`, **sin agregar un `WorkerJobType` nuevo**, sumando un quinto caso al orden estricto de discriminación por forma de ADR-043 §4. Quien lo invoca es el Orchestrator, implementando `RenderPageProvider.renderLegend` para Export (P-1: los motores no se importan entre sí). Ver §2, §6, §13 caso 29, §14 y §15.
>
> **Nota (v1.9.0, ADR-058, 2026-08-06 — el reemplazo deja de derramarse, y la línea afectada se repinta)**: `paintReplacements` derivaba el tamaño de fuente **solo de la altura** del bbox y llamaba `fillText` **sin `maxWidth`**, con el texto centrado: un token más ancho que su caja se derramaba hacia los dos lados, más allá del rectángulo blanco, encima de palabras del original que seguían dibujadas debajo. Afectaba a `mask`, `synthetic` y `placeholder` (`redact` es inmune). Se resuelve con una **cascada de cuatro piezas, de las cuales solo la primera es una garantía**: (1) **shrink-to-fit** con `measureText` — nada se derrama nunca, en ningún caso, y cierra el defecto por sí solo; (2) **repintado de línea**, solo cuando el token no entra: se tapa de la entidad al fin de línea y se redibuja cada palabra siguiente **en su propia x desplazada por el delta** —reposicionamiento, no re-maquetado, para que el error no se acumule y el texto justificado sobreviva—; (3) la tipografía se deduce por **calibración inversa** contra los anchos reales de `lineWords` y el color se **muestrea del canvas** con `getImageData`, sin extraer nada del PDF — lo que hace que funcione **igual en documentos escaneados**; (4) cuando el repintado no es seguro se cae a (1) y, si el encogido pasó `DEGRADED_FONT_RATIO`, se marca con `AnnotationKind.Degraded`. `RenderPagePayload` gana `lineWords?` (seleccionadas host-side por el Orchestrator, precedente `fuseOcrPage`/ADR-041; ausentes es el caso normal y nunca un error). **ADR-004 y ADR-009 quedan intactos**: todo pasa sobre el canvas, antes del `convertToBlob`, y el export sigue siendo raster. El reparto host/worker de ADR-043 tampoco se toca: la lógica nueva vive entera en el kernel sin estado. Ver §6, §9, §13 casos 4-6 reescritos y 25-28 nuevos, §14, §15.
>
> **Nota (v1.8.0, ADR-056, 2026-08-05 — `RENDER_REQUESTED` dice de qué panel viene; el motor renderiza un solo lado)**: `RenderRequested` (`Contracts.md` §8) gana `kind: "original" | "anonymized"` **requerido**, y `handleRenderRequested` deja de reconstruir incondicionalmente los dos `RenderPageInput` por página: renderiza **solo** el `kind` pedido. Renderizar los dos era correcto mientras los dos paneles del visor mostraban siempre el mismo rango (scroll sincronizado por diseño); con el scroll independiente de ADR-054 dejó de serlo, y scrollear un panel refrescaba el otro — el usuario veía recargarse un visor que no había tocado, y la mitad del trabajo de render se iba en páginas que nadie miraba. Restricción dura que acompaña al cambio (ADR-056 §4): la entrada de supersede (`registerPendingRender`, ADR-037 §4) se registra **únicamente para el `kind` pedido** — registrar los dos haría que el pedido de un panel abortara renders en vuelo legítimos del otro, que es el error natural al hacer este cambio de forma mecánica. Interfaz pública de §6: sin cambios de firma (`renderPage`/`renderPages` ya recibían `kind` en su input).

> **Nota (v1.7.0, ADR-053, 2026-07-31 — pdf.js dentro del RenderWorker no puede usar la Font Loading API)**: el kernel corre la capa de display de pdf.js dentro de un Web Worker, donde no existe `document`. El registro del `@font-face` falla con un `TypeError` que pdf.js **no loguea**, y como `disableFontFace` queda en `false` (su default en browser), el motor dibuja los `fontChar` del área de uso privado contra una fuente que nunca se registró: todo el texto de esas páginas sale como glifos `.notdef` (cuadrados), en preview **y** en export, que compone el mismo raster. Falla en silencio y solo para los documentos cuyas fuentes están subseteadas o usan encodings no triviales — de ahí que unos PDFs se vieran perfectos y otros no. `kernelLoadDocument` pasa a configurar `getDocument()` según la regla transversal de `05_Worker_Architecture.md` §7: `disableFontFace: true` (glifos por `Path2D`, sin DOM), `useSystemFonts: false`, `useWorkerFetch: false` **explícito**, `cMapUrl`/`cMapPacked`/`standardFontDataUrl` first-party, y **factories propias** de CMap y de standard fonts porque las `DOM*` de pdf.js tocan `document.baseURI` en su primer fetch. Las tres trampas que hacen que omitir cualquiera de esas piezas rompa el visor entero están en ADR-053, Contexto §6. Interfaz pública de §6: sin cambios de firma.
>
> **Nota (v1.6.0, ADR-050, 2026-07-30 — `loadDocument` acepta el password de un PDF protegido)**: `loadDocument` gana un tercer parámetro **opcional** `password?: string`, que el kernel pasa a `getDocument({ data, password })`. Sin él, un PDF protegido abierto con éxito por `PdfEngine` moría acá con `RenderFailedError("No password given")`, rompiendo los tres caminos que dependen de la carga en Render (rasterización para OCR, seed del preview de ADR-044 y export en `mode: "full"`) — bug transporte-independiente, abierto desde ADR-030 y nunca ejercitado porque el Escenario 3 E2E estuvo en `fixme`. El **host** retiene el password junto a `{ buffer, pageCount }` porque lo necesita para re-primear workers nuevos o reemplazados (ADR-043 §5); el **worker no lo retiene** (el `PDFDocumentProxy` ya queda abierto). Ver la enmienda de `08_Security_Model.md` §6 (ADR-050 §3): dónde vive el secreto y hasta cuándo. Para PDFs no protegidos no cambia nada.

> **Nota (ADR-044, 2026-07-23 — el motor deja de escuchar eventos de Grouping; el delta render por overrides se retira)**: los reemplazos autoritativos del preview `anonymized` le llegan al motor por invocación directa del Orchestrator (`renderPage({ kind: "anonymized", mode: "preview", replacements })`, computados desde el snapshot de Grouping — `Orchestrator.md` v1.5.0 §2/§8/§13 casos 26–27). Se retiran de este spec: las suscripciones a `GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED` (§8), `requestDeltaRender` (§6 — sin callers externos), el estado `groupOverrides` + `apply*Overrides` y el índice `pageIndex → groupIds` (`pageGroupIndex`, §12 — su único consumidor era `requestDeltaRender`). Motivo: el primer render `anonymized` salía con `replacements: []` y dejaba `pageGroupIndex` vacío para siempre (deadlock de arranque del preview), y el mecanismo de overrides era lossy (un toggle off→on no podía resucitar los `Replacement` filtrados del input recordado). `lastAnonymizedInputs`/`lastOriginalInputs` **se conservan** (reconstrucción de `RENDER_REQUESTED`, nota de implementación 1), igual que todo el reparto host/worker, supersede y cache de ADR-043/ADR-037. Canales escuchados: solo `EventChannel.UI`.

> **Nota (ADR-043, 2026-07-22 — reparto host/worker para PR13)**: la clase `RenderEngine` queda **entera host-side** — estado (`documents`, cache LRU, `groupOverrides`, `lastAnonymizedInputs`/`lastOriginalInputs`, `pageGroupIndex`, `pendingRenders`), suscripciones (§8), supersede (ADR-037 §4), delta render y emisión de eventos/blob URLs. Al worker va un **kernel sin estado por documento** (pdfjs + OffscreenCanvas + encode; `05_Worker_Architecture.md` §7.4), salvo los `PDFDocumentProxy` cargados por broadcast. Todas las vías de render convergen en `RenderPool.dispatch({ payload, run })` (seam PR11): con factory despacha al worker; sin factory corre el kernel in-process (fallback bit-idéntico, ADR-035). En modo worker, `documents` retiene `{ buffer, pageCount }` (no proxies — viven en cada worker); `unloadDocument` emite el broadcast `unload-document` (ADR-043 §4) y los workers nuevos/reemplazados se re-primean con `load-document` de todos los documentos vigentes (ADR-043 §5). Interfaz pública de §6: sin cambios de firma.

> **Nota (2026-07-19, hallazgo de revisión Hito 10 PR4)**: alcance del supersede de ADR-037 §4 precisado — participa únicamente el flujo originado en `RENDER_REQUESTED` (§8); las invocaciones directas de `renderPage`/`renderPages` (export del Orchestrator vía `RenderPageProvider`, tests) y el delta render interno son inmunes a las entradas de supersede que ese flujo deja registradas (§13 caso 21). `rasterizePage` nunca participó del mecanismo. Sin cambio de contrato público (detalle de implementación interno del motor; no requiere ADR): interfaz de §6, eventos y la clave `(documentId, pageIndex, kind)` de ADR-037 §4 quedan idénticos.

> **Nota (ADR-034, 2026-07-16)**: dos ampliaciones de contrato para el Hito 9: (1) `rasterizePage(documentId, pageIndex, scale, ctx)` — rasterización pura a `ImageData` para el flujo OCR del Orchestrator, **sin** emisión de eventos ni cache LRU (§6); (2) `RenderPageOutput.encoded?: EncodedPageImage`, presente cuando `mode === "full"`, con los bytes codificados que consume el `RenderPageProvider` del Orchestrator (§6, §10; `EncodedPageImage` es canónico de `Contracts.md` §7 desde ADR-034 §3). La creación real del blob de `PREVIEW_UPDATED` (`convertToBlob`, reemplaza el placeholder inline de ADR-031 §5) también llega en el Hito 9.

> **Nota (ADR-031, 2026-07-16)**: `EngineErrorCode.RENDER_FAILED` se agrega a Contracts.md §4 (la fila de §11 lo referenciaba sin respaldo desde v1.0.0). Erratas: la clave del cache LRU incluye `annotations` en el hash (§15.12); el highlight colorea por `AnnotationKind`, no "por tipo" (§13.7). Cast de frontera pdfjs↔OffscreenCanvas permitido en un único punto documentado (Code_Standards §10).

> **Nota (ADR-030, 2026-07-12)**: se agregan `loadDocument`/`unloadDocument` a la interfaz pública (§6). El motor obtiene el PDF fuente por invocación directa del caller (Orchestrator en Hito 9; façade/tests en Hito 7) y mantiene un `Map<documentId, PDFDocumentProxy>` interno. `RenderPageInput` y los eventos no cambian.

> **Nota (ADR-027, 2026-07-11)**: el tipo de config canónico es `RenderConfig` (Contracts.md §6); el alias `RenderEngineConfig` de §6/§15.2 queda eliminado (mismo patrón que ADR-021 §2, ADR-023 §1 y ADR-026).

> **Nota (ADR-021, 2026-07-09)**: este motor se implementa **inline** en su hito, sin crear su pool propio; `WorkerPoolManager` y los pools llegan con el Orchestrator (Hito 9), sin cambio de interfaz pública (precedentes ADR-013/ADR-020). Leer §12 y los ítems de workers/pool del §15 como Hito 9; cancelación cooperativa con checkpoints inline, el SLA < 200 ms se valida en Hito 9/11. Los tests unit/contract/edge mockean la frontera de la librería externa (Code_Standards §10, ADR-021 §5).

> **Nota (v1.16.0, ADR-189, 2026-09-26 — el preview se redibuja a la escala que se ve)**: el motor recuerda, por `(documentId, kind)`, la **escala vigente del preview**: la del último `RENDER_REQUESTED` válido con `mode: "preview"` para ese `kind`, o `previewScale` si el pedido no trae escala. Una invocación directa con `mode: "preview"` y **sin** `scale` (el preview mediado de ADR-044, el precalentado de ADR-151) se dibuja a esa escala, o a `previewScale` si no hay vigente. Si la vigente cambia mientras el kernel trabaja, el resultado no se emite: se descarta y se vuelve a despachar a la vigente con el input vigente (mismo criterio que la generación vieja de ADR-144). Nunca se emite un `PREVIEW_UPDATED` a una escala que ya no es la vigente de ese lado. La escala explícita (export, tests) no cambia, las invocaciones directas siguen fuera del supersede de ADR-037 (caso 21) y la vigente se borra con el estado del documento. Sin cambio de contrato. Ver §2, §9, §13 caso 38, §14 y §15 ítem 32.

> **Nota (ADR-037, 2026-07-17)**: zoom con re-render real. El pipeline de render ya era paramétrico en escala (`RenderPageInput.scale`, `rasterizePage`); lo que faltaba era transportarla en el evento `RENDER_REQUESTED` (`Contracts.md` §8) — ahora el handler del evento la propaga a `renderPages` (§8). Tres piezas nuevas: (1) guard de rango `0 < scale ≤ MAX_RENDER_SCALE` (`InvalidInputError` en invocación directa, `warn` + no-op por evento — §11, §13); (2) la clave del cache LRU de previews incorpora la escala efectiva, y el cache gana un límite adicional por bytes (`PREVIEW_CACHE_MAX_BYTES`, §12); (3) supersede por página: un `RENDER_REQUESTED` con escala distinta descarta el pendiente en cola de esa página o aborta el que está en vuelo, y nunca emite `PREVIEW_UPDATED` de una escala obsoleta (§8, §13). Todo esto vive íntegramente en este motor; el Orchestrator no se toca (no se suscribe a `RENDER_REQUESTED`, ADR-034 §7).

---

## 1. Objetivo

Recibir requests de renderizado por página (`RENDER_REQUESTED` o invocación directa del Orchestrator) y producir imágenes (PNG/JPEG) de cada página, aplicando reemplazos visuales para el lado "anonimizado" o solo highlight para el lado "original".

---

## 2. Responsabilidades

- Renderizar páginas del PDF a `ImageData` o `Blob` (PNG/JPEG) usando OffscreenCanvas en `RenderPool`.
- Cargar el PDF fuente por `documentId` (`loadDocument`) y mantener un `Map` interno de `PDFDocumentProxy` (pdfjs-dist) hasta `unloadDocument`/`dispose` (ADR-030).
- Para `kind = "original"`: render del PDF sin reemplazos, con highlight de grupos habilitados (borde color sobre bbox).
- **Pintar por fragmento, nunca la envolvente** (ADR-074 §4): un `Replacement` con `fragments` (`03_Data_Model.md` §12) se expande, **antes** del bucle de pintado, en N **unidades de pintado** con un rectángulo simple cada una — una **primaria**, que lleva el `replacementValue` y pasa por el camino completo de siempre (shrink-to-fit, repintado de línea, veredicto de degradación), y N-1 de **solo tapado**, que hacen el mismo fondo sin dibujar texto. Sin `fragments` (el caso normal) hay una sola unidad y el pintado es idéntico al previo al ADR. Este motor **no decide** dónde corta la entidad: recibe los rectángulos ya calculados por quien la detectó.
- Para `kind = "anonymized"`: render del PDF con reemplazos aplicados visualmente según `ReplacementMode`:
  - `placeholder` → texto `[<LABEL> <NN>]` sobre bbox (el label puede venir abreviado por ADR-057; este motor no lo decide, solo lo dibuja).
  - `synthetic` → texto sintético sobre bbox.
  - `mask` → texto censurado (`XX.XXX.XXX`) sobre bbox.
  - `initials` → las iniciales (`M.F.`) sobre bbox: un modo con texto, como `placeholder` y `synthetic`, con el ajuste al ancho de ADR-058 §1 (ADR-251 §6).
  - `redact` → fill opaco negro sobre bbox (sin texto).
- **Garantizar que ningún texto de reemplazo se salga de su ancho disponible** (ADR-058 §1): medir con `measureText` y ajustar el tamaño de fuente hasta que entre, **con el piso de fuente mínima escalado por la escala de render** (ADR-086 §2(b); era un piso absoluto de 8px hasta entonces, lo que aplicaba dos umbrales visuales distintos a la misma decisión según el zoom). Aplica a todos los modos con texto, siempre (`initials` incluido, ADR-251 §6). Es la única garantía dura de ADR-058; el resto de sus piezas son calidad.
- Cuando el token **no** entra y las condiciones de ADR-058 §6 se cumplen, **repintar la línea**: tapar de la entidad al fin de línea, dibujar el token y **mover los píxeles** de las palabras siguientes de `lineWords` a su propia x desplazada por el delta, con los colores muestreados del canvas (ADR-210; antes se volvían a escribir con una tipografía calibrada). Si el token entra, no se repinta nada.
- Emitir `AnnotationKind.Degraded` sobre las ocurrencias cuyo texto de reemplazo quedó **más angosto que `DEGRADED_FONT_RATIO` de su ancho natural** (ADR-058 §7, criterio reemplazado por **ADR-086 §1**).
- Rasterizar las **páginas de leyenda** del export (`renderLegendPages`, ADR-059 §5, paginada por ADR-219 §6): dibujo puro de filas de texto sobre un canvas en blanco, sin documento, sin eventos y sin cache. Es el único render de este motor que no corresponde a una página de un PDF.
- Soportar dos calidades: `preview` (escala baja, rápido) y `full` (escala alta, para export).
- Emitir `PREVIEW_UPDATED` (por página, preview), `RENDER_FINISHED`, `RENDER_FAILED`, `PREVIEW_PAGE_FAILED`.
- Escuchar `RENDER_REQUESTED` (único evento consumido desde ADR-044; los cambios de grupos llegan mediados por el Orchestrator como invocaciones directas de `renderPage`).
- Transferir zero-copy `ImageData`/`ArrayBuffer` de vuelta al host.
- Propagar `RENDER_REQUESTED.scale` a `renderPages` (ADR-037 §1); validar contra `MAX_RENDER_SCALE` y aplicar el supersede por página de renders obsoletos (ADR-037 §4), registrando la entrada de supersede **solo para el `kind` pedido** (ADR-056 §4).
- Recordar la **escala vigente del preview** por `(documentId, kind)` y dibujar a esa escala las invocaciones directas de preview sin `scale`, sin emitir nunca un `PREVIEW_UPDATED` a una escala que ya no es la vigente (ADR-189 §1-§2).
- Renderizar **únicamente el `kind` que trae `RENDER_REQUESTED`** (ADR-056 §1), nunca los dos: cada panel del visor pide lo suyo y el motor no infiere nada sobre el otro.
- **Acotar la concurrencia del trabajo pesado de `mode: "preview"` a `renderPoolSize` despachos en vuelo, coalescido por clave (ADR-144)**: `PreviewRenderScheduler` recibe cada `renderPageInternal` de tipo preview, coalesce solicitudes sobre la misma clave (sin disparar más de un despacho real por ráfaga de ediciones) y solo cachea/emite `PREVIEW_UPDATED` para el despacho que no quedó superado por una solicitud más nueva. `rememberInput` sigue sincrónico, sin pasar por el planificador. `mode: "full"` nunca entra a este mecanismo.

---

## 3. Fuera de alcance

- Ensamblar el PDF final (es tarea de `export-engine`).
- Detectar entidades.
- Agrupar ocurrencias.
- Conocer React ni UI.
- Persistir nada.
- Hacer OCR.
- Decidir el modo de reemplazo (lo decide Grouping; Render solo lo aplica).

---

## 4. Dependencias permitidas

- `@anonly/shared`
- `pdfjs-dist` (para render del PDF a canvas; ADR-001)
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `Document`, `Page`, `BoundingBox`, `EntityGroup`, `Replacement`, `ReplacementMode`, `Annotation`, `RenderConfig`, `Word`, `EncodedPageImage` (ADR-034 §3)
- `architecture/04_Event_System.md`: `RENDER_REQUESTED`, `RENDER_FINISHED`, `RENDER_FAILED`, `PREVIEW_UPDATED`, `PREVIEW_PAGE_FAILED` (`GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED` retirados de este motor por ADR-044 — ver nota de cabecera)

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- Cualquier otro motor
- `tesseract.js`, `@huggingface/transformers`, `onnxruntime-web`, `pdf-lib` (pdf-lib es del export-engine)
- Node builtins, libs de network

---

## 6. Interfaces públicas

```ts
// RenderConfig es el tipo canónico de Contracts.md §6 (re-exportado por @anonly/shared);
// se reproduce aquí solo para documentar sus defaults (ADR-027).
export interface RenderConfig {
  readonly previewScale: number;     // default 1.0 (relativo a 72 DPI)
  readonly fullScale: number;        // default 2.08 (~150 DPI)
  readonly jpegQuality: number;      // default 0.85
  readonly cachePages: number;       // default 16 (LRU)
}

export interface RenderPageInput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  readonly mode: "preview" | "full";
  readonly replacements?: ReadonlyArray<Replacement>;  // si kind = "anonymized"
  readonly annotations?: ReadonlyArray<Annotation>;     // highlights, conflicts
  readonly scale?: number;                              // override
  readonly imageFormat?: "png" | "jpeg";               // default png preview, jpeg full
  readonly lineWords?: ReadonlyArray<Word>;             // ADR-058 §5; ver abajo
  readonly interactionRevision?: number;               // ADR-204; default 0
  readonly visibilityWords?: ReadonlyArray<Word>;       // ADR-244 §3; solo anonymized + full; ver abajo
}

export interface RenderPageOutput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  readonly imageData?: ImageData;   // ADR-156: opcional, ausente en la práctica — ningún consumidor de hoy lo puebla, en ningún `mode`
  readonly encoded?: EncodedPageImage; // presente si mode === "full": bytes codificados
                                       // (imageFormat efectivo + config.render.jpegQuality),
                                       // generados donde vive el canvas (ADR-034 §3)
  readonly interactionGeometry?: PreviewInteractionGeometry; // ADR-204: solo preview anonimizado
  readonly textVisibility?: TextVisibility; // ADR-244 §3: presente si y solo si vino visibilityWords
  readonly durationMs: number;
}

export class RenderEngine implements IEngine {
  readonly id = EngineId.Render;
  init(ctx: EngineContext): Promise<void>;
  loadDocument(documentId: string, buffer: ArrayBuffer, password?: string): Promise<void>; // password: ADR-050
  unloadDocument(documentId: string): Promise<void>;
  preparePreviewInput(input: RenderPageInput): boolean; // ADR-204: metadata sin raster; true si hubo solicitud de preview.
  renderPage(input: RenderPageInput, ctx: EngineContext): Promise<RenderPageOutput>;
  renderPages(inputs: ReadonlyArray<RenderPageInput>, ctx: EngineContext): Promise<ReadonlyArray<RenderPageOutput>>;
  // ADR-034 §1; `region` (opcional) desde ADR-065 §5: recorte en PUNTOS de
  // página (mismo espacio que cualquier BoundingBox), que el motor multiplica
  // por `scale` y clampea a los límites de la página. AUSENTE = página entera,
  // bit a bit el comportamiento previo a ADR-065.
  // ADR-158 §1: devuelve la imagen YA CODIFICADA (PNG), no píxeles crudos. El
  // `convertToBlob` se hace del lado donde el canvas ya existe; el consumidor
  // (OCR, vía el productor del façade) recibe unos pocos MB en vez de ~35.
  rasterizePage(documentId: string, pageIndex: number, scale: number, ctx: EngineContext, region?: BoundingBox): Promise<EncodedPageImage>;
  renderLegendPages(                                                                       // ADR-059 §5, paginada por ADR-219 §6
    rows: ReadonlyArray<MarkerLegendRow>,
    pageWidthPt: number,
    pageHeightPt: number,
    ctx: EngineContext,
  ): Promise<ReadonlyArray<EncodedPageImage>>;
  dispose(): Promise<void>;
}
```

> `requestDeltaRender` retirado por ADR-044 (sus únicos callers eran los handlers de `GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED`, también retirados; el re-render por cambio de grupo lo dispara el Orchestrator con `renderPage` y reemplazos del snapshot).

Semántica de `lineWords` y del repintado de línea (ADR-058 §2-§6):

- **Quién las produce**: el Orchestrator, con una función pura host-side que filtra desde `Page.words` las palabras que comparten línea con cada reemplazo. Mismo reparto que `fuseOcrPage` (ADR-041): lógica pura que necesita el `Document` completo, ejecutada por el host, sin estado retenido y sin que ningún motor importe a otro. **Incluye palabras de OCR** (`source: "ocr"`) exactamente igual que las de PDF — es lo que hace que el repintado funcione en documentos escaneados.
- **Cuándo llegan**: solo cuando algún token de esa página podría no entrar, estimado con `estimateTokenWidth` (`Contracts.md` §6) y con margen conservador — ante la duda, se adjuntan. En una página donde todo entra van ausentes y el transporte no cambia respecto de antes de ADR-058.
- **Ausentes nunca es un error.** Si el kernel mide que el token no entra y no tiene `lineWords`, cae al shrink-to-fit (ADR-058 §1) y produce un resultado correcto.
- **Por qué no las extrae el worker**: el kernel tiene el `pageProxy` y podría llamar `getTextContent()` él mismo, ahorrando el cambio de contrato — pero en un PDF escaneado eso devuelve vacío, y las únicas palabras que existen son las de OCR, que viven en el `Document` del Orchestrator. Sería duplicar acá una responsabilidad de `pdf-engine` para obtener un resultado peor.
- **Calibración de la tipografía — eliminada por ADR-210 (v1.18.0).** Lo que sigue describe el comportamiento anterior y queda como registro; no se implementa. Se probaban candidatos —familia genérica (`serif`/`sans-serif`/`monospace`) × peso × estilo, tamaño desde `REPLACEMENT_FONT_HEIGHT_RATIO`— y se elige el que minimiza el error entre `measureText` y los anchos reales de las palabras de la línea. **Se ajusta sobre el conjunto de la línea, no palabra por palabra**: ADR-020 prorratea el ancho dentro de cada run, así que la suma es exacta y los individuales aproximados. **Solo familias genéricas**: el kernel corre con `disableFontFace: true` dentro de un Worker (ADR-053), donde no hay Font Loading API. Si el mejor candidato queda por encima del umbral de error, **no se calibra** y se cae al fallback: una calibración mala produce exactamente la costura visible que se quería evitar.
- **Colores**: `getImageData` sobre el bbox de la palabra original, **antes** de tapar nada y una sola vez por línea repintada. El píxel más oscuro dentro del glifo es la tinta; el color dominante del borde de la caja es el fondo. `REPLACEMENT_BG_COLOR`/`REPLACEMENT_TEXT_COLOR` dejan de ser constantes fijas en este camino, lo que resuelve de paso los fondos de color y sombreados. En una página sin reemplazos que no entren, este mecanismo no agrega ni una lectura del backing store.
- **Reposicionamiento, no re-maquetado**: cada palabra queda en su propia x más un desplazamiento **uniforme**, que preserva el espaciado del texto justificado. Desde ADR-210 el reposicionamiento es de píxeles, no de texto vuelto a escribir (ver la enmienda).

Validación de `scale` (ADR-037 §2): rango válido `0 < scale ≤ MAX_RENDER_SCALE` (`Contracts.md` §6, default 4). Vía invocación directa (`renderPage`/`renderPages`), `scale` inválido o no finito → `InvalidInputError` — endurece una laguna previa (el campo no declaraba validación). Vía evento (`RENDER_REQUESTED`), `scale` inválido → `warn` + no-op del evento (no hay caller al que lanzarle, mismo tratamiento que documento no cargado).

Semántica de `rasterizePage` (ADR-034 §1):

- Rasteriza la página **sin reemplazos ni highlights** (uso: alimentar el OCR desde el Orchestrator, que no puede importar pdfjs).
- **No emite eventos** (`PREVIEW_UPDATED` incluido) y **no toca el cache LRU** de previews.
- Precondición: documento cargado vía `loadDocument`; si no, `InvalidInputError` (ADR-030). `pageIndex` fuera de rango o `scale <= 0` → `InvalidInputError`. Fallo de pdfjs/canvas → `RenderPageFailedError` (retryable).

  **Una cancelación de pdfjs NO es un fallo (ADR-133)**: cuando llega un pedido más nuevo para la misma página, pdfjs descarta el render en vuelo con `RenderingCancelledException` y la vista previa se dibuja igual con el pedido nuevo. Eso se mapea a `CancelledError`, que `worker-pool.ts` re-lanza sin emitir `WORKER_JOB_FAILED`. Envolverla en `RenderPageFailedError` hacía que el cliente levantara "No se pudo generar la vista previa de algunas páginas" por una operación que salió bien. Se reconoce por `err.name`, no por el texto del mensaje: `name` es API pública de pdfjs, el mensaje puede cambiar entre versiones.
- **Devuelve `EncodedPageImage` con `format: "png"`** (ADR-158 §1). PNG y no JPEG: es **sin pérdida**, y este método alimenta el reconocimiento — ahorrar bytes a costa de calidad de entrada está fuera de lo que ADR-158 autoriza. El `widthPx`/`heightPx` del resultado son los del ráster producido (ya multiplicados por `scale`, y del recorte si vino `region`), y son lo que el consumidor necesita para estimar su costo decodificado.
- El encode lo hace el kernel con `convertToBlob` sobre el canvas que ya tiene en la mano. **No es trabajo nuevo**: es el mismo encode que antes hacía tesseract.js del otro lado de la frontera, después de que alguien reconstruyera un canvas para dárselo (ADR-158, Contexto §2).
- En modo pool corre como job del `RenderPool`. El buffer codificado **se clona**, no se transfiere: el consumidor lo retiene entre reintentos (ADR-079, ADR-158 §5), y a unos pocos MB el ahorro de transferir no compensa el riesgo de dejarlo *detached* en el segundo intento.

Semántica de `renderLegendPages` (ADR-059 §5, ADR-219 §6):

- Dibuja la **página de leyenda del export** sobre un `OffscreenCanvas` en blanco del tamaño pedido y devuelve un `EncodedPageImage`. Es el único método del motor que **no requiere `loadDocument` previo** y que no corresponde a ninguna página de ningún PDF: no toca `pageProxy`, no toca pdfjs.
- **No emite eventos, no toca el cache LRU y no participa del supersede por escala** — mismo perfil que `rasterizePage` (ADR-034 §1).
- **Recibe strings ya compuestos** (`MarkerLegendRow`), no `EntityType` ni `EntityGroup`. La proyección desde los grupos y el armado de las filas viven del lado de Export/host; este motor dibuja texto y nada más, y no gana ninguna dependencia semántica nueva. Es lo que mantiene barato el cambio.
- **Layout**: una tabla a `y` incremental con columnas a `x` fijas, con salto de línea dentro de cada celda. **Se pagina** (ADR-219 §6): con tipos propios ya no hay cota de 13 filas.
  - El kernel dibuja una página por job. Desde `RenderLegendPayload.startRow`, dibuja las filas que entran **enteras** debajo del título, y devuelve la imagen y `rowsDrawn` (`RenderLegendPageResult`).
  - El host repite con `startRow + rowsDrawn` hasta dibujarlas todas, y devuelve las imágenes en orden.
  - Cada página repite el título.
  - Una página dibuja siempre al menos una fila. Una fila más alta que la página entera, que con los datos reales no ocurre, va sola en su página y se recorta.
  - Con `rows` vacío devuelve `[]`; Export ya no lo invoca en ese caso (`Export_Engine.md` §13 caso 23).
- **Quién lo invoca**: el Orchestrator, implementando `RenderPageProvider.renderLegend` para `export-engine` — que no puede importar este motor (P-1). Solo se invoca con `ExportOptions.includeMarkerLegend` activo.
- Cruza al RenderWorker como `RenderLegendPayload` bajo `jobType: "render-page"`, sin `WorkerJobType` nuevo; el entry-point lo discrimina por forma como quinto caso del orden de ADR-043 §4.
- Un fallo se propaga como `RenderPageFailedError` y el Export lo trata como fallo de página (retry, y si persiste `EXPORT_FAILED`): una leyenda que no se pudo dibujar **no** degrada a "export sin leyenda" en silencio (`Export_Engine.md` §13 caso 25).

Semántica de `coverImagePart` (ADR-243 §5, paso 5, y §9, punto 4):

```ts
coverImagePart(input: CoverImagePartInput, ctx: EngineContext): Promise<CoveredImagePart>;
// CoverImagePartInput y CoveredImagePart: @anonly/shared (core/Contracts.md §5.3).
```

- Tapa una **parte de imagen de un Word** (`word/media`) para el Word limpio. Decodifica los bytes con `createImageBitmap`, los dibuja en un `OffscreenCanvas` del tamaño de la imagen, pinta cada tapa en píxeles de la parte **con el mismo kernel que pinta los reemplazos de una página** (caja opaca y, salvo `redact`, el texto del reemplazo una vez, con el mismo shrink-to-fit y la misma rotación), y devuelve la imagen codificada de nuevo.
- **Formato**: un JPEG sigue JPEG, con calidad 0,92; cualquier otro formato sale PNG. Los metadatos de la imagen no se copian: el canvas no los tiene. Quien la recibe vuelve a sacar los segmentos de `core/OOXML.md` §6.2.
- **Mismo perfil que `renderLegendPages`**: no requiere `loadDocument`, no toca `pageProxy` ni pdfjs, no emite eventos, no toca el cache LRU y no participa del supersede.
- **Quién lo invoca**: el Orchestrator, implementando `RenderPageProvider.coverImagePart` para `export-engine` (P-1). Solo con `ExportOptions.output: "docx"`.
- Cruza al RenderWorker como `CoverImagePartPayload` bajo `jobType: "render-page"`, sin `WorkerJobType` nuevo: el entry-point lo discrimina por forma, como sexto caso del orden de ADR-043 §4. Los bytes se clonan, como en `rasterizePage`.
- Una imagen que `createImageBitmap` no decodifica, o una tapa fuera de la imagen, es `RenderPageFailedError`, y el Export lo trata como fallo del export, sin reintentos (`Export_Engine.md` §10.1).

Semántica de `visibilityWords` y `textVisibility` (ADR-244 §3, la prueba de visibilidad del PDF con texto):

- **Quién la pide**: el Orchestrator, implementando `RenderPageProvider.renderFullWithText` para `export-engine`, solo con `ExportOptions.output: "pdf-text"`. Pasa las palabras que le da el Export Engine, que son las `Page.words` de la página. El campo con `kind: "original"` o con `mode: "preview"` es `InvalidInputError`. Sin el campo, el render del export no cambia en nada.
- **Qué palabras se prueban**: solo las de `source: "pdf"`. Las de `source: "ocr"` van siempre en `visibleWordIndices`, sin probar, porque salen de la tinta. Una página sin palabras de `source: "pdf"` no hace el segundo dibujo y devuelve `status: "ok"` con las de OCR.
- **El orden**, en el mismo trabajo `render-page`, sin un trabajo nuevo:
  1. Dibuja la página como siempre (dibujo A) y guarda una copia de sus píxeles **antes** de pintar ningún reemplazo.
  2. Pinta los reemplazos y codifica la imagen del export, que sale idéntica a la de un render sin el campo.
  3. Dibuja la página otra vez, en otro canvas del mismo tamaño, con la lista de operaciones filtrada (dibujo B): sin las operaciones que muestran texto (`showText`, `showSpacedText`, `nextLineShowText` y `nextLineSetSpacingShowText`, cambiadas por `dependency`) y con el testigo. El resto del bloque `beginText`…`endText` queda, porque un cambio de estado gráfico adentro del bloque sigue valiendo después; así se cumple la comprobación 3 (precisión del 2026-12-16, como lo midió el spike de `Texto_Preservado_R2`).
  4. Corre las cuatro comprobaciones y, si pasan, la prueba por palabra.
  5. Recién ahí llama a `pageProxy.cleanup()` (ADR-232). Sacar el texto deja la página de pdfjs sin texto hasta esa limpieza: si la imagen del export se dibujara después, saldría sin texto.
- **Falla cerrada.** Filtrar la lista exige tocar `_intentStates`, una parte interna de pdfjs 4.10. Cada página comprueba:
  1. la lista filtrada no tiene operaciones de texto;
  2. se sacaron tantas operaciones de texto como cuenta `getOperatorList()`, la API pública;
  3. las demás operaciones no cambiaron, en orden ni en argumentos;
  4. el testigo, un cuadradito agregado al final de la lista filtrada, aparece en el dibujo B y no en el A. Prueba que B salió de la lista filtrada. Sus píxeles no cuentan para ninguna palabra.

  Si una falla, o si `_intentStates` no existe o no tiene la forma esperada, la página devuelve `textVisibility: { status: "unavailable" }` y la imagen del export igual. **No lanza**: no es un fallo de la página que un reintento arregle. El Export Engine falla con `EXPORT_PDF_TEXT_VERIFY_FAILED` (`Export_Engine.md` §11).
- **La prueba por palabra.** La luma de cada píxel es la de Rec. 601 (0,299 R + 0,587 G + 0,114 B, en 0–255), y un píxel cambia si su luma difiere entre A y B en más de `TEXT_VISIBILITY_LUMA_DELTA`. Una palabra de `source: "pdf"` pasa si cumple las tres reglas:
  1. **Alto**: su caja mide al menos `TEXT_VISIBILITY_MIN_HEIGHT_PT` de alto, en puntos.
  2. **Área propia**: la caja se pasa a píxeles a la escala del render, redondeando hacia afuera y recortada al canvas. Se miran solo los píxeles que no caen en la caja de ninguna otra palabra de `visibilityWords`, de cualquier `source`, con esas cajas ensanchadas `TEXT_VISIBILITY_OWN_AREA_MARGIN_PX` por lado y redondeadas hacia afuera. En esos píxeles cambian al menos `TEXT_VISIBILITY_MIN_PIXELS` y al menos `TEXT_VISIBILITY_MIN_AREA_RATIO` de ellos. Sin un solo píxel propio, la palabra no pasa.
  3. **Tramos**: la caja en píxeles se parte a lo largo de su lado mayor en un tramo por carácter de `Word.text`, contado en code points, todos del mismo ancho. En cada tramo, sobre todos sus píxeles, cambian al menos `TEXT_VISIBILITY_MIN_PIXELS` y al menos `TEXT_VISIBILITY_MIN_AREA_RATIO` de ellos. Si un tramo no pasa, la palabra entera no pasa, también su parte visible.
- **Escala**: la prueba corre a la escala del export. Los dos valores en píxeles se midieron a 150 dpi; a otro dpi se multiplican por `dpi / 150` y se redondean hacia arriba.
- **Lo que devuelve**: `visibleWordIndices` son índices en `visibilityWords`, ascendentes y sin repetir. El kernel no decide nada de las tapas: eso lo hace el Export Engine (`Export_Engine.md` §6).
- **Costo**: un segundo dibujo por página con las comprobaciones, unos 30 ms a 150 dpi medidos en Node (ADR-244 §9). Solo con `pdf-text`.
- **La versión de pdfjs** queda fijada por un test (§14): al actualizar pdfjs, las comprobaciones se vuelven a probar contra sus fallas simuladas antes de aceptar la versión nueva.

Semántica de `loadDocument`/`unloadDocument` (ADR-030; precisiones de modo worker por ADR-043 §3-§5):

- `loadDocument` invoca `getDocument({ data: buffer, password })` de pdfjs-dist (el `password` solo si el caller lo pasó — ADR-050 §1) y guarda el `PDFDocumentProxy` en un `Map<string, PDFDocumentProxy>` interno. **Toma posesión del buffer**: el caller no debe reutilizarlo (coherente con la semántica de transferencia del Hito 9). En modo worker (PR13), el host retiene `{ buffer, pageCount }` (el `pageCount` lo devuelve el `COMPLETED` del broadcast `load-document`; los proxies viven en cada worker — buffer clonado por worker, `05_Worker_Architecture.md` §2.3) y usa el buffer para re-primear workers nuevos/reemplazados.
- `loadDocument` sobre un `documentId` ya cargado destruye el proxy anterior y carga el nuevo (re-carga determinística, sin leak).
- **Opciones de fuentes, CMaps y canvas (ADR-053; ampliado)**: ese `getDocument()` lleva además `disableFontFace: true`, `useSystemFonts: false`, `useWorkerFetch: false`, `cMapUrl: "/pdfjs/cmaps/"` + `cMapPacked: true`, `standardFontDataUrl: "/pdfjs/standard_fonts/"`, y **tres** factories propias: CMap, standard fonts y **canvas**. Las seis opciones y las tres factories son **solidarias**, y cada una tapa un agujero distinto del mismo tipo — pdf.js asumiendo un DOM que dentro de un Worker no existe:
  - Omitir `useWorkerFetch: false` hace que pdf.js evalúe `document.baseURI` y tire `ReferenceError` dentro del Worker, que `kernelLoadDocument` reclasifica como `RenderFailedError` — o sea, el visor entero deja de cargar documentos con un error que no menciona fuentes.
  - Omitir la **`CanvasFactory`** hace que pdf.js caiga a su `DOMCanvasFactory`, que llama `document.createElement("canvas")`, y falla con `Cannot read properties of undefined (reading 'createElement')`. pdf.js pide canvas auxiliares solo cuando la página los necesita —**grupos de transparencia, soft masks, patrones de mosaico y fuentes Type3**—, así que una página de texto y vectores no lo dispara nunca: por eso el motor tenía 57 tests de unidad en verde mientras cualquier PDF salido de un convertidor real fallaba en **todas** sus páginas. El detalle medido está en `roadmap/hitos/Post_Hito10.8_Pendientes.md` §21. La factory pide su contexto con `willReadFrequently: true`, porque pdf.js relee estos canvas para componer.

  Los dos prefijos de URL son constantes nombradas del kernel, no config (ADR-053 §3); los assets los sirve la app bajo `/pdfjs/` (ADR-053 §4).
- **Password (ADR-050)**: el `password` que recibe `loadDocument` se retiene **host-side** junto a `{ buffer, pageCount }` —es lo que permite re-primear un worker nuevo o reemplazado con el mismo documento protegido (ADR-043 §5)— y se borra en `unloadDocument`/`dispose`, igual que el buffer. Viaja en `LoadDocumentPayload.password` a cada worker del broadcast; el **kernel lo usa en `getDocument` y no lo guarda** en ningún estado. Nunca se loguea ni se emite en un evento (`08_Security_Model.md` §6, enmendada por ADR-050 §3).
- `unloadDocument` destruye el proxy y libera la entrada; sobre un `documentId` desconocido es no-op idempotente. En modo worker, emite el broadcast `unload-document` (`UnloadDocumentPayload`, ADR-043 §4) para liberar el proxy de ese documento en cada worker.
- `dispose()` destruye todos los proxies cargados.

---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `PREVIEW_UPDATED` | al renderizar preview de una página, **y también en cache hit** | `PreviewUpdated` con `kind` (`"original" \| "anonymized"`, ver ADR-016), `canvasBlobUrl` y `degraded?` (ADR-062 §1) | async | sí |
| `PREVIEW_PAGE_FAILED` | al fallar preview de una página | `PreviewPageFailed` | async | sí |
| `RENDER_FINISHED` | al terminar un batch de render | `RenderFinished` | async | sí |
| `RENDER_FAILED` | al fallar un batch | `RenderFailed` | async | sí |

Canal: `EventChannel.Render`.

> Nota (corregida por ADR-156): `PREVIEW_UPDATED.canvasBlobUrl` es `URL.createObjectURL(blob)` creado en el host a partir de los bytes ya codificados (`entry.encoded.bytes`, §12) — **no** del `ImageData` crudo, que en `mode: "preview"` ni siquiera cruza el `postMessage` desde ADR-156. El kernel codifica el PNG/JPEG una sola vez (`convertToBlob`, ADR-034 §3) y el host arma el `Blob`/`blobUrl` desde esos bytes. Esto evita `createObjectURL` en el worker (no siempre disponible) sin depender de transportar el RGBA crudo.

> **Nota (ADR-062, `PREVIEW_UPDATED.degraded`)**: las anotaciones `Degraded` que el kernel detectó en **ese** render, devueltas al host junto con la imagen y emitidas con ella en un solo evento — la página que el usuario ve y el veredicto sobre esa página viajan juntos, nunca desfasados. Reglas del campo:
>
> - **Ausente ≡ vacío** (ADR-062 §2): las dos formas significan "esta página, ahora mismo, no tiene reemplazos degradados". La ausencia **nunca** significa "no sé". El campo es opcional para que `shared` → `render-engine` → `apps/react-client` puedan caer en commits separados con los gates verdes (mismo criterio que `lineWords`, ADR-058 §5).
> - **En `kind: "original"` va vacío** por construcción: ese render no pinta reemplazos. El consumidor igual tiene que filtrar por `kind` (ADR-062 §3) — no es responsabilidad de este motor.
> - **El cache hit lo emite desde la entrada guardada** (§12, ADR-062 §4). Es la regla que no se puede omitir: un hit no corre el kernel, y emitir vacío ahí apagaría la marca de la UI al volver a una página ya vista.
> - Este motor **no** agrega ni conserva estado por esto: emite el veredicto de cada render y se olvida. Agregar por grupo, reemplazar por página y decidir qué se muestra es de la UI (ADR-062 §5).

---

## 8. Eventos que consume

| Evento | Cuándo | Acción |
|---|---|---|
| `RENDER_REQUESTED` (canal `ui`) | un panel del visor pide preview/export de sus páginas | `renderPages` con los `pageIndices` indicados, **un solo `RenderPageInput` por página, del `kind` recibido** (ADR-056 §1), y el `scale` recibido (ausente → `previewScale`/`fullScale` según `mode`, ADR-037 §1); si hay un render pendiente en cola o en vuelo para la misma `(documentId, pageIndex, kind)` con otra escala, se descarta/aborta sin emitir `PREVIEW_UPDATED` (supersede, ADR-037 §4 — solo entre renders originados por `RENDER_REQUESTED`; las invocaciones directas de `renderPage`/`renderPages` no participan, caso 21) |

> **Reconstrucción del input y `kind` (ADR-056 §1/§4)**: el payload sigue sin traer `replacements`/`annotations`, así que el input se reconstruye desde el último recordado para esa página (`lastOriginalInputs`/`lastAnonymizedInputs`, nota de implementación 1) — pero **solo el del `kind` pedido**; el mapa del otro lado ni se consulta. Igual con `registerPendingRender`: se registra una sola entrada, la del `kind` pedido. Registrar las dos deja una entrada de supersede sobre la clave del **otro** panel y aborta renders en vuelo legítimos de ese panel apenas las escalas difieran. Antes de ADR-056 el handler reconstruía los dos lados sin condición posible, lo que era correcto mientras el visor tenía scroll sincronizado y dejó de serlo con ADR-054.

Canales escuchados: `EventChannel.UI` (único desde ADR-044; las suscripciones a `EventChannel.Grouping` — `GROUP_REPLACEMENT_CHANGED`/`GROUP_TOGGLED` → `requestDeltaRender` — se retiraron: ese camino era el deadlock de arranque + toggle lossy, ver nota de cabecera).

> Precondición (ADR-030): estas vías por eventos requieren que el documento esté cargado vía `loadDocument`. Si el `documentId` no está cargado, el motor loguea `warn` y no hace nada (no hay caller al que lanzarle) — mismo tratamiento que el Orchestrator da a `groupId` inexistente (06_Pipeline.md §11).

> **Cancelación de la vía por eventos (precisión ADR-052, 2026-07-30)**: `handleRenderRequested` corre con el `ctx` que el motor recibió en `init()` —el de la instancia, no el del documento—, así que un render originado en `RENDER_REQUESTED` **no** es cancelable con el `AbortSignal` por documento del Orchestrator (`abortRegistry.abort(documentId)`). Puede seguir en vuelo y emitir su `PREVIEW_UPDATED` después de un `DOCUMENT_CLOSED`; quien se hace cargo de ese caso es el Orchestrator, revocando el blob URL tardío (ADR-052 §2, `Orchestrator.md` §13 caso 11). El único mecanismo de descarte de esta vía es el supersede por escala (ADR-037 §4). No es un defecto del motor —el contrato de `IEngine.init(ctx)` es por instancia— pero conviene tenerlo escrito: sorprendió una vez.

---

## 9. Entradas

```ts
RenderPageInput {
  documentId: string;
  pageIndex: number;
  kind: "original" | "anonymized";
  mode: "preview" | "full";
  replacements?: ReadonlyArray<Replacement>;
  annotations?: ReadonlyArray<Annotation>;
  scale?: number;
  imageFormat?: "png" | "jpeg";
  lineWords?: ReadonlyArray<Word>;
}
```

**Restricciones**:
- El `documentId` debe haber sido cargado con `loadDocument` antes de `renderPage`/`renderPages`; si no, `InvalidInputError` (ADR-030). En las vías por eventos, documento no cargado → `warn` + no-op (ver §8).
- `pageIndex ∈ [0, pageCount)`.
- Si `kind = "anonymized"`, `replacements` debe estar poblado.
- `scale` si se omite usa `previewScale` o `fullScale` según `mode`, salvo en una invocación directa con `mode: "preview"`, que usa la escala vigente de su `kind` si existe (ADR-189 §2).
- `imageFormat` default: `"png"` para preview (calidad), `"jpeg"` para full (tamaño).
- `lineWords` es **opcional y su ausencia no es un error** (ADR-058 §5): habilita el repintado de línea cuando está, y el motor cae al shrink-to-fit cuando no. No se valida contra `Page.words` ni contra `pageIndex`: el motor confía en la selección host-side y, si viniera vacío o incoherente, las condiciones de §13 caso 26 lo llevan al fallback sin error.
- `visibilityWords` (ADR-244 §3) solo con `kind: "anonymized"` y `mode: "full"`; con otra combinación, `InvalidInputError`. Vacío es válido: devuelve `status: "ok"` sin índices y no hace el segundo dibujo.

---

## 10. Salidas

```ts
RenderPageOutput {
  documentId: string;
  pageIndex: number;
  kind: "original" | "anonymized";
  imageData?: ImageData;  // ADR-156: opcional, ausente en la práctica en los dos `mode`
  encoded?: EncodedPageImage; // solo mode "full" (ADR-034 §3)
  textVisibility?: TextVisibility; // ADR-244 §3: si y solo si la entrada trajo visibilityWords
  durationMs: number;
}
```

`textVisibility` (ADR-244 §3) sale del mismo trabajo que `encoded`. Con `status: "unavailable"`, `encoded` está igual: la imagen no depende de la prueba.

`imageData` es opcional desde ADR-156 y ningún consumidor de hoy lo puebla en ninguno de los dos `mode` — se conserva por si algún día hace falta reintroducirlo, no porque algo lo lea. El blob del preview (`PREVIEW_UPDATED.canvasBlobUrl`) **no** sale de acá: lo arma `emitPreviewUpdated` desde `entry.encoded.bytes` (la entrada interna del cache, siempre codificada — §12), nunca desde `imageData`. En `mode: "full"`, `encoded` trae los bytes PNG/JPEG ya codificados (`convertToBlob` donde vive el canvas, `07_Performance_Strategy.md` §10): es lo que consume el `RenderPageProvider` del Orchestrator para el Export (ADR-034 §3).

---

## 11. Errores posibles

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `RENDER_PAGE_FAILED` | `RenderPageFailedError` | error de renderizado de una página (PDF.js lanza, OOM en canvas) | sí | reintentar 1 vez, si persiste emitir `PREVIEW_PAGE_FAILED` y continuar con otras páginas |
| `CANCELLED` | `CancelledError` | pdfjs descartó el render en vuelo porque llegó otro más nuevo para la misma página (ADR-133) | — | no es un fallo: la pool no emite `WORKER_JOB_FAILED` y no llega al cliente |
| `RENDER_TIMEOUT` | `RenderTimeoutError` | timeout (default 10 s por página preview, 30 s full) | sí | reintentar 1 vez |
| `RENDER_FAILED` | `RenderFailedError` | error fatal en batch, o `getDocument()` falla en `loadDocument` (PDF ilegible para pdfjs; excepcional, la etapa 1 ya lo validó — ADR-030) | no | emitir `RENDER_FAILED`, abortar batch |
| `ENGINE_NOT_INITIALIZED` | `EngineNotInitializedError` | `renderPage` antes de `init` | no | bug del caller |
| `ENGINE_DISPOSED` | `EngineDisposedError` | `renderPage` tras `dispose` | no | bug del caller |
| `INVALID_INPUT` | `InvalidInputError` | input null/undefined, `pageIndex` fuera de rango, `documentId` no cargado (`loadDocument` pendiente), buffer vacío/null en `loadDocument` (ADR-030), o `scale` fuera de `(0, MAX_RENDER_SCALE]`/no finito en invocación directa (ADR-037 §2) | no | bug del caller |

`retryable`: `RENDER_PAGE_FAILED = true`, `RENDER_TIMEOUT = true`. Resto `false`.

---

## 12. Consideraciones de rendimiento

- Corre en `RenderPool` (workers con OffscreenCanvas).
- Costo: 100–500 ms por página preview; 300–1500 ms por página full (150 DPI).
- **Costo de `disableFontFace: true` (ADR-053)**: dibujar cada glifo como `Path2D` es más lento que `ctx.fillText`, y el impacto crece con la densidad de texto de la página. Es el precio de que el render sea correcto dentro de un Worker, no una opción a revisar: sin eso, las páginas con fuentes subseteadas salen en cuadrados. El PR que lo introduce **mide y reporta** el antes/después; optimizarlo (p. ej. cachear `Path2D` por glifo) es trabajo aparte, no de ese PR.
- Memoria: 40–120 MB por worker (canvas + PDF.js worker para render). Un lienzo no espera al recolector: se suelta apenas se usó (ADR-261).
- **ADR-156 (2026-09-11)**: en `mode: "preview"` el kernel ya no transporta el `ImageData` crudo — solo `encoded` (PNG/JPEG) y `degraded`. En `mode: "full"` sigue transportándolo, sin cambios.
- Cache LRU: `cachePages = 16` páginas preview cacheadas en host. Si la página solicitada está en cache, no se re-renderiza. La clave incorpora la escala efectiva: `documentId:pageIndex:kind:mode:scale:hash(replacements ++ annotations)` (extiende la clave de ADR-031 §2 con `scale` — ADR-037 §3); entradas de escalas distintas coexisten y compiten por los mismos slots. Además del límite por items, el cache tiene un límite por bytes `PREVIEW_CACHE_MAX_BYTES = 200 MB` (`Contracts.md` §6, ADR-037 §3) — desde ADR-156, la entrada guarda solo los bytes codificados (no el `ImageData` crudo), así que ese límite acota del orden de diez veces más páginas que antes. Sin invalidación activa al cambiar de escala: las entradas viejas se evictan por LRU natural. Un cambio de escala **siempre re-renderiza** (no hay resampling del bitmap anterior en el motor; ese escalado transitorio es responsabilidad de la UI, ver `ui/Components.md` §5.2). **La entrada guarda además las anotaciones `Degraded` de ese render** (ADR-062 §4), y el hit las emite en `PREVIEW_UPDATED.degraded` igual que el miss: es lo que hace que el veredicto sobreviva al cache en vez de apagarse al volver a una página ya vista. La clave no cambia — `hash(replacements ++ annotations)` ya invalida cuando el usuario edita el `replacementValue`, que es exactamente el momento en que el veredicto tiene que recalcularse.
- Virtualización: solo se renderizan páginas visibles + 1 antes + 1 después. El host envía `RENDER_REQUESTED` solo para visibles.
- Re-render por cambio de grupo (ADR-044): lo dispara el Orchestrator — solo las páginas afectadas, con reemplazos recomputados del snapshot de Grouping (`Orchestrator.md` §13 caso 27). El motor ya no mantiene el índice `pageIndex → groupIds` ni overrides; cada invocación llega autocontenida y el cache LRU absorbe los inputs idénticos.
- Preview primero: si el usuario pide export (full), el motor prioriza preview de la página visible por encima del full de las demás.
- Cancelación: entre operaciones de Canvas (fill, drawImage, convertToBlob). SLA < 200 ms.
- Compresión: `convertToBlob({ type: "image/jpeg", quality: 0.85 })` para full; PNG para preview (sin pérdida, más rápido de comprimir en canvas chicos).

---

## 13. Casos límite

1. **Página sin entidades**: render del PDF sin reemplazos. `kind = "anonymized"` con `replacements = []` → idéntico al original (sin highlights).
2. **Grupo `enabled = false`**: las ocurrencias del grupo no se reemplazan en el render anonimizado. Aparecen como texto original.
3. **Modo `redact`**: fill opaco negro sobre bbox. El texto debajo no se incluye (se pinta antes del `convertToBlob`).
4. **Modo `mask`** (reescrito por ADR-058): texto censurado (`XX.XXX.XXX`) sobre el bbox, **ajustado a su ancho disponible** (`measureText` + `maxWidth`, ADR-058 §1). Es el modo con más riesgo de derrame porque sus formatos son de longitud fija por tipo y no se pueden acortar: el `mask` de IBAN son 24 caracteres, quepan o no.
5. **Modo `placeholder`** (reescrito por ADR-058): `[DNI 01]` sobre bbox, ajustado a su ancho disponible. El label puede llegar ya abreviado por ADR-057 (`[PERS 01]`, `[PRS-01]`); **este motor no elige el nivel, solo dibuja lo que recibe**. Fuente monospace si está disponible, fallback sans-serif. En el camino de repintado la familia es la misma: desde ADR-210 no hay calibración de tipografía.
6. **Modo `synthetic`** (reescrito por ADR-058): valor sintético (`39.123.456`) sobre bbox, ajustado a su ancho disponible. En el camino de repintado, el token usa la misma familia que fuera de él (ADR-210); el texto que lo sigue conserva su propia tipografía porque se mueven sus píxeles.
7. **Highlight en `kind = "original"`**: borde color por `AnnotationKind` (ADR-031; `Annotation` no expone `EntityType`) sobre el bbox de cada ocurrencia de grupos habilitados. Sin fill, solo borde.
8. **Conflicto**: en `kind = "original"`, marca adicional (borde rojo o icono) sobre el bbox en conflicto.
9. **Página muy grande (A3 o más)**: preview scale reduce, full scale 150 DPI. Si el canvas excede limites del navegador (área máxima), se divide en tiles y se cosen (futuro; MVP limita a A4 150 DPI).
10. **1000 páginas**: virtualización + LRU cache. Solo se renderizan visibles. Memoria pico controlada por `cachePages`.
11. **(Retirado por ADR-044)** Delta render sin páginas afectadas: el caso vivía en `requestDeltaRender`; la selección de páginas afectadas por un cambio de grupo es ahora responsabilidad del Orchestrator (`Orchestrator.md` §13 caso 27).
12. **Cancelación entre páginas**: aborta en < 200 ms. El `ImageData` parcial se descarta.
13. **`renderPage` tras `dispose`**: lanza `EngineDisposedError`.
14. **OffscreenCanvas no disponible (Safari viejo)**: fallback a canvas en main thread (más lento). Detectar con `typeof OffscreenCanvas`. v1.0 puede requerir OffscreenCanvas y mostrar warning si no está.
15. **PDF con rotate (páginas rotadas 90/180/270)**: el render respeta la rotación de la página. Los bbox están en coords de página ya rotada (lo garantiza PDF Engine).
16. **`renderPage` sin `loadDocument` previo**: lanza `InvalidInputError`. Por evento (`RENDER_REQUESTED`): `warn` + no-op (ADR-030).
17. **`loadDocument` dos veces con el mismo `documentId`**: destruye el proxy anterior y carga el nuevo. `unloadDocument` de un id desconocido: no-op idempotente (ADR-030).
18. **Zoom cambia mientras hay un render en cola/en vuelo para la misma página (ADR-037 §4)**: el pendiente en cola se descarta sin ejecutarse; el que está en vuelo se aborta en su próximo checkpoint de Canvas; ninguno de los dos emite `PREVIEW_UPDATED`. Solo el request final (post-debounce de la UI) llega a completarse.
19. **`RENDER_REQUESTED.scale` fuera de rango o no finito**: `warn` + no-op del evento (sin caller al que lanzarle); vía `renderPage`/`renderPages` directo: `InvalidInputError` (ADR-037 §2).
20. **Cache a distintas escalas del mismo `(documentId, pageIndex, kind, mode)`**: coexisten como entradas separadas del LRU (clave incluye `scale`); compiten por `cachePages` y `PREVIEW_CACHE_MAX_BYTES` igual que cualquier otra entrada (ADR-037 §3).
21. **Invocación directa vs. supersede (hallazgo de revisión Hito 10 PR4; alcance simplificado por ADR-044)**: las entradas de supersede que registra el flujo de `RENDER_REQUESTED` solo afectan a renders originados por ese mismo flujo. Una invocación directa (`renderPage`/`renderPages` — el export del Orchestrator en `mode: "full"`, los renders mediados del preview de ADR-044 en `mode: "preview"`, tests) nunca las consulta: un export posterior a un preview por evento a otra escala se ejecuta siempre, aunque la entrada del preview siga registrada. Las entradas persisten hasta `unloadDocument`/`loadDocument` (reload)/`dispose` — deliberadamente NO se limpian al completar un render: limpiarlas reintroduce la carrera en la que un render en cola ya superado deja de detectar su reemplazo si el ganador completa y borra la entrada primero. `rasterizePage` no participa del mecanismo (ADR-034 §1).
22. **PDF protegido (ADR-050)**: `loadDocument` sin `password` sobre un PDF encriptado falla en `getDocument` (pdfjs: "No password given") y se mapea a `RenderFailedError` como cualquier otro fallo de carga (§11) — mismo tratamiento que ya tenía, no un camino nuevo. Con `password` correcto carga normal. El password retenido host-side sobrevive a un crash de worker (re-priming, ADR-043 §5) y muere con `unloadDocument`/`dispose`. Un `loadDocument` de re-carga (caso 17) sobre el mismo `documentId` reemplaza también el password retenido, incluido el caso "antes sin password, ahora con".
23. **`RENDER_REQUESTED` de un panel no toca al otro (ADR-056 §1)**: un evento con `kind: "original"` produce exactamente los renders de `original` para sus `pageIndices` — cero renders y cero `PREVIEW_UPDATED` de `anonymized`, aunque el otro panel esté mostrando esas mismas páginas. Simétrico para `anonymized`. El motor no tiene ninguna vía para inferir que el otro lado hace falta: si hace falta, el otro panel emite su propio evento.
24. **Supersede acotado al `kind` pedido (ADR-056 §4)**: un `RENDER_REQUESTED { kind: "original", scale: S }` **no** deja entrada de supersede sobre `(documentId, pageIndex, "anonymized")`. Un render de `anonymized` en vuelo a otra escala, originado por el pedido del otro panel, sobrevive y emite su `PREVIEW_UPDATED` normalmente. Es el caso que protege contra la implementación mecánica del cambio (registrar los dos kinds "porque antes se registraban los dos").
25. **Token más ancho que su bbox (ADR-058 §1)**: se encoge hasta entrar, con el piso de fuente mínima **escalado por la escala de render** (ADR-086 §2(b)), y **nunca** se dibuja fuera del ancho disponible. Vale para los tres modos con texto, con `lineWords` o sin ellas, se cumplan o no las condiciones de repintado. Es el caso que representa la garantía del ADR: si algún otro caso de esta lista falla, éste tiene que seguir valiendo.
26. **Condiciones de repintado no cumplidas (ADR-058 §6)**: el repintado se activa de forma conservadora y **cualquier duda cae al caso 25**. Requiere las cuatro primeras; **la (e) quedó eliminada por ADR-210** junto con la calibración: (a) `lineWords` trae al menos una palabra a la derecha compartiendo banda vertical; (b) los huecos entre palabras consecutivas están en un rango plausible — un hueco desproporcionado delata una fila de tabla o columnas, no una línea; (c) la línea está alineada a la izquierda, inferido de las posiciones — en una centrada o alineada a la derecha, desplazar hacia la derecha es la operación equivocada; (d) el desplazamiento cabe antes del extremo derecho de la caja de texto inferida; ~~(e) la calibración cerró bajo su umbral de error~~. En documentos con mucha tabla o mucho texto centrado el repintado casi no se va a activar, y eso es el comportamiento buscado, no una falla.
27. **Texto rotado (ADR-058 §6, gap conocido)**: `Word` no lleva rotación. *(Errata ADR-065: esta línea decía además que "`pdf-engine` descarta `transform[0]`/`[3]`", lo cual dejó de ser cierto con ADR-063 — el motor ya deriva el bbox de la matriz completa. La conclusión del caso no cambia: el bbox es correcto, pero `BoundingBox` sigue sin campo de rotación por decisión explícita de ADR-063 §5, así que el repintado sigue sin poder distinguir la orientación.)* El texto a **90°/270°** no pasa la condición (a) del caso 26 (sus palabras no comparten banda vertical) y se filtra solo. El texto a **180°** sí comparte banda y **no es distinguible con los datos disponibles**: gap residual reconocido, no bloqueante — el peor caso es una línea de sello o marca de agua repintada con las palabras corridas hacia el lado equivocado, sin superposición. Se verifica en el E2E manual con un PDF sellado. Cerrarlo requiere extender `Word` con la escala de la matriz, que es trabajo aparte con ADR propio.
28. **Aviso de degradación (ADR-058 §7, criterio reemplazado por ADR-086)**: si `anchoDisponible / anchoNatural` —donde `anchoNatural` es lo que el texto mediría a `boxHeight × REPLACEMENT_FONT_HEIGHT_RATIO`— cae por debajo de `DEGRADED_FONT_RATIO`, la ocurrencia se marca con `AnnotationKind.Degraded`, que `paintAnnotations` dibuja como cualquier otro `AnnotationKind`. **El umbral es una razón y no un tamaño en píxeles**, deliberadamente: preview y export renderizan a escalas distintas y un piso absoluto los haría discrepar sobre si el mismo reemplazo degrada.

    **Qué razón, y por qué cambió** (ADR-086): el criterio original medía `tamañoEfectivo / tamañoNatural`, o sea el encogido **vertical** de la fuente. Esa es justamente la compresión que en una caja de cuerpo de texto no puede ocurrir —los dos términos chocaban contra el piso de fuente mínima y el cociente daba 1,00 por construcción—, así que el aviso era inalcanzable fuera de titulares. Lo que arruina la legibilidad es el aplastado **horizontal** de `fillText(..., maxWidth)` (caso 25), y es lo que ahora se mide. No son dos mediciones: el producto de las dos compresiones se simplifica exactamente a la razón de anchos, porque el tamaño final se cancela.

    Y la invariancia de escala pasa de afirmada a **exacta**: el tamaño de referencia va sin piso y sin redondeo (nunca se dibuja), y `REPLACEMENT_MIN_FONT_PX` se multiplica por la escala de render al acotar el bucle de dibujo. Sin las dos cosas la razón derivaba con el zoom, y la misma ocurrencia daba sana a escala 1 y degradada a escala 2. **El piso escalado es del bucle de dibujo y solo de ahí**: la calibración del repintado (caso 26) usa el piso sin escalar, porque su `sizePx` tiene que aproximar el tamaño real de la línea en la página y un piso escalado lo infla hasta apagar el repintado por umbral de error. Caer al fallback **no** basta para avisar — si la señal apareciera en cada fallback aparecería en medio documento y el usuario aprendería a ignorarla. **Se pinta solo en `mode: "preview"`** (ADR-058, nota 2026-08-09): el veredicto se calcula igual en los dos modos, pero `mode: "full"` nunca lo dibuja — es el archivo que un tercero recibe, y hoy no hay ninguna afordancia (ADR-062 dejó la marca del árbol fuera de este hito) que le dé sentido a un recuadro de aviso ahí.
29. **`renderLegendPages` sin documento cargado (ADR-059 §5; se llamaba `renderLegendPage` hasta la v1.20.0)**: funciona. Es la **única excepción** a la precondición de `loadDocument` que rige todo el resto del motor (casos 16 y 22): no hay documento del que hablar, es un dibujo sobre un canvas en blanco. Tampoco emite eventos, ni toca el cache LRU, ni deja entradas de supersede — mismo perfil que `rasterizePage`. Recibe filas de strings ya compuestos: si alguna vez apareciera un `EntityType` o un `EntityGroup` en esa firma, es una regresión de ADR-059 §5, no una mejora.

    > **Layout con salto de línea (precisión 2026-08-19, sin ADR — ADR-059 §5 declara el estilo visual explícitamente fuera de spec)**. La redacción anterior decía "columnas a `x` fijas, **sin salto de línea**", y eso producía un defecto visible en un export real: la celda de prefijos crece con la escalera de abreviaturas (ADR-057, 3 niveles) por las variantes de género (ADR-060), así que un tipo `Person` puede acumular hasta 9 prefijos —`"HOMB, PRS, MUJ, HOMBRE, HOM, MUJER"` medido— y en una sola línea **se superpone con la columna del nombre del tipo**. La referencia queda ilegible justo donde tiene que explicar qué significa cada marcador. Ahora:
    >
    > - **Cada celda se envuelve** por palabras contra el ancho de su columna (`measureText`, el mismo mecanismo del shrink-to-fit de ADR-058 §1), y el **alto de fila sigue al contenido** en vez de ser fijo.
    > - **Los offsets de columna son fracciones del ancho útil**, no puntos absolutos. Eran `0/220/420 pt`, tuneados para A4: en un documento más angosto que ~520 pt la tercera columna se dibujaba **fuera de la página** (la leyenda usa el ancho de la primera página del documento, no A4 fijo). Las fracciones `0 / 0.43 / 0.81` reproducen el layout de A4 a un punto de distancia.
    > - **El título también se envuelve**, por el mismo motivo (48 caracteres a 16 px no entran en una página angosta).
    > - ~~Sigue sin haber paginación (ADR-059 §5)~~. **Desde la 1.1 la leyenda se pagina** (ADR-219 §6, caso 40): las filas que no entran en la página siguen en otra, y solo una fila más alta que la página entera se corta en el margen inferior, sola en su página.
30. **`rasterizePage` con `region` (ADR-065 §5)**: devuelve el `EncodedPageImage` (PNG, ADR-158 §1) **solo del recorte**, de tamaño `region.width × scale` por `region.height × scale` **redondeado a píxeles enteros**: el clampeo redondea cada **borde** del rectángulo (no el ancho y el alto por separado, que introduciría un sesgo acumulado en la posición), así que la dimensión resultante puede diferir del producto exacto en ≤ 1 px. Sigue sin emitir eventos, sin tocar el cache LRU y sin dejar entradas de supersede — el perfil de `rasterizePage` no cambia, solo el área. Una `region` que se sale de la página se **clampea** a sus límites; una `region` de área cero (o negativa) tras el clampeo lanza `InvalidInputError`, igual que `scale <= 0`. **Sin `region` el resultado es idéntico al previo a ADR-065**, que es lo que mantiene intacto el flujo de OCR de páginas textless.
31. **Reemplazo sobre un bbox con `rotation: 90` o `270` (ADR-066 §7)**: el token se dibuja rotado, centrado en la caja, y el shrink-to-fit mide contra el **lado largo**. Sigue valiendo la garantía del caso 25: nada se dibuja fuera del rectángulo. Con `rotation: 180` **no** se rota (quedaría cabeza abajo y la caja es la misma que en 0°); sin `rotation`, el pintado es idéntico al previo a ADR-066 — ésa es la no regresión. `redact` es inmune en los cuatro casos: rellena el rectángulo y no dibuja texto. El caso 27 (texto rotado como gap del **repintado de línea**) no cambia: `rotation` orienta el token del reemplazo, no habilita el repintado de la línea vecina.
32. **Reemplazo de una entidad partida en varias líneas (ADR-074 §4/§5)**: el `Replacement` llega con `fragments` y se expande en N unidades de pintado. Se tapan **los N** rectángulos y el `replacementValue` se dibuja **una sola vez**, en el **más ancho** (empate → el primero en orden de lectura). La envolvente no se pinta nunca: es lo que producía la barra de 557 pt que destruía las dos líneas enteras. En `redact` no hay unidad primaria — los N son fill negro, sin texto, que es lo correcto y lo que el usuario espera. Sin `fragments` no hay expansión y el pintado es **idéntico bit a bit** al previo al ADR: ésa es la no regresión.
   **Por qué el más ancho y no el primero**: el primer fragmento suele ser el trozo corto que quedó al final del renglón (`Diego`, en el caso medido), y meter ahí `[PERSONA 03]` lo manda al shrink-to-fit y a la marca de degradación del caso 28, habiendo un rectángulo holgado un renglón más abajo. Es una decisión de **este** motor y se puede revisar sin tocar ningún contrato.
33. **Degradación y repintado sobre una unidad de pintado (ADR-074 §4/§6)**: el veredicto del caso 28 se computa contra el fragmento **donde se dibuja**, no contra la envolvente — hoy una entidad de dos líneas mide contra 557 pt de ancho, el token entra sobrado y la marca **nunca se enciende**, justo en el caso peor. Consecuencia esperada: algunas entidades multi-línea encienden la marca que hoy no encienden, con su remedio ya documentado (editar el valor a mano, ADR-058 §4 / ADR-062, que ADR-076 vuelve confiable). Las unidades de solo tapado **no** producen `Degraded` —no dibujan texto, no pueden degradarlo—, así que sigue habiendo como mucho una `Annotation` por `occurrenceId` y su `id` no colisiona. El repintado de línea del caso 26 opera también por unidad: `otherReplacements` ve a los fragmentos vecinos como reemplazos independientes, que es lo correcto para el límite de "no cruzar hacia el territorio de otra entidad".

34. **Cancelación de pdfjs durante un render (ADR-133)**: cuando llega un pedido más nuevo para la misma página —zoom, cambio de tamaño de ventana, conmutar Original ↔ Anonimizado— pdfjs descarta el render en vuelo con `RenderingCancelledException`. La vista previa se dibuja igual con el pedido nuevo. Se mapea a `CancelledError` y **no** a `RenderPageFailedError`: la pool re-lanza el primero sin emitir `WORKER_JOB_FAILED`, así que deja de contarse como fallo. Se reconoce por `err.name` y nunca por el texto del mensaje.

35. **Un `unloadDocument`/`dispose` con trabajos de preview pendientes o en vuelo (ADR-144 §8)**: toda entrada del `PreviewRenderScheduler` cuya clave empiece con el `documentId` que se da de baja (o todas, sin filtro, en `dispose`) se rechaza de inmediato con `CancelledError` y se borra del `Map` interno — sin esperar a que un `pool.dispatch` en vuelo termine, porque no hay forma de cancelarlo a mitad de camino sin una señal nueva que el ADR no pide. El resultado del kernel, cuando eventualmente llega, se descarta sin cachear ni emitir `PREVIEW_UPDATED`: la entrada ya no está, así que es un no-op. Invariante verificable: ningún descriptor con el prefijo de ese `documentId` sobrevive a la baja — "un descriptor que sobreviva a un `closeDocument` es una fuga" (ADR-144, Consecuencias).
36. **Una solicitud de preview coalesce sobre una clave con trabajo en vuelo (ADR-144 §3/§5/§6)**: `documentId|pageIndex|kind|mode|scale|imageFormat` es la clave — **sin** `replacements`/`annotations`, que es justo lo que cambia entre una ráfaga de ediciones sobre la misma página. Una solicitud nueva sobre una clave ocupada no dispara un segundo despacho: bumpea la generación y el máximo de prioridad, y devuelve la MISMA promesa que ya estaban esperando los llamadores anteriores. Si el despacho en vuelo resuelve con la generación ya vieja (alguien coalesció una solicitud más nueva mientras corría), el resultado se descarta **sin cachear ni emitir `PREVIEW_UPDATED`** y se redespacha leyendo el input autoritativo **vigente** (`lastAnonymizedInputs`/`lastOriginalInputs`, nunca el snapshot que armó la entrada) — recién el despacho que no queda superado cachea/emite y asienta la promesa compartida. `mode: "full"` (export) **nunca** entra a este mecanismo: sigue despachando inmediato con prioridad 1000, sin coalescer con nada, bit a bit como antes de ADR-144.
37. **`renderPage`/`renderPages` sin `ImageData` en el output público, en ningún `mode` (ADR-156)**: `output.imageData` es `undefined` tanto en `mode: "preview"` como en `mode: "full"` — el campo quedó opcional para el día en que haga falta reintroducirlo, no porque algo lo puebla hoy. `output.encoded` sigue presente **solo** en `mode: "full"`, sin cambios (caso 20 de `Contracts.md`/ADR-034 §3 no se toca). El blob del preview (`PREVIEW_UPDATED.canvasBlobUrl`) sale de `entry.encoded.bytes`, igual que antes de este ADR — `emitPreviewUpdated` no cambia una línea. Un cache **hit** también devuelve `imageData: undefined`: la entrada interna (`InternalCacheEntry`) nunca lo guardó, para ningún `mode`.
38. **Preview mediado con zoom distinto de 100% (ADR-189)**: con un `RENDER_REQUESTED { kind: "anonymized", scale: 1.5 }` previo, un `renderPage` directo sin escala para ese lado se dibuja a 1,5. Si llega un `RENDER_REQUESTED` a otra escala mientras el kernel trabaja, el resultado a 1,5 se descarta sin emitir y se redespacha a la escala nueva con el input vigente. La escala vigente de un lado no afecta al otro, un `RENDER_REQUESTED` con escala inválida no la modifica, y `unloadDocument`/`loadDocument` de recarga/`dispose` la borran.

40. **La hoja de referencia se pagina (ADR-219 §6)**: con más filas de las que entran en una página, `renderLegendPages` devuelve varias imágenes. Cada fila aparece **exactamente una vez**, entera, en el orden recibido; cada página repite el título; ninguna página sale vacía. Con las filas de la 1.0.2 (13 tipos como máximo) sigue siendo una sola página, idéntica a la de antes. La única fila que no sale entera es una más alta que la página entera (§6): va sola en su página, recortada, y la fila siguiente arranca la página siguiente.


41. **Cleanup de página después de dibujar, solo en OCR y export** (ADR-232): `kernelRasterizePage` llama a `pageProxy.cleanup()` una vez por página, después de que `renderPageOntoContext` resolvió y antes de codificar o devolver la imagen. `kernelRenderPage` lo hace solo con `mode === "full"`; con `mode: "preview"` no lo llama nunca. Si el render falla o se cancela, no se llama (el error se propaga como hasta hoy, y la página se libera al descargar el documento). La imagen entregada es bit a bit la misma que sin el cleanup. **Con `visibilityWords`** (ADR-244 §3), la limpieza va después del segundo dibujo (§6).

42. **La imagen del export no cambia con la prueba** (ADR-244 §3): un render con `visibilityWords` devuelve en `encoded` los mismos bytes que el mismo render sin el campo, en una página con texto. Es el test del orden: si el segundo dibujo fuera antes, la imagen saldría sin texto.
43. **Las palabras escondidas no pasan** (ADR-244 §3): texto debajo de una caja negra, blanco sobre blanco, con opacidad 0, debajo de una imagen, en modo de dibujo invisible (`Tr 3`), recortado y de 0,1 pt. Ninguna está en `visibleWordIndices`; las visibles de la misma página sí.
44. **Área propia** (ADR-244 §3): una palabra invisible que pisa una visible, con solape de 1 a 100 %, de costado, dos o tres apiladas, y girada 90, 180 y 270°, no pasa; la visible de abajo sí. Una palabra cuyas cajas ensanchadas de las demás no le dejan ningún píxel propio no pasa.
45. **Tramos** (ADR-244 §3): una palabra fundida por el PDF Engine con letras escondidas al principio, en el medio o al final no pasa entera, tampoco su parte visible. Con un solo carácter escondido tampoco, que es la trampa que el spike no midió.
46. **Palabras de OCR**: van siempre en `visibleWordIndices`, sin probar. Una página con solo palabras de OCR no hace el segundo dibujo.
47. **Falla cerrada** (ADR-244 §3): cada una de las fallas simuladas de la segunda ronda (el filtro que no se aplica, los códigos corridos, `_intentStates` que desaparece, otra lista, y el filtro que saca de más) da `status: "unavailable"`, sin lanzar, con `encoded` presente.
48. **`visibilityWords` fuera del export**: con `kind: "original"` o `mode: "preview"`, `InvalidInputError`. Vacío: `status: "ok"`, sin índices y sin segundo dibujo.
49. **La versión de pdfjs** (ADR-244 §3): un test falla si cambia la versión de `pdfjs-dist` respecto de la que pasó las fallas simuladas del caso 47.
---

## 14. Casos de prueba

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `rasterizePage releases the page objects after drawing it (ADR-232)` | `kernel.test.ts` | unit | caso 41: con un `PDFPageProxy` doble, `cleanup()` se llama una vez, después de `render().promise` y antes de devolver la imagen |
| `a full render releases the page objects and a preview render does not (ADR-232)` | `kernel.test.ts` | unit | caso 41: `mode: "full"` llama a `cleanup()` una vez; `mode: "preview"` no lo llama, también al redibujar la misma página a otra escala |
| `a failed or cancelled render does not call cleanup (ADR-232)` | `kernel.test.ts` | edge | caso 41: si `render().promise` rechaza (fallo o cancelación), `cleanup()` no se llama y el error sigue mapeándose como hoy |
| `a failed render frees its canvases (ADR-261)` | `kernel.test.ts` | edge | §12: `rasterizePage` y `renderPage`, con el dibujo que falla |
| `mapea la cancelación de pdfjs a CancelledError, no a RenderPageFailedError` | `kernel.test.ts` | unit | ADR-133 |
| `no se deja engañar por el texto del mensaje` | `kernel.test.ts` | edge | un fallo real cuyo mensaje dice "cancelled" sigue siendo fallo: la decisión es por `err.name`, que es API pública de pdfjs |
| `un fallo real sigue siendo RenderPageFailedError con su motivo` | `kernel.test.ts` | unit | el mapeo no se traga los fallos de verdad |
| `renderPage returns an encoded image with correct dimensions (ADR-156: imageData is always undefined)` | `contract.test.ts` | contract | caso 37 |
| `full mode output includes encoded bytes with effective format and quality` | `contract.test.ts` | contract | caso 37 |
| `emits PREVIEW_UPDATED after preview render` | `contract.test.ts` | contract | invariante |
| `emits RENDER_FINISHED after batch` | `contract.test.ts` | contract | invariante |
| `original kind renders no replacements` | `unit.test.ts` | unit | caso 1/7 |
| `anonymized kind with empty replacements = original` | `edge.test.ts` | edge | caso 1 |
| `disabled group's occurrences appear as original text` | `edge.test.ts` | edge | caso 2 |
| `redact mode paints opaque black over bbox` | `edge.test.ts` | edge | caso 3 |
| `mask mode renders censored text over bbox` | `edge.test.ts` | edge | caso 4 |
| `placeholder mode renders [TYPE NN] over bbox` | `edge.test.ts` | edge | caso 5 |
| `synthetic mode renders synthetic value over bbox` | `edge.test.ts` | edge | caso 6 |
| `highlight border on original kind` | `unit.test.ts` | unit | caso 7 |
| `conflict marker on original kind` | `edge.test.ts` | edge | caso 8 |
| `no subscriptions on grouping channel` | `contract.test.ts` | contract | ADR-044 (reemplaza a `delta render only re-renders affected pages`; la matriz de `04_Event_System.md` §11 lo cubre además desde el Orchestrator) |
| `cancel within 200ms` | `cancel.test.ts` | cancel | caso 12 |
| `throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 13 |
| `LRU cache evicts oldest when full` | `unit.test.ts` | unit | cache |
| `cache hit skips render` | `unit.test.ts` | unit | cache |
| `rotated page renders with correct orientation` | `edge.test.ts` | edge | caso 15 |
| `throws InvalidInputError when document not loaded` | `edge.test.ts` | edge | caso 16 |
| `rasterizePage returns an EncodedPageImage (png) without emitting events nor touching cache` | `contract.test.ts` | contract | ADR-034 §1 + ADR-158 §1 |
| `rasterizePage throws InvalidInputError when document not loaded or scale <= 0` | `edge.test.ts` | edge | ADR-034 §1 |
| `rasterizePage with a region returns only the cropped image, encoded` | `unit.test.ts` | unit | caso 30 (ADR-065 §5 + ADR-158 §1): `widthPx`/`heightPx` = `region × scale` |
| `rasterizePage without a region is unchanged` | `unit.test.ts` | unit | caso 30: garantía de no regresión del flujo OCR de páginas textless |
| `rasterizePage clamps a region that exceeds the page` | `edge.test.ts` | edge | caso 30 |
| `rasterizePage throws InvalidInputError on an empty region` | `edge.test.ts` | edge | caso 30 |
| `replacement over a rotated bbox is drawn rotated` | `unit.test.ts` | unit | caso 31 (ADR-066 §7): `rotation: 90` rota el contexto y centra el token |
| `shrink-to-fit measures against the long axis when rotated` | `unit.test.ts` | unit | caso 31: en 16×173 el token dispone de 173, no de 16 |
| `replacement without rotation is drawn exactly as before` | `unit.test.ts` | unit | caso 31: garantía de no regresión de ADR-066 §7 |
| `rotated replacement never draws outside its bbox` | `unit.test.ts` | unit | caso 31 + caso 25: la garantía de ADR-058 §1 se conserva |
| `rotation 180 is not rotated` | `unit.test.ts` | unit | caso 31 (ADR-066 §7) |
| **`a replacement with two fragments paints two boxes and one fillText`** | `unit.test.ts` | unit | caso 32 (ADR-074 §4/§5) — **el test que define el ADR** de este lado: el texto va en el fragmento **más ancho** |
| **`a replacement without fragments produces the exact same canvas calls as before`** | `unit.test.ts` | unit | caso 32 — **no-regresión bit a bit** del caso normal |
| `redact with N fragments paints N black boxes and no text` | `unit.test.ts` | unit | caso 32 (ADR-074 §4) |
| `the degradation verdict is computed against the chosen fragment, not the envelope` | `unit.test.ts` | unit | caso 33 (ADR-074 §6) — un caso que hoy no degrada y que con el ADR sí |
| `at most one Degraded annotation per occurrenceId, however many fragments` | `edge.test.ts` | edge | caso 33 (ADR-074 §4) |
| `line repaint sees sibling fragments as independent replacements` | `unit.test.ts` | unit | caso 33 + caso 26 — el límite de "no cruzar hacia otra entidad" |
| `full mode output includes encoded bytes with effective format and quality` | `contract.test.ts` | contract | ADR-034 §3 |
| `preview mode output has no encoded field` | `unit.test.ts` | unit | ADR-034 §3 |
| `RENDER_REQUESTED for unloaded document warns and no-ops` | `edge.test.ts` | edge | caso 16 |
| `loadDocument twice replaces previous proxy` | `edge.test.ts` | edge | caso 17 |
| `unloadDocument on unknown id is a no-op` | `edge.test.ts` | edge | caso 17 |
| `loadDocument with password opens an encrypted PDF` | `edge.test.ts` | edge | caso 22 (ADR-050; fixture `protected.pdf`) |
| `loadDocument without password on an encrypted PDF fails with RenderFailedError` | `edge.test.ts` | edge | caso 22 (ADR-050; es el bug que motivó el ADR) |
| `re-primed worker reloads a password-protected document` | `unit.test.ts` | unit | caso 22 (ADR-050 §2 + ADR-043 §5; el host retiene el password, el kernel no) |
| `dispose destroys loaded PDFDocumentProxies` | `contract.test.ts` | contract | limpieza (ADR-030) |
| `1000 pages only render visible + adjacent` | `stress.test.ts` (en `src/__tests__/` hasta que exista `tests/stress/`; ADR-031 §5) | stress | caso 10 |
| `OffscreenCanvas fallback when unavailable` | `edge.test.ts` | edge | caso 14 |
| `RENDER_REQUESTED propagates scale to renderPages` | `contract.test.ts` | contract | ADR-037 §1 (adaptado por ADR-056: un solo `kind` por evento, ya no `>= 2` renders) |
| `RENDER_REQUESTED with kind "original" renders only original (no anonymized render, no PREVIEW_UPDATED)` | `contract.test.ts` | contract | caso 23 (ADR-056 §1) |
| `RENDER_REQUESTED with kind "anonymized" renders only anonymized` | `contract.test.ts` | contract | caso 23 (ADR-056 §1) |
| `RENDER_REQUESTED registers a supersede entry only for the requested kind` | `edge.test.ts` | edge | caso 24 (ADR-056 §4) |
| `an in-flight anonymized render is not aborted by an original request at another scale` | `edge.test.ts` | edge | caso 24 (ADR-056 §4) |
| `scale out of range warns and no-ops via event, throws InvalidInputError via direct call` | `edge.test.ts` | edge | caso 19 (ADR-037 §2) |
| `superseded render in queue is discarded without PREVIEW_UPDATED` | `edge.test.ts` | edge | caso 18 (ADR-037 §4) |
| `superseded render in flight aborts at next checkpoint without PREVIEW_UPDATED` | `edge.test.ts` | edge | caso 18 (ADR-037 §4) |
| `direct full render (export) ignores supersede entry left by a completed event render at another scale` | `edge.test.ts` | edge | caso 21 (hallazgo PR4 Hito 10) |
| `direct preview render (mediated) ignores supersede entry at another scale (group change is not lost)` | `edge.test.ts` | edge | caso 21 (hallazgo PR4 Hito 10; reformulado sobre `renderPage` directo por ADR-044) |
| `cache key includes scale; different scales coexist` | `unit.test.ts` | unit | caso 20 (ADR-037 §3) |
| `cache evicts by PREVIEW_CACHE_MAX_BYTES in addition to cachePages` | `unit.test.ts` | unit | ADR-037 §3 |
| **`replacement text never exceeds its available width` (propiedad, sobre casos generados)** | `unit.test.ts` | unit | caso 25 (ADR-058 §1) — **es la aserción que representa la garantía; la única de ADR-058 que no puede quedar en amarillo** |
| `token much wider than its bbox is drawn at the 8px floor without overflow` | `edge.test.ts` | edge | caso 25 |
| `all three text modes respect the fit; redact is unchanged` | `edge.test.ts` | edge | caso 25 |
| `line repaint does not trigger when the token fits (current path preserved)` | `unit.test.ts` | unit | ADR-058 §2 — no-regresión |
| `token that does not fit with lineWords absent falls back without error` | `unit.test.ts` | unit | ADR-058 §5 |
| ~~`calibration picks the lowest-error candidate over a known set of widths`~~ | `unit.test.ts` | unit | **Retirado por ADR-210**: la calibración se elimina |
| `shift is uniform: relative distances between repainted words are preserved` | `unit.test.ts` | unit | ADR-058 §2 — protege la decisión de reposicionar en vez de re-maquetar |
| `no trailing word to the right → fallback` | `edge.test.ts` | edge | caso 26 (a) |
| `disproportionate gap (table row) → fallback` | `edge.test.ts` | edge | caso 26 (b) |
| `centered line → fallback` | `edge.test.ts` | edge | caso 26 (c) |
| `no room before the right margin → fallback` | `edge.test.ts` | edge | caso 26 (d) |
| ~~`calibration error above threshold → fallback`~~ | `edge.test.ts` | edge | **Retirado por ADR-210**: la condición (e) se elimina |
| `90° rotated text does not activate repaint (no shared vertical band)` | `edge.test.ts` | edge | caso 27 |
| `ink and background colours sampled from a page with a non-white background` | `edge.test.ts` | edge | ADR-058 §4 |
| `OCR words (source: "ocr") drive the repaint like PDF words` | `edge.test.ts` | edge | ADR-058 §5 — la propiedad que hace que los escaneados entren sin código propio |
| `Degraded annotation emitted only below DEGRADED_FONT_RATIO, not on every fallback` | `unit.test.ts` | unit | caso 28 (ADR-058 §7) |
| `same replacement yields the same degraded verdict across scales` | `unit.test.ts` | unit | caso 28 — prueba de que el umbral es invariante a la escala |
| `Degraded annotation is never painted in mode: full, regardless of severity` | `unit.test.ts` | unit | caso 28 — ADR-058, nota 2026-08-09 (preview-only) |
| `un token largo en una caja de cuerpo de texto SÍ degrada` | `unit.test.ts` | unit | **ADR-086 §1** — el defecto que motivó el ADR: con el criterio anterior este caso daba veredicto vacío sobre un reemplazo ilegible |
| `un placeholder normal en una caja apretada NO degrada` | `unit.test.ts` | unit | ADR-086 §3 — la otra dirección del umbral, con `[PERSONA 01]` y `[ORGANIZACION 01]`. Cae si el umbral vuelve a 0,6 |
| `el piso de dibujo llega escalado al fitting: a escala 2 no se dibuja a 8px` | `unit.test.ts` | unit | ADR-086 §2(b) sobre el **call site** — el test puro de `kernel.test.ts` verifica la función, no que `paintReplacements` le pase el piso escalado |
| `el veredicto es idéntico a toda escala, también cuando el bucle toca el piso` | `unit.test.ts` | unit | ADR-086 §2, de punta a punta |
| `widthRatio es idéntico a toda escala, también cuando el piso muerde` | `kernel.test.ts` | unit | ADR-086 §2 — invariancia **exacta** (`toBeCloseTo`, 6 decimales). El evento solo expone un booleano, y un booleano no distingue "invariante" de "varía pero siempre cruza el umbral" |
| `el piso de dibujo escala: a escala 2 el bucle frena en 16px, no en 8` | `kernel.test.ts` | unit | ADR-086 §2(b) sobre la función pura |
| `naturalSizePx no tiene piso ni redondeo` | `kernel.test.ts` | unit | ADR-086 §2(a) |
| `un texto que entra holgado no degrada, y el vacío tampoco` | `kernel.test.ts` | unit | ADR-086 §1 — el `Math.min(1, …)` y la guarda de ancho natural 0 (división por cero) |
| `fitsNaturally mide contra el tamaño de dibujo: a fullScale un token que no entra repinta` | `unit.test.ts` | unit | ADR-086 §2, **tercera categoría**: `fitsNaturally` es la condición de activación de §2 —no un veredicto— así que mide contra el tamaño de DIBUJO, no contra la referencia. La geometría discrimina las tres variantes sobre el mismo ancho disponible |
| `fitsNaturally mide contra el tamaño de dibujo: a fullScale un token que entra no repinta` | `unit.test.ts` | unit | La bicondicional de §2 (**"si el token entra, no se repinta nada"**), que hasta ADR-086 no estaba falsificada por ningún test a ninguna escala. El `originalValue` mide exactamente lo que la caja declara: sin esa consistencia la calibración rechaza el plan por la condición (e) y el test pasa sin ejercitar `fitsNaturally` |
| `line repaint still activates at fullScale on a body-text box` | `unit.test.ts` | unit | **Se conserva con otra razón (ADR-210)**: sin calibración, lo que protege es que la decisión no dependa de la escala. Razón original — ADR-058 §6(e), **regresión de ADR-086**: el piso escalado se había filtrado a la calibración y apagaba el repintado en el export. Los demás tests de repintado corren a `previewScale: 1`, donde el piso escalado y el absoluto coinciden |
| `renderLegendPages returns images with the requested dimensions` | `contract.test.ts` | contract | caso 29 (ADR-059 §5) |
| **`renderLegendPages paginates rows that do not fit and draws each row exactly once`** | `unit.test.ts` | unit | caso 40 (ADR-219 §6) |
| `every legend page repeats the title and draws at least one row` | `unit.test.ts` | unit | caso 40 |
| `a legend row taller than the page goes alone on its page and the next row starts a new page` | `edge.test.ts` | edge | caso 40 — sin esto, el host no avanzaría nunca |
| `renderLegendPages works without a loaded document` | `contract.test.ts` | contract | caso 29 — la única excepción a la precondición de `loadDocument` |
| `renderLegendPages emits no events, does not touch the LRU cache nor supersede` | `contract.test.ts` | contract | caso 29 — mismo perfil que `rasterizePage` |
| `13 rows fit in one legend page, drawn at incremental y with fixed columns` | `unit.test.ts` | unit | ADR-059 §5 |
| `una celda de prefijos larga se corta en varias líneas y no invade la columna siguiente` | `unit.test.ts` | unit | §13 caso 29, precisión de layout — es el defecto medido en un export real (prefijos de `Person` superpuestos con el nombre del tipo) |
| `una fila que se parte en varias líneas empuja a la siguiente hacia abajo` | `unit.test.ts` | unit | §13 caso 29: el alto de fila sigue al contenido |
| `en una página angosta ningún texto se dibuja fuera de la página` | `unit.test.ts` | unit | §13 caso 29: offsets como fracción del ancho útil. Reemplaza a un test que usaba 400 pt y afirmaba el conteo de `fillText` — pasaba mientras la tercera columna se dibujaba **entera fuera** de la página |
| `worker entry-point discriminates RenderLegendPayload without colliding with the other four render-page shapes` | `unit.test.ts` | unit | ADR-043 §4, quinto caso |
| `worker entry-point discriminates CoverImagePartPayload as the sixth render-page shape` | `unit.test.ts` | unit | ADR-043 §4, sexto caso (ADR-243 §9) |
| `coverImagePart paints each cover like a page replacement` | `unit.test.ts` | unit | ADR-243 §9, punto 4: caja opaca y texto una vez; `redact` sin texto |
| `coverImagePart keeps JPEG as JPEG and turns anything else into PNG` | `unit.test.ts` | unit | ADR-243 §9, punto 4 |
| `coverImagePart needs no loaded document and emits nothing` | `unit.test.ts` | unit | mismo perfil que `renderLegendPages` |
| `coverImagePart rejects an undecodable image or a cover outside it` | `edge.test.ts` | edge | `RenderPageFailedError` |
| `PREVIEW_UPDATED carries the Degraded annotations of that render, with groupId and occurrenceId` | `unit.test.ts` | unit | ADR-062 §1. **El `occurrenceId` viaja en `Annotation.id`**: `Annotation` (`Contracts.md` §5) no tiene un campo con ese nombre y el kernel pone ahí el de la ocurrencia. El nombre del test se conserva tal cual — es el que este spec fijó — pero la aserción es sobre `id`. |
| `a render without degradation emits an empty degraded array` | `unit.test.ts` | unit | ADR-062 §2 — ni ausente por accidente ni poblado |
| **`a cache hit emits the same degraded as the miss that populated it`** | `unit.test.ts` | unit | ADR-062 §4 — **el test del modo de falla**: sin él la marca de la UI se apaga al volver a una página ya vista y reaparece al invalidar, sin causa aparente |
| `a render with kind "original" emits an empty degraded array` | `unit.test.ts` | unit | ADR-062 §3 |
| `coalesces concurrent schedule() calls for the same key into a single runJob dispatch, and every caller resolves with the same result` | `preview-scheduler.test.ts` | unit | ADR-144 §3 — la clase en aislamiento |
| `keeps independent entries for different keys — no coalescing across keys` | `preview-scheduler.test.ts` | unit | ADR-144 §3 |
| `bumps priority to the max across coalesced calls` | `preview-scheduler.test.ts` | unit | ADR-144 §7 |
| `bounds in-flight dispatches to maxConcurrency, queueing the rest until a slot frees` | `preview-scheduler.test.ts` | unit | ADR-144 §4 |
| `discards a result whose generation went stale during dispatch, without settling, and redispatches` | `preview-scheduler.test.ts` | unit | ADR-144 §5/§6 — caso 36 |
| `clearDocument rejects pending/in-flight entries under a documentId prefix with CancelledError and removes them` | `preview-scheduler.test.ts` | unit | ADR-144 §8 — caso 35 |
| `clear() does the same for every document, unconditionally (dispose)` | `preview-scheduler.test.ts` | unit | ADR-144 §8 — caso 35 |
| `wakes a reservation blocked waiting for a free slot when the signal aborts, instead of hanging forever` | `preview-scheduler.test.ts` | unit | ADR-144 §4/§8 — el modo de falla que el ADR exige descartar por test |
| `onSettle can be async and is awaited before resolving the shared promise` | `preview-scheduler.test.ts` | unit | ADR-144 §6 |
| `propagates a runJob rejection (e.g. a checkpoint CancelledError) to the shared promise without special handling` | `preview-scheduler.test.ts` | unit | ADR-037 §4 sigue intacto — el rechazo se propaga sin lógica especial nueva |
| `coalesces N rapid renderPage calls for the same preview key into a single dispatch to the pool, and every caller resolves with the same output` | `unit.test.ts` | unit | ADR-144 §3, coalescencia vía la API pública de `RenderEngine` |
| `bounds concurrent preview dispatches to renderPoolSize under a flood of distinct pages — the case that motivated ADR-144` | `unit.test.ts` | unit | ADR-144 §4, el escenario del Contexto §1 (el seed de 200 páginas) |
| `dispatches with priority 70 via RENDER_REQUESTED (visible) and 20 via a direct call (seed/flush mediado)` | `unit.test.ts` | unit | ADR-144 §7 |
| `mode: "full" bypasses the scheduler entirely — two simultaneous full renders of the same page produce two independent dispatches, not one coalesced` | `unit.test.ts` | unit | ADR-144 §2, Decisión — no regresión del export |
| `a stale generation result is discarded without caching nor emitting PREVIEW_UPDATED; only the redispatch (fresh input) does` | `edge.test.ts` | edge | caso 36 |
| `unloadDocument rejects a pending/in-flight preview scheduler entry with CancelledError and leaves no entry for that document` | `edge.test.ts` | edge | caso 35 |
| `dispose rejects a pending/in-flight preview scheduler entry across all documents, unconditionally` | `edge.test.ts` | edge | caso 35 |
| `mediated preview follows the current scale of its kind` | `unit.test.ts` | unit | caso 38, ADR-189 §2 |
| `current scale is tracked per kind` | `unit.test.ts` | unit | caso 38, ADR-189 §1 |
| `mediated preview never emits an obsolete scale` | `unit.test.ts` | unit | caso 38, ADR-189 §2 |
| `explicit scale bypasses the current scale` | `unit.test.ts` | unit | caso 38, ADR-189 §2 |
| `invalid RENDER_REQUESTED scale leaves the current scale untouched` | `edge.test.ts` | edge | caso 38, ADR-189 §1 |
| `current scale is cleared on unload and reload` | `edge.test.ts` | edge | caso 38, ADR-189 §1 |
| `the export image is the same with and without the visibility test` | `text-visibility.test.ts` | contract | caso 42 (ADR-244 §3): bytes de `encoded` idénticos; pdfjs real |
| `hidden words never pass the visibility test` | `text-visibility.test.ts` | unit | caso 43: una página trampa por forma de esconder; pdfjs real |
| `a hidden word over visible text does not pass, the visible one does` | `text-visibility.test.ts` | unit | caso 44: solape 1-100 %, de costado, apiladas, giradas, sin píxeles propios |
| `a word fused with hidden letters does not pass at all` | `text-visibility.test.ts` | unit | caso 45: principio, medio, final y una sola letra |
| `ocr words pass without a second draw` | `text-visibility.test.ts` | unit | caso 46 |
| `every simulated filter failure returns unavailable without throwing` | `text-visibility.test.ts` | edge | caso 47: las cinco fallas simuladas, `encoded` presente |
| `visibilityWords outside the export render is rejected` | `edge.test.ts` | edge | caso 48 |
| `pdfjs version is the one the visibility checks were proven on` | `text-visibility.test.ts` | contract | caso 49 |
| `a hidden word over the sentinel does not pass` | `text-visibility.test.ts` | edge | §6, comprobación 4: los píxeles del testigo no cuentan para ninguna palabra (revisor del PR 3, 2026-12-16) |
| `higher-priority waiter gets the next free slot` | `preview-scheduler.test.ts` | unit | ADR-144 §7: con N esperas de prioridad 20, una de 70 toma el siguiente cupo; FIFO dentro de la misma prioridad |
| `cancelled waiter leaves the queue without leaking a slot` | `preview-scheduler.test.ts` | unit | ADR-144: cancelar una espera no bloquea a las que siguen ni pierde cupo |
| `visible RENDER_REQUESTED preempts queued mediated previews` | `unit.test.ts` | unit | ADR-144 §7 de punta a punta: el pedido del visor pasa delante de los renders mediados encolados |
| `two callers coalesced on the same key both end up with the final render, not the obsolete one` | `unit.test.ts` | unit | caso 38, ADR-189 §2: cada invocación que sigue la escala vigente revalida después del `await` |
| `full render does not carry raw pixels from the kernel` | `unit.test.ts` | unit | ADR-278 §1 |
| `reprimeWorkers sends every open document only through the given sender` | `unit.test.ts` | unit | ADR-278 §2: con contraseña si la tiene, y sin `broadcast` |

Fixtures: `tests/fixtures/text-10p.pdf`, `scanned-10p.pdf`, una página con rotación.

> **El criterio de aceptación de ADR-058 §2-§4 es visual y ninguna suite automatizada puede juzgarlo.** Los tests de arriba garantizan que nada se derrama, que el fallback dispara donde debe y que las invariantes se cumplen; **no** garantizan que la línea repintada se vea bien. Eso se verifica a mano, en browser real, con cuatro documentos —texto con nombres cortos, escaneado, tablas/justificado, sello— y es **gate del PR de repintado** (ADR-058 §11), mismo criterio que ADR-053 §8, ADR-054 §9 y ADR-056 §9.

---

## 15. Checklist de implementación

- [ ] 1. Crear paquete `packages/anonymization-core/render-engine/`.
- [ ] 2. Definir `types.ts` con `RenderPageInput`, `RenderPageOutput` (`RenderConfig` viene de `@anonly/shared`/Contracts.md §6; ADR-027).
- [ ] 3. Definir `errors.ts` con `RenderPageFailedError`, `RenderTimeoutError`, `RenderFailedError`.
- [ ] 4. Implementar `render.engine.ts` respetando `IEngine` y la firma pública de §6.
- [ ] 5. Implementar `init` (crear `RenderPool` con OffscreenCanvas workers, fallback a main thread si no disponible).
- [ ] 6. Implementar `loadDocument`/`unloadDocument` (`Map<documentId, PDFDocumentProxy>` interno, posesión del buffer, re-carga determinística; ADR-030).
- [ ] 7. Implementar `renderPage` con `AbortSignal`, transferencia de `ImageData` zero-copy, `PREVIEW_UPDATED` por página.
- [ ] 7b. (Hito 9) Implementar `rasterizePage` (sin eventos, sin cache LRU; ADR-034 §1).
- [ ] 7c. (Hito 9) Implementar `RenderPageOutput.encoded` para `mode: "full"` (`convertToBlob` donde vive el canvas; ADR-034 §3) y la codificación real del blob de `PREVIEW_UPDATED` (reemplaza el placeholder de ADR-031 §5).
- [ ] 8. Implementar los 4 modos de reemplazo visual (mask/synthetic/placeholder/redact).
- [ ] 8b. (Hito 10.5, PR 1 — ADR-058 §1) Shrink-to-fit en `paintReplacements`: `measureText` + ajuste del tamaño de fuente con piso de 8px, más `maxWidth` en el `fillText` como red final. **No depende de nada más de ADR-058 y cierra el defecto por sí solo** — va primero por criterio de alivio, como el PR 1 de ADR-056. Caso 25 y su test de propiedad en §14.
- [ ] 8c. (Hito 10.5, PR 5 — ADR-058 §2-§4, §6) `RenderPageInput.lineWords` (§6) y su reenvío al `RenderPagePayload` en `render.engine.ts` — **scope de este PR aunque ningún caller lo pase todavía**: el cableado host-side es el PR 4b y no compila hasta que este campo exista, pero meterlo allá mezclaría dos módulos (R-1). Y encima, el repintado de línea: calibración inversa de la tipografía contra `lineWords`, muestreo de tinta y fondo con `getImageData`, tapado de la entidad al fin de línea y redibujado palabra por palabra con desplazamiento **uniforme**. Las cinco condiciones de activación del caso 26 y el gap de rotación del caso 27. **Gate del PR: la verificación manual en browser real de ADR-058 §11** — el criterio de aceptación es visual y no automatizable. Se juzga sobre el **PDF exportado**, no solo sobre el preview: son dos caminos de render distintos (`mode: "full"` vía `RenderPageProvider` vs `mode: "preview"`), y el `lineWords` del export lo adjunta el Orchestrator en `renderFull` (`Orchestrator.md` v1.7.1, ítem 22b). Si ese cableado falta, el kernel de este motor no ve `lineWords` en el export, cae al shrink-to-fit sin error y el gate pasa mirando solo el preview. Como el 4b va **después** de este PR, el gate se corre al final de la cadena, con el 4b ya puesto: antes de eso no llega ni un `lineWords` y no hay repintado que juzgar en ningún panel.
- [x] 8d. (Hito 10.5, PR 6 — ADR-058 §7) Umbral `DEGRADED_FONT_RATIO` (razón, no píxeles) y emisión de `AnnotationKind.Degraded` por `paintAnnotations`. Caso 28. **Pintado restringido a `mode: "preview"`** (ADR-058, nota 2026-08-09): en `mode: "full"` el veredicto se calcula igual pero nunca se dibuja.
- [x] 8g. (Posterior al Hito 10.10 — **ADR-086**) El veredicto pasa a medir el **ancho**: `anchoDisponible / anchoNatural < DEGRADED_FONT_RATIO`, con el umbral en 0,5. `naturalReferenceSize` separa el tamaño de **referencia** —sin piso ni redondeo, porque nunca se dibuja: se usa solo para medir el veredicto adentro de `fitReplacementFontSized`— del tamaño de **dibujo**, cuyo piso pasa a multiplicarse por la escala de render. Sin esto el aviso era inalcanzable en cuerpo de texto —los dos términos del cociente viejo chocaban contra el mismo piso— y el veredicto dependía del zoom.

  **Tres categorías de tamaño, y confundirlas rompe cosas distintas** (se intentó y se revirtió, ver §14): (1) la **referencia del veredicto**, sin piso; (2) el **tamaño de dibujo**, con piso escalado — y `fitsNaturally`, la condición de activación del repintado de ADR-058 §2, mide contra **éste**, porque si midiera contra la referencia dejaría de implicar "se dibuja sin aplastar"; (3) el `sizePx` de `calibrateLineFont`, que no es ninguna de las dos sino una estimación del tamaño **real de la línea original**, y conserva el piso **sin escalar** (ADR-086 no lo decide; escalarlo apaga el repintado en el export por umbral de error).

  Once tests entre `unit.test.ts` y `kernel.test.ts`, todos falsificados contra la implementación que violarían.
- [x] 8h. (1.1 — **ADR-219 §6**) `renderLegendPage` pasa a `renderLegendPages`: el kernel dibuja una página por job desde `RenderLegendPayload.startRow` con las filas que entran enteras y devuelve `RenderLegendPageResult`; el host repite hasta terminar. El título se repite en cada página. Caso 40 y sus tres filas de §14; los tres tests del caso 29 toman los nombres que ya tienen sus filas de §14.
- [ ] 8e. (Hito 10.5, PR 7 — ADR-059 §5; desde la 1.1 el método es `renderLegendPages`, ítem 8h) `renderLegendPage(rows, pageWidthPt, pageHeightPt, ctx)`: dibujo puro sobre `OffscreenCanvas` en blanco, sin documento, sin eventos, sin cache, sin supersede. `RenderLegendPayload` como quinto caso de la discriminación por forma del entry-point (ADR-043 §4). **La firma recibe `MarkerLegendRow` (strings compuestos) y no debe ganar nunca `EntityType` ni `EntityGroup`** — es lo que mantiene a este motor sin dependencias semánticas del dominio de entidades. Caso 29.
- [x] 8f. (Posterior al Hito 10.5, PR 2 de ADR-062) Cabral de vuelta del veredicto de degradación: `KernelRenderResult` devuelve las `Degraded` que `paintReplacements` ya detecta, `InternalCacheEntry` las guarda, y `emitPreviewUpdated` las emite en `PREVIEW_UPDATED.degraded` **desde la entrada** — así el cache hit emite el mismo veredicto que el miss (ADR-062 §4). Sin umbral nuevo, sin anotación nueva, sin dibujo nuevo: ADR-058 §7 queda intacto. Los cuatro tests de §14. Grep de control: ningún `emitPreviewUpdated` que arme el payload sin `degraded`.
- [ ] 9. Implementar highlight de grupos habilitados y conflicto en `kind = "original"`.
- [ ] 10. Implementar `renderPages` (paralelo, prioridad visible-first).
- [ ] 11. ~~Implementar `requestDeltaRender` (index `pageIndex → groupIds`, lookup, re-render solo afectadas).~~ **Retirado por ADR-044** (junto con `groupOverrides`/`apply*Overrides`/`pageGroupIndex`); el re-render por cambio de grupo lo media el Orchestrator.
- [ ] 12. Implementar LRU cache en host (clave `documentId:pageIndex:kind:mode:scale:hash(replacements ++ annotations)`; ADR-031 §2, extendida con `scale` por ADR-037 §3) con límite adicional por bytes (`PREVIEW_CACHE_MAX_BYTES`).
- [ ] 12b. Implementar guard de `scale` (`MAX_RENDER_SCALE`) y el supersede por página de renders obsoletos al recibir `RENDER_REQUESTED` con escala distinta (ADR-037 §2, §4).
- [ ] 12c. (Fase 11, ADR-056) `handleRenderRequested` construye **un solo** `RenderPageInput` por página, del `kind` del evento, y registra la entrada de supersede **solo para ese kind** (§8, casos 23–24).
- [ ] 13. Implementar `dispose` (libera OffscreenCanvas, workers inactivos y destruye los `PDFDocumentProxy` cargados; ADR-030).
- [ ] 14. Escuchar `RENDER_REQUESTED` del bus (~~`GROUP_REPLACEMENT_CHANGED`, `GROUP_TOGGLED`~~ retirados por ADR-044).
- [ ] 15. Escribir `contract.test.ts` con todos los tests contractuales.
- [ ] 16. Escribir `unit.test.ts` con cobertura ≥ 85%.
- [ ] 17. Escribir `edge.test.ts` con todos los casos límite.
- [ ] 18. Ejecutar `pnpm lint && pnpm typecheck && pnpm test` verde.
- [ ] 19. Verificar `index.ts` exporta solo `RenderEngine`, tipos, errores.
- [ ] 20. Verificar imports sin dependencias prohibidas (`grep -r 'react\|tesseract\|onnx\|transformers\|pdf-lib' src/`).
- [ ] 21. Verificar test de cancelación < 200 ms.
- [ ] 22. (Hito 10, PR13 — ADR-043) Extraer el kernel de rasterización/composición a `worker/` (entry-point §7.4: discriminación por forma de los 4 payloads de `render-page` en el orden de ADR-043 §4) y hacer converger todas las vías de render en `RenderPool.dispatch({ payload, run })` (preview incluido; el Orchestrator deja de envolver `rasterizePage`/`renderPage` en `pool.dispatch`).
- [ ] 23. (Hito 10, PR13 — ADR-043) Modo worker de `loadDocument`/`unloadDocument`: `documents` host con `{ buffer, pageCount }`, broadcast `load-document`/`unload-document` (`WorkerPool.broadcast`), re-priming de workers nuevos/reemplazados.
- [ ] 24. (Hito 10, PR13 — ADR-043) Subpath export `"./worker"` + wiring en la app; E2E: preview real vía workers, `DOCUMENT_CLOSED` libera proxies por worker, crash-replace re-primea.
- [ ] 25. (Hito 10, PR 17.4 — ADR-050) `loadDocument(documentId, buffer, password?)`: tercer parámetro opcional, `LoadDocumentPayload.password`, `getDocument({ data, password })` en el kernel. El password se retiene **solo host-side** (junto a `{ buffer, pageCount }`, para el re-priming de ADR-043 §5) y se borra en `unloadDocument`/`dispose`; el kernel **no** lo guarda. Nunca en logs ni eventos (`08_Security_Model.md` §6, enmendada por ADR-050 §3). Tests del caso 22 en §14. Habilita el PR 17.5 del façade.
- [x] 26. (Hito 10.8, paso 2 — ADR-065 §5) `rasterizePage` gana `region?: BoundingBox` (§6): conversión a píxeles por `scale`, clampeo a los límites de la página, `InvalidInputError` si el área clampeada es cero o negativa. **Sin `region`, resultado idéntico** — el test de no regresión de §14 es lo que garantiza que el flujo OCR de páginas textless no se toca. Cruza al RenderWorker dentro del payload existente, sin `WorkerJobType` nuevo: el campo se declara en `RasterizePagePayload` de `@anonly/shared` (`03_Data_Model.md` §18, `05_Worker_Architecture.md` §7.4), **no** en un tipo local de este motor — mismo criterio que `lineWords` en `RenderPagePayload` (ADR-058 §5), porque el wire shape de `RUN(render-page)` está documentado centralmente y tiene que ser fiel. *(Errata: la primera redacción de este ítem daba por hecho ese campo sin agregarlo a la definición canónica; el PR de `shared` que lo declara es precondición de este.)* Caso 30 de §13 y cuatro filas de §14. Habilita el cableado del Orchestrator.
- [x] 27. (Hito 10.8, paso 3 — ADR-066 §7) `paintReplacements` rota el contexto cuando `bbox.rotation` es `90`/`270` (`translate` al centro, `rotate`, dibujo centrado, `restore`) y el shrink-to-fit de ADR-058 §1 mide contra el lado largo. `180` **no** se rota. Sin `rotation`, pintado bit-idéntico — el test de no regresión de §14 es lo que lo garantiza. La garantía de ADR-058 §1 (nada fuera del rectángulo) se conserva y tiene su propio test. El `BoundingBox.rotation` de `@anonly/shared` es precondición. Caso 31 de §13 y cinco filas nuevas en §14.
- [x] 28. (Hito 10.7, PR 7 — ADR-061 §2 errata) El kernel consume `sharesVerticalBand` de `@anonly/shared` (`Contracts.md` §6) y borra su copia local, la de `worker/kernel.ts` que hoy lleva el comentario "duplicado acá porque el kernel no puede importar `packages/anonymization-core/src`". El criterio promovido es **idéntico** al que esta copia ya usaba, así que es de-dup puro sin cambio de comportamiento y sin tests nuevos: los del caso 26 (condición (a) del repintado) son los que lo prueban. **Diferible**: no bloquea nada del Hito 10.7, y va en su propio PR porque este motor no se toca en el mismo cambio que los otros consumidores (R-1). `overlapsBbox` —el overlap 2D genérico de al lado— **no** se promueve: es otra pregunta (¿se pisan estas dos cajas?), tiene un solo consumidor y confundirla con la banda vertical sería el error que la promoción viene a evitar.
- [x] 30. (ADR-127) El kernel consume `rectsOverlap` de `@anonly/shared` (`Contracts.md` §6) y borra `overlapsBbox`. **Revierte media línea del item 28**, que había decidido no promoverlo por dos razones: *"es otra pregunta"* —cierta, y ADR-127 §3 de la Decisión la sostiene: `rectsOverlap` **no** reemplaza a `sharesVerticalBand`— y *"tiene un solo consumidor"*, que era falsa: `shared` ya tenía la misma AABB escrita en privado (`intersects`, en `words-in-rect.ts`), con la guarda de área cero que esta copia **no** tenía. El único cambio de comportamiento es esa guarda: un bbox de área cero deja de solaparse. No hay ningún caso vivo que lo produzca, así que los tests de los casos 26/28 no se mueven; los que prueban la primitiva viven en `shared`.

- [x] 29. (Hito 10.9, PR 9 — ADR-074 §4-§6) **Expandir** cada `Replacement` con `fragments` en N unidades de pintado **antes** del bucle de `paintReplacements`: una primaria con el `replacementValue` en el fragmento **más ancho** (empate → el primero en orden de lectura) y N-1 de solo tapado, sin `fillText`. El bucle que ya existe no se reescribe: recibe unidades de un rectángulo, que es lo que siempre asumió. En `redact` no hay primaria. Sin `fragments`, **una** unidad y pintado bit-idéntico (§14). El veredicto de degradación del caso 28 y el repintado del caso 26 pasan a operar por unidad, así que `otherReplacements` ve a los fragmentos vecinos como reemplazos independientes. **No** tocar la garantía de ADR-058 §1 ni la rotación del ítem 27. El PR de `shared` que declara el campo (Hito 10.9 PR 4) es precondición. Casos 32-33 de §13 y seis filas nuevas en §14.
- [x] 31. (Hito 11, ADR-144, H-09B de la campaña de hardening) `PreviewRenderScheduler` (`preview-scheduler.ts`, wiring interno, no exportado): coalescencia por clave `documentId|pageIndex|kind|mode|scale|imageFormat` con generación y prioridad `Math.max`, hasta `renderPoolSize` despachos en vuelo, con una **cola de admisión** ordenada por (prioridad desc, llegada) que se despierta en `release()`, sin polling ni timers; un waiter cancelado sale de la cola sin consumir cupo (corregido en la revisión de la ronda A, B-2: el semáforo por polling no respetaba la prioridad), único punto de cachear/emitir (`settleRenderJob`) condicionado a que la generación no haya quedado vieja durante el despacho. `renderPageInternal` se divide en `runRenderKernelJob` (cache check + dispatch, sin cachear/emitir) + `settleRenderJob`; `mode: "full"` los invoca directo, `mode: "preview"` a través del scheduler. `readFreshInputParts` lee `lastAnonymizedInputs`/`lastOriginalInputs` en el momento del despacho (nunca el snapshot que armó la entrada). `clearDocumentState`/`dispose` propagan a `previewScheduler.clearDocument`/`.clear()`. **No** toca el supersede de ADR-037 §4 (`pendingRenders`/`throwIfSuperseded`), la mediación de ADR-044 del lado del Orchestrator, ni `WorkerPool`. Casos 35-36 de §13 y catorce filas nuevas en §14 (`preview-scheduler.test.ts`, la clase en aislamiento; `unit.test.ts`/`edge.test.ts`, el wiring observable vía la API pública de `RenderEngine`).

- [x] 32. (ADR-189) Escala vigente del preview por `(documentId, kind)`: se actualiza con `RENDER_REQUESTED` válido en `mode: "preview"`, la usan las invocaciones directas de preview sin `scale`, un resultado a escala obsoleta se descarta y se redespacha, y se borra con el estado del documento. Tests de §14 (caso 38).

- [x] 33. (1.0.x, Confianza — **ADR-210**) El repintado de línea mueve píxeles: eliminar la calibración de tipografía (candidatos, función, umbral, condición (e)); tamaño de decisión sin redondear; plan con desplazamiento entero; rectángulo de origen que nunca entra en la caja del dato; orden leer, tapar, pegar, dibujar; token con la familia de su modo; mapa de ADR-204 con el mismo desplazamiento. Los siete tests nuevos de la enmienda con sus nombres exactos, y los dos de calibración retirados. Cobertura del módulo ≥ 85 %.

- [x] 34. (1.0.x, Confianza — enmienda de **ADR-210**) Condición (e) del plan de repintado: si la zona tocada (de `bbox.x` al extremo derecho de la última vecina más el desplazamiento, sobre la banda sin redondear) se superpone por `rectsOverlap` con la caja de otro reemplazo de la página, `planLineRepaint` no devuelve plan y se cae al caso 25. Los dos tests de §14 con sus nombres exactos; los vigentes no cambian.

- [x] 35. (1.1 — ADR-232) `pageProxy.cleanup()` en `kernelRasterizePage` después de `renderPageOntoContext`, y en `kernelRenderPage` solo con `mode === "full"`. El preview no cambia. Tests de §14 con los nombres exactos. Caso 41.

- [x] 36. (1.2, frente 6 — **ADR-244 §3**) `visibilityWords` en `RenderPageInput` y en `RenderPagePayload` (`@anonly/shared`, `03_Data_Model.md` §18), y `textVisibility` en `RenderPageOutput` y en el resultado del job. En `kernelRenderPage`: copia del dibujo A antes de tapar, segundo dibujo con la lista filtrada y el testigo, las cuatro comprobaciones, la prueba por palabra con el alto, el área propia y los tramos, y el `cleanup()` de ADR-232 al final. Las constantes `TEXT_VISIBILITY_*` de `Contracts.md` §6 van en `@anonly/shared`. Las páginas trampa de las rondas 1 a 4 del spike (`roadmap/formatos/`) se rearman como fixtures sintéticos, más las cuatro que el spike no midió (ADR-244 §3). Casos 42-49 de §13 y ocho filas de §14.

- [x] 37. (1.2, frente 4 — **ADR-243 §9, punto 4**) `coverImagePart` (su semántica, junto a la de `renderLegendPages`), con `CoverImagePartPayload` en `@anonly/shared` como sexto caso de la discriminación por forma del entry-point (ADR-043 §4). Las filas de §14 de `coverImagePart` y la del sexto caso del entry-point.
- [x] 38. (1.3.2 — **ADR-278**) El kernel no devuelve `imageData` en ningún modo, y `reprimeWorkers` envía solo al worker nuevo.

---

## Enmienda normativa ADR-210 — el repintado mueve píxeles

Reemplaza, en §2, §6, §13 (casos 6 y 26) y §14, todo lo que describe la
calibración de tipografía y el redibujado de las palabras vecinas. Las
condiciones (a) a (d) del caso 26, el muestreo de colores, el límite ante otro
reemplazo del mismo renglón y la exclusión del texto girado no cambian.

**Qué se elimina del kernel.** Los candidatos de tipografía, la función de
calibración, su tipo de muestra, el umbral de error y la condición (e). Ningún
`fillText` dibuja el texto de una palabra vecina.

**Tamaño de decisión.** Para una unidad de pintado, en píxeles y **sin
redondear**:

```
tamañoDeDecisión = max(REPLACEMENT_MIN_FONT_PX × scale,
                       altoDeCaja × REPLACEMENT_FONT_HEIGHT_RATIO)
anchoDelToken    = measureText(replacementValue) con la familia del modo
                   a tamañoDeDecisión
```

Es el tamaño de dibujo de siempre (con el piso escalado de ADR-086 §2(b)),
menos el redondeo a píxeles enteros.

**Activación.** El token «entra» si `anchoDelToken ≤ largoDisponible`. Si
entra, no se repinta y se sigue por el camino de siempre, sin un byte
distinto. Si no entra y el texto no está girado, se evalúa el repintado.

El encogido del caso 25 sigue arrancando del tamaño redondeado. En la franja
de menos de medio píxel de fuente entre los dos tamaños, un token que entraba
al redondeado y no al exacto ahora intenta repintar; el caso inverso cae al
encogido, que no itera. Es la consecuencia buscada de decidir sin redondear.

**Plan.** Con `deltaPx = anchoDelToken − anchoDeCaja` y
`desplazamientoPx = ceil(deltaPx)`:

- Las palabras vecinas y las condiciones (a), (b) y (c) son las de hoy.
- (d) se evalúa con el desplazamiento entero: el extremo derecho de la
  corrida, llevado a píxeles con el mismo `ceil` del rectángulo de origen y
  corrido `desplazamientoPx`, no supera el límite derecho efectivo (el borde
  de la página o el próximo reemplazo). Lo pegado nunca pasa de ese límite,
  ni por una fracción de píxel.
- **(e) La zona tocada no cruza otro reemplazo** (enmienda del 2026-10-07).
  La zona tocada es, en puntos y sin redondear, el rectángulo que va desde
  `bbox.x` del dato hasta `extremo derecho de la última vecina +
  desplazamientoPx / scale`, sobre la banda del renglón (la envolvente
  vertical de la caja del dato y de las vecinas). Si se superpone con la
  caja de **cualquier otro** reemplazo de la página —las mismas unidades de
  pintado que ya se usan para excluir vecinas—, no hay repintado. La
  superposición es la de `rectsOverlap` de `@anonly/shared`: estricta,
  tocarse por el borde no cuenta. Se evalúa después de (d).
- Cualquier condición que falle cae al encogido del caso 25, sin error ni
  warning, como hoy.

**Rectángulo de origen**, en píxeles enteros del canvas:

- izquierda: `ceil(max(x de la primera vecina, borde derecho de la caja del
  dato) × scale)`. **Nunca empieza a la izquierda del borde derecho de la
  caja del dato.** El `max` es defensivo: la condición (a) ya exige que una
  vecina empiece en ese borde o después, así que una palabra de `lineWords`
  cuya caja se superpone con la del dato no es vecina, no se mueve, y lo que
  de ella quede en la zona tapada se borra, igual que antes de ADR-210;
- derecha: `ceil(extremo derecho de la última vecina × scale)`;
- arriba y abajo: la banda del renglón de hoy (la envolvente vertical de la
  caja del dato y de las vecinas), con `floor` arriba y `ceil` abajo;
- recortado a los límites del canvas. Si queda sin área, no hay repintado y
  se cae al caso 25.

**Orden de las operaciones.** Es normativo:

1. muestrear tinta y fondo sobre la caja del dato (ADR-058 §4);
2. leer con `getImageData` el rectángulo de origen;
3. tapar con el fondo muestreado desde `bbox.x` hasta la derecha del
   rectángulo de origen más `desplazamientoPx`, sobre la misma banda entera;
4. pegar con `putImageData` lo leído, corrido `desplazamientoPx` hacia la
   derecha y sin cambio vertical;
5. dibujar el token con la tinta muestreada, en `bbox.x`, alineado a la
   izquierda y centrado en vertical como hoy, con la familia de su modo a
   `tamañoDeDecisión` y `maxWidth = anchoDelToken`.

Los pasos 1 y 2 van antes que el 3. El pegado no usa `drawImage` ni una
posición fraccionaria: los píxeles movidos tienen que ser los leídos.

**Mapa de interacción (ADR-204).** Cuando el repintado tiene éxito, cada
vecina se registra con su caja original trasladada `desplazamientoPx / scale`.
La región del token se registra como hoy, con las métricas del texto
dibujado. Esto sustituye a «`plan.delta / scale`» en la enmienda de ADR-204.

**Lo que no cambia.** `mode: "full"` usa el mismo camino que el preview.
El repintado no emite veredicto `Degraded`. `lineWords` ausente o sin
vecinas útiles nunca es un error. Sin dependencias nuevas.

Nombres de pruebas requeridos en §14, además de los que siguen vigentes:

| Tipo | Nombre | Garantía |
| --- | --- | --- |
| Unit | `line repaint moves the neighbor pixels instead of redrawing text` | Una lectura del rectángulo de origen y un pegado corrido; ningún `fillText` con el texto de una vecina. |
| Unit | `line repaint reads the pixels before erasing and pastes them after` | El orden normativo de los pasos 1 a 5. |
| Edge | `line repaint never reads or moves pixels inside the replaced box` | El origen empieza en el borde derecho de la caja del dato o después, también cuando la caja de la primera vecina se superpone. |
| Unit | `line repaint shifts by a whole number of pixels` | `ceil(deltaPx)`; el pegado y el mapa de interacción usan ese mismo valor. |
| Unit | `line repaint decision does not depend on the render scale` | Con una medición lineal, el mismo renglón da la misma decisión a escala 1, 1,3 y `fullScale`. |
| Unit | `line repaint draws the token with the font of its mode` | Familia de `placeholder`, `mask` y `synthetic`; ningún candidato calibrado. |
| Edge | `line repaint with an empty source rectangle falls back` | Origen sin área tras recortar: encogido, sin error. |
| Edge | `line repaint falls back when its band crosses another replacement` | Condición (e): una vecina más alta que el dato estira la banda hasta la caja de un reemplazo del renglón de abajo, que no comparte banda con el dato. Ningún `getImageData` ni `putImageData`; el dato se encoge. |
| Edge | `line repaint still runs when another replacement only touches the band` | Condición (e): la caja del otro reemplazo empieza exactamente donde termina la banda, o exactamente donde termina la zona tocada a la derecha. Se repinta igual. |

Los tests vigentes del repintado se conservan, adaptados a que las vecinas ya
no se dibujan con `fillText`: `line repaint does not trigger when the token
fits (current path preserved)`, `token that does not fit with lineWords
absent falls back without error`, `shift is uniform: relative distances
between repainted words are preserved`, los cuatro de las condiciones (a) a
(d), `90° rotated text does not activate repaint (no shared vertical band)`,
`line repaint sees sibling fragments as independent replacements`,
`fitsNaturally mide contra el tamaño de dibujo: a fullScale un token que
entra no repinta`, `line repaint still activates at fullScale on a body-text
box` y `preview geometry records shifted neighbors and expanded
replacement`. Los dos de calibración quedan retirados.

Fuera de este motor, en su propio commit (`tests/e2e`): un spec con canvas
real que comprueba, sobre un documento sintético con las fuentes del repo,
que el renglón se repinta, que los píxeles movidos son idénticos a los del
original, y que la decisión es la misma al 100 % y al 130 % de zoom.

## Enmienda normativa ADR-204 — interacción del preview

Esta enmienda amplía §6, §7, §9–§12 y §14. `RenderPageOutput` gana
`readonly interactionGeometry?: PreviewInteractionGeometry`, tipo de
Contracts §5.1. El payload del worker lleva `interactionRevision?: number`
(Data Model §18). Solo el preview anonimizado produce mapa, incluso con
arrays vacíos; original y full lo omiten. El resultado interno del kernel,
su decoder, el cache, la proyección pública y `PREVIEW_UPDATED` conservan el
mismo mapa. No se calcula el mapa a partir del raster ni en el cliente.

`preparePreviewInput(input): boolean` registra síncronamente un input
`kind: "anonymized", mode: "preview"`, sin rasterizar, encolar trabajo,
emitir eventos ni ocupar cache de imágenes. Aplica las mismas precondiciones
de inicialización, documento/página, escala y revisión que `renderPage`;
otro kind/mode lanza `InvalidInputError` sin modificar el estado. Devuelve
`true` si esa página/kind tuvo una solicitud válida de render de preview
desde la última carga, tanto si sigue en vuelo como si terminó. Las llamadas
a este método y los renders full no crean esa marca. Load/unload/dispose
eliminan la marca junto con los inputs retenidos. El input preparado se usa
en el siguiente `RENDER_REQUESTED`, incluso si nunca hubo raster previo.

En el seed, el Orchestrator prepara todas las páginas, pero renderiza solo
las que tienen reemplazos o devuelven `true`. Si había una solicitud previa,
invoca `renderPage` inmediatamente en el mismo turno para actualizar la
generación del scheduler: registrar metadatos sin ese refresco permitiría
que un raster en vuelo de la revisión anterior se emitiera. Las páginas
vacías nunca solicitadas conservan la carga diferida y su revisión vigente,
incluidas las de OCR. El flush de páginas sucias mantiene su comportamiento.

El recolector de geometría sigue las decisiones efectivas de pintado:

- Para fallback/shrink-to-fit, redact y fragmentos de solo tapado, registrar
  la caja original cubierta y su caja pintada por unidad/ocurrencia.
  En el fallback con texto, la coordenada vertical de tinta se calcula desde
  el baseline efectivo menos `actualBoundingBoxAscent`, no centrando la suma
  ascent/descent. Aplicar la transformación efectiva de los cuatro vértices
  si el dibujo rota 90°/270°, con el mismo ángulo de Canvas que usa el
  pintado: 90° usa −π/2 y 270° usa +π/2. No convertir el valor de
  `bbox.rotation` directamente a radianes con signo positivo. 180° conserva
  el dibujo sin rotación de ADR-066.
  La corrección del mapa no cambia el baseline ni el pintado del PDF.
- Cuando `tryRepaintLine` tiene éxito, registrar la extensión del token que
  se acaba de medir y, para cada vecina, su caja original trasladada por
  `plan.delta / scale`. No registrar vecinas que no se repintaron.
- Las cajas se expresan en puntos de página; conservar `rotation` y no
  formar una gran caja cubierta sobre el espacio entre fragmentos.
- La extracción no modifica órdenes de dibujo, métricas, colores ni la
  salida full/export. Las cajas de palabra trasladadas conservan el tamaño
  de `Word.bbox`; son áreas de interacción, no una nueva estimación de tinta.

La clave de cache incluye `interactionRevision` además de sus componentes
existentes; el scheduler lee la revisión junto con el input más reciente.
Un render `full` no reemplaza el input de preview retenido si ya existe uno
para esa página/kind: un snapshot de export no puede pisar su contenido ni
perder su revisión. Si solo hubo invocaciones full y nunca preview, se
conserva el fallback existente para callers directos (revisión 0 por defecto).
El render full usa su propio input para dibujar, sin cambiar esa regla.
Los bytes estimados de entradas incluyen los arrays del mapa. Evicción,
unload/dispose y guardas de supersede/escala eliminan mapa y raster juntos.
Validar el wire result con el mismo rigor que `degraded`, sin `any`.
Si un caller provee `interactionRevision`, validar entero finito no negativo
antes de despachar; inválido lanza `InvalidInputError` en la invocación
directa. El kernel aplica la misma guarda a su payload directo. Ausente es 0.

Nuevos nombres de pruebas requeridos en §14:

| Tipo | Nombre | Garantía |
| --- | --- | --- |
| Unit | `preview geometry records shifted neighbors and expanded replacement` | Mismo delta/extensión que el dibujo; puntos de página. |
| Edge | `preview geometry preserves redact rotated and multiline covered regions` | Una región por fragmento; sin selección del original oculto; fallback horizontal/rotado con ascent/descent asimétricos y mapa coincidente con la transformación efectivamente ejecutada al dibujar. |
| Contract | `preview geometry travels through worker cache and event` | Mapas iguales en miss/hit, decoder y proyección pública. |
| Edge | `preview geometry follows revision scale supersede and eviction` | Sin combinar resultados de revisiones/escalas diferentes. |
| Unit | `interaction geometry does not change full rendering` | Sin alterar pixels/export ni colectar mapa innecesario. |
| Edge | `preview interaction revision rejects invalid input` | NaN, infinito, negativo y fraccionario rechazados; 0/default válidos. |
| Edge | `full rendering cannot overwrite the remembered preview revision or content` | Zoom después de export y snapshot full viejo no envenenan el preview más reciente; si solo hubo full, dos full consecutivos conservan el fallback del último. |
| Contract | `prepared preview input stays lazy and refreshes requested pages` | Sin dispatch/evento al preparar; primer pedido usa la revisión vigente; marca solo por preview, reset y refresco de trabajo en vuelo. |

## Referencias

- `architecture/06_Pipeline.md` §10, §11 (etapas 8 y 10)
- `architecture/05_Worker_Architecture.md` §7.4 (RenderWorker)
- `architecture/07_Performance_Strategy.md` §3 (virtualización), §6 (cache), §10 (compresión)
- `adr/ADR-004-Rendering.md` (reconstrucción)
- `adr/ADR-012-Replacement-Modes.md` (modos visuales)
- `adr/ADR-030-RenderEngine-LoadDocument.md` (carga del PDF fuente)
- `adr/ADR-031-RenderFailed-ErrorCode-Erratas-Render.md` (error code + erratas)
- `adr/ADR-044-Preview-Grupos-Mediacion-Orchestrator.md` (retiro del delta render por eventos; reemplazos mediados por el Orchestrator)
- `adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md` (zoom con re-render real, decisiones de la v1.3.0)
- `adr/ADR-057-Escalera-Abreviaturas-Placeholder-Por-Grupo.md` (quién decide el token que este motor dibuja)
- `adr/ADR-058-Repintado-De-Linea-Por-Calibracion.md` (la cascada de la v1.9.0)
- `adr/ADR-210-El-Repintado-De-Linea-Desplaza-Los-Pixeles-Del-Renglon.md` (v1.18.0: el repintado mueve píxeles; reemplaza la calibración)
- `adr/ADR-041-FuseOcrPage-Funcion-Pura-Sin-Estado-Retenido.md` (precedente del reparto host-side de `lineWords`)
- `ui/Components.md` §5.2 (`ZoomControls`, CSS inmediato + debounce)
