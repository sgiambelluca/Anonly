<!-- CONTEXT: scope=grouping-engine | dependencias=adr/ADR-274-Las-Dudas-Se-Deciden-Con-Todo-El-Documento-Leido.md,adr/ADR-251-Iniciales-Es-Un-Modo-De-Reemplazo-Solo-Para-Personas.md,adr/ADR-225-Un-Tipo-Del-Documento-Se-Edita-Se-Borra-Y-Se-Guarda.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-221-Los-Formatos-Base-Salen-De-Un-Catalogo-Por-Pais.md,adr/ADR-222-Dos-Formatos-Que-Se-Pisan-Van-Al-Panel-De-Conflicto.md,adr/ADR-224-Lo-Que-La-1.1-Cambia-En-El-Panel-De-Entidades-Y-El-Visor.md,adr/ADR-193-Dos-Escrituras-Que-Solo-Difieren-En-Mayusculas-No-Son-Un-Empate.md,adr/ADR-214-La-Que-Pierde-Un-Conflicto-No-Se-Descarta-Si-Cubre-Mas-Texto.md,adr/ADR-191-Lo-Que-Muestra-La-Vista-Previa-Es-Lo-Que-Se-Exporta.md,core/Contracts.md,architecture/03_Data_Model.md,architecture/04_Event_System.md,adr/ADR-011-Grouping-First.md,adr/ADR-012-Replacement-Modes.md,adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md,adr/ADR-073-Difuso-Solo-Para-Tipos-De-Texto-Libre.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-076-La-Edicion-Manual-Del-Valor-De-Reemplazo-Gana.md,adr/ADR-094-Lo-Que-El-Detector-Duda-No-Se-Tira-En-Silencio.md,adr/ADR-116-Un-Valor-Que-El-Documento-Ya-Confirmo-No-Se-Descarta.md,adr/ADR-117-Una-Ocurrencia-Contenida-No-Aporta-Tinta.md,adr/ADR-170-Las-Vistas-Previas-De-Edicion-Las-Calcula-El-Core.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-172-Deshacer-Y-Rehacer-Exactos.md,adr/ADR-173-El-Motor-Rechaza-Fusiones-Y-Divisiones-Invalidas.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-175-Un-Choque-Manual-No-Queda-Colgado.md,adr/ADR-176-Un-Choque-Pendiente-Bloquea-El-Export.md,adr/ADR-177-Una-Entidad-Eliminada-No-Ocupa-Lugar.md,adr/ADR-178-Lo-Contenido-Se-Oculta-Solo-Si-Su-Contenedor-Se-Elimina.md,adr/ADR-182-Distancia-Acotada-Para-Grouping.md,adr/ADR-183-Recortar-Afijos-Comunes-En-Distancia-Acotada.md,adr/ADR-184-Indice-Exacto-De-Candidatos-Para-Grouping.md | audiencia=IA-implementador | fase=1.1 (1.1, frente F3: §13 casos 78-91 y §15 15af-15aj, ADR-219, ADR-221, ADR-222, ADR-224 y ADR-225; 1.0.x: §15 15ae, ADR-214; Hito 12.5: §13 casos 46-69 y §15 15r-15z; Hito 11: §13 casos 70-73 y §15 15aa-15ad) -->
# Grouping Engine — Spec de Motor

> Agrupa las `Occurrence` emitidas por Regex y NER en `EntityGroup` por tipo y valor canónico. Detecta conflictos. Expone grupos a la UI (la unidad de operación). Resuelve reemplazos según `ReplacementMode` y `Rule`.

**EngineId**: `grouping`
**Versión del spec**: 1.23.0
**Última actualización**: 2026-12-25

> **Nota (v1.23.0, ADR-274, 2026-12-25 — las dudas se deciden con todo el documento leído)**: una ocurrencia de NER bajo el umbral ya no se procesa al llegar: espera a `finishSession`, que las decide en orden documental. Se descarta la que ya está tapada por un grupo activo de cualquier tipo, entra a un grupo de otro tipo la que coincide exacto, y la forma que se le pide a una sugerencia depende del tipo. Ver «Dudas (ADR-274)», §13 casos 9 y 107 a 120 y §14.

> **Nota (v1.21.0, ADR-251, 2026-12-17 — «Iniciales» es un modo solo para personas)**: `ReplacementMode.Initials` arma el reemplazo con las iniciales de `canonicalValue` («Martina Ferreyra» → «M.F.»), con número si dos personas chocan («M.F. 1», «M.F. 2»). Ver «Resolución de modo», «`replacementValue` por modo», «Iniciales (ADR-251)», «Vistas previas», la escalera, §13 casos 98 a 105 y §14. `replacementPreviews.initials` es `""` fuera de `Person`.

> **Nota (v1.20.0, ADR-245 §4, 2026-12-03 — las dos fuentes de un escaneo con capa invisible se funden)**: una ocurrencia con `fromHiddenLayer` (encontrada en la capa invisible de un escaneo que pasó por OCR) no se procesa al llegar: espera a `finishSession`. Ahí, antes de renumerar, se descarta si una ocurrencia que no es de la capa, de la misma página y del mismo tipo, la pisa en al menos el 50 % del área de la caja más chica: queda la del OCR, con su valor. Las que no se pisan con ninguna siguen el camino de siempre. Una de la capa que ya estaba registrada de una pasada anterior sale de su grupo si ahora la pisa una del OCR. Dos de distinto tipo siguen siendo un conflicto. Ver §2, §6, §13 casos 92 a 97, §14 y §15 ítem 15ak.

> **Nota (v1.19.1, precisiones del mantenedor del 2026-11-20 sobre ADR-219 §2 y ADR-225 §4)**:
>
> 1. **La etiqueta de un tipo propio tampoco puede repetir `MUJER` ni `HOMBRE`**, las de `Person` según el género. `validateUserEntityType` da `label_taken`.
> 2. **`removeSessionType` descarta también el agregado a mano de ese tipo retenido en un choque sin resolver**: lo resuelve como `winner: "detected"` y emite `CONFLICT_RESOLVED`. Lo encontró el revisor del bloque F3+F5.
>
> Ver §6, los casos 83 y 90 de §13, §14 y el ítem 15aj de §15.

> **Nota (v1.19.0, ADR-225, 2026-11-16 — un tipo del documento se edita, se borra y entra a los puntos de restauración)**:
>
> 1. **`updateSessionType`** reemplaza la definición de un tipo de la sesión. Recalcula el reemplazo de sus grupos y emite los eventos de siempre.
> 2. **`removeSessionType`** borra un tipo de la sesión. Sus grupos se eliminan con las reglas de `applyGroupRemove` (ADR-171 §2), y se descartan las correcciones de tipo y las reglas que apuntaban a él.
> 3. **Las definiciones de los tipos de la sesión entran a los puntos de restauración.** Cambia lo que decía la v1.18.0: `restoreCheckpoint` las deja como estaban en la copia.
>
> Ver §6, los casos 83 y 89 a 91 de §13, §14 y el ítem 15aj de §15.

> **Nota (v1.18.0, ADR-219, ADR-221, ADR-222 y ADR-224, 2026-10-19 — tipos propios, etiquetas por país, desempate entre formatos y formato del grupo)**:
>
> 1. **Tipos propios** (ADR-219). `EntityGroup.type` pasa a `EntityTypeId`.
>    - Los guardados llegan en `ctx.config.detection.userTypes`.
>    - Los del documento llegan por `defineSessionType`, que el Orchestrator llama desde `defineDocumentEntityType`. Viven en la sesión, sobreviven a `reopenSession` y mueren en `closeSession`. Desde la v1.19.0 entran a los puntos de restauración (ADR-225 §6): `restoreCheckpoint` ya no las deja intactas, las restaura.
>    - La etiqueta se deriva del nombre con `userTypeLabel`. Las versiones cortas son las que escribió el usuario, o automáticas.
>    - Modos: `placeholder`, `mask` (`maskByCharacters(canonicalValue)`) y `redact`. Un `synthetic` que llega por el modo por defecto, por una regla global o por reclasificar se resuelve como `placeholder`; pedido por patch o por regla de tipo, se rechaza.
>    - Agrupación exacta por `alphanumericKey`, sin pase difuso.
>    - `userTypeLabel` y `validateUserEntityType` son funciones puras de este motor, y el façade las reexporta, porque la tabla de etiquetas es de acá (ADR-057).
> 2. **Etiquetas por país** (ADR-221 §3). La escalera elige su tabla por `detection.country`. En la 1.1 solo existe la de `AR`, que es la de siempre. `synthesize` recibe `country`.
> 3. **Desempate entre dos ocurrencias de Regex** (ADR-222 §3): gana la propia sobre la base, después la de valor más largo, y después la que ya estaba registrada.
> 4. **`EntityGroup.formatId`** (ADR-224 §2).
>
> Ver §2, §3, §4, §6, §9, §11, los casos 7 y 78 a 88 de §13, §14, los ítems 15af a 15ai de §15 y «Algoritmos clave».

> **Nota (v1.17.0, ADR-214, 2026-10-07 — la que pierde un conflicto no se descarta si cubre más texto)**: en un conflicto `overlap` o `disagree`, la ocurrencia que llegaba y perdía se descartaba entera, aunque cubriera más texto que la ganadora. Medido con el modelo real: sobre «AVENIDA DEL MAR 450» en mayúsculas, el patrón de patente toma «MAR 450», le gana a la dirección del modelo, y «AVENIDA DEL» quedaba a la vista. Desde esta versión una perdedora automática se descarta **solo si queda contenida entera en la ganadora** (criterio geométrico de ADR-117); si no, se agrupa igual y quedan las dos, como ya pasaba cuando ganaba la que llegaba. El conflicto se emite como siempre. No cambian el umbral, quién gana, los agregados manuales ni ningún contrato. Ver §13 casos 7, 8 y 77, §14 y §15 ítem 15ae.

> **Nota (v1.16.0, ADR-193, 2026-10-01 — dos escrituras que solo difieren en mayúsculas no son un empate)**: `ambiguous_canonical` deja de emitirse cuando las formas empatadas son la misma palabra con distinta capitalización ("Argentina" / "argentina"); `canonicalValue` se sigue eligiendo como antes (el primero encontrado). En un empate mixto, el conflicto lleva un candidato por forma distinta sin contar mayúsculas. Sin contrato nuevo. Ver §13 caso 10 y §14.

> **Nota (v1.15.0, ADR-191, 2026-09-30 — lo que muestra la vista previa es lo que se exporta)**: tres huecos de ADR-170 que encontró la ronda E de la revisión de la branch. (1) Una ocurrencia que entra a un grupo existente en `placeholder`, sin valor editado a mano, recalcula `replacementValue`: el nivel de la escalera puede bajar y el valor vigente tiene que seguir igual a `replacementPreviews.placeholder` (enmienda ADR-057, §«Escalera»). (2) El grupo nuevo de un split usa un `id` reservado por sesión, para que el simulacro de `previewEdit` y el pedido real den el mismo grupo, incluido el `synthetic` sembrado por `groupId`. (3) La diferencia de conflictos de `restoreCheckpoint` compara también `groupId`, `candidates` y `heldManual`. Sin cambio de contrato. Ver §13 casos 47, 52 y 74-76, §14 y §15 ítem 15ad.

> **Nota (v1.14.0, ADR-184, 2026-09-25 — índice de candidatos)**: un índice interno por sesión acelera el pase exacto y restringe los candidatos del difuso mediante una condición necesaria de trigramas UTF-16. La DP y la primera coincidencia conservan su semántica. Las ediciones que reconstruyen grupos o alias invalidan el índice; ver §12, §13 caso 73 y §15 ítem 15ac. No añade contrato público.

> **Nota (v1.13.0, integración UI + rendimiento, 2026-09-24)**: los casos 46-69 y los ítems 15r-15z corresponden a las decisiones de UI (ADR-170 a ADR-178). La distancia acotada y el recorte de afijos de ADR-182/183 pasan a los casos 70-71 y a los ítems 15aa-15ab; no cambian sus contratos ni su semántica. El caso de contención de ADR-117, que duplicaba el número 24, queda como caso 72.

> **Nota (v1.12.0, ADR-183, 2026-09-24 — afijos comunes)**: el predicado interno de distancia acotada recorta prefijo y sufijo comunes en unidades UTF-16 antes de la DP. El radio y el denominador de la comparación final usan las longitudes originales. La primera coincidencia conserva el mismo orden; ver §13 caso 71 y `roadmap/mediciones/grouping/Agrupacion_Difusa_Medicion.md`.

> **Nota (v1.11.0, ADR-182, 2026-09-24 — distancia acotada)**: los dos pases difusos de Grouping conservan el recorrido y la primera coincidencia elegible, pero descartan con DP de Levenshtein con banda los alias cuya distancia no puede superar `similarityThreshold`. La comparación final usa la misma expresión normalizada y el mismo umbral; el radio lleva un entero conservador para proteger el borde flotante. El hallazgo de 14,53 s sobre 2.000 valores sintéticos distintos y los controles R1/R2 están en `roadmap/mediciones/grouping/Agrupacion_Difusa_Medicion.md`. El cambio no añade índice, contrato ni orden nuevo.

> **Nota (v1.10.0, ADR-117, 2026-09-02 — una ocurrencia contenida no aporta tinta)**: `findOverlapConflict` **saltea los pares del mismo tipo** (`if (rec.entityType === occurrence.entityType) continue;`) y el dedup por identidad exige **bbox idéntico** (ADR-038 §3), así que una ocurrencia contenida entera dentro de otra del mismo tipo no la frenaba nadie. El caso medido: agregar a mano el apellido del imputado sumaba **10** ocurrencias nuevas y **las 10** estaban adentro de `Bartolomé Arturo Suarez`, `Mariela Suarez` o `Leonardo Suarez` — `findLiteral` tokeniza en sub-tokens y matchea el apellido aunque esté dentro de un nombre más largo (ADR-089 §3), con lo que el apellido de tres personas distintas terminaba en un mismo grupo y salía del export con el mismo token. Ahora `processOccurrence` descarta —en silencio, con un `debug`, como el dedup por identidad— toda ocurrencia **contenida entera** en otra del **mismo tipo** ya registrada. Contención **estricta** (un solapamiento parcial sí se registra) y medida sobre los **fragmentos**, no sobre la envolvente (ADR-107). Medido sobre 8 documentos / 763 ocurrencias del pipeline automático: **1** contención (basura: `Person "I"` dentro de `Person "Juez X.Y"`) y **0** solapamientos parciales del mismo tipo — la contención es un artefacto del barrido literal, no del detector, así que descartarla no cuesta ninguna detección. El orden lo garantiza el Orchestrator (regex → NER → manual, que exige `stage: Ready`): en 11 de 11 casos el contenedor llegó primero. Ver §13 caso 72 y §14.

> **Nota (v1.9.0, ADR-116, 2026-09-02 — un valor que el documento ya confirmó no se descarta)**: `handleLowConfidence` emitía el `CONFLICT_DETECTED` y **volvía sin registrar la ocurrencia**, incluso cuando su `normalizedValue` era **idéntico** al de un grupo ya abierto por una detección sobre el umbral. Medido sobre un expediente escaneado: el apellido del imputado quedaba a la vista en la **única** página de veinte donde el modelo le dio **0,612** (umbral 0,7), con el sello leído al 96 %, el orden de lectura correcto y la caja bien mapeada — todo bien salvo un número. `findMatchingGroup` devuelve un grupo por dos vías de fuerza muy distinta (clave exacta, o Levenshtein ≥ `similarityThreshold`) y tratarlas igual es lo que hacía que un valor ya confirmado se llamara "conflicto". Ahora, **con clave exacta la ocurrencia entra al grupo** y el conflicto se emite igual; con coincidencia **solo difusa** no cambia nada. La regla **nunca crea un grupo** ni enciende uno apagado: solo agrega apariciones a grupos que el documento ya abrió, así que la superficie de falsos positivos no crece. Medido sobre 8 documentos / 115 páginas: de **54** ocurrencias bajo el umbral, **9** tienen clave exacta y entran, **0** llegaban por el pase difuso, y **45** siguen el camino de ADR-094 sin cambios. Ver §13 caso 9 y §14.

> **Nota (v1.6.0, ADR-073 + ADR-076 + ADR-074, 2026-08-15 — qué se agrupa, qué se recalcula y contra qué mide la escalera)**: tres cambios independientes, ninguno de contrato público, los tres salidos de la prueba manual sobre la pericia real.
>
> **(1) El pase difuso corre solo para `Person`, `Organization` y `Address`** (ADR-073 §1). El umbral no compara tipos, compara largos: sobre un `normalizedValue` de 9 caracteres o más, un carácter de diferencia ya supera 0.88. Dos CUIT distintos (`1 - 1/11 = 0.909`), dos fechas (`0.900`), dos tarjetas, dos IBAN y dos emails se fusionaban en un grupo — y un grupo tiene **un** `replacementValue`, así que el documento anonimizado afirma que dos entidades distintas son la misma. El DNI se salvaba por 0,005, no por diseño. Para los otros diez tipos el matcheo pasa a ser **exacto** por `normalizedValue`, que es lo que ya unifica `34.567.891` con `34567891` vía el `normalizer` del patrón (caso 3). La fusión manual (caso 5) es la salida para el OCR malo, y la asimetría es deliberada: de más grupos no sale ninguna fuga.
>
> **Nota (ADR-078, 2026-08-19 — el flag deja de ser interno)**: `replacementValueUserSet` **se expone** en `EntityGroup`, de solo lectura (no entra en `GroupUpdatePatch`). La semántica de ADR-076 no cambia —cuándo se enciende, cuándo se apaga, qué protege—: lo único nuevo es que `toPublicGroup()` lo proyecta, para que la UI pueda pintar el indicador de `ui/UX_Guidelines.md` §3.3 y ofrecer "restaurar valor calculado". La regla que decide qué flag `*UserSet` sale: **sale el valor, no la procedencia — salvo que el valor no delate la procedencia**, que es el caso de `replacementValue` (`[P1]` a mano y `[P1]` calculado son idénticos) y no el de `personGender` (quien eligió "femenino" lee `[MUJER 01]`). Por eso `personGenderUserSet` sigue adentro. Ver ADR-078 §1-§2.

> **(2) `replacementValueUserSet`** (ADR-076 §1): ADR-057 §7 promete en negrita que *"la edición manual gana siempre"* y el motor no lo cumplía — `renumberGroupsCanonically` pisa el valor escrito a mano si el índice cambia, e `inferGendersOnFinish` hace lo mismo cuando infiere un género. La edición sobrevivía **por accidente**, gracias a la guarda `if (newIndex === group.indexInType) return;` de ADR-028. Se agrega el flag interno —mismo patrón que `personGenderUserSet` de ADR-069 §5, y por el mismo motivo— y se decide la precedencia completa del campo en los **once** call sites de `computeReplacementValue` (ADR-076 §4): un valor escrito por el usuario sobrevive a todo recálculo automático, y lo reemplaza únicamente un cambio del `replacementMode` **efectivo**, que además apaga el flag. **La guarda de `renumberGroupsCanonically` que ADR-072 §4 decidió no levantar sigue sin levantarse**: este ADR agrega la que faltaba, no libera la que hay.
>
> **(3) La escalera de abreviaturas mide por fragmento** (ADR-074 §7): `OccurrenceRef` gana `fragments` —la descomposición por línea de una ocurrencia que cruza un renglón— y el peor caso de ADR-057 §4 pasa a evaluarse sobre `fragments ?? [bbox]` de cada member, no sobre una envolvente de 557 pt que no aprieta nada. `toOccurrenceRef` lo propaga desde la `Occurrence`. Ver §13 casos 40-43, §14 y §15 (15m-15o).

> **Nota (v1.5.0, ADR-072 + ADR-071, 2026-08-14 — el valor sintético identifica al grupo, y empieza a usar el género)**: dos cambios en `computeReplacementValue`, ninguno en la escalera ni en la inferencia. **(1) La semilla del sintetizador deja de ser `indexInType` y pasa a ser `EntityGroup.id`** (ADR-072 §1): `indexInType` es un ordinal que la renumeración canónica de ADR-028 mueve, así que el valor sintético de un grupo podía cambiar por una operación ajena a ese grupo —renumerar, agregar una entidad a mano (ADR-061), tocar una regla—. Con la identidad como semilla, recalcular es idempotente y la estabilidad deja de depender de saltearse recálculos. `synthesize` pasa a recibir un objeto (`SyntheticRequest`, `Contracts.md` §5) y **se declara en el contrato**, que hasta ahora no la tenía. **(2) El modo `synthetic` respeta `personGender`** (ADR-071 §5): el modo ya imprimía un género —al azar, y posiblemente el equivocado—, así que filtrar el pool de nombres de pila corrige un dato falso en vez de agregar divulgación. El género **no** entra a la semilla: solo elige de qué array se sortea. **(3) Dos guardas de recálculo atadas a `placeholder` se liberan a `placeholder | synthetic`** (ADR-071 §6), en `applyGroupUpdate` y en la pasada de `finishSession`; sin eso el género se guarda y el token no cambia, con todos los gates en verde. **La guarda de `renumberGroupsCanonically` NO se toca** (ADR-072 §4): ya no hace falta, y levantarla ensancharía el defecto de las ediciones manuales (`roadmap/hitos/Post_Hito10.8_Pendientes.md` §10). Ver §"`replacementValue` por modo", §13 casos 38-39, §14 y §15 (15i-15k).
>
> **Nota (v1.4.0, ADR-069, 2026-08-14 — el léxico de género: fuente única, cómo viaja y cómo lo fija el usuario)**: cierra las dos ambigüedades que el PR 11 reportó y un defecto que no reportó nadie. **(1) Fuente única**: el léxico se construye solo con el registro de Buenos Aires (9.788 nombres, 129 KB / 30 KB gz); UCI sale del alcance —aportaba 3 de 24 nombres extranjeros probados y las 130 entradas basura que hacían resolver las iniciales— y queda anotada como opción futura en `roadmap/Future_Ideas.md`. **(2) Viaja dentro del bundle** como módulo generado que el motor importa: sin `fetch`, sin config nueva, sin Cache Storage. **(3) Saneamiento con dos candados**: el build descarta claves con punto o dígito (preservando compuestos como `maria de la o`), y `inferPersonGender` **nunca consulta una clave de un solo token que mida un carácter o tenga punto** (`j`, `j.`, `j.m.`) — sin esto, "J. Pérez" imprimía `[HOMBRE 03]` contra la tabla real. **(4) `GroupUpdateRequested.patch` gana `personGender`** con el tercer estado como valor explícito `"neutral"` (el almacenamiento no cambia: `"neutral"` borra el campo). **(5) El motor recuerda que la elección la hizo el humano** (`personGenderUserSet`, interno) — sin ese flag, un "neutral" elegido a mano es indistinguible de "no inferido todavía" y la próxima inferencia lo pisa. **(6) La inferencia corre** al asignar/cambiar `canonicalValue` de un grupo `Person` y en `finishSession` antes de la renumeración canónica, nunca sobre un grupo con elección del humano. **(7) Los tests le preguntan a la tabla real**, no solo a léxicos sintéticos. Supersede ADR-060 §9 y §10. Ver §13 casos 32-34, §14 y §15.
>
> **Nota (v1.3.0, ADR-060, 2026-08-06 — reemplazo por género para `Person`)**: `EntityGroup` gana `personGender?: "f" | "m"` (`03_Data_Model.md` §9), que cambia el label resuelto del `placeholder` a `MUJER`/`HOMBRE`. **No es un `ReplacementMode` nuevo**: el modo sigue siendo `placeholder` y ni el selector de modo ni las `Rule` ni su resolución por prioridad se tocan. Resuelve el problema de que el texto anonimizado pierde su coherencia referencial —"[PERSONA 03] y [PERSONA 04] arreglaron para juntarse en la casa de ella" deja de ser interpretable—. El género se infiere de un léxico first-party sobre el `canonicalValue` (secuencia completa de nombres de pila primero, primer token después) y **ante cualquier duda no se decide**: nombre ausente, ambiguo ("Andrea", "Cruz") o iniciales → sin determinar, token neutro y marca en el árbol. Sin heurística de terminación: el costo de equivocarse es imprimirlo en un documento que va a manos de un tercero. El override del usuario gana siempre y es permanente. `indexInType` **no** se segmenta por género (§13 caso 35). Se apoya en la indirección `resolveLabelSet` que ADR-057 §3 dejó puesta; sin ella habría que reescribir la escalera. Ver §"Escalera de abreviaturas", §13 casos 32-35 y §14.
>
> **Nota (v1.2.0, ADR-057, 2026-08-06 — escalera de abreviaturas del `placeholder`)**: `[<TYPE> <NN>]` deja de ser el único formato y pasa a ser el **nivel 0** de una escalera de tres (`[PERSONA 01]` → `[PERS 01]` → `[PRS-01]`). El nivel se elige **por grupo** con la ocurrencia más apretada de `members[].bbox` y se aplica a **todas** las ocurrencias, para conservar el invariante de ADR-012 (mismo grupo → mismo `replacementValue`): abreviar por ocurrencia haría que el mismo dato apareciera con dos nombres distintos en el mismo documento. La medición es necesariamente una **estimación** (este motor no tiene canvas ni debe tenerlo, `estimateTokenWidth` en `Contracts.md` §6) y por eso la escalera es una optimización, no una garantía: quien garantiza que el texto no se derrame es el render (ADR-058 §1). `<NN>` no se abrevia nunca; `mask`/`synthetic`/`redact` no participan; la edición manual gana siempre. La resolución del label pasa de ser por **tipo** a ser por **grupo** (`resolveLabelSet`), indirección que ADR-060 necesita. Cierra además la ambigüedad que `labels.ts` documentaba desde su implementación: ADR-012 solo daba 4 ejemplos de los 13 tipos y la tabla completa queda ratificada acá. Ver §"Escalera de abreviaturas", §13 casos 27-31 y §14.

