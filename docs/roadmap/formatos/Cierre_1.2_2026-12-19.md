<!-- CONTEXT: scope=cierre de formatos 1.2 | dependencias=roadmap/Plan_1.2.md,tests/e2e/README.md,tests/perf/README.md | audiencia=humanos+IA | fase=frente 8 -->

# Pruebas de cierre de la 1.2 en Windows

## Alcance y muestra

Banco Windows nativo del 19 de diciembre de 2026, i5-12400 de 12 hilos,
15,8 GiB de RAM, Node 22.23.2, pnpm 9.12 y Electron 44.11.5. El shell
abre el renderer compilado con `VITE_E2E=1` por `app://`. Las pruebas
usan el conversor LibreOffice WASM de la app y los modelos locales.

El mantenedor eligió cuatro PDF reales y Office sintético. Los PDF entran
por `ANONLY_REAL_DOC_1` a `ANONLY_REAL_DOC_4`. Para estimar la densidad
se unieron con un espacio los fragmentos de texto que devuelve PDF.js por
página, se normalizaron los espacios y se contaron los caracteres con
espacios y las palabras separadas por espacios. El escaneo sin capa cuenta
como cero en este recuento, previo al OCR.

| Caso | Páginas | Caracteres | Palabras | Máximo de caracteres por página | Máximo de palabras por página |
|---|---:|---:|---:|---:|---:|
| 1 | 5 | 10.347 | 1.583 | 5.054 | 778 |
| 2 | 5 | 17.888 | 2.695 | 4.752 | 745 |
| 3 | 51 | 83.747 | 14.312 | 1.833 | 380 |
| 4 | 20 | 0 | 0 | 0 | 0 |

Los Word densos usan 5.000 caracteres por bloque, con vocabulario inventado
y un salto de página entre bloques. El Word ilustrado incluye 100 JPEG
distintos de 900 × 600 con ruido pseudoaleatorio. Es una carga de imágenes
poco compresibles. La conversión de Office y la fidelidad de sus salidas
solo se probaron con archivos sintéticos. El contraste real mide el camino
de PDF nativo y de OCR. El equipo de 8 GB no se ensayó directamente.

## Qué se verificó en las descargas

- JPEG, PNG, TIFF de tres páginas, AVIF, GIF, BMP y WebP pasan por la
  detección y salen como PDF de imagen. Se comprueba el número de páginas,
  la ausencia de texto copiable y el nivel PDF/A-2B declarado.
- Word, Excel y PowerPoint se convierten y salen como PDF con texto.
  Se verifica el nivel PDF/A-2U declarado y se lee la capa con PDF.js.
  El Word limpio se descomprime y se busca el DNI en sus partes, incluso
  si se repartió entre etiquetas. Otro Word pide la contraseña, rechaza
  una equivocada y abre con la correcta.
- Un OCR independiente lee cada página del PDF final. Debe seguir leyendo
  «Registro» y no recuperar los ocho dígitos del DNI detectado. La prueba
  de formatos propios comprueba también la lectura de su valor original.
- El gate independiente de veraPDF 1.30.4 aceptó las seis exportaciones
  en sus niveles 2B y 2U, con y sin hoja de referencia, y rechazó el
  control sin PDF/A. Se amplió el plazo de Vitest para los tres arranques
  de Java después de que el primer intento tardara 5,1 s.

## Regresiones de las pruebas de interfaz

La barra de entidades y la búsqueda tienen un botón «Agregar». Se acotó la
selección al botón que agrega la búsqueda en seis archivos. Para el anclaje
del visor se comprueba que la primera página haya quedado fuera de la vista
antes de hacer aparecer el aviso de 72 px. A tamaño real las cuatro páginas
apaisadas podían caber casi enteras en la ventana. Se conservó la tolerancia
original al comprobar la posición de la tercera página.

## Importación y memoria

