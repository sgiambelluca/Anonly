<!-- CONTEXT: scope=pipeline | dependencias=03_Data_Model.md,04_Event_System.md,05_Worker_Architecture.md,adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,adr/ADR-056-RenderRequested-Kind-Por-Panel.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md | audiencia=IA+humanos | fase=1 (§14 precisado en fase 10: etapa 11 en ExportWorker único, ADR-036 §1; §10/§11 y el diagrama de secuencia en fase 10: re-render por edición mediado por el Orchestrator, ADR-044; §10 en fase 11: un RENDER_REQUESTED renderiza un solo kind, ADR-056) -->

# Anonly — Pipeline (TAD bloque 6)

> Define el ciclo de vida completo de un documento dentro del sistema. Cada etapa declara: **entra**, **sale**, **eventos emitidos**, **errores**, **cancelación** y **métricas**. Es la columna vertebral del orquestador.

**Principio**: incremental y cancelable en cualquier etapa (principios A-12 del TAD).

---

## 1. Visión general

```
0. Documento recibido
        │
1. Extracción (PDF Engine)
        │
2. OCR (OCR Engine, solo páginas sin texto)
        │
3. Normalización (shared)
        │
4. Regex (Regex Engine)
        │
5. NER (NER Engine)
        │
6. Agrupación (Grouping Engine)
        │
7. Conflictos (Grouping Engine)
        │
8. Vista previa (Render Engine, parcial)
        │
9. Edición de grupos/reglas (UI)
        │
10. Render completo (Render Engine)
        │
11. Exportación (Export Engine)
```

Las etapas 1–7 son automáticas. La 8 es automática pero parcial. La 9 es interactiva. Las 10–11 son bajo demanda del usuario.

---

## 2. Etapa 0 — Documento recibido

**Entra**: `File | ArrayBuffer` + nombre.
**Sale**: `DOCUMENT_IMPORTED` evento.
**Eventos emitidos**: `DOCUMENT_IMPORTED`.
**Errores**: la UI rechaza sin leerlo un archivo cuya extensión no reconoce (ADR-238 §2.3); en ese caso no se emite `DOCUMENT_IMPORTED`. Desde ADR-238, el Core reconoce el formato **por el contenido** después de `DOCUMENT_IMPORTED`, y un archivo que no entra termina en `PIPELINE_FAILED` con `FORMAT_UNSUPPORTED` y su `reason` (`core/Orchestrator.md` §13 caso 4bis).
**Cancelación**: no aplica (sincrono).
**Métricas**: `sizeBytes`, `importedAt`.

Notas: el archivo se lee como `ArrayBuffer` en el main thread y se mantiene en memoria hasta `DOCUMENT_CLOSED`. No se persiste.

**Conversión de una imagen suelta** (ADR-239), todavía en `Importing`: el Convert Engine arma un PDF intermedio con una página por imagen, en el ConvertWorker, que se termina al final (`05_Worker_Architecture.md` §1.1). Desde ahí, lo retenido es ese PDF y no la imagen, y la etapa 1 lo lee como cualquier PDF escaneado. El progreso por página sale como `PIPELINE_PROGRESS` de `Importing`.

**Conversión de un Office** (ADR-240, ADR-242 y ADR-243), también en `Importing`:

1. **Si está cifrado**, `decrypt-office` sin contraseña. Con `OFFICE_PASSWORD_REQUIRED`, el documento espera `retryWithPassword` en `Importing`, como el PDF protegido en `Extracting`. Con el paquete en claro, el reconocimiento de formato corre sobre él. La contraseña no se retiene.
2. **`convert-office`**: con un Word, primero el paquete limpio (ADR-243 §1); después, LibreOffice convierte y el PDF intermedio se limpia de lo que va por fuera de la página. El progreso sale de 0 a 1. El archivo del usuario se suelta: lo retenido es el PDF intermedio y, con un Word, el paquete limpio.
3. **Con un Excel o un PowerPoint**, el ConvertWorker se termina y la etapa 1 lee el intermedio.
4. **Con un Word**, la etapa 1 lee el intermedio y, todavía en `Extracting`, `align-docx` alinea el paquete con las páginas. Si hay texto que LibreOffice no dibuja, sus páginas se leen y se suman al final del documento con `origin: "unseen-text"`, y lo retenido pasa a ser el intermedio con esas páginas. Después se termina el ConvertWorker. Un Word demasiado grande, o una alineación que falla, sigue sin el Word limpio (`Document.docxUnavailable`).

