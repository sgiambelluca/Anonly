<!-- CONTEXT: scope=motor-convert | dependencias=core/Contracts.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md,adr/ADR-163-El-DPI-De-OCR-No-Supera-Al-Raster-Fuente.md,adr/ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md,architecture/05_Worker_Architecture.md,architecture/06_Pipeline.md,roadmap/formatos/Spike_Imagenes_2026-11-23.md,adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-242-Un-Office-Con-Contrasena-Se-Descifra-Antes-De-Convertir.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md,core/OOXML.md,adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md | audiencia=IA-implementador | fase=1.3 -->

# Convert Engine — Spec

> Convierte un archivo que no es PDF en un PDF intermedio, para que el resto
> del pipeline lo lea como cualquier PDF. Desde la 1.2 convierte imágenes
> sueltas (ADR-239: PNG, JPEG, WebP, GIF, BMP, TIFF y AVIF) y Word, Excel y
> PowerPoint, con un LibreOffice compilado por nosotros (ADR-240). Descifra un
> Office con contraseña antes de convertir (ADR-242). Con un Word, además
> arma el paquete limpio y alinea su texto con el de las páginas (ADR-243),
> con el paquete puro `@anonly/ooxml` (`core/OOXML.md`).

**Paquete**: `@anonly/convert-engine`
**Ubicación**: `packages/anonymization-core/convert-engine/`
**`EngineId`**: `Convert` (`"convert"`)

---

## 1. Objetivo

- **Una imagen**: recibir sus bytes con el `sourceFormat` ya reconocido
  (ADR-238 §2) y devolver un PDF con una página por imagen, o por página de
  un TIFF. Cada página es una sola imagen con sus píxeles nativos que cubre
  la página entera, así que el PDF Engine la lee como un escaneo y el OCR no
  sube la resolución por encima de la del archivo (ADR-163).
- **Un Office**: recibir un `.docx`, `.xlsx` o `.pptx` y devolver el PDF que
  dibuja LibreOffice, limpio de lo que va por fuera de la página
  (ADR-240 §3). Con un Word, convertir el paquete limpio, no el original
  (ADR-243 §1), y devolverlo para que el Orchestrator lo retenga.
- **Un Office cifrado**: devolver el paquete en claro, o decir que falta la
  contraseña o que no es la correcta (ADR-242).
- **Un Word ya leído por el PDF Engine**: alinear su texto con el de las
  páginas, armar y convertir las páginas del texto que no se ve, y devolver
  la alineación que usa el Word limpio al exportar (ADR-243 §3, §4 y §9).

---

## 2. Responsabilidades

- Leer la cabecera de cada imagen o página **antes de decodificar**, y
  rechazar lo que pase el tope (§9).
- Decodificar con lo que trae Chromium (`createImageBitmap`) o con `utif2`
  para TIFF.
- Aplicar la orientación: la EXIF la aplica Chromium; la del TIFF, el motor.
- Calcular el tamaño de cada página desde la resolución declarada.
- Armar el PDF intermedio con `@cantoo/pdf-lib`: un JPEG sin rotar va tal cual, y
  todo lo demás va sin pérdida.
- Emitir `CONVERSION_PAGE_FINISHED` por página.
- Correr en un Worker propio. El Orchestrator lo termina al terminar la
  conversión.
- **Office** (§6.4 a §6.7):
  - descifrar Agile y Standard con código propio y WebCrypto, sin cargar el
    conversor (ADR-242);
  - con un Word, armar el paquete limpio con `@anonly/ooxml` antes de
    convertir (ADR-243 §1);
  - cargar LibreOffice solo cuando llega un `convert-office` o un
    `align-docx` que lo necesita, en un Worker clásico anidado (§6.4);
  - preprocesar por la API de LibreOffice, exportar con los `FilterData` de
    ADR-240 §3 y limpiar el PDF intermedio con `@cantoo/pdf-lib`;
  - con un Word, alinear, armar el documento chico del texto que no se ve,
    convertirlo con el mismo LibreOffice y sumarlo al PDF intermedio
    (ADR-243 §4 y §9).

---

## 3. Fuera de alcance

- Reconocer el formato: lo hace el façade (ADR-238 §2). Este motor
  confía en el `sourceFormat` que recibe, pero igual falla limpio si la
  cabecera no coincide (§11).
- Parsear el PDF que arma, hacer OCR o detectar entidades. Las palabras y
  las imágenes de cada página de un Word las lee el PDF Engine, y le llegan
  por el Orchestrator (ADR-243 §7 y §9).
- Anonimizar nada: el PDF intermedio de un documento nunca sale de la app; el export se
  rearma desde los renders (ADR-009). El Word limpio lo escribe el Export
  Engine (ADR-243 §5).
- Decidir si un Word es demasiado grande para el Word limpio: lo decide el
  Orchestrator con `docxMaxChars` (§6.7).
- Retener nada entre trabajos: lo que hace falta de un trabajo a otro viaja
  en la entrada.
- `.doc`, `.xls`, `.ppt`, OpenDocument, las variantes con macros y las
  plantillas: no llegan (ADR-238).
- HEIC: fuera de la 1.2 (ADR-238).
- Persistir algo (FS, localStorage, red).

---

## 4. Dependencias permitidas

- `@anonly/shared`: tipos, contratos y errores.
- `@cantoo/pdf-lib` **2.11.1**, el fork mantenido de `pdf-lib`, en la **misma
  versión exacta** que `export-engine`, con su peer `html-entities` `^2.6.0`
  (ADR-246 §1, que reemplaza a ADR-241). Los dos motores cambian de versión
  juntos (ADR-239 §5). `pdf-lib` no se importa: ESLint lo bloquea en
  `packages/`.
  - El estado intermedio de la 1.2, con el Export Engine todavía en
    `pdf-lib`, terminó con el PR 3: los dos motores usan la misma versión y
    ESLint bloquea `pdf-lib` en `packages/`.
- `utif2` **4.1.0**, versión exacta (ADR-239 §7), con su dependencia
  `pako` 1.x. Entra al aviso de licencias de terceros (ADR-196).
- Las APIs del Worker: `createImageBitmap`, `OffscreenCanvas`,
  `ImageDecoder` (solo para contar cuadros, si hace falta), `crypto.subtle`
  (ADR-242 §1) y `Worker` para el conversor anidado (§6.4).
- `@anonly/ooxml` (`core/OOXML.md`): la limpieza, la lectura, la alineación,
  el documento chico y el formato de la alineación. Es un paquete puro, no un
  motor (ADR-243 §2).
- **LibreOffice 26.8.3.1 compilado por nosotros** (ADR-240 §1): `soffice.js`,
  `soffice.wasm` y el `soffice.data` recortado con su `.metadata`. No es un
  paquete npm: entra por `assets.lock.json` (ADR-240 §6, ADR-018) y se sirve
  desde `ConvertConfig.officeAssetsBase`, same-origin. Que lo baje la propia
  librería es lo mismo que con los modelos de Tesseract: assets first-party,
  sin datos del usuario (P-7). Su MPL 2.0 y las licencias que trae adentro
  entran al aviso de licencias (ADR-196).
- **`zetajs` 1.2.0**, versión exacta, el puente UNO (ADR-248). El motor no
  la importa: es dependencia de `apps/react-client`, que copia `zeta.js` y
  `zetaHelper.js` a `officeAssetsBase`, y corre solo adentro del host y del
  hilo de LibreOffice (§6.4).
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `SourceFormat`,
  `ConvertConfig`, `ConversionPageFinished`, `OfficePasswordRequired`,
  `UnsupportedFormatError`, `Word`, `DrawnImage` y los códigos de §11.

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `apps/react-client`.
- Cualquier otro motor.
- `pdfjs-dist`, `tesseract.js`, `onnxruntime-web`, `@huggingface/transformers`.
- `libheif-js` o cualquier decodificador HEVC (ADR-238: HEIC queda afuera).
- Node builtins (`fs`, `http`…), red de cualquier tipo.
- Crear un `window` global en el Worker: la conversión CMYK de `utif2` que
  lo necesita no se usa (§6.3).
- **Pasarle la contraseña a LibreOffice**, o retenerla después de
  `decryptOffice` (ADR-242 §1 y §3).
- Un AES o un SHA propios: los hash y el AES son de `crypto.subtle`
  (ADR-242 §1).
- Cualquier paquete npm de ZIP, XML u Office: el ZIP y el XML son de
  `@anonly/ooxml` (ADR-243 §2).

---

## 6. Interfaces públicas

