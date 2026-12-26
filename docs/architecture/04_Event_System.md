<!-- CONTEXT: scope=eventos | dependencias=03_Data_Model.md,core/Contracts.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md,adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md,adr/ADR-044-Preview-Grupos-Mediacion-Orchestrator.md,adr/ADR-056-RenderRequested-Kind-Por-Panel.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md | audiencia=IA+humanos | fase=1 (§2/§5/§6/§10 actualizados en fase 10: RENDER_REQUESTED.scale —ADR-037—, PIPELINE_READY/GROUPING_FINISHED emitibles más de una vez y dedup real de ENTITY_FOUND —ADR-038—; §6/§11: ENTITY_GROUP_* al Orchestrator y Render sin suscripciones a grouping —ADR-044—; fase 11: §10 RENDER_REQUESTED.kind requerido —ADR-056—; fase 10.6: §10 `GROUP_UPDATE_REQUESTED.patch` gana `personGender?: PersonGenderChoice`, con el tercer estado del selector como valor explícito `"neutral"` —ADR-069 §4—; fase 1.1: §5 `REGEX_FINISHED.skippedFormats` y la UI como receptora —ADR-220 §6—, §10 `CONFLICT_RESOLVE_REQUESTED.entityType` pasa a `EntityTypeId` —ADR-219 §1—) -->

# Anonly — Sistema de Eventos (TAD bloque 7)

> Tabla exhaustiva de **todos** los eventos del sistema. Cada evento tiene: nombre (valor del enum `EngineEvents`), emisor, receptores, payload (tipo exacto), timing, idempotencia, orden y notas. Es la fuente de verdad. Si un evento no está aquí, **no existe** y no debe ser emitido ni escuchado por nadie.

**Principio**: la comunicación motor↔motor y motor↔UI es **únicamente** por eventos. Sin llamadas directas. Sin referencias cruzadas. Ver `01_Technical_Architecture_Document.md` §2 principio A-5.

---

## 1. Convenciones

- **Timing**: `sync` (el emisor espera la entrega) o `async` (fire-and-forward, el emisor no bloquea).
- **Idempotente**: `sí` significa que recibir el mismo evento dos veces no altera el estado observable. Todos los eventos de progreso son idempotentes.
- **Orden**: garantías de orden entre eventos. `por-documento` = ordenados por `documentId`. `por-página` = ordenados por `pageIndex` dentro del mismo emisor. `none` = sin garantía.
- **Channels**: el bus tipado tiene un canal por `EngineId` + un canal `ui` y un canal `pipeline`. Los receptores se suscriben a canales.

---

## 2. Eventos de pipeline (canal `pipeline`)

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `DOCUMENT_IMPORTED` | Orchestrator | UI | `{ documentId, name, sizeBytes }` | async | sí | none | El PDF Engine no se suscribe: el Orchestrator lo invoca directamente (`PdfEngine.process`), consistente con ADR-014. Ver `core/Orchestrator.md`. |
| `PIPELINE_STAGE_CHANGED` | Orchestrator | UI | `{ documentId, stage: PipelineStage, progress: number }` | async | sí | por-documento | Para la barra de progreso. |
| `PIPELINE_PROGRESS` | Orchestrator | UI | `{ documentId, stage, current, total }` | async | sí | por-documento | Granular por página. |
| `PIPELINE_READY` | Orchestrator | UI | `{ documentId, groupCount, conflictCount }` | async | sí | none | Cuando llega a `Ready`. Puede emitirse **más de una vez** por documento: una por cada pasada de `reanalyze` (ADR-038 §5). |
| `PIPELINE_CANCELLED` | Orchestrator | UI | `{ documentId, reason }` | async | sí | none | Los motores **no** se suscriben: la cancelación les llega por `AbortSignal`/`CANCEL` a pools (`05_Worker_Architecture.md` §3; ADR-034 §4). |
| `PIPELINE_FAILED` | Orchestrator | UI | `{ documentId, error: SerializedEngineError }` | async | sí | none | Error fatal no recuperable. (Errata ADR-036 §9: decía `EngineError`; los payloads del bus transportan la forma serializada, `Contracts.md` §8.) |
| `CANCEL_REQUESTED` | UI | Orchestrator | `{ documentId, jobId? }` | sync | sí | none | Inicia abort. |