---

## 3. Etapa 1 — Extracción (PDF Engine)

**Entra**: `{ documentId, buffer, password?, sourceFormat }` → `PdfPool.dispatch({ type: "pdf-parse", payload })`. `sourceFormat` es el reconocido en la etapa 0 (ADR-238 §3), y `buffer` es el PDF intermedio cuando el archivo no era PDF. El `buffer` se **transfiere** (zero-copy). Lo transferido es una **copia**: el Orchestrator retiene el `ArrayBuffer` original de la etapa 0 para alimentar después `RenderEngine.loadDocument` (ADR-030).
**Sale**: `DocumentModel` con `Page[]` (con `Word[]` y `BoundingBox`), `textlessPages: number[]`, `sourceKind`.
**Un escaneo con capa invisible** (ADR-245): con `OcrConfig.readHiddenLayer` prendida (viene apagada desde la enmienda de ADR-245 §1, 2026-12-11), la página va a `textlessPages` como un escaneo sin capa, y su capa queda en `Page.hiddenLayer`, que solo leen Regex y NER en la Etapa 4. Con la opción apagada, la página sigue como hasta la 1.1 y lleva `hiddenLayerInWords`.
**Eventos emitidos**: `PAGE_PARSED` (por página), `DOCUMENT_PARSED`, `PDF_PASSWORD_REQUIRED`, `PDF_INVALID`.
**Errores**:
- `PDF_PASSWORD_REQUIRED` → recuperable: UI pide password, se reenvía con `password`.
- `PDF_INVALID` → no recuperable: `PIPELINE_FAILED`.
- Timeout por página → reintento (1) → `PDF_INVALID`.
**Cancelación**: entre páginas, SLA < 200 ms.
**Métricas**: `pageCount`, `wordCount`, `durationMs` por página y total, `textlessRatio = textlessPages.length / pageCount`.
**Etapa siguiente**: si `textlessPages.length > 0` → Etapa 2. Si no → Etapa 3.

---

## 4. Etapa 2 — OCR (OCR Engine)

**Entra**: para cada `pageIndex ∈ textlessPages` (y cada región de `ocrRegions`, ADR-065), el Orchestrator arma un descriptor liviano **sin imagen** (`OcrPageRequest`: `documentId`, `pageIndex`, `region?`, `dpi`, `languages`, `estimatedBytes`) y llama a `OcrEngine.processSession(requests, produce, ctx)`. Para una página completa usa `effectiveDpi = min(ctx.config.ocr.dpi, page.ocrDpiCap ?? ctx.config.ocr.dpi)`; para una región conserva el configurado. `produce` deriva `scale = request.dpi / 72` y recién invoca `RenderEngine.rasterizePage(documentId, pageIndex, scale, ctx, region?)` cuando `OcrEngine` reserva presupuesto para esa imagen. ADR-164 §2.3 permite hasta tres requests con pool LSTM 2 inyectado, para preparar una página mientras dos se reconocen; los demás casos conservan su límite previo. Todas las imágenes quedan dentro de `maxLiveImageBytes`, sin rasterizar el documento completo por anticipado (ADR-143/163). Precondición: el Orchestrator adelanta `RenderEngine.loadDocument(documentId, buffer, password?)` a esta etapa con los bytes retenidos de la etapa 0 (ADR-030, ADR-034 §1; el tercer argumento opcional lo agregó ADR-050 para los documentos encriptados).
**Sale**: `Word[]` por página con `confidence` y `source: "ocr"`. El PDF Engine fusiona esas palabras en `Page.words` (vía `OCR_PAGE_FINISHED`).
**Eventos emitidos**: `OCR_STARTED`, `OCR_PAGE_FINISHED`, `OCR_FINISHED`, `OCR_PAGE_FAILED`.
**Errores**:
- `OCR_PAGE_FAILED` → reintentable hasta `maxRetries = 2`. Si agota, esa página queda con `requiresOCR = true` y `ocrCompleted = false`; las detecciones posteriores se saltan sus ocurrencias (warning al usuario). **Excepción: si el job que falló era una región** (ADR-065 §9), la página **conserva su texto nativo** y su `requiresOCR` sigue en `false` — solo se pierde el contenido de esa región, y queda con `ocrCompleted = false`. **Una página con `hiddenLayer`** (ADR-245) cuyo OCR falla queda sin palabras, como cualquier escaneo, pero Regex y NER siguen leyendo su capa.
- Timeout por página → reintento (2) → `OCR_PAGE_FAILED`.
**Cancelación**: entre líneas reconocidas (Tesseract expone progreso), SLA < 200 ms.
**Métricas**: `pagesProcessed`, `avgConfidence`, `durationMs` por página y total.
**Etapa siguiente**: Etapa 3.

