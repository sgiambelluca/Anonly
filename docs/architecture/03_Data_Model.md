<!-- CONTEXT: scope=modelo-de-datos | dependencias=01_Technical_Architecture_Document.md,core/Contracts.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-222-Dos-Formatos-Que-Se-Pisan-Van-Al-Panel-De-Conflicto.md,adr/ADR-224-Lo-Que-La-1.1-Cambia-En-El-Panel-De-Entidades-Y-El-Visor.md,adr/ADR-036-Auditoria-Pre-Hito10-React-Client-Workers.md,adr/ADR-043-RenderEngine-Reparto-Host-Worker-Kernel.md,adr/ADR-046-NerEngine-Pool-Propia-Kernel-Puro.md,adr/ADR-064-Palabras-De-OCR-En-Puntos.md,adr/ADR-065-OCR-Por-Region.md,adr/ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md,adr/ADR-067-Orden-De-Lectura-Por-Runs-Rotados.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-109-La-Caja-De-Una-Palabra-Es-Su-Caja-De-Tinta.md,adr/ADR-110-El-Renglon-Es-Un-Grupo-No-Una-Coordenada.md,adr/ADR-141-La-Geometria-Se-Entrega-En-La-Pagina-Que-Se-Ve.md,adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-170-Las-Vistas-Previas-De-Edicion-Las-Calcula-El-Core.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-172-Deshacer-Y-Rehacer-Exactos.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,adr/ADR-175-Un-Choque-Manual-No-Queda-Colgado.md,adr/ADR-176-Un-Choque-Pendiente-Bloquea-El-Export.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md | audiencia=IA+humanos | fase=1 (fase 11: §6 gana la definición normativa del marco de coordenadas de `BoundingBox` — el de la página presentada, no el crudo de PDF — ADR-141 §1; fase 10.9: §7/§8/§12 `fragments` —la descomposición por línea de una ocurrencia que cruza un salto de renglón, ADR-074 §1—; §18 actualizado en fase 10: OcrPagePayload.imageData→ImageData y payloads de transporte LoadDocument/RasterizePage/ExportSave, ADR-036 §4; UnloadDocumentPayload, ADR-043 §4; NerPagePayload por batch + NerKernelSpan/NerKernelProgress, ADR-046; fase 10.5/10.6: §9 EntityGroup.personGender + PersonGender —ADR-060 §2—, §11 escalera de abreviaturas del placeholder —ADR-057 §1—, §18 RenderPagePayload.lineWords —ADR-058 §5—, ExportSavePayload.legendImage + MarkerLegendEntry/MarkerLegendRow + RenderLegendPayload —ADR-059 §3/§5/§6—, §19 ExportOptions.includeMarkerLegend —ADR-059 §1—; fase 10.8: §4 invariante de orden de lectura por runs rotados —ADR-067— y `ocrCompleted` relajado a `requiresOCR === false` con región —ADR-065 §7—, §4.1 `OcrRegion` nueva —ADR-065 §4—, §5 `Word.bbox.rotation` y aclaración de puntos de página para `source: "ocr"` —ADR-066 §6, ADR-064—, §6 `BoundingBox.rotation` —ADR-066 §6—, §18 `RasterizePagePayload.region` —ADR-065 §5—; fase 10.6: §9 `EntityGroup.personGender` —ADR-060 §2—, reescrita por ADR-069 §4/§6 —quién lo escribe, qué significa la ausencia, y que la elección del humano se recuerda aparte en `personGenderUserSet`, interno—; fase 11: §4 la clave de orden de lectura pasa a la línea de base, §5 `Word.bbox` es la caja de tinta también para `source: "pdf"` y §6 gana el invariante de que `y + height` es la línea de base —ADR-109 §1/§3—; §4 vuelve a cambiar: el orden de lectura deja de tener clave escalar y pasa a agrupar renglones —ADR-110 §1, supersede ADR-109 §3—); §18 `OcrPagePayload` lleva la imagen codificada y clonada en vez de `ImageData` transferida, fase 11 por ADR-158 §2/§5; §18 sincronizado con ADR-164 el 2026-09-30 —`OcrPagePayload.orientation` y `OcrOrientationPayload` en `WorkerJobPayload`— -->

# Anonly — Modelo de Datos (TAD bloque 5)

> Define **todos** los tipos de datos del sistema, sus atributos, invariantes y relaciones. Las implementaciones TypeScript exactas viven en `core/Contracts.md`; este documento es la fuente de verdad **semántica**. Si hay discrepancia entre el código y este documento, este documento gana hasta que se actualice explícitamente vía PR de documentación.

**Principio rector**: todo dato del Core es **inmutable**. Toda colección es `ReadonlyArray<T>`. Toda propiedad es `readonly`. Las mutaciones se realizan con copia estructural y producen nuevas referencias.

---

## 1. Visión general

El dato más importante del sistema es el **`EntityGroup`**: un grupo de ocurrencias del mismo valor sensible, con un valor canónico, un índice secuencial por tipo, un modo de reemplazo y un valor de reemplazo. **La UI nunca ve ocurrencias crudas**, solo grupos.

```
Document
  └─ Page[]                         (estructura del PDF)
       └─ Word[]                    (texto + posición)
            └─ BoundingBox          (coords)

Occurrence                          (detección cruda, INTERNA)
  ├─ entityType
  ├─ value
  ├─ bbox
  └─ source: regex | ner | ocr

EntityGroup                         (unidad de UI y reemplazo)
  ├─ type
  ├─ canonicalValue
  ├─ members: OccurrenceRef[]       (referencias a Occurrence)
  ├─ indexInType                    (01, 02, 03...)
  ├─ replacementMode                (mask | synthetic | placeholder | redact)
  ├─ replacementValue
  └─ enabled

Replacement                         (resolución final por ocurrencia)
Rule                                (regla por grupo / tipo / global)
Annotation                          (marcado visual sobre la página)
Conflict                            (discrepancia entre detectores)
```

---

## 2. `Document`

Representa el documento cargado, ya parseado por el PDF Engine y (opcionalmente) completado por OCR. Desde la 1.2 puede venir de otro formato: el PDF Engine lee entonces el PDF intermedio de la conversión (ADR-238, ADR-239).

```ts
export interface Document {
  readonly id: string;                       // UUID v4, generado al importar
  readonly name: string;                     // nombre original del archivo
  readonly pageCount: number;
  readonly pages: ReadonlyArray<Page>;
  readonly metadata: DocumentMetadata;       // solo metadata no sensible
  readonly sourceKind: "text" | "scanned" | "mixed";
  readonly sourceFormat: SourceFormat;       // ADR-238 §3; core/Contracts.md §5.3
  readonly docxUnavailable?: DocxUnavailableReason; // ADR-243 §7; solo con sourceFormat "docx"
  readonly figureText?: true;                // ADR-243 §10.2; solo con sourceFormat "docx"
  readonly importedAt: number;               // epoch ms
}
```

**Atributos**

| Atributo | Tipo | Significado |
|---|---|---|
| `id` | `string` | UUID v4. Estable durante toda la sesión. |
| `name` | `string` | Solo para UI. No se conserva en el export. |
| `pageCount` | `number` | ≥ 0. Coincide con `pages.length`. |
| `pages` | `ReadonlyArray<Page>` | Páginas en orden. |
| `metadata` | `DocumentMetadata` | Solo metadata **no sensible**. Ver §3. |
| `sourceKind` | `"text" \| "scanned" \| "mixed"` | `mixed` si al menos una página requirió OCR. Una imagen suelta es `scanned`. |
| `sourceFormat` | `SourceFormat` | El formato del archivo que eligió el usuario, no el del PDF intermedio (ADR-238 §1). Lo copia el PDF Engine de su entrada. |
| `docxUnavailable` | `"too-large" \| "align-failed"` | Solo en un Word que entró sin el Word limpio como salida: su texto pasa el techo, o la alineación falló (ADR-243 §7). Ausente, el Word limpio se ofrece. Lo pone el Orchestrator. |
| `figureText` | `true` | Solo en un Word cuyo paquete limpio tiene una marca de agua o un WordArt con texto (ADR-243 §10.2). Un dato escrito ahí no se detecta, y la revisión lo avisa (ADR-247 §3). Ausente, no tiene ninguna. Lo pone el Orchestrator desde `ConvertOfficeOutput.docxFigureText`. Solo informa: no cambia la detección ni el export. |
| `importedAt` | `number` | Para UX y métricas. |

