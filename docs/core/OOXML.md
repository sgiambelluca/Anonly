<!-- CONTEXT: scope=paquete-ooxml | dependencias=core/Contracts.md,core/Convert_Engine.md,core/Export_Engine.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,roadmap/formatos/Word_Limpio_Escritura_2026-11-24.md,roadmap/formatos/Word_Limpio_Alineacion_2026-11-24.md | audiencia=IA-implementador | fase=1.2 -->

# OOXML — Spec del paquete puro

> Limpia un Word al entrar, lee su texto, lo alinea con el de las páginas y,
> al exportar, escribe y verifica el Word limpio (ADR-243). No es un motor:
> no emite eventos, no recibe `ctx` y no hace E/S. Lo usan el Convert Engine
> al entrar y el Export Engine al exportar.

**Paquete**: `@anonly/ooxml`
**Ubicación**: `packages/anonymization-core/ooxml/`
**`EngineId`**: ninguno. Es un paquete puro, como `@anonly/shared`
(ADR-243 §2).

---

## 1. Objetivo

Que el Word que la app muestra y el Word limpio que exporta salgan del mismo
paquete, armado con una lista cerrada de partes, y que nada que no esté en
esa lista llegue al archivo exportado. El paquete hace las cinco cosas que
necesita eso:

1. armar el paquete limpio desde el `.docx` que entra (§6.2);
2. alinear el texto de ese paquete con el de las páginas que dibujó
   LibreOffice (§6.3), y ubicar sus imágenes (§6.4);
3. guardar esa alineación en bytes, para que viaje hasta el export (§6.5);
4. al exportar, ubicar cada reemplazo en el XML y escribir el Word limpio
   (§6.6 y §6.7);
5. verificar el Word limpio antes de entregarlo (§6.8).

Desde la 1.3 hace además algo separado de eso: arma un Word, un Excel, un
Markdown o un texto con la forma de las páginas de un PDF (§6.9, ADR-257 §5).
Los dos caminos solo comparten el ZIP y el escape de XML.

---

## 2. Responsabilidades

- Leer y escribir ZIP con `DecompressionStream` y `CompressionStream`
  (`deflate-raw`), más un CRC32 propio.
- Tokenizar el XML y editarlo en el lugar, sin `DOMParser`, que en un Worker
  no existe.
- Aplicar la lista cerrada de ADR-243 §1: lo que queda, lo que se va y lo que
  se resuelve (cambios aceptados, campos congelados).
- Leer el texto del paquete con el mapa de cada carácter a su lugar del XML.
- Alinear en dos pasadas, el cuerpo con patience diff y lo demás por unidad,
  y devolver los pedazos que ninguna página dibuja.
- Armar el `.docx` chico de las páginas del texto que no se ve (ADR-243 §4).
- Comparar las miniaturas de las imágenes que dibujan las páginas con las de
  `word/media`.
- Ubicar los reemplazos, escribir el Word limpio (en su lugar y por valor) y
  verificarlo, todo en tiempo lineal (ADR-243 §5, paso 7).

---

## 3. Fuera de alcance

- **Decodificar o codificar píxeles.** Lo hace quien lo usa:
  - el Convert Engine recodifica las imágenes al limpiar y arma las
    miniaturas de `word/media`, con `createImageBitmap` y `OffscreenCanvas`;
  - el Render Engine tapa una imagen al exportar (ADR-243 §9, punto 4).

  Este paquete recibe un recodificador inyectado (§6.2) y bytes ya
  codificados.
- **Convertir con LibreOffice** o leer un PDF. Las palabras y las imágenes
  de cada página le llegan como datos (`Word`, `DrawnImage`).
- **Descifrar** un Office: lo hace el Convert Engine (ADR-242).
- **Leer un Excel o un PowerPoint.** El camino del Word limpio trabaja solo con
  `.docx`. Un `.xlsx` se escribe, no se lee (§6.9).
- **Detectar** datos: recibe los `Replacement` ya armados.
- Emitir eventos, recibir `ctx`, loguear, medir el tiempo o cancelar. El
  motor que lo llama controla el plazo y la cancelación.

---

## 4. Dependencias permitidas

- `@anonly/shared`: solo tipos (`Word`, `Page`, `Replacement`,
  `BoundingBox`, `DrawnImage`, `ReplacementMode`, `MarkerLegendRow`,
  `LayoutPage` y los suyos, `ExcelSheetsMode`).
- Las APIs estándar que existen en un Worker y en Node 22:
  `DecompressionStream`, `CompressionStream`, `TextEncoder`, `TextDecoder`.

Ninguna dependencia externa (R-12, ADR-243 §2).

---

## 5. Dependencias prohibidas

- Cualquier motor (`@anonly/*-engine`), `@anonly/event-system` y el façade.
- `react`, `react-dom`, `apps/react-client`.
- `DOMParser`, `XMLSerializer`, `document`, `window`, `OffscreenCanvas` y
  `createImageBitmap`.
- `pdfjs-dist`, `pdf-lib`, `utif2` y cualquier paquete npm de ZIP, XML u
  Office.
- Node builtins, red y `console.*` (P-4, P-6, P-7).

---

## 6. Interfaces públicas