**Optimización**: las páginas se procesan en paralelo respetando el tamaño del `OcrPool`, y el presupuesto `ocr.maxLiveImageBytes` (default 128 MiB) acota cuántas imágenes rasterizadas pueden estar vivas a la vez, sin importar el largo del documento (ADR-143). La cola prioriza las páginas visibles en la UI (ver `05_Worker_Architecture.md` §6.2).

---

## 5. Etapa 3 — Normalización (shared)

**Entra**: `Page.text` y `Page.words` ya fusionados (PDF + OCR).
**Sale**: texto normalizado por página + `normalizedValue` precomputado para detección.
**Eventos emitidos**: ninguno (etapa interna síncrona en shared).
**Errores**: ninguno esperado.
**Cancelación**: entre páginas.
**Métricas**: `durationMs` total (debe ser < 5% del total del pipeline).

**Normalización aplicada**:
- Unicode NFC.
- Strip de espacios múltiples y de control chars.
- Preservación de mayúsculas/minúsculas (la comparación se hace en `normalizedValue` con lowercase + strip de puntuación redundante, pero el `value` original se conserva).
- Normalización de separadores decimales en CUIT/DNI (puntos y guiones estandarizados para comparar).

**Etapa siguiente**: Etapa 4.

---

## 6. Etapa 4 — Regex (Regex Engine)

**Entra**: `DocumentModel` con páginas y texto.
**Sale**: stream de `Occurrence[]` con `source: "regex"`, `confidence: 1.0`, `entityType` según el patrón matcheado.
**Eventos emitidos**: `ENTITY_FOUND` (por ocurrencia, **interno**), `REGEX_FINISHED`.
**Errores**: ninguno esperado (es determinista). Si un patrón custom del usuario es inválido, se descarta con warning y se continúa.
**Cancelación**: entre páginas, SLA < 200 ms.
**Métricas**: `occurrenceCount` por tipo, `durationMs`.

**Patrones default** (ver `core/Regex_Engine.md` para los regex exactos):
- DNI (AR): `\b\d{1,2}\.?\d{3}\.?\d{3}\b`
- CUIT/CUIL (AR): `\b\d{2}-?\d{8}-?\d\b`
- Teléfono (AR): mobile y landline, con/sin +54
- Email: RFC 5322 simplificado
- IBAN: `\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b`
- Tarjeta: Luhn-validating, 13–19 dígitos con separadores opcionales
- Fecha: `\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b` (con normalización de ambigüedad DD/MM vs MM/DD → se asume DD/MM para AR)
- Matrícula profesional: patrón AR específico
- Patente: AR vieja y nueva (Mercosur)

**Etapa siguiente**: Etapa 5 (NER) en paralelo con el inicio de la 6 (Grouping puede ir agrupando ocurrencias Regex mientras NER corre, porque `ENTITY_FOUND` es unificado).

---

## 7. Etapa 5 — NER (NER Engine)

**Entra**: `Page.text` por página.
**Sale**: stream de `Occurrence[]` con `source: "ner"`, `entityType ∈ {Person, Organization, Address, Date}` (ADR-023 §2), `confidence` según el modelo.
**Eventos emitidos**: `NER_STARTED`, `NER_MODEL_LOADING`, `NER_MODEL_READY`, `ENTITY_FOUND` (interno), `NER_PAGE_FINISHED`, `NER_FINISHED`.
**Errores**:
- `NER_MODEL_MISSING` → no recuperable en runtime; la UI debe ofrecer descargar el modelo o desactivar NER.
- `NER_PAGE_FAILED` → reintentable 1 vez; si agota, se descartan ocurrencias NER de esa página (las Regex se mantienen).
- Timeout por página → reintento (1) → descartar.
**Cancelación**: entre batches de inferencia, SLA < 200 ms.
**Métricas**: `occurrenceCount`, `avgConfidence`, `modelId`, `durationMs` por página.