> **Nota (ADR-026, 2026-07-11)**: el tipo de config canónico es `GroupingConfig` (Contracts.md §6); el alias `GroupingEngineConfig` de §6/§15.2 queda eliminado (mismo patrón que ADR-021 §2 para OCR y ADR-023 §1 para NER).
>
> **Nota (ADR-028, 2026-07-11)**: `indexInType` es **provisional durante la sesión** (orden de llegada, `nextIndex = max + 1`) y se **renumera canónicamente una sola vez en `finishSession`** por orden de primera aparición documental, antes de emitir `GROUPING_FINISHED`. Resuelve la contradicción con `06_Pipeline.md` §8. Ver §Algoritmos y caso límite 21.
>
> **Nota (ADR-029, 2026-07-11)**: el formato del modo `mask` se resuelve por grupo desde `Occurrence.maskFormat` (campo nuevo que Regex puebla desde el patrón matcheado; caso Plate vieja vs Mercosur), con fallback a `MASK_FORMAT_BY_TYPE[type]`. Ver §`replacementValue` por modo y caso límite 22.
>
> **Nota (ADR-034, 2026-07-16)**: quién invoca la sesión — `startSession(documentId)` lo llama el **Orchestrator** al iniciar la etapa de detección (antes de despachar Regex/NER). `finishSession` se dispara solo (auto-finish al recibir `REGEX_FINISHED` + `NER_FINISHED`) o lo invoca el Orchestrator tras `REGEX_FINISHED` cuando `config.ner.enabled === false` (sin ese wiring, con NER off la sesión no cerraría nunca). `finishSession` es defensivo ante sesión inexistente/ya finalizada (warn + no-op). Sin cambios de firma ni de comportamiento del motor.
>
> **Nota (ADR-038, 2026-07-17)**: soporte de re-análisis parcial (`Orchestrator.reanalyze`, `core/Orchestrator.md` §2/§6/§13.18-§13.22) sin perder ediciones del usuario. Tres piezas nuevas: `reopenSession` (reabre una sesión existente —grupos, reglas, conflictos y ediciones intactos— para una segunda pasada de detección, en vez de crear una sesión nueva); `dropOccurrences` (elimina selectivamente ocurrencias que dejaron de ser válidas, p. ej. las NER al desactivar NER); y un invariante permanente de **dedup por identidad** en el manejo de `ENTITY_FOUND` que hace real la idempotencia declarada en `04_Event_System.md` §5 (una ocurrencia con la misma identidad `(entityType, pageIndex, bbox, normalizedValue)` que ya está en la sesión se descarta en silencio). `finishSession` pasa a ser **re-ejecutable**: tras un `reopenSession`, el próximo cierre vuelve a correr la renumeración canónica de ADR-028 sobre la unión de ocurrencias. Ver §6, §13.23-§13.26.

> **Nota (v1.8.0, ADR-107, 2026-08-27 — el conflicto se mide sobre los fragmentos)**: `findOverlapConflict` comparaba **envolventes** (`bboxIntersectionRatio(rec.bbox, occurrence.bbox)`) cuando el contrato fija lo contrario — *"Quien PINTA usa `fragments ?? [bbox]`, nunca la envolvente sola"* (`Contracts.md`, nota de `fragments`; ADR-074 §1). Una entidad partida por un salto de renglón tiene una envolvente que **abarca el bloque de texto entero**: medido sobre una pericia real, un nombre de 18 caracteres y 3 palabras produce una envolvente de **561 pt**, media página. Contra esa envolvente, el motor levantó **3 conflictos `overlap` falsos** contra vecinas que la entidad no toca — y un conflicto falso no es cosmético: `conflictWinnerIsNew` elige un ganador, así que la perdedora **no llega a formar grupo**. Con `fragments` el conteo de solapamientos reales en ese documento es **cero**. El solapamiento pasa a medirse entre `fragments ?? [bbox]` de las dos, quedándose con el mayor ratio de los pares; `SessionOccurrenceRecord` gana `fragments` para que la comparación pueda verlos. **El umbral (`> 0,5` sobre el área menor) y la resolución de ADR-083 no cambian**: lo único distinto es sobre qué rectángulos se mide, y para una entidad de una sola línea el cálculo es idéntico al de antes. Ver §13 y §14.

> **Nota (v1.7.0, ADR-094, 2026-08-26 — lo que el detector duda no se tira en silencio)**: `handleLowConfidence`, cuando la ocurrencia de NER está por debajo del umbral **y no hay grupo candidato**, hacía un `logger.warn` y `return`. El logger de producción es nulo: la herramienta veía un nombre propio y lo descartaba sin dejar rastro — sobre la carátula de `qa-stamp.pdf`, `Pérez` con 0,5924 y `Juan` con 0,6991. Ahora **crea el grupo con `enabled: false` y `needsReview: true`**, o sea que **no cambia qué se tapa** —un grupo apagado no toca el export— sino qué se le muestra al usuario. Tres compuertas evitan que el panel se llene de ruido: solo tipos de texto libre (los tres de ADR-073 §1), por encima de `MIN_SUGGESTION_CONFIDENCE`, y para `Person` que el primer token esté en `GENDER_LEXICON` (ADR-091). **El piso no está medido** y es el número más flojo del ADR: se calibra con el evaluador de recall/precisión cuando exista. Y hay una regla que, omitida, deja el producto peor que antes: `findMatchingGroup` **no filtra por `enabled`**, así que un grupo sugerido absorbe igual una ocurrencia confiable posterior — por eso se **promueve** (`enabled: true`, `needsReview: false`) cuando eso pasa. La marca significa "nadie decidió todavía": tildar o destildar la casilla la limpia, en los dos sentidos. Ver §13 caso 9, §14 y `Contracts.md` §5.

---

## 1. Objetivo

Recibir el stream de `ENTITY_FOUND` (ocurrencias crudas de Regex y NER) y producir `EntityGroup[]` con `indexInType` secuencial, `canonicalValue`, `aliases` y `members`, exponiéndolos a la UI incrementalmente. Resolver conflictos y aplicar reglas para determinar el `replacementMode` y `replacementValue` final de cada grupo.

---

## 2. Responsabilidades

- Escuchar `ENTITY_FOUND` en el canal `regex` y `ner`.
- Para cada `Occurrence`, encontrar un `EntityGroup` existente del mismo `entityType` por `normalizedValue` **exacto** — y, **solo para `Person`, `Organization` y `Address`**, también por fuzzy (Levenshtein normalizado con umbral `GROUPING_SIMILARITY_THRESHOLD`). Para los demás tipos —los otros diez base y todos los tipos propios— el pase difuso **no corre**: en un identificador estructurado, un carácter de diferencia es otra entidad, y las variantes legítimas de escritura ya las colapsa el `normalizer` de su patrón (ADR-073 §1-§2, caso 3).
- Si encuentra grupo, agregar la ocurrencia como `OccurrenceRef` (y como alias si el `value` difiere).
- Si no encuentra, crear grupo nuevo con `indexInType = nextIndex(type)`.
- Asignar `canonicalValue` (alias más frecuente; en empate, el más largo).
- Resolver `replacementMode` y `replacementValue` aplicando `Rule[]` en orden de prioridad (group > type > global > manual > default placeholder).
- Detectar conflictos (`overlap`, `disagree`, `low_confidence`, `ambiguous_canonical`) y emitir `CONFLICT_DETECTED`.
- Resolver conflictos automáticamente con política default (ver §13 de `06_Pipeline.md`).
- Procesar inputs del usuario: `GROUP_UPDATE_REQUESTED`, `GROUP_MERGE_REQUESTED`, `GROUP_SPLIT_REQUESTED`, `RULE_CREATED`, `RULE_UPDATED`, `RULE_DELETED`, `CONFLICT_RESOLVE_REQUESTED`.
- Emitir `ENTITY_GROUP_CREATED`, `ENTITY_GROUP_UPDATED`, `ENTITY_GROUP_REMOVED`, `GROUP_REPLACEMENT_CHANGED`, `GROUP_TOGGLED`, `CONFLICT_RESOLVED`, `GROUPING_FINISHED`.
- Mantener los tipos propios: los guardados de `ctx.config.detection.userTypes` y los del documento definidos por `defineSessionType` (ADR-219 §5). Resolver su etiqueta, sus modos y su agrupación (ADR-219 §2 a §4).
- Elegir la tabla de etiquetas de los tipos base por `detection.country` (ADR-221 §3) y pasarle el país al sintetizador (ADR-221 §4).
- Desempatar el conflicto entre dos ocurrencias de Regex (ADR-222 §3).
- Calcular `EntityGroup.formatId` (ADR-224 §2).
- Mantener `indexInType` estable: si un grupo se elimina, su índice se saltea; si dos se fusionan, el resultante conserva el menor.
- Renumerar `indexInType` canónicamente en `finishSession` (por orden de primera aparición documental) antes de emitir `GROUPING_FINISHED`, recalculando `replacementValue` de los grupos en modo `placeholder` afectados (ADR-028). `finishSession` es re-ejecutable: tras un `reopenSession`, vuelve a renumerar sobre la unión de ocurrencias (ADR-038 §2).
- Reabrir una sesión existente (`reopenSession`) para una segunda pasada de detección sin perder grupos, reglas, conflictos ni ediciones (ADR-038 §2).
- Eliminar selectivamente ocurrencias que dejaron de ser válidas (`dropOccurrences`), recalculando o eliminando los grupos afectados según corresponda (ADR-038 §2).
- Descartar en silencio, como invariante permanente, cualquier `ENTITY_FOUND` cuya identidad `(entityType, pageIndex, bbox, normalizedValue)` ya esté registrada en la sesión (dedup real de la idempotencia de `04_Event_System.md` §5, ADR-038 §3).
- **Fundir las dos fuentes de un escaneo con capa invisible** (ADR-245 §4): dejar para `finishSession` las ocurrencias con `fromHiddenLayer` y, ahí, descartar las que pisa una del OCR del mismo tipo (§6, «Fusión de las dos fuentes»).

---

## 3. Fuera de alcance

- Detectar entidades (Regex/NER).
- Renderizar el PDF.
- Conocer React ni UI.
- Persistir nada. Los tipos del documento mueren con la sesión (ADR-219 §5).
- Hacer OCR.
- Cambiar `canonicalValue` sin intervención del usuario (excepto al crear/fusionar).

---

## 4. Dependencias permitidas

- `@anonly/shared`
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `Occurrence`, `OccurrenceRef`, `EntityGroup`, `EntityType`, `ReplacementMode`, `Rule`, `Conflict`, `ConflictReason`, `Annotation`, `GroupingConfig`, `PersonGender` (ADR-060 §2), `PersonGenderChoice` (ADR-069 §4, entra por `GroupUpdateRequested.patch`), `SyntheticRequest` (ADR-072 §2, la entrada de `synthesize`) y, desde la 1.1, `EntityTypeId`, `UserEntityTypeDefinition`, `UserEntityTypeValidationContext`, `UserEntityTypeValidation`, `DetectionConfig` y `CountryCode` (`Contracts.md` §5.2)
- De `@anonly/shared` (1.1): `isUserEntityType`, `alphanumericKey`, `maskByCharacters` y las constantes `USER_TYPE_*` (`Contracts.md` §5.2 y §6)
- De `@anonly/shared`: `estimateTokenWidth` y sus constantes `REPLACEMENT_FONT_HEIGHT_RATIO`/`AVG_GLYPH_ADVANCE_RATIO` (`Contracts.md` §6, ADR-057 §5). **Este motor no tiene canvas ni debe tenerlo**: no puede medir texto, así que la selección de nivel usa esta estimación pura. La comparte con `render-engine` a través de `shared` porque P-1 impide que un motor importe a otro — y **no se duplica**. **ADR-109 §4**: `REPLACEMENT_FONT_HEIGHT_RATIO` bajó de 0,7 a 0,64 porque `bbox.height` pasó a ser el alto de tinta y no el cuerpo. Este motor **no cambia**: el producto `ratio × height` queda igual (×1,006 medido sobre el corpus), así que la escalera elige los mismos niveles.
- `architecture/04_Event_System.md`: todos los eventos de grouping + UI inputs
- Sin dependencias externas nuevas: usa algoritmos propios (Levenshtein). El léxico de nombres (ADR-069 §1, que supersede ADR-060 §9) son **datos commiteados en el repo**, no un paquete de npm. **Desde ADR-091 §1 vive en `@anonly/shared`**, no en este motor: tiene un segundo consumidor (`regex-engine`, como compuerta del patrón de carátula) que no puede importar otro motor. Lo que se queda acá es `inferPersonGender` — el dato se comparte, la política no. El R-12 de procedencia y licencia **está cerrado**: `shared/assets/gender-lexicon.provenance.json` (URL, licencia CC-BY-2.5-AR, fecha de descarga y `sha256` del artefacto), `NOTICE`, y la atribución visible en el producto que entregó ADR-070.

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- Cualquier otro motor
- `pdfjs-dist`, `tesseract.js`, `@huggingface/transformers`, `onnxruntime-web`, `pdf-lib`
- Node builtins, libs de network
- Libs de fuzzy matching externas (`fuse.js`, `fast-levenshtein`) sin ADR

---

## 6. Interfaces públicas

```ts
// GroupingConfig es el tipo canónico de Contracts.md §6 (re-exportado por @anonly/shared);
// se reproduce aquí solo para documentar sus defaults (ADR-026).
export interface GroupingConfig {
  readonly similarityThreshold: number;   // default 0.88
  readonly minAliasFrequency: number;      // default 1
}

export interface GroupingEngineInput {
  readonly documentId: string;
  // No se pasa input directo; el motor escucha ENTITY_FOUND del bus.
}

export interface GroupingEngineSnapshot {
  readonly documentId: string;
  readonly groups: ReadonlyArray<EntityGroup>;
  readonly conflicts: ReadonlyArray<Conflict>;
  readonly rules: ReadonlyArray<Rule>;
}

// ADR-038 §2: re-análisis parcial preservando ediciones.
export interface ReopenSessionOptions {
  readonly expectRegex: boolean;  // la pasada re-correrá Regex (esperar REGEX_FINISHED)
  readonly expectNer: boolean;    // la pasada re-correrá NER (esperar NER_FINISHED)
}

export interface DropOccurrencesFilter {
  readonly source?: DetectionSource;
  readonly pageIndices?: ReadonlyArray<number>;
  // Al menos un campo; ambos presentes = AND.
}

export class GroupingEngine implements IEngine {
  readonly id = EngineId.Grouping;
  init(ctx: EngineContext): Promise<void>;
  startSession(documentId: string): void;
  getSnapshot(documentId: string): GroupingEngineSnapshot;
  finishSession(documentId: string): Promise<void>;  // emite GROUPING_FINISHED; re-ejecutable (ADR-038 §2)
  // Reabre una sesión existente (grupos/reglas/conflictos/ediciones intactos) para
  // una segunda pasada de detección. Sesión inexistente → warn + no-op (ADR-038 §2).
  reopenSession(documentId: string, options: ReopenSessionOptions): void;
  // Elimina del registro de sesión las ocurrencias que matchean el filtro y sus
  // members de los grupos; recalcula/elimina grupos afectados (ADR-038 §2).
  // Filtro sin campos → InvalidInputError; sesión inexistente → warn + no-op.
  dropOccurrences(documentId: string, filter: DropOccurrencesFilter): void;
  applyGroupUpdate(req: GroupUpdateRequested): Promise<EntityGroup>;
  applyGroupMerge(req: GroupMergeRequested): Promise<EntityGroup>;
  applyGroupSplit(req: GroupSplitRequested): Promise<{ merged: EntityGroup; created: EntityGroup }>;
  // ADR-171 §2: quita el grupo (ENTITY_GROUP_REMOVED), descarta sus conflictos
  // (CONFLICT_RESOLVED) y agrega cada alias normalizado a Session.removedValues.
  // Sus registros se conservan solo para el dedup: sin grupo vivo, no ocupan lugar (ADR-177 §1).
  // Grupo inexistente -> warn + no-op.
  applyGroupRemove(req: GroupRemoveRequested): Promise<void>;
  // ADR-171 §4: quita un valor de removedValues. Solo lo llama el Orchestrator en
  // addManualEntity (agregado manual NUEVO). Sesión inexistente -> warn + no-op.
  liftRemoval(documentId: string, value: string): void;   // ADR-177 §2 (reemplaza ADR-176 §4): también borra todo registro NO VIVO con ese valor (grupo eliminado o SUPPRESSED_GROUP_ID)
  // ADR-176 §3: qué pasó con cada ocurrencia Manual procesada desde el último reopenSession.
  // Solo lo llama el façade (addManualEntity). Sesión inexistente -> listas vacías + warn.
  manualOutcome(documentId: string, occurrenceIds: ReadonlyArray<string>): {
    readonly groupIds: ReadonlyArray<string>;
    readonly heldConflictIds: ReadonlyArray<string>;
  };
  applyRuleCreated(req: RuleCreated): Promise<void>;
  applyRuleUpdated(req: RuleUpdated): Promise<void>;
  applyRuleDeleted(req: RuleDeleted): Promise<void>;
  applyConflictResolve(req: ConflictResolveRequested): Promise<Conflict>;
  // ADR-170 §2: simulacro sobre una copia descartable de la sesión, con el mismo
  // código que el pedido real. No muta ni emite. Sincrónico. Pedido que el real
  // rechazaría, o sesión inexistente -> InvalidInputError.
  previewEdit(documentId: string, request: EditPreviewRequest): EditPreview;
  // ADR-172 §1: copia estructural de la sesión completa (grupos con campos
  // internos, registros de ocurrencias, reglas, conflictos, typeCorrections,
  // removedValues, contadores de nextIndex y, por ADR-225 §6, las definiciones de
  // los tipos de la sesión); hasta MAX_EDIT_CHECKPOINTS por sesión.
  createCheckpoint(documentId: string): string;
  // Reemplaza la sesión por la copia y emite la diferencia: ENTITY_GROUP_REMOVED /
  // _CREATED / _UPDATED (changes = claves que difieren), CONFLICT_DETECTED /
  // _RESOLVED. Id desconocido -> InvalidInputError.
  restoreCheckpoint(documentId: string, checkpointId: string): Promise<void>;
  discardCheckpoints(documentId: string): void;   // también en closeSession; NO en reopenSession (errata ADR-172)
  // ADR-219 §5: tipo del documento. Lo llama el Orchestrator desde
  // defineDocumentEntityType. Valida con validateUserEntityType contra los tipos
  // base del país, los guardados (ctx.config.detection.userTypes) y los de la
  // sesión; inválido, repetido o sin sesión -> InvalidInputError. No emite
  // eventos. Dentro de los puntos de restauración (ADR-225 §6): restoreCheckpoint
  // deja las definiciones como estaban en la copia, sin emitir nada por ellas.
  // Sobrevive a reopenSession; muere en closeSession.
  defineSessionType(documentId: string, definition: UserEntityTypeDefinition): void;
  getSessionTypes(documentId: string): ReadonlyArray<UserEntityTypeDefinition>;   // en orden de creación; sin sesión -> []
  // ADR-225 §3: reemplaza la definición del tipo de la sesión que tiene ese id.
  // Valida como defineSessionType, sin comparar la etiqueta contra sí mismo.
  // En cada grupo del tipo recalcula replacementPreviews y, si el modo es
  // placeholder y el valor no lo escribió el usuario (replacementValueUserSet),
  // replacementValue; emite ENTITY_GROUP_UPDATED y GROUP_REPLACEMENT_CHANGED por
  // el camino de siempre. No cambia id, indexInType ni modo. Definición inválida,
  // etiqueta repetida, id que no es de un tipo de la sesión, o sin sesión
  // -> InvalidInputError, sin mutar nada.
  updateSessionType(documentId: string, definition: UserEntityTypeDefinition): Promise<void>;
  // ADR-225 §4: borra un tipo de la sesión. Cada grupo del tipo pasa por
  // applyGroupRemove (ENTITY_GROUP_REMOVED, CONFLICT_RESOLVED, removedValues).
  // Después descarta la definición, las entradas de typeCorrections que apuntan
  // a ese tipo y las reglas que lo tienen de objetivo. Cada conflicto heldManual
  // sin resolver cuya ocurrencia manual retenida es de ese tipo se resuelve como
  // winner "detected" (CONFLICT_RESOLVED; v1.19.1). Id que no es de un tipo
  // de la sesión, o sin sesión -> InvalidInputError, sin mutar nada.
  removeSessionType(documentId: string, typeId: UserEntityTypeId): Promise<void>;
  closeSession(documentId: string): Promise<void>;
  dispose(): Promise<void>;
}

// ADR-219 §2: funciones puras, dueñas de las etiquetas. El façade las reexporta
// (Contracts.md §3.5). La validación compara contra el nivel 0 de la tabla del
// país de context.country, incluidas MUJER y HOMBRE (v1.19.1).
export function userTypeLabel(name: string): string;
export function validateUserEntityType(
  definition: UserEntityTypeDefinition,
  context: UserEntityTypeValidationContext
): UserEntityTypeValidation;
```

---

### Fusión de las dos fuentes (ADR-245 §4)

En una página con `Page.hiddenLayer`, Regex y NER buscan datos en el texto del OCR y en la capa invisible, por separado, y marcan lo de la capa con `Occurrence.fromHiddenLayer`. El mismo dato suele salir de las dos: sin fundir, la regla de la ocurrencia contenida (ADR-117) descarta la mayoría de los pares, pero quedan miembros dobles que se pintan dos veces, y con una capa mala la misma entidad se parte en dos grupos (`roadmap/formatos/OCR_Al_Importar_2026-12-03.md`).

- **Al llegar**, una ocurrencia con `fromHiddenLayer` no se procesa: se guarda en la sesión, en orden de llegada. El dedup por identidad de ADR-038 §3 sí la mira al llegar.
- **En `finishSession`**, antes de renumerar:
  1. Cada ocurrencia de la capa guardada se compara con las registradas que no son de la capa. Si una de la misma página y del mismo `entityType` la pisa en al menos `HIDDEN_LAYER_FUSION_MIN_OVERLAP` (50 %) del área de la `bbox` más chica, y la de la capa no tiene más de `HIDDEN_LAYER_FUSION_MAX_AREA_RATIO` (4) veces el área de la del OCR (ADR-270 §5), **se descarta en silencio** (`debug`, como el dedup): es el mismo dato, y queda la del OCR, con su valor.
  2. Las que no se descartan siguen el camino de siempre, en orden de llegada: dedup, contención (ADR-117), conflicto con otro tipo, agrupación. **Una ocurrencia que está solo en la capa se queda**, con el valor de la capa: es como se recuperan los correos que el OCR lee mal.
  3. **Una de la capa ya registrada** en una pasada anterior (antes de un `reopenSession`) que ahora pisa una del OCR, con la misma regla, sale de su grupo como en `dropOccurrences`, con los mismos eventos. Así no importa el orden en que llegan las dos fuentes.
- **La regla es por tipo**: dos ocurrencias de distinto tipo sobre el mismo texto, una de cada fuente, siguen siendo un conflicto, como hoy.
- **El `source` no cuenta**: una de la capa de Regex se funde con una del OCR de NER, y lo mismo con `Manual` (`findLiteral` también recorre la capa). Una manual descartada por la fusión cuenta para `manualOutcome` (ADR-176 §3) como absorbida por la que la pisó.
- **`fromHiddenLayer` no se copia a `OccurrenceRef`**: después de fundir, nada aguas abajo necesita saber de qué fuente salió un miembro.
- `dropOccurrences` con `pageIndices` se lleva también las guardadas de esas páginas.
- Sin ocurrencias con `fromHiddenLayer`, `finishSession` no cambia.

---

### Dudas (ADR-274)