```ts
// §6.1
export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
}
export function readZip(bytes: ArrayBuffer): Promise<ReadonlyArray<ZipEntry>>;
export function writeZip(entries: ReadonlyArray<ZipEntry>): Promise<ArrayBuffer>;

// §6.2
export interface ImageRecoder {
  // Recodifica desde los píxeles, sin EXIF, XMP ni perfil de color. crop, si
  // está, es el a:srcRect en fracciones (0..1) de cada borde, y se aplica de
  // verdad. Un GIF devuelve PNG con el primer cuadro; un TIFF, PNG.
  recode(input: {
    readonly bytes: Uint8Array;
    readonly mime: string;
    readonly crop?: { readonly l: number; readonly t: number; readonly r: number; readonly b: number };
  }): Promise<{ readonly bytes: Uint8Array; readonly mime: "image/png" | "image/jpeg" }>;
}
export interface CleanDocxResult {
  readonly package: ArrayBuffer;   // el paquete limpio
  readonly textLength: number;     // caracteres del texto que lee §6.3
  // ADR-243 §10.2: una marca de agua o un WordArt con texto en el paquete
  // limpio. Ver §6.2.
  readonly figureText: boolean;
}
export function cleanDocx(original: ArrayBuffer, recoder: ImageRecoder): Promise<CleanDocxResult>;

// §6.3
export type UnseenLabel =
  | "Cuadro de texto" | "Celda" | "Encabezado" | "Pie"
  | "Nota al pie" | "Nota al final" | "Texto que no se dibujó";
export interface UnseenPiece {
  readonly label: UnseenLabel;
  readonly text: string;
}
export interface DocxAlignResult {
  readonly alignment: DocxAlignment;          // opaco; se guarda con §6.5
  readonly unseenPieces: ReadonlyArray<UnseenPiece>; // en orden del XML
}
export function alignDocx(
  cleanPackage: ArrayBuffer,
  pages: ReadonlyArray<ReadonlyArray<Word>>,
): Promise<DocxAlignResult>;
export function buildUnseenDocx(pieces: ReadonlyArray<UnseenPiece>): Promise<ArrayBuffer>;

// §6.4
export interface MediaPart {
  readonly partName: string;       // p. ej. "word/media/image3.png"
  readonly mime: string;
  readonly bytes: Uint8Array;
}
export function listMediaParts(cleanPackage: ArrayBuffer): Promise<ReadonlyArray<MediaPart>>;
export function matchImages(
  alignment: DocxAlignment,
  drawn: ReadonlyArray<DrawnImage>,
  media: ReadonlyArray<{ readonly partName: string; readonly thumbnail: Uint8Array }>, // 16 × 16 RGBA
): DocxAlignment;                  // la misma alineación, con las imágenes ubicadas

// §6.5
export interface DocxAlignment { readonly __brand: "DocxAlignment" } // opaco fuera del paquete
export function encodeAlignment(alignment: DocxAlignment): ArrayBuffer;
export function decodeAlignment(bytes: ArrayBuffer): DocxAlignment;

// §6.6
export interface ImageCoverRequest {
  readonly partName: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  // Las tapas en píxeles de la parte, ya con la transformación inversa.
  readonly covers: ReadonlyArray<{
    readonly bbox: BoundingBox;
    readonly replacementValue: string;
    readonly mode: ReplacementMode;
  }>;
}
export interface DocxReplacementPlan {
  readonly unlocated: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox }>;
  readonly imageCovers: ReadonlyArray<ImageCoverRequest>;
  // y el plan de texto, opaco, que consume writeCleanDocx
}
export function planDocxReplacements(input: {
  readonly cleanPackage: ArrayBuffer;
  readonly alignment: DocxAlignment;
  readonly pages: ReadonlyArray<Page>;            // las del Document, con las de origin "unseen-text"
  readonly replacements: ReadonlyArray<Replacement>;
  // Precisión del 2026-12-13: las páginas de ExportOptions.coveredPages
  // (ADR-190 §5). Cada imagen ubicada que dibujan va entera a imageCovers;
  // sus palabras las pasa el Export Engine como reemplazos redact (Export §10.1).
  readonly coveredPages?: ReadonlyArray<number>;
}): Promise<DocxReplacementPlan>;

// §6.7
export function writeCleanDocx(input: {
  readonly cleanPackage: ArrayBuffer;
  readonly plan: DocxReplacementPlan;             // con unlocated vacío
  readonly coveredImages: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly mime: "image/png" | "image/jpeg" }>;
  // ADR-243 §10.1: las filas de la hoja de referencia de marcadores. Ausente
  // o vacío, no se agrega nada.
  readonly legendRows?: ReadonlyArray<MarkerLegendRow>;
}): Promise<ArrayBuffer>;

// §6.8
export type DocxVerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly check: "value" | "part" | "structure" };
export function verifyCleanDocx(
  docx: ArrayBuffer,
  originalValues: ReadonlyArray<string>,
): Promise<DocxVerifyResult>;

// §11
export type OoxmlErrorReason = "zip" | "xml" | "structure" | "alignment";
export class OoxmlError extends Error {
  readonly reason: OoxmlErrorReason;
}
```

Los tipos de este paquete no son de `Contracts.md`: no cruzan entre motores
como tipos. La alineación cruza como `ArrayBuffer` (§6.5) y el Orchestrator
no la lee (ADR-243 §9, punto 1).

### 6.1 ZIP

- Lee el directorio central, no los encabezados locales. Admite `stored` y
  `deflate`; otro método es `OoxmlError("zip")`.
- Rechaza un nombre con `..`, con barra inicial o repetido, y un tamaño
  descomprimido que no coincide con el declarado: `OoxmlError("zip")`.
- Escribe con `deflate-raw` y CRC32 propio, sin comentarios, sin campos
  extra y con la fecha fija `1980-01-01 00:00`, para que dos escrituras del
  mismo contenido den los mismos bytes.

### 6.2 `cleanDocx`

Aplica ADR-243 §1 tal cual. La lista es cerrada: lo que no está en «queda»
no entra.

- **Queda**: `word/document.xml`, estilos, numeración y tema; `fontTable.xml`
  sin fuentes incrustadas; `settings.xml` con una lista blanca de elementos;
  los encabezados y pies que se usan (`headerReference`, `titlePg`,
  `evenAndOddHeaders`); las notas que alguna referencia usa; las imágenes
  ráster recodificadas con el `ImageRecoder`; las vectoriales (EMF, WMF, SVG)
  sin sus metadatos; los gráficos sin su libro incrustado; los diagramas; y
  `[Content_Types].xml` y las relaciones, rearmados con lo que queda.
- **Se va**: todo lo demás de la lista de ADR-243 §1, incluidos `docProps`,
  `customXml` y `w:dataBinding`, comentarios y `people.xml`, glosario,
  macros, OLE (su vista previa queda como imagen), ActiveX, `webSettings`,
  `mc:Fallback`, `w:rsid*`, `w14:paraId`, `w14:textId`, `w15:docId`, de
  `settings.xml` `w:rsids`, `w:docVars`, `w:attachedTemplate`, `w:mailMerge`
  y la protección, el texto oculto (también por estilo), los destinos
  externos de los hipervínculos, los marcadores que no referencia un
  `w:anchor` (los que quedan se llaman `_bm1`, `_bm2`…), `descr` y `title`
  de las imágenes, el nombre de cada objeto (pasa a «Objeto N») y las partes
  de un tipo de relación desconocido.
- **Se resuelve**: los cambios se aceptan (lo insertado entra; lo borrado,
  las filas borradas y los cambios de formato salen), y los campos se
  congelan a su resultado guardado, salvo `PAGE`, `NUMPAGES`, `SECTIONPAGES`
  y `SECTION`.
- **Después del recodificador**, se sacan de un JPEG los segmentos `APP1` a
  `APP15` y `COM` antes del scan, porque el codificador de Chromium agrega un
  perfil sRGB (ADR-243 §1). En un PNG no quedan `iCCP`, `eXIf`, `tEXt`,
  `zTXt`, `iTXt` ni `tIME`.
- **Vectoriales**: en un EMF se vacía la descripción de la cabecera y se
  quitan los registros de comentario que no son EMF+; en un SVG, `metadata`,
  `title`, `desc` y los comentarios.

- **`figureText`** (ADR-243 §10.2): se calcula sobre el paquete limpio, en
  el cuerpo, los encabezados y los pies que quedan. Es `true` si hay:
  - un `v:textpath` con `string` no vacío (la marca de agua de Word y el
    WordArt de VML);
  - o un `wps:wsp` con texto cuyo `wps:bodyPr` tiene un `a:prstTxWarp` con
    `prst` distinto de `textNoShape` (el WordArt de DrawingML).

Si el paquete no es un `.docx` válido (falta `word/document.xml`, el
contenido no es XML bien formado), `OoxmlError("structure")` o `("xml")`.

### 6.3 `alignDocx` y `buildUnseenDocx`

ADR-243 §3 y §4.

- **El texto del paquete**: el lector recorre el cuerpo, los encabezados y
  pies, las notas, los cuadros de texto, las formas y las ecuaciones
  (`m:t` partido en runs incluido), con tabulaciones, saltos y símbolos. Cada
  carácter sabe su parte, su nodo y su posición.