**Etapa siguiente**: Etapa 6. NER termina antes que Grouping (Grouping espera `REGEX_FINISHED` + `NER_FINISHED` antes de emitir `GROUPING_FINISHED`, pero va creando grupos incrementales a medida que llegan `ENTITY_FOUND`).

---

## 8. Etapa 6 — Agrupación (Grouping Engine)

**Entra**: stream de `Occurrence` vía `ENTITY_FOUND`. La sesión la abre el Orchestrator (`grouping.startSession(documentId)`) antes de despachar la detección; el cierre es automático al recibir `REGEX_FINISHED` + `NER_FINISHED`, o lo invoca el Orchestrator (`finishSession`) tras `REGEX_FINISHED` cuando NER está desactivado (ADR-034 §2).
**Sale**: `EntityGroup[]` con `indexInType` secuencial por tipo, `canonicalValue`, `aliases`, `members`.
**Eventos emitidos**: `ENTITY_GROUP_CREATED`, `ENTITY_GROUP_UPDATED`, `ENTITY_GROUP_REMOVED`, `GROUPING_FINISHED`.
**Errores**: ninguno esperado. Si dos grupos deben fusionarse (decisión del usuario), se emite `ENTITY_GROUP_UPDATED` y `ENTITY_GROUP_REMOVED`.
**Cancelación**: entre grupos procesados, SLA < 200 ms.
**Métricas**: `groupCount` por tipo, `occurrenceCount` total, `durationMs`.

**Algoritmo**:
1. Para cada `Occurrence`, se busca un grupo existente del mismo `entityType` cuyo `normalizedValue` de algún `alias` coincida exactamente con `occurrence.normalizedValue`. Si se encuentra, se agrega.
2. Si no hay coincidencia exacta, se busca por similitud fuzzy (Levenshtein normalizado) con umbral `GROUPING_SIMILARITY_THRESHOLD = 0.88`. Si se encuentra, se agrega como alias y se actualiza `canonicalValue` (el más frecuente o el más largo).
3. Si no hay match, se crea un grupo nuevo con `indexInType = nextIndex(type)`.
4. `canonicalValue` = el alias con mayor frecuencia; en empate, el más largo (más informativo).

**`indexInType`** es **provisional** durante el procesamiento incremental (orden de llegada de `ENTITY_FOUND`) y se **renumera canónicamente una sola vez en `finishSession`**, antes de emitir `GROUPING_FINISHED`, por orden de primera aparición documental (`pageIndex` asc, luego `bbox.y` asc, luego `bbox.x` asc) — así el resultado final es determinístico sin importar el orden de llegada (ADR-028). Tras la renumeración es estable por sesión: si un grupo se elimina, su índice **no** se reasigna (se saltea). Si dos grupos se fusionan, el resultante conserva el menor `indexInType` y el otro se libera. Export corre después de `GROUPING_FINISHED`, así que siempre ve índices canónicos.

**Etapa siguiente**: Etapa 7.

---

## 9. Etapa 7 — Conflictos (Grouping Engine)

**Entra**: `EntityGroup[]` + `Occurrence[]` con sus `source` y `bbox`.
**Sale**: `Conflict[]`.
**Eventos emitidos**: `CONFLICT_DETECTED`, `CONFLICT_RESOLVED`.
**Errores**: ninguno.
**Cancelación**: no aplica (síncrono, rápido).
**Métricas**: `conflictCount` por `reason`.

**Tipos de conflicto** (ver `03_Data_Model.md` §15):
- `overlap`: dos `Occurrence` de distintos `entityType` comparten bbox (intersección > 50%).
- `disagree`: Regex y NER asignan tipos distintos al mismo span.
- `low_confidence`: NER con `confidence < NER_CONFIDENCE_THRESHOLD = 0.7`.
- `ambiguous_canonical`: varios aliases con misma frecuencia; `canonicalValue` se elige arbitrariamente y se marca conflicto para que el usuario confirme.