- **Al llegar**, una ocurrencia de NER con `confidence < confidenceThreshold` que pasa el dedup, la supresión y la contención se guarda en la sesión, sin evento. Una repetida (misma identidad que otra guardada) no se guarda. Si trae `fromHiddenLayer`, primero sigue la fusión de ADR-245 §4 y se guarda al salir de ahí.
- **En `finishSession`**, después de la fusión y antes de inferir géneros y renumerar, se decide cada una en orden documental (empates por `entityType` y después por `value`), con los pasos de ADR-274 §2.
- **La fusión mira también las dudas del OCR** (ADR-274 §2). Si una de la capa pisa una duda del OCR: siendo duda, se descarta la de la capa; siendo segura, se registra, y la del OCR se descarta solo si la de la capa tiene el mismo `normalizedValue` o cubre al menos el 90 % de su área.
- **Contención sin importar el orden** (ADR-274 §2): antes de decidir las dudas, y otra vez después, sale de su grupo la ocurrencia de un detector contenida entera en otra del mismo tipo que llegó después, si los dos grupos están activos, ninguna es manual y el usuario no decidió nada sobre el grupo de la contenida (ADR-274 §2). Queda guardada junto a la que la contiene, también en la copia de sesión, y si `dropOccurrences` saca esa, vuelve a entrar por el camino normal, salvo que el filtro la alcance también.
- **Una duda descartada por estar tapada** recuerda qué ocurrencia la tapaba. Si `dropOccurrences` saca esa ocurrencia, la duda vuelve a la espera.
- **Las formas** que se piden para sugerir están en ADR-274 §3. Las listas viven en `src/suggestions.ts`, con las funciones puras que las usan.
- `dropOccurrences` saca también las guardadas que alcanza su filtro, sin eventos. La copia de sesión (deshacer, `previewEdit`) las incluye.

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `ENTITY_GROUP_CREATED` | al crear un grupo nuevo | `EntityGroupCreated` | async | no |
| `ENTITY_GROUP_UPDATED` | al mutar un grupo por patch, fusión o regla | `EntityGroupUpdated` | async | sí |
| `ENTITY_GROUP_REMOVED` | al eliminar un grupo (fusión, cierre, `dropOccurrences` que deja un grupo sin members, o **pedido del usuario** por `GROUP_REMOVE_REQUESTED`, ADR-171) | `EntityGroupRemoved` | async | sí |
| `GROUP_REPLACEMENT_CHANGED` | cuando `replacementMode` o `replacementValue` cambian | `GroupReplacementChanged` | async | sí |
| `GROUP_TOGGLED` | cuando `enabled` cambia | `GroupToggled` | async | sí |
| `CONFLICT_DETECTED` | al detectar un conflicto | `ConflictDetected` | async | sí |
| `CONFLICT_RESOLVED` | al resolver un conflicto (auto o manual) | `ConflictResolved` | async | sí |
| `GROUPING_FINISHED` | cuando Regex + NER terminaron y no hay más `ENTITY_FOUND` pendientes; puede repetirse tras un `reopenSession` (ADR-038 §2) | `GroupingFinished` | async | sí |

Canal: `EventChannel.Grouping`.

---

## 8. Eventos que consume

| Evento | Cuándo | Acción |
|---|---|---|
| `ENTITY_FOUND` (canales `regex` y `ner`) | cada ocurrencia detectada | si su identidad `(entityType, pageIndex, bbox, normalizedValue)` ya está registrada en la sesión, descartar en silencio (dedup, ADR-038 §3); si no, agregar a grupo existente o crear nuevo; emitir `ENTITY_GROUP_CREATED` o `ENTITY_GROUP_UPDATED` |
| `REGEX_FINISHED` (canal `regex`) | Regex terminó | marcar regex done |
| `NER_FINISHED` (canal `ner`) | NER terminó | marcar ner done; si ambos done, emitir `GROUPING_FINISHED` |
| `GROUP_UPDATE_REQUESTED` (canal `ui`) | usuario edita grupo | `applyGroupUpdate`. Con `patch.personGender` (ADR-069 §4): `"f"`/`"m"` escriben el campo, `"neutral"` lo borra, y en los tres casos se marca la elección como del humano para que ninguna inferencia posterior la pise (§13 caso 34). Sobre un grupo de `type` distinto de `Person`, se ignora con `warn` |
| `GROUP_MERGE_REQUESTED` (canal `ui`) | usuario fusiona | `applyGroupMerge` |
| `GROUP_SPLIT_REQUESTED` (canal `ui`) | usuario divide | `applyGroupSplit` |
| `GROUP_REMOVE_REQUESTED` (canal `ui`) | usuario elimina la entidad (ADR-171) | `applyGroupRemove` |
| `RULE_CREATED` (canal `ui`) | usuario crea regla | `applyRuleCreated` + recompute modos |
| `RULE_UPDATED` (canal `ui`) | usuario edita regla | `applyRuleUpdated` + recompute |
| `RULE_DELETED` (canal `ui`) | usuario borra regla | `applyRuleDeleted` + recompute |
| `CONFLICT_RESOLVE_REQUESTED` (canal `ui`) | usuario resuelve conflicto | `applyConflictResolve`. Con `winner` (ADR-174 §3) sobre un conflicto `heldManual`: `"manual"` agrupa la ocurrencia manual retenida por `groupOccurrence`, `"detected"` la descarta (identidad registrada) |
| `DOCUMENT_CLOSED` (canal `ui`) | usuario cierra doc | `closeSession` |

Canales escuchados: `EventChannel.Regex`, `EventChannel.Ner`, `EventChannel.UI`.

---

## 9. Entradas

No recibe input directo en `process`. Recibe datos vía eventos del bus:

- `EntityFound.occurrence: Occurrence` (con `entityType`, `value`, `normalizedValue`, `bbox`, `pageIndex`, `source`, `confidence`).
- Inputs de UI: `GroupUpdateRequested`, `GroupMergeRequested`, etc.

**Restricciones**:
- `Occurrence.normalizedValue` debe estar poblado (lo provee Regex/NER).
- `Occurrence.entityType` debe ser válido: un `EntityType`, o un tipo propio guardado o de la sesión. Una ocurrencia de un tipo propio desconocido se descarta con `warn` y no crea grupo (caso 88). No debería pasar: Regex solo emite tipos propios de `detection.userTypes`, y el Orchestrator valida el agregado manual.
- `GroupUpdateRequested.patch` no puede contener campos no permitidos (`id`, `type`, `members`, `indexInType`, `createdAt` son inmutables).

---

## 10. Salidas

No retorna output directo. Emite eventos y mantiene un snapshot consultable vía `getSnapshot`:

```ts
GroupingEngineSnapshot {
  documentId: string;
  groups: ReadonlyArray<EntityGroup>;
  conflicts: ReadonlyArray<Conflict>;
  rules: ReadonlyArray<Rule>;
}
```

Cada `EntityGroup` cumple las invariantes de `03_Data_Model.md` §9:
- `members.length >= 1`
- `indexInType` único por `(documentId, type)`
- `canonicalValue ∈ aliases` (excepto edición manual explícita)
- `replacementValue` consistente con `replacementMode`

---

## 11. Errores posibles

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `GROUPING_INVALID_PATCH` | `GroupingInvalidPatchError` | `GroupUpdateRequested.patch` contiene campos inmutables o inválidos; **fusión** de tipos distintos o de un grupo consigo mismo (ADR-173 §1); **división** con `occurrenceIds` vacío, ajeno al grupo o con todos sus members (ADR-173 §2); `winner` en un conflicto sin `heldManual` (ADR-174 §3); `replacementMode: synthetic` sobre un tipo propio, por patch o por regla de `scope: type`, o `patch.type` con un tipo propio desconocido (ADR-219 §3) | no | rechazar el request, loguear warn |
| `GROUPING_GROUP_NOT_FOUND` | `GroupingGroupNotFoundError` | `groupId` referenciado no existe (fue eliminado o nunca existió) | no | rechazar el request, loguear warn |
| `ENGINE_NOT_INITIALIZED` | `EngineNotInitializedError` | operación antes de `init` | no | bug del caller |
| `ENGINE_DISPOSED` | `EngineDisposedError` | operación tras `dispose` | no | bug del caller |
| `INVALID_INPUT` | `InvalidInputError` | input null/undefined | no | bug del caller |

Grouping es determinista dadas las ocurrencias y reglas; sin errores de runtime esperados.

`retryable`: todos `false`.

---

## 12. Consideraciones de rendimiento

- **Corre en main thread** (no en Worker). En R1/R2 medidos fue ligero, pero 2.000 valores distintos de 36 caracteres bloquearon 14,53 s antes de ADR-182; < 5% del pipeline no es una garantía.
- Costo: depende del número de grupos/alias candidatos y de la longitud de valores. El pase difuso usa distancia acotada con banda y corte temprano para rechazos imposibles (ADR-182), recorta afijos comunes antes de la DP (ADR-183) y filtra candidatos con el índice exacto de ADR-184. La primera coincidencia no cambia.
- Memoria: la estimación previa de 1–10 MB por documento activo (grupos + refs + reglas + conflictos) **no incluye** el índice nuevo; medir su costo incremental antes de adoptarlo.
- Sin transferencia zero-copy (trabaja sobre estructuras en memoria).
- Para fuzzy matching: Levenshtein se aplica solo cuando no hay match exacto y solo a candidatos del tipo o tipo absorbido según ADR-085. El índice de ADR-184 descarta únicamente entradas que **no pueden** satisfacer el umbral; si no puede podar con seguridad, recorre el bucket completo. No garantiza cota subcuadrática para todo corpus.
- Cancelación: entre procesamientos de `ENTITY_FOUND`. SLA < 50 ms (no requiere Worker).
- Snapshot inmutable: `getSnapshot` retorna una copia defensiva para que la UI no mute el estado interno.

---

## 13. Casos límite

1. **Documento sin ocurrencias**: 0 grupos, `GROUPING_FINISHED` con `groupCount = 0`.
2. **Una sola ocurrencia**: un grupo con `members.length = 1`, `indexInType = 1`, `aliases = [value]`.
3. **Mismo DNI con y sin puntos (`34.567.891` y `34567891`)**: `normalizedValue` idéntico → mismo grupo, `aliases = ["34.567.891", "34567891"]`, `canonicalValue = "34.567.891"` (más frecuente o primero).
4. **"J. Pérez" y "Juan Pérez" en el mismo documento**: son `Person`, o sea uno de los tres tipos donde el pase difuso **sí** corre (ADR-073 §1). El match exacto falla y el fuzzy con umbral 0.88 tampoco alcanza: "juan perez" vs "j. pérez" da Levenshtein normalizado > 0.12 → no se agrupan automáticamente. El usuario puede fusionar manualmente con `GROUP_MERGE_REQUESTED`.
5. **Fusión manual**: dos grupos se fusionan en uno. El resultante conserva el menor `indexInType`, sus `aliases` se unen, `canonicalValue` se elige por frecuencia. El otro grupo se elimina con `ENTITY_GROUP_REMOVED`.
6. **División manual**: un grupo se divide; las ocurrencias seleccionadas van a un grupo nuevo con `indexInType = nextIndex(type)`. El grupo original conserva las demás. **El grupo nuevo hereda el `replacementMode` del original**, incluido uno puesto a mano, y después pasa por `resolveMode` como cualquier grupo — así que una regla de grupo/tipo/global sigue ganando sobre lo heredado, con la precedencia de siempre. El `replacementValue` se computa de cero para el grupo nuevo (su `id` y sus `members` son otros), no se copia.

   > **Decidido el 2026-08-14, al implementar el Hito 10.6.** Esta sección solo hablaba del `indexInType` y el modo del grupo nuevo **no estaba especificado**: el código lo creaba en `placeholder` y recién después le corría `resolveMode`, con lo cual las reglas se heredaban pero **un modo puesto a mano en ese grupo no**. Se veía así: un grupo en `synthetic` mostrando un nombre falso se dividía, y la mitad nueva salía como `[PERSONA 04]` — las dos mitades de lo que el usuario venía tratando como una sola cosa quedaban en modos distintos. El comportamiento ya se conocía —el test de ADR-029 lo esquiva usando una regla de tipo "para que el grupo NUEVO que cree el split también nazca en modo mask"— pero nunca se había decidido. Se resuelve heredando, por dos razones: **la fusión ya preserva** el `replacementMode` del grupo que sobrevive, así que heredar deja las dos operaciones con el mismo criterio; y dividir no es "apareció una entidad nueva" sino "esto que yo trataba como una cosa son dos", donde el modo elegido para el todo es la mejor conjetura para cada parte. La alternativa —seguir cayendo al default— es defendible (nadie expresó una preferencia *sobre el grupo nuevo*) pero obliga al usuario a reponer el modo cada vez que divide.
7. **Conflicto `overlap`**: dos ocurrencias de distinto tipo se solapan de verdad. El solapamiento se mide entre los `fragments ?? [bbox]` de las dos —nunca contra la envolvente sola (ADR-107; `Contracts.md`, nota de `fragments`)—, quedándose con el mayor ratio de los pares; el umbral sigue siendo `> 0,5` sobre el área menor. Para una entidad de una sola línea el cálculo es idéntico al de antes de ADR-107. Se emite `CONFLICT_DETECTED`. Resolución default: gana el de mayor `confidence`, en empate Regex. Entre dos ocurrencias de Regex (las dos con `confidence` 1.0, posible desde ADR-222), el desempate es el del caso 85. El usuario puede overridear. **Qué pasa con la que pierde: caso 77 (ADR-214).**
8. **Conflicto `disagree`**: Regex dice DNI, NER dice Person en el mismo span. Gana Regex. Conflicto emitido. **Qué pasa con la que pierde: caso 77 (ADR-214).**
9. **Conflicto `low_confidence`**: NER con `confidence < 0.7`. **Desde ADR-274 se decide en `finishSession`, y la compuerta de forma es la de su §3** (casos 107 a 120). **Con** grupo candidato al que parecerse: se emite `CONFLICT_DETECTED` para auditoría y, **desde ADR-116**, si la coincidencia es por `normalizedValue` **exacto** la ocurrencia **entra al grupo** (nunca lo crea ni lo enciende); si es **solo difusa** (Levenshtein ≥ `similarityThreshold`), se descarta como siempre. **Sin** grupo candidato (ADR-094 §1): deja de descartarse en silencio y se **sugiere** — grupo con `enabled: false` y `needsReview: true`, `ENTITY_GROUP_CREATED` normal, y ningún conflicto (no hay grupo contra el cual plantearlo). La sugerencia solo procede si el tipo es de texto libre, la confianza está por encima de `MIN_SUGGESTION_CONFIDENCE`, y —para `Person`— el primer token del valor está en `GENDER_LEXICON`; si alguna falla, se sigue descartando con el `warn` de siempre. **Promoción** (ADR-094 §3): si después entra al grupo una ocurrencia que no es de baja confianza, pasa a `enabled: true` / `needsReview: false`. **Decisión del usuario** (ADR-094 §4): un `patch.enabled`, en cualquiera de los dos sentidos, limpia `needsReview`.
10. **Conflicto `ambiguous_canonical`**: dos aliases con misma frecuencia y misma longitud. `canonicalValue` se elige arbitrariamente (el primero encontrado) y se marca conflicto para que el usuario confirme. **Las formas que solo difieren en mayúsculas no cuentan como empate (ADR-193)**: las formas empatadas se agrupan por su `toLowerCase()`; si queda una sola, `canonicalValue` es igualmente el primero encontrado y **no** se emite conflicto. Si quedan varias, el conflicto lleva un candidato por forma distinta sin contar mayúsculas (la primera insertada de cada una). Una diferencia de tilde o de puntuación sigue siendo empate.
11. **Edición de `replacementMode`**: `GROUP_UPDATE_REQUESTED` con `patch.replacementMode = "synthetic"`. El motor recalcula `replacementValue` con el sintetizador (seed por sesión). Emite `ENTITY_GROUP_UPDATED` + `GROUP_REPLACEMENT_CHANGED`.
12. **Regla `type` nueva**: `RULE_CREATED` con `scope = "type"`, `entityType = DNI`, `mode = "mask"`. Todos los grupos DNI sin regla `group` específica pasan a `mask`. Emite `ENTITY_GROUP_UPDATED` por cada grupo afectado.
13. **Regla `global`**: aplica a todos los grupos sin regla más específica.
14. **Regla `group` vs `type` vs `global`**: gana la más específica (group > type > global). `priority` desempata dentro del mismo scope.
15. **`indexInType` estable tras eliminar grupo**: si elimino el grupo `DNI 02`, los grupos `DNI 01` y `DNI 03` conservan sus índices. No se reasigna.
16. **`indexInType` tras fusión**: fusionar `DNI 02` en `DNI 01` → `DNI 01` conserva índice 1 y se enriquece; `DNI 02` se elimina; `DNI 03` conserva índice 3.
17. **Edición mientras NER sigue corriendo**: el usuario edita un grupo; llega un nuevo `ENTITY_FOUND`. Si matchea ese grupo, se agrega **sin perder la edición del usuario** (gana el `replacementMode` del usuario).
18. **`canonicalValue` editado manualmente**: el usuario puede setear `canonicalValue` arbitrario vía `patch.canonicalValue`. A partir de ahí, `canonicalValue ∉ aliases` es válido (es una excepción explícita).
19. **`closeSession` libera todo**: tras `DOCUMENT_CLOSED`, el motor limpia grupos, reglas, conflictos y alias de la sesión.
20. **`process` tras `dispose`**: lanza `EngineDisposedError`.
21. **Renumeración canónica en `finishSession` (ADR-028)**: llegan ocurrencias fuera de orden documental (NER procesa por prioridad visible). Los índices provisionales reflejan el orden de llegada; al cerrar, la renumeración deja "Persona 1" como la primera del documento (`pageIndex`/`bbox.y`/`bbox.x`), emite `ENTITY_GROUP_UPDATED` por cada índice que cambió y recalcula el `replacementValue` de los placeholders afectados. Las ediciones del usuario hechas durante la sesión (caso 17) se preservan; solo puede cambiar el número.
22. **Máscara por variante de patente (ADR-029)**: un grupo `Plate` cuyos members llevan `maskFormat: "XXX XXX"` (patente vieja `ABC 123`) enmascara `XXX XXX`; uno Mercosur (`AB 123 CD`, `maskFormat: "XX XXX XX"`) enmascara `XX XXX XX`. Grupo mixto (solo posible por fusión manual): gana el `maskFormat` más frecuente; empate → el del member con primera aparición documental. Sin `maskFormat` en ningún member: fallback `MASK_FORMAT_BY_TYPE[type]`.
23. **Dedup por identidad (ADR-038 §3)**: llega un `ENTITY_FOUND` cuya `(entityType, pageIndex, bbox, normalizedValue)` ya está registrada en la sesión (p. ej. una re-pasada de Regex tras `reopenSession`) → se descarta en silencio (`logger.debug`, sin eventos, sin tocar frecuencias ni `aliases`). No es exclusivo de sesiones reabiertas: es un invariante siempre activo.
24. **`reopenSession` sobre grupos editados**: se reabre la sesión con `dropOccurrences({ source: DetectionSource.NER })` previo (desactivar NER) → los grupos cuyos únicos members eran NER se eliminan (`members.length ≥ 1`, `03_Data_Model.md` §9) aunque el usuario los haya editado; los grupos con members Regex restantes conservan sus ediciones intactas (ADR-038 §5.2, Q1 de ADR-038).
25. **`dropOccurrences` por `pageIndices`** (re-OCR de páginas, ADR-038 §5.3): se eliminan todas las ocurrencias (Regex y NER) de esas páginas, incluidas las que un usuario ya fusionó o cuyo grupo editó; grupos que quedan sin members se eliminan con `ENTITY_GROUP_REMOVED`; conflictos **cuyo grupo se eliminó** se descartan con `CONFLICT_RESOLVED` (ver la salvedad de abajo). No renumera `indexInType`: eso ocurre en el próximo `finishSession`. `dropOccurrences` con filtro sin campos → `InvalidInputError`; sesión inexistente → warn + no-op.

    > **Salvedad estructural (errata 2026-08-19)**: la redacción anterior decía "conflictos cuyo grupo **o candidatos** referencian ocurrencias eliminadas". La segunda mitad **no es implementable con el contrato actual** y nunca lo fue: `ConflictCandidate` (`03_Data_Model.md` §9) tiene `{source, entityType, confidence, value}` — sin `occurrenceId` y sin `bbox`—, así que no hay forma de preguntar si un candidato hablaba de una de las ocurrencias que se acaban de borrar. Lo que **sí** se descarta es el conflicto cuyo **grupo** desapareció, que es identificable por `groupId`.
    >
    > **Qué queda cuando el grupo sobrevive**: un conflicto "stale" en el snapshot, apuntando a un grupo vivo con candidatos que describen una ocurrencia que ya no existe. El usuario ve un ⚠ que, al resolverlo, no cambia nada. **No corrompe datos y no produce fuga**: es ruido en la UI.
    >
    > **Decisión (2026-08-19)**: se acota la promesa del spec en vez de ampliar el contrato. Meter `occurrenceId` en `ConflictCandidate` toca `shared` + `grouping-engine` + la UI para eliminar un ⚠ huérfano e inofensivo; el costo no lo justifica. Si algún día el conflicto stale produce un síntoma real, la ampliación tiene su propio ADR.
26. **`finishSession` re-ejecutado tras `reopenSession`**: la renumeración canónica corre de nuevo sobre la unión de ocurrencias vigentes; el resultado final es indistinguible de una corrida fresca con la config final más las ediciones del usuario (mismo invariante de determinismo de ADR-028, extendido a múltiples pasadas). Los índices de placeholder pueden correrse respecto de lo que el usuario ya vio (aceptado, ADR-038 §5, Q2).
27. **Grupo con una sola ocurrencia apretada (ADR-057 §4)**: un grupo con 40 apariciones holgadas y una sobre un bbox angosto baja al nivel que entra en **esa**, y el token corto se aplica a las 41. Es deliberado: elegir por ocurrencia rompería el invariante de que todas las `Replacement` de un grupo comparten valor.
28. **Ni el nivel 2 entra (ADR-057 §4)**: el grupo se queda en nivel 2 sin error ni warning. Grouping no tiene otra carta; el shrink-to-fit del render (ADR-058 §1) es quien garantiza que no se derrame.
29. **Tipos con niveles degenerados (ADR-057 §2)**: `DNI`, `CUIT` e `IBAN` tienen niveles 0 y 1 idénticos, y `MUJER` tiene 0 y 1 idénticos. La selección devuelve el primero que entra, así que los niveles repetidos se saltean solos — no hay rama especial ni error por la igualdad.
30. **`replacementValue` editado a mano frente a la escalera (ADR-057 §7, implementado por ADR-076)**: el usuario escribe `[P1]` para un grupo; la selección de nivel no lo toca, ni en ese momento ni en un `finishSession` posterior — **tampoco si el `indexInType` del grupo cambia en la renumeración**, que es lo que hasta ADR-076 no se cumplía. La precedencia completa está en los casos 40-41; ADR-057 §7 prometía esto y el motor lo cumplía solo por accidente, mientras el índice no se moviera.
31. **Re-análisis que cambia el nivel (ADR-057 §7)**: tras `reopenSession` + `finishSession`, un member nuevo más angosto puede bajar el nivel del grupo y cambiar su token respecto de lo que el usuario ya vio. Aceptado por el mismo criterio que el corrimiento de `indexInType` (caso 26): el estado post-`finishSession` es el canónico.
32. **Género inferido, ambiguo y sin determinar (ADR-060 §4, ADR-069 §1/§3)**: `"Julia Gomez"` → `personGender: "f"` → `[MUJER 03]`. Caen a **sin determinar** —token neutro `[PERSONA 03]` y marca en el árbol— cuatro situaciones distintas: nombre marcado `A` en el registro (`ANDREA`, `MARIA`, `TRINIDAD`, `ROSARIO`), nombre ausente del registro (`KATARZYNA`), **iniciales** (`"J. Pérez"`, `"J.M. Pérez"`) y un `canonicalValue` sin ningún token utilizable. Nunca se elige un género dudoso: el error se imprimiría en un documento que va a manos de un tercero.
    **Las iniciales están cortadas dos veces** (ADR-069 §3): el build no deja entrar claves con punto o dígito, y `inferPersonGender` no consulta una clave de un solo token que mida un carácter o contenga un punto. La redundancia es deliberada — con una sola fuente de verdad, un artefacto regenerado con otro criterio volvería a imprimir `[HOMBRE 03]` sobre `"J. Pérez"`, que es exactamente lo que pasó en el PR 11.
    **El registro local es autoritativo** y por eso `"Joan"` resuelve `m` (Joan Manuel Serrat) aunque en datos anglosajones sea abrumadoramente femenino. **`"Andrea"` no resuelve `f`**: el registro la declara `A`. *(Este caso decía lo contrario hasta ADR-069 §8; el ejemplo estaba escrito de memoria y no contra el CSV.)*
33. **Orden de resolución del nombre de pila (ADR-060 §4)**: "José María Gómez" → `m` y "María José Gómez" → `f`. Se busca primero la secuencia completa de nombres de pila y recién después el primer token solo; si los tokens conocidos discrepan, sin determinar.
34. **`personGender` puesto por el usuario (ADR-060 §4, ADR-069 §4/§5)**: llega por `GROUP_UPDATE_REQUESTED` con `patch.personGender` ∈ `"f" | "m" | "neutral"`. Gana sobre cualquier inferencia y sobrevive a `finishSession`, a `reopenSession`, a una re-inferencia posterior y a una fusión (el grupo que sobrevive conserva su elección). Sobre un grupo de `type` distinto de `Person`, se ignora con `warn` y no altera el `replacementValue`.
    **`"neutral"` es una elección, no una ausencia**: borra `personGender` —el grupo vuelve a `[PERSONA 03]`— pero queda registrado que lo decidió el humano. Sin esa distinción, un "neutral" elegido a mano sería indistinguible de un grupo todavía no inferido y la próxima pasada lo pisaría con `[MUJER 03]`. El registro es interno (`personGenderUserSet`), no viaja en `EntityGroup` ni en ningún evento, y se limpia con la sesión en `closeSession`.