**Invariantes**
- `pageCount === pages.length`. Incluye las páginas de `origin: "unseen-text"` (§4).
- Las páginas de `origin: "unseen-text"` van todas al final, solo en un Word, y nunca con `docxUnavailable` presente: si la alineación no se hizo, no hay páginas extra (ADR-243 §7).
- `pages[i].index === i` para todo `i`.
- `id` es único dentro de la sesión.
- `metadata` no contiene texto del documento, ni autor original, ni XMP sensible (ver `08_Security_Model.md`).

---

## 3. `DocumentMetadata`

```ts
export interface DocumentMetadata {
  readonly title?: string;       // sanitizado, no sensible
  readonly producer?: string;    // software que generó el PDF
  readonly creationTool?: string;
  readonly pdfVersion?: string;  // ADR-238 §3: solo con sourceFormat "pdf"
  readonly encrypted: boolean;
  readonly hasForms: boolean;
}
```

**Invariantes**
- Con `sourceFormat: "pdf"`, `pdfVersion` está siempre. Con otro formato, `pdfVersion`, `title`, `producer` y `creationTool` no están, porque serían del PDF intermedio y no del archivo del usuario, y `encrypted` y `hasForms` valen `false` (ADR-238 §3).
- `author`, `creator` con nombres reales y campos XMP sensibles **no** se exponen. Se descartan en el PDF Engine y jamás llegan al export.
- El export genera metadata propia mínima (ver `core/Export_Engine.md`).

---

## 4. `Page`

```ts
export interface Page {
  readonly index: number;                    // base 0
  readonly width: number;                    // puntos PDF (1/72 inch)
  readonly height: number;
  readonly words: ReadonlyArray<Word>;
  readonly text: string;                     // texto concatenado, para debug y NER
  readonly requiresOCR: boolean;             // true si PDF Engine no extrajo texto
  readonly ocrCompleted: boolean;            // true si OCR ya completó esta página
  readonly dpi?: number;                     // si fue OCR-ada
  readonly ocrDpiCap?: number;               // cap seguro derivado del único ráster fuente (ADR-163)
  readonly origin?: "unseen-text";           // ADR-243 §4; ausente ≡ página del documento
  readonly hiddenLayer?: HiddenLayer;        // ADR-245 §3; escaneo con capa invisible, opción prendida
  readonly hiddenLayerInWords?: true;        // ADR-245 §3; la misma página, opción apagada
}

export interface HiddenLayer {               // ADR-245 §3
  readonly words: ReadonlyArray<Word>;
  readonly text: string;
}
```

**`origin`** (ADR-243 §4): una página que la app suma al final de un Word, con
el texto del paquete limpio que LibreOffice no dibuja (un cuadro, una forma,
una celda girada…). Los detectores la leen como a cualquier página, y el
usuario tapa ahí como en cualquier página. Lo tapado se reemplaza en su lugar
del Word limpio. **Ninguna salida PDF la lleva**: el PDF sale de las páginas
del documento, que no tienen ese texto. Un `Page` sin `origin` es una página
del documento, así que todo `Page` previo sigue valiendo.

**`hiddenLayer` y `hiddenLayerInWords`** (ADR-245 §3): un escaneo que ya trae
una capa de texto invisible, que el PDF Engine reconoce con la regla de
ADR-245 §2. Con `OcrConfig.readHiddenLayer` prendida (viene apagada desde la enmienda de ADR-245 §1, 2026-12-11), la
página va por el OCR de página entera como un escaneo sin capa: `words` y
`text` son las del OCR, y la capa queda en `hiddenLayer`. La leen solo el
Regex Engine y el NER Engine, que buscan datos en las dos fuentes. Ningún otro
consumidor la lee: ni la vista previa, ni la lupa, ni la búsqueda, ni el
export. Con la opción apagada, la capa sigue en `words`, como hasta la 1.1, y
la página lleva `hiddenLayerInWords: true`, que sirve para avisar y para que
el PDF con texto la saque sin texto (ADR-244 §4). Un `Page` sin ninguno de los
dos es una página como las de siempre.

**Invariantes**
- `words` está **agrupado en renglones** y, dentro de cada renglón, ordenado por `bbox.x` asc (ADR-110 §1). No hay una clave escalar con tolerancia: un word entra al renglón vigente si su centro vertical cae dentro de la banda de ese renglón (mediana de sus centros ± 0,5 × la mediana de sus altos), y si no, abre uno nuevo. Hasta ADR-110 el orden salía de un comparador con tolerancia, que **no es transitivo** — sobre un escaneo eso rompía uno de cada tres pares de palabras consecutivos. **ADR-067**: los words con `bbox.rotation` 90/180/270 se agrupan en *runs* —misma coordenada transversal (tolerancia 1) y contiguos sobre el eje de avance (hueco ≤ 2 cuerpos)—, cada run se ordena en su dirección de avance, y los runs se emiten **enteros y contiguos, en una pasada aparte después de todo el texto horizontal** (nunca intercalados: intercalarlos parte una línea horizontal al medio, porque el comparador con tolerancia no es transitivo). Para `rotation` ausente o `0` el orden es literalmente el de la primera oración, en **cualquier** página tenga o no texto rotado.
- Si `requiresOCR === false`, entonces `words.length > 0` o la página es genuinamente vacía.
- `ocrCompleted === true` implica que la página **pasó por OCR**, entera o por región (ADR-065 §7). Hasta ADR-065 implicaba `requiresOCR === true`, porque solo existía el camino de página entera; con el OCR por región una página con texto nativo (`requiresOCR === false`) también puede haber pasado por OCR. `requiresOCR` conserva su significado exacto —"`pdf-engine` no extrajo texto nativo de esta página"— y no debe leerse como "esta página no vio OCR".
- `ocrDpiCap` solo existe cuando `requiresOCR === true` y PDF Engine demostró
  que todo el contenido pintado es un único ráster con dimensiones nativas
  válidas (ADR-163). Es un entero positivo calculado con el eje de mayor
  densidad; ausente significa conservar `OcrConfig.dpi`. No es el `dpi` al que
  ya se ejecutó OCR.
- `text` es la concatenación de `words.map(w => w.text).join(" ")` con normalización NFC.
- `hiddenLayer` y `hiddenLayerInWords` nunca están juntos, y ninguno está en una página con `origin` (ADR-245 §3).
- `hiddenLayer` presente implica `requiresOCR === true` y `hiddenLayer.words.length > 0`. Sus `words` tienen `source: "pdf"` y el `pageIndex` de la página, van agrupadas en renglones como `words`, y `hiddenLayer.text` se arma con ellas con la misma regla que `text`.
- `hiddenLayerInWords` presente implica `requiresOCR === false`.
- `hiddenLayer.sparse` marca un escaneo con poco texto escrito encima, a la vista o no (ADR-270): va al OCR con cualquier valor de `readHiddenLayer` y nunca pasa a `hiddenLayerInWords`.

### 4.1 `OcrRegion`

```ts
export interface OcrRegion {
  readonly pageIndex: number;
  readonly bbox: BoundingBox;                // puntos de página, origen arriba-izquierda
}
```

Región de una página **con texto nativo** que aun así hay que escanear: una imagen cuyo interior ningún texto explica (ADR-065). La produce `pdf-engine` en `PdfEngineOutput.ocrRegions` y la consume el Orchestrator, que rasteriza solo ese recorte, lo manda a OCR y fusiona con `fuseOcrRegion`.

**Invariantes**
- `bbox` está contenido en el rectángulo de la imagen que la originó, y por lo tanto dentro de la página.
- Ningún `pageIndex` de `ocrRegions` aparece en `textlessPages`: una página sin texto nativo va a OCR entera y nunca por región (ADR-065 §4).
- Como máximo **una** región por `pageIndex` (ADR-065 §2).

---

## 5. `Word`

```ts
export interface Word {
  readonly text: string;
  readonly bbox: BoundingBox;
  readonly pageIndex: number;
  readonly confidence: number;               // 0..1; 1.0 si viene de PDF.js con texto nativo
  readonly source: "pdf" | "ocr";
}
```

