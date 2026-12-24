<!-- CONTEXT: scope=tests-perf | dependencias=adr/ADR-146-Son-Dos-Presupuestos-De-Memoria-No-Dos-Limites.md,adr/ADR-149-Un-Gate-Que-No-Ejecuta-Nada-Es-Rojo.md,adr/ADR-153-El-Gate-De-Tiempos-Se-Mide-Sobre-El-Producto.md,adr/ADR-159-La-Retencion-Se-Lee-Del-Heap-No-Del-RSS.md,roadmap/memoria/Optimizacion_De_Memoria_Plan.md,tests/e2e/README.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-185-Gates-De-Leak-Y-Stress-En-Electron.md,roadmap/ocr/Regiones_Pequenas_Investigacion_Plan.md,roadmap/mediciones/ocr/Regiones_Pequenas_2026-10-05.md | audiencia=humanos+IA | fase=12 (gates Leak/Stress de ADR-185 implementados; CI pendiente; investigación de regiones pequeñas opt-in) -->

# `tests/perf/` — tiempos y memoria sobre el producto real

Dos instrumentos, un mismo arnés (`tests/e2e/support/electronApp.ts`): `pipeline-timing.spec.ts` mide tiempos (H-07, ADR-149) y `memory.spec.ts` mide memoria M1/M2 (H-10, ADR-146). `memory-attribution.spec.ts` son corridas de atribución del exceso encontrado en P2 — no forman parte de la caracterización base.

## Validación de multidocumentos

`pnpm test:tab-validation` prepara los recursos, compila para pruebas y ejecuta
una cola de Electron con un solo proceso de pruebas, sin reintentos. Con el
build de pruebas ya actualizado se puede ejecutar directamente
`node --import tsx tests/perf/run-tab-validation.ts`. La salida por ejecución
queda bajo `.measure/tab-validation/`. El proceso falla si falla cualquier tanda.

- `tab-office-batch.spec.ts` alterna el orden de las dos modalidades por ronda
  (`ANONLY_OFFICE_ROUNDS`, 3 por defecto). Solo el ensayo de lote entrega
  `INIT` al worker, mantiene abierto el conversor y adelanta los dos DOCX
  siguientes. Se verifica si se abrió el host en cada conversión. Comprueba
  el texto de todas las páginas y la disponibilidad de la salida Word.
  `ANONLY_OFFICE_ARMS` elige las modalidades (`turn`, `first`, `batch`,
  `batch4`) y `ANONLY_OFFICE_SCENARIOS`, las colas (`uniforme`, `mixta`,
  `cortos`, `fotos`), separadas por comas. `ANONLY_OFFICE_RESULTS` es la
  carpeta de salida. La tanda completa con fotos lleva unos 26 minutos.
- `tab-office-state.spec.ts` no mide tiempos de la cola: comprueba que un
  lote dé los mismos PDF que cada Word solo, que un archivo roto o cancelado no
  afecte a los demás y que el conversor aguante `ANONLY_OFFICE_REPEATS`
  conversiones seguidas (40 por defecto). Se corre por archivo explícito.
- `tab-stress.spec.ts` reutiliza la ventana durante cinco tandas por defecto
  (`ANONLY_STRESS_CYCLES`). Revisa las salidas con texto, las ediciones, el
  orden de los eventos, los cierres, las URL y la memoria. El registro
  `seen` cuenta pestañas, documentos y buffers, en ese orden. `live` indica
  cuántas referencias siguen vivas tras la recolección. Un caso separado
  rasteriza seis páginas para verificar la pausa durante el OCR.
- `document-tabs.spec.ts` repite tres veces los escenarios de la interfaz
  existente, incluidos error, contraseña, exportación simultánea y Word.

Los documentos son sintéticos. Los perfiles de densidad están en
`support/tabPdf.ts`. La campaña de memoria por cantidad de pestañas sigue en
`pnpm test:tab-memory`.

## Qué corre `pnpm test:perf`

**Solo `tests/perf/pipeline-timing.spec.ts`** (decisión del humano, 2026-09-29; `07_Performance_Strategy.md` §11.4). Todo lo demás de este directorio son campañas y arneses de medición que se corren **por archivo explícito** —con sus `run-*.sh` o con `pnpm exec playwright test --config=playwright.perf.config.ts <archivo>`— y no forman parte del gate. Ningún `run-*.sh` invoca `pnpm test:perf`; si uno lo hiciera, su archivo se sumaría a `pipeline-timing.spec.ts` en vez de reemplazarlo.

`pipeline-timing.spec.ts` **siempre** exige que el pipeline llegue a `Ready` y que se haya medido un tiempo positivo, y reporta cada tiempo. Los umbrales (8 s nativo, 60 s escaneado y la primera fila de ADR-151 §3) se aplican **solo** con `ANONLY_PERF_ENFORCE_BUDGET=1`, antes de cada release y en el hardware de referencia; la decisión vive en `support/pipelineTiming.ts`, con test. En CI el job mide y reporta sin umbral.

## Memoria de las pestañas de la 1.3

En otra computadora, desde la raíz de la rama, instalá las dependencias
y ejecutá la campaña. El segundo comando prepara los modelos y el conversor,
compila el cliente de prueba y el shell, y corre las siete tandas en serie.

```sh
pnpm install --frozen-lockfile
pnpm test:tab-memory
```

Si ya tenés los assets y el build de Electron de pruebas actualizados
(`VITE_E2E=1` para el cliente), podés ejecutar la cola directamente.

```sh
node --import tsx tests/perf/run-tab-memory.ts
```

Cada caso abre una instancia nueva con el perfil Intermedio. El orden es
`dense`, `control`, `variable`, `long`, `word`, `image` y `scan`. El control
repite los PDF densos con todas las vistas activas en el motor. Para repetir
solo la comparación agregá `dense control` al comando. La variable
`ANONLY_TAB_LIMIT` admite 1, 3, 5, 10 o 20 y por defecto llega a 20.

Para validar la exportación durante otro análisis, ejecutá
`node --import tsx tests/perf/run-tab-memory.ts overlap`. Este caso optativo
también se puede agregar al final de una lista de casos. Siempre usa dos
documentos y conserva la campaña original de siete casos para compararla
entre equipos. Empieza a exportar el PDF de cinco páginas cuando el OCR ya
procesó una página del escaneo de veinte. Verifica los id, el nombre y el
número de páginas del PDF descargado, y el cierre sin URL vivas.
`overlapMs` mide desde `EXPORT_STARTED` hasta el primero entre
`EXPORT_FINISHED` y `OCR_FINISHED`. `overlapPeakMiB` es el mayor RSS sumado
observado en ese intervalo y queda en `null` si no hubo muestras.

Antes de cada tanda se exige una muestra de CPU de hasta 35 % y al menos
4.000 MiB disponibles. Si la carga persiste durante cinco minutos se detiene
la cola. Los fallos de una prueba quedan registrados y permiten continuar
con la siguiente. El script devuelve un código distinto de cero si falla
alguna o si se interrumpe la cola por carga.

Cada ejecución deja `results.json` y un log por caso en
`.measure/tab-memory/<fecha-UTC>/`. El informe se actualiza al terminar
cada caso. Ver [resultados y método de la primera campaña](../../docs/roadmap/mediciones/transversal/Memoria_Pestanas_2026-12-20.md).

## Memoria del conversor de la 1.2

Con los assets y el build de `pnpm test:perf` al día, corré una sola campaña
a la vez en Windows nativo.

```sh
pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/converted-memory.spec.ts
```

Cada caso abre un Electron nuevo en Intermedio. El arnés mide la importación
en frío hasta que termina el análisis. Usa el colector de M2 de ADR-146 con
las palabras del OCR desactivadas y registra por separado el pico posterior.
En `.measure/converted/<id>.json` quedan los bytes, la serie de RSS y los
intervalos de trabajo. `convert` y `align` son máximos de la aplicación
entera durante cada trabajo. Un intervalo sin muestras da `null`.

Los casos son PNG de 50 MP (`--grep png-50mp`), Excel, PowerPoint,
Word de 50.000 caracteres, Word con 100
JPEG y los dos tamaños de ADR-243 §11, 4 y 3 millones de caracteres.
Para correr un caso usá `--grep word-4m`, por ejemplo. El límite de referencia
del Word es 3.000.000.000 bytes. La medición exige que el Word limpio siga
disponible en los casos sintéticos que se encuentran dentro del límite.

Las variables numeradas `ANONLY_REAL_DOC_1`, `ANONLY_REAL_DOC_2`, etc. agregan
PDF, DOCX, XLSX o PPTX como contraste. La app recibe nombres neutros.
Usá la configuración de rendimiento sin trazas, capturas ni video. Los
informes solo deben identificar los casos por su ID. La prueba de Node
`docx-memory.ts` mide el paquete OOXML por separado y simula el PDF intermedio.

## Convertir archivos

`convert-files.spec.ts` mide cuánto tarda y cuánta memoria pide pasar un
escaneo a Word y después, sin cerrarlo, a texto. Cada vuelta usa una app nueva.
El informe queda en `.measure/convert-files/<fecha>/results.json` y trae, por
tramo, el tiempo, el pico de memoria de todos los procesos, el trabajo de cada
pool y una huella del texto obtenido. Las lecturas del OCR (`ocr-page`) salen además
repartidas en `lectura-primera`, `lectura-otra` (otro ángulo), `lectura-muestra` y
`lectura-segunda`.

Los documentos entran por `ANONLY_REAL_DOC_C1`, `ANONLY_REAL_DOC_C2`,
etc. La app los recibe con ese nombre, y el informe solo lleva el ID, el peso y
la cantidad de páginas.

```bash
VITE_E2E=1 pnpm --filter @anonly/react-client build
pnpm --filter @anonly/desktop-shell build
ANONLY_REAL_DOC_C1=/ruta/absoluta/C1.pdf \
  caffeinate -i pnpm playwright test --config=playwright.perf.config.ts convert-files.spec.ts
```

| Variable                    | Qué hace                                                       | Sin valor |
| --------------------------- | -------------------------------------------------------------- | --------- |
| `ANONLY_CONVERT_ROUNDS`     | Vueltas por documento, de 1 a 10                               | 3         |
| `ANONLY_CONVERT_REST_S`     | Segundos de descanso entre corridas, para que el equipo enfríe | 60        |
| `ANONLY_CONVERT_PRESETS`    | Perfiles a medir, separados por coma                           | `medium`  |
| `ANONLY_CONVERT_ONLY`       | Solo algunos documentos, como `C1,C3`                          | todos     |
| `ANONLY_CONVERT_OUTPUT_DIR` | Guarda los archivos convertidos; tiene que estar fuera del repo | no guarda |
| `ANONLY_CONVERT_CHECK`      | Con `1`, usa dos escaneos sintéticos de `.measure/fixtures`    | no        |

`ANONLY_CONVERT_CHECK=1` solo sirve para comprobar que el medidor funciona:
esos números no son punto de partida de ninguna comparación. Los tiempos solo
se comparan entre corridas de la misma máquina.

## Por qué Electron y no un servidor de desarrollo

`test:perf` corría antes contra `vite preview`. ADR-153 midió, intercalando corridas en la misma máquina: shell de Electron empaquetado 2258-2917 ms, `vite preview` 8625-9715 ms — un sobrecosto de ~5 s **sin causa identificada** (se descartaron compresión, MIME, aislamiento, headers de caché, `Content-Length` y tamaño de chunk). El producto no se sirve por HTTP (ADR-130): un gate de tiempos o de memoria tiene que medir el artefacto que se instala, no un servidor que ningún usuario ejecuta.

### OCR de regiones pequeñas — investigación opt-in

`ocr-small-regions.spec.ts` caracteriza la admisión vigente y un OCR
experimental separado, con el corpus y alcance del
[plan](../../docs/roadmap/ocr/Regiones_Pequenas_Investigacion_Plan.md).
No forma parte de `pnpm test:perf` ni del gate ADR-148 y no cambia
política de producto. Los
[resultados del 2026-10-05](../../docs/roadmap/mediciones/ocr/Regiones_Pequenas_2026-10-05.md)
conservan identidad, intentos fallidos y límites de cada instrumento.

Preparar antes el build Electron con `VITE_E2E=1` para react-client y
el build de desktop-shell, y los assets locales requeridos por el arnés
E2E. El config rechaza un renderer anterior al código fuente. No correr
otras mediciones o gates pesados al mismo tiempo.

Ejemplos PowerShell desde la raíz, con fase y selección explícitas para
evitar contar como ejecutadas las filas opt-in de otra fase:

```powershell
$env:ANONLY_SMALL_REGION_CAMPAIGN = "1"
$env:ANONLY_SMALL_REGION_PHASE = "quality"
pnpm.cmd exec playwright test --config=playwright.perf.config.ts tests/perf/ocr-small-regions.spec.ts --grep "full synthetic|mixed 300x56|neutral and filter-boundary|aligned native"

$env:ANONLY_SMALL_REGION_PHASE = "memory"
pnpm.cmd exec playwright test --config=playwright.perf.config.ts tests/perf/ocr-small-regions.spec.ts --grep "memory round"

$env:ANONLY_SMALL_REGION_PHASE = "entity-audit"
pnpm.cmd exec playwright test --config=playwright.perf.config.ts tests/perf/ocr-small-regions.spec.ts --grep "separate OCR words"

$env:ANONLY_SMALL_REGION_PHASE = "aligned"
pnpm.cmd exec playwright test --config=playwright.perf.config.ts tests/perf/ocr-small-regions.spec.ts --grep "aligned native"
Remove-Item Env:ANONLY_SMALL_REGION_CAMPAIGN, Env:ANONLY_SMALL_REGION_PHASE
```

`source-audit` con `--grep "neutral and filter-boundary"` permite leer los
originales sin repetir pipeline ni costo. Las evidencias se escriben en
una carpeta única `.measure/ocr-small-regions/<fecha>-<pid>/`. Calidad
conserva texto/conteos; la fase dirigida de entidades conserva además
las palabras exactas antes de llamar Regex/NER reales con IDs aislados.
El OCR independiente de verificación no entra en ventanas de memoria
Electron. Los resultados de OCR experimental después de Ready no son
un delta sumable ni una predicción del pipeline de una política futura.

La fase `memory` ejecuta 12 series: tres repeticiones de
1/10/50 bandas (una por página) y 50 imágenes pequeñas en una página;
cada serie separa import/render/export/reposo y sesiones OCR
experimentales fría/reapertura. Estas dos distribuciones tienen distintas
geometrías y cantidades de píxeles. El muestreo RSS es de 150 ms y el
heap de 1000 ms mediante CDP con GC forzado; una ventana sin muestras
es `null`. Los workers OCR se liberan después de cada sesión.
La corrida histórica intercaló las nueve bandas y ejecutó luego las tres
de una página en bloque. El informe registra esa limitación; no tomar el
orden declarado por el resumen histórico como orden realmente ejecutado.
El derivado `memory-campaign-summary-corrected.json` ordena los raws por
timestamp. El scheduler actual intercala los cuatro perfiles en cada una
de tres rondas; está validado con una prueba sin Electron. Esa corrección
solo afecta campañas futuras, no el diseño de la tanda histórica.

### Atribución física del renderer — instrumentos opt-in

`native-memory-probe.spec.ts` valida la capacidad de `/usr/bin/footprint -f
bytes` sobre un Tab/GPU de macOS con asignaciones sintéticas separadas. Se
ejecuta solo con `ANONLY_NATIVE_MEMORY_PROBE=1`; no forma parte de la corrida
perf cotidiana y se omite en plataformas que no son macOS.

`renderer-resource-pilot.spec.ts` toma una serie de huella física por PID cada
1 s, conserva los tiempos de pared y observa 120 s después del cierre. Es un
piloto de atribución, no un gate. `renderer-resource-overhead.spec.ts` corre el
control serial AB/BA con instancias frescas, footprint encendido y apagado, sin
reposo posterior; mide overhead de observación y no retención. Ambos requieren
una guarda explícita:

```bash
ANONLY_NATIVE_MEMORY_PROBE=1 pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/native-memory-probe.spec.ts
ANONLY_NATIVE_MEMORY_PILOT=1 pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/renderer-resource-pilot.spec.ts
ANONLY_NATIVE_MEMORY_OVERHEAD=1 pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/renderer-resource-overhead.spec.ts
```

La huella física de `footprint` es una magnitud del SO por proceso. No es RSS,
PSS ni una medida exacta de memoria de un motor y no se resta contra WASM o heap
JS. Las categorías macOS pueden ser anónimas; los reportes dejan explícito cuando
un target o una fase no son observables. Las sesiones escriben un manifest y
resultados sanitizados en `.measure/`.

### MemoryInfra — control sintético opt-in

`memory-infra-control.spec.ts` valida la sonda CDP de
`support/memoryInfra.ts` con un control acumulativo baseline → buffer32MiB →
canvas4096 → ImageData64MiB → WASM64MiB → release+GC. El parser conserva los campos hexadecimales por separado y el
correlador usa ventanas `clock_sync` más PID; no usa el GUID de respuesta como
identidad del dump. La prueba espera `Tracing.tracingComplete` antes de analizar
los eventos y solo fuerza GC en la etapa explícita de release. Escribe manifest,
requests, trace y summary en una sesión única bajo `.measure/memory-infra-control/`.

```bash
ANONLY_MEMORY_INFRA_CONTROL=1 pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/memory-infra-control.spec.ts
```

Es una verificación de capacidad sobre fixtures sintéticos. No clasifica por
motor, no convierte `private_footprint_bytes` en RSS/PSS y no atribuye el
residuo histórico. Los artefactos crudos de una exploración quedan fuera del
repo, en una sesión única bajo `.measure/`.

### MemoryInfra — pipeline y reposo opt-in

`memory-infra-pipeline.spec.ts` ejecuta P1/P2 sobre tres condiciones (sin tracing,
tracing sin pedidos y tracing con pedidos) en orden directo e inverso, y dos
casos frío/caliente con reposo hasta 120 s. Cada test usa una instancia nueva.
No ejecuta footprint, heap sampler, `queryObjects` ni GC explícito. Conserva
fase al inicio y fin del pedido: un volcado que cruza fases no se atribuye a una.

```bash
VITE_E2E=1 pnpm --filter @anonly/react-client build
pnpm --filter @anonly/desktop-shell build
ANONLY_MEMORY_INFRA_PIPELINE=1 pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/memory-infra-pipeline.spec.ts
```

Duración local observada: unos 7 minutos, 14 casos, seriales. No ejecutar otros
benchmarks o gates en paralelo. Reportes, traza y categorías quedan en
`.measure/memory-infra-pipeline/<sesión>/`, con hashes de build/instrumento,
fixture, runtime, presión y estado de truncamiento. Es caracterización, no un
gate de presupuestos ni una calibración estadística del instrumento.

El timeout de un proveedor de MemoryInfra se registra como no observable y
suspende pedidos durante el pipeline, conservando la ejecución del producto.
Se vuelve a intentar después del cierre a 15/60/120 s; no se sustituye un error
por cero. «Test pasado» exige pipeline completo y artefactos no truncados, no
disponibilidad de todas las fases. El banco macOS recuperó la lectura a 60 s.
El reporte conserva los fragmentos parciales crudos para diagnóstico.

Resultado y revisión: `docs/roadmap/mediciones/transversal/Atribucion_Recursos_Renderer_Medicion.md`.
Corrido también en Windows nativo el 2026-09-25, con el mismo comando y sin
parches: 14/14 corridas, ~7,7 min — igual de rápido que macOS. El lector de
presión de `win32` sigue sin implementarse (`systemMemoryPressure.ts`
confirma `available: false`); eso no bloqueó la campaña, solo deja ese campo
vacío en los reportes. Ver también `docs/roadmap/mediciones/transversal/Banco_Windows_Comparativa_Medicion.md` §7.

## Campaña opt-in NER: hilos internos de ONNX

`run-ner-threads.sh` compara el control automático vigente con `numThreads=4/6/8`
en builds experimentales del shell Electron empaquetado. Los parches de una línea
solo cambian `env.backends.onnx.wasm.numThreads` y se revierten antes de terminar;
no se altera la configuración pública ni el default. El protocolo y los límites
están en `docs/roadmap/rendimiento/Rendimiento_Experimentos_Plan.md` §1.

La campaña acepta P1 nativo, P2 escaneado y R1/R2 reales mediante
`ANONLY_REAL_DOC_R1` y `ANONLY_REAL_DOC_R2`. Las rutas deben ser absolutas y
legibles. El runner lee los PDF directamente en memoria y usa nombres neutros;
no guarda rutas, nombres ni contenido en los reportes. R1/R2 requieren ambos
perfiles explícitos: `ANONLY_NER_THREADS_PROFILES='R1 R2' bash
tests/perf/run-ner-threads.sh`. Corre tres órdenes intercalados por perfil, una
instancia nueva de Electron por corrida, y a continuación de cada medición de
memoria hace otra de tiempo sin sondas RSS/WASM. Cada brazo también tiene una corrida
separada por perfil para ejercitar cancelación tras `NER_MODEL_READY`. El reporte calcula
la huella de las ocurrencias y grupos dentro del renderer y guarda solo cantidad
y SHA-256. El número de hilos se toma de los pthread targets ONNX detectados por
CDP; cuando no aparecen, queda `not observable`. La heurística identifica el
pool por la firma de URLs blob compartidas que usa `support/cdpHeap.ts`, así que
el informe debe conservar la URL propietaria y no llamar efectiva a una cifra
que no pueda vincular a ese pool.

```bash
bash tests/perf/run-ner-threads.sh
```

La fase opt-in `ANONLY_NER_THREADS_PHASE=low` compara Automático con 1 y 2
hilos internos sobre R1/R2 para el cierre local de
`Perfiles_Rendimiento_Revision.md`. Usa builds experimentales separados,
preflight de huella exacta y memoria WASM/heap, tres órdenes de tiempo **sin
sonda** y cancelación con inferencia activa por brazo. Si CDP no vincula los
pthreads del brazo 1, los hilos efectivos quedan como «no observables»; no se
infieren del valor solicitado. Los parches se revierten y el producto no
cambia defaults.

```bash
ANONLY_NER_THREADS_PHASE=low \
  ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf \
  ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu bash tests/perf/run-ner-threads.sh
```

La salida es única por sesión en `.measure/ner-threads/<UTC>/`; no se pisan
resultados previos. Requiere macOS; la fase histórica A/4/6/8 requiere al
menos ocho CPUs visibles. En Windows nativo la fase A/4/6/8 se corrió el
2026-09-25 con un puerto ad hoc del mismo protocolo (no commiteado; ver
`docs/roadmap/mediciones/ner/Hilos_NER_Medicion.md` §"Repetición Windows nativo") y dio la
dirección **contraria** a macOS: más hilos ayuda en una máquina con más
núcleos reales libres. La fase `low` no se repitió en Windows. P1/P2 son
fixtures sintéticos; las conclusiones de producto deben incorporar R1/R2, dado
que ya se observó que los resultados pueden diferir entre corpus. Esta campaña
no adopta un perfil ni cambia defaults.

## Factibilidad NER: lotes de entradas (solo arnés)

`run-ner-batch-feasibility.sh` carga el kernel actual y el modelo local en el
Chromium/Electron empaquetado, sin editar el producto. Compara llamadas
individuales con lotes de 2 y 4 textos sintéticos de longitudes semejantes y
dispares, con tres pares intercalados. Conserva solo métricas numéricas en
`.measure/ner-batch/<UTC>/synthetic.json`. El caso ADR-098 usa un texto mayor
al límite del tokenizer, exige correspondencia por elemento después del corte
real y comprueba que la cola esté en el último fragmento; también registra el
resultado truncado al omitir el corte.

```bash
caffeinate -dimsu tests/perf/run-ner-batch-feasibility.sh
```

Este banco mide tiempo de inferencia y padding/tokenización; no atribuye bytes
temporales de WASM por llamada. Informa heap JS antes/después solo si Chromium
lo expone; no lo presenta como memoria temporal de WASM. La salida reporta
deltas de score por token y no presume igualdad de calidad ni equivalencia
posterior de Grouping.

La campaña integrada real requiere rutas absolutas en variables de entorno,
mantiene los textos en memoria del renderer y deja solo números en el reporte.
Los jobs comparados entre páginas se limitan a ≤508 tokens para evitar que la
sonda sortee el corte ADR-098 del kernel. El JSON registra también cuántos
jobs, tokens y caracteres quedaron fuera; el resultado entre páginas es un
subconjunto condicionado por longitud, no representa los jobs sobre el límite.
El script espera la liberación del
worker por idle dispose (15 s); si no la confirma, aborta antes de cargar otra
copia del modelo. El runner valida que no haya strings de contenido ni rutas
en el JSON y borra el reporte si aparece uno.

