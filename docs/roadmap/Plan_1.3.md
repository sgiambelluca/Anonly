<!-- CONTEXT: scope=plan-1.3 | dependencias=roadmap/Roadmap_1.x.md,adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,ui/React_Client.md,core/Orchestrator.md | audiencia=humanos+IA | fase=1.3 -->

# Anonly 1.3 · Análisis de varios documentos

**Implementada** · del 19 al 24 de diciembre de 2026

El objetivo es poder revisar el primer documento mientras Anonly analiza
los siguientes. Cada archivo conserva sus propios datos. Una decisión sobre
un nombre o un DNI en una pestaña solo afecta a ese archivo, aunque dos
documentos tengan el mismo nombre o contenido.

## Recorrido acordado

Al soltar tres archivos juntos, Anonly muestra las tres pestañas y, debajo, la
pantalla de análisis habitual. Cuando termina el primero, abre su editor. El
diseño completo está en [ADR-256](../adr/ADR-256-La-Interfaz-De-Varios-Documentos.md).

| Pestaña | Qué ve el usuario | Qué puede hacer |
|---|---|---|
| Informe.pdf | «Sin exportar» | Revisar, editar, deshacer, exportar o cerrar |
| Anexos.pdf | Reloj y avance, por ejemplo «Página 15 de 72» | Pausarlo, cancelarlo o ver la lista. Si el motor aún desconoce el total, se muestra la etapa |
| Contrato.pdf | Reloj y «En espera» | Cambiarlo de lugar, analizarlo primero o quitarlo |

Al terminar Anexos, su pestaña dice «Listo para revisar» y empieza Contrato. El
editor sigue en Informe. El usuario elige cuándo cambiar de pestaña.
La cola avanza aunque todavía no se haya exportado ningún documento.

## Primera implementación

- La selección y el arrastre admiten varios archivos. El botón «Agregar
  documentos» suma archivos al final, también desde un documento individual.
- Un turno comprende la lectura, la conversión si corresponde y el análisis.
  La pausa de la cola deja terminar el archivo en curso. Por separado,
  [la pausa del análisis](../adr/ADR-255-Pausa-Del-Analisis.md) espera entre
  trabajos de OCR, lotes de NER y etapas. Los trabajos ya enviados terminan.
- Los pendientes se reordenan y cada archivo se cancela por separado, desde la
  lista «Documentos» ([ADR-256](../adr/ADR-256-La-Interfaz-De-Varios-Documentos.md) §3).
- Un solo botón «Pausar» detiene el análisis en curso y la cola
  ([ADR-256](../adr/ADR-256-La-Interfaz-De-Varios-Documentos.md) §4).
- Los resultados y las ediciones se conservan en memoria. El cierre de una
  pestaña libera su sesión. Cerrar la última devuelve a la pantalla de carga.
- Si un archivo falla, se indica en su pestaña y continúa la cola. Si el
  primero falla, se abre el primer resultado que se complete correctamente.
  Un documento protegido conserva su turno hasta que se abra o se cierre.
- La configuración general pertenece a la aplicación. En esta primera
  implementación se mantienen fijos los ajustes de lectura de escaneos
  mientras haya pestañas de la cola. El perfil de rendimiento se aplica
  al cerrarlas todas.

El [ADR-252](../adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md)
describe la separación entre la pestaña que recibe los eventos de análisis
y la que está viendo el usuario.

## Memoria de las pestañas

