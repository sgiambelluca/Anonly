<!-- CONTEXT: scope=multidocumentos-1.3 | dependencias=adr/ADR-255-Pausa-Del-Analisis.md,tests/perf/README.md | audiencia=humanos+IA | fase=1.3 -->

# Anonly 1.3 · Office, pausa y aislamiento

**22 de diciembre de 2026 · Windows · 16 GB de RAM · CPU Q8 · Electron**

En esta muestra, convertir tres Word con una sola apertura de LibreOffice
ahorró **7,05 s** en la mediana del conjunto. El primero estuvo listo
**224 ms más tarde**. Vale la pena probar lotes cortos de DOCX consecutivos.
La aplicación sigue convirtiendo por turno.

## Qué se midió

La [cola de validación](../../../../tests/perf/README.md#validación-de-multidocumentos)
ejecutó 26 casos sin reintentos. Para repetir la tanda completa en PowerShell
con los recursos del proyecto disponibles se usa el siguiente comando.

```powershell
$env:ANONLY_STRESS_CYCLES = "10"
pnpm test:tab-validation
```

Los datos son sintéticos. Se conservaron las densidades de la
[muestra de referencia](./Memoria_Pestanas_2026-12-20.md) mediante
[perfiles de caracteres por página](../../../../tests/perf/support/tabPdf.ts).
Esta prueba no mide la precisión de NER en expedientes reales.

## Conversión de Word

Tres DOCX distintos de cinco páginas, con objetivos de 360, 3.640, 4.490,
4.700 y 4.720 caracteres por página. Se alternó el orden de los brazos en
tres rondas, con una instancia nueva de Electron por brazo. El reloj va
desde el primer `DOCUMENT_IMPORTED` hasta el primer y el último
`PIPELINE_READY`. Excluye la selección, la primera lectura y el dibujo
posterior. El pico suma los conjuntos de trabajo de los procesos de Electron
muestreados cada 100 ms. Puede contar memoria compartida más de una vez.

| Ronda | Modalidad | Primero (ms) | Total (ms) | Pico (MiB) | Conversión de cada archivo (ms) |
|---|---|---:|---:|---:|---|
| 1 | Turno | 8.419 | 22.546 | 2.299 | 3.466 / 3.480 / 3.418 |
| 1 | Lote | 8.645 | 15.626 | 2.134 | 3.487 / 92 / 101 |
| 2 | Lote | 8.105 | 13.858 | 2.110 | 3.574 / 90 / 103 |
| 2 | Turno | 7.809 | 20.847 | 2.293 | 3.499 / 3.493 / 3.436 |
| 3 | Turno | 7.881 | 20.909 | 2.302 | 3.532 / 3.498 / 3.408 |
| 3 | Lote | 8.105 | 13.846 | 2.064 | 3.546 / 89 / 101 |
| **Mediana** | **Turno** | **7.881** | **20.909** | **2.299** | |
| **Mediana** | **Lote** | **8.105** | **13.858** | **2.110** | |

El lote redujo el tiempo total un 33,7 % y el pico observado en 189 MiB.
Los dos PDF intermedios y sus paquetes limpios ocuparon juntos 38.931 bytes
en espera. Ese subtotal excluye los archivos de entrada y la sobrecarga del
motor. El texto repetido comprime bien. Con imágenes y documentos complejos
la espera puede costar mucho más.

El [ensayo](../../../../tests/perf/tab-office-batch.spec.ts) usa el conversor
real. Solo en el brazo de lote se envía `INIT` al worker con la configuración
para mantener el conversor abierto. El pool ordinario aún no envía ese mensaje.
Se adelantaron las dos conversiones pendientes en serie y se cerró el conversor
antes de procesar el primer PDF. Se verificó que se pidiera `office-host.js`
en las tres conversiones del control y solo en la primera del lote. En ambos
brazos coincidieron los textos de las 15 páginas, incluido el identificador
de cada Word, y la salida Word se mantuvo disponible.

Antes de adoptar el cambio hay que validar archivos heterogéneos, imágenes
incrustadas, documentos protegidos, errores, cancelación, cambios de orden
y la limpieza del estado del conversor entre entradas. Un lote largo puede
demorar mucho el primer resultado. La medición no cubre Excel ni PowerPoint.

## Pausa y aislamiento

El [ensayo de estrés](../../../../tests/perf/tab-stress.spec.ts) repitió
diez veces en una sola ventana la carga de cinco PDF homónimos. Por vuelta
terminaron tres, se canceló uno en espera y otro durante la pausa de NER.
Se reordenaron pendientes y se exportó el primer PDF mientras el segundo
estaba detenido. Se verificaron el orden de inicio y fin, el identificador
en la capa de texto descargada, la ausencia del DNI de prueba y de marcas
de los demás archivos, la independencia de la casilla del DNI y la vuelta
a la primera pestaña. La reanudación completó las cinco páginas en orden.

Al cerrar cada tanda quedaron vacíos la cola y los mapas de documentos y
entradas. Hubo cero URL activas. Tras pedir la recolección de basura al
renderer, ninguna de las referencias débiles a las **50 pestañas, 40
documentos y 40 buffers de entrada** seguía viva al final. Este control
incluye los cancelados durante NER. Los cancelados antes de su turno nunca
llegaron al Core.

| Ciclo | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Pico de Electron (MiB) | 1.783 | 1.539 | 1.563 | 1.574 | 1.561 | 1.562 | 1.566 | 1.575 | 1.586 | 1.534 |
| Electron tras cerrar (MiB) | 1.764 | 1.463 | 1.462 | 1.461 | 1.429 | 1.470 | 1.459 | 1.468 | 1.451 | 1.440 |
| Heap de la página tras GC (MiB) | 12,9 | 13,3 | 13,6 | 13,7 | 13,9 | 13,9 | 14,1 | 14,3 | 14,6 | 14,7 |

El heap de JavaScript subió 1,8 MiB entre el primer cierre y el décimo.
Se movió la lectura de las exportaciones a Node para evitar importar un
lector nuevo en la ventana en cada vuelta. Queda identificar el crecimiento
residual en corridas más largas. Las referencias débiles descartan retención
de los objetos observados, pero no descartan otras fugas, copias o cachés.

Un segundo caso pausó el OCR durante la lectura de un escaneo de seis
páginas. Se recibió una finalización por página y el segundo PDF esperó
su turno. Además pasaron tres repeticiones de los seis escenarios de
[pestañas](../../../../tests/e2e/document-tabs.spec.ts), incluidos errores,
contraseñas, Word y exportación durante la detección.

Los controles pendientes de interfaz se probaron por el adaptador en el
build de pruebas. Falta verificar sus gestos cuando se integren y repetir la
campaña en el mínimo de 8 GB. Las cifras de este equipo no permiten inferir
el pico en esa configuración.
