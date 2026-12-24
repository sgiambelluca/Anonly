<!-- CONTEXT: scope=ocr-engine | dependencias=adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md,adr/ADR-145-El-Deposito-No-Expulsa-Lo-Que-Acaba-De-Guardar.md,core/Contracts.md,roadmap/ocr/Recuperacion_RC_Validacion_2026-10-10.md,architecture/05_Worker_Architecture.md,architecture/06_Pipeline.md,adr/ADR-014-OCR-PDF-Fusion-Orchestrator.md,adr/ADR-018-First-Party-Assets.md,adr/ADR-021-Engines-Inline-Hasta-Hito9.md,adr/ADR-041-FuseOcrPage-Funcion-Pura-Sin-Estado-Retenido.md,adr/ADR-045-OcrEngine-Pool-Propia-Kernel-Puro.md,adr/ADR-064-Palabras-De-OCR-En-Puntos.md,adr/ADR-090-La-Orientacion-De-Un-Escaneo-Se-Detecta.md,adr/ADR-119-La-Orientacion-Se-Detecta-Con-El-Motor-Que-La-Sabe-Leer.md,adr/ADR-112-El-Sello-No-Es-Un-Parrafo.md,adr/ADR-121-El-Sello-Rotado-Vive-En-El-Margen.md,adr/ADR-101-El-Despacho-Paralelo-De-OCR-Que-Nunca-Aterrizo.md,adr/ADR-143-Las-Imagenes-De-OCR-Se-Producen-Cuando-Hay-Lugar.md,adr/ADR-158-El-Raster-De-OCR-Viaja-Codificado.md,adr/ADR-160-El-Worker-De-OCR-No-Decodifica-La-Pagina.md,adr/ADR-161-Una-Franja-Sin-Tinta-No-Se-Reconoce.md,adr/ADR-162-Solo-Una-Franja-Visualmente-Blanca-Se-Saltea.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md | audiencia=IA-implementador | fase=12 (RC de ADR-190 en §13/§14/§15, casos 49–51 e item 39; §12/§13/§14/§15 en fase 11 por ADR-162: cada franja visualmente blanca evita sus dos pasadas, con una compuerta exacta y fail-open; §12/§13/§15 en fase 11 por ADR-160: el kernel no materializa la pagina completa en el camino comun — los bytes codificados van directo a tesseract.js, el OSD decodifica reducido y las franjas de ADR-121 decodifican solo su franja; §6/§9/§11/§13/§14/§15 en fase 11 por ADR-143: processSession pide cada imagen bajo demanda, con presupuesto de bytes en vivo, en vez de que el caller materialice todo el documento antes de empezar; §10/§13/§14/§15 en fase 11 por ADR-121: las pasadas rotadas sobre las franjas de margen; §13/§14/§15 en fase 11 por ADR-112: el modo de segmentación de página es SPARSE_TEXT; §2/§6/§12/§15 actualizados en fase 10: clase host-side dueña de su pool + kernel de reconocimiento en el worker, ADR-045; §9/§10/§11/§13/§14 en fase 10.8: las palabras salen en puntos de página, no en píxeles del raster, ADR-064) -->

# OCR Engine — Spec de Motor

> Ejecuta OCR sobre las páginas sin texto del PDF. Solo corre si `PdfEngineOutput.textlessPages.length > 0`. Devuelve `Word[]` con `BoundingBox` y `confidence` que el PDF Engine fusiona.

**EngineId**: `ocr`
**Versión del spec**: 1.27.1
**Última actualización**: 2026-12-24

> **Nota (v1.27.1, enmienda de ADR-264 y ADR-255, 2026-12-24):** un párrafo claro
> también se lee (caso 53), ninguna hoja espera sin plazo a una lectura vieja (caso
> 65) y la pausa se mira justo antes de pedir cada imagen (caso 66).

> **Nota (v1.27.0, ADR-265 §6, 2026-12-24):** una hoja cargada que se lee mal en el
> ángulo del OSD tantea los que faltan (caso 64).

> **Nota (v1.26.0, enmiendas de ADR-190 y ADR-265, 2026-12-24):** para que una
> lectura sea segura hacen falta palabras con letras. Los números no cuentan: una
> tabla patas para arriba también se lee como números (caso 52).

> **Nota (v1.25.0, ADR-269, 2026-12-24):** si el OSD
> da 180° con poca seguridad, la hoja se lee primero a 0° (caso 63). Item 46 de
> §15.

> **Nota (v1.24.0, ADR-268, 2026-12-24):** con
> `OcrPageRequest.skipPhotoTurns`, una foto no se prueba en los otros ángulos
> (caso 62). Lo pide «Convertir archivos»; la anonimización no. Item 45 de §15.

> **Nota (v1.23.0, ADR-266, 2026-12-23):** la hoja de
> adelanto de ADR-164 vale con cualquier cantidad de lectores, no solo con dos
> (caso 36). Una prueba de §14 e item 44 de §15.

> **Nota (v1.22.0, ADR-265, 2026-12-23):** una lectura
> con texto de verdad también es segura (caso 52), y una hoja muy cargada tantea
> los otros ángulos con un recorte (casos 59 a 61). Item 43 de §15.

> **Nota (v1.21.0, ADR-264, 2026-12-23):** después de
> elegir el ángulo hay una segunda lectura, solo de la tinta que faltó: los
> renglones muy claros y lo que va de costado en los márgenes. Reemplaza las
> franjas de ADR-121 y las compuertas de ADR-162 y ADR-165 (las notas v1.8.0,
> v1.13.0 y v1.17.0 quedan como historia). Casos 16 y 53 a 58, sus pruebas de
> §14 e item 42 de §15.

> **Nota (v1.20.0, ADR-262, 2026-12-23):** `tesseract.js` y su core pasan a 7.0.0, que suma
> la compilación «relaxed SIMD»: un 30 % menos por hoja, con el mismo texto. El motor no
> cambia; `assets.lock.json` fija seis cores en lugar de cuatro. Item 41 de §15.

> **Nota (v1.19.0, enmienda de ADR-190 del 2026-12-23):** una primera lectura
> segura no prueba otros ángulos (caso 52). Dos pruebas de §14 e item 40 de §15.
> La v1.19.1 suma que un ángulo seguro corta los intentos que faltan, con una prueba más.

> **Nota (v1.18.0, enmienda RC de ADR-190, aceptada el 2026-10-10;
> código y pruebas focalizadas implementados; validación integral pendiente):** una página entera sin veredicto OSD, cuya
> primera lectura trae cero palabras y tiene `inkRatio > 0`, prueba también
> 90/180/270 sobre el mismo ráster/DPI. Amplía el caso 48 debajo de 0,002;
> conserva el comparador de esa rama, errores, cancelación y el criterio de
> `unreadableInk`. Sin upscale, regiones ni cambios en las páginas con
> veredicto. SV y CP en la cadena general quedan pendientes de otra decisión
> humana. Casos 49–51, siete pruebas de §14 e item 39 de §15; costo y calidad
> se confirman con la implementación real antes de cerrar.

> **Nota (v1.17.0, ADR-165, 2026-09-16 — una franja ya explicada no se
> reconoce)**: las cuatro pasadas de margen de ADR-121 cuestan **~301 ms por
> página escaneada, 74,4 % en `recognizeCall`**, y como cada franja es un quinto
> de la página son **el 80 % de una página adicional leída por cada página**
> (medido, `roadmap/mediciones/ocr/ImageData_Perfilado_Resultados.md` §11). Sobre P2 son 200
> pasadas que devuelven **cero palabras**. La compuerta de ADR-162 no las evita
> porque es exacta y angosta: basta con que el cuerpo horizontal invada el 20 %
> lateral —el caso normal— para que la franja quede activa. Medido: saltearía
> **0 de 100** en P2.
>
> Ahora, antes de las dos pasadas rotadas de una franja, se proyectan sobre ella
> las cajas de las palabras que **la pasada derecha ya reconoció**, dilatadas
> **1 píxel**. Si no queda ningún píxel presente fuera de esas cajas, **las dos
> pasadas de esa franja no se ejecutan**. No es una estimación: una franja cuya
> tinta está enteramente explicada no puede aportar una palabra nueva — sus
> candidatas las descartaría `intersectionRatio` igual, después de haber pagado
> el reconocimiento.
>
> **El predicado de píxel es el de `isVisuallyWhiteStrip`, reutilizado literal**
> (`alpha !== 0 && !(r === 255 && g === 255 && b === 255)`): exacto, sin umbral
> de brillo. Una copia divergente mide otra cosa y no avisa. **La dilatación de
> 1 px** absorbe el borde suavizado del glifo —que cae fuera de la caja ajustada
> que reporta Tesseract— y el redondeo de puntos→píxeles; mismo motivo y mismo
> valor que el radio Chebyshev 1 de ADR-164 §5.1. Medido sobre 112 franjas:
> **cualquier `d` entre 1 y 8 toma las mismas 112 decisiones** (0 px de residuo
> en las 108 sin contenido propio, ~4.900 y ~13.200 en las 2 del sello), así que
> no es un número calibrado: hay una sola transición, de 0 a 1.
>
> La compuerta de ADR-162 **se conserva antes** de esta regla, como atajo barato
> que corta al primer píxel no blanco; queda lógicamente subsumida pero no se
> modifica. Ante cualquier fallo —proyección, lectura de píxeles, dimensiones
> incoherentes— **se ejecutan las pasadas**, nunca al revés (fail-open de
> ADR-162). **La franja que sí se reconoce recibe sus píxeles originales**: el
> enmascarado es solo para decidir, así que sobre lo que se lee el riesgo de
> calidad es cero. Sin campo de `OcrConfig` y sin interruptor, como ADR-121.
>
> **Regla que evita el próximo error de espacios** (la errata v1.16.1 fue
> exactamente esto): `unrotateBbox` siempre recibe **las dimensiones del espacio
> al que la caja va**, no del que viene. Enderezado → original usa las del
> original; original → enderezado usa el ángulo complementario y las del
> enderezado. Verificado numéricamente en las cuatro orientaciones.
>
> Se implementa **para medir**: se conserva solo si la medición A/B muestra el
> ahorro neteado del costo propio de la regla, con huella de calidad de P2
> idéntica y las 15 palabras de `qa-stamp` intactas (ADR-165 §7). Ver §13 casos
> 39-42, §14 y §15 item 36.

> **Nota (v1.16.1, 2026-09-16 — errata: la caja de una franja se desenrolla con
> las dimensiones equivocadas)**: en `recognizeRotatedMargins`, el último paso del
> mapeo —del raster **enderezado** de vuelta al **original**— llama a
> `unrotateBbox(inUpright, orientation, uprightWidth, uprightHeight)`. Esa función
> pide las dimensiones del raster **original**, como dice su propia firma; ahí
> recibe las del enderezado, que en 90/270 están **intercambiadas**. `toWords`,
> veinte líneas más abajo, llama a la misma función con `image.widthPx`/
> `image.heightPx` —las correctas—: los dos llamadores no coinciden y uno está mal.
>
> Verificado numéricamente sobre un raster 4×6 y un píxel conocido: con las
> dimensiones originales el punto vuelve a su lugar en 90/180/270; con las del
> enderezado vuelve mal en **90 y 270**, y bien en 180 (donde no hay intercambio)
> y en 0 (donde la función es la identidad). **El camino común no está afectado**:
> con orientación 0 `unrotateBbox` devuelve la caja tal cual.
>
> **Consecuencia**: una palabra recuperada de una franja de margen en una página
> que venía girada 90 o 270 sale con su caja en una posición equivocada de la
> página. Se detecta el dato sensible y se lo censura en otro lado. **Ningún test
> lo detectó** porque en el fixture de páginas giradas las pasadas de margen
> aportan **cero palabras** —las 108 candidatas caen por confianza, confirmado en
> la campaña de márgenes del 2026-09-16, `wordsAddedByThisStrip = 0` en sus ocho
> franjas— y el único fixture con sello, `qa-stamp`, es una página derecha. La
> línea nunca ejecutó con una candidata real.
>
> **Arreglo**: pasar a ese `unrotateBbox` las dimensiones del raster original.
> `MARGIN_STRIP_RATIO` y la geometría de la franja siguen calculándose sobre el
> enderezado, que es de donde se recorta: son dos espacios distintos y el arreglo
> no los unifica. No cambia contratos, ni el umbral de solape, ni
> `ROTATED_MIN_CONFIDENCE`, ni el orden de lectura, ni otro motor. Requiere un
> test que **falle antes** del arreglo (ADR-149 §2). Ver §14 y §15 item 31.

> **Nota (v1.16.0, ADR-164 §2.3)**: especificación cerrada para implementar
> una página de adelanto. Con pool LSTM inyectado y `ocrPoolSize: 2`, la ventana
> de `processSession` pasa de dos a tres consumidores; el pool físico sigue en
> dos y OSD en uno. Los 128 MiB siguen incluyendo cada imagen hasta finalizar
> reconocimiento/retry. El límite de consumidores de las notas históricas
> ADR-101/143 queda sustituido por §6. LowResource y fallback conservan sus
> límites previos. Casos 34–38 y pruebas nuevas fijan adelanto, presupuesto y
> limpieza; el caso 28 precisa la recuperación tras inicialización bloqueada.
> Implementación y aceptación final pendientes, sin ahorro RSS declarado.

> **Nota (v1.15.0, ADR-164, T-5 — especificación cerrada; implementación pendiente)**:
> un único worker OSD por Core atiende todas las imágenes con una cola serial;
> cada OcrWorker conserva solo LSTM. `OcrEngine.processPage` orienta y luego
> reconoce dentro del mismo retry y reserva de imagen. El payload LSTM recibe
> el ángulo requerido; no detecta por su cuenta. Dos reconocedores pasan de
> cuatro a tres instancias Tesseract. Se conservan detección por imagen,
> geometría, píxeles, franjas y configuración. ADR-164 fija la nueva propiedad
> del recurso y su cancelación/limpieza, supersediendo las referencias a OSD
> por OcrWorker de las notas históricas. No hay mejora de MB/tiempo declarada.

> **Nota (v1.14.0, ADR-163, T-6a — `dpi` puede variar por página)**: el campo
> `dpi` de cada `OcrPageRequest` sigue siendo exactamente el DPI usado para
> rasterizar su `image`; ya no tiene por qué coincidir con el default global.
> El Orchestrator puede limitar una página de ráster único mediante
> `Page.ocrDpiCap`, pero siempre mueve juntos `dpi`, `estimatedBytes` y
> `scale = dpi/72`. Este motor no calcula ni interpreta el cap y no cambia una
> línea: la precondición de ADR-064 sigue siendo la misma.

> **Nota (v1.13.0, ADR-162, 2026-09-13 — solo una franja visualmente blanca
> se saltea)**: ADR-161 proponía una métrica de tinta calibrada, pero dejaba sin
> fijar el umbral de luminancia, el mínimo de densidad y el margen bajo el piso;
> además, la baseline de ADR-147 no está promovida y el corpus no contiene un
> escaneo real con sello rotado. T-4 adopta la única compuerta que no necesita
> esos números: una franja evita sus dos pasadas solo cuando **cada** píxel es
> totalmente transparente o RGB blanco puro. Cualquier píxel visible no blanco
> —incluidos `(254,255,255)` opaco y negro con `alpha = 1`— conserva ambas
> pasadas. Se evalúa por franja, una vez antes de 90°/270°; una incertidumbre o
> fallo del predicado abre la compuerta. Sin campo de `OcrConfig`, sin umbral y
> sin cambio de fusión. La variante calibrada para fondos grises/ruidosos queda
> como T-4b bloqueada por corpus. Ver §12, §13 casos 23-25, §14 y §15 item 31.

