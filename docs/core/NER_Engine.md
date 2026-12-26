<!-- CONTEXT: scope=ner-engine | dependencias=adr/ADR-276-El-Motor-De-Nombres-Repasa-El-Documento-Con-Lo-Que-Ya-Confirmo.md,core/Contracts.md,architecture/05_Worker_Architecture.md,architecture/06_Pipeline.md,ADR-006-NER-Local.md,adr/ADR-046-NerEngine-Pool-Propia-Kernel-Puro.md,adr/ADR-055-Decodificacion-Del-Resultado-Que-Cruza-Un-Worker.md,adr/ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-067-Orden-De-Lectura-Por-Runs-Rotados.md,adr/ADR-088-El-Texto-Que-Recibe-El-NER.md,adr/ADR-111-El-Token-Que-No-Es-Entidad-Tambien-Entra-Al-Agregador.md,adr/ADR-118-La-Clave-De-Agrupado-Tiene-Una-Sola-Definicion.md,adr/ADR-123-La-S-De-Barra-No-Es-Una-Inicial.md,adr/ADR-167-El-Modelo-De-NER-Se-Libera-A-Los-15-s-De-Inactividad.md,adr/ADR-179-El-Empaquetado-De-NER-Se-Evalua-Sin-Cambiar-El-Modelo.md | audiencia=IA-implementador | fase=11 (§12/§13/§14/§15: evaluación opt-in del mismo ONNX con datos externos, sin cambiar el default, ADR-179; §13/§14/§15 en fase 11 por ADR-123: la letra suelta pegada a una barra es del separador, no del nombre; §13/§14/§15 en fase 11 por ADR-111: el pipeline entrega todos los tokens, la continuación no abre entidad y el borde de un span es un borde de palabra; §12/§13/§14/§15 en fase 11 por ADR-088: los batches se cortan por corrida rotada y las corridas en caja alta se clasifican en Title Case; §10/§14/§15 en fase 10.9: `mapSpanToWords` emite `fragments` por línea —ADR-074 §2, y el caso medido es de este motor—; §2/§6/§7/§11/§12/§13/§14/§15 actualizados en fase 10: clase host-side dueña de su pool + kernel de inferencia en el worker, ADR-046; decodificación del sobre { spans } y tests de sobre en §14 por ADR-055, cierre de fase 10; §10/§14/§15 en fase 10.8: mapSpanToWords propaga bbox.rotation solo si todas las palabras del span coinciden en el ángulo, ADR-066 §6) -->

# NER Engine — Spec de Motor

> Detecta personas, organizaciones, direcciones y fechas mediante un modelo NER local (Transformers.js + ONNX Runtime Web). Emite `Occurrence[]` con `source: "ner"` y `confidence` según el modelo.

**EngineId**: `ner`
**Versión del spec**: 1.15.0

> **Nota (v1.14.1, ADR-255, 2026-12-24 — la pausa)**: caso 40.

> **Nota (v1.14.0, ADR-245 §4, 2026-12-03 — la capa invisible de un escaneo también se lee)**: `NerPageInput` gana `fromHiddenLayer`. En una página con `Page.hiddenLayer`, el Orchestrator arma un segundo input con `hiddenLayer.text` y `hiddenLayer.words`, con la marca; el motor lo procesa como a cualquier página, marca cada ocurrencia con `fromHiddenLayer: true` y no emite `NER_PAGE_FINISHED` por él. Las dos fuentes no se concatenan. Ver §2, §6, §9, §10, §13 casos y §14.

> **Nota (v1.13.0, ADR-231, 2026-11-05 — el motor vuelve a exponer una baja de su pool)**: `NerEngine.releaseIdleWorkers(): void` da de baja los workers ociosos del pool de NER **sin disponer el motor**, que sigue usable y recarga el modelo perezoso en el próximo `processPage` (ADR-080). La invoca el Orchestrator al **empezar** la etapa de OCR (`Orchestrator.md` §13 caso 55): en caliente, el modelo del documento anterior seguía residente durante el OCR del documento nuevo y el pico pasaba a ser OCR + NER. No es la baja que ADR-167 retiró: aquella corría al terminar la detección y trasladaba la recarga a cualquier documento siguiente; esta solo actúa si el documento nuevo hace OCR, y la recarga cae en la detección, cuando el pool de OCR ya se dio de baja (ADR-157). Guarda innegociable: **no hace nada mientras haya un `processPage` o `processPages` en curso** (vuelven los contadores que ADR-167 §1 retiró por no tener llamador). Delega en `NerJobPool.releaseIdleWorkers(): boolean`, el mismo método de `WorkerPool` (ADR-080), con su propia guarda. El ciclo del modelo se reabre por el listener de `onWorkersReleased` que ya existe (ADR-167 §3), sin duplicar la lógica: una baja efectiva reinicia `modelWarm` y la recarga emite `NER_MODEL_LOADING`/`NER_MODEL_READY`. Sin pool inyectado (`IMMEDIATE_POOL`), `releaseIdleWorkers()` del puerto devuelve `false` y no notifica: no-op. Sin tipos, eventos, errores ni configuración nuevos (por eso no toca `Contracts.md`, mismo criterio que la baja de OCR de ADR-157 §1bis). Ver §6, §13 casos 35-37, §14, §15 ítem 35.
**Última actualización**: 2026-12-25

> **Nota (v1.15.0, ADR-276, 2026-12-25 — repasar el documento con lo confirmado)**: `processPages` busca al final los nombres completos ya confirmados, un span que cruza un fin de oración se parte, y un tratamiento o un rótulo solo se descarta. Sin cambios de contrato ni más trabajo del modelo. Ver §13 casos 41 a 45 y §14.

> **Nota (v1.12.0, ADR-212, 2026-10-07 — la dirección incluye la altura que la sigue)**: el modelo marca la calle y deja el número afuera (§14.1): «con domicilio en Maipú 1434» daba `Maipú`, con la altura a la vista. Un span de `Address` se **extiende** hasta el número que lo sigue, **siempre**, también cuando el número tiene forma de año («Rosario 2019»). Es un paso posterior al modelo, sin contrato nuevo. La v1.11.0, del mismo día, no sumaba un número con forma de año salvo que hubiera una palabra de dirección cerca; el mantenedor la descartó con la medición M-D1 a la vista (ADR-212, «La regla que se probó y se descartó»). Ver caso 34, §14, §14.1 y §15 ítem 34.

> **Nota (v1.10.0, enmienda de ADR-167, 2026-09-30 — el despacho in-process también suelta el modelo)**: con un `WorkerPool` real que despacha in-process (`createCore` sin factory para `ner`), una baja del pool reiniciaba `modelWarm` pero dejaba el clasificador cargado en el hilo del motor: la siguiente página lo reusaba sin `model-ready` e `isModelReady()` quedaba en `false`. Ahora el listener de bajas también descarta el kernel in-process si el motor lo cargó, y la siguiente carga espera ese descarte. No cambia el producto empaquetado ni ningún contrato. Ver §6 (puerto `NerJobPool`), §13 caso 33 y §14.

> **Nota (v1.9.0, ADR-179 — evaluación de empaquetado, sin cambio del motor de producción)**: el punto 1 de recursos compara el ONNX Q8 actual con los mismos pesos dispuestos como grafo `.onnx` + `model_quantized.onnx_data`. La conversión y el brazo con `use_external_data_format: 1` viven en el banco opt-in `tests/perf/`; no cambian `NerConfig`, el asset fijado de producción ni la llamada normal a `pipeline()`. La adopción exige compatibilidad en Electron/Chromium/WASM, igualdad exacta de salida y medición A/B intercalada (§12–§15). `.ort` no entra en este brazo porque el cargador de Transformers.js usado por el kernel pide `.onnx`.

> **Nota (v1.7.0, ADR-123, 2026-09-02 — la `S` de `S/` no es una inicial)**: sobre `SUAREZ, BARTOLOME ARTURO S/ RECURSO DE` el modelo devuelve el span `BARTOLOME ARTURO S` — se lleva la primera letra de `S/`, la partícula que separa a las partes de una carátula. El span está mal desde siempre; lo que lo **destapó** fue ADR-122, y el mecanismo vale la pena anotarlo: `bartolome arturo s` se fusionaba con `bartolome arturo` por **0,889** contra un umbral de 0,88, una milésima, y cuando la carátula absorbió las 16 ocurrencias del grupo bueno (ADR-117) el espurio quedó solo y a la vista, con una caja que tapaba el nombre y dejaba el apellido. Después del encaje de bordes de ADR-111 corre un paso más: **si un span termina en una letra suelta y pegado a ella hay una barra, la letra se descarta**. Las dos condiciones hacen falta — la barra prueba que la letra es del token de al lado (una inicial de verdad va seguida de un **punto**, y sin esta condición la regla borraría `Juan P.`), y que la letra sea un token suelto evita que de `Quilmes/ La Plata` salga `Quilme`. Es un hecho de tokenización, no una interpretación del nombre, y por eso la condición mira el texto que está **afuera** del span. `snapSpansToWordBoundaries` no lo arregla y no podría: `/` no es `WORD_CHAR_RE`, así que para esa función la `S` ya es una palabra entera; ensanchar daría `BARTOLOME ARTURO S/`, que es peor. **El paso corre después del encaje**, y no por lo que la primera versión de ADR-123 decía —el ensanche no puede devolver la letra— sino porque la letra es **ambigua hasta que la palabra está completa**: en `Documento IPS/ 12` es la cola de `IPS`, y recortando antes se pierde la entidad entera. Un span que se queda sin letras ni dígitos se descarta entero. Medido sobre **451** spans de `PERSON` en 8 documentos: **4** terminan justo antes de una barra y los cuatro son este defecto; después del cambio son **0** y siguen siendo 451 spans — no se pierde ninguno, y los 3 corregidos pasan a terminar donde termina la carátula, así que ADR-117 los absorbe y el grupo espurio desaparece sin perder cobertura. Ver §13 caso 27 y §14.

> **Nota (v1.6.0, ADR-118, 2026-09-02 — la clave de agrupado tiene una sola definición)**: el kernel tenía su propia `normalizeNerValue` y difería de `normalizeEntityValue` (la que produce el `normalizedValue` de la vía manual, ADR-115 §1) en dos cosas: **no sacaba diacríticos** y recortaba los bordes con una **lista** de signos en vez de por clase Unicode. Como `normalizedValue` es la clave con la que agrupa `grouping-engine`, el mismo nombre encontrado por los dos caminos daba dos grupos, y el pase difuso no siempre lo rescata: `muñíz` contra `muniz` da **0,600** sobre un umbral de 0,88. Medido sobre 8 documentos / 683 ocurrencias: de **108** con diacríticos, 85 las rescataba el difuso y **23 se partían**. La pregunta inversa también se midió — unificar **no colapsa nada**: 247 claves distintas antes y después, 0 colisiones nuevas. El kernel pasa a usar `normalizeEntityValue` de `@anonly/shared`: no se le agrega un paso, las dos pasan a ser **la misma función**. `Occurrence.value` no se toca, así que `canonicalValue` y los `aliases` siguen mostrando `Muñíz` con su acento. Ver §13 caso 26 y §14.

> **Nota (v1.5.0, ADR-111, 2026-09-02 — el token que no es entidad también entra al agregador)**: una `Person` de **785 caracteres** —tres párrafos de un fallo escaneado en una sola fila del árbol— tiene una causa que no está en la detección: `TokenClassificationPipeline._call` de @huggingface/transformers default a **`ignore_labels: ['O']`** y este kernel nunca le pasó opciones, así que trabajaba con el 4,5 % de los tokens (medido: **21 de 466** en una página). Los dos consumidores del resultado asumen la secuencia completa — `aggregateTokensToSpans` cierra el span abierto justo en la rama del label no soportado, y el cursor de `positionTokens` usa los `O` como anclas. Sin ellos, el `B-PER "D"` de `D'Amoroso` se ubicó **776 caracteres antes** de su posición real y nada cerró el span. **§1** pide `ignore_labels: []` (`aggregation_strategy` se deja en `"none"`: la agregación nativa no devuelve offsets de carácter). **§2** completa la regla de v1.3.1 — una continuación de wordpiece no abre entidad **ni cambiando de etiqueta**: `Florencio Varela` salía `Address "Floren"` + `Organization "cio Varela"`. **§3** lleva el borde de cada span al borde de palabra, sin pisar al vecino. Medido sobre 8 documentos / 115 páginas: spans de más de 40 caracteres **19 → 3** (los 3 restantes son nombres largos legítimos de organismos), spans cortados a mitad de palabra **48 → 0**, sin costo de tiempo medible. No toca ningún contrato: todo el cambio vive en `worker/kernel.ts`. Ver §13 casos 23-25, §14 y §15 items 29-31.

