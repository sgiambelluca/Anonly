<!-- CONTEXT: scope=performance | dependencias=adr/ADR-203-El-Gate-De-Export-Cubre-La-Politica-OCR-Vigente.md,roadmap/hardening/ADR148_Cierre_ADR203_2026-10-05.md,adr/ADR-192-El-Pico-Total-De-Memoria-Tiene-Un-Techo-Medido-Por-Perfil.md,05_Worker_Architecture.md,06_Pipeline.md,03_Data_Model.md,adr/ADR-054-Scroll-Independiente-Por-Panel.md,adr/ADR-056-RenderRequested-Kind-Por-Panel.md,adr/ADR-151-La-Primera-Pagina-Ya-Esta-Dibujada-Cuando-Se-Abre-El-Panel.md,adr/ADR-153-El-Gate-De-Tiempos-Se-Mide-Sobre-El-Producto.md,adr/ADR-185-Gates-De-Leak-Y-Stress-En-Electron.md,roadmap/hardening/ADR148_Revision_2026-10-05.md,roadmap/hardening/ADR148_Revision_Sol61_2026-10-05.md,roadmap/ocr/Regiones_Pequenas_Investigacion_Plan.md | audiencia=IA+humanos | fase=1 (§3.1 actualizado en el cierre de fase 10: scroll independiente por panel, ADR-054; §11.3 en fase 11: escenario 12 —un panel no dispara el render del otro—, ADR-056; §1/§11.4 en fase 11 por ADR-151/ADR-153 — retira "first preview", agrega las dos filas de página-1-visible e import→panel, y el gate de Performance pasa a correr sobre el shell de Electron empaquetado en vez de un servidor HTTP; §11.4 activa gates Leak/Stress de ADR-185, verdes localmente en macOS y CI completa success al 2026-10-05, run 37383499951) -->

# Anonly — Estrategia de Performance (TAD bloque 10)

> Define cómo el sistema cumple los objetivos de performance de `00_Project_Vision.md` §7. Cubre: virtualización, lazy loading, carga progresiva, carga de modelos IA, pool de workers, cache, uso de memoria, liberación de memoria, cancelación, compresión. Incluye la estrategia global de testing (TAD bloque 11).

---

## 1. Objetivos (contractuales)

| Métrica | Objetivo MVP |
|---|---|
| PDF 10 páginas con texto | < 8 s end-to-end (import → ready) |
| PDF 10 páginas escaneadas (OCR) | < 60 s end-to-end |
| Pico de memoria para 50 páginas | < 512 MB |
| Bundle inicial (sin modelos IA) | < 800 KB gz |
| Cancelación efectiva | < 200 ms desde input hasta cese de CPU |
| Primera página visible al abrir el panel de trabajo | ya dibujada: cero `RENDER_REQUESTED` necesarios y píxeles en el primer frame de ②b |
| Import → panel de trabajo | el presupuesto de extremo a extremo de su clase de documento (< 8 s nativo, < 60 s escaneado — mismas dos filas de arriba), más el piso de 1,2 s de ADR-150 |
| Re-render delta tras editar 1 grupo | < 150 ms |

> **ADR-151 §3 (2026-09-10)**: retira el renglón "First preview (página 1, lado original) < 1.5 s
> desde import", vigente desde la fase 1 con una UI de cuatro paneles simultáneos que ADR-087 §1
> retiró — el visor no monta hasta que la pantalla de escaneo suelta al usuario, así que ese
> renglón terminaba midiendo la pantalla de escaneo entera, no el dibujo (~120 ms de render contra
> ~2,4-3,9 s de espera real, medido). Lo reemplazan las dos filas de arriba: la primera verifica que
> el precalentado de ADR-151 §1 hizo su trabajo; la segunda **no agrega un número nuevo** — desde
> ADR-150, "import → panel de trabajo" y "import → `Ready`" son el mismo instante, y ya tiene
> presupuesto contractual en las dos filas de arriba. Este renglón retirado nunca estuvo en la
> tabla contractual de `00_Project_Vision.md` §7 (se había agregado solo acá): retirarlo no toca el
> contrato de producto.

---

## 2. Bundle y carga perezosa

### 2.1 Estrategia de bundle

