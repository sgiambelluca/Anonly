<!-- CONTEXT: scope=plan-deteccion | dependencias=roadmap/Roadmap_1.x.md,roadmap/Plan_1.3.md,core/NER_Engine.md,adr/ADR-094-Lo-Que-El-Detector-Duda-No-Se-Tira-En-Silencio.md,adr/ADR-095-La-Regla-De-Matcheo-Es-La-Metrica.md | audiencia=humanos+IA | fase=planificación -->

# Detección local después de multidocumentos

**Prioridades acordadas el 22 de diciembre de 2026.** El [roadmap §6](./Roadmap_1.x.md#6-13--varios-documentos)
fija el orden. Las propuestas técnicas de este plan quedan sujetas a pruebas.
La etapa 3 es la 1.3.2. Las etapas 2 y 4 no tienen versión: el 25 de diciembre
el mantenedor dejó la elección entre CPU y GPU para después de la 1.3.2.

| Orden | Trabajo | Resultado que permite avanzar |
|---|---|---|
| 1 | [Cerrar multidocumentos](./Plan_1.3.md#cierre-de-multidocumentos) | Controles integrados, alcance de la pausa definido, decisiones de memoria y Office respaldadas por mediciones y pruebas finales de aislamiento. |
| 2 | Selección automática de CPU o GPU | Elección local comprobable, estable durante el análisis, con recuperación ante fallos y una comparación reproducible entre motores. |
| 3 | Mejorar el procesamiento compartido | Medir qué errores se corrigen con los pesos actuales y qué errores persisten. Evaluar cada cambio en ambos motores. |
| 4 | Evaluar el modelo | Comparar alternativas y, si aporta una ventaja, ajustar un modelo propio con ejemplos etiquetados. |

## Prioridad transversal · Determinismo

El mismo archivo, con la misma versión, configuración y decisiones de revisión,
debería ofrecer las mismas entidades y proteger las mismas palabras en distintos
equipos. Cambiar de pestaña, el orden de la cola o el estado de la caché no
debería cambiar ese resultado. Hay tres preguntas distintas.

| Pregunta | Prueba propuesta | Qué registrar |
|---|---|---|
| ¿El mismo motor repite el resultado? | Repetir con arranque en frío y en caliente, distintos hilos, documento solo y en colas reordenadas. Incluir cancelación del vecino y restauración de la vista. | Diferencias entre repeticiones. Objetivo de cero cambios observables con entradas idénticas en el mismo entorno. |
| ¿CPU y GPU llegan al mismo resultado? | Reproducir la misma entrada del detector en ambos motores y luego repetir el flujo completo, incluido OCR. | Apariciones exclusivas, divisiones, fusiones, cambios de tipo, cambios de grupo y palabras que dejan de estar protegidas en cada dirección. |
| ¿Ambos aciertan? | Comparar por separado contra documentos anotados sin consultar las predicciones. Incluir páginas sin entidades y buscar omisiones comunes. | Precisión, exhaustividad, rangos incompletos y datos sensibles que permanecen visibles o se pueden extraer. |

### Cómo localizar una diferencia

1. **Entrada.** Comparar texto, palabras, geometría, rotación y orden de lectura.
   Si difieren, investigar primero la importación o el OCR. Para aislar NER,
   pasar los mismos datos en memoria a los dos motores.
2. **Detección.** Alinear por documento, página, rango de palabras, tipo y
   valor. Conservar duplicados y fragmentos. Comparar cajas con la misma
   precisión y registrar por separado las diferencias de confianza que
   cambian una decisión. Ignorar identificadores aleatorios y orden de llegada.
3. **Agrupación.** Comparar miembros de cada grupo, categoría, estado activo,
   sugerencias, conflictos y palabras cubiertas. Probar con todas las categorías
   habilitadas y con solo personas. Un apellido marcado como organización
   puede quedar expuesto cuando se desactiva esa categoría.
4. **Exportación.** Aplicar las mismas ediciones y comprobar la protección
   visible y el texto recuperable mediante búsqueda, extracción y copiado.
   Incluir PDF de imagen, PDF con texto y Word cuando corresponda. Comparar
   lo que se puede leer aunque los archivos tengan metadatos distintos.

La [prueba de regresión previa a WebGPU](../../tests/e2e/ner-regression.spec.ts)
conserva 205 apariciones de WASM Q8 en 61 páginas sintéticas. Usarla para
detectar cambios de comportamiento. Construir además una referencia anotada,
con documentos de distintas fuentes, densidades y calidad de escaneo.
Separar las plantillas repetidas entre desarrollo y evaluación, e informar
resultados por documento, categoría y formato. Mantener los datos reales en
el equipo y registrar únicamente agregados.

**Criterio propuesto para activar GPU automáticamente.** Investigar toda
diferencia que deje expuesto un dato sensible confirmado. Si el candidato
introduce una omisión de ese tipo en las pruebas de aceptación, mantener CPU
en esa configuración hasta resolverla. También investigar las omisiones
comunes. Fijar los demás márgenes de calidad y rendimiento con una muestra
representativa antes de evaluar la versión candidata. No asumir equivalencia
porque dos corridas arrojen la misma cantidad de entidades.

## 2. Completar la selección de motor

La distribución actual usa CPU con WASM Q8. El ensayo de WebGPU FP16 vive
en el worktree experimental. Son dos representaciones numéricas del mismo
modelo base. Pueden cambiar las puntuaciones y los límites de las entidades.

En el ensayo local de cuatro PDF y 81 páginas, FP16 redujo el tiempo medio
del detector de 44,38 a 10,44 segundos. Coincidieron 559 apariciones sobre
589 de CPU y 594 de GPU. En una revisión exploratoria de 121 menciones ambos
acertaron 86 exactamente, con 84 aciertos comunes. La muestra se eligió
después de ver los resultados. En otra prueba sintética de 61 páginas, el
pico de RSS sumado de Electron pasó de 1.629 a 3.486 MiB. Falta validar más
equipos. Esos datos no fijan los límites de publicación.

### Diseño que se propone probar

- Conservar CPU Q8 como opción predeterminada mientras se valida FP16.
  Mantener la selección del motor separada del perfil de rendimiento.
  Hoy [Automático](../../apps/react-client/src/core-adapter/settingsToEngineConfig.ts)
  considera RAM y procesadores lógicos.
- Examinar el adaptador que realmente obtiene la aplicación, compatibilidad
  FP16, memoria disponible y disponibilidad local de los pesos verificados.
  Priorizar las GPU dedicadas compatibles. Probar también equipos con GPU
  integrada, híbridos y el mínimo de 8 GB.
- Ensayar una prueba breve y local con datos sintéticos. Medir primera
  página lista, primer documento editable, cola completa, memoria y respuesta
  durante la revisión. Si se guarda la decisión, invalidarla al cambiar
  modelo, motor, adaptador o controlador. Evitar elegir de nuevo por pequeñas
  variaciones de tiempo entre documentos.
- Compartir tokenizador, vocabulario, etiquetas, configuración de inferencia
  y reglas de decisión. Versionar los archivos y comprobar su integridad.
  Evaluar el tamaño del instalador y el uso sin conexión de ambas variantes.
- Si la GPU no está disponible, se pierde el dispositivo o falla una inferencia,
  liberar sus recursos, descartar los resultados parciales de esa pasada y
  repetir la detección del documento afectado en CPU con el texto ya extraído.
  Comprobar cancelación, eventos tardíos y ausencia de duplicados. Conservar
  las ediciones y exportaciones de las otras pestañas.

El selector puede quedar implementado en pruebas mientras se corrigen
diferencias. Su activación general depende de los resultados de calidad.

## 3. Mejorar la detección con los modelos actuales

En este plan, *harness* abarca la preparación del texto, la ejecución del
modelo y la interpretación de sus resultados. Mantener un solo camino de
procesamiento para ambos motores. El arnés de pruebas mide ese camino.

### Prioridad de calidad · Menos falsos positivos con «?»

Medir primero qué llega a la persona que revisa el documento. El signo
`?` identifica un **grupo** con `needsReview`, inicialmente desactivado.
Una propuesta válida tampoco protege el dato hasta que se acepta. Contar
solo las predicciones crudas de NER omitiría el efecto del agrupado.

1. Etiquetar las filas como válidas, ruido, categoría equivocada, límites
   incorrectos o insuficiente contexto. Registrar también los datos que
   faltaron por completo. Separar personas, organizaciones y direcciones,
   texto nativo y OCR, y comparar el mismo documento en CPU Q8 y GPU FP16.
2. Tomar como referencia la versión CPU anterior al cambio de motor. Informar
   **filas inútiles por 100 páginas**, porcentaje de propuestas correctas y
   documentos con más ruido. Contar cada grupo una sola vez por archivo.
   Aparte, contar cada aparición sensible, si se propone, si se protege
   de entrada y qué palabras se pueden recuperar de la exportación.
3. Priorizar casos negativos frecuentes como títulos sueltos, dependencias
   genéricas, fórmulas de cortesía, restos de OCR y cortes de línea.
   Contrastar pares difíciles como «Firma del director» y «Firma del
   director Juan Paz», o «de la ciudad» y «Ciudad de la Paz 123».
   Probar primero contexto local y concordancia dentro del mismo archivo.
   Una repetición en un encabezado tampoco confirma por sí sola un nombre.
4. Aceptar una regla si baja la carga inútil sobre la muestra reservada
   sin perder cobertura de datos sensibles ni aumentar falsos positivos
   activados. Revisar cada dato válido que deje de sugerirse, incluidas
   diferencias entre motores y casos de apellidos poco comunes. Subir el
   umbral general, ocultar filas o activarlas en bloque puede mejorar un
   contador mientras empeora la protección.

Los ajustes se calibran con un conjunto de desarrollo. Para la evaluación
final separar expedientes y familias de plantillas enteros, incluso cuando
solo cambian los nombres. Empezar con ejemplos sintéticos y una muestra
pequeña y diversa de documentos autorizados, con nombres, cargos, sellos,
tablas y escaneos de distinta calidad. Ampliar por errores y por categorías
con poca representación. Conservar fuera del repositorio los documentos y
las etiquetas sensibles. Publicar solo métricas agregadas y casos ficticios.

### Primera tanda · Nombres y contexto

| Oportunidad | Ensayo | Control de errores |
|---|---|---|
| Firmas y campos de nombre | Reconstruir nombres con apellido primero, mayúsculas, comas y saltos de línea a partir de la posición del campo. | Separar el cargo, la fecha y al firmante de la columna vecina. Probar apellidos compuestos. |
| Tratamientos profesionales | Usar títulos y abreviaturas como indicios de dónde empieza un nombre. | Excluir el título del nombre y distinguir personas de hospitales o calles que llevan un nombre propio. |
| Consistencia dentro del documento | Contrastar menciones abreviadas, iniciales y apellidos con nombres completos ya confirmados en ese archivo. | Ante homónimos, sugerir revisión. Respetar correcciones y eliminaciones manuales. Descartar el índice al cerrar la sesión. |
| Corrección de categorías | Combinar contexto, posición y repetición cuando un apellido se clasifica como institución o lugar. | Probar las categorías por separado y conservar los fragmentos que queden fuera del rango ganador. |
| Encabezados y pies repetidos | Buscar campos que conservan posición y función entre páginas. Verificar cada aparición contra su texto local. | Alternar encabezados con nombres distintos y controlar números de página, sellos y fórmulas genéricas. |

### Segunda tanda · Texto, límites y lectura

| Oportunidad | Ensayo | Control de errores |
|---|---|---|
| Fragmentos solapados | Sobre el [corte por tokens](../adr/ADR-098-El-Lote-Se-Corta-En-Tokens-No-En-Palabras.md), dar contexto a ambos lados del corte y reconciliar resultados por posición original. | Desplazar un nombre a través del límite. Evitar duplicados, cruces de columna y saltos entre textos con otra rotación. Medir inferencias adicionales. |
| Mayúsculas, iniciales y OCR | Comparar la normalización actual con variantes para guiones de fin de línea, espacios espurios, diacríticos y confusiones de caracteres. | Mantener un mapa reversible a las palabras y cajas originales. Verificar que se cubra cada fragmento. |
| Orden de lectura | Evaluar por separado tablas, formularios, dos columnas, notas marginales y firmas próximas. | No asociar el apellido de una fila con el nombre de otra. Comparar PDF nativo y su copia escaneada. |
| Direcciones y entidades partidas | Revisar alturas, pisos, departamentos, intersecciones y localidades próximas a un nombre institucional. | Conservar la [extensión de altura existente](../adr/ADR-212-La-Direccion-Incluye-La-Altura-Que-La-Sigue.md). Medir números o fechas absorbidos por error. |

### Tercera tanda · Confianza y decisiones compartidas

- **Calibrar la confianza.** Hoy el umbral general es 0,70. Entre 0,50 y
  0,70 hay [condiciones para sugerir una detección desactivada](../adr/ADR-094-Lo-Que-El-Detector-Duda-No-Se-Tira-En-Silencio.md).
  Medir qué casos se pierden, en especial apellidos primero, y cuántas
  sugerencias innecesarias recibiría el usuario. Probar reglas comunes por
  tipo y contexto antes de modificar el umbral global.
- **Resolver desacuerdos de manera estable.** Probar una segunda lectura de
  fragmentos dudosos con más contexto. Definir desempates por evidencia y
  posición. Verificar que invertir el orden de llegada de Regex y NER conserve
  las marcas. Revisar [conflictos con cobertura adicional](../adr/ADR-214-La-Que-Pierde-Un-Conflicto-No-Se-Descarta-Si-Cubre-Mas-Texto.md).
- **Probar una verificación común en CPU.** Para puntuaciones cercanas al
  umbral o límites de nombre dudosos, ensayar la misma comprobación Q8 en
  ambos modos. Medir cuántas diferencias resuelve, cuánto tarda y el pico
  de memoria al cargar el segundo formato. Incluir casos que un motor omite
  por completo, ya que mirar solo sus puntuaciones no los recuperaría.
  Mantener CPU como vía reproducible si se exige la misma ejecución en
  dos equipos. Aun así hay que verificar también la entrada del OCR.
- **Separar causas.** Contar en qué etapa se perdió cada dato, desde el texto
  extraído hasta el archivo exportado. Probar cada mejora por separado y
  después en conjunto sobre CPU y GPU. Medir omisiones, falsos positivos,
  carga de revisión, diferencias entre motores, latencia y memoria.

Pasar a la etapa 4 cuando haya una lista de errores persistentes atribuibles
al modelo y se haya medido el beneficio de las reglas comunes.

## 4. Evaluar alternativas y ajuste fino

El **ajuste fino** (*fine-tuning*) consiste en seguir entrenando un modelo
existente con ejemplos etiquetados para una tarea concreta. Por ejemplo,
en una firma sintética se señala qué palabras son el nombre completo y
cuáles forman el cargo. El entrenamiento modifica los pesos del modelo.
Una regla que usa la posición de esa firma en la página pertenece a la etapa 3.

1. Comparar el modelo actual mejorado con alternativas para español y
   documentos jurídicos, administrativos y profesionales argentinos. Revisar
   licencia, tamaño, ejecución local y compatibilidad con los dos motores.
2. Si persisten errores sistemáticos, preparar ejemplos autorizados y
   anotados, incluidos ejemplos negativos. Mantener fuentes y plantillas
   separadas entre entrenamiento, validación y prueba final. Las correcciones
   de usuarios y los archivos de prueba no se incorporan automáticamente.
3. Ajustar un modelo base común y derivar de él las variantes de CPU y GPU.
   Volver a evaluar tras cada conversión. Comparar con la mejor versión de
   la etapa 3, incluyendo las palabras protegidas en la exportación.
4. Adoptar el candidato solo si las mejoras compensan su costo, conserva
   la estabilidad entre motores y permite volver a la versión anterior.