> **Nota (v1.4.0, ADR-098, 2026-08-27 — el lote se corta en palabras y el modelo trunca en tokens)**: `computeWordChunks` corta cada lote en `batchSize` **palabras** (256 por default) pero el modelo trunca en 512 **tokens** (`model_max_length`), y el pipeline de Transformers.js tokeniza con `truncation: true` **sin `max_length`**, así que **descarta la cola sin error, sin warning y sin log**. La razón tokens/palabra no es constante: medida con el tokenizer real sobre 256 palabras da **1,42 en prosa, 2,55 en un párrafo legal denso y 6,12 en identificadores puros** — o sea que el "proxy de tokens" que ADR-024 §2 eligió a sabiendas **queda superseded en su premisa**, y el caso que lo rompe es justo el documento al que apunta el producto. Reproducido de punta a punta con el modelo real sobre `doc-026` del dataset de referencia: **recall 1/3**, con las dos entidades posteriores al corte perdidas. `kernelClassify` pasa a medir el `inferenceText` con el tokenizer del pipeline ya cargado y, si excede el presupuesto, lo **parte en sub-lotes por límite de palabra** —buscando el corte por bisección con el tokenizer, nunca estimando por una razón promedio— infiere cada uno y **devuelve los spans a coordenadas del lote**. No cambia ningún contrato: ni `NerConfig`, ni `NerKernelSpan`, ni el reparto host/kernel de ADR-046 §1. Ver §13 caso 22 y §14.

> **Nota (v1.3.1, 2026-08-26 — un subword no puede empezar una entidad; sin ADR propio, es una errata de la agregación)**: hallazgo §23f del gate manual, reproducido con el modelo real sobre `qa-tables-justified.pdf`. La segunda aparición de `"Empresa S.A."` salía como **dos** grupos espurios, `"Em"` y `"presa S.A"`. Los tokens crudos dicen por qué: el modelo etiqueta `B-ORG "Em"` y después **`B-ORG "##presa"`** — un `B-` sobre una **continuación de wordpiece**. `aggregateTokensToSpans` le creía y abría un span nuevo. Un subword no puede *empezar* una entidad: es la corrección que le faltaba a la "equivalencia simplificada de `aggregation_strategy`" que ADR-046 §1 declara, porque HuggingFace agrupa los tokens en **palabras** antes de decidir la etiqueta y por eso no cae en esto. `PositionedToken` gana `isContinuation` y el "begin" pasa a ser `taggedAsBegin && !isContinuation`; el `label` se sigue derivando del prefijo **crudo**, porque si no un `B-` de continuación quedaría sin etiqueta y el token se descartaría entero. Medido con el modelo real: los dos spans espurios pasan a ser uno solo, `"Empresa S.A"` con 0,908, que además agrupa con la otra aparición del mismo nombre. **El hallazgo §23f no era de la costura del repintado** —el informe lo atribuía al texto justificado— sino de este motor. Ver §13 caso 21 y §14.

> **Nota (v1.3.0, ADR-088, 2026-08-22 — el texto que se le da al modelo tiene que ser texto que exista)**: dos fugas de dato del gate manual (`roadmap/hitos/Post_Hito10.8_Pendientes.md` §23a y §23b), reproducidas con el pipeline real en `tests/integration/qa-stamp-detection.test.ts`, tienen la misma causa y ninguna estaba en la detección propiamente dicha. **(1) Un batch nunca mezcla orientaciones** (ADR-088 §1): ADR-067 §4 emite los runs rotados al final de `Page.text`, contiguos —lo correcto— pero eso deja dos runs de márgenes opuestos **pegados uno al otro**, y el modelo los lee como una oración. Medido: el folio a 270° y el sello a 90° salían en **una sola** `Occurrence` de `Person`, con bbox de 525 × 521 pt sobre una página de 595 × 842, sin `rotation` (las palabras discrepan en el ángulo, §10) y descartada después por conflicto de solapamiento — o sea, el folio nunca llegaba al reemplazo. `computeWordChunks` pasa a cortar también en todo cambio de `bbox.rotation`; `batchSize` sigue siendo el máximo y una página sin texto rotado produce los mismos batches, palabra por palabra. **(2) Las corridas en caja alta se clasifican en Title Case** (ADR-088 §2): el modelo es *cased* y sobre `JUZGADO CIVIL 12 — PERITO CARLOS LOPEZ` devuelve **cero** tokens etiquetados; la misma línea en Title Case devuelve `PER` con 0,999. El kernel transforma el texto **solo para inferir** y corta los `value` del texto **original**, así que el `canonicalValue` del grupo conserva la caja impresa. Ninguno de los dos toca contratos públicos ni el orden de lectura. Ver §12, §13 casos 19-20, §14 y §15 items 27-28.

> **Nota (v1.2.1, ADR-055, 2026-07-31 — el sobre `{ spans }` se decodifica, no se castea)**: con `NerPool` real este motor **no detectaba ninguna entidad**, en silencio. El worker postea `COMPLETED { spans }` —que es lo correcto, ADR-046 §1— pero el host tipaba el despacho como `ReadonlyArray<NerKernelSpan>` e iteraba el resultado directo, y `WorkerPool.dispatch` resuelve con un cast a ciegas sobre un valor que acaba de cruzar un `postMessage`. En modo remoto llegaba el objeto → `for...of` sobre algo no iterable → `TypeError` → `NerPageFailedError` → tragado por el `ctx.logger.warn` de `processPages`, con el logger nulo de producción. Once páginas fallando sin dejar rastro y `NER_FINISHED` con `occurrenceCount: 0`.
>
> Fix: **`NerJobPool` deja de ser genérico y devuelve `Promise<unknown>`**, con lo que el compilador obliga a decodificar (ADR-055 §2). El decoder acepta `{ spans: [...] }` (camino remoto) y `[...]` (camino in-process, que es la prueba de paridad entre los dos), y ante cualquier otra forma **lanza** — devolver `[]` o un default en silencio está prohibido (ADR-055 §3): es literalmente el modo de falla que se está cerrando. **El worker no se toca**: `{ spans }` es el contrato y R-21 prohíbe editarlo desde un PR de implementación. `worker-pool.ts` tampoco: es transporte, y el transporte no conoce el contrato del payload de cada motor.

> **Nota (ADR-046, 2026-07-24 — reparto host/worker para PR15, tercer espejo de ADR-043/ADR-045)**: la clase `NerEngine` queda **entera host-side** — el loop secuencial por página de `processPages`, el retry/timeout por página de `processPage`, la partición en batches (ADR-024 §2), el mapeo de spans a `Occurrence` (bbox/`wordSpan`) y la emisión de los **seis** eventos. Al worker va un **kernel de inferencia sin estado por documento** (`05_Worker_Architecture.md` §7.3): `NerPagePayload` (el texto de **un batch**) → tokenización + inferencia + agregación BIO → `COMPLETED { spans }`; su único estado es el pipeline de `@huggingface/transformers` cargado para un `(modelId, dtype)` dado. El motor recibe su pool por constructor opcional (`new NerEngine(pool?)`, inyectado por el façade en `create-core.ts`; sin argumento → fallback in-process bit-idéntico, ADR-035) y despacha con `maxRetriesOverride: 0` — el único loop de retry es el del motor; los errores que cruzan un worker remoto llegan deserializados y se re-instancian por `code` (`NER_TIMEOUT`, `NER_MODEL_MISSING`) en el borde del puerto. **Sin bus puente en el worker**: `ENTITY_FOUND` y `NER_PAGE_FINISHED` salen de una sola ruta host-side, así que el orden evento/datos está garantizado y `grouping-engine` recibe el mismo stream de siempre. El **ciclo de vida del modelo** (que sí ocurre dentro del worker) cruza por el canal `PROGRESS` del transporte —no por eventos de dominio— y el motor lo traduce en host a `NER_MODEL_LOADING`/`NER_MODEL_READY` (este último, una vez por instancia). `isModelReady()` y `NerStarted.modelLoading` pasan a un flag host-side de la instancia, con la misma semántica per-instancia. Interfaz de §6: sin cambios de firma salvo el constructor.

> **Nota (ADR-021, 2026-07-09)**: este motor se implementa **inline** en su hito, sin crear su pool propio; `WorkerPoolManager` y los pools llegan con el Orchestrator (Hito 9), sin cambio de interfaz pública (precedentes ADR-013/ADR-020). Leer §12 y los ítems de workers/pool del §15 como Hito 9; cancelación cooperativa con checkpoints inline, el SLA < 200 ms se valida en Hito 9/11. Los tests unit/contract/edge mockean la frontera de la librería externa (Code_Standards §10, ADR-021 §5).
>
> **Nota (ADR-023, 2026-07-10)**: el tipo de config canónico es `NerConfig` (Contracts.md §6); el alias `NerEngineConfig` de §6/§15.2 queda eliminado. El `modelId` default es `Xenova/bert-base-multilingual-cased-ner-hrl` (multilingüe, conversión ONNX oficial), Q8 ~150–180 MB — corrige las estimaciones de ~50–80 MB de §12. El pin (URL + hash) se agrega a `assets.lock.json` en el paso de mirror del Hito 5; el mapeo de labels es `PER→Person`, `ORG→Organization`, `LOC→Address`, `DATE→Date` (contrato de salida ampliado a cuatro tipos, ver §10 y ADR-023 §2).
>
> **Nota (ADR-024, 2026-07-11)**: `NerStarted` gana `modelLoading?: boolean` (espejo de ADR-021 §3 para OCR; habilita el caso límite 7). `batchSize` se interpreta en **palabras** en la implementación inline (proxy de tokens; el tokenizer real vive tras la frontera de Transformers.js).
>
> **Nota (ADR-025, 2026-07-11)**: la librería es `@huggingface/transformers` (v4, sucesora de la deprecada `@xenova/transformers` v2). Cuantización vía `dtype: "q8"`; los wasm de su `onnxruntime-web` bundleado se sirven first-party desde `/wasm/onnxruntime/` con pin en `assets.lock.json`. Los assets del modelo (ADR-023) no cambian.
>
> **Nota (ADR-039, 2026-07-22)**: `NerConfig` gana `wasmPaths?: string | NerWasmPaths` (Contracts.md §6). Si está definido, `configureTransformersEnv()` lo asigna **tal cual** a `env.backends.onnx.wasm.wasmPaths` y no lo pisa nunca; ausente → default `/wasm/onnxruntime/` (comportamiento previo, tests sin cambio). Motivo: `onnxruntime-web` hace `import()` dinámico ESM de su glue `.mjs` y Vite prohíbe importar desde `public/` — la app (única capa con bundler) importa los archivos vía `?url` y los inyecta por config, mismo patrón que `GlobalWorkerOptions.workerSrc` de pdfjs-dist. El destino de esos dos assets en `assets.lock.json` pasa a `apps/react-client/src/assets/onnxruntime/` (supersede el destino de ADR-025 punto 3); `env.allowLocalModels = true` es obligatorio en browser (default `false`, hallazgo E2E del Hito 10 PR10). `env.localModelPath` y los assets del modelo no cambian.

---

## 1. Objetivo

Aplicar un modelo NER local sobre `Page.text` y emitir `Occurrence[]` para entidades de tipo `Person`, `Organization`, `Address` y `Date`, con `bbox` mapeado desde las `Word` correspondientes.

---

## 2. Responsabilidades

- Cargar el modelo ONNX cuantizado (Q8) vía Transformers.js. Hito 3: inline; desde PR15 (ADR-046): en el **kernel** — cada worker del `NerPool` carga su instancia; el fallback in-process usa el mismo módulo de kernel.
- Tokenizar e inferir sobre `Page.text` por página, en batches de `NerConfig.batchSize` palabras (ADR-024 §2). La partición la hace el motor host-side; cada batch es un despacho al kernel (ADR-046 §3).
- Mapear los spans detectados a `Occurrence` con `bbox` (resolviendo offsets de tokenización a spans de `Word`) — **host-side**: el kernel devuelve spans con offsets relativos al texto del batch y no conoce las `Word[]`.
- Emitir `NER_STARTED`, `NER_MODEL_LOADING`, `NER_MODEL_READY`, `NER_PAGE_FINISHED`, `NER_FINISHED`.
- Emitir `ENTITY_FOUND` por ocurrencia (evento interno, escuchado por Grouping).
- **Con un input de `fromHiddenLayer`** (ADR-245 §4), la capa invisible de un escaneo: marcar cada ocurrencia con `fromHiddenLayer: true` y no emitir `NER_PAGE_FINISHED` por ese input.
- Traducir el ciclo de vida del modelo reportado por el kernel (`PROGRESS.partial.phase`, ADR-046 §4) a `NER_MODEL_LOADING`/`NER_MODEL_READY`, deduplicando `NER_MODEL_READY` a uno por **ciclo de carga** (ADR-135 + ADR-167 §3: **cualquier** baja del pool —por inactividad o explícita— reinicia el flag).
- Marcar ocurrencias con `confidence < NER_CONFIDENCE_THRESHOLD` para que Grouping las marque conflicto `low_confidence`.
- ~~Cache del modelo en Cache Storage del navegador, versionado por `modelId`.~~ **Retirado (ADR-132 §7, 2026-09-04)**: `configureTransformersEnv()` fija `env.useBrowserCache = false`. Ver §12 para el razonamiento y para la condición que lo revierte.
- Lazy loading: solo se carga si NER está activado y hay texto.

