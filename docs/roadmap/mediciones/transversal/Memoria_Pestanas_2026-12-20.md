<!-- CONTEXT: scope=memoria-1.3 | dependencias=adr/ADR-253-Suspension-De-Vistas-Previas.md,adr/ADR-159-La-Retencion-Se-Lee-Del-Heap-No-Del-RSS.md,tests/perf/README.md | audiencia=humanos+IA | fase=1.3 -->

# Memoria de las pestañas de Anonly 1.3

**20 de diciembre de 2026 · Windows · perfil Intermedio · 16.148 MiB de RAM**

Las siete tandas terminaron en 33 min 27 s. Se analizaron 140 archivos sintéticos,
1.840 páginas en total, de las cuales 420 pasaron por OCR. Después de cerrar
los documentos quedaron cero URL de vista previa vivas en las siete tandas.

**Recomendación.** Mantener la suspensión en RAM del [ADR-253](../../../adr/ADR-253-Suspension-De-Vistas-Previas.md).
En esta muestra de hasta 20 pestañas no hizo falta guardar sesiones en disco.
Los picos más altos ocurrieron con OCR. Antes de elegir un límite definitivo,
conviene probar equipos con menos RAM, archivos variados, escaneos con fotos
y exportaciones simultáneas al análisis.

## Cuánto cambió con la suspensión

En 20 PDF densos de cinco páginas, antes de visitar otras pestañas, la suspensión
dejó **7 imágenes en una pestaña** frente a **121 en 20** en el control.
Tras recorrer cinco pestañas y volver a la primera quedaron **4 imágenes en dos
pestañas** frente a **125 en 20**. Para ese recorrido el RSS en reposo fue
634 frente a 707 MiB. El máximo de la tanda bajó de 1.765 a 1.700 MiB.

El control usó el mismo build y los mismos archivos con el dibujo anticipado
y la descarga de Render desactivada mediante el orquestador de prueba. La
comparación mide esas dos decisiones juntas. Hubo una corrida por caso, con
distinta RAM libre inicial. Los 73 MiB de diferencia tras navegar son una
observación puntual. El número de URL tampoco indica cuánto ocupa cada imagen
decodificada.

## Memoria de los procesos de Electron

Valores en MiB. El pico es el máximo de la tanda desde el inicio del muestreo
hasta el cierre. Las otras columnas son lecturas puntuales con 20 documentos
antes de cambiar de pestaña, después de navegar y a los tres segundos del cierre.

| Caso | Páginas | Pico | Sin navegar | Tras navegar | Tras cerrar |
|---|---:|---:|---:|---:|---:|
| PDF denso | 100 | 1.700 | 499 | 634 | 665 |
| PDF denso, control | 100 | 1.765 | 703 | 707 | 726 |
| PDF de densidad variable | 100 | 1.776 | 503 | 596 | 617 |
| PDF largo | 1.020 | 1.754 | 563 | 644 | 673 |
| Word | 100 | 2.219 | 594 | 641 | 650 |
| PNG de 8 megapíxeles | 20 | 2.452 | 1.056 | 1.033 | 1.114 |
| PDF escaneado | 400 | 2.523 | 1.085 | 991 | 1.003 |

Estas lecturas corresponden a los 2,2 segundos posteriores al último análisis
de cada bloque, antes de esperar el reposo.

| Caso | 1 pestaña | 3 | 5 | 10 | 20 |
|---|---:|---:|---:|---:|---:|
| PDF denso | 1.542 | 1.483 | 1.472 | 1.355 | 1.337 |
| PDF denso, control | 1.587 | 1.534 | 1.553 | 1.525 | 1.596 |
| PDF de densidad variable | 1.562 | 1.493 | 1.481 | 1.507 | 1.301 |
| PDF largo | 1.579 | 1.411 | 1.326 | 1.149 | 1.165 |
| Word | 1.610 | 1.358 | 1.344 | 1.251 | 1.288 |
| PNG de 8 megapíxeles | 1.858 | 1.781 | 1.798 | 1.838 | 1.861 |
| PDF escaneado | 1.786 | 1.668 | 1.717 | 1.720 | 1.860 |