```bash
ANONLY_REAL_DOC_R1=/ruta/absoluta/R1.pdf ANONLY_REAL_DOC_R2=/ruta/absoluta/R2.pdf \
ANONLY_NER_BATCH_NO_BUILD=1 caffeinate -dimsu tests/perf/run-ner-batch-real.sh
```

`ANONLY_NER_BATCH_NO_BUILD=1` usa las dos mitades ya compiladas del shell
empaquetado. La campaña no recompila ni altera defaults. Repetido en Windows
nativo el 2026-09-25 (ver `docs/roadmap/rendimiento/Lotes_NER_Factibilidad.md`
§"Repetición Windows nativo"): mismo bloqueo de adopción. Ese arnés
(`tests/perf/ner-batch-real.mjs`) tenía un bug de portabilidad — un regex
sensible a CRLF que rompía en un checkout Windows —, corregido en `45d07fd`.
La causa de fondo, los CRLF de la copia de trabajo, la elimina `.gitattributes`
con `eol=lf` (ver «Comparativa externa»).

### Resultado macOS 2026-09-24 — R1/R2

Artefacto exclusivamente numérico: `.measure/ner-batch/real-20260924T-final/real.json`.
El verificador recorre recursivamente los valores antes de escribirlo y permite
solo los IDs neutros `R1`/`R2`, nombres de brazo y números; un valor de texto
fuera de esa lista borra el reporte. El interceptor guarda `NerPagePayload.text`
en una variable del renderer, la borra en `finally` y elimina el perfil temporal
de Electron al cerrar. No se exportaron palabras ni rutas.

Se procesaron R1→R2, una instancia por documento. Para cada escenario se hicieron
tres pares alternados I→B, B→I, I→B. Las muestras de cuatro páginas fueron las
cuatro más cercanas por caracteres disponibles (`≤508` tokens); las dispares
fueron mínimo, tercios y máximo por caracteres. **No** se midió un control I→I,
así que las diferencias que siguen son observadas entre brazos y no prueban por
sí solas que el batching las causó. No se inyectó salida a Grouping.

| Perfil | Jobs | Caracteres (mediana / P90 / máximo) | Tokens tokenizer (mediana / P90 / máximo) | Jobs excluidos `>508` |
| --- | ---: | ---: | ---: | ---: |
| R1 | 87 | 1.316 / 1.613 / 1.694 | 374 / 430 / 503 | 0 |
| R2 | 36 | 743 / 1.602 / 1.635 | 198 / 413 / 426 | 0 |

Medianas de los tres pares, milisegundos de inferencia individual vs lote:

| Perfil | Escenario | Individual | Lote | Tokens por muestra | Padding del lote | Mismatches tokens / spans | Flips `<0,7` |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: |
| R1 | dos más cercanas | 1.170 | 1.168 | 402, 392 | 10 | 0 / 0 | 0 |
| R1 | cuatro más cercanas | 2.080 | 2.160 | 402, 392, 396, 368 | 50 | 2 / 1 | 1 |
| R1 | dos dispares | 654 | 1.288 | 3, 433 | 430 | 1 / 1 | 1 |
| R1 | cuatro dispares | 1.274 | 2.461 | 3, 96, 367, 433 | 833 | 1 / 1 | 1 |
| R2 | dos más cercanas | 503 | 571 | 153, 198 | 45 | 0 / 0 | 0 |
| R2 | cuatro más cercanas | 1.413 | 2.569 | 153, 198, 303, 375 | 471 | 12 / 9 | 1 |
| R2 | dos dispares | 681 | 1.262 | 24, 416 | 392 | 0 / 0 | 0 |
| R2 | cuatro dispares | 1.669 | 2.543 | 24, 121, 426, 416 | 717 | 1 / 1 | 0 |

El mismatch se calcula comparando, en orden, `entity`/`word`/`index` de cada
token y después tipo, valor, valor normalizado e inicio/fin del span producido
por el mapeo actual del kernel. La confianza se compara aparte; el flip cuenta
si cruza el umbral contractual `0,7`. Se observaron mismatches geométricos y
flips en R1 y R2, lo que bloquea adoptar lotes por ahora. Como no se midió
control I→I ni se ejecutó Grouping con el candidato, no se atribuye causalidad
exclusiva al lote ni se afirma una diferencia downstream demostrada.

Todos los jobs reales quedaron bajo 508 tokens, de modo que `internalSplit` es
no aplicable en R1/R2; el caso adverso sintético confirma el corte ADR-098
(1725 tokens → 508/508/508/207; sin corte la cola se trunca a 511 tokens).
El heap JS solo se leyó antes/después de la tanda; bytes temporales WASM no son
observables en este arnés. Smoke P1/P2 completado con captura, idle dispose y
allowlist antes de la medición real. Windows nativo ventilado queda pendiente.

## Sonda opt-in OCR: reproducibilidad entre plataformas

`ocr-platform-probe.mjs` separa las dos etapas que pueden hacer que un escaneo
dé palabras distintas en dos máquinas: los píxeles que Render entrega al OCR
y lo que Tesseract devuelve sobre ellos. Intercepta los jobs `ocr-page` y
`ocr-orient` en el renderer y registra, por imagen, SHA-256 del PNG y del
RGBA decodificado; por página, conteos y SHA-256 de texto, cajas y
confianzas; y el estado de GPU del proceso. Con un documento real solo salen
hashes y conteos. Con uno sintético (`ANONLY_OCR_PROBE_SYNTHETIC=1`) puede
guardar los PNG (`ANONLY_OCR_PROBE_SAVE_DIR`) y fijarlos en otra corrida
(`ANONLY_OCR_PROBE_PIN_DIR`), para correr el OCR del producto sobre píxeles
idénticos. `ANONLY_OCR_PROBE_ELECTRON_ARGS` pasa flags de Chromium, por
ejemplo `--disable-gpu`.

`ocr-platform-synthetic.mjs` genera los escaneos sintéticos. Se generan una
sola vez y el mismo archivo se lleva a cada plataforma: regenerarlos cambia
los píxeles de origen. El mismo cuidado vale para P2, que
`getOrGenerateScannedFixture` genera en cada máquina.

```bash
node tests/perf/ocr-platform-synthetic.mjs <dir>
ANONLY_OCR_PROBE_DOC=<dir>/syn-1bpc-200dpi.pdf ANONLY_OCR_PROBE_ID=S1 ANONLY_OCR_PROBE_SYNTHETIC=1 \
  ANONLY_OCR_PROBE_OUT=<salida>.json node tests/perf/ocr-platform-probe.mjs
```

Resultado: `docs/roadmap/mediciones/ocr/OCR_Entre_Plataformas_Medicion.md`. Los conteos y
huellas de documentos escaneados no se comparan entre plataformas.
La ampliación macOS del 2026-09-26 completó R2 GPU/software y los mismos
sintéticos Windows/WSL, incluidos PNG fijados: software y raster 1:1 convergen;
GPU con reescalado cambia los píxeles. Es un banco de reproducibilidad, no de
rendimiento. Los artefactos de referencia deben copiarse, nunca regenerarse
en cada plataforma.

## Complemento opt-in NER: carga, panel e importaciones consecutivas

`run-ner-gaps.sh` ejecuta el protocolo de
`docs/roadmap/rendimiento/Rendimiento_Experimentos_Plan.md` §1.1. Compara A/4/6/8 en
tres bloques intercalados; cada instancia de Electron importa R1→R1→R2→R2.
Antes corre controles P1/P2 y confirma hilos en una pasada separada. La
selección automática del producto se conserva y los parches/builds se restauran.

```bash
ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf \
ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu bash tests/perf/run-ner-gaps.sh
```

Salida nueva bajo `.measure/ner-gaps/`, sin sobrescribir una campaña previa.
Se registran primer `NER_MODEL_LOADING`→`NER_MODEL_READY`, etapa NER,
`import→Ready`, panel DOM visible por `MutationObserver` e intervalo entre
documentos. La falta del par de eventos de carga se informa como reutilización
cuando ambos están ausentes. Las huellas se calculan en el renderer: texto,
palabras y firmas de documentos reales no cruzan a Node ni se guardan.
Suspensión, salida distinta, pipeline fallado, panel o marcas incompletas
invalidan el bloque. No lleva sonda CDP/heap/GC durante la tanda de tiempo.

## Campaña opt-in OCR: reconocedores LSTM

`run-ocr-pool.sh` compara el pool automático de 2 reconocedores con los brazos
3 y 4 mediante el override de arnés ADR-155. El brazo 2 no se fuerza: el test
comprueba que el valor automático efectivo sea 2. Los demás campos de
configuración se conservan; `maxLiveImageBytes` se verifica en 128 MiB y el
pool OSD mantiene un único job activo como máximo.

La fase independiente `ANONLY_OCR_POOL_PHASE=profiles-gap` agrega OCR1 y repite
1/2/3/4 sobre P2 y R2 para completar la evidencia macOS de
`Perfiles_Rendimiento_Revision.md`. Conserva las fases históricas del runner.
Tras el Paso 0 de T-11, cada corrida de memoria hace **una importación fría**
con una sola sonda CDP combinada de WASM, heap y RSS; las de tiempo no llevan
esa sonda. El informe distingue workers OCR confirmados de raíces compatibles
con OCR pero sin factory identificable, y marca cobertura parcial o ausencia
de muestras. Las raíces sin clasificar no se presentan como costo exacto por
reconocedor. La salida queda bajo `.measure/ocr-pool/` y solo contiene datos
numéricos y huellas. Este banco no altera defaults ni publica perfiles.

```bash
ANONLY_OCR_POOL_PHASE=profiles-gap \
  ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  ./tests/perf/run-ocr-pool.sh
```

La campaña corre tres rondas intercaladas de tiempo en P1/P2/R1/R2; R1/P1
sirven como controles sin OCR. Repite tres perfiles de memoria por brazo solo
en P2/R2, más una cancelación OCR activa por brazo en ambos escaneos. La
ocupación LSTM se cuenta directamente desde `WORKER_JOB_DISPATCHED` hasta su
evento terminal. El límite de requests simultáneos sale del contrato de
`processSession` (2 → 3 por adelanto; 3 → 3; 4 → 4), no es un contador de
requests publicado por el Core. La cola observable se registra desde
`WORKER_POOL_SATURATED`.

Por página guarda solo wordCount, suma de `word.text.length`, confianza,
percentiles y reserva RGBA estimada desde tamaño de página y DPI configurado.
La ventana potencial se contrasta con 128 MiB. `LiveImageBudget` no expone
evento ni getter de espera: cualquier espera por ese presupuesto queda marcada
como no observable, y el exceso calculado de la ventana no se presenta como
una espera medida. Si `estimatedBytes` no llega en una página, la reserva RGBA
de esa corrida se reporta como desconocida; cero no representa una reserva
medida. En documentos reales el colector estándar usa
`captureOcrWords: false`; el colector local reduce palabras a conteos y hashes
de calidad dentro del renderer, sin persistir el texto.

```bash
ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  ./tests/perf/run-ocr-pool.sh
```

Los PDF reales solo se pasan por variables de entorno, reciben nombres neutros
dentro de la app y no se copian a `.measure/`. La salida por sesión incluye
cada corrida ordenada, series de memoria, presión del sistema, distribuciones
numéricas por página y `summary.json`. Corre serial en macOS, o con un puerto
ad hoc en Windows nativo (no commiteado; corrido el 2026-09-25, ver
`docs/roadmap/mediciones/ocr/Reconocedores_OCR_Medicion.md` §"Repetición Windows nativo").
El banco no cambia defaults ni presets.

Si una suspensión invalida únicamente R2, la tanda previa conserva sus
artefactos y `validity.json` enumera los run IDs excluidos. Repetir solo los
tiempos R2 en una carpeta nueva y luego continuar memoria/cancelación en esa
misma carpeta:

```bash
ANONLY_OCR_POOL_PHASE=r2-time ANONLY_OCR_POOL_OUTPUT_DIR=.measure/ocr-pool/<nueva> \
  ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu ./tests/perf/run-ocr-pool.sh
ANONLY_OCR_POOL_PHASE=memory-cancel ANONLY_OCR_POOL_APPEND=1 \
  ANONLY_OCR_POOL_PRIOR_DIR=.measure/ocr-pool/<tanda-previa> \
  ANONLY_OCR_POOL_OUTPUT_DIR=.measure/ocr-pool/<nueva> \
  ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu ./tests/perf/run-ocr-pool.sh
```

`caffeinate -dimsu` evita la suspensión por inactividad, pero no bloquea el
cierre de tapa. `summarize-ocr-pool.mjs` combina carpetas en orden de prioridad,
filtra run IDs listados como invalidados y valida que estén todos los pares de
tiempo, memoria y cancelación antes de marcar `summary.json` como completo.

### Fase `ultra`: seis reconocedores

`ANONLY_OCR_POOL_PHASE=ultra` mide el perfil Ultra propuesto en
`docs/roadmap/rendimiento/Perfiles_Rendimiento_Revision.md` (sección «Decisiones del humano
y medición de Ultra»). Está aislada de las demás fases: `all`, `r2-time` y
`memory-cancel` no cambian; `profiles-gap` gana la detección de suspensión, que
antes era un no-op porque el script llamaba a `rg` (ausente en esta Mac) y ahora
usa `grep -E`, así que una repetición puede invalidar corridas que antes pasaban.
Una instancia fría por corrida,
mismo build, serial, y solo macOS como el resto del runner.

Brazos: `2` (control), `4` y `6` con `ocr.maxLiveImageBytes` de 128 MiB; `4b`
(cuatro reconocedores con 136 MiB: cuatro A4 a 300 dpi de 33,2 MiB) y `6b`
(seis con 200 MiB), vía `installEngineOverrides`. El spec verifica que el tamaño
de pool configurado y el presupuesto pedidos sean los efectivos en cada brazo. El
pico de reconocedores ocupados se afirma solo en `2` y `4`; en `4b`, `6` y `6b`
se registra (`effectiveBusyRecognizersPeak`) y no se afirma, porque el
presupuesto de imágenes vivas puede frenar a los últimos y eso es lo que se mide.
Una tanda anterior a `4b` (con cuatro brazos) no se da por completa: `summary.json`
lista el brazo en `missingArms`, sus siete corridas por corpus en `missingRuns`,
y `complete` queda en `false`.

Corpus: P2 siempre. R2 solo si `ANONLY_REAL_DOC_R2` es una ruta absoluta
legible; si no, la fase corre solo P2, lo deja dicho en `campaign.log` y en
`ultra-corpus.json`, y el resumen lo hace constar (`corpus.r2Present: false`).
No falla ni inventa datos. La ruta nunca se escribe en la salida.

```bash
# solo P2
ANONLY_OCR_POOL_PHASE=ultra caffeinate -dimsu ./tests/perf/run-ocr-pool.sh
# P2 y R2
ANONLY_OCR_POOL_PHASE=ultra ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu ./tests/perf/run-ocr-pool.sh
```

Por corpus:

- **Tiempo:** tres rondas intercaladas sin sonda, órdenes `2 4 4b 6 6b`,
  `6b 6 4b 4 2` y `4b 6b 2 6 4`.
- **Memoria:** tres instancias frías por brazo (mismos órdenes) con el RSS
  natural del árbol cada 150 ms, sin CDP ni barrera. Reusa la fase `pool-rss`
  del spec (la de `run-ocr-memory.sh`); el pico es el de la ventana OCR.
- **Cancelación:** una corrida por brazo con trabajo activo. Una cancelación
  fuera del SLA de 200 ms no invalida la corrida: el resumen la marca.
- **Validez:** error de Playwright o evento de suspensión/reanudación durante
  la corrida la invalida (`validity.json`); la única excepción es una
  cancelación cuyo JSON muestra trabajo activo y latencia medida por encima del
  SLA, que se conserva para que el resumen la marque; una corrida con pipeline fallado,
  páginas OCR fallidas, tiempo o RSS ausentes se excluye y se lista en
  `invalidRuns`. Nada se promedia ni se convierte en cero.

Salida bajo `.measure/ocr-pool/<carpeta>/` (ignorada por git): un
`ocr-pool-<tipo>-<brazo>-<corpus>-r<n>.json` por corrida (la memoria queda como
`ocr-pool-pool-rss-...`), `ultra-corpus.json`, `validity.json`, presión del
sistema y `summary.json`. El resumen (`support/ocrPoolUltraSummary.ts`,
ejecutado con `tsx` desde `summarize-ocr-pool.mjs`) da, por corpus y brazo:
medianas de `Ready` y de OCR, mediana del pico de RSS durante OCR, ocupación
pico (máximo, mínimo y si alcanzó el tamaño del pool), identidad de huellas de
OCR, NER y Grouping contra el brazo `2` de la misma ronda, resultado de
cancelación, y las corridas faltantes o inválidas. Sale con código distinto de
cero si no está completo.

`ANONLY_OCR_POOL_ULTRA_SMOKE=1` hace solo una corrida de tiempo por brazo sobre
P2, sin resumen; `=2` agrega una de memoria y una de cancelación del brazo `6b`. Con cinco brazos, una
ronda de tiempo por corpus son cinco corridas.
Sirve para comprobar que cada brazo arranca y aplica su override antes de gastar
la campaña. Como en las demás fases, el producto en `packages/` y `apps/` debe
estar sin cambios sin commitear. Los números de macOS M1 de 8 GB para seis
reconocedores son informativos; el banco que decide es Windows nativo.

#### `ultra` en Windows nativo (Git Bash)

La fase `ultra` corre también en Windows nativo, desde Git Bash y sin WSL. Las
demás fases siguen solo en macOS y abortan con un mensaje claro si se las
invoca en Windows; cualquier otra plataforma aborta. Las funciones por
plataforma viven en `support/ocr-pool-platform.sh` (cargada con `source`).

Primer paso en una máquina nueva, antes de la tanda completa (una corrida de
tiempo por brazo sobre P2, unos minutos):

```bash
pnpm install && pnpm assets:mirror
ANONLY_OCR_POOL_PHASE=ultra ANONLY_OCR_POOL_ULTRA_SMOKE=1 ./tests/perf/run-ocr-pool.sh
```

Tanda completa con R2 (las comillas simples conservan las barras; sirve también
`/c/ruta/R2.pdf`):

```bash
ANONLY_OCR_POOL_PHASE=ultra ANONLY_REAL_DOC_R2='C:\ruta\neutra\R2.pdf' ./tests/perf/run-ocr-pool.sh
```

Principio: ningún chequeo informa «activo» o «sin novedad» sin una señal positiva
(el defecto de `rg` fue justo un instrumento que no medía y no avisaba). Cuando
una guarda no se puede confirmar, el runner la deja como salvedad
(`caveats.json`, `sleep-detection.json`) y el resumen la lista en
`validityCaveats`; `complete` no cambia, pero hay que leerlas.

Qué cambia respecto de macOS:

- **Presión del sistema:** `system-pressure.txt` lleva un snapshot de memoria
  (física total y libre, memoria virtual y uso del archivo de paginación) vía
  `Get-CimInstance`.
- **Detección de suspensión:** digest de los últimos eventos
  `Microsoft-Windows-Kernel-Power` (ids 42 y 107, y 506 y 507 de Modern Standby) y
  `Microsoft-Windows-Power-Troubleshooter` (id 1) del log System. El script de
  PowerShell termina con una línea `QUERY_OK`; sin ella, o con cualquier error
  (permisos, log no disponible), la consulta cuenta como fallo, no como «sin
  suspensión». «Sin eventos» da un digest constante.
- **`sleepDetection` en el resumen, igual en las dos plataformas:**
  `available: true` (la consulta funcionó al arrancar y en cada corrida),
  `available: false` (falló en algún momento; las corridas desde ahí no tienen
  detección y queda la salvedad `sleep-detection-unavailable`) o `available: null`
  (tanda anterior al campo, sin `sleep-detection.json`; salvedad
  `sleep-detection-unknown`). Un `false` previo no se pisa con `APPEND=1`.
  En macOS un log de `pmset` sin eventos es normal; un `pmset` que falla o no
  devuelve nada es un fallo.
- **Procesos concurrentes:** en lugar de `pgrep`, se consulta la línea de comandos
  de los procesos con `Get-CimInstance Win32_Process`: solo cuentan los de Playwright
  (`playwright test --config`, `cli.js test --config`) o `vitest run|watch` que
  mencionan este repo, así que la extensión de Vitest de un IDE abierto sobre otro
  proyecto no cuenta. Si el IDE tiene este repo con tests en curso, cerralo. Si
  no se puede consultar (o la salida no es un número), queda la salvedad
  `concurrent-process-guard-unavailable-*` y la tanda sigue sin esa guarda.
- **Suspensión del equipo:** el script lanza un `powershell` de fondo con
  `SetThreadExecutionState([uint32]2147483649)` (`ES_CONTINUOUS | ES_SYSTEM_REQUIRED`)
  y lo mata al terminar (vence solo a las 24 h). Se considera activa solo si el
  script escribe un marcador después de que la API devuelva distinto de cero; que
  el proceso siga vivo no cuenta. Sin marcador queda la salvedad
  `sleep-prevention-unavailable`. Tampoco cubre el cierre de tapa ni el botón de
  encendido: en el plan de energía, poné «Suspender» en «Nunca» (con corriente) y la
  tapa en «No hacer nada».
- **Rutas:** `ANONLY_REAL_DOC_R1`/`R2` aceptan `C:\...`, `C:/...` o `/c/...`.
  Se exportan en forma nativa (`C:/...`) porque Node no lee `/c/...`. La ruta no se
  escribe en ningún log ni JSON (los mensajes de error de PowerShell se redactan).
- **Hashes y utilidades:** `sha256sum` si está; si no, `shasum`. `find` y `sort` se
  fijan a `/usr/bin` (System32 puede ir antes en el `PATH`), y el runner aborta si
  el digest de un directorio con archivos sale igual al de la entrada vacía.
- **Tests del script:** `ocrPoolPlatform.test.ts` usa stubs POSIX (`powershell.exe`
  falso con shebang, `pmset`, `cygpath`) y se **saltea en Windows** con un motivo
  escrito: ahí los stubs no se ejecutan por shebang, `bash` puede resolver a
  `System32\bash.exe` (WSL) y el caso «sin `powershell.exe`» encontraría el real.
  El camino real de Windows se valida con el humo, no con ese test.

**Qué mirar en la primera corrida en Windows** (humo, antes de la tanda):

1. `campaign.log`: que no aparezcan «detección de suspensión no disponible»,
   «salvedad registrada» ni errores de PowerShell, y que diga «Prevención de
   suspensión activa (confirmada por el marcador...)».
2. `sleep-detection.json` con `available: true`, y `caveats.json` ausente. Si hay
   salvedades, la causa de PowerShell quedó en el log: la política de ejecución
   (`-ExecutionPolicy Bypass` puede estar bloqueada por política de grupo) y los
   permisos del log System son los sospechosos.
3. Que `Get-WinEvent` con «sin eventos» (máquina que nunca suspendió) devuelva
   `QUERY_OK` y no un error: es el caso más fácil de que falle sin querer.
4. `system-pressure.txt` con los snapshots antes y después de cada corrida.
5. Que el humo llegue a `Ready` en los cinco brazos (el humo no genera `summary.json`;
   la detección se mira en `sleep-detection.json`).
6. Que el aviso de digest vacío no aparezca (si aparece, `find`/`sort` no son los
   de MSYS).
7. Sin `caffeinate`: no dejar que el equipo duerma ni cerrar la tapa; no abrir un
   IDE con tests de este repo corriendo.

Comprobaciones de señal positiva, opcionales pero recomendadas (confirman que las
guardas funcionan, no solo que no fallan):

8. **Sin `powershell.exe` colgado:** al terminar la corrida, `tasklist | grep -i powershell`
   no debe mostrar el de la prevención de suspensión. Si queda uno vivo, la limpieza
   falló y el equipo seguiría sin dormir. En el medio de la campaña tampoco debe
   morir: si pasa, el resumen trae la salvedad `sleep-prevention-lost`.
9. **La guarda de procesos aborta de verdad:** lanzá a propósito un `vitest` del
   repo (`pnpm exec vitest watch`) antes del humo; el script tiene que cortar con
   «hay otro Vitest activo». Si sigue de largo, la regex no coincide con la línea de
   comandos real de esa máquina.
10. **La detección invalida de verdad:** suspendé el equipo a propósito durante una
    corrida de humo; esa corrida tiene que quedar en `validity.json` con
    `sleep-wake-event-during-run`. Es la única forma de confirmar que los ids de
    evento (42, 107, 506, 507, y 1) son los de esa máquina.