- `apps/react-client` se divide en chunks por route/feature. El `react-client` MVP tiene una sola route, pero los engines se cargan dinámicamente:
  - Chunk inicial: React + UI shell + Zustand + Tailwind + Radix base. **< 800 KB gz**.
  - `pdf-engine` chunk: se carga al primer `DOCUMENT_IMPORTED`.
  - `ocr-engine` chunk + Tesseract wasm + modelo `spa+eng`: se carga solo si hay páginas sin texto.
  - `ner-engine` chunk + Transformers.js + ONNX wasm + modelo Q8: se carga solo si NER está activado y hay texto.
  - `render-engine` + `export-engine` chunks: se cargan cuando hay páginas listas o el usuario pide export.

### 2.2 Carga de wasm

- `pdfjs-dist` wasm: cache HTTP (Cache-Control immutable) + integrity hash.
- `tesseract.js` wasm: cacheado en IndexedDB tras primera descarga.
- `onnxruntime-web` wasm: cacheado en Cache Storage.
- Todos con `Subresource Integrity` (SRI) para mitigar supply chain (ver `08_Security_Model.md`).

### 2.3 Carga de modelos IA

- Modelo NER: `Xenova/bert-base-multilingual-cased-ner-hrl` (multilingüe, conversión ONNX oficial), cuantizado Q8. Tamaño ~ 150–180 MB (mBERT; ADR-023).
- **Origen**: todos los modelos y wasm se sirven first-party (mirror propio con hash pinneado en `assets.lock.json`, ADR-018). Nunca HuggingFace/jsDelivr en runtime.
- Cache en Cache Storage del navegador con versionado por `modelId`.
- Lazy: solo se descarga la primera vez que se necesita NER. En sesiones siguientes, se sirve desde cache.
- Progreso de descarga se reporta vía `NER_MODEL_LOADING`.
- Si el usuario desactiva NER en settings, no se descarga nunca.
- Estrategia "warm": al cargar la app, se **pre-fetcha** el wasm de PDF.js (probable uso). Los modelos NER/OCR **no** se prefetchan.

---

## 3. Virtualización de páginas

El visor de PDF virtualiza páginas: solo renderiza las visibles + 1 antes + 1 después.

- `PageVirtualizer` (componente UI): mantiene un pool de `<canvas>` reutilizables.
- Al hacer scroll, recicla los canvas fuera de viewport.
- El "phantom" de cada página (dimensión + placeholder gris) se renderiza siempre para mantener scroll height correcto.
- RenderEngine despacha `render-page` solo para páginas visibles, con prioridad mayor (ver `05_Worker_Architecture.md` §6.2).
- El scroll usa `IntersectionObserver` y `requestAnimationFrame` para no thrashear.

### 3.1 Lado a lado

- Original y anonimizado son dos virtualizers **independientes** (ADR-054 §1, reemplaza "sincronizados: scroll vertical compartido vía estado Zustand"): cada uno tiene su propio contenedor con scroll, su propio rango visible y su propia página actual en el store. Sincronizarlos es opt-in del usuario (`settings.scrollSyncEnabled`) y, cuando está activo, ocurre **fuera de React** por asignación directa de `scrollTop` — no por estado compartido, que re-renderizaría los dos paneles en cada cuadro de scroll (ADR-054 §3).
- Consecuencia de rendimiento del scroll independiente: con los dos paneles en regiones distintas, el rango montado total puede ser el doble que antes (dos ventanas de páginas en vez de una compartida). Es el costo esperado de la funcionalidad.
  - ~~el cache LRU por escala de `render-engine` y el supersede por página (ADR-037 §3/§4) lo absorben igual que absorbían los dos pedidos idénticos del modelo anterior~~ — **corregido por ADR-056**: no lo absorbían. Mientras `RENDER_REQUESTED` no transportaba `kind`, el pedido de **un** panel disparaba el render de **los dos** lados, así que el rango montado total no era el doble: era el cuádruple, y el panel que el usuario no tocó se recargaba a cada scroll. Con `kind` requerido (ADR-056 §1) cada panel paga solo lo suyo, y el doble nominal de esta viñeta pasa a ser real.
- El render de "original" es más barato (sin reemplazos), se prioriza para first paint.
- El de "anonimizado" se renderiza en segundo plano con prioridad menor. **Dentro de un mismo pedido**, se entiende: desde ADR-056 §1 un `RENDER_REQUESTED` trae un solo `kind`, así que la prioridad relativa entre lados solo aplica cuando los dos paneles emiten a la vez y sus jobs compiten en la pool.

---

## 4. Carga progresiva e incremental

### 4.1 Streaming de detecciones