- **El texto de las páginas**: las palabras de `pages` en orden, unidas como
  `Page.text`.
- **Dos pasadas**:
  1. el cuerpo contra todas las páginas, con anclas únicas (patience diff);
  2. lo que no es cuerpo contra lo que quedó sin par, por unidad. Una unidad
     que aparece en muchas páginas, como un encabezado, apunta siempre al
     mismo lugar del XML.
- **Lo que no se puede decidir no se elige**: queda ambiguo, con todos sus
  candidatos (§6.6). Precisión del 2026-12-13: la alineación guarda los
  candidatos de las palabras de 5 caracteres o más repetidas hasta 16 veces;
  para las más cortas o más repetidas, la red es el reemplazo por valor de
  §6.7, que alcanza a toda copia idéntica, y `verifyCleanDocx`, que falla
  cerrado si queda alguna.
- **El documento completo de una vez**, sin tramos de páginas (ADR-243 §3).
- **Los pedazos**: tramos consecutivos del texto del paquete sin par en las
  páginas, sin contar los que no tienen letras ni dígitos, ni los resultados
  guardados de `PAGE`, `NUMPAGES`, `SECTIONPAGES` y `SECTION`. Cada pedazo
  lleva la etiqueta de dónde viene, y la alineación guarda su rango en el
  XML.
- **`buildUnseenDocx`**: un `.docx` mínimo, A4, con un párrafo por pedazo:
  la etiqueta en negrita, «: » y el texto, en Liberation Sans 11 pt. Sin
  `docProps` ni nada que no haga falta para que LibreOffice lo abra.

### 6.4 Imágenes

- `listMediaParts` devuelve las partes de `word/media` del paquete limpio.
- `matchImages` compara cada `DrawnImage` con cada miniatura de `word/media`,
  probando los 8 giros y espejos, porque LibreOffice hornea el giro y el
  espejo en los píxeles (ADR-243 §5, paso 5). Un giro que no es múltiplo de
  90° se toma del XML del dibujo.
- **Sin ambigüedad**, la imagen queda ubicada en una parte. **Con varias
  partes iguales**, queda ubicada en todas. **Sin ninguna**, queda sin
  ubicar, y una tapa sobre ella cuenta como reemplazo sin ubicar (§6.6).

### 6.5 El formato de la alineación

- Bytes versionados: un encabezado con la versión del formato y, después, el
  mapa de cada carácter de las páginas a su lugar del XML, los pedazos con su
  etiqueta, su texto y su rango, y las imágenes ubicadas con su
  transformación.
- Solo lo escribe `encodeAlignment` y solo lo lee `decodeAlignment`. Ningún
  otro paquete interpreta esos bytes.
- `decodeAlignment` de una versión que no conoce, o de bytes truncados, es
  `OoxmlError("alignment")`.
- Ocupa del orden de 10 bytes por carácter del documento; no guarda el texto
  del cuerpo, que ya está en el paquete y en las páginas.

### 6.6 `planDocxReplacements`

ADR-243 §5, pasos 1, 2, 5 y 6.

1. **Cada `Replacement` se ubica por sus palabras**: las palabras de su
   página que tocan sus fragmentos (`fragments ?? [bbox]`), su posición en el
   texto de la página, y la alineación hasta el XML.
   - **En una página del documento**: por el mapa de la alineación.
   - **En una página `origin: "unseen-text"`**: se alinea el texto de esa
     página con el de los pedazos que guarda la alineación, en orden, y de
     ahí al rango de cada pedazo.
   - **Ambiguo entre copias idénticas**: se reemplazan todas.
   - **Si algún carácter no llega al XML**, el reemplazo queda en
     `unlocated`. Un reemplazo a medias no existe.
2. **Un reemplazo sobre palabras de OCR adentro de una imagen ubicada** es
   una tapa de imagen: va a `imageCovers` con su caja pasada a píxeles de la
   parte por la transformación inversa. Si la parte se usa en dos dibujos,
   queda tapada en los dos.
3. **Queda en `unlocated`**:
   - una tapa sobre una imagen sin ubicar;
   - una tapa sobre el texto de una imagen vectorial, que está adentro de la
     imagen (ADR-243 §1).
4. **El texto del reemplazo** es `replacementValue`. En modo `redact` es un
   bloque de `█` (U+2588) del largo del `originalValue`, contado en
   caracteres (code points), espacios incluidos (ADR-243 §5, paso 6).

### 6.7 `writeCleanDocx`

ADR-243 §5, pasos 3, 4 y 7.

- **Precondición**: `plan.unlocated` vacío, y cada `imageCovers[i].partName`
  presente en `coveredImages`. Si no, `OoxmlError("structure")`: el Export
  Engine no llega acá con un reemplazo sin ubicar.
- **En su lugar**: el texto del reemplazo toma el formato del primer run del
  tramo; los demás runs pierden ese texto, con sus tabulaciones, saltos,
  guiones no separables y símbolos.
- **Por valor**: cada `originalValue` se reemplaza, además, en todo el XML
  que queda, con límites de palabra: en el texto de cada párrafo cruzando
  runs, en cada nodo de texto, y en los atributos que llevan texto
  (`v:textpath@string`, `w:alias`, `w:tag`, `w:lvlText`, `w:listItem`), en
  todas las partes, también gráficos y diagramas. Va el mismo texto de
  reemplazo que su grupo.
- **Lineal**: cada valor se busca solo donde empieza un token igual a su
  primer token, con un índice por token.
- **Imágenes**: los bytes de `coveredImages` reemplazan a los de su parte, y
  se vuelven a sacar los segmentos de §6.2.
- **La hoja de referencia** (ADR-243 §10.1): con `legendRows` no vacío,
  agrega al final del cuerpo, antes del `w:sectPr` final, un párrafo con un
  salto de página, un párrafo con «Anonimizado con Anonly — Referencia de
  marcadores» en negrita, y una tabla de tres columnas, «Marcadores»,
  «Tipo» y «Cantidad», con una fila de encabezado en negrita y una fila por
  `MarkerLegendRow` (`prefixes`, `typeName`, `countLabel`). Formato directo,
  con bordes simples, sin estilos nuevos en `styles.xml`. Se escribe después
  de los reemplazos, así que ni el reemplazo por valor la toca.
- Escribe con `writeZip` (§6.1).

### 6.8 `verifyCleanDocx`

ADR-243 §6. **Es independiente del lector**: recorre todas las partes con
su propio paso por el XML y no usa nada de §6.3.

- **`check: "value"`**: algún `originalValue`, normalizado (NFKC, minúsculas,
  espacios colapsados), aparece como hallazgo:
  - **dónde**: en cada nodo de texto de cada parte, salvo una lista negra de
    nodos que no son texto (`w:instrText`, `w:delInstrText`, `wp:posOffset`,
    `wp:align`, `wp14:pct*`, `cdr:x`, `cdr:y`, `c:f`, `c:formatCode`,
    `c:separator`); en el texto de cada párrafo, armado con `w:t`,
    `w:delText`, `a:t`, `m:t` y `c:v`; y en los atributos con texto de §6.7.
    Un nodo de texto que la lista negra no nombra cuenta igual;
  - **qué es un hallazgo**: un valor con letras, sin letra ni número a los
    costados; un valor numérico (solo dígitos y separadores, con 5 o más
    dígitos), comparando solo sus dígitos y sin otro dígito a los costados.
    Una subcadena de una palabra más larga, un valor de enumeración o el
    nombre de una parte no son hallazgo.