---

## 3. Fuera de alcance

- Detectar patrones determinísticos (es tarea de Regex).
- Agrupar ocurrencias (Grouping).
- Renderizar el PDF.
- Conocer React ni UI.
- Persistir documentos.
- Hacer OCR.
- Entrenar o fine-tunear modelos (vía `roadmap/Future_Ideas.md`).

---

## 4. Dependencias permitidas

- `@anonly/shared`
- `@huggingface/transformers` (ADR-001, ADR-006, ADR-025 — bundlea su propio `onnxruntime-web`; el motor no depende de ort directamente, accede al backend vía `env.backends.onnx`)
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `Document`, `Page`, `Word`, `Occurrence`, `EntityType`, `DetectionSource`, `NerConfig`
- `architecture/04_Event_System.md`: `NER_STARTED`, `NER_MODEL_LOADING`, `NER_MODEL_READY`, `NER_PAGE_FINISHED`, `NER_FINISHED`, `ENTITY_FOUND`

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- Cualquier otro motor
- `pdfjs-dist`, `tesseract.js`, `pdf-lib`
- `onnxruntime-web` como import directo (el bundleado por `@huggingface/transformers` se configura vía `env.backends.onnx`, ADR-025)
- Node builtins (`fs`, `http`), libs de network (la descarga del modelo la hace Transformers.js configurado contra el **origen propio** — `env.allowRemoteModels = false` + `env.localModelPath`; mirror first-party según ADR-018, nunca HuggingFace en runtime)

---

## 6. Interfaces públicas

> **Nota (ADR-167, 2026-09-18 — reemplaza la de ADR-166)**: el modelo de NER
> —200-400 MB de pesos más su sesión de inferencia (§12)— se suelta cuando su pool
> lleva `nerIdleDisposeMs` sin trabajo (**default 15 s**, `Contracts.md` §6), por el
> temporizador de ADR-080 que vive en el propio `WorkerPool`. **El motor no expone
> ninguna baja propia**: la que agregó ADR-166 —`releaseIdleWorkers()`, invocada al
> cerrar la detección— se retiró junto con sus contadores de guarda, porque T-8
> midió que soltar el modelo en ese punto le trasladaba ~1,2 s y ~500-600 MB de pico
> al documento siguiente (`roadmap/mediciones/ner/AB_Intercalado_Medicion.md`). Lo que el motor sí
> hace es **enterarse** de cada baja: se suscribe a `onWorkersReleased` del puerto
> del pool y reinicia `modelWarm` (ADR-167 §3). Así la recarga posterior —por
> reanálisis o por un documento nuevo, a los 15 s o cuando sea— emite
> `NER_MODEL_LOADING`/`NER_MODEL_READY` como una primera carga. **Antes de ADR-167 esa
> recarga era muda** en el camino del temporizador: medido, el modelo se recargaba en
> ~2 s sin emitir `NER_MODEL_READY`. Ver §13 casos 28-31.
>
> **Desde ADR-231 (v1.13.0) el motor vuelve a exponer una baja**, con otro
> disparador: `releaseIdleWorkers()`, que el Orchestrator invoca al empezar la
> etapa de OCR, no al cerrar la detección. Ver la nota de v1.13.0 y §13 casos
> 35-37.


```ts
// NerConfig es el tipo canónico de Contracts.md §6 (re-exportado por @anonly/shared);
// se reproduce aquí solo para documentar sus defaults (ADR-023).
export interface NerConfig {
  readonly modelId: string;                  // default "Xenova/bert-base-multilingual-cased-ner-hrl" (ADR-023)
  readonly quantization: "q8" | "q4" | "f32"; // default "q8"
  readonly confidenceThreshold: number;       // default 0.7
  readonly batchSize: number;                 // default 256 palabras (proxy de tokens en la impl. inline, ADR-024 §2)
  readonly enabled: boolean;                  // default true
  readonly wasmPaths?: string | NerWasmPaths; // default ausente → "/wasm/onnxruntime/" (ADR-039; NerWasmPaths en Contracts.md §6)
}

export interface NerPageInput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly text: string;                      // Page.text
  readonly words: ReadonlyArray<Word>;        // Page.words, para mapear bbox
  // ADR-245 §4: el input arma text y words desde Page.hiddenLayer. Cada
  // ocurrencia sale con fromHiddenLayer: true, y el input no emite
  // NER_PAGE_FINISHED (la página lo emite con su input de Page.text).
  readonly fromHiddenLayer?: true;
}

export interface NerPageOutput {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly occurrences: ReadonlyArray<Occurrence>;
  readonly durationMs: number;
}

export class NerEngine implements IEngine {
  readonly id = EngineId.Ner;
  // pool (ADR-046 §2): puerto interno de despacho, inyectado por el façade en
  // createCore (espejo de OcrEngine/ADR-045 §2 y RenderEngine/ADR-043 §2). Sin
  // argumento → fallback in-process inmediato que invoca el mismo kernel
  // (bit-idéntico, ADR-035); es lo que los tests del motor ya esperan.
  constructor(pool?: NerJobPool);
  init(ctx: EngineContext): Promise<void>;
  processPage(input: NerPageInput, ctx: EngineContext): Promise<NerPageOutput>;
  processPages(inputs: ReadonlyArray<NerPageInput>, ctx: EngineContext): Promise<ReadonlyArray<NerPageOutput>>;
  isModelReady(): boolean;
  getModelId(): string;
  // ADR-231: da de baja los workers ociosos del pool sin disponer el motor.
  // No-op si hay un processPage/processPages en curso. Delega en
  // NerJobPool.releaseIdleWorkers(); el listener de onWorkersReleased reinicia
  // modelWarm si la baja fue efectiva (ADR-167 §3).
  releaseIdleWorkers(): void;
  dispose(): Promise<void>;
}
```

**Semántica del despacho (ADR-046 §2–§4)**: `processPage` particiona la página en batches de `NerConfig.batchSize` palabras y envía **solo la inferencia** por el puerto, un despacho por batch — `dispatch({ jobType: "ner-page", payload: NerPagePayload, run: () => kernel, signal, priority: 80, maxRetriesOverride: 0, onProgress })`. El retry vive únicamente en el loop del motor (la política de §11 no cambia); antes de decidir si reintenta, el motor re-instancia por `code` los errores que cruzaron un worker remoto (`NER_TIMEOUT` → `NerTimeoutError`, reintenta; `NER_MODEL_MISSING` → `NerModelMissingError`, aborta NER sin envolver en `NerPageFailedError`), porque `EngineError.deserialize` devuelve una instancia genérica que falla el `instanceof`. El mapeo span→`Occurrence` (bbox, `wordSpan`, id), la emisión de `ENTITY_FOUND` por ocurrencia y la de `NER_PAGE_FINISHED` ocurren en el host, **en ese orden**, al resolver los batches de la página.

```ts
// Puerto interno del pool — NO es superficie pública del motor. Además de
// despachar, notifica cada baja efectiva de sus workers, venga del
// temporizador de inactividad (`nerIdleDisposeMs`) o de una llamada explícita
// (ADR-167 §3). "Efectiva" = `WorkerPool.releaseIdleWorkers()` devolvió `true`:
// la guarda no la frenó y ningún worker quedó con el modelo cargado (ADR-167
// §4; incluye el caso de cero workers vivos). El motor se suscribe en el
// constructor, reinicia `modelWarm` en el listener y se desuscribe en
// `dispose()` con la función que devuelve la suscripción. Si el motor cargó el
// kernel in-process (un `WorkerPool` sin factory despacha en el mismo hilo),
// el listener además lo descarta con `kernelDispose()`, y la siguiente carga
// in-process espera ese descarte (enmienda de ADR-167, 2026-09-30).
// `IMMEDIATE_POOL` (fallback in-process, sin `workerFactory`) lo implementa
// como no-op.
interface NerJobPool {
  dispatch(params: NerDispatchParams): Promise<unknown>;
  onWorkersReleased(listener: () => void): () => void;
  // ADR-231: espejo exacto de `WorkerPool.releaseIdleWorkers()` (ADR-080) y de
  // `OcrJobPool.releaseIdleWorkers()` (ADR-157 §1bis): misma guarda, `true` si
  // la baja fue efectiva. `IMMEDIATE_POOL` devuelve `false` sin notificar.
  releaseIdleWorkers(): boolean;
}
```

`isModelReady()` devuelve el flag host-side de la instancia (`true` desde el primer `model-ready` reportado por un kernel), no la existencia de un clasificador local; `getModelId()` sigue saliendo de la config. Ambos válidos en modo pool y en fallback.

---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `NER_STARTED` | al iniciar el procesamiento de un set de páginas | `NerStarted` | async | sí |
| `NER_MODEL_LOADING` | progreso de descarga/carga del modelo | `NerModelLoading` con `progress ∈ [0,1]` | async | sí |
| `NER_MODEL_READY` | modelo cargado y listo | `NerModelReady` | async | sí |
| `NER_PAGE_FINISHED` | al finalizar una página | `NerPageFinished` | async | sí |
| `NER_FINISHED` | al finalizar todas las páginas | `NerFinished` | async | sí |
| `ENTITY_FOUND` | por cada ocurrencia detectada | `EntityFound` con `occurrence.source = "ner"` | async | sí |

Canal: `EventChannel.Ner`.

**Dónde se emite cada uno (ADR-046 §1/§4/§6)**: los seis se emiten **siempre en host** (ADR-013 §6), desde la clase `NerEngine`; el kernel del worker no emite ningún evento de dominio ni tiene bus puente. `NER_MODEL_LOADING`/`NER_MODEL_READY` se derivan de los reportes `PROGRESS` del kernel (`NerKernelProgress`, `03_Data_Model.md` §18): `phase: "model-loading"` → un `NER_MODEL_LOADING` con `progress`; `phase: "model-ready"` → `NER_MODEL_READY` **una sola vez por ciclo de carga** (hasta ADR-166 era «por instancia del motor»; desde ADR-167 §3 **cualquier** baja del pool reinicia `modelWarm` —la del temporizador incluida—, así que toda recarga posterior vuelve a emitir `LOADING` y `READY`) (con `nerPoolSize: 2`, el segundo worker carga su propio modelo y reporta un `model-ready` que no es un cambio de estado observable); `phase: "model-load-retry"` no es un evento: es un `logger.warn` con el mensaje de `NerModelLoadFailedError`. Orden garantizado por construcción: `NER_MODEL_READY` precede al primer `ENTITY_FOUND` porque ambos salen del mismo hilo host, en la misma ruta de código.

---

## 8. Eventos que consume

No consume eventos.

---

## 9. Entradas

```ts
NerPageInput {
  documentId: string;
  pageIndex: number;
  text: string;        // Page.text normalizado
  words: ReadonlyArray<Word>;  // para mapear bbox
}
```

**Restricciones**:
- `text.length > 0`. Si `text === ""`, retorna con `occurrences = []` sin error.
- `words` debe estar ordenado por `bbox.y` asc, luego `bbox.x` asc (lo garantiza PDF Engine).
- `pageIndex >= 0`.
- **`fromHiddenLayer`** (ADR-245 §4): lo arma el Orchestrator, solo para una página con `Page.hiddenLayer`, con `text: hiddenLayer.text` y `words: hiddenLayer.words`. El motor no mira el `Document`: confía en el input, como con `Page.text`. Los dos inputs de una página van por separado, así que un dato no empieza en una fuente y termina en la otra.

---

## 10. Salidas

```ts
NerPageOutput {
  documentId: string;
  pageIndex: number;
  occurrences: ReadonlyArray<Occurrence>;
  durationMs: number;
}
```