```ts
export interface ConvertImageInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;   // los bytes de la imagen; se transfiere
  readonly sourceFormat: "png" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "avif";
  readonly page?: ImagePdfOptions; // §6.11; ausente al anonimizar
}

export interface ConvertOutput {
  readonly pdf: ArrayBuffer;      // el PDF intermedio
  readonly pageCount: number;     // === páginas del PDF
}

// ADR-242 §1
export interface DecryptOfficeInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;   // el contenedor OLE cifrado; se transfiere
  readonly password?: string;     // ausente en el primer intento
}

export interface DecryptOfficeOutput {
  readonly package: ArrayBuffer;  // el paquete OOXML en claro
}

// ADR-240 §2
export interface ConvertOfficeInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;   // el paquete OOXML (en claro); se transfiere
  readonly sourceFormat: "docx" | "xlsx" | "pptx";
  readonly keepOfficeOpen?: boolean; // ADR-260 §7: quedan más Word por convertir
}

export interface ConvertOfficeOutput extends ConvertOutput {
  // Solo con sourceFormat "docx" (ADR-243 §1): el paquete limpio, que es lo
  // que convirtió LibreOffice, y el largo de su texto en caracteres, que el
  // Orchestrator compara con docxMaxChars.
  readonly cleanPackage?: ArrayBuffer;
  readonly docxTextLength?: number;
  // ADR-243 §10.2: CleanDocxResult.figureText. Solo con sourceFormat "docx";
  // el Orchestrator lo copia a Document.figureText.
  readonly docxFigureText?: boolean;
}

// ADR-243 §7 y §9
export interface AlignDocxInput {
  readonly documentId: string;
  readonly cleanPackage: ArrayBuffer;       // una copia del retenido; se transfiere
  readonly intermediatePdf: ArrayBuffer;    // una copia del retenido; se transfiere
  readonly pages: ReadonlyArray<ReadonlyArray<Word>>; // las palabras de cada página del documento, en orden
  readonly drawnImages: ReadonlyArray<DrawnImage>;
}

export interface AlignDocxOutput {
  readonly alignment: ArrayBuffer;          // formato de core/OOXML.md §6.5
  readonly extraPageCount: number;          // 0 si no hay texto que LibreOffice no dibuja
  readonly extraPdf?: ArrayBuffer;          // solo las páginas extra; presente si extraPageCount > 0
  readonly mergedPdf?: ArrayBuffer;         // el intermedio con las extra al final; presente si extraPageCount > 0
}

// ADR-257: la pantalla «Convertir archivos»
export interface OfficeToPdfInput {
  readonly documentId: string;    // el fileId de Contracts.md §3.6
  readonly buffer: ArrayBuffer;   // el paquete OOXML en claro; se transfiere
  readonly sourceFormat: "docx" | "xlsx" | "pptx" | LegacyOfficeFormat; // §6.20
  readonly options: OfficePdfOptions; // Contracts.md §3.6
}

export interface InspectPdfInput {
  readonly tool: "inspect";       // discrimina el payload de pdf-tool
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
}

export interface InspectPdfOutput {
  readonly pageCount: number;
  readonly signed: boolean;
  readonly encrypted: boolean;
  readonly textlessPages: number;   // §6.12
  readonly hiddenTextPages: number; // §6.12
}

export interface MergePdfsInput {
  readonly tool: "merge";
  readonly documentId: string;    // el primero de la lista
  readonly sources: ReadonlyArray<{ readonly buffer: ArrayBuffer; readonly password?: string }>;
}

// ADR-258 §9, paso 2
export type LayoutTarget =
  | { readonly format: "docx" | "pptx" | "md" | "txt" }
  | { readonly format: "xlsx"; readonly sheets: ExcelSheetsMode };

export interface LayoutToFileInput {
  readonly documentId: string;
  readonly pages: ReadonlyArray<LayoutPage>; // Contracts.md §3.6.1
  readonly target: LayoutTarget;
}

export interface LayoutToFileOutput {
  readonly bytes: ArrayBuffer;
  readonly imagePages: ReadonlyArray<number>;  // Contracts.md §3.6; vacío si no hay
  readonly unreadPages: ReadonlyArray<number>;
}

// ADR-258 §9, paso 3
export type PdfEdit =
  | { readonly tool: "arrange"; readonly pages: ReadonlyArray<{ readonly source: number; readonly pageIndex: number; readonly rotation: 0 | 90 | 180 | 270 }> }
  | { readonly tool: "split"; readonly split: PdfSplit }
  | { readonly tool: "crop"; readonly boxes: ReadonlyArray<BoundingBox> } // una por página, como se ve
  | { readonly tool: "number"; readonly numbering: PdfNumbering }
  | { readonly tool: "watermark"; readonly watermark: PdfWatermark }
  | { readonly tool: "protect"; readonly password: string; readonly restrict: boolean }
  | { readonly tool: "unprotect" }
  | { readonly tool: "clean"; readonly removeHiddenText: boolean }                              // §6.13
  | { readonly tool: "text-layer"; readonly pages: ReadonlyArray<PdfTextLayer> }                // §6.15
  | { readonly tool: "compress"; readonly level: PdfCompression }                               // §6.16
  | { readonly tool: "pdfa"; readonly images: ReadonlyArray<PdfTextLayer & { readonly image: EncodedPageImage }> } // §6.17
  | { readonly tool: "fill"; readonly fields: ReadonlyArray<PdfFieldValue>; readonly stamps: ReadonlyArray<PdfStamp> }; // §6.18

export interface PdfTextLayer {
  readonly pageIndex: number;
  readonly words: ReadonlyArray<TextLayerWord>; // Contracts.md §5, en el marco de la página como se ve
}

export interface EditPdfInput {
  readonly documentId: string;
  readonly sources: ReadonlyArray<{ readonly buffer: ArrayBuffer; readonly password?: string }>; // una sola, salvo arrange
  readonly edit: PdfEdit;
}

export interface EditPdfOutput {
  readonly parts: ReadonlyArray<{ readonly pdf: ArrayBuffer; readonly overLimit?: true; readonly unchanged?: true }>; // una sola, salvo split; unchanged, solo compress
}

export interface SplitPointsInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
  readonly maxBytes: number;
}

export interface SplitPointsOutput {
  readonly cuts: ReadonlyArray<number>;
}

export interface RecodeImageInput {
  readonly documentId: string;
  readonly image: EncodedPageImage;
}

// Una imagen de la lista a PNG o JPEG. Comparte el trabajo recode-image y se reconoce por sourceFormat.
export interface RecodeFileInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: ImageSourceFormat;
  readonly format: "png" | "jpeg" | "webp";
}

export interface RecodedImage {
  readonly bytes: ArrayBuffer;
  readonly format: RecodeFileInput["format"];
  readonly widthPx: number;
  readonly heightPx: number;
}

// Las cuatro que siguen llevan en el mensaje `tool: "extract" | "repair" | "pdfa-check" | "fields"`.
export interface PdfSourceInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly password?: string;
}

export interface ExtractImagesOutput {
  readonly images: ReadonlyArray<EncodedPageImage>; // en orden de aparición, sin repetir
  readonly complete: boolean;       // false: alguna no se puede sacar tal cual (§6.13)
}

export interface RepairPdfOutput {
  readonly pdf: ArrayBuffer;
  readonly pages: number;
}

export interface PdfaCheckOutput {
  readonly imagePages: ReadonlyArray<number>; // las que tienen que pasar a imagen (§6.17)
}

export interface CompareFilesInput {
  readonly documentId: string;      // el original
  readonly original: ReadonlyArray<LayoutPage>;
  readonly modified: ReadonlyArray<LayoutPage>;
}

export interface UpdateOfficeInput {
  readonly documentId: string;
  readonly buffer: ArrayBuffer;
  readonly sourceFormat: LegacyOfficeFormat;
}

export class ConvertEngine implements IEngine {
  readonly id = EngineId.Convert;
  init(ctx: EngineContext): Promise<void>;
  convertImage(input: ConvertImageInput, ctx: EngineContext): Promise<ConvertOutput>;
  decryptOffice(input: DecryptOfficeInput, ctx: EngineContext): Promise<DecryptOfficeOutput>;
  convertOffice(input: ConvertOfficeInput, ctx: EngineContext): Promise<ConvertOfficeOutput>;
  alignDocx(input: AlignDocxInput, ctx: EngineContext): Promise<AlignDocxOutput>;
  officeToPdf(input: OfficeToPdfInput, ctx: EngineContext): Promise<ConvertOutput>; // §6.8
  inspectPdf(input: InspectPdfInput, ctx: EngineContext): Promise<InspectPdfOutput>; // §6.9
  mergePdfs(input: MergePdfsInput, ctx: EngineContext): Promise<ConvertOutput>;      // §6.9
  layoutToFile(input: LayoutToFileInput, ctx: EngineContext): Promise<LayoutToFileOutput>; // §6.10
  editPdf(input: EditPdfInput, ctx: EngineContext): Promise<EditPdfOutput>;                // §6.11
  splitPoints(input: SplitPointsInput, ctx: EngineContext): Promise<SplitPointsOutput>;    // §6.11
  recodeImage(input: RecodeImageInput, ctx: EngineContext): Promise<EncodedPageImage>;     // §6.11, a JPEG
  recodeFile(input: RecodeFileInput, ctx: EngineContext): Promise<ReadonlyArray<RecodedImage>>; // §6.11, una por página
  extractImages(input: PdfSourceInput, ctx: EngineContext): Promise<ExtractImagesOutput>;  // §6.13
  repairPdf(input: PdfSourceInput, ctx: EngineContext): Promise<RepairPdfOutput>;          // §6.14
  checkPdfa(input: PdfSourceInput, ctx: EngineContext): Promise<PdfaCheckOutput>;          // §6.17
  readFormFields(input: PdfSourceInput, ctx: EngineContext): Promise<PdfForm>; // §6.18
  compareFiles(input: CompareFilesInput, ctx: EngineContext): Promise<ReadonlyArray<FileDifference>>; // §6.19
  updateOffice(input: UpdateOfficeInput, ctx: EngineContext): Promise<LayoutToFileOutput>; // §6.20
  dispose(): Promise<void>;       // termina también el conversor anidado (§6.4)
}

// Patrón de ADR-055: el worker corre el motor completo y el façade decodifica
// su resultado host-side. Cada una lanza InvalidInputError si `value` no
// tiene la forma de su salida, como decodePdfEngineOutput.
export function decodeConvertOutput(value: unknown): ConvertOutput;
export function decodeDecryptOfficeOutput(value: unknown): DecryptOfficeOutput;
export function decodeConvertOfficeOutput(value: unknown): ConvertOfficeOutput;
export function decodeAlignDocxOutput(value: unknown): AlignDocxOutput;
export function decodeInspectPdfOutput(value: unknown): InspectPdfOutput;
export function decodeLayoutToFileOutput(value: unknown): LayoutToFileOutput;
export function decodeEditPdfOutput(value: unknown): EditPdfOutput;
export function decodeSplitPointsOutput(value: unknown): SplitPointsOutput;
export function decodeRecodeImageOutput(value: unknown): EncodedPageImage;
export function decodeRecodeFileOutput(value: unknown): ReadonlyArray<RecodedImage>;
export function decodeExtractImagesOutput(value: unknown): ExtractImagesOutput;
export function decodeRepairPdfOutput(value: unknown): RepairPdfOutput;
export function decodePdfaCheckOutput(value: unknown): PdfaCheckOutput;
export function decodeFormFieldsOutput(value: unknown): PdfForm;
export function decodeCompareFilesOutput(value: unknown): ReadonlyArray<FileDifference>;
```

Cada método corre en un trabajo propio del pool `convert`: `convert-image`,
`decrypt-office`, `convert-office` y `align-docx` (`Contracts.md` §5). Los de la
pantalla «Convertir archivos» corren en el pool `file-tools`: `office-to-pdf`;
`pdf-tool` para `inspectPdf`, `mergePdfs`, `editPdf` y `splitPoints`, que el worker
distingue por `tool`; `EditPdfInput` lo lleva adentro de `edit`, y `SplitPointsInput` se reconoce por `maxBytes`; `layout-to-file` para
`layoutToFile`, y `recode-image` para `recodeImage`. Los pasos que siguen suman a `pdf-tool` `extractImages`,
`repairPdf`, `checkPdfa` y `readFormFields`; `updateOffice` va por `office-to-pdf`, y `compareFiles` por
`compare-files`.

### 6.1 Lectores de cabecera

Funciones puras del paquete, sin decodificar píxeles. Cada una devuelve
`{ width, height, dpiX?, dpiY?, orientation? }` por imagen, o `null` si la
cabecera no es válida:

| Formato | Qué lee |
|---|---|
| PNG | `IHDR`; `pHYs` (unidad metro) para la resolución |
| JPEG | el primer `SOFn` (y si es aritmético: `SOF9` a `SOF15` sin `SOF12`); JFIF y EXIF para la resolución; la orientación EXIF (etiqueta 274) |
| GIF | la pantalla lógica |
| BMP | el encabezado DIB; píxeles por metro para la resolución |
| WebP | `VP8`, `VP8L` o `VP8X` |
| AVIF | la caja `ispe` de la imagen primaria |
| TIFF | por cada IFD de la cadena principal: 256, 257, 282, 283, 296 y 274 |

En TIFF, las subimágenes (`SubIFDs`) y las miniaturas no son páginas.

### 6.2 Decodificación nativa

La frontera con el navegador (`createImageBitmap`, `OffscreenCanvas`) vive en
un solo módulo, `decode-native.ts`, que los tests de Node mockean, como
`pdf-engine` mockea `pdfjs-dist`. Devuelve píxeles RGBA aplanados sobre
blanco. De un GIF o un WebP animado, Chromium entrega el primer cuadro.

### 6.3 TIFF

- `UTIF.decode` y `UTIF.decodeImage` por página.
- RGB, gris y 1 bit se pasan a RGBA con `UTIF.toRGBA8`.
- **CMYK lo convierte el motor**, con la fórmula simple sin ICC
  (`R = 255 × (1 − C) × (1 − K)` y análogos). No llama a `toRGBA8`, que en
  un Worker busca `window`.
- La orientación (etiqueta 274) la aplica el motor sobre los píxeles.

### 6.4 El conversor anidado

`soffice.js` es un script clásico de Emscripten, no un módulo (ADR-240 §2).
El motor lo corre en un **Worker clásico anidado**, `office-host`, que crea
dentro del Worker del pool `convert`:

- **Tres scripts propios**, compilados desde este paquete y servidos junto a
  los archivos del conversor, en `officeAssetsBase` (precisión del
  2026-12-13, ronda 2 del frente 3):
  - `office-host.js`, script clásico: hace `importScripts` de `soffice.js` y
    fija `Module.mainScriptUrlOrBlob` para los hilos de LibreOffice, que son
    workers `blob:` con `SharedArrayBuffer`, como en el spike
    (`Spike_LOWA` §2). Es dueño del sistema de archivos en memoria de
    Emscripten;
  - `office-thread-wrap.js`, script clásico: envuelve el hilo de LibreOffice
    en lugar de la URL `data:` de `zetaHelper.js`;
  - `office-thread.js`, módulo: corre dentro del hilo de LibreOffice, donde la
    API UNO es síncrona, y es el que abre, preprocesa y exporta.

  La CSP no cambia (ADR-240 §2).
- **El hilo le habla a LibreOffice con `zetajs`** (ADR-248): `zeta.js` entra
  por `Module.uno_scripts`. El host no usa `ZetaHelperMain`, que necesita
  `document`: hace el mismo arranque sin él. Toda URL que recibe zetajs es
  de `officeAssetsBase`; el CDN que trae por defecto nunca se usa.
- **El motor le habla al host por mensajes**: el host escribe los bytes en
  el sistema de archivos en memoria, le pasa al hilo solo las rutas, y lee
  el PDF. Ningún mensaje lleva la contraseña.