---

## 3. Eventos de PDF Engine (canal `pdf`)

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `PAGE_PARSED` | PDF Engine | Orchestrator | `{ documentId, pageIndex, wordCount, requiresOCR }` | async | sí | por-página | Una emisión por página. |
| `DOCUMENT_PARSED` | PDF Engine | Orchestrator | `{ documentId, pageCount, textlessPages: number[], sourceKind, sourceFormat }` | async | sí | none | Dispara OCR si `textlessPages.length > 0`. |
| `PDF_PASSWORD_REQUIRED` | PDF Engine | UI, Orchestrator | `{ documentId }` | async | sí | none | La UI se suscribe directo al canal `pdf` y pide el password (`retryWithPassword`); el Orchestrator solo deja el stage en `Extracting` a la espera (ADR-034 §4). |
| `PDF_INVALID` | PDF Engine | Orchestrator | `{ documentId, reason }` | async | sí | none | Aborta pipeline. |

**ADR-243 §9 (1.2)**: con las páginas extra de un Word, el PDF Engine emite
`PAGE_PARSED` con el índice final de cada página y no emite un segundo
`DOCUMENT_PARSED`. El `pageCount` del `DOCUMENT_PARSED` de un Word no cuenta
esas páginas, que se suman después.

---

## 3bis. Eventos de Convert Engine (canal `convert`)

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `CONVERSION_PAGE_FINISHED` | Convert Engine | Orchestrator | `{ documentId, pageIndex, pageCount }` | async | sí | por-página | Solo imágenes (ADR-239 §2). El Orchestrator lo traduce a `PIPELINE_PROGRESS` en `Importing`. Un Office no lo emite (ADR-240 §7). |
| `OFFICE_PASSWORD_REQUIRED` | Convert Engine | UI, Orchestrator | `{ documentId, incorrect }` | async | sí | none | Un Office cifrado (ADR-242 §3). La UI pide la contraseña, como con el PDF, y llama `retryWithPassword`; `incorrect: true` si la que llegó no es la correcta. El Orchestrator deja el stage en `Importing` a la espera. |

---

## 4. Eventos de OCR Engine (canal `ocr`)

**ADR-164 (T-5)**: no cambia ningún evento de dominio. `ocr-orient` es un nuevo
WorkerJobType para los eventos WORKER_JOB_* existentes en canal Workers; no
produce OCR_PAGE_FINISHED ni OCR_PAGE_FAILED directamente. OcrEngine emite una
sola terminación/falla por página tras sus pasos de orientación y reconocimiento.
El aviso de UI sigue contando OCR_PAGE_FAILED, sin duplicarlo por el job interno.

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `OCR_STARTED` | OCR Engine | UI | `{ documentId, pagesToProcess: number[], modelLoading? }` | async | sí | none | |
| `OCR_PAGE_FINISHED` | OCR Engine | Orchestrator, UI | `{ documentId, pageIndex, wordCount, confidence, unreadableInk? }` | async | sí | none | Orchestrator lee `Word[]` de `ctx.cache` (clave `ocr-words:<documentId>:<pageIndex>`) y aplica la función pura `fuseOcrPage` de `pdf-engine` sobre su `Document` retenido (ver ADR-014, ADR-041). PDF Engine no se suscribe a este evento. `unreadableInk: true` (ADR-190 §4) marca una página entera con tinta que terminó sin lectura fiable: **ausente ≡ false**. La UI lo usa para el aviso de la página y la confirmación del export. |
| `OCR_FINISHED` | OCR Engine | Orchestrator | `{ documentId, durationMs, modelDownloaded? }` | async | sí | none | Dispara detección. |
| `OCR_PAGE_FAILED` | OCR Engine | Orchestrator | `{ documentId, pageIndex, error: SerializedEngineError }` | async | sí | none | Reintentable hasta `maxRetries`. (Errata ADR-036 §9: decía `EngineError`.) |

---

## 5. Eventos de Regex y NER (canales `regex`, `ner`)