Cada `Occurrence`:
- `source: DetectionSource.NER`
- `entityType ∈ {Person, Organization, Address, Date}` (mapeo de los labels `PER`/`ORG`/`LOC`/`DATE` del modelo, ADR-023 §2)
- `confidence ∈ [0,1]` (score del modelo)
- `bbox` mapeado desde las `Word` que cubren el span detectado. **Invariante de `bbox.rotation` (ADR-066 §6)**: la unión de bboxes construye un `BoundingBox` **nuevo**, así que `rotation` se propaga explícitamente y **solo si todas las palabras del span coinciden en el ángulo**; si discrepan queda **ausente** (≡ 0, `Contracts.md` §5). Sin esa propagación el campo se cae en silencio y el pintado rotado de ADR-066 §7 nunca se activa. Mismo defecto y mismo criterio que en `Regex_Engine.md` §10, del que esta función es adaptación (P-2 prohíbe importarla).
- `fragments?: ReadonlyArray<BoundingBox>` — **la descomposición por línea del span (ADR-074 §2)**, y acá pega más fuerte que en Regex: **el caso medido es de este motor**. Sobre la pericia real, `Diego Ramos Vargas` (`Person`) tiene `Diego` al final de un renglón y `Ramos Vargas,` al principio del siguiente, y la envolvente da **557,2 × 18,2 pt** — casi el ancho útil de la página, dos líneas de alto, todo tapado. El span se parte en corridas de la misma línea con `sharesVerticalBand` de `@anonly/shared` (§4) y se emite un rectángulo por corrida, en orden de lectura; con **una sola** corrida el campo queda **ausente** (≡ `[bbox]`) y la ocurrencia es idéntica a la previa. `bbox` sigue siendo la envolvente y no cambia de valor ni de usos. **El span rotado no se fragmenta** (ADR-074 §3): con `rotation` presente en alguna palabra, un run vertical daría un fragmento por palabra y su envolvente ya es apretada. Mismo criterio y misma función que `Regex_Engine.md` §10, de la que ésta es adaptación.
- `normalizedValue` lowercase, sin puntuación redundante
- `wordSpan: WordSpan` referenciando las `Word` que componen la entidad
- `fromHiddenLayer: true` si y solo si el input lo trae (ADR-245 §4). Su `wordSpan` apunta entonces a `hiddenLayer.words`, que son las `words` del input.

Las `Occurrence` también se emiten vía `ENTITY_FOUND` (incremental).

---

## 11. Errores posibles

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `NER_MODEL_MISSING` | `NerModelMissingError` | el modelo no está cacheado y no se pudo descargar | no | abortar NER, ofrecer descargar manual o desactivar NER |
| `NER_MODEL_LOAD_FAILED` | `NerModelLoadFailedError` | el modelo descargado no carga (corrupto, incompatible) | sí | re-descargar una vez, si persiste abortar |
| `NER_PAGE_FAILED` | `NerPageFailedError` | error de inferencia en una página | sí | reintentar 1 vez; si persiste, descartar ocurrencias NER de esa página (las Regex se mantienen) |
| `NER_TIMEOUT` | `NerTimeoutError` | timeout por página (default 20 s) | sí | reintentar 1 vez, luego `NER_PAGE_FAILED` |
| `ENGINE_NOT_INITIALIZED` | `EngineNotInitializedError` | `processPage` antes de `init` | no | bug del caller |
| `ENGINE_DISPOSED` | `EngineDisposedError` | `processPage` tras `dispose` | no | bug del caller |
| `INVALID_INPUT` | `InvalidInputError` | input null/undefined | no | bug del caller |

`retryable`: `NER_MODEL_LOAD_FAILED = true`, `NER_PAGE_FAILED = true`, `NER_TIMEOUT = true`. Resto `false`.

**Dónde se originan y cómo cruzan (ADR-046 §2/§4)**: `NER_MODEL_MISSING`, `NER_MODEL_LOAD_FAILED` y `NER_TIMEOUT` nacen en el **kernel** (es donde corren `pipeline()` y la inferencia). `NER_MODEL_LOAD_FAILED` no cruza como error: el kernel lo reporta como `phase: "model-load-retry"` y reintenta una vez (§13 caso 8), y el host lo registra como `warn` — sin puente `LOG` en el worker. Los otros dos cruzan como `FAILED` y el motor los re-instancia por `code` antes de aplicar su política de reintento: `NER_TIMEOUT` reintenta dentro del loop; `NER_MODEL_MISSING` aborta NER y se propaga tal cual (no se envuelve en `NerPageFailedError`), como cuando `ensureModelLoaded` corría fuera del loop. `NER_PAGE_FAILED`, `ENGINE_NOT_INITIALIZED`, `ENGINE_DISPOSED` e `INVALID_INPUT` son host-side puros.

---

## 12. Consideraciones de rendimiento

- Corre en `NerPool` (1–2 workers default), propiedad del propio motor desde ADR-046 §2/§7: la pool la construye el façade en `create-core.ts` y se inyecta por constructor; el Orchestrator ya no envuelve `processPages` en `pool.dispatch`. Un despacho por batch (`ceil(words / batchSize)` por página, típicamente 1–3 con el default de 256): el costo de mensajería es despreciable frente a la inferencia. **Desde ADR-088 §1 los batches se cortan además en cada cambio de `bbox.rotation`**, así que una página con runs rotados hace más despachos —uno por run, cada uno más corto— y una página sin texto rotado hace exactamente los mismos que antes.
- Costo: 5–15 s por página de texto denso.
- Memoria: 200–400 MB por worker (modelo + sesión de inferencia). **Desde ADR-167 esa memoria se suelta a los 15 s de inactividad del pool** (`nerIdleDisposeMs`), en vez de los 60 s de `idleDisposeMs` que siguen usando los demás pools (§6, §13 casos 28-31). T-8 midió ~390 MB liberados desde los 30 s de terminada la detección.
- **Modelo NO cacheado en Cache Storage** (~150–180 MB Q8 para mBERT, ADR-023). Lo estuvo hasta ADR-132 §7. Dos razones para apagarlo, y la segunda es la que manda:

  1. **No puede funcionar.** `Cache Storage` solo acepta esquemas `http(s)`, y el shell de escritorio sirve por `app://` (ADR-132 §2). Cada `put` falla con `Request scheme 'app' is unsupported`: la capa corre entera, falla en todos sus intentos y no guarda nada. Medido en el spike del 2026-09-04, con los pipelines de texto y de OCR completando igual.
  2. **No aportaría nada aunque funcionara.** Desde ADR-130 el modelo viaja **dentro del instalador**: es un archivo local. Guardar una copia en `Cache Storage` es copiar del disco al disco para después leer del disco.

  > **Si vuelve un cliente web o una PWA, esto tiene que volver a `true`.** Ahí la caché sí compraba algo: el origen propio era un *servidor*, y la copia local evitaba re-descargar ~180 MB en cada visita y habilitaba el modo offline — que es lo que describía la versión previa de esta línea. Sin ella, una web re-descarga el modelo en cada visita y nada avisa. La constante vive en `configureTransformersEnv()` (`src/worker/kernel.ts`), con la misma nota.
- Sin transferencia zero-copy de `text` (es string, se serializa normal).
- Paralelismo actual: el host procesa páginas y batches secuencialmente, por lo que los despachos usan un solo slot y el segundo worker de `NerPool` no se instancia en el flujo normal, aunque `nerPoolSize` sea 2. La prueba de dos workers se midió y se revirtió (`roadmap/rendimiento/Optimizacion_De_Rendimiento.md` §C). Dentro del worker activo, ONNX Runtime usa su build WASM multihilo cuando el entorno permite `SharedArrayBuffer`; ADR-130/132 verificaron esas condiciones en el escritorio. `numThreads` queda en selección automática del runtime y el número efectivo de hilos depende del entorno. Backpressure si `queue > 8`.
- Cancelación: checkpoints entre batches de inferencia (cada `batchSize` palabras — proxy de tokens, ADR-024 §2, o antes si cambia la orientación, ADR-088 §1: los bordes de corrida solo **agregan** checkpoints), en el **loop host-side** del motor, más el mensaje `CANCEL` del protocolo para el batch en vuelo (ADR-046 §3). SLA < 200 ms.
- Modelo reutilizado entre jobs del mismo worker (no se recarga por página): el kernel retiene su pipeline y solo lo re-crea si cambia `(modelId, dtype)`.
- **Evaluación opt-in de empaquetado (ADR-179)**: el control carga el asset ONNX Q8 fijado y el candidato carga el mismo grafo/pesos con datos externos y `use_external_data_format: 1`. El experimento no cambia el código, el modelo ni el presupuesto de producción. El arnés versionado bajo `tests/perf/` genera y verifica el candidato con la herramienta y los hashes de ADR-179 §2; construye ambos brazos desde la misma revisión, prueba primero `app://` + Chromium/WASM, compara las ocurrencias exactas y solo entonces mide carga, M1, M2, pico posterior a `Ready` y nivel sostenido mediante pares intercalados. El loader local probado en Node no sustituye ese gate. Una señal inconclusa o una diferencia de detección conserva el control. El default solo puede cambiar tras el informe y la enmienda de adopción de ADR-179.
- **Cuándo se carga el modelo, y por qué no antes**: la carga ocurre dentro del primer batch de NER, o sea después de que termina el OCR del documento. Adelantarla para solaparla con el OCR se midió en tres rondas intercaladas y se descartó: no dio una mejora estable de `import→Ready`, subió el pico de RSS 144–422 MB y retrasó el OCR (`roadmap/mediciones/ner/Precalentamiento_NER_Durante_OCR_Medicion.md` §7, anotado en ADR-154 §2 lever 3). Cargarlo al abrir la aplicación también está descartado: el pool libera el worker a los 60 s de inactividad (ADR-080), así que el modelo se descargaría antes de usarse en cualquier sesión donde el usuario tarde en importar, y mientras tanto ocupa los 200–400 MB de arriba sin documento abierto. El orden es OCR → NER a propósito, no por omisión.
- Si `deviceMemory < 4` GB, el Orchestrator serializa NER con OCR (no paralelos) para no exceder memoria.
- WebGPU: si está disponible y el modelo lo soporta, se puede usar como backend faster (v1.0+). MVP usa WASM.

---

## 13. Casos límite