- **`check: "part"`**: una parte fuera de la lista de §6.2, una relación
  externa, o una relación de un tipo que la lista no conoce.
- **`check: "structure"`**: un `w:rsid*`, `w:ins`, `w:del`, `w:moveFrom`,
  `w:moveTo`, `mc:Fallback` o comentario; un marcador que no se llama
  `_bmN`, o con id repetido o sin par; un hipervínculo sin `w:anchor`; un
  `a:srcRect`; un JPEG con `APP1` a `APP15` o `COM`, o un PNG con los trozos
  de §6.2.
- **Lineal**, con el mismo índice por token que §6.7.

El resultado no lleva el valor ni dónde apareció.

### 6.9 De las páginas de un PDF a un archivo

ADR-257 §5 y §6, ADR-258 §1 y §6. Cinco escritores sobre una misma lectura:

```ts
export function buildDocxFromPages(pages: ReadonlyArray<LayoutPage>): Promise<ArrayBuffer>;
export interface XlsxResult {
  readonly bytes: ArrayBuffer;
  readonly tableCount: number;      // 0: no hay tablas, y bytes está vacío
}
export function buildXlsxFromPages(
  pages: ReadonlyArray<LayoutPage>,
  sheets: ExcelSheetsMode,
): Promise<XlsxResult>;
export function buildMarkdownFromPages(pages: ReadonlyArray<LayoutPage>): string; // "" si no hay texto
export function buildTextFromPages(pages: ReadonlyArray<LayoutPage>): string;     // "" si no hay texto
export function buildPptxFromPages(pages: ReadonlyArray<LayoutPage>): Promise<ArrayBuffer>; // §6.9.5

// Para comparar dos archivos (Convert_Engine.md §6.19).
export interface PlainWord {
  readonly text: string;
  readonly pageIndex: number;
  readonly bbox: BoundingBox;
  readonly paragraph: number;       // crece en cada párrafo o celda
  readonly confidence?: number;     // solo con OCR
}
export interface PlainWords {
  readonly body: ReadonlyArray<PlainWord>;      // en orden de lectura
  readonly furniture: ReadonlyArray<PlainWord>; // encabezado y pie, una vez y sin el número de página
}
export function readPlainWords(pages: ReadonlyArray<LayoutPage>): PlainWords;
```

Los tipos de entrada están en `Contracts.md` §3.6.1. El código va en `src/layout/`: primero se arma un modelo
(`readBlocks`, interno) y los cinco escritores salen de él. Así, una tabla es la misma tabla en todos.

#### 6.9.1 El modelo

Por página, en este orden:

1. **Páginas con OCR** (`ocrWords` presente): los textos son las palabras del OCR, en Arial. Una hoja escaneada casi
   nunca está derecha: la inclinación es la que más junta los pies de las palabras (hasta 3,5°, con 20 palabras o más),
   y se corrige antes de armar los renglones. Las imágenes y los trazos de la hoja se corren con ella. El cuerpo sale del alto de la
   tinta y de las letras que tiene la palabra: «casa» ocupa menos alto que «Pago» con el mismo cuerpo. Si el alto da un
   cuerpo 35 % más grande que el ancho, vale el del ancho: la caja trae un pedazo del renglón vecino. Vale el del
   renglón, a medio punto, y el de la página si difieren menos del 20 %. Se descartan `runs` y la imagen o el dibujo que
   cubre el 60 % de la página o más: es la foto de la hoja, y su texto ya está. Si el OCR trae menos de 3 palabras, la
   página queda como estaba, con su imagen, y en Markdown y texto esas palabras salen en un párrafo.
2. **Página acostada**: si más de la mitad de los caracteres tienen el mismo ángulo recto, se gira todo el marco para
   leerla derecha. No cuenta lo que va de costado en el 15 % de cada margen: es el sello de una firma digital, que puede
   tener más letras que una carátula.
3. **Renglones**: los textos horizontales con la misma línea de base (hasta 0,35 del cuerpo más chico). Entre dos textos
   va un espacio si el hueco pasa 0,1 del cuerpo y ninguno lo trae. Un hueco de 1,2 cuerpos separa columnas, salvo en un
   renglón justificado: ahí los huecos son iguales aunque las palabras midan distinto (hasta medio punto, o 0,15 del
   cuerpo con OCR). Un subrayado es un trazo pegado debajo del texto: va como formato y no cuenta como borde.
   Un dato escrito encima de una línea de 8 puntos o más, a menos de 0,6 cuerpos, toma el lugar de los puntos que tapa.
   Un renglón que termina en una línea de puntos cierra su párrafo.
4. **Encabezados y pies**: un renglón en el 12 % de arriba o de abajo de la página, que se repite a la misma altura (±3
   pt, u 8 en las leídas con OCR) en 3 páginas o más, y en más de la mitad de las que tienen texto. Dos renglones son el
   mismo si solo cambian sus números y, en las leídas con OCR, sus signos. Si en esas páginas queda texto del cuerpo más
   arriba que un encabezado (o más abajo que un pie), se queda en el cuerpo: Word lo pondría primero y correría la hoja.
   Sale del cuerpo. Si el número que cambia sigue al de la página, es el número de página. Los números se comparan cifra por
   cifra: «7» y «007», o dos códigos largos que difieren en la última, son distintos.
5. **Tablas con líneas**: trazos que se tocan y arman una grilla de dos celdas o más, con algún texto adentro. Los
   bordes de un relleno valen como trazo. Una celda ocupa varias columnas o filas si falta el trazo que las separa.
   Un marco con una sola celda no es una tabla. Un texto que no entra en su celda ocupa también la de al lado, si está
   vacía, tiene el mismo fondo y ningún trazo las separa. Una fila sin líneas verticales usa las columnas de la tabla
   si todos sus textos empiezan junto a un borde y ninguno lo cruza, ni hacia la derecha ni hacia la izquierda; si no, es una sola celda. Dos trazos a menos de 4 puntos son el mismo borde;
   en una hoja escaneada, a menos de 8. Un marco de una sola columna con los renglones intercalados no es una tabla con
   líneas: sus columnas se buscan como en una sin ellas.
6. **Tablas sin líneas**: 3 renglones seguidos o más, con el mismo pasillo vacío de 1,2 cuerpos o más entre columnas.
   Con trazos solo horizontales alcanza con 2 renglones. No es una tabla si es texto en columnas (paso 7), ni si la
   primera columna son viñetas o números de lista. **Con los renglones intercalados** alcanza con una fila: si dos
   renglones están a menos de 0,8 cuerpos uno del otro y no se pisan, van al lado y no uno debajo del otro, como una
   fecha en dos renglones junto a un detalle a otra altura.
7. **Columnas de texto**: dos o tres zonas separadas por un pasillo vacío, con 8 renglones o más, un ancho de al menos
   el 25 % de la página y 4 palabras o más por renglón. Se leen una después de la otra.