Al final, el log de campaña y la salida del resumen repiten una línea como
`complete=true salvedades=1 [sleep-detection-unavailable]`: `complete` conserva su
significado (corridas completas, huellas idénticas) y las salvedades se leen al
lado, con su cantidad y sus códigos.

#### Reserva por página

El JSON de cada corrida lleva `pageRgbaEstimates` (ancho y alto en puntos de
`getPageSize`, leídos en `OCR_STARTED`, cuando el documento ya está registrado
en el Orchestrator) y la ventana pico con el DPI configurado.
**Es una cota superior estimada con el DPI configurado, no la reserva real**
(`reservationEstimateBasis`): el Core reserva con el DPI efectivo por página,
`min(ocr.dpi, page.ocrDpiCap)` (ADR-163: el tope sale de la resolución nativa de
la imagen y solo puede bajarlo), y por región cuando hay `ocrRegions`. Ninguno de
los dos es observable desde el arnés. En P2, generado a 216 dpi, la estimación a
300 dpi (33,2 MiB) es el doble de la reserva real (17,2 MiB). Por eso el indicador
de la ventana se llama `estimatedWindowExceedsBudgetAtConfiguredDpiUpperBound`:
no mide espera ni exceso reales. Si `getPageSize` falla, el motivo queda en
`reservationEstimateErrors` y los valores quedan en `null`, no en cero.

Lo que sí sale de lo observado:

- `impliedMaxReservationBytesPerPage = floor(maxLiveImageBytes / busyRecognizersPeak)`:
  si hubo N ocupados a la vez con ese presupuesto, cada reserva real fue como
  mucho ese valor.
- `estimateContradictedByOccupancy`: `true` cuando las N páginas más chicas,
  estimadas con el DPI configurado, suman más que el presupuesto. Entonces la
  estimación es demostrablemente una sobreestimación. `false` no la confirma.

El resumen de `ultra` agrega, por corpus, `reservation` (reserva estimada por
página mínima, mediana y máxima, y cuántas páginas de ese tamaño admiten 128 y
200 MiB) y, por brazo, `occupancy.impliedMaxReservationBytesPerPage`
(con el pico máximo de ocupados del brazo) y `occupancy.estimateContradictedByOccupancy`.

#### Corpus `P2H`: 300 dpi nativos (opt-in)

`ANONLY_OCR_POOL_ULTRA_HIDPI=1` agrega el corpus `P2H` a la fase `ultra`: las
primeras 20 páginas del texto de P2 rasterizadas con `scale = 300 / 72`
(A4 a 300 dpi, 33,2 MiB por página: 128 MiB admiten tres y 200 MiB admiten seis).
Es el caso típico de un escáner, que ni P2 (216 dpi) ni R2 ejercitan. Son 20
páginas para acotar la duración y porque alcanzan para más de tres tandas de
seis reconocedores. El PDF se cachea en `.measure/fixtures/`; la escala y la
cantidad de páginas forman parte del hash de la clave.

Mismos brazos (`2`, `4`, `4b`, `6`, `6b`), mismas tres rondas de tiempo, memoria y
cancelación, y huellas comparadas contra el brazo `2` del mismo corpus. **El spec
no afirma ninguna ocupación para `P2H`**: por el código se espera 2, 3, 3 y 6,
pero eso es lo que se mide; queda registrado en `effectiveBusyRecognizersPeak`.
El humo (`ANONLY_OCR_POOL_ULTRA_SMOKE=1`) lo incluye si la variable está puesta.

```bash
# macOS
ANONLY_OCR_POOL_PHASE=ultra ANONLY_OCR_POOL_ULTRA_HIDPI=1 caffeinate -dimsu ./tests/perf/run-ocr-pool.sh
# Windows (Git Bash), con R2 además
ANONLY_OCR_POOL_PHASE=ultra ANONLY_OCR_POOL_ULTRA_HIDPI=1 ANONLY_REAL_DOC_R2='C:\ruta\neutra\R2.pdf' ./tests/perf/run-ocr-pool.sh
```

#### Memoria del perfil Bajo (`low-memory`, M-M1)

`ANONLY_OCR_POOL_PHASE=low-memory ./tests/perf/run-ocr-pool.sh` delega en
`run-ocr-pool-low.sh` (o se lo invoca directo); `ultra` y las demás fases no cambian.
Mide el pico de RSS del árbol de procesos durante el OCR del perfil `low` sobre `P2H`, contra el
techo de ADR-194 §7: **2,5 GB**, fijado el 2026-10-07 con esa medición (M-M1, máximo de 2,045 GB).
Mismo escenario que los otros niveles: Windows nativo, fase `pool-rss` del spec (RSS natural cada 150 ms, sin CDP ni
barrera), tres instancias frías en serie, y se compara el **máximo**.

El brazo `low` **no es el brazo `1`**. El `1` solo fuerza `workerPool.ocrPoolSize` por override
sobre la base `medium` de las suites de medición (ADR-194 §8). `low` instala el setting
`performancePreset: "low"` (el mismo camino que un usuario) y **ningún** override suelto, de
modo que el cliente deriva `LEVEL_OVERRIDE.low` (`settingsToEngineConfig.ts`): los pools de
PDF, OCR, NER y render en 1 y `ocr.maxLiveImageBytes` sin enviar (queda el default de 128 MiB).

**Antes de medir**, el spec lee la configuración efectiva (`ctx.config` del motor OCR y lo
persistido en `localStorage`) y falla si no coincide: `performancePreset` distinto de `low`,
cualquier valor en `anonly:engine-overrides`, algún pool distinto de 1 o `maxLiveImageBytes`
distinto de 134217728. La corrida queda inválida (`validity.json`, `playwright-failure`) y no
escribe artefacto; la comprobación no se relaja. Lo observado se guarda en el artefacto como
`effectiveProfile`, y el resumen lo vuelve a comprobar.

```bash
# Humo: una sola corrida fría, para validar el circuito (carpeta aparte)
ANONLY_OCR_POOL_PHASE=low-memory ANONLY_OCR_POOL_LOW_SMOKE=1 ./tests/perf/run-ocr-pool.sh
# Tanda: tres corridas frías de memoria sobre P2H
ANONLY_OCR_POOL_PHASE=low-memory ./tests/perf/run-ocr-pool.sh
```

Mismas guardas de validez que `ultra` en Windows (preámbulo común
`support/ocr-campaign-common.sh`): sin otro Playwright ni Vitest activos, producto sin cambios
en `packages/` y `apps/` (incluido lo que está en stage o sin trackear), prevención y detección
de suspensión (un evento durante la corrida la invalida), un build único y artefactos que no
se sobrescriben (la guarda del producto tiene una salida explícita, ver «Guardas comunes: producto sin commitear»). Salida en `.measure/ocr-pool/<fecha>-low/` (o `ANONLY_OCR_POOL_OUTPUT_DIR`,
que tiene que ser nueva): `ocr-pool-pool-rss-low-P2H-r<n>.json`, `ocr-pool-low-run.json`,
`validity.json`, `caveats.json`, `sleep-detection.json`, `host.json`, `commit.txt`, presión del
sistema y `summary.json` (`support/ocrPoolLowSummary.ts` vía `support/summarizeOcrPoolLowCli.ts`).

El resumen da, por corrida, el pico de RSS en bytes y en GB decimales, el desglose por tipo de
proceso en la muestra del pico, la ocupación de reconocedores, el pico de trabajos por tipo de
worker y los despachos de NER y render que caen dentro de la ventana OCR; y, de la tanda, el
máximo, el mínimo, la mediana y el margen contra el techo de 2,5 GB (`ceiling`). Que el máximo
supere el techo **no** hace fallar el instrumento: se informa (`supera=true`) y la decisión es
del humano (ADR-194 §7: el techo no se sube en silencio). Sale con 1 si falta o es inválida
alguna corrida. `P2H` es sintético: la salida no lleva rutas ni contenido de documentos.

## Campaña opt-in Regex y Grouping: peores casos

`regex-worst-case.ts` mide el patrón de email en textos sintéticos de 2–160 KiB,
incluido un `@` tardío y un control normal. Cada caso corre en un proceso con
timeout; su salida numérica queda bajo `.measure/regex-worst-case/`. El control
R1/R2 usa Electron y `run-regex-real-docs.sh`, que requiere rutas solo mediante
variables de entorno. El informe es `docs/roadmap/mediciones/regex/Patron_Email_Regex_Medicion.md`.

```bash
caffeinate -dimsu pnpm exec tsx --tsconfig tests/tsconfig.json tests/perf/regex-worst-case.ts
ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu ./tests/perf/run-regex-real-docs.sh
```

**Caso `Q email search stays linear on adversarial text` (ADR-211, `Regex_Engine.md` §14).** La
misma campaña suma tres textos adversos para la segunda búsqueda del email default, la de la `@`
leída como `Q`, que solo corre sobre palabras con `source: "ocr"` (por eso estas corridas arman el
documento con palabras de OCR; las demás siguen siendo de PDF): `adversarial-q` (muchas `Q`, tramos de
nombre largos en minúsculas con dos «punto, espacio» y una cola de dominio que no termina en dos
letras: ningún email), `adversarial-q-late-domain` (lo mismo y, al final, un único email con `Q` y dos
tramos de nombre) y `adversarial-q-long-local` (una sola corrida de minúsculas del largo pedido
seguida de `Qexample.org`). Usa el camino público (`RegexEngine` y `DEFAULT_PATTERNS_AR`), sin
importar internos del motor. El criterio es el de ADR-181: la curva de 2 a 160 KiB, mediana de las tres
rondas, y **duplicar el largo no puede cuadruplicar el trabajo** (`support/regexWorstCaseQ.ts`:
cociente `>= 4` entre tamaños exactamente dobles, con un piso de ruido de 2 ms por debajo del cual el
cociente no se interpreta; no hay gate temporal absoluto). Además las detecciones tienen que ser las
esperadas (0, 1 y 1). El script sale con 1 si un paso es superlineal o si una detección no coincide, e
imprime la curva y los cocientes de cada texto; el reporte numérico lleva `qLinearity`.

**Caso `keyword address search stays linear on adversarial text` (ADR-217, `Regex_Engine.md` §14,
caso 36).** La misma campaña suma seis textos adversos para el patrón `address-keyword-ar`
(`support/regexWorstCaseKeyword.ts`), todos sin un solo dígito en el cuerpo y con una única dirección
real al final (`calle Tucumán 1650`, en mayúsculas en la etiqueta `caps`), que el patrón tiene que
encontrar: `adversarial-keyword-street` (palabras de vía seguidas de seis palabras con mayúscula),
`-connectors` (palabras de vía seguidas de cadenas de «de la de los del las y e»), `-domicile` (frases
de domicilio seguidas de ocho palabras con mayúscula), `-caps` (todo en mayúsculas, con palabras de vía y
de domicilio mezcladas), `-long-word` (palabras de vía y palabras de 2000 letras) y
`-single-long-word` (una sola palabra de vía y una única palabra del largo pedido). Mismo criterio que
el caso de `Q` y que ADR-181: curva de 2 a 160 KiB, mediana de las tres rondas, y duplicar el largo no
puede cuadruplicar el trabajo (cociente `>= 4` sobre el piso de ruido de 2 ms; sin gate temporal
absoluto). Las detecciones de tipo `Address` tienen que ser exactamente una. Además, un perfil por
patrón (`perPatternMs`) dice cuánto del tiempo es de `address-keyword-ar`. El script sale con 1 si un
paso es superlineal o si una detección no coincide; el reporte numérico lleva `keywordLinearity`.
`ANONLY_REGEX_WORST_LABELS=keyword` corre solo estos textos (y `email`, solo los del email); sin la
variable corren todos.

```bash
ANONLY_REGEX_WORST_LABELS=keyword pnpm exec tsx --tsconfig tests/tsconfig.json tests/perf/regex-worst-case.ts
```

`run-grouping-worst-case.sh` ejecuta tres rondas intercaladas de 250–2000
valores distintos y un control de 24 valores repetidos, seguidas de R1/R2 en
Electron. Registra tiempos de `processOccurrence`, lookup inclusivo, retraso
del timer, grupos, alias, miembros y huellas/orden. El runner construye el
cliente y shell, restaura `dist`, impide carpetas de salida existentes y
requiere macOS, `caffeinate` y las dos rutas reales. Para repetir únicamente
R1/R2 después de un banco sintético, usar `ANONLY_GROUPING_REAL_ONLY=1` y
otra carpeta de salida. El informe es `docs/roadmap/mediciones/grouping/Agrupacion_Difusa_Medicion.md`.

```bash
ANONLY_REAL_DOC_R1=/ruta/neutral/R1.pdf ANONLY_REAL_DOC_R2=/ruta/neutral/R2.pdf \
  caffeinate -dimsu ./tests/perf/run-grouping-worst-case.sh
```

`grouping-trigram-feasibility.ts` y `grouping-common-affix-feasibility.ts` son
sondas sintéticas separadas del motor: la primera descartó el filtro por
trigramas; la segunda precedió ADR-183. Ninguna sustituye la curva del motor
ni las corridas reales. En todos estos bancos, las rutas, nombres, texto y PDF
reales permanecen fuera del repo y de `.measure/`; los reportes llevan IDs
neutros, agregados numéricos y huellas. Una suspensión invalida la tanda
afectada, que se conserva por separado y se repite. Estos runners
corresponden a la campaña Mac; Regex (R1/R2 y el barrido sintético adverso) y
Grouping se repitieron en Windows nativo el 2026-09-25 — Grouping con un
puerto ad hoc (no commiteado) por su gate de plataforma y su dependencia de
`caffeinate`; Regex sin cambios, porque ni `run-regex-real-docs.sh` ni
`regex-worst-case.ts` tenían gate de plataforma. Ver
`docs/roadmap/mediciones/regex/Patron_Email_Regex_Medicion.md` y
`docs/roadmap/mediciones/grouping/Agrupacion_Difusa_Medicion.md`, secciones "Repetición Windows
nativo".

## `memory.spec.ts` — el instrumento de H-10 (ADR-146)

**No es un gate**: no afirma umbrales, mide y reporta a `.measure/` (gitignoreado). ADR-146 §6/ADR-149 §5: fijar un número mirando una corrida sola es exactamente lo que esto evita — primero se mide, después se decide el presupuesto (o se descubre que no hace falta tocarlo).

### Perfil opt-in `p2-scanned-200p` — H-10 T-3

**Implementado y caracterizado el 2026-09-13**: tres corridas de 50p y tres de
200p, cada una fría+caliente, terminaron válidas y sin OOM ni timeout. Resultado:
cuadruplicar páginas no cuadruplicó el delta del piso —se descarta la
extrapolación lineal—, pero el último cuarto de OCR dio signos mixtos y no permite
declarar una meseta limpia. T-3 cerró como **inconclusa**; los datos completos
están transcriptos en el plan.

T-3 agrega una extensión de P2 con 200 páginas, destinada a comprobar si el
piso de memoria continúa creciendo con el largo del documento. **No es P3**:
ADR-146 §4 reserva P3 para el ciclo de 10 open/close.

El perfil queda saltado salvo que `ANONLY_MEMORY_200P=1`; por tanto,
`pnpm test:perf` (solo `pipeline-timing.spec.ts`) conserva su duración y alcance cotidianos. No se trata de un
gate omitido: este archivo es un instrumento de caracterización sin threshold.
Su corrida explícita, después de construir ambas mitades del producto, es:

```bash
ANONLY_MEMORY_200P=1 npx playwright test --config=playwright.perf.config.ts tests/perf/memory.spec.ts --grep "P2-200" --repeat-each=3
```

Usa el fixture liviano `generateText200p()` —20 páginas con Person + DNI, una
cada diez, y 180 neutras— convertido por `getOrGenerateScannedFixture` fuera del
Electron medido. No existe una variante densa de 200 páginas. El identificador
del fixture, del perfil y del reporte es `p2-scanned-200p`.

El límite es propio del perfil: 900 000 ms por cada import y 2 100 000 ms para
el test completo; los perfiles existentes conservan 180 000 ms por import. Un
timeout u OOM se reporta como fallo/inconcluso según ADR-146 §6, nunca se oculta
aumentando el límite después de medir.

La caracterización final vuelve a correr `p2-scanned-50p` con la misma versión
del instrumento y produce tres pares fría/caliente por perfil, siempre en serie
y sobre el mismo build. Se comparan M2, M1 rotulada cota inferior, tiempo, pico
Tab/GPU de OCR y pisos Tab/GPU de OCR. Los pisos se publican por corrida, sin
promedio, y el residuo sigue rotulado “no atribuido (WASM + nativo)”. La decisión
estructural/acotada/inconclusa y el cierre documental pertenecen al planificador;
el implementador entrega el perfil y los reportes. La especificación completa
vive en `docs/roadmap/memoria/Optimizacion_De_Memoria_Plan.md` §T-3.

> **Enmienda 2026-09-17 (ADR-146 §7ter) — leer antes de interpretar cualquier reporte.**
>
> 1. **La validez se clasifica por posición del máximo**, no por «dentro o fuera de fase». Solo un máximo **anterior** a `DOCUMENT_IMPORTED` invalida la corrida: ese es el residuo del documento previo que §7bis quería atrapar. Un máximo **posterior** a la última fase es trabajo real del documento —precalentado de la página 1 (ADR-151) y seed de previews (ADR-044)— y la corrida es **válida**. Medido: de las 12 corridas que el criterio viejo descartaba, las 12 eran de este segundo tipo, y entre ellas estaba P1 entero, que es el control.
> 2. **M2 y M1 se calculan sobre la ventana de fases.** El máximo posterior a `Ready` se reporta aparte, en su propia métrica, y nunca se funde con M2 ni se omite. M2 mide *procesar el documento*; *dibujar la interfaz* se mide por separado.
> 3. **El reporte trae la presión de memoria del sistema** (`systemPressureAtStart`/`AtEnd`): páginas libres, páginas del compresor y swap. Sin eso, dos corridas no son comparables — el 2026-09-17, el mismo commit y el mismo build dieron una línea de base de 685,9 MB con la máquina cargada y de 1077,8 MB recién reiniciada, con el pico desplazado en la misma proporción. En una plataforma sin fuente disponible el campo dice por qué, nunca un cero silencioso.
> 4. **Una fase sin muestras se declara no medible.** Con `SAMPLE_INTERVAL_MS` de 150 ms y fases de P1 que duran 9-17 ms, había fases con cero muestras cuyo `peakInternalBytes` se publicaba como `0`. Ahora es `null` y el reporte lo dice; P1 además muestrea más fino.

Dos métricas (ADR-146 §1):

- **M2** — pico de la suma de `workingSetSize` (KB→bytes) de todos los procesos de Electron, leído con `app.getAppMetrics()` vía `electronApp.evaluate()`. Es una **suma RSS**: páginas compartidas entre procesos se cuentan más de una vez. Es la **métrica primaria** (ADR-146 §7, enmienda 2026-09-10): lectura directa del pico, sin resta.
- **M1** — pico de la corrida **caliente** menos la línea de base tomada con los modelos ya cargados y sin documento abierto. Esa línea de base solo existe **después** de haber cerrado un primer documento en la misma instancia de Electron (ADR-146 §4) — por eso cada perfil corre frío→cerrar→caliente, nunca frío solo. **Es una cota inferior, no una medida de demanda** (ADR-146 §7): un M1 por debajo del presupuesto no demuestra que el perfil cumple; por encima sí demuestra que no cumple. Ver por qué más abajo.

### M1 puede dar levemente negativo — no es un bug

Medido: **-16.4 MB** en el perfil de control (10 páginas de texto nativo, M1 esperado ~30 MB) — que además define el piso de ruido del método: ±40 MB aprox. ADR-146 §6 anticipa exactamente esto ("un OOM no se promedia... un resultado no disponible se reporta como inconcluso, no como cero") y es la razón por la que cada perfil corre varias veces (frías **y** calientes) en vez de una sola. Es consistente con la razón estructural documentada más abajo (ADR-146 §7): la resta puede subestimar el costo real del documento, así que un valor bajo o negativo no implica que el documento no haya costado nada.

### La línea de base caliente se mide en una ventana, no en un instante

Una sola lectura inmediatamente después de `closeDocument()` resultó demasiado ruidosa para servir de base a nada más fino que "¿supera el presupuesto?": con el defecto de contaminación del fixture ya corregido (línea de base fría estable, <10 MB de dispersión en 3 corridas), la caliente seguía moviéndose **647 MB** entre corridas (763.9-1477.1 MB) — más grande que cualquier delta de atribución por pool que `memory-attribution.spec.ts` pueda encontrar.

`measureProfile` (`support/memoryProfile.ts`) ahora deja pasar `HOT_BASELINE_SETTLE_WINDOW_MS` (4 s) después de `closeDocument()` — el sampler de fondo sigue muestreando cada `SAMPLE_INTERVAL_MS` durante esa espera, igual que durante el resto de la medición — y toma el **mínimo** de las muestras que caen en esa ventana (`minSumBytes`, `support/memorySampler.ts`) en vez de una sola lectura. No fuerza el GC (ADR-146 §6 ya anticipa que no hay forma de hacerlo desde el arnés): solo le da tiempo a asentarse y descarta las lecturas que todavía cargan basura por recolectar. No cambia la definición de ADR-146 §1 ("la base con los modelos ya cargados y sin documento") — la mide mejor, no la redefine.

**Validado con una recaracterización de P2, 3 calientes**: la dispersión de M1 bajó de 647 MB a **367 MB** (500.8-867.5 MB) — mejora real, pero no por lo que parecía. La corrida más baja (M1 500.8 MB) tiene la línea de base **y** el pico más altos de las tres (1632.3 / 2133.1 MB) — si fuera retraso del recolector, la base subiría sola y el pico no la seguiría; acá las dos se movieron juntas. La causa es estructural, no de temporización: con memoria residente libre por dentro del proceso, el trabajo del documento se acomoda ahí sin pedirle nada nuevo al sistema, y la resta sale más chica sin que el documento haya costado menos. **Ninguna ventana más larga lo arregla** — ver ADR-146 §7 (enmienda 2026-09-10), que por esto mismo redefine M1 como cota inferior asimétrica y pasa la atribución a comparar M2 en vez de restar contra una base. La ventana queda en 4 s.

### Cuántos workers vivos llegó a crear cada pool

Cada `RunReport` trae `workerPeakByType` — el máximo de jobs concurrentes por `WorkerJobType` (`pdf-parse`/`ocr-page`/`ner-page`/`render-page`/`export-page`) durante esa corrida, impreso en `printReport` como `workers: ocr-page=2 ner-page=1 ...`. Sale enteramente de los eventos públicos del bus (`WORKER_JOB_DISPATCHED`/`_COMPLETED`/`_FAILED`/`_CANCELLED`/`_TIMEOUT`, `docs/core/Contracts.md`), sin tocar `packages/anonymization-core/`: `WORKER_JOB_DISPATCHED` se emite cuando un job **empieza a correr** (`entry.execute()`, no al encolarse), y como cada `WorkerPool` crea sus workers remotos perezosamente por slot de concurrencia, un slot solo se ocupa mientras un job corre — el máximo de jobs concurrentes por tipo a lo largo de la corrida es exactamente el número de workers que ese pool llegó a crear. `workerId` del payload no sirve para esto: es `${poolKey}-pool`, una constante por pool, no un identificador por instancia.

Dos huecos conocidos, ninguno de los dos disparado por los perfiles de H-10 hoy:

- **`broadcast()`** (los controles `load-document`/`unload-document` de `RenderPool`) crea el slot 0 sin pasar por `dispatch()` — sin `WORKER_JOB_DISPATCHED`. El conteo no ve ese piso de 1 worker por pool con documento cargado.
- **`WORKER_JOB_TIMEOUT` no siempre es terminal**: un job puede reintentar tras un timeout, en el mismo slot, sin un nuevo `DISPATCHED`. El conteo decrementa igual (por simplicidad), lo que subestima el "en vuelo" durante el reintento sin inflar el pico real (el tamaño del pool sigue topando `pump()`, así que un slot "liberado de más" no habilita un `DISPATCHED` que no hubiera cabido de todos modos). Tampoco dispara en un camino feliz — todos los perfiles corrieron con `ok: true`.

Si algún día hace falta distinguir estos casos, la vía es un getter público en el Core (`WorkerPool.activeCount`/`remoteWorkers.size` ya existen, privados) — no se agregó acá porque ninguna medición de H-10 lo necesitó.

### Atribución por fase, dentro de una sola corrida (ADR-146 §7 punto 3)

Reemplaza el método anterior ("comparar M2 entre corridas alternadas") — ver por qué en `memory-attribution.spec.ts` y más abajo: se probó y no tuvo resolución. Este mide **dentro** de una corrida, así que es inmune a la deriva entre corridas.