> **Nota (v1.12.0, ADR-160, 2026-09-11 — el worker no decodifica la página)**: la salvedad de v1.11.0 ("el motor decodifica una sola vez", "el worker sigue materializando una página de píxeles") **queda retirada para el camino común**. Verificado en la fuente de `tesseract.js@6.0.1`: su `loadImage` acepta un `Blob` y entrega los bytes tal cual al core, que decodifica adentro del WASM — el `ImageData` de página y los **tres** `OffscreenCanvas` de página completa que el kernel construye por página son costo íntegramente nuestro. Con orientación 0: el reconocimiento principal recibe un `Blob` sobre `image.bytes`, el OSD recibe un bitmap producido ya reducido con `createImageBitmap(blob, { resizeWidth, resizeHeight })`, y cada franja de ADR-121 se obtiene con recorte en la propia decodificación. **Cero superficies de página completa.** Los píxeles que llegan al core son bit a bit los mismos (PNG es sin pérdida) y se ahorra un round-trip decode/encode: **este cambio no tiene dimensión de calidad**. El camino de ADR-120 con orientación ≠ 0 decodifica completo como hasta ahora, y es el camino lento declarado. El `angle` de `SetImageFile` **no sirve** para reemplazar la rotación de ADR-120/121 — va a `pixRotate` con `L_ROTATE_AREA_MAP` y salida clavada al tamaño de entrada; no reintentar por esa vía (ADR-160 §4 del Contexto). No toca contratos ni otro motor. Ver §12, §13 (casos 20-22), §15 (item 30).
>
> **Nota (v1.17.0, ADR-190, 2026-09-27 — una página con tinta no sale vacía en silencio)**: el OSD recibía la imagen reducida a la mitad (`OSD_SCALE = 0.5`) y aceptaba cualquier ángulo con confianza ≥ 1. Con poco texto, o con un escaneo de baja resolución que ADR-163 deja chico, elegía mal el ángulo, la lectura salía vacía o con basura, y la página se exportaba sin anonimizar y sin aviso. Desde ADR-190: (1) el OSD mide sobre un **tamaño fijo** de lado largo (caso 43), independiente del DPI del OCR; (2) una lectura no fiable se verifica contra 0°, contra los demás ángulos y, por debajo de 300 dpi, agrandando la imagen (casos 44–45, 47); (3) el kernel del OSD mide la tinta (`inkRatio`), y una página entera con tinta que termina sin lectura fiable emite `OCR_PAGE_FINISHED` con `unreadableInk: true` (caso 46), que la UI avisa y confirma antes de exportar. El caso 13 queda corregido.

> **Nota (v1.10.0, ADR-157 §1bis, 2026-09-11 — el motor expone la baja de su propio pool)**: `runOcrStage` necesita dar de baja el `OcrPool` al terminar la etapa (ADR-157 §1) para no dejar Tesseract (~300 MB) residente durante toda la detección, pero desde ADR-045 el Orchestrator **no tiene ninguna referencia** a ese pool — lo construye `create-core.ts` y se inyecta directo en el constructor del motor. `OcrEngine` gana `releaseIdleWorkers(): void` (§6), que delega en su pool privado — mismo nombre que `WorkerPool.releaseIdleWorkers()` (ADR-080) a propósito: la semántica es idéntica, incluida su guarda (`§1ter` del ADR: no hace nada si el pool no está ocioso — un worker con un job en vuelo no se termina nunca, porque `terminate()` no dispara `error` y la promesa de ese job quedaría colgada para siempre). **No se agrega a `IEngine`**: es superficie de la interfaz pública de cada motor que lo necesite, no del contrato común. ADR-157 §4 lo dejaba «sin equivalente en NER»; ADR-166 le dio a `NerEngine` el suyo y **ADR-167 lo retiró**: medido, soltar el modelo de NER al terminar la detección le trasladaba ~1,2 s y ~500-600 MB de pico al documento siguiente, así que NER se libera ahora por su propio temporizador de 15 s (`NER_Engine.md` §6). La asimetría es deliberada: el minuto de OCR transcurría durante la detección, donde está el pico; el de NER, después de `PIPELINE_READY`. Los demás motores siguen sin equivalente. No hay tipo, evento ni error code nuevo — es superficie de la interfaz pública de este motor, y por eso va acá y no en `Contracts.md`. Ver §6.
>
> **Nota (v1.11.0, ADR-158, 2026-09-12 — el ráster llega codificado)**: la imagen de cada página llegaba como `ImageData` crudo —~35 MB por página A4 a 300 dpi— y este motor construía **otro** `OffscreenCanvas` con `putImageData` para dárselo a tesseract.js… que lo **encodeaba a PNG igual**, porque su `loadImage` convierte cualquier entrada a bytes de imagen codificada y su core no acepta píxeles crudos. Cuatro materializaciones por página en vuelo, y el consumidor final comprimía de todas formas. `OcrPageInput.imageData: ImageData` pasa a `image: EncodedPageImage` (PNG, **sin pérdida** — jpeg queda descartado por no tocar la calidad de entrada del reconocimiento), y `OcrImageProducer` devuelve lo mismo. **El motor decodifica una sola vez**, con `createImageBitmap` sobre un canvas: desde ahí salen el reconocimiento principal, el enderezado de ADR-120 —solo si la orientación no es 0— y las franjas de margen de ADR-121, que corren **siempre** y ahora se recortan con `getImageData` sobre la franja (20 % del ancho) en vez de sobre la página entera. **La salvedad, declarada**: el worker sigue materializando una página de píxeles; lo que desaparece es el clon que cruzaba el `postMessage`, el que el host retenía y el segundo canvas — el ahorro es del host y de la frontera, no de este motor. `estimatedBytes` y `maxLiveImageBytes` siguen midiendo el tamaño **decodificado** (§6), que es lo que este motor materializa. El corpus de detección de ADR-147 tiene que dar **idéntico**: PNG es sin pérdida, así que cualquier diferencia es un defecto de la conversión, no una degradación aceptable. Ver §6, §9, §10, §13, §14, §15.

> **Nota (v1.9.0, ADR-143, 2026-09-09 — las imágenes de OCR se producen cuando hay lugar)**: `Orchestrator.runOcrStage` rasterizaba **todo** el documento antes de llamar a `processPages` — 50 páginas A4 a 300 dpi son 1,74 GB de `ImageData` vivos antes de que Tesseract lea la primera. `processSession` (§6) es la entrada nueva: recibe descriptores livianos (`OcrPageRequest`, sin imagen) y un productor (`OcrImageProducer`) que el façade implementa llamando a `RenderEngine.rasterizePage` host-side — la función nunca cruza un `postMessage` y no entra en `EngineConfig`. Cada uno de los `C = min(ocrPoolSize, requests.length)` consumidores reserva presupuesto (`ocr.maxLiveImageBytes`, campo nuevo de `OcrConfig`, default 128 MiB) **antes** de pedir su imagen, la procesa y suelta la reserva recién cuando la página se asienta — el pico de imágenes vivas pasa a depender de `C`, no del largo del documento. Un descriptor cuyo `estimatedBytes` solo supera el presupuesto falla con `OCR_PAGE_FAILED` (§11, §13 caso 17): no se baja el DPI ni se recorta en silencio. Un fallo del productor (Render) recibe el mismo tratamiento, con el `code` del error original en `details` (§13 caso 18). `processPages` se **conserva** con su firma y semántica actuales — pasa a ser el caso particular cuyo productor devuelve la imagen que el caller ya tenía en memoria, con `estimatedBytes: 0` porque no hay nada que reservar; ningún consumidor existente cambia (los 108 tests previos de este paquete pasan sin tocar). `OCR_STARTED`/`OCR_FINISHED` siguen siendo una sesión, no un evento por minilote — eso no cambia, solo de dónde sale la imagen de cada página. Ver §6, §9, §11, §13 casos 17-18, §14 y §15 item 29.

> **Nota (v1.8.1, 2026-09-03 — errata de mirror: ADR-119 dejó al reconocimiento sin su core; sin ADR propio, es un pin que faltó)**: ADR-119 §1 le sacó `legacyCore` al worker principal —correcto, ese worker ya no detecta—, pero nadie tocó `assets.lock.json`, que desde ADR-090 §1 mirrorea **solo** los cores completos. tesseract.js elige el archivo dentro de `corePath` por `lstmOnly`, que sale de `[OEM.DEFAULT, OEM.LSTM_ONLY].includes(oem) && !options.legacyCore` (`createWorker.js:36`) y en el worker principal vale `true`: pide `tesseract-core-simd-lstm.wasm.js`, que **ya no está mirroreado**. `importScripts` da 404, `createWorker` rechaza y **toda página escaneada** muere con `OcrModelMissingError` — mismo modo de falla que la errata v1.2.1, y otra vez con el pipeline llegando al final (ahora con el aviso de análisis incompleto, no en silencio). La regla queda: **los dos workers eligen distinto, así que el mirror lleva los cuatro cores** — `tesseract-core[-simd]-lstm` para reconocer, `tesseract-core[-simd]` para OSD. Es exactamente la alternativa que ADR-090 descartó por *"duplica lo mirroreado sin ningún caso que lo pida"*: ADR-119 creó el caso. Cuesta +7,9 MB **en el mirror**; el usuario sigue bajando **dos** cores, uno por worker. El único gate que lo ve es el Escenario 2 E2E, que es el único que corre Tesseract de verdad: los `vi.mock("tesseract.js", …)` no bajan archivos. Fix: `assets.lock.json`, item §15.27.

> **Nota (v1.8.0, ADR-121, 2026-09-02 — el sello rotado vive en el margen)**: el hueco que §13 caso 15 dejó anotado se cierra. El buscador de líneas de Tesseract busca líneas de base **horizontales**, así que una corrida vertical dentro de una página derecha no es una línea y no la encuentra: medido sobre `qa-stamp.pdf`, de sus **15 palabras rotadas la pasada derecha recupera 2**, con `AUTO` y con `SPARSE_TEXT` por igual. Y OSD no ayuda, aunque suene a que debería — contesta **bien**, porque la orientación dominante de esa página *es* 0°; enderezarla para leer el sello pondría el cuerpo de costado. Es un problema distinto del de ADR-119. Ahora, después de la pasada derecha, el kernel recorta una **franja de margen de cada lado** (`MARGIN_STRIP_RATIO = 0,2` del ancho) y reconoce cada una a **90° y 270°** con la maquinaria de ADR-090 §3 (`rotateImageData`/`unrotateBbox`). De la unión se descarta lo que **solapa** una palabra ya leída derecha —el umbral no hay que elegirlo: 0,01, 0,3 y 0,5 dan los mismos 18 sobrantes— y lo que cae por debajo de `ROTATED_MIN_CONFIDENCE = 60`. Resultado: **15/15 palabras rotadas y 70/73 del total**, contra 55/73 antes, con 6-7 sobrantes; y sobre `text-10p.pdf`, **que no tiene texto rotado, las cuatro pasadas aportan 0 palabras**. Ese último número es el que permite dejarlo **siempre encendido**, sin campo de `OcrConfig` y sin preferencia de usuario. Costo: **+70 % de tiempo de OCR** por página escaneada (2716 ms contra 1600 ms); las tres pasadas de página completa recuperaban lo mismo por +133 %, y traían 33 palabras inventadas del cuerpo leído de costado que el recorte directamente no deja entrar. Un fallo de una franja **no voltea la página**; una cancelación sí se propaga. **Lo que no cubre**: un sello rotado en el **medio** de la página — es una apuesta sobre dónde vive el dato, no una garantía. Ver §10, §13 caso 16, §14 y §15 item 26.

> **Nota (v1.7.0, ADR-119, 2026-09-02 — la orientación se detecta con el motor que la sabe leer)**: la detección de orientación de ADR-090 **nunca funcionó**. `worker.detect()` necesita, además del core legacy que ADR-090 §1 dedujo, que el **OEM** sea legacy; con el default —LSTM— no tira pero devuelve `orientation_degrees: 0, orientation_confidence: 0` **siempre**, y el piso de confianza lo descarta. Medido sobre dos documentos y cuatro orientaciones cada uno. La consecuencia es total: una hoja escaneada girada 90° se lee **1 de 268 palabras**; enderezada, 266. Y el OEM legacy no puede convivir con el reconocimiento, porque el `traineddata` pineado es `tessdata_best`, sin componentes legacy para `spa`/`eng`. Ahora hay un **worker dedicado a OSD** (`["osd"]`, `OEM.TESSERACT_ONLY`, `legacyCore: true`) y el principal deja de cargar `osd` y de pedir `legacyCore`. La detección corre sobre el raster a **media escala**: acierta las cuatro orientaciones con confianza 12-16 y cuesta 290 ms por página, contra los **506 ms que hoy se pagan por una detección que no funciona** — el arreglo sale más barato que el estado actual. Por debajo de 0,35 el modo de falla es peligroso: a 0,25 acierta cero veces y sigue devolviendo confianza por encima del piso. La geometría de ADR-090 queda **verificada**: OSD devuelve el ángulo de corrección, que es la convención de `rotateImageData`, y `unrotateBbox` devuelve el 100 % de las cajas sobre tinta en las tres rotaciones. **Lo que este ADR no cierra**: con la orientación arreglada el texto se reconoce pero llega desordenado (132-152 de 267 pares consecutivos), porque `bbox.rotation` lo manda por la rama de runs rotados de ADR-067; el arreglo es de `pdf-engine` y va aparte. Ver §13 y §14.

> **Nota (v1.6.0, ADR-112, 2026-09-02 — el sello no es un párrafo)**: con `tessedit_pageseg_mode` en su default (`AUTO`), el análisis de layout de Tesseract **fusiona en una sola caja de línea** dos renglones impresos muy juntos y devuelve basura para la mitad izquierda de la fusión. Sobre el sello del encabezado de un fallo escaneado —`IPP …` justo encima de `APELLIDO, NOMBRE S/ RECURSO DE`— el apellido del imputado se lee `casera,`, `suarna,` o `sez,` según la página, y un valor mal leído no lo detecta nadie: el dato queda a la vista **sin dejar rastro en el PDF exportado**. Es también la explicación de las cajas con 60 % de diferencia de alto que ADR-110 §5 reportó sin explicar — son cajas de dos renglones. El kernel pasa a fijar `PSM.SPARSE_TEXT` (11), una vez por instancia, junto al `user_defined_dpi` de ADR-090 §2 y con el mismo criterio best-effort. Medido sobre 19 páginas contra la transcripción a mano del sello: **57/114 ítems → 109/114**, y el apellido pasa de detectarse en 9 de 19 páginas a 19 de 19. Sobre 7 documentos nativos rasterizados (35 páginas, 11.403 palabras) el recall queda igual (96,29 % → 96,26 %) y la **precisión sube** (96,02 % → 96,50 %): el modo disperso inventa menos, no más. Costo: +8 % de tiempo de OCR por página. No es un campo de `OcrConfig` y no toca ningún contrato. Ver §13 caso 15 y §14.

> **Nota (v1.3.1, ADR-065 §3, 2026-08-09 — `imageData` puede ser un recorte)**: el OCR por región manda a este motor el raster de **una parte** de la página. La interfaz **no cambia** (§6 intacto) y el motor sigue sin saber qué es una región: recibe una imagen y la reconoce. Lo único que se documenta es qué significan sus coordenadas de salida — puntos **relativos a la imagen recibida** (§9, §10) —, porque la traslación a coordenadas de página la hace `fuseOcrRegion` en `pdf-engine`, que es quien sabe de qué recorte vino.

> **Nota (v1.3.0, ADR-064, 2026-08-09 — las palabras salían en píxeles del raster, no en puntos de página)**: `toWords` armaba el `bbox` con los `x0/y0/x1/y1` crudos de Tesseract, que son **píxeles de la imagen recibida**, mientras `03_Data_Model.md` §137 exige puntos PDF. Como el Orchestrator rasteriza con `scale = ocr.dpi / 72` (**4,1667** con el default de 300 DPI) y no existía ninguna conversión inversa en todo el Core, las palabras entraban a `Page.words` ~4,17× de tamaño y desplazadas — y `render-engine` las **volvía a escalar** al pintar, asumiéndolas puntos. Resultado: en toda página escaneada el rectángulo de censura caía fuera de lugar, dejando el dato sensible a la vista. El kernel pasa a convertir con `pt = px · 72 / dpi` (§10), **después** de ordenar, para que la tolerancia de misma-línea siga siendo de 1px y el orden quede bit-idéntico (ADR-064 §2). `dpi` deja de ser informativo y pasa a ser precondición: debe ser el DPI con el que se rasterizó `imageData` (§9). Sin cambios de firma pública ni de `Contracts.md`.

> **Nota (v1.2.2, 2026-07-30 — las rutas de tesseract se absolutizan contra `self.location.origin`; sin ADR)**: la errata de v1.2.1 (abajo) es correcta pero **solo arregla el fallback in-process**, no el camino real de producción (OcrWorker, wireado incondicionalmente desde PR14/ADR-045). Dentro de un Worker, `tesseract.js@6` no absolutiza `langPath`/`corePath`/`workerPath` —su `resolvePaths` solo lo hace si el entorno es `'browser'`, y en un Worker es `'webworker'`— y con `workerBlobURL: true` (default) el worker interno que crea tiene `self.location = blob:<origen>/<uuid>`. Un path root-relative **no resuelve contra una base `blob:`** (`new URL("/wasm/…", "blob:…")` lanza `Invalid URL`), sea archivo o directorio. Regla: **el kernel absolutiza las tres rutas contra `self.location.origin` antes de pasarlas a `createWorker`**, con fallback a la ruta root-relative si `self.location` no existe (entorno de test en node). Sigue siendo first-party (mismo origen, ADR-018): lo que cambia es la forma de la URL, no el destino. Si tras absolutizar apareciera todavía una resolución root-relative interna de tesseract (`getCore.js` — no verificado, hoy la ejecución no llega tan lejos), la palanca de reserva documentada es `workerBlobURL: false`, que elimina la base `blob:` por completo. Fix: PR 17.6, item §15.22.