**Resolución default automática** (no bloqueante, marcable por el usuario):
- `overlap`: gana el de mayor `confidence` y, en empate, el de `source: "regex"` (determinístico).
- `disagree`: gana Regex.
- `low_confidence`: se descarta la ocurrencia NER (no se agrupa).
- `ambiguous_canonical`: se mantiene el arbitrario.

El usuario puede overridear cualquiera desde la UI, emitiendo `CONFLICT_RESOLVE_REQUESTED`.

**Etapa siguiente**: Etapa 8.

---

## 10. Etapa 8 — Vista previa parcial (Render Engine)

**Entra**: `Document` + `EntityGroup[]` + `Annotation[]` + PDF fuente: antes del primer render, el Orchestrator carga los bytes retenidos en la etapa 0 vía `RenderEngine.loadDocument(documentId, buffer, password?)` (una sola vez por documento; ADR-030, tercer argumento por ADR-050). Si el documento tenía páginas sin texto, `loadDocument` ya ocurrió en la etapa 2 (rasterización para OCR, ADR-034 §1) y **no** se repite.
**Sale**: `canvasBlobUrl` por página visible en la UI (original + anonimizado).
ADR-204 añade `interactionGeometry` al preview anonimizado, ligado al mismo
raster/revisión/escala. La UI usa ese mapa para lupa y selección; no agrega
estos overlays al PDF exportado. Tipos y vigencia en Contracts §5.1/§8 y
Render/Orchestrator, sin una nueva etapa del pipeline.
**Eventos emitidos**: `PREVIEW_UPDATED` (por página), `PREVIEW_PAGE_FAILED`.
**Errores**: `PREVIEW_PAGE_FAILED` → reintento (1) → se muestra placeholder en la UI.
**Cancelación**: entre páginas.
**Métricas**: `pagesRendered`, `durationMs` por página.

**Estrategia**:
- Solo se renderizan las páginas visibles en el viewport + 1 página antes y después (preemptive).
- ~~Se renderiza primero el lado "original" (más rápido, sin reemplazos) y luego el "anonimizado".~~ **Enmendado por ADR-056 §1 (2026-08-05)**: un `RENDER_REQUESTED` produce el render de **un solo lado**, el que indica su `kind` requerido — no de los dos. Cada panel del visor pide lo suyo; si los dos lados hacen falta, son dos eventos. Renderizar los dos ante un solo pedido era correcto mientras el visor tenía scroll sincronizado (los dos paneles mostraban siempre el mismo rango) y dejó de serlo con ADR-054: scrollear un panel refrescaba el otro. Este bullet era la justificación citada por el código que lo hacía.
- Cuando el usuario edita un grupo, se re-renderizan solo las páginas afectadas: el Orchestrator media los `ENTITY_GROUP_*` y re-invoca `renderPage` con los reemplazos recomputados del snapshot de Grouping (ADR-044; reemplaza al delta render interno de Render, retirado).
- Ver `07_Performance_Strategy.md` para virtualización.

**Etapa siguiente**: Etapa 9 (interactiva, puede durar indefinidamente).

---

## 11. Etapa 9 — Edición de grupos/reglas (UI)

**Entra**: input del usuario vía eventos del canal `ui`.
**Sale**: mutaciones de `EntityGroup` y `Rule` (con copia estructural), re-render delta.
**Eventos emitidos (UI → Core)**: `GROUP_UPDATE_REQUESTED`, `GROUP_MERGE_REQUESTED`, `GROUP_SPLIT_REQUESTED`, `RULE_CREATED`, `RULE_UPDATED`, `RULE_DELETED`, `CONFLICT_RESOLVE_REQUESTED`.
**Eventos emitidos (Core → UI)**: `ENTITY_GROUP_UPDATED`, `GROUP_REPLACEMENT_CHANGED`, `GROUP_TOGGLED`, `CONFLICT_RESOLVED`, `PREVIEW_UPDATED` (delta).
**Errores**: si el `groupId` referenciado no existe, el Orchestrator descarta el evento con warning. Si el `patch` viola invariantes del `EntityGroup`, se rechaza con error tipado.
**Cancelación**: no aplica.
**Métricas**: `editsCount`, `timeToFirstExport` (UX).