`tests/perf/converted-memory.spec.ts` abre cada caso en un proceso nuevo,
en Intermedio, una vez por archivo. Muestrea cada 150 ms y suma el conjunto
de trabajo de los procesos de Electron. M2 cubre desde la importación hasta
el fin del análisis. El pico posterior se informa aparte (ADR-146 §7ter).
Las columnas de conversión y alineación son el máximo de la aplicación
durante cada trabajo. Están incluidas en M2. Todas las cifras de memoria
están en MB decimales redondeados. El guion indica que no hubo ese trabajo.

| Entrada | Páginas | Segundos | Conversión | Alineación | M2 | Posterior |
|---|---:|---:|---:|---:|---:|---:|
| Word, 50.000 caracteres | 10 | 14,52 | 1.165 | 1.108 | 2.125 | 1.269 |
| Excel | 1 | 4,91 | 1.032 | — | 1.905 | 1.985 |
| PowerPoint | 1 | 5,10 | 1.045 | — | 1.938 | 2.007 |
| PDF real 1 | 5 | 7,52 | — | — | 1.679 | 1.388 |
| PDF real 2 | 5 | 10,28 | — | — | 1.689 | 1.499 |
| PDF real 3 | 51 | 25,77 | — | — | 1.679 | 1.422 |
| PDF real 4 | 20 | 46,10 | — | — | 2.159 | 1.969 |
| Word, 100 JPEG, 26,36 MB de entrada | 100 | 122,95 | 1.717 | 1.927 | 2.256 | 1.923 |
| Word, 4.000.000 de caracteres | 800 | 759,22 | 1.127 | 1.003 | 1.754 | 1.375 |

En Excel y PowerPoint el máximo global llegó después del análisis. Los
PDF 1 y 2 activaron también el OCR. El tercero solo requirió lectura
nativa. Los tres Word llegaron a la alineación y conservaron la opción
de Word limpio.

### Límite del Word limpio

En los tres casos se mantuvo el cierre de LibreOffice antes de alinear
(`docxCloseWorkerChars = 0`). Los 4.000.000 de caracteres se procesaron
por debajo de los 3.000 MB de ADR-243 §11. Se conserva `docxMaxChars`.
No se activó el caso de reserva de 3.000.000. El Word ilustrado también
quedó por debajo del techo. Esta prueba mide la importación y la
disponibilidad de la salida editable. La descarga y su contenido se
verificaron con el Word pequeño de la suite E2E.

En el documento de 800 páginas la conversión duró 9,73 s, la lectura del
PDF intermedio 6,63 s y la alineación 2,42 s. Hubo 2.400 trabajos de NER
y el máximo cayó durante el primero. En el Word de 10 páginas el pico
también cayó durante el primer trabajo de NER. No se puede extrapolar
una curva de memoria por página a partir de estas corridas. Los bloques
repetidos se comprimen mucho y el paquete de 800 páginas pesa solo 20 KB.
Tampoco se probó un único Word que combine ambos extremos de texto e imágenes.

## Imágenes de 50 megapíxeles

En el tope de ADR-239, el PNG sintético de 5.000 × 10.000 píxeles se
importó tres veces. El mayor consumo llegó después de terminar el análisis,
durante los trabajos de vista previa. Las columnas de memoria están en MB
decimales. Este caso tiene tres corridas independientes en frío.

| Corrida | Segundos | Conversión | M2 | Posterior |
|---|---:|---:|---:|---:|
| 1 | 8,28 | 1.063 | 2.827 | 4.029 |
| 2 | 8,06 | 1.011 | 2.842 | 3.893 |
| 3 | 7,02 | 913 | 2.827 | 3.876 |

**Pendiente en hardware de 8 GB.** Con los assets locales y el build de
pruebas, se reproduce desde la raíz con el comando siguiente.

```sh
pnpm exec playwright test --config=playwright.perf.config.ts tests/perf/converted-memory.spec.ts --grep png-50mp --repeat-each=3
```