1. **Texto vacío**: `occurrences = []` sin error.
2. **Texto sin entidades**: `occurrences = []`.
3. **Nombre compuesto (`Juan Pérez García`)**: el modelo debe detectar el span completo; el motor lo mapea a las `Word` correspondientes y produce una sola `Occurrence`.
4. **Múltiples entidades en la misma página**: una `Occurrence` por entidad detectada.
5. **Confidence baja (`< 0.7`)**: la `Occurrence` se emite con `confidence` real; Grouping la marca como conflicto `low_confidence`.
6. **Overlap con Regex (un DNI también matcheado como Organization por error del NER)**: Grouping resuelve con conflicto `disagree`; gana Regex (determinístico).
7. **Modelo no descargado (primera vez)**: `NER_STARTED` indica `modelLoading: true` (campo opcional de `NerStarted`, ADR-024 §1; omitido si el modelo ya está cacheado). `NER_MODEL_LOADING` reporta progreso. `NER_MODEL_READY` al final. La UI muestra "Descargando modelo NER…".
8. **Modelo corrupto en cache**: `NER_MODEL_LOAD_FAILED` → re-descargar → si persiste, `NER_MODEL_MISSING`.
9. **Worker crashea (OOM)**: pool reemplaza, reintenta el job.
10. **Cancelación a mitad de página**: aborta en < 200 ms, libera sesión temporal, responde `CANCELLED`. El modelo cargado no se descarta.
11. **NER desactivado en settings**: `init` no carga modelo, `processPage` retorna con `occurrences = []` sin error. Solo Regex detecta.
12. **WebGPU disponible pero deshabilitado por config**: usa WASM. Sin error.
13. **`processPage` tras `dispose`**: lanza `EngineDisposedError`.
14. **Texto en idioma no soportado por el modelo**: el modelo multilingüe lo maneja con menor precisión. No lanza error; `confidence` será más baja.
15. **Fecha escrita en palabras ("3 de mayo de 2024")**: el modelo la emite como `Date`. Si la misma fecha en formato numérico también la detecta Regex, la deduplicación no es responsabilidad de NER: Grouping resuelve por overlap (gana mayor `confidence`; Regex emite 1.0 y siempre gana). Ver ADR-023 §2.
16. **`wasmPaths` inyectado por config (ADR-039)**: `configureTransformersEnv()` asigna el valor recibido tal cual a `env.backends.onnx.wasm.wasmPaths` (string u objeto `{wasm?, mjs?}`) y no lo sobreescribe con el default. Ausente → default `/wasm/onnxruntime/` (comportamiento previo). Desde ADR-046 §5 esa función vive en el **kernel** (es donde se carga el modelo) y el valor viaja en `NerPagePayload.wasmPaths` — no en `INIT`, que `WorkerPool` todavía no transporta con la config real (gap conocido, compartido con Pdf/Render/Ocr). Semántica sin cambios; lo que cambia es dónde se verifica.
17. **Segundo worker del pool cargando su propio modelo**: cada worker carga el modelo en su primer job y reporta su propio `model-ready`. El motor emite `NER_MODEL_READY` **una sola vez por ciclo de carga** (el primero); los siguientes no producen evento. **Desde ADR-167 el ciclo se reabre con cualquier baja del pool** (§6): el pool la notifica por `onWorkersReleased`, el motor reinicia el flag, y la recarga siguiente vuelve a emitir el par `LOADING`/`READY`. Lo que este caso fija —que el segundo worker calentándose no emite— no cambia. **Desde ADR-135 `NER_MODEL_LOADING` se deduplica igual**: una vez que el modelo quedó listo para la instancia, la carga de un worker posterior no emite. La asimetría anterior dejaba el indicador de "Preparando el detector de nombres…" prendido para siempre — el `LOADING` tardío lo volvía a encender y el `READY` que lo habría apagado ya estaba deduplicado. ~~`NER_MODEL_LOADING` sí se emite por cada reporte de progreso recibido~~ (la segunda carga es rápida igual: sin `Cache Storage` desde ADR-132 §7, el modelo se lee del origen propio, que en el escritorio es un archivo local).
19. **Dos runs rotados de márgenes opuestos** (ADR-088 §1): el folio a 270° del margen izquierdo y el sello a 90° del derecho quedan contiguos en `Page.text` (ADR-067 §4), pero se clasifican en **batches distintos**: ninguna `Occurrence` puede abarcar palabras de los dos. Sin esa separación el modelo los lee como una oración y produce una entidad de media página que Grouping después descarta por solapamiento — el caso medido de §23a. Una página sin texto rotado produce los mismos batches que antes del ADR. **Consecuencia sobre §10**: la regla de ADR-066 §6 —si las palabras del span discrepan en el ángulo, `rotation` queda ausente— sigue vigente en `mapSpanToWords` como defensa en profundidad, pero ninguna ruta de `processPage` puede producir un span así; lo que se afirma en §14 es la garantía más fuerte que la reemplaza.
20. **Texto en caja alta** (ADR-088 §2): una corrida de dos o más palabras consecutivas sin minúsculas y sin punto-seguido-de-letra se clasifica en Title Case; el `value` del span sale con la **caja original**. `PERITO CARLOS LOPEZ` pasa de no detectarse a `Person` con 0,999. **No** se transforman, y es deliberado: `DNI 34.567.891` (el número no tiene letras, así que `DNI` queda sola y una palabra no es corrida) ni `S.A., CUIT` (`S.A.,` tiene punto seguido de letra, corta la corrida) — sin ese guard, medido, la organización del cuerpo caía de 0,995 a 0,792 de confianza. Una palabra cuya transformación cambiaría de longitud se deja intacta.
21. **Un `B-` sobre una continuación de wordpiece** (v1.3.1): el modelo etiqueta a veces `##presa` como `B-ORG` después de `Em`. No abre un span nuevo — un subword no puede empezar una entidad. Medido sobre `qa-tables-justified.pdf`: sin esta regla, `"Empresa S.A."` produce **dos** grupos espurios (`"Em"` y `"presa S.A"`), que es el hallazgo §23f del gate manual. Un `B-` que **no** es continuación sigue abriendo span: dos entidades pegadas siguen siendo dos.
22. **Un lote que excede el presupuesto de tokens del modelo** (v1.4.0, ADR-098): se parte en sub-lotes por límite de palabra antes de inferir, y los spans vuelven a coordenadas del lote. Sin esto, `truncation: true` descarta la cola **en silencio**: medido sobre `doc-026` del dataset de referencia, las dos entidades posteriores al corte de 512 tokens no las ve nadie (recall 1/3). El corte se busca con el tokenizer, no estimando por una razón promedio — la razón va de 1,42 en prosa a 6,12 en identificadores puros.
23. **El pipeline descarta los tokens `O`** (ADR-111 §1): `TokenClassificationPipeline._call` de @huggingface/transformers default a `ignore_labels: ['O']`. Medido: **21 tokens para una página de 1887 caracteres**, contra 466 pidiéndolos todos. `aggregateTokensToSpans` cierra el span abierto justo en esa rama (`flush()` ante un label no soportado) y `positionTokens` usa los `O` como anclas de su cursor; sin ellos, un `B-PER "D"` se ubicó **776 caracteres antes** de su posición real y nada cerró el span — una `Person` de **785 caracteres**, tres párrafos. El kernel pide `ignore_labels: []`. `aggregation_strategy` se deja en `"none"`: la agregación nativa no devuelve offsets de carácter, y sin offsets no hay bbox.
24. **Una continuación de wordpiece con etiqueta distinta a la del span abierto** (ADR-111 §2): lo **extiende**, no abre uno nuevo. Es la regla del caso 21 completa — un subword no empieza una entidad, ni con `B-` ni cambiando de tipo. Medido: `Florencio Varela` salía `Address "Floren"` + `Organization "cio Varela"`; `BENITEZ`, en cuatro entidades. Con `open === null` una continuación sí abre: ahí no hay nada que extender, y ese resto lo cubre el caso 25.
25. **Un span que empieza o termina a mitad de palabra** (ADR-111 §3): primero, dos spans del **mismo tipo** dentro de una **misma palabra** se fusionan (entre los dos no hay ningún carácter que no sea de palabra; la confianza es la del trozo más largo) — el caso `Ju` + `gado` que abre el `O` restituido por §1. Después, cada span se extiende hasta el borde de palabra (`\p{L}`/`\p{N}`) **sin pisar al vecino**: el inicio se topa contra el fin del anterior y el fin contra el inicio del siguiente, así que dos spans de **tipos distintos** en una misma palabra quedan separados. Una entidad tapa palabras enteras: `Echeve` tapado deja `rría` a la vista. El `value` se recorta de `chunkText` (el texto impreso, caso 20) y `normalizedValue` se recalcula. Sobre 8 documentos: 48 spans mal cortados → 0.
26. **La clave de agrupado no lleva diacríticos** (ADR-118): `normalizedValue` sale de `normalizeEntityValue` (`@anonly/shared`), **la misma función que usa la vía manual** — no de una copia local del kernel. `Muñíz`, `MUÑÍZ,` y `muñíz` dan `muniz`. El `value` conserva lo impreso, así que en pantalla el acento sigue estando. Costo aceptado: dos apellidos que difieren solo en un diacrítico (`Peña`/`Pena`) pasan a ser un grupo — el producto ya lo aceptaba para la vía manual y para el léxico de género (ADR-061 §2), y sobre un escaneo perder el acento en el OCR es más frecuente que la homonimia por acento.
18. **Error de inferencia originado en un worker remoto**: llega deserializado (instancia genérica con el `code` correcto, `Contracts.md` §4). El motor lo re-instancia por `code` antes de decidir: `NER_TIMEOUT` se reintenta igual que el local; `NER_MODEL_MISSING` aborta NER; cualquier otro corta el loop y produce `NerPageFailedError` para esa página. La política observable es idéntica con pool real y con fallback in-process (ADR-035).

27. **Una letra suelta pegada a una barra es del separador** (ADR-123): un span que termina en un token de **una** letra y tiene una `/` inmediatamente después pierde esa letra — `BARTOLOME ARTURO S` sobre `"SUAREZ, BARTOLOME ARTURO S/ RECURSO DE"` queda en `BARTOLOME ARTURO`, con la clave del nombre. Las **dos** condiciones son necesarias: sin exigir la barra se pierde una inicial legítima (`Juan P. García` → `Juan P`, que se conserva porque lo que sigue es un punto); sin exigir que la letra sea un token suelto, de `Quilmes/ La Plata` saldría `Quilme`. Corre **después** del encaje de bordes del caso 25, y el motivo no es que el ensanche pueda devolver la letra —no puede: tras el recorte el borde cae sobre un espacio—, sino que **la letra es ambigua hasta que la palabra está completa**. `Documento IPS/ 12` tiene la misma forma que la carátula, pero ahí la `S` es la cola de `IPS`: con la palabra armada, el carácter anterior es una `P` y no un espacio, y el recorte se abstiene. Corriendo antes, vería un span de una sola letra y borraría `IPS` entero. El encaje tampoco resuelve el caso de la carátula por su cuenta: `/` no es carácter de palabra, así que para él la `S` ya está completa. Un span que se queda sin letras ni dígitos (el modelo etiquetó la `S` sola) **no se emite**.

28. **El pool libera por inactividad** (ADR-167 §2-§3): tras `nerIdleDisposeMs` sin trabajo, el temporizador del pool termina sus `WorkerLike` y notifica a los suscriptos de `onWorkersReleased`. El motor reinicia `modelWarm`: `isModelReady()` vuelve a `false` y `NerStarted.modelLoading` lo refleja, porque el flag host-side describe si hay un kernel con el modelo cargado y ya no lo hay. No es `dispose()`: el motor sigue usable y el próximo `processPage` reconstruye el worker perezoso. `getModelId()` sigue saliendo de la config. El pool de NER usa `nerIdleDisposeMs`, **no** `idleDisposeMs` (ADR-167 §5.2).
29. **El temporizador vence con el pool NO ocioso** (ADR-167 §5.4): no hay baja ni notificación. La guarda de `WorkerPool.releaseIdleWorkers()` (ADR-080) nunca termina un worker con un job en vuelo —`terminate()` no dispara `error` y esa promesa quedaría colgada para siempre— y devuelve `false`. **Y `modelWarm` NO se reinicia**: el worker sigue vivo con el pipeline cargado, y el kernel hace early-return sin reportar `model-loading`/`model-ready` sobre un modelo que ya tiene, así que reiniciar el flag lo dejaría en `false` para siempre, con `isModelReady()` y `NerStarted.modelLoading` mintiendo (el hallazgo de ADR-166 §1bis, que sigue vigente). En la práctica el temporizador se cancela al entrar un job y se rearma al quedar ocioso, así que este caso solo lo alcanza una carrera; la guarda es lo que lo vuelve inocuo.
30. **Carga después de una baja** (ADR-167 §3, §5.1): un reanálisis (`runReanalyzeNerOnFlow`, `runReanalyzeOcrFlow`) o un documento nuevo llegan con el pool ya liberado; el worker se reconstruye y el modelo se recarga — **~1-1,2 s**, costo declarado. Emite `NER_MODEL_LOADING` y `NER_MODEL_READY` otra vez, igual que la primera carga, que es lo que mantiene el indicador del cliente en hora. **Es el caso que antes de ADR-167 era mudo** cuando la baja venía del temporizador: medido con 20 s entre dos documentos, el modelo se recargaba en ~2 s sin `NER_MODEL_READY`. El test tiene que fallar contra el código de ADR-166, que solo reiniciaba el flag en la baja que pedía el propio motor.
31. **Carga antes de que venza `nerIdleDisposeMs`** (ADR-167 §5.3): un documento que llega mientras el pool todavía tiene su worker —el caso de quien procesa una tanda— **reusa el modelo**: sin recarga, sin `NER_MODEL_LOADING` ni `NER_MODEL_READY`. T-8 lo midió con ~1,3 s entre documentos: +8 ms contra el temporizador de 60 s, sin recarga en ninguna ronda.
32. **Candidato de datos externos** (ADR-179): solo el banco opt-in de `tests/perf/` sirve `model_quantized.onnx` + `model_quantized.onnx_data` y construye un brazo con `use_external_data_format: 1`. La carga ocurre por `app://` con Chromium/WASM y worker real. Antes de medir memoria debe producir `NER_MODEL_READY`, `Ready` y exactamente las mismas ocurrencias, scores y cajas que el brazo ONNX original, sobre el corpus sintético medido. Sidecar ausente, hash distinto, request a terceros, fallo de carga o salida distinta **rechazan el brazo**; no hay fallback silencioso a otro modelo ni cambio del asset normal. Node solo fue una prueba preliminar de compatibilidad. El caso cubre el efecto observable de la evaluación, no introduce un nuevo modo público de NER.
33. **Baja de un pool que despacha in-process** (enmienda de ADR-167, 2026-09-30): `createCore` sin factory para `ner` (o un `WorkerPool` real sin `workerFactory`). En los tests del motor, P-1 impide importar `WorkerPool` (vive en el façade): se usa un doble cuyo `dispatch` ejecuta `run()` en el mismo hilo con el kernel real, y la baja se notifica como lo hace el pool. Inferir una página, vencer `nerIdleDisposeMs` e inferir otra: la baja descarta el kernel in-process, la segunda página emite `NER_MODEL_LOADING`/`NER_MODEL_READY`, `isModelReady()` es `true` al terminar y el modelo se cargó dos veces. Con una baja que la guarda frena (pool no ocioso) no se descarta nada. La cadena real (`createCore` → `WorkerPool` sin factory → temporizador → guarda) se prueba en el façade, Orchestrator §14; el test del motor cubre el listener con un doble.
34. **Una dirección se extiende hasta la altura que la sigue** (ADR-212). Paso posterior al modelo, en el host del motor, sobre el **texto completo de la página** y antes de mapear el span a palabras. Aplica solo a spans de `Address`.
    - **Número candidato.** Inmediatamente después del fin del span: uno o dos caracteres de espacio en blanco; opcionalmente un conector (`N°`, `Nº`, `No.`, `nro` o `nro.`, `número` o `numero`, `al`; sin distinguir mayúsculas) seguido de cero a dos espacios; y de uno a cinco dígitos. Después de los dígitos no puede venir otro dígito, una barra, ni un punto, una coma o un guion seguidos de un dígito. «Guion» es cualquiera de `-`, `‐` (U+2010), `‑` (U+2011), `–` (U+2013) y `—` (U+2014): un rango no es una altura. Si no hay número candidato, el span no cambia.
    - **Se extiende siempre.** Si hay número candidato, el span se extiende hasta su último dígito. No se mira el contexto ni el valor del número: uno con forma de año se suma igual, y «en Rosario 2019» da `Rosario 2019` (ADR-212 punto 3). No hay lista de palabras ni ventanas.
    - **Idempotencia**: si el span ya termina en dígitos, no se busca número.
    - **No cruza a otro ángulo** (precisado el 2026-10-07, tras la consulta del implementador; es el caso 19 aplicado acá): si alguna `Word` del tramo que se agregaría —conector y dígitos— tiene una `bbox.rotation` distinta de la de la última `Word` del span (ausente ≡ 0), el span no se extiende. Los runs rotados van al final de `Page.text` (ADR-067 §4) y un folio suele ser un número: sin esta guarda, una dirección al final del texto horizontal absorbería el folio del margen. La guarda vive en el enganche, donde están las `Word`, no en la función pura de texto.
    - **Salida**: una sola ocurrencia. `value` es el texto de la página del span extendido, conector incluido. `normalizedValue` se recalcula sobre ese valor con la misma normalización que usa el motor para sus ocurrencias. `bbox`, `fragments`, `rotation` y `wordSpan` salen de las palabras del span extendido, por el camino de siempre. `confidence` es la del span del modelo.
    - Los spans de otros tipos no se tocan, y un número que no cumple la forma no extiende nada.

