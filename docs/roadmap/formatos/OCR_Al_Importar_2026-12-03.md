> Informe del implementador del spike, copiado sin cambios. El resumen y lo que decide están en `Plan_1.2.md` §8.11 y en ADR-245.

# OCR al importar los escaneos con capa invisible

Fecha: 2026-12-03. Repo sin tocar (solo lectura). Código en `C:\Anonly\spikes\texto-preservado\harness\ocr-import\`, datos en `...\results\ocr-import\`. Reusa el arnés y los datos de las rondas 1 a 4 (`results\r3\ocr.json`, `layers.json`, `truth.json`; `results\r2\classify.json`; `results\units.json`). El OCR no se repitió.

**Sin documentos reales**: no hay ninguna variable `ANONLY_REAL_DOC_*`. Todo es sintético o del corpus de pruebas.

## Resumen (los números que deciden)

1. **Hoy no hay nada que mire cómo está escrito el texto.** El PdfEngine decide `requiresOCR` solo con `sortedWords.length === 0` (`pdf.engine.ts:2419`). Ya recorre la lista de operaciones una vez (`walkOperatorListForAnnotationsAndImages`, `:1817`) y ya calcula el rectángulo de cada imagen, pero no mira `setTextRenderingMode`, `setGState` (alfa), color de relleno ni el orden de dibujo. Una página con capa invisible sobre una imagen a página completa no sale como región de OCR a propósito (11-20 % contra el umbral de 40 %, `PDF_Engine.md:398`).
2. **C1 (imagen ≥ 80 % y hay palabras) no deja caer ninguna nativa del corpus** (0 de 221 nativas sin las trampas; las 2 que caen entre las 18 trampas son T16 y T17, los escaneos con capa). **Pero cae de más en cuanto hay una imagen de fondo**: 20/20 fondos claros, 20/20 fondos oscuros, 10/10 fotos al 85 %, 20/20 escaneos con sello visible, 12/12 nativas con palabra oculta. Una caída de más no fuga: solo cuesta el OCR.
3. **C2 (C1 y texto que no se ve por cómo está escrito, leído de la lista de operaciones) separa casi todo**: cae 160/160 de la ronda 3 (buena, mala, falsa), 8/8 de la ronda 2, 20/20 de cada forma `Tr 3`, `Tr 7`, opacidad 0, texto debajo de la imagen y capa en la mitad de la página. Cae de más solo 8 de 12 nativas con una palabra oculta puesta a propósito (con C2b, 0). No cae ninguna nativa de fondo, foto o sello.
4. **C3 (prueba de visibilidad de la ronda 2) da lo mismo que C2 en todo lo medido**, con una diferencia: C3 no ve las 2 nativas con palabra oculta de la ronda 2 (`bg-*-oculta`), C2 sí. **Cuesta mucho más**: 352 ms por página en las páginas que pasan C1 (dos renders de un JPEG A4 de 2479 × 3508 px), contra 0,14 ms de C2 (0,04 ms en el corpus nativo). El recorrido de C2 es una pasada más sobre una lista que el motor ya pidió (`getOperatorList` tarda 154 ms de media en estas páginas, y ya se paga).
5. **Hueco que ninguna de las tres regla cierra**: **texto blanco encima** de la imagen (20/20 no caen con C2 ni con C3: las letras blancas tapan tinta y la prueba las juzga visibles) y **la imagen que cubre menos de 80 %** (cover 60, 70 y 79: 0/60 caen con las tres reglas). En esas páginas la capa queda como única fuente de la detección. Bajar el umbral a 60 % no cuesta nada en lo medido: las nativas con foto al 60-79 % (30) no tienen texto oculto, así que C2 con umbral 60 % no las haría caer (ver §2). Subirlo a 50 % o menos no se probó.
6. **Detección combinada y agrupado real**: con las dos fuentes sin fusión, el GroupingEngine real descarta él solo la mayoría de los pares (ADR-117: una ocurrencia contenida entera en otra del mismo tipo) pero deja pasar ≈ 19 % (197 de 1.094 lugares con capa buena) como **miembros dobles en el mismo grupo** (se pintarían dos veces en el mismo lugar) y, con capa mala, parte entidades en dos grupos (56 y 83 entidades partidas de 656 y 646, contra 5 y 7 con la fusión previa). **La fusión previa de la ronda 4 (mismo tipo, ≥ 50 % del área menor) lleva los miembros dobles a 0 y las entidades partidas a las de una sola fuente**. Que el valor sobreviva sea el de la capa o el del OCR cambia mucho el valor exacto (con capa mala 5 %: 65,3 % si queda el de la capa, 93,6 % si queda el del OCR).

## 1. Cómo encaja en la importación (lectura de código)

- **Cómo decide hoy que una página necesita OCR.** `pdf.engine.ts:2417-2419`: ordena las palabras (contenido y anotaciones) y `requiresOCR = sortedWords.length === 0`. Con texto nativo la página tiene `requiresOCR = false` aunque el texto sea una capa invisible sobre un escaneo. Tipos: `Page` en `Contracts.md:655-670`.
- **Regiones de OCR de una página con texto nativo (ADR-065).** `pdf.engine.ts:2439-2450` y `PDF_Engine.md:358-368`: si hay imágenes de ≥ 1 % de la página, se arma una grilla de 64 × 64 con las cajas de las palabras dilatadas y se busca el mayor rectángulo vacío; es región si cubre ≥ 40 % de **esa imagen** y mide ≥ 100 pt por lado. Se emite una sola región por página. El caso «imagen a página completa con texto encima» queda en 11-20 % y **no** produce región (`PDF_Engine.md:398`, caso 24).
- **Qué sabe al importar de las imágenes y del texto.** De las imágenes: el rectángulo de cada `paintImageXObject`, `paintInlineImageXObject` y `paintImageMaskXObject` con la CTM compuesta (`imageRectFromCTM`, `pdf.engine.ts:1955-1980`; el filtro de 1 % está en `:2031`). Del texto: ya recorre `showText`/`showSpacedText` (`:1947-1954`) para la corrección de origen y la tabla de glifos, y lleva `TextState` con fuente, escala, espaciados, matriz y movimiento (`:1884-1912`). **No tiene** `setTextRenderingMode` (`Tr`), `setGState` (alfa), color de relleno, ni compara el orden entre una imagen y un texto. `hasAdditionalPainting` se marca ante cualquier texto (`:1948`). Es decir: **ya recorre la lista de operaciones** y lo que falta cabe en la misma pasada.
- **Cómo conviven hoy las palabras nativas y las de OCR.** En una página nunca conviven con superposición: `fuseOcrPage` **reemplaza** `words` y exige `requiresOCR === true` (`:2469-2517`); `fuseOcrRegion` **concatena** y exige `requiresOCR === false` (`:2534-2593`), seguro sin dedupe porque la región es por construcción un área sin palabras nativas (ADR-065 §3, `:2575`). `Word.source` es `"pdf" | "ocr"` (`shared/src/types.ts:99`); lo leen el Regex Engine (el patrón de email con `Q` solo vale si todas las palabras que abarca son OCR, `regex.engine.ts:182-224`, ADR-211) y el repintado de línea (`Render_Engine.md:208`), que trata igual a las dos fuentes. Nada hoy trae dos copias del mismo texto de dos fuentes en la misma página.
- **Qué hacen el Grouping y los detectores con dos ocurrencias en el mismo lugar de dos fuentes.** Los detectores no saben de fuentes: se les da una página y devuelven ocurrencias. El Grouping las procesa en orden de llegada (`grouping.engine.ts:3435-3615`):
  1. identidad idéntica (tipo, página, bbox exacta, valor normalizado): se descarta en silencio (`:3457`);
  2. contenida **entera** en otra del mismo tipo ya registrada y viva: se descarta (ADR-117, `:3545`, `findContainingRecord :3781`); la caja idéntica no cuenta;
  3. de **otro tipo** con solape > 0,5 (`findOverlapConflict :3796`): conflicto (`Disagree` si las fuentes difieren; `:3811`), gana Regex o la de mayor confianza;
  4. solape parcial del mismo tipo: no se mira; entra por `findMatchingGroup` (mismo valor normalizado o difuso ≥ 0,88 para texto libre) al grupo que corresponda. Con el mismo valor son **dos miembros en el mismo grupo**; con valores distintos (capa con errores), **dos grupos**.
  Resultado medido en §3.
- **Dónde viviría la opción.** Hoy `ImportDocumentInput` es `{documentId, name, buffer, password}` (`Contracts.md:274-279`) y `EngineConfig` es fija durante la vida del Core, con la única excepción de `reanalyze` (`ner.enabled`, `ocr.languages`; `ReanalyzeConfigPatch` `Contracts.md:434-437`, `orchestrator.ts:189-193`). `OcrConfig` tiene `languages`, `dpi`, `maxLiveImageBytes` (`:1352`). `DetectionConfig` se cambia solo sin documento abierto y recrea el Core (`:186`). El cliente guarda las preferencias en `localStorage["anonly:settings"]` (`settings.store.ts:183`), con `SettingsSlice` (idioma, preset, modo de reemplazo, `nerEnabled`, `ocrLanguages`, `updateMode`, tema, avisos, resaltado; `:117-148`), y `settingsToEngineConfig.ts` pasa `nerEnabled → ner.enabled` y `ocrLanguages → ocr.languages` (`:10`). Una opción nueva encaja como un campo de `SettingsSlice` (persistido, default prendido) → un campo de `OcrConfig`/`PdfEngineConfig`; para que cambie sin recrear el Core haría falta sumarla al patch de `reanalyze` (que hoy rechaza `ner` y `ocr` juntos, `:175`).
- **Si al importar hay un dibujo de cada página donde correr una prueba de visibilidad.** **No.** Para una página con texto nativo no se dibuja nada al importar: se carga el documento en Render solo para el OCR o antes de detectar (`orchestrator.ts:1250-1251`) y la vista previa sale después de la agrupación (ADR-044). La imagen para el OCR la produce `render.rasterizePage` por pedido (`:1414-1421`, `Render_Engine.md:218-227`): PNG de la página tal como la dibuja pdf.js, sin reemplazos, en el worker de Render, con pdf.js propio y no con el del PdfEngine. La prueba V de las rondas 1 a 3 necesita **dos** dibujos de la página en el mismo `PDFPageProxy` (con y sin las operaciones de texto): no existe hoy. C2 no necesita dibujo.
- **Cuánto tarda hoy el OCR de una página escaneada en la app** (de lo ya medido, sin repetir):
  - `Version_1.0.md:54-55`: PDF de 10 páginas con texto, 1.967 ms hasta `Ready`; **escaneado de 10 páginas, 5.970 ms** (≈ 0,6 s por página, todo incluido, perfil Intermedio).
  - `mediciones/ocr/Costo_RC_Aislado_2026-10-10.md` (tabla de la confirmación): el escaneo real R1 de 20 páginas tarda **33,4 s de OCR** (mediana, brazo A, fría; ≈ 1,7 s por página) y 44,7 s hasta `Ready`. Cada despacho adicional por página tarda 591,5 ms (R1) y 1.440 ms (P2N) de mediana.
  - Contexto del spike (no es la app): tesseract.js en Node a 300 dpi sobre A4 de ≈ 322 palabras, 4,05 s por página (R3).
  Estimación para el ADR: **0,6 a 1,7 s por página** en la app, según el documento y el equipo.

## 2. Cómo reconocer la página al importar (medición)

Código: `lib-walk.mjs` (el recorrido, que imita el del motor), `gen-variants.mjs`, `measure.mjs`, `summarize.mjs`. Datos: `rules.json` (una fila por página), `variants.json`, `pdf\` (292 PDF nuevos).

**Reglas** (C2 se llama «C2a» en las tablas; C2b es la variante estricta):
- **C1**: la imagen más grande cubre ≥ 80 % de la hoja y el PdfEngine devuelve ≥ 1 palabra.
- **C2a**: C1 y al menos un carácter «oculto por cómo está escrito»: `Tr 3` o `7`, alfa de relleno 0 (o de trazo 0 con `Tr 1`), o dibujado antes de una imagen de ≥ 50 % de la hoja que contiene su punto de origen. **C2b**: lo mismo pero con ≥ 50 % de los caracteres ocultos.
- **C3**: la regla de la ronda 2: V rechaza al menos una palabra con ≥ 5 % de tinta y desvío ≥ 30, y la imagen cubre ≥ 80 %.

### Páginas con capa (tienen que caer)

| Grupo | Páginas | C1 | C2a | C2b | C3 |
|---|---|---|---|---|---|
| Ronda 3 capa buena / mala 5 % / mala 15 % / falsa | 40 + 40 + 40 + 40 | 160 | 160 | 160 | 160 |
| Ronda 2 (6 legítimas y 2 con capa falsa) | 8 | 8 | 8 | 8 | 8 |
| T16 y T17 (corpus, trampas) | 2 | 2 | 2 | 2 | 2 |
| Nueva: `Tr 3` encima | 20 | 20 | 20 | 20 | 20 |
| Nueva: `Tr 7` (recorte) encima | 20 | 20 | 20 | 20 | 20 |
| Nueva: opacidad 0 encima | 20 | 20 | 20 | 20 | 20 |
| Nueva: texto normal debajo de la imagen | 20 | 20 | 20 | 20 | 20 |
| Nueva: capa solo en la mitad de arriba (`Tr 3`) | 20 | 20 | 20 | 20 | 20 |
| Nueva: **texto blanco encima** | 20 | 20 | **0** | **0** | **0** |
| Nueva: imagen al 79 % + `Tr 3` | 20 | 0 | 0 | 0 | 0 |
| Nueva: imagen al 70 % + `Tr 3` | 20 | 0 | 0 | 0 | 0 |
| Nueva: imagen al 60 % + `Tr 3` | 20 | 0 | 0 | 0 | 0 |

- El texto blanco no lo ve C2 porque el modo de dibujo es el normal y el color blanco no se declara oculto (hacerlo haría caer los fondos oscuros con texto blanco, ver abajo). C3 tampoco: las letras blancas **tapan** tinta del escaneo y la prueba de píxeles las cuenta como visibles (cambia ≥ 1 % del área de la caja). Ninguna regla de las tres cierra este caso; solo C1.
- Las capas del corpus de la ronda 3 llevan `Tr 3` con una fuente de glifos vacíos. Las nuevas usan Helvetica con `Tr` explícito: por eso son casos distintos.
- **Imagen que cubre menos de 80 %: no cae ninguna** (60/60) con ninguna regla, por definición de C1. Con el umbral en 60 % C1 y C2 las tomarían a todas (cover medido 0,60-0,79).

### Páginas nativas (no tienen que caer salvo lo dicho)

| Grupo | Páginas | Cover | C1 | C2a | C2b | C3 |
|---|---|---|---|---|---|---|
| Corpus: repo | 46 | 0-0,03 | 0 | 0 | 0 | 0 |
| Corpus: lowa-borde | 67 | 0 | 0 | 0 | 0 | 0 |
| Corpus: lowa-sint | 24 | 0-0,18 | 0 | 0 | 0 | 0 |
| Corpus: lowa-full | 84 | 0-0,18 | 0 | 0 | 0 | 0 |
| Corpus: trampas T00-T17 (de 239 con palabras, 18 son trampas) | 18 | 0-1 | 2 (T16, T17: deben caer) | 2 | 2 | 2 |
| Fondo a página completa claro + texto negro visible | 20 | 1 | **20** | 0 | 0 | 0 |
| Fondo a página completa oscuro + texto blanco visible | 20 | 1 | **20** | 0 | 0 | 0 |
| Foto al 60 / 70 / 79 % + texto visible | 30 | 0,6-0,79 | 0 | 0 | 0 | 0 |
| Foto al 85 % + texto visible | 10 | 0,85 | **10** | 0 | 0 | 0 |
| Ronda 2: `bg-claro`, `bg-oscuro` | 2 | 1 | **2** | 0 | 0 | 0 |
| Escaneo sin capa + sello de texto visible | 20 | 1 | **20** | 0 | 0 | 0 |
| Nativa con palabra oculta sobre fondo (opacidad 0, `Tr 3`, color del fondo) | 12 | 1 | 12 | **8** | 0 | 0 |
| Ronda 2: `bg-claro-oculta`, `bg-oscuro-oculta` | 2 | 1 | 2 | 2 | 0 | 0 |

- **Caen de más (nativas del corpus, de los tipos pedidos)**: **0 de 221** con las tres reglas. El corpus casi no tiene páginas con imagen grande (cover máx. 0,18 fuera de las trampas); por eso las pruebas de falsos positivos reales están en las páginas armadas.
- C2 deja caer 8 de 12 nativas con la palabra oculta (las de `Tr 3` y opacidad 0; no las 4 «color del fondo», que no tienen modo ni alfa y la imagen no las tapa). Es una caída justificada: hay texto escondido en una página con imagen grande.
- El escaneo con un sello visible tipeado (20) cae con C1 y no con C2/C3. Es un escaneo real sin capa: **no tendría que perder nada** si cayera, pero el motor ya lo manda a OCR por región (ADR-065) si el recuadro blanco deja un hueco; no se midió esa ruta.

### Costo por página

| | Media | Máximo |
|---|---|---|
| Recorrido de C1/C2 (`lib-walk.mjs`) | 0,14 ms (corpus 0,04; capas de la ronda 3, 2.235 operaciones, 0,16) | 4,2 ms |
| `getOperatorList` (ya lo paga el motor) | 154,5 ms (en estas páginas, con imagen de 1 MB) | — |
| C3, dos renders y comparación a 150 dpi (solo en páginas que pasan C1) | **351,7 ms** (374 páginas) | — |

- El costo de C3 es alto porque cada render decodifica el JPEG de 2479 × 3508 px; en la ronda 3 las páginas chicas daban 22,8 ms. No se probó con la `Render` real de la app.
- El recorrido de C2 es de Node con pdfjs 4.10.38. Los valores de `ca`/`CA` y `Tr` salen de `setGState [[["ca",0],["CA",0]]]` y `setTextRenderingMode [n]`, que existen en esa versión.

### Lo que no cubre C2 (y lo que sí cierra C3 que C2 no)

- C2 no ve **texto blanco encima**, ni **la imagen < 80 %**, ni texto «color del fondo» sobre fondo sin imagen. C3 tampoco ve ninguno.
- C3 no ve una **palabra oculta sobre texto visible** (las 2 de la ronda 2): C2a sí.
- C2 depende de los operadores de pdfjs; un `Tr 3` dentro de un `Form XObject` se maneja (se recorre `paintFormXObjectBegin/End`), pero **patrones de mosaico, máscaras suaves y texto Type3** no se probaron.

## 3. Detección combinada con el agrupado real

Código: `build.mjs` + `entry.ts` (empaqueta `GroupingEngine`, `RegexEngine` y `NerEngine` del repo con esbuild sin tocarlos), `occ-stage.mjs` (corre los detectores reales sobre las palabras guardadas en `results\r3`, sin repetir el OCR), `group-run.mjs`. Datos: `occ.json`, `group.json`. 40 páginas, 677 datos plantados, un solo «documento» de 40 páginas con una sesión de Grouping por estrategia (config por defecto: confianza 0,7, similitud 0,88). Se emite Regex capa, Regex OCR, NER capa, NER OCR (el orden de la app: regex completo y después NER).

Estrategias: **capa** sola; **OCR** solo; **dos sin fusión** (las ocurrencias de las dos fuentes entran tal cual); **fusión-capa** (se saca la ocurrencia del OCR si hay una de la capa del mismo tipo y ≥ 50 % del área menor, queda el valor de la capa); **fusión-OCR** (al revés, queda el valor del OCR).

Por capa, sobre los resultados del Grouping real (recall / valor exacto en %; grupos; grupos sin dato plantado; entidades plantadas partidas en ≥ 2 grupos; miembros dobles en un mismo grupo en un mismo lugar; conflictos que se le mostrarían al usuario):

| Capa | Estrategia | Recall / exacto | Grupos | Sin dato | Entidades partidas | Miembros dobles | Conflictos |
|---|---|---|---|---|---|---|---|
| buena | capa sola | 100 / 99,7 | 685 | 20 | 1 / 665 | 0 | 2 |
| buena | OCR solo | 93,1 / 92,3 | 647 | 29 | 1 / 618 | 0 | 5 |
| buena | dos sin fusión | 100 / 99,9 | 699 | 30 | **5** / 665 | **197** | 16 |
| buena | fusión-capa | 100 / 99,7 | 694 | 29 | 1 / 665 | 0 | 11 |
| buena | fusión-OCR | 100 / 99,3 | 694 | 29 | 1 / 665 | 0 | 11 |
| mala 5 % | capa sola | 77,5 / 45,1 | 642 | 124 | 5 / 514 | 0 | 29 |
| mala 5 % | dos sin fusión | 98,7 / 75,6 | 844 | 133 | **56** / 656 | **118** | 71 |
| mala 5 % | fusión-capa | 97,9 / 65,3 | 789 | 133 | 5 / 652 | 0 | 60 |
| mala 5 % | fusión-OCR | 98,7 / **93,6** | 716 | 60 | 1 / 656 | 0 | 32 |
| mala 15 % | capa sola | 43,9 / 9,9 | 533 | 243 | 4 / 289 | 0 | 15 |
| mala 15 % | dos sin fusión | 97,2 / 76,1 | 979 | 253 | **83** / 646 | 25 | 81 |
| mala 15 % | fusión-capa | 92,9 / 58,8 | 873 | 253 | 7 / 616 | 0 | 69 |
| mala 15 % | fusión-OCR | 97,3 / **92,3** | 741 | 94 | 1 / 647 | 0 | 50 |
| falsa | capa sola | 3,8 / 0 | 668 | 643 | 0 / 26 | 0 | 1 |
| falsa | dos sin fusión | 90,4 / 87,9 | 701 | 111 | 16 / 600 | 4 | 241 |
| falsa | fusión-capa | 90,0 / 85,5 | 700 | 123 | 4 / 597 | 0 | 241 |
| falsa | fusión-OCR | 92,3 / 91,6 | 701 | 87 | 2 / 613 | 0 | 238 |

(OCR solo es igual en las cuatro capas: 647 grupos, 93,1 / 92,3.)

- **Grupos de más por tener dos fuentes** (dos sin fusión menos fusión-capa): buena **5**, mala 5 % **55**, mala 15 % **106**, falsa **1**. Contra fusión-OCR: 5, 128, 238, 0.
- **Lo que hace solo el Grouping sin fusión**: de las 2.250 ocurrencias que entran con capa buena, descarta 893 (ADR-117, contenidas enteras). Quedan 197 lugares con dos miembros superpuestos en el mismo grupo: se pintarían dos veces con cajas casi iguales. Con capa mala el descarte es menor porque los valores y cajas difieren (660 y 341 descartadas).
- **La fusión previa** deja 0 miembros dobles y un número de entidades partidas igual al de la fuente única. Fusiona 1.094 pares con capa buena, 868 con mala 5 %, 510 con mala 15 %, 49 con falsa.
- **Conflictos para el usuario**: la capa buena pasa de 2 (capa) o 5 (OCR) a 16 sin fusión y 11 con fusión: los conflictos de tipo distinto (por ejemplo DNI contra teléfono sobre el mismo texto) no los toca una fusión por tipo. Con capa falsa son 241 (138 «disagree»).
- **Qué valor conservar**: con capa buena da igual (99,7 y 99,3 % exacto). Con capa mala, **fusión-OCR** da el valor exacto del OCR (93,6 y 92,3 %) y menos grupos sin dato (60 y 94 contra 133 y 253). Con fusión-capa se pierde el valor que el OCR leyó bien.
- Con capa falsa los grupos casi no suben porque la capa falsa de la ronda 3 reusa el texto real de otra página del mismo documento (los mismos DNI y nombres caen en grupos ya existentes); en un documento real con valores inventados los grupos nuevos serían muchos más (ronda 4: 669 falsas de tipos plantados con la capa falsa combinada).
- Los números de recall difieren de la ronda 4 en ≤ 0,2 puntos (97,9 contra 98,1 en mala 5 %): el Grouping real descarta algunas ocurrencias (baja confianza, conflictos) antes de contar.

## Qué quedó sin medir

- **Documentos reales**: ninguno.
- **Escaneos reales con capa de escáner o de celular**: todas las capas y las imágenes son sintéticas. No se vio cómo escriben la capa los escáneres reales (¿`Tr 3`? ¿texto debajo de la imagen? ¿una imagen por tira?).
- **Imagen partida en tiras o en varios objetos**: C1 usa la imagen más grande; una página hecha con 2 o más tiras que juntas cubren 100 % no cae. No se armó.
- **Páginas con `/Rotate` y texto girado** para C1/C2.
- **Patrones de mosaico, máscaras suaves, Type3 y texto con recorte (clip) combinado** para C2.
- **La ruta de región de ADR-065** para el escaneo con sello visible.
- **El tiempo real de C3 dentro del Render Engine de la app** y el costo de OCR por página en esa app para las páginas armadas.
- **Cierre de «texto blanco encima»**: no hay regla medida que lo cierre sin hacer caer los fondos oscuros.
- **Umbrales de cobertura entre 50 y 80 %**: solo se midió 60, 70, 79 y 85 %; la tasa de caída de más con C1 en 60-79 % depende de cuántas nativas reales traen fotos grandes (ninguna en el corpus).
- **Fusión con valores de otras sesiones/orden de llegada**: el orden de emisión fue fijo (capa antes que OCR).
- **NER y OCR de la app** (WASM y worker): como en las rondas 3 y 4.

## Qué sale solo de sintéticos

- Todo. Las 292 páginas nuevas, las 160 de la ronda 3 y las 8 de la ronda 2 son armadas. Solo las 239 nativas son del corpus de las rondas 1 y 2 (fixtures del repo y PDF de LibreOffice).
- Los falsos positivos de C1 y C2 sobre fondos, fotos y sellos son de páginas armadas con fondos de ruido y texto en Helvetica.
- La capa «falsa», las dos capas malas y las estrategias de agrupado son de las 40 páginas de la ronda 3 (texto limpio de párrafos).
- Los tiempos son de Node con `@napi-rs/canvas`, no de la app.

## Archivos

- Informe: `C:\Anonly\spikes\texto-preservado\results\OCR_AL_IMPORTAR.md`.
- Código (`harness\ocr-import\`): `lib-walk.mjs`, `gen-variants.mjs`, `measure.mjs`, `summarize.mjs`, `build.mjs` y `entry.ts` (bundle `det-group.bundle.mjs`), `lib-det.mjs`, `occ-stage.mjs`, `group-run.mjs`; `dump.mjs` y `patch1.mjs` son auxiliares.
- Datos (`results\ocr-import\`): `rules.json`, `variants.json`, `occ.json`, `group.json`, `pdf\`.
- Orden: `gen-variants`, `measure`, `summarize`; `build`, `occ-stage`, `group-run`.