Cada línea de resumen informa la memoria física, la conversión, M2 y el
pico posterior. Registrar las tres líneas. El archivo de la serie de RSS
se reemplaza en cada repetición.

## Controles del frente 8

- La suite de Electron tenía 94 casos, incluido el optativo T-5. La primera
  tanda dejó 80 aprobados, 13 fallidos y T-5 sin ejecutar. Se repitieron los
  ocho archivos afectados, con 39 de 39 aprobados. También pasó T-5 con
  `ANONLY_T5_E2E=1`. Los 15 casos nuevos de Office, imágenes y escaneos
  pasaron juntos. En total se comprobaron 109 casos distintos en tandas.
  Se ejercitó la creación de un tipo y formato propios y la edición manual.
- Los escaneos con capa se probaron con ambas posiciones de la opción
  de lectura de imagen. Por defecto, el diálogo avisa y la página sale
  sin texto copiable. Con la opción activa se exporta texto del OCR.
  Ninguna de las dos salidas contiene la cadena de control de la capa falsa.
- Verificación de exportaciones con OCR independiente, 23 de 23 y cero
  omitidas. VeraPDF aprobó los dos niveles y su control negativo.
- Rendimiento con los umbrales activos, 4 de 4. Diez páginas de texto
  tardaron 1,83 s frente a un límite de 8 s y diez escaneadas 6,04 s
  frente a 60 s. La página 1 ya estaba lista al entrar al visor.
- Estrés, 3 de 3. Al pasar de 50 a 200 páginas el cociente de M2 fue
  1,002 en frío y 0,977 en caliente (máximo 3). El de tiempo fue 3,47 y
  3,23 (máximo 8). Se detectaron los datos de las páginas de control.
- Retención, 3 de 3. Diez ciclos por caso, sin crecimiento de workers ni
  del heap por encima del umbral de ADR-185. Tras el descanso largo
  quedaron cero workers. En los escaneos encadenados el
  RSS en reposo subió 10,7 ± 4,8 MB por ciclo entre los ciclos 2 y 10.
  El RSS es diagnóstico y no permite por sí solo concluir que hay una fuga.
  Conviene seguir su evolución en la campaña de varios documentos.
- ESLint, TypeScript, Vitest, contratos y formato pasaron. Vitest registró
  5.608 aprobadas, una falla esperada y 77 omitidas. Se repitieron los
  430 contratos. Cobertura de líneas global de 96,65 %, del Convert Engine
  de 93,43 % y de OOXML de 96,98 %. Los 55 nombres del §14 del conversor y
  los 44 de OOXML se cotejaron con las pruebas.
- La auditoría de dependencias pasó el criterio del proyecto. Informó seis
  avisos moderados en minimatch, glob y semver, sin avisos altos o críticos
  pendientes. Las licencias del conversor están en el aviso de terceros.
  La detección de accesos directos de Google se comprobó con JSON sintético.

### Perfiles de referencia de ADR-192

Tres repeticiones de `tests/perf/memory.spec.ts` por perfil. En cada
repetición se mide la primera apertura y la segunda en la misma instancia.
La línea de base se estabilizó antes de todas las aperturas en caliente.
Cifras en MB decimales, con el pico posterior separado de M2.

| Perfil | M2 en frío | M2 en caliente | Posterior en frío | Posterior en caliente | Techo de M2 |
|---|---|---|---|---|---:|
| P1, 10 páginas nativas | 1.634 / 1.604 / 1.625 | 1.279 / 1.302 / 1.311 | 1.526 / 1.504 / 1.482 | 1.304 / 1.332 / 1.325 | 2.000 |
| P2, 50 escaneadas | 2.075 / 2.001 / 1.903 | 2.229 / 2.364 / 2.318 | 1.822 / 1.915 / 1.849 | 1.965 / 2.050 / 1.948 | 3.000 |