Ambos emiten el mismo evento `ENTITY_FOUND` pero con `source` distinto. **`ENTITY_FOUND` es interno**: solo lo escucha el Grouping Engine. La UI **nunca** se suscribe a `ENTITY_FOUND`.

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `ENTITY_FOUND` | Regex Engine, NER Engine | Grouping Engine | `{ documentId, occurrence: Occurrence }` | async | sí | por-página | `occurrence.source ∈ {regex, ner, manual}`; `manual` es el de las ocurrencias de `findLiteral` (ADR-061). Idempotencia real: Grouping descarta en silencio una ocurrencia cuya identidad `(entityType, pageIndex, bbox, normalizedValue)` ya está registrada en la sesión — invariante permanente que sostiene el re-análisis parcial (ADR-038 §3), no solo un caso especial de reanalyze. |
| `REGEX_FINISHED` | Regex Engine | Orchestrator, Grouping Engine, UI | `{ documentId, occurrenceCount, durationMs, skippedFormats? }` | async | sí | none | Grouping lo usa para su auto-finish (junto a `NER_FINISHED`); si NER está desactivado, el Orchestrator invoca `finishSession` directamente (ADR-034 §2). `skippedFormats` (ADR-220 §6): formatos que no se aplicaron en alguna página, con sus páginas; **ausente ≡ ninguno**. La UI lo usa para avisar qué formato no cubrió qué páginas, igual que `unreadableInk` de `OCR_PAGE_FINISHED`. Nunca lleva texto del documento. |
| `NER_STARTED` | NER Engine | UI | `{ documentId, pageCount, modelId, modelLoading? }` | async | sí | none | `modelLoading?: true` solo en la primera descarga del modelo; omitido si ya está cacheado (ADR-024 §1). |
| `NER_MODEL_LOADING` | NER Engine | UI | `{ modelId, progress: number }` | async | sí | none | Progreso de descarga/carga del modelo ONNX. |
| `NER_MODEL_READY` | NER Engine | UI | `{ modelId }` | async | sí | none | |
| `NER_PAGE_FINISHED` | NER Engine | Orchestrator | `{ documentId, pageIndex, occurrenceCount }` | async | sí | por-página | |
| `NER_FINISHED` | NER Engine | Orchestrator, Grouping Engine | `{ documentId, occurrenceCount, durationMs }` | async | sí | none | Grouping lo usa para su auto-finish (ADR-034 §2). |

---

## 6. Eventos de Grouping Engine (canal `grouping`)

Estos son los eventos que la UI **sí** escucha para construir el árbol de entidades.

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `ENTITY_GROUP_CREATED` | Grouping Engine | UI, Orchestrator | `{ documentId, group: EntityGroup }` | async | no | none | Crea un nodo en el árbol. El Orchestrator lo media hacia el preview: mapa `groupId → páginas` + re-render con reemplazos del snapshot (ADR-044). |
| `ENTITY_GROUP_UPDATED` | Grouping Engine | UI, Orchestrator | `{ documentId, group: EntityGroup, changes: ReadonlyArray<keyof EntityGroup> }` | async | sí | none | Mutación por copia: el `group` es una nueva ref. Mediado al preview igual que `CREATED` (ADR-044). |
| `ENTITY_GROUP_REMOVED` | Grouping Engine | UI, Orchestrator | `{ documentId, groupId }` | async | sí | none | El Orchestrator re-renderiza las páginas que el grupo ocupaba (mapa retenido, ADR-044). Desde ADR-171 también lo dispara `GROUP_REMOVE_REQUESTED` (eliminación pedida por el usuario). |
| `GROUP_REPLACEMENT_CHANGED` | Grouping Engine | UI | `{ documentId, groupId, mode, value }` | async | sí | none | Render ya no se suscribe (ADR-044): el re-render de páginas afectadas lo media el Orchestrator vía el `ENTITY_GROUP_UPDATED` que siempre acompaña a este evento (punto único de emisión en Grouping). |
| `GROUP_TOGGLED` | Grouping Engine | UI | `{ documentId, groupId, enabled }` | async | sí | none | Ídem `GROUP_REPLACEMENT_CHANGED`: sin receptor en Render desde ADR-044. |
| `CONFLICT_DETECTED` | Grouping Engine | UI | `{ documentId, conflict: Conflict }` | async | sí | none | |
| `CONFLICT_RESOLVED` | Grouping Engine | UI | `{ documentId, conflictId, entityType }` (ADR-083: el tipo con que se resolvió, no un modo) | async | sí | none | |
| `GROUPING_FINISHED` | Grouping Engine | Orchestrator | `{ documentId, groupCount, conflictCount, durationMs }` | async | sí | none | Dispara `PIPELINE_READY`. Puede emitirse **más de una vez** por documento tras `reopenSession`/`finishSession` re-ejecutado tras un `reanalyze` (ADR-038 §2, §5). |