`RunReport.phaseSegments` (`PhaseSegment[]`, `support/memoryProfile.ts`) parte la corrida en tramos entre eventos de fase consecutivos (`DOCUMENT_IMPORTED`, `DOCUMENT_PARSED`, `OCR_STARTED`, `OCR_FINISHED`, `NER_MODEL_READY`, `NER_FINISHED`, `GROUPING_FINISHED`, `PIPELINE_READY`/`PIPELINE_FAILED` — los que hayan ocurrido en esa corrida particular; un perfil sin OCR nunca emite `OCR_STARTED`) y reporta, por tramo: RSS al entrar, RSS al salir, el pico interno, y el delta (salida − entrada). `printReport` lo imprime como una línea por tramo debajo de cada fila de frío/caliente.

**Reconciliación de reloj**: los límites de fase se capturan en el renderer (`installRunCollector`) y las muestras de memoria en el proceso de Node/Playwright (`electronApp.evaluate`) — dos procesos de la misma instancia de Electron. En vez de reconciliar dos orígenes de `performance.now()` distintos (uno por proceso), cada evento de fase también guarda `Date.now()` (`phasesEpochMs`, reloj de pared, compartido entre procesos en la misma máquina) y se le resta `MemorySampler.startedAtMs` para obtener un `atMs` directamente comparable contra `samples`. `sampleNear`/`samplesBetween` (`support/memorySampler.ts`) hacen la búsqueda; con un muestreo cada `SAMPLE_INTERVAL_MS` (150 ms) un límite de fase casi nunca cae exacto sobre una muestra, así que `sampleNear` toma la más cercana.

**Se persiste la serie cruda** (`RunReport.samples`), no solo los segmentos ya calculados — para poder re-segmentar o graficar sin volver a correr el import (ADR-146 §7 punto 3 lo pide explícitamente: "hay que persistir la serie, no solo el máximo").

**Primer resultado real** (P2, una corrida frío→cerrar→caliente, sin repetir todavía — ver `.measure/memory-p2-scanned-50p-run0.json`): la pregunta que motivó esto — "¿baja el RSS al terminar el OCR, o se queda arriba?" (ADR-154 §2 lever 3, solapamiento OCR/NER) — dio una respuesta matizada, no un sí/no limpio:

- **Frío**: `OCR_FINISHED → NER_MODEL_READY` da +6.2 MB (flat, no baja). El drop grande (−355.7 MB) aparece recién en `NER_MODEL_READY → PIPELINE_READY` — es decir, en algún punto **durante** la inferencia de NER, no apenas termina OCR.
- **Caliente**: `OCR_FINISHED → PIPELINE_READY` da −0.5 MB — prácticamente flat de punta a punta (acá `NER_MODEL_READY` no se repite: ADR-046 lo deduplica por instancia del motor, el modelo ya estaba tibio de la corrida fría).

En ninguna de las dos hay una caída **inmediatamente** al terminar OCR, lo que es compatible con que el pool de OCR sigue vivo durante NER (lever 3) — pero la caída fría tampoco es concluyente por sí sola: podría ser GC ordinario reaccionando a la presión de NER, no necesariamente el pool de OCR liberándose (no se libera solo: el idle-dispose son 60 s y la corrida entera dura ~30 s). Falta repetir (esto es una sola corrida) y cruzar contra el conteo de workers por fase antes de afirmar nada.

### Correr

```bash
pnpm test:perf                                    # el gate: SOLO pipeline-timing.spec.ts (mide; umbral con ANONLY_PERF_ENFORCE_BUDGET=1)
npx playwright test --config=playwright.perf.config.ts tests/perf/memory.spec.ts
npx playwright test --config=playwright.perf.config.ts tests/perf/memory.spec.ts --repeat-each=3   # caracterización estadística
```

Requiere el build de producción con el hook de medición expuesto:

```bash
VITE_E2E=1 pnpm --filter @anonly/react-client build
pnpm --filter @anonly/desktop-shell build
```

(`pnpm test:perf` ya hace las dos cosas antes de correr Playwright.)

### Agregar resultados de varias corridas

```bash
pnpm tsx tests/perf/support/aggregateMemoryReports.ts
```

Lee todo `.measure/memory-*-run*.json`, agrupa por perfil/temperatura y reporta min/avg/max — sin promediar una corrida `ok: false` (ADR-146 §6).

### Canal de overrides del arnés (ADR-155): `localStorage["anonly:engine-overrides"]`

`performancePreset` (`installSettingsOverride`, `tests/e2e/support/settingsOverride.ts`) es el único lever de tamaño de pool alcanzable desde los settings del usuario, y es un balde: cada nivel (`low`, `medium`, `high`, `ultra`; ADR-194 §2) mueve varios tamaños a la vez, y `auto` se resuelve a un nivel según el equipo. **Las suites de medición fijan `medium`** cuando no fijan otra cosa, y el arnés del pool de OCR fija siempre el tamaño del pool y el tope de imágenes (ADR-194 §8): Automático da un nivel distinto en cada banco. La atribución de H-10 (más abajo) necesita mover uno por vez — `ocrPoolSize` sin tocar `nerPoolSize` — y eso no tiene forma de expresarse por ahí.

`initCore` (`apps/react-client/src/core-adapter/index.ts`) lee `localStorage["anonly:engine-overrides"]` una sola vez en el boot y lo mergea por encima del override derivado de los settings, sección por sección — mismo `EngineConfigOverrides` (ADR-039) que `createCore` ya acepta, ningún tipo nuevo. Documentado en detalle en `docs/ui/React_Client.md` §3.7; acá solo lo que hace falta para escribir un test:

- Bajo la misma guarda que `__anonlyCore`: no existe fuera de `DEV`/`VITE_E2E=1`.
- Se escribe **antes** de `openApp` (`page.addInitScript` o `page.evaluate` previo a la navegación) — se lee una sola vez en el boot, escribirlo después no tiene efecto.
- JSON inválido, una clave fuera de `EngineConfig` en cualquier nivel, un valor de tipo equivocado, o un mapa incompleto (`timeouts`, `maxRetries` o `maxQueuePerPool` sin todos sus job types) descartan el valor **entero**: el boot sigue con los settings normales, nunca a medias. Un override parcial de `timeouts` se ignora completo.
- No pasa por `SettingsSlice`: el helper es `tests/perf/support/engineOverrides.ts`; también se puede escribir con `page.evaluate(() => localStorage.setItem("anonly:engine-overrides", JSON.stringify({...})))` o un init script equivalente.

## `memory-attribution.spec.ts` — de dónde sale el exceso de P2

P2 (50 páginas escaneadas), ya sin el defecto de contaminación del fixture, da dos hallazgos en dos tandas de 3 calientes cada una (antes y después del muestreo de ventana — ver arriba):

- **M2 — el hallazgo firme.** Pico de la suma RSS del árbol de procesos, sin resta: **1788.5-2133.1 MB** en las 6 corridas de las dos tandas, siempre por encima de los **~1.6 GB** de `07_Performance_Strategy.md` §7.1 ("Total pico (con OCR + NER)"). Lectura directa, no depende de ninguna línea de base — es el número que se cita para "P2 excede el presupuesto".
- **M1 — cota inferior, se lee con cuidado.** 756.5 / 867.5 / 500.8 MB en la tanda post-ventana. No es ruido de muestreo insuficiente: la corrida de 500.8 MB tiene la línea de base **y** el pico más altos de las tres (ver ADR-146 §7) — la resta subestima el costo real del documento cuando el proceso tiene memoria residente libre por dentro para absorber su trabajo sin pedirle nada nuevo al sistema. Un M1 por debajo del presupuesto no demuestra que el perfil cumple; uno por encima sí demuestra que no.

(P1 no sirve de control de ruido para P2: genera su PDF en Node, sin nada que rastrear en el renderer medido; P2 rasterizaba 50 páginas *dentro* de ese mismo tipo de proceso hasta que `getOrGenerateScannedFixture` (`support/scannedFixtureCache.ts`) lo movió a un `chromium.launch()` aparte, cerrado antes de medir. Los dos perfiles nunca compartieron la fuente de ruido, así que la baja dispersión de uno no decía nada sobre el otro.)

### El método de comparar M2 entre corridas separadas quedó retirado

Se intentó aislar `renderPoolSize` (4 contra 1, alternando 3 pares dentro de la misma sesión, con el canal de overrides de ADR-155) y no tuvo resolución: −83 MB de promedio en caliente, +264 MB en frío, cada uno consistente 3/3 en su propia dirección y contradictorios entre sí, los dos por debajo del ruido de M2 ya medido entre tandas (~345 MB — la dispersión pasó de 3.4% a 17.6% entre dos tandas separadas en el tiempo, con medias casi idénticas: variación de entorno, no del producto). Con n=3, tres de tres en una dirección ocurre una de cada cuatro veces por azar puro — no hay resultado, y ni triplicando las repeticiones alcanzaría (bajar el error estándar de 345 a 50 MB pediría del orden de cincuenta corridas por condición). ADR-146 §7 punto 3 reemplazó la regla al día siguiente de escribirla: la atribución se hace **dentro** de una corrida, por fase (ver más arriba), no restando corridas.

`renderPoolSize` queda como sospechoso de baja prioridad y sin confirmar (ADR-154 §2 lever 2) — su premisa original ("cuatro copias del documento, cientos de MB") también estaba mal por dos órdenes de magnitud: el fixture de P2 pesa 1.71 MB, tres clones de más son 5.1 MB, no cientos. Lo que sobrevive del lever es el estado por instancia de cada worker (canvas, lo que su pdf.js decodificó), compatible en magnitud con el delta caliente pero no resuelto.

`memory-attribution.spec.ts` conserva las 6 corridas alternadas de `renderPoolSize` — no como resultado de atribución, sino porque validan el canal de overrides de punta a punta contra un build real (`render-page` respondió 4 vs. 1 según la condición). La primera vez que se corrieron dieron un falso negativo por un `apps/react-client/dist` de 5.7 h de antigüedad — de ahí el `globalSetup` de `playwright.perf.config.ts` (`support/checkFreshBuild.ts`), que ahora revienta si el build está más viejo que el fuente.

Dos hipótesis más en el mismo archivo, cada una con una corrida exploratoria (no comparan pool sizes, así que no las alcanza el problema de arriba):

1. **NER apagado** (`installSettingsOverride({nerEnabled: false})`) — cuánto es del detector de nombres en sí.
2. **`generateText50pSmallPage()`** (`tests/fixtures/generate.ts`) — página a 4/9 de área, el mismo ratio que (200/300)² dpi. Proxy de `ocr.dpi: 200` (no alcanzable como setting de usuario): prueba si el costo escala con el área rasterizada, reduciendo el tamaño físico de la página en vez del DPI.


## T-8 — A/B intercalado: comparar dos versiones del código

La sección de arriba retira **restar corridas separadas** como método. Esto es lo que se usa cuando la pregunta es inevitablemente de ese tipo: **¿la versión B consume distinto que la A?** —algo que por definición no se contesta dentro de una sola corrida—. Protocolo en `docs/roadmap/rendimiento/AB_Intercalado_Plan.md`, resultado de su primer uso (ADR-166 contra un temporizador de 15 s) en `docs/roadmap/mediciones/ner/AB_Intercalado_Medicion.md`.

Qué lo separa del método retirado:

- **Los brazos corren alternados en la misma sesión** (`A B C A B C …`), así que la deriva del banco los atraviesa por igual. La comparación es **pareada por ronda**, no entre promedios sueltos.
- **Cada brazo es un parche de una línea sobre el árbol limpio** (`support/ab-*.patch`). Si el brazo revirtiera un commit entero, una diferencia no se podría atribuir al cambio que interesa.
- **La resolución se declara antes de medir**: con 6 rondas distingue ~250 MB o más en el punto de reposo. Por debajo se reporta sin resolución, y **no se agregan corridas** hasta que el promedio se acomode.

Correr:

```
ANONLY_AB_ARMS="A B C" ./tests/perf/run-ab-intercalado.sh      # etapa 1: punto de reposo, ~45 min
ANONLY_AB_ARMS="A B C" ./tests/perf/run-ab-etapa2.sh <dir>     # etapa 2: 2° documento, ~4 min
```

La etapa 2 reusa los `dist` que construyó la etapa 1 en `<dir>`: reconstruirlos daría otro bundle.

**Esto anula `checkFreshBuild`** —el `dist` se intercambia con `cp -R` y siempre queda recién copiado—, así que el script lo reemplaza por dos verificaciones más fuertes: el **digest del contenido** del `dist` activo contra el del brazo anunciado, antes de cada corrida, y un **pre-vuelo de comportamiento** por brazo (`ab-preflight.spec.ts`) que aborta la campaña si los brazos no se distinguen. Para agregar un brazo: su parche en `support/`, y una línea en `patch_for_arm` y en `expect_reload_for_arm` del script.

`ab-preflight.spec.ts` acepta `ANONLY_AB_GAP_MS`: una espera con el primer documento abierto antes de cerrarlo, para simular a alguien revisando. Con 20 s fue lo que mostró que **la recarga tras una liberación por temporizador no emitía `NER_MODEL_READY`** (ADR-167 §3). Ojo al leer sus resultados: **el arnés no registra `NER_MODEL_LOADING` como fase**, así que su ausencia no prueba nada; y en un brazo que no reinicia el flag, la ausencia de `NER_MODEL_READY` tampoco prueba que no hubo recarga — eso lo dice el tiempo.

`wasm-heap-probe.spec.ts` registra el Paso 0 de T-8, que salió negativo: `performance.measureUserAgentSpecificMemory()` existe en este runtime pero lanza *«not available»*, pese a `crossOriginIsolated: true`. Junto con ADR-159 §8 —`Runtime.getHeapUsage` tampoco ve WASM—, son dos vías cerradas para leer el heap del modelo sin pasar por el RSS. La tercera, sin construir, está descripta en el informe.

## T-9 — el ciclo de 10 open/close (¿hay una fuga?)

Plan y criterio de lectura, escritos antes de medir: `docs/roadmap/memoria/Ciclos_Y_Documentos_Reales_Plan.md` §2. Es el perfil P3 de ADR-146 §4, **no el gate `test:leak`**: mide para que el umbral del gate se fije después.

`leak-cycles.spec.ts` abre y cierra el mismo documento diez veces en una sola instancia y, en cada ciclo, registra tres señales que ven fugas distintas: **workers vivos** (CDP, con los hijos), **heap de JS del hilo principal con GC forzado** (la única que la presión del sistema no mueve) y **RSS en reposo**, como mediana de una ventana fija tras el cierre. El veredicto de plan §2.5 se calcula adentro del reporte (`judgeLeak`, con tests en `support/leakCycles.test.ts`), para que nadie lo reinterprete después de ver los números.

```
./tests/perf/run-ciclos.sh                       # L1, L2 y L3 en serie, ~30 min
ANONLY_LEAK_RUNS="L1" ./tests/perf/run-ciclos.sh # una sola
```

Dos cosas que no son obvias:

- **El colector se instala una vez.** `installRunCollector` se reinstala en cada import y sus listeners viejos retienen el reporte anterior: en diez ciclos, el instrumento mismo sería una fuga. `support/leakCycles.ts` tiene su propio colector, que escribe en el objeto vigente.
- **El encadenado se verifica.** Cada ciclo registra si apareció `NER_MODEL_READY`. En L1 tiene que faltar del ciclo 2 en adelante: si aparece, el mismo worker no atendió los diez documentos.

## T-10 — documentos reales

Plan: `docs/roadmap/memoria/Ciclos_Y_Documentos_Reales_Plan.md` §3. `real-docs.spec.ts` corre P1, P2 y dos documentos reales (R1 nativo, R2 escaneado) intercalados, tres rondas, con `measureProfile`.

**Los documentos reales no entran al repo, ni sus nombres, ni nada que los identifique.** Las rutas se pasan por entorno y la app los recibe con un nombre neutro:

```
ANONLY_REAL_DOC_R1=/ruta/al/nativo.pdf ANONLY_REAL_DOC_R2=/ruta/al/escaneado.pdf ./tests/perf/run-documentos-reales.sh
```

El colector corre con `captureOcrWords: false` en los cuatro perfiles: las palabras del OCR son el texto del documento, y no salen de la app. La spec verifica que no haya ninguna **antes** de escribir el reporte. `trace`, `screenshot` y `video` quedan en `off`.

## T-11 — el heap de WASM por worker (ADR-159 §8)

Plan: `docs/roadmap/memoria/Ciclos_Y_Documentos_Reales_Plan.md` §4. Convierte el "no atribuido (WASM + nativo)" que `memoryProfile.ts` reporta como una cota (ADR-159 §8) en una medición por worker: por CDP, en cada target, `Runtime.evaluate("WebAssembly.Memory.prototype")` → `Runtime.queryObjects` → `Runtime.callFunctionOn` (`returnByValue: true`, devuelve `{byteLength, shared}` por memoria) → `Runtime.releaseObjectGroup` **siempre**, en un `finally` — sin eso el inspector retiene las memorias que leyó y el instrumento se vuelve una fuga. `support/cdpHeap.ts` expone estos cuatro métodos nuevos en su `CdpMethodMap` y un `snapshotWasmByTarget()` sobre la MISMA conexión que ya usa el heap de JS (`connectCdpTargetSnapshotter`); `support/wasmMemory.ts` es todo lo demás: el sampler combinado (`startWasmHeapSampling`, WASM + heap de JS por target en la misma pasada, cada 1 s), el deduplicado de memoria compartida, la atribución por dueño y el Paso 0.

**La memoria compartida se cuenta una vez.** ONNX con hilos comparte un `SharedArrayBuffer` entre el worker de NER y cada uno de sus pthreads — la firma estructural es la misma que ya distingue `cdpHeap.ts` (`thread-pool-worker-*`/`unclassified-worker-*`: hijos que REPITEN la misma url de blob). Dentro de ese grupo, una memoria `shared: true` del mismo tamaño se deduplica; fuera de él (p. ej. entre el Tesseract LSTM y OSD de un mismo `ocr-worker-*`, que nunca comparten) cada target cuenta por separado aunque coincidiera el tamaño. Ver el docstring de `wasmMemory.ts` y `computeWasmMemoryTotal`.

**Paso 0 corre antes que cualquier corrida y es la condición de parada del plan** (`runWasmStep0`): crea una `WebAssembly.Memory({initial:480})` (31.457.280 bytes exactos) en el hilo principal y en un worker anidado de verdad (un worker cuyo único hijo es otro worker, armado con dos `Blob`/`Worker` sintéticos — no hay forma de tener un worker anidado propio de la app sin abrir un documento), una compartida `initial:16, maximum:16, shared:true` (1.048.576 bytes), verifica que las tres desaparezcan tras soltar la referencia + GC forzado, mide si `Runtime.queryObjects` por sí solo (sin llamar a `collectGarbage`) libera una sonda de ~20 MB ya dereferenciada, y por último abre un P2 real y confirma que algún target `tesseract-*` reporte memoria > 0. Si algo de esto falla, `run-wasm.sh` aborta antes de gastar tiempo en las cuatro corridas de la campaña.

### Correr

```
./tests/perf/run-wasm.sh                          # Paso 0 + p2-run0 + p2-run1 + p2-run2 + p2-200p, en serie
ANONLY_WASM_RUNS="p2-run0" ./tests/perf/run-wasm.sh  # Paso 0 + una sola corrida medida
```

Salida en `.measure/wasm/<sesión>/`: `wasm-step0.json`, `wasm-p2-run0.json`… `wasm-p2-200p.json`, más los logs de cada invocación de Playwright. Nunca pisa una sesión anterior (mismo criterio que `run-ciclos.sh`).

## T-12 — opciones de sesión de NER sobre un documento real

Plan: `docs/roadmap/memoria/Ciclos_Y_Documentos_Reales_Plan.md` §4bis. `run-ner-opciones.sh` usa el mecanismo de T-8: cada brazo es un parche de una línea sobre `ner-engine/src/worker/kernel.ts` (`support/ner-arm-*.patch`), se construye una vez, y el `dist` se intercambia verificando su digest. Mide con `wasm-attribution.spec.ts` (`ANONLY_WASM_RUN=r1|r2`, `ANONLY_WASM_LABEL` para el nombre del reporte), que además deja una **huella de lo que NER detectó**: un SHA-256 calculado dentro de la app sobre página, tipo y caja de cada ocurrencia. El texto no sale de la app.

```
ANONLY_REAL_DOC_R1=/ruta/nativo.pdf ANONLY_REAL_DOC_R2=/ruta/escaneado.pdf ./tests/perf/run-ner-opciones.sh
```

Ojo al leer la memoria de WASM: **crece por escalones del 20 %**, así que un ahorro más chico que el escalón no cambia el tamaño visible.

## T-13 — tiempo real sobre documentos reales

`real-docs-timing.spec.ts` mide importación → `Ready` por fase **sin ningún instrumento de memoria** (ni sampler de RSS ni CDP), dos veces por instancia: la primera importación y una reapertura a los 5 s. `run-tiempos-reales.sh` corre R1 y R2, tres rondas, orden alternado. Plan: `docs/roadmap/memoria/Ciclos_Y_Documentos_Reales_Plan.md` §4ter.

```
ANONLY_REAL_DOC_R1=/ruta/nativo.pdf ANONLY_REAL_DOC_R2=/ruta/escaneado.pdf ./tests/perf/run-tiempos-reales.sh
```

El banco es una MacBook Air M1 sin ventilador: la primera corrida de una sesión puede salir hasta un 20 % más rápida que las siguientes.

## Comparativa externa — el repo contra un binario ya instalado

`external-baseline.spec.ts` mide tiempo y memoria **sin `__anonlyCore`**: el tiempo, del texto del `[role="status"]` (con un `MutationObserver` que registra cada etapa); la memoria, con el mismo `startMemorySampling` de H-10. Por eso sirve para un build de producción —un release instalado—, que el colector de T-10/T-13 no puede medir. `run-comparativa-externa.sh` alterna el build del repo (`repo`) y el binario de `ANONLY_EXT_EXE` (`installed`) sobre R1 y R2, tres rondas. Resultados y lectura: `docs/roadmap/mediciones/transversal/Banco_Windows_Comparativa_Medicion.md`.

```
ANONLY_REAL_DOC_R1=/ruta/nativo.pdf ANONLY_REAL_DOC_R2=/ruta/escaneado.pdf \
  ANONLY_EXT_EXE=/ruta/al/Anonly.exe ./tests/perf/run-comparativa-externa.sh
```

En Windows corre desde Git Bash, con un toolchain **nativo** aparte del de WSL (un binario `.exe` instalado no se puede lanzar desde WSL):

- Node 22 (`winget install OpenJS.NodeJS.22`) y pnpm por `corepack enable`, con su propio `node_modules`. Si la copia Windows del repo trae el `node_modules` de Linux, `pnpm install` falla con `EACCES` al purgarlo: borrarlo desde WSL con `rm -rf`, que no sigue symlinks.
- El postinstall de Electron no corre: ejecutar a mano `node install.js` dentro de `node_modules/.pnpm/electron@<versión>/node_modules/electron`.
- El perfil P2 de T-10 necesita `pnpm exec playwright install chromium` para generar su fixture.
- `systemMemoryPressure.ts` no tiene lector para `win32`: las corridas de Windows salen sin el chequeo de "RSS confundido".
- Finales de línea: desde 2026-09-26 `.gitattributes` fija `eol=lf`, así que una copia de Windows con `core.autocrlf=true` escribe los archivos con LF igual que macOS/Linux. Antes quedaban con CRLF y rompían todo lo que compara texto multilínea con `\n`: `mac-packaging.test.ts`, los `.snap` que aparecían modificados sin cambios, y el regex de `ner-batch-real.mjs`. Una copia de Windows anterior a ese cambio se reescribe una sola vez, con el árbol limpio: `git rm --cached -r . && git reset --hard`.
- Scripts con variables de entorno: desde ADR-186 `test:e2e`, `test:perf`, `test:stress` y `test:leak` usan `cross-env`, y corren también desde PowerShell o `cmd.exe`. Un script nuevo que necesite una variable de entorno usa `cross-env`, no el prefijo POSIX `VAR=valor`.

Antes de comparar dos versiones, verificar con `git diff <viejo> <nuevo> -- apps/react-client/src/components/toolbar/` que la etiqueta de estado no cambió, y ojo con **dónde cae "Listo"**: hasta `19b4d13` la toolbar lo mostraba justo en `Ready`; desde el hardening la pantalla de escaneo retiene hasta 1 s más (`SCAN_ADVANCE_PREWARM_GRACE_MS`). Para comparar `Ready` contra `Ready`, leer la marca de etapa de cada versión (informe §3.1).

