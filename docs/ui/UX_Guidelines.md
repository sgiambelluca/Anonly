<!-- CONTEXT: scope=ux | dependencias=adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,adr/ADR-224-Lo-Que-La-1.1-Cambia-En-El-Panel-De-Entidades-Y-El-Visor.md,adr/ADR-225-Un-Tipo-Del-Documento-Se-Edita-Se-Borra-Y-Se-Guarda.md,adr/ADR-226-El-Formato-Se-Nombra-Solo-Cuando-Es-Del-Usuario.md,adr/ADR-227-Los-Formatos-De-Deteccion-Se-Abren-Desde-Inicio-Y-Se-Guardan-A-Pedido.md,adr/ADR-228-El-Generador-Se-Arma-Con-Piezas-Que-Se-Arrastran.md,adr/ADR-229-La-Pantalla-De-Trabajo-En-La-1.1.md,00_Project_Vision.md,ui/React_Client.md,ADR-011-Grouping-First.md,ADR-012-Replacement-Modes.md,adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,adr/ADR-150-La-Pantalla-De-Escaneo-Dura-Lo-Que-Dura-El-Escaneo.md,adr/ADR-151-La-Primera-Pagina-Ya-Esta-Dibujada-Cuando-Se-Abre-El-Panel.md,adr/ADR-152-La-Pantalla-De-Escaneo-Dice-En-Que-Pagina-Va.md,adr/ADR-168-Pantallas-De-Carga-Y-Escaneo-Tras-Pruebas-De-Usuario.md,adr/ADR-169-La-Pantalla-De-Trabajo-Tras-Pruebas-De-Usuario.md,adr/ADR-170-Las-Vistas-Previas-De-Edicion-Las-Calcula-El-Core.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-172-Deshacer-Y-Rehacer-Exactos.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-175-Un-Choque-Manual-No-Queda-Colgado.md,adr/ADR-176-Un-Choque-Pendiente-Bloquea-El-Export.md,adr/ADR-177-Una-Entidad-Eliminada-No-Ocupa-Lugar.md,adr/ADR-178-Lo-Contenido-Se-Oculta-Solo-Si-Su-Contenedor-Se-Elimina.md | audiencia=IA-implementador-ui+humanos | fase=4 (§3.1 aclarado en fase 10, ADR-036 §9; §3.3/§5.4 en fase 10.5 por ADR-057 —tokens abreviados— y ADR-058 —el reemplazo no se derrama, marca de degradado—, §8.2 por ADR-059 —checkbox de referencia de marcadores—; §3.3/§5.4 en fase 10.6 por ADR-060 —género— y por ADR-071/ADR-072 —el control de género pasa a ser un botón de tres estados visible solo en `placeholder`/`synthetic`, con la marca de "sin determinar" fusionada adentro, y el sintético respeta el género y deja de cambiar solo—; §5.4b en fase 10.7 por ADR-061 —agregado manual de entidades—; §5.4 en fase 10.9 por ADR-076 —un texto de reemplazo escrito a mano se conserva, qué lo reemplaza y cómo se vuelve al automático— y ADR-074 §6 —la marca de degradado se enciende más seguido porque ahora mide contra el rectángulo real—; §1/§2/§3/§4/§5/§7/§8/§11 reescritos en el rediseño post-10.9 por **ADR-087** —tres momentos en vez de cuatro paneles: un solo visor con toggle, el modo de reemplazo en tres niveles del árbol, el panel de Reglas retirado, el export sin controles técnicos, y la pantalla de escaneo con piso y techo—; §7.2/§7.3 en fase 11 por ADR-150/ADR-151/ADR-152 — la pantalla de escaneo pierde el techo y suelta cuando el stage es terminal, precalienta la página 1 para no entrar a un panel vacío, y muestra progreso real por etapa incluido el OCR) -->

# Anonly — UX Guidelines

> Patrones de UX para anonimización. Flujo en tres momentos, carga incremental, visor único con toggle Original/Anonimizado, edición de grupos, conflictos, cancelación, accesibilidad. Orienta a diseñadores e IAs que implementan la UI.

---

## 1. Principios UX

| # | Principio |
|---|---|
| UX-1 | **Transparencia radical**: el usuario siempre sabe qué está pasando (progreso, errores, qué se detectó, qué se reemplazará). |
| UX-2 | **Agrupación por defecto**: el árbol muestra grupos, nunca ocurrencias. El conteo de ocurrencias es visible pero secundario. |
| UX-3 | **Validación antes de exportar** (reescrito por ADR-087 §2): el usuario puede ver el resultado anonimizado y contrastarlo con el original antes de exportar, **alternando** entre las dos vistas en un solo visor. La versión anterior de este principio decía "lado a lado obligatorio" y exigía los dos paneles simultáneos; ADR-087 §2 lo retira: el documento necesita todo el ancho para leerse, y el trabajo real es revisar qué se detectó, no comparar píxeles de la misma línea. |
| UX-3b | **Nunca mostrar un "anonimizado" que no lo es** (ADR-087 §2): la vista anonimizada **no está disponible hasta `stage === Ready`**. Antes de eso los `replacements` no existen y el render sale idéntico al original (`core/Render_Engine.md` §13 caso 1); mostrarlo bajo ese rótulo entrena al usuario a confiar en una garantía que el sistema todavía no da. |
| UX-4 | **Edición no destructiva**: cualquier cambio es reversible hasta el export. |
| UX-5 | **Cancelación disponible mientras hay algo que cancelar** (precisado por ADR-087 §7): "Cancelar" visible durante todo el trabajo del pipeline, **incluido el escaneo en segundo plano** de §7.2 — y **no** en `Ready`, donde no hay nada que cancelar y su diálogo advertía una pérdida de datos imposible. |
| UX-6 | **Progreso incremental**: las entidades aparecen a medida que se detectan, no al final. |
| UX-7 | **Defaults seguros**: `placeholder` por defecto (más informativo), `enabled = true` por defecto. |
| UX-8 | **Sin sorpresas en el export**: pre-flight check muestra cuántos grupos se anonimizarán y cuántas páginas. (El "tamaño estimado" que pedía la redacción anterior nunca se implementó: no hay fórmula documentada para estimarlo — `core/Export_Engine.md` §12 solo da un rango para una combinación fija.) |
| UX-9 | **Accesibilidad desde el inicio**: teclado, ARIA, contraste, focus visible. |
| UX-10 | **Diseño estable** (ADR-169 §1): ningún texto, aviso, error, globo ni control que aparezca o desaparezca agrega alto o ancho a un campo ni empuja a sus vecinos. Los mensajes que van y vienen tienen una **ranura de alto fijo** con el espacio de su estado más largo (texto neutro o vacía cuando no hay nada que decir); menús, selectores y globos son **flotantes**; los botones cuyo texto cambia tienen **ancho mínimo fijo**; contadores y columnas de la lista tienen **ancho fijo**; un recuadro con varios estados no cambia de tamaño entre ellos. Se revisa en cada PR de `apps/react-client`. |
| UX-11 | **Toda edición se deshace** (ADR-172): cada edición de entidades entra a una pila de deshacer/rehacer exacta, recorrida con `Ctrl/Cmd+Z` y `Ctrl/Cmd+Y` (`Ctrl/Cmd+Shift+Z`). Las acciones del menú ⋯ y los agregados además confirman con un toast con **"Deshacer"**. Lleva UX-4 de "reversible" a "reversible en un paso". |

---

## 2. Los tres momentos (ADR-087 §1)

### 2.0. Varios documentos (1.3, ADR-252)

La zona de carga dice «Arrastrá uno o varios documentos acá» y «Elegir
archivos». Desde que hay un documento, el encabezado muestra las pestañas, y
debajo va el momento que corresponda: escanear o revisar. El diseño aprobado
es [ADR-256](../adr/ADR-256-La-Interfaz-De-Varios-Documentos.md). Reglas que valen para todo lo que se agregue:

- **El estado se dice con ícono y texto**, nunca solo con color: «Listo para
  revisar», «Sin exportar», «Exportado», «Página 3 de 10», «En pausa», «En
  espera», «Pide contraseña», «No se pudo abrir».
- **Nada interrumpe la revisión.** Un documento que termina, falla o pide
  contraseña en segundo plano cambia su pestaña. La vista no se mueve sola.
- **Una sola pausa.** «Pausar» detiene el documento en curso y la cola.
- **Confirmar solo si hay algo que perder.** Un documento en espera se quita
  con «Deshacer». Uno listo o en análisis pide confirmación.
- **Arrastrar tiene otro camino**: las flechas del teclado y «Analizar primero».

El recorrido completo está en [Plan_1.3](../roadmap/Plan_1.3.md).

> **Reemplaza al layout de 4 paneles.** La versión anterior de esta sección describía cuatro
> regiones simultáneas con divisores arrastrables y reparto 60/40. ADR-087 §1 la retira: la UI
> trataba "cargar", "revisar" y "exportar" como el mismo momento, así que todo competía por la
> misma pantalla y nada podía priorizarse. El §2.1 de resizing se retira entero — nunca se
> implementó, y el reparto real (50/50 fijo) le daba media región crítica a un panel vacío.

```
① Cargar  ──────►  ②a Escanear  ──────►  ②b Revisar  ──────►  ③ Exportar
  pantalla           pantalla de           la aplicación         diálogo
  completa           progreso              propiamente dicha     confirmatorio
```

**Solo ②b es una pantalla de trabajo.** ① y ②a son de paso; ③ es un diálogo. La separación no
existe para linealizar el trabajo —el usuario se queda en ②b, scrollea, edita y vuelve atrás—
sino para que los otros tres momentos dejen de robarle espacio.

### 2.1 ① Cargar

> **1.2 (ADR-250 §2), interfaz sin ruido:** sin antetítulo y con otra bajada. Los chips de formato llevan el ícono de documento en su color. Sale la caja «Cómo funciona»: los tres pasos van en una línea con íconos debajo de la zona de carga. Salen también las garantías y la tarjeta de detección: la columna derecha es «Qué encuentra», con un renglón por tipo (ícono, nombre y ejemplo) y el enlace a «Formatos de detección». El pie no cambia. Lo que sigue de esta sección queda como historia donde choque.

> **1.2 (ADR-247 §2):** la zona de carga acepta PDF, Word, Excel, PowerPoint e imágenes, y un archivo que no entra vuelve con su aviso. Ver §11c.

> **1.1 (ADR-227 §1):** la fila de tres tarjetas pasa a ser una sola, «Detección automática», que abre «Formatos de detección», y las dos garantías van debajo de la zona de carga. Ver §11b y `Components.md` §13b.1.

Pantalla completa. Sin panel de entidades ni de reglas montados. **Organizada en cajas**
(ADR-168 §1), porque sin contenedores la pantalla se leía vacía:

- **Barra superior**: logo, nombre y el acceso a Configuración (ADR-125 §1).
- **Caja principal**: una frase de qué hace la herramienta y la **zona de carga funcional**: drop de
  archivo **y** botón, los dos operativos, con cuatro estados en el mismo recuadro (ADR-168 §2):

  | Estado | Cuándo | Qué dice |
  |---|---|---|
  | Reposo | sin archivo | "Arrastrá un PDF acá" · "Elegir archivo" · "Solo archivos PDF" (borde punteado animado) |
  | Arrastrando encima | `dragover` | "Soltá el archivo para abrirlo" · "Se abre acá mismo, no se sube a ningún lado" |
  | Abriendo | entre el drop y `DOCUMENT_IMPORTED` | "Abriendo el documento…" y el nombre del archivo; "Elegir archivo" deshabilitado |
  | Error | archivo rechazado o fallo de importación (§7.5) | "No se pudo abrir el archivo", el motivo y "Elegir otro archivo" |

  El recuadro **no cambia de tamaño** entre estados (§1, diseño estable).
- **Los tres pasos** (ADR-250 §2): una línea con íconos debajo de la zona de carga, *Lo abrís acá,
  sin subirlo › Revisás qué se reemplaza › Exportás una copia limpia*. Reemplaza a la caja "Cómo
  funciona" y a sus tres fases animadas.
- **«Qué encuentra»** (ADR-250 §2): la columna derecha, un renglón por tipo del catálogo con su
  ícono, su nombre y un ejemplo inventado; cierra con «Y los tipos que crees vos.» y «Ver y editar
  los formatos». Reemplaza a las tres tarjetas, que la 1.1 ya había reducido a una.
- **Pie de página**: el botón de versión, que abre **"Novedades"** (ADR-216), la licencia,
  "Acerca de…" (créditos y código fuente, ADR-168 §3) y "Reportar un problema". "Novedades" es un
  panel flotante con lo que trae cada versión publicada, etiquetado como Nuevo, Mejora o Arreglo.
  El texto viaja con la aplicación: abrirlo no usa la red (`Components.md` §2.9b).

> La versión anterior mostraba esta pantalla como "Hero" **dentro** del panel derecho, con el
> árbol de entidades vacío a la izquierda ocupando un tercio del ancho. Además su dropzone no
> aceptaba drops y su botón estaba deshabilitado: la afordancia visualmente dominante de la
> primera pantalla era decorativa (ADR-087 Contexto §1, hallazgo 5).

### 2.2 ②a Escanear

Pantalla de progreso **a pantalla completa, sin toolbar**: trae logo, estado, progreso y "Cancelar"
propios, así que una toolbar arriba dejaría dos barras de progreso del mismo pipeline y dos botones
"Cancelar" a la vez. Ver §7.2 para el umbral de salida y §7.3 para qué se muestra.

### 2.3 ②b Revisar — la superficie de trabajo

```
┌──────────────────────────────────────────────────────────┐
│  Toolbar: logo · estado · [Exportar] · ⚙                 │
├──────────────────┬───────────────────────────────────────┤
│  Todo el doc ▾   │  ( Original | Anonimizado )   ⊖ 100% ⊕│
│ ─────────────────┼───────────────────────────────────────┤
│  ▾ DNI (12)  ▾   │                                       │
│    ☑ 34.567.891  │        UN SOLO VISOR                  │
│    ☑ 18.445.212  │        (todo el ancho)                │
│  ▾ Personas (3)▾ │                                       │
│    ☑ Juan Pérez  │                                       │
└──────────────────┴───────────────────────────────────────┘
```

- **Toolbar**: logo, estado del pipeline, "Exportar", settings. "Cancelar" **solo mientras el
  pipeline trabaja** (§7.4). "Cerrar documento" pasa al menú de settings.
- **Barra lateral**: el árbol de entidades **y nada más**. La franja "Todo el documento" de §3.4
  vive arriba del árbol, fuera de él.