**Etapa siguiente**: Etapa 10 cuando el usuario dispara `EXPORT_REQUESTED` (no antes, porque el usuario puede seguir editando).

---

## 12. Etapa 10 — Render completo (Render Engine)

**Entra**: `Document` + `EntityGroup[]` (enabled) + `Replacement[]` resueltos. El PDF fuente ya está cargado en Render desde la etapa 8 (`loadDocument`; ADR-030).
**Sale**: por página, `ImageData` (preview) o `EncodedPageImage` PNG/JPEG (export y rasterizado para OCR, ADR-158 §1), lista para ensamblar en el Export Engine.
**Eventos emitidos**: `RENDER_FINISHED`, `RENDER_FAILED`.
**Errores**: `RENDER_FAILED` → reintento (1) → `EXPORT_FAILED`.
**Cancelación**: entre páginas, SLA < 200 ms.
**Métricas**: `pagesRendered`, `durationMs` total.

**Etapa siguiente**: Etapa 11.

---

## 13. Etapa 11 — Exportación (Export Engine)

**Entra**: `EncodedPageImage[]` (imágenes codificadas de páginas anonimizadas, obtenidas vía `RenderPageProvider`; ADR-032 §1) + `ExportMetadata` (mínima, sanitizada).
**Sale**: `ArrayBuffer` del PDF nuevo (transferido de vuelta al host) + `blobUrl` para descarga.
**Eventos emitidos**: `EXPORT_STARTED`, `EXPORT_PROGRESS`, `EXPORT_FINISHED`, `EXPORT_FAILED`.
**Errores**:
- `EXPORT_FAILED` → reintento (1) → el documento vuelve a la etapa que tenía (`Ready` o `Done`), sin `PIPELINE_FAILED` (ADR-277 §1).
- `EXPORT_NO_ENABLED_GROUPS` → warning al usuario: "no hay grupos habilitados, el export será idéntico al original". No bloqueante (puede ser legítimo si el usuario desactivó todo).
**Cancelación**: entre páginas, SLA < 200 ms.
**Métricas**: `pagesExported`, `sizeBytes`, `durationMs`.

**Garantía de no recuperabilidad**:
- El PDF final se reconstruye desde cero con pdf-lib sobre las imágenes renderizadas.
- No se conserva ninguna capa de texto del original. El PDF con texto (abajo) lleva una capa armada de cero, con solo el texto que se ve en la imagen.
- No se conserva metadata sensible del original (ver `08_Security_Model.md`).
- No se conservan bookmarks, JavaScript embebido, ni forms del original (se descartan).

**El Word limpio** (ADR-243, `output: "docx"`): entra el paquete limpio y la alineación que retiene el Orchestrator, y sale el `.docx`. No se rasteriza ninguna página: solo las imágenes que llevan una tapa, por `RenderPageProvider.coverImagePart`. Si un reemplazo no se ubica en el XML (`EXPORT_DOCX_UNLOCATED`) o la verificación encuentra algo (`EXPORT_DOCX_VERIFY_FAILED`), no se escribe ningún archivo, el documento vuelve a la etapa en que estaba y el usuario puede exportar en PDF. Las salidas PDF de un Word no llevan las páginas de `origin: "unseen-text"`.

**El PDF con texto** (ADR-244, `output: "pdf-text"`): las mismas imágenes que el PDF imagen, y encima de cada página una capa de texto invisible con solo el texto que se ve. Las palabras nativas pasan por la prueba de visibilidad del Render Engine, en el mismo trabajo que dibuja la página; las de OCR pasan siempre; una palabra que toca una tapa no entra y en su lugar va el reemplazo. Antes de entregar, el PDF se relee con el PDF Engine. Si la prueba no se puede correr o la relectura encuentra algo (`EXPORT_PDF_TEXT_VERIFY_FAILED`), no se entrega ningún archivo, el documento vuelve a la etapa en que estaba y el usuario puede exportar el PDF imagen (`core/Export_Engine.md` §10.2).

**Etapa siguiente**: `Done`. El documento sigue cargado para más ediciones/exports.

---

## 14. Matriz de etapas vs workers