## T-5 — Comparación OSD compartido (ADR-164)

Protocolo normativo: `docs/roadmap/ocr/T5_OSD_Compartido_Handoff.md` §3.
Nuevo arnés opt-in `osd-sharing.spec.ts` (implementación pendiente), fixture P2
congelado por SHA-256, checkouts BEFORE/AFTER separados y seis sesiones en orden
A1/B1, B2/A2, A3/B3, cada una frío/cerrar/caliente. Instrumento idéntico en ambos
builds, tamaño LSTM 2 fijo. Guardar directorios únicos por corrida y series
crudas; no pisar JSON previos. La ventana de memoria primaria es OCR, con pico
de suma simultánea, no suma de máximos por proceso. T-1 no ve memoria WASM.

El clasificador CDP histórico de dos hijos por OcrWorker no identifica la
nueva topología: no etiquetar al OSD único como LSTM por ser primer hijo.
Conservar topología y mapa de chunks del build, documentar cobertura. Los jobs
ocr-orient usan telemetría WORKER_JOB_* existente. La huella de palabras/cajas
se compara excluyendo ids/duraciones. M1 es solo contexto: ADR-157 libera OCR
entre frío y caliente. Las cifras históricas aquí conservadas no son el control
actual ni un ahorro prometido.

## ADR-179 — empaquetado experimental de NER

Opt-in. `ner-packaging.spec.ts` no forma parte de `pnpm test:perf` (que corre solo `pipeline-timing.spec.ts`) y se corre por archivo explícito. El runner
`run-ner-packaging.sh` valida y convierte el ONNX original en un entorno Python
aislado, construye A y B y corre primero el gate de compatibilidad/calidad
Chromium/WASM sobre el corpus de referencia. B usa el parche temporal
`support/ner-external-data.patch`; el runner lo revierte y restaura `dist-A`
incluso al fallar. No modifica `assets.lock.json` ni incorpora derivados al
producto. Requiere Python 3.12; `PYTHON312` permite indicar su ejecutable si
no está en `PATH`.

```sh
./tests/perf/run-ner-packaging.sh
ANONLY_NER_PACKAGING_GATE_ONLY=1 ./tests/perf/run-ner-packaging.sh
```

El reporte de calidad de B se coteja con A por documento y entidad, con
ocurrencias exactas; no le asigna la identidad de asset original que ADR-147
reserva a A. El gate de calidad requiere que exista la baseline
`tests/quality/baselines/reference-v1.json`. Solo una vez verdes los gates A y
B se habilita una medición intercalada; no se atribuye memoria con un gate rojo.

Cada `memory-<runId>.json` registra identidad real del dist y hashes servidos,
`runWasmAttribution` con intervalos RSS/heap/WASM, pressure del sistema, costo
observado de las sondas y una segunda medición `measureProfile` cold/hot. El
M1 publicado es `officialMemoryProfile.hot.m1Bytes`, contra la línea base
caliente asentada; el delta de la pasada fría se guarda por separado. La pasada
WASM conserva cinco segundos de carga tras `Ready`, luego observa 20 s tras
cerrar (15 s de `nerIdleDisposeMs` más margen). El perfil usa el fixture P2 de
50 páginas. Las tres lecturas A son controles repetidos entre corridas
intercaladas y sirven para estimar deriva; no son controles A/A pareados dentro
de una misma sesión. R1 no estaba disponible en el host de la corrida.

El M1/M2 oficial sale de `measureProfile`; la atribución WASM llega de la
pasada complementaria en el mismo proceso de cada brazo. No sumar ni restar
RSS, heap JS y WASM. Las sondas CDP WASM/heap pueden ocupar varios cientos de
milisegundos por lectura; sus duraciones, targets no observables y `partial`
quedan en el JSON para interpretar la resolución real.

## ADR-180 — PDFs pesados, render completo y exportación

Banco de caracterización opt-in del punto 3 de
`docs/roadmap/memoria/PDFs_Pesados_Y_Exportacion_Plan.md`. No forma parte de `pnpm
test:perf` cotidiano. Requiere los assets de modelo locales fijados en
`assets.lock.json`; antes del build, `pnpm assets:mirror` debe completar con
hashes válidos. Los perfiles H1/H2 generan PDFs de 6 páginas A4 con imágenes
1800×2544 px y fuente ≥8 MiB; C0 reutiliza el fixture existente de texto de
10 páginas. Hay que reservar espacio para los PDFs/exportaciones en
`.measure/fixtures/` y `.measure/heavy-export/`.

```sh
ANONLY_HEAVY_EXPORT=1 ./tests/perf/run-heavy-export.sh
```

La regeneración completa opcional verifica que los hashes H1/H2 publicados
pueden reproducirse fuera de la caché, sin modificar los archivos medidos:

```sh
ANONLY_VERIFY_HEAVY_FIXTURES=1 pnpm exec vitest run \
  tests/perf/support/heavyPdfFixtures.test.ts --testNamePattern "reproduce los hashes publicados"
```

El runner construye React/Electron y solo ejecuta
`heavy-export-memory.spec.ts`. Cada repetición usa una instancia nueva de
Electron y la secuencia intercalada H1, C0, H2; corre tres repeticiones por
perfil, más una prueba adicional de cancelación H1. Los JSON, PDFs descargados
y manifests de fixture quedan en `.measure/`; no se versionan. La comparación
visual PDF.js usa la misma escala y regiones de control del original y el
descargado, incluye un PDF blanco artificial como negativo, y comprueba
también marcadores/texto de fuente conocidos. M1 se rotula como ciclo de
exportación: su línea base fría incluye render/export/cierre y no se compara
numéricamente con M1 histórico de importación sola. Las sondas CDP heap/WASM
que fuerzan GC no corren dentro de las ventanas; el JSON lo marca como no
observado. RSS nativo y presión del sistema se conservan con sus límites.

## ADR-185 — Gates `test:leak` y `test:stress`

Los gates corren sobre el shell Electron empaquetado, con `VITE_E2E=1`, build
fresco y assets first-party de `assets.lock.json` espejados. `test:stress`
corre en CI en un job macOS propio; `test:leak` corre solo en local desde
ADR-235. Localmente se lanzan con:

```sh
pnpm test:leak
pnpm test:stress
```

`test:leak` ejecuta L1 (diez P1 encadenados), L2 (diez P2 escaneados de 50
páginas) y L3 (diez P1 con 90 s de reposo). Cada régimen abre su propia
instancia. Los informes JSON se escriben bajo `.measure/leak/`. El veredicto
solo bloquea por crecimiento de workers o heap principal con GC según T-9;
RSS queda diagnóstico. `heap.unreadableCount` también queda en el informe:
pthreads ONNX pueden ser ilegibles por CDP aunque el inventario de workers y
el heap principal estén completos.

`test:stress` mide P2 escaneados de 50 y 200 páginas, cada uno en una instancia
propia con ciclo frío y caliente. Comprueba calidad de las cuatro
importaciones, incluidos grupos en todas las páginas centinela (hasta la 40
y la 190), y compara por temperatura M2 (≤3×) y tiempo (≤8×). El resumen
numérico queda en el log y bajo `.measure/stress/`, sin el contenido de los
perfiles. Los umbrales son
centinelas relativos del host de la corrida, no el presupuesto contractual de
memoria de §1. Los gates pueden tomar decenas de minutos y CI no conserva PDFs,
trazas ni artefactos de contenido.

## Memoria incremental del pool OCR en macOS (2/3/4)

`bash tests/perf/run-ocr-memory.sh` ejecuta la comparación cerrada en
`docs/roadmap/rendimiento/Perfiles_Rendimiento_Revision.md` §«Protocolo adicional macOS».
Requiere `ANONLY_REAL_DOC_R2` con una entrada local legible; el nombre que
recibe Electron es neutro. `ANONLY_OCR_POOL_OUTPUT_DIR` elige una carpeta
nueva bajo `.measure/ocr-memory/`. No permite continuar ni sobrescribir una
tanda. `ANONLY_OCR_MEMORY_PILOT=1` ejecuta solo el piloto P2 con 2/4 plazas.

El runner construye una vez, verifica el paso 0 WASM, identifica los chunks
LSTM/OSD por sourcemap y corre 36 importaciones frías intercaladas en P2/R2:
18 con RSS natural (150 ms, sin CDP) y 18 con tres snapshots de WASM/heap al
terminar OCR. La barrera de `processSession` vive exclusivamente en el arnés;
retiene el retorno antes de la baja determinística y se libera en `finally`.
Los snapshots son memoria del pool ocioso retenido y heap después de GC;
no son picos activos de memoria nativa. No se resta WASM/heap de RSS.

`support/summarize-ocr-memory.mjs` exige los 36 reportes y 54 snapshots
completos, vuelve a sumar la evidencia por target y verifica calidad exacta
contra el control OCR2 de cada ronda. Un fallo, suspensión, cobertura parcial
o cambio de build impide aceptar la campaña. `summary.json` conserva rangos,
medianas e incrementos. Se inhibe reposo y la copia de snapshots ARIA de
Playwright; se registran presión/swap y se restauran los dist previos con
verificación de hash. Fuentes, defaults y presupuestos de producto permanecen
sin cambios.

## Campaña de DPI descendente del OCR (`ocr-dpi-down`, `ultra-dpi`)

**Campaña cerrada el 2026-10-01:** la fase 1 se corrió en Windows, ningún brazo pasó y la
resolución no se baja (`docs/roadmap/mediciones/ocr/DPI_Descendente_Fase1_Windows_2026-10-01.md`).
El arnés queda para una eventual reapertura, que pide una regla nueva con control de
perturbación.

Arnés de `docs/roadmap/ocr/OCR_DPI_Descendente_Campana_Plan.md`: ¿puede el OCR leer a 250
o 200 dpi un escaneo de 300 dpi nativos sin perder detecciones, y cuánta memoria y
tiempo ahorra? Dos fases, las dos en **Windows nativo (Git Bash)**, que es el banco que
decide. En macOS el arnés solo sirve de humo: sus números no se informan ni se comparan
con los de Windows (el rasterizado con GPU cambia los píxeles que recibe Tesseract).

El arnés no cambia producto: aplica `ocr.dpi` por el canal de overrides de ADR-155
(`installEngineOverrides`) y el Core reconoce a `min(ocr.dpi, tope de la página)`
(ADR-163). El DPI efectivo de **cada** despacho `ocr-page` se demuestra con el observador
de transporte de ADR-190 (`support/adr190Browser.ts`); una celda o corrida cuyo DPI
efectivo no es el esperado queda **inválida**, y un brazo cuyo DPI efectivo no es el
pedido (p. ej. `300` y `250` sobre un escaneo de unos 200 dpi) se marca «no efectivo en
este corpus», no como fallo.

### Primer paso en Windows: los dos humos

Antes de gastar la matriz (Git Bash, sin WSL, sin Playwright ni Vitest abiertos, producto
sin cambios sin commitear en `packages/` y `apps/`):

```bash
pnpm install && pnpm assets:mirror
# Fase 1 (calidad): S10 con los brazos 300 y 150 (tres celdas, unos minutos)
ANONLY_OCR_DPI_DOWN_SMOKE=1 ./tests/perf/run-ocr-dpi-down.sh
# Fase 2 (tiempo y memoria): P2H, 2 reconocedores, 300 y 200 dpi (dos corridas de tiempo)
ANONLY_OCR_POOL_DPI_SMOKE=1 ANONLY_OCR_POOL_PHASE=ultra-dpi ./tests/perf/run-ocr-pool.sh
```

Cada humo construye, corre, escribe sus archivos y agrega. El de la fase 1 tiene que
mostrar `complete=true`, `armEffective: true` en las tres celdas, el brazo `150` perdiendo
entidades que el `300` detecta y `sleep-detection.json` con `available: true`. El de la
fase 2 imprime `complete=n/a` (le faltan rondas a propósito); lo que se mira es que cada
JSON traiga `dpiEvidence.dispatch.effectiveDpis` igual al DPI pedido y que la reserva
estimada baje con el DPI. `ANONLY_OCR_POOL_DPI_SMOKE=2` agrega una corrida de memoria
(RSS natural) y una de cancelación. Humos con otros corpus:
`ANONLY_OCR_DPI_DOWN_CORPUS=SR`, `ANONLY_OCR_POOL_DPI_PROFILES=SR`.

### Fase 1: calidad (`run-ocr-dpi-down.sh`, `ocr-dpi-down.spec.ts`)

```bash
# Matriz completa: S12 S10 S8 S6 SD1..SD5 SE SR (+ R2 y R3 si están), brazos 300 250 200 150
./tests/perf/run-ocr-dpi-down.sh
# Con los reales (las comillas simples conservan las barras; sirve también /c/ruta/R2.pdf)
ANONLY_REAL_DOC_R2='C:\ruta\neutra\R2.pdf' ./tests/perf/run-ocr-dpi-down.sh
# Un corpus o unos brazos (p. ej. repetir un corpus invalidado, en otra carpeta)
ANONLY_OCR_DPI_DOWN_CORPUS="S8 SD1" ANONLY_OCR_DPI_DOWN_ARMS="300 200" ./tests/perf/run-ocr-dpi-down.sh
```

Una instancia fría de Electron por celda (corpus x brazo), un reconocedor
(`ocrPoolSize: 1`), NER activado. El brazo `300` se corre **dos veces** por corpus: la
repetición 1 es la referencia y la 2 mide cuánto varían las cajas entre dos corridas
idénticas. El runner invoca Playwright una vez por corpus (la referencia vive en memoria
de ese proceso, que es lo que permite comparar los reales sin escribir su contenido) y
vigila suspensión antes y después de cada corpus: un evento lo invalida entero.

Variables de entorno:

| Variable                         | Qué hace                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `ANONLY_OCR_DPI_DOWN_SMOKE`      | `1`: humo (corpus `S10`, brazos `300 150`)                                                     |
| `ANONLY_OCR_DPI_DOWN_CORPUS`     | Corpus a medir, separados por espacio (`S12 S10 S8 S6 SD1 SD2 SD3 SD4 SD5 SE SR R2 R3`)                         |
| `ANONLY_OCR_DPI_DOWN_ARMS`       | DPI de los brazos (por defecto `300 250 200 150`); el `300` va siempre primero                 |
| `ANONLY_OCR_DPI_DOWN_MIN_COVERAGE` | **Solo para explorar.** El umbral de cobertura del criterio 2 es 0,95, constante del arnés (decisión del humano, 2026-10-01) y se aplica sin la variable. Otro valor, o uno que no sea un número entre 0 y 1, se acepta pero **ningún brazo sale `pasa`** (quedan `indeterminado`), con la salvedad `min-coverage-override` o `min-coverage-invalid` y `cobertura=<valor>(EXPLORATORIO)` en la línea final. `summary.json` registra el valor crudo, el efectivo y si es el oficial |
| `ANONLY_OCR_DPI_DOWN_ALLOW_PARTIAL` | `1`: seguir aunque falte `R2` (la matriz sale `parcial`). Sin esta variable y sin `R2`, el runner corta al inicio, antes del build; el humo no la necesita |
| `ANONLY_OCR_DPI_DOWN_DRY_RUN`    | `1`: valida argumentos, escribe `ocr-dpi-down-run.json` y sale sin medir |
| `ANONLY_OCR_DPI_DOWN_OUTPUT_DIR` | Carpeta de salida nueva (por defecto `.measure/ocr-dpi-down/<fecha>`); no se pisa una existente |
| `ANONLY_REAL_DOC_R2`, `_R3`      | Rutas absolutas de los reales. Sin la variable, o con una ruta ilegible, el corpus se saltea y queda dicho |

**Qué produce** (en `.measure/ocr-dpi-down/<carpeta>/`, ignorada por git):
`ocr-dpi-down-cell-<corpus>-d<dpi>-rep<n>.json` por celda; `ocr-dpi-down-run.json`
(corpus incluidos, saltados, brazos, umbral); `summary.json`; `validity.json`,
`caveats.json` y `sleep-detection.json`; `campaign.log`, `playwright.log`,
`system-pressure.txt`; commit, estado, hash del árbol de producto y de `tests/`, host,
digest del build. Cada celda lleva: DPI efectivo por despacho y topes de página;
entidades por tipo (esperadas, detectadas, perdidas, agregadas) contra la verdad
(sintéticos) y contra el brazo `300` repetición 1; recall y precisión de tokens; cobertura
de la caja de referencia por cada entidad común; veredicto del OSD con su `inkRatio`, pasos de
recuperación, `upscale` y `unreadableInk`; y los motivos de invalidez. **Los registros de
los reales llevan solo conteos por tipo, distribuciones y huellas**: nunca texto, valores
de entidades, nombres de archivo ni rutas (el spec descarta las listas con valores y no
escribe `ocrWords`); solo los sintéticos traen `syntheticDetail` con lo perdido y agregado.

El resumen (`support/ocrDpiDownSummary.ts`, ejecutado con `tsx` desde
`support/summarizeOcrDpiDownCli.ts`) aplica la regla de §6 y da, por brazo, uno de cuatro
veredictos. **Solo dice `pasa` cuando midió todo lo que la regla exige; lo ausente, lo
inválido y lo indeterminado nunca cuentan a favor.**

- `parcial`: la matriz no está completa (§6.1). Corpus que deciden: `S12`, `S10`, `S8`, `SE`,
  `SR`, `R2` y `SD1` a `SD5` juntas (`S6` no decide; `R3` decide solo si está en la
  matriz). Falta un corpus, una celda de uno de ellos, el brazo `300` o el `150`, es un humo
  (`smoke: true`), un subconjunto de corpus o no hay `ANONLY_REAL_DOC_R2`: todos los brazos
  salen `parcial`, con los motivos en `matrix.reasons` y `PARCIAL` en la línea final. El
  runner corre igual sin `R2`.
- `no-pasa`: falla algún criterio en algún corpus que decide.
- `indeterminado`: no falla ninguno, pero algún corpus o criterio quedó indeterminado (celda
  inválida, piso del control, umbral de cobertura distinto del oficial, entidad común sin
  caja medible, brazo efectivo solo en parte de las páginas o no efectivo en algún
  sintético, control discriminante sin cumplir).
- `pasa`: matriz completa, control discriminante en orden y los tres criterios cumplidos en
  todos los corpus donde el brazo se evalúa.

**DPI efectivo (§6.1).** Es por página (`effectivePages` en cada resultado). Si en ninguna
página de un real el DPI efectivo es el pedido (`250` sobre `R2`), el brazo **no se evalúa
ahí** y la línea final lo nombra (`no-evaluado=250@R2`); su despacho es el de `300`, así que
si aun así difiere del control en entidades queda como `controlInconsistencies` y la
salvedad `control-inconsistente`, sin cambiar el veredicto del brazo ahí. Si se aplicó en
unas páginas y en otras no, el corpus es `indeterminado` y el informe dice en cuántas. En
los sintéticos (300 dpi nativos) todo brazo tiene que ser efectivo: uno que no se evalúa en
alguno que decide queda `indeterminado`.

1. **Entidades.** Corpus limpios y reales, cada uno por separado: *piso del control* (las dos
   repeticiones de `300` detectan exactamente lo mismo y, en sintéticos, al menos el 90 % de
   la verdad; si no, el corpus queda `indeterminado` y se revisa el fixture,
   `controlFloor`); el brazo no pasa si pierde una sola entidad que `300` detecta. `SD`, las
   cinco variantes juntas (80 entidades): piso del control al 90 % de las 80, si no
   `indeterminado`; el brazo no pasa si su total de pérdidas contra la verdad supera al de
   `300`, y con un total igual o menor pasa (`sd`; el detalle por variante se informa y no
   decide; no hay compensaciones ni «no concluyente»; `sd.perVariant` lista, por variante,
   qué entidades de la verdad perdió cada uno, `lostByControl` y `lostByArm`, solo en
   sintéticos: con totales un brazo puede pasar habiendo perdido entidades que `300` lee si
   `300` pierde otras tantas, y el piso permite hasta 8 de cada lado). Lo que `300` ya pierde contra la
   verdad no se le carga al brazo y queda en `controlIncompleteCorpora`. El resumen
   muestra **siempre**, por corpus y brazo (incluido `300`), las pérdidas contra la verdad
   (`entitiesLostVsTruth`) además de las pérdidas contra `300` (`entitiesLostVsControl`).
2. **Cajas: cobertura**, la fracción del área de la caja de referencia (la de `300`) que queda
   dentro de la del brazo (una caja que crece no penaliza). El brazo no pasa si alguna
   entidad queda bajo 0,95; con una entidad común sin caja medible, el criterio es
   `indeterminado`; un umbral distinto del oficial deja a todos `indeterminado`. La cobertura
   entre las dos repeticiones de `300` va en `controlVariation`.
3. **Cadena de ADR-190.** El brazo no pasa si tiene más páginas con `unreadableInk` o más
   pasos de recuperación que la peor de las dos repeticiones de `300` en el corpus.

`S6` se informa aparte (`nonDecidingCorpusReport`) y no decide. **Control discriminante
(§6.5):** `150` tiene que perder al menos una entidad que `300` detecta en algún corpus que
decide **donde `150` fue efectivo** (`S6` no cuenta, ni un corpus donde no se despachó a
150 dpi). Si no pierde ninguna, sea cual sea su veredicto,
`discriminantControlFailed` es `true`, la línea final dice `DETENER-CAMPANA=true` y ningún
brazo sale `pasa`. Una celda ausente, inválida (sin `Ready`, sin despacho, DPI efectivo
distinto del esperado, NER sin terminar, fuente sintética que no es de 300 dpi, hash de
fixture distinto) o de un corpus invalidado por el runner deja ese corpus `indeterminado` y
`complete: false`; nunca es un cero.

**Continuaciones.** Cada corpus se toma **entero de una sola carpeta**: la última que lo
tenga completo y sin invalidar; si ninguna lo tiene completo, la última no invalidada que
tenga alguna celda, y el corpus queda incompleto (nunca se mezclan celdas de carpetas
distintas dentro de un corpus). `validity.json` se aplica **por carpeta** (`corpus-<ID>`
invalida ese corpus solo ahí): si solo carpetas que invalidaron el corpus lo tienen, sus
celdas salen inválidas, no ausentes. La detección de suspensión y las salvedades de **todas**
las carpetas llegan al resumen: `available` es `true` solo si lo fue en todas las que
aportan celdas, y una continuación sin detección deja la salvedad. Lanzar el corpus de
nuevo en otra carpeta (`ANONLY_OCR_DPI_DOWN_CORPUS=... ANONLY_OCR_DPI_DOWN_OUTPUT_DIR=...`) y
agregar con las dos, en orden. `S6` ausente deja la salvedad `s6-ausente` y `S6-AUSENTE` en la
línea final. Para reagregar sin volver a medir (un umbral distinto de 0,95 es solo exploratorio):

```bash
ANONLY_OCR_DPI_DOWN_MIN_COVERAGE=0.95 pnpm exec tsx tests/perf/support/summarizeOcrDpiDownCli.ts <carpeta> <carpeta> [continuación...]
```

**Corpus** (todos a 300 dpi nativos; el PDF se genera en un Chromium aparte que se cierra
antes de medir y se cachea en `.measure/fixtures/`, con corpus, tamaño de letra,
degradación, giros y escala en la clave):

- `S12`, `S10`, `S8`, `S6`: una página A4, Helvetica a 12, 10, 8 y 6 pt, con las mismas 16
  entidades (4 nombres para NER; 2 DNI, CUIT, teléfono, email, fecha, IBAN para Regex; CUIT
  e IBAN con dígitos verificadores válidos), cada una en un renglón propio, repartidas en
  la página; el relleno crece al achicar la letra. Los valores los reconocen los patrones
  por defecto de `regex-engine` (lo verifica un test).
- `SD1` a `SD5`: `S10` degradado de forma determinista al rasterizar (no dentro de la app),
  **cinco variantes que difieren solo en la semilla del ruido** (190001 a 190005), cada una
  con su fixture, su hash y su cache. **La receta no se calibra contra ningún brazo**: se
  fijó por su aspecto, como una fotocopia legible para una persona (`photocopy-v2`):
  desenfoque gaussiano de 1,0 px (0,085 mm a 300 dpi, menos que el de un escáner de
  oficina), negro llevado a 40/255 y blanco a 235/255 (papel gris y tóner flojo, relación
  de luminancia de casi 6 a 1, bien legible a simple vista) y ruido gaussiano de σ = 6
  niveles (~2,4 % del rango: granulado visible que no se come los trazos). Todo en JS, sin
  filtros del canvas, para no depender de la GPU. Si a 300 dpi pierde entidades, se
  informa: no es un requisito que no pierda. (La receta anterior, calibrada hasta que `300`
  leyera todo, dio un resultado no monótono con el DPI y se descartó.) El doble control de
  `300` (dos corridas idénticas) se hace solo en `SD1`. **Dato del corpus:** el `inkRatio`
  del OSD da 1 en `SD`, porque el ruido deja sin píxeles de blanco puro y el predicado de
  ADR-190 cuenta como tinta cualquier píxel que no lo sea; ADR-190 nunca considera escasa
  esta página. Queda en `corpusFacts` del resumen y en cada celda (`chain.osd`); no se
  «arregla» recortando el ruido. El hash del fixture va en cada celda (`fixtureSha256`) y el
  resumen verifica que sea el mismo en todas las celdas de un corpus; si una variante se
  regeneró distinta a mitad de campaña, sus celdas quedan inválidas
  (`fixtureHashMismatches`, `FIXTURE-REGENERADO` en la línea final).