---

## 7. Eventos de Render Engine (canal `render`)

**Enmienda ADR-204:** `PREVIEW_UPDATED` gana
`interactionGeometry?: PreviewInteractionGeometry` (Contracts §5.1/§8).
Los tres tipos nuevos del modelo (`PreviewWordPosition`,
`PreviewCoveredRegion`, `PreviewInteractionGeometry`) se declaran en Contracts
§5.1 antes de implementarse en shared; no agregan nombres a EngineEvents.
Presente en los nuevos previews anonimizados, incluso sin reemplazos;
ausente en original. Ausencia significa geometría desconocida: no admite
hit-test ni resaltado anonimizado. Se entrega junto al blob desde la misma
entrada de cache, también en hits. No se agrega evento nuevo. La UI verifica
la revisión vigente de la página mediante el façade antes de usar el mapa;
las reglas de propiedad de blob URLs permanecen en el Orchestrator.

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `PREVIEW_UPDATED` | Render Engine | UI, Orchestrator | `{ documentId, pageIndex, kind: "original" \| "anonymized", canvasBlobUrl, degraded? }` | async | sí | por-página | Vista previa incremental de una página. `kind` indica a qué visor (original o anonimizado) corresponde el blob (ver ADR-016). El `canvasBlobUrl` lo crea el lado host del motor; el Orchestrator lo escucha solo para revocar el URL anterior de la misma clave (ADR-034 §5). `degraded` (ADR-062 §1) transporta las anotaciones `Degraded` de **este** render: **ausente ≡ vacío** (§2), el consumidor **reemplaza** el veredicto de la página en vez de acumularlo y **descarta los eventos con `kind: "original"`** (§3). Lo emite también el **cache hit**, desde la entrada guardada (§4) — si no, la marca de la UI parpadea al volver a una página ya vista. |
| `PREVIEW_PAGE_FAILED` | Render Engine | Orchestrator | `{ documentId, pageIndex, error }` | async | sí | none | |
| `RENDER_FINISHED` | Render Engine | Orchestrator, UI | `{ documentId, pageIndices, durationMs }` | async | sí | none | |
| `RENDER_FAILED` | Render Engine | Orchestrator | `{ documentId, error }` | async | sí | none | |

> `RENDER_REQUESTED` es un evento emitido por la UI y viaja por el canal `ui` (ver §10 y ADR-015).

---

## 8. Eventos de Export Engine (canal `export`)

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `EXPORT_STARTED` | Export Engine | UI | `{ documentId }` | async | sí | none | |
| `EXPORT_PROGRESS` | Export Engine | UI | `{ documentId, current, total }` | async | sí | por-página | |
| `EXPORT_FINISHED` | Export Engine | UI, Orchestrator | `{ documentId, blobUrl, sizeBytes, durationMs, output, pdfA }` | async | sí | none | `blobUrl` es `URL.createObjectURL` creado por el motor (lado host). El Orchestrator lo escucha para transicionar `stage → Done` y registrar/revocar el URL (ADR-034 §5). |
| `EXPORT_FAILED` | Export Engine; el Orchestrator si falla la preparación (ADR-277 §1) | UI, Orchestrator | `{ documentId, error: SerializedEngineError }` | async | sí | none | El Orchestrator lo escucha para devolver el documento a su etapa (ver `06_Pipeline.md` §13). (Errata ADR-036 §9: decía `EngineError`.) |

> `EXPORT_REQUESTED` es un evento emitido por la UI y viaja por el canal `ui` (ver §10 y ADR-015).

---

## 9. Eventos de Workers (canal `workers`)