- `ENTITY_FOUND` se emite a medida que se detectan, no al final. La UI muestra el árbol de entidades crecer en vivo.
- `ENTITY_GROUP_CREATED` se emite incrementalmente. El usuario puede empezar a editar grupos antes de que termine todo el pipeline.

### 4.2 Preview incremental

- `PREVIEW_UPDATED` se emite por página, no en bloque. La página 1 visible se renderiza primero.
- El usuario ve el PDF original casi inmediatamente, y el anonimizado se va llenando.

### 4.3 OCR con feedback

- `OCR_STARTED` muestra "Procesando X páginas con OCR…".
- `OCR_PAGE_FINISHED` actualiza progreso y permite preview de esa página ya con texto.

---

## 5. Pool de workers

Ver `05_Worker_Architecture.md` para detalle. Resumen performance:

- Tamaños default derivan de `navigator.hardwareConcurrency`.
- Pools separados permiten no bloquear OCR (lento) contra render (rápido).
- Backpressure: si `queue.length > MAX_QUEUE_PER_POOL`, se pausa el ingreso (no se hace OOM).
- Reutilización de modelos cargados entre jobs del mismo worker (no se recarga Tesseract/ONNX por página).

### 5.1 Ajuste dinámico

- Si el dispositivo reporta `deviceMemory < 4` GB o `hardwareConcurrency < 4`, se reducen los tamaños de pool a 1 para OCR/NER y 2 para PDF/Render.
- Si el usuario activa "Modo documento grande" en settings, se reduce `renderPoolSize` a 1 y se incrementan timeouts (más cola, menos CPU concurrente).

---

## 6. Cache

| Cache | Lugar | Política | Tamaño típico |
|---|---|---|---|
| Modelo NER ONNX | Cache Storage | inmutable por `modelId` | ~ 80 MB |
| Modelo Tesseract | IndexedDB | inmutable por `modelVersion` | ~ 30 MB |
| Wasm de pdf.js / tesseract / onnx | HTTP cache + SRI | inmutable por hash | 5–20 MB |
| `Page.words` parseadas | LRU en host, por `documentId+pageIndex` | 32 páginas | 5–20 MB |
| `ImageData` de página renderizada | LRU en host | 16 páginas | 50–200 MB |
| `EntityGroup[]` por documento | en memoria, por sesión | 1 documento activo | 1–10 MB |

Toda LRU tiene límite por **cantidad de items** y por **bytes** (lo que se alcance primero). Al evictar, libera `ArrayBuffer` con `transfer` o lo abandona al GC.

---

## 7. Uso de memoria

### 7.1 Presupuesto por sesión (MVP, 50 páginas)

| Componente | Presupuesto | Notas |
|---|---|---|
| Bundle inicial + React shell | 80 MB | |
| `pdf-engine` wasm + worker | 80 MB | |
| `ocr-engine` (solo si OCR) | 300 MB | Tesseract + modelo |
| `ner-engine` (solo si NER) | 400 MB | ONNX + modelo Q8 |
| `Document` en memoria | 20 MB | 50 páginas con texto |
| Cache LRU `Page.words` | 20 MB | |
| Cache LRU `ImageData` | 200 MB | 16 páginas |
| `EntityGroup[]` + `Annotation[]` | 10 MB | |
| Render workers (x4) | 480 MB | 120 MB c/u, compartido con export |
| **Total pico (con OCR + NER)** | **~ 1.6 GB** | Estimación de la fase 1, **reemplazada por ADR-192**. Sin OCR/NER: ~ 870 MB. |

> **ADR-192 (2026-09-30) — el total de esta tabla ya no es el presupuesto.** Las filas son estimaciones por componente de la fase 1: nunca se midieron y omiten el proceso de la GPU. El pico total del árbol de procesos (M2, ADR-146) se gobierna con techos medidos por perfil de medición, para un equipo mínimo de **8 GB de RAM**, con la configuración por defecto y en Windows nativo: **P1 (10 páginas con texto, NER) ≤ 2,0 GB** y **P2 (50 páginas escaneadas, OCR y NER) ≤ 3,0 GB**. Cómo se evalúa: §11.4, fila «Memoria (M2)». El objetivo de 512 MB de abajo es M1, la memoria atribuible al documento, y no cambia.

Para 50 páginas, objetivo pico < 512 MB implica que OCR + NER no pueden correr simultáneos en dispositivos chicos. Estrategia: si `deviceMemory < 4` GB, **serializar** OCR y NER (no paralelos), y reducir caches LRU a 8 páginas.

### 7.2 Monitoreo