- **Se crea con el primer trabajo que lo necesita** (`convert-office`, o un
  `align-docx` con páginas extra) y no lo carga una imagen ni un
  `decrypt-office` (ADR-240 §2, ADR-242 §1).
- **Se cierra solo** en estos casos, con `terminate()`:
  - al terminar `convertOffice` de un Word con `docxTextLength ≥
    docxCloseWorkerChars`, para liberar su memoria antes de alinear
    (ADR-243 §3), salvo con `keepOfficeOpen: true` (ADR-260 §7), y ahí también si falla;
  - al terminar `convertOffice` de un Excel o un PowerPoint, que no siguen
    con `align-docx`;
  - en `dispose()`, y si el host se cae (§11).

  Terminar el Worker del pool termina también el anidado.

### 6.5 `decryptOffice`

ADR-242 §1 y §2. Lector mínimo de OLE, `EncryptionInfo`, derivación de la
clave, verificador y `EncryptedPackage`, con `crypto.subtle`:

- **Agile** (SHA-1, SHA-256, SHA-384 y SHA-512): AES-CBC por segmentos de
  4096 B, con el HMAC del paquete verificado.
- **Standard**: AES-ECB, emulado sobre AES-CBC.
- **Sin contraseña y con un tipo que entra**: `OfficePasswordRequiredError`
  con `incorrect: false`, y `OFFICE_PASSWORD_REQUIRED` en
  `EventChannel.Convert`.
- **Con una contraseña que el verificador rechaza**: lo mismo con
  `incorrect: true`. No se intenta descifrar.
- **Extensible, RC4 de CryptoAPI o IRM**: `UnsupportedFormatError` con
  `reason: "office-encryption"`, antes de pedir la contraseña.
- **OLE ilegible, `EncryptionInfo` corrupto o HMAC que no coincide**:
  `OFFICE_CONVERT_FAILED` con `phase: "decrypt"`.

La contraseña vive solo en la pila de la llamada y no se escribe en ningún
log, error ni evento.

### 6.6 `convertOffice`

ADR-240 §3 a §5 y ADR-243 §1. En orden:

1. **Con un Word, el paquete limpio**: `cleanDocx` de `@anonly/ooxml`
   (`core/OOXML.md` §6.2). Lo que convierte LibreOffice es ese paquete. Si
   falla, `OFFICE_CONVERT_FAILED` con `phase: "clean"`.
2. **Abrir** el paquete oculto desde el sistema de archivos en memoria
   (`loadComponentFromURL` con `Hidden`). Si devuelve `null`,
   `phase: "load"`.
3. **Preprocesar** por la API (ADR-240 §5):
   - primero `RecordChanges` en `false` y `RedlineProtectionKey` vacío;
   - **Word**: el paquete limpio ya no tiene cambios ni comentarios. El paso
     queda como control: si `getRedlines().hasElements()` da `true`, falla
     cerrado con `phase: "preprocess"`;
   - **Excel**: `removeByIndex` de los comentarios, con tope de vueltas; en
     una hoja protegida, vaciar el texto de la nota, ocultarla y poner
     `PrintAnnotations` en `false`;
   - **PowerPoint**: `removeAnnotation`.
4. **Exportar** con `writer_pdf_Export`, `calc_pdf_Export` o
   `impress_pdf_Export`, con `UseTaggedPDF=false`, `ExportNotes=false`,
   `ExportNotesPages=false` y `ExportNotesInMargin=false`. Si falla,
   `phase: "export"`.
5. **Limpiar el PDF intermedio** con `@cantoo/pdf-lib` (ADR-240 §3, paso 4): sin
   `Info` ni XMP, sin `Annots` en ninguna página, sin `Outlines`, `Names`,
   `AcroForm`, `StructTreeRoot`, `MarkInfo` ni `OpenAction`, y con un barrido
   de los objetos huérfanos antes de guardar.
6. **Devolver** el PDF y `pageCount`. Con un Word, también `cleanPackage`,
   `docxTextLength` y `docxFigureText` (ADR-243 §10.2), y el conversor queda vivo o se cierra según §6.4.

El plazo es `timeouts["convert-office"]`, por documento. Al vencer,
`CONVERT_TIMEOUT` con `details: {}`.

### 6.7 `alignDocx`

ADR-243 §3, §4 y §9. Corre después de que el PDF Engine leyó las páginas
del PDF intermedio:

1. **Alinear** el texto del paquete limpio con las palabras de `pages`, con
   `alignDocx` de `@anonly/ooxml` (`core/OOXML.md` §6.3): el cuerpo con
   patience diff y lo demás por unidad.
2. **Ubicar las imágenes** sobre esa alineación: decodifica cada parte de
   `word/media` del paquete limpio con `decode-native.ts` (§6.2) a una
   miniatura de 16×16, y la compara con las `drawnImages` con `matchImages`
   de `@anonly/ooxml`, que recibe la alineación del paso 1 y la devuelve con
   las imágenes ubicadas, probando los 8 giros y espejos (`core/OOXML.md`
   §6.4).
3. **Las páginas del texto que no se ve**: si quedaron pedazos sin par, arma
   el documento chico con `buildUnseenDocx` y lo convierte con el conversor
   anidado, que abre si estaba cerrado (§6.4). Limpia ese PDF como en §6.6,
   paso 5, y lo suma al final de una copia del intermedio con `@cantoo/pdf-lib`.
4. **Devolver** la alineación codificada (`encodeAlignment`), con las
   imágenes ubicadas y los pedazos con su lugar en el XML adentro, y los dos
   PDF si hay páginas extra. Las palabras de las páginas extra todavía no
   existen: las lee después el PDF Engine, y el Export Engine las ubica
   contra el texto de los pedazos (`core/OOXML.md` §6.6).

Si algo de esto falla, `OFFICE_CONVERT_FAILED` con `phase: "align"`, o
`CONVERT_TIMEOUT` al vencer `timeouts["align-docx"]`. El Orchestrator no lo
propaga: el documento sigue sin el Word limpio (ADR-243 §9, punto 5).

### 6.8 `officeToPdf`

ADR-257 §2. El camino fiel de la pantalla «Convertir archivos». **No usa
`cleanDocx`, el preproceso de §6.6 ni la limpieza del PDF**: el archivo sale con
todo su contenido. `convertOffice` no cambia y nunca llama a este método.

1. **Abrir** el paquete como en §6.6, paso 2, sin ejecutar macros ni actualizar
   vínculos externos.
2. **Preparar la vista**, solo con un Word: los cambios registrados se muestran si
   `wordTrackedChanges`; si no, se ocultan y el texto sale como si estuvieran
   aceptados. No se acepta ni se borra ninguno. Va por `RedlineDisplayType`
   (`NONE` o `INSERTED_AND_REMOVED`), y se relee con `ShowChanges`: escribir
   `ShowChanges` no da error y no cambia nada. Si no quedó aplicado, falla con
   `phase: "preprocess"`: nunca sale un texto borrado que se pidió ocultar.
3. **Exportar** con el filtro de su aplicación, `UseTaggedPDF=false` y
   `ExportNotes=false`, más:
   - Word: `ExportNotes` = `wordComments`: cada comentario queda como una nota del
     PDF, con su autor. `ExportNotesInMargin` no se usa: con cualquier comentario,
     nuestro LibreOffice falla al dibujar la columna (`IOException`, 0xc10);
   - Excel: `SinglePageSheets` si `excelFit` es `"sheet"`. Con `"width"`, antes de exportar, cada estilo de página lleva
     `ScaleToPagesX = 1` y `ScaleToPagesY = 0`: entra a lo ancho y sigue en las páginas que haga falta;
   - PowerPoint: `ExportNotesPages` = `powerPointNotes`.
4. **Devolver** el PDF y `pageCount`.

El host de LibreOffice (§6.4) **queda abierto** entre un archivo y el siguiente,
porque abrirlo cuesta unos 3 s. Lo cierra el façade al terminar el pool. Tras una
falla o una cancelación se cierra, y el archivo siguiente abre uno nuevo.

El host recibe el modo en el mensaje: `OfficeHostConvertRequest` y
`ThreadConvertRequest` ganan `faithful?: OfficePdfOptions`. Ausente es el camino de
§6.6, sin ningún cambio.

### 6.9 `inspectPdf` y `mergePdfs`

ADR-257, con `@cantoo/pdf-lib`, en un trabajo `pdf-tool`.

- **`inspectPdf`**: cuenta las páginas, y dice si el archivo está cifrado y si tiene
  una firma digital (un campo `Sig` con `V` en el `AcroForm`). No cambia nada.
- **`mergePdfs`**: un PDF nuevo con las páginas de cada fuente, en orden, con
  `copyPages`. Conserva el tamaño y el giro de cada página. No conserva los
  marcadores, el título ni las firmas de las fuentes. Los campos de formulario
  quedan con el valor que se ve, sin poder editarse. El resultado sale sin
  contraseña.
- **Aplanar** es uno solo para todas las herramientas (unir, separar, PDF/A y
  completar): lleva la apariencia de cada casillero a la página, escalada de su
  `BBox` con su `Matrix` a su `Rect` (PDF 32000-1 §12.5.5). Un casillero con la
  marca `Hidden` o `NoView`, o en una capa apagada (`OC`), no se dibuja: no se veía, y no pasa
  a verse. Una casilla sin `AS` usa el estado que dice su `V` (el heredado, si no tiene) y, si no hay ninguno
  con ese nombre, `Off`, como el visor.
- **Las capas apagadas** (`OCProperties`) no pasan a verse al unir, separar u ordenar: la página copiada no lleva
  las capas, así que su contenido se corta antes de copiar, con las mismas reglas que `clean` (§6.13). Si el archivo tiene
  una capa apagada y el contenido de la página no se puede leer, falla con `reason: "write"`. Sin capas apagadas, la página
  se copia sin leerla.
- **La contraseña**: si falta o no sirve, `PDF_PASSWORD_REQUIRED` con
  `details: { incorrect }`. Un PDF cifrado que se abre sin contraseña, pero
  restringe la edición, también la pide. «Restringe la edición» es el bit 4 de
  `/P` (modificar el contenido). Con la contraseña de apertura alcanza: quien
  puede abrirlo puede convertirlo.
- **Un PDF que `@cantoo/pdf-lib` no lee**: `PDF_TOOL_FAILED` con `reason: "open"`.
  Con más páginas que `pdf.maxPageCount`, `reason: "pages"`; en la unión, el tope
  es para el total. Si falla al armar o guardar, `reason: "write"`.
- **Límite conocido**: un campo de formulario que no trae su apariencia dibujada, y
  con letras fuera de WinAnsi (cirílico, por ejemplo), sale unido con «?» en su
  lugar. El español entra completo en WinAnsi.

### 6.10 `layoutToFile`

ADR-257 §5 y §6. Recibe las páginas que leyó el PDF Engine, con las palabras del
OCR y las imágenes de los dibujos ya puestas por el façade, y llama al escritor de
`@anonly/ooxml` que corresponde (`core/OOXML.md` §6.9). No abre LibreOffice.

- `md` y `txt` salen en UTF-8, sin BOM el primero y con BOM el segundo: sin él, el
  Bloc de notas de Windows y Excel pueden leer mal las tildes.
- **Sin tablas** o **sin texto**: `PDF_TOOL_FAILED` con `reason: "no-tables"` (solo
  `xlsx`) o `"no-text"` (solo `md` y `txt`). Cualquier otra falla del escritor,
  `reason: "write"`. `tool` es `"word"`, `"excel"`, `"markdown"` o `"text"`.