No son eventos funcionales; son infraestructura del pool. El Orchestrator los traduce a eventos funcionales.

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `WORKER_JOB_DISPATCHED` | WorkerPool | (logs) | `{ jobId, workerId, type }` | async | sí | none | Solo para telemetría. |
| `WORKER_JOB_COMPLETED` | Worker | WorkerPool | `{ jobId, result: Serializable }` | async | sí | none | |
| `WORKER_JOB_FAILED` | Worker | WorkerPool | `{ jobId, error }` | async | sí | none | |
| `WORKER_JOB_CANCELLED` | Worker | WorkerPool | `{ jobId, signalId }` | async | sí | none | |
| `WORKER_JOB_TIMEOUT` | WorkerPool | Orchestrator | `{ jobId, timeoutMs }` | async | sí | none | Reintento o cancelación según config. |
| `WORKER_POOL_SATURATED` | WorkerPool | Orchestrator | `{ type, queueLength }` | async | sí | none | Para backpressure. |

---

## 10. Eventos de UI (canal `ui`)

Inputs del usuario que mutan el estado de grupos/reglas/pipeline o solicitan trabajo a un motor. **Todo evento emitido por la UI viaja por el canal `ui`** (ADR-015). Siempre `sync` para que el Orchestrator pueda validar antes de confirmar.

| Evento | Emisor | Receptores | Payload | Timing | Idempotente | Orden | Notas |
|---|---|---|---|---|---|---|---|
| `RENDER_REQUESTED` | UI | Render Engine | `{ documentId, pageIndices: number[], mode: "preview" \| "full", kind: "original" \| "anonymized", scale?: number }` | sync | sí | none | Solicitud de render de páginas visibles. `kind` **requerido** (ADR-056 §1): identifica el panel que pide, y el motor renderiza **solo** ese lado — antes reconstruía los dos por página, lo que con scroll independiente (ADR-054) hacía que scrollear un panel refrescara el otro. Lo determina el panel emisor, nunca el toggle de sincronización de scroll (ADR-056 §2). `scale?` (ADR-037 §1): ausente → `previewScale`/`fullScale` según `mode`; fuera de `(0, MAX_RENDER_SCALE]` → no-op con `warn`. Un request con escala distinta de una pendiente en cola la descarta; uno en vuelo se aborta cooperativamente (supersede por página, ADR-037 §4), y la entrada de supersede se registra **solo para el `kind` pedido** (ADR-056 §4). |
| `EXPORT_REQUESTED` | UI | Orchestrator | `{ documentId, options: ExportOptions }` | sync | sí | none | Dispara el flujo de export. El Export Engine no se suscribe: el Orchestrator arma `ExportEngineInput` (incluido el `RenderPageProvider` preconfigurado con las `options`) y llama `ExportEngine.export()` directamente, consistente con ADR-014 (ver ADR-032 §2). |
| `GROUP_UPDATE_REQUESTED` | UI | Grouping Engine | `{ documentId, groupId, patch: Partial<Pick<EntityGroup, "type" \| "replacementMode" \| "replacementValue" \| "enabled" \| "canonicalValue">> & { personGender?: PersonGenderChoice } }` | sync | sí | none | Grouping valida y emite `ENTITY_GROUP_UPDATED` + `GROUP_REPLACEMENT_CHANGED`. `personGender` (ADR-069 §4): `"f"`/`"m"` escriben el campo, **`"neutral"` lo borra** (el tercer estado del selector viaja como valor, no como ausencia de clave), y en los tres casos el motor marca la elección como del humano para que ninguna inferencia posterior la pise. Sobre un grupo de `type` distinto de `Person` se ignora con `warn`. **`type` (ADR-082 §1)**: reclasifica el grupo — arrastra `indexInType` (secuencia por tipo), el label del token, la re-resolución de reglas de scope `type` y el `personGender`; los `SessionOccurrenceRecord` **no** lo siguen (conservan el tipo del detector, ADR-082 §3). Igual al vigente = no-op. |
| `GROUP_MERGE_REQUESTED` | UI | Grouping Engine | `{ documentId, sourceGroupId, targetGroupId }` | sync | sí | none | Fusiona dos grupos en uno. |
| `GROUP_SPLIT_REQUESTED` | UI | Grouping Engine | `{ documentId, groupId, occurrenceIds: string[] }` | sync | sí | none | Crea un grupo nuevo con esas ocurrencias. |
| `GROUP_REMOVE_REQUESTED` | UI | Grouping Engine | `{ documentId, groupId }` | sync | sí | none | **ADR-171**: el usuario elimina la entidad. Grouping la quita (`ENTITY_GROUP_REMOVED`), descarta sus conflictos (`CONFLICT_RESOLVED`) y **suprime sus valores** (`Session.removedValues`, interno) para que un re-análisis no la vuelva a crear. Grupo inexistente → `warn` + no-op. |
| `RULE_CREATED` | UI | Grouping Engine | `{ documentId, rule: Rule }` | sync | sí | none | |
| `RULE_UPDATED` | UI | Grouping Engine | `{ documentId, ruleId, patch }` | sync | sí | none | |
| `RULE_DELETED` | UI | Grouping Engine | `{ documentId, ruleId }` | sync | sí | none | |
| `CONFLICT_RESOLVE_REQUESTED` | UI | Grouping Engine | `{ documentId, conflictId, entityType?: EntityTypeId, winner?: "manual" \| "detected" }` | sync | sí | none | **ADR-083 §1**: el usuario elige el **tipo de entidad**, no un `ReplacementMode` (ese se edita en la fila del grupo). Ausente = default: el candidato de mayor `confidence`, empate a `regex` — que con `confidence: 1.0` de regex coincide con la resolución automática ya vigente, o sea que confirmar no cambia datos. Aplicar reclasifica por la vía de ADR-082 §2. **ADR-174 §3**: `winner` solo en conflictos con `heldManual` (una ocurrencia manual perdió la superposición y quedó retenida): `"manual"` la agrupa, `"detected"` la descarta; ausente = `"detected"`; en otro conflicto, rechazo con `warn`. |
| `DOCUMENT_CLOSED` | UI | Orchestrator, Grouping Engine | `{ documentId }` | sync | sí | none | Grouping limpia su sesión por suscripción propia; los demás motores liberan por **invocación directa** del Orchestrator (`unloadDocument`, caches, blobUrls — ADR-021 §7, ADR-030, ADR-034 §4/§5; `PdfEngine.releaseDocument` eliminado por ADR-041). |