- `performance.memory` (Chrome) se muestrea cada 5 s en dev mode.
- Si se excede 80% del budget estimado, el Orchestrator emite `WORKER_POOL_SATURATED` y pausa ingest.
- En prod, se loguea (vía `ctx.logger`) pico de memoria al cerrar documento.

---

## 8. Liberación de memoria

- `DOCUMENT_CLOSED` libera: caches LRU (`Page.words`, `ImageData`), `Document`, `EntityGroup[]`, `Rule[]`, `Annotation[]`, `Conflict[]`, `Replacement[]`.
- Workers del pool se `DISPOSE` tras 60 s idle. No antes (para no recargar modelos si el usuario abre otro PDF en seguida).
- `URL.createObjectURL` se revoca con `URL.revokeObjectURL` al cerrar o al reemplazar preview.
- `OffscreenCanvas` se destruye con `canvas.transferControlToOffscreen` + `worker.terminate` en dispose.
- `ArrayBuffer` transferidos al worker se liberan del host automáticamente (zero-copy).

### 8.1 Limpieza garantizada

- Todo `IEngine` implementa `dispose()` que **debe** liberar todo. El gate de
  fuga de ADR-185 carga y cierra diez documentos y verifica crecimiento de
  workers vivos y heap JS con GC forzado; informa RSS sin usarlo como veredicto.

---

## 9. Cancelación de tareas

Ver `05_Worker_Architecture.md` §3. Resumen performance:

- SLA < 200 ms desde `CANCEL_REQUESTED` hasta cese de CPU.
- Checkpoints en workers cada ≤ 50 ms de trabajo.
- El Orchestrator cancela **todos** los jobs del `documentId` y aborta el `AbortController` maestro.
- El pipeline puede reanudarse desde la última etapa completada (no desde cero) si el usuario solo pausa (no cancela totalmente). En MVP, solo soportamos cancelación total; pausa/reanudación es v1.0.

---

## 10. Compresión

| Dónde | Técnica | Razón |
|---|---|---|
| `ImageData` → PNG en worker | `OffscreenCanvas.convertToBlob({ type: "image/png" })` o JPEG con quality 0.85 | reduce tamaño de preview/export |
| `Page.words` cache | sin compresión (ya es liviano) | descompresión costaría más |
| `ArrayBuffer` entre worker y host | **sin** compresión (transfer zero-copy) | compresión mataría el beneficio |
| Export PDF final | pdf-lib + imágenes JPEG | balance tamaño/calidad |
| Comunicación bus de eventos | sin compresión | payloads chicos |

El export expone `imageQuality` y `imageFormat` en `ExportOptions` para que el usuario elija.

---

## 11. Testing (TAD bloque 11 — estrategia global)

Cada motor tiene sus tests específicos en su spec. Aquí la estrategia **global**.

### 11.1 Tipos de test

| Tipo | Herramienta | Scope | Obligatorio |
|---|---|---|---|
| Unit | Vitest | función/clase | sí, ≥ 85% líneas por motor |
| Contract | Vitest | interfaz pública vs spec | sí, 100% métodos |
| Snapshot | Vitest | `DocumentModel` de fixture estable | sí, en PDF/OCR/Grouping |
| Integration | Vitest | dos motores vía bus | sí, al menos 1 por par crítico |
| E2E | Playwright | flujo completo en navegador real | sí, escenarios críticos |
| Performance | Vitest bench + custom | métricas de `00_Project_Vision.md` §7 | sí, gate de CI |
| Stress | custom | documentos grandes | sí |
| Cancelación | custom | SLA < 200 ms | sí |
| Race conditions | custom + Playwright | edición concurrente con pipeline | sí |

### 11.2 Fixtures

`tests/fixtures/` (en raíz del repo, fuera de `docs/`):

| Fixture | Tamaño | Propósito |
|---|---|---|
| `text-10p.pdf` | ~ 100 KB | PDF con texto, 10 páginas, caso base |
| `text-50p.pdf` | ~ 500 KB | PDF con texto, 50 páginas, stress |
| `scanned-10p.pdf` | ~ 5 MB | PDF escaneado, requiere OCR |
| `corrupt.pdf` | ~ 1 KB | header inválido |
| `protected.pdf` | ~ 100 KB | protegido con password "test1234" |
| `empty.pdf` | ~ 1 KB | 0 páginas |
| `huge-1000p.pdf` | ~ 10 MB | 1000 páginas, stress extremo |
| `mixed-30p.pdf` | ~ 3 MB | 15 con texto + 15 escaneadas |