35. **Secuencia única de `Person` con género (ADR-060 §7)**: `[MUJER 03]` y `[HOMBRE 04]` son la tercera y la cuarta persona del documento. No se abren secuencias por género — coexistirían `[MUJER 01]` y `[HOMBRE 01]`, rompiendo la unicidad de `indexInType` que `08_Security_Model.md` §9 exige.
36. **Ocurrencia manual sobre un grupo existente (ADR-061 §6)**: llega un `ENTITY_FOUND` con `source: DetectionSource.Manual` cuyo valor ya tiene grupo. No hay camino nuevo: el matching de siempre lo suma como member, y si la identidad `(entityType, pageIndex, bbox, normalizedValue)` ya estaba, el dedup de ADR-038 §3 la descarta en silencio. **Es lo que hace segura la repetición**: agregar dos veces el mismo valor, o uno que el detector ya había encontrado, es idempotente sin escribir nada para eso.
37. **Cuándo corre la inferencia de género (ADR-069 §6)**: en dos puntos, y nunca sobre un grupo con elección del humano. **(a)** Al asignar o cambiar el `canonicalValue` de un grupo `Person` — creación, fusión, y edición manual de `patch.canonicalValue` (caso 18). **(b)** En `finishSession`, sobre todos los grupos `Person` sin elección del humano, **antes** de `renumberGroupsCanonically`: es la red que garantiza convergencia, y la que hace que los tokens no parpadeen durante la detección, porque `[PERSONA 03]` → `[MUJER 03]` ocurre en el mismo cierre en que ADR-028 ya podía correr los índices (caso 21). Idempotente: misma tabla + mismo `canonicalValue` ⇒ mismo resultado. Un género que cambia recalcula `replacementValue` y emite `ENTITY_GROUP_UPDATED` + `GROUP_REPLACEMENT_CHANGED`, como cualquier otra mutación de grupo.
38. **El valor sintético sobrevive a la renumeración (ADR-072 §1)**: un grupo en modo `synthetic` cuyo `indexInType` cambia —en la renumeración canónica de `finishSession` (ADR-028), al agregarse una entidad manual (ADR-061) o al recalcularse los modos por un cambio de reglas— **conserva su `replacementValue`**. Sale de que la semilla es `EntityGroup.id` y no el número: recalcular da el mismo string, así que no hay nada que preservar a mano. Una **fusión** conserva el valor del sobreviviente (conserva su `id`); una **división** le da uno propio al grupo nuevo. Excepción declarada: `Custom`, cuyo valor **interpola** el índice (`custom-3`) y por lo tanto queda desactualizado igual que antes de este ADR (ADR-072 §3).
39. **Género en modo `synthetic` (ADR-071 §5/§6)**: sobre un grupo `Person` con `personGender` resuelto, el sintetizador sortea del pool filtrado por ese género — "María Gómez" deja de poder salir "Carlos Sánchez". Con el género **sin determinar** sigue sorteando del pool completo: no hay nombre de pila neutro en español al cual caer, y el modo fabrica datos falsos por definición (ADR-012), así que el piso es exactamente el comportamiento previo. **El recálculo del valor cuando el género cambia ya no está atado a `placeholder`**: vale para `placeholder | synthetic`, tanto en `applyGroupUpdate` (elección del usuario) como en la pasada de `finishSession` (género inferido). Sin esa liberación el campo se guarda, el token no cambia y todos los gates quedan verdes — la misma falla silenciosa que ADR-069 Contexto §3 registró para la inferencia.
40. **Dos identificadores estructurados que difieren en un carácter no se fusionan (ADR-073 §1)**: `20-12345678-9` y `20-12345679-9` producen **dos** grupos `CUIT`, con `indexInType` y `replacementValue` propios. Lo mismo para `Date` (`01/07/2026` vs `07/07/2026`, el caso medido sobre la pericia), `Phone`, `CreditCard`, `IBAN`, `Email`, `DNI`, `License`, `Plate` y `Custom`. Si de verdad eran el mismo —un OCR que se comió un dígito—, el usuario los fusiona con `GROUP_MERGE_REQUESTED` (caso 5), que es un paso y es reversible. **La asimetría es la decisión**: de más grupos no sale ninguna fuga; de menos, el documento afirma que dos entidades distintas son la misma. El texto libre no cambia: `"Diego Ramos"` y `"Diego Ram0s"` siguen agrupando (caso 4).
41. **Precedencia del `replacementValue` escrito a mano (ADR-076 §3)**: un valor que el usuario escribió (`GROUP_UPDATE_REQUESTED` con `patch.replacementValue`, incluido `""`) **sobrevive a todo recálculo automático** — renumeración canónica de `finishSession` aunque el índice cambie (caso 21), inferencia de género en `finishSession` (caso 37), fusión (el sobreviviente lo conserva), división (el remanente lo conserva; el grupo nuevo nace con valor calculado), `dropOccurrences`, `reopenSession` y la escalera de abreviaturas (caso 30). Lo reemplaza **únicamente un cambio del `replacementMode` efectivo**, que además apaga la marca: una edición explícita del modo sobre ese grupo, o una regla que cambie el modo efectivo — incluida la que pase a aplicar tras una **reclasificación de tipo** (ADR-082 §4), que si no cambia el modo efectivo conserva la edición. `applyConflictResolve` estaba en esta lista hasta ADR-083 §2 y salió: resolver un conflicto elige el tipo, no el modo. El motivo es que `replacementValue` es el valor **de un modo** —un grupo en `mask` mostrando `[P1]` es una inconsistencia que nadie pidió— y es coherente con que las reglas ya ganen sobre el modo puesto a mano (§"Resolución de modo").
42. **Cómo se vuelve al valor automático (ADR-076 §5)**: tocando el selector de modo. Elegir otro modo y volver recalcula el valor y apaga la marca. No hay un canal dedicado en `GroupUpdateRequested.patch` para "restaurar automático": sería un cambio de contrato y un control más en la fila más cargada del árbol, para algo que se hace con los controles que ya están.
43. **La escalera mide por fragmento, no por envolvente (ADR-074 §7)**: un member cuya ocurrencia cruza un salto de línea lleva `fragments` (`03_Data_Model.md` §8), y el peor caso de ADR-057 §4 se evalúa sobre `fragments ?? [bbox]` de cada member. Sin esto, una envolvente de 557 pt de ancho no aprieta nada y el grupo se queda en nivel 0 aunque su ocurrencia real sea angosta. Se miden **todos** los fragmentos, no solo el que va a llevar el token (que es el más ancho, ADR-074 §5): el nivel es uno solo para todo el grupo y sus members mezclan ocurrencias de una y de varias líneas, así que medir de menos ahí es cómo se llega a un token que no entra. `toOccurrenceRef` propaga el campo desde la `Occurrence` — es un salto de la cadena y se propaga explícitamente, por el precedente de ADR-066 §6.

44. **El usuario reclasifica un grupo (`patch.type`, ADR-082)**: el tipo gobierna el label del token, la secuencia `indexInType`, qué regla de scope `type` aplica y de qué pool sortea el sintetizador, así que el cambio recalcula en este orden: índice nuevo del tipo destino (el viejo queda como hueco a propósito — lo compacta `renumberGroupsCanonically` en el próximo `finishSession`, ADR-028); modo efectivo re-resuelto contra las reglas; `replacementValue` con el label set nuevo, **salvo** `replacementValueUserSet` (ADR-076 §3, ratificado por ADR-082 §4 — con la salvedad de que si el modo efectivo cambió aplica la fila 4 y el valor se recalcula apagando el flag); y `personGender` borrado al salir de `Person` / re-inferido al entrar. Tipo igual al vigente = no-op sin eventos. **Los `SessionOccurrenceRecord` NO siguen al grupo** (ADR-082 §3): conservan el tipo del **detector**, porque es contra lo que el detector vuelve a emitir en un `reanalyze` — si siguieran al grupo, el dedup por identidad (que corre antes que la detección de conflictos) dejaría de reconocer la ocurrencia re-emitida y esta caería en `findOverlapConflict` contra su propio grupo. Consecuencia conocida: `findMatchingGroup` empareja por tipo, así que una ocurrencia **nueva** del mismo valor que el detector siga emitiendo con el tipo original crea un grupo nuevo en vez de caer en el reclasificado.
45. **Resolver un conflicto elige el tipo, no el modo (ADR-083)**: `applyConflictResolve` aplica el `entityType` elegido por la **misma vía** que el caso 44 y marca el conflicto `resolved` con `resolvedType`. Sin `entityType` en la request, gana el candidato de mayor `confidence` (empate a `regex`) — que con el `confidence: 1.0` que emite `regex-engine` coincide con la resolución automática que el motor ya tomó al crear el conflicto, o sea que **confirmar es un no-op sobre los datos**. Si el tipo elegido es el vigente, no se emite `ENTITY_GROUP_UPDATED`. `applyConflictResolve` **dejó de tocar el `replacementMode`**, así que salió de la lista de disparadores del caso 41.
46. **Las vistas previas acompañan al grupo (ADR-170 §1)**: todo `EntityGroup` emitido lleva `replacementPreviews` al día. Con `replacementValueUserSet === false`, `replacementPreviews[replacementMode] === replacementValue` para `placeholder`, `mask` y `synthetic`. Con el valor escrito a mano, las vistas previas siguen mostrando lo calculado — es lo que quedaría al cambiar de modo. Cambiar el género de una `Person` mueve `placeholder` y `synthetic` aunque el modo vigente sea `mask`.
47. **`previewEdit` no cambia nada (ADR-170 §2)**: el snapshot antes y después de cualquier `previewEdit` es idéntico y no se emite ningún evento. Su resultado coincide con el grupo que emite el pedido real inmediatamente después: `type` → `indexInType = nextIndex` del tipo destino y el token con el label nuevo; `merge` → menor `indexInType`, `canonicalValue` por frecuencia, members sumados; `split` → original + nuevo (`groupId: null`, `nextIndex`, modo heredado); el grupo nuevo toma el `id` reservado de la sesión (ADR-191 §2), así que en `synthetic` el valor de la vista previa es el mismo que produce el pedido real, aunque se pidan varias vistas previas antes de confirmar. Pedidos inválidos lanzan `InvalidInputError` igual que el real.
48. **Eliminar una entidad (ADR-171 §2)**: `applyGroupRemove` quita el grupo y emite `ENTITY_GROUP_REMOVED`; los conflictos de ese grupo se descartan con `CONFLICT_RESOLVED` (como en el caso 25); su `indexInType` queda como hueco (caso 15) hasta la próxima renumeración de `finishSession`; cada alias normalizado entra a `Session.removedValues`; los registros de ocurrencias se conservan **solo** para el dedup: sin grupo vivo, no participan en la contención ni en la superposición (ADR-177 §1, casos 65-66). Grupo inexistente → `warn` + no-op. Pedirlo dos veces es idempotente.
49. **Un valor eliminado no vuelve (ADR-171 §3)**: tras `reopenSession` + re-detección, una ocurrencia de **cualquier** fuente cuyo `normalizedValue` está en `removedValues` se descarta sin crear ni engordar grupos. Tampoco por la re-aplicación de literales manuales del Orchestrator (ADR-061 §5). `removedValues` sobrevive a `reopenSession`, muere en `closeSession` y **no** sale en el snapshot. La fusión y `dropOccurrences` emiten `ENTITY_GROUP_REMOVED` **sin** registrar supresión.
50. **Un agregado manual nuevo revierte la eliminación (ADR-171 §4)**: `liftRemoval(documentId, value)` quita el valor normalizado de `removedValues`; la ocurrencia manual que sigue se agrupa normal. Sesión inexistente → `warn` + no-op.
51. **Restaurar es exacto (ADR-172 §1)**: tras `createCheckpoint` → cualquier secuencia de ediciones (fusión múltiple, división, reclasificación, eliminación, patch de género, reglas) → `restoreCheckpoint`, el snapshot **y el estado interno** (`absorbedTypes`, `personGenderUserSet`, `replacementValueUserSet`, `typeCorrections`, `removedValues`, `nextIndex`) son idénticos a los del punto: mismos `id`, `indexInType` y `replacementValue`. La siguiente ocurrencia nueva recibe el mismo `indexInType` que habría recibido en el punto.
52. **Restaurar emite solo la diferencia (ADR-172 §1)**: grupos idénticos no emiten nada; los que sobran → `ENTITY_GROUP_REMOVED`; los que faltan → `ENTITY_GROUP_CREATED`; los que cambiaron → `ENTITY_GROUP_UPDATED` con `changes` exacto; conflictos → `CONFLICT_DETECTED`/`CONFLICT_RESOLVED`. Un conflicto presente antes y después **cambió** si difiere en `groupId`, `candidates`, `resolved`, `resolvedType` o `heldManual` (ADR-191 §3): si queda resuelto con tipo → `CONFLICT_RESOLVED`; si no → `CONFLICT_DETECTED` con el conflicto completo y el mismo `id`, que el consumidor aplica como reemplazo (§7, idempotente por `id`).
53. **Límites de los puntos (ADR-172 §1)**: el `MAX_EDIT_CHECKPOINTS + 1`-ésimo descarta el más viejo; restaurar uno descartado, uno de otro documento o uno inventado → `InvalidInputError`; `closeSession` los descarta todos; **`reopenSession` NO** (errata 2026-09-23, ver abajo). Una copia comparte los objetos inmutables con la sesión (no los clona).
54. **Fusión inválida (ADR-173 §1)**: `applyGroupMerge` con grupos de tipos distintos, o `sourceGroupId === targetGroupId` → `GroupingInvalidPatchError`, `warn`, sin eventos ni mutación. `previewEdit({ kind: "merge" })` del mismo caso → `InvalidInputError`.
55. **División inválida (ADR-173 §2)**: `applyGroupSplit` con `occurrenceIds` vacío, con un id que no es member, o con **todos** los members → `GroupingInvalidPatchError`, `warn`, sin eventos ni mutación: ningún grupo queda sin members ni se crea uno vacío. `previewEdit({ kind: "split" })` del mismo caso → `InvalidInputError`.
56. **Una ocurrencia manual que pierde queda retenida (ADR-174 §1)**: una ocurrencia `source: Manual` que pierde una superposición contra otra de otro tipo (empate de `confidence` contra `Regex`, o menor) **no se agrupa ni se descarta**: su identidad se registra, queda retenida en el conflicto y el conflicto sale con `heldManual: true`. Una ocurrencia manual que **gana** se agrupa como hoy, sin `heldManual`.
57. **Resolver con `winner` (ADR-174 §3)**: `"manual"` agrupa la retenida por `groupOccurrence` (se une a un grupo de su valor y tipo, o crea uno) sin tocar la detección existente, y resuelve con `resolvedType` = tipo manual; `"detected"` la descarta y resuelve con el tipo detectado; sin `winner` = `"detected"`; `winner` en un conflicto sin `heldManual` → `GroupingInvalidPatchError`.
58. **La retención sobrevive y no se duplica (ADR-174 §1, §3)**: tras `"detected"`, re-emitir la misma ocurrencia manual (re-aplicación de literales tras un re-análisis) la descarta por el dedup de identidad sin crear otro conflicto. Los puntos de restauración (ADR-172) incluyen las ocurrencias retenidas.
59. **Se oculta sola si la detección desaparece (ADR-175 §1)**: con un conflicto `heldManual` pendiente, `GROUP_REMOVE_REQUESTED` del grupo detectado → la retenida se agrupa por el camino de `winner: "manual"` (`CONFLICT_RESOLVED` con el tipo manual, sin `heldManual`); si su valor normalizado quedó en `removedValues` por esa eliminación, se quita. Lo mismo con `dropOccurrences({ source })` que deja sin members el grupo detectado y no alcanza a la retenida.
60. **`dropOccurrences` se lleva la retenida (ADR-175 §1)**: `dropOccurrences({ pageIndices })` sobre la página de la retenida → sale de `heldManualOccurrences` **sin** dejar identidad registrada; el conflicto queda `resolved: true` **sin** `heldManual`. Re-emitir la misma ocurrencia manual con la detección presente crea un conflicto `heldManual` **nuevo**; sin la detección, se agrupa.
61. **Invariante de `heldManual` (ADR-175 §1, ADR-176 §2)**: tras cualquier secuencia de **fusión, división**, reclasificación, eliminación, `dropOccurrences`, `restoreCheckpoint` y resolución: ningún conflicto tiene `resolved: true` con `heldManual`; `heldManualOccurrences` tiene exactamente los ids de los conflictos `heldManual` sin resolver; y **todo conflicto sin resolver apunta a un grupo que existe**. La fusión reapunta todo conflicto sin resolver de `source` a `target`; la división pasa un conflicto `heldManual` sin resolver al grupo (original o nuevo) que se queda con el member que se superpone a la retenida (criterio de ADR-107). Tras fusionar el grupo detectado y eliminar el destino, la retenida se oculta sola (caso 59). **ADR-177:** la secuencia incluye una eliminación **seguida** de un agregado manual superpuesto a lo eliminado, que no puede dejar un conflicto sin resolver apuntando al grupo eliminado (caso 66).
62. **Un agregado nuevo reabre la decisión (ADR-175 §2)**: tras `winner: "detected"`, `liftRemoval(documentId, value)` con el mismo valor normalizado olvida la identidad suprimida; re-emitir la ocurrencia manual crea un conflicto `heldManual` nuevo. Sin `liftRemoval` (re-aplicación de literales), el caso 58 no cambia. El rechazo de `winner` sobre un conflicto sin `heldManual` se loguea **una** vez (hallazgo de la revisión 2).
63. **`manualOutcome` (ADR-176 §3)**: desde cada `reopenSession`, Grouping anota por cada ocurrencia `source: Manual` qué registro la absorbió —el suyo si se agrupó; el existente si el dedup la descartó; el contenedor si quedó contenida (ADR-117); el conflicto si quedó retenida o si el dedup la descartó contra una retenida pendiente; nada si fue suprimida—. `manualOutcome` devuelve los grupos **actuales** de esos registros sin repetir y los conflictos que siguen sin resolver con `heldManual`. Contenida: agregar `4567-8901` como Teléfono dentro del Teléfono detectado «11 4567-8901» → `groupIds` con ese grupo. Grupo reclasificado (ADR-085) → `groupIds` con el grupo aunque su tipo ya no sea el pedido. La anotación se vacía en `reopenSession` y `closeSession`, no sale en el snapshot ni entra en los puntos de restauración.
64. **`liftRemoval` olvida todo registro no vivo del valor (ADR-176 §4, reemplazado por ADR-177 §2)**: tras eliminar un grupo (ADR-171), `liftRemoval` + re-emitir una ocurrencia manual en la **misma** posición (mismo `pageIndex`, `bbox`, tipo y valor) que un member eliminado → se agrupa en un grupo **nuevo**; no la descarta el dedup contra el registro del grupo eliminado. Los registros vivos con ese valor no se tocan. El test tiene que usar la misma posición: con otra posición el caso no se ejerce (hallazgo del planificador en la revisión 4, B4-0).
65. **Una entidad eliminada no contiene (ADR-177 §1)**: se detecta la Persona «Juan Perez», se elimina, y después llega «Perez» como Persona (`Manual` o detección) contenido en esa posición → se agrupa (grupo nuevo). `manualOutcome` devuelve ese grupo; el invariante de `Contracts.md` §3.5 se cumple. Con el contenedor **vivo** el caso 72 no cambia.
66. **Una entidad eliminada no choca (ADR-177 §1)**: se detecta un Email, se elimina, y después llega «email juan@x.com.» como Persona superpuesto (ratio > 0.5) → se agrupa, **sin** `CONFLICT_DETECTED` y sin conflicto `heldManual`. Lo mismo contra un registro suprimido (`SUPPRESSED_GROUP_ID`). El dedup por identidad sigue mirando los registros no vivos: re-emitir la ocurrencia **exacta** eliminada sin `liftRemoval` se descarta (casos 49 y 58 sin cambios).
67. **Lo contenido se oculta solo si su contenedor se elimina (ADR-178 §1-§2, B5-1 de la revisión 5)**: se detecta «Juan Perez» (x=100); se agrega a mano «Perez» con una aparición adentro (x=160) y otra suelta (x=400) → la de adentro queda guardada a nombre del contenedor, sin registro ni grupo, y `manualOutcome` no cambia. Tras `applyGroupRemove` de «Juan Perez», la de x=160 se re-procesa y entra al grupo «Perez» (members 160 y 400) en la misma operación, con `ENTITY_GROUP_UPDATED`. **El orden no cambia el resultado**: eliminar primero y agregar después da los mismos members, y un re-análisis posterior (`dropOccurrences({ pageIndices })` + re-detección + re-aplicación del literal sin `liftRemoval`) no cambia qué se oculta. Si lo re-procesado cae en otro contenedor vivo, queda guardado a nombre de ese; si choca, queda retenido (ADR-174). Una ocurrencia contenida que **no** es manual se sigue descartando sin guardar. Re-emitir la misma ocurrencia manual contenida no la guarda dos veces.
68. **Vida de lo guardado (ADR-178 §2-§3)**: `dropOccurrences` que borra el registro contenedor **y** alcanza a la ocurrencia guardada (misma página, o misma fuente) → se descarta con él; si el filtro **no** la alcanza → se re-procesa. Fusión, división y reclasificación no la tocan. `restoreCheckpoint` a un punto anterior a la eliminación la devuelve guardada a su contenedor, y rehacer la vuelve a agrupar. Sobrevive a `reopenSession`, muere en `closeSession` y no sale en el snapshot.
69. **Eliminar puede abrir un choque (ADR-178 §2, O6-1 de la revisión 6)**: se detectan la Persona «Juan Perez» y la Organización «Perez SA», superpuestas en «Perez»; se agrega a mano «Perez» como Persona, contenido en «Juan Perez» (queda guardado). Tras `applyGroupRemove` de «Juan Perez», el re-proceso choca contra «Perez SA» y pierde: queda **retenido** con `CONFLICT_DETECTED` y `heldManual: true` (ADR-174 §1), apuntando al grupo de «Perez SA», que existe (caso 61). No se agrupa ni se pierde. `restoreCheckpoint` a antes de la eliminación retira el conflicto y devuelve lo guardado a su contenedor. `winner: "manual"` lo agrupa como en el caso 57.

    > **Errata (2026-09-23).** La primera redacción decía que `reopenSession` también los descartaba. Eso contradice ADR-172: `addManualEntity` reabre la sesión (ADR-061 §6), así que agregar a mano borraba todo el historial y el propio agregado no se podía deshacer — confirmado con el Core real en el browser; el test del Orchestrator (caso 39) pasaba solo porque usaba un Grouping simulado. El descarte por re-análisis que ADR-172 §1 pide lo hace el **Orchestrator** en `reanalyze`, **antes** de `reopenSession` (`Orchestrator.md` §6); el motor no necesita hacerlo. Restaurar un punto tomado antes de un agregado manual es exacto: el punto guarda la sesión completa, contadores de `nextIndex` incluidos.

---

70. **Distancia acotada sin cambiar grupos (ADR-182)**: para umbral finito `0 < t < 1` y strings no vacíos, calcular `k = min(L, ceil((1-t)*L)+1)` con `L = max(lengths)` en UTF-16. Rechazar si la diferencia de longitudes supera `k`; evaluar solo la banda `|i-j| <= k` y cortar si el mínimo de una fila supera `k`. Si la distancia final está dentro de la banda, decidir con **la misma** comparación `1 - distance/L >= t`. En umbrales especiales o vacíos se usa la ruta completa. Un rechazo rápido nunca cambia el primer grupo/alias elegible, ni el pase exacto, ni el guard de tipos de ADR-073, ni la corrección de tipo de ADR-085. Una cadena A~B/B~C/A!~C conserva el orden de primera coincidencia. No se introduce límite de candidatos ni timeout.

71. **Afijos comunes sin cambiar la distancia (ADR-183)**: en la ruta acotada del caso 70, calcular `L` y `k` con los strings originales, recortar el máximo prefijo común y después el máximo sufijo común de los restos en unidades UTF-16. Aplicar la DP/banda a esos restos; si uno quedó vacío, la distancia es la longitud del otro. Decidir con `1 - distance/L >= t`, usando el `L` **original**. El mismo par debe dar el mismo booleano que `levenshteinNormalized(a,b) >= t`, incluidos afijos desiguales y bordes del umbral. No cambia ningún grupo, alias, miembro, evento u orden.

72. **Una ocurrencia contenida entera en otra del mismo tipo** (ADR-117): no se registra, en silencio (`debug`, mismo criterio que el dedup por identidad de ADR-038 §3) — no emite `CONFLICT_DETECTED`, porque no hay conflicto: la tinta ya está tapada por la entidad que la contiene. La contención es **estricta** (todos los fragmentos de la nueva adentro de algún fragmento de la vieja, y bboxes no idénticos); un solapamiento **parcial** del mismo tipo **sí** se registra, y una contención de tipo **distinto** sigue yendo a los casos 7-8. Se mide sobre los **fragmentos** y no sobre la envolvente (ADR-107): contra la envolvente de una entidad multi-línea, cualquier vecina de esas dos líneas parecería contenida. **Límite**: protege cuando el contenedor ya está registrado; agregar a mano un valor largo sobre una detección corta ya registrada deja el duplicado. **Solo cuenta un contenedor vivo** (ADR-177 §1): uno de un grupo eliminado o suprimido no tapa nada (caso 65). **ADR-178 §1:** una ocurrencia `source: Manual` contenida no se descarta: queda guardada a nombre del contenedor en `Session.containedManualOccurrences` y se re-procesa si el contenedor deja de estar vivo (casos 67-68).