- **Lo que no es texto en una hoja escaneada** (solo `docx` y `pptx`; en los demás no se saca ninguna palabra por zona, porque no
  llevan la imagen que la muestra): el escudo, el sello, la firma o el código de barras. El
  OCR los lee como letras sueltas o no los ve, y la foto de la hoja se descarta. Se buscan en esa foto:
  1. Se borran las palabras que el OCR leyó bien: 3 letras o más con una confianza de 0,6 o más, y las que siguen en su
     renglón.
  2. Las manchas de tinta que quedan a 3,5 pt o menos son una sola zona. Vale si mide más de un cuerpo y medio de alto y
     de ancho.
  3. No vale una zona con 8 palabras leídas o más adentro (es el marco o la grilla de una tabla), ni la que toca un borde
     de la hoja y es una franja (la sombra del escáner), ni la que ocupa más del 60 % de la hoja.
  4. Cada zona se recorta y entra como una imagen de la página. Las palabras leídas bien no salen en el recorte, porque
     ya van como texto. Las demás palabras de la zona se sacan: se ven en la imagen.
  5. Una zona pareja (tinta en más del 75 % de su caja) que toca una línea es el fondo de una celda: va a `fills` con su
     color promedio.
  6. Se sacan también las motas: un signo de menos de 3 letras leído con menos de 0,6 de confianza fuera de todo renglón
     leído bien, y uno sin letras ni números encima de una línea, que es la línea misma.
  - Si la foto no se puede abrir, la página sigue como estaba.
- **Las líneas de una hoja escaneada** (todos los formatos). La foto no trae trazos, y sin ellos una tabla sale como
  texto suelto. Se buscan en la foto y se suman a `rules`:
  1. Es tinta lo que es más oscuro que el papel **de esa zona**: una hoja fotografiada no tiene el mismo tono en todos
     lados.
  2. Una línea es una tira de tinta de 2,8 pt de grosor o menos, casi sin cortes, con una inclinación de hasta 4°. Mide
     20 pt o más si es horizontal, y 9 pt o más si es vertical. Va recta, a la altura de su medio.
  3. No vale la que pasa por adentro de palabras (son sus letras), la que toca el borde de la foto (es la sombra del
     escáner), ni una de menos de 40 pt que no cruza ninguna otra.
- **Una hoja que es una foto** queda como imagen, aunque el OCR haya leído letras sueltas en ella: tiene menos de 10
  palabras leídas bien, y más del 25 % de su superficie es más oscura que el papel.
- **Una hoja con `unread`** queda entera como imagen en el Word y el PowerPoint, y va en `imagePages`; en los demás no aporta
  nada y va en `unreadPages`.
- **Una hoja que no se pudo leer bien** queda entera como imagen en el Word y el PowerPoint: la confianza media, pesada por letra, es
  menor a 0,8. Con 50 líneas o más, que es una planilla, menor a 0,88: rearmada sale en pedazos y ocupa el doble de
  hojas. Es preferible la foto a un texto equivocado, y va también en `imagePages`. Una hoja que es una foto
  sin texto, no. A los demás formatos, que no llevan imágenes, va lo que se leyó.
- **Un dibujo con una foto adentro** pasa a JPEG si como PNG pesa más de 300 KB y en JPEG menos de la mitad: el façade
  dibuja en PNG, y un documento de fotos llegaba a pesar diez veces más que el original.
- Plazo: `timeouts["layout-to-file"]` desde la última página terminada (ADR-263), con `CONVERT_TIMEOUT` y `details: {}`.
  Entre páginas cede el turno y mira la cancelación.

### 6.11 `editPdf`, `splitPoints` y `recodeImage`

ADR-258 §9, paso 3. `editPdf` cambia un PDF con `@cantoo/pdf-lib`, en un trabajo `pdf-tool`. Abre como §6.9, con las
mismas reglas de contraseña y de tope de páginas.

**Dos maneras de escribir:**

- **Sobre el mismo documento**: `crop`, `number`, `watermark`, `protect`, `unprotect`, y `arrange` si no se borra ni se
  inserta ninguna página. Conserva los marcadores, los vínculos y los formularios.
- **En un documento nuevo**, con `copyPages` como `mergePdfs`: `split`, y `arrange` si se borra o se inserta. Un
  marcador, un vínculo interno o un campo del original puede apuntar a una página borrada y dejarla adentro del archivo:
  se quitan. Los recursos que la página no usa, también adentro de sus formularios y patrones, no se copian: pueden ser de
  una página borrada.

En los dos casos se barren los objetos sin referencia antes de guardar (§6.6), y se saca la firma digital: el sello
queda como contenido de la página, y se quitan el campo, `Perms` y `SigFlags`.

**Cada una:**

- **`arrange`**: el giro se suma al de la página, módulo 360.
- **`crop`**: escribe `CropBox`, con la caja pasada del marco de la página vista al del PDF y sin salirse de la que ya
  tenía. `MediaBox` no cambia.
- **`number`**: qué página lleva qué texto sale de `pageNumbers`, y el lugar, de `numberOrigin` (`Contracts.md` §3.6.2), con el
  giro y el recorte de la página.
- **`watermark`**: el lugar, el tamaño y el ángulo salen de `watermarkPlacements`. Un texto va en Helvetica negrita, con
  `aspect` = su ancho dividido por el cuerpo, `height` es el cuerpo, y la mitad de las mayúsculas (0,36 del cuerpo) queda en el centro.
  Una imagen se incrusta una sola vez. Con `"below"` se dibuja antes que lo que ya tiene la página, sin cambiarle el estado gráfico.
- **En las dos**: las páginas pedidas que el archivo no tiene se ignoran, y un valor fuera de lo que declara `Contracts.md` es
  `InvalidInputError`. Una letra que la tipografía no puede escribir (fuera de WinAnsi) es `PDF_TOOL_FAILED` con `reason: "font"`.
- **`protect`**: AES-256. Sin `restrict`, la contraseña abre el archivo. Con `restrict`, se abre sin contraseña, sin
  permiso de imprimir, copiar ni modificar, y la contraseña es la de permisos. El acceso para lectores de pantalla
  queda siempre permitido.
- **`split`**: con `"every"`, partes de `count` páginas y la última con las que queden; `count` es un entero desde 1. Con
  `"ranges"`, una parte por rango, en el orden de la lista, o una sola con `join`; un rango vacío, invertido o fuera del
  archivo, o una lista vacía, es `InvalidInputError`, y con `join`, más de `pdf.maxPageCount` páginas es
  `reason: "pages"`. Con `"size"`, corta en `splitPoints`. Una parte de una sola página que igual pasa el máximo sale con
  `overLimit`.

**La contraseña no se conserva sola.** `@cantoo/pdf-lib` abre un PDF cifrado y lo guarda sin cifrar, aunque queden
restos de `Encrypt` en el archivo (probado el 2026-12-22 con la 2.11.1). Por eso toda edición que no sea `protect` ni
`unprotect` **vuelve a cifrar** cada parte con la contraseña de la primera fuente. Si esa contraseña era la de
permisos, el archivo se sigue abriendo sin ella y con los permisos que tenía. Un test abre el resultado sin contraseña
y tiene que fallar. Un PDF con las dos contraseñas, abierto con la de permisos, sale con esa en las dos: la otra no se
puede saber.

**`splitPoints`**: agrega páginas a una parte mientras entre en `maxBytes`. Estima con el tamaño de los objetos que usa
cada página, sin contar dos veces los compartidos, y comprueba guardando la parte. `editPdf` llama a la misma función:
lo que se dibuja antes es lo que sale.

**`recodeFile`**: decodifica una imagen como `convertImage` (§6.1: los mismos topes, la misma orientación del EXIF y un TIFF
página por página) y la guarda en el formato pedido. A PNG y a WebP conserva la transparencia, salvo la de un TIFF, que va sobre blanco; WebP y JPEG van con calidad 0,9, y JPEG sobre
blanco. Un GIF animado da su primer cuadro. No copia los datos de la foto, como el lugar o la fecha.

**`recodeImage`**: de PNG a JPEG con calidad 0,9 y fondo blanco, con `recode-native.ts`. Plazo:
`timeouts["recode-image"]`.

**Imágenes a PDF con hoja y margen** (ADR-258 §5): `ConvertImageInput` gana `page?: ImagePdfOptions`. Con `"a4"`, la imagen
va centrada, entera y sin deformar en lo que deja el margen, y no se agranda más allá de su tamaño real. Con
`"image"`, la hoja crece lo que pide el margen. Ausente es el camino de anonimizar, sin ningún cambio.

### 6.12 Leer y cortar el contenido de una página

Lo usan §6.13, §6.15, §6.16 y §6.17. Va en `pdf-content.ts`.

- **Un lector propio, con la posición en bytes de cada operador.** `parseContentStream` de `@cantoo/pdf-lib` no sirve
  para escribir: se saltea las imágenes incrustadas (`BI…EI`), y se perderían.
- **Se corta, no se vuelve a escribir.** Sacar algo es copiar los bytes originales sin ese tramo. Lo que no se toca
  queda idéntico.
- Sigue `q`/`Q`, `cm`, `Tr`, `BDC`/`EMC` y entra en los Form XObject, una vez por objeto y estado (si llega a la vista u
  oculto, §6.13) y con tope de 12 niveles.
- **`inspectPdf`** cuenta con él `textlessPages` (dibuja una imagen y ningún texto) y `hiddenTextPages` (todo su texto está en
  modo 3 o 7). Un contenido que no se puede leer no cuenta en ninguna.

### 6.13 `clean` y `extractImages`

ADR-258 §2. **`clean`** saca del PDF:

- `Info`, el XMP del catálogo y de cualquier objeto, `PieceInfo`, `Thumb`, `LastModified` y el `ID` original;
- las anotaciones, salvo `Link` y los casilleros; de un `Link`, toda acción que no sea ir a una página o a una dirección
  `http`, `https` o `mailto`;
- los adjuntos (`EmbeddedFiles`, `AF`), el código (`JavaScript`, `OpenAction` con acción, `AA`) y `XFA`;
- `StructTreeRoot` y `MarkInfo`, porque `ActualText` y `Alt` pueden guardar un texto que ya no está en la página;
- el contenido de las capas apagadas, cortado con §6.12; después, `OCProperties`. Está apagada la que lo dice en
  `OCProperties/D` (`BaseState`, `ON`, `OFF`) o la que su `Usage/View` apaga, igual que en el visor
  (pdf.js, que no mira `AS`), y la pertenencia (`OCMD`) que da apagada por su política o su `VE`. Se corta en la
  página, en sus formularios, en sus patrones y en las apariencias que quedan. Un casillero o un vínculo que está en una capa
  apagada se saca entero, con su valor;
- los casilleros con la marca `Hidden`, con su valor: es un dato que no se ve. También un campo que no está en ninguna página.
  Uno con `NoView` o sin marca queda;
- lo que guarda el catálogo sobre personas o páginas que no se ven: `DSS` (certificados de quien firmó), `Legal`, `Threads` con
  sus datos, y las páginas ocultas de `Names/Templates`;
- de cada JPEG, los bloques `APP1`, `APP11`, `APP12`, `APP13` y `COM`, y la miniatura de `APP0` (`JFXX`): ahí van la ubicación, el
  autor y la miniatura. `APP14` queda, porque dice cómo leer el color. De un JPEG2000, las cajas `xml `, `uuid` y `uinf`;
- `ActualText`, `Alt`, `E` y el elemento de estructura (`SE`) de las marcas del contenido (`BDC` y `DP`), estén escritos ahí o en
  `Resources/Properties`, y los comentarios (`%`) del contenido;
- los recursos que ya no usa nadie, como un patrón que solo dibujaba una capa apagada;
- con `removeHiddenText`, los textos en modo 3. El modo 7 queda: no es texto escondido, sino un recorte con forma de letras,
  y sacarlo cambiaría la página.

Los marcadores, los destinos con nombre y lo escrito en un casillero **quedan**: el lector los muestra. Con una de las 14
tipografías estándar sin `Widths`, el ancho de lo que se corta sale de sus medidas conocidas; con cualquier otra sin anchos, si
después sigue texto en el mismo renglón, falla. Un formulario (`Form`) que se usa a la vista en un lugar y oculto
en otro se copia: cada uso se corta con su propio estado, y el que se ve queda igual.

Un texto blanco sobre blanco o tapado por una imagen **no** se busca: no hay forma segura de saberlo. El detalle no
lo promete. Al final se barren los objetos sin referencia. **Falla cerrado**: si el contenido de una página no se puede leer y
había algo que cortar, es `PDF_TOOL_FAILED` con `reason: "write"`. También si se cortó algo y no se pudo terminar de sacar los
recursos sin uso, porque lo cortado podría seguir en el archivo. En una página ilegible sin nada que cortar, los comentarios y
los recursos sin uso quedan.