Fixtures pesados (> 5 MB) vía Git LFS o descargados en `postinstall` con hash verificado.

### 11.3 Escenarios críticos E2E

1. Cargar PDF con texto → ver grupos aparecer → editar modo de un grupo → exportar → descargar.
2. Cargar PDF escaneado → ver progreso OCR → ver grupos → exportar. **Fixture (ADR-048 §2)**: se genera en el browser dentro del propio spec (rasterizar `text-10p.pdf` con el `pdfjs-dist` que la app ya carga + re-armar con pdf-lib), no como binario del repo.
3. Cargar PDF protegido → UI pide password → reintenta → success. **Fixture (ADR-048 §7 punto 1)**: `protected.pdf` es el único fixture **commiteado** — pdf-lib no encripta, así que se genera una sola vez con `qpdf --encrypt test1234 test1234 256 -- text-10p.pdf protected.pdf`.
4. Cargar PDF enorme → cancelar a mitad → verificar cese de CPU < 200 ms. **Reparto (mismo criterio que el item 7)**: el E2E ejercita el **flujo** (la cancelación llega, el pipeline queda en `Cancelled` y el documento se puede cerrar/reimportar); la **medición del SLA de 200 ms** es del gate `test:cancel` (`tests/cancel/`, Hito 11 — §11.4), que instrumenta el cese de CPU por motor. Sin esa nota, `scenario-4-cancel-huge-pdf.spec.ts` se lee como incumplimiento del item cuando en realidad cubre la mitad que le toca.
5. Editar grupo mientras NER sigue corriendo → verificar que no se pierden ediciones.
6. Cargar PDF corrupto → verificar error tipado y mensaje claro.
7. Abrir y cerrar 10 documentos consecutivos → verificar que la memoria regresa al baseline. **Reparto (ADR-048 §3)**: el E2E ejercita el **flujo** (cada `DOCUMENT_CLOSED` deja estado limpio —sin documento activo, sin preview, sin blob URLs vivos— y el ciclo 10 se comporta como el 1); el gate `test:leak` (`tests/leak/`, Hito 11) mide **crecimiento tras el primer uso** con workers vivos y heap JS por CDP (ADR-185). El costo único del primer documento se informa aparte. **Depende de ADR-051 (PR 17.7)**: el supuesto de ADR-048 §3 —que el ciclo open/close ya era ejercitable— era falso. Hasta ese PR no existe ningún control de UI para cerrar un documento que llegó a `Ready` (solo el banner de `Failed` y el cancelar de `PasswordDialog`), así que ni este escenario ni el gate `test:leak` tienen ciclo que medir.

   > **Medido el 2026-09-18 (T-8, Paso 0): la API no está disponible en la app
   > empaquetada.** `performance.measureUserAgentSpecificMemory()` existe como
   > función y `crossOriginIsolated` da `true`, pero al llamarla el runtime lanza
   > *«performance.measureUserAgentSpecificMemory is not available»*. El control de
   > la sonda confirmó que la memoria de prueba estaba montada, así que el negativo
   > es de la API (`roadmap/mediciones/ner/AB_Intercalado_Medicion.md` §2). La causa probable es
   > que la app se sirve por `app://` (ADR-130/132) — **plausible, no verificado**, y
   > **no se probó contra el dev server**. Lo que sí queda establecido: **ADR-100 no
   > levantó el bloqueo de `test:leak` en el producto empaquetado**, que es sobre lo
   > que se miden los gates de rendimiento (ADR-153). Antes de construir
   > La fuente para `tests/leak/` queda decidida en ADR-185: heap JS con GC
   > forzado y workers vivos por CDP; RSS se conserva solo como diagnóstico.
   >
   > **Medido el 2026-09-18 (T-9, `roadmap/mediciones/transversal/Ciclos_Y_Documentos_Reales_Medicion.md`):
   > el RSS no sirve para este gate.** En diez ciclos idénticos, dentro de una misma
   > instancia, el reposo se movió hasta ~250 MB de un ciclo al siguiente sin ninguna
   > fuga. Las dos señales que dieron lecturas limpias en las tres corridas son **la
   > cantidad de workers vivos** y **el heap de JS con GC forzado** (ADR-159,
   > `tests/perf/support/cdpHeap.ts`); el instrumento de T-9 (`support/leakCycles.ts`)
   > ya las lee.