> **Nota (v1.2.1, 2026-07-30 — errata de rutas first-party; sin ADR propio, es una constante mal apuntada)**: `worker/kernel.ts` define `TESSERACT_WORKER_PATH = "/wasm/tesseract/"`, un **directorio**. tesseract.js hace `importScripts(workerPath)` sin agregarle nombre de archivo, así que la carga **falla en silencio**: un PDF escaneado recorre el pipeline entero y llega a "Listo" con 0 entidades, sin error visible ni evento de fallo. Valor correcto: **`/wasm/tesseract/worker.min.js`**, que es exactamente donde `assets.lock.json` mirrorea el archivo. `langPath` (`/models/tesseract/`) y `corePath` (`/wasm/tesseract/`) sí son directorios y están bien — de hecho el lock mirrorea las dos variantes de core justamente porque tesseract.js elige una dentro de ese directorio (en su momento `tesseract-core-lstm`/`-simd-lstm`; desde ADR-090 §1 son las **completas**, `tesseract-core`/`-simd`, que traen además el código legacy que OSD necesita). El origen de la confusión es la línea de `ADR-018` §2, que listaba las tres rutas como si las tres fueran directorios; queda anotada como errata ahí. Fix: PR 17.6 (`ocr-engine`), item §15.22.

> **Nota (ADR-045, 2026-07-24 — reparto host/worker para PR14, espejo de ADR-043)**: la clase `OcrEngine` queda **entera host-side** — el loop secuencial por página de `processPages`, el retry/timeout por página de `processPage`, la emisión de los cuatro eventos y el depósito en `ctx.cache` (que así cumple ADR-014 §1 literal: lado host). Al worker va un **kernel de reconocimiento sin estado por documento** (`05_Worker_Architecture.md` §7.2): `OcrPagePayload` → tesseract → `COMPLETED { words, confidence }`; su único estado es la instancia tesseract con su set de idiomas (payload con set distinto → re-crea la instancia; cubre `reanalyze` con `ocr.languages`, ADR-038 §5.3). El motor recibe su pool por constructor opcional (`new OcrEngine(pool?)`, inyectado por el façade en `create-core.ts`; sin argumento → fallback in-process bit-idéntico, ADR-035) y despacha el reconocimiento con `maxRetriesOverride: 0` — el único loop de retry es el del motor; cualquier timeout del despacho se normaliza a `OcrTimeoutError` en el borde del puerto. **Sin bus puente ni cache local en el worker**: la secuencia `resultado del kernel → ctx.cache.set → OCR_PAGE_FINISHED` es una sola ruta host-side, así que el orden evento/datos está garantizado y el flujo incremental por página (requisito: la UI se actualiza a medida que cada página termina) se preserva por construcción. `OCR_STARTED.modelLoading` (ADR-024): la señal pasa a un flag de la instancia host ("ningún reconocimiento completado aún"), misma semántica per-instancia. Interfaz de §6: sin cambios de firma salvo el constructor.

> **Nota (ADR-021, 2026-07-09)**: este motor se implementa **inline** en el Hito 3, sin crear `OcrPool` propio; los pools llegan con el Orchestrator (Hito 9), sin cambio de interfaz pública (precedentes ADR-013/ADR-020). Ojo: tesseract.js crea sus **propios workers internos** — eso no es el `OcrPool` y no viola el modo inline. SLA de cancelación < 200 ms se valida en Hito 9/11.

> **Nota (v1.5.0, ADR-101, 2026-08-27 — el despacho paralelo que nunca aterrizó)**: `processPages` recorría las páginas con un `for … await` estricto. No era un descuido: el checklist §15.7 lo fijó así para el Hito 3 y dejó *"el despacho paralelo al pool"* al **Orchestrator** en el Hito 9 — que cerró haciendo una sola llamada a `processPages`, sin repartir nada. Con `ocrPoolSize: 2` (default fuera de `lowResource`) el pool nunca tuvo más de un trabajo en vuelo. Ahora `processPages` reparte entre `min(ocrPoolSize, páginas)` consumidores sobre una cola por índice: el límite sale de `ocrPoolSize` **a propósito**, porque ese valor ya se adapta al equipo, así que en una máquina chica el resultado es exactamente el loop de antes. El orden de `outputs` se preserva **por índice**, no por llegada. El orden que ADR-045 garantiza —`kernel → cache.set → OCR_PAGE_FINISHED`, y el flujo incremental— es **por página** y sobrevive intacto; verificado que `handleOcrPageFinished` corre síncrono por evento y fusiona por `pageIndex`. Medido sobre los 26 documentos del dataset rasterizados: **−22 % a −27 % en los de dos páginas**, ±0 % en los de una, con la calidad idéntica. Ver §12, §13 caso 15 y §14.

> **Nota (v1.4.0, ADR-090, 2026-08-26 — la orientación de un escaneo se detecta)**: un escaneo rotado se leía en horizontal y producía basura, de la que después salían falsos positivos numéricos (informe de calidad §2.1). Reproducido: una tabla rasterizada y rotada 90° devolvía `"DD == y > $ 2% 3 2 e e 9 NN A N …"`. Tres cambios, ninguno de contrato público. **(1) Core completo y modelo `osd`** (ADR-090 §1): `worker.detect()` está guardado por `if (lstmOnlyCore) throw` — OSD es un modelo *legacy*, así que `createWorker` pasa a recibir `legacyCore: true` y `osd` junto a los idiomas, y `assets.lock.json` reemplaza los dos pines de core LSTM-only por los completos y agrega `tesseract-lang-osd` (+5,1 MB que el usuario baja una vez). `loadedLanguages` sigue siendo el set **pedido**: `osd` no participa de la comparación que decide si recrear el worker. **(2) `user_defined_dpi`** (ADR-090 §2): el raster se arma a `dpi` conocido y hasta ahora Tesseract lo estimaba; se aplica con `setParameters` cuando cambia. **Medido: no cambia nada sobre un raster limpio** (mismo tiempo, misma confianza, mismos DNIs exactos, con cuerpo de 10 pt y de 6,5 pt) — entra por determinismo, no por rendimiento, y **no** cierra el informe §2.2. **(3) Detección de orientación** (ADR-090 §3/§4): `detect()` antes de reconocer; si da 90/180/270 con confianza suficiente, se rota el `ImageData` en horario por aritmética de píxeles, se reconoce el raster enderezado, y las cajas vuelven al espacio original con la rotación inversa — el orden de lectura se calcula **en el espacio enderezado**, que es el único donde "arriba-abajo" es el sentido de lectura. Las `Word` de un escaneo rotado ganan `bbox.rotation`, con lo que **§10 deja de decir que este motor nunca lo puebla**. Cualquier falla de `detect` cae a 0 y el camino es el previo al ADR, byte a byte. Medido: una página rotada pasa de 16,7 s a 6,0 s (Tesseract deja de pelear con renglones inexistentes), y OSD cuesta 0,5-0,7 s contra los 45,4 s de probar las cuatro orientaciones. Ver §10, §12, §13 casos 12-14, §14 y §15 item 24.

---

## 1. Objetivo

Recibir la imagen **codificada** (PNG, ADR-158 §2) de páginas sin texto y producir `Word[]` con posiciones y confianza, reutilizando el modelo Tesseract ya cargado (inline en Hito 3; en cada worker del `OcrPool` desde Hito 9 — ADR-021).

---

## 2. Responsabilidades

- Cargar Tesseract.js y el modelo `spa+eng` (default). Hito 3: inline; desde PR14 (ADR-045): en el kernel — cada worker del `OcrPool` carga su instancia; el fallback in-process usa el mismo módulo de kernel.
- Recibir la imagen codificada por página; orientar en el servicio OSD único y reconocer en LSTM. Mantener la decodificación reducida/parcial de ADR-160, sin superficies completas en el camino derecho.
- Producir `Word[]` con `BoundingBox`, `confidence`, `source: "ocr"`.
- Cache el modelo en IndexedDB tras primera descarga.
- Emitir `OCR_STARTED`, `OCR_PAGE_FINISHED`, `OCR_FINISHED`, `OCR_PAGE_FAILED`. `OCR_PAGE_FINISHED` lleva `unreadableInk: true` cuando una página entera con tinta termina sin lectura fiable (ADR-190 §4).
- Verificar una lectura no fiable y reintentarla con otros ángulos y, por debajo de 300 dpi, agrandada (ADR-190 §2).
- Clonar la imagen codificada hacia el worker — **no** se transfiere: el reintento reusa el buffer (ADR-079, ADR-158 §5).
- Depositar las `Word[]` en `ctx.cache` con clave `ocr-words:<documentId>:<pageIndex>` y emitir `OCR_PAGE_FINISHED`; el **Orchestrator** (no el PDF Engine) lo escucha y aplica la función pura `fuseOcrPage` de `pdf-engine` sobre su `Document` retenido (ADR-014, ADR-041).

---

## 3. Fuera de alcance

- Rasterizar el PDF (es tarea del host o de un `RenderWorker` ligero; desde ADR-158 §1 `rasterizePage` devuelve la imagen ya codificada).
- Detectar entidades (Regex/NER).
- Fusionar las palabras en `Page` (es tarea del PDF Engine vía `fuseOcrPage`).
- Renderizar el PDF final.
- Conocer React ni UI.
- Persistir documentos.

---

## 4. Dependencias permitidas

- `@anonly/shared`
- `tesseract.js` (justificado en ADR-001)
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `Word`, `BoundingBox`, `OcrConfig`
- `architecture/04_Event_System.md`: `OCR_STARTED`, `OCR_PAGE_FINISHED`, `OCR_FINISHED`, `OCR_PAGE_FAILED`

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- Cualquier otro motor
- `pdfjs-dist`, `pdf-lib`, `@huggingface/transformers`, `onnxruntime-web`
- Node builtins (`fs`, `http`), libs de network

---

## 6. Interfaces públicas

```ts
// OcrConfig se define en core/Contracts.md §6 (source of truth) y se importa de @anonly/shared.
// languages y dpi; el timeout y los retries por página se leen de
// ctx.config.workerPool.timeouts["ocr-page"] (default 60000) y
// ctx.config.workerPool.maxRetries["ocr-page"] (default 2) — fuente única, ver ADR-021 §2.
export interface OcrConfig {
  readonly languages: ReadonlyArray<string>; // default ["spa", "eng"]
  readonly dpi: number;                       // default 300 (calidad OCR)
  // ADR-143 §3: máximo de bytes RGBA estimados en vivo entre las imágenes
  // que processSession produce a la vez (reserva atómica antes de
  // rasterizar). Un descriptor cuyo estimatedBytes lo supera por sí solo
  // falla la página, no se encoge en silencio (§4). ADR-158 §4: lo que se
  // reserva sigue siendo el tamaño DECODIFICADO, aunque lo que viaje sea PNG.
  readonly maxLiveImageBytes: number; // default 128 * 1024 * 1024 (128 MiB)
}

export interface OcrPageInput {
  readonly documentId: string;
  readonly pageIndex: number;
  // ADR-158 §2: imagen CODIFICADA (PNG), no píxeles crudos. Se CLONA, no se
  // transfiere: el reintento reusa el buffer (ADR-079), y a unos pocos MB el
  // ahorro de transferir no compensa dejarlo detached en el segundo intento.
  readonly image: EncodedPageImage;
  readonly dpi: number;
  readonly languages: ReadonlyArray<string>;
}

export interface OcrPageOutput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly words: ReadonlyArray<Word>;
  readonly confidence: number;                // promedio
  readonly durationMs: number;
}

// ADR-143 §1: descriptor liviano — SIN imagen — de una página o región a
// OCR-ear. processSession pide la imagen real recién cuando tiene lugar
// en la ventana de trabajo (ADR-164 §2.3), incluido su único cupo de adelanto.
export interface OcrPageRequest {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly region?: BoundingBox;    // ADR-065: presente si es un recorte
  readonly dpi: number;
  readonly languages: ReadonlyArray<string>;
  // ADR-158 §4: sigue siendo el tamaño DECODIFICADO (ancho × alto × 4), no el
  // del PNG que viaja. Es lo que el worker materializa de verdad; estimar el
  // transportado aflojaría el presupuesto de ADR-143 entre diez y treinta
  // veces sin que nadie lo hubiera decidido.
  readonly estimatedBytes: number;  // bytes RGBA estimados, ANTES de producir
  readonly skipPhotoTurns?: boolean; // ADR-268: ausente ≡ false (caso 62)
}

// ADR-143 §1/§3 + ADR-158 §2: produce la imagen CODIFICADA de un descriptor. Nunca cruza un
// postMessage ni entra en EngineConfig — el façade la implementa llamando a
// RenderEngine.rasterizePage host-side.
export type OcrImageProducer = (
  request: OcrPageRequest,
  signal: AbortSignal,
) => Promise<EncodedPageImage>;   // ADR-158 §2

export class OcrEngine implements IEngine {
  readonly id = EngineId.Ocr;
  // pool (ADR-045 §2): puerto interno de despacho, inyectado por el façade en
  // createCore (espejo de RenderEngine/ADR-043 §2). Sin argumento → fallback
  // in-process inmediato que invoca el mismo kernel (bit-idéntico, ADR-035);
  // es lo que los tests del motor y los helpers existentes ya esperan.
  constructor(pool?: OcrJobPool, orientationPool?: OcrJobPool); // ADR-164: segundo puerto serial
  init(ctx: EngineContext): Promise<void>;
  processPage(input: OcrPageInput, ctx: EngineContext): Promise<OcrPageOutput>;
  // ADR-143 §1: se conserva con firma y semántica actuales — caso particular
  // de processSession cuyo productor devuelve la imagen que ya recibió.
  processPages(inputs: ReadonlyArray<OcrPageInput>, ctx: EngineContext): Promise<ReadonlyArray<OcrPageOutput>>;
  // ADR-143 §1: entrada nueva. Una sesión lógica (§2): OCR_STARTED/OCR_FINISHED
  // se emiten una vez, con pagesToProcess = los pageIndex de TODOS los requests.
  processSession(
    requests: ReadonlyArray<OcrPageRequest>,
    produce: OcrImageProducer,
    ctx: EngineContext,
  ): Promise<ReadonlyArray<OcrPageOutput>>;
  // ADR-157 §1bis: da de baja los workers vivos del pool interno — no
  // terminal, el pool sigue usable (el próximo dispatch lo reconstruye
  // perezoso, ADR-080). Delega en `WorkerPool.releaseIdleWorkers()`, mismo
  // nombre y misma guarda: no hace nada si el pool no está ocioso (un job
  // en vuelo no se interrumpe). Único caller: `Orchestrator.runOcrStage`,
  // al terminar la etapa.
  releaseIdleWorkers(): void;
  dispose(): Promise<void>;
}
```

**Semántica vigente de orientación (ADR-164)**: `processPage` despacha primero
`OcrOrientationPayload` a `orientationPool` (size 1), valida el
`OcrOrientationResult` y arma `OcrPagePayload` con `orientation` requerido.
Ambos pasos viven dentro del retry de página y la reserva de ADR-143; cada
attempt vuelve a orientar. Ambos dispatch llevan `maxRetriesOverride: 0`.
El timeout OSD usa `workerPool.timeouts["ocr-orient"]` (default 60000), enviado
en payload; `maxRetries["ocr-orient"] = 0`. La cola local sin puerto inyectado
es exclusiva y su kernel pertenece a esta instancia OcrEngine. No importar
Tesseract eagerly al iniciar el Core. Los kernels usan un helper de rutas
first-party común. Ciclo de vida/cancelación y errores: ADR-164 §3, normativo.
`releaseIdleWorkers` libera ambos servicios solo si no hay processPage activo
ni trabajo admitido de sesión aún produciendo o esperando (§13 caso 37);
`dispose` espera limpieza local y el façade dispone los pools inyectados.

Semántica del despacho **de reconocimiento**, posterior a orientación (ADR-045 §2 y ADR-164): `processPage` envía **solo el reconocimiento** por el puerto — `dispatch({ jobType: "ocr-page", payload: OcrPagePayload, run: () => kernel, signal, maxRetriesOverride: 0 })`. El retry vive únicamente en el loop del motor (la distinción `OcrTimeoutError`-reintenta / resto-no de §11 no cambia); todo timeout que emerja del despacho se normaliza a `OcrTimeoutError` antes del loop. El depósito en `ctx.cache` y la emisión de `OCR_PAGE_FINISHED` ocurren en el host, **en ese orden**, al resolver el despacho. `processSession` (ADR-143 §3) llama a `processPage` internamente por cada descriptor —después de reservar presupuesto y producir la imagen—, así que esta secuencia no cambia por página; lo único nuevo es de dónde sale el `ImageData` que se le pasa.

