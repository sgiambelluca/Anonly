<!-- CONTEXT: scope=componentes-ui | dependencias=adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,ui/React_Client.md,ui/UX_Guidelines.md,adr/ADR-225-Un-Tipo-Del-Documento-Se-Edita-Se-Borra-Y-Se-Guarda.md,adr/ADR-226-El-Formato-Se-Nombra-Solo-Cuando-Es-Del-Usuario.md,adr/ADR-227-Los-Formatos-De-Deteccion-Se-Abren-Desde-Inicio-Y-Se-Guardan-A-Pedido.md,adr/ADR-228-El-Generador-Se-Arma-Con-Piezas-Que-Se-Arrastran.md,adr/ADR-229-La-Pantalla-De-Trabajo-En-La-1.1.md,ADR-001-Framework.md,adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md,adr/ADR-054-Scroll-Independiente-Por-Panel.md,adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md,adr/ADR-056-RenderRequested-Kind-Por-Panel.md,adr/ADR-150-La-Pantalla-De-Escaneo-Dura-Lo-Que-Dura-El-Escaneo.md,adr/ADR-151-La-Primera-Pagina-Ya-Esta-Dibujada-Cuando-Se-Abre-El-Panel.md,adr/ADR-152-La-Pantalla-De-Escaneo-Dice-En-Que-Pagina-Va.md,adr/ADR-069-Lexico-De-Genero-Fuente-Unica-Y-Canal-Del-Usuario.md,adr/ADR-071-El-Genero-Se-Muestra-Solo-Donde-Se-Usa.md,adr/ADR-089-Buscar-No-Es-Agregar.md,adr/ADR-114-La-Seleccion-Del-Mouse-Es-De-Un-Renglon.md,adr/ADR-168-Pantallas-De-Carga-Y-Escaneo-Tras-Pruebas-De-Usuario.md,adr/ADR-169-La-Pantalla-De-Trabajo-Tras-Pruebas-De-Usuario.md,adr/ADR-170-Las-Vistas-Previas-De-Edicion-Las-Calcula-El-Core.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-172-Deshacer-Y-Rehacer-Exactos.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-175-Un-Choque-Manual-No-Queda-Colgado.md,adr/ADR-176-Un-Choque-Pendiente-Bloquea-El-Export.md,adr/ADR-177-Una-Entidad-Eliminada-No-Ocupa-Lugar.md,adr/ADR-178-Lo-Contenido-Se-Oculta-Solo-Si-Su-Contenedor-Se-Elimina.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md,adr/ADR-206-Una-Busqueda-Omitida-No-Confirma-La-Version.md,adr/ADR-207-Los-Menus-De-Entidades-Se-Mantienen-Dentro-Del-Area-Visible.md | audiencia=IA-implementador-ui | fase=4 (reconciliado en fase 10 por ADR-036: PasswordDialog/SettingsDialog/ConfirmDialog agregados §2.6–2.7/§8.9, zoom §5.2, mapeo §12; §2.6/§5.2/§5.5/§12 reescritos por ADR-037 —zoom con re-render real— y ADR-038 —SettingsDialog dispara reanalyze, no recreación del core—; §2.1/§2.5/§13.9 ajustados 2026-07-22 por el bug #7 del Escenario 1 E2E: gate de visibilidad por stage vs. vida del diálogo hijo abierto; §5.2/§5.4 en fase 11 por ADR-056 —requestRender con kind por panel, canvas que no se borra—; §3.3/§3.4/§7.1/§12 en fase 10.5 por ADR-058 —marca de reemplazo degradado— y ADR-059 —checkbox de leyenda—; §3.3 por ADR-062 —el canal `PREVIEW_UPDATED.degraded` del que sale esa marca, y las tres reglas de su consumo; el checkbox de leyenda entra en el Hito 10.5 y la marca queda para después—; §3.3/§3.4b/§12 en fase 10.6 por ADR-060 —PersonGenderSelect y marca de género sin determinar— y ADR-069 —§3.4b actualizado: el patch usa `PersonGenderChoice`, "sin determinar" viaja como `"neutral"` explícito—; §3.3/§3.4b/§8.3/§12 reescritos en fase 10.6 por ADR-071 —`PersonGenderSelect` pasa a ser `PersonGenderToggle`: visible solo en `placeholder`/`synthetic`, botón cíclico de tres estados con SVG propios, la marca de "sin determinar" fusionada con el estado neutro, y `Select` sin apertura controlada—; §3.4c/§5.4b/§5.4c/§12 en fase 10.7 por ADR-061 —agregado manual, hit-test de selección y buscador—; §1/§2.6 en fase 10.6 por ADR-070 —sección "Acerca de" con la atribución CC-BY dentro del SettingsDialog, y `thirdPartyCredits.ts` como módulo de datos—; post-Hito 10.10: §3.3 por ADR-086 —la marca de degradado se enciende cuando el texto queda más angosto que `DEGRADED_FONT_RATIO` de su ancho natural, criterio y valor nuevos—); §1/§2/§3/§4/§5/§7 reescritos en el rediseño post-10.9 por **ADR-087** —tres momentos en vez de cuatro paneles: `SideBySideViewer`/`ScrollSyncToggle` y los cuatro componentes de `rules/` se retiran, aparecen `LoadScreen`/`ScanScreen`/`ViewerModeToggle`/`DocumentModeSelect`/`TypeModeSelect`, y `ExportDialog` queda con un solo control—; §5.4c en fase 11 por **ADR-089** —la lupa afloja el último sub-token por prefijo y "Agregar como…" no, porque barre el documento entero—; §5.4b en fase 11 por **ADR-114** —la selección del arrastre se recorta a un renglón y el resultado de `addManualEntity` se muestra—; §3.3/§3.4d en fase 11 por **ADR-094** —`NeedsReviewBadge`: el detector sugiere lo que duda, apagado y marcado, y la fila sugerida no se atenúa—; §2.10 en fase 11 por **ADR-150**/**ADR-151**/**ADR-152** — `ScanScreen` pierde el techo y suelta cuando el `stage` es terminal, precalienta y espera la página 1 antes de soltar, y muestra progreso real por etapa incluido el OCR -->

# Anonly — Catálogo de Componentes

> Catálogo de componentes de UI (Radix UI + Tailwind). Cada componente declara: props, estados, eventos que dispara (via `actions`), stores que consume, y mapeo al Core. Los componentes son **presentacionales** + **connectores**; la lógica vive en `core-adapter` y `store`.

**Stack**: React + Tailwind CSS + Radix UI (primitives accesibles) + Zustand.

---

## 1. Estructura

```
apps/react-client/src/components/
├── toolbar/
│   ├── Toolbar.tsx
│   ├── ImportButton.tsx
│   ├── PipelineStatus.tsx
│   ├── CancelButton.tsx
│   ├── ExportButton.tsx
│   ├── SettingsButton.tsx    // ADR-036 §7
│   ├── SettingsDialog.tsx    // ADR-036 §7
│   ├── thirdPartyCredits.ts  // ADR-070 §2 (datos, no componente)
│   ├── PasswordDialog.tsx    // ADR-036 §7
│   └── CloseDocumentButton.tsx  // ADR-051
├── entities/
│   ├── EntitiesPanel.tsx
│   ├── DocumentModeSelect.tsx     // ADR-087 §3, nivel documento (Rule scope "global")
│   ├── TypeModeSelect.tsx         // ADR-087 §3, nivel tipo (Rule scope "type")
│   ├── ModeSelectMenu.tsx         // ADR-087 §3, el menú que comparten los tres
│   ├── modeLevels.ts              // ADR-087 §3, lectura + planes de barrido
│   ├── applyMode.ts               // ADR-087 §3, ejecuta un plan y arma su undo
│   ├── entityTypeColors.ts        // acento de categoría del chip de tipo
│   ├── EntityTypeGroup.tsx
│   ├── EntityGroupItem.tsx
│   ├── ReplacementModeSelect.tsx  // nivel fila, sin cambios funcionales
│   ├── GroupContextMenu.tsx
│   ├── MergeDialog.tsx
│   └── SplitDialog.tsx
├── screens/                       // ADR-087 §1
│   ├── LoadScreen.tsx             // momento ①
│   ├── ScanScreen.tsx             // momento ②a
│   ├── ScanAnimation.tsx          // el documento con la lupa, de ②a
│   ├── scanPhrase.ts              // términos que rota la frase de ②a
│   └── scanProgress.ts            // qué progreso muestra ②a en cada momento
├── viewer/
│   ├── PdfViewer.tsx
│   ├── PageVirtualizer.tsx
│   ├── PageCanvas.tsx
│   ├── ViewerModeToggle.tsx       // ADR-087 §2 (reemplaza a SideBySideViewer)
│   └── ZoomControls.tsx
├── conflicts/
│   ├── ConflictBadge.tsx
│   └── ConflictDialog.tsx
├── export/
│   ├── ExportDialog.tsx
│   └── ExportProgress.tsx
├── common/
│   ├── Button.tsx
│   ├── Dialog.tsx           // wrapper sobre Radix Dialog
│   ├── ConfirmDialog.tsx    // confirmación genérica (ADR-036 §7)
│   ├── Select.tsx           // wrapper sobre Radix Select
│   ├── Checkbox.tsx
│   ├── Logo.tsx             // marca: documento con barra de censura
│   ├── Tooltip.tsx
│   ├── toast.ts             // ADR-087 §3.3: emisor imperativo, fuera de Zustand
│   ├── ToastHost.tsx
│   ├── Banner.tsx
│   └── Skeleton.tsx
└── App.tsx
```

---

## 2. Componentes del Toolbar

**1.3, ADR-252.** La zona de carga admite selección y arrastre múltiples.
Un error de importación en una tanda queda en la pestaña correspondiente.

**1.3, [ADR-256](../adr/ADR-256-La-Interfaz-De-Varios-Documentos.md).** El encabezado y la barra del documento reemplazan a la
`Toolbar` (§2.1) y a la barra del visor. Donde el resto de §2 dice `Toolbar`,
vale esta tabla:

| Componente | Qué hace |
|---|---|
| `documents/AppHeader` | Encabezado de 56 px: logo, pestañas, «Agregar documentos», botón de la cola y configuración. Se monta en escanear y revisar |
| `documents/DocumentTabs` | Una pestaña por documento, con su estado y su × |
| `documents/DocumentsButton` y `DocumentsPopover` | El resumen de la cola y la lista flotante: pausar, reordenar, adelantar, quitar |
| `documents/DocumentsDialogs` | La confirmación de cerrar o cancelar cualquier documento |
| `documents/AddDocumentsButton` y `PauseButton` | El «+» (`Ctrl/Cmd+O`) y la pausa del análisis en curso |
| `documents/FailedDocument` | El documento que no se pudo abrir, con su motivo |
| `documents/DropOverlay` | Soltar archivos sobre la pantalla de trabajo |
| `toolbar/DocumentBar` | Barra de 56 px: nombre, formato, páginas, estado (`PipelineStatus`), buscar, vista, zoom y `ExportButton` |

Las decisiones van en módulos puros con test: `documents/tabStatus.ts` (estado,
texto y tono de una pestaña), `documents/queueSummary.ts` (texto del botón y
secciones de la lista), `documents/closeRequest.ts` (qué confirma cada ×) y
`documents/exportFollowUp.ts` (cuál nombra el aviso después de exportar).
`CloseDocumentButton` (§2.8) e `ImportButton` (§2.2) salen del repo.

### 2.1 `Toolbar`

- **Props**: ninguno (lee `pipeline.store`).
- **Stores**: `pipeline`, `document`, `settings`.
- **Estados**:
  - `stage === Idle`: **el `Toolbar` no se monta** — ese estado es el momento ① (`LoadScreen`, §2.9), pantalla completa (ADR-087 §1).
  - **Durante el momento ②a el `Toolbar` tampoco se monta** (`ScanScreen`, §2.10): esa pantalla trae su propio estado y su propio `Cancelar`. Las filas de abajo describen el `Toolbar` del momento ②b, que es donde existe.
  - `stage ∈ {Importing, Extracting, OCRing, Detecting, Grouping}`: `PipelineStatus` + `CancelButton`.
  - `stage ∈ {Ready, Done}`: `PipelineStatus` + `ExportButton`. **Sin `CancelButton`** (ADR-087 §7: `Ready` pasa a `HIDDEN_STAGES`). `CloseDocumentButton` pasa al menú de settings (§2.8). (`Done` no tenía fila — gap cerrado al resolver el bug #7 del Escenario 1 E2E: tras un export el documento sigue abierto y re-exportable.)
  - `stage === Rendering/Exporting`: `PipelineStatus` + `CancelButton`.
  - `stage === Failed`: banner de error + "Reintentar" o "Cerrar" (el "Cerrar" del banner confirma si hay algo que perder: ADR-256 §6) + `CloseDocumentButton`.
  - `stage === Cancelled`: `PipelineStatus` + `CloseDocumentButton`.

  > **Reconciliación con §2.4 (2026-08-18, revisada por ADR-087 §7)**: la fila `{Ready, Done}` decía "(+ `CancelButton` si hay jobs remanentes)", un matiz inimplementable —no existe ningún campo de "jobs remanentes" en `pipeline.store`— que se resolvió mostrando el botón en `Ready` como en cualquier stage no terminal. **ADR-087 §7 corrige esa resolución en el otro sentido**: en `Ready` el pipeline ya terminó, no hay nada que cancelar, y el botón aparecía con peso de secundario junto al CTA primario mientras su `ConfirmDialog` advertía que *"los cambios no guardados se perderán"* — una amenaza imposible. `Ready` se agrega a `HIDDEN_STAGES` (§2.4). El caso real que el matiz de 2026-08-18 intentaba cubrir —trabajo del pipeline todavía corriendo— **sí existe ahora** y tiene su propio stage: el escaneo en segundo plano de `UX_Guidelines.md` §7.2, donde `stage` sigue siendo `Detecting`/`OCRing` y el botón se muestra por la regla general.

- **Acciones**: ninguna directa; delega en hijos.
- **A la izquierda, el documento abierto** (pasada de UI de la 1.1, 2026-11-21): el logo, «Anonly»
  y debajo el nombre del archivo con su cantidad de páginas (`doc.pdf · 4 páginas`), cortado con
  «…» y completo en `title`. Reemplaza a la bajada fija «Anonimización documental local», que
  repetía lo que dice la pantalla de inicio. El nombre ya se muestra en el escaneo y en el diálogo
  de exportar, y no sale de la pantalla.

### 2.2 `ImportButton`

- **Comportamiento**: `<input type="file" accept="application/pdf">` oculto + label estilizado. **Drag & drop funcional** sobre la zona de carga de `LoadScreen` (§2.9).

  > **No estaba implementado.** No hay ningún handler de drag & drop en el repo, y el botón del dropzone estaba `disabled` (`App.tsx:162`): la afordancia visualmente dominante de la primera pantalla era decorativa, y el único camino real era el botón chico de la esquina (ADR-087 Contexto §1, hallazgo 5). Con `LoadScreen` a pantalla completa, esa zona **es** el camino principal y tiene que funcionar.
- **Acción**: `actions.importDocument(file)`.
- **Atajo**: `Cmd/Ctrl+O`.

### 2.3 `PipelineStatus`

- **Estados**: muestra icono + texto según `stage` (ver `UX_Guidelines.md` §7.1).
- **Props**: ninguno (lee `pipeline.store`).
- **Sub-estados**:
  - `modelLoading != null`: **"Preparando el detector de nombres… 45 %"** — sin nombrar "NER", y aclarando que es solo la primera vez (`UX_Guidelines.md` §7.1).
  - `exportProgress != null`: "Exportando página 7 de 10…".
  - En otros casos: texto descriptivo + barra de progreso.
- **`Ready` no dibuja barra** (ADR-087, Contexto §1 hallazgo 4): hasta acá la barra se renderizaba en todos los stages no-`Idle`, así que en `Ready` quedaba en `width: 0%` con el texto "Listo" al lado — el elemento más grande de la toolbar mostrando "0 %" mientras el texto decía "terminado". Una barra sin progreso que reportar no se dibuja.
- **Ancho no fijo**: el `min-w-[220px]` anterior truncaba el texto a < 1100 px y a 900 px la barra quedaba tapada por el botón "Exportar".
- **Banner de análisis incompleto** (2026-08-28): en `Ready`/`Done` con `pipeline.failedJobs` no vacío, en vez del texto de estado se dibuja un `Banner` **warning** con "Recargar". Es un tercer estado, distinto de los dos que había: el pipeline **no** falló (no hay `PIPELINE_FAILED`, así que `pipelineErrorPresentation` no aplica) pero tampoco terminó bien. Antes de esto la toolbar decía "Listo" con un motor entero caído — ver `React_Client.md` §3.4 (`failedJobs`) y §8. El texto lo arma `incompleteAnalysisNotice.ts`, que no nombra motores ni códigos (ADR-087 §4).

### 2.4 `CancelButton`

- **Visible**: cuando `stage ∉ {Idle, **Ready**, Done, Failed, Cancelled}` (ADR-087 §7 agrega `Ready`). Sigue visible durante el **escaneo en segundo plano** posterior al pase temprano (`UX_Guidelines.md` §7.2), que es cuando de verdad sirve.
- **Acción**: durante un análisis, la misma pregunta que la × de la pestaña. Durante una exportación, `actions.cancel()` sin preguntar: no se pierde nada, el documento vuelve a quedar listo (Orchestrator §13, caso 9).
- **Atajo**: `Cmd/Ctrl+.`.

### 2.5 `ExportButton`

- **Visible**: cuando `stage ∈ {Ready, Done}` (`Done` permite reabrir el diálogo con el resultado — "Descargar"/"Exportar otro", §7.2).
- **Vida del diálogo (bug #7 del Escenario 1 E2E, 2026-07-22)**: el gate de visibilidad aplica **solo al botón**; mientras `ExportDialog` esté abierto, el componente permanece montado aunque `stage` salga del set (`Exporting` durante el export, `Done` al finalizar) — `if (!visible && !open) return null`, nunca `if (!visible) return null` a secas. Sin esto, la transición `Ready → Exporting → Done` que el Core hace por spec (`Orchestrator.md` §8) desmonta el diálogo abierto con todo su estado justo antes de pintar el link de descarga.
- **Acción**: abre `ExportDialog`.
- **Atajo**: `Cmd/Ctrl+E` (activo solo cuando el botón es visible **y no está bloqueado**).
- **Bloqueo** (ADR-176 §1): `exportBlockReason(conflicts)` —función pura con test, ADR-056— devuelve `null` o el motivo. Con motivo, el botón queda deshabilitado y un **globo flotante** debajo (ADR-177 §4, reemplaza la "ranura fija con alto reservado" de ADR-176 §1: siempre montado e invisible sin motivo, así que aparecer no mueve nada; anclado al **borde derecho** del botón, `right-0`; ancho máximo que entra en la ventana más angosta soportada, con el texto en hasta dos renglones; fondo, borde y sombra de superficie para leerse sobre el contenido en los dos temas) muestra *"Hay un choque sin resolver. Resolvelo para exportar."* con **"Resolver"** (abre `ManualOverlapDialog` sobre la primera fila con un choque pendiente, igual que el aviso de §6.3). Si el pendiente no es `heldManual`: *"Hay un conflicto sin resolver."* y "Resolver" abre el `ConflictDialog` de la primera fila con uno.

### 2.6 `SettingsButton` + `SettingsDialog` (ADR-036 §7, vocabulario por ADR-087 §4)

> **1.1 (ADR-229 §8):** `SettingsDialog` suma la sección «Atajos de teclado». Ver §13b.8.
>
> **1.2 (ADR-247 §6):** «Análisis» suma la casilla de los escaneos que ya traen texto. Ver §13c.5.

> **Los campos no nombran el pipeline.** "Idiomas de OCR" pasa a "Idiomas del documento", y las
> opciones pierden los códigos ISO ("Español (spa)" → "Español"), que son cómo se le pide el modelo
> al motor, no algo que el usuario tenga que elegir sabiendo.

> **El toggle de detección de nombres se retiró** (ADR-126). Existía como "Detectar nombres de
> personas y organizaciones", y sus dos posiciones no eran un gusto: una detecta nombres y la otra
> no. Apagarlo no cambiaba cómo se ve el documento, cambiaba **cuántos datos personales quedaban a
> la vista en el PDF exportado**, y en silencio — el árbol sin la categoría "Personas" es
> indistinguible de un documento que no tiene nombres. La detección de nombres está siempre activa
> y no tiene control. `nerEnabled` sobrevive **solo** como canal de override de los tests
> (`React_Client.md` §3.6).

- **Trigger**: icono de engranaje en el Toolbar (siempre visible; `UX_Guidelines.md` §2).
- **Stores**: `settings`, `document` (para saber si hay documento abierto).
- **Form** (`MVP.md` §2.3): idioma (`es` default; **el selector está oculto desde el 2026-10-01**, por decisión del humano, hasta que exista la traducción: el código queda comentado en `SettingsDialog` y el setting `language` se conserva), performance preset (`auto`/`low`/`medium`/`high`/`ultra`, ADR-194: cinco opciones en el orden Automático, Bajo consumo, Intermedio, Alto rendimiento, Ultra; la descripción de cada una es la de ADR-194 §6, y con Automático nombra el nivel que resolvió para el equipo, «En este equipo usa: _nivel_»), idiomas del documento. **Sin toggle de detección de nombres** (ADR-126).
- **Acción**: muta `settings.store` + `settings.persist()`. Si el cambio es `ocrLanguages` y hay documento abierto: `ConfirmDialog` "¿Reanalizar el documento con la nueva configuración? Tus ediciones se conservan, pero lo hecho hasta acá ya no se va a poder deshacer." (la segunda mitad por ADR-172 §1: los puntos de restauración no cruzan un re-análisis) → `actions.reanalyze(patch)` (ADR-038 §7, `React_Client.md` §3.7 — **no** recrea el core). Si es `performancePreset` con documento abierto: se persiste y aplica al próximo documento, sin diálogo de confirmación (ADR-038 §7 Q3).
- **ARIA**: `aria-label="Configuración"`.
- **Sin sección "Acerca de"** (ADR-168 §3, reemplaza ADR-070 §1): los créditos y el código fuente pasan a `AboutDialog` (§2.9). Al pie del formulario queda **una línea** que dice dónde están ahora, para quien los busque acá.
- **Actualizaciones** (solo en el contenedor de escritorio; ADR-195, reemplaza los dos interruptores de ADR-188 §5): subtítulo *"Elegí qué hace Anonly con las versiones nuevas."*; **un selector** (`updateMode`, default `notify`) con tres opciones en este orden: "Instalar automáticamente" (`install`), "Avisarme" (`notify`) y "No buscar" (`off`), con su descripción en un renglón de alto fijo (textos en ADR-197 §4, que reemplazan a los de ADR-195 §3); y el aviso de la salida de red de ADR-131 §5 con este texto: *"Es la única conexión de Anonly a internet: le pregunta a GitHub si hay una versión nueva. Como en cualquier conexión, GitHub ve desde dónde llega la consulta (tu IP) y qué versión tenés. Nunca se envía el contenido ni el nombre de un documento. Si elegís "No buscar", Anonly no se conecta a internet salvo que toques "Buscar actualizaciones ahora"."* Debajo, la versión instalada y "Buscar actualizaciones ahora", que funciona independientemente de la preferencia; una ejecución sin empaquetar puede informar búsqueda no disponible (ADR-206).
- **Confirmación de búsqueda manual** (pedido del humano, 2026-10-05): al
  recibir `update-not-available` después de buscar, mostrar debajo de Versión
  instalada «Estás utilizando la última versión.», con un círculo con tilde a
  la izquierda y tono gris o verde. Reservar el alto de la línea. Limpiar la
  confirmación al abrir el diálogo o iniciar otra búsqueda; no mostrarla ante
  errores ni mientras la consulta está pendiente. Usar el puente del shell
  existente y evitar acumular suscripciones al reabrir.
  `updater/index.ts` puede ofrecer `subscribeToUpdateEvents`: un relay por
  objeto `ShellUpdater`, con suscriptores locales y función de limpieza.
  El relay conserva la suscripción única al preload sin ampliar su contrato
  IPC; los componentes retiran su listener local al desmontarse, incluyendo
  StrictMode y el paso entre LoadScreen y Toolbar.
- **Búsqueda omitida en desarrollo** (ADR-206): `check-unavailable` después
  de una búsqueda manual muestra «Para buscar actualizaciones, abrí la app
  instalada.» en tono secundario con ícono informativo, sin check de éxito.
  Reservar el espacio tanto de ese aviso como de la confirmación, con ajuste
  de línea en la ventana mínima. Sin consulta real no confirmar vigencia.
- **Apariencia**: tres opciones con miniatura —*Como el sistema*, *Claro*, *Oscuro*— en vez del checkbox "Seguir la configuración del sistema" más dos miniaturas (ADR-169 §8).
- **Diseño estable** (ADR-169 §1): la descripción del perfil de rendimiento ocupa siempre el mismo renglón para los cinco perfiles (ADR-194 §6), y el error "Elegí al menos un idioma" y el aviso de re-análisis comparten una ranura de alto fijo con un texto neutro cuando no hay nada que avisar. Cambiar una opción no cambia el alto del diálogo.

### 2.7 `PasswordDialog` (ADR-036 §7)

> **1.2 (ADR-247 §2):** también pide la contraseña de un Office (ADR-242), con el mismo diálogo. Ver §13c.1.

- **Se abre por**: `PDF_PASSWORD_REQUIRED` (suscripción **directa** de la UI al canal `pdf` — ADR-034 §4; el stage queda en `Extracting`). **La suscripción sigue al Core vivo** (ADR-194 §9): cada Core tiene su propio bus, así que tras una recreación (ADR-125, o al cerrar un documento con el perfil cambiado) el diálogo se suscribe al bus del Core nuevo y deja el anterior.
- **Acción**: submit → `actions.retryWithPassword(password)` (`orchestrator.retryWithPassword`; **nunca** `engines.pdf.process` — Orchestrator.md §6). Si el evento vuelve a llegar, muestra "Contraseña incorrecta" y re-pide.
- **Cancelar**: cierra el diálogo y ofrece cerrar el documento (`actions.closeDocument`).
- **Seguridad**: el input **nunca** se loguea ni persiste (`08_Security_Model.md` §7); `type="password"`, sin autocompletado.

### 2.8 `CloseDocumentButton` (ADR-051)

- **Ubicación** (ADR-087 §1): **dentro del menú de settings**, no como botón suelto de la `Toolbar`. En `Ready` la toolbar tenía cuatro controles —"Exportar", "Cancelar", "Cerrar documento", ⚙— con los dos destructivos flanqueando el CTA primario. "Cerrar documento" es infrecuente y destructivo: no compite por la barra.
- **Visible**: hay documento activo y `stage ∈ {Ready, Done, Failed, Cancelled}` — o sea, con el pipeline detenido. Durante una corrida el control es `CancelButton` (§2.4), no este: cerrar a mitad de pipeline es "cancelar + liberar" (`Orchestrator.md` §13 caso 11) y dos botones para lo mismo solo multiplican caminos.
- **Acción**: abre `ConfirmDialog` ("¿Cerrar el documento? Se perderán las ediciones y reglas de esta sesión.") → `actions.closeDocument()`.
- **Vida del diálogo**: aplica la regla 9 de §13 (`if (!visible && !open) return null`) — un `PIPELINE_STAGE_CHANGED` por debajo no puede desmontar el `ConfirmDialog` abierto.
- **Atajo**: ninguno en MVP (`Cmd/Ctrl+W` lo captura el navegador).
- **ARIA**: `aria-label="Cerrar documento"`.
- **Por qué existe** (ADR-051): sin este control, un documento que llega a `Ready` solo se puede cerrar recargando la pestaña, y como `validateImportInput` exige cerrar antes de importar otro (`Orchestrator.md` §13 caso 12), tampoco se podía abrir un segundo PDF. **Ese sigue siendo el único camino para abrir otro PDF** — `ImportButton` solo se monta en `Idle` (§2.1), así que "cerrar" es el paso obligatorio antes de importar. ADR-087 no lo resuelve; queda anotado como deuda de UX. Bloqueaba además el Escenario 7 E2E y el gate `test:leak` de Hito 11.
- **No confundir con** el "Cerrar documento" del banner de error de `PipelineStatus` (§2.3): desde la 1.3 pasa por la misma regla (ADR-256 §6): confirma si el documento llegó a revisarse, y si no, cierra directo.

---

### 2.9 `LoadScreen` (ADR-087 §1, momento ①)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.1: sin antetítulo, sin `HowItWorks` ni `LoadGuarantees`; los tres pasos en una línea y «Qué encuentra» en la columna derecha.

> **1.2 (ADR-247 §2):** la `DropZone` acepta todos los formatos y muestra los avisos de un archivo que no entra. Ver §13c.1.

> **1.1 (ADR-227 §1):** las tres tarjetas de rasgos se reemplazan por `DetectionCard` y por las garantías debajo de la `DropZone`. Ver §13b.1. Donde esta sección dice «tres features» o «tres tarjetas de rasgos», vale §13b.1.

- **Stores**: ninguno (se monta cuando `document.store.id === null`).
- **Render**: pantalla completa. Logo, una frase de qué hace la herramienta, la **zona de carga
  funcional** (drop + botón, los dos operativos) y tres features breves.
- **No monta** el árbol de entidades ni ninguna barra lateral: no hay nada que mostrar todavía.
- **Monta `SettingsButton`** en la esquina superior derecha (ADR-125 §1). Es lo **único** que
  vuelve de la `Toolbar` a esta pantalla: el estado del pipeline, el progreso, el export y el
  cierre de documento siguen sin tener nada que decir sin documento, y esa parte de ADR-087 §1
  no se toca. Existe porque `SettingsButton` viajaba dentro de la `Toolbar` que ADR-087 sacó de
  acá —sin mencionarlo ni una vez—, y con eso la única forma de llegar a Configuración pasó a
  ser cargar un PDF primero, que es lo contrario de lo que hace falta para elegir con qué
  analizarlo.
- **Acción**: `actions.importDocument(file)`, por drop o por el botón.
- **Organización en cajas** (ADR-168 §1): barra superior (logo, nombre, `SettingsButton`), caja
  principal con la `DropZone`, caja `HowItWorks` (animación de tres fases + tres pasos), tres
  tarjetas de rasgos y un pie con el botón de versión (§2.9b, ADR-216), la licencia, "Acerca de…" y
  "Reportar un problema".
- **`DropZone`** (ADR-168 §2): cuatro estados —reposo, arrastrando encima, abriendo, error— en el
  mismo recuadro de tamaño fijo. El de error se usa para el archivo que no es PDF y para el fallo de
  importación que vuelve desde `ScanScreen` (§2.10); muestra el nombre del archivo y el mensaje de
  `pipelineErrorPresentation.ts`.
- **`AboutDialog`** (ADR-168 §3, antes sección de `SettingsDialog` por ADR-070 §1): código
  fuente (enlace al repositorio) y "Datos de terceros", una entrada por `THIRD_PARTY_CREDITS` con
  título, titular, licencia, para qué se usa y cambios. `<section>` con encabezado visible por
  bloque; enlaces `<a>` nativos `target="_blank" rel="noopener noreferrer"`. El test de
  sincronización con `NOTICE` y el provenance (ADR-070 §5) **no cambia**.
  Debajo va **«Software de terceros»** (ADR-196 §4): una lista compacta y de solo lectura, una
  fila por componente principal de `thirdPartySoftware.ts` con nombre, para qué se usa y
  licencia, **sin enlaces**. Al pie, una oración: los textos completos de todas las licencias
  viajan con la aplicación instalada, en `resources/renderer/licenses/THIRD_PARTY_LICENSES.txt`
  (en macOS, dentro de `Anonly.app/Contents/Resources/`).
  Un test comprueba que cada componente figura en `NOTICE` con la misma licencia (ADR-196 §6).
  **«Quién lo hace»** (ADR-234 §1 y §2) va entre el párrafo de presentación y «Código fuente»:
  una tarjeta con las iniciales del mantenedor (decorativas), nombre, rol y ciudad, un texto que
  invita a escribir, y dos acciones con la dirección visible al lado: «Escribirme por mail»
  (`mailto:` con asunto que lleva la versión) y «Copiar correo» (`navigator.clipboard`; dice
  «Copiado» durante 2 s sin cambiar de ancho).
- **URLs externas navegables** (ADR-070 §3 extendido por ADR-168 §3 y ADR-234 §3): las dos del
  crédito (`sourceUrl`, `licenseUrl`) más `https://github.com/sgiambelluca/Anonly` (código
  fuente), `https://github.com/sgiambelluca/Anonly/issues/new` ("Reportar un problema", en el
  pie y en `AboutDialog`) y `mailto:santinogiambe@gmail.com` («Quién lo hace»). Son las
  **únicas**; cualquier otra necesita ADR. El shell abre afuera solo `https://` y `mailto:`
  (ADR-234 §4).

### 2.9b `ReleaseNotesMenu` (ADR-216)

- **Disparador**: el botón de versión del pie de `LoadScreen`, con el aspecto de los otros dos
  botones del pie: **"Anonly {versión}"**, *"Novedades"* en texto secundario y una flecha. A su
  derecha queda, como texto, *"Software libre, licencia MIT"*.
- **Panel**: flotante, anclado al botón, se abre **hacia arriba** y no desplaza nada (UX-10). Mide
  400 px de ancho y hasta 452 px de alto. El título queda fijo y se desplaza solo el contenido: la barra no pasa la línea del título. Si no entra en el área visible, se
  acota y se desplaza con la regla de `GroupContextMenu` (§3.5, ADR-207).
- **Render**: encabezado *"Novedades"* con botón de cierre, y las versiones de la más nueva a la más
  vieja, separadas por una línea. Cada versión muestra el número, la fecha en formato largo
  (*"2 de octubre de 2026"*), **"Instalada"** en la que coincide con `__ANONLY_VERSION__`,
  un resumen de una línea si lo tiene, y sus novedades. Solo figuran las versiones estables. Cada
  novedad lleva una etiqueta de **ancho fijo**: **Nuevo**, **Mejora** o **Arreglo**.
- **Sin enlaces** y sin red: no agrega ninguna URL a la lista de §2.9.
- **Datos**: `components/screens/releaseNotes.ts`, un dato `readonly` tipado que se compila con la
  interfaz. Tipos de novedad: `new`, `improvement` y `fix`. Reglas de redacción y contenido inicial:
  ADR-216 §3 y §4.
- **Test** (ADR-216 §5): la primera entrada tiene la versión de `apps/react-client/package.json`,
  que coincide con la de `apps/desktop-shell/package.json`; las versiones no se repiten y van de mayor a menor; las fechas son válidas y no crecen; cada
  entrada tiene resumen o al menos una novedad; ningún texto está vacío, supera los 140 caracteres
  ni contiene `ADR-`.
- **Cierre**: `Escape`, clic afuera, el botón de cierre o el mismo botón de versión. El foco vuelve
  al botón de versión, salvo con el clic afuera, que lo deja donde se hizo clic.
- **Accesibilidad**: disclosure hecho a mano, como §3.5. El botón lleva `aria-expanded` y, mientras
  el panel está abierto, `aria-controls`; el panel es una región con nombre. No usa `role="menu"` ni
  `aria-haspopup`. Las etiquetas se distinguen por su texto y no solo por el color.
- **Tamaño y contraste** (`UX_Guidelines.md` §9): ningún texto baja de 14 px, tampoco las etiquetas
  ni "Instalada". Las tres etiquetas llevan el color del texto principal sobre su fondo atenuado. La
  palabra *"Novedades"* del botón va en texto secundario solo sobre `bg-primary`: en hover y con el
  panel abierto pasa al color del texto principal.

### 2.10 `ScanScreen` (ADR-087 §1/§6, momento ②a)

> **1.2 (ADR-247 §2):** el paso «Abriendo» cambia su descripción según el formato. Ver §13c.2.

- **Stores**: `pipeline` (stage y progreso), `entities` (el contador y los grupos que van
  apareciendo), `document` (nombre y `pageCount`).
- **Se monta sin `Toolbar`** (`App.tsx`), igual que `LoadScreen`: trae estado, progreso y
  `Cancelar` propios. Montar la toolbar arriba dejaba **dos barras de progreso del mismo pipeline y
  dos botones "Cancelar"** en pantalla al mismo tiempo — verificado en el browser. El logo de
  continuidad entre ① y ② lo pone esta pantalla.
- **Render**: `ScanAnimation`, nombre del archivo, la frase que rota tipos de dato (acompañamiento,
  no contenido principal — ADR-152 §4), estado en lenguaje llano con su contador cuando la etapa lo
  tiene (`OCRing`/`Detecting`, siempre sobre `document.store.pageCount` — ADR-152 §2) y `Cancelar`.
  Ver `UX_Guidelines.md` §7.3.

  > **Sin la lista de entidades encontradas**, que la primera versión mostraba apareciendo en vivo
  > acá. Se retira porque **se ven mejor donde importan**: en el árbol del panel de trabajo llegan
  > con su tipo, su contador y sus controles, y el usuario puede actuar sobre ellas. Repetirlas
  > antes, en una lista que dura tres segundos y de la que no se puede hacer nada, gastaba la
  > primera impresión del dato en un lugar donde no sirve. Lo que sostiene la paciencia pasa a ser
  > el movimiento.
- **Sin skeleton del documento**: no promete un layout que todavía no existe.
- **Salida** (`UX_Guidelines.md` §7.2, ADR-150/ADR-151): la única condición de pase es que el
  `stage` sea terminal. `Ready`/`Done` ⇒ pasa cuando pasaron `SCAN_ADVANCE_MIN_MS` (1200 ms) desde
  el import **y** la página 1 ya está dibujada (precalentada en `Ready`, ADR-151) o vencieron
  `SCAN_ADVANCE_PREWARM_GRACE_MS` (1000 ms) desde `Ready`. `Failed`/`Cancelled` ⇒ pasa de
  inmediato, sin piso y sin esperar preview. **Un `Failed` de importación** (última etapa
  `Importing`/`Extracting`, ADR-168 §4) no pasa a ②b: la UI cierra el documento y vuelve a
  `LoadScreen` con la `DropZone` en estado de error.
- **Flujo de cuatro pasos** (ADR-168 §5): componente `ScanSteps`, derivado solo de
  `pipeline.store.stage` (y de si hubo `OCRing`). Cuatro pasos fijos —Abrir, Leer, Escanear,
  Ordenar—; el de Leer se marca terminado con "El PDF ya tenía texto" si no hubo OCR. Va en su propia
  caja; la animación y la barra de progreso con `Cancelar` (+ `Ctrl+.`) van en otras dos.

  > **Sin techo ni umbral de páginas** (retirados por ADR-150: `SCAN_ADVANCE_MAX_MS` y
  > `SCAN_ADVANCE_PAGE_RATIO` ya no existen). ②a dura lo que dure el escaneo — lo que lo hace
  > tolerable es el progreso real por etapa de `UX_Guidelines.md` §7.3 (ADR-152) y `Cancelar`
  > operativo, no una cota de tiempo.

- **Tras el pase, el escaneo sigue** en segundo plano, con el estado visible en `PipelineStatus`
  (§2.3) y `CancelButton` (§2.4) activos.

---

## 3. Componentes de Entidades

### 3.1 `EntitiesPanel`

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.2: «Agregar ▾», orden «Número | A–Z», sin encabezado de columnas y «Todo el documento» en un renglón.

> **1.1 (ADR-225, ADR-226, ADR-229):** banda «Nuevo tipo», tipos del documento, subnivel por formato del usuario y filtros. Ver §13b.6.

- **Stores**: `entities`, `pipeline`.
- **Comportamiento**: lista `groupsByType` ordenada por `EntityType` (orden fijo: Person, Organization, Address, DNI, CUIT, Phone, Email, IBAN, CreditCard, Date, License, Plate, Custom).
- **Sub-componentes**: `EntityTypeGroup` por tipo.
- **Header** (ADR-169 §2): "Entidades" con el resumen ("N entidades en M tipos"), botón **primario**
  "Agregar entidad", input de filtro, control segmentado **Aparición | A–Z** (`entities.store.sortOrder`,
  solo presentación) y la franja de `DocumentModeSelect` (§3.9). Debajo, el **encabezado de columnas**
  fijo: N.º · Entidad · Avisos · Apar. · Reemplazo.
- **Orden de las filas**: `sortOrder === "appearance"` → `indexInType` ascendente; `"alpha"` →
  `canonicalValue` con `localeCompare(…, "es")`. No cambia `indexInType` ni emite nada.
- **Nota al pie** "¿Falta algo?…" con botón de cerrar (`settings.store.dismissedHints`).
- **Estado vacío**: ver `UX_Guidelines.md` §11.

### 3.2 `EntityTypeGroup`

- **Props**: `type: EntityType`, `groups: ReadonlyArray<EntityGroup>`.
- **Render** (ADR-169 §2): **franja** expandible —fondo `bg-tertiary` con el color del tipo al 6 %
  (7 % en oscuro), bordes superior e inferior de 1,5 px en `--color-border-strong`, `position: sticky`—
  con checkbox cascade, punto de color, nombre en mayúsculas, contador en pastilla y `TypeModeSelect`;
  debajo, la lista de `EntityGroupItem`.
- **Eventos**:
  - Click cabecera → toggle expand.
  - Checkbox cabecera → `actions.updateGroup(g.id, { enabled: value })` para todos los grupos del tipo.
- **ARIA**: `role="treeitem"` con `aria-expanded`.

### 3.3 `EntityGroupItem`

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.2: los avisos van a la derecha de la celda del nombre, sin columna propia; espacio justo sin animación; `×N`.

- **Props**: `group: EntityGroup`.
- **Render** (ADR-169 §2): grilla de **columnas de ancho fijo** —checkbox · N.º (`indexInType` con dos
  dígitos) · `canonicalValue` (la única que encoge) · avisos (52 px) · apariciones · ranura de género ·
  `ReplacementModeSelect` · `[⋯]` (`GroupContextMenu`)—. Borde inferior fino (`--color-border`),
  salvo la última fila del tipo. **Con un menú abierto** (modo o ⋯) la fila lleva fondo y contorno de
  acento. Nada que aparezca en la fila puede correr a otra columna (UX-10).
- **Estados**:
  - habilitado / deshabilitado.
  - **avisos** (ADR-169 §3, `UX_Guidelines.md` §3.3): tres botones con forma y color propios —sugerida
    `?` ámbar (`NeedsReviewBadge`), conflicto con una Y que se abre en dos, en rojo (`ConflictBadge`),
    espacio justo `]↔[` naranja de 26×22 (`DegradedBadge`)—, en la columna de avisos.
  - editado manualmente (punto azul).
  - **reemplazo degradado** (ADR-058 §7, canal por ADR-062): alguna ocurrencia del grupo recibió `AnnotationKind.Degraded` — el texto de reemplazo quedó más angosto que `DEGRADED_FONT_RATIO` de su ancho natural (ADR-086 §1) y esos píxeles quedaron comprometidos. Es una marca **accionable**, no informativa: existe porque la palanca para arreglarlo ya existía y era invisible. Al abrirla, ofrece las tres salidas —editar el `replacementValue` a mano, cambiar el modo a `redact` (que no tiene problema de espacio) o deshabilitar el grupo—, en el diálogo de §3.3b. **No** aparece cada vez que el repintado de línea no se activó: solo bajo el umbral, para que la señal signifique algo.

    **De dónde sale el dato (ADR-062)**: de `PREVIEW_UPDATED.degraded`, no de `EntityGroup` —que no tiene ni va a tener un campo para esto (ADR-062 §5: es un veredicto de Render, no un atributo del grupo)— y **nunca** de una estimación cliente-side con `estimateTokenWidth`, que sería una tercera fuente de verdad capaz de discrepar del preview y del export (ADR-062 §"Alternativas"). Tres reglas duras del consumo, cada una con su test:

    - **Mapa `pageIndex → Degraded[]` por documento, con reemplazo por página, nunca acumulación** (§3). Es lo que hace que la marca se apague sola cuando el usuario corrige el grupo: la edición invalida el cache, la página se re-renderiza y llega un `degraded` vacío. Sin reemplazo, la marca queda encendida para siempre y el usuario no puede saber si su corrección funcionó.
    - **Descartar los eventos con `kind: "original"`** (§3). Ese panel no pinta reemplazos y manda el array vacío por construcción; sin el filtro, borra el veredicto legítimo del panel anonimizado de la misma página.
    - **`degraded` ausente ≡ `[]`** (§2): se lee `payload.degraded ?? []` y no se distinguen nunca.

    La marca del árbol es la **agregación derivada** de ese mapa: el conjunto de `groupId` con al menos una ocurrencia degradada. No se persiste ni vuelve al Core. La cobertura es completa desde `Ready` sin renderizar nada de más, porque el seed de ADR-044 ya siembra todas las páginas con reemplazos (ADR-062, Contexto §3), y vale igual para el PDF exportado por la invariancia de escala del umbral (ADR-062 §6).
  - **género sin determinar** (ADR-060 §5, **fusionado con el control por ADR-071 §4**): ya **no** es un badge propio. Es el **estado neutro del `PersonGenderToggle` de §3.4b**, con trazo atenuado, y por lo tanto aparece exactamente donde aparece el control: grupos `Person` en modo `placeholder` o `synthetic`. Sigue siendo una **afordancia de UI sobre información faltante**, distinta de la marca de degradación —el grupo se renderiza perfecto, lo que falta es un dato—, así que **no** usa `AnnotationKind.Degraded` ni se pinta en el canvas. Lo que se retira es la duplicación: antes había un badge `?` **más** el selector, los dos sobre el mismo campo.
- **Eventos**:
  - Checkbox → `actions.updateGroup(group.id, { enabled: value })`.
  - Click en el aviso de conflicto → `ConflictDialog`.
- **ARIA**: `role="treeitem"`, `aria-checked`, `aria-label` con tipo + count + estado.

### 3.3b Diálogo de espacio justo (`DegradedBadge`, ADR-215 §1)

- **Trigger**: clic en el aviso `]↔[` de la fila. El botón, su `Tooltip` y su `aria-label` no cambian.
- **`Dialog`** de tamaño `lg`. Título *"El reemplazo puede no leerse"*; descripción *"No entraba en
  el lugar del original y hubo que achicarlo."*.
- **Render**, de arriba hacia abajo:
  1. `EntityLine` con el símbolo de espacio justo a la derecha.
  2. *"Así queda en el documento"*, con las páginas afectadas a la derecha en un renglón
     (*"Página 3"*, *"Páginas 3 y 7"*, *"Páginas 3, 7 y 12"*; con más de tres, las tres primeras y
     el resto contado: *"Páginas 3, 7, 12 y 5 más"*). Debajo, una caja con la frase de la aparición de
     `tightestMember(group.members)` en dos renglones: **"Hoy"** (el reemplazo vigente dentro del
     ancho del original, achicado) y el resultado de la opción elegida, con su rótulo. Al pie de la
     caja, **un renglón reservado** para la aclaración.
  3. *"¿Qué querés hacer?"*: grupo de opciones de radio con el patrón de `ConflictDialog` (§6.2).
     Cada opción lleva ícono, título y una línea de descripción. Preselecciona la primera. La caja
     del grupo usa `bg-secondary` y no `bg-tertiary`: la descripción va en texto secundario, y sobre
     `bg-tertiary` ese par no llega a 4.5:1 (`UX_Guidelines.md` §9).

  | Opción | Descripción | Rótulo del segundo renglón | Qué dibuja | Botón |
  |---|---|---|---|---|
  | Usar un texto más corto | Se abre el editor, con sugerencias que sí entran. | Con un texto más corto (ejemplo) | la primera sugerencia de `replacementSuggestions` | Abrir el editor |
  | Tapar con negro | Un bloque negro sobre el texto. Siempre entra. | Con el bloque negro | el bloque, del ancho del original | Aplicar |
  | Dejarlo a la vista | No se oculta: el dato se va a poder leer. | Sin ocultar | el texto original, resaltado | Aplicar |

- **Aclaración**: *"El dato sigue oculto: es un problema de lectura, no de privacidad."*. Con
  "Dejarlo a la vista" elegida: *"El dato va a quedar legible en el documento exportado."*, en
  `--color-warning-strong`.
- **Pie**: "Cerrar" y el botón primario, con **ancho mínimo fijo**.
- **Casos**: "Tapar con negro" no se ofrece si el grupo ya está en `redact`. Sin sugerencias, el
  rótulo es *"Con un texto más corto"* y el lugar del dato se dibuja vacío. Sin una aparición
  utilizable, la caja dice *"No hay una aparición para mostrar."* y conserva su alto.
- **Diseño estable** (UX-10): elegir una opción cambia el segundo renglón, la aclaración y el texto
  del botón. Ningún bloque cambia de tamaño ni de lugar.
- **Acciones**:
  - "Usar un texto más corto" → cierra y abre `EditReplacementDialog` (§3.4e).
  - "Tapar con negro" → `applyGroupMode(group, ReplacementMode.Redact)`. Confirma como el cambio de
    modo de la fila (§3.11): toast con "Deshacer" **solo si** `replacementValueUserSet`, con el mismo
    texto (*"Se descartó el texto que habías escrito para X."*).
  - "Dejarlo a la vista" → deshabilita el grupo y muestra **el mismo toast con "Deshacer"** que la
    casilla de la fila (`UX_Guidelines.md` §3.3b).
- **Texto sin jerga**: sigue la regla de `degradedMessage.ts`.
- **Vista previa compartida**: `ContextPreview` vive en un archivo propio y lo usan este diálogo,
  `EditReplacementDialog` (§3.4e) y `RemoveEntityDialog` (§3.5b). Dibuja, dentro del ancho del
  original, un texto (achicado si no entra), el bloque negro o el original resaltado.

### 3.4 `ReplacementModeSelect`

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.2: glifo + forma corta en una ranura fija; «Iniciales» (ADR-251) en Personas; sin el pie «Volver al modo de…».

> **1.1 (ADR-229 §4):** para un tipo propio no ofrece «Dato falso». Ver §13b.6.

> **El menú de modos abre hacia arriba si abajo no entra (2026-10-01, pedido del humano).** Al abrirse mide el lugar que queda entre el disparador y el borde del área que lo recorta (la lista que scrollea, o la ventana). Abajo si entra; si no, arriba; si no entra en ninguno, el lado con más lugar. Antes abría siempre hacia abajo y en las últimas filas había que scrollear para leerlo. Regla pura en `entities/menuPlacement.ts`, con tests; `tests/e2e/mode-menu-opens-upward.spec.ts` lo cubre en la app.
>
> **Límites completos (ADR-207, 2026-10-06):** la dirección se conserva, pero
> la posición vertical se desplaza lo mínimo para mantener el menú entero en
> el área visible total cuando cabe allí. Si supera esa área, limita su alto
> y permite scroll interno. Recalcula con resize, scroll y reflow; no desplaza
> la lista externa ni cambia los roles o cierres del disclosure.

- **Props**: `groupId`, `currentMode`.
- **Opciones**: `placeholder` (default), `mask`, `synthetic`, `redact` — con las **etiquetas de
  `UX_Guidelines.md` §3.5** (ADR-087 §4): "Etiquetar", "Ocultar parcialmente", "Reemplazar por dato
  falso", "Tapar con negro". El enum **no cambia** (ADR-012 intacto); cambian solo las etiquetas de
  `replacementModeOptions.ts`.
- **Cada opción trae un ejemplo construido con el grupo real de esa fila**, no un valor genérico: la
  pregunta del usuario es qué le pasa *a su dato*.

- **Cada opción es: título + descripción fija + vista previa exacta** (ADR-169 §6), y **elegir otra
  opción solo mueve el tilde** — ningún texto del menú cambia. Encabezado: *"Cómo reemplazar «X»"*.

  | Modo | Descripción fija | Vista previa |
  |---|---|---|
  | Etiquetar | Tipo y número, para seguir quién es quién | `group.replacementPreviews.placeholder` |
  | Ocultar parcialmente | Tapa cada letra y conserva la forma | `group.replacementPreviews.mask` |
  | Reemplazar por dato falso | Un dato inventado del mismo tipo | `group.replacementPreviews.synthetic` |
  | Tapar con negro | Un bloque negro sobre el texto | un bloque negro dibujado (`redact` no tiene texto) |

  > **Las cuatro vistas previas las calcula el Core** (ADR-170): `EntityGroup.replacementPreviews`.
  > Hasta ADR-170 la UI solo podía mostrar exacto el modo vigente, porque los formatos viven en
  > `grouping-engine` y la UI no puede importar motores (P-1); los otros tres se describían de forma
  > esquemática, y el menú se reescribía entero al elegir. **La UI no reimplementa ninguno**
  > (`React_Client.md` U-3): un ejemplo *casi* correcto es peor que ninguno — la primera versión
  > mostraba `[PERSONA 01]` para todos los tipos.
- **Acción**: crea/actualiza una **`Rule` de scope `group`** para ese grupo (ADR-087 §3.1a). **Esto cambia** respecto de la implementación vigente, que emitía `GROUP_UPDATE_REQUESTED` con `patch.replacementMode`.

  > **Por qué cambia**: `resolveMode` chequea las reglas **antes** que `group.replacementMode`, y `grouping.engine.ts:1150-1151` lo hace literal — asigna lo que el usuario eligió y una línea después lo pisa con el resultado de `resolveMode`. Con una regla de tipo vigente, el selector de la fila **es inerte**. Hoy casi no se nota porque el panel de Reglas no se usa; con §3.9/§3.10 creando reglas de rutina, pasaría a ser el comportamiento normal.

- **Undo** (§3.11): toast **solo si `group.replacementValueUserSet === true`** — cambiar el modo destruye el texto escrito a mano sin vuelta (`grouping.engine.ts:1151-1160`). En el resto de los casos no lleva toast: es la acción más frecuente de la app y es autoevidente y autorreversible con el mismo control.
- **Implementación**: Radix `Select`, presentación **ghost** (ADR-087 §3.1): sin borde ni fondo
  hasta el hover, mostrando en gris el modo vigente. Cuando existe una `Rule` de scope `group` para
  ese grupo —o sea, cuando la fila tiene decisión propia y no va a seguir a la cabecera del tipo—
  gana **un punto y peso de texto**, no un borde (ver la nota de §3.10). Ese lookup en `rules.store`
  es todo lo que hace falta: sin flag nuevo en `EntityGroup` y sin reimplementar `resolveMode`.
- **Etiqueta corta en el disparador, larga en el menú y en el nombre accesible**: el disparador de
  la fila mide 11 rem y "Ocultar parcialmente" se cortaba en "Ocultar parcialme…". El menú —donde
  el usuario lee qué hace cada modo— muestra siempre la forma larga.
- **Nota (ADR-057)**: las vistas previas vienen ya resueltas por el Grouping Engine —`replacementPreviews.placeholder` sale de la misma escalera que `replacementValue`— así que **muestran el token abreviado sin ningún cambio en este componente**. Un grupo apretado va a previsualizar `[PRS-01]` y no `[PERSONA 01]`, y eso es correcto: es exactamente lo que va a salir en el documento.

### 3.4b `PersonGenderToggle` (ADR-060 §6, forma y visibilidad por ADR-071 §1-§3, wire por ADR-069 §4)

> **Reemplaza a `PersonGenderSelect`**, que era un `Select` montado en **toda** fila `Person` sin mirar el modo. Con eso, un documento con veinte personas mostraba veinte campos que la mayoría de los usuarios no toca nunca, compitiendo con el control que sí se usa en cada grupo. ADR-071 §1-§4.

- **Props**: `groupId`, `currentGender: PersonGender | undefined` — el valor **almacenado** en el grupo (`EntityGroup.personGender` no cambió de forma, ADR-069 §4).
- **Visibilidad**: `type === EntityType.Person` **y** `replacementMode ∈ { placeholder, synthetic }` — los dos únicos modos cuyo valor depende de `personGender`. En `mask` y `redact` el control sería una palanca sin nada del otro lado. La condición vive en `isPersonGenderToggleVisible(group)` (`personGenderVisibility.ts`), función pura, y **reemplaza a las dos anteriores** (`isPersonGenderSelectVisible` + `isPersonGenderUndeterminedMarkVisible`).
  - Leer `group.replacementMode` es correcto: el motor le escribe encima el resultado de `resolveMode()` en cada mutación, así que ese campo **siempre lleva el modo efectivo**, ya resuelto contra las reglas de grupo/tipo/globales. La UI no replica la escalera de prioridades y no puede desincronizarse de ella.
- **Borde y ranura** (ADR-169 §4): el botón lleva **borde** (punteado en el estado neutro) para que se lea como botón, y ocupa una **ranura de ancho fijo siempre reservada** en la fila: cuando la visibilidad de arriba es falsa, la ranura queda vacía y nada se corre (UX-10). La visibilidad **no cambia**: sigue siendo la de ADR-071.
- **Forma**: un `<button>` del ancho de un icono que muestra el estado actual y **cicla** al siguiente con un click: `neutral → f → m → neutral`. El neutro es el estado de reposo de un grupo sin resolver, y ♀ antes que ♂ es el orden en que se conocen los símbolos.
- **Símbolos**: SVG **first-party**, los tres sobre la misma grilla de 16×16 para que el botón no salte al ciclar — `lucide-react@0.451.0` no tiene `Venus`/`Mars`, y el glifo Unicode del neutro (`U+26B2`) tiene cobertura de fuente irregular.

  | Estado | Símbolo | Forma |
  |---|---|---|
  | `f` | ♀ | círculo con cruz abajo |
  | `m` | ♂ | círculo con flecha arriba-derecha |
  | `neutral` | ⚲ | **el mismo círculo, sin apéndice** |

  **El neutro no es un símbolo de identidad de género, y eso no es negociable**: significa *sin determinar* —falta el dato, o el nombre no lo determina—, no una tercera categoría de persona. Nada de ⚧ ni equivalentes. ADR-060 §9 ya lo fijó para el valor `A` del registro ("es una propiedad del **nombre**, no un atributo de quien lo lleva") y ADR-060 §"Alternativas" rechazó por escrito agregar categorías.
- **El estado neutro ES la marca de "género sin determinar"** (ADR-071 §4, supersede ADR-060 §5): trazo atenuado frente a los estados resueltos. No hay badge separado — la marca es el control, así que el "acceso directo a corregirlo" que pedía ADR-060 §5 es el propio click.
- **El estado mostrado sale de `group.personGender`**, venga de una inferencia o del usuario: un grupo con género inferido aparece con su símbolo sin ninguna interacción previa. El control no tiene estado propio.
- **Acción**: `actions.updateGroup(groupId, { personGender: choice })`, donde `choice: PersonGenderChoice` (`"f" | "m" | "neutral"`, `Contracts.md` §8). "Sin determinar" emite el valor explícito `"neutral"` — **no** ausencia de clave — que es lo que permite distinguir "el usuario eligió volver a neutral" de "no se tocó este campo" (ADR-069 §4). El motor traduce `"neutral"` a borrar `EntityGroup.personGender`. **El wire no cambió con ADR-071.**
- **El ciclo es una función pura**, `nextPersonGenderChoice(current)` en `personGenderOptions.ts`: `apps/react-client` corre sus tests en Node sin jsdom, así que es la única forma de testearlo sin renderizar (mismo criterio que `personGenderVisibility.ts` y `entityTree.ts`).
- **ARIA** (`UX_Guidelines.md` §9): `aria-label` que nombra el estado actual **y** el siguiente (`"Género: femenino. Cambiar a masculino."`), `Tooltip` con el estado actual al hover, foco visible, contraste AA 3:1 en los dos tratamientos (resuelto y atenuado). Es un `<button>` nativo: Enter y Espacio funcionan sin código.
- **Efecto sobre el token**: el preview se actualiza en el acto igual que al cambiar de modo, y ahora **en los dos modos** — `[MUJER 03]` / `[HOMBRE 03]` / `[PERSONA 03]` en `placeholder`, y un nombre sintético del género elegido en `synthetic` (ADR-071 §5).
- **Por qué es por grupo y no un ajuste global**: el género es un atributo sensible que el token neutro ocultaba (`08_Security_Model.md` §9.1). Se divulga de a una persona por vez, con el usuario mirando. No hay —ni debe haber— una casilla que lo active sobre todo el documento. **Esto es lo único de ADR-060 §6 que ADR-071 no toca, y es su decisión de fondo.**

### 3.4c `AddEntityButton` + `AddEntityDialog` (ADR-061 §3, ruta A)

> **1.1 (ADR-229 §2):** el selector lista los tipos propios y ofrece «Nuevo tipo» en línea. Ver §13b.7.

- **Ubicación** (ADR-169 §2): **botón primario** "Agregar entidad" en la cabecera del panel (§3.1).
- **Render del diálogo** (ADR-169 §7), en dos pasos numerados:
  1. *¿Qué texto querés ocultar?* — campo de texto. Mientras se escribe (con debounce), una caja de
     **alto fijo** con scroll interno muestra dónde aparece: `findText(documentId, value)` → por
     cada `TextMatch`, la página y la frase alrededor (armada con `getPageWords` y el `wordSpan`)
     con el texto resaltado. Sin coincidencias, la misma caja dice *"No aparece en el documento"*
     **antes** de confirmar. Vacío (< 2 caracteres), un texto neutro.
  2. *¿Qué es?* — `EntityTypePicker` (§8.10) con los 13 tipos, en su caja gris.
  La advertencia de alcance (ver abajo) va **dentro de la caja de resultados**, en su estado de
  antes de escribir, con un ícono de información; ya no tiene un recuadro azul propio. La caja
  mide 128 px de alto en sus tres estados (UX §11b.18, pasada de UI de la 1.1, 2026-11-21). Pie:
  *"También podés seleccionarlo en el PDF original"*, "Cancelar" y el botón **"Agregar N
  apariciones"** con ancho mínimo fijo, deshabilitado sin coincidencias.
- **Qué decir** (ADR-174, **ADR-175 §3**), en este orden y solo con el resultado del Core —sin buscar el grupo por texto (`findAddedGroup`/`foldForLookup` se retiran, U-3)—: `heldConflictIds` no vacío → **no** hay toast de alta, se abre `ManualOverlapDialog` (§6.3) con **todos** esos ids; si no, `groupIds` no vacío → toast de alta nombrando el primer grupo del tipo pedido (o el primero); si no, `occurrenceCount === 0` → "no se encontró"; el resto rompe el invariante del Core → toast de error *"No se pudo agregar «X»."*, se retira la entrada de deshacer y se loguea.
- **Si no encontró nada o no cambió nada** (`not-found` / `no-op`): la entrada de deshacer registrada antes de agregar se retira de `history.store` (ADR-174 §4).
- **Tras agregar**: se cierra y muestra el toast de ADR-169 §7 (*"Agregaste «X» · Persona N.º 06 · N
  apariciones ocultas"*, "Ver en la lista", "Deshacer"). El N.º se lee del grupo **después** de
  `finishSession`.
- **Acción**: `actions.addManualEntity({ value, entityType })` → `ManualEntityResult` con `occurrenceCount` (errata de ADR-061 §6). El adaptador devuelve `ManualEntityResult | null`: `null` **solo** cuando no hay documento activo —un estado en el que el diálogo no puede estar abierto— y el diálogo lo trata como "no hacer nada", **nunca** como "no se encontró".
- **Sin coincidencias**: `occurrenceCount === 0` → **no se creó grupo** y el diálogo lo informa ("no se encontró ese texto en el documento"), sin cerrarse, para que el usuario corrija un typo y reintente. **No es un error y no llega por excepción**: es el valor de retorno (ADR-061 §6 y su errata). Un `try/catch` acá sería para los `InvalidInputError` reales (documento inexistente, stage inválido), que son otra cosa.
- **Con coincidencias**: `occurrenceCount > 0` → se cierra e informa éxito. El número son **apariciones del valor en el documento**, antes del dedup; no es "cuántos grupos se crearon" ni "cuántas ocurrencias se sumaron". Si el copy muestra el número, tiene que decir "se encontraron N apariciones" — decir "se agregaron N" mentiría en el caso de fusión.
- **Valor ya detectado**: se fusiona en el grupo existente en vez de duplicar — lo resuelve el dedup por identidad de ADR-038 §3, sin nada que implementar acá. Devuelve `occurrenceCount > 0` aunque el árbol no cambie, y eso es lo correcto: para el usuario la entidad quedó cubierta.
- **Advertencia de alcance en el copy**: la búsqueda es **exacta** (insensible a mayúsculas y acentos). Si el documento nombra a la persona de dos formas —"José Pérez" y "J. Pérez"— hay que agregar las dos. Decirlo en el diálogo evita el reporte de "no encontró todas". Limitación de ADR-061 §2, anotada en `Future_Ideas.md` §5.1b.

### 3.4d `NeedsReviewBadge` (ADR-094 §4)

Marca los grupos que **el detector sugirió sin estar seguro**: nacen con `enabled: false` y `needsReview: true`, así que están a la vista y **no tapan nada** hasta que el usuario decida.

- **Props**: `group: EntityGroup`. No renderiza nada si `group.needsReview` es `false`.
- **Forma** (ADR-169 §3): botón de 22 px con un `?` de ~20 px, en `--color-warning-strong` sobre fondo ámbar al ~15 %, + `Tooltip` (*"Sugerida."* + la frase de abajo). Mismo patrón que `DegradedBadge` (§3.3). **Sin diálogo**: no hay nada que explicar más allá de una frase y la acción ya existe — la casilla de la fila.
- **Dónde**: en `EntityGroupItem`, junto a las otras marcas.

**El copy no lleva jerga, y no muestra el número.** El usuario no tiene que ver "0,59" ni saber qué es un umbral de confianza: tiene que saber que **esa fila merece una mirada más que las otras**. Mismo criterio que §3.3 ya fija para el aviso de degradado.

- Tooltip: *"El detector no está seguro de que esto sea un dato personal. Revisalo."*
- `aria-label` del badge: `Revisar ${canonicalValue}: el detector no está seguro de que sea un dato personal`.

**La fila sugerida NO se atenúa.** `EntityGroupItem` aplica `opacity-50` a los grupos deshabilitados, y un grupo sugerido está deshabilitado — pero atenuarlo lo haría ver como uno que el usuario ya descartó, que es exactamente lo contrario de lo que pide atención. La atenuación pasa a aplicar solo cuando `!enabled && !needsReview`.

**El `aria-label` de la fila lo dice también** (`role="treeitem"`, §3.3): un usuario de lector de pantalla no pasa el mouse por encima de un tooltip. Se agrega ", a revisar" a la enumeración que ya arma la fila.

**La marca se apaga sola con la decisión del usuario** (ADR-094 §4): tildar o destildar la casilla limpia `needsReview` en el motor, en los dos sentidos — habilitar es aceptar la sugerencia, deshabilitar es rechazarla. La UI no hace nada especial para eso: recibe el `ENTITY_GROUP_UPDATED` y re-renderiza.

### 3.4e `EditReplacementDialog` (ADR-076, ADR-078; rediseño por ADR-169 §10)

- **Props**: `group: EntityGroup`.
- **Render**: la entidad arriba (con el aviso de espacio justo si lo tiene); el campo *"Texto de
  reemplazo"* con un **medidor de ancho fijo** a la derecha —**Entra bien / Queda justo / No entra**—
  calculado con `estimateReplacementFit(value, group.members)` (función de la UI sobre
  `estimateTokenWidth` de `@anonly/shared`, ya existente); debajo, **sugerencias más cortas** como
  botones: los niveles de la escalera de ADR-057 que vienen en
  `group.replacementPreviews.placeholderLadder` (ADR-170), sin repetir el valor vigente; y una vista
  previa *"Así queda en el documento"*: la frase de la aparición más apretada, original arriba y con el
  cambio abajo, con el reemplazo dibujado dentro del ancho del original (se achica si no entra). El
  texto que explica el medidor ocupa **dos renglones reservados** (UX-10).
- **Pie**: "Volver al calculado" a la izquierda (solo habilitado si el valor difiere del calculado;
  despacha el mismo modo, ADR-078 §3), "Cancelar" y "Guardar".
- **Acción**: `applyReplacementValue({ group, value })` (sin cambios). Confirmar cierra y muestra el
  toast *"Cambiaste el reemplazo de «X» · Ahora dice …"* con "Deshacer" (ADR-172).
- **Aviso**: *"Si después cambiás el modo de reemplazo, este texto vuelve al calculado"* (ADR-076 §3),
  fijo.

### 3.5 `GroupContextMenu`

- **Trigger**: botón `[⋯]` en `EntityGroupItem`.
- **Posición** (pedido del humano, 2026-10-05): abajo si entra; arriba si
  colisiona con el borde inferior de la ventana o de un ancestro que recorta.
  Medir el alto real con sus opciones condicionales. Reutiliza la regla de
  `ModeSelectMenu` (§3.4): si no entra entero en ningún lado, elegir el lado
  con más espacio. No desplaza la lista ni requiere scrollear para alcanzar
  un menú que puede entrar arriba.
  ADR-207 completa el caso sin lugar suficiente a ambos lados: desplazar lo
  mínimo dentro del área visible total, incluso solapando el disparador.
  Solo si excede el alto de esa área, limitar alto y habilitar scroll interno.
  Recalcular con resize, scroll y reflow, retirando listeners al cerrar.
- **Opciones, en este orden** (ADR-169 §10): Ver apariciones · Editar reemplazo… · Cambiar tipo… ·
  Fusionar con… · Dividir… · separador · **Eliminar entidad** (en rojo). "Restaurar valor calculado"
  aparece solo si `group.replacementValueUserSet`. **La fila que abrió el menú queda resaltada**
  mientras está abierto, y el panel es flotante. Toda acción confirmada muestra un toast con
  "Deshacer" (UX-11, ADR-172).
  - "Editar reemplazo…" → `EditReplacementDialog` (§3.4e). No aparece en modo `redact`.
  - "Fusionar con…" → `MergeDialog`.
  - "Dividir…" → `SplitDialog`.
  - **"Eliminar entidad"** (ADR-171) → `RemoveEntityDialog` (§3.5b, ADR-215 §2), que nombra la
    entidad y muestra que su dato queda **a la vista** en el documento → `actions.removeGroup(groupId)` (`GROUP_REMOVE_REQUESTED`).
    Toast *"Eliminaste «X» · Ya no está en la lista ni se va a ocultar"* con "Deshacer". Si en el mismo
    pedido se resolvió un conflicto `heldManual` de ese grupo (ADR-175 §1), el toast pasa a *"Eliminaste
    «X» · Lo que marcaste («Z») ahora se oculta"*. Si la eliminación deja **un choque nuevo** (ADR-178 §2: algo marcado a mano que el contenedor eliminado tapaba ahora pisa otra entidad, `Grouping_Engine.md` §13 caso 69), el toast no cambia y no se abre ningún diálogo: el choque se muestra con el aviso persistente y el ⚠ de la fila (§6.3, ADR-175 §5), y Exportar queda bloqueado (§2.5). No hace falta código nuevo, porque la UI ya reacciona a `CONFLICT_DETECTED` con `heldManual`.
  - **"Ver ocurrencias"** (ADR-084 §2) → escribe `group.canonicalValue` en `viewer.store.searchQuery`. El `DocumentSearchBox` (§5.4c) reacciona solo: busca, cuenta y deja anterior/siguiente listos para recorrer el documento resaltando cada aparición. **No se construye un popover propio**: el buscador ya scrollea, resalta y navega — el popover de la redacción anterior (que además pedía un `value` por ocurrencia, que en ese momento `OccurrenceRef` no tenía — ADR-104 se lo agregó después, por otro motivo) habría sido una segunda UI de navegación, peor que la que existe.
    - **El contador del buscador puede no coincidir con el `(N)` del grupo**, y está bien (ADR-084 §3): `findText` busca el literal, `members` son las ocurrencias agrupadas. Un grupo con aliases tiene members que la búsqueda del canónico no encuentra; y la búsqueda puede encontrar apariciones que el detector no agrupó — que es justamente el recall que ADR-061 cubre, con el "Agregar como…" de cada resultado a mano.
  - **"Cambiar tipo…"** (ADR-082 §6, rótulo por ADR-169 §10) → `ChangeTypeDialog` (§3.8) → `actions.updateGroup(groupId, { type })`.
  - **"Restaurar valor calculado"** (ADR-078 §4) → **solo** si `group.replacementValueUserSet`; despacha `actions.updateGroup(groupId, { replacementMode: <el mismo modo> })`, que recalcula el valor y apaga el flag sin API nueva.
  > La redacción anterior listaba "Editar valor canónico" (input inline) y "Eliminar grupo" como
  > deshabilitar. Ninguno se implementó así: el primero nunca existió, y el segundo lo reemplaza
  > "Eliminar entidad" de ADR-171, que sí elimina.

> **Accesibilidad**: el menú es un disclosure hecho a mano (trigger con `aria-expanded` + panel `role="group"` con botones, cierre por click-fuera/Escape/selección), sin `@radix-ui/react-dropdown-menu` — agregar esa dependencia requiere ADR (P-9/R-12). Los items se recorren con **Tab**, no con flechas.
>
> **No usa `role="menu"`/`role="menuitem"` ni `aria-haspopup`**, y es deliberado (2026-08-20). Ese rol es un contrato con el lector de pantalla: promete navegación por flechas, Home/End y foco gestionado con un solo tab stop, y nada de eso está implementado. Anunciarlo igual deja al usuario de teclado apretando flechas contra un panel que no responde — peor que no anunciar nada, porque sin el rol son botones en un grupo etiquetado y se comportan como el lector espera. `aria-haspopup="true"` sale por lo mismo: en WAI-ARIA 1.1+ es **sinónimo de `menu`**, así que reintroducía la promesa por la puerta de atrás. Si algún día entra Radix, trae el rol **y** el manejo de foco juntos, que es la única forma correcta de tener el primero.
>
> **Los roles de este menú son API de test.** Tres escenarios E2E localizan sus items por rol (`scenario-9`, `scenario-10`), y `pnpm test` **no** corre la suite E2E — así que cambiar un rol acá pasa los cuatro gates del subset pre-PR y rompe en CI. Pasó al retirar `role="menuitem"`. Quien toque estos roles corre `pnpm test:e2e` en el mismo cambio (requiere `pnpm assets:mirror` previo, ver `tests/e2e/README.md`).

### 3.5b `RemoveEntityDialog` (ADR-215 §2)

- **Trigger**: "Eliminar entidad" de `GroupContextMenu` (§3.5). Reemplaza al `ConfirmDialog`
  genérico solo para esta acción.
- **`Dialog`** de tamaño `md`, con `icon` (§8.2): una papelera sobre fondo de error atenuado. Título
  *"¿Eliminar esta entidad?"*; descripción *"Deja de ocultarse en todo el documento."*.
- **Render**, de arriba hacia abajo:
  1. `EntityLine`.
  2. Una caja con la frase de la primera aparición del grupo, en dos renglones (`ContextPreview`,
     §3.3b): **"Hoy"**, con lo que muestra el documento anonimizado —el reemplazo vigente, el bloque
     en modo `redact`, o el texto original si el grupo ya está deshabilitado—, y **"Si la
     eliminás"**, con el texto original resaltado en el color de error. Sin una aparición
     utilizable, la caja dice *"No hay una aparición para mostrar."* y la primera consecuencia no
     menciona la cantidad.
  3. Tres consecuencias, en este orden. La primera va en el color del texto principal y con el ícono
     en `--color-error`; las otras dos, en texto secundario.
     - *"**Su texto queda a la vista** en el documento exportado, en las N apariciones."* Con una
       sola: *"…en su única aparición."*
     - *"Sale de la lista de entidades."*
     - *"Si un nuevo análisis la vuelve a encontrar, sigue eliminada."*
- **Pie**: a la izquierda, *"Podés deshacerlo con Ctrl+Z"*, con la misma pista de los toasts de
  edición (§8.6). A la derecha, "Cancelar" y **"Eliminar"** (variante `danger`, con ícono de
  papelera).
- **Foco**: al abrirse, no cae en "Eliminar".
- **Acción**: al confirmar, lo mismo que antes (ADR-171 §5): `RULE_DELETED` de la regla de grupo si
  existe y `GROUP_REMOVE_REQUESTED`, en un mismo punto de deshacer. Los toasts de §3.5 no cambian.

### 3.8 `ChangeTypeDialog` (ADR-082 §6)

> **1.1 (ADR-229 §2 y §3):** el selector lista los tipos propios y ofrece «Nuevo tipo» en línea. Ver §13b.7.

- **Props**: `groupId`, `currentType`, `canonicalValue`.
- **Render** (ADR-169 §10): la entidad arriba (punto de color, nombre, "Persona N.º 06 · N apariciones"); `EntityTypePicker` (§8.10) con el tipo actual marcado "Actual" y no seleccionable; una caja **"Cómo queda"** de alto fijo con el token antes → después (**`[PERSONA 06]` → `[ORGANIZACION 03]`**, calculado por el Core con `previewEdit({ kind: "type", … })`, ADR-170) y, si deja de ser `Person`, *"El género se borra: solo se usa para personas"*. Botón "Cambiar tipo" (ancho fijo).
- **Acción**: `actions.updateGroup(groupId, { type })`. Un tipo igual al vigente es no-op (el motor no emite nada, ADR-082 §1) y el diálogo además se ahorra el viaje. Confirmar cierra y muestra toast con "Deshacer" (ADR-172): título *«{valor}» ahora es {Tipo}* y detalle *«Se reemplaza como {token}.»*, con el token de la vista previa del Core (lienzo de la 1.1). Con un tipo nuevo creado en el mismo paso (§13b.7) el Core no lo pudo previsualizar, y el detalle dice si el tipo es solo de este documento o quedó guardado.
- **Las ranuras de la caja "Cómo queda"** (alto fijo, UX-10): el género que se borra y, debajo, qué pasa con «Dato falso»: *"Sigue en «Dato falso»."* si el tipo destino lo admite y la entidad lo usaba, o el aviso de que pasa a «Etiquetar» si el destino es un tipo propio (ADR-229 §3). Vacías cuando no aplican.
- **Por qué existe**: el tipo no es una etiqueta suelta — gobierna el token del documento anonimizado, su numeración por tipo, qué regla de scope `type` aplica y de qué pool sortea el sintetizador. Un tipo equivocado produce un documento que **afirma algo falso** sobre el dato que ocultó.

### 3.6 `MergeDialog`

- **Props**: `sourceGroupId`.
- **Comportamiento** (ADR-169 §10): la entidad de origen arriba; debajo, una lista de **alto fijo** con
  scroll y un filtro, con las demás entidades del mismo `EntityType` (N.º, nombre, apariciones) y una
  casilla cada una — se eligen **una o varias** de una vez (reemplaza a las filas de `Select` con
  "+ Agregar otro grupo"). Una caja **"Resultado"** de alto fijo muestra cómo queda —nombre, N.º,
  apariciones y token— calculado por el Core con `previewEdit({ kind: "merge", … })` (ADR-170); sin
  selección, un texto neutro en la misma caja. La UI pone primero en `targetGroupIds` al elegido de
  menor `indexInType`: el sobreviviente conserva el `id` del primero y el menor número de todos
  (ADR-170 §2), así que el `id` que queda es el del número que queda.
- **Acción**: `actions.mergeGroups(sourceGroupId, targetGroupId)`, una vez por cada paso de
  `mergePlan(sourceGroupId, targetGroupIds)`. **El contrato no cambia**: `GROUP_MERGE_REQUESTED`
  sigue siendo 1→1 (`Contracts.md`) y la UI emite N-1 requests contra el mismo destino. Es seguro
  en fila porque `applyGroupMerge` corre síncrono (no hay `await` en su cuerpo) y porque el grupo
  que sobrevive es el `target`, que conserva su `id` — el destino de los pasos siguientes existe
  todavía. Cada paso se queda con `min(index)`, así que el resultado conserva el menor de todos.
- **Feedback**: el diálogo se cierra y muestra el toast *"Fusionaste N entidades en «X» · Persona N.º 01 · M apariciones"* con "Deshacer" (ADR-172). Botón "Fusionar N entidades" con ancho mínimo fijo.

### 3.7 `SplitDialog`

- **Props**: `groupId`.
- **Comportamiento** (ADR-169 §10): lista de `members` con casilla; por cada una, la página, la frase
  alrededor con el valor tal como aparece (ADR-104, ADR-105) y su origen (*Detectado / Agregado por
  vos*). Debajo, dos tarjetas: **"Se quedan en N.º 02"** → **"Pasan a una nueva: Persona N.º NN"**, con
  los conteos al día; el N.º nuevo sale de `previewEdit({ kind: "split", … })` (ADR-170). Una ranura de
  alto fijo muestra la nota *"La entidad nueva toma el próximo número libre y mantiene el modo de
  reemplazo de la original"* o, si se marcaron todas, el error *"Tiene que quedar al menos una
  aparición en N.º 02"* (UX-10).
- **Acción**: `actions.splitGroup(groupId, selectedOccurrenceIds)`.
- **Feedback**: se cierra y muestra el toast *"Dividiste «X» · N apariciones pasaron a Persona N.º NN"* con "Deshacer" (ADR-172).

---

### 3.9 `DocumentModeSelect` (ADR-087 §3, nivel documento)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.2 (`DocumentModeCard`): una tarjeta de un renglón, ámbar con «N editadas»; sin «Iniciales».

- **Stores**: `rules` (la `Rule` de scope `global` vigente, y el conteo de reglas de `type`/`group`
  para el estado de precaución).
- **Ubicación**: franja propia **arriba del árbol y fuera** de él, no como fila del árbol.
- **Render**: label "Todo el documento" + `Select` con las opciones de §3.4.
- **Tratamiento visual** (ADR-087 §3.1): **borde sólido + label explícito**. Es el control de mayor
  alcance, así que es el que más deliberado tiene que verse accionar. Estar fuera del árbol es
  parte del tratamiento: no puede confundirse con una fila.
- **Estado de precaución** (ADR-087 §3.3a, forma por ADR-169 §5): la franja tiene **siempre dos
  líneas** (UX-10). Neutra: la segunda dice *"Se aplica a todas las entidades."* en gris, con ícono
  de información. Con alguna `Rule` de scope `type` o `group` vigente, **la caja entera** pasa a
  ámbar (fondo `warning` al ~15 %, borde `warning-strong`) y la línea dice *"N entidades tienen modo
  propio: cambiar este modo las pisa."*, con ícono de advertencia. Reemplaza al borde izquierdo de
  acento con una línea que aparecía. **Nunca señala solo con color**: ícono + texto además del acento.
  - Usa **`--color-warning-strong`** (§10), **no** `--color-warning`, que no llega al contraste
    mínimo de elementos no textuales.
  - **Ámbar y no rojo**: la acción es reversible y no toca el documento, solo los ajustes.
- **Acción** (ADR-087 §3.1b regla 3): **borra las `Rule` de scope `type` y `group`** y
  crea/actualiza la de scope `global`. Barre absolutamente todo — es lo que "todo el documento"
  significa.
- **Confirmación**: solo si existe alguna `Rule` de scope `type` o `group`; el diálogo **nombra lo
  que va a romper**, con los conteos. Sin ajustes previos aplica directo.
- **Undo** (§3.11): toast de 5 s, **con snapshot** de las reglas borradas.

### 3.10 `TypeModeSelect` (ADR-087 §3, nivel tipo)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.2: el mismo dibujo que el de la fila, con borde y fondo; el color queda en la banda.

- **Props**: `type`, `groups` (los del tipo, para computar el estado mixto).
- **Stores**: `rules` (la `Rule` de scope `type` vigente para ese `EntityType`, y las de scope
  `group` de sus grupos).
- **Ubicación**: en la cabecera de `EntityTypeGroup` (§3.2).
- **Tratamiento visual** (ADR-087 §3.1): **chip con relleno gris** (`bg-tertiary`) y una barra de
  acento a la izquierda con el color de categoría del tipo (§9). Se lee como parte del encabezado,
  no de las filas que agrupa.

  > **Lo que separa los tres niveles es el relleno, no el borde.** Una primera implementación usó
  > `ring-1 ring-border` acá y también en la fila con decisión propia: verificado en el browser, los
  > dos eran indistinguibles — exactamente la confusión de alcance que estos tratamientos existen
  > para evitar. Quedan tres rellenos distintos: **blanco con borde** (documento), **gris**
  > (tipo), **transparente** (fila).
- **Estado mixto**: cuando los grupos del tipo **no comparten** `replacementMode`, muestra
  `Varios ▾`. El menú es el normal — con la acción de abajo, cualquier opción uniforma el tipo, así
  que **no hay un ítem especial de "aplicar a todos"**. `Varios` es un estado de display puro.

  > **"Varios" y no "Personalizado"**: `ReplacementModeSelect` (§3.4) **ya usa "Personalizado"**
  > para otra cosa — el `replacementValue` editado a mano (ADR-078 §1). Reusarlo acá pondría dos
  > significados en la misma palabra, en la misma columna, a dos filas de distancia. Además
  > "Personalizado" describe un *origen* y lo que la cabecera comunica es un *estado*.

- **Acción** (ADR-087 §3.1b regla 2): **borra las `Rule` de scope `group` de los grupos de ese
  tipo** y crea/actualiza la de scope `type`.
- **Confirmación**: solo si algún grupo del tipo tiene `Rule` de scope `group`.
- **Undo** (§3.11): toast de 5 s, **con snapshot** de las reglas borradas.

### 3.11 Deshacer (ADR-087 §3.3, mecanismo por ADR-172)

**La fricción escala con lo que hay en juego.** Ningún nivel confirma cuando no hay nada que romper:

| Nivel | Confirmación | Toast "Deshacer" (5 s) | `Ctrl+Z` |
|---|---|---|---|
| `ReplacementModeSelect` (§3.4) | nunca | solo si `replacementValueUserSet === true` | sí |
| `TypeModeSelect` (§3.10) | solo si el tipo tiene reglas de grupo | siempre | sí |
| `DocumentModeSelect` (§3.9) | solo si una regla de tipo o de grupo toca alguna fila (ADR-250 §3) | siempre | sí |
| Menú ⋯ (§3.5) y agregados (§3.4c, §5.4b, §5.4c) | solo "Eliminar entidad" | siempre | sí |

- **Un solo mecanismo** (ADR-172): `history.store` (`React_Client.md` §3.6c). Toda acción de edición
  llama a `record(label)` antes de emitir; el "Deshacer" del toast y `Ctrl+Z` llaman a `undo()`. El
  toast ya **no** carga un snapshot de reglas: el punto de restauración del Core incluye las reglas, y
  deshacer un barrido las recrea todas.
- **Toast y no `ConfirmDialog` como mecanismo principal**: una confirmación por cada cambio de modo
  se vuelve ruido que se aprende a saltear. La confirmación queda para los dos barridos (cuando barren
  algo) y para eliminar.
- **Por qué la fila normalmente no lleva toast**: es la acción más frecuente de la app, y es
  autoevidente y autorreversible con el mismo control. Un toast por cada una arrastra consigo la
  credibilidad de los otros. Se deshace igual con `Ctrl+Z`.

---

## 4. Componentes de Reglas — **retirados** (ADR-087 §3)

`RulesPanel`, `RuleItem`, `RuleCreatorDialog` y `RuleEditorDialog` **se retiran del catálogo y del
layout**. El panel ocupaba la mitad de la barra lateral (`sectionHeights: [423, 422]`) y con cero
reglas —el caso normal— mostraba la frase "Aún no hay reglas" en 422 px de la región crítica.

Su función completa la cubren dos componentes nuevos en `entities/` (§3.9, §3.10) más el selector
de fila que ya existía (§3.4), ahora escribiendo la regla de scope `group`:

| Retirado | Lo reemplaza |
|---|---|
| `RulesPanel` (sección "Global") | `DocumentModeSelect` (§3.9) |
| `RulesPanel` (sección "Por tipo") | `TypeModeSelect` (§3.10) |
| `RulesPanel` (sección "Por grupo") | `ReplacementModeSelect` (§3.4), que **pasa a escribir esa misma regla** (§3.1a de ADR-087) |
| `RuleCreatorDialog` / `RuleEditorDialog` | — (no hay modal: el control *es* el selector) |
| `RuleItem` | — (no hay lista de reglas; el estado mixto se lee en la cabecera, §3.10) |

**`rules.store` se conserva** (`React_Client.md` §3.3), y pasa a usarse **más** que antes: los tres
selectores del árbol crean, editan y borran `Rule` por las mismas acciones de siempre, y el estado
visual de cada nivel (borde de fila, `Varios`, acento de precaución) se **deriva** de qué reglas
existen. Lo que se retira es la superficie de UI, no el modelo.

---

## 5. Componentes del Visor

### 5.1 `ViewerModeToggle` (ADR-087 §2, reemplaza a `SideBySideViewer`)

- **Stores**: `viewer` (modo activo), `pipeline` (para el gate de `Ready`).
- **Render**: toggle de dos posiciones `( Original | Anonimizado )` sobre un **único** `PdfViewer`.
- **Props**: ninguno (todo vía store).
- **Gate duro**: la posición "Anonimizado" está **deshabilitada mientras `stage !== Ready`**, con
  el texto *"Disponible cuando termine el análisis"*. Antes de `Ready` los `replacements` no
  existen y el render anonimizado es **idéntico al original** (`core/Render_Engine.md` §13 caso 1);
  mostrarlo bajo ese rótulo es el defecto de seguridad que ADR-087 Contexto §3 documenta.
- **Continuidad**: conmutar **no** mueve página, scroll ni zoom (`UX_Guidelines.md` §5.5). Un salto
  de posición rompe la comparación por alternancia, que es lo que reemplaza al lado a lado.
- **Atajo**: `Cmd/Ctrl+D`.

> **Retirados junto con el lado a lado**: `SideBySideViewer`, `ScrollSyncToggle` (§5.6) y
> `scrollSyncController`. Con un solo panel no hay dos scrolls que sincronizar. `settings.
> scrollSyncEnabled` se retira de `settings.store`; `viewer.visibleRange`/`currentPageIndex` dejan
> de ser por `kind`.
>
> **ADR-054 y ADR-056 no quedan invalidados**: existían porque dos paneles independientes pedían
> renders que se pisaban. Con un panel el problema **deja de existir** en vez de resolverse.
> `RENDER_REQUESTED.kind` sigue requerido y sin cambios — ahora lo determina el toggle.

### 5.2 `PdfViewer`

- **Props**: **ninguno** (ADR-087 §2). El `kind` sale de `viewer.store.mode` — hay un solo `PdfViewer` y lo que muestra lo decide el `ViewerModeToggle` (§5.1).
- **Stores**: `viewer`, `entities` (para highlights en `original`), `document`, `pipeline`.
- **Comportamiento**: usa `PageVirtualizer` para renderizar solo visibles. Escucha `PREVIEW_UPDATED` via `viewer.previewByPage[kind]` (sigue siendo **por `kind`**, `React_Client.md` §3.5: las dos vistas tienen imágenes distintas de la misma página, y conmutar el toggle pinta la cacheada sin esperar un render nuevo) y pasa el `blobUrl` al `PageCanvas` correspondiente. **Desde ADR-213, «la cacheada» es la que está a la escala del zoom**: al pasar a Original, si su imagen quedó a otra escala, la página sigue mostrando la anonimizada hasta que llega la nítida, con un tope de medio segundo, y mientras tanto su capa de selección queda inerte. Al pasar a Anonimizado nunca se muestra la imagen original: se pinta la anonimizada que haya, o el estado de carga. Para que eso sea raro, cada zoom actualiza las dos vistas. Reglas exactas en `React_Client.md` §7.
- **La barra con el buscador solo se monta en `original`**: el rótulo del lado lo dice el toggle, así que repetir "Documento original" al lado de un toggle que ya dice "Original" sería decir lo mismo dos veces en la misma línea.
- **Eventos** (reconciliados por ADR-036 §5, reescrito por ADR-037, `kind` agregado por ADR-056 §1/§2):
  - Cambio de `visibleRange` → `actions.requestRender(pageIndices, kind)` — **con el `kind` de este panel**: el motor renderiza solo ese lado. Antes se emitía sin `kind` y Render producía original y anonimizado, lo que con scroll independiente (ADR-054) hacía que scrollear este panel refrescara el otro.
  - Cambio de `zoom` → escala **CSS/canvas** del bitmap ya renderizado de inmediato (feedback durante el gesto) y, tras 150 ms sin nuevos ticks, `actions.requestRender(visibleRange, kind, "preview", previewScale × zoom)` para un **re-render real** (ADR-037 §1/§5, supersede ADR-036 §6). El `PREVIEW_UPDATED` resultante reemplaza el bitmap CSS transitorio por el nítido.
  - Primer render al observar `Ready` (`readyRenderTrigger.ts`) → también con el `kind` de este panel.
  - **El `kind` sale de la posición del `ViewerModeToggle`** (§5.1, ADR-087 §2), nunca inferido de otra cosa. `RENDER_REQUESTED.kind` sigue requerido y con la misma semántica de ADR-056 §2: se renderiza exactamente el lado que se está mirando. Antes de ADR-087 el `kind` era una prop fija por panel y la regla era "nunca derivarlo de `settings.scrollSyncEnabled`"; con un solo panel esa fuente de verdad alternativa ya no existe.

### 5.3 `PageVirtualizer`

- **Props**: `pageCount`, `renderItem: (index) => ReactNode`, `visibleRange`, `slots`, `pageWidth`, `onVisibleRangeChange`, `onCurrentPageIndexChange`, `scrollRequest?`. **Sin `scrollToPageIndex`** (ADR-054 §6) y **sin `scrollSync` ni `kind`** (ADR-087 §2): con un solo panel no hay seguidor ni sincronización que instanciar, y `kind` solo servía para identificarse ante el controller.
  - Se retira con `scrollSync` el `ResizeObserver` que detectaba el panel volviéndose visible (alto 0 → alto > 0) para realinearlo: sin panel oculto no hay transición que observar.
  - `pageWidth` (post-Hito 10.7, hallazgo post-`APPROVED` 2026-08-15): el ancho de página en CSS px, mismo `pageWidth` que `PdfViewer` ya calcula. El contenedor con scroll lo usa como `width: max(pageWidth, 100%)` — no el 100% implícito de un bloque — para que a zoom alto, cuando `pageWidth` supera el ancho del panel, el contenedor **crezca** en vez de dejar que `PagePhantom` (`inset-x-0`) centre por flex un `renderItem` más ancho que él: ese centrado desborda por igual a los dos lados, pero un navegador en LTR solo cuenta el desborde a la **derecha** como `scrollWidth` — el borde izquierdo de la página queda a `scrollLeft` negativo, inalcanzable. Con el contenedor ya del ancho correcto, todo el desborde cae a la derecha y se alcanza scrolleando.
  - `slots` (ADR-190 §4, 2026-09-29; reemplaza a `pageSize`): la geometría por fila que calcula `pageSlots.ts`, una función pura con test. Cada fila es la página más, si la página está marcada con `unreadableInk`, la franja fija del aviso arriba de la imagen (§5.4). Las filas dejan de tener alto uniforme. Con `slots` se calculan la altura total, la página actual (`computeCurrentPageIndexFromScroll`) y el destino de un salto (`scrollTopForPage`, que suma las franjas de las páginas anteriores). **Anclaje del scroll (decisión del humano, 2026-09-29):** cuando `slots` cambia porque una página gana o pierde la franja (en la práctica, durante un `reanalyze` de OCR), `PageVirtualizer` conserva lo que el usuario está mirando. Toma la fila visible de arriba antes del cambio y su desplazamiento dentro de la vista, y después del cambio ajusta `scrollTop` para que esa fila quede en el mismo lugar. Si la franja cambia en la propia fila de arriba o por debajo de ella, no hay corrección. El cálculo vive en una función pura con test.
  - `onVisibleRangeChange`: reporta al rango que detecta el `IntersectionObserver` (rango de **montaje** únicamente, ADR-054 §5) — cierra el loop de "usa `IntersectionObserver` para detectar visibilidad" hacia el estado controlado por `PdfViewer`.
  - `onCurrentPageIndexChange(pageIndex)`: página actual derivada por geometría de scroll (ADR-054 §5), reportada solo cuando cambia.
- **Comportamiento**: mantiene un pool de `<canvas>` reutilizables. Calcula el scroll height total como la suma de las filas de `slots`. Solo renderiza items en `visibleRange` + 1 antes + 1 después. El contenedor con scroll es `overflow-auto` en los dos ejes (antes solo `overflow-y-auto`; el eje horizontal lo necesita `pageWidth` arriba).
- **Performance**: usa `IntersectionObserver` para detectar visibilidad y `requestAnimationFrame` para scroll suave.
- **Alcance del `IntersectionObserver` (ADR-054 §5)**: decide **únicamente el rango de montaje**. Reducir el conjunto de índices que reporta a `min..max` es correcto para eso —un conjunto transitoriamente no contiguo monta una página de más, que es inofensivo— pero **no** sirve para derivar la página actual: ahí un índice viejo colapsaba el rango a `start: 0`. La página actual se calcula de la geometría del scroll (`React_Client.md` §3.5).

### 5.4 `PageCanvas`

- **Props**: `pageIndex`, `kind`, `blobUrl?`.
- **Render**: `<canvas>` con dimensión correcta. Si `blobUrl`, dibuja la imagen.
- **El resaltado de entidades del original no va en el `<canvas>`** (pasada de UI de la 1.1, 2026-11-21). Lo dibuja `WordSelectionOverlay` (§5.4b) con las cajas de cada aparición (`OccurrenceRef.bbox` o sus `fragments`), las mismas que ya usa el tooltip. La imagen del original sigue saliendo sin `annotations`, así que vale la condición de ADR-056 §3: un reanalyze no cambia sus píxeles. Cambiar un grupo repinta el resaltado al instante, sin pedir otra imagen.
- **Skeleton**: si `!blobUrl`, dibuja skeleton gris con dimensión.
- **Página con contenido que no se pudo leer (ADR-190 §4)**: si la página tiene `unreadableInk` y **ninguna entidad**, se muestra el aviso *"Esta página tiene contenido que no se pudo leer. Revisala: si tiene datos sensibles, no se van a tapar solos."*. Una página tiene entidad si algún grupo no eliminado (ADR-171) tiene una ocurrencia en ella, sea automático o manual, habilitado o no. **El aviso va en una franja fija justo arriba de la imagen de la página, fuera de ella**, para no tapar el contenido que pide revisar (decisión del humano, 2026-09-29; antes era una barra superpuesta a la parte inferior de la imagen). La franja queda reservada, con alto fijo, en toda página marcada con `unreadableInk`. Cuando la página recibe una entidad, el texto desaparece pero la franja sigue reservada hasta que cambie la marca, así que agregar o quitar entidades no desplaza el layout (UX-10). La marca cambia solo con un `reanalyze` de OCR o con un documento nuevo, y en ese momento se recalcula el layout de todas formas.
- **Las dimensiones del `<canvas>` solo se asignan cuando cambian (ADR-056 §5)**. Asignar `canvas.width`/`canvas.height` **borra el bitmap aunque el valor sea idéntico** — es comportamiento del estándar HTML, no del navegador. Como el `blobUrl` cambia en cada `PREVIEW_UPDATED` aunque los píxeles sean los mismos (el motor acuña un `URL.createObjectURL` nuevo también en aciertos de cache, ADR-056 §6), asignarlas incondicionalmente al re-ejecutarse el efecto dejaba la página en gris hasta que la `Image` nueva terminaba de cargar: ese era el parpadeo constante que se veía al scrollear. La comprobación va en una **función pura testeable en Node** (los tests de `apps/react-client` corren sin jsdom), no en un `if` inline sin cobertura.
- **Interacción**:
  - Hover sobre highlight → tooltip.
  - Click en highlight → selecciona grupo en `entities` store + scroll into view en `EntitiesPanel`.

### 5.4b `WordSelectionOverlay` (ADR-061 §3/§4, ruta B)

> **1.1 (ADR-229 §2):** el selector lista los tipos propios y ofrece «Nuevo tipo» en línea. Ver §13b.7.

- **Solo sobre el panel `original`.** En el `anonymized` el texto visible puede ser un reemplazo, y señalarlo no significaría nada.
- **Resaltado de entidades** (`UX_Guidelines.md` §5.2): en el `original`, cada aparición de cada grupo lleva una caja con el color de su tipo (`typeColor`, §9). Un grupo activo tiene borde y un relleno suave. Uno desactivado tiene borde punteado gris, sin relleno. La aparición bajo el tooltip lleva el relleno más fuerte, y también las del grupo que se acaba de elegir con un clic mientras su fila se ilumina en el panel (`entities.store.flashGroupId`). Las cajas no reciben eventos (`pointer-events: none`): la selección y el tooltip siguen funcionando igual. No se dibuja con la página `inert` (ADR-213 §6), ni en el `anonymized`, ni con `settings.highlightEntities` apagado (§13b.8).
- **Interacción**: click sobre una palabra, o arrastre de un recuadro sobre varias. Al soltar, aparece el globo flotante "Agregar «X» como…" con `EntityTypePicker` (§8.10), el conteo de apariciones y "Cancelar" / "Agregar". El globo se ubica con la regla de ADR-207 (`observeMenuLayout`, anclado al recuadro de la selección): abajo si entra, arriba si entra ahí; si no, se corre lo mínimo para quedar entero dentro del visor, y con scroll propio si es más alto. Sin esto, en una ventana baja sus botones quedaban fuera del visor y alcanzarlos movía el documento. Lo cubre `tests/e2e/selection-popover-placement.spec.ts`.
- **La selección persiste** (ADR-169 §7): el recuadro de lo señalado se dibuja con **borde punteado de acento animado** (`prefers-reduced-motion`: borde quieto) y **no desaparece** hasta que se agrega la entidad, se cancela, se hace otra selección, se presiona Escape, se conmuta a Anonimizado o se cierra el documento.
- **Descubrimiento** (ADR-169 §7): `SelectionHintCard`, tarjeta flotante sobre el visor —solo con el toggle en Original— con una animación del gesto de clic y arrastre, *"Agregá entidades desde el documento"* y "Entendido". Al cerrarla no vuelve (`settings.store.dismissedHints`, persistido).
- **Cómo resuelve qué se señaló**: **hit-test contra `Page.words`, no selección de texto**. El overlay traduce coordenadas de pantalla a coordenadas de página y aplica `wordsInRect(words, rect)` (función pura de `@anonly/shared`). Los datos salen de `actions.getPageWords(pageIndex)` — el adaptador (`actions.ts`) resuelve el documento activo por su cuenta, mismo criterio que el resto de `actions.*` (§3.4c).
- **Por qué no una capa de texto de pdf.js**: en un PDF escaneado **no hay texto** — es una foto —, y es justo donde más falta hace corregir a mano. Las palabras de OCR tienen bbox igual que las de PDF, así que el hit-test no distingue el origen y no hay una rama por tipo de documento. Además evita meter pdf.js en el cliente y una copia del texto original en el DOM (ADR-061 §4).
- **Coordenadas**: usa `getPageSize` para el mapeo, **no** la estimación de `pageLayout.ts`. Con zoom, el factor de escala del visor entra en la misma transformación.
- **La selección se recorta a UN renglón** (ADR-114 §1): de las palabras que el rectángulo tocó se conserva la corrida con más **área seleccionada**, y una corrida se corta cuando aparece una palabra no señalada o cuando la `x` **retrocede** (el retorno de carro). El renglón no se re-deriva acá: `Page.words` ya viene agrupado por renglón (ADR-110/ADR-113), y las dos condiciones hacen falta porque dos renglones seguidos de la misma columna son contiguos en ese array. **El desempate es por área, no por cantidad de palabras**: dos renglones de cuatro palabras empatan, y el que el usuario cubrió es el que vale.
  - **Por qué**: el valor se arma con `join(" ")` y `findLiteral` exige sub-tokens consecutivos de una misma línea (ADR-089 §1), así que un valor de dos renglones **no puede matchear nunca**. Medido sobre el sello de un fallo escaneado, donde los renglones están a 4–6 pt: con el rectángulo justo la frase se encuentra en 18/18 páginas; con 4 pt de holgura, en 0/18.
- **Acción**: `actions.addManualEntity({ value, entityType })` con el texto de las palabras señaladas. **Se espera el resultado** y se pasa por `manualEntityFeedback` —el mismo helper de §3.4c—: con `not-found` el popover queda abierto con "No se encontró ese valor en el documento"; con `added` se cierra (ADR-114 §2). Antes era una promesa suelta, así que encontrar 18 apariciones y no encontrar ninguna se veían igual.
- **Tras agregar**: el toast de ADR-169 §7 (*"Agregaste «X» · Persona N.º NN · N apariciones ocultas"*, "Ver en la lista", "Deshacer"). El recuadro punteado se retira recién ahí.

### 5.4c `DocumentSearchBox` (ADR-061 §8)

> **1.1 (ADR-229 §2):** el selector lista los tipos propios y ofrece «Nuevo tipo» en línea. Ver §13b.7.

> **Ancho de la barra (2026-10-01).** El conmutador de vista se centra recién desde 1536 px de ventana (`2xl`). Por debajo, la lupa toma todo el espacio que sobra, y por debajo de 1400 px (ADR-256 §2; antes, 1160) el contador de resultados queda solo para lectores de pantalla. Desde ADR-256 la lupa comparte la barra con el nombre y «Exportar»: por debajo de 1240 px la parte izquierda mide 300 px y el estado terminado se ve como una tilde. Con tres columnas simétricas el campo de texto medía 0 px a 1024 px, el ancho mínimo de la ventana. Lo cubre `tests/e2e/search-box-narrow-window.spec.ts`.

- **Ubicación** (ADR-169 §7): a la izquierda de la barra del visor, **siempre visible y habilitada, en Original y en Anonimizado** — antes aparecía y desaparecía al conmutar. Campo *"Buscar en el documento"*, un contador en **ranura de ancho fijo** (desde 1400 px) y un botón **"+ Agregar"** aparte, habilitado cuando hay resultados.
- **La consulta vive en `viewer.store.searchQuery`** (ADR-084 §1), no en el estado local del componente: "Ver ocurrencias" del panel de entidades (§3.5) la escribe desde el otro extremo del árbol. **No es por panel** —a diferencia de `currentPageIndex`/`visibleRange` desde ADR-054 §1— porque el buscador existe una sola vez, sobre el `original`. El resto de su estado (matches, `activeIndex`, el tipo del "Agregar como…") **sigue siendo local**: es trabajo interno suyo.
- **Acción**: `actions.findText(query)` → `TextMatch[]` con bbox por coincidencia (el adaptador resuelve el documento activo por su cuenta, igual que `getPageWords`/`getPageSize`). Consulta **sincrónica** y de solo lectura: buscar no crea grupos ni modifica la sesión (errata de ADR-061 §8).
- **El debounce es de este componente**: `findText` es sincrónica y recorre todas las palabras del documento en el main thread, así que una llamada por tecla se nota en documentos largos. El Core no amortigua —es una función de consulta, sin estado ni cache (`Regex_Engine.md` §12)—, así que la caja de búsqueda debe hacerlo, mismo criterio que el re-render del zoom (§5.5). Los resultados vienen en orden documental, así que "anterior/siguiente" navega el array tal cual, sin re-ordenar.
- **Render**: contador de resultados, navegación anterior/siguiente con scroll a la página, y resaltado del match activo sobre el canvas (reusa el mismo overlay de §5.4b). **La lista de resultados** (ADR-169 §7) muestra por cada uno la página, la frase alrededor (`getPageWords` + `TextMatch.wordSpan`) con la coincidencia resaltada y su estado: **oculto como <Tipo> N.º NN** —el match cae sobre un miembro de un grupo **habilitado**; se compara contra `OccurrenceRef.fragments` cuando existen (ADR-074), nunca contra la envolvente— o **Sin ocultar**. El encabezado resume "N ocultos · M sin ocultar", ambos siempre presentes. **Un grupo deshabilitado no oculta** (`Contracts.md` §5: `enabled: false`, incluidas las sugerencias con `needsReview`, «no tapan nada»; decisión del humano, 2026-09-30): un match que cae sobre él cuenta como **sin ocultar** y la fila lo aclara con "Sin ocultar · <Tipo> N.º NN desactivada". Esa fila **no** ofrece "Agregar como…", porque agregar el valor no activaría el grupo; se activa desde el árbol. Si el match cae sobre un grupo habilitado y sobre uno deshabilitado, gana el habilitado.
- **Tercera vía de agregado**: cada resultado **sin ocultar** ofrece "Agregar como…", que abre `EntityTypePicker` en un **globo flotante** (no expande la fila, UX-10) y llama a `addManualEntity`; al terminar, el toast de ADR-169 §7. Es la misma búsqueda literal que alimenta el agregado manual (ADR-061 §8), con **una** diferencia deliberada desde ADR-089 §2: la lupa acepta que el último sub-token de la consulta sea un **prefijo** (`Eta` resalta `Anabella`), y `addManualEntity` **no**. **Agrega todas las apariciones del valor, no solo el resultado clickeado** — `addManualEntity` recorre el documento entero, que es el comportamiento correcto para una entidad manual; el copy debe decirlo para que no se lea como que anonimiza solo esa coincidencia. Esas dos frases juntas son la razón de la asimetría: con prefijo en las dos, agregar `Eta` taparía cada `Anabella` del expediente. **Consecuencia visible**: un resultado resaltado por prefijo puede no ser agregable con ese mismo texto — el usuario tiene que agregar la palabra completa.
- **Dónde se abren los globos** (ADR-207): el de "+ Agregar" cuelga del campo y el de un resultado, de la lista. Los dos se ubican con `observeMenuLayout`: abajo si entra, arriba si entra ahí; si no, se corren lo mínimo para quedar enteros en la ventana, aunque tapen parte de la lista, y con scroll propio si son más altos. Con la ventana de 720 px, el globo de un resultado dejaba sus botones 38 px por debajo del borde. Lo cubre `tests/e2e/search-popover-placement.spec.ts`.

### 5.5 `ZoomControls`

- **Botones** (ADR-169 §9): `−`, el porcentaje (ancho fijo) y `+`. **Sin botón de restablecer**: lo hace `Cmd/Ctrl+0`.
- **Pellizco del trackpad y `Ctrl + rueda`**: el `PdfViewer` registra `wheel` con `{ passive: false }` (React no lo permite en `onWheel`: va por `addEventListener` en un efecto) y, si `event.ctrlKey`, hace `preventDefault()` y ajusta el zoom proporcional a `deltaY`, dentro de los mismos límites que los botones. Pasa por el mismo `viewer.setZoom` y el mismo debounce de re-render.
- **Atajos**: `Cmd/Ctrl++`, `Cmd/Ctrl+-`, `Cmd/Ctrl+0`.
- **Acción**: `viewer.setZoom(newZoom)` (aplica el escalado CSS inmediato vía `PdfViewer` §5.2); el re-render real se dispara con debounce, no en cada click/atajo individual (`ZOOM_RERENDER_DEBOUNCE_MS = 150 ms`, ADR-037 §5).

### 5.6 `ScrollSyncToggle` — **retirado** (ADR-087 §2)

Control de la sincronización de scroll entre los dos paneles del lado a lado. Sin lado a lado no
hay nada que sincronizar: se retira junto con `SideBySideViewer` y `scrollSyncController`.

---

## 6. Componentes de Conflicto

### 6.1 `ConflictBadge`

- **Render**: icono ⚠ con tooltip "Conflicto".
- **Click**: abre `ConflictDialog`.

### 6.2 `ConflictDialog`

> **1.1 (ADR-229 §6):** un conflicto entre dos formatos nombra los dos y su origen. Ver §13b.8.

> **Recorrido desde «Resolver» (2026-10-01, pedido del humano).** El «Resolver» del globo de Exportar (§2.5) ya no abre un solo conflicto: arma la cola de **todos** los conflictos pendientes que no son `heldManual`, en el orden del árbol (`pendingConflictIdsInTreeOrder`), y el diálogo los muestra uno detrás del otro. A la derecha del título va un contador «5/9» (posición sobre el total que había al empezar; no se muestra si hay uno solo). «Aplicar» o «Descartar» pasa al siguiente sin cerrar; al terminar el último, el diálogo se cierra. **«Saltear»** pasa al siguiente sin aplicar nada: ese conflicto queda pendiente y el export sigue bloqueado (no aparece si hay uno solo). «Cerrar» corta el recorrido. Los que dejaron de estar pendientes mientras tanto se saltean. Abierto desde el ⚠ de una fila, el diálogo sigue mostrando un solo conflicto, sin contador. Los choques `heldManual` siguen yendo primero por `ManualOverlapDialog`. Lógica en `conflicts/conflictWalk.ts`, con tests.

- **Props**: `conflictId`.
- **Stores**: `entities.conflicts`.
- **Render** (ADR-083 §6): el valor en disputa + los **tipos de entidad** candidatos como radios, con el de mayor `confidence` preseleccionado. **No nombra a Regex ni a NER** ni muestra números de confidence: son detalles de implementación del pipeline, y la pregunta útil es una sola — ¿esto es una organización o una dirección?
- **Acción**: `actions.resolveConflict(conflictId, entityType?)`. Aplicar **reclasifica el grupo** por la vía de ADR-082 §2 y marca el conflicto resuelto. Sin tipo elegido, el motor aplica su default (mayor confidence), que coincide con la clasificación ya vigente: confirmar no cambia datos.
- **Aviso al cambiar el tipo** (lienzo de la 1.1): si el tipo elegido no es el que el grupo ya tenía, aplicar muestra el mismo toast que «Cambiar tipo…» (§3.8), con «Deshacer». El token sale de la vista previa del Core pedida **antes** de resolver. Sin cambio de tipo no hay toast: no cambió nada que avisar.
- **`ambiguous_canonical`: se elige la escritura** (ADR-106). El diálogo ofrece los `value` de los candidatos empatados como radios, con el `canonicalValue` vigente preseleccionado, y aplicar emite `actions.updateGroup(groupId, { canonicalValue })` + `actions.resolveConflict(conflictId)`. La pregunta es la que el usuario tiene: *¿cuál de estas dos escrituras usamos?* El botón dice **"Aplicar"** (ADR-193 §4). **Revisa ADR-083 §6**, que metía este caso junto a `low_confidence` bajo "no hay elección": era cierto sobre el eje del **tipo** —todos los candidatos comparten tipo— pero no comparten **valor**, y sobre ese eje la elección existe y está bien definida. Sin contrato nuevo: `canonicalValue` ya estaba en `GroupUpdateRequested.patch` y los `value` ya venían en el conflicto.
- **Cuando no hay elección**: `low_confidence` no ofrece radios y el botón dice "Descartar" — con **un** candidato por debajo del umbral no hay nada entre qué elegir, y ADR-094 ya le dio a ese caso su propio camino (el grupo sugerido, apagado y visible).
- **Qué cambió y por qué** (ADR-083): hasta este ADR el diálogo pedía un `ReplacementMode`, que **no resolvía el desacuerdo** — `applyConflictResolve` no tocaba el `entityType`, así que el usuario aplicaba y la discrepancia quedaba igual. El modo de reemplazo se sigue eligiendo donde siempre: el `ReplacementModeSelect` de la fila del grupo (§3.4).

---

### 6.3 `ManualOverlapDialog` (ADR-174)

- **Cuándo**: se abre solo, después de un agregado manual (cualquiera de las tres vías) cuyo resultado trae `heldConflictIds` (con **todos**, ADR-175 §4); desde el aviso de conflicto de una fila cuando el conflicto tiene `heldManual` (en vez de `ConflictDialog`), con los conflictos `heldManual` sin resolver de **esa** fila; y desde "Resolver" del aviso, con los de la primera fila de la lista que tenga uno.
- **Varios** (ADR-175 §4): con N > 1, *"Lo que marcaste se superpone con datos ya detectados en N lugares. ¿Qué querés ocultar?"*, el primer par y *"y N−1 lugares más"*.
- **Ya resuelto** (ADR-175 §4): si todos sus conflictos están resueltos al abrirse o mientras está abierto, se cierra sin registrar deshacer ni toast.
- **Render**: *"Lo que marcaste se superpone con un dato ya detectado. ¿Qué querés ocultar?"*; los dos candidatos del conflicto con su texto resaltado y su tipo (el `Manual` como "lo que marcaste"); dos botones de ancho fijo: **"Ocultar lo que marqué"** (primario) y **"Dejar lo que ya estaba detectado"**.
- **Acción**: `actions.resolveConflict(conflictId, { winner })` por **cada** conflicto del diálogo → `CONFLICT_RESOLVE_REQUESTED` con `winner: "manual" | "detected"`. **Una sola** entrada de deshacer para todos (ADR-172). Toast *"Ocultaste «X»"* / *"Dejaste lo que ya estaba detectado"*, con *" en N lugares"* si N > 1, y "Deshacer".
- **Cerrar sin elegir**: aviso de **advertencia** —*"Quedó un choque sin resolver en «X». El export está bloqueado hasta que elijas."* con **"Resolver"**—. **Es un estado, no un toast de una vez** (ADR-175 §5): se muestra mientras exista un conflicto `heldManual` sin resolver y el diálogo esté cerrado —también si el choque nació en un re-análisis—; usa la única ranura de toast y, si otro toast lo reemplaza, vuelve cuando ese se va. La regla de cuándo mostrarlo es una función pura con test (ADR-056), no lógica dentro del `.tsx`. El conflicto queda visible en la fila y bloquea el export (`03_Data_Model.md` §15).

## 7. Componentes de Export

### 7.1 `ExportDialog` (simplificado por ADR-087 §5)

> **1.1 (ADR-229 §7):** suma el aviso de formatos que no se aplicaron. Ver §13b.8.
>
> **1.2 (ADR-247 §5):** el nombre va sin extensión, con el desplegable de la salida a su derecha; la casilla de la referencia se ofrece con todas las salidas, y PDF/A no se ve. Donde esta sección dice «default `anonimizado.pdf`» o «la extensión se completa sola», vale §13c.4.

- **Stores**: `document`, `entities`.
- **Render**: ver `UX_Guidelines.md` §8.2. **Dos controles**: el nombre del archivo (default
  `anonimizado.pdf`) y el checkbox "Agregar una página con la referencia de marcadores" (ADR-059 §1,
  default **apagado**), más el resumen y los botones.
- **Reabrir con un resultado vigente muestra el resultado**, no el formulario, y **conserva el
  nombre con el que se exportó** — es el que usa el ancla "Descargar". Resetear a ciegas era pérdida
  de datos: el `blobUrl` seguía en `pipeline.store` y la UI no tenía camino de vuelta a él.
- **Sin validación de formulario** (ADR-087 §5): el nombre vacío cae al default y la extensión se
  completa sola (`normalizeExportFilename`), así que no hay estado inválido que reportar.
  `validateExportForm` y el `formError` que mostraba sus mensajes se retiran con los campos técnicos. Los
  rangos de `core/Export_Engine.md` §9 se conservan como constantes y hay tests que afirman que los
  valores fijos caen adentro — es lo que reemplaza a la validación en runtime.
- **Pre-flight**: si `enabledGroups = 0`, `ConfirmDialog` anidado.
- **Acción**: `actions.requestExport(options)`, con los valores fijos de abajo + `includeMarkerLegend`.

**Campos retirados del formulario y sus valores fijos** (ADR-087 §5):

| Campo | Valor | Por qué se fija |
|---|---|---|
| `imageFormat` | `"jpeg"` | Menor tamaño a fidelidad equivalente en texto (`core/Export_Engine.md` §13 caso 6). |
| `jpegQuality` | `0.92` | Visualmente indistinguible de `1.00` en texto. |
| `dpi` | `150` | Default de `ExportConfig`. |
| `title` | `""` | `includeOriginalMetadata: false` ya protege lo que importa. |

> **El criterio del recorte**: se pregunta lo que **altera el documento**, no lo que ajusta su
> codificación. Por eso sobrevive el checkbox de la leyenda —suma una página (ADR-059 §6)— y no los
> cinco campos técnicos.
>
> **Por qué `0.92` y no `1.00`.** Se consideró `1.00` buscando "lo más cercano al original", y no lo
> consigue: el original ya se perdió al rasterizar a 150 DPI —el export es 100 % imagen
> (`core/Export_Engine.md` §11, con test de CI)—. De `0.92` a `1.00` el ojo no distingue nada en
> texto mientras el archivo crece ×3–4 sobre q 0.85 (§12), llevando un expediente de 100 páginas de
> ~20 MB a ~80–120 MB. **La palanca de fidelidad real es el DPI**, y es la única de las cinco que
> valdría exponer bajo un `▸ Opciones avanzadas` si aparece el pedido.

- **Tras apretar "Descargar"**, el panel confirma y ofrece las salidas: "Descargar de nuevo", "Abrir
  otro documento" (`actions.closeDocument`, que devuelve a ①) y "Listo".

  > **La confirmación no afirma que la descarga terminó bien**, y no es una omisión. El navegador
  > **no da ninguna señal** de éxito ni de fallo para un `<a download>`: no hay evento ni promesa.
  > El panel dice lo que sí es cierto —el archivo se generó y se mandó a descargar— y deja el
  > reintento a la vista en vez de esconderlo detrás de un fallo indetectable. Afirmar "descargado
  > con éxito" sería inventar un dato, y en una herramienta cuyo resultado **es** el archivo, esa es
  > la mentira que más caro sale.

- **Sobre el checkbox de leyenda** (ADR-059): agrega una página final con la referencia
  `prefijo → tipo` — `MAT` y `PAT` no se leen solos, y son matrícula y patente. El copy tiene que
  dejar claras las dos cosas que el usuario necesita para decidir: que **suma una página** al
  documento, y que lista **tipos, nunca los valores originales**. Lo segundo importa: es lo primero
  que un usuario asume que hace, y no lo hace ni puede hacerlo.

- **Páginas que no se pudieron leer (ADR-190 §4)**: al pedir el export, la UI calcula las páginas pendientes: las que tienen `unreadableInk` y **ninguna entidad** (misma regla que `PageCanvas`, §5.4). La lista sale de una función pura con test. Si no está vacía, antes de exportar se abre una confirmación: *"Estas páginas tienen contenido que no se pudo leer y no tienen nada marcado para tapar."*, con una fila por página. Cada fila tiene **"Ir a la página"**, que cierra la confirmación sin exportar y lleva el visor a esa página, y el checkbox **"Tapar página entera"**, marcado por defecto. Los botones son "Cancelar" y "Exportar". Las páginas marcadas viajan en `ExportOptions.coveredPages`. No bloquea como ADR-176: siempre se puede exportar, pero después de ver la lista. Con la lista vacía no aparece nada y el flujo es el de siempre.

### 7.2 `ExportProgress`

- **Stores**: `pipeline.exportProgress`.
- **Render**: barra de progreso con `current/total`.
- **Al finalizar** (`pipeline.exportResult != null`): botón "Descargar" (ancla a `blobUrl`) + "Exportar otro".

---

## 8. Componentes comunes

### 8.1 `Button`

- Variantes: `primary`, `secondary`, `ghost`, `danger`.
- Tamaños: `sm`, `md`, `lg`.
- Props estándar + `loading?: boolean`.

### 8.2 `Dialog`

- Wrapper sobre Radix `Dialog` con focus trap, escape para cerrar, backdrop.
- Props: `open`, `onClose`, `title`, `children`. Opcionales:
  - `description` y `descriptionInline` (la descripción en la columna del título, sin renglón
    propio: el generador);
  - `titleAside` (a la derecha del título, como el «5/9» de §6.2) y `icon` (ver abajo);
  - `headerActions` (acciones del encabezado, antes del cierre) y `footer` (acciones fijas al pie,
    que no scrollean con el cuerpo);
  - `hideCloseButton`;
  - `size`: `md` (el de siempre), `lg`, `xl` o `2xl`;
  - `tall`: hasta el 92 % del alto de la ventana en vez del 85 % (UX §11b.18);
  - `role="alertdialog"` para una confirmación que interrumpe;
  - `onEscapeKeyDown`, que puede frenar el cierre con `preventDefault()` (UX §11b.7).
- **Pila de diálogos** (UX §11b.17): cada diálogo abierto encima de otro toma la capa siguiente, y
  su velo con desenfoque queda por encima del diálogo de abajo. El velo arranca en z 40 y el
  contenido en z 50, y suben de a 20 por capa, hasta tres diálogos apilados (el primero y dos
  encima). Uno más adentro reusa la capa del tercero. `Select` y `Tooltip` van en z 95, por encima de la pila, y los avisos en z 100. La cuenta
  es pura, en `common/dialogLayers.ts`.
- **El título se lee como título** (pasada de UI de la 1.1, 2026-11-21): 16 px semibold. Los
  rótulos de los campos van en 14 px; con el título del mismo tamaño, «Nuevo tipo» y «Nombre del
  tipo» se leían iguales. El resto del encabezado no cambia: fondo blanco, sin línea bajo el
  título ni pie gris (decisión del mantenedor, 2026-11-21).
- **`icon`** (opcional, ADR-215 §3): se dibuja a la izquierda del título y de la descripción. Sin la
  prop, el encabezado queda igual. Lo usa `RemoveEntityDialog` (§3.5b).
- **Select anidado** (pedido del humano, 2026-10-05): con un Select abierto,
  hacer click en el cuerpo de este mismo diálogo cierra únicamente el Select,
  conservando el formulario. Escape cierra primero el Select y un segundo
  Escape el diálogo. El backdrop y el cierre explícito siguen cerrando el
  diálogo.
  La integración puede usar un contexto local de `Dialog` que reciba
  `onOpenChange` interno de `Select` y habilite eventos de puntero sobre el
  cuerpo del padre únicamente mientras ese Select está abierto. No añade
  props de apertura controlada a los consumidores de `Select` ni listeners
  globales. Verificar también los modales de confirmación anidados.

### 8.2b `ConfirmDialog` (ADR-036 §7)

- Confirmación genérica sobre `Dialog`. (También lo usaba `RuleItem`, retirado por ADR-087 §3, y `GroupContextMenu` para "Eliminar entidad", que desde ADR-215 tiene su diálogo: §3.5b.)
- Props: `open`, `title`, `message`, `confirmLabel`, `cancelLabel`, `variant?: "danger"`, `onConfirm`, `onCancel`.
- Usos MVP: cancelar pipeline (`UX_Guidelines.md` §7.3), deshabilitar grupo, borrar regla, reanalizar por cambio de settings (§2.6).

### 8.3 `Select`

- Wrapper sobre Radix `Select` con estilos Tailwind.
- Props: `value`, `onChange`, `options`.
- El cierre por click fuera dentro de un `Dialog` respeta la regla de §8.2:
  no debe cerrar el diálogo que lo contiene.
- **Sin apertura controlada** (ADR-071 §4). El PR 12 le agregó `open`/`onOpenChange` para un solo caso: que el badge de "género sin determinar" pudiera abrir el desplegable de un componente **hermano**. Al fusionarse la marca con el control (§3.4b), ese caso desaparece y las props se retiran — un componente compartido no lleva superficie que usa un consumidor y que ya no existe.

### 8.4 `Checkbox`

- Wrapper sobre Radix `Checkbox`.
- Estados: `checked`, `unchecked`, `indeterminate` (para cascade de tipos).
- **El borde de la casilla vacía se ve** (`UX_Guidelines.md` §9, 3:1 para componentes): va en
  `text-secondary`, no en `border`, que da 1,2:1 sobre blanco. Lleva aro de foco con el teclado,
  como el resto de los controles. Vale también para los círculos de elección de
  `EntityTypePicker` (§8.10) y para las casillas propias de `ExportFormatsDialog`, cuyo tilde usa
  `accent-foreground` como el de `Checkbox`. Pasada de UI de la 1.1, 2026-11-21.

### 8.5 `Tooltip`

- Wrapper sobre Radix `Tooltip` con delay corto.
- **Colores que se invierten con el tema** (ADR-169 §3): fondo `bg-text-primary`, texto `text-bg-primary`, flecha `fill-text-primary`. **Nunca `text-white`**: en oscuro `text-primary` es casi blanco y el texto quedaba blanco sobre blanco (reporte de las pruebas de usuario). Mismo criterio para cualquier superficie invertida.

### 8.6 `Toast`

- Wrapper sobre Radix `Toast` (o `sonner` si se agrega con ADR).
- Tonos implementados: `neutral`, `success`, `warning`, `error`, `deletion`.
- **Duración** (pedido del humano, 2026-10-05): 3 segundos para los avisos no
  persistentes. Un nuevo toast sustituye inmediatamente al anterior y
  comienza su propio plazo. Los avisos persistentes de conflictos conservan
  su duración hasta resolverlos o cerrarlos.
- **Eliminación de entidad**: tono `deletion`, con un ligero fondo/borde rojo
  e ícono de papelera, conservando Deshacer. También cuando el detalle explica
  que la eliminación resolvió un choque; una eliminación exitosa no es `error`.
- **Salida** (pedido del humano, 2026-10-06): al expirar, cerrar con el botón,
  una acción o dismiss programático, animar la entrada en sentido inverso:
  mismo desplazamiento vertical, opacidad y duración de 260 ms. Conservar el
  nodo durante la salida, retirar su interacción (puntero, foco y activación
  por teclado de root y controles) y respetar reduced-motion. Un root saliente
  no participa del recorrido Tab, sus acciones no se ejecutan y un foco que
  quedó dentro debe abandonar la instancia cerrada. Probar Tab/Enter después
  de cerrar y ausencia de ejecución de Deshacer durante la salida.
  `tabIndex=-1` solo no alcanza: Radix ToastViewport incluye el root y llama
  `focus()` programáticamente. El root DOM saliente debe quedar `inert`,
  manteniendo controles deshabilitados y retiro del foco anterior. Probar
  cada Tab por separado y que `focus()` no pueda devolver foco a la instancia
  cerrada; el root de un toast abierto/nuevo nunca queda inert.
  Los keyframes de salida deben distinguirse de los de entrada para que
  Presence pueda esperar su final. Sustituir por un toast nuevo sigue siendo
  inmediato: no conservar dos avisos ni esperar la salida anterior. El
  cierre tardío de una instancia vieja nunca descarta el toast nuevo.
- **Posición**: abajo a la derecha, flotante — no desplaza nada (UX-10).
- **Acción de deshacer** (ADR-172): los toasts de edición llevan **"Deshacer"** con la pista `Ctrl+Z`; deshacer desde el toast y desde el atajo es lo mismo (`history.store.undo()`). Los de agregado llevan además "Ver en la lista".

### 8.7 `Banner`

- Para mensajes persistentes (warning de NER desactivado, no grupos habilitados, etc.).
- Variantes: `info`, `warning`, `error`.
- Dismissible (con persistencia en `settings`).

### 8.8 `Skeleton`

- Placeholder gris para páginas en carga.
- Props: `width`, `height`.

---

### 8.9 `Logo`

- **Concepto**: un documento con una línea de texto reemplazada por una barra sólida. Es lo que hace
  la app, y la barra sobre texto es el símbolo universal de "censurado".
- **Se descartó** la alternativa "incógnito de Chrome + icono de PDF": el sombrero con anteojos es
  una marca muy identificada con Chrome —usarla se lee como derivada— y su significado es "sin
  historial de navegación", que no es la promesa de Anonly.
- **`animated`**: la barra tapa el renglón que hay debajo, **una sola vez al montar**. La marca hace
  lo que la app hace. En loop convertiría la identidad en un banner.
- **El favicon (`public/favicon.svg`) no es una copia del componente**: tiene su propio ajuste
  óptico (trazo más grueso, renglones más gordos, barra más grande). A 16 px lo único que tiene que
  sobrevivir es "página con una barra cruzándola", y el detalle fino compite con eso. Colores
  literales y no tokens: se sirve suelto, sin la hoja de estilos.

### 8.10 `EntityTypePicker` (ADR-169 §7)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.4: tarjetas con borde e ícono, por sección, y «Nuevo tipo de entidad» flotante.

> **1.1 (ADR-229 §2):** la lista pasa a doce tipos del catálogo más «Tus tipos», y suma «Nuevo tipo» en línea. Donde esta sección dice «los 13 tipos», vale §13b.7.

- **Qué es**: el selector de `EntityType` único de la app. Reemplaza al `Select` de tipo y a los chips
  sueltos en cuatro lugares: la selección sobre el original (§5.4b), la lupa (§5.4c), `AddEntityDialog`
  (§3.4c) y `ChangeTypeDialog` (§3.8).
- **Render**: los **13 tipos** en una grilla (dos columnas en globos, tres en diálogos) dentro de una
  **caja gris** (`bg-tertiary` con borde), cada uno con su punto de color (§9), su nombre y un botón de
  opción. `role="radiogroup"` + `role="radio"` con `aria-checked`.
- **Props**: `value`, `onChange`, `current?` (se muestra marcado "Actual" y no seleccionable —
  `ChangeTypeDialog`), `columns`.

## 9. Paleta de colores (highlights por tipo)

Paleta accesible (contrast ≥ 3:1 con fondo blanco), diferenciada también por patrón de borde:

| Tipo | Color | Patrón de borde |
|---|---|---|
| Person | `#10b981` (verde) | sólido |
| Organization | `#6366f1` (índigo) | sólido |
| Address | `#f59e0b` (ámbar) | sólido |
| DNI | `#3b82f6` (azul) | sólido |
| CUIT | `#3b82f6` (azul) | punteado |
| Phone | `#8b5cf6` (violeta) | sólido |
| Email | `#8b5cf6` (violeta) | punteado |
| IBAN | `#ec4899` (rosa) | sólido |
| CreditCard | `#ec4899` (rosa) | punteado |
| Date | `#14b8a6` (teal) | sólido |
| License | `#a855f7` (púrpura) | sólido |
| Plate | `#a855f7` (púrpura) | punteado |
| Custom | `#64748b` (slate) | sólido |
| Conflicto | `#ef4444` (rojo) | doble |

El patrón de borde (sólido/punteado/doble) permite distinguir tipos incluso para usuarios con visión monocromática o daltonismo.

**El punto de un tipo propio** (ADR-219, ADR-229 §2; lienzo de la 1.1, clase `.udot`): un tipo
propio no tiene color en esta tabla. Su punto es un **aro** de 9 px sin relleno, con borde de
2,2 px en `--color-user` (§10). Guardado, el aro es continuo; solo de este documento, **punteado**.
El punteado se dibuja como un `<svg>` (círculo de radio 3,4 con trazos de 2,4 y huecos de 1,6),
porque un `border: dashed` del navegador sale con muy pocos trazos a ese tamaño. Es un solo
componente, `TypeDot`, en todos los lugares donde aparece el punto de un tipo: el panel, el
selector de tipo, el tooltip, «Formatos de detección», exportar e importar. Es decorativo
(`aria-hidden`).

---

## 10. Tokens de diseño

Desde el modo oscuro, los tokens viven en `apps/react-client/src/index.css`
como **canales RGB sueltos** y no como `#rrggbb`. No es cosmético: la app usa
modificadores de opacidad de Tailwind (`border-accent/30` en `Banner`), y esos
solo se componen si el token entra en `rgb(<canales> / <alpha>)`. Con un hex
adentro de la variable, cualquier `/30` se rompe **en silencio** — el color
sale sólido y nada avisa.

### 10.1 Claro (default)

```css
/* Tailwind config extend */
--color-bg-primary: #ffffff;
--color-bg-secondary: #f9fafb;
--color-bg-tertiary: #f3f4f6;
--color-border: #e5e7eb;
--color-text-primary: #111827;
--color-text-secondary: #646c7a;   /* 4.81:1 sobre --color-bg-tertiary */
--color-accent: #2563eb;       /* azul primario — 5.17:1 con blanco */
--color-success: #10b981;
--color-warning: #f59e0b;        /* solo relleno decorativo — ver nota */
--color-warning-strong: #b45309; /* ADR-087 §3.1: bordes, iconos y texto de precaución */
--color-border-strong: #374151;  /* ADR-169 §11: bordes de la franja de tipo */
--color-space: #c2410c;          /* ADR-169 §11: aviso "espacio justo" — 5.18:1 sobre blanco */
--color-user: #64748b;           /* aro del punto de un tipo propio (§9) */
--color-error: #dc2626;      /* 4.83:1 — era #ef4444, que fallaba en sus tres usos */
--color-success-strong: #15803d; /* ADR-250 §7: texto verde de la línea de estado — 5.02:1 */
--color-opt-line: #9ca3af;       /* ADR-250 §7: borde de la parte opcional — 2.45:1 sobre --color-opt-bg; la identifica su rótulo */
--color-opt-line-hover: #6b7280; /* el mismo borde con el hover */
--color-opt-bg: #fbfbfc;         /* fondo de la parte opcional */
--radius-sm: 4px;
--radius-md: 8px;
--radius-lg: 12px;
--shadow-sm: 0 1px 2px rgba(0,0,0,0.05);
--shadow-md: 0 4px 6px rgba(0,0,0,0.1);
```

### 10.2 Oscuro

**`color-scheme` se declara junto con los tokens, en los tres bloques.** No es opcional: le dice al navegador con qué paleta dibujar lo que la app **no** pinta — el fondo por defecto de un `<input>`, las barras de scroll, el caret, los controles nativos. Sin declararlo, un campo que no fija su propio fondo queda con el blanco por defecto y el texto claro encima: blanco sobre blanco. Pasó con el buscador de entidades y lo encontró un humano usando el instalador, no un test. Hoy lo cubre `tests/e2e/dark-mode-contrast.spec.ts`, que afirma sobre estilos computados y no sobre clases.

Se activa con `data-theme="dark"` en `<html>`, o con `prefers-color-scheme:
dark` cuando el usuario no eligió explícitamente. La preferencia vive en
`settings.store.ts` (`theme: "system" | "light" | "dark"`, default `"system"`).

```css
--color-bg-primary: #1f2937;        /* superficie: tarjetas, diálogos */
--color-bg-secondary: #111827;      /* fondo de la app */
--color-bg-tertiary: #374151;       /* hover */
--color-border: #6b7280;            /* 3.04:1 sobre la superficie */
--color-text-primary: #f9fafb;      /* 14.05:1 */
--color-text-secondary: #aab1bc;    /* 4.77:1 sobre --color-bg-tertiary */
--color-accent: #60a5fa;            /* 5.77:1 como texto/link */
--color-accent-foreground: #111827; /* 6.98:1 sobre el relleno accent */
--color-success: #34d399;           /* 7.64:1 */
--color-warning: #fbbf24;
--color-border-strong: #9ca3af;     /* ADR-169 §11: bordes de la franja de tipo */
--color-space: #fb923c;             /* ADR-169 §11: aviso "espacio justo" — 6.49:1 sobre la superficie */
--color-user: #94a3b8;              /* aro del punto de un tipo propio (§9) */
--color-warning-strong: #fbbf24;    /* 8.79:1 */
--color-error: #f87171;             /* 5.31:1 como texto */
--color-error-foreground: #111827;  /* 6.41:1 sobre el relleno error */
--color-success-strong: #4ade80;    /* ADR-250 §7 — 8.42:1 */
--color-opt-line: #9ca3af;          /* ADR-250 §7 — 4.53:1 sobre --color-opt-bg */
--color-opt-line-hover: #d1d5db;
--color-opt-bg: #2f3a4a;
```

Todos los ratios son contra `--color-bg-primary` del mismo tema —el peor caso,
porque la superficie es más clara que el fondo— y están **calculados**, no
estimados: la paleta se iteró contra la fórmula de WCAG hasta que ningún par
quedara debajo de su mínimo.

> **`--color-accent-foreground` y `--color-error-foreground` son tokens nuevos, y
> existen por una falla concreta.** Los botones primario y de peligro usaban
> `text-white` fijo. En oscuro el accent se aclara a `#60a5fa`, y el blanco
> encima da **2.54:1** — muy por debajo del 4.5:1 que `UX_Guidelines.md` §9
> promete. El color del texto sobre un relleno pasa a ser un token del tema, no
> una constante del componente.

> **Los highlights de entidad (§9) no tienen variante oscura, y no es un
> olvido.** Pintan encima de la página del PDF renderizada, que es blanca en los
> dos temas. Cambiarlos con el tema los movería respecto del fondo real sobre el
> que se ven.

> **`--color-error` pasó de `#ef4444` a `#dc2626`.** El anterior fallaba el
> 4.5:1 de `UX_Guidelines.md` §9 en los tres usos del token: texto blanco sobre
> el relleno del botón de peligro (3.76:1), y `text-error` sobre `bg-primary`
> (3.76:1) y sobre `bg-secondary` (3.60:1). El tercero es el que más pesa: es
> el color de los mensajes de error. `#dc2626` da 4.83 / 4.83 / 4.62.
>
> `hl.conflict` (§9) sigue en `#ef4444` y no cambia: es un highlight **no
> textual** sobre la página blanca del PDF, donde el mínimo aplicable es el 3:1
> de WCAG 1.4.11 y lo cumple con 3.76:1.

### 10.3 Notas

> **`--color-warning-strong` es nuevo (ADR-087 §3.1) y no es un capricho de paleta.** El
> `--color-warning` de siempre da **2.15:1** contra `--color-bg-primary`, que falla incluso el 3:1
> de elementos **no textuales** (WCAG 1.4.11), así que no puede llevar un borde, un icono ni un
> texto que signifiquen algo. `#b45309` da **5.03:1**: sirve para las tres cosas. `--color-warning`
> queda para rellenos donde el color no carga información.

> **Contraste del accent — cerrado.** Era `#3b82f6`: **3.68:1** con texto blanco, bajo el 4.5:1
> que `UX_Guidelines.md` §9 promete, y afectaba a todo botón primario y a los links
> `text-accent` (ADR-087, "Fuera del alcance" §1). Ahora es `#2563eb`, **5.17:1**, que alcanza
> para las dos formas en que el token se usa: relleno con texto blanco encima, y texto sobre
> `bg-primary`.

Modo oscuro: en v1.0. MVP es solo claro.

**Barra de scroll** (`UX_Guidelines.md` §11b.18, pasada de UI de la 1.1, 2026-11-21): global, en
`index.css`. `::-webkit-scrollbar` de 10 px, sin flechas, riel transparente; el pulgar es
`rgb(var(--color-text-secondary) / 0.4)` (0.65 al pasar el mouse, `accent` al arrastrar),
redondeado y con 2 px de borde transparente para que no toque el borde. Las mismas variables sirven
para los dos temas. Sin soporte de `::-webkit-scrollbar`: `scrollbar-width: thin` y
`scrollbar-color`.

**«Ver en la lista»** (`.anonly-flash`): la fila se ilumina con `accent` al
`--anonly-flash-alpha` (0.18 en claro, 0.4 en oscuro) y, en oscuro, un borde interior de `accent`
(`--anonly-flash-ring`).

---

## 11. Iconografía

- Iconos: `lucide-react` (open source, consistente, tree-shakeable).
- Tamaños: 16 px (inline), 20 px (botones), 24 px (toolbar), 32 px (hero).
- `aria-label` siempre que el icono sea interactivo.
- **SVG first-party** donde `lucide-react@0.451.0` no tiene el glifo o el glifo no se lee chico
  (ADR-169 §3): el aviso de **conflicto** (una Y que se abre en dos, con puntas de flecha) y el de
  **espacio justo** (`]↔[`: dos corchetes y una flecha doble entre ellos, sobre una grilla de 22×16).
  Mismo criterio que los símbolos de género de §3.4b.

---

## 12. Mapeo Componente → Core

| Componente | Lee del store | Dispara acción | Evento Core |
|---|---|---|---|
| `ImportButton` | – | `actions.importDocument` → `orchestrator.importDocument` | `DOCUMENT_IMPORTED` (lo emite el Orchestrator; la UI nunca invoca `pdf.process` — errata corregida, ADR-036 §7) |
| `PasswordDialog` | `document` | `actions.retryWithPassword` → `orchestrator.retryWithPassword` | (escucha `PDF_PASSWORD_REQUIRED`, canal `pdf`) |
| `SettingsDialog` | `settings`, `document` | `settings.persist` (+ `actions.reanalyze` si `ocrLanguages` cambia con documento abierto, `React_Client.md` §3.7, ADR-038 §7; + recreación del core si cambia el `EngineConfig` **sin** documento abierto, ADR-125 §2) | `orchestrator.reanalyze` (no es un evento del bus) |
| `CancelButton` | `pipeline.stage` | `actions.cancel` | `CANCEL_REQUESTED` |
| `CloseDocumentButton` (ADR-051) | `pipeline.stage`, `document` | `actions.closeDocument` (vía `ConfirmDialog`) → `orchestrator.closeDocument` | `DOCUMENT_CLOSED` |
| `ExportButton` | `pipeline.stage`, `document` | `actions.requestExport` (via dialog) | `EXPORT_REQUESTED` |
| `EntityGroupItem` (checkbox) | `entities.groupsByType` | `actions.updateGroup` | `GROUP_UPDATE_REQUESTED` |
| `ReplacementModeSelect` | `entities.groupsByType` | `actions.updateGroup` | `GROUP_UPDATE_REQUESTED` |
| `PersonGenderToggle` (ADR-060 §6, ADR-071 §1-§4) | `entities.groupsByType` | `actions.updateGroup({ personGender })` | `GROUP_UPDATE_REQUESTED` |
| `AddEntityDialog` (ADR-061 §3) | `document` | `actions.addManualEntity` → `orchestrator.addManualEntity` | `ENTITY_FOUND` (`source: Manual`) + `ENTITY_GROUP_CREATED` |
| `WordSelectionOverlay` (ADR-061 §4) | `document`, `viewer` | `actions.getPageWords` / `actions.addManualEntity` | ídem (los accesores no son eventos del bus) |
| `DocumentSearchBox` (ADR-061 §8) | `document` | `actions.findText` | (ninguno; consulta síncrona al Orchestrator) |
| `MergeDialog` | `entities.groupsByType` | `actions.mergeGroups` | `GROUP_MERGE_REQUESTED` |
| `SplitDialog` | `entities.groupsByType` | `actions.splitGroup` | `GROUP_SPLIT_REQUESTED` |
| `ReplacementModeSelect` (§3.4) | `rules` | `actions.createRule` / `actions.updateRule` (scope `group`) | `RULE_CREATED` / `RULE_UPDATED` |
| `DocumentModeSelect` (§3.9) | `rules` | `actions.deleteRule` ×N + `createRule`/`updateRule` (scope `global`) | `RULE_DELETED` ×N + `RULE_CREATED`/`RULE_UPDATED` |
| `TypeModeSelect` (§3.10) | `rules`, `entities` | `actions.deleteRule` ×N + `createRule`/`updateRule` (scope `type`) | `RULE_DELETED` ×N + `RULE_CREATED`/`RULE_UPDATED` |
| Undo del toast (§3.11) | `rules` | `actions.deleteRule` + `actions.createRule` ×N (restaura el snapshot) | `RULE_DELETED` / `RULE_CREATED` |

> `RuleCreatorDialog`, `RuleEditorDialog` y `RuleItem` se retiran (ADR-087 §3). Las acciones y los
> eventos del Core **no cambian**: los mismos `RULE_*` los emiten ahora los tres selectores del
> árbol. **`ReplacementModeSelect` deja de emitir `GROUP_UPDATE_REQUESTED` con
> `patch.replacementMode`** (ADR-087 §3.1a) — el resto del patch (`enabled`, `canonicalValue`,
> `personGender`, `replacementValue`) sigue igual.
| `ConflictDialog` | `entities.conflicts` | `actions.resolveConflict` | `CONFLICT_RESOLVE_REQUESTED` |
| `PdfViewer` | `viewer`, `document` | (via `actions.requestRender`) | `RENDER_REQUESTED` |
| `PageCanvas` (click highlight) | `entities` | selecciona grupo en store local | (ninguno, solo local) |
| `ExportDialog` | `document`, `entities` | `actions.requestExport` | `EXPORT_REQUESTED` |

---

## 13. Reglas de implementación

1. Los componentes **nunca** importan del Core directamente. Solo via `core-adapter`.
2. Los componentes **nunca** mutar el store directamente. Siempre via `actions`.
3. Los componentes son **presentacionales**: datos via props o selectors finos de Zustand.
4. Selectors: `useEntitiesStore(s => s.groupsByType.get(type))` para evitar re-renders.
5. Memoización: `React.memo` en items de lista larga (`EntityGroupItem`, `PageCanvas`).
6. Sin `useEffect` para lógica de negocio; solo para suscripciones del adapter (que viven en `core-adapter`, no en componentes).
7. Accesibilidad: todos los componentes interactivos pasan por wrappers de Radix (que son accesibles por default).
8. Sin `dangerouslySetInnerHTML`. Sin `eval`. Sin `innerHtml`.
9. **Auto-gating vs. diálogos hijos (bug #7 del Escenario 1 E2E, 2026-07-22)**: un componente que se auto-oculta por `stage` y renderiza un diálogo hijo controlado por estado local **nunca desmonta el diálogo mientras esté abierto** — el gate condiciona el trigger (botón), no la vida del diálogo: `if (!visible && !open) return null`. `stage` puede cambiar por debajo de un diálogo abierto en cualquier momento (el pipeline es asíncrono); desmontar destruye el estado en vuelo del diálogo. Aplica a `ExportButton` (§2.5) y a cualquier componente con el mismo patrón (`CancelButton` + `ConfirmDialog`, §2.4).

---

## Enmienda normativa ADR-204/205 — selección anonimizada y reexportación

Amplía §5.2, §5.4b, §5.4c y §7; reemplaza la restricción de que la selección
solo se monta en original. El original conserva exactamente su comportamiento.

Con un mapa de interacción vigente, PdfViewer muestra en anonimizado el mismo
rectángulo amarillo de la lupa, usando la posición trasladada del texto
visible o la región de su etiqueta/bloque si ya está cubierto. La consulta
sigue sobre el índice original. Los overlays no forman parte del export.
Sin mapa vigente, esperar el preview; no dibujar en cajas originales como
fallback en anonimizado.

WordSelectionOverlay usa los tokens originales y la proyección de cajas del
mapa para click/arrastre. Si el puntero empieza sobre una zona cubierta,
ignorar el gesto; si empieza sobre texto visible, tomar un tramo consecutivo
del mismo renglón y cortar en la primera palabra/zona cubierta en la dirección
del arrastre. Nunca concatenar ambos lados de una etiqueta. Las entidades
deshabilitadas siguen visibles y seleccionables. Un drag vacío no abre globo.
El tramo se ancla en la palabra visible de inicio, no en la corrida de mayor
área de otro lado de la etiqueta. La primera zona cubierta corta el recorrido
de índices aunque su caja visible no toque una franja fina del drag.
Cualquier solapamiento de área positiva entre palabra original y región
cubierta excluye esa palabra entera; sin umbral porcentual.
Si el arrastre comienza en espacio en blanco y su rectángulo toca palabras,
no exigir que su punto inicial caiga dentro de una caja. Elegir el renglón
dominante del rectángulo como en el original (ADR-114) y anclar en la primera
palabra tocada de ese renglón según la dirección del gesto. No filtrar antes
las palabras cubiertas: si el primer token elegido está cubierto, no hay
selección; si se alcanza uno después del ancla, cortar ahí. Un punto inicial
directamente sobre una etiqueta sigue ignorándose. No agregar tolerancias
verticales ni ampliar bboxes: el solapamiento real del rectángulo con el
texto visible manda. Probar rectángulo que empieza arriba/abajo del texto,
ambos sentidos, dos renglones, zoom/rotación y zonas cubiertas.
La marca de selección y el ancla del globo usan cajas visibles, mientras el
valor a agregar usa `Word.text` original. El globo muestra exactamente ese
tramo y conserva agregado de todas las apariciones, conteo y conflictos.

Al cambiar la página, modo, documento o revisión afectada, limpiar selección.
Antes de confirmar, validar que la revisión/palabras siguen siendo las de la
selección y que el tramo continúa visible; si no, cerrar el globo y requerir
otra selección sin mandar un agregado obsoleto. Las cajas rotadas conservan
la semántica del renglón del original: el criterio de línea y el orden de
lectura deben reconocer 90° y 270°, sin exigir una banda horizontal ni
inferir la dirección solamente con X. El recorrido conserva el ancla y corta
en el primer token cubierto también en una línea vertical. Probar arrastre
en ambos sentidos, a 90°/270°, click, OCR, etiqueta larga, redact, varios
reemplazos y fragmentos; comparar la selección visible con la del original.

ExportDialog usa la vigencia definida en React_Client. Sin cambios reabre el
resultado existente y conserva el nombre usado para descargar. Con cambios
abre el formulario normal, sin el menú de descarga anterior. Bajo el campo
de nombre reserva una ranura para el aviso secundario:
«Ya exportaste este documento anteriormente. Hay cambios pendientes de exportar.»
Mostrarlo cuando hubo un éxito previo y la versión ya no coincide. No bloquear
export ni presentar la exportación previa como error. Resetear el estado local
de descarga al generar un archivo nuevo, aunque el componente siga montado.
Una solicitud pendiente bloquea nuevos submits; error/cancelación habilitan
reintento. El archivo ya descargado no se modifica.

## 13b. Componentes de la 1.1 — detección a medida (ADR-225 a ADR-229)

> Fuente visual: el lienzo «Anonly 1.1 — UI final», páginas _Inicio y formatos_ y _Pantalla de
> trabajo_, aprobado por el mantenedor el 2026-11-16. Qué hace cada cosa lo definen ADR-219 a
> ADR-225; cómo se ve, ADR-226 a ADR-229. Las secciones anteriores que esta cambia llevan una nota
> que apunta acá.

**Archivos nuevos:**

```
apps/react-client/src/components/
├── formats/                          // ADR-227, ADR-228: solo se monta sin documento abierto
│   ├── DetectionFormatsDialog.tsx    // el árbol tipo → formatos
│   ├── FormatTypeBand.tsx
│   ├── FormatRow.tsx
│   ├── UserTypeDialog.tsx            // crear y editar un tipo propio (guardado o del documento)
│   ├── DeleteUserTypeDialog.tsx
│   ├── ExportFormatsDialog.tsx
│   ├── ImportFormatsResultDialog.tsx
│   ├── FormatBuilderDialog.tsx       // el generador
│   ├── PieceStrip.tsx
│   ├── PieceInspector.tsx
│   ├── ContextWords.tsx
│   ├── FormatTestPanel.tsx
│   ├── FormatStatusBox.tsx
│   └── formatExamples.ts             // ADR-227 §5 (datos, no componente)
├── entities/
│   ├── NewTypeBand.tsx               // ADR-229 §1
│   ├── DocumentTypeMenu.tsx          // ADR-225 §2
│   ├── RemoveDocumentTypeDialog.tsx  // ADR-225 §4
│   ├── FormatSubgroup.tsx            // ADR-226 §2
│   └── EntityFiltersPopover.tsx      // ADR-229 §5
├── viewer/
│   └── EntityTooltip.tsx             // ADR-226 §4
└── toolbar/
    ├── SkippedFormatsNotice.tsx      // ADR-229 §7
    └── ShortcutsDialog.tsx           // ADR-229 §8
```

### 13b.1 `LoadScreen`: la tarjeta de detección y las garantías (ADR-227 §1)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.1: `DetectionCard` y `LoadGuarantees` salen; los reemplaza «Qué encuentra».

- **`DetectionCard`** reemplaza a las tres tarjetas de rasgos de §2.9. Es **un solo enlace-botón**
  a lo ancho: ícono, «Detección automática», una línea y, a la derecha, «Ver y editar los
  formatos» con una flecha. Abre `DetectionFormatsDialog`.
- **Texto**: con formatos del usuario, «Formatos de Argentina, N tuyos y un modelo que reconoce
  nombres.»; sin ellos, «Formatos de Argentina para DNI y CUIT, y un modelo que reconoce
  nombres.». N cuenta formatos propios, copias editadas y referencias (ADR-226 §1).
- **`LoadGuarantees`**: dentro de la caja principal, **debajo** de la `DropZone`, dos garantías en
  una fila: «Todo local · Nunca salen de tu computadora.» y «No se puede deshacer · No queda nada
  debajo para recuperar.».
- **Stores**: `detection.store` (solo para el texto de la tarjeta).
- **Aviso**: al volver de guardar, `toast` «Formatos guardados · Se aplican al próximo documento
  que abras».

### 13b.2 `DetectionFormatsDialog` (ADR-227 §2 y §3)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.5: un solo «Agregar ▾»; Importar y Exportar en un ⋯; sin «Nuevo formato» por banda ni banda «Nuevo tipo».

- **Qué es**: el árbol tipo → formatos. Trabaja sobre un **borrador** de `detection.store`
  (`React_Client.md` §3.8): nada llega a `anonly:detection` hasta «Guardar».
- **Encabezado**: título, la línea que define tipo y formato, «Importar…», «Exportar…» y cerrar.
- **Barra**: buscador (por nombre de tipo o de formato, sin mayúsculas ni tildes) y el conteo
  «N prendidos · N apagados · N tuyos». Con los demás países (sin versión, ADR-237) suma el
  selector de país y «Sumar un formato
  de otro país…» (ADR-227 §7); en la 1.1 no se montan.
- **Tres secciones**: «Tus tipos», «Tipos del catálogo» y «Tipos fijos del catálogo». La tercera
  arranca plegada. Con búsqueda activa, todo se despliega y las secciones sin resultados se
  ocultan.
- **`FormatTypeBand`**: plegar, punto del tipo (hueco para un tipo propio, §9), nombre, resumen
  («3 formatos · 1 apagado»), botón **«Nuevo formato»** si el tipo admite formatos
  (`FORMAT_ADMITTING_BASE_TYPES` o tipo propio) y menú ⋯ si es del usuario: «Editar tipo…»,
  «Exportar este tipo…», «Borrar tipo…».
- **Banda punteada «Nuevo tipo»**: primera fila de «Tus tipos». Abre `UserTypeDialog`.
- **`FormatRow`**: `Checkbox` (§8.4) para prender y apagar —**no** un interruptor—, nombre y clase,
  ejemplo (`formatExamples.ts` o el que arma el generador), etiqueta («Tuyo», «Editado», «Del
  catálogo», «Con control»), «Editar» si el formato es propio o `structure`, y menú ⋯ si es del
  usuario («Restaurar original» / «Borrar formato»). Una fila apagada se atenúa.
- **Jerarquía**: «Nuevo formato» lleva borde y texto de acento; «Editar» va sin borde.
- **Los menús ⋯ llevan un ícono por opción**, como el de las entidades (`GroupContextMenu`, §3.5):
  lápiz para editar, la flecha de «Exportar…» del encabezado para exportar, flecha circular para
  restaurar y tacho para borrar, este en rojo como su texto. Vale también para el ⋯ de un tipo del
  documento (§13b.6), que agrega un marcador con «+» para «Guardar para los próximos documentos».
  `Esc` cierra el menú y no el diálogo que lo contiene. Pasada de UI de la 1.1, 2026-11-21.
- **Estados vacíos**: sin tipos propios, solo la banda punteada; un tipo propio sin formatos
  muestra su fila de aviso; búsqueda sin resultados, con «Borrar la búsqueda».
- **Pie**: candado y «Se aplica al próximo documento que abras · Se guarda en este equipo, sin
  cifrar…», el contador «N cambios sin guardar», «Cancelar» y **«Guardar»**, apagado sin cambios.
- **Cerrar con cambios**: `ConfirmDialog` (§8.2b) «¿Descartar N cambios sin guardar?», con «Seguir
  editando» y «Descartar cambios».
- **Acciones de ⋯**: `toast` con «Deshacer», válido hasta guardar. Deshace sobre el borrador.
- **Guardar**: `detection.store.commit()` → recrea el Core si el override derivado cambió
  (ADR-125 §2, con el diálogo todavía abierto, ADR-125 §3) → cierra → aviso en `LoadScreen`.

### 13b.3 `UserTypeDialog` y `DeleteUserTypeDialog` (ADR-227 §4, ADR-229 §1)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.3: sin bajada, contador y error a pedido, versiones cortas plegadas y caja de guardar con su consecuencia.

- **`UserTypeDialog`**: un solo formulario para cuatro casos, según `scope` (`"saved"` |
  `"document"`) y `mode` (`"create"` | `"edit"`).
  - Campos: nombre (hasta `USER_TYPE_NAME_MAX`), la caja «Cómo se reemplaza» con los tres largos
    de la escalera, y las dos versiones cortas, opcionales (hasta `USER_TYPE_SHORT_LABEL_MAX`),
    con la automática de marcador de posición.
  - Validación en vivo con `validateUserEntityType`, en la **línea de ayuda** de cada campo (`UX_Guidelines.md` §11b.17). Con error, el
    botón principal se apaga, y la ranura muestra el texto del código, que dice por qué y qué hacer
    (`UX_Guidelines.md` §11b.16).
  - Nota al pie del cuerpo: para `saved`, que se guarda en el equipo y aplica a los próximos
    documentos; para `document`, que es solo de este documento. **La de `document` va como aviso
    ámbar** (ícono de advertencia, borde y fondo de `warning`), no como una nota más: el tipo se
    pierde al cerrar el documento, y es lo único del diálogo que puede costarle trabajo al usuario.
    Pasada de UI de la 1.1, 2026-11-21.
  - **Al crear un tipo del documento, el aviso lleva la casilla «Guardarlo también para los
    próximos documentos»** (ADR-225 §5, precisión del 2026-11-21), destildada. Tildada, el aviso
    deja de ser ámbar y pasa a nota: «Se guarda en este equipo y queda en «Tus tipos», en la
    pantalla de inicio. Para que se detecte solo, sumale un formato desde ahí.». Al crear, hace lo mismo que «Guardar para los
    próximos documentos» del ⋯, y el aviso de creado lo dice. Las dos versiones del aviso miden lo
    mismo (UX-10). Al editar no está: un tipo del documento ya creado se guarda desde el ⋯.
  - Botón: «Crear tipo» o «Guardar».
- **`DeleteUserTypeDialog`** (tipo guardado): `alertdialog` que lista los formatos que se borran
  con el tipo. Botón «Borrar tipo y formatos».

### 13b.4 `ExportFormatsDialog` e `ImportFormatsResultDialog` (ADR-227 §6)

- **`ExportFormatsDialog`**: dos listas de `Checkbox`. «Tus tipos · viajan con todos sus
  formatos», con los formatos anidados y estado mixto en el tipo; «Tuyos, en tipos del catálogo ·
  viajan solos». «Elegir todo» y «Nada». Pie con el resumen y «Exportar archivo», apagado sin
  selección. Baja `formatos.anonly-formatos` como cualquier descarga.
- **`ImportFormatsResultDialog`**: se abre después de elegir el archivo y de `validateFormatsFile`.
  - **Conflicto de nombre** (decisión del mantenedor, 2026-11-20; ADR-223 §6): si un formato del
    archivo tiene el nombre de uno que el usuario ya tiene, sin ser idéntico, antes del resumen
    aparece un paso «Hay formatos con un nombre que ya usás». Cada uno trae su campo con el nombre
    del archivo y, debajo, en una ranura de alto fijo, el texto de `name_taken` de
    `UX_Guidelines.md` §11b.16 mientras siga chocando (también contra otro del mismo archivo).
    «Importar» queda apagado hasta que no quede ningún conflicto. «Cancelar» no importa nada. El
    resumen después dice qué formatos se renombraron.
  - **Resumen**: «Se importó», «Se sumó a un tipo que ya tenías» y «No se importó», cada grupo con
    su cantidad y, el último, el motivo de cada elemento. Aviso amarillo si un formato comparte
    textos con otro. Botón «Ver en la lista».
  - **Rechazo**: `alertdialog` «No se importó nada», con el motivo (inválido, versión más nueva, no
    es de Anonly) y «Elegir otro archivo».
- Lo importado entra al **borrador** del árbol, prendido: también se guarda con «Guardar».

### 13b.5 `FormatBuilderDialog`: el generador (ADR-228)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.6: «+ Pieza» junto a la última pieza, parte opcional más visible, mover y borrar con íconos, «+» pegado al campo de contexto, avisos reescritos y estado al pie en hasta dos renglones.

- **Estado**: local al diálogo (el formato en edición, la variante y la pieza elegidas). Se vuelca
  al borrador de `detection.store` al confirmar.
- **Encabezado**: título según el caso, «Probar con un texto» (alterna `FormatTestPanel`) y cerrar.
- **Cuerpo, una columna**: nombre y «Es un…»; pestañas de variantes con «+ Variante»; `PieceStrip`;
  «Se lee» y «Ejemplo»; `PieceInspector`; `ContextWords`. El nombre **no lleva línea de ayuda**:
  no tiene error propio (lo dice `FormatStatusBox`) y «así lo vas a ver en tu lista» va en el
  placeholder. Con dos renglones de piezas y un bloque de letras elegido, el cuerpo entra sin scroll
  en 1280 × 800 (`UX_Guidelines.md` §11b.18).
- **Pie, una fila**: `FormatStatusBox` a la izquierda, ocupando el ancho que sobra, y «Cancelar» y
  el botón principal a la derecha (ADR-228 §7, precisión del 2026-11-21).
- **Menú ⋯ de cada pestaña de variante** (`ActionsMenu`, dentro de la pestaña): «Cambiar nombre…»
  (`PencilIcon`), «Duplicar variante» (`CopyIcon`; suma la copia justo después y la elige; apagado
  en `FORMAT_MAX_VARIANTS`) y «Borrar variante…» (`Trash2Icon`, de peligro; apagado con una sola
  variante). Reemplaza al botón rojo «Borrar variante» que iba a la derecha de las pestañas
  (ADR-228 §2, precisión del 2026-11-21).
- **Nombre de la variante** (ADR-233): la pestaña muestra `variantNames[i]` o, vacío, «Variante
  N» por posición; hasta 12 rem, con «…» y el nombre entero en `title`. «Cambiar nombre…» o un
  doble clic vuelven la pestaña un campo (hasta `FORMAT_MAX_TEXT`): `Enter` o salir del campo
  guardan, `Esc` cancela sin cerrar el generador, vacío vuelve al automático. La copia de
  «Duplicar variante» se llama «Copia de » + el nombre que se ve, cortado a `FORMAT_MAX_TEXT`.
  `buildDefinition` omite `variantNames` si ninguna variante tiene nombre. «¿Borrar …?» y los
  textos de la caja de estado nombran la variante por su nombre si tiene. Con muchas variantes
  las pestañas pasan a un segundo renglón en vez de desbordar el diálogo.
- **`PieceStrip`**: fichas de tres renglones y cajas punteadas para las partes opcionales.
  - Clic elige; «+ Pieza» abre un menú con las seis clases, cada una con su descripción y ejemplo.
    El menú entra sin scroll en una ventana de 1280 × 800 (una descripción por renglón), se abre
    hacia la izquierda si a la derecha no entra, y `Esc` lo cierra sin cerrar el generador.
  - **Cada parte opcional lleva su propio «+»**, un cubo punteado al final de la caja, del alto de
    las fichas de adentro. Abre el mismo menú con las cinco clases que admite (dígitos, letras,
    letras o dígitos, separador y texto fijo; todas menos otra parte opcional) y suma la pieza al
    final de esa parte. **Al crear una parte opcional
    con «+ Pieza», su menú de adentro se abre solo**, para elegir la primera pieza en el mismo
    paso: vacía no deja crear el formato (`optional_empty`). Cerrarlo sin elegir la deja vacía, con
    su «+» a mano (decisión del mantenedor, 2026-11-21). Así se suma donde se ve que cae;
    el `PieceInspector` de la parte opcional ya no tiene botones de sumar, solo dice cuántas piezas
    tiene y cómo sumarle. Pasada de UI de la 1.1, 2026-11-21.
  - **Arrastre** con las APIs del navegador (sin dependencia nueva): reordena, mete y saca de una
    parte opcional, con una marca de inserción. Una parte opcional no entra en otra.
  - Con más de un renglón, una flecha al final de cada renglón (`CornerRightDownIcon`, ⤵: sigue
    hacia adelante y abajo) y otra al principio del siguiente (`CornerDownRightIcon`, ↳). La del
    final no apunta de vuelta hacia la ficha (precisión del 2026-11-21).
  - **Menú contextual de la pieza** (`PieceContextMenu`): clic derecho sobre una ficha, o la tecla
    de menú o `Mayús`+`F10` con la ficha enfocada. «Mover a la izquierda», «Mover a la derecha» y
    «Borrar pieza»; sobre la caja de una parte opcional, «Borrar parte opcional», que se lleva sus
    piezas. Flota donde se hizo el clic, sin salirse de la ventana; `Esc`, un clic afuera o un
    scroll lo cierran sin cerrar el generador. `Supr` sobre una ficha enfocada la borra.
- **`PieceInspector`**: mide lo que su contenido, **sin scroll propio**: si no entra, scrollea el
  cuerpo del diálogo. «Mover» a izquierda y derecha —la alternativa por teclado al arrastre— y
  «Borrar pieza». Para un bloque: «Qué va» (tres tarjetas `radio` con ejemplo), «Cuántos» y, si
  son letras, «Escritas». Para un separador: cuáles y un `Checkbox` «Puede faltar». Para un texto
  fijo: el campo y el aviso de guardado. Sin pieza elegida, dice cómo se ajusta, se ordena y se
  borra una pieza, con el clic derecho incluido.
- **`ContextWords`**: arranca plegada en una fila si no hay palabras, y abierta si hay. **El
  encabezado la pliega y la despliega siempre**; plegada con palabras, la fila las nombra («Solo si
  antes dice «legajo» o «leg.»») con el contador. Abierta: las palabras como etiquetas con borde
  (`rounded-md`, fondo `bg-tertiary`, borde `border-strong` al 40 %, una X cada una), en la misma fila que el campo y «Agregar», y
  debajo el mismo aviso de guardado que el texto fijo (`UX_Guidelines.md` §11b.9). El subrayado
  punteado queda solo en `FormatTestPanel` (ADR-228 §5, precisión del 2026-11-21).
- **`FormatTestPanel`**: panel **flotante** que se mueve por su encabezado. Texto de prueba,
  cantidad de coincidencias y resultado resaltado (`testFormat`). Su texto vive solo en el estado
  del componente: nunca se guarda ni se loguea.
- **`FormatStatusBox`**: en el pie, a la izquierda de los botones, de **alto fijo** (lugar para tres
  renglones de 13 px, el texto centrado en vertical) y siempre en caja. Sale de `validateFormat` y
  `compareFormat`: verde, amarillo (deja crear) o rojo (apaga el botón principal). Un texto que no
  entra en tres renglones termina en «…» y se lee entero en su `title`.
- **Confirmaciones** (`ConfirmDialog`): «¿Borrar la variante N?», que dice cuántas piezas se
  pierden, y, al cerrar con cambios —con «Cancelar», con la X o con un clic afuera—, «¿Cerrar sin
  guardar?», con «Seguir editando» y «Descartar cambios» (`UX_Guidelines.md` §11b.5).
- **Límites**: los de `Contracts.md` §6 (`FORMAT_*`). Los contadores aparecen cerca del tope.

### 13b.6 Panel de entidades (ADR-225, ADR-226, ADR-229)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.2: sin `NewTypeBand`; los tipos se crean desde «Agregar ▾».

- **`NewTypeBand`**: banda punteada arriba de la lista. Abre `UserTypeDialog` con
  `scope: "document"`, `mode: "create"`.
  - **También con el panel vacío** (un documento sin entidades ni tipos del documento): la banda va
    arriba, en su ranura, y debajo el estado vacío de siempre. Decisión del mantenedor, 2026-11-21.
- **Orden de los tipos**: primero los propios (guardados y del documento), después los del
  catálogo.
- **Un tipo del documento se muestra siempre**, aunque no tenga grupos: su banda dice «solo en este
  documento» y, vacía, muestra la fila «Todavía no tiene entidades…» con «Agregar entidad». Un tipo
  guardado sin grupos no se muestra. La lista de tipos del documento sale de
  `orchestrator.getDocumentEntityTypes`.
- **`DocumentTypeMenu`** (⋯, solo en tipos del documento): «Editar nombre y abreviaturas…»
  (`UserTypeDialog`, `mode: "edit"`), «Guardar para los próximos documentos» y «Borrar tipo…».
- **`RemoveDocumentTypeDialog`**: `alertdialog`. Con entidades, las lista y muestra el aviso «Sus
  entidades quedan libres y descubiertas», que sugiere cambiarles el tipo antes (`UX_Guidelines.md`
  §11b.10); botón «Borrar tipo y entidad(es)». Vacío, sin lista ni aviso.
  - **Con choques sin resolver** de entidades del tipo, suma antes de la lista el aviso de
    `UX_Guidelines.md` §11b.10. Recomienda resolverlos y no bloquea el botón (ADR-225 §4, precisión
    del 2026-11-20).
- **Después de guardar un tipo del documento**: la banda dice «guardado» y pierde el ⋯. El aviso
  tiene «Deshacer», sin la pista `Ctrl+Z`.
- **`FormatSubgroup`**: subnivel con el nombre del formato, **solo para formatos del usuario** y
  solo si separa algo (ADR-226 §2). Los grupos de formatos del catálogo van directo bajo el tipo.
- **`EntityFiltersPopover`**: se abre desde el botón «Filtros», flotante. Cuatro secciones de
  `Checkbox`: «Tipos» (en dos columnas, con el `TypeDot` de cada uno, su nombre en plural y su
  cantidad, en el orden de la lista; ADR-229 §5, precisión del 2026-11-21), «Tus formatos»
  (solo los formatos del usuario que separan algo dentro de su tipo, con la regla del subnivel;
  oculta si no queda ninguno; ADR-226 §3, precisión del 2026-11-21), «Modo de reemplazo» (con muestra y cantidad) y «Para revisar». Alto máximo
  de 640 px, o lo que deje la ventana; más allá scrollea por dentro. Pie con «Quitar filtros» y «Listo». Con filtros, el resumen de la lista dice
  «Mostrando N de M · Quitar filtros».
- **Conflicto resuelto**: con el filtro «con conflicto» activo, la fila muestra un `ConflictBadge`
  gris que abre `ConflictDialog`.
- **`ReplacementModeSelect`** de un tipo propio: sin «Dato falso» (ADR-229 §4).

### 13b.7 `EntityTypePicker` en la 1.1 (ADR-229 §2)

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.4: la celda punteada con campo en línea pasa a `NewTypePopover`.

- **Lista**: «Tipos del catálogo», con **doce** tipos —`Custom` ya no se ofrece—, y «Tus tipos»,
  con los guardados y los del documento. El del documento lleva el punto punteado y un `title`.
  **Sin tipos propios, «Tus tipos» no se monta.**
- **«Nuevo tipo» en línea**: una celda punteada al final de «Tus tipos», o una fila punteada bajo
  el catálogo si no hay tipos propios. Al activarla se convierte en un campo de nombre con la vista
  previa de la etiqueta y una X para descartar. Valida con `validateUserEntityType`.
  - **El campo lleva la casilla «Guardarlo»**, destildada, con el `title` «Guardarlo también para
    los próximos documentos» (ADR-225 §5, precisión del 2026-11-21). Tildada, al confirmar el
    tipo se crea y se guarda en el mismo paso, y la línea de pie del contenedor dice «Tipo nuevo:
    queda guardado para los próximos documentos.» en lugar de «Después lo editás o lo guardás
    desde ⋯ en el panel.». `NewTypeDraft` suma `save`.
- **Props nuevas**: `userTypes` (con su marca de «del documento»), `newType` (`{ name }` o
  `null`), `onNewTypeChange` y `newTypeError`. `value` pasa a `EntityTypeId | "new"`.
- **El contenedor decide el botón**: «Crear y agregar» en `WordSelectionOverlay`,
  `DocumentSearchBox` y `AddEntityDialog`; «Crear y cambiar» en `ChangeTypeDialog`. Al confirmar:
  `history.record` → `defineDocumentEntityType` → la acción de siempre. Es **una** entrada del
  deshacer. *(Enmendado por ADR-250 §5, 2026-12-18: el tipo se crea antes, en `NewTypePopover`,
  y crear y aplicar son dos entradas. Ver §13d.4.)*
- **El error de nombre** se muestra en la línea de pie del contenedor, que ya existe; no agrega
  altura.
  - Esa línea tiene el `id` al que apunta el `aria-describedby` del campo (`new-type-hint`), así
    que se lee el texto entero. Si no entra en sus renglones, se corta con «…» y el texto completo
    queda en `title` (UX §11b.17).
  - En los globos de la selección y de la lupa (`WordSelectionOverlay`, `DocumentSearchBox`), la
    línea de pie es una línea de ayuda de 12 px (`FieldHint`, UX §11b.17), en rojo con su ícono
    cuando hay error o el texto no se encontró. Su segundo renglón ocupa el espacio que hay hasta
    los botones, así que el «qué hacer» del final se lee sin mover nada. Revisión de F7,
    2026-11-21.
- **`ChangeTypeDialog`**: si el tipo elegido es propio y la entidad estaba en «Dato falso», la caja
  «Cómo queda» avisa que pasa a «Etiquetar».

### 13b.8 Visor, barra, export y configuración

- **`EntityTooltip`** (ADR-226 §4): aparece a los ~400 ms de dejar el mouse quieto sobre una
  entidad, en las dos vistas. Tipo y número, valor original, reemplazo, apariciones y, **solo si el
  formato es del usuario**, «Formato». Se cierra al salir, con `Esc` o con un clic. Un clic sin
  arrastrar sobre una entidad activa la selecciona en el panel (va a su fila y la resalta); sobre una
  desactivada solo cierra el tooltip (ADR-226 §4, precisión del 2026-11-21); no aparece
  durante una selección por arrastre, un zoom, ni con un menú o un diálogo abierto. No se ata al
  foco.
- **`SkippedFormatsNotice`** (ADR-229 §7): en la ranura de la barra que usa el aviso de análisis
  incompleto. Nombra el formato y las páginas, con «Ir a la página N».
- **`ExportDialog`**: suma el mismo aviso, una fila por formato con «Ir a la página N». No bloquea.
- **`ConflictDialog`** entre dos formatos (ADR-229 §6): cada opción con tipo, formato y origen; el
  texto de que nació resuelto. Como ya nació resuelto, mientras la elección sea la vigente el botón
  dice «Listo» y solo cierra; si se elige la otra, dice «Aplicar».
- **`SettingsDialog`**: sección nueva «Atajos de teclado» con «Ver atajos…», que abre
  **`ShortcutsDialog`**. La tabla sale de la misma fuente que declara los atajos (ADR-224 §5), y la
  barra **no** tiene ícono de atajos.
  - **«Apariencia» suma la casilla «Resaltar en el original lo que se detectó»**, tildada por
    defecto, debajo de los temas (`settings.highlightEntities`, `React_Client.md` §3.6). Destildada,
    `WordSelectionOverlay` no dibuja las cajas de §5.4b; el tooltip y el clic siguen igual. Se
    aplica al guardar, como el tema. Pasada de UI de la 1.1, 2026-11-21.

### 13b.9 Mapeo al Core

| Componente | Acción | Core |
|---|---|---|
| `DetectionFormatsDialog` | Guardar | `detection.store.commit()` → `recreateCore` si cambió el override (ADR-125 §2) |
| `FormatBuilderDialog` | Validar, probar, comparar | `validateFormat`, `testFormat`, `compareFormat` (funciones puras del façade) |
| `UserTypeDialog` | Validar | `validateUserEntityType` |
| `ImportFormatsResultDialog` | Importar | `validateFormatsFile` |
| `NewTypeBand` / `EntityTypePicker` | Crear tipo del documento | `orchestrator.defineDocumentEntityType` |
| `DocumentTypeMenu` | Editar | `orchestrator.updateDocumentEntityType` |
| `RemoveDocumentTypeDialog` | Borrar | `orchestrator.removeDocumentEntityType` |
| `DocumentTypeMenu` | Guardar para los próximos documentos | ninguna llamada al Core: `detection.store` (ADR-225 §5) |
| `SkippedFormatsNotice` | — | `REGEX_FINISHED.skippedFormats` |

## 13c. Componentes de la 1.2 — otros formatos (ADR-247)

> Fuente visual: el lienzo «Anonly 1.2 — UI de otros formatos», en claro y en oscuro, aprobado por
> el mantenedor el 2026-12-11. Los textos exactos están en ADR-247; acá va qué hace cada pieza y de
> dónde saca los datos. Las secciones anteriores que esta cambia llevan una nota que apunta acá.

**Archivos nuevos:**

```
apps/react-client/src/components/
├── load/
│   └── formatChips.ts                // los cinco formatos de la DropZone (datos, no componente)
├── screens/
│   └── scanStepFlow.ts               // ya existe: suma la descripción de «Abriendo» por formato
├── viewer/
│   ├── UnseenTextSeparator.tsx       // ADR-247 §3
│   └── HeaderNotices.tsx             // la ranura de avisos del encabezado, con «N avisos»
└── export/
    ├── ExportOutputSelect.tsx        // el desplegable pegado al nombre
    ├── ExportFootnoteSlot.tsx        // la ranura fija de 62 px
    └── ExportDocxError.tsx           // los dos estados de error del Word limpio
```

### 13c.1 Entrada: `DropZone`, avisos de carga y `PasswordDialog`

> **1.2, interfaz sin ruido (ADR-250):** ver §13d.1: los chips llevan el ícono de documento en su color, y sale la línea de formatos.

- **`DropZone`** dice «documento» y lista los formatos con un chip cada uno (ADR-247 §2). El
  `accept` del input de archivo no filtra: el formato lo reconoce el Core por el contenido
  (ADR-238 §1), y un archivo que no entra vuelve con su aviso.
- **Avisos de carga**: el estado de error de la `DropZone` (ADR-168 §2) suma un título corto
  arriba del texto. `pipelineErrorPresentation.ts` mapea cada `FORMAT_UNSUPPORTED` por su
  `reason`, `IMAGE_TOO_LARGE` (por su `reason`: megapíxeles, lado o páginas), `IMAGE_DECODE_FAILED`,
  `OFFICE_CONVERT_FAILED` (nombra el formato) y `CONVERT_TIMEOUT` (Office o imagen) a título y
  texto, con la tabla de ADR-247 §2. Test: cada código y cada `reason` tiene su texto.
  - `OFFICE_CONVERT_FAILED` falla antes de `DOCUMENT_PARSED`, así que el cliente no tiene el
    `sourceFormat`: nombra el formato por la extensión del archivo elegido (.docx Word, .xlsx
    Excel, .pptx PowerPoint), y sin una de esas dice «este documento de Office».
  - `CONVERT_TIMEOUT` con `details.pageIndex` es de una imagen; sin él, de un Office
    (`Contracts.md` §4).
- **`PasswordDialog`** se abre también por la contraseña de un Office (ADR-242), con el título «El
  documento tiene contraseña» y el nombre del archivo. La acción y la seguridad no cambian.

### 13c.2 Espera: `ScanSteps`

- Cuatro pasos fijos, como en la 1.1. La descripción de «Abriendo», el texto de la barra y la nota
  debajo salen de `document.store.sourceFormat` (ADR-247 §2), en una función pura con test.
  `sourceFormat` llega con `DOCUMENT_PARSED`, después de la conversión: mientras se abre, el
  formato sale de la extensión del archivo (`openingCopy.openingKindFor`), y sin extensión
  conocida se trata como un PDF.
- **Barra**: indeterminada con un Office; con una imagen o un TIFF, «página N de M» del progreso
  de `convert-image` (ADR-239 §2).
- «Leyendo» terminado sin OCR dice «El documento ya tenía texto» (`READ_SKIPPED_DESCRIPTION`).

### 13c.3 Revisión: visor, separador y ranura de avisos

- **`PageCanvas`** usa la proporción de cada página (`Page.width` y `Page.height`), sin forzar A4.
  La etiqueta nombra la forma de la página cuando no es vertical («hoja apaisada», «diapositiva
  16:9»).
  - Una sola escala por documento: la que lleva un A4 vertical al alto de referencia del visor.
    Así una sección apaisada mide lo mismo que sus páginas verticales, girada. Ningún lado pasa de
    1,5 veces ese alto: una imagen enorme se achica entera (`pageGeometry.ts`).
  - Sin resumen (antes del primer `Ready`) la página es A4 vertical, como en la 1.1.
- **Encabezado**: nombre del archivo, formato y páginas; con páginas del texto que no se ve, «9
  páginas y 1 de texto que no se ve». El botón dice «Exportar».
- **`UnseenTextSeparator`**: antes de la primera página con `origin: "unseen-text"`. Esas páginas
  llevan borde punteado, la marca «No va en el PDF» y «Texto que no se ve · i de N».
- **Panel de entidades**: una entidad cuyas apariciones están todas en esas páginas lleva la
  etiqueta «Solo en texto que no se ve», con su explicación en el tooltip.
- **`HeaderNotices`**: la ranura de ancho fijo que en la 1.1 tenía el análisis incompleto y los
  formatos que no se aplicaron (`SkippedFormatsNotice`, §13b.8). Suma:
  - las páginas leídas con el texto del escáner, de `Page.hiddenLayerInWords` (ADR-245 §7;
    errata de ADR-249 §3: decía `Page.hiddenLayer`, que con la opción apagada no está), con
    «Ir a la página N»;
  - la marca de agua o el WordArt, de `Document.figureText` (ADR-243 §10.2), con «Qué hacer» y su
    globo.
  - Con dos avisos o más, dice «N avisos» con «Ver avisos», que abre un globo flotante con cada uno.
    Entre los dos avisos de la 1.1 sigue mandando su orden: se cuenta uno solo.
  - Sin avisos, «Análisis completo» (en `Ready`; reemplaza al «Listo» de la 1.1).
- La página leída con el texto del escáner lleva en su etiqueta «Leída con el texto del escáner».

### 13c.4 `ExportDialog` en la 1.2

- **Nombre**: el campo tiene solo el nombre; default `<nombre del archivo>-anonimizado`.
  `normalizeExportFilename(name, output)` saca una extensión que el usuario haya escrito y agrega
  `exportExtension(output)`; vacío, cae al default.
- **`ExportOutputSelect`**: lista `exportOutputsFor(document.sourceFormat)`, con extensión, nombre y
  línea de ADR-247 §5. Viene elegida `defaultExportOutput(sourceFormat)`, salvo con
  `document.docxUnavailable`, que deja el Word limpio deshabilitado y elige el PDF de imagen. **No se
  persiste**: cada vez que se abre el diálogo empieza de nuevo.
- **Opciones que manda**: `output`; `pdfA`, `true` con `pdf-image` y `pdf-text` y `false` con
  `docx`, sin control a la vista (ADR-246 §2); `includeMarkerLegend` con las tres salidas.
- **La casilla de la referencia** cambia su descripción con el Word limpio (ADR-247 §5).
- **`ExportFootnoteSlot`** (62 px, alto fijo): el aviso de las páginas del texto que no se ve, con
  «Ir a la página N», o lo que no lleva el Word limpio, o lo que no lleva el PDF. «Ir a la página
  N» cierra el diálogo y lleva al visor, como en ADR-229 §7.
- **Aviso de escaneos leídos con el texto del escáner**: arriba del formulario, con su texto según
  la salida (ADR-247 §5). No bloquea.
- **`ExportDocxError`**: con `EXPORT_DOCX_UNLOCATED`, la lista de datos sin ubicar sale de
  `details.replacements` (página y caja); el tipo y el valor los pone la UI con la aparición de
  esa caja, y nunca salen a un log, con «Ir a la página N» y «Elegir
  otra salida»; con `EXPORT_DOCX_VERIFY_FAILED` o `EXPORT_PDF_TEXT_VERIFY_FAILED`, el texto del
  control final. Botón principal: «Exportar en PDF de imagen», que vuelve a pedir el export con
  `output: "pdf-image"` y el mismo nombre.
- **El diálogo no cambia de alto** entre salidas ni entre el formulario y el error.

### 13c.5 `SettingsDialog`: escaneos que ya traen texto

- En «Análisis», debajo de los idiomas: el subtítulo «Escaneos que ya traen texto» y una
  `Checkbox` (§8.4) con la etiqueta y la ayuda de ADR-247 §6. Destildada por defecto
  (`settings.ocr.readHiddenLayer`, `React_Client.md`).
- Con un documento abierto, cambiarla y guardar llama a `reanalyze` con
  `ReanalyzeConfigPatch.ocr` (ADR-245 §5); la nota va en la ranura fija de los idiomas.

### 13c.6 Mapeo al Core

| Componente | Dato o acción | Core |
|---|---|---|
| `DropZone` | Abrir | `orchestrator.importDocument` (el formato lo reconoce el Core) |
| Avisos de carga | — | `PIPELINE_FAILED.error.code` y `details.reason` |
| `ScanSteps` | Descripción de «Abriendo» | `Document.sourceFormat` |
| `UnseenTextSeparator` | — | `PageOverview.origin === "unseen-text"` (ADR-249) |
| `HeaderNotices` | Escáner / marca de agua | `PageOverview.hiddenLayerInWords` / `DocumentOverview.figureText` (ADR-249) |
| `ExportOutputSelect` | Salidas | `exportOutputsFor`, `defaultExportOutput`, `exportExtension`, `DocumentOverview.docxUnavailable` (ADR-249) |
| `ExportDialog` | Exportar | `requestExport({ output, pdfA, includeMarkerLegend, … })` |
| `ExportDocxError` | — | `EXPORT_DOCX_UNLOCATED`, `EXPORT_DOCX_VERIFY_FAILED`, `EXPORT_PDF_TEXT_VERIFY_FAILED` |
| `SettingsDialog` | Escaneos que ya traen texto | `OcrConfig.readHiddenLayer`, `reanalyze` |

---

## 13d. Interfaz sin ruido (ADR-250, ADR-251)

> Fuente visual: el lienzo «Anonly — Interfaz sin ruido», en claro y en oscuro, cerrado por el
> mantenedor el 2026-12-17. Las reglas están en `Interfaz_Sin_Ruido.md`, y los textos exactos, en
> ADR-250. Acá va qué hace cada pieza y de dónde saca los datos. Las secciones anteriores que esta
> cambia llevan una nota que apunta acá; donde choquen, gana esta.

**Archivos nuevos o que cambian de papel:**

```
apps/react-client/src/components/
├── common/
│   ├── AddMenu.tsx                // «Agregar ▾»: opciones con título y una línea
│   ├── EntityTypeIcon.tsx         // reemplaza a TypeDot: ícono del tipo en su color
│   └── ModeGlyph.tsx              // el glifo de cada modo en su caja chica
├── screens/
│   ├── HowItWorksSteps.tsx        // reemplaza a HowItWorks: la línea de tres pasos
│   ├── WhatItFinds.tsx            // «Qué encuentra», reemplaza a DetectionCard
│   └── whatItFindsExamples.ts     // los ejemplos inventados de cada tipo (datos)
└── entities/
    ├── DocumentModeCard.tsx       // «Todo el documento» en un renglón
    └── NewTypePopover.tsx         // «Nuevo tipo de entidad» flotante en «Agregar entidad»
```

Salen `HowItWorks`, `LoadGuarantees`, `DetectionCard`, `NewTypeBand` y `EmptyPanelNewType`, con
sus tests.

### 13d.1 Inicio (`LoadScreen`)

- **Caja principal**: sin antetítulo; título y bajada de ADR-250 §2; `DropZone`; debajo,
  `HowItWorksSteps`.
- **`DropZone`**: los chips de `formatChips.ts` llevan un ícono de documento (de imagen, en
  «Imágenes») en el color de su formato, en lugar del punto. Sale la línea de formatos de ADR-247
  §2. Los cuatro estados (ADR-168 §2) y su recuadro fijo no cambian.
- **`HowItWorksSteps`**: un `<ol aria-label="Cómo funciona">` con los tres pasos y sus íconos;
  las flechas van con `aria-hidden`. Sin animación.
- **`WhatItFinds`**: un renglón por `EntityType` salvo `Custom`, en el orden del catálogo, con
  `EntityTypeIcon`, el nombre en plural y un ejemplo en monoespaciada. Los ejemplos son textos
  fijos inventados (`whatItFindsExamples.ts`), nunca datos de un documento. Cierra con «Y los tipos
  que crees vos.» y el enlace «Ver y editar los formatos», que abre `DetectionFormatsDialog` como
  hoy lo abre la tarjeta.
- **Pie**: sin cambios (§2.9, §2.9b).

### 13d.2 Panel de entidades

- **Cabecera** (`EntitiesPanel`): el resumen («10 entidades en 4 tipos»), `AddMenu` primario con
  «Tipo de entidad» (abre `UserTypeDialog`, `scope: "document"`, `mode: "create"`) y «Entidad»
  (abre `AddEntityDialog`), el buscador, el orden **Número | A–Z**, «Filtros», y «Expandir todo» y
  «Plegar todo» como hoy. **Sin encabezado de columnas.**
- **`DocumentModeCard`** (reemplaza a la caja de `DocumentModeSelect`, §3.9): una tarjeta de un
  renglón con «Todo el documento» y el selector de modo. Con filas de modo propio —las de un tipo
  con regla de tipo más las que tienen regla de grupo, el N de ADR-169 §5— la tarjeta va en ámbar
  con un triángulo y «1 editada» o «N editadas», con el globo de ADR-250 §3. Con N = 0 no se
  enciende ni confirma, aunque quede una regla que no toca ninguna fila (la de un tipo sin
  entidades): el barrido la borra igual y el toast la devuelve. La confirmación cuenta solo las
  reglas que tocan filas. Su menú **no ofrece «Iniciales»** (ADR-251 §5).
- **`EntityTypeGroup`**: la banda con `EntityTypeIcon`, el nombre en mayúscula, el contador y el
  selector de modo del tipo, con el mismo dibujo que el de la fila. «Iniciales» solo en Personas.
- **`EntityGroupItem`**: grilla de columnas fijas salvo el nombre: casilla · N.º · nombre ·
  `×N` · género · modo · ⋯.
  - El N.º, como en §3.3: `indexInType` con dos dígitos, desde `Ready`.
  - **La celda del nombre** lleva el nombre (con «…» y el nombre entero en `title`), el punto azul
    del valor editado (ADR-078) y la marca «Solo en texto que no se ve» (ADR-247 §3) a su derecha,
    y **los avisos alineados al borde derecho de la celda**, en un grupo con `margin-left: auto` y
    4 px entre ellos. El nombre es lo que se encoge.
  - **Los avisos** (`warningSymbols.tsx`) conservan forma, color y tamaño (22 px; espacio justo,
    26×22). El de espacio justo pierde `anonly-squeeze`. El globo (título en negrita y texto de
    ADR-250 §3) abre con hover y con foco, y queda por encima de las filas siguientes: el hover del
    aviso no usa `filter`.
  - `×N` lleva `title` «Aparece N veces» o «Aparece 1 vez».
- **`ReplacementModeSelect`**: el disparador es `ModeGlyph` + forma corta + flecha, en una ranura
  de ancho fijo donde entra «Tapar con negro» (el lienzo: 164 px a 12,5 px). Hereda: sin borde y en
  gris. Con modo propio: borde y fondo de acento, y negrita. El menú lista, por modo, el glifo, el
  nombre largo, la descripción fija y el valor exacto de `replacementPreviews` (para `initials`,
  `replacementPreviews.initials`). **Sale el pie «Volver al modo de <tipo>».**
  - **Qué modos ofrece**: «Iniciales» va segundo, solo si `group.type === EntityType.Person`
    (ADR-251 §5). Un tipo propio sigue sin «Dato falso» (ADR-229 §4).
- **`EntityFiltersPopover`**: «Tipos» con `EntityTypeIcon`; «Tus formatos» como está; «Modo de
  reemplazo» con `ModeGlyph` y la cantidad, el modo sin entidades más claro; «Para revisar» con sus
  tres opciones y su línea. Pie «Quitar filtros» y «Listo».
- **`ChangeTypeDialog`**: una persona en «Iniciales» que pasa a otro tipo muestra en «Cómo queda»
  que pasa a «Etiquetar», como «Dato falso» hacia un tipo propio (ADR-251 §5).
- **Estados vacíos**: sin `NewTypeBand`. Un tipo del documento sin entidades sigue mostrando su
  banda y «Todavía no tiene entidades…».

### 13d.3 `UserTypeDialog`

- Sin bajada. El campo «Nombre» lleva el contador `N/40` desde los 32 caracteres y el error
  («Solo letras, números, espacios y guiones.», o el nombre repetido) recién después de escribir.
  Los dos usan el espacio que ya hay bajo el campo.
- «Se reemplaza por» muestra `[ETIQUETA 01]` armado con el nombre. «Versiones cortas» es un
  `<details>` plegado con «Corta» y «Mínima».
- **Caja «Usarlo también en próximos documentos»**: casilla con su línea de un renglón. Sin
  marcar: «Si no lo marcás, el tipo se borra al cerrar este documento.»; marcada: «Se guarda en
  Formatos de detección.», con borde y fondo de acento. La caja no cambia de alto.
- Pie: «Cancelar» y «Crear tipo».

### 13d.4 `AddEntityDialog` y `EntityTypePicker`

- Paso 1 sin cambios. Entre las apariciones va una línea, y después de la última no.
- **`EntityTypePicker`**: grilla de tarjetas (`role="radio"`) con borde, `EntityTypeIcon` y el
  nombre, que se levantan con el hover. «Catálogo» y «Tus tipos» son dos secciones. Un tipo propio
  lleva el ícono de etiqueta y un borde entero (guardado) o punteado (solo de este documento), con
  su globo.
- **«Nuevo tipo de entidad»**, abajo, abre `NewTypePopover`, flotante sobre el botón: nombre, «Se
  reemplaza por», la caja de guardar de §13d.3, «Cancelar» y «Crear tipo». Crea con
  `defineDocumentEntityType` (y guarda si se marcó, como `UserTypeDialog`), suma el tipo a «Tus
  tipos» y lo deja elegido. Reemplaza a la celda punteada con campo en línea de §13b.7. Crear el
  tipo registra su propia entrada del deshacer, y el agregado o el cambio de tipo, la suya
  (`React_Client.md` §3.9).
- El mismo selector va en el globo «Agregar «X» como…» y en `ChangeTypeDialog`.

### 13d.5 `DetectionFormatsDialog`

- Encabezado: título, `AddMenu` («Tipo de entidad» abre `UserTypeDialog`, `scope: "saved"`;
  «Formato» abre `FormatBuilderDialog` con «Es un…» por elegir), el ⋯ con «Importar…» y
  «Exportar…» con sus íconos, y cerrar.
- Cada banda de tipo lleva `EntityTypeIcon` y «Editar» con el lápiz. Sale el «Nuevo formato» de
  cada banda; el formato de un tipo propio se suma desde el ⋯ de su banda.
- «Tus tipos» vacío: el texto de ADR-250 §6. Sale la banda punteada «Nuevo tipo».
- El pie con el escudo no cambia.

### 13d.6 `FormatBuilderDialog`

- **El diálogo** (ajuste del 2026-12-19): tamaño `builder`, de 880 px, sin bajada.
  - Arriba, «Nombre» y «Es un» en dos columnas (la segunda de 220 px), con campos de 36 px. El
    placeholder del nombre es «Por ejemplo, Legajo de agente», y su `aria-label` sigue siendo
    «Nombre del formato».
  - Debajo, un lugar fijo de 22 px para «Ponele un nombre para reconocerlo en la lista.», en rojo.
    Aparece si el nombre está vacío y el usuario salió del campo o tocó «Crear formato». El
    estado del pie no habla del nombre (`evaluateBuilder` con `nameApart`), y «Crear formato» no se
    deshabilita por él: tocarlo muestra el aviso y lleva el foco al campo.
  - A la derecha de las pestañas, «Otra forma de escribir el mismo dato». Cerca del tope, el
    contador ocupa su lugar.
  - Debajo de la caja, la línea «Se lee» mide 34 px: un ojo, la lectura y el ejemplo en un recuadro
    de código. Sin ejemplo, no dice «Ejemplo».
- **`PieceStrip`**:
  - La tira tiene fondo `bg-tertiary` y mide al menos 86 px.
  - Cada pieza es una ficha de un renglón, de 50 px (44 dentro de una parte opcional), sin
    manija. Lleva un glifo de 26 px (`0–9`, `Aa`, `A1`, `- /`, `«»`, `( )`), qué es y un resumen
    en monoespaciada (`pieceChip`). Con el hover sube 1 px; elegida, borde y anillo de acento.
  - «+ Pieza» es un botón de 50 px con borde punteado de acento. Adentro de una parte opcional
    mide 44 px y es solo el «+».
  - «+ Pieza» va inmediatamente después de la última pieza, dentro del mismo grupo que se parte en
    renglones, así que baja con ellas.
  - La parte opcional: borde punteado de 1,5 px en `--opt-line` (`#9ca3af`, más oscuro en el
    hover), fondo `--opt-bg`, y el rótulo «( ) Parte opcional» como etiqueta de 16 px de alto
    apoyada sobre el borde. Elegida, borde y rótulo en acento.
  - El arrastre, la marca de inserción y el menú contextual quedan como en §13b.5.
- **`PieceInspector`**: una flechita lo une con la pieza elegida. «Mover a la izquierda» y «Mover a
  la derecha» son botones de ícono (‹ ›) con su `aria-label`, y borrar es el tacho, con
  `aria-label` «Borrar pieza», sin texto. El aviso del texto fijo dice «Usá un texto general, como
  «HC-» o «LEG».» (`SAVED_TEXT_NOTICE`).
  - Mide siempre 172 px (ajuste del 2026-12-19). Arriba, «Pieza N» y el nombre de la pieza en
    gris; dentro de una parte opcional, «Pieza N de la parte opcional».
  - Cada fila tiene un rótulo de 96 px a la izquierda. «Qué va», «Cuántos» y «Escritas» son
    segmentos (`role="radiogroup"`): una tira gris con la opción elegida en blanco. «Qué va» lleva
    el glifo de cada clase. Los números van en un control de 30 px con − y +, y un rango dice
    «1 a 2».
  - El separador: «Cuáles admite» son botones que se prenden (`aria-pressed`), y debajo dice
    «Podés elegir varios: cualquiera de ellos cuenta.», o en rojo «Elegí al menos uno.».
  - El texto fijo: un campo de 220 px en monoespaciada, con el placeholder «Por ejemplo, LEG» y
    el contador «n/40», y dos notas: «Tiene que estar escrito igual. Se tapa junto con el dato.» y
    `SAVED_TEXT_NOTICE`.
  - La parte opcional dice qué tiene adentro y cómo se le suman piezas. Una variante sin piezas
    dice «Sumá una pieza con «+ Pieza». Cada pieza es un tramo del dato.».
- **`ContextWords`**: siempre una caja con borde, plegada o abierta. El encabezado mide 40 px:
  flecha, ícono, «Solo si antes dice una palabra» (o las palabras, «Solo si antes dice «legajo»»)
  y, a la derecha, «Opcional» o el contador. Abierta, el contenido va alineado con el título. El
  campo y un botón «+» pegado van en un solo control de 28 px de alto con un solo anillo de foco. `aria-label` «Agregar la palabra». `Enter` en el campo agrega (con
  `preventDefault`, para no enviar el diálogo). El aviso: «La palabra no se tapa. Usá palabras
  generales, como «expediente» o «exp.».»
- **`FormatStatusBox`** pasa a ser un estado con ícono, al pie, a la izquierda de los botones:
  verde, ámbar o rojo, con los textos de UX §11b.16. Ocupa hasta dos renglones (`line-clamp-2`),
  con el alto de los dos siempre reservado (39 px), y el texto de un renglón va centrado. Si un
  texto no entra ni en dos, termina en «…» y se lee entero en `title`.

### 13d.7 Hover y foco en toda la app

- Toda superficie que se toca lleva una transición de 120 ms en fondo, borde, color, sombra y
  `filter`.
- El hover genérico de un botón habilitado: `brightness(.96)` en claro y `brightness(1.15)` en
  oscuro. El botón principal: `.9` y `1.1`. Los enlaces se subrayan. `:focus-visible` muestra lo
  mismo.
- Un elemento que abre un globo no usa `filter` en su hover: el `filter` crea un contexto de
  apilamiento y el globo quedaría debajo de lo que sigue.
- La regla general de los botones no fija `font`: el tamaño lo pone cada componente.

### 13d.8 Mapeo al Core

| Pieza | Dato |
|---|---|
| `ReplacementModeSelect`, opción «Iniciales» | `EntityGroup.replacementPreviews.initials` (ADR-251 §1) |
| Pedido de «Iniciales» | el mismo `GROUP_UPDATE_REQUESTED` o `RULE_CREATED` de cualquier modo, con `ReplacementMode.Initials` |
| «N editadas» | el mismo dato que hoy (ADR-169 §5) |
| `WhatItFinds` | `EntityType` y los nombres en plural del cliente; los ejemplos son fijos |
| `NewTypePopover` | `defineDocumentEntityType`, como `UserTypeDialog` |

### 13d.9 Lo que el mantenedor aprobó al ver las capturas (2026-12-18)

Detalles que el lienzo no fijaba o que la implementación resolvió de otra forma. El mantenedor
los vio en la app, en claro y en oscuro, y quedan así:

- **Panel (§13d.2)**: ×N va antes del género, y el N.º es texto plano. El panel de filtros mide
  22,5rem.
- **`UserTypeDialog` (§13d.3)**: tamaño `lg`. El campo del nombre tiene el placeholder «Por
  ejemplo, Legajo». El error `name_invalid_chars` conserva su texto de UX §11b.16.
- **Tarjetas de «Tus tipos» (§13d.4)**: una segunda línea dice «Guardado» o «Solo este documento»,
  además del borde y el globo.
- **Formatos (§13d.5)**:
  - las bandas siguen con la tarjeta de antes, no con la banda teñida en mayúsculas del lienzo;
  - sale la bajada del encabezado;
  - la opción del ⋯ de un tipo propio se llama «Agregar formato», y el ícono de «Formato» en
    `AddMenu` es un rompecabezas (`PuzzleIcon`);
  - «Es un…» sin elegir muestra «Elegí qué dato es», y el estado dice «Elegí en «Es un…» qué
    dato es.».
- **Generador (§13d.6)**:
  - las fichas seguían de tres renglones y 72 px. El 2026-12-19 el mantenedor pidió las del
    lienzo, de 50 px con glifo, y el generador entero como el lienzo (§13d.6);
  - la palabra de contexto tiene el placeholder «Una palabra, como «leg.»»;
  - el tacho de una pieza se llama siempre «Borrar pieza»;
  - el verde al editar dice lo mismo que al crear;
  - el verde usa `--color-success-strong` (§10): el `--color-success` daba 2,5:1 sobre blanco.
- **Hover (§13d.7)**: el botón rojo usa el hover genérico, y un disparador de globo
  (`data-tip-trigger`) no lleva `filter`.


---

## 13e. Convertir archivos (1.3, ADR-257)

> Fuente visual: el lienzo «Anonly — Convertir archivos», en claro y en oscuro, aprobado por el
> mantenedor el 2026-12-22. Acá están los pasos 1 a 3 de ADR-258 §9: pasar a PDF, unir, pasar un PDF a
> otro formato, cambiar sus páginas o su contraseña, limpiarlo, sacar sus fotos y cambiar el formato de una
> imagen. Cada paso suma sus acciones a esta sección.

```
apps/react-client/src/components/
├── common/
│   ├── IconButton.tsx          // botón de 32 px con solo un ícono y su nombre
│   └── PasswordFormDialog.tsx  // el formulario de contraseña, también de PasswordDialog
├── screens/HomeHeader.tsx      // la barra de Inicio y de esta pantalla
└── convert/
    ├── ConvertEntry.tsx        // la tarjeta de Inicio, debajo de «Qué encuentra»
    ├── ConvertScreen.tsx       // la pantalla: zona de carga, o archivos y panel
    ├── ConvertFileList.tsx     // la lista, con el avance y las fallas en cada fila
    ├── PdfPageGrid.tsx         // las páginas, con un solo PDF
    ├── PageSheet.tsx           // una hoja, con lo que va a cambiar dibujado encima, y el lugar de corte
    ├── ConvertPanel.tsx        // menú, detalle, avance y resultado
    ├── ActionOptions.tsx       // las opciones de cada acción
    ├── PageOptions.tsx         // las de numerar, marcar y separar
    ├── optionControls.tsx      // los controles con que se arman
    ├── PageMarks.tsx           // el número o la marca sobre una hoja, como van a salir
    ├── InsertPagesButton.tsx   // «Agregar páginas de otro PDF»
    ├── drawStyle.ts · partColor.ts · pickedImage.ts   // colores, letras, grosores e imágenes
    ├── FillPages.tsx · FillOptions.tsx       // editar y firmar: las páginas y su panel
    ├── TextBlocks.tsx · textNotes.ts         // los textos que el PDF ya trae, y sus avisos (ADR-285)
    ├── fillTools.ts            // lo que se pone en la página (puro)
    ├── ComparePages.tsx · CompareOptions.tsx // comparar: los dos PDF y la lista
    ├── ReviewPages.tsx · ReviewWords.tsx     // las palabras dudosas: las hojas y su panel
    ├── usePageImage.ts         // la imagen de una página, solo mientras está cerca
    ├── pageTools.ts            // orden, cortes y medidas (puro)
    ├── AddFilesButton.tsx · FileKindIcon.tsx
    ├── addPages.ts             // sumar páginas de otro PDF, con su aviso
    ├── convertModel.ts         // qué se ofrece y todos los textos (puro)
    └── saveOutputs.ts          // guardar uno, o varios en una carpeta
```

- **`ConvertScreen`** se ve en lugar de `LoadScreen` cuando `convert.store.open`. Reusa la `DropZone`
  con sus textos (`idle`) y el `DropOverlay` para agregar soltando.
- **Al abrir**: el primer archivo se abre en la zona de carga. Si es el único y falla, el motivo va ahí.
  Con varios, cada uno se abre en su fila y el panel espera a que termine el último.
- **Medidas** (ADR-258 §10): la pantalla llega a 1440 px de ancho y el panel mide 456 px en todas las fases.
- **El menú** sale de `menuFor`, en grupos: «Juntos», con varios PDF; «Pasar a», con un botón por formato;
  «Páginas», «Editar y proteger» y «Archivo», de a dos por fila. En una ventana baja los renglones se achican para que entre sin
  desplazarse. Con varios PDF, las que se aplican a cada uno van en
  «Cada archivo». Sin PDF, o con tipos mezclados, es una sola lista sin título.
- **`AddFilesButton`**: debajo de la lista es una zona punteada como la de carga, que siempre queda a la vista;
  la que se desplaza es la lista. Soltar vale en toda la pantalla.
- **Avance de un escaneo**: «Leyendo el escaneo: página 3 de 20», con su barra. El renglón está siempre, vacío
  si no hay escaneo.
- **La falla de un solo PDF** se lee en el panel, porque la izquierda muestra sus páginas y no una fila.
- **`ConvertPanel`**: con una sola acción posible entra directo a su detalle. Agregar o quitar archivos
  rehace el menú, y conserva la acción elegida si todavía sirve. Los botones quedan siempre abajo.
- **`ConvertFileList`**: al unir, las filas se ordenan arrastrando o con «Subir» y «Bajar». Una falla queda
  marcada al volver al detalle, para saber qué quitar.
- **`PdfPageGrid`**: cada miniatura se pide cuando su lugar entra en pantalla, de a una. Muestra cómo va a
  quedar el PDF antes de convertir: el orden, los cortes, el recorte, los números o la marca de agua. Nada se corre
  al elegir una acción.
- **Ordenar, girar o borrar**: se arrastra, o se mueve con las flechas. Cada cambio se deshace con Ctrl+Z, y borrar o
  insertar avisa con «Deshacer». Las páginas de otro PDF van al final, con borde azul y una letra («A1»).
- **Agregar, con un solo PDF** (ADR-272 §5): el encabezado lleva «Agregar archivos», que los suma a la lista. «Agregar páginas de
  otro PDF» es una opción de «Páginas», y está también en «Ordenar, girar o borrar». Al agregar páginas se pasa a ordenarlas, y la
  grilla se desplaza hasta la primera nueva. Si el PDF no se pudo abrir o no se puso la contraseña, nada cambia.
- **Zoom de la grilla** (ADR-258 §13): «Achicar las páginas» y «Agrandar las páginas», en el encabezado. Los tamaños son 1, 1,5,
  2, 3 y 4 veces (`SHEET_SCALES`). Lo dibujado encima crece igual, la primera página a la vista sigue a la vista, y la imagen
  anterior queda hasta que llega la nítida. Vuelve a 1 al entrar a la pantalla o quitar el PDF.
- **Separar** (ADR-272 §4): cada hoja lleva abajo el color de su parte, o de cada una si dos rangos la comparten, y el lector de pantalla dice en qué PDF sale. El lugar
  entre dos páginas es un botón; tocarlo con otros cortes a la vista los pasa a mano. «Por rangos» no lleva esos botones, y apaga las
  páginas que no salen. El panel dice cuántos PDF salen.
- **Numerar y marca de agua** (ADR-272 §2, §3 y §6): se ven sobre las hojas como van a salir, con las mismas cuentas del motor. Al
  entrar, la grilla pasa al tamaño 1,5 si estaba en 1. «Solo algunas» admite «1-3, 8», y con algo que no sirve el botón se
  apaga. El doble faz se apaga en el centro, y al prenderlo ahí el número pasa a la derecha. Con «Debajo» y páginas escaneadas, avisa
  que la marca no se va a ver.
- **Limpiar datos ocultos**: una lista fija dice qué se saca (`CLEANED`), y no son casillas: siempre sale todo. La única
  casilla es el texto invisible de un escaneo, porque sacarlo quita la búsqueda, y se ve solo si hay alguno.
- **Sacar las fotos** es una opción de «Pasar a imágenes», no otra acción del menú.
- **Cambiar el formato** se ofrece solo si toda la lista son imágenes.
- **Hacerlo buscable** se ofrece solo si a todos los PDF les falta el texto de alguna página. El encabezado de un escaneo
  dice «6 páginas escaneadas».
- **Comprimir**: el resultado dice cuánto pesaba y cuánto pesa (`weightCopy`). Si ya no se podía achicar, o no llegó al
  máximo pedido, también.
- **Pasar a PDF/A**: si una página tuvo que quedar como imagen, el resultado dice cuál.
- **Un PDF dañado** no vuelve a la zona de carga: su fila dice «Está dañado y no se puede abrir». Si es el único, el panel
  ofrece «Intentar repararlo» y sigue hasta el resultado; con otros, el botón va en la fila. Mientras el archivo reparado
  siga abierto, «Guardar reparado» está en el menú.
- **Actualizar el formato** se ofrece si toda la lista es de formatos viejos. El detalle nombra los que van a salir.
- **Editar y firmar** (ADR-272 §1 y ADR-285): en lugar de la grilla, las páginas a tamaño de lectura con los casilleros encima.
  - Sin herramienta elegida, un clic en un texto del PDF lo corrige ahí mismo (`TextBlocks.tsx`), por párrafo entero. Un clic afuera o
    Ctrl+Enter confirma y Escape cancela. Se mueve, se saca y cambia de color y tamaño igual que lo agregado, con un solo «Deshacer».
  - Debajo de «Cómo sale» se avisa lo que no salió igual (`textNotes.ts`): letras que faltaban, texto sin lugar o fuera de la hoja,
    páginas que no se pueden corregir y escaneos.
  - «Agregar» (texto, imagen, firma, fecha, tilde y cruz) se pone con un clic. «Dibujar y marcar» (resaltar, lápiz, línea, flecha,
    recuadro y círculo) se arrastra, y la herramienta sigue elegida hasta tocarla de nuevo o apretar Escape.
  - «Cómo sale» aparece solo si sirve: color, letra, tamaño, negrita o grosor. Cambia lo que está marcado y lo próximo.
  - Todo se mueve, se estira desde la esquina y se saca con «Deshacer». Con el teclado, flechas y Suprimir. Un recuadro se agarra
    del borde, así se puede tocar lo que tiene adentro.
  - Volver a entrar conserva lo escrito, y la firma dura mientras la pantalla está abierta. De una foto queda solo el trazo.
- **Comparar**: con un PDF, el botón es «Elegir el otro PDF»; con dos, se ve cuál es el original y se pueden intercambiar.
  El resultado son los dos lado a lado con cada diferencia marcada; tocar una en la lista lleva a los dos hasta ella.
- **Revisar las palabras dudosas** (ADR-273): al convertir un escaneo, el resultado dice cuántas hay y suma «Revisar las 8 palabras
  dudosas» debajo de «Guardar». No aparece si no hay ninguna.
  - A la izquierda, las hojas leídas con las dudosas subrayadas: naranja la que falta y verde la revisada. Tocar una lleva a ella.
  - A la derecha, de a una y con la forma de `ConflictDialog` (§6.2): el contador, el recorte de la hoja, lo que leyó Anonly, y las
    opciones en la misma caja (`common/ChoiceGroup.tsx`). «Escribir otra» es una opción más, con su campo.
  - «Aplicar» y «Saltear» pasan a la siguiente. Cada cambio avisa con «Deshacer», que también vuelve a esa palabra.
  - «Atrás», junto a «Saltear», va al paso anterior: la palabra que se aplicó o se salteó, como estaba. Ctrl+Z hace lo mismo.
    Sin pasos, está apagado (pedido del mantenedor, 2026-12-26). Al saltear la última, el aviso ofrece volver a ella.
    El aviso va por encima de los botones, con `--anonly-toast-bottom`, como con la tarjeta de actualización.
  - Las que se leyeron igual van juntas, con «Cambiar las 3 veces que aparece así» marcada. Sin marcar, las demás quedan para después.
  - Al terminar o con la flecha del título, que vuelve al resultado, el archivo se vuelve a armar con lo aplicado y el resultado dice cuántas correcciones lleva. Sin
    cambios, no se rearma.
- **«Convertir con Anonly»**, el clic derecho de Windows, abre la pantalla con los archivos elegidos, o los suma a los que haya.
  Con un documento abierto no abre nada: un aviso cuenta cuántos esperan y dice «Se abren cuando vuelvas a Inicio.». El que no se
  pudo leer se nombra. Lo mismo si llegan mientras se convierte o se mira un resultado: esperan, y no se pierde ninguno. Volver a Inicio
  a mitad de una tanda sí la corta, como con cualquier archivo que se estaba abriendo.
- **Tipos mezclados**: al pasar a PDF, las opciones de «Excel» y de «Imágenes» llevan su título.
- **Contraseña nueva**: se escribe a la vista, porque un error de tipeo no tiene arreglo.
- **Guardar**: uno solo, como el export. Varios, en una carpeta que se elige una vez; si el nombre existe,
  el nuevo lleva un número («Nota (2).pdf»). Si la escritura falla, no queda un archivo vacío.

| Pieza | Dato |
|---|---|
| Abrir, quitar, miniaturas y convertir | `IAnonymizationCore.files` (`Contracts.md` §3.6), por `core-adapter/fileTools.ts` |
| Recorte y cortes por peso, antes de convertir | `files.cropBoxes` y `files.splitPoints` |
| Casilleros y tamaño de las páginas | `files.formFields`, por `core-adapter/formFill.ts` |
| Diferencias | `files.compare` |
| Lo leído de un escaneo y sus correcciones | `files.scannedPages` y `files.correctScan`, por `core-adapter/wordReview.ts` |
| Qué es dudoso y qué se sugiere | `spelling/doubtfulWords.ts` (puro), en `spelling/spelling.worker.ts` |
| Archivos del clic derecho | `window.anonlyShell`, por `core-adapter/convertRequests.ts` |
| Motivo de una falla | `EngineError.code` y `details`, con los textos de §13c.1 y los de `failureMessage` |

---

## 13f. Revisar, exportar y recuperarse (1.3.2, ADR-280, ADR-281)

- **`SuggestionsCard`** (panel de entidades, entre los filtros y `DocumentModeCard`): 40 px, fondo neutro y el «?» ámbar de las filas.
  - En reposo: «4 sugerencias por revisar» y «Revisar». No aparece sin sugerencias.
  - En recorrido: «2/4», el dato, anterior y siguiente, «No es un dato» y «Ocultar». La fila se resalta y el documento va al lugar.
  - Cada decisión avisa con «Deshacer»: «“X” queda oculto» o «“X” queda a la vista». Al terminar, «Sugerencias revisadas».
  - Esc sale del recorrido. Sigue el orden de la lista en pantalla.
- **`EntityFiltersPopover`**: la sección «Estado» va arriba de Tipos y Modo y suma «Sugeridas», con su contador.
- **`AddEntityDialog`**: el campo «¿Qué querés ocultar?» es un área de texto; «Escribilo como aparece en el documento. Para agregar varios,
  uno por renglón.»
  - Con un renglón se comporta como siempre. Con varios, cada uno dice «3 apariciones», «Ya está oculto» o «No aparece».
  - El botón dice cuántos se agregan: «Agregar 3 datos». Los repetidos cuentan una vez.
- **`DocumentsPopover`**: «Exportar varios» en el encabezado, con dos documentos o más listos para revisar.
- **`BatchExportDialog`**: casillas con el estado de cada documento, formato (PDF de imagen o PDF con texto), página de referencia, y
  «Cada archivo se guarda con el nombre original y “-anonimizado”.»
  - No se pueden elegir los que tienen conflictos («Tiene 1 conflicto sin resolver», con «Resolver») ni los que se analizan.
  - Las advertencias no bloquean: «2 sugerencias sin revisar», «3 páginas sin analizar».
  - «Elegir carpeta y exportar 3» → «Exportando 1 de 3», con «Cancelar» → «Se guardaron 3 documentos», con la carpeta y la lista.
  - Lo que ya se guardó queda guardado aunque se cancele el resto.
- **`ExportDialog`, antes de exportar**: «Revisá esto antes de exportar».
  - «No se buscaron nombres en 3 páginas», con cuáles, y «Volver a analizar».
  - «Estas páginas no se pudieron leer y no tienen nada marcado para tapar.», con «Tapar la página entera» e «Ir a la página».
- **`ExportProgress`**: progreso con «Cancelar»; «La copia está lista» con «Guardar»; «El archivo no se guardó»; «Se guardó X» con
  «Guardar de nuevo»; «No se pudo exportar» con «Reintentar».
- **`CloseAppDialog`**: «Hay 2 documentos sin exportar. Si cerrás, se pierden los cambios que hiciste.», con la lista, «Cerrar Anonly» y
  «Seguir editando».
- **`CoreStartError`** (inicio): «Anonly no pudo prepararse para leer documentos», con «Reintentar».
- **`ErrorScreen`**: «Algo falló al mostrar esta pantalla. Tus documentos y tus cambios siguen abiertos.», con «Volver al documento».
- **`HeaderNotices`**: el análisis incompleto dice en qué páginas y ofrece «Volver a analizar». Se va cuando se resuelve.
- **`SettingsDialog`**: volver a leer los escaneos avisa que se pierde lo que se cambió en esas páginas, y que lo agregado a mano se
  conserva.

| Pieza | Dato |
|---|---|
| Sugerencias | `EntityGroup.needsReview`; se resuelven con `actions.updateGroup({ enabled })` |
| Páginas sin analizar | `PageOverview.unread` y `namesNotSearched`; `reanalyze({ retryIncomplete: true })` |
| Guardado | `pipeline.savedVersion`, por `core-adapter/shellBridge.ts` (`anonlyShell.onDownloadDone`) |
| Trabajo sin exportar | `anonlyShell.setUnsavedWork`, `onCloseRequest` y `answerClose` |

---

## 14. Referencias

- `adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md` (la 1.2: §13c)
- `ui/React_Client.md` (UI Contract)
- `ui/UX_Guidelines.md` (patrones UX)
- `ADR-001-Framework.md` (stack)
- `ADR-005-State-Management.md` (Zustand + bus)
- `04_Event_System.md` §10 (eventos de UI)
- `03_Data_Model.md` (tipos consumidos)
- `adr/ADR-037-Zoom-Rerender-RenderRequested-Scale.md` (zoom real, §5.2/§5.5)
- `adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md` (`SettingsDialog` → `reanalyze`, §2.6/§12)
- `adr/ADR-087-La-Herramienta-Tiene-Tres-Momentos-No-Cuatro-Paneles.md` (rediseño: §1, §2, §3, §4, §5, §7)