- `SE`: dos páginas de dos renglones (nombre y DNI) a 10 pt, la primera a 0° y la segunda
  girada 180° al rasterizar.
- `SR`: 20 páginas A4 con la **forma de R2** (palabras por página 290, 300, 335, 280, 270,
  315, 340, 350, 385, 295, 360, 330, 295, 290, 305, 355, 285, 150, 60 y 0; densidad de R2
  redondeada a 5, constantes del generador `support/ocrDpiDownSr.ts`), Helvetica 12 pt con
  interlineado 1,5 (18 pt) y márgenes de 50 pt (la página de 385 palabras usa 39 de los 41
  renglones: no hizo falta tocarlos), 9 entidades por página, texto inventado con semilla
  `sr-v1`. La última página queda en blanco. Copia la densidad, no el contenido ni la
  calidad de un escaneo real: **no reemplaza a un real a 300 dpi**.
- `R2` (real, de unos 200 dpi nativos, tope de página medido 201: `300` y `250` son el mismo
  despacho, y `200` baja 1 dpi) y `R3` (real a 300 dpi, opcional): por `ANONLY_REAL_DOC_R2` y `_R3`.

**Tamaño y duración.** Con todos los corpus sintéticos son 51 celdas: 6 corpus (`S12`, `S10`,
`S8`, `S6`, `SE`, `SR`) x 5 celdas, `SD1` con 5 y `SD2` a `SD5` con 4 cada una (`300` dos
veces solo en `SD1`; `250`, `200`, `150` una). `R2` agrega 5 y `R3`, otras 5. En la Mac una celda
de una página tardó entre 15 y 40 s y una de `S6` unos 40 s más por la recuperación del OSD;
una de `SR` va de 1,5 a 3 min por celda a 300 dpi con un reconocedor. Estimación para el
i5-12400: de 2 a 3,5 horas la matriz sin reales, más lo que tarde `R2`, más el build.

### Fase 2: tiempo y memoria (`run-ocr-pool-dpi.sh`, fase `ultra-dpi`)

La fase `ultra` con una dimensión de DPI. `ANONLY_OCR_POOL_PHASE=ultra-dpi
./tests/perf/run-ocr-pool.sh` delega en `run-ocr-pool-dpi.sh` (o se lo invoca directo); las
fases `ultra`, `profiles-gap` y las demás no cambian. Reconocedores 2, 4 y 6, todos con
128 MiB de presupuesto de imágenes vivas; corpus `P2H` (20 páginas a 300 dpi, texto de P2),
`SR` y `R3` si existe. **La lista de DPI es un parámetro**: la decide el planificador con el
resultado de la fase 1.

```bash
# Tanda completa con los DPI que pasaron la fase 1 (300 siempre: es el control)
ANONLY_OCR_POOL_PHASE=ultra-dpi ANONLY_OCR_POOL_DPI_ARMS="300 250 200" ./tests/perf/run-ocr-pool.sh
# Con R3
ANONLY_OCR_POOL_PHASE=ultra-dpi ANONLY_REAL_DOC_R3='C:\ruta\neutra\R3.pdf' ./tests/perf/run-ocr-pool.sh
```

| Variable                        | Qué hace                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `ANONLY_OCR_POOL_DPI_ARMS`      | DPI a medir (por defecto `300 250 200`); tiene que incluir `300`                           |
| `ANONLY_OCR_POOL_DPI_POOLS`     | Reconocedores (por defecto `2 4 6`); tiene que incluir `2` (referencia de las huellas)     |
| `ANONLY_OCR_POOL_DPI_PROFILES`  | Corpus (por defecto `P2H SR R3`); `R3` sin variable se saltea y queda dicho                |
| `ANONLY_OCR_POOL_DPI_SMOKE`     | `1`: humo (`P2H`, 2 reconocedores, `300 200`, una corrida de tiempo por combinación); `2`: más una de memoria y una de cancelación |
| `ANONLY_OCR_POOL_OUTPUT_DIR`    | Carpeta nueva (por defecto `.measure/ocr-pool/<fecha>-dpi`)                                |
| `ANONLY_REAL_DOC_R3`            | Ruta absoluta del real a 300 dpi (opcional)                                                |

Por corpus y combinación (reconocedores x DPI), como en `ultra`: tres rondas de tiempo
intercaladas (adelante, al revés y rotadas), tres instancias frías de RSS natural del árbol
(fase `pool-rss`, cada 150 ms, sin CDP ni barrera), huellas de OCR, NER y Grouping contra
`dpi 300` con dos reconocedores del mismo corpus y la misma ronda, ocupación pico y una
cancelación con trabajo activo (fuera de SLA se conserva y se marca). Cada corrida lleva
`dpiEvidence` (DPI efectivo por despacho, pasos de recuperación, `upscale`, tinta ilegible)
y pide el override con el DPI (`-d<dpi>` en el run ID y en el nombre del artefacto); un DPI
efectivo distinto del esperado invalida la corrida.

**Qué produce** (`.measure/ocr-pool/<carpeta>/`): `ocr-pool-<tipo>-<pool>-<corpus>-d<dpi>-r<n>.json`
(la memoria queda como `ocr-pool-pool-rss-...`), `ocr-pool-dpi-run.json`, `validity.json`,
`caveats.json`, `sleep-detection.json`, presión del sistema y `summary.json`
(`support/ocrPoolDpiSummary.ts` vía `support/summarizeOcrPoolDpiCli.ts`). El resumen da, por
corpus, DPI y reconocedores: medianas de `Ready` y de OCR, mediana del pico de RSS, ocupación
(si alcanzó el tamaño del pool), reserva estimada por página y cuántas páginas entran en
128 MiB (con 300 dpi tres; con 200, ocho), DPI efectivo, huellas contra la referencia
(deben coincidir con el DPI de control; con otro DPI se informa si difieren), cancelación y
el ahorro contra el mismo pool a 300 dpi (`versusControlDpi`: cociente de RSS, delta en
bytes, cocientes de OCR y de `Ready`). Sale con 1 si no está completo. **Con P2H y SR no se
afirma ocupación** (el presupuesto puede frenar, y eso es lo que se mide).

**Tamaño y duración.** Con la lista por defecto son 9 combinaciones por corpus: 27 de
tiempo, 27 de memoria y 9 de cancelación = 63 corridas por corpus (P2H y SR: 126). En la Mac,
con 2 reconocedores, `P2H` tardó 16 s a 300 dpi y 9 s a 200; `SR` 59 s y 52 s. Estimación
para el i5-12400: de 1 a 1,5 horas por corpus.

### Qué mirar en la primera corrida

1. `campaign.log` sin `ABORTA`; `sleep-detection.json` con `available: true` y `caveats.json`
   ausente o con salvedades que se entiendan. Una salvedad no cambia `complete`, pero hay que
   leerla (`validityCaveats` en `summary.json` y al final de la línea).
2. Fase 1: en cada celda `dispatch.effectiveDpis` es el DPI del brazo, los topes de página
   son ~301 (la fuente de 300 dpi) y `armEffective` es `true` (salvo `R2`).
3. Mirar `controlIncompleteCorpora` (lo que `300` ya pierde contra la verdad; en `SD` ya no es
   un requisito que no pierda). En la Mac, `S6` perdió a 300
   dpi el email `contacto.estudio@example.org` aunque el recall de tokens era 1 (el `@`): si
   pasa también en Windows es un hallazgo del producto o del fixture, no un brazo.
4. `150` pierde entidades en algún corpus (en la Mac, los dos emails de `S10`); si no
   (`DETENER-CAMPANA=true`), parar y revisar el instrumento.
5. Cadena de ADR-190: en la Mac, `S6` dispara un paso de recuperación (el OSD da 180 sobre
   una página derecha); mirar si pasa lo mismo y a qué DPI.
6. `controlVariation.overallCoverage`: la cobertura entre las dos corridas de `300`.
   `thresholdBelowControlVariation` avisa si el umbral queda por debajo de lo que varía el
   propio control.
7. `SR`, página en blanco: se despacha OCR (0 palabras, sin `unreadableInk`, sin fallo);
   queda registrado en las celdas y en las corridas de la fase 2.
8. Fase 2: `reservation.perPageBytes` baja con el DPI, `pagesAdmittedAt128MiB` sube,
   `fingerprintsVsReference` coincide a 300 dpi con cualquier pool (`qualityExactAtControlDpi`)
   y `invalidRuns` está vacío.
9. En los reales, abrir un JSON de celda y confirmar que no hay texto ni valores (solo
   conteos por tipo, distribuciones y huellas).
10. Tope de página de los sintéticos: se espera ~301 (la fuente de 300 dpi; el 300 se pide y
    sale a 300). Si en Windows sale 299, el fixture se sigue aceptando (tolerancia de ±1 dpi)
    pero el brazo `300` sale a 299: el DPI efectivo es `min(pedido, tope)` y la celda queda
    «no efectiva» para `300`; revisar el resumen antes de seguir.
11. Los hashes de los fixtures (`fixtureSha256`) van a diferir de los de la Mac: el
    rasterizado del texto depende de la plataforma. Lo que importa es que sean iguales en todas
    las celdas de un corpus; si no, `fixtureHashMismatches` y `FIXTURE-REGENERADO`.
12. Si NER no reconoce los nombres de `SR` a 300 dpi, el corpus queda `indeterminado` por el
    piso del control (`controlFloor.SR`), no aprobado ni reprobado: es un hallazgo.
13. La referencia de los reales vive solo en la memoria del proceso de cada corpus (no se
    escriben valores): si el proceso muere a mitad de un corpus real, sus celdas siguientes
    quedan sin comparación y el corpus `indeterminado`. Los sintéticos rehidratan la
    referencia desde el JSON de la celda.

## Emails en escaneos de DPI nativo bajo (`ocr-emails-native`, M-E1)

`docs/roadmap/hardening/Confianza_1.0.x_Plan.md`, Frente 2. La campaña de DPI descendente tomaba
escaneos de 300 dpi nativos y **forzaba** `ocr.dpi` a 250, 200 o 150, y perdía emails porque el OCR
leía la `@` como `Q`. Esta campaña es al revés: los mismos textos sintéticos (`SR`, `S12`, `S10` y
`S8`) se **rasterizan** a 300 (control), 200 y 150 dpi nativos y se leen con la configuración por
defecto, **sin forzar `ocr.dpi`**. El Core lee a `min(ocr.dpi, tope nativo de la página)` (ADR-163),
así que un escaneo de 200 dpi se lee a 200. La pregunta: ¿un escaneo cuya resolución nativa ya es
baja pierde emails, con qué frecuencia y con qué lecturas?

```bash
# Humo: S10 a 300 y 150 dpi, una repetición
ANONLY_OCR_EMAILS_NATIVE_SMOKE=1 ./tests/perf/run-ocr-emails-native.sh
# Campaña: SR S12 S10 S8 x 300, 200 y 150 dpi nativos x 2 repeticiones (24 celdas, unos 14 min)
./tests/perf/run-ocr-emails-native.sh
```

Es un runner propio (`run-ocr-emails-native.sh`, `ocr-emails-native.spec.ts`) sobre el preámbulo
común `support/ocr-campaign-common.sh`: no toca ninguna campaña ni fase existente. Mismas guardas de
validez (producto sin cambios en `packages/` y `apps/`, otro Playwright o Vitest activos, detección y
prevención de suspensión, artefactos que no se sobrescriben), una instancia fría de Electron por celda,
en serie, un reconocedor y NER activado (igual que la campaña anterior, para que los números se
comparen). Solo sintéticos: no usa `ANONLY_REAL_DOC_*`.

| Variable                          | Qué hace                                                              |
| --------------------------------- | --------------------------------------------------------------------- |
| `ANONLY_OCR_EMAILS_NATIVE_SMOKE`  | `1`: humo (`S10`, 300 y 150 dpi, una repetición)                       |
| `ANONLY_OCR_EMAILS_NATIVE_SET`    | `sd`: M-E2, los textos con degradación de fotocopia `SD1 SD2 SD3 SD4 SD5` (sin valor, M-E1) |
| `ANONLY_OCR_EMAILS_NATIVE_CORPUS` | Corpus sintéticos, también `SD1` a `SD5` (por defecto los de `SET`: `SR S12 S10 S8`) |
| `ANONLY_OCR_EMAILS_NATIVE_DPIS`   | DPI nativos (por defecto `300 200 150`)                                |

**M-E2: textos con degradación de fotocopia.** La misma campaña sobre `SD1` a `SD5` (`S10` con la
receta `photocopy-v2`: desenfoque gaussiano, pérdida de contraste y ruido con semilla fija; las cinco
variantes difieren solo en la semilla). Se corre con `ANONLY_OCR_EMAILS_NATIVE_SET=sd
./tests/perf/run-ocr-emails-native.sh` (30 celdas, unos 10 min; el humo, `ANONLY_OCR_EMAILS_NATIVE_SMOKE=1`
con `SET=sd`, usa `SD1`). Sin `SET` el runner hace lo de M-E1. **Cómo se aplica la degradación a un
DPI nativo distinto de 300:** la receta es la misma, con los mismos parámetros, y se aplica al
raster de ese DPI (`scannedPdf.ts`, sobre el canvas ya renderizado a `dpi / 72`). Esos parámetros
están en **píxeles**, no en milímetros (desenfoque σ = 1 px, ruido σ = 6 niveles por píxel, ambos
sin escalar): a 200 y 150 dpi el mismo píxel es físicamente más grande (0,127 y 0,169 mm contra 0,085
mm a 300) y el glifo tiene menos píxeles, así que **la degradación relativa al texto crece al bajar
el DPI** y las celdas de 200 y 150 no son la «misma fotocopia» que la de 300. Tampoco el ruido: la
semilla es la misma pero el campo de píxeles es otro. Está fijado en
`ocrDpiDownFixtures.test.ts` y no se adaptó; si se quiere una receta en unidades físicas es otra
medición.

**El DPI nativo forma parte de la clave del fixture** (`fixtureCacheKey(truth, nativeDpi)` y la escala
en el hash de `scannedFixtureHash`): `ocr-dpi-down-<corpus>-fs<pt>-<dpi>dpi-<hash>.pdf` en
`.measure/fixtures/`. A 300 la clave es la de siempre, así que los fixtures de la campaña anterior se
reutilizan sin cambios.

**Validez de la celda** (una celda inválida se escribe, se lista y no entra a ningún total; no se
«arregla»): la cadena de ADR-190 observada (`ready`, OSD leído, NER terminado), pool, tope de imágenes
vivas y NER como se fijaron, **`ocr.dpi` efectivo del Core igual a 300** (si el default cambia, la
premisa cambió), el tope nativo de cada página dentro de ±1 dpi del DPI nativo pedido y el DPI de
**cada** despacho `ocr-page` también dentro de ±1 dpi del nativo. El tope sale de píxeles sobre puntos
y redondea: un escaneo de «150 dpi» da tope 151 y se despacha a 151; el de 300 da 301 y se despacha a
300 (`min(300, 301)`).

**Qué registra cada celda** (`ocr-emails-native-cell-<corpus>-n<dpi>-r<n>.json`):

- Emails esperados, detectados, perdidos y agregados contra la verdad del sintético, y lo perdido y
  agregado de los demás tipos de entidad (con valores: son inventados).
- Para cada email perdido, cómo lo leyó el OCR, clasificado por
  `support/ocrEmailsNativeReading.ts::classifyLostEmail` (pura, con tests) sobre el texto de **su**
  página: `at-as-q` (la `@` leída como `Q`, el resto intacto), `dot-as-space` (cada punto del nombre,
  antes de la `@`, leído como espacio o como punto seguido de espacio), `at-as-q-and-dot-as-space`
  (las dos cosas), `intact-in-text` (la dirección está escrita tal cual y no se detectó: la causa no
  sería el OCR), `other-reading` (cualquier otra, con el fragmento del texto más parecido, por
  distancia de edición acotada al 40 %) y `not-found` (nada parecido). Se compara sin distinguir
  mayúsculas; los puntos del dominio no cuentan como «punto del nombre». Se guarda el fragmento leído.
- **Cota de falsos positivos de una regla tolerante**: las cadenas del texto leído con la forma
  `^[A-Za-z0-9][A-Za-z0-9._%+-]*Q(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$` (una cadena entre espacios, sin
  puntuación en los bordes, con `Q` mayúscula; con varias `Q` vale la última con un dominio a la
  derecha). Se reconstruyen cambiando la `Q` por `@` y se clasifican contra los emails de la verdad de
  la página: `recoverable` (es exactamente uno), `partial-of-truth` (es el final de uno: un espacio
  partió el nombre) y `unrelated` (no es ninguno: la cota de falsos positivos).
- DPI efectivo de cada despacho, tope de cada página, cadena de ADR-190 (OSD, pasos de recuperación,
  upscale, tinta ilegible), puntaje de tokens y el texto leído con su hash (sintético: permite
  reclasificar sin volver a medir).

**Qué produce** (`.measure/ocr-emails-native/<fecha>/`, ignorada por git): las celdas,
`ocr-emails-native-run.json`, `validity.json` y `caveats.json` si corresponden,
`sleep-detection.json`, presión del sistema, `summary.json` y `summary-table.txt`
(`support/ocrEmailsNativeSummary.ts` vía `support/summarizeOcrEmailsNativeCli.ts`). El resumen da una
fila por corpus, DPI nativo y repetición, los totales por DPI, la lista de emails perdidos con su
lectura y fragmento, y si las dos repeticiones coinciden (mismos emails perdidos con la misma lectura,
mismos perdidos y agregados de los demás tipos, mismos candidatos y mismos DPI efectivos;
`observedTextIdentical` es más fuerte: el texto leído es idéntico). Sale con 1 si falta o es inválida
alguna celda. Que haya emails perdidos o que las repeticiones difieran no es un error del
instrumento: se informa, y es la línea de base contra la que se compara cualquier cambio de detección.

### Comparar antes y después de un cambio de detección (M-E3)

`support/compareEmailsBeforeAfterCli.ts` compara, celda por celda, una campaña de línea de base
con la misma campaña corrida con el cambio (usado para ADR-211, el email que tolera la `@` leída
como `Q`). Sirve a las tres: la fase 1 de DPI descendente (`dpi-down`) y las de emails nativos
(`native`, M-E1 y M-E2). Lógica pura en `support/emailsBeforeAfter.ts`, con test.

```bash
pnpm exec tsx --tsconfig tests/tsconfig.json tests/perf/support/compareEmailsBeforeAfterCli.ts \
  <dpi-down|native> <carpeta-de-la-linea-de-base> <carpeta-con-el-cambio> [nombre]
```

Escribe `comparison.json` y `comparison.txt` en la carpeta «con el cambio» y los imprime. Por celda
compara emails esperados, detectados, perdidos y agregados; qué emails se recuperaron (con cómo los leyó
el OCR antes, el `value` detectado después, su valor normalizado y si coincide letra por letra con el
email de la verdad) y cuáles siguen perdidos; los emails agregados que no están en la verdad, separando
los que ya estaban en la línea de base de los nuevos; cualquier otra entidad que cambie contra la
verdad (en la fase de DPI descendente y en las celdas con `detected`, también el conjunto de entidades
detectadas); y si el texto leído por el OCR es idéntico (si no, la comparación de esa celda no es
limpia). Las celdas de corpus reales (`R2`, `R3`) no se leen. Sale con 0 solo si no hay agregados
nuevos, ni perdidos nuevos, ni otras entidades que cambien, ni celdas inválidas, ni texto leído distinto;
si no, con 1: se informa, no se corrige.

**Cambio en el puntaje compartido.** Con ADR-211, el `value` de un email leído con `Q` es lo que leyó
el OCR (`ricardo.ibarraQexample.org`) y el email restituido va en `normalizedValue`. Para que el arnés
empareje esa ocurrencia con la verdad, `entityKey` (`ocrDpiDownScoring.ts`) usa `normalizedValue`
**solo en los emails** y cuando existe; para un email con `@` da la misma clave que antes (la
normalización es pasar a minúsculas) y en los demás tipos no se usa (una fecha se normaliza a otro
formato). Las celdas de las corridas nuevas guardan `normalizedValue` en `detected`, y las de emails
nativos suman `detected` completo. Los registros anteriores no lo tienen y se siguen leyendo igual.

## Altura de las direcciones (`address-height`, M-D1)

`docs/roadmap/hardening/Confianza_1.0.x_Plan.md` (M-D1) y ADR-212. El modelo de nombres marca la calle y
deja el número afuera («con domicilio en Maipú 1434» da `Maipú`); `ner-engine` extiende la ocurrencia
`Address` hasta el número que la sigue, **siempre**: no mira el contexto ni si el número parece un año. Este
arnés mide, para esa regla, cuántas alturas quedan a la vista y cuántos años y otros números quedan tapados
de más, y lista las oraciones cuyo resultado difiere del que la regla espera. Se vuelve a correr si la regla
o el modelo cambian. La medición original, con la regla por contexto que se descartó, está en
`docs/roadmap/mediciones/ner/Altura_De_Direcciones_2026-10-07.md`; el arnés ya no calcula «tapar siempre»,
porque esa alternativa es hoy la regla.

```bash
# Humo: una repetición
ANONLY_ADDRESS_HEIGHT_SMOKE=1 ./tests/perf/run-address-height.sh
# Medición: dos repeticiones completas (con el build, unos 2 min)
./tests/perf/run-address-height.sh
```

Es un runner propio (`run-address-height.sh`, `address-height.spec.ts`) sobre el preámbulo común
`support/ocr-campaign-common.sh`: mismas guardas (producto sin cambios en `packages/` y `apps/`, otro
Playwright o Vitest activos, detección y prevención de suspensión, salida que no se pisa). Una instancia
fría de Electron por repetición, en serie, con el modelo real y la configuración por defecto: la suite de
medición solo fija el perfil (ADR-194 §8) y el arnés verifica que no haya overrides de motor. Solo
sintéticos: no usa `ANONLY_REAL_DOC_*`.

**El documento.** `support/addressHeightFixture.ts` genera un PDF digital (capa de texto, sin OCR) con
una página por oración de `support/addressHeightSentences.ts` (76 oraciones, categorías A a H, con su
`place` y su `number`). Cada página lleva tres párrafos: un relleno fijo, la oración y otro relleno fijo.
El relleno es el mismo en todas, no lleva dígitos ni palabras de dirección y está para que el modelo tenga
algo de contexto. **Las oraciones son datos y no se cambian ni se acomodan** para que el resultado salga de
una u otra manera; si una no se puede generar tal cual es un hallazgo. Las categorías B a F se siguen
definiendo por la presencia o ausencia de una palabra de dirección en la oración, aunque la regla vigente
ya no la mira: se conservan para que las mediciones sean comparables.

| Categoría | Qué es | Qué se espera de la regla vigente |
| --- | --- | --- |
| A | altura que no parece año (A1 a A4 con palabra de dirección, A5 a A10 sin) | dentro de la dirección |
| B | altura con forma de año y palabra de dirección antes | dentro |
| C | altura con forma de año y palabra de dirección después | dentro |
| D | altura con forma de año, sin palabra de dirección | dentro |
| E | lugar y año, sin palabra de dirección | dentro (año tapado de más) |
| F | lugar y año con una palabra de dirección cerca por otro motivo | dentro (año tapado de más) |
| G | variantes de la altura: «N°», «Nº», «nro.», «número», «No.», «al», cinco dígitos | dentro |
| H | lugar y un número que no es altura ni año | dentro (tapado de más), salvo H4 y H5 (fecha, importe), que la forma del número deja sin tocar |

Lo que no se espera nunca es una altura a la vista (A a D, G) cuando el modelo marcó la calle: si queda
fuera, el resumen la lista como distinta de lo esperado.