**Ventana de trabajo (ADR-164 §2.3, ADR-266)**: con puerto LSTM inyectado,
`C = min(ocrPoolSize + 1, requests.length)`; sin él se
conserva `C = min(ocrPoolSize, requests.length)`. Sesión vacía no produce
imágenes. No mutar/clonar config con un tamaño ficticio ni crear un tercer
reconocedor. El consumidor de más puede producir, orientar y esperar un LSTM
mientras los otros reconocen. No hay cola adicional ni cache de ángulos.
La regla aplica a `processPages` a través de `processSession`, conservando
`estimatedBytes: 0` para imágenes que el caller ya materializó.

**Presupuesto de imágenes vivas (ADR-143 §3/§6 y ADR-164 §2.3)**: cada
consumidor reserva `request.estimatedBytes` contra
`ctx.config.ocr.maxLiveImageBytes` **antes** de llamar a `produce`, y libera
la reserva cuando la página se asienta (éxito, fallo definitivo o cancelación)
— nunca antes, tampoco al terminar OSD. Incluye espera LSTM y retries.
La reserva es atómica; la espera se despierta con `ctx.abortSignal`. Si solo
caben una/dos imágenes, se limita la producción aunque existan tres
consumidores. Un descriptor que supera solo el presupuesto falla sin producir
(§13 caso 17). Sin cambios de DPI, estimación RGBA ni presupuesto adicional PNG.

---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `OCR_STARTED` | al iniciar el procesamiento de un set de páginas | `OcrStarted` | async | sí |
| `OCR_PAGE_FINISHED` | al finalizar una página | `OcrPageFinished` | async | sí |
| `OCR_FINISHED` | al finalizar todas las páginas del set | `OcrFinished` | async | sí |
| `OCR_PAGE_FAILED` | al fallar una página tras reintentos | `OcrPageFailed` | async | sí |

Canal: `EventChannel.Ocr`.

---

## 8. Eventos que consume

No consume eventos. Es un motor de "entrada-salida" puro; el Orchestrator lo invoca directamente vía `processPage`/`processPages`/`processSession`.

---

## 9. Entradas

```ts
OcrPageInput {
  documentId: string;
  pageIndex: number;
  image: EncodedPageImage;  // ADR-158 §2: PNG de la página; se CLONA, no se transfiere
  dpi: number;              // default 300
  languages: ReadonlyArray<string>;  // default ["spa", "eng"]
}
```

**Restricciones**:
- `image.widthPx > 0 && image.heightPx > 0` y `image.bytes.byteLength > 0`. Si no, lanza `InvalidInputError`.
- `pageIndex >= 0`.
- `dpi` debe ser finito y `> 0`. Si no, lanza `InvalidInputError` (ADR-064 §4): es el divisor de la conversión a puntos de §10.
- `languages` debe contener al menos un idioma cargado en el modelo del worker.
- `image` **se clona**: el host conserva su copia y el motor puede reintentar con el mismo buffer (ADR-079, ADR-158 §5). Hasta ADR-158 se transfería y el host perdía acceso tras `processPage`.

**`image` puede ser un recorte de la página (ADR-065 §3)**: desde el OCR por región, el caller puede pasar el raster de **una parte** de la página en vez de la página entera (`rasterizePage` con `region`, `Render_Engine.md` §6). Para este motor no cambia nada —recibe una imagen y la reconoce— pero sí cambia qué significan las coordenadas que devuelve: las `words` de §10 salen en puntos **relativos a la imagen recibida**, o sea al recorte. Llevarlas a coordenadas de página es responsabilidad del caller, que es el único que sabe de qué región vino (`fuseOcrRegion` de `pdf-engine`, `PDF_Engine.md` §6). Este motor **no** conoce el concepto de región y no debe ganarlo.

**Precondición de `dpi` (ADR-064 §3)**: `dpi` **debe ser el DPI con el que se rasterizó la imagen**. No es un dato informativo: es el divisor con el que §10 convierte las coordenadas de Tesseract a puntos de página, así que un valor que no corresponda produce geometría mal escalada en silencio. El caller es responsable de que las dos cosas se muevan juntas — hoy el Orchestrator las deriva del mismo `ctx.config.ocr.dpi` (`scale = dpi/72` para rasterizar, `dpi` para este input; `Orchestrator.md` §2). El motor **no** lo verifica: no conoce el tamaño en puntos de la página, así que no tiene contra qué comparar.

**`OcrPageRequest` (ADR-143 §1), entrada de `processSession`**:

```ts
OcrPageRequest {
  documentId: string;
  pageIndex: number;
  region?: BoundingBox;      // ADR-065: presente si es un recorte
  dpi: number;
  languages: ReadonlyArray<string>;
  estimatedBytes: number;    // bytes RGBA estimados por dimensiones × escala, ANTES de producir
  skipPhotoTurns?: boolean;  // ADR-268: ausente ≡ false
}
```

- Mismas restricciones de `pageIndex`, `dpi` y `languages` que `OcrPageInput` — se validan recién cuando `processSession` arma el `OcrPageInput` sintético tras producir la imagen (mismo `processPage` de siempre, sin cambios).
- `estimatedBytes` **no** se valida contra la imagen real: es una estimación previa (dimensiones × escala, calculada por el caller sin rasterizar) usada solo para la reserva de presupuesto (§6). Si `estimatedBytes > ctx.config.ocr.maxLiveImageBytes`, la página falla con `OcrPageFailedError` **sin llamar a `produce`** (§11, §13 caso 17) — no hay verificación posterior contra el tamaño real de `imageData`.
- `region`, igual que en `OcrPageInput` recortado (ADR-065 §3): el motor no lo lee directamente —viaja hacia el productor, que es quien rasteriza—, así que sigue sin conocer el concepto de región.

---

## 10. Salidas

```ts
OcrPageOutput {
  documentId: string;
  pageIndex: number;
  words: ReadonlyArray<Word>; // orden interno del motor; ver la nota de abajo
  confidence: number;          // promedio [0,1]
  durationMs: number;
}
```

- `words[i].source === "ocr"`.
- `words[i].pageIndex === input.pageIndex`.
- `words[i].confidence ∈ [0,1]`.
- **Este orden es interno de este motor y no es el que ve el detector** (ADR-110).

  > **Precisión (2026-09-03)**: el comentario inline de `words` decía *"ordenadas por `bbox.y` asc, luego `bbox.x` asc"*, y desde **ADR-121** eso ya no describe el array completo. Las palabras de la pasada derecha sí salen con ese orden; las que vienen de las **franjas de margen rotadas** se concatenan **después** (`[...words, ...rotated]`), sin re-ordenar. No es un defecto: ese orden no es el que ve el detector, así que re-ordenar acá sería trabajo que `fuseOcrPage` deshace. Lo que estaba mal era la promesa, no el código. `fuseOcrPage`/`fuseOcrRegion` (`PDF_Engine.md` §6) re-ordenan las palabras al fusionarlas en la página, y desde ADR-110 lo hacen **agrupando en renglones** en vez de por una clave escalar con tolerancia — que sobre un escaneo rompía uno de cada tres pares de palabras consecutivos. Este motor **no cambia**: su orden en píxeles con tolerancia de 1 px queda como lo fijó ADR-064 §2.
- **`words[i].bbox` está en puntos**, no en píxeles del raster (ADR-064 §1) — de página cuando `image` es la página entera, y **relativos al recorte** cuando es una región (§9, ADR-065 §3). Tesseract devuelve píxeles de la imagen recibida —ya decodificada por el motor, ADR-158 §3—; el kernel los convierte con `pt = px · 72 / dpi` sobre `x`, `y`, `width` y `height`. Es un escalado puro, sin corrimiento de origen: el raster de `rasterizePage` sale de `getViewport({ scale })`, cuya esquina superior-izquierda con `y` hacia abajo es **la misma convención** que exige `03_Data_Model.md` §137. Con esto, `Word.bbox` tiene un único espacio de coordenadas sea `source` `"pdf"` u `"ocr"`.
- El orden de lectura se calcula **antes** de convertir, con la tolerancia de misma-línea de 1px intacta (ADR-064 §2). El array resultante queda en el mismo orden que produciría sin la conversión: un escalado positivo uniforme no altera el orden, y la tolerancia sigue significando un píxel y no un punto.
- **`bbox.rotation` se puebla desde ADR-090 §4** — hasta la v1.3.1 este motor nunca lo hacía, y §10 lo afirmaba. Ahora lleva el mismo valor que `orientation_degrees` de OSD (ausente ≡ 0, así que un escaneo derecho sigue sin el campo y entra por la rama horizontal de siempre). La correspondencia es la identidad y está verificada contra los runs rotados que produce `pdf-engine`: `270` ⇒ el texto avanza hacia abajo en espacio de página, `90` ⇒ hacia arriba. **Desde ADR-121 hay una segunda fuente**: una palabra que salió de una franja de margen lleva la rotación de su pasada **compuesta** con la orientación de la página, `(pasada + orientación) % 360`, porque la franja se recorta del raster ya enderezado. En una página derecha eso es 90 o 270 directo. Con esto se cumple lo que ADR-067 §5 dejó anotado: el orden por runs rotados de `pdf-engine` y el pintado rotado de ADR-066 §7 **cubren el texto de OCR sin un cambio más**.
- **El orden de lectura de un escaneo rotado se calcula en el espacio enderezado** (ADR-090 §3), antes de mapear las cajas de vuelta y antes de convertir a puntos. Es el único espacio donde la tolerancia de misma-línea significa lo que dice. Con orientación 0 el orden es idéntico al de antes del ADR.
- Las `Word[]` también se depositan en `ctx.cache` con clave `ocr-words:<documentId>:<pageIndex>`; el Orchestrator las lee al recibir `OCR_PAGE_FINISHED` y aplica la función pura `fuseOcrPage` de `pdf-engine` sobre su `Document` retenido (ADR-014, ADR-041). La integración con `fuseOcrPage` se testea con llamada directa, sin bus.

---

## 11. Errores posibles

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `OCR_PAGE_FAILED` | `OcrPageFailedError` | Tesseract lanza error en una página tras `maxRetries`; **o** (ADR-143 §4) `estimatedBytes` de un `OcrPageRequest` supera `ocr.maxLiveImageBytes` por sí solo; **o** el productor (Render) de `processSession` falla —con el `code` del error original en `details.originalCode`— | no | esa página queda sin OCR; las detecciones posteriores se saltan sus ocurrencias; warning al usuario |
| `OCR_TIMEOUT` | `OcrTimeoutError` | timeout por página excedido | sí | reintentar hasta `workerPool.maxRetries["ocr-page"]` (Hito 3 inline: loop del propio engine; Hito 9: el pool — ADR-021 §2), luego `OCR_PAGE_FAILED` |
| `OCR_MODEL_MISSING` | `OcrModelMissingError` | no se pudo cargar/descargar el modelo Tesseract | no | abortar OCR; el usuario debe reintentar o desactivar OCR |
| `ENGINE_NOT_INITIALIZED` | `EngineNotInitializedError` | `processPage` antes de `init` | no | bug del caller |
| `ENGINE_DISPOSED` | `EngineDisposedError` | `processPage` tras `dispose` | no | bug del caller |
| `INVALID_INPUT` | `InvalidInputError` | input null/undefined, `image` sin bytes o con dimensiones no positivas, o `dpi` no finito o `≤ 0` (ADR-064 §4) | no | bug del caller |

`retryable`: `OCR_TIMEOUT = true`, resto `false`.

---

## 12. Consideraciones de rendimiento

- Hito 3: corre inline en el host (ADR-021; tesseract.js mantiene sus workers internos propios). Desde PR14 (ADR-045): la clase corre host-side y despacha el reconocimiento a `OcrPool` (1–2 workers default; 1 en móviles) vía su puerto interno; sin factory de workers, el mismo kernel corre in-process.
- Costo: 3–10 s por página A4 a 300 DPI (depende de densidad de texto).
- Memoria: 150–300 MB por worker (modelo cargado). El modelo se reutiliza entre jobs.
- `image` se clona (ADR-158 §5); el buffer codificado sobrevive al reintento.
- **El kernel no materializa la página completa en el camino común** (ADR-160).
  `recognize()` recibe un `Blob` sobre `image.bytes` — el `loadImage` de
  tesseract.js acepta `Blob` y entrega los bytes tal cual al core, que decodifica
  adentro del WASM. No hay `ImageData` de página ni `OffscreenCanvas` de página
  en este camino. Los píxeles que llegan al core son **bit a bit** los que hoy
  llegan (PNG es sin pérdida, y se ahorra un round-trip decode/encode).
- **El OSD decodifica reducido** (ADR-160 §2): la imagen de `detect()` se produce
  con `createImageBitmap(blob, { resizeWidth, resizeHeight })` a `OSD_SCALE`,
  nunca construyendo la página entera para achicarla después.
- **La segunda lectura decodifica la hoja en grises** (ADR-264 §2): un byte por
  píxel, leyendo el lienzo de a 256 filas. Los pedazos van a Tesseract en PGM,
  sin lienzo ni PNG de por medio.
- **Camino lento, declarado**: con orientación ≠ 0 el enderezado de ADR-120
  necesita la página entera en píxeles y se decodifica completa, igual que antes
  de ADR-160. Es el ~1 % de las páginas.
- **Lecturas de Tesseract por página** (ADR-264): una de OSD, una por ángulo
  que pruebe la cadena de ADR-190 (en una hoja cargada, de un recorte: ADR-265), y de cero a cinco pedazos en la segunda
  lectura: los renglones claros, y los grupos de costado chicos y grandes a 90°
  y a 270°. Sin tinta de sobra son cero.
- **Instancias de Tesseract vivas** (ADR-164, objetivo T-5): una LSTM por
  OcrWorker más **un OSD por Core**. Con `ocrPoolSize: 2` son tres; el control
  previo tiene cuatro. El wrapper OSD adicional no contiene otro LSTM.
- Paralelismo: el pool despacha en paralelo respetando `ocrPoolSize`. Backpressure si `queue > MAX_QUEUE_PER_POOL = 8`.
- Cancelación: OSD usa el wrapper propio para recibir CANCEL, termina su hijo Tesseract e invalida la generación (ADR-164 §3.1); no convierte abort/timeout a ángulo 0. El reconocimiento conserva sus checkpoints/race existentes. El SLA se verifica con el gate correspondiente, no se deduce del callback de progreso.
- Modelo cacheado en IndexedDB tras primera descarga (~30 MB). Sesiones posteriores no descargan.
- `dpi` recomendado: 300 para OCR preciso. 200 acceptable para texto grande. 600 innecesario (más lento sin beneficio).
- Progreso: Tesseract reporta progreso 0..1 por palabra/línea; el worker emite `PROGRESS` al pool, el Orchestrator traduce a `PIPELINE_PROGRESS`.

- **Depósito con bytes (ADR-145).** Las `Word[]` se depositan con su tamaño como tercer argumento: `ctx.cache.set(key, words, estimateWordsBytes(words))`, siempre **antes** de emitir `OCR_PAGE_FINISHED` (el orden de ADR-014/ADR-045 no cambia). `estimateWordsBytes` es una **estimación serializada**, no RAM: 2 bytes por unidad UTF-16 de cada string, 8 bytes por campo numérico y un overhead fijo por objeto, de modo que nunca da cero para una entrada no vacía (ADR-145 §2). Es **interna** del motor: no forma parte de la interfaz pública de §6 y `index.ts` no la exporta.
---

## 13. Casos límite