35. **Baja explícita con el pool ocioso** (ADR-231): `releaseIdleWorkers()` sin ningún `processPage`/`processPages` en curso llama una vez a `NerJobPool.releaseIdleWorkers()`. Si la baja es efectiva, el pool notifica a `onWorkersReleased` y el listener de ADR-167 §3 reinicia `modelWarm` (y descarta el kernel in-process si estaba cargado, caso 33). La página siguiente recarga el modelo y emite `NER_MODEL_LOADING`/`NER_MODEL_READY`. El motor sigue usable: no es `dispose()`.
36. **Baja explícita con trabajo en curso** (ADR-231): mientras haya un `processPage` o `processPages` sin resolver, `releaseIdleWorkers()` no llama al pool ni cambia `modelWarm`. Un job en vuelo nunca se interrumpe. Los contadores se decrementan en un `finally`, también si la página falla o se cancela.
37. **Baja explícita sin pool inyectado** (ADR-231): con `IMMEDIATE_POOL`, `releaseIdleWorkers()` del puerto devuelve `false` y no notifica; el motor no cambia de estado.
38. **Un input con `fromHiddenLayer`** (ADR-245 §4): cada ocurrencia sale con `fromHiddenLayer: true` y su `wordSpan` apunta a las `words` del input. No se emite `NER_PAGE_FINISHED` por ese input; sí sus `ENTITY_FOUND`.
39. **Los dos inputs de una página**: `processPages` con el de `Page.text` y el de la capa da las ocurrencias de cada uno por separado, un solo `NER_PAGE_FINISHED` para la página y un solo `NER_FINISHED` al final. Sin inputs con la marca, la salida es la de la v1.13.0.
40. **La pausa del análisis** (ADR-255): con `ctx.waitForResume`, se espera antes de cada lote de inferencia, fuera de su plazo. El lote ya enviado termina.
41. **Un nombre confirmado se busca en todo el documento** (ADR-276 §1): con «Hugo Molina» confirmado en la página 2, «MOLINA, HUGO» y «Molina Hugo» de la página 1 salen como `Person`, con su `normalizedValue` y su confianza. «Molina» solo, «Hugo R. Molina», «Molina. Hugo» y «hugo molina» en minúscula, no. «Dr. Hugo Molina» confirmado busca «Hugo Molina»; «Juan del Valle» y «Hugo R. Molina» confirmados se encuentran escritos así, y «Molina, Hugo, Raúl» no. Lo ya cubierto no se repite. Un nombre partido entre dos renglones lleva `fragments`.
42. **Un span que cruza un fin de oración** (ADR-276 §2): «Córdoba. Dirección» da «Córdoba» y «Dirección», y la segunda se descarta por el caso 43. «Dr. Paz», «Avda. Mitre 10», «Cdor. Juan Paz», «Hosp. Italiano» y «Sur S.A. Rosario» no se parten.
43. **Un tratamiento o un rótulo solo** (ADR-276 §3): «Sr», «Dra.», «D.N.I.», «Cdor.», «D» y «.» no emiten. «Sr. Paz», «J. P.» y «M. A. G.» sí.
45. **Un apellido suelto con una pista** (ADR-276 §1): con «Hugo Molina» confirmado, «Sr. Molina», «la testigo Molina» y «MOLINA» solo en su renglón salen como `Person` con confianza 0,5. «Finca Molina», «Barrio Molina», «Sr. Molina Campos» y «Elena Molina» no. «LEDESMA BUSTOS» en un renglón, los dos confirmados, da dos.
44. **El repaso y la cancelación**: si la señal se aborta durante el repaso, `processPages` lanza `CancelledError` sin `NER_FINISHED`. Con el NER apagado no hay repaso. La capa invisible se repasa aparte, con su marca.

---

## 14. Casos de prueba

**Tests de sobre, obligatorios (ADR-055 §5)** — son los que no existían y por los que el bug de la nota v1.2.1 pasó los 911 tests, los 203 de contrato y los 12 escenarios E2E. Los fakes de pool preexistentes **ejecutan `run()`**, o sea el camino in-process: ninguno cruza la frontera del worker.

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `no emite NER_MODEL_LOADING una vez que el modelo ya está listo (ADR-135)` | `unit.test.ts` | edge | ADR-135: pool de dos workers, el segundo reporta su carga después del `model-ready` del primero. Sin la dedup, el indicador de "Preparando el detector de nombres…" quedaba prendido para siempre |
| `address span extends over a following street number` | `unit.test.ts` | unit | caso 34, ADR-212: «Maipú 1434» sale como una sola ocurrencia `Address`, con y sin «domicilio» en la oración |
| `address span takes a year-like number without any address cue` | `edge.test.ts` | edge | caso 34, ADR-212 punto 3: «en Rosario 2019» sale `Rosario 2019` en una página sin ninguna palabra de dirección; 1899, 1900, 1950, 2099 y 2100 se suman igual |
| `address number accepts the N°, nro, número and al connectors` | `edge.test.ts` | edge | caso 34: cada conector, con y sin espacio; un conector sin dígitos después no extiende |
| `address number stops at dates, decimals and ranges` | `edge.test.ts` | edge | caso 34: dígitos seguidos de otro dígito, de una barra, o de punto, coma o guion con dígito no son una altura; seis dígitos tampoco |
| `address extension does not cross into a word of a different rotation` | `edge.test.ts` | edge | caso 34 + caso 19: una dirección que termina el texto horizontal, seguida en `Page.text` por un número de un run rotado, queda sin extender y sin caja envolvente; con el mismo ángulo sí se extiende |
| `address extension is idempotent and leaves other entity types untouched` | `unit.test.ts` | unit | caso 34: un span que ya termina en dígitos no cambia; `Person` y `Organization` seguidas de un número no se extienden |
| `extended address maps value, normalized value and geometry to street and number` | `contract.test.ts` | contract | caso 34: `value` del texto de la página con conector, `normalizedValue` recalculado, `bbox`/`wordSpan` abarcando la palabra del número, `confidence` del modelo, una sola `ENTITY_FOUND` |
| `an in-process pool release unloads the model and the next page reloads it` | `unit.test.ts` | unit | caso 33 (enmienda de ADR-167): doble de pool que ejecuta `run()` en el mismo hilo con el kernel real (P-1 impide importar `WorkerPool`); control que falla contra `768e5d3`. La cadena real la cubre Orchestrator §14 |
| `releaseIdleWorkers with an idle pool releases its workers and the next page reloads the model (ADR-231)` | `unit.test.ts` | unit | caso 35: doble de pool que registra la llamada y notifica `onWorkersReleased`; la página siguiente emite `NER_MODEL_LOADING` y `NER_MODEL_READY` |
| `releaseIdleWorkers does nothing while a page is in flight (ADR-231)` | `edge.test.ts` | edge | caso 36: con un `processPage` pendiente, el pool no recibe la llamada; al resolver (también con fallo), una llamada posterior sí llega |
| `releaseIdleWorkers without an injected pool is a no-op (ADR-231)` | `edge.test.ts` | edge | caso 37: sin pool, el motor queda en el mismo estado y la página siguiente no recarga el modelo |
| `NerEngine exposes releaseIdleWorkers and its pool port declares it (ADR-231)` | `contract.test.ts` | contract | §6: el método existe, devuelve `undefined`, y el puerto exige `releaseIdleWorkers(): boolean` |
| `apaga Cache Storage: el target es escritorio y el modelo es local (ADR-132 §7)` | `kernel.test.ts` | unit | ADR-132 §7: `env.useBrowserCache = false`, con `allowRemoteModels`/`allowLocalModels` sin cambios |
| `decodes the remote envelope { spans } from NerWorker` | `unit.test.ts` | unit | pool fake que **ignora `run()`** y resuelve exactamente lo que postea `worker/entry.ts`; se emiten `ENTITY_FOUND × N` y `NER_PAGE_FINISHED` con `occurrenceCount > 0` |
| `decodes the in-process bare array identically` | `unit.test.ts` | unit | mismo fake resolviendo `[...]`; resultado idéntico al de arriba (paridad remoto/in-process) |
| `throws on an unrecognized dispatch result` | `edge.test.ts` | edge | el fake resuelve `{}` / `null` / un string → `InvalidInputError`, y el error **no** se traga silenciosamente aguas arriba |