---

## 11. Matriz emisor → receptor (vista compacta)

> **Semántica (ADR-034 §4)**: "receptor" = **suscripción registrada en el bus**, no flujo lógico. Es exactamente lo que valida el test de contrato de la matriz (Hito 9). Los motores que reciben trabajo por invocación directa del Orchestrator (PDF, OCR, Regex, NER, Export) **no registran ninguna suscripción** (ADR-014, ADR-032).

| Emisor \ Receptor | Orch | UI | PDF | OCR | Regex | NER | Group | Render | Export |
|---|---|---|---|---|---|---|---|---|---|
| UI | ✓ | – | – | – | – | – | ✓ | ✓ | – |
| Orchestrator | – | ✓ | – | – | – | – | – | – | – |
| PDF Engine | ✓ | ✓ | – | – | – | – | – | – | – |
| OCR Engine | ✓ | ✓ | – | – | – | – | – | – | – |
| Regex Engine | ✓ | ✓ | – | – | – | – | ✓ | – | – |
| NER Engine | ✓ | ✓ | – | – | – | – | ✓ | – | – |
| Grouping Engine | ✓ | ✓ | – | – | – | – | – | – | – |
| Render Engine | ✓ | ✓ | – | – | – | – | – | – | – |
| Export Engine | ✓ | ✓ | – | – | – | – | – | – | – |
| Convert Engine | ✓ | – | – | – | – | – | – | – | – |

Nadie se suscribe al canal `convert` salvo el Orchestrator, que traduce `CONVERSION_PAGE_FINISHED` a `PIPELINE_PROGRESS` (ADR-239 §2); por eso la matriz no tiene columna Convert.

**Invariante**: ningún motor escucha a otro motor excepto Grouping (que escucha `ENTITY_FOUND` + `REGEX_FINISHED`/`NER_FINISHED` de Regex y NER). Render no tiene suscripciones al canal `grouping` desde ADR-044: los cambios de grupos le llegan mediados por el Orchestrator (mismo patrón que la fusión OCR→PDF — PDF Engine no se suscribe a `OCR_PAGE_FINISHED`, ADR-014); `EXPORT_REQUESTED` lo escucha el Orchestrator, no Export (ADR-032 §2). La cancelación y la liberación de recursos llegan a los motores por `AbortSignal` e invocación directa, no por bus (ADR-034 §4). Esta matriz se valida con un test de contrato del bus en el Hito 9 (ver ADR-019).