El RSS suma las áreas residentes de los procesos de Electron. Puede contar
memoria compartida más de una vez y variar con la descarga del modelo de
detección, las cachés y la recolección de basura. Por eso el RSS puede bajar
al agregar documentos o subir al cerrar. La diferencia entre dos lecturas
de RSS no permite calcular el costo de una pestaña.

## Datos que siguen en la página del editor

El siguiente cuadro separa el heap de JavaScript y los bytes de respaldo de
los buffers de la página principal, en MiB. Se midieron después de solicitar
recolección de basura, con la primera pestaña seleccionada. Quedan fuera
los workers, la GPU y otros recursos nativos.

| Caso | Heap 1 | Heap 20 | Buffers 1 | Buffers 20 | Heap al cerrar | Buffers al cerrar |
|---|---:|---:|---:|---:|---:|---:|
| PDF denso | 11,7 | 22 | 3,2 | 3,3 | 13 | 2,6 |
| PDF denso, control | 11,6 | 22,1 | 3,2 | 4,2 | 12,9 | 2,6 |
| PDF de densidad variable | 11,4 | 18,3 | 2,9 | 3 | 13 | 2,6 |
| PDF largo | 13,7 | 53,9 | 3,8 | 4,7 | 12,9 | 2,6 |
| Word | 11,6 | 21,5 | 3,2 | 4,7 | 13,1 | 2,6 |
| PNG de 8 megapíxeles | 11 | 14,5 | 3,2 | 7,1 | 13,2 | 2,6 |
| PDF escaneado | 12,7 | 28,5 | 8,9 | 51,2 | 13,2 | 2,6 |

Entre 1 y 20 PDF largos el heap creció 40,2 MiB. Con los escaneos el
aumento más marcado fue en los buffers, 42,3 MiB. Estos datos incluyen
más que las entidades. El experimento no separa los grupos, las palabras,
los archivos de entrada y el historial. Liberar las vistas reduce el
trabajo gráfico, pero los datos de cada análisis continúan en RAM.

## Método y alcance

- Se generaron documentos sintéticos con longitudes de texto similares a
  cuatro PDF de referencia. El código no conserva texto ni rutas de los
  originales. Se repitió un archivo por caso, con nombres e identificadores
  independientes. El vocabulario y la variedad de entidades son limitados.
- Los PDF densos y Word tienen cinco páginas de unas 3.582 letras, espacios
  y otros caracteres por página en promedio. El perfil variable tiene cinco
  páginas de 20 a 5.050 caracteres. El largo tiene 51 páginas de unos 1.638
  caracteres en promedio. El escaneado tiene 20 páginas de unos 1.665
  caracteres antes de rasterizar. La imagen tiene 2.380 × 3.368 píxeles y
  unos 1.660 caracteres.
- El script abre Electron por separado en cada caso. La CPU previa fue del
  3 al 6 %. Se muestrea el RSS cada 150 ms y se excluye la generación de los
  archivos. El contador exige pestañas habilitadas en la barra Documentos
  y comprueba las señales de análisis terminado de cada id.
- Con 1 y 20 documentos se esperan 18 segundos adicionales antes de medir
  el reposo. Luego se seleccionan las pestañas 2, 3, 4, 5 y 1 y se esperan
  otros 18 segundos. Las lecturas del heap se toman después del RSS de cada
  fase de reposo y del cierre.
- Se descartaron las pruebas exploratorias que también contaban los dos
  botones del selector de vista. Todos los valores publicados provienen de
  la tanda completa con el contador corregido.

La [guía de ejecución](../../../../tests/perf/README.md#memoria-de-las-pestañas-de-la-13)
explica cómo repetir esta campaña.