1. **Página completamente vacía (blanca)**: `words = []`, `confidence = 0`. `OCR_PAGE_FINISHED` se emite normalmente.
2. **Página con imagen sin texto**: `words = []`, `confidence = 0`. Normal.
3. **Página con texto muy pequeño (calidad baja)**: `confidence < 0.5`. El usuario puede ver warning; las ocurrencias NER posteriores tendrán `confidence = min(ocrConf, nerConf)`.
4. **`image.bytes` *detached*** (ADR-158 §5): lanza `InvalidInputError`. Este motor **ya no transfiere** —clona, para que el reintento pueda reusar el buffer (ADR-079)—, así que el caso dejó de poder originarse en la frontera façade→worker; sigue siendo alcanzable si un caller transfirió ese `ArrayBuffer` por su cuenta antes de llamar. Hasta ADR-158 el caso era "`imageData` ya transferido" y lo producía el propio motor.
5. **Idioma no cargado en el modelo**: lanza `OcrModelMissingError`.
6. **Timeout por página**: reintentar 2 veces. Si persiste, `OCR_PAGE_FAILED` y se continúa con las demás páginas.
7. **`dpi = 72`**: la conversión de §10 es la identidad (factor `72/72 = 1`). Caso degenerado útil como fijación de la fórmula, no un modo de uso recomendado (§12: 300 DPI para OCR preciso).
8. **`dpi` no finito o `≤ 0`**: lanza `InvalidInputError` antes de rasterizar nada (ADR-064 §4). Antes del ADR-064 era inocuo porque el valor no se leía; ahora es una división por cero.
7. **Worker crashea (OOM)**: el pool reemplaza el worker, reintenta el job si `retryable`.
8. **Cancelación a mitad de página**: aborta en < 200 ms, libera memoria temporal, responde `CANCELLED`.
9. **100 páginas escaneadas**: se procesan en paralelo (pool size 2). Memoria pico ~600 MB (2 workers × 300 MB). El host vigila memory budget y serializa si `deviceMemory < 4` GB.
10. **Modelo no descargado todavía (primera vez)**: `OCR_STARTED` indica `modelLoading: true`, `OCR_FINISHED` al final incluye `modelDownloaded: true`. La UI muestra "Descargando modelo OCR…".
11. **`processPage` tras `dispose`**: lanza `EngineDisposedError`.
12. **Escaneo rotado 90/180/270** (ADR-090 §3/§4): `detect()` devuelve la rotación horaria que endereza el raster; se reconoce sobre el raster rotado y las cajas vuelven al espacio original, con `bbox.rotation` igual a ese ángulo. Una página derecha (`orientation_degrees: 0`) no rota nada y produce **exactamente** lo previo al ADR — sin el campo `rotation`.
13. **OSD que no concluye** (ADR-090 §3; corregido por ADR-190): `detect()` que lanza, que devuelve `orientation_degrees: null`, o que devuelve una `orientation_confidence` por debajo del piso ⇒ se reconoce sin rotar, sin error y sin evento. **Corrección (ADR-190)**: este caso suponía que una página con muy poco texto siempre cae debajo del piso. No es así: con poco texto o con una imagen chica, el OSD puede elegir un ángulo **equivocado** con confianza ≥ 1 (ADR-119 §4 midió 0/4 aciertos con confianza 1–2). Ese error lo corrige la cadena de verificación de los casos 43–47, no este caso.
14. **`user_defined_dpi`** (ADR-090 §2): se aplica una vez por instancia y solo se repite si el `dpi` del payload cambió. Un `setParameters` que rechaza es best-effort: se sigue reconociendo con la estimación de Tesseract.
15. **`tessedit_pageseg_mode`** (ADR-112 §1): fijo en `PSM.SPARSE_TEXT`, aplicado **una vez por instancia** de worker — no por página, porque no es un valor que viaje por payload sino una constante. Una instancia nueva (cambio de idiomas, ADR-045 §3) lo vuelve a aplicar. Un `setParameters` que rechaza es best-effort, igual que el caso 14: se reconoce con el default de Tesseract, que es el camino previo al ADR. El texto **rotado dentro de una página derecha** (un sello a 90° en el margen) no lo lee ninguno de los dos modos —ADR-090 endereza la *página*, no un run adentro de ella—; lo cierra el caso 16.

16. **Texto de costado en los márgenes** (ADR-121, ADR-264): lo busca la segunda lectura, en el 20 % de cada lado de la hoja enderezada (caso 54). Las palabras que entran salen con `bbox.rotation` compuesta (§10) y en puntos de la página original.

17. **`estimatedBytes` de un `OcrPageRequest` supera `ocr.maxLiveImageBytes` por sí solo** (ADR-143 §4): `processSession` falla esa página con `OcrPageFailedError`/`OCR_PAGE_FAILED` **sin llamar a `produce`** — nunca baja el DPI ni recorta la página en silencio. La sesión continúa con los demás descriptores; `OCR_STARTED`/`OCR_FINISHED` no cambian.

18. **Fallo del productor (Render) en `processSession`** (ADR-143 §4): recibe el **mismo tratamiento** que un fallo de página — `OcrPageFailedError`/`OCR_PAGE_FAILED`, con el `code` del error original en `details.originalCode` — y la sesión continúa con las demás. OCR no reintenta la producción por su cuenta: el retry del pool de Render ya corrió. Una `CancelledError` del productor se propaga tal cual, sin envolver.

19. **`releaseIdleWorkers()` con el pool ocioso** (ADR-157 §1bis): termina los `WorkerLike` vivos del pool interno. No es `dispose()` — el motor sigue usable, y el próximo `processPage`/`processSession` reconstruye el worker perezoso (ADR-080), pagando la recarga del modelo de Tesseract. **Con el pool NO ocioso** (un job todavía en vuelo): no hace nada (guarda de `WorkerPool.releaseIdleWorkers()`, `§1ter` del ADR) — `terminate()` no dispara `error`, así que matar un worker con un job pendiente dejaría esa promesa colgada para siempre. Sin `workerFactory` (fallback in-process): no hay ningún `WorkerLike` que terminar, así que es un no-op inocuo en los dos casos.

20. **Página con orientación 0 y márgenes que no requieren píxeles** (ADR-160, el camino común): `kernelRecognize` **no construye ningún `OffscreenCanvas` de página completa ni obtiene un `ImageData` de página**. El reconocimiento principal recibe un `Blob` sobre `image.bytes`; el OSD recibe un bitmap ya reducido a `OSD_SCALE`; la segunda lectura mira los grises de a 256 filas (ADR-264). Las cajas se mapean con `image.widthPx`/`image.heightPx` (las dimensiones autoritativas de ADR-158 §4), **no** con las de un `ImageData` decodificado. El resultado —palabras, `confidence`, orden de lectura, `bbox.rotation`— es idéntico al previo al ADR: PNG es sin pérdida y lo que llega al core son los mismos bytes que hoy produce el `convertToBlob()` de tesseract.js.

21. **Página con orientación ≠ 0** (ADR-160 §4): camino lento, declarado. Se decodifica la página completa y el enderezado de ADR-120 opera sobre sus píxeles, exactamente como antes de ADR-160. No es una degradación: es el único camino posible, porque la rotación ortogonal del core no es alcanzable (`angle` va a `pixRotate` con `L_ROTATE_AREA_MAP` y salida clavada al tamaño de entrada; `exif` no es un parámetro de la API). **No reintentar por esa vía.**

22. **`createImageBitmap` no disponible o que rechaza** (ADR-160): mismo tratamiento que el resto de los fallos de página de este motor — `OcrPageFailedError`/`OCR_PAGE_FAILED`, nunca un `ReferenceError` crudo (mismo criterio que el caso de `OffscreenCanvas` del item 28 de §15). Un fallo al decodificar para la **segunda lectura** no cuesta la página (caso 57).

Los casos 23 a 25 (ADR-162) y 39 a 42 (ADR-165) describían cuándo se salteaba
una franja del margen. Los reemplazan los casos 53 a 58 (ADR-264).

### Casos 26–33: OSD compartido (ADR-164)

26. Solicitudes concurrentes: una inicialización OSD, máximo un detect en vuelo;
    reconocer la página A puede solaparse con orientar B. Detección por cada imagen.
27. Dos regiones con pageIndex repetido y ángulos distintos: cada resultado
    vuelve a su job; no existe cache de orientación por página/documento.
28. Cola cancelada, abort/timeout en carga/decodificación/detect: no se reconoce
    esa imagen; se asienta la promesa y se descarta la generación en vuelo.
    Worker o bitmap creados tarde se liberan; ninguna operación tardía usa la
    instancia nueva. La siguiente solicitud válida puede completar sin esperar
    la carga vieja: invalidar desvincula su promesa; su finally tardío no borra
    la nueva. dispose no espera una inicialización invalidada que nunca resuelve
    (ADR-164 §3). Probar sin resolver manualmente la carga vieja.
29. Carga OSD imposible incluso tras serialización: OCR_MODEL_MISSING. Detect
    no concluyente conserva 0; crash/sobre inválido/decodificación no se ocultan
    como 0. Solo OCR_TIMEOUT reintenta la página, sin retries del pool.
30. Liberación mientras hay una página activa: no-op. Ociosa: libera OSD y
    LSTM; siguiente reanálisis vuelve a crearlos. dispose es terminal.
31. Dos motores/Core independientes, incluidos fallbacks: no comparten OSD;
    liberar uno no afecta al otro. Sin páginas OCR no se carga OSD.
32. LSTM recibe orientación ausente/45/NaN: InvalidInputError, sin OSD local;
    mismo guard si se invoca el kernel sin transporte.
33. Orientaciones mezcladas 0/90/180/270, página tardía girada y márgenes:
    iguales palabras, confianza, orden y cajas que el control; transporte PNG
    sin transferencia, con la ventana y presupuesto de §6.

34. **Adelanto discriminante**: con pool 2 y presupuesto suficiente, bloquear
    los primeros dos reconocimientos y comprobar que se orienta el tercer
    request antes de soltarlos. No se produce el cuarto hasta liberar un
    consumidor; máximo dos reconocimientos y un detect simultáneos.
35. **Presupuesto vinculante**: con espacio para una/dos imágenes, la siguiente
    producción espera. Se conserva la reserva tras OSD, durante espera LSTM y
    retry; fallo/cancelación la liberan exactamente una vez. Un request grande
    mantiene caso 17. Mezclar tamaños y regiones sin cambiar su estimación.
36. **Otros tamaños** (ADR-266): con puerto LSTM hay siempre una hoja de adelanto,
    sea cual sea el tamaño del pool. Sin él no aumenta el límite previo. processPages mantiene
    estimatedBytes 0 y outputs por índice. Sesiones de cero/una/dos requests no
    producen trabajo ficticio ni cambian la cardinalidad de eventos.
37. **Adelanto cancelado o en producción**: releaseIdleWorkers no actúa mientras
    quede trabajo admitido esperando presupuesto, produciendo, orientando o
    reconociendo, incluso si otra rama ya rechazó. Al abortar no se admiten
    requests nuevos ni se despacha LSTM para una imagen adelantada en espera;
    las reservas, listeners y referencias se limpian al asentarse cada rama.
38. **Reanálisis e identidad**: después de liberar los servicios, ejecutar una
    segunda sesión real con idiomas cambiados; recrear recursos y no reutilizar
    ángulos/PNG previos. En una sesión con dos regiones de pageIndex repetido y
    distinta orientación, los outputs siguen el índice del descriptor aun si
    terminan desordenados. No alterar fusión ni el orden cache → evento.

---
43. **El OSD recibe un tamaño fijo (ADR-190 §1)**: la imagen del OSD se escala a `OSD_TARGET_LONG_SIDE_PX = 1754` px de lado largo, con factor `min(2, 1754 / ladoLargoPx)`. Una página A4 a 150 dpi y la misma a 300 dpi le llegan al OSD con el mismo tamaño. Un recorte de región chico se agranda como mucho al doble. Para una página A4 a 300 dpi el resultado es idéntico al anterior (`OSD_SCALE = 0.5`).
44. **Ángulo del OSD distinto de 0, y lectura débil (ADR-190 §2)**: si la página tiene tinta (caso 46) y el OSD da un ángulo distinto de 0, **siempre** se reconoce también a 0° y se entrega la mejor de las dos lecturas: más palabras con confianza ≥ 60, y ante empate la de mayor confianza media. Esto corre aunque la primera lectura parezca fiable, porque un ángulo equivocado puede devolver basura con confianza ≥ 60. Se considera fiable una lectura con al menos una palabra de confianza ≥ 60 (`ROTATED_MIN_CONFIDENCE`); el criterio es provisional hasta la medición de ADR-190 §7. Si ninguna de las dos lecturas es fiable y la página tiene tinta, se prueban los ángulos restantes de {0, 90, 180, 270}. Se conserva el conjunto de ángulos intentados, incluido el del OSD, aunque cambie la mejor lectura o falle un intento: cada ángulo se intenta una sola vez antes del upscale. El caso de OSD **sin veredicto** y primera lectura confiable se trata en el caso 48.
45. **Lectura débil por debajo de 300 dpi (ADR-190 §2 paso 4)**: si después del caso 44 no hay lectura fiable, la página tiene tinta y su `dpi` efectivo es menor que 300, se reconoce una vez más en el mejor ángulo con `upscale = 300 / dpi`. El kernel agranda la imagen decodificada y convierte las coordenadas con `dpi × upscale`: el `bbox` sigue en puntos de página (ADR-064). Las regiones no pasan por este paso.
46. **Tinta presente y página ilegible (ADR-190 §3, §4)**: el kernel del OSD devuelve `inkRatio` (fracción de píxeles presentes con el predicado de ADR-162) sobre la misma imagen reducida. Con `inkRatio < INK_PRESENT_RATIO = 0.002` no hay reintentos de los casos 44–45 ni `unreadableInk`; el caso 48 puede verificar una primera lectura aparentemente confiable aun debajo de ese umbral y, desde RC, una lectura vacía con tinta positiva (caso 49). Si una **página entera** con tinta termina la cadena sin lectura fiable, `OCR_PAGE_FINISHED` lleva `unreadableInk: true`, se entregan las palabras de la mejor lectura (pueden ser cero) y no se emite `OCR_PAGE_FAILED`. Las regiones nunca llevan `unreadableInk`.
47. **Costo y fallos de la cadena (ADR-190 §2)**: una página con veredicto OSD 0° y primera lectura fiable no hace despachos extra. Una página con tinta que el OSD da como girada hace siempre un reconocimiento más (a 0°). En el peor caso la cadena suma cuatro reconocimientos adicionales; el caso 48 suma como máximo tres; una lectura segura (caso 52), ninguno. Cada paso es un despacho normal, con timeout, cancelación y reserva de imagen. Un `CancelledError` corta la cadena y se propaga. Cualquier otro error en un paso posterior al primero, incluido un modelo ausente, no hace fallar la página: se entrega la mejor lectura obtenida hasta ahí. El fallo del primer paso conserva su tratamiento actual.
48. **OSD sin veredicto con primera lectura confiable, tinta presente o lectura vacía con tinta positiva (enmiendas ADR-190 del 2026-09-28 y RC del 2026-10-10)**: `OcrOrientationResult.osdHadVerdict` es `true` solo para un ángulo válido detectado con confianza ≥ 1 y `false` para el fallback 0°; el host valida el booleano. Si es `false`, se trata de una página entera y la primera lectura tiene al menos una palabra con confianza ≥ 0,60 **o** `inkRatio ≥ 0.002` **o** (`words.length === 0` **y** `inkRatio > 0`), reconocer también a 90°, 180° y 270° con la misma imagen y DPI. Entre las lecturas que tienen alguna palabra confiable, comparar primero la confianza de página devuelta por el kernel y después la cantidad de palabras confiables; si ninguna es confiable conservar la primera y ante empate exacto conservar la primera. No recalcular la confianza de página con palabras de las pasadas de margen. No hacer upscale en este camino y no ejecutar después la cadena general para la misma página. Una lectura vacía con tinta cero, una no vacía sin palabra confiable debajo del umbral y los recortes de región siguen sus reglas anteriores. La excepción de error/cancelación del caso 47 rige para cada intento. La cadena y el ranking general del caso 44 no cambian cuando `osdHadVerdict` es `true`. Los controles de figuras con tinta deben terminar con `unreadableInk`, sin aceptar el falso `>` del upscale viejo; confirmar esto en el pipeline real.

49. **RC recupera una página casi vacía**: página entera, sin veredicto,
    primera lectura vacía y `0 < inkRatio < 0.002`. Cuatro reconocimientos
    en total, uno por ángulo 0/90/180/270, misma imagen y DPI, sin upscale.
    Aun si 90° trae basura aparentemente fiable se intenta 270° y se entrega
    la lectura ganadora según el ranking vigente del caso 48. Una hoja de
    ruido que no trae palabras en ningún ángulo también paga los tres
    despachos nuevos, devuelve la primera lectura vacía y no levanta
    `unreadableInk` bajo 0,002. La ausencia de lectura no prueba que el
    contenido carezca de datos sensibles.
50. **Controles de alcance de RC**: tinta cero y lectura vacía, página con
    veredicto válido, región sin veredicto y lectura débil pero no vacía con
    tinta debajo de 0,002 conservan los despachos anteriores. No se amplía
    el comparador de la cadena general ni se agrega SV, configuración,
    evento, contrato, DPI o cambio de tinta/resultado del worker.
51. **Fallos y depósito con RC**: cancelar corta antes del siguiente
    despacho, sin emitir éxito ficticio; un fallo no cancelado de un intento
    posterior conserva la mejor lectura obtenida y permite continuar los
    ángulos faltantes según el caso 47. Tras éxito, cache contiene las palabras
    recuperadas antes de un único `OCR_PAGE_FINISHED`, sin `OCR_PAGE_FAILED`.
    La reserva de imagen cubre toda la cadena y se libera al asentarse.
52. **Lectura segura (ADR-190, enmienda del 2026-12-23)**: si la primera
    lectura de una **página entera** tiene confianza de página ≥
    `SURE_PAGE_CONFIDENCE = 0.8`, al menos `SURE_MIN_WORDS = 20` palabras de
    confianza ≥ 0,60 y `SURE_TEXT_WORDS = 10` con letras, es la que se entrega: no corren los casos 44 y 48. Vale
    con veredicto del OSD o sin él. Una página con menos palabras, o con menos
    confianza, sigue la regla que le tocaba. En el caso 48, el primer ángulo con
    una lectura segura es el último que se prueba. También es segura, con menos
    confianza de página, la que tiene esas palabras con letras si son el 35 % o más
    de las de confianza ≥ 0,60 (ADR-265 §1). Una palabra **con letras** tiene
    confianza ≥ 0,80 y tres letras o más: los números no cuentan, porque una tabla
    patas para arriba también se lee como números. Una hoja solo de números nunca
    es segura y sigue la regla que le tocaba.