| Etapa | Pool usado | Job type |
|---|---|---|
| 1. Extracción | `PdfPool` | `pdf-parse` |
| 2. OCR | `OcrOrientationPool` serial → `OcrPool` | `ocr-orient` → `ocr-page` (ADR-164; secuencia por imagen, sin barrera de documento) |
| 3. Normalización | (main thread, shared) | – |
| 4. Regex | (main thread, CPU bajo) | – |
| 5. NER | `NerPool` | `ner-page` |
| 6. Agrupación | (main thread) | – |
| 7. Conflictos | (main thread) | – |
| 8. Vista previa parcial | `RenderPool` | `render-page` |
| 9. Edición | (main thread) | – |
| 10. Render completo | `RenderPool` | `render-page` (en `mode: "full"`, prioridad 1000 — camino de export) |
| 11. Exportación | ExportWorker único de `export-engine` (sin pool — ADR-036 §1); los renders full que consume corren en `RenderPool` | `export-page` |

Regex y Agrupación corren en main thread porque son ligeros (< 5% del total). Si futuras versiones los hacen pesados (patrones custom complejos, agrupación semántica), migran a su propio pool vía ADR. La etapa 2 usa además `RenderPool` para rasterizar las páginas sin texto (`RasterizePagePayload` bajo `render-page`, ADR-034 §1/ADR-036 §4).

---

## 15. Diagrama de secuencia completo

```mermaid
sequenceDiagram
  participant U as Usuario
  participant UI
  participant Orch as Orchestrator
  participant PP as PdfPool
  participant OP as OcrPool
  participant NP as NerPool
  participant GE as Grouping Engine
  participant RP as RenderPool
  participant EE as Export Engine

  U->>UI: arrastra PDF
  UI->>Orch: DOCUMENT_IMPORTED
  Orch->>PP: dispatch pdf-parse (transfiere buffer)
  PP-->>Orch: PAGE_PARSED x N
  PP-->>Orch: DOCUMENT_PARSED (textlessPages?)
  alt hay páginas sin texto
    Orch->>OP: dispatch ocr-page x M (clona la imagen PNG, ADR-158)
    OP-->>Orch: OCR_PAGE_FINISHED x M
    OP-->>Orch: OCR_FINISHED
  end
  Orch->>Orch: Regex (main thread)
  Orch-->>GE: ENTITY_FOUND (regex) x K
  Orch->>NP: dispatch ner-page x N
  NP-->>Orch: NER_PAGE_FINISHED x N
  Orch-->>GE: ENTITY_FOUND (ner) x L
  GE-->>UI: ENTITY_GROUP_CREATED (incremental)
  GE-->>Orch: GROUPING_FINISHED
  Orch-->>UI: PIPELINE_READY
  loop edición
    U->>UI: edita grupo/regla
    UI->>GE: GROUP_UPDATE_REQUESTED
    GE-->>UI: ENTITY_GROUP_UPDATED + GROUP_REPLACEMENT_CHANGED
    GE-->>Orch: ENTITY_GROUP_UPDATED
    Orch->>RP: renderPage (páginas afectadas, reemplazos del snapshot — ADR-044)
    RP-->>UI: PREVIEW_UPDATED
  end
  U->>UI: Export
  UI->>EE: EXPORT_REQUESTED
  EE->>RP: render-page x N (full, anonimizado)
  RP-->>EE: página lista
  EE-->>UI: EXPORT_PROGRESS x N
  EE-->>UI: EXPORT_FINISHED (blobUrl)
  UI->>U: descarga
```

---

## 16. Referencias

- `03_Data_Model.md` — tipos de cada etapa.
- `04_Event_System.md` — eventos emitidos.
- `05_Worker_Architecture.md` — pools y jobs.
- `07_Performance_Strategy.md` — virtualización, streaming, memoria.
- `core/<Engine>_Engine.md` — detalle de cada etapa.
- `core/Orchestrator.md` §2, §6, §13.18-§13.22 y `core/Grouping_Engine.md` §6 — re-análisis parcial (`reanalyze`): transiciones adicionales `Ready → OCRing | Detecting | Grouping` y `Failed → Detecting | Grouping` sobre este mismo diagrama de etapas, preservando ediciones del usuario (ADR-038).