**Invariantes**
- `confidence ∈ [0,1]`.
- `pageIndex` coincide con la página contenedora.
- `bbox.rotation` (ADR-066 §6) indica en qué dirección corre el texto que ocupa la caja: `0 | 90 | 180 | 270`, **ausente ≡ 0**. No cambia la geometría —el rectángulo sigue siendo axis-aligned y sigue siendo exacto para esos cuatro ángulos (ADR-063 §2)—; le dice al que dibuja adentro cómo orientar el texto. Para ángulos arbitrarios el campo queda ausente y el pintado es horizontal (ADR-066 §8).
- `bbox` está en coordenadas de página (puntos PDF, origen esquina superior-izquierda). **Vale igual para `source: "ocr"`**: Tesseract devuelve píxeles del raster, y es `ocr-engine` quien los convierte a puntos antes de emitirlos (`OCR_Engine.md` §10, ADR-064). Ningún consumidor debe compensar por el DPI.
- `bbox` es la **caja de tinta** de la palabra, con las dos fuentes diciendo lo mismo (ADR-109 §1). Para `source: "ocr"` siempre lo fue: Tesseract mide la mancha. Para `source: "pdf"` se construye con las métricas de la fuente que reporta `getTextContent()` — `base − |descent|·cuerpo` … `base + ascent·cuerpo` sobre el eje de ascenso del run—, en vez de ir de la línea de base hacia arriba por un cuerpo entero. Sin métricas utilizables (fuente que declara `ascent ≤ 0` o `descent ≥ 0`, y el camino de anotaciones de ADR-066 §1, que no tiene `styles` que consultar) se conserva la caja previa: `base` … `base + cuerpo`.
- De ahí sale la garantía que le importa a quien pinta: **tapar `bbox` tapa toda la tinta de la palabra**, descendentes incluidas. Antes de ADR-109 quedaban afuera las colas de `g`, `j`, `p`, `q`, `y`, la `Q` y las comas — una de cada tres palabras, medido.

---

## 6. `BoundingBox`

```ts
export interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: 0 | 90 | 180 | 270;    // ADR-066 §6; ausente ≡ 0
}
```