Verificación del propio test: revirtiendo el decoder, el primero de los tres tiene que fallar. Si no falla, no está probando lo que dice.

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `emits NER_STARTED before pages` | `contract.test.ts` | contract | invariante |
| `emits NER_MODEL_READY before first ENTITY_FOUND` | `contract.test.ts` | contract | invariante |
| `emits ENTITY_FOUND per occurrence` | `contract.test.ts` | contract | invariante |
| `emits NER_FINISHED after all pages` | `contract.test.ts` | contract | invariante |
| `occurrence.source === "ner"` | `contract.test.ts` | contract | invariante |
| `occurrence.entityType ∈ {Person, Organization, Address, Date}` | `contract.test.ts` | contract | invariante |
| `confidence ∈ [0,1]` | `unit.test.ts` | unit | rango |
| `bbox mapped correctly to words` | `unit.test.ts` | unit | mapping |
| `propagates rotation when every word of the entity agrees on the angle` | `unit.test.ts` | unit | ADR-066 §6: `mapSpanToWords` arma un bbox nuevo y el campo se caía en silencio |
| `omits rotation when the words of the entity disagree on the angle` | `unit.test.ts` | unit | ADR-066 §6: la envolvente de dos avances no tiene ángulo que la describa |
| `leaves rotation absent for horizontal text` | `unit.test.ts` | unit | ADR-066 §6: no regresión (ausente ≡ 0) |
| **`an entity split across two lines emits one occurrence with two fragments`** | `unit.test.ts` | unit | ADR-074 §2 — **el test que define el ADR** de este lado, y el motor donde se midió: `Diego` / `Ramos Vargas` en renglones distintos |
| `a single-line entity carries no fragments and its bbox is unchanged` | `unit.test.ts` | unit | ADR-074 §1 — **no-regresión** del caso normal |
| `three lines produce three fragments in reading order` | `unit.test.ts` | unit | ADR-074 §2 |
| `a rotated entity carries no fragments and keeps its rotation` | `unit.test.ts` | unit | ADR-074 §3 — la interacción con las tres filas de arriba |
| `bbox is the exact envelope of fragments, which never overlap` | `contract.test.ts` | contract | ADR-074 §1 — el invariante que aserta que fragmentar no puede filtrar nada |
| `empty text returns empty occurrences` | `edge.test.ts` | edge | caso 1 |
| `text without entities returns empty` | `edge.test.ts` | edge | caso 2 |
| `multi-word name produces single occurrence` | `edge.test.ts` | edge | caso 3 |
| `low confidence still emitted with real value` | `edge.test.ts` | edge | caso 5 |
| `model loading progress reported` | `edge.test.ts` | edge | caso 7 |
| `corrupt model triggers re-download` | `edge.test.ts` | edge | caso 8 |
| `OOM worker replaced and retried` | `stress.test.ts` (en `tests/stress/`) | stress | caso 9 |
| `cancel within 200ms` | `cancel.test.ts` | cancel | caso 10 |
| `a paused analysis waits before the next batch and the sent one ends (ADR-255)` | `edge.test.ts` | edge | caso 40 |
| `disabled NER returns empty occurrences without loading model` | `edge.test.ts` | edge | caso 11 |
| `written-out date mapped to Date` | `edge.test.ts` | edge | caso 15 |
| `throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 13 |
| `injected wasmPaths applied verbatim, not overridden by default` | `edge.test.ts` | edge | caso 16 (ADR-039; cubre string y objeto; desde ADR-046 se verifica en el kernel) |
| `absent wasmPaths falls back to /wasm/onnxruntime/` | `edge.test.ts` | edge | caso 16 (ADR-039) |
| `kernel spans match the in-process path on the shared fixture` | `worker/__tests__/kernel.test.ts` | unit | ADR-046 §1 |
| `kernel reports model-loading progress then model-ready` | `worker/__tests__/kernel.test.ts` | unit | ADR-046 §4 |
| `kernel retries model load once, reports model-load-retry, then throws NerModelMissingError` | `worker/__tests__/kernel.test.ts` | unit | ADR-046 §4 (caso 8) |
| `entry-point rejects a jobType other than ner-page` | `worker/__tests__/entry.test.ts` | unit | ADR-046 §Validación |
| `entry-point CANCEL aborts the in-flight batch and answers CANCELLED` | `worker/__tests__/entry.test.ts` | unit | caso 10 |
| `every dispatch uses maxRetriesOverride: 0` | `contract.test.ts` | contract | ADR-046 §2 |
| `same six events, payloads and order with and without injected pool` | `contract.test.ts` | contract | fallback ADR-035 |
| `NER_MODEL_READY emitted once per instance across several model-ready reports` | `unit.test.ts` | unit | caso 17 |
| `deserialized NER_TIMEOUT is retried; deserialized NER_MODEL_MISSING aborts` | `unit.test.ts` | unit | caso 18 |
| `never puts words that disagree on the angle in the same occurrence` | `unit.test.ts` | unit | caso 19 — **reemplaza** a `omits rotation when the words of the entity disagree on the angle`: con el batch por corrida esa situación ya no se puede producir |
| `a page with no rotated text produces the same chunks as before ADR-088` | `unit.test.ts` | unit | caso 19 — la no regresión de §1; sin esto el corte por corrida puede cambiar el batching de todo documento sin que nadie lo note |
| `a 90° run and a 270° run never share a batch` | `unit.test.ts` | unit | caso 19 |
| `a rotated run longer than batchSize is still split by batchSize` | `unit.test.ts` | unit | caso 19 — el corte por corrida agrega bordes, no los saca |
| `chunk offsets still point at the same slice of Page.text` | `unit.test.ts` | unit | caso 19 — el invariante que hace que los offsets de los spans sigan siendo absolutos |
| `does not let a wordpiece continuation tagged B- split an entity in two` | `worker/__tests__/kernel.test.ts` | unit | caso 21 — los tokens son los medidos sobre `qa-tables-justified.pdf` |
| `still opens a new span on a B- that is not a continuation` | `worker/__tests__/kernel.test.ts` | unit | caso 21 — la no regresión: dos entidades pegadas siguen siendo dos |
| `asks the pipeline for every token, O included` | `worker/__tests__/kernel.test.ts` | unit | caso 23 — el default `ignore_labels: ['O']` de la librería es lo que rompe a los dos consumidores |
| `closes a span on an unlabelled token instead of swallowing the text between two entities` | `worker/__tests__/kernel.test.ts` | unit | caso 23 — el doble **filtra como la librería**, así que este test falla si el kernel deja de pedir todos los tokens |
| `positions a short token at its real offset, not at the first match in the chunk` | `worker/__tests__/kernel.test.ts` | unit | caso 23 — el caso `D'Amoroso` medido, reducido |
| `extends the open span when a continuation carries a different label` | `worker/__tests__/kernel.test.ts` | unit | caso 24 — `Florencio Varela` medido sobre el fallo escaneado |
| `still starts a new span when a NON-continuation changes label` | `worker/__tests__/kernel.test.ts` | unit | caso 24 — la no regresión: la regla es sobre subwords, no sobre cambios de tipo |
| `extends a span that starts mid-word up to the start of the word` | `worker/__tests__/kernel.test.ts` | unit | caso 25 |
| `does not invade the neighbouring span when both fall inside the same word` | `worker/__tests__/kernel.test.ts` | unit | caso 25 — el clamp; sin él quedan dos entidades idénticas superpuestas |
| `merges two spans of the same type that fall inside the same word` | `worker/__tests__/kernel.test.ts` | unit | caso 25 — `Juzgado` partido por un `O` a mitad de palabra, medido sobre un oficio real |
| `does not merge two spans of the same type separated by a space` | `worker/__tests__/kernel.test.ts` | unit | caso 25 — la no regresión de la fusión: dos palabras pueden ser dos entidades |
| `leaves a span already aligned to word boundaries untouched` | `worker/__tests__/kernel.test.ts` | unit | caso 25 — §3 es no-op en el caso común |
| `recomputes normalizedValue when the span grows` | `worker/__tests__/kernel.test.ts` | unit | caso 25 — `normalizedValue` es función de `value`; dejarlo viejo son dos campos que se contradicen |
| `drops a trailing single letter that belongs to a caption separator` | `worker/__tests__/kernel.test.ts` | unit | caso 27 (ADR-123) — el caso real del encabezado escaneado; la aserción sobre `normalizedValue` es la que evita el grupo espurio |
| `keeps a real initial, which is followed by a dot and not by a slash` | `worker/__tests__/kernel.test.ts` | unit | caso 27 — la mitad de la condición que mira la barra |
| `does not touch a span that ends before a slash without a lone letter` | `worker/__tests__/kernel.test.ts` | unit | caso 27 — la otra mitad: sin ella, `Quilmes/` → `Quilme` |
| `drops the span entirely when the separator letter was all of it` | `worker/__tests__/kernel.test.ts` | unit | caso 27 — un span sin letras no nombra a nadie |
| `runs after the boundary snap, so a word tail is not mistaken for a separator` | `worker/__tests__/kernel.test.ts` | unit | caso 27 — **el único test que fija el ORDEN**: con el recorte antes del encaje, `Documento IPS/ 12` pierde la entidad `IPS` entera |
| `strips diacritics so the key matches what the manual path produces` | `worker/__tests__/kernel.test.ts` | unit | caso 26 (ADR-118) — `muñíz`/`muniz` daban 0,600 y se partían |
| `produces a span whose normalizedValue has no diacritics but whose value keeps them` | `worker/__tests__/kernel.test.ts` | unit | caso 26 (ADR-118) — la distinción que hace que la UI no cambie |
| `an all-caps run is classified in Title Case and keeps its original casing in value` | `worker/__tests__/kernel.test.ts` | unit | caso 20 |
| `"S.A., CUIT" and "DNI 34.567.891" are never transformed` | `worker/__tests__/kernel.test.ts` | unit | caso 20 — el guard de acrónimos y el mínimo de dos palabras |
| `text without any all-caps run is classified verbatim` | `worker/__tests__/kernel.test.ts` | unit | caso 20 — la no regresión de §2 |
| `a word whose case mapping changes length is left intact` | `worker/__tests__/kernel.test.ts` | edge | caso 20 |
| `recall ≥ 85% on reference dataset` | `perf.test.ts` (en `tests/perf/`) | perf | gate de v1.0 |
| `precision ≥ 90% on reference dataset` | `perf.test.ts` | perf | gate de v1.0 |
| `snapshot of occurrences for text-10p.pdf stable` | `snapshot.test.ts` | snapshot | fixture |
| `external-data converter rejects a wrong source hash and reproduces both output hashes` | `tests/perf/support/` | unit/integration | ADR-179 §2: convierte el modelo fijado, comprueba 352 inicializadores y 1516 nodos; dos ejecuciones idénticas |
| `external-data arm loads through app:// with the real NER worker and no third-party requests` | `tests/perf/` | integration opt-in | caso 32, ADR-179 §4: falta de sidecar o de `NER_MODEL_READY` aborta antes de medir |
| `external-data arm matches exact NER occurrences on the measured synthetic corpus` | `tests/perf/` | quality opt-in | caso 32, ADR-179 §4: página, tipo, valor, normalizado, confidence y geometría; cero diferencias por entidad |
| `packaging A/B alternates order and reports paired time, M1, M2 and post-Ready peak` | `tests/perf/` | perf opt-in | ADR-179 §5: mínimo tres pares, mismo fixture y controles de instrumento; la ausencia de observación se reporta como tal |
| `a hidden layer input marks its occurrences and emits no NER_PAGE_FINISHED` | `contract.test.ts` | contract | caso 38 (ADR-245 §4) |
| `a page with a hidden layer input emits one NER_PAGE_FINISHED` | `unit.test.ts` | unit | caso 39 |
| `a confirmed full name is found everywhere, also surname first` | `unit.test.ts` | unit | caso 41 (ADR-276 §1) |
| `a partial, lowercase or interrupted name is not found by the final pass` | `unit.test.ts` | unit | caso 41 |
| `the final pass does not repeat what the model already covered` | `unit.test.ts` | unit | caso 41 |
| `a span that crosses a sentence end is split` | `unit.test.ts` | unit | caso 42 (ADR-276 §2) |
| `a lone title or label is not an entity` | `unit.test.ts` | unit | caso 43 (ADR-276 §3) |
| `a lone surname is doubted only with a cue` | `unit.test.ts` | unit | caso 45 (ADR-276 §1) |
| `the final pass honours cancellation and the hidden layer` | `edge.test.ts` | edge | caso 44 |

Fixtures: `tests/fixtures/text-10p.pdf` con nombres/organizaciones/direcciones/fechas conocidos (fechas tanto numéricas como escritas en palabras), dataset de referencia para recall/precision.

---

## 14.1. Limitaciones medidas del modelo

> Medidas el 2026-08-27 con el **modelo real** (`Xenova/bert-base-multilingual-cased-ner-hrl`, q8) corriendo en Chromium sobre el dataset de referencia, vía `pnpm test:measure` (`tests/measure/`). Son del **modelo**, no del código: no se arreglan con un cambio de motor, y esta sección existe para que no se vuelvan a diagnosticar como un defecto de implementación.

### Direcciones: reconoce ciudades, se pierde domicilios

El concepto de `ADDRESS` del modelo **no es el del dominio**. Sobre `"con domicilio en Rivadavia 4820"` devuelve `B-LOC:Riva I-LOC:##da I-LOC:##via` — la calle **sin el número**.

Medido sobre el dataset de referencia, las direcciones que **no** se cubren son todas de calle + número:

```
ADDRESS "Maipú 1434"       ADDRESS "Belgrano 5983"
ADDRESS "Pueyrredón 9741"  ADDRESS "Pueyrredón 2584"
```

Y en el otro sentido, el modelo emite topónimos que el ground truth no enumera —`"Buenos Aires"`, `"La Plata"`, `"Tucumán"`, `"Mar del Plata"`— que son correctos pero **no son un domicilio**.

Es la misma limitación vista desde los dos lados: el modelo resuelve **lugares**, y lo que el producto necesita tapar es un **domicilio postal**. Un domicilio anonimizado a medias —con el número a la vista— no cumple el propósito de censura.

> **Actualización del 2026-10-07 (ADR-212).** Se eligió la primera de las tres salidas de abajo: extender el span del modelo hasta el número contiguo, siempre. La limitación del modelo sigue siendo la misma; lo que cambia es que el motor la compensa. **Medido el 2026-10-07** (`roadmap/mediciones/ner/Altura_De_Direcciones_2026-10-07.md`): las cuatro direcciones de arriba quedan cubiertas con su valor entero y ninguna otra entidad de la línea de base cambia. Sobre 48 oraciones sintéticas con un domicilio, el modelo no marcó la calle en 9: ahí no hay nada que extender.

**Implicancia para el gate de v1.0** (`MVP.md` §5, recall de NER ≥ 85 %): el recall de `ADDRESS` no lo va a alcanzar con este modelo solo. Las salidas plausibles, ninguna decidida: extender el span del modelo hasta el número contiguo con una regla de post-proceso, cubrir el domicilio con un patrón de `regex-engine` (precedente: ADR-092, la carátula que el modelo veía por debajo del umbral y terminó siendo un patrón), o cambiar de modelo. **Ninguna de las tres está evaluada.**

### Ruido de bajo valor semántico

El modelo tipa como `ORGANIZATION` cosas que no lo son: la sigla `"DNI"` suelta, `"Estado"`, `"San Miguel"` (un lugar), y una vez el fragmento `"fono de contacto"` — que **arranca a mitad de palabra**, y ese sí puede ser un defecto de offsets del motor y no del modelo; no está diagnosticado.

También aparece `PERSON "I"`, una sola letra.

Nada de esto lo frena hoy el umbral de sugerencia de ADR-094 (`MIN_SUGGESTION_CONFIDENCE = 0.5`, que el propio ADR marca como **no medido**): en la corrida del dataset, las sugerencias dieron **0**. Ahora hay con qué calibrarlo.