73. **Índice exacto de candidatos (ADR-184)**: el resultado de `findMatchingGroup` es idéntico al recorrido previo sobre los grupos vivos: primero el primer match exacto por `normalizedValue`; si no lo hay y el tipo permite difuso, el primer grupo y alias elegibles que satisfacen `levenshteinNormalizedAtLeast` en orden de inserción. El índice guarda entradas `(groupId, normalizedValue)` y postings de trigramas UTF-16 por longitud; para umbral finito `0<t<1` usa como radio de filtrado la **máxima distancia entera aceptada** por `1-d/L>=t`, no el radio conservador de la DP. El piso necesario de trigramas comunes con multiplicidad es `F=max(0,max(m-2,n-2)-3d)`. Los trigramas con posting de más del 20 % del bucket se pueden omitir del recorrido solo restando de `F` la cota superior `U` de su contribución. Si `F-U<=0`, o la entrada/umbral no admite esa prueba, se recorre el bucket completo. Los candidatos restantes se ordenan como el `Map` de grupos y el `Set` de alias, se vuelven a filtrar por tipo/`absorbedTypes` y pasan por el predicado de ADR-182/183. Un alias agregado después a un grupo temprano puede ganar frente a grupos posteriores. Fusión, división, eliminación, `dropOccurrences`, recomputación de alias y restauración invalidan el índice; creación y alias nuevo lo actualizan; `previewEdit` reconstruye sobre su copia. No se indexa `typeCorrections`, no cambian eventos, snapshots ni contratos. Si el benchmark no demuestra beneficio sin costo material, se revierte el código de este caso.
74. **Un miembro que entra recalcula el placeholder (ADR-191 §1)**: grupo `Person` con `personGender: "m"` en `placeholder`, con valor `[HOMBRE 01]` (todas sus cajas holgadas). Entra por detección una ocurrencia del mismo valor en una caja angosta (ancho 10, alto 12): `replacementValue` pasa a `[HOM-01]`, coincide con `replacementPreviews.placeholder`, se emite `GROUP_REPLACEMENT_CHANGED` y `ENTITY_GROUP_UPDATED` incluye `replacementValue` en `changes`. El valor persiste tras `finishSession`. Lo mismo si la ocurrencia entra por `addManualEntity`. Con `replacementValueUserSet === true`, o en `mask`/`synthetic`/`redact`, el valor no cambia y no se emite `GROUP_REPLACEMENT_CHANGED`. Una ocurrencia holgada que entra no cambia el nivel ni emite nada.

75. **El split de la vista previa es el split real (ADR-191 §2)**: grupo `Person` en `synthetic` con dos ocurrencias. Cinco `previewEdit({ kind: "split" })` sobre la misma ocurrencia devuelven el mismo valor para la mitad nueva (su `groupId` en la vista previa sigue siendo `null`, caso 47; el `id` reservado es interno), y el pedido real crea el grupo con el `id` reservado de la sesión y ese mismo valor. Después del split la sesión tiene otro `id` reservado. Restaurar el checkpoint previo al split devuelve el `id` reservado anterior (caso 51), y repetir la división crea el mismo grupo.

76. **Restaurar mueve un conflicto de grupo (ADR-191 §3)**: dos grupos `Email`; un choque manual retenido sobre el primero; fusionar en el segundo y crear el checkpoint; dividir la ocurrencia a un grupo nuevo; restaurar. El snapshot devuelve el conflicto al sobreviviente del checkpoint **y** se emite `CONFLICT_DETECTED` con ese `groupId` y el mismo `id` de conflicto. Lo mismo si lo único que difiere es `candidates` o `heldManual`. Un conflicto que cambió de grupo y queda resuelto con tipo sale como `CONFLICT_RESOLVED`, que no lleva `groupId`: el consumidor conserva el `groupId` anterior de un conflicto ya resuelto, sin efecto sobre la UI ni sobre el export (registrado en `Revision_Por_Bloques_Hardening.md` §4.3.6).
77. **La que pierde un conflicto no se descarta si cubre más texto (ADR-214)**. Aplica cuando `findOverlapConflict` encuentra un conflicto `overlap` o `disagree` y la ocurrencia que llega **pierde** (casos 7 y 8).
    1. Si la que llega es `source: Manual`, no cambia nada: queda retenida (caso 56, ADR-174).
    2. Si no es manual y queda **contenida entera** en la ocurrencia que le ganó, se descarta como hasta ahora. Contenida es el criterio geométrico de ADR-117 (caso 72): todos los rectángulos de `fragments ?? [bbox]` de la que llega caen dentro de alguno de los de la ganadora, con la tolerancia de sub-punto de ese criterio. Dos cajas idénticas cuentan como contenida.
    3. Si no es manual y **no** queda contenida, se agrupa por el camino de siempre (`groupOccurrence`), igual que una ocurrencia sin conflicto. La ganadora no se toca. Quedan las dos.
    4. En los puntos 2 y 3 el `CONFLICT_DETECTED` se emite igual que hoy, antes de agrupar o descartar: mismo `groupId` (el de la ganadora), misma razón, mismos candidatos, `resolved: true` y el mismo `resolvedType`.
    5. No cambian el umbral del conflicto (`> 0,5` sobre el área menor, ADR-107), quién gana (`conflictWinnerIsNew`), ni la rama en que la que llega **gana**, que ya dejaba las dos.
    - Ejemplo medido: Regex `Plate` «MAR 450» y NER `Address` «AVENIDA DEL MAR 450». Antes quedaba solo la patente y «AVENIDA DEL» a la vista; ahora quedan los dos grupos.


Casos de tipos propios, país, desempate entre formatos y formato del grupo (v1.18.0):

78. **Dos tipos propios numeran por separado** (ADR-219). Con «CBU» y «Historia clínica» se obtienen `[CBU 01]`, `[CBU 02]` y `[HISTORIA CLINICA 01]`. La renumeración canónica (ADR-028) corre por tipo propio igual que por tipo base.
79. **Escalera de un tipo propio** (ADR-219 §2):
    - Automática: `[HISTORIA CLINICA 01]`, `[HIST 01]` y `[HIS-01]`.
    - Con `shortLabels: { level1: "HC" }`: `[HC 01]` en el nivel 1 y `[HIS-01]` en el 2.
    - Con un nombre de tres letras («CBU»), los tres niveles son `CBU`, y la selección saltea los repetidos, como con `DNI`.
80. **Máscara de un tipo propio**: `maskByCharacters(canonicalValue)`. `"0170-0994 11"` da `"XXXX-XXXX XX"`. No mira `maskFormat`, y cambia si cambia el valor canónico, por ejemplo en una fusión que trae un alias más frecuente.
81. **Sintético en un tipo propio** (ADR-219 §3):
    - una regla `global` en `synthetic` deja los grupos de tipo propio en `placeholder` y los de tipo base en `synthetic`;
    - reclasificar a un tipo propio un grupo que estaba en `synthetic` lo deja en `placeholder`;
    - un patch con `replacementMode: synthetic`, o una regla de tipo con `synthetic`, sobre un tipo propio se rechazan con `GROUPING_INVALID_PATCH`, sin mutar nada;
    - `replacementPreviews.synthetic === ""`.
82. **Agrupación de un tipo propio** (ADR-219 §4). `"0170-0994"`, que vino de un formato, y `"01700994"`, agregado a mano, caen en un mismo grupo. `"0170-0994"` y `"0170-0995"` quedan en dos. El pase difuso nunca corre.
83. **Tipo del documento** (ADR-219 §5):
    - `defineSessionType` lo registra y `getSessionTypes` lo devuelve;
    - una etiqueta repetida lanza `InvalidInputError`, sea contra un tipo base («Teléfono» da `TELEFONO`; «Mujer» y «Hombre» chocan con las etiquetas de `Person` según el género), contra uno guardado o contra otro del documento;
    - sobrevive a `reopenSession` y muere en `closeSession`. Frente a `restoreCheckpoint` vale el caso 91 (ADR-225 §6, que cambia lo que este caso decía en la v1.18.0).
84. **Reclasificar y resolver conflictos con tipos propios**:
    - `patch.type` hacia un tipo propio guardado o del documento funciona como con un tipo base (ADR-082);
    - hacia un tipo propio desconocido se rechaza;
    - `ConflictResolveRequested.entityType` con un tipo propio que está entre los candidatos lo aplica.
85. **Desempate entre dos ocurrencias de Regex** (ADR-222 §3). Dos ocurrencias de tipos distintos sobre el mismo tramo, una con `formatOrigin: "user"` y otra con `"base"`, dan un conflicto `overlap` resuelto a favor de la propia, con los dos candidatos y sus `formatId`.
    - Con el mismo origen, gana la de valor más largo.
    - Con el mismo largo, gana la que ya estaba registrada.
    - No bloquea el export (ADR-176): el conflicto nace resuelto.
86. **`formatId` del grupo** (ADR-224 §2):
    - está presente en un grupo que salió de un formato, y ausente en uno del modelo y en uno agregado a mano;
    - un grupo con miembros de dos formatos toma el del primero en orden documental;
    - un grupo reclasificado a otro tipo lo pierde, y lo recupera si vuelve a su tipo;
    - la fusión y la división lo recalculan.
87. **Etiquetas por país** (ADR-221 §3). Con `country: "AR"`, la escalera es exactamente la tabla de siempre, y `synthesize` recibe `country: "AR"` y da el mismo valor que antes del campo.
88. **Ocurrencia de un tipo propio desconocido**: se descarta con `warn` y no crea grupo.
89. **Editar un tipo de la sesión** (ADR-225 §3). Con «Número de afiliado» y un grupo `[NUMERO DE AFILIADO 01]`, `updateSessionType` con el nombre «Afiliado» deja el grupo en `[AFILIADO 01]`:
    - el grupo conserva `id`, `indexInType` y modo, y emite `ENTITY_GROUP_UPDATED` y `GROUP_REPLACEMENT_CHANGED`;
    - un grupo en `mask` o en `redact` no cambia su `replacementValue`, pero sí `replacementPreviews.placeholder`;
    - un grupo con `replacementValueUserSet` conserva su `replacementValue`;
    - cambiar solo las versiones cortas cambia los niveles 1 y 2 de la escalera;
    - una etiqueta que repite la de otro tipo, base, guardado o de la sesión, lanza `InvalidInputError` y no muta nada; la misma etiqueta que ya tenía no es una repetición;
    - el `id` de un tipo guardado, o uno desconocido, lanza `InvalidInputError`.
90. **Borrar un tipo de la sesión** (ADR-225 §4):
    - cada grupo del tipo se elimina como en el caso de `applyGroupRemove`: `ENTITY_GROUP_REMOVED`, conflictos descartados con `CONFLICT_RESOLVED` y sus valores en `removedValues`;
    - `getSessionTypes` deja de devolverlo;
    - una ocurrencia posterior de uno de esos valores se descarta, venga de la fuente que venga, y `liftRemoval` la vuelve a admitir;
    - las entradas de `typeCorrections` hacia ese tipo y las reglas que lo tienen de objetivo se descartan;
    - un agregado a mano de ese tipo retenido en un conflicto `heldManual` sin resolver se descarta: el conflicto se resuelve como `winner: "detected"`, emite `CONFLICT_RESOLVED` y el grupo detectado queda como estaba. Elegir después ese agregado ya no es posible (v1.19.1);
    - un tipo sin grupos se borra sin emitir eventos, salvo el `CONFLICT_RESOLVED` del punto anterior;
    - el `id` de un tipo guardado, o uno desconocido, lanza `InvalidInputError`.
91. **Los tipos de la sesión en los puntos de restauración** (ADR-225 §6):
    - un punto tomado antes de `defineSessionType`, al restaurarse, deja la sesión sin ese tipo;
    - uno tomado antes de `updateSessionType` devuelve la definición anterior y el `replacementValue` anterior de sus grupos;
    - uno tomado antes de `removeSessionType` devuelve el tipo y sus grupos con el mismo `id`, el mismo `indexInType` y el mismo `replacementValue`, y saca sus valores de `removedValues`;
    - `restoreCheckpoint` no emite ningún evento por las definiciones: emite solo la diferencia de grupos y conflictos.
92. **La misma entidad en las dos fuentes** (ADR-245 §4): un DNI del OCR y el mismo DNI de la capa, con las cajas pisadas al 80 %: queda un solo miembro, el del OCR, con su valor. Llegue primero la de la capa o la del OCR, el resultado es el mismo.
93. **La capa leyó mal un dígito**: `20.123.456` del OCR y `20.123.458` de la capa en el mismo lugar: queda el del OCR, y no se arman dos grupos.
94. **Solo en la capa**: un correo que el OCR leyó mal y la capa no se queda, con el valor de la capa, en su grupo.
95. **Pisadas al 49 %**: se quedan las dos y siguen el camino de siempre (contención, dedup o agrupación).
96. **Distinto tipo sobre el mismo texto**: una `Person` del OCR y una `Organization` de la capa siguen dando un conflicto `overlap`.
97. **Una de la capa registrada antes de un `reopenSession`**: si la pasada nueva trae una del OCR que la pisa, al `finishSession` la de la capa sale de su grupo con los eventos de `dropOccurrences`; si el grupo queda vacío, se elimina.
98. **Iniciales** (ADR-251 §2): un grupo `Person` con `canonicalValue` «Martina Ferreyra» en `initials` vale `M.F.`.
99. **Partículas, tildes y guiones**: «María de los Ángeles Pérez» → `M.Á.P.`; «Ana Pérez-Gómez» → `A.P.G.`; «Del Valle» → `V.`; «MARTINA FERREYRA» → `M.F.`.
100. **Una palabra o ninguna letra**: «Ferreyra» → `F.`; un `canonicalValue` sin letras («123») da el valor de `placeholder`.
101. **Choque** (ADR-251 §3): «Martina Ferreyra» (`indexInType` 1, en `initials`) y «Mariano Fernández» (`indexInType` 3, en `placeholder`) dan `M.F. 1` y `M.F. 2` en `replacementPreviews.initials`; el primero vale `M.F. 1` aunque el otro no esté en `initials`.
102. **Una persona nueva que choca**: agregar a mano «Marcos Funes» cuando «Martina Ferreyra» está sola en `initials` pasa su valor de `M.F.` a `M.F. 1` y emite `GROUP_REPLACEMENT_CHANGED`; con `replacementValueUserSet`, el valor no cambia.
103. **Pedido sobre otro tipo** (ADR-251 §4): un patch con `initials` sobre un grupo `DNI`, o una regla de tipo con `initials` sobre `Organization`, se rechazan con `GROUPING_INVALID_PATCH` sin mutar nada.
104. **Llegada indirecta a otro tipo**: una regla global `initials` deja los grupos `Person` en `initials` y los demás en `placeholder`; reclasificar a `Organization` un grupo `Person` en `initials` lo deja en `placeholder`.
105. **Vistas previas**: `replacementPreviews.initials` es `""` en todo grupo que no es `Person`, y en un grupo `Person` en `initials` sin valor manual es igual a `replacementValue`.
106. **Una marca en diagonal en la capa** (ADR-270 §5): su caja contiene entera la de una ocurrencia del OCR del mismo tipo y es más de 4 veces más grande. No se funden: la de la marca se queda.
107. **El orden no importa** (ADR-274 §1): «Suarez» dudoso y después seguro da un grupo activo con las dos apariciones, igual que al revés. Dos corridas con las dudas en distinto orden de llegada dan los mismos grupos y el mismo orden de eventos.
108. **Ya está tapada** (ADR-274 §2.2): «Belgrano» dudoso como `Organization` dentro de «calle Belgrano 123», `Address` activa, no crea grupo ni conflicto, haya llegado antes o después. Si ese grupo está apagado, la duda sigue su camino.
109. **Mismo valor, otro tipo** (ADR-274 §2.4): «San Miguel» confirmado como `Address` y dudoso como `Organization` en otro lugar da un solo grupo con las dos, y un conflicto `low_confidence`. Entre dos dudas del mismo valor y distinto tipo queda una sola sugerencia, apagada. Un grupo que el usuario apagó no absorbe.
110. **Apellido de alguien confirmado** (ADR-274 §3): «Gómez» dudoso con «Ana Gómez» confirmada se sugiere, apagado. Sin nadie confirmado, se descarta.
111. **Apellido adelante** (ADR-274 §3): «Gomez, Ana» se sugiere; «Gomez Ana» solo si `context.before` termina en un tratamiento o un rótulo de nombre.
112. **Dirección sin forma de domicilio** (ADR-274 §3): «Rosario» no se sugiere; «calle Belgrano» y «Belgrano 123», sí.
113. **Organismo genérico** (ADR-274 §3): «Juzgado Civil N° 3», «Juzgado de Segunda Instancia» y «Ministerio de Salud» no se sugieren; «Juzgado del Dr. Juan Paz» y «Ferretería Paz», sí. Una sin ninguna palabra de tres letras o más con mayúscula inicial, tampoco.
114. **`dropOccurrences` y copia de sesión**: una duda guardada que alcanza el filtro no aparece al terminar; una copia para deshacer conserva las guardadas.
115. **Reapertura**: `finishSession` después de un `reopenSession` sin dudas nuevas no repite las ya decididas ni cambia las sugerencias.
116. **Una duda del OCR y su gemela de la capa** (ADR-274 §2): «Suarez» dudoso en el OCR y en la capa, con cajas apenas distintas, da una sola aparición. Si la de la capa es segura, queda solo esa, en un grupo activo. Si la de la capa es segura y corta («Juan» sobre «Juan Pérez Etcheverry»), la duda sigue su camino.
117. **Contenida que llegó antes** (ADR-274 §2): «MOLINA» y después «MOLINA, HUGO» sobre el mismo lugar, las dos `Person` activas, dejan una sola aparición, la larga. Si la corta es manual, si uno de los dos grupos está apagado o si el usuario ya decidió algo sobre el grupo de la corta, quedan las dos.
118. **Se va lo que tapaba una duda** (ADR-274 §2.2): si `dropOccurrences` saca la dirección que tapaba a «Belgrano», la duda se decide de nuevo en el `finishSession` siguiente.
119. **Se va la que contenía a otra** (ADR-274 §2): «PEREZ, JUAN» de Regex sale por «PEREZ, JUAN CARLOS» de NER; si `dropOccurrences` saca las de NER, la de Regex vuelve y queda tapada. Lo mismo con «Juan Perez» de NER y «Sr Juan Perez» de Regex. Vale también en cadena, y después de deshacer.
120. **Se va la que reemplazó a una de la capa** (ADR-274 §2, precisa ADR-245): un correo que Regex leyó en la capa se descarta porque lo pisa una detección de NER del OCR; si `dropOccurrences` saca las de NER, el de la capa vuelve y queda tapado. Vale también para una duda descartada en la fusión, que vuelve a la espera.

---