Las claves de esta lista se sacan por lo que son, no por cómo se llaman: el estado de una casilla (`AP`) o un glifo (`CharProcs`)
pueden llamarse `AA`, `AF`, `Thumb` u `OC`, y quedan. Un color de patrón elegido antes de una capa apagada también se saca si solo
pintaba lo cortado. Un JPEG2000 con relleno al final se limpia igual.

**Límite conocido**: una capa apagada dentro de un glifo `Type3` o de una máscara (`SMask`) no se corta, ni acá ni al unir o separar. Es
una construcción válida, pero rara.

**`extractImages`** saca cada imagen que dibuja alguna página, en orden y una sola vez (la misma referencia o los
mismos bytes). Un JPEG sale como está, sin recomprimir. Las demás, en PNG, con su transparencia. No cuenta una de menos
de 16 píxeles de lado. Un JPEG2000, un fax (CCITT, JBIG2), un color indexado o CMYK no salen por acá: `complete: false`, y
el façade usa las de `pdf.readLayout` para **todo** el archivo, así no se mezclan ni se repiten. Sin ninguna,
`reason: "no-images"`.

### 6.14 `repairPdf`

Solo cuando `openPdf` da `reason: "open"` o no puede contar las páginas.

1. Se abre con `throwOnInvalidObject: false`. `@cantoo/pdf-lib` ya lee los objetos de corrido, sin el índice: un
   `startxref` roto o un archivo cortado abren solos (probado el 2026-12-23).
2. Sin catálogo o sin árbol de páginas, se arma uno nuevo con todos los objetos `Type /Page`, en el orden del archivo.
   Cada una necesita `MediaBox`: si no la hereda, A4. Una página sin contenido legible se descarta.
3. Se guarda y se vuelve a abrir: si no abre, o no quedó ninguna página, `reason: "open"`.

Si esto falla, el façade prueba con pdfjs, que tiene su propia recuperación: si dibuja alguna página, el PDF sale con
esas páginas como imagen, a 200 ppp, y su texto invisible encima.

### 6.15 `text-layer`: hacer que se pueda buscar

- El texto invisible lo escribe `@anonly/pdf-text` (`core/PDF_Text.md`), el mismo código que usa el Export Engine.
- Va en un contenido aparte al final de la página, entre `q` y `Q`, y con el contenido original también encerrado: una
  matriz sin cerrar correría el texto. No se toca nada más.
- Las cajas llegan en la página como se ve y pasan al marco del PDF, con el giro y el `CropBox`.
- Una página que ya tiene texto, aunque sea invisible, se saltea: quedaría dos veces.

### 6.16 `compress`

1. Se sacan los objetos sin referencia, se unen las secuencias idénticas y se comprimen las que no lo están.
2. **Las fotos**: cada imagen se achica a los ppp máximos según el tamaño más grande en que se dibuja, y se guarda en
   JPEG. Solo se cambia si el resultado pesa menos. Quedan como están las de 1 bit, las máscaras, las de menos de 64
   píxeles y las que el navegador no decodifica. La transparencia (`SMask`) se conserva.
3. **Niveles**: `"balanced"` es 150 ppp con calidad 0,75; `"smallest"`, 96 ppp con 0,55.
4. **`"target"`** prueba 200/0,85, 150/0,75, 120/0,65, 96/0,55 y 72/0,45, y se queda con el primero que entra. Si ninguno
   entra, sale el más liviano con `overLimit`. Cada prueba parte de los bytes originales, nunca de la anterior.
5. Si el resultado no pesa al menos un 2 % menos, salen los bytes originales con `unchanged`.

Una sola imagen decodificada vive a la vez.

### 6.17 `checkPdfa` y `pdfa`

El resultado declara PDF/A-2B. Nivel y herramienta: ADR-246 y `Export_Engine.md` §10.3.

**`checkPdfa`** dice qué páginas no se pueden archivar como están. Una página pasa solo si cumple todo; ante la duda,
va como imagen:

- todas las tipografías que usa están adentro del archivo (`FontFile`, `FontFile2` o `FontFile3`), también las de sus Form
  XObject. No hace falta para un texto invisible con la de `@anonly/pdf-text`;
- sin casilleros que pidan rehacer su apariencia (`NeedAppearances`): saldría con una letra que no está adentro;
- sin color `DeviceCMYK`, porque el perfil es sRGB, ni una imagen JPEG2000 o con `Interpolate`;
- sin filtro `LZW`, sin secuencias externas, sin PostScript y sin operadores que no estén en la norma.

**`pdfa`**: aplana los casilleros; las anotaciones con apariencia pasan a ser contenido de la página, para no perder un
comentario que se ve, y queda `Link`; limpia como `clean` con `removeHiddenText: false`; reemplaza las páginas de `images`
por su imagen y su texto invisible; y llama a `convertToPDFA({ conformance: "2B" })` antes de guardar. Sin contraseña.

Antes de publicar la acción, una muestra variada pasa por veraPDF, como en ADR-246 (`tests/pdfa/convert-pdfa.test.ts`). Es una herramienta de desarrollo y
no entra a la aplicación.

### 6.18 `readFormFields` y `fill`

- **`readFormFields`**: el tamaño de cada página, como se ve, y los casilleros: texto, casillas, opciones y listas, con sus widgets en la página como se ve. No informa botones ni
  firmas. Un formulario que es solo XFA da una lista vacía: el usuario puede escribir encima.
- **`fill`**, en orden: borra `XFA`; pone los valores; **aplana**; dibuja `stamps`, y barre los objetos sin referencia. Un nombre que no
  existe o uno de solo lectura es `InvalidInputError`.
- **Casillas con el mismo nombre y valores distintos** («Sí» y «No») son una sola pregunta: se informan como opciones (`radio`), y
  al elegir una se marca solo esa. Con el mismo valor son la misma casilla repetida.
- **Letra**: Helvetica. Un casillero sin tamaño declarado va a 12 puntos como máximo, igual que en la pantalla. Un texto con una letra fuera de WinAnsi es `reason: "font"`, antes de escribir nada.
- **`text`**: desde el borde de arriba de su caja, con los renglones del usuario: la primera línea de
  base a 0,95 del tamaño (0,94 en Times y 0,87 en Courier, donde la pone la pantalla) y las demás cada 1,2. No se corta
  ni se achica.
- **Letra y color de `text`**: Helvetica, Times o Courier, normal o negrita; se incrusta solo la referencia a las que se usan.
- **`highlight`**: la caja rellena con su color, al 50 % y con el modo de fusión `Multiply`: lo de abajo se lee.
- **`rect` y `ellipse`**: solo el borde, centrado sobre el de la caja.
- **`path`**: los puntos unidos con trazos rectos, con puntas y uniones redondas. Con `arrow`, la punta son dos trazos de
  `8 + 3 × lineWidth` puntos, a 0,5 radianes del último tramo.
- **Un color que no es `#rrggbb`, un grosor que no es positivo, un punto fuera de 0 a 1 o menos de dos puntos** es
  `InvalidInputError`, antes de escribir nada.
- **`check` y `cross`**: trazos, no una letra. **`image`**: entera y sin deformar en su caja, con su transparencia.
- La página girada se tiene en cuenta: lo agregado sale derecho para quien lee.

### 6.19 `compareFiles`

ADR-258 §4. Recibe las dos lecturas que ya usa el Word, con fotos y dibujos. No dibuja páginas.

1. **Las palabras** de cada archivo, en el orden de lectura de `@anonly/ooxml` (`readBlocks`, que pasa a exportarse como
   `readPlainWords(pages)`: palabra, página y caja). Una palabra partida al final del renglón va unida. Los encabezados y
   los pies van una sola vez, aparte y sin el número de página: si no, cada salto corrido sería una diferencia.
2. **Se comparan** en NFC, con los espacios y los guiones blandos afuera, y las comillas y rayas tipográficas igualadas a las rectas.
   Mayúsculas, tildes, números y puntuación **sí** cuentan.
3. **La búsqueda** es la de Myers, por palabra, con los extremos iguales recortados y un tope de 20 000 cambios. Si se pasa,
   se parte por los párrafos que son iguales y únicos en los dos.
4. **Una diferencia** es un tramo seguido. Lo sacado y lo agregado en el mismo lugar es `changed`. Dos tramos separados
   por una o dos palabras iguales de hasta 3 letras se unen.
5. **Con OCR** en alguno de los dos, un cambio de una sola letra en una palabra de confianza menor a 0,8 no se informa. Un
   cambio de una cifra se informa siempre: «1.000» y «9.000» no son lo mismo.
6. **Las imágenes** de cada archivo (fotos, sellos, firmas y dibujos) se comparan una a una, en orden, con una huella de
   16 × 16 grises. Se emparejan con la misma búsqueda; dos huellas son la misma imagen si la diferencia es menor al 10 % de la
   superficie **y** menor al 60 % de la tinta de la que más tiene, con el tono del papel llevado a blanco. Sin lo segundo, dos
   firmas distintas, que son casi todo papel, darían iguales: entre sí dan más de 130 %, y dos escaneos de la misma, 54 %
   como mucho. Con menos del 1 % de la superficie con tinta, la cuenta se hace sobre ese 1 %. Una imagen que no se puede abrir se compara por sus bytes. No se compara
   la página entera: un párrafo nuevo corre todo lo que sigue y la haría distinta. No entra la foto de la hoja misma.
7. El resultado va en el orden del modificado, y lo sacado, donde estaba.

**No ve** un cambio que es solo de formato: tipografía, color, negrita o el lugar en la hoja. El detalle lo dice.

### 6.20 `updateOffice` y los formatos viejos

- **A PDF**: `officeToPdf` acepta `LegacyOfficeFormat`. `OFFICE_KIND_BY_FORMAT` gana los seis, y el archivo se escribe con su
  extensión para que LibreOffice elija el lector. Valen las mismas opciones que para su par moderno.
- **`updateOffice`**: el mismo camino, con `storeToURL` y el filtro `MS Word 2007 XML`, `Calc MS Excel 2007 XML` o
  `Impress MS PowerPoint 2007 XML`. El host recibe `exportAs: "pdf" | "ooxml"`; ausente es `"pdf"`.
- **Las macros no pasan**: `.docx`, `.xlsx` y `.pptx` no las llevan. El detalle lo dice.
- **Con contraseña**: LibreOffice no lo abre y es `OFFICE_CONVERT_FAILED` con `phase: "load"`.
- Se controla que lo que sale empiece como un ZIP y tenga su parte principal; si no, `phase: "export"`.


---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Throttle |
|---|---|---|---|---|
| `CONVERSION_PAGE_FINISHED` (`EventChannel.Convert`) | al terminar de armar cada página de una imagen | `ConversionPageFinished` | async | no: una por página |
| `OFFICE_PASSWORD_REQUIRED` (`EventChannel.Convert`) | `decryptOffice` sin contraseña, o con una que el verificador rechaza | `OfficePasswordRequired` | async | no |

Los emite por su `ctx.bus`, como el PDF Engine emite `PAGE_PARSED` y
`PDF_PASSWORD_REQUIRED`. El Orchestrator traduce `CONVERSION_PAGE_FINISHED` a
`PIPELINE_PROGRESS` (`core/Orchestrator.md` §2). Un Office no emite progreso
por página: LibreOffice convierte el documento entero de una vez
(ADR-240 §7).

---

## 8. Eventos que consume

Ninguno. El Orchestrator lo invoca directamente, como al PDF Engine
(ADR-014).

---

## 9. Entradas

- `buffer.byteLength > 0`; si no, `InvalidInputError`.
- `sourceFormat` es uno de los siete de §6; si no, `InvalidInputError`.
- **El tope, antes de decodificar nada** (ADR-239 §3):
  - `width × height ≤ ctx.config.convert.maxImagePixels` (default
    50 000 000) y los dos lados `≤ ctx.config.convert.maxImageSide`
    (default 16 384), por imagen o por página;
  - en TIFF, la cantidad de páginas `≤ ctx.config.pdf.maxPageCount`, y se
    revisan **todas** las páginas antes de decodificar la primera;
  - si se pasa, `IMAGE_TOO_LARGE` (§11).