---

## 15. Checklist de implementación

- [ ] 1. Crear paquete `packages/anonymization-core/ner-engine/`.
- [ ] 2. Definir `types.ts` con `NerPageInput`, `NerPageOutput` (`NerConfig` viene de `@anonly/shared`/Contracts.md §6; ADR-023).
- [ ] 3. Definir `errors.ts` con `NerModelMissingError`, `NerModelLoadFailedError`, `NerPageFailedError`, `NerTimeoutError`.
- [ ] 4. Implementar `ner.engine.ts` respetando `IEngine` y la firma pública de §6.
- [ ] 5. ~~Implementar `init` (crear `NerPool`, …)~~ **Superseded por ADR-046 §2**: el motor no crea su pool — la recibe por constructor (`new NerEngine(pool?)`); la carga del modelo Q8 vive en el kernel, perezosa en su primer job (el cache en Cache Storage se retiró en ADR-132 §7).
- [ ] 6. Implementar `processPage` con `AbortSignal`, checkpoints entre batches, emisión `ENTITY_FOUND` por ocurrencia, mapeo bbox (todo host-side desde ADR-046 §1).
- [ ] 7. Implementar `processPages` (ordena por prioridad visible, despacha al pool, backpressure).
- [ ] 8. Implementar `isModelReady`/`getModelId` para que la UI consulte estado.
- [ ] 9. Implementar `dispose` (libera sesión de ONNX y memoria temporal; NO descarga el modelo cacheado).
- [ ] 10. Cablear eventos emitidos contra `IEventBus`.
- [ ] 11. Escribir `contract.test.ts` con todos los tests contractuales.
- [ ] 12. Escribir `unit.test.ts` con cobertura ≥ 85%.
- [ ] 13. Escribir `edge.test.ts` con todos los casos límite.
- [ ] 14. Escribir `snapshot.test.ts` con occurrences de `text-10p.pdf`.
- [ ] 15. Ejecutar `pnpm lint && pnpm typecheck && pnpm test` verde.
- [ ] 16. Verificar `index.ts` exporta solo `NerEngine`, tipos, errores.
- [ ] 17. Verificar imports sin dependencias prohibidas (`grep -r 'react\|pdfjs\|pdf-lib\|tesseract' src/`).
- [ ] 18. Verificar test de cancelación < 200 ms.
- [ ] 19. ~~Validar integrity del modelo al cargar (hash de `assets.lock.json`, ver `08_Security_Model.md` §8.3 y ADR-018)~~ (retirado por ADR-187: no hay verificación de hash en runtime) y configurar Transformers.js/onnxruntime-web contra el origen propio (`env.localModelPath`, `env.wasm.wasmPaths`).

### PR15 — NerWorker (ADR-046)

- [ ] 20. Extraer a `src/worker/kernel.ts` la inferencia y todo lo acoplado a la librería: `configureTransformersEnv` (ADR-039/§5 del ADR), carga perezosa del pipeline con su política de dos intentos, `classifyWithTimeout`, `positionTokens` y `aggregateTokensToSpans`. Exporta `kernelClassify(payload, { timeoutMs, abortSignal, onProgress })` → `ReadonlyArray<NerKernelSpan>` y `kernelDispose()`. Sin bus, sin logger, sin cache: no emite eventos ni loguea (espejo de `ocr-engine/src/worker/kernel.ts`).
- [ ] 21. Escribir `src/worker/entry.ts` como kernel puro (espejo de `ocr-engine/src/worker/entry.ts`): `INIT`/`READY`, `RUN(ner-page)` → `COMPLETED { spans }`, `PROGRESS` con `NerKernelProgress` en `partial`, `CANCEL` por `signalId`, `DISPOSE`. `jobType` distinto de `ner-page` → `FAILED`. Agregar el subpath `"./worker"` al `package.json` del paquete.
- [ ] 22. Reescribir `ner.engine.ts` como clase host-side: puerto interno `NerJobPool` + `IMMEDIATE_POOL` + `constructor(pool?)`; despacho por batch con `maxRetriesOverride: 0` y `priority: 80`; normalización por `code` de `NER_TIMEOUT`/`NER_MODEL_MISSING` en el borde del puerto; traducción de `onProgress` a `NER_MODEL_LOADING`/`NER_MODEL_READY` (dedup por instancia) y a `logger.warn` para `model-load-retry`; flag `modelWarm` para `isModelReady()`/`NerStarted.modelLoading`; `dispose()` invoca `kernelDispose()` directo (no por el puerto).
- [ ] 23. Costuras ajenas sancionadas por ADR-046 §4/§7: `DispatchParams.onProgress` en `worker-pool.ts` (enrutar `PROGRESS` por `jobId` al job pendiente en vez de descartarlo); `create-core.ts` construye el `NerPool` (sin `onWorkerCreated`) e inyecta `new NerEngine(nerPool)` y lo dispone; `orchestrator.ts` deja de envolver `processPages` en `pools.getPool("ner").dispatch(...)` en `runDetectionStage` **y** en `runReanalyzeNerOnFlow`; wiring de la factory `ner` en la app (`apps/react-client`).
- [ ] 24. Tests nuevos de §14 (kernel, entry-point, contract del despacho, dedup de `NER_MODEL_READY`, normalización por `code`) + glob de cobertura de `worker/**` del paquete en `vitest.config.ts`. Gates completos verdes.
- [x] 25. (Hito 10.8 — ADR-066 §6) `mapSpanToWords`: propagar `bbox.rotation` a la `Occurrence`, solo si **todas** las palabras del span coinciden en el ángulo; si discrepan, ausente (§10). **No** tocar la geometría de la unión. Tres filas nuevas en §14. Espejo del item 19 de `Regex_Engine.md`.
- [x] 26. (Hito 10.9, PR 6 — ADR-074 §2/§3) `mapSpanToWords`: partir las `Word` del span en corridas de la misma línea con `sharesVerticalBand` de `@anonly/shared` (§4) y emitir un rectángulo por corrida en `Occurrence.fragments`; con una sola corrida, o con `rotation` presente, **no emitir el campo** (§10). **No** tocar `bbox`, `wordSpan` ni la propagación de `rotation` del item 25. Espejo exacto del item 20 de `Regex_Engine.md` — y es este motor el que produjo el caso medido. Cinco filas nuevas en §14.

- [ ] 27. (ADR-088 §1) `computeWordChunks`: cortar también en cada cambio de `bbox.rotation` entre palabras consecutivas (ausente ≡ `0`, `Contracts.md` §5), conservando `batchSize` como máximo **dentro** de cada corrida y el cálculo de offsets tal cual. **No** tocar el orden de lectura de `pdf-engine` ni la forma de `NerPagePayload`. Cuatro filas nuevas en §14, caso 19 de §13.
- [ ] 28. (ADR-088 §2) Kernel: transformar a Title Case las corridas en caja alta del texto del batch **solo para la inferencia**, posicionar los tokens contra el texto transformado y cortar los `value` de `NerKernelSpan` del texto **original**. La corrida son ≥2 palabras consecutivas con letras, sin minúsculas y sin `/\.\p{L}/u`; una palabra cuya transformación cambia de longitud se deja intacta. **No** tocar `aggregateTokensToSpans` ni la forma de `NerKernelSpan`. Cuatro filas nuevas en §14, caso 20 de §13.

- [x] 29. (ADR-111 §1) `classifyWithTimeout`: invocar el pipeline con `{ ignore_labels: [] }`. **No** pasar `aggregation_strategy` — la agregación nativa de la librería no devuelve offsets de carácter y sin offsets no hay bbox. El doble de los tests tiene que **filtrar como filtra la librería** (`mockPipelineHonouringIgnoreLabels`), o ningún test puede notar una regresión acá. Tres filas nuevas en §14, caso 23 de §13.
- [x] 30. (ADR-111 §2) `aggregateTokensToSpans`: una continuación de wordpiece con etiqueta distinta **extiende** el span abierto en vez de abrir uno nuevo (`open.label !== label && !token.isContinuation`). Con `open === null` sigue abriendo. **No** tocar la regla del `B-` de v1.3.1 ni el derivado del `label` crudo. Dos filas nuevas en §14, caso 24 de §13.
- [x] 31. (ADR-111 §3) `aggregateTokensToSpans`: pasar los spans por `snapSpansToWordBoundaries` antes de devolverlos. Primero `coalesceSpansInsideTheSameWord` (mismo `entityType` y nada entre medio que no sea carácter de palabra → un solo span, con la confianza del trozo más largo); después el inicio se extiende hacia atrás y el fin hacia adelante mientras el carácter contiguo sea `\p{L}`/`\p{N}`, con el inicio topado contra el fin del span anterior y el fin contra el inicio del siguiente. `value` se recorta de `chunkText` y `normalizedValue` se recalcula. **No** tocar la forma de `NerKernelSpan` ni el orden de los spans. Seis filas nuevas en §14, caso 25 de §13.

- [x] 32. (ADR-179 — punto 1 de recursos, opt-in) En `tests/perf/` y su soporte: fijar la herramienta offline y la conversión exacta de ADR-179 §2, verificar los tres hashes, crear los brazos A/B desde la misma revisión con un único parche de opción de carga, gatear carga real `app://`/Chromium/WASM y calidad exacta antes de medir, y ejecutar el A/B intercalado de ADR-179 §5. Entregar resultados crudos y resumen al planificador para el informe de medición. **No** cambiar `NerConfig`, `Contracts.md`, `assets.lock.json`, el asset normal ni el default del kernel durante esta evaluación. Informe: `roadmap/mediciones/ner/Empaquetado_NER_Medicion.md`; se conserva A por señal RSS insuficiente.
- [x] 34. (1.0.x, Confianza — **ADR-212**) Extensión de los spans de `Address` hasta la altura que los sigue, como función pura sobre el texto de la página, aplicada en el host antes de `mapSpanToWords`: número candidato con sus conectores y su frontera, extensión sin mirar el contexto ni si el número tiene forma de año, idempotencia, y `value`, `normalizedValue` y geometría del span extendido. Los siete tests de §14 con sus nombres exactos (incluida la guarda de ángulo). El código no conserva el criterio de año ni las listas de palabras de la v1.11.0. Cobertura del módulo ≥ 85 %.
- [x] 33. (Enmienda de ADR-167, 2026-09-30) El listener de `onWorkersReleased` descarta el kernel in-process si el motor lo cargó, y la siguiente carga in-process espera ese descarte. Caso 33.

- [x] 35. (1.1 — ADR-231) `releaseIdleWorkers(): void` en `NerEngine`, con contadores de `processPage`/`processPages` en curso como guarda (decrementados en `finally`), y `releaseIdleWorkers(): boolean` en `NerJobPool` e `IMMEDIATE_POOL` (este devuelve `false`). Reusar el listener de `onWorkersReleased`; no reiniciar `modelWarm` en otro lado. Tests de §14 con los nombres exactos. Casos 35-37.
- [x] 36. (1.2 — **ADR-245 §4**) `NerPageInput.fromHiddenLayer`: marcar las ocurrencias y no emitir `NER_PAGE_FINISHED` por ese input. El input lo arma el Orchestrator (`core/Orchestrator.md` §15 ítem 41). Casos 38-39 y sus filas de §14.

---

## Referencias

- `architecture/06_Pipeline.md` §7 (etapa 5, NER)
- `architecture/05_Worker_Architecture.md` §7.3 (NerWorker)
- `architecture/07_Performance_Strategy.md` §2.3 (carga de modelos)
- `architecture/08_Security_Model.md` §8.3 (integridad de modelos)
- `adr/ADR-006-NER-Local.md` (decisión de Transformers.js + ONNX)
- `adr/ADR-002-No-Backend.md` (NER local)
- `adr/ADR-046-NerEngine-Pool-Propia-Kernel-Puro.md` (reparto host/worker de PR15; espejo de ADR-043/ADR-045)
- `adr/ADR-067-Orden-De-Lectura-Por-Runs-Rotados.md` §4 (los runs contiguos al final de `Page.text` — la entrada que ADR-088 §1 corta por corrida)
- `adr/ADR-088-El-Texto-Que-Recibe-El-NER.md` §1 (batch por corrida rotada), §2 (Title Case solo para inferir)
- `adr/ADR-179-El-Empaquetado-De-NER-Se-Evalua-Sin-Cambiar-El-Modelo.md` (experimento de empaquetado del mismo ONNX, con gates antes de adoptar)
- `adr/ADR-212-La-Direccion-Incluye-La-Altura-Que-La-Sigue.md` (v1.11.0: extensión de `Address` hasta la altura)
- `adr/ADR-231-El-Modelo-De-NER-No-Espera-Cargado-Durante-El-OCR-Del-Documento-Siguiente.md` (v1.13.0: `releaseIdleWorkers()` al empezar el OCR)