## 14. Casos de prueba

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `applyGroupMerge rejects different types and self-merge without mutating` | `edge.test.ts` | edge | caso 54 (ADR-173 §1) |
| `applyGroupSplit rejects empty, foreign and all-members occurrenceIds without mutating` | `edge.test.ts` | edge | caso 55 (ADR-173 §2) — **incluye el invariante**: ningún grupo queda sin members |
| `previewEdit rejects the invalid merges and splits the real request rejects` | `edge.test.ts` | edge | casos 54-55 + ADR-170 §2 (reemplaza al que solo probaba grupo inexistente) |
| `a losing manual occurrence is held, not grouped, and marks the conflict heldManual` | `unit.test.ts` | unit | caso 56 (ADR-174 §1) |
| `resolve winner manual groups the held occurrence; detected discards it` | `unit.test.ts` | unit | caso 57 (ADR-174 §3) |
| `winner on a conflict without heldManual is rejected` | `edge.test.ts` | edge | caso 57 |
| `re-emitting a discarded held manual occurrence does not recreate the conflict` | `edge.test.ts` | edge | caso 58 |
| `restoring a checkpoint brings back the held manual occurrence and winner manual groups it` | `unit.test.ts` | unit | caso 58, segunda cláusula |
| `removing the detected group of a held conflict groups the held occurrence` | `unit.test.ts` | unit | caso 59 (ADR-175 §1) |
| `dropOccurrences by source that empties the detected group groups the held occurrence` | `edge.test.ts` | edge | caso 59 |
| `dropOccurrences by page takes the held occurrence and closes the conflict without heldManual` | `edge.test.ts` | edge | caso 60 |
| `no path leaves a resolved conflict with heldManual` | `edge.test.ts` | edge | caso 61 — recorre las operaciones del caso y afirma el invariante tras cada una |
| `liftRemoval reopens a choice resolved as detected` | `unit.test.ts` | unit | caso 62 (ADR-175 §2) |
| `merge and split keep a pending conflict pointing to an existing group` | `edge.test.ts` | edge | caso 61 (ADR-176 §2) — el test del invariante suma fusión y división |
| `removing the merge target of a held conflict groups the held occurrence` | `edge.test.ts` | edge | caso 61 |
| `manualOutcome reports grouped, deduped, contained and held occurrences` | `unit.test.ts` | unit | caso 63 (ADR-176 §3) |
| `manualOutcome is cleared on reopenSession and absent from the snapshot` | `unit.test.ts` | unit | caso 63 (errata N4-1 de la revisión 4: vive en `unit.test.ts`, no en `edge.test.ts`) |
| `liftRemoval forgets removal-suppressed identities of the value` | `unit.test.ts` | unit | caso 64 (ADR-176 §4) |
| `re-adding a removed value at the same position creates a new group` | `unit.test.ts` | unit | caso 64 (ADR-177 §2) — **misma** posición que el member eliminado; los registros vivos del valor no se tocan |
| `an occurrence inside a removed entity is grouped, not discarded as contained` | `edge.test.ts` | edge | caso 65 (ADR-177 §1) — manual (con `manualOutcome`) y detección |
| `an occurrence overlapping a removed or suppressed record raises no conflict` | `edge.test.ts` | edge | caso 66 (ADR-177 §1) |
| `identity dedup still sees removed records without liftRemoval` | `edge.test.ts` | edge | caso 66 — el dedup no cambia |
| `a manual occurrence contained in a removed entity is grouped on removal` | `unit.test.ts` | unit | caso 67 (ADR-178 §2) — el probe de B5-1 |
| `removal order does not change what is hidden` | `edge.test.ts` | edge | caso 67 (ADR-178 §4) — los dos órdenes y el re-análisis posterior dan los mismos members |
| `a detected contained occurrence is not kept` | `edge.test.ts` | edge | caso 67 — solo se guarda lo manual, y sin duplicar |
| `kept contained occurrences follow dropOccurrences and checkpoints` | `edge.test.ts` | edge | caso 68 (ADR-178 §2-§3) |
| `removing a container can hold a kept occurrence in a new conflict` | `edge.test.ts` | edge | caso 69 (O6-1) — el invariante del caso 61 se cumple tras la eliminación |
| **`restoreCheckpoint returns the exact session, including internal state`** | `contract.test.ts` | contract | caso 51 (ADR-172) — **el test de que deshacer no miente**: una secuencia por cada edición que §3.3b declaraba sin inversa (fusión, división, reclasificación, eliminación) |
| `after restore, the next new group gets the indexInType it would have got` | `edge.test.ts` | edge | caso 51 (`nextIndex` restaurado) |
| `restoreCheckpoint emits only the diff` | `unit.test.ts` | unit | caso 52 |
| `a narrow member entering the group recalculates the placeholder value` | `edge.test.ts` | edge | caso 74 (ADR-191 §1): por detección y por agregado manual; sin cambio con valor manual, en otros modos o con caja holgada |
| `split preview and the real split create the same group` | `unit.test.ts` | unit | caso 75 (ADR-191 §2): `synthetic`, varias vistas previas, `id` reservado renovado, restaurar y repetir |
| `restoreCheckpoint emits a conflict that moved to another group` | `unit.test.ts` | unit | caso 76 (ADR-191 §3) |
| `checkpoint limit evicts the oldest; unknown ids throw` | `edge.test.ts` | edge | caso 53 |
| `closeSession discards all checkpoints; reopenSession keeps them` | `unit.test.ts` | unit | caso 53 (con la errata: el que existía afirmaba lo contrario y se reescribe) |
| `applyGroupRemove removes the group, resolves its conflicts and emits ENTITY_GROUP_REMOVED` | `contract.test.ts` | contract | caso 48 (ADR-171 §2) |
| `removed group leaves an indexInType hole until the next finishSession` | `edge.test.ts` | edge | caso 48 + caso 15 |
| `applyGroupRemove on an unknown group warns and is a no-op` | `edge.test.ts` | edge | caso 48 |
| **`a removed value is not regrouped after reopenSession + re-detection, from any source`** | `edge.test.ts` | edge | caso 49 — **el test de que eliminar dura**: sin él, un re-análisis devuelve la entidad sola |
| `merge and dropOccurrences do not register suppression` | `unit.test.ts` | unit | caso 49 |
| `removedValues is not in the snapshot and dies on closeSession` | `unit.test.ts` | unit | caso 49 (mismo criterio que ADR-085 §8) |
| `liftRemoval lets the next manual occurrence of that value group normally` | `unit.test.ts` | unit | caso 50 (ADR-171 §4) |
| `every emitted group carries replacementPreviews consistent with replacementValue` | `contract.test.ts` | contract | caso 46 (ADR-170 §1) — invariante |
| `replacementPreviews ignore replacementValueUserSet` | `unit.test.ts` | unit | caso 46 |
| `placeholderLadder lists distinct ladder tokens, longest first, including placeholder` | `unit.test.ts` | unit | caso 46 (ADR-057) |
| `changing personGender updates placeholder and synthetic previews even in mask mode` | `edge.test.ts` | edge | caso 46 |
| `previewEdit does not mutate the session nor emit` | `contract.test.ts` | contract | caso 47 (ADR-170 §2) |
| `previewEdit(type/merge/split) equals the group emitted by the real request` | `unit.test.ts` | unit | caso 47 — un test por kind |
| `previewEdit rejects what the real request rejects` | `edge.test.ts` | edge | caso 47 |
| `emits ENTITY_GROUP_CREATED on first occurrence of a value` | `contract.test.ts` | contract | invariante |
| `emits ENTITY_GROUP_UPDATED on second occurrence of same value` | `contract.test.ts` | contract | invariante |
| `emits GROUPING_FINISHED after REGEX_FINISHED + NER_FINISHED` | `contract.test.ts` | contract | invariante |
| `indexInType unique per (document, type)` | `contract.test.ts` | contract | invariante |
| `canonicalValue ∈ aliases` | `unit.test.ts` | unit | invariante |
| `bounded similarity predicate equals full normalized comparator` | `unit.test.ts` | unit | caso 70, ADR-182: diferencial con semilla fija, umbrales en/afuera del borde, longitudes distintas, vacíos, Unicode UTF-16 y umbrales especiales |
| `common affix trimming preserves normalized comparator` | `unit.test.ts` | unit | caso 71, ADR-183: diferencial con afijos comunes y desiguales, distancia exacta, bordes flotantes, Unicode UTF-16 y ruta especial |
| `fuzzy matching preserves first eligible group and alias order` | `unit.test.ts` | unit | caso 70, ADR-182: cadena no transitiva y grupos con varios alias; comparar grupos, miembros y orden |
| `indexed candidate filter has no false negatives` | `unit.test.ts` | unit | caso 73, ADR-184: diferencial de trigramas con multiplicidad, longitudes 0–80, operaciones de edición, UTF-16, umbrales especiales y flotantes; comparar contra recorrido completo |
| `indexed lookup preserves exact pass and first eligible alias` | `unit.test.ts` | unit | caso 73: exacto gana al difuso, grupos con varios alias, cadena no transitiva, alias tardío en grupo temprano y tipos absorbidos; comparar primer `groupId`, snapshot y eventos |
| `index remains correct after edits and restore` | `edge.test.ts` | edge | caso 73: merge/split/remove, `dropOccurrences`, `reopenSession`, `previewEdit`, `restoreCheckpoint`, reclasificación y reconstrucción de `normalizedValues` |
| `indexed adversarial curve preserves fingerprints and records memory` | `tests/perf/grouping-worst-case.ts` | perf opt-in | caso 73: 250–2000 distintos + control repetido, lookup inclusivo, retraso del timer y memoria incremental; R1/R2 por arnés confidencial |
| `type correction fuzzy pass keeps the same destination` | `edge.test.ts` | edge | caso 70, ADR-182: los dos call sites comparten el predicado; no cambia ADR-085 |
| `distinct and repeated grouping curves keep fingerprints` | `tests/perf/grouping-worst-case.ts` | perf opt-in | caso 70, ADR-182: 250–2000 valores; tiempo por motor y lookup inclusivo, sin SLA absoluto como gate |
| `members.length ≥ 1` | `unit.test.ts` | unit | invariante |
| `DNI with and without dots groups together` | `unit.test.ts` | unit | caso 3 |
| `J. Pérez and Juan Pérez do not auto-merge` | `edge.test.ts` | edge | caso 4 |
| `manual merge preserves lower indexInType` | `edge.test.ts` | edge | caso 5/16 |
| `manual split creates new group with nextIndex` | `edge.test.ts` | edge | caso 6 |
| `overlap conflict detected` | `edge.test.ts` | edge | caso 7 |
| `disagree conflict resolved in favor of regex` | `edge.test.ts` | edge | caso 8 |
| `a losing occurrence that covers text beyond the winner is still grouped` | `edge.test.ts` | edge | caso 77 (ADR-214): Regex `Plate` «MAR 450» ya agrupada y llega NER `Address` «AVENIDA DEL MAR 450», que la contiene. Un `CONFLICT_DETECTED` `disagree`, resuelto con el tipo de la ganadora, y **dos** grupos vivos. Lo mismo con `overlap` (misma fuente, pierde por `confidence`) |
| `a losing occurrence contained in the winner is still discarded` | `edge.test.ts` | edge | caso 77: con la misma caja que la ganadora, y con una caja estrictamente adentro, la perdedora no forma grupo. Control de que los casos 7 y 8 no cambian |
| `a losing occurrence with one line fragment outside the winner is still grouped` | `edge.test.ts` | edge | caso 77 + ADR-107: perdedora con `fragments` en dos renglones; uno cae dentro de la ganadora y el otro no. Se agrupa. Con los dos fragmentos adentro, se descarta |
| `a losing manual occurrence is still held whether contained or not` | `edge.test.ts` | edge | caso 77 punto 1 (ADR-174): un agregado manual que pierde queda retenido con `heldManual: true` en los dos casos; no se agrupa |
| `the pair leaves the same groups whichever occurrence arrives first` | `edge.test.ts` | edge | caso 77: la pareja «MAR 450» / «AVENIDA DEL MAR 450» en los dos órdenes de llegada deja los mismos dos grupos |
| `low_confidence occurrence with an EXACT key joins the group, and still emits the conflict` | `edge.test.ts` | edge | caso 9 (ADR-116) — **reemplaza** a `low_confidence occurrence discarded`: el caso medido es el apellido que quedaba a la vista en una página de veinte |
| `low_confidence occurrence that matches only FUZZILY is still discarded` | `edge.test.ts` | edge | caso 9 (ADR-116) — la puerta floja queda cerrada |
| `an occurrence fully inside another of the same type is not recorded` | `edge.test.ts` | edge | caso 72 (ADR-117) — el caso medido: el apellido arrancado de adentro de tres nombres completos |
| `a PARTIAL overlap of the same type is still recorded` | `edge.test.ts` | edge | caso 72 (ADR-117) — el límite de la regla estricta |
| `containment of a DIFFERENT type still goes through the overlap conflict` | `edge.test.ts` | edge | caso 72 (ADR-117) — los casos 7-8 no se tocan |
| `does not treat a neighbour inside the ENVELOPE of a multi-line entity as contained` | `edge.test.ts` | edge | caso 72 (ADR-117) — ADR-107 aplicado a la contención |
| `a low_confidence occurrence does not switch on a suggested group` | `edge.test.ts` | edge | caso 9 (ADR-116) — la promoción de ADR-094 §3 no se hereda |
| **`low_confidence occurrence with no candidate group is suggested, not discarded`** | `edge.test.ts` | edge | caso 9 (ADR-094 §1) — el grupo nace apagado y marcado |
| **`does not suggest below the confidence floor, outside free-text types, or without a known given name`** | `edge.test.ts` | edge | caso 9 (ADR-094 §2) — las tres compuertas; sin ellas el panel se llena de ruido |
| **`promotes a suggested group when a confident occurrence joins it`** | `edge.test.ts` | edge | caso 9 (ADR-094 §3) — **sin este test el ADR se puede implementar dejando el producto peor que antes** |
| **`clears needsReview once the user toggles the group either way`** | `edge.test.ts` | edge | caso 9 (ADR-094 §4) — la marca es "nadie decidió todavía" |
| `ambiguous_canonical conflict emitted` | `edge.test.ts` | edge | caso 10 |
| **`case-only spelling tie does not raise ambiguous_canonical`** | `edge.test.ts` | edge | caso 10 (ADR-193 §1/§2) — "Argentina" / "argentina" no es un conflicto |
| **`mixed spelling tie offers one candidate per case-insensitive form`** | `edge.test.ts` | edge | caso 10 (ADR-193 §3) |
| `replacementMode change recalculates replacementValue` | `edge.test.ts` | edge | caso 11 |
| `type rule overrides default mode for all groups of type` | `edge.test.ts` | edge | caso 12 |
| `global rule applies to groups without more specific rule` | `edge.test.ts` | edge | caso 13 |
| `group rule wins over type rule wins over global` | `edge.test.ts` | edge | caso 14 |
| `indexInType stable after group removal` | `edge.test.ts` | edge | caso 15 |
| `user edit preserved when new ENTITY_FOUND arrives` | `edge.test.ts` | edge | caso 17 |
| `manual canonicalValue override allowed` | `edge.test.ts` | edge | caso 18 |
| `closeSession clears state` | `contract.test.ts` | contract | caso 19 |
| `throws GroupingInvalidPatchError on immutable field patch` | `edge.test.ts` | edge | invariantes |
| `throws GroupingGroupNotFoundError on missing groupId` | `edge.test.ts` | edge | – |
| `throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 20 |
| `empty document emits GROUPING_FINISHED with 0 groups` | `edge.test.ts` | edge | caso 1 |
| `single occurrence creates group with indexInType 1` | `edge.test.ts` | edge | caso 2 |
| `final indexInType deterministic regardless of event arrival order` | `contract.test.ts` | contract | invariante ADR-028 |
| `mask uses occurrence maskFormat over type fallback` | `unit.test.ts` | unit | caso 22 (ADR-029) |
| `mixed maskFormat group resolves by frequency then document order` | `edge.test.ts` | edge | caso 22 (ADR-029) |
| `canonical renumbering at finishSession emits updates and recomputes placeholders` | `edge.test.ts` | edge | caso 21 |
| `cancel between ENTITY_FOUND within 50ms` | `cancel.test.ts` | cancel | SLA |
| `snapshot of groups for text-10p.pdf stable` | `snapshot.test.ts` | snapshot | fixture |
| `duplicate ENTITY_FOUND with same identity is dropped silently` | `edge.test.ts` | edge | caso 23 (ADR-038 §3) |
| `reopenSession preserves existing groups/rules/edits` | `contract.test.ts` | contract | ADR-038 §2 |
| `dropOccurrences by source removes NER-only groups, keeps edited Regex groups` | `edge.test.ts` | edge | caso 24 (ADR-038 §5.2) |
| `dropOccurrences by pageIndices discards stale conflicts` | `edge.test.ts` | edge | caso 25 (ADR-038 §5.3) |
| `dropOccurrences with empty filter throws InvalidInputError` | `edge.test.ts` | edge | caso 25 |
| `finishSession re-run after reopenSession renumbers over union of occurrences` | `contract.test.ts` | contract | caso 26 (ADR-028 extendido) |
| `all three abbreviation levels respect their format for the 13 entity types` | `contract.test.ts` | contract | ADR-057 §1-§2 |
| `all members of a group share the same replacementValue` | `contract.test.ts` | contract | invariante ADR-012, re-asertado por ADR-057 §4 |
| `group with only wide bboxes stays at level 0 (no behaviour change)` | `unit.test.ts` | unit | ADR-057 §4 — **no-regresión**: donde no había problema, el token no cambia |
| `one narrow member lowers the level for the whole group` | `unit.test.ts` | unit | caso 27 (ADR-057 §4) |
| `group where not even level 2 fits stays at level 2 without error` | `edge.test.ts` | edge | caso 28 (ADR-057 §4) |
| `degenerate levels (DNI/CUIT/IBAN) produce expected tokens` | `edge.test.ts` | edge | caso 29 (ADR-057 §2) |
| `hand-edited replacementValue survives finishSession and level selection` | `edge.test.ts` | edge | caso 30 (ADR-057 §7) |
| `mask/synthetic/redact values unchanged by the abbreviation ladder` | `edge.test.ts` | edge | ADR-057 §6 |
| `reopenSession + finishSession with a narrower member changes the level` | `edge.test.ts` | edge | caso 31 (ADR-057 §7) |
| `unambiguously feminine/masculine name infers personGender` | `unit.test.ts` | unit | caso 32 (ADR-060 §4) |
| `"José María" → m and "María José" → f` | `unit.test.ts` | unit | caso 33 (ADR-060 §4) — protege el orden de los pasos |
| `name absent from lexicon, unisex name ("A") and initials → undetermined + neutral token` | `unit.test.ts` | unit | caso 32 (ADR-060 §4/§5) |
| `initials are never looked up: "J. Pérez" and "J.M. Pérez" against the REAL table` | `unit.test.ts` | unit | caso 32 (ADR-069 §3/§7) — el que encuentra el defecto del PR 11 |
| `"Andrea" is undetermined and "Joan" is m, against the REAL table` | `unit.test.ts` | unit | caso 32 (ADR-069 §1/§7) — el registro local manda, y `A` no se resuelve |
| `"José María"/"María José" resolve against the REAL table` | `unit.test.ts` | unit | caso 33 (ADR-069 §7) — el orden de los pasos, sobre datos reales |
| `user-set personGender survives finishSession, reopenSession, re-inference and merge` | `edge.test.ts` | edge | caso 34 (ADR-060 §4, ADR-069 §5) |
| `user-set "neutral" is not overwritten by a later inference` | `edge.test.ts` | edge | caso 34 (ADR-069 §4/§5) — sin el flag interno, este test se cae |
| `inference runs on canonicalValue change and at finishSession, never over a user choice` | `edge.test.ts` | edge | caso 37 (ADR-069 §6) |
| `personGender on a non-Person group does not alter replacementValue` | `edge.test.ts` | edge | caso 34 (ADR-060 §2) |
| `gendered groups keep the single Person indexInType sequence` | `edge.test.ts` | edge | caso 35 (ADR-060 §7) |
| `gendered labels use the same ladder, no extra branches` | `edge.test.ts` | edge | ADR-060 §3 |
| `synthetic value survives canonical renumbering at finishSession` | `edge.test.ts` | edge | caso 38 (ADR-072 §1) — **el test que define ADR-072** |
| `adding a manual entity that shifts indexInType leaves synthetic values untouched` | `edge.test.ts` | edge | caso 38 (ADR-072 §1, ADR-061) |
| `merge keeps the survivor's synthetic value; split gives the new group its own` | `edge.test.ts` | edge | caso 38 (ADR-072 §1) |
| `a rule change that triggers recomputeAllGroupModes does not move synthetic values` | `edge.test.ts` | edge | caso 38 (ADR-072 §1) |
| `Person group with personGender resolved gets a matching synthetic first name` | `unit.test.ts` | unit | caso 39 (ADR-071 §5) |
| `changing personGender in synthetic mode recomputes replacementValue and emits` | `edge.test.ts` | edge | caso 39 (ADR-071 §6) — **sin esto la feature no tiene efecto** |
| `gender inferred at finishSession repaints the token in synthetic mode` | `edge.test.ts` | edge | caso 39 (ADR-071 §6) |
| `Person group without personGender in synthetic mode is unchanged` | `edge.test.ts` | edge | caso 39 (ADR-071 §5) — no-regresión |
| `split inherits the parent's replacementMode, including a manually set one` | `edge.test.ts` | edge | caso 6 — el que cubre el vacío de spec cerrado el 2026-08-14 |
| **`two Dates differing in one character produce two groups`** | `unit.test.ts` | unit | caso 40 (ADR-073 §1) — **el test que define ADR-073**: `01/07/2026` y `07/07/2026`, el caso medido sobre la pericia |
| `one-character difference produces two groups for CUIT, Phone, CreditCard, IBAN and Email` | `unit.test.ts` | unit | caso 40 (ADR-073 §2) |
| **`"Diego Ramos" and "Diego Ram0s" still group together`** | `unit.test.ts` | unit | caso 4 — **no-regresión del texto libre**: si esto se cae, ADR-073 rompió lo que vino a proteger. Ídem `Organization` y `Address` |
| `DNI with and without dots still groups by the EXACT pass` | `unit.test.ts` | unit | caso 3 — separa "los unificó el `normalizer`" de "los unificó el difuso" |
| `Custom does not fuzzy-group` | `edge.test.ts` | edge | caso 40 (ADR-073 §1) |
| `DNI does not fuzzy-group even with similarityThreshold at 0.80` | `edge.test.ts` | edge | caso 40 — la protección deja de depender del número |
| `two groups that no longer auto-merge can still be merged by hand` | `edge.test.ts` | edge | caso 40 + caso 5 — la salida documentada tiene que estar cubierta |
| **`hand-edited replacementValue survives a finishSession that DOES change indexInType`** | `edge.test.ts` | edge | caso 41 (ADR-076 §8) — **el test que define ADR-076**, y la **corrección** del test de ADR-057 §Tests: el escenario anterior pasaba sin mover el índice, o sea sin ejercitar la condición |
| **`hand-edited replacementValue survives gender inference at finishSession`** | `edge.test.ts` | edge | caso 41 — el segundo camino (ADR-076, Contexto §3): sin este test el arreglo tapa la mitad del defecto |
| `hand-edited replacementValue survives inference in synthetic mode too` | `edge.test.ts` | edge | caso 41 — que el arreglo no quede atado a `placeholder` (ADR-071 §6) |
| `hand-edited replacementValue survives merge, split, dropOccurrences and reopenSession` | `edge.test.ts` | edge | caso 41 (ADR-076 §4) |
| `an explicit replacementMode change replaces the hand-edited value and clears the flag` | `edge.test.ts` | edge | caso 41/42 (ADR-076 §3) — y volver al modo original da el valor calculado, no el manual |
| `a rule that changes the effective mode replaces it; one that does not, leaves it` | `edge.test.ts` | edge | caso 41 (ADR-076 §4, punto 11) |
| `applyConflictResolve preserves the hand-edited value when the effective mode does not change` | `edge.test.ts` | edge | caso 41 (ADR-076 §4 punto 10, **enmendado por ADR-083 §2**: la resolución elige el tipo, así que el valor manual sobrevive salvo cambio del modo efectivo) |
| `a patch with both replacementMode and replacementValue keeps the user's value` | `edge.test.ts` | edge | caso 41 (ADR-076 §2) |
| `an empty-string replacementValue counts as a manual edit` | `edge.test.ts` | edge | caso 41 (ADR-076 §2) |
| `cambia el tipo, toma índice del tipo nuevo y recalcula el token` | `unit.test.ts` | unit | ADR-082 §2 |
| `un patch con el tipo vigente es no-op: no emite ENTITY_GROUP_UPDATED` | `unit.test.ts` | unit | ADR-082 §1 |
| `salir de Person borra personGender; volver a Person lo re-infiere` | `unit.test.ts` | unit | ADR-082 §2 paso 4 |
| `una edición manual del replacementValue sobrevive al cambio de tipo` | `unit.test.ts` | unit | ADR-082 §4 (ratifica ADR-076 §3) |
| `re-emitir la misma ocurrencia tras un cambio de tipo no duplica ni crea conflicto` | `unit.test.ts` | unit | **ADR-082 §3** — el test que corrigió la decisión: los `SessionOccurrenceRecord` conservan el tipo del **detector**, no el del grupo |
| `una ocurrencia nueva del mismo valor cae en el grupo reclasificado, sin crear uno paralelo` | `unit.test.ts` | unit | ADR-085 §1(a) — escenario B de ADR-082 |
| `un grupo recreado tras borrarse nace con el tipo corregido` | `unit.test.ts` | unit | ADR-085 §1(b) — escenario C: es lo único que `absorbedTypes` no cubre |
| `el difuso hereda la corrección en un tipo de texto libre` | `unit.test.ts` | unit | ADR-085 §3 |
| `el difuso NO hereda la corrección en un tipo estructurado (ADR-073)` | `unit.test.ts` | unit | ADR-085 §3. Los valores tienen **10 dígitos** a propósito: a distancia 1 dan 0.900, sobre el umbral 0.88. Con 8 darían 0.875 y el test pasaría por casualidad sin ejercitar el guard — verificado falseando la implementación |
| `ni absorbedTypes ni typeCorrections salen en el snapshot` | `unit.test.ts` | unit | ADR-085 §8 |
| `un cambio de tipo que borra personGender lo reporta en changes` | `unit.test.ts` | unit | ADR-082 §5 — el campo se borraba sin avisarle a la UI |
| `applyConflictResolve sin entityType aplica el default de mayor confidence` | `edge.test.ts` | edge | ADR-083 §4 — la rama que el diálogo usa al confirmar sin elegir |
| `tras un cambio de tipo, finishSession renumera sin colisiones de (type, indexInType)` | `unit.test.ts` | unit | ADR-082 §2 paso 1 + ADR-028 |
| `replacementValueUserSet is exposed in snapshots and event payloads` | `contract.test.ts` | contract | **ADR-078 §1 — invierte el test de ADR-076 §1**, que afirmaba lo contrario. El flag sale; `personGenderUserSet` sigue sin salir (ver la fila siguiente) |
| `personGenderUserSet never appears in snapshots or event payloads` | `contract.test.ts` | contract | ADR-069 §5, ratificado por ADR-078 §2: su valor asociado sí delata quién lo escribió, así que el flag se queda adentro |
| `a group starts with replacementValueUserSet false and turns true after a manual replacementValue edit` | `unit.test.ts` | unit | ADR-078 §1 |
| `re-applying the same replacementMode clears replacementValueUserSet and restores the computed value` | `unit.test.ts` | unit | ADR-078 §3 — es la acción "restaurar valor calculado" de la UI, que no necesita API nueva |
| `fragments survive from Occurrence to OccurrenceRef and reach getSnapshot` | `unit.test.ts` | unit | caso 43 (ADR-074 §1) |
| `a narrow fragment hidden by a wide envelope lowers the abbreviation level` | `unit.test.ts` | unit | caso 43 (ADR-074 §7) — sin esto la escalera mide contra 557 pt y nunca baja |
| `two user types number independently` | `unit.test.ts` | unit | caso 78 (ADR-219) |
| `user type placeholder ladder uses short labels or the automatic ones` | `unit.test.ts` | unit | caso 79 |
| `user type mask keeps separators and follows the canonical value` | `unit.test.ts` | unit | caso 80 |
| **`synthetic never reaches a user type`** | `unit.test.ts` | unit | caso 81: regla global, modo heredado y preview vacío |
| `synthetic for a user type is rejected by patch and by type rule` | `edge.test.ts` | edge | caso 81 |
| `user type groups by alphanumeric key, never fuzzy` | `unit.test.ts` | unit | caso 82 |
| `document types live in the session and survive reopen` | `unit.test.ts` | unit | caso 83. Renombrado en la v1.19.0: antes terminaba en `and restore` |
| `defineSessionType rejects a label already taken` | `edge.test.ts` | edge | caso 83: contra un base, `MUJER`, `HOMBRE`, un guardado y otro del documento |
| `reclassify and resolve conflicts to a user type` | `unit.test.ts` | unit | caso 84 |
| **`a user format beats a base format in a regex-regex conflict`** | `unit.test.ts` | unit | caso 85 (ADR-222 §3) |
| `regex-regex conflict falls back to the longer value and then the registered one` | `unit.test.ts` | unit | caso 85 |
| `formatId follows the first member of the group's own type` | `unit.test.ts` | unit | caso 86 (ADR-224 §2) |
| **`AR labels and synthetic values are unchanged with country AR`** | `contract.test.ts` | contract | caso 87: no regresión de la 1.0.2 |
| `an occurrence of an unknown user type is discarded` | `edge.test.ts` | edge | caso 88 |
| `userTypeLabel strips accents and uppercases` | `unit.test.ts` | unit | ADR-219 §2 |
| `validateUserEntityType reports each issue code` | `unit.test.ts` | unit | ADR-219 §2 |
| **`updateSessionType relabels the groups of the type and keeps id, index and mode`** | `unit.test.ts` | unit | caso 89 (ADR-225 §3) |
| `updateSessionType keeps a replacement value written by the user` | `unit.test.ts` | unit | caso 89 |
| `updateSessionType rejects a taken label and an id that is not a session type` | `edge.test.ts` | edge | caso 89: contra un base, un guardado y otro de la sesión; no muta nada |
| **`removeSessionType removes every group of the type and suppresses its values`** | `unit.test.ts` | unit | caso 90 (ADR-225 §4) |
| `removeSessionType drops type corrections and rules that target the type` | `unit.test.ts` | unit | caso 90 |
| `removeSessionType rejects an id that is not a session type` | `edge.test.ts` | edge | caso 90: uno guardado y uno desconocido |
| `removeSessionType resolves a pending held manual occurrence of the type as detected` | `unit.test.ts` | unit | caso 90 (v1.19.1): `CONFLICT_RESOLVED`, el grupo detectado intacto, y `winner: "manual"` sobre ese conflicto ya no aplica |
| **`restoreCheckpoint restores session types exactly`** | `unit.test.ts` | unit | caso 91 (ADR-225 §6): tras definir, tras editar y tras borrar |
| `updateSessionType and removeSessionType emit only existing grouping events` | `contract.test.ts` | contract | casos 89 y 90: no hay evento nuevo en el canal |
| `the ocr occurrence wins over the hidden layer one in either order` | `contract.test.ts` | contract | casos 92 y 93 (ADR-245 §4) |
| `a hidden layer occurrence without an ocr twin is kept` | `unit.test.ts` | unit | caso 94 |
| `a name in a diagonal mark survives the names under its box (ADR-270)` | `unit.test.ts` | unit | caso 106 |
| `hidden layer fusion needs half of the smaller box` | `edge.test.ts` | edge | caso 95: 49 % y 50 % |
| `a different type across the two sources is still a conflict` | `edge.test.ts` | edge | caso 96 |
| `a hidden layer member from a previous pass leaves its group when the ocr one arrives` | `edge.test.ts` | edge | caso 97 |
| `initials are built from canonicalValue: "Martina Ferreyra" gives "M.F."` | `unit.test.ts` | unit | caso 98 (ADR-251 §2) |
| `initials skip de, del, la, las, los and y, keep accents and split on hyphens` | `unit.test.ts` | unit | caso 99 |
| `a one-word name gives one initial and a value without letters falls back to placeholder` | `edge.test.ts` | edge | caso 100 |
| `persons with the same initials get " 1" and " 2" by indexInType, whatever their mode` | `unit.test.ts` | unit | caso 101 (ADR-251 §3) |
| `a new person with the same initials renumbers the other group and emits GROUP_REPLACEMENT_CHANGED` | `unit.test.ts` | unit | caso 102 |
| `initials on a non-person group by patch or type rule is rejected with GROUPING_INVALID_PATCH` | `edge.test.ts` | edge | caso 103 (ADR-251 §4) |
| `initials reaching a non-person group by global rule or retype resolves to placeholder` | `edge.test.ts` | edge | caso 104 |
| `replacementPreviews.initials is "" outside Person and equals replacementValue in initials mode` | `contract.test.ts` | contract | caso 105 (ADR-251 §1) |
| `a doubt joins the confident group whatever the arrival order` | `edge.test.ts` | edge | caso 107 (ADR-274 §1) |
| `doubts are resolved in document order, not arrival order` | `edge.test.ts` | edge | caso 107 |
| `a doubt covered by an enabled group of any type creates no suggestion and no conflict` | `edge.test.ts` | edge | caso 108 (ADR-274 §2) |
| `a doubt covered only by a disabled group is still suggested` | `edge.test.ts` | edge | caso 108 |
| `a doubt with the exact value of a confirmed group of another type joins it` | `edge.test.ts` | edge | caso 109 |
| `two doubts with the same value and different types give a single suggestion` | `edge.test.ts` | edge | caso 109 |
| `a doubt does not join a group the user disabled` | `edge.test.ts` | edge | caso 109 |
| `a lone surname is suggested only when a confirmed person carries it` | `edge.test.ts` | edge | caso 110 (ADR-274 §3) |
| `a surname-first doubt needs a comma or a name cue before it` | `unit.test.ts` | unit | caso 111 |
| `a doubtful address needs a number or an address word` | `unit.test.ts` | unit | caso 112 |
| `a generic public body is not suggested unless it names a person` | `unit.test.ts` | unit | caso 113 |
| `dropOccurrences and session copies carry the pending doubts` | `edge.test.ts` | edge | caso 114 |
| `finishing again after a reopen does not repeat resolved doubts` | `edge.test.ts` | edge | caso 115 |
| `a doubt and its hidden layer twin give a single occurrence` | `edge.test.ts` | edge | caso 116 |
| `a short confident layer occurrence does not erase a longer doubt` | `edge.test.ts` | edge | caso 116 |
| `a contained occurrence leaves its group whatever the arrival order` | `edge.test.ts` | edge | caso 117 |
| `a contained occurrence comes back when its container is dropped` | `edge.test.ts` | edge | caso 119 |
| `a hidden layer occurrence comes back when the one that replaced it is dropped` | `edge.test.ts` | edge | caso 120 |
| `a doubt comes back when the occurrence that covered it is dropped` | `edge.test.ts` | edge | caso 118 |
| `a doubt that only resembles a group of its type still joins an exact match of another type` | `edge.test.ts` | edge | ADR-274 §2.4 y §2.5 |