- **Office**:
  - `convertOffice`: `sourceFormat` en `"docx" | "xlsx" | "pptx"`; si no,
    `InvalidInputError`;
  - `decryptOffice`: `password`, si está, no vacío;
  - `alignDocx`: `cleanPackage` e `intermediatePdf` no vacíos, y
    `pages.length` igual a las páginas del intermedio; si no,
    `InvalidInputError`.

---

## 10. Salidas

- **Una página por imagen**, o por página de un TIFF, en orden.
- **Tamaño de página** (ADR-239 §5):
  - con una resolución declarada entre 100 y 1200 dpi en los dos ejes,
    ancho = `widthPx × 72 / dpiX` y alto = `heightPx × 72 / dpiY`, en
    puntos;
  - si la orientación rota 90° o 270°, se intercambian primero las dos
    resoluciones y las dos dimensiones;
  - sin una resolución válida, el lado largo mide **841,89 pt** y el otro
    conserva la proporción.
- **Contenido**: un único `XObject` de imagen por página, con sus píxeles
  nativos, dibujado con la matriz `[W 0 0 H 0 0]` que cubre la página
  entera, y ninguna otra operación de pintura. Es la condición de ADR-163.
- **Cómo se guarda la imagen**:
  - un JPEG con orientación 1 o sin orientación, que `createImageBitmap`
    decodificó, va **tal cual** con `embedJpg`;
  - todo lo demás va **sin pérdida**: los píxeles comprimidos con Flate,
    en `DeviceGray` si todos los píxeles son grises (R = G = B) y en
    `DeviceRGB` si no.
- **Metadatos del PDF intermedio**: `@cantoo/pdf-lib` por defecto. No se copian
  los metadatos de la imagen; el EXIF de un JPEG que va tal cual queda
  adentro de sus bytes, y no sale de la memoria (ADR-239, Consecuencias).
- `pageCount === ` páginas del PDF, `> 0`.

**Office** (ADR-240 §3):

- **El paginado es el de LibreOffice**: un Word con sus páginas, secciones y
  tamaños; un Excel como páginas impresas, con su área de impresión, su
  escalado y sus saltos, sin las hojas, filas y columnas ocultas; un
  PowerPoint con una página por diapositiva visible, sin las notas del orador.
- **El PDF intermedio no lleva nada por fuera de la página** (§6.6, paso 5):
  en sus bytes no quedan el título, el autor, ninguna dirección de enlace ni
  la palabra «LibreOffice».
- **`cleanPackage`** solo con un Word, y es el paquete que convirtió
  LibreOffice. El original no sale del motor.
- **`mergedPdf`** tiene las páginas del intermedio, idénticas, y después las
  extra, en el orden de `extraPdf`.

---

## 11. Errores posibles

Todos con `engineId: "convert"`, salvo `UnsupportedFormatError`, que es de
`"core"`. Terminan en `PIPELINE_FAILED` (el Orchestrator lo propaga, como
`PDF_INVALID`), con dos excepciones: `OFFICE_PASSWORD_REQUIRED` deja el
documento esperando la contraseña, y un error de `align-docx` deja el
documento sin el Word limpio (`core/Orchestrator.md` §2).

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `IMAGE_TOO_LARGE` | `ImageTooLargeError` | pasa el tope de §9. `details`: `{ reason: "pixels" \| "side" \| "pages", width?, height?, pageIndex?, pageCount? }` | no | la UI muestra el aviso de ADR-239 §6 |
| `IMAGE_DECODE_FAILED` | `ImageDecodeFailedError` | la cabecera no es válida o no coincide con `sourceFormat`; `createImageBitmap` o `utif2` fallan; un JPEG aritmético; un TIFF que `utif2` no lee. `details`: `{ pageIndex }` | no | idem |
| `CONVERT_TIMEOUT` | `ConvertTimeoutError` | una página tarda más que `workerPool.timeouts["convert-image"]` (default 30 000 ms), con `details: { pageIndex }`; o un documento pasa `timeouts["convert-office"]`, `["office-to-pdf"]`, `["pdf-tool"]`, `["layout-to-file"]`, `["compare-files"]`, `["decrypt-office"]` o `["align-docx"]`, con `details: {}`. En `pdf-tool` y `layout-to-file` el plazo cuenta desde el último avance (ADR-263) | no | idem; en `align-docx`, el Orchestrator no lo propaga (§6.7) |
| `OFFICE_CONVERT_FAILED` | `OfficeConvertFailedError` | ADR-240 §8, ADR-242 §4 y ADR-243 §7. `details: { phase }`: `"decrypt"` (OLE, `EncryptionInfo` o HMAC), `"clean"` (§6.6, paso 1), `"load"` (`loadComponentFromURL` da `null`), `"preprocess"` (quedan cambios), `"export"` (el filtro falla), `"align"` (§6.7). Un `RuntimeError` del WebAssembly, o el host anidado que se cae, cuenta en la fase en la que estaba | no | la UI dice que el archivo no se pudo abrir, sin decir que está dañado; en `"align"`, el Orchestrator no lo propaga |
| `OFFICE_PASSWORD_REQUIRED` | `OfficePasswordRequiredError` | §6.5. `details: { incorrect }` | no lo reintenta el pool (ADR-049 §4) | el Orchestrator espera `retryWithPassword` |
| `FORMAT_UNSUPPORTED` | `UnsupportedFormatError` (de `@anonly/shared`, `engineId: "core"`) | §6.5: cifrado Extensible, RC4 o IRM. `details: { reason: "office-encryption" }` | no | la UI dice que se guarde el archivo sin contraseña desde Office |
| `PDF_TOOL_FAILED` | `PdfToolFailedError` | §6.9 a §6.18. `details: { tool, reason }` | no | la UI lo muestra en la fila del archivo |
| `PDF_PASSWORD_REQUIRED` | `PdfToolPasswordRequiredError` | §6.9. `details: { incorrect }`. Mismo código que el PDF Engine, sin su evento: el façade discrimina por `code` | no | la UI pide la contraseña |
| `INVALID_INPUT` | `InvalidInputError` | §9, o un decoder de §6 recibe algo que no tiene la forma de su salida | no | bug del caller o del transporte |
| `CANCELLED` | `CancelledError` | cancelación | — | flujo normal |

---

## 12. Consideraciones de rendimiento

Medido en el spike (`roadmap/formatos/Spike_Imagenes_2026-11-23.md`, banco
Windows, sintéticos):

- Cabecera: 5 a 15 ms, incluso con un TIFF de 10 000 páginas.
- JPEG tal cual: unos 20 ms por página.
- Sin pérdida: entre 1,2 y 2,9 s por página A4 o foto de 12 MP.
- TIFF G4, el de escáner: 0,55 s de decodificación por página A4.
- Pico de la conversión: entre 20 y 36 bytes por píxel. Con 50 MP, entre
  1,0 y 1,8 GB, que vuelven cuando el Orchestrator termina el pool, antes
  del OCR.

Una sola página decodificada vive a la vez: se decodifica, se comprime, se
agrega al PDF y se sueltan sus píxeles antes de la siguiente.

**Office**, medido en los spikes (`Plan_1.2.md` §8.3 a §8.9, banco Windows,
sintéticos y documentos de prueba de LibreOffice, sin documentos reales):

- Cargar el conversor recortado: 2,9 s. El Worker de LibreOffice ocupa unos
  600 MB, que vuelven al terminarlo.
- Descifrar: 0,37 s para derivar la clave de Office 2013; 0,8 s y 1,3 veces
  el archivo en memoria para 250 MB en Agile; Standard suma hasta 2,3 veces.
- Limpiar el Word: 3,4 ms de mediana y 43 ms en el p99.
- Esperar la aceptación de 6.000 cambios: 0,93 s. Limpiar el PDF intermedio:
  de 1 a 16 ms hasta 10 páginas y 1,25 s con 500.
- Alinear: unos 0,7 s y 240 MB por millón de caracteres, lineal. El
  alineador de la implementación tiene que ocupar menos que el del prototipo
  (ADR-243 §3).
- Convertir las páginas extra con el conversor vivo: 35 ms de mediana;
  sumarlas al PDF, 9 ms. Con el conversor cerrado, volver a abrirlo suma
  unos 2,7 s.
- La [medición en Windows](../roadmap/formatos/Cierre_1.2_2026-12-19.md)
  mantiene los dos números del Word limpio (ADR-243 §11). El pico de
  importación fue de 1.754 MB con 4 millones de caracteres y de 2.256 MB
  con 100 JPEG, en documentos sintéticos separados.
  - `docxCloseWorkerChars` = `0`: el conversor se cierra siempre antes de
    alinear;
  - `docxMaxChars` = `4 000 000` caracteres.

---

## 13. Casos límite

1. **PNG, JPEG, WebP, GIF, BMP y AVIF**: una página cada uno.
2. **TIFF de varias páginas**: una página por IFD de la cadena principal,
   en orden; las miniaturas y las subimágenes no cuentan.
3. **GIF o WebP animado**: una página, con el primer cuadro.
4. **JPEG con orientación 2 a 8**: se decodifica (Chromium aplica la
   orientación) y va sin pérdida, con las dimensiones ya rotadas.
5. **JPEG aritmético**: `createImageBitmap` falla → `IMAGE_DECODE_FAILED`.
   No se pasa tal cual aunque `embedJpg` lo acepte.
6. **Imagen con alfa**: se aplana sobre blanco.
7. **Imagen gris**: `DeviceGray`.
8. **TIFF CMYK**: conversión propia (§6.3).
9. **TIFF con orientación**: el motor la aplica.
10. **Resolución fuera de 100 a 1200 dpi, o ausente**: lado largo de
    841,89 pt.
11. **Una página pasa el tope**: `IMAGE_TOO_LARGE` sin decodificar nada.
12. **TIFF con más páginas que `pdf.maxPageCount`**: `IMAGE_TOO_LARGE` con
    `reason: "pages"`.
13. **Cabecera que no coincide con el `sourceFormat`**:
    `IMAGE_DECODE_FAILED` con `pageIndex: 0`.
14. **Cancelación a mitad de un TIFF**: aborta, descarta el PDF parcial y
    no emite más `CONVERSION_PAGE_FINISHED`.
15. **Un Word con cambios y comentarios**: el paquete limpio no los tiene, y
    LibreOffice convierte ese paquete. El PDF no muestra lo borrado ni los
    comentarios.
16. **Un paquete que llega a LibreOffice con cambios** (falla de la
    limpieza): `OFFICE_CONVERT_FAILED` con `phase: "preprocess"`, sin PDF.
17. **Un Excel con una hoja protegida y notas**: las notas se vacían, se
    ocultan y no se imprimen.
18. **Un Excel o un PowerPoint**: sin `cleanPackage` ni `docxFigureText`, y
    el conversor se cierra al terminar.
19. **Un archivo que LibreOffice no abre**: `phase: "load"`.
20. **El WebAssembly se cae** a mitad: `OFFICE_CONVERT_FAILED` en la fase
    en curso; el host se termina.
21. **Un Office cifrado sin contraseña**, **con la equivocada** y **con la
    correcta** (§6.5).
22. **Un cifrado que no entra**: `UnsupportedFormatError` con
    `"office-encryption"`, sin pedir la contraseña.
23. **Un Agile con el HMAC alterado**: `phase: "decrypt"`.
24. **Un Word grande** (`docxTextLength ≥ docxCloseWorkerChars`): el
    conversor se cierra al terminar `convertOffice`, y `alignDocx` lo vuelve
    a abrir solo si hay páginas extra.
25. **Un Word sin texto que LibreOffice no dibuja**: `extraPageCount: 0`,
    sin `extraPdf` ni `mergedPdf`, y sin cargar el conversor si estaba
    cerrado.
26. **Un Word con un cuadro de texto que no se dibuja**: una página extra
    con su texto y su etiqueta; `mergedPdf` termina en esa página.
27. **Un `align-docx` que vence**: `CONVERT_TIMEOUT` con `details: {}`.
28. **Una imagen de `word/media` que ninguna página dibuja**: queda sin
    ubicar en la alineación, sin error.

---

## 14. Casos de prueba