- **Área de documento**: un solo `PdfViewer` con el toggle Original / Anonimizado (§5.1).

**Ya no hay panel de Reglas** (§4). **Ya no hay dos visores** (§5.1).

### 2.1 Anchos: tres formas del momento ③

El layout de 4 paneles que esta sección reemplaza tenía un párrafo de mobile (tabs por debajo de
1024 px, que implementaba `SideBySideViewer`); al retirarlo, ADR-087 §2 no escribió el reemplazo, y
eso dejó una regresión medida: a 375 px la barra lateral se comía 339 de 375 px y el visor quedaba
en **35 px**. El mecanismo era una sola regla (`w-1/3 min-w-[340px]`): por debajo de ~1020 px el
tercio cae bajo el mínimo, la barra **deja de encoger** y todo lo que falta se lo come al visor.

El reemplazo son tres formas, no dos, porque el problema tampoco era uno solo
(`components/screens/layoutMode.ts`):

| Ancho | Forma | Por qué |
|---|---|---|
| **≥ 1024 px** | barra lateral + visor, como hasta ahora | es el layout para el que se diseñó ADR-087 |
| **640–1023 px** | visor a todo el ancho, la barra lateral se abre **encima** a pedido (cajón) | una ventana en media pantalla de un laptop; este rango andaba casi bien y lo único que lo arruinaba era ese mínimo que no cede |
| **< 640 px** | aviso: la ventana es muy angosta | ni con el visor a pantalla completa entra una fila del árbol con su nombre, su contador y su selector de modo |

**Cajón y no tabs**, teniendo los dos el mismo costo: el bucle de trabajo es *mirar una entidad y
comprobarla en el documento*. Con tabs, cada comprobación es un cambio de contexto completo; con el
cajón, el documento es lo que queda debajo y vuelve con un `Escape`. El cajón es **modal**
(`aria-modal`, foco adentro, `Escape` y click en el fondo para cerrar) porque tapa el visor:
anunciarlo como región no modal mentiría sobre lo que hay debajo.

**El aviso dice que no entra, en vez de acomodar los píxeles hasta que "entre".** Las alternativas
eran encoger la tipografía —contra el piso de 14 px de §9— o esconder el selector de modo, que es la
mitad del trabajo. El texto **no** dice "usá una computadora": no se sabe en qué está el usuario, y
una ventana angosta en un monitor grande es el caso más probable. La app sigue viva atrás — al
ensanchar se vuelve sola al panel de trabajo, con el documento y las ediciones intactos.

---

## 3. Árbol de entidades

> **1.2 (ADR-250 §3), interfaz sin ruido:** el dibujo de abajo queda como historia donde choque.
> - **«Todo el documento»** es una tarjeta de un renglón: ámbar con «N editadas» si hay entidades con modo propio.
> - **Sale el encabezado de columnas**, y el orden dice «Número | A–Z».
> - **La fila** es: casilla · N.º · nombre con sus avisos a la derecha · ×N · género · modo · ⋯.
> - **El modo** se dibuja igual en los tres niveles.
> - **«Agregar ▾»** reemplaza al botón «Agregar entidad» y a la banda «Nuevo tipo».

> **1.1 (ADR-225, ADR-226, ADR-229):** banda «Nuevo tipo», tipos solo de este documento, subnivel por formato del usuario y filtros. Ver §11b.

```
┌────────────────────────────────────────────────────────────────────────┐
│  Todo el documento                               [ Etiquetar      ▾ ]  │  ← §3.4 nivel documento
│  ⓘ Se aplica a todas las entidades.                                    │     (segunda línea fija, §3.4d)
└────────────────────────────────────────────────────────────────────────┘
   N.º  ENTIDAD                    AVISOS  APAR.        REEMPLAZO           ← encabezado de columnas
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 ▾ ☑ • PERSONAS  (5)                                     ( Etiquetar ▾ )    ← §3.4 nivel tipo (franja)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   ☐ 01  Pablo Roman               [?]       3   [♂]    Etiquetar ▾   ⋯   ← sugerida, apagada
   ☑ 02  María Laura Fernández               4   [♀]    Etiquetar ▾   ⋯
   ☑ 04  Carlos Gómez              [?][]↔[]  2          Tapar negro ▾ ⋯   ← ranura de género vacía (§3.3)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 ▾ ☑ • DNI  (2)                                          ( Varios    ▾ )    ← §3.4b estado mixto
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   ☑ 01  30.456.789                          1          Ocultar parcial ▾ ⋯
```

> **Rediseñado por ADR-169 §2** tras las pruebas de usuario de la 0.9.2: los tipos no se distinguían
> de sus filas, las filas no se distinguían entre sí (el usuario cambiaba el modo de la fila
> equivocada) y el número de cada entidad no aparecía en ningún lado.

### 3.1 Elementos del árbol

- **Sin encabezado de columnas** (ADR-250 §3). Existía para que el N.º no se confundiera con el
  contador de apariciones; el contador lleva «×» delante (`×3`) y ya no se confunden.
- **Orden**: control segmentado **Número | A–Z** junto al filtro (ADR-169 §2, nombre de ADR-250 §3). Número =
  `indexInType` ascendente; A–Z = `canonicalValue` con `localeCompare(…, "es")`. **Solo
  presentación**: no cambia `indexInType` ni emite nada al Core.
- **Franja de tipo**: `▾ <TIPO> (<n grupos>)`. Fondo gris con apenas el color del tipo (6 % en claro,
  7 % en oscuro) y **bordes superior e inferior gruesos** (`--color-border-strong`); queda fija arriba
  mientras se recorren sus filas. Click en la franja expande/colapsa. Un checkbox en la franja
  habilita/deshabilita todos los grupos del tipo (cascade).
- **Grupo** (fila): `☑ N.º <canonicalValue> [avisos] <n> [género] [modo ▾] [⋯]`, separada de la
  siguiente por un borde fino. **Todas las columnas tienen ancho fijo** salvo el nombre (UX-10). **La
  fila con un menú abierto se resalta** con fondo y contorno de acento.
  - Checkbox: habilita/deshabilita el grupo. La UI emite `GROUP_UPDATE_REQUESTED` con `patch.enabled` (canal `ui`); `GROUP_TOGGLED` es el evento que **Grouping** emite como respuesta (`04_Event_System.md` §6/§10 — aclaración ADR-036 §9).
  - **N.º**: `indexInType` con dos dígitos (`04`), en gris chico. Es el número del token
    (`[PERSONA 04]`), así que puede cambiar cuando el Core renumera (§5.4b); se muestra el vigente.
  - `<canonicalValue>`: el valor representativo del grupo; absorbe el encogido.
  - **Avisos** (§3.3): dentro de la celda del nombre, alineados a la derecha (ADR-250 §3).
  - `×<n>`: `members.length`, alineado a la derecha, con el globo «Aparece N veces». No es editable.
  - **Género** (§3.3): ranura siempre reservada; el botón aparece solo donde ADR-071 lo dice.
  - `[modo ▾]`: selector de `ReplacementMode` (§3.4, §3.5). Cada opción muestra título, una descripción fija y la **vista previa exacta** del resultado (`EntityGroup.replacementPreviews`, ADR-170); elegir otra solo mueve el tilde (ADR-169 §6). **Presentación ghost** (ADR-087 §3.1): sin borde ni fondo hasta el hover, mostrando en gris el modo heredado del tipo. Gana borde **solo** cuando la fila fue puesta a mano — ahí el borde *es* la señal de excepción.
  - `[⋯]` (ADR-169 §10): **Ver apariciones · Editar reemplazo… · Cambiar tipo… · Fusionar con… · Dividir… · (separador) · Eliminar entidad** (en rojo, ADR-171). "Restaurar valor calculado" aparece solo si `replacementValueUserSet` (ADR-078). Toda acción confirmada muestra un toast con "Deshacer" (UX-11).
  - **El token de reemplazo (`[PERSONA 01]`) y el N.º no se muestran hasta `stage === Ready`** (ADR-087 §6.1): durante el escaneo cada entidad nueva renumera los índices, y el token sería el único lugar donde esa renumeración quedaría visible.
- **«Agregar ▾»** (ADR-250 §3): primario, en la cabecera del panel. Abre «Tipo de entidad» y
  «Entidad», en ese orden, cada una con su línea. Reemplaza al botón «Agregar entidad» de ADR-169 §2
  y a la banda «Nuevo tipo».
- **Nota al pie del panel**: *"¿Falta algo? Seleccioná el texto con clic y arrastre en el PDF
  original, o buscalo con la lupa"*, con **X** para cerrarla (persistido en `settings.store`).

### 3.2 Interacciones

- **Fusionar** (ADR-169 §10): ⋯ → "Fusionar con…" → diálogo con la entidad de origen, una lista de **alto fijo** con filtro y casillas para elegir **una o varias** del mismo tipo, y una caja **"Resultado"** (nombre, N.º, apariciones y token, calculados por el Core con `previewEdit`, ADR-170). Confirmar emite un `GROUP_MERGE_REQUESTED` por cada una (`mergePlan`). El resultante conserva el menor `indexInType` y el nombre más frecuente.
- **Dividir** (ADR-169 §10): ⋯ → "Dividir…" → diálogo con cada aparición (página, la frase alrededor, origen *Detectado / Agregado por vos*) → se marcan las que van a una entidad nueva → dos tarjetas "Se quedan en N.º 02" → "Pasan a una nueva: Persona N.º NN" (N.º por `previewEdit`) → `GROUP_SPLIT_REQUESTED`. Si se marcan todas, el error ocupa la ranura de la nota informativa (UX-10).
- **Editar reemplazo** y **Cambiar tipo**: ver `Components.md` §3.4e y §3.8. Todas estas acciones confirman con un toast con "Deshacer" (UX-11).
- **Filtrar**: input que filtra grupos por `canonicalValue` o `aliases`. Atajo `Cmd/Ctrl+F`. Junto a él, el orden **Aparición | A–Z** (§3.1).
- **Colapsar todo / expandir todo**: botones en la cabecera del panel.

### 3.3 Estados

- **Grupo habilitado**: checkbox marcado, texto normal.
- **Grupo deshabilitado**: checkbox desmarcado, texto atenuado.
- **Los avisos** (ADR-169 §3; lugar de ADR-250 §3) van dentro de la celda del nombre, **alineados a la derecha**: el último termina siempre en el mismo borde y, si hay dos, el otro va a su izquierda; si falta lugar, se acorta el nombre. Cada uno tiene **forma y color propios** — antes había dos "!" que significaban cosas distintas:

  | Aviso | Forma | Color | Significado |
  |---|---|---|---|
  | Sugerida (ADR-094) | `?` | ámbar (`--color-warning-strong`) | el detector no está seguro de que sea un dato personal |
  | Conflicto | una **Y que se abre en dos** | rojo (`--color-error`) | hay dos lecturas posibles del dato |
  | Espacio justo (ADR-062) | **`]↔[`**, flecha doble contra dos paredes | naranja (`--color-space`) | el reemplazo no entra y se achicó |

  Botones de 22 px con el fondo de su color al ~12 %; "espacio justo" mide **26×22** para que la
  flecha se lea, y es un **signo fijo, sin animación** (ADR-250 §3). Cada uno abre su `Tooltip` (título en negrita + qué hacer), también con el foco, y al hacer clic, su acción.
  El de espacio justo abre un diálogo que muestra cómo quedó el reemplazo y cómo quedaría con cada
  salida, y aplica la que el usuario elige (ADR-215 §1, `Components.md` §3.3b).
- **Grupo con conflicto**: el aviso de conflicto de la tabla. Click abre el conflicto.
- **Grupo con el valor de reemplazo editado a mano** (ADR-078): punto azul al lado del nombre cuando `EntityGroup.replacementValueUserSet === true`, con `title` "Valor de reemplazo editado manualmente". El menú contextual del grupo ofrece **"Restaurar valor calculado"** solo en ese estado. Existe porque un `replacementValue` escrito a mano es **indistinguible** de uno calculado —`[P1]` es `[P1]`—, y desde ADR-076 sobrevive a todo recálculo automático: sin el punto, el usuario no puede revisar ni deshacer lo que editó antes de exportar. Es además el remedio que ADR-058 §4 y ADR-062 le ofrecen ante un reemplazo degradado, así que se usa de rutina.
- **Grupo con el `replacementMode` distinto del default de las reglas**: **no implementado**, y no lo estará sin un dato nuevo. Calcularlo exige `resolveMode(group, rules)`, que es la resolución de reglas de Grouping: la UI tendría que reimplementarla, que es fuera de su rol (`React_Client.md` U-3). Nota: esta señal era el paréntesis del estado "Grupo editado manualmente" en la redacción anterior, que **conflacionaba** dos cosas distintas — la de arriba (el valor lo escribió el usuario) y esta (el modo difiere del default). ADR-078 §Contexto 1 las separa. Esta es además la menos urgente de las dos: el modo ya se ve, en el `Select` de la propia fila.
- **Grupo con reemplazo degradado** (ADR-058 §7): marca al lado del nombre cuando alguna de sus ocurrencias quedó por debajo del umbral de legibilidad — el token no entraba, no se pudo repintar la línea y hubo que encogerlo. Click ofrece las tres salidas: editar el texto de reemplazo a mano, pasar el grupo a `redact` (que nunca tiene problema de espacio) o deshabilitarlo. **La marca existe para que el usuario sepa dónde mirar**: sin ella, el token quedó chico en la página 7 y solo se descubre haciendo zoom página por página. Por eso mismo tiene umbral y no aparece en cada fallback — una señal que aparece siempre no es una señal.

  > **La marca se va a encender más seguido desde ADR-074 §6**, y es correcto: hasta entonces, una entidad partida en dos líneas medía su encogido contra una envolvente del ancho de la página, así que el token "entraba" siempre y el aviso **nunca** se prendía justo en el caso peor. Ahora se mide contra el rectángulo donde el token se dibuja de verdad.

- **Un texto de reemplazo escrito a mano se conserva** (ADR-076): es la primera salida que ofrece la marca de degradado, y desde ADR-076 es confiable — no lo pisa la renumeración de los grupos al terminar el análisis, ni la inferencia de género, ni agregar entidades a mano, ni un re-análisis. **Lo único que lo reemplaza es cambiar el modo de reemplazo de ese grupo**, porque el texto que el usuario escribió lo escribió para un modo: un grupo en `mask` mostrando `[P1]` diría algo que nadie pidió. Eso incluye una **regla** de tipo o global que cambie el modo efectivo del grupo, que es el único caso en que el texto se pierde sin que el usuario haya tocado ese grupo.
  **Cómo se vuelve al texto automático**: cambiando el modo y volviendo al anterior. No hay un botón de "restaurar" y es deliberado — sería un control permanente más en la fila más común del árbol, para algo que se hace con el selector que ya está ahí (ADR-076 §5). Si el uso real muestra que hace falta, es una afordancia de UI que no toca el Core.