Las pestañas inactivas
[suspenden su vista previa](../adr/ADR-253-Suspension-De-Vistas-Previas.md), en cualquier equipo.
Las pestañas que nunca se abrieron difieren el dibujo. Al volver a una
pestaña suspendida se reutiliza su análisis en RAM. La cola no crea archivos de
sesión.
La [primera campaña de memoria](./mediciones/transversal/Memoria_Pestanas_2026-12-20.md)
cubrió hasta 20 pestañas en el perfil Intermedio. El mayor pico observado
fue de 2.523 MiB con PDF escaneados.
Se puede repetir con [`pnpm test:tab-memory`](../../tests/perf/README.md#memoria-de-las-pestañas-de-la-13); el mantenedor
decidió el 24 de diciembre que no hace falta para publicar.

### Exportación durante otro análisis

El 21 de diciembre de 2026 se probó el caso opcional `overlap` en Windows
con 16 GB y perfil Intermedio. Anonly exportó un PDF de cinco páginas
mientras leía por OCR otro de veinte. La descarga conservó el nombre y
la cantidad de páginas del primero. El segundo terminó sus veinte páginas
y la selección siguió en el primero. Tras cerrar ambos quedaron cero URL vivas.

El mayor RSS sumado observado en toda la prueba fue de 2.306 MiB.
Durante los 382 ms en que coincidieron exportación y OCR se tomaron tres
muestras, con un máximo de 1.591 MiB. Es una sola ejecución y el intervalo
es corto. Sirve para verificar que ambas operaciones coinciden, pero no
para fijar un límite de RAM ni estimar el costo adicional de exportar.

## Verificación

| Caso | Dónde se comprueba |
|---|---|
| Rechazar otra importación en curso y conservar dos sesiones listas | `packages/anonymization-core/src/__tests__/edge.test.ts` |
| Archivos homónimos, lectura diferida, pausa, reordenamiento y cancelación individual | `apps/react-client/src/__tests__/document-queue.test.ts` |
| Bloqueo, edición independiente, cancelación, contraseña, fallo, formato y exportación durante la detección | `tests/e2e/document-tabs.spec.ts` |
| Exportación durante el OCR con medición de la memoria de Electron | `tests/perf/tab-export.spec.ts` (caso `overlap`) |
| Suspensión, vuelta rápida, error de recuperación y límites de vista | `apps/react-client/src/__tests__/document-queue.test.ts` |
| Memoria por cantidad de pestañas, reposo y cierre | `tests/perf/tab-memory.spec.ts` |
| Pausa durante OCR y NER, estrés con homónimos y conversión de Word | [Resultados y reproducción](./mediciones/transversal/Multidocumentos_2026-12-22.md) |
| Regresión de NER contra las 205 detecciones de WASM Q8 anteriores al ensayo WebGPU | [Prueba en Electron](../../tests/e2e/ner-regression.spec.ts) |

## Cierre de multidocumentos

**Estado al 22 de diciembre de 2026.** El núcleo de la cola funciona. Se
puede revisar o exportar un resultado mientras avanza el siguiente. Ya hay
lógica para reordenar, cancelar, suspender vistas y pausar entre turnos o
dentro del análisis. La interfaz aprobada ese día integra los controles
([ADR-256](../adr/ADR-256-La-Interfaz-De-Varios-Documentos.md)).

| Área | Estado y verificación |
|---|---|
| Alcance de la pausa | Implementada en el Core y el adaptador. La interfaz usa `pauseWork(paused)`, que une `pauseAnalysis` y `pauseQueue`. Las dos siguen separadas en el adaptador. |
| Memoria por perfil | Cerrado el 24 de diciembre: la suspensión de las pestañas inactivas queda siempre (ADR-253), sin esperar otra medición. |
| Conversión de Office | El mantenedor eligió el 2026-12-22 convertir el primero solo y el resto en un lote, para poder revisar cuanto antes. Medido: el conjunto termina entre un 18 % y un 61 % antes, sin demorar el primero. Con Word llenos de fotos el lote demora 25 s el segundo, así que lleva un tope por peso, de 5 MB: [ADR-260](../adr/ADR-260-Los-Word-De-La-Cola-Se-Convierten-En-Lote.md). Implementado y probado en la app con LibreOffice: el primero va solo y los tres siguientes lo abren una sola vez. Falta repetir la medición de tiempo y de memoria con la versión final. |
| Cancelar una exportación | Corregido el 2026-12-22: el documento quedaba en `Cancelled`, sin poder exportarse. Ahora vuelve a la etapa que tenía (`Orchestrator.md` §13, caso 9). |
| Posición del texto | Corregida el 2026-12-22: con un renglón escrito en varios pedazos, el tapado podía ir a otro lugar. El error también está en la 1.2.0. El mantenedor decidió ese día que la corrección sale con la 1.3: [ADR-259](../adr/ADR-259-El-Texto-Escrito-Corre-La-Posicion.md). |
| Estrés y aislamiento | Pasaron diez ciclos de cinco homónimos, pausa de OCR y tres repeticiones de los seis casos de pestañas. Queda seguir el crecimiento residual de 1,8 MiB del heap y repetir los gestos con los controles integrados. |

Los idiomas de OCR se mantienen comunes a la cola. Las sesiones siguen en
RAM. La prueba de liberación anticipada del detector no mostró una reducción
sostenida del pico en Windows. Se conserva la liberación al entrar en OCR.

El trabajo siguiente es la [selección automática de CPU o GPU](./Plan_Deteccion.md).
Después se mejora la detección con ambos motores y por último se evalúa
si hace falta ajustar o cambiar el modelo. El [roadmap §6](./Roadmap_1.x.md#6-13--varios-documentos)
ubica la mejora de la detección en la 1.3.2; la elección del motor quedó sin versión.

## Convertir archivos

La 1.3 suma una pantalla para pasar archivos de un formato a otro sin
anonimizarlos. El diseño, el orden de los pasos y lo que falta para PDF a Word
están en [ADR-257](../adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md).
Todos los pasos están implementados y probados en la aplicación.

Límites conocidos del paso 2:

- En un escaneo no se reconocen la negrita, la cursiva ni la tipografía.
- Un membrete a dos columnas sale con sus renglones uno debajo del otro.
- Falta abrir los resultados en Word y en Excel de Microsoft.

Velocidad y memoria. **La optimización de la 1.3 se cerró el 24 de diciembre**, por decisión del mantenedor. Las mejoras que
quedaron sin hacer (M1 a M6 y A1 a A3 de las
[propuestas](./rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md)) van en versiones siguientes.

- **Un escaneo largo ya entra en memoria.** Pasar a Word unas 100 hojas escaneadas llegaba a unos 4 GB y ahora queda cerca
  de 2,4. Confirmado el 24 de diciembre en una Mac de 8 GB: un documento de 97 hojas leídas quedó por debajo de 2 GB.
- **Tarda menos de la mitad.** Qué se cambió, cuánto gana cada cosa y qué se probó y no quedó está en el
  [informe del conversor](./mediciones/transversal/Conversor_2026-12-23.md).
- **El mantenedor aprobó los nueve ADR de la campaña** el 24 de diciembre, con la
  anonimización ya medida contra la 1.2: [261](../adr/ADR-261-Los-Lienzos-Se-Sueltan-Apenas-Se-Usan.md),
  [262](../adr/ADR-262-El-OCR-Usa-La-Compilacion-Mas-Nueva-De-Tesseract.md),
  [263](../adr/ADR-263-El-Plazo-Del-Conversor-Se-Renueva-Mientras-Avanza.md),
  [264](../adr/ADR-264-El-OCR-Lee-Una-Segunda-Vez-Solo-La-Tinta-Que-Falto.md),
  [265](../adr/ADR-265-Una-Hoja-Dudosa-No-Se-Lee-Entera-En-Los-Cuatro-Angulos.md),
  [266](../adr/ADR-266-La-Hoja-Siguiente-Se-Prepara-En-Todos-Los-Perfiles.md),
  [267](../adr/ADR-267-Un-Escaneo-Abierto-Se-Lee-Una-Sola-Vez.md),
  [268](../adr/ADR-268-Una-Foto-No-Se-Gira-Al-Convertir.md) y
  [269](../adr/ADR-269-Un-Al-Reves-Dudoso-Se-Lee-Primero-Derecho.md). También la enmienda del mismo día a
  [ADR-190](../adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md).
- **Un escaneo con un sello o una marca encima se lee con OCR**
  ([ADR-270](../adr/ADR-270-Un-Escaneo-Con-Un-Sello-Se-Lee-Con-OCR.md), aceptado e implementado el 24 de diciembre). Al
  anonimizar, la foto quedaba sin leer y sin aviso. Se encontró al
  [comparar la anonimización con la 1.2](./mediciones/transversal/Anonimizacion_1.3_Contra_1.2_2026-12-24.md).
- **Una página girada con texto se anonimiza** ([ADR-271](../adr/ADR-271-Una-Pagina-Girada-Con-Texto-Se-Anonimiza.md)). Antes, una sola
  hacía rechazar el documento entero.
- **La confianza del OCR**, comprobada el 23 de diciembre con 50 hojas de texto conocido, degradadas a cinco calidades. La
  confianza media de una hoja sigue a las palabras acertadas (correlación de 0,95): con 0,9 o más acierta el 97 %; entre
  0,8 y 0,85, el 85 %; entre 0,7 y 0,75, el 68 %; por debajo de 0,6, menos del 45 %. El corte de 0,8 queda
  (`Convert_Engine.md` §6.10).

El 22 de diciembre se sumaron más acciones después de recorrer iLovePDF:
comparar dos PDF, limpiar datos ocultos, extraer imágenes, pasar a Markdown y a
PowerPoint, reparar, actualizar formatos viejos y el clic derecho de Windows. El
alcance y el orden vigente están en
[ADR-258](../adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md).
Todo entra en la 1.3, también «Completar y firmar» y PDF a PowerPoint.

**Los pasos 3 a 8 quedaron especificados el 23 de diciembre** (ADR-258 §11 y §12). Orden de trabajo de la lógica, de a una
tanda por vez; las pantallas van en paralelo, en la sesión principal:

| Tanda | Qué incluye | Especificación | Estado |
|---|---|---|---|
| A | Páginas: ordenar, separar, recortar, numerar, marca de agua, contraseña, imágenes | `Convert_Engine.md` §6.11 | Hecha |
| B | Limpiar, extraer imágenes, hoja y margen de una imagen, ancho de Excel | §6.11 a §6.13 | Hecha |
| C | `@anonly/pdf-text`, buscable, comprimir, PDF/A, reparar | `PDF_Text.md`, §6.14 a §6.17 | Hecha |
| D | Formatos viejos | §6.20 | Hecha |
| E | Completar y firmar | §6.18 | Hecha |
| F | Comparar | §6.19, `OOXML.md` §6.9 | Hecha |
| G | PDF a PowerPoint | `OOXML.md` §6.9.5 | Hecha |
| H | Clic derecho en Windows | ADR-258 §12 | Hecha; falta verla en un Windows con el instalador puesto |
| I | Editar un PDF, y más opciones al numerar, marcar y separar | [ADR-272](../adr/ADR-272-Editar-Un-PDF-Y-Mas-Opciones-De-Pagina.md), §6.11 y §6.18 | Hecha |

Comprobado en la aplicación: nuestro LibreOffice escribe `.docx`, `.xlsx` y `.pptx` y conserva el texto (tanda D).

Probado en macOS el 23 de diciembre, con la app empaquetada en una MacBook Air M1 de 8 GB: pasan 138 de las 140 pruebas
de punta a punta y las otras dos se saltean ahí. En el camino se corrigieron el panel de entidades, que había dejado de ser
un `aside` para los lectores de pantalla, y deshacer en «Convertir archivos», que en Mac no respondía a `⌘Z`.

El PDF/A del conversor tiene su propia prueba con veraPDF, `tests/pdfa/convert-pdfa.test.ts`, que corre con
`pnpm test:pdfa` y en CI. Pasó con el validador el 24 de diciembre.

Falta antes de publicar: abrir los resultados en Word, Excel y PowerPoint de
Microsoft, y probar el clic derecho con el instalador puesto (tanda H).

## Pendiente de investigación

Evaluar en una campaña posterior la reconstrucción de texto buscable en
escaneos con capa invisible. Usar una muestra más amplia y variada,
con colas largas, documentos de distintos tamaños y calidad de imagen,
y exportaciones mientras se procesan otros archivos. Publicar únicamente resultados agregados.

Comparar la salida actual de solo imagen con OCR sobre los píxeles finales
ya anonimizados. Nunca reutilizar la capa de origen. Comprobar el texto
extraíble, la búsqueda y el copiado, incluidos datos tapados y datos que
solo existían en la capa oculta. Medir filtraciones, legibilidad, errores
de reconocimiento, tiempo y pico de memoria. Ante una duda de validación
conservar la página como imagen. La decisión de habilitarlo queda pendiente.