8. Cargar PDF sin NER activado → verificar que solo Regex detecta. **Desbloqueado por PR16.5** (ADR-048 §7 punto 2): hasta entonces no existía forma de desactivar NER antes de la primera importación (`App.tsx` llamaba `initCore()` sin derivar overrides de `settings.store`) y el spec estaba en `test.fixme` desde PR10. PR17 lo saca del `fixme`.
9. Disparar un `reanalyze` (ADR-038) con documento abierto → verificar que reanaliza **preservando las ediciones previas del usuario**: un grupo que el usuario deshabilitó sigue deshabilitado, una regla creada sigue aplicando, un merge manual persiste. **Disparador (ADR-126)**: el escenario decía "activar NER en runtime", que era el disparador y no lo que mide; ese control se retiró —la detección de nombres está siempre activa— y con él la única forma de activarla en runtime. El disparador pasa a ser **Idiomas del documento**, el otro setting que abre la confirmación de reanálisis. La mitad "se descarga el modelo en runtime" ya no describe ningún camino de usuario: que el detector corre y llega a la UI lo cubre el escenario 5.
10. Fusionar y dividir grupos → verificar índices y reemplazos.
11. Cambiar el zoom (`ZoomControls`, ADR-037) → verificar `PREVIEW_UPDATED` con la nueva escala y reemplazo del bitmap CSS transitorio por el bitmap nítido re-renderizado.
12. Con la sincronización de scroll **apagada** (el default), scrollear el panel `original` → verificar que **no** llega ningún `PREVIEW_UPDATED` con `kind: "anonymized"` (ADR-056 §1/§8). Es la prueba directa de que un panel no dispara el render del otro: el costo de render durante el scroll se reduce a la mitad y el panel que el usuario no tocó deja de recargarse. Complementa al escenario de ADR-054 §8 ("mover un panel no mueve al otro"), que cubre el scroll pero no el pipeline de render.

### 11.4 Gates de CI

> **Tabla canónica — única fuente de verdad de los gates ejecutables.** Todo otro documento (README, `ai/AI_Development_Guide.md` §4, `ai/Code_Standards.md` §11, `adr/ADR-010-Testing-Strategy.md`) referencia esta sección en lugar de duplicarla. Si un gate cambia, se edita **solo acá** (y el workflow `.github/workflows/ci.yml`, que la implementa).