8. **Párrafos**: renglones seguidos con el mismo cuerpo e interlineado, y el anterior lleno. Un renglón está lleno si
   la primera palabra del siguiente no entraba. Corta también una sangría, una viñeta o un número de lista. Una
   palabra partida con guión al final del renglón se une si sigue en minúscula. El borde derecho es el de cada bloque
   de texto, no el de la página: un sello o un pie más anchos no cambian si un párrafo está centrado o justificado. A
   doble espacio sigue siendo un párrafo si el renglón llega a ese borde. Una lista de rótulos cortos, de menos del 40 %
   del ancho, no define un borde: cada uno es un párrafo.
9. **Títulos**: párrafos cortos (2 renglones o menos) con un cuerpo 15 % más grande que el del texto, que es el que
   más caracteres tiene en el documento. Hasta tres niveles, del más grande al más chico.
10. **Texto con lugar propio**: el girado, con su ángulo, y los renglones del 7 % de abajo de la hoja que están separados
    del texto por 1,8 cuerpos, o del 12 % si los separan 3,5 y lo último llega a ese 7 %, como el sello de una impresión. En el cuerpo, cualquier corrimiento los pasaría a otra hoja.

#### 6.9.2 El Word

- **Una sección por tamaño de página**, y un salto de página donde termina cada una. Los márgenes salen del contenido de
  sus páginas, y el de arriba no es menor que el final del encabezado. Dos textos a la misma altura que no arman tabla
  ni columnas van uno debajo del otro, y ese corrimiento se descuenta del espacio que sigue. El margen de abajo deja
  aire, y si lo escrito no entra se achican los espacios más grandes, para que un renglón de más no pase a otra hoja.
- **Encabezado y pie** en `word/header1.xml` y `word/footer1.xml`, con el campo `PAGE` donde va el número.
- **Párrafos** con su alineación, sangría, interlineado exacto y espacio de arriba. Los títulos usan `Heading1` a
  `Heading3`, con el formato del original. Viñetas y números quedan como texto, con sangría francesa.
- **Tipografía**: el nombre del original si es de las que trae Windows u Office; si no, Arial, Times New Roman o
  Courier New, según su familia. Color, negrita, cursiva y subrayado.
- **Ancho de letra** (`w:w`): un renglón tiene que ocupar lo mismo que en la página, o el texto pasa a otra hoja. Se
  compara lo que mide el texto con lo que mediría en Arial, Times New Roman o Courier New, por tipografía y para todo
  el documento. Con otra tipografía no hay con qué comparar. También compensa el cuerpo, que Word redondea a medios
  puntos. Un párrafo que igual llevaría más renglones que en la página se aprieta hasta un 12 % más; el de un solo
  renglón, como el de una celda angosta, hasta un 40 %.
- **Tablas** de Word con ancho fijo, celdas unidas, color de fondo, y borde solo donde hay un trazo.
  El texto más la línea del borde tienen que entrar en el alto de la fila: ceden los espacios y después el interlineado,
  hasta un 15 %. Al alto de una fila con borde se le descuenta medio punto, que LibreOffice le vuelve a sumar.
- **Trazos sueltos**: los que no son de una tabla ni un subrayado van dibujados en su lugar. Con más de 400 en una página es un plano o un gráfico: no se
  dibuja ninguno.
- **Topes de Word**: una tabla de más de 63 columnas va como renglones con tabuladores, y una página de más de 22 pulgadas de
  lado, con la hoja en 22.
- **Imágenes y dibujos** anclados a la página, en su lugar y con su tamaño, detrás del texto.
- **Texto con lugar propio** en un cuadro de texto, con su ángulo si está girado. Un cuarto de vuelta va como texto vertical: LibreOffice no gira
  el texto de un cuadro girado.
- **Vínculos** como hipervínculos.
- **Columnas de texto** con `w:cols`, en una sección continua.
- **Sin datos de más**: `docProps` lleva solo la aplicación. Ni autor, ni fecha, ni nombre del archivo.

#### 6.9.3 El Excel

- Solo las tablas, en el orden en que aparecen. **Una hoja por tabla** (`Tabla 1`, `Tabla 2`…), o **todas en una**, con
  una fila vacía entre una y otra.
- **Una tabla que sigue en la página siguiente** es una sola: mismas columnas (±4 pt), la última cosa de una página y
  la primera de la otra. Si repite la fila de títulos, entra una vez.
- **Números**: una celda es un número si todo su texto lo es, con miles, decimales, signo, paréntesis, moneda o
  porcentaje. El separador decimal se decide por documento, con las celdas que no dejan duda; si ninguna define, es la
  coma. Quedan como texto los que empiezan con cero o con `+` (un teléfono), los de más de 15 cifras, las fechas, y los DNI y CUIT.
- **Nunca una fórmula**: un texto que empieza con `=`, `+`, `-` o `@` va como cadena.
- **Una celda de más de 32.767 caracteres**, que es el tope de Excel, sigue en filas agregadas debajo, en la misma columna, sin
  partir un carácter.
- Celdas unidas, negrita, fondo y ancho de columna según el original.

#### 6.9.4 Markdown y texto

- **Markdown**: `#` a `###`, listas, tablas con `|`, negrita, cursiva y vínculos. Una celda unida deja vacías las
  demás. Se escapan los signos que cambiarían el texto. Las páginas se unen sin marca.
- **Texto**: un renglón por párrafo, una línea vacía entre párrafos, y las celdas de una fila separadas por un
  tabulador. UTF-8, fin de línea `\r\n`.
- En los dos, el encabezado y el pie van una sola vez, al principio y al final, sin el número de página. Las imágenes
  no pasan.

#### 6.9.5 El PowerPoint

ADR-258 §6. Una diapositiva por página, con todo en su lugar: acá nada corre de una hoja a otra.

- **El tamaño** es el de la mayoría de las páginas, porque un `.pptx` tiene uno solo. Una página distinta va centrada y a
  escala, sin deformarse. PowerPoint admite de 1 a 56 pulgadas: fuera de eso, se escala.
- **Cada párrafo, título o texto con lugar propio** es un cuadro de texto en su lugar, con sus renglones partidos como en la
  página, sin ajuste de línea ni de tamaño y sin márgenes internos. Los párrafos seguidos de una misma columna van en un solo
  cuadro, para poder editarlos juntos. Alineación, color, negrita, cursiva, subrayado y vínculos, como en el Word.
- **Tablas**: con líneas, una tabla de PowerPoint (`a:tbl`) con anchos, altos, celdas unidas, fondos y bordes. Sin
  líneas, un cuadro por celda.
- **Fondos y trazos**: un relleno es un rectángulo y un trazo, una línea, detrás del texto, hasta 400 por página entre los dos.
- **Fotos y dibujos** en su lugar y con su tamaño. Una hoja que quedó como imagen ocupa la diapositiva entera.
- **Encabezado, pie y número de página** van en cada diapositiva como texto común.
- **El paquete mínimo que abre PowerPoint**: `presentation.xml`, un patrón y un diseño en blanco, un tema con Arial, y una
  parte por diapositiva. Sin notas, animaciones, autor ni fecha.