| Variable | Qué hace |
| --- | --- |
| `ANONLY_ADDRESS_HEIGHT_SMOKE` | `1`: humo, una repetición |
| `ANONLY_ADDRESS_HEIGHT_OUTPUT_DIR` | carpeta de salida (por defecto `.measure/address-height/<UTC>/`; no se pisa una existente) |

**Qué registra cada oración** (`support/addressHeightClassify.ts`, función pura con test): el texto de la
página tal como lo extrajo la app; todas las ocurrencias de la página, de cualquier tipo, con `entityType`,
`value`, `source`, `confidence`, índices de palabra y posición en el texto; y

- `placeMarked`: hay una ocurrencia `Address` cuyo valor contiene el lugar o se superpone con él;
- `addressValues`: los valores de las ocurrencias `Address` de la página;
- `numberInAddress` / `numberCoveredByOther`: los dígitos (la aparición que sigue al lugar) quedan dentro de
  una dirección o de una ocurrencia de otro tipo (se dice cuál);
- `adjacent`: la dirección que contiene el lugar termina justo antes del número (entre el fin del valor y
  los dígitos hay solo espacio y, si lo hay, el conector);
- `yearLike`: el número de la oración tiene forma de año (cuatro dígitos entre 1900 y 2099). Es solo una
  descripción de la oración; la regla no la usa.

`numberInAddress` no distingue si el número lo sumó la regla o lo incluyó el propio modelo (con «Av.» a
veces lo incluye): es el estado final que ve el usuario, que es lo que importa para la fuga.

**Validez de la corrida** (una corrida inválida se escribe, se lista y no entra a ningún total; no se
«arregla»): el pipeline llegó a `Ready` sin fallar, NER terminó, hay una página por oración, el documento
es de texto y ninguna página pide OCR, `ner.enabled` efectivo es `true`, el perfil de los settings es el que
fija la suite de medición (`medium`), no hay overrides de motor y **el texto que extrajo la app de cada
página es exactamente el escrito** (tildes, «°» y «º» incluidos).

**Qué produce** (`.measure/address-height/<UTC>/`, ignorada por git): `address-height-run-r<n>.json` (un
registro completo por repetición, con el commit medido), `address-height-run.json`, `validity.json` y
`caveats.json` si corresponden, `sleep-detection.json`, presión del sistema, `summary.json` y
`summary-table.txt` (`support/addressHeightSummary.ts` vía `support/summarizeAddressHeightCli.ts`). El
resumen da, por categoría y en total, los lugares marcados y no marcados (estos últimos se cuentan aparte:
son un límite del modelo, no de la regla), los números dentro de la dirección y a la vista, las alturas
que quedan a la vista (A, B, C, D, G) y los años y otros números tapados de más (E, F, H); la lista de
oraciones cuyo resultado no es el esperado de ADR-212 (la tabla de arriba), con su `id`, sus
`addressValues` y el motivo; y si las dos repeticiones coinciden oración por oración. Sale con 1 si falta o
es inválida alguna corrida. Que el resultado no sea el esperado, o que las repeticiones difieran, no es un
error del instrumento: se informa. Es una medición, no un gate.

## Direcciones con palabra clave (`address-keyword`, M-D2)

`docs/roadmap/hardening/Confianza_Cierre_2026-10-08.md` (Frente 2, M-D2 y «Anexo — corpus de M-D2»). Es la
línea de base del caso en que una dirección viene con una palabra clave antes («Av.», «calle», «domicilio
en»…): qué deja a la vista la aplicación de hoy, en tres escrituras. Mide la aplicación tal como está y no
cambia producto; es el punto de partida contra el que se compara un patrón anclado en la palabra clave.

```bash
# Humo: una repetición
ANONLY_ADDRESS_KEYWORD_SMOKE=1 ./tests/perf/run-address-keyword.sh
# Medición: dos repeticiones completas (con el build, unos 2 min)
./tests/perf/run-address-keyword.sh
```

Es un runner propio (`run-address-keyword.sh`, `address-keyword.spec.ts`), hermano de `address-height` y
sobre el mismo preámbulo común `support/ocr-campaign-common.sh`: mismas guardas, una instancia fría de
Electron por repetición, en serie, con el modelo real y la configuración por defecto, y el mismo observador
del bus del Core (`support/addressHeightBrowser.ts`). Solo sintéticos: no usa `ANONLY_REAL_DOC_*`.

**El documento.** `support/addressKeywordFixture.ts` genera un PDF digital (capa de texto, sin OCR) de 165
páginas: las 55 oraciones de `support/addressKeywordSentences.ts` (categorías K1 a K8, con sus partes `vía`,
`nombre`, `altura` y `resto`) en tres escrituras. Cada página lleva los mismos tres párrafos de M-D1: el
relleno de antes, la oración y el relleno de después. **La escritura se aplica a la página entera**, rellenos
incluidos, y a las partes: `n` es como se escribe normalmente, `M` va toda en mayúsculas con sus tildes y `S`
toda en mayúsculas sin tildes ni diéresis, con la «Ñ» conservada (los signos «°» y «º» no son tildes y quedan).
El orden del documento es primero todas las `n`, después las `M` y al final las `S`. **Las oraciones son
datos y no se cambian ni se acomodan**; si una no se puede generar tal cual (un glifo que la fuente no
tiene) es un hallazgo. Ninguna oración se parte en renglones ni se sale de la página, tampoco en mayúsculas
(la más ancha mide 497 pt desde el margen de 50 pt, en una página de 595 pt); un test lo comprueba.

| Categoría | Qué es |
| --- | --- |
| K1 | palabra de vía y altura |
| K2 | palabra de domicilio, sin palabra de vía |
| K3 | nombre de varias palabras |
| K4 | nombre con número o fecha |
| K5 | calle numerada |
| K6 | sin altura |
| K7 | con piso o departamento después |
| K8 | trampas: la palabra clave sin una dirección (no tienen partes) |

| Variable | Qué hace |
| --- | --- |
| `ANONLY_ADDRESS_KEYWORD_SMOKE` | `1`: humo, una repetición |
| `ANONLY_ADDRESS_KEYWORD_OUTPUT_DIR` | carpeta de salida (por defecto `.measure/address-keyword/<UTC>/`; no se pisa una existente) |

**Qué registra cada página** (`support/addressKeywordClassify.ts`, función pura con test): el texto de la
página tal como lo extrajo la app; todas las ocurrencias que tocan la oración, con valor, tipo y detector
(`source`); y, para cada parte presente, si quedó cubierta **entera, en parte o nada** (a) por ocurrencias de
tipo dirección, (b) por ocurrencias de otro tipo, con la lista de esos tipos, y (c) por la unión de todas, de
cualquier tipo. La cobertura mira los caracteres que no son espacio. Una ocurrencia se ubica por sus índices
de palabra cuando el tramo coincide con su valor, y si no por su valor dentro de la página; las que no se
pueden ubicar se cuentan aparte, y las que se ubicaron por un valor que se repite en la oración (un «.»,
por ejemplo) se marcan como ambiguas, porque la posición es la de la primera aparición. En K8 se registra todo lo que la aplicación tape dentro de la oración.

**Validez.** Una corrida es inválida (se escribe, se lista y no entra a ningún total; no se «arregla») si el
pipeline no llegó a `Ready`, si NER no terminó, si no hay una página por entrada, si el documento no es de
texto o alguna página pide OCR, si `ner.enabled` efectivo no es `true`, si el perfil de los settings no es
`medium` o si hay overrides de motor (el mismo criterio de M-D1, `observationInvalidReasons`). **Una página
es inválida si el texto que extrajo la app no es exactamente el escrito**: se cuenta aparte, no entra a los
totales y no se «normaliza» para que coincida; la corrida sigue valiendo para las demás.

**Qué produce** (`.measure/address-keyword/<UTC>/`, ignorada por git): `address-keyword-run-r<n>.json` (un
registro completo por repetición, con el commit medido), `address-keyword-run.json`, `validity.json` y
`caveats.json` si corresponden, `sleep-detection.json`, presión del sistema, `summary.json`,
`summary-table.txt` y `pages-table-r<n>.txt` (una línea por página; `support/addressKeywordSummary.ts` vía
`support/summarizeAddressKeywordCli.ts`). El resumen da, por categoría y escritura, las páginas, y cuántas
tienen el núcleo (el nombre y, si la hay, la altura) cubierto entero, en parte o nada, por una ocurrencia de
tipo dirección y por cualquier tipo; lo mismo para el nombre solo; el recuento por parte (vía, nombre,
altura, resto) sobre K1 a K7 y por escritura; lo que se tapó en cada trampa de K8; las páginas inválidas; y
si las dos repeticiones coinciden página por página. Sale con 1 si falta o es inválida alguna corrida. Que
el resultado no guste, que haya páginas inválidas o que las repeticiones difieran no es un error del
instrumento: se informa. Es una medición, no un gate.

## Veredicto de orientación equivocado (`osd-verdict`, M-O1)

`docs/roadmap/hardening/Confianza_Cierre_2026-10-08.md` (Frente 3, M-O1) y el riesgo residual de ADR-190
(Consecuencias): si el OSD **afirma** un ángulo equivocado sobre una página con muy poco texto y la lectura
en ese ángulo es basura con alguna palabra de confianza ≥ 60, la cadena la da por fiable, no prueba otros
ángulos, no marca `unreadableInk` y la página se exporta sin tapar y sin aviso. El caso sin veredicto ya
está medido y cubierto (`ADR190_OSD_Recuperacion_2026-09-28.md`); este no. Mide el producto tal como está y
no cambia producto.

```bash
# Humo: dos PDF, a 300 dpi (10 observaciones)
ANONLY_OSD_VERDICT_ONLY='^(N7|two-lines)-300-90$' ./tests/perf/run-osd-verdict.sh
# Campaña completa, en tandas reanudables: se repite la misma llamada hasta que el resumen diga «completa»
export ANONLY_OSD_VERDICT_OUTPUT_DIR=.measure/osd-verdict/<fecha>
./tests/perf/run-osd-verdict.sh
```

Es un runner propio (`run-osd-verdict.sh`, `osd-verdict.spec.ts`) sobre el preámbulo común
`support/ocr-campaign-common.sh`, con el worker y los modelos reales, una instancia fría de Electron por
observación, en serie, y el OCR a 300 dpi con tope por página como en la campaña de ADR-190. NER va
desactivado (como en esa campaña: lo que se mide es OSD, OCR y Regex). Solo sintéticos: no usa
`ANONLY_REAL_DOC_*`. Exige `packages/` y `apps/` sin cambios sin commitear.

**Tandas.** Son 700 observaciones de unos 5 s. El spec registra solo las que todavía no tienen su archivo en
la carpeta de salida, hasta `ANONLY_OSD_VERDICT_LIMIT` por llamada (80 por defecto). Cada llamada reconstruye
el build y exige que el commit, el árbol de producto, el arnés y el digest del dist sean los de la primera;
si algo difiere, aborta sin medir. Una observación que falla deja `<archivo>-failure-<n>.json` (con el
registro incoherente, si lo hubo) y se reintenta una vez.

| Variable | Qué hace |
| --- | --- |
| `ANONLY_OSD_VERDICT_OUTPUT_DIR` | carpeta de salida; si existe, se reanuda (por defecto una nueva en `.measure/osd-verdict/<UTC>/`) |
| `ANONLY_OSD_VERDICT_LIMIT` | tope de observaciones por llamada (`0`: sin tope) |
| `ANONLY_OSD_VERDICT_ONLY` | expresión regular sobre la clave del PDF (`N7-300-90`, `two-lines-150-180`…) |

**El corpus** (`support/osdVerdictCorpus.ts`): 140 PDF escaneados sintéticos, sin capa de texto.

- Los 76 de la campaña de recuperación de ADR-190, sin cambios (64 con texto: `full`, `header`,
  `two-lines` y `signature` a 150, 200, 250 y 300 dpi en los cuatro giros; y 12 controles: `blank`, `noise`
  y `shapes`). Salen de `adr190Fixtures.ts` y de su caché; el spec compara sus 76 hashes con los del
  manifiesto de esa campaña y falla si alguno difiere.
- 64 de página escasa (`support/osdVerdictFixtures.ts`): las geometrías N1 a N8 de la tabla del plan, en
  los cuatro giros y a 150 y 300 dpi, con el texto «Juan Perez DNI 34.567.891» repartido como dice cada
  una. Misma técnica que el corpus viejo: una página con texto de pdf-lib (Helvetica, fechas fijas) se
  rasteriza en un Chromium aparte con el giro físico pedido. Lo que la tabla no fija se eligió y está en
  `GEOMETRIES`: margen de 54 pt, interlineado de 1,5 veces el cuerpo, y la alineación. N7 usa las
  posiciones exactas del E2E `adr190-two-lines-osd-recovery.spec.ts`. **N4 lleva «DNI 34.567.891» y no el
  nombre** (la tabla dice «una palabra y el número»): son 2 tokens esperados, no 4.

**Cinco observaciones por PDF.**

- `production`: la cadena sin forzar nada.
- `forced-<0|90|180|270>`: el resultado de la detección de orientación se reemplaza, en el transporte del
  arnés (`installTransportObserver`, opción `forceOrientationVerdict`) y antes de que lo lea el host, por
  `{ orientation: ángulo, osdHadVerdict: true }` con el `inkRatio` que midió el worker. **No es lo que hace
  `forceOcrPageOrientation`** (campaña de recuperación): esa opción cambia el payload del primer
  reconocimiento y deja el `osdHadVerdict` real, o sea `false` cuando el OSD no dio veredicto, y el producto
  sigue por la rama de «sin veredicto». Acá el host recibe un veredicto válido y sigue por la rama de «con
  veredicto». El listener de captura se registra antes que el del pool, así que el host recibe el mismo
  objeto ya cambiado; el registro guarda lo que devolvió el worker (`natural`) y lo que recibió el host
  (`delivered`), y la coherencia entre ambos se comprueba (`observationIssues`).

El primer reconocimiento de cada observación forzada es la **primera lectura** del PDF en ese ángulo: el
mismo ráster (se guarda el SHA-256 de cada payload), el mismo DPI. No hay una corrida aparte para eso.

**Qué produce** (`.measure/osd-verdict/<UTC>/`, ignorada por git): `<clave>-production.json` y
`<clave>-forced-<ángulo>.json` (una por observación: OSD crudo, veredicto natural y recibido, `inkRatio`, cada
reconocimiento con su ángulo, ráster, tiempo, palabras y confianza, la lectura final, `unreadableInk`, DNI como
entidad y si están los tokens esperados), `manifest.json` (build, hash de los 140 PDF, tandas),
`summary.json`, `summary-tables.txt` y `leaks-table.txt` (`support/osdVerdictCampaign.ts`,
`osdVerdictAnalysis.ts` y `osdVerdictTables.ts`, vía `support/summarizeOsdVerdictCli.ts`, que también se
puede correr suelto: `pnpm exec tsx tests/perf/support/summarizeOsdVerdictCli.ts <carpeta>`).

**El resumen** son funciones puras con test, sobre las observaciones y sin volver a correr:

1. **Veredictos naturales equivocados** (afirmó un ángulo y no es el correcto), por geometría o densidad,
   dpi y giro. Y, aparte, qué entrega la producción sin forzar nada (recupera los datos, avisa o filtra),
   por veredicto natural, conjunto, etiqueta, dpi y giro.
2. **Veredicto forzado a un ángulo equivocado**: en cuántas observaciones el producto recupera los datos
   esperados (los tokens y el DNI como entidad), en cuántas avisa (`unreadableInk`) y en cuántas filtra en
   silencio, por conjunto, etiqueta, dpi, giro y distancia al ángulo correcto. El mismo conteo con el
   ángulo correcto afirmado es el control: lo que no recupera ahí es un defecto de la cadena, no del OSD.
   `leaks-table.txt` lista cada observación que no recuperó los datos, en tres bloques (ángulo equivocado,
   control y producción).
3. **Señales sobre la primera lectura** (menos de N palabras confiables, confianza de página baja, `inkRatio`
   bajo, unión e intersección): cuántas primeras lecturas en ángulo equivocado dispara (y cuántas de las que
   la cadena de hoy da por fiables, y cuántas fugas) y cuántas en ángulo correcto dispara de más, separando
   el control denso (`full`) de las páginas escasas.
   **3 bis**: si comparar las cuatro primeras lecturas elige el ángulo real, por confianza de página y por
   palabras confiables; un empate en el primer puesto no cuenta como acierto.
4. **Tiempo** de tres lecturas más por cada página que una señal dispara, con los tiempos de lectura medidos.
   Cada primera lectura se midió en su propia instancia fría, así que incluye el arranque: el resumen da el
   costo con esos tiempos (cota alta) y otro con tiempos en caliente (la mediana, por PDF y ángulo, de los
   reconocimientos que no fueron el primero de su observación, como los vería el producto al encadenarlos;
   solo cuenta las lecturas con muestra de los otros tres ángulos y dice cuántas quedaron sin ella). La
   memoria no se mide.

Sale con 1 si falta, sobra o se repite alguna observación, si hay una incoherencia del instrumento o si dos
observaciones de un mismo PDF no se hicieron sobre el mismo ráster. Que el resultado no sea el que se quería
no es un error del instrumento: se informa. Es una medición, no un gate.

**El «después» (M-D3, ADR-217).** El mismo arnés, sin tocar las oraciones ni la clasificación de la línea de
base, compara cada corrida con el criterio de ADR-217 (`support/addressKeywordExpectation.ts`, puro y con
test; el bloque «Contra el criterio de ADR-217» del resumen y `expectation` en `summary.json`):

- **A la vista:** páginas de K1 a K7 con el núcleo (el nombre y, si la hay, la altura) no cubierto entero
  por ningún tipo; se esperan 4 de 138 (K5-5 en las tres escrituras y K5-3 en escritura normal). También se
  informa el recuento contando solo ocurrencias de tipo dirección.
- **Trampas (K8)** tapadas por cualquier ocurrencia: se esperan 0 de 9 en escritura normal y 12 de 18 en
  mayúsculas (K8-1, K8-2, K8-3, K8-7, K8-8 y K8-9, en `M` y en `S`).
- **Quién cerró** el núcleo de cada página cerrada: solo el patrón (`source` `regex`), solo el modelo, los
  dos por separado, o hizo falta la unión.
- **Dos direcciones pintadas sobre el mismo tramo** (el límite de ADR-117): páginas con dos ocurrencias de tipo
  dirección que se superponen, con su relación (contenida o cruzada).
- La lista de las páginas que **no coinciden con lo esperado**, en los dos sentidos: una que debía cerrarse y
  no cerró o debía taparse y no se tapó, y una que debía quedar a la vista o sin tapar y se cerró o se tapó.

Es una comparación, no un gate: si un número no da, la corrida no se «arregla», se informa, y el script
sigue saliendo según la validez de las corridas. Con `ANONLY_ADDRESS_KEYWORD_BASELINE_DIR=<carpeta de otra
corrida>` (o como segundo argumento de `summarizeAddressKeywordCli.ts`) el resumen suma una comparación
página por página de la primera repetición contra la primera de esa corrida (por ejemplo, la línea de base de
M-D2): páginas con el núcleo más o menos cubierto, y trampas que antes no se tapaban y ahora sí, o al revés.
Sobre los datos de la línea de base de M-D2 el criterio da «no se cumple» (41 páginas a la vista y 2 trampas
tapadas): el arnés se puede volver a correr sobre esos mismos datos.

## Ruido, margen y páginas reales (`osd-verdict` con `ANONLY_OSD_VERDICT_SET=m2`, M-O2)

`docs/roadmap/hardening/Confianza_Cierre_2026-10-08.md` (Frente 3, «M-O2 — lo que falta medir antes de enmendar
ADR-190»). Es el mismo arnés que M-O1, con tres conjuntos nuevos y tres reglas candidatas que se evalúan **fuera de
línea** sobre las lecturas medidas. No cambia producto.

```bash
# Humo: unos pocos PDF (los documentos reales, si están, se miden también)
ANONLY_OSD_VERDICT_SET=m2 ANONLY_OSD_VERDICT_ONLY='^(RU5-150-0|M1-150-0|M3-300-90|R2-p01)$' \
  ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 ./tests/perf/run-osd-verdict.sh
# Campaña: 645 observaciones, en tandas reanudables (repetir la misma llamada hasta «completa»)
source <archivo-fuera-del-repo-con-ANONLY_REAL_DOC_R1-a-R4>
export ANONLY_OSD_VERDICT_SET=m2 ANONLY_OSD_VERDICT_OUTPUT_DIR=.measure/osd-verdict/campana-m-o2
./tests/perf/run-osd-verdict.sh
# El resumen, sin volver a correr nada (lee también la campaña de M-O1, que no se toca)
pnpm exec tsx tests/perf/support/summarizeOsdVerdictM2Cli.ts .measure/osd-verdict/campana-m-o2
```

Cinco observaciones por página, igual que en M-O1: `production` y un veredicto forzado a cada ángulo
(`forceOrientationVerdict`). El spec es `osd-verdict-m2.spec.ts`; la observación contra la aplicación está en
`support/osdVerdictObserve.ts`, que usan los dos specs.

**Los conjuntos** (`support/osdVerdictCorpusM2.ts`, `osdVerdictFixturesM2.ts`):

| Conjunto | PDF | Qué es |
| --- | --- | --- |
| ruido (`RU1` a `RU6`) | 24 | hoja A4 sin texto, a 150 y 300 dpi, derecha y girada 90°: motas dispersas (200 de 0,4 pt, las del control de ADR-190); una línea de sombra en el borde izquierdo; dos perforaciones; una línea de doblez; motas más densas (315 de 0,5 pt, calibradas para una tinta cerca de 0,0019 a 150 dpi); y motas con una sombra de borde. Semillas fijas. |
| margen (`M1` a `M3`) | 24 | un sello vertical «Maria Gomez DNI 28.123.456» a 90° en el margen derecho (la técnica de `qa-stamp.pdf`, dentro de la franja del 20 % de ADR-121), solo (`M1`), con la página completa de ADR-190 (`M2`) o con dos renglones de cuerpo (`M3`). Cuatro giros, 150 y 300 dpi. |
| reales (`R1-p01` a `R4-p51`) | hasta 81 | cada página de los documentos de `ANONLY_REAL_DOC_R1` (escaneo, 20 páginas, resolución nativa) y `R2` a `R4` (digitales, 5, 5 y 51 páginas, rasterizadas a 150 dpi sin giro). |

**Privacidad de los reales.** Las rutas entran solo por las variables de entorno y no se loguean. Cada página se
arma **en memoria**: el PDF de una página y el ráster derivado no se escriben bajo el repo, ni en `.measure/`, ni en
la caché de fixtures. El registro de una observación real (`osdVerdictM2Run.ts`) **no lleva ningún campo de texto**:
ni palabras, ni valores de entidades, ni nombres de archivo ni rutas; solo cantidades, confianza de cada palabra,
tinta, ángulos, tiempos, dimensiones, hashes, el identificador neutro y la cantidad de entidades por tipo. Un test
lo comprueba (`osdVerdictM2Run.test.ts`). Un error al leer un documento real no informa la ruta, y el archivo de falla
de una página real guarda solo el nombre del error. Si una variable no está definida (o su archivo no se lee), ese
documento no se mide: el manifiesto lo dice (`realDocs`, `realDocsMissing`) y el resumen también.

**Las reglas** (`support/osdVerdictSim.ts`, **simulación sobre lecturas medidas, no el producto**: la lectura de una
página en un ángulo es su primera lectura medida en ese ángulo, y la simulación decide qué ángulos habría leído la
cadena y cuál habría elegido; el reintento agrandado del paso 4 no se simula y queda marcado):

- **RC**: sin veredicto, si la primera lectura no trae ninguna palabra y la tinta es mayor que cero, se prueban 90°,
  180° y 270° aunque la tinta quede debajo de `INK_PRESENT_RATIO`; el aviso de ilegible conserva el umbral.
- **CP**: el comparador del paso 2 y del 3 pasa a ser el de la rama sin veredicto (confianza de página primero).
- **SV**: con veredicto, tinta mayor que cero y una lectura elegida con confianza de página menor que T, se prueban
  los ángulos que falten y se elige con CP. T = 0,5, 0,6, 0,7, 0,8 y 0,85.

`validateSimulation` compara la simulación de la cadena de hoy con lo que midió el producto (mismos ángulos, misma
lectura final) y el resumen lo informa.