| Gate | Comando | Falla si | Estado |
|---|---|---|---|
| Lint | `pnpm lint` | cualquier warning o error | activo (CI) |
| Format | `pnpm format:check` | archivos fuera del estilo Prettier | activo (CI, dentro del job Lint) |
| Typecheck | `pnpm typecheck` | cualquier error | activo (CI) |
| Unit + contract + snapshot + cobertura | `pnpm test -- --coverage` | test rojo, o cobertura < 85% líneas en un paquete implementado (thresholds por paquete en `vitest.config.ts`) | activo (CI) |
| Contract (aislado) | `pnpm test:contract` | cualquier contrato rojo | activo (local / pre-PR) |
| Snapshot (aislado) | `pnpm test:snapshot` | cualquier drift | activo (local / pre-PR) |
| Integration | `pnpm test:integration` | cualquier par crítico rojo (pares mínimos en ADR-034 §6) | auto-activa al existir `tests/integration/` (Hito 9); también corre dentro de `pnpm test` |
| E2E | `pnpm assets:mirror && pnpm test:e2e` | cualquier escenario crítico de §11.3 rojo | auto-activa al existir `tests/e2e/` (Hito 10). **`pnpm assets:mirror` es prerequisito obligatorio** (ADR-048 §1): los assets first-party no se commitean (ADR-018) y sin ellos Vite ni siquiera resuelve el `import ?url` de `src/assets/onnxruntime/` — se cae la suite entera, no solo los escenarios de NER/OCR. En CI: paso previo al `pnpm test:e2e` del job `test-e2e`, con cache por hash de `assets.lock.json` |
| Performance | `pnpm assets:mirror && pnpm exec cross-env VITE_E2E=1 pnpm --filter @anonly/react-client build && pnpm --filter @anonly/desktop-shell build && pnpm test:perf` | **CI**: la spec del gate no corre, no llega a `Ready` o se saltea (ADR-149 §1). **Local, antes de cada release (§5 del plan de revisión)**: además, tiempo end-to-end de §1 (10 páginas con texto, 10 escaneadas) o la primera fila de ADR-151 §3 fuera de target, con `ANONLY_PERF_ENFORCE_BUDGET=1` | activo. `test:perf` corre **solo** `pipeline-timing.spec.ts`; las campañas de `tests/perf/` se corren por archivo explícito con sus `run-*.sh` y no forman parte del gate. En CI (macOS, `timeout-minutes` explícito) mide y reporta los tiempos, pero **no** aplica el umbral: el hardware de referencia del objetivo de 8 s sigue sin decidir (Hito 11) y el runner no es ese hardware (decisión del humano, 2026-09-29; ADR-149 §5). El job exige un mínimo de tests ejecutados y cero salteados sobre el reporte JSON de Playwright. Corre sobre el **shell de Electron empaquetado** (ADR-153), no Vitest/Node ni un servidor HTTP |
| Stress | `pnpm test:stress` | 50/200 páginas escaneadas fallan o superan las razones M2 ≤ 3 y tiempo ≤ 8 de ADR-185; centinela relativo, no cambia el presupuesto contractual | activo; verde local en macOS arm64 (2026-09-25) y en Windows x64 (2026-09-26). En CI **ejecuta o falla** (ADR-149 §1): sin specs el job falla, y exige un mínimo de tests ejecutados y cero salteados sobre el reporte JSON de Playwright En CI corre al mergear a `main` o a mano, no en cada PR (ADR-185, enmienda del 2026-10-01) |
| Leak | `pnpm test:leak` | diez open/close incompletos, workers crecen o heap JS con GC supera el umbral T-9/ADR-185; RSS solo diagnóstico | **solo local** desde ADR-235 (2026-11-22): no corre en CI. Se corre antes de cada versión menor, con la suite pesada (`Roadmap_1.x.md` §2), y cuando un cambio toca la liberación de recursos (ADR-235 §3). Una corrida sin specs o con tests salteados no cuenta como verde (ADR-149 §1). Verde local en macOS arm64 (2026-09-25), en Windows x64 (2026-09-26) y en la 1.1 (F8, 2026-11-22) |
| Memoria (M2) | `pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/memory.spec.ts --repeat-each=3`, con la app construida como en la fila Performance | **Local, en Windows nativo, antes de cada release** (ADR-192 §4): el máximo de M2 de tres corridas frías y tres calientes supera el techo de su perfil (P1 2,0 GB, P2 3,0 GB), o hay un OOM o una corrida abortada. Un resultado no disponible es inconcluso, no cumplimiento | manual: `memory.spec.ts` mide y reporta sin afirmar umbrales, y la comparación la hace y la registra quien corre el release. CI no lo aplica (Linux y macOS; macOS es informativo). Automatizarlo con una variable de entorno queda pendiente |
| Cancel | `pnpm test:cancel` | SLA > 200 ms en cualquier motor | activo; ejecuta o falla (ADR-149 §1): en CI corre siempre, y `scripts/ci/assert-min-tests.mjs` exige un mínimo de tests ejecutados y cero salteados sobre el reporte JSON de Vitest. El control discriminante corre contra `createCore()` real con la cancelación rota (ADR-149 §2) |
| Security | `pnpm test:security` | `no-recuperability`, `metadata-strip`, `no-network-from-core` o `no-password-in-logs` rojo | auto-activa al existir `tests/security/` (Hito 8+) |
| Export verification (ADR-148) | `pnpm test:export-verification` | menos de 26 tests ejecutados, cualquier salteado, regresión de integridad/vecinos/objetivos o control inconcluso; el runner también conserva el exit rojo de Playwright | **Mínimo en 26 desde el 2026-12-24:** suma los tres casos de página girada de ADR-271. **Ampliación a 23 implementada y validada localmente el 2026-10-10:** 23/23, cero fallos/salteados/flaky, revisión del lote pendiente. Conserva las 21 filas y suma renglón repintado con etiqueta larga y escaneo con tinta tenue, con controles de copia sin tapar y lectura del PDF final (evidencia `roadmap/hardening/Export_Gate_Ampliacion_2026-10-10.md`; plan `roadmap/hardening/Confianza_Cierre_2026-10-08.md`, Frente 5). **Evidencia histórica de 21:** APPROVED local y CI verde al 2026-10-05, 21/21 Windows y macOS, cero fallos/salteados y cinco gates R-16 verdes. [CI completa success, run 37383499951](https://github.com/sgiambelluca/Anonly/actions/runs/37383499951), HEAD `93f0d3a`. ADR-203 conserva política 100 pt y versiona mixed elegible 300 × 125; mixed pequeño 300 × 56 permanece como limitación y caracterización. La primera corrida 20/21 y el piloto 25 pt rechazado para adopción son históricos. Evidencia y revisión en `roadmap/hardening/ADR148_Cierre_ADR203_2026-10-05.md`. Incluye mirror y build; el check agregado E2E exige también este job |
| PDF/A (ADR-246) | `pnpm test:pdfa`, con la ruta a la CLI de veraPDF en `ANONLY_VERAPDF` y Java 11 o más nuevo en el PATH o en `JAVA_HOME` | un export con PDF/A no pasa veraPDF en su nivel (2B el PDF imagen, 2U el PDF con texto, con y sin hoja de referencia), el control sin PDF/A pasa 2B, un PDF pasado a PDF/A en «Convertir archivos» (ADR-258) no pasa 2B, o veraPDF no está: **ejecuta o falla** (ADR-149 §1), no se saltea | activo desde el PR 3 de la 1.2. En CI, dentro del job Security gates (Linux), que instala Java y la CLI de veraPDF con su versión (1.30.4) y su suma de verificación fijas. veraPDF es una herramienta de desarrollo y no viaja con la app |
| Audit | `pnpm audit --audit-level=high` | vulnerabilidad high/critical | activo no bloqueante; bloqueante desde Hito 11 |

Comando mínimo pre-PR (subset local de esta tabla): `pnpm lint && pnpm typecheck && pnpm test && pnpm test:contract && pnpm format:check`. `format:check` se agregó el 2026-09-29 porque CI ya lo exige en el job Lint; los tests de contrato corren en CI dentro de `pnpm test`, y `test:contract` los aísla en local.

**Selección de ramas en CI (ADR-199, 2026-10-02; enmendado por ADR-208, 2026-10-06):**
los gates básicos, E2E, Export verification y Performance corren en PR y
pushes a `main` y `develop`, y en ejecuciones manuales. Stress conserva
pushes a `main` y ejecuciones manuales. Leak no corre en CI desde ADR-235
(2026-11-22). Un PR a `develop` exige los
mismos checks que uno a `main`: Lint, Typecheck, Unit + Contract + Snapshot,
Build, Security audit, Security gates y E2E. Solo `develop` exige además la
rama actualizada antes del merge (ADR-209). Performance corre en ambos pero no es un check requerido. La
configuración de ADR-148 agrega `Export verification` y lo incluye en el
check agregado `E2E (Playwright)`; aprobada localmente y verificada en
CI/macOS por run 37383499951.

Además de los ejecutables, hay **gates de revisión** (no automatizables por comando) definidos en `ai/AI_Development_Guide.md` §4: Diff scope, Spec sync y Prohibiciones.

### 11.5 Documentos corruptos y edge

- Cada motor debe tener un test por cada "Caso límite" de su spec.
- Edge cases globales: PDF de 0 páginas, PDF de 1000 páginas, página sin texto, página solo imágenes, PDF con JavaScript embebido, PDF con forms, PDF con bookmarks, PDF con XMP sensible.

### 11.6 Race conditions

- Edición concurrente con pipeline: el usuario edita un grupo mientras `ENTITY_FOUND` sigue llegando. Grouping debe **mergear** sin perder ediciones del usuario (gana el usuario en conflictos de `replacementMode`).
- Doble export simultáneo: el segundo `EXPORT_REQUESTED` se encola, no se superpone.
- Cancelar durante export: el export se aborta, el archivo parcial se descarta.
- Segundo `reanalyze` mientras uno está en curso (ADR-038 §1): el `stage` ya no es `Ready`/`Failed`, así que el segundo se rechaza con `InvalidInputError` — no hay carrera real, el precondition check la resuelve.
- Cambios de zoom en ráfaga (rueda/pinch, ADR-037 §4): cada tick re-escala CSS de inmediato; solo el request post-debounce (150 ms sin nuevos ticks) llega a `RENDER_REQUESTED`, y un request con escala distinta descarta/aborta el anterior en cola o en vuelo para la misma página — nunca se emite `PREVIEW_UPDATED` de una escala obsoleta.

---

## 12. Referencias

- `00_Project_Vision.md` §7 — métricas contractuales.
- `05_Worker_Architecture.md` — pools, timeouts, reintentos.
- `06_Pipeline.md` — flujo de etapas.
- `08_Security_Model.md` — SRI, CSP, sanitización.
- `ai/Code_Standards.md` §10 — obligaciones de tests por PR.
- `adr/ADR-010-Testing-Strategy.md` — decisión de Vitest + Playwright.