- **Grupo `Person` y su género** (ADR-060 §5-§6, rediseñado por ADR-071 §1-§4; forma por ADR-169 §4): un **botón chico de tres estados, con borde** (punteado en el neutro), en una **ranura siempre reservada** —si el modo no lo usa, la ranura queda vacía y nada se corre— —♀ / ♂ / círculo sin apéndice— que aparece **solo cuando el modo es `placeholder` o `synthetic`**, que son los únicos en los que el género cambia lo que se imprime. En `mask` y `redact` no aparece: sería una palanca sin nada del otro lado.
  - Muestra desde el arranque el género que el sistema infirió, sin que el usuario haga nada. Un click cicla al siguiente estado.
  - **El estado neutro es la marca de "género sin determinar"**, atenuado. No hay un segundo icono al lado: la marca y el control son la misma cosa, y por eso "click abre el selector" pasa a ser simplemente "click cambia el valor". **No comparte tratamiento visual con la marca de degradación**: aquélla dice "esto se ve mal", ésta dice "falta un dato y el documento se entendería mejor con él". El grupo se renderiza perfecto.
  - **El neutro no es un símbolo de identidad de género.** Significa "sin determinar" —falta el dato, o el nombre no lo determina—, que es una propiedad del nombre y no de la persona (ADR-060 §9).
  - **Por qué un botón y no un campo**: en un expediente con veinte personas, veinte selectores permanentes compiten por atención con el control que sí se usa en cada grupo, que es el modo de reemplazo. El género se toca en pocos grupos y solo cuando la inferencia falla.

---

### 3.4 El modo de reemplazo se elige en tres niveles (ADR-087 §3)

`core/Grouping_Engine.md` §13 caso 14 fija la precedencia: **gana la más específica,
`group > type > global`**; `priority` solo desempata dentro del mismo scope. La UI expone esos
tres niveles **en el árbol**, en vez de esconderlos en un panel aparte:

| Nivel | Dónde | Qué escribe | Tratamiento visual (ADR-087 §3.1, ADR-250 §3) |
|---|---|---|---|
| **Documento** | Tarjeta propia de un renglón, arriba del árbol y **fuera** de él | `Rule` de scope `global` | Caja con borde y fondo; la tarjeta se pone **ámbar** con «N editadas» (§3.4d) |
| **Tipo** | Banda del tipo | `Rule` de scope `type` | Caja con borde y fondo; el color de categoría queda en la banda |
| **Fila** | La fila del grupo | `Rule` de scope **`group`** (§3.4a) | Ghost en gris; con decisión propia, borde y fondo de acento y nombre en negrita |

Desde ADR-250 §3 **el selector se dibuja igual en los tres niveles**: glifo del modo en una caja
chica, nombre corto y flecha. Lo que separa los niveles es el lugar y el peso.

**Los tres tratamientos tienen que ser distinguibles de un vistazo**, porque el error a evitar es
cambiar el documento entero creyendo que se cambiaba una fila. El criterio es que **el peso visual
mapee al radio de impacto**: cuantas más filas altera un control, más deliberado tiene que verse
accionarlo. Los tres comparten familia (tipografía, ícono de caret, alturas escalonadas) y difieren
solo en relleno, borde y ubicación — distinguibles, no disruptivos.

**Fuera de la UI**: `priority`. Con tres niveles visibles y precedencia por construcción, no hay
nada que decidir. El vocabulario "regla", "scope" y "prioridad" tampoco aparece: por debajo se
escriben las mismas `Rule` de siempre.

### 3.4a La fila escribe una regla de grupo, no `group.replacementMode`

**El selector de la fila, tal como está implementado, es inerte apenas existe una regla de tipo.**
Está en `grouping.engine.ts:1150-1151`, dos líneas consecutivas:

```js
group.replacementMode = replacementMode;                    // lo que el usuario eligió
group.replacementMode = resolveMode(group, session.rules);  // y una línea después se lo pisa
```

`resolveMode` chequea **primero** las reglas y **último** `group.replacementMode`, así que
`GROUP_UPDATE_REQUESTED` con `patch.replacementMode` solo tiene efecto cuando no hay ninguna regla
aplicable. Hoy casi no se nota porque el panel de Reglas no se usa; con §3.4 volviendo rutinaria la
regla de tipo, el usuario tocaría el dropdown de una fila y no pasaría nada.

**Por eso el selector de la fila crea una `Rule` de scope `group`.** Así la fila gana sobre el
tipo, que es la precedencia que el Core ya define.

### 3.4b Gana el último que tocaste

**El modelo es temporal, no estructural**: aplicar en un nivel **barre los de abajo**.

1. **Fila** → crea/actualiza una `Rule` de scope `group`.
2. **Tipo** → **borra las reglas de grupo de ese tipo** y crea/actualiza la de tipo.
3. **Documento** → **borra las reglas de tipo y las de grupo** y crea/actualiza la global.

| Orden | Resultado |
|---|---|
| toco la fila #3, después la cabecera del tipo | La cabecera **barre** todo, incluida la #3 |
| toco la cabecera del tipo, después la fila #3 | La #3 queda distinta |

Sin esta regla, la #3 del primer caso sobreviviría al barrido —su regla de grupo le gana a la de
tipo— y el usuario no podría uniformar un tipo sin repasar fila por fila.

### 3.4c Estado mixto: "Varios"

Cuando las filas de un tipo **no comparten modo**, su cabecera muestra `Varios ▾` — no puede
mostrar un modo concreto sin mentir sobre las filas que no lo tienen. El menú es el normal: con
§3.4b regla 2, **cualquier** opción elegida ahí uniforma el tipo.

> **Por qué "Varios" y no "Personalizado"**: "Personalizado" **ya está tomado**. ADR-078 §1 lo usa
> como etiqueta del selector de la fila cuando el usuario editó a mano el `replacementValue`.
> Reusarlo acá pondría dos significados en la misma palabra, en la misma columna, a dos filas de
> distancia. Además "Personalizado" describe un *origen* (alguien lo tocó) y lo que la cabecera
> tiene que comunicar es un *estado* (hay más de un valor).

Una fila "tiene decisión propia" ⟺ **existe una `Rule` de scope `group` para ese grupo**. Es un
lookup en `rules.store`: no hace falta ningún dato nuevo en `EntityGroup` ni reimplementar
`resolveMode` en la UI.

### 3.4d La fricción escala con lo que hay en juego