**El resumen** (`support/osdVerdictM2Analysis.ts`, `osdVerdictM2Campaign.ts`, `osdVerdictM2Tables.ts`; salida:
`summary.json` y `summary-tables.txt`): la Parte A (tinta y lecturas de las 24 hojas de ruido; lecturas con alguna
palabra confiable; entidades; qué páginas de M-O1 y de ruido manda RC a los cuatro ángulos y qué entrega; tiempo de
tres lecturas más, en frío y en caliente), el análisis de CP (hoy contra CP en producción, con el veredicto correcto
forzado y con uno equivocado forzado, con las listas de lo que cambia en cada sentido y cuántas de las fugas de M-O1
cierra CP solo), la Parte C (cuerpo y sello por separado), SV por conjunto y umbral (costo sobre páginas bien
orientadas, lecturas equivocadas que se le escapan y fugas con hoy, con CP y con SV + CP) y la Parte B (solo
agregados de las páginas reales: distribución de la confianza de la lectura de referencia y de las equivocadas,
coincidencia de la referencia con el veredicto natural, tinta y qué entrega el producto de hoy con un veredicto
equivocado forzado). El ángulo de referencia de una página real es el que elige CP entre sus cuatro primeras lecturas.

Sale con 1 si falta, sobra o se repite alguna observación, o si hay una incoherencia del instrumento. Que el resultado
no sea el que se quería no es un error del instrumento: se informa. Es una medición, no un gate. Con el producto sin
commitear se usa `ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1` (ver «Guardas comunes: producto sin commitear»): la
corrida es provisional.

## El peor caso de tiempo y memoria (`osd-verdict` con `ANONLY_OSD_VERDICT_SET=m3`, M-O3)

`docs/roadmap/hardening/Confianza_Cierre_2026-10-08.md` (Frente 3, «M-O3 — el peor caso, con documentos reales»).
Si todas las páginas de un escaneo se leen en los cuatro ángulos, ¿cuánto suben el tiempo y el pico de memoria, y
cambia lo que se entrega? No cambia producto.

```bash
# Humo: un documento chico, un brazo, una repetición
ANONLY_OSD_VERDICT_SET=m3 ANONLY_OSD_VERDICT_ONLY='^P2-B-r1$' ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 \
  ./tests/perf/run-osd-verdict.sh
# Campaña: 30 corridas, en tandas reanudables (repetir la misma llamada hasta «completa»; LIMIT cuenta corridas)
source <archivo-fuera-del-repo-con-ANONLY_REAL_DOC_R1-y-R4>
export ANONLY_OSD_VERDICT_SET=m3 ANONLY_OSD_VERDICT_OUTPUT_DIR=.measure/osd-verdict/campana-m-o3
ANONLY_OSD_VERDICT_LIMIT=2 ./tests/perf/run-osd-verdict.sh
pnpm exec tsx tests/perf/support/summarizeOsdVerdictM3Cli.ts .measure/osd-verdict/campana-m-o3
```

**El instrumento es el de `memory.spec.ts`** (`measureProfile`, `support/memoryProfile.ts`): una instancia de
Electron por corrida, importación en frío, `closeDocument` e importación en caliente del mismo archivo; pico M2 de
ADR-146 (suma de working sets, dentro de la ventana de fases) en frío y en caliente; nivel `medium` de la suite de
medición (ADR-194 §8), NER activo y la misma cadencia de muestreo; más el tiempo de importación hasta `Ready`.
`memory.spec.ts` no se toca. El spec es `osd-verdict-m3.spec.ts`.

| Documento | Qué es | Brazos |
| --- | --- | --- |
| R1 | el escaneo real de `ANONLY_REAL_DOC_R1`, entero (20 páginas), a su resolución | A, B, C |
| R4 | el digital real de `ANONLY_REAL_DOC_R4`, rasterizado a 300 dpi y unido en un solo PDF escaneado (51 páginas) | A, B |
| P2 | el fixture normativo de `memory.spec.ts` (50 páginas escaneadas), sin cambios | A0, A, B |
| P2N | P2 con 10 hojas de ruido de M-O2 (RU1, RU3, RU4 y RU5 a 300 dpi) intercaladas, una cada cinco páginas | A, C |

**Brazos.** `A`: el producto tal cual, con el observador de transporte instalado y sin forzar nada (así A y B difieren
solo en el forzado). `A0`: lo mismo sin observador (solo P2): la diferencia A − A0 es el efecto del observador sobre el
número. `B`: el resultado de la detección de orientación de **todas** las páginas (`ocr-orient`) se reemplaza, en el
transporte y antes de que lo lea el host, por «sin veredicto» (`osdHadVerdict: false`, orientación 0, el ángulo de
fallback del producto) con la tinta medida (`forceNoVerdict` de `adr190Browser.ts`, al revés de
`forceOrientationVerdict` de M-O1). `C`: además, si la tinta medida es menor que `INK_PRESENT_RATIO` (0,002) se informa
ese umbral. Se guarda lo natural y lo entregado de cada página y se comprueba la coherencia con el brazo
(`m3RunIssues`). El observador no retiene texto: de un reconocimiento guarda cantidades, la confianza y un hash de las
palabras (`lightweightResults`).

**Qué registra cada corrida** (`<doc>-<brazo>-r<n>.json`, en frío y en caliente): pico M2, tiempo hasta `Ready`,
despachos de `ocr-page` (que se cuentan por el bus de workers y por el observador, y tienen que coincidir) y, por página:
resultado de orientación natural y entregado, la lista de reconocimientos con su ángulo, tiempo, palabras, palabras
confiables, confianza y hash, y lo entregado: cantidad de palabras, **SHA-256 del texto**, palabras confiables,
confianza de página, entidades por tipo (sin valores) y `unreadableInk`. La lectura entregada se empareja con el
reconocimiento que la produjo para saber el ángulo entregado.

**Privacidad de los reales.** Igual que en M-O2: las rutas entran solo por las variables de entorno y no se loguean; R1
se importa tal cual y R4 se rasteriza en un Chromium aparte, los dos **en memoria** (nada derivado de esos documentos se
escribe a disco, ni bajo el repo ni en `.measure/`); el registro de una corrida no lleva ningún campo de texto (un test lo
comprueba) y el archivo de falla de una corrida real guarda solo el nombre del error. Los temporales de Electron
(`anonly-e2e-*`) los borra el fixture aunque la corrida falle.

**El resumen** (`osdVerdictM3Analysis.ts`, `osdVerdictM3Campaign.ts`): (1) por documento y brazo, el pico M2 mediano y
el rango de las tres repeticiones en frío y en caliente, las diferencias B − A, C − A y A − A0 contra el ruido de M2
entre corridas iguales (~345 MB: «se distingue» solo si la diferencia de medianas lo supera **y** los rangos no se pisan;
«dentro del ruido» si es menor; «ambiguo» entre los dos) y P2 contra el techo de 3,0 GB (ADR-192 §2); (2) el tiempo
hasta `Ready`, el factor contra A y los segundos por página; (3) cuántas páginas hicieron las cuatro lecturas en cada
brazo y por qué las que no; (4) de A a B y de A a C, cuántas páginas cambian el hash del texto, las palabras, el ángulo
entregado, las entidades o el aviso, con el sentido del cambio, y el **piso**: cuántas cambian entre dos repeticiones
del mismo brazo A. Una importación que termina en `PIPELINE_FAILED` (o un OOM) no es un fallo del instrumento: es un
resultado y se informa.

## Leer la copia exportada (`validate-sample-v1`, M-V1)

Instrumento de costo conservado como antecedente histórico, sin cambiar producto.
«Validar muestra» fue retirada del roadmap el 2026-10-11, por decisión del
mantenedor. Los comandos siguientes permiten reproducir el estudio; no son
tareas pendientes del cierre ni una implementación de la función.
Diseño: `docs/roadmap/hardening/Validar_Muestra_Diseno_2026-10-09.md`.

```bash
# Smoke aislado: dos recorridos completos. No equivale a campaña completa.
ANONLY_VALIDATE_SAMPLE_ONLY='^(digital10-low-r1|scan10-low-r1)$' \
  ANONLY_VALIDATE_SAMPLE_OUTPUT_DIR=.measure/validate-sample/smoke \
  ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 ./tests/perf/run-validate-sample.sh
# Después de adaptar la preparación de conflictos: repetir los dos sintéticos
# y R1-low-r1 en una carpeta nueva, con ANONLY_REAL_DOC_R1 cargada en privado.
# No reutilizar el checkpoint del intento bloqueado ni sus costos.
ANONLY_VALIDATE_SAMPLE_ONLY='^(digital10-low-r1|scan10-low-r1|R1-low-r1)$' \
  ANONLY_VALIDATE_SAMPLE_OUTPUT_DIR=.measure/validate-sample/smoke-conflictos \
  ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 ./tests/perf/run-validate-sample.sh
# Campaña de 36, serial; las rutas reales se cargan sin imprimirlas.
source <archivo-privado-fuera-del-repo-con-ANONLY_REAL_DOC_R1-y-R4>
export ANONLY_VALIDATE_SAMPLE_OUTPUT_DIR=.measure/validate-sample/campana-m-v1
ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 ./tests/perf/run-validate-sample.sh
# Resumen sin importar ni exportar otra vez.
pnpm exec tsx tests/perf/support/summarizeValidateSampleCli.ts .measure/validate-sample/campana-m-v1
```

Seis documentos: R1 (escaneo real, 20 páginas), R4 (digital real, 51 páginas),
`digital10`, `digital50`, `scan10` y `scan50`. Cada uno con `low` y `medium`,
tres repeticiones frías: universo fijo de 36. No disponer de un real deja
incompleta la campaña, sin achicar el universo esperado. Los reales son el
resultado principal; los sintéticos se agregan aparte. `ANONLY_VALIDATE_SAMPLE_LIMIT`
permite limitar una tanda; `ANONLY_VALIDATE_SAMPLE_ONLY` filtra IDs mediante regex.
Reutilizar carpeta solo con la misma identidad de producto, tests, builds y fixtures.

El primer intento real llegó a Ready con tres conflictos y quedó bloqueado
correctamente por ADR-176. La adaptación del instrumento confirma por UI los
defaults ya seleccionados, sin cambiar tipos, grafías ni modos, después de
medir la importación y antes de exportar. No acredita revisión semántica ni
simula tiempo humano: cantidad, duración e invariantes se informan aparte.
Si aparecen conflictos manuales retenidos o defaults inconsistentes, se
conserva el bloqueo como resultado separado; no se elimina una entidad ni
se elige otra opción. Un recorrido acotado exige disminución de pendientes
y Exportar habilitado. Solo resolución y sus metadatos pueden cambiar en los
datos comparados (`resolvedType` debe coincidir con el tipo vigente; se
permite `updatedAt` del grupo);
los valores usados para comprobarlo quedan en memoria y no se registran.
Esta adaptación requiere identidad y carpeta nuevas. El smoke de tres
recorridos verifica la preparación real y deja la campaña global incompleta;
las 36 se habilitan después de auditarlo. La reparación del formatter puede
analizar el intento anterior offline para informar faltantes/falla sin
reimportar, copiar costos ni declararlo válido.
Un crudo histórico que no registró preparación se proyecta con ese campo
en `null`, sin fabricar evidencia; los éxitos antiguos sin preparación no
cuentan como corridas válidas del instrumento nuevo.

Cada recorrido abre Electron frío con perfil temporal propio e importa el original,
lo exporta por la UI real (JPEG, 150 dpi, calidad 0,92, placeholders sin leyenda),
lee el blob en memoria y cierra por completo ese Electron. Después abre otro
Electron frío e importa el Buffer exportado. Sin datos detectados o con páginas
ilegibles, se registran las confirmaciones y coberturas negras por defecto.
No hay descarga ni PDF derivado persistido. Los fixtures escaneados sintéticos
se generan a 216 dpi fuera de la ventana medida; solo sus fechas variables se
fijan en memoria, antes de medir e importar. Los bytes reales no se modifican.

La CSP del shell impide leer esa URL mediante `fetch`; el acceso directo al
UUID público mediante CDP tampoco resolvió el Blob en el probe sintético.
El arnés observa `URL.createObjectURL` solo después de Ready y antes del export,
llama al original sin cambiar argumentos ni URL y retiene únicamente referencias
a Blob PDF. Lee el que corresponde al href exacto mediante `arrayBuffer`, en
memoria, fuera de las ventanas de importación; después restaura la función y
libera referencias en `finally`. No se modifica CSP ni producto. Un probe binario
y pruebas de transparencia/limpieza deben pasar antes del smoke.

Ambas importaciones usan el instrumento de M2: RSS cada 150 ms, heap CDP,
fases, presión del sistema y pico posterior a Ready separado. Se informan el
tiempo total hasta Ready y el tiempo OCR por separado. La reimportación incluye
NER y agrupación: aproxima el costo de leer la copia, no mide un verificador
todavía inexistente. M2 incluye Electron; el Buffer retenido por Node se excluye
y su tamaño se informa aparte. **No es una cota del flujo futuro con el original
abierto**: ese flujo requerirá su propia medición.

`measureColdImport` permite exportar antes de cerrar el original.
`allowFailedRunReport` es opt-in de arnés: una importación que termina en
`PIPELINE_FAILED` conserva su observación sin exigir el botón de un documento
Ready. No se inventan tiempos ni picos exitosos. Las fallas de producto son
resultados, separados de las medianas de recorridos completos; las fallas de
infraestructura dejan la campaña incompleta. El límite de 50 MiB del payload
en memoria de Playwright también es infraestructura: no habilita guardar un
derivado real para eludirlo.

**Privacidad e integridad.** Antes de escribir y al releer, se proyectan únicamente
campos permitidos: IDs neutros, hashes, cantidades, opciones y métricas. No se
conservan palabras OCR, valores de entidades, URL, nombres/rutas reales ni mensajes
arbitrarios de errores. Los IDs de sesiones CDP se hashean. Trace, screenshot y
video están desactivados; la copia no se usa para generar snapshots de error.
Solo se guarda el agregado de cada recorrido: perder su Buffer obliga a repetir
el recorrido frío completo.

Cada tanda exige sello terminal válido y detección de suspensión positivamente
confirmada tanto al inicio como al cierre. Una tanda interrumpida, suspendida,
sin sello o sin detección confirmada conserva observaciones pero excluye costos
y completitud; al retomar repite esas celdas y archiva los intentos con IDs
neutros. La prevención best effort es una salvedad independiente. Snapshots
iniciales faltantes, cambio de identidad o archivos de corrida inesperados impiden
declarar completa la campaña, aun con 36 resultados. Una falla del resumen
reemplaza cualquier estado anterior de completa por incompleta.

## RC aislado: costo de recuperar páginas casi vacías (ADR-218)

RC aceptado el 2026-10-10; SV/CP pendiente. El protocolo está en
[`Costo_RC_Aislado_Protocolo_2026-10-10.md`](../../docs/roadmap/ocr/Costo_RC_Aislado_Protocolo_2026-10-10.md).
El arnés conserva las fuentes de `apps/` y `packages/` y prepara dos builds
con la misma configuración. En `ANONLY_RC_SOURCE_MODE=experimental` (default),
A conserva la fuente y RC amplía un único predicado. En `adopted`, RC conserva
la implementación de producto byte por byte y A elimina solo esa cláusula
durante el build. El modo es explícito, cerrado y parte de la identidad;
no se detecta por semejanza. El plugin exige una sola coincidencia exacta.
Se registran las identidades de fuente, transformación, renderer de cada brazo,
shell, producto, tests, assets y fixtures. Los artefactos quedan congelados;
el switch de brazo ocurre antes de abrir Electron y fuera de las ventanas medidas.
Al cerrar se restauran y comprueban los dist previos.

```bash
# Primero: cuatro N1 naturales más controles A/RC de blanco y ruido.
ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 \
ANONLY_RC_MODE=smoke \
ANONLY_RC_OUTPUT_DIR=.measure/rc-isolated/smoke-rc \
./tests/perf/run-rc-isolated.sh

# Después del smoke válido: R1 y P2N, A/RC intercalados, tres repeticiones.
# R1 entra solo por ANONLY_REAL_DOC_R1, ya definida en el entorno privado.
ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 \
ANONLY_RC_MODE=cost \
ANONLY_RC_M3_REFERENCE_DIR=.measure/osd-verdict/campana-m-o3 \
ANONLY_RC_OUTPUT_DIR=.measure/rc-isolated/campana-rc \
./tests/perf/run-rc-isolated.sh
```

Para confirmar la implementación, usar carpetas nuevas y agregar
`ANONLY_RC_SOURCE_MODE=adopted` en ambos comandos. Antes de medir, verificar
que el renderer RC coincide con el build normal recién producido bajo la
misma configuración y `VITE_E2E=1`; conservar ese hash en la identidad.
No reusar resultados experimentales en la campaña adoptada. Primero sus
ocho smoke, después las doce corridas de costo; la matriz M-V1 completa se
congela después con producto e instrumento actualizados.

El universo de costo es fijo: doce corridas frías/calientes, nivel `medium`,
NER activo. R1 usa sus 20 páginas originales; P2N conserva exactamente la receta
de M-O3, 50 páginas normativas más diez de ruido. P2N es diagnóstico y no tiene
el techo normativo de P2. Se separan condición candidata y expansión efectiva:
el trabajo nuevo corresponde a primera lectura vacía, sin veredicto y tinta
entre cero y 0,002. La cantidad y duración de reconocimientos adicionales se
observan en el transporte. Orientación y tinta deben permanecer naturales.

M2 conserva RSS cada 150 ms, fases, presión por importación y pico posterior
a Ready separado. Las métricas y observaciones pasan por proyección permitida
antes de escribir y al releer; no se conservan texto, imágenes, valores, rutas
ni derivados de documentos reales. La retoma exige identidad y sello de tanda
válidos, con detección de suspensión confirmada al inicio/cierre. Celdas inválidas
se archivan con nombres neutros y se repiten; un archivo existente no prueba
por sí solo completitud. Fallos de producto se informan separados de costos
exitosos; fallos del instrumento dejan la campaña incompleta.

El experimento corre en serie, sin M-V1 ni otra suite pesada. Con el árbol
sin commitear, sus resultados son provisionales y se repiten sobre el commit.
El arnés no decide política de producto, no publica esos builds y no cambia
presupuestos. La adopción RC está en ADR-190; SV/CP sigue abierta.

## Guardas comunes: producto sin commitear (`ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT`)

El preámbulo común `support/ocr-campaign-common.sh` aborta si `git status --porcelain -- packages apps`
no está vacío: una campaña mide el producto de un commit. Hay una salida explícita y opt-in para medir
un producto que todavía no está commiteado (por ejemplo, un lote que espera la revisión antes de
commitearse):

```bash
ANONLY_CAMPAIGN_ALLOW_UNCOMMITTED_PRODUCT=1 ./tests/perf/run-address-keyword.sh
```

Solo el valor `1` la activa; con cualquier otro valor, o sin la variable, el comportamiento es el de
siempre (aborta). Con la variable y el árbol sucio, la corrida **no aborta** y deja en su carpeta:

- una salvedad `product-tree-uncommitted` en `caveats.json` (que los resúmenes ya copian);
- `product-uncommitted-status.txt`: `git status --short -- packages apps`;
- `product-untracked.sha256`: el SHA-256 de cada archivo sin trackear bajo `packages/` y `apps/` (que
  `git diff` no ve);
- `product-tree.identity.sha256`: el SHA-256 del diff contra `HEAD` más ese listado. Es la identidad del
  árbol de producto medido; el build la vuelve a calcular y aborta si cambió. `product-tree.diff.sha256`
  sigue siendo solo el del diff de lo trackeado.

**Una corrida con esa salvedad es provisional.** Los números valen para ese árbol exacto (su identidad
está en la carpeta) y se repiten sobre el commit antes de darlos por definitivos. Con el producto limpio
la variable no hace nada: no registra salvedad ni escribe esos archivos.

`run-osd-verdict.sh` compara entre tandas, contra la identidad de la primera (guardada en `first/` de su carpeta),
`commit.txt`, `product-tree.diff.sha256`, `product-tree.identity.sha256` (cuando existe), `tests-tree.diff.sha256`,
`tests-untracked.sha256` y el digest del dist. Con archivos nuevos sin trackear bajo `packages/` o `apps/`, dos tandas
con distinto contenido de esos archivos ya no se ven iguales: la identidad difiere y la tanda aborta sin medir. Que una
tanda tenga ese archivo y la otra no (el árbol pasó de sucio a limpio o al revés) también es una diferencia.

## Reducción de pico: A/B por brazos (`run-peak-ab.sh`) y P1/P2 sin NER

Campaña de 2026-11 ([informe](../../docs/roadmap/memoria/Reduccion_De_Pico_Nube_2026-11.md),
ADR-230 y ADR-231). Instrumentos opt-in, ninguno en `pnpm test:perf`:

- `memory-ner-off.spec.ts` (`ANONLY_MEMORY_NER_OFF=1`): P1 y P2 de
  `memory.spec.ts` con NER apagado, para un banco sin el modelo de NER. No
  reemplaza a `memory.spec.ts`: P1 y P2 llevan NER por definición (ADR-146 §4).
  `P2-ner-off` equivale a «P2-attrib — NER apagado» de `memory-attribution.spec.ts`.
- `run-peak-ab.sh`: A/B intercalado ABBA entre dos brazos. El producto trae
  C-1 (ADR-230, `pageProxy.cleanup()` en `parsePage`), C-2 (ADR-231, baja del
  pool de NER al empezar el OCR) y C-4 en su opción 2 (ADR-232, cleanup después
  de rasterizar para el OCR y de los renders `full`). Cada brazo se arma
  **quitando** en el build los cambios que no lleva
  (`support/peakArmsTransform.ts`, un bloque exacto por cambio, con test):

  | brazo | C-1 | C-2 | C-4 |
  |---|---|---|---|
  | `base` | no | no | no |
  | `c1` | sí | no | no |
  | `c2` | no | sí | no |
  | `c4` | no | no | sí |
  | `c14` | sí | no | sí |
  | `c2b` | sí | movido a la primera página con OCR | sí |
  | `head` | sí | sí | sí (el producto) |

  `support/peakArmsBuildCli.ts` transforma `pdf.engine.ts`, `orchestrator.ts` y
  el kernel de Render en el bundle principal y en los de workers, y exige la
  cantidad de pasadas por bundle. `packages/` y `apps/` no se tocan: el runner
  copia el brazo a `apps/react-client/dist` antes de cada corrida, verifica el
  digest del brazo y que `apps/desktop-shell/dist` no cambió, y restaura el
  dist original al salir. Los `.measure/memory-*.json` previos se apartan a
  `<carpeta>/preexisting/`, no se borran. El manifest registra `exit=` y cuántos
  reportes dejó cada corrida. Variables: `ANONLY_AB_CONTROL` (default `base`),
  `ANONLY_AB_CANDIDATE` (default `head`), `ANONLY_AB_ROUNDS`, `ANONLY_AB_SPEC`
  (default `tests/perf/memory.spec.ts`), `ANONLY_AB_GREP` (default `"P2 —"`),
  `ANONLY_AB_OUT`. En Linux sin pantalla usa `xvfb-run`. **Los nombres de los
  brazos cambiaron de significado** al implementar C-4: en la versión del arnés
  anterior a C-4, `c3`, `c4` y `c4r` **agregaban** candidatos sobre
  `head` (`c4r` era C-4 restringido a OCR y export, el que se adoptó). Desde
  entonces `c4` es «solo C-4». Los `transform-<brazo>.json` de cada campaña
  registran qué se midió.
- `support/summarizePeakArmsCli.ts <carpeta> [control] [candidato]` escribe un
  `summary-<perfil>.json` por perfil medido (una corrida puede medir P1 y P2):
  medianas por brazo, diferencia pareada por ronda, hash del texto de OCR y
  cantidad de grupos (`support/peakArmsSummary.ts`, con test).
  `P2-144dpi-ner-off` de `memory-ner-off.spec.ts` deja las
  imágenes debajo del umbral de 10e6 bytes: pdf.js no las limpia después de
  `render()` (las más grandes, con 5 s de retardo).

```bash
# Los dos cambios contra ninguno, P1 y P2 con NER
ANONLY_AB_GREP="P1 —|P2 —" tests/perf/run-peak-ab.sh
# Cada cambio por separado
ANONLY_AB_CONTROL=base ANONLY_AB_CANDIDATE=c1 tests/perf/run-peak-ab.sh
ANONLY_AB_CONTROL=base ANONLY_AB_CANDIDATE=c2 tests/perf/run-peak-ab.sh
pnpm exec tsx tests/perf/support/summarizePeakArmsCli.ts .measure/peak-ab/<carpeta> base head
```

La primera campaña de C-1 (antes de implementarlo) usó una versión anterior de
este arnés, `run-parse-cleanup.sh` con brazos A/B que **agregaban** el cleanup
en el build; sus crudos están en `.measure/c1-parse-cleanup/`.
No correr otra medición ni gates pesados en paralelo.