Fixtures: `tests/fixtures/text-10p.pdf` con entidades conocidas que generan grupos predecibles.

> **Regla de tests del léxico (ADR-069 §7)**: las tablas sintéticas armadas a mano siguen siendo válidas para probar el **orden de los pasos** de la inferencia (ADR-060 §4), donde la tabla es el fixture del algoritmo. Pero **todo enunciado sobre qué contesta el léxico** —iniciales, ambiguos, compuestos, un nombre que resuelve `f`— exige un test contra el **artefacto commiteado**, que es el único que corre en producción. La lista original de esta sección se cubría entera con léxicos de dos entradas inventados por test, y por eso el PR 11 pasó todos los gates mientras `"J. Pérez"` resolvía masculino contra la tabla real. Corolario para los docs: ningún ejemplo con nombre propio entra a un spec o a un ADR sin verificarse antes contra la fuente.

> **Filas `perf opt-in`.** Las filas cuyo archivo es un script de `tests/perf/` y cuyo tipo es `perf opt-in` describen **qué tiene que cubrir el arnés**; no son tests de Vitest ni identificadores de Playwright, así que su texto no se exige como nombre literal. Esos arneses se corren a mano (`tests/perf/README.md`), no forman parte de `pnpm test` y no son gate. Las demás filas sí son nombres exactos de test.

---

## 15. Checklist de implementación

- [ ] 1. Crear paquete `packages/anonymization-core/grouping-engine/`.
- [ ] 2. Definir `types.ts` con `GroupingEngineInput`, `GroupingEngineSnapshot` (`GroupingConfig` viene de `@anonly/shared`/Contracts.md §6; ADR-026).
- [ ] 3. Definir `errors.ts` con `GroupingInvalidPatchError`, `GroupingGroupNotFoundError`.
- [ ] 4. Implementar `grouping.engine.ts` respetando `IEngine` y la firma pública de §6.
- [ ] 5. Implementar `init` (suscribirse a `ENTITY_FOUND` en `regex` y `ner`, a `REGEX_FINISHED`/`NER_FINISHED`, a eventos de UI en `ui`).
- [ ] 6. Implementar `startSession`/`closeSession` (gestión de estado por `documentId`).
- [ ] 7. Implementar algoritmo de matching: exacto por `normalizedValue`, luego fuzzy Levenshtein normalizado con umbral `similarityThreshold`.
- [ ] 8. Implementar asignación de `indexInType` secuencial y estable (no reasigna tras eliminación).
- [ ] 8b. Implementar la renumeración canónica de `indexInType` en `finishSession` (orden documental, `ENTITY_GROUP_UPDATED` por índice cambiado, recálculo de placeholders; ADR-028, §Algoritmos).
- [ ] 9. Implementar cálculo de `canonicalValue` (alias más frecuente, en empate el más largo).
- [ ] 10. Implementar detección de conflictos (`overlap`, `disagree`, `low_confidence`, `ambiguous_canonical`).
- [ ] 11. Implementar resolución default automática de conflictos (ver §13 de `06_Pipeline.md`).
- [ ] 12. Implementar resolución de `replacementMode` por `Rule[]` en orden group > type > global > manual > default.
- [ ] 13. Implementar `applyGroupUpdate`/`Merge`/`Split`/`RuleCreated`/`Updated`/`Deleted`/`ConflictResolve`.
- [ ] 14. Implementar `getSnapshot` (copia defensiva).
- [ ] 15. Implementar `dispose` (dessuscribir todos los handlers del bus).
- [ ] 15b. Implementar `reopenSession`/`dropOccurrences` y el dedup por identidad en el handler de `ENTITY_FOUND`; hacer `finishSession` re-ejecutable sobre la unión de ocurrencias (ADR-038 §2-§4, casos 23-26).
- [ ] 15c. (Hito 10.5, PR 3 — ADR-057) Tablas de los tres niveles en `labels.ts`; reemplazar el acceso directo a `TYPE_LABEL_ES` por `resolveLabelSet(group)`; selección de nivel por peor caso de `members[].bbox` con `estimateTokenWidth` de `@anonly/shared`, enganchada en `computeReplacementValue` sin agregar disparadores nuevos. La edición manual del usuario no se toca. Casos 27-31 en §13.
- [x] 15d. (Hito 10.6, PR 11b — ADR-060) `personGender` en la resolución de `resolveLabelSet`; inferencia por secuencia de nombres de pila y luego primer token, con caída a "sin determinar" ante ausencia o ambigüedad. Sin heurística de terminación. Casos 32-35 en §13. **Hecho en el PR 11**; lo que falta de género está en 15f-15h.
- [x] 15e. (Hito 10.6, PR 11b — ADR-069 §1-§3, supersede la versión ADR-060 §9-§11 de este ítem) Script de build determinista sobre **una sola fuente**: Buenos Aires Data, recurso "Nombres Permitidos" (CC-BY-2.5-AR), que declara `F`/`M`/`A` por nombre — la `A` cae a "sin determinar". Emite un **módulo TypeScript generado** con la tabla `nombre → f | m | ambiguo` (9.788 entradas, 129 KB / 30 KB gz) que el motor **importa**: no hay carga a demanda, ni Cache Storage, ni URL configurable, ni copia a `public/`. **Saneamiento en el build**: se descartan las claves con punto o dígito (8 abreviaturas del registro), **preservando los compuestos** (`maria de la o`, `eta de las ermitas`). **Los CSV originales no entran al repo; el artefacto sí.** **Precondición que no es un detalle**: atribución CC-BY-2.5-AR visible en el producto (PR 12), más procedencia y hash auditables al estilo ADR-018 — y **retirar la atribución de UCI** al retirarse el dato.
- [x] 15f. (Hito 10.6, PR 11a — ADR-069 §4) En `shared`: `PersonGenderChoice = PersonGender | "neutral"` y `personGender?: PersonGenderChoice` en `GroupUpdateRequested.patch` (`Contracts.md` §8, `04_Event_System.md` §10). Cambio de contrato: va en su propio PR, antes del motor y antes del PR 12.
- [x] 15g. (Hito 10.6, PR 11c — ADR-069 §3/§5/§6) Guard de iniciales en `inferPersonGender` (una clave de un solo token que mida un carácter o contenga un punto no se consulta); `personGenderUserSet` interno en `InternalGroup` con su ciclo de vida (fusión incluida); `applyGroupUpdate` acepta `patch.personGender` con `"neutral"` borrando el campo, y lo ignora con `warn` fuera de `Person`; disparo de la inferencia en los dos puntos del caso 37.
- [x] 15h. (Hito 10.6, PR 11c — ADR-069 §7) Tests contra el **artefacto commiteado**, no solo contra léxicos sintéticos: iniciales, `A`, compuestos y el par `Joan`/`Andrea`. Ver la regla al pie de §14.
- [x] 15i. (Hito 10.6, PR 14a — ADR-072 §1-§3 y ADR-071 §5) En `shared`, **un solo cambio de firma**: `synthesize` pasa a recibir `SyntheticRequest` (`Contracts.md` §5), su semilla pasa de `indexInType` a `groupId`, y la tabla de nombres de pila lleva el género por entrada **conservando el orden actual** para que el caso sin género no dependa del filtro. `indexInType` sobrevive solo para `Custom` y el fallback. Cambio de contrato: va en su propio PR, antes del motor.
- [x] 15j. (Hito 10.6, PR 14b — ADR-072 §1 y ADR-071 §5/§6) En el motor: `computeReplacementValue` pasa `group.id` y `group.personGender`; las guardas de recálculo por cambio de género en `applyGroupUpdate` y en la pasada de `finishSession` se abren de `placeholder` a `placeholder | synthetic`. **La guarda de `renumberGroupsCanonically` no se toca** — ADR-072 §4 explica por qué levantarla sería el arreglo equivocado. Casos 38-39 en §13.
- [x] 15k. (Hito 10.6, PR 14b — ADR-072 §8) Los tests de estabilidad del valor sintético frente a renumeración, agregado manual, fusión, división y cambio de reglas. Es el conjunto que convierte "la semilla es estable" de afirmación en garantía; ver §14.
- [x] 15l. (Hito 10.7, PR 8 — ADR-061 §2 errata) `gender.ts` consume `normalizeForComparison` de `@anonly/shared` (`Contracts.md` §6) y borra `normalizeForLexicon`, cuyo cuerpo se promovió **verbatim** — misma secuencia NFC → minúsculas → NFD → strip de combinantes → `trim` → colapso de espacios, así que **no hay wrapper y no hay cambio de comportamiento**. Es de-dup puro: `regex-engine` necesitaba la misma normalización y `shared` es el único lugar desde el que los dos motores la alcanzan (P-2). La equivalencia la prueban los tests que ya existen, incluidos los que corren contra el **artefacto commiteado** (ítem 15h): si la normalización cambiara aunque sea en un caso, las claves del léxico dejarían de matchear y esos tests se caen. **Diferible**: no bloquea el Hito 10.7. El guard de iniciales de ADR-069 §3 (`isBlockedInitialsKey`) **no** se promueve — es una regla del léxico de género, no una normalización de texto, y no tiene otro consumidor.
- [x] 15m. (Hito 10.9, PR 2 — ADR-073 §1/§2) `FUZZY_MATCHING_TYPES = { Person, Organization, Address }` como constante del motor, y la guarda en `findMatchingGroup`: el segundo pase corre solo si `occurrence.entityType` está en el set. **No** tocar el pase exacto, ni `levenshtein.ts`, ni el default ni la semántica de `GroupingConfig.similarityThreshold` (§6), ni el dedup por identidad de ADR-038 §3. Caso 40 en §13, siete filas en §14.
- [x] 15n. (Hito 10.9, PR 15 — ADR-076 §1-§4) `replacementValueUserSet` en `InternalGroup` (interno, nunca expuesto — mismo tratamiento que `personGenderUserSet` del ítem 15g, incluido su ciclo de vida en fusión y división); se enciende en `applyGroupUpdate` cuando `patch.replacementValue !== undefined`, incluido `""`. Los **once** call sites de `computeReplacementValue` quedan decididos por la tabla de ADR-076 §4: respetan el flag `renumberGroupsCanonically`, `inferGendersOnFinish`, la rama de `personGender` de `applyGroupUpdate`, `applyGroupMerge`, el remanente de `doApplyGroupSplit` y `dropOccurrences`; lo apagan y recalculan la rama de `replacementMode` de `applyGroupUpdate` y `applyConflictResolve`; `recomputeAllGroupModes` **no necesita mirarlo** porque su `if (effectiveMode === before) continue;` ya es la condición correcta. **La guarda de modo de `renumberGroupsCanonically` no se toca** (ADR-072 §4). Casos 41-42 en §13, diez filas en §14 — una de ellas es la **corrección** del test de ADR-057 §Tests, no una fila nueva.
- [x] 15o. (Hito 10.9, PR 7 — ADR-074 §1/§7) `toOccurrenceRef` propaga `fragments` de la `Occurrence` al `OccurrenceRef`; `buildPlaceholderValue`/la selección de nivel de ADR-057 §4 evalúan el peor caso sobre `fragments ?? [bbox]` de cada member. **No** agregar disparadores de recálculo (ADR-057 §7) ni tocar `bbox`. El PR de `shared` que declara el campo (Hito 10.9 PR 4) es precondición. Caso 43 en §13, dos filas en §14.
- [x] 15p. (Hito 10.10 — ADR-082 §1-§5) `patch.type` en `GroupUpdateRequested`; `changeGroupType` con sus cinco recálculos **en el orden correcto** (índice → modo efectivo → **género** → valor), devolviendo los campos cambiados para que el caller los ponga en `ENTITY_GROUP_UPDATED.changes` — `personGender` incluido, que es el que se escapaba. Los `recordedOccurrences` **NO** siguen al grupo (§3): conservan el tipo del detector, o cada `reanalyze` produce un conflicto espurio del grupo consigo mismo. `applyConflictResolve` (ADR-083 §2) delega en el mismo método en vez de abrir un segundo camino. Casos nuevos en §13, siete filas en §14.
- [x] 15q. (Hito 10.10 — ADR-085 §1-§7) `InternalGroup.absorbedTypes` (consultado en el filtro de candidatos de `findMatchingGroup`, por ocurrencia) + `Session.typeCorrections` (consultado **solo** en `createGroup`, o sea una vez por grupo creado). `createGroup` siembra `absorbedTypes` con los dos tipos, así el mapa no se vuelve a tocar para ese valor. El guard difuso es **simétrico**: mira `occurrence.entityType` **y** el `detectorType` guardado en la corrección — una corrección sobre un valor estructurado no se hereda por parecido a un nombre. Ninguna de las dos piezas se expone. **Dónde NO se consulta** (§6, la parte que se puede hacer mal): ni en `isDuplicateIdentity`, ni en `findOverlapConflict`, ni en `recordOccurrence`. Cinco filas en §14.
- [x] 15r. (Hito 12.5 — ADR-170) `replacementPreviews` calculado con `computeReplacementValue` por modo, ignorando `replacementValueUserSet`, antes de toda emisión de `ENTITY_GROUP_CREATED`/`ENTITY_GROUP_UPDATED` (con `"replacementPreviews"` en `changes` cuando cambió). `previewEdit` como simulacro sobre una copia de la sesión con la emisión desactivada, reusando `applyGroupUpdate`/`applyGroupMerge`/`applyGroupSplit`. Casos 46-47, siete filas en §14.
- [x] 15s. (Hito 12.5 — ADR-171) `applyGroupRemove` (escucha `GROUP_REMOVE_REQUESTED` en el canal `ui`), `Session.removedValues` interno y fuera del snapshot, paso 0 de Matching para toda fuente, `liftRemoval` público para el Orchestrator. Casos 48-50, siete filas en §14.
- [x] 15t. (Hito 12.5 — ADR-172; **reabierto por la errata del caso 53**) `createCheckpoint`/`restoreCheckpoint`/`discardCheckpoints` con copia estructural de la sesión (misma función de copia que `previewEdit`), límite `MAX_EDIT_CHECKPOINTS`, descarte en `closeSession` (**no** en `reopenSession`), restauración que emite solo la diferencia. Casos 51-53, cinco filas en §14.
- [x] 15u. (Hito 12.5 — ADR-173) Rechazos de `applyGroupMerge` (tipos distintos, mismo grupo) y `applyGroupSplit` (vacío, ajeno, todos) con `GroupingInvalidPatchError` sin mutar; `previewEdit` los hereda. Casos 54-55, tres filas en §14.
- [x] 15v. (Hito 12.5 — ADR-174) Ocurrencia manual perdedora retenida en el conflicto (`heldManual`), resolución con `winner`, retención incluida en los puntos de restauración. Casos 56-58, cuatro filas en §14.
- [x] 15w. (Hito 12.5 — ADR-175) Invariante de `heldManual`: la retenida se oculta sola si su detección desaparece (`applyGroupRemove`, `dropOccurrences` por fuente), sale con su página en `dropOccurrences` por páginas sin dejar identidad, `liftRemoval` olvida la supresión de un `"detected"`; un solo `warn` al rechazar `winner`. Casos 59-62, seis filas en §14.
- [x] 15x. (Hito 12.5 — ADR-176 §2-§4) La fusión y la división reapuntan los conflictos sin resolver; `manualOutcome` con su anotación por sesión; `liftRemoval` olvida toda supresión del valor. Caso 61 ampliado, casos 63-64, cinco filas en §14.
- [x] 15y. (Hito 12.5 — ADR-177) Solo un registro vivo (`session.groups.has(rec.groupId)`) participa en `findContainingRecord` y `findOverlapConflict`; el dedup por identidad no cambia; `liftRemoval` borra todo registro no vivo del valor. Casos 24, 48 y 61 ampliados, 64 corregido, 65-66 nuevos, cuatro filas en §14 y el test del caso 61 cruza una eliminación con un agregado posterior superpuesto.
- [x] 15z. (Hito 12.5 — ADR-178) `Session.containedManualOccurrences` interno (contenedor → ocurrencias manuales contenidas): se llena en la rama de contención de `processOccurrence` solo para `source: Manual`, sin duplicar; se re-procesa por `processOccurrence` cuando el contenedor deja de estar vivo (`applyGroupRemove`, `dropOccurrences` que no alcanza a la guardada) y se descarta con él si el filtro la alcanza; entra en los puntos de restauración, sobrevive a `reopenSession`, muere en `closeSession`, fuera del snapshot. Casos 67-68, cuatro filas en §14. Caso 69 y su fila por O6-1 de la revisión 6.
- [x] 15aa. (Hito 11, ADR-182) Agregar predicado de distancia acotada en `levenshtein.ts` sin alterar `levenshteinNormalized`; usarlo en los dos pases difusos de `grouping.engine.ts`. Preservar orden y primera coincidencia. Añadir diferencial del caso 70, tests de grupo/corrección y repetir el banco opt-in más R1/R2. Si la curva sigue bloqueando varios segundos, informar el límite antes de proponer un índice.
- [x] 15ab. (Hito 11, ADR-183) Recortar prefijo/sufijo comunes dentro del predicado acotado, con radio y denominador originales; mantener rutas especiales y primera coincidencia. Añadir diferencial del caso 71 y repetir banco del motor más R1/R2, con huellas exactas y tiempo residual declarado.
- [x] 15ac. (Hito 11, ADR-184) Implementar en `grouping-engine` el índice interno por sesión para exactos y candidatos difusos, con cota de trigramas, recorrido completo cuando la poda no es segura, orden de primera coincidencia y mantenimiento/invalidez en todas las mutaciones del caso 73. Añadir las cuatro filas de §14; ejecutar gates scoped y medir antes/después en el banco opt-in y R1/R2. Informar paridad, memoria, tiempo y bloqueo residual antes de conservar el cambio. Evidencia macOS en `roadmap/mediciones/grouping/Agrupacion_Difusa_Medicion.md`; Windows nativo pendiente.
- [x] 15ad. (Hito 11, ADR-191) Recalcular `replacementValue` en `addOccurrenceToGroup` para `placeholder` sin valor manual, emitiendo por `emitReplacementChangeIfNeeded`; `id` reservado por sesión para el grupo nuevo de un split, copiado por el simulacro y por los checkpoints; diferencia de conflictos de `restoreCheckpoint` por `groupId`, `candidates`, `resolved`, `resolvedType` y `heldManual`. Casos 74-76.
- [x] 15ae. (1.0.x, Confianza — **ADR-214**) En la rama de conflicto de `processOccurrence`, una perdedora que no es manual se descarta solo si `fragmentsContain(ganadora, perdedora)`; si no, sigue a `groupOccurrence` después de emitir el conflicto. Sin cambios en `findOverlapConflict`, en `conflictWinnerIsNew`, en la retención de manuales ni en el evento. Caso 77 y los cinco tests de §14 con sus nombres exactos. Cobertura del módulo ≥ 85 %.
- [x] 15af. (1.1, frente F3 — **ADR-219**) **Tipos propios.**
    - `resolveLabelSet` con la escalera de la definición.
    - `maskByCharacters` para `mask`.
    - `synthetic` resuelto como `placeholder` en `resolveMode`, y rechazado por patch o por regla de tipo.
    - Pase exacto por `alphanumericKey`.
    - `defineSessionType`/`getSessionTypes`. Los tipos de la sesión van dentro de los puntos de restauración (ítem 15aj; la v1.18.0 decía «fuera»).
    - `userTypeLabel` y `validateUserEntityType` exportadas.
    - Casos 78 a 84 y 88.
- [x] 15ag. (1.1, F3 — **ADR-221** §3 y §4) **País.** Tabla de etiquetas elegida por `detection.country` (solo `AR` en la 1.1) y `country` en cada `SyntheticRequest`. Caso 87.
- [x] 15ah. (1.1, F3 — **ADR-222** §3) **Desempate.** Dos ocurrencias de Regex en `conflictWinnerIsNew`, y `formatId` en los candidatos. Caso 85.
- [x] 15ai. (1.1, F3 — **ADR-224** §2) **Formato del grupo.** `formatId` del grupo, recalculado en cada cambio de miembros o de tipo; `toOccurrenceRef` propaga `formatId`. Caso 86.
- [x] 15aj. (1.1, frente F3 — **ADR-225**) **Editar y borrar un tipo de la sesión.**
    - `updateSessionType`: validar sin compararse contra sí mismo, recalcular `replacementPreviews` y, si corresponde, `replacementValue`, y emitir por `emitReplacementChangeIfNeeded`.
    - `removeSessionType`: `applyGroupRemove` por cada grupo del tipo, resolver como `winner: "detected"` cada conflicto `heldManual` sin resolver cuya retenida es de ese tipo, y después descartar la definición, sus `typeCorrections` y sus reglas (v1.19.1).
    - `validateUserEntityType`: `MUJER` y `HOMBRE` cuentan como etiquetas de tipo base (v1.19.1).
    - Las definiciones de la sesión dentro de la copia de `createCheckpoint` y de la restauración de `restoreCheckpoint`.
    - Casos 89 a 91.