### Casos 53–58: la segunda lectura (ADR-264)

53. **Renglón muy claro**: tinta más clara que el corte de la hoja, en celdas de
    0,08 pulgadas sin nada oscuro, agrupada en algo más ancho que alto. Con más
    de cinco celdas de alto es un párrafo si la tinta se corta en renglones: en
    tajos de media pulgada de ancho, la mayoría de los que tienen tinta muestran
    dos renglones o más, cada uno de no más de cinco celdas y separados por filas
    sin tinta. Si no, es una foto o una mancha, y no se lee. Se leen todos juntos,
    por zonas. Entra una palabra con confianza de 80 o más.
54. **Tinta de costado en un margen**: grupos más altos que anchos. Los chicos
    (hasta 0,64 pulgadas de ancho o 4 pulgadas cuadradas) se leen por zonas; los
    grandes, con el corte único. A 90° y a 270°, y entra una palabra con
    confianza de 60 o más.
55. **Palabras que se pisan**: de dos nuevas queda la más segura. Una nueva no
    entra sobre una ya leída con 60 o más, y saca a una ya leída con menos si le
    tapa la mitad o más. Si apenas la toca, quedan las dos.
56. **Sin tinta de sobra**: cero lecturas. Con `inkRatio = 0` ni se despacha.
57. **Fallo de la segunda lectura**, entera o de un pedazo: queda lo que ya se
    leyó, también lo de los otros pedazos, sin error ni evento. Cancelar sí corta
    la hoja.
58. **La cadena no la ve**: corre una vez, en el ángulo que ganó y sin
    `upscale`, y no cambia el ángulo ni la `confidence` de la hoja.
    `unreadableInk` sí se decide con las palabras finales. La hoja siguiente
    vuelve al corte único.

### Casos 59–61: el tanteo de una hoja cargada (ADR-265)

59. **Hoja cargada sin lectura segura ni veredicto del OSD**: con
    `DENSE_PAGE_WORDS = 100` palabras o más en la primera lectura, los otros tres
    ángulos se despachan con `sample`. Se lee entero solo el que gana, y compite
    con la primera como en el caso 48. Con menos palabras rige el caso 48.
60. **Quién gana el tanteo**: el recorte con confianza de página mayor que la de
    la primera lectura por 0,05 o más y cinco palabras de confianza ≥ 0,60. Entre
    varios, el de más palabras de esas. Si no hay ninguno, o fallan, queda la
    primera lectura. Cancelar corta la hoja.
61. **El recorte**: la ventana del 35 % del ancho y del alto con más bordes entre
    tinta y papel, contados por celdas con un tope para que una mancha no gane.
    Las palabras vuelven con su caja en puntos de la hoja, y no se depositan.

### Caso 62: una foto no se gira (ADR-268)

62. **Con `skipPhotoTurns`**, una página entera sin lectura segura ni veredicto
    del OSD no se prueba en otros ángulos, ni enteros ni con recorte, si
    `darkRatio > 0,25` y la primera lectura tiene dos palabras o menos de las del
    texto (confianza ≥ 0,80 y tres letras o números). La segunda lectura corre
    igual. Sin la opción, sin `darkRatio`, con veredicto o en una región rige lo
    de siempre. `darkRatio` se mide junto con `inkRatio`: papel es el tono claro
    (≥ 150, por el canal más oscuro) más repetido, y cuenta lo que está más de 55
    tonos por debajo. Lo transparente es papel. Sobrevive a un fallo de `detect`,
    que es lo común en una foto.

### Caso 63: un «al revés» dudoso (ADR-269)

63. **El OSD da 180° con `confidence < DOUBTFUL_TURN_CONFIDENCE = 3`**, en una
    página entera con `inkRatio ≥ INK_PRESENT_RATIO`: la primera lectura es a 0°.
    Si es segura (caso 52), termina. Si no, sigue el caso 44 con los dos ángulos
    en ese orden: se lee a 180° y queda la mejor. Con más seguridad, sin
    `confidence`, a 90° o 270°, en una región o con menos tinta, la primera
    lectura es la del ángulo del OSD.
64. **El OSD eligió un ángulo y la hoja se lee mal** (ADR-265 §6): 100 palabras o
    más y confianza de página menor que 0,5, después de comparar con 0°. Los ángulos
    que faltan se tantean con un recorte (caso 60) y solo el ganador se lee entero.
    No vale para una región.
65. **Cambiar el modo de lectura** (ADR-264, enmienda): tiene el mismo plazo y la
    misma cancelación que una lectura. Si se abandona, el modo aplicado se da por
    desconocido y la hoja siguiente lo vuelve a poner. Ninguna hoja espera sin
    plazo a una lectura vieja.
66. **La pausa del análisis** (ADR-255): `ctx.waitForResume` se mira justo antes de
    producir cada imagen, también después de esperar memoria. Lo ya despachado
    termina.

---

## 14. Casos de prueba

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `orients the third request while two recognitions are blocked without producing a fourth` | `t5-shared-osd.test.ts` | unit | caso 34; falla contra ventana de dos consumidores; pool físico 2 y detect serial |
| `keeps lookahead under the decoded image budget through recognition and retries` | `t5-shared-osd.test.ts` | unit/edge | caso 35; capacidades de una/dos/tres imágenes y liberación por fallo/abort |
| `prepares one page ahead of <n> readers, and no more` | `t5-shared-osd.test.ts` | unit | caso 36 (ADR-266): con 1, 4 y 6 lectores |
| `preserves low-resource fallback and pre-materialized input behavior` | `t5-shared-osd.test.ts` | contract | caso 36; sin cambios de presets, configuración ni firma |
| `does not release services while producing and cancels the pending lookahead` | `t5-shared-osd.test.ts` | edge | caso 37; producción diferida y trabajo real aún pendiente |
| `recreates services in a second OCR session and preserves repeated-region identity` | `t5-shared-osd.test.ts` | integration | caso 38; no sustituir segunda sesión por un llamado a dispose |
| `recovers and disposes without waiting for an invalidated initialization` | `orientation-kernel.test.ts` | edge | caso 28; dos repros de r4, más resolución/rechazo tardío sin pisar generación nueva |
| `shares one OSD across concurrent OCR requests and overlaps detection with recognition` | `t5-shared-osd.test.ts` | unit | caso 26; discriminante de 2 OSD a 1 |
| `routes different orientations for regions sharing a pageIndex by job` | `t5-shared-osd.test.ts` | contract | caso 27 |
| `cancels queued orientation without loading or recognizing` | `edge.test.ts` | edge | caso 28 |
| `terminates timed out or aborted OSD and ignores late initialization and decode` | `edge.test.ts` | edge | caso 28; cubre carga, bitmap y detect |
| `preserves OSD failure semantics across the worker boundary` | `t5-shared-osd.test.ts` | contract | caso 29; errores deserializados |
| `retries an OSD timeout only through the page retry loop` | `t5-shared-osd.test.ts` | unit | caso 29 |
| `releases both OCR services only when idle and recreates them on reanalysis` | `t5-shared-osd.test.ts` | unit | caso 30 |
| `isolates orientation state between OcrEngine instances` | `t5-shared-osd.test.ts` | unit | caso 31; fallback incluido |
| `rejects missing or invalid recognition orientation without creating OSD` | `orientation-kernel.test.ts` | edge | caso 32 |
| `preserves words confidence and geometry for mixed page orientations` | `snapshot.test.ts` | snapshot | caso 33 |
| `orientation entry decodes reduced and returns only its validated angle` | `orientation-entry.test.ts` | unit | frontera OSD nueva; una instancia legacy y cero LSTM |
| `keeps the image reservation across orientation queue and recognition` | `unit.test.ts` | unit | ADR-143 + ADR-164, cancel libera reserva |