Los tests de Node mockean `decode-native.ts` (§6.2) y el conversor anidado
por su frontera de mensajes (`office-host-port.ts`, §6.4): ningún test de
Node carga LibreOffice. Los lectores de cabecera, el tamaño de página,
`utif2`, `@cantoo/pdf-lib`, `@anonly/ooxml` y `crypto.subtle` corren sin mock. Los
fixtures son sintéticos, generados en el test o en `tests/fixtures/`, con
datos inventados; los Word cifrados son los cuatro del árbol de LibreOffice.

| Nombre | Archivo | Tipo | Notas |
|---|---|---|---|
| `returns one page per image and per TIFF page` | `contract.test.ts` | contract | casos 1 y 2 |
| `emits CONVERSION_PAGE_FINISHED once per page in order` | `contract.test.ts` | contract | §7 |
| `each page is a single native-size image covering the page` | `contract.test.ts` | contract | §10, ADR-163: un solo `XObject`, matriz `[W 0 0 H 0 0]`, píxeles nativos |
| `decodeConvertOutput returns a valid output as is` | `contract.test.ts` | contract | §6, patrón ADR-055 |
| `decodeConvertOutput throws InvalidInputError on a malformed value` | `edge.test.ts` | edge | §11: `null`, `{}`, sin `pdf`, `pageCount` no numérico y un resultado envuelto (`{ output: <válido> }`) |
| `reads width, height, resolution and orientation from each header` | `unit.test.ts` | unit | §6.1, un caso por formato |
| `page size follows the declared resolution` | `unit.test.ts` | unit | §10: 300 dpi da una A4 desde 2480×3508 |
| `a missing or out-of-range resolution gives an A4 long side` | `unit.test.ts` | unit | §10, caso 10: 99 y 1201 dpi caen acá |
| `a 90 degree orientation swaps resolutions and dimensions` | `unit.test.ts` | unit | §10 |
| `an unrotated JPEG is embedded as is` | `unit.test.ts` | unit | §10: los bytes del JPEG aparecen en el PDF |
| `a rotated JPEG is re-encoded without loss` | `unit.test.ts` | unit | caso 4 |
| `a gray image is stored as DeviceGray` | `unit.test.ts` | unit | caso 7 |
| `alpha is flattened on white` | `unit.test.ts` | unit | caso 6 |
| `TIFF CMYK is converted without toRGBA8` | `unit.test.ts` | unit | caso 8, §6.3: no se crea `window` |
| `an animated GIF or WebP gives one page with its first frame` | `unit.test.ts` | unit | caso 3 |
| `TIFF orientation is applied by the engine` | `unit.test.ts` | unit | caso 9 |
| `TIFF thumbnails and sub-IFDs are not pages` | `unit.test.ts` | unit | caso 2 |
| `an image over the pixel cap throws IMAGE_TOO_LARGE before decoding` | `edge.test.ts` | edge | caso 11: el mock de `decode-native` no se llama |
| `a side over the cap throws IMAGE_TOO_LARGE` | `edge.test.ts` | edge | caso 11, `reason: "side"` |
| `a TIFF page over the cap fails before decoding the first page` | `edge.test.ts` | edge | §9 |
| `a TIFF with too many pages throws IMAGE_TOO_LARGE` | `edge.test.ts` | edge | caso 12 |
| `an arithmetic JPEG throws IMAGE_DECODE_FAILED` | `edge.test.ts` | edge | caso 5 |
| `a header that does not match the source format throws IMAGE_DECODE_FAILED` | `edge.test.ts` | edge | caso 13 |
| `a page over the timeout throws CONVERT_TIMEOUT` | `edge.test.ts` | edge | §11 |
| `cancel mid-TIFF discards the partial PDF` | `edge.test.ts` | edge | caso 14 |
| `only one decoded page is alive at a time` | `edge.test.ts` | edge | §12 |
| `una foto JPEG, un PNG, un TIFF de 3 páginas y un AVIF se importan, se anonimizan y se exportan` | `tests/e2e/image-import.spec.ts` | e2e | frente 8 de `roadmap/Plan_1.2.md`; app empaquetada, decodificación real |
| `decryptOffice opens Agile and Standard with the right password` | `contract.test.ts` | contract | §6.5, caso 21: los cuatro Word cifrados del árbol de LibreOffice (ADR-242, Consecuencias) |
| `decryptOffice without a password emits OFFICE_PASSWORD_REQUIRED with incorrect false` | `contract.test.ts` | contract | §6.5, §7 |
| `a wrong password is rejected by the verifier with incorrect true` | `unit.test.ts` | unit | §6.5, caso 21: no se llama a `decrypt` de `crypto.subtle` |
| `an unsupported encryption throws office-encryption before asking for a password` | `edge.test.ts` | edge | caso 22 |
| `a tampered Agile HMAC throws OFFICE_CONVERT_FAILED in phase decrypt` | `edge.test.ts` | edge | caso 23 |
| `the password never reaches the office host, a log or an error` | `edge.test.ts` | edge | §5, §6.5: spy sobre el puerto del host, el logger y `details` |
| `every zetajs URL comes from officeAssetsBase and never from a CDN` | `unit.test.ts` | unit | §6.4, ADR-248 §2: el `Module` que arma el host |
| `decryptOffice does not load the converter` | `unit.test.ts` | unit | §6.4: el mock del host no se crea |
| `convertOffice converts the clean package, not the original` | `contract.test.ts` | contract | §6.6, paso 1, caso 15: lo que recibe el host es la salida de `cleanDocx` |
| `convertOffice returns cleanPackage and docxTextLength only for a Word` | `contract.test.ts` | contract | §6, caso 18 |
| `convertOffice passes figureText from cleanDocx as docxFigureText` | `contract.test.ts` | contract | ADR-243 §10.2: con `true` y con `false`; ausente en Excel y PowerPoint |
| `the intermediate PDF has no Info, XMP, Annots or catalog extras` | `unit.test.ts` | unit | §6.6, paso 5, con `@cantoo/pdf-lib` real: tampoco quedan como objetos huérfanos |
| `the export filter data disables tags and notes` | `unit.test.ts` | unit | §6.6, paso 4 |
| `a package with tracked changes left fails in phase preprocess` | `edge.test.ts` | edge | caso 16 |
| `a protected sheet hides its notes instead of deleting them` | `unit.test.ts` | unit | caso 17, con tope de vueltas |
| `a null load fails in phase load and a crashed host in the current phase` | `edge.test.ts` | edge | casos 19 y 20 |
| `the converter closes after a large Word, an Excel and a PowerPoint` | `unit.test.ts` | unit | §6.4, casos 18 y 24 |
| `convertOffice over its timeout throws CONVERT_TIMEOUT with empty details` | `edge.test.ts` | edge | §6.6 |
| `alignDocx returns the alignment and no extra PDF when everything is drawn` | `contract.test.ts` | contract | caso 25: el host no se abre si estaba cerrado |
| `alignDocx appends the unseen-text pages after the intermediate ones` | `contract.test.ts` | contract | §10, caso 26: `mergedPdf` = intermedio idéntico + `extraPdf` |
| `alignDocx reopens a closed converter only for extra pages` | `unit.test.ts` | unit | caso 24 |
| `drawn images are matched to word/media parts by thumbnail` | `unit.test.ts` | unit | §6.7, paso 2, con un giro y un espejo |
| `an align failure throws OFFICE_CONVERT_FAILED in phase align` | `edge.test.ts` | edge | §6.7 |
| `alignDocx over its timeout throws CONVERT_TIMEOUT with empty details` | `edge.test.ts` | edge | caso 27 |
| `a word/media image that no page draws is left unlocated without error` | `unit.test.ts` | unit | caso 28 |
| `decodeDecryptOfficeOutput, decodeConvertOfficeOutput and decodeAlignDocxOutput reject malformed values` | `edge.test.ts` | edge | §6, patrón ADR-055, los mismos casos que `decodeConvertOutput` |
| `un Word, un Excel y un PowerPoint se importan, se anonimizan y se exportan en PDF` | `tests/e2e/office-import.spec.ts` | e2e | frente 8; app empaquetada, LibreOffice real, CSP real |
| `un Word cifrado pide la contraseña, rechaza la equivocada y abre con la correcta` | `tests/e2e/office-import.spec.ts` | e2e | frente 8; ADR-242 §3 |
| `officeToPdf sends the original package without cleaning it` | `contract.test.ts` | contract | §6.8: lo que recibe el host son los bytes de entrada, y no se llama a `cleanDocx` |
| `officeToPdf maps each option to its export filter data` | `unit.test.ts` | unit | §6.8, paso 3: los tres tipos, con cada opción en los dos valores |
| `officeToPdf shows or hides tracked changes without accepting them` | `unit.test.ts` | unit | §6.8, paso 2 |
| `officeToPdf keeps the PDF metadata and annotations` | `unit.test.ts` | unit | §6.8: no pasa por `pdf-clean.ts` |
| `officeToPdf reuses the open converter and reopens it after a failure` | `unit.test.ts` | unit | §6.8: un host para dos archivos, y uno nuevo tras una falla |
| `convertOffice still cleans a Word with comments and tracked changes` | `unit.test.ts` | unit | §6.6 y §6.8: el camino de anonimizar no cambia y su pedido va sin `faithful` |
| `a Word cancelled while it is cleaned never creates a converter` | `edge.test.ts` | edge | caso 14, con un Word |
| `inspectPdf returns the page count and detects a signature and encryption` | `contract.test.ts` | contract | §6.9 |
| `mergePdfs keeps the order, size and rotation of every page` | `contract.test.ts` | contract | §6.9 |
| `mergePdfs flattens form fields and leaves no signature` | `unit.test.ts` | unit | §6.9 |
| `flattening keeps hidden fields hidden and scales each appearance` | `unit.test.ts` | unit | §6.9: unir, separar y PDF/A |
| `mergePdfs opens an encrypted source with its password and saves without one` | `unit.test.ts` | unit | §6.9 |
| `a missing or wrong PDF password throws PDF_PASSWORD_REQUIRED with incorrect` | `edge.test.ts` | edge | §6.9, y la contraseña no aparece en el error ni en el logger |
| `an unreadable PDF throws PDF_TOOL_FAILED with reason open` | `edge.test.ts` | edge | §6.9, en `inspect` y en `merge` |
| `a PDF over maxPageCount throws PDF_TOOL_FAILED with reason pages` | `edge.test.ts` | edge | §6.9 |
| `decodeInspectPdfOutput rejects malformed values` | `edge.test.ts` | edge | §6, patrón ADR-055 |
| `layoutToFile writes each format without opening LibreOffice` | `contract.test.ts` | contract | §6.10 |
| `a Word with keepOfficeOpen leaves LibreOffice open for the next one (ADR-260)` | `unit.test.ts` | unit | §6.4 |
| `the seal and the signature of a scan go to the Word as images` | `scan-pictures.test.ts` | unit | §6.10 |
| `frames, scanner shadows and unread lines are not pictures` | `scan-pictures.test.ts` | edge | §6.10 |
| `the lines of a scanned table are its rules` | `scan-pictures.test.ts` | unit | §6.10 |
| `the strokes of the letters are not rules` | `scan-pictures.test.ts` | edge | §6.10 |
| `a page that is a photo stays a photo` | `scan-pictures.test.ts` | unit | §6.10 |
| `a page the OCR read poorly stays an image in Word` | `scan-pictures.test.ts` | unit | §6.10 |
| `a shaded cell is a fill and specks are dropped` | `scan-pictures.test.ts` | unit | §6.10 |
| `a format without images keeps every word that was read` | `scan-pictures.test.ts` | edge | §6.10 |
| `a drawing with a photo is written as JPEG` | `scan-pictures.test.ts` | unit | §6.10 |
| `layoutToFile fails without tables or without text` | `edge.test.ts` | edge | §6.10, y un Word sin texto sale |
| `layoutToFile over its timeout throws CONVERT_TIMEOUT` | `edge.test.ts` | edge | §6.10 |
| `layoutToFile renews its deadline after each page and stops between pages when cancelled` | `edge.test.ts` | edge | ADR-263 |
| `editPdf renews its deadline while it advances` | `edge.test.ts` | edge | ADR-263 |
| `editPdf decodes its outputs` | `pdf-edit.test.ts` | contract | §6.11, los tres decodificadores |
| `arrange reorders and rotates in place` | `pdf-edit.test.ts` | unit | §6.11, conserva marcadores y formulario |
| `a deleted page leaves nothing in the file` | `pdf-edit.test.ts` | contract | §6.11, busca su contenido en los bytes ya descomprimidos |
| `arrange inserts pages from another PDF` | `pdf-edit.test.ts` | unit | §6.11 |
| `crop writes the visible box on rotated pages` | `pdf-edit.test.ts` | unit | §6.11 |
| `numbers follow numberOrigin on a rotated and cropped page` | `pdf-edit.test.ts` | unit | §6.11 |
| `numbers use the chosen font, color and pages` | `pdf-edit.test.ts` | unit | §6.11 |
| `the watermark follows watermarkPlacements and rejects letters without a glyph` | `pdf-edit.test.ts` | unit | §6.11 |
| `an image watermark is embedded once` | `pdf-edit.test.ts` | unit | §6.11 |
| `a watermark below is drawn before the page content` | `pdf-edit.test.ts` | unit | §6.11 |
| `marks on pages the file does not have are ignored` | `pdf-edit.test.ts` | edge | §6.11 |
| `numbering and watermark options out of range are rejected` | `pdf-edit.test.ts` | contract | §6.11 |
| `every edit keeps the password of its source` | `pdf-edit.test.ts` | contract | §6.11, de apertura y de permisos |
| `protect and unprotect change who can open the file` | `pdf-edit.test.ts` | unit | §6.11 |
| `split by cuts, by page and by size` | `pdf-edit.test.ts` | unit | §6.11; «by page» es `every` con 1 |
| `split every few pages leaves the rest in the last part` | `pdf-edit.test.ts` | unit | §6.11 |
| `split by ranges keeps the order and can join them` | `pdf-edit.test.ts` | unit | §6.11 |
| `split rejects ranges outside the file` | `pdf-edit.test.ts` | contract | §6.11 |
| `joining ranges over maxPageCount throws PDF_TOOL_FAILED with reason pages` | `edge.test.ts` | edge | §6.11 |
| `splitPoints matches the parts that editPdf writes` | `pdf-edit.test.ts` | contract | §6.11 |
| `a single page over the limit is marked` | `pdf-edit.test.ts` | edge | §6.11 |
| `every edit removes the digital signature and keeps its stamp` | `pdf-edit.test.ts` | edge | §6.11 |
| `recodeImage returns a JPEG on white` | `pdf-edit.test.ts` | unit | §6.11 |
| `recodeFile keeps transparency in PNG and flattens it in JPEG` | `pdf-edit.test.ts` | unit | §6.11 |
| `recodeFile returns one image per TIFF page` | `pdf-edit.test.ts` | unit | §6.11 |
| `split keeps an image named in another stream` | `pdf-edit.test.ts` | edge | §6.11: el nombre termina un flujo y `Do` empieza el siguiente |
| `a form with its own resources does not carry removed pages` | `pdf-edit.test.ts` | edge | §6.11 |
| `a layer that is off does not show up after merging or splitting` | `pdf-edit.test.ts` | edge | §6.9 |
| `a field in a layer that is off is not stamped` | `pdf-fill.test.ts` | edge | §6.9 |
| `a checked box without AS keeps its mark` | `pdf-fill.test.ts` | edge | §6.9 |
| `a shared pattern does not carry removed pages` | `pdf-edit.test.ts` | edge | §6.11 |
| `clean keeps text that clips a drawing` | `pdf-clean-tool.test.ts` | unit | §6.13 |
| `layoutToFile reports the pages it could not read` | `scan-pictures.test.ts` | unit | §6.10, `imagePages` y `unreadPages` |
| `an image goes centered on A4 with its margin` | `unit.test.ts` | unit | §6.11 |
| `cutting a content stream keeps every other byte` | `pdf-content.test.ts` | unit | §6.12, con una imagen incrustada |
| `inspectPdf counts pages without text and with hidden text` | `pdf-content.test.ts` | unit | §6.12 |
| `clean leaves no trace of what it removes` | `pdf-clean-tool.test.ts` | contract | §6.13, busca cada dato en los bytes ya descomprimidos |
| `clean keeps the page as it looked` | `pdf-clean-tool.test.ts` | unit | §6.13, texto visible, vínculos y capas prendidas |
| `clean cuts a layer turned off by its usage, in patterns and appearances` | `pdf-clean-tool.test.ts` | unit | §6.13 |
| `clean keeps a form that is hidden in one place and visible in another` | `pdf-clean-tool.test.ts` | edge | §6.13 |
| `clean removes hidden fields, certificates and hidden pages` | `pdf-clean-tool.test.ts` | unit | §6.13 |
| `clean keeps a state or a glyph named like a hidden key` | `pdf-clean-tool.test.ts` | edge | §6.13 |
| `clean fails when the unused resources cannot be removed` | `pdf-clean-tool.test.ts` | edge | §6.13 |
| `clean removes a pattern chosen before the layer that used it` | `pdf-clean-tool.test.ts` | edge | §6.13 |
| `clean leaves no unused resources nor comments in the content` | `pdf-clean-tool.test.ts` | edge | §6.13 |
| `clean removes the hidden text only when asked` | `pdf-clean-tool.test.ts` | unit | §6.13 |
| `clean fails when it cannot read what it must cut` | `pdf-clean-tool.test.ts` | edge | §6.13 |
| `extractImages returns each image once and JPEG untouched` | `pdf-clean-tool.test.ts` | unit | §6.13 |
| `repairPdf rebuilds the page tree` | `pdf-repair.test.ts` | unit | §6.14 |
| `repairPdf without a page to recover fails` | `pdf-repair.test.ts` | edge | §6.14 |
| `the text layer lands on the words of a rotated page` | `pdf-text-layer.test.ts` | unit | §6.15 |
| `a page that already has text is skipped` | `pdf-text-layer.test.ts` | edge | §6.15 |
| `compress shrinks photos and keeps what gets heavier` | `pdf-compress.test.ts` | unit | §6.16 |
| `compress to a target stops at the first level that fits` | `pdf-compress.test.ts` | unit | §6.16, y `overLimit` |
| `compress returns the original when nothing is gained` | `pdf-compress.test.ts` | edge | §6.16 |
| `checkPdfa sends doubtful pages to image` | `pdf-a.test.ts` | unit | §6.17, un caso por regla |
| `pdfa declares 2B and keeps visible annotations` | `pdf-a.test.ts` | contract | §6.17 |
| `readFormFields describes each kind of field` | `pdf-fill.test.ts` | contract | §6.18 |
| `fill writes the values and leaves no fields` | `pdf-fill.test.ts` | unit | §6.18 |
| `boxes with one name and different values are options` | `pdf-fill.test.ts` | edge | §6.18 |
| `fill draws text, marks and a signature on a rotated page` | `pdf-fill.test.ts` | unit | §6.18 |
| `fill draws shapes, strokes and highlights with their color` | `pdf-fill.test.ts` | unit | §6.18 |
| `fill writes each text with its font, weight and color` | `pdf-fill.test.ts` | unit | §6.18 |
| `fill rejects a stamp with an invalid color, width or point` | `pdf-fill.test.ts` | contract | §6.18 |
| `fill rejects a letter without a glyph before writing` | `pdf-fill.test.ts` | edge | §6.18 |
| `compare ignores line and page breaks` | `compare.test.ts` | contract | §6.19 |
| `compare reports added, removed and changed text` | `compare.test.ts` | unit | §6.19, con sus cajas |
| `compare reports a different signature with the same text` | `compare.test.ts` | unit | §6.19 |
| `compare tells apart two thin signatures and an empty box` | `compare.test.ts` | unit | §6.19 |
| `compare always reports a changed digit` | `compare.test.ts` | edge | §6.19 |
| `compare skips doubtful OCR letters` | `compare.test.ts` | edge | §6.19 |
| `compare handles two unrelated long files` | `compare.test.ts` | edge | §6.19, 60 000 palabras en menos de 5 s |
| `old Office formats convert and update` | `unit.test.ts` | unit | §6.20, con el host simulado: extensión, filtro y `exportAs` |
| `every new output is decoded` | `edge.test.ts` | edge | §6, los decodificadores de §6.13 a §6.19 |
| `decodeLayoutToFileOutput rejects malformed values` | `edge.test.ts` | edge | §6, patrón ADR-055 |