- [x] 15ak. (1.2 — **ADR-245 §4**) Fusión de las dos fuentes en `finishSession` (§6), con `HIDDEN_LAYER_FUSION_MIN_OVERLAP` de `@anonly/shared`; las guardadas en la sesión entran a `dropOccurrences` y a los puntos de restauración como el resto de la sesión. Casos 92-97 y sus filas de §14.
- [x] 15al. (1.2 — **ADR-251**) `ReplacementMode.Initials`: `buildInitials`, el número por choque entre todos los grupos `Person`, el recálculo en cada mutación que cambia el conjunto de personas, `replacementPreviews.initials`, la resolución a `placeholder` fuera de `Person` y el rechazo con `GROUPING_INVALID_PATCH`. Casos 98 a 105.
- [x] 15am. Guardar las dudas y decidirlas en `finishSession`, con las formas de `src/suggestions.ts` (ADR-274).
- [ ] 16. Escribir `contract.test.ts` con todos los tests contractuales.
- [ ] 17. Escribir `unit.test.ts` con cobertura ≥ 85%.
- [ ] 18. Escribir `edge.test.ts` con todos los casos límite.
- [ ] 19. Escribir `snapshot.test.ts` con grupos de `text-10p.pdf`.
- [ ] 20. Ejecutar `pnpm lint && pnpm typecheck && pnpm test` verde.
- [ ] 21. Verificar `index.ts` exporta solo `GroupingEngine`, tipos, errores.
- [ ] 22. Verificar imports sin dependencias prohibidas.

---

## Algoritmos clave (resumen)

### Matching

**Implementación de las dos búsquedas (ADR-184)**: el pseudocódigo siguiente
define la **prioridad semántica**, no obliga a visitar todos los candidatos.
`findMatchingGroup` consulta primero el mapa exacto del índice por sesión. Solo
si falla, reúne por longitud las entradas que pasan la condición necesaria de
trigramas del caso 73, las ordena por grupo/alias como el recorrido escrito
abajo y confirma cada una con `levenshteinNormalizedAtLeast`. Un bucket sin
poda segura se recorre completo. El índice se mantiene o invalida en los
puntos del caso 73; nunca altera el pase de `typeCorrections`.

```text
para cada Occurrence entrante:
  // 0. supresión (ADR-171 §3) — después del dedup por identidad, antes del
  //    matching, para TODA fuente (incluida Manual): un valor que el usuario
  //    eliminó se registra (para el dedup) y se descarta sin agrupar.
  //    Clave exacta normalizada, sin tipo y sin pase difuso.
  if occurrence.normalizedValue in session.removedValues:
    registrar identidad, return
  // candidatos = grupos del mismo entityType, MÁS los que absorbieron ese
  // tipo por una reclasificación del usuario (ADR-085 §1a)
  candidatos = grupos g donde g.type == occurrence.entityType
                            or occurrence.entityType in g.absorbedTypes
  // 1. match exacto — todos los tipos. Para un tipo propio compara
  //    alphanumericKey de los dos lados (ADR-219 §4)
  for g in candidatos:
    if g.aliases contiene occurrence.normalizedValue:
      agregar a g, return
  // 2. match fuzzy — SOLO Person, Organization y Address (ADR-073 §1)
  if occurrence.entityType in FUZZY_MATCHING_TYPES:
    for g in candidatos:
      for alias in g.aliases:
        sim = levenshteinNormalized(occurrence.normalizedValue, alias)
        if sim >= GROUPING_SIMILARITY_THRESHOLD:
          agregar a g como nuevo alias si value difiere, return
  // 3. crear grupo nuevo — el ÚNICO punto donde se consulta la memoria de
  //    reclasificación por documento (ADR-085 §1b/§2)
  tipoEfectivo = session.typeCorrections[occurrence.normalizedValue]
                 // y, solo si occurrence.entityType in FUZZY_MATCHING_TYPES,
                 // un pase difuso sobre las claves del mapa (ADR-085 §3)
                 ?? occurrence.entityType
  crear grupo con type = tipoEfectivo,
                  indexInType = nextIndex(tipoEfectivo),
                  absorbedTypes = { occurrence.entityType, tipoEfectivo }
```

**Memoria de reclasificación (ADR-085)**. Cuando el usuario corrige el tipo de un grupo ("Cambiar categoría" de ADR-082, o elegir el tipo al resolver un conflicto de ADR-083), el motor lo recuerda **por documento y en RAM** con dos piezas de bookkeeping interno, ninguna expuesta:

| Pieza | Dónde vive | Cuándo se consulta | Qué cubre |
|---|---|---|---|
| `InternalGroup.absorbedTypes` | el grupo | filtro de candidatos, **por ocurrencia** (barato: un `Set.has` con cortocircuito) | una ocurrencia **nueva** del mismo valor cae en el grupo corregido en vez de crear uno paralelo |
| `Session.typeCorrections` | la sesión | **solo** en "crear grupo nuevo", o sea una vez por grupo | un grupo borrado por `dropOccurrences` —lo que ocurre al **apagar NER**— se recrea con el tipo corregido |

El guard difuso del mapa es el **mismo** `FUZZY_MATCHING_TYPES` de arriba y se evalúa sobre `occurrence.entityType` (lo que emite el detector), no sobre el tipo destino: el riesgo que ADR-073 identificó vive en el **valor** que se compara.

**Dónde NO se consulta, y es la parte que se puede hacer mal**: ni en el dedup por identidad, ni en `findOverlapConflict`, ni al registrar la ocurrencia. Ahí el `entityType` es la **huella del detector** (ADR-082 §3) y tiene que seguir siendo la cruda. Sobrescribir el tipo de la ocurrencia al entrar —antes del dedup— hace que la ocurrencia re-emitida en un `reanalyze` no matchee su propio registro, entre como nueva, y genere un **conflicto espurio del grupo consigo mismo**. Ver ADR-085 §6.

`FUZZY_MATCHING_TYPES = { Person, Organization, Address }` es una **lista cerrada y explícita**, no una regla derivada (ADR-073 §1): una condición del estilo "los que no tienen `checksum`" volvería a atar el comportamiento a una propiedad que puede cambiar por otra razón, y movería un tipo de un lado al otro en silencio. Son los tres tipos que emite NER, y los únicos donde una diferencia de un carácter puede ser ruido del canal —un OCR que lee `"Diego Ram0s"`— en vez de dato. `Custom` queda **afuera**: su valor lo define un patrón del usuario y el motor no tiene base para decidir si un carácter de diferencia es un typo o un identificador distinto. Los **tipos propios** también quedan afuera, por la misma razón (ADR-219 §4): la lista es cerrada y no los nombra.

### Levenshtein normalizado

```text
levenshteinNormalized(a, b) = 1 - levenshtein(a, b) / max(a.length, b.length)
```

Para strings vacíos: si ambos vacíos, sim = 1.0; si uno vacío, sim = 0.0.

### `canonicalValue`

```text
frequency(alias) = count de members con normalizedValue == alias
canonicalValue = argmax_frequency(alias); en empate, argmax_length(alias)
```

### `indexInType`

```text
// Fase incremental (durante la sesión) — índices PROVISIONALES (ADR-028):
nextIndex(type) = (max indexInType entre grupos del tipo) + 1
si no hay grupos del tipo, nextIndex = 1

// Renumeración canónica (una sola vez, en finishSession, antes de GROUPING_FINISHED):
para cada entityType:
  firstPos(g) = min sobre g.members de (pageIndex, bbox.y, bbox.x)  // lexicográfico
  ordenar grupos por firstPos asc; empate: normalizedValue asc
  asignar indexInType = 1..N contiguo
  por cada grupo cuyo índice cambió:
    emitir ENTITY_GROUP_UPDATED (changes incluye "indexInType")
    si mode = placeholder: recalcular replacementValue, emitir GROUP_REPLACEMENT_CHANGED

// Después de la renumeración (estabilidad, sin cambios):
tras eliminar grupo: el índice se saltea (no se reasigna)
tras fusionar A en B: B conserva min(A.index, B.index); A se elimina
tras dividir: el grupo nuevo recibe nextIndex(type)

// Invariante (ADR-028): mismo conjunto de Occurrence ⇒ mismos índices finales,
// sin importar el orden de llegada de los ENTITY_FOUND.
```

### Resolución de modo

```text
function resolveMode(group, rules):
  rules_group = rules.filter(r => r.scope == "group" && r.target.groupId == group.id && r.enabled)
  if rules_group.length > 0: return rules_group.sort(by priority desc)[0].mode
  rules_type = rules.filter(r => r.scope == "type" && r.target.entityType == group.type && r.enabled)
  if rules_type.length > 0: return rules_type.sort(by priority desc)[0].mode
  rules_global = rules.filter(r => r.scope == "global" && r.enabled)
  if rules_global.length > 0: return rules_global.sort(by priority desc)[0].mode
  if group.replacementMode != default: return group.replacementMode  // editado manualmente
  return ReplacementMode.Placeholder

// ADR-219 §3, después de resolver:
if isUserEntityType(group.type) && modo == Synthetic: modo = Placeholder
// ADR-251 §4, después de resolver:
if group.type != Person && modo == Initials: modo = Placeholder
```

**Tipos propios** (ADR-219 §3): un `synthetic` llega a un tipo propio por una regla `global` o por el modo heredado al reclasificar, y se resuelve como `placeholder`. Una regla de `scope: type` con `synthetic` sobre un tipo propio no se acepta, y un patch con ese modo tampoco: los dos se rechazan con `GROUPING_INVALID_PATCH`.

**Iniciales fuera de `Person`** (ADR-251 §4), con la misma forma: un `initials` que llega a otro tipo por una regla `global` o por el modo heredado al reclasificar se resuelve como `placeholder`. Un patch con `initials` sobre un grupo que no es `Person`, o una regla de `scope: type` con `initials` sobre otro tipo, se rechazan con `GROUPING_INVALID_PATCH`.

### `replacementValue` por modo

| Modo | replacementValue |
|---|---|
| `placeholder` | `[<LABEL> <NN>]` con `NN = pad2(indexInType)`, en uno de **tres niveles de abreviatura** elegidos por grupo (ADR-057; ver el bloque siguiente). Para un tipo propio, la escalera de su definición |
| `mask` | resolución por grupo (ADR-029): si algún member lleva `Occurrence.maskFormat`, el más frecuente entre los que lo llevan (empate → el del member con primera aparición documental, mismo orden que ADR-028); si ninguno, fallback `MASK_FORMAT_BY_TYPE[type]` (ADR-012; `Plate` → `XX XXX XX` Mercosur). Para un tipo propio, `maskByCharacters(canonicalValue)`, sin mirar `maskFormat` (ADR-219 §3) |
| `synthetic` | `synthesize({ type, groupId, seed, indexInType, personGender })` — determinista por **la identidad del grupo**, no por su número (ADR-072 §1); sobre `Person` con género resuelto, el pool de nombres de pila se filtra por ese género (ADR-071 §5). Con `country: detection.country` (ADR-221 §4). Un tipo propio nunca llega acá; su `replacementPreviews.synthetic` es `""` |
| `redact` | `""` |
| `initials` | `buildInitials(canonicalValue)`, con el número de §«Iniciales (ADR-251)» si otra persona da las mismas. Solo `Person`; en otro tipo nunca llega acá (§«Resolución de modo») y su `replacementPreviews.initials` es `""` |

El sintetizador está en `shared/synthesizer.ts`, exportado desde `@anonly/shared` y declarado en `Contracts.md` §5-§6. **Su único caller es este motor** (`computeReplacementValue`): la versión previa de esta línea decía "delegado a `shared` **o** `export-engine`", y `export-engine` nunca lo usó — corregido por ADR-072 §2.

**Qué hace estable al valor sintético** (ADR-072 §1): la semilla es `EntityGroup.id`, un UUID asignado al crear el grupo y estable de por vida. Consecuencias que no hay que programar, salen de la elección de semilla:

- renumerar en `finishSession` (ADR-028), agregar una entidad a mano (ADR-061) o cambiar una regla **no mueven ningún valor sintético**;
- una **fusión** conserva el valor del grupo que sobrevive, porque conserva su `id`;
- una **división** le da un valor propio al grupo nuevo, que es lo correcto: es otra entidad.

`indexInType` sigue siendo entrada, pero **solo lo leen los tipos cuyo valor lo interpola** — `Custom` (`custom-3`) y el fallback. Ésos siguen dependiendo del número, con la contracara de que un `Custom` renumerado en modo `synthetic` conserva el valor viejo (ADR-072 §3, anotado en `roadmap/Future_Ideas.md`).

**El género no entra a la semilla** (ADR-071 §5): solo elige el array del que sortea `pick`. Por eso un grupo sin género resuelto produce **el mismo valor** que produciría sin el campo, y ningún tipo distinto de `Person` se entera.

### Iniciales (ADR-251)

**`buildInitials(canonicalValue)`** es una función pura del motor (ADR-251 §2):

1. El valor en NFC se parte en palabras; separan el espacio y el guion.
2. Una palabra sin ninguna letra se descarta.
3. Se saltean `de`, `del`, `la`, `las`, `los` e `y`, sin distinguir mayúsculas. Si no queda ninguna palabra, se usan todas.
4. Cada palabra da su primera letra con `toLocaleUpperCase("es")`, con su tilde, y un punto. Sin espacios: `M.F.`.
5. Si no queda ninguna letra, devuelve `""`, y el valor del grupo es el de `placeholder`.

**El choque** (ADR-251 §3): si dos o más grupos `Person` dan las mismas iniciales, cada uno suma `" "` y su posición entre ellos, de 1 en adelante, en orden de `indexInType`: `M.F. 1`, `M.F. 2`. Cuentan **todos** los grupos `Person` de la sesión, habilitados o no y en cualquier modo, para que el valor de un grupo no dependa del modo de otro.

**Cuándo se recalcula**: en cada mutación que cambia el conjunto de grupos `Person`, o el `canonicalValue` o el `indexInType` de alguno:

- crear, eliminar, fusionar, dividir o reclasificar un grupo;
- cambiar un `canonicalValue`;
- la renumeración de `finishSession` (ADR-028).

`restoreCheckpoint` devuelve los valores guardados, que ya cumplen esta regla.

Se recalcula `replacementPreviews.initials` de todos los grupos `Person`. Los que están en `initials` y tienen `replacementValueUserSet === false` toman el valor nuevo y lo emiten con `ENTITY_GROUP_UPDATED` y `GROUP_REPLACEMENT_CHANGED`, como en la renumeración de `placeholder`. Un valor escrito a mano no se toca (ADR-076).

### Vistas previas (ADR-170)

**`replacementPreviews`** (ADR-170 §1) se calcula con la **misma** `computeReplacementValue` de la tabla
de arriba, una vez por modo (`placeholder`, `mask`, `synthetic`, `initials`; ADR-251), sobre el estado actual del grupo
e **ignorando `replacementValueUserSet`** —cambiar el modo recalcula y apaga el flag (ADR-076 §3), así
que el valor calculado es lo que el usuario vería—. `placeholderLadder` son los tokens de los tres
niveles de la escalera para ese grupo, sin repetidos, del más largo al más corto. Se recalcula antes de
**toda** emisión de `ENTITY_GROUP_CREATED`/`ENTITY_GROUP_UPDATED` (cualquier cambio de tipo, índice,
género, members, nivel de escalera o `maskFormat` puede moverlo), y `changes` incluye
`"replacementPreviews"` cuando cambió. No depende de las reglas: describe cada modo, no el vigente.

**`previewEdit`** (ADR-170 §2) clona la sesión (grupos, registros de ocurrencias, reglas, correcciones
de tipo y supresiones de ADR-171), aplica la operación con los mismos `applyGroupUpdate` /
`applyGroupMerge` / `applyGroupSplit` con la emisión **desactivada**, y devuelve los grupos tocados
como `EditPreviewGroup`. Fusión múltiple: `source → targetGroupIds[0]` y después cada
`targetGroupIds[i] → targetGroupIds[0]`. Nunca toca la sesión real.

### Escalera de abreviaturas del `placeholder` (ADR-057)

Tres niveles, por longitud decreciente. El nivel 2 además colapsa el separador (espacio → guion):

```
nivel 0:  [<LABEL> <NN>]     [PERSONA 01]
nivel 1:  [<ABREV> <NN>]     [PERS 01]
nivel 2:  [<CORTO>-<NN>]     [PRS-01]
```

Tabla canónica por `EntityType` — ratifica y completa ADR-012 §"Formato para `placeholder`", que solo daba 4 ejemplos de los 13 tipos (la ambigüedad que `labels.ts` arrastraba documentada desde su implementación queda cerrada acá):

| `EntityType` | Nivel 0 | Nivel 1 | Nivel 2 |
|---|---|---|---|
| `Person` | `PERSONA` | `PERS` | `PRS` |
| `Organization` | `ORGANIZACION` | `ORGA` | `ORG` |
| `Address` | `DIRECCION` | `DIRE` | `DIR` |
| `DNI` | `DNI` | `DNI` | `DNI` |
| `CUIT` | `CUIT` | `CUIT` | `CUIT` |
| `Phone` | `TELEFONO` | `TELE` | `TEL` |
| `Email` | `EMAIL` | `MAIL` | `EML` |
| `IBAN` | `IBAN` | `IBAN` | `IBAN` |
| `CreditCard` | `TARJETA` | `TARJ` | `TRJ` |
| `Date` | `FECHA` | `FECH` | `FEC` |
| `License` | `MATRICULA` | `MATR` | `MAT` |
| `Plate` | `PATENTE` | `PATE` | `PAT` |
| `Custom` | `CUSTOM` | `CUST` | `CST` |
| `Person` + `personGender: "f"` (ADR-060 §3) | `MUJER` | `MUJER` | `MUJ` |
| `Person` + `personGender: "m"` (ADR-060 §3) | `HOMBRE` | `HOMB` | `HOM` |

**Por país** (ADR-221 §3): esta tabla es la de `AR`, y `resolveLabelSet` la elige por `detection.country`. En la 1.1 es la única; las de Chile y Uruguay llegan con sus catálogos, junto con los demás países (sin versión, ADR-237).

**Tipos propios** (ADR-219 §2): `resolveLabelSet` busca la definición entre los tipos guardados y los de la sesión, y arma la escalera así:

| Nivel | Valor |
|---|---|
| 0 | `userTypeLabel(name)`: «Historia clínica» → `HISTORIA CLINICA` |
| 1 | `shortLabels.level1` si existe; si no, las primeras 4 letras o dígitos del nivel 0, sin espacios: `HIST` |
| 2 | `shortLabels.level2` si existe; si no, las primeras 3: `HIS` |

- Las versiones cortas escritas a mano se pasan a mayúsculas y sin tildes, como el nivel 0.
- Si el nivel 0 tiene menos de 4 o de 3 letras y dígitos, el nivel automático es el nivel 0 entero (`CBU`, `CBU`, `CBU`), y la selección saltea los niveles repetidos, como con `DNI`.

**Las columnas repetidas son correctas, no un descuido.** Para `DNI`, `CUIT` e `IBAN` el label ya es una sigla y acortarla más produce tokens ilegibles a cambio de un carácter; para `MUJER` pasa lo mismo con el nivel 1. La selección elige el primero que entra, así que los niveles degenerados se saltean solos, sin ninguna rama especial.

**Selección del nivel** (ADR-057 §4):

```
nivelElegido(group) =
  el primer nivel L ∈ [0, 1, 2] tal que, para TODOS los rectángulos R de
  TODOS los members del grupo — donde los rectángulos de un member son
  `member.fragments ?? [member.bbox]` (ADR-074 §7) —,
  estimateTokenWidth(len(tokenDeNivel_L), R.height) ≤ R.width;
  si ninguno cumple, nivel 2.
```

Reglas que la gobiernan:

- **Se mide por rectángulo pintable, no por ocurrencia** (ADR-074 §7). Un member que cruza un salto de línea lleva `fragments`, y su `bbox` es una envolvente que puede tener el ancho de la página: medir contra ella deja al grupo en nivel 0 aunque su ocurrencia real sea angosta. Se miden **todos** los fragmentos y no solo el que va a llevar el token (el más ancho, ADR-074 §5), porque el nivel es uno solo para todo el grupo y sus members mezclan ocurrencias de una y de varias líneas — es una estimación conservadora, que es lo que esta escalera es.
- **Se elige por el peor caso y se aplica a todo el grupo.** Un grupo con 40 apariciones holgadas y una apretada baja de nivel entero. La alternativa —abreviar por ocurrencia— rompe el invariante de ADR-012 (todas las `Replacement` de un grupo comparten valor) y, peor, haría que el mismo dato apareciera con dos nombres distintos en el mismo documento.
- **`<NN>` no se abrevia nunca.** Es lo único que distingue dos entidades del mismo tipo.
- **El nivel 2 no garantiza que entre.** Si ni `[PRS-01]` cabe, el grupo se queda en nivel 2; quien resuelve es el render (ADR-058 §1, shrink-to-fit con `measureText` real). Esta escalera es una **optimización**, no la garantía.
- **Es una estimación, y no puede ser otra cosa**: este motor no tiene canvas ni debe tenerlo. `estimateTokenWidth` y sus constantes viven en `@anonly/shared` (`Contracts.md` §6) y las comparten Grouping y Render sin duplicarlas (P-1 impide que un motor importe a otro; los dos pueden importar `shared`).
- **Invariante a la escala**: el criterio compara dos magnitudes del mismo bbox, así que el nivel elegido no depende del zoom al que se renderice después.
- **Se recalcula donde ya se recalculaba `replacementValue`**, incluida la renumeración canónica de `finishSession` (ADR-028), **y además cuando una ocurrencia entra a un grupo existente** (ADR-191 §1, enmienda de ADR-057): por detección, reanálisis o agregado manual, si el grupo está en `placeholder` y `replacementValueUserSet === false`. Una caja angosta que entra baja el nivel de todo el grupo en ese momento, y el cambio sale por `GROUP_REPLACEMENT_CHANGED` como cualquier otro. Sin esto, `replacementPreviews.placeholder` (que siempre mira todos los miembros) y el valor vigente divergen, contra el caso 46. Fusión, división y `dropOccurrences` ya recalculaban.
- **La edición manual gana siempre**: un `replacementValue` escrito por el usuario (caso 17) no lo toca la escalera, ni en ese momento ni en un `finishSession` posterior — **ni siquiera si el `indexInType` del grupo cambia en la renumeración**. Eso lo garantiza `replacementValueUserSet` desde ADR-076; hasta entonces la promesa estaba escrita acá y en ADR-057 §7 y el motor la cumplía **por accidente**, gracias a una guarda de ADR-028 que existe para otra cosa. La precedencia completa —qué la respeta, qué la reemplaza y cómo se vuelve al valor automático— está en los casos 41-42.
- **`mask`, `synthetic`, `redact` e `initials` no participan** (ADR-057 §6, ADR-251 §7): el formato de `mask` *es* la información que transmite, un `synthetic` abreviado deja de ser plausible, `redact` no tiene texto y las iniciales ya son cortas.

**La resolución del label es por grupo, no por tipo** (ADR-057 §3). El acceso directo a `TYPE_LABEL_ES` se reemplaza por `resolveLabelSet(group)`, que hoy es un lookup por `group.type` y desde ADR-060 considera además `personGender`. La indirección existe para eso: sin ella, el género obligaría a reescribir la escalera entera.

### Desempate entre dos ocurrencias de Regex (ADR-222 §3)

```text
conflictWinnerIsNew(nueva, registrada):
  // reglas de siempre: mayor confidence; en empate entre Regex y otra fuente, Regex
  si las dos son source Regex:
    si nueva.formatOrigin != registrada.formatOrigin: gana la de "user"
    si no, si los largos de value difieren: gana la más larga
    si no: gana la registrada
```

**El conflicto nace resuelto**, con razón `Overlap`, el tipo de la ganadora en `resolvedType` y los dos candidatos con su `formatId`. ADR-214 (caso 77) no cambia: la perdedora que cubre texto que la ganadora no cubre no se descarta.

Solo llegan acá dos ocurrencias de Regex cuando una es propia, porque `regex-engine` resuelve entre los formatos base (`Regex_Engine.md` §6, ADR-222 §5).

### `formatId` del grupo (ADR-224 §2)

```text
formatId(g) = el formatId del primer member, en orden documental (pageIndex, bbox.y, bbox.x),
              cuyo registro de ocurrencia tiene formatId y cuyo entityType del detector == g.type
              ausente si ningún member cumple
```

**El tipo que cuenta es el del detector**, que es el que conserva el `SessionOccurrenceRecord` (ADR-082 §3). Por eso un grupo reclasificado a otro tipo pierde el subnivel, y uno que vuelve a su tipo lo recupera.

**Cuándo se recalcula:** donde cambian los `members` o el `type` del grupo, o sea al crear el grupo, al entrar una ocurrencia, al fusionar, al dividir, en `dropOccurrences`, al reclasificar y en `restoreCheckpoint`. Cuando cambia, entra en los `changes` de `ENTITY_GROUP_UPDATED`.

**De dónde sale:** `toOccurrenceRef` copia `Occurrence.formatId` al `OccurrenceRef`, con propagación explícita, como `fragments` (`03_Data_Model.md` §8).

---

## Referencias

- `architecture/06_Pipeline.md` §8, §9 (etapas 6 y 7)
- `architecture/03_Data_Model.md` §9 (EntityGroup), §13 (Rule), §15 (Conflict)
- `architecture/04_Event_System.md` §6, §10
- `adr/ADR-011-Grouping-First.md`
- `adr/ADR-012-Replacement-Modes.md`
- `adr/ADR-008-Immutability.md`
- `adr/ADR-028-IndexInType-Renumeracion-Canonica.md` (renumeración canónica, extendida a re-análisis)
- `adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md` (`reopenSession`/`dropOccurrences`/dedup, decisiones de la v1.1.0)
- `core/Orchestrator.md` §2, §6, §13.18-§13.22 (`reanalyze`, quién invoca estos métodos)