#### 6.9.6 Reglas

- **No se pierde texto.** Todo texto de `runs` u `ocrWords` termina en un párrafo, una celda, un encabezado, un pie o un
  cuadro. Si un paso duda, queda como párrafo. Hay cuatro excepciones: una mota que el OCR leyó con menos de 0,6 de
  confianza, y que no llega a un quinto del alto de una palabra o toca el borde de la hoja, se descarta; el Excel lleva
  solo las tablas; los `runs` de una página leída con OCR no van, porque el OCR ya los leyó; y en el Word, las 1 o 2
  palabras de una página que quedó como imagen se ven en la imagen. Para no repetirlas en otro lado se comparan palabras
  enteras: «20» no está en «2021».
- **Un encabezado o pie con un número que cambia y no sigue al de la página** («Total 7», «Total 3») queda en el
  cuerpo. Si la portada no lleva número, se numera desde 0; con otro desfase, el pie queda en el cuerpo. También si el
  número lleva ceros adelante («001»), porque el campo no los conserva.
- **Un solo encabezado y un solo pie** por documento. Si la primera hoja no los tiene, Word la deja sin ellos.
- **XML válido con cualquier entrada**: se quitan los caracteres que XML no admite.
- **Determinismo**: las mismas entradas dan los mismos bytes.
- **Una medida que no es un número** (`NaN`, infinito) o una página sin tamaño no llegan al archivo: una imagen, un trazo, un relleno o
  un vínculo se descarta, un texto toma una medida que sirve, y la página, el tamaño A4.
- **Tiempo**: lineal en la cantidad de textos de una página, o con un orden. Buscar trazos que se tocan no puede ser
  cuadrático: una página de un plano tiene decenas de miles.

| Nombre | Archivo | Tipo |
|---|---|---|
| `every visible run ends up in the PowerPoint exactly once` | `layout-pptx.test.ts` | contract |
| `the PowerPoint is a well-formed and deterministic package` | `layout-pptx.test.ts` | contract |
| `each block keeps its place on the slide` | `layout-pptx.test.ts` | unit |
| `pages of another size are centered without distortion` | `layout-pptx.test.ts` | unit |
| `a ruled table becomes a slide table` | `layout-pptx.test.ts` | unit |
| `plain words follow the reading order and join hyphens` | `layout-plain-words.test.ts` | unit |
| `plain words set the header and footer apart` | `layout-plain-words.test.ts` | unit |
| `a number with a comma keeps its place in the line` | `layout-plain-words.test.ts` | edge |
| `every visible run ends up in the Word exactly once` | `layout-contract.test.ts` | contract |
| `the four writers are deterministic` | `layout-contract.test.ts` | contract |
| `the Word and the Excel are well-formed packages` | `layout-contract.test.ts` | contract |
| `lines join into justified, centered and right paragraphs` | `layout-blocks.test.ts` | unit |
| `a hyphenated word is joined across lines` | `layout-blocks.test.ts` | unit |
| `repeated lines become header and footer with the page number` | `layout-blocks.test.ts` | unit |
| `a ruled table keeps merged cells and shading` | `layout-blocks.test.ts` | unit |
| `the wide spaces of a justified line are not columns` | `layout-blocks.test.ts` | unit |
| `an unruled table is found by its gaps` | `layout-blocks.test.ts` | unit |
| `cells with lines at different heights are rows of a table` | `layout-blocks.test.ts` | unit |
| `text wider than its cell takes the empty one beside it` | `layout-blocks.test.ts` | unit |
| `a wide line below does not change how the text above is aligned` | `layout-blocks.test.ts` | edge |
| `the lines of a tilted scan are straightened with it` | `layout-blocks.test.ts` | unit |
| `a row without vertical rules keeps the columns of the row above` | `layout-blocks.test.ts` | unit |
| `a value written over a dotted line takes the place of its dots` | `layout-blocks.test.ts` | unit |
| `a one column frame with interleaved lines finds its columns` | `layout-blocks.test.ts` | unit |
| `close lines of a scan are one border` | `layout-blocks.test.ts` | unit |
| `a list of short labels is not a paragraph` | `layout-blocks.test.ts` | edge |
| `a line at the very bottom of the page is placed apart from the body` | `layout-blocks.test.ts` | unit |
| `two text columns are read one after the other and are not a table` | `layout-blocks.test.ts` | unit |
| `headings come from the size of the text` | `layout-blocks.test.ts` | unit |
| `a bulleted list is not an unruled table` | `layout-blocks.test.ts` | edge |
| `a sideways page is read upright` | `layout-blocks.test.ts` | unit |
| `ocr words replace the scan and few words keep the image` | `layout-blocks.test.ts` | unit |
| `a tilted scan is read in straight lines with one size` | `layout-blocks.test.ts` | unit |
| `a justified line of a scan has no tabs and a tall box does not enlarge the text` | `layout-blocks.test.ts` | edge |
| `the page number of a scan is a footer although each sheet moved` | `layout-blocks.test.ts` | unit |
| `a repeated line below the body is not a header` | `layout-blocks.test.ts` | edge |
| `each page size gets its own section and page break` | `layout-docx.test.ts` | unit |
| `images, drawings and rotated text keep their place` | `layout-docx.test.ts` | unit |
| `the lines that are not part of a table are drawn` | `layout-docx.test.ts` | unit |
| `a text close to the bottom of the page does not open another page` | `layout-docx.test.ts` | edge |
| `the text of a cell does not make its row taller` | `layout-docx.test.ts` | edge |
| `a word wider than its cell is tightened and does not split` | `layout-docx.test.ts` | edge |
| `the Word carries no author, date or file name` | `layout-docx.test.ts` | contract |
| `text is narrowed to take the same width as on the page` | `layout-docx.test.ts` | unit |
| `a paragraph is tightened to keep the lines it had on the page` | `layout-docx.test.ts` | unit |
| `two texts at the same height do not push down the rest of the page` | `layout-docx.test.ts` | unit |
| `the body starts below the header and keeps its place` | `layout-docx.test.ts` | unit |
| `links become hyperlinks` | `layout-docx.test.ts` | unit |
| `numbers are typed by the separator of the document` | `layout-xlsx.test.ts` | unit |
| `identifiers, dates and leading zeros stay as text` | `layout-xlsx.test.ts` | edge |
| `a cell never becomes a formula` | `layout-xlsx.test.ts` | edge |
| `a table that continues on the next page is one table` | `layout-xlsx.test.ts` | unit |
| `sheets per table or all in one` | `layout-xlsx.test.ts` | unit |
| `a document without tables returns tableCount 0` | `layout-xlsx.test.ts` | edge |
| `Markdown marks headings, lists and tables and escapes the rest` | `layout-text.test.ts` | unit |
| `plain text keeps the reading order` | `layout-text.test.ts` | unit |
| `invalid XML characters are removed` | `layout-contract.test.ts` | edge |
| `fifty thousand rules on a page stay under two seconds` | `layout-contract.test.ts` | edge |
| `no text is lost on random tables` | `layout-contract.test.ts` | contract |
| `two thousand alternating lines stay under two seconds` | `layout-contract.test.ts` | edge |
| `a measure that is not a number does not reach the file` | `layout-contract.test.ts` | edge |
| `text that starts left of its cell is kept` | `layout-blocks.test.ts` | edge |
| `codes and zero padded numbers that differ are not a repeated line` | `layout-blocks.test.ts` | edge |
| `a code that goes up on each sheet is not the page number` | `layout-blocks.test.ts` | edge |
| `a word inside a longer number is not taken as repeated` | `layout-blocks.test.ts` | edge |
| `a table over sixty three columns is written as tabbed lines` | `layout-docx.test.ts` | edge |
| `a page over twenty two inches is limited to what Word opens` | `layout-docx.test.ts` | edge |
| `a very long cell goes on in the rows below` | `layout-xlsx.test.ts` | edge |