| `emits OCR_STARTED before pages` | `contract.test.ts` | contract | invariante de orden |
| `emits OCR_PAGE_FINISHED per page` | `contract.test.ts` | contract | uno por página |
| `emits OCR_FINISHED after all pages` | `contract.test.ts` | contract | al final |
| `words sorted by bbox y then x` | `unit.test.ts` | unit | orden |
| `confidence in [0,1]` | `unit.test.ts` | unit | rango |
| `word.source === "ocr"` | `contract.test.ts` | contract | invariante |
| `deposits words in ctx.cache` | `contract.test.ts` | contract | integración con PDF Engine |
| `empty page returns empty words` | `edge.test.ts` | edge | caso 1 |
| `image-only page returns empty words` | `edge.test.ts` | edge | caso 2 |
| `low confidence warns` | `edge.test.ts` | edge | caso 3 |
| `throws on a detached image.bytes` | `edge.test.ts` | edge | caso 4 (ADR-158 §5) |
| `throws on unknown language` | `edge.test.ts` | edge | caso 5 |
| `retries on timeout up to maxRetries` | `edge.test.ts` | edge | caso 6 |
| `word bboxes are converted from raster pixels to page points` | `unit.test.ts` | unit | ADR-064 §1: bbox `(0,0)-(417,417)` px con `dpi = 300` → `{ x: 0, y: 0, width: 100.08, height: 100.08 }` pt |
| `dpi 72 makes the conversion an identity` | `unit.test.ts` | unit | caso 7 (ADR-064 §1): fija la fórmula en el factor 1 |
| `reading order is unchanged by the point conversion` | `unit.test.ts` | unit | ADR-064 §2: mismo orden que sin convertir, incluida la tolerancia de misma-línea de 1px |
| `throws InvalidInputError on non-positive or non-finite dpi` | `edge.test.ts` | edge | caso 8 (ADR-064 §4): `0`, `-1`, `NaN`, `Infinity` |
| `replaces crashed worker and retries` | `stress.test.ts` (en `tests/stress/`) | stress | caso 7 |
| `cancel within 200ms` | `cancel.test.ts` | cancel | caso 8 |
| `100 pages complete within memory budget` | `stress.test.ts` | stress | caso 9 |
| `model cached in IndexedDB after first run` | `integration.test.ts` (en `tests/integration/`) | integration | caso 10 |
| `throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 11 |
| `kernel RUN(ocr-page) returns words/confidence identical to in-process path` | `worker-entry.test.ts` | unit | ADR-045 §3 (fixture compartida, fallback bit-idéntico ADR-035) |
| `kernel recreates tesseract instance on language set change` | `worker-entry.test.ts` | unit | ADR-045 §3 (`reanalyze` con `ocr.languages`, ADR-038 §5.3) |
| `dispatch uses maxRetriesOverride 0 (pool never retries ocr-page)` | `contract.test.ts` | contract | ADR-045 §2 (retry único: el loop del motor) |
| `cache set happens before OCR_PAGE_FINISHED on host` | `contract.test.ts` | contract | ADR-045 §1/§4 (orden garantizado; mata la carrera EVENT/COMPLETED) |
| `dispatch timeout normalized to OcrTimeoutError and retried by engine loop` | `edge.test.ts` | edge | ADR-045 §2 |
| `events identical with and without pool` | `contract.test.ts` | contract | ADR-045 §5 (fallback ADR-035) |
| `configures tesseract.js first-party paths with workerPath pointing to the file, not the directory, unresolved when self.location is absent (ADR-018 §2 errata)` | `worker-entry.test.ts` | unit | PR 17.6 parte (a), §15 item 22: `TESSERACT_WORKER_PATH` apunta al archivo (`worker.min.js`), no al directorio. Desde ADR-090 §1 afirma además `legacyCore: true` y `osd` en la lista de idiomas — sin el core completo, `worker.detect()` lanza |
| `absolutizes tesseract.js first-party paths against self.location.origin when running inside a real worker (ADR-018 §2 precisión)` | `worker-entry.test.ts` | unit | PR 17.6 parte (b), §15 item 22: sin absolutizar, los paths root-relative no resuelven contra la base `blob:` del worker interno de tesseract |
| `tells Tesseract the dpi instead of letting it estimate, and only when it changes` | `unit.test.ts` | unit | caso 14 (ADR-090 §2) |
| `does not rotate anything when the page is upright (no regression)` | `unit.test.ts` | unit | caso 12 — la no regresión: sin el campo `rotation` y con las mismas coordenadas de antes del ADR |
| `recognizes the uprighted raster and brings the boxes back, with rotation` | `unit.test.ts` | unit | caso 12 — coordenadas calculadas a mano, y la caja tiene que caer DENTRO de la página |
| `falls back to the pre-ADR path when detect fails, returns null or is unsure` | `unit.test.ts` | unit | caso 13 — los tres modos de falla de OSD |
| `rotates clockwise: the top-left pixel lands on the top-right corner` | `kernel.test.ts` | unit | ADR-090 §3 — el sentido de giro; al revés daría el texto invertido |
| `four 90° turns return the original, pixel by pixel` | `kernel.test.ts` | unit | ADR-090 §3 |
| `unrotateBbox brings the box back inside the original raster, on the three angles` | `kernel.test.ts` | unit | ADR-090 §3 — que la caja no se salga de la página ni se deforme |
| `applies sparse-text segmentation once per worker instance` | `unit.test.ts` | unit | caso 15 — el modo es constante, no viaja por payload |
| `re-applies the mode when the worker is recreated for a different language set` | `unit.test.ts` | unit | caso 15 — una instancia nueva no lo tiene aplicado (ADR-045 §3) |
| `a rejecting setParameters does not fail the page` | `unit.test.ts` | unit | caso 15 — best-effort, mismo criterio que el dpi |
| `the mode is the tesseract.js PSM enum member, not a hardcoded number` | `unit.test.ts` | unit | caso 15 — contrasta el doble contra el enum REAL; si tesseract.js renumera, esto falla en vez de dejar la suite verde con el número viejo |
| `processSession() before init() throws EngineNotInitializedError` | `contract.test.ts` | contract | ADR-143 §1 — misma guarda que `processPage`/`processPages` |
| `emits OCR_STARTED once and OCR_FINISHED once for the whole session, not per descriptor` | `contract.test.ts` | contract | ADR-143 §2 |
| `processSession returns outputs in the same order as requests` | `contract.test.ts` | contract | ADR-143 §1 — por índice, no por llegada (mismo criterio que `processPages`, ADR-101) |
| `processSession invokes produce() with the exact request object and ctx.abortSignal` | `contract.test.ts` | contract | ADR-143 §1 — firma de `OcrImageProducer` |
| `processPages routes through processSession with estimatedBytes: 0, so the byte budget never gates an already-materialized image` | `contract.test.ts` | contract | ADR-143 §1 — con `maxLiveImageBytes: 1` no se cuelga |
| `fails the page with OcrPageFailedError, without calling produce(), and continues with the rest` | `edge.test.ts` | edge | caso 17 |
| `reports a producer failure as OCR_PAGE_FAILED carrying the original error's code, and continues` | `edge.test.ts` | edge | caso 18 |
| `propagates a CancelledError from the producer instead of treating it as a page failure` | `edge.test.ts` | edge | caso 18 — la excepción a "mismo tratamiento que un fallo de página" |
| `serializes access to produce() when the byte budget only fits one image, even though ocrPoolSize would allow more concurrency` | `unit.test.ts` | unit | ADR-143 §3 — discriminación: falla contra una reserva no-op (verificado manualmente) |
| `wakes a consumer blocked waiting for budget when the session is aborted, instead of hanging forever` | `unit.test.ts` | unit | ADR-143 §6 — el modo de falla que el ADR exige descartar por test |
| `the common path builds no full-page OffscreenCanvas` | `unit.test.ts` | unit | **ADR-160 §6.2 — el test que fija la propiedad, y el único que no depende de ninguna medición.** Cuenta construcciones de `OffscreenCanvas` con las dimensiones de página: tiene que ser **0** con orientación 0. Discriminante obligatorio: contra el kernel previo al ADR tiene que dar > 0, o no está midiendo nada |
| `hands the encoded bytes to recognize(), not a canvas` | `unit.test.ts` | unit | ADR-160 §1 — el doble de `recognize` recibe un `Blob`/`Uint8Array`, nunca un `OffscreenCanvas` |
| `maps bboxes with image.widthPx/heightPx, not with a decoded ImageData` | `unit.test.ts` | unit | ADR-160 §1 — las dimensiones autoritativas son las del payload (ADR-158 §4). Con un `widthPx` distinto del real del PNG, las cajas tienen que seguir al payload |
| `OSD receives an image already reduced to OSD_SCALE, never a full-page one` | `unit.test.ts` | unit | ADR-160 §2 — `createImageBitmap` se llama con `resizeWidth`/`resizeHeight`; la página entera no se materializa en este camino |
| `orientation !== 0 still decodes the full page (slow path)` | `edge.test.ts` | edge | caso 21 — ADR-120 necesita la página entera; el camino se conserva a propósito |
| `createImageBitmap missing or rejecting fails the page as OcrPageFailedError, not a raw ReferenceError` | `edge.test.ts` | edge | caso 22 — mismo criterio que la guarda de `OffscreenCanvas` (item 28 de §15) |
| `words and confidence are identical to the pre-ADR kernel for the same PNG` | `snapshot.test.ts` | snapshot | ADR-160 §1 — PNG es sin pérdida y los bytes que llegan al core son los mismos: **cualquier diferencia es un defecto de la conversión, no una degradación aceptable** |
| `osd input is scaled to a fixed long side` | `unit.test.ts` | unit | caso 43, ADR-190 §1 |
| `a wrong osd angle is corrected by recognizing upright` | `unit.test.ts` | unit | caso 44, ADR-190 §2: OSD falso con 180 y confianza 1 sobre una página derecha |
| `a rotated osd verdict always compares against upright even when the first reading looks reliable` | `unit.test.ts` | unit | caso 44, enmienda de ADR-190 §2 |
| `a weak reading with ink tries the remaining angles` | `unit.test.ts` | unit | caso 44, ADR-190 §2 paso 3 |
| `a weak reading below 300 dpi retries upscaled` | `unit.test.ts` | unit | caso 45, ADR-190 §2 paso 4: coordenadas con `dpi × upscale` |
| `a blank or noise-only page does not trigger retries nor unreadableInk` | `edge.test.ts` | edge | caso 46, ADR-190 §3: control de ruido bajo el umbral con veredicto válido; el ruido vacío sin veredicto entra en RC (caso 49) |
| `an unreadable page with ink finishes with unreadableInk` | `contract.test.ts` | contract | caso 46, ADR-190 §4-§5 |
| `a readable page pays no extra dispatch` | `unit.test.ts` | unit | caso 47 |
| `cancellation stops the retry chain` | `edge.test.ts` | edge | caso 47 |
| `a failure in a retry keeps the best reading so far` | `edge.test.ts` | edge | caso 47 |
| `a model-missing error in a retry keeps the best reading so far` | `edge.test.ts` | edge | caso 47: el error de modelo en un reintento no descarta la primera lectura |
| `a weak retry chain does not retry an already attempted angle` | `unit.test.ts` | unit | casos 44/47: conserva el ángulo inicial y el máximo de cuatro reconocimientos adicionales |
| `region requests do not upscale nor raise unreadableInk` | `edge.test.ts` | edge | casos 45-46 |
| `orientation result reports inkRatio with the ADR-162 predicate` | `orientation-kernel.test.ts` | unit | caso 46, ADR-190 §3 |
| `orientation detection failure preserves measured inkRatio` | `orientation-kernel.test.ts` | unit | caso 46, ADR-190 §3: el fallback a 0° conserva la medición; fail-open solo si no está disponible |
| `rejects orientation results whose inkRatio is outside [0,1]` | `edge.test.ts` | edge | caso 46, Contracts §7.2 y ADR-055: validar el rango del sobre antes de usarlo |
| `reports whether OSD returned a real verdict or fell back to zero` | `orientation-kernel.test.ts` | unit | caso 48: distinguir 0° detectado de ausencia de veredicto/error |
| `rejects orientation results that claim no verdict with a non-zero angle` | `edge.test.ts` | edge | caso 48: `osdHadVerdict: false` solo vale con orientación 0 (`Contracts.md` §7.2); lo demás es un sobre malformado (ADR-055) |
| `rejects an out-of-range recognition upscale %s at %s dpi without creating OSD` (parametrizado, ocho casos) | `orientation-kernel.test.ts` | unit | caso 45: `upscale` no finito, menor que 1, o mayor que 1 y que `300/dpi` → `InvalidInputError` (`Contracts.md` §7.1) |
| `a missing OSD verdict verifies reliable sparse text at every angle` | `edge.test.ts` | edge | caso 48: aun debajo del umbral de tinta; la confianza de página prevalece sobre palabras falsas de margen |
| `a missing OSD verdict with ink tries all angles despite an early false reliable word` | `edge.test.ts` | edge | caso 48: primera lectura vacía; 90° falso y 270° con DNI limpio |
| `a missing OSD verdict on shapes does not upscale a false punctuation word` | `edge.test.ts` | edge | caso 48: sin lectura confiable tras cuatro ángulos, `unreadableInk` |
| `a valid OSD verdict and regions keep their existing retry rules` | `edge.test.ts` | edge | caso 48: acotar el costo y preservar contratos |
| `rejects orientation results without osdHadVerdict` | `edge.test.ts` | edge | caso 48, Contracts §7.2 y ADR-055: validar el sobre del worker |
| `an empty low-ink page without an OSD verdict recovers text at the last angle` | `edge.test.ts` | edge | caso 49, RC: discriminante contra el predicado anterior; no cortar con basura fiable en 90°, recuperar texto/DNI y cajas en 270° |
| `an empty low-ink noise page without an OSD verdict tries all angles without upscale or unreadableInk` | `edge.test.ts` | edge | caso 49, RC: cuatro lecturas vacías a mismo DPI/escala; sin aviso inventado |
| `a zero-ink empty page without an OSD verdict pays one recognition` | `edge.test.ts` | edge | caso 50: blanco exacto excluido; contar despachos, no solo words=[] |
| `RC preserves retries for valid verdicts regions and nonempty weak readings` | `edge.test.ts` | edge | caso 50: parametrizado sobre las tres exclusiones y frontera inkRatio=0.002 ya cubierta por el camino anterior |
| `RC cancellation aborts before the next recovery dispatch` | `edge.test.ts` | edge | caso 51: abort después de primera lectura vacía; sin trabajo/evento de éxito posterior |
| `RC retry failures keep the best recovered reading` | `edge.test.ts` | edge | caso 51: recuperar lectura, fallo posterior y mejor lectura retenida, sin perder la página |
| `a sure first reading skips the other angles` | `edge.test.ts` | edge | caso 52: sin veredicto y con veredicto de 90°, un solo reconocimiento |
| `a sure angle ends the recovery without trying the rest` | `edge.test.ts` | edge | caso 52: sin veredicto, 90° da una lectura segura; 180° y 270° no se prueban |
| `a confident reading with few words or a long one with low confidence still tries every angle` | `edge.test.ts` | edge | caso 52: 9 palabras con 0,95, y 29 con 0,79; cuatro reconocimientos |
| `numbers alone never make a reading sure` | `edge.test.ts` | edge | caso 52: una tabla de números con 0,95 prueba otros ángulos, con veredicto y sin él |
| `RC deposits its recovered words before emitting one page-finished event` | `contract.test.ts` | contract | caso 51: frontera host, cache→evento y cardinalidad; misma firma pública |
| `reads the paper as the usual light shade and cuts between ink and paper` | `leftover-ink.test.ts` | unit | caso 53 |
| `turns pixels into shades, with a transparent one as white` | `leftover-ink.test.ts` | unit | caso 53 |
| `finds a faint row and not the edges of dark letters nor a faint photo` | `leftover-ink.test.ts` | unit | caso 53 |
| `a faint paragraph is read and a faint photo is not` | `leftover-ink.test.ts` | unit | caso 53: 3, 4 y 6 renglones con cuerpo 8, 10 y 12, derechos y con 1° de inclinación |
| `finds sideways ink in the margins, small and large apart, and not in the middle` | `leftover-ink.test.ts` | unit | caso 54 |
| `erased words leave no ink, and a box that is not finite erases nothing` | `leftover-ink.test.ts` | unit | caso 55 |
| `a box in the joined image goes back to its place on the page` | `leftover-ink.test.ts` | unit | casos 53 y 54 |
| `turning is the inverse of unrotateBbox` | `leftover-ink.test.ts` | unit | caso 54 |
| `recovers the upright box at <ángulo>°` | `kernel.test.ts` | unit | caso 55: de la hoja original a la enderezada, en los cuatro ángulos |
| `a faint line is read by zones and lands in its place` | `second-reading.test.ts` | unit | caso 53 |
| `sideways ink on a page turned <ángulo> is read around its ink and lands in its place` | `second-reading.test.ts` | unit | caso 54: los cuatro ángulos de la hoja, con la rotación compuesta |
| `sideways words keep the lower floor of ADR-121` | `second-reading.test.ts` | unit | caso 54: 60 entra y 59 no |
| `a word under the floor is dropped, and a sure one replaces the doubtful word below it` | `second-reading.test.ts` | unit | casos 53 y 55 |
| `a page whose ink is all read pays no second recognition` | `second-reading.test.ts` | unit | caso 56 |
| `a page without ink pays no second reading` | `second-reading.test.ts` | unit | caso 56 |
| `a second reading that fails keeps what was read` | `second-reading.test.ts` | edge | caso 57 |
| `a doubtful word stays when the new one barely touches it` | `second-reading.test.ts` | edge | caso 55 |
| `a page after a cancelled second reading keeps its deadline and its cancel` | `second-reading.test.ts` | edge | caso 65 |
| `a pause set while waiting for memory asks for no more images` | `edge.test.ts` | edge | caso 66 |
| `cancelling during the second reading cancels the page` | `second-reading.test.ts` | edge | caso 57 |
| `a page with whole lines of real text is sure even with low page confidence` | `sample.test.ts` | unit | caso 52 (ADR-265 §1) |
| `a few real words among noise, or short ones, do not make a reading sure` | `sample.test.ts` | edge | caso 52 (ADR-265 §1) |
| `a dense page reads whole only the angle that wins on a sample` | `sample.test.ts` | unit | casos 59 y 60 |
| `keeps the first reading when no sample beats it` | `sample.test.ts` | edge | caso 60: poca ventaja, pocas palabras y un recorte que falla |
| `a page below the dense threshold still reads every angle whole` | `sample.test.ts` | edge | caso 59 |
| `cancelling during a sample cancels the page` | `sample.test.ts` | edge | caso 60 |
| `a sample keeps its words in the place of the page, at <ángulo>` | `sample.test.ts` | unit | caso 61: en los cuatro ángulos |
| `the window lands on the text and not on a solid blot` | `busiest-window.test.ts` | unit | caso 61 |
| `a dense screen of dots does not outweigh a larger area of text` | `busiest-window.test.ts` | edge | caso 61 |
| `stays inside a page that is not a whole number of cells, or smaller than one` | `busiest-window.test.ts` | edge | caso 61 |
| `the second reading runs once, at the angle that won, with the words of that reading` | `second-reading.test.ts` | unit | caso 58 |
| `the next page goes back to a single cut` | `second-reading.test.ts` | unit | caso 58 |
| `a photo is not tried at other angles when asked` | `photo-turns.test.ts` | unit | caso 62: una lectura entera y la segunda |
| `a photo is tried at every angle unless asked` | `photo-turns.test.ts` | contract | caso 62: sin la opción, como la anonimización |
| `anything short of a photo is still tried at other angles` | `photo-turns.test.ts` | edge | caso 62: tres palabras claras, 0,25 justo, sin `darkRatio`, una región y con veredicto |
| `the dark share ignores the paper tone and survives a failed detection` | `orientation-kernel.test.ts` | unit | caso 62 |
| `rejects orientation results whose darkRatio is outside [0,1]` | `edge.test.ts` | edge | caso 62, Contracts §7.2 y ADR-055 |
| `a doubtful upside-down page is read upright first, and a sure reading ends there` | `doubtful-turn.test.ts` | unit | caso 63 |
| `a doubtful upside-down page that is upside down still wins at 180` | `doubtful-turn.test.ts` | unit | caso 63: las dos lecturas, y la segunda lectura a 180° |
| `anything but a doubtful upside-down page is read first at the angle of the verdict` | `doubtful-turn.test.ts` | edge | caso 63: seguridad 3 justa o ausente, 90°, una región y poca tinta |
| `a crowded page that reads badly at the angle of the verdict samples the others` | `doubtful-turn.test.ts` | edge | caso 64: los ángulos tanteados, 99 palabras, confianza 0,5 justa y una región |
| `only a verdict carries its confidence` | `orientation-kernel.test.ts` | unit | caso 63 |
| `rejects orientation results whose confidence is not a finite number` | `edge.test.ts` | edge | caso 63, Contracts §7.2 y ADR-055 |

**Fixtures y mocks (ADR-021 §5)**: los tests **unit / contract / edge** (Hito 3) mockean la frontera `tesseract.js` — deterministas, sin wasm ni descargas; el cast de frontera va en un helper único de `__tests__/fixtures/` (Code_Standards §10, precedente `mockGetDocumentResult` del pdf-engine). Los tests **stress / cancel / integration** son Hito 11 y usan `tests/fixtures/scanned-10p.pdf` (rasterizado a `ImageData` por el host), imagen blanca e imagen con texto pequeño.

---

## 15. Checklist de implementación

> Items 32–33 verificados en el cierre T5 del 2026-09-15. Evidencia funcional,
> controles y límites de la comparación separados de ImageData en
> `roadmap/ocr/T5_OSD_Compartido_Cierre_Final.md`.

- [x] 33. (ADR-164 §2.3, revisión 2026-09-15) Implementar la ventana de §6,
  casos 34–38 y precisión del caso 28. Cambios de producto limitados a OCR;
  tests/instrumento/E2E según handoff vigente. Reusar el trabajo inicial del
  item 32, corregir recuperación y no introducir más LSTM ni modificar config.
  A/B final contra dos OSD, con huellas completas y E2E de giros/exportación.
  La aceptación final corresponde al revisor tras los gates globales.

- [x] 32. (ADR-164, T-5) Implementar §6 y casos 26–33, en el orden de
  `roadmap/ocr/T5_OSD_Compartido_Handoff.md` §2. Nuevo kernel OSD por instancia,
  entry y exports de subpath; helper común de rutas; kernel LSTM usa ángulo
  requerido; OcrEngine con dos puertos y cola fallback exclusiva; init de OSD
  cacheada por promesa/generación; cancelación/timeout/liberación como ADR-164
  §3. Tests de las doce filas nuevas de §14 y regresiones previas. No modificar
  specs desde el implementador. Gates scoped, cobertura ≥85% y E2E real;
  medición con dos reconocedores, mismo PNG/fixture y configuración. La
  implementación no equivale a declarar ahorro medido.