**Invariantes**
- `width ≥ 0`, `height ≥ 0`.
- **Marco de coordenadas, normativo (ADR-141 §1)**: el de la página **tal como se ve** — origen arriba-izquierda, `x` hacia la derecha, `y` hacia abajo —, no el espacio de usuario crudo de PDF (`item.transform` sin componer). Unidad: puntos PDF (1/72") a `scale: 1`; un ráster a escala *s* se obtiene multiplicando por *s*, y esa es la única conversión de escala — para Canvas, `screenDpi / 72`. Extensión: `0 ≤ x ≤ Page.width`, `0 ≤ y ≤ Page.height`, con `Page.width`/`Page.height` ya intercambiados cuando la página se presenta rotada 90°/270°. Es el mismo marco que ya usan `RenderEngine.renderPage`/`rasterizePage`, las palabras de OCR y las anotaciones de UI (`PDF_Engine.md`, ADR-141 §1 tabla de productores/consumidores) — con ADR-141, `pdf-engine` deja de ser la única excepción.
- Para un `Word` de `source: "pdf"`, el rectángulo **cubre la tinta** de la palabra y `y + height` es su línea de base (ADR-109 §1). Para uno de `source: "ocr"` es la mancha que midió Tesseract: cubre la tinta igual, pero **ninguno de sus bordes es una línea de base** (ADR-109 §3, errata). Por eso el orden de lectura de §4 no se apoya en ningún borde, sino en el centro vertical y el agrupado en renglones (ADR-110 §1).

---

## 7. `Occurrence` (INTERNA — no se expone a la UI)

Una detección cruda de un detector (Regex o NER). Solo vive dentro del pipeline hasta llegar al Grouping Engine, que la convierte en `OccurrenceRef` dentro de un `EntityGroup`.

```ts
export interface Occurrence {
  readonly id: string;                       // UUID v4
  readonly value: string;                    // texto detectado, sin normalizar de presentación
  readonly normalizedValue: string;          // para agrupar (sin espacios/puntuación redundantes)
  readonly bbox: BoundingBox;
  readonly fragments?: ReadonlyArray<BoundingBox>;  // ADR-074 §1; ausente ≡ [bbox]
  readonly pageIndex: number;
  readonly source: DetectionSource;
  readonly confidence: number;
  readonly entityType: EntityTypeId;         // ADR-219 §1: tipo base o propio
  readonly maskFormat?: string;              // formato de máscara del patrón que matcheó (Regex lo copia de RegexPattern.maskFormat; ausente en NER) — ADR-029
  readonly wordSpan?: WordSpan;              // referencia a palabras del Document, opcional
  readonly formatId?: string;                // ADR-222 §2: formato o patrón que matcheó; solo source Regex
  readonly formatOrigin?: "base" | "user";   // ADR-222 §2: "user" = propio, copia editada o referencia de otro país
  readonly fromHiddenLayer?: true;           // ADR-245 §4: encontrada en Page.hiddenLayer; wordSpan apunta a sus words
}

export interface WordSpan {
  readonly startIndex: number;
  readonly endIndexExclusive: number;        // palabras[startIndex, endIndexExclusive)
}
```

**Invariantes**
- `normalizedValue` es lo que usa Grouping para comparar. Regex siempre lo provee; NER lo calcula con la misma normalización.
- `confidence ∈ [0,1]`. Regex = `1.0`. NER = score del modelo. OCR-derived = `min(ocrConf, nerConf)`.
- `entityType` debe estar dentro de los tipos que el `source` puede emitir (ver `core/Regex_Engine.md` y `core/NER_Engine.md`). NER emite solo tipos base; Regex emite un tipo propio solo desde un formato del generador (ADR-220); `Manual` puede traer cualquier tipo, incluido uno del documento (ADR-219 §5).
- `formatId` y `formatOrigin` (ADR-222 §2) van juntos y solo en `source: Regex`: los dos presentes o los dos ausentes. `formatOrigin: "base"` es un formato del catálogo del país activo; `"user"`, un formato propio, una copia editada (ADR-220 §4) o una referencia a otro país (ADR-221 §5).
- `maskFormat` de un formato propio bajo un tipo base es `maskByCharacters(value)`; bajo un tipo propio no se emite (ADR-220 §5).
- `fromHiddenLayer` (ADR-245 §4) solo en una ocurrencia de una página con `hiddenLayer`, encontrada en `hiddenLayer.text` por el Regex Engine (también por `findLiteral`) o por el NER Engine. Su `wordSpan`, `bbox` y `fragments`, y la frase alrededor si la lleva (ADR-105), salen de `hiddenLayer.words`. Un dato no empieza en una fuente y termina en la otra. El Grouping Engine funde las dos fuentes con este campo (`core/Grouping_Engine.md`) y no lo copia a `OccurrenceRef` (§8).

**`bbox` y `fragments`** (ADR-074 §1). Una entidad puede cruzar un salto de línea: `"Diego Ramos Vargas"` con `Diego` al final de un renglón y `Ramos Vargas` al principio del siguiente. La unión de esas palabras es la **envolvente**, un rectángulo que abarca las dos líneas enteras — correcto como región, destructivo como censura (medido: 557,2 × 18,2 pt, casi el ancho útil de la página).

- `bbox` es **la envolvente** y conserva todos sus usos: orden de primera aparición documental (ADR-028), detección de solapamiento entre ocurrencias, hit-test, miniatura de la UI.
- `fragments`, cuando está presente, es **dónde está realmente la entidad**: un rectángulo por línea, en orden de lectura (`y` asc, `x` asc). **Todo lo que pinte** usa `fragments ?? [bbox]`, nunca la envolvente sola.
- **Ausente ≡ `[bbox]`**, misma convención que `BoundingBox.rotation` (§6): el caso de una sola línea —la enorme mayoría— no lleva el campo y se comporta exactamente como antes de ADR-074.
- `fragments.length ≥ 2` siempre que esté presente. Un array de un elemento sería la envolvente escrita dos veces.
- `bbox` es la envolvente exacta de `fragments` (min/max sobre los cuatro bordes, sin tolerancia), los fragmentos no se solapan verticalmente, y `union(fragments) ⊆ bbox` — o sea que la superficie tapada solo puede achicarse respecto de la envolvente, nunca crecer: es lo que garantiza que la fragmentación **no puede introducir una fuga**.
- **El texto rotado no se fragmenta** (ADR-074 §3): con `bbox.rotation` distinta de ausente/`0`, el campo no se emite. Un run a 90° avanza hacia abajo, así que su envolvente ya es apretada y partirlo por banda vertical daría un fragmento por palabra.
- Quien lo puebla es `mapSpanToWords`, en `regex-engine` y en `ner-engine`, agrupando las `Word` del match con `sharesVerticalBand` (`core/Contracts.md` §6). `findLiteral` (ADR-061) **nunca** produce el campo: exige banda vertical compartida entre palabras consecutivas, así que sus matches son de una línea por construcción.

---

## 8. `OccurrenceRef`

Referencia liviana a una `Occurrence`, usada dentro de un `EntityGroup`. Duplica **lo que la UI necesita sin resolver**, y nada más.

```ts
export interface OccurrenceRef {
  readonly occurrenceId: string;
  readonly value: string;                    // ADR-104: cómo aparece en el documento, sin normalizar
  readonly context?: OccurrenceContext;      // ADR-105: la frase alrededor; ausente = sin contexto
  readonly pageIndex: number;
  readonly bbox: BoundingBox;                // duplicado a propósito: la UI lo necesita sin resolver
  readonly fragments?: ReadonlyArray<BoundingBox>;  // ADR-074 §1; ausente ≡ [bbox]
  readonly source: DetectionSource;
  readonly formatId?: string;                // ADR-222 §2; se copia de la Occurrence
}
```

**Invariantes**
- `context` se copia tal cual de la `Occurrence` (ADR-105). **Ausente ≠ vacío**: una ocurrencia puede nacer sin texto alrededor (agregado manual, página de una sola palabra), y el opcional permite distinguirlo. La UI arma `…{before}` **{value}** `{after}…`; el valor **no** se repite adentro del contexto.
- `value` se copia **tal cual** de la `Occurrence`, sin normalizar (ADR-104 §1): lo que el separador y el fusionador tienen que mostrar es cómo aparece en el documento, que es justamente lo que distingue dos miembros de un grupo fusionado. Requerido y no opcional: toda `Occurrence` tiene `value`.
- `formatId` se copia tal cual de la `Occurrence` (ADR-222 §2), en `toOccurrenceRef`, con la misma regla que `fragments`: se propaga explícitamente. Es lo que necesita `EntityGroup.formatId` (§9) para recalcularse después de fusionar, dividir o reclasificar.
- `fragments` se copia tal cual de la `Occurrence` (`toOccurrenceRef`, `grouping-engine`), con la semántica de §7: envolvente en `bbox`, descomposición por línea en `fragments`, ausente ≡ `[bbox]`. Es un salto de la cadena `Word → Occurrence → Replacement` y **se propaga explícitamente**: nada viaja solo por una copia de campos (ADR-066 §6, el precedente donde `rotation` se caía en silencio).

---

## 9. `EntityGroup` (unidad central de UI y reemplazo)

```ts
export interface EntityGroup {
  readonly id: string;                              // UUID v4, estable por sesión
  readonly type: EntityTypeId;                      // ADR-219 §1: tipo base o propio
  readonly canonicalValue: string;                  // valor "representativo" para mostrar
  readonly members: ReadonlyArray<OccurrenceRef>;
  readonly replacementMode: ReplacementMode;
  readonly replacementValue: string;                // valor ya resuelto (placeholder/synth/mask/redact)
  readonly indexInType: number;                     // 1-based; se renderiza con padding 2: 01, 02, 03
  readonly enabled: boolean;                        // si false, no se aplica reemplazo
  readonly aliases: ReadonlyArray<string>;          // variantes detectadas que se unifican a canonicalValue
  // ADR-060 §2: solo para type === Person. Ausente = sin determinar (no es una
  // tercera categoría: es la falta de información). Se ignora en los demás tipos.
  readonly personGender?: PersonGender;
  // ADR-078 §1: `true` si el `replacementValue` de arriba lo escribió el
  // usuario (y por lo tanto ADR-076 §3 lo protege de todo recálculo
  // automático). NO opcional: no hay estado "sin determinar". De solo
  // lectura — no entra en `GroupUpdatePatch`; para volver al valor calculado
  // se re-aplica el mismo `replacementMode` (ADR-078 §3).
  readonly replacementValueUserSet: boolean;
  // ADR-170 §1: el valor que tendría el grupo en cada modo (ver ReplacementPreviews,
  // Contracts.md §5). Requerido. Lo calcula Grouping con la misma función que
  // replacementValue; la UI lo muestra en el selector de modo y en "Editar reemplazo".
  readonly replacementPreviews: ReplacementPreviews;
  // ADR-224 §2: el formato bajo el que el árbol lista el grupo. Ausente = va
  // directo bajo su tipo (modelo, agregado a mano, o formato de otro tipo).
  readonly formatId?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type PersonGender = "f" | "m";
```

**Atributos**

| Atributo | Significado |
|---|---|
| `id` | Estable por sesión. Permite que la UI mantenga estado por grupo tras re-procesamientos. |
| `type` | Un `EntityTypeId` (ADR-219 §1): uno de `EntityType` o un tipo propio. Determina el formato del placeholder, los modos disponibles y la síntesis. |
| `canonicalValue` | El valor a mostrar en el árbol de entidades. Típicamente el más frecuente de `aliases` o el más completo. |
| `members` | Referencias a las ocurrencias agrupadas. La UI muestra `members.length` como contador. |
| `replacementMode` | `mask \| synthetic \| placeholder \| redact`. |
| `replacementValue` | Valor ya resuelto. Para `placeholder` = `[DNI 01]` — desde ADR-057, el label puede venir abreviado según el ancho disponible del grupo (`[PERS 01]`, `[PRS-01]`); ver §11. Para `synthetic` = valor generado con seed. Para `mask` = `XX.XXX.XXX`. Para `redact` = cadena vacía (la censura es visual, en el render). |
| `indexInType` | Entero 1-based, secuencial y estable por tipo dentro de la sesión. Se renderiza con padding a 2 dígitos. **No se abrevia nunca** (ADR-057 §1) y **no se segmenta por género** (ADR-060 §7): los grupos `Person` comparten una sola secuencia. |
| `enabled` | Si `false`, las ocurrencias del grupo se dejan intactas en el render. |
| `aliases` | Variantes de valor unificadas (ej. `"J. Pérez"` y `"Juan Pérez"` en el mismo grupo). |
| `replacementValueUserSet` | `true` si el `replacementValue` lo escribió el usuario. Es lo que hace visible en la UI (`ui/UX_Guidelines.md` §3.3) una edición manual que, de otro modo, es indistinguible de un valor calculado — el caso que **no** aplica a `personGender`, cuyo valor sí delata su procedencia, y por eso `personGenderUserSet` sigue siendo interno (ADR-078 §2). |
| `personGender` | Solo `type === Person` (ADR-060 §2). `"f"`/`"m"` cambian el label resuelto del `placeholder` (`MUJER`/`HOMBRE` en vez de `PERSONA`); ausente = sin determinar → label neutro y marca en el árbol de entidades. Inferido de un léxico first-party (ADR-069 §6: al asignar/cambiar `canonicalValue` y en `finishSession`) o puesto por el usuario, que gana siempre. **La ausencia tiene dos orígenes que el dato público no distingue** —nunca se infirió, o el usuario eligió `"neutral"` (ADR-069 §4)— y el motor los separa con bookkeeping interno (`personGenderUserSet`, `Grouping_Engine.md` §13 caso 34) para que una re-inferencia no pise la elección. Ese flag **no** es parte de `EntityGroup` ni de ningún evento. |
| `replacementPreviews` | ADR-170 §1: lo que valdría `replacementValue` en `placeholder`, `mask`, `synthetic` e `initials` (ADR-251; `""` fuera de `Person`) (y los niveles de la escalera de ADR-057), calculado por Grouping con la misma función e ignorando `replacementValueUserSet`. Existe para que la UI muestre valores exactos sin reimplementar la lógica del motor (P-1, U-3). No lo leen Render ni Export. |
| `formatId` | ADR-224 §2: el `formatId` del primer miembro, en orden documental (ADR-028), que salió de un formato **del tipo actual del grupo**. Ausente si ningún miembro cumple: grupos del modelo, agregados a mano, o reclasificados a un tipo distinto del de su formato. Lo calcula Grouping; la UI no lo deriva (U-3). |
| `createdAt`, `updatedAt` | Epoch ms. Para UX y merge de ediciones. |

**Invariantes**
- `members.length ≥ 1`.
- `indexInType` es **único** por `(documentId, type)` durante la sesión.
- `canonicalValue ∈ aliases` (el canónico es siempre una de las variantes observadas, salvo edición manual explícita).
- `replacementValue` es consistente con `replacementMode` (ver §11).
- Si `enabled === false`, `replacementValue` no se aplica pero se conserva el último valor para re-activación.
- **Todas** las `Replacement` derivadas de un mismo grupo comparten `replacementValue` (ADR-012, re-asertado por ADR-057 §4: el nivel de abreviatura se elige por grupo con la ocurrencia más apretada y se aplica a todas — nunca por ocurrencia).
- `personGender` solo puede estar presente si `type === EntityType.Person` (ADR-060 §2).
- Si `type` es un tipo propio: `replacementMode !== synthetic` y `replacementPreviews.synthetic === ""` (ADR-219 §3).
- Si `formatId` está presente, algún miembro tiene ese `formatId` y el formato pertenece a `type` (ADR-224 §2).
- Si `type` no es `Person`: `replacementMode !== initials` y `replacementPreviews.initials === ""` (ADR-251 §1).
- Si `replacementMode ∈ {placeholder, mask, synthetic, initials}` y `replacementValueUserSet === false`, entonces `replacementPreviews[replacementMode] === replacementValue` (ADR-170 §1, ADR-251 §1).
- `replacementPreviews.placeholderLadder` contiene a `replacementPreviews.placeholder` y no tiene repetidos.

---

## 10. `EntityType`

```ts
export enum EntityType {
  Person = "PERSON",
  Organization = "ORGANIZATION",
  Address = "ADDRESS",
  DNI = "DNI",
  CUIT = "CUIT",
  Phone = "PHONE",
  Email = "EMAIL",
  IBAN = "IBAN",
  CreditCard = "CREDIT_CARD",
  Date = "DATE",
  License = "LICENSE",        // matrícula profesional
  Plate = "PLATE",            // patente
  Custom = "CUSTOM",
}
```

**Tipos propios** (ADR-219). Los campos que identifican el tipo de una entidad usan `EntityTypeId = EntityType | UserEntityTypeId` (`core/Contracts.md` §5.2). Un tipo propio (`"user:<uuid>"`) lo define el usuario con un `UserEntityTypeDefinition`: nombre y, si quiere, las versiones cortas de su etiqueta. Hay dos clases, con la misma forma:

- **guardados**: se crean desde la pantalla de inicio y llegan en `EngineConfig.detection.userTypes` (ADR-223 §2);
- **del documento**: se crean con un documento abierto («Nuevo tipo») por `defineDocumentEntityType`, viven en la sesión de Grouping y se descartan con `DOCUMENT_CLOSED` (ADR-219 §5).

`Custom` se conserva en el enum por compatibilidad, pero la aplicación deja de ofrecerlo (ADR-224 §6).

Cada tipo base tiene:
- Un label internacionalizable (default español en `ui/Components.md`).
- Un formato de `mask` (ej. DNI → `XX.XXX.XXX`).
- Un formato de `placeholder` (`[<TYPE> <NN>]`).
- Una función de síntesis determinista por seed (en `core/Export_Engine.md` o `shared`).

---

## 11. `ReplacementMode`

```ts
export enum ReplacementMode {
  Mask = "mask",              // censura conservando formato: "XX.XXX.XXX"
  Synthetic = "synthetic",    // valor aleatorio válido, determinista por seed
  Placeholder = "placeholder",// "[DNI 01]"
  Redact = "redact",          // bloque negro sólido sobre bbox (render)
  Initials = "initials",      // ADR-251, solo Person: "M.F."
}
```

**Resolución de `replacementValue` por modo**

| Modo | `replacementValue` | Render visual |
|---|---|---|
| `mask` | cadena con formato tipo-dependiente (`XX.XXX.XXX`) | texto censurado sobre bbox |
| `synthetic` | valor sintético válido que preserva formato (`39.123.456`) | texto sintético sobre bbox |
| `placeholder` | `[<LABEL> <NN>]` en uno de **tres niveles** de abreviatura (ADR-057 §1): `[PERSONA 01]` / `[PERS 01]` / `[PRS-01]` | texto placeholder sobre bbox |
| `redact` | `""` (cadena vacía) | bloque negro sólido sobre bbox |
| `initials` | las iniciales de `canonicalValue`: `M.F.`; con dos personas iguales, `M.F. 1` y `M.F. 2` (ADR-251 §2 y §3) | texto sobre bbox |

Default: `placeholder`. Justificación en `adr/ADR-012-Replacement-Modes.md`.

**Tipos propios** (ADR-219 §3): tienen `placeholder`, `mask` y `redact`, y **no** tienen `synthetic`. Su `placeholder` es `[<ETIQUETA> <NN>]`, con la etiqueta de `userTypeLabel(name)` y sus versiones cortas. Su `mask` es `maskByCharacters(canonicalValue)`, que conserva espacios y separadores. Un `synthetic` que llega por el modo por defecto, por una regla global o por reclasificar se resuelve como `placeholder`; pedido por patch o por regla de tipo, se rechaza (`GROUPING_INVALID_PATCH`).

**`initials` solo existe en `Person`** (ADR-251 §4), con la misma forma: en otro tipo, un `initials` que llega por una regla global o por reclasificar se resuelve como `placeholder`, y pedido por patch o por regla de tipo se rechaza (`GROUPING_INVALID_PATCH`).

**Nivel de abreviatura del `placeholder` (ADR-057)**. El nivel se elige **por grupo**, no por ocurrencia: se toma el primer nivel cuyo token entra —estimado— en **todos** los `members` del grupo, y se aplica a todos. La estimación usa `estimateTokenWidth` (`core/Contracts.md` §6) sobre `bbox.width`/`bbox.height`, magnitudes cuya razón es invariante a la escala, así que el nivel no depende del zoom al que se renderice después. Es una **optimización**: la garantía de que el texto no se derrama vive en el render (ADR-058 §1), no acá. `<NN>` nunca se abrevia. Un `replacementValue` editado a mano por el usuario gana siempre y la escalera no lo toca (ADR-057 §7).

Para `type === Person`, el `<LABEL>` depende además de `personGender` (§9): `PERSONA`/`PERS`/`PRS` sin género, `MUJER`/`MUJER`/`MUJ` femenino, `HOMBRE`/`HOMB`/`HOM` masculino (ADR-060 §3). Los otros tres modos no abrevian: el formato de `mask` **es** la información que transmite, un `synthetic` abreviado deja de ser plausible, y `redact` no tiene texto (ADR-057 §6).

---

## 12. `Replacement`

```ts
export interface Replacement {
  readonly groupId: string;
  readonly occurrenceId: string;
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  readonly fragments?: ReadonlyArray<BoundingBox>;  // ADR-074 §1; ausente ≡ [bbox]
  readonly originalValue: string;
  readonly replacementValue: string;
  readonly mode: ReplacementMode;
}
```

**Invariantes**
- `groupId` referencia un `EntityGroup` existente y `enabled === true`.
- `occurrenceId` referencia una `Occurrence` que pertenece a ese grupo.
- `replacementValue` es idéntico para todas las `Replacement` del mismo `groupId` (porque el reemplazo es a nivel grupo).
- Para `mode === "redact"`, `replacementValue === ""` y el render pinta de negro **cada fragmento**, no la envolvente.
- `fragments` se copia del `OccurrenceRef` (`buildPageReplacements`, `export-engine`). **Es el último salto de la cadena y el que importa**: quien pinta usa `fragments ?? [bbox]`. Un reemplazo con N fragmentos tapa los N y dibuja el `replacementValue` **una sola vez**, en el fragmento más ancho (ADR-074 §4/§5); los demás se tapan sin texto. La envolvente nunca se pinta.

---

## 13. `Rule`

```ts
export interface Rule {
  readonly id: string;
  readonly scope: RuleScope;
  readonly target: RuleTarget;
  readonly mode: ReplacementMode;
  readonly priority: number;                  // mayor = mayor prioridad
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type RuleScope = "group" | "type" | "global";

export interface RuleTarget {
  readonly kind: RuleScope;
  readonly groupId?: string;                  // si scope === "group"
  readonly entityType?: EntityTypeId;         // si scope === "type" (EntityTypeId por ADR-219 §1)
}
```

**Resolución de modo efectivo por grupo**

Prioridad descendente:
1. Regla con `scope === "group"` y `target.groupId === group.id` (si existe y está habilitada).
2. Regla con `scope === "type"` y `target.entityType === group.type` (si existe y está habilitada, mayor `priority` gana).
3. Regla con `scope === "global"` (mayor `priority` gana).
4. Modo editado manualmente en el grupo (`group.replacementMode`).
5. Default: `placeholder`.

**Invariantes**
- `priority ∈ [0, 1000]`.
- Si `scope === "group"`, `target.groupId` es obligatorio y `target.entityType` debe ser `undefined`.
- Si `scope === "type"`, `target.entityType` es obligatorio y `target.groupId` debe ser `undefined`.
- Si `scope === "global"`, ambos deben ser `undefined`.
- Una regla de `scope === "type"` sobre un tipo propio no puede tener `mode: synthetic` (ADR-219 §3). Una regla `global` en `synthetic` resuelve `placeholder` en los grupos de tipo propio.

---

## 14. `Annotation`

```ts
export interface Annotation {
  readonly id: string;
  readonly groupId: string;
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  readonly kind: AnnotationKind;
}

export enum AnnotationKind {
  Highlight = "highlight",       // borde color sobre el bbox del grupo
  Replacement = "replacement",   // muestra el replacementValue
  Redact = "redact",             // bloque negro sólido
  Conflict = "conflict",         // marca de conflicto sobre bbox
}
```

**Invariantes**
- `bbox` coincide con el bbox de alguna `OccurrenceRef` de `members` del `groupId`.
- Una ocurrencia con conflicto tiene `AnnotationKind.Conflict` además de su highlight.

---

## 15. `Conflict`

```ts
export interface Conflict {
  readonly id: string;
  readonly groupId: string;
  readonly reason: ConflictReason;
  readonly candidates: ReadonlyArray<ConflictCandidate>;
  readonly resolved: boolean;
  readonly resolvedType?: EntityTypeId; // ADR-083 §3: el tipo con el que quedó clasificado el grupo (antes: resolvedMode); EntityTypeId por ADR-219 §1
  // ADR-174 §1: una ocurrencia manual perdió esta superposición y quedó retenida,
  // esperando que el usuario elija quién gana (ConflictResolveRequested.winner).
  // ADR-175 §1, invariante: heldManual => resolved === false y hay exactamente una
  // ocurrencia retenida. Ningún camino deja resolved: true con heldManual.
  readonly heldManual?: true;
}

export enum ConflictReason {
  Overlap = "overlap",                       // dos entidades comparten bbox
  Disagree = "disagree",                     // Regex y NER asignan tipos distintos al mismo span
  LowConfidence = "low_confidence",          // NER por debajo del umbral
  AmbiguousCanonical = "ambiguous_canonical",// varios aliases con misma frecuencia
}

export interface ConflictCandidate {
  readonly source: DetectionSource;
  readonly entityType: EntityTypeId;        // ADR-219 §1
  readonly confidence: number;
  readonly value: string;
  readonly formatId?: string;               // ADR-222 §2: el formato del candidato, si salió de uno
}
```

**Invariantes**
- `candidates.length ≥ 2`.
- Si `resolved === true`, `resolvedType` es obligatorio (ADR-083 §3).
- Un conflicto sin resolver bloquea el export hasta ser resuelto, en la UI y en el Core (ADR-176 §1). La redacción anterior decía "o ignorado explícitamente": no existe mecanismo para ignorar un conflicto, y se retira.
- Todo conflicto sin resolver apunta a un grupo que existe: la fusión y la división lo reapuntan (ADR-176 §2).
- Dos candidatos de `source: Regex` (ADR-222): nacen resueltos con el ganador del desempate de ADR-222 §3 (propio sobre base, después el más largo, después el que ya estaba). Solo aparecen cuando al menos uno es `formatOrigin: "user"` (ADR-222 §5).

---

## 16. `DetectionSource`

```ts
export enum DetectionSource {
  Regex = "regex",
  NER = "ner",
  OCR = "ocr",                  // OCR no detecta entidades, pero marca la procedencia
  Manual = "manual",            // edición manual del usuario
}
```

---

## 17. `PipelineState` (estado del orquestador)

```ts
export interface PipelineState {
  readonly documentId: string;
  readonly stage: PipelineStage;
  readonly progress: number;                  // 0..1
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly errors: ReadonlyArray<PipelineError>;
  readonly cancelRequested: boolean;
}

export interface PipelineError {
  readonly stage: PipelineStage;               // etapa en la que ocurrió el error
  readonly code: string;                       // EngineErrorCode del error subyacente
  readonly message: string;
  readonly documentId: string;
}

export enum PipelineStage {
  Idle = "idle",
  Importing = "importing",
  Extracting = "extracting",
  OCRing = "ocring",
  Detecting = "detecting",
  Grouping = "grouping",
  Ready = "ready",
  Rendering = "rendering",
  Exporting = "exporting",
  Done = "done",
  Failed = "failed",
  Cancelled = "cancelled",
}
```

---

## 18. `WorkerJob` (unidad de trabajo del pool)

```ts
export interface WorkerJob {
  readonly id: string;                        // UUID v4
  readonly type: WorkerJobType;
  readonly payload: WorkerJobPayload;         // serializable, Transferable donde aplique
  readonly priority: number;                  // mayor = más prioritario
  readonly signalId: string;                  // referencia al AbortController del host
  readonly createdAt: number;
  readonly retries: number;
  readonly maxRetries: number;
  readonly timeoutMs: number;
}

export type WorkerJobType =
  | "pdf-parse"
  | "ocr-page"
  | "ocr-orient" // ADR-164: servicio de orientación serial separado
  | "ner-page"
  | "render-page"
  | "export-page"
  // Pool convert (1.2): sus payloads son los inputs de core/Convert_Engine.md §6
  // (ConvertImageInput y los de Office), que el ConvertWorker valida; no entran
  // en WorkerJobPayload porque /shared no conoce los tipos del motor.
  | "convert-image" // ADR-239
  | "convert-office" // ADR-240
  | "decrypt-office" // ADR-242
  | "align-docx" // ADR-243
  | "office-to-pdf" // ADR-257, pool file-tools
  | "pdf-tool" // ADR-257, pool file-tools
  | "pdf-layout" // ADR-258 §9, pool file-tools-pdf
  | "layout-to-file" // ADR-258 §9, pool file-tools
  | "recode-image" // ADR-258 §9, paso 3, pool file-tools
  | "compare-files"; // ADR-258, pool file-tools
```

Payloads concretos por job (forma exacta de `shared/src/types.ts`; `05_Worker_Architecture.md` §2.1 los tipa `unknown` a nivel de transporte y cada worker los afina a estos — ADR-019; documentados acá por P-10, ADR-034 §7):

```ts
// ADR-164 §2.1-§2.2 (errata sincronizada el 2026-09-30, ronda E B01-F01):
// el job `ocr-orient` existía en `WorkerJobType` con su payload exportado, pero
// la unión no lo admitía. Declaración canónica en `core/Contracts.md` §7.2.
export type WorkerJobPayload =
  | PdfParsePayload
  | OcrPagePayload
  | OcrOrientationPayload
  | NerPagePayload
  | RenderPagePayload
  | ExportPagePayload;

export interface PdfParsePayload {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  readonly pageRange?: ReadonlyArray<number>;
  readonly sourceFormat: SourceFormat; // ADR-238 §3: PdfEngineInput.sourceFormat, que el motor copia al Document (06_Pipeline.md §2)
  readonly readHiddenLayer: boolean; // ADR-245 §3: OcrConfig.readHiddenLayer de la config efectiva; el entry-point lo pasa a PdfEngineInput.readHiddenLayer (precisión del 2026-12-15)
  readonly pageIndexOffset?: number;  // ADR-243 §9, punto 2: las páginas extra de un Word; juntos con pageOrigin o ninguno
  readonly pageOrigin?: "unseen-text";
}

// ADR-244 §7: la relectura del PDF con texto, bajo jobType "pdf-parse" y sin
// WorkerJobType nuevo. El entry-point del PdfWorker la distingue de
// PdfParsePayload por forma (tiene `readExportedText`). El buffer es una
// copia del PDF exportado. Devuelve una entrada de Word por página, sin
// eventos (core/PDF_Engine.md §6).
export interface ReadExportedTextPayload {
  readonly readExportedText: true;
  readonly buffer: ArrayBuffer;
}

export interface OcrPagePayload {
  readonly documentId: string;
  readonly pageIndex: number;
  // ADR-158 §2: imagen CODIFICADA (PNG), no píxeles crudos. Declaración
  // canónica en `core/Contracts.md` §7.1. Se CLONA, no se transfiere: el
  // reintento del pool reusa el buffer (ADR-079).
  //
  // Antes era `imageData: ImageData`, transferida — y antes de eso un
  // `ArrayBuffer` pelado, que no transportaba width/height (errata de
  // ADR-036 §4). El consumidor final, tesseract.js, no acepta píxeles en
  // ningún formato: su `loadImage` convierte toda entrada a bytes de imagen
  // codificada, así que mandarlos crudos obligaba a reconstruir un canvas del
  // otro lado y a encodear igual.
  readonly image: EncodedPageImage;
  readonly orientation: OcrOrientation; // ADR-164 §2.2: requerido; validado, nunca inferido por LSTM
  readonly dpi: number;
  readonly languages: ReadonlyArray<string>;
}

// ADR-046 §3/§5: `text` es el texto de UN BATCH de NerConfig.batchSize palabras
// (la partición la hace NerEngine host-side, que es quien tiene las Word[] para
// el bbox; ADR-024 §2). `quantization` y `wasmPaths` viajan en el job porque el
// kernel es quien carga el modelo y configura Transformers.js contra el origen
// propio (ADR-039), y WorkerPool todavía no transporta INIT con la config real.
export interface NerPagePayload {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly text: string;
  readonly modelId: string;
  readonly quantization: "q8" | "q4" | "f32";
  readonly wasmPaths?: string | NerWasmPaths;
}

export interface RenderPagePayload {
  /** ADR-204: revisión de la página; default 0 para callers sin revisión. */
  readonly interactionRevision?: number;
  readonly documentId: string;
  readonly pageIndex: number;
  readonly kind: "original" | "anonymized";
  readonly mode: "preview" | "full";
  readonly replacements?: ReadonlyArray<Replacement>;
  readonly annotations?: ReadonlyArray<Annotation>;
  readonly scale?: number;
  readonly imageFormat?: "png" | "jpeg";
  // ADR-058 §5: palabras que comparten línea con algún reemplazo de esta página,
  // seleccionadas host-side por una función pura del Orchestrator desde Page.words
  // (precedente de reparto: fuseOcrPage, ADR-041). El kernel las usa para decidir
  // el repintado y saber qué tramo del renglón correr (ADR-210; ya no calibra
  // una tipografía con ellas).
  // Se adjuntan SOLO cuando algún token podría no entrar (estimado con
  // estimateTokenWidth, ADR-057 §5, con margen conservador). Ausente es el caso
  // normal y nunca es un error: sin ellas el kernel cae al shrink-to-fit de
  // ADR-058 §1. Incluye palabras de OCR (source: "ocr") igual que las de PDF.
  readonly lineWords?: ReadonlyArray<Word>;
  // ADR-244 §3: solo kind "anonymized" + mode "full", con output "pdf-text".
  // Las Page.words de la página; el kernel devuelve textVisibility en el
  // resultado del mismo job (core/Render_Engine.md §6).
  readonly visibilityWords?: ReadonlyArray<Word>;
}

// ADR-047 §3: la forma previa ({ documentId, pageIndex, pageImage, metadata })
// era inejecutable — sin `imageFormat` el worker no sabe si llamar embedJpg o
// embedPng, y sin las dimensiones en puntos PDF no puede crear la página. La
// `metadata` se mueve a ExportSavePayload, que es donde la librería de PDF la
// aplica (una vez, al final) en vez de viajar repetida en cada página.
export interface ExportPagePayload {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly pageImage: ArrayBuffer;          // EncodedPageImage.bytes, transferido
  readonly imageFormat: "png" | "jpeg";
  readonly pageWidthPt: number;             // document.pages[i].width
  readonly pageHeightPt: number;            // document.pages[i].height
  // ADR-244 §6: solo con output "pdf-text". La capa de texto invisible de la
  // página, ya decidida por el Export Engine, en el orden de lectura. Ausente
  // o vacía, la página sale sin capa. El worker la escribe con la fuente sin
  // glifos y suma sus caracteres al ToUnicode del documento, que escribe save.
  readonly textLayer?: ReadonlyArray<TextLayerWord>;
}
```

Payloads del transporte real (Hito 10, ADR-036 §4) que **no** agregan `WorkerJobType` nuevos (los `Readonly<Record<WorkerJobType, …>>` de `WorkerPoolConfig` son totales; agregar claves produciría churn mecánico sin valor — lección ADR-035 §4):

```ts
// Mensaje de control broadcast a cada RenderWorker (no es un job encolable;
// buffer CLONADO por worker — 05_Worker_Architecture.md §2.3/§7.4, ADR-030).
export interface LoadDocumentPayload {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  // ADR-050: password de un PDF protegido. El kernel lo usa en getDocument y
  // NO lo retiene; el host sí, para re-primear workers (ADR-043 §5).
  // Nunca en logs ni eventos (08_Security_Model.md §6).
  readonly password?: string;
}

// Control broadcast simétrico a load-document (ADR-043 §4): libera el
// PDFDocumentProxy de ese documento en cada RenderWorker a mitad de sesión
// (DOCUMENT_CLOSED). Idempotente, sin transfer. Los controles viajan como RUN
// con jobType "render-page" directo a cada worker, sin cola; el entry-point
// discrimina por forma en el orden de ADR-043 §4.
export interface UnloadDocumentPayload {
  readonly documentId: string;
}

// Rasterización para OCR (ADR-034 §1). Viaja bajo jobType "render-page",
// prioridad 90/40 (espejo de ocr-page), timeouts/retries de render-page.
export interface RasterizePagePayload {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly scale: number;
  readonly region?: BoundingBox;              // ADR-065 §5; ausente = página entera
}

// Página de leyenda del export (ADR-059 §5). Viaja bajo jobType "render-page",
// sin WorkerJobType nuevo, y es el QUINTO caso de la discriminación por forma del
// entry-point (ADR-043 §4) — se reconoce por `"rows" in payload`.
// Es el único payload de render-page SIN documentId: no corresponde a ninguna
// página de ningún PDF, es un dibujo puro sobre un OffscreenCanvas en blanco.
// Sin pageProxy, sin pdfjs, sin cache LRU, sin supersede, sin eventos — mismo
// perfil que RasterizePagePayload (ADR-034 §1).
export interface RenderLegendPayload {
  readonly rows: ReadonlyArray<MarkerLegendRow>;
  readonly startRow: number;                  // ADR-219 §6: primera fila de esta página
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly imageFormat?: "png" | "jpeg";
}

// ADR-243 §9, punto 4: tapar una parte de imagen del Word. Viaja bajo jobType
// "render-page", sin WorkerJobType nuevo, y es el SEXTO caso de la
// discriminación por forma del entry-point (ADR-043 §4): se reconoce por
// `"covers" in payload`. Sin documentId, con el mismo perfil que
// RenderLegendPayload. Los bytes se clonan. Responde CoveredImagePart.
export interface CoverImagePartPayload {
  readonly bytes: ArrayBuffer;
  readonly mime: string;
  readonly covers: CoverImagePartInput["covers"];
}

// ADR-219 §6: el kernel dibuja una página por job, con las filas que entran
// enteras desde startRow (siempre al menos una), y dice cuántas dibujó. El host
// repite hasta dibujarlas todas.
export interface RenderLegendPageResult {
  readonly image: EncodedPageImage;
  readonly rowsDrawn: number;                 // ≥ 1
}

// Job final del ExportWorker bajo jobType "export-page": aplica la metadata (ya
// sanitizada en host, ADR-047 §1) y su COMPLETED devuelve el ArrayBuffer del PDF
// transferido; DISPOSE solo libera (05 §7.5, ADR-036 §4). El entry-point
// discrimina append vs save por forma: `"pageImage" in payload` (ADR-047 §3).
export interface ExportSavePayload {
  readonly documentId: string;
  readonly metadata: ExportMetadata;
  // ADR-059 §6: página de leyenda YA RASTERIZADA (la produce render-engine vía
  // RenderPageProvider.renderLegend, mediado por el Orchestrator). El assembler la
  // embebe con embedPng/embedJpg + addPage + drawImage, igual que una página del
  // documento — el export sigue siendo 100% imagen, sin excepciones.
  // Ausente cuando ExportOptions.includeMarkerLegend === false, o cuando no quedó
  // ninguna fila tras el filtro de §2 (en ese caso no se agrega página).
  // Viaja en `save` y no en `append-page` porque se aplica una sola vez al final,
  // igual que la metadata (ADR-047 §3), y no tiene pageIndex del que ser idempotente.
  // ADR-219 §6: una o más páginas de leyenda, en orden. Antes era una sola
  // (legendImage): con tipos propios las filas no tienen tope.
  readonly legendImages?: ReadonlyArray<EncodedPageImage>;
  readonly legendPageWidthPt?: number;
  readonly legendPageHeightPt?: number;
  // ADR-246 §3: la conformidad PDF/A, que el host elige según la salida
  // ("2B" con pdf-image, "2U" con pdf-text). Ausente sin PDF/A. El ensamblador
  // llama a convertToPDFA({ conformance }) antes de save, y no ve ExportOptions.
  readonly pdfA?: "2B" | "2U";
}

// ADR-059 §3: la entrada de la leyenda NO tiene ningún campo capaz de transportar
// contenido del documento — no hay canonicalValue, no hay originalValue, no hay
// Document. Filtrar un valor original a la leyenda no requiere disciplina del
// implementador: requiere cambiar este tipo. Mismo mecanismo que
// `includeOriginalMetadata: false` de ADR-009 (garantía por tipos, no por convención).
export interface MarkerLegendEntry {
  readonly type: EntityTypeId;                // ADR-219 §6: también un tipo propio, con su nombre en la fila
  readonly prefixes: ReadonlyArray<string>;   // p. ej. ["PERSONA", "PERS", "PRS"]
  readonly markerCount: number;
}

// ADR-059 §5: lo que efectivamente cruza a render-engine. Strings YA COMPUESTOS:
// el kernel dibuja texto y no ve EntityType ni EntityGroup, así que no gana ninguna
// dependencia semántica sobre el dominio de entidades. La proyección
// MarkerLegendEntry -> MarkerLegendRow vive host-side (buildMarkerLegend).
// ADR-061 §3/§6: pedido de agregado manual. Las tres vías de entrada —diálogo,
// selección sobre el canvas del original, resultado del buscador— construyen el
// mismo objeto; solo cambia de dónde sale el `value`.
export interface ManualEntityRequest {
  readonly value: string;
  readonly entityType: EntityTypeId;          // ADR-219 §1: también un tipo propio o del documento
}

// ADR-061 §8: resultado del buscador del visor. Es la MISMA búsqueda literal que
// alimenta el agregado manual, con otra salida — no una implementación paralela.
export interface TextMatch {
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  readonly text: string;
  readonly wordSpan: WordSpan;
}

export interface MarkerLegendRow {
  readonly prefixes: string;    // "PERSONA, PERS, PRS"
  readonly typeName: string;    // "Persona" (label de nivel 0 de ADR-057 §2, en título)
  readonly countLabel: string;  // "7 marcadores"
}

// Salida del kernel del NerWorker (COMPLETED { spans }, ADR-046 §1): spans de
// entidad ya agregados desde los tokens BIO, con offsets relativos al texto del
// batch. Sin bbox, sin wordSpan y sin id: el mapeo a Occurrence lo hace
// NerEngine en el host, que es quien tiene las Word[] de la página.
export interface NerKernelSpan {
  readonly entityType: EntityType;
  readonly value: string;
  readonly normalizedValue: string;
  readonly confidence: number;              // ∈ [0,1], promedio de los tokens del span
  readonly startIndex: number;              // relativo al texto del batch
  readonly endIndexExclusive: number;
}

// Ciclo de vida del modelo NER reportado por el kernel en PROGRESS.partial
// (ADR-046 §4): telemetría de transporte, NO eventos de dominio. El motor la
// traduce en host a NER_MODEL_LOADING / NER_MODEL_READY (uno por instancia) /
// logger.warn. El fraction de descarga viaja en PROGRESS.progress ∈ [0,1].
export type NerKernelProgress =
  | { readonly phase: "model-loading"; readonly modelId: string }
  | { readonly phase: "model-ready"; readonly modelId: string }
  | { readonly phase: "model-load-retry"; readonly modelId: string; readonly reason: string };
```

Ver `05_Worker_Architecture.md` para el detalle de cada job.

---

## 19. `ExportOptions` y `ExportMetadata`

Definidos originalmente en `adr/ADR-009-Export-Strategy.md`; se documentan acá formalmente
(ADR-032 §4; P-10 exige que todo tipo publicado esté documentado en Contracts.md o en un doc
canónico). Forma exacta del código (`shared/src/types.ts`):

```ts
export interface ExportOptions {
  readonly imageFormat: "png" | "jpeg";
  readonly jpegQuality: number;             // 0..1, default 0.85
  readonly dpi: number;                     // default 150; 300 para "alta calidad"
  readonly includeOriginalMetadata: false;  // SIEMPRE false; el tipo lo fuerza (garantía por tipos, ADR-009)
  readonly title?: string;                  // opcional, metadata nueva
  readonly filename: string;                // default "anonimizado.pdf"
  // ADR-059 §1: página final con la referencia `prefijo → tipo` de los marcadores
  // que ADR-057 pudo abreviar. Default false: sin el flag, el export no cambia en
  // nada. Con el flag, el PDF suma al final las páginas de la referencia (una
  // o más, ADR-219 §6), después de las del documento que salen en un PDF: las
  // de origin "unseen-text" no salen (ADR-243 §4). ADR-243 §10.1: con output
  // "docx", la referencia va como una tabla al final del Word limpio.
  readonly includeMarkerLegend: boolean;    // default false
  // ADR-190 §5: páginas que se exportan enteramente negras, con sus mismas
  // dimensiones, sin pedir su render. Fuera de rango → InvalidInputError;
  // duplicados se ignoran; ausente o vacío → export idéntico al previo.
  readonly coveredPages?: ReadonlyArray<number>;
  // ADR-238 §5: la salida, obligatoria. Qué salidas admite cada formato de
  // origen: exportOutputsFor (core/Contracts.md §5.3).
  readonly output: ExportOutput;
  // ADR-238 §5: variante PDF/A de una salida PDF. true con output "docx" →
  // InvalidInputError. ADR-246 §2: el nivel lo fija la salida, PDF/A-2B con
  // pdf-image y PDF/A-2U con pdf-text; el usuario no lo elige. Enmienda de
  // ADR-246 §2 (2026-12-11): el cliente manda siempre true con pdf-image y
  // pdf-text; false sigue siendo válido para el Core.
  readonly pdfA: boolean;
}

export interface ExportMetadata {
  readonly producer: "Anonly";
  readonly creator: "Anonly";
  readonly creationDate: Date;
  readonly title?: string;
}
```

Sin `author`, `subject`, `keywords` ni XMP del original (`08_Security_Model.md` §5). Con `pdfA: true`, el fork escribe un XMP de cero, copiado de estos campos, más la parte y el nivel (ADR-246 §4).

**Validación de la salida** (ADR-238 §5), en el Export Engine, con `InvalidInputError` y sin exportar:
- un `output` que no está en `exportOutputsFor(document.sourceFormat)`;
- `pdfA: true` con `output: "docx"`;
- `output: "docx"` con `document.docxUnavailable` presente (ADR-243 §7);
- un `filename` que no termina en `exportExtension(output)`, sin importar mayúsculas.

`filename` sigue siendo el nombre completo; la UI lo arma con el nombre y la extensión elegida. Qué significa cada salida lo fija su ADR: `pdf-image` es el export de ADR-009, sin cambios; `pdf-text` es el de ADR-244; `docx` es el Word limpio de ADR-243; y `pdfA: true` es la variante PDF/A de ADR-246. Hasta que su frente de `Plan_1.2.md` §9 las implementa, el Export Engine rechaza `pdf-text`, `docx` y `pdfA: true` con `InvalidInputError` (regla de transición de ADR-238 §5, `core/Export_Engine.md` §9). Es un estado de la branch de trabajo.

---

## 20. Referencias

- `core/Contracts.md` — definiciones TypeScript exactas.
- `04_Event_System.md` — eventos que transportan estos tipos.
- `05_Worker_Architecture.md` — `WorkerJob` detallado.
- `06_Pipeline.md` — ciclo de vida de los datos en el pipeline.
- `adr/ADR-008-Immutability.md` — por qué todo es inmutable.
- `adr/ADR-011-Grouping-First.md` — por qué la UI opera sobre grupos.
- `adr/ADR-012-Replacement-Modes.md` — por qué 4 modos.