---

## 7. Eventos que emite

Ninguno. Es un paquete puro (ADR-243 §2).

---

## 8. Eventos que consume

Ninguno.

---

## 9. Entradas

- `cleanDocx`, `alignDocx`, `listMediaParts`, `planDocxReplacements` y
  `writeCleanDocx` reciben un ZIP; uno vacío o que no es ZIP es
  `OoxmlError("zip")`.
- `alignDocx`: `pages` en el orden del PDF, sin las páginas extra, que
  todavía no existen.
- `planDocxReplacements`: `pages` con las de `origin: "unseen-text"` al
  final, y `replacements` de esas páginas también.
- `verifyCleanDocx`: `originalValues` sin repetir; vacío devuelve
  `{ ok: true }` si la estructura y las partes pasan.
- Ninguna función muta lo que recibe (P-5).

---

## 10. Salidas

- **El paquete limpio** abre en LibreOffice como abría el original: en el
  corpus abrieron 2.089 de 2.090, y el que no abre tampoco abría como
  original (ADR-243 §1).
- **`textLength`** es el largo del mismo texto que lee §6.3.
- **`figureText`** no cambia el paquete: es solo una lectura (§6.2).
- **El Word limpio** abre en LibreOffice y da en el validador de Microsoft
  los mismos errores que el paquete limpio: el escritor no agrega ninguno
  (ADR-243 §6).
- **Determinismo**: las mismas entradas dan los mismos bytes.

---

## 11. Errores posibles

| `reason` | Cuándo | Qué hace quien llama |
|---|---|---|
| `"zip"` | ZIP ilegible, método desconocido, nombre inválido o tamaño que no coincide (§6.1) | Convert: `OFFICE_CONVERT_FAILED` con `phase: "clean"` o `"align"`; Export: `EXPORT_FAILED` |
| `"xml"` | una parte que tiene que ser XML no está bien formada | idem |
| `"structure"` | falta una parte obligatoria, o se viola una precondición (§6.7) | idem |
| `"alignment"` | `decodeAlignment` no reconoce los bytes (§6.5) | Export: `EXPORT_FAILED` |

`OoxmlError.message` nunca lleva texto del documento, nombres de partes del
usuario ni valores. Una verificación que no pasa no es un error: es
`{ ok: false }`, y el Export Engine la convierte en
`EXPORT_DOCX_VERIFY_FAILED`.

---

## 12. Consideraciones de rendimiento

Medido en el prototipo (`Plan_1.2.md` §8.9, `Word_Limpio_Escritura_2026-11-24.md`,
sin documentos reales), en el Worker salvo donde dice Node:

- Limpiar: 3,4 ms de mediana y 43 ms en el p99.
- Alinear: unos 0,7 s y 240 MB por millón de caracteres, lineal; 2,9 s y
  975 MB con cuatro millones. **La implementación tiene que ocupar menos que
  el prototipo** (ADR-243 §3): el techo del Word limpio depende de esto.
- Escribir: 2,6 ms de mediana; verificar, 2,0 ms. En Node, escribir da
  37 ms en el p99 y verificar 24 ms.
- Con el índice por token, verificar 2 millones de caracteres tarda 129 ms.
  Buscar cada valor en cada texto tardaba casi un minuto.

El prototipo de referencia, sin valor normativo, está fuera del repo,
en el arnés `word-limpio-escritura` del spike de LOWA: `limpiador.mjs`,
`lector.mjs`, `align.mjs`, `escritor.mjs`, `gate.mjs`, `extra.mjs`,
`zipw.mjs` y `xmlfull.mjs`.

---

## 13. Casos límite

1. **Un Word con cambios**: lo insertado entra, lo borrado y las filas
   borradas no.
2. **Un campo `FILENAME`** queda congelado a su resultado y se ve; un `PAGE`
   queda vivo.
3. **Un encabezado que no se usa** no entra; uno que se usa en muchas
   páginas apunta al mismo lugar del XML.
4. **Una nota sin referencia** no entra.
5. **Un `mc:AlternateContent`**: queda el `mc:Choice`.
6. **Un JPEG con EXIF** sale recodificado y sin `APP1` a `APP15` ni `COM`.
7. **Una imagen con `a:srcRect`** sale recortada y sin `srcRect`.
8. **Un GIF animado** sale como PNG con su primer cuadro; **un TIFF**, como
   PNG.
9. **Un EMF con descripción y comentarios**: sale con la descripción vacía y
   solo los comentarios EMF+.
10. **Un índice con `w:anchor`**: sus marcadores quedan como `_bmN` y siguen
    resolviendo.
11. **Una ecuación partida en varios runs**: se lee, se reemplaza y se
    verifica.
12. **Un cuadro de texto que no se dibuja**: es un pedazo con la etiqueta
    «Cuadro de texto».
13. **Una detección entre copias idénticas**: se reemplazan todas.
14. **Una detección que cruza tres runs**: toma el formato del primero.
15. **Un valor que aparece en un `w:alias` o en un WordArt**
    (`v:textpath@string`): el reemplazo por valor lo cubre.
16. **Un valor adentro de una palabra más larga**: no se reemplaza ni es
    hallazgo (limitación de ADR-243 §6).
17. **Un DNI con puntos en un lugar y sin puntos en otro**: la verificación
    los compara por dígitos.
18. **Una tapa sobre una imagen sin ubicar o sobre el texto de una
    vectorial**: va a `unlocated`.
19. **Una imagen usada en dos dibujos**: la tapa queda en los dos.
20. **`redact` sobre «Juan Pérez»**: diez `█`.
21. **Un documento hecho de la letra `x`**: la verificación puede dar
    `{ ok: false }` sin un dato real (3 de 2.089 en el corpus); falla
    cerrado.
22. **Una alineación de otra versión del formato**: `OoxmlError("alignment")`.
23. **Una marca de agua de Word** (`v:textpath` en un encabezado):
    `figureText: true` (ADR-243 §10.2).
24. **Un WordArt de DrawingML** (`a:prstTxWarp`) y uno de VML: `figureText:
    true`. Un cuadro de texto común, con `prst="textNoShape"` o sin
    `a:prstTxWarp`, no cuenta.
25. **Una marca de agua en un encabezado que no se usa**: se va con la
    limpieza, así que `figureText: false`.
26. **La hoja de referencia en el Word** (ADR-243 §10.1): una tabla al
    final, con una fila por `MarkerLegendRow`; con `legendRows` vacío o
    ausente, el Word sale igual que sin hoja.