- [ ] 1. Crear paquete `packages/anonymization-core/ocr-engine/`.
- [ ] 2. Definir `types.ts` con `OcrPageInput`, `OcrPageOutput` (`OcrConfig` viene de `@anonly/shared`).
- [ ] 3. Definir `errors.ts` con `OcrPageFailedError`, `OcrTimeoutError`, `OcrModelMissingError`.
- [ ] 4. Implementar `ocr.engine.ts` respetando `IEngine` y la firma pública de §6.
- [ ] 5a. (Hito 3) Implementar `init` inline: cargar tesseract.js con `langPath`/`corePath`/`workerPath` first-party (ADR-018) y modelo `spa+eng`; el cache en IndexedDB lo maneja tesseract.js internamente (ADR-021 §6).
- [ ] 5b. (Hito 9) Migrar a `OcrPool` cuando `WorkerPoolManager` exista. **Forma final fijada por ADR-045 (PR14)**: ver items 19–21.
- [ ] 6. Implementar `processPage` con `AbortSignal` y callback de progreso de Tesseract como checkpoint de cancelación; `OCR_PAGE_FINISHED` al completar. (Transferencia zero-copy de `ImageData`: Hito 9, ADR-021 §1.)
- [ ] 7. Implementar `processPages` (Hito 3: secuencial en el orden recibido, con checkpoint de cancelación entre páginas; la priorización por visibilidad y el despacho al pool son del Orchestrator, Hito 9).
- [ ] 8. Implementar depósito en `ctx.cache` con clave `ocr-words:<documentId>:<pageIndex>`.
- [ ] 9. Implementar `dispose` (libera Tesseract workers y memoria temporal; NO descarga el modelo cacheado).
- [ ] 10. Cablear eventos emitidos contra `IEventBus`.
- [ ] 11. Escribir `contract.test.ts` con todos los tests contractuales.
- [ ] 12. Escribir `unit.test.ts` con cobertura ≥ 85%.
- [ ] 13. Escribir `edge.test.ts` con todos los casos límite.
- [ ] 14. Ejecutar `pnpm lint && pnpm typecheck && pnpm test` verde.
- [ ] 15. Verificar `index.ts` exporta solo lo público.
- [ ] 16. Verificar imports sin dependencias prohibidas (`grep -r 'react\|pdfjs\|pdf-lib\|onnx\|transformers' src/`).
- [ ] 17. Verificar `no-network-from-core` (sin `fetch`/`XMLHttpRequest` propios). Configurar Tesseract.js con `langPath`/`corePath`/`workerPath` apuntando al origen propio (`/models/tesseract/`, `/wasm/tesseract/`): los assets se sirven first-party con hash verificado según ADR-018 — nunca desde jsDelivr/GitHub en runtime.
- [ ] 18. (Hito 9/11) Verificar test de cancelación < 200 ms; en Hito 3 se valida cancelación cooperativa (checkpoint por página) sin SLA estricto (ADR-021 §1).
- [ ] 19. (Hito 10, PR14 — ADR-045) Extraer el reconocimiento (tesseract setup first-party, `toWords`, confidence) al módulo del kernel (`worker/kernel.ts` o equivalente) y reescribir `worker/entry.ts` como kernel puro de §7.2: `RUN(ocr-page)` → `COMPLETED { words, confidence }`, sin bus puente ni cache local; re-creación de la instancia ante cambio de idiomas.
- [ ] 20. (Hito 10, PR14 — ADR-045) Puerto interno `OcrJobPool` + constructor `new OcrEngine(pool?)` (espejo de `RenderJobPool`/ADR-043 §2); `processPage` despacha con `maxRetriesOverride: 0` y normaliza timeouts a `OcrTimeoutError`; wiring en `create-core.ts` (`new OcrEngine(ocrPool)`).
- [ ] 21. (Hito 10, PR14 — ADR-045) Subpath export `"./worker"` + wiring en la app; E2E: pipeline con PDF escaneado real vía OcrWorker (fixture diferida de PR12, ADR-041), `OCR_PAGE_FINISHED` incremental observable.
- [ ] 22. (Hito 10, PR 17.6 — erratas v1.2.1 y v1.2.2, sin ADR) Dos partes, las dos necesarias: (a) `TESSERACT_WORKER_PATH` → `"/wasm/tesseract/worker.min.js"` (archivo, no directorio; arregla el fallback in-process); (b) absolutizar las **tres** rutas contra `self.location.origin` antes de `createWorker`, con fallback a la ruta root-relative si `self.location` no existe (node/tests) — sin esto el camino real (OcrWorker) sigue roto, porque los paths terminan resolviéndose contra una base `blob:`. Palanca de reserva si aparece una resolución interna root-relative de tesseract: `workerBlobURL: false` (documentar el motivo si se usa). Verificar en browser real, no solo en unit tests: el mock de tesseract no ejercita la resolución de URLs. Test: el Escenario 2 E2E (PDF escaneado) debe producir entidades > 0 — hoy pasa a "Listo" con 0 y **en verde**, así que el spec tiene que afirmar el resultado del OCR, no solo el stage.
- [x] 23. (Hito 10.8, paso 0 — ADR-064) `toWords` recibe el `dpi` del payload y convierte cada `bbox` a puntos con `pt = px · 72 / dpi`, **después** de `sortWordsByReadingOrder` (la tolerancia de misma-línea sigue siendo de 1px, ADR-064 §2). Guard de `dpi` finito y `> 0` → `InvalidInputError` (§9, §11). Actualizar el fixture de `tests/integration/ocr-pdf-fusion.test.ts`, que hoy usa valores que pasan en cualquier espacio de coordenadas. Casos 7-8 de §13 y cuatro filas nuevas en §14.

- [x] 30. (ADR-160) Kernel, **solo `ocr-engine`, sin tocar contratos**: `kernelRecognize` deja de llamar a `decodeEncodedImage` en el camino común. (a) el reconocimiento principal recibe ``new Blob([image.bytes], { type: `image/<format>` })``; (b) `detectOrientation` recibe un canvas producido desde `createImageBitmap(blob, { resizeWidth, resizeHeight })` a `OSD_SCALE` — `scaleForOsd` se retira si queda sin llamadores; (c) `recognizeRotatedMargins` obtiene cada franja con `createImageBitmap(blob, sx, sy, sw, sh)` — `cropImageData` se retira si queda sin llamadores; (d) `toWords` usa `image.widthPx`/`image.heightPx` en vez de `imageData.width`/`height`; (e) el camino de orientación ≠ 0 conserva la decodificación completa (caso 21 de §13). **No** tocar: la regla de fusión de ADR-121 (umbral de solape, `ROTATED_MIN_CONFIDENCE`, el guard que impide que una franja fallada cueste el texto derecho), `rotateImageData`, el orden de lectura, `ensureDpiApplied`/`ensurePageSegModeApplied`, `OcrConfig`, `estimatedBytes`/`maxLiveImageBytes` (ADR-143 sigue estimando lo decodificado). **Test obligatorio** (ADR-160, Consecuencias): uno que fije que el camino común **no construye un `OffscreenCanvas` de página completa** — la premisa vive en una dependencia y puede desaparecer en silencio sin romper nada, y **necesita su discriminante**: contra el kernel previo al ADR ese conteo tiene que dar > 0, o el test no está midiendo nada (ADR-149 §2). Casos 20-22 de §13, **diez filas nuevas en §14**.

- [x] 31. (ADR-162, T-4) Kernel, **solo `ocr-engine`, sin tocar contratos ni
  configuración**: antes de rotar una franja, inspeccionar su `ImageData` con
  el predicado exacto de §13 caso 23. Si todos los píxeles son transparentes o
  RGB blanco puro, retornar vacío para esa franja sin invocar sus dos
  `recognize`; cualquier píxel con `alpha > 0` y algún canal `< 255` conserva
  ambas pasadas. La decisión es por franja y ocurre una sola vez antes de
  90°/270°. Si la inspección falla, abrir la compuerta. **No** agregar umbral de
  luminancia/densidad, constante provisional, campo de `OcrConfig` ni fixture de
  corpus; eso es T-4b y sigue bloqueado. **No** tocar la regla de fusión de
  ADR-121, `MARGIN_STRIP_RATIO`, `ROTATED_MIN_CONFIDENCE`, geometría, orden,
  OSD ni la semántica de fallos/cancelación. Implementar las seis filas de §14
  asociadas a ADR-162; el discriminante de franja blanca cuenta llamadas de
  margen y tiene que pasar de 2 a 0 respecto del kernel anterior.

  **Implementado y verificado el 2026-09-13**: 137/137 tests scoped, typecheck
  y ESLint del paquete verdes. La medición P2 queda como caracterización
  posterior y no condiciona el cierre funcional de T-4.

- [x] 29. (ADR-143) `ocr.types.ts`: `OcrPageRequest`, `OcrImageProducer`. `ocr.engine.ts`: `LiveImageBudget` (reserva atómica cancelable, `ocr.maxLiveImageBytes`), `processSession` (una sesión, `C = min(ocrPoolSize, requests.length)` consumidores, cada uno reserva → produce → `processPage` → libera en `finally`), `processPages` reimplementado sobre `processSession` con un productor que devuelve la imagen ya recibida y `estimatedBytes: 0`. `ocr.errors.ts`: `OcrPageFailedError` gana un 4º parámetro opcional (`extraDetails`) para el `code` original de un fallo de productor. **No** toca `processPage` ni el kernel. `Contracts.md`/`config.ts`: `OcrConfig.maxLiveImageBytes` (commit de contrato aparte, con el ADR y nada más adentro). Casos 17-18 de §13, diez filas nuevas en §14.

- [x] 28. (`Duplicacion_De_Logica.md` §6, sin ADR) Kernel: guarda de `typeof OffscreenCanvas === "undefined"` en `toTesseractImage`, lanzando `OcrPageFailedError` como el resto de los fallos de página de este motor. `render-engine` ya protegía sus **dos** construcciones de canvas y ésta era la única sin proteger. Lo que cambia no es que falle —el constructor ya fallaba— sino **cómo**: un `ReferenceError` crudo no es `OcrPageFailedError`, así que no llegaba como `OCR_PAGE_FAILED` y la página se perdía sin el aviso de análisis incompleto de ADR-094. No toca contratos ni `OcrConfig`.

- [x] 27. (errata v1.8.1, sin ADR) `assets.lock.json`: **volver a pinear** `tesseract-core-lstm` y `tesseract-core-simd-lstm` junto a los completos que agregó ADR-090 §1 — cuatro cores, porque desde ADR-119 §1 el worker de reconocimiento (`lstmOnly: true`) y el de OSD (`legacyCore: true`) piden **archivos distintos del mismo `corePath`**. Solo el lock: no toca el kernel, ni `OcrConfig`, ni ningún contrato. La regresión que lo cubre no puede ser unitaria —los dobles de tesseract.js no descargan nada—: es el Escenario 2 E2E, que ya afirma entidades > 0 sobre un PDF escaneado (item 22).

- [x] 36. (ADR-165) Kernel, **solo `ocr-engine`, sin tocar contratos**: antes de
  las dos pasadas rotadas de cada franja, proyectar las cajas de las palabras de
  la pasada derecha al espacio de la franja, dilatarlas 1 px e inspeccionar la
  franja con el predicado de `isVisuallyWhiteStrip` **reutilizado, no copiado**.
  Sin píxeles presentes fuera de las cajas: no se ejecutan las pasadas. La
  proyección es puntos → píxeles (`dpi/72`) → `unrotateBbox` con el ángulo
  **complementario** y las dimensiones del **enderezado** → `- x0` de la franja.
  Conservar la compuerta de ADR-162 **antes**, sin modificarla. Fail-open en
  todos los caminos. **No** tocar `MARGIN_STRIP_RATIO`, `ROTATED_MIN_CONFIDENCE`,
  el umbral de solape, el guard por franja, `toWords`, el orden de lectura ni
  `OcrConfig`. **Test discriminante obligatorio** (ADR-149 §2): el de la franja
  con tinta **no** explicada tiene que fallar contra una implementación que
  saltee siempre. Casos 39-42 de §13, cinco filas nuevas en §14. La conservación sobre el
  `qa-stamp` rasterizado **no** es fila de §14: se verifica en la medición de
  etapa 2 (ADR-165 §7), sobre el fixture congelado.

- [x] 35. (v1.16.1, errata) Kernel, **solo `ocr-engine`, sin tocar contratos**:
  `recognizeRotatedMargins` recibe las dimensiones del raster **original** y se
  las pasa al `unrotateBbox` final, en lugar de `uprightWidth`/`uprightHeight`.
  La geometría de la franja sigue saliendo del raster enderezado. **No** tocar
  el umbral de solape, `ROTATED_MIN_CONFIDENCE`, el guard por franja, `toWords`
  ni el orden de lectura. **Test obligatorio con discriminante**: una palabra de
  margen sobre páginas de 90 y 270 tiene que caer en su posición real, y esos
  tests tienen que **fallar contra el código actual**; más un control en 180.
  Tres filas nuevas en §14.

- [x] 26. (ADR-121) Kernel: `cropImageData` + `recognizeRotatedMargins()` invocado desde `kernelRecognize` **después** de la pasada derecha, con las constantes `MARGIN_STRIP_RATIO` y `ROTATED_MIN_CONFIDENCE`; el mapeo de cada caja es franja-rotada → franja (`unrotateBbox`) → raster enderezado (`+ x0`) → raster original (`unrotateBbox` con la orientación de la página) → puntos, y `bbox.rotation` sale de componer las dos rotaciones. Descarte por solapamiento contra las palabras derechas y por piso de confianza. Un fallo de franja se saltea —**el recorte incluido**, y `cropImageData` trunca a entero antes de indexar: sin eso un ancho fraccionario tira `RangeError` y se lleva la página—; `CancelledError` se propaga. **No** agregar un campo a `OcrConfig`, ni tocar el worker de OSD (ADR-119), el modo de segmentación (ADR-112), `toWords` ni el orden de lectura. El doble de `mockTesseractWorker` tiene que devolver **vacío** para los rasters de franja, o cada test de conteo mide cinco veces la misma página. Caso 16 de §13, cinco filas nuevas en §14.

- [x] 25. (ADR-112 §1) Kernel: fijar `tessedit_pageseg_mode: PSM.SPARSE_TEXT` con un `ensurePageSegModeApplied()` invocado desde `kernelRecognize` después de `ensureDpiApplied`, con su propio flag de instancia que `ensureWorkerLoaded` y `kernelDispose` resetean. El valor sale del enum `PSM` de tesseract.js, no de un string suelto. **No** agregar un campo a `OcrConfig` ni tocar `toWords`, la conversión px→pt (ADR-064) ni la orientación (ADR-090). Los seis `vi.mock("tesseract.js", …)` del repo tienen que traer `PSM`, o el import del kernel falla al evaluarse. Cuatro filas nuevas en §14, caso 15 de §13.

- [x] 24. (ADR-090) Kernel: `createWorker` con `legacyCore: true` y `osd` junto a los idiomas (sin meter `osd` en `loadedLanguages`); `setParameters({ user_defined_dpi })` cuando cambia el dpi; `detect()` antes de reconocer, rotación del `ImageData` por aritmética de píxeles, reconocimiento sobre el raster enderezado, y mapeo inverso de las cajas antes de `toPagePoints`; `bbox.rotation` poblado con el ángulo. `assets.lock.json`: reemplazar los dos pines de core LSTM-only por los completos y agregar `tesseract-lang-osd`. **No** tocar el orden de lectura (se calcula igual, en el espacio enderezado) ni ningún contrato público. Casos 12-14 de §13, filas nuevas en §14.

- [x] 34. (ADR-145 §2/§4) Depositar las palabras con `estimateWordsBytes(words)` como tercer argumento de `ctx.cache.set`, antes de `OCR_PAGE_FINISHED`; `estimateWordsBytes` queda interna (no se exporta desde `index.ts`).

- [x] 37. (ADR-190) Tamaño fijo del OSD e `inkRatio` en el kernel de orientación; cadena de verificación y reintentos en `OcrEngine` (casos 43–47); `upscale` en el kernel de reconocimiento; `unreadableInk` en `OCR_PAGE_FINISHED`. Contratos primero (`OcrPageFinished`, `OcrOrientationResult`, `OcrPagePayload`). Tests de §14.

- [x] 38. (ADR-190, enmienda del 2026-09-28) Rama de OSD sin veredicto (caso 48): `osdHadVerdict` en `OcrOrientationResult`, disparo por primera lectura fiable o tinta presente, reconocimiento en 90/180/270 sin upscale, ranking por confianza de página y sin rama para regiones. Tests de §14 del caso 48.

- [ ] 39. (ADR-190, enmienda RC aceptada el 2026-10-10) **Solo `ocr-engine`,
  sin contratos ni otros motores:** extender el predicado del caso 48 con
  `(reading.words.length === 0 && inkRatio > 0)` y ajustar los comentarios
  que excluían todo ruido de los reintentos. Conservar comparador, loop
  completo de ángulos, imagen/DPI, ausencia de upscale, aviso, fallos,
  cancelación y cache→evento. Implementar las siete filas de §14, controles
  y discriminante que falla contra el predicado anterior, cobertura ≥85%
  y gates scoped. Después: E2E del N1 exacto y regresiones ADR-190,
  caracterización M-O1 completa y calidad normativa sin regresiones,
  confirmación del costo real con tres repeticiones frías/calientes de R1
  y P2N según ADR-218. Es evidencia provisional del árbol sin commitear,
  no aprobación del lote. SV/CP fuera de esta rama sigue sin adoptarse;
  el humano lo difirió el 2026-10-10 hasta disponer de más documentos/
  escaneos, aceptando el riesgo residual para esta actualización.
  [Evidencia y retoma](../roadmap/ocr/Orientacion_SV_CP_Retoma_2026-10-10.md).

- [x] 40. (ADR-190, enmienda del 2026-12-23) Lectura segura (caso 52), con sus tres pruebas de §14.
- [x] 41. (ADR-262) `tesseract.js` 7.0.0 y sus seis cores en `assets.lock.json`.
- [x] 42. (ADR-264) La segunda lectura: `worker/leftover-ink.ts`, y `known` en `kernelRecognize`. Reemplaza las franjas de los items 26, 31 y 36.
- [x] 43. (ADR-265) Lectura segura por texto y tanteo con recorte: `worker/busiest-window.ts`, y `sample` en `kernelRecognize`.
- [x] 44. (ADR-266) La hoja de adelanto, con cualquier tamaño de pool.
- [x] 45. (ADR-268) `darkRatio` en el kernel de orientación y `skipPhotoTurns` en la cadena (caso 62).
- [x] 46. (ADR-269) `confidence` en el resultado de orientación y el orden de las dos lecturas (caso 63).
- [x] 47. (ADR-265 §6) El tanteo cuando el OSD eligió mal (caso 64).
- [x] 48. (ADR-264, enmienda, y ADR-255) El párrafo claro, el plazo de cada cambio de modo y la pausa antes de la imagen (casos 53, 65 y 66).

---

## Referencias

- `architecture/06_Pipeline.md` §4 (etapa 2, OCR)
- `architecture/05_Worker_Architecture.md` §7.2 (OcrWorker)
- `architecture/07_Performance_Strategy.md` §2.2 (carga de wasm y modelo)
- `adr/ADR-001-Framework.md` (tesseract.js)
- `adr/ADR-003-Workers.md` (pools)
- `roadmap/ocr/Recuperacion_RC_Validacion_2026-10-10.md` (item 39: E2E N1, regresiones, caracterización y costo adoptado)