Cobertura ≥ 85 % de líneas del paquete (R-13), con su glob en
`vitest.config.ts` en el mismo PR.

---

## 15. Checklist de implementación

- [x] 1. Paquete `convert-engine` con `package.json`, `tsconfig` y las
  dependencias de §4 en versión exacta.
- [x] 2. Las clases de §11 en `convert.errors.ts`.
- [x] 3. Lectores de cabecera (§6.1).
- [x] 4. `decode-native.ts` (§6.2) y el camino de TIFF (§6.3).
- [x] 5. Tamaño de página y armado con `@cantoo/pdf-lib` (§10).
- [x] 6. `convertImage` con el tope, el plazo por página, la cancelación y
  `CONVERSION_PAGE_FINISHED`.
- [x] 7. `decodeConvertOutput`.
- [x] 8. El worker del pool `convert`.
- [x] 9. `utif2` en el aviso de licencias de terceros (ADR-196), con su
  test.
- [x] 10. Tests de §14 y glob de cobertura.
- [x] 11. `decryptOffice` con el lector de OLE, Agile y Standard (§6.5).
- [x] 12. `office-host.js`, `office-thread-wrap.js` y `office-thread.js`,
  servidos en `officeAssetsBase`, y `office-host-port.ts` (§6.4).
- [x] 13. `convertOffice` con la limpieza, el preproceso, los `FilterData` y
  la limpieza del PDF (§6.6).
- [x] 14. `alignDocx` con las imágenes, la alineación y las páginas extra
  (§6.7).
- [x] 15. Los artefactos de LibreOffice en `assets.lock.json` y la receta en
  `tools/lowa/` (ADR-240 §1 y §6), y su aviso de licencias.
- [x] 16. `officeToPdf`, `inspectPdf` y `mergePdfs` (§6.8 y §6.9, ADR-257, paso 1).
- [x] 17. `layoutToFile` (§6.10, ADR-258 §9, paso 2) y su trabajo en el worker.
- [x] 18. `editPdf`, `splitPoints` y `recodeImage` (§6.11, ADR-258 §9, paso 3) y sus trabajos.
- [x] 19. La hoja y el margen de una imagen (§6.11), `excelFit` (§6.8) y `pdf-content.ts` (§6.12).
- [x] 20. `clean` y `extractImages` (§6.13).
- [x] 21. `repairPdf` (§6.14), `text-layer` (§6.15), `compress` (§6.16) y PDF/A (§6.17).
- [x] 22. `readFormFields` y `fill` (§6.18).
- [x] 23. `compareFiles` (§6.19), con su trabajo.
- [x] 24. Los formatos viejos (§6.20).
- [x] 25. El plazo que se renueva (ADR-263) y los lienzos que se sueltan (ADR-261).
- [x] 26. `keepOfficeOpen` (§6.4, ADR-260).
- [x] 27. Numerar, marca de agua, separar por rangos y las formas de `fill` (§6.11 y §6.18, ADR-272).

---

## Referencias

- ADR-238: el formato de origen y su reconocimiento.
- ADR-239: este motor.
- ADR-163: la condición de una página que es un único ráster.
- ADR-055: el decoder del resultado del worker.
- ADR-240: el conversor de Office. ADR-242: el Office con contraseña.
  ADR-248: zetajs, el puente con LibreOffice.
  ADR-243: el Word limpio, con sus precisiones de §9.
- `core/OOXML.md`: el paquete puro que limpia, lee y alinea el Word.
- `roadmap/formatos/Spike_Imagenes_2026-11-23.md`,
  `Spike_LOWA_2026-11-23.md`, `Casos_Borde_Conversor_2026-11-24.md`,
  `Preproceso_Y_Cifrado_2026-11-24.md` y
  `Word_Limpio_Escritura_2026-11-24.md`: las mediciones.