**Ningún nivel pide confirmación cuando no hay nada que romper.** Aplicar "Todo el documento →
Etiquetar" sobre un documento recién abierto no destruye nada — es la primera acción razonable que
alguien hace. Un control permanentemente en alarma estaría gritando el 90 % de las veces en que la
acción es inofensiva, y ya sabemos qué pasa con eso (§3.3: *"una señal que aparece siempre no es
una señal"*).

| Nivel | Confirmación | Toast con "Deshacer" (5 s) |
|---|---|---|
| **Fila** | nunca | **solo si el grupo tenía el valor escrito a mano** |
| **Tipo** | solo si ese tipo tiene filas con decisión propia | siempre |
| **Documento** | solo si alguna fila va a cambiar: una decisión de tipo o de fila que toca una fila (ADR-250 §3) | siempre |

**La fila normalmente no lleva toast** porque es la acción más frecuente de la app y es
**autoevidente y autorreversible**: el valor nuevo se ve en el mismo control con el que se vuelve
atrás. Un toast por cada una es ruido que arrastra la credibilidad de los otros dos.

**La excepción**: cambiar el modo de un grupo con el valor escrito a mano **destruye ese texto sin
vuelta** — el motor recalcula `replacementValue` y apaga `replacementValueUserSet`, y lo que el
usuario tipeó no queda guardado en ningún lado. La vía de §3.3 ("cambiar el modo y volver al
anterior") devuelve el valor **automático**, no lo escrito. Es el único caso del nivel fila donde
se pierde algo de verdad.

**El diálogo nombra lo que va a romper**:

```
¿Cambiar el modo de todo el documento?

Vas a reemplazar los ajustes de 5 categorías
y 12 entidades que modificaste a mano.

                    [Cancelar]  [Cambiar todo]
```

**El undo lleva snapshot**: deshacer un barrido tiene que **restaurar las reglas que borró**, no
solo quitar la que creó.

### 3.3b Deshacer: toda edición, exacto (ADR-172)

**Toda edición de entidades se deshace**, con `Ctrl/Cmd+Z` y se rehace con `Ctrl/Cmd+Y` (o
`Ctrl/Cmd+Shift+Z`): habilitar/deshabilitar, el modo en sus tres niveles, el género, editar el valor de
reemplazo, restaurar el calculado, cambiar tipo, fusionar, dividir, eliminar, agregar (por las tres
vías) y resolver un conflicto. Una acción del usuario es **un** paso, aunque por dentro emita varios
pedidos.

**Es exacto porque no se construye con la operación contraria.** Hasta ADR-172 esta sección explicaba
por qué fusionar, dividir, reclasificar y agregar a mano no se podían deshacer: la inversa devolvía un
grupo con otro `id` y otro número, o sea algo parecido y no lo mismo, y un "Deshacer" así miente. Esa
razón sigue siendo cierta, y por eso el deshacer **no invierte operaciones**: vuelve a un **punto de
restauración** del estado que guarda el Core antes de cada edición. El grupo vuelve con el mismo `id`,
el mismo número y el mismo token.

**Toasts con "Deshacer"**: toda acción del menú ⋯ y todo agregado muestran uno, con la pista `Ctrl+Z`
(UX-11). Los barridos de modo de tipo y documento y el cambio de habilitado ya lo tenían y lo
conservan. **La fila sigue sin toast al cambiar de modo** (§3.4d: es la acción más frecuente y es
autoevidente), pero ese cambio también se deshace con `Ctrl+Z`. Hay un solo toast de edición a la vez:
el botón deshace la última edición, que es siempre la que el toast nombra. **Para que eso sea cierto,
toda edición nueva retira el toast vigente, aunque ella no muestre uno** (decisión del humano,
2026-09-30): si el usuario edita el reemplazo de una Persona y, con el toast todavía a la vista, cambia
el modo de otra fila, el toast de la primera desaparece. Si quedara, su "Deshacer" desharía el cambio
de modo, que es la última edición, y no el reemplazo que nombra. `Ctrl+Z` sigue deshaciendo en orden.

**Qué no se deshace**: ordenar o filtrar la lista, el zoom, la vista, Configuración y exportar — no son
ediciones del documento. **La pila no cruza un re-análisis**: cambiar los idiomas de OCR con un
documento abierto la vacía, y el diálogo de re-análisis lo dice.

**La franja de documento se enciende cuando tiene algo que destruir, sin crecer** (forma
reemplazada por ADR-169 §5 — antes era un borde izquierdo de acento más una línea que aparecía, y esa
línea empujaba el árbol hacia abajo):

```
sin ajustes previos:
┌────────────────────────────────────────────────────────┐
│  Todo el documento          [ Etiquetar         ▾ ]    │
│  ⓘ Se aplica a todas las entidades.                    │
└────────────────────────────────────────────────────────┘

con ajustes propios (caja entera en ámbar):
┌────────────────────────────────────────────────────────┐
│  Todo el documento          [ Etiquetar         ▾ ]    │
│  ⚠ 12 entidades tienen modo propio: cambiar este modo  │
│    las pisa.                                           │
└────────────────────────────────────────────────────────┘
```

La segunda línea **está siempre** (UX-10) y solo cambia su texto y color. El color aparece cuando
significa algo, y el resumen entera del riesgo **antes** de abrir el menú. **No se señala solo con
color** (ícono + texto además del acento). **Ámbar y no rojo**: la acción es reversible y no toca el
documento, solo los ajustes; el rojo queda para errores y confirmaciones irreversibles. El texto usa
`--color-warning-strong` (`Components.md` §10), **no** `--color-warning`, que no llega al contraste
mínimo.

### 3.5 Cómo se nombran los modos, y el resto del vocabulario

**Regla general** (ADR-087 §4): la interfaz nombra **el efecto**, no la etapa del pipeline ni el
mecanismo. "NER", "OCR", "DPI", "scope", "prioridad", "bbox" y "detectores" no aparecen en ningún
texto visible. Alcanza a los modos (abajo), al estado del pipeline (§7.1), a los mensajes de error
(§7.5), a las etiquetas de conflicto (§6) y a Configuración.

> **`DetectionSource` colapsa a dos etiquetas y no cuatro**: "Detectado automáticamente" y
> "Agregado por vos". Al usuario le cambia algo saber si una ocurrencia la agregó él; que la haya
> encontrado un patrón, un modelo de nombres o el reconocimiento de texto no cambia ninguna decisión
> suya, y las tres son la misma respuesta a "¿de dónde salió esto?".

ADR-087 no cambió `ReplacementMode`: cambió las etiquetas, que pasan a nombrar **lo que se ve en el
papel** y a traer un ejemplo. ADR-251 suma un quinto modo, «Iniciales», solo para personas:

| `ReplacementMode` | Glifo (ADR-250 §3) | Etiqueta (menú) | Forma corta (disparador) | Descripción fija |
|---|---|---|---|---|
| `Placeholder` | `[#]` | **Etiquetar** | Etiquetar | Tipo y número, para seguir quién es quién |
| `Initials` (ADR-251) | `A.B.` | **Iniciales** | Iniciales | La primera letra de cada nombre y apellido |
| `Mask` | `X··` | **Ocultar parcialmente** | Ocultar parcial | Tapa cada letra y conserva la forma |
| `Synthetic` | `Ab` | **Reemplazar por dato falso** | Dato falso | Un dato inventado del mismo tipo |
| `Redact` | bloque negro | **Tapar con negro** | Tapar con negro | Un bloque negro sobre el texto |

El menú los ordena como la tabla. «Iniciales» aparece solo en las filas de Personas y en el tipo
Personas; «Todo el documento» no lo ofrece (ADR-251 §5).

La cuarta columna es la **forma corta del disparador**: "Ocultar parcialmente" se cortaba en
"Ocultar parcialme…". La ranura tiene ancho fijo y en ella entra "Tapar con negro" entero
(ADR-250 §3, F-13 de `Interfaz_Sin_Ruido.md`). El **menú** —donde el usuario lee qué hace cada
modo— y el **nombre accesible** usan siempre la forma larga.

**El ejemplo se construye con el grupo real de esa fila**, no con un valor genérico: la pregunta
que el usuario tiene es qué le va a pasar *a su dato*. En el selector de nivel tipo usa el primer
grupo del tipo; en el de nivel documento es genérico.

> **Todos los modos muestran su valor exacto** (ADR-170; `initials` desde ADR-251): vienen calculados por Grouping en
> `EntityGroup.replacementPreviews`, con la misma función que `replacementValue`. Hasta ADR-170 solo
> el modo vigente era exacto y los otros tres se describían de forma esquemática, porque sus formatos
> viven en un motor y la UI no puede importar motores (P-1) ni reimplementarlos (U-3): un ejemplo
> *casi* correcto es peor que ninguno — la primera implementación mostraba `[PERSONA 01]` para
> **todos** los tipos. Cada opción lleva además una descripción fija, y elegir otra solo mueve el
> tilde (ADR-169 §6).

---

## 4. Reglas — retirado como panel (ADR-087 §3)

> **Esta sección describía un panel que ya no existe.** El panel de Reglas listaba reglas por
> scope (Global / Por tipo / Por grupo) con un modal creador, y ocupaba **la mitad de la barra
> lateral** — medido: `sectionHeights: [423, 422]`. Con cero reglas, que es el caso normal, 422 px
> de la región crítica mostraban la frase "Aún no hay reglas" mientras el árbol de entidades
> quedaba cortado a la mitad.

**Su función completa vive ahora en §3.4**: el modo de reemplazo elegido en los tres niveles del
árbol (documento / tipo / fila), que es exactamente la precedencia `group > type > global` que el
Core ya implementa.

Qué se gana con el cambio, además del espacio:

- **Más descubrible, no menos.** Poner los 12 DNI en "Ocultar parcialmente" pasa de *"saber que
  existe un panel de reglas → abrir un modal → elegir scope → elegir tipo → elegir modo"* a un
  click en la cabecera que el usuario ya está mirando.
- **El vocabulario desaparece.** "Regla", "scope" y "prioridad" no aparecen en la interfaz. Por
  debajo se escriben las mismas `Rule` de siempre: es UI nueva sobre un contrato intacto.
- **Se elimina un camino duplicado.** El scope `group` hacía lo mismo que el selector de la fila.

**Lo que se pierde y se acepta**: no hay una lista de "reglas activas" que se pueda leer de corrido.
El estado `Varios` de §3.4b cubre la necesidad real —saber que hay filas fuera del molde— sin una
segunda superficie.

### 4.1 Resolución visible

Sigue vigente en su intención, con otra forma: en vez de un tooltip que explique *"Modo aplicado
por: Regla global 'DNI → mask'"*, la fila **muestra en gris el modo heredado** y el nivel del que
viene está a la vista, una línea más arriba, en la cabecera del tipo. La procedencia se lee en el
layout en vez de explicarse en un tooltip.

---

## 5. Visor PDF (uno solo, con toggle)

> **1.1 (ADR-226 §4, ADR-229 §2):** tooltip sobre las entidades y «Nuevo tipo» en el selector de la selección. Ver §11b.3 y §11b.12.

### 5.1 Layout

> **Reemplaza al lado a lado.** La versión anterior especificaba dos columnas con scroll
> sincronizado. ADR-087 §2 lo retira: el documento recibe todo el ancho, y la comparación pasa de
> yuxtaposición a **alternancia**.

- **Un solo `PdfViewer`**, ocupando todo el ancho del área de documento.
- **Toggle de dos posiciones**: `( Original | Anonimizado )`, arriba del visor.
- Al conmutar se **conserva la página y la posición de scroll**. Esa continuidad es lo que hace
  que la alternancia funcione como comparación.
- Cada página se renderiza en un `<canvas>` reciclado por el `PageVirtualizer` (sin cambios).
- Phantom de cada página (dimensiones + placeholder gris) siempre presente para scroll height
  correcto (sin cambios).
- Zoom (ADR-169 §9): botones `−` / `+` con el porcentaje entre ambos, **sin botón de restablecer**;
  atajos `Cmd/Ctrl + +`, `Cmd/Ctrl + -`, `Cmd/Ctrl + 0` (este último restablece). **Pellizco del
  trackpad y `Ctrl + rueda`**: el visor escucha `wheel` con `ctrlKey` en un listener
  `{ passive: false }` y hace `preventDefault()`, así el pellizco hace zoom del documento y no de la
  ventana. No hay texto que lo explique: es un comportamiento esperado, no una función a descubrir.
- **Separador entre páginas** (ADR-169 §9): un espacio con una línea punteada y la etiqueta
  *"Página N de M"* centrada, para que se note el paso de una página a otra al hacer scroll.
- **La barra del visor no cambia al conmutar**: la lupa (§5.4b) está siempre, en las dos vistas.

**El toggle "Anonimizado" está deshabilitado hasta `stage === Ready`** (UX-3b), con el texto
*"Disponible cuando termine el análisis"*. Antes de `Ready` los `replacements` no existen y el
render anonimizado sale **idéntico al original** (`core/Render_Engine.md` §13 caso 1): mostrarlo
bajo ese rótulo es la peor clase de defecto posible en una herramienta de privacidad.

**Retirado junto con el lado a lado**: la sincronización de scroll entre paneles y su control
(`ScrollSyncToggle`, ADR-054 §2). Con un solo panel no hay nada que sincronizar.

> **ADR-054 y ADR-056 no quedan invalidados.** Existían porque dos paneles independientes pedían
> renders que se pisaban entre sí; con un solo panel ese problema **deja de existir** en vez de
> resolverse. `RENDER_REQUESTED.kind` (ADR-056) se conserva requerido y sin cambios — lo que
> cambia es que ahora lo determina la posición del toggle, no qué panel se scrolleó.

### 5.2 Highlight en la vista Original

- Cada ocurrencia de un grupo habilitado tiene un borde color sobre el bbox, con un relleno suave del
  mismo color, para que se vea de un vistazo qué detectó el análisis.
- Una ocurrencia de un grupo **desactivado** se marca con borde punteado gris y sin relleno: no se
  va a tapar, y tiene que notarse.
- Lo dibuja la capa de interacción, no la imagen (`Components.md` §5.4): desactivar un grupo o
  cambiarle el tipo se ve al instante.
- **Se puede apagar** desde Configuración › Apariencia, «Resaltar en el original lo que se
  detectó» (prendido por defecto): a quien le molesta ver el documento marcado lo ve limpio, y el
  tooltip y el clic siguen igual. Pasada de UI de la 1.1, 2026-11-21.
- Después de un clic sobre una entidad, sus cajas quedan con el relleno fuerte mientras su fila se
  ilumina en el panel. **La fila se ilumina más en el tema oscuro** (acento al 40 % y un borde
  interior), porque el 18 % del tema claro casi no se ve sobre fondo oscuro.
- Color por tipo: Personas=verde, DNI=azul, Direcciones=naranja, etc. (paleta accesible, ver §9).
- Hover sobre un highlight: tooltip con tipo, valor canónico, modo de reemplazo, conteo de ocurrencias del grupo.
- Click en un highlight: selecciona el grupo correspondiente en el árbol (scroll into view + resaltado).

### 5.3 Conflicto en la vista Original

- Bordes adicionales en rojo o icono ⚠ sobre bbox en conflicto.
- Click abre el panel de conflicto (ver §6).

### 5.4 Vista Anonimizada

- Muestra el resultado con reemplazos aplicados visualmente.
- `placeholder`: texto `[DNI 01]` sobre bbox — o su forma abreviada (`[PERS 01]`, `[PRS-01]`) cuando el dato original era corto (ADR-057). Para personas con género asignado, `[MUJER 01]` / `[HOMBRE 01]` (ADR-060).
- `mask`: texto `XX.XXX.XXX` sobre bbox.
- `synthetic`: texto sintético (`39.123.456`). Para personas con género asignado, el nombre falso **es del mismo género** (ADR-071 §5): "María Gómez" ya no puede salir "Carlos Sánchez". Sin género resuelto se sortea del pool completo, que es el comportamiento de siempre — no hay nombre de pila neutro en español al cual caer. Y el nombre falso de un grupo **no cambia nunca** una vez asignado: ni al renumerarse los índices, ni al agregarse otra entidad, ni al tocarse una regla (ADR-072 §1).
- `redact`: bloque negro sólido sobre bbox.
- Hover sobre un reemplazo: tooltip con valor original y modo aplicado.
- **Ningún texto de reemplazo se sale de su espacio** (ADR-058 §1). Cuando no entra, pasan dos cosas en orden: si la línea lo permite, se **repinta** —el texto que sigue se corre a la derecha y el resultado se lee como una línea normal—; si no, el token se **encoge** hasta entrar. Este segundo caso es el que puede quedar chico, y es el que enciende la marca de §3.3 en el árbol.
- El repintado es **conservador por diseño**: no se activa sobre líneas centradas, filas de tabla, texto rotado ni renglones sin margen a la derecha. En documentos con mucha tabla se va a ver poco, y eso es lo esperado, no una falla.

### 5.4b Agregar una entidad que el detector no encontró (ADR-061)

Hay **tres vías**, y todas terminan en lo mismo — cambia de dónde sale el valor:

1. **Botón sobre el árbol de entidades**: elegís el tipo, escribís el valor.
2. **Señalar en el PDF original**: clickeás una palabra o arrastrás un recuadro sobre el panel izquierdo; aparece "Agregar entidad como…" con el selector de tipo.
3. **Desde el buscador**: cada resultado de la lupa ofrece agregarlo como entidad.

**Solo se puede señalar con el toggle en Original.** En la vista anonimizada lo que se ve puede ser un reemplazo, y señalarlo no tendría sentido: la herramienta de señalar queda deshabilitada ahí.

**La selección no es selección de texto**, aunque se sienta parecida: el visor resuelve qué palabras caen bajo el cursor o el recuadro. Es lo que hace que funcione igual en un PDF escaneado, donde no hay texto que seleccionar y es justamente donde más se necesita corregir lo que el OCR se comió.

**Cómo se ve cada vía** (ADR-169 §7):

- **«Agregar ▾» › «Entidad»** (vía 1; botón de ADR-250 §3): primario, en la cabecera del panel. Abre un diálogo en dos
  pasos: *¿Qué texto querés ocultar?* —mientras se escribe, una caja de **alto fijo** muestra dónde
  aparece (página + frase con el texto resaltado, vía `findText`) o *"No aparece en el documento"*
  **antes** de confirmar— y *¿Qué es?* —el selector de tipos (`EntityTypePicker`; desde ADR-250 §5, cada tipo es una tarjeta con borde
  y su ícono en su color, en grilla, con «Catálogo» y «Tus tipos» en secciones separadas y «Nuevo
  tipo de entidad» abajo). El botón dice cuántas apariciones va a ocultar.
- **Selección en el original** (vía 2): el recuadro se dibuja con **borde punteado de acento animado
  y no desaparece** hasta que se agrega, se cancela, se hace otra selección, se presiona Escape, se
  conmuta a Anonimizado o se cierra el documento. El globo "Agregar «X» como…" es flotante y usa el
  mismo `EntityTypePicker`.
- **Lupa** (vía 3): **siempre visible y habilitada, en las dos vistas**. Campo *"Buscar en el
  documento"*, contador en ranura fija y un botón **"+ Agregar"** aparte, habilitado con resultados.
  Cada resultado muestra página, la frase alrededor (`getPageWords` + `wordSpan`) y su estado:
  **oculto como Persona N.º 02** (cae sobre un miembro de un grupo, comparando contra
  `fragments` cuando los hay, ADR-074) o **Sin ocultar** con "Agregar como…" en globo flotante. El
  encabezado resume "N ocultos · M sin ocultar". "Ver apariciones" del menú ⋯ abre la lupa con el valor.
- **Toast al agregar**, por cualquiera de las tres vías: *"Agregaste «X» · Persona N.º 06 · 2
  apariciones ocultas"*, con **"Ver en la lista"** (lleva la fila a la vista y la resalta) y
  **"Deshacer"** (UX-11). El N.º es el que quedó **después** de la renumeración. **Solo si lo agregado
  quedó en un grupo**: el toast no puede afirmar algo que no pasó.
- **Si lo agregado choca con un dato ya detectado** (ADR-174): se superpone con una detección de otro
  tipo y el Core no lo agrupa. En vez del toast se abre un diálogo que lo dice y obliga a elegir —
  *"Lo que marcaste se superpone con un dato ya detectado. ¿Qué querés ocultar?"*, con los dos textos
  y sus tipos: **"Ocultar lo que marqué"** o **"Dejar lo que ya estaba detectado"**—. Cerrarlo sin
  elegir deja un toast de advertencia persistente con **"Resolver"**, y el export queda bloqueado por
  el conflicto hasta que se elija. Las dos opciones se deshacen con `Ctrl+Z`.
  - **Varios lugares** (ADR-175 §4): si choca en más de un lugar, una sola pregunta —*"…se superpone
    con datos ya detectados en N lugares…"*— y la elección vale para todos, con un solo `Ctrl+Z`.
  - **El aviso vuelve** (ADR-175 §5): mientras quede un choque sin resolver y el diálogo esté cerrado, el
    aviso ocupa la ranura de toast; si otro toast lo tapa, vuelve cuando ese se va. No reserva espacio
    propio.
  - **Si la detección desaparece** (ADR-175 §1): eliminar la entidad detectada oculta lo marcado, y el
    toast de eliminar lo dice: *"Eliminaste «Y» · Lo que marcaste («X») ahora se oculta"*.
  - **Si eliminar abre un choque** (ADR-178 §2): lo marcado que la entidad eliminada tapaba puede pisar
    otra entidad. El toast de eliminar no cambia y no se abre ningún diálogo: aparecen el aviso de arriba
    y el ⚠ de la fila, y Exportar queda bloqueado hasta resolverlo.
  - La pantalla nunca dice "no se encontró" sobre algo que el Core encontró: decide con
    `heldConflictIds` y `groupIds` del resultado, no buscando el grupo por su cuenta.
- **Descubrimiento**: en Original, una tarjeta sobre el visor con la animación del gesto de clic y
  arrastre — *"Agregá entidades desde el documento"* — que se cierra con "Entendido" y no vuelve
  (persistido). Se suma a la nota al pie del panel (§3.1).

**Qué esperar de la búsqueda, y hay que decirlo en la UI**: encuentra el valor **exacto**, sin distinguir mayúsculas ni acentos — "JOSE PEREZ" encuentra "José Pérez". **No** encuentra "J. Pérez". Si el documento nombra a la misma persona de dos formas, hay que agregar las dos; una vez agregadas, la app las agrupa sola. Decirlo por adelantado en el diálogo evita que el usuario crea que falló.

**Efecto sobre los números**: agregar una entidad recalcula el orden de los marcadores, así que los índices de los grupos ya visibles pueden correrse — `[PERSONA 03]` puede pasar a `[PERSONA 04]`. Es coherente con que los números siempre reflejen el orden de aparición en el documento. Al agregar varias seguidas conviene que la UI no llame la atención sobre cada renumeración.

### 5.5 Continuidad al conmutar (reemplaza a "Sincronización")

> La versión anterior de esta sección describía la sincronización entre los dos paneles (scroll,
> página y zoom). Con un solo visor (§5.1) no hay dos cosas que sincronizar; lo que queda es
> **continuidad al conmutar el toggle**.

- **Página y scroll**: se conservan exactamente. Conmutar no mueve el documento.
- **Zoom**: se conserva.
- La conmutación es la operación que reemplaza a la comparación simultánea, así que **cualquier
  salto de posición la rompe**: si al volver a Original el documento aparece en otro lado, el
  usuario perdió la referencia que estaba comparando.

---

## 6. Panel de conflicto

> **1.1 (ADR-222, ADR-229 §6):** un conflicto entre dos formatos nombra los dos y su origen. Ver §11b.2.

Cuando el usuario click en un conflicto (desde el árbol o desde un highlight):

```
Revisar entidad
─────────────────────────────────────────
"Fiscalía de Quilmes"
Dos detecciones se superponen

¿Con qué se identifica?
  (•) Organización
  ( ) Dirección

                        [Cerrar] [Aplicar]
```

- **El usuario elige el tipo de entidad, no el modo de reemplazo** (ADR-083 §1). Un conflicto es un desacuerdo sobre *qué es* la entidad; el modo de reemplazo se elige en el `ReplacementModeSelect` de la fila del grupo (`Components.md` §3.4).
- **No se nombra a Regex ni a NER** (ADR-083 §6), ni se muestran números de confidence: son detalles de implementación del pipeline. La confidence **ordena** las opciones —la mayor va primera y preseleccionada— pero no se imprime.
- Las opciones son los tipos **distintos** entre los candidatos del conflicto, no el catálogo completo. Corregir libremente la categoría de cualquier grupo es "Cambiar categoría" (`Components.md` §3.5), disponible con o sin conflicto.
- **Aplicar** emite `CONFLICT_RESOLVE_REQUESTED { conflictId, entityType? }`, que reclasifica el grupo y marca el conflicto resuelto. **Sin elección explícita** gana el candidato de mayor confidence — que coincide con la resolución automática ya vigente, así que confirmar no cambia datos.
- **`ambiguous_canonical`** (ADR-106): los radios son las escrituras empatadas, con la vigente preseleccionada, y el botón dice **"Aplicar"** (ADR-193 §4).
- **`low_confidence`**: no hay nada entre qué elegir; no hay radios y el botón dice **"Descartar"**.

> **Redacción anterior (retirada por ADR-083)**: el mockup ofrecía `[Usar Regex] [Usar NER] [Personalizado ▾]` y decía que emitía el evento "con el modo elegido". Eran dos cosas incompatibles —`ReplacementMode` no tiene valores "regex"/"ner"— y lo que se implementó (elegir un `ReplacementMode`) **no resolvía el desacuerdo**: `applyConflictResolve` no tocaba el `entityType`, así que el usuario aplicaba y la discrepancia quedaba igual.

---

## 7. Pipeline y progreso

### 7.1 Estado en la toolbar (②b)

> Durante ②a el estado no lo muestra la toolbar sino la propia pantalla de escaneo (§2.2/§7.3).
> Esta sección describe la toolbar del panel de trabajo.

```
[● Listo]                                        [Exportar]
[⟳ Analizando…  47 de 200 páginas]   [Cancelar]  [Exportar]
```

Estados:
- `● Listo` (verde): pipeline en `Ready`, listo para editar/exportar. **Sin barra de progreso.**
- `⟳ Analizando…` (azul, animado): con `current`/`total` reales de la etapa vigente.
- `⟳ Reconociendo texto…` (azul): OCR, con `current`/`total`.
- `⟳ Preparando el detector de nombres…` (azul): carga del modelo NER, con su propio progreso de
  descarga (0..1). **Solo la primera vez** — conviene decirlo, porque es tiempo muerto sin
  entidades apareciendo.
- `● Cancelando` (amarillo): tras `CANCEL_REQUESTED`.
- `● Error` (rojo): con el mensaje y las salidas de §7.5.
- `⟳ Exportando página 7 de 10…` (azul).

> **La barra de progreso no se muestra en `Ready`.** Hasta ADR-087, `PipelineStatus` renderizaba
> la barra en todos los estados no-`Idle`, así que al llegar a `Ready` quedaba en `width: 0%` con
> el texto "Listo" al lado — el elemento más grande de la toolbar mostrando "0 %" mientras el
> texto decía "terminado" (ADR-087 Contexto §1, hallazgo 4). Una barra sin progreso que reportar
> no se dibuja.

> **El ancho del estado no puede ser fijo.** El `min-w-[220px]` anterior truncaba el texto a
> < 1100 px y a 900 px la barra quedaba tapada por el botón "Exportar".

### 7.2 La pantalla de escaneo (②a) y cuándo suelta (ADR-150, ADR-151)

**Por qué existe.** Dos razones, y la segunda es la fuerte:

1. Acota el tiempo de espera sin nada que hacer y da **prueba de vida** — las entidades apareciendo
   distinguen "está trabajando" de "se colgó", cosa que una barra sola no logra.
2. **Protege al usuario de editar sobre datos que todavía se mueven.** Las entidades entran
   incrementalmente (UX-6) y cada una **renumera los marcadores** de todo el documento (§5.4b):
   `[PERSONA 03]` puede pasar a `[PERSONA 04]` bajo el cursor.

**La regla, desde ADR-150 (antes había además un techo de 6 s y un umbral de 20 % de páginas en
`Detecting` — ver el ADR para por qué se retiraron: no hay techo que cumpla las dos razones de
arriba a la vez, porque cualquier pase antes de `Ready` es un pase sobre datos en movimiento).**
La única condición de pase es que el `stage` sea terminal:

- **`Ready`/`Done`** ⇒ se pasa cuando se cumplen las dos: pasaron **1,2 s** desde el import (el
  piso, que evita el parpadeo de un PDF chico), y la **página 1 ya está dibujada** —el precalentado
  de ADR-151— o vencieron **1 s** desde que se alcanzó `Ready` (la gracia, para que un render que
  falla o se cuelga no encierre a nadie). Vencer la gracia **no es un error**: se entra igual y el
  panel se llena como antes de ADR-151.
- **`Failed`/`Cancelled`** ⇒ se pasa **de inmediato**, sin piso y sin esperar ningún preview: no
  hay panel que llenar, y retener al usuario frente a un error sería retenerlo sobre el error.
  **Adónde** (ADR-168 §4): un `Failed` de importación —última etapa `Importing`/`Extracting`—
  vuelve a ① con el error en la zona de carga; cualquier otro `Failed` y todo `Cancelled` pasan a ②b.
- Cualquier otro stage ⇒ se queda.

| Constante | Valor | Rol |
|---|---|---|
| `SCAN_ADVANCE_MIN_MS` | `1200` | Piso desde el import. Un PDF de texto de 6 páginas no hace parpadear la pantalla. |
| `SCAN_ADVANCE_PREWARM_GRACE_MS` | `1000` | Gracia desde `Ready`/`Done` para que la página 1 precalentada (ADR-151) aparezca. |

**Sin techo.** ②a dura lo que dure el trabajo: un escaneado de 200 páginas retiene al usuario todo
el escaneo, en vez de soltarlo a los 6 s con el árbol vacío. Lo que hace tolerable la espera sin
cota es progreso real por etapa (§7.3, ADR-152) y `Cancelar` operativo (§7.4) — si una etapa deja
de reportar avance, la espera se vuelve ciega, y por eso ADR-152 es parte de esta misma decisión y
no un trabajo aparte.

**Qué encuentra el usuario al entrar**, por construcción: el árbol de entidades completo y los
marcadores quietos, el botón de exportar visible (`stage ∈ {Ready, Done}` es también su condición
de montaje) y la página 1 ya dibujada.

### 7.3 Qué muestra la pantalla de escaneo

> **1.2 (ADR-247 §2):** convertir un Office o armar las páginas de una imagen es parte de «Abriendo». Ver §11c.2.

- **La animación del documento**: una página con renglones, una lupa que la recorre de arriba abajo
  encendiendo los renglones a su paso, y la página desplazándose y difuminándose contra los bordes
  para simular que se pasan páginas. Es lo que sostiene la paciencia: dice "está recorriendo todo el
  documento" sin pedirle al usuario que lea nada.
- Nombre del archivo y cantidad de páginas.
- **Una frase que rota los tipos de dato** que se están buscando ("Buscando *nombres* → *DNI* →
  *direcciones*…"), con cada término armándose y deshaciéndose por fundido. Dice **qué** busca, y
  acompaña a la etapa vigente — **desde ADR-152 §4 deja de ser el contenido principal**: con
  `Ready` sin techo (§7.2, ADR-150) esta pantalla puede durar minutos, y una frase que cicla sin
  cambiar de estado es indistinguible de una app colgada. Si la etapa vigente tiene contador, el
  contador manda.
- Estado en lenguaje llano.
- Progreso, con un rótulo y un número por etapa (ADR-152 §1):

  | Etapa | Qué se muestra | Progreso |
  |---|---|---|
  | `Importing`/`Extracting` | "Abriendo el documento…" | indeterminado |
  | `OCRing` | "Leyendo el documento…", **página X de Y** | determinado — barra con `current`/`total` del trabajo de OCR, contador con `X` = última página leída (`OCR_PAGE_FINISHED.pageIndex + 1`) e `Y` = `pageCount` |
  | `Detecting`, modelo cargando | "Preparando el detector…" | indeterminado |
  | `Detecting`, detectando | "Escaneando el documento…", **página X de Y** | determinado — `X = current`, `Y = pageCount` |
  | `Grouping` | "Ordenando los resultados…" | indeterminado |

- `Cancelar`, visible y efectivo mientras el escaneo corre (ADR-152 §5), con el atajo `Ctrl+.`
  escrito al lado.
- **El flujo de cuatro pasos** (ADR-168 §5), en su propia caja entre la animación y el progreso.
  Es el mapa que le faltaba al usuario para no leer "Leyendo… 3 de 12" seguido de "Escaneando… 1 de
  12" como que el análisis volvió a empezar:

  | Paso | Etapas | Rótulo en curso → terminado | Qué hace |
  |---|---|---|---|
  | 1 | `Importing`, `Extracting` | Abriendo → Abierto | Carga el archivo |
  | 2 | `OCRing` | Leyendo → Leído | Saca el texto de cada página |
  | 3 | `Detecting` (incluye la carga del modelo) | Escaneando → Escaneado | Busca datos sensibles |
  | 4 | `Grouping` | Ordenando → Ordenado | Agrupa lo encontrado |

  **Los cuatro pasos están siempre.** Si el pipeline llega a `Detecting` sin pasar por `OCRing`, el
  paso 2 se muestra terminado con *"El PDF ya tenía texto"*. Nunca se muestran tres pasos: una UI
  que cambia de forma según el documento cambia mientras el usuario la mira.

La animación y el archivo van en una caja; la barra de progreso y `Cancelar`, en otra.

> **Regla dura: el total que se muestra es siempre `document.store.pageCount`**, en las dos etapas
> con contador (ADR-152 §2). En un documento mixto (20 páginas, 8 escaneadas) mostrar "3 de 8"
> sobre un documento que el usuario sabe que tiene 20 se lee como "cargué el archivo equivocado", no
> como "3 de las 8 que hay que leer" — y un usuario que ve un total que no reconoce cancela justo
> cuando la herramienta está funcionando bien. Por eso en `OCRing` el número de página **no** cuenta
> cuántas se leyeron: es **cuál** se está leyendo, numerada sobre el documento entero. La barra, en
> cambio, sí usa el tamaño real del trabajo de OCR — avanza pareja aunque los números de página
> salten.
>
> **Dos contadores, dos denominadores, y ninguno de los dos es un defecto.** `OCRing` y `Detecting`
> son trabajos distintos y cada uno lleva su rótulo; que el número vuelva a empezar al cambiar de
> etapa es correcto. Lo que se prohíbe es que retroceda **sin** cambiar de rótulo.
>
> **Pendiente de validar con usuarios**: en un documento mixto, el número de página del OCR salta
> (va por la 3 y después por la 12, porque las del medio ya tenían texto). Cada afirmación es
> cierta, pero el salto en sí no está probado — `roadmap/hitos/Post_Hito10.8_Pendientes.md` §32 tiene el
> plan y las dos salidas si molesta. En un documento enteramente escaneado, el caso frecuente, no
> hay salto.

> **Sin la lista de entidades encontradas.** Una versión anterior de esta sección las mostraba
> apareciendo en vivo acá. Se retira: **se ven mejor donde importan**, que es el árbol de ②b, donde
> llegan con su tipo, su contador y sus controles y el usuario puede actuar sobre ellas. Repetirlas
> antes, en una lista que dura tres segundos y de la que no se puede hacer nada, gasta la primera
> impresión del dato en un lugar donde no sirve.

**Sin skeleton del documento**: la pantalla de escaneo no promete un layout que todavía no existe.

**Todo el movimiento respeta `prefers-reduced-motion`** (§9): con movimiento reducido queda un
documento quieto con la lupa apoyada y la frase sin fundido, que siguen diciendo lo mismo.

### 7.4 Cancelación

- "Cancelar" visible siempre que `stage ∉ {Idle, Ready, Done, Failed, Cancelled}`.
  **`Ready` entra a la lista de ocultos** (ADR-087 §7): ahí el pipeline ya terminó, no hay nada que
  cancelar, y el botón aparecía con peso de secundario junto al CTA primario mientras su diálogo
  advertía que *"los cambios no guardados se perderán"* — una amenaza imposible.
- Sigue visible **durante el escaneo en segundo plano** de §7.2, que es cuando de verdad sirve.
- Durante un análisis pide confirmación. Durante una exportación no: el documento vuelve a quedar listo, con la
  revisión como estaba, y se puede exportar de nuevo.

### 7.5 Error

**Un fallo de importación vuelve a la zona de carga** (ADR-168 §4). Si `PIPELINE_FAILED` llega
cuando la última etapa fue `Importing` o `Extracting` —el documento todavía no tiene nada que
revisar, por ejemplo `PDF_INVALID`—, la UI cierra el documento y vuelve a ①, con la zona de carga en
estado **Error**, el nombre del archivo y el motivo. Antes pasaba a ②b con un banner cuya única
salida era cerrar: dos pasos para volver al lugar donde se corrige.

Cualquier otro fallo —en `OCRing`, `Detecting` o `Grouping`, cuando ya hay documento— sigue
mostrándose en ②b:

Banner con el mensaje y las salidas disponibles: **"Cerrar documento", siempre**.

`NER_MODEL_MISSING` ofrecía además "Desactivar NER y reanalizar", y **ADR-126 §2 lo retira**. Ese
botón parecía una recuperación y era una trampa: producía un documento que llega a "Listo" y se
exporta como anonimizado con los identificadores tapados y **todos los nombres intactos**. Un
análisis al que le falta justamente la categoría más sensible no es un resultado degradado, es un
resultado equivocado con cara de éxito. La salida de ese error es reintentar, y el mensaje lo dice.

---

## 8. Export

### 8.1 Botón "Exportar"

- Visible cuando `stage ∈ {Ready, Done}`.
- Click → diálogo de export (§8.2).
- **Bloqueado con un conflicto sin resolver** (ADR-176 §1): deshabilitado, con el motivo en un globo
  flotante debajo, anclado a la derecha (ADR-177 §4) —*"Hay un choque sin resolver. Resolvelo para exportar."* y **"Resolver"**, igual al del
  aviso de ADR-175 §5—. `Cmd/Ctrl+E` tampoco abre el diálogo. El Core además rechaza el export.

### 8.2 Diálogo de export (ADR-087 §5)

> **1.1 (ADR-229 §7):** suma el aviso de formatos que no se aplicaron. Ver §11b.13.
>
> **1.2 (ADR-247 §5):** el nombre va sin extensión, con la salida en un desplegable a su derecha. Donde el boceto de abajo muestra `anonimizado.pdf`, vale §11c.4.

```
Exportar documento anonimizado
─────────────────────────────────────────
  12 de 12 entidades serán anonimizadas
  10 páginas

  Nombre del archivo
  [ pericia-quilmes                        ]

  [ ] Agregar una página con la referencia de marcadores
      Explica qué significa cada marcador (PRS = Persona,
      MAT = Matrícula…). Solo los tipos: nunca los datos
      originales.

                          [Cancelar]  [Exportar]
```

**Dos controles.** El criterio: **se pregunta lo que altera el documento, no lo que ajusta su
codificación.** El checkbox de referencia de marcadores sobrevive porque **suma una página**
(ADR-059 §6); el nombre de archivo porque **identifica el resultado** y es una decisión del usuario.
Los cuatro campos técnicos no cambian qué dice el documento, solo cuánto pesa.

> **El nombre volvió al formulario** tras la prueba manual. La primera versión de esta sección lo
> fijaba junto con los técnicos, argumentando que "el navegador ya deja renombrar al guardar" — es
> **falso** en la configuración por defecto de Chrome, que descarga directo sin diálogo. Y no era de
> la misma clase que los otros: no ajusta la codificación.
>
> **Sin validación**: un nombre vacío cae al default y la extensión `.pdf` se completa sola. El
> campo arranca poblado, así que vaciarlo es "no me importa el nombre", no un error que merezca
> frenar el export.

Valores fijos, retirados del formulario:

| Campo | Valor fijo | Por qué |
|---|---|---|
| `imageFormat` | `"jpeg"` | Menor tamaño a fidelidad equivalente en documentos de texto (`core/Export_Engine.md` §13 caso 6). |
| `jpegQuality` | **`0.92`** | Visualmente indistinguible de `1.00` en texto; ver abajo. |
| `dpi` | `150` | Default de `ExportConfig`. |
| `title` (metadata) | `""` | `includeOriginalMetadata: false` ya protege lo que importa. |

> **Por qué `0.92` y no `1.00`.** Se consideró `1.00` buscando "lo más cercano al original". No lo
> consigue: **el original ya se perdió al rasterizar a 150 DPI** — el export es 100 % imagen
> (`core/Export_Engine.md` §11, con test de CI). El JPEG solo decide cuánto de *esa imagen* se
> conserva, y de `0.92` a `1.00` el ojo no distingue nada en texto mientras el archivo crece ×3–4
> sobre q 0.85 (§12: ~100–300 KB/página a q 0.85 → un expediente de 100 páginas pasa de ~20 MB a
> ~80–120 MB). **La palanca de fidelidad real es el DPI**, y es la única de las cinco que valdría
> exponer bajo un `▸ Opciones avanzadas` si aparece el pedido.

**El resumen** muestra entidades habilitadas / total y cantidad de páginas (`páginas + 1` con el
checkbox activo). Sin "tamaño estimado": no hay fórmula documentada para calcularlo — el tamaño
real se informa **al terminar**, en el resultado ("Exportación completa (239 KB)"), que es cuando el
dato existe de verdad.

### 8.3 Progreso de export

- Tras "Exportar": `EXPORT_STARTED` → barra de progreso con `EXPORT_PROGRESS`.
- Al finalizar: `EXPORT_FINISHED` → "Descargar" + "Exportar otro".
- **Tras apretar "Descargar"**, el panel confirma —"Se descargó *nombre*"— y ofrece las salidas:
  "Descargar de nuevo", "Abrir otro documento" (cierra el documento y vuelve a ①) y "Listo".

  > **No afirma que la descarga terminó bien**, y es deliberado: el navegador no da ninguna señal de
  > éxito ni de fallo para un `<a download>`. El panel dice lo que sí es cierto —el archivo se
  > generó y se mandó a descargar— y deja el reintento a la vista en vez de esconderlo detrás de un
  > fallo que no se puede detectar. En una herramienta cuyo resultado **es** el archivo, afirmar un
  > éxito que no se verificó es la mentira más cara posible.
- **Cerrar el diálogo no pierde el resultado**: mientras haya un `exportResult` vigente, reabrirlo
  muestra el resultado (con su "Descargar" y el nombre que se usó), no un formulario en blanco.
  Antes el `blobUrl` seguía existiendo en `pipeline.store` y la UI no tenía **ningún** camino de
  vuelta a él: la única salida era volver a exportar.

### 8.4 Pre-flight check

Si `enabledGroups = 0`: confirmación *"No hay grupos habilitados. El export será idéntico al
original. ¿Continuar?"*.

Un conflicto sin resolver **no** es una confirmación: bloquea antes de llegar acá (§8.1, ADR-176 §1).

---

## 9. Accesibilidad

| Requisito | Implementación |
|---|---|
| Navegación por teclado | focus visible, tab order lógico, atajos para expandir/colapsar (arrows), seleccionar (space), abrir menú (Enter). |
| ARIA | `role="tree"` en el árbol de entidades (**con un desvío conocido**, ver abajo), `role="treeitem"` por grupo, `aria-expanded` por tipo, `aria-checked` por checkbox, `aria-label` en iconos. |
| Contraste | WCAG AA mínimo (4.5:1 texto, 3:1 UI components). Paleta verificada. |
| Tamaño de texto | mínimo 14 px base, 16 px en texto de entidades. Zoom del browser respeta. |
| Focus visible | outline 2 px en accent color, nunca `outline: none` sin alternativa. |
| Reducción de movimiento | `prefers-reduced-motion` respeta; deshabilita animaciones de progreso. |
| Screen reader | el árbol anuncia tipo + count + estado; el visor anuncia "Página N de M, X grupos destacados". |
| Color blind safe | highlight de tipos también diferenciado por patrón (sólido/punteado) además de color. |

> **Estado contra esta tabla** (la deuda medida en la auditoría de ADR-087, "Fuera del alcance"
> §1-§4, quedó saldada; se deja el rastro porque estos requisitos estuvieron escritos acá sin
> cumplirse desde la fase 4):
>
> - **Contraste**: **cerrado**. El accent era `#3b82f6` (3.68:1 con texto blanco, bajo el 4.5:1
>   de esta tabla, y afectaba a todo botón primario y a los links `text-accent`). Ahora es
>   `#2563eb`: **5.17:1**, y sirve tanto de relleno con texto blanco encima como de texto sobre
>   `bg-primary`. El `hover` sigue siendo un paso más oscuro.
> - **Tamaño de texto**: **cerrado**. No queda ningún `text-xs` (12 px) en la interfaz; el piso
>   es 14 px. La barra lateral fue el único lugar que necesitó reacomodarse: sus tres acciones
>   pasaron a una fila propia debajo del título, porque al lado ya no entraban.
> - **Reducción de movimiento**: **cubierto desde el rediseño de estilo**. Todas las animaciones
>   (marca, landing, pantalla de escaneo) se declaran **dentro** de un `@media (prefers-reduced-motion:
>   no-preference)`, no sueltas con una excepción aparte: así el default es el estado quieto y una
>   regla nueva no puede olvidarse de la excepción.
> - **Navegación por teclado**: **cerrado, con un desvío conocido y anotado**. El árbol implementa
>   flechas verticales, `ArrowRight`/`ArrowLeft` con la semántica del patrón (abrir → primer hijo;
>   cerrar → padre), `Home`/`End`, `Space` y `Enter` (`treeNavigation.ts` decide qué hace cada
>   tecla; `EntitiesPanel` ejecuta), y `Cmd/Ctrl+F` enfoca el buscador de entidades. Antes el panel
>   declaraba `role="tree"` y no respondía a **ninguna** tecla.
>
>   **Lo que NO cumple**: el patrón WAI-ARIA de tree pide **un solo tab stop** para todo el árbol, y
>   acá hay ~5 por fila visible — el `treeitem` más su checkbox, su selector de modo, su toggle de
>   género y su menú, que son botones con tab stop propio. El rol correcto para filas con controles
>   es **`role="treegrid"`**, donde las flechas navegan filas *y* celdas y por eso nada queda
>   inalcanzable; migrar es un cambio grande y queda fuera del alcance de ADR-087. Mientras tanto el
>   `role="tree"` es **aspiracional en esa parte**, y eso está en tensión reconocida con el
>   precedente de `role="menu"` (`Components.md` §3.4). La diferencia que justifica no retirarlo —y
>   no es una diferencia cómoda— es de grado: aquel rol prometía navegación por flechas, `Home`/`End`
>   y foco gestionado, y no implementaba **nada**; éste implementa todo salvo el tab stop único, y
>   retirarlo perdería además la estructura (nivel, expandido, tamaño del conjunto) que el lector de
>   pantalla sí aprovecha. El desvío queda anotado como pendiente en
>   `roadmap/hitos/Post_Hito10.8_Pendientes.md` §22, con `treegrid` como destino.

Atajos de teclado:

| Atajo | Acción |
|---|---|
| `Cmd/Ctrl+O` | importar PDF |
| `Cmd/Ctrl+D` | conmutar Original / Anonimizado |
| `Cmd/Ctrl+F` | buscar en entidades |
| `Cmd/Ctrl+E` | exportar |
| `Cmd/Ctrl+.` | cancelar pipeline |
| `Cmd/Ctrl+Z` | deshacer (ADR-172); en «Formatos de detección», el último cambio del borrador (§11b.11) |
| `Cmd/Ctrl+Y`, `Cmd/Ctrl+Shift+Z` | rehacer (ADR-172) |
| `Cmd/Ctrl++/-/0` | zoom visores |
| `↑/↓` | navegar grupos |
| `Space` | toggle grupo seleccionado |
| `Enter` | abrir menú contextual del grupo |
| `Esc` | cerrar modal/popover |

---

## 10. Performance percibida

- **First paint** (< 1.5 s desde import): mostrar la página 1 apenas PDF Engine la parsea. No esperar al pipeline completo.
- **Entidades apareciendo en vivo**: el árbol se va llenando a medida que `ENTITY_GROUP_CREATED` llega. El usuario percibe progreso.
- **Preview incremental**: con el toggle en Anonimizado (disponible desde `Ready`, §5.1), cada página aparece cuando se renderiza, no todas juntas.
- **Delta render**: al editar un grupo, solo las páginas afectadas se re-renderizan. El cambio se ve en < 150 ms.
- **Skeletons**: mientras una página se renderiza, mostrar skeleton gris con dimensión correcta (no spinner).

---

## 11. Estados vacíos

> **1.1:** los estados vacíos nuevos están en §11b.15.

| Estado | UI |
|---|---|
| App recién abierta, sin documento | **No es un estado vacío: es el momento ① de §2.1**, pantalla completa. El panel de entidades no está montado, así que no tiene estado vacío que mostrar. |
| Escaneando, todavía sin entidades | En ②a (§7.3): el progreso real de la etapa, con el contador de entidades en 0. En ②b tras el pase temprano (§7.2): árbol vacío + el estado de la toolbar diciendo qué está pasando. **Nunca "Sin documento"**: hay documento. |
| Documento cargado, escaneo terminado, sin entidades | "No se detectaron entidades." + la salida concreta: agregar una a mano (§5.4b) o revisar la detección en Configuración. |
| Sin grupos habilitados | Confirmación al exportar (§8.4). |
| NER desactivado | Aviso en el árbol: "La detección de nombres está desactivada. Solo se detectan patrones (DNI, CUIT, emails…). [Activar]" — **sin nombrar "NER"**. |

> **"Sin reglas" se retira**: no hay panel de reglas (§4). El nivel documento y el nivel tipo de
> §3.4 son controles siempre presentes con un valor vigente, así que no tienen estado vacío.

---

## 11b. Detección a medida (1.1, ADR-225 a ADR-229)

> Reglas de la interfaz de la 1.1. El detalle de cada componente está en `Components.md` §13b.
> Fuente visual: el lienzo «Anonly 1.1 — UI final», aprobado por el mantenedor el 2026-11-16.

### 11b.1 Vocabulario

| Se dice | No se dice | Qué es |
|---|---|---|
| **Tipo** | «categoría», «entidad» para el tipo | Qué dato es: Teléfono, CBU |
| **Formato** | «patrón», «regex», «regla» | Una forma en que ese dato aparece escrito |
| **Tus tipos** | «tipos custom», «personalizados» | Los tipos propios, guardados y del documento |
| **Solo en este documento** | «auxiliar», «temporal», «doc.» | El tipo propio creado con el PDF abierto |
| **Tus formatos** | «formatos de usuario» | Los propios, las copias editadas y, cuando lleguen los demás países (ADR-237), los traídos de otro país |
| **Formatos de detección** | «configuración de detección» | El diálogo del árbol |
| **Agregar ▾** › **Tipo de entidad** / **Formato** / **Entidad** | «Nuevo formato», «Nuevo tipo», «+» suelto | Un solo botón de alta por pantalla; cada opción lleva su sustantivo y una línea (ADR-250 §3 y §6) |

«Concreto» y «auxiliar» son nombres de la documentación (ADR-225, Contexto §3): **no aparecen
en la interfaz**.

### 11b.2 El formato se nombra solo cuando es del usuario (ADR-226)

- En el panel, el subnivel por formato aparece **solo para formatos del usuario**, y solo si
  separa algo. Lo que detecta el catálogo va directo bajo su tipo, igual que lo del modelo.
- El filtro se llama «Tus formatos» y no aparece si no hay ninguno.
- El tooltip del visor muestra «Formato» solo si es del usuario.
- **Excepción**: el panel de conflicto entre dos formatos nombra los dos y de dónde sale cada uno.

### 11b.3 Dar de alta: un solo «Agregar ▾» (ADR-250 §3, §5 y §6)

- **Un solo botón de alta por pantalla**, «Agregar ▾», que va de lo más grande a lo más chico:
  en el panel de entidades, «Tipo de entidad» y «Entidad»; en «Formatos de detección», «Tipo de
  entidad» y «Formato». Cada opción dice en una línea qué crea.
- **No hay bandas ni celdas punteadas de alta.** El punteado queda solo para la parte opcional del
  generador.
- **El formato de un tipo propio** también se suma desde el ⋯ de ese tipo.
- **En el selector de tipo de «Agregar entidad»**, «Nuevo tipo de entidad» va abajo y abre un
  cuadro flotante sobre el botón, sin mover el resto: nombre, «Se reemplaza por» y la caja de
  guardar. Reemplaza al campo en línea de ADR-229 §2.

### 11b.4 Prender y apagar: casilla

Un formato se prende y se apaga con una **casilla**, la misma que habilita una entidad en el
panel. La aplicación **no usa interruptores deslizantes** (decisión del mantenedor, 2026-11-15).

### 11b.5 Guardar a pedido, y no perder cambios

- «Formatos de detección» junta los cambios y los guarda con **«Guardar»**, que muestra cuántos
  hay y está apagado si no hay ninguno. Es distinto de Configuración, que guarda al cerrar: acá
  guardar recrea el Core y aplica al próximo documento (ADR-227 §3).
- **Cerrar con cambios sin guardar pide confirmación**, en el árbol y en el generador, también con
  un clic fuera del diálogo. La confirmación tiene siempre la misma forma: ícono, pregunta, una
  línea, y «Seguir editando» / «Descartar cambios».
- **Borrar una variante del generador pide confirmación** y dice cuántas piezas se pierden.

### 11b.6 Arrastrar tiene siempre otro camino

- Las piezas del generador se reordenan arrastrando, y se meten y se sacan de una parte opcional
  de la misma forma (ADR-228 §3).
- **Nunca es el único camino**: la pieza elegida tiene botones «Mover a la izquierda» y «Mover a
  la derecha», que también la meten y la sacan de la parte opcional, de a un paso. No hay botón
  «Sacar de la parte opcional» (ADR-250 §7).
- Mientras se arrastra, una marca muestra dónde va a quedar la pieza.
- Cuando una fila de piezas pasa a un segundo renglón, una flecha al final de un renglón y otra al
  principio del siguiente dicen por dónde sigue.

### 11b.7 Paneles flotantes

- La prueba del generador («Probalo») y los filtros del panel son **flotantes**: se abren a
  pedido, no empujan nada (UX-10) y se cierran con su botón o con `Esc`.
- El panel de prueba además **se mueve**, arrastrándolo de su encabezado, y arranca cerrado.

### 11b.8 El estado se dice en un lugar fijo (ADR-250 §7)

El generador dice si el formato se puede crear **con un ícono y un texto**, al pie, junto a los
botones: «Listo: detecta textos como AB-1234» en verde, o el problema en ámbar o en rojo. Está
siempre y ocupa siempre el mismo lugar: **hasta dos renglones**, con el alto de los dos reservado.
Los textos de §11b.16 entran casi todos en uno; los que no se pueden acortar sin perder la
explicación usan el segundo (ajuste del mantenedor, 2026-12-18: una buena explicación vale más que
un texto corto). Con un error, el botón principal se apaga (ADR-228 §7). Reemplaza a la caja fija
de tres renglones.

### 11b.9 Lo que se escribe y queda guardado se avisa donde se escribe

El texto fijo de un formato y sus palabras de contexto quedan guardados en el equipo, en claro
(ADR-223 §3). El aviso va **junto a cada uno de esos campos**, no en el pie del diálogo, y **dice
qué conviene escribir, no lo que podría salir mal** (ADR-250 §7, T-11 de `Interfaz_Sin_Ruido.md`):

- la palabra de contexto: «La palabra no se tapa. Usá palabras generales, como «expediente» o
  «exp.».»;
- el texto fijo de una pieza: «Usá un texto general, como «HC-» o «LEG».»

El texto de prueba dice, en su panel, que no se guarda.

### 11b.10 Borrar un tipo del documento destapa datos, y se dice

La confirmación de «Borrar tipo…» sobre un tipo con entidades las lista y avisa: «Sus entidades
quedan libres y descubiertas. Dejan de tener tipo y de ocultarse: se van a ver tal cual en el
documento y en la copia que exportes.». Sugiere cambiarles el tipo antes (ADR-225 §4). Se deshace
como cualquier edición.

**Con choques sin resolver** (decisión del mantenedor, 2026-11-20). Si alguna entidad del tipo está
en un choque sin resolver (un grupo del tipo con un conflicto, o un agregado a mano de ese tipo que
espera que el usuario elija), la confirmación suma un aviso, antes de la lista:

- «Hay N choque(s) sin resolver con entidades de este tipo. Si borrás el tipo, esas entidades
  también se borran y sus choques se descartan: queda lo que se detectó. Conviene resolver los
  choques antes de borrar.»
- No bloquea: «Borrar tipo y entidad(es)» sigue disponible. Es una fricción, no una traba.
- La interfaz cuenta los choques desde los conflictos sin resolver del snapshot: los de los grupos
  del tipo, y los `heldManual` con un candidato de ese tipo. No hace falta un método nuevo.

### 11b.11 Deshacer en la 1.1

- Crear, editar y borrar un tipo del documento son ediciones: entran a la pila de §3.3b y su aviso
  trae «Deshacer» con la pista `Ctrl+Z`.
- **Crear un tipo desde «Agregar entidad» o «Cambiar tipo» es su propia entrada** (ADR-250 §5,
  desde el 2026-12-18). El tipo se crea al tocar «Crear tipo» en el cuadro flotante, antes de
  agregar o de cambiar, y queda elegido. Agregar la entidad o cambiarle el tipo es otra entrada:
  el primer deshacer quita la entidad o le devuelve su tipo, y el segundo quita el tipo. Hasta
  entonces, con la celda «Crear y agregar» de ADR-229 §2, eran una sola entrada.
- **«Guardar para los próximos documentos» no es una edición del documento**: su aviso tiene
  «Deshacer», sin la pista `Ctrl+Z`, y `Ctrl+Z` no lo alcanza (ADR-225 §5).
- Dentro de «Formatos de detección», las acciones de un menú ⋯ se deshacen desde su aviso hasta
  que se guarda.
- **Ahí `Ctrl+Z` también deshace el último cambio del borrador** (decisión del mantenedor,
  2026-11-20). Es porque el diálogo atrapa el foco y el «Deshacer» del aviso no se alcanza con el
  teclado. No actúa con el foco en un campo de texto, donde deshace lo escrito, ni con un
  subdiálogo abierto. El aviso sigue igual de legible: trae «Deshacer» y la pista `Ctrl+Z`. La
  ayuda de atajos lo lista.

### 11b.12 El tooltip del visor

Aparece a los ~400 ms de dejar el mouse quieto sobre una entidad, en las dos vistas; en la vista
anonimizada, sobre el reemplazo. Se va al salir, con `Esc` o con un clic. No aparece mientras se
arrastra para seleccionar, durante un zoom, ni con un menú o un diálogo abierto, y **no se ata al
foco** (ADR-226 §4).

### 11b.13 Avisos de formatos que no se aplicaron

Un formato que falló en alguna página se avisa en la barra, en la ranura del aviso de análisis
incompleto, y otra vez en el diálogo de exportar. Los dos nombran el formato y las páginas y
ofrecen «Ir a la página N». **No bloquea la exportación** (ADR-229 §7).

### 11b.14 La ayuda de atajos

Está en Configuración, en la sección «Atajos de teclado». No hay ícono en la barra. Lista los
atajos de la tabla de §9, que es la misma que los declara (ADR-224 §5, ADR-229 §8).

### 11b.15 Estados vacíos nuevos

| Estado | UI |
|---|---|
| «Formatos de detección» sin tipos propios | «Tus tipos» dice «Todavía no creaste ninguno. Sirven para datos que el catálogo no conoce, como un legajo.»; se crean desde «Agregar ▾» (ADR-250 §6) |
| Tipo propio sin formatos | «Todavía no tiene formatos: no detecta nada solo. Igual podés usarlo al agregar una entidad a mano.» |
| Búsqueda del árbol sin resultados | «Ningún tipo ni formato coincide con «…».» y «Borrar la búsqueda» |
| Documento sin entidades ni tipos del documento | El estado vacío del panel; los tipos y las entidades se crean desde «Agregar ▾» (ADR-250 §3, que reemplaza la banda punteada de la decisión del 2026-11-21) |
| Tipo del documento sin entidades | La banda, con «Todavía no tiene entidades. Seleccioná el texto en el PDF o agregalo desde acá.» y «Agregar entidad» |
| Filtros sin resultados | «Ninguna entidad cumple los filtros» y «Quitar filtros» |
| Generador sin piezas (ADR-250 §7) | «Sumá una pieza con «+ Pieza». Cada pieza es un tramo del dato.» |
| Parte opcional vacía (ADR-250 §7) | «Sumale piezas con el «+» de adentro de la caja, o arrastralas hasta ella.» |
| Generador sin pieza elegida | «Elegí una pieza para ajustarla, o sumá una con «Pieza». Arrastralas para cambiarles el orden; con clic derecho, las movés o las borrás.» |

### 11b.16 Cada falla dice por qué y qué hacer

Decisión del mantenedor (2026-11-20). Crear tipos y formatos es personalizar la detección, y el
usuario tiene que entender por qué algo no se puede.

- **Todo código de falla que llega a la interfaz tiene un texto.** Son los de
  `UserEntityTypeIssueCode`, `FormatIssueCode` y `FormatsFileIssueCode` (`Contracts.md` §5.2).
- **Cada texto dice dos cosas:** por qué no se puede, con el dato concreto que choca, y qué hacer.
  Nunca muestra el código ni un mensaje técnico.
- **Va donde ya está previsto:** en la ranura de alto fijo del formulario del tipo (`Components.md`
  §13b.3) o en la caja de estado del generador (§11b.8), sin mover el layout.
- **Los textos salen de una tabla de textos de la aplicación**, como los ejemplos de los formatos
  con control (ADR-227 §6).

Textos aprobados por el mantenedor (`label_taken` y los demás el 2026-11-20; los de formatos, más
cortos, el 2026-12-18). `{…}` es un dato que
completa la interfaz; los números son los límites de `Contracts.md` §6 y salen de sus constantes,
no se escriben a mano.

- **Un valor largo que escribió el usuario se cita acortado** (decisión del mantenedor,
  2026-11-21): entre « » van hasta 10 caracteres y «…», así el «qué hacer» del final entra en la
  línea de ayuda (§11b.17) o en la caja de estado aunque el nombre sea largo. Por ejemplo, «Ya
  tenés un formato llamado «Legajo del…». Elegí otro nombre…». Se corta el valor, nunca la
  explicación, y un carácter fuera del plano básico (un emoji) cuenta como uno.
  - Se acortan {TEXTO} de `short_label_invalid`, {NOMBRE} de `name_taken`, {N} cuando es el nombre
    de una variante, {PALABRA} y {TIPO}.
  - No se acortan {CARÁCTER}, que es uno solo, {ETIQUETA}, ni los valores de los textos de
    «Importar un archivo», que van en un diálogo y no en una línea.

**Tipos propios** (`UserEntityTypeIssueCode`, ranura del formulario, `Components.md` §13b.3):

| Código | Texto |
|---|---|
| `name_empty` | «El tipo necesita un nombre. Escribí cómo querés llamarlo, por ejemplo «Historia clínica».» |
| `name_too_long` | «El nombre tiene {N} caracteres y el máximo es 40. Acortalo.» |
| `name_invalid_chars` | «El nombre tiene «{CARÁCTER}», y solo se admiten letras, números, espacios y guiones. Sacalo o cambialo.» |
| `name_without_letter` | «El nombre necesita al menos una letra: con solo números o guiones no se entiende en el documento. Sumá una palabra.» |
| `short_label_invalid` | «La versión corta «{TEXTO}» tiene que tener de 1 a 8 letras o números, sin espacios ni signos. Corregila, o dejala vacía para usar la automática.» |
| `label_taken` | «Ya hay un tipo que se reemplaza como {ETIQUETA}, y en el documento no se distinguirían. Elegí otro nombre.» |
| `id_invalid` | «Este tipo quedó dañado y no se puede guardar. Crealo de nuevo.» |
| `id_taken` | «Este tipo choca con otro guardado y no se puede guardar. Crealo de nuevo.» |

**Formatos** (`FormatIssueCode`, caja de estado del generador, §11b.8). {P} y {N} salen de
`pieceIndex` y `variantIndex`, contados desde 1. Si la variante tiene nombre (ADR-233), {N} es
su nombre entre comillas: «La variante «Con guiones» no tiene piezas.». En
`variant_name_too_long` {N} es siempre el número, porque el nombre es lo que falla:

| Código | Texto |
|---|---|
| `name_empty` | No va en la caja de estado: debajo del campo, «Ponele un nombre para reconocerlo en la lista.» (ADR-250 §7, ajuste del 2026-12-19) |
| `name_too_long` | «El nombre tiene {N} caracteres y el máximo es 40. Acortalo.» |
| `name_taken` | «Ya tenés un formato llamado «{NOMBRE}». Elegí otro nombre para distinguirlos.» |
| `no_variants` | «El formato no tiene ninguna variante. Sumá una con «+ Variante».» |
| `too_many_variants` | «El formato tiene {N} variantes y el máximo es 8. Borrá alguna o creá otro.» |
| `variant_name_too_long` | «El nombre de la variante {N} tiene {L} caracteres y el máximo es 40. Acortalo.» |
| `variant_names_mismatch` | «Los nombres de las variantes quedaron dañados. Creá el formato de nuevo.» |
| `variant_empty` | «La variante {N} no tiene piezas. Sumá una con «+ Pieza» o borrala.» |
| `variant_without_chars` | «La variante {N} no reconoce ningún dato. Sumale un bloque de letras o números.» |
| `too_many_pieces` | «La variante {N} tiene {M} piezas contando las opcionales, y el máximo es 16. Juntá bloques o borrá alguna.» |
| `chars_range_invalid` | «En la pieza {P} (variante {N}), «Cuántos» va de {MIN} a {MAX}: el mínimo tiene que ser 1 o más y no pasar del máximo. Corregí los números.» |
| `chars_repeat_too_large` | «En la pieza {P} (variante {N}), «Cuántos» llega a {MAX} y un bloque admite hasta 64. Bajalo o partilo en dos bloques.» |
| `text_empty` | «El texto fijo de la pieza {P} (variante {N}) está vacío. Escribilo o borralo.» |
| `text_too_long` | «El texto fijo de la pieza {P} (variante {N}) tiene {L} caracteres y el máximo es 40. Acortalo.» |
| `separator_empty` | «El separador de la pieza {P} (variante {N}) está vacío. Elegí al menos un carácter o borralo.» |
| `optional_empty` | «Hay una parte opcional vacía en la variante {N}. Arrastrale una pieza o borrala.» |
| `optional_nested` | «Una parte opcional no va dentro de otra (variante {N}). Sacala afuera.» |
| `context_empty` | «Hay una palabra de contexto vacía. Escribila o sacala.» |
| `context_too_long` | «La palabra de contexto «{PALABRA}» tiene {L} caracteres y el máximo es 40. Acortala.» |
| `too_many_context_words` | «Hay {N} palabras de contexto y el máximo es 5. Sacá alguna.» |
| `too_many_states` | «El formato es demasiado complejo para revisarlo rápido. Achicá los rangos de «Cuántos», sacá partes opcionales o partilo en dos.» |
| `type_unknown` | «El tipo «{TIPO}» ya no existe. Elegí otro en «Es un…».» |
| `type_not_admitted` | ««{TIPO}» no admite formatos propios. En «Es un…» elegí {TIPOS ADMITIDOS} o un tipo tuyo.» |
| `id_invalid` | «Este formato quedó dañado y no se puede guardar. Crealo de nuevo.» |

**{TIPOS ADMITIDOS}** se arma de `FORMAT_ADMITTING_BASE_TYPES`, con el nombre que la interfaz ya
muestra para cada tipo, para que la lista no quede vieja.

**Los textos de formatos se acortaron el 2026-12-18** (ADR-250 §7) para que la mayoría entre en un
renglón de la línea de estado (§11b.8). Se sacó lo que repetía la oración («en la lista», «la
variante», «la pieza») y se mantuvo siempre el porqué, con su dato, y el qué hacer. Los que no se
pueden acortar sin perder explicación usan el segundo renglón.

**Comparación con otros formatos** (`compareFormat`, la misma línea de estado). El titular va en
negrita; {NOMBRE} es el del otro formato y {EJEMPLO}, un texto que los dos reconocen:

| Caso | Texto |
|---|---|
| Igual a otro (rojo, no deja crear) | «**Ya existe un formato igual:** «{NOMBRE}», del catálogo. Para cambiarlo, editá ese.» Si el otro es propio, «tuyo» en lugar de «del catálogo». |
| Comparte textos con uno (ámbar, deja crear) | «**Comparte textos con «{NOMBRE}»,** como {EJEMPLO}. Si se pisan en un documento, elegís en el panel de conflicto.» |
| Comparte textos con varios | «**Comparte textos con «A» y «B»,** como {EJEMPLO} con «A». Si se pisan en un documento, elegís en el panel de conflicto.» Desde cuatro: «A», «B» y 2 más. |
| Comparte textos, sin ejemplo | «**Comparte textos con «{NOMBRE}».** Si se pisan en un documento, elegís en el panel de conflicto.» |

**Importar un archivo** (`FormatsFileIssueCode`, diálogo «No se importó nada», `Components.md`
§13b.4):

| Código | Texto |
|---|---|
| `not_json` | «No se pudo leer el archivo: está dañado o no es un archivo de formatos. Elegí otro archivo.» |
| `wrong_kind` | «El archivo no es de formatos de Anonly. Elegí uno exportado desde «Exportar formatos».» |
| `version_invalid` | «El archivo no dice de qué versión es, así que no se puede leer con seguridad. Exportalo de nuevo desde Anonly.» |
| `version_newer` | «El archivo es de una versión más nueva de Anonly o trae formatos de un país que esta versión no tiene. Actualizá Anonly y volvé a importarlo.» |
| `schema_invalid` | «El archivo está incompleto o se modificó a mano: {UBICACIÓN} no tiene la forma esperada. Exportalo de nuevo desde Anonly.» |
| `type_invalid` | «El tipo «{NOMBRE}» del archivo no se puede crear: {MOTIVO}. Corregilo donde se creó y exportalo de nuevo.» |
| `format_invalid` | «El formato «{NOMBRE}» del archivo tiene un problema: {MOTIVO}. Corregilo donde se creó y exportalo de nuevo.» |
| `format_type_missing` | «El formato «{NOMBRE}» es de un tipo que no viene en el archivo. Exportalo de nuevo junto con su tipo.» |

- **{MOTIVO}**: el issue del archivo dice solo qué elemento falló (`path`), no por qué. La
  interfaz vuelve a validar ese tipo o formato con `validateUserEntityType` o `validateFormat`
  (con el mismo contexto que `validateFormatsFile`) y usa el texto de su primer código de las
  tablas de arriba, en minúscula y sin el «qué hacer», que ya lo dice esta fila.
- **{UBICACIÓN}** dice el elemento en palabras («el tipo 2», «el formato 3»), nunca el `path`
  crudo.
- `id_invalid`, `id_taken` y `optional_nested` no salen del formulario: solo con datos guardados o
  importados dañados. Tienen texto igual, porque todo código que llega a la interfaz lo tiene.

---

### 11b.17 Errores de campo y fondo de los diálogos (decisión del mantenedor, 2026-11-21)

Vale para toda la aplicación, no solo para la detección a medida.

- **Una línea bajo el campo solo si suma** (ADR-250 §4, que reemplaza la regla de 2026-11-21 de
  una línea que siempre dice algo). El contador (`32/40`) aparece cerca del límite, y el error,
  recién después de que el usuario escribió algo que no va (un campo vacío recién abierto no es un
  error). La línea (12 px) usa el espacio que ya hay entre ese bloque y el siguiente, así que
  **nada se mueve** al aparecer o irse. Con un error, la línea va en rojo y el campo se marca con
  borde rojo.
  - Si el error no entra en una línea, **usa un segundo renglón** que ocupa el espacio que ya hay
    entre ese bloque y el siguiente (16 px o más), así que tampoco mueve nada. Sin eso, el «qué
    hacer» del error, que va al final (§11b.16), quedaba cortado. Si no entra en dos renglones, se
    corta con «…» y el texto completo queda en `title` y en `aria-describedby` del campo. Pasada de
    UI de la 1.1, 2026-11-21.
  - La ayuda dice algo que el resto del diálogo no dice: si el diálogo ya muestra cómo queda (la
    escalera de «Cómo se reemplaza» de un tipo), la línea da el contador y qué caracteres se
    admiten, no repite el reemplazo.
  - Esto reemplaza las ranuras vacías de alto fijo bajo los campos; las cajas de estado de alto fijo
    que siempre muestran algo (la del generador, §11b.8) no cambian.
- **Un diálogo desenfoca lo de atrás.** El fondo de todo diálogo modal lleva, además del velo oscuro,
  un desenfoque leve (`backdrop-filter: blur` de unos 3 px). Un diálogo abierto encima de otro
  desenfoca también al de abajo, para que se vea claro cuál está al frente.

### 11b.18 Scroll solo cuando hace falta (pasada de UI de la 1.1, 2026-11-21)

Vale para toda la aplicación.

- **Un diálogo no scrollea por unos pocos píxeles.** Con su contenido de siempre —incluidos los
  tipos propios en el selector y una pieza elegida en el generador—, cada diálogo entra sin scroll
  en una ventana de 1280 × 800. Si sobra poco, se compacta: se juntan avisos que dicen lo mismo, un
  aviso pasa a un lugar que ya existe (el pie, el estado vacío de una caja) o se achica una caja de
  alto fijo. Scrollea lo que es largo de verdad: una lista, la configuración entera.
- **Una caja dentro de un diálogo no tiene scroll propio** si su contenido es corto y de largo
  conocido (el ajuste de una pieza): crece, y si hace falta scrollea el cuerpo del diálogo. Dos
  barras de scroll anidadas para unos píxeles no se usan.
- **La barra de scroll es de la aplicación**: angosta, redondeada, sin flechas, sobre un riel
  transparente. El color sale de `text-secondary` con transparencia, más marcado al pasar el mouse,
  así que acompaña al tema claro y al oscuro (`Components.md` §10.3). En un navegador que no admite
  `::-webkit-scrollbar`, `scrollbar-width: thin` y `scrollbar-color` con los mismos colores.

## 11c. Otros formatos (1.2, ADR-247)

> Reglas de la interfaz de la 1.2. Los textos exactos están en ADR-247 y el detalle de cada
> componente en `Components.md` §13c. Fuente visual: el lienzo «Anonly 1.2 — UI de otros
> formatos», en claro y en oscuro, aprobado por el mantenedor el 2026-12-11.

### 11c.1 Se dice «documento», no «PDF»

Desde la 1.2 la app abre cinco formatos. Donde la 1.1 decía «PDF» por el archivo de entrada, dice
«documento» («Arrastrá un documento acá», «Exportar»). «PDF» queda solo para las salidas que lo
son, y para un archivo que es un PDF.

### 11c.2 Convertir no es un paso más

La espera sigue con cuatro pasos fijos. Convertir un Office o armar las páginas de una imagen es
parte de «Abriendo», que cambia su descripción según el formato. Un Office lleva barra
indeterminada, porque el conversor no avisa por página; una imagen cuenta «página N de M».

### 11c.3 Lo que la app no ve, lo dice

- **El texto del Word que no se ve** va en páginas al final, separadas y marcadas. Se revisa como el
  resto, y el diálogo de exportar pide revisarlo antes de sacar el Word limpio.
- **Los escaneos leídos con el texto del escáner** se avisan en la revisión y al exportar, con sus
  páginas (ADR-245 §7).
- **Una marca de agua o un WordArt en un Word** se avisa en la revisión: Anonly no busca datos ahí.
  El aviso dice qué hacer, porque la app no tiene cómo taparlo (ADR-243 §10.2).
- Todos van en la ranura de avisos del encabezado, la de la 1.1. Con más de uno, la ranura dice
  cuántos y los muestra en un globo: nunca crece.

### 11c.4 Una salida, una fila

El nombre y la salida van en una fila: el campo sin extensión y, pegado, el desplegable con la
extensión y el nombre de la salida. El desplegable lista solo lo que se puede sacar de ese
documento, y cada salida dice en una línea qué cambia, también lo malo: que en el PDF con texto se
copia lo que no se detectó. Viene elegida la del formato que entró, y no se recuerda la última.

- **PDF/A no se ve**: todo PDF sale como PDF/A. Es un detalle técnico que el usuario no sabe
  evaluar, y que no le cuesta nada (ADR-246 §2).
- **La referencia de marcadores** se ofrece con todas las salidas.
- **Una ranura fija** debajo dice lo que conviene saber de la salida elegida, para que el diálogo
  no cambie de alto al cambiar de salida.

### 11c.5 Si el Word limpio no sale, el PDF está a un clic

Cuando el Word limpio no se puede armar o no pasa el control final, el diálogo dice por qué, sin
guardar nada, y el botón principal exporta el PDF de imagen. «Elegir otra salida» vuelve al
formulario. Un Word sin Word limpio desde que se abrió lo muestra deshabilitado, con el motivo.

### 11c.6 Una opción se explica sin la palabra técnica

La casilla de los escaneos que ya traen texto no dice «OCR» ni «capa»: dice qué es ese texto, qué
riesgo tiene y cuánto tarda la alternativa. Viene destildada (ADR-245 §1).

## 11d. Convertir archivos (1.3, ADR-257)

- **Primero el archivo, después el menú.** Nadie tiene que saber el nombre de una herramienta para
  empezar. Se ofrece solo lo que sirve para lo que se cargó.
- **Convertir no anonimiza, y se dice una vez**, en la zona de carga.
- **Lo que el archivo nuevo pierde se dice en el detalle**, antes de convertir: la firma digital o la
  contraseña. Si no pierde nada, no hay aviso.
- **Uno que falla no frena a los demás**, salvo al unir: un PDF incompleto no se entrega. La pantalla
  dice cuál falló y deja quitarlo.
- **Nunca se pisa un archivo** y el original no se toca.
- **De un PDF a otro formato se dice qué pasa y qué conviene revisar.** Si no hay tablas o no hay texto, se dice
  eso y no se guarda un archivo vacío.
- **El cambio se ve sobre la página antes de aplicarlo**, y se deshace. El archivo original no cambia.
- **La zona punteada para agregar archivos** (ADR-258 §10) es la misma señal que la zona de carga: acá se suelta.
  No es una celda de alta de §11b.3.

## 12. Referencias

- `adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md` — la 1.2, §11c
- `adr/ADR-087-La-Herramienta-Tiene-Tres-Momentos-No-Cuatro-Paneles.md` — reescribe §1, §2, §3, §4, §5, §7, §8 y §11
- `00_Project_Vision.md` §8 (layout — describe el layout de 4 paneles retirado por ADR-087 §1)
- `ui/React_Client.md` (UI Contract)
- `ui/Components.md` (catálogo)
- `ADR-011-Grouping-First.md`
- `ADR-012-Replacement-Modes.md`
- `07_Performance_Strategy.md` §3 (virtualización)