---

## 12. Tipos de payload

Todos los payloads están definidos en `core/Contracts.md` §8 como **interfaces individuales exportadas + un type map (`EventPayloadMap`)** — no como un `namespace` (un `namespace EventPayloads` con indexed access no es compatible con `verbatimModuleSyntax` cuando se importa con `import type`; ver la nota técnica de `Contracts.md` §8). Ejemplo:

```ts
export interface PageParsed { readonly documentId: string; readonly pageIndex: number; readonly wordCount: number; readonly requiresOCR: boolean; }
export interface EntityGroupCreated { readonly documentId: string; readonly group: EntityGroup; }
// ... etc, uno por evento

export type EventPayloadMap = {
  [EngineEvents.PAGE_PARSED]: PageParsed;
  [EngineEvents.ENTITY_GROUP_CREATED]: EntityGroupCreated;
  // ... uno por cada valor de EngineEvents
};
```

Reglas para los payloads:
- Todos los campos `readonly`.
- Nunca incluir `Document` completo ni `Page` completa en un payload; usar refs (`documentId`, `pageIndex`).
- `Occurrence` y `EntityGroup` sí pueden viajar completos porque son la unidad funcional.
- Cualquier `ArrayBuffer` va como `Transferable` en el `postMessage` al Worker, no como payload del bus de eventos del host.

---

## 13. API del bus (implementación `@anonly/event-system`)

La implementación concreta de `IEventBus` (`core/Contracts.md` §3.2) vive en `packages/anonymization-core/event-system/`. Reglas de la implementación, más allá del contrato de tipos (ver `adr/ADR-007-Event-Bus.md` y su nota de actualización, y `adr/ADR-019-Hito1-Hardening.md`):

- `createEventBus(options)`: factory público. `options.logger: ILogger` es **requerido** (no hay fallback a `console.*`; cumple P-4 de forma estricta). El único logger válido es el que el Orchestrator inyecta vía `EngineContext` (o, en tests, un logger de prueba).
- `dispose()` / `isDisposed()`: libera todos los handlers registrados y marca el bus como dispuesto. Tras `dispose()`:
  - `on`, `once`, `emit`, `emitAsync` **lanzan** (error de programación: usar un bus muerto es un bug real).
  - `off()` (y el `Unsubscribe` devuelto por `on()`/`once()`) es **no-op seguro**: un engine puede invocar su propio cleanup sin conocer si el bus ya fue dispuesto.
- `subscriberCount(channel, event)` / `channelCount()`: utilidades de solo lectura para tests (no forman parte de `IEventBus`, son específicas de la clase `EventBus`).
- **Semántica de `emit`**: despacho **síncrono en línea** a los handlers suscritos en el momento de la llamada. Si no hay suscriptores para `(channel, event)`, es un no-op silencioso (no es un error). Un handler que lanza se loguea vía `logger.error(...)` y no interrumpe la notificación al resto de los handlers ni al emisor.
- **Semántica de `emitAsync`**: hoy es un alias awaitable de `emit` (los handlers siguen siendo síncronos). Existe para que los callers puedan `await` desde ya, dejando la puerta abierta a handlers async futuros sin cambiar el contrato público de `IEventBus`.
- El freeze-shallow del payload prometido originalmente por ADR-007 **no está implementado y se descartó formalmente** (ADR-019): la inmutabilidad se garantiza por tipos (`readonly` en `EventPayloadMap`) y tests, no por costo de runtime en el hot path de `emit`.

---

## 14. Referencias

- `03_Data_Model.md` — tipos de los payloads.
- `core/Contracts.md` — definiciones TypeScript de `EngineEvents` y `EventPayloadMap`.
- `core/event-system/` (spec) — implementación del bus.
- `05_Worker_Architecture.md` — eventos `WORKER_*`.
- `06_Pipeline.md` — qué evento dispara cada etapa.
- `adr/ADR-007-Event-Bus.md`, `adr/ADR-019-Hito1-Hardening.md` — decisiones sobre la implementación del bus.