---

## 14. Casos de prueba

Corren en Node 22, sin mocks: `CompressionStream` y `DecompressionStream`
existen. Los `.docx` de prueba se arman en el test con `writeZip` y XML
escrito a mano, con datos inventados. El `ImageRecoder` de los tests es un
doble que devuelve un PNG fijo y registra lo que recibe.

| Nombre | Archivo | Tipo | Notas |
|---|---|---|---|
| `readZip and writeZip round-trip byte for byte` | `contract.test.ts` | contract | §6.1, con la fecha fija |
| `the clean package keeps only the closed list` | `contract.test.ts` | contract | §6.2: un `.docx` con todas las partes de «se va»; quedan solo las de «queda» |
| `alignDocx returns the same pieces for the same input` | `contract.test.ts` | contract | §10, determinismo |
| `encodeAlignment and decodeAlignment round-trip` | `contract.test.ts` | contract | §6.5 |
| `the clean Word passes its own verification` | `contract.test.ts` | contract | §6.7 y §6.8 |
| `verification finds every value in an unreplaced package` | `contract.test.ts` | contract | ADR-149: el gate no está vacío |
| `tracked changes are accepted and deletions leave the package` | `unit.test.ts` | unit | caso 1 |
| `fields are frozen except page numbers` | `unit.test.ts` | unit | caso 2 |
| `unused headers and orphan notes are dropped` | `unit.test.ts` | unit | casos 3 y 4 |
| `mc:Fallback is dropped and mc:Choice kept` | `unit.test.ts` | unit | caso 5 |
| `JPEG APP segments and PNG text chunks are stripped after recoding` | `unit.test.ts` | unit | caso 6 |
| `srcRect is applied as a real crop` | `unit.test.ts` | unit | caso 7: el recodificador recibe `crop` y el XML sale sin `srcRect` |
| `EMF description and non EMF+ comments are removed` | `unit.test.ts` | unit | caso 9 |
| `an animated GIF becomes a PNG of its first frame and a TIFF becomes a PNG` | `unit.test.ts` | unit | caso 8 |
| `anchored bookmarks are renamed and still resolve` | `unit.test.ts` | unit | caso 10 |
| `split equation runs are read, replaced and verified` | `unit.test.ts` | unit | caso 11 |
| `a header repeated on many pages maps to one place` | `unit.test.ts` | unit | caso 3, segunda pasada |
| `an undrawn text box becomes a labeled piece` | `unit.test.ts` | unit | caso 12 |
| `buildUnseenDocx writes one paragraph per piece` | `unit.test.ts` | unit | §6.3 |
| `matchImages finds a rotated and mirrored image` | `unit.test.ts` | unit | §6.4 |
| `a replacement across three runs keeps the first run format` | `unit.test.ts` | unit | caso 14 |
| `value replacement covers text attributes` | `unit.test.ts` | unit | caso 15 |
| `ambiguous copies are all replaced` | `unit.test.ts` | unit | caso 13 |
| `a replacement on an unseen-text page goes back to its piece` | `unit.test.ts` | unit | §6.6, paso 1 |
| `redact writes one block per character of the original` | `unit.test.ts` | unit | caso 20, con code points |
| `an image cover is mapped to part pixels with the inverse transform` | `unit.test.ts` | unit | §6.6, paso 2, y caso 19 |
| `a cover on an unlocated or vector image is unlocated` | `edge.test.ts` | edge | caso 18 |
| `a partially located replacement is unlocated` | `edge.test.ts` | edge | §6.6, paso 1 |
| `writeCleanDocx refuses a plan with unlocated replacements` | `edge.test.ts` | edge | §6.7, precondición |
| `a substring of a longer word is not a finding` | `edge.test.ts` | edge | caso 16 |
| `numeric values are compared by digits` | `edge.test.ts` | edge | caso 17 |
| `a document made of the letter x fails verification closed` | `edge.test.ts` | edge | caso 21: `{ ok: false }` sin un dato real, y el Word no sale |
| `an unknown text node counts in verification` | `edge.test.ts` | edge | §6.8: independencia del lector |
| `verification reports part and structure failures without the value` | `edge.test.ts` | edge | §6.8 |
| `a zip with a parent path or a repeated name is rejected` | `edge.test.ts` | edge | §6.1 |
| `an unknown alignment version is rejected` | `edge.test.ts` | edge | caso 22 |
| `errors never carry document text` | `edge.test.ts` | edge | §11 |
| `verification and value replacement stay linear` | `edge.test.ts` | edge | §6.7: 2 millones de caracteres por debajo de 1 s |
| `cleanDocx reports figureText for a watermark and for WordArt` | `unit.test.ts` | unit | casos 23 y 24 |
| `a plain text box is not figure text` | `edge.test.ts` | edge | caso 24 |
| `figure text in an unused header is cleaned and not reported` | `edge.test.ts` | edge | caso 25 |
| `writeCleanDocx appends the marker legend as a table at the end` | `unit.test.ts` | unit | caso 26: salto de página, título y una fila por `MarkerLegendRow`, antes del `w:sectPr` final |
| `without legendRows the clean Word is byte-identical` | `contract.test.ts` | contract | caso 26: no regresión |
| `the legend table passes verifyCleanDocx and holds no original value` | `edge.test.ts` | edge | caso 26 y ADR-059 §3 |

Cobertura ≥ 85 % de líneas del paquete (R-13), con su glob en
`vitest.config.ts` en el mismo PR.

---

## 15. Checklist de implementación

- [x] 1. Paquete `ooxml` con `package.json` y `tsconfig`, sin dependencias
  externas, y su glob de cobertura.
- [x] 2. ZIP (§6.1) y tokenizador de XML con edición en el lugar.
- [x] 3. `cleanDocx` con la lista cerrada (§6.2).
- [x] 4. Lector con el mapa de caracteres y `alignDocx` (§6.3).
- [x] 5. `buildUnseenDocx`, `listMediaParts` y `matchImages` (§6.3 y §6.4).
- [x] 6. Formato de la alineación (§6.5).
- [x] 7. `planDocxReplacements` y `writeCleanDocx` con el índice por token
  (§6.6 y §6.7).
- [x] 8. `verifyCleanDocx`, independiente del lector (§6.8).
- [x] 9. Tests de §14.
- [x] 9b. (ADR-243 §10) `figureText` en `cleanDocx` y `legendRows` en
  `writeCleanDocx` (§6.2 y §6.7, casos 23 a 26).
- [x] 10. `CLAUDE.md` y `ai/Code_Standards.md` §12 nombran el paquete como
  importable por los motores.
- [x] 11. (1.3, ADR-258 §9, paso 2) `src/layout/` con el modelo y los cuatro
  escritores (§6.9), y los tests de su tabla.

---

## Referencias

- ADR-243: el Word limpio, con sus precisiones de §9.
- ADR-240 §5: la enmienda de la última versión del Word.
- `core/Convert_Engine.md` §6.6 y §6.7; `core/Export_Engine.md`: quienes lo
  usan.
- `roadmap/formatos/Word_Limpio_Alineacion_2026-11-24.md` y
  `Word_Limpio_Escritura_2026-11-24.md`: las mediciones.
